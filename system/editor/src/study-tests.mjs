// The study videos the MVP is tested on (study-tests.json, GET /api/study/tests), in the Space tab of an RGB-only recording: each one
// opens its participant's conversation, and says whether its frames have depth (estimated: scripts/depth.py) and segments (what each
// pixel is: scripts/semantic.py, for Guidance laid on what is walked on); Apply depth & segments works them out for the ones without
// (POST /api/study/depth), shown as it goes.
const esc=v=>String(v??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const LABEL={ready:'Depth',none:'No depth',queued:'Queued',failed:'Failed'};
const WAITING=['running','queued'],LACKING=['none','failed'];
// one state for a video's frames: its depth until that is ready, then its segments
const state=t=>{const d=t.depth||{status:'none'},s=t.semantic||{status:'none'};
  if(d.status!=='ready')return {...d,what:'Depth'};
  if(s.status==='ready')return {...s,what:'Segments',label:'Depth · segments'};
  return {...s,what:'Segments',label:s.status==='none'?'Depth':s.status==='failed'?'Depth · segments failed':null};};
export function showStudyTests(el,current){
  let timer=null;
  const label=d=>d.label||(d.status==='running'?`${d.what} ${Math.round(100*d.done/Math.max(1,d.frames))}%`:LABEL[d.status]||d.status);
  function draw(tests){
    const busy=tests.some(t=>WAITING.includes(t.depth?.status)||WAITING.includes(t.semantic?.status)),
      missing=tests.filter(t=>!t.missing&&(LACKING.includes(t.depth?.status||'none')||LACKING.includes(t.semantic?.status||'none')));
    el.innerHTML=`<div class="level"><h3>Test videos</h3><button type="button" id="apply-depth" ${missing.length?'':'disabled'} title="Estimate each frame's depth (Depth Anything V2, metric) and segment it (Mask2Former, ADE20K) for the test videos without them">Apply depth &amp; segments</button></div>
      <ul class="items">${tests.map(t=>{const d=state(t),here=t.session&&new URL(t.session,location.href).pathname===current;
        return `<li class="item test-video${here?' here':''}" data-session="${esc(t.session||'')}" data-conversation="${esc(t.conversation||'')}" title="${esc([t.title||t.clip,t.why].filter(Boolean).join(' · '))}"><span class="tv-name">${esc((t.title||t.clip).split(' - ')[0])} · ${esc(t.participant)}</span>
          <span class="depth-state st-${esc(d.status)}" title="${esc(d.error||(d.source?`${d.source}${d.status==='ready'?'':` · ${d.done}/${d.frames} frames`}`:''))}"><i></i>${esc(t.missing?'No video':label(d))}</span></li>`;}).join('')}</ul>`;
    el.querySelectorAll('.test-video').forEach(li=>li.onclick=()=>{if(!li.dataset.session||li.classList.contains('here'))return;
      const u=new URL(location.href);u.searchParams.set('session',li.dataset.session);u.searchParams.delete('t');
      if(li.dataset.conversation)u.searchParams.set('conversation',li.dataset.conversation);else u.searchParams.delete('conversation');location.href=u.href;});
    el.querySelector('#apply-depth').onclick=async e=>{e.currentTarget.disabled=true;
      const r=await fetch('/api/study/depth',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}).then(r=>r.json()).catch(()=>null);if(r?.tests)draw(r.tests);};
    clearTimeout(timer);if(busy)timer=setTimeout(load,3000);
  }
  async function load(){const r=await fetch('/api/study/tests').then(r=>r.json()).catch(()=>null);if(!r?.tests?.length){el.hidden=true;return;}el.hidden=false;draw(r.tests);}
  load();
}
