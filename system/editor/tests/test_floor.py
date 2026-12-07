import json, sys, tempfile, unittest
from pathlib import Path
import numpy as np
from PIL import Image
sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'scripts'))
import floor

K = dict(width=320, height=240, fx=200., fy=200., cx=160., cy=120.)

def scene(height=1.5, wall_at=None):
    """A level floor height meters under a level camera (y down), and, when wall_at, a wall standing on it that far ahead, over the
    frame's left half: depth (axial meters) for each pixel."""
    v, u = np.mgrid[0:K['height'], 0:K['width']] + .5
    ray = (v-K['cy'])/K['fy']                                   # y / z along the pixel's ray
    z = np.where(ray > 1e-3, height/np.maximum(ray, 1e-3), 0.)  # the floor, below the horizon; nothing above it
    if wall_at: z = np.where((u < K['width']/2) & ((z == 0) | (z > wall_at)), wall_at, z)
    return np.clip(z, 0, 25)

def save(d, z, index=0):
    mm = np.round(z*1000).astype(np.uint16)
    rgb = np.stack([mm >> 8, mm & 255, np.zeros_like(mm)], -1).astype(np.uint8)
    (d/'depth').mkdir(exist_ok=True); Image.fromarray(rgb).save(d/'depth'/f'{index:06d}.png')
    (d/'session.json').write_text(json.dumps(dict(intrinsics=K)))

class GroundTest(unittest.TestCase):
    """The ground under the user on an RGB video (an apparatus, scripts/floor.py): its plane, from the frame's depth, and where in the
    frame it is seen, for Guidance laid on it (src/apparatus/rgb-2d/floor.mjs, tested in tests/floor-path.test.mjs)."""
    def setUp(self): floor._cache.clear()

    def test_a_level_floor_is_found_under_the_camera(self):
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp); save(d, scene(1.5))
            g = floor.plane(d, 0)
            self.assertAlmostEqual(g['height'], 1.5, delta=.05)
            self.assertLess(g['n'][1], -.99)                       # up is -y
            rows = g['walkable']
            self.assertEqual(len(rows), round(floor.GRID*K['height']/K['width']))
            self.assertTrue(all(c == '0' for c in rows[0]))        # above the horizon: no ground
            self.assertTrue(all(c == '1' for c in rows[-1]))       # at the feet: all ground

    def test_what_stands_on_the_floor_is_not_ground_seen(self):
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp); save(d, scene(1.5, wall_at=4.))
            g = floor.plane(d, 0)
            self.assertAlmostEqual(g['height'], 1.5, delta=.05)
            mid = g['walkable'][len(g['walkable'])//2 + 3]          # just under the horizon: the wall on the left, the floor on the right
            half = len(mid)//2
            self.assertEqual(mid[:half-1].count('1'), 0)
            self.assertGreater(mid[half+1:].count('1'), half*.8)

    def test_what_is_walked_on_from_the_segmentation(self):
        labels = ['wall', 'sky', 'grass', 'sidewalk ', 'road']
        cls = np.zeros((K['height'], K['width']), np.uint8)
        cls[K['height']//2:, :K['width']//3] = 2; cls[K['height']//2:, K['width']//3:2*K['width']//3] = 3; cls[K['height']//2:, 2*K['width']//3:] = 4
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp); save(d, scene(1.5))
            g = floor.plane(d, 0, (cls, labels))
            self.assertTrue(g['semantic']); self.assertAlmostEqual(g['height'], 1.5, delta=.05)
            row = g['walkable'][-1]; third = len(row)//3
            self.assertEqual(row[:third-1].count('1'), 0)                 # grass: ground, not walked on
            self.assertEqual(row[third+1:2*third-1], '1'*(third-2))        # the sidewalk
            self.assertEqual(row[2*third+1:].count('1'), 0)               # the road
            # a frame that shows nothing walked on: the ground seen goes by geometry alone
            g = floor.plane(d, 0, (np.where(cls == 3, 2, cls).astype(np.uint8), labels))
            self.assertTrue(all(c == '1' for c in g['walkable'][-1]))

    def test_steadied_over_the_frames_before_it_alone(self):
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp)
            for i, h in enumerate([1.44, 1.56, 1.47, 1.53, 2.4]): save(d, scene(h), i)
            g = floor.plane(d, 3, None)
            self.assertEqual(g['steadied'], 4); self.assertAlmostEqual(g['d'], 1.5, delta=.02)       # the noise averaged out
            self.assertEqual(floor.plane(d, 0, None)['steadied'], 1)                                    # nothing before it
            g = floor.plane(d, 4, None)                                                                  # the ground a step away: followed at once
            self.assertEqual(g['steadied'], 1); self.assertAlmostEqual(g['d'], 2.4, delta=.05)

    def test_no_depth_no_ground(self):
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp); save(d, np.zeros((K['height'], K['width'])))
            self.assertIsNone(floor.plane(d, 0))
            self.assertIsNone(floor.plane(d, 7))                  # no depth for that frame

if __name__ == '__main__': unittest.main()
