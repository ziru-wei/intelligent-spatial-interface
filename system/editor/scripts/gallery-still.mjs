// A Gallery example's still for a recording whose answer is drawn over the camera as a page (an RGB recording: src/apparatus/rgb-2d/display.mjs, its
// parts are HTML, not in the canvas): its example view opened headless (?still=1), which shows the last question's answer as composed
// and marks the page ready (body[data-still=ready]); the camera view, with what is drawn over it, is shot and sent to the Gallery
// (POST /api/gallery/still). Started by the server (POST /api/gallery/shoot).
//   node scripts/gallery-still.mjs --url http://127.0.0.1:8766 --session <path> --conversation <id> --example <name>
import {chromium} from 'playwright';
import {existsSync,readdirSync} from 'node:fs';
import path from 'node:path';
const arg=k=>{const i=process.argv.indexOf('--'+k);return i>0?process.argv[i+1]:null;};
const url=arg('url')||'http://127.0.0.1:8766',session=arg('session'),conversation=arg('conversation'),example=arg('example');
if(!session||!conversation||!example){console.error('gallery-still: --session, --conversation and --example are needed');process.exit(2);}
function chromePath(){
  if(process.env.CHROME)return process.env.CHROME;
  const base=path.join(process.env.HOME||'','Library/Caches/ms-playwright');
  for(const d of existsSync(base)?readdirSync(base).filter(d=>d.startsWith('chromium-')).sort().reverse():[]){
    const p=path.join(base,d,'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing');
    if(existsSync(p))return p;}
}
const launch=()=>chromium.launch({executablePath:chromePath()}).catch(()=>chromium.launch({channel:'chrome'}));
const browser=await launch();
try{
  const page=await browser.newPage({viewport:{width:1600,height:900}});
  await page.goto(`${url}/system/editor/?${new URLSearchParams({session,conversation,example,still:'1'})}`);
  await page.waitForSelector('body[data-still=ready]',{timeout:120000});
  const shot=await page.locator('#stage').screenshot({type:'jpeg',quality:85});
  const r=await fetch(new URL('/api/gallery/still',url),{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({session,conversation,example,image:'data:image/jpeg;base64,'+shot.toString('base64')})});
  if(!r.ok)throw Error((await r.json().catch(()=>({}))).error||r.statusText);
  console.log(`gallery-still: ${example}`);
}catch(e){console.error('gallery-still:',e.message);process.exitCode=1;}
finally{await browser.close();}
