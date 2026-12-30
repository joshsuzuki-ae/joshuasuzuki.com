"""Forearms for the old bodies, cut from the reference mannequin so that
they meet new hands exactly on the wrist loop."""
import numpy as np, cv2
from scipy.spatial import cKDTree
from pack import *

def axis(P):
    """Center and direction of the left arm's bones beside each point."""
    a, b, c = rig['upperarm_l'], rig['lowerarm_l'], rig['hand_l']
    t = arm_t(P)[0]
    w = ss(0.85, 1.15, t)[:, None]
    c0 = a + np.minimum(t, 1.2)[:, None] * (b - a); c1 = b + (np.maximum(t, 0.8) - 1)[:, None] * (c - b)
    ax = unit((1 - w) * unit(b - a) + w * unit(c - b))
    ctr = (1 - w) * c0 + w * c1
    r = P - ctr; r = r - (r * ax).sum(1, keepdims=True) * ax
    return t, ctr, r

def samples(p):
    S = p['P'][p['I']]
    return np.concatenate([p['P'], S.mean(1), (S[:, 0] + S[:, 1]) / 2, (S[:, 1] + S[:, 2]) / 2, (S[:, 0] + S[:, 2]) / 2])

def profile(P, G, w=0.08):
    t, ctr, r = axis(P); C, R = [], []
    for g in G:
        k = np.exp(-((t - g) / w) ** 2) + 1e-12; k /= k.sum()
        m = (r * k[:, None]).sum(0); C.append(m); R.append((np.linalg.norm(r - m, axis=1) * k).sum())
    return np.array(C), np.array(R)

def wrist_weights(P, D, side):
    """Spreads the bend of the wrist over more of the arm."""
    t = arm_t(P)[0]; h = ss(1.55, 2.2, t)
    lo, ha = rig.id['lowerarm_' + side], rig.id['hand_' + side]
    tot = D[:, lo] + D[:, ha]; on = (t > 1.5) & (t < 2.25) & (tot > 0.98)
    D = D.copy(); D[on, lo] = tot[on] * (1 - h[on]); D[on, ha] = tot[on] * h[on]
    return D

def widen(P, fit, k, g=1.0):
    """Grows a hand by g about its wrist and widens the wrist itself by k."""
    sg = np.sign(P[:, 0].mean()); m = np.array([sg, 1, 1.])
    F = prig.fit(fit); c = F['P'][prig.interfaces()['wrist_l']].astype(float).mean(0) * m
    ax = unit(rig['hand_l'] - rig['lowerarm_l']) * m
    q = P - c; t = q @ ax; r = q - t[:, None] * ax
    kk = g + (k - g) * (1 - ss(0.0, 0.12, t))
    return P + r * (kk - 1)[:, None] + (np.maximum(t, 0) * (g - 1))[:, None] * ax

def grow(p, fit, k, g):
    """widen() on a hand and its shapes."""
    if abs(k - 1) < 1e-3 and abs(g - 1) < 1e-3: return p
    P = widen(p['P'], fit, k, g)
    return {**p, 'P': P, 'morphs': {n: (widen(p['P'] + a, fit, k, g) - P, b) for n, (a, b) in p['morphs'].items()}}

def fit_arm(old, fit, k=1.0, most=1.8):
    """A left arm with the girth of `old`, its wrist widened by k. Returns it and the old girth over the mannequin's."""
    F = prig.fit(fit); I = prig.interfaces()
    P0 = F['P'].astype(float); W0 = F['W'].astype(float)
    Q = F['quads']; T0 = np.r_[Q[:, [0, 1, 2]], Q[:, [0, 2, 3]]]; N0 = vnormals(P0, T0)
    aw = wsum(W0, ['upperarm_l', 'lowerarm_l', 'hand_l', 'pad_l'])
    t0 = arm_t(P0)[0]
    sel = (I['region'] == 0) & (aw[Q].mean(1) > 0.5) & (t0[Q].mean(1) > 0.3)
    Q, QU = Q[sel], F['quv'][sel]
    key = np.unique(np.c_[Q.ravel(), QU.ravel()], axis=0)
    look = {(a, b): i for i, (a, b) in enumerate(key)}
    M = np.array([look[(a, b)] for a, b in zip(Q.ravel(), QU.ravel())]).reshape(-1, 4)
    T = np.r_[M[:, [0, 1, 2]], M[:, [0, 2, 3]]]
    vi = key[:, 0]; P = P0[vi].copy(); D = W0[vi].copy()
    uv = F['uv'][key[:, 1]].astype(float) * [1, -1] + [0, 1]
    lo, hi = uv.min(0) - 0.005, uv.max(0) + 0.005; uv = (uv - lo) / (hi - lo)

    # Girth of the old arm, easing into the new wrist.
    G = np.arange(0.6, 1.85, 0.05)
    Co, Ro = profile(samples(old), G); Cf, Rf = profile(P0[np.unique(vi)], G)
    ratio = np.clip(Ro / Rf, 0.85, 1.8); raw = ratio.copy()
    ker = np.array([.1, .2, .4, .2, .1])
    sm = lambda x: np.convolve(np.pad(x, 2, mode='edge'), ker, 'valid')
    ratio = sm(sm(ratio)); shift = np.stack([sm(sm((Co - Cf)[:, i])) for i in range(3)], 1)
    # The forearm keeps an even girth and tapers as the mannequin does.
    even = min(float(ratio[(G > 1.0) & (G < 1.7)].mean()), most)
    w = ss(0.85, 1.15, G); ratio = ratio * (1 - w) + even * w
    t, ctr, r = axis(P)
    ip = lambda x: np.interp(t, G, x)
    cf = np.stack([ip(Cf[:, i]) for i in range(3)], 1); sh = np.stack([ip(shift[:, i]) for i in range(3)], 1)
    e = 1 - ss(1.15, 1.85, t)
    # the mannequin's own axis through the loop, as widen() uses
    c = P0[I['wrist_l']].mean(0); ax = unit(rig['hand_l'] - rig['lowerarm_l'])
    q = P - c; rl = q - (q @ ax)[:, None] * ax
    base = P + rl * (k - 1)
    shaped = ctr + cf + sh + (r - cf) * ip(ratio)[:, None]
    P2 = base * (1 - e[:, None]) + shaped * e[:, None]
    loop = np.isin(vi, I['wrist_l']); P2[loop] = base[loop]
    N = unit(N0[vi] + vnormals(P2, T) - vnormals(P, T))

    # Upper arm follows the old weights, so it stays inside the sleeve.
    dist, nn = cKDTree(old['P']).query(P2, k=8); w = 1 / (dist + 0.01) ** 2; w /= w.sum(1, keepdims=True)
    Do = (old['D'][nn] * w[..., None]).sum(1); u = (1 - ss(1.0, 1.4, t))[:, None]
    D = wrist_weights(P, Do * u + D * (1 - u), 'l')
    return dict(mat='skin', part='body', P=P2, N=N, UV=uv, D=D, I=T, mid=None, far=None, attrs={}, morphs={}, extras={}, rest=P), raw

def arm_maps(arm, n=512):
    """Plain skin with a little mottling and warmth at the elbow."""
    rs_ = np.random.RandomState(7)
    def noise(s):
        x = cv2.GaussianBlur(rs_.randn(n, n).astype(np.float32), (0, 0), s); return x / x.std()
    P = arm['rest']; t = arm_t(P)[0]
    val = np.stack([np.exp(-((t - 1.0) / 0.12) ** 2), ss(1.6, 1.85, t), 1 - ss(0.6, 0.8, t)], 1)
    img_ = np.zeros((n, n, 3), np.float32); m = np.zeros((n, n), bool)
    pts = (arm['UV'] * n * 4).astype(np.int32)
    for tri in arm['I']:
        cv2.fillConvexPoly(img_, pts[tri], tuple(float(v) for v in val[tri].mean(0)), shift=2)
        cv2.fillConvexPoly(m.view(np.uint8), pts[tri], 1, shift=2)
    img_ = cv2.GaussianBlur(dilate(img_, m), (0, 0), 6)
    elbow, end, top = img_[..., 0:1], img_[..., 1:2], img_[..., 2:3]
    a, b, c = noise(24)[..., None], noise(6)[..., None], noise(1.2)[..., None]
    C = SKIN_MEAN * (1 + 0.025 * a + 0.012 * b + 0.015 * c)
    C = C * (1 + np.array([0.02, -0.08, -0.08]) * elbow) * (1 + np.array([0.0, -0.025, -0.02]) * np.clip(a, 0, 2))
    C = C * (1 - 0.25 * top)
    C = C * (1 - end) + SKIN_MEAN * end
    h = (noise(1.0) * 0.5 + noise(3) * 0.5) * (1 - end[..., 0])
    gy, gx = np.gradient(h)
    N = np.dstack([0.5 - gx * 0.06, 0.5 + gy * 0.06, np.ones_like(h)])
    ro = 0.52 + (0.04 + 0.015 * noise(10) + 0.04 * elbow[..., 0]) * (1 - end[..., 0])
    O = np.dstack([np.ones_like(h), ro, np.zeros_like(h)])
    return srgb(C).astype(np.float32), N.astype(np.float32), O.astype(np.float32)

def tuck_socks(P, fit):
    """Draws the foot of old socks inside the mannequin's ankle, where new cleats close over it."""
    F = prig.fit(fit)['P'].astype(float); F = F[(F[:, 0] > 0.05) & (F[:, 1] > 0.05) & (F[:, 1] < 0.2)]
    G = np.arange(0.08, 0.19, 0.01); C, R = [], []
    for g in G:
        q = F[np.abs(F[:, 1] - g) < 0.012][:, [0, 2]]; c = (q.min(0) + q.max(0)) / 2
        C.append(c); R.append(np.linalg.norm(q - c, axis=1).mean())
    C = np.array(C); out = P.copy()
    on = P[:, 1] < 0.24
    y = P[on, 1]; sg = np.sign(P[on, 0]); q = np.c_[np.abs(P[on, 0]), P[on, 2]]
    c = np.c_[np.interp(y, G, C[:, 0]), np.interp(y, G, C[:, 1])]; lim = np.interp(y, G, R) * 0.92
    d = q - c; r = np.linalg.norm(d, axis=1) + 1e-6
    k = np.minimum(1, lim / r); k = 1 + (k - 1) * (1 - ss(0.16, 0.24, y))
    q = c + d * k[:, None]
    out[on, 0] = q[:, 0] * sg; out[on, 2] = q[:, 1]
    return out
