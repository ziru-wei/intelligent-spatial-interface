import test from 'node:test';
import assert from 'node:assert/strict';

test('a part stands where its MOD places it; marks and the floor path stand on their thing', async()=>{
  const {placeOf}=await import('../modos/ui-rules.mjs');
  const ui={fixed:['choice','textInput'],place:{choice:'float',textInput:'float'}};
  assert.equal(placeOf(ui,'textInput'),'float');
  assert.equal(placeOf({fixed:['slider'],place:{slider:'anchor'}},'slider'),'anchor');   // the same kind of part, anchored in another MOD
  assert.equal(placeOf(ui,'cornerBrackets'),'anchor');assert.equal(placeOf(ui,'floorPath'),'anchor');assert.equal(placeOf(ui,'asset:diorama'),'anchor');
});
