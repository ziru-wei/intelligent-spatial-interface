import test from 'node:test';
import assert from 'node:assert/strict';
import {load,normalize,speechOptions} from '../src/ui-settings.mjs';

const store=init=>{const m=new Map(Object.entries(init));return {getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v)};};

test('ui settings: speech only; groups that are gone are dropped', ()=>{
  const s=normalize({text:{stability:3},speech:{meaning:1}});
  assert.equal(s.text,undefined);assert.equal(s.speech.meaning,true);assert.equal(s.speech.fillers,false);
  assert.deepEqual(load(store({})),{speech:{meaning:false,fillers:false,onFinal:false}});
  assert.deepEqual(load(store({'spatial-take:ui-settings':JSON.stringify({speech:{fillers:true},replay:{resumeOnResponse:true}})})),{speech:{meaning:false,fillers:true,onFinal:false}});
});

test('ui settings: what a recognition is opened with', ()=>{
  assert.deepEqual(speechOptions(normalize({speech:{meaning:true,onFinal:true}})),{split:'meaning',fillers:'kept',compute:'final'});
  assert.deepEqual(speechOptions(normalize()),{split:'silence',fillers:'kept',compute:'live'});
});
