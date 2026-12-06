// The Spatial IR (context/genspatialui_technical_specification.md §4): what Layer 2 (the composer, scripts/composer.mjs) decides and
// Layer 3 (the realizer, src/realizer-2d.mjs) draws. Two forms:
//   raw         what the model returns (MODEL_SCHEMA, JSON schema for structured output): a target is a frame index among the frames it
//               was shown and a box in the model's own convention (box_2d [ymin, xmin, ymax, xmax], 0–1000);
//   normalized  what is stored with the answer (normalize; checked by IR): a target is a visual_ref {source, frame_ts (ms), frame_t (s),
//               bbox_2d_norm [x_min, y_min, x_max, y_max] in 0–1, label}, the spec's one convention.
import {z} from 'zod';

export const PRIMITIVES=['Object Annotation','Panel & List','Control & Action Card','Guidance','Replica','Media & Preview','Ambient / Status Indicator'];
export const PLACEMENTS=['On-Object','On-Surface','World-Fixed','Reply-Area'];
export const OPS=['create','update','dismiss'];
export const DIRECTIONS=['none','left','right','ahead','behind','up','down'];
export const LEVELS=['none','info','success','warning','alert'];
export const MAX_COMPONENTS=5;

// No length limits in the schema (they multiply the states the model's constrained decoding must serve): normalize enforces them.
const str={type:'string'},bool={type:'boolean'},strings={type:'array',items:str};
// `action` comes first: the model says whether the request asks to do something, and whether it is done or only proposed, before it
// writes the reply.
export const ACTION_STATUS=['none','proposed','done','cancelled'];
export const MODEL_SCHEMA={type:'object',additionalProperties:false,properties:{
  action:{type:'object',additionalProperties:false,properties:{effect:str,consequential:bool,status:{type:'string',enum:ACTION_STATUS}},required:['effect','consequential','status']},
  reply:{type:'object',additionalProperties:false,properties:{title:str,text:str},required:['title','text']},
  components:{type:'array',items:{type:'object',additionalProperties:false,properties:{
    ui_id:str,op:{type:'string',enum:OPS},primitive:{type:'string',enum:PRIMITIVES},placement:{type:'string',enum:PLACEMENTS},
    title:str,text:str,
    items:{type:'array',items:{type:'object',additionalProperties:false,properties:{label:str,status:{type:'string',enum:['none','pending','done']},subgoal_id:str},required:['label','status']}},
    actions:{type:'array',items:{type:'object',additionalProperties:false,properties:{label:str,effect:str},required:['label','effect']}},
    target:{type:'object',additionalProperties:false,properties:{frame:{type:'integer'},box_2d:{type:'array',items:{type:'integer'}},label:str},required:['frame','box_2d','label']},
    direction:{type:'string',enum:DIRECTIONS},destination:str,level:{type:'string',enum:LEVELS},
    after_s:{type:'number'},on_task_change:bool,on_subgoals_done:bool,bound_task:bool},
    required:['ui_id','op','primitive','placement','title','text']}},
  task_state_patch:{type:'object',additionalProperties:false,properties:{
    active_task:str,end_task:bool,stage:str,context_note:str,
    subgoals:{type:'array',items:{type:'object',additionalProperties:false,properties:{id:str,label:str,status:{type:'string',enum:['pending','done','skipped']}},required:['id','label','status']}},
    remove_subgoals:strings}}},
  required:['action','reply','components','task_state_patch']};

const text=(n)=>z.string().max(n);
const visualRef=z.object({source:z.enum(['video_frame','scene_registry']),frame_ts:z.number().int().nonnegative(),frame_t:z.number().nonnegative(),
  bbox_2d_norm:z.tuple([z.number(),z.number(),z.number(),z.number()]).refine(([x0,y0,x1,y1])=>0<=x0&&x0<x1&&x1<=1&&0<=y0&&y0<y1&&y1<=1,'bbox out of order'),
  label:text(120),registry_id:z.string().nullable(),
  // added after the composer, by the bridge (SAM, scripts/segment.py): the thing's outline on that frame, polygons in 0-1
  contour:z.array(z.array(z.tuple([z.number(),z.number()]))).optional(),mask_score:z.number().optional()});
export const COMPONENT=z.object({ui_id:z.string().min(1).max(60),op:z.enum(OPS),primitive:z.enum(PRIMITIVES),placement:z.enum(PLACEMENTS),
  title:text(120),text:text(600),
  items:z.array(z.object({label:text(120),status:z.enum(['none','pending','done']),subgoal_id:z.string().nullable()})).max(12),
  actions:z.array(z.object({label:text(40),effect:text(200)})).max(4),
  visual_ref:visualRef.nullable(),
  guidance:z.object({direction:z.enum(DIRECTIONS),destination:text(120)}).nullable(),
  status:z.object({level:z.enum(LEVELS)}).nullable(),
  lifetime:z.object({after_s:z.number().positive().nullable(),on_task_change:z.boolean(),on_subgoals_done:z.boolean()}),
  bound_task:z.boolean()});
export const IR=z.object({version:z.literal(1),
  action:z.object({effect:text(200),consequential:z.boolean(),status:z.enum(ACTION_STATUS)}),
  reply:z.object({title:text(120),text:text(600)}),components:z.array(COMPONENT).max(MAX_COMPONENTS),
  task_state_patch:z.object({active_task:z.string().nullable(),end_task:z.boolean(),stage:z.string().nullable(),context_note:z.string().nullable(),
    subgoals:z.array(z.object({id:z.string(),label:z.string(),status:z.enum(['pending','done','skipped'])})).max(12),remove_subgoals:z.array(z.string()).max(12)}),
  frames:z.array(z.object({index:z.number().int(),t:z.number(),ts_ms:z.number().int()})),
  dropped:z.array(z.string())});

const clamp01=v=>Math.min(1,Math.max(0,v));
/** box_2d [ymin, xmin, ymax, xmax] in 0–1000 (the model's) → bbox_2d_norm [x_min, y_min, x_max, y_max] in 0–1; null if empty. */
export function boxToNorm(box){
  if(!Array.isArray(box)||box.length!==4||box.some(v=>!Number.isFinite(v)))return null;
  const [y0,x0,y1,x1]=box.map(v=>clamp01(v/1000)),b=[Math.min(x0,x1),Math.min(y0,y1),Math.max(x0,x1),Math.max(y0,y1)].map(v=>+v.toFixed(4));
  return b[2]-b[0]>=.005&&b[3]-b[1]>=.005?b:null;
}
const s=(v,n)=>typeof v==='string'?v.trim().slice(0,n):'';
/** The model's raw output → the normalized IR. frames: [{index, t}] in the order the model was shown them (index 0 the question's
 *  moment). What cannot be kept (a target on a frame not shown, an empty box, a component with no id) is dropped and named in `dropped`.
 *  pending: the action Layer 1 holds as proposed (context.state.pending_action). A consequential action is done only once proposed and
 *  confirmed: done with none pending, it stays proposed, with a card to confirm it if the model made none. */
export function normalize(raw,frames,{pending=null}={}){
  const dropped=[],byIndex=new Map(frames.map(f=>[f.index,f]));
  const components=[];
  for(const c of Array.isArray(raw?.components)?raw.components.slice(0,MAX_COMPONENTS):[]){
    const ui_id=s(c?.ui_id,60).replace(/\s+/g,'_');if(!ui_id||!PRIMITIVES.includes(c.primitive)||!PLACEMENTS.includes(c.placement)){dropped.push(`component ${ui_id||'?'}: bad id, primitive or placement`);continue;}
    let visual_ref=null;
    if(c.target){const f=byIndex.get(c.target.frame),bbox=boxToNorm(c.target.box_2d);
      if(!f)dropped.push(`${ui_id}: target on frame ${c.target.frame}, not shown`);else if(!bbox)dropped.push(`${ui_id}: empty box`);
      else visual_ref={source:'video_frame',frame_ts:Math.round(f.t*1000),frame_t:f.t,bbox_2d_norm:bbox,label:s(c.target.label,120),registry_id:null};}
    const direction=DIRECTIONS.includes(c.direction)?c.direction:'none',level=LEVELS.includes(c.level)?c.level:'none';
    components.push({ui_id,op:OPS.includes(c.op)?c.op:'create',primitive:c.primitive,placement:c.placement,title:s(c.title,120),text:s(c.text,600),
      items:(Array.isArray(c.items)?c.items:[]).slice(0,12).filter(i=>s(i?.label,120)).map(i=>({label:s(i.label,120),status:['none','pending','done'].includes(i.status)?i.status:'none',subgoal_id:s(i.subgoal_id,60)||null})),
      actions:(Array.isArray(c.actions)?c.actions:[]).slice(0,4).filter(a=>s(a?.label,40)).map(a=>({label:s(a.label,40),effect:s(a.effect,200)})),
      visual_ref,guidance:c.primitive==='Guidance'||direction!=='none'?{direction,destination:s(c.destination,120)}:null,status:level!=='none'?{level}:null,
      lifetime:{after_s:Number.isFinite(c.after_s)&&c.after_s>0?Math.min(c.after_s,600):null,on_task_change:!!c.on_task_change,on_subgoals_done:!!c.on_subgoals_done},
      bound_task:!!c.bound_task});
  }
  const a=raw?.action||{},action={effect:s(a.effect,200),consequential:!!a.consequential,status:ACTION_STATUS.includes(a.status)?a.status:'none'};
  if(action.status==='done'&&action.consequential&&!pending){
    action.status='proposed';dropped.push('action: consequential, done with none proposed before: proposed instead');
    if(!components.some(c=>c.actions.length)&&components.length<MAX_COMPONENTS)components.push({ui_id:'confirm_action',op:'create',primitive:'Control & Action Card',placement:'Reply-Area',
      title:'Confirm',text:action.effect,items:[],actions:[{label:'Confirm',effect:action.effect},{label:'Cancel',effect:'Cancel: nothing is done'}],visual_ref:null,guidance:null,status:null,
      lifetime:{after_s:null,on_task_change:true,on_subgoals_done:false},bound_task:false});
  }
  const p=raw?.task_state_patch||{};
  const ir={version:1,action,reply:{title:s(raw?.reply?.title,120),text:s(raw?.reply?.text,600)},components,
    task_state_patch:{active_task:s(p.active_task,120)||null,end_task:!!p.end_task,stage:s(p.stage,120)||null,context_note:s(p.context_note,200)||null,
      subgoals:(Array.isArray(p.subgoals)?p.subgoals:[]).slice(0,12).filter(g=>s(g?.id,60)&&s(g?.label,120)).map(g=>({id:s(g.id,60),label:s(g.label,120),status:['pending','done','skipped'].includes(g.status)?g.status:'pending'})),
      remove_subgoals:(Array.isArray(p.remove_subgoals)?p.remove_subgoals:[]).map(x=>s(x,60)).filter(Boolean).slice(0,12)},
    frames:frames.map(f=>({index:f.index,t:f.t,ts_ms:Math.round(f.t*1000)})),dropped};
  return IR.parse(ir);
}
