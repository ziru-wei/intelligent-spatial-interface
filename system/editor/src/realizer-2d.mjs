// Layer 3, the Stage 1 realizer (context/genspatialui_technical_specification.md §5): the Spatial IR drawn as a 2D layer over the
// recorded camera, no depth. What is on the view at recording time t is Layer 1's state after the latest answer at or before t
// (scripts/layer1.py timeline, from the server): its active UI, each component drawn by its primitive where its placement allows in 2D.
//   On-Object / On-Surface   at its target (its outline, from SAM, else its box): on the frame its box was given on (the editor holds
//                            the video at an answered question's moment, `frozen at ts_ms`), then followed as the video goes on
//                            (a track: SAM's video model, asked for on demand, GET /api/agent/track) while the thing is in view;
//                            else beside the view with the crop of the frame its box was given on
//   World-Fixed              the column on the view's right
//   Reply-Area               stacked above the round's question and answer, in the view's lower left
// The round (one question and its answer, never more) is one plain panel in the lower left, where the caption was: the question on top,
// the answer under it; a newer question takes the panel over.
// The round's panel is dark; every other part is light, at most half as wide as before and narrower when it says less, with a debug tag
// that says its primitive (Video options › IR labels). A thing marked is a soft, breathing colour over it (no outline drawn); a label on
// it hangs on a leader from a point on the thing. A part asking to confirm an action breathes. The newest part of a region comes first.
// Draws DOM.

const FRAME_EPS=.11;   // s: a box is drawn only while the frame shown is this close to its frame (a frame apart at 10 fps: the frame a moment snaps to)
export const REPLY_S=8;   // s of the recording a reply stays after its question
const esc=v=>String(v??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
// a thing's outline (visual_ref.contour: polygons in 0-1, from SAM) as an SVG path, drawn in a viewBox over the frame or its crop
const outlinePath=polys=>polys.map(p=>'M'+p.map(([x,y])=>`${x} ${y}`).join('L')+'Z').join('');
const outlineSVG=(polys,box='0 0 1 1')=>`<svg class="rz-outline" viewBox="${box}" preserveAspectRatio="none"><path d="${outlinePath(polys)}"/></svg>`;
const LEAD_PX=34;   // px from the thing's box to its label, along the leader
const ARROW={left:'←',right:'→',ahead:'↑',behind:'↓',up:'↑',down:'↓',none:'→'};

/** The state on the view at t: the newest entry of the timeline ({question id: {t, task_state, active_ui_state}}) at or before t (or on
 *  the frame shown: the video stands on frames, a question between them). */
export function stateAt(timeline,t){
  let best=null;for(const [id,e] of Object.entries(timeline||{}))if(e.t<=t+FRAME_EPS&&(!best||e.t>best.e.t||(e.t===best.e.t&&Number(id)>Number(best.id))))best={id:Number(id),e};
  return best;
}
/** Whether a component is still on the view at t (its after_s from when it was made or last updated). An Object Annotation given no
 *  after_s lasts as long as its reply (REPLY_S): with no tracking, a mark cannot follow its thing once the user moves on. */
export function alive(u,t){const after=u.component?.lifetime?.after_s??(u.component?.primitive==='Object Annotation'?REPLY_S:null);return !after||t-(u.updated_t??u.created_t)<=after+FRAME_EPS;}
/** Whether a part's target is followed after its frame: a thing marked or a part on it, its box given on the frame of the question. */
export const tracked=c=>!!c.visual_ref&&(c.primitive==='Object Annotation'||c.placement==='On-Object'||c.placement==='On-Surface')&&c.primitive!=='Replica';
/** A track's entry at t ({contour, box} or null: not in view), or undefined when t is outside it. track: {t0, times, frames}. */
export function trackAt(track,t){
  if(!track?.frames?.length||t<track.times[0]-FRAME_EPS||t>track.times.at(-1)+FRAME_EPS)return undefined;
  let i=0;for(let k=1;k<track.times.length;k++)if(Math.abs(track.times[k]-t)<Math.abs(track.times[i]-t))i=k;
  return track.frames[i];
}
/** Where a component is drawn in 2D at t: 'box' (at its target), 'side', 'reply', 'top', 'edge' or null (not drawn). follow: its
 *  target's track entry at t, if it is followed (trackAt). */
export function where(c,t,follow){
  const onFrame=!!c.visual_ref&&(Math.abs(t-c.visual_ref.frame_t)<=FRAME_EPS||!!follow);
  if(c.primitive==='Object Annotation')return onFrame?'box':'side';
  if(c.primitive==='Ambient / Status Indicator')return 'top';
  if(c.primitive==='Guidance')return 'edge';
  if(c.primitive==='Replica')return c.placement==='Reply-Area'?'reply':'side';
  if((c.placement==='On-Object'||c.placement==='On-Surface'))return onFrame?'box':'side';
  return c.placement==='Reply-Area'?'reply':'side';
}

export function createRealizer({host,stage,frameURL,trackURL=null,onTrack=()=>{}}){
  // tracks by target, asked for once each (again while one is worked out)
  const tracks=new Map(),trackKey=r=>`${r.frame_t}:${r.bbox_2d_norm.join(',')}`;
  function trackOf(c,seconds){
    if(!trackURL||!tracked(c))return null;const k=trackKey(c.visual_ref),have=tracks.get(k);
    if(have?.status==='ready')return have;if(have)return null;
    const ask=()=>fetch(trackURL(c.visual_ref,seconds)).then(r=>r.json()).then(d=>{if(d.status==='running'){tracks.set(k,{status:'running'});setTimeout(ask,2500);return;}
      tracks.set(k,d.status==='ready'?{status:'ready',t0:d.t0,times:d.times,frames:d.frames}:{status:'failed'});if(d.status==='ready')onTrack();}).catch(()=>tracks.set(k,{status:'failed'}));
    tracks.set(k,{status:'running'});ask();return null;
  }
  // a part followed at t: its target as tracked then (contour and box), or the part as it was given
  const follow=(c,t)=>{const tr=trackOf(c,c.lifetime?.after_s??REPLY_S);const e=tr?trackAt(tr,t):undefined;return e;};
  const root=Object.assign(document.createElement('div'),{className:'rz'});root.innerHTML='<div class="rz-boxes"></div><div class="rz-top"></div><div class="rz-side"></div><div class="rz-reply"></div><div class="rz-edge"></div>';
  host.append(root);const part=k=>root.querySelector('.rz-'+k);let lastKey='',debug=true;
  function card(c,task,questionId){
    const tag=`<span class="rz-tag">${esc(c.primitive)}</span>`;
    const items=c.items?.length?`<ul class="rz-items">${c.items.map(i=>{const g=i.subgoal_id&&task?.subgoals?.find(s=>s.id===i.subgoal_id),st=g?.status||i.status;return `<li class="${st==='done'?'done':''}"><i>${st==='done'?'✓':st==='pending'?'○':'•'}</i>${esc(i.label)}</li>`;}).join('')}</ul>`:'';
    const actions=c.actions?.length?`<div class="rz-actions">${c.actions.map(a=>`<button type="button" disabled title="${esc(a.effect)}">${esc(a.label)}</button>`).join('')}</div>`:'';
    // a Replica's picture; any other part whose box is on a frame not shown carries that frame's crop instead
    const replica=c.visual_ref?replicaImage(c,questionId):'';
    const level=c.status?.level?` lv-${c.status.level}`:'';
    return `<div class="rz-card p-${c.primitive.replace(/\W+/g,'-').toLowerCase()}${level}${c.actions?.length?' confirm':''}" data-ui="${esc(c.ui_id)}">${debug?tag:''}${replica}${c.title?`<h4>${esc(c.title)}</h4>`:''}${c.text?`<p>${esc(c.text)}</p>`:''}${items}${actions}</div>`;
  }
  function replicaImage(c,questionId){
    const [x0,y0,x1,y1]=c.visual_ref.bbox_2d_norm,pad=.08,a=[Math.max(0,x0-pad),Math.max(0,y0-pad),Math.min(1,x1+pad),Math.min(1,y1+pad)],w=a[2]-a[0],h=a[3]-a[1];
    // the crop of the earlier frame, as a background scaled so the box (with a margin) fills it; its aspect is the crop's
    const aspect=w/h*(stage.width/stage.height||16/9);
    const mark=c.visual_ref.contour?.length?outlineSVG(c.visual_ref.contour,`${a[0]} ${a[1]} ${w} ${h}`):`<i style="left:${((x0-a[0])/w*100).toFixed(2)}%;top:${((y0-a[1])/h*100).toFixed(2)}%;width:${((x1-x0)/w*100).toFixed(2)}%;height:${((y1-y0)/h*100).toFixed(2)}%"></i>`;
    return `<div class="rz-replica" style="aspect-ratio:${aspect.toFixed(3)};background-image:url('${esc(frameURL(questionId,c.visual_ref.frame_t))}');background-size:${(100/w).toFixed(2)}% ${(100/h).toFixed(2)}%;background-position:${(a[0]/(1-w||1)*100).toFixed(2)}% ${(a[1]/(1-h||1)*100).toFixed(2)}%">${mark}<small>${esc(c.visual_ref.label)} · ${c.visual_ref.frame_t.toFixed(1)} s</small></div>`;
  }
  return {
    setDebug(on){debug=!!on;lastKey='';},
    /** Draw the view at recording time t: timeline (layer1 from the status), responses (for the reply), questions, question: the
     *  question being asked or just asked then ({id, text, tail}: conversation.mjs captionAt; null with Input › Caption off), held: the
     *  video is held at an answered question's moment. */
    render({t,timeline,responses,questions=[],question=null,showQuestion=true,held=false}){
      // the layer covers the camera's canvas exactly
      Object.assign(root.style,{left:stage.offsetLeft+'px',top:stage.offsetTop+'px',width:stage.offsetWidth+'px',height:stage.offsetHeight+'px'});
      const at=stateAt(timeline,t);
      const ui=at?at.e.active_ui_state.filter(u=>alive(u,t)).map(u=>{const c={...u.component,_t:t,_q:u.question_id},e=follow(c,t);
        if(e===null)c._gone=true;   // followed, and out of view now
        else if(e)c.visual_ref={...c.visual_ref,bbox_2d_norm:e.box,contour:e.contour,_tracked:true};
        c._where=c._gone?(c.primitive==='Object Annotation'?null:'side'):where(c,t,e);return c;}):[];
      const r=at&&(held||t-at.e.t<=REPLY_S)?responses.find(x=>x.question_id===at.id&&x.composition):null;
      // the round: the newest question and, once it has one, its answer
      const ans=r&&(!question||question.id===r.question_id)?r:null;
      const qText=question?question.text:ans&&showQuestion?questions.find(q=>q.id===ans.question_id)?.text||'':'';
      const round=qText||ans?{q:question?.tail&&qText.length>180?'…'+qText.slice(-180):qText,a:ans?.composition?.reply||null}:null;
      const key=JSON.stringify([at?.id,round,ui.map(c=>[c.ui_id,c.title,c.text,c.items,c._where,c.visual_ref?._tracked&&c.visual_ref.bbox_2d_norm]),r?.id,debug,at?.e.task_state]);
      if(key===lastKey)return;lastKey=key;
      const task=at?.e.task_state,by=w=>ui.filter(c=>c._where===w).reverse();
      // a thing marked: its colour (on its outline, else its box) and its label on a leader, toward the side of the view with more room
      part('boxes').innerHTML=by('box').map(c=>{const [x0,y0,x1,y1]=c.visual_ref.bbox_2d_norm,annot=c.primitive==='Object Annotation',outline=c.visual_ref.contour?.length,side=1-x1>=x0?'r':'l';
        const text=esc(c.title||c.visual_ref.label);
        return `${outline?outlineSVG(c.visual_ref.contour):''}<div class="rz-box${annot?' annot':''}${outline?' outlined':''} lead-${side}" style="left:${x0*100}%;top:${y0*100}%;width:${(x1-x0)*100}%;height:${(y1-y0)*100}%;--lead:${LEAD_PX}px">${text||(!annot&&c.text)?`<i class="rz-dot"></i><i class="rz-lead"></i><span class="rz-label">${debug?`<em>${esc(c.primitive)}</em>`:''}${text}${!annot&&c.text?`<small>${esc(c.text)}</small>`:''}</span>`:''}</div>`;}).join('');
      part('top').innerHTML=by('top').map(c=>card(c,task,c._q)).join('');
      part('side').innerHTML=by('side').map(c=>card(c,task,c._q)).join('');
      part('edge').innerHTML=by('edge').map(c=>{const d=c.guidance?.direction||'none';return `<div class="rz-guide d-${d}" data-ui="${esc(c.ui_id)}"><b>${ARROW[d]}</b><span>${debug?`<em>Guidance</em>`:''}${esc(c.title||c.guidance?.destination||'')}${c.text?`<small>${esc(c.text)}</small>`:''}</span></div>`;}).join('');
      const qa=round?`<div class="rz-qa">${round.q?`<p class="rz-q">${esc(round.q)}</p>`:''}${round.a&&(round.a.title||round.a.text)?`<div class="rz-a">${round.a.title?`<h4>${esc(round.a.title)}</h4>`:''}${round.a.text?`<p>${esc(round.a.text)}</p>`:''}</div>`:''}</div>`:'';
      part('reply').innerHTML=by('reply').map(c=>card(c,task,c._q)).join('')+qa;
      // the panel stands clear of what is marked: in the lower left, else the lower right, whichever covers less of it (it moves only
      // when the other side covers clearly less, so a followed target does not make it jump to and fro)
      const rp=part('reply');
      if(rp.children.length){
        const boxes=[...part('boxes').querySelectorAll('.rz-box')].map(x=>x.getBoundingClientRect());
        const cover=()=>{const a=rp.getBoundingClientRect();return boxes.reduce((s,b)=>s+Math.max(0,Math.min(a.right,b.right)-Math.max(a.left,b.left))*Math.max(0,Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)),0);};
        const here=cover();
        if(here>0){rp.classList.toggle('right');if(cover()>=here*.5)rp.classList.toggle('right');}
      }
      // a label its panel would cover hangs on the thing's other side instead (if that is clear)
      const pr=rp.children.length?rp.getBoundingClientRect():null,hits=(a,b)=>a.left<b.right&&b.left<a.right&&a.top<b.bottom&&b.top<a.bottom;
      if(pr)for(const box of part('boxes').querySelectorAll('.rz-box')){const l=box.querySelector('.rz-label');if(!l||!hits(l.getBoundingClientRect(),pr))continue;
        const flip=()=>{box.classList.toggle('lead-r');box.classList.toggle('lead-l');};flip();if(hits(l.getBoundingClientRect(),pr))flip();}
    }};
}
