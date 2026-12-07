import json, sys, tempfile, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'scripts'))
import segment

class TrackTest(unittest.TestCase):
    def test_a_replay_only_reads_a_track_made_with_its_answer(self):
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp); box = [.1, .1, .2, .2]
            self.assertEqual(segment.track(d, 3, box, 5)['status'], 'none')   # none made then: none made now
            f = d/'agent'/'sam'/f'track-{segment._key(3, box)}-5.json'; f.parent.mkdir(parents=True); f.write_text(json.dumps([{'box': box}]))
            self.assertEqual(segment.track(d, 3, box, 5), dict(status='ready', frames=[{'box': box}]))

if __name__ == '__main__': unittest.main()

class TurnsTest(unittest.TestCase):
    def test_an_answers_outlines_go_before_tracks_and_depth_waiting(self):
        import threading, time
        turns, order = segment._Turns(), []
        def use(name, first=False, hold=.15):
            with (turns.first() if first else turns): order.append(name); time.sleep(hold)
        busy = threading.Thread(target=use, args=('track', False, .3)); busy.start(); time.sleep(.05)
        waiting = [threading.Thread(target=use, args=(n,)) for n in ('depth', 'track 2')]
        for t in waiting: t.start()
        time.sleep(.05); answer = threading.Thread(target=use, args=('outline', True)); answer.start()
        for t in [busy, answer, *waiting]: t.join()
        self.assertEqual(order[:2], ['track', 'outline'])

class PiecesTest(unittest.TestCase):
    def test_a_long_track_is_asked_in_pieces_each_from_the_box_the_last_ended_on(self):
        asked = []
        def ask(req):
            asked.append((len(req['frames']), req['box'])); n = len(req['frames'])
            return dict(track=[dict(box=[len(asked), 0, 1, 1], contour=[]) for _ in range(n)])
        paths = [f'{i}.jpg' for i in range(40)]
        out = segment.track_in_pieces(paths, [0, 0, .5, .5], ask)
        self.assertEqual([n for n, _ in asked], [16, 16, 10])
        self.assertEqual(asked[1][1], [1, 0, 1, 1])   # the second piece starts from the first's last box
        self.assertTrue(all(e is not None for e in out)); self.assertEqual(out[15]['box'][0], 1)   # an overlap keeps the earlier piece's

    def test_a_track_ends_where_the_thing_leaves_the_view(self):
        def ask(req): return dict(track=[dict(box=[0, 0, 1, 1])]*(len(req['frames'])-1)+[None])
        out = segment.track_in_pieces([f'{i}' for i in range(40)], [0, 0, 1, 1], ask)
        self.assertEqual(sum(e is not None for e in out), 15)
