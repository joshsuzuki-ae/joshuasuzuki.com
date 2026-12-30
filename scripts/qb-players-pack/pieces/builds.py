"""Packer hooks of the builds piece. See ../README.md.

Build shapes laid out by muscle group: `builds_power` turns the slim
receiver body into a heavier, muscular one for backs, linebackers, tight
ends and edge rushers, and firms up the lineman. `bulk`, `belly` and
`thigh` vary each player around that. Every shape is a smooth field over
the body, so layers and accessories move together, and fades to nothing
at the wrists, the ankles and the collar opening."""
import re
import numpy as np
from scipy.spatial import cKDTree
from scipy.ndimage import gaussian_filter1d
from pack import rig, ss, unit, wsum, weld, adjacency
from rig import prig

POWER = 'builds_power'
DRIVERS = [POWER]
OWN = ('bulk', 'belly', 'thigh', POWER)
FIT = dict(receiver='lean', lineman='heavy')
LEAST = 0.0012  # smaller moves are dropped
ARM = [f'{b}_{s}' for b in ('upperarm', 'lowerarm', 'hand', 'fingers') for s in 'lr']
LOOSE = re.compile(r'^((fp)?(hand|glove)_|cleats|spat|wristband)')

_seen = {}


def g(x, c, w): return np.exp(-((x - c) / w) ** 2)
def col(v): return np.asarray(v)[:, None]


def field(tree, X, Q, k=16, soft=0.015):
    k = min(k, tree.n)
    dist, nn = tree.query(Q, k=k)
    dist, nn = dist.reshape(len(Q), k), nn.reshape(len(Q), k)
    w = 1 / (dist + soft) ** 2; w /= w.sum(1, keepdims=True)
    return (X[nn] * w[..., None]).sum(1)


def arm_frame(Q):
    """Along-arm coordinate, point on the bone and direction of the bone."""
    a, b, c = rig['upperarm_l'], rig['lowerarm_l'], rig['hand_l']
    def seg(a, b):
        d = b - a; t = (Q - a) @ d / (d @ d); return t, np.linalg.norm(Q - (a + col(np.clip(t, 0, 1)) * d), axis=1)
    t0, d0 = seg(a, b); t1, d1 = seg(b, c)
    w = ss(-0.05, 0.05, d0 - d1)
    t = (1 - w) * np.minimum(t0, 1.3) + w * (1 + np.maximum(t1, -0.3))
    ax = unit(col(1 - w) * unit(b - a) + col(w) * unit(c - b))
    ctr = col(1 - w) * (a + col(np.clip(t0, -0.4, 1.3)) * (b - a)) + col(w) * (b + col(np.clip(t1, -0.3, 1.2)) * (c - b))
    return t, ctr, ax


def profile(s, V, at, half, pick):
    out = np.full((len(at),) + V.shape[1:], np.nan)
    for i, c in enumerate(at):
        m = np.abs(s - c) < half
        if m.sum() >= 6: out[i] = pick(V[m])
    flat = out.reshape(len(at), -1)
    for j in range(flat.shape[1]):
        ok = ~np.isnan(flat[:, j])
        flat[:, j] = np.interp(at, at[ok], flat[ok, j]) if ok.any() else 0
    return gaussian_filter1d(flat, 1.0, axis=0, mode='nearest').reshape(out.shape)


def along(s, at, V):
    if V.ndim == 1: return np.interp(s, at, V)
    return np.stack([np.interp(s, at, V[:, j]) for j in range(V.shape[1])], 1)


mid = lambda v: (v.min(0) + v.max(0)) / 2


class Body:
    """Measurements of one body and the coordinates shapes are laid in."""

    def __init__(self, P, D, fit=None, cloth=None):
        P = np.asarray(P, float); Q = P.copy(); Q[:, 0] = np.abs(Q[:, 0])
        arm = np.clip(wsum(D, ARM), 0, 1)
        x, y, z = Q.T
        waist = (np.abs(y - 1.3) < 0.04) & (arm < 0.3)
        self.waist = float(x[waist].max()) if waist.any() else 0.18
        self.fit = fit or ('heavy' if self.waist > 0.22 else 'lean')
        F = prig.fit(self.fit)['P']; itf = prig.interfaces()

        # legs
        self.ly = np.arange(0.12, 1.02, 0.04)
        low = (y < 1.05) & (arm < 0.2)
        self.lc = profile(y[low], Q[low][:, [0, 2]], self.ly, 0.04, mid)
        # trunk
        self.ty = np.arange(0.95, 1.86, 0.04)
        tr = (y > 0.9) & (arm < 0.4)
        core = tr & (x < 0.12)
        self.tz = profile(y[core], z[core], self.ty, 0.04, lambda v: (v.min() + v.max()) / 2)
        # arms
        t, ctr, ax = arm_frame(Q)
        r = Q - ctr; r -= col((r * ax).sum(1)) * ax
        on = (arm > 0.8) & (t > 0.45)
        self.at = np.arange(0.5, 1.9, 0.1)
        self.ac = profile(t[on], r[on], self.at, 0.08, mid)
        self.ac *= col(ss(0.45, 0.8, self.at))

        # seams
        self.wrist = cKDTree(F[itf['wrist_l']])
        c = F[itf['neck']].mean(0)
        C = P if cloth is None or not cloth.any() else P[cloth]
        rr = np.hypot(C[:, 0] - c[0], C[:, 2] - c[2]); aa = np.arctan2(C[:, 0] - c[0], C[:, 2] - c[2])
        ok = (C[:, 1] > 1.66) & (rr < 0.22); edge = []
        for i in range(40):
            m = np.where(ok & (np.abs((aa - i / 40 * 2 * np.pi + np.pi) % (2 * np.pi) - np.pi) < 0.13))[0]
            if len(m) >= 4: edge.append(m[rr[m] < rr[m].min() + 0.015])
        self.collar = cKDTree(C[np.concatenate(edge)] if edge else F[itf['neck']])

    def coords(self, P, arm):
        P = np.asarray(P, float); o = {}
        sg = np.where(P[:, 0] < 0, -1.0, 1.0)
        Q = P * np.c_[sg, np.ones((len(P), 2))]
        x, y, z = Q.T
        o.update(x=x, y=y, z=z, sg=sg, arm=arm)
        # trunk: outward direction and how far out
        dz = z - along(y, self.ty, self.tz)
        rt = np.c_[x, 0 * y, dz]; lt = np.linalg.norm(rt, axis=1)
        o['dz'] = dz; o['rt'] = rt; o['nt'] = unit(rt)
        o['front'] = ss(-0.03, 0.10, dz); o['back'] = ss(0.03, -0.10, dz)
        o['side'] = ss(0.35, 0.95, x / np.maximum(lt, 1e-6))
        # legs
        lc = along(y, self.ly, self.lc)
        rl = np.c_[x - lc[:, 0], 0 * y, z - lc[:, 1]]
        o['rl'] = rl; o['nl'] = unit(rl)
        o['leg'] = 1 - ss(0.86, 1.06, y)
        # arms
        t, ctr, ax = arm_frame(Q)
        r = Q - ctr - along(t, self.at, self.ac); r -= col((r * ax).sum(1)) * ax
        o['t'] = t; o['ra'] = r; o['na'] = unit(r)
        # biceps face forward and a little inward; the outer side faces up and out
        fw = unit(np.array([0, 0, 1.0]) - col(ax[:, 2]) * ax); out = unit(np.cross(ax, fw))
        out *= col(np.sign(out[:, 1] + 1e-9))
        o['af'] = (o['na'] * fw).sum(1); o['ao'] = (o['na'] * out).sum(1)
        # seams
        o['dc'] = self.collar.query(P)[0]
        o['dw'] = self.wrist.query(Q)[0]
        return o

    def gate(self, o):
        body = ss(0.18, 0.34, o['y']) * ss(0.012, 0.065, o['dc'])
        arm = ss(0.05, 0.16, o['dw'])
        return body * (1 - o['arm']) + arm * o['arm']


def mix(o, trunk, leg, arm):
    """Joins the three parts' moves and mirrors them back."""
    l, a = col(o['leg']), col(o['arm'])
    # The top of the arm travels with the side of the trunk.
    arm = arm + V(trunk[:, 0] * 0.6 * (1 - ss(0.1, 0.8, o['t'])), 0 * o['t'], 0 * o['t'])
    X = (trunk * (1 - l) + leg * l) * (1 - a) + arm * a
    X[:, 0] *= o['sg']
    return X


def V(x, y, z):
    n = max(np.size(x), np.size(y), np.size(z))
    return np.stack([np.broadcast_to(np.asarray(v, float), (n,)) for v in (x, y, z)], 1)


def grow(n, r, amt, ref):
    """Moves out along n by amt, a little more where the radius is larger
    than ref, so that a sleeve keeps its room over the skin."""
    k = np.clip(np.linalg.norm(r, axis=1) / ref, 0.6, 1.5)
    return n * col(amt * (0.6 + 0.4 * k))


def inner(o, X, keep=0.4):
    """Holds back growth between the thighs."""
    X = X.copy(); X[:, 0] *= np.where(X[:, 0] < 0, keep, 1.0)
    return X


def muscles(o):
    """Where each muscle group lies, 0..1."""
    x, y, z, t = o['x'], o['y'], o['z'], o['t']
    nl = o['nl']; f, b, s = o['front'], o['back'], o['side']
    top = ss(1.66, 1.75, y)
    return dict(
        trap=g(x, 0.15, 0.09) * g(z, -0.02, 0.12) * top,
        yoke=g(y, 1.66, 0.09) * b * g(x, 0.10, 0.14),
        pec=g(x, 0.11, 0.10) * g(y, 1.53, 0.09) * f,
        lat=g(y, 1.45, 0.12) * s,
        ribs=g(y, 1.45, 0.16),
        waist=g(y, 1.27, 0.10),
        hip=g(y, 1.08, 0.10),
        glute=g(y, 1.06, 0.09) * b * g(x, 0.11, 0.11),
        pad=ss(1.58, 1.70, y) * ss(0.14, 0.30, x),
        delt=g(t, 0.25, 0.30) * (0.5 + 0.5 * o['ao']),
        bic=g(t, 0.70, 0.20) * ss(-0.2, 0.9, o['af']),
        tri=g(t, 0.58, 0.24) * ss(-0.2, 0.9, -o['af']),
        upper=ss(-0.1, 0.35, t) * (1 - ss(0.85, 1.12, t)),
        fore=g(t, 1.24, 0.24) * ss(0.85, 1.05, t),
        elbow=g(t, 1.0, 0.12),
        quad=g(y, 0.86, 0.13) * ss(-0.3, 0.8, nl[:, 2] + 0.5 * nl[:, 0]),
        sweep=g(y, 0.88, 0.12) * ss(-0.2, 0.9, nl[:, 0]),
        ham=g(y, 0.88, 0.11) * ss(-0.2, 0.9, -nl[:, 2]),
        drop=g(y, 0.73, 0.06) * ss(0.0, 0.9, -nl[:, 0] * 0.7 + nl[:, 2] * 0.7),
        thigh=ss(0.62, 0.80, y),
        knee=g(y, 0.63, 0.06),
        calf=g(y, 0.47, 0.10) * (0.45 + 0.55 * ss(0.5, -0.8, nl[:, 2])),
    )


def power(o, m):
    """The heavier, muscular build over the receiver body."""
    x, y = o['x'], o['y']
    f, b, s = o['front'], o['back'], o['side']
    up = ss(1.0, 1.15, y) * (1 - ss(1.70, 1.80, y))
    # The ball rides against the front corner of the ribs: grow less there.
    ride = 1 - 0.65 * g(x, 0.16, 0.10) * g(y, 1.50, 0.13) * f
    trunk = grow(o['nt'], o['rt'], up * (0.016 + 0.006 * m['waist'] + 0.008 * m['hip']), 0.17)
    trunk += V(0.024 * m['lat'] + 0.012 * m['ribs'] * s + 0.022 * m['pad'],
               0.040 * m['trap'] + 0.012 * m['pad'],
               0.024 * m['pec'] + 0.010 * m['ribs'] * f - 0.022 * m['yoke'] - 0.016 * m['ribs'] * b - 0.024 * m['glute'])
    trunk[:, 2] *= np.where(trunk[:, 2] > 0, ride, 1.0)
    leg = grow(o['nl'], o['rl'], 0.016 * m['thigh'] + 0.014 * m['quad'] + 0.015 * m['sweep'] + 0.011 * m['ham'] + 0.008 * m['drop']
               + 0.006 * m['knee'] + 0.019 * m['calf'], 0.10)
    leg = inner(o, leg, 0.45)
    arm = grow(o['na'], o['ra'], 0.014 * m['upper'] + 0.010 * m['bic'] + 0.010 * m['tri'] + 0.008 * m['delt'] + 0.008 * m['elbow']
               + 0.017 * m['fore'] * (0.8 + 0.3 * o['ao']), 0.065)
    # the upper arm keeps closer to the ribs on its inner side
    arm *= col(1 - 0.3 * ss(0.0, 1.0, -o['ao']) * (1 - ss(0.8, 1.1, o['t'])))
    return mix(o, trunk, leg, arm)


def firm(o, m):
    """Takes the balloon out of the lineman: less round flanks and lower
    back, a squarer shoulder line and joints that show."""
    x, y = o['x'], o['y']
    f, b, s = o['front'], o['back'], o['side']
    flank = g(y, 1.40, 0.13) * s
    trunk = V(-0.022 * flank + 0.012 * m['pad'] - 0.010 * m['hip'] * s,
              0.012 * m['trap'] + 0.008 * m['pad'],
              0.016 * g(y, 1.36, 0.12) * b - 0.014 * g(y, 1.40, 0.14) * f * ss(0.08, 0.22, x) - 0.008 * m['glute'])
    leg = grow(o['nl'], o['rl'], -0.011 * m['knee'] - 0.008 * g(y, 0.30, 0.07) + 0.005 * m['calf'] + 0.005 * m['sweep'], 0.12)
    arm = grow(o['na'], o['ra'], -0.011 * m['elbow'] - 0.008 * m['upper'] + 0.008 * m['bic'] + 0.006 * m['tri'] - 0.006 * g(o['t'], 1.45, 0.15), 0.09)
    return mix(o, trunk, leg, arm)


def bulk(o, m, k=1.0):
    y, b = o['y'], o['back']
    up = ss(0.95, 1.12, y) * (1 - ss(1.66, 1.78, y))
    trunk = grow(o['nt'], o['rt'], up * (0.006 + 0.004 * m['waist'] + 0.003 * m['ribs']), 0.18)
    trunk += V(0.006 * m['lat'] + 0.006 * m['pad'], 0.008 * m['trap'],
               0.006 * m['pec'] - 0.005 * m['yoke'] - 0.004 * m['ribs'] * b)
    leg = inner(o, grow(o['nl'], o['rl'], 0.005 * m['thigh'] + 0.003 * m['quad'] + 0.007 * m['calf'], 0.10), 0.5)
    arm = grow(o['na'], o['ra'], 0.005 * m['upper'] + 0.004 * m['bic'] + 0.003 * m['tri'] + 0.002 * m['elbow'] + 0.006 * m['fore'], 0.07)
    return mix(o, trunk, leg, arm) * k


def belly(o, m, heavy=False):
    """A gut that sits low, over the belt, with a softer rise to the chest
    and some fullness at the flanks."""
    x, y = o['x'], o['y']
    c = 1.285 if heavy else 1.30
    w = np.where(y < c, 0.085, 0.15)
    prof = np.exp(-((y - c) / w) ** 2) * ss(1.10, 1.18, y) * (1 - ss(1.48, 1.60, y))
    across = g(x, 0.0, 0.20 if heavy else 0.15)
    f = ss(-0.04, 0.12, o['dz'])
    fwd = (0.046 if heavy else 0.040) * prof * f * (0.35 + 0.65 * across)
    flank = (0.020 if heavy else 0.014) * g(y, c - 0.02, 0.09) * o['side'] * ss(1.10, 1.18, y)
    back = 0.006 * g(y, c, 0.10) * o['back'] * ss(1.10, 1.18, y)
    # weight pulls the fullest part a little down
    sag = -0.006 * g(y, c - 0.02, 0.07) * f * across
    trunk = V(flank + 0.25 * fwd * o['nt'][:, 0], sag, fwd - back)
    zero = np.zeros_like(trunk)
    return mix(o, trunk, zero, zero)


def thigh(o, m, k=1.0):
    y = o['y']
    low = 1 - ss(1.12, 1.22, y)
    trunk = V(0.008 * m['hip'] * o['side'] * low, 0 * y, -0.016 * m['glute'] * low + 0.004 * m['hip'] * o['front'] * low)
    leg = grow(o['nl'], o['rl'], 0.006 * m['thigh'] + 0.008 * m['quad'] + 0.007 * m['sweep'] + 0.006 * m['ham'] + 0.005 * m['drop']
               + 0.004 * m['calf'], 0.10)
    leg = inner(o, leg, 0.4)
    return mix(o, trunk, leg, np.zeros_like(trunk)) * k


def lay(B, P, arm, name):
    o = B.coords(P, arm); m = muscles(o); gate = col(B.gate(o))
    if name == 'lineman':
        F = dict(bulk=bulk(o, m, 1.5), belly=belly(o, m, True), thigh=thigh(o, m, 1.3))
        F[POWER] = firm(o, m) * 1.25
    else:
        F = dict(bulk=bulk(o, m), belly=belly(o, m), thigh=thigh(o, m))
        F[POWER] = power(o, m)
    return {k: v * gate for k, v in F.items()}


_now = [None]


def shapes(F, P, D, k):
    """Gives accessories fitted in earlier hooks the new shapes. `added`
    lays them again over the finished body."""
    if _now[0] is not None: return None  # a replacement body keeps its own
    B = Body(P, D)
    arm = np.clip(wsum(D, ARM), 0, 1)
    out = dict(F); out.update({n: v * k for n, v in lay(B, P, arm, 'lineman' if B.fit == 'heavy' else 'receiver').items()})
    return out


def source(src, prefix, kw, pk):
    _now[0] = prefix
    if prefix in FIT or prefix == 'quarterback':
        # Only the original bodies, whose shapes are procedural.
        opts = kw.get('opts') or {}
        _seen[prefix] = dict(old=bool(opts.get('gear_fix')) or any(POWER in (p.get('morphs') or {}) for p in src.prims))


def is_cloth(q, pk):
    hit = {int(i): bool(re.match('jersey|trim', pk.mats[i].get('slot', ''))) for i in np.unique(q['mat'])}
    return np.array([hit[int(i)] for i in q['mat']], bool)


def added(out, src, prefix, pk):
    _now[0] = None
    seen = _seen.get(prefix)
    if not seen or not seen['old']: return
    strip = lambda q: {n: v for n, v in q['morphs'].items() if n not in OWN}
    if prefix == 'quarterback':
        # The quarterback's build is fixed, so his shapes never move.
        for qs in out.values():
            for q in qs: q['morphs'] = strip(q)
        return
    body = [q for q in out.get('body', []) if len(q['P']) and not q.get('only_inside')]
    if not body: return
    P = np.concatenate([q['P'] for q in body]).astype(float)
    D = np.concatenate([q['D'] for q in body])
    off = np.cumsum([0] + [len(q['P']) for q in body])
    I = np.concatenate([np.asarray(q['L'][0], int).reshape(-1, 3) + o for q, o in zip(body, off)])
    if not len(I): return
    cloth = np.concatenate([is_cloth(q, pk) for q in body])
    B = Body(P, D, FIT[prefix], cloth)

    # Smooth over space and over the surface, so seams and layers agree.
    _, first, inv = np.unique(weld(P, 2e-4), return_index=True, return_inverse=True); inv = inv.ravel()
    U = P[first]; tree = cKDTree(U)
    A = adjacency(inv, I)
    def even(X, it=4):
        for _ in range(it): X = 0.5 * X + 0.5 * (A @ X)
        return X
    arm = np.clip(even(field(tree, np.clip(wsum(D[first], ARM), 0, 1)[:, None], U, 48, 0.04), 10)[:, 0], 0, 1)
    arm = ss(0.05, 0.95, arm)
    F = lay(B, U, arm, prefix)
    o = B.coords(U, arm)
    hard = col(np.where(arm > 0.5, ss(0.03, 0.05, o['dw']), ss(0.17, 0.19, o['y']) * ss(0.006, 0.014, o['dc'])))
    # Normals turn with the slope of the field around each point.
    N = np.zeros_like(U); np.add.at(N, inv, np.concatenate([q['N'] for q in body])); N = unit(N)
    _, nb = tree.query(U, k=min(20, len(U)))
    E = U[nb] - U[:, None]
    G = np.linalg.pinv(np.einsum('nki,nkj->nij', E, E) + np.eye(3) * 2e-4)
    S = {}
    for n, X in F.items():
        X = field(tree, even(field(tree, X, U, 20, 0.02), 4), U, 16, 0.012) * hard
        mag = np.linalg.norm(X, axis=1)
        X = X * col(ss(LEAST, 2.5 * LEAST, mag))
        X[np.linalg.norm(X, axis=1) < 4e-4] = 0
        J = np.einsum('nij,nkj,nkl->nil', G, E, X[nb] - X[:, None])  # J[i, l] = dX_l / dP_i
        dN = unit(N - np.einsum('nil,nl->ni', J, N)) - N
        dN = even(dN, 3); dN *= col(np.minimum(1, 0.3 / np.maximum(np.linalg.norm(dN, axis=1), 1e-9)))
        dN = np.round(dN * 96) / 96
        S[n] = (X, dN)

    def put(q, X):
        mo = strip(q)
        for n, (a, d) in X.items():
            if np.abs(a).max(initial=0) > 4e-4: mo[n] = (a, d)
        q['morphs'] = mo

    for q, a, b in zip(body, off, off[1:]):
        put(q, {n: (X[inv[a:b]], d[inv[a:b]]) for n, (X, d) in S.items()})
    mine = {id(q) for q in body}
    for part, qs in out.items():
        for q in qs:
            if id(q) in mine or not len(q['P']) or 'fing' in q: continue
            if LOOSE.match(part): q['morphs'] = strip(q); continue
            Q = np.asarray(q['P'], float)
            dist = tree.query(Q)[0]
            if np.median(dist) > 0.25: continue
            near = col(1 - ss(0.15, 0.35, dist))
            X = {}
            for n, (a, _) in S.items():
                v = field(tree, a, Q, 12, 0.012) * near
                v[np.linalg.norm(v, axis=1) < 4e-4] = 0
                X[n] = (v, np.zeros_like(v))
            put(q, X)
    seen['done'] = True


def extra(pk, meta, A):
    for b, seen in _seen.items():
        B = meta.get('bodies', {}).get(b)
        if not B or not seen['old']: continue
        if b == 'quarterback':
            B['builds'] = 'fixed'
        elif seen.get('done'):
            B['builds'] = 'line' if b == 'lineman' else 'lean'
            # The runtime half maps traits itself; these suit the new shapes
            # where it is missing.
            B['span'] = dict(bulk=0.11, belly=0.45, thigh=0.15, bellyMin=-0.7) if b == 'lineman' else dict(bulk=0.16, belly=0.45, thigh=0.25)
