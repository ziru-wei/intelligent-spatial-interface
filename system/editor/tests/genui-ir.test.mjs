import test from 'node:test';
import assert from 'node:assert/strict';
// The Spatial IR (src/genui/ir.mjs) and what the core and the Stage 1 apparatus read from it.
import {boxToNorm,normalize} from '../src/genui/ir.mjs';
import {stateAt,alive,regionOf as where,anchored,REPLY_S} from '../src/genui/placement.mjs';
import {trackAt,moveOutline} from '../src/apparatus/rgb-2d/ground.mjs';

test('the model box [ymin, xmin, ymax, xmax] 0–1000 becomes [x_min, y_min, x_max, y_max] 0–1',()=>{
  assert.deepEqual(boxToNorm([100,200,300,600]),[.2,.1,.6,.3]);
  assert.deepEqual(boxToNorm([300,600,100,200]),[.2,.1,.6,.3]);   // corners in any order
  assert.equal(boxToNorm([100,200,101,201]),null);                // too small to be a thing
  assert.equal(boxToNorm([1,2,3]),null);
});

test('normalize keeps targets on frames shown and drops what cannot be kept',()=>{
  const frames=[{index:0,t:30.5},{index:1,t:27.5}];
  const {ir,dropped}=normalize({reply:{title:'Here',text:'On the shelf.'},components:[
    {ui_id:'mark it',op:'create',primitive:'Object Annotation',placement:'On-Object',title:'Ice cream',text:'',target:{frame:1,box_2d:[100,200,300,600],label:'pint'}},
    {ui_id:'far',op:'create',primitive:'Replica',placement:'World-Fixed',title:'x',text:'',target:{frame:7,box_2d:[0,0,500,500],label:'x'}},
    {ui_id:'bad',op:'create',primitive:'Hologram',placement:'On-Object',title:'',text:''},
    {ui_id:'go',op:'create',primitive:'Guidance',placement:'World-Fixed',title:'Bakery',text:'',direction:'left',destination:'aisle 4',after_s:9999}],
    task_state_patch:{active_task:'shopping',subgoals:[{id:'milk',label:'Milk',status:'pending'}]}},frames);
  assert.equal(ir.components.length,3);
  const [mark,far,go]=ir.components;
  assert.equal(mark.ui_id,'mark_it');
  assert.deepEqual(mark.visual_ref,{source:'video_frame',frame_ts:27500,bbox_2d_norm:[.2,.1,.6,.3],label:'pint',registry_id:null});
  assert.equal(far.visual_ref,null);
  assert.deepEqual(go.guidance,{direction:'left',destination:'aisle 4'});
  assert.equal(go.lifetime.after_s,600);
  assert.equal(ir.task_state_patch.active_task,'shopping');
  assert.equal(dropped.length,2);
  assert.deepEqual(Object.keys(ir),['version','action','reply','components','task_state_patch']);   // the IR names no apparatus
});

test('placement: state at a moment, lifetimes and where a part stands',()=>{
  const timeline={3:{t:10,active_ui_state:[]},5:{t:20,active_ui_state:[]}};
  assert.equal(stateAt(timeline,9),null);
  assert.equal(stateAt(timeline,19.97,.11).id,5);                 // within the apparatus's tolerance (a video's frame period)
  assert.equal(stateAt(timeline,19.97).id,3);
  assert.equal(stateAt(timeline,40).id,5);
  const mark={primitive:'Object Annotation',placement:'On-Object',lifetime:{after_s:null},visual_ref:{frame_ts:20000,bbox_2d_norm:[.1,.1,.2,.2]}};
  assert.equal(alive({created_t:20,component:mark},20+REPLY_S),true);
  assert.equal(alive({created_t:20,component:mark},21+REPLY_S),false);   // no tracking: a mark lasts as long as its reply
  assert.equal(alive({created_t:20,component:{...mark,primitive:'Panel & List'}},500),true);
  assert.equal(where(mark,20),'thing');
  assert.equal(where(mark,20.05,undefined,.11),'thing');
  assert.equal(where(mark,22),'side');
  assert.equal(where({...mark,primitive:'Replica'},20),'side');
  assert.equal(where({primitive:'Panel & List',placement:'Reply-Area'},1),'reply');
  assert.equal(where({primitive:'Guidance',placement:'World-Fixed'},1),'edge');
});

test('grounding (the apparatus\'s): a track entry nearest the moment shown; placement: where the part stands then',()=>{
  const track={t0:20,times:[20,20.1,20.2,20.3],frames:[{box:[.1,.1,.2,.2]},{box:[.2,.1,.3,.2]},null,{box:[.4,.1,.5,.2]}]};
  assert.deepEqual(trackAt(track,20.12),{box:[.2,.1,.3,.2]});
  assert.equal(trackAt(track,20.19),null);                    // out of view then
  assert.equal(trackAt(track,25),undefined);                   // past the track
  const mark={primitive:'Object Annotation',placement:'On-Object',visual_ref:{frame_ts:20000,bbox_2d_norm:[.1,.1,.2,.2]}};
  assert.equal(anchored(mark),true);
  assert.equal(anchored({...mark,primitive:'Replica'}),false);
  assert.equal(anchored({...mark,op:'dismiss'}),false);   // a part taken away is not followed
  assert.equal(anchored({primitive:'Panel & List',placement:'World-Fixed',visual_ref:mark.visual_ref}),false);
  assert.equal(where(mark,20.3,{box:[.4,.1,.5,.2]}),'thing');
  assert.equal(where(mark,20.3,undefined),'side');
});

test('a followed target moves smoothly between its track entries, its nearer outline carried along',()=>{
  const sq=[[[.1,.1],[.2,.1],[.2,.2],[.1,.2]]];
  const track={t0:0,times:[0,.1],frames:[{box:[.1,.1,.2,.2],contour:sq},{box:[.3,.1,.4,.2],contour:sq.map(p=>p.map(([x,y])=>[x+.2,y]))}]};
  const e=trackAt(track,.025);
  assert.deepEqual(e.box.map(v=>+v.toFixed(3)),[.15,.1,.25,.2]);
  assert.deepEqual(e.contour[0][0].map(v=>+v.toFixed(3)),[.15,.1]);   // the first entry's shape, moved with the box
  assert.deepEqual(moveOutline(sq,[.1,.1,.2,.2],[.1,.1,.3,.3])[0][2].map(v=>+v.toFixed(3)),[.3,.3]);   // and scaled
});
