import sys, unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'scripts'))
import layer1

def comp(components=(), **patch):
    return dict(version=1, reply=dict(title='', text=''), components=list(components), task_state_patch=patch)

def part(ui_id, op='create', primitive='Panel & List', **kw):
    return dict(ui_id=ui_id, op=op, primitive=primitive, placement='World-Fixed', title=kw.pop('title', ui_id), lifetime=kw.pop('lifetime', {}), **kw)

def conversation(*answers):
    """answers: (id, t, composition, replay_of) — every question answered, a composition each."""
    qs, rs = [], []
    for qid, t, c, of in answers:
        qs.append(dict(id=qid, t=t, status='answered', **({'replay_of': of} if of else {})))
        rs.append(dict(id=f'r{qid}', question_id=qid, composition=c))
    return dict(questions=qs, responses=rs)

class Layer1Test(unittest.TestCase):
    def test_create_update_dismiss(self):
        s = layer1.empty()
        layer1.apply(s, comp([part('list')]), 1, 10)
        layer1.apply(s, comp([part('list', op='update', title='List 2'), part('mark', primitive='Object Annotation')]), 2, 20)
        self.assertEqual([u['ui_id'] for u in s['active_ui_state']], ['list', 'mark'])
        self.assertEqual(s['active_ui_state'][0]['component']['title'], 'List 2')
        self.assertEqual(s['active_ui_state'][0]['updated_t'], 20)
        layer1.apply(s, comp([part('mark', op='dismiss')]), 3, 30)
        self.assertEqual([u['ui_id'] for u in s['active_ui_state']], ['list'])

    def test_task_change_dismisses_bound_parts_and_subgoals(self):
        s = layer1.empty()
        layer1.apply(s, comp([part('list', bound_task=True), part('note')], active_task='shopping',
                             subgoals=[dict(id='milk', label='Milk', status='pending')]), 1, 5)
        self.assertEqual(s['task_state']['active_task'], 'shopping')
        layer1.apply(s, comp(subgoals=[dict(id='milk', label='Milk', status='done')]), 2, 6)
        self.assertEqual(s['task_state']['subgoals'][0]['status'], 'done')
        layer1.apply(s, comp(active_task='cooking'), 3, 7)
        self.assertEqual(s['task_state'], dict(active_task='cooking', stage=None, subgoals=[], context_note=None))
        self.assertEqual([u['ui_id'] for u in s['active_ui_state']], ['note'])

    def test_subgoals_done_dismisses(self):
        s = layer1.empty()
        layer1.apply(s, comp([part('list', lifetime=dict(on_subgoals_done=True))], active_task='t', subgoals=[dict(id='a', label='A', status='pending')]), 1, 1)
        layer1.apply(s, comp(subgoals=[dict(id='a', label='A', status='done')]), 2, 2)
        self.assertEqual(s['active_ui_state'], [])

    def test_folded_in_the_order_of_moments_with_the_version_shown(self):
        # q2 is asked earlier in the recording than q1; q3 is q2 answered again (its version shown)
        c = conversation((1, 20, comp([part('b')]), None), (2, 10, comp([part('a')]), None), (3, 10, comp([part('a2')]), 2))
        tl = layer1.timeline(c)
        self.assertEqual(list(tl), [3, 1])
        self.assertEqual([u['ui_id'] for u in tl[1]['active_ui_state']], ['a2', 'b'])

    def test_before_is_causal_and_leaves_out_its_own_history(self):
        c = conversation((1, 10, comp([part('a')]), None), (2, 20, comp([part('b')]), None), (3, 30, comp([part('c')]), None))
        # q2 answered again (a new question made for it): it sees q1 only, never itself or what comes later
        new = dict(id=4, t=20, replay_for=2)
        self.assertEqual([u['ui_id'] for u in layer1.before(c, new)['active_ui_state']], ['a'])

    def test_the_request_after_a_proposal_settles_it(self):
        card = part('confirm', primitive='Control & Action Card', actions=[dict(label='Confirm'), dict(label='Cancel')])
        propose = dict(comp([card, part('note')]), action=dict(effect='Order beans', consequential=True, status='proposed'))
        s = layer1.empty()
        layer1.apply(s, propose, 1, 1)
        self.assertEqual(s['pending_action'], dict(effect='Order beans', status='proposed', ui_ids=['confirm']))
        layer1.apply(s, dict(comp(), action=dict(effect='Order beans', consequential=True, status='done')), 2, 2)
        self.assertIsNone(s['pending_action'])
        self.assertEqual([u['ui_id'] for u in s['active_ui_state']], ['note'])   # the card asking for it goes once it is done
        for then in (dict(effect='', consequential=False, status='none'), dict(effect='Timer 4 min', consequential=False, status='done')):
            s = layer1.empty(); layer1.apply(s, propose, 1, 1)
            layer1.apply(s, dict(comp(), action=then), 2, 2)                 # the user moved on: it lapses
            self.assertIsNone(s['pending_action'])
            self.assertEqual([u['ui_id'] for u in s['active_ui_state']], ['note'])
            self.assertTrue(s['log'][-1]['change'].startswith('lapsed'))

if __name__ == '__main__':
    unittest.main()
