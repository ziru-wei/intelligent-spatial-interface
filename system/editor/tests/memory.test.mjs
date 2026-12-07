// The GenUI core's memory, policy and interaction (src/genui/memory.mjs, policy.mjs, interaction.mjs): a pure fold of the event log
// (answers with their IR as written, and direct-manipulation commands), with no apparatus and no server.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as memory from '../src/genui/memory.mjs';
import {policy} from '../src/genui/policy.mjs';
import {command,decide,target} from '../src/genui/interaction.mjs';
import {normalize} from '../src/genui/ir.mjs';

const ir=(components=[],patch={},action)=>({version:1,reply:{title:'',text:''},components,task_state_patch:patch,...(action?{action}:{})});
const part=(ui_id,{op='create',primitive='Panel & List',lifetime={},...kw}={})=>({ui_id,op,primitive,placement:'World-Fixed',title:kw.title??ui_id,lifetime,...kw});
const ids=s=>s.active_ui_state.map(u=>u.ui_id);
const answer=(id,t,x,question_id=id,query='Q')=>({id,question_id,t,query,ir:x});
const order=part('order',{primitive:'Control & Action Card',actions:[{label:'Confirm',effect:'Order placed',kind:'confirm'},{label:'Cancel',effect:'Nothing',kind:'cancel'}]});
const cart=part('cart',{primitive:'Control & Action Card',actions:[{label:'Add to list',effect:'Milk added to the shopping list',kind:'do'}]});
const propose=ir([order],{},{effect:'Order beans',consequential:true,status:'proposed'});

test('create, update and dismiss by ui_id',()=>{
  const s=memory.empty();
  memory.apply(s,ir([part('list')]),1,10);
  memory.apply(s,ir([part('list',{op:'update',title:'List 2'}),part('mark',{primitive:'Object Annotation'})]),2,20);
  assert.deepEqual(ids(s),['list','mark']);
  assert.equal(s.active_ui_state[0].component.title,'List 2');assert.equal(s.active_ui_state[0].updated_t,20);
  memory.apply(s,ir([part('mark',{op:'dismiss'})]),3,30);
  assert.deepEqual(ids(s),['list']);
});

test('a task change clears its subgoals and the UI bound to it; subgoals done dismiss what waits for them',()=>{
  const s=memory.empty();
  memory.apply(s,ir([part('list',{bound_task:true}),part('note')],{active_task:'shopping',subgoals:[{id:'milk',label:'Milk',status:'pending'}]}),1,5);
  memory.apply(s,ir([],{subgoals:[{id:'milk',label:'Milk',status:'done'}]}),2,6);
  assert.equal(s.task_state.subgoals[0].status,'done');
  memory.apply(s,ir([],{active_task:'cooking'}),3,7);
  assert.deepEqual(s.task_state,{active_task:'cooking',stage:null,subgoals:[],context_note:null});
  assert.deepEqual(ids(s),['note']);
  const t=memory.empty();
  memory.apply(t,ir([part('list',{lifetime:{on_subgoals_done:true}})],{active_task:'t',subgoals:[{id:'a',label:'A',status:'pending'}]}),1,1);
  memory.apply(t,ir([],{subgoals:[{id:'a',label:'A',status:'done'}]}),2,2);
  assert.deepEqual(t.active_ui_state,[]);
});

test('folded in the order of moments; before() is causal and leaves out the request itself',()=>{
  // request 2 is asked earlier in the recording than 1; its answer shown is version 3
  const log={answers:[answer(2,10,ir([part('a2')]),3),answer(1,20,ir([part('b')]))],commands:[]};
  const tl=memory.timeline(log);
  assert.deepEqual(Object.entries(tl).sort((a,b)=>a[1].seq-b[1].seq).map(([k])=>k),['3','1']);
  assert.deepEqual(ids(tl[1]),['a2','b']);
  const three={answers:[answer(1,10,ir([part('a')])),answer(2,20,ir([part('b')])),answer(3,30,ir([part('c')]))],commands:[]};
  assert.deepEqual(ids(memory.before(three,{id:2,t:20})),['a']);   // request 2 answered again sees request 1 only
});

test('the request after a proposal settles it, or it lapses',()=>{
  const s=memory.empty();
  memory.apply(s,ir([order,part('note')],{},propose.action),1,1);
  assert.deepEqual(s.pending_action,{effect:'Order beans',status:'proposed',ui_ids:['order'],subgoal_id:null});
  memory.apply(s,ir([],{},{effect:'Order beans',consequential:true,status:'done'}),2,2);
  assert.equal(s.pending_action,null);assert.deepEqual(ids(s),['note']);
  for(const then of [{effect:'',consequential:false,status:'none'},{effect:'Timer 4 min',consequential:false,status:'done'}]){
    const x=memory.empty();memory.apply(x,ir([order,part('note')],{},propose.action),1,1);
    memory.apply(x,ir([],{},then),2,2);
    assert.equal(x.pending_action,null);assert.deepEqual(ids(x),['note']);assert.match(x.log.at(-1).change,/^lapsed/);
  }
});

test('policy: a consequential action done with none proposed stays proposed, with a card; the IR itself is kept as written',()=>{
  const raw={action:{effect:'Order Sierra Blend beans',consequential:true,status:'done'},reply:{title:'Ordered',text:'Done.'},components:[],task_state_patch:{}};
  const {ir:written}=normalize(raw,[{index:0,t:1}]);
  assert.equal(written.action.status,'done');                                   // as the model wrote it
  const {ir:carried,notes}=policy(written,memory.empty());
  assert.equal(carried.action.status,'proposed');assert.equal(notes.length,1);
  assert.deepEqual(carried.components.map(c=>[c.primitive,c.actions.map(a=>a.label)]),[['Control & Action Card',['Confirm','Cancel']]]);
  assert.equal(written.action.status,'done');assert.equal(written.components.length,0);   // never changed in place
  assert.equal(policy(written,{pending_action:{effect:'Order Sierra Blend beans'}}).ir.action.status,'done');   // confirmed by voice
  const s=memory.empty();memory.apply(s,written,1,1);                           // memory folds it through policy
  assert.equal(s.pending_action.effect,'Order Sierra Blend beans');assert.deepEqual(s.outbox,[]);
});

test('a command is checked, then decided by its action\'s kind: confirm sends and settles, cancel sends nothing, do keeps the card',()=>{
  assert.equal(command({op:'drag',ui_id:'x',kind:'do',t:1}),null);
  assert.equal(command({op:'press',ui_id:'x',action:'Confirm',t:1}),null);        // a label is not a command: its kind is
  assert.deepEqual(command({op:'press',ui_id:'order',kind:'confirm',t:3,extra:1}),{op:'press',ui_id:'order',kind:'confirm',n:0,target:'part',t:3});
  const log={answers:[answer(1,1,ir([cart])),answer(2,2,propose)],commands:[]};
  assert.equal(decide(memory.at(log,1.5).active_ui_state,{ui_id:'order',kind:'confirm'},null),null);   // not on the view yet
  const confirm={...log,commands:[{id:1,op:'press',ui_id:'order',kind:'confirm',t:3}]};
  const c1=memory.timeline(confirm).c1;
  assert.equal(c1.command.kind,'confirm');assert.equal(c1.pending_action,null);assert.deepEqual(ids(c1),['cart']);
  assert.equal(c1.settled[0].ui_id,'order');assert.deepEqual(c1.outbox.map(o=>o.effect),['Order beans']);
  assert.equal(memory.before(confirm,{id:9,t:5}).outbox[0].effect,'Order beans');
  const other={...log,commands:[{id:1,op:'press',ui_id:'order',kind:'cancel',t:3},{id:2,op:'press',ui_id:'cart',kind:'do',t:4},{id:3,op:'press',ui_id:'cart',kind:'do',t:4.5}]};
  const tl=memory.timeline(other);
  assert.deepEqual(tl.c1.outbox,[]);assert.equal(tl.c1.pending_action,null);
  assert.deepEqual(ids(tl.c2),['cart']);assert.equal(tl.c2.active_ui_state[0].component.actions[0].done,true);
  assert.deepEqual(tl.c2.outbox.map(o=>o.effect),['Milk added to the shopping list']);
  assert.equal(tl.c3,undefined);                                                // done already: does nothing
  const recalled=memory.recall(other,{id:9,t:6});
  assert.deepEqual(recalled.history.filter(h=>h.command).map(h=>[h.command.action,h.command.kind]),[['Cancel','cancel'],['Add to list','do']]);
  assert.deepEqual(recalled.history.filter(h=>h.query).map(h=>h.t),[1,2]);
});

test('a press means its kind on its own card: the words on the button do not matter, and two cards are never mixed up',()=>{
  // the answer made again words the card anew: a press on it still confirms
  const reworded=part('order',{primitive:'Control & Action Card',actions:[{label:'Place Order',effect:'Order placed',kind:'confirm'},{label:'Not now',effect:'Nothing',kind:'cancel'}]});
  const press=[{id:1,op:'press',ui_id:'order',kind:'confirm',t:3}];
  const c1=memory.timeline({answers:[answer(1,2,ir([reworded],{},{effect:'Order beans',consequential:true,status:'proposed'}))],commands:press}).c1;
  assert.equal(c1.command.action,'Place Order');assert.equal(c1.pending_action,null);assert.deepEqual(c1.outbox.map(o=>o.effect),['Order beans']);
  // a press that settled the pending action means the pending action: the answer made again, its card named anew, still takes it
  const renamed=part('confirm_order',{primitive:'Control & Action Card',actions:[{label:'Yes, order',effect:'Order placed',kind:'confirm'},{label:'No',effect:'',kind:'cancel'}]});
  const lone=part('tea',{primitive:'Control & Action Card',actions:[{label:'Start',effect:'Tea timer started',kind:'confirm'}]});
  const again={answers:[answer(1,1,ir([lone])),answer(2,2,ir([renamed],{},{effect:'Order beans',consequential:true,status:'proposed'}))],commands:[{id:1,op:'press',ui_id:'order',kind:'confirm',target:'pending',t:3},{id:2,op:'press',ui_id:'order',kind:'confirm',target:'pending',t:4}]};
  const ta=memory.timeline(again);
  assert.deepEqual(ta.c1.outbox.map(o=>o.effect),['Order beans']);assert.deepEqual(ids(ta.c1),['tea']);   // the tea card untouched
  assert.equal(ta.c2,undefined);                                                // nothing pending any more: nothing
  assert.equal(target({op:'press',ui_id:'order',kind:'confirm',n:0,t:3},decide(memory.at(again,2.5).active_ui_state,{ui_id:'confirm_order',kind:'confirm'},memory.at(again,2.5).pending_action)).target,'pending');
  assert.equal(target({op:'press',ui_id:'tea',kind:'confirm',n:0,t:3},decide(memory.at(again,2.5).active_ui_state,{ui_id:'tea',kind:'confirm'},memory.at(again,2.5).pending_action)).target,'part');
  // two cards, each with a confirm and its own effect: a press acts on the card it names alone
  const a=part('tea',{primitive:'Control & Action Card',actions:[{label:'Start',effect:'Tea timer started',kind:'confirm'}]});
  const b=part('eggs',{primitive:'Control & Action Card',actions:[{label:'Start',effect:'Egg timer started',kind:'confirm'},{label:'Cancel',effect:'',kind:'cancel'}]});
  const two={answers:[answer(1,1,ir([a])),answer(2,2,ir([b]))],commands:[{id:1,op:'press',ui_id:'eggs',kind:'confirm',t:3},{id:2,op:'press',ui_id:'eggs',kind:'cancel',t:4}]};
  const tl=memory.timeline(two);
  assert.deepEqual(tl.c1.outbox.map(o=>o.effect),['Egg timer started']);assert.deepEqual(ids(tl.c1),['tea']);
  assert.equal(tl.c2,undefined);                                                // its card is gone: nothing, never the other card
  // several actions of one kind on a card: n says which
  const snooze=part('alarm',{primitive:'Control & Action Card',actions:[{label:'5 min',effect:'Snoozed 5 min',kind:'do'},{label:'10 min',effect:'Snoozed 10 min',kind:'do'}]});
  const second=memory.timeline({answers:[answer(1,1,ir([snooze]))],commands:[{id:1,op:'press',ui_id:'alarm',kind:'do',n:1,t:2}]}).c1;
  assert.deepEqual(second.outbox.map(o=>o.effect),['Snoozed 10 min']);
  assert.deepEqual(second.active_ui_state[0].component.actions.map(x=>!!x.done),[false,true]);
});

test('a proposal settled takes the parts made with it and settles its subgoal; parts tied to a subgoal go with it',()=>{
  const mark=part('bag',{primitive:'Object Annotation',lifetime:{after_s:15}}),list=part('list'),tied=part('price',{primitive:'Panel & List',lifetime:{subgoal_id:'order'}});
  const proposing=ir([mark,order,list,tied],{active_task:'coffee',subgoals:[{id:'order',label:'Order beans',status:'pending'},{id:'milk',label:'Milk',status:'pending'}]},
    {effect:'Order beans',consequential:true,status:'proposed',subgoal_id:'order'});
  const log={answers:[answer(1,10,proposing)],commands:[{id:1,op:'press',ui_id:'order',kind:'confirm',t:12}]};
  const s=memory.at(log,11);
  assert.deepEqual(s.pending_action.ui_ids,['bag','order']);                    // its card, and the mark made for the moment
  const c1=memory.timeline(log).c1;
  assert.deepEqual(ids(c1),['list']);                                            // the list for the task stays
  assert.deepEqual(c1.settled.map(x=>[x.ui_id,x.kind]),[['bag','confirm'],['order','confirm'],['price','confirm']]);   // one feedback
  assert.deepEqual(c1.task_state.subgoals.map(g=>g.status),['done','pending']);
  const cancel={...log,commands:[{id:1,op:'press',ui_id:'order',kind:'cancel',t:12}]};
  assert.equal(memory.timeline(cancel).c1.task_state.subgoals[0].status,'skipped');
  // settled by voice: the next request says it is done
  const voice={answers:[answer(1,10,proposing),answer(2,20,ir([],{},{effect:'Order beans',consequential:true,status:'done'}))],commands:[]};
  const after=memory.at(voice,21);
  assert.deepEqual(ids(after),['list']);assert.equal(after.task_state.subgoals[0].status,'done');
  // an action done at once carries out its subgoal
  const timer={answers:[answer(1,10,ir([part('t',{primitive:'Control & Action Card',lifetime:{subgoal_id:'tea'}})],{active_task:'tea',subgoals:[{id:'tea',label:'Steep tea',status:'pending'}]})),
    answer(2,20,ir([],{},{effect:'Tea steeped',consequential:false,status:'done',subgoal_id:'tea'}))],commands:[]};
  assert.deepEqual(ids(memory.at(timer,21)),[]);
});
