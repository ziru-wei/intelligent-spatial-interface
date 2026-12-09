import {partsToDraw} from '../modos/ui-rules.mjs';
import {currentText} from './current-mods.mjs';
import * as THREE from 'three';
import {staticTextPlacement,visibleFraction,surfaceSupports,INFO_OVERFLOW,INFO_OVERHANG} from './text-surfaces.mjs';
import {placementVisibility} from './placement-stability.mjs';
import {TEXT_VIEW,textViewMetrics,viewSizedWidth,footprintPoints,centeredPose} from './text-view.mjs';
// Where an agent response appears in the room: the pose of a text plane (local +Z = the side it is read from, +Y = text up) and its
// width in metres.
//
//   I. An answer about a thing carrying info (response.info, scripts/info_context.py; ctx.infoTarget(response) → its box): on a surface
//      near the box (within INFO_NEAR) where the declared text form says Embedded Text (surface.score ≥ 0.5; the spots are ranked by infoSpotScore: close to the box, facing the way
//      its face toward the viewer does, on a clean background) it settles and stays there, whatever the viewer does next. Until such a spot shows up it floats next to the box, near eye height, where it is most visible
//      from the viewer at that moment, and stays there too (world-fixed: it never follows the viewer).
//   0. Object-centric Dialogue (response.dialogue, a library text form) is a speech bubble on the thing that speaks, turned to the viewer: above
//      it with its tail down to it, else on its side facing the viewer; while no spot on it is in the recorded view, it is held at the
//      edge of the view on the object's side, its tail pointing toward the object (the fallback of step 3 only if even that cannot fit).
//   1. A placed answer keeps its world anchor while it stays readable, visible, on its surface and uncluttered (a short grace period,
//      longer with Stability, rides out brief losses).
//   2. Otherwise it goes on the surface the person relates to at the response's frame (src/spatial-relations.mjs): A the desk top under
//      the gaze, B the wall face or tall cabinet side faced, D the floor, window, door or object looked at. On that layout face
//      (depth-corrected, src/layout-surfaces.mjs) src/text-surfaces.mjs picks the readable, supported, visible, uncluttered spot (near
//      eye level on a faced wall).
//   3. No relation, or its surface cannot hold readable text: the response still shows, as "When no surface fits" says: Floating, in
//      the room 1.25 m in front of the recorded view (here); Fixed (or Floating that does not fit the view), pinned in the view like
//      the question caption (src/agent.mjs, on an unreadable pose). It returns to a surface when one fits.
//
// ctx = {frames, frameCamera(i), viewport(), relationAt(i), getStaticSurfaces(), getSettings(response), getSurfaceQuality(i),
//        visible(i, points, {staticSurface}) -> booleans, entityBox(id) -> {center, size, yaw}}. response.aspect: text height / width.
const UP=new THREE.Vector3(0,1,0);
export function projectedSurfaceBasis(normal,position,camera){
 camera.updateMatrixWorld(true);
 const M=new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse),e=M.elements,p=new THREE.Vector4(position.x,position.y,position.z,1).applyMatrix4(M);
 const gradient=new THREE.Vector3(e[1]*p.w-e[3]*p.y,e[5]*p.w-e[7]*p.y,e[9]*p.w-e[11]*p.y);
 const n=normal.clone().normalize(),right=n.clone().cross(gradient).normalize();
 const dx=new THREE.Vector3(e[0]*p.w-e[3]*p.x,e[4]*p.w-e[7]*p.x,e[8]*p.w-e[11]*p.x);
 if(right.dot(dx)<0)right.negate();
 return {right,up:n.clone().cross(right).normalize()};
}
export function readableSurfaceBasis(normal,viewQuaternion,position,eye,camera){
 // Walls and box sides: text stands upright (up = gravity within the face), whatever the camera's pitch or roll.
 const v=normal.clone().normalize();
 if(Math.abs(v.y)<.7){const up=UP.clone().addScaledVector(v,-UP.dot(v)).normalize();return {up,right:up.clone().cross(v).normalize()};}
 if(camera&&position)return projectedSurfaceBasis(normal,position,camera);
 if(position&&eye){
  const n=normal.clone().normalize(),local=position.clone().sub(eye).applyQuaternion(viewQuaternion.clone().invert());
  // A tangent to constant projected y makes the baseline horizontal even with
  // camera roll and an off-centre perspective view, without leaving the plane.
  const constraint=new THREE.Vector3(0,local.z,-local.y).applyQuaternion(viewQuaternion),right=n.clone().cross(constraint);
  if(right.lengthSq()>1e-8){right.normalize();const screenRight=new THREE.Vector3(1,0,0).applyQuaternion(viewQuaternion);if(right.dot(screenRight)<0)right.negate();return {right,up:n.clone().cross(right).normalize()};}
 }
 const n=normal.clone().normalize(),cameraUp=Math.abs(n.y)<.7?UP.clone():new THREE.Vector3(0,1,0).applyQuaternion(viewQuaternion),cameraRight=new THREE.Vector3(1,0,0).applyQuaternion(viewQuaternion);
 let up=cameraUp.clone().addScaledVector(n,-cameraUp.dot(n));
 if(up.lengthSq()<1e-8){const right=cameraRight.clone().addScaledVector(n,-cameraRight.dot(n)).normalize();up=n.clone().cross(right);}
 up.normalize();const right=up.clone().cross(n).normalize();return {up,right};
}
// Legibility floor: the body text's x-height (about 24 px of the 1024 px-wide text texture) must subtend at least minXHeightDeg at
// the eye: 0.3° is about 8 px on a Quest 3 (~25 px per degree). Measured from the eye along the text's up axis, so a text lying on a
// desk, foreshortened, needs to be wider.
const unavailable=(eye,viewQ,reason)=>({position:eye.clone(),quaternion:viewQ,width:.1,align:'center',kind:'unavailable',unreadable:true,reason});
async function surfacePlacement(response,ctx){
 const camera=ctx.frameCamera(response.frame),viewport=ctx.viewport(),aspect=response.aspect||.45,eye=camera.position;
 const viewQ=camera.getWorldQuaternion(new THREE.Quaternion());
 // A world anchor survives noisy depth and small view changes. Only sustained
 // readability/visibility loss releases it; acquisition and retention differ.
 const previous=response.previousPose,state=response.anchorState||{},stability=ctx.getSettings?.(response)?.stability??0;
 let retained=null;
 const now=ctx.frames?.[response.frame]?.t??response.frame/30;
 if(state.lastTime!=null&&(now<state.lastTime||now-state.lastTime>1))state.badSince=null;
 state.lastTime=now;
 if(previous?.surfaceAnchor&&!previous.unreadable){
  const centered=centeredPose(previous,aspect),metrics=textViewMetrics(centered,camera,viewport,response.textMetrics);
  const view=placementVisibility(centered,camera);
  const visibility=ctx.visible?visibleFraction(await ctx.visible(response.frame,footprintPoints(previous,aspect,8,4),{staticSurface:previous.source==='parametric-layout'})):1;
  const layoutStillExists=!!previous.supportTarget||!previous.surfaceId||!ctx.getStaticSurfaces||ctx.getStaticSurfaces().some(t=>t.id===previous.surfaceId&&Math.abs(previous.surfaceAnchor.clone().sub(t.origin).dot(t.n))<.06&&surfaceSupports(t,previous,aspect));
  const quality=await ctx.getSurfaceQuality?.(response.frame),currentQuality=quality?.(previous,aspect);
  const crowded=currentQuality&&currentQuality.cost>1.25;
  const normal=new THREE.Vector3(0,0,1).applyQuaternion(previous.quaternion),desired=readableSurfaceBasis(normal,viewQ,previous.position,eye,camera);
  const oldUp=new THREE.Vector3(0,1,0).applyQuaternion(previous.quaternion),aligned=oldUp.angleTo(desired.up)<Math.PI/60;
  const readable=metrics.minPx>=TEXT_VIEW.minPx*.8&&metrics.maxPx<=TEXT_VIEW.maxPx*1.4&&view.coverage>=.8;
  if(readable&&visibility>=.8&&layoutStillExists)retained={...previous,reusedSurface:true};
  if(readable&&visibility>=.8&&layoutStillExists&&!crowded&&aligned){state.badSince=null;return {...previous,reusedSurface:true,viewMetrics:{...metrics,points:undefined,visible:visibility}};}
  state.badSince??=now;
  if(layoutStillExists&&now-state.badSince<Math.max(.8*stability,.8*(readable?0:1)))return {...previous,reusedSurface:true,anchorGrace:true};
 }
 // Revalidation above is cheap and runs every frame. Failed searches are bounded
 // by the caller; never reuse an uncertified pose while waiting for the next search.
 if(response.allowSearch===false)return retained||unavailable(eye,viewQ,'Awaiting surface search');
 response.onSearch?.();
 // Clutter relocation must not change the size of an already readable panel.
 response={...response,lockWidth:!!retained,sizeReference:retained?textViewMetrics(centeredPose(previous,aspect),camera,viewport,response.textMetrics):null};
 const relation=ctx.relationAt?.(response.frame)||null;
 if(!relation)return retained||unavailable(eye,viewQ,'No surface the person relates to');
 const pose=await staticTextPlacement({...response,onlySurfaceId:relation.surfaceId},ctx,readableSurfaceBasis);
 if(!pose)return retained||unavailable(eye,viewQ,`No readable spot on ${relation.surfaceId} (${relation.relation})`);
 state.badSince=null;return {...pose,relation:relation.relation,relationKind:relation.kind};
}
// Object-centric Dialogue: a speech bubble anchored on the thing that speaks, just above it, its tail's tip on the thing's top. Sized
// for the view where it was asked (sizedFrom: the eye's distance then); every frame it faces the eye and keeps that size in view as the
// user comes nearer or goes (src/agent.mjs bubbleToEye). Its text set again (streaming), the same type size at the new canvas width
// (response.bubbleWidthScale). ctx.entityBox(id) → {center, size, yaw}.
const BUBBLE_GAP=.06;
function bubblePlacement(response,ctx){
  const t=ctx.entityBox?.(response.dialogue.speaker);if(!t)return null;
  const camera=ctx.frameCamera(response.frame),viewport=ctx.viewport(),aspect=response.aspect||.45,eye=camera.position,previous=response.previousPose;
  const center=new THREE.Vector3(...t.center),top=center.clone().setY(t.center[1]+t.size[1]/2),yaw=Math.atan2(eye.x-center.x,eye.z-center.z);
  if(previous?.kind==='bubble'&&previous.anchored&&previous.objectId===response.dialogue.speaker)
    return {...previous,width:previous.width*(response.bubbleWidthScale||1),reusedSurface:true};
  const quaternion=new THREE.Quaternion().setFromAxisAngle(UP,yaw),width=viewSizedWidth(top,quaternion,camera,viewport,response.textMetrics,aspect),height=width*aspect;
  return {position:top.clone().addScaledVector(UP,BUBBLE_GAP+height/2),quaternion,width,align:'center',kind:'bubble',anchored:true,anchor:top.toArray(),
    sizedFrom:eye.distanceTo(top),tail:top.toArray(),yaw,objectId:response.dialogue.speaker,objectCenter:center.toArray()};
}
export const INFO_NEAR=1,INFO_MIN_SHRINK=.55;
/** How far (radians, 0 to π/2) the text's lines are from level on screen. */
export function screenTilt(pose,camera,aspect=1){   // aspect: the view's width / height
  camera.updateMatrixWorld(true);const c=pose.position.clone(),r=c.clone().addScaledVector(new THREE.Vector3(1,0,0).applyQuaternion(pose.quaternion),pose.width/2);
  const a=c.project(camera),b=r.project(camera),t=Math.abs(Math.atan2(b.y-a.y,(b.x-a.x)*aspect));return Math.min(t,Math.PI-t);
}
const ramp=(v,full,zero)=>v<=full?1:v>=zero?0:(zero-v)/(zero-full);
/** How good a surface spot is for an info answer, 0-1 (each part too): near, the text's centre 10 cm or less from the box (0 at 1 m);
 *  facing, the text turned the way the box shows itself to the viewer (each face of the box weighs by how much of it the eye sees,
 *  facing the eye × area: for a small box on a table seen from above, its top as well as its side; 1 parallel, 0 at right angles);
 *  clean, the background's clutter cost (src/surface-quality.mjs, 0-10: 0 → 1, 4 or more → 0); level, the text's lines level on screen
 *  (1 within 4°, 0 at 20°: a spot seen steeply at the edge of the view looks slanted) and not far above the eye (1 up to 10 cm above, 0
 *  at 60 cm); relation, on the surface the person relates to then (src/spatial-relations.mjs: the desk top under the gaze, the wall
 *  faced; relationSurface) 1, on another 0, .5 when there is none. score = .1 near + .15 facing + .55 clean + .1 level + .1 relation: a
 *  clean background weighs most (with the others perfect, settling still needs clean ≥ .45). camera: for level (1 without). */
export function infoSpotScore(pose,box,eye,camera=null,aspect=1,relationSurface=null){
  const f=new THREE.Quaternion().setFromAxisAngle(UP,THREE.MathUtils.degToRad(box.yaw||0)),inv=f.clone().invert(),c=new THREE.Vector3(...box.center),h=new THREE.Vector3(...box.size).multiplyScalar(.5);
  const at=(pose.surfaceAnchor||pose.position).clone().sub(c).applyQuaternion(inv);
  const near=ramp(Math.hypot(Math.max(0,Math.abs(at.x)-h.x),Math.max(0,Math.abs(at.y)-h.y),Math.max(0,Math.abs(at.z)-h.z)),.1,1);
  // The faces the eye sees (from the box's centre), each by facing × area.
  const toEye=eye.clone().sub(c).applyQuaternion(inv).normalize(),textN=new THREE.Vector3(0,0,1).applyQuaternion(pose.quaternion);let sum=0,seen=0;
  for(const [a,area] of [[[1,0,0],h.y*h.z],[[-1,0,0],h.y*h.z],[[0,1,0],h.x*h.z],[[0,-1,0],h.x*h.z],[[0,0,1],h.x*h.y],[[0,0,-1],h.x*h.y]]){
    const n=new THREE.Vector3(...a),w=Math.max(0,n.dot(toEye))*area;if(!w)continue;seen+=w;sum+=w*Math.max(0,textN.dot(n.applyQuaternion(f)));}
  const facing=seen?sum/seen:0,relation=relationSurface==null?.5:pose.surfaceId===relationSurface?1:0;
  const clean=ramp(pose.surfaceQuality?.cost??0,0,4),round=v=>Math.round(v*1000)/1000,level=(camera?ramp(THREE.MathUtils.radToDeg(screenTilt(pose,camera,aspect)),4,20):1)*ramp(Math.max(0,(pose.surfaceAnchor||pose.position).y-eye.y-.1),0,.5);
  return {near:round(near),facing:round(facing),clean:round(clean),level:round(level),relation,score:round(.1*near+.15*facing+.55*clean+.1*level+.1*relation)};
}
const INFO_FLOAT={gap:.04,maxWidth:1.2,parallel:80,moveAbove:.3};
// How a panel by its box faces (design doc 12.43): close to the box (within ON_FACE.near) and looking at its face nearly head-on (the
// view within ON_FACE.angle of the face's normal: a booklet lying on the table, looked down at), the panel lies in the face's plane,
// beside it; else (far, pointing at it, from the side) it stands beside the box turned to the eye. Less than ON_FACE.visible of it in
// view, it is no panel by the box: the text floats in view.
const ON_FACE={near:1.2,angle:35,visible:.25,readable:.8,keep:.6,keepShare:.6,lost:1,retry:1.5};
// A panel by its thing is set only where it can be read in the user's view (the camera view, as drawn): in view, a quarter of it at
// least seen, its letters at least ON_FACE.readable of the text's target size (TEXT_VIEW.targetPx); else the text floats in view. Once
// set, it stays while its letters are ON_FACE.keep of that size and most of it (ON_FACE.keepShare of its ink) is in view (measured
// with its own layout: pose.aspect, pose.textMetrics), so a head turning a little, a corner past the view's edge, neither moves it nor
// takes it away. Below that it still stays ON_FACE.lost s (a look away and back); then it is looked for again. Given up for Floating
// Text, it is not looked for again for ON_FACE.retry s (the text would blink between the two).
const readableByThing=(pose,camera,viewport,response,share=ON_FACE.keep)=>{const m=textViewMetrics(centeredPose(pose,pose.aspect||response.aspect||.45),camera,viewport,pose.textMetrics||response.textMetrics);
  return m.inShare>=ON_FACE.keepShare&&m.minPx>=TEXT_VIEW.targetPx*share;};
/** A floating panel's yaw: parallel to the box's upright face toward the viewer (it reads as belonging to the box, and its lines look as
 *  level as the box's edges; turned toward the eye instead, an upright panel seen from below slants on screen) when that face is within
 *  parallelDeg of turning to the eye from where the panel is; else turned to the eye. */
export function floatYaw(box,position,eye,parallelDeg=INFO_FLOAT.parallel){
  const toEye=Math.atan2(eye.x-position.x,eye.z-position.z),a=THREE.MathUtils.degToRad(box.yaw||0);
  // The box's four upright faces (local ±z, ±x turned by its yaw, as yaws) by how much of each the eye sees (facing × area): a flyer's
  // broad face, not its edge, even seen from the side.
  const [w,h,d]=box.size,diff=y=>Math.abs(Math.atan2(Math.sin(y-toEye),Math.cos(y-toEye)));
  const faces=[[a,w*h],[a+Math.PI,w*h],[a+Math.PI/2,d*h],[a-Math.PI/2,d*h]],seen=([y,area])=>Math.cos(diff(y))*area;
  const face=faces.reduce((x,y)=>seen(y)>seen(x)?y:x)[0];
  return diff(face)<THREE.MathUtils.degToRad(parallelDeg)?face:toEye;
}
async function infoPlacement(response,ctx){
  const t=ctx.infoTarget?.(response);if(!t)return null;
  const camera=ctx.frameCamera(response.frame),viewport=ctx.viewport(),aspect=response.aspect||.45,eye=camera.position,previous=response.previousPose;
  const mine=previous?.infoBox===t.id&&!previous.unreadable;
  const state=response.anchorState||{},now=performance.now()/1000;
  if(mine&&(previous.infoSettled||previous.kind==='info-float')){
    if(readableByThing(previous,camera,viewport,response)){state.infoLostSince=null;return {...previous,reusedSurface:true};}
    state.infoLostSince??=now;if(now-state.infoLostSince<ON_FACE.lost)return {...previous,reusedSurface:true};   // lost a moment: stays
  }else state.infoLostSince=null;
  if(state.infoGaveUp!=null&&now-state.infoGaveUp<ON_FACE.retry)return null;   // floating for now: not looked for again yet
  // no search this frame (one at most every 250 ms): what shows stays (a float stays a float), never nothing
  if(response.allowSearch===false)return mine?{...previous,reusedSurface:true}:null;
  response.onSearch?.();
  const center=new THREE.Vector3(...t.center);
  // Never over the box itself (2 cm around it).
  const f=new THREE.Quaternion().setFromAxisAngle(UP,THREE.MathUtils.degToRad(t.yaw||0)).invert(),h=new THREE.Vector3(...t.size).multiplyScalar(.5).addScalar(.02);
  const avoid=p=>{const l=p.clone().sub(center).applyQuaternion(f);return Math.abs(l.x)<=h.x&&Math.abs(l.y)<=h.y&&Math.abs(l.z)<=h.z+.03;};
  // The surface search's best few spots (each 20 cm apart at least), ranked here by the info score (its own cost favours the view's
  // centre and the box's nearness; a cleaner spot a little further, e.g. on the poster's other side, should win).
  // The surface the person relates to (src/spatial-relations.mjs) is favoured in the search and always gets a spot in the shortlist when
  // it has one; text may be set as small as INFO_MIN_SHRINK to fit beside the box, and run a little past
  // the edge of the view (INFO_OVERFLOW) and of its surface (INFO_OVERHANG).
  const relation=ctx.relationAt?.(response.frame)?.surfaceId||null;
  const found=await staticTextPlacement({...response,near:{point:center,max:INFO_NEAR,avoid},candidates:8,preferSurfaceId:relation,minShrink:INFO_MIN_SHRINK,overflow:INFO_OVERFLOW,overhang:INFO_OVERHANG},ctx,readableSurfaceBasis)||[];
  const ranked=found.map(p=>({p,s:infoSpotScore(p,t,eye,camera,viewport.width/viewport.height,relation)})).sort((a,b)=>b.s.score-a.s.score);
  const pose=ranked[0]?.p&&{...ranked[0].p,infoShortlist:ranked.map(({p,s})=>({surface:p.surfaceId,at:p.surfaceAnchor.toArray().map(v=>+v.toFixed(2)),layout:p.layout,...s}))},spot=ranked[0]?.s;   // infoShortlist: for inspection
  // Embedded Text when the declared text form holds for this surface score (response.text_ui, or the library default).
  const score=pose?surfaceScore(pose,camera,viewport.width/viewport.height):0;
  if(pose&&writesOnSurfaces(ctx,response)&&embedsText(response.text_ui||DEFAULT_TEXT_UI,score))return {...pose,infoBox:t.id,infoSettled:true,infoSpot:spot,surfaceScore:score};
  // A float stays where it was put, unless it did not fit the view then: it keeps looking, and moves only to a spot that fits and is
  // not well above the eye (INFO_FLOAT.moveAbove; looking up, nearly all that fits is above the eye, and text high above the line of
  // sight is worse than text a little past the edge of the view). Once in view it stays.
  const float=await floatNearBox(response,ctx,t);
  if(!float){state.infoGaveUp=now;return null;}   // no panel by the thing can be read in view: the text floats in view
  state.infoGaveUp=null;
  if(mine&&previous.kind==='info-float'&&readableByThing(previous,camera,viewport,response)&&float.position.y-eye.y>INFO_FLOAT.moveAbove)return {...previous,reusedSurface:true};
  return {...float,...(spot?{infoSpot:spot}:{})};   // infoSpot: the best surface spot's score, for the record
}
// Floating next to the box, in the box's own plane (turned by floatYaw, a little in front of its face): beside, below, above or at a
// corner of it, INFO_FLOAT.gap clear of its outline (and a second ring further out). So it is at the box's distance, never between the
// viewer and the box (standing close to a flyer, a spot "toward the viewer" is at arm's length: out of view, oversized, above the eye).
// Each spot tries every line length (response.layouts) and smaller sizes (down to 0.45 of the size asked for: smaller text beats text cut
// off by the edge of the view; a size under the readable floor costs more) so it fits the view. Ranked by how
// much of it is in the view, a clean background (the clutter cost surfaces use), readability, not above the eye (more than 10 cm),
// near the box; the best few are checked against the room (not hidden), the best of those wins.
async function floatNearBox(response,ctx,t){
  const camera=ctx.frameCamera(response.frame),viewport=ctx.viewport(),eye=camera.position,center=new THREE.Vector3(...t.center);
  // the box's face toward the viewer: its top when it lies flat (thinnest upright), else its upright face (floatYaw)
  const flat=t.size[1]<Math.min(t.size[0],t.size[2]),fwd=camera.getWorldDirection(new THREE.Vector3());
  const parallelDeg=INFO_FLOAT.parallel,yaw=floatYaw(t,center,eye,parallelDeg);
  const faceN=flat?UP.clone():new THREE.Vector3(Math.sin(yaw),0,Math.cos(yaw));
  const onFace=eye.distanceTo(center)<=ON_FACE.near&&fwd.clone().negate().angleTo(faceN)<=THREE.MathUtils.degToRad(ON_FACE.angle);
  let quaternion,n,r,up;
  if(onFace&&flat){   // lying in the face's plane, read from where the user stands: its up away from them
    const away=new THREE.Vector3(fwd.x,0,fwd.z);if(away.lengthSq()<1e-6)away.set(-Math.sin(camera.rotation.y),0,-Math.cos(camera.rotation.y));away.normalize();
    n=UP.clone();up=away;r=new THREE.Vector3().crossVectors(up,n).normalize();
    quaternion=new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(r,up,n));}
  else if(onFace){n=faceN;up=UP.clone();r=new THREE.Vector3(Math.cos(yaw),0,-Math.sin(yaw));quaternion=new THREE.Quaternion().setFromAxisAngle(UP,yaw);}
  else{   // turned to the eye, beside the box
    n=eye.clone().sub(center).normalize();r=new THREE.Vector3().crossVectors(UP,n).normalize();up=new THREE.Vector3().crossVectors(n,r).normalize();
    quaternion=new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(r,up,n));}
  // The box's extent in that plane (half sizes along r and up, depth along n) from its corners.
  const bq=new THREE.Quaternion().setFromAxisAngle(UP,THREE.MathUtils.degToRad(t.yaw||0));let hr=0,hu=0,hn=0;
  for(const sx of [-1,1])for(const sy of [-1,1])for(const sz of [-1,1]){const c=new THREE.Vector3(sx*t.size[0]/2,sy*t.size[1]/2,sz*t.size[2]/2).applyQuaternion(bq);hr=Math.max(hr,Math.abs(c.dot(r)));hu=Math.max(hu,Math.abs(c.dot(up)));hn=Math.max(hn,c.dot(n));}
  const UPV=up;
  const base=center.clone().addScaledVector(n,hn+.03),quality=await ctx.getSurfaceQuality?.(response.frame);
  const layouts=response.layouts?.length?response.layouts:[{columns:null,aspect:response.aspect||.45,textMetrics:response.textMetrics}];
  const maxWidth=INFO_FLOAT.maxWidth*(response.textMetrics?.scale||1),G=INFO_FLOAT.gap,cands=[];
  for(const L of layouts)for(const [dx,dy] of [[1,0],[-1,0],[0,-1],[0,1],[1,-1],[-1,-1],[1,1],[-1,1]])for(const ring of [0,1]){
    const wanted=Math.min(maxWidth,viewSizedWidth(base,quaternion,camera,viewport,L.textMetrics,L.aspect));
    for(const shrink of [1,.85,.7,.55,.45]){
      const width=wanted*shrink,height=width*L.aspect;
      const position=base.clone().addScaledVector(r,dx*(hr+G+width/2+ring*.15)).addScaledVector(UPV,dy*(hu+G+height/2+ring*.1));
      const pose={position,quaternion,width,align:'center',kind:'info-float',infoBox:t.id,aspect:L.aspect,textMetrics:L.textMetrics,...(L.columns?{layout:L.columns}:{})};
      const metrics=textViewMetrics(centeredPose(pose,L.aspect),camera,viewport,L.textMetrics);
      if(!metrics.inView&&shrink<.45)continue;
      const coverage=placementVisibility(centeredPose(pose,L.aspect),camera).coverage,clutter=quality?.(pose,L.aspect)?.cost??0;
      const above=Math.max(0,position.y-eye.y-.1);
      cands.push({pose,metrics,aspect:L.aspect,cost:3*(1-coverage)+(metrics.inView?0:2)+(metrics.minPx>=TEXT_VIEW.minPx*.9?0:1)+1.5*Math.min(1,clutter/4)+8*above+.3*ring+.15*Math.abs(dx*dy)+.25*(1-shrink)+(L.columns?.12*Math.abs(Math.log(L.columns/1024)):0)});
      if(metrics.inView)break;   // the largest size that fits
    }
  }
  cands.sort((a,b)=>a.cost-b.cost);let best=null;
  for(const c of cands.slice(0,6)){
    const visible=c.metrics.inView&&ctx.visible?visibleFraction(await ctx.visible(response.frame,footprintPoints(c.pose,c.aspect,8,4),{staticSurface:false})):c.metrics.inView?1:0,cost=c.cost+2*(1-visible);
    if(!best||cost<best.cost)best={cost,pose:{...c.pose,viewMetrics:{...c.metrics,points:undefined,visible}}};
  }
  return best&&best.pose.viewMetrics.visible>=ON_FACE.visible&&best.pose.viewMetrics.minPx>=TEXT_VIEW.targetPx*ON_FACE.readable?best.pose:null;   // too little of it seen, or too small to read: no panel by the box
}
// The text form a MOD declares for its text slot (modos-system-design.md 4.4): Embedded Text when the surface scores ≥ 0.5, else
// Floating Text (modos/ui-rules.mjs decides; response.text_ui from compose). surface.score, 0-1: the spot's clean background (the
// clutter cost, 0 → 1, 4 or more → 0) times how level its lines look and how near the eye's height it is; with a level spot it is ≥ 0.5
// when the clutter cost is 2 or less.
export function surfaceScore(pose,camera,aspect=1){
  if(!pose||pose.unreadable||!pose.surfaceAnchor)return 0;const eye=camera.position;
  const clean=ramp(pose.surfaceQuality?.cost??0,0,4),level=ramp(THREE.MathUtils.radToDeg(screenTilt(pose,camera,aspect)),4,20)*ramp(Math.max(0,pose.surfaceAnchor.y-eye.y-.1),0,.5);
  return Math.round(clean*level*1000)/1000;
}
/** Whether the declared text form for this spot is Embedded Text (no declaration: the earlier behaviour, decided by the caller). */
export const embedsText=(ui,score)=>partsToDraw(ui,{'surface.score':score}).includes('embeddedText');
// The Response tab's Write on surfaces (src/ui-settings.mjs text.embed): off, no answer is Embedded Text. Not given (no settings), the
// declared rule alone decides.
const writesOnSurfaces=(ctx,response)=>ctx.getSettings?.(response)?.embed!==false;

// Floating Text (the text form when no surface scores well enough): fixed to the camera, not to the room. Centred, its bottom edge just
// above the question's caption (FLOAT_VIEW.gap above the caption's top, ctx.captionTop, in the view's -1..1 height; with no caption,
// FLOAT_VIEW.bottom: it settles lower once the caption goes), FLOAT_VIEW.distance
// along the view, view-sized, and leaning back FLOAT_VIEW.lean degrees so it faces the eye a little from below. It grows upward from that
// edge, so a streaming answer never covers the caption; placed again each frame from the camera, which also re-fits it once the stream
// completes and its size is known.
export const FLOAT_VIEW={gap:.03,bottom:-.9,distance:1.1,lean:12};
// Floating Text takes the widest line length (src/agent.mjs LAYOUT_COLUMNS, canvas px) whose whole panel stays in the view, so it reads in
// few, long lines; once set it keeps its width while that still fits (no reflow as the stream grows), else it takes the next narrower.
export const FLOAT_COLUMNS=[1920,1600,1280];
function floatInView(response,ctx,reason){
  const camera=ctx.frameCamera(response.frame),viewport=ctx.viewport();camera.updateMatrixWorld(true);
  const view=camera.getWorldQuaternion(new THREE.Quaternion()),forward=new THREE.Vector3(0,0,-1).applyQuaternion(view);
  const cap=ctx.captionTop?.(),bottom=cap==null?FLOAT_VIEW.bottom:cap+FLOAT_VIEW.gap;
  const ray=new THREE.Raycaster();ray.setFromCamera(new THREE.Vector2(0,bottom),camera);
  const position=camera.position.clone().addScaledVector(ray.ray.direction,FLOAT_VIEW.distance/Math.max(.1,ray.ray.direction.dot(forward)));
  const quaternion=view.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1,0,0),-THREE.MathUtils.degToRad(FLOAT_VIEW.lean)));
  // the ink (textMetrics.box: where the letters are on the panel), not the panel, is centred: short text set wide stays in the middle
  const right=new THREE.Vector3(1,0,0).applyQuaternion(quaternion);
  const at=(aspect,textMetrics,layout)=>{const width=viewSizedWidth(position,quaternion,camera,viewport,textMetrics,aspect),b=textMetrics?.box;
    // and the ink's bottom (not the panel's padding below it) stands on the anchor
    const up=new THREE.Vector3(0,1,0).applyQuaternion(quaternion),centre=b?position.clone().addScaledVector(right,-((b.x0+b.x1)/2-.5)*width).addScaledVector(up,-(1-b.y1)*width*aspect):position;
    const pose={position:centre,quaternion,width,align:'bottom',kind:'view-float',viewFixed:true,declaredFloat:true,reason,...(layout?{layout}:{})};
    return {...pose,viewMetrics:{...textViewMetrics(centeredPose(pose,aspect),camera,viewport,textMetrics),points:undefined}};};
  const kept=response.previousPose?.viewFixed?response.previousPose.layout:null;
  const options=(response.layouts||[]).filter(L=>FLOAT_COLUMNS.includes(L.columns)&&(!kept||L.columns<=kept)).sort((a,b)=>b.columns-a.columns);
  for(const L of options){const f=L.fit||L,pose=at(f.aspect,f.textMetrics,L.columns);if(pose.viewMetrics.inView)return pose;}
  return at(response.aspect||.45,response.textMetrics,kept||null);
}

// Text without a MOD declaration (an answer no MOD hosts) follows the library's default text form: Embedded Text on a surface that
// scores well enough, else Floating Text (modos-system-design.md 4.4).
export const DEFAULT_TEXT_UI={fixed:['floatingText'],flexible:[{cue:'embeddedText',when:'surface.score>=0.5',instead_of:'floatingText'}]};

export async function place(response,ctx){
  // the text form as its MOD declares it now (src/current-mods.mjs), else as when it was answered, else the library's default
  {const now=currentText(response).text_ui;if(now!==response.text_ui)response={...response,text_ui:now};}
  if(!response.text_ui)response={...response,text_ui:DEFAULT_TEXT_UI};
  // Object-centric Dialogue is the text form the MOD's rule chose: it goes on the thing that speaks, before any info-answer placement.
  const bubble=response.dialogue?.speaker?bubblePlacement(response,ctx):null;if(bubble)return bubble;
  const info=response.info?.key?await infoPlacement(response,ctx):null;if(info)return info;
  // The declaration decides Embedded vs Floating Text for a spot on a surface (an info answer decides it in infoPlacement). Once shown,
  // the form stays: a float stays a float (fixed to the camera, placed again every frame); text on a surface stays while it scores 0.4
  // or more there (no flicker at 0.5).
  if(response.previousPose?.declaredFloat)return floatInView(response,ctx,'declared floating');
  // Write on surfaces off: Floating Text, wherever the declaration has it (one without it still waits for a surface)
  if(!writesOnSurfaces(ctx,response)&&partsToDraw(response.text_ui,{'surface.score':0}).includes('floatingText'))return floatInView(response,ctx,'floating (Write on surfaces off)');
  const surface=await surfacePlacement(response,ctx);
  const camera=ctx.frameCamera(response.frame),viewport=ctx.viewport(),score=surfaceScore(surface,camera,viewport.width/viewport.height);
  const held=surface.reusedSurface&&score>=.4;
  // A declaration without Floating Text (embeddedText only) has no float: it waits for a surface.
  const floats=partsToDraw(response.text_ui,{'surface.score':0}).includes('floatingText');
  if(floats&&(surface.unreadable||!held&&!embedsText(response.text_ui,score)))return {...floatInView(response,ctx,surface.unreadable?surface.reason:'declared floating'),surfaceScore:score};
  return {...surface,surfaceScore:score};
}
