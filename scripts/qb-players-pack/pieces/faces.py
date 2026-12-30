"""Packer hooks of the faces piece. See ../README.md.

Pushes each face further toward its own character inside the helmet's
clearance, opens the lids a little, gives beards and brows clumps, strands
and broken edges in the face tiles, and hands the shader the place of each
point on the eyeball so that it can draw every player's own iris."""
import zlib
import numpy as np, cv2
from scipy.spatial import cKDTree
from pack import HAIR0, SKIN_MEAN, LUM, adjacency, bake, cover, dilate, img, lin, rs, srgb, ss, unit, vnormals, weld

MM = 1 / 914.4

# Sculpt strokes per face, in mm (nosew, bridgew, mouthw are shares of the
# width). gain stretches the shape the face came with. open raises the upper
# lid; tilt raises the outer corner. bulk lifts the beard off the skin.
FACES = {
    'corner':      dict(gain=1.6, nosew=.16, bridgew=.10, nosez=-1.5, nosey=.5, mouthw=.10, lip=1.6, zyg=3, hollow=3, open=1.3, tilt=.6, bulk=1.5),
    'quarterback': dict(gain=1.6, nosew=-.12, nosez=4, nosey=-1.5, hump=2.5, lip=-.8, chinw=2.5, jaw=2.5, hollow=2.5, brow=1.5, open=1.0, bulk=.5),
    'linebacker':  dict(gain=1.5, nosew=.14, nosez=1.5, hump=3, crook=3, tip=2.5, mouthw=.06, frown=2.5, jaw=3, chinw=3, brow=2, glabella=1.5, open=.6, tilt=-.3, bulk=3),
    'sprinter':    dict(gain=1.6, nosew=.12, nosez=-1, nosey=-2, lip=2.0, muzzle=2.5, zyg=3, hollow=3.5, jaw=-2.5, chinw=-2.5, open=1.6, tilt=-.5, bulk=0),
    'tackle':      dict(gain=1.5, nosew=.18, bridgew=.2, tip=2.5, nosey=1, mouthw=.12, lip=1.2, full=4, jowl=3, open=1.0, tilt=1.0, bulk=2),
    'guard':       dict(gain=1.4, nosew=.12, tip=1.5, nosez=1, nosey=1, lip=-1.0, full=4, jowl=3, frown=1.5, brow=1.5, open=.8, tilt=-.5, bulk=3.5),
    'kicker':      dict(gain=1.6, nosew=-.14, nosez=1, nosey=3, hump=-1.5, mouthw=-.08, lip=-.5, frown=-2, chinw=-2.5, jaw=-1.5, open=1.6, bulk=0),
    'nose':        dict(gain=1.5, nosew=.22, bridgew=.2, nosez=-1, mouthw=.12, lip=2.0, muzzle=2.5, full=3.5, jowl=3, jaw=3, brow=1.5, open=.9, bulk=3),
    'safety':      dict(gain=1.6, nosew=.08, bridgew=.2, nosez=-1.5, hump=-1, zyg=4, lip=.8, jaw=2, open=.9, tilt=1.3, bulk=1.5),
    'veteran':     dict(gain=1.6, nosew=-.04, nosez=4, nosey=-2, hump=3, crook=1, lip=-1.0, frown=2.5, hollow=4, zyg=3, open=.7, tilt=-.8, bulk=1.5),
    'slot':        dict(gain=1.6, nosew=.10, mouthw=.12, lip=1.0, frown=-1.5, jaw=3, chinw=3, zyg=2.5, hollow=1.5, open=1.2, bulk=1),
    'fullback':    dict(gain=1.6, nosew=.16, bridgew=.25, nosez=-2.5, crook=-2.5, tip=2, frown=3, jaw=3, chinw=3.5, brow=2, glabella=2, open=.6, tilt=-.3, bulk=2.5),
    'end':         dict(gain=1.6, nosew=.10, bridgew=.25, nosez=3.5, nosey=-1.5, hump=2, lip=.8, jaw=3, chinw=3, brow=2, open=1.0, bulk=3.5),
    'back':        dict(gain=1.6, nosew=.18, tip=3, nosez=-2.5, nosey=3, mouthw=.10, lip=1.8, muzzle=2, frown=-1.5, full=4, jowl=2, open=1.6, tilt=.4, bulk=.5),
    'edge':        dict(gain=1.4, nosew=.04, nosez=2, nosey=-1, hump=1.5, mouthw=-.05, frown=1.5, zyg=3, hollow=2.5, jaw=-2, open=.7, tilt=1.0, bulk=1.5),
}
PLAIN = dict(gain=1.4, open=1.0, bulk=1.5)
_cache = {}


def _slot(src, p):
    return src.mats.get(p['mat'], {}).get('extras', {}).get('slot', p['mat'].split('@')[0])


def _sm(A, X, it=3, k=.5):
    for _ in range(it): X = (1 - k) * X + k * (A @ X)
    return X


def _blob(P, c, r):
    X = P.copy(); X[:, 0] = np.abs(X[:, 0])
    return np.exp(-(((X - np.asarray(c)) / np.asarray(r)) ** 2).sum(1))


def _eye(E, N):
    """Centre, radius and gaze frame of one eyeball."""
    # Normals of a sphere point away from its centre.
    M = np.zeros((3, 3)); b = np.zeros(3)
    for p, n in zip(E, N):
        Q = np.eye(3) - np.outer(n, n); M += Q; b += Q @ p
    c = np.linalg.solve(M, b)
    R = float(np.median(np.linalg.norm(E - c, axis=1)))
    f = unit(N.mean(0))
    r = unit(np.cross([0, 1., 0], f)); u = np.cross(f, r)
    return c, R, np.stack([r, u, f], 1)


def _room(P, pk, fit):
    """Distance from each point to the nearest helmet of its fit."""
    pts = []
    for prefix, src in getattr(pk, 'sources', {}).items():
        if prefix != 'helmet-' + fit: continue
        for p in src.prims:
            if p['part'] in ('visor', 'mouthguard') or not len(p['I']): continue
            T = p['P'][p['I']]
            pts += [p['P'], T.mean(1)]
            for a in (.25, .5, .75):
                for i in range(3): pts.append(T[:, i] * a + T[:, (i + 1) % 3] * (1 - a))
    if not pts: return None
    return cKDTree(np.concatenate(pts)).query(P)[0]


# How strongly each kind of stroke is applied.
EASE = dict(nosez=.7, nosey=.55, hump=.7, crook=.7, tip=.7, frown=.6, hollow=.7, zyg=.8, bulk=.7, nosew=.9, bridgew=.6, tilt=.5)


def _sculpt(P, N, s):
    s = {k: v * EASE.get(k, 1.) for k, v in s.items()}
    g = lambda k: s.get(k, 0.) * MM
    sg = np.sign(P[:, 0])[:, None] * [1., 0, 0]
    D = np.zeros_like(P); h = np.zeros(len(P))
    fr = ss(.10, .13, P[:, 2])
    D += sg * (g('jaw') * _blob(P, [.062, 1.858, .095], [.03, .025, .035]))[:, None]
    D += sg * (g('chinw') * _blob(P, [.025, 1.83, .155], [.02, .02, .03]))[:, None]
    h += g('zyg') * _blob(P, [.055, 1.922, .14], [.018, .012, .03])
    h -= g('hollow') * _blob(P, [.048, 1.888, .145], [.015, .017, .03])
    h += g('full') * _blob(P, [.045, 1.885, .14], [.025, .028, .04])
    h += g('jowl') * _blob(P, [.045, 1.85, .135], [.02, .02, .035])
    h += g('brow') * _blob(P, [.035, 1.966, .17], [.026, .009, .03]) * fr
    h += g('glabella') * _blob(P, [0, 1.968, .17], [.012, .01, .03])
    D[:, 0] += P[:, 0] * s.get('nosew', 0) * _blob(P, [0, 1.902, .18], [.03, .016, .03])
    D[:, 0] += P[:, 0] * s.get('bridgew', 0) * _blob(P, [0, 1.93, .175], [.02, .02, .03])
    D[:, 2] += g('nosez') * _blob(P, [0, 1.912, .19], [.022, .03, .035])
    D[:, 1] += g('nosey') * _blob(P, [0, 1.905, .19], [.022, .022, .035])
    D[:, 2] += g('hump') * _blob(P, [0, 1.93, .182], [.014, .014, .025])
    D[:, 0] += g('crook') * _blob(P, [0, 1.915, .188], [.02, .022, .03])
    h += g('tip') * _blob(P, [0, 1.902, .193], [.010, .010, .013])
    D[:, 0] += P[:, 0] * s.get('mouthw', 0) * _blob(P, [0, 1.868, .17], [.045, .02, .03])
    # Lips swell forward together, so that they stay closed.
    D[:, 2] += g('lip') * _blob(P, [0, 1.867, .182], [.026, .013, .02])
    D[:, 2] += g('muzzle') * _blob(P, [0, 1.87, .175], [.035, .025, .03])
    D[:, 1] -= g('frown') * _blob(P, [.029, 1.868, .165], [.014, .014, .03])
    return D + N * h[:, None]


def _lids(X, eyes, s):
    """Slides the lids over the eyeballs: up to open, and tilted at the outer corner."""
    out = np.zeros_like(X)
    op, tilt = s.get('open', 1.0) * .65 * MM, s.get('tilt', 0.) * EASE['tilt'] * MM
    for (c, R, G), side in zip(eyes, (1, -1)):
        q = (X - c) @ G
        d = np.linalg.norm(q, axis=1)
        w = ss(R + 11 * MM, R + 3 * MM, d) * ss(-2 * MM, 6 * MM, q[:, 2])
        if not (w > 0).any(): continue
        xo = q[:, 0] * side / MM; y = q[:, 1] / MM
        mid = np.exp(-((xo - 1.5) / 11) ** 2)
        up = ss(-1.5, 1.5, y)
        dy = (op * up - .25 * op * (1 - up)) * mid + tilt * np.clip((xo - 1) / 12, -1, 1.2)
        m = q.copy(); m[:, 1] += dy * w
        m = unit(m) * d[:, None]
        out += (m - q) @ G.T
    return out


def _pockets(sk, inv, n):
    """Vertices that lie only in the small islands of the layout: the insides of mouth and eyes."""
    m = cover([(sk['UV'], sk['I'])], 512, 512)
    cnt, lab, st, _ = cv2.connectedComponentsWithStats(m.astype(np.uint8), connectivity=4)
    if cnt < 3: return np.zeros(n, bool)
    big = 1 + np.argmax(st[1:, cv2.CC_STAT_AREA])
    cen = np.clip((sk['UV'][sk['I']].mean(1) * 512).astype(int), 0, 511)
    out = np.zeros(n, bool); out[inv[sk['I'][lab[cen[:, 1], cen[:, 0]] == big].ravel()]] = True
    return ~out


def _follow(X, inner, blend):
    if blend is None: return X
    X = X.copy(); X[inner] = (X[blend[0]] * blend[1][..., None]).sum(1); return X


def source(src, prefix, kw, pk):
    if not prefix.startswith('head-') or not kw.get('faces'): return
    sk = next((p for p in src.prims if _slot(src, p) == 'skin' and p['part'] == 'body' and p['morphs']), None)
    ey = next((p for p in src.prims if _slot(src, p) == 'eyes' and p['part'] == 'body'), None)
    if sk is None or ey is None or sk.get('nouv'): return
    if '_faces' in ey['attrs']: return  # a copy of a head already shaped
    fit = 'heavy' if 'heavy' in prefix else 'lean'
    E, EN = ey['P'], unit(ey['N'])
    sides = [E[:, 0] > 0, E[:, 0] <= 0]
    if min(m.sum() for m in sides) < 12: return
    eyes = [_eye(E[m], EN[m]) for m in sides]
    if not all(10 * MM < R < 20 * MM and abs(c[1] - 1.949) < .02 for c, R, _ in eyes): return

    # Where each point lies on the eyeball, in units of 10 mm seen along the gaze.
    loc = np.zeros((len(E), 2))
    for m, (c, R, G) in zip(sides, eyes):
        q = EN[m] @ G
        loc[m] = q[:, :2] * (R / MM / 10) * np.where(q[:, 2:] < 0, 1.3, 1.0)
    ey['attrs'] = {**ey['attrs'], '_faces': loc}

    P, I = sk['P'], sk['I']
    inv = weld(P); n = inv.max() + 1
    first = np.zeros(n, int); first[inv] = np.arange(len(P))
    W = P[first]; A = adjacency(inv, I)
    N0 = vnormals(P, I)[first]
    Ns = unit(_sm(A, N0, 6))
    # The inside of the mouth follows the lips around it.
    x, y, z = np.abs(W[:, 0]), W[:, 1], W[:, 2]
    inner = _pockets(sk, inv, n) & (x < .04) & (y > 1.83) & (y < 1.91)
    outer = np.where(~inner)[0]
    near = np.arange(n); blend = None
    if inner.any() and len(outer) > 8:
        dist, nn = cKDTree(W[outer]).query(W[inner], k=8)
        wt = 1 / (dist + 2 * MM) ** 2; blend = (outer[nn], wt / wt.sum(1, keepdims=True))
        near[inner] = outer[nn[:, 0]]

    free = ss(.085, .125, z) * ss(1.846, 1.862, y) * ss(1.961, 1.953, y) * ss(.075, .058, x)
    room = _room(W, pk, fit)
    if room is None: room = (4 + 14 * free) * MM
    keep = ss(1.79, 1.825, y) * ss(2.0, 1.975, y) * ss(.05, .09, z)
    de = np.minimum(*[np.linalg.norm(W - c, axis=1) for c, _, _ in eyes])
    R = eyes[0][1]
    hold = ss(R + 2 * MM, R + 14 * MM, de)

    morphs = dict(sk['morphs'])
    for f in kw['faces']:
        name = f.get('morph')
        if name not in morphs or name not in ey['morphs']: continue
        s = FACES.get(f.get('name'), PLAIN)
        base = morphs[name][0][first]; bn = morphs[name][1]
        moved = [(c + ey['morphs'][name][0][m].mean(0), r, G) for m, (c, r, G) in zip(sides, eyes)]
        shift = np.where((W[:, 0] > 0)[:, None], moved[0][0] - eyes[0][0], moved[1][0] - eyes[1][0])
        add = (s.get('gain', 1.4) - 1) * .75 * _sm(A, base - shift, 4)
        add = add / np.maximum(1, np.linalg.norm(add, axis=1, keepdims=True) / (5 * MM))
        add += _sculpt(W[near], Ns[near], s)
        if s.get('bulk') and f.get('hairmask') is not None:
            hm = rs(img(f['hairmask'], 'L'), 256, 256)
            uv = np.clip((sk['UV'][first] * 256).astype(int), 0, 255)
            cov = _sm(A, hm[uv[:, 1], uv[:, 0]], 8) * ss(1.90, 1.885, y) * (1 - .7 * _blob(W, [0, 1.875, .18], [.04, .02, .04]))
            add += Ns[near] * (cov[near] * s['bulk'] * EASE['bulk'] * MM)[:, None]
        add = _follow(_sm(A, add, 3), inner, blend) * (keep * hold)[:, None]

        # Stay inside the helmet: outward moves take at most half the room left,
        # and no point travels much further than the faces already did.
        out = ((base + add) * Ns).sum(1); was = (base * Ns).sum(1)
        cap = np.minimum(np.maximum(room - 2 * MM, 0) * .55, (3 + 11 * free) * MM)
        cap = np.maximum(cap, was)
        grow = np.maximum(out - was, 0)
        k = np.where(grow > 1e-9, np.clip((cap - was) / np.maximum(grow, 1e-9), 0, 1), 1.)
        L = np.linalg.norm(add, axis=1)
        k = np.minimum(k, (3 + 4 * free) * MM / np.maximum(L, 1e-9))
        tot = np.linalg.norm(base + add, axis=1); most = np.maximum(np.linalg.norm(base, axis=1), (4 + 10 * free) * MM)
        k = np.minimum(k, np.where(tot > most, np.clip(1 - (tot - most) / np.maximum(L, 1e-9), 0, 1), 1.))
        k = k[near]
        for _ in range(3): k = np.minimum(k, _sm(A, k, 4))
        k = _sm(A, k, 6)
        add = _follow(add * k[:, None], inner, blend)
        add = add + _lids(W + base + add, moved, s)
        D = base + add
        dn = vnormals(P + D[inv], I) - vnormals(P + base[inv], I)
        morphs[name] = (D[inv], (bn if bn is not None else vnormals(P + base[inv], I) - vnormals(P, I)) + dn)
    sk['morphs'] = morphs


def mat(m, c):
    if c.slot == 'eyes' and c.prefix.startswith('head-') and '_faces' in c.p['attrs']: return {**m, 'faces': 1}


def prim(q, c):
    loc = c.p['attrs'].get('_faces')
    if loc is not None and len(loc) == len(q['P']):
        q['aux'] = q['aux'].copy(); q['aux'][:, 1:3] = loc


def extra(pk, meta, A):
    if _cache.get('done'): meta['faces'] = {'v': 1}


# ---------------------------------------------------------------- tiles

def _noise(n, sig, g):
    sig = np.broadcast_to(np.asarray(sig, float), 2)
    a = g.standard_normal((n, n)).astype(np.float32)
    a = cv2.GaussianBlur(a, (0, 0), sigmaX=float(sig[1]), sigmaY=float(sig[0]))
    return (a - a.mean()) / (a.std() + 1e-9)


def _blur(a, s): return cv2.GaussianBlur(np.asarray(a, np.float32), (0, 0), s)


def _layout(p, n):
    key = ('layout', n)
    if key in _cache: return _cache[key]
    M, m = bake([p], [np.c_[p['P'], p['N']]], n, n)
    # The largest island is the outside of the head; the others are pockets.
    cnt, lab, st, _ = cv2.connectedComponentsWithStats(m.astype(np.uint8), connectivity=4)
    main = lab == (1 + np.argmax(st[1:, cv2.CC_STAT_AREA])) if cnt > 1 else m
    main = cv2.dilate(main.astype(np.uint8), np.ones((5, 5), np.uint8)) > 0
    M = dilate(M, m & main)
    P = M[..., :3]
    S = _blur(P, 2)
    gy, gx = np.gradient(S, axis=(0, 1))
    _cache[key] = dict(P=P, N=unit(M[..., 3:]), main=main.astype(np.float32), gx=gx, gy=gy)
    return _cache[key]


def _flow(L, d3):
    """Pixel direction of a direction in body space."""
    a, b = L['gx'], L['gy']
    aa, ab, bb = (a * a).sum(-1), (a * b).sum(-1), (b * b).sum(-1)
    ad, bd = (a * d3).sum(-1), (b * d3).sum(-1); det = aa * bb - ab * ab + 1e-24
    v = np.stack([(bb * ad - ab * bd) / det, (aa * bd - ab * ad) / det], -1)
    return (v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)).astype(np.float32)


def _smear(a, flow, steps, step=1.2):
    n = a.shape[0]
    yy, xx = np.mgrid[0:n, 0:n].astype(np.float32)
    acc = a.copy(); tot = 1.
    for s in (1, -1):
        px, py = xx.copy(), yy.copy()
        for i in range(steps):
            ix = np.clip(px.astype(int), 0, n - 1); iy = np.clip(py.astype(int), 0, n - 1)
            px += s * step * flow[iy, ix, 0]; py += s * step * flow[iy, ix, 1]
            w = 1 - i / (steps + 1)
            acc += w * cv2.remap(a, px, py, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT); tot += w
    acc /= tot
    acc -= _blur(acc, 8)
    return acc / (acc.std() + 1e-9)


def _strands(n, flow, dens, count, length, g, width=1):
    """Short tapered strokes along `flow`, drawn where `dens` is. Returns coverage and shade."""
    cov = np.zeros((n, n), np.float32); sh = np.zeros((n, n), np.float32)
    w = dens.ravel().astype(np.float64); tot = w.sum()
    if tot < 1 or count < 1: return cov, sh
    pick = g.choice(w.size, size=count, p=w / tot)
    py, px = np.divmod(pick, n)
    px = px + g.random(count); py = py + g.random(count)
    ang = g.normal(0, .28, count); ca, sa = np.cos(ang), np.sin(ang)
    ln = length * g.uniform(.6, 1.4, count); val = g.uniform(.45, 1.9, count)
    K = 4
    pts = [np.c_[px, py]]
    for _ in range(K):
        ix = np.clip(px.astype(int), 0, n - 1); iy = np.clip(py.astype(int), 0, n - 1)
        fx, fy = flow[iy, ix, 0], flow[iy, ix, 1]
        px = px + (fx * ca - fy * sa) * ln / K; py = py + (fx * sa + fy * ca) * ln / K
        pts.append(np.c_[px, py])
    pts = np.round(np.stack(pts, 1) * 4).astype(np.int32)
    for i in range(count):
        q = pts[i]
        cv2.polylines(cov, [q], False, 1.0, width, cv2.LINE_AA, 2)
        cv2.polylines(sh, [q], False, float(val[i]), width, cv2.LINE_8, 2)
    return cov, sh


def skin(A, B, c):
    f = c.face
    if not f or c.kind != 'skin' or not c.prefix.startswith('head-'): return None
    p = c.prims[c.idx[0]]
    n = 640
    A = rs(A, n, n); B = rs(B, n, n).copy()
    L = _layout(p, n)
    P, main = L['P'], L['main']
    x, y, z = P[..., 0], P[..., 1], P[..., 2]; ax = np.abs(x)
    sg = np.where(x < 0, -1., 1.).astype(np.float32)
    g = np.random.default_rng(zlib.crc32(str(f.get('name')).encode()))
    occ = .55 + .45 * (rs(img(f['orm']), n, n)[..., 0] if f.get('orm') is not None else np.ones((n, n), np.float32))
    t = lin(A) / occ[..., None]
    h = B[..., 3].astype(np.float32)

    # Take the tile apart into skin and hair.
    solid = ss(.55, .9, h)[..., None]
    under = np.clip((t - h[..., None] * HAIR0) / np.maximum(1 - h, .25)[..., None], SKIN_MEAN * .3, SKIN_MEAN * 1.5)
    under = under * (1 - solid) + SKIN_MEAN * solid
    under = np.where(h[..., None] < .02, t, under)
    was = np.where(h > .9, np.clip(t.mean(-1) / np.maximum(h * HAIR0, 1e-3), .5, 2), 1.)

    fr = ss(.10, .13, z)
    brow = ss(1.952, 1.957, y) * ss(1.985, 1.978, y) * ss(.006, .01, ax) * ss(.075, .068, ax) * fr * main
    beard = ss(1.945, 1.935, y) * ss(1.77, 1.79, y) * ss(.04, .07, z) * main
    beard = beard * (1 - ss(1.90, 1.91, y) * ss(.06, .05, ax))
    zone = np.maximum(brow, beard)

    if 'flow' not in _cache:
        ang = np.arctan2(ax, z - .07)
        st = ss(1.862, 1.872, y) * ss(.042, .03, ax)
        o = .15 + st * (.15 + 22 * ax)
        d3 = np.stack([sg * o * np.cos(ang), -np.ones_like(x), -o * np.sin(ang)], -1)
        u = np.clip((ax - .013) / .051, 0, 1)
        b3 = np.stack([sg, 1.2 - 1.4 * ss(0, .45, u) - .4 * ss(.7, 1, u), -.5 * u - .1], -1)
        d3 = d3 * (1 - brow[..., None]) + b3 * brow[..., None]
        _cache['flow'] = _flow(L, d3)
    flow = _cache['flow']

    # Brows sit a touch lower, where the brim leaves them in view.
    yy, xx = np.mgrid[0:n, 0:n].astype(np.float32)
    low = cv2.remap(h, xx, yy - 1.5, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
    h1 = h + (np.clip(np.maximum(h * .9, low) * 1.08, 0, 1) - h) * brow

    soft = _blur(h1, 3.0); wide = _blur(h1, 6.0)
    top = float(np.percentile(soft[beard > .5], 97)) if (beard > .5).any() else 0.
    thick = float(ss(.6, .85, top))
    clump = _smear(_noise(n, 2.2, g), flow, 6, 1.3)
    fine = _smear(_noise(n, .9, g), flow, 6, 1.2)
    patch = _noise(n, 10, g)
    grain = _noise(n, .8, g)

    # Strands reach past the edge of a thick beard.
    dense = np.maximum(ss(.45, .75, _blur(h1, 5)) * beard * thick, ss(.3, .6, soft) * brow)
    near = np.clip(_blur(dense, 4) * 2, 0, 1) * zone
    area = float((near > .3).sum())
    cov, sh = _strands(n, flow, (near * (soft > .1)) ** 1.5, int(min(area * .2, 12000)), 11, g)
    sh = np.where(sh > 0, sh, 1.)
    edge = np.clip(1 - np.abs(_blur(dense, 4) - .5) * 2.2, 0, 1) * zone

    h2 = h1 + edge * (.16 * clump + .14 * fine + .05 * patch)
    h2 = np.maximum(h2, cov * .7 * ss(.1, .35, wide) * edge)
    # Stubble gathers in soft patches and specks.
    thin = beard * ss(.15, .3, soft) * (1 - thick)
    h2 = h2 + thin * (.07 * grain + .04 * fine + .04 * patch)
    h2 = np.clip(h2, 0, 1)
    h2 = h + (h2 - h) * zone

    # Shade of the hair: clumps, single strands and broad variation.
    det = 1 + .22 * clump + .2 * fine + .08 * patch
    det = det * (1 + .4 * (sh - 1) * cov)
    det = det * (.6 + .4 * was)
    det = np.clip(det, .45, 2.0)
    det = 1 + (det - 1) * zone * ss(.6, .9, h2)

    # Skin under the hair keeps a known brightness, from which the shader
    # reads the finer coverage back out of the color.
    ul = under @ LUM; ml = SKIN_MEAN @ LUM
    known = under * (np.clip(ul, ml * .85, ml * 1.1) / np.maximum(ul, 1e-3))[..., None]
    kw = (ss(.25, .5, wide) * zone * ss(.4, .6, ul / ml) * .8)[..., None]
    under = under * (1 - kw) + known * kw
    # Occlusion stays out of that band, so that brightness tells coverage.
    occ = occ + (np.maximum(occ, .9) - occ) * kw[..., 0]

    # A little more form around the nose, cheeks and mouth.
    G = lambda c_, r: np.exp(-((((np.stack([ax, y, z], -1) - np.asarray(c_)) / np.asarray(r)) ** 2).sum(-1))) * fr * main
    s = FACES.get(f.get('name'), PLAIN)
    hollow = np.clip(.04 + .012 * s.get('hollow', 0) - .012 * s.get('full', 0), 0, .09)
    form = 1 - hollow * G([.05, 1.888, .145], [.016, .018, .04]) - .06 * G([.021, 1.915, .17], [.007, .016, .03]) \
        - .10 * G([0, 1.848, .175], [.016, .005, .03]) - .08 * G([.019, 1.948, .165], [.007, .009, .03]) \
        + .06 * G([.05, 1.922, .145], [.016, .009, .04]) + .05 * G([0, 1.92, .185], [.006, .02, .03])
    form = 1 + (form - 1) * (1 - kw[..., 0])
    under = under * form[..., None]

    out = (under * (1 - h2[..., None]) + (h2 * HAIR0 * det)[..., None]) * occ[..., None]
    B[..., 3] = h2
    lift = _blur((.5 * clump + .3 * fine) * ss(.5, .9, h2) * zone + .8 * _blur(dense, 2.5), .9)
    gy, gx = np.gradient(lift)
    k = 1.1
    nx = B[..., 0] * 2 - 1 - gx * k; ny = B[..., 1] * 2 - 1 + gy * k
    l = np.maximum(np.hypot(nx, ny) / .9, 1)
    B[..., 0] = nx / l * .5 + .5; B[..., 1] = ny / l * .5 + .5
    _cache['done'] = True
    return srgb(out).astype(np.float32), B
