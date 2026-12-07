// Apparatus (Stage 1: an RGB video, 2D): what the composer is shown of the user's view. The video is a real-time stream: when the user
// asks, nothing before the request can be fetched again, only what was kept while it played. So the apparatus keeps the stream in a
// Media Ring Buffer (createRingBuffer): the last BUFFER_S seconds, one frame each 1 / BUFFER_FPS s on a fixed grid of the stream's clock
// (it cannot know when a request will come), the older ones dropped. A request's observations are taken from it alone (observe): the
// frame now, and the buffered frames nearest a few moments before (KEYFRAMES_BEFORE), never older than the buffer, never after now.
// What a request is shown is the route's (route.mjs): nothing, the frame now alone (observeNow), or the frame now and what the buffer
// kept before it, in one of two ways (OBSERVE, the bridge's --observe): a clip (observeClip: the buffer before it as one short video,
// 1 frame a second; the default) or keyframes (observe). Another apparatus gives other observations (a live stream's context) to the
// same composer.
//
// Here the stream is the recording played back. A frame of the buffer is cut from the recording when first read: the recording played
// it, so it is the frame the buffer would hold (the same image, without cutting every frame of every second). The clock moves with the
// requests: one later than the last sees the buffer as it rolled on; one earlier (a moment sought back to, a question asked again)
// starts the stream over there, the recording before it played.

/** s the buffer keeps, and frames a second it keeps. */
export const BUFFER_S=16,BUFFER_FPS=1;
/** The moments (seconds before the request) of the frames shown besides the request's own (each the buffered frame at or before it). */
export const KEYFRAMES_BEFORE=[3,6,10,15];
/** The width (px) each observation is cut at: the request's own frame full, the earlier ones smaller. */
export const widthOf=f=>f.index===0?960:512;
const EPS=1e-6,r3=v=>+v.toFixed(3);

/** A Media Ring Buffer over a stream. grab(t, width) → {mime_type, data}: the stream's frame at t (here, cut from the recording). */
export function createRingBuffer({grab,seconds=BUFFER_S,fps=BUFFER_FPS}){
  let now=null,cur=null;const slots=new Map();   // grid index → {t, width, file: Promise}; cur: the frame now, cut once
  const slotOf=t=>Math.floor(t*fps+EPS);
  return {
    seconds,fps,
    get now(){return now;},
    /** The stream's clock reached t: frames older than the buffer are dropped; a clock gone back starts it over. */
    advance(t){
      if(now!=null&&t<now-EPS)slots.clear();
      now=t;for(const k of slots.keys())if(k/fps<t-seconds-EPS)slots.delete(k);
    },
    /** The moments the buffer holds at its clock: its grid in [now - seconds, now]. */
    held(){if(now==null)return [];const out=[];for(let k=Math.ceil((now-seconds)*fps-EPS);k<=slotOf(now);k++)if(k>=0)out.push(r3(k/fps));return out;},
    /** The buffered frame at or before moment t: {t (its own moment), file}, or null when the buffer holds none there. */
    at(t,width){
      if(now==null||t>now+EPS||t<now-seconds-EPS)return null;const k=slotOf(t);if(k<0||k/fps<now-seconds-EPS)return null;
      let s=slots.get(k);if(!s||s.width<width){s={t:r3(k/fps),width,file:Promise.resolve(grab(r3(k/fps),width)).catch(e=>{if(slots.get(k)===s)slots.delete(k);throw e;})};slots.set(k,s);}
      return {t:s.t,file:s.file};
    },
    /** The frame now (the stream's newest), not on the grid; cut once for its moment. */
    current(width){if(now==null)return null;if(!cur||cur.t!==r3(now)||cur.width<width)cur={t:r3(now),width,file:Promise.resolve(grab(r3(now),width))};return {t:cur.t,file:cur.file};},
  };
}

/** A request's observations at its moment t, taken from the buffer: [{index, t, before, file: Promise}], index 0 the frame now, then
 *  the buffered frames at or before each of KEYFRAMES_BEFORE (one each; none the buffer does not hold). */
export function observe(buffer,t,before=KEYFRAMES_BEFORE){
  buffer.advance(t);
  const now=buffer.current(widthOf({index:0})),out=[{index:0,t:now.t,before:0,file:now.file}],seen=new Set([now.t]);
  for(const b of before){const f=buffer.at(t-b,widthOf({index:1}));if(!f||seen.has(f.t))continue;seen.add(f.t);out.push({index:out.length,t:f.t,before:r3(t-f.t),file:f.file});}
  return out;
}

/** A request's observations at t when what is in view now is enough: [{index: 0, t, before: 0, file}], the frame now alone. */
export function observeNow(buffer,t){buffer.advance(t);const now=buffer.current(widthOf({index:0}));return [{index:0,t:now.t,before:0,file:now.file}];}

/** A request's observations at t as a clip: [{index: 0, t, before: 0, file}, {index: 1, kind: 'clip', t: its first frame's moment,
 *  t_end: its last's, fps, before: s before the request it starts, frames: [{t, file: Promise}]}]: the frame now, and every frame the
 *  buffer holds before it, in order (the clip is made from them by the bridge, clip.mjs). */
export function observeClip(buffer,t){
  buffer.advance(t);
  const now=buffer.current(widthOf({index:0})),out=[{index:0,t:now.t,before:0,file:now.file}];
  const frames=buffer.held().filter(x=>x<now.t-EPS).map(x=>buffer.at(x,widthOf({index:1}))).filter(Boolean);
  if(frames.length)out.push({index:1,kind:'clip',t:frames[0].t,t_end:frames.at(-1).t,fps:buffer.fps,before:r3(t-frames[0].t),frames});
  return out;
}
/** The ways the buffer before now is shown to the composer, when the route says what was seen before is needed. */
export const OBSERVE={clip:observeClip,keyframes:observe};
