"""Outlines of things on a recording's frames (Layer 3, Grounding: context/genspatialui_technical_specification.md §5), from a box the
composer gave on a frame it was shown: SAM 2.1 (scripts/sam_worker.py) in its own environment (.venv-sam), started on the first
request and kept running. Asked only for the targets of an answer (on demand), and kept: one file per frame and box in the recording's
agent/sam/ (local data, with the recording), so an answer drawn again never segments again.

  outlines(d, [(frame, bbox_2d_norm), ...]) -> [{contour: [[[x, y], ...]], score, area} | None, ...]   (None: no outline)
  track(d, frame, bbox_2d_norm, n) -> {status: ready, frames: [{contour, box, score} | None, ...]} | {status: running} | {status: failed}
                                      the thing followed over the n frames from `frame` on (frame first), worked out in the background
                                      the first time it is asked for (on demand), then kept
  available() -> whether the environment is there"""
import hashlib, json, os, subprocess, tempfile, threading
from pathlib import Path
import video_frames

ROOT = Path(__file__).resolve().parents[1]
PYTHON = ROOT/'.venv-sam'/'bin'/'python'
WIDTH = 1280   # the frame segmented: wide enough for a fine outline, small enough to be quick
TRACK_WIDTH = 640   # the frames a track follows: many, so smaller
_tracks = {}   # running or failed tracks by file
_worker = {'p': None, 'n': 0}
_lock = threading.Lock()   # one request at a time to the worker
_jobs = threading.Lock()

def available(): return PYTHON.is_file()

def _start():
    p = _worker['p']
    if p and p.poll() is None: return p
    log = open(ROOT/'sam-worker.log', 'ab')
    p = subprocess.Popen([str(PYTHON), str(ROOT/'scripts'/'sam_worker.py')], cwd=ROOT, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                         stderr=log, text=True, bufsize=1, start_new_session=True, env=dict(os.environ, PYTORCH_ENABLE_MPS_FALLBACK='1', HF_HUB_DISABLE_XET='1'))   # the Hub's xet downloads stalled here: plain HTTP
    ready = json.loads(p.stdout.readline() or '{}')   # the model loads (once): its first line says it is ready
    if not ready.get('ready'): p.kill(); raise OSError('The SAM worker did not start (see sam-worker.log).')
    _worker['p'] = p; return p

def _ask(req):
    p = _start(); _worker['n'] += 1; req = dict(req, id=_worker['n'])
    p.stdin.write(json.dumps(req)+'\n'); p.stdin.flush()
    out = json.loads(p.stdout.readline() or '{}')
    if out.get('error') or out.get('id') != req['id']: raise OSError(out.get('error') or 'The SAM worker stopped.')
    return out

def _key(frame, box): return f"{frame}-{hashlib.sha1(json.dumps([round(v, 4) for v in box]).encode()).hexdigest()[:12]}"

def outlines(d, refs):
    """refs: [(frame index, [x0, y0, x1, y1] in 0-1)]. Segments the boxes not yet kept, one call per frame."""
    if not available(): raise OSError('No SAM environment (.venv-sam): see system/README.md.')
    folder = Path(d)/'agent'/'sam'; out = [None]*len(refs); todo = {}
    for i, (frame, box) in enumerate(refs):
        f = folder/f'{_key(frame, box)}.json'
        if f.is_file(): out[i] = json.loads(f.read_text())
        else: todo.setdefault(frame, []).append(i)
    if todo:
        with _lock:
            for frame, idx in todo.items():
                data, _ = video_frames.image(d, frame, WIDTH)
                with tempfile.NamedTemporaryFile(suffix='.jpg') as img:
                    img.write(data); img.flush()
                    masks = _ask(dict(op='segment', image=img.name, boxes=[refs[i][1] for i in idx]))['masks']
                folder.mkdir(parents=True, exist_ok=True)
                for i, m in zip(idx, masks):
                    m = m if m.get('contour') else None
                    (folder/f'{_key(*refs[i])}.json').write_text(json.dumps(m)); out[i] = m
    return out

def track(d, frame, box, n):
    if not available(): return dict(status='failed', error='No SAM environment (.venv-sam).')
    f = Path(d)/'agent'/'sam'/f'track-{_key(frame, box)}-{n}.json'
    if f.is_file(): return dict(status='ready', frames=json.loads(f.read_text()))
    with _jobs:
        job = _tracks.get(str(f))
        if job: return dict(job)
        _tracks[str(f)] = dict(status='running')
    def run():
        try:
            with tempfile.TemporaryDirectory() as tmp:
                frames = json.loads((Path(d)/'session.json').read_text())['frames']; paths = []
                for i in range(frame, min(len(frames), frame+n)):
                    data, _ = video_frames.image(d, i, TRACK_WIDTH); p = Path(tmp)/f'{i}.jpg'; p.write_bytes(data); paths.append(str(p))
                with _lock: out = _ask(dict(op='track', frames=paths, box=box))['track']
            f.parent.mkdir(parents=True, exist_ok=True); f.write_text(json.dumps(out)); _tracks.pop(str(f), None)
        except Exception as e:   # kept as failed until the server restarts: not tried again on every draw
            _tracks[str(f)] = dict(status='failed', error=str(e)[:300])
    threading.Thread(target=run, daemon=True).start()
    return dict(status='running')
