// Interaction, part of the GenUI core: what the user's direct manipulation of a part does, and how the part answers it. No model is
// asked. The apparatus takes the manipulation (a click, a pinch, a gaze and tap) and sends it back as a command (COMMAND); which
// commands it can send, and how they are made, are its own. What the command does is decided here, by the kind of the action the IR
// gave the part (actions[].kind): confirm carries out the action the card proposes (its effect sent) and the card goes; cancel declines
// it (nothing sent; a card showing something going on, such as a timer: its effect sent, a stop) and the card goes; do sends the
// action's own effect and the card stays, that action done. Memory (memory.mjs) folds it in by its moment. How the card answers is
// FEEDBACK, timing the display only plays: confirmed, its effect checked a moment, then it fades; cancelled, it fades at once.
import {ACTION_KINDS} from './vocabulary.mjs';

/** The ops a command may have. One for now: press, an action of a part carried out (a value set or a part dismissed by hand are added
 *  when a primitive has them). */
export const COMMAND_OPS=['press'];
/** What a command acts on: the part its ui_id names, or the pending action (a press that confirms or declines what a card proposes),
 *  whichever card shows it then. */
export const COMMAND_TARGETS=['part','pending'];
/** A direct-manipulation command as the apparatus sends it back: {op, ui_id (the part pressed), kind (what the pressed action means:
 *  ACTION_KINDS), n (which of the part's actions of that kind, 0 the first; most parts have one of each), target (COMMAND_TARGETS:
 *  pending once the core found it settles the pending action, see target), t (s, the moment on the apparatus's clock)}, or null if
 *  it is not one. It names what the press means, never the words on the button or, for the pending action, the card: an answer made
 *  again words its buttons and names its cards anew, and a press on it still means what it meant. There is one pending action at a
 *  time, and any other press acts on the part its ui_id names alone, so a press on one card never acts on another. */
export function command(x){
  const t=Number(x?.t),n=x?.n==null?0:Number(x.n),target=x?.target??'part';
  if(!COMMAND_OPS.includes(x?.op)||typeof x.ui_id!=='string'||!x.ui_id||!ACTION_KINDS.includes(x.kind)||!Number.isInteger(n)||n<0||!COMMAND_TARGETS.includes(target)||!Number.isFinite(t)||t<0)return null;
  return {op:x.op,ui_id:x.ui_id,kind:x.kind,n,target,t};
}
/** The command as kept: target pending when, on the view it was pressed on, it settles the pending action (decide). */
export const target=(cmd,d)=>({...cmd,target:d?.settles?'pending':'part'});

/** An action's kind: its own; an answer from before actions had kinds: on a card asking to confirm the pending action its first action
 *  confirms and the others cancel; any other action does its own effect. */
export function kindOf(component,action,pending){
  if(ACTION_KINDS.includes(action.kind))return action.kind;
  if(pending&&(pending.ui_ids||[]).includes(component.ui_id))return (component.actions||[])[0]===action?'confirm':'cancel';
  return 'do';
}

/** The actions of a component of kind k, in order: [{action, index (in the component's actions)}]. */
const ofKind=(component,k,pending)=>(component.actions||[]).map((action,index)=>({action,index})).filter(x=>kindOf(component,x.action,pending)===k);
/** The n of an action of a component: which of its actions of the same kind it is (the command a press on it sends). */
export const nOf=(component,action,pending)=>ofKind(component,kindOf(component,action,pending),pending).findIndex(x=>x.action===action);

/** What command cmd does on the view ui (memory's active_ui_state) with pending (memory's pending_action): {kind, action (the label,
 *  for feedback and the log only), index (of the action in the part's actions), sent (the effect sent, or null), settles (whether it
 *  settles the pending action), goes: [ui_ids of the cards that go]}, or null when the part, or an action of that kind on it, is not on
 *  the view then (or a do action is done already; for target pending: no action pending): then it does nothing. Found by the part's
 *  ui_id alone, never on another part; target pending, on the card proposing the pending action. */
export function decide(ui,cmd,pending){
  // the pending action: the card that proposes it then, whatever its ui_id (a confirm or a cancel only; none pending, nothing)
  const card=cmd.target==='pending'?(cmd.kind==='do'||!pending?null:ui.find(u=>(pending.ui_ids||[]).includes(u.ui_id)&&ofKind(u.component,cmd.kind,pending).length)):null;
  if(cmd.target==='pending'&&!card)return null;
  const have=card||ui.find(u=>u.ui_id===cmd.ui_id),hit=have&&ofKind(have.component,cmd.kind,pending)[card?0:cmd.n||0],act=hit?.action;
  if(!act||act.done)return null;
  const settles=!!pending&&(pending.ui_ids||[]).includes(have.ui_id),kind=cmd.kind;
  const sent=kind==='confirm'?((settles?pending.effect:null)||act.effect||null):kind==='cancel'&&settles?null:act.effect||null;
  return {kind,action:act.label,ui_id:have.ui_id,n:card?0:cmd.n||0,index:hit.index,sent,settles:settles&&kind!=='do',goes:kind==='do'?[]:[...new Set([have.ui_id,...(settles?pending.ui_ids||[]:[])])]};
}

/** How a settled card answers a command, by its kind: what it shows (the effect carried out, or the action taken) for hold_s, then it
 *  fades over fade_s (seconds of the apparatus's clock). */
export const FEEDBACK={confirm:{shows:'effect',hold_s:1.2,fade_s:.45},cancel:{shows:'pressed',hold_s:.12,fade_s:.3}};
/** s a card a command settled stays on the view as its feedback (past its longest fade). */
export const SETTLED_S=2;

/** A card's feedback after a command settled it ({kind, n, label, effect}: memory's settled), or null. */
export function feedbackOf(settled){
  if(!settled)return null;const f=FEEDBACK[settled.kind]||FEEDBACK.cancel;
  return {kind:settled.kind,n:settled.n||0,label:settled.label||'',effect:settled.effect||'',...f};
}
/** A component's actions as they stand: [{label, effect, kind, n, done}] (n: which of its actions of that kind, what a press on it
 *  sends; done: a do action already carried out). */
export const actionsOf=(c,pending)=>(c.actions||[]).map(a=>({label:a.label,effect:a.effect||'',kind:kindOf(c,a,pending),n:nOf(c,a,pending),done:!!a.done}));
/** Whether a part still asks the user for something: an action not done, on a card no command has settled. */
export const asks=(actions,feedback)=>!feedback&&actions.some(a=>!a.done);
