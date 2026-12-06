"""The study's videos (scripts/study_sync.py): where the study interface keeps its clips' source files, and the store their
RGB-only recordings play from. The study interface folder is named in agent-config.local.json (`study.interface`, never in code or git); its
config/curation_manifest_720p.json lists the clips, each a run of segments of the raw camera files, and config/media-sources.json the
sources it replaced with processed copies (in its stimuli/video-30fps/). The raw files are in the research folder's
everyday_egocentric_data/720p_dji_camera_recording/ (`study.videos` overrides). The same rules as the study interface's own server, so a
clip plays here as it played to the participants: the video store 'study' of RGB-only recordings (scripts/recording_video.py)."""
import json, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import recording_video

ROOT = Path(__file__).resolve().parents[1]   # the editor
CONFIG = ROOT/'agent-config.local.json'
STORE = 'study'

def settings(config=None):
    """{interface, videos} as Paths, or None when no study is configured (agent-config.local.json `study.interface`)."""
    if config is None:
        try: config = json.loads(CONFIG.read_text()) if CONFIG.is_file() else {}
        except (OSError, ValueError): return None
    study = config.get('study') if isinstance(config, dict) else None
    if not isinstance(study, dict) or not isinstance(study.get('interface'), str) or not study['interface'].strip(): return None
    interface = Path(study['interface']).expanduser()
    research = next((p for p in interface.parents if p.name == 'RESEARCH'), interface.parent.parent.parent)
    videos = Path(study['videos']).expanduser() if isinstance(study.get('videos'), str) and study['videos'].strip() else research/'everyday_egocentric_data'/'720p_dji_camera_recording'
    return dict(interface=interface, videos=videos)

def manifest(s):
    return json.loads((s['interface']/'config'/'curation_manifest_720p.json').read_text())

def overrides(s):
    f = s['interface']/'config'/'media-sources.json'
    return json.loads(f.read_text()).get('sources', {}) if f.is_file() else {}

def sources(s):
    """Every source file a clip of the manifest uses (the only files served)."""
    return {seg['source_file'] for c in manifest(s).get('clips', []) for seg in c.get('segments', [])}

def source_path(name, s=None):
    """The file a source of the manifest is played from: its processed copy when the study replaced it, else the raw file."""
    s = s or settings()
    if not s: raise ValueError('No study is configured (agent-config.local.json study.interface).')
    if not isinstance(name, str) or Path(name).name != name or name not in sources(s): raise ValueError('Unknown study video.')
    o = overrides(s).get(name)
    if o:
        base = (s['interface']/'stimuli'/'video-30fps').resolve(); path = (s['interface']/o['path']).resolve()
        if base not in path.parents: raise ValueError('Invalid processed video path.')
    else:
        base = s['videos'].resolve(); path = (s['videos']/name).resolve()
        if base not in path.parents: raise ValueError('Invalid video path.')
    if not path.is_file(): raise ValueError('Study video not found: '+name)
    return path

recording_video.register(STORE, source_path)   # recordings whose video.store is the study's play from here
