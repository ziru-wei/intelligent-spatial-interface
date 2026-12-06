"""Layer 1, State & Memory (context/genspatialui_technical_specification.md §3): the light state a conversation carries from one
question to the next, which the pixels do not show and one model call forgets. It is never stored as such: it is folded from the
conversation's answers in the order of their moments in the recording (the patch log, §3.3), so a replayed or re-answered question
always sees the state the earlier answers (their versions shown) left, and the state at any moment can be rebuilt.

  task_state        {active_task, stage, subgoals: [{id, label, status}], context_note}
  pending_action    the consequential action proposed and not yet confirmed or declined ({effect, status: proposed, ui_ids: the parts
                    with actions made with it}), else None. The next request settles it: confirmed (a consequential action done),
                    cancelled, replaced by a new proposal, or lapsed (the user moved on to something else); then those parts go
  user_profile      the conversation's own (`user_profile` on it), else DEFAULT_PROFILE
  active_ui_state   [{ui_id, primitive, placement, bound_task, question_id, created_t, component}]: what is on the user's view
  log               [{question_id, t, change}]

An answer's composition (scripts/composer-ir.mjs, normalized) carries `task_state_patch` and `components` (create, update or dismiss by
ui_id). No dependencies."""
import copy
import versions

DEFAULT_PROFILE = dict(speech_mode='normal', text_verbosity='minimal', preferred_reply_zone='bottom_center', notes=[])
EMPTY_TASK = dict(active_task=None, stage=None, subgoals=[], context_note=None)

def empty(c=None):
    return dict(task_state=copy.deepcopy(EMPTY_TASK), user_profile=dict(DEFAULT_PROFILE, **((c or {}).get('user_profile') or {})),
                active_ui_state=[], pending_action=None, log=[])

def _subgoals_done(task):
    return bool(task['subgoals']) and all(s.get('status') in ('done', 'skipped') for s in task['subgoals'])

def apply(state, composition, question_id, t):
    """The state after one answer (a composition) given at recording time t."""
    if not isinstance(composition, dict): return state
    task, ui, log = state['task_state'], state['active_ui_state'], state['log']
    act = composition.get('action') or {}
    status, pending = act.get('status'), state['pending_action']
    if pending:
        # the request after a proposal settles it; the parts that asked for it (Confirm / Cancel) go with it
        how = ('done' if status == 'done' and act.get('consequential') else 'cancelled' if status == 'cancelled'
               else 'replaced' if status == 'proposed' and act.get('consequential') else 'lapsed')
        gone = [u['ui_id'] for u in ui if u['ui_id'] in (pending.get('ui_ids') or [])]
        ui[:] = [u for u in ui if u['ui_id'] not in gone]
        state['pending_action'] = None; log.append(dict(question_id=question_id, t=t, change=f'{how}: {pending.get("effect")}'+(f'; dismissed {", ".join(gone)}' if gone else '')))
    if status == 'proposed' and act.get('consequential'):
        ids = [c['ui_id'] for c in composition.get('components') or [] if c.get('ui_id') and c.get('actions') and (c.get('op') or 'create') != 'dismiss']
        state['pending_action'] = dict(effect=act.get('effect'), status='proposed', ui_ids=ids); log.append(dict(question_id=question_id, t=t, change=f'proposed: {act.get("effect")}'))
    patch = composition.get('task_state_patch') or {}
    new_task = patch.get('active_task')
    if patch.get('end_task') or (new_task and new_task != task['active_task']):
        # the task changes (or ends): its subgoals go, and so does the UI bound to it or set to go with a task change
        if task['active_task'] is not None or patch.get('end_task'):
            gone = [u['ui_id'] for u in ui if u.get('bound_task') or (u['component'].get('lifetime') or {}).get('on_task_change')]
            ui[:] = [u for u in ui if u['ui_id'] not in gone]
            if gone: log.append(dict(question_id=question_id, t=t, change=f'task changed: dismissed {", ".join(gone)}'))
        task.update(copy.deepcopy(EMPTY_TASK))
        if new_task and not patch.get('end_task'): task['active_task'] = new_task
        log.append(dict(question_id=question_id, t=t, change=f'task: {task["active_task"]}'))
    for k in ('stage', 'context_note'):
        if patch.get(k): task[k] = patch[k]; log.append(dict(question_id=question_id, t=t, change=f'{k}: {patch[k]}'))
    remove = set(patch.get('remove_subgoals') or [])
    if remove: task['subgoals'] = [s for s in task['subgoals'] if s['id'] not in remove]
    for s in patch.get('subgoals') or []:
        old = next((x for x in task['subgoals'] if x['id'] == s.get('id')), None)
        if old: old.update({k: v for k, v in s.items() if v not in (None, '')})
        elif s.get('id') and s.get('label'): task['subgoals'].append(dict(id=s['id'], label=s['label'], status=s.get('status') or 'pending'))
    if patch.get('subgoals') or remove: log.append(dict(question_id=question_id, t=t, change='subgoals: '+', '.join(f"{s['label']} ({s['status']})" for s in task['subgoals'])))
    for comp in composition.get('components') or []:
        uid, op = comp.get('ui_id'), comp.get('op') or 'create'
        if not uid: continue
        have = next((u for u in ui if u['ui_id'] == uid), None)
        if op == 'dismiss':
            if have: ui.remove(have); log.append(dict(question_id=question_id, t=t, change=f'dismissed {uid}'))
            continue
        if have and op == 'update':
            merged = dict(have['component'], **{k: v for k, v in comp.items() if v not in (None, '', [])})
            have.update(component=merged, primitive=merged.get('primitive'), placement=merged.get('placement'), question_id=question_id, updated_t=t)
            log.append(dict(question_id=question_id, t=t, change=f'updated {uid}')); continue
        if have: ui.remove(have)
        ui.append(dict(ui_id=uid, primitive=comp.get('primitive'), placement=comp.get('placement'), question_id=question_id, created_t=t,
                       bound_task=task['active_task'] if comp.get('bound_task') else None, component=comp))
        log.append(dict(question_id=question_id, t=t, change=f'created {uid} ({comp.get("primitive")})'))
    if _subgoals_done(task):
        gone = [u['ui_id'] for u in ui if (u['component'].get('lifetime') or {}).get('on_subgoals_done')]
        if gone: ui[:] = [u for u in ui if u['ui_id'] not in gone]; log.append(dict(question_id=question_id, t=t, change=f'subgoals done: dismissed {", ".join(gone)}'))
    return state

def _answered(c):
    """(root id, t, shown version, its composition) for each question of the conversation answered with a composition, in the order of
    their moments (then of their roots)."""
    comps = {r.get('question_id'): r['composition'] for r in c.get('responses', []) if isinstance(r.get('composition'), dict)}
    out = []
    for rid, vs in versions.groups(c['questions']).items():
        v = versions.shown(vs)
        if v.get('status') == 'answered' and v['id'] in comps:
            root = next((x for x in vs if not x.get('replay_of')), vs[0])
            out.append((rid, float(root.get('t', 0)), v, comps[v['id']]))
    return sorted(out, key=lambda x: (x[1], x[0]))

def before(c, q):
    """The state a question is answered in: every answer of the conversation whose moment comes before the question's (its own replay
    history, the question it is made again for, never)."""
    ref = q.get('replay_for') or versions.root_id(q); own = {versions.root_id(q), ref}
    t = float(q.get('t', 0)); state = empty(c)
    for rid, at, v, comp in _answered(c):
        if rid in own or at > t+1e-6 or (abs(at-t) <= 1e-6 and rid > ref): continue
        apply(state, comp, v['id'], at)
    return state

def timeline(c):
    """{question id of the version shown: the state after its answer} for the conversation, in order (the editor draws from it)."""
    state, out = empty(c), {}
    for rid, at, v, comp in _answered(c):
        apply(state, comp, v['id'], at)
        out[v['id']] = dict(t=at, task_state=copy.deepcopy(state['task_state']), active_ui_state=copy.deepcopy(state['active_ui_state']), pending_action=copy.deepcopy(state['pending_action']))
    return out
