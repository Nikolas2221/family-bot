const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ChannelType, PermissionFlagsBits } = require('discord.js');
const { handleCommandRuntime } = require('../dist-ts/command-runtime');
const lockdown = require('../dist-ts/services/security-lockdown');
const { createSupportTicketService } = require('../dist-ts/services/support-tickets');
const { createAfkLeaveService } = require('../dist-ts/services/afk-leave');

const GUILD = '111111111111111111';
const LOCKED = ['SendMessages', 'SendMessagesInThreads', 'CreatePublicThreads', 'CreatePrivateThreads', 'AddReactions', 'CreateInstantInvite'];

function memoryStorage(initial = {}) {
  let disk = JSON.stringify({ supportTickets: [], supportTicketCooldowns: {}, afkPanels: {}, afkRequests: [], ...initial });
  let store = JSON.parse(disk);
  const flush = () => { disk = JSON.stringify(store); };
  return { getStore: () => store, save: flush, flush, restart() { store = JSON.parse(disk); } };
}

// Keeps the @everyone overwrite the way Discord does: true, false or not set.
function makeChannel(id, permissions = {}, slowmode = 0) {
  const state = { ...permissions };
  const bits = value => ({ has: flag => Object.entries(state).some(([name, current]) => current === value && PermissionFlagsBits[name] === flag) });
  const channel = {
    id, type: ChannelType.GuildText, rateLimitPerUser: slowmode, failEdits: false,
    permissionOverwrites: {
      cache: new Map([[GUILD, { allow: bits(true), deny: bits(false) }]]),
      async edit(_target, patch) {
        if (channel.failEdits) throw new Error('Missing Permissions');
        for (const [name, value] of Object.entries(patch)) { if (value === null) delete state[name]; else state[name] = value; }
      }
    },
    async setRateLimitPerUser(value) { channel.rateLimitPerUser = value; },
    state
  };
  return channel;
}

function makeGuild(channels) {
  const cache = new Map(channels.map(channel => [channel.id, channel]));
  const guild = { id: GUILD, roles: { everyone: { id: GUILD } }, channels: { cache, async fetch() { return cache; } } };
  for (const channel of channels) channel.guild = guild;
  return guild;
}

async function testLockdownRestoresPermissions() {
  const storage = memoryStorage();
  lockdown.configureLockdownStorage(storage);
  const rules = makeChannel('rules', { SendMessages: false, AddReactions: true }, 30);
  const chat = makeChannel('chat');
  const guild = makeGuild([rules, chat]);

  assert.deepEqual(await lockdown.applyServerLockdown(guild, true, 'mod', 60), { touched: 2, failed: 0, unknownBefore: false });
  for (const channel of [rules, chat]) {
    assert.deepEqual(LOCKED.map(name => channel.state[name]), LOCKED.map(() => false));
    assert.equal(channel.rateLimitPerUser, 60);
  }

  storage.restart();
  assert.equal(lockdown.getActiveLockdown(GUILD).slowmodeSeconds, 60, 'lockdown survives a restart');
  await lockdown.applyServerLockdown(guild, true, 'mod', 120);

  const created = makeChannel('created', { SendMessages: false }, 5);
  created.guild = guild;
  guild.channels.cache.set(created.id, created);
  assert.equal(await lockdown.lockNewChannel(created), true);
  assert.equal(created.rateLimitPerUser, 120);

  await lockdown.applyServerLockdown(guild, false, 'mod', 0);
  assert.deepEqual(rules.state, { SendMessages: false, AddReactions: true }, 'a read-only channel stays read-only');
  assert.equal(rules.rateLimitPerUser, 30);
  assert.deepEqual(chat.state, {});
  assert.equal(chat.rateLimitPerUser, 0);
  assert.deepEqual(created.state, { SendMessages: false });
  assert.equal(lockdown.getActiveLockdown(GUILD), null);
  assert.equal(await lockdown.lockNewChannel(created), null);

  await lockdown.applyServerLockdown(guild, false, 'mod', 0);
  assert.deepEqual(rules.state, { SendMessages: false, AddReactions: true }, 'a second unlock changes nothing');
}

async function testUnlockRetriesFailedChannels() {
  lockdown.configureLockdownStorage(memoryStorage());
  const rules = makeChannel('rules', { SendMessages: false });
  const guild = makeGuild([rules]);
  await lockdown.applyServerLockdown(guild, true, 'mod', 0);
  rules.failEdits = true;
  assert.equal((await lockdown.applyServerLockdown(guild, false, 'mod', 0)).failed, 1);
  rules.failEdits = false;
  assert.equal((await lockdown.applyServerLockdown(guild, false, 'mod', 0)).touched, 1);
  assert.deepEqual(rules.state, { SendMessages: false });
}

// A lockdown started by an older version left no saved permissions.
async function testUnlockWithoutSnapshot() {
  lockdown.configureLockdownStorage(memoryStorage());
  const locked = makeChannel('locked', Object.fromEntries(LOCKED.map(name => [name, false])), 60);
  const rules = makeChannel('rules', { SendMessages: false }, 30);
  const result = await lockdown.applyServerLockdown(makeGuild([locked, rules]), false, 'mod', 0);
  assert.deepEqual(result, { touched: 1, failed: 0, unknownBefore: true });
  assert.deepEqual(locked.state, {});
  assert.deepEqual(rules.state, { SendMessages: false });
  assert.equal(rules.rateLimitPerUser, 30);
}

const ticketConfig = {
  categoryId: 'category', supportRoleId: 'support', logChannelId: 'log', panelChannelId: '',
  pingSupport: false, cooldownSeconds: 0, maxOpenPerUser: 1, deleteDelaySeconds: 0
};
const ticket = (channelId, patch = {}) => ({
  channelId, channelName: channelId, userId: 'user', guildId: GUILD, createdAt: '2026-12-25T10:00:00.000Z', status: 'open',
  topic: 't', description: 'd', evidence: '', claimedBy: null, closedAt: null, closedBy: null, closeReason: null, ...patch
});

function ticketFixture(tickets, fetchError) {
  const storage = memoryStorage({ supportTickets: tickets });
  const logs = [];
  const deleted = [];
  const cache = new Map([['log', { id: 'log', isTextBased: () => true, async send(payload) { logs.push(payload); } }]]);
  const guild = {
    id: GUILD, available: true,
    members: { me: { permissions: { has: () => true } } },
    channels: { cache, async fetch() { throw fetchError; } }
  };
  const addChannel = id => cache.set(id, {
    id, messages: { async fetch() { return new Map(); } },
    async delete() { deleted.push(id); cache.delete(id); }
  });
  const client = { guilds: { cache: new Map([[GUILD, guild]]) }, channels: { async fetch() { return null; } } };
  const service = createSupportTicketService({ storage, client, config: ticketConfig });
  const press = async () => {
    const interaction = {
      guild, user: { id: 'user', username: 'user' }, member: {}, customId: 'ticket_create', isButton: () => true,
      async reply(payload) { this.answer = payload.content; }, async showModal() { this.modal = true; }
    };
    await service.handleInteraction(interaction);
    return interaction;
  };
  return { storage, logs, deleted, service, addChannel, press, guild };
}

async function testTicketRecovery() {
  const gone = Object.assign(new Error('Unknown Channel'), { code: 10003 });
  const manual = ticketFixture([ticket('gone')], gone);
  assert.equal((await manual.press()).modal, true, 'a manually deleted channel does not block a new ticket');
  assert.equal(manual.storage.getStore().supportTickets[0].status, 'closed');

  const outage = ticketFixture([ticket('maybe')], new Error('timeout'));
  assert.match((await outage.press()).answer, /уже есть открытый тикет/u);
  assert.equal(outage.storage.getStore().supportTickets[0].status, 'open', 'a network error is not a deletion');

  const closed = { status: 'closed', closedAt: '2026-12-25T11:00:00.000Z', closedBy: 'user', closeReason: 'ok' };
  const restarted = ticketFixture([ticket('left', closed), ticket('logged', { ...closed, closeLogged: true }), ticket('live'), ticket('gone')], gone);
  for (const id of ['left', 'logged', 'live']) restarted.addChannel(id);
  await restarted.service.reconcile();
  assert.deepEqual(restarted.deleted, ['left', 'logged']);
  assert.equal(restarted.logs.length, 1, 'the transcript is saved once before the channel is deleted');
  assert.deepEqual(restarted.storage.getStore().supportTickets.map(item => item.status), ['closed', 'closed', 'open', 'closed']);

  const offline = ticketFixture([ticket('gone')], gone);
  offline.guild.available = false;
  await offline.service.reconcile();
  assert.equal(offline.storage.getStore().supportTickets[0].status, 'open');
}

async function testAfkRoleExpires() {
  const request = (id, userId, endDate, patch = {}) => ({
    id, guildId: GUILD, channelId: 'c', messageId: 'm', userId, nicknameStatic: 'n', startDate: '01.12.2026', endDate, reason: 'r',
    status: 'approved', createdAt: '2026-12-01T00:00:00.000Z', reviewedAt: null, reviewedBy: null, declineReason: null, ...patch
  });
  const storage = memoryStorage({ afkRequests: [
    request('ended', 'ended', '24.12.2026'),
    request('today', 'today', '25.12.2026'),
    request('old', 'extended', '20.12.2026'), request('new', 'extended', '30.12.2026'),
    request('declined', 'declined', '20.12.2026', { status: 'declined' }),
    request('failing', 'failing', '20.12.2026'),
    request('left', 'left', '20.12.2026')
  ] });
  const removed = [];
  let failing = true;
  const members = new Map(['ended', 'today', 'extended', 'declined', 'failing'].map(id => [id, {
    roles: { cache: new Map([['afk', {}]]), async remove() {
      if (id === 'failing' && failing) throw new Error('Missing Permissions');
      removed.push(id);
    } }
  }]));
  const guild = { id: GUILD, available: true, members: { cache: members, async fetch() { throw Object.assign(new Error('Unknown Member'), { code: 10007 }); } } };
  const service = createAfkLeaveService({
    storage, client: { guilds: { cache: new Map([[GUILD, guild]]) } }, config: { approvedRoleId: 'afk' },
    now: () => new Date('2026-12-25T12:00:00Z')
  });
  const warn = console.warn;
  console.warn = () => {};
  try { await service.expireLeaves(); } finally { console.warn = warn; }
  assert.deepEqual(removed, ['ended'], 'only a finished leave without a newer one loses the role');
  failing = false;
  await service.expireLeaves();
  assert.deepEqual(removed, ['ended', 'failing'], 'a refused removal is retried, a finished one is not repeated');
}

async function testMuteHierarchy() {
  const run = async (commandName, actorPosition, targetPosition, { targetId = 'target', actorId = 'actor' } = {}) => {
    const changes = [];
    let answer = '';
    const target = { id: targetId, roles: { highest: { position: targetPosition }, async add() { changes.push('add'); }, async remove() { changes.push('remove'); } } };
    await handleCommandRuntime({
      commandName, user: { id: actorId }, isChatInputCommand: () => true,
      guild: { id: GUILD, ownerId: 'owner', roles: { cache: new Map([['mute', { id: 'mute' }]]) } },
      member: { id: actorId, roles: { highest: { position: actorPosition } } },
      options: { getUser: () => ({ id: targetId }), getString: () => null }
    }, {
      guildStorage: { addCommend() {} }, canModerate: () => true, resolveGuildSettings: () => ({ muteRoleId: 'mute' }), fetchMemberFast: async () => target,
      copy: { commands: {}, moderation: { muteDone: () => 'done', unmuteDone: () => 'done', noAccess: 'no', muteRoleMissing: 'missing' }, profile: { notFound: 'none' } },
      replyAndAutoDelete: async (_interaction, payload) => { answer = payload.content; }
    });
    return { changes, answer };
  };
  assert.deepEqual((await run('mute', 5, 3)).changes, ['add']);
  assert.deepEqual((await run('unmute', 5, 3)).changes, ['remove']);
  for (const command of ['mute', 'unmute']) {
    for (const result of [await run(command, 3, 5), await run(command, 5, 5), await run(command, 5, 3, { targetId: 'owner' }), await run(command, 5, 5, { targetId: 'actor' })]) {
      assert.deepEqual(result.changes, []);
      assert.match(result.answer, /иерарх/iu);
    }
  }
  assert.deepEqual((await run('mute', 1, 5, { actorId: 'owner' })).changes, ['add'], 'the server owner is above every role');
}

// index.ts starts the bot on import, so its wiring is checked in the source.
function testWiring() {
  const source = fs.readFileSync(path.resolve(__dirname, '../src-ts/index.ts'), 'utf8');
  const cleanup = source.split('async function runRolelessCleanupDetailed(')[1].split('\nasync function ')[0];
  assert.doesNotMatch(cleanup.split('lastRolelessCleanupAt: new Date()')[1], /return;/, 'a finished cleanup always reports its result');
  assert.match(cleanup, /return \{ skipped: false, kicked, failed \};/);
  assert.match(source, /configureLockdownStorage\(storage\)/);
  assert.match(source, /supportTicketService\.reconcile\(\)/);
  assert.match(source, /afkLeaveService\.expireLeaves\(\)/);
}

async function main() {
  const failures = [];
  for (const test of [testLockdownRestoresPermissions, testUnlockRetriesFailedChannels, testUnlockWithoutSnapshot, testTicketRecovery, testAfkRoleExpires, testMuteHierarchy, testWiring]) {
    try { await test(); } catch (error) { failures.push(`${test.name}: ${error.message}`); }
  }
  assert.deepEqual(failures, []);
  console.log('ALL MODERATION RECOVERY TESTS PASSED');
}

if (require.main === module) main().catch(error => { console.error(error); process.exit(1); });

module.exports = { main };
