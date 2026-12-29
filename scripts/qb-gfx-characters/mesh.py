"""Triangle mesh with per-vertex attributes, and the operations used to cut
garments out of the body and to model gear."""
import numpy as np
from mlib import norm, vnormals, edges, boundary_mask


class Mesh:
    """V positions, F triangles, A dict of per-vertex attributes (n, k).
    Normals are computed on demand unless stored in A['N']."""

    def __init__(self, V, F, A=None):
        self.V = np.asarray(V, float)
        self.F = np.asarray(F, int).reshape(-1, 3)
        self.A = {}
        for k, a in (A or {}).items():
            a = np.asarray(a, float)
            self.A[k] = a[:, None] if a.ndim == 1 else a

    def copy(self):
        return Mesh(self.V.copy(), self.F.copy(), {k: a.copy() for k, a in self.A.items()})

    def N(self):
        return vnormals(self.V, self.F)

    def E(self):
        return edges(self.F)

    def border(self):
        return boundary_mask(len(self.V), self.F)

    def compact(self, F=None):
        F = self.F if F is None else F
        used, inv = np.unique(F, return_inverse=True)
        return Mesh(self.V[used], inv.reshape(-1, 3), {k: a[used] for k, a in self.A.items()})

    def subset(self, fmask):
        return self.compact(self.F[fmask])

    # ---- attributes riding along a split
    def _pack(self):
        keys = list(self.A)
        cols = [self.V] + [self.A[k] for k in keys]
        return keys, [c.shape[1] for c in cols], np.concatenate(cols, 1)

    def _unpack(self, keys, w, P):
        parts = np.split(P, np.cumsum(w)[:-1], axis=1)
        return parts[0].copy(), dict(zip(keys, [p.copy() for p in parts[1:]]))

    def split(self, s, keep=0, where=None):
        """Cuts along the zero set of per-vertex scalar s. keep=0 splits in
        place and returns (mesh, side per face); keep=+1/-1 keeps one side."""
        s = np.asarray(s, float).copy()
        s[np.abs(s) < 1e-7] = 1e-7
        keys, w, P = self._pack()
        pos = s > 0
        side = pos[self.F].sum(1)
        skip = np.zeros(len(self.F), bool)
        if where is not None:
            skip = ~where & ((side == 1) | (side == 2))
            side = np.where(where, side, 0)
        out = list(map(tuple, self.F[((side == 0) | (side == 3)) & ~skip]))
        new, cache = [], {}

        def mid(a, b):
            k = (min(a, b), max(a, b))
            if k not in cache:
                t = min(max(s[a] / (s[a] - s[b]), 0.01), 0.99)
                cache[k] = len(P) + len(new)
                new.append(P[a] + (P[b] - P[a]) * t)
            return cache[k]

        for tri, c in zip(self.F[(side == 1) | (side == 2)], side[(side == 1) | (side == 2)]):
            lone = c == 1
            i = [j for j in range(3) if pos[tri[j]] == lone][0]
            a, b, d = tri[i], tri[(i + 1) % 3], tri[(i + 2) % 3]
            ab, ad = mid(a, b), mid(a, d)
            out += [(a, ab, ad), (ab, b, d), (ab, d, ad)]
        # neighbours left whole take in any midpoint, so no cracks open
        for tri in map(tuple, self.F[skip].tolist()):
            todo = [tri]
            while todo:
                t = todo.pop()
                for i in range(3):
                    a, b, d = t[i], t[(i + 1) % 3], t[(i + 2) % 3]
                    m_ = cache.get((min(a, b), max(a, b)))
                    if m_ is not None:
                        todo += [(a, m_, d), (m_, b, d)]
                        break
                else:
                    out.append(t)
        P2 = np.concatenate([P, np.array(new).reshape(-1, P.shape[1])])
        s2 = np.concatenate([s, np.zeros(len(new))])
        V, A = self._unpack(keys, w, P2)
        m = Mesh(V, np.array(out))
        m.A = A
        fs = s2[m.F].sum(1) > 0
        if keep == 0:
            return m, fs, s2
        return m.subset(fs if keep > 0 else ~fs)

    def subdivide(self, fmask=None):
        """Midpoint subdivision of the masked faces, closing neighbours."""
        fmask = np.ones(len(self.F), bool) if fmask is None else fmask
        keys, w, P = self._pack()
        E = edges(self.F[fmask])
        n = len(P)
        lut = {(a, b): n + i for i, (a, b) in enumerate(E)}
        P2 = np.concatenate([P, (P[E[:, 0]] + P[E[:, 1]]) / 2])
        g = lambda a, b: lut.get((a, b) if a < b else (b, a), -1)
        out = []
        for a, b, c in self.F.tolist():
            m = [g(a, b), g(b, c), g(c, a)]
            k = sum(x >= 0 for x in m)
            v = [a, b, c]
            if k == 0:
                out.append((a, b, c))
            elif k == 3:
                out += [(a, m[0], m[2]), (m[0], b, m[1]), (m[2], m[1], c), (m[0], m[1], m[2])]
            elif k == 1:
                i = [j for j in range(3) if m[j] >= 0][0]
                a, b, c, x = v[i], v[(i + 1) % 3], v[(i + 2) % 3], m[i]
                out += [(a, x, c), (x, b, c)]
            else:
                i = ([j for j in range(3) if m[j] < 0][0] + 1) % 3
                a, b, c, x, y = v[i], v[(i + 1) % 3], v[(i + 2) % 3], m[i], m[(i + 1) % 3]
                out += [(x, b, y), (a, x, y), (a, y, c)]
        V, A = self._unpack(keys, w, P2)
        m = Mesh(V, np.array(out))
        m.A = A
        return m

    def border_edges(self):
        D = np.concatenate([self.F[:, [0, 1]], self.F[:, [1, 2]], self.F[:, [2, 0]]])
        S = np.sort(D, 1)
        _, inv, c = np.unique(S, axis=0, return_inverse=True, return_counts=True)
        return D[c[inv.ravel()] == 1]

    def hem(self, depth=0.008, inset=0.01, sel=None, fold=None, idx=None):
        """Turns open edges in toward the body so cloth has thickness."""
        D = self.border_edges()
        if sel is not None:
            D = D[sel(self.V[D].mean(1))]
        if idx is not None:
            D = D[(D < len(idx)).all(1)]
            D = D[idx[D].all(1)]
        if not len(D):
            return self
        N = self.N()
        # direction into the surface from each border vertex
        B = np.unique(D)
        inn = np.zeros_like(self.V)
        E = self.E()
        isb = np.zeros(len(self.V), bool)
        isb[B] = True
        for a, b in ((0, 1), (1, 0)):
            m = isb[E[:, a]] & ~isb[E[:, b]]
            np.add.at(inn, E[m, a], self.V[E[m, b]] - self.V[E[m, a]])
        inn = norm(inn)
        if fold is not None:
            # given fold directions keep the turned edge even
            N, inn = fold(self.V)
        r1 = self.V[B] - N[B] * depth * 0.5 - inn[B] * depth * 0.35
        r2 = self.V[B] - N[B] * depth + inn[B] * inset
        n = len(self.V)
        i1 = -np.ones(n, int)
        i1[B] = n + np.arange(len(B))
        i2 = np.where(i1 >= 0, i1 + len(B), -1)
        a, b = D[:, 0], D[:, 1]
        F = [self.F]
        for p, q in ((np.arange(n), i1), (i1, i2)):
            F += [np.stack([q[a], p[b], p[a]], 1), np.stack([q[a], q[b], p[b]], 1)]
        return Mesh(np.concatenate([self.V, r1, r2]), np.concatenate(F),
                    {k: np.concatenate([v, v[B], v[B]]) for k, v in self.A.items()})

    def flip(self):
        self.F = self.F[:, ::-1].copy()
        return self


def carve(m, fs):
    """Cuts m along every field in fs, but only near the region inside them all."""
    for i, f in enumerate(fs):
        s = np.asarray(f(m.V), float).copy()
        s[np.abs(s) < 3e-4] = 1e-7  # reuse vertices already on the line
        near = s[m.F].max(1) > -0.01
        for j, o in enumerate(fs):
            if j != i:
                near &= o(m.V)[m.F].max(1) > -0.005
        m, _, _ = m.split(s, where=near)
    return m


def inside(fs, C):
    return np.all([f(C) > 0 for f in fs], 0)


def merge(ms):
    ms = [m for m in ms if len(m.F)]
    keys = set().union(*[m.A.keys() for m in ms])
    width = {k: next(m.A[k].shape[1] for m in ms if k in m.A) for k in keys}
    off, F = 0, []
    for m in ms:
        F.append(m.F + off)
        off += len(m.V)
    return Mesh(np.concatenate([m.V for m in ms]), np.concatenate(F),
                {k: np.concatenate([m.A.get(k, np.zeros((len(m.V), width[k]))) for m in ms]) for k in keys})


def grid(P, close_u=False, A=None):
    """Quad grid from P (nu, nv, 3)."""
    nu, nv = P.shape[:2]
    idx = np.arange(nu * nv).reshape(nu, nv)
    a = idx if close_u else idx[:-1]
    b = np.roll(idx, -1, 0) if close_u else idx[1:]
    q = np.stack([a[:, :-1], b[:, :-1], b[:, 1:], a[:, 1:]], -1).reshape(-1, 4)
    F = np.concatenate([q[:, [0, 1, 2]], q[:, [0, 2, 3]]])
    return Mesh(P.reshape(-1, 3), F, {k: np.asarray(v).reshape((nu * nv, -1)) for k, v in (A or {}).items()})


def outward(m, center):
    """Flips winding so faces point away from center (point or per-vertex)."""
    N = m.N()
    if np.sum(N * (m.V - center)) < 0:
        m.flip()
    return m


def spline(pts, n=24):
    """Catmull-Rom through pts."""
    p = np.asarray(pts, float)
    p = np.concatenate([2 * p[:1] - p[1:2], p, 2 * p[-1:] - p[-2:-1]])
    seg = np.linalg.norm(np.diff(p[1:-1], axis=0), axis=1)
    L = np.concatenate([[0], np.cumsum(seg)])
    u = np.linspace(0, L[-1], n)
    i = np.clip(np.searchsorted(L, u, "right") - 1, 0, len(seg) - 1)
    t = ((u - L[i]) / np.maximum(seg[i], 1e-9))[:, None]
    a, b, c, d = p[i], p[i + 1], p[i + 2], p[i + 3]
    return 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t ** 3)


def tube(pts, r, sides=7):
    pts = np.asarray(pts, float)
    T = norm(np.gradient(pts, axis=0))
    ref = np.array([0, 1.0, 0]) if abs(T[0, 1]) < 0.9 else np.array([1.0, 0, 0])
    u = norm(np.cross(T[0], ref))
    rings = []
    ang = np.linspace(0, 2 * np.pi, sides, endpoint=False)
    rr = np.broadcast_to(r, len(pts))
    for p, t, k in zip(pts, T, rr):
        u = norm(u - t * (u @ t))
        v = np.cross(t, u)
        rings.append(p + k * (np.cos(ang)[:, None] * u + np.sin(ang)[:, None] * v))
    m = grid(np.array(rings).transpose(1, 0, 2), close_u=True)
    return outward(m, np.tile(pts, (sides, 1)))


def blob(c, r, nu=12, nv=8, R=np.eye(3), boxy=1.0):
    """Superellipsoid."""
    th = np.linspace(0, 2 * np.pi, nu, endpoint=False)
    ph = np.linspace(-np.pi / 2 + 0.02, np.pi / 2 - 0.02, nv)
    T, Pp = np.meshgrid(th, ph, indexing="ij")
    sg = lambda x: np.sign(x) * np.abs(x) ** boxy
    d = np.stack([sg(np.cos(Pp)) * sg(np.cos(T)), sg(np.sin(Pp)), sg(np.cos(Pp)) * sg(np.sin(T))], -1)
    return outward(grid(np.asarray(c) + (d * r) @ R.T, close_u=True), np.asarray(c))
