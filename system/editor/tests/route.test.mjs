import test from 'node:test';
import assert from 'node:assert/strict';
import {route,routeState,ROUTES,SHOWN,ELSEWHERE_AT,GLANCE_SCHEMA} from '../src/apparatus/rgb-2d/route.mjs';
import {compose} from '../src/genui/composer.mjs';

const request=(query,pointer=null)=>({id:3,t:10,query,pointer,context:{}});
const memory={state:{},history:[{t:1,query:'what is on my to-do list',reply:{}},{t:2,command:{action:'Add',kind:'do',effect:'x'}},{t:4,query:'which jam has the least sugar',reply:{}}]};
const file={mime_type:'image/jpeg',data:'AA=='},frame=async()=>file;
const jev=(choice,probability)=>async()=>({route:{choice,probability}});
const looks=view=>{const calls=[];const glance=async x=>{calls.push(x);return {text:JSON.stringify({view})};};glance.calls=calls;return glance;};

test('route: elsewhere (Jev sure) is shown nothing and thinks low; the fast VLM is not asked',async()=>{
  let asked=null;const glance=looks('now');
  const way=await route({request:request('did the refund for my package come through'),memory,frame},{decide:async(stage,state,questions)=>{asked={stage,state,questions};return {route:{choice:'elsewhere',probability:.92}};},glance});
  assert.deepEqual([way.route,way.view,way.observe,way.effort],['elsewhere',null,'none','low']);
  assert.equal(glance.calls.length,0);
  assert.equal(asked.stage,'route');assert.deepEqual(Object.keys(asked.questions.route.options),Object.keys(ROUTES));
  assert.deepEqual(asked.state.earlier_requests,['what is on my to-do list','which jam has the least sugar']);   // words only
});

test('route: the world goes to the fast VLM on the frame now: now shows the frame now alone, before the buffer too',async()=>{
  const glance=looks('now');
  const now=await route({request:request('what is this'),memory,frame},{decide:jev('world',.9),glance});
  assert.deepEqual([now.route,now.view,now.observe,now.effort],['world','now',SHOWN.now.observe,null]);
  assert.deepEqual(glance.calls[0].parts.filter(p=>p.type==='file'),[{type:'file',file}]);assert.equal(glance.calls[0].schema,GLANCE_SCHEMA);
  const back=await route({request:request('where did I leave my cup'),memory,frame},{decide:jev('world',.9),glance:looks('before')});
  assert.deepEqual([back.view,back.observe],['before','before']);
  assert.deepEqual(back.steps.map(s=>[s.step,s.choice,s.by]),[['route','world','decision'],['view','before','decision']]);
});

test('route: unsure or failed, each step looks; pointing is the world by rule',async()=>{
  let calls=0;const pointed=await route({request:request('what is it',{point:[.5,.5]}),memory,frame},{decide:async()=>{calls++;return {route:{choice:'elsewhere'}};},glance:looks('now')});
  assert.deepEqual([pointed.view,pointed.steps[0].by,calls],['now','rule',0]);
  const unsure=await route({request:request('order the same again'),memory,frame},{decide:jev('elsewhere',ELSEWHERE_AT-.1),glance:looks('now')});
  assert.deepEqual([unsure.route,unsure.steps[0].by,unsure.observe],['world','unsure','now']);
  const errors=[];const failed=await route({request:request('what is it'),memory,frame},{decide:async()=>{throw Error('HTTP 500');},glance:async()=>{throw Error('timeout');},trace:k=>errors.push(k)});
  assert.deepEqual([failed.route,failed.view,errors],['world','before',['route_error','glance_error']]);
  const odd=await route({request:request('what is it'),memory,frame},{decide:jev('maybe'),glance:async()=>({text:'{"view":"later"}'})});
  assert.deepEqual(odd.steps.map(s=>s.by),['failure','failure']);
  assert.equal(routeState(request('x',{point:[0,0]}),null).pointing,true);
});

test('the composer calls the model it is given: with no observations it sends no file and names no frame',async()=>{
  const raw={action:{effect:'',consequential:false,status:'none'},reply:{title:'Refund received',text:'It came through.'},components:[],task_state_patch:{}};
  let sent=null;const generate=async x=>{sent=x;return {text:JSON.stringify(raw),usage:{},elapsedMs:5,firstTextMs:2};};
  const a=await compose({request:request('did the refund come through'),observations:[],memory},{generate,effort:'low'});
  assert.equal(a.title,'Refund received');assert.deepEqual(a.observations,[]);
  assert.equal(sent.effort,'low');assert.equal(sent.parts.filter(p=>p.type==='file').length,0);
  assert.match(sent.parts[1].text,/No frames/);
  await compose({request:request('what is this'),observations:[{index:0,t:10,before:0,file}],memory},{generate});
  assert.deepEqual(sent.parts.filter(p=>p.type==='file'),[{type:'file',file}]);assert.equal(sent.effort,null);
});
