import * as THREE from 'three';
// An RGB-only recording (session.json kind 'rgb-video', scripts/recording_video.py): a plain video with no camera poses, depth, hands or
// scan. Its clip is a run of segments of source files (video.segments: source, start, end, at on the clip's clock), played from the
// server (GET /api/video, with range requests) in one <video>, shown as the recorded camera's background. While the editor plays, the video
// plays at the editor's speed and is put back on its time when it drifts; paused or scrubbed, it is sought to the frame exactly.

const DRIFT_S=.25;   // playing: how far the video may be from the editor's clock before it is sought again

/** The segment of an RGB-only recording at clip time t, and the time in its source file. */
export function segmentAt(segments,t){
  const seg=[...segments].reverse().find(s=>s.at<=t+1e-6)||segments[0];
  return {seg,raw:Math.min(seg.end,seg.start+Math.max(0,t-seg.at))};
}

export function createRgbVideo({session,sessionPath,mediaURL=name=>new URL(`/api/video?session=${encodeURIComponent(sessionPath)}&file=${encodeURIComponent(name)}`,location.href).href}){
  const segments=session.video?.segments||[];if(!segments.length)throw Error('This recording has no video.');
  const video=document.createElement('video');Object.assign(video,{playsInline:true,preload:'auto',muted:false,crossOrigin:'anonymous'});
  const texture=new THREE.VideoTexture(video);texture.colorSpace=THREE.SRGBColorSpace;
  let source=null,sound=true,ready=null;
  const once=(el,ev)=>new Promise((ok,no)=>{const y=()=>{off();ok();},n=()=>{off();no(Error(video.error?.message||'The video could not be loaded.'));},off=()=>{el.removeEventListener(ev,y);el.removeEventListener('error',n);};el.addEventListener(ev,y,{once:true});el.addEventListener('error',n,{once:true});});
  function load(name){if(source===name)return ready;source=name;video.src=mediaURL(name);ready=once(video,'loadeddata');return ready;}
  async function seek(raw){if(Math.abs(video.currentTime-raw)<1/120&&video.readyState>=2)return;video.currentTime=raw;await once(video,'seeked');}
  return {
    texture,video,
    get sound(){return sound;},
    /** Whether the video's own sound plays (Video options › Video sound). */
    setSound(on){sound=!!on;video.muted=!sound;},
    /** Shows clip time t: playing (at rate) keeps the video running near t; else the frame at t exactly. */
    async show(t,{playing=false,rate=1}={}){
      const {seg,raw}=segmentAt(segments,t);await load(seg.source);
      if(playing){
        video.playbackRate=Math.max(.0625,Math.min(16,rate));
        if(Math.abs(video.currentTime-raw)>DRIFT_S)video.currentTime=raw;
        if(video.paused){video.muted=!sound;await video.play().catch(()=>{video.muted=true;return video.play().catch(()=>{});});}   // no sound until the page was used
      }else{if(!video.paused)video.pause();await seek(raw);}
      texture.needsUpdate=true;
    },
    pause(){if(!video.paused)video.pause();},
    dispose(){video.pause();video.removeAttribute('src');video.load();texture.dispose();}};
}
