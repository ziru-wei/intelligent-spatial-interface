import test from 'node:test';
import assert from 'node:assert/strict';
import {createJev} from '../scripts/jev.mjs';
import {referenceCandidates,validatedReferenceIds} from '../scripts/reference-entities.mjs';
const c=value=>({type:'choice',choice:value,confidence:1,probabilities:{[value]:1}});

test('TypeSafe contract validates bounded answers and reports missing credentials',async()=>{
  const ask=createJev({apiKey:'test-only',fetchImpl:async(url,request)=>{assert.equal(url,'https://api.typesafe.ai/v1/systemone');const body=JSON.parse(request.body);assert.equal(body.model,'jev-latest');assert.equal(request.headers.Authorization,'Bearer test-only');return {ok:true,json:async()=>({answers:{mod:c('invented')}})};}});
  await assert.rejects(()=>ask('route',{}, {mod:{type:'choice',criteria:{none:'none'}}}),/Invalid TypeSafe/);
  await assert.rejects(()=>createJev({apiKey:''})('route',{},{}),/apiKey/);
});

test('only known IDs from items actually referenced are recorded',()=>{
  const book={item_id:'to-the-lighthouse',label:'To the Lighthouse'};
  const context={preferences:{reading:{current_book:{title:book.label,stored_item_id:book.item_id}}}};
  assert.equal(referenceCandidates(context)[0].item_id,book.item_id);
  assert.deepEqual(validatedReferenceIds({referenced_item_ids:[book.item_id,'invented',book.item_id]},context),[book.item_id]);
  assert.deepEqual(validatedReferenceIds({title:'Good night'},context),[]);
});
