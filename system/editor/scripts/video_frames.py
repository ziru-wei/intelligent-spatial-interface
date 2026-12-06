"""A recording's camera frame as an image, for the agent: a Record3D recording's own JPEG, or (an RGB-only video,
scripts/recording_video.py) the frame at its time cut from its source video by ffmpeg. No dependencies beyond ffmpeg for RGB videos."""
import json, subprocess
from pathlib import Path
import recording_video

def image(d, frame):
    """(bytes, mime type) of frame `frame` of the recording in folder d."""
    d = Path(d); sm = json.loads((d/'session.json').read_text()); frames = sm.get('frames') or []
    if not frames: raise ValueError('The recording has no frames.')
    frame = min(max(0, int(frame or 0)), len(frames)-1)
    if sm.get('kind') == 'rgb-video': return _video_frame(d, sm, frames[frame]['t'])
    rel = frames[frame].get('image')
    p = (d/str(rel or '')).resolve()
    if not rel or d.resolve() not in p.parents or not p.is_file(): raise ValueError('That frame has no image.')
    return p.read_bytes(), 'image/jpeg'

def _video_frame(d, sm, t):
    """The frame at recording time t of an RGB-only video: its segment's source file at the segment's own time."""
    ffmpeg = recording_video.tool('ffmpeg')
    if not ffmpeg: raise ValueError('Cutting a frame from a video needs ffmpeg.')
    file, at = recording_video.at(d, sm, t)
    out = subprocess.run([ffmpeg, '-v', 'error', '-ss', f'{at:.3f}', '-i', str(file), '-frames:v', '1', '-vf', 'scale=960:-2', '-q:v', '3',
                          '-f', 'image2', '-c:v', 'mjpeg', 'pipe:1'], capture_output=True, timeout=30)
    if out.returncode or not out.stdout: raise ValueError('ffmpeg could not cut that frame.')
    return out.stdout, 'image/jpeg'
