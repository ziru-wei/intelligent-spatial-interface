// State & Memory, part of the GenUI core (spec §3): the light state a session carries from one request to the next, which the pixels do
// not show and one model call forgets. It is never stored: it is a pure fold of the session's event log, which the platform keeps (the
// answers, each with its IR as the model wrote it, and the user's commands, by their moments on the apparatus's clock), so a request
// answered again always sees the state the answers before it left, and the state at any moment can be rebuilt. Rules only, no model.
//
//   log    {profile, answers: [{id, question_id, t, query, ir}], commands: [{id, op, ui_id, action, t}]}: what the platform gives (id: the
//          request's own, the same for every answer made again for it; question_id: the answer shown for it)
//   state  task_state       {active_task, stage, subgoals: [{id, label, status}], context_note}
//          pending_action   the consequential action proposed and not yet settled ({effect, status: proposed, ui_ids: the parts made
//                           with it, subgoal_id: the subgoal it carries out}), else null. The next request settles it: done,
//                           cancelled, replaced by a new proposal, or lapsed (the user moved on); a command on its card settles it
//                           too. Then the parts made with it go (its cards, and what it made only for the moment, such as a mark
//                           on the thing), and its subgoal is done (done) or skipped (cancelled)
//          user_profile     the session's (log.profile) over DEFAULT_PROFILE
//          active_ui_state  [{ui_id, primitive, placement, bound_task, question_id, created_t, updated_t, component}]: on the view
//          outbox           [{t, effect, question_id | command_id}]: what was carried out in the session (sent to the services)
//          log              [{question_id | command_id, t, change}]
//
// An answer's IR goes through policy (policy.mjs) first, with the state before it; a command through interaction (interaction.mjs).
import {policy} from './policy.mjs';
import {decide} from './interaction.mjs';

export const DEFAULT_PROFILE={speech_mode:'normal',text_verbosity:'minimal',preferred_reply_zone:'bottom_center',notes:[]};
const EMPTY_TASK=()=>({active_task:null,stage:null,subgoals:[],context_note:null});
const EPS=1e-6;
const clone=v=>v==null?v:structuredClone(v);
const present=v=>v!=null&&v!==''&&!(Array.isArray(v)&&!v.length);

export const empty=(profile)=>({task_state:EMPTY_TASK(),user_profile:{...DEFAULT_PROFILE,...(profile||{})},active_ui_state:[],pending_action:null,outbox:[],log:[]});
const settledGoal=s=>s.status==='done'||s.status==='skipped';
const subgoalsDone=task=>task.subgoals.length>0&&task.subgoals.every(settledGoal);
/** A subgoal's status set by what was done (an action carried out or declined), if the task has it. */
function markGoal(state,id,status,note){const g=id&&state.task_state.subgoals.find(x=>x.id===id);if(g&&g.status!==status){g.status=status;note(`subgoal ${g.label}: ${status}`);}}
/** Whether a part only matters for a moment: given seconds, or a mark given no lifetime tied to the task. */
const momentary=c=>{const l=c.lifetime||{};return !!l.after_s||(c.primitive==='Object Annotation'&&!l.subgoal_id&&!l.on_task_change&&!l.on_subgoals_done&&!c.bound_task);};
/** The parts whose time is over by the task's state: tied to a subgoal now done or skipped, or waiting for all subgoals done. Taken
 *  off the view; returns them. */
function sweep(state,note){
  const task=state.task_state,done=new Set(task.subgoals.filter(settledGoal).map(g=>g.id)),all=subgoalsDone(task);
  const gone=state.active_ui_state.filter(u=>{const l=u.component.lifetime||{};return (l.subgoal_id&&done.has(l.subgoal_id))||(all&&l.on_subgoals_done);});
  if(gone.length){const ids=gone.map(u=>u.ui_id);state.active_ui_state=state.active_ui_state.filter(u=>!ids.includes(u.ui_id));note(`subgoal done: dismissed ${ids.join(', ')}`);}
  return gone;
}

/** The state after one answer (its IR, as written) given at t. Returns the notes policy made. */
export function apply(state,written,question_id,t){
  if(!written||typeof written!=='object')return [];
  const {ir,notes}=policy(written,state),task=state.task_state,log=state.log,note=change=>log.push({question_id,t,change});
  for(const n of notes)note('policy: '+n);
  let ui=state.active_ui_state;const drop=ids=>{ui=state.active_ui_state=ui.filter(u=>!ids.includes(u.ui_id));};
  const act=ir.action||{},status=act.status,pending=state.pending_action;let goal=null;
  if(pending){
    // the request after a proposal settles it; the cards that asked for it go with it
    const how=status==='done'&&act.consequential?'done':status==='cancelled'?'cancelled':status==='proposed'&&act.consequential?'replaced':'lapsed';
    const gone=ui.filter(u=>(pending.ui_ids||[]).includes(u.ui_id)).map(u=>u.ui_id);drop(gone);
    state.pending_action=null;note(`${how}: ${pending.effect}`+(gone.length?`; dismissed ${gone.join(', ')}`:''));
    if(how==='done'||how==='cancelled')goal=[pending.subgoal_id||act.subgoal_id,how==='done'?'done':'skipped'];
  }
  if(status==='done'&&act.effect)state.outbox.push({question_id,t,effect:act.effect});
  if(status==='done'&&!pending)goal=[act.subgoal_id,'done'];
  if(status==='proposed'&&act.consequential){
    // the parts made with it: its cards (with actions), and what this answer made only for the moment (a mark on the thing)
    const ids=(ir.components||[]).filter(c=>c.ui_id&&((c.actions||[]).length&&(c.op||'create')!=='dismiss'||(c.op||'create')==='create'&&momentary(c))).map(c=>c.ui_id);
    state.pending_action={effect:act.effect,status:'proposed',ui_ids:ids,subgoal_id:act.subgoal_id||null};note(`proposed: ${act.effect}`);
  }
  const patch=ir.task_state_patch||{},next=patch.active_task;
  if(patch.end_task||(next&&next!==task.active_task)){
    // the task changes (or ends): its subgoals go, and so does the UI bound to it or set to go with a task change
    if(task.active_task!=null||patch.end_task){
      const gone=ui.filter(u=>u.bound_task||u.component.lifetime?.on_task_change).map(u=>u.ui_id);drop(gone);
      if(gone.length)note(`task changed: dismissed ${gone.join(', ')}`);
    }
    Object.assign(task,EMPTY_TASK());if(next&&!patch.end_task)task.active_task=next;
    note(`task: ${task.active_task}`);
  }
  for(const k of ['stage','context_note'])if(patch[k]){task[k]=patch[k];note(`${k}: ${patch[k]}`);}
  const remove=new Set(patch.remove_subgoals||[]);
  if(remove.size)task.subgoals=task.subgoals.filter(s=>!remove.has(s.id));
  for(const s of patch.subgoals||[]){
    const old=task.subgoals.find(x=>x.id===s.id);
    if(old){for(const [k,v] of Object.entries(s))if(v!=null&&v!=='')old[k]=v;}
    else if(s.id&&s.label)task.subgoals.push({id:s.id,label:s.label,status:s.status||'pending'});
  }
  if((patch.subgoals||[]).length||remove.size)note('subgoals: '+task.subgoals.map(s=>`${s.label} (${s.status})`).join(', '));
  for(const comp of ir.components||[]){
    const uid=comp.ui_id,op=comp.op||'create';if(!uid)continue;
    const have=ui.find(u=>u.ui_id===uid);
    if(op==='dismiss'){if(have){drop([uid]);note(`dismissed ${uid}`);}continue;}
    if(have&&op==='update'){
      const merged={...have.component,...Object.fromEntries(Object.entries(comp).filter(([,v])=>present(v)))};
      Object.assign(have,{component:merged,primitive:merged.primitive,placement:merged.placement,question_id,updated_t:t});
      note(`updated ${uid}`);continue;
    }
    if(have)drop([uid]);
    ui.push({ui_id:uid,primitive:comp.primitive,placement:comp.placement,question_id,created_t:t,bound_task:comp.bound_task?task.active_task:null,component:comp});
    note(`created ${uid} (${comp.primitive})`);
  }
  // the subgoal the action carried out (or declined), once the task stands as the patch left it
  if(goal)markGoal(state,goal[0],goal[1],note);
  sweep(state,note);
  return notes;
}

/** The state after a command ({id, op, ui_id, kind, n, t}); returns what it did ({kind, action (the label pressed), effect, settled}), or
 *  null when its part, or an action of its kind on it, is not on the view then: then nothing changes. */
export function command(state,cmd){
  const t=Number(cmd.t)||0,id=cmd.id,note=change=>state.log.push({command_id:id,t,change});
  const pending=state.pending_action,d=decide(state.active_ui_state,cmd,pending);
  if(!d){note(`${cmd.op} ${cmd.kind} on ${cmd.target==='pending'?'the pending action':cmd.ui_id}: not on the view`);return null;}
  let settled=[];
  const settle=parts=>parts.map(u=>({ui_id:u.ui_id,kind:d.kind,n:d.n,label:d.action,effect:d.sent,component:u.component}));
  if(d.goes.length){
    settled=settle(state.active_ui_state.filter(u=>d.goes.includes(u.ui_id)));
    state.active_ui_state=state.active_ui_state.filter(u=>!d.goes.includes(u.ui_id));
    if(d.settles){state.pending_action=null;markGoal(state,pending.subgoal_id,d.kind==='confirm'?'done':'skipped',note);}
    settled.push(...settle(sweep(state,note)));   // the parts tied to its subgoal go with it, in the same feedback
  }else{
    const have=state.active_ui_state.find(u=>u.ui_id===d.ui_id);
    have.component={...have.component,actions:(have.component.actions||[]).map((a,i)=>i===d.index?{...a,done:true}:a)};
    have.updated_t??=have.created_t;
  }
  if(d.sent)state.outbox.push({command_id:id,t,effect:d.sent});
  note(`${cmd.op} ${d.action} (${d.kind})`+(d.settles?`: ${d.kind==='confirm'?'done':'cancelled'} ${pending.effect}`:'')+(d.sent?`; sent: ${d.sent}`:'')+(settled.length?`; dismissed ${settled.map(s=>s.ui_id).join(', ')}`:''));
  return {kind:d.kind,action:d.action,effect:d.sent,settled};
}

/** The log's answers and commands in the order of their moments; at one moment, answers first (then by id). */
export function steps(log){
  const out=[...(log?.answers||[]).map(a=>({what:'answer',t:Number(a.t)||0,rank:0,id:a.id,x:a})),...(log?.commands||[]).map(c=>({what:'command',t:Number(c.t)||0,rank:1,id:c.id,x:c}))];
  return out.sort((a,b)=>a.t-b.t||a.rank-b.rank||a.id-b.id);
}

/** The state a request (id: its own id, t: its moment) is answered in: every answer whose moment comes before it (never its own, nor one
 *  made again for it) and every command before it. */
export function before(log,{id,t}){
  const state=empty(log?.profile);
  for(const s of steps(log)){
    if(s.what==='command'){if(s.t<t-EPS)command(state,s.x);continue;}
    if(s.id===id||s.t>t+EPS||(Math.abs(s.t-t)<=EPS&&s.id>id))continue;
    apply(state,s.x.ir,s.x.question_id,s.t);
  }
  return state;
}

/** The state at t, after everything at or before it (a command made now acts on this). */
export function at(log,t){
  const state=empty(log?.profile);
  for(const s of steps(log)){if(s.t>t+EPS)break;if(s.what==='command')command(state,s.x);else apply(state,s.x.ir,s.x.question_id,s.t);}
  return state;
}

/** {question_id of the answer shown, or c<command id>: the state after it}, in order (seq), for placement (placement.mjs scene). An
 *  answer carries its reply (reply: {title, text}); a command what it did (command: {id, op, action, kind, effect}) and the cards it
 *  settled (settled). A command that did nothing is left out. */
export function timeline(log){
  const state=empty(log?.profile),out={};let seq=0;
  for(const s of steps(log)){
    let key,extra={};
    if(s.what==='command'){
      const done=command(state,s.x);if(!done){seq++;continue;}
      key='c'+s.x.id;extra={command:{id:s.x.id,op:s.x.op,action:done.action,kind:done.kind,effect:done.effect},settled:done.settled};
    }else{
      apply(state,s.x.ir,s.x.question_id,s.t);key=String(s.x.question_id);
      const r=s.x.ir?.reply||{};if(r.title||r.text)extra={reply:{title:r.title||'',text:r.text||''}};
    }
    out[key]={t:s.t,seq:seq++,task_state:clone(state.task_state),active_ui_state:clone(state.active_ui_state),pending_action:clone(state.pending_action),outbox:clone(state.outbox),...clone(extra)};
  }
  return out;
}

/** What the composer is given of memory for a request ({id, t}): {state, history}. state: the state it is answered in, the view as
 *  [{ui_id, primitive, placement, bound_task, title, created_t}]; history: the last n turns before it, each an earlier request and its
 *  reply ({t, query, reply: {title, text}}) or a command and what it did ({t, command: {action, kind, effect}}). */
export function recall(log,request,n=12){
  const s=before(log,request),history=[];
  const probe=empty(log?.profile);   // the commands' outcomes, folded in order up to the request
  for(const x of steps(log)){
    if(x.t>request.t+EPS||(x.what==='command'&&x.t>=request.t-EPS))break;
    if(x.what==='command'){const done=command(probe,x.x);if(done)history.push({t:x.t,command:{action:done.action,kind:done.kind,effect:done.effect}});continue;}
    apply(probe,x.x.ir,x.x.question_id,x.t);
    if(x.id!==request.id&&!(Math.abs(x.t-request.t)<=EPS&&x.id>request.id))history.push({t:x.t,query:x.x.query||'',reply:{title:x.x.ir?.reply?.title||'',text:x.x.ir?.reply?.text||''}});
  }
  return {state:{task_state:s.task_state,user_profile:s.user_profile,pending_action:s.pending_action,outbox:s.outbox,
    active_ui_state:s.active_ui_state.map(u=>({ui_id:u.ui_id,primitive:u.primitive,placement:u.placement,bound_task:u.bound_task,title:u.component.title||'',created_t:u.created_t}))},
    history:history.slice(-n)};
}
