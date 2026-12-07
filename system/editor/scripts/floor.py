"""The ground under the user on an RGB-only recording (Stage 1 apparatus, not the core): from a frame's depth (scripts/depth.py, metric,
estimated) and, once worked out, what each pixel is (scripts/semantic.py: ADE20K's classes), the ground plane in the camera's frame. Guidance is then drawn on it in 3D (a path along the ground, in perspective) instead of as a flat arrow.
No pose is known on such a video, so the plane is found again for each frame drawn: the path is the camera's, ahead along the ground.

Camera frame: x right, y down, z forward (OpenCV), meters. The plane: n . p + d = 0, n of unit length pointing up (n_y < 0), so a
point on the ground has n . p = -d, and d is the camera's height above it.

  plane(d, index, semantic=...) -> {n, d, height, inliers, points, frame, steadied, walkable, semantic} | None   (None: no ground found)

The plane is fitted on the pixels that are ground (GROUND: floor, road, grass, ...), else, with no segmentation or too little ground in
it, on the frame's lowest part. walkable: where the ground is seen in the frame, a coarse grid (rows top to bottom, '1' a cell of
ground) of the pixels whose point lies on the plane, facing up as it does: what stands on the ground in front of it (a shelf, a wall, a
car) is not, so a path laid on the plane stops where it would run under them. With the segmentation it is also what a person walks
on (WALK: a floor, a sidewalk, a path; not the road or the grass beside them), unless the frame shows none of that. semantic: whether
the segmentation was used (false: geometry alone)."""
import json
from pathlib import Path
import numpy as np
from PIL import Image

UP_MIN = .8         # how upright the ground's normal must be (cos of its tilt from the camera's up, the camera held roughly level)
TOLERANCE = .06     # m: a point this near the plane is on it
ITERATIONS = 200
BOTTOM = .45        # with no mask, the ground is looked for in the frame's lowest part
GRID = 48           # walkable's columns (its rows by the frame's aspect)
NEAR = .12          # on the ground in walkable: within TOLERANCE or this fraction of the point's distance (depth is coarser far away)
FACING = 30         # degrees: in walkable, how far a surface's normal may lean from the plane's
GROUND = ('floor', 'rug', 'road', 'sidewalk', 'path', 'dirt track', 'runway', 'grass', 'earth', 'field', 'sand', 'land')
WALK = ('floor', 'rug', 'sidewalk', 'path', 'dirt track')
STEADY = 4          # frames the plane is steadied over: this one and those just before it (0.3 s at 10 fps)
OFF = 6             # degrees: a frame before whose plane leans further than this from this frame's is left out (the user turned)
OFF_D = .15         # ... or whose height differs by more than this share
ENOUGH = .02        # a share of the frame under which a class set is too little to go by
_cache = {}

def session(d): return json.loads((Path(d)/'session.json').read_text())

def depth_m(d, index):
    """The frame's depth in meters (H x W, 0 where unknown), as scripts/depth.py wrote it."""
    f = Path(d)/'depth'/f'{int(index):06d}.png'
    if not f.is_file(): return None
    rgb = np.asarray(Image.open(f).convert('RGB'), np.uint16)
    return ((rgb[..., 0] << 8) | rgb[..., 1]).astype(np.float32)/1000

def points(depth, K, mask=None, step=4):
    """Camera-frame points of the depth's pixels (every step-th), where mask (the depth's size, bool) says, else the lowest part."""
    H, W = depth.shape; s = W/K['width']
    fx, fy, cx, cy = K['fx']*s, K['fy']*s, K['cx']*s, K['cy']*s
    v, u = np.mgrid[0:H:step, 0:W:step]
    z = depth[v, u]; keep = (z > .2) & (z < 30)
    keep &= mask[v, u] if mask is not None else v >= H*(1-BOTTOM)
    u, v, z = u[keep], v[keep], z[keep]
    return np.stack([(u-cx)*z/fx, (v-cy)*z/fy, z], 1)

# n . p for each point, written out: numpy's matmul on this machine's BLAS warns falsely on such small products
dot = lambda P, n: P[:, 0]*n[0] + P[:, 1]*n[1] + P[:, 2]*n[2]

def fit(P, seed=0):
    """RANSAC: the plane most points lie on whose normal is upright. (n, d, inlier fraction) or None."""
    if len(P) < 50: return None
    P = P.astype(np.float64); rng = np.random.default_rng(seed); best = None
    for _ in range(ITERATIONS):
        a, b, c = P[rng.choice(len(P), 3, replace=False)]
        n = np.cross(b-a, c-a); l = np.linalg.norm(n)
        if l < 1e-9: continue
        n /= l
        if n[1] > 0: n = -n
        if -n[1] < UP_MIN: continue
        d = -float((n*a).sum()); inl = np.abs(dot(P, n) + d) < TOLERANCE
        if best is None or inl.sum() > best[2].sum(): best = (n, d, inl)
    if best is None: return None
    Q = P[best[2]]; c = Q.mean(0); _, _, vt = np.linalg.svd(Q-c); n = vt[2]   # refined on its inliers
    if n[1] > 0: n = -n
    return n, -float((n*c).sum()), float(best[2].mean())

def walkable(depth, K, n, dd, mask=None):
    """The grid of cells where the ground is seen: most of a cell's known pixels face up as the plane does (their surface's normal, from
    the depth around them, within FACING of the plane's) and lie near it (within NEAR of their distance: far away a monocular depth bends
    the ground up a little, while a shelf or a table stands well off it), and are in mask, when given."""
    H, W = depth.shape; s = W/K['width']; k = 4
    h, w = H//k, W//k                                                        # a smoother, smaller depth: k x k blocks
    z = depth[:h*k, :w*k].reshape(h, k, w, k).astype(np.float64)
    known = (z > .2).all((1, 3)) & (z < 30).all((1, 3)); z = z.mean((1, 3))
    fx, fy, cx, cy = K['fx']*s/k, K['fy']*s/k, K['cx']*s/k, K['cy']*s/k
    v, u = np.mgrid[0:h, 0:w] + .5
    P = np.stack([(u-cx)*z/fx, (v-cy)*z/fy, z], -1)
    N = np.cross(np.gradient(P, axis=0), np.gradient(P, axis=1))           # the surface's normal (one-sided at the frame's edges)
    L = np.linalg.norm(N, axis=-1); ok = L > 1e-9
    facing = np.zeros((h, w), bool)
    facing[ok] = np.abs((N[ok]*np.asarray(n)).sum(-1))/L[ok] > np.cos(np.radians(FACING))
    near = np.abs(P[..., 0]*n[0] + P[..., 1]*n[1] + P[..., 2]*n[2] + dd) < np.maximum(TOLERANCE, NEAR*z)
    on = facing & near & known
    if mask is not None: on &= mask[:h*k:k, :w*k:k]
    cols = GRID; rows = max(1, round(GRID*H/W)); out = []
    for r in range(rows):
        y0, y1 = r*h//rows, (r+1)*h//rows; row = ''
        for c in range(cols):
            x0, x1 = c*w//cols, (c+1)*w//cols; m = known[y0:y1, x0:x1].sum()
            row += '1' if m and on[y0:y1, x0:x1].sum() >= .5*m else '0'
        out.append(row)
    return out

def masks(classes, labels, shape):
    """From a class map and its labels, at the depth's size (nearest): (ground, walk), each None when the frame shows too little of it."""
    H, W = shape; h, w = classes.shape
    c = classes[(np.arange(H)*h//H)[:, None], (np.arange(W)*w//W)[None, :]]
    ids = lambda names: [i for i, l in enumerate(labels) if l.strip() in names]
    out = []
    for names in (GROUND, WALK):
        m = np.isin(c, ids(names)); out.append(m if m.mean() >= ENOUGH else None)
    return tuple(out)

def _semantic(d, index, semantic=...):
    if semantic is ...:
        import semantic as sem
        semantic = sem.classes(d, index)
    return semantic

def _own(d, index, semantic=...):
    """The frame's own plane: (n, d, inlier share, points, depth, walk mask) or None, kept."""
    semantic = _semantic(d, index, semantic)
    key = ('own', str(d), int(index), None if semantic is None else hash(semantic[0].tobytes()))
    if key in _cache: return _cache[key]
    depth = depth_m(d, index); out = None
    if depth is not None:
        ground, walk = masks(semantic[0], semantic[1], depth.shape) if semantic is not None else (None, None)
        P = points(depth, session(d)['intrinsics'], ground); f = fit(P)
        if f and -f[0][1] >= UP_MIN and f[1] > .3: out = (np.asarray(f[0], np.float64), f[1], f[2], len(P), walk, semantic is not None)
    _cache[key] = out
    return out

def plane(d, index, semantic=...):
    """semantic: (class map, labels) for this frame, None for geometry alone, or (by default) the frame's from scripts/semantic.py
    when worked out. The plane is steadied over the frame and the STEADY - 1 before it (only what came before, as live): their
    normals and heights averaged, those far off the frame's own left out, so the estimate's noise from frame to frame does not shake
    the path drawn on it, while the ground a step away (the camera bobbing as the user walks) is still followed."""
    semantic = _semantic(d, index, semantic)
    key = (str(d), int(index), None if semantic is None else hash(semantic[0].tobytes()))
    if key in _cache: return _cache[key]
    own = _own(d, index, semantic); out = None
    if own is not None:
        n0, d0, frac, count, walk, used = own
        near = [own] + [o for o in (_own(d, j) for j in range(max(0, index-STEADY+1), index)) if o is not None
                        and float((o[0]*n0).sum()) > np.cos(np.radians(OFF)) and abs(o[1]-d0) < OFF_D*d0]
        n = np.mean([o[0] for o in near], 0); n /= np.linalg.norm(n); dd = float(np.mean([o[1] for o in near]))
        depth = depth_m(d, index); K = session(d)['intrinsics']
        out = dict(n=[round(float(x), 4) for x in n], d=round(dd, 3), height=round(dd, 3), inliers=round(frac, 3), points=count, frame=int(index),
                   steadied=len(near), walkable=walkable(depth, K, n, dd, walk), semantic=used)
    _cache[key] = out
    return out
