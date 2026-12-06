#!/usr/bin/env node
// The agent bridge (modos-agent) for one recording: takes each asked question from the server and composes its answer (Layer 2,
// scripts/composer.mjs): the question, what is known around it and Layer 1's state (GET /api/agent/context), and the camera frames at
// its moment and a few earlier ones (GET /api/agent/frame?t=, never later: causal), to Gemini; the Spatial IR it returns is posted with
// the answer's text (POST /api/agent/responses {composition}) and drawn by the editor (src/realizer-2d.mjs).
import {readFileSync,readdirSync,statSync} from 'node:fs';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {geminiAnswer} from './gemini-answer.mjs';
import {compose,keyframes} from './composer.mjs';
import {answerSettings} from './answer-settings.mjs';
import {claim,release,sessionDir} from './bridge-lock.mjs';
import {resolveGeminiApiKey} from './api-key.mjs';
const arg=(name,fallback)=>{const i=process.argv.indexOf('--'+name);return i>0?process.argv[i+1]:fallback;};
const url=arg('url','http://127.0.0.1:8766'),session=arg('session','./spaces/demo/scenarios/demo/session.json');
const configPath=arg('config',fileURLToPath(new URL('../agent-config.local.json',import.meta.url)));
let config={};try{config=JSON.parse(readFileSync(configPath,'utf8'));}catch(e){if(e.code!=='ENOENT')throw Error('Cannot read local agent config; check its JSON.');}
const {provider,model:answerModel}=answerSettings(config,{provider:arg('provider'),model:arg('model')});
if(provider!=='gemini'){console.error('The composer needs Gemini (it looks at the frames): set answerProvider to gemini.');process.exit(1);}
// the composer's model and effort: composerModel / composerEffort in the config, else the answer model at low effort
const model=arg('model')||config.composerModel||answerModel,effort=arg('effort')||config.composerEffort||'low';
let geminiApiKey;
try{geminiApiKey=await resolveGeminiApiKey({configKey:config.geminiApiKey});}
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

process.title='modos-agent';   // its name (the editor is modos-system, the speech relay modos-speech), its terminal's title too
// One bridge per session (scripts/bridge-lock.mjs): another live bridge answering this session, this one leaves
const dir=sessionDir(session,fileURLToPath(new URL('../',import.meta.url)));
{const c=claim(dir,{by:process.env.MODOS_BRIDGE_BY||'hand',parent:Number(process.env.MODOS_BRIDGE_PARENT)||null});
  if(!c.ok){console.log(`modos-agent: bridge ${c.holder} already answers ${session}; leaving`);process.exit(0);}}
process.on('exit',()=>release(dir));for(const sig of ['SIGTERM','SIGINT','SIGHUP'])process.on(sig,()=>process.exit(0));
if(process.stdout.isTTY)process.stdout.write('\x1b]0;modos-agent\x07');
console.log(`modos-agent · ${provider} ${model} (${effort})\n${session} · ${url}`);
// The first call to the language model on a new connection is several seconds slower than later ones: warm it up at start.
{const t=Date.now();geminiAnswer({text:'Reply OK.'},{},{apiKey:geminiApiKey,model,effort}).then(()=>console.log(`  warm: language model ready (${Date.now()-t} ms)`),e=>console.log('  warm: '+e.message));}
// A bridge left running answers with the code it started with. So between questions it checks its code (scripts/*.mjs): changed, it
// runs a fresh bridge with the same arguments and waits on it, passing on a stop, so whoever started it still stops it.
const CODE=readdirSync(new URL('./',import.meta.url)).filter(f=>f.endsWith('.mjs')).map(f=>fileURLToPath(new URL(f,import.meta.url)));
const stamp=()=>CODE.map(f=>{try{return statSync(f).mtimeMs;}catch{return 0;}}).join(),born=stamp();
function renewIfChanged(){
  if(stamp()===born)return false;console.log('  code changed: running a fresh bridge');
  const child=spawn(process.execPath,process.argv.slice(1),{stdio:'inherit',env:{...process.env,MODOS_BRIDGE_PARENT:String(process.pid)}});
  for(const sig of ['SIGTERM','SIGINT','SIGHUP']){process.removeAllListeners(sig);process.on(sig,()=>child.kill(sig));}
  child.on('exit',code=>process.exit(code??0));return true;
}
let warned=false;
for(;;){
  if(renewIfChanged())break;
  let q;try{q=await api('/api/agent/questions/next');warned=false;}catch(e){if(!warned)console.error(`Editor unreachable: ${e.message}; retrying…`);warned=true;await new Promise(r=>setTimeout(r,3000));continue;}
  if(!q.id)continue;
  const started=Date.now();let sending=Promise.resolve(),message='';
  const trace=(tool,text)=>{console.log(`  ${tool}: ${text.slice(0,300)}`);sending=sending.then(()=>api('/api/agent/questions/trace',{id:q.id,step:{kind:tool.endsWith('error')?'error':'tool',tool,text,at:Date.now()-started}})).catch(()=>{});};
  console.log(`? #${q.id}: ${q.text}`);
  try{
    const context=await api(`/api/agent/context?question_id=${q.id}`);
    trace('context',JSON.stringify(context));
    // the question's frame (full size) and earlier keyframes (smaller), fetched together; a frame that fails is left out
    const frames=await Promise.all(keyframes(q.t).map(async f=>{try{return {...f,file:await frameOf(q,f.t,f.index===0?960:512)};}catch(e){trace('frame_error',`${f.t} s: ${e.message}`);return f;}}));
    if(!frames[0].file)throw Error('No camera frame at the question.');
    trace('frames',frames.filter(f=>f.file).map(f=>`${f.index}: ${f.t.toFixed(2)} s`).join(', '));
    const a=await compose(q,context,frames,{apiKey:geminiApiKey,model,effort,trace});
    // the targets' outlines (SAM, on the frames their boxes were given on): the realizer draws a thing's contour, not its box
    const refs=a.ir.components.map(c=>c.visual_ref).filter(Boolean);
    if(refs.length){const t0=Date.now();try{const {outlines}=await api('/api/agent/segment',{question_id:q.id,refs:refs.map(r=>({frame_t:r.frame_t,bbox_2d_norm:r.bbox_2d_norm}))});
      refs.forEach((r,i)=>{if(outlines[i])Object.assign(r,{contour:outlines[i].contour,mask_score:outlines[i].score});});
      trace('segment',`${outlines.filter(Boolean).length}/${refs.length} outline(s) · ${Date.now()-t0} ms`);}catch(e){trace('segment_error',e.message);}}
    await api('/api/agent/responses',{question_id:q.id,title:a.title,body:a.body,composition:a.ir});
    trace('answer',`${a.title} · ${a.body} · ${a.ir.components.length} component(s)`);message=a.title||'Answered';
  }catch(e){message=e.message;trace('agent_error',message);}
  await sending;
  await api('/api/agent/questions/done',{id:q.id,message,duration:(Date.now()-started)/1000}).catch(e=>console.error(e.message));
}
