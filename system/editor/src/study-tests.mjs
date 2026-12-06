// The study videos the MVP is tested on (study-tests.json, GET /api/study/tests), in the Space tab of an RGB-only recording: each one
// opens its participant's conversation, and says whether it has depth (estimated: scripts/depth.py); Apply depth estimates it for the
// ones without (POST /api/study/depth), shown as it goes.
const esc=v=>String(v??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const LABEL={ready:'Depth',none:'No depth',queued:'Queued',failed:'Failed'};
export function showStudyTests(el,current){
  let timer=null;
  const label=d=>d.status==='running'?`Depth ${Math.round(100*d.done/Math.max(1,d.frames))}%`:LABEL[d.status]||d.status;
  function draw(tests){
    const busy=tests.some(t=>['running','queued'].includes(t.depth?.status)),missing=tests.filter(t=>!t.missing&&['none','failed'].includes(t.depth?.status));
    el.innerHTML=`<div class="level"><h3>Test videos</h3><button type="button" id="apply-depth" ${missing.length?'':'disabled'} title="Estimate each frame's depth (Depth Anything V2, metric) for the test videos without it">Apply depth</button></div>
      <ul class="items">${tests.map(t=>{const d=t.depth||{status:'none'},here=t.session&&new URL(t.session,location.href).pathname===current;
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
