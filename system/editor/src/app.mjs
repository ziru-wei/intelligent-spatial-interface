import {createTransformHistory} from './transform-history.mjs';
import {createRecordingHandCache} from './hand-perception/recording-cache.mjs';
import {createLatestFrameJob} from './latest-frame-job.mjs';
import {createHandCompositor} from './hand-perception/compositor.mjs';
import {createHandPerception} from './hand-perception/index.mjs';
import {locateHands} from './hand-perception/spatial.mjs';
import {selectInfoBox,FOVEA} from './user-selection.mjs';
import {createSelectionMarks} from './selection-marks.mjs';
import {labelRoom} from './layout-labels.mjs';
import * as THREE from 'three';
import {computeBoundsTree,disposeBoundsTree,acceleratedRaycast} from 'three-mesh-bvh';
// Room meshes get a BVH (setRoom): raycasts and the triangles near a point in milliseconds instead of a scan of every triangle.
THREE.BufferGeometry.prototype.computeBoundsTree=computeBoundsTree;THREE.BufferGeometry.prototype.disposeBoundsTree=disposeBoundsTree;THREE.Mesh.prototype.raycast=acceleratedRaycast;
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {RoomEnvironment} from 'three/addons/environments/RoomEnvironment.js';
import {setPose,frameAt} from './math.mjs';
import {createTwin} from './twin.mjs';
import {createLayoutEditor,dropCenter} from './layout-editor.mjs';
import {createTwinPanel} from './twin-panel.mjs';
import {path as labelPath} from './layout-tree.mjs';
import {createOutline} from './layout-outline.mjs';
import {createStructure} from './layout-structure.mjs';
import {createAlignPanel} from './align-panel.mjs';
import {load as loadUiSettings,settingsControls,speechOptions} from './ui-settings.mjs';
import {createComponentHost} from './components.mjs';
import {visionMode,createVisionPanel} from './vision-panel.mjs';
import {createConversation,typedText,captionAt} from './conversation.mjs';
import {readModel,modelBounds,fitScale,boxFromModel,swapHTML,wireSwap} from './model-fit.mjs';
import {isTyped,typedReplay} from './typed-replay.mjs';
import {createBreaks,appendOnly,adds,spokenRevision} from './live-input.mjs';
import {createSpeech} from './speech-input.mjs';
import {createRgbVideo} from './rgb-video.mjs';
import {createRealizer} from './apparatus/rgb-2d/display.mjs';
import {showStudyTests} from './study-tests.mjs';
const $=id=>document.getElementById(id),params=new URLSearchParams(location.search);
// A Gallery example's view (?example=; see exampleOpened): its question, the questions asked there, the stills already sent.
const EXAMPLE=params.get('example')||null,askedHere=new Set(),stillsSent=new Set();
// ?still=1 (demos/gallery.mjs --stills): only take the example's still again from its replay; nothing is asked, no model runs.
const STILL_ONLY=!!EXAMPLE&&params.get('still')==='1';let replayStill=null;
// The Gallery's example view plays its example only (no asking, no deleting or adding questions; its dots replay); ask=1 gives it the
// ask box for demos/gallery.mjs, which asks the examples again through it.
const EXAMPLE_ASK=!!EXAMPLE&&params.get('ask')==='1';if(EXAMPLE_ASK)document.body.classList.add('asking');
if(EXAMPLE)document.body.classList.add('present','example');
const sessionURL=new URL(params.get('session')||'./spaces/demo/scenarios/demo/session.json',location.href);
const spaceURL=new URL('../../space.json',sessionURL);
const renderer=new THREE.WebGLRenderer({canvas:$('stage'),antialias:true,stencil:true,preserveDrawingBuffer:true});
renderer.setPixelRatio(1);renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.ACESFilmicToneMapping;
// anchor: the selected component's root (src/components.mjs); an empty stand-in while nothing is selected.
const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(),noSelection=new THREE.Group();let anchor=noSelection;
const pmrem=new THREE.PMREMGenerator(renderer);const roomEnv=new RoomEnvironment();scene.environment=pmrem.fromScene(roomEnv,.04).texture;roomEnv.dispose();pmrem.dispose();
scene.add(new THREE.HemisphereLight(0xddefff,0x485442,2));const sun=new THREE.DirectionalLight(0xffe5c8,3);sun.position.set(2,5,3);scene.add(sun);
// Recorded per-frame depth as a depth-only full-screen pass: virtual fragments farther than the measured surface (+bias) fail the depth test.
const depthOccluder=new THREE.Mesh(new THREE.PlaneGeometry(2,2),new THREE.ShaderMaterial({glslVersion:THREE.GLSL3,uniforms:{depthMap:{value:null},proj:{value:new THREE.Vector2()},bias:{value:.03}},
  vertexShader:'out vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}',
  fragmentShader:'uniform sampler2D depthMap;uniform vec2 proj;uniform float bias;in vec2 vUv;void main(){float d=texture(depthMap,vec2(vUv.x,1.-vUv.y)).r;if(d<=0.)discard;d+=bias;gl_FragDepth=(-proj.x*d+proj.y)/d*.5+.5;}',
  colorWrite:false,depthWrite:true,depthTest:true,depthFunc:THREE.AlwaysDepth}));
depthOccluder.frustumCulled=false;depthOccluder.renderOrder=-2;depthOccluder.visible=false;scene.add(depthOccluder);
// Shadows: the components cast onto invisible copies of the room mesh (ShadowMaterial draws only the shadow) or, without a room, onto a floor plane under it.
// The light follows the object from nearly overhead; ARKit's y axis is gravity-aligned, so this is real "up".
renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;
sun.castShadow=true;sun.shadow.mapSize.set(2048,2048);sun.shadow.normalBias=.02;scene.add(sun.target);
const SUN=new THREE.Vector3(.3,1,.2).normalize(),shadowMaterial=new THREE.ShadowMaterial({opacity:.45,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1});
// The room only receives shadows (letting it cast would put everything under the ceiling in shade), so the object's shadow would also land on
// surfaces hidden from the light by real furniture, e.g. the floor under a desk. Contact-style fade: full shadow on surfaces touching the
// object's bounding box, none beyond `fade` metres from it.
const shadowFade={boxMin:{value:new THREE.Vector3()},boxMax:{value:new THREE.Vector3()},fade:{value:.1}};
shadowMaterial.onBeforeCompile=sh=>{Object.assign(sh.uniforms,shadowFade);
  sh.vertexShader=sh.vertexShader.replace('#include <common>','#include <common>\nvarying vec3 vShadowWorld;').replace('#include <worldpos_vertex>','#include <worldpos_vertex>\nvShadowWorld=(modelMatrix*vec4(transformed,1.)).xyz;');
  sh.fragmentShader=sh.fragmentShader.replace('#include <common>','#include <common>\nvarying vec3 vShadowWorld;uniform vec3 boxMin,boxMax;uniform float fade;')
    .replace('gl_FragColor = vec4( color, opacity * ( 1.0 - getShadowMask() ) );','float gap=length(max(max(boxMin-vShadowWorld,vShadowWorld-boxMax),0.));gl_FragColor=vec4(color,opacity*(1.0-getShadowMask())*(1.0-smoothstep(0.,fade,gap)));');};
const catchers=new THREE.Group();catchers.visible=false;scene.add(catchers);
const ground=new THREE.Mesh(new THREE.PlaneGeometry(50,50).rotateX(-Math.PI/2),shadowMaterial);ground.receiveShadow=true;
function rebuildCatchers(){catchers.clear();if(!room){catchers.add(ground);return;}room.updateMatrixWorld(true);room.traverse(o=>{if(o.isMesh){const m=new THREE.Mesh(o.geometry,shadowMaterial);m.matrixAutoUpdate=false;m.matrix.copy(o.matrixWorld);m.receiveShadow=true;catchers.add(m);}});}
function aimShadow(){
  const all=components.group;all.updateMatrixWorld(true);all.traverse(o=>{if(o.isMesh)o.castShadow=true;});
  const box=new THREE.Box3();for(const i of components.instances)if(i.root.visible)box.expandByObject(i.root);if(box.isEmpty())return;
  const c=box.getCenter(new THREE.Vector3()),r=Math.max(.2,box.getSize(new THREE.Vector3()).length()/2),cam=sun.shadow.camera;
  sun.target.position.copy(c);sun.position.copy(c).addScaledVector(SUN,r*4+2);Object.assign(cam,{left:-r*3,right:r*3,top:r*3,bottom:-r*3,near:.05,far:r*8+4});cam.updateProjectionMatrix();
  ground.position.y=box.min.y;
  shadowFade.boxMin.value.copy(box.min);shadowFade.boxMax.value.copy(box.max);shadowFade.fade.value=THREE.MathUtils.clamp(r*.6,.05,.5);
}
const drawSize=new THREE.Vector2();let agent=null,connected=false,roomParts=null,alignScan=null,toSpace=null;
let session,rgb=null,realizer=null,hold=null,index=0,playing=false,start=0,startT=0,requested=0,room=null,roomName=null,roomData=null;
rebuildCatchers();
const textures=new Map(),depths=new Map(),textureLoads=new Map(),depthLoads=new Map();
const loader=new GLTFLoader();
const components=createComponentHost({scene,loader,siteURL:new URL('./',location.href),assetBase:sessionURL,invalidate:()=>update()});
// LiDAR mesh in the video (display option): this recording's own mesh (room.glb) as a wireframe over the frame, kept on it through
// alignment edits; the 3D view has its own Recording mesh switch. Occlusion is unaffected (the room's occluders stay as they are).
const lidarMesh=new THREE.Group();lidarMesh.name='lidar-mesh-overlay';lidarMesh.visible=false;scene.add(lidarMesh);
const lidarMaterial=new THREE.MeshBasicMaterial({color:0x5fd3ff,wireframe:true,transparent:true,opacity:.7,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1});
function buildLidarMesh(){lidarMesh.clear();const src=roomParts?.userData.parts?.recording;$('video-lidar-mesh').disabled=!src;$('video-lidar-mesh-label').title=src?'This recording\'s own LiDAR mesh drawn over the video':'This recording has no LiDAR mesh';
  src?.traverse(o=>{if(o.isMesh){const m=new THREE.Mesh(o.geometry,lidarMaterial);m.matrixAutoUpdate=false;m.renderOrder=1;m.userData.source=o;lidarMesh.add(m);}});}
function syncLidarMesh(){lidarMesh.visible=$('video-lidar-mesh').checked&&!$('video-lidar-mesh').disabled;if(!lidarMesh.visible)return;
  for(const m of lidarMesh.children){const o=m.userData.source;o.updateWorldMatrix(true,false);m.matrix.copy(o.matrixWorld);m.matrixWorldNeedsUpdate=true;}}
const twin=createTwin({canvas:$('twin'),scene,camera,anchor:null,getRoom:()=>room,onMove:o=>fromGizmo(o)});
// An entity's box in the scene (what the info selection weighs). layout:<box> (furniture, doors, windows; its model when shown as one)
// or comp:<instance> (a placed object: its bounds, its model unless it is kept as a box).
function entityBox(id){
  if(id.startsWith('layout:')){const b=layout.boxes.find(x=>x.id===id.slice(7));return b&&{center:b.center,size:b.size,yaw:b.yaw||0,model:b.object?.userData.model||null};}
  if(id.startsWith('comp:')){const i=components.get(id.slice(5));if(!i)return null;i.root.updateWorldMatrix(true,true);const box=new THREE.Box3().setFromObject(i.root);if(box.isEmpty())return null;
    const m=components.library.get(i.spec.component);return {center:box.getCenter(new THREE.Vector3()).toArray(),size:box.getSize(new THREE.Vector3()).toArray(),yaw:0,root:i.root,model:m?.kind==='box'?null:i.root};}
  return null;}
const handPerception=createHandPerception();
const handCompositor=createHandCompositor();
let playbackGeneration=0;const preparingFrames=new Map();
let currentHandData=null; // Keep the displayed frame pinned even if another consumer fills the shared cache.
const handKey=i=>`${sessionURL.href}#${i}`;
const recordingHands=createRecordingHandCache({session:sessionURL.href,onChange:()=>showHandCache()});
let preparingHands=false,cancelHandPreparation=false;
function showHandCache(){
 const s=recordingHands.status;
 $('hand-cache-status').textContent=s.error?`Offline cache: ${s.error}`:`Offline hands · ${s.cached}/${s.total} frames · ${s.empty} without hands${s.total&&s.cached===s.total?' · Ready':''}`;
}
$('prepare-hands').onclick=async()=>{
 if(preparingHands){cancelHandPreparation=true;return;}
 preparingHands=true;cancelHandPreparation=false;pause();$('prepare-hands').textContent='Stop';
 try{
  await recordingHands.ready;if(recordingHands.status.error)throw Error(recordingHands.status.error);
  for(let i=0;i<session.frames.length&&!cancelHandPreparation;i++){
   if(recordingHands.has(i))continue;
   while(playing&&!cancelHandPreparation)await new Promise(r=>setTimeout(r,150));
   if(cancelHandPreparation)break;
   const result=await handJobs.request(i);
   if(!result){i--;continue;}
   if(result.status!=='ready')throw Error(result.error||'Hand detection failed');
   if(recordingHands.status.error)throw Error(recordingHands.status.error);
   await new Promise(r=>setTimeout(r,0));
  }
 }catch(e){$('hand-cache-status').textContent=`Offline cache: ${e.message}`;}
 finally{preparingHands=false;$('prepare-hands').textContent='Prepare';}
};
async function perceiveHands(i){
 const cached=await recordingHands.read(i,handKey(i));if(cached)return cached;
 const result=await handPerception.request(handKey(i),(await texture(i)).image);
 await recordingHands.write(i,result);return result;
}
const handJobs=createLatestFrameJob(perceiveHands,(i,result)=>{
 if(i===index){currentHandData=result;update();}
});
function showHandStatus(){
 if(rgb){$('hand-status').textContent='Hands · not tracked in a video-only recording';return;}
 const result=currentHandData;$('hand-status').title=result?.error||'';
 $('hand-status').textContent=result?.status==='ready'?`Hands protected · ${result.landmarks.length} detected`:result?.status==='error'?'Hand protection unavailable · spatial effects hidden':'Hands · processing frame…';
}
const spatialHands=()=>locateHands({perception:currentHandData,depth:depths.get(index)?.image,camera,intrinsics:session.intrinsics});
// The speech settings (Input › Speech, src/ui-settings.mjs).
const uiSettings=loadUiSettings();
settingsControls({root:$('speech-settings'),group:'speech',settings:uiSettings});
/** A gizmo moved, turned or scaled the selected component: its spec follows (scale stays one number while uniform; a box's stays its size). */
function fromGizmo(o){if(fine&&o===fine.object){fineMoved(o);return;}if(layout.selected&&o===layout.selected.object){layout.fromGizmo();return;}const r=v=>+v.toFixed(4),d=v=>+THREE.MathUtils.radToDeg(v).toFixed(2),sc=o.scale.toArray().map(r);
  setSelected({position:o.position.toArray().map(r),rotation:[d(o.rotation.x),d(o.rotation.y),d(o.rotation.z)],scale:!Array.isArray(components.get(selected)?.spec.scale)&&Math.abs(sc[0]-sc[1])<1e-4&&Math.abs(sc[1]-sc[2])<1e-4?sc[0]:sc},{history:false});}
// The saved state (Save / Load, ?placement=): the components and the compositing switches. Version 1 (one object) still loads.
function placement(){return {version:2,components:components.specs(),selected,room:roomName,roomData,occlude:$('occlude').checked,depthOcclude:$('depth-occlude').checked,shadows:$('shadows').checked,roomWireframe:$('room-wireframe').checked,videoTwins:$('video-twins').checked};}
/** A transform for the selected component: {position, scale, yaw, visible} (the version-1 placement fields). */
function applyPlacement(p){if(!Array.isArray(p.position)||p.position.length!==3||![...p.position,p.scale,p.yaw].every(Number.isFinite)||p.scale<=0)throw Error('Invalid placement');setSelected({position:p.position,scale:p.scale,yaw:p.yaw,visible:p.visible!==false});}
let paintRequest=0,lastTwinPaint=0;
function update(){if(!paintRequest)paintRequest=requestAnimationFrame(()=>{paintRequest=0;paint();});}
// The recorded camera's frame: the room's components over the video (occluded by the scan and this frame's depth, with shadows), the
// hands kept in front of them, and the user's question as a caption. How an answer becomes a spatial interface is left to what is
// built next: nothing here draws one.
function paint(){exampleStill();
  syncLidarMesh();components.update({t:session?session.frames[index].t:0,frame:index});syncGizmo();twin.helper.visible=false;
  const map=$('depth-occlude').checked?depths.get(index):null;depthOccluder.visible=!!map;
  if(map){depthOccluder.material.uniforms.depthMap.value=map;const e=camera.projectionMatrix.elements;depthOccluder.material.uniforms.proj.value.set(e[10],e[14]);}
  agent?.update(session?session.frames[index].t:0);
  if(!playing&&session)showTypedAt(session.frames[index].t);
  document.body.classList.toggle('live-replay',!!typed);   // a typed or spoken question replayed: the halo as when it was asked
  showReplayedWords();   // a typed or spoken question replayed: the ask row is its words as they were then
  // Hide only during the recorded-camera render, including its shadow pass.
  const hidden=components.instances.filter(i=>i.root.visible&&!visibleInVideo(i)).map(i=>i.root);
  for(const r of hidden)r.visible=false;
  try{renderer.shadowMap.enabled=$('shadows').checked;if(renderer.shadowMap.enabled)aimShadow();catchers.visible=$('shadows').checked&&components.instances.some(i=>i.root.visible);ground.visible=!components.instances.some(i=>i.root.visible&&i.spec.mount==='wall');
    renderer.render(scene,camera);
    if(!rgb)handCompositor.render(renderer,scene.background,currentHandData);
    if(!realizer)agent?.renderHud(renderer);showHandStatus();showTrace();showSelection();
    // an RGB-only recording: the question and its answer are the realizer's panel (no caption drawn in the frame)
    if(realizer){const t=session?session.frames[index].t:0,on=$('show-caption').checked;
      // causal: while playing, an answer counts only once its question has been lived (held, or passed at the start), never by the
      // frame shown being near its moment (the frame a moment snaps to may be a little ahead); paused or scrubbed, the frame shown
      // (a question about to be replayed, its frame drawn before it plays, counts as not yet lived too)
      const from=!playing&&replayFrom!=null?agent?.questions.find(q=>q.id===replayFrom):null;
      const heldT=playing?(agent?.questions||[]).filter(q=>held.has(q.id)).map(q=>q.t):[];
      const lived=playing?Object.fromEntries(Object.entries(agent?.timeline||{}).filter(([,e])=>e.t<playT-1e-3||!e.command&&heldT.some(x=>Math.abs(x-e.t)<1e-3)))
        :from?Object.fromEntries(Object.entries(agent?.timeline||{}).filter(([,e])=>e.t<from.t-1e-3)):agent?.timeline;
      realizer.render({t,tf:playing?playT:t,timeline:lived,responses:agent?.responses||[],questions:agent?.questions||[],question:on?captionAt(agent?.questions||[],t,agent?.typing):null,showQuestion:on,live:liveAt(hold)});
      drawTask(realizer.task);}
  }finally{for(const r of hidden)r.visible=true;depthOccluder.visible=false;catchers.visible=false;}
  const now=performance.now();if(!playing||now-lastTwinPaint>=1000/15){lastTwinPaint=now;twin.render();}
}
// User selection of a thing carrying info (src/user-selection.mjs) at the shown frame, from the fovea zone (the view's centre), a pointing
// finger and a touching hand; sent with each question. The fovea zone is drawn over the recorded camera (Video options: Fovea zone, on by
// default). How the agent uses it (Agent panel, Info selection): Jev judgement or the score alone. Both remembered in this browser.
const pref=(k,fallback)=>{try{return localStorage.getItem('spatial-take:'+k)??fallback;}catch{return fallback;}},keep=(k,v)=>{try{localStorage.setItem('spatial-take:'+k,v);}catch{}};
let lastSelection='',lastMarks='';
$('show-selection').checked=pref('show-selection','on')!=='off';$('show-selection').onchange=()=>{keep('show-selection',$('show-selection').checked?'on':'off');selectionMarks.setEnabled($('show-selection').checked);twin.render();};
$('fovea-zone').checked=pref('fovea-zone','off')==='on';   // off unless turned on
$('fovea-zone').onchange=()=>{keep('fovea-zone',$('fovea-zone').checked?'on':'off');update();};
function computeSelection(){
  if(!session||!layoutLoaded)return null;const carriers=infoCarriers();if(!carriers.length)return null;
  camera.updateMatrixWorld();const inv=camera.matrixWorld.clone().invert(),dm=depths.get(index)?.image,v=new THREE.Vector3();
  // In the view and not behind something this frame's depth saw more than 25 cm nearer.
  const visible=p=>{v.copy(p).applyMatrix4(inv);const d=-v.z;if(d<=.05)return false;v.applyMatrix4(camera.projectionMatrix);if(Math.abs(v.x)>1||Math.abs(v.y)>1)return false;
    if(dm?.data){const x=Math.min(dm.width-1,Math.floor((v.x+1)/2*dm.width)),y=Math.min(dm.height-1,Math.floor((1-v.y)/2*dm.height)),z=dm.data[y*dm.width+x];if(z>.05&&z<d-.25)return false;}
    return true;};
  // Things with boxes (furniture, doors and windows, persistent objects) by gaze, pointing and touch.
  const targets=carriers.filter(c=>!c.id.startsWith('zone:')).map(c=>{const g=entityBox(c.id);return g&&{id:c.id,key:c.key,center:g.center,size:g.size,yaw:g.yaw||0};}).filter(Boolean);
  const eye=new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
  const result=selectInfoBox({view:{position:eye.toArray(),forward:new THREE.Vector3(0,0,-1).transformDirection(camera.matrixWorld).toArray()},
    boxes:targets,hands:spatialHands(),visible,keyOf:t=>t.key,
    // Pointing is judged in the image: MediaPipe's 2D joints against the boxes projected with the recorded camera (same image size).
    image:currentHandData?.landmarks?.length?{landmarks:currentHandData.landmarks,mask:currentHandData,width:session.intrinsics.width,height:session.intrinsics.height,
      project:p=>{const q=p.clone().project(camera);return q.z>1||q.z<-1?null:new THREE.Vector2((q.x+1)/2*session.intrinsics.width,(1-q.y)/2*session.intrinsics.height);}}:null});
  // A zone carrying info that the user stands in: a weak candidate when nothing else is selected (Jev judges it, scripts/info_context.py).
  const zone=layoutRooms.find(r=>r.info&&r.id===labelRoom(layoutRooms,eye));
  if(zone&&!result.selected)result.selected={box_id:'zone:'+zone.id,key:zone.info,score:ZONE_SELECTION,cues:{gaze:0,point:0,touch:0,zone:1}};
  result.targets=targets;return result;
}
const ZONE_SELECTION=.4;
function showSelection(){
  const result=computeSelection(),sel=result?.selected,svg=$('fovea'),c=$('stage'),on=$('fovea-zone').checked&&!!session;
  // What is selected is marked in the 3D view; the recorded camera only shows the fovea zone changing colour.
  const marks=JSON.stringify(result?.scores?.map(x=>[x.box_id,x.score])||[]);if(marks!==lastMarks){lastMarks=marks;selectionMarks.set(result,result?.targets||[]);twin.render();}
  const more=result?.selectedAll?.length>1?` · ${result.selectedAll.length} selected`:'';
  const text=!result?'Nothing in this scene carries info.':sel?`Selected · ${sel.key} (${sel.score.toFixed(2)}: gaze ${sel.cues.gaze.toFixed(2)}, point ${sel.cues.point.toFixed(2)}, touch ${sel.cues.touch.toFixed(2)})${more}`:
    result.candidates[0]?`None selected · nearest ${result.candidates[0].key} ${result.candidates[0].score.toFixed(2)}`:'None selected';
  if(text!==lastSelection){lastSelection=text;$('selection-status').textContent=text;}
  svg.toggleAttribute('hidden',!on);if(!on)return;   // an <svg> has no hidden property
  const w=c.offsetWidth,h=c.offsetHeight,f=camera.projectionMatrix.elements[5]*h/2,r=a=>f*Math.tan(THREE.MathUtils.degToRad(a));
  Object.assign(svg.style,{left:c.offsetLeft+'px',top:c.offsetTop+'px',width:w+'px',height:h+'px'});svg.setAttribute('viewBox',`0 0 ${w} ${h}`);
  // The ring the selection falls in lights: the inner circle when the box is inside it, only the outer one when it is in the ring.
  svg.classList.toggle('inner-on',!!sel&&sel.cues.gaze>=1);svg.classList.toggle('outer-on',!!sel&&sel.cues.gaze>0&&sel.cues.gaze<1);
  for(const [cls,a] of [['inner',FOVEA.inner],['outer',FOVEA.outer]]){const e=svg.querySelector('.'+cls);e.setAttribute('cx',w/2);e.setAttribute('cy',h/2);e.setAttribute('r',r(a));}
}
// Persistent objects and Obj library objects can each be left out of the recorded camera and of the 3D view (remembered in this browser).
const SHOW={video:{persistent:'video-twins',opportunistic:'video-objects'},twin:{persistent:'twin-persistent',opportunistic:'twin-objects'}};
const shownIn=view=>inst=>{const id=SHOW[view][components.categoryOf(inst.spec)];return (!id||$(id).checked)&&!outlineHidden.has(inst.spec.id);};
const visibleInVideo=shownIn('video'),visibleInTwin=shownIn('twin');
twin.setHidden(()=>[...components.instances.filter(i=>!visibleInTwin(i)).map(i=>i.root),lidarMesh]);
for(const id of Object.values(SHOW).flatMap(Object.values)){try{$(id).checked=localStorage.getItem('spatial-take:'+id)!=='false';}catch{}
  $(id).onchange=()=>{try{localStorage.setItem('spatial-take:'+id,$(id).checked);}catch{}update();twin.render();};}
function texture(i){
 if(textures.has(i))return Promise.resolve(textures.get(i));
 if(!textureLoads.has(i))textureLoads.set(i,loadTexture(i).finally(()=>textureLoads.delete(i)));
 return textureLoads.get(i);
}
async function loadTexture(i){if(textures.has(i))return textures.get(i);const tx=await new THREE.TextureLoader().loadAsync(new URL(session.frames[i].image,sessionURL).href);tx.colorSpace=THREE.SRGBColorSpace;textures.set(i,tx);while(textures.size>8){const key=textures.keys().next().value;if(key===i)break;textures.get(key).dispose();textures.delete(key);}return tx;}
// PNG stores uint16 millimeters as R (high byte), G (low byte); 0 = no measurement.
function depthMap(i){
 if(depths.has(i))return Promise.resolve(depths.get(i));
 if(!depthLoads.has(i))depthLoads.set(i,loadDepth(i).finally(()=>depthLoads.delete(i)));
 return depthLoads.get(i);
}
async function decodeDepth(i){const blob=await(await fetch(new URL(session.frames[i].depth,sessionURL))).blob();const bmp=await createImageBitmap(blob,{colorSpaceConversion:'none',premultiplyAlpha:'none'});const {width:w,height:h}=bmp;const ctx=new OffscreenCanvas(w,h).getContext('2d',{willReadFrequently:true});ctx.drawImage(bmp,0,0);bmp.close();const px=ctx.getImageData(0,0,w,h).data,m=new Float32Array(w*h);for(let k=0;k<w*h;k++)m[k]=(px[4*k]*256+px[4*k+1])/1000;return {data:m,width:w,height:h};}
async function loadDepth(i){if(depths.has(i))return depths.get(i);const {data:m,width:w,height:h}=await decodeDepth(i);const tx=new THREE.DataTexture(m,w,h,THREE.RedFormat,THREE.FloatType);tx.needsUpdate=true;depths.set(i,tx);while(depths.size>8){const key=depths.keys().next().value;if(key===i)break;depths.get(key).dispose();depths.delete(key);}return tx;}
async function setFrame(i,{realtime=false,preparedHands=null,generation=null}={}){
 // An RGB-only recording: its video, no hands or depth (playing, the video runs on its own and is kept near the editor's clock).
 if(rgb){
  if(realtime&&i===index){update();return;}
  const ticket=++requested;
  try{await rgb.show(session.frames[i].t,{playing:realtime&&playing,rate:speed});}catch(e){fail(e);return;}
  if(ticket!==requested)return;
  index=i;currentHandData=null;scene.background=rgb.texture;present(i);return;
 }
 if(realtime){
  if(i===index||preparingFrames.has(i))return;
  const epoch=playbackGeneration;
  // Present RGB + mask atomically. While the worker prepares the next frame,
  // keep animating effects over the last complete frame, never uncovered new RGB.
  const cached=handPerception.get(handKey(i));
  const job=(cached&&cached.status!=='processing'?Promise.resolve(cached):handJobs.request(i))
   .then(result=>{
    if(result&&playing&&epoch===playbackGeneration&&i>index)return setFrame(i,{preparedHands:result,generation:epoch});
   }).catch(fail).finally(()=>{if(preparingFrames.get(i)===job)preparingFrames.delete(i);});
  preparingFrames.set(i,job);
  for(let j=i;j<=Math.min(i+2,session.frames.length-1);j++)void texture(j).catch(()=>{});
  for(let j=i;j<=Math.min(i+2,session.frames.length-1);j++)if(recordingHands.has(j))void recordingHands.read(j,handKey(j));
  return;
 }
 if(generation!=null&&generation!==playbackGeneration)return;
 if(!preparedHands)playbackGeneration++;
 const epoch=playbackGeneration,ticket=++requested;
 const needDepth=session.frames[i].depth;   // the sky and occlusion read the recorded depth
 const [tx,,hands]=await Promise.all([texture(i),needDepth?depthMap(i):null,preparedHands||handJobs.request(i)]);
 if(ticket!==requested||epoch!==playbackGeneration||!hands)return;
 index=i;currentHandData=hands;
 scene.background=tx;present(i);
}
/** Frame i is shown: the camera there, the conversation at its time, the timeline. */
function present(i){
 setPose(camera,session.frames[i],session.intrinsics);agent?.update(session.frames[i].t);
 agent?.report(userState());$('timeline').value=session.frames[i].t;$('timeline').style.setProperty('--p',`${session.frames[i].t/(session.frames.at(-1).t||1)*100}%`);$('time').textContent=session.frames[i].t.toFixed(2)+' s';
 if($('debug-lidar').checked)showLidar().catch(fail);update();
}
async function at(t,options){return setFrame(frameAt(session.frames,t),options);}
const PLAY='<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>',PAUSE='<svg viewBox="0 0 24 24"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"/></svg>';
function playIcon(on){$('play').innerHTML=on?PAUSE:PLAY;$('play').setAttribute('aria-label',on?'Pause':'Play');}
// Playback. A typed or spoken question (Answer while typing) plays as it happened (src/typed-replay.mjs); any other question is passed
// by (its caption shows a moment). How an answer is shown while the recording plays is left to what is built next.
const SPEEDS=[1,.5,.25];let speed=.5,playT=0,lastNow=0,held=new Set(),replayFrom=null;
// A typed question (Answer while typing) is not held: its line plays as it happened (src/typed-replay.mjs), the video moving as it moved
// and its surface growing as it grew, on to its last part and reading time even when the video had stopped (at its end) meanwhile.
// typed = {r, e} while it plays; stillTyped = where a paused one stopped (kept while the video stays on that frame).
let typed=null,stillTyped=null;
const typedOf=q=>typedReplay(q,agent?.responses||[],{read_s:0,duration:session?.frames.at(-1).t??Infinity});   // no reading pause: the video goes on once it is answered
function startTyped(q,e){q=agent?.questions.find(x=>x.id===q.id)||q;const r=typedOf(q);typed={r,q,e:Math.max(r.e0,e)};held.add(q.id);stillTyped=null;}
// A spoken question's own voice (q.audio, kept in the space) plays with its line, in step: at e, its recording is at e − audio.at.
// It is held whole in memory (a Blob): the server answers no byte ranges, and a media element cannot seek in what it cannot fetch by
// range (every seek would fall back to its start).
const voice=new Audio(),voices=new Map(),voiceURL=new Map();   // a recording (by what it is) → the promise of its object URL; → the URL once loaded
// A recording is known by its file and when and how long it is (a file written again, a question's recording replaced, is not the one
// held before).
const voiceKey=a=>`${new URL(a.file,sessionURL).href}#${a.at}:${a.duration}`;
function loadVoice(a){const key=voiceKey(a);
  if(!voices.has(key))voices.set(key,fetch(new URL(a.file,sessionURL),{cache:'no-store'}).then(r=>{if(!r.ok)throw Error(r.statusText);return r.blob();})
    .then(b=>{const u=URL.createObjectURL(b);voiceURL.set(key,u);return u;},e=>{voices.delete(key);throw e;}));
  return voices.get(key);}
const voiceOf=a=>{const key=voiceKey(a);if(!voiceURL.has(key))loadVoice(a).catch(()=>{});return voiceURL.get(key)||null;};
function syncVoice(){
  const a=typed?.q.audio;if(!a){if(!voice.paused)voice.pause();return;}
  const src=voiceOf(a),at=typed.e-a.at;if(!src)return;if(voice.src!==src){voice.src=src;}
  if(at<0||voice.duration&&at>=voice.duration){if(!voice.paused)voice.pause();return;}
  if(voice.paused){voice.currentTime=at;voice.play().catch(()=>{});}else if(Math.abs(voice.currentTime-at)>.1)voice.currentTime=at;   // kept within 0.1 s
}
// paused or scrubbed: inside a typed question's line, its surface at that moment; elsewhere none
function showTypedAt(t){
  if(stillTyped&&Math.abs(stillTyped.t-t)<1e-3){agent?.setTyping({id:stillTyped.id,e:stillTyped.e});return;}stillTyped=null;
  const q=(agent?.questions||[]).filter(isTyped).map(typedOf).find(r=>r.t0<=t+1e-6&&t<r.t1-1e-6);
  agent?.setTyping(q?{id:q.id,e:q.eAt(t)}:null);
}
function pause(){hold=null;if(typed){stillTyped={id:typed.r.id,e:typed.e,t:playT};typed=null;}voice.pause();rgb?.pause();playing=false;playbackGeneration++;preparingFrames.clear();playIcon(false);showSpeed();}
$('play').onclick=async()=>{if(playing){pause();return;}playing=true;playT=Number($('timeline').value);if(playT>=session.frames.at(-1).t){playT=0;try{await at(0);}catch(e){pause();fail(e);return;}if(!playing)return;}
  // Questions at or before the start are not held again, except the one a replay starts from.
  // (The slider rounds to 1 ms, so a replay starts exactly at its question's time.)
  const from=replayFrom&&agent?.questions.find(q=>q.id===replayFrom);if(from)playT=isTyped(from)?typedOf(from).t0:from.t;
  // typed questions whose line starts here are played, not passed
  held=new Set((agent?.questions||[]).filter(q=>q.t<=playT+.002&&q.id!==replayFrom&&!(isTyped(q)&&typedOf(q).t0>=playT-.002)).map(q=>q.id));replayFrom=null;
  // a typed question replayed from its line's head, or picked up where it was paused or scrubbed to
  const inLine=agent?.typing&&agent.questions.find(q=>q.id===agent.typing.id);
  if(from&&isTyped(from))startTyped(from,typedOf(from).e0);else if(inLine&&isTyped(inLine))startTyped(inLine,agent.typing.e);
  lastNow=performance.now();playIcon(true);tick();};
const formatSpeed=v=>`${+v.toFixed(2)}×`;
function showSpeed(){$('speed').textContent=formatSpeed(speed);}
$('speed').onclick=()=>{speed=SPEEDS[(SPEEDS.indexOf(speed)+1)%SPEEDS.length];showSpeed();};showSpeed();
// An answered question with a composition holds the video at its moment and plays out as it was lived: its words come as said (SAY_WPS),
// then the system takes the time its answer took when it was made (the version shown: its composer's time for the text, its whole time,
// grounding included, for its interface), the text is written as it streams (WRITE_WPS), and the answer then stays HOLD_S (real time)
// before the video goes on. Until its interface comes, the view is what it was before the question.
const HOLD_S=5,SAY_WPS=2.8,WRITE_WPS=22;
function livePlan(q){
  const e=Object.entries(agent?.timeline||{}).find(([,x])=>!x.command&&Math.abs(x.t-q.t)<1e-3),id=e?Number(e[0]):q.id;
  const v=agent?.questions.find(x=>x.id===id)||q,words=String(v.text||q.text||'').split(/\s+/).filter(Boolean);
  const said=Math.max(.6,words.length/SAY_WPS),steps=(Array.isArray(v.trace)?v.trace:[]).filter(s=>s?.tool==='composer');
  const total=Number(v.latency)||(v.finished&&v.started?v.finished-v.started:2),text=steps.length>1?Math.min(total,steps.at(-1).at/1000):total;
  const n=String(agent?.responses.find(x=>x.question_id===id)?.composition?.reply?.text||'').split(/\s+/).filter(Boolean).length;
  return {id,words,said,written:said+text,ui:said+total,end:Math.max(said+total,said+text+n/WRITE_WPS)+HOLD_S};
}
/** The held question at this moment of its hold, for the realizer (src/apparatus/rgb-2d/display.mjs render live). */
function liveAt(h){if(!h?.plan)return null;const s=(performance.now()-h.start)/1000,p=h.plan;
  return {id:p.id,q:p.words.slice(0,Math.min(p.words.length,Math.ceil(s*SAY_WPS))).join(' '),thinking:s>=p.said&&s<p.written,words:s<p.written?0:Math.ceil((s-p.written)*WRITE_WPS),ui:s>=p.ui};}
const composedAt=q=>!isTyped(q)&&Object.values(agent?.timeline||{}).some(e=>!e.command&&Math.abs(e.t-q.t)<1e-3);
async function tick(){if(!playing)return;const now=performance.now();
  if(hold){if(now<hold.until){lastNow=now;update();requestAnimationFrame(tick);return;}hold=null;lastNow=now;update();}
  if(typed){typed.e+=(now-lastNow)/1000;lastNow=now;const {r}=typed;
    if(typed.e>=r.e1){agent?.setTyping(null);typed=null;playT=Math.max(playT,r.t1);requestAnimationFrame(tick);return;}
    syncVoice();
    agent?.setTyping({id:r.id,e:typed.e});playT=r.tAt(typed.e);const epoch=playbackGeneration;
    await at(Math.min(playT,session.frames.at(-1).t),{realtime:true});if(!playing||epoch!==playbackGeneration)return;update();requestAnimationFrame(tick);return;}
  const next=playT+(now-lastNow)/1000*speed;lastNow=now;
  // Reaching a typed question's line plays it as it happened (no hold).
  const line=(agent?.questions||[]).filter(q=>isTyped(q)&&!held.has(q.id)&&q.id!==again?.id).map(q=>[q,typedOf(q)]).filter(([,r])=>r.t0>=playT-1e-6&&r.t0<=next).sort((a,b)=>a[1].t0-b[1].t0)[0];
  if(line){playT=line[1].t0;startTyped(line[0],line[1].e0);requestAnimationFrame(tick);return;}
  const stop=rgb&&(agent?.questions||[]).filter(q=>!held.has(q.id)&&q.t>=playT-1e-6&&q.t<=next&&composedAt(q)).sort((a,b)=>a.t-b.t)[0];
  // held before the frame is sought: no frame is drawn at the question's moment without its hold (its answer would flash first)
  if(stop){held.add(stop.id);playT=stop.t;rgb.pause();const epoch=playbackGeneration,plan=livePlan(stop);hold={id:stop.id,start:performance.now(),plan,until:Infinity};
    await at(stop.t);if(!playing||epoch!==playbackGeneration)return;hold.start=performance.now();hold.until=hold.start+plan.end*1000;update();requestAnimationFrame(tick);return;}
  playT=next;await at(Math.min(playT,session.frames.at(-1).t),{realtime:true});if(playT>=session.duration){await at(session.frames.at(-1).t);if(playing&&playT>=session.duration)pause();return;}requestAnimationFrame(tick);}
for(const key of ['trajectory','frustum','video','roomColors','spaceScan','recordingMesh'])$('debug-'+key).onchange=()=>twin.setDebug({[key]:$('debug-'+key).checked});
$('debug-lidar').onchange=()=>{twin.setDebug({lidar:$('debug-lidar').checked});showLidar().catch(fail);};
// This frame's LiDAR depth as points in space coordinates (every 2nd pixel).
async function showLidar(){
  if(!$('debug-lidar').checked||!session.frames[index].depth){twin.setLidar(null);return;}
  const i=index,k=session.intrinsics,{data,width:w,height:h}=(await depthMap(i)).image,cam=frameCamera(i),pts=[],v=new THREE.Vector3();if(i!==index)return;
  for(let y=0;y<h;y+=2)for(let x=0;x<w;x+=2){const d=data[y*w+x];if(!(d>0))continue;const u=(x+.5)/w*k.width,vv=(y+.5)/h*k.height;v.set((u-k.cx)/k.fx*d,-(vv-k.cy)/k.fy*d,-d).applyMatrix4(cam.matrixWorld);pts.push(v.x,v.y,v.z);}
  twin.setLidar(new Float32Array(pts));
}
function showCut(range){showFloor();for(const b of document.querySelectorAll('[data-mode]'))b.setAttribute('aria-pressed',b.dataset.mode===twin.mode);$('cut-controls').hidden=!range;$('cut-flip-label').hidden=twin.mode==='plan';if(!range)return;Object.assign($('cut'),{min:range.min,max:range.max,value:range.value});$('cut-label').textContent=range.label;$('cut-value').textContent=range.value.toFixed(2);}
for(const b of document.querySelectorAll('[data-mode]'))b.onclick=()=>showCut(twin.setView({mode:b.dataset.mode}));
// Close open option menus on any click outside them.
document.addEventListener('click',e=>{for(const d of document.querySelectorAll('details.menu[open]'))if(!d.contains(e.target))d.open=false;});
$('cut').oninput=()=>showCut(twin.setView({cut:Number($('cut').value)}));
$('cut-flip').onchange=()=>showCut(twin.setView({flip:$('cut-flip').checked}));
$('cut-objects').onchange=()=>showCut(twin.setView({cutObjects:$('cut-objects').checked}));
$('reset-view').onclick=()=>twin.resetView();
function saveFloor(){const f=twin.floorSettings();try{localStorage.setItem('spatial-take:floors:'+spaceURL.pathname,JSON.stringify({level:f.level,split:f.split,automatic:f.automatic}));}catch{}}
function showFloor(){const f=twin.floorSettings();$('floor-view').value=String(f.visibleLevel);$('floor-view').title=twin.mode==='follow'?'Camera follow shows all floors. Choose 1F or 2F to inspect it in Orbit.':'Show only the selected floor';$('floor-split-wrap').hidden=!f.visibleLevel;$('floor-split').value=f.split.toFixed(2);$('floor-split').min=(f.min+.01).toFixed(2);$('floor-split').max=(f.max-.01).toFixed(2);}
$('floor-view').onchange=()=>{showCut(twin.setFloor({level:Number($('floor-view').value),inspect:true}));saveFloor();};
$('floor-split').onchange=()=>{const split=Number($('floor-split').value);if(Number.isFinite(split)){showCut(twin.setFloor({split}));saveFloor();}};
// Full window of the recorded camera (not the computer's full screen): its column alone over the page, centred; the video as tall as fits
// above its timeline and ask box; the digital twin, the side panel and the log are not shown (Esc leaves).
const cameraCol=$('camera-col');
// The User's view's size (its grip, under it): a scale of the largest it can be (the column's width; in the full window, the window),
// kept centred. Remembered.
let stageScale=(()=>{try{const v=+localStorage.getItem('gsui:stage-scale');return v>=.3&&v<=1?v:1;}catch{return 1;}})();
function applyStageScale(){const st=$('stage');
  if(document.body.classList.contains('camera-full'))fitCameraFull();
  else{st.style.width=stageScale<1?`${stageScale*100}%`:'';st.style.margin=stageScale<1?'0 auto':'';dispatchEvent(new Event('resize'));}}
{const grip=$('stage-grip');let drag=null;
  const fullH=()=>document.body.classList.contains('camera-full')?parseFloat(cameraCol.style.getPropertyValue('--camera-h'))||1:(()=>{const st=$('stage'),cs=getComputedStyle(cameraCol);return (cameraCol.clientWidth-parseFloat(cs.paddingLeft)-parseFloat(cs.paddingRight))/((st.width/st.height)||16/9);})();
  const set=s=>{stageScale=Math.max(.3,Math.min(1,s));try{localStorage.setItem('gsui:stage-scale',String(stageScale));}catch{}applyStageScale();};
  grip.addEventListener('pointerdown',e=>{if(e.button)return;grip.setPointerCapture(e.pointerId);drag={y:e.clientY,h:$('stage').getBoundingClientRect().height,max:fullH()};grip.classList.add('dragging');e.preventDefault();});
  grip.addEventListener('pointermove',e=>{if(drag)set((drag.h+e.clientY-drag.y)/drag.max);});
  const end=()=>{drag=null;grip.classList.remove('dragging');};grip.addEventListener('pointerup',end);grip.addEventListener('pointercancel',end);
  grip.addEventListener('dblclick',()=>set(1));
  grip.addEventListener('keydown',e=>{const d=e.key==='ArrowUp'?-.05:e.key==='ArrowDown'?.05:0;if(d){e.preventDefault();set(stageScale+d);}});
  requestAnimationFrame(applyStageScale);}
function fitCameraFull(){const full=document.body.classList.contains('camera-full'),stage=$('stage');
  if(!full){cameraCol.style.removeProperty('--camera-w');cameraCol.style.removeProperty('--camera-h');return;}
  const cs=getComputedStyle(cameraCol),padY=parseFloat(cs.paddingTop)+parseFloat(cs.paddingBottom),padX=parseFloat(cs.paddingLeft)+parseFloat(cs.paddingRight);
  // what stands above and below the video in the column (overlays laid over it, positioned absolutely, take no room)
  let others=0;for(const el of cameraCol.children){const m=getComputedStyle(el);if(el===stage||el.offsetParent===null||m.position==='absolute'||m.position==='fixed')continue;others+=el.getBoundingClientRect().height+parseFloat(m.marginTop)+parseFloat(m.marginBottom);}
  const aspect=stage.width/stage.height||16/9;let h=Math.max(120,innerHeight-padY-others-8*3),w=h*aspect;
  if(w>innerWidth-padX){w=innerWidth-padX;h=w/aspect;}
  cameraCol.style.setProperty('--camera-w',w+'px');cameraCol.style.setProperty('--camera-h',h+'px');
  cameraCol.style.setProperty('--stage-w',w*stageScale+'px');cameraCol.style.setProperty('--stage-h',h*stageScale+'px');update();}
function setCameraFull(on){document.body.classList.toggle('camera-full',on);
  // the main page that frames the editor (its Demo) hides its own bottom switch meanwhile
  if(parent!==window)parent.postMessage({type:'camera-full',on},'*');$('camera-full').setAttribute('aria-pressed',String(on));fitCameraFull();requestAnimationFrame(()=>{fitCameraFull();dispatchEvent(new Event('resize'));});}
$('camera-full').onclick=()=>setCameraFull(!document.body.classList.contains('camera-full'));
if(parent!==window)parent.postMessage({type:'camera-full',on:false},'*');   // loaded (again): not full, so the main page's switch shows
addEventListener('keydown',e=>{if(e.key==='Escape'&&document.body.classList.contains('camera-full')&&!e.target.closest?.('input,textarea'))setCameraFull(false);});
addEventListener('resize',()=>{if(document.body.classList.contains('camera-full'))fitCameraFull();});
$('timeline').oninput=()=>{pause();replayFrom=null;at(Number($('timeline').value)).catch(fail);};
// Components: what is placed in this recording besides the scan. Persistent objects (digital twins of the scene's furniture, scope
// 'scene', in every recording) are listed in the Layout outline under their zone and moved there in Layout Edit mode. Obj library objects
// (category opportunistic) and widgets are in the Objects section. The selected one gets the handles in the 3D view: move and turn (6DoF),
// and scale, except persistent objects (their geometry is the real object's). Saved by scope: the scene's own components
// (spaces/<scene>/composition.json) and this recording's (scenarios/<take>/composition.json).
let fine=null;   // fine-tuning the open recording's alignment (see startFineTune)
let selected=null,compositionRevision=0,sceneRevision=0,compositionTimer=null;
const groupOf=inst=>components.categoryOf(inst.spec);
function select(id){selected=components.get(id)?id:null;anchor=components.get(selected)?.root||noSelection;if(selected)$('zone-info').value='';queueMicrotask(()=>showInfo());
  if(selected&&layout.selected)layout.select(null);if(selected&&groupOf(components.get(selected))==='persistent'&&outlineView?.selected!=='comp:'+selected)outlineView?.setSelected('comp:'+selected);showComponents();update();}
// The handles only on a selected component that is showing (its eye on, inside its time span, its kind shown in the 3D view).
// A layout box being edited with the gizmo (Box handles: Move · rotate): moved on three axes and turned about the vertical only.
function syncGizmo(){const inst=components.get(selected),box=!fine&&layout.enabled&&layout.handleMode==='gizmo'&&layout.selected?.object?.visible?layout.selected:null;
  const want=fine?fine.object:box?box.object:inst&&anchor.visible&&twin.gizmo.enabled&&visibleInTwin(inst)?anchor:null;
  const modes=fine||box||inst&&groupOf(inst)==='persistent'?['translate','rotate']:['translate','rotate','scale'];
  const axes=box||fine?.headset?['Y']:['X','Y','Z'];if(String(twin.gizmo.rotateAxes)!==String(axes)&&!twin.gizmo.dragging)twin.gizmo.setRotateAxes(axes);
  if(String([...twin.gizmo.modes])!==String(modes)&&!twin.gizmo.dragging)twin.gizmo.setModes(modes);
  if(twin.gizmo.object!==want)twin.attach(want);}
// Undo history of component transforms (⌘Z): the transform before each change; a handle drag is one step (its state at the press).
const compHistory=[];let lastEditKey=null,dragBefore=null;
function remember(id,key=null){if(key&&key===lastEditKey)return;lastEditKey=key;const s=components.get(id)?.spec;if(!s)return;
  compHistory.push({id,before:components.transform(s)});if(compHistory.length>200)compHistory.shift();}
function withdraw(){const h=compHistory.pop();lastEditKey=null;if(!h||!components.get(h.id))return;
  select(h.id);components.set(h.id,h.before);showComponents();update();saveComposition();}
// Alt-drag on a handle: a copy stays where the component was and the drag carries on with it (library objects are placed once: no copy).
// An object of the scene's library is placed once per recording, so its copy is a new library object ("… copy", same shape) placed there.
twin.gizmo.addEventListener('duplicate',()=>{const inst=!fine&&components.get(selected);if(!inst||groupOf(inst)==='persistent')return;
  const spec=JSON.parse(JSON.stringify(inst.spec)),m=libraryObject(inst);delete spec.id;spec.name=(spec.name||spec.component)+' copy';
  (async()=>{if(m){const r=await api('/api/objects/duplicate',{space:here[0],id:m.id,name:spec.name,origin:here[1],pose:{position:spec.position,rotation:spec.rotation}});
      await components.loadLibrary(here[0]);spec.component=r.id;spec.initial=components.transform(spec);}
    await components.add(spec);showComponents();update();saveComposition();})().catch(fail);});
for(const g of [twin.gizmo]){g.addEventListener('mouseDown',()=>{if(layout.selected&&g.object===layout.selected.object)layout.beginGizmo();dragBefore=selected&&components.transform(components.get(selected).spec);});
  g.addEventListener('mouseUp',()=>{if(layout.selected&&g.object===layout.selected.object)layout.endGizmo();});
  g.addEventListener('mouseUp',()=>{const s=selected&&components.get(selected)?.spec;if(dragBefore&&s&&JSON.stringify(dragBefore)!==JSON.stringify(components.transform(s))){compHistory.push({id:selected,before:dragBefore});lastEditKey=null;}dragBefore=null;});}
/** Change the selected component (transform, visibility, name) and save; transform changes go into the undo history unless they come
 *  from a handle drag (recorded as one step at the press). */
function setSelected(fields,{history=true,key=null}={}){if(!selected)return;
  if(history&&['position','rotation','yaw','scale'].some(k=>k in fields))remember(selected,key);
  components.set(selected,fields);showComponents();update();saveComposition();}
async function addComponent(spec){
  // New ones stand where the middle of the video meets a surface (else 2 m ahead of the camera).
  let position=spec.position;
  if(!position){const hit=session&&await surfaceAt(.5,.6).catch(()=>null);const p=hit?.point||new THREE.Vector3(0,0,-2).applyQuaternion(camera.quaternion).add(camera.position);position=p.toArray().map(v=>+v.toFixed(3));}
  const inst=await components.add({...spec,position});
  select(inst.spec.id);saveComposition();return inst;}
async function setComposition(specs,sel){components.clear();for(const s of specs)await components.add(s);select(sel&&components.get(sel)?sel:null);}   // nothing selected unless asked: no handles until the user picks a component
let compositionSave=Promise.resolve();
function saveComposition(immediate=false){
  if(!here[0])return Promise.resolve();clearTimeout(compositionTimer);
  const persist=()=>{
    const pending=compositionSave.catch(()=>{}).then(async()=>{
      const r=await api('/api/composition',{session:sessionURL.pathname,revision:compositionRevision,components:components.specs('recording')});compositionRevision=r.revision;
      for(const [id,src] of Object.entries(r.srcs||{}))if(components.get(id))components.get(id).spec.src=src;
      keepObjectBaselines();
      if(components.specs('scene').length||sceneRevision)sceneRevision=(await api('/api/composition',{space:here[0],scope:'scene',revision:sceneRevision,components:components.specs('scene')})).revision;
      $('take-status').textContent='';
    });
    compositionSave=pending;return pending;
  };
  if(immediate)return persist();
  compositionTimer=setTimeout(()=>persist().catch(e=>{$('take-status').textContent=e.message;}),400);
}
const fmt=v=>String(+(+v).toFixed(3));
const EYES='<svg class="on" viewBox="0 0 24 24"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg><svg class="off" viewBox="0 0 24 24"><path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.2M6.6 6.6C3.8 8.4 2 12 2 12s3.5 7 10 7a9.7 9.7 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';
function eye(on){return `<label class="eye" aria-label="${on?'Hide':'Show'}"><input type="checkbox" ${on?'checked':''}>${EYES}</label>`;}
// Lists that show components: the Objects section and (persistent objects) the Layout outline.
function showComponents(){showObjects();showOutline();}
addEventListener('keydown',e=>{if(e.key==='Escape'&&selected&&groupOf(components.get(selected))!=='widget'){e.preventDefault();select(null);return;}if(e.target.matches?.('input,select,textarea,[contenteditable=true]'))return;if(fine&&(e.metaKey||e.ctrlKey)){const key=e.key.toLowerCase();if(key==='z'||key==='y'){e.preventDefault();if(!twin.gizmo.dragging)$(key==='y'||e.shiftKey?'fine-redo':'fine-withdraw').click();return;}}if(layout?.enabled)return;if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='z'&&!e.shiftKey&&compHistory.length){e.preventDefault();withdraw();}});
// The recorded camera of any frame (the live camera for the frame on screen).
function frameCamera(i){const snapshot=new THREE.PerspectiveCamera();setPose(snapshot,session.frames[i],session.intrinsics);return snapshot;}
// Surface under (px,py) in frame i (default: the frame on screen), world space, normal facing the camera, with where it came from.
// This recording's LiDAR depth is what the room looked like at that moment; the scan (or recording mesh) is complete but may be stale.
// Both hit within SAME_SURFACE metres along the ray: the depth's point with the mesh's (smoother) normal. They disagree: something
// moved or was added since the scan, so the depth wins. No depth (holes, beyond LiDAR range): the mesh. Neither: the object's plane.
const SAME_SURFACE=.06;
async function surfaceAt(px,py,i=index){
  const k=session.intrinsics,u=px*k.width,v=py*k.height,camera=frameCamera(i),eye=new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
  let depthHit=null;
  if(session.frames[i].depth){
    const {data,width:w,height:h}=(await depthMap(i)).image;
    const cam=(x,y)=>{if(x<0||y<0||x>=w||y>=h)return null;const d=data[y*w+x];if(!(d>0))return null;const uu=(x+.5)/w*k.width,vv=(y+.5)/h*k.height;return new THREE.Vector3((uu-k.cx)/k.fx*d,-(vv-k.cy)/k.fy*d,-d);};
    const x=Math.min(w-1,Math.floor(px*w)),y=Math.min(h-1,Math.floor(py*h)),c=cam(x,y);
    if(c){
      // Normal from neighbouring depth samples (3 px apart, one-sided at holes and borders).
      const diff=(a,b)=>a&&b?a.clone().sub(b):null,s=3;
      const tx=diff(cam(x+s,y),cam(x-s,y))||diff(cam(x+s,y),c)||diff(c,cam(x-s,y)),ty=diff(cam(x,y+s),cam(x,y-s))||diff(cam(x,y+s),c)||diff(c,cam(x,y-s));
      let normal=null;if(tx&&ty){normal=tx.cross(ty).normalize();if(normal.dot(c)>0)normal.negate();normal.transformDirection(camera.matrixWorld);}
      const d=-c.z,point=new THREE.Vector3((u-k.cx)/k.fx*d,-(v-k.cy)/k.fy*d,-d).applyMatrix4(camera.matrixWorld);depthHit={point,normal,dist:point.distanceTo(eye)};
    }
  }
  const ray=new THREE.Raycaster();ray.firstHitOnly=true;ray.setFromCamera(new THREE.Vector2(px*2-1,1-py*2),camera);
  const m=room&&ray.intersectObject(room,true)[0];let meshHit=null;
  if(m){const normal=m.face.normal.clone().transformDirection(m.object.matrixWorld);if(normal.dot(ray.ray.direction)>0)normal.negate();meshHit={point:m.point,normal,dist:m.distance};}
  if(depthHit&&meshHit)return Math.abs(depthHit.dist-meshHit.dist)<SAME_SURFACE?{point:depthHit.point,normal:meshHit.normal,source:'depth+mesh'}:{point:depthHit.point,normal:depthHit.normal,source:'depth (changed since scan)'};
  if(depthHit)return {point:depthHit.point,normal:depthHit.normal,source:'depth'};
  if(meshHit)return {point:meshHit.point,normal:meshHit.normal,source:'mesh'};
  const point=new THREE.Vector3();return ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0,1,0),-anchor.position.y),point)&&{point,normal:new THREE.Vector3(0,1,0),source:'plane'};
}
// Use a pose snapshot: asynchronous depth loads must not observe a later camera frame.
// Text tolerates 8 cm of scan registration/depth noise and ignores hand pixels; other consumers keep the strict 25 mm test.
// Hovering a response shows its question; clicking it goes back to the frame where it was asked. Works in the video and the 3D view.
function ndcOf(e){const r=e.target.getBoundingClientRect();return new THREE.Vector2((e.clientX-r.left)/r.width*2-1,1-(e.clientY-r.top)/r.height*2);}
// Replay audio, "Rerun" (a spoken question's line, picked on the timeline): its recording is heard again by speech recognition, from
// where it began, as if spoken again there, with Answer while typing on; once it has played, what was recognized is asked, and once
// the new question is answered it joins the question's replay history as its newest version (replacing: new id → old id;
// /api/agent/questions/replay; not replayed meanwhile: `again`). If nothing is recognized or the new one fails, nothing changes.
let again=null;const replacing=new Map();
async function rerun(q){
  pause();stillTyped=null;$('tooltip').hidden=true;await at(typedOf(q).t0);
  again={id:q.id,wasLive:liveMode,mark:{t:session.frames[index].t,at:Date.now()}};liveMode=true;showLive();spoken={text:'',at:0,definite:0};$('ask-input').value='';showMic(true);
  // the video moves as it moved when asked: from Space down, the recording's pre-roll (video.at − at of the question's own recording,
  // input_audio: a version shown may be a Replay audio of it) after its first sound
  const input=q.input_audio||q.audio,preRoll=Math.max(0,(input.video?.at??input.at)-input.at),go=()=>{if(!again||again.id!==q.id)return;again.mark.at=Date.now();if(!playing)$('play').click();};
  const done=async()=>{if(!again)return;const was=again;again=null;was.mark.end={t:session.frames[index].t,at:Date.now(),rate:playing?speed:0};showMic(false);
    const text=(await speech.stop()).trim(),recording=speech.recording;liveMode=was.wasLive;showLive();$('ask-input').value='';
    if(!text){dropDraft();return;}
    // the new answer's recording is the question's own (not kept again): what was played, when, and how it was heard
    const nq=await askSpoken(text,recording,was.mark,was.id);if(nq)replacing.set(nq.id,{of:was.id,how:'replay-audio'});};   // the old one goes once the new one is answered
  try{await speech.start({from:new URL(input.file,sessionURL).href,onEnded:done,onPlay:()=>setTimeout(go,preRoll*1000)});}
  catch(e){const was=again;again=null;showMic(false);if(was){liveMode=was.wasLive;showLive();}$('ask-status').textContent='Speech: '+e.message;}
}
// The keyboard button (left of play) opens the typing row (the ask box and Answer while typing); closed, only the words said show.
function showTyping(on){document.body.classList.toggle('typing-open',on);$('ask-open').setAttribute('aria-pressed',String(on));keep('typing-open',on?'on':'off');if(on)setTimeout(()=>$('ask-input').focus(),0);dispatchEvent(new Event('resize'));}
$('ask-open').onclick=()=>showTyping(!document.body.classList.contains('typing-open'));document.body.classList.toggle('typing-open',pref('typing-open','off')==='on');$('ask-open').setAttribute('aria-pressed',String(document.body.classList.contains('typing-open')));
$('show-caption').checked=pref('show-caption','on')==='on';$('show-caption').onchange=()=>{keep('show-caption',$('show-caption').checked?'on':'off');agent?.setCaption($('show-caption').checked);update();};
// Replay text (a typed or spoken question's line, picked on the timeline): its words as they came (its revisions, typed or recognized)
// entered again on their own clock to the agent as it is now, each at its moment of the recording, then asked as it was; once
// answered, a new version in the question's replay history (replay-text; as demos/live-replay.mjs --from). Failing, nothing changes.
async function replayText(q){
  const revs=(q.revisions||[]).filter(r=>!r.final);if(!revs.length)return;
  pause();$('tooltip').hidden=true;$('ask-status').textContent='Replaying the text…';
  const at=t=>Math.max(0,session.frames.findIndex(f=>f.t>=t-.001));let id=null;
  try{const t0=performance.now();for(const r of revs){const wait=r.at*1000-(performance.now()-t0);if(wait>0)await new Promise(ok=>setTimeout(ok,wait));
      id=(await agent.draft(id,at(r.t),r.t,r.text,!!r.pause)).id;}
    await agent.askDraft(id,q.text);replacing.set(id,{of:q.root??q.id,how:'replay-text'});$('ask-status').textContent='';}
  catch(e){if(id!=null)agent.cancelDraft(id).catch(()=>{});fail(e);}
}
function replayQuestion(q){q=agent?.questions.find(x=>x.id===q.id)||q;   // as it is now (the marker may hold it from before its recording came)
  pause();stillTyped=null;$('tooltip').hidden=true;replayFrom=q.id;   // known before its frame is drawn: its answer is not shown before it is lived
  Promise.all([isTyped(q)?at(typedOf(q).t0):setFrame(q.frame),q.audio&&loadVoice(q.audio).catch(()=>{})]).then(()=>{replayFrom=q.id;$('play').click();}).catch(fail);}   // its voice loaded first   // a typed one from its line's head
let twinDown=null;$('twin').addEventListener('pointerdown',e=>twinDown=[e.clientX,e.clientY]);
$('twin').addEventListener('click',e=>{if(!twinDown||Math.hypot(e.clientX-twinDown[0],e.clientY-twinDown[1])>4)return;
  if(fine)return;pickComponent(e,twin.camera);});
// A click on a component selects it, and an interactive component gets the click.
// Objects and widgets are selected only while editing objects; persistent objects only in Layout Edit mode (src/layout-editor.mjs
// pickOther). An interactive widget gets its click either way.
function pickComponent(e,cam){const ray=new THREE.Raycaster();ray.setFromCamera(ndcOf(e),cam);const hit=components.pick(ray,i=>(cam===camera?visibleInVideo:visibleInTwin)(i)&&groupOf(i)!=='persistent');if(!hit)return false;
  if(objectsEditing)select(hit.instance.spec.id);hit.instance.runtime.onPointer?.({type:'click',point:hit.point,object:hit.object});update();return true;}
$('stage').onclick=e=>{if(fine)return;pause();pickComponent(e,camera);};
// Space: play/pause. Left/Right: one frame. Shift+Left/Right: one second. Ignored while typing in a field.
document.addEventListener('keydown',e=>{
  if(!session||e.metaKey||e.ctrlKey||e.altKey||e.target.matches('input[type=number],input[type=text],select,textarea'))return;
  if(e.code==='Space'){e.preventDefault();if(e.repeat||spaceHold)return;document.activeElement?.blur();spaceHold={wasLive:liveMode,speaking:false,timer:setTimeout(holdingSpace,HOLD_MS)};listenWithSpace(spaceHold);}
  else if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();pause();const dir=e.key==='ArrowLeft'?-1:1;(e.shiftKey?at(Math.max(0,session.frames[index].t+dir)):setFrame(Math.max(0,Math.min(session.frames.length-1,index+dir)))).catch(fail);}
});
function setRoom(next,name,encoded){if(room)scene.remove(room);room=next;room?.traverse(o=>{if(o.isMesh&&!o.geometry.boundsTree)o.geometry.computeBoundsTree();});roomName=name;roomData=encoded;scene.add(room);rebuildCatchers();occlusion();}
// A .glb file: as the room mesh, or as a new component (scripts and tests; components are not added from the panel).
async function glb(file,isRoom,category='widget'){pause();const encoded=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(file);});
  if(isRoom){setRoom((await loader.parseAsync(await file.arrayBuffer(),'')).scene,file.name,encoded);update();return;}
  await addComponent({component:'file',name:file.name,src:encoded,category});}
// Objects section: the scene's object library (opportunistic objects, digital twins of its small things: spaces/<scene>/components/<id>/,
// a box or a .glb; scripts/composition.py) with a tick for each one placed in this recording, then any recording-only .glb files and the
// widgets. A placed object is moved, turned and scaled with the handles, in this recording only. The library keeps a baseline (pose and
// shape): as saved in the recording the object was made in; another recording starts from it when the object is ticked there.
// New ones are added like layout boxes: where the middle of the 3D view meets the scan (src/layout-editor.mjs dropCenter).
const sceneObjects=()=>[...components.library.values()].filter(m=>m.category==='opportunistic');
const libraryObject=inst=>{const m=inst&&components.library.get(inst.spec.component);return m?.category==='opportunistic'?m:null;};
const placedObject=id=>components.instances.find(i=>i.spec.component===id);
function dropPose(size){const ray=new THREE.Raycaster();ray.setFromCamera(new THREE.Vector2(0,0),twin.camera);
  return {position:dropCenter(ray,pickRoom(ray),size).toArray().map(v=>+v.toFixed(3)),rotation:[0,0,0]};}
async function placeObject(id){const m=components.library.get(id);
  const pose=m.pose&&m.origin!==here[1]?structuredClone(m.pose):dropPose(m.kind==='box'?m.defaultScale:[0,0,0]);
  await addComponent({component:id,category:'opportunistic',...pose,scale:structuredClone(m.defaultScale)});openObjects(true);}
async function newObject(kind,file){const fallback=kind==='box'?'Box':file.name.replace(/\.glb$/i,'');const name=$('object-name').value.trim()||fallback;
  const src=file&&await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=reject;r.readAsDataURL(file);});
  const size=[.2,.2,.2],pose=dropPose(kind==='box'?size:[0,0,0]);
  const r=await api('/api/objects',{space:here[0],name,kind,origin:here[1],pose,...(kind==='box'?{size}:{src})});
  await components.loadLibrary(here[0]);editObjects(true);await placeObject(r.id);}
// A box object replaced by a .glb model in its place: its bounding box centre where the box's centre was, scaled to fit in the box (here
// and, on the server, in every recording and the baseline: scripts/composition.py replace_object).
async function replaceWithModel(m,file){
  const {size,center:pivot,src}=await readModel(file,loader);
  await saveComposition(true);const r=await api('/api/objects/replace',{space:here[0],id:m.id,src,size,pivot});await components.loadLibrary(here[0]);
  const fit=sc=>Array.isArray(sc)?+fitScale(sc,size).toFixed(4):sc;
  await respawn(m.id,spec=>{spec.scale=fit(spec.scale);if(spec.initial)spec.initial.scale=fit(spec.initial.scale);});
  if(r.revisions?.[here[1]])compositionRevision=r.revisions[here[1]];}
// A model object replaced by a box of its bounds, in its place (here and, on the server, in every recording and the baseline:
// scripts/composition.py model_to_box).
async function replaceWithBox(m){
  const {size,center}=modelBounds((await loader.loadAsync(new URL(m.entry,m.base).href)).scene),pivot=m.pivot||[0,0,0];
  await saveComposition(true);const r=await api('/api/objects/to-box',{space:here[0],id:m.id,size,center});await components.loadLibrary(here[0]);
  const box=t=>{const b=boxFromModel(t,{size,center,pivot});t.position=b.position;t.scale=b.scale;};
  await respawn(m.id,spec=>{box(spec);if(spec.initial?.position)box(spec.initial);});
  if(r.revisions?.[here[1]])compositionRevision=r.revisions[here[1]];}
// The placements of a library object rebuilt from the reloaded library, each spec changed first; the selection is kept.
async function respawn(id,change){const was=selected;
  for(const inst of components.instances.filter(i=>i.spec.component===id)){const spec=structuredClone(inst.spec);components.remove(spec.id);change(spec);await components.add(spec);}
  select(components.get(was)?was:null);showComponents();update();}
// The baseline follows the object as saved in the recording it was made in (one made before origins were kept: the first recording it is
// saved in).
function keepObjectBaselines(){for(const inst of components.instances){const m=libraryObject(inst);if(!m||(m.origin&&m.origin!==here[1]))continue;
  const pose={position:inst.spec.position,rotation:inst.spec.rotation},shape=inst.spec.scale,adopt=!m.origin;
  if(!adopt&&JSON.stringify(pose)===JSON.stringify(m.pose)&&JSON.stringify(shape)===JSON.stringify(m.defaultScale))continue;
  if(m.kind==='box'&&!Array.isArray(shape))continue;   // a box's shape is its size
  m.pose=structuredClone(pose);m.defaultScale=structuredClone(shape);m.origin=here[1];
  api('/api/objects/update',{space:here[0],id:m.id,pose,shape,...(adopt?{origin:here[1]}:{})}).catch(e=>{$('take-status').textContent=e.message;});}}
async function renameObject(id,name){const m=components.library.get(id);name=name.trim();if(!m||!name||name===m.name)return;
  await api('/api/objects/update',{space:here[0],id,name});m.name=name;
  for(const inst of components.instances)if(inst.spec.component===id)components.set(inst.spec.id,{name});showComponents();saveComposition();}
// Double-click a name to rename it in place (Enter or leaving the field keeps it, Escape cancels).
function editName(span,current,onDone){const input=document.createElement('input');input.className='rename';input.value=current;span.replaceWith(input);input.focus();input.select();
  let done=false;const finish=save=>{if(done)return;done=true;input.replaceWith(span);if(save&&input.value.trim()&&input.value.trim()!==current)Promise.resolve(onDone(input.value.trim())).catch(e=>{$('take-status').textContent=e.message;});};
  input.onkeydown=e=>{e.stopPropagation();if(e.key==='Enter'){e.preventDefault();finish(true);}if(e.key==='Escape')finish(false);};input.onblur=()=>finish(true);input.onclick=e=>e.stopPropagation();}
const TRASH='<svg viewBox="0 0 24 24"><path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/></svg>';
function unplace(inst){components.remove(inst.spec.id);if(selected===inst.spec.id)select(null);showComponents();update();saveComposition();}
// One row: [tick] name kind [eye] [model] [remove]. Only while editing objects (the Edit button): tick, rename, replace, remove, and
// clicking a placed row to select it (handles in the 3D view).
function objectRow({name,kind,inst,tick,onTick,onRename,onRemove,swap=null,onModel,onBox}){const edit=objectsEditing;
  const li=document.createElement('li');li.className='item obj'+(inst?' placed':'');if(inst&&inst.spec.id===selected)li.setAttribute('aria-current','true');
  li.innerHTML=`${tick?`<input type="checkbox" class="here" title="Placed in this recording" ${inst?'checked':''} ${edit?'':'disabled'}>`:''}<span class="name"></span><span class="n">${kind}</span>${inst?eye(inst.spec.visible):''}`
    +`${edit?swapHTML(swap):''}${edit&&onRemove?`<button class="del" aria-label="Remove" title="Remove from the scene's objects">${TRASH}</button>`:''}`;
  li.querySelector('.name').textContent=name;
  li.onclick=e=>{if(e.target.closest('label,button,input'))return;if(inst&&edit)select(inst.spec.id);};
  if(inst)li.ondblclick=e=>{if(!e.target.closest('label,button,input'))frameItem(OBJ+inst.spec.id);};
  if(onRename&&edit)li.querySelector('.name').ondblclick=e=>{e.stopPropagation();if(inst)frameItem(OBJ+inst.spec.id);editName(e.target,name,onRename);};
  wireSwap(li,{onModel,onBox,onError:err=>{$('take-status').textContent=err.message;}});
  li.querySelector('.here')?.addEventListener('change',e=>Promise.resolve(onTick(e.target.checked)).catch(err=>{$('take-status').textContent=err.message;}));
  li.querySelector('.eye input')?.addEventListener('change',e=>{components.set(inst.spec.id,{visible:e.target.checked});showComponents();update();saveComposition();});
  li.querySelector('.del')?.addEventListener('click',()=>Promise.resolve(onRemove()).catch(err=>{$('take-status').textContent=err.message;}));
  return li;}
function showObjects(){
  const selected=$('space').value||here[0],foreign=selected!==here[0];
  $('objects-wrap').querySelector('.outline-tools').hidden=foreign;
  if(foreign){
    const names=spaceData.spaces.find(s=>s.name===selected)?.objects||[];
    $('objects-count').textContent=`${names.length} object${names.length===1?'':'s'} · ${selected}`;
    $('objects-edit').hidden=$('object-add-menu').hidden=true;
    const list=$('object-library');list.replaceChildren();
    for(const name of names){const li=document.createElement('li');li.className='item';li.textContent=name;list.append(li);}
    const hint=document.createElement('li');hint.className='item muted';hint.textContent='Open a recording in this scene to place or edit its objects.';list.append(hint);
    return;
  }
  const list=$('object-library'),all=sceneObjects(),loose=components.instances.filter(i=>groupOf(i)==='opportunistic'&&!libraryObject(i)),widgets=components.instances.filter(i=>groupOf(i)==='widget');
  const n=all.length+loose.length;$('objects-count').textContent=`${n} object${n===1?'':'s'} · ${selected||'scene'}`;$('objects-edit').hidden=$('object-add-menu').hidden=!here[0];
  list.replaceChildren();
  for(const m of all){const inst=placedObject(m.id);
    list.append(objectRow({name:m.name,kind:m.kind==='box'?'box':'glb',inst,tick:true,onTick:on=>on?placeObject(m.id):unplace(inst),onRename:name=>renameObject(m.id,name),
      swap:m.kind==='box'?'box':m.kind==='gltf'?'model':null,onModel:file=>replaceWithModel(m,file),onBox:()=>replaceWithBox(m),
      onRemove:async()=>{if(!confirm(`Remove ${m.name} from this scene?`))return;if(inst){unplace(inst);await saveComposition(true);}
        await api('/api/objects/delete',{space:here[0],id:m.id});await components.loadLibrary(here[0]);showComponents();update();}}));}
  // .glb files imported into this recording alone (before the library): untick to remove.
  for(const inst of loose)list.append(objectRow({name:inst.spec.name,kind:'glb · here only',inst,tick:true,onTick:on=>{if(!on)unplace(inst);},onRename:name=>{select(inst.spec.id);setSelected({name});}}));
  if(widgets.length){const h=document.createElement('li');h.className='item obj-group';h.textContent='Widgets';list.append(h);
    for(const inst of widgets)list.append(objectRow({name:inst.spec.name,kind:components.library.get(inst.spec.component)?.kind==='gltf'||inst.spec.component==='file'?'glb':'three',inst,onRename:name=>{select(inst.spec.id);setSelected({name});}}));}
}
function openObjects(open){$('objects-wrap').hidden=!open;$('objects-count').setAttribute('aria-expanded',open);}
$('objects-count').onclick=()=>openObjects($('objects-wrap').hidden);
// Editing objects (the Edit button) and editing the layout take turns.
let objectsEditing=false;
function editObjects(on){objectsEditing=on;$('objects-edit').setAttribute('aria-pressed',on);if(on){if(layout.enabled)editLayout(false);openObjects(true);}
  const inst=components.get(selected);if(!on&&inst&&groupOf(inst)!=='persistent')select(null);else showComponents();}
$('objects-edit').onclick=()=>editObjects(!objectsEditing);
// Add (a menu): name, type (a box, or a 3D model from a .glb), then Add to scene.
let newType='box';const fileLabel=()=>{const f=$('opportunistic-import').files[0];$('object-file').querySelector('span').textContent=f?f.name:'Choose .glb';};
for(const b of document.querySelectorAll('#object-add-menu [data-type]'))b.onclick=()=>{newType=b.dataset.type;for(const x of document.querySelectorAll('#object-add-menu [data-type]'))x.setAttribute('aria-pressed',x===b);$('object-file').hidden=newType!=='gltf';};
$('opportunistic-import').onchange=fileLabel;
$('object-add-menu').ontoggle=()=>{if($('object-add-menu').open)$('object-name').focus();};
$('object-create').onclick=async()=>{const file=$('opportunistic-import').files[0];if(newType==='gltf'&&!file){$('opportunistic-import').click();return;}
  try{await newObject(newType,file);$('object-name').value='';$('opportunistic-import').value='';fileLabel();$('object-add-menu').open=false;}catch(err){$('take-status').textContent=err.message;}};
function occlusion(){if(!room)return;room.traverse(o=>{if(o.isMesh){
  // Keep a scan's texture for the 3D view before the occluder material replaces it.
  if(!('scanMap' in o.userData)){o.userData.scanMap=o.material.map||null;o.userData.scanColor=o.material.color?.clone()||new THREE.Color(0xffffff);o.userData.scanOpacity=o.material.opacity??1;o.userData.scanTransparent=!!o.material.transparent;o.userData.scanAlphaTest=o.material.alphaTest||0;}o.material=new THREE.MeshBasicMaterial({color:0x888888,wireframe:!$('occlude').checked,colorWrite:!$('occlude').checked&&$('room-wireframe').checked,depthWrite:$('occlude').checked,side:THREE.DoubleSide});o.renderOrder=-1;}});update();}
$('occlude').onchange=occlusion;$('shadows').onchange=update;$('depth-occlude').onchange=()=>setFrame(index).catch(fail);$('room-wireframe').onchange=occlusion;$('video-lidar-mesh').onchange=update;// Save: a self-contained file (imported .glb files embedded as data URLs, wherever they are stored).
$('save').onclick=async()=>{const doc=placement();for(const c of doc.components)if(c.src&&!c.src.startsWith('data:')){const blob=await(await fetch(new URL(c.src,sessionURL))).blob();c.src=await new Promise(r=>{const f=new FileReader();f.onload=()=>r(f.result);f.readAsDataURL(blob);});}
  const u=URL.createObjectURL(new Blob([JSON.stringify(doc,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=u;a.download='placement.json';a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);};
async function loadPlacement(p){
  if(p.roomData){if(!p.roomData.startsWith('data:'))throw Error('Only embedded local GLBs accepted');const b=await(await fetch(p.roomData)).blob();await glb(new File([b],p.room||'room.glb'),true);}
  // Version 1: one object (the calibration cube, or an embedded .glb) with its transform.
  const specs=p.version===2?p.components:[{component:p.modelData?'file':'calibration-cube',name:p.modelData?p.model:undefined,src:p.modelData,position:p.position,yaw:p.yaw,scale:p.scale,visible:p.visible,mount:p.mount}];
  if(specs.some(s=>s.src&&!s.src.startsWith('data:')&&!/^assets\//.test(s.src)))throw Error('Only embedded or scenario GLBs accepted');
  await setComposition(specs,p.selected);$('shadows').checked=p.shadows!==false;$('occlude').checked=!!p.occlude;$('depth-occlude').checked=!!p.depthOcclude&&!$('depth-occlude').disabled;$('room-wireframe').checked=!!p.roomWireframe;$('video-twins').checked=p.videoTwins!==false;occlusion();if(session)await setFrame(index);}
$('load').onchange=async e=>{try{await loadPlacement(JSON.parse(await e.target.files[0].text()));saveComposition();}catch(err){fail(err);}};
// Scene panel (only when served by scripts/server.py), three levels: Scene (a space) → Scan (one of the space's scans, from any
// scanning app; all are already in the space's coordinates, so switching needs no re-alignment) → Recordings (Record3D takes made
// there, the scenarios). "Add recording" picks a take from private/ and runs the whole pipeline on the server (import, its own mesh,
// alignment to the scan).
const here=(sessionURL.pathname.match(/\/spaces\/([^/]+)\/scenarios\/([^/]+)\/session\.json$/)||[]).slice(1);
async function api(path,body){const r=await fetch(path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});const d=await r.json();if(!r.ok)throw Error(d.error||r.statusText);return d;}
const ICON={scenario:'<rect x="3" y="6" width="13" height="12" rx="2"/><path d="M16 10l5-3v10l-5-3"/>',add:'<path d="M12 5v14M5 12h14"/>',
  ok:'<path d="M5 12.5l4.5 4.5L19 7.5"/>',target:'<circle cx="12" cy="12" r="7"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5"/>',warn:'<path d="M12 4l9 16H3zM12 10v4M12 17v.5"/>',spin:'<path d="M12 3a9 9 0 1 0 9 9"/>'};
const svg=k=>`<svg viewBox="0 0 24 24">${ICON[k]}</svg>`;
let spaceData={spaces:[],takes:[],meshAvailable:false},busySpace=null;
const openScenario=session=>{location.href='?session='+encodeURIComponent(session);};
function row(cls,icon,name,state){const li=document.createElement('li');li.className='item '+cls;li.innerHTML=`${svg(icon)}<span class="name"></span>${state||''}`;li.querySelector('.name').textContent=name;return li;}
function picker(li,takes,onPick){const sel=document.createElement('select');sel.className='pick';sel.setAttribute('aria-label',li.querySelector('.name').textContent);
  sel.add(new Option('',''));for(const t of takes)sel.add(new Option(t.label,t.name));sel.onchange=()=>{if(sel.value)onPick(sel.value);};li.append(sel);return li;}
function showSpace(){
  const sp=spaceData.spaces.find(s=>s.name===$('space').value),list=$('space-items');list.replaceChildren();if(!sp)return;
  const busy=busySpace?.space===sp.name?busySpace:null,spinner=`<span class="state">${svg('spin').replace('<svg','<svg class="spin"')}</span>`;
  // Scan: which of the scene's scans is used for occlusion, placement and aligning recordings. A layout (RoomPlan) is boxes only.
  const scan=$('scan');scan.replaceChildren();scan.disabled=!sp.scans.length||!!busy;
  if(!sp.scans.length)scan.add(new Option('No scan',''));
  for(const x of sp.scans){scan.add(new Option(x.label+(x.kind==='layout'?' · layout':''),x.id));if(x.primary)scan.value=x.id;}
  const sources=$('scan-sources');sources.replaceChildren();
  for(const source of sp.pendingScans||[]){
    const li=row('scan-source','add',source.label),button=document.createElement('button');button.textContent='Import scan';button.disabled=!!busySpace;
    button.onclick=()=>run('/api/scan/import',{space:sp.name,source:source.name},'scan');li.append(button);sources.append(li);
  }
  if(sp.name!==here[0]){if(objectsEditing)editObjects(false);select(null);}
  showObjects();
  // Layout: labelled boxes over the scan (RoomPlan's first guess, corrected here). Editable for the scene that is open.
  const L=sp.layout;
  $('layout-edit').disabled=!(L&&here[0]===sp.name&&layoutLoaded);
  if($('layout-edit').disabled&&layout.enabled)editLayout(false);
  // Recordings: click to open. State: aligned / aligning / not aligned (click the warning to try again).
  for(const sc of sp.scenarios){
    const aligning=busy&&busy.take===sc.name&&sp.scan,current=here[0]===sp.name&&here[1]===sc.name;
    const state=aligning?spinner:sc.alignError?`<span class="state warn">${svg('warn')}</span>`:sc.registered?`<span class="state">${svg('ok')}</span>`:'';
    // The open recording can be aligned by hand to the scan.
    const manual=current&&sp.scan&&!aligning?`<button class="state manual" aria-label="Align" title="Align: pick what this recording shows">${svg('target')}</button>`:'';
    // How well it is aligned: the error left, and what it was aligned to.
    const r=sc.registration,quality=sc.registered&&r?.rmse!=null&&!aligning?`<span class="state q" title="${r.target?'aligned to the parts picked':'aligned to the whole scan'} · ${r.method||''}${r.explained!=null?` · ${Math.round(r.explained*100)}% explained`:''}">${(r.rmse*100).toFixed(1)} cm${r.target?'':' ·?'}</span>`:'';
    const li=row('scenario','scenario',sc.label,quality+state+manual+(current&&sp.scan&&sc.roomMesh?'<button class="tune" title="Drag this recording into place without automatic alignment">Tune</button>':''));if(current)li.setAttribute('aria-current','true');
    li.onclick=e=>{if(e.target.closest('.tune')){e.stopPropagation();startFineTune();return;}if(e.target.closest('.manual')){e.stopPropagation();openAlign();return;}if(e.target.closest('.warn')){e.stopPropagation();run('/api/register',{space:sp.name,take:sc.name},'align');return;}if(!current)openScenario(sc.session);};
    // Rename the open scenario's recording by double-clicking its name.
    if(current)li.querySelector('.name').ondblclick=()=>renameInline(li.querySelector('.name'),sc.name,sc.label);
    list.append(li);
    // the open recording's sessions, under it
    if(current){const wrap=document.createElement('li');wrap.className='sessions-wrap';wrap.innerHTML='<ul id="sessions" class="sessions" aria-label="Sessions of this recording"></ul>';list.append(wrap);renderSessions();}
  }
  if(busy?.kind==='add')list.append(row('scenario','scenario',busy.take,spinner));
  // Add recording: this scene's recordings in private/<scene>/recordings/ that are not added yet.
  const free=spaceData.takes.filter(t=>(!t.scene||t.scene===sp.name)&&!t.spaces.includes(sp.name)&&busy?.take!==t.name);
  for(const take of free){
    const li=row('recording-source','scenario',take.label),button=document.createElement('button');button.textContent='Prepare';button.disabled=!!busySpace;
    button.title='Import recording, build its mesh, align to the scene and prepare hands';
    button.onclick=()=>run('/api/scenarios',{space:sp.name,take:take.name},'add');li.append(button);list.append(li);
  }
}
function renameInline(span,take,current){
  const input=document.createElement('input');input.className='rename';input.value=current;span.replaceWith(input);input.focus();input.select();
  let done=false;const finish=async save=>{if(done)return;done=true;const name=input.value.trim();
    if(save&&name&&name!==current){try{await api('/api/rename',{take,name});}catch(e){$('take-status').textContent=e.message;}}await loadSpaces();};
  input.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();finish(true);}if(e.key==='Escape')finish(false);};input.onblur=()=>finish(true);
}
async function loadSpaces(){
  try{spaceData=await api('/api/spaces');}catch{return;}
  $('space-panel').hidden=false;const keep=$('space').value||here[0];$('space').innerHTML='';
  for(const sp of spaceData.spaces)$('space').add(new Option(sp.name,sp.name));if(keep)$('space').value=keep;
  showSpace();
}
async function run(path,body,kind){
  if(busySpace)return;busySpace={...body,kind};$('take-status').textContent=kind==='add'?'Preparing recording · import, mesh, alignment and offline hands…':kind==='scan'?'Importing scan…':'';showSpace();
  let polling=false;
  const progress=kind==='add'?setInterval(async()=>{
    if(polling||!busySpace)return;polling=true;
    try{const s=await api('/api/hands?session='+encodeURIComponent(`./spaces/${body.space}/scenarios/${body.take}/session.json`));if(busySpace)$('take-status').textContent=`Preparing recording · offline hands ${Object.keys(s.entries).length}/${s.total}`;}catch{}finally{polling=false;}
  },2500):null;
  try{const r=await api(path,body);busySpace=null;
    // The open scenario changed (re-imported, newly aligned, or the scan moved): reload it; a newly added one opens.
    if(kind==='add')openScenario(r.session);else if(here[0]===body.space)location.reload();else await loadSpaces();
  }catch(e){busySpace=null;$('take-status').textContent=e.message;await loadSpaces();}finally{clearInterval(progress);}
}
// Fine-tune a recording's alignment by hand: its own mesh (placed in the scene by toSpace) gets the move / rotate gizmo in the 3D view
// and is dragged onto the scan; the recorded camera follows live (video overlay, frustum, trajectory). Scale stays 1. Withdraw steps back
// one drag, Reset goes back to the saved alignment, Save stores it (method fine-tune), Cancel leaves it as saved.
function applyToSpace(M){toSpace=M.clone();
  for(const f of session.frames){const p=new THREE.Vector3(),q=new THREE.Quaternion(),sc=new THREE.Vector3();
    new THREE.Matrix4().compose(new THREE.Vector3(...f.raw.position),new THREE.Quaternion(...f.raw.quaternion),new THREE.Vector3(1,1,1)).premultiply(M).decompose(p,q,sc);f.position=p.toArray();f.quaternion=q.toArray();}
  twin.trajectory.geometry.dispose();twin.trajectory.geometry=new THREE.BufferGeometry().setFromPoints(session.frames.map(f=>new THREE.Vector3(...f.position)));
  setFrame(index).catch(fail);}
// The gizmo sits on a pivot at the centre of the recording's mesh (its own origin is where the recording started, often far off), the
// mesh hanging under it; toSpace is the mesh's resulting world matrix.
function fineToSpace(){fine.mesh.updateMatrixWorld(true);return fine.mesh.matrixWorld.clone();}
function setFineMatrix(M){const o=fine.object;M.decompose(o.position,o.quaternion,o.scale);o.scale.set(1,1,1);o.updateMatrix();o.updateMatrixWorld(true);if(!fine.headset)applyToSpace(fineToSpace());showFine();}
function showFine(){$('fine-bar').hidden=!fine;if(!fine)return;$('fine-bar').querySelector('span').textContent=fine.headset?'Tune the headset: drag its room (blue points) onto the scan in the 3D view (move / turn). Save sends it to the headset.':"Tune: drag the recording's mesh onto the scan in the 3D view (move / rotate).";$('fine-withdraw').disabled=!fine.history.canUndo;$('fine-redo').disabled=!fine.history.canRedo;$('fine-reset').disabled=fine.object.matrix.equals(fine.saved);$('fine-save').disabled=$('fine-reset').disabled&&!fine.initialPlacement;}
function startFineTune(){if(fine)return;const g=roomParts?.userData.parts.recording;
  if(!g){$('take-status').textContent='Prepare this recording first to create its mesh, then drag it into place.';return;}
  const originalToSpace=toSpace?.clone()||null;
  alignPanel.hide();if(layout.enabled)editLayout(false);if(objectsEditing)editObjects(false);
  pause();select(null);
  const pivot=new THREE.Group();pivot.name='recording-pivot';new THREE.Box3().setFromObject(g).getCenter(pivot.position);g.parent.add(pivot);pivot.updateMatrixWorld(true);pivot.attach(g);
  fine={object:pivot,mesh:g,saved:pivot.matrix.clone(),history:createTransformHistory(),before:null,originalToSpace,initialPlacement:!originalToSpace};
  if(!toSpace)applyToSpace(new THREE.Matrix4());
  $('debug-recordingMesh').checked=true;$('debug-spaceScan').checked=true;twin.setDebug({recordingMesh:true,spaceScan:true});
  // Look at the whole recording mesh, the gizmo in the middle.
  const sphere=new THREE.Box3().setFromObject(g).getBoundingSphere(new THREE.Sphere());for(const b of document.querySelectorAll('[data-mode]'))b.setAttribute('aria-pressed',b.dataset.mode==='orbit');
  twin.focusOn(sphere.center,Math.max(.8,sphere.radius));showCut(twin.setView({}));showFine();update();}
function endFineTune(restore){if(!fine)return;
  if(fine.headset){fine.object.removeFromParent();fine.mesh.geometry.dispose();fine.mesh.material.dispose();fine=null;showFine();update();return;}
  if(restore)setFineMatrix(fine.saved);
  const {object:pivot,mesh:g}=fine;if(restore&&!fine.originalToSpace)toSpace=null;pivot.parent.attach(g);pivot.removeFromParent();fine=null;showFine();update();}
// The gizmo reports the pivot moved: scale is not part of an alignment.
function fineMoved(o){if(fine.headset)levelHeadset(o);o.scale.set(1,1,1);o.updateMatrix();o.updateMatrixWorld(true);if(!fine.headset)applyToSpace(fineToSpace());showFine();}
for(const g of [twin.gizmo]){g.addEventListener('mouseDown',()=>{if(fine)fine.before=fine.object.matrix.clone();});
  g.addEventListener('mouseUp',()=>{if(fine?.before&&!fine.before.equals(fine.object.matrix))fine.history.record(fine.before,fine.object.matrix);if(fine)fine.before=null;showFine();});}
$('fine-withdraw').onclick=()=>{const M=fine?.history.undo(fine.object.matrix);if(M)setFineMatrix(M);};
$('fine-redo').onclick=()=>{const M=fine?.history.redo(fine.object.matrix);if(M)setFineMatrix(M);};
$('fine-reset').onclick=()=>{if(!fine)return;fine.history.record(fine.object.matrix,fine.saved);setFineMatrix(fine.saved);};
$('fine-cancel').onclick=()=>endFineTune(true);
$('fine-save').onclick=async()=>{if(fine?.headset){saveHeadsetTune();return;}const e=fineToSpace().elements,rowMajor=[e[0],e[4],e[8],e[12],e[1],e[5],e[9],e[13],e[2],e[6],e[10],e[14],e[3],e[7],e[11],e[15]];
  try{await api('/api/align-manual',{space:here[0],take:here[1],toSpace:rowMajor.map(v=>+v.toFixed(6)),info:{method:'fine-tune'}});if(fine.initialPlacement){location.reload();return;}fine.originalToSpace=toSpace.clone();fine.saved=fine.object.matrix.clone();fine.history.clear();showFine();loadSpaces();}
  catch(err){$('take-status').textContent=err.message;}};
// Vision Pro: the headset's alignment tuned the same way (Vision Pro tab › Tune). Its room's mesh as it sees it (points, world, sent by
// the headset every 10 s: /api/vision/room) is placed in the scene by its alignment (space = alignment⁻¹ · world) and gets the gizmo:
// moved on three axes, turned about the vertical only (both frames keep gravity). Save sends the new alignment
// (/api/vision/alignment); the headset takes it within seconds and saves it as its world anchor.
async function startHeadsetTune(){
  if(fine)return;
  let r;try{r=await api(`/api/vision/room?space=${encodeURIComponent(here[0])}`);}catch(e){$('vision-tune-status').textContent=e.message;return;}
  if(layout.enabled)editLayout(false);if(objectsEditing)editObjects(false);select(null);
  const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.Float32BufferAttribute(r.points,3));
  const pts=new THREE.Points(geo,new THREE.PointsMaterial({color:0x5ab8ff,size:.035,sizeAttenuation:true,transparent:true,opacity:.85,depthWrite:false}));
  pts.name='headset-room';pts.matrixAutoUpdate=true;
  const worldFromSpace=new THREE.Matrix4().set(...r.worldFromSpace);
  pts.applyMatrix4(worldFromSpace.clone().invert());scene.add(pts);pts.updateMatrixWorld(true);
  const pivot=new THREE.Group();pivot.name='headset-pivot';new THREE.Box3().setFromObject(pts).getCenter(pivot.position);scene.add(pivot);pivot.updateMatrixWorld(true);pivot.attach(pts);
  fine={object:pivot,mesh:pts,saved:pivot.matrix.clone(),history:createTransformHistory(),before:null,headset:true,initialPlacement:false};
  for(const b of document.querySelectorAll('[data-mode]'))b.setAttribute('aria-pressed',b.dataset.mode==='orbit');
  const sphere=new THREE.Box3().setFromObject(pts).getBoundingSphere(new THREE.Sphere());twin.focusOn(sphere.center,Math.max(.8,Math.min(6,sphere.radius)));showCut(twin.setView({}));
  $('vision-tune-status').textContent=`The headset's room: ${Math.round(r.points.length/3)} points, sent ${Math.round(Date.now()/1000-r.at)} s ago.`;
  showFine();update();}
// Turned about the vertical only: whatever tilt a drag gave is dropped (yaw kept).
function levelHeadset(o){const e=new THREE.Euler().setFromQuaternion(o.quaternion,'YXZ');o.quaternion.setFromEuler(new THREE.Euler(0,e.y,0,'YXZ'));}
async function saveHeadsetTune(){
  fine.mesh.updateMatrixWorld(true);const worldFromSpace=fine.mesh.matrixWorld.clone().invert(),e=worldFromSpace.elements;
  const rowMajor=[e[0],e[4],e[8],e[12],e[1],e[5],e[9],e[13],e[2],e[6],e[10],e[14],e[3],e[7],e[11],e[15]].map(v=>+v.toFixed(6));
  try{await api('/api/vision/alignment',{space:here[0],worldFromSpace:rowMajor});fine.saved=fine.object.matrix.clone();fine.history.clear();showFine();
    $('vision-tune-status').textContent='Sent: the headset takes it within a few seconds and saves it.';}
  catch(err){$('vision-tune-status').textContent=err.message;}}
$('space').onchange=showSpace;
$('space-refresh').onclick=()=>loadSpaces();
window.addEventListener('focus',()=>{if(!busySpace)loadSpaces();});
setInterval(()=>{if(!document.hidden&&!busySpace&&!document.querySelector('#space-panel input:focus'))loadSpaces();},10000);
// Layout editing (src/layout-editor.mjs). Saved half a second after the last change.
let layoutLoaded=false,layoutTimer=null,layoutRevision=0,layoutRooms=[],layoutURL=null,layoutSem=null;
// The scan under a ray from the 3D view; in plan and elevation views, only what the section plane leaves visible.
function pickRoom(ray){return room?ray.intersectObject(room,true).find(h=>!['plan','elevation-x','elevation-z'].includes(twin.mode)||twin.clip.distanceToPoint(h.point)>=0):null;}
twin.setCuttable(()=>[twin.semantic,components.group]);   // what Cut objects clips in section views
let twinPanel=null;
const layout=createLayoutEditor({group:twin.semantic,getRooms:()=>layoutRooms,canvas:$('twin'),getCamera:()=>twin.camera,render:()=>twin.render(),pickScene:pickRoom,
  pickOther:ray=>{const hit=components.pick(ray,i=>groupOf(i)==='persistent'&&visibleInTwin(i)&&!outlineLocked.has(i.spec.id));if(hit)select(hit.instance.spec.id);else if(selected)select(null);return !!hit;},
    // Saves carry the revision this page loaded; one saved from another window since is refused (409) instead of overwritten.
  onChange:data=>{showOutline();clearTimeout(layoutTimer);layoutTimer=setTimeout(async()=>{try{const r=await api('/api/layout',{space:here[0],revision:layoutRevision,...data});
    // The saved layout, with the doors and windows the server cut into the walls again: walls, effects and text surfaces follow.
    const sem=await(await fetch(layoutURL,{cache:'no-store'})).json();structure.setData(sem);vision?.setLayout(sem);
    layoutRevision=r.revision;$('take-status').textContent='';await loadSpaces();twinPanel?.load();}catch(e){$('take-status').textContent=e.message;}},500);},
  onHistory:h=>{$('layout-undo').disabled=!h.undo;$('layout-redo').disabled=!h.redo;},
  onSelect:b=>{if(b&&selected)select(null);update();if(b)outlineView?.setSelected('layout:'+b.id);for(const id of ['box-label','box-yaw','box-type','box-delete','box-duplicate'])$(id).disabled=!b;
    $('box-type').value=b?.kind||'object';if(b)$('zone-info').value='';showInfo();
    $('box-destination-row').hidden=b?.category?.toLowerCase()!=='door';if(document.activeElement!==$('box-destination'))$('box-destination').value=b?.destination||'';
    const kids=b?layout.children().length:0;$('box-arrange').disabled=!kids;$('box-arrange').title=kids?`Arrange ${kids} children: same rotation, centred, evenly spaced`:'Arrange children';
    if(document.activeElement!==$('box-label'))$('box-label').value=b?.label||'';if(document.activeElement!==$('box-yaw'))$('box-yaw').value=b?Math.round(b.yaw||0):'';}});
// Info selection marked in the 3D view (src/selection-marks.mjs; Display options: Info selection), hidden outside the room the view is in.
const selectionMarks=createSelectionMarks({group:twin.helper});selectionMarks.setEnabled($('show-selection').checked);
twin.onRender(view=>layout.setLabelView(view));
// Persistent scene objects go by OBJ + the component's id where a box id is expected (framing). outlineHidden / outlineLocked: the scene
// objects hidden or locked in the entity tree.
const OBJ='obj:';const outlineHidden=new Set(),outlineLocked=new Set();
const isObj=id=>id.startsWith(OBJ),objId=id=>id.slice(OBJ.length);
// Furniture as a 3D model or its box (src/model-fit.mjs; scripts/spaces.py set_furniture_model): the model fits inside the box, which
// stays the layout's (placement, surfaces and alignment keep using it).
async function furnitureToModel(id,file){const m=await readModel(file,loader);
  const r=await api('/api/layout/model',{space:here[0],id,src:m.src,size:m.size,center:m.center});layoutRevision=r.revision;
  layout.setModel(id,m.scene,{size:m.size,center:m.center});showOutline();}
async function furnitureToBox(id){const r=await api('/api/layout/model',{space:here[0],id});layoutRevision=r.revision;layout.setModel(id,null);showOutline();}
async function loadFurnitureModels(sem){
  for(const [id,info] of Object.entries(sem?.models||{}))loader.loadAsync(new URL(`${info.src}?v=${info.at||0}`,spaceURL).href)
    .then(g=>layout.setModel(id,g.scene,{size:info.size,center:info.center}),e=>console.warn('furniture model',id,e));}
// Double-click in a panel: the 3D view frames that object (its component) or piece of furniture (its layout box).
function frameItem(id){const o=isObj(id)?components.get(objId(id))?.root:layout.boxes.find(b=>b.id===id)?.object;if(!o)return;
  o.updateWorldMatrix(true,true);twin.frame(new THREE.Box3().setFromObject(o));showCut(null);}
// The space's entities are one tree in the Space tab (src/twin-panel.mjs); the selected one shows its geometry tools there.
// Picking an entity selects it in the 3D view: a layout box (furniture, door, wall), a scene object, or a place (its info is the zone's).
function pickEntity(id){
  if(id.startsWith('layout:')){const b=layout.boxes.find(x=>x.id===id.slice(7));if(b){if(selected)select(null);layout.select(b);}}
  else if(id.startsWith('comp:')&&components.get(id.slice(5))){layout.select(null);select(id.slice(5));}
  else{layout.select(null);if(selected)select(null);}
  $('zone-info').value=id.startsWith('zone:')?id.slice(5):'';outlineView?.setSelected(id);showInfo();
}
// The selected entity's panel: Geometry holds the layout editor's tools (edit mode, label, rotation, type, add / duplicate / delete,
// undo) and, for furniture, its 3D model; Knowledge holds the info editor. An entity without geometry (an item registered by name)
// says so.
function showEntityDetail(e,{geometry,knowledge}){
  const tools=$('geometry-tools'),edit=$('layout-edit'),box=$('layout-tools');
  if(!e||!geometry){tools.append(edit,box);const panel=$('box-info');if(panel.closest('#layout-outline'))box.insertBefore(panel,$('box-destination-row'));if(e===null&&!geometry)return;showInfo();return;}
  geometry.replaceChildren();
  // Only what has geometry (a layout box, a scene object) gets the tools: edit mode, rotation, a door's destination, add / duplicate /
  // delete / arrange, undo; furniture can also be drawn with a 3D model. Its name is renamed in the tree, its kind set in Semantics.
  if(/^(layout|comp):/.test(e.id)){
    const row=document.createElement('div');row.className='geo-row';
    const label=Object.assign(document.createElement('span'),{className:'muted',textContent:'Geometry'});row.append(label,edit);
    if(e.id.startsWith('layout:')&&e.kind==='furniture'){const id=e.id.slice(7);
      if(layout.hasModel(id)){const b=Object.assign(document.createElement('button'),{className:'tool',textContent:'Use box',title:'Draw it as its box again'});b.onclick=()=>furnitureToBox(id).catch(fail);row.append(b);}
      else{const l=Object.assign(document.createElement('label'),{className:'btn tool',textContent:'3D model…',title:'Draw it with a .glb model'}),f=Object.assign(document.createElement('input'),{type:'file',accept:'.glb',hidden:true});
        f.onchange=()=>{if(f.files[0])furnitureToModel(id,f.files[0]).catch(fail);};l.append(f);row.append(l);}}
    geometry.append(row,box);
  }else geometry.remove();
  showInfo();
}
// The tree (src/layout-outline.mjs) over the twin's entities: by place (each place's furniture, doors and objects, nested by what they
// are inside; walls and ceilings are under Types) or by type. Hide and lock act on what has geometry (layout boxes, scene objects).
const entityId=id=>id.startsWith('layout:')?id.slice(7):id.startsWith('comp:')?OBJ+id.slice(5):null;
const ROW_KIND={place:'place',furniture:'furniture',opening:'opening',structure:'structure',item:'object',artifact:'artifact',device:'device'};
let groupBy=(()=>{try{return localStorage.getItem('spatial-take:layout-group')==='type'?'type':'zone';}catch{return 'zone';}})();
function entityGroups(){
  const ents=twinPanel?.entities||[],byName=(a,b)=>a.box.label.localeCompare(b.box.label);
  const node=e=>({box:{id:e.id,label:e.name,kind:ROW_KIND[e.kind],bare:!entityId(e.id)},children:[]});
  const forest=list=>{const ids=new Set(list.map(e=>e.id)),nodes=new Map(list.map(e=>[e.id,node(e)])),roots=[];
    for(const e of list)(ids.has(e.parent)?nodes.get(e.parent).children:roots).push(nodes.get(e.id));
    const sort=ns=>{ns.sort(byName);ns.forEach(n=>sort(n.children));return ns;};return sort(roots);};
  if(groupBy==='type')return [['furniture','Furniture',['furniture']],['openings','Doors and windows',['opening']],['objects','Objects',['item','artifact','device']],
    ['structure','Walls and ceilings',['structure']],['places','Places',['place']]].map(([id,name,kinds])=>({zone:{id:'type:'+id,name},nodes:forest(ents.filter(e=>kinds.includes(e.kind)))})).filter(g=>g.nodes.length);
  const places=ents.filter(e=>e.kind==='place').sort((a,b)=>a.name.localeCompare(b.name)),things=ents.filter(e=>e.kind!=='place'&&e.kind!=='structure');
  const groups=places.map(p=>({zone:{id:p.id,name:p.name,entity:p.id},nodes:forest(things.filter(e=>e.place===p.id))}));
  const loose=things.filter(e=>!places.some(p=>p.id===e.place));if(loose.length)groups.push({zone:{id:null,name:'No place'},nodes:forest(loose)});
  return groups;
}
const outlineView=here[0]?createOutline({root:$('layout-outline'),scene:here[0],
  onSelect:(id,locked)=>{if(!locked)pickEntity(id);else{layout.select(null);if(selected)select(null);outlineView.setSelected(id);}},
  detailFor:id=>twinPanel?.detailFor(id)||null,
  onHidden:()=>applyOutline(),onLocked:()=>applyOutline(),onFrame:id=>{const k=entityId(id);if(k)frameItem(k);},
  swapOf:id=>id.startsWith('layout:')?(layout.hasModel(id.slice(7))?'model':'box'):null,onModel:(id,file)=>furnitureToModel(id.slice(7),file).catch(fail),onBox:id=>furnitureToBox(id.slice(7)).catch(fail),onError:e=>{$('take-status').textContent=e.message;},
  onDelete:id=>{if(id.startsWith('comp:')){const inst=components.get(id.slice(5));if(!inst||!confirm(`Delete ${inst.spec.name} from this scene?`))return;
      components.remove(inst.spec.id);if(selected===inst.spec.id)select(null);showComponents();update();saveComposition();return;}
    const b=id.startsWith('layout:')&&layout.boxes.find(x=>x.id===id.slice(7));if(b){layout.select(b);layout.remove();}},
  onRename:(id,name)=>{if(id.startsWith('comp:')){components.set(id.slice(5),{name});showComponents();saveComposition();return;}
    const b=id.startsWith('layout:')&&layout.boxes.find(x=>x.id===id.slice(7));if(!b){twinPanel?.rename(id,name);return;}const parts=String(b.label||'').split('/').map(x=>x.trim()).filter(Boolean);parts.splice(-1,1,name);layout.select(b);layout.update({label:parts.join('/')});}
}):null;
function applyOutline(){if(!outlineView)return;const hidden=[...outlineView.hiddenBoxes()],locked=[...outlineView.lockedBoxes()];
  const lay=ids=>ids.filter(i=>i.startsWith('layout:')).map(i=>i.slice(7)),comp=ids=>ids.filter(i=>i.startsWith('comp:')).map(i=>i.slice(5));
  layout.setHidden(lay(hidden));layout.setLocked(lay(locked));
  outlineHidden.clear();comp(hidden).forEach(i=>outlineHidden.add(i));outlineLocked.clear();comp(locked).forEach(i=>outlineLocked.add(i));
  if(selected&&outlineLocked.has(selected))select(null);update();twin.render();}
function showOutline(){if(!outlineView)return;outlineView.setTree(entityGroups());applyOutline();}
for(const b of document.querySelectorAll('.outline-group [data-group]')){b.setAttribute('aria-pressed',b.dataset.group===groupBy);
  b.onclick=()=>{groupBy=b.dataset.group;try{localStorage.setItem('spatial-take:layout-group',groupBy);}catch{}for(const x of document.querySelectorAll('.outline-group [data-group]'))x.setAttribute('aria-pressed',x===b);showOutline();};}
function editLayout(on){layout.setEnabled(on);$('box-handles').hidden=!on;outlineView?.setEditing(on);$('layout-edit').setAttribute('aria-pressed',on);$('layout-tools').hidden=!on;
  // Edit mode edits the layout and the persistent objects; editing objects (the Objects section) the others.
  if(on&&objectsEditing)editObjects(false);
  const inst=components.get(selected);if(inst&&(groupOf(inst)==='persistent')!==on)select(null);if(on){$('show-boxes').checked=true;twin.setDebug({semantic:true});}update();}
$('layout-edit').onclick=()=>editLayout(!layout.enabled);
// Box handles under the 3D view while editing the layout: the move/rotate gizmo or the face handles. Remembered in this browser.
function setBoxHandles(mode){layout.setHandleMode(mode);keep('box-handles',layout.handleMode);for(const b of document.querySelectorAll('[data-handles]'))b.setAttribute('aria-pressed',b.dataset.handles===layout.handleMode);update();}
for(const b of document.querySelectorAll('[data-handles]'))b.onclick=()=>setBoxHandles(b.dataset.handles);setBoxHandles(pref('box-handles','gizmo'));
// Layout layers in the 3D view (src/layout-structure.mjs): boxes, zones, walls, ceilings. Remembered in this browser.
const structure=createStructure({group:twin.helper,twin});const LAYERS=['boxes','zones','walls','ceilings'];
try{const v=JSON.parse(localStorage.getItem('spatial-take:layout-layers')||'null');if(v)for(const k of LAYERS)if(k in v)$('show-'+k).checked=!!v[k];}catch{}
function showLayers(){const v=Object.fromEntries(LAYERS.map(k=>[k,$('show-'+k).checked]));twin.setDebug({semantic:v.boxes});structure.setVisible(v);try{localStorage.setItem('spatial-take:layout-layers',JSON.stringify(v));}catch{}}
for(const k of LAYERS)$('show-'+k).onchange=showLayers;showLayers();
// Align panel (src/align-panel.mjs): pick what the open recording shows, then align it to those parts of the scan. While it is open the
// 3D view shows surfaces and boxes; the layer switches come back as they were when it closes.
// Walls hide the layout's boxes, labels and selection marks when the 3D view is inside a room (src/twin.mjs setWallPass); from outside
// (orbit overview, plan) everything shows, as the scan's near walls drop away.
twin.setWallPass({occluders:structure.occluders,material:structure.occluderMaterial,objects:()=>[twin.semantic,selectionMarks.group],
  active:cam=>cam.isPerspectiveCamera&&!!labelRoom(layoutRooms,cam.position)});
const ALIGN_LAYERS=['boxes','zones','walls','ceilings'];let layersBeforeAlign=null;
const alignPanel=createAlignPanel({root:$('align-panel'),canvas:$('twin'),getCamera:()=>twin.camera,structure,layout,
  onOpen(){layersBeforeAlign=Object.fromEntries(ALIGN_LAYERS.map(k=>[k,$('show-'+k).checked]));for(const k of ALIGN_LAYERS)$('show-'+k).checked=true;showLayers();},
  onClose(){if(layersBeforeAlign)for(const [k,v] of Object.entries(layersBeforeAlign))$('show-'+k).checked=v;layersBeforeAlign=null;showLayers();},
  onFineTune:()=>startFineTune(),
  async onAlign(target){const r=await api('/api/register',{space:here[0],take:here[1],target});
    // The recording's frames move with the new alignment: reload to see it.
    setTimeout(()=>location.reload(),1200);return `Aligned: ${Math.round((r.explained??r.fitness)*100)}% of the picked parts explained, ${(r.rmse*100).toFixed(1)} cm, camera ${r.cameraHeight?.join('–')??'?'} m above the floor. Reloading…`;}});
function openAlign(){const parents=new Map();for(const b of layout.boxes){const m=/^(.*)\/[^/]+$/.exec(b.label);if(m)parents.set(b.id,m[1]);}
  const boxes=layout.boxes.filter(b=>!parents.has(b.id)).map(b=>({id:b.id,label:b.label,zone:layoutRooms.find(r=>r.id===b.room)?.name||'No zone'}));
  alignPanel.show({title:here[1],surfaces:structure.surfaces,boxes,target:session.alignTarget});}
// Info (scripts/info_context.py) attached to a thing: the selected piece of furniture or door/window, the selected persistent object, or
// the zone picked in the Zone list (it wins while picked). Attach puts a key on it (by default its own name; several things can share a
// key: the list suggests the ones in use); the key's value is text (saved half a second after typing stops) or a file of the space's
// info lib (one can be added here).
let info={entries:{},lib:[]},infoMode='text',infoTimer=null,infoShown=null;
const infoKey=b=>b?.info||null;   // a layout box's key
const cleanKey=v=>String(v||'').replaceAll('/',' ').trim().slice(0,48)||null;
async function setZoneInfo(z,k){try{const r=await api('/api/layout/zone',{space:here[0],zone:z.id,info:k});z.info=r.info||undefined;layoutRevision=Math.max(layoutRevision,r.boxesRevision??layoutRevision);}catch(e){$('info-status').textContent=e.message;}showInfo();update();}
function infoOwner(){
  const zid=$('zone-info').value,z=zid&&layoutRooms.find(r=>r.id===zid);
  if(z)return {kind:'zone',name:z.name||z.id,key:z.info||null,set:k=>setZoneInfo(z,k)};
  const b=layout.selected;if(b)return {kind:'layout',name:labelPath(b.label).at(-1)||b.id,key:infoKey(b),set:k=>{layout.update({info:k||undefined});showInfo();}};
  const inst=components.get(selected);if(inst&&groupOf(inst)==='persistent')return {kind:'comp',name:inst.spec.name,key:inst.spec.info||null,set:k=>{setSelected({info:k||undefined});showInfo();}};
  // A scene object (the Scene objects library): its info is the library object's, shared by every recording placing it.
  const m=libraryObject(inst);if(m)return {kind:'lib',name:m.name,key:m.info||null,set:async k=>{try{await api('/api/objects/update',{space:here[0],id:m.id,info:k});m.info=k||undefined;}catch(e){$('info-status').textContent=e.message;}showInfo();}};
  return null;
}
// Everything carrying info: [{id (layout:, comp:, zone:), key}].
function infoCarriers(){return [...layout.boxes.filter(infoKey).map(b=>({id:'layout:'+b.id,key:b.info})),
  ...components.instances.filter(i=>groupOf(i)==='persistent'&&i.spec.info).map(i=>({id:'comp:'+i.spec.id,key:i.spec.info})),
  ...components.instances.filter(i=>libraryObject(i)?.info).map(i=>({id:'comp:'+i.spec.id,key:libraryObject(i).info})),...layoutRooms.filter(r=>r.info).map(r=>({id:'zone:'+r.id,key:r.info}))];}
const currentKey=()=>infoOwner()?.key||null;
async function loadInfo(){if(!here[0])return;try{info=await api(`/api/info?space=${encodeURIComponent(here[0])}`);}catch(e){console.warn('info',e);}showInfo();}
async function saveInfo(key,value){try{info=await api('/api/info',{space:here[0],key,value});$('info-status').textContent='Saved';}catch(e){$('info-status').textContent=e.message;}}
function showInfo(){
  const zs=$('zone-info'),zv=zs.value;zs.replaceChildren(new Option('Choose a zone for its info…',''),...layoutRooms.map(r=>new Option((r.name||r.id)+(r.info?` · ${r.info}`:''),r.id)));zs.value=layoutRooms.some(r=>r.id===zv)?zv:'';
  const owner=infoOwner();
  // The panel sits with what it edits: under the Scene objects list for a scene object, in the layout tools otherwise.
  // The panel sits in the selected entity's Knowledge (Space tab), else with what it edits (a scene object's library entry).
  const slot=document.querySelector('#layout-outline [data-slot="knowledge"]'),panel=$('box-info');
  const home=slot||(owner?.kind==='lib'?$('objects-wrap'):$('layout-tools'));if(panel.parentElement!==home)slot||owner?.kind==='lib'?home.append(panel):home.insertBefore(panel,$('box-destination-row'));
  panel.hidden=!owner;if(!owner){infoShown=null;return;}
  const key=owner.key;$('info-owner').textContent=owner.name;$('info-attach').checked=!!key;$('info-key-row').hidden=$('info-value-row').hidden=!key;
  $('info-keys').replaceChildren(...[...new Set([...Object.keys(info.entries),...infoCarriers().map(c=>c.key)])].map(k=>new Option(k)));
  if(document.activeElement!==$('info-key-input'))$('info-key-input').value=key||'';
  $('info-text').hidden=$('info-file-row').hidden=true;if(!key){$('info-status').textContent='';infoShown=null;return;}
  const v=info.entries[key],shared=infoCarriers().filter(c=>c.key===key).length;
  if(key!==infoShown){infoShown=key;infoMode=v?.file?'file':'text';}   // another key: shown as what its value is
  $('info-key').textContent=shared>1?`Shared by ${shared}`:'';
  $('info-mode-text').setAttribute('aria-pressed',infoMode==='text');$('info-mode-file').setAttribute('aria-pressed',infoMode==='file');
  $('info-text').hidden=infoMode!=='text';$('info-file-row').hidden=infoMode!=='file';
  if(document.activeElement!==$('info-text'))$('info-text').value=v?.text||'';
  const sel=$('info-file');sel.replaceChildren(new Option('Choose a file…',''),...info.lib.map(f=>new Option(f,f)),new Option('Add a file to the lib…','+'));sel.value=v?.file||'';
  $('info-status').textContent=v?.file&&!info.lib.includes(v.file)?`${v.file} is not in the lib`:v?'':'No value yet';}
$('zone-info').onchange=()=>showInfo();
$('info-attach').onchange=()=>{const o=infoOwner();if(o)o.set($('info-attach').checked?cleanKey(o.name):null);};
$('info-key-input').onchange=()=>{const o=infoOwner(),k=cleanKey($('info-key-input').value);if(o&&k&&k!==o.key)o.set(k);else showInfo();};
$('info-mode-text').onclick=()=>{infoMode='text';showInfo();};
$('info-mode-file').onclick=()=>{infoMode='file';showInfo();loadInfo();};   // files copied into the lib by hand show up
$('info-text').oninput=()=>{const key=currentKey(),text=$('info-text').value;clearTimeout(infoTimer);$('info-status').textContent='';
  infoTimer=setTimeout(()=>saveInfo(key,{text}),500);};
$('info-text').onblur=()=>showInfo();
$('info-file').onchange=()=>{const v=$('info-file').value,key=currentKey();if(v==='+'){$('info-upload').click();showInfo();return;}if(v)saveInfo(key,{file:v}).then(()=>showInfo());};
$('info-upload').onchange=async()=>{const f=$('info-upload').files[0],key=currentKey();$('info-upload').value='';if(!f||!key)return;
  try{const src=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=reject;r.readAsDataURL(f);});
    info=await api('/api/info/lib',{space:here[0],name:f.name,src});await saveInfo(key,{file:f.name});}catch(e){$('info-status').textContent=e.message;}showInfo();};
$('box-destination').oninput=()=>layout.update({destination:$('box-destination').value});
$('box-label').oninput=()=>layout.update({label:$('box-label').value});
$('box-label').onchange=()=>layout.renumber();   // typed name committed: repeats get numbers
$('box-yaw').oninput=()=>{const v=parseFloat($('box-yaw').value);if(Number.isFinite(v))layout.update({yaw:v});};
$('box-add').onclick=()=>layout.add();
// A box's type: furniture or a door or window.
$('box-type').onchange=()=>{const b=layout.selected,kind=$('box-type').value;if(!b||b.kind===kind)return;layout.update({kind});layout.renumber();showOutline();};$('box-duplicate').onclick=()=>layout.duplicate();$('box-delete').onclick=()=>layout.remove();
$('box-arrange').onclick=()=>layout.arrangeChildren();$('layout-undo').onclick=()=>layout.undo();$('layout-redo').onclick=()=>layout.redo();
$('scan').onchange=async()=>{const space=$('space').value;$('scan').disabled=true;
  try{await api('/api/scan/primary',{space,scan:$('scan').value});if(here[0]===space)location.reload();else await loadSpaces();}catch(e){$('take-status').textContent=e.message;await loadSpaces();}};
// New space: a name field under the picker (the picker stays); Enter creates, Escape or leaving the field closes it.
$('space-new').onclick=()=>{$('space-create').hidden=false;$('space-name').value='';$('space-name').focus();};
$('space-name').onkeydown=e=>{if(e.key==='Escape')$('space-create').hidden=true;};
$('space-name').onblur=()=>setTimeout(()=>{if(document.activeElement?.closest('#space-create'))return;$('space-create').hidden=true;},150);
$('space-create').onsubmit=async e=>{e.preventDefault();try{const r=await api('/api/spaces',{name:$('space-name').value});$('space-create').hidden=true;await loadSpaces();$('space').value=r.name;showSpace();}catch(err){$('take-status').textContent=err.message;}};
loadSpaces();
// The agent (scripts/agent-bridge.mjs answers each question with the model); only when served by scripts/server.py.
// Questions and answers belong to a session of this scene (agent conversations, scripts/agent_store.py); each starts with an empty timeline.
// Side panel, one tab at a time: Space (scan, layout, objects, recordings), Agent (setup, session, a question's replay history), Input
// (info selection, caption, speech, hands: what a request starts from).
// The Space tab's two panes: Scene (its scan and recordings) and Entities (the twin's entities and the objects placed in this recording).
const paneStore={get:k=>{try{return localStorage.getItem(k);}catch{return null;}},set:(k,v)=>{try{localStorage.setItem(k,v);}catch{}}};
let spacePane=paneStore.get('spatialTake.spacePane')==='entities'?'entities':'scene';
function showSpacePane(p){spacePane=p;paneStore.set('spatialTake.spacePane',p);for(const b of document.querySelectorAll('button[data-space-pane]'))b.setAttribute('aria-pressed',b.dataset.spacePane===p);
  for(const x of document.querySelectorAll('div.space-pane'))x.hidden=x.dataset.spacePane!==p;}
for(const b of document.querySelectorAll('button[data-space-pane]'))b.onclick=()=>showSpacePane(b.dataset.spacePane);
showSpacePane(spacePane);
// A "?" (class help, data-tip): its explanation in the tooltip while hovered or focused; pressing it does nothing else (inside a label it
// must not toggle the switch).
{const tip=()=>$('tooltip'),show=e=>{const h=e.target.closest?.('.help');if(!h)return;const t=tip(),r=h.getBoundingClientRect();t.textContent=h.dataset.tip;t.hidden=false;
    const w=Math.min(280,innerWidth-16);t.style.maxWidth=w+'px';t.style.left=Math.max(8,Math.min(r.left,innerWidth-w-8))+'px';t.style.top=(r.bottom+6)+'px';},
  hide=e=>{if(e.target.closest?.('.help'))tip().hidden=true;};
  document.addEventListener('mouseover',show);document.addEventListener('focusin',show);document.addEventListener('mouseout',hide);document.addEventListener('focusout',hide);
  document.addEventListener('click',e=>{if(e.target.closest?.('.help'))e.preventDefault();},true);}
const agentTab=document.querySelector('[data-tab=agent]');
function showTab(tab){if(tab==='twin')tab='scene';if(!['scene','agent','input','vision'].includes(tab))tab='scene';if(tab==='agent'&&agentTab.disabled)tab='scene';if(tab==='vision'&&!visionMode())tab='scene';for(const b of document.querySelectorAll('[data-tab]'))b.setAttribute('aria-pressed',b.dataset.tab===tab);
  for(const t of ['scene','agent','input','vision'])$('tab-'+t).hidden=tab!==t;store.set('spatialTake.sideTab',tab);}
// Vision Pro mode (?vision=1, /vision.html): the 3D view with the scan and boxes alone (the recorded camera hidden), and the headset's
// settings in a tab of their own (src/vision-panel.mjs).
const vision=visionMode()&&here[0]?createVisionPanel({space:here[0],$,onTune:()=>startHeadsetTune()}):null;
if(vision){document.body.classList.add('vision');document.querySelector('[data-tab=vision]').hidden=false;vision.start();}
for(const b of document.querySelectorAll('[data-tab]'))b.onclick=()=>showTab(b.dataset.tab);
const convKey='spatialTake.conversation:'+sessionURL.pathname,store={get:k=>{try{return localStorage.getItem(k);}catch{return null;}},set:(k,v)=>{try{localStorage.setItem(k,v);}catch{}}};
const agentApi=async(path,body)=>{const u=new URL(path,location.href);u.searchParams.set('session',sessionURL.pathname);const r=await fetch(u,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({session:sessionURL.pathname,...body})}:{});const d=await r.json();if(!r.ok)throw Error(d.error||r.statusText);return d;};
const userState=()=>({conversation:agent?.conversation,frame:index,t:session.frames[index].t,position:session.frames[index].position,quaternion:session.frames[index].quaternion});
let convNames=new Map(),convList=[];   // a session's name as stored (the list shows its count and star beside it)
// The open recording's sessions, listed under it in the Space tab: click to open; double-click a name to rename; the pin makes it the key
// session (the recording opens on it); × deletes it with its questions and answers. A study session shows whose requests it holds.
const SVG_PIN='<svg viewBox="0 0 24 24"><path d="M9 4h6l-1 6 3 3H7l3-3zM12 13v7"/></svg>',SVG_X='<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',SVG_ADD='<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>';
function renderSessions(){
  const ul=$('sessions');if(!ul||!agent)return;ul.replaceChildren();
  for(const c of convList.slice().reverse()){
    const li=document.createElement('li');li.className='session'+(c.id===agent.conversation?' on':'');li.title=c.name;
    li.innerHTML=`<span class="s-name"></span>${c.participant?'<span class="s-who"></span>':''}<span class="s-n">${c.questions||''}</span><button class="s-star${c.gallery_session?' on':''}" aria-label="Gallery" title="${c.gallery_session?`In the Gallery as a session: ${esc(c.gallery_session)} (click: no longer)`:'Add this session to the Gallery'}">${STAR}</button><button class="s-key${c.key?' on':''}" aria-label="Key session" title="${c.key?'Key session: the recording opens on it (click: no longer)':'Make it the key session: the recording opens on it'}">${SVG_PIN}</button><button class="s-del" aria-label="Delete session" title="Delete this session with its questions and answers">${SVG_X}</button>`;
    li.querySelector('.s-name').textContent=c.name;if(c.participant)li.querySelector('.s-who').textContent=c.participant;
    li.onclick=e=>{if(e.target.closest('button,input'))return;if(c.id!==agent.conversation)openConversation(c.id).catch(fail);};
    li.querySelector('.s-name').ondblclick=e=>{e.stopPropagation();const span=e.currentTarget,input=document.createElement('input');input.value=c.name;input.maxLength=80;span.replaceWith(input);input.focus();input.select();
      let done=false;const finish=async save=>{if(done)return;done=true;const name=input.value.trim();
        if(save&&name&&name!==c.name){try{await agentApi('/api/agent/conversations/rename',{conversation:c.id,name});}catch(err){fail(err);}}await showConversations(agent.conversation);};
      input.onkeydown=ev=>{if(ev.key==='Enter'){ev.preventDefault();finish(true);}if(ev.key==='Escape')finish(false);};input.onblur=()=>finish(true);};
    li.querySelector('.s-star').onclick=async e=>{const x=e.currentTarget;x.disabled=true;
      try{const r=await agentApi('/api/gallery/add',{conversation:c.id,whole:true});if(r.example)takeStill(r);await showConversations(agent.conversation);}catch(err){x.disabled=false;fail(err);}};
    li.querySelector('.s-key').onclick=async()=>{try{await agentApi('/api/agent/conversations/key',{conversation:c.id});await showConversations(agent.conversation);}catch(err){fail(err);}};
    li.querySelector('.s-del').onclick=async()=>{if(!confirm(`Delete the session "${c.name}" with its ${c.questions||0} question(s) and their answers? This cannot be undone.`))return;
      try{const result=await agentApi('/api/agent/conversations/delete',{conversation:c.id});
        if(c.id===agent.conversation){pause();replayFrom=null;$('tooltip').hidden=true;await openConversation(await showConversations(result.conversation));}else await showConversations(agent.conversation);}catch(err){fail(err);}};
    ul.append(li);
  }
  const add=document.createElement('li');add.className='session add';add.innerHTML=`${SVG_ADD}<span class="s-name">New session</span>`;
  add.onclick=async()=>{try{await openConversation(await showConversations((await agentApi('/api/agent/conversations',{})).id));}catch(err){fail(err);}};ul.append(add);
}
async function showConversations(select){
  const list=await agentApi('/api/agent/conversations');$('conv').innerHTML='';convNames=new Map(list.map(c=>[c.id,c.name]));convList=list;
  if(select==='@key')select=list.find(c=>c.key)?.id||store.get(convKey);   // a recording opens on its key session, else the one open last
  for(const c of list.slice().reverse())$('conv').add(new Option(`${c.name}${c.questions?` · ${c.questions}`:''}${c.starred?' ★':''}${c.rerun?' ↻':''}`,c.id));   // ★: it holds a Gallery example; ↻ (the Rerun button's arrow): a question in it was asked again in its place
  const id=list.some(c=>c.id===select)?select:list.at(-1)?.id;$('conv').value=id;renderSessions();return id;
}
async function openConversation(id){if(agent.conversation!==id){pause();replayFrom=null;}store.set(convKey,id);$('conv').value=id;viewingRoot=null;
  await agentApi('/api/agent/questions/view',{conversation:id}).catch(()=>{});   // opened: no version looked at in a history (each shows its pinned, else newest)
  await agent.setConversation(id);agent.report(userState());update();renderSessions();
  // a draft no one has typed into for a minute was left (the page reloaded while typing): dropped, as clearing the box would
  if(!EXAMPLE)for(const q of agent.questions)if(q.status==='drafting'&&q.id!==liveDraft.id&&Date.now()/1000-(q.created+(q.revisions?.at(-1)?.at||0))>60)agent.cancelDraft(q.id).catch(()=>{});}
// A Gallery example (?example=<name>&conversation=<id>; scripts/gallery.py): only the recorded camera, the player, the ask box and the
// agent log, live. It opens on the example's question (its first, when several were asked one after another), replayed from where it
// was asked; a question asked here and answered sends a still of the camera view to the Gallery (it becomes the example). Delete
// removes the conversation's latest question. Its conversation may hold other questions: they stay on the timeline, to replay.
async function exampleOpened(){
  for(let i=0;i<40&&!agent.questions.length;i++)await new Promise(r=>setTimeout(r,100));
  // its questions (tagged in their conversation; asked again: all of its own conversation's), several asked one after another
  // replayed from the first; the still is the last one's
  // (a whole session, tagged on the conversation: all its answered questions)
  const answered=agent.questions.filter(x=>x.status==='answered'),mine=answered.filter(x=>x.gallery?.name===EXAMPLE),own=mine.length?mine:answered,q=own.at(-1);
  if(!q)return;
  // an answer drawn over the camera as a page (an RGB recording) is not in the canvas: the last question's moment is shown as composed,
  // and the page is marked ready for the headless shot (scripts/gallery-still.mjs)
  if(STILL_ONLY&&rgb){pause();await at(q.t+.1);update();setTimeout(()=>{update();document.body.dataset.still='ready';},3000);return;}
  replayQuestion(own[0]);if(STILL_ONLY)replayStill={id:q.id,t:isTyped(q)?typedOf(q).t1:q.t};
}
// The still: once the replay has passed the question's moment (a typed or spoken one: its line's end), or once a question asked here
// is answered; a moment later, where it stopped.
function exampleStill(){
  if(!EXAMPLE||!agent||!session)return;
  const now=session.frames[index].t;
  if(replayStill&&!typed&&now>=replayStill.t-.002){askedHere.add(replayStill.id);replayStill=null;}
  for(const id of askedHere){const q=agent.questions.find(x=>x.id===id);
    if(!q||q.status!=='answered'||stillsSent.has(id))continue;
    stillsSent.add(id);if(playing)pause();
    setTimeout(()=>{paint();agentApi('/api/gallery/still',{conversation:agent.conversation,example:EXAMPLE,image:$('stage').toDataURL('image/jpeg',.85)}).catch(fail);},1200);}
}
if(EXAMPLE)setInterval(exampleStill,500);   // also when the page is in the background (no frames drawn then)
$('ask-delete').onclick=()=>{const q=agent&&[...agent.questions].reverse()[0];if(q)agent.deleteQuestion(q.id).catch(fail);};
async function startAgent(){
  if(EXAMPLE_ASK)agentApi('/api/agent/bridge',{}).catch(e=>console.warn('bridge',e));   // asked again by demos/gallery.mjs: its scene's bridge runs
  let command;try{const setup=await agentApi('/api/agent/command');command=setup.command;$('agent-command').textContent=command;$('agent-config-path').textContent=setup.config_path;$('editor-restart-command').textContent=setup.restart_command;$('gemini-setup-command').textContent=setup.gemini_setup_command||'';$('gemini-setup-copy').onclick=()=>navigator.clipboard.writeText(setup.gemini_setup_command||'');}catch{return;}
  agent=createConversation({sessionPath:sessionURL.pathname,onChange:()=>update(),onStatus:showAgentStatus});
  agent.setCaption($('show-caption').checked);
  if(here[0]){
    twinPanel=createTwinPanel({addRoot:$('space-add'),space:here[0],session:sessionURL.pathname,onLoad:showOutline,onDetail:showEntityDetail});twinPanel.load();
  }
  $('agent-panel').hidden=false;$('ask').hidden=false;agentTab.disabled=false;agentTab.title='';showTab(store.get('spatialTake.sideTab')||'scene');
  let id=await showConversations(params.get('conversation')||'@key');if(!id)id=await showConversations((await agentApi('/api/agent/conversations',{})).id);
  await openConversation(id);agent.start();
  if(EXAMPLE)exampleOpened();
  $('agent-copy').onclick=async()=>{await navigator.clipboard.writeText(command);const label=$('agent-copy').querySelector('span');label.textContent='Copied';setTimeout(()=>label.textContent='Copy command',1500);};
  $('conv').onchange=()=>openConversation($('conv').value).catch(fail);
  $('conv-new').onclick=async()=>{try{await openConversation(await showConversations((await agentApi('/api/agent/conversations',{})).id));}catch(e){fail(e);}};
  $('conv-delete').onclick=async()=>{
    const id=agent.conversation;if(!id)return;$('conv-delete').disabled=true;
    try{const result=await agentApi('/api/agent/conversations/delete',{conversation:id});
      pause();replayFrom=null;$('tooltip').hidden=true;
      $('conv-name').hidden=true;$('conv').hidden=false;
      await openConversation(await showConversations(result.conversation));
    }catch(e){fail(e);}finally{$('conv-delete').disabled=false;}
  };
  $('conv-export').onclick=async()=>{try{const c=await agentApi('/api/agent/conversations/export?conversation='+encodeURIComponent(agent.conversation));
    const u=URL.createObjectURL(new Blob([JSON.stringify(c,null,2)],{type:'application/json'})),a=document.createElement('a');a.href=u;a.download=`${sessionURL.pathname.split('/').at(-2)}-${c.name.replace(/[^\w\- ]+/g,'_')}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);}catch(e){fail(e);}};
  $('conv-import').onchange=async e=>{try{const data=JSON.parse(await e.target.files[0].text());e.target.value='';await openConversation(await showConversations((await agentApi('/api/agent/conversations/import',{data})).id));}catch(err){fail(err);}};
  // Rename in place: the session picker turns into a text field; Enter saves, Escape cancels.
  const endRename=async save=>{const name=$('conv-name').value.trim();$('conv-name').hidden=true;$('conv').hidden=false;
    if(save&&name&&name!==convNames.get(agent.conversation)){try{await agentApi('/api/agent/conversations/rename',{conversation:agent.conversation,name});await showConversations(agent.conversation);}catch(e){fail(e);}}};
  $('conv-rename').onclick=()=>{$('conv-name').value=convNames.get(agent.conversation)||'';$('conv').hidden=true;$('conv-name').hidden=false;$('conv-name').focus();$('conv-name').select();};
  $('conv-name').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();endRename(true);}else if(e.key==='Escape')endRename(false);};
  $('conv-name').onblur=()=>{if(!$('conv-name').hidden)endRename(true);};
}
// Status line under the question box, and one marker per question on the timeline: click to go back and replay the answer (and pick
// it: showPicked).
let markersKey='';
function showAgentStatus({connected:c,questions,responses}){
  if(c&&!connected){speech.warm();speech.prime();}   // the relay and the microphone ready before the first Space
  connected=c;
  for(const q of questions)if(q.audio)loadVoice(q.audio).catch(()=>{});
  for(const [nid,{of,how}] of replacing){const nq=questions.find(x=>x.id===nid);if(!nq||nq.status==='failed'){replacing.delete(nid);continue;}
    if(nq.status==='answered'){replacing.delete(nid);agentApi('/api/agent/questions/replay',{conversation:agent.conversation,of,new:nid,how}).catch(fail);}}   // a new version in its replay history   // ready before playback reaches its line (not fetched only then)
  const q=questions.at(-1);
  setAskStatus(q?.status==='queued'?(c?'Waiting for the agent…':'Queued: the agent is not connected (Agent tab › Copy command)'):q?.status==='running'?'Answering…':'');showTrace();
  const events=agent?.events||[];
  const key=JSON.stringify([questions.map(q=>[q.id,q.status,q.t,...spanOf(q)]),events.map(e=>[e.id,e.t])]),duration=session.frames.at(-1).t||1;if(key===markersKey)return;markersKey=key;
  const byQuestion=new Map();for(const r of responses)byQuestion.set(r.question_id,r);$('markers').innerHTML='';
  for(const q of questions){
    // a question typed while the video played is a line, from where typing began to where it was asked
    const m=document.createElement('button'),r=byQuestion.get(q.id),[t0,t1]=spanOf(q);m.className='marker'+(t1-t0>.05?' span':'');m.type='button';m.dataset.status=q.status;
    m.style.left=`${t0/duration*100}%`;if(t1-t0>.05)m.style.width=`${(t1-t0)/duration*100}%`;
    m.setAttribute('aria-label',`Question at ${q.t.toFixed(2)} s: ${q.text}`);
    if(!(t1-t0>.05))m.onmouseenter=e=>{const tip=$('tooltip'),b=m.getBoundingClientRect();tip.textContent=`${q.text}${r?` → ${r.title}`:q.status==='failed'?' (no response)':' …'} · ${q.t.toFixed(2)} s`;tip.hidden=false;tip.style.left=b.left+'px';tip.style.top=b.bottom+8+'px';};
    m.onmouseleave=()=>$('tooltip').hidden=true;
    // Replay lands where the answer appeared (after the agent's latency for live questions). Picked, it shows what can be done with
    // it; shift-click picks the questions from the one picked first to this one (one after another).
    m.dataset.id=q.id;
    m.onclick=e=>{e.stopPropagation();if(EXAMPLE&&!EXAMPLE_ASK){replayQuestion(q);return;}const order=questions.map(x=>x.id);
      if(e.shiftKey&&picked.from!=null&&order.includes(picked.from)){const a=order.indexOf(picked.from),b=order.indexOf(q.id);picked.ids=order.slice(Math.min(a,b),Math.max(a,b)+1);}
      else{picked={from:q.id,ids:[q.id],added:null};if(!isTyped(q))replayQuestion(q);}   // a line (typed or spoken) offers Replay and Rerun
      const tags=new Set(picked.ids.map(id=>questions.find(x=>x.id===id)?.gallery?.name));picked.added=tags.size===1?[...tags][0]||null:null;showPicked(questions);};   // already an example: its star is on
    m.oncontextmenu=e=>{e.preventDefault();e.stopPropagation();if(EXAMPLE&&!EXAMPLE_ASK)return;$('tooltip').hidden=true;
      if(!(picked.ids.length>1&&picked.ids.includes(q.id)))picked={from:q.id,ids:[q.id],added:null};
      const now=agent?.questions||questions,qs=picked.ids.map(id=>now.find(x=>x.id===id)).filter(Boolean);showPicked(now);questionMenu(e,qs);};   // as they are now (a star since)
    $('markers').append(m);
  }
  // a direct-manipulation command (a press on a card): a small tick where it was made; clicked, the video goes there; right-clicked, it
  // can be deleted (what it did undone from then on)
  for(const ev of events){const m=Object.assign(document.createElement('button'),{type:'button',className:'press-mark'});m.style.left=`${ev.t/duration*100}%`;
    const did=agent?.timeline?.['c'+ev.id]?.command,tip=`Pressed ${did?.action||ev.kind}${did?.effect?` → ${did.effect}`:did?'':' (not on the view)'} · ${ev.t.toFixed(2)} s`;m.setAttribute('aria-label',tip);
    m.onmouseenter=()=>{const t=$('tooltip'),b=m.getBoundingClientRect();t.textContent=tip;t.hidden=false;t.style.left=b.left+'px';t.style.top=b.bottom+8+'px';};m.onmouseleave=()=>$('tooltip').hidden=true;
    m.onclick=e=>{e.stopPropagation();pause();replayFrom=null;at(ev.t+.05).catch(fail);};
    m.oncontextmenu=e=>{e.preventDefault();e.stopPropagation();if(EXAMPLE&&!EXAMPLE_ASK)return;$('tooltip').hidden=true;closeQuestionMenu();
      const menu=Object.assign(document.createElement('div'),{id:'q-menu',className:'re-menu q-menu'});menu.setAttribute('role','menu');
      menu.append(Object.assign(document.createElement('div'),{className:'q-menu-head',textContent:tip}));
      const del=Object.assign(document.createElement('button'),{type:'button',textContent:'Delete',className:'danger'});
      del.onclick=ev2=>{ev2.stopPropagation();if(!confirm(`Delete the press "${did?.action||ev.kind}"? What it did is undone from then on.`))return;closeQuestionMenu();agent.deleteCommand(ev.id).catch(fail);};
      menu.append(del);document.body.append(menu);const r=menu.getBoundingClientRect();
      menu.style.left=Math.max(4,Math.min(e.clientX,innerWidth-r.width-4))+'px';menu.style.top=Math.max(4,e.clientY-r.height-6)+'px';};
    $('markers').append(m);}
  // a question whose shown version changed (pinned, looked at, deleted) stays picked
  picked.ids=picked.ids.map(id=>questions.some(q=>q.id===id)?id:questions.find(q=>q.history?.some(v=>v.id===id))?.id).filter(Boolean);showPicked(questions);
}
// Where a question sits on the timeline: [start, end] in seconds; a typed one from its first revision to its moment, a spoken one from
// where Space went down to where it was let go.
const spanOf=q=>{const v=q.audio?.video;return v?.t_end!=null?[v.t,Math.max(v.t,v.t_end)]:[Math.min(q.t,v?.t??Infinity,q.revisions?.[0]?.t??q.t),q.t];};
// The picked questions (src/app.mjs markers): one shows × (delete it and its answer) and ★ (add it to the Gallery); several in a row
// show ★ alone (they become one example: scripts/gallery.py add). Escape or a click elsewhere (the
// user's, not the replay's own Play) lets go.
let picked={from:null,ids:[],added:null};
const STAR='<svg viewBox="0 0 24 24"><path d="M12 2.8l2.8 5.8 6.4.9-4.6 4.5 1.1 6.3L12 17.3l-5.7 3 1.1-6.3-4.6-4.5 6.4-.9z"/></svg>';
// A question's replay history (picked on the timeline): its answers, the first and each made again (Rerun, a replay, the Gallery asking
// it again), newest first; the shown one marked. Picked, one is shown meanwhile (replayed); its pin makes it the question's best
// answer (shown, and in the Gallery; again: unpinned, the newest shown); its × deletes it (not the last). scripts/versions.py.
// how each was made: replay-audio (Rerun: the recording through speech to text and the agent again), replay-text (demos/live-replay.mjs:
// the words as recognized, typed again in their rhythm), replay-text-batch (npm run gallery: the Gallery's examples typed again, a queue)
const HOW={original:'Asked','replay-audio':'Replay audio','replay-text':'Replay text','replay-text-batch':'Replay text (batch)'};
let viewingRoot=null;   // the question whose version picked in the history is shown meanwhile (none kept once it is no longer picked)
// The question picked on the timeline (the timeline only picks; what can be done with it is here): ↻ (Replay as it happened, Replay
// text, Replay audio), add to the Gallery (★; several picked in a row: one example), delete it with its answers; then its answers.
const esc=v=>String(v??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const RE=[['replay','Replay','Replay: play it back as it happened (nothing computed again)'],
  ['text','Replay text','Replay text: its words as they came, typed again to the agent as it is now, a new answer in its history'],
  ['audio','Replay audio','Replay audio: its recording through speech to text and the agent as they are now, a new answer in its history']];
document.addEventListener('click',()=>{for(const m of document.querySelectorAll('.re-menu'))m.hidden=true;});   // a press elsewhere closes re's menu
// What can be done with the picked questions, one list for both places it is offered: the Agent tab's question actions and the menu of
// a marker right-clicked on the timeline. One question: Replay, Replay text, Replay audio, the Gallery (★; again: no longer), delete;
// several in a row: the Gallery (one example).
function questionOps(qs){
  const one=qs.length===1?qs[0]:null,ready=qs.every(q=>q.status==='answered'),ops=[];
  const tag=qs.every(q=>q.gallery&&q.gallery.name===qs[0].gallery.name)?qs[0].gallery.name:null;if(!picked.added&&tag)picked.added=tag;
  if(one)for(const [k,label,tip] of RE){const ok=k==='replay'||(k==='text'?!!one.revisions?.length:!!one.audio);
    ops.push({k,label,replay:true,tip:ok?tip:k==='audio'?'No recording: it was typed':'No typing kept: it was asked at once',disabled:!ok,
      run:()=>{if(k==='replay')replayQuestion(one);else{picked={from:null,ids:[],added:null};showPicked();(k==='text'?replayText(one):rerun(one)).catch(fail);}}});}
  const on=!!picked.added;
  ops.push({k:'star',label:on?'Remove from the Gallery':qs.length>1?`Add these ${qs.length} to the Gallery`:'Add to the Gallery',on,disabled:!ready&&!on,
    tip:on?`In the Gallery: ${picked.added} (click: no longer)`:qs.length>1?`Add these ${qs.length} questions to the Gallery as one example`:'Add to the Gallery',
    run:async()=>{const r=await agentApi('/api/gallery/add',{conversation:agent.conversation,ids:qs.map(q=>q.id)});picked.added=r.example?.name||null;await agent.sync();showPicked();if(r.example)takeStill(r);}});
  if(one)ops.push({k:'delete',label:'Delete',danger:true,tip:'Delete this question and its answers (its replay history too)',
    run:()=>{$('tooltip').hidden=true;picked={from:null,ids:[],added:null};return agentApi('/api/agent/questions/delete',{conversation:agent.conversation,id:one.id,whole:true}).then(()=>agent.sync()).then(()=>showPicked());}});
  return ops;
}
function questionActions(qs){
  const bar=$('question-actions');bar.innerHTML='';if(!qs.length)return;
  const ops=questionOps(qs),b=(html,op,cls='')=>{const x=Object.assign(document.createElement('button'),{type:'button',innerHTML:html,title:op.tip,className:'qa '+cls,disabled:!!op.disabled});x.setAttribute('aria-label',op.tip);
    x.onclick=async e=>{e.stopPropagation();x.disabled=true;try{await op.run();}catch(err){x.disabled=false;fail(err);}};bar.append(x);return x;};
  const replays=ops.filter(o=>o.replay);
  if(replays.length){const menu=Object.assign(document.createElement('div'),{className:'re-menu',hidden:true});
    const re=Object.assign(document.createElement('button'),{type:'button',textContent:'↻',title:'Replay options',className:'qa re'});re.setAttribute('aria-label','Replay options');re.onclick=e=>{e.stopPropagation();menu.hidden=!menu.hidden;};bar.append(re);
    for(const o of replays){const x=Object.assign(document.createElement('button'),{type:'button',textContent:o.label,title:o.tip,disabled:o.disabled});x.onclick=e=>{e.stopPropagation();menu.hidden=true;o.run();};menu.append(x);}
    bar.append(menu);}
  const star=ops.find(o=>o.k==='star');b(STAR,star,'star').classList.toggle('on',star.on);
  const del=ops.find(o=>o.k==='delete');if(del)b('<svg viewBox="0 0 10 10"><path d="M2.5 2.5l5 5M7.5 2.5l-5 5"/></svg>',del);
}
// A marker right-clicked: its question picked (not replayed) and what can be done with it in a menu at the pointer (a question of the run
// picked with shift: the run). Delete asks first. A click elsewhere, Escape or scrolling closes it.
function questionMenu(e,qs){
  closeQuestionMenu();const ops=questionOps(qs),menu=Object.assign(document.createElement('div'),{id:'q-menu',className:'re-menu q-menu'});menu.setAttribute('role','menu');
  const head=Object.assign(document.createElement('div'),{className:'q-menu-head',textContent:qs.length>1?`${qs.length} questions`:qs[0].text});menu.append(head);
  ops.forEach((o,i)=>{if(i&&o.replay!==ops[i-1].replay)menu.append(Object.assign(document.createElement('hr'),{}));
    const x=Object.assign(document.createElement('button'),{type:'button',textContent:o.label,title:o.tip,disabled:!!o.disabled,className:o.danger?'danger':''});x.setAttribute('role','menuitem');
    x.onclick=async ev=>{ev.stopPropagation();if(o.danger&&!confirm(`Delete "${qs[0].text}" and its answers (its replay history too)? This cannot be undone.`))return;closeQuestionMenu();try{await o.run();}catch(err){fail(err);}};menu.append(x);});
  document.body.append(menu);const r=menu.getBoundingClientRect();
  menu.style.left=Math.max(4,Math.min(e.clientX,innerWidth-r.width-4))+'px';menu.style.top=Math.max(4,e.clientY-r.height-6>4?e.clientY-r.height-6:e.clientY+6)+'px';   // above the pointer: the timeline is at the bottom
}
function closeQuestionMenu(){$('q-menu')?.remove();}
addEventListener('pointerdown',e=>{if(!e.target.closest?.('#q-menu'))closeQuestionMenu();},true);
addEventListener('keydown',e=>{if(e.key==='Escape')closeQuestionMenu();});addEventListener('wheel',closeQuestionMenu,{passive:true});
function showHistory(qs){
  const q=qs.length===1?qs[0]:null,sec=$('history-sec'),list=$('history');sec.hidden=!qs.length;questionActions(qs);
  $('question-title').textContent=q?(q.history?.find(h=>h.how==='original')?.label||q.label||'Question'):qs.length?`${qs.length} questions`:'';$('history-head').hidden=!q;list.hidden=!q;
  if(viewingRoot!=null&&(q?.root??q?.id)!==viewingRoot){const root=viewingRoot;viewingRoot=null;agentApi('/api/agent/questions/view',{conversation:agent.conversation,root}).then(()=>agent.sync()).catch(()=>{});}
  if(!q)return;
  const vs=(q.history||[{id:q.id,label:q.label,how:'original',created:q.created,status:q.status,pinned:false,shown:true}]).slice().reverse();
  const when=t=>t?new Date(t*1000).toLocaleString([], {month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}):'';
  const icon={pin:'<svg viewBox="0 0 16 16"><path d="M6 2h4l-.5 4 2.5 2.5H4L6.5 6zM8 8.5V14"/></svg>',del:'<svg viewBox="0 0 10 10"><path d="M2.5 2.5l5 5M7.5 2.5l-5 5"/></svg>'};
  list.className='hist';list.innerHTML='';
  for(const v of vs){const li=document.createElement('li');li.classList.toggle('shown',v.shown);li.dataset.id=v.id;
    li.innerHTML=`<span class="what">${HOW[v.how]||v.how} · ${when(v.created)}<small>${[v.title,v.status!=='answered'?v.status:'',v.asr?`${v.asr.split==='meaning'?'split by meaning':'split on silence'}${v.asr.fillers==='removed'?', fillers removed':''}${v.asr.compute==='final'?', computed once final':''}`:''].filter(Boolean).map(esc).join(' · ')||'&nbsp;'}</small></span>`;
    const b=(html,label,run,on=false,disabled=false)=>{const x=Object.assign(document.createElement('button'),{type:'button',innerHTML:html,title:label,disabled});x.classList.toggle('on',on);x.setAttribute('aria-label',label);x.onclick=e=>{e.stopPropagation();run();};li.append(x);};
    b(icon.pin,v.pinned?'Pinned as the best answer: unpin':'Pin as the best answer',()=>agentApi('/api/agent/questions/pin',{conversation:agent.conversation,id:v.id}).then(()=>agent.sync()).then(()=>showPicked()).catch(fail),v.pinned);
    b(icon.del,'Delete this answer',()=>agentApi('/api/agent/questions/delete',{conversation:agent.conversation,id:v.id}).then(()=>agent.sync()).then(()=>showPicked()).catch(fail),false,vs.length<2);
    li.onclick=()=>(viewingRoot=q.root??q.id,agentApi('/api/agent/questions/view',{conversation:agent.conversation,id:v.id})).then(()=>agent.sync()).then(()=>{const now=agent.questions.find(x=>x.id===v.id);if(now){picked={from:now.id,ids:[now.id],added:null};replayQuestion(now);}}).catch(fail);
    list.append(li);}
  showReview(q);
}
// A study request picked: what the participant designed for it (their words, sketch and voice) beside what the composer made of it (the
// version shown: its reply, components and task_state_patch), to compare.
function showReview(q){
  const box=$('review'),st=q?.study,resp=q&&agent.responses.find(r=>r.question_id===q.id),ir=resp?.composition;box.hidden=!st&&!ir;if(box.hidden)return;
  const key=`${q.id}:${resp?.id}`;if(box.dataset.key===key)return;box.dataset.key=key;   // drawn again only when it changes (a voice playing goes on)
  const file=p=>new URL(p,sessionURL).href,d=st?.design,clips=a=>(a||[]).map(c=>`<audio controls preload="none" src="${esc(file(c.file))}"></audio>`).join('');
  const design=st?`<div><h4>Participant's design · ${esc(st.participant)}${st.valid===false?' · invalid':''}</h4>
    ${d?.description?`<p>${esc(d.description)}</p>`:'<p class="muted">No design.</p>'}${clips(d?.audio?.description)}
    ${Object.entries(d?.answers||{}).map(([k,v],n)=>`<div class="qa-pair"><b>${esc(k)}</b><p>${esc(v)}</p>${clips(Object.values(d?.audio?.answers||{})[n])}</div>`).join('')}
    ${d?.sketch?`<img src="${esc(file(d.sketch))}" alt="The participant's sketch">`:''}
    ${st.answer?`<div class="qa-pair"><b>Study agent's answer</b><p>${esc(st.answer)}</p></div>`:''}</div>`:'';
  const comps=ir?.components||[],patch=ir?.task_state_patch;
  const system=ir?`<div><h4>System · Spatial IR${q.latency?` · ${q.latency} s`:''}</h4>
    <p><b>${esc(ir.reply?.title||'')}</b> ${esc(ir.reply?.text||'')}</p>
    ${comps.map(c=>`<div class="ir-row"><code>${esc(c.op)} ${esc(c.primitive)} @${esc(c.placement)}${c.visual_ref?` · box@${c.visual_ref.frame_ts/1000}s`:''}</code><span>${esc(c.title||'')}${c.items?.length?` · ${c.items.length} items`:''}${c.actions?.length?` · ${c.actions.map(a=>a.label).map(esc).join(', ')}`:''}</span></div>`).join('')||'<p class="muted">No components: the reply alone.</p>'}
    ${patch&&(patch.active_task||patch.stage||patch.subgoals?.length)?`<p class="muted">task: ${esc([patch.active_task,patch.stage,patch.subgoals?.map(g=>`${g.label} (${g.status})`).join(', ')].filter(Boolean).join(' · '))}</p>`:''}
    ${resp.composer?.dropped?.length?`<p class="muted">dropped: ${esc(resp.composer.dropped.join('; '))}</p>`:''}
    <details><summary>IR</summary><pre>${esc(JSON.stringify(ir,null,1))}</pre></details></div>`:'<p class="muted">Not composed yet.</p>';
  box.innerHTML=design+system;
}
function showPicked(questions=agent?.questions||[]){
  const root=$('markers'),duration=session.frames.at(-1).t||1;root.querySelector('.marker-actions')?.remove();root.querySelector('.marker-range')?.remove();
  for(const m of root.querySelectorAll('.marker'))m.setAttribute('aria-pressed',String(picked.ids.includes(Number(m.dataset.id))));
  const qs=picked.ids.map(id=>questions.find(q=>q.id===id)).filter(Boolean);
  if(!EXAMPLE){const was=$('history-sec').hidden;showHistory(qs);if(qs.length&&was)showTab('agent');}
  if(!qs.length)return;
  const x0=spanOf(qs[0])[0]/duration*100,x1=spanOf(qs.at(-1))[1]/duration*100;
  if(qs.length>1||x1-x0>.01)root.append(Object.assign(document.createElement('div'),{className:'marker-range',style:`left:${x0}%;width:${x1-x0}%`}));
}
// A new example's still: its replay in a hidden example view (?still=1, as `npm run gallery -- --stills`), which sends it.
function takeStill({example,conversation}){
  if(rgb){agentApi('/api/gallery/shoot',{conversation,example:example.name}).catch(fail);return;}   // drawn as a page: shot headless
  const f=Object.assign(document.createElement('iframe'),{src:`?${new URLSearchParams({session:sessionURL.pathname,conversation,example:example.name,still:'1'})}`,title:'still',tabIndex:-1});
  Object.assign(f.style,{position:'fixed',left:'-4000px',top:'0',width:'1920px',height:'1080px',border:'0',pointerEvents:'none'});f.setAttribute('aria-hidden','true');document.body.append(f);
  const end=Date.now()+120000,poll=setInterval(async()=>{let done=Date.now()>end;
    try{done||=!!(await agentApi('/api/gallery')).examples.find(e=>e.name===example.name)?.still;}catch{}if(done){clearInterval(poll);f.remove();}},2000);
}
document.addEventListener('click',e=>{if(e.isTrusted&&picked.ids.length&&!e.target.closest?.('#markers,#history-sec')){picked={from:null,ids:[],added:null};showPicked();}});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&picked.ids.length&&!e.target.closest?.('input,textarea')){picked={from:null,ids:[],added:null};showPicked();}});
// The agent log under the camera or the twin: the focused question's work (its trace, live while it answers, stored for replay) and its
// answers as text. ?present=1 shows only the recorded camera and the log (for recording demos).
// The handle between the recorded camera and the 3D scene: drag (or arrow keys) to set how the width is split; remembered.
{const views=$('views'),handle=$('views-splitter'),KEY='spatial-take:views-split-2';   // -2: the twin narrower by default (.62 to the camera)
  const set=f=>{f=Math.min(.8,Math.max(.2,f));views.style.setProperty('--split-l',`${f}fr`);views.style.setProperty('--split-r',`${1-f}fr`);handle.setAttribute('aria-valuenow',String(Math.round(f*100)));dispatchEvent(new Event('resize'));return f;};
  let split=.62;try{split=+localStorage.getItem(KEY)||.62;}catch{}set(split);
  const save=()=>{try{localStorage.setItem(KEY,String(split));}catch{}};
  handle.addEventListener('pointerdown',e=>{handle.setPointerCapture(e.pointerId);handle.classList.add('dragging');e.preventDefault();});
  handle.addEventListener('pointermove',e=>{if(!handle.hasPointerCapture(e.pointerId))return;const r=views.getBoundingClientRect();split=set((e.clientX-r.left)/r.width);});
  const end=e=>{if(handle.hasPointerCapture?.(e.pointerId))handle.releasePointerCapture(e.pointerId);handle.classList.remove('dragging');save();};
  handle.addEventListener('pointerup',end);handle.addEventListener('pointercancel',end);
  handle.addEventListener('keydown',e=>{const d=e.key==='ArrowLeft'?-.02:e.key==='ArrowRight'?.02:0;if(!d)return;e.preventDefault();split=set(split+d);save();});
  handle.addEventListener('dblclick',()=>{split=set(.62);save();});}
// The side panel's width: the line between it and the views is dragged (it keeps at least SIDE_MIN, at most half the window).
{const main=document.querySelector('main'),handle=$('side-splitter'),KEY='gsui:side-width',SIDE_MIN=260,SIDE_W=280;
  const set=w=>{w=Math.round(Math.min(Math.max(SIDE_MIN,innerWidth*.5),Math.max(SIDE_MIN,w)));main.style.setProperty('--side-w',w+'px');handle.setAttribute('aria-valuenow',String(w));dispatchEvent(new Event('resize'));return w;};
  let width=SIDE_W;try{width=+localStorage.getItem(KEY)||SIDE_W;}catch{}width=set(width);
  const save=()=>{try{localStorage.setItem(KEY,String(width));}catch{}};
  handle.addEventListener('pointerdown',e=>{handle.setPointerCapture(e.pointerId);handle.classList.add('dragging');e.preventDefault();});
  handle.addEventListener('pointermove',e=>{if(!handle.hasPointerCapture(e.pointerId))return;width=set(innerWidth-e.clientX-6);});
  const end=e=>{if(handle.hasPointerCapture?.(e.pointerId))handle.releasePointerCapture(e.pointerId);handle.classList.remove('dragging');save();};
  handle.addEventListener('pointerup',end);handle.addEventListener('pointercancel',end);
  handle.addEventListener('keydown',e=>{const d=e.key==='ArrowLeft'?20:e.key==='ArrowRight'?-20:0;if(!d)return;e.preventDefault();width=set(width+d);save();});
  handle.addEventListener('dblclick',()=>{width=set(SIDE_W);save();});}
if(params.get('present'))document.body.classList.add('present');
// The agent log (Log | Pipeline): under the digital twin by default, or under the recorded camera; its grip drags it from one to the
// other (the column under the pointer is outlined), Enter or Space on the grip swaps it; remembered. The presentation and example views
// keep it under the camera, where their layout puts it.
{const log=$('agent-log'),grip=$('agent-log-grip'),KEY='spatial-take:agent-log',fixed=document.body.classList.contains('present');
  const col=k=>$(k==='twin'?'twin-col':'camera-col'),put=k=>{if(k==='twin')col('twin').append(log);else $('ask-status').after(log);};
  const remember=k=>{put(k);try{localStorage.setItem(KEY,k);}catch{}dispatchEvent(new Event('resize'));};
  let where='twin';try{where=localStorage.getItem(KEY)||'twin';}catch{}if(!fixed)put(where);
  let drag=null;const over=e=>['twin','camera'].find(k=>{const r=col(k).getBoundingClientRect();return e.clientX>=r.left&&e.clientX<=r.right;})||null;
  const mark=k=>{for(const c of ['twin','camera'])col(c).classList.toggle('log-drop',c===k);};
  grip.addEventListener('pointerdown',e=>{if(fixed||e.button)return;grip.setPointerCapture(e.pointerId);drag={to:null};document.body.classList.add('log-dragging');log.classList.add('lifted');e.preventDefault();});
  grip.addEventListener('pointermove',e=>{if(!drag)return;const k=over(e);if(k!==drag.to){drag.to=k;mark(k);}});
  const end=()=>{if(!drag)return;const k=drag.to;drag=null;mark(null);document.body.classList.remove('log-dragging');log.classList.remove('lifted');if(k)remember(k);};
  grip.addEventListener('pointerup',end);grip.addEventListener('pointercancel',end);
  grip.addEventListener('keydown',e=>{if(fixed||(e.key!=='Enter'&&e.key!==' '))return;e.preventDefault();remember(log.parentElement===col('twin')?'camera':'twin');});}
// The line above the agent log sizes what is above it in its column, dragged up or down (double-click: back to its own size),
// remembered per column: the digital twin's height, or the recorded camera's size at its own aspect.
{const line=$('log-divider'),log=$('agent-log'),KEY='spatial-take:above-log:';
  const inTwin=()=>log.parentElement?.id==='twin-col',above=()=>$(inTwin()?'twin':'stage');
  function size(h){const el=above();
    if(h==null){el.style.removeProperty('height');el.style.removeProperty('aspect-ratio');el.style.removeProperty('width');el.style.removeProperty('margin');}
    else if(inTwin()){el.style.aspectRatio='auto';el.style.height=h+'px';}
    else{const aspect=el.width/el.height||4/3,w=Math.min(el.parentElement.clientWidth,h*aspect);el.style.width=w+'px';el.style.height=w/aspect+'px';el.style.margin='0 auto';}
    dispatchEvent(new Event('resize'));}
  const saved=()=>{try{const v=+localStorage.getItem(KEY+(inTwin()?'twin':'camera'));return v>0?v:null;}catch{return null;}};
  const apply=()=>{for(const id of ['twin','stage']){const el=$(id);el.style.removeProperty('height');el.style.removeProperty('aspect-ratio');el.style.removeProperty('width');el.style.removeProperty('margin');}size(saved());};
  if(!document.body.classList.contains('present')){apply();new MutationObserver(apply).observe($('twin-col'),{childList:true});}
  let drag=null;
  line.addEventListener('pointerdown',e=>{if(e.button)return;line.setPointerCapture(e.pointerId);drag={y:e.clientY,h:above().getBoundingClientRect().height};line.classList.add('dragging');e.preventDefault();});
  line.addEventListener('pointermove',e=>{if(!drag)return;size(Math.max(140,Math.min(innerHeight*.85,drag.h+e.clientY-drag.y)));});
  const end=()=>{if(!drag)return;drag=null;line.classList.remove('dragging');try{localStorage.setItem(KEY+(inTwin()?'twin':'camera'),String(Math.round(above().getBoundingClientRect().height)));}catch{}};
  line.addEventListener('pointerup',end);line.addEventListener('pointercancel',end);
  line.addEventListener('dblclick',()=>{try{localStorage.removeItem(KEY+(inTwin()?'twin':'camera'));}catch{}size(null);});
  line.addEventListener('keydown',e=>{const d=e.key==='ArrowUp'?-20:e.key==='ArrowDown'?20:0;if(!d)return;e.preventDefault();const h=Math.max(140,above().getBoundingClientRect().height+d);size(h);try{localStorage.setItem(KEY+(inTwin()?'twin':'camera'),String(Math.round(h)));}catch{}});}
// The question in focus: the one replayed as it happened, else one being asked or answered now, else the latest asked by now.
let traceKey='';
function showTrace(){
  const now=session?session.frames[index].t:0,qs=agent?.questions||[],ty=agent?.typing;
  const open=qs.at(-1)&&['drafting','queued','running'].includes(qs.at(-1).status)?qs.at(-1):null;
  const q=(ty&&qs.find(x=>x.id===ty.id))||open||qs.filter(x=>x.t<=now+.002).sort((a,b)=>a.t-b.t).at(-1)||null;
  const answers=q?agent.answersOf(q.id):[];
  const tail=!q?'':q.status==='running'?`answering… ${Math.max(0,Math.round(Date.now()/1000-q.started))} s`:q.status==='failed'?`no response: ${q.message||''}`:q.duration!=null?`${q.duration.toFixed(1)} s`:q.status==='queued'?'queued':'';
  const key=JSON.stringify([q?.id,q?.text,q?.trace?.length,q?.status,tail,answers.map(r=>[r.id,r.title,r.body])]);if(key===traceKey)return;traceKey=key;
  const line=(cls,text)=>Object.assign(document.createElement('div'),{className:cls,textContent:text});
  $('trace').replaceChildren(...(q?[line('trace-question',q.text),
    ...(q.trace||[]).map(s=>line('trace-'+s.kind,s.kind==='reasoning'?`∴ ${s.text}`:s.kind==='tool'?`· ${s.tool}${s.text?'  '+s.text:''}`:s.kind==='error'?`✗ ${s.tool?s.tool+': ':''}${s.text}`:`→ ${s.text}`)),
    ...answers.map(r=>line('trace-answer',[r.title,r.body].filter(Boolean).join(' · '))),line('trace-tail',tail)]:[]));
}
setInterval(()=>{if(agent?.questions.some(q=>q.status==='running'))showTrace();},1000);
let askStatus='';
function setAskStatus(text){if(text!==askStatus){askStatus=text;$('ask-status').textContent=text;}}
$('ask').onsubmit=async e=>{e.preventDefault();const text=$('ask-input').value.trim();if(!text||!agent)return;
  try{const sel=computeSelection()?.selected||null;let q;
    if(liveDraft.id!=null||liveDraft.chain){await liveDraft.chain;q=liveDraft.id!=null?await agent.askDraft(liveDraft.id,text):null;}   // the draft, asked as typed
    q||=await agent.ask(index,session.frames[index].t,text,{selection:sel});
    endDraft();$('ask-input').value='';if(EXAMPLE)askedHere.add(q.id);
    // a spoken question keeps what was said (its recording, in the space only)
    if(spokenAudio){const a=spokenAudio;spokenAudio=null;agent.setAudio(q.id,a.wav,a.started,null,a.asr).catch(err=>{$('ask-status').textContent='Recording not kept: '+err.message;});}
  }catch(err){$('ask-status').textContent='Error: '+err.message;}};
// Answer while typing (the button beside the box; design doc 12): each revision the break detector sends (a finished word, a pause in
// the user's own rhythm: src/live-input.mjs) is a revision of one draft question, answered as it comes; Enter asks it, clearing the box
// drops it. The video stays where it is while typing.
let liveMode=pref('ask-live','off')==='on';const liveDraft={id:null,chain:null};let said='';   // typed while answered: what was typed so far (said, never taken back)
// a revision of the draft: typed (src/live-input.mjs) or spoken (below)
// utterances: a spoken one's sentences as speech to text cut them; a typed one has none
function revise(text,pause,utterances=null){if(!agent)return;const sel=computeSelection()?.selected||null;
  liveDraft.chain=(liveDraft.chain||Promise.resolve()).then(()=>agent.draft(liveDraft.id,index,session.frames[index].t,text,pause,{selection:sel,...(utterances?{utterances}:{})}))
    .then(q=>{liveDraft.id=q.id;}).catch(err=>{$('ask-status').textContent='Error: '+err.message;});}
const breaks=createBreaks({onRevision:(text,pause)=>revise(text,pause)});
// Speech to text (the microphone in the ask box; src/speech-input.mjs, Doubao through scripts/asr-relay.mjs): the text fills the box as it
// is recognised. With Answer while typing on, the spoken words are revisions like typed ones: the text whenever it has grown (at most
// every SPEECH_GAP ms), a pause each time a sentence becomes final (the speaker stopped), and pressed again it stops and asks it.
// Without that mode the microphone only writes into the box: nothing is sent until the user asks (Enter or the Ask button).
const SPEECH_GAP=300;let spoken={text:'',at:0,definite:0},spokenAudio=null;
const speech=createSpeech({options:()=>speechOptions(uiSettings),
  onText({text,utterances}){$('ask-input').value=text;drawSpeech();if(!liveMode||!text.trim())return;
    // a sentence that became final is a pause even when its words did not change (the draft and the text are written on a pause);
    // Input › Speech › Compute a sentence once it is final: only final sentences are sent (src/live-input.mjs spokenRevision)
    const now=performance.now(),r=spokenRevision({text,utterances},spoken,{onFinal:uiSettings.speech.onFinal,gap:SPEECH_GAP,now});
    if(r?.text){spoken={text:r.text,at:now,definite:r.definite};revise(r.text,r.pause,r.utterances);}},
  onError(m){$('ask-status').textContent='Speech: '+m;}});
function showMic(on){$('ask-mic').setAttribute('aria-pressed',String(on));$('ask-mic').title=on?(liveMode?'Stop and ask':'Stop: the words stay in the box'):'Speak the question';}
$('ask-mic').onclick=async()=>{
  if(speech.active){showMic(false);const text=(await speech.stop()).trim();$('ask-input').value=text;spokenAudio=text?speech.recording:null;if(text&&liveMode)$('ask').requestSubmit();else $('ask-input').focus();return;}
  try{spoken={text:'',at:0,definite:0};$('ask-status').textContent='';showMic(true);await speech.start();}
  catch(e){showMic(false);await speech.stop().catch(()=>{});$('ask-status').textContent='Speech: '+e.message;}};
// Space: a tap plays or pauses; held, it speaks a question with Answer while typing on. What is heard is kept from the moment it goes
// down (a tap is then dropped); held HOLD_MS, the ask row becomes the words as they are said. Let go,
// the question is finished there (no send step: the video goes on), with its recording; the row is the ask box again, empty.
const HOLD_MS=250,TAIL_MS=800;let spaceHold=null;   // TAIL_MS: heard on after Space is let go (the last word is often still being said)
// the microphone is open only while the editor is in view
document.addEventListener('visibilitychange',()=>{if(document.hidden)speech.release();else if(connected)speech.prime();});
function listenWithSpace(h){if(!agent||speech.active)return;   // still hearing the last one's end: this press is a tap
  h.listening=true;h.mark={t:session.frames[index].t,at:Date.now()};liveMode=true;spoken={text:'',at:0,definite:0};$('ask-input').value='';
  speech.start().catch(async e=>{if(spaceHold!==h)return;$('ask-status').textContent='Speech: '+e.message;});}
function holdingSpace(){const h=spaceHold;if(!h?.listening)return;h.speaking=true;$('ask-status').textContent='';showLive();showMic(true);showSpeaking(true);}
document.addEventListener('keyup',async e=>{
  if(e.code!=='Space'||!spaceHold)return;e.preventDefault();const h=spaceHold;spaceHold=null;clearTimeout(h.timer);
  if(h.mark)h.mark.end={t:session.frames[index].t,at:Date.now(),rate:playing?speed:0};   // let go: where the line ends, and how the video went on
  if(!h.speaking){if(h.listening){await speech.stop().catch(()=>{});liveMode=h.wasLive;dropDraft();$('ask-input').value='';}$('play').click();return;}
  await new Promise(r=>setTimeout(r,TAIL_MS));
  showSpeaking(false);showMic(false);const text=(await speech.stop()).trim(),recording=speech.recording;liveMode=h.wasLive;showLive();
  $('ask-input').value='';if(text)askSpoken(text,recording,h.mark);else dropDraft();});
// A spoken question finished as said: the draft asked (or asked anew if no revision went), its recording kept; nothing held or shown.
async function askSpoken(text,recording,mark=null,of=null){   // of: the question whose recording this is (Replay audio)
  try{await liveDraft.chain;const q=liveDraft.id!=null?await agent.askDraft(liveDraft.id,text)
      :await agent.ask(index,session.frames[index].t,text,{selection:computeSelection()?.selected||null});
    endDraft();if(EXAMPLE)askedHere.add(q.id);if(recording)await agent.setAudio(q.id,of!=null?null:recording.wav,recording.started,mark,recording.asr,of);return q;}
  catch(err){$('ask-status').textContent='Error: '+err.message;return null;}}
// The words being said, their end in view; the same row replays with a typed or spoken question's line: its words as they were at
// that moment (showReplayedWords).
let speaking=false,rowKey='';
function showSpeaking(on){speaking=on;showRow(on);if(on)drawSpeech();}
function showRow(on){document.body.classList.toggle('speaking',on);$('ask-speech').hidden=!on;if(!on)rowKey='';}
function drawSpeech(){if(speaking)drawWords($('ask-input').value);}
function drawWords(text){
  if(text===rowKey)return;rowKey=text;const el=$('ask-speech');el.textContent=text;
  // left-aligned and wrapped, growing to five lines; longer, its end is kept in view (the lines above fade out)
  el.classList.toggle('over',el.scrollHeight>el.clientHeight+1);el.scrollTop=el.scrollHeight;}
function showReplayedWords(){
  if(speaking)return;const ty=agent?.typing,q=ty&&agent.questions.find(x=>x.id===ty.id);
  if(!q){if(!$('ask-speech').hidden)showRow(false);return;}
  if($('ask-speech').hidden)showRow(true);drawWords(typedText(q,ty.e));}
function endDraft(){breaks.reset();liveDraft.id=null;liveDraft.chain=null;said='';setTimeout(showDrop);}
async function dropDraft(){const id=(await liveDraft.chain?.catch(()=>{}),liveDraft.id);endDraft();if(id!=null)agent?.cancelDraft(id).catch(fail);}
function showLive(){$('ask-live').setAttribute('aria-pressed',String(liveMode));document.body.classList.toggle('live-on',liveMode);fitHalo();}
// the halo stands behind the recorded camera, its size and place (src/../index.html #live-halo)
// it is the whole left column's edge, glowing in from it (the column is the user's view: camera, timeline, ask box)
function fitHalo(){const h=$('live-halo'),full=document.body.classList.contains('camera-full');   // to the line beside it (half the handle's width)
  Object.assign(h.style,full?{left:'4px',top:'4px',width:'calc(100% - 8px)',height:'calc(100% - 8px)'}:{left:'0',top:'0',width:'calc(100% + 6px)',height:'100%'});}   // full: inside the window's frame (3 px in, 1 px line)
new ResizeObserver(fitHalo).observe($('stage'));addEventListener('resize',fitHalo);showLive();
// leaving the mode with a question typed asks it (kept, as Enter would); with the box empty there is nothing to keep
$('ask-live').onclick=()=>{liveMode=!liveMode;keep('ask-live',liveMode?'on':'off');showLive();setTimeout(showDrop);
  if(!liveMode){if((liveDraft.id!=null||liveDraft.chain)&&$('ask-input').value.trim())$('ask').requestSubmit();else dropDraft();}
  else{said=$('ask-input').value;if(said.trim())breaks.feed(said);}$('ask-input').focus();};
// Typed while answered, the box only grows at its end: what was typed was said (src/live-input.mjs appendOnly). The caret stays at the
// end; deleting, undoing, replacing and selecting do nothing. Spoken words fill the box on their own (the microphone), so this is typing only.
const streaming=()=>liveMode&&!speech.active,
  // typed while answered, nothing can be taken back, so the question as a whole can be discarded (⊘ in the box): never asked, its
  // draft and what it showed gone (the server deletes it; the bridge, finding it gone, drops its work)
  showDrop=()=>{$('ask-drop').hidden=!(streaming()&&$('ask-input').value.trim());},toEnd=()=>{const el=$('ask-input'),n=el.value.length;if(streaming()&&(el.selectionStart!==n||el.selectionEnd!==n))el.setSelectionRange(n,n);};
$('ask-input').addEventListener('beforeinput',e=>{if(streaming()&&!adds(e.inputType))e.preventDefault();else toEnd();});
$('ask-input').addEventListener('keydown',e=>{if(streaming()&&/^(Arrow(Left|Up|Down)|Home|PageUp|PageDown)$/.test(e.key))e.preventDefault();});
for(const ev of ['select','mouseup','focus','click'])$('ask-input').addEventListener(ev,()=>setTimeout(toEnd));
document.addEventListener('selectionchange',()=>{if(document.activeElement===$('ask-input'))toEnd();});
$('ask-drop').onclick=e=>{e.preventDefault();dropDraft();$('ask-input').value='';said='';showDrop();$('ask-input').focus();};
$('ask-input').addEventListener('input',()=>{let v=$('ask-input').value;if(!v.trim())spokenAudio=null;showDrop();if(!liveMode)return;
  if(streaming()){const kept=appendOnly(said,v);if(kept!==v){$('ask-input').value=v=kept;toEnd();}said=v;}
  if(!v.trim()){dropDraft();return;}breaks.feed(v);});
function fail(e){$('status').textContent='Error: '+e.message;console.error(e);}
async function sessionLoadError(status){
  if(status!==404)return Error(`Could not load recording (HTTP ${status}). Try reloading the page.`);
  await loadSpaces();
  const sp=spaceData.spaces.find(s=>s.name===here[0]);
  const recordings=sp?sp.scenarios:spaceData.spaces.flatMap(s=>s.scenarios);
  const message=`Recording “${here[1]||sessionURL.pathname}” is no longer available at this address. ${recordings.length?'Open an available recording below or choose one under Recordings.':'Choose a scene and add a recording under Recordings.'}`;
  const recovery=$('session-recovery');recovery.replaceChildren();
  for(const sc of recordings){
    const link=document.createElement('a'),url=new URL(location.href);url.searchParams.set('session',sc.session);url.searchParams.delete('placement');
    link.href=url.href;link.className='btn';link.textContent=`Open ${sc.label}`;recovery.append(link);
  }
  recovery.hidden=!recordings.length;
  return Error(message);
}
try{const res=await fetch(sessionURL);if(!res.ok)throw await sessionLoadError(res.status);session=await res.json();if(session.version!==1||!session.frames.length)throw Error('Unsupported/empty session');
// An RGB-only video (scripts/recording_video.py): no poses (the camera stays at the origin), no scan, depth or hands; the Digital Twin steps aside.
if(session.kind==='rgb-video'){rgb=createRgbVideo({session,sessionPath:sessionURL.pathname});$('task-state').hidden=false;showStudyTests($('study-tests'),sessionURL.pathname);
  // the Stage 1 apparatus's display: the GenUI core's layout in 2D over the recorded camera (src/apparatus/rgb-2d/display.mjs); a
  // Replica's picture is cut from the frame its question's composer was shown
  realizer=createRealizer({host:$('camera-col'),stage:$('stage'),frameURL:(id,t)=>{const u=new URL('/api/agent/frame',location.href);u.searchParams.set('session',sessionURL.pathname);u.searchParams.set('question_id',id);u.searchParams.set('t',t);u.searchParams.set('width',640);return u.href;},
    floorURL:t=>{const u=new URL('/api/agent/floor',location.href);u.searchParams.set('session',sessionURL.pathname);u.searchParams.set('t',t);return u.href;},
    trackURL:(t,box,seconds)=>{const u=new URL('/api/agent/track',location.href);u.searchParams.set('session',sessionURL.pathname);u.searchParams.set('frame_t',t);u.searchParams.set('box',box.join(','));u.searchParams.set('seconds',seconds);return u.href;},onTrack:()=>update(),
    // a direct-manipulation command at this moment: the core carries it out (src/genui/interaction.mjs), no question asked
    onCommand:EXAMPLE&&!EXAMPLE_ASK?null:async cmd=>{try{await agent.command(index,{...cmd,t:session.frames[index].t});}
      catch(err){$('ask-status').textContent='Error: '+err.message;}finally{realizer.clearPressed();update();}}});
  $('ir-labels').checked=pref('ir-labels','on')!=='off';realizer.setDebug($('ir-labels').checked);
  $('ir-labels').onchange=()=>{keep('ir-labels',$('ir-labels').checked?'on':'off');realizer.setDebug($('ir-labels').checked);update();};for(const f of session.frames){f.position=[0,0,0];f.quaternion=[0,0,0,1];}document.body.classList.add('rgb');
  $('video-sound').checked=pref('video-sound','on')!=='off';rgb.setSound($('video-sound').checked);
  $('video-sound').onchange=()=>{keep('video-sound',$('video-sound').checked?'on':'off');rgb.setSound($('video-sound').checked);};}renderer.setSize(session.intrinsics.width,session.intrinsics.height,false);$('timeline').max=session.frames.at(-1).t;
// The scenario's frames move into the space's coordinates (toSpace, row-major 4x4, from scripts/register_scenario.py). The room is the
// space scan (complete, maybe stale) plus this recording's own mesh (current, with holes); both occlude and both can be shown.
let space=null;try{const r=await fetch(spaceURL);if(r.ok)space=await r.json();}catch{}
toSpace=session.toSpace?new THREE.Matrix4().set(...session.toSpace):null;
for(const f of session.frames)f.raw={position:[...f.position],quaternion:[...f.quaternion]};   // the recording's own poses (fine-tuning re-applies toSpace)
if(toSpace)for(const f of session.frames){const p=new THREE.Vector3(),q=new THREE.Quaternion(),sc=new THREE.Vector3();
  new THREE.Matrix4().compose(new THREE.Vector3(...f.position),new THREE.Quaternion(...f.quaternion),new THREE.Vector3(1,1,1)).premultiply(toSpace).decompose(p,q,sc);f.position=p.toArray();f.quaternion=q.toArray();}
twin.setSession(session);
roomParts=new THREE.Group();roomParts.userData.parts={};
if(space?.scan?.mesh&&toSpace){const g=(await loader.loadAsync(new URL(space.scan.mesh,spaceURL).href)).scene;g.name='space-scan';roomParts.add(g);roomParts.userData.parts.space=g;}
else if(space?.scan?.mesh){alignScan=(await loader.loadAsync(new URL(space.scan.mesh,spaceURL).href)).scene;twin.setAlignScan(alignScan);}
if(session.roomMesh){const g=(await loader.loadAsync(new URL(session.roomMesh,sessionURL).href)).scene;if(toSpace){g.applyMatrix4(toSpace);g.updateMatrixWorld(true);}g.name='recording-mesh';roomParts.add(g);roomParts.userData.parts.recording=g;}
if(roomParts.children.length)setRoom(roomParts,null,null);buildLidarMesh();
// 3D view: the scan by default, the recording's own mesh when there is no scan.
const hasPart=k=>!!roomParts.userData.parts[k];$('debug-spaceScan').disabled=!hasPart('space');$('debug-recordingMesh').disabled=!hasPart('recording');
$('debug-recordingMesh').checked=!hasPart('space');twin.setDebug({spaceScan:true,recordingMesh:!hasPart('space')});
// Layout boxes (scan/semantic.json), shown and edited in the 3D view.
if(space?.scan?.semantic&&toSpace){try{layoutURL=new URL(space.scan.semantic,spaceURL);const sem=await(await fetch(layoutURL)).json();vision?.setLayout(sem);layoutRevision=sem.boxesRevision??sem.revision??0;layoutRooms=sem.rooms||[];layoutSem=sem;twin.setFloorRooms(layoutRooms);layout.setData(sem);loadInfo();structure.setData(sem);loadFurnitureModels(sem);layoutLoaded=true;showOutline();showSpace();}catch(e){console.warn('layout',e);}}
try{const floor=JSON.parse(localStorage.getItem('spatial-take:floors:'+spaceURL.pathname)||'null');if(floor)showCut(twin.restoreFloor(floor));showFloor();}catch{}
if(!(session.depth&&session.frames.every(f=>f.depth)))$('depth-occlude').checked=false;
else{$('depth-occlude').disabled=false;}
// ?t=<seconds>: open at that moment (the main page's Try the Demo opens a Gallery example's question there)
{const T=Number(params.get('t'));await setFrame(Number.isFinite(T)&&T>0?Math.max(0,session.frames.findIndex(f=>f.t>=T-.001)):0);}
// Components: the scenario's saved composition, else the calibration cube (in front of the camera; at the demo's usual spot without a scene).
// The scene's own components (digital twins of its objects: spaces/<scene>/composition.json) and this recording's.
await components.loadLibrary(here[0]);
const fetchJSON=async u=>{try{const r=await fetch(u);return r.ok?await r.json():null;}catch{return null;}};
const sceneSaved=here[0]?await fetchJSON(new URL('../../composition.json',sessionURL)):null,saved=here[0]?await fetchJSON(new URL('composition.json',sessionURL)):null;
sceneRevision=sceneSaved?.revision||0;compositionRevision=saved?.revision||0;
const sceneSpecs=(sceneSaved?.components||[]).map(c=>({...c,scope:'scene'})),takeSpecs=(saved?.components||[]).map(c=>({...c,scope:'recording'}));
if(saved||sceneSpecs.length)await setComposition([...sceneSpecs,...takeSpecs],null);
// The calibration cube (a reference for checking placement, occlusion and shadows) only where there is no scene to check against: the demo.
if(!saved&&!params.has('placement')&&!toSpace&&!rgb){await addComponent({component:'calibration-cube',position:[0,0,-2.5]});}
if(params.has('placement')){const u=new URL(params.get('placement'),location.href);if(u.origin!==location.origin)throw Error('Placement URL must use this server');const response=await fetch(u);if(!response.ok)throw Error('Placement not found');await loadPlacement(await response.json());}
await startAgent();new ResizeObserver(()=>update()).observe($('stage'));if(vision)showCut(twin.setView({mode:'orbit'}));   // Vision Pro mode: the whole space, to edit its boxes
window.replay={ready:true,agent,get handData(){return currentHandData;},handPerception,recordingHands,handCompositor,spatialHands,entityBox,layout,editLayout,components,addComponent,loadGLB:glb,select,setSelected,editObjects,get selected(){return selected;},get anchor(){return anchor;},fineTune:{start:startFineTune,end:endFineTune,get state(){return fine;}},setFrame,at,placement,applyPlacement,loadPlacement,depthMap,surfaceAt,session,renderer,camera,twin};}catch(e){fail(e);window.replay={ready:false,error:e.message};}

// The task row under the view (an RGB video): what memory keeps of the user's task at the moment drawn (src/genui/memory.mjs
// task_state): the task, its stage, its subgoals with their status, its note. Drawn only when it changed.
// (the key drawn is kept on the function: it is called before this module's last lines have run)
function drawTask(task){
  const el=document.getElementById('task-state');if(!el||el.hidden)return;const key=JSON.stringify(task);if(key===drawTask.key)return;drawTask.key=key;
  const esc=v=>String(v??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])),words=v=>String(v||'').replace(/_/g,' ');
  const goals=task?.subgoals||[];
  if(!task?.active_task&&!goals.length){el.innerHTML='<span class="none">No task</span>';return;}
  const mark={done:'✓',skipped:'–',pending:'○',active:'●'};
  el.innerHTML=`<span><b>${esc(words(task.active_task)||'Task')}</b>${task.stage?` <span class="stage">· ${esc(words(task.stage))}</span>`:''}</span>`
    +goals.map(g=>`<span class="goal ${esc(g.status)}" title="${esc(g.id)}"><i>${mark[g.status]||'○'}</i>${esc(g.label||g.id)}</span>`).join('')
    +(task.context_note?`<span class="note">${esc(task.context_note)}</span>`:'');
}
