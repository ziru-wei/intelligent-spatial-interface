// Apparatus (Stage 1: an RGB video): Guidance drawn on the ground in 3D, not as a flat arrow. The ground plane at the frame shown comes
// from its depth (scripts/floor.py, GET /api/agent/floor); the path is laid on it from the user's feet, ahead along the ground and
// turning to the Guidance's direction, then seen in perspective through the camera's intrinsics. No pose is known on such a video, so
// the path is the camera's: found again for each frame drawn. Lengths are in the camera's height above the ground (the plane's d), so
// a depth whose scale is off draws the same path. Where the ground is seen (the plane's walkable grid, scripts/floor.py) the path keeps
// to it: it sets off along the heading, near the one asked, on which the ground runs on longest, and it stops where the ground is no
// longer seen (under a shelf, a wall, a car), so it never runs up what stands on the ground.

/** The path, in camera heights: where it starts ahead of the feet, how long it runs straight before a turn, its width, a turn's
 *  radius, how far it goes after the turn, and the step between its chevrons. */
export const PATH={start:.6,straight:3,width:.32,radius:1,after:2,step:.8,veer:40,miss:3};
/* veer: how far (degrees) the path may set off from the heading asked to keep to the ground seen; miss: how many points in a row off
   the ground end it (one or two are the depth's noise). */

const add=(a,b,k=1)=>[a[0]+b[0]*k,a[1]+b[1]*k,a[2]+b[2]*k],cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const norm=a=>{const l=Math.hypot(...a)||1;return a.map(x=>x/l);};

/** The centerline on the ground, in its own 2D frame ([ahead, right] in camera heights), with each point's heading (radians, 0 ahead,
 *  positive to the right), for a direction (DIRECTIONS of the IR: ahead, left, right, behind; others straight). */
export function centerline(direction,p=PATH){
  const pts=[],turn=direction==='right'?1:direction==='left'?-1:direction==='behind'?1:0,sweep=direction==='behind'?Math.PI:Math.PI/2;
  for(let a=p.start;a<=p.start+p.straight+1e-9;a+=.1)pts.push({a,b:0,h:0});
  if(!turn){for(let a=p.start+p.straight+.1;a<=p.start+p.straight+p.after;a+=.1)pts.push({a,b:0,h:0});return pts;}
  const a0=p.start+p.straight,r=p.radius;
  for(let k=1;k<=24;k++){const th=sweep*k/24;pts.push({a:a0+r*Math.sin(th),b:turn*r*(1-Math.cos(th)),h:turn*th});}
  const last=pts.at(-1);for(let s=.1;s<=p.after;s+=.1)pts.push({a:last.a+s*Math.cos(last.h),b:last.b+s*Math.sin(last.h),h:last.h});
  return pts;
}

// The plane's own frame: a point on the ground at [ahead, right] (camera heights) in the camera, the camera's view of a point, and
// whether a point on the ground is seen to be ground (1), seen not to be (0), or not seen (null: beside or above the frame)
function onPlane(plane,K){
  const n=norm(plane.n),h=plane.d,z=[0,0,1];
  const f=norm(add(z,n,-(z[0]*n[0]+z[1]*n[1]+z[2]*n[2]))),r=norm(cross(f,n)),foot=n.map(x=>-x*h);
  const at=(a,b)=>add(add(foot,f,a*h),r,b*h);
  const see=P=>P[2]>.05*h?[(K.fx*P[0]/P[2]+K.cx)/K.width,(K.fy*P[1]/P[2]+K.cy)/K.height]:null;
  // below the frame is the ground at the user's feet, unseen (1)
  const grid=plane.walkable,rows=grid?.length,cols=grid?.[0]?.length;
  const ground=(a,b)=>{if(!grid)return 1;const q=see(at(a,b));if(!q)return 0;const [u,v]=q;
    if(v>=1)return 1;if(u<0||u>=1||v<0)return null;return grid[Math.floor(v*rows)][Math.floor(u*cols)]==='1'?1:0;};
  return {at,see,ground,grid};
}
const turn=(x,y,t)=>[x*Math.cos(t)-y*Math.sin(t),x*Math.sin(t)+y*Math.cos(t)],RAD=Math.PI/180;
// a line set off at t (radians): how far it keeps to the ground (the misses that end it not counted) and how much ground seen it runs on
function reach(ground,line,t,p){let miss=0,last=0,seen=0;
  for(let i=0;i<line.length;i++){const [a,b]=turn(line[i].a,line[i].b,t),g=ground(a,b);
    if(g===null){last=i;continue;}if(g){miss=0;last=i;seen++;}else if(++miss>=p.miss)break;}
  return {last,seen};}

/** Where the path would go on this frame's ground: {heading: the degrees it sets off from the heading asked, reach: how many of its
 *  centerline's points (0.1 camera heights apart) keep to the ground}. It sets off along the heading on which the ground runs on
 *  longest, near the one asked and near from (the heading drawn just before: it does not leave it for one barely better, so it does
 *  not flick between two from frame to frame). */
export function steer(plane,K,direction,{from=0}={},p=PATH){
  if(!plane?.n||!(plane.d>0))return null;
  const {ground,grid}=onPlane(plane,K),plain=centerline(direction,p);
  if(!grid)return {heading:0,reach:plain.length-1};
  let best=null;
  for(let d=-p.veer;d<=p.veer;d+=5){const r=reach(ground,plain,d*RAD,p),score=r.seen-.1*Math.abs(d)-.3*Math.abs(d-from);
    if(!best||score>best.score)best={score,heading:d,reach:r.last};}
  return {heading:best.heading,reach:best.reach};
}

/** The path seen through the camera: {ribbon: [[u, v], ...] (a closed polygon, 0-1 of the frame), chevrons: [[[u, v], ...], ...],
 *  heading: the degrees it sets off from the heading asked, reach: its centerline's points drawn, whole: whether it runs on through
 *  its turn (or its whole length) before the ground is no longer seen}, or null when the plane is none or nothing of it is in front
 *  of the camera. plane: {n, d, walkable?} (scripts/floor.py), K: the intrinsics. way: {heading, reach} as steer gives them (by
 *  default, steer's on this frame; the display eases them from frame to frame). */
export function floorPath(plane,K,direction,way=null,p=PATH){
  if(!plane?.n||!(plane.d>0))return null;
  way=way||steer(plane,K,direction,{},p);if(!way)return null;
  const {at,see}=onPlane(plane,K),plain=centerline(direction,p),t0=way.heading*RAD,kept=Math.max(0,Math.min(plain.length-1,Math.round(way.reach)));
  const line=plain.slice(0,kept+1).map(q=>{const [a,b]=turn(q.a,q.b,t0);return {a,b,h:q.h+t0};});
  const w=p.width/2,left=[],right=[];
  for(const q of line){const rt=[-Math.sin(q.h),Math.cos(q.h)];   // the path's own right, on the ground
    const pl=see(at(q.a-rt[0]*w,q.b-rt[1]*w)),pr=see(at(q.a+rt[0]*w,q.b+rt[1]*w));if(pl&&pr){left.push(pl);right.push(pr);}}
  if(left.length<2)return null;
  const chevrons=[];let run=0;
  for(let i=1;i<line.length;i++){run+=Math.hypot(line[i].a-line[i-1].a,line[i].b-line[i-1].b);if(run<p.step)continue;run=0;
    const q=line[i],fw=[Math.cos(q.h),Math.sin(q.h)],sd=[-Math.sin(q.h),Math.cos(q.h)],c=s=>[q.a+fw[0]*s[0]+sd[0]*s[1],q.b+fw[1]*s[0]+sd[1]*s[1]];
    const shape=[[.12,0],[-.06,-.11],[-.06,-.06],[.06,0],[-.06,.06],[-.06,.11]].map(c).map(([a,b])=>see(at(a,b)));
    if(shape.every(Boolean))chevrons.push(shape);}
  const turnsAt=plain.findIndex(q=>q.h!==0),whole=turnsAt<0?kept===plain.length-1:kept>=Math.min(plain.length-1,turnsAt+12);
  return {ribbon:[...left,...right.reverse()],chevrons,heading:way.heading,reach:kept,whole};
}
