import sys, tempfile, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'scripts'))
import agent_store as store

class EventLogTest(unittest.TestCase):
    """The platform keeps the session's event log (what the GenUI core folds memory from, src/genui/memory.mjs; tested in
    tests/memory.test.mjs): the answers shown, each with its IR as written, and the commands, kept as sent."""
    def _answered(self, d, c, t, composition, text='Q'):
        q = store.ask(d, c['id'], int(t*10), t, text); store.take_next(d)
        store.add_response(d, dict(question_id=q['id'], title='A', composition=composition)); store.finish(d, q['id'], None, 1)
        return q

    def test_answers_and_commands_in_their_session_only(self):
        ir = dict(action=dict(effect='Order beans', consequential=True, status='done'), components=[])
        with tempfile.TemporaryDirectory() as tmp, store.lock:
            d = Path(tmp); c = store.create(d); other = store.create(d)
            q = self._answered(d, c, 2, ir, 'Order the beans')
            with self.assertRaises(ValueError): store.add_command(d, c['id'], 30, dict(op='drag', ui_id='order', action='Confirm', t=3))
            with self.assertRaises(ValueError): store.add_command(d, c['id'], 30, dict(op='press', ui_id='order', kind='confirm', t=-1))
            with self.assertRaises(ValueError): store.add_command(d, c['id'], 30, dict(op='press', ui_id='order', action='Confirm', t=3.0))
            store.add_command(d, c['id'], 30, dict(op='press', ui_id='order', kind='confirm', t=3.0))
            log = store.event_log(store.read(d, c['id']))
            self.assertEqual(log['answers'], [dict(id=q['id'], question_id=q['id'], t=2.0, query='Order the beans', ir=ir)])   # as written
            self.assertEqual(log['commands'], [dict(id=1, op='press', ui_id='order', kind='confirm', n=0, target='part', t=3.0)])
            self.assertEqual(store.event_log(store.read(d, other['id']))['commands'], [])   # another session knows nothing of it
            store.delete_event(d, c['id'], 1)
            self.assertEqual(store.event_log(store.read(d, c['id']))['commands'], [])

class SessionDeletionTest(unittest.TestCase):
    def test_delete_running_session_preserves_others_and_rejects_late_answer(self):
        with tempfile.TemporaryDirectory() as tmp, store.lock:
            d = Path(tmp)
            first = store.create(d, 'Keep')
            second = store.create(d, 'Delete')
            q = store.ask(d, second['id'], 0, 0, 'Question')
            store.take_next(d)
            store.editor_state[str(d)] = dict(conversation=second['id'])
            result = store.delete_conversation(d, second['id'])
            self.assertEqual(result['conversation'], first['id'])
            self.assertFalse((store.folder(d)/f"{second['id']}.json").exists())
            self.assertEqual(store.editor_state[str(d)]['conversation'], first['id'])
            fresh = store.ask(d, first['id'], 0, 0, 'New question')
            self.assertGreater(fresh['id'], q['id'])
            with self.assertRaises(ValueError): store.add_response(d, dict(question_id=q['id'], title='Late answer'))
            self.assertEqual(store.read(d, first['id'])['responses'], [])

    def test_last_session_becomes_empty_session_and_invalid_id_is_rejected(self):
        with tempfile.TemporaryDirectory() as tmp, store.lock:
            d = Path(tmp); c = store.create(d)
            store.ask(d, c['id'], 0, 0, 'Old question')
            result = store.delete_conversation(d, c['id'])
            self.assertNotEqual(result['conversation'], c['id'])
            current = store.read(d, result['conversation'])
            self.assertEqual(current['questions'], [])
            self.assertEqual(current['responses'], [])
            self.assertEqual(len(store._all(d)), 1)
            with self.assertRaises(ValueError): store.delete_conversation(d, '../../escape')

class AnswerTest(unittest.TestCase):
    def test_an_answer_is_plain_text_and_finishing_without_one_fails_the_question(self):
        with tempfile.TemporaryDirectory() as tmp, store.lock:
            d=Path(tmp);c=store.create(d);q=store.ask(d,c['id'],0,0,'What is this?')
            self.assertEqual(store.take_next(d)['id'],q['id'])
            with self.assertRaises(ValueError): store.add_response(d,dict(question_id=q['id']))
            r=store.add_response(d,dict(question_id=q['id'],title='A poster',body='About the lab.',part='ui',weather={}))
            self.assertEqual({k:r[k] for k in ('title','body','question_id')},dict(title='A poster',body='About the lab.',question_id=q['id']))
            self.assertNotIn('weather',r)
            self.assertEqual(store.finish(d,q['id'],'Done')['status'],'answered')
            q2=store.ask(d,c['id'],0,0,'And that?');store.take_next(d)
            self.assertEqual(store.finish(d,q2['id'],'Gemini timed out.')['status'],'failed')

    def test_a_question_being_typed_is_not_taken_until_it_is_asked(self):
        with tempfile.TemporaryDirectory() as tmp, store.lock:
            d=Path(tmp);c=store.create(d);q=store.draft(d,c['id'],None,0,1.0,'what is')
            self.assertIsNone(store.take_next(d))
            store.finalize(d,c['id'],q['id'],'what is this')
            taken=store.take_next(d);self.assertEqual((taken['id'],taken['status'],taken['trace']),(q['id'],'running',[]))

class DraftTest(unittest.TestCase):
    def test_a_question_is_named_by_its_day_and_number(self):
        with tempfile.TemporaryDirectory() as tmp, store.lock:
            d=Path(tmp);c=store.create(d);a=store.draft(d,c['id'],None,0,1.5,'one');b=store.ask(d,c['id'],0,1.5,'two')
            day=__import__('datetime').datetime.now().strftime('%m%d')
            self.assertEqual((a['label'],b['label']),(f'q-{day}-1',f'q-{day}-2'))
            store.delete_question(d,c['id'],b['id'])
            self.assertEqual(store.ask(d,c['id'],0,1.5,'three')['label'],f'q-{day}-3')   # a deleted question's name is not given again

    def test_a_deleted_questions_id_is_never_given_again(self):
        with tempfile.TemporaryDirectory() as tmp, store.lock:
            d=Path(tmp);c=store.create(d);a=store.draft(d,c['id'],None,0,1.5,'one');b=store.draft(d,c['id'],None,0,1.5,'two')
            store.delete_question(d,c['id'],b['id'])
            self.assertGreater(store.draft(d,c['id'],None,0,1.5,'three')['id'],b['id'])   # its recording, named by its id, is not another's

class SessionNamesTest(unittest.TestCase):
    def test_a_session_is_named_for_its_first_question_and_time_until_the_user_names_it(self):
        import time
        from datetime import datetime
        with tempfile.TemporaryDirectory() as tmp, store.lock:
            d = Path(tmp); c = store.create(d); stamp = datetime.fromtimestamp(c['created']).strftime('%m-%d %H:%M')
            self.assertEqual(store.read(d, c['id'])['name'], stamp)
            store.ask(d, c['id'], 0, 0, "What's the weather like this weekend at the lab?")
            self.assertEqual(store.read(d, c['id'])['name'], f"What's the weather like… · {stamp}")
            store.ask(d, c['id'], 0, 0, 'And tomorrow?')
            self.assertTrue(store.read(d, c['id'])['name'].startswith("What's the weather"))
            store.rename(d, c['id'], 'Lab weather')
            store.ask(d, c['id'], 0, 0, 'Umbrella?')
            self.assertEqual(store.read(d, c['id'])['name'], 'Lab weather')   # the user's name stays
            self.assertEqual(store.auto_name(dict(created=c['created'], questions=[dict(text='Hi?')])), f'Hi · {stamp}')

class ReplayHistoryTest(unittest.TestCase):
    def _answered(self, d, cid, text):
        q = store.ask(d, cid, 0, 0, text); store.take_next(d)
        c = store.read(d, cid); next(x for x in c['questions'] if x['id'] == q['id'])['status'] = 'answered'
        c['responses'].append(dict(id=len(c['responses'])+1, question_id=q['id'], part='text', title=text)); store._write(d, c); return q['id']

    def test_a_question_answered_again_keeps_every_answer_and_shows_the_pinned_else_the_newest(self):
        with tempfile.TemporaryDirectory() as tmp, store.lock:
            d = Path(tmp); c = store.create(d)
            a = self._answered(d, c['id'], 'one'); b = self._answered(d, c['id'], 'two'); e = self._answered(d, c['id'], 'three')
            x = store.read(d, c['id']); x['questions'][1].update(gallery=dict(name='two', category='Asked'), audio=dict(file='agent/audio/2.wav', at=0)); store._write(d, x)
            pending = store.ask(d, c['id'], 0, 0, 'two again')
            with self.assertRaisesRegex(ValueError, 'answered'): store.replay_question(d, c['id'], b, pending['id'])
            x = store.read(d, c['id']); next(q for q in x['questions'] if q['id'] == pending['id'])['status'] = 'answered'
            x['responses'].append(dict(id=9, question_id=pending['id'], part='text', title='two, again')); store._write(d, x)
            store.replay_question(d, c['id'], b, pending['id'])
            x = store.read(d, c['id'])
            self.assertEqual(next(q for q in x['questions'] if q['id'] == pending['id'])['replay_of'], b)   # the answer as first given is kept
            self.assertIn(b, [r['question_id'] for r in x['responses']])
            self.assertTrue(store.listing(d)[0]['rerun'])
            st = store.status(d, c['id'])
            self.assertEqual([q['id'] for q in st['questions']], [a, pending['id'], e])                    # one per question: the newest
            two = st['questions'][1]
            self.assertEqual((two['root'], two['gallery']['name'], two['audio']['file']), (b, 'two', 'agent/audio/2.wav'))   # the question's input and tag
            self.assertEqual([(h['id'], h['how'], h['shown']) for h in two['history']], [(b, 'original', False), (pending['id'], 'replay-audio', True)])
            self.assertEqual(sorted(r['title'] for r in st['responses']), ['one', 'three', 'two, again'])
            store.pin(d, c['id'], b)                                                                    # pinned: the first answer shown
            self.assertEqual(store.status(d, c['id'])['questions'][1]['id'], b)
            store.pin(d, c['id'], b); self.assertEqual(store.status(d, c['id'])['questions'][1]['id'], pending['id'])
            store.view(d, c['id'], b); self.assertEqual(store.status(d, c['id'])['questions'][1]['id'], b)   # looked at in the history
            store.view(d, c['id'], None, b); self.assertEqual(store.status(d, c['id'])['questions'][1]['id'], pending['id'])
            store.delete_question(d, c['id'], b)                                                       # the original goes: the other is the question
            x = store.read(d, c['id']); heir = next(q for q in x['questions'] if q['id'] == pending['id'])
            self.assertNotIn('replay_of', heir); self.assertEqual((heir['gallery']['name'], heir['audio']['file']), ('two', 'agent/audio/2.wav'))
            self.assertFalse(store.listing(d)[0]['rerun'])
            self.assertGreater(store.ask(d, c['id'], 0, 0, 'later')['id'], b)   # its id is never given again
            store.delete_question(d, c['id'], pending['id'], whole=True)
            self.assertNotIn(pending['id'], [q['id'] for q in store.read(d, c['id'])['questions']])

    def test_a_spoken_question_keeps_how_speech_to_text_heard_it(self):
        with tempfile.TemporaryDirectory() as tmp, store.lock:
            d = Path(tmp); c = store.create(d); q = store.ask(d, c['id'], 0, 0, 'hi')
            wav = b'RIFF'+b'\0'*4+b'WAVE'+b'\0'*16+(32000).to_bytes(4, 'little')+b'\0'*20
            a = store.set_audio(d, q['id'], wav, q['created']*1000, asr=dict(split='meaning', fillers='removed', other='x'))
            self.assertEqual(a['asr'], dict(split='meaning', fillers='removed'))

class ReplayNamesTest(unittest.TestCase):
    def test_how_a_version_was_made_is_named_replay_audio_text_or_text_batch_and_the_earlier_names_still_read(self):
        import versions
        self.assertEqual([versions.how(q) for q in [dict(id=1), dict(id=2, replay_of=1, how='rerun'), dict(id=3, replay_of=1, how='live replay'),
                                                    dict(id=4, replay_of=1, how='gallery'), dict(id=5, replay_of=1, how='replay-text')]],
                         ['original', 'replay-audio', 'replay-text', 'replay-text-batch', 'replay-text'])

class SameWordsTest(unittest.TestCase):
    def test_a_revision_with_the_same_words_is_kept_and_marked_same(self):
        self.assertEqual(store.normalize("Um, what's the weather?  This week."), store.normalize("what's the weather this week"))
        self.assertNotEqual(store.normalize('put the TV on HDMI 1'), store.normalize('put the TV on HDMI 3'))
        self.assertNotEqual(store.normalize('send it to Alice'), store.normalize('send it to Alex'))
        with tempfile.TemporaryDirectory() as tmp, store.lock:
            d = Path(tmp); c = store.create(d)
            q = store.draft(d, c['id'], None, 0, 1.0, "what's the weather this week")
            r = store.draft(d, c['id'], q['id'], 0, 1.2, "What's the weather? This week.")          # the second pass: punctuated
            self.assertEqual((r['rev'], r['text']), (q['rev'], "What's the weather? This week."))   # kept, the revision number unchanged
            r = store.draft(d, c['id'], q['id'], 0, 1.4, "What's the weather? This week.", pause=True)   # its first pause: a revision
            self.assertEqual(r['rev'], q['rev']+1)
            r2 = store.draft(d, c['id'], q['id'], 0, 1.6, "Um, what's the weather? This week.", pause=True)
            self.assertEqual(r2['rev'], r['rev'])
            r3 = store.draft(d, c['id'], q['id'], 0, 1.8, "What's the weather? Next week.")
            self.assertEqual(r3['rev'], r['rev']+1)
            self.assertTrue(store.read(d, c['id'])['questions'][0]['revisions'][1]['same'])

class VersionClockTest(unittest.TestCase):
    def test_a_version_plays_on_its_questions_clock(self):
        with tempfile.TemporaryDirectory() as tmp, store.lock:
            d = Path(tmp); c = store.create(d)
            q = store.draft(d, c['id'], None, 0, 1.0, 'what'); store.draft(d, c['id'], q['id'], 0, 3.0, 'what is it')
            x = store.read(d, c['id']); x['questions'][0]['status'] = 'answered'; v = dict(x['questions'][0], id=99, replay_of=q['id'], how='replay-text', revisions=[dict(r, t=3.0) for r in x['questions'][0]['revisions']]); x['questions'].append(v); store._write(d, x)
            shown = store.status(d, c['id'])['questions'][0]
            self.assertEqual(shown['id'], 99); self.assertEqual([p['t'] for p in shown['clock']], [1.0, 3.0])

class UtterancesTest(unittest.TestCase):
    def test_a_spoken_draft_keeps_its_newest_utterances_a_typed_one_none(self):
        with tempfile.TemporaryDirectory() as tmp, store.lock:
            d = Path(tmp); c = store.create(d); U = [dict(text='What is the weather?', definite=True, start=0, end=900), dict(text='This week', definite=False, start=1500, end=2100)]
            q = store.draft(d, c['id'], None, 0, 1.0, 'What is the weather? This week', utterances=U)
            self.assertEqual([u['text'] for u in q['utterances']], ['What is the weather?', 'This week'])
            q = store.draft(d, c['id'], q['id'], 0, 1.2, 'What is the weather? This week.', utterances=[U[0], dict(U[1], text='This week.', definite=True)])   # same words: kept, utterances new
            self.assertTrue(q['utterances'][1]['definite'])
            q = store.draft(d, c['id'], q['id'], 0, 1.4, 'What is the weather? This week. Thanks')   # typed on: none
            self.assertNotIn('utterances', q)

class DiscardDraftTest(unittest.TestCase):
    def test_a_discarded_draft_leaves_no_trace(self):
        with tempfile.TemporaryDirectory() as tmp, store.lock:
            d = Path(tmp); c = store.create(d)
            q = store.draft(d, c['id'], None, 0, 1.0, 'turn on the lamp and')
            store.add_response(d, dict(question_id=q['id'], title='Lamp', body='preview'))
            store.delete_question(d, c['id'], q['id'])                                    # ⊘: /api/agent/drafts/cancel
            x = store.read(d, c['id'])
            self.assertEqual((x['questions'], x['responses']), ([], []))

class ReplayAudioRecordingTest(unittest.TestCase):
    def test_a_replay_audio_version_refers_to_its_questions_recording(self):
        with tempfile.TemporaryDirectory() as tmp, store.lock:
            d = Path(tmp); c = store.create(d); wav = b'RIFF' + b'\0'*4 + b'WAVEfmt ' + b'\0'*16 + b'data' + b'\0'*3204
            a = store.draft(d, c['id'], None, 0, 1.0, 'what is this'); store.set_audio(d, a['id'], wav, a['created']*1000-600, asr={'split': 'silence', 'compute': 'final'})
            b = store.draft(d, c['id'], None, 0, 1.0, 'what is this')
            kept = store.set_audio(d, b['id'], b'', b['created']*1000-600, asr={'split': 'silence'}, of=a['id'])
            self.assertEqual(kept['file'], store.read(d, c['id'])['questions'][0]['audio']['file'])            # the same file, not a copy
            self.assertFalse((d/'agent'/'audio'/f"{b['id']}.wav").exists())
            self.assertEqual(store.read(d, c['id'])['questions'][0]['audio']['asr']['compute'], 'final')

class BridgeHolderTest(unittest.TestCase):
    def test_a_claim_is_a_live_bridges_only_and_a_stale_servers_bridge_is_stopped(self):
        import json, subprocess, server
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp)/'atlas'/'scenarios'/'r'; (d/'agent').mkdir(parents=True)
            other = subprocess.Popen(['sleep', '30'])                                                  # alive, but not a bridge (a pid given again)
            try:
                (d/'agent'/'.bridge.pid').write_text(json.dumps({'pid': other.pid, 'by': 'server'}))
                self.assertIsNone(server.bridge_holder(d))
                self.assertEqual(server.stop_stale_bridges(Path(tmp)), []); self.assertIsNone(other.poll())   # never a process that is not a bridge
                self.assertFalse((d/'agent'/'.bridge.pid').exists())                                    # its stale claim is cleared
            finally: other.kill()

if __name__ == '__main__': unittest.main()
