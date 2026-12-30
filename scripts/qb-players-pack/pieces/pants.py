"""Packer hooks of the pants piece. See ../README.md.

On the original bodies this bakes pads, seams and a few tension folds into
the pants' part of the atlas, gives the cut-out leg stripe the pants'
material and rebuilds the belt and its buckle. Every primitive keeps its
name and place in the source, so that later pieces still find them. The stripe, the belt's fittings and the
sock tops are drawn by qb/gfx/players/pieces/pants.js from `aux`."""
import numpy as np, cv2
from scipy.ndimage import gaussian_filter1d, distance_transform_edt
import pack
from pack import ss, unit, rig

BODIES = ('receiver', 'quarterback', 'lineman')
KNEE = float(rig['calf_l'][1])
CUFF = 0.030      # height of the elastic band at the hem
BELT = 0.016      # half height of the belt's face
FITS = {}         # body -> measurements, shared between the hooks


def g(d, w): return np.exp(-(d / w) ** 2)


def samples(P, I, n=6):
    """Points spread over the triangles."""
    r = np.random.default_rng(3).random((len(I), n, 2)); r = np.where(r.sum(2, keepdims=True) > 1, 1 - r, r)
    t = P[I]
    return np.concatenate([P, (t[:, None, 0] + r[..., :1] * (t[:, None, 1] - t[:, None, 0]) + r[..., 1:] * (t[:, None, 2] - t[:, None, 0])).reshape(-1, 3)])


def mirror(P): return np.c_[np.abs(P[:, 0]), P[:, 1:]]


# ------------------------------------------------------------------ measurements
class Fit:
    def __init__(self, body, P, I, trim, belt):
        self.body = body
        S = mirror(samples(P, I))
        self.hem = float(np.percentile(S[:, 1], 0.3))
        mid = S[S[:, 0] < 0.008]
        self.crotch = float(np.clip(mid[:, 1].min(), 0.97, 1.02)) if len(mid) else 1.0
        self.belt = float((belt[:, 1].min() + belt[:, 1].max()) / 2)
        self.waist = self.belt - BELT
        ys = np.arange(self.hem + 0.01, self.belt, 0.02); C = []
        for y in ys:
            q = S[np.abs(S[:, 1] - y) < 0.015]; lo, hi = q.min(0), q.max(0)
            C.append([(lo[0] + hi[0]) / 2, (lo[2] + hi[2]) / 2, (hi[0] - lo[0]) / 2, (hi[2] - lo[2]) / 2])
        C = np.array(C)
        self.k = float(np.clip(np.interp(0.85, ys, C[:, 2]) / 0.104, 0.9, 1.4))
        # above the crotch the leg's axis runs on up toward the hip joint
        up = ss(self.crotch - 0.12, self.crotch + 0.02, ys)
        C[:, 0] = C[:, 0] * (1 - up) + 0.125 * self.k ** 0.8 * up
        C[:, 1] = C[:, 1] * (1 - up) + 0.015 * up
        self.ys, self.C = ys, gaussian_filter1d(C, 2.0, axis=0, mode='nearest')
        # the stripe: one straight run, close to where the cut-out one lay
        if trim is not None and len(trim) > 20:
            a, b = np.polyfit(trim[:, 1], trim[:, 2], 1)
            a = float(np.clip(a, -0.04, 0.06)); b = float(np.mean(trim[:, 2] - a * trim[:, 1]))
            self.stripe = (a, b)
        else: self.stripe = (0.0, 0.0)
        self.hw = 0.0155 * self.k ** 0.5

    def frame(self, P):
        """(outward, forward) offsets from the leg's axis and the angle round it, 0 in front."""
        Q = mirror(P); y = Q[:, 1]
        dx = Q[:, 0] - np.interp(y, self.ys, self.C[:, 0]); dz = Q[:, 2] - np.interp(y, self.ys, self.C[:, 1])
        return dx, dz, np.arctan2(dx, dz)

    def across(self, P): return P[:, 2] - (self.stripe[0] * P[:, 1] + self.stripe[1])

    def pads(self, P):
        """Signed distances outside the thigh, knee and hip pads, in yards."""
        dx, dz, th = self.frame(P); y = P[:, 1]; k = self.k; R = 0.105 * k

        def pad(a, yc, hw, hh, taper, n):
            u = ((th - a + np.pi) % (2 * np.pi) - np.pi) * R; v = (y - yc) / hh
            w = hw * (1 + taper * np.clip(v, -1, 1))
            r = (np.abs(u / w) ** n + np.abs(v) ** n) ** (1 / n)
            return (r - 1) * (0.5 * (hw + hh))
        return (pad(0.25, KNEE + 0.228, 0.086 * k, 0.118, 0.18, 2.7),
                pad(0.06, KNEE + 0.002, 0.084 * k ** 0.8, 0.070, 0.15, 2.4),
                pad(2.05, self.waist - 0.105, 0.052 * k, 0.052, 0.0, 2.6))


# ------------------------------------------------------------------ folds
class Folds:
    """Separate folds on an unrolled surface: a soft ridge with a tighter crease beside it."""
    def __init__(self, seed, wrap=0.0):
        self.r = np.random.default_rng(seed); self.rows = []; self.wrap = wrap

    def add(self, a, b, w, h, bow=0.0, skew=0.8):
        side = -1.0 if b[0] > a[0] else 1.0     # the crease lies below the ridge
        self.rows.append((*a, *b, w, h, bow, skew, side))

    def __call__(self, u, v):
        out = np.zeros(len(u)); o = np.argsort(v); vs = v[o]
        for x0, y0, x1, y1, w, h, bow, skew, side in self.rows:
            pad = 4 * w + abs(bow)
            i = o[np.searchsorted(vs, min(y0, y1) - pad):np.searchsorted(vs, max(y0, y1) + pad)]
            dx = u[i] - x0
            if self.wrap: dx = (dx + self.wrap / 2) % self.wrap - self.wrap / 2
            dy = v[i] - y0; ex, ey = x1 - x0, y1 - y0; L = np.hypot(ex, ey)
            t = (dx * ex + dy * ey) / L ** 2; s = (dy * ex - dx * ey) / L
            on = (t > 0) & (t < 1) & (np.abs(s) < pad)
            t, s, i = t[on], s[on], i[on]
            env = np.sin(np.pi * t ** skew)
            s = side * (s - bow * env) / (w * (0.5 + 0.5 * env))
            ridge = np.where(s < 0, g(s, 1.7), g(s, 0.9))
            out[i] += h * env ** 1.2 * (ridge - 0.55 * g(s - 1.2, 0.7))
        return out


def fold_field(F):
    k, cr = F.k, F.crotch
    R = 0.105 * k; C = 2 * np.pi * R; inner, back = -C / 4, C / 2
    legs = []
    for j in range(2):
        L = Folds(11 + j, C); u = L.r.uniform
        # behind the knee: a few uneven creases
        for i, (dy, ln, tilt, h) in enumerate(((0.045, 0.13, 0.10, 0.0040), (0.008, 0.19, -0.06, 0.0055), (-0.026, 0.15, 0.08, 0.0045), (-0.058, 0.10, -0.12, 0.0030))):
            c = back + u(-0.03, 0.03); a = tilt + u(-0.08, 0.08); d = np.array([np.cos(a), np.sin(a)]) * ln * k / 2
            m = np.array([c, KNEE + dy + u(-0.006, 0.006)])
            L.add(m - d, m + d, 0.0105, h, u(-0.012, 0.012), u(0.8, 1.2))
        # inside of the knee and thigh
        L.add((inner - 0.01, KNEE + 0.03), (inner + 0.08, KNEE + 0.06 + u(-0.01, 0.01)), 0.011, 0.0030, 0.008)
        for i, (y0, a, ln) in enumerate(((cr - 0.08, 0.35, 0.14), (cr - 0.17, 0.15, 0.10))):
            s0 = np.array([inner + 0.0 + u(0, 0.02), y0 + u(-0.015, 0.015)]); a += u(-0.15, 0.15)
            L.add(s0, s0 + np.array([np.cos(a), np.sin(a)]) * ln * k, 0.013, 0.0034 - 0.0006 * i, u(-0.012, 0.012), 0.7)
        # under the seat, sweeping out and down from the crotch
        for i, (dy, ln, h) in enumerate(((-0.035, 0.20, 0.0050), (-0.085, 0.15, 0.0036))):
            s0 = np.array([-back + 0.05 * k, cr + dy + u(-0.008, 0.008)])
            L.add(s0, s0 + [ln * k, -0.03 + 0.02 * i + u(-0.01, 0.01)], 0.0125, h, -0.014, 0.75)
        # long pulls down the back of the thigh
        L.add((-back + 0.08 * k, cr - 0.15 + u(-0.02, 0.02)), (-back + 0.24 * k, cr - 0.21 + u(-0.02, 0.02)), 0.015, 0.0032, 0.012, 0.8)
        L.add((back + 0.07 * k, KNEE + 0.13 + u(-0.02, 0.02)), (back - 0.06 * k, KNEE + 0.09 + u(-0.01, 0.01)), 0.014, 0.0030, -0.01, 0.9)
        legs.append(L)
    # pulls from the crotch up toward each hip, in front projection
    H = Folds(23); u = H.r.uniform
    for sg in (1, -1):
        pulls = ((0.02, 0.035, 22, 0.17, 0.0034), (0.05, 0.085, 34, 0.10, 0.0024)) if sg > 0 else ((0.015, 0.012, 12, 0.13, 0.0030), (0.03, 0.055, 30, 0.16, 0.0030))
        for x0, y0, a, ln, h in pulls:
            a = np.radians(a + u(-5, 5)); s0 = np.array([sg * x0 * k, cr + y0 * (F.waist - cr) / 0.18])
            H.add(s0, s0 + np.array([sg * np.cos(a), np.sin(a)]) * ln * k, 0.014, h, -0.014 * sg, 0.7)
    # a pair of pulls across the lower seat
    B = Folds(29); u = B.r.uniform
    for sg in (1, -1):
        B.add((sg * 0.01, cr + 0.02), (sg * 0.15 * k, cr + 0.0 + u(-0.01, 0.015)), 0.013, 0.0040, 0.01 * sg, 0.7)
        B.add((sg * 0.015, cr + 0.06), (sg * 0.10 * k, cr + 0.085 + u(-0.01, 0.01)), 0.011, 0.0028, 0.006 * sg, 0.7)

    def field(P):
        dx, dz, th = F.frame(P); y = P[:, 1]; out = np.zeros(len(P))
        for j, on in enumerate((P[:, 0] >= 0, P[:, 0] < 0)):
            on = on & (y < cr + 0.08)
            out[on] = legs[j](th[on] * R, y[on])
        out *= 1 - ss(cr - 0.03, cr + 0.05, y)
        front = ss(0.0, 0.06, dz); rear = ss(0.0, -0.06, dz)
        on = (front > 0) & (y > cr - 0.06); out[on] += H(P[on, 0], y[on]) * front[on]
        on = (rear > 0) & (y > cr - 0.06); out[on] += B(P[on, 0], y[on]) * rear[on]
        return 0.009 * np.tanh(1.25 * out / 0.009)
    return field


def seg(p, pts):
    """Distance from points p (n, 2) to a polyline."""
    d = np.full(len(p), 9.0)
    for a, b in zip(pts[:-1], pts[1:]):
        a, b = np.array(a, float), np.array(b, float); e = b - a
        t = np.clip(((p - a) @ e) / (e @ e), 0, 1); d = np.minimum(d, np.linalg.norm(p - a - t[:, None] * e, axis=1))
    return d


def surface(F, folds, P):
    """Height, shade, occlusion and roughness of the pants at points P, and how free the cloth is there."""
    k = F.k; dx, dz, th = F.frame(P); xs, y = P[:, 0], P[:, 1]; x = np.abs(xs)
    dt, dk, dh = F.pads(P)
    cf, top = y - F.hem, F.waist - y
    outer = ss(0.01, 0.05, dx); front = ss(0.0, 0.05, dz); rear = ss(0.0, -0.05, dz)
    sd = np.abs(F.across(P)); on_stripe = (1 - ss(F.hw + 0.012, F.hw + 0.03, sd)) * outer

    # pads under stretched cloth
    def relief(d, h, w):
        return h * ss(0.010, -w, d) + 0.7 * h * ss(0.0, -0.07, d) - 0.15 * h * g(d - 0.012, 0.012)
    H = relief(dt, 0.0042, 0.020) + relief(dk, 0.0046, 0.019) + relief(dh, 0.0016, 0.024)
    stiff = np.maximum.reduce([ss(0.012, -0.025, dt), ss(0.012, -0.025, dk), 0.6 * ss(0.01, -0.02, dh)])
    # cloth falls away from a pad's edge, most of all beneath it
    low = 0.55 + 0.75 * np.maximum(ss(KNEE + 0.2, KNEE + 0.11, y) * (dt < dk), ss(KNEE, KNEE - 0.07, y))
    rim = np.maximum.reduce([g(dt - 0.010, 0.014), g(dk - 0.010, 0.013), 0.35 * g(dh - 0.010, 0.014)]) * low

    f = folds(P) * (1 - 0.9 * stiff) * ss(CUFF - 0.006, CUFF + 0.012, cf) * ss(0.02, 0.07, top) * (1 - 0.4 * on_stripe)
    H = H + f

    # cuff band and waistband
    H += 0.0026 * ss(CUFF + 0.005, CUFF - 0.006, cf) + 0.0010 * g(cf - CUFF * 0.5, 0.012)
    H += 0.0014 * ss(0.026, 0.018, top)

    # seams: (distance, strength)
    R = 0.105 * k
    inseam = np.abs(((th + 1.75 + np.pi) % (2 * np.pi) - np.pi) * R) + (y > F.crotch) * 1.0
    fy = F.crotch + 0.085 * (F.waist - F.crotch) / 0.18
    fly = seg(np.c_[xs, y], [(0.030, F.waist + 0.03), (0.030, fy + 0.03), (0.024, fy + 0.012), (0.012, fy + 0.002), (0.0, fy)]) + (front < 0.5)
    centre = x + (y < F.crotch - 0.02) + ((front > 0.5) & (y > fy))
    yoke = np.abs(y - (F.waist - 0.075 + 0.22 * x / k)) + (rear < 0.5)
    seams = [(np.abs(dt - 0.014), 0.42 * np.minimum(low, 1.1)), (np.abs(dk - 0.014), 0.42 * np.minimum(low, 1.1)),
             (np.abs(cf - CUFF - 0.002), 0.9), (np.abs(top - 0.024), 0.7), (inseam, 0.35), (fly, 0.5), (centre, 0.65), (yoke, 0.6)]
    groove = np.maximum.reduce([s * g(d, 0.0026) for d, s in seams]) * (1 - on_stripe)
    soft = np.maximum.reduce([s * g(d, 0.008) for d, s in seams]) * (1 - on_stripe)
    H = H - 0.0014 * groove - 0.0007 * soft

    under = g(np.maximum(top, 0), 0.014)                      # shade cast by the belt
    fn = np.clip(f / 0.005, -1, 1)
    rim = rim * (1 - 0.6 * on_stripe)
    shade = 0.94 + 0.05 * stiff - 0.13 * rim - 0.26 * groove - 0.07 * soft
    shade += np.where(fn < 0, 0.28, 0.06) * fn - 0.22 * under - 0.04 * ss(CUFF + 0.004, CUFF - 0.004, cf)
    occ = 1 - 0.2 * rim - 0.22 * soft - 0.35 * np.maximum(-fn, 0) - 0.3 * under
    rough = 0.62 - 0.07 * stiff + 0.1 * ss(CUFF + 0.004, CUFF - 0.004, cf)
    free = (1 - stiff) * ss(CUFF, CUFF + 0.03, cf)
    return H, shade, occ, rough, free


# ------------------------------------------------------------------ baking
def raster(UV, I, W, H):
    """Texel centres inside the triangles: rows, columns, triangle and weights."""
    U = UV * [W, H] - 0.5; ys, xs, ts, ws = [], [], [], []
    for n, t in enumerate(I):
        (ax, ay), (bx, by), (cx, cy) = U[t]
        x0, x1 = max(int(np.floor(min(ax, bx, cx))), 0), min(int(np.ceil(max(ax, bx, cx))), W - 1)
        y0, y1 = max(int(np.floor(min(ay, by, cy))), 0), min(int(np.ceil(max(ay, by, cy))), H - 1)
        d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
        if x1 < x0 or y1 < y0 or abs(d) < 1e-9: continue
        X, Y = np.meshgrid(np.arange(x0, x1 + 1), np.arange(y0, y1 + 1))
        l0 = ((by - cy) * (X - cx) + (cx - bx) * (Y - cy)) / d; l1 = ((cy - ay) * (X - cx) + (ax - cx) * (Y - cy)) / d; l2 = 1 - l0 - l1
        e = -0.7 / max(np.sqrt(abs(d)), 1)
        on = (l0 >= e) & (l1 >= e) & (l2 >= e)
        L = np.stack([l0[on], l1[on], l2[on]], 1).clip(0, 1); L /= L.sum(1, keepdims=True) + 1e-9
        ys.append(Y[on]); xs.append(X[on]); ts.append(np.full(on.sum(), n)); ws.append(L)
    return np.concatenate(ys), np.concatenate(xs), np.concatenate(ts), np.concatenate(ws)


def tangents(P, UV, I):
    """Unit directions in which u and v grow over each triangle."""
    p, t = P[I], UV[I]; e1, e2 = p[:, 1] - p[:, 0], p[:, 2] - p[:, 0]; a, b = t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]
    det = a[:, 0] * b[:, 1] - b[:, 0] * a[:, 1]; r = (1 / np.where(np.abs(det) < 1e-12, 1e-12, det))[:, None]
    return unit((e1 * b[:, 1:] - e2 * a[:, 1:]) * r), unit((e2 * a[:, :1] - e1 * b[:, :1]) * r)


def gear(A, B, c):
    F = FITS.get(c.prefix)
    if F is None or c.tile is not None: return None
    mine = [i for i in c.idx if c.prims[i].get('pants')]
    if not mine: return None
    H, W = A.shape[:2]; p = pack.join([c.prims[i] for i in mine])
    Y, X, T, L = raster(p['UV'], p['I'], W, H)
    Q = (p['P'][p['I'][T]] * L[..., None]).sum(1)
    tu, tv = tangents(p['P'], p['UV'], p['I']); tu, tv = tu[T], tv[T]
    folds = fold_field(F); e = 0.0015
    h, shade, occ, rough, free = surface(F, folds, Q)
    su = (surface(F, folds, Q + tu * e)[0] - surface(F, folds, Q - tu * e)[0]) / (2 * e)
    sv = (surface(F, folds, Q + tv * e)[0] - surface(F, folds, Q - tv * e)[0]) / (2 * e)
    gain = 1.5 / 1.25                     # the material scales normals by 1.25
    n = np.c_[-su, sv] * gain; n /= np.sqrt(1 + (n ** 2).sum(1, keepdims=True))
    # a little of the cloth's own crinkle stays between the pads
    n = np.clip(n + (A[Y, X, :2] - 0.5) * 2 * 0.35 * free[:, None], -0.8, 0.8)

    A = A.copy(); B = B.copy()
    old_ao = B[Y, X, 0]
    m = np.zeros((H, W), bool); m[Y, X] = True
    a2 = np.zeros((H, W, 3), np.float32); b2 = np.zeros((H, W, 4), np.float32)
    a2[Y, X] = np.c_[0.5 + 0.5 * n, np.sqrt(np.clip(shade, 0, 1))]
    b2[Y, X] = np.c_[np.clip(occ, 0.4, 1) * (0.35 + 0.65 * old_ao), rough, 0 * h, 0 * h]
    # fill the gaps round the islands, leaving other materials' texels alone
    others = c.mask(lambda q, f: not q.get('pants'))
    others = cv2.dilate(others.astype(np.uint8), np.ones((3, 3), np.uint8)) > 0
    dist, (iy, ix) = distance_transform_edt(~m, return_indices=True)
    fill = m | ((dist < 24) & ~others)
    A[fill] = a2[iy[fill], ix[fill]]; B[fill] = b2[iy[fill], ix[fill]]
    return A, B


# ------------------------------------------------------------------ geometry
def tidy(p, F):
    """Eases the crumpling baked into the mesh and levels the hem."""
    P = p['P']; inv = pack.weld(P, 2e-4); n = inv.max() + 1
    Q = np.zeros((n, 3)); Q[inv] = P; A = pack.adjacency(inv, p['I'])
    T = inv[p['I']]; E = np.sort(np.r_[T[:, [0, 1]], T[:, [1, 2]], T[:, [2, 0]]], 1)
    E, cnt = np.unique(E, axis=0, return_counts=True); edge = np.zeros(n, bool); edge[E[cnt == 1].ravel()] = True
    S = Q.copy()
    for _ in range(10):
        S = S + 0.5 * (A @ S - S); S = S - 0.52 * (A @ S - S); S[edge] = Q[edge]
    cf = Q[:, 1] - F.hem
    w = 0.45 + 0.55 * ss(0.16, 0.08, cf)
    w *= ss(0.0, 0.05, F.waist - Q[:, 1])
    D = (S - Q) * w[:, None]; D *= np.minimum(1, 0.006 / (np.linalg.norm(D, axis=1) + 1e-9))[:, None]
    R = Q + D
    # level the lower edge
    low = cf < 0.012
    R[low, 1] += (F.hem + 0.004 - R[low, 1]) * 0.8 * ss(0.012, 0.004, cf[low])
    F.hem = float(R[:, 1].min())
    N0, N1 = pack.vnormals(P, p['I']), pack.vnormals(R[inv], p['I'])
    p['P'] = R[inv]; p['N'] = unit(p['N'] + N1 - N0)


def envelope(S, zc, n):
    """Outermost radius of points S round the waist, in n sectors."""
    a = np.arctan2(S[:, 0], S[:, 2] - zc); r = np.hypot(S[:, 0], S[:, 2] - zc)
    i = np.floor((a % (2 * np.pi)) / (2 * np.pi) * n).astype(int) % n
    R = np.full(n, np.nan)
    for j in range(n):
        if (i == j).any(): R[j] = r[i == j].max()
    ok = ~np.isnan(R); idx = np.arange(n)
    return np.interp(idx, idx[ok], R[ok], period=n)


def grid(rows, cols, wrap=False):
    I = []
    for j in range(rows - 1):
        for i in range(cols if wrap else cols - 1):
            a, b = j * cols + i, j * cols + (i + 1) % cols; c, d = a + cols, b + cols
            I += [[a, b, c], [b, d, c]]
    return np.array(I)


def outward(P, I, ref):
    fn = np.cross(P[I[:, 1]] - P[I[:, 0]], P[I[:, 2]] - P[I[:, 0]])
    return I if ((fn * (P[I].mean(1) - ref)).sum(1) > 0).mean() > 0.5 else I[:, ::-1].copy()


def make_belt(old, around, F):
    B = old['P']; zc = float((B[:, 2].min() + B[:, 2].max()) / 2); yc = F.belt
    n = 48
    S = samples(B, old['I'], 12)
    R = envelope(S, zc, n)
    near = around[(np.abs(around[:, 1] - yc) < BELT + 0.004) & (np.abs(around[:, 0]) < 0.4)]
    R = np.maximum(R - 0.002, envelope(near, zc, n) + 0.003)
    R = 0.5 * (R + R[::-1])
    # a belt bridges narrow hollows
    R0 = R.copy()
    for _ in range(8): R = np.maximum(gaussian_filter1d(R, 1.5, mode='wrap'), R0 - 0.001)
    ang = (np.arange(n) + 0.5) / n * 2 * np.pi
    # columns run from the back round the front to the back again
    th = np.linspace(-np.pi, np.pi, n + 1)
    r = np.interp(th % (2 * np.pi), ang, R, period=2 * np.pi)
    d = np.c_[np.sin(th), 0 * th, np.cos(th)]
    ring = np.c_[0, yc, zc] + d * r[:, None]
    arc = np.r_[0, np.cumsum(np.linalg.norm(np.diff(ring, axis=0), axis=1))]; arc -= arc[n // 2]
    F.arc = float(arc[-1])
    prof = [(-0.014, -BELT - 0.003), (-0.0025, -BELT - 0.003), (0.0, -BELT), (0.0015, BELT), (-0.001, BELT + 0.003), (-0.016, BELT + 0.003)]
    P = np.concatenate([ring + d * o + [0, h, 0] for o, h in prof])
    X = np.concatenate([np.c_[arc, np.full(n + 1, h), np.full(n + 1, o)] for o, h in prof])
    I = outward(P, grid(len(prof), n + 1), np.c_[0, yc, zc])
    # normals shared across the seam at the back
    N = pack.vnormals(P, I)
    def coarse(step, rows):
        idx = np.arange(0, n + 1, step); M = []
        for j0, j1 in zip(rows, rows[1:]):
            for u, v in zip(idx, idx[1:]):
                a, b, c, e = j0 * (n + 1) + u, j0 * (n + 1) + v, j1 * (n + 1) + u, j1 * (n + 1) + v
                M += [[a, b, c], [b, e, c]]
        return outward(P, np.array(M), np.c_[0, yc, zc])
    # one set of weights per column, eased round the waist, keeps the edges straight in any pose
    def ease(V):
        W = gaussian_filter1d(V[:n], 2.5, axis=0, mode='wrap'); return np.tile(np.r_[W, W[:1]], (len(prof), 1))
    D = ease(pack.weights_from([old], ring, 12))
    M = {m: (ease(a), np.zeros_like(P)) for m, (a, _) in pack.morphs_from([old], ring, 12).items()}
    q = pack.prim('belt', P, I, D, N=N, mid=coarse(2, [1, 2, 3, 4]), far=coarse(4, [2, 3]), morphs=M, pants_aux=X, pants_kind='belt')
    return q, (lambda x: zc + np.interp(x, ring[n // 3:2 * n // 3 + 1, 0], ring[n // 3:2 * n // 3 + 1, 2]))


def rrect(hw, hh, r, m=4):
    """Outline of a rounded rectangle, anticlockwise."""
    out = []
    for cx, cy, a0 in ((1, 1, 0), (-1, 1, 1), (-1, -1, 2), (1, -1, 3)):
        for a in np.linspace(a0, a0 + 1, m) * np.pi / 2:
            out.append((cx * (hw - r) + r * np.cos(a), cy * (hh - r) + r * np.sin(a)))
    return np.array(out)


def make_buckle(belt, front, F):
    k = F.k ** 0.5; hw, hh = 0.026 * k, BELT + 0.004; bar = 0.0065
    parts = []

    def loft(loops, wrap=True, cap=False):
        P = np.concatenate(loops); I = grid(len(loops), len(loops[0]), wrap)
        if cap:
            o = (len(loops) - 1) * len(loops[0]); m = len(loops[0])
            I = np.r_[I, [[o, o + i, o + i + 1] for i in range(1, m - 1)]]
        parts.append((P, I))

    L = lambda a, b, r, z: np.c_[rrect(a, b, r), np.full(16, z)]
    # the frame: outer wall, bevel, face, bevel, inner wall
    loft([L(hw, hh, 0.008, -0.004), L(hw, hh, 0.008, 0.003), L(hw - 0.0018, hh - 0.0018, 0.0065, 0.005),
          L(hw - bar + 0.0018, hh - bar + 0.0018, 0.004, 0.005), L(hw - bar, hh - bar, 0.003, 0.003), L(hw - bar, hh - bar, 0.003, -0.002)])
    # the prong, from the left bar across the opening
    def box(x0, x1, y0, y1, z0, z1, b=0.0012):
        cx, cy, a, c = (x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) / 2, (y1 - y0) / 2
        M = lambda s, z: np.c_[rrect(a - s, c - s, max(0.0025 - s, 0.0008), 2) + [cx, cy], np.full(8, z)]
        loft([M(0, z0), M(0, z1 - b), M(b, z1)], cap=True)
    box(-hw + bar - 0.003, hw - bar + 0.003, -0.0028, 0.0028, 0.0, 0.0065)
    box(-hw + bar + 0.004, -hw + bar + 0.0095, -hh + bar - 0.002, hh - bar + 0.002, 0.0, 0.0045)

    P, I, o = [], [], 0
    for i, (V, T) in enumerate(parts):
        if i == 0:
            # anticlockwise outline swept outward-in faces the viewer when wound this way
            fn = np.cross(V[T[:, 1]] - V[T[:, 0]], V[T[:, 2]] - V[T[:, 0]])
            face = (V[T][:, :, 2] > 0.0049).all(1)
            if fn[face, 2].mean() < 0: T = T[:, ::-1].copy()
        else: T = outward(V, T, np.r_[V[:, :2].mean(0), -0.01])
        P.append(V); I.append(T + o); o += len(V)
    P, I = np.concatenate(P), np.concatenate(I)
    X = P.copy()
    W = np.c_[P[:, 0], P[:, 1] + F.belt, front(P[:, 0]) + P[:, 2]]
    at = np.array([[0, F.belt, float(front(0.0))]])
    D = pack.weights_from([belt], at, 8); M = pack.morphs_from([belt], at, 8)
    return pack.prim('metal', W, I, np.repeat(D, len(W), 0), N=pack.vnormals(W, I), mid=I, far=I[:0],
                     morphs={m: (np.repeat(a, len(W), 0), np.zeros_like(W)) for m, (a, _) in M.items()}, pants_aux=X, pants_kind='buckle')


# ------------------------------------------------------------------ hooks
def source(src, prefix, kw, pk):
    FITS.pop(prefix, None)
    if prefix not in BODIES or 'gear_fix' not in (kw.get('opts') or {}): return
    get = lambda m: [p for p in src.prims if p['mat'] == m and p['part'] == 'body' and len(p['I'])]
    pants, trim, belt, metal = get('pants'), get('pants_trim'), get('belt'), get('metal')
    if len(pants) != 1 or len(belt) != 1 or len(metal) > 1 or any(p.get('nouv') for p in pants + trim): return
    if any(p.get('mid') is None or p.get('far') is None for p in pants + trim): return
    q = pack.join(pants + trim)
    F = FITS[prefix] = Fit(prefix, q['P'], q['I'], np.concatenate([p['P'] for p in trim]) if trim else None, belt[0]['P'])
    tidy(q, F)
    cloth = [p for p in src.prims if p['part'] == 'body' and p['mat'] in ('jersey', 'trim', 'trim2')]
    around = np.concatenate([samples(p['P'], p['I'], 8) for p in [q, *cloth]])
    b, front = make_belt(belt[0], around, F)
    buckle = make_buckle(b, front, F)
    new = {id(belt[0]): b}
    if metal: new[id(metal[0])] = buckle
    else: src.mats.setdefault('metal', dict(name='metal', pbrMetallicRoughness={}, extras=dict(slot='metal')))
    o = 0
    for p in pants + trim:
        e = o + len(p['P']); new[id(p)] = {**p, 'P': q['P'][o:e].copy(), 'N': q['N'][o:e].copy(), 'pants': True}; o = e
    src.prims = [new.get(id(p), p) for p in src.prims] + ([] if metal else [buckle])


def mat(m, c):
    F = FITS.get(c.prefix)
    if F is None: return None
    i = BODIES.index(c.prefix)
    if c.p.get('pants'): return {**m, 'slot': 'pants', 'trims': ['pants_trim', 'pants_trim2'], 'pants': ['cloth', i]}
    kind = c.p.get('pants_kind')
    if kind == 'belt': return {**m, 'cloth': 0.0, 'rough': 0.45, 'metal': 0.0, 'trims': ['pants'], 'pants': ['belt', i]}
    if kind == 'buckle': return {**m, 'cloth': 0.0, 'rough': 0.3, 'metal': 0.85, 'pants': ['buckle', i]}
    if m['kind'] == pack.K_SOCK and c.part == 'body': return {**m, 'trims': ['pants_trim', 'pants'], 'pants': ['sock', i]}
    return None


def prim(q, c):
    F = FITS.get(c.prefix)
    if F is None or 'pants' not in c.mat: return None
    aux = q['aux'].copy(); P = q['P']
    if c.p.get('pants'):
        dx, dz, _ = F.frame(P); aux[:, 0] = F.across(P); aux[:, 1] = dx; aux[:, 2] = dz
    elif 'pants_aux' in c.p:
        if len(c.p['pants_aux']) != len(P): return None
        aux[:, :3] = c.p['pants_aux']
    else:
        dx, dz, _ = F.frame(P); aux[:, 1] = F.hem - P[:, 1]; aux[:, 2] = dz
    return {**q, 'aux': aux}


def extra(pk, meta, A):
    if FITS:
        meta['pants'] = [dict(hem=round(F.hem, 4), waist=round(F.waist, 4), hw=round(F.hw, 4), arc=round(F.arc, 4)) if F else None
                         for F in map(FITS.get, BODIES)]
