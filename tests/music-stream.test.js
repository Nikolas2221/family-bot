const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {PassThrough}=require('node:stream');
const cp=require('node:child_process');
const dns=require('node:dns/promises');
const https=require('node:https');
const {openTrackMedia,openMedia,resolveTrack,audioHeaders,youtubePage}=require('../dist-ts/modules/music/sources');
const {MusicManager}=require('../dist-ts/modules/music/manager');
const {MusicPlaybackError,ytDlpFailure}=require('../dist-ts/modules/music/errors');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
async function main(){
 const originalSpawn=cp.spawn, originalLookup=dns.lookup, originalGet=https.get;
 const originalToken = process.env.MUSIC_TEST_SERVICE_TOKEN;
 process.env.MUSIC_TEST_SERVICE_TOKEN = 'fixture';
 try {
  assert.equal(youtubePage('https://www.youtube.com/watch?v=SampleId_01'),'https://www.youtube.com/watch?v=SampleId_01');
  assert.equal(youtubePage('https://youtube.com.evil.test/watch'),undefined);
  assert.equal(youtubePage('https://youtu.be/SampleId_01?t=25'), 'https://www.youtube.com/watch?v=SampleId_01');
  assert.equal(youtubePage('https://music.youtube.com/watch?v=SampleId_01&list=example'), 'https://www.youtube.com/watch?v=SampleId_01');
  assert.deepEqual(audioHeaders({'User-Agent':'Player UA',Cookie:'private',Authorization:'private','Accept':'audio/*'}),{'user-agent':'Player UA',accept:'audio/*'});
  const extractorCases=[
   ['Sign in to confirm you’re not a bot. Use --cookies-from-browser','yt_auth'],
   ['HTTP Error 429: Too Many Requests','yt_rate_limit'],
   ['Requested format is not available','yt_format'],
   ['No supported JavaScript runtime could be found','yt_runtime'],
   ['Video unavailable. This video is private','yt_unavailable'],
   ['Unable to download webpage: connection timed out','yt_network'],
   ['HTTP Error 403: Forbidden','source_forbidden'],
   ['Unrecognized extractor failure','search']
  ];
  for(const [stderr,stage] of extractorCases){
   const error=ytDlpFailure(stderr+' https://private.example/?token=secret','metadata_exit_1');
   assert.equal(error.stage,stage);assert.doesNotMatch(error.message+error.diagnostic,/private\.example|token=secret/);
  }
  let args,kills=0,mode='metadata',extractorError='';
  cp.spawn=(_exe,arguments_,options)=>{
   args=arguments_;
   assert.ok(args.includes('--no-plugin-dirs'));
   assert.equal(options.env.MUSIC_TEST_SERVICE_TOKEN, undefined);
   assert.equal(options.env.PATH, process.env.PATH);
   const child=new EventEmitter();child.stdout=new PassThrough();child.stderr=new PassThrough();child.kill=()=>{kills++;};
   if(mode==='metadata') setImmediate(()=>{child.stdout.write(JSON.stringify({entries:[{title:'Song',url:'https://cdn.example/audio',webpage_url:'https://www.youtube.com/watch?v=SampleId_01',http_headers:{'User-Agent':'Correct agent',Cookie:'private'}}]}));child.emit('close',0);});
   if(mode==='audio') setImmediate(()=>{child.stdout.end(Buffer.from([1,2,3,4]));child.emit('close',0);});
   if(mode==='abort-after-start') setImmediate(()=>child.stdout.write(Buffer.from([1])));
   if(mode==='extractor-error') setImmediate(()=>{child.stderr.write(extractorError);child.emit('close',1);});
   if(mode==='invalid-result') setImmediate(()=>{child.stdout.write('{broken');child.emit('close',0);});
   return child;
  };
  const youtubeQuery='https://www.youtube.com/watch?v=SampleId_01';
  await assert.rejects(resolveTrack({query:'https://www.youtube.com/results?search_query=music',title:'Song',userId:'u'},new AbortController().signal), error => error.diagnostic === 'invalid_youtube_page');
  assert.equal(args, undefined, 'non-video pages cannot start the downloader');
  const resolved=await resolveTrack({query:youtubeQuery,title:'Song',userId:'u'},new AbortController().signal);
  assert.equal(resolved.webpageUrl,'https://www.youtube.com/watch?v=SampleId_01');
  assert.equal(resolved.headers['user-agent'],'Correct agent');
  assert.equal(resolved.headers.Cookie,undefined);
  assert.ok(args.includes('--force-ipv4'));
  mode='extractor-error';
  for(const [stderr,stage] of extractorCases){
   extractorError=stderr;
   await assert.rejects(resolveTrack({query:youtubeQuery,title:'Song',userId:'u'},new AbortController().signal),error=>error.stage===stage&&error.diagnostic==='metadata_exit_1');
  }
  mode='invalid-result';
  await assert.rejects(resolveTrack({query:youtubeQuery,title:'Song',userId:'u'},new AbortController().signal),error=>error.stage==='search'&&error.diagnostic==='metadata_invalid_result');
  mode='extractor-error';extractorError='Sign in to confirm you are not a bot https://private.example/?token=secret';
  const searchNotices=[];let playbackCalls=0;
  const searchManager=new MusicManager({play:async()=>{playbackCalls++;},stop(){},pause(){return false;},resume(){return false;}},resolveTrack);
  searchManager.enqueue('search','v',{query:youtubeQuery,title:'Song',userId:'u'},async text=>searchNotices.push(text));
  await tick();await tick();await tick();
  assert.equal(playbackCalls,0,'failed extraction must not join voice');
  assert.match(searchManager.lastError('search'),/YouTube требует/);
  assert.ok(searchNotices.some(text=>text.includes('YouTube требует')));
  assert.doesNotMatch(searchNotices.join(' '),/private\.example|token=secret|Проверьте \/music status/);
  mode='audio';
  const stream=await openTrackMedia(resolved,new AbortController().signal);
  const parts=[];for await(const chunk of stream)parts.push(chunk);
  assert.deepEqual(Buffer.concat(parts),Buffer.from([1,2,3,4]));
  assert.ok(args.includes('--output'));assert.equal(args.at(-1),resolved.webpageUrl,'download uses the selected video, not another search or a naked signed URL');
  mode='extractor-error';extractorError='Sign in to confirm you are not a bot';
  await assert.rejects(openTrackMedia(resolved,new AbortController().signal),error=>error.stage==='yt_auth'&&error.diagnostic==='yt_dlp_exit_1');
  mode='abort-before-start';const cancelled=new AbortController();cancelled.abort();
  await assert.rejects(openTrackMedia(resolved,cancelled.signal),MusicPlaybackError);
  mode='abort-after-start';const controller=new AbortController();
  const pending=await openTrackMedia(resolved,controller.signal);
  const failed=new Promise(resolve=>pending.once('error',resolve));controller.abort();
  assert.equal((await failed).diagnostic,'download_cancelled');assert.ok(kills>=3);
  dns.lookup=async()=>[{address:'8.8.8.8',family:4}];
  https.get=(_url,_options,callback)=>{const request=new EventEmitter();request.setTimeout=()=>request;request.destroy=()=>{};setImmediate(()=>{const response=new EventEmitter();response.statusCode=403;response.headers={};response.destroy=()=>{};request.emit('response',response);callback(response);});return request;};
  await assert.rejects(openMedia('https://public.example/audio',new AbortController().signal),error=>error.stage==='source_forbidden'&&error.diagnostic==='HTTP_403');
  const notices=[];
  const backend={play:async()=>{throw new MusicPlaybackError('source_forbidden');},stop(){},pause(){return false;},resume(){return false;}};
  const manager=new MusicManager(backend,async()=>resolved);
  manager.enqueue('g','v',{query:'Song',title:'Song',userId:'u'},async text=>notices.push(text));
  await tick();await tick();
  assert.match(manager.lastError('g'),/HTTP 403/);assert.ok(notices.some(text=>text.includes('HTTP 403')));
  assert.doesNotMatch(notices.join(' '),/cdn\.example|private/);
  console.log('PASS YouTube selected-video streaming, header filtering, IPv4 extraction, downloader cancellation, HTTP errors and retained music diagnostics');
 } finally {
  cp.spawn=originalSpawn;dns.lookup=originalLookup;https.get=originalGet;
  if (originalToken === undefined) delete process.env.MUSIC_TEST_SERVICE_TOKEN;
  else process.env.MUSIC_TEST_SERVICE_TOKEN = originalToken;
 }
}
module.exports={main};
