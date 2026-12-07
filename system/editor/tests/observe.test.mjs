// The Stage 1 apparatus's Media Ring Buffer (src/apparatus/rgb-2d/observe.mjs): a request's observations come only from what the buffer
// kept of the stream: never older than the buffer, never after now, on the buffer's own grid.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRingBuffer,observe,BUFFER_S} from '../src/apparatus/rgb-2d/observe.mjs';

test('observations: the frame now and buffered frames before it, none outside the buffer',async()=>{
  const cut=[];const buffer=createRingBuffer({grab:(t,w)=>{cut.push(t);return {mime_type:'image/jpeg',data:`${t}@${w}`};}});
  const at20=observe(buffer,20.4);
  assert.deepEqual(at20.map(f=>[f.index,f.t,f.before]),[[0,20.4,0],[1,17,3.4],[2,14,6.4],[3,10,10.4],[4,5,15.4]]);
  assert.equal((await at20[0].file).data,'20.4@960');assert.equal((await at20[1].file).data,'17@512');
  assert.deepEqual([buffer.held()[0],buffer.held().at(-1),buffer.held().length],[5,20,BUFFER_S]);   // [20.4 - 16, 20.4] on its grid
  assert.equal(buffer.at(30,512),null);                                         // after now
  assert.equal(buffer.at(20.4-BUFFER_S-.5,512),null);                           // older than the buffer
  const early=observe(createRingBuffer({grab:t=>({data:String(t)})}),4.2);      // near the start: only what has streamed
  assert.deepEqual(early.map(f=>f.t),[4.2,1]);
  cut.length=0;observe(buffer,22);assert.deepEqual(cut.sort((a,b)=>a-b),[7,12,16,19,22]);   // rolled on: the frames still kept are not cut again
});

test('a clip: the frame now, then every buffered frame before it, in order; a target on it is named by its second',async()=>{
  const {observeClip}=await import('../src/apparatus/rgb-2d/observe.mjs');const {normalize}=await import('../src/genui/ir.mjs');
  const obs=observeClip(createRingBuffer({grab:t=>({data:String(t)})}),20.4);
  assert.deepEqual([obs[0].t,obs[1].kind,obs[1].t,obs[1].t_end,obs[1].frames.length,obs[1].before],[20.4,'clip',5,20,16,15.4]);
  const target=(frame,time_s)=>({ui_id:'x',op:'create',primitive:'Replica',placement:'World-Fixed',title:'',text:'',target:{frame,box_2d:[100,100,500,500],label:'cup',...(time_s!=null?{time_s}:{})}});
  const seen=[{index:0,t:20.4},{index:1,kind:'clip',t:5,t_end:20,fps:1}];
  const {ir,dropped}=normalize({components:[target(1,3.2),target(1,99),target(1)]},seen);
  assert.deepEqual(ir.components.map(c=>c.visual_ref?.frame_ts??null),[8000,20000,null]);   // 3 s in; past its end: its last frame
  assert.match(dropped[0],/no time/);
});

test('the frame now alone, cut once for its moment',async()=>{
  const {observeNow}=await import('../src/apparatus/rgb-2d/observe.mjs');let cuts=0;
  const buf=createRingBuffer({grab:t=>{cuts++;return {data:String(t)};}});
  const [f]=observeNow(buf,20.4);assert.deepEqual([f.index,f.t,f.before],[0,20.4,0]);assert.equal((await f.file).data,'20.4');
  observeNow(buf,20.4);assert.equal(cuts,1);                                     // shown to the route and the composer: one cut
});
