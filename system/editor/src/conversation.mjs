import * as THREE from 'three';
import {timeline as memoryTimeline,at as memoryAt} from './genui/memory.mjs';
import {command,decide,target} from './genui/interaction.mjs';
// The conversation the editor shows (scripts/agent_store.py): its questions and the answers the agent gave, polled from the server,
// and the user's question as a caption at the bottom of the recorded camera. Nothing here draws an answer in the room: how an answer
// becomes a spatial interface is left to what is built next.

/** How long a question stays as a caption after its moment (seconds of the recording). */
export const CAPTION_S=4;
/** What a typed or spoken question said e seconds after it began: its latest revision by then. */
export function typedText(q,e){return (q.revisions||[]).filter(r=>r.at<=e+1e-6).at(-1)?.text||'';}
/** The caption at recording time t: a typed question replayed (typing {id, e}) shows its words as they were; else the newest question
 *  still being asked or answered, or the one asked within CAPTION_S before t. {id, text, tail} or null. */
export function captionAt(questions,t,typing=null){
  if(typing){const q=questions.find(x=>x.id===typing.id);const text=q?typedText(q,typing.e):'';return text?{id:q.id,text,tail:true}:null;}
  const open=questions.at(-1);
  if(open&&['drafting','queued','running'].includes(open.status))return {id:open.id,text:open.text,tail:true};
  const q=questions.filter(x=>x.t<=t+1e-3&&t<x.t+CAPTION_S).at(-1);
  return q?{id:q.id,text:q.text,tail:false}:null;
}
const FONT='system-ui,-apple-system,"PingFang SC","Hiragino Sans GB",sans-serif';
// Wrap Latin text at spaces and CJK text at any character.
function wrap(ctx,text,width){
  const lines=[];let line='';
  for(const token of String(text).match(/[　-鿿＀-￯]|[^\s　-鿿＀-￯]+|\s+/g)||[]){
    const next=line+token;
    if(ctx.measureText(next).width>width&&line.trim()){lines.push(line.trimEnd());line=token.trimStart();}else line=next;
  }
  if(line.trim())lines.push(line.trimEnd());return lines;
}
// Two lines at most (tail: the last two, the newest words of a question being typed or said), centred, white with a soft shadow.
function captionTexture(text,{tail=false}={}){
  const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d'),W=1600,size=44,font=`500 ${size}px ${FONT}`;ctx.font=font;
  const all=wrap(ctx,text,W-120),lines=tail?all.slice(-2):all.slice(0,2);canvas.width=W;canvas.height=Math.ceil(Math.max(1,lines.length)*size*1.3+40);
  ctx.font=font;ctx.textAlign='center';ctx.textBaseline='top';ctx.fillStyle='rgba(255,255,255,.92)';ctx.shadowColor='rgba(0,0,0,.85)';ctx.shadowBlur=10;
  lines.forEach((l,i)=>ctx.fillText(l,W/2,20+i*size*1.3));
  const map=new THREE.CanvasTexture(canvas);map.colorSpace=THREE.SRGBColorSpace;return map;
}

export function createConversation({sessionPath,onChange,onStatus}){
  let conversation=null,generation=0,questions=[],responses=[],events=[],log=null,timeline={},typing=null,time=0,timer=null,reportTimer=null,pending=null,syncing=null,showCaption=true,lastKey='';
  const hudScene=new THREE.Scene(),hudCamera=new THREE.OrthographicCamera(-1,1,1,-1,0,1);
  const caption=new THREE.Mesh(new THREE.PlaneGeometry(1,1),new THREE.MeshBasicMaterial({transparent:true,toneMapped:false,depthTest:false,depthWrite:false}));
  caption.visible=false;hudScene.add(caption);let captionKey='';
  const url=p=>{const u=new URL(p,location.href);u.searchParams.set('session',sessionPath);if(conversation)u.searchParams.set('conversation',conversation);return u;};
  const post=(p,body)=>fetch(p,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({session:sessionPath,conversation,...body})}).then(async r=>{const d=await r.json();if(!r.ok)throw Error(d.error||r.statusText);return d;});
  async function sync(){
    if(!conversation)return null;const gen=generation;
    const res=await fetch(url('/api/agent/status'));const status=await res.json();if(!res.ok)throw Error(status.error);
    if(gen!==generation)return null;   // another conversation opened meanwhile
    questions=status.questions;responses=status.responses;events=status.events||[];log=status.log||null;timeline=log?memoryTimeline(log):{};
    const key=JSON.stringify([questions.map(q=>[q.id,q.status,q.text,q.trace?.length||0]),responses.map(r=>[r.id,r.title,r.body]),Object.keys(timeline)]);
    if(key!==lastKey){lastKey=key;onChange?.();}
    onStatus?.(status);return status;
  }
  const layer={
    get conversation(){return conversation;},
    get questions(){return questions;},
    get responses(){return responses;},
    /** Memory over time, folded by the core from the session's event log (src/genui/memory.mjs timeline): {shown version id, or
     *  c<command id>: {t, seq, task_state, active_ui_state, …}}. */
    get timeline(){return timeline;},
    /** The user's direct-manipulation commands: [{id, op, ui_id, kind, n, t, frame}]; what each did is in the timeline (c<id>). */
    get events(){return events;},
    /** The answers to a question (plain text the agent gave; how they are shown in the room is not decided here). */
    answersOf(id){return responses.filter(r=>r.question_id===id);},
    setConversation(id){if(id===conversation)return;conversation=id;generation++;questions=[];responses=[];events=[];log=null;timeline={};lastKey='';typing=null;onChange?.();return layer.sync();},
    sync:()=>syncing??=sync().finally(()=>{syncing=null;}),
    start(interval=1000){const loop=()=>layer.sync().catch(()=>{}).finally(()=>{timer=setTimeout(loop,questions.some(q=>['running','queued','drafting'].includes(q.status))?250:interval);});loop();},
    stop(){clearTimeout(timer);},
    update(t){time=t;},
    /** A typed or spoken question replayed as it happened (null: none): {id, e}, e seconds after it began. */
    setTyping(t){const key=t?`${t.id}@${t.e.toFixed(2)}`:null;if(key===(typing?`${typing.id}@${typing.e.toFixed(2)}`:null))return;typing=t;onChange?.();},
    get typing(){return typing;},
    /** Whether the user's question shows as a caption in the User's view (Input › Caption). */
    setCaption(on){showCaption=!!on;},
    get caption(){return captionAt(questions,time,typing)?.text??null;},
    /** The caption, drawn over the recorded camera in screen space. */
    renderHud(renderer){
      const c=showCaption?captionAt(questions,time,typing):null;if(!c){caption.visible=false;return;}
      const key=JSON.stringify([c.id,c.text,c.tail]);
      if(key!==captionKey){caption.material.map?.dispose();caption.material.map=captionTexture(c.text,{tail:c.tail});caption.material.needsUpdate=true;captionKey=key;}
      const size=renderer.getDrawingBufferSize(new THREE.Vector2()),img=caption.material.map.image,w=1.84,h=w*img.height/img.width*size.x/size.y;
      caption.scale.set(w,h,1);caption.position.set(0,-1+.03+h/2,0);caption.visible=true;
      const clear=renderer.autoClear;renderer.autoClear=false;renderer.clearDepth();renderer.render(hudScene,hudCamera);renderer.autoClear=clear;
    },
    // extra: {selection, location}: what the user looks at and where they are at that frame
    ask:(frame,t,text,extra={})=>post('/api/agent/questions',{frame,t,text,...extra}).then(async q=>{await layer.sync().catch(()=>{});return q;}),
    deleteQuestion:id=>post('/api/agent/questions/delete',{id}).then(()=>layer.sync()),
    // a direct-manipulation command the display sent back at a moment ({op, ui_id, kind, n, t}): the core checks it acts on something on
    // the view then (src/genui/interaction.mjs decide, on memory at t) and what (target: the pending action, or the part), then the
    // platform keeps it in the event log; a command deleted
    command:(frame,cmd)=>{const c=command(cmd);if(!c)return Promise.reject(Error('Bad command.'));
      const now=log?memoryAt(log,c.t):null,d=now&&decide(now.active_ui_state,c,now.pending_action);if(!d)return Promise.reject(Error('That is not on the view.'));
      return post('/api/agent/commands',{frame,command:target(c,d)}).then(async e=>{await layer.sync().catch(()=>{});return e;});},
    deleteCommand:id=>post('/api/agent/commands/delete',{id}).then(()=>layer.sync()),
    // A question typed or said with Answer while typing on (src/live-input.mjs): its revisions as they come (the first makes the
    // question), asked on Enter, dropped when discarded.
    draft:(id,frame,t,text,pause,extra={})=>post('/api/agent/drafts',{id,frame,t,text,pause,...extra}).then(q=>{layer.sync().catch(()=>{});return q;}),
    askDraft:(id,text)=>post('/api/agent/drafts/ask',{id,text}).then(async q=>{await layer.sync().catch(()=>{});return q;}),
    cancelDraft:id=>post('/api/agent/drafts/cancel',{id}).then(()=>layer.sync()),
    /** A spoken question's recording (a WAV Blob; started: when it began, epoch ms), kept with it in the space. of: another question
     *  whose recording this is (Replay audio played it again): referred to, not sent again (wav null). */
    async setAudio(id,wav,started,mark=null,asr=null,of=null){const u=url('/api/agent/questions/audio');u.searchParams.set('id',id);u.searchParams.set('started',started);if(of!=null)u.searchParams.set('of',of);
      if(asr)for(const [k,v] of Object.entries(asr))u.searchParams.set('asr_'+k,v);   // how speech to text heard it
      if(mark){u.searchParams.set('t',mark.t);u.searchParams.set('t_at',mark.at);   // the video's time when Space went down, and when
        if(mark.end){u.searchParams.set('t_end',mark.end.t);u.searchParams.set('t_end_at',mark.end.at);u.searchParams.set('rate',mark.end.rate);}}   // and when it was let go
      const r=await fetch(u,{method:'POST',body:wav||new Blob([]),headers:{'Content-Type':'audio/wav'}});const d=await r.json();if(!r.ok)throw Error(d.error);await layer.sync().catch(()=>{});return d;},
    // The frame the editor shows (the user's state for a question asked from elsewhere); sent at most every 200 ms.
    report(state){pending=state;if(!reportTimer)reportTimer=setTimeout(()=>{reportTimer=null;post('/api/agent/state',pending).catch(()=>{});},200);}};
  return layer;
}
