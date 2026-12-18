const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createMusicService } = require('../dist-ts/modules/music/service');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const childProcess = require('node:child_process');
const dns = require('node:dns/promises');
const https = require('node:https');
const { ChannelType, PermissionFlagsBits } = require('discord.js');
const { MusicManager } = require('../dist-ts/modules/music/manager');
const { canControlMusic, buildMusicCommand } = require('../dist-ts/modules/music/service');
const { publicAddress, mediaUrl, resolveTrack, openMedia } = require('../dist-ts/modules/music/sources');
const { VoiceRoomsStore } = require('../dist-ts/modules/voiceRooms/store');
const { VoiceRoomsService, hasHumanListeners } = require('../dist-ts/modules/voiceRooms/service');
const tick = () => new Promise(resolve => setImmediate(resolve));
async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'family-music-'));
  const originalSpawn = childProcess.spawn;
  const originalLookup = dns.lookup, originalGet = https.get;
  try {
    const file = path.join(dir, 'rooms.json');
    const record = { channelId: 'voice', guildId: 'g', ownerId: 'u', ownerTag: 'User', createdAt: Date.now(), status: 'active', locked: false, hidden: false };
    let store = new VoiceRoomsStore(file); store.createRoom(record);
    fs.writeFileSync(file, '{broken');
    store = new VoiceRoomsStore(file);
    assert.equal(store.getRoomByChannelId('voice').ownerId, 'u');
    store.flush();
    fs.writeFileSync(file, '{broken'); fs.writeFileSync(file + '.bak', '{broken');
    assert.throws(() => new VoiceRoomsStore(file), /Cannot recover/);
    assert.equal(fs.readFileSync(file, 'utf8'), '{broken');
    const safeStore = new VoiceRoomsStore(path.join(dir, 'safe.json')); safeStore.createRoom(record);
    const bots = new Map([['bot', { user: { bot: true }, voice: { disconnect: async () => {} } }]]);
    assert.equal(hasHumanListeners({ members: bots }), false);
    assert.equal(hasHumanListeners({ members: new Map([['human', { user: { bot: false } }]]) }), true);
    let beforeDelete = 0, failDelete = true;
    const voice = { id: 'voice', type: ChannelType.GuildVoice, members: bots, delete: async () => { if (failDelete) throw Error('Missing permissions'); } };
    const guild = { id: 'g', channels: { cache: new Map([['voice', voice]]) } };
    const rooms = new VoiceRoomsService({}, { enabled: true, categoryId: 'cat', triggerChannelId: 'trigger', staffOverrideRoleIds: [] }, safeStore, () => { beforeDelete++; });
    await rooms.reconcileGuild(guild);
    assert.ok(safeStore.getRoomByChannelId('voice'), 'failed deletion preserves the room record');
    failDelete = false; await rooms.reconcileGuild(guild);
    assert.equal(safeStore.getRoomByChannelId('voice'), null);
    assert.equal(beforeDelete, 2);
    rooms.stop();
    const oldResolve = [];
    const played = [], stopped = [];
    const backend = { play: async (guild, channel, track, signal) => {
      played.push([guild,channel,track.title]);
      await new Promise(resolve => { signal.addEventListener('abort', resolve, { once: true }); if (signal.aborted) resolve(); });
    }, stop: guild => stopped.push(guild), pause: () => true, resume: () => true };
    const manager = new MusicManager(backend, (track, signal) => new Promise((resolve, reject) => {
      oldResolve.push({ resolve, track }); signal.addEventListener('abort', () => reject(Error('cancelled')), { once: true });
    }));
    const track = (title, userId='u') => ({ query: title, title, userId });
    const notify = async () => {};
    manager.enqueue('g', 'v', track('first'), notify);
    manager.enqueue('g', 'v', track('next'), notify);
    assert.throws(() => manager.enqueue('g', 'other', track('wrong'), notify), /другом канале/);
    manager.skip('g'); await tick();
    assert.equal(oldResolve[1].track.title, 'next', 'skip cancels search and advances once');
    oldResolve[1].resolve({ title: 'Found next', url: 'https://example.com/a.mp3' }); await tick();
    assert.deepEqual(played[0], ['g','v','Found next']);
    manager.enqueue('second-guild', 'other', track('other guild'), notify);
    assert.equal(manager.snapshot('g').current.title, 'Found next');
    assert.equal(manager.snapshot('second-guild').current.title, 'other guild');
    assert.equal(manager.pause('g'), true); assert.equal(manager.resume('g'), true);
    manager.stopChannel('g', 'wrong-channel'); assert.ok(manager.snapshot('g'));
    manager.stop('g'); manager.enqueue('g','v',track('new session'),notify);
    await tick(); assert.equal(manager.snapshot('g').current.title, 'new session', 'old cancelled worker cannot destroy the new queue');
    manager.stopAll(); await tick(); assert.equal(manager.snapshot('g'), undefined);
    const immediate = async track => ({ title: track.title, url: 'https://example.com/audio' });
    const limits = new MusicManager(backend, immediate);
    for (let i=0; i<5; i++) limits.enqueue('limit','v',track('track'+i),notify);
    assert.throws(() => limits.enqueue('limit','v',track('sixth'),notify), /5 треков/);
    limits.stopAll(); await tick();
    const queue = new MusicManager(backend, immediate);
    for (let i=0; i<26; i++) queue.enqueue('queue','v',track('t'+i,'user'+i),notify);
    assert.throws(() => queue.enqueue('queue','v',track('overflow','last'),notify), /25/);
    queue.stopAll(); await tick();
    const capacity = new MusicManager(backend, immediate, 900000, 1);
    capacity.enqueue('a','v',track('one'),notify);
    assert.throws(() => capacity.enqueue('b','v',track('two'),notify), /других серверах/);
    capacity.stopAll(); await tick();
    const timed = new MusicManager(backend, immediate, 15);
    timed.enqueue('timed','v',track('time limit'),notify);
    await new Promise(resolve => setTimeout(resolve, 35)); assert.equal(timed.snapshot('timed'), undefined);
    const failed = new MusicManager({ ...backend, play: async (_g,_c,track) => { played.push(track.title); if(track.title==='bad') throw Error('bad'); } }, immediate);
    failed.enqueue('fail','v',track('bad'),notify); failed.enqueue('fail','v',track('good'),notify);
    await tick(); await tick(); assert.ok(played.includes('good'));
    const firstNotices = [], secondNotices = [];
    const routing = new MusicManager({ ...backend, play: async (_g, _c, item) => {
      if (item.title === 'bad') throw Error('bad track');
    } }, immediate);
    routing.enqueue('routes', 'v', track('good'), async text => firstNotices.push(text));
    routing.enqueue('routes', 'v', track('bad'), async text => secondNotices.push(text));
    await tick(); await tick();
    assert.equal(firstNotices.length, 1);
    assert.match(secondNotices[0], /bad/u);
    assert.match(secondNotices[1], /пропущен/u);
    const member = (channelId, admin=false, roles=[]) => ({ voice: { channelId }, permissions: { has: permission => admin && permission===PermissionFlagsBits.Administrator }, roles: { cache: new Map(roles.map(id=>[id,{}])) } });
    assert.equal(canControlMusic(member('v'), 'v', []), true);
    assert.equal(canControlMusic(member('other'), 'v', []), false);
    assert.equal(canControlMusic(member('other',true), 'v', []), true);
    assert.equal(canControlMusic(member('other',false,['dj']), 'v', ['dj']), true);
    for (const ip of ['127.0.0.1','10.1.1.1','169.254.169.254','192.168.1.1','::1','::ffff:127.0.0.1','fc00::1']) assert.equal(publicAddress(ip),false,ip);
    assert.equal(publicAddress('8.8.8.8'),true);
    for (const url of ['file:///etc/passwd','http://example.com','https://127.0.0.1/a','https://user:secret@example.com/a']) assert.throws(()=>mediaUrl(url));
    await assert.rejects(openMedia('https://127.0.0.1/a', new AbortController().signal));
    let mediaRequests = 0;
    dns.lookup = async () => [{ address: '127.0.0.1', family: 4 }];
    https.get = () => { mediaRequests++; throw Error('Must not connect to private addresses'); };
    await assert.rejects(openMedia('https://public.example/audio', new AbortController().signal), /непубличный/);
    assert.equal(mediaRequests, 0);
    dns.lookup = async () => [{ address: '8.8.8.8', family: 4 }];
    https.get = (_url, _options, callback) => {
      mediaRequests++;
      const request = new EventEmitter(); request.setTimeout = () => request; request.destroy = () => {};
      setImmediate(() => {
        const incoming = new EventEmitter(); incoming.statusCode = 302; incoming.headers = { location: 'https://127.0.0.1/metadata' }; incoming.destroy = () => {};
        request.emit('response', incoming); callback(incoming);
      });
      return request;
    };
    await assert.rejects(openMedia('https://public.example/redirect', new AbortController().signal), /публичная/);
    assert.equal(mediaRequests, 1, 'redirects are validated before making another request');
    dns.lookup = originalLookup; https.get = originalGet;
    let command;
    childProcess.spawn = (exe,args,options) => {
      command = { exe,args,options };
      const child = new EventEmitter(); child.stdout=new PassThrough(); child.stderr=new PassThrough(); child.kill=()=>{};
      setImmediate(()=>{child.stdout.write(JSON.stringify({ entries: [{ title:'Кино — Группа крови', url:'https://example.com/audio.webm',duration:240 }] }));child.emit('close',0);});
      return child;
    };
    const found = await resolveTrack(track('https://www.youtube.com/watch?v=SampleId_01'), new AbortController().signal);
    assert.equal(found.title,'Кино — Группа крови');
    assert.equal(command.args.at(-1),'https://www.youtube.com/watch?v=SampleId_01');
    assert.equal(command.options.shell,undefined);
    const cancelled = new AbortController(); cancelled.abort();
    await assert.rejects(resolveTrack(track('https://www.youtube.com/watch?v=SampleId_01'),cancelled.signal), /отменён/);
    const Opus = require('opusscript'); const encoder = new Opus(48000,2,Opus.Application.AUDIO);
    assert.ok(encoder.encode(Buffer.alloc(960*2*2),960).length>0); encoder.delete();
    const client = new EventEmitter(); client.guilds = { cache: new Map() };
    const music = createMusicService(client, () => true);
    assert.equal(client.listenerCount('voiceStateUpdate'), 0);
    music.registerEvents(); music.registerEvents();
    assert.equal(client.listenerCount('voiceStateUpdate'), 1);
    assert.equal(client.listenerCount('channelDelete'), 1);
    music.stop();
    const entrypoint = fs.readFileSync(path.resolve(__dirname, '../src-ts/index.ts'), 'utf8');
    assert.ok(entrypoint.indexOf('musicService.registerEvents()') > entrypoint.indexOf('registerEventRuntime({'), 'music listeners attach after event-runtime removes old listeners');
    const json=buildMusicCommand().toJSON();assert.equal(json.name,'music');assert.deepEqual(json.options.map(item=>item.name),['play','queue','pause','resume','skip','stop','status']);

    const query = 'https://audio.example/song.mp3?access=fixture';
    const responses = [];
    dns.lookup = async () => { throw Error('Fixture source unavailable'); };
    childProcess.spawn = () => {
      const child = new EventEmitter();
      child.kill = () => {};
      queueMicrotask(() => child.emit('close', 0));
      return child;
    };
    const interaction = {
      isChatInputCommand: () => true,
      inCachedGuild: () => true,
      commandName: 'music',
      guildId: 'different-guild',
      guild: { members: { me: {} } },
      member: { voice: { channel: { id: 'voice', type: ChannelType.GuildVoice, permissionsFor: () => ({ has: () => true }) } } },
      user: { id: 'listener' },
      options: { getSubcommand: () => 'play', getAttachment: () => null, getString: () => query },
      deferReply: async () => { interaction.deferred = true; },
      editReply: async payload => { responses.push(payload.content); }
    };
    assert.equal(await music.handleInteraction(interaction), true);
    assert.match(responses[0], /Трек по ссылке/u);
    assert.ok(!responses[0].includes(query));
    music.stop();
    console.log('PASS music: room persistence/humans/delete failure, queue isolation/limits/cancellation/races, roles, search by name, private URL rejection and real Opus encoding');
  } finally { childProcess.spawn=originalSpawn; dns.lookup=originalLookup; https.get=originalGet; fs.rmSync(dir,{recursive:true,force:true}); }
}
module.exports={main};
