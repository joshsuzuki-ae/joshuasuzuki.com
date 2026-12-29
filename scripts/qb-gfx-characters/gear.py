"""Hard gear modeled from parametric surfaces: helmet shell, facemask,
chinstrap and cleats. Authored in the skeleton's rest space (metres)."""
import numpy as np
from scipy.interpolate import PchipInterpolator
from scipy.ndimage import gaussian_filter1d
from mlib import norm, smoothstep as ss, lerp
from mesh import Mesh, grid, tube, spline, blob, outward, merge

# ---------------------------------------------------------------- helmet
# Proportions follow a modern shell: a long low crown, flattened sides and
# jaw flaps that reach forward along the cheek.
HC = np.array([0.0, 1.775, 0.058])
TOP, HALF, FRONT, BACK = 0.143, 0.115, 0.138, 0.142
STRIPE = (0.015, 0.026)  # half widths of the crown stripes
EAR = np.array([-0.040, -0.012])  # (y, z) of the ear hole


def _c(xs, ys):
    f = PchipInterpolator(xs, ys, extrapolate=False)
    return lambda v: f(np.clip(v, xs[0], xs[-1]))


def smin(a, b, k):
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0, 1)
    return lerp(b, a, h) - k * h * (1 - h)


def field(p):
    """Approximate signed distance to the uncut shell, negative inside."""
    x, y, z = p[..., 0], p[..., 1], p[..., 2]
    up = np.maximum(y, 0)
    dn = np.maximum(-y, 0)
    # lower walls: nearly straight, tucking in a little and narrowing at the jaw
    tuck = 0.9 * dn ** 2
    jaw = 0.030 * ss(0.0, 0.13, dn) * ss(-0.03, 0.12, z)
    hx = HALF - tuck - jaw + 0.004 * np.exp(-((y + 0.03) / 0.05) ** 2)
    hz = np.where(z > 0, FRONT + 0.004 * np.exp(-((y - 0.06) / 0.04) ** 2), BACK - 1.3 * dn ** 2 + 0.010 * ss(0.07, 0.11, dn))
    e = 2.45
    r = (np.abs(x / hx) ** e + np.abs(z / hz) ** e + (up / TOP) ** 2.3) ** (1 / 2.4)
    return (r - 1) * 0.13


def shell_at(d):
    """Outer shell point along unit directions d from HC."""
    sh = d.shape
    d = d.reshape(-1, 3)
    lo, hi = np.full(len(d), 0.02), np.full(len(d), 0.4)
    for _ in range(18):
        mid = (lo + hi) / 2
        inside = field(d * mid[:, None]) < 0
        lo, hi = np.where(inside, mid, lo), np.where(inside, hi, mid)
    p = d * lo[:, None]
    return (p + HC).reshape(sh)


def shell_n(p):
    e = 1e-3
    return norm(np.stack([field(p + o) - field(p - o) for o in np.eye(3) * e], -1))


def side(sg, y, z, off=0.0):
    """Shell point on one flank at height y and depth z."""
    lo, hi = 0.0, 0.2
    for _ in range(24):
        m = (lo + hi) / 2
        if field(np.array([m, y, z])) < 0:
            lo = m
        else:
            hi = m
    p = np.array([sg * lo, y, z])
    n = shell_n(p)
    return p + n * off + HC, n


def front(x, y, off=0.0, sg=1):
    lo, hi = 0.0, 0.25
    for _ in range(24):
        m = (lo + hi) / 2
        if field(np.array([x, y, sg * m])) < 0:
            lo = m
        else:
            hi = m
    p = np.array([x, y, sg * lo])
    n = shell_n(p)
    return p + n * off + HC, n


# Trim line of the shell seen from the side.
LOW = _c([-0.17, -0.11, -0.06, -0.02, 0.04, 0.09, 0.13], [-0.100, -0.104, -0.094, -0.108, -0.128, -0.134, -0.128])
# front edge of the flap: recedes at the eye, juts forward at the jaw
ZL = _c([-0.16, -0.135, -0.118, -0.095, -0.070, -0.045, -0.010, 0.030, 0.05],
        [0.060, 0.078, 0.100, 0.108, 0.104, 0.086, 0.070, 0.074, 0.09])


def brow(x):
    return 0.040 - 0.006 * ss(0.02, 0.10, np.abs(x))


def opening(p):
    """Positive on the shell."""
    q = p - HC
    x, y, z = q[..., 0], q[..., 1], q[..., 2]
    low = y - LOW(z)
    port = smin(z - ZL(y), brow(x) - y, 0.022)
    return smin(low, -port, 0.02)


def frame_of(n, up=(0, 1.0, 0)):
    u = norm(np.cross(up, n))
    return np.stack([u, np.cross(n, u), n], 1)


def plate(p, n, w, h, t, up=(0, 1.0, 0), boxy=0.45, nu=10):
    return blob(p, [w, h, t], nu, 5, R=frame_of(n, up), boxy=boxy)


def loop_of(D):
    nxt = dict(map(tuple, D.tolist()))
    loops = []
    while nxt:
        s = next(iter(nxt))
        a, L = s, []
        while a in nxt:
            L.append(a)
            a = nxt.pop(a)
        loops.append(L)
    return max(loops, key=len)


def patch(f0, f1, g0, g1, at, lift, n=8, m=4):
    """A raised strip hugging the shell; at(u, v, off) maps to points."""
    U, V = np.meshgrid(np.linspace(f0, f1, n), np.linspace(g0, g1, m), indexing="ij")
    edge = np.minimum.reduce([U - f0, f1 - U, V - g0, g1 - V])
    P = np.array([at(u, v, lift * (0.15 + 0.85 * ss(0, 0.004, e)))[0] for u, v, e in zip(U.ravel(), V.ravel(), edge.ravel())])
    return outward(grid(P.reshape(n, m, 3)), HC)


def trim_holes(q):
    """Signed distance to ear holes and vents, negative inside them."""
    x, y, z = np.abs(q[..., 0]), q[..., 1], q[..., 2]

    def slot(cy, cz, a, b, ang):
        dy, dz = y - cy, z - cz
        c, s = np.cos(ang), np.sin(ang)
        u, v = dz * c + dy * s, dy * c - dz * s
        k = (np.abs(u / a) ** 2.6 + np.abs(v / b) ** 2.6) ** (1 / 2.6)
        return (k - 1) * min(a, b)
    d = np.where(x > 0.07, slot(EAR[0], EAR[1], 0.011, 0.017, 0.5), 1.0)
    # forehead and rear vents
    for cx, cy, cz, L, w in ((0.058, 0.118, 0.06, 0.016, 0.0055), (0.075, 0.085, 0.085, 0.013, 0.005),
                             (0.055, 0.07, -0.12, 0.014, 0.005), (0.052, -0.06, -0.125, 0.016, 0.004)):
        c = np.array([cx, cy, cz])
        n = shell_n(c)
        R = frame_of(n, (1.0, 0, 0) if cz > 0 else (0, 1.0, 0))
        l = (np.stack([x, y, z], -1) - c) @ R
        k = np.maximum(np.abs(l[..., 0]) - L, 0)
        dd = np.hypot(k, l[..., 1]) - w + np.maximum(np.abs(l[..., 2]) - 0.03, 0)
        d = np.minimum(d, dd)
    return d


def channel(q):
    """Distance to the moulded seams of the crown panels."""
    x, y, z = np.abs(q[..., 0]), q[..., 1], q[..., 2]
    # horseshoe over the forehead
    shoe = np.where(z > 0.0, np.abs(np.hypot(x / 0.088, z / 0.085) - 1) * 0.085, np.abs(x - 0.088))
    shoe = np.where(z > -0.02, shoe, np.abs(x - (0.088 - (-z - 0.02) * 0.45)))
    shoe = shoe + np.maximum(0.03 - y, 0) * 4 + np.maximum(-z - 0.08, 0) * 4
    # heel cup seam
    heel = np.abs(y - (-0.075 + 0.55 * (z + 0.14))) + np.maximum(z + 0.05, 0) * 4
    return shoe, heel


def cut_shell(naz, nel, refine=()):
    az = np.linspace(-np.pi, np.pi, naz, endpoint=False)
    el = np.radians(np.linspace(-80, 89.6, nel))
    A, E = np.meshgrid(az, el, indexing="ij")
    d = np.stack([np.sin(A) * np.cos(E), np.sin(E), np.cos(A) * np.cos(E)], -1)
    m = outward(grid(shell_at(d), close_u=True), HC)
    for lim in refine:
        f = opening(m.V)
        F = f[m.F]
        m = m.subdivide((F.max(1) > -lim) & (F.min(1) < lim))
    m = m.split(opening(m.V), keep=1)
    # put subdivided points back on the true surface
    p = m.V - HC
    for _ in range(3):
        p = p - shell_n(p) * field(p)[:, None]
    m.V = p + HC
    return m


def helmet(style):
    m = cut_shell(56, 34, (0.018, 0.009))
    p = m.V - HC
    m.A["N"] = shell_n(p)
    N = m.A["N"]
    parts = {}

    # rolled rubber edge
    D = m.border_edges()
    D = D[m.V[D[:, 0], 1] < HC[1] + 0.1]
    L = loop_of(D)
    loop = gaussian_filter1d(m.V[L], 2.0, axis=0, mode="wrap")
    nl = gaussian_filter1d(N[L], 2.0, axis=0, mode="wrap")
    k = np.linspace(0, len(L), 90).astype(int) % len(L)
    hard = [tube(loop[k] - nl[k] * 0.004, 0.0062, 6)]

    rim = m.hem(0.008, 0.010, sel=lambda c: c[:, 1] < HC[1] + 0.1)
    rim.A["N"][len(m.V):] = rim.N()[len(m.V):]
    sw, sw2 = STRIPE
    s1 = rim
    for c in (-sw2, -sw, sw, sw2):
        s1, _, _ = s1.split(s1.V[:, 0] - c)
    s1.A["N"] = norm(s1.A["N"])
    cx = np.abs(s1.V[s1.F].mean(1)[:, 0])
    parts["helmet_stripe"] = s1.subset(cx < sw)
    parts["helmet_stripe2"] = s1.subset((cx >= sw) & (cx < sw2))
    parts["helmet"] = s1.subset(cx >= sw2)

    # liner, jaw pads, brow pad
    inner = cut_shell(24, 14)
    inner.V = inner.V - shell_n(inner.V - HC) * 0.016
    inner.flip()
    hard.append(inner)
    for sg in (1, -1):
        hard.append(blob(HC + [sg * 0.070, -0.070, 0.055], [0.010, 0.040, 0.036], 10, 8, R=_yaw(-sg * 0.35), boxy=0.6))
    xs = np.linspace(-0.085, 0.085, 13)
    bp = np.array([front(x, 0.046, -0.02)[0] for x in xs])
    hard.append(tube(bp, 0.013, 6))
    # rear bumper with two rivets
    hard.append(patch(-0.045, 0.045, -0.094, -0.074, lambda u, v, o: front(u, v, o, -1), 0.007, 9, 4))

    white = [patch(-0.036, 0.036, 0.045, 0.070, lambda u, v, o: front(u, v, o), 0.006, 11, 5)]
    mask, clips, screws = facemask(style)
    parts["facemask"] = mask
    hard += clips
    strap_, snaps = chinstrap()
    parts["tape"] = merge(white + [strap_])
    parts["hardware"] = merge(hard)
    parts["metal"] = merge(screws + snaps)
    return parts


def _yaw(a):
    c, s = np.cos(a), np.sin(a)
    return np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]])


def _tilt(a):
    c, s = np.cos(a), np.sin(a)
    return np.array([[1, 0, 0], [0, c, -s], [0, s, c]])


REACH = _c([-0.17, -0.148, -0.115, -0.06, -0.02, 0.02, 0.06], [0.125, 0.150, 0.162, 0.166, 0.164, 0.156, 0.142])
WIDE = _c([-0.17, -0.13, -0.07, 0.0, 0.06], [0.070, 0.084, 0.102, 0.110, 0.110])
SIDEZ = _c([-0.17, -0.13, -0.07, 0.0, 0.06], [0.085, 0.090, 0.080, 0.062, 0.070])


def cage(u, y, out=0.0):
    """Point on the facemask. u in [-1, 1] across the front, y relative to HC.
    Modern masks have a broad, nearly flat face and tight corners."""
    u, y, out = np.broadcast_arrays(np.asarray(u, float), np.asarray(y, float), np.asarray(out, float))
    t = np.clip(u, -1, 1) * np.pi / 2
    w, r, z0 = WIDE(y) + out, REACH(y) + out, SIDEZ(y)
    e = 0.75
    sx = np.sign(t) * np.abs(np.sin(t)) ** e
    cz = np.maximum(np.cos(t), 0) ** e
    return np.stack([sx * w, y, z0 + cz * (r - z0)], -1) + HC


def facemask(style, coarse=False):
    r = (0.0050 if style == "line" else 0.0046) * (1.35 if coarse else 1)
    sides = 3 if coarse else 6
    seg = (lambda n: max(4, n // 3)) if coarse else (lambda n: max(6, round(n * 0.8)))
    bars, clips, screws = [], [], []

    def bar(pts, k=1.0):
        bars.append(tube(pts, r * k, sides))

    def arc(y, umax=1.0, rise=0.0, n=25, ends=None, out=0.0, k=1.0):
        """A bar across the face; `ends` = (y, z) mounts it on the shell."""
        u = np.linspace(-umax, umax, seg(n))
        P = cage(u, y + rise * np.abs(u) ** 2.5, out)
        if ends is not None and not coarse:
            a = side(-1, *ends, 0.008)[0]
            b = side(1, *ends, 0.008)[0]
            mid = lambda p, q: lerp(p, q, 0.5) + [0.004 * np.sign(p[0]), 0, 0.004]
            P = spline(np.concatenate([[a, mid(a, P[0])], P[2:-2:3], [mid(b, P[-1]), b]]), seg(31))
        bar(P, k)

    def post(pts, n=10, k=0.92, both=True):
        p = spline([[*q, 0.0][:3] for q in pts], seg(n))
        for sg in ((1, -1) if both else (1,)):
            bar(cage(p[:, 0] * sg, p[:, 1], p[:, 2]), k)

    def mount(y, z, w=0.012):
        for sg in (1, -1):
            p, n = side(sg, y, z, 0.007)
            clips.append(plate(p, n, w, 0.011, 0.008))
            screws.append(plate(p + n * 0.008, n, 0.004, 0.004, 0.0015, boxy=1, nu=8))

    # brow bar, sweeping back to the upper mounts
    arc(0.036, 0.95, -0.006, ends=(0.012, 0.050), out=-0.012)
    if style == "open":
        arc(0.024, 0.42, 0.004, 13, out=-0.006)
        post([(0.42, 0.025, -0.006), (0.47, 0.034, -0.01)], 4)
    for sg in (1, -1):
        p, n = front(sg * 0.052, 0.050, 0.006)
        b = cage(sg * 0.2, 0.036, -0.012)
        clips.append(tube(np.array([b, p, p - n * 0.004 + [0, 0.008, 0]]), 0.0075, 6))
        screws.append(plate(p + n * 0.007 + [0, 0.006, 0], n, 0.004, 0.004, 0.002, boxy=1, nu=8))
    mount(0.012, 0.050)

    # the paired bars under the eyes, and the outer posts
    post([(0.78, 0.032, -0.01), (0.80, -0.005), (0.84, -0.045)], 10)
    top = -0.048
    arc(top, 0.97, 0.018, ends=(-0.030, 0.062))
    arc(top - 0.017, 0.97, 0.020, ends=(-0.040, 0.085), k=0.95)
    # bottom rail, rising back to the lower mounts
    arc(-0.148, 0.97, 0.034, ends=(-0.108, 0.085))
    mount(-0.108, 0.085, 0.014)
    if style == "open":
        post([(0.16, top - 0.017), (0.15, -0.11, 0.002), (0.12, -0.1475)], 10)
        post([(0.55, top - 0.01), (0.55, -0.10), (0.52, -0.142)], 10)
    elif style == "skill":
        post([(0.10, top, 0.004), (0.11, -0.10, 0.005), (0.13, -0.147, 0.004)], 10)
        arc(-0.108, 0.55, 0.008, 15, k=0.9)
        post([(0.55, top - 0.010), (0.56, -0.10), (0.55, -0.141)], 10)
    else:
        post([(0.0, top, 0.004), (0.0, -0.10, 0.005), (0.0, -0.148, 0.004)], 10, both=False)
        post([(0.30, top, 0.004), (0.30, -0.10, 0.005), (0.28, -0.146, 0.004)], 10)
        post([(0.62, top - 0.008), (0.62, -0.10), (0.60, -0.139)], 10)
        post([(0.55, 0.034, -0.012), (0.56, -0.01), (0.58, top + 0.004)], 10)
        arc(-0.106, 0.9, 0.02, 21, k=0.9)
    post([(0.97, top + 0.016), (0.97, -0.08), (0.97, -0.116)], 8)
    # small tabs joining the paired bars
    if not coarse:
        for sg in (1, -1):
            c = cage(sg * 0.40, top - 0.005, 0.003)
            n = norm((c - HC) * [1, 0, 1])
            bars.append(plate(c, n, 0.010, 0.012, 0.004, boxy=0.5, nu=8))
    return merge(bars), clips, screws


def chinstrap():
    cup = np.array([0, 1.668, 0.160])
    parts, snaps = [blob(cup, [0.030, 0.020, 0.014], 12, 8, R=_tilt(0.6), boxy=0.8)], []
    for sg in (1, -1):
        for (y, z), dy in (((-0.005, 0.040), 0.008), ((-0.100, 0.030), -0.006)):
            b, n = side(sg, y, z, 0.003)
            gy = lerp(cup[1] - HC[1], y, 0.7)
            gz = float(ZL(gy)) - 0.004
            gate, gn = side(sg, gy, gz - 0.008, 0.0)
            a = cup + [sg * 0.026, dy, -0.008]
            inside = gate - gn * 0.008 + [0, 0, 0.012]
            pts = spline([a, lerp(a, inside, 0.5) + [sg * 0.006, 0, 0], inside, gate - gn * 0.004], 9)
            parts.append(strap(pts, 0.014, cup * [0, 1, 0] + [0, 0, 0.06]))
            mid, _ = side(sg, lerp(gy, y, 0.5), lerp(gz, z, 0.5), 0.003)
            edge, _ = side(sg, gy, gz - 0.006, 0.004)
            parts.append(strap(spline([edge + [0, 0, 0.004], edge, mid, b], 7), 0.015, HC))
            snaps.append(plate(b + n * 0.003, n, 0.006, 0.006, 0.0025, boxy=0.8, nu=8))
    return merge(parts), snaps


def strap(pts, w, center, t=0.003):
    T = norm(np.gradient(pts, axis=0))
    n = norm((pts - center) * [1, 0.3, 1])
    s = norm(np.cross(T, n))
    n = np.cross(s, T)
    ring = np.stack([pts + s * w / 2, pts + s * w / 2 * 0.8 + n * t, pts - s * w / 2 * 0.8 + n * t, pts - s * w / 2], 0)
    return outward(grid(ring, close_u=True), np.tile(pts, (4, 1)))


# ---------------------------------------------------------------- cleats
def capped(P, center, bulge=0.0):
    """A lofted tube with both ends closed."""
    m = grid(P, close_u=True)
    nu, nv = P.shape[:2]
    ring = np.arange(nu) * nv
    nxt = np.roll(ring, -1)
    n = len(m.V)
    # grid quads run a -> b -> b+1, so the first cap takes b -> a
    caps = np.concatenate([np.stack([nxt, ring, np.full(nu, n)], 1), np.stack([ring + nv - 1, nxt + nv - 1, np.full(nu, n + 1)], 1)])
    ends = np.array([P[:, 0].mean(0), P[:, -1].mean(0)])
    ends[:, 2] += [-bulge, bulge]
    return outward(Mesh(np.concatenate([m.V, ends]), np.concatenate([m.F, caps])), center)


def cleat(cx, z0, z1, width=1.0):
    """A left cleat lofted along z from heel z0 to toe z1, light enough to use as built."""
    L = z1 - z0
    t = np.array([.005, .02, .05, .10, .18, .28, .38, .48, .58, .68, .78, .86, .92, .96, .985, .998])
    # half width, centre offset and upper height along the length
    hw = np.interp(t, [0, .1, .2, .4, .62, .72, .85, 1], [.036, .038, .040, .042, .052, .053, .050, .044]) * width
    # rounded heel and toe
    rnd = lambda d, r: np.sqrt(1 - (1 - np.clip(d / r, 0, 1)) ** 2)
    hw = hw * np.maximum(0.3, rnd(t, 0.11) * rnd(1 - t, 0.17))
    off = np.interp(t, [0, .3, .6, 1], [0, 0, .004, -.004])
    collar = 0.10
    ht = np.interp(t, [0, .04, .12, .25, .40, .55, .72, .88, .97, 1], [.05, collar * .93, collar, collar, .095, .075, .058, .048, .04, .034])
    sole = np.interp(t, [0, .1, .6, .9, 1], [.012, .02, .014, .012, .012])
    lift = 0.016 * ss(0.72, 1.0, t) + 0.004 * ss(0.08, 0, t)
    ang = np.array([-0.4, 0, .2, .4, .6, .8, 1, 1.4]) * np.pi
    c, s = np.cos(ang)[:, None], np.sin(ang)[:, None]
    ex = np.sign(c) * np.abs(c) ** 0.75
    ey = np.sign(s) * np.abs(s) ** 0.9
    taper = 1 - 0.22 * np.maximum(s, 0)
    z = z0 + t * L
    zi = (z0 + z1) / 2 + (z - (z0 + z1) / 2) * 0.985
    top = lift + sole + 0.004
    base_y = top - 0.002
    h = (ht + lift - base_y) * (0.6 + 0.4 * rnd(t, 0.04) * rnd(1 - t, 0.08))
    # an open-bottomed upper whose skirt is tucked inside the sole
    X = cx + off + np.where(s < -1e-6, np.sign(c) * 0.9, ex) * hw * taper
    Y = base_y + np.where(s < -1e-6, -1.0, ey) * np.where(s < -1e-6, 0.007, h)
    Z = np.broadcast_to(z, X.shape)
    P = np.stack([X, Y, np.broadcast_to(zi, X.shape)], -1)
    up = capped(P, np.array([cx, 0.03, (z0 + z1) / 2]), 0.002)
    # sole slab
    sw = np.array([0.94, 1.0, 1.0, 0.96, -0.96, -1.0, -1.0, -0.94])[:, None]
    sy = np.array([0, 0.2, 0.8, 1, 1, 0.8, 0.2, 0])[:, None]
    S = np.stack([cx + off + sw * hw * 1.04, lift + sy * (top - lift), Z], -1)
    so = capped(S, np.array([cx, 0.01, (z0 + z1) / 2]), 0.003)
    return up, so
