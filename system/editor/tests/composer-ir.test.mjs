import test from 'node:test';
import assert from 'node:assert/strict';
import {boxToNorm,normalize} from '../scripts/composer-ir.mjs';
import {keyframes} from '../scripts/composer.mjs';
import {stateAt,alive,where,trackAt,tracked,REPLY_S} from '../src/realizer-2d.mjs';

test('the model box [ymin, xmin, ymax, xmax] 0–1000 becomes [x_min, y_min, x_max, y_max] 0–1',()=>{
  assert.deepEqual(boxToNorm([100,200,300,600]),[.2,.1,.6,.3]);
  assert.deepEqual(boxToNorm([300,600,100,200]),[.2,.1,.6,.3]);   // corners in any order
  assert.equal(boxToNorm([100,200,101,201]),null);                // too small to be a thing
  assert.equal(boxToNorm([1,2,3]),null);
});

test('keyframes: the question moment first, then earlier ones, none before the recording',()=>{
  assert.deepEqual(keyframes(10).map(f=>[f.index,f.t]),[[0,10],[1,7],[2,2]]);
});

test('normalize keeps targets on frames shown and drops what cannot be kept',()=>{
  const frames=[{index:0,t:30.5},{index:1,t:27.5}];
  const ir=normalize({reply:{title:'Here',text:'On the shelf.'},components:[
    {ui_id:'mark it',op:'create',primitive:'Object Annotation',placement:'On-Object',title:'Ice cream',text:'',target:{frame:1,box_2d:[100,200,300,600],label:'pint'}},
    {ui_id:'far',op:'create',primitive:'Replica',placement:'World-Fixed',title:'x',text:'',target:{frame:7,box_2d:[0,0,500,500],label:'x'}},
    {ui_id:'bad',op:'create',primitive:'Hologram',placement:'On-Object',title:'',text:''},
    {ui_id:'go',op:'create',primitive:'Guidance',placement:'World-Fixed',title:'Bakery',text:'',direction:'left',destination:'aisle 4',after_s:9999}],
    task_state_patch:{active_task:'shopping',subgoals:[{id:'milk',label:'Milk',status:'pending'}]}},frames);
  assert.equal(ir.components.length,3);
  const [mark,far,go]=ir.components;
  assert.equal(mark.ui_id,'mark_it');
  assert.deepEqual(mark.visual_ref,{source:'video_frame',frame_ts:27500,frame_t:27.5,bbox_2d_norm:[.2,.1,.6,.3],label:'pint',registry_id:null});
  assert.equal(far.visual_ref,null);
  assert.deepEqual(go.guidance,{direction:'left',destination:'aisle 4'});
  assert.equal(go.lifetime.after_s,600);
  assert.equal(ir.task_state_patch.active_task,'shopping');
  assert.equal(ir.dropped.length,2);
  assert.deepEqual(ir.frames,[{index:0,t:30.5,ts_ms:30500},{index:1,t:27.5,ts_ms:27500}]);
});

test('the 2D realizer: state at a moment, lifetimes and where a part stands',()=>{
  const timeline={3:{t:10,active_ui_state:[]},5:{t:20,active_ui_state:[]}};
  assert.equal(stateAt(timeline,9),null);
  assert.equal(stateAt(timeline,19.97).id,5);                     // on the frame shown, a question between frames
  assert.equal(stateAt(timeline,40).id,5);
  const mark={primitive:'Object Annotation',placement:'On-Object',lifetime:{after_s:null},visual_ref:{frame_t:20,bbox_2d_norm:[.1,.1,.2,.2]}};
  assert.equal(alive({created_t:20,component:mark},20+REPLY_S),true);
  assert.equal(alive({created_t:20,component:mark},21+REPLY_S),false);   // no tracking: a mark lasts as long as its reply
  assert.equal(alive({created_t:20,component:{...mark,primitive:'Panel & List'}},500),true);
  assert.equal(where(mark,20),'box');
  assert.equal(where(mark,22),'side');
  assert.equal(where({...mark,primitive:'Replica'},20),'side');
  assert.equal(where({primitive:'Panel & List',placement:'Reply-Area'},1),'reply');
  assert.equal(where({primitive:'Guidance',placement:'World-Fixed'},1),'edge');
});

test('a consequential action is done only once proposed: else it stays proposed, with a card to confirm it',()=>{
  const raw={action:{effect:'Order Sierra Blend beans, delivery in 5 days',consequential:true,status:'done'},reply:{title:'Ordered',text:'Done.'},components:[],task_state_patch:{}};
  const first=normalize(raw,[{index:0,t:1}]);
  assert.equal(first.action.status,'proposed');
  assert.deepEqual(first.components.map(c=>[c.primitive,c.actions.map(a=>a.label)]),[['Control & Action Card',['Confirm','Cancel']]]);
  const confirmed=normalize(raw,[{index:0,t:5}],{pending:{effect:'Order Sierra Blend beans',status:'proposed'}});
  assert.equal(confirmed.action.status,'done');
  assert.equal(confirmed.components.length,0);
  assert.equal(normalize({...raw,action:{effect:'Timer 4 min',consequential:false,status:'done'}},[{index:0,t:1}]).action.status,'done');
});

test('a followed target: its track entry nearest the moment shown, and where the part stands then',()=>{
  const track={t0:20,times:[20,20.1,20.2,20.3],frames:[{box:[.1,.1,.2,.2]},{box:[.2,.1,.3,.2]},null,{box:[.4,.1,.5,.2]}]};
  assert.deepEqual(trackAt(track,20.12),{box:[.2,.1,.3,.2]});
  assert.equal(trackAt(track,20.19),null);                    // out of view then
  assert.equal(trackAt(track,25),undefined);                   // past the track
  const mark={primitive:'Object Annotation',placement:'On-Object',visual_ref:{frame_t:20,bbox_2d_norm:[.1,.1,.2,.2]}};
  assert.equal(tracked(mark),true);
  assert.equal(tracked({...mark,primitive:'Replica'}),false);
  assert.equal(tracked({primitive:'Panel & List',placement:'World-Fixed',visual_ref:mark.visual_ref}),false);
  assert.equal(where(mark,20.3,{box:[.4,.1,.5,.2]}),'box');
  assert.equal(where(mark,20.3,undefined),'side');
});
