#!/usr/bin/env node
// The agent bridge (genspatialui-agent) for one recording, where the Stage 1 apparatus meets the GenUI core: takes each asked question
// from the server, has the apparatus's route (src/apparatus/rgb-2d/route.mjs) choose what the composer is shown (Jev: the world in view
// or elsewhere; then Gemini Flash Lite on the frame now: the frame now, or what was seen before too), and gives the core's composer
// (src/genui/composer.mjs, its model Gemini, given by the bridge) its three inputs: the request and the session's event log
// (GET /api/agent/context), memory folded from that log by the core (src/genui/memory.mjs recall), and the apparatus's observations
// (src/apparatus/rgb-2d/observe.mjs: from the stream's ring buffer, the frame now and a few buffered before it, each cut from the
// recording as it played, GET /api/agent/frame?t=, never later; the frame now alone, the buffer before it too, or none, as routed);
// then posts the Spatial IR as the model wrote it (POST
// /api/agent/responses {composition}). Then the apparatus's grounding of the IR's boxes, kept beside it: each thing's outline on its frame (SAM, POST
// /api/agent/segment: {grounding}) and, for a part the core anchors on its thing, its track from there on (POST /api/agent/track).
import {readFileSync,readdirSync,statSync} from 'node:fs';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {geminiAnswer,geminiRequest,fileParts} from './gemini-answer.mjs';
import {createJev,jevDecide} from './jev.mjs';
import {compose} from '../src/genui/composer.mjs';
import {anchored,REPLY_S} from '../src/genui/placement.mjs';
import {createRingBuffer,OBSERVE,observeNow} from '../src/apparatus/rgb-2d/observe.mjs';
import {route} from '../src/apparatus/rgb-2d/route.mjs';
import {encodeClip} from '../src/apparatus/rgb-2d/clip.mjs';
import {recall} from '../src/genui/memory.mjs';
import {refKey} from '../src/apparatus/rgb-2d/ground.mjs';
import {answerSettings} from './answer-settings.mjs';
import {claim,release,sessionDir} from './bridge-lock.mjs';
import {resolveApiKey,resolveGeminiApiKey} from './api-key.mjs';
const arg=(name,fallback)=>{const i=process.argv.indexOf('--'+name);return i>0?process.argv[i+1]:fallback;};
const url=arg('url','http://127.0.0.1:8766'),session=arg('session','./spaces/demo/scenarios/demo/session.json');
const configPath=arg('config',fileURLToPath(new URL('../agent-config.local.json',import.meta.url)));
let config={};try{config=JSON.parse(readFileSync(configPath,'utf8'));}catch(e){if(e.code!=='ENOENT')throw Error('Cannot read local agent config; check its JSON.');}
const {provider,model:answerModel}=answerSettings(config,{provider:arg('provider'),model:arg('model')});
if(provider!=='gemini'){console.error('The composer needs Gemini (it looks at the frames): set answerProvider to gemini.');process.exit(1);}
// the composer's model and effort: composerModel / composerEffort in the config, else the answer model; with no effort given, none is
// asked for (the model's own default thinking)
const model=arg('model')||config.composerModel||answerModel,effort=arg('effort')||config.composerEffort||null;
// the route's fast VLM (glanceModel in the config), shown the frame now: whether what was seen before is needed too
const glanceModel=arg('glance-model')||config.glanceModel||'gemini-3.5-flash-lite';
let geminiApiKey,jevApiKey;
try{geminiApiKey=await resolveGeminiApiKey({configKey:config.geminiApiKey});jevApiKey=await resolveApiKey({configKey:config.apiKey});}
catch(e){console.error(e.message);process.exit(e.code==='CANCELLED'?130:1);}
async function api(p,body){
  const u=new URL(p,url);if(!body)u.searchParams.set('session',session);
  const r=await fetch(u,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({session,...body}),signal:AbortSignal.timeout(35000)}:{signal:AbortSignal.timeout(35000)});
  const data=await r.json();if(!r.ok)throw Object.assign(Error(data.error||r.statusText),{status:r.status});return data;
}
/** The camera frame at time t (at or before the question's moment), as a file for the model ({mime_type, data}). */
async function frameOf(q,t,width){
  const u=new URL('/api/agent/frame',url);u.searchParams.set('session',session);u.searchParams.set('question_id',q.id);u.searchParams.set('t',t);u.searchParams.set('width',width);
  const r=await fetch(u,{signal:AbortSignal.timeout(20000)});
  if(!r.ok)throw Error((await r.json().catch(()=>({}))).error||`frame: HTTP ${r.status}`);
  return {mime_type:r.headers.get('content-type')||'image/jpeg',data:Buffer.from(await r.arrayBuffer()).toString('base64')};
}

process.title='genspatialui-agent';   // its name (the editor is genspatialui-system, the speech relay genspatialui-speech), its terminal's title too
// One bridge per session (scripts/bridge-lock.mjs): another live bridge answering this session, this one leaves
const dir=sessionDir(session,fileURLToPath(new URL('../',import.meta.url)));
{const c=claim(dir,{by:process.env.GSUI_BRIDGE_BY||'hand',parent:Number(process.env.GSUI_BRIDGE_PARENT)||null});
  if(!c.ok){console.log(`genspatialui-agent: bridge ${c.holder} already answers ${session}; leaving`);process.exit(0);}}
process.on('exit',()=>release(dir));for(const sig of ['SIGTERM','SIGINT','SIGHUP'])process.on(sig,()=>process.exit(0));
if(process.stdout.isTTY)process.stdout.write('\x1b]0;genspatialui-agent\x07');
console.log(`genspatialui-agent · ${provider} ${model} (${effort})\n${session} · ${url}`);
// The first call to the language model on a new connection is several seconds slower than later ones: warm it up at start.
{const t=Date.now();geminiAnswer({text:'Reply OK.'},{},{apiKey:geminiApiKey,model,effort}).then(()=>console.log(`  warm: language model ready (${Date.now()-t} ms)`),e=>console.log('  warm: '+e.message));}
// A bridge left running answers with the code it started with. So between questions it checks its code (scripts/*.mjs, the core in
// src/genui/, the apparatus in src/apparatus/rgb-2d/): changed, it runs a fresh bridge with the same arguments and waits on it, passing
// on a stop, so whoever started it still stops it.
const CODE=['./','../src/genui/','../src/apparatus/rgb-2d/'].flatMap(d=>readdirSync(new URL(d,import.meta.url)).filter(f=>f.endsWith('.mjs')).map(f=>fileURLToPath(new URL(d+f,import.meta.url))));
const stamp=()=>CODE.map(f=>{try{return statSync(f).mtimeMs;}catch{return 0;}}).join(),born=stamp();
function renewIfChanged(){
  if(stamp()===born)return false;console.log('  code changed: running a fresh bridge');
  const child=spawn(process.execPath,process.argv.slice(1),{stdio:'inherit',env:{...process.env,GSUI_BRIDGE_PARENT:String(process.pid)}});
  for(const sig of ['SIGTERM','SIGINT','SIGHUP']){process.removeAllListeners(sig);process.on(sig,()=>child.kill(sig));}
  child.on('exit',code=>process.exit(code??0));return true;
}
// the stream's ring buffer (one for the recording, whichever conversation asks), its frames cut while the question asking is the newest
let asking=null;const buffer=createRingBuffer({grab:(t,width)=>frameOf(asking,t,width)});
// how the buffer before now is shown to the composer when the route asks for it: a clip (default) or keyframes (--observe keyframes,
// or composerObservations in the config)
const observeMode=arg('observe')||config.composerObservations||'clip',observeAt=OBSERVE[observeMode];
if(!observeAt){console.error(`Unknown --observe ${observeMode}: clip or keyframes.`);process.exit(1);}
let warned=false;
for(;;){
  if(renewIfChanged())break;
  let q;try{q=await api('/api/agent/questions/next');warned=false;}catch(e){if(!warned)console.error(`Editor unreachable: ${e.message}; retrying…`);warned=true;await new Promise(r=>setTimeout(r,3000));continue;}
  if(!q.id)continue;
  const started=Date.now();let sending=Promise.resolve(),message='';
  const trace=(tool,text)=>{console.log(`  ${tool}: ${text.slice(0,300)}`);sending=sending.then(()=>api('/api/agent/questions/trace',{id:q.id,step:{kind:tool.endsWith('error')?'error':'tool',tool,text,at:Date.now()-started}})).catch(()=>{});};
  console.log(`? #${q.id}: ${q.text}`);
  try{
    const {request,log}=await api(`/api/agent/context?question_id=${q.id}`);
    const memory=recall(log,{id:request.id,t:request.t});
    trace('request',JSON.stringify(request));trace('memory',JSON.stringify(memory));
    // the route (the apparatus's): what the composer is shown. Jev, then the fast VLM on the frame now (cut once, shown to both)
    asking=q;const now=observeNow(buffer,request.t);
    const glance=({parts,...o})=>geminiRequest(parts.map(p=>p.type==='file'?fileParts([p.file])[0]:p),{apiKey:geminiApiKey,model:glanceModel,effort:'minimal',maxTokens:256,timeoutMs:15000,...o});
    const way=await route({request,memory,frame:()=>now[0].file},{decide:jevDecide(createJev({apiKey:jevApiKey,model:process.env.TYPESAFE_MODEL||config.jevModel||'jev-latest',trace})),glance,trace});
    trace('route',JSON.stringify(way));
    // the observations, from the ring buffer: none (elsewhere), the frame now alone, or the frame now and the buffer before it (a clip,
    // or keyframes, smaller); a frame that fails is left out
    const shown=way.observe==='none'?[]:way.observe==='now'?now:observeAt(buffer,request.t);
    const observations=await Promise.all(shown.map(async f=>{try{
      if(f.kind!=='clip')return {...f,file:await f.file};
      const frames=(await Promise.all(f.frames.map(x=>x.file.catch(()=>null)))).filter(Boolean);
      return {...f,frames:undefined,file:frames.length?await encodeClip(frames,f.fps):null};
    }catch(e){trace('frame_error',`${f.t} s: ${e.message}`);return {...f,frames:undefined,file:null};}}));
    if(way.observe!=='none'&&!observations[0].file)throw Error('No camera frame at the question.');
    if(way.observe!=='none')trace('frames',`${way.observe==='before'?`buffer ${buffer.seconds} s at ${buffer.fps} fps, ${observeMode}`:'now only'} · `+observations.filter(f=>f.file).map(f=>f.kind==='clip'?`${f.index}: clip ${f.t.toFixed(2)}–${f.t_end.toFixed(2)} s`:`${f.index}: ${f.t.toFixed(2)} s`).join(', '));
    // the composer's model (Gemini), the platform's, given to the core; its thinking low for a request not about the world in view
    const generate=({parts,...o})=>geminiRequest(parts.map(p=>p.type==='file'?fileParts([p.file])[0]:p),{apiKey:geminiApiKey,model,...o});
    const a=await compose({request,observations,memory},{generate,model,effort:way.effort??effort,trace});
    // grounding (the apparatus's): each named thing's outline on the frame its box was given on (SAM), kept beside the IR by its box
    const refs=a.ir.components.map(c=>c.visual_ref).filter(Boolean),grounding={};
    if(refs.length){const t0=Date.now();try{const {outlines}=await api('/api/agent/segment',{question_id:q.id,refs:refs.map(r=>({frame_t:r.frame_ts/1000,bbox_2d_norm:r.bbox_2d_norm}))});
      refs.forEach((r,i)=>{if(outlines[i])grounding[refKey(r)]={contour:outlines[i].contour,score:outlines[i].score};});
      trace('segment',`${outlines.filter(Boolean).length}/${refs.length} outline(s) · ${Date.now()-t0} ms`);}catch(e){trace('segment_error',e.message);}}
    await api('/api/agent/responses',{question_id:q.id,title:a.title,body:a.body,composition:a.ir,composer:{model,effort:way.effort??effort,observe:way.observe==='before'?observeMode:way.observe,route:{route:way.route,view:way.view,glance:glanceModel,steps:way.steps,elapsed_ms:way.elapsed_ms},observations:a.observations,dropped:a.dropped},grounding});
    // a thing the core anchors on it, followed after the answer: its track made now, with the answer, as a tracker running live would
    // follow it from here on (SAM's video model goes forward only); a replay only reads it (GET /api/agent/track), never makes one
    for(const c of a.ir.components.filter(anchored))api('/api/agent/track',{question_id:q.id,frame_t:c.visual_ref.frame_ts/1000,box:c.visual_ref.bbox_2d_norm,seconds:c.lifetime?.after_s??REPLY_S})
      .then(r=>trace('track',`${c.ui_id}: ${r.status}`)).catch(e=>trace('track_error',e.message));
    trace('answer',`${a.title} · ${a.body} · ${a.ir.components.length} component(s)`);message=a.title||'Answered';
  }catch(e){message=e.message;trace('agent_error',message);}
  await sending;
  await api('/api/agent/questions/done',{id:q.id,message,duration:(Date.now()-started)/1000}).catch(e=>console.error(e.message));
}
