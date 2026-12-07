// Apparatus (Stage 1: an RGB video, 2D): the route, which of what the stream kept the composer is shown for a request. Not the core's
// (the user, 2026-12-06): what can be shown (a frame, a video of the buffer, nothing) is this apparatus's, and the core composes from
// whatever observations it is given. Two steps, each a model the platform gives it (the agent bridge), each one fast choice:
//   1. Jev (decide): is the request about the world in front of the user now (what they see, hold or face, a way from here), or
//      elsewhere (email, messages, the calendar, a timer, a list, the weather, general knowledge)? Elsewhere: no observations, and the
//      composer thinks low. Pointing is the world by rule; elsewhere only when Jev is sure (ELSEWHERE_AT), else it looks.
//   2. A fast VLM (glance: Gemini Flash Lite, shown the frame now): for the world, does the answer need only what is in view now, or
//      also what the user saw before (something gone from view, where it was left, what was there a moment ago)? Now: the composer
//      (the slow brain) gets the frame now alone; before: the frame now and the buffer before it (a video, observe.mjs).
// Not looking, or not looking back, costs more than looking for nothing (a wrong answer against some time): unsure or failed, each step
// looks (world; before).

/** The two ways a request goes (step 1), as the decision model is told. */
export const ROUTES={
  world:'About the physical world around the user now: a thing or place they see, hold, face or point at ("this", "here", "the one on the left"); a thing named that may be in front of them, which must be seen to know which one or its state ("the same one again", "the jar", "my keys"); where something is around them; how to get somewhere from where they stand; or something to do with what is in front of them.',
  elsewhere:'About nothing physical around the user, answered without looking: email, messages, the calendar, reminders, timers, lists, the weather, general knowledge, or only what was already said before.',
};
/** What is looked at for a request about the world (step 2), as the fast VLM is told. */
export const VIEWS={
  now:'What is in view in this image is enough to answer.',
  before:'The answer needs what the user saw before this moment: something no longer in view, where something was put or left, what was there or happened a moment ago, or a thing seen earlier to compare with.',
};
/** How sure (the probability of its choice) the decision model must be that a request is not about the world in view to answer it
 *  without looking. */
export const ELSEWHERE_AT=.75;
/** What the composer is shown on each way (observe: none, now: the frame now, before: the frame now and the buffer before it) and its
 *  thinking (null: the model's own default). */
export const SHOWN={elsewhere:{observe:'none',effort:'low'},now:{observe:'now',effort:null},before:{observe:'before',effort:null}};

/** The decision step 1 asks: {route: {kind: 'choose', instructions, options}}. */
export const routeQuestion=()=>({route:{kind:'choose',instructions:'Does answering this request need to look at what the user sees right now? Judge the newest request; the earlier ones only tell what "this" or "it" may refer to.',options:ROUTES}});
/** What the decision model is told: the request and the requests before it (their words only). */
export const routeState=(request,memory)=>({request:request.query,earlier_requests:earlier(memory),pointing:!!request.pointer});
const earlier=memory=>(memory?.history||[]).filter(h=>h.query).slice(-3).map(h=>h.query);

/** What the fast VLM is asked (step 2): its instruction, its schema, and its input beside the frame now. */
export const GLANCE_INSTRUCTION=`The user wears a camera; the image is what they see now, as they ask. Decide what answering the request needs to look at. ${Object.entries(VIEWS).map(([k,v])=>`${k}: ${v}`).join(' ')} Answer with one of: ${Object.keys(VIEWS).join(', ')}.`;
export const GLANCE_SCHEMA={type:'object',properties:{view:{type:'string',enum:Object.keys(VIEWS)}},required:['view']};
export const glanceText=(request,memory)=>JSON.stringify({request:request.query,earlier_requests:earlier(memory)});

/** What request is shown with: {route: 'world' | 'elsewhere', view: 'now' | 'before' | null (elsewhere), observe, effort, steps: [{step,
 *  choice, by: 'rule' | 'decision' | 'unsure' | 'failure', probability?, elapsed_ms}], elapsed_ms}.
 *  decide(stage, state, questions) → {route: {choice, probability}}: the decision model (Jev). glance({parts: [{type: 'text', text} |
 *  {type: 'file', file}], instruction, schema}) → {text}: the fast VLM. frame: () → Promise of the frame now ({mime_type, data}). */
export async function route({request,memory,frame},{decide,glance,trace=()=>{}}){
  const started=Date.now(),steps=[],at=()=>Date.now()-started;
  const done=(r,v)=>({route:r,view:v,...SHOWN[r==='elsewhere'?'elsewhere':v],steps,elapsed_ms:at()});
  // 1. the world in view, or elsewhere (Jev)
  let t0=Date.now();
  if(request.pointer)steps.push({step:'route',choice:'world',by:'rule',elapsed_ms:0});
  else try{const a=(await decide('route',routeState(request,memory),routeQuestion())).route;
    if(!Object.hasOwn(ROUTES,a?.choice))throw Error(`route chose ${a?.choice}`);
    const p=a.probability??null,unsure=a.choice==='elsewhere'&&!(p>=ELSEWHERE_AT);
    steps.push({step:'route',choice:unsure?'world':a.choice,by:unsure?'unsure':'decision',probability:p,elapsed_ms:Date.now()-t0});
    if(a.choice==='elsewhere'&&!unsure)return done('elsewhere',null);}
  catch(e){trace('route_error',e.message);steps.push({step:'route',choice:'world',by:'failure',elapsed_ms:Date.now()-t0});}
  // 2. the frame now, or what was seen before too (the fast VLM, on the frame now)
  t0=Date.now();
  try{const {text}=await glance({parts:[{type:'text',text:glanceText(request,memory)},{type:'file',file:await frame()}],instruction:GLANCE_INSTRUCTION,schema:GLANCE_SCHEMA});
    const v=JSON.parse(text)?.view;if(!Object.hasOwn(VIEWS,v))throw Error(`glance chose ${v}`);
    steps.push({step:'view',choice:v,by:'decision',elapsed_ms:Date.now()-t0});return done('world',v);}
  catch(e){trace('glance_error',e.message);steps.push({step:'view',choice:'before',by:'failure',elapsed_ms:Date.now()-t0});return done('world','before');}
}
