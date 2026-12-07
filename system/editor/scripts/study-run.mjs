#!/usr/bin/env node
// Answer one participant's study requests on one clip again with the composer (src/genui/composer.mjs), in the order of their moments, so
// each sees the state the earlier answers left (memory). Each new answer joins its request's replay history as a `replay-text-batch`
// version; a failed one is deleted. Prints what each answer composed and how long it took.
//   node scripts/study-run.mjs --clip shopping-03 --participant Pilot03 [--url http://127.0.0.1:8766] [--config agent-config.local.json]
// Needs the server running. Starts the clip's agent bridge itself (and stops it after), unless --no-bridge.
import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const root=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const arg=(name,fallback)=>{const i=process.argv.indexOf('--'+name);return i>0?process.argv[i+1]:fallback;};
const url=arg('url','http://127.0.0.1:8766'),clipArg=arg('clip'),who=arg('participant'),config=arg('config','agent-config.local.json'),timeoutS=Number(arg('timeout',120));
if(!clipArg||!who){console.error('Usage: study-run.mjs --clip <clip> --participant <id>');process.exit(2);}
const scenarios=path.join(root,'spaces/study/scenarios'),clip=fs.readdirSync(scenarios).find(c=>c===clipArg)||fs.readdirSync(scenarios).find(c=>c.startsWith(clipArg));
if(!clip){console.error(`No study clip ${clipArg}.`);process.exit(2);}
const agentDir=path.join(scenarios,clip,'agent'),session=`/system/editor/spaces/study/scenarios/${clip}/session.json`;
// the server writes a conversation in place: a read caught mid-write is tried again
const read=f=>{for(let n=0;;n++){try{return JSON.parse(fs.readFileSync(path.join(agentDir,f+'.json'),'utf8'));}catch(e){if(n>=20||!(e instanceof SyntaxError))throw e;Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,100);}}};
const conv=fs.readdirSync(agentDir).filter(f=>/^\d.*\.json$/.test(f)).map(f=>read(f.slice(0,-5))).find(c=>c.study?.participant===who);
if(!conv){console.error(`${who} has no requests on ${clip}.`);process.exit(2);}
const requests=conv.questions.filter(q=>!q.replay_of&&q.replay_for==null&&q.study?.valid!==false).sort((a,b)=>a.t-b.t||a.id-b.id);
const post=(p,body)=>fetch(new URL(p,url),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({session,conversation:conv.id,...body})}).then(async r=>{const d=await r.json();if(!r.ok)throw Error(d.error||r.statusText);return d;});

let bridge=null;
if(!process.argv.includes('--no-bridge')){
  bridge=spawn(process.execPath,['scripts/agent-bridge.mjs','--url',url,'--session',`./spaces/study/scenarios/${clip}/session.json`,'--config',config],{cwd:root,stdio:['ignore','ignore','inherit'],detached:true});
  const stop=()=>{try{process.kill(-bridge.pid);}catch{}};process.on('exit',stop);process.on('SIGINT',()=>process.exit(130));
}
console.log(`${clip} · ${who} · ${requests.length} request(s)`);
const report=[];
for(const r of requests){
  const asked=await post('/api/agent/questions',{frame:r.frame,t:r.t,text:r.text,replay_for:r.id,how:'replay-text-batch'});
  const until=Date.now()+timeoutS*1000;let q;
  for(;;){q=read(conv.id).questions.find(x=>x.id===asked.id);if(['answered','failed'].includes(q?.status)||Date.now()>until)break;await new Promise(ok=>setTimeout(ok,500));}
  const c=read(conv.id),resp=c.responses.find(x=>x.question_id===asked.id),ir=resp?.composition;
  if(q?.status!=='answered'){console.log(`  q${r.id} t=${r.t} «${r.text}»: ${q?.status||'gone'} ${q?.message||'(timed out)'}`);await post('/api/agent/questions/delete',{id:asked.id}).catch(()=>{});report.push({id:r.id,status:q?.status||'timeout'});continue;}
  const parts=(ir?.components||[]).map(x=>`${x.op} ${x.primitive} @${x.placement}${x.visual_ref?` [box on ${x.visual_ref.frame_ts/1000}s]`:''}`);
  console.log(`  q${r.id} t=${r.t} «${r.text}» → v${asked.id} · ${q.latency}s · ${ir?.reply?.title||''}: ${ir?.reply?.text||''}`);
  for(const p of parts)console.log(`      ${p}`);
  if(resp?.composer?.dropped?.length)console.log(`      dropped: ${resp.composer.dropped.join('; ')}`);
  report.push({id:r.id,version:asked.id,latency:q.latency,components:parts});
}
process.exit(report.every(x=>x.version)?0:1);
