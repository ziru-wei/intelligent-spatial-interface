// Object-centric Dialogue (a library text form): where the bubble goes on the thing that speaks, and its outline.
import {test} from 'node:test';import assert from 'node:assert/strict';import * as THREE from 'three';
import {place} from '../src/placement.mjs';
import {bubbleOutline} from '../src/spatial-ui/dialogue.mjs';

// The recorded view at 1.5 m, level, looking down -z; objects ahead of it.
const D=Math.PI/180,cam=(pitch=0)=>{const c=new THREE.PerspectiveCamera(60,1,.01,100);c.position.set(0,1.5,0);c.rotation.set(pitch*D,0,0);c.updateMatrixWorld(true);return c;};
const at=(target,{pitch=0,previousPose,fallback}={})=>place({frame:0,aspect:.4,textMetrics:{xHeightRatio:.04},dialogue:{speaker:'layout:x'},previousPose},
  {frames:[{t:0}],frameCamera:()=>cam(pitch),viewport:()=>({width:600,height:600}),entityBox:id=>id==='layout:x'?target:null,getSettings:()=>({fallback}),
   relationAt:()=>null,getStaticSurfaces:()=>[],visible:async(_,pts)=>pts.map(()=>true)});

test('a desk ahead: the bubble sits just above it, its tail down to its top, sized for where it was asked',async()=>{
  const p=await at({center:[0,.7,-2],size:[1.2,.1,.6],yaw:0});
  assert.equal(p.kind,'bubble');assert.ok(p.anchored);assert.deepEqual(p.anchor,[0,.75,-2]);assert.deepEqual(p.tail,[0,.75,-2]);
  assert.ok(p.position.y>.75&&p.position.y<1.5,`${p.position.y}`);assert.ok(Math.abs(p.sizedFrom-Math.hypot(.75,2))<1e-6);
});
test('anchored wherever the thing is: a tall cabinet, or one behind the viewer, keeps the bubble on its top; placed once, it stays',async()=>{
  const tall=await at({center:[0,1.2,-1.2],size:[.8,2.4,.5],yaw:0},{pitch:-25});assert.deepEqual(tall.anchor,[0,2.4,-1.2]);
  const behind=await at({center:[1.5,.7,1],size:[1,.1,.5],yaw:0});assert.deepEqual(behind.anchor,[1.5,.75,1]);assert.ok(!behind.edge);
  const first=await at({center:[0,.7,-2],size:[1.2,.1,.6],yaw:0});
  const again=await at({center:[0,.7,-2],size:[1.2,.1,.6],yaw:0},{previousPose:first});assert.equal(again.reusedSurface,true);assert.ok(again.position.equals(first.position));
});
test('bubble outline: a tail on the side facing the tip, its base clear of the corners; none when the tip is inside',async()=>{
const box={x0:-1,x1:1,y0:-.5,y1:.5};
  const pts=bubbleOutline(box,.1,{x:3,y:-3},.1),tip=pts.findIndex(v=>v.x===3&&v.y===-3);
  assert.ok(tip>0);assert.equal(pts[tip-1].y,-.5);assert.ok(pts[tip+1].x<=.9+1e-9,'clear of the corner');
  assert.ok(bubbleOutline(box,.1,{x:.2,y:.1},.1).every(v=>Math.abs(v.x)<=1&&Math.abs(v.y)<=.5));
});
