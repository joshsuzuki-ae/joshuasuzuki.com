"""Reshapes a fitted body to the measurements of each build.

Every build sits on exactly the same skeleton."""
import numpy as np
from scipy.interpolate import PchipInterpolator
from scipy.ndimage import gaussian_filter1d
import rig
from mlib import norm, smoothstep as ss, lerp

SH, EL, WR = rig.j("upperarm_l"), rig.j("lowerarm_l"), rig.j("hand_l")
HIP, KNEE, ANK = rig.j("thigh_l"), rig.j("calf_l"), rig.j("foot_l")
UA = norm(EL - SH)
FA = norm(WR - EL)
# out of the upper arm, away from the ribs
UOUT = -norm(np.cross(UA, [0, 0, 1.0]))
# Torso and leg profiles are given at these heights.
TY = [0.96, 1.04, 1.12, 1.20, 1.28, 1.36]
LY = [0.16, 0.26, 0.36, 0.45, 0.56, 0.68, 0.80, 0.90]
AY = [0.25, 0.5, 0.75, 1.0, 1.25, 1.55, 1.85]


def wsum(W, *prefixes):
    return W[:, [i for i, b in enumerate(rig.BONES) if b.startswith(prefixes)]].sum(1)


def curve(xs, ys):
    f = PchipInterpolator(xs, ys, extrapolate=False)
    return lambda v: f(np.clip(v, xs[0], xs[-1]))


def mirror(P):
    Q = np.array(P, float)
    Q[:, 0] = np.abs(Q[:, 0])
    return Q


def flipx(P, D):
    D = D.copy()
    D[:, 0] *= np.where(P[:, 0] < 0, -1, 1)
    return D


def arm_frame(P):
    """Along-arm coordinate (0 shoulder, 1 elbow, 2 wrist) and the nearest
    point on the bones, both in left-side space."""
    Q = mirror(P)
    def pr(a, b):
        d = b - a
        t = (Q - a) @ d / (d @ d)
        return t
    t1, t2 = pr(SH, EL), pr(EL, WR)
    k = ss(0.85, 1.15, t1)
    c = lerp(SH + t1[:, None] * (EL - SH), EL + t2[:, None] * (WR - EL), k[:, None])
    return lerp(t1, 1 + t2, k), c


def arm_coords(P):
    """(along, around) in metres on the upper arm; around is 0 on the outside."""
    Q = mirror(P) - SH
    side = np.cross(UA, UOUT)
    return Q @ UA, np.arctan2(Q @ side, Q @ UOUT)


def leg_c(y):
    return np.stack([np.interp(y, [ANK[1], KNEE[1], HIP[1]], [ANK[i], KNEE[i], HIP[i]]) for i in range(3)], 1)


def shin_c(y):
    """Middle of the lower leg, which lies behind the bones."""
    c = leg_c(y)
    c[:, 0] += 0.008
    c[:, 2] -= np.interp(y, [0.1, 0.3, 0.44, 0.58], [-0.005, 0.02, 0.034, 0.03])
    return c


def section(P, ys, win=0.018):
    """Bounds of a point cloud in slabs along y, smoothed."""
    out = np.zeros((len(ys), 4))
    for i, y in enumerate(ys):
        s = P[np.abs(P[:, 1] - y) < win]
        if len(s) < 4:
            j = np.argsort(np.abs(P[:, 1] - y))[:12]
            s = P[j]
        out[i] = [s[:, 0].min(), s[:, 0].max(), s[:, 2].min(), s[:, 2].max()]
    return gaussian_filter1d(out, 1.5, axis=0, mode="nearest")


def densify(V, F):
    T = V[F]
    return np.concatenate([V[np.unique(F)], T.mean(1), (T[:, 0] + T[:, 1]) / 2, (T[:, 1] + T[:, 2]) / 2])


def reshape(V, W, Fc, prof):
    """V: all base vertices. prof: `form` entry of a build."""
    arm = wsum(W, "upperarm", "lowerarm", "hand", "fingers")
    hand = wsum(W, "hand", "fingers")
    Q = mirror(V)
    y = V[:, 1]

    # ---- legs: fit each slab of the cloth helper to the wanted extents
    legF = Fc[(V[Fc][..., 0] > 0).all(1) & (arm[Fc] < 0.2).all(1)]
    S = densify(V, legF)
    ys = np.arange(0.12, 1.46, 0.02)
    box = section(S, ys)
    at = lambda k: np.interp(y, ys, box[:, k])
    xin, xout, zb, zf = (at(k) for k in range(4))
    cx, cz = (xin + xout) / 2, (zb + zf) / 2
    hw, hd = (xout - xin) / 2, (zf - zb) / 2
    L = prof["leg"]  # per LY: half width, half depth
    tw, td = curve(LY, L[0])(y), curve(LY, L[1])(y)
    kl = ss(0.10, 0.17, y) * (1 - ss(0.86, 1.02, y))
    nx = cx + (Q[:, 0] - cx) * (tw / hw)
    nz = cz + (Q[:, 2] - cz) * (td / hd)
    # pull the knee mass back over the shin and build the hamstring and calf
    nz -= np.interp(y, [0.15, 0.3, 0.45, 0.6, 0.8, 0.95], [0.006, 0.018, 0.0, 0.012, 0.02, 0.015])
    # thick thighs grow outward because the hips are fixed here
    nx += np.maximum(0.008 - (cx - tw), 0)
    Dl = np.stack([nx - Q[:, 0], 0 * y, nz - Q[:, 2]], 1) * kl[:, None]

    # ---- torso
    T = prof["torso"]  # per TY: half width, front z, back z
    kn = ss(0.86, 1.02, y) * (1 - ss(1.36, 1.50, y))
    mx = curve(TY, T[0])(y)
    mf, mb = curve(TY, T[1])(y), curve(TY, T[2])(y)
    zc = 0.02
    gz = np.where(Q[:, 2] > zc, (mf - zc) / (zf - zc), (mb - zc) / (zb - zc))
    gx = mx / xout
    # squarer cross-section on heavy builds
    ang = np.arctan2(Q[:, 0] / xout, (Q[:, 2] - zc) / np.where(Q[:, 2] > zc, zf - zc, zc - zb))
    sq = 1 + prof.get("square", 0) * np.sin(2 * ang) ** 2
    Dt = np.stack([Q[:, 0] * (gx * sq - 1), 0 * y, (Q[:, 2] - zc) * (gz * sq - 1)], 1) * kn[:, None]
    Dt[:, [0, 2]] = np.clip(Dt[:, [0, 2]], -0.08, 0.08)

    # ---- arms
    t, c = arm_frame(V)
    ga = curve(AY, prof["arm"])(t)
    ka = ss(0.0, 0.35, t) * (1 - ss(1.8, 2.05, t)) * (1 - hand)
    Da = (Q - c) * ((ga - 1) * ka)[:, None]

    D = (Dl + Dt) * (1 - arm[:, None]) + Da * arm[:, None]
    return V + flipx(V, D)


def soften_inner(P, W, gap=0.006):
    """Stops the two trouser legs crossing the midline."""
    l, r = wsum(W, "thigh_l", "calf_l"), wsum(W, "thigh_r", "calf_r")
    sg = np.where(np.abs(l - r) > 0.2, np.sign(l - r), np.sign(P[:, 0]))
    x = P[:, 0] * sg
    k = (1 - ss(0.78, 0.90, P[:, 1]))
    nx = gap + np.logaddexp(0, (x - gap) / 0.008) * 0.008
    out = P.copy()
    out[:, 0] = sg * lerp(x, nx, k)
    return out


def broaden(V, cfg):
    """Widens the bulk of a heavy body round the unchanged skeleton. The
    shift depends on position alone, so layers stay together, and it fades
    out before the wrists, ankles and head."""
    up, low = cfg.get("bulk", (0.0, 0.0))
    if not up and not low:
        return V
    y = V[:, 1]
    k = ss(1.0, 1.4, y)
    d, reach = lerp(low, up, k), lerp(HIP[0], SH[0], k)
    t, _ = arm_frame(V)
    fade = ss(0.25, 0.8, y) * (1 - ss(0.6, 1.8, t)) * (1 - ss(1.60, 1.70, y) * (1 - ss(0.10, 0.18, np.abs(V[:, 0]))))
    out = V.copy()
    out[:, 0] += d * fade * np.clip(V[:, 0] / reach, -1, 1)
    return out
