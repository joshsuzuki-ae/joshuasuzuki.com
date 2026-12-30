"""Packer hooks of the skin piece. See ../README.md.

Gives the plain forearm tile shared by the old bodies the variation of a
real arm: a sun-darkened outer side and a paler inner side, a flushed and
creased elbow, soft muscle relief, a few faint veins and uneven sheen.
Everything is drawn along and around the arm, so UV seams do not show."""
import numpy as np, cv2
import pack, fingers

NT, NA = 512, 512  # cells along and around the arm in the drawing
T0, T1 = 0.2, 2.0


def _coords(P):
    """t along the arm and the angle around it: 0 in the crook of the elbow,
    pi at its point, +pi/2 on the outer side the back of the hand follows."""
    Q = np.array(P, float); Q[:, 0] = np.abs(Q[:, 0])
    t = pack.arm_t(Q)[0]
    a, b, c = (np.asarray(pack.rig[k], float) for k in ('upperarm_l', 'lowerarm_l', 'hand_l'))
    up, lo = pack.unit(b - a), pack.unit(c - b)
    w = pack.ss(0.85, 1.15, t)[:, None]
    ax = pack.unit((1 - w) * up + w * lo)
    ctr = (1 - w) * (a + np.minimum(t, 1.2)[:, None] * (b - a)) + w * (b + (np.maximum(t, 0.8) - 1)[:, None] * (c - b))
    ref = pack.unit(lo - (lo @ up) * up)
    ref = pack.unit(ref - (ref * ax).sum(1, keepdims=True) * ax)
    side = np.cross(ax, ref)
    palm = np.asarray(fingers.data()['FR'], float)[2]
    if (side @ palm).mean() > 0: side = -side
    r = Q - ctr; r = r - (r * ax).sum(1, keepdims=True) * ax
    return t, np.arctan2((r * side).sum(1), (r * ref).sum(1))


def _noise(rs, along, around):
    """Smooth noise over the drawing, closed around the arm. Sizes in cells."""
    x = rs.randn(NA, NT).astype(np.float32)
    pad = int(min(NA, 4 * around + 1))
    x = np.concatenate([x[-pad:], x, x[:pad]], 0)
    x = cv2.GaussianBlur(x, (0, 0), sigmaX=along, sigmaY=around)[pad:-pad]
    return (x - x.mean()) / (x.std() + 1e-6)


def _wrap(a): return (a + np.pi) % (2 * np.pi) - np.pi
def _g(x, w): return np.exp(-(x / w) ** 2)


def _drawing():
    """Color gain, height (yards) and roughness shift over (angle, t)."""
    rs = np.random.RandomState(23)
    t = T0 + (np.arange(NT) + 0.5) / NT * (T1 - T0)
    a = (np.arange(NA) + 0.5) / NA * 2 * np.pi - np.pi
    t, a = np.meshgrid(t, a)
    ss = pack.ss
    blob = lambda tc, ac, tw, aw: _g(t - tc, tw) * _g(_wrap(a - ac), aw)
    fore = ss(0.95, 1.15, t)

    # Sun reaches the back of the arm; the inner side stays paler and pinker.
    outer = np.cos(a - 2.2)
    gain = np.ones((NA, NT, 3))
    gain *= 1 + outer[..., None] * np.array([-0.05, -0.09, -0.11])

    # Uneven blood and pigment.
    n1, n2, n3, n4 = _noise(rs, 26, 30), _noise(rs, 9, 10), _noise(rs, 3, 3.2), _noise(rs, 16, 18)
    gain *= (1 + 0.04 * n1 + 0.025 * n2 + 0.015 * n3)[..., None]
    flush = np.clip(n4, -1.5, 2.5)
    gain *= 1 + flush[..., None] * np.array([0.01, -0.05, -0.04])

    # A scattering of freckles and small marks, mostly on the outer side.
    spots = np.zeros((NA, NT), np.float32)
    for _ in range(420):
        i, j = rs.randint(NA), rs.randint(NT)
        if rs.rand() > 0.25 + 0.75 * max(0, outer[i, j]): continue
        spots[i, j] = rs.uniform(0.4, 1.0)
    sp = np.concatenate([spots[-16:], spots, spots[:16]], 0)
    sp = cv2.GaussianBlur(sp, (0, 0), 1.3)[16:-16] * 10
    gain *= 1 - np.clip(sp, 0, 1)[..., None] * np.array([0.10, 0.17, 0.20])

    # Elbow: the point is flushed and a little darker, the crook pinker.
    point = blob(1.02, np.pi, 0.13, 0.75)
    crook = blob(1.0, 0.0, 0.10, 0.8)
    gain *= 1 + point[..., None] * np.array([-0.02, -0.13, -0.14])
    gain *= 1 + crook[..., None] * np.array([0.0, -0.06, -0.04])

    # Muscle relief: the brachioradialis toward the thumb, the flexor mass
    # inside and the extensors outside, with grooves between them.
    H = np.zeros((NA, NT))
    def muscle(t0, t1, a0, a1, w, h):
        u = np.clip((t - t0) / (t1 - t0), 0, 1)
        env = np.sin(np.pi * u ** 0.75) ** 1.5
        return h * env * _g(_wrap(a - (a0 + (a1 - a0) * u)), w * (0.6 + 0.4 * env))
    H += muscle(0.85, 1.75, 0.75, 0.25, 0.42, 0.0026)
    H += muscle(1.0, 1.7, -0.9, -1.4, 0.5, 0.0022)
    H += muscle(1.0, 1.65, 1.9, 1.6, 0.38, 0.0018)
    H += muscle(1.05, 1.6, 2.8, 2.5, 0.3, 0.0012)
    H -= muscle(1.05, 1.8, -0.05, -0.55, 0.26, 0.0013)
    H -= muscle(1.05, 1.8, -2.3, -2.8, 0.24, 0.0011)
    H -= muscle(1.05, 1.7, 1.35, 1.0, 0.22, 0.0008)
    # Tendons gathering toward the wrist.
    for ac in (-0.45, 0.05, 0.5):
        H += muscle(1.5, 1.95, -1.4 + ac * 1.3, -1.5 + ac, 0.11, 0.0007)
    # Upper arm: the groove between biceps and triceps.
    H -= muscle(0.45, 1.0, 1.9, 1.7, 0.25, 0.0016)
    H -= muscle(0.45, 1.0, -1.5, -1.3, 0.25, 0.0014)
    H += blob(1.03, np.pi, 0.07, 0.4) * 0.0018
    H -= blob(1.0, 0.0, 0.05, 0.6) * 0.0015
    # Shade held in the grooves.
    low = np.clip(-H / 0.0014, 0, 1)
    high = np.clip(H / 0.0024, 0, 1)
    gain *= 1 - low[..., None] * np.array([0.07, 0.11, 0.12]) + high[..., None] * 0.03
    H = H * 1.3

    # Creases in the crook and fine wrinkles over the point.
    wob = _noise(rs, 12, 20)
    crease = (_g(t - 1.0 - 0.012 * wob, 0.012) + 0.6 * _g(t - 1.05 - 0.015 * wob, 0.012)) * _g(_wrap(a), 0.75)
    wrinkle = np.sin(t * 150 + 2.5 * wob + 3 * np.sin(a * 2)) * blob(1.0, np.pi, 0.09, 0.6)
    H -= crease * 0.0007; H += wrinkle * 0.00025
    gain *= 1 - np.clip(crease, 0, 1)[..., None] * np.array([0.08, 0.13, 0.13])

    # A few veins wandering down the forearm.
    def vein(t0, t1, a0, a1, k, w=0.07):
        u = np.clip((t - t0) / (t1 - t0), 0, 1)
        ph = rs.uniform(0, 6, 2)
        path = a0 + (a1 - a0) * u + 0.07 * np.sin(u * 5 + ph[0]) + 0.03 * np.sin(u * 11 + ph[1])
        env = ss(0, 0.25, u) * ss(1, 0.7, u)
        return k * env * _g(_wrap(a - path), w)
    V = np.maximum.reduce([
        vein(0.95, 1.85, 0.6, 0.9, 1.0, 0.09), vein(1.25, 1.85, 0.7, 1.7, 0.8, 0.08),
        vein(1.05, 1.85, -0.8, -1.6, 0.8, 0.09), vein(1.15, 1.8, -0.3, -0.7, 0.7, 0.08),
        vein(1.3, 1.88, 2.4, 2.1, 0.7, 0.08), vein(1.4, 1.88, -2.6, -2.3, 0.6, 0.08)])
    H += V * 0.0007
    gain *= 1 - V[..., None] * np.array([0.08, 0.055, 0.03])

    # Sheen: drier at the elbow, a little glossier over the muscle bellies.
    R = 0.04 * _noise(rs, 14, 16) + 0.07 * point - 0.06 * high * fore + 0.04 * low
    return gain, H, R


def _sample(img, t, a):
    """Bilinear lookup into a drawing, closed around the arm."""
    x = ((t - T0) / (T1 - T0) * NT - 0.5).astype(np.float32)
    y = ((a + np.pi) / (2 * np.pi) * NA - 0.5 + 8).astype(np.float32)
    src = np.concatenate([img[-8:], img, img[:8]], 0).astype(np.float32)
    return cv2.remap(src, np.clip(x, 0, NT - 1), y, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)


def _forearm(c):
    """The arm primitive whose UVs the plain forearm tile was drawn for, or None."""
    if c.kind != 'skin' or c.face is not None or c.prefix.startswith(('head-', 'ends-', 'helmet-')): return None
    prims = [c.prims[i] for i in c.idx]
    # Only a tile that holds nothing but fitted arms.
    if not prims or any('rest' not in p or len(p['rest']) != len(p['P']) for p in prims): return None
    for p in prims:
        if len(p['I']) and p['P'][:, 0].mean() > 0: return p
    return None


def forearm_maps(A, B, p):
    h, w = A.shape[:2]
    t, a = _coords(p['rest'])
    M, m = pack.bake([p], [np.c_[t, np.cos(a), np.sin(a)]], w, h)
    if not m.any(): return A, B
    T, ang = M[..., 0], np.arctan2(M[..., 2], M[..., 1])
    gain, H, R = _drawing()
    G, Hm, Rm = _sample(gain, T, ang), _sample(H, T, ang), _sample(R, T, ang)

    # Plain skin again where the hand takes over.
    end = float(t.max())
    keep = (1 - pack.ss(end - 0.2, end - 0.02, T)).astype(np.float32)
    # Hold the average of the visible arm at the shared mean.
    seen = m & (T > 0.65) & (keep > 0.5)
    if seen.any(): G = G / G[seen].mean(0)

    C = pack.lin(A.astype(np.float64)) * (1 + (G - 1) * keep[..., None])
    Hm = cv2.GaussianBlur((Hm * keep).astype(np.float32), (0, 0), 1.5 * w / 512)

    # Slope per yard from the baked coordinates' scale in the tile.
    P = np.asarray(p['rest']); I = p['I']
    e3 = np.linalg.norm(P[I[:, 0]] - P[I[:, 1]], axis=1).sum()
    e2 = np.linalg.norm((p['UV'][I[:, 0]] - p['UV'][I[:, 1]]) * [w, h], axis=1).sum()
    per = e3 / max(e2, 1e-6)
    gy, gx = np.gradient(Hm)
    nx, ny = np.clip(-gx / per, -0.6, 0.6), np.clip(gy / per, -0.6, 0.6)

    out = B.astype(np.float32).copy()
    out[..., 0] = np.clip(B[..., 0] + nx * 0.5, 0, 1)
    out[..., 1] = np.clip(B[..., 1] + ny * 0.5, 0, 1)
    out[..., 2] = np.clip(B[..., 2] + Rm * keep, 0.3, 0.9)
    A2 = pack.srgb(C).astype(np.float32)
    return pack.dilate(A2, m), pack.dilate(out, m)


def skin(A, B, c):
    p = _forearm(c)
    if p is None: return None
    return forearm_maps(A, B, p)
