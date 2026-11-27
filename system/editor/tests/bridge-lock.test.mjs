import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {claim,release,sessionDir} from '../scripts/bridge-lock.mjs';

test('one bridge per session: a second gives way to a live one; a renewed bridge takes its parent\'s claim; a dead one\'s claim is taken', ()=>{
  const dir=mkdtempSync(path.join(tmpdir(),'bridge-')),live=new Set([101]),alive=p=>live.has(p);
  assert.ok(claim(dir,{pid:101,by:'server',alive}).ok);
  assert.deepEqual(claim(dir,{pid:202,alive}),{ok:false,holder:101});                         // another bridge for the same session: leaves
  assert.ok(claim(dir,{pid:303,parent:101,alive}).ok);                                           // the bridge 101 runs anew (its code changed)
  assert.equal(JSON.parse(readFileSync(path.join(dir,'agent','.bridge.pid'),'utf8')).pid,303);
  release(dir,101);assert.ok(existsSync(path.join(dir,'agent','.bridge.pid')));                  // the parent leaving does not free the child's claim
  live.clear();assert.ok(claim(dir,{pid:404,alive}).ok);                                         // its holder gone: taken
  release(dir,404);assert.ok(!existsSync(path.join(dir,'agent','.bridge.pid')));
  assert.equal(sessionDir('./spaces/a/scenarios/r/session.json','/x/editor'),'/x/editor/spaces/a/scenarios/r');
  assert.equal(sessionDir('/system/editor/spaces/a/scenarios/r/session.json','/x/editor'),'/x/editor/spaces/a/scenarios/r');
});
