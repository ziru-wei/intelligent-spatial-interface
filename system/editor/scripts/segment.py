"""Outlines of things on a recording's frames (Layer 3, Grounding: context/genspatialui_technical_specification.md §5), from a box the
composer gave on a frame it was shown: SAM 2.1 (scripts/sam_worker.py) in its own environment (.venv-sam), started on the first
request and kept running. Asked only for the targets of an answer (on demand), and kept: one file per frame and box in the recording's
agent/sam/ (local data, with the recording), so an answer drawn again never segments again.

  outlines(d, [(frame, bbox_2d_norm), ...]) -> [{contour: [[[x, y], ...]], score, area} | None, ...]   (None: no outline)
  track(d, frame, bbox_2d_norm, n, run=False) -> {status: ready, frames: [{contour, box, score} | None, ...]} | {status: running}
                                      | {status: failed} | {status: none}: the thing followed over the n frames from `frame` on (frame
                                      first). Worked out only when an answer is made (run: the bridge, right after posting it; SAM's
                                      video model goes forward only, so it is what a tracker running live would have found), in the
                                      background, one track at a time, then kept with the answer's other output. A replay only reads
                                      it (none: no track was made then, and none is made now)
  available() -> whether the environment is there"""
import contextlib, hashlib, json, os, queue, subprocess, tempfile, threading
from pathlib import Path
import video_frames

ROOT = Path(__file__).resolve().parents[1]
PYTHON = ROOT/'.venv-sam'/'bin'/'python'
WIDTH = 1280   # the frame segmented: wide enough for a fine outline, small enough to be quick
TRACK_WIDTH = 640   # the frames a track follows: many, so smaller
_tracks = {}   # running or failed tracks by file
_worker = {'p': None, 'n': 0}
class _Turns:
    """One request at a time to the worker, and an answer's outlines first: while one waits, a track or a depth batch waiting does not
    take the worker (each holds it for one request: a track, a batch of frames), so an answer never waits behind a queue of them."""
    def __init__(self): self.c, self.busy, self.urgent = threading.Condition(), False, 0
    def _take(self, urgent):
        with self.c:
            self.urgent += urgent
            try:
                while self.busy or (not urgent and self.urgent): self.c.wait()
            finally: self.urgent -= urgent
            self.busy = True
    def _give(self):
        with self.c: self.busy = False; self.c.notify_all()
    def __enter__(self): self._take(0)
    def __exit__(self, *_): self._give()
    @contextlib.contextmanager
    def first(self):
        self._take(1)
        try: yield
        finally: self._give()
_lock = _Turns()
_jobs = threading.Lock()
_queue, _tracker = queue.Queue(), {'t': None}   # tracks waiting, one worked out at a time

def available(): return PYTHON.is_file()

def warm():
    """Start the worker now (the server calls it when it starts), so an answer's first outline does not wait for the model to load:
    a real system keeps it loaded, and an answer's time is part of what is played back (src/app.mjs livePlan)."""
    if not available(): return
    try:
        with _lock: _start()
    except OSError: pass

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
        with _lock.first():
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

def track(d, frame, box, n, run=False):
    f = Path(d)/'agent'/'sam'/f'track-{_key(frame, box)}-{n}.json'
    if f.is_file(): return dict(status='ready', frames=json.loads(f.read_text()))
    with _jobs:
        job = _tracks.get(str(f))
        if job or not run: return dict(job or dict(status='none'))
        if not available(): return dict(status='failed', error='No SAM environment (.venv-sam).')
        _tracks[str(f)] = dict(status='running')
        if not _tracker['t']: _tracker['t'] = threading.Thread(target=_tracks_worker, daemon=True); _tracker['t'].start()
    _queue.put((f, Path(d), frame, box, n))
    return dict(status='running')

PIECE = 16   # frames a track asks the worker for at once: it gives the worker back between pieces, so an answer's outline waits little

def track_in_pieces(paths, box, ask=lambda req: _ask(req)):
    """A track over many frames, a piece at a time: each piece starts on the last frame of the one before, from the box found there
    (the thing gone from view at a piece's end: the track ends there)."""
    out, start, seed = [None]*len(paths), 0, box
    while start < len(paths)-1 or (start == 0 and paths):
        end = min(len(paths), start+PIECE)
        with _lock: got = ask(dict(op='track', frames=paths[start:end], box=seed))['track']
        for k, e in enumerate(got):
            if out[start+k] is None: out[start+k] = e
        if end >= len(paths) or not got or got[-1] is None: break
        seed, start = got[-1]['box'], end-1
    return out

def _tracks_worker():
    while True:
        f, d, frame, box, n = _queue.get()
        if f.is_file() or (_tracks.get(str(f)) or {}).get('status') != 'running': continue   # done already (queued twice)
        try:
            with tempfile.TemporaryDirectory() as tmp:
                frames = json.loads((d/'session.json').read_text())['frames']; paths = []
                for i in range(frame, min(len(frames), frame+n)):
                    data, _ = video_frames.image(d, i, TRACK_WIDTH); p = Path(tmp)/f'{i}.jpg'; p.write_bytes(data); paths.append(str(p))
                out = track_in_pieces(paths, box)
            f.parent.mkdir(parents=True, exist_ok=True); f.write_text(json.dumps(out)); _tracks.pop(str(f), None)
        except Exception as e:   # kept as failed until the server restarts: not tried again on every draw
            _tracks[str(f)] = dict(status='failed', error=str(e)[:300])
