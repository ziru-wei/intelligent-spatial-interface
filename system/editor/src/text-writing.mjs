// Writing effect for answer text: characters appear one after another at a set pace (chars per second), whatever chunks the model streams
// them in (Gemini sends an answer in a few large bursts, much faster than it can be read). The character being written is wiped in left to
// right with a soft edge.
//
// The answer's texture canvas (src/agent.mjs glowTexture) carries `ink`: {lines: [{text, font, size, x, y (top)}], glow: [[blur, colour]]};
// drawWritten(canvas, n) redraws that canvas with the first n characters (fractional: the current one partly drawn) and returns how many
// there are in all. Spaces take no time.

// Every character to write, in reading order: {x, top, w, h, size}. A character is a grapheme; x from the canvas's own measure.
function glyphs(ctx,ink){
  const out=[];
  for(const l of ink.lines){
    ctx.font=l.font;ctx.textBaseline='top';
    for(const {index,segment:ch} of new Intl.Segmenter().segment(l.text)){
      if(!ch.trim())continue;
      out.push({x:l.x+ctx.measureText(l.text.slice(0,index)).width,top:l.y-l.size*.15,w:ctx.measureText(ch).width,h:l.size*1.45,size:l.size});
    }
  }
  return out;
}
function cache(canvas){
  const ink=canvas.ink;if(canvas.writing)return canvas.writing;
  const full=new OffscreenCanvas(canvas.width,canvas.height),fx=full.getContext('2d');fx.fillStyle='#ffffff';fx.textBaseline='top';
  for(const l of ink.lines){fx.font=l.font;if(l.bullet)fx.fillText('·',l.bulletX,l.y);fx.fillText(l.text,l.x,l.y);}
  const mask=new OffscreenCanvas(canvas.width,canvas.height);
  // A bullet is written with its line's first character.
  return canvas.writing={full,mask,glyphs:glyphs(mask.getContext('2d'),ink)};
}
/** Redraws the texture canvas with n characters written; returns the number of characters. */
export function drawWritten(canvas,n){
  if(!canvas.ink)return 0;
  const c=cache(canvas),m=c.mask.getContext('2d'),ctx=canvas.getContext('2d'),done=Math.floor(n),p=n-done;
  m.globalCompositeOperation='source-over';m.clearRect(0,0,c.mask.width,c.mask.height);m.fillStyle='#fff';
  for(let i=0;i<Math.min(done,c.glyphs.length);i++){const g=c.glyphs[i];m.fillRect(g.x-g.size*.06,g.top,g.w+g.size*.12,g.h);}
  const g=c.glyphs[done];
  if(g&&p>0){const x0=g.x-g.size*.06,w=(g.w+g.size*.12)*p,grad=m.createLinearGradient(x0+w-g.size*.12,0,x0+w,0);
    grad.addColorStop(0,'#fff');grad.addColorStop(1,'rgba(255,255,255,0)');m.fillStyle=grad;m.fillRect(x0,g.top,w,g.h);}
  m.globalCompositeOperation='source-in';m.drawImage(c.full,0,0);
  ctx.save();ctx.clearRect(0,0,canvas.width,canvas.height);
  for(const [blur,color] of canvas.ink.glow){ctx.shadowBlur=blur;ctx.shadowColor=color;ctx.drawImage(c.mask,0,0);}
  ctx.restore();
  return c.glyphs.length;
}
/** The number of characters to write in a texture canvas. */
export const writtenLength=canvas=>canvas.ink?cache(canvas).glyphs.length:0;
/** Redraws it complete (as glowTexture drew it). */
export function drawComplete(canvas){if(canvas.ink)drawWritten(canvas,Infinity);}
