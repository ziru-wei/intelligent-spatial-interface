// Apparatus (Stage 1: an RGB video, 2D, no depth): grounding, where a thing the IR names (a visual_ref: a box on an observation) is in
// the view now. The core asks (src/genui/placement.mjs anchorOf) and decides nothing of how: here, SAM refines the box to the thing's
// outline on its frame (scripts/segment.py, kept with the answer: response.grounding) and follows it on after the answer (a track, made
// with the answer as a live tracker would; a replay reads it, GET /api/agent/track). With depth, the same box would be lifted to a
// world anchor once (spec §5.1 Lazy Grounding) and kept by the camera's pose; on a headset, by its world anchors. None of it is the core.

/** s: a video frame's period (10 fps), how far apart two moments of this apparatus still count as one (placement's tolerance). */
export const FRAME_S=.11;
/** The key of a visual_ref (its observation's moment, ms, and its box): its outline and its track are kept by it. */
export const refKey=r=>`${r.frame_ts}:${r.bbox_2d_norm.join(',')}`;
/** An outline drawn for one box, moved and scaled to another (both [x0, y0, x1, y1], 0-1). */
export function moveOutline(polys,from,to){
  const sx=(to[2]-to[0])/((from[2]-from[0])||1),sy=(to[3]-to[1])/((from[3]-from[1])||1);
  return polys.map(p=>p.map(([x,y])=>[to[0]+(x-from[0])*sx,to[1]+(y-from[1])*sy]));
}
/** A track's entry at t ({contour, box} or null: not in view), or undefined when t is outside it. track: {times, frames} at 10 fps;
 *  between two entries both in view the box moves smoothly, the nearer entry's outline carried along with it. */
export function trackAt(track,t,eps=FRAME_S){
  if(!track?.frames?.length||t<track.times[0]-eps||t>track.times.at(-1)+eps)return undefined;
  let i=0;for(let k=1;k<track.times.length;k++)if(Math.abs(track.times[k]-t)<Math.abs(track.times[i]-t))i=k;
  const near=track.frames[i];if(!near)return null;
  const a=t>=track.times[i]?i:i-1,b=a+1,A=track.frames[a],B=track.frames[b];
  if(a<0||b>=track.frames.length||!A||!B||!(track.times[b]>track.times[a]))return near;
  const w=Math.min(1,Math.max(0,(t-track.times[a])/(track.times[b]-track.times[a]))),box=A.box.map((v,k)=>v+(B.box[k]-v)*w);
  return {...near,box,contour:near.contour&&moveOutline(near.contour,near.box,box)};
}
/** The outlines the answers' grounding kept ({refKey: {contour, score}}), from every response. */
export const outlinesOf=responses=>Object.assign({},...responses.map(r=>r.grounding||{}));

/** Grounding for a display: anchorOf(component, {tf}, outlines) as placement asks it: where the thing is at tf ({box, shape: its
 *  outline}), null when it left the view, or undefined when nothing is known yet (a track still being read, or none). seconds: how
 *  long a part is followed. trackURL(t, box, seconds) reads a track (t: the box's moment, s); onReady() when one arrives (draw again). */
export function createGrounding({trackURL=null,onReady=()=>{},seconds=()=>8}){
  const tracks=new Map();
  function trackOf(c){
    if(!trackURL)return undefined;const k=refKey(c.visual_ref),have=tracks.get(k);
    if(have?.status==='ready')return have;if(have)return undefined;
    tracks.set(k,{status:'running'});
    const ask=()=>fetch(trackURL(c.visual_ref.frame_ts/1000,c.visual_ref.bbox_2d_norm,seconds(c))).then(r=>r.json()).then(d=>{if(d.status==='running'){setTimeout(ask,2500);return;}
      tracks.set(k,d.status==='ready'?{status:'ready',times:d.times,frames:d.frames}:{status:d.status||'failed'});if(d.status==='ready')onReady();}).catch(()=>tracks.set(k,{status:'failed'}));
    ask();return undefined;
  }
  return {anchorOf(c,{tf},outlines={}){
    const e=trackAt(trackOf(c),tf);
    if(e===null)return null;
    if(e)return {box:e.box,shape:e.contour||null};
    // no track (yet): the outline on the frame the box was given on, where the IR's box stands
    const o=outlines[refKey(c.visual_ref)];if(o?.contour&&Math.abs(tf-c.visual_ref.frame_ts/1000)<=FRAME_S)return {box:c.visual_ref.bbox_2d_norm,shape:o.contour};
    return undefined;
  }};
}
