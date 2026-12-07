// Placement, part of the GenUI core, and where the core ends: from memory over time (memory.mjs timeline) it gives the
// layout at a moment, what each part is (representation.mjs), where it stands, and how it answers a press (interaction.mjs). Rules
// only, no model. It knows no apparatus: positions are in the view's normalized coordinates (x, y 0-1 from the top left); where a
// thing is now comes from the apparatus (anchorOf: a 2D tracker, a depth map, a headset's world anchor), and sizes from its display
// (a measure, as a layout engine takes text metrics); the clock (t) and how far apart two moments may be and still be one (tolerance)
// are the apparatus's too. The display (src/apparatus/rgb-2d/display.mjs) draws what it is given.
//
//   scene(...)    the layout at t: the parts on the view, each with its region, form, content, anchor and feedback, and the reply
//   arrange(...)  where the measured parts stand: the reply panel's side and rect, each label's side (avoidance, with hysteresis)
//
// Regions (regionOf): thing (on its thing, while the thing is in view), side (the column on the view's right: a part whose thing is not
// in view, World-Fixed), reply (with the round, lower left or right), top (status), edge (guidance at the view's edge).
import {represent} from './representation.mjs';
import {feedbackOf,asks,SETTLED_S} from './interaction.mjs';
export {SETTLED_S};

/** s: how far apart two moments still count as one, unless the apparatus says (a video: its frame period). */
export const TOLERANCE=1e-3;
/** The moment (s) of an observation a visual_ref names. */
export const refT=v=>v.frame_ts/1000;
export const REPLY_S=8;   // s of the recording a reply stays after its question
/** The view's margins (normalized) the reply panel keeps from its corner. */
export const PANEL_MARGIN={x:.03,y:.04};

/** The state on the view at t: the newest step of the timeline ({question id | c<command id>: {t, seq, active_ui_state, …}}) at or before
 *  t (within tolerance); at one moment the later step (a command after the answer it acts on). {id: the question id (NaN for a press),
 *  key, e} or null. */
export function stateAt(timeline,t,tolerance=TOLERANCE){
  const order=(id,e)=>e.seq??Number(id);
  let best=null;for(const [id,e] of Object.entries(timeline||{}))if(e.t<=t+tolerance&&(!best||e.t>best.e.t||(e.t===best.e.t&&order(id,e)>order(best.key,best.e))))best={id:Number(id),key:id,e};
  return best;
}
/** Whether a part is still on the view at t (its after_s from when it was made or last updated). An Object Annotation given no after_s
 *  lasts as long as its reply (REPLY_S). */
export function alive(u,t,tolerance=TOLERANCE){const after=u.component?.lifetime?.after_s??(u.component?.primitive==='Object Annotation'?REPLY_S:null);return !after||t-(u.updated_t??u.created_t)<=after+tolerance;}
/** Whether a part stands on its thing, so the apparatus is asked where the thing is now (anchorOf): a thing marked or a part on it,
 *  named by a box on an observation (the IR's visual_ref). A Replica shows its thing as it was, and a part taken away needs nothing. */
export const anchored=c=>!!c.visual_ref&&c.op!=='dismiss'&&(c.primitive==='Object Annotation'||c.placement==='On-Object'||c.placement==='On-Surface')&&c.primitive!=='Replica';
/** A part's region at t: 'thing', 'side', 'reply', 'top', 'edge'. anchor: where the apparatus has its thing now, if it knows. A part on
 *  a thing adapts: on the thing while it is in view (known there, or at the moment its box was given), else beside the view. */
export function regionOf(c,t,anchor,tolerance=TOLERANCE){
  const onFrame=!!c.visual_ref&&(Math.abs(t-refT(c.visual_ref))<=tolerance||!!anchor);
  if(c.primitive==='Object Annotation')return onFrame?'thing':'side';
  if(c.primitive==='Ambient / Status Indicator')return 'top';
  if(c.primitive==='Guidance')return 'edge';
  if(c.primitive==='Replica')return c.placement==='Reply-Area'?'reply':'side';
  if((c.placement==='On-Object'||c.placement==='On-Surface'))return onFrame?'thing':'side';
  return c.placement==='Reply-Area'?'reply':'side';
}

/** The layout at time t. timeline: memory's (memory.mjs timeline: each step's state, and an answer's reply); tf: the moment
 *  shown, finer than t (a thing followed moves smoothly); anchorOf(component, {question_id, tf}): the apparatus's grounding, where the
 *  part's thing is now: {box (0-1 in the view), shape (the apparatus's own: an outline, a mesh)}, null (out of view now), or undefined
 *  (not known: the IR's own box stands at its own moment); tolerance: how far apart (s) two moments still count as one (the
 *  apparatus's: a video's frame period).
 *  Returns {at, task, parts, reply}, the core's output (the Layout). Each part:
 *    {ui_id, question_id, primitive, placement, region, form, content: {title, text, label, items, actions, guide, level},
 *     anchor: {box, shape} | null (on its thing: where the thing is now, its shape the apparatus's own),
 *     replica: {frame_ts, box, label} | null, feedback: {kind, n, label, effect, shows, hold_s, fade_s} | null, asks}
 *  reply: the newest answer's reply while it stands ({question_id, title, text}) or null. */
export function scene({t,tf=t,timeline,anchorOf=()=>undefined,tolerance=TOLERANCE}){
  const at=stateAt(timeline,t,tolerance),task=at?.e.task_state;
  const part=(c,question_id,region,anchor,feedback=null)=>{const {form,content,replica}=represent(c,region,task,at?.e.pending_action);
    return {ui_id:c.ui_id,question_id,primitive:c.primitive,placement:c.placement,region,form,content,anchor,replica,feedback,
      asks:asks(content.actions,feedback)};};
  const parts=[];
  for(const u of at?at.e.active_ui_state.filter(u=>alive(u,t,tolerance)):[]){const c=u.component;
    const known=anchored(c)?anchorOf(c,{question_id:u.question_id,tf}):undefined;
    if(known===null){if(c.primitive!=='Object Annotation')parts.push(part(c,u.question_id,'side',null));continue;}   // its thing left the view
    const region=regionOf(c,t,known,tolerance);
    parts.push(part(c,u.question_id,region,region==='thing'?(known?{box:known.box,shape:known.shape??null}:{box:c.visual_ref.bbox_2d_norm,shape:null}):null));}
  // the parts a command just settled, as its feedback, where they stood (a mark on its thing while it is in view, as above)
  if(at?.e.settled&&t-at.e.t<=SETTLED_S+tolerance)for(const x of at.e.settled){const c=x.component,known=anchored(c)?anchorOf(c,{question_id:null,tf}):undefined;
    if(known===null)continue;const region=regionOf(c,t,known,tolerance);
    parts.push(part(c,null,region,region==='thing'?(known?{box:known.box,shape:known.shape??null}:{box:c.visual_ref.bbox_2d_norm,shape:null}):null,feedbackOf(x)));}
  const reply=at?.e.reply&&t-at.e.t<=REPLY_S?{question_id:at.id,...at.e.reply}:null;
  return {at,task,parts,reply};
}

const area=(a,b)=>Math.max(0,Math.min(a[2],b[2])-Math.max(a[0],b[0]))*Math.max(0,Math.min(a[3],b[3])-Math.max(a[1],b[1]));
const hits=(a,b)=>a[0]<b[2]&&b[0]<a[2]&&a[1]<b[3]&&b[1]<a[3];
/** The reply panel's rect ([x0, y0, x1, y1]) of size {w, h} on a side of the view. */
export const panelRect=({w,h},side)=>{const x0=side==='right'?1-PANEL_MARGIN.x-w:PANEL_MARGIN.x,y1=1-PANEL_MARGIN.y;return [x0,y1-h,x0+w,y1];};
/** A label's rect beside its thing's box: {w, h} its size, lead the leader's length (all normalized), side 'l' or 'r'. */
export const labelRect=(box,{w,h,lead},side)=>{const cy=(box[1]+box[3])/2,x0=side==='r'?box[2]+lead:box[0]-lead-w;return [x0,cy-h/2,x0+w,cy+h/2];};

/** Where the measured parts stand. targets: [{ui_id, box}] the things marked now (their boxes, 0-1); panel: the reply panel's size
 *  {w, h} (normalized) or null; labels: {ui_id: {w, h, lead}} for the marked things' labels; prev: the last arrangement (the panel moves
 *  only when the other side covers clearly less, so a followed thing does not make it jump to and fro). Returns {panel: {side, rect} |
 *  null, labels: {ui_id: 'l' | 'r'}}: the panel stands clear of what is marked (lower left, else lower right, whichever covers less);
 *  a label hangs toward the side of the view with more room, or on the other side when it would leave the view there, or the panel
 *  would cover it there and not on the other. */
export function arrange({targets=[],panel=null,labels={},prev=null}){
  let side=prev?.panel?.side||'left',rect=null;
  if(panel){
    const cover=s=>targets.reduce((n,x)=>n+area(panelRect(panel,s),x.box),0),here=cover(side),there=cover(side==='left'?'right':'left');
    if(here>0&&there<here*.5)side=side==='left'?'right':'left';
    rect=panelRect(panel,side);
  }
  const sides={};
  for(const x of targets){const l=labels[x.ui_id];if(!l)continue;let s=1-x.box[2]>=x.box[0]?'r':'l';
    // what is wrong with a side: off the view (cannot be read) first, then under the panel
    const cost=side=>{const r=labelRect(x.box,l,side);return (r[0]<0||r[2]>1?2:0)+(rect&&hits(r,rect)?1:0);},o=s==='r'?'l':'r';
    if(cost(o)<cost(s))s=o;
    sides[x.ui_id]=s;}
  return {panel:panel?{side,rect}:null,labels:sides};
}
