"""Packer hooks of the jersey piece. See ../README.md.

Repaints the jersey's share of each old body's kit tile in body space: a
crisp edge where the cloth drops off the shoulder pads, a few placed folds
(pulls from the armpits and pad corners, gathers at the tuck), sewn panels
and finished collar and cuffs. The mesh under it is cleaned of its old
crumple and firmed up along the same edge."""
import numpy as np, cv2
from scipy.ndimage import gaussian_filter, gaussian_filter1d, map_coordinates, distance_transform_edt
from scipy.spatial import cKDTree

SLOTS = ('jersey', 'trim', 'trim2')
TAU = 2 * np.pi

# Per old body: how heavy it is, where the plates end, and a seed.
BODIES = {
    'receiver': dict(heavy=0.0, seed=8, tag=1, back=1.405, front=1.455, cap=0.082),
    'quarterback': dict(heavy=0.15, seed=3, tag=2, back=1.405, front=1.455, cap=0.078),
    'lineman': dict(heavy=1.0, seed=5, tag=3, back=1.385, front=1.440, cap=0.092),
}
NUMBER = {'front': [1.47, 0.30], 'back': [1.50, 0.30]}


def ss(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)


def mix(a, b, t): return a + (b - a) * t


def unit(v): return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)


def g(d, w): return np.exp(-(d / w) ** 2)


def wave(P, f=7.0):
    """A cheap, smooth, repeatable wobble in about -1..1."""
    x, y, z = (P * f).T
    return 0.5 * np.sin(x * 1.3 + y * 0.7 + 1.1 * np.sin(z * 1.1)) + 0.5 * np.sin(y * 1.9 - z * 1.2 + x * 0.5 + 2.0)


# ------------------------------------------------------------------ folds
class Folds:
    """Folds drawn as curved strokes on an unrolled, wrapping surface and
    kept in a grid. Each has a rounded ridge and a tighter valley beside it."""

    def __init__(self, seed, wrap, v0, v1, step=0.0015):
        self.r = np.random.default_rng(seed)
        self.wrap, self.v0, self.step = wrap, v0, step
        self.nu, self.nv = int(round(wrap / step)), int((v1 - v0) / step) + 1
        self.du = wrap / self.nu
        self.up = np.zeros((self.nv, self.nu), np.float32); self.dn = self.up.copy()

    def j(self, s): return self.r.uniform(-s, s)

    def add(self, a, b, w, h, via=None, bow=0.0, peak=0.5, flip=1, valley=0.6, rooted=False):
        a, b = np.asarray(a, float), np.asarray(b, float)
        e = b - a; n = np.array([-e[1], e[0]]) / np.linalg.norm(e)
        c = (a + b) / 2 + n * 2 * bow if via is None else np.asarray(via, float)
        k = np.linspace(0, 1, 17)[:, None]
        C = (1 - k) ** 2 * a + 2 * k * (1 - k) * c + k ** 2 * b
        pad = 5.5 * w
        i0, i1 = int(np.floor((C[:, 0].min() - pad) / self.du)), int(np.ceil((C[:, 0].max() + pad) / self.du))
        j0 = max(int((C[:, 1].min() - pad - self.v0) / self.step), 0); j1 = min(int((C[:, 1].max() + pad - self.v0) / self.step) + 1, self.nv)
        if j1 <= j0: return
        I, J = np.meshgrid(np.arange(i0, i1 + 1), np.arange(j0, j1))
        U, V = I * self.du, self.v0 + J * self.step
        seg = np.diff(C, axis=0); sl = np.linalg.norm(seg, axis=1); acc = np.r_[0, np.cumsum(sl)]
        best = np.full(U.shape, 1e9); t = np.zeros(U.shape); s = np.zeros(U.shape)
        for q in range(len(seg)):
            ex, ey = seg[q] / sl[q]; rx, ry = U - C[q, 0], V - C[q, 1]
            f = rx * ex + ry * ey
            fc = np.clip(f, 0 if q else -1e9, sl[q] if q < len(seg) - 1 else 1e9)
            d2 = (rx - fc * ex) ** 2 + (ry - fc * ey) ** 2
            m = d2 < best
            best[m] = d2[m]; t[m] = (acc[q] + fc[m]) / acc[-1]; s[m] = (ry * ex - rx * ey)[m]
        if rooted:
            # a gather: fullest where it leaves the tuck, tapering to a point
            tc = np.clip(t, 0, 1)
            env = ss(-0.3, 0.1, t) * (1 - tc ** 1.8) ** 1.2
            s = flip * s / (w * (0.35 + 0.65 * (1 - tc ** 1.3) ** 0.8))
            ridge = np.where(s < 0, g(s, 1.6), g(s, 1.3))
            val = h * env * (ridge - valley * g(s - 1.9, 1.2))
        else:
            on = (t > 0) & (t < 1)
            env = np.where(on, np.maximum(np.sin(np.pi * np.clip(t, 0, 1) ** (np.log(0.5) / np.log(peak))), 0), 0)
            s = flip * s / (w * (0.4 + 0.6 * env))
            ridge = np.where(s < 0, g(s, 2.0), g(s, 1.1))
            val = h * env ** 0.9 * (ridge - 0.85 * valley * g(s - 1.45, 1.0))
        Iw = I % self.nu
        # crossing folds merge instead of piling up
        self.up[J, Iw] = np.hypot(self.up[J, Iw], np.maximum(val, 0))
        self.dn[J, Iw] = np.hypot(self.dn[J, Iw], np.maximum(-val, 0))

    def done(self, soft=0.016):
        H = soft * np.tanh((self.up - self.dn) / soft)
        self.H = np.c_[H, H[:, :1]]
        return self

    def __call__(self, u, v):
        return map_coordinates(self.H, [np.clip((v - self.v0) / self.step, 0, self.nv - 1), (u / self.du) % self.nu], order=1, mode='nearest')


# Pulls on one half of a panel: (share of the half width out from the centre
# line, share of the height from the tuck up to the plate edge). Start,
# control, end, width, height. One side leads with long pulls across the
# middle, the other answers with shorter ones. They end above the gathers.
# An empty entry keeps the draws of a pull that was taken out.
LEAD = [
    ((0.92, 1.30), (0.70, 0.62), (0.08, 0.42), 0.017, 0.0095),
    ((0.98, 0.94), (0.92, 0.54), (0.66, 0.32), 0.014, 0.0076),
    ((0.62, 1.02), (0.50, 0.72), (0.22, 0.55), 0.013, 0.0062),
    None,
    None,
    ((1.00, 1.45), (0.86, 1.05), (0.66, 0.86), 0.012, 0.0065),
]
TRAIL = [
    ((0.92, 1.30), (0.74, 0.72), (0.34, 0.52), 0.016, 0.0090),
    ((0.98, 0.92), (0.90, 0.56), (0.64, 0.36), 0.015, 0.0082),
    ((0.60, 1.03), (0.54, 0.86), (0.40, 0.76), 0.012, 0.0054),
    None,
    None,
    ((1.00, 1.45), (0.88, 1.10), (0.70, 0.95), 0.012, 0.0065),
]
# Gathers across a whole panel, from the trailing side (-1) to the leading
# side (1): where each leaves the tuck, where its tip points, its reach as a
# share of the height, width and height. They fan out toward the armpits in
# step with the pulls above, so none crosses another.
GATHERS = [(-0.62, -0.88, 0.50, 0.012, 0.0064), (-0.28, -0.58, 0.64, 0.013, 0.0072), (0.04, -0.06, 0.44, 0.012, 0.0064),
           (0.34, 0.62, 0.56, 0.013, 0.0072), (0.68, 0.92, 0.50, 0.012, 0.0064)]
# A broad body has room for a few more.
GATHERS_WIDE = [(-0.72, -0.92, 0.56, 0.012, 0.0060), (-0.46, -0.70, 0.66, 0.013, 0.0066), (-0.20, -0.38, 0.72, 0.013, 0.0066),
                (0.07, -0.02, 0.50, 0.012, 0.0060), (0.30, 0.50, 0.58, 0.013, 0.0066), (0.55, 0.78, 0.56, 0.013, 0.0064),
                (0.80, 0.96, 0.60, 0.012, 0.0060)]


# ------------------------------------------------------------------ the garment
class Jersey:
    def __init__(self, name, prims, slots, belt, number):
        import pack
        self.name, self.cfg = name, BODIES[name]
        self.number = number or NUMBER
        self.hv = self.cfg['heavy']
        rig = pack.rig
        self.SH, EL = np.array(rig['upperarm_l'], float), np.array(rig['lowerarm_l'], float)
        self.UA = unit(EL - self.SH)
        self.UOUT = -unit(np.cross(self.UA, [0, 0, 1.])); self.USIDE = np.cross(self.UA, self.UOUT)

        off = np.cumsum([0] + [len(p['P']) for p in prims])
        P = np.concatenate([p['P'] for p in prims]); D = np.concatenate([p['D'] for p in prims])
        I = np.concatenate([p['I'] + o for p, o in zip(prims, off)])
        lab = np.concatenate([np.full(len(p['I']), SLOTS.index(s)) for p, s in zip(prims, slots)])
        # weld across materials
        _, first, inv = np.unique(np.round(P / 3e-4).astype(np.int64), axis=0, return_index=True, return_inverse=True)
        inv = inv.ravel(); self.inv, self.off = inv, off
        V = P[first]; T = inv[I]; keep = (T[:, 0] != T[:, 1]) & (T[:, 1] != T[:, 2]) & (T[:, 0] != T[:, 2])
        T, lab = T[keep], lab[keep]
        self.V, self.T, self.lab = V, T, lab
        self.A = pack.adjacency(np.arange(len(V)), T)
        self.N = self.normals(V)

        # how much of each point is sleeve
        aw = pack.wsum(D, [f'{b}_{s}' for b in ('upperarm', 'lowerarm', 'pad') for s in 'lr'])[first]
        along, ang, rad = self.arm(V)
        arm = ss(0.30, 0.70, aw) * ss(-0.06, 0.02, along)
        arm = np.maximum(arm, ss(0.06, 0.10, along) * (rad < 0.16) * (aw > 0.5))
        for _ in range(6): arm = 0.5 * arm + 0.5 * (self.A @ arm)
        self.armw = arm

        # the tuck
        self.tuck = float(np.percentile(belt[:, 1], 97)) if belt is not None and len(belt) else float(V[:, 1].min()) + 0.022
        self.girth()
        self.borders()
        self.sleeve(along, ang, rad)
        self.draw()

    def normals(self, V):
        T = self.T; fn = np.cross(V[T[:, 1]] - V[T[:, 0]], V[T[:, 2]] - V[T[:, 0]])
        N = np.zeros_like(V)
        for k in range(3): np.add.at(N, T[:, k], fn)
        return unit(N)

    def arm(self, P):
        Q = P * [1, 1, 1.]; Q[:, 0] = np.abs(Q[:, 0]); Q = Q - self.SH
        a, b = Q @ self.UOUT, Q @ self.USIDE
        return Q @ self.UA, np.arctan2(b, a), np.hypot(a, b)

    def girth(self):
        """Unrolls the torso by arc length round a section above the waist."""
        V = self.V; y = self.tuck + 0.07
        Q = V[(np.abs(V[:, 1] - y) < 0.035) & (self.armw < 0.2)].copy(); Q[:, 0] = np.abs(Q[:, 0])
        self.cz = (Q[:, 2].min() + Q[:, 2].max()) / 2
        ang = np.arctan2(Q[:, 0], Q[:, 2] - self.cz); rad = np.hypot(Q[:, 0], Q[:, 2] - self.cz)
        a = np.linspace(0, np.pi, 181)
        r = np.array([rad[np.abs(ang - t) < 0.12].max() if (np.abs(ang - t) < 0.12).any() else np.nan for t in a])
        ok = ~np.isnan(r); r = np.interp(a, a[ok], r[ok])
        r = gaussian_filter1d(np.r_[r[::-1], r, r[::-1]], 6)[181:362]
        x, z = r * np.sin(a), r * np.cos(a)
        self.ga, self.arc = a, np.r_[0, np.cumsum(np.hypot(np.diff(x), np.diff(z)))]
        self.half = self.arc[-1]; self.side = self.arc[np.argmax(x)]; self.C = 2 * self.half

    def around(self, P):
        a = np.arctan2(np.abs(P[:, 0]), P[:, 2] - self.cz)
        return np.where(P[:, 0] < 0, -1, 1) * np.interp(a, self.ga, self.arc)

    def edges(self):
        T = self.T; E = np.sort(np.r_[T[:, [0, 1]], T[:, [1, 2]], T[:, [2, 0]]], 1); L = np.tile(self.lab, 3)
        key = E[:, 0] * len(self.V) + E[:, 1]; o = np.argsort(key, kind='stable'); key, E, L = key[o], E[o], L[o]
        same = key[1:] == key[:-1]
        single = np.ones(len(key), bool); single[1:] &= ~same; single[:-1] &= ~same
        diff = np.where(same & (L[1:] != L[:-1]))[0]
        return E[single], E[diff], np.minimum(L[diff], L[diff + 1])

    def sample(self, E):
        if not len(E): return np.zeros((0, 3))
        a, b = self.V[E[:, 0]], self.V[E[:, 1]]
        return (a[:, None] + (b - a)[:, None] * np.linspace(0, 1, 8)[None, :, None]).reshape(-1, 3)

    def borders(self):
        V = self.V; rim, cut, lo = self.edges()
        self.rim = np.zeros(len(V), bool); self.rim[rim.ravel()] = True
        mid = V[cut].mean(1) if len(cut) else np.zeros((0, 3))
        neck = (np.abs(mid[:, 0]) < 0.19) & (mid[:, 1] > 1.66) & (lo == 0)
        col = self.sample(cut[neck])
        self.collar = cKDTree(col) if len(col) > 20 else None
        self.collar_in = np.zeros(len(V), bool)
        if self.collar is not None:
            tc = self.T[self.lab == 1]; c = V[tc].mean(1)
            self.collar_in[tc[(np.abs(c[:, 0]) < 0.19) & (c[:, 1] > 1.66)].ravel()] = True
        self.nz = float(col[:, 2].mean()) if len(col) else 0.03
        outer = self.sample(cut[~neck & (lo == 0)])
        self.cut_out = cKDTree(outer) if len(outer) > 20 else None
        # flank panels (the lineman's) or sleeve stripes
        self.flank = None
        if len(outer) and (outer[:, 1] < 1.35).mean() > 0.3:
            ys = np.arange(self.tuck, outer[:, 1].max(), 0.02); zc, zw = [], []
            for y in ys:
                s = outer[np.abs(outer[:, 1] - y) < 0.02, 2]
                if len(s) < 4: s = outer[np.argsort(np.abs(outer[:, 1] - y))[:40], 2]
                zc.append((s.min() + s.max()) / 2); zw.append((s.max() - s.min()) / 2)
            self.flank = (np.polyfit(ys, zc, 1), float(np.median(zw)), float(outer[:, 1].max()))

    def sleeve(self, along, ang, rad):
        on = (self.armw > 0.8) & (rad < 0.2)
        n = 24; a = np.linspace(-np.pi, np.pi, n, endpoint=False)
        end = np.array([np.percentile(along[on & (np.abs((ang - t + np.pi) % TAU - np.pi) < 0.25)], 98) for t in a])
        end = np.clip(end, np.median(end) - 0.02, np.median(end) + 0.02)
        for _ in range(2): end = (np.roll(end, 1) + 2 * end + np.roll(end, -1)) / 4
        self.ea, self.end = a, end; self.E = float(np.median(end))
        self.RA = float(np.clip(np.median(rad[on & (along > self.E - 0.05)]), 0.06, 0.11))
        # where the sleeve stripes sit
        self.stripes = None
        if self.flank is None and self.cut_out is not None:
            s = self.arm(self.cut_out.data)[0]; self.stripes = (float(np.percentile(s, 3)), float(np.percentile(s, 97)))

    def cuff(self, along, ang):
        return np.interp(ang, self.ea, self.end, period=TAU) - along

    # -------------------------------------------------------------- plates
    def edge_y(self, x, front):
        """Height of the lower edge of the plates at |x|."""
        k = 1 + 0.3 * self.hv; x = x / k
        # back plate: a broad shield, lowest over the spine, its corners rounding up to the armpit
        b = self.cfg['back'] - 0.012 * g(x, 0.07) + 0.012 * ss(0.0, 0.12, x) + 0.11 * ss(0.09, 0.24, x) ** 1.4
        # chest shield: dips at the sternum and sweeps up under the arm
        f = self.cfg['front'] - 0.020 * g(x, 0.06) + 0.09 * ss(0.07, 0.23, x) ** 1.2
        return mix(b, f, front)

    def calm(self, P, front):
        """1 where the numbers sit."""
        (fy, fs), (by, bs) = self.number['front'], self.number['back']
        cy, sz = mix(by, fy, front), mix(bs, fs, front)
        hh, hw = 0.41 * sz, 0.48 * sz
        return (1 - ss(hw - 0.03, hw + 0.02, np.abs(P[:, 0]))) * (1 - ss(hh - 0.02, hh + 0.02, np.abs(P[:, 1] - cy)))

    def zones(self, P, arm):
        x, y, z = np.abs(P[:, 0]), P[:, 1], P[:, 2]
        front = ss(-0.04, 0.06, z - self.cz)
        d = y - self.edge_y(x, front)
        face = ss(0.02, 0.08, np.abs(z - self.cz))
        k = 1 + 0.3 * self.hv
        plate = (1 - ss(0.2, 0.6, arm)) * face * (1 - ss(0.16 * k, 0.235 * k, x))
        along, ang, _ = self.arm(P)
        outw = np.cos(ang)
        dc = self.cfg['cap'] - (along - 0.03 * (1 - outw))
        cap = ss(0.3, 0.7, arm) * ss(-0.7, -0.1, outw)
        return front, d, plate, along, ang, dc, cap

    # -------------------------------------------------------------- folds
    def draw(self):
        hv = self.hv; F = Folds(self.cfg['seed'], self.C, self.tuck - 0.08, self.SH[1] + 0.1); r = F.r
        G = Folds(self.cfg['seed'] + 20, self.C, self.tuck - 0.08, self.tuck + 0.3)
        y0 = self.tuck
        gain0 = 1.1 + 0.35 * hv; wide = 0.95 + 0.2 * hv
        lean = 1 if self.name != 'quarterback' else -1
        panels = []
        for back in (True, False):
            half = self.half - self.side if back else self.side
            top = self.cfg['back' if back else 'front']; H = top - y0
            gain = gain0 * (1.0 if back else 1.0 - 0.1 * hv)
            lead = lean if back else -lean
            for sg in (1, -1):
                at = lambda a, h: np.array([sg * (self.half - a * half if back else a * half), y0 + h * H])
                flip = -sg if back else sg
                for pull in (LEAD if sg == lead else TRAIL):
                    dh, da, de, kw, kh, dc = F.j(0.04), F.j(0.05), F.j(0.03), r.uniform(0.92, 1.08), r.uniform(0.92, 1.08), F.j(0.04)
                    if pull is None: continue
                    p0, p1, p2, w, h = pull
                    F.add(at(p0[0], p0[1] + dh), at(p2[0] + da, p2[1] + dh + de), w * wide * kw,
                          h * gain * kh, via=at(p1[0] + dc, p1[1] + dh), peak=0.42, flip=flip)
                # a short tug off the pad's corner
                F.add(at(0.74, 1.06), at(0.60 + F.j(0.04), 0.80), 0.010 * wide, 0.0048 * gain, bow=0.006 * sg, peak=0.35, flip=flip)
                r.uniform(size=30 if sg == lead else 24)  # draws of the old gathers
            panels.append((half, H, lead, back))
        self.F = F.done(0.022)
        # pulls give way to the gathers over the tuck
        v = F.v0 + np.arange(F.nv) * F.step - y0
        F.H = (F.H * ss(0.02, 0.08, v)[:, None]).astype(np.float32)
        busy = gaussian_filter(np.abs(F.H[:, :-1]), 0.012 / F.step, mode=('nearest', 'wrap'))
        busy = np.c_[busy, busy[:, :1]]
        taken = lambda Q: map_coordinates(busy, [(Q[:, 1] - F.v0) / F.step, (Q[:, 0] / F.du) % F.nu], order=1, mode='nearest')
        k = np.linspace(0, 1, 25)[:, None]
        for half, H, lead, back in panels:
            # gathers rise from the tuck and bend out toward the armpits
            along = lambda a: (self.half - lead * a * half) if back else lead * a * half
            for a, b, L, w, h in (GATHERS_WIDE if hv > 0.5 else GATHERS):
                a = a + G.j(0.025); L = L * (0.5 * H + 0.1) * G.r.uniform(0.9, 1.1)
                u0, u1 = along(a), along(b + G.j(0.025))
                A, B = np.array([u0, y0 - 0.008]), np.array([u1, y0 + L])
                C = np.array([u0 + 0.25 * (u1 - u0), y0 + 0.55 * L])
                # stop short of the pulls above
                hit = np.where(taken((1 - k) ** 2 * A + 2 * k * (1 - k) * C + k ** 2 * B) > 0.0018)[0]
                if len(hit):
                    e = max(k[hit[0], 0], 0.5)
                    C, B = A + e * (C - A), (1 - e) ** 2 * A + 2 * e * (1 - e) * C + e ** 2 * B
                G.add(A, B, w * wide, h * (1.15 - 0.05 * hv) * G.r.uniform(0.9, 1.1),
                      via=C, flip=-np.sign(u1 - u0), rooted=True, valley=0.3)
        self.G = G.done(0.012)

        CA = TAU * self.RA; self.S = []
        cap, E = self.cfg['cap'], self.E
        lo = cap + 0.014; hi = E - 0.035
        if self.stripes: lo = hi = (self.stripes[1] + E - 0.02) / 2 - 0.008
        for k in range(2):
            A = Folds(self.cfg['seed'] + 10 + k, CA, -0.1, E + 0.1)
            mid = (lo + hi) / 2
            # bunching under the cap's lip
            A.add((-0.13, lo), (0.08, lo + 0.010 + A.j(0.003)), 0.009, 0.0055, bow=0.004, peak=0.45)
            A.add((-0.02, mid + 0.012), (0.16, mid + 0.002), 0.009, 0.0050, bow=-0.004, peak=0.55)
            A.add((-0.19, mid + 0.016), (-0.06, mid + 0.004), 0.008, 0.0045, bow=0.004)
            # compression in the armpit
            for dv, L in ((0.02, 0.16), (0.06, 0.14), (0.10, 0.12)):
                c = CA / 2 + A.j(0.02)
                A.add((c - L / 2, dv), (c + L / 2, dv + 0.02 + A.j(0.01)), 0.011, 0.0065, bow=0.008)
            self.S.append(A.done())

    # -------------------------------------------------------------- surface
    def collar_d(self, P, inside):
        if self.collar is None: return np.full(len(P), 1.0)
        d, _ = self.collar.query(P, distance_upper_bound=0.08); d = np.minimum(d, 0.08)
        return np.where(inside > 0.5, -d, d)

    def cut_d(self, P):
        tree = self.cut_out
        if tree is None: return np.full(len(P), 1.0)
        d, _ = tree.query(P, distance_upper_bound=0.05); return np.minimum(d, 0.05)

    def surface(self, P, arm, inside, trim, full=True):
        """Height of the relief at P, and with `full` the shade, occlusion and roughness too."""
        x, y, z = P.T; ax = np.abs(x); hv = self.hv
        front, d, plate, along, ang, dc, cap = self.zones(P, arm)
        calm = self.calm(P, front) * (1 - arm)
        torso = 1 - ss(0.3, 0.7, arm)
        u = self.around(P); au = np.abs(u)
        wv = wave(P)
        e = self.cuff(along, ang)

        # folds
        free = 1 - 0.9 * ss(-0.005, 0.03, d) * np.maximum(plate, ss(0.06, 0.14, d))
        ft = self.F(u + 0.004 * wv, y + 0.005 * wv) * free * (1 - 0.5 * calm)
        fg = self.G(u + 0.002 * wv, y + 0.002 * wv) * (1 - 0.5 * calm) * (1 - arm) * (1 - 0.5 * trim)
        ua = ang * self.RA
        fa = np.where(x > 0, self.S[0](ua, along + 0.003 * wv), self.S[1](ua, along + 0.003 * wv))
        fa *= (1 - 0.9 * ss(-0.005, 0.02, dc) * cap) * ss(0.016, 0.035, e)
        f = mix(ft, fa, arm) * (1 - 0.5 * trim)

        # the plate's edge: a firm lip, then the cloth falls away under it
        pg = plate * mix(1.0, 0.65, front) * (1 - 0.35 * calm)
        lip = ss(-0.014, 0.003, d) + 0.2 * g(d - 0.008, 0.010)
        caplip = ss(-0.014, 0.004, dc) + 0.2 * g(dc - 0.008, 0.010)
        shell = 0.0075 * lip * pg + 0.0060 * caplip * cap
        under = np.maximum(g(d + 0.016, 0.015) * pg, g(dc + 0.015, 0.013) * cap)

        # seams
        w = 0.0022
        if self.flank is not None:
            (kz, c0), zw, top = self.flank
            dp = np.abs(z - (kz * y + c0)) - (zw + 0.022)
            side = ss(0.10, 0.14, ax) * (1 - ss(top - 0.01, top + 0.03, y))
        else:
            hw = 0.068 + 0.04 * ss(self.tuck + 0.03, 1.52, y)
            dp = np.abs(au - self.side) - hw
            side = 1 - ss(1.52, 1.57, y)
        side = side * torso
        # yoke seam over the numbers
        (fy, fs), (by, bs) = self.number['front'], self.number['back']
        k = 1 + 0.3 * hv
        yk = np.where(z > self.cz, fy + 0.41 * fs + 0.026 + 0.05 * (ax / (0.22 * k)) ** 2, by + 0.41 * bs + 0.030 - 0.02 * (ax / (0.22 * k)) ** 2)
        dy = y - yk
        # armhole: curves in over the chest and back and out toward the armpit
        hole = (0.215 + 0.03 * hv) + 2.2 * np.maximum(1.64 - y, 0) ** 2 + 1.2 * np.maximum(y - 1.70, 0) ** 2 - 0.012 * ss(0.0, 0.12, np.abs(z - self.SH[2]))
        dh = ax - hole
        hg = ss(1.52, 1.58, y)
        yg = ss(0.03, 0.07, np.abs(z - self.cz)) * (1 - ss(-0.004, 0.002, dh))
        cd = self.collar_d(P, inside)
        td = self.cut_d(P)

        def seam(dist, gate):
            # the groove, a raised welt on one side and a row of stitches
            groove = g(dist, w); welt = g(dist - 0.006, 0.0045); st = g(dist + 0.0075, 0.0016)
            return groove * gate, welt * gate, st * gate
        S = [seam(dp, side), seam(dy, yg * 0.8), seam(-dh, hg * 0.8), seam(cd - 0.004, 1.0)]
        groove = np.maximum.reduce([s[0] for s in S]); welt = np.maximum.reduce([s[1] for s in S]); st = np.maximum.reduce([s[2] for s in S])
        run = np.where(arm > 0.5, ua + along, u + y)
        stitch = 0.6 + 0.4 * np.sin(run * TAU / 0.007)
        # cuff: a turned hem with two rows of stitching
        onarm = 1 - torso
        hem = (1 - ss(0.017, 0.023, e)) * onarm
        hs = np.maximum(g(e - 0.012, 0.0018), g(e - 0.021, w)) * onarm
        # trim is sewn on
        tg = g(td, 0.0022) * (cd > 0.02)
        ts = g(td - 0.006, 0.0016) * (1 - trim) * (cd > 0.02)
        # collar band
        band = 1 - ss(-0.003, 0.003, cd)
        rib = np.sin(np.arctan2(x, z - self.nz) * 110) * band

        h = (f + fg + shell - 0.0011 * groove + 0.0006 * welt - 0.0005 * st * stitch + 0.0012 * hem - 0.0012 * hs
             - 0.0010 * tg - 0.0005 * ts * stitch + 0.0005 * trim + 0.0022 * band + 0.0004 * rib)
        if not full: return h

        panel = (1 - ss(-0.002, 0.002, dp)) * side
        yoke = ss(-0.002, 0.002, dy) * (1 - ss(-0.004, 0.002, dh))
        onplate = np.maximum(ss(-0.01, 0.01, d) * plate, ss(-0.01, 0.01, dc) * cap)
        # open mesh on the side panels only; the shader carries the fine knit
        p = 0.008; j = np.floor(y / p); ma = (u / p + 0.5 * (j % 2)) % 1 - 0.5; mb = y / p - j - 0.5
        holes = (1 - ss(0.15, 0.45, np.hypot(ma, mb))) * panel * (1 - trim)

        bundle = np.clip(f / 0.0065, -1, 0.5)
        # lighter valleys low on the body, where cloth's own relief adds to them
        low = (1 - ss(0.06, 0.14, y - self.tuck)) * torso
        bundle = np.where(bundle < 0, bundle * (1 - 0.6 * low), bundle)
        gath = np.clip(fg / 0.006, -1, 0.5)
        tucksh = 1 - ss(-0.004, 0.022, y - self.tuck)
        lines = np.maximum.reduce([groove, hs, tg])
        sts = np.maximum(st, ts) * stitch
        shade = (0.92 + 0.16 * bundle + 0.12 * gath - 0.20 * lines - 0.10 * sts - 0.05 * panel - 0.08 * holes - 0.02 * yoke
                 - 0.17 * under + 0.04 * g(d - 0.01, 0.012) * pg - 0.14 * tucksh * torso - 0.05 * hem + 0.06 * rib - 0.04 * band)
        occ = 1 - 0.30 * under - 0.25 * np.clip(-bundle, 0, 1) - 0.15 * np.clip(-gath, 0, 1) - 0.10 * lines - 0.2 * tucksh * torso
        rough = 0.78 - 0.16 * onplate - 0.04 * yoke + 0.06 * panel + 0.04 * np.clip(bundle + gath, 0, 1) - 0.08 * trim - 0.04 * hem
        return h, shade, occ, rough

    # -------------------------------------------------------------- mesh
    def reshape(self):
        """Displacement of each welded vertex."""
        V, A, N = self.V, self.A, self.N
        front, d, plate, along, ang, dc, cap = self.zones(V, self.armw)
        e = self.cuff(along, ang)
        hold = ss(0.0, 0.05, V[:, 1] - self.tuck) * mix(1, ss(0.01, 0.05, e), self.armw) * ss(0.01, 0.06, self.collar_d(V, self.collar_in * 1.0))
        hold = hold * ~self.rim
        # smooth out the old crumple below the plates, along the normal only
        low = hold * (1 - ss(-0.02, 0.06, d)) * (1 - self.armw)
        S = V.copy()
        for _ in range(6):
            for k in (0.5, -0.52):
                S = S + k * N * ((A @ S - S) * N).sum(1, keepdims=True) * low[:, None]
        Ns = self.normals(S)
        for _ in range(4): Ns = unit(0.5 * Ns + 0.5 * (A @ Ns))
        # firm the plates down to their edge
        pg = plate * mix(1.0, 0.6, front)
        step = 0.009 * ss(-0.03, 0.015, d) * (1 - ss(0.05, 0.14, d)) * pg - 0.002 * g(d + 0.05, 0.035) * pg
        step += 0.005 * ss(-0.02, 0.015, dc) * (1 - ss(0.03, 0.08, dc)) * cap - 0.003 * g(dc + 0.03, 0.02) * cap
        # slack blousing over the belt
        up = V[:, 1] - self.tuck
        blouse = 0.006 * g(up - 0.045, 0.03) * (1 - self.armw)
        u = self.around(V)
        f = (self.F(u, V[:, 1]) + self.G(u, V[:, 1])) * (1 - ss(-0.01, 0.03, d)) * (1 - self.armw) * (1 - 0.55 * self.calm(V, front))
        for _ in range(2): f = 0.5 * f + 0.5 * (A @ f)
        off = (step + blouse + 0.4 * f) * hold
        for _ in range(3): off = (0.5 * off + 0.5 * (A @ off)) * hold
        Q = S + Ns * off[:, None]
        D = Q - V; D *= np.minimum(1, 0.016 / np.maximum(np.linalg.norm(D, axis=1), 1e-9))[:, None]
        dN = self.normals(V + D) - N
        for _ in range(2): dN = 0.5 * dN + 0.5 * (A @ dN)
        return D, dN


# ------------------------------------------------------------------ rasterizing
def raster(U, I, W, H):
    """Triangle and barycentric weights under each texel centre."""
    tri = np.full((H, W), -1, np.int32); bc = np.zeros((H, W, 3), np.float32); best = np.full((H, W), -1e9, np.float32)
    X = U * [W, H] - 0.5
    for n, t in enumerate(I):
        (ax, ay), (bx, by), (cx, cy) = X[t]
        x0, x1 = max(int(np.floor(min(ax, bx, cx))), 0), min(int(np.ceil(max(ax, bx, cx))), W - 1)
        y0, y1 = max(int(np.floor(min(ay, by, cy))), 0), min(int(np.ceil(max(ay, by, cy))), H - 1)
        d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
        if x1 < x0 or y1 < y0 or abs(d) < 1e-9: continue
        gx, gy = np.meshgrid(np.arange(x0, x1 + 1), np.arange(y0, y1 + 1))
        l0 = ((by - cy) * (gx - cx) + (cx - bx) * (gy - cy)) / d; l1 = ((cy - ay) * (gx - cx) + (ax - cx) * (gy - cy)) / d; l2 = 1 - l0 - l1
        m = np.minimum(np.minimum(l0, l1), l2)
        sub = best[y0:y1 + 1, x0:x1 + 1]
        on = (m > -1.0 / max(np.sqrt(abs(d)), 1)) & (m > sub)
        if not on.any(): continue
        sub[on] = m[on]; tri[y0:y1 + 1, x0:x1 + 1][on] = n
        L = np.stack([l0[on], l1[on], l2[on]], 1).clip(0, 1); bc[y0:y1 + 1, x0:x1 + 1][on] = L / (L.sum(1, keepdims=True) + 1e-9)
    return tri, bc


def frames(P, U, I):
    """Directions in which u and v grow over each triangle, and the size of a texel."""
    e1, e2 = P[I[:, 1]] - P[I[:, 0]], P[I[:, 2]] - P[I[:, 0]]
    a, b = U[I[:, 1]] - U[I[:, 0]], U[I[:, 2]] - U[I[:, 0]]
    det = a[:, 0] * b[:, 1] - b[:, 0] * a[:, 1]; s = np.where(det < 0, -1, 1)[:, None]
    T = (e1 * b[:, 1:] - e2 * a[:, 1:]) * s; B = (e2 * a[:, :1] - e1 * b[:, :1]) * s
    area = np.linalg.norm(np.cross(e1, e2), axis=1)
    return unit(T), unit(B), np.sqrt(area.sum() / max(np.abs(det).sum(), 1e-9))


def mine(prefix, prims, info, idx):
    if prefix not in BODIES: return []
    out = [i for i in idx if info[i]['slot'] in SLOTS and prims[i]['part'] == 'body' and len(prims[i]['I']) and not prims[i].get('nouv')]
    return out if any(info[i]['slot'] == 'jersey' for i in out) else []


def gear(A, B, c):
    if c.tile is not None: return None
    idx = mine(c.prefix, c.prims, c.info, c.idx)
    if not idx: return None
    # only the old bodies, whose trim is cut into the mesh
    if any(c.info[i]['mask'] is not None or '_NUM' in c.prims[i]['attrs'] for i in idx): return None
    import pack
    prims = [c.prims[i] for i in idx]; slots = [c.info[i]['slot'] for i in idx]
    belt = [p['P'] for p, f in zip(c.prims, c.info) if f['slot'] == 'belt']
    J = Jersey(c.prefix, prims, slots, np.concatenate(belt) if belt else None, c.src.ex.get('number'))

    H, W = A.shape[:2]
    # work near the size the tile ends up at
    n = min(W, int(c.size))
    P = np.concatenate([p['P'] for p in prims]); U = np.concatenate([p['UV'] for p in prims])
    I = np.concatenate([p['I'] + o for p, o in zip(prims, J.off)])
    tl = np.concatenate([np.full(len(p['I']), SLOTS.index(s)) for p, s in zip(prims, slots)])
    tri, bc = raster(U, I, n, n)
    cov = tri >= 0; t = tri[cov]; w = bc[cov].astype(float)
    at = lambda X: (X[I[t]] * (w if X.ndim == 1 else w[..., None])).sum(1)
    Q = at(P); arm = at(J.armw[J.inv])
    trim = (tl[t] > 0).astype(float)
    inside = trim * ((np.abs(Q[:, 0]) < 0.19) & (Q[:, 1] > 1.66))
    T, Bt, tex = frames(P, U, I); tex /= n
    T, Bt = T[t], Bt[t]

    h, shade, occ, rough = J.surface(Q, arm, inside, trim)
    eps = tex * 0.8
    du = (J.surface(Q + T * eps, arm, inside, trim, False) - J.surface(Q - T * eps, arm, inside, trim, False)) / (2 * eps)
    dv = (J.surface(Q + Bt * eps, arm, inside, trim, False) - J.surface(Q - Bt * eps, arm, inside, trim, False)) / (2 * eps)
    gain = 1.3
    nrm = unit(np.c_[-du * gain, dv * gain, np.ones(len(h))])
    nrm[:, :2] *= np.minimum(1, 0.75 / np.maximum(np.linalg.norm(nrm[:, :2], axis=1), 1e-6))[:, None]

    def fill(v):
        v = np.asarray(v, np.float32).reshape(len(h), -1); o = np.zeros((n, n, v.shape[1]), np.float32); o[cov] = v; return o
    M = pack.dilate(fill(np.c_[nrm[:, :2] * 0.5 + 0.5, shade, occ, rough]), cov)
    M = cv2.GaussianBlur(M, (0, 0), 0.6)
    up = lambda a: cv2.resize(a, (W, H), interpolation=cv2.INTER_LINEAR)

    # Where to write: the jersey's own texels and the empty ones nearest them.
    others = [i for i in c.idx if i not in idx]
    own = pack.cover([(c.prims[i]['UV'], c.prims[i]['I']) for i in idx], W, H)
    oth = pack.cover([(c.prims[i]['UV'], c.prims[i]['I']) for i in others], W, H) if others else np.zeros((H, W), bool)
    if oth.any():
        near = distance_transform_edt(~own) < distance_transform_edt(~oth)
        keep = cv2.dilate(oth.astype(np.uint8), np.ones((5, 5), np.uint8)) > 0
        region = own | (near & ~keep)
    else: region = np.ones((H, W), bool)

    A2, B2 = A.astype(np.float32).copy(), B.astype(np.float32).copy()
    ao = B2[..., 0]
    ao_s = cv2.GaussianBlur(pack.dilate(ao, own), (0, 0), 3)
    M = up(M)
    o2 = np.clip(ao_s * M[..., 3], 0.3, 1)
    sh = np.clip(M[..., 2], 0.4, 1.0) * mix(1, ao_s, 0.3)
    newA = np.dstack([M[..., 0], M[..., 1], np.sqrt(np.clip(sh, 0, 1))])
    A2[region] = newA[region]
    B2[region, 0] = o2[region]; B2[region, 1] = np.clip(M[..., 4], 0, 1)[region]

    dP, dN = J.reshape()
    J.move = {}
    for k, p in enumerate(prims):
        v = J.inv[J.off[k]:J.off[k + 1]]
        J.move[id(p)] = (dP[v], dN[v])
    c.src.jersey = J
    return A2, B2


def mat(m, c):
    J = getattr(c.src, 'jersey', None)
    if J is None or id(c.p) not in J.move: return None
    return {**m, 'jersey': J.cfg['tag'] + (0 if c.slot == 'jersey' else 3), 'bump': 1.2}


def prim(q, c):
    J = getattr(c.src, 'jersey', None)
    if J is None or id(c.p) not in J.move: return None
    dP, dN = J.move[id(c.p)]
    if len(q['P']) != len(dP) or not np.array_equal(q['P'], c.p['P']):
        # number mapping duplicates vertices along the sides
        _, i = cKDTree(np.c_[c.p['P'], c.p['UV']]).query(np.c_[q['P'], q['UV']])
        dP, dN = dP[i], dN[i]
    return {**q, 'P': q['P'] + dP, 'N': unit(q['N'] + dN)}
