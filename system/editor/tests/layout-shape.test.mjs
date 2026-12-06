import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {layoutGeometry,shapeData} from '../src/layout-shape.mjs';

const sofa={id:'sofa',center:[2,1,3],size:[2,1,3],yaw:0,shape:{type:'prism',footprint:[[.5,-.5],[.5,.5],[-.5,.5],[-.5,0],[0,0],[0,-.5]]}};
const table={id:'table',center:[0,1,0],size:[1,.025,1],yaw:0,shape:{type:'cylinder',surfaceOnly:true}};
const hit=(mesh,x,z)=>new THREE.Raycaster(new THREE.Vector3(x,10,z),new THREE.Vector3(0,-1,0)).intersectObject(mesh).length>0;
test('L-shaped furniture is pickable on both arms but not in its missing corner',()=>{
  const geometry=layoutGeometry(sofa),mesh=new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({side:THREE.DoubleSide}));
  assert.ok(hit(mesh,.3,-.3));assert.ok(hit(mesh,-.3,.3));assert.equal(hit(mesh,-.3,-.3),false);geometry.dispose();
});
test('a round tabletop is pickable inside its circle, not at its box corners',()=>{
  const geometry=layoutGeometry(table),mesh=new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({side:THREE.DoubleSide}));
  assert.ok(hit(mesh,.2,.2));assert.equal(hit(mesh,.49,.49),false);
  geometry.dispose();
});
test('snapshot shape data is independent for duplicate and undo history',()=>{
  const saved=shapeData(sofa);saved.shape.footprint[0][0]=0;assert.equal(sofa.shape.footprint[0][0],.5);
  assert.deepEqual(shapeData({}),{});
});
