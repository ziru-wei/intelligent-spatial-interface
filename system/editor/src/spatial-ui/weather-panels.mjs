// Weather's own 2D controls (modos/mods/weather.json `controls`, setting `style`): the forecast's moments as a weather form, not a
// video player. Three styles, one interface:
//   arc     Sky arc: the day's moments along the sky's path; the sun or moon at the moment shown is the scrubber
//   ribbon  Forecast ribbon: one glass chip per moment (time, glyph, temperature, precipitation)
//   ring    Time ring: a 24 h ring around the sky orb; precipitation hours in blue, the moment shown as a dot to drag around
// When the forecast spans days, every style has the same Day Buttons below it: one capsule per day (its sky, high and low).
// Each is drawn on a canvas, shown on one plane facing +z at the origin (the caller places it on the view stack). pick(uv) says what a
// point of the plane does: {kind:'date', value} or {kind:'seek', index} (index into the whole timeline).
import * as THREE from 'three';

const M_PER_PX=.0012,DPR=2.5,FONT='system-ui, -apple-system, "Helvetica Neue", sans-serif';
const WEEKDAYS=['SUN','MON','TUE','WED','THU','FRI','SAT'];
const WET=new Set(['rain','snow','storm']);
const hourOf=e=>{const m=/^(\d{1,2}):(\d{2})/.exec(e.local_time||e.time||'');return m?+m[1]+(+m[2])/60:12;};
const timeOf=e=>e.local_time||e.time||e.period||'';
const deg=e=>Number.isFinite(e?.temp_c)?`${Math.round(e.temp_c)}°`:'';
const dayOf=iso=>{const d=new Date(iso+'T12:00:00');return {wd:WEEKDAYS[d.getDay()],d:d.getDate()};};
const wetness=e=>WET.has(e?.condition)?Math.max(.25,Math.min(1,e.intensity??.6)):0;

// ——— glyphs, drawn in a 32-unit box ———
const CLOUD=new Path2D('M9 22h15a5 5 0 0 0 0-10 7 7 0 0 0-13.4 1.6A4.3 4.3 0 0 0 9 22z'),MOON=new Path2D('M20 6a10 10 0 1 0 7 15 8 8 0 0 1-7-15z');
function sun(x){x.fillStyle='#ffd36b';x.beginPath();x.arc(16,16,7,0,7);x.fill();x.strokeStyle='#ffd36b';x.lineWidth=2;x.lineCap='round';
  for(let k=0;k<8;k++){const a=k*Math.PI/4;x.beginPath();x.moveTo(16+Math.cos(a)*10.5,16+Math.sin(a)*10.5);x.lineTo(16+Math.cos(a)*13.5,16+Math.sin(a)*13.5);x.stroke();}}
function moon(x){x.fillStyle='#cfdcf2';x.fill(MOON);}
function cloud(x,color='#e9eef6',dy=0){x.save();x.translate(0,dy);x.fillStyle=color;x.fill(CLOUD);x.restore();}
function small(x,f){x.save();x.translate(5,-6);x.scale(.6,.6);f(x);x.restore();}
export function glyph(x,e,cx,cy,size){
  const c=e?.condition||'clear',night=!!e?.night;x.save();x.translate(cx-size/2,cy-size/2);x.scale(size/32,size/32);
  const lines=(color,draw)=>{x.strokeStyle=color;x.lineWidth=2;x.lineCap='round';draw();};
  if(c==='clear')(night?moon:sun)(x);
  else if(c==='partly_cloudy'){small(x,night?moon:sun);cloud(x);}
  else if(c==='cloudy')cloud(x,'#d9e1ec');
  else if(c==='fog'){cloud(x,'#c9d1dc',-4);lines('#c9d1dc',()=>{for(const y of [23,27]){x.beginPath();x.moveTo(8,y);x.lineTo(25,y);x.stroke();}});}
  else if(c==='rain'||c==='storm'){cloud(x,c==='storm'?'#aeb8c8':'#c9d3e2',-3);
    if(c==='storm'){x.fillStyle='#ffd36b';x.beginPath();x.moveTo(17,19);x.lineTo(12,26);x.lineTo(16,26);x.lineTo(14,31);x.lineTo(21,23);x.lineTo(17,23);x.closePath();x.fill();}
    else lines('#7cc4ff',()=>{for(const dx of [12,17,22]){x.beginPath();x.moveTo(dx,24);x.lineTo(dx-1.5,28);x.stroke();}});}
  else if(c==='snow'){cloud(x,'#dfe7f2',-3);x.fillStyle='#ffffff';for(const [dx,dy] of [[11,25],[16,28],[21,25]]){x.beginPath();x.arc(dx,dy,1.6,0,7);x.fill();}}
  else cloud(x);
  x.restore();
}
// the sun or moon at the moment shown: its colour follows the sky of that moment
function orb(x,e,cx,cy,r){
  const night=!!e?.night,wet=WET.has(e?.condition),stops=night?['#e2e9f4','#8a9bb5','#2a3a52']:wet?['#e3eefa','#8ea9c8','#2d4865']:e?.condition==='clear'?['#fff3c4','#ffc457','#d9781e']:['#f2f6fb','#b6c9de','#5a7594'];
  const g=x.createRadialGradient(cx-r*.3,cy-r*.35,r*.1,cx,cy,r);g.addColorStop(0,stops[0]);g.addColorStop(.6,stops[1]);g.addColorStop(1,stops[2]);
  x.save();x.shadowColor=night||wet?'rgba(140,190,255,.55)':'rgba(255,200,90,.55)';x.shadowBlur=r*.7;x.fillStyle=g;x.beginPath();x.arc(cx,cy,r,0,7);x.fill();x.restore();
}
const text=(x,t,px,y,{size=12,weight=600,color='#fff',align='center',shadow=true,spacing=0}={})=>{x.save();x.font=`${weight} ${size}px ${FONT}`;x.textAlign=align;x.textBaseline='middle';x.fillStyle=color;
  if('letterSpacing' in x)x.letterSpacing=`${spacing}px`;if(shadow){x.shadowColor='rgba(0,0,0,.6)';x.shadowBlur=4;x.shadowOffsetY=1;}x.fillText(t,px,y);x.restore();};
function rounded(x,X,Y,w,h,r){x.beginPath();x.moveTo(X+r,Y);x.arcTo(X+w,Y,X+w,Y+h,r);x.arcTo(X+w,Y+h,X,Y+h,r);x.arcTo(X,Y+h,X,Y,r);x.arcTo(X,Y,X+w,Y,r);x.closePath();}
function glass(x,X,Y,w,h,r,on=false,alpha=.5){x.save();rounded(x,X,Y,w,h,r);
  if(on){x.shadowColor='rgba(0,0,0,.45)';x.shadowBlur=24;x.shadowOffsetY=10;x.fillStyle='rgba(255,255,255,.92)';x.fill();}
  else{x.fillStyle=`rgba(28,32,40,${alpha})`;x.fill();x.strokeStyle='rgba(255,255,255,.18)';x.lineWidth=1;x.stroke();}x.restore();}
// Day Buttons, below the style: one capsule per date, its sky at a glance (the wettest moment's glyph) and its high and low; the date
// shown is lit. Large enough to press with a hand ray. Returns their height (0 for one day).
const DAY={w:118,h:46,gap:10,above:22};
const dayRowWidth=s=>s.days.length>1?s.days.length*DAY.w+(s.days.length-1)*DAY.gap:0;
function dayButtons(x,s,cx,y,hits){
  if(s.days.length<2)return;
  let X=cx-dayRowWidth(s)/2;
  for(const iso of s.days){const all=s.byDate[iso]||[],on=iso===s.date,{wd,d}=dayOf(iso),ts=all.map(e=>e.temp_c).filter(Number.isFinite);
    const wet=all.filter(e=>WET.has(e.condition)).sort((a,b)=>(b.intensity||0)-(a.intensity||0))[0],pick=wet||all.find(e=>!e.night)||all[0];
    glass(x,X,y-DAY.h/2,DAY.w,DAY.h,DAY.h/2,on,.5);const ink=on?'#10202e':'#fff';
    glyph(x,pick,X+26,y,28);
    text(x,`${wd} ${d}`,X+48,y-8,{size:13,weight:750,align:'left',color:ink,shadow:!on,spacing:1});
    if(ts.length)text(x,`${Math.round(Math.max(...ts))}° / ${Math.round(Math.min(...ts))}°`,X+48,y+10,{size:11,weight:550,align:'left',color:on?'#3a4a58':'rgba(255,255,255,.75)',shadow:!on});
    hits.push({x:X-DAY.gap/2,y:y-DAY.h/2-6,w:DAY.w+DAY.gap,h:DAY.h+12,action:{kind:'date',value:iso}});X+=DAY.w+DAY.gap;}
}
const daysBelow=s=>s.days.length>1?DAY.above+DAY.h:0;

// ——— Sky arc ———
function skyArc(x,s,hits){
  const W=460,H=214+daysBelow(s),n=s.local.length,cx=W/2,cy=170,R=190,SQ=.62;
  const ang=i=>Math.PI*(1-(i+.5)/n),pt=(i)=>[cx+Math.cos(ang(i))*R,cy-Math.sin(ang(i))*R*SQ];
  const path=(a0,a1)=>{x.beginPath();for(let t=0;t<=48;t++){const a=a0+(a1-a0)*t/48,px=cx+Math.cos(a)*R,py=cy-Math.sin(a)*R*SQ;t?x.lineTo(px,py):x.moveTo(px,py);}};
  x.save();x.strokeStyle='rgba(255,255,255,.3)';x.lineWidth=2;x.setLineDash([2,6]);x.lineCap='round';path(Math.PI,0);x.stroke();x.restore();
  x.save();x.strokeStyle='rgba(160,210,255,.95)';x.lineWidth=2.5;x.lineCap='round';x.shadowColor='#7cc4ff';x.shadowBlur=6;path(Math.PI,ang(s.cur));x.stroke();x.restore();
  x.fillStyle='rgba(255,255,255,.35)';x.fillRect(cx-R-18,cy,2*R+36,1);
  // hour labels on the horizon: the hour alone, skipped where the arc's ends crowd them (the shown one always)
  let lastX=-1e9;const xs=s.local.map((_,i)=>pt(i)[0]);
  s.local.forEach(({e},i)=>{const [px,py]=pt(i),on=i===s.cur;if(!on)glyph(x,e,px,py,22);
    const near=Math.abs(xs[s.cur]-px)<22&&!on;if(on||(px-lastX>=24&&!near)){text(x,timeOf(e).replace(/:00$/,''),px,cy+15,{size:on?11:10,weight:on?700:600,color:on?'#fff':'rgba(255,255,255,.55)'});lastX=px;}});
  const e=s.local[s.cur]?.e,[ox,oy]=pt(s.cur);
  x.save();x.strokeStyle='rgba(255,255,255,.4)';x.setLineDash([2,3]);x.beginPath();x.moveTo(ox,oy+30);x.lineTo(ox,cy-4);x.stroke();x.restore();
  orb(x,e,ox,oy,28);glyph(x,e,ox,oy-2,52);
  // the readout inside the arc, over the horizon: never over the arc's glyphs
  text(x,deg(e),cx,cy-58,{size:34,weight:300});
  text(x,(e?.summary||'').toUpperCase(),cx,cy-28,{size:10.5,weight:650,color:'rgba(255,255,255,.85)',spacing:.6});
  dayButtons(x,s,cx,214+DAY.above+DAY.h/2-8,hits);
  return {W,H,scrub:(px,py)=>{const a=Math.atan2((cy-py)/SQ,px-cx),k=Math.round((1-Math.max(0,Math.min(Math.PI,a<-Math.PI/2?Math.PI:a))/Math.PI)*n-.5);return Math.max(0,Math.min(n-1,k));}};
}

// ——— Forecast ribbon ———
function ribbon(x,s,hits){
  const n=s.local.length,cw=n>10?44:52,ch=92,ow=66,oh=112,gap=6;
  const rowW=(n-1)*(cw+gap)+ow,W=Math.max(rowW,dayRowWidth(s))+8,top=oh+30,H=top+8+daysBelow(s),base=top;
  let X=(W-rowW)/2;
  const centers=[];
  s.local.forEach(({e,index},i)=>{const on=i===s.cur,w=on?ow:cw,h=on?oh:ch,Y=base-h-(on?6:0);glass(x,X,Y,w,h,on?20:16,on,.5);
    const ink=on?'#10202e':'#fff';text(x,timeOf(e),X+w/2,Y+(on?16:14),{size:on?12:10.5,weight:700,color:ink,shadow:!on});
    glyph(x,e,X+w/2,Y+h/2-2,on?34:26);text(x,deg(e),X+w/2,Y+h-24,{size:on?18:14,weight:on?700:500,color:ink,shadow:!on});
    const bw=on?40:30;x.fillStyle='rgba(124,196,255,.22)';x.fillRect(X+(w-bw)/2,Y+h-10,bw,3);x.fillStyle='#5fb4ff';x.fillRect(X+(w-bw)/2,Y+h-10,bw*wetness(e),3);
    hits.push({x:X,y:Y,w,h,action:{kind:'seek',index}});centers.push(X+w/2);X+=w+gap;});
  dayButtons(x,s,W/2,base+8+DAY.above+DAY.h/2-8,hits);
  return {W,H,scrub:px=>{let best=0;centers.forEach((c,i)=>{if(Math.abs(c-px)<Math.abs(centers[best]-px))best=i;});return best;}};
}

// ——— Time ring ———
function ring(x,s,hits){
  const W=420,H=230+daysBelow(s),cx=112,cy=115,R=82,a=h=>h/24*2*Math.PI-Math.PI/2,e=s.local[s.cur]?.e;
  x.save();x.beginPath();x.arc(cx,cy,R,0,7);x.fillStyle='rgba(20,26,36,.35)';x.fill();x.lineWidth=10;x.strokeStyle='rgba(255,255,255,.18)';x.stroke();x.restore();
  const seg=(h0,h1,color,glowing)=>{x.save();x.lineWidth=10;x.lineCap=glowing?'round':'butt';x.strokeStyle=color;if(glowing){x.shadowColor=color;x.shadowBlur=8;}x.beginPath();x.arc(cx,cy,R,a(h0),a(h1));x.stroke();x.restore();};
  const all=s.byDate[s.date]||[],day=all.filter(v=>!v.night).map(hourOf);if(day.length)seg(Math.min(...day)-.5,Math.max(...day)+.5,'rgba(255,211,107,.38)');
  // precipitation: consecutive wet moments as one segment
  let run=null;const hs=s.local.map(({e})=>[hourOf(e),WET.has(e.condition)]);
  const step=hs.length>1?Math.max(.5,Math.min(...hs.slice(1).map((v,i)=>v[0]-hs[i][0]).filter(d=>d>0))):1;
  hs.forEach(([h,wet],i)=>{if(wet&&!run)run=[h-step/2,h+step/2];else if(wet)run[1]=h+step/2;if((!wet||i===hs.length-1)&&run){seg(run[0],run[1],'#5fb4ff',true);run=null;}});
  for(let h=0;h<24;h++){const r1=R+9,r2=R+(h%6?12:16);x.strokeStyle=`rgba(255,255,255,${h%6?.35:.8})`;x.lineWidth=h%6?1:1.6;x.beginPath();x.moveTo(cx+Math.cos(a(h))*r1,cy+Math.sin(a(h))*r1);x.lineTo(cx+Math.cos(a(h))*r2,cy+Math.sin(a(h))*r2);x.stroke();}
  for(const h of [0,6,12,18])text(x,String(h).padStart(2,'0'),cx+Math.cos(a(h))*(R+27),cy+Math.sin(a(h))*(R+27),{size:10,color:'rgba(255,255,255,.7)'});
  orb(x,e,cx,cy,44);glyph(x,e,cx,cy-2,72);
  const ch=hourOf(e||{});x.save();x.shadowColor='rgba(0,0,0,.5)';x.shadowBlur=6;x.fillStyle='#fff';x.beginPath();x.arc(cx+Math.cos(a(ch))*R,cy+Math.sin(a(ch))*R,9,0,7);x.fill();x.restore();
  const {wd,d}=dayOf(s.date),tx=236;
  text(x,`${wd} ${d} · ${timeOf(e||{})}`,tx,72,{size:12,weight:700,align:'left',color:'rgba(255,255,255,.85)',spacing:1.4});
  text(x,deg(e),tx-2,112,{size:50,weight:200,align:'left'});
  text(x,e?.summary||'',tx,150,{size:14,weight:600,align:'left',color:'#a9d6ff'});
  dayButtons(x,s,W/2,230+DAY.above+DAY.h/2-8,hits);
  hits.push({x:cx-R-20,y:cy-R-20,w:2*R+40,h:2*R+40,action:{kind:'scrub'}});
  return {W,H,scrub:(px,py)=>{let h=(Math.atan2(py-cy,px-cx)+Math.PI/2)/(2*Math.PI)*24;h=(h+24)%24;let best=0;s.local.forEach(({e},i)=>{if(Math.abs(hourOf(e)-h)<Math.abs(hourOf(s.local[best].e)-h))best=i;});return best;}};
}

const DRAW={arc:skyArc,ribbon,ring};
export const STYLES=Object.keys(DRAW);

/** A Weather 2D control of one style. set(state) redraws it: {days: dates offered, date: the date shown, local: [{e, index}] the
 *  date's moments, cur: the shown moment's position in local, byDate: {date: entries}}. */
export function weatherPanel(style){
  const draw=DRAW[style]||skyArc,canvas=document.createElement('canvas'),x=canvas.getContext('2d');
  // a texture's size is fixed once it is on the GPU (three.js): a canvas of another size gets a new texture
  const texture=()=>{const t=new THREE.CanvasTexture(canvas);t.colorSpace=THREE.SRGBColorSpace;t.anisotropy=8;return t;};
  let tex=texture();
  const mesh=new THREE.Mesh(new THREE.PlaneGeometry(1,1),new THREE.MeshBasicMaterial({map:tex,transparent:true,depthTest:false,depthWrite:false,toneMapped:false}));
  mesh.renderOrder=20;mesh.userData.action={kind:'scrub'};mesh.userData.panel=true;
  const group=new THREE.Group();group.add(mesh);
  let hits=[],layout=null,state=null;
  function set(s){state=s;
    // measured once at the size it needs (the ribbon's width follows the number of moments), then drawn
    hits=[];x.setTransform(1,0,0,1,0,0);const probe=draw(x,s,[]);const W=probe.W,H=probe.H;
    const cw=Math.ceil(W*DPR),ch=Math.ceil(H*DPR),resized=cw!==canvas.width||ch!==canvas.height;
    canvas.width=cw;canvas.height=ch;x.setTransform(DPR,0,0,DPR,0,0);x.clearRect(0,0,W,H);
    layout=draw(x,s,hits);
    if(resized){tex.dispose();tex=texture();mesh.material.map=tex;mesh.material.needsUpdate=true;}else tex.needsUpdate=true;
    mesh.geometry.dispose();mesh.geometry=new THREE.PlaneGeometry(W*M_PER_PX,H*M_PER_PX);}
  /** What a point of the plane does; while dragging, only moving through time. */
  function pick(uv,{drag=false}={}){
    if(!layout||!uv||!state)return null;const px=uv.x*layout.W,py=(1-uv.y)*layout.H;
    if(!drag){const h=hits.find(h=>px>=h.x&&px<=h.x+h.w&&py>=h.y&&py<=h.y+h.h);if(h&&h.action.kind!=='scrub')return h.action;
      if(!h&&hits.some(h=>h.action.kind==='scrub'))return null;}   // a style with its own scrub area (the ring) moves time only there
    const i=layout.scrub(px,py);return state.local[i]?{kind:'seek',index:state.local[i].index}:null;}
  return {group,mesh,set,pick,style,update(){},dispose(){mesh.geometry.dispose();tex.dispose();mesh.material.dispose();}};
}
