import test from 'node:test';
import assert from 'node:assert/strict';
import {floorPath,steer,centerline,PATH} from '../src/apparatus/rgb-2d/floor.mjs';

// a level camera 1.5 m above a level floor (OpenCV: y down), its intrinsics
const K={width:960,height:720,fx:600,fy:600,cx:480,cy:360};
const level={n:[0,-1,0],d:1.5};
const grid=(rows,cols,on)=>Array.from({length:rows},(_,r)=>Array.from({length:cols},(_,c)=>on(r/rows,c/cols)?'1':'0').join(''));
const inFrame=([u,v])=>u>=0&&u<=1&&v>=0&&v<=1;

test('Guidance ahead lies on the ground: from below the frame up toward the horizon, centred, never above it',()=>{
  const f=floorPath(level,K,'ahead');
  assert.ok(f&&f.whole&&f.heading===0);
  assert.ok(f.ribbon.every(([u,v])=>v>.5));                            // below the horizon (the frame's middle row, level)
  assert.ok(f.ribbon.some(([,v])=>v>1));                                // it starts at the feet, under the frame
  const far=f.ribbon[f.ribbon.length/2-1];assert.ok(Math.abs(far[0]-.5)<.05);
  assert.ok(f.chevrons.length>=3&&f.chevrons.every(c=>c.length===6));
});

test('a turn curves to its side; the same path whatever the depth scale (lengths in camera heights)',()=>{
  const right=floorPath(level,K,'right'),left=floorPath(level,K,'left');
  assert.ok(right.ribbon.some(([u])=>u>.6)&&left.ribbon.some(([u])=>u<.4));
  const far=floorPath({...level,d:4.2},K,'right');
  right.ribbon.forEach((p,i)=>{assert.ok(Math.abs(p[0]-far.ribbon[i][0])<1e-9&&Math.abs(p[1]-far.ribbon[i][1])<1e-9);});
  assert.equal(centerline('behind').at(-1).h,Math.PI);
});

test('where the ground is no longer seen the path stops, and a path cut before its turn is not whole',()=>{
  const near=grid(36,48,v=>v>.7);                                       // the ground seen only near the feet
  const all=floorPath(level,K,'ahead'),cut=floorPath({...level,walkable:near},K,'ahead');
  assert.ok(cut.ribbon.length<all.ribbon.length&&!cut.whole);
  assert.ok(cut.ribbon.filter(inFrame).every(([,v])=>v>.65));
  assert.ok(!floorPath({...level,walkable:grid(36,48,v=>v>.85)},K,'right').whole);   // stopped before it reaches the turn
});

test('it sets off toward the ground seen, near the heading asked, and keeps the heading asked when the ground is open',()=>{
  const open=floorPath({...level,walkable:grid(36,48,v=>v>.5)},K,'ahead');
  assert.equal(open.heading,0);
  const rightSide=floorPath({...level,walkable:grid(36,48,(v,u)=>v>.5&&u>.5+(1-v)*.6)},K,'ahead');   // a shelf on the left, the aisle bends right
  assert.ok(rightSide.heading>0&&rightSide.heading<=PATH.veer);
});

test('the way drawn does not flick: it keeps the heading it had unless another is clearly better',()=>{
  // the ground open ahead and a little to the right alike: from straight it stays straight, from the right it stays right
  const plane={...level,walkable:grid(36,48,(v,u)=>v>.5&&u>.3)};
  const fresh=steer(plane,K,'ahead'),held=steer(plane,K,'ahead',{from:10});
  assert.equal(fresh.heading,0);assert.equal(held.heading,10);
  // a way drawn as given (eased by the display) is drawn as given
  const f=floorPath(plane,K,'ahead',{heading:7.5,reach:20});
  assert.equal(f.heading,7.5);assert.equal(f.reach,20);
});

test('no plane, no path',()=>{
  assert.equal(floorPath(null,K,'ahead'),null);
  assert.equal(floorPath({n:[0,-1,0],d:0},K,'ahead'),null);
});
