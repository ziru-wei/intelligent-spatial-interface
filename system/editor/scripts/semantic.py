"""What each pixel is, for an RGB-only recording (a study video): each frame's semantic segmentation, for Guidance laid on the ground
(scripts/floor.py) to keep to what can be walked on (a sidewalk, not the grass or the road beside it). Mask2Former (Swin-B) trained on
ADE20K (150 classes of scenes, indoor and outdoor), frame by frame on Apple's GPU, in the vision worker (scripts/sam_worker.py, op
semantic). Worked out offline over the whole video, like the depth (scripts/depth.py): per-frame data the apparatus reads frame by
frame, never asked at the moment of a request.

  spaces/<space>/scenarios/<take>/semantic/<frame:06d>.png   one per frame: each pixel's class (8-bit, an index into labels)
  spaces/<space>/scenarios/<take>/semantic/manifest.json      {labels, width, height, source, frames, done}
                                                               written as it goes; complete when done == frames

  status(d) -> {status: none | running | queued | ready | failed, done, frames, source, error?}
  start(d) -> status   queued, worked out in the background one recording at a time, resumed where it stopped
  classes(d, index) -> (H x W uint8, labels) | None"""
import json, queue, tempfile, threading
from pathlib import Path
import segment, video_frames

MODEL = 'facebook/mask2former-swin-base-ade-semantic'
WIDTH = 640   # as the depth's, so the two line up pixel for pixel
BATCH = 4
_jobs, _queue, _lock, _worker = {}, queue.Queue(), threading.Lock(), {}

def manifest(d):
    f = Path(d)/'semantic'/'manifest.json'
    try: return json.loads(f.read_text()) if f.is_file() else None
    except (OSError, ValueError): return None

def status(d):
    d = Path(d); m = manifest(d) or {}
    frames = len(json.loads((d/'session.json').read_text()).get('frames') or [])
    out = dict(done=m.get('done', 0), frames=frames, source=m.get('source'))
    with _lock: job = _jobs.get(str(d))
    if job: return dict(out, **job)
    return dict(out, status='ready' if m and m.get('done') == frames else 'none')

def classes(d, index):
    """The frame's class map and the labels it indexes, or None when not worked out."""
    m = manifest(d); f = Path(d)/'semantic'/f'{int(index):06d}.png'
    if not m or not f.is_file(): return None
    import numpy as np
    from PIL import Image
    return np.asarray(Image.open(f)), m['labels']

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
        try: _semantic(d)
        except Exception as e:
            with _lock: _jobs[str(d)] = dict(status='failed', error=str(e)[:300])
            continue
        with _lock: _jobs.pop(str(d), None)

def _semantic(d):
    frames = json.loads((d/'session.json').read_text())['frames']; folder = d/'semantic'; folder.mkdir(exist_ok=True)
    todo = [i for i in range(len(frames)) if not (folder/f'{i:06d}.png').is_file()]
    done = len(frames)-len(todo); labels = (manifest(d) or {}).get('labels'); size = None
    def save(done):
        m = dict(labels=labels, width=size[0] if size else WIDTH, height=size[1] if size else None, source=MODEL.split('/')[-1], frames=len(frames), done=done)
        (folder/'manifest.json').write_text(json.dumps(m))
    for k in range(0, len(todo), BATCH):
        part = todo[k:k+BATCH]
        with tempfile.TemporaryDirectory() as tmp:
            paths = []
            for i in part:
                data, _ = video_frames.image(d, i, WIDTH); p = Path(tmp)/f'{i}.jpg'; p.write_bytes(data); paths.append(str(p))
            with segment._lock: r = segment._ask(dict(op='semantic', frames=paths, out=[str(folder/f'{i:06d}.png') for i in part], model=MODEL, width=WIDTH))
        labels = r.get('labels') or labels
        if size is None:
            from PIL import Image
            size = Image.open(folder/f'{part[0]:06d}.png').size
        done += len(part)
        with _lock: _jobs[str(d)] = dict(status='running')
        save(done)
    if labels is None and frames: raise RuntimeError('No labels: no frame was segmented.')
    save(len(frames))
