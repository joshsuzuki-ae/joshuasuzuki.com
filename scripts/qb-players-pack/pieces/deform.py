"""Packer hooks of the deform piece. See ../README.md.

Evens out the bone weights of the crotch and elbows and fits
corrective shapes that give back the volume linear skinning loses in deep
bends. Rest positions stay as they are. Shapes are fields over body space,
so layers that overlap (belt, pants, socks, sleeves) move together, and
nothing changes at wrists, ankles or the neck.
qb/gfx/players/pieces/deform.js drives the shapes with the curves below."""
import re
import numpy as np
import scipy.sparse as sp
from scipy.spatial import cKDTree
from scipy.spatial.transform import Rotation
from hooks import data
from pack import rig, ss, unit, arm_t, weld

BODIES = ('receiver', 'quarterback', 'lineman')
DRIVERS = ['deform_elbow_l', 'deform_elbow_r']
MAXM = 7  # four build shapes and up to three correctives
BI = rig.id
SIDES = (('l', 1.0), ('r', -1.0))
CLOTH = re.compile(r'^(jersey|trim|pants|belt|socks|sleeves|skin)')
WORN = re.compile(r'^(towel|brace|elbow|backplate|warmer)')
MINE = re.compile(r'^(hip_|knee_|deform_)')

# (start, full) of each curve in radians; deform.js reads them from the pack.
HIP = (0.4, 2.2)
KNEE = (0.4, 2.2)
ELBOW = (0.85, 2.4)

# Strength and reach (yards) of each corrective.
KNEE_GAIN, KNEE_MOST = 0.85, 0.08
ELBOW_GAIN, ELBOW_MOST = 1.0, 0.05
HIP_GAIN, HIP_MOST = 0.7, 0.04
DONE = {}


def curve(r, x):
    return ss(r[0], r[1], x)


def lerp(a, b, t): return a + (b - a) * t


def leg(s): return [BI[f'{b}_{s}'] for b in ('thigh', 'calf', 'foot', 'ball')]
def arm(s): return [BI[f'{b}_{s}'] for b in ('upperarm', 'lowerarm', 'hand', 'fingers')]


def hip_angle(R, s):
    v = R @ unit(rig[f'calf_{s}'] - rig[f'thigh_{s}'])
    return np.arctan2(v[2], -v[1])


def knee_angle(R, s):
    d = unit(rig[f'foot_{s}'] - rig[f'calf_{s}'])
    return np.arccos(np.clip((R @ d) @ d, -1, 1))


def elbow_angle(R, s):
    u = unit(rig[f'lowerarm_{s}'] - rig[f'upperarm_{s}']); d = unit(rig[f'hand_{s}'] - rig[f'lowerarm_{s}'])
    return np.arccos(np.clip((R @ d) @ u, -1, 1))


def drive(L):
    """L: local rotations (28, 3, 3)."""
    o = {}
    for s, _ in SIDES:
        o[f'hip_{s}'] = float(curve(HIP, hip_angle(L[BI[f'thigh_{s}']], s)))
        o[f'knee_{s}'] = float(curve(KNEE, knee_angle(L[BI[f'calf_{s}']], s)))
        o[f'deform_elbow_{s}'] = float(curve(ELBOW, elbow_angle(L[BI[f'lowerarm_{s}']], s)))
    return o


def poses():
    q = np.load(data('deform', 'poses.npz'))['q'].astype(float)
    q /= np.linalg.norm(q, axis=2, keepdims=True)
    return [Rotation.from_quat(x).as_matrix() for x in q]


# ------------------------------------------------------------------ fields
class Field:
    """Smooths values over space on a thinned set of points. `apart` keeps
    the two legs from mixing where the thighs touch."""
    def __init__(self, P, cell=0.012, r=0.03, apart=None):
        K = P.copy()
        if apart is not None: K[:, 0] += apart
        _, first, inv = np.unique(np.floor(K / cell).astype(int), axis=0, return_index=True, return_inverse=True)
        self.inv = inv.ravel(); n = len(first)
        self.cnt = np.bincount(self.inv, minlength=n).astype(float)
        self.S = sp.csr_matrix((1 / self.cnt[self.inv], (self.inv, np.arange(len(P)))), (n, len(P)))
        C = self.S @ K
        d, nn = cKDTree(C).query(C, k=min(24, n))
        w = np.exp(-(d / r) ** 2) + 1e-9; w /= w.sum(1, keepdims=True)
        self.A = sp.csr_matrix((w.ravel(), (np.repeat(np.arange(n), nn.shape[1]), nn.ravel())), (n, n))
        d, nn = cKDTree(C).query(K, k=min(8, n))
        w = 1 / (d + 0.008) ** 2; w /= w.sum(1, keepdims=True)
        self.U = sp.csr_matrix((w.ravel(), (np.repeat(np.arange(len(P)), nn.shape[1]), nn.ravel())), (len(P), n))

    def __call__(self, X, it=2):
        Y = self.S @ X
        for _ in range(it): Y = self.A @ Y
        return self.U @ Y


def crotch_of(P, I):
    """Height at which the legs meet."""
    T = P[I]; x = T[..., 0]
    cross = (x.min(1) < -0.002) & (x.max(1) > 0.002)
    y = T[cross][..., 1].mean(1); y = y[(y > 0.8) & (y < 1.15)]
    return float(np.clip(y.min(), 0.92, 1.06)) if len(y) else 1.0


def apart_of(P, D, crotch):
    lean = D[:, leg('l')].sum(1) - D[:, leg('r')].sum(1)
    sg = np.where(np.abs(lean) > 0.2, np.sign(lean), np.sign(P[:, 0]))
    return 0.06 * sg * (1 - ss(crotch - 0.06, crotch + 0.01, P[:, 1]))


def reweigh(P, D, waist, crotch):
    x, y = P[:, 0], P[:, 1]; ax = np.abs(x)
    L, R = leg('l'), leg('r')
    trunk = [BI[n] for n in ('root', 'pelvis', 'spine_01', 'spine_02', 'spine_03')]
    armw = D[:, arm('l') + arm('r') + [BI['pad_l'], BI['pad_r']]].sum(1)
    H0 = np.c_[D[:, L].sum(1), D[:, R].sum(1)]
    T0 = D[:, trunk]; t0 = T0.sum(1)
    own = H0.sum(1) + t0  # what this edit shares out
    w0 = np.clip(H0.sum(1) / np.maximum(own, 1e-6), 0, 1)

    # The crotch: the given weights jump from the pelvis on the seam to one
    # thigh just beside it. Even that out above the crotch, where doing so
    # opens no gap in deep stances, and let both thighs share the seam.
    near = (1 - ss(0.06, 0.12, ax)) * ss(crotch + 0.01, crotch + 0.06, y) * (1 - ss(waist - 0.08, waist - 0.02, y))
    even = np.clip(Field(P, 0.01, 0.03, apart_of(P, D, crotch))(w0[:, None], 3)[:, 0], 0, 1)
    w = lerp(w0, even, near)
    side0 = np.where(w0 > 1e-3, H0[:, 0] / np.maximum(H0.sum(1), 1e-6), (x > 0) * 1.0)
    spread = lerp(0.012, 0.03, ss(crotch - 0.07, crotch + 0.01, y))
    share = ss(crotch - 0.08, crotch - 0.02, y) * (1 - ss(0.08, 0.14, ax)) * (1 - ss(waist - 0.08, waist - 0.02, y))
    side = lerp(side0, ss(-spread, spread, x), share)

    T = T0 + np.array([0, 1e-4, 0, 0, 0]); T /= T.sum(1, keepdims=True)
    N = D.copy(); N[:, L + R] = 0
    N[:, trunk] = T * ((1 - w) * own)[:, None]
    for s, sh in (('l', side), ('r', 1 - side)):
        N[:, BI[f'thigh_{s}']] = w * own * sh
    k = (np.maximum(near, share) > 0) * (1 - ss(0.05, 0.3, armw)) * (own > 0.5)
    O = lerp(D, N, k[:, None])

    # Elbows: an even blend, wider on the side the arm folds into.
    t, _ = arm_t(P)
    for s, sg in SIDES:
        up, lw = BI[f'upperarm_{s}'], BI[f'lowerarm_{s}']
        tot = O[:, up] + O[:, lw]
        u_, l_ = unit(rig[f'lowerarm_{s}'] - rig[f'upperarm_{s}']), unit(rig[f'hand_{s}'] - rig[f'lowerarm_{s}'])
        inner = unit(l_ - u_)
        r = P - rig[f'lowerarm_{s}']; r = r - (r @ u_)[:, None] * u_
        ins = ss(-0.6, 0.6, unit(r) @ inner)
        h = lerp(0.30, 0.38, ins)
        sh = ss(1.03 - h, 1.03 + h, t)
        e = ss(0.55, 0.7, t) * (1 - ss(1.38, 1.5, t)) * ss(0.8, 0.98, tot) * (x * sg > 0.2)
        old = O[:, lw] / np.maximum(tot, 1e-9)
        sh = lerp(old, sh, e)
        O[:, lw] = tot * sh; O[:, up] = tot * (1 - sh)
    return O


# ------------------------------------------------------------------ shapes
def top4(D): return rig.dense(*rig.top4(D)).astype(float)


def turn(R, w, V):
    """Rotates each row of V by its own fraction w of R."""
    rv = Rotation.from_matrix(R).as_rotvec(); a = np.linalg.norm(rv)
    if a < 1e-6: return V.copy()
    k = rv / a; th = (w * a)[:, None]; co, si = np.cos(th), np.sin(th)
    return V * co + np.cross(k, V) * si + k * (V @ k)[:, None] * (1 - co)


def joint(P, w, R, piv):
    """Linear blend of one joint in its parent's frame, and the blend that keeps volume."""
    V = P - piv
    lin = (1 - w)[:, None] * V + w[:, None] * (V @ R.T)
    good = turn(R, w, V)
    A = (1 - w)[:, None, None] * np.eye(3) + w[:, None, None] * R
    return lin + piv, good + piv, A


def unskin(A, d, reg=0.03):
    At = np.swapaxes(A, 1, 2)
    return np.linalg.solve(At @ A + reg * np.eye(3), At @ d[..., None])[..., 0]


def limit(D, m):
    n = np.linalg.norm(D, axis=1, keepdims=True)
    return D * np.minimum(1, m / np.maximum(n, 1e-9))


def fit(rows, ridge=0.05):
    num = sum(w * d for w, d in rows); den = sum(w * w for w, _ in rows) + ridge
    return num / den


def correctives(P, D, F, waist, crotch):
    inv = weld(P, 5e-4); n = inv.max() + 1
    Q = np.zeros((n, 3)); Q[inv] = P; W = np.zeros((n, 28)); W[inv] = top4(D)
    x, y, z = Q.T; ax = np.abs(x)
    hipy = rig['thigh_l'][1]
    t, _ = arm_t(Q)
    L = poses(); drv = [drive(l) for l in L]
    out = {}
    # Each knee and elbow learns from both sides' bends.
    flip = np.diag([-1.0, 1, 1])
    def bends(bone, key, s):
        o = 'r' if s == 'l' else 'l'
        for l, d in zip(L, drv):
            for side, R in ((s, l[BI[f'{bone}_{s}']]), (o, flip @ l[BI[f'{bone}_{o}']] @ flip)):
                if d[f'{key}_{side}'] >= 0.1: yield d[f'{key}_{side}'], R
    for s, sg in SIDES:
        mine = x * sg > 0
        # knee: the given blend is narrow, so the target spreads the bend
        # along the leg and turns it about the joint
        piv = rig[f'calf_{s}']
        w = W[:, leg(s)[1:]].sum(1)
        K = Q - piv
        m = mine * (1 - ss(0.16, 0.26, np.abs(K[:, 1])))
        # the joint sits forward of the middle of the leg
        ring = mine & (np.abs(K[:, 1]) < 0.06)
        mid = (K[ring, 2].min() + K[ring, 2].max()) / 2 if ring.any() else 0.0
        front = ss(-0.10, 0.04, K[:, 2] - mid)
        g = KNEE_GAIN * lerp(0.5, 1.0, front)  # the back of the knee folds
        wide = ss(0.14, -0.14, K[:, 1] + 0.012 + 0.025 * front)
        rows = []
        for v, R in bends('calf', 'knee', s):
            lin, _, M = joint(Q, w, R, piv)
            _, good, _ = joint(Q, wide, R, piv)
            rows.append((v, unskin(M, (good - lin) * (g * m)[:, None], 0.01)))
        if rows: out[f'knee_{s}'] = limit(fit(rows), KNEE_MOST) * m[:, None]

        # elbow
        w = W[:, arm(s)[1:]].sum(1)
        aw = W[:, arm(s)].sum(1)
        m = mine * (1 - ss(0.3, 0.5, np.abs(t - 1.02))) * ss(0.7, 0.95, aw)
        u_, l_ = unit(rig[f'lowerarm_{s}'] - rig[f'upperarm_{s}']), unit(rig[f'hand_{s}'] - rig[f'lowerarm_{s}'])
        r = Q - rig[f'lowerarm_{s}']; r = r - (r @ u_)[:, None] * u_
        ins = ss(-0.5, 0.6, unit(r) @ unit(l_ - u_))
        g = ELBOW_GAIN * lerp(1.0, 0.5, ins)
        rows = []
        for v, R in bends('lowerarm', 'deform_elbow', s):
            lin, good, M = joint(Q, w, R, rig[f'lowerarm_{s}'])
            rows.append((v, unskin(M, (good - lin) * (g * m)[:, None], 0.01)))
        if rows: out[f'deform_elbow_{s}'] = limit(fit(rows), ELBOW_MOST) * m[:, None]
    # hips, both legs together so that the crotch between them is fitted too
    wl, wr = W[:, leg('l')].sum(1), W[:, leg('r')].sum(1)
    m = ss(crotch - 0.2, crotch - 0.06, y) * (1 - ss(waist - 0.07, waist, y)) * (1 - ss(0.05, 0.3, W[:, arm('l') + arm('r')].sum(1)))
    g = HIP_GAIN * (1 - ss(-0.06, 0.10, z))  # the seat; the front of the hip folds
    rest = np.clip(1 - wl - wr, 0, 1)
    X, Y = [], []
    for l, d in zip(L, drv):
        if d['hip_l'] + d['hip_r'] < 0.3: continue
        lin = rest[:, None] * Q; good = lin.copy(); M = rest[:, None, None] * np.eye(3)
        for s, w in (('l', wl), ('r', wr)):
            R = l[BI[f'thigh_{s}']]; piv = rig[f'thigh_{s}']; V = Q - piv
            lin = lin + w[:, None] * (V @ R.T + piv)
            # volume kept about this hip, shared out by this leg's part
            tot = np.maximum(w + rest, 1e-6); f = w / tot
            good = good + (w + rest)[:, None] * ((turn(R, f, V) + piv) - ((1 - f)[:, None] * V + f[:, None] * (V @ R.T) + piv)) + w[:, None] * (V @ R.T + piv)
            M = M + w[:, None, None] * R
        X.append([d['hip_l'], d['hip_r']]); Y.append(unskin(M, (good - lin) * (g * m)[:, None]))
    C = np.zeros((2, n, 3))
    if X:
        X = np.array(X); Y = np.stack(Y).reshape(len(X), -1)
        C = np.linalg.solve(X.T @ X + 0.3 * np.eye(2), X.T @ Y).reshape(2, n, 3)
    sel = (np.abs(y - (hipy - 0.06)) < 0.04) & (ax < 0.15)
    zb = z[sel].min() if sel.any() else -0.12
    for i, (s, sg) in enumerate(SIDES):
        share = ss(-0.08, 0.08, x * sg)
        H = limit(C[i], HIP_MOST) * share[:, None]
        # a fuller seat
        bump = lambda o, r: np.exp(-(((np.c_[x * sg, y, z] - o) / r) ** 2).sum(1))
        seat = bump(np.array([0.09, hipy - 0.08, zb + 0.02]), np.array([0.12, 0.11, 0.13]))
        H[:, 2] -= 0.015 * seat; H[:, 1] -= 0.006 * seat
        out[f'hip_{s}'] = H * m[:, None]
    # nothing reaches the ankles or the wrists
    keep = (ss(0.36, 0.44, P[:, 1]) * (1 - ss(1.4, 1.5, arm_t(P)[0]) * (np.abs(P[:, 0]) > 0.2)))[:, None]
    G = Field(P, 0.008, 0.025, apart_of(P, D, crotch))  # tighter, for knees and elbows
    soft = {'hip': (F, 5), 'knee': (G, 3), 'deform': (G, 1)}
    res = {}
    for k, v in out.items():
        f, it = soft[k.split('_')[0]]
        res[k] = f(v[inv], it) * keep
    return res


def turned(P, N, S):
    """How normals turn with the slope of each field."""
    inv = weld(P, 5e-4); n = inv.max() + 1
    U = np.zeros((n, 3)); U[inv] = P
    M = np.zeros((n, 3)); np.add.at(M, inv, N); M = unit(M)
    _, nb = cKDTree(U).query(U, k=min(20, n))
    E = U[nb] - U[:, None]
    G = np.linalg.pinv(np.einsum('nki,nkj->nij', E, E) + np.eye(3) * 2e-4)
    out = {}
    for k, v in S.items():
        X = np.zeros((n, 3)); X[inv] = v
        J = np.einsum('nij,nkj,nkl->nil', G, E, X[nb] - X[:, None])
        dN = limit(unit(M - np.einsum('nil,nl->ni', J, M)) - M, 0.6)
        out[k] = np.round(dN[inv] * 128) / 128
    return out


def slot_of(src, p):
    m = src.mats.get(p['mat'], {})
    return re.sub(r'\.\d{3}$', '', m.get('extras', {}).get('slot', p['mat'].split('@')[0]))


def trim(a, least=0.0012):
    n = np.linalg.norm(a, axis=1, keepdims=True)
    return a * ss(least * 0.5, least * 1.5, n) * (n > least * 0.5)


def usable(p):
    return len(p['P']) and 'fing' not in p and np.shape(p.get('D')) == (len(p['P']), 28)


def follow(B, p, late=False):
    """Moves what is worn over the body with it."""
    d, nn = B['tree'].query(p['P'], k=10); w = 1 / (d + 0.015) ** 2; w /= w.sum(1, keepdims=True)
    w = w * (1 - ss(0.15, 0.3, d[:, :1]))
    get = lambda X: (X[nn] * w[..., None]).sum(1)
    D = np.asarray(p['D'], float)
    # Geometry made after `source` may already carry the new weights.
    if not late or np.abs(get(B['D0']) - D).sum() < np.abs(get(B['D1']) - D).sum():
        E = np.maximum(D + get(B['D1'] - B['D0']), 0); sm = E.sum(1, keepdims=True)
        p['D'] = np.where(sm > 1e-3, E / np.maximum(sm, 1e-9), D).astype(np.float32)
    mo = dict(p.get('morphs') or {})
    for k, v in B['S'].items():
        e = trim(get(v))
        if np.abs(e).max() > 5e-4: mo[k] = (e, np.zeros_like(e))
    p['morphs'] = mo


def make_room(q, most, drivers):
    """Gives up the weakest correctives where a vertex would carry more
    morphs than the packer keeps, so that no other shape is dropped."""
    mo = q.get('morphs') or {}
    live = [k for k, (a, _) in mo.items() if k in drivers and np.abs(a).max(initial=0) > 2e-4]
    mine = [k for k in live if MINE.match(k)]
    if len(live) <= most or not mine: return
    mag = lambda k: np.linalg.norm(mo[k][0], axis=1)
    room = most - sum([(mag(k) > 3e-4).astype(int) for k in live if k not in mine] or [np.zeros(len(q['P']), int)])
    A = np.stack([mag(k) for k in mine], 1)
    rank = np.argsort(np.argsort(-A, 1), 1)
    drop = (rank >= room[:, None]) & (A > 0)
    if not drop.any(): return
    mo = dict(mo)
    for i, k in enumerate(mine):
        if not drop[:, i].any(): continue
        a, b = mo[k]; keep = (~drop[:, i])[:, None]
        mo[k] = (a * keep, None if b is None else b * keep)
    q['morphs'] = mo


def source(src, prefix, kw, pk):
    if prefix not in BODIES: return
    prims = src.prims
    if any(re.match(r'(hip|knee|arm)_', k) for p in prims for k in (p.get('morphs') or {})): return
    mine = lambda p: p.get('part', 'body') == 'body' and usable(p) and len(p['I']) and (CLOTH.match(slot_of(src, p)) or slot_of(src, p) == 'metal')
    body = [p for p in prims if mine(p)]
    slots = [slot_of(src, p) for p in body]
    pants = [p for p, s in zip(body, slots) if s.startswith('pants')]
    if not pants or 'jersey' not in slots: return
    off = np.cumsum([0] + [len(p['P']) for p in body])
    P = np.concatenate([p['P'] for p in body]).astype(float)
    D = np.concatenate([p['D'] for p in body]).astype(float)
    D /= np.maximum(D.sum(1, keepdims=True), 1e-9)
    I = np.concatenate([np.asarray(p['I']) + o for p, o in zip(body, off)])
    PP = np.concatenate([p['P'] for p in pants])
    belt = [p['P'] for p, s in zip(body, slots) if s == 'belt']
    waist = float(np.median(np.concatenate(belt)[:, 1])) if belt else float(np.percentile(PP[:, 1], 98)) - 0.02
    waist = float(np.clip(waist, 1.12, 1.28))

    crotch = crotch_of(P, I)
    F = Field(P, apart=apart_of(P, D, crotch))
    D2 = reweigh(P, D, waist, crotch)
    S = {k: trim(v) for k, v in correctives(P, D2, F, waist, crotch).items()}
    dN = turned(P, np.concatenate([p['N'] for p in body]).astype(float), S)
    for p, a, b in zip(body, off, off[1:]):
        p['D'] = D2[a:b].astype(np.float32)
        mo = dict(p.get('morphs') or {})
        for k, v in S.items():
            if np.abs(v[a:b]).max() > 5e-4: mo[k] = (v[a:b].copy(), dN[k][a:b].copy())
        p['morphs'] = mo

    B = DONE[prefix] = dict(tree=cKDTree(P), D0=D, D1=D2, S=S)
    for p in prims:
        part = p.get('part', 'body')
        if usable(p) and (WORN.match(part) or (part == 'body' and not mine(p))): follow(B, p)


def added(out, src, prefix, pk):
    """Catches geometry that other pieces made after `source`."""
    B = DONE.get(prefix)
    if not B: return
    for part, qs in out.items():
        if part != 'body' and not WORN.match(part): continue
        for q in qs:
            if not usable(q): continue
            if not any(MINE.match(k) for k in q.get('morphs') or {}): follow(B, q, late=True)
            make_room(q, pk.maxm, pk.drivers)


def extra(pk, meta, A):
    if DONE: meta['deform'] = dict(bodies=sorted(DONE), hip=HIP, knee=KNEE, elbow=ELBOW)
