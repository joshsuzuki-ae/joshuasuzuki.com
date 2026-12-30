"""Packer hooks of the gear piece. See ../README.md.

Towels, a back plate and padded elbow sleeves, fitted to each of the old
bodies. They join the body in `added`, so pieces after this one shape them
too, and `tiles` takes over any weights and morphs changed since. They
carry no texture: aux holds each point's place on the piece and
qb/gfx/players/pieces/gear.js draws the surface from it."""
import re
import numpy as np
from scipy.ndimage import gaussian_filter, maximum_filter, gaussian_filter1d
from scipy.spatial import cKDTree
from pack import rig, ss, unit, arm_t, weights_from, morphs_from, K_GEAR, K_ARM

TOWEL, PLATE, ELBOW = 40, 41, 42
BODIES = {
    'receiver': ['towel_rear', 'towel_left', 'towel_right', 'backplate', 'elbow_l', 'elbow_r'],
    'quarterback': ['towel_front', 'towel_left', 'towel_right'],
    'lineman': ['towel_rear', 'towel_left', 'towel_right', 'elbow_l', 'elbow_r'],
}
TAU = 2 * np.pi


# ------------------------------------------------------------------ meshes
def quads(rows, cols, nv, wrap=False):
    """Triangles over the chosen rows and columns of an (nu, nv) grid."""
    I = []
    pairs = list(zip(cols, cols[1:])) + ([(cols[-1], cols[0])] if wrap else [])
    for a, b in zip(rows, rows[1:]):
        for i, j in pairs:
            p0, p1, p2, p3 = a * nv + i, a * nv + j, b * nv + i, b * nv + j
            I += [[p0, p2, p1], [p1, p2, p3]]
    return np.array(I, int).reshape(-1, 3)


def normals(P, I):
    fn = np.cross(P[I[:, 1]] - P[I[:, 0]], P[I[:, 2]] - P[I[:, 0]])
    N = np.zeros_like(P)
    for k in range(3): np.add.at(N, I[:, k], fn)
    return unit(N)


def facing(P, I, out):
    fn = np.cross(P[I[:, 1]] - P[I[:, 0]], P[I[:, 2]] - P[I[:, 0]])
    return I if (fn * out[I[:, 0]]).sum() > 0 else I[:, ::-1].copy()


def border(nu, nv, rows=None, cols=None):
    rows = list(range(nu)) if rows is None else rows; cols = list(range(nv)) if cols is None else cols
    ring = [(rows[0], c) for c in cols] + [(r, cols[-1]) for r in rows[1:]] + [(rows[-1], c) for c in cols[-2::-1]] + [(r, cols[0]) for r in rows[-2:0:-1]]
    return np.array([r * nv + c for r, c in ring])


def wall(a, b):
    a2, b2 = np.roll(a, -1), np.roll(b, -1)
    return np.concatenate([np.stack([a, b, a2], 1), np.stack([a2, b, b2], 1)])


def consistent(I, W):
    """Turns wall triangles to run against the edges they share with I."""
    edges = {(int(t[k]), int(t[(k + 1) % 3])) for t in I for k in range(3)}
    same = sum((int(t[0]), int(t[2])) in edges for t in W[::2])
    return W[:, ::-1].copy() if same > len(W) / 4 else W


def samples(qs, step=0.008):
    """Points spread over the surface of some primitives."""
    out = []
    for q in qs:
        T = q['P'][q['L'][0]]
        if not len(T): continue
        e = np.maximum(np.linalg.norm(T[:, 1] - T[:, 0], axis=1), np.linalg.norm(T[:, 2] - T[:, 0], axis=1))
        n = np.clip(np.ceil(e / step), 1, 8).astype(int)
        for k in np.unique(n):
            u, v = np.meshgrid(np.arange(k + 1), np.arange(k + 1)); m = u + v <= k
            u, v = u[m] / k, v[m] / k; B = np.stack([1 - u - v, u, v], 1)
            out.append(np.einsum('kc,tcd->tkd', B, T[n == k]).reshape(-1, 3))
    return np.concatenate(out)


def fill(R):
    """Fills cells without a sample from their neighbors."""
    ok = np.isfinite(R)
    if ok.all(): return R
    if not ok.any(): return np.full_like(R, 0.1)
    g = np.argwhere(ok); _, nn = cKDTree(g).query(np.argwhere(~ok))
    R = R.copy(); R[~ok] = R[ok][nn]; return R


def envelope(X, Y, V, gx, gy, rx, ry):
    """The largest V near each cell (gx, gy)."""
    tree = cKDTree(np.c_[X / rx, Y / ry])
    out = np.full(gx.size, np.nan)
    for i, near in enumerate(tree.query_ball_point(np.c_[gx.ravel() / rx, gy.ravel() / ry], 1.0)):
        if near: out[i] = V[near].max()
    return fill(out.reshape(gx.shape))


def blur(X, s, mode='nearest'):
    return gaussian_filter(X, (*s, *([0] * (X.ndim - 2))), mode=mode)


def bone(name):
    w = np.zeros(len(rig.names)); w[rig.id[name]] = 1; return w


class Body:
    def __init__(self, pk, qs):
        self.qs = [q for q in qs if len(q['L'][0]) and not q.get('only_inside')]
        slot = lambda q: pk.mats[int(q['mat'][0])]
        self.slot = slot
        self.cloth = [q for q in self.qs if re.match(r'(jersey|trim|pants|belt|metal)', slot(q).get('slot', ''))]
        belt = [q['P'] for q in self.qs if slot(q).get('slot') == 'belt']
        pants = [q['P'] for q in self.qs if slot(q).get('slot', '').startswith('pants')]
        if not pants or not self.cloth: raise ValueError('no pants')
        B = np.concatenate(belt) if belt else None
        self.waist = float(np.median(B[:, 1])) if B is not None else float(np.concatenate(pants)[:, 1].max()) - 0.01
        self.cz = float((B[:, 2].min() + B[:, 2].max()) / 2) if B is not None else 0.02
        self.trunk = [self.crop(q, lambda P: (P[:, 1] > 0.7) & (P[:, 1] < 1.5) & (np.abs(P[:, 0]) < 0.4)) for q in self.cloth]
        self.trunk = [q for q in self.trunk if q is not None]
        self.S = samples(self.trunk)
        self.arms = {}
        for s, sg in (('l', 1), ('r', -1)):
            a = [self.crop(q, lambda P: P[:, 0] * sg > 0.25) for q in self.qs if slot(q).get('kind') == K_ARM]
            a = [q for q in a if q is not None]
            if a: self.arms[s] = a

    @staticmethod
    def crop(q, f):
        keep = f(q['P'])
        if keep.sum() < 12: return None
        idx = -np.ones(len(keep), int); idx[keep] = np.arange(keep.sum())
        I = q['L'][0]; I = idx[I[keep[I].all(1)]]
        return dict(P=q['P'][keep], D=q['D'][keep], L=[I], morphs={k: (a[keep], None) for k, (a, _) in q['morphs'].items()})

    def polar(self):
        S = self.S; dx, dz = S[:, 0], S[:, 2] - self.cz
        return np.arctan2(dx, dz), S[:, 1], np.hypot(dx, dz)


def fit(src, G, k=10, soft=(1.0, 1.0), mode='nearest'):
    """Weights and morphs over grid G, taken from the body beneath."""
    sh = G.shape[:2]; P = G.reshape(-1, 3)
    W = blur(weights_from(src, P, k).reshape(*sh, -1), soft, mode)
    M = {n: blur(a.reshape(*sh, 3), soft, mode) for n, (a, _) in morphs_from(src, P, k).items()}
    return W, M


def piece(P, N, aux, W, M, L, sway=None, cast=True):
    # Vertices only a coarser level uses take their normals from it.
    for l in L[1:]:
        bare = ~N.any(1)
        if not bare.any(): break
        N = np.where(bare[:, None], normals(P, l), N)
    return dict(P=P, N=N, aux=np.c_[aux, np.zeros(len(P))], D=np.asarray(W, np.float32), L=L,
                morphs={n: (np.round(a / 2.5e-4) * 2.5e-4, np.zeros_like(a)) for n, a in M.items() if np.abs(a).max() > 6e-4},
                sway=np.zeros(len(P)) if sway is None else sway, cast=cast)


# ------------------------------------------------------------------ towel
def towel(b, where):
    ang = {'front': 0.5, 'rear': np.pi + 0.38, 'left': 1.2, 'right': -1.2}[where]
    long_ = where in ('front', 'rear')
    length, width = (0.33, 0.165) if long_ else (0.30, 0.145)
    nu, nv = 11, 10
    s = np.array([0, 0.025, 0.07, 0.16, 0.28, 0.42, 0.57, 0.72, 0.86, 0.97, 1.0])
    q = np.linspace(-1, 1, nv)
    S_, Q = np.meshgrid(s, q, indexing='ij')
    # gathered where it is tucked in, opening out below
    w = width * (0.62 + 0.38 * ss(0.0, 0.55, S_) ** 0.8)
    top = b.waist + 0.018
    A0, Y0, R0 = b.polar()
    da = (A0 - ang + np.pi) % TAU - np.pi
    near = (np.abs(da) < 1.1) & (Y0 > top - length - 0.05) & (Y0 < top + 0.05)
    da, Y0, R0 = da[near], Y0[near], R0[near]
    r0 = np.percentile(R0[(np.abs(Y0 - b.waist) < 0.03) & (np.abs(da) < 0.3)], 90)
    X = Q * w / 2
    # A rounded, slightly uneven hem.
    Y = top - S_ * length + (0.016 * np.abs(Q) ** 4 + 0.012 * Q + 0.006 * np.sin(Q * 5)) * ss(0.6, 1, S_)
    R = envelope(da * r0, Y0, R0, X, Y, 0.022, 0.022)
    R = maximum_filter(R, size=(3, 3), mode='nearest')
    # falls nearly plumb from the widest point above
    for i in range(2, nu):
        R[i] = np.maximum(R[i], R[i - 1] - 0.12 * (s[i] - s[i - 1]) * length)
    R = np.maximum(R, gaussian_filter(R, (0.8, 1.4), mode='nearest'))
    under = R.copy()
    pleat = np.cos(Q * 2.5 * np.pi + 0.5 + 0.8 * S_) * 0.5 + 0.5
    amp = 0.016 * (0.5 + 0.5 * S_) * ss(0.02, 0.2, S_) * (0.8 + 0.3 * np.sin(Q * 3 + 1))
    R = R + 0.010 + 0.006 * S_ + amp * pleat
    R[1] += 0.004  # the roll over the belt
    R[0] = under[0] - (0.02 if long_ else 0.012)
    A = ang + X / r0
    D = np.stack([np.sin(A), 0 * A, np.cos(A)], -1)
    C = np.stack([0 * A, Y, np.full_like(A, b.cz)], -1)
    G = C + D * R[..., None]
    W, M = fit(b.trunk, C + D * under[..., None], 12, (1.2, 2.0))
    if where == 'rear':
        # Across the seat, share the pull of both thighs so it keeps its width.
        even = (0.6 * ss(0.1, 0.6, S_))[..., None]
        W = W * (1 - even) + W.mean(1, keepdims=True) * even
    # The free end hangs partly from the hips.
    hold = ((0.35 if where == 'rear' else 0.25) * ss(0.1, 1, S_))[..., None]
    W = W * (1 - hold) + bone('pelvis') * hold
    th = 0.005
    inner = G - D * th
    P = np.concatenate([G.reshape(-1, 3), inner.reshape(-1, 3)]); n = nu * nv
    aux = np.stack([Q, S_, np.zeros_like(Q)], -1).reshape(-1, 3)
    aux2 = aux.copy(); aux2[:, 2] = 1
    out = D.reshape(-1, 3)

    def level(rows, cols):
        o = facing(P, quads(rows, cols, nv), np.r_[out, out])
        e = border(nu, nv, rows, cols)
        return np.concatenate([o, o[:, ::-1] + n, consistent(o, wall(e, e + n))])
    rows, cols = list(range(nu)), list(range(nv))
    L = [level(rows, cols), level([0, 1, 3, 5, 7, 9, 10], [0, 2, 4, 5, 7, 9]), level([1, 4, 7, 10], [0, 3, 6, 9])]
    N = normals(P, L[0][:len(L[0]) - 4 * (nu + nv - 2)])
    two = lambda X_: np.concatenate([X_.reshape(n, -1)] * 2)
    sway = np.tile(ss(0.04, 1.0, S_).ravel(), 2)
    return piece(P, N, np.r_[aux, aux2], two(W), {k: two(v) for k, v in M.items()}, L, sway)


# ------------------------------------------------------------------ back plate
def backplate(b):
    nu, nv = 9, 13
    s = np.array([0, 0.06, 0.16, 0.32, 0.5, 0.68, 0.84, 0.95, 1.0]); q = np.linspace(-1, 1, nv)
    S_, Q = np.meshgrid(s, q, indexing='ij')
    hw = 0.128 * (1 - 0.36 * S_ ** 1.6) * (0.92 + 0.08 * ss(0, 0.16, S_)) * (1 - 0.12 * ss(0.9, 1, S_))
    X = Q * hw
    top = b.waist + 0.03
    Y = top - S_ * (0.155 - 0.035 * Q ** 2)
    S = b.S[b.S[:, 2] < b.cz]
    raw = envelope(S[:, 0], S[:, 1], -S[:, 2], X, Y, 0.014, 0.014)
    raw = (raw + raw[:, ::-1]) / 2
    # A stiff shell: one smooth arc per row, bridging the hollow of the spine.
    Z = np.zeros_like(raw)
    for i in range(nu):
        A = np.c_[np.ones(nv), X[i] ** 2, X[i] ** 4]
        w = np.ones(nv)
        for _ in range(6):
            co = np.linalg.lstsq(A * w[:, None], raw[i] * w, rcond=None)[0]
            Z[i] = A @ co
            w = np.where(raw[i] > Z[i], 3.0, 1.0)
        Z[i] += 0.8 * max(0, (raw[i] - Z[i]).max())
    Z = gaussian_filter1d(Z, 0.8, axis=0, mode='nearest')
    Z = np.maximum(Z, raw)
    # The top slips under the jersey.
    tuck = ss(0.0, 0.24, S_)
    base = np.stack([X, Y, -(Z + 0.008 * tuck - 0.014 * (1 - tuck))], -1)
    D = unit(np.stack([X * 2.5, 0 * X, -np.ones_like(X)], -1))
    edge = np.minimum(1 - np.abs(Q), np.minimum(S_, 1 - S_) * 1.6)
    dome = (0.004 + 0.008 * ss(0.0, 0.4, edge) * (0.6 + 0.4 * (1 - Q ** 2))) * (0.2 + 0.8 * tuck)
    G = base + D * dome[..., None]
    W, M = fit(b.trunk, base, 12, (1.2, 2.5))
    # Held at the belt; below it mostly rigid on the pelvis, following the thighs a little.
    mean = W[4:].reshape(-1, W.shape[-1]).mean(0)
    rigid = 0.6 * mean + 0.4 * bone('pelvis')
    k = (0.6 * ss(0.2, 0.7, S_))[..., None]
    W = (1 - k) * W + k * rigid
    M = {n: (1 - k / 2) * v + k / 2 * v.reshape(-1, 3).mean(0) for n, v in M.items()}
    # skirt back into the cloth
    back = np.stack([X * 0.96, Y + 0.004 * S_, -np.minimum(raw - 0.01, -base[..., 2] - 0.01)], -1)
    n = nu * nv
    P = np.concatenate([G.reshape(-1, 3), back.reshape(-1, 3)])
    out = np.r_[D.reshape(-1, 3), D.reshape(-1, 3)]
    aux = np.stack([Q, S_, np.zeros_like(Q)], -1).reshape(-1, 3); aux2 = aux.copy(); aux2[:, 2] = 1

    def level(rows, cols):
        o = facing(P, quads(rows, cols, nv), out)
        e = border(nu, nv, rows, cols)
        return np.concatenate([o, consistent(o, wall(e, e + n))])
    L = [level(list(range(nu)), list(range(nv))), level([0, 2, 4, 6, 8], [0, 2, 4, 6, 8, 10, 12]), level([2, 5, 8], [0, 4, 8, 12])]
    N = normals(P, L[0])
    # The face keeps its own normals, so the skirt does not round it off.
    N[:n] = normals(P, L[0][:2 * (nu - 1) * (nv - 1)])[:n]
    two = lambda X_: np.concatenate([X_.reshape(n, -1)] * 2)
    return trim(piece(P, N, np.r_[aux, aux2], two(W), {k: two(v) for k, v in M.items()}, L, cast=False))


def trim(p):
    """Drops vertices no level uses."""
    used = np.unique(np.concatenate([l.ravel() for l in p['L']]))
    idx = -np.ones(len(p['P']), int); idx[used] = np.arange(len(used))
    for k in ('P', 'N', 'aux', 'D', 'sway'): p[k] = p[k][used]
    p['morphs'] = {k: (a[used], d[used]) for k, (a, d) in p['morphs'].items()}
    p['L'] = [idx[l] for l in p['L']]
    return p


# ------------------------------------------------------------------ elbow sleeve
def arm_frame(t, s):
    a, e, w = rig['upperarm_' + s], rig['lowerarm_' + s], rig['hand_' + s]
    u, f = unit(e - a), unit(w - e)
    k = ss(0.85, 1.15, t)[..., None]
    C = (1 - k) * (a + t[..., None] * (e - a)) + k * (e + (t[..., None] - 1) * (w - e))
    ax = unit((1 - k) * u + k * f)
    # the point of the elbow lies opposite the bend
    bend = unit(f - u)
    back = unit(-(bend - (ax @ bend)[..., None] * ax))
    side = np.cross(ax, back)
    return C, back, side


def elbow(b, s):
    src = b.arms[s]
    S = samples(src, 0.006)
    t, _ = arm_t(S)
    m = (t > 0.6) & (t < 1.5); S, t = S[m], t[m]
    C0, B0, F0 = arm_frame(t, s)
    r = S - C0
    # recenter on the arm's own middle
    ts = np.array([0.76, 0.775, 0.82, 0.89, 0.95, 1.0, 1.05, 1.11, 1.18, 1.25, 1.305, 1.32])
    nv = 16; nu = len(ts)
    ang = np.arange(nv) / nv * TAU
    off = np.zeros((nu, 3))
    for i, ti in enumerate(ts):
        sel = np.abs(t - ti) < 0.05
        if sel.sum() < 10: continue
        x, y = (r[sel] * B0[sel]).sum(1), (r[sel] * F0[sel]).sum(1)
        c, bb, ff = arm_frame(np.array(ti), s)
        off[i] = bb * (x.max() + x.min()) / 2 + ff * (y.max() + y.min()) / 2
    off = gaussian_filter1d(off, 1.5, axis=0, mode='nearest')
    C, B, F = arm_frame(ts, s); C = C + off
    o2 = np.stack([np.interp(t, ts, off[:, j]) for j in range(3)], 1)
    r = r - o2
    x, y = (r * B0).sum(1), (r * F0).sum(1)
    A0, R0 = np.arctan2(y, x), np.hypot(x, y)
    T, A = np.meshgrid(ts, ang, indexing='ij')
    A3 = np.r_[A0 - TAU, A0, A0 + TAU]
    R = envelope(A3, np.tile(t, 3), np.tile(R0, 3), A, T, 0.35, 0.045)
    mode = ('nearest', 'wrap')
    R = maximum_filter(R, size=3, mode=mode)
    R = np.maximum(R, gaussian_filter(R, (0.8, 0.8), mode=mode))
    D = np.cos(A)[..., None] * B[:, None] + np.sin(A)[..., None] * F[:, None]
    base = C[:, None] + D * R[..., None]
    da = (A + np.pi) % TAU - np.pi
    pad = np.exp(-((T - 1.01) / 0.15) ** 2 - (da / 0.95) ** 2)
    lift = 0.004 + 0.010 * ss(0.2, 0.75, pad)
    lift[0] = lift[-1] = -0.008
    G = base + D * lift[..., None]
    W, M = fit(src, base, 6, (0.6, 0.6), ('nearest', 'wrap', 'nearest'))
    P = G.reshape(-1, 3); out = D.reshape(-1, 3)
    v = (T - ts[0]) / (ts[-1] - ts[0])
    aux = np.stack([np.cos(A), np.sin(A), v], -1).reshape(-1, 3)
    level = lambda rows, cols: facing(P, quads(rows, cols, nv, wrap=True), out)
    L = [level(list(range(nu)), list(range(nv))), level([0, 1, 3, 5, 7, 10, 11], list(range(0, nv, 2))), level([1, 4, 6, 10], list(range(0, nv, 2)))]
    return piece(P, normals(P, L[0]), aux, W.reshape(-1, W.shape[-1]), {k: a.reshape(-1, 3) for k, a in M.items()}, L, cast=False)


# ------------------------------------------------------------------ hooks
def material(name):
    if name.startswith('towel'): return dict(slot='towel', kind=K_GEAR, cloth=1.0, metal=0.0, bump=1.0, trims=[], rough=0.92, gearKit=TOWEL)
    if name == 'backplate': return dict(slot='gear', kind=K_GEAR, cloth=-0.3, metal=0.0, bump=1.0, trims=['gear2'], rough=0.4, part='backplate', gearKit=PLATE)
    return dict(slot='sleeves', kind=K_GEAR, cloth=0.8, metal=0.0, bump=1.0, trims=[], rough=0.7, gearKit=ELBOW)


_old, _made = set(), {}


def source(src, prefix, kw, pk):
    # Only the old bodies: newer ones bring their own accessories.
    if prefix in BODIES and (kw.get('opts') or {}).get('gear_fix'): _old.add(prefix)


def build(b, n):
    if n.startswith('towel_'): return towel(b, n[6:])
    if n == 'backplate': return backplate(b)
    return elbow(b, n[-1]) if n[-1] in b.arms else None


def added(out, src, prefix, pk):
    if prefix not in _old or not out.get('body'): return
    try: b = Body(pk, out['body'])
    except ValueError: return
    made = {n: p for n in BODIES[prefix] if (p := build(b, n)) is not None}
    for k in [k for k in out if k.startswith('towel_')]: del out[k]
    _made[prefix] = {}
    for n, p in made.items():
        p.update(UV=np.zeros((len(p['P']), 2)), tile=pk.white, face=False, faces=[], inside=True,
                 mat=np.full(len(p['P']), pk.mat(**material(n))))
        out[n] = [p]
        _made[prefix][n] = (p, p['D'].copy(), {k: a.copy() for k, (a, _) in p['morphs'].items()})


def tiles(pk):
    """Follows weights and correctives that later pieces gave the body alone."""
    for body, made in _made.items():
        qs = pk.pieces.get(f'{body}/body')
        if not qs: continue
        try: b = Body(pk, qs)
        except ValueError: continue
        for n, (p, W0, M0) in made.items():
            if not any(q is p for q in pk.pieces.get(f'{body}/{n}', [])): continue
            now = build(b, n)
            if now is None or len(now['P']) != len(p['P']): continue
            if now['D'].shape == p['D'].shape == W0.shape and np.array_equal(p['D'], W0): p['D'] = now['D']
            mo = dict(p['morphs'])
            for k, (a, d) in now['morphs'].items():
                if k not in mo and k not in M0: mo[k] = (a, d)
                elif k in mo and k in M0 and np.array_equal(mo[k][0], M0[k]): mo[k] = (a, d)
            p['morphs'] = mo
