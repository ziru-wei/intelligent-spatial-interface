"""The main page's Gallery: examples that are questions asked in the editor, not recordings.

A gallery example is answered questions of a conversation, tagged where they are with `gallery` = {name, category} (scripts/agent_store.py;
the conversation shows a star): usually one; several asked one after another make one example. Its category is how it was asked:
Streaming (typed or said, its revisions kept) or Asked (asked whole). Asking it
again (demos/gallery.mjs, a queue) asks it in a conversation of its own, tagged `gallery_example`; once answered, those questions join
the example's questions' replay histories (replace, as a Rerun does; scripts/versions.py). The example shows each question's version
shown: the pinned one, else the newest. Each example has a still of the camera view at its answer, sent by the editor (`?example=`) when a
question asked there is answered. The examples are written to media/gallery/examples.json (the site's media; and examples.js, for the page opened as
a file), with the stills beside them, so the page shows them without the editor running.
"""
import base64, json, re, time
from pathlib import Path
import spaces, agent_store as store, versions

GALLERY = Path(__file__).resolve().parents[3]/'media'/'gallery'
# Scenes kept out of git (system/.gitignore: the formative study's clips): their examples, words and stills go to media/gallery/local/
# (ignored too), never to the published examples.json; the main page reads both.
PRIVATE = {'study'}
def local(): return GALLERY/'local'
def private(scenario):
    try: return Path(scenario).resolve().relative_to(spaces.SPACES.resolve()).parts[0] in PRIVATE
    except ValueError: return False
NAME = re.compile(r'^[a-z0-9][a-z0-9-]{0,63}$')

TYPED, ASKED = 'Streaming', 'Asked'   # how an example's questions were asked: typed or said as they came (revisions kept), or whole
SESSION = 'Session'                   # a whole agent session: its answered questions, played one after another

def clean_tag(value):
    """{name, category}: the example's name (lowercase, dashes) and how it was asked (TYPED or ASKED)."""
    if not isinstance(value, dict) or not NAME.match(str(value.get('name') or '')): raise ValueError('A gallery example needs a name like what-is-this.')
    category = value.get('category') if value.get('category') in (TYPED, ASKED, SESSION) else ASKED
    return dict(name=value['name'], category=category)

def _text(c, q):
    r = next((r for r in reversed(c['responses']) if r.get('question_id') == q['id']), None)
    return dict(title=r.get('title') or '', body=r.get('body') or '') if r else None

def _groups(c):
    """{name: (tag, answered questions, since)}: the examples a conversation holds (a re-ask's conversation: all its answered questions)."""
    out = {}
    if c.get('gallery_example'):
        qs = [q for q in c['questions'] if q.get('status') == 'answered']
        if qs: out[c['gallery_example']['name']] = (c['gallery_example'], qs, c['created'])
        return out
    tag = c.get('gallery_session')   # the session itself: its answered questions, those asked since included
    if tag:
        qs = [dict(q, t=root['t'], text=root['text']) for vs in versions.groups(c['questions']).values()
              for root in [next((x for x in vs if not x.get('replay_of')), vs[0])] for q in [versions.shown(vs)] if q.get('status') == 'answered']
        if qs: out[tag['name']] = (tag, qs, max(q.get('created', 0) for q in qs))
    for vs in versions.groups(c['questions']).values():
        root = next((x for x in vs if not x.get('replay_of')), vs[0]); tag = root.get('gallery'); q = versions.shown(vs)
        if tag and q.get('status') == 'answered':
            t, qs, since = out.get(tag['name'], (tag, [], 0)); out[tag['name']] = (t, qs+[dict(q, t=root['t'], text=root['text'])], max(since, q.get('created', 0)))
    return out

def entries():
    """The examples now in the store: per name, its answered questions (its still: the latest's answer); a re-ask being answered
    stands for its example once newer."""
    out = {}
    for scenario in sorted(spaces.SPACES.glob('*/scenarios/*')):
        if not (scenario/'agent').is_dir() or not (scenario/'session.json').is_file(): continue
        for c in store._all(scenario):
            for name, (tag, asked, since) in _groups(c).items():
                if name in out and out[name]['since'] > since: continue
                q = asked[-1]; mine = private(scenario); still = (local() if mine else GALLERY)/f"{name}.jpg"
                out[name] = dict(name=name, private=mine, title=c.get('name') if tag.get('category') == SESSION else None, category=tag.get('category') or ASKED, question=asked[0]['text'], answer=_text(c, q),
                    questions=[x['text'] for x in asked], first_question_id=asked[0]['id'], first_t=min([asked[0]['t']]+[r['t'] for r in asked[0].get('revisions', [])[:1]]),   # typed: where typing began
                    session='./'+str(scenario.relative_to(spaces.SPACES.parent)/'session.json'), conversation=c['id'], question_id=q['id'],
                    question_ids=[x['id'] for x in asked], frame=q['frame'], t=q['t'], latency=q.get('latency'), since=since,
                    still=str(still.relative_to(GALLERY)) if still.is_file() else None, still_at=round(still.stat().st_mtime) if still.is_file() else None)
    return sorted(out.values(), key=lambda e: (e['category'], e['name']))

def rebuild():
    """Write the examples for the page (a private scene's to media/gallery/local/); returns them all."""
    found = entries(); now = round(time.time())
    for folder, var, mine in ((GALLERY, 'GALLERY', False), (local(), 'GALLERY_LOCAL', True)):
        data = dict(examples=[e for e in found if e['private'] == mine], updated=now)
        if mine and not data['examples'] and not folder.is_dir(): continue
        folder.mkdir(parents=True, exist_ok=True)
        (folder/'examples.json').write_text(json.dumps(data, indent=1, ensure_ascii=False))
        (folder/'examples.js').write_text(f'window.{var}='+json.dumps(data, ensure_ascii=False)+';\n')
    return found

def save_still(session_dir, cid, image, name=None):
    """The camera view at an example's answer (a JPEG data URL from the editor, its example view ?example=name): stored under the
    example's name."""
    held = _groups(store.read(session_dir, cid))
    tag = held[name][0] if name in held else next(iter(held.values()))[0] if len(held) == 1 else None
    if not tag: raise ValueError('Not a gallery example.')
    m = re.match(r'^data:image/jpeg;base64,([A-Za-z0-9+/=]+)$', str(image or ''))
    if not m: raise ValueError('The still must be a JPEG data URL.')
    data = base64.b64decode(m.group(1))
    if len(data) > 3_000_000: raise ValueError('Still too large.')
    folder = local() if private(session_dir) else GALLERY
    folder.mkdir(parents=True, exist_ok=True); (folder/f"{tag['name']}.jpg").write_bytes(data)
    return next((e for e in rebuild() if e['name'] == tag['name']), None)

def replace(name, keep):
    """An example asked again (conversation keep, tagged `gallery_example`) and answered: its questions join the example's questions'
    replay histories as their newest versions, and that conversation's time is now; keep is then gone. With no such conversation (the
    example is new, or its conversation was deleted), keep becomes the example's: its questions tagged, itself an ordinary conversation."""
    for scenario in sorted(spaces.SPACES.glob('*/scenarios/*')):
        mine = next((c for c in store._all(scenario) if c['id'] == keep), None)
        if mine: break
    else: raise ValueError('Unknown session: '+str(keep))
    tag = mine.get('gallery_example') or {}
    if tag.get('name') != name: raise ValueError('Not this example being asked again.')
    ids = [q['id'] for q in mine['questions'] if q.get('status') == 'answered']
    home = [(c, [versions.root_id(q) for q in qs]) for c in store._all(scenario) if c['id'] != keep for n, (t, qs, since) in _groups(c).items() if n == name]
    if home:
        c, old = max(home, key=lambda h: store.when(h[0]))
        store.add_versions(scenario, keep, c['id'], ids, old, 'replay-text-batch'); out = dict(conversation=c['id'], replaced=len(old))
    else:
        mine.pop('gallery_example'); mine['questions'] = [dict(q, gallery=tag) if q['id'] in ids else q for q in mine['questions']]
        store._write(scenario, mine); out = dict(conversation=keep, replaced=0)
    rebuild(); return out

SPEC = Path(__file__).resolve().parents[1]/'demos'/'gallery-examples.json'
def _slug(text, n=28):
    """Lowercase words joined by dashes, as many whole words as fit in n letters."""
    out = ''
    for w in re.findall(r'[a-z0-9]+', text.lower()):
        if out and len(out)+1+len(w) > n: break
        out = f'{out}-{w}' if out else w[:n]
    return out or 'q'

def add(session_dir, cid, ids, whole=False):
    """An example made in the editor: one answered question, or several asked one after another (ids, consecutive in the
    conversation), tagged where they are as an example (named after the first one's words) and added to
    demos/gallery-examples.json, so `npm run gallery` asks them again like the others (in order, in one conversation). whole: the
    session itself, tagged on the conversation (`gallery_session`; its answered questions in order, those answered later too; named
    after the session; category Session); its questions may be examples of their own as well. A private scene's example is not
    added to demos/gallery-examples.json (tracked)."""
    c = store.read(session_dir, cid)
    # the questions (a version picked stands for its question: the tag goes on the question, its replay history's root)
    by = {q['id']: q for q in c['questions']}; hist = versions.groups(c['questions']); order = list(hist)
    if whole:
        if c.get('gallery_session'):   # starred again: the session leaves the Gallery, with its still
            name = c.pop('gallery_session')['name']; store._write(session_dir, c)
            for folder in (GALLERY, local()): (folder/f'{name}.jpg').unlink(missing_ok=True)
            rebuild(); return dict(example=None, removed=name, conversation=cid)
        if not any(versions.shown(vs).get('status') == 'answered' for vs in hist.values()): raise ValueError('This session has no answered question.')
        taken = {e['name'] for e in json.loads(SPEC.read_text())['examples']} | {e['name'] for e in entries()}
        base = _slug(re.sub(r'\s*·.*$', '', c.get('name') or '')); name = base; n = 2
        while name in taken: name = f'{base}-{n}'; n += 1
        c['gallery_session'] = clean_tag(dict(name=name, category=SESSION)); store._write(session_dir, c); rebuild()
        return dict(example=dict(name=name, category=SESSION), conversation=cid)
    picked = [int(i) for i in ids or []]
    if not picked or any(i not in by for i in picked): raise ValueError('Pick questions of this conversation.')
    ids = sorted({versions.root_id(by[i]) for i in picked}, key=order.index)
    at = [order.index(i) for i in ids]
    if at != list(range(at[0], at[0]+len(at))): raise ValueError('The questions must follow one another.')
    qs = [by[i] for i in ids]
    tags = {(q.get('gallery') or {}).get('name') for q in qs}
    if len(tags) == 1 and None not in tags:   # starred again: they leave the Gallery, with the example's still
        name = tags.pop(); c['questions'] = [{k: v for k, v in q.items() if k != 'gallery'} if (q.get('gallery') or {}).get('name') == name else q for q in c['questions']]
        store._write(session_dir, c)
        for folder in (GALLERY, local()): (folder/f'{name}.jpg').unlink(missing_ok=True)
        spec = json.loads(SPEC.read_text()); kept = [e for e in spec['examples'] if e['name'] != name]
        if len(kept) != len(spec['examples']): spec['examples'] = kept; SPEC.write_text(json.dumps(spec, indent=2, ensure_ascii=False)+'\n')
        rebuild(); return dict(example=None, removed=name, conversation=cid)
    if any(versions.shown(hist[q['id']]).get('status') != 'answered' for q in qs): raise ValueError('Every question must be answered.')
    space, recording = session_dir.parents[1].name, session_dir.name
    spec = json.loads(SPEC.read_text())
    # a question typed or said with its revisions kept is Streaming: typed again on re-asking
    category = TYPED if any(q.get('revisions') for q in qs) else ASKED
    taken = {e['name'] for e in spec['examples']} | {e['name'] for e in entries()}
    base = _slug(qs[0]['text']); name = base; n = 2
    while name in taken: name = f'{base}-{n}'; n += 1
    tag = clean_tag(dict(name=name, category=category))
    for q in qs: q['gallery'] = tag
    store._write(session_dir, c)
    entry = dict(name=name, category=category, space=space, recording=recording)
    def asked(q):
        one = dict(ask_at=round(q['t'], 2), question=q['text'])
        if q.get('revisions'):   # typed: each revision's text at its moment in the recording and in the typing (pause: the user stopped)
            revs = [r for r in q['revisions'] if not r.get('final')]
            one.update(ask_at=round(revs[0]['t'], 2) if revs else one['ask_at'],
                       typed=[dict(at=round(r['at'], 2), t=round(r['t'], 2), text=r['text'], **({'pause': True} if r.get('pause') else {})) for r in revs])
        return one
    if len(qs) == 1: entry.update(asked(qs[0]))
    else: entry['questions'] = [asked(q) for q in qs]
    if not private(session_dir):
        spec['examples'].append(entry)
        SPEC.write_text(json.dumps(spec, indent=2, ensure_ascii=False)+'\n')
    rebuild()
    return dict(example=entry, conversation=cid)
