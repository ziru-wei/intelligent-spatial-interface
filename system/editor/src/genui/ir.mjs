// The Spatial IR (context/genspatialui_technical_specification.md §4): the contract of the GenUI core. The composer (a model,
// src/genui/composer.mjs) writes it, and it is kept as written (the event log); everything after it reads it: policy (policy.mjs) and
// memory (memory.mjs) fold it, and representation, placement and interaction turn it into a layout. It names no apparatus: a thing is a box on an observation the model was shown
// (visual_ref), never a mask, a depth, a track or a 3D point; those are the apparatus's (src/apparatus/), kept apart from it.
//   raw         what the model returns (MODEL_SCHEMA, its structured output): a target is the index of an observation it was shown (on a
//               clip, also its second in it, time_s) and a box in the model's own convention (box_2d [ymin, xmin, ymax, xmax], 0–1000);
//   normalized  the IR (normalize, checked by IR): a target is a visual_ref {source, frame_ts (ms, the observation's moment), bbox_2d_norm
//               [x_min, y_min, x_max, y_max] in 0–1, label, registry_id}, the spec's one convention.
import {z} from 'zod';
import {PRIMITIVES,PLACEMENTS,OPS,DIRECTIONS,LEVELS,MAX_COMPONENTS,ACTION_STATUS,ACTION_KINDS} from './vocabulary.mjs';
export {PRIMITIVES,PLACEMENTS,OPS,DIRECTIONS,LEVELS,MAX_COMPONENTS,ACTION_STATUS,ACTION_KINDS};

// No length limits in the schema (they multiply the states the model's constrained decoding must serve): normalize enforces them.
const str={type:'string'},bool={type:'boolean'},strings={type:'array',items:str};
// `action` comes first: the model says whether the request asks to do something, and whether it is done or only proposed, before it
// writes the reply.
export const MODEL_SCHEMA={type:'object',additionalProperties:false,properties:{
  action:{type:'object',additionalProperties:false,properties:{effect:str,consequential:bool,status:{type:'string',enum:ACTION_STATUS},subgoal_id:str},required:['effect','consequential','status']},
  reply:{type:'object',additionalProperties:false,properties:{title:str,text:str},required:['title','text']},
  components:{type:'array',items:{type:'object',additionalProperties:false,properties:{
    ui_id:str,op:{type:'string',enum:OPS},primitive:{type:'string',enum:PRIMITIVES},placement:{type:'string',enum:PLACEMENTS},
    title:str,text:str,
    items:{type:'array',items:{type:'object',additionalProperties:false,properties:{label:str,status:{type:'string',enum:['none','pending','done']},subgoal_id:str},required:['label','status']}},
    actions:{type:'array',items:{type:'object',additionalProperties:false,properties:{label:str,effect:str,kind:{type:'string',enum:ACTION_KINDS}},required:['label','effect','kind']}},
    target:{type:'object',additionalProperties:false,properties:{frame:{type:'integer'},time_s:{type:'number'},box_2d:{type:'array',items:{type:'integer'}},label:str},required:['frame','box_2d','label']},
    direction:{type:'string',enum:DIRECTIONS},destination:str,level:{type:'string',enum:LEVELS},
    after_s:{type:'number'},until_subgoal:str,on_task_change:bool,on_subgoals_done:bool,bound_task:bool},
    required:['ui_id','op','primitive','placement','title','text']}},
  task_state_patch:{type:'object',additionalProperties:false,properties:{
    active_task:str,end_task:bool,stage:str,context_note:str,
    subgoals:{type:'array',items:{type:'object',additionalProperties:false,properties:{id:str,label:str,status:{type:'string',enum:['pending','done','skipped']}},required:['id','label','status']}},
    remove_subgoals:strings}}},
  required:['action','reply','components','task_state_patch']};

const text=(n)=>z.string().max(n);
const visualRef=z.object({source:z.enum(['video_frame','scene_registry']),frame_ts:z.number().int().nonnegative(),
  bbox_2d_norm:z.tuple([z.number(),z.number(),z.number(),z.number()]).refine(([x0,y0,x1,y1])=>0<=x0&&x0<x1&&x1<=1&&0<=y0&&y0<y1&&y1<=1,'bbox out of order'),
  label:text(120),registry_id:z.string().nullable()}).strict();
export const COMPONENT=z.object({ui_id:z.string().min(1).max(60),op:z.enum(OPS),primitive:z.enum(PRIMITIVES),placement:z.enum(PLACEMENTS),
  title:text(120),text:text(600),
  items:z.array(z.object({label:text(120),status:z.enum(['none','pending','done']),subgoal_id:z.string().nullable()})).max(12),
  actions:z.array(z.object({label:text(40),effect:text(200),kind:z.enum(ACTION_KINDS)})).max(4),
  visual_ref:visualRef.nullable(),
  guidance:z.object({direction:z.enum(DIRECTIONS),destination:text(120)}).nullable(),
  status:z.object({level:z.enum(LEVELS)}).nullable(),
  lifetime:z.object({after_s:z.number().positive().nullable(),subgoal_id:z.string().nullable(),on_task_change:z.boolean(),on_subgoals_done:z.boolean()}),
  bound_task:z.boolean()});
export const IR=z.object({version:z.literal(1),
  action:z.object({effect:text(200),consequential:z.boolean(),status:z.enum(ACTION_STATUS),subgoal_id:z.string().nullable()}),
  reply:z.object({title:text(120),text:text(600)}),components:z.array(COMPONENT).max(MAX_COMPONENTS),
  task_state_patch:z.object({active_task:z.string().nullable(),end_task:z.boolean(),stage:z.string().nullable(),context_note:z.string().nullable(),
    subgoals:z.array(z.object({id:z.string(),label:z.string(),status:z.enum(['pending','done','skipped'])})).max(12),remove_subgoals:z.array(z.string()).max(12)})}).strict();

const clamp01=v=>Math.min(1,Math.max(0,v));
/** box_2d [ymin, xmin, ymax, xmax] in 0–1000 (the model's) → bbox_2d_norm [x_min, y_min, x_max, y_max] in 0–1; null if empty. */
export function boxToNorm(box){
  if(!Array.isArray(box)||box.length!==4||box.some(v=>!Number.isFinite(v)))return null;
  const [y0,x0,y1,x1]=box.map(v=>clamp01(v/1000)),b=[Math.min(x0,x1),Math.min(y0,y1),Math.max(x0,x1),Math.max(y0,y1)].map(v=>+v.toFixed(4));
  return b[2]-b[0]>=.005&&b[3]-b[1]>=.005?b:null;
}
const s=(v,n)=>typeof v==='string'?v.trim().slice(0,n):'';
/** The moment (s) a target names on an observation: an image's own; on a clip ({kind: 'clip', t, t_end, fps}), the frame at time_s into
 *  it (the model reads the video's own timestamps), on its grid; null when a clip's target has no time. */
const momentOf=(f,time_s)=>f.kind!=='clip'?f.t:Number.isFinite(time_s)?Math.min(f.t_end,Math.max(f.t,f.t+Math.round(time_s*f.fps)/f.fps)):null;
/** The model's raw output → {ir, dropped}: the IR as the model wrote it, checked against its schema, its targets resolved to the
 *  observations. frames: the observations the model was shown, [{index, t}] or, a clip, {index, kind: 'clip', t, t_end, fps} (index 0
 *  the question's moment; which ones, and how many, is the apparatus's). What cannot be kept (a target on a frame not shown, an empty box, a component with no id) is left out and
 *  named in `dropped`. No rule of the system changes what the model said here: those are policy's (policy.mjs), applied when read. */
export function normalize(raw,frames){
  const dropped=[],byIndex=new Map(frames.map(f=>[f.index,f]));
  const components=[];
  for(const c of Array.isArray(raw?.components)?raw.components.slice(0,MAX_COMPONENTS):[]){
    const ui_id=s(c?.ui_id,60).replace(/\s+/g,'_');if(!ui_id||!PRIMITIVES.includes(c.primitive)||!PLACEMENTS.includes(c.placement)){dropped.push(`component ${ui_id||'?'}: bad id, primitive or placement`);continue;}
    let visual_ref=null;
    if(c.target){const f=byIndex.get(c.target.frame),bbox=boxToNorm(c.target.box_2d),at=f&&momentOf(f,c.target.time_s);
      if(!f)dropped.push(`${ui_id}: target on frame ${c.target.frame}, not shown`);else if(at==null)dropped.push(`${ui_id}: target on a video with no time in it`);
      else if(!bbox)dropped.push(`${ui_id}: empty box`);
      else visual_ref={source:'video_frame',frame_ts:Math.round(at*1000),bbox_2d_norm:bbox,label:s(c.target.label,120),registry_id:null};}
    const direction=DIRECTIONS.includes(c.direction)?c.direction:'none',level=LEVELS.includes(c.level)?c.level:'none';
    components.push({ui_id,op:OPS.includes(c.op)?c.op:'create',primitive:c.primitive,placement:c.placement,title:s(c.title,120),text:s(c.text,600),
      items:(Array.isArray(c.items)?c.items:[]).slice(0,12).filter(i=>s(i?.label,120)).map(i=>({label:s(i.label,120),status:['none','pending','done'].includes(i.status)?i.status:'none',subgoal_id:s(i.subgoal_id,60)||null})),
      actions:(Array.isArray(c.actions)?c.actions:[]).slice(0,4).filter(a=>s(a?.label,40)).map(a=>({label:s(a.label,40),effect:s(a.effect,200),kind:ACTION_KINDS.includes(a.kind)?a.kind:'do'})),
      visual_ref,guidance:c.primitive==='Guidance'||direction!=='none'?{direction,destination:s(c.destination,120)}:null,status:level!=='none'?{level}:null,
      lifetime:{after_s:Number.isFinite(c.after_s)&&c.after_s>0?Math.min(c.after_s,600):null,subgoal_id:s(c.until_subgoal,60)||null,on_task_change:!!c.on_task_change,on_subgoals_done:!!c.on_subgoals_done},
      bound_task:!!c.bound_task});
  }
  const a=raw?.action||{},action={effect:s(a.effect,200),consequential:!!a.consequential,status:ACTION_STATUS.includes(a.status)?a.status:'none',subgoal_id:s(a.subgoal_id,60)||null};
  const p=raw?.task_state_patch||{};
  const ir={version:1,action,reply:{title:s(raw?.reply?.title,120),text:s(raw?.reply?.text,600)},components,
    task_state_patch:{active_task:s(p.active_task,120)||null,end_task:!!p.end_task,stage:s(p.stage,120)||null,context_note:s(p.context_note,200)||null,
      subgoals:(Array.isArray(p.subgoals)?p.subgoals:[]).slice(0,12).filter(g=>s(g?.id,60)&&s(g?.label,120)).map(g=>({id:s(g.id,60),label:s(g.label,120),status:['pending','done','skipped'].includes(g.status)?g.status:'pending'})),
      remove_subgoals:(Array.isArray(p.remove_subgoals)?p.remove_subgoals:[]).map(x=>s(x,60)).filter(Boolean).slice(0,12)}};
  return {ir:IR.parse(ir),dropped};
}
