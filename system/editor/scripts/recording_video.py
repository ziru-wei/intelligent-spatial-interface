"""RGB-only recordings: a plain video with no 3D or spatial registration (no camera poses, depth, hands or scan), beside Record3D's.

  spaces/<space>/scenarios/<take>/session.json   kind 'rgb-video': version, name, title, duration, fps, intrinsics (assumed: a video
                                                 has no calibration), video {segments: [{source, start, end, at}], store}, and
                                                 frames [{t}] at FPS for the timeline (the video itself plays at its own rate)
  spaces/<space>/scenarios/<take>/video/         its video files (git-ignored: system/.gitignore), unless a store holds them

A clip is a run of segments of source files, one after another on the clip's own clock (`at`). A source is a file in the recording's
folder, or, when the session names a `store`, a name that store resolves: a module registers one with `register` (the files then stay
where they are, never copied; the server serves only what a store resolves). The editor plays the clip (src/rgb-video.mjs, from
GET /api/video); the agent gets the frame at a time cut by ffmpeg (scripts/video_frames.py).

  python3 scripts/recording_video.py <space> <video file> [--name NAME] [--link]   a recording made from a video file"""
import argparse, json, math, re, shutil, subprocess, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import spaces

FPS = 10      # timeline frames a second
VFOV = 60     # a video has no calibration: its vertical field of view, assumed
STORES = {}   # store name -> function(source name) -> Path of the file

def register(store, resolve):
    """Lets recordings keep their video elsewhere: `video.store` names `store`, and `resolve(source)` gives the file (or raises ValueError)."""
    STORES[store] = resolve

def tool(name):
    return shutil.which(name) or (f'/opt/homebrew/bin/{name}' if Path(f'/opt/homebrew/bin/{name}').is_file() else None)

def probe(path):
    """(width, height, duration) of a video's first video stream, or None (no ffprobe, not a video)."""
    ffprobe = tool('ffprobe')
    if not ffprobe: return None
    try:
        out = subprocess.run([ffprobe, '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height:format=duration',
                              '-of', 'json', str(path)], capture_output=True, text=True, timeout=30)
        j = json.loads(out.stdout); st = j['streams'][0]
        return int(st['width']), int(st['height']), float(j.get('format', {}).get('duration') or 0)
    except (OSError, ValueError, KeyError, IndexError, subprocess.SubprocessError): return None

def session(name, segments, width, height, duration=None, **extra):
    """An RGB-only recording's session.json. segments: [{source, start, end}] played one after another."""
    segs, at = [], 0.0
    for x in segments:
        segs.append(dict(source=x['source'], start=float(x['start']), end=float(x['end']), at=round(at, 6))); at += float(x['end'])-float(x['start'])
    duration = round(float(duration or at), 6); f = height/2/math.tan(math.radians(VFOV/2))
    video = dict(segments=segs, **({'store': extra.pop('store')} if extra.get('store') else {}))
    return dict(version=1, kind='rgb-video', name=name, title=name, **extra, duration=duration, fps=FPS,
                intrinsics=dict(width=width, height=height, fx=round(f, 3), fy=round(f, 3), cx=width/2, cy=height/2, assumed=True),
                video=video, frames=[dict(t=round(i/FPS, 3)) for i in range(int(duration*FPS)+1)])

def source_path(d, sm, name):
    """The file a source of the recording in folder d (session sm) is played from: its store's, else a file in d."""
    if not isinstance(name, str) or name not in {s['source'] for s in (sm.get('video') or {}).get('segments') or []}:
        raise ValueError('Unknown video source.')
    store = (sm.get('video') or {}).get('store')
    if store:
        if store not in STORES: raise ValueError(f'No video store {store!r} is set up.')
        path = STORES[store](name)
    else:
        d = Path(d).resolve(); path = (d/name).resolve()
        if d not in path.parents: raise ValueError('Invalid video path.')
    if not Path(path).is_file(): raise ValueError('Video not found: '+name)
    return Path(path)

def at(d, sm, t):
    """(file, time in that file) of the recording in folder d at its time t."""
    segs = (sm.get('video') or {}).get('segments') or []
    if not segs: raise ValueError('The recording has no video.')
    seg = next((x for x in reversed(segs) if x['at'] <= t+1e-6), segs[0])
    return source_path(d, sm, seg['source']), min(seg['end'], seg['start']+max(0.0, t-seg['at']))

def add(space, video, name=None, link=False):
    """A recording of `space` made from one video file: copied (or linked) into its video/ folder."""
    video = Path(video).expanduser().resolve()
    info = probe(video)
    if not info: raise ValueError('Not a video ffprobe can read: '+str(video))
    w, h, duration = info
    if duration <= 0: raise ValueError('The video has no duration.')
    name = name or video.stem; take = re.sub(r'[^a-z0-9]+', '-', name.lower()).strip('-') or 'video'
    d = spaces.space_dir(space)/'scenarios'/take
    if (d/'session.json').exists(): raise ValueError(f'A recording {take!r} already exists in {space}.')
    (d/'video').mkdir(parents=True); target = d/'video'/video.name
    if link: target.symlink_to(video)
    else: shutil.copy2(video, target)
    sm = session(name, [dict(source=f'video/{video.name}', start=0, end=duration)], w, h, duration)
    (d/'session.json').write_text(json.dumps(sm, indent=1, ensure_ascii=False))
    return d

if __name__ == '__main__':
    ap = argparse.ArgumentParser(description='Make an RGB-only recording from a video file.')
    ap.add_argument('space'); ap.add_argument('video'); ap.add_argument('--name'); ap.add_argument('--link', action='store_true', help='link the file instead of copying it')
    a = ap.parse_args()
    try: print('Recording:', add(a.space, a.video, a.name, a.link))
    except ValueError as e: sys.exit(str(e))
