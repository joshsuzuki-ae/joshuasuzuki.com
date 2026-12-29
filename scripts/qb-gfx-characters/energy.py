"""Widens limb motion so strides and hand fighting read from the game camera.
Captured arm swings are replaced by a fuller athletic pump in the same
rhythm, and knees drive higher while the foot is off the ground."""
import numpy as np
from scipy.ndimage import gaussian_filter1d
from cycles import refoot
from mlib import norm, aim, rx, rot_axis, smoothstep as ss, lerp
from pose import BI, REST, LEN, BALL_H, set_leg, helpers, fourier, hand_neutral

SIDES = (("l", 1), ("r", -1))


def knee_lead(c):
    """+1 when the left knee leads the right by the most, over one cycle."""
    P = c.fk()
    r = fourier(P[:, BI["calf_l"], 2] - P[:, BI["calf_r"], 2], 1)
    return r / np.abs(r).max()


def pump(c, drive, back, front, bend, wide=14.0, cross=12.0, curl=25.0, tilt=0.4):
    """Swings each arm in its own plane. drive[side] runs from -1 (back) to 1
    (forward). back/front: upper arm angle from hanging, degrees. bend: elbow
    flexion (back, front). wide: how far elbows clear the ribs. cross: how far
    the fist comes in toward the chin. tilt: share of the chest lean kept."""
    lean = np.arcsin(np.clip((c.W[:, BI["spine_03"]] @ np.array([0, 1.0, 0]))[:, 2], -1, 1))
    F = rx(np.degrees(lean) * tilt)
    for s, sg in SIDES:
        k = (drive[s] + 1) / 2
        a = np.radians(lerp(back, front, k))
        b = a + np.radians(lerp(bend[0], bend[1], k))
        w = np.radians(wide + 6 * (1 - k))
        x = -np.radians(cross) * ss(0.2, 1, k) + np.radians(4) * (1 - k)
        plane = F @ rot_axis([0, 0, 1.0], sg * w)
        ua = plane @ rx(-np.degrees(a)) @ np.array([0, -1.0, 0])
        fa = norm((plane @ rx(-np.degrees(b)) @ np.array([0, -1.0, 0])) + np.stack([sg * np.sin(x), 0 * x, 0 * x], 1))
        # flexing about the hinge carries `ua` forward
        hinge = norm(np.cross(ua, fa))
        soft = plane @ np.array([-1.0, 0, 0])
        hinge = norm(hinge + 0.35 * soft)
        ua_r = aim(*REST[f"upperarm_{s}"], ua, hinge)
        la_r = aim(*REST[f"lowerarm_{s}"], fa, hinge)
        hd = hand_neutral(s, fa, hinge, la_r)
        c.W[:, BI[f"upperarm_{s}"]] = ua_r
        c.W[:, BI[f"lowerarm_{s}"]] = la_r
        c.W[:, BI[f"hand_{s}"]] = hd
        c.W[:, BI[f"fingers_{s}"]] = hd @ rot_axis(REST[f"fingers_{s}"], np.radians(curl))
    helpers(c)
    return c


def counter(c, lead, deg):
    """Adds shoulder counter-rotation: the left shoulder comes back as the left knee leads."""
    head = c.W[:, BI["head"]].copy()
    neck = c.W[:, BI["neck_01"]].copy()

    def change(o):
        for b, k in (("pelvis", -0.4), ("spine_01", 0.6), ("spine_02", 0.4), ("spine_03", 0.4)):
            o.rotate_tree(b, rot_axis([0, 1.0, 0], np.radians(lead * deg * k)))
    refoot(c, change)
    c.W[:, BI["head"]], c.W[:, BI["neck_01"]] = head, neck
    return c


def swing_window(c, s):
    """Per frame: 0 while the foot is down, else progress 0..1 through its swing."""
    a, b = c.meta["contact"][s]
    n = len(c)
    ph = np.arange(n) / n
    down = (b - a) % 1
    u = (ph - b) % 1
    free = 1 - down
    return np.where(u < free, u / free, 0)


def drive_legs(c, knee=0.0, kick=0.0):
    """Pushes the swinging foot up and forward for knee drive and tucks the
    heel up behind. Feet on the ground are untouched."""
    P = c.fk()
    L = LEN("thigh_l", "calf_l") + LEN("calf_l", "foot_l")
    for s, sg in SIDES:
        u = swing_window(c, s)
        hip, ft, bl = P[:, BI[f"thigh_{s}"]], P[:, BI[f"foot_{s}"]], P[:, BI[f"ball_{s}"]]
        bump = lambda m, w: np.exp(-((u - m) / w) ** 2) * ss(0.05, 0.25, u) * (1 - ss(0.8, 0.97, u))
        up, lift = bump(0.36, 0.2) * kick, bump(0.74, 0.14) * knee
        d = np.stack([0 * u, up + lift, 0.3 * up + 0.3 * lift], 1)
        d = gaussian_filter1d(d, len(c) / 40, axis=0, mode="wrap") * (u > 0)[:, None]
        tgt = ft + d
        r = tgt - hip
        cur = np.linalg.norm(ft - hip, axis=1, keepdims=True)
        lim = np.maximum(cur, L * 0.97)
        tgt = hip + norm(r) * np.minimum(np.linalg.norm(r, axis=1, keepdims=True), lim)
        tgt[:, 1] = np.maximum(tgt[:, 1], ft[:, 1] - np.maximum(bl[:, 1] - BALL_H, 0))
        before = c.W.copy()
        set_leg(c, s, tgt)
        for b in (f"thigh_{s}", f"calf_{s}", f"foot_{s}", f"ball_{s}"):
            i = BI[b]
            c.W[u == 0, i] = before[u == 0, i]
    return c


def enliven(c, back, front, bend, knee=0.0, kick=0.0, twist=4.0, lag=0.0, **kw):
    lead = knee_lead(c)
    if lag:
        lead = np.roll(lead, int(round(lag * len(c))))
    drive_legs(c, knee, kick)
    counter(c, lead, twist)
    return pump(c, {"l": -lead, "r": lead}, back, front, bend, **kw)
