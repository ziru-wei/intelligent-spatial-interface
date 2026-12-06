"""Depth for an RGB-only recording (a study video): each frame's metric depth estimated from its image, for the recordings that have
no sensor depth. The most used, practical way today, and the one that runs here with no code beyond transformers: Depth Anything V2's
metric models (an indoor and an outdoor one, Large), frame by frame on Apple's GPU, in the vision worker (scripts/sam_worker.py, op
depth). Video models that keep depth steady across frames (Video Depth Anything, DepthCrafter) need their own code; not used here.

  spaces/<space>/scenarios/<take>/depth/<frame:06d>.png   one per frame, png-rg-uint16-mm (as scripts/import_record3d.py writes LiDAR)
  spaces/<space>/scenarios/<take>/depth/manifest.json      {encoding, kind, width, height, source, estimated: true, frames, done}
                                                           written as it goes; complete when done == frames

The recording's session.json carries the depth once complete (scripts/study_sync.py adds it, so a sync keeps it).

  status(d) -> {status: none | running | ready | failed, done, frames, source, error?}
  start(d) -> status   queued, worked out in the background one recording at a time, resumed where it stopped"""
import json, queue, tempfile, threading
from pathlib import Path
import segment, video_frames

WIDTH = 640   # the depth map's width (the frame's aspect)
BATCH = 6
MODELS = dict(indoor='depth-anything/Depth-Anything-V2-Metric-Indoor-Large-hf', outdoor='depth-anything/Depth-Anything-V2-Metric-Outdoor-Large-hf')
ENCODING = dict(encoding='png-rg-uint16-mm', kind='axial-meters')
_jobs, _queue, _lock = {}, queue.Queue(), threading.Lock()
_worker = {}

def setting(d):
    """Indoor or outdoor, from the recording's name (the study's clips are named for where they were filmed)."""
    return 'outdoor' if Path(d).name.startswith('outdoor') else 'indoor'

def manifest(d):
    f = Path(d)/'depth'/'manifest.json'
    try: return json.loads(f.read_text()) if f.is_file() else None
    except (OSError, ValueError): return None

def complete(d):
    m = manifest(d); return m if m and m.get('frames') and m.get('done') == m['frames'] else None

def status(d):
    d = Path(d); m = manifest(d) or {}
    frames = len(json.loads((d/'session.json').read_text()).get('frames') or [])
    out = dict(done=m.get('done', 0), frames=frames, source=m.get('source'))
    with _lock: job = _jobs.get(str(d))
    if job: return dict(out, **job)
    if m and m.get('done') == frames: return dict(out, status='ready')
    sensor = json.loads((d/'session.json').read_text()).get('depth')
    if sensor: return dict(out, status='ready', done=frames, source=sensor.get('source'))
    return dict(out, status='none')

def attach(d, sm):
    """The session sm with the recording's estimated depth, once complete: as a sensor's (manifest `depth`, each frame's `depth`)."""
    m = complete(d)
    if not m or m['frames'] != len(sm.get('frames') or []): return sm
    sm = dict(sm, depth={k: m[k] for k in ('encoding', 'kind', 'width', 'height', 'source', 'estimated')})
    sm['frames'] = [dict(f, depth=f'depth/{i:06d}.png') for i, f in enumerate(sm['frames'])]
    return sm

def start(d):
    d = Path(d)
    if status(d)['status'] in ('ready', 'running', 'queued'): return status(d)
    if not segment.available(): return dict(status(d), status='failed', error='No vision environment (.venv-sam): see system/README.md.')
    with _lock: _jobs[str(d)] = dict(status='queued')
    _queue.put(d)
    if not _worker.get('t'): _worker['t'] = threading.Thread(target=_run, daemon=True); _worker['t'].start()
    return status(d)

def _run():
    while True:
        d = _queue.get()
        try: _depth(d)
        except Exception as e:
            with _lock: _jobs[str(d)] = dict(status='failed', error=str(e)[:300])
            continue
        with _lock: _jobs.pop(str(d), None)

def _depth(d):
    frames = json.loads((d/'session.json').read_text())['frames']; folder = d/'depth'; folder.mkdir(exist_ok=True)
    name = MODELS[setting(d)]; size = None; done = 0
    def save(done):
        m = dict(ENCODING, width=size[0] if size else WIDTH, height=size[1] if size else None, source=name.split('/')[-1].removesuffix('-hf'), estimated=True, frames=len(frames), done=done)
        (folder/'manifest.json').write_text(json.dumps(m))
    todo = [i for i in range(len(frames)) if not (folder/f'{i:06d}.png').is_file()]
    done = len(frames)-len(todo)
    for k in range(0, len(todo), BATCH):
        part = todo[k:k+BATCH]
        with tempfile.TemporaryDirectory() as tmp:
            paths = []
            for i in part:
                data, _ = video_frames.image(d, i, WIDTH); p = Path(tmp)/f'{i}.jpg'; p.write_bytes(data); paths.append(str(p))
            with segment._lock: segment._ask(dict(op='depth', frames=paths, out=[str(folder/f'{i:06d}.png') for i in part], model=name, width=WIDTH))
        if size is None:
            from PIL import Image
            size = Image.open(folder/f'{part[0]:06d}.png').size
        done += len(part)
        with _lock: _jobs[str(d)] = dict(status='running')
        save(done)
    if size is None and frames:
        from PIL import Image
        size = Image.open(folder/'000000.png').size
    save(len(frames))
    f = d/'session.json'; f.write_text(json.dumps(attach(d, json.loads(f.read_text())), indent=1, ensure_ascii=False))
