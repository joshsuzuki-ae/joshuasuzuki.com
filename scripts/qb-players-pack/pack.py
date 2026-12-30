"""Packs rigged GLBs into qb/gfx/players/assets/players.bin."""
import os, io, json, gzip, struct, subprocess, tempfile, math, re, shutil
import numpy as np, cv2
from PIL import Image
import scipy.sparse as sp
from scipy.ndimage import distance_transform_edt
from scipy.spatial import cKDTree
import digits, hooks
from rig import prig

HERE = os.path.dirname(os.path.abspath(__file__))

rig = prig.Rig()
SKIN_MEAN = np.array(prig.SKIN_MEAN)
HAIR0 = 0.06  # facial hair is stored at this gray; the shader recolors it
LUM = np.array([0.2126, 0.7152, 0.0722])

K_GEAR, K_JERSEY, K_SOCK, K_SKIN, K_ARM, K_COLOR, K_HAIR = range(7)
DRIVERS = ['none', 'bulk', 'belly', 'thigh', 'hip_l', 'hip_r', 'knee_l', 'knee_r', 'arm_l', 'arm_r']
CLOTH = re.compile(r'^(jersey|trim|pants|socks|sleeves|towel)')
NOCAST = {'eyes', 'brows', 'metal', 'hardware', 'facemask', 'visor', 'mouthguard', 'laces'}
MAXM = 5
PER_VERTEX = ('P', 'N', 'UV', 'D', 'seat', 'fing')
FINGERS = 254  # a vertex moved by finger bones keeps their weights in one entry of the morph table

def lin(a): return np.where(a <= 0.04045, a / 12.92, ((a + 0.055) / 1.055) ** 2.4)
def srgb(c):
    c = np.clip(c, 0, 1); return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)
def img(b, mode='RGB'):
    if isinstance(b, np.ndarray): return b
    im = Image.open(io.BytesIO(b) if isinstance(b, (bytes, bytearray)) else b)
    return np.asarray(im.convert(mode)).astype(np.float32) / 255
def ss(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)
def unit(v): return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)
def rs(a, w, h):
    if a.shape[1] == w and a.shape[0] == h: return a
    a = np.asarray(a, np.float32)
    return cv2.resize(a, (w, h), interpolation=cv2.INTER_AREA if w < a.shape[1] else cv2.INTER_CUBIC).clip(0, 1)

# ------------------------------------------------------------------ source model
class Src:
    def __init__(self, path=None, name=None):
        self.name = name or os.path.basename(path)
        self.cache = {}; self.mats = {}; self.prims = []; self.ims = []; self.ex = {}
        if path:
            self.mats, self.prims, self.ims, self.ex = prig.read(path)
            g = prig.Glb(path)
            self.ex = {**g.j.get('scenes', [{}])[0].get('extras', {}), **self.ex}
            for p in self.prims: prep(p)
    def im(self, i):
        if i is None: return None
        if isinstance(i, dict): i = i['index']
        if i < 0: return None
        if i not in self.cache: self.cache[i] = img(self.ims[i])
        return self.cache[i]
    def image(self, a):
        """Adds an image (float array, 0..1, sRGB for color) and returns its index."""
        i = max([len(self.ims) - 1, *self.cache]) + 1; self.cache[i] = np.asarray(a, np.float32); return i

def material(src, name, slot=None, base=None, nrm=None, orm=None, mask=None, trims=None, rough=1.0, metal=0.0, col=(1, 1, 1), **ex):
    """Adds a material to src. Maps are float arrays or indices from src.image()."""
    ix = lambda a: a if isinstance(a, (int, np.integer)) else src.image(a)
    pbr = dict(baseColorFactor=[*map(float, col), 1.0], roughnessFactor=rough, metallicFactor=metal)
    m = dict(name=name, pbrMetallicRoughness=pbr, extras=dict(slot=slot or name.split('@')[0], **ex))
    if base is not None: pbr['baseColorTexture'] = dict(index=int(ix(base)))
    if orm is not None: pbr['metallicRoughnessTexture'] = dict(index=int(ix(orm)))
    if nrm is not None: m['normalTexture'] = dict(index=int(ix(nrm)))
    if mask is not None: m['extras'].update(mask=int(ix(mask)), trims=trims or {})
    src.mats[name] = m; return name

def prim(mat, P, I, D, UV=None, N=None, part='body', **kw):
    """A new primitive. D: dense (n, 28) bone weights. Missing mid and far lists are generated."""
    P = np.asarray(P, float); I = np.asarray(I, int).reshape(-1, 3)
    p = dict(mat=mat, P=P, N=vnormals(P, I) if N is None else N, UV=UV, D=np.asarray(D, np.float32), I=I, mid=None, far=None, part=part)
    p.update(kw); return prep(p)

def weights_from(prims, P, k=8):
    """Bone weights at points P taken from the nearest points of other primitives."""
    Q = np.concatenate([p['P'] for p in prims]); D = np.concatenate([p['D'] for p in prims])
    dist, nn = cKDTree(Q).query(P, k=k); w = 1 / (dist + 0.01) ** 2; w /= w.sum(1, keepdims=True)
    return (D[nn] * w[..., None]).sum(1)

def morphs_from(prims, P, k=8):
    """Morph deltas at points P taken from the nearest points of other primitives."""
    Q = np.concatenate([p['P'] for p in prims]); dist, nn = cKDTree(Q).query(P, k=k)
    w = 1 / (dist + 0.01) ** 2; w /= w.sum(1, keepdims=True); out = {}
    for name in sorted({n for p in prims for n in p['morphs']}):
        X = np.concatenate([p['morphs'][name][0] if name in p['morphs'] else np.zeros_like(p['P']) for p in prims])
        out[name] = ((X[nn] * w[..., None]).sum(1), None)
    return out

def bake(prims, vals, w, h):
    """Rasterizes per-vertex values (one (n, c) array per primitive) into UV space.
    Returns the filled (h, w, c) map and the covered mask."""
    c = np.asarray(vals[0]).reshape(len(vals[0]), -1).shape[1]
    out = np.zeros((h, w, c), np.float32); m = np.zeros((h, w), bool)
    for p, v in zip(prims, vals):
        v = np.asarray(v, np.float32).reshape(len(p['P']), c); U = p['UV'] * [w, h] - 0.5
        for t in p['I']:
            (ax, ay), (bx, by), (cx, cy) = U[t]
            x0, x1 = max(int(np.floor(min(ax, bx, cx))), 0), min(int(np.ceil(max(ax, bx, cx))), w - 1)
            y0, y1 = max(int(np.floor(min(ay, by, cy))), 0), min(int(np.ceil(max(ay, by, cy))), h - 1)
            d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
            if x1 < x0 or y1 < y0 or abs(d) < 1e-9: continue
            X, Y = np.meshgrid(np.arange(x0, x1 + 1), np.arange(y0, y1 + 1))
            l0 = ((by - cy) * (X - cx) + (cx - bx) * (Y - cy)) / d; l1 = ((cy - ay) * (X - cx) + (ax - cx) * (Y - cy)) / d; l2 = 1 - l0 - l1
            e = -0.6 / max(np.sqrt(abs(d)), 1)
            on = (l0 >= e) & (l1 >= e) & (l2 >= e)
            L = np.stack([l0[on], l1[on], l2[on]], 1).clip(0, 1); L /= L.sum(1, keepdims=True) + 1e-9
            out[Y[on], X[on]] = L @ v[t]; m[Y[on], X[on]] = True
    return dilate(out, m), m

def prep(p):
    p['P'] = np.asarray(p['P'], np.float64); p['N'] = np.asarray(p['N'], np.float64)
    if p.get('UV') is None: p['UV'] = np.zeros((len(p['P']), 2)); p['nouv'] = True
    p['UV'] = np.asarray(p['UV'], np.float64)
    p.setdefault('attrs', {}); p.setdefault('morphs', {}); p.setdefault('part', 'body'); p.setdefault('extras', {})
    p['D'] = rig.dense(p['J'], p['W']) if 'D' not in p else p['D']
    return p

def sub(p, sel, **kw):
    """The triangles of p where sel (per triangle of LOD0, or a function of centroids) holds."""
    f = sel if callable(sel) else None
    if f is None:
        keep = np.zeros(len(p['P']), bool); keep[p['I'][sel].ravel()] = True
        f = lambda I: keep[I].sum(1) >= 2
        pick = lambda k: p['I'][sel] if k == 'I' else p[k][f(p[k])]
    else: pick = lambda k: p[k][f(p['P'][p[k]].mean(1))] if len(p[k]) else p[k]
    L = {k: (None if p.get(k) is None else pick(k)) for k in ('I', 'mid', 'far')}
    used = np.unique(np.concatenate([v.ravel() for v in L.values() if v is not None]))
    remap = -np.ones(len(p['P']), int); remap[used] = np.arange(len(used))
    q = dict(p); q.update({k: (None if v is None else remap[v]) for k, v in L.items()})
    for k in PER_VERTEX:
        if k in p: q[k] = p[k][used]
    q['attrs'] = {k: v[used] for k, v in p['attrs'].items()}
    q['morphs'] = {k: (a[used], None if b is None else b[used]) for k, (a, b) in p['morphs'].items()}
    q.update(kw); return q

def mirror(p):
    sw = np.array([rig.id[n[:-2] + ('_r' if n.endswith('_l') else '_l')] if n[-2:] in ('_l', '_r') else i for i, n in enumerate(rig.names)])
    q = dict(p); m = np.array([-1, 1, 1.])
    q['P'] = p['P'] * m; q['N'] = p['N'] * m; q['D'] = np.zeros_like(p['D']); q['D'][:, sw] = p['D']
    for k in ('I', 'mid', 'far'):
        if p.get(k) is not None: q[k] = p[k][:, ::-1].copy()
    q['morphs'] = {k: (a * m, None if b is None else b * m) for k, (a, b) in p['morphs'].items()}
    if 'seat' in p: q['seat'] = -p['seat']
    q['attrs'] = dict(p['attrs']); return q

def join(ps):
    q = dict(ps[0]); off = np.cumsum([0] + [len(p['P']) for p in ps])
    for k in ('P', 'N', 'UV', 'D'): q[k] = np.concatenate([p[k] for p in ps])
    for k in ('I', 'mid', 'far'):
        q[k] = np.concatenate([(p[k] if p.get(k) is not None else p['I']) + o for p, o in zip(ps, off)])
    q['attrs'] = {}; q['morphs'] = {}; return q

def weld(P, tol=1e-4):
    _, inv = np.unique(np.round(P / tol).astype(np.int64), axis=0, return_inverse=True); return inv.ravel()

def adjacency(inv, I):
    T = inv[I]; n = inv.max() + 1
    r = np.r_[T[:, 0], T[:, 1], T[:, 2]]; c = np.r_[T[:, 1], T[:, 2], T[:, 0]]
    A = sp.coo_matrix((np.ones(len(r)), (r, c)), shape=(n, n)).tocsr(); A = ((A + A.T) > 0).astype(float)
    return sp.diags(1 / np.maximum(np.asarray(A.sum(1)).ravel(), 1)) @ A

def smooth(P, I, X, it=10, k=0.5):
    inv = weld(P); A = adjacency(inv, I); n = inv.max() + 1
    Y = np.zeros((n,) + X.shape[1:]); Y[inv] = X
    for _ in range(it): Y = (1 - k) * Y + k * (A @ Y)
    return Y[inv]

def vnormals(P, I):
    inv = weld(P); fn = np.cross(P[I[:, 1]] - P[I[:, 0]], P[I[:, 2]] - P[I[:, 0]])
    N = np.zeros((inv.max() + 1, 3))
    for k in range(3): np.add.at(N, inv[I[:, k]], fn)
    return unit(N)[inv]

# ------------------------------------------------------------------ body coordinates
def arm_t(P):
    """0 at the shoulder, 1 at the elbow, 2 at the wrist; plus angle around the arm."""
    Q = P * [1, 1, 1]; Q[:, 0] = np.abs(Q[:, 0])
    a, b, c = rig['upperarm_l'], rig['lowerarm_l'], rig['hand_l']
    def seg(a, b):
        d = b - a; t = (Q - a) @ d / (d @ d); return t, np.linalg.norm(Q - (a + np.clip(t, 0, 1)[:, None] * d), axis=1)
    t0, d0 = seg(a, b); t1, d1 = seg(b, c)
    # blend near the elbow so the coordinate stays continuous
    w = ss(-0.03, 0.03, d0 - d1)
    t = (1 - w) * np.minimum(t0, 1.3) + w * (1 + np.maximum(t1, -0.3))
    ax = unit((1 - w)[:, None] * unit(b - a) + w[:, None] * unit(c - b))
    ctr = (1 - w)[:, None] * (a + t0[:, None] * (b - a)) + w[:, None] * (b + t1[:, None] * (c - b))
    r = Q - ctr; ref = unit(np.cross(ax, [0, 0, 1.])); ref2 = np.cross(ax, ref)
    ang = np.arctan2((r * ref2).sum(1), (r * ref).sum(1))
    return t, ang

def wsum(D, names): return sum(D[:, rig.id[n]] for n in names)

def shape_morphs(P, D, k=1.0):
    """Procedural bulk, belly and thigh deltas."""
    return hooks.chain('shapes', plain_shapes(P, D, k), P, D, k)

def plain_shapes(P, D, k=1.0):
    x, y, z = P.T
    trunk = wsum(D, ['pelvis', 'spine_01', 'spine_02', 'spine_03', 'clavicle_l', 'clavicle_r', 'root'])
    pads = wsum(D, ['pad_l', 'pad_r'])
    zc = 0.02
    rad = np.stack([x, 0 * y, z - zc], 1)
    fade_neck = 1 - ss(1.70, 1.80, y) * (1 - ss(0.10, 0.2, np.abs(x)))
    bulk = rad * 0.075 * (trunk * fade_neck)[:, None]
    bulk[:, 0] += x * 0.03 * pads
    def limb(a, b, names, g):
        A, B = rig[a], rig[b]; d = B - A; t = (P - A) @ d / (d @ d)
        r = P - (A + t[:, None] * d); return r * (g * wsum(D, names))[:, None], t
    thigh = np.zeros_like(P)
    for s in 'lr':
        u, _ = limb('upperarm_' + s, 'lowerarm_' + s, ['upperarm_' + s], 0.10)
        l, t = limb('lowerarm_' + s, 'hand_' + s, ['lowerarm_' + s], 0.10)
        bulk += u + l * (1 - ss(0.6, 0.9, t))[:, None]
        th, t = limb('thigh_' + s, 'calf_' + s, ['thigh_' + s], 1.0)
        cf, t2 = limb('calf_' + s, 'foot_' + s, ['calf_' + s], 1.0)
        cf *= (1 - ss(0.6, 0.85, t2))[:, None]
        bulk += 0.07 * th + 0.08 * cf
        prof = ss(-0.25, 0.1, t) * (1 - ss(0.6, 0.95, t))
        thigh += 0.10 * th * prof[:, None]
    glute = ss(0.95, 1.05, y) * (1 - ss(1.15, 1.25, y)) * ss(0.0, -0.08, z)
    thigh[:, 2] -= 0.012 * glute * trunk
    # keep inner thighs from crossing
    thigh[:, 0] *= np.where(thigh[:, 0] * x < 0, 0.5, 1.0)
    belly = np.zeros_like(P)
    g = np.exp(-((y - 1.30) / 0.13) ** 2)
    front = ss(-0.02, 0.12, z)
    belly[:, 2] = 0.045 * g * front
    belly[:, 0] = x * 0.10 * g
    belly[:, 2] -= 0.008 * g * (1 - front)
    belly *= np.clip(trunk + 0.5 * wsum(D, ['thigh_l', 'thigh_r']), 0, 1)[:, None]
    return {'bulk': bulk * k, 'belly': belly * k, 'thigh': thigh * k}

# ------------------------------------------------------------------ LOD generation
def simplify(jobs):
    d = tempfile.mkdtemp(); spec = []
    for i, (P, I, attr, wts, lock, ratio) in enumerate(jobs):
        f = lambda n, a, t: (np.asarray(a, t).tofile(f'{d}/{i}{n}'), f'{d}/{i}{n}')[1]
        spec.append(dict(pos=f('p', P, 'f4'), idx=f('i', I, 'u4'), attr=f('a', attr, 'f4'), weights=list(wts), lock=f('l', lock, 'u1'),
                         ratio=ratio, error=0.05, flags=[], out=f'{d}/{i}o'))
    json.dump(spec, open(f'{d}/j.json', 'w'))
    subprocess.run(['node', os.path.join(HERE, 'simplify.mjs'), f'{d}/j.json'], check=True)
    out = [np.fromfile(s['out'], 'u4').astype(int).reshape(-1, 3) for s in spec]
    shutil.rmtree(d); return out

def relod(prims, mid=0.42, far=0.2):
    """New lower levels for meshes whose own levels bridge UV islands. All
    are reduced together so that borders between materials stay closed."""
    off = np.cumsum([0] + [len(p['P']) for p in prims])
    P = np.concatenate([p['P'] for p in prims]); I = np.concatenate([p['I'] + o for p, o in zip(prims, off)])
    A = np.concatenate([np.c_[p['N'], p['UV']] for p in prims])
    # weld near-coincident border points for the simplifier only
    _, first, inv = np.unique(np.round(P / 2e-4).astype(np.int64), axis=0, return_index=True, return_inverse=True)
    Q = P[first[inv.ravel()]]
    res = simplify([(Q, I, A, [.3, .3, .3, 1, 1], np.zeros(len(P)), r) for r in (mid, far)])
    for l, R in zip(('mid', 'far'), res):
        who = np.searchsorted(off, R[:, 0], 'right') - 1
        for i, p in enumerate(prims): p[l] = R[who == i] - off[i]

# ------------------------------------------------------------------ atlas
class Tile:
    def __init__(self, kind, A, B, size, crop=(0, 0, 1, 1)):
        self.kind, self.A, self.B, self.size, self.crop = kind, A, B, size, crop

def layout(tiles, width, pad=8):
    """Skyline packer. Returns height."""
    order = sorted(tiles, key=lambda t: -t.h)
    sky = np.zeros(width // 8, int)
    for t in order:
        w = (t.w + 2 * pad) // 8; h = t.h + 2 * pad
        best = None
        for x in range(0, len(sky) - w + 1):
            y = sky[x:x + w].max()
            if best is None or y < best[0]: best = (y, x)
        y, x = best; sky[x:x + w] = y + h
        t.x, t.y = x * 8 + pad, y + pad
    return int(sky.max())

def cover(UVs, w, h):
    m = np.zeros((h, w), np.uint8)
    for UV, I in UVs:
        if not len(I): continue
        pts = np.round(UV[I] * [w, h] * 4).astype(np.int32)
        for t in pts: cv2.fillConvexPoly(m, t, 255, shift=2)
    return m > 0

def dilate(a, mask):
    if mask.all() or not mask.any(): return a
    ind = distance_transform_edt(~mask, return_distances=False, return_indices=True)
    return a[ind[0], ind[1]]

def bbox(UVs, margin=0.01):
    pts = np.concatenate([UV[np.unique(I)] for UV, I in UVs if len(I)])
    lo = np.clip(pts.min(0) - margin, 0, 1); hi = np.clip(pts.max(0) + margin, 0, 1)
    return (*lo, *hi)

def split(q, cls):
    """Duplicates vertices so that triangles of the two classes share none."""
    L2 = [I * 2 + (cls(I)[:, None] if len(I) else 0) for I in q['L']]
    keys, inv = np.unique(np.concatenate([k.ravel() for k in L2]).astype(int), return_inverse=True)
    o = 0; LL = []
    for k in L2: LL.append(inv[o:o + k.size].reshape(-1, 3)); o += k.size
    v = keys // 2; r = dict(q)
    for k in ('P', 'N', 'UV', 'D', 'sway', 'aux', 'mat', 'fing'):
        if k in q: r[k] = q[k][v]
    r['morphs'] = {k: (a[v], None if b is None else b[v]) for k, (a, b) in q['morphs'].items()}
    if 'x' in q: r['x'] = {k: a[v] for k, a in q['x'].items()}
    r['L'] = LL; r['_v'] = v; r['_k'] = (keys % 2).astype(bool); return r

def split_hair(L, Ln, h, c):
    """Stores facial hair as a known gray over the skin. Returns the map and the hair's own color."""
    h3 = h[..., None]; l = L @ LUM
    full = c & (h > 0.75)
    if full.sum() > 200: src = np.median(L[full], 0)
    else:
        some = c & (h > 0.25)
        if some.sum() < 50: return Ln, None
        src = np.clip(np.median((L[some] - (1 - h[some, None]) * SKIN_MEAN) / h[some, None], 0), 0.01, 0.3)
    under = np.clip((Ln - h3 * src) / np.maximum(1 - h3, 0.25), SKIN_MEAN * 0.3, SKIN_MEAN * 1.5)
    under = under * (1 - ss(0.55, 0.9, h3)) + SKIN_MEAN * ss(0.55, 0.9, h3)
    under = np.where(h3 < 0.02, Ln, under)
    # strands
    lo = cv2.GaussianBlur(l.astype(np.float32), (0, 0), L.shape[0] / 100)
    det = np.clip((l + 0.01) / (lo + 0.01), 0.55, 1.7) ** 1.3
    return under * (1 - h3) + h3 * HAIR0 * det[..., None], src


# ------------------------------------------------------------------ packer
class Pack:
    def __init__(self):
        self.shared = {}; self.tiles = []; self.mats = []; self.matkey = {}; self.pieces = {}
        self.white = self.tile(Tile('gear', np.dstack([np.full((16, 16), .5), np.full((16, 16), .5), np.ones((16, 16))]),
                                    np.dstack([np.ones((16, 16)), np.full((16, 16), .5), np.zeros((16, 16)), np.zeros((16, 16))]), 16))
        self.white.plain = True
        self.maps = {}; self.attrs = {}; self.drivers = DRIVERS + [d for d in dict.fromkeys(hooks.listed('DRIVERS')) if d not in DRIVERS]
        self.maxm = hooks.most('MAXM', MAXM); self.sources = {}
        self.attrs.update(hooks.merged('ATTRS'))
    def add_map(self, name, a, raw=False, quality=88, **kw):
        """An extra texture, pack.maps[name] at run time. a: float (h, w[, c]) in 0..1, or uint8 when raw.
        raw keeps exact bytes (1, 2 or 4 channels); otherwise it goes as WebP (alpha is dropped). kw: repeat, srgb, aniso."""
        a = np.asarray(a)
        if raw:
            a = a if a.dtype == np.uint8 else (np.clip(a, 0, 1) * 255 + .5).astype(np.uint8)
            self.maps[name] = (a, dict(blob=name, array=[a.shape[1], a.shape[0], 1 if a.ndim == 2 else a.shape[2]], **kw))
        else:
            b = io.BytesIO(); Image.fromarray((np.clip(a, 0, 1) * 255 + .5).astype(np.uint8)).convert('RGB').save(b, 'WEBP', quality=quality, method=5)
            self.maps[name] = (b.getvalue(), dict(blob=name, mime='image/webp', size=[a.shape[1], a.shape[0]], **kw))
    def tile(self, t): self.tiles.append(t); return t
    def mat(self, **m):
        k = json.dumps(m, sort_keys=True)
        if k not in self.matkey: self.matkey[k] = len(self.mats); self.mats.append(m)
        return self.matkey[k]

    def add(self, src, prefix, size=1024, skin=512, eye=128, faces=None, number=None, auto_morph=0, bump=1.0, skin_bump=1.0,
            opts=None, rename=None, skin_mean=None, face_set=None):
        """Adds every primitive of src as pieces '<prefix>/<part>'."""
        opts = dict(opts or {})
        kw = dict(size=size, skin=skin, eye=eye, faces=faces, number=number, auto_morph=auto_morph, bump=bump, skin_bump=skin_bump,
                  opts=opts, rename=rename, skin_mean=skin_mean, face_set=face_set)
        self.sources[prefix] = src
        hooks.call('source', src, prefix, kw, self)
        size, skin, eye, faces, number, auto_morph, bump, skin_bump, opts, rename, skin_mean, face_set = (kw[k] for k in ('size', 'skin', 'eye', 'faces', 'number', 'auto_morph', 'bump', 'skin_bump', 'opts', 'rename', 'skin_mean', 'face_set'))
        prims = [p for p in src.prims if len(p['I']) or (p.get('mid') is not None and len(p['mid']))]
        # generate missing LODs
        need = [p for p in prims if p.get('mid') is None or p.get('far') is None]
        if need:
            jobs = []
            for p in need:
                attr = np.concatenate([p['N'], p['UV']], 1)
                for r in (opts.get('mid', 0.38), opts.get('far', 0.14)): jobs.append((p['P'], p['I'], attr, [.3, .3, .3, 1, 1], np.zeros(len(p['P'])), r))
            res = simplify(jobs)
            for i, p in enumerate(need):
                if p.get('mid') is None: p['mid'] = res[2 * i]
                if p.get('far') is None: p['far'] = res[2 * i + 1]

        def info(p):
            m = src.mats[p['mat']]; pbr = m.get('pbrMetallicRoughness', {}); ex = m.get('extras', {})
            slot = ex.get('slot', p['mat'].split('@')[0]); slot = re.sub(r'\.\d{3}$', '', slot)
            g = lambda d, k: d[k]['index'] if k in d else None
            mk = ex.get('mask'); mk = mk['index'] if isinstance(mk, dict) else mk
            return dict(slot=slot, base=g(pbr, 'baseColorTexture'), orm=g(pbr, 'metallicRoughnessTexture'), ao=g(m, 'occlusionTexture'),
                        nrm=g(m, 'normalTexture'), bump=m.get('normalTexture', {}).get('scale', 1.0), col=pbr.get('baseColorFactor', [1, 1, 1, 1])[:3],
                        rough=pbr.get('roughnessFactor', 1.0), metal=pbr.get('metallicFactor', 1.0), mask=mk if mk is not None and mk >= 0 and ex.get('trims') else None,
                        trims=ex.get('trims') or {}, cloth=ex.get('cloth'), coat='KHR_materials_clearcoat' in m.get('extensions', {}),
                        recolor=ex.get('recolor', slot in prig.RECOLOR), ex=ex)
        I_ = [info(p) for p in prims]
        uvs = lambda idx: [(prims[i]['UV'], np.concatenate([prims[i][k] for k in ('I', 'mid', 'far')])) for i in idx]

        # ---- tiles
        tile_of = {}; groups = {}
        for i, (p, f) in enumerate(zip(prims, I_)):
            if f['slot'] == 'visor' or p.get('nouv'): continue
            if f['slot'] == 'skin': key = ('skin', f['base'], f['nrm'], f['orm'], bool(faces) and p['part'] == 'body')
            elif f['slot'] in ('eyes', 'brows') or f['ex'].get('truecolor'): key = ('color', f['base'], f['nrm'], f['orm'])
            elif f['base'] is None and f['nrm'] is None and f['orm'] is None and f['mask'] is None: continue
            else: key = ('gear', f['ex']['tile']) if f['ex'].get('tile') else ('gear',)
            groups.setdefault(key, []).append(i)
        chan = {}  # prim -> list of (src channel, slot)
        face_tiles = []
        for key, idx in groups.items():
            U = uvs(idx)
            own = key[0] == 'gear' and len(key) > 1
            gshare = key[1] if own else opts.get('gear_share')
            if key[0] == 'gear' and gshare in self.shared:
                t, chans, mets = self.shared[gshare]
                for i in idx:
                    tile_of[i] = t; chan[i] = chans.get(prims[i]['mat'], []); I_[i]['metal'] = mets.get(prims[i]['mat'], 0.0)
                continue
            shared = self.shared.get(face_set) if face_set and key[0] == 'skin' and key[4] else None
            if shared:
                for i in idx: tile_of[i] = shared[0]; I_[i]['face'] = True
                face_tiles = shared; continue
            sk = opts.get('share', {}).get(key[1]) if key[0] != 'gear' else None
            if sk in self.shared:
                for i in idx: tile_of[i] = self.shared[sk]
                continue
            crop = bbox(U) if own or opts.get('crop', True) else (0, 0, 1, 1)
            if key[0] == 'gear':
                pick = lambda k: max([I_[i][k] for i in idx if I_[i][k] is not None], key=lambda v: sum(I_[i][k] == v for i in idx), default=None)
                base, nrm, orm, mask = pick('base'), pick('nrm'), pick('orm'), pick('mask')
                ref = src.im(next(v for v in (nrm, base, orm, mask) if v is not None)); H, W = ref.shape[:2]
                get = lambda v, d: rs(src.im(v), W, H) if v is not None else np.broadcast_to(np.array(d, np.float32), (H, W, 3)).copy()
                B0 = lin(get(base, [1, 1, 1])); N0 = get(nrm, [.5, .5, 1]); O0 = get(orm, [1, 1, 0]); M0 = get(mask, [0, 0, 0])
                # compose per material so that differing maps and factors land in one tile
                shade = B0 @ [0.2126, 0.7152, 0.0722]; Nn = N0[..., :2].copy(); ao = O0[..., 0].copy(); ro = O0[..., 1].copy()
                mm = np.zeros((H, W, 2), np.float32); filled = np.zeros((H, W), bool)
                bym = {}
                for i in idx: bym.setdefault(prims[i]['mat'], []).append(i)
                for mn, ii in bym.items():
                    f = I_[ii[0]]; c = cover(uvs(ii), W, H)
                    if not c.any(): continue
                    cd = cv2.dilate(c.astype(np.uint8), np.ones((9, 9), np.uint8)) > 0
                    cd &= ~filled | c
                    b = shade if f['base'] == base else (lin(get(f['base'], [1, 1, 1])) @ [0.2126, 0.7152, 0.0722])
                    if not f['recolor'] and f['base'] is not None:
                        # true color in a fixed slot: keep its hue in the factor
                        mean = (B0 if f['base'] == base else lin(get(f['base'], [1, 1, 1])))[c].mean(0)
                        L = float(mean @ [0.2126, 0.7152, 0.0722])
                        if mean.max() - mean.min() > 0.03 * max(mean.max(), 1e-3) + 0.01:
                            top = min(0.8, L / max(mean.max(), 1e-3))
                            f2 = [float(v) for v in mean / max(L, 1e-3) * top]
                            for i in ii: I_[i]['col'] = [a * b_ for a, b_ in zip(I_[i]['col'], f2)]
                            b = np.clip(b / max(L, 1e-3) * top, 0, 1)
                    n = N0 if f['nrm'] == nrm else get(f['nrm'], [.5, .5, 1])
                    o = O0 if f['orm'] == orm else get(f['orm'], [1, 1, 0])
                    shade[cd] = b[cd]; Nn[cd] = n[cd][:, :2]; ao[cd] = o[cd][:, 0]
                    ro[cd] = np.clip(o[cd][:, 1] * f['rough'], 0, 1)
                    met = float(o[c][:, 2].mean() * f['metal']) if f['orm'] is not None else f['metal']
                    if met < 0.05: met = 0.0
                    for i in ii: I_[i]['metal'] = round(met, 2)
                    # masks: two channels
                    ch = [(k, f['trims'][s]) for k, s in enumerate('rgb') if f['mask'] is not None and s in f['trims']]
                    M = M0 if f['mask'] == mask else get(f['mask'], [0, 0, 0])
                    ch = [x for x in ch if M[c][:, x[0]].max() > 0.1]
                    if len(ch) > 2:
                        ch = sorted(sorted(ch, key=lambda x: -M[c][:, x[0]].sum())[:2])
                        print(f'  ! {src.name}:{mn} uses three mask channels; kept {[s for _, s in ch]}')
                    mm[cd] = 0
                    for j, (k, s) in enumerate(ch): mm[cd, j] = M[cd][:, k]
                    for i in ii: chan[i] = [s for _, s in ch]
                    filled |= c
                A = np.dstack([Nn, np.sqrt(np.clip(shade, 0, 1))]); Bt = np.dstack([ao, ro, mm])
                if 'gear_fix' in opts and not own: A, Bt = opts['gear_fix'](A, Bt, src, prims, I_, idx)
                c = hooks.ctx(src=src, prefix=prefix, prims=prims, info=I_, idx=idx, chan=chan, tile=key[1] if own else None, pack=self,
                              size=I_[idx[0]]['ex'].get('tileSize', size) if own else size, crop=crop,
                              mask=lambda f: cover(uvs([i for i in idx if f(prims[i], I_[i])]), W, H))
                A, Bt = hooks.pair('gear', A, Bt, c)
                t = self.tile(Tile('gear', A, Bt, c.size, c.crop)); t.of = prefix
                for i in idx: tile_of[i] = t
                if gshare:
                    self.shared[gshare] = (t, {prims[i]['mat']: chan.get(i, []) for i in idx}, {prims[i]['mat']: I_[i]['metal'] for i in idx})
            else:
                base, nrm, orm = key[1:4]; f = I_[idx[0]]
                variants = (opts.get('all_faces') or faces) if (key[0] == 'skin' and key[4]) else [None]
                if sk and opts.get('skin_uvs') and key[0] == 'skin': U = opts['skin_uvs']
                if variants[0] is not None and opts.get('face_uvs'): U = opts['face_uvs']; crop = bbox(U)
                made = []
                for v in variants:
                    C = img(v['albedo']) if v and v.get('albedo') is not None else (src.im(base) if base is not None else np.full((64, 64, 3), 0.6, np.float32))
                    H, W = C.shape[:2]
                    Nv = img(v['normal']) if v and v.get('normal') is not None else (src.im(nrm) if nrm is not None else np.full((8, 8, 3), [.5, .5, 1], np.float32))
                    Ov = img(v['orm']) if v and v.get('orm') is not None else (src.im(orm) if orm is not None else np.full((8, 8, 3), [1, 1, 0], np.float32))
                    Nv = rs(Nv, W, H); Ov = rs(Ov, W, H)
                    c = cover(U, W, H); L = lin(C)
                    hair = np.zeros((H, W), np.float32)
                    if key[0] == 'skin':
                        if v and v.get('hairmask') is not None: hair = rs(img(v['hairmask'], 'L'), W, H)
                        mean = (v or {}).get('skinMean') or skin_mean or f['ex'].get('skinMean') or src.ex.get('skinMean')
                        if mean is None or (v and v.get('renorm')):
                            s = L[c & (hair < 0.2)]; s = s[np.argsort(s[:, 1])][len(s) // 4:]; mean = s.mean(0)
                        mean = np.broadcast_to(np.array(mean, float), 3)
                        Ln = L * (SKIN_MEAN / mean)
                        L, hc = split_hair(L, Ln, hair, c) if hair.max() > 0.1 else (Ln, None)
                        if hc is not None: v['hair'] = [round(float(x), 4) for x in hc]
                        L = L * (0.55 + 0.45 * Ov[..., :1])
                        if v and 'skin_fix' in opts: L, hair = opts['skin_fix'](L, hair, v, prims[idx[0]])
                    else:
                        L = L * np.array(f['col']) * (0.4 + 0.6 * Ov[..., :1])
                    ro = np.clip(Ov[..., 1] * (f['rough'] if (orm is not None or (v and v.get('orm') is not None)) else 1) , 0, 1)
                    if orm is None and not (v and v.get('orm') is not None): ro = np.full((H, W), f['rough'] if f['rough'] < 1 else (0.5 if key[0] == 'skin' else 0.3), np.float32)
                    A = srgb(L).astype(np.float32); Bt = np.dstack([Nv[..., :2], ro, hair]).astype(np.float32)
                    cd = cv2.dilate(c.astype(np.uint8), np.ones((9, 9), np.uint8)) > 0
                    if opts.get('dilate_skin', True): A = dilate(A, cd); Bt = dilate(Bt, cd)
                    sz = skin if key[0] == 'skin' else eye
                    sz = opts.get('skin_sizes', {}).get(prims[idx[0]]['part'], sz)
                    hc_ = hooks.ctx(src=src, prefix=prefix, prims=prims, info=I_, idx=idx, kind=key[0], face=v, covered=c, pack=self, size=sz, crop=crop)
                    A, Bt = hooks.pair('skin', A, Bt, hc_)
                    t = self.tile(Tile('color', A, Bt, hc_.size, hc_.crop)); t.of = prefix; made.append(t)
                for i in idx: tile_of[i] = made[0]
                if sk: self.shared[sk] = made[0]
                if variants[0] is not None:
                    face_tiles = made
                    if face_set: self.shared[face_set] = made
                for i in idx:
                    if variants[0] is not None: I_[i]['face'] = True

        # ---- geometry
        number = number or src.ex.get('number') or {'front': [1.47, 0.30], 'back': [1.50, 0.30]}
        sock = [p['P'][:, 1] for p, f in zip(prims, I_) if f['slot'].startswith('socks')]
        sy = (min(s.min() for s in sock), max(s.max() for s in sock)) if sock else (0.08, 0.56)
        face_names = [v.get('morph') for v in faces] if faces else []
        if auto_morph:
            # shared field over the whole body so layers move together
            allP = np.concatenate([p['P'] for p in prims]); allD = np.concatenate([p['D'] for p in prims])
            body = np.concatenate([np.full(len(p['P']), p['part'] == 'body') for p in prims])
            F = shape_morphs(allP[body], allD[body], auto_morph); tree = cKDTree(allP[body])
            dist, nn = tree.query(allP, k=12); w = 1 / (dist + 0.01) ** 2; w /= w.sum(1, keepdims=True)
            o = 0
            for p in prims:
                n = len(p['P'])
                for k, d in F.items():
                    if k not in p['morphs']: p['morphs'][k] = ((d[nn[o:o + n]] * w[o:o + n, :, None]).sum(1), None)
                o += n
        out = {}
        for i, (p, f) in enumerate(zip(prims, I_)):
            slot = f['slot']; part = (rename or {}).get(p['part'], p['part'])
            P, N, D = p['P'], p['N'], p['D']; n = len(P)
            aux = np.zeros((n, 4)); sway = np.zeros(n)
            seat = p.get('seat', np.zeros(n)); aux[:, 3] = seat
            cloth = f['cloth'] if f['cloth'] is not None else (1.0 if CLOTH.match(slot) else 0.0)
            if slot.startswith('helmet'): cloth = -1.0
            elif f['coat']: cloth = -0.4
            if slot == 'towel' and not cloth: cloth = 1.0
            if slot == 'tape' and not cloth: cloth = 0.6
            t = tile_of.get(i, self.white)
            m = dict(slot=slot, kind=K_GEAR, cloth=cloth, metal=round(float(f['metal']), 2), bump=round(f['bump'] * bump, 2),
                     trims=chan.get(i, []))
            if t is self.white: m['rough'] = round(f['rough'], 2); m['metal'] = round(float(f['metal']) if f['orm'] is None else 0, 2)
            if not f['recolor']: m['col'] = [round(float(c), 4) for c in f['col']]
            if slot in ('gear', 'gear2') or any(s in ('gear', 'gear2') for s in m['trims']): m['part'] = part
            if slot == 'visor':
                m = dict(slot='visor', kind=K_GEAR, visor=True)
            elif slot == 'skin':
                m = dict(slot='skin', kind=K_SKIN, bump=round(f['bump'] * skin_bump, 2))
            elif t.kind == 'color':
                m = dict(slot=slot, kind=K_COLOR, bump=1.0)
            elif slot == 'jersey': m['kind'] = K_JERSEY
            elif slot in ('socks', 'socks_low'): m['kind'] = K_SOCK; m['slot'] = 'socks'
            elif slot == 'hair': m['kind'] = K_HAIR
            if '_SWAY' in p['attrs']: sway = np.asarray(p['attrs']['_SWAY']).ravel()
            elif part.startswith('towel'):
                top, bot = P[:, 1].max(), P[:, 1].min(); sway = np.clip((top - 0.03 - P[:, 1]) / max(top - bot - 0.03, 0.05), 0, 1)
            elif part.startswith('hair'):
                top, bot = P[:, 1].max(), P[:, 1].min(); sway = 0.6 * np.clip((top - 0.04 - P[:, 1]) / max(top - bot - 0.04, 0.05), 0, 1)

            q = dict(P=P, N=N, UV=p['UV'], D=D, L=[p['I'], p['mid'], p['far']], aux=aux, sway=sway, tile=t, morphs=p['morphs'],
                     face=bool(f.get('face')), faces=face_names, cast=slot not in NOCAST and not part.startswith('hair') and part not in ('visor', 'mouthguard'),
                     inside=not opts.get('outside') and not (part.startswith('hand_') and any(o['part'] == 'fp' + part for o in prims)))
            if part.startswith('fphand'): q['cast'] = False
            if 'fing' in p: q['fing'] = p['fing']; q['fbase'] = 15 if part.endswith('_r') else 0
            if m['kind'] == K_JERSEY:
                q = hooks.first('number_uv', q, p, number, src, prefix) or self.number_uv(q, p, number)
            elif m['kind'] == K_SOCK:
                aux[:, 0] = (P[:, 1] - sy[0]) / (sy[1] - sy[0])
            elif m['kind'] in (K_SKIN, K_COLOR):
                x, y, z = P.T
                cav = ss(1.76, 1.86, y) * (1 - ss(0.14, 0.2, np.abs(x))) * (0.55 + 0.45 * np.maximum(ss(1.88, 2.0, y), ss(0.17, 0.1, z)))
                aux[:, 0] = cav * opts.get('cavity', 1.0)
            c = hooks.ctx(src=src, prefix=prefix, p=p, info=f, part=part, slot=slot, mat=m, pack=self, prims=prims, opts=opts, number=number)
            m = c.mat = hooks.chain('mat', m, c)
            q['mat'] = np.full(len(q['P']), self.mat(**m))
            if m['kind'] == K_SKIN and opts.get('arms', True):
                armw = wsum(D, [f'{b}_{s}' for b in ('upperarm', 'lowerarm', 'hand', 'fingers', 'pad') for s in 'lr'])
                if (armw > 0.5).any():
                    tt, ang = arm_t(P)
                    isarm = armw > 0.5
                    a2 = np.stack([tt, np.cos(ang), np.sin(ang), seat], 1)
                    mats = q['mat'].copy()
                    for side, sg in (('l', 1), ('r', -1)):
                        mats[P[:, 0] * sg > 0] = self.mat(**{**m, 'kind': K_ARM, 'side': side})
                    q = split(q, lambda I: isarm[I].sum(1) >= 2)
                    v, k = q.pop('_v'), q.pop('_k')
                    q['aux'] = np.where(k[:, None], a2[v], aux[v]); q['mat'] = np.where(k, mats[v], q['mat'])
            if m['kind'] == K_GEAR and slot == 'gloves' and part in ('glove_l', 'glove_r'):
                q['mat'][:] = self.mat(**{**m, 'side': part[-1]})
            q = hooks.chain('prim', q, c)
            if slot == 'visor': part = 'visor'
            out.setdefault(part, []).append(q)
        hooks.call('added', out, src, prefix, self)
        for part, qs in out.items(): self.pieces[f'{prefix}/{part}'] = qs
        return dict(parts=list(out), faces=face_tiles, prefix=prefix)

    def number_uv(self, q, p, number):
        P, N, L = q['P'], q['N'], q['L']
        allI = np.concatenate([l for l in L if len(l)])
        if '_NUM' in p['attrs']:
            a = np.asarray(p['attrs']['_NUM'], float); q['aux'] = np.c_[a[:, :3], np.zeros(len(P))]; return q
        S = smooth(P, L[0] if len(L[0]) else allI, N, 12); S = unit(S)
        # split by facing so that no triangle straddles front and back
        zc = 0.02
        r = split(q, lambda I: (P[I].mean(1)[:, 2] - zc) + 0.1 * S[I].mean(1)[:, 2] < 0)
        v, back = r.pop('_v'), r.pop('_k')
        Pp, Ss = r['P'], S[v]
        (fy, fs), (by, bs) = number['front'], number['back']
        cy = np.where(back, by, fy); sz = np.where(back, bs, fs)
        u = np.where(back, -Pp[:, 0], Pp[:, 0]) / sz + 0.5; w = (Pp[:, 1] - cy) / sz + 0.5
        facing = np.where(back, -Ss[:, 2], Ss[:, 2])
        wt = ss(0.15, 0.4, facing) * (1 - ss(0.2, 0.26, np.abs(Pp[:, 0])))
        r['aux'] = np.c_[u, w, wt, np.zeros(len(v))]
        return r

    # -------------------------------------------------------------- write
    def fit(self, width, scale, most):
        """Sizes the tiles, shrinking them together until the atlas is at most `most` tall."""
        for t in self.tiles: t.crop0 = t.crop
        while True:
            self.size_up(width, scale)
            height = int(math.ceil(layout(self.tiles, width) / 64) * 64)
            if not most or height <= most: return height
            scale *= 0.98

    def size_up(self, width, scale):
        for t in self.tiles:
            t.crop = t.crop0
            u0, v0, u1, v1 = t.crop; H, W = t.A.shape[:2]
            k = t.size * (1 if getattr(t, 'plain', False) else scale) / max(W, H)
            x0, y0, x1, y1 = int(u0 * W), int(v0 * H), int(math.ceil(u1 * W)), int(math.ceil(v1 * H))
            t.crop = (x0 / W, y0 / H, x1 / W, y1 / H)
            t.w = max(16, int(round((x1 - x0) * k / 8)) * 8); t.h = max(16, int(round((y1 - y0) * k / 8)) * 8)
            t.box = (x0, y0, x1, y1)

    def write(self, path, meta, width=4096, bscale=0.5, qa=88, qb=88, scale=1.0, fmt='WEBP', most=0):
        hooks.call('tiles', self)
        height = self.fit(width, scale, most)
        for t in self.tiles:
            x0, y0, x1, y1 = t.box
            t.a = rs(t.A[y0:y1, x0:x1].astype(np.float32), t.w, t.h); t.b = rs(t.B[y0:y1, x0:x1].astype(np.float32), t.w, t.h)
        A = np.zeros((height, width, 3), np.float32); A[...] = (.5, .5, .9)
        B = np.zeros((height, width, 4), np.float32); B[...] = (1, .6, 0, 0)
        for t in self.tiles:
            for dst, s in ((A, t.a), (B, t.b)):
                dst[t.y - 8:t.y + t.h + 8, t.x - 8:t.x + t.w + 8] = cv2.copyMakeBorder(s, 8, 8, 8, 8, cv2.BORDER_REPLICATE)
        bw, bh = int(width * bscale), int(height * bscale)
        B = rs(B, bw, bh)
        def enc(a, q, fmt='WEBP'):
            b = io.BytesIO(); im = Image.fromarray((np.clip(a, 0, 1) * 255 + .5).astype(np.uint8))
            if fmt == 'WEBP': im.save(b, 'WEBP', quality=q, method=5)
            else: im.save(b, 'JPEG', quality=q, subsampling=0)
            return b.getvalue()
        blobs = {'a': enc(A, qa, fmt), 'b': enc(B[..., :3], qb, fmt), 'c': enc(B[..., 3], qb, fmt)}
        if os.environ.get('DUMP'):
            Image.fromarray((A * 255).astype(np.uint8)).save(os.environ['DUMP'] + '_a.jpg'); Image.fromarray((B[..., :3] * 255).astype(np.uint8)).save(os.environ['DUMP'] + '_b.jpg')

        # geometry
        assert len(self.mats) < 256, len(self.mats)
        V = {k: [] for k in ('P', 'N', 'UV', 'J', 'W', 'info', 'aux', 'mo')}
        idx = []; morph = []; fing = []; nv = ni = nm = 0; pieces = {}
        DRV, MAXM_ = self.drivers, self.maxm; X = {k: [] for k in self.attrs}
        for name, qs in self.pieces.items():
            L = [[], [], [], [], []]
            for q in qs:
                n = len(q['P']); t = q['tile']; u0, v0, u1, v1 = t.crop
                if getattr(t, 'plain', False): uv = np.tile([(t.x + 8) / width, (t.y + 8) / height], (n, 1))
                else: uv = np.c_[(t.x + (q['UV'][:, 0] - u0) / (u1 - u0) * t.w) / width, (t.y + (q['UV'][:, 1] - v0) / (v1 - v0) * t.h) / height]
                J, W = rig.top4(q['D'])
                mo = np.full(n, -1, np.int32); cnt = np.zeros(n, int)
                def dn(a, b):
                    if b is not None: return b
                    if np.abs(a).max() < 1e-5: return np.zeros_like(a)
                    return vnormals(q['P'] + a, q['L'][0]) - vnormals(q['P'], q['L'][0])
                fm = [f for f in q['faces'] if f and f in q['morphs']]
                if 'fing' in q:
                    Fw = q['fing']; o = np.argsort(-Fw, 1)[:, :3]; w = np.take_along_axis(Fw, o, 1)
                    w[w < 0.01] = 0; w /= np.maximum(w.sum(1, keepdims=True), 1); o = np.where(w > 0, o, o[:, :1]) + q['fbase']
                    act = w[:, 0] > 0.02
                    E = np.c_[o[act], w[act, 0], w[act, 1:], np.zeros((act.sum(), 2))]
                    mo[act] = nm + np.arange(act.sum()); cnt[act] = FINGERS; morph.append(E.astype(np.float32)); nm += act.sum()
                    fing.append(np.ones(act.sum(), bool))
                elif fm:
                    E = np.zeros((n, len(q['faces']), 8), np.float32)
                    for j, f in enumerate(q['faces']):
                        if f in q['morphs']:
                            a, b = q['morphs'][f]; E[:, j, :3] = a; E[:, j, 4:7] = dn(a, b)
                    act = np.abs(E[..., :3]).max((1, 2)) > 1.5e-4; k = len(q['faces'])
                    E[..., 4:7] = np.round(E[..., 4:7] * 256) / 256
                    mo[act] = nm + np.arange(act.sum()) * k; cnt[act] = 255; morph.append(E[act].reshape(-1, 8)); nm += act.sum() * k; fing.append(np.zeros(act.sum() * k, bool))
                else:
                    ds = [(DRV.index(k), a, dn(a, b)) for k, (a, b) in q['morphs'].items() if k in DRV and np.abs(a).max() > 2e-4]
                    if ds:
                        mag = np.stack([np.linalg.norm(a, axis=1) for _, a, _ in ds], 1)
                        order = np.argsort(-mag, 1)[:, :MAXM_]
                        E = []
                        for v in range(n):
                            sel = [j for j in order[v] if mag[v, j] > 3e-4]
                            if not sel: continue
                            mo[v] = nm; cnt[v] = len(sel); nm += len(sel)
                            for j in sel: E.append([*ds[j][1][v], ds[j][0], *ds[j][2][v], 0])
                        if E: morph.append(np.array(E, np.float32)); fing.append(np.zeros(len(E), bool))
                V['P'].append(q['P']); V['N'].append(unit(q['N'])); V['UV'].append(uv); V['J'].append(J); V['W'].append(W)
                V['info'].append(np.c_[q['mat'], np.full(n, 1 if q['face'] else 0), np.round(np.clip(q['sway'], 0, 1) * 255), cnt])
                V['aux'].append(q['aux']); V['mo'].append(mo)
                for k, (sz, _) in self.attrs.items():
                    a = q.get('x', {}).get(k); X[k].append(np.zeros((n, sz)) if a is None else np.asarray(a, float).reshape(n, sz))
                none = np.zeros((0, 3), int)
                fp = name.split('/')[1].startswith('fphand') or q.get('only_inside', False)
                LL = [none if fp else q['L'][l] for l in range(3)]
                # from inside: without head and neck
                gone = wsum(q['D'], ['neck_01', 'head']) > 0.4
                LL.append(q['L'][0][~gone[q['L'][0]].any(1)] if q.get('inside', True) else none)
                LL.append((q['L'][2] if len(q['L'][2]) else q['L'][1]) if q['cast'] else none)
                LL = hooks.chain('levels', LL, q, name, self)
                for l in range(5): L[l].append(np.asarray(LL[l], int).reshape(-1, 3) + nv)
                nv += n
            rec = []
            for l in L:
                a = np.concatenate(l).ravel() if l else np.zeros(0, int); idx.append(a); rec += [ni, len(a)]; ni += len(a)
            pieces[name] = dict(r=rec, m=sorted({int(x) for q in qs for x in np.unique(q['mat'])}),
                                d=sorted({k for q in qs for k, (a, _) in q['morphs'].items() if k in DRV and np.abs(a).max() > 2e-4}))
            if any(q.get('sways') for q in qs): pieces[name]['sway'] = 1
        C = {k: np.concatenate(v) for k, v in V.items()}
        idx = np.concatenate(idx).astype(np.uint32)
        M = np.concatenate(morph) if morph else np.zeros((1, 8), np.float32)
        isf = np.concatenate(fing) if fing else np.zeros(1, bool)
        # Finger weights go last, in one run.
        order = np.argsort(isf, kind='stable'); moved = np.empty(len(order), np.int32); moved[order] = np.arange(len(order))
        M, isf = M[order], isf[order]
        C['mo'] = np.where(C['mo'] >= 0, moved[np.maximum(C['mo'], 0)], -1)
        geo = bytearray(); arrs = {}
        def put(k, a, t):
            while len(geo) % 4: geo.append(0)
            a = np.ascontiguousarray(a, t); arrs[k] = [len(geo), a.size, t]; geo.extend(a.tobytes())
        lo = C['P'].min(0) - 0.01; hi = C['P'].max(0) + 0.01
        put('pos', np.round((C['P'] - lo) / (hi - lo) * 65535), '<u2')
        put('nor', np.c_[np.round(C['N'] * 127), np.zeros(nv)], 'i1')
        put('uv', np.round(np.clip(C['UV'], 0, 1) * 65535), '<u2')
        put('joints', C['J'], 'u1')
        Wq = np.round(C['W'] * 255).astype(int); Wq[np.arange(nv), Wq.argmax(1)] += 255 - Wq.sum(1); put('weights', Wq, 'u1')
        put('info', C['info'], 'u1')
        put('aux', np.round(np.clip(C['aux'] / 4, -1, 1) * 32767), '<i2')
        put('morphAt', C['mo'], '<i4')
        ms = max(float(np.abs(M[~isf, :3]).max(initial=0)), 1e-3)
        Mq = np.c_[np.round(M[:, :3] / ms * 32767), M[:, 3], np.round(np.clip(M[:, 4:7] / 2, -1, 1) * 32767)]
        # finger bones, then their weights
        Mq[isf, :3] = M[isf, :3]; Mq[isf, 3:6] = np.round(M[isf, 3:6] * 255); Mq[isf, 6] = 0
        put('morph', Mq, '<i2')
        put('index', idx, '<u4')
        dg = dict(w=digits.CW * 5, h=digits.CH * 2, cols=5, rows=2, aspect=digits.W, pad=digits.PAD, range=digits.RANGE)
        dg.update(getattr(digits, 'HEAD', {}))
        sd = digits.encode(digits.atlas()); dg['h'], dg['w'] = sd.shape[:2]; put('digits', sd, 'u1')
        more = {}
        if self.attrs:
            more['attrs'] = {}
            for k, (sz, t) in self.attrs.items():
                a = np.concatenate(X[k]) if X[k] else np.zeros((0, sz))
                if t == 'u1': put('x_' + k, np.round(np.clip(a, 0, 1) * 255), 'u1'); more['attrs'][k] = ['x_' + k, sz, 1]
                elif t == 'i1': put('x_' + k, np.round(np.clip(a, -1, 1) * 127), 'i1'); more['attrs'][k] = ['x_' + k, sz, 1]
                elif t == 'u2': put('x_' + k, np.round(np.clip(a, 0, 1) * 65535), '<u2'); more['attrs'][k] = ['x_' + k, sz, 1]
                elif t == 'i2': put('x_' + k, np.round(np.clip(a, -1, 1) * 32767), '<i2'); more['attrs'][k] = ['x_' + k, sz, 1]
                elif t == 'byte': put('x_' + k, np.round(np.clip(a, 0, 255)), 'u1'); more['attrs'][k] = ['x_' + k, sz, 0]
                else: put('x_' + k, a, '<f4'); more['attrs'][k] = ['x_' + k, sz, 0]
        if self.maps:
            more['maps'] = {}
            for k, (a, d) in self.maps.items():
                if 'array' in d: put('map_' + k, a, 'u1'); d = {**d, 'blob': 'map_' + k}
                else: blobs[k] = a
                more['maps'][k] = d
        if MAXM_ != MAXM: more['maxMorphs'] = MAXM_
        blobs['geo'] = gzip.compress(bytes(geo), 9, mtime=0)

        def resolve(o):
            if isinstance(o, Tile): return [round(o.x / width, 6), round(o.y / height, 6)]
            if isinstance(o, dict): return {k: resolve(v) for k, v in o.items()}
            if isinstance(o, (list, tuple)): return [resolve(v) for v in o]
            if isinstance(o, np.generic): return o.item()
            return o
        head = dict(version=1, mime='image/webp' if fmt == 'WEBP' else 'image/jpeg', size=[width, height], bsize=[bw, bh], verts=nv, lo=lo.tolist(), hi=hi.tolist(), arrays=arrs, morphScale=ms, fingersAt=int((~isf).sum()),
                    drivers=DRV, mats=self.mats, pieces=pieces, skinMean=SKIN_MEAN.tolist(), hair0=HAIR0,
                    digits=dg, **more,
                    bones=[dict(name=n, parent=p, at=[round(float(v), 6) for v in rig.local[i]]) for i, (n, p) in enumerate(zip(rig.names, rig.parent))],
                    **resolve(meta))
        hooks.call('head', head, self)
        off = 0; head['blobs'] = {}
        for k, b in blobs.items(): head['blobs'][k] = [off, len(b)]; off += len(b)
        js = json.dumps(head, separators=(',', ':')).encode(); js += b' ' * (-len(js) % 4)
        os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
        with open(path, 'wb') as f:
            f.write(b'QBPK' + struct.pack('<I', len(js)) + js)
            for b in blobs.values(): f.write(b)
        gpu = (width * height * 4 + bw * bh * 4 + sum(4 * (d.get('array') or d['size'])[0] * (d.get('array') or d['size'])[1] for _, d in self.maps.values())) * 4 / 3 / 2 ** 20
        print(f'{path}: {os.path.getsize(path) / 2 ** 20:.2f} MB', {k: f'{len(b) / 1e3:.0f}k' for k, b in blobs.items()},
              f'atlas {width}x{height} tex {gpu:.0f} MB, verts {nv}, morphs {nm}, mats {len(self.mats)}')
