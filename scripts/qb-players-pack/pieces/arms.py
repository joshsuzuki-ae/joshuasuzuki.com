"""Packer hooks of the arms piece. See ../README.md.

The quarterback's arms: a play-call band fitted to the left forearm and
moving with it, and for the view from inside his head a finer, shaped
forearm and a rolled hem on three-quarter sleeves.
"""
import re
import numpy as np
from scipy.spatial import cKDTree
from scipy.ndimage import gaussian_filter1d, maximum_filter1d
import pack
from pack import rig, unit, ss, arm_t, weld, vnormals, K_GEAR
import fingers

BODY = 'quarterback'
BAND = (1.39, 1.73)      # along the forearm, 1 at the elbow and 2 at the wrist
CARD = np.radians(20)    # where the main window faces: 0 toward the thumb, 90 out of the palm
BACK = -110              # degrees from the main window to the second, seen from outside
HEM = 1.5                # where a three-quarter sleeve ends (dress.js)
TAGS = dict(band=50, hem=51)

state = {}


# ------------------------------------------------------------------ frames
class Frame:
    """A cylinder about the bone from a to b, in the left arm's space."""
    def __init__(self, a, b, t0, ref, toward):
        self.a, self.t0 = a, t0
        self.L = np.linalg.norm(b - a); self.ax = (b - a) / self.L
        self.e1 = unit(ref - self.ax * (ref @ self.ax))
        self.e2 = np.cross(self.ax, self.e1)
        if self.e2 @ toward < 0: self.e2 = -self.e2
        self.c = np.zeros(2)

    def loc(self, P):
        q = P - self.a
        return q @ self.ax / self.L + self.t0, q @ self.e1 - self.c[0], q @ self.e2 - self.c[1]

    def at(self, t, r, ang):
        t, r, ang = np.broadcast_arrays(t, r, ang)
        x, y = r * np.cos(ang) + self.c[0], r * np.sin(ang) + self.c[1]
        return self.a + ((t - self.t0) * self.L)[..., None] * self.ax + x[..., None] * self.e1 + y[..., None] * self.e2

    def dir(self, ang):
        ang = np.asarray(ang)
        return np.cos(ang)[..., None] * self.e1 + np.sin(ang)[..., None] * self.e2


def fore_frame():
    FR = fingers.data()['FR'].astype(float)
    return Frame(rig['lowerarm_l'], rig['hand_l'], 1.0, FR[0], FR[2])


def center(F, P, lo, hi):
    t, x, y = F.loc(P); m = (t > lo) & (t < hi)
    if not m.any(): return
    F.c = F.c + [(x[m].min() + x[m].max()) / 2, (y[m].min() + y[m].max()) / 2]


def radii(F, P, I, ts, angs):
    """Distance from the frame's axis to the mesh at each station and angle."""
    t, x, y = F.loc(P); T, X, Y = t[I], x[I], y[I]
    lo, hi = T.min(1), T.max(1)
    D = np.c_[np.cos(angs), np.sin(angs)]
    R = np.full((len(ts), len(angs)), np.nan)
    for i, g in enumerate(ts):
        m = (lo <= g) & (hi > g)
        if not m.any(): continue
        tt, xx, yy = T[m], X[m], Y[m]
        pts = []
        for k in range(3):
            j = (k + 1) % 3
            d = tt[:, j] - tt[:, k]; d = np.where(np.abs(d) < 1e-12, 1e-12, d)
            u = (g - tt[:, k]) / d; on = (u >= 0) & (u <= 1)
            pts.append((on, np.c_[xx[:, k] + u * (xx[:, j] - xx[:, k]), yy[:, k] + u * (yy[:, j] - yy[:, k])]))
        # two crossings per triangle
        order = np.argsort(~np.stack([p[0] for p in pts], 1), axis=1, kind='stable')
        S = np.stack([p[1] for p in pts], 1); n = np.arange(len(S))
        A, B = S[n, order[:, 0]], S[n, order[:, 1]]
        E = B - A
        den = D[:, None, 0] * E[None, :, 1] - D[:, None, 1] * E[None, :, 0]
        den = np.where(np.abs(den) < 1e-12, 1e-12, den)
        s = (A[None, :, 0] * E[None, :, 1] - A[None, :, 1] * E[None, :, 0]) / den
        u = (A[None, :, 0] * D[:, None, 1] - A[None, :, 1] * D[:, None, 0]) / den
        ok = (u >= -1e-6) & (u <= 1 + 1e-6) & (s > 0)
        v = np.where(ok, s, -np.inf).max(1)
        R[i] = np.where(np.isfinite(v), v, np.nan)
    for i in range(len(ts)):
        bad = np.isnan(R[i])
        if bad.all(): continue
        if bad.any(): R[i, bad] = np.interp(angs[bad], angs[~bad], R[i, ~bad], period=2 * np.pi)
    good = ~np.isnan(R[:, 0])
    if not good.any(): return None
    for j in range(len(angs)): R[:, j] = np.interp(ts, ts[good], R[good, j])
    return R


def soften(R, st=1.0, sa=1.0):
    return gaussian_filter1d(gaussian_filter1d(R, sa, axis=1, mode='wrap'), st, axis=0, mode='nearest')


# ------------------------------------------------------------------ meshes
def grid(nr, na, rows=None, cols=None):
    """Triangles of a closed tube of nr rings of na points."""
    rows = np.arange(nr) if rows is None else np.asarray(rows)
    cols = np.arange(na) if cols is None else np.asarray(cols)
    out = []
    for r0, r1 in zip(rows[:-1], rows[1:]):
        for c0, c1 in zip(cols, np.roll(cols, -1)):
            a, b, c, d = r0 * na + c0, r0 * na + c1, r1 * na + c0, r1 * na + c1
            out += [(a, c, b), (b, c, d)]
    return np.array(out, int)


def outward(P, I, F, probe):
    """Turns the winding so that the probed triangles face away from the axis."""
    T = P[I[probe]]; n = np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0])
    _, x, y = F.loc(T.mean(1)); r = x[:, None] * F.e1 + y[:, None] * F.e2
    return (n * r).sum() < 0


def tube(F, ts, R, angs, lods=()):
    """A tube through R[len(ts), len(angs)]. lods: (rows, cols) subsets."""
    na = len(angs); nr = len(ts)
    ts = np.broadcast_to(np.asarray(ts, float).reshape(-1, 1) if np.ndim(ts) == 1 else ts, R.shape)
    P = F.at(ts, R, angs[None, :]).reshape(-1, 3)
    I = grid(nr, na)
    mid = (nr // 2) * na * 2
    flip = outward(P, I, F, slice(mid, mid + na * 2))
    L = [I] + [grid(nr, na, r, c) for r, c in lods]
    if flip: L = [l[:, ::-1].copy() for l in L]
    return P, L


def nearest(src_P, src_I, Q, k=10):
    """Barycentric samples of a mesh at the points nearest Q: (indices, weights)."""
    T = src_P[src_I]; C = T.mean(1)
    _, nn = cKDTree(C).query(Q, k=min(k, len(T)))
    A, B, Cc = T[nn, 0], T[nn, 1], T[nn, 2]; q = Q[:, None]
    v0, v1, v2 = B - A, Cc - A, q - A
    d00, d01, d11 = (v0 * v0).sum(-1), (v0 * v1).sum(-1), (v1 * v1).sum(-1)
    d20, d21 = (v2 * v0).sum(-1), (v2 * v1).sum(-1)
    den = np.maximum(d00 * d11 - d01 * d01, 1e-18)
    v = (d11 * d20 - d01 * d21) / den; w = (d00 * d21 - d01 * d20) / den
    bc = np.clip(np.stack([1 - v - w, v, w], -1), 0, 1); bc /= bc.sum(-1, keepdims=True) + 1e-12
    hit = (bc[..., :, None] * T[nn]).sum(2)
    best = np.linalg.norm(hit - q, axis=-1).argmin(1); n = np.arange(len(Q))
    return src_I[nn[n, best]], bc[n, best]


def take(X, S):
    idx, bc = S
    return np.einsum('nk,nk...->n...', bc, X[idx])


def follow(q, src, S):
    """Gives q the weights, hand offset and shapes of the surface under it."""
    q['D'] = take(src['D'], S).astype(np.float32)
    aux = q['aux'].copy(); aux[:, 3] = take(src['aux'][:, 3], S); q['aux'] = aux
    q['morphs'] = lean({k: (take(a, S), None) for k, (a, _) in src['morphs'].items()})


def lean(M):
    """Leaves out shapes too small to see."""
    return {k: v for k, v in M.items() if np.abs(v[0]).max() > 6e-4}


# ------------------------------------------------------------------ forearm
def trim(p, t0):
    """The part of an arm below t0; what is above hides in the sleeve."""
    t = arm_t(p['P'])[0]; I = p['I'][(t[p['I']] > t0).any(1)]
    used, inv = np.unique(I, return_inverse=True)
    q = dict(p); q['I'] = inv.reshape(-1, 3)
    for k in pack.PER_VERTEX:
        if k in p: q[k] = p[k][used]
    q['attrs'] = {k: v[used] for k, v in p['attrs'].items()}
    q['morphs'] = {k: (a[used], None if b is None else b[used]) for k, (a, b) in p['morphs'].items()}
    return q, used


def subdivide(p, used):
    """Splits every triangle in four along a smooth surface. Edges on the
    open ends stay straight, so the wrist keeps meeting the hand."""
    P, N, I = p['P'], p['N'], p['I']
    inv = weld(P)
    E = np.concatenate([I[:, [0, 1]], I[:, [1, 2]], I[:, [2, 0]]])
    key = np.sort(E, 1); uk, ei = np.unique(key, axis=0, return_inverse=True); ei = ei.ravel()
    wk = np.sort(inv[uk], 1)
    W = np.sort(inv[E], 1); wu, wc = np.unique(W, axis=0, return_counts=True)
    count = {tuple(e): c for e, c in zip(wu.tolist(), wc.tolist())}
    edge = np.array([count[tuple(e)] < 2 for e in wk.tolist()])
    a, b = uk[:, 0], uk[:, 1]
    M = (P[a] + P[b]) / 2
    pa = M - ((M - P[a]) * N[a]).sum(1, keepdims=True) * N[a]
    pb = M - ((M - P[b]) * N[b]).sum(1, keepdims=True) * N[b]
    M2 = M + 0.75 * ((pa + pb) / 2 - M)
    # welded copies of one edge get one point
    _, first, wi = np.unique(wk, axis=0, return_index=True, return_inverse=True)
    M2 = M2[first][wi.ravel()]; M2[edge] = M[edge]
    avg = lambda X: np.concatenate([X, (X[a] + X[b]) / 2])
    n = len(P); m = len(I)
    ab, bc, ca = n + ei[:m], n + ei[m:2 * m], n + ei[2 * m:]
    i0, i1, i2 = I.T
    T = np.concatenate([np.c_[i0, ab, ca], np.c_[ab, i1, bc], np.c_[ca, bc, i2], np.c_[ab, bc, ca]])
    q = dict(p)
    q.update(P=np.concatenate([P, M2]), N=unit(avg(N)), UV=avg(p['UV']), D=avg(p['D']).astype(np.float32), I=T,
             mid=T[:0], far=T[:0], attrs={k: avg(v) for k, v in p['attrs'].items()},
             morphs={k: (avg(d), None if e is None else avg(e)) for k, (d, e) in p['morphs'].items()})
    if 'seat' in p: q['seat'] = avg(p['seat'])
    q['arms_src'] = (used[np.r_[np.arange(n), a]], used[np.r_[np.arange(n), b]])
    return q


def lobe(t, ang, t0, a0, lt, la):
    d = (ang - np.radians(a0) + np.pi) % (2 * np.pi) - np.pi
    return np.exp(-((t - t0) / lt) ** 2 - (d / np.radians(la)) ** 2)


def muscles(t, ang):
    """Relief of the forearm's muscles, in yards."""
    r = (0.0050 * lobe(t, ang, 1.18, -15, 0.26, 45)      # brachioradialis
         + 0.0055 * lobe(t, ang, 1.22, 115, 0.27, 50)    # flexors
         + 0.0035 * lobe(t, ang, 1.24, -105, 0.25, 45)   # extensors
         - 0.0028 * lobe(t, ang, 1.30, 52, 0.26, 16)     # groove between the two masses
         - 0.0022 * lobe(t, ang, 1.40, -160, 0.28, 14)   # along the ulna
         + 0.0016 * lobe(t, ang, 1.66, 80, 0.16, 9)      # flexor tendons
         + 0.0014 * lobe(t, ang, 1.66, 108, 0.16, 9)
         + 0.0022 * lobe(t, ang, 1.76, -150, 0.06, 22))  # head of the ulna
    return 0.7 * r * ss(0.95, 1.12, t) * (1 - ss(1.70, 1.85, t))


def shape(q, F, side):
    m = np.array([side, 1, 1.])
    P = q['P'] * m
    t, x, y = F.loc(P); ang = np.arctan2(y, x)
    d = muscles(t, ang)
    P2 = (P + F.dir(ang) * d[:, None]) * m
    q['N'] = unit(q['N'] + vnormals(P2, q['I']) - vnormals(q['P'], q['I']))
    q['P'] = P2
    return q


# ------------------------------------------------------------------ wristband
def band(F, arm, fine):
    na = 32
    angs = CARD + np.pi + np.arange(na) / na * 2 * np.pi   # the seam lies opposite the main window
    t0, t1 = BAND
    body = np.linspace(t0 + 0.014, t1 - 0.014, 7)
    ts = np.r_[t0 + 0.006, t0, t0 + 0.004, body, t1 - 0.004, t1, t1 - 0.006]
    probe = np.clip(ts, t0, t1)
    R0 = radii(F, arm['P'], arm['I'], probe, angs)
    R1 = radii(F, fine['P'], fine['I'], probe, angs)
    if R0 is None or R1 is None: return None
    skin = np.maximum(R0, R1)
    # a smooth shell that hugs the arm without standing far off it
    R = np.maximum(soften(maximum_filter1d(skin, 3, axis=1, mode='wrap'), 0.7, 1.5), skin)
    rel = (angs - CARD + np.pi) % (2 * np.pi) - np.pi
    off_back = np.abs((rel - np.radians(BACK) + np.pi) % (2 * np.pi) - np.pi)
    # a flatter, raised panel under each window
    panel = np.maximum(ss(1.1, 0.8, np.abs(rel)), ss(1.0, 0.7, off_back))
    u = (ts - t0) / (t1 - t0)
    # stiff cloth tapers a little less than the arm under it
    stiff = R + 0.15 * (R.max(0) - R) * panel * (1 - ss(0.5, 0.9, u))[:, None]
    lift = 0.0032 + 0.0020 * panel[None, :] * (ss(0.0, 0.14, u) * ss(1.0, 0.8, u))[:, None]
    lift = lift + 0.0005 * np.sin(np.pi * np.clip(u, 0, 1))[:, None]
    edge = np.ones(len(ts)); edge[[0, -1]] = 0; edge[[1, -2]] = 0.3; edge[[2, -3]] = 0.8
    off = np.where(edge[:, None] > 0, lift * edge[:, None] + 0.0010, -0.004)
    base = np.where(edge[:, None] > 0, stiff, np.minimum(R0, R1))
    nr = len(ts)
    mid = ([0, 1, 3, 6, 9, 11, 12], np.arange(0, na, 2))
    far = ([1, 6, 11], np.arange(0, na, 4))
    P, L = tube(F, ts, base + off, angs, (mid, far))
    under = F.at(probe[:, None], R0, angs[None, :]).reshape(-1, 3)
    # aux: arc length around from the main window, distance along from the middle, both in decimeters
    circ = stiff.mean() + 0.005
    arc = ((np.arange(na) / na) * 2 - 1) * np.pi * circ * 10
    along = (ts - (t0 + t1) / 2) * F.L * 10
    return dict(P=P, L=L, under=under, arc=arc, along=along, na=na, nr=nr, circ=circ)


def unwrap(P, L, aux, na, nr, arc_end):
    """Opens the tube at its seam so the arc coordinate does not jump."""
    n = len(P); extra = np.arange(nr) * na
    idx = np.r_[np.arange(n), extra]
    out = []
    for I in L:
        I = I.copy(); col = I % na
        # triangles that close the loop: those touching column 0 from the far side
        far = (col > na // 2).any(1)
        I = np.where(far[:, None] & (col == 0), n + I // na, I); out.append(I)
    A = aux[idx].copy(); A[n:, 0] = arc_end
    return idx, out, A


# ------------------------------------------------------------------ hem
def hem(F, fine, m):
    """A rolled hem over the end of a three-quarter sleeve."""
    na = 32; angs = np.arange(na) / na * 2 * np.pi
    # (offset along the arm from the sleeve's end, height over the skin)
    prof = np.array([(-0.090, -0.0008), (-0.078, 0.0013), (-0.055, 0.0019), (-0.030, 0.0024), (-0.014, 0.0028),
                     (-0.004, 0.0026), (0.003, 0.0016), (0.005, 0.0000), (-0.004, -0.0030)])
    ts = HEM + prof[:, 0]
    P0 = fine['P'] * m
    R = radii(F, P0, fine['I'], ts, angs)
    if R is None: return None
    R = np.maximum(soften(R, 0.8, 0.7), R)
    P, L = tube(F, ts, R + prof[:, 1:2], angs)
    under = F.at(ts[:, None], R, angs[None, :]).reshape(-1, 3)
    v = np.repeat(np.arange(len(ts)) / (len(ts) - 1), na)
    a = np.tile(angs, len(ts))
    aux = np.c_[v, np.cos(a), np.sin(a), np.zeros(len(v))]
    return dict(P=P * m, N=vnormals(P, L[0]) * m, L=[L[0] if m[0] > 0 else L[0][:, ::-1].copy()], under=under * m, aux=aux)


# ------------------------------------------------------------------ hooks
def is_arm(p):
    return p['part'] == 'body' and p['mat'] == 'skin' and 'rest' in p and 'seat' in p and len(p['I']) > 100


def source(src, prefix, kw, pk):
    if prefix != BODY: return
    state.clear()
    arms = [p for p in src.prims if is_arm(p)]
    left = [p for p in arms if p['P'][:, 0].mean() > 0]; right = [p for p in arms if p['P'][:, 0].mean() < 0]
    if len(left) != 1 or len(right) != 1: return
    F = fore_frame(); center(F, left[0]['P'], 1.4, 1.8)
    state.update(F=F, arms={})
    more = []
    J = [p['P'] for p in src.prims if p['part'] == 'body' and re.match('jersey|trim', p['mat'])]
    J = np.concatenate(J) if J else np.zeros((0, 3)); J = J[np.abs(J[:, 0]) > 0.3]
    cuff = float(np.percentile(arm_t(J)[0], 99)) if len(J) else 0.0
    if 0.3 < cuff < 1.0: state['cuff'] = cuff
    cut = min(0.5, cuff - 0.14) if len(J) else 0.0
    keep = list(src.prims)
    for side, p in ((1, left[0]), (-1, right[0])):
        q = shape(subdivide(*trim(p, cut)), F, side)
        q['arms'] = 'fine'
        plain = {**p, 'arms': 'plain'}
        keep = [plain if o is p else o for o in keep]
        state['arms'][side] = (plain, q); more.append(q)
    B = band(F, left[0], state['arms'][1][1]) if any(p['part'] == 'wristband' for p in keep) else None
    if B:
        S = nearest(left[0]['P'], left[0]['I'], B['under'])
        name = pack.material(src, 'gear@arms_band', slot='gear', rough=0.7, cloth=0.4, recolor=True)
        q = pack.prim(name, B['P'], B['L'][0], take(left[0]['D'], S), part='wristband', mid=B['L'][1], far=B['L'][2],
                      seat=take(left[0]['seat'], S), morphs={k: (take(a, S), None) for k, (a, _) in left[0]['morphs'].items()})
        q['arms'] = 'band'; state['band'] = B
        keep = [p for p in keep if p['part'] != 'wristband']; more.append(q)
    src.prims = keep + more


def mat(m, c):
    if c.prefix != BODY or not state: return None
    kind = c.p.get('arms')
    if kind == 'band': return {**m, 'arms': TAGS['band']}
    return None


def prim(q, c):
    if c.prefix != BODY or not state: return None
    p = c.p; kind = p.get('arms')
    if kind == 'band':
        B = state['band']; na, nr = B['na'], B['nr']
        if len(q['P']) != len(B['P']): return None
        aux = q['aux'].copy()
        aux[:, 0] = np.tile(B['arc'], nr); aux[:, 1] = np.repeat(B['along'], na); aux[:, 2] = 0
        idx, L, aux = unwrap(B['P'], q['L'], aux, na, nr, -B['arc'][0])
        r = dict(q)
        for k in ('P', 'N', 'UV', 'D', 'sway', 'mat'): r[k] = q[k][idx]
        r['morphs'] = {k: (a[idx], None if b is None else b[idx]) for k, (a, b) in q['morphs'].items()}
        if 'x' in q: r['x'] = {k: a[idx] for k, a in q['x'].items()}
        r.update(L=L, aux=aux, arms=('band', 1, B['under'][idx]))
        return r
    if kind not in ('fine', 'plain'): return None
    side = 1 if p['P'][:, 0].mean() > 0 else -1
    if kind == 'fine': return {**q, 'only_inside': True, 'cast': False, 'arms': ('fine', side, None)}
    return {**q, 'inside': False, 'arms': ('plain', side, None)}


def shell(pk, G, kind, side):
    n = len(G['P']); none = np.zeros((0, 3), int)
    m = pk.mat(slot='sleeves', kind=K_GEAR, cloth=1.0, metal=0.0, bump=1.0, trims=[], rough=0.7, arms=TAGS[kind])
    return dict(P=G['P'], N=G['N'], UV=np.zeros((n, 2)), D=np.zeros((n, 28), np.float32), L=[G['L'][0], none, none], aux=G['aux'],
                sway=np.zeros(n), tile=pk.white, morphs={}, face=False, faces=[], cast=False, inside=True, only_inside=True,
                mat=np.full(n, m), arms=(kind, side, G['under']))


def find(qs, kind, side):
    return next((q for q in qs if q.get('arms') and q['arms'][0] == kind and q['arms'][1] == side), None)


def added(out, src, prefix, pk):
    if prefix != BODY or not state: return
    qs = out.get('body', [])
    for side in (1, -1):
        fine = find(qs, 'fine', side)
        if fine is None: continue
        m = np.array([side, 1, 1.]); f = dict(P=fine['P'], I=fine['L'][0])
        if not (side > 0 and 'band' in state):
            G = hem(state['F'], f, m)
            if G:
                h = shell(pk, G, 'hem', side)
                follow(h, fine, nearest(fine['P'], fine['L'][0], h['arms'][2])); qs.append(h)


def extra(pk, meta, A):
    """Takes the weights and shapes once more, after every other piece has had its say."""
    if not state or BODY + '/body' not in pk.pieces: return
    qs = pk.pieces[BODY + '/body']; F = state['F']
    for side in (1, -1):
        plain, fine = find(qs, 'plain', side), find(qs, 'fine', side)
        if plain is None or fine is None: continue
        a, b = state['arms'][side][1]['arms_src']
        if len(fine['P']) != len(a): continue
        if len(plain['P']) == len(state['arms'][side][0]['P']) and np.allclose(plain['P'], state['arms'][side][0]['P'], atol=1e-5):
            avg = lambda X: (X[a] + X[b]) / 2
        else:
            S = nearest(plain['P'], plain['L'][0], fine['P']); avg = lambda X: take(X, S)
        fine['D'] = avg(plain['D']).astype(np.float32)
        fine['morphs'] = lean({k: (avg(d), None if e is None else avg(e)) for k, (d, e) in plain['morphs'].items()})
        aux = fine['aux'].copy(); aux[:, 3] = avg(plain['aux'][:, 3]); fine['aux'] = aux
        if 'x' in plain: fine['x'] = {**fine.get('x', {}), **{k: avg(v) for k, v in plain['x'].items()}}
    for q in qs + pk.pieces.get(BODY + '/wristband', []):
        if not q.get('arms') or q['arms'][2] is None: continue
        kind, side, under = q['arms']
        src = find(qs, 'plain' if kind == 'band' else 'fine', side)
        if src is None: continue
        follow(q, src, nearest(src['P'], src['L'][0], under))
    r = lambda v: [round(float(x), 5) for x in v]
    B = state.get('band')
    meta['arms'] = dict(body=BODY, elbow=r(F.a), wrist=r(rig['hand_l']), thumb=r(F.e1), palm=r(F.e2), hem=HEM, span=list(BAND), cuff=round(state.get('cuff', -9.0), 3),
                        bones=[rig.id[n] for n in ('lowerarm_l', 'hand_l', 'lowerarm_r', 'hand_r')],
                        **({'band': [round(float((BAND[1] - BAND[0]) * F.L * 5), 4), round(float(B['circ'] * 10), 4), round(float(np.radians(BACK) * B['circ'] * 10), 4)]} if B else {}))
