"""Agent conversations for one scene (the UI calls them sessions): spaces/<space>/scenarios/<take>/agent/<id>.json, each holding its own questions
and responses, so a new conversation starts with an empty timeline. A conversation is named for its first question's first words and its
time ("What's the weather… · 11-24 17:12"), kept up to date, unless the user named it (`named`). Its time is when it was made, or last
when a question in it was replaced by one asked again (`updated`). A Gallery example is some of its questions, tagged in place
(`gallery` = {name, category}, scripts/gallery.py); the conversation then shows a star. A question answered again from the same input (a
Rerun, a replay, a Gallery example asked again) keeps every answer as its replay history (scripts/versions.py): the conversation then
shows the rerun icon, and the version shown is the pinned one, else the newest. Question ids are unique across a scene's conversations because
the agent only echoes the number back. A question's status: drafting (being typed or said), queued (asked, waiting for the agent),
running, answered, failed, or asked (kept as interaction input only: a question asked before or brought in, such as the interaction data carried over
from the earlier system, whose answer is not kept). All access goes through `lock`; the bridge long-polls on it."""
import json, re, threading, time
from pathlib import Path
import versions
from datetime import datetime

lock = threading.Condition()
editor_state, bridge_seen, recovered, viewing = {}, {}, set(), {}   # viewing: {(scene, conversation): {root: version looked at in the history}}
ID = re.compile(r'^\d{8}-\d{6}(-\d+)?$')
STUCK_S = 300

def folder(d): return d/'agent'
def _path(d, cid):
    p = folder(d)/f'{cid}.json'
    if not ID.match(str(cid or '')) or not p.is_file(): raise ValueError('Unknown session: '+str(cid))
    return p
def read(d, cid): return json.loads(_path(d, cid).read_text())
def when(c): return c.get('updated') or c['created']
def auto_name(c):
    """The first question's first words (about 24 letters, whole words) and the conversation's time."""
    first = next((q['text'] for q in c['questions'] if str(q.get('text') or '').strip()), '')
    words, short = [], False
    for w in first.split():
        if words and len(' '.join(words+[w])) > 24: short = True; break
        words.append(w)
    head = ' '.join(words).rstrip(',.;:?!')+('…' if short else '')
    stamp = datetime.fromtimestamp(when(c)).strftime('%m-%d %H:%M')
    return f'{head} · {stamp}' if head else stamp
def _write(d, c):
    if not c.get('named'): c['name'] = auto_name(c)
    folder(d).mkdir(exist_ok=True); (folder(d)/f"{c['id']}.json").write_text(json.dumps(c, indent=2, ensure_ascii=False))
def _all(d): return [json.loads(p.read_text()) for p in sorted(folder(d).glob('*.json'))] if folder(d).is_dir() else []

def _prepare(d):
    """Once per scene per server run: move the single-file answers of earlier versions into a conversation, and fail questions
    that were mid-answer when the server stopped."""
    if str(d) in recovered: return
    recovered.add(str(d)); legacy = d/'agent-responses.json'
    if legacy.is_file():
        items = json.loads(legacy.read_text())
        if items: create(d, responses=items)
        legacy.unlink()
    for c in _all(d):
        stale = [q for q in c['questions'] if q['status'] in ('running', 'queued')]
        for q in stale: q.update(status='failed', message='Interrupted: the editor server restarted.')
        linked = _link_orphans(d, c)
        if stale or linked: _write(d, c)
    unnamed = sorted(((q.get('created', 0), c['id'], q['id']) for c in _all(d) for q in c['questions'] if not q.get('label')), key=lambda x: x[:1])
    for created, cid, qid in unnamed:
        c = read(d, cid); q = next(x for x in c['questions'] if x['id'] == qid); q['label'] = _label(d, created or time.time()); _write(d, c)

def _link_orphans(d, c):
    """Answers without a question (earlier versions, or asked in the terminal) get one, so every answer has a timeline marker."""
    known = {q['id'] for q in c['questions']}
    orphans = [r for r in c['responses'] if r.get('question_id') not in known]
    first = _next_qid(d)
    for i, r in enumerate(orphans):
        q = dict(id=first+i, label=_label(d, r.get('created', time.time())), text=r.get('question') or r.get('title') or '(asked in the terminal)', frame=r.get('frame', 0), t=r.get('t', 0),
            status='answered', response=r['id'], created=r.get('created', time.time()))
        c['questions'].append(q); r['question_id'] = q['id']
    return bool(orphans)

def create(d, name=None, questions=(), responses=(), gallery_example=None):
    """A new conversation, named for its first question unless a name is given (then it is the user's). gallery_example = {name, category}
    (scripts/gallery.py clean_tag): a Gallery example being asked again (demos/gallery.mjs); once answered, its questions take the
    example's place in the conversation that holds it (gallery.replace)."""
    now = datetime.now(); cid = f"{now:%Y%m%d-%H%M%S}-{time.time_ns()}"; n = 1
    while (folder(d)/f'{cid}.json').exists(): cid = f"{now:%Y%m%d-%H%M%S}-{n}"; n += 1
    c = dict(id=cid, name='', created=time.time(), questions=list(questions), responses=list(responses))
    if str(name or '').strip(): c.update(name=str(name).strip()[:80], named=True)
    if gallery_example: c['gallery_example'] = gallery_example
    _write(d, c); return c

def listing(d):
    _prepare(d)
    return sorted((dict(id=c['id'], name=c['name'], created=when(c), questions=len(c['questions']), responses=len(c['responses']), starred=any(q.get('gallery') for q in c['questions']), rerun=any(q.get('replay_of') for q in c['questions']),
        key=bool(c.get('key')), **({'gallery_session': c['gallery_session']['name']} if c.get('gallery_session') else {}), **({'participant': c['study']['participant']} if (c.get('study') or {}).get('participant') else {}),
        **({'gallery_example': c['gallery_example']} if c.get('gallery_example') else {})) for c in _all(d)), key=lambda c: c['created'])

def set_key(d, cid):
    """Make a conversation the recording's key session (the one it opens on), or no longer (asked again): one at most."""
    on = not read(d, cid).get('key')
    for c in _all(d):
        if bool(c.get('key')) != (on and c['id'] == cid):
            if on and c['id'] == cid: c['key'] = True
            else: c.pop('key', None)
            _write(d, c)
    return dict(key=cid if on else None)

def rename(d, cid, name):
    c = read(d, cid); name = str(name or '').strip()[:80]
    if not name: raise ValueError('Empty name.')
    c.update(name=name, named=True); _write(d, c); return c

def import_conversation(d, data):
    """A new conversation from an exported one; question ids are renumbered for this scene and answers keep their links."""
    if not isinstance(data, dict) or not isinstance(data.get('questions', []), list) or not isinstance(data.get('responses', []), list): raise ValueError('Not an exported session.')
    first = _next_qid(d); ids = {}
    questions = []
    for i, q in enumerate(data.get('questions', [])):
        ids[q.get('id')] = first+i
        questions.append(dict(q, id=first+i, label=_label(d, q.get('created') or time.time()), status=q.get('status') if q.get('status') in ('answered', 'failed') else 'failed'))
    responses = [dict(r, id=i+1, question_id=ids.get(r.get('question_id'))) for i, r in enumerate(data.get('responses', []))]
    return create(d, data.get('name') if data.get('named') else None, questions, responses)

def _label(d, ts):
    """q-MMDD-N: a question's name for people, its number among the questions made that day (local time) in this scene. Never given
    again: the day's last number is kept apart (`.question-labels`), so a deleted question's name is not reused."""
    day = datetime.fromtimestamp(ts).strftime('%m%d'); hw = folder(d)/'.question-labels'
    kept = json.loads(hw.read_text()) if hw.is_file() else {}
    used = [int(str(q['label']).rsplit('-', 1)[1]) for c in _all(d) for q in c['questions'] if str(q.get('label', '')).startswith(f'q-{day}-')]
    n = max([kept.get(day, 0), *used])+1; kept[day] = n; hw.write_text(json.dumps(kept))
    return f'q-{day}-{n}'

def _next_qid(d):
    counter = folder(d)/'.question-high-water'
    floor = int(counter.read_text()) if counter.is_file() else 0
    return max(floor, max((q['id'] for c in _all(d) for q in c['questions']), default=0))+1

def delete_conversation(d, cid):
    p = _path(d, cid); recordings = [q.get('audio', {}).get('file') for q in read(d, cid)['questions']] if p.is_file() else []
    # Never reuse deleted question ids: a bridge may still return an old answer.
    (folder(d)/'.question-high-water').write_text(str(_next_qid(d)-1))
    p.unlink(); _drop_audio(d, recordings)
    remaining = _all(d)
    next_session = max(remaining, key=when) if remaining else create(d)
    if editor_state.get(str(d), {}).get('conversation') == cid:
        editor_state[str(d)]['conversation'] = next_session['id']
    lock.notify_all()
    return dict(ok=True, conversation=next_session['id'])
def _find_question(d, qid):
    for c in _all(d):
        for q in c['questions']:
            if str(q['id']) == str(qid): return c, q
    return None, None
def running_question(d):
    """The most recently started question being answered (several bridges may run at once)."""
    running = [(q.get('started', 0), c, q) for c in _all(d) for q in c['questions'] if q['status'] == 'running']
    if not running: return None, None
    _, c, q = max(running, key=lambda x: x[0]); return c, q

def ask(d, cid, frame, t, text, live=None, selection=None, pose=None, location=None, replay_for=None, how=None):
    """live = {read_s}: asked in the editor, which held the video on the question's frame while the agent answered and for `read_s`
    real seconds after the answer appeared; replays hold the same way, using the measured latency. replay_for: the question this one
    answers again (a batch run, scripts/study-batch.mjs): once answered it joins that question's replay history (`how`); meanwhile the
    agent sees the conversation as that question would (src/genui/memory.mjs before)."""
    c = read(d, cid)
    if replay_for is not None:
        of = next((x for x in c['questions'] if str(x['id']) == str(replay_for)), None)
        if not of: raise ValueError('Unknown question to answer again.')
        replay_for = versions.root_id(of)
    now = time.time(); q = dict(id=_next_qid(d), label=_label(d, now), text=text[:500], frame=frame, t=t, status='queued', created=now)
    if replay_for is not None: q.update(replay_for=replay_for, replay_how=str(how or 'replay-text-batch')[:40])
    if isinstance(live, dict):
        read_s = float(live.get('read_s', 5))
        if not 0 <= read_s <= 30: raise ValueError('Bad live timing.')
        q['live'] = dict(read_s=read_s)
    if selection: q['selection'] = selection   # an information box the user looked at, pointed at or touched (scripts/info_context.py selection)
    if pose: q['pose'] = pose   # asked live on a headset (a live session, no recording): the user's head pose then, in scene coordinates
    if location: q['location'] = location   # the zone the user is in and one they face (scripts/location.py)
    c['questions'].append(q); _write(d, c); lock.notify_all(); return dict(q, conversation=cid)

FILLERS = {'um', 'umm', 'uh', 'uhh', 'er', 'erm', 'hmm', 'hm', 'mm', 'ah', 'eh'}
def normalize(text):
    """A question's words compared between revisions: case, punctuation, spacing and fillers dropped, every other word kept."""
    return ' '.join(w for w in re.sub(r'[^\w]+|_', ' ', str(text).lower()).split() if w not in FILLERS)

def draft(d, cid, qid, frame, t, text, pause=False, selection=None, pose=None, location=None, utterances=None):
    """Answer while typing: the question as typed or said so far. The first revision makes a question with status
    `drafting`; each later one replaces its text, frame and what the user looks at, and is kept in `revisions` (when, the text, whether
    the user paused) so a replay can type it again. A spoken one also has its sentences as speech to text cut them (`utterances`:
    text, definite, start, end), the newest only. The revisions are the question's input; what is answered while it is typed is left to
    the agent (take_next gives it asked questions only)."""
    c = read(d, cid); now = time.time(); text = str(text or '')[:500]
    q = next((x for x in c['questions'] if str(x['id']) == str(qid)), None) if qid is not None else None
    if qid is not None and not q: raise ValueError('Unknown question.')
    if q is None:
        q = dict(id=_next_qid(d), label=_label(d, now), text=text, frame=frame, t=t, status='drafting', created=now, rev=0, revisions=[])
        c['questions'].append(q)
    elif q['status'] != 'drafting': raise ValueError('That question was already asked.')
    # the same words (a second pass that only punctuated them, a filler dropped): kept, marked `same`, unless it is the first pause
    elif normalize(text) == normalize(q['text']) and not (pause and not q['revisions'][-1].get('pause')):
        q['text'] = text; _utterances(q, utterances)
        if len(q['revisions']) < 200: q['revisions'].append(dict(rev=q['rev'], text=text, at=round(now-q['created'], 3), t=t, frame=frame, pause=bool(pause), same=True))
        _write(d, c); return dict(q, conversation=cid)
    q['rev'] += 1; q.update(text=text, frame=frame, t=t); _utterances(q, utterances)   # the question's moment is its latest revision's; typing began at revisions[0]
    for k, v in (('selection', selection), ('pose', pose), ('location', location)):
        if v: q[k] = v
        else: q.pop(k, None)
    if len(q['revisions']) < 200: q['revisions'].append(dict(rev=q['rev'], text=text, at=round(now-q['created'], 3), t=t, frame=frame, pause=bool(pause)))
    _write(d, c); lock.notify_all(); return dict(q, conversation=cid)

def _utterances(q, utterances):
    if isinstance(utterances, list) and utterances:
        q['utterances'] = [dict(text=str(u.get('text', ''))[:500], definite=bool(u.get('definite')), start=u.get('start'), end=u.get('end')) for u in utterances[:60] if isinstance(u, dict)]
    else: q.pop('utterances', None)

def finalize(d, cid, qid, text, live=None):
    """Enter on a draft: the question is asked as typed (queued for the agent)."""
    c = read(d, cid); q = next((x for x in c['questions'] if str(x['id']) == str(qid)), None)
    if not q or q['status'] != 'drafting': raise ValueError('No draft to ask.')
    q['rev'] += 1; q.update(text=str(text or q['text'])[:500], status='queued', asked=time.time())
    q['revisions'].append(dict(rev=q['rev'], text=q['text'], at=round(time.time()-q['created'], 3), t=q['t'], frame=q['frame'], final=True))
    if isinstance(live, dict): q['live'] = dict(read_s=float(live.get('read_s', 5)))
    _write(d, c); lock.notify_all(); return dict(q, conversation=cid)

def take_next(d):
    """Oldest asked (queued) question in any of the scene's conversations, marked running; None if there is none.
    A question still running well past the bridge's 4-minute turn limit was interrupted (bridge stopped mid-answer). Several bridges
    may serve one scene, so a question another bridge is answering right now is left alone."""
    for c in _all(d):
        stuck = [q for q in c['questions'] if q['status'] == 'running' and time.time()-q.get('started', 0) > STUCK_S]
        for q in stuck: q.update(status='failed', message='Interrupted: the agent stopped before answering.')
        if stuck: _write(d, c)
    queued = [(q['created'], c, q) for c in _all(d) for q in c['questions'] if q['status'] == 'queued']
    if not queued: return None
    _, c, q = min(queued, key=lambda x: x[0]); q.update(status='running', started=time.time(), trace=[]); _write(d, c)
    return dict(q, conversation=c['id'], n=c['questions'].index(q)+1)   # n: its number in the conversation

def add_trace(d, qid, step):
    """One step of the agent's work on a question (tool call, message, error), with ms since the turn started."""
    c, q = _find_question(d, qid)
    if not q: raise ValueError('Unknown question.')
    if not isinstance(step, dict): raise ValueError('Bad trace step.')
    trace = q.setdefault('trace', [])
    if len(trace) < 200:
        trace.append(dict(kind=str(step.get('kind') or 'message')[:16], tool=str(step.get('tool') or '')[:60] or None,
            text=str(step.get('text') or '')[:20000], at=int(step.get('at') or 0)))
        _write(d, c)
    return dict(ok=True)

def set_audio(d, qid, data, started_ms, video_t=None, video_at_ms=None, video_end_t=None, video_end_at_ms=None, video_rate=None, asr=None, of=None):
    """A spoken question's recording (what the microphone heard, a 16 kHz WAV), kept beside its conversations (agent/audio/<id>.wav,
    in the space: local, never committed) with when it began against the question (`at`, s since the question began), so a replay
    plays it in step and can recognize it again. video_t, video_at_ms: the video's time when Space went down, and when that was (a
    replay moves the video from there instead of waiting on the first revision); video_end_*: the same when Space was let go, and video_rate:
    how the video went on from there (its playback speed; 0 paused). The question's line on the timeline runs from the one to the other.
    asr: how speech to text heard it ({split: silence|meaning, fillers: kept|removed, compute: live|final}, src/ui-settings.mjs speechOptions).
    of: another question of the conversation whose recording this is (Replay audio played it again): referred to, not kept twice."""
    c, q = _find_question(d, qid)
    if not q: raise ValueError('Unknown question.')
    if of not in (None, ''):
        src = next((x for x in c['questions'] if str(x['id']) == str(of)), None)
        if not (src and src.get('audio', {}).get('file')): raise ValueError('That question has no recording.')
        file, duration = src['audio']['file'], src['audio'].get('duration', 0)
    else:
        if not (data[:4] == b'RIFF' and data[8:12] == b'WAVE') or len(data) > 40_000_000: raise ValueError('The recording must be a WAV.')
        folder(d).joinpath('audio').mkdir(exist_ok=True); name = f'audio/{q["id"]}.wav'; folder(d).joinpath(name).write_bytes(data)
        rate = int.from_bytes(data[28:32], 'little') or 32000   # bytes a second (the WAV header's byte rate)
        file, duration = 'agent/'+name, round(max(0, len(data)-44)/rate, 3)
    q['audio'] = dict(file=file, at=round(started_ms/1000-q['created'], 3), duration=duration,
                      **(dict(video=dict(t=round(float(video_t), 3), at=round(float(video_at_ms)/1000-q['created'], 3),
                          **(dict(t_end=round(float(video_end_t), 3), at_end=round(float(video_end_at_ms)/1000-q['created'], 3), rate=float(video_rate or 0)) if video_end_t is not None and video_end_at_ms is not None else {})))
                         if video_t is not None and video_at_ms is not None else {}),
                      **({'asr': {k: str(v) for k, v in asr.items() if k in ('split', 'fillers', 'compute')}} if asr else {}))
    _write(d, c); lock.notify_all()
    return dict(q['audio'])

def finish(d, qid, message, duration=None):
    c, q = _find_question(d, qid)
    if not q: raise ValueError('Unknown question.')
    # Finishing without a response means the agent answered only in the terminal, or failed.
    if q['status'] == 'running':
        answered = any(r.get('question_id') == q['id'] for r in c['responses'])
        q.update(status='answered' if answered else 'failed', message=str(message or 'The agent finished without a response.')[:300])
    q['finished'] = time.time()
    q['duration'] = round(float(duration), 1) if isinstance(duration, (int, float)) else round(q['finished']-q.get('started', q['finished']), 1)
    _write(d, c)
    if q['status'] == 'answered' and q.get('replay_for') is not None:   # answered again for another question: it joins its history
        add_versions(d, c['id'], c['id'], [q['id']], [q['replay_for']], q.get('replay_how') or 'replay-text-batch')
    return q

def _drop_audio(d, gone):
    """Recordings no question refers to any more (a question or conversation deleted; a Gallery copy may still refer to one)."""
    used = {q.get('audio', {}).get('file') for c in _all(d) for q in c['questions']}
    for f in gone:
        if f and f not in used: (Path(d)/f).unlink(missing_ok=True)

COMMAND_OPS = ('press',)
ACTION_KINDS = ('confirm', 'cancel', 'do')   # src/genui/vocabulary.mjs
COMMAND_TARGETS = ('part', 'pending')         # src/genui/interaction.mjs

def add_command(d, cid, frame, cmd):
    """A direct-manipulation command the apparatus sent back at recording time t ({op, ui_id, kind, n, target, t}:
    src/genui/interaction.mjs command: what the pressed action means, never the words on its button). The platform only keeps it, in the session's event log;
    what it does is the core's (src/genui/memory.mjs folds it in by its moment; one acting on nothing then does nothing). This session's alone: nothing of it reaches another conversation."""
    c = read(d, cid)
    op, ui_id, kind, n, target = cmd.get('op'), str(cmd.get('ui_id') or '')[:60], cmd.get('kind'), cmd.get('n', 0), cmd.get('target', 'part')
    try: t = float(cmd.get('t'))
    except (TypeError, ValueError): t = -1
    if (op not in COMMAND_OPS or not ui_id or kind not in ACTION_KINDS or type(n) is not int or n < 0 or target not in COMMAND_TARGETS
            or not t >= 0): raise ValueError('Bad command.')
    events = c.setdefault('events', [])
    ev = dict(id=max((e['id'] for e in events), default=0)+1, op=op, ui_id=ui_id, kind=kind, n=n, target=target, t=t, frame=int(frame), created=time.time())
    events.append(ev); _write(d, c); return ev

def event_log(c):
    """The session's event log, what the GenUI core folds memory from (src/genui/memory.mjs): {profile, answers: [{id: the question's
    own (its root), question_id: the answer shown for it, t, query, ir: the IR as the model wrote it}], commands: [{id, op, ui_id,
    kind, n, target, t}]}, answers in the order of their moments."""
    comps = {r.get('question_id'): r['composition'] for r in c.get('responses', []) if isinstance(r.get('composition'), dict)}
    answers = []
    for rid, vs in versions.groups(c['questions']).items():
        v = versions.shown(vs)
        if v.get('status') == 'answered' and v['id'] in comps:
            root = next((x for x in vs if not x.get('replay_of')), vs[0])
            answers.append(dict(id=rid, question_id=v['id'], t=float(root.get('t', 0)), query=root.get('text') or v.get('text') or '', ir=comps[v['id']]))
    answers.sort(key=lambda a: (a['t'], a['id']))
    commands = [dict(id=e['id'], op=e['op'], ui_id=e.get('ui_id'), kind=e['kind'], n=int(e.get('n') or 0), target=e.get('target') or 'part',
                     t=float(e.get('t', 0)))
                for e in c.get('events') or [] if e.get('op') in COMMAND_OPS and e.get('kind') in ACTION_KINDS]
    return dict(profile=c.get('user_profile') or {}, answers=answers, commands=commands)

def delete_event(d, cid, eid):
    c = read(d, cid); before = len(c.get('events') or [])
    c['events'] = [e for e in c.get('events') or [] if str(e['id']) != str(eid)]
    if len(c['events']) == before: raise ValueError('Unknown command.')
    _write(d, c); return dict(ok=True)

def delete_question(d, cid, qid, whole=False):
    """A question deleted (whole: with every version of its replay history), or one version of its history: the original's goes and the
    oldest version left takes its place as the question (its recording, its Gallery tag and the version pinned passed on)."""
    c = read(d, cid); q = next((q for q in c['questions'] if str(q['id']) == str(qid)), None)
    if not q: raise ValueError('Unknown question.')
    group = versions.groups(c['questions']).get(versions.root_id(q), [q])
    gone = group if whole else [q]
    if any(x['status'] == 'running' for x in gone): raise ValueError('The agent is answering this question right now.')
    root = next((x for x in group if not x.get('replay_of')), q)
    left = [x for x in group if x not in gone]
    if left and q is root:   # the original goes: the oldest version left is the question now
        heir = left[0]; heir.pop('replay_of', None)
        for k in ('audio', 'gallery', 'pinned'):
            if root.get(k) is not None and heir.get(k) is None: heir[k] = root[k]
        for x in left[1:]: x['replay_of'] = heir['id']
    for x in left:
        if x.get('pinned') in {g['id'] for g in gone}: x.pop('pinned')
    # Never reuse their ids (a recording is named by one, and a bridge may still return an old answer): the high-water mark passes them.
    hw = folder(d)/'.question-high-water'; hw.write_text(str(max([int(hw.read_text()) if hw.is_file() else 0]+[int(x['id']) for x in gone])))
    ids = {str(x['id']) for x in gone}
    c['questions'] = [x for x in c['questions'] if str(x['id']) not in ids]; c['responses'] = [r for r in c['responses'] if str(r.get('question_id')) not in ids]
    viewing.get((str(d), cid), {}).pop(root['id'], None)
    _write(d, c); _drop_audio(d, [x.get('audio', {}).get('file') for x in gone]); lock.notify_all(); return dict(ok=True)

def replay_question(d, cid, of, new, how='replay-audio'):
    """An answered question made again from the question `of`'s input (how: 'replay-audio', 'replay-text', 'replay-text-batch';
    scripts/versions.py) joins its replay history as
    its newest version (shown unless another is pinned); the conversation's time is now."""
    add_versions(d, cid, cid, [new], [of], how); return dict(ok=True)

def add_versions(d, src, dst, ids, of, how):
    """Questions `ids` of conversation src (answered) become versions of dst's questions `of` (ids[i] of of[i], the rest of the last),
    with their answers; answer ids are given anew in dst. src goes once it has no question left."""
    a = read(d, src); b = a if dst == src else read(d, dst)
    moving = [q for q in a['questions'] if q['id'] in ids]
    if len(moving) != len(ids): raise ValueError('Unknown question.')
    if any(q['status'] != 'answered' for q in moving): raise ValueError('Only an answered question joins a replay history.')
    by = {q['id']: q for q in b['questions']}
    roots = [versions.root_id(by[o]) if o in by else None for o in of]
    if not roots or None in roots: raise ValueError('Unknown question.')
    if dst != src:
        a['questions'] = [q for q in a['questions'] if q['id'] not in ids]
        answers = [r for r in a['responses'] if r.get('question_id') in ids]; a['responses'] = [r for r in a['responses'] if r.get('question_id') not in ids]
        start = max([r['id'] for r in b['responses']]+[b.get('retired_id', 0)])+1; rid = {}
        for k, r in enumerate(answers): rid[r['id']] = start+k; r['id'] = start+k
        for q in moving:
            if q.get('response') in rid: q['response'] = rid[q['response']]
        b['responses'] += answers
        b['questions'] += moving
    for i, q in enumerate(sorted(moving, key=lambda q: ids.index(q['id']))):
        root = roots[min(i, len(roots)-1)]; q['replay_of'] = root; q['how'] = how; q.pop('gallery', None)
        viewing.get((str(d), dst), {}).pop(root, None)
    b['updated'] = time.time(); _write(d, b)
    if dst != src:
        if a['questions']: _write(d, a)
        else: _path(d, src).unlink()
    lock.notify_all()
    return b

def pin(d, cid, qid):
    """A version pinned as its question's best answer (shown, and in the Gallery), or unpinned when it was (the newest is shown again)."""
    c = read(d, cid); q = next((x for x in c['questions'] if str(x['id']) == str(qid)), None)
    if not q: raise ValueError('Unknown question.')
    root = next(x for x in c['questions'] if x['id'] == versions.root_id(q))
    if root.get('pinned') == q['id']: root.pop('pinned')
    else: root['pinned'] = q['id']
    _write(d, c); lock.notify_all(); return dict(pinned=root.get('pinned'))

def view(d, cid, qid=None, root=None):
    """The version looked at in the history panel, shown meanwhile (not kept: no version is pinned by looking); qid None: none."""
    v = viewing.setdefault((str(d), cid), {})
    if qid is None and root is None: v.clear()   # none looked at (the editor opening the conversation)
    elif qid is None: v.pop(root, None)
    else:
        c = read(d, cid); q = next((x for x in c['questions'] if str(x['id']) == str(qid)), None)
        if not q: raise ValueError('Unknown question.')
        v[versions.root_id(q)] = q['id']
    lock.notify_all(); return dict(ok=True)

def add_response(d, body):
    """An answer to a question: {question_id, title, body, composition, composer, grounding}: its text; the spatial interface the
    composer wrote (composition: the Spatial IR as the model wrote it, src/genui/ir.mjs; the event log's, event_log); what the composer was
    shown and what it could not keep (composer: {observations, dropped}); and the apparatus's grounding of the IR's boxes (grounding:
    {frame_ts:box: {contour, score}}, src/apparatus/rgb-2d/ground.mjs), kept beside the IR, never in it. Asked in the terminal (no
    question_id): in the conversation and at the frame the editor shows."""
    title, text = str(body.get('title') or '')[:512], str(body.get('body') or '')[:8000]
    composition = body.get('composition')
    if composition is not None and (not isinstance(composition, dict) or len(json.dumps(composition)) > 200_000): raise ValueError('Bad composition.')
    extra = {k: body[k] for k in ('composer', 'grounding') if isinstance(body.get(k), dict) and len(json.dumps(body[k])) <= 400_000}
    if not (title or text or composition): raise ValueError('A response needs a title, body or composition.')
    c, q = _find_question(d, body.get('question_id')) if body.get('question_id') is not None else (None, None)
    if body.get('question_id') is not None and not q: raise ValueError('Unknown question.')
    if q: at = q
    else:
        at = editor_state.get(str(d)) or {}
        convs = _all(d); c = next((x for x in convs if x['id'] == at.get('conversation')), None) or (max(convs, key=lambda x: x['created']) if convs else create(d))
    r = dict(id=max([r['id'] for r in c['responses']]+[c.get('retired_id', 0)])+1, created=time.time(), frame=at.get('frame', 0), t=at.get('t', 0),
        question=q['text'] if q else str(body.get('question') or ''), question_id=q['id'] if q else None, title=title, body=text,
        **({'composition': composition} if composition is not None else {}), **(extra if composition is not None else {}))
    c['responses'].append(r)
    # Real seconds from the agent starting on the question to its answer.
    if q: q.update(response=r['id'], latency=round(r['created']-q.get('started', r['created']), 2), status='answered')
    else: _link_orphans(d, c)
    _write(d, c); lock.notify_all(); return r

def status(d, cid):
    c = read(d, cid); busy = running_question(d)[1] is not None
    def audio(a):   # recordings kept before their length was: their length from the file (16 kHz mono 16-bit)
        f = Path(d)/a.get('file', '')
        return a if 'duration' in a or not f.is_file() else dict(a, duration=round(max(0, f.stat().st_size-44)/32000, 3))
    # one question per replay history: its version shown (pinned, else newest; the one looked at in the history meanwhile), with the
    # question's input (its recording) when the version has none of its own, its Gallery tag, and its history
    look = viewing.get((str(d), cid), {}); questions_out = []; show = set()
    titles = {r.get('question_id'): r.get('title') or str(r.get('body'))[:60] for r in c['responses'] if r.get('title') or r.get('body')}
    for rid, vs in versions.groups(c['questions']).items():
        root = next((x for x in vs if not x.get('replay_of')), vs[0]); q = versions.shown(vs, look.get(rid)); show.add(q['id'])
        out = dict(q)
        for k in ('audio', 'gallery', 'study'):
            if root.get(k) is not None and out.get(k) is None: out[k] = root[k]
        # a version answered again from the question's input plays on the input's clock
        if q is not root and root.get('revisions'): out['clock'] = [dict(at=r['at'], t=r['t']) for r in root['revisions']]
        if out.get('audio'): out['audio'] = audio(out['audio'])
        if root.get('audio'): out['input_audio'] = audio(root['audio'])   # the question's own recording, as it was asked (Replay audio plays it)
        out['history'] = [dict(id=v['id'], label=v.get('label'), how=versions.how(v), created=v.get('created'), status=v.get('status'),
                               title=titles.get(v['id']), asr=(v.get('audio') or {}).get('asr'), pinned=root.get('pinned') == v['id'], shown=v is q) for v in vs]
        out['root'] = rid
        questions_out.append(out)
    known = {q['id'] for q in c['questions']}
    responses = [r for r in c['responses'] if r.get('question_id') in show or r.get('question_id') not in known]
    return dict(connected=busy or time.time()-bridge_seen.get(str(d), 0) < 40, questions=questions_out, responses=responses,
                events=c.get('events') or [], log=event_log(c))
