"""Where the uniform folds, creases and is sewn. The same fields displace the
mesh and shade the baked maps, so broad and fine detail line up."""
import numpy as np
from mlib import smoothstep as ss, lerp, vnoise
from shape import SH, KNEE, mirror, arm_coords, leg_c

TAU = 2 * np.pi
SOFT = 0.009  # folds that cross saturate instead of piling up


class Strokes:
    """Separate folds drawn on an unrolled surface. Each is a slightly bowed
    line with a rounded ridge and a tighter valley beside it."""

    def __init__(self, seed, wrap=None):
        self.rng = np.random.default_rng(seed)
        self.rows = []
        self.wrap = wrap

    def add(self, a, b, w, h, bow=0.0):
        self.rows.append((*a, *b, w * 1.25, h, bow))

    def fan(self, n, c, ext, ang, spread, length, w, h, bow=0.012):
        """n folds with centres scattered over c +- ext and heading ang (rad)."""
        r = self.rng
        for _ in range(n):
            m = np.array(c) + (r.random(2) * 2 - 1) * ext
            a = ang + (r.random() * 2 - 1) * spread
            half = r.uniform(*length) / 2 * np.array([np.cos(a), np.sin(a)])
            self.add(m - half, m + half, w * r.uniform(0.7, 1.5), h * r.uniform(0.4, 1.2), bow * r.uniform(-1, 1))

    def __call__(self, u, v, minw=0.0):
        """minw limits the strokes to those a mesh of that spacing can hold."""
        out = np.zeros(len(u))
        order = np.argsort(v)
        vs = v[order]
        for j, (x0, y0, x1, y1, w, h, bow) in enumerate(self.rows):
            skew = 0.7 + 0.6 * ((j * 0.618) % 1)
            if w < minw * 0.5:
                continue
            ww = max(w, minw)
            h = h * min(1, (w / ww) ** 0.5)
            pad = 4.5 * ww + abs(bow)
            lo, hi = np.searchsorted(vs, [min(y0, y1) - pad, max(y0, y1) + pad])
            i = order[lo:hi]
            dx = u[i] - x0
            if self.wrap:
                dx = (dx + self.wrap / 2) % self.wrap - self.wrap / 2
            dy = v[i] - y0
            ex, ey = x1 - x0, y1 - y0
            L = np.hypot(ex, ey)
            t = (dx * ex + dy * ey) / (L * L)
            s = (dx * -ey + dy * ex) / L
            k = (t > 0) & (t < 1) & (np.abs(s) < pad)
            if not k.any():
                continue
            t, s, i = t[k], s[k], i[k]
            env = np.sin(np.pi * t ** skew)
            s = (s - bow * env) / (ww * (0.55 + 0.45 * env))
            # a soft shoulder on one side and a tighter crease on the other
            g = np.where(s < 0, np.exp(-(s / 1.7) ** 2), np.exp(-(s / 0.8) ** 2))
            out[i] += h * env ** 1.3 * (g - 0.5 * np.exp(-((s - 1.1) / 0.55) ** 2))
        return SOFT * np.tanh(out / SOFT)


def warp(P, k=0.008, f=11):
    return vnoise(P * f, 71) * k


# ------------------------------------------------------------------ jersey
RU = 0.19  # nominal radius used to unroll the torso
CU = TAU * RU


def torso_uv(P):
    """Metres round the torso: 0 centre front, + to the left, back at +-CU/2."""
    a = np.arctan2(P[:, 0], (P[:, 2] - 0.02) * 1.35)
    return a * RU, P[:, 1]


def yoke_line(P, pad):
    """Signed height above the lower edge of the shoulder pads' plates."""
    x, y, z = np.abs(P[:, 0]), P[:, 1], P[:, 2]
    front = ss(-0.04, 0.06, z - SH[2])
    # chest shield dips in the middle, the back plate ends in a point
    f = SH[1] - 0.150 * pad - 0.022 * np.exp(-(x / 0.07) ** 2) + 0.05 * ss(0.09, 0.19, x)
    b = SH[1] - 0.185 * pad - 0.035 * np.exp(-(x / 0.08) ** 2) + 0.05 * ss(0.08, 0.19, x)
    return y - lerp(b, f, front)


def jersey_folds(waist, heavy, sleeve, seed):
    F = Strokes(seed, CU)
    r = F.rng
    g = 1.25 if heavy else 1.0
    side, back = CU / 4, CU / 2
    low = waist + 0.075
    # bunching above the belt, all the way round but broken up
    for c in (0, side, back, -side):
        F.fan(5, (c, low), (0.15, 0.04), 0.0, 0.22, (0.10, 0.24), 0.011, 0.0055 * g)
        F.fan(7, (c, low), (0.16, 0.06), 0.0, 0.35, (0.05, 0.13), 0.006, 0.0030 * g, 0.006)
    # puckers where the jersey is tucked in
    for i in range(46):
        u = (i + r.random()) / 46 * CU - CU / 2
        L = r.uniform(0.03, 0.075)
        F.add((u, waist + 0.02), (u + r.uniform(-0.02, 0.02), waist + 0.02 + L), 0.006, r.uniform(0.002, 0.004))
    for sg in (1, -1):
        pit = np.array([sg * side, SH[1] - 0.13])
        # tension from each armpit across the chest and the back
        for toward, n in ((-sg, 5), (sg, 5)):
            for i in range(n):
                a = np.radians(r.uniform(12, 52))
                d = np.array([toward * np.cos(a), -np.sin(a)])
                s0 = pit + [toward * r.uniform(0.0, 0.07), r.uniform(-0.07, 0.04)]
                L = r.uniform(0.12, 0.27)
                F.add(s0, s0 + d * L, 0.010 * r.uniform(0.8, 1.3), 0.0058 * g * r.uniform(0.7, 1.2), r.uniform(-0.015, 0.015))
            F.fan(6, pit + [toward * 0.09, -0.07], (0.06, 0.06), -0.6 * toward, 0.3, (0.05, 0.12), 0.0055, 0.0028, 0.006)
        # ripples on the flanks
        F.fan(7, (sg * side, waist + 0.17), (0.06, 0.07), 0.1 * sg, 0.4, (0.08, 0.17), 0.009, 0.0050 * g)
        # small tugs under the plate edge
        for c in (0.12, back - 0.12):
            F.fan(4, (sg * c, SH[1] - 0.23), (0.06, 0.03), -1.2 * sg * (1 if c < 0.3 else -1), 0.4, (0.05, 0.10), 0.007, 0.003)
    # horizontal pull across a broad belly and the small of the back
    F.fan(9 if heavy else 4, (0, waist + 0.15), (0.12, 0.06), 0.0, 0.18, (0.12, 0.26), 0.012, 0.0045 * g, 0.012)
    F.fan(8 if heavy else 5, (back, waist + 0.14), (0.13, 0.06), 0.0, 0.2, (0.12, 0.26), 0.012, 0.005 * g, 0.012)

    # sleeves, unrolled round each upper arm
    RA = 0.07
    CA = TAU * RA
    end = sleeve * 0.276
    S = []
    for k in range(2):
        A = Strokes(seed + 10 + k, CA)
        A.fan(9, (CA / 2, 0.06), (0.11, 0.06), 0.0, 0.5, (0.05, 0.12), 0.008, 0.0045, 0.006)
        for i in range(14):
            v = (i + A.rng.random()) / 14 * CA - CA / 2
            A.add((v, end + 0.005), (v + A.rng.uniform(-0.03, 0.03), end - A.rng.uniform(0.04, 0.09)), 0.006, 0.0026, 0.004)
        A.fan(6, (CA / 2 * 0.6, end - 0.04), (0.12, 0.03), 1.0, 0.5, (0.05, 0.1), 0.007, 0.003, 0.005)
        S.append(A)

    def field(P, arm, minw=0.0):
        u, v = torso_uv(P)
        wv = warp(P)
        out = np.zeros(len(P))
        tm = arm < 0.95
        out[tm] = F(u[tm], v[tm] + wv[tm] * 0.6, minw) * (1 - arm[tm])
        along, ang = arm_coords(P)
        for k, sg in enumerate((1, -1)):
            am = (arm > 0.05) & (P[:, 0] * sg > 0)
            out[am] += S[k](ang[am] * RA, along[am] + wv[am] * 0.4, minw) * arm[am]
        return SOFT * np.tanh(out / SOFT)
    return field


def jersey_seams(P, arm, sleeve):
    """(seam, side panel, cuff stitching) weights in [0, 1]."""
    u, v = torso_uv(P)
    au = np.abs(u)
    side = CU / 4
    line = lambda d, w=0.0022: np.exp(-(d / w) ** 2)
    torso = 1 - ss(0.3, 0.6, arm)
    # stretch panel down each flank, widening toward the armpit
    half = 0.062 + 0.03 * ss(1.15, 1.40, v)
    dp = np.abs(au - side) - half
    upper = 1 - ss(SH[1] - 0.16, SH[1] - 0.12, v)
    seam = line(dp) * upper * torso
    panel = (1 - ss(-0.002, 0.002, dp)) * torso
    # yoke seam curving over the chest and the shoulder blades
    front = au < side
    yk = np.where(front, SH[1] - 0.075 + 0.035 * ss(0.0, 0.2, au), SH[1] - 0.085 - 0.02 * ss(CU / 2, CU / 2 - 0.2, au))
    seam = np.maximum(seam, line(v - yk) * torso * ss(0.0, 0.03, dp + 0.06 * (1 - upper)))
    along, ang = arm_coords(P)
    onarm = 1 - torso
    # armhole and the double stitch at the cuff
    seam = np.maximum(seam, line(along - 0.012 - 0.03 * (1 - np.cos(ang)) * 0.5) * ss(0.2, 0.6, arm) * 0.8)
    end = sleeve * 0.276
    hem = np.maximum(line(along - (end - 0.012), 0.0016), line(along - (end - 0.018), 0.0016)) * onarm
    return seam, panel, hem


# ------------------------------------------------------------------ pants
RL = 0.10
CL = TAU * RL


def leg_uv(P):
    Q = mirror(P) - leg_c(P[:, 1])
    drop = np.interp(P[:, 1], [0.45, 0.58, 0.8], [-0.035, -0.02, 0.0])
    return np.arctan2(Q[:, 0], Q[:, 2] - 0.02 - drop) * RL, P[:, 1]


LEG_PADS = ((0.30, KNEE[1] + 0.205, 0.85, 0.115), (0.10, KNEE[1] + 0.0, 1.05, 0.07), (2.0, 0.99, 0.62, 0.065))


def pad_r(u, v, p):
    ac, yc, aw, hw = p
    return (np.abs((u / RL - ac) / aw) ** 3.2 + np.abs((v - yc) / hw) ** 3.2) ** (1 / 3.2)


def pants_folds(hem, waist, seed):
    sides = []
    inner, backo = -CL / 4, CL / 2
    for k in range(2):
        F = Strokes(seed + k, CL)
        r = F.rng
        # behind the knee
        F.fan(6, (backo, KNEE[1] - 0.01), (0.07, 0.06), 0.0, 0.3, (0.09, 0.18), 0.009, 0.005, 0.012)
        F.fan(8, (backo, KNEE[1]), (0.12, 0.07), 0.0, 0.4, (0.04, 0.10), 0.005, 0.0025, 0.006)
        F.fan(5, (inner, KNEE[1] + 0.02), (0.05, 0.05), 0.3, 0.4, (0.06, 0.12), 0.008, 0.0035)
        # pull lines from the crotch across the front of the thigh
        for i in range(6):
            a = np.radians(r.uniform(15, 45))
            s0 = np.array([inner + r.uniform(0.0, 0.08), r.uniform(0.86, 0.97)])
            d = np.array([np.cos(a), np.sin(a) * (0.6 if i % 2 else -0.6)]) * r.uniform(0.1, 0.2)
            F.add(s0, s0 + d, 0.010, r.uniform(0.003, 0.0055), r.uniform(-0.01, 0.01))
        F.fan(6, (inner + 0.04, 0.80), (0.05, 0.08), 0.5, 0.4, (0.06, 0.12), 0.007, 0.003)
        # under the seat
        for i in range(3):
            F.add((-backo + 0.02, 0.90 - i * 0.03), (-backo + 0.2 + 0.0, 0.88 - i * 0.03 + r.uniform(-0.02, 0.02)), 0.011, 0.005 - i * 0.001, -0.015)
        # gathering at the cuff
        for i in range(18):
            u = (i + r.random()) / 18 * CL - CL / 2
            F.add((u, hem + 0.01), (u + r.uniform(-0.02, 0.02), hem + r.uniform(0.04, 0.08)), 0.006, 0.0028)
        sides.append(F)

    def field(P, minw=0.0):
        u, v = leg_uv(P)
        v = v + warp(P) * 0.8
        out = np.zeros(len(P))
        for k, sg in enumerate((1, -1)):
            m = P[:, 0] * sg >= 0
            out[m] = sides[k](u[m], v[m], minw)
        stiff = np.maximum.reduce([1 - ss(0.7, 1.05, pad_r(u, v, p)) for p in LEG_PADS])
        return out * (1 - 0.85 * stiff) * ss(hem + 0.005, hem + 0.04, P[:, 1]) * (1 - ss(waist - 0.06, waist - 0.01, P[:, 1]))
    return field


def pants_seams(P, hem, waist):
    u, v = leg_uv(P)
    line = lambda d, w=0.002: np.exp(-(d / w) ** 2)
    # pad pockets show as soft shading in the bake, with only a faint stitch
    seam = 0.35 * sum(line((pad_r(u, v, p) - 1.04) * 0.08, 0.003) for p in LEG_PADS)
    seam = seam + line(v - (hem + 0.022))
    seam = seam + line(u + CL / 4) * 0.5
    c = 0.5 * line(np.abs(P[:, 0]), 0.0022) * ss(0.9, 0.95, v)
    # fly
    fl = np.where(P[:, 2] > 0.05, line(np.where(v > waist - 0.12, P[:, 0] - 0.032, np.hypot(P[:, 0], v - waist + 0.12) - 0.032)) * (P[:, 0] > -0.001), 0)
    waistb = line(v - (waist - 0.04))
    return np.clip(seam + c + fl + waistb, 0, 1.2)
