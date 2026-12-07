"""The study's videos and requests, kept in step with the study interface folder (scripts/study_media.py): pilot and main (formal)
cohorts alike, as videos and participants are added or replaced.

  spaces/study/                                  local only (system/.gitignore): participants' data never goes to git
    space.json                                   an RGB-only space: no scan, no twin
    scenarios/<clip>/session.json                one per clip of the manifest: an RGB-only recording (scripts/recording_video.py)
                                                 whose segments are the study's source files, in the video store 'study' (played
                                                 from where they are, never copied)
    scenarios/<clip>/agent/<id>.json              one conversation per participant and clip ("Pilot01 · Home 01 - Wardrobe", tagged
                                                 `study`), each request a question at its time in the clip (status 'asked': the
                                                 interaction input, not answered here), with what the study recorded about it
                                                 (`study`: participant, the study agent's answer, the participant's design); a request the study labelled invalid does not come in
    scenarios/<clip>/agent/study/<request>/       the design's sketch (sketch.png) and the participant's voice answers (audio/*.webm)

A request removed from the study (or a participant's session) takes its question with it, unless the question has versions made
here (a replay answered by the agent): then it stays, marked `study.removed`. A question asked here in a study conversation is never
touched. Runs when the server starts and every 30 s while it runs (only when a study file changed), and by `npm run sync-study`."""
import base64, json, re, shutil, sys, threading, time
from datetime import datetime
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import agent_store as store, depth, recording_video, spaces, study_media, versions

SPACE = spaces.SPACES/'study'
FPS = recording_video.FPS
COHORTS = ('pilot', 'main')

def slug(name): return re.sub(r'[^a-z0-9]+', '-', Path(name).stem.lower()).strip('-')
def epoch(iso):
    try: return datetime.fromisoformat(str(iso).replace('Z', '+00:00')).timestamp()
    except ValueError: return time.time()

def _write_json(p, data):
    """Written only when it changed (the editor and git see no churn)."""
    text = json.dumps(data, indent=1, ensure_ascii=False)
    if not p.is_file() or p.read_text() != text: p.parent.mkdir(parents=True, exist_ok=True); p.write_text(text); return True
    return False

_sizes = {}
def _clip_session(s, clip):
    """A clip's session.json (scripts/recording_video.py): its segments one after another, kept in the study's store (not copied),
    its size from its first source file."""
    segs = [dict(source=x['source_file'], start=x['start'], end=x['end']) for x in clip.get('segments', [])]
    first = segs[0]['source'] if segs else None
    if first not in _sizes:
        try: _sizes[first] = recording_video.probe(study_media.source_path(first, s))
        except ValueError: _sizes[first] = None
    w, h = (_sizes.get(first) or (int(clip.get('width') or 1280), int(clip.get('height') or 720)))[:2]
    name = Path(clip['name']).stem
    return recording_video.session(name, segs, w, h, clip.get('duration'), source='study', store=study_media.STORE)

def _participants(s):
    for cohort in COHORTS:
        base = s['interface']/'outcome'/cohort
        labels = json.loads((base/'labels.json').read_text()) if (base/'labels.json').is_file() else {}
        for f in sorted((base/'sessions').glob('*.json')) if (base/'sessions').is_dir() else []:
            try: p = json.loads(f.read_text())
            except (OSError, ValueError): continue
            if not isinstance(p, dict) or not p.get('id') or not p.get('userId'): continue
            yield dict(cohort=cohort, session_id=p['id'], user=str(p['userId']), started=epoch(p.get('startedAt')),
                       requests=[r for r in p.get('requests', []) if isinstance(r, dict) and r.get('id')], designs=p.get('designs') or {}, labels=labels)

def _data_url(value):
    m = re.match(r'^data:([\w/+.-]+)(?:;[^,]*)?;base64,(.*)$', str(value or ''), re.S)
    return (m.group(1), base64.b64decode(m.group(2))) if m else (None, None)

def _put(path, data):
    if not path.is_file() or path.stat().st_size != len(data) or path.read_bytes() != data: path.parent.mkdir(parents=True, exist_ok=True); path.write_bytes(data)

def _design(d, rid, design):
    """The participant's design of a request: its words, its sketch and voice answers as files beside the conversations."""
    if not isinstance(design, dict): return None
    folder = d/'agent'/'study'/rid; rel = lambda p: p.relative_to(d).as_posix()
    out = dict(description=str(design.get('description') or ''), answers={str(k): str(v) for k, v in (design.get('answers') or {}).items()},
               sketch_mode=design.get('sketchMode'))
    mime, data = _data_url(design.get('sketchPreview'))
    if data: _put(folder/'sketch.png', data); out['sketch'] = rel(folder/'sketch.png')
    audio = design.get('responseAudio') or {}
    def clips(items, name):
        files = []
        for i, a in enumerate(items or []):
            mime, data = _data_url(a.get('data') if isinstance(a, dict) else None)
            if not data: continue
            ext = 'webm' if 'webm' in (mime or '') else 'mp4' if 'mp4' in (mime or '') else 'audio'
            p = folder/'audio'/f'{name}-{i+1}.{ext}'; _put(p, data); files.append(dict(file=rel(p), duration=a.get('duration'), at=a.get('createdAt')))
        return files
    voice = dict(description=clips(audio.get('description'), 'description'),
                 answers={k: clips(v, f'answer-{n+1}') for n, (k, v) in enumerate((audio.get('answers') or {}).items())})
    if voice['description'] or any(voice['answers'].values()): out['audio'] = voice
    return out

def _new_conversation(d, p, title, n):
    base = datetime.fromtimestamp(p['started']).strftime('%Y%m%d-%H%M%S'); cid = f'{base}-{n}'; k = n
    while (store.folder(d)/f'{cid}.json').exists(): k += 1000; cid = f'{base}-{k}'
    c = dict(id=cid, name=f"{p['user']} · {title}", named=True, created=p['started'], questions=[], responses=[],
             study=dict(cohort=p['cohort'], participant=p['user'], session_id=p['session_id']))
    store._write(d, c); return c

def sync(force=False):
    """Bring spaces/study/ in step with the study folder. Returns a summary, or None when no study is configured."""
    s = study_media.settings()
    if not s or not (s['interface']/'config'/'curation_manifest_720p.json').is_file(): return None
    clips = study_media.manifest(s).get('clips', [])
    SPACE.mkdir(parents=True, exist_ok=True)
    _write_json(SPACE/'space.json', dict(version=1, name='study', kind='rgb'))
    by_name, summary = {}, dict(clips=0, participants=0, added=0, updated=0, removed=0, kept_removed=0, no_clip=0, invalid=0)
    for n, clip in enumerate(clips):
        d = SPACE/'scenarios'/slug(clip['name'])
        _write_json(d/'session.json', depth.attach(d, _clip_session(s, clip))); (d/'agent').mkdir(exist_ok=True)   # its estimated depth kept
        by_name[Path(clip['name']).stem] = (d, n, Path(clip['name']).stem); summary['clips'] += 1
    people = list(_participants(s))
    with store.lock:
        seen = set()   # (folder, conversation id) kept
        for p in people:
            summary['participants'] += 1; per = {}
            for r in p['requests']:
                # a request the study labelled invalid does not come in (one already here goes, as a request removed does)
                if (p['labels'].get(r['id']) or {}).get('invalid'): summary['invalid'] += 1; continue
                clip = by_name.get(Path(str(r.get('videoPath') or '')).stem) or by_name.get(str(r.get('scenario') or ''))
                if not clip or r.get('time') is None: summary['no_clip'] += 1; continue
                per.setdefault(clip, []).append(r)
            for (d, n, title), reqs in per.items():
                store._prepare(d)
                c = next((x for x in store._all(d) if (x.get('study') or {}).get('session_id') == p['session_id']), None) or _new_conversation(d, p, title, 1000+n)
                seen.add((str(d), c['id'])); c = store.read(d, c['id'])
                frames = int(json.loads((d/'session.json').read_text())['duration']*FPS)
                mine = {(q.get('study') or {}).get('request_id'): q for q in c['questions'] if q.get('study') and not q.get('replay_of')}
                changed = False
                for r in sorted(reqs, key=lambda r: (epoch(r.get('createdAt')), r['id'])):
                    t = max(0.0, float(r['time'])); created = epoch(r.get('createdAt') or r.get('sentAt'))
                    study = dict(cohort=p['cohort'], participant=p['user'], session_id=p['session_id'], request_id=r['id'],
                                 scenario=title, environment=r.get('environment'),
                                 answer=r.get('answer'), latency_ms=r.get('latencyMs'), design=_design(d, r['id'], p['designs'].get(r['id'])))
                    fields = dict(text=str(r.get('request') or '')[:500], t=round(t, 3), frame=min(frames, round(t*FPS)), study=study)
                    q = mine.get(r['id'])
                    if q is None:
                        c['questions'].append(dict(id=store._next_qid(d), label=store._label(d, created), created=created, asked=created, status='asked', **fields))
                        store._write(d, c); summary['added'] += 1; changed = False; continue
                    if any(q.get(k) != v for k, v in fields.items()): q.update(fields); changed = True; summary['updated'] += 1
                gone = [q for rid, q in mine.items() if rid not in {r['id'] for r in reqs}]
                for q in gone: changed |= _retire(d, c, q, summary)
                if changed: store._write(d, c)
        # conversations of participants (or their requests) no longer in the study, and clips no longer listed
        for agent in sorted(SPACE.glob('scenarios/*/agent')):
            d = agent.parent
            for c in store._all(d):
                if not c.get('study') or (str(d), c['id']) in seen: continue
                changed = False
                for q in [q for q in c['questions'] if q.get('study') and not q.get('replay_of')]: changed |= _retire(d, c, q, summary)
                if not c['questions']: (store.folder(d)/f"{c['id']}.json").unlink(); continue
                if changed: store._write(d, c)
        store.lock.notify_all()
    return summary

def _retire(d, c, q, summary):
    """A study question whose request is gone: deleted with its files, unless versions were made of it here (then marked removed)."""
    if q['study'].get('removed'): return False
    group = versions.groups(c['questions']).get(q['id'], [q])
    if len(group) > 1: q['study'] = dict(q['study'], removed=True); summary['kept_removed'] += 1; return True
    c['questions'] = [x for x in c['questions'] if x['id'] != q['id']]
    hw = store.folder(d)/'.question-high-water'; hw.write_text(str(max(int(hw.read_text()) if hw.is_file() else 0, int(q['id']))))
    shutil.rmtree(store.folder(d)/'study'/str(q['study'].get('request_id') or '_'), ignore_errors=True)
    summary['removed'] += 1; return True

def signature():
    """What a change of the study shows in: its config and every cohort's sessions and labels (names, sizes, times)."""
    s = study_media.settings()
    if not s: return None
    files = [s['interface']/'config'/'curation_manifest_720p.json', s['interface']/'config'/'media-sources.json', study_media.CONFIG]
    for cohort in COHORTS:
        base = s['interface']/'outcome'/cohort; files += [base/'labels.json', *sorted((base/'sessions').glob('*.json'))] if base.is_dir() else []
    out = []
    for f in files:
        try: st = f.stat(); out.append((str(f), st.st_size, st.st_mtime_ns))
        except OSError: out.append((str(f), None, None))
    return tuple(out)

def watch(interval=30, log=print):
    """While the server runs: sync now, then whenever the study changed."""
    def loop():
        last = None
        while True:
            try:
                sig = signature()
                if sig is not None and sig != last:
                    out = sync(); last = sig
                    if out: log('study: ' + ', '.join(f'{k} {v}' for k, v in out.items() if v))
            except Exception as e: log(f'study: sync failed: {e}')   # a half-synced Drive file, a bad session: tried again next time
            time.sleep(interval)
    threading.Thread(target=loop, daemon=True, name='study-sync').start()

if __name__ == '__main__':
    out = sync(force=True)
    print('No study configured: set study.interface in agent-config.local.json.' if out is None else 'study: ' + json.dumps(out))
