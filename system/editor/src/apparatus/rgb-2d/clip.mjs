// Apparatus (Stage 1), in Node only (the bridge): a clip of the ring buffer for the composer (observe.mjs observeClip): its frames, in
// order, made into one short H.264 video at the buffer's rate (1 frame a second, so the model's own sampling, 1 fps, sees each once).
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFile} from 'node:child_process';

/** frames: [{mime_type, data (base64 JPEG)}] in order; fps: their rate. → {mime_type: 'video/mp4', data (base64)}. */
export async function encodeClip(frames,fps=1){
  const dir=mkdtempSync(join(tmpdir(),'gsui-clip-'));
  try{
    frames.forEach((f,i)=>writeFileSync(join(dir,`f${String(i).padStart(3,'0')}.jpg`),Buffer.from(f.data,'base64')));
    await new Promise((ok,fail)=>execFile('ffmpeg',['-v','error','-y','-framerate',String(fps),'-i',join(dir,'f%03d.jpg'),'-vf','scale=trunc(iw/2)*2:trunc(ih/2)*2',
      '-c:v','libx264','-pix_fmt','yuv420p','-r',String(fps),join(dir,'clip.mp4')],{timeout:30000},e=>e?fail(Error('Making the clip failed: '+e.message)):ok()));
    return {mime_type:'video/mp4',data:readFileSync(join(dir,'clip.mp4')).toString('base64')};
  }finally{rmSync(dir,{recursive:true,force:true});}
}
