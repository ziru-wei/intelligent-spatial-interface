import json, subprocess, sys, tempfile, unittest
from pathlib import Path
from unittest import mock
sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'scripts'))
import recording_video as rv, video_frames

class SessionTest(unittest.TestCase):
    def test_segments_follow_one_another_on_the_clip_clock(self):
        sm = rv.session('Clip', [dict(source='a.mp4', start=10, end=12.5), dict(source='b.mp4', start=0, end=1)], 1280, 720)
        self.assertEqual(sm['kind'], 'rgb-video')
        self.assertEqual([s['at'] for s in sm['video']['segments']], [0, 2.5])
        self.assertEqual(sm['duration'], 3.5)
        self.assertEqual(len(sm['frames']), int(3.5*rv.FPS)+1)
        self.assertTrue(sm['intrinsics']['assumed'])
        self.assertNotIn('store', sm['video'])

    def test_a_store_is_kept_on_the_video(self):
        sm = rv.session('Clip', [dict(source='a.mp4', start=0, end=1)], 640, 480, store='elsewhere', source='import')
        self.assertEqual(sm['video']['store'], 'elsewhere'); self.assertEqual(sm['source'], 'import')

class SourceTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(); self.d = Path(self.tmp.name)/'take'; (self.d/'video').mkdir(parents=True)
        (self.d/'video'/'a.mp4').write_bytes(b'x'); (Path(self.tmp.name)/'outside.mp4').write_bytes(b'x')
    def tearDown(self): self.tmp.cleanup(); rv.STORES.pop('test', None)

    def sm(self, *sources, store=None):
        return rv.session('Clip', [dict(source=s, start=0, end=2) for s in sources], 640, 480, store=store)

    def test_a_file_in_the_recording(self):
        sm = self.sm('video/a.mp4')
        self.assertEqual(rv.source_path(self.d, sm, 'video/a.mp4'), (self.d/'video'/'a.mp4').resolve())
        self.assertEqual(rv.at(self.d, sm, 1.5)[1], 1.5)

    def test_only_sources_the_segments_name_and_never_outside(self):
        with self.assertRaises(ValueError): rv.source_path(self.d, self.sm('video/a.mp4'), 'video/b.mp4')
        with self.assertRaises(ValueError): rv.source_path(self.d, self.sm('../outside.mp4'), '../outside.mp4')

    def test_a_store_resolves_its_sources(self):
        target = Path(self.tmp.name)/'outside.mp4'
        rv.register('test', lambda name: target)
        self.assertEqual(rv.source_path(self.d, self.sm('raw.mp4', store='test'), 'raw.mp4'), target)
        with self.assertRaises(ValueError): rv.source_path(self.d, self.sm('raw.mp4', store='missing'), 'raw.mp4')

    def test_the_agent_frame_is_cut_at_the_segment_time(self):
        sm = rv.session('Clip', [dict(source='video/a.mp4', start=5, end=6), dict(source='video/a.mp4', start=20, end=22)], 640, 480)
        (self.d/'session.json').write_text(json.dumps(sm))
        ran = mock.Mock(return_value=subprocess.CompletedProcess([], 0, stdout=b'jpeg'))
        with mock.patch.object(rv, 'tool', return_value='ffmpeg'), mock.patch.object(subprocess, 'run', ran):
            self.assertEqual(video_frames.image(self.d, 15), (b'jpeg', 'image/jpeg'))   # t 1.5 s: the second segment, 0.5 s in
        self.assertIn('20.500', ran.call_args.args[0])

if __name__ == '__main__': unittest.main()
