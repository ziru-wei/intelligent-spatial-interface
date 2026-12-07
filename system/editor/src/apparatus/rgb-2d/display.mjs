// Apparatus (Stage 1: an RGB video, 2D, no depth): the display. It draws the GenUI core's layout (src/genui/placement.mjs scene: each
// part's region, form, content, anchor and feedback) as a DOM layer over the recorded camera, and decides nothing of it: it renders the
// forms, measures them (normalized to the view) for the core's arrange, and puts them where they are told. Also the apparatus's: where
// things are (grounding, ./ground.mjs, given to the core as anchorOf), a Replica's picture cut from the recording (lazy resolution), and
// the user's direct manipulation, taken from a click and sent back as a command (onCommand: {op: press, ui_id, kind, n}; the core
// decides what it does: src/genui/interaction.mjs).
// Looks: the round (one question and its answer) is one dark panel; every other part is light, with a debug tag that says its
// primitive (Video options › IR labels). A thing marked is a soft, breathing colour over its outline (else its box); a label on it hangs
// on a leader. A part asking for a press breathes; a settled one plays the core's feedback timing. The newest part of a region comes
// first.
import {scene,arrange,REPLY_S} from '../../genui/placement.mjs';
import {floorPath,steer} from './floor.mjs';
import {createGrounding,outlinesOf,refKey,FRAME_S} from './ground.mjs';
const esc=v=>String(v??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
// a thing's outline (polygons in 0-1) as an SVG path, drawn in a viewBox over the frame or its crop
const outlinePath=polys=>polys.map(p=>'M'+p.map(([x,y])=>`${x} ${y}`).join('L')+'Z').join('');
const outlineSVG=(polys,box='0 0 1 1',ui='')=>`<svg class="rz-outline"${ui?` data-ui="${esc(ui)}"`:''} viewBox="${box}" preserveAspectRatio="none"><path d="${outlinePath(polys)}"/></svg>`;
const LEAD_PX=34;   // px from the thing's box to its label, along the leader
const ARROW={left:'←',right:'→',ahead:'↑',behind:'↓',up:'↑',down:'↓',none:'→'};

/** The round, one panel: the question (as the input shows it: being asked, or the one the reply answers) and the core's reply; played
 *  as it was lived (live: {id, q, thinking, words}), the words said so far, a thinking mark, then the reply as it streams. */
function roundOf({reply,questions,question,showQuestion,live,responses}){
  if(live){const lr=responses.find(x=>x.question_id===live.id&&x.composition)?.composition?.reply,w=(lr?.text||'').split(/\s+/).filter(Boolean);
    const a=live.thinking?'thinking':lr&&live.words>0?{title:lr.title,text:w.slice(0,live.words).join(' ')}:null;return live.q||a?{q:live.q,a}:null;}
  const ans=reply&&(!question||question.id===reply.question_id)?reply:null;
  const qText=question?question.text:ans&&showQuestion?questions.find(q=>q.id===ans.question_id)?.text||'':'';
  return qText||ans?{q:question?.tail&&qText.length>180?'…'+qText.slice(-180):qText,a:ans?{title:ans.title,text:ans.text}:null}:null;
}

export function createRealizer({host,stage,frameURL,trackURL=null,onTrack=()=>{},onCommand=null,floorURL=null}){
  // a card's buttons, clicked: sent back as a command (onCommand: {op: 'press', ui_id, kind, n: what the pressed action means, never its words}; the clock's moment is
  // the caller's), carried out by the core; the card's buttons wait until it is (clearPressed). With no onCommand (a Gallery example,
  // played only) they are drawn and cannot be pressed.
  const pressed=new Map();   // ui_id → the kind:n pressed
  const grounding=createGrounding({trackURL,onReady:onTrack,seconds:c=>c.lifetime?.after_s??REPLY_S});
  let outlines={},shownTask=null;   // shownTask: memory's task_state at the moment drawn (for the editor's task row)
  const root=Object.assign(document.createElement('div'),{className:'rz'});root.innerHTML='<svg class="rz-floor" viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true"></svg><div class="rz-boxes"></div><div class="rz-top"></div><div class="rz-side"></div><div class="rz-reply"></div><div class="rz-edge"></div>';
  host.append(root);const region=k=>root.querySelector('.rz-'+k);let lastKey='',debug=true,arranged=null,sizes=null,applied='';
  // controls own their presses: neither the press nor the click after it reaches the view behind (it would pick or replay)
  for(const type of ['pointerdown','mousedown','pointerup','mouseup','dblclick'])root.addEventListener(type,e=>{if(e.target.closest('.rz-actions button'))e.stopPropagation();});
  root.addEventListener('click',e=>{const b=e.target.closest('.rz-actions button');if(!b)return;e.stopPropagation();e.preventDefault();
    const ui=b.closest('[data-ui]')?.dataset.ui;if(!onCommand||b.disabled||!ui)return;
    const kind=b.dataset.kind,n=Number(b.dataset.n)||0;pressed.set(ui,kind+':'+n);for(const x of b.parentNode.querySelectorAll('button'))x.disabled=true;b.classList.add('pressed');
    onCommand({op:'press',ui_id:ui,kind,n});});
  // a card (form card or chip): its content, a Replica's picture, its buttons; a settled card shows the core's feedback and plays its timing
  function card(p){
    const {content:k,feedback:f}=p,tag=`<span class="rz-tag">${esc(p.primitive)}</span>`;
    const items=k.items.length?`<ul class="rz-items">${k.items.map(i=>`<li class="${i.status==='done'?'done':''}"><i>${i.status==='done'?'✓':i.status==='pending'?'○':'•'}</i>${esc(i.label)}</li>`).join('')}</ul>`:'';
    const button=a=>{const on=f?f.kind===a.kind&&f.n===a.n:pressed.get(p.ui_id)===a.kind+':'+a.n;
      return `<button type="button"${!onCommand||f||a.done||pressed.has(p.ui_id)?' disabled':''} class="${on?'pressed':''}${a.done?' done':''}" data-kind="${esc(a.kind)}" data-n="${a.n}" data-effect="${esc(a.effect)}" title="${esc(a.effect)}">${a.done?'✓ ':''}${esc(a.label)}</button>`;};
    const actions=f?.shows==='effect'?`<p class="rz-done">✓ ${esc(f.effect||f.label)}</p>`:k.actions.length?`<div class="rz-actions">${k.actions.map(button).join('')}</div>`:'';
    const timing=f?` style="animation:rz-out ${f.fade_s}s ease ${f.hold_s}s forwards"`:'';
    return `<div class="rz-card p-${p.primitive.replace(/\W+/g,'-').toLowerCase()}${k.level?` lv-${k.level}`:''}${f?` settled k-${f.kind}`:p.asks?' confirm':''}" data-ui="${esc(p.ui_id)}"${timing}>${debug?tag:''}${p.replica?replicaImage(p):''}${k.title?`<h4>${esc(k.title)}</h4>`:''}${k.text?`<p>${esc(k.text)}</p>`:''}${items}${actions}</div>`;
  }
  // a Replica's picture: the crop of the observation its box was given on (lazy resolution), the thing's outline on it
  function replicaImage(p){
    const r=p.replica,[x0,y0,x1,y1]=r.box,pad=.08,a=[Math.max(0,x0-pad),Math.max(0,y0-pad),Math.min(1,x1+pad),Math.min(1,y1+pad)],w=a[2]-a[0],h=a[3]-a[1];
    const aspect=w/h*(stage.width/stage.height||16/9),o=outlines[refKey({frame_ts:r.frame_ts,bbox_2d_norm:r.box})]?.contour,ft=r.frame_ts/1000;
    const mark=o?.length?outlineSVG(o,`${a[0]} ${a[1]} ${w} ${h}`):`<i style="left:${((x0-a[0])/w*100).toFixed(2)}%;top:${((y0-a[1])/h*100).toFixed(2)}%;width:${((x1-x0)/w*100).toFixed(2)}%;height:${((y1-y0)/h*100).toFixed(2)}%"></i>`;
    return `<div class="rz-replica" style="aspect-ratio:${aspect.toFixed(3)};background-image:url('${esc(frameURL(p.question_id,ft))}');background-size:${(100/w).toFixed(2)}% ${(100/h).toFixed(2)}%;background-position:${(a[0]/(1-w||1)*100).toFixed(2)}% ${(a[1]/(1-h||1)*100).toFixed(2)}%">${mark}<small>${esc(r.label)} · ${ft.toFixed(1)} s</small></div>`;
  }
  // a part on its thing (form mark or tag): the highlight on its outline (else its box), and its label on a leader (its side: the core's)
  function onThing(p){
    const [x0,y0,x1,y1]=p.anchor.box,k=p.content,shape=p.anchor.shape,side=arranged?.labels?.[p.ui_id]||'r',mark=p.form==='mark';
    // settled with a card (its action carried out or declined): it plays the same feedback timing, then fades with it
    const f=p.feedback,timing=f?`animation:rz-out ${f.fade_s}s ease ${f.hold_s}s forwards;`:'',outline=shape?outlineSVG(shape,undefined,p.ui_id):'';
    return `${timing?outline.replace('<svg ',`<svg style="${timing}" `):outline}<div class="rz-box${mark?' annot':''}${shape?' outlined':''}${f?' settled':''} lead-${side}" data-ui="${esc(p.ui_id)}" data-g="${p.anchor.box.join()}" style="${timing}left:${x0*100}%;top:${y0*100}%;width:${(x1-x0)*100}%;height:${(y1-y0)*100}%;--lead:${LEAD_PX}px">${k.label||(!mark&&k.text)?`<i class="rz-dot"></i><i class="rz-lead"></i><span class="rz-label">${debug?`<em>${esc(p.primitive)}</em>`:''}${esc(k.label)}${!mark&&k.text?`<small>${esc(k.text)}</small>`:''}</span>`:''}</div>`;
  }
  // Guidance on the ground (floor.mjs): the ground plane at each frame drawn, from its depth (floorURL; fetched once a frame, already
  // steadied over the frames before it, scripts/floor.py), and the way the path goes on it (steer). Both are eased in video time
  // (EASE_S: the plane, which follows the ground as the camera bobs, faster than the way, which should not swing): drawn every frame
  // while playing, the path glides instead of stepping at each depth frame. Paused, nothing moves; a seek (more than 1 s) starts anew.
  // None known yet, or none found: the flat arrow alone.
  const planes=new Map(),EASE_S={plane:.15,way:.5};let eased=null;
  function planeAt(t){
    if(!floorURL)return undefined;const k=Math.round(t*10);
    if(!planes.has(k)){planes.set(k,null);fetch(floorURL(k/10)).then(r=>r.ok?r.json():null).then(g=>{planes.set(k,g);onTrack();}).catch(()=>{});}
    return planes.get(k);   // null: on its way
  }
  function floor(parts,t){
    const svg=root.querySelector('.rz-floor'),g=parts.find(p=>p.region==='edge'&&p.primitive==='Guidance'),dir=g?.content.guide?.direction||'ahead';
    const now=g&&planeAt(t);
    if(!g||now===undefined||(now!==null&&!now?.plane)){eased=null;}
    else if(now?.plane){
      const K=now.intrinsics,dt=eased?t-eased.t:Infinity;
      if(!(Math.abs(dt)<=1)||eased.dir!==dir){const w=steer(now.plane,K,dir);eased=w&&{t,dir,K,plane:now.plane,way:w};}
      else{const k=s=>1-Math.exp(-Math.abs(dt)/s),kp=k(EASE_S.plane),kw=k(EASE_S.way),q=eased.plane,mix=(x,y,a)=>x+(y-x)*a;
        const plane={...now.plane,n:q.n.map((x,i)=>mix(x,now.plane.n[i],kp)),d:mix(q.d,now.plane.d,kp)};
        const w=steer(plane,K,dir,{from:eased.way.heading})||eased.way;
        eased={t,dir,K,plane,way:{heading:mix(eased.way.heading,w.heading,kw),reach:mix(eased.way.reach,w.reach,kw)}};}
    }   // on its way: the one shown stays
    const f=eased&&floorPath(eased.plane,eased.K,dir,eased.way);
    // the flat arrow goes once the path on the ground shows the whole way (a path cut short before its turn keeps it)
    root.classList.toggle('on-ground',!!f?.whole);
    if(!f){if(svg.innerHTML)svg.innerHTML='';return;}
    // in thousandths of the frame: Chromium paints small polygons in a 0-1 viewBox as a white sheet over the whole view
    const pts=a=>a.map(([u,v])=>`${(u*1000).toFixed(1)},${(v*1000).toFixed(1)}`).join(' ');
    svg.innerHTML=`<polygon class="ribbon" points="${pts(f.ribbon)}"/>${f.chevrons.map(c=>`<polygon class="chevron" points="${pts(c)}"/>`).join('')}`;
  }
  const guide=p=>{const d=p.content.guide?.direction||'none';return `<div class="rz-guide d-${d}" data-ui="${esc(p.ui_id)}"><b>${ARROW[d]}</b><span>${debug?`<em>Guidance</em>`:''}${esc(p.content.title||p.content.guide?.destination||'')}${p.content.text?`<small>${esc(p.content.text)}</small>`:''}</span></div>`;};
  return {
    setDebug(on){debug=!!on;lastKey='';},
    clearPressed(){pressed.clear();lastKey='';},
    /** Memory's task_state at the moment last drawn ({active_task, stage, subgoals, context_note}), or null. */
    get task(){return shownTask;},
    /** Draw the view at recording time t: timeline (memory over time, src/genui/memory.mjs timeline), responses (outlines; a reply played as it was lived),
     *  questions, question: the question being asked or just asked then ({id, text, tail}: conversation.mjs captionAt; null with Input ›
     *  Caption off). live: the question being played as it was lived (the video held at its
     *  moment, src/app.mjs liveAt): {id: its answer's question (the version shown), q: its words said so far, thinking: no answer yet,
     *  words: how many words of the answer's text are written so far, ui: whether its interface has come}. tf: the moment shown, finer
     *  than the frame (playing: the player's own time), for a followed thing to move smoothly. */
    render({t,tf=t,timeline,responses=[],questions=[],question=null,showQuestion=true,live=null}){
      // the layer covers the camera's canvas exactly
      Object.assign(root.style,{left:stage.offsetLeft+'px',top:stage.offsetTop+'px',width:stage.offsetWidth+'px',height:stage.offsetHeight+'px'});
      outlines=outlinesOf(responses);
      // played as it was lived: until its interface comes, the view is what it was before the question (playback is this apparatus's)
      const steps=live&&!live.ui?Object.fromEntries(Object.entries(timeline||{}).filter(([id])=>Number(id)!==live.id)):timeline;
      const {at,task,parts,reply}=scene({t,tf,timeline:steps,tolerance:FRAME_S,anchorOf:(c,o)=>grounding.anchorOf(c,o,outlines)});
      shownTask=task||null;
      const round=roundOf({reply,questions,question,showQuestion,live,responses});
      const key=JSON.stringify([at?.key,live?.ui,round,parts.map(p=>[p.ui_id,p.region,p.form,p.content,p.feedback,!!p.anchor?.shape]),debug,task,root.offsetWidth,root.offsetHeight]);
      const marked=parts.filter(p=>p.region==='thing');floor(parts,tf);
      // a thing that moved moves in place: its box and outline are set anew, nothing is made again (its breathing goes on); what stands
      // clear of it is arranged again
      const move=()=>{let moved=false;for(const p of marked){const [x0,y0,x1,y1]=p.anchor.box,sel=`[data-ui="${CSS.escape(p.ui_id)}"]`;
        const el=region('boxes').querySelector('.rz-box'+sel),g=p.anchor.box.join();if(!el||el.dataset.g===g)continue;el.dataset.g=g;moved=true;
        Object.assign(el.style,{left:x0*100+'%',top:y0*100+'%',width:(x1-x0)*100+'%',height:(y1-y0)*100+'%'});
        const path=p.anchor.shape&&region('boxes').querySelector('.rz-outline'+sel+' path');if(path)path.setAttribute('d',outlinePath(p.anchor.shape));}
        if(moved)place();};
      // the core's arrange on the measured parts, applied: the reply panel's corner, each label's side
      const place=()=>{arranged=arrange({targets:marked.map(p=>({ui_id:p.ui_id,box:p.anchor.box})),panel:sizes.panel,labels:sizes.labels,prev:arranged});
        const rp=region('reply'),pa=arranged.panel,k=JSON.stringify(arranged);if(k===applied)return;applied=k;   // only what changed is set
        rp.classList.toggle('right',pa?.side==='right');
        if(pa)Object.assign(rp.style,{left:pa.rect[0]*100+'%',top:pa.rect[1]*100+'%'});
        for(const [id,side] of Object.entries(arranged.labels)){const box=region('boxes').querySelector(`.rz-box[data-ui="${CSS.escape(id)}"]`);if(box){box.classList.toggle('lead-r',side==='r');box.classList.toggle('lead-l',side==='l');}}};
      if(key===lastKey){move();return;}lastKey=key;
      const by=w=>parts.filter(p=>p.region===w).reverse();
      region('boxes').innerHTML=by('thing').map(onThing).join('');
      region('top').innerHTML=by('top').map(card).join('');
      region('side').innerHTML=by('side').map(card).join('');
      region('edge').innerHTML=by('edge').map(guide).join('');
      const qa=round?`<div class="rz-qa">${round.q?`<p class="rz-q">${esc(round.q)}</p>`:''}${round.a==='thinking'?'<div class="rz-a rz-thinking" aria-label="Thinking"><i></i><i></i><i></i></div>':''}${round.a&&round.a!=='thinking'&&(round.a.title||round.a.text)?`<div class="rz-a">${round.a.title?`<h4>${esc(round.a.title)}</h4>`:''}${round.a.text?`<p>${esc(round.a.text)}</p>`:''}</div>`:''}</div>`:'';
      region('reply').innerHTML=by('reply').map(card).join('')+qa;
      // measured, normalized to the view, for the core's arrange
      const W=root.offsetWidth||1,H=root.offsetHeight||1,rp=region('reply');Object.assign(rp.style,{left:'0',top:'0'});applied='';   // its own size, wherever it stood
      sizes={panel:rp.children.length?{w:rp.offsetWidth/W,h:rp.offsetHeight/H}:null,labels:Object.fromEntries([...region('boxes').querySelectorAll('.rz-box')].map(b=>{const l=b.querySelector('.rz-label');return l?[b.dataset.ui,{w:l.offsetWidth/W,h:l.offsetHeight/H,lead:LEAD_PX/W}]:null;}).filter(Boolean))};
      place();
    }};
}
