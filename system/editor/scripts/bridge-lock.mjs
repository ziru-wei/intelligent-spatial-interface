// One bridge per session (scripts/agent-bridge.mjs): a bridge claims its session in `agent/.bridge.pid` ({pid, by}) and gives way
// when a live bridge already holds it; the server (scripts/server.py) reads the same file, starts none beside it, and on its start
// stops the bridges a server before it left running (by: 'server'), never one started by hand.
import {readFileSync,writeFileSync,unlinkSync,mkdirSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import path from 'node:path';

/** Whether pid is a running bridge (its process is named genspatialui-agent): a pid the system gave again to something else is not. */
export function isBridge(pid){
  try{process.kill(pid,0);}catch(e){if(e.code!=='EPERM')return false;}
  try{return /genspatialui-agent|modos-agent|agent-bridge/.test(execFileSync('ps',['-p',String(pid),'-o','command='],{encoding:'utf8'}));}catch{return false;}
}
const read=f=>{try{return JSON.parse(readFileSync(f,'utf8'));}catch{return null;}};

/** Claims the session's folder for this process. → {ok: true} or {ok: false, holder: pid}. parent: the bridge this one renews
 *  (agent-bridge.mjs runs a fresh bridge when its code changed): its claim passes on. */
export function claim(dir,{pid=process.pid,by='hand',parent=null,alive=isBridge}={}){
  const f=path.join(dir,'agent','.bridge.pid'),held=read(f);
  if(held?.pid&&held.pid!==pid&&held.pid!==parent&&alive(held.pid))return {ok:false,holder:held.pid};
  mkdirSync(path.dirname(f),{recursive:true});writeFileSync(f,JSON.stringify({pid,by}));return {ok:true,file:f};
}
/** Gives the claim back, if it is still this process's. */
export function release(dir,pid=process.pid){const f=path.join(dir,'agent','.bridge.pid');if(read(f)?.pid===pid)try{unlinkSync(f);}catch{}}

/** A session's folder from the bridge's --session (a path from the editor's folder, or a URL path under /system/editor/). */
export const sessionDir=(session,editorRoot)=>path.dirname(path.resolve(editorRoot,String(session).replace(/^\/system\/editor\//,'./')));
