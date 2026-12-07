#!/usr/bin/env python3
"""The system's server (genspatialui-system): the project's site plus local processing of spaces and their scenarios (see scripts/spaces.py).

GET  /api/spaces                 spaces with their scan and scenarios, raw recordings in private/<scene>/recordings/, whether the mesh environment exists
POST /api/spaces {name}          create an empty space
POST /api/scenarios {space,take} add a recording as a scenario: import, its own mesh, alignment to the scan (mesh and alignment run
                                 in .venv-mesh; open3d needs numpy < 2)
GET  /api/components?space=       the component library (components/<id>/, spaces/<space>/components/<id>/)
POST /api/composition {session|space,scope,revision,components}  placed components of a recording, or of the scene (scope 'scene')
POST /api/objects {space,name,kind,size?,src?}  a new opportunistic object in the scene's library (box, or .glb data URL)
POST /api/objects/update {space,id,name?,shape?,pose?,info?}  rename, reshape (all recordings), or keep its pose for placing it elsewhere
POST /api/objects/replace {space,id,src,size,pivot}  a box object becomes a .glb model in its place (every recording follows)
POST /api/objects/duplicate {space,id,name?,origin?,pose?}  a copy of an object (same shape) under a new name
POST /api/objects/to-box {space,id,size,center}    a model object becomes a box of its bounds in its place (every recording follows)
POST /api/layout/model {space,id,src?,size,center}  a piece of furniture shown as a .glb model fitted in its box, or (no src) as its box again
POST /api/objects/delete {space,id}  remove one that no recording places
POST /api/layout {space,objects,openings}  the scene layout as edited (scan/semantic.json; a box may carry `info`)
POST /api/layout/zone {space,zone,info}  a zone's info key (null: none)
GET  /api/info?space=            the space's info context (scripts/info_context.py): {entries: {key: {text}|{file}}, lib: [files]}
POST /api/info {space,key,value}  a key's value: {text} or {file} (in the lib); null clears it
POST /api/info/lib {space,name,src}  a file (data URL) added to the space's info lib
POST /api/scan/primary {space,scan}  choose which of the space's scans is used (all are already in the space's coordinates)
POST /api/register {space,take,target?}  align a recording again; target {surfaces, boxes}: what it shows (scripts/align_recording.py)
POST /api/align-manual {space,take,toSpace,info}   toSpace from point pairs picked in the editor
POST /api/rename {take,name}     display name of a recording (spaces/names.json)

Agent (scripts/agent-bridge.mjs answers the questions of one recording and posts its answers here).
Questions and responses live in conversations ("sessions" in the UI), see scripts/agent_store.py:
GET  /api/agent/command?session=                   pastable shell command that starts the bridge for this scene
POST /api/agent/bridge {session}                    start that bridge from the editor (a Gallery example), unless one is already polling
GET  /api/agent/conversations?session=             list (starred: holds a Gallery example); POST /api/agent/conversations {session} creates an empty one
POST /api/agent/conversations/key {session,conversation}  make it the recording's key session (it opens on it), or no longer
POST /api/agent/conversations/rename|import         {session,conversation,name} (the user's name: no longer the first question's) | {session,data}; GET …/export?session=&conversation=
POST /api/agent/questions/replay {session,conversation,of,new,how}  an answered question made again from `of`'s input (Rerun, a replay,
                                                   a Gallery re-ask) joins its replay history (scripts/versions.py); …/pin {id}: a version pinned as
                                                   the best (again: unpinned); …/view {id|root}: the version looked at in the history, shown
                                                   meanwhile; …/delete {id, whole?}: a version, or (whole) the question with its history
GET  /api/gallery                                    the Gallery's examples (scripts/gallery.py), written to media/gallery as well
POST /api/gallery/still {session,conversation,example,image}  a still of an example's answer; POST /api/gallery/replace {name,keep}: an example asked
                                                   again (conversation keep) takes the old one's place in its conversation
POST /api/gallery/add {session,conversation,ids}      a new example: answered questions (one, or several in a row), tagged where they are;
                                                   {whole: true}: the session itself (again: no longer)
POST /api/gallery/shoot {session,conversation,example}  an RGB recording's still, shot headless (scripts/gallery-still.mjs)
POST /api/asr/relay                                 speech to text: starts scripts/asr-relay.mjs (Doubao) if needed; {url}
POST /api/agent/drafts {session,conversation,id?,frame,t,text,pause?,selection?}   a question typed or said: a revision (…/drafts/ask {id,text}: asked;
                                                   …/drafts/cancel {id}: dropped); POST /api/agent/questions/audio?session=&id=&started= (body: WAV) a spoken question's recording
POST /api/agent/questions {session,conversation,frame,t,text,live?,selection?}   ask at a frame (live = asked during playback); POST /api/agent/questions/delete
GET  /api/agent/status?session=&conversation=       bridge connected + the conversation's questions and responses
GET  /api/agent/questions/next?session=            bridge long-poll (≤25 s); POST /api/agent/questions/trace {session,id,step}, …/done {session,id,message,duration}
GET  /api/agent/context?session=&question_id=        a question's request {id, t, query, pointer, context} and the session's event log
POST /api/agent/commands {session,conversation,frame,command}  a direct-manipulation command {op, ui_id, action, t}, kept in the event log
                                                   (…/commands/delete {id}: taken out)
GET  /api/agent/frame?session=&question_id=[&t=][&width=]  the camera frame at the question, or at an earlier moment t (JPEG)
GET  /api/agent/info?session=&question_id=&key=       one info key's value (scripts/info_context.py payload)
POST /api/agent/segment {session,question_id,refs}  outlines of an answer's targets ({frame_t, bbox_2d_norm}: SAM, scripts/segment.py)
GET  /api/agent/track?session=&frame_t=&box=&seconds=  a target followed on from its frame, as made with its answer (read only:
                                                   a replay never makes one); POST /api/agent/track {session,question_id,frame_t,box,seconds}:
                                                   made now, for an answer just posted (the bridge; SAM's video model, queued, kept)
GET  /api/agent/floor?session=&t=                 the ground plane at the frame of t, in the camera's frame ({n, d, …} or null:
                                                   none found or no depth): scripts/floor.py, for Guidance drawn on the ground
GET  /api/study/tests              the study videos the MVP is tested on (study-tests.json), each with its conversation and its depth
POST /api/study/depth {clips?}     estimate depth for those test videos (all without it, by default): scripts/depth.py, in the background;
                                   and segment their frames (scripts/semantic.py), for Guidance laid on what is walked on
GET  /api/video?session=&file=                     a source file of an RGB-only recording's video, with range requests
                                                   (scripts/recording_video.py: in the recording's folder or its video store)
POST /api/agent/responses {session,question_id,title,body}   an answer (plain text)
Static files: the repository as it is laid out, its root the main page (index.html: Demo, Gallery, About), the editor
under /system/editor/ (framed by the main page; opened on its own it goes to the main page), the Gallery's examples under
/media/gallery/; nothing else (no dot folders, private/, logs or agent-config.local.json). Started from a terminal, it opens the main
page in the browser (--no-open: not).
Binds to 127.0.0.1 only (with --lan, also the local network, for the agent API only, with a token: the Vision Pro app, visionos/);
GET  /api/vision/space?space=&revision=  /colors  /color?file=  /settings?headset=1  /room   POST /api/vision/settings {space, settings}
     POST /api/vision/room {space, worldFromSpace, points} (the headset)   /alignment {space, worldFromSpace} (the editor's Tune)
                                                   the Vision Pro app's live data (scripts/vision.py; settings page: /system/editor/vision.html)
POST /api/agent/questions in a live session (session.json live: true) carries {pose: {position, quaternion}} instead of a recorded frame;
recordings must exist in private/<scene>/recordings/; a session is a scenario's spaces/<space>/scenarios/<take>/session.json.
"""
import hmac, ipaddress, json, math, mimetypes, os, posixpath, re, secrets, shlex, shutil, signal, subprocess, sys, threading, time
from urllib.parse import urlsplit, parse_qs, unquote
from functools import partial
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]   # the editor (system/editor)
SITE = ROOT.parents[1]                       # the repository, served as the site: the main page at its root
sys.path.insert(0, str(ROOT/'scripts'))
import agent_store as store, versions, gallery, spaces, composition, hand_cache, info_context, layout, vision, location, twin_entities, recording_video, video_frames, study_media, study_sync, segment, depth, semantic, floor
busy = threading.Lock()

def session_dir(session):
    """Resolve a session's URL path to its folder, refusing anything else: relative to the editor (./spaces/<space>/scenarios/<take>/session.json,
    as in ?session= and the bridge's --session) or absolute on the site (/system/editor/spaces/…, a URL's pathname)."""
    p = urlsplit(str(session or '')).path
    path = (SITE/p.lstrip('/') if p.startswith('/') else ROOT/p).resolve()
    if path.name != 'session.json' or not path.is_file() or path.parent.parent.name != 'scenarios' or path.parent.parent.parent.parent != spaces.SPACES.resolve():
        raise ValueError('Unknown session: '+str(session))
    return path.parent

def answer_settings(config=None):
    if config is None:
        path=ROOT/'agent-config.local.json'
        try:config=json.loads(path.read_text()) if path.is_file() else {}
        except (OSError, ValueError):raise ValueError('Cannot read local agent config; check its JSON.')
    if not isinstance(config,dict):raise ValueError('Local agent config must be a JSON object.')
    provider=config.get('answerProvider') or 'gemini'
    if provider not in ('gemini','luna'):raise ValueError('Answer provider must be gemini or luna.')
    prefix='gemini-' if provider=='gemini' else 'gpt-'
    matches=isinstance(config.get('answerModel'),str) and config['answerModel'].startswith(prefix)
    model=(config.get('answerModel') if matches else None) or ('gemini-3.5-flash-lite' if provider=='gemini' else 'gpt-6-luna')
    effort=(config.get('answerEffort') if matches else None) or ('minimal' if provider=='gemini' else 'low')
    allowed=('minimal','low','medium','high') if provider=='gemini' else ('low','medium','high','xhigh','max','ultra')
    if not re.fullmatch(r'[a-z0-9.-]+',model) or effort not in allowed:raise ValueError('Invalid answer model or effort.')
    return dict(provider=provider,model=model,effort=effort)

def agent_command(session, host):
    d = session_dir(session); key = './'+d.relative_to(ROOT).as_posix()+'/session.json'
    settings=answer_settings()
    return ' '.join(map(shlex.quote, [shutil.which('node') or 'node', str(ROOT/'scripts'/'agent-bridge.mjs'), '--url', f'http://{host}', '--session', key, '--config', str(ROOT/'agent-config.local.json'), '--provider', settings['provider'], '--model', settings['model'], '--effort', settings['effort']]))

# Bridges the editor started (POST /api/agent/bridge): one per scene, so a Gallery example (or the Demo) can be asked again without a
# terminal. Not started when a bridge is already polling that scene (one started by hand, or by demos/gallery.mjs).
bridges = {}
# One bridge per session (scripts/bridge-lock.mjs): the bridge answering a session holds `agent/.bridge.pid` ({pid, by}).
def bridge_holder(d):
    """The live bridge holding session folder d: {pid, by}, or None (no claim, or its process gone or not a bridge)."""
    f = Path(d)/'agent'/'.bridge.pid'
    try: held = json.loads(f.read_text()); pid = int(held['pid'])
    except (OSError, ValueError, KeyError, TypeError): return None
    try: os.kill(pid, 0)
    except PermissionError: pass
    except OSError: return None
    try: cmd = subprocess.run(['ps', '-p', str(pid), '-o', 'command='], capture_output=True, text=True, timeout=5).stdout
    except (OSError, subprocess.SubprocessError): return None
    return dict(pid=pid, by=held.get('by')) if re.search(r'genspatialui-agent|modos-agent|agent-bridge', cmd) else None
def stop_stale_bridges(root=None):
    """On start: the bridges a server before this one started and left running are stopped (a bridge started by hand is left)."""
    stopped = []
    for f in Path(root or ROOT/'spaces').glob('*/scenarios/*/agent/.bridge.pid'):
        held = bridge_holder(f.parent.parent)
        if held and held['by'] == 'server':
            try: os.kill(held['pid'], signal.SIGTERM); stopped.append(held['pid'])
            except OSError: pass
        if not held or held['by'] == 'server': f.unlink(missing_ok=True)
    return stopped
def start_bridge(session, host):
    d = session_dir(session); key = str(d)
    if key in bridges and bridges[key].poll() is None: return dict(started=False, running=True)
    if bridge_holder(d) or time.time()-store.bridge_seen.get(key, 0) < 30: return dict(started=False, running=True)
    log = open(d/'agent'/'bridge.log', 'ab') if (d/'agent').is_dir() else subprocess.DEVNULL
    bridges[key] = subprocess.Popen(shlex.split(agent_command(session, host)), cwd=ROOT, stdout=log, stderr=log, start_new_session=True,
                                    env={**os.environ, 'GSUI_BRIDGE_BY': 'server'})
    return dict(started=True, running=True)
def stop_bridges():
    for p in [*bridges.values(), *asr.values()]:
        if p.poll() is None: p.terminate()

# Speech to text for the ask box (scripts/asr-relay.mjs, design doc 12.8): one relay to Doubao's streaming recognition, on 127.0.0.1,
# started when the editor first needs it; its keys are read by the relay from agent-config.local.json (doubaoAsr), never sent here.
asr = {}
ASR_PORT = 8767   # the server's port + 1 (set on start)
def start_asr():
    cfg = ROOT/'agent-config.local.json'
    try: keys = json.loads(cfg.read_text()).get('doubaoAsr') if cfg.is_file() else None
    except (OSError, ValueError): keys = None
    if not isinstance(keys, dict) or not (keys.get('apiKey') or (keys.get('appKey') and keys.get('accessKey'))):
        raise ValueError('Speech to text needs doubaoAsr keys in agent-config.local.json (apiKey, or appKey and accessKey, and resourceId).')
    url = f'http://127.0.0.1:{ASR_PORT}'
    if 'relay' in asr and asr['relay'].poll() is None: return dict(url=url, started=False)
    log = open(ROOT/'asr-relay.log', 'ab')
    asr['relay'] = subprocess.Popen([shutil.which('node') or 'node', str(ROOT/'scripts'/'asr-relay.mjs'), '--port', str(ASR_PORT), '--config', str(cfg)], cwd=ROOT, stdout=log, stderr=log, start_new_session=True)
    time.sleep(.4)   # listening before the editor's first request
    return dict(url=url, started=True)

def agent_context(session, question_id):
    """A question's request and the session's event log, what the composer's inputs are made from (the apparatus's observations aside):
    request {id: the question's own (its root, the same for every answer made again for it), t, query, pointer: what the user
    selected, if anything, context: what the apparatus knows around it (a study request: the scene's name)}; log: the event log
    (scripts/agent_store.py event_log), from which the core folds memory (src/genui/memory.mjs recall, only what comes before the
    request). Nothing else of the apparatus (pose, location, depth, the recording) is given."""
    d = session_dir(session)
    with store.lock:
        c, q = store._find_question(d, question_id)
        if q is None: raise ValueError('Unknown question.')
        ref = q.get('replay_for') or versions.root_id(q)
        context = {}
        # a study request: the scene the participant was shown (only its name; never their design or the study agent's answer)
        st = next((x.get('study') for x in c['questions'] if x['id'] == ref and isinstance(x.get('study'), dict)), None)
        if st and st.get('scenario'): context['scene'] = st['scenario']+(f" ({st['environment']})" if st.get('environment') else '')
        request = dict(id=ref, t=float(q.get('t', 0)), query=q['text'], pointer=q.get('selection'), context=context)
        return dict(request=request, log=store.event_log(c))

def next_question(session):
    d = session_dir(session); deadline = time.time()+25
    with store.lock:
        while True:
            store.bridge_seen[str(d)] = time.time()
            q = store.take_next(d)
            if q: return q
            if time.time() >= deadline: return {}
            store.lock.wait(max(.01, deadline-time.time()))

def live_pose(value):
    """A head pose sent by a headset asking live: {position: [x, y, z], quaternion: [x, y, z, w]} in scene coordinates, with its forward."""
    num = lambda v, n: isinstance(v, list) and len(v) == n and all(isinstance(x, (int, float)) and math.isfinite(x) for x in v)
    if not isinstance(value, dict) or not num(value.get('position'), 3) or not num(value.get('quaternion'), 4): raise ValueError('Bad live pose.')
    x, y, z, w = value['quaternion']
    return dict(position=[float(v) for v in value['position']], quaternion=[float(v) for v in value['quaternion']],
                forward=[-(2*(x*z+y*w)), -(2*(y*z-x*w)), -(1-2*(x*x+y*y))])

def ask(body, drafting=False):
    d = session_dir(body.get('session')); text = str(body.get('text') or '').strip()
    if not text: raise ValueError('Empty question.')
    sm = json.loads((d/'session.json').read_text()); frames = len(sm['frames']); frame = int(body.get('frame', 0))
    if not 0 <= frame < frames: raise ValueError('Frame out of range.')
    # A live session (a headset, visionos/): no recording; the question carries the user's pose.
    pose = live_pose(body.get('pose')) if sm.get('live') else None
    space = d.parent.parent; m = json.loads((space/'space.json').read_text()); sem_path = space/(m.get('semantic') or 'scan/semantic.json')
    sem = layout.migrate_information(json.loads(sem_path.read_text())) if sem_path.is_file() else {}
    selection = info_context.selection(space, sem, body.get('selection'), body.get('selection_mode', 'jev'), session=d) if body.get('selection') else None
    # A recording asked about in the editor: where the recorded camera stands and looks (a headset sends its own); an RGB-only video
    # has no camera pose, so nothing is known of where.
    where = None if sm.get('kind') == 'rgb-video' else location.check(d, body.get('location')) if body.get('location') is not None or sm.get('live') else location.from_camera(d, sm, frame)
    with store.lock:
        if drafting: return store.draft(d, body.get('conversation'), body.get('id'), frame, float(body.get('t', 0)), text, bool(body.get('pause')), selection, pose, where, body.get('utterances'))
        return store.ask(d, body.get('conversation'), frame, float(body.get('t', 0)), text, body.get('live'), selection, pose, where,
                         body.get('replay_for'), body.get('how'))

def agent_get(path, session, q):
    if path == '/api/agent/questions/next': return next_question(session)
    d = session_dir(session); cid = q.get('conversation', [''])[0]
    with store.lock:
        store._prepare(d)
        if path == '/api/agent/conversations': return store.listing(d)
        if path == '/api/agent/conversations/export': return store.read(d, cid)
        if path == '/api/agent/status': return store.status(d, cid)
    if path == '/api/agent/context': return agent_context(session, q.get('question_id', [''])[0])
    if path == '/api/agent/info':
        # One info key's value for the bridge (scripts/info_context.py payload): text, or a file's text or bytes.
        with store.lock:
            if not store._find_question(d, q.get('question_id', [''])[0])[1]: raise ValueError('Unknown question.')
        return info_context.payload(d, q.get('key', [''])[0])
    raise KeyError(path)

def study_tests():
    """The test videos (study-tests.json): each clip with its title, session, the participant's conversation and its depth's state."""
    tests = json.loads((ROOT/'study-tests.json').read_text()).get('tests', []) if (ROOT/'study-tests.json').is_file() else []
    out = []
    for t in tests:
        d = study_sync.SPACE/'scenarios'/str(t.get('clip'))
        if not (d/'session.json').is_file(): out.append(dict(t, missing=True)); continue
        conv = None
        for f in sorted((d/'agent').glob('*.json')):
            try: c = json.loads(f.read_text())
            except (OSError, ValueError): continue
            if (c.get('study') or {}).get('participant') == t.get('participant'): conv = c.get('id') or f.stem; break
        out.append(dict(t, title=json.loads((d/'session.json').read_text()).get('title'), session=f'./spaces/study/scenarios/{d.name}/session.json',
                        conversation=conv, depth=depth.status(d), semantic=semantic.status(d)))
    return dict(tests=out)

def segment_refs(d, body):
    """Outlines of an answer's targets (scripts/segment.py): refs [{frame_t, bbox_2d_norm}] on frames at or before the question's."""
    with store.lock:
        _, q = store._find_question(d, body.get('question_id'))
        if q is None: raise ValueError('Unknown question.')
    frames = json.loads((d/'session.json').read_text())['frames']; refs = []
    for r in body.get('refs') or []:
        t, box = float(r['frame_t']), [float(v) for v in r['bbox_2d_norm']]
        if not math.isfinite(t) or t > float(q['t'])+1e-3: raise ValueError('Only a frame at or before the question.')
        if len(box) != 4 or not all(0 <= v <= 1 for v in box): raise ValueError('A box is [x0, y0, x1, y1] in 0-1.')
        refs.append((max([i for i, f in enumerate(frames) if f['t'] <= t+1e-6] or [0]), box))
    return dict(outlines=segment.outlines(d, refs))

def track_of(d, frame_t, box, seconds, question_id=None):
    """A target's track: read (a replay), or made (question_id: for an answer just posted, its frame at or before the question's)."""
    frames = json.loads((d/'session.json').read_text())['frames']
    t, box, secs = float(frame_t), [float(v) for v in (box.split(',') if isinstance(box, str) else box)], min(20., float(seconds))
    if len(box) != 4 or not all(0 <= v <= 1 for v in box) or not math.isfinite(t) or not secs > 0: raise ValueError('Bad target.')
    if question_id is not None:
        with store.lock: _, q = store._find_question(d, question_id)
        if q is None: raise ValueError('Unknown question.')
        if t > float(q['t'])+1e-3: raise ValueError('Only a frame at or before the question.')
    frame = max([i for i, f in enumerate(frames) if f['t'] <= t+1e-6] or [0])
    fps = (len(frames)-1)/max(1e-6, frames[-1]['t']-frames[0]['t']) if len(frames) > 1 else 10
    out = segment.track(d, frame, box, max(1, round(secs*fps)+1), run=question_id is not None)
    return dict(out, t0=frames[frame]['t'], times=[f['t'] for f in frames[frame:frame+len(out.get('frames') or [])]])

def agent_post(path, body):
    if path == '/api/agent/questions': return ask(body)
    if path == '/api/agent/drafts': return ask(body, drafting=True)
    d = session_dir(body.get('session')); cid = body.get('conversation')
    if path == '/api/agent/segment': return segment_refs(d, body)
    if path == '/api/agent/track': return track_of(d, body.get('frame_t'), body.get('box') or [], body.get('seconds', 8), body.get('question_id'))
    with store.lock:
        store._prepare(d)
        if path == '/api/agent/state': store.editor_state[str(d)] = {k: body.get(k) for k in ('conversation', 'frame', 't', 'position', 'quaternion', 'forward')}; return dict(ok=True)
        if path == '/api/agent/conversations':
            return store.create(d, gallery_example=gallery.clean_tag(body['gallery_example']) if body.get('gallery_example') else None)
        if path == '/api/agent/conversations/delete': out = store.delete_conversation(d, cid); gallery.rebuild(); return out
        if path == '/api/agent/conversations/rename': return store.rename(d, cid, body.get('name'))
        if path == '/api/agent/conversations/key': return store.set_key(d, cid)
        if path == '/api/agent/conversations/import': return store.import_conversation(d, body.get('data'))
        if path == '/api/agent/commands': return store.add_command(d, cid, body.get('frame', 0), body.get('command') or {})
        if path == '/api/agent/commands/delete': return store.delete_event(d, cid, body.get('id'))
        if path == '/api/agent/questions/delete': out = store.delete_question(d, cid, body.get('id'), whole=bool(body.get('whole'))); gallery.rebuild(); return out
        if path == '/api/agent/questions/replay': out = store.replay_question(d, cid, body.get('of'), body.get('new'), body.get('how') or 'replay-audio'); gallery.rebuild(); return out
        if path == '/api/agent/questions/pin': out = store.pin(d, cid, body.get('id')); gallery.rebuild(); return out
        if path == '/api/agent/questions/view': return store.view(d, cid, body.get('id'), body.get('root'))
        if path == '/api/agent/questions/trace': store.bridge_seen[str(d)] = time.time(); return store.add_trace(d, body.get('id'), body.get('step'))
        if path == '/api/agent/questions/done': store.bridge_seen[str(d)] = time.time(); return store.finish(d, body.get('id'), body.get('message'), body.get('duration'))
        if path == '/api/agent/responses': return store.add_response(d, body)
        # A question typed or said (store.draft): Enter asks it as typed; ⊘ drops it
        if path == '/api/agent/drafts/ask': return store.finalize(d, cid, body.get('id'), body.get('text'), body.get('live'))
        if path == '/api/agent/drafts/cancel': return store.delete_question(d, cid, body.get('id'))
    raise KeyError(path)

class Server(ThreadingHTTPServer):
    # Playback fetches an image and a depth map per frame while bridges long-poll; the default listen backlog of 5 overflows and
    # the browser sees reset connections (a failed module load leaves the editor blank).
    request_queue_size = 256
    daemon_threads = True

def served(path):
    """Whether a static path is part of the site: the main page, the editor (system/editor/), the Gallery's examples (media/gallery/) and
    the system figure (media/about/)."""
    parts = [x for x in posixpath.normpath('/'+unquote(path)).split('/') if x]   # as the file server reads it (%2e%2e is ..)
    if not parts: return True
    if any(x.startswith('.') for x in parts) or parts[-1] == 'agent-config.local.json' or parts[-1].endswith('.log'): return False
    if parts == ['index.html']: return True
    if parts[:2] in (['media', 'gallery'], ['media', 'about']): return True
    return parts[:2] == ['system', 'editor'] and (len(parts) < 3 or parts[2] != 'private')

class Handler(SimpleHTTPRequestHandler):
    server_version = 'genspatialui-system'   # its name (the speech relay beside it is genspatialui-speech, the agent bridge genspatialui-agent)
    sys_version = ''
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, '.cjs': 'text/javascript', '.wasm': 'application/wasm'}
    # Keep-alive: one connection carries many requests instead of a new one per frame.
    protocol_version = 'HTTP/1.1'
    def send_head(self):
        # Only the site's pages and what they load (the main page, the editor, the Gallery's examples); never dot folders (.git,
        # .git-private, .venv), private/ (raw exports), logs or the bridge's credentials.
        if not served(urlsplit(self.path).path):
            self.send_error(404, 'Not found')
            return None
        return super().send_head()
    def end_headers(self):
        # Editor modules change while developing; never serve stale copies.
        self.send_header('Cache-Control', 'no-store'); super().end_headers()
    def log_message(self, fmt, *args):
        # Polls (the editor, the agent bridge, the headset's live sync) would drown everything else.
        polled = ('/api/agent/state', '/api/agent/status', '/api/agent/questions/next') + (('/api/vision/settings', '/api/vision/space') if self.command == 'GET' else ('/api/vision/room',))
        if not any(p in self.path for p in polled): super().log_message(fmt, *args)
    def send_media(self, path, mime):
        """A file with HTTP range requests (a video element seeks by them), streamed in pieces."""
        size = path.stat().st_size; start, end = 0, size-1
        m = re.fullmatch(r'bytes=(\d*)-(\d*)', (self.headers.get('Range') or '').strip())
        if m and (m.group(1) or m.group(2)):
            if m.group(1): start = int(m.group(1)); end = min(size-1, int(m.group(2))) if m.group(2) else size-1
            else: start = max(0, size-int(m.group(2)))
            if start > end or start >= size:
                self.send_response(416); self.send_header('Content-Range', f'bytes */{size}'); self.send_header('Content-Length', '0'); self.end_headers(); return
            self.send_response(206); self.send_header('Content-Range', f'bytes {start}-{end}/{size}')
        else: self.send_response(200)
        self.send_header('Content-Type', mime); self.send_header('Accept-Ranges', 'bytes'); self.send_header('Content-Length', str(end-start+1)); self.end_headers()
        try:
            with path.open('rb') as f:
                f.seek(start); left = end-start+1
                while left > 0:
                    chunk = f.read(min(1 << 20, left))
                    if not chunk: break
                    self.wfile.write(chunk); left -= len(chunk)
        except (BrokenPipeError, ConnectionResetError): self.close_connection = True   # the video element moved on to another range
    def reply(self, status, body):
        data = json.dumps(body).encode(); self.send_response(status)
        self.send_header('Content-Type', 'application/json'); self.send_header('Content-Length', str(len(data))); self.end_headers(); self.wfile.write(data)
    def lan_refused(self):
        """With --lan, a client on another machine (the headset) may only use the agent API, and only with the token
        (header X-Spatial-Token: agent-config.local.json visionToken); this machine's own clients are unrestricted."""
        if ipaddress.ip_address(self.client_address[0].removeprefix('::ffff:')).is_loopback: return False
        token = self.headers.get('X-Spatial-Token') or ''
        if LAN_TOKEN and urlsplit(self.path).path.startswith(('/api/agent/', '/api/vision/')) and hmac.compare_digest(token, LAN_TOKEN): return False
        if self.command == 'POST': self.rfile.read(int(self.headers.get('Content-Length', 0)))
        self.reply(403, dict(error='Forbidden')); return True
    def do_GET(self):
        if self.lan_refused(): return
        url = urlsplit(self.path); q = parse_qs(url.query); session = q.get('session', [''])[0]
        if url.path == '/api/hands':
            try:
                d = session_dir(session)
                return self.reply(200, hand_cache.read(d, int(q['frame'][0]), q.get('token', [''])[0]) if 'frame' in q else hand_cache.describe(d))
            except (ValueError, OSError, KeyError) as e: return self.reply(400, dict(error=str(e)))
        if url.path == '/api/components':
            space = q.get('space', [''])[0]
            try: return self.reply(200, dict(components=composition.library(spaces.space_dir(space) if space else None)))
            except ValueError as e: return self.reply(400, dict(error=str(e)))
        if url.path.startswith('/api/vision/'):
            # The Vision Pro app's live data (scripts/vision.py).
            name = q.get('space', ['atlas'])[0]
            try:
                if url.path == '/api/vision/space': return self.reply(200, vision.space(name, q.get('revision', [None])[0]))
                if url.path == '/api/vision/colors': return self.reply(200, vision.colors(name))
                if url.path == '/api/vision/settings': return self.reply(200, vision.settings(name, headset=q.get('headset', [''])[0] == '1'))
                if url.path == '/api/vision/room': return self.reply(200, vision.room(name))
                if url.path == '/api/vision/color':
                    data = vision.color_file(name, q.get('file', [''])[0]); self.send_response(200)
                    self.send_header('Content-Type', 'image/png'); self.send_header('Content-Length', str(len(data))); self.end_headers(); self.wfile.write(data); return
                return self.reply(404, dict(error='Not found'))
            except (ValueError, OSError, subprocess.SubprocessError) as e: return self.reply(400, dict(error=str(e)))
        if url.path == '/api/info':
            try: return self.reply(200, info_context.read(spaces.space_dir(q.get('space', [''])[0])))
            except (ValueError, OSError) as e: return self.reply(400, dict(error=str(e)))
        if url.path == '/api/study/tests':
            try: return self.reply(200, study_tests())
            except (ValueError, OSError) as e: return self.reply(400, dict(error=str(e)))
        if url.path == '/api/spaces': return self.reply(200, dict(spaces=spaces.listing(), takes=spaces.takes(), meshAvailable=spaces.MESH_PYTHON.is_file()))
        if url.path == '/api/agent/command':
            try: return self.reply(200, dict(command=agent_command(session, self.headers.get('Host', '127.0.0.1:8766')), config_path=str(ROOT/'agent-config.local.json'), gemini_setup_command=' '.join(map(shlex.quote,[shutil.which('node') or 'node',str(ROOT/'scripts/gemini-setup.mjs')])), restart_command=' '.join(map(shlex.quote, ['npm', '--prefix', str(ROOT), 'start']))))
            except ValueError as e: return self.reply(400, dict(error=str(e)))
        if url.path == '/api/video':
            # a source file of an RGB-only recording's video (scripts/recording_video.py), only one its segments name
            try:
                d = session_dir(session); path = recording_video.source_path(d, json.loads((d/'session.json').read_text()), q.get('file', [''])[0])
                return self.send_media(path, mimetypes.guess_type(path.name)[0] or 'video/mp4')
            except (ValueError, OSError) as e: return self.reply(404, dict(error=str(e)))
        if url.path == '/api/twin/entities':
            # The digital twin's one entity view (scripts/twin_entities.py) for the editor's Space tab (Entities): every entity with its
            # kind, traits, parent and device.
            try:
                sp = spaces.space_dir(q.get('space', [''])[0]); d = session_dir(session) if session else None
                return self.reply(200, dict(entities=[dict(e, knowledge=[]) for e in twin_entities.entities(sp, d).values()],
                                            kinds=list(twin_entities.KINDS), traits=list(twin_entities.TRAITS)))
            except (ValueError, OSError) as e: return self.reply(400, dict(error=str(e)))
        if url.path == '/api/gallery':
            try:
                with store.lock: return self.reply(200, dict(examples=gallery.rebuild()))
            except (ValueError, OSError) as e: return self.reply(400, dict(error=str(e)))
        if url.path == '/api/agent/frame':
            # the camera frame at a question's moment (scripts/video_frames.py), for the agent
            try:
                d = session_dir(session)
                with store.lock: _, asked = store._find_question(d, q.get('question_id', [''])[0])
                if not asked: raise ValueError('Unknown question.')
                # t: an earlier moment (the composer's keyframes, a Replica's frame), never after the question's own (causal, §2.2)
                frame = asked['frame']
                if q.get('t'):
                    want = float(q['t'][0])
                    if not math.isfinite(want) or want > float(asked['t'])+1e-3: raise ValueError('Only a frame at or before the question.')
                    frames = json.loads((d/'session.json').read_text())['frames']
                    frame = max([i for i, f in enumerate(frames) if f['t'] <= want+1e-6] or [0])
                width = int(q.get('width', ['0'])[0] or 0)
                data, mime = video_frames.image(d, frame, width)
                self.send_response(200); self.send_header('Content-Type', mime); self.send_header('Content-Length', str(len(data))); self.end_headers(); self.wfile.write(data); return
            except (ValueError, OSError, subprocess.SubprocessError) as e: return self.reply(400, dict(error=str(e)))
        if url.path == '/api/agent/track':
            # a target followed over the frames after the one its box was given on, as it was made with its answer: read only
            try: return self.reply(200, track_of(session_dir(session), q.get('frame_t', [''])[0], q.get('box', [''])[0], q.get('seconds', ['8'])[0]))
            except (KeyError, ValueError, OSError) as e: return self.reply(400, dict(error=str(e)))
        if url.path == '/api/agent/floor':
            # the ground under the user at a frame (the apparatus's: its depth, estimated), for Guidance drawn on it in 3D
            try:
                d = session_dir(session); frames = json.loads((d/'session.json').read_text())['frames']
                t = float(q.get('t', ['0'])[0]); i = min(range(len(frames)), key=lambda k: abs(frames[k]['t']-t))
                return self.reply(200, dict(t=frames[i]['t'], plane=floor.plane(d, i), intrinsics=json.loads((d/'session.json').read_text())['intrinsics']))
            except (KeyError, ValueError, OSError) as e: return self.reply(400, dict(error=str(e)))
        if url.path.startswith('/api/agent/'):
            try: return self.reply(200, agent_get(url.path, session, q))
            except KeyError: return self.reply(404, dict(error='Not found'))
            except (ValueError, OSError) as e: return self.reply(400, dict(error=str(e)))
        super().do_GET()
    def do_POST(self):
        if self.lan_refused(): return
        path = urlsplit(self.path).path
        if path in ('/api/vision/settings', '/api/vision/room', '/api/vision/alignment'):
            body = json.loads(self.rfile.read(int(self.headers.get('Content-Length', 0))) or b'{}')
            name = body.get('space') or 'atlas'
            try:
                if path == '/api/vision/room': return self.reply(200, vision.save_room(name, body))
                if path == '/api/vision/alignment': return self.reply(200, vision.set_alignment(name, body))
                return self.reply(200, vision.save_settings(name, body.get('settings')))
            except (ValueError, OSError) as e: return self.reply(400, dict(error=str(e)))
        if path == '/api/gallery/shoot':
            # an answer drawn over the camera as HTML (an RGB recording) is not in the canvas: the still is shot from a headless page
            body = json.loads(self.rfile.read(int(self.headers.get('Content-Length', 0))) or b'{}')
            try:
                session_dir(body.get('session')); args = [str(body.get(k) or '') for k in ('session', 'conversation', 'example')]
                if not all(args) or not gallery.NAME.match(args[2]): raise ValueError('session, conversation and example are needed')
                log = open(ROOT/'gallery-still.log', 'ab')
                subprocess.Popen([shutil.which('node') or 'node', str(ROOT/'scripts'/'gallery-still.mjs'), '--url', f'http://127.0.0.1:{self.server.server_port}',
                                  '--session', args[0], '--conversation', args[1], '--example', args[2]], cwd=ROOT, stdout=log, stderr=log, start_new_session=True)
                return self.reply(200, dict(ok=True))
            except (ValueError, OSError) as e: return self.reply(400, dict(error=str(e)))
        if path in ('/api/gallery/still', '/api/gallery/replace', '/api/gallery/add'):
            # The Gallery (scripts/gallery.py): a still of an example's answer from the editor, or a newly answered example replacing
            # the older ones of its name (demos/gallery.mjs).
            body = json.loads(self.rfile.read(int(self.headers.get('Content-Length', 0))) or b'{}')
            try:
                with store.lock:
                    if path == '/api/gallery/add': return self.reply(200, gallery.add(session_dir(body.get('session')), body.get('conversation'), body.get('ids'), whole=bool(body.get('whole'))))
                    if path == '/api/gallery/still': return self.reply(200, dict(example=gallery.save_still(session_dir(body.get('session')), body.get('conversation'), body.get('image'), body.get('example'))))
                    return self.reply(200, gallery.replace(gallery.clean_tag(dict(name=body.get('name'), category='Asked'))['name'], body.get('keep')))
            except (ValueError, OSError, KeyError) as e: return self.reply(400, dict(error=str(e)))
        if path == '/api/twin/entities':
            body = json.loads(self.rfile.read(int(self.headers.get('Content-Length', 0))) or b'{}')
            try:
                sp = spaces.space_dir(body.get('space')); d = session_dir(body['session']) if body.get('session') else None
                op = body.get('op')
                if op == 'update': return self.reply(200, dict(entity=twin_entities.update(sp, body.get('id'), body.get('patch'), d)))
                if op == 'add': return self.reply(200, dict(entity=twin_entities.add(sp, body.get('entity') or {}, d)))
                if op == 'remove': twin_entities.remove(sp, body.get('id')); return self.reply(200, dict(ok=True))
                return self.reply(400, dict(error='op is update, add or remove.'))
            except (ValueError, OSError) as e: return self.reply(400, dict(error=str(e)))
        if path == '/api/study/depth':
            body = json.loads(self.rfile.read(int(self.headers.get('Content-Length', 0))) or b'{}')
            try:
                want = set(body.get('clips') or [])
                for t in study_tests()['tests']:
                    if not t.get('missing') and (not want or t['clip'] in want):
                        depth.start(study_sync.SPACE/'scenarios'/t['clip']); semantic.start(study_sync.SPACE/'scenarios'/t['clip'])
                return self.reply(200, study_tests())
            except (ValueError, OSError) as e: return self.reply(400, dict(error=str(e)))
        if path == '/api/asr/relay':
            try: return self.reply(200, start_asr())
            except (ValueError, OSError) as e: return self.reply(400, dict(error=str(e)))
        if path == '/api/agent/bridge':
            try: return self.reply(200, start_bridge(json.loads(self.rfile.read(int(self.headers.get('Content-Length', 0))) or b'{}').get('session'), self.headers.get('Host', '127.0.0.1:8766')))
            except (ValueError, OSError) as e: return self.reply(400, dict(error=str(e)))
        if path == '/api/agent/questions/audio':
            # a spoken question's own recording (16 kHz WAV), kept in its recording's folder only (spaces/ is local): raw bytes, not JSON
            q = parse_qs(urlsplit(self.path).query); data = self.rfile.read(int(self.headers.get('Content-Length', 0)))
            v = lambda k: float(q[k][0]) if q.get(k, [''])[0] not in ('', None) else None
            try:
                with store.lock: kept = store.set_audio(session_dir(q.get('session', [''])[0]), q.get('id', [''])[0], data, float(q.get('started', ['0'])[0]), v('t'), v('t_at'), v('t_end'), v('t_end_at'), v('rate'),
                    {k[4:]: q[k][0] for k in q if k in ('asr_split', 'asr_fillers', 'asr_compute')} or None, q.get('of', [None])[0])
                return self.reply(200, kept)
            except (ValueError, OSError) as e: return self.reply(400, dict(error=str(e)))
        if path.startswith('/api/agent/'):
            try: return self.reply(200, agent_post(path, json.loads(self.rfile.read(int(self.headers.get('Content-Length', 0))) or b'{}')))
            except KeyError: return self.reply(404, dict(error='Not found'))
            except (ValueError, OSError, TypeError) as e: return self.reply(400, dict(error=str(e)))
        # With keep-alive, the body must always be read, or it would be parsed as the next request.
        body = json.loads(self.rfile.read(int(self.headers.get('Content-Length', 0))) or b'{}')
        if path == '/api/hands':
            try: return self.reply(200, hand_cache.write(session_dir(body.get('session')), body.get('frame'), body.get('token'), body.get('data') or {}))
            except (ValueError, OSError, TypeError) as e: return self.reply(400, dict(error=str(e)))
        quick = {'/api/spaces': lambda: spaces.create(body.get('name')), '/api/rename': lambda: spaces.rename(body.get('take'), body.get('name')),
            '/api/layout': lambda: spaces.save_layout(body.get('space'), body.get('objects'), body.get('openings'), body.get('revision'), body.get('information')),
            '/api/info': lambda: info_context.set_value(spaces.space_dir(body.get('space')), body.get('key'), body.get('value')),
            '/api/info/lib': lambda: info_context.add_file(spaces.space_dir(body.get('space')), body.get('name'), body.get('src')),
            # A recording's own components, or (scope 'scene') the scene's, shared by all its recordings.
            '/api/composition': lambda: composition.save(spaces.space_dir(body.get('space')), body.get('components'), body.get('revision')) if body.get('scope') == 'scene'
                else composition.save(session_dir(body.get('session')), body.get('components'), body.get('revision')),
            '/api/objects': lambda: composition.add_object(spaces.space_dir(body.get('space')), body.get('name'), body.get('kind'), body.get('size'), body.get('src'), body.get('origin'), body.get('pose')),
            '/api/objects/update': lambda: composition.update_object(spaces.space_dir(body.get('space')), body.get('id'), body.get('name'), body.get('shape'), body.get('pose'), body.get('origin'), **({'info': body['info']} if 'info' in body else {})),
            '/api/objects/replace': lambda: composition.replace_object(spaces.space_dir(body.get('space')), body.get('id'), body.get('src'), body.get('size'), body.get('pivot')),
            '/api/objects/duplicate': lambda: composition.duplicate_object(spaces.space_dir(body.get('space')), body.get('id'), body.get('name'), body.get('origin'), body.get('pose')),
            '/api/objects/to-box': lambda: composition.model_to_box(spaces.space_dir(body.get('space')), body.get('id'), body.get('size'), body.get('center')),
            '/api/layout/zone': lambda: spaces.set_zone_info(body.get('space'), body.get('zone'), body.get('info')),
            '/api/layout/model': lambda: spaces.set_furniture_model(body.get('space'), body.get('id'), body.get('src'), body.get('size'), body.get('center')),
            '/api/objects/delete': lambda: composition.remove_object(spaces.space_dir(body.get('space')), body.get('id')),
            '/api/scan/primary': lambda: spaces.set_primary(body.get('space'), body.get('scan')),
            '/api/align-manual': lambda: spaces.align_manually(body.get('space'), body.get('take'), body.get('toSpace'), body.get('info'))}.get(path)
        if quick:
            try: return self.reply(200, quick())
            except (spaces.Conflict, composition.Conflict) as e: return self.reply(409, dict(error=str(e)))
            except (ValueError, OSError) as e: return self.reply(400, dict(error=str(e)))
        action = {'/api/scan/import': lambda space, take: spaces.import_scan(space, body.get('source')), '/api/scenarios': spaces.add_scenario, '/api/register': lambda space, take: spaces.register(space, take, body.get('target'))}.get(path)
        if not action: return self.reply(404, dict(error='Not found'))
        if not busy.acquire(blocking=False): return self.reply(409, dict(error='Another job is running.'))
        try:
            self.reply(200, action(body.get('space'), body.get('take')))
        except (ValueError, OSError) as e: self.reply(400, dict(error=str(e)))
        finally: busy.release()

LAN_TOKEN = None
def lan_token():
    """The token a headset needs (--lan): agent-config.local.json visionToken, made once if missing."""
    path = ROOT/'agent-config.local.json'; config = json.loads(path.read_text()) if path.is_file() else {}
    if not isinstance(config.get('visionToken'), str) or len(config['visionToken']) < 16:
        config['visionToken'] = secrets.token_urlsafe(24); path.write_text(json.dumps(config, indent=2))
    return config['visionToken']

if __name__ == '__main__':
    # server.py [port] [--lan] [--no-open]: --lan also listens on the local network, for the Vision Pro app (visionos/), which may then use
    # the agent API only, with the token; started from a terminal, the main page opens in the browser unless --no-open. The speech
    # relay listens on the next port.
    args = [a for a in sys.argv[1:] if a not in ('--lan', '--no-open')]; lan = '--lan' in sys.argv[1:]
    port = int(args[0]) if args else 8766; ASR_PORT = port+1
    for pid in stop_stale_bridges(): print(f'genspatialui-system: stopped bridge {pid}, left running by a server before', flush=True)
    if lan: LAN_TOKEN = lan_token()
    http = Server(('0.0.0.0' if lan else '127.0.0.1', port), partial(Handler, directory=str(SITE)))
    if sys.stdout.isatty(): sys.stdout.write('\x1b]0;genspatialui-system\x07')   # its terminal's title (the agent bridge's is genspatialui-agent)
    home = f'http://127.0.0.1:{http.server_port}/'
    print(f'genspatialui-system: {home}'+(' (also on the local network: agent API only, token in agent-config.local.json visionToken)' if lan else ''), flush=True)
    if sys.stdout.isatty() and '--no-open' not in sys.argv[1:] and shutil.which('open'): subprocess.Popen(['open', home])   # the main page
    study_sync.watch(log=lambda m: print('genspatialui-system: '+m, flush=True))   # the formative study's videos and requests (scripts/study_sync.py)
    threading.Thread(target=segment.warm, daemon=True).start()   # SAM loaded before the first answer needs an outline
    import atexit; atexit.register(stop_bridges)
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))   # stopped (kill): the bridges it started stop with it
    try: http.serve_forever()
    finally: stop_bridges()
