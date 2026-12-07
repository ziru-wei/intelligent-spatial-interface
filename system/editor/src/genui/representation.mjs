// Representation, part of the GenUI core: how a component of the IR is shown, as one of the library's few forms, with its content.
// A form names no pixels and no display: each apparatus's display draws each form its own way (a DOM layer over a video, a headset's
// panels). Which form follows from the primitive and where placement put the part (its region, src/genui/placement.mjs):
//   mark    Object Annotation on its thing: the thing highlighted, a label (its title, else what the thing is)
//   tag     another primitive on its thing (On-Object, On-Surface): the thing highlighted, a label with the part's title and text
//   card    a panel beside the view or with the reply: title, text, items (a checklist), actions (buttons); a Replica's picture
//   chip    Ambient / Status Indicator: a small lasting state, its title and level
//   guide   Guidance: a direction to a place or thing out of view
import {actionsOf} from './interaction.mjs';

/** The form and content of component c in a region, given the task (its subgoals' status shows on a list's items) and the pending
 *  action (what an action of an answer from before actions had kinds means). */
export function represent(c,region,task,pending=null){
  const form=region==='thing'?(c.primitive==='Object Annotation'?'mark':'tag'):region==='top'?'chip':region==='edge'?'guide':'card';
  const items=(c.items||[]).map(i=>{const g=i.subgoal_id&&task?.subgoals?.find(s=>s.id===i.subgoal_id);return {label:i.label,status:g?.status||i.status||'none'};});
  const content={title:c.title||'',text:c.text||'',label:c.title||c.visual_ref?.label||'',items,actions:actionsOf(c,pending),
    guide:c.guidance||null,level:c.status?.level||null};
  // a Replica's picture: what to show (the thing on an earlier observation); cutting it is the apparatus's (lazy resolution, spec §5.1)
  const replica=form==='card'&&c.visual_ref?{frame_ts:c.visual_ref.frame_ts,box:c.visual_ref.bbox_2d_norm,label:c.visual_ref.label}:null;
  return {form,content,replica};
}
