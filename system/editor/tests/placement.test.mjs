// The GenUI core's layout (src/genui/placement.mjs, representation.mjs, interaction.mjs), with no apparatus: what is on the view, as
// which form, where it stands clear, and how a card answers a command.
import test from 'node:test';
import assert from 'node:assert/strict';
import {scene,arrange,panelRect,labelRect,SETTLED_S} from '../src/genui/placement.mjs';
import {FEEDBACK} from '../src/genui/interaction.mjs';

const mark={ui_id:'cup',op:'create',primitive:'Object Annotation',placement:'On-Object',title:'Cup',visual_ref:{frame_ts:10000,bbox_2d_norm:[.1,.5,.3,.9]},lifetime:{after_s:8}};
const card={ui_id:'order',op:'create',primitive:'Control & Action Card',placement:'Reply-Area',title:'Order',actions:[{label:'Confirm',effect:'Ordered',kind:'confirm'}],lifetime:{}};
const timeline={5:{t:10,seq:0,reply:{title:'Here',text:'The cup.'},active_ui_state:[{ui_id:'cup',question_id:5,created_t:10,component:mark},{ui_id:'order',question_id:5,created_t:10,component:card}]},
  c1:{t:12,seq:1,active_ui_state:[{ui_id:'cup',question_id:5,created_t:10,component:mark}],command:{id:1,op:'press',action:'Confirm',kind:'confirm',effect:'Ordered'},
    settled:[{ui_id:'order',kind:'confirm',label:'Confirm',effect:'Ordered',component:card}]}};

test('placement adapts a part on a thing: on it where the apparatus has it, beside the view once it is not',()=>{
  // the apparatus's grounding, as placement asks it: known at 10 and 10.1, out of view at 10.2, nothing known after
  const where={10:[.1,.5,.3,.9],10.1:[.2,.5,.4,.9],10.2:null};
  const anchorOf=(c,{tf})=>tf in where?where[tf]&&{box:where[tf],shape:'outline'}:undefined;
  const at=t=>scene({t,timeline,anchorOf}).parts.find(p=>p.ui_id==='cup');
  assert.deepEqual([at(10).region,at(10).form,at(10).anchor],['thing','mark',{box:[.1,.5,.3,.9],shape:'outline'}]);
  assert.equal(at(10.2),undefined);   // a mark whose thing left the view goes
  assert.deepEqual(scene({t:10,timeline}).parts.find(p=>p.ui_id==='cup').anchor,{box:[.1,.5,.3,.9],shape:null});   // nothing known: the IR's own box on its frame
  assert.equal(scene({t:11,timeline}).parts.find(p=>p.ui_id==='cup').region,'side');   // nothing known, off its frame: beside the view
});

test('the reply stands with its answer for a while, then goes',()=>{
  assert.deepEqual(scene({t:10.5,timeline:{5:timeline[5]}}).reply,{question_id:5,title:'Here',text:'The cup.'});
  assert.equal(scene({t:30,timeline:{5:timeline[5]}}).reply,null);
});

test('a press settles its card: the core gives its feedback and timing, then it is gone',()=>{
  const s=t=>scene({t,timeline}).parts.find(p=>p.ui_id==='order');
  assert.equal(s(11).feedback,null);
  assert.equal(s(11).asks,true);
  assert.deepEqual(s(12.1).feedback,{kind:'confirm',n:0,label:'Confirm',effect:'Ordered',...FEEDBACK.confirm});
  assert.equal(s(12.1).asks,false);
  assert.equal(s(12+SETTLED_S+.5),undefined);
});

test('representation: a part\'s form and content follow its primitive and region, a list\'s items their subgoals',()=>{
  const list={ui_id:'list',op:'create',primitive:'Panel & List',placement:'World-Fixed',title:'Groceries',items:[{label:'Milk',status:'pending',subgoal_id:'milk'}],lifetime:{}};
  const tl={7:{t:1,seq:0,task_state:{subgoals:[{id:'milk',label:'Milk',status:'done'}]},active_ui_state:[{ui_id:'list',question_id:7,created_t:1,component:list}]}};
  const p=scene({t:2,timeline:tl}).parts[0];
  assert.deepEqual([p.region,p.form,p.content.items],['side','card',[{label:'Milk',status:'done'}]]);
});

test('the reply panel stands clear of what is marked, and does not jump to and fro',()=>{
  const panel={w:.3,h:.3},left=[{ui_id:'cup',box:[.05,.6,.3,.95]}];
  assert.equal(arrange({targets:left,panel}).panel.side,'right');
  const right=arrange({targets:left,panel});
  // a thing under both corners alike: the panel stays where it was (it moves only when the other side covers clearly less)
  assert.equal(arrange({targets:[{ui_id:'cup',box:[.25,.7,.75,.95]}],panel,prev:right}).panel.side,'right');
  assert.equal(arrange({targets:[{ui_id:'cup',box:[.6,.6,.95,.95]}],panel,prev:right}).panel.side,'left');
  assert.deepEqual(panelRect(panel,'left').map(v=>+v.toFixed(2)),[.03,.66,.33,.96]);
});

test('a label hangs toward the side with more room, and on the other side when the panel would cover it',()=>{
  const l={w:.1,h:.05,lead:.03};
  assert.equal(arrange({targets:[{ui_id:'a',box:[.6,.2,.7,.3]}],labels:{a:l}}).labels.a,'l');
  assert.equal(arrange({targets:[{ui_id:'a',box:[.2,.2,.3,.3]}],labels:{a:l}}).labels.a,'r');
  const box=[.36,.75,.4,.8],panel={w:.3,h:.3};   // its right label falls on a panel kept on the right
  assert.ok(labelRect(box,l,'r')[2]>.4);
  assert.equal(arrange({targets:[{ui_id:'a',box}],labels:{a:l},panel:{w:.55,h:.3},prev:{panel:{side:'right'}}}).labels.a,'l');
  // a thing filling the view's right half: its label stays in view (under the panel rather than off the view)
  assert.equal(arrange({targets:[{ui_id:'a',box:[.51,0,1,.97]}],labels:{a:{w:.17,h:.09,lead:.02}},panel:{w:.39,h:.47}}).labels.a,'l');
});
