"""Hand-keyed football poses for actions no free mocap covers well."""
import numpy as np
from scipy.interpolate import PchipInterpolator
from pose import key_pose, BI, REST, place_ball, grip, helpers
from mlib import aim, YARD, smoothstep as ss

FPS = 30

def both(**kw):
    """Mirrors left-side keys to the right side."""
    out = {}
    for k, v in kw.items():
        if k.endswith("_"):
            out[k + "l"] = v
            if isinstance(v, tuple):
                out[k + "r"] = (-v[0], v[1], v[2])
            elif k == "fyaw_":
                out[k + "r"] = -v
            else:
                out[k + "r"] = v
        else:
            out[k] = v
    return out

def animate(keys, holds=(), fps=FPS):
    """keys: [(time, spec)]. Each channel runs its own monotone spline through
    the keys that set it. Times in `holds` are only waypoints for feet."""
    T = keys[-1][0]
    t = np.arange(int(round(T * fps)) + 1) / fps
    keys = [(a, dict(s)) for a, s in keys]
    cur = {}
    for i, (a, s) in enumerate(keys):
        nxt = next((q for b, q in keys[i + 1:] if b not in holds), {})
        cur.update(s)
        if a not in holds:
            for k in nxt:
                if k in cur:
                    s.setdefault(k, cur[k])
    out = {}
    for k in keys[0][1]:
        pts = [(a, np.asarray(s[k], float)) for a, s in keys if k in s]
        tt, V = zip(*pts)
        if len(tt) < 2:
            out[k] = V[0]
            continue
        out[k] = PchipInterpolator(tt, np.array(V))(np.minimum(t, tt[-1]))
    return key_pose(out, len(t))

TAU = 2 * np.pi


def vec(x, y, z):
    x, y, z = np.broadcast_arrays(x, y, z)
    return np.stack([x, y, z], -1).astype(float)


def mix(a, b, k):
    a, b, k = np.asarray(a, float), np.asarray(b, float), np.asarray(k, float)
    return a + (b - a) * (k[..., None] if a.ndim else k)


def pulse(u, at, rise, hold, fall):
    """Periodic 0..1..0 bump starting at phase `at`."""
    t = (u - at) % 1
    return ss(0, rise, t) * (1 - ss(rise + hold, rise + hold + fall, t))


def alive(spec, dur, change, fps=FPS):
    """A loop around one stance. `change(sp, u)` edits the keys over phase u."""
    n = int(round(dur * fps))
    u = np.arange(n) / n
    sp = dict(spec)
    change(sp, u)
    c = key_pose(sp, n)
    c.meta = {"loop": True, "speed": 0, "duration": n / fps, "fps": fps, "contact": {"l": [0, 1], "r": [0, 1]}, "source": "authored"}
    return c


def add(sp, k, d, default=0.0):
    sp[k] = np.asarray(sp.get(k, default), float) + d


def flip(v, sg):
    return np.asarray(v, float) * [sg, 1, 1]


def idle_loop(spec, dur=3.6, busy=1.0):
    """Loose between plays: shifts weight, rolls the shoulders, shakes out
    one arm and then the other."""
    def change(sp, u):
        w = lambda k, a=0.0: np.sin(TAU * k * (u - a))
        add(sp, "pos", vec(0.025 * w(1), -0.008 * (1 + w(2, 0.1)) * busy, 0.01 * w(1, 0.3)))
        sp["roll"] = -2.0 * w(1)
        sp["side"] = 3.0 * w(1)
        sp["twist"] = 7 * w(1, 0.35) * busy
        add(sp, "pitch", 1.5 * w(2))
        sp["look_yaw"] = 22 * w(1, 0.15)
        sp["look_pitch"] = 4 * w(2, 0.2)
        for s, sg in (("l", 1), ("r", -1)):
            k = pulse(u, 0.08 if s == "l" else 0.55, 0.09, 0.10, 0.12) * busy
            shake = w(9) * k
            sw = w(2, 0.25 * sg + 0.2)
            rest = np.asarray(spec[f"hand_{s}"]) + vec(sg * 0.015 * (1 + sw), 0.01 * sw, 0.06 * w(1, 0.5 * (s == "r")) * busy)
            sp[f"hand_{s}"] = mix(rest, flip((0.36, 0.02, 0.27), sg), k) + vec(sg * 0.02 * shake, 0.03 * shake, 0 * u)
            sp[f"pole_{s}"] = mix(spec[f"pole_{s}"], flip((0.6, -0.7, -0.6), sg), k)
            sp[f"hdir_{s}"] = mix(spec[f"hdir_{s}"], flip((-0.3, -0.5, 0.8), sg), k) + vec(0 * u, 0.35 * shake, 0 * u)
            sp[f"hpalm_{s}"] = mix(spec[f"hpalm_{s}"], flip((-0.7, -0.6, 0), sg), k)
            sp[f"curl_{s}"] = 12 * w(2, 0.3) - 10 * k
            sp[f"shrug_{s}"] = 4 * pulse(u, 0.35, 0.06, 0.02, 0.08) * busy + 1.5 * k
            sp[f"heel_{s}"] = 14 * np.clip(-sg * w(1), 0, 1) * busy
    return alive(spec, dur, change)


# Ball in both hands in front of the chest. Chest space is relative to spine_03.
HOLD = dict(hand_r=(-0.20, 0.14, 0.27), hdir_r=(0.45, 0.75, 0.5), hpalm_r=(0.8, 0.1, -0.5), pole_r=(-0.5, -1, -0.3), curl_r=-6,
            hand_l=(-0.03, 0.16, 0.36), hdir_l=(-0.85, 0.35, 0.0), hpalm_l=(0.0, -0.2, -1), pole_l=(0.5, -1, 0.0), curl_l=-8)

STAND = both(pos=(0, 1.0, 0), pitch=4, foot_=(0.17, 0, 0.10), fyaw_=12, hand_=(0.30, -0.22, 0.10), pole_=(0.4, -0.2, -1),
             hdir_=(0.05, -1, 0.25), hpalm_=(-1, 0, 0.1), curl_=0)
STAND.update(foot_l=(0.17, 0, 0.16), foot_r=(-0.17, 0, 0.04))

READY = both(pos=(0, 0.80, -0.06), pitch=34, foot_=(0.30, 0, 0.14), fyaw_=15, heel_=18, kpole_=(0.35, 0, 1),
             hand_=(0.25, 0.02, 0.36), pole_=(0.6, -0.6, -0.6), hdir_=(-0.1, 0.0, 1), hpalm_=(-0.7, -0.5, -0.2), look_pitch=6)

# Receiver two-point stance: inside foot forward, hands loose over the knees.
STANCE_WR = dict(pos=(0, 0.82, -0.05), pitch=40, yaw=8, twist=-6, look_yaw=0, look_pitch=8,
                 foot_l=(0.15, 0, 0.36), fyaw_l=4, heel_l=8, foot_r=(-0.16, 0, -0.22), fyaw_r=-12, heel_r=45,
                 hand_l=(0.24, 0.14, 0.40), pole_l=(0.6, -0.6, -0.6), hdir_l=(-0.2, -0.4, 0.9), hpalm_l=(-0.8, -0.3, -0.3),
                 hand_r=(-0.30, -0.02, 0.30), pole_r=(-0.5, -0.3, -1), hdir_r=(0, -0.7, 0.7), hpalm_r=(1, 0, 0))

# Lineman three-point stance: right hand on the ground.
STANCE_OL = dict(pos=(0, 0.63, -0.14), pitch=74, pelvis_share=0.7, twist=8, side=-4, look_pitch=18, look_yaw=0,
                 foot_l=(0.30, 0, 0.10), fyaw_l=12, heel_l=30, kpole_l=(0.45, 0, 1),
                 foot_r=(-0.30, 0, -0.02), fyaw_r=-12, heel_r=35, kpole_r=(-0.45, 0, 1),
                 hworld_r=(-0.20, 0.20, 0.50), pole_r=(-0.5, 0, -1), hdir_r=(0, 0.1, 1), hpalm_r=(0.3, -1, 0.1), curl_r=-18, reach_r=14,
                 hworld_l=(0.22, 0.48, 0.52), pole_l=(0.8, 0.4, -0.6), hdir_l=(-0.7, 0.3, 0.7), hpalm_l=(0, 0.6, -0.8))

QB_SET = both(pos=(0, 0.92, -0.02), pitch=12, yaw=-28, twist=4, look_yaw=0, look_pitch=3, heel_=10)
QB_SET.update(foot_l=(0.14, 0, 0.30), fyaw_l=-20, foot_r=(-0.18, 0, -0.16), fyaw_r=-60, **HOLD)

def throw():
    """Quarterback release. Hips open first, shoulders follow, the arm whips last."""
    base = dict(pos=(0, 0.92, -0.02), pitch=10, yaw=-30, twist=4, side=0, hipyaw=0, look_yaw=0, look_pitch=3,
                foot_l=(0.14, 0, 0.30), fyaw_l=-20, heel_l=10, foot_r=(-0.18, 0, -0.16), fyaw_r=-60, heel_r=10,
                shrug_r=0, shrug_l=0, reach_r=0, reach_l=0, **HOLD)
    load = dict(pos=(-0.02, 0.88, -0.09), yaw=-66, twist=-16, pitch=6, side=6, heel_l=16, foot_l=(0.13, 0.03, 0.32), fyaw_l=-35,
                fyaw_r=-75, hand_r=(-0.50, 0.33, 0.02), hdir_r=(0.1, 1, -0.1), hpalm_r=(0.2, 0.3, 1), pole_r=(-0.6, -1, -0.2), reach_r=-12,
                hand_l=(0.18, 0.28, 0.58), hdir_l=(-0.1, 0.3, 1), hpalm_l=(-0.8, -0.5, 0), pole_l=(0.5, -1, 0), curl_l=-10, reach_l=10)
    plant_ = dict(pos=(0.0, 0.88, 0.02), yaw=-48, hipyaw=18, twist=-26, pitch=4, side=10, foot_l=(0.10, 0, 0.55), fyaw_l=-12, heel_l=2,
                  hand_r=(-0.48, 0.46, -0.08), hdir_r=(0.0, 0.9, -0.5), hpalm_r=(0.1, 0.5, 1), pole_r=(-0.8, -0.5, 0.2), reach_r=-14, shrug_r=6,
                  heel_r=22, hand_l=(0.22, 0.14, 0.44))
    whip = dict(pos=(0.01, 0.90, 0.08), yaw=-18, hipyaw=12, twist=-14, pitch=6, side=-4, foot_l=(0.10, 0, 0.55),
                hand_r=(-0.40, 0.62, 0.06), hdir_r=(0.1, 1, -0.4), hpalm_r=(0.1, 0.4, 1), pole_r=(-0.8, -0.3, 0.7), reach_r=0, shrug_r=14,
                fyaw_r=-55, heel_r=35, hand_l=(0.25, -0.02, 0.28), hdir_l=(-0.8, 0, 0.6), hpalm_l=(0, 0, -1), reach_l=-6)
    rel = dict(pos=(0.02, 0.90, 0.12), yaw=0, hipyaw=6, twist=6, pitch=14, side=-12,
               hand_r=(-0.27, 0.72, 0.36), hdir_r=(0.15, 0.8, 0.55), hpalm_r=(0.3, -0.45, 0.8), pole_r=(-0.8, -0.5, 0.6), reach_r=12, shrug_r=16,
               curl_r=-14, heel_r=42, fyaw_r=-40, hand_l=(0.24, -0.06, 0.22), hdir_l=(-1, 0.1, 0.3))
    fol = dict(pos=(0.03, 0.89, 0.18), yaw=16, hipyaw=4, twist=30, pitch=32, side=-10, look_yaw=0,
               hand_r=(0.06, 0.22, 0.52), hdir_r=(0.55, -0.3, 0.8), hpalm_r=(-0.5, -0.7, 0.1), pole_r=(-0.9, 0.4, 0.2), reach_r=14, shrug_r=4, curl_r=-6,
               foot_r=(-0.17, 0.08, -0.06), heel_r=55, fyaw_r=-25, hand_l=(0.32, -0.10, 0.06), reach_l=-12)
    fin = dict(pos=(0.04, 0.90, 0.20), yaw=18, twist=22, pitch=25, side=-4,
               hand_r=(0.18, -0.14, 0.34), hdir_r=(0.4, -0.9, 0.2), hpalm_r=(-0.5, 0, -0.8), pole_r=(-0.8, 0.2, 0.5), reach_r=10,
               foot_r=(-0.15, 0.06, 0.12), heel_r=40, fyaw_r=-15)
    end = dict(pos=(0.04, 0.95, 0.32), yaw=10, twist=4, pitch=10, side=0, shrug_l=0, shrug_r=0, reach_l=0, reach_r=0,
               foot_l=(0.14, 0, 0.55), fyaw_l=8, heel_l=4, foot_r=(-0.16, 0, 0.36), fyaw_r=-10, heel_r=6,
               **both(hand_=(0.28, -0.12, 0.22), pole_=(0.4, -0.3, -1), hdir_=(0.05, -1, 0.35), hpalm_=(-1, 0, 0.1), curl_=0))
    step = dict(foot_l=(0.11, 0.10, 0.45), fyaw_l=-22, pos=(-0.01, 0.89, -0.03))
    back = dict(foot_r=(-0.16, 0.10, 0.26))
    c = animate([(0, base), (0.26, load), (0.33, step), (0.40, plant_), (0.47, whip), (0.52, rel), (0.64, fol),
                 (0.85, fin), (1.1, fin), (1.28, back), (1.55, end)], holds=(0.33, 1.28), fps=60)
    n = len(c)
    c.meta = {"loop": False, "fps": 60, "duration": round((n - 1) / 60, 4), "release": 0.52, "source": "authored", "root_motion": True}
    return c

def ball_axes(c, forward_hint, share=1.0):
    """Orients socket_ball so its +Z runs along the length of the football.
    `forward_hint` is a chest-space direction; the axis stays in the palm plane."""
    hd, sk = c.W[:, BI["hand_r"]], BI["socket_ball"]
    pm = hd @ REST["palm_r"]
    hint = np.broadcast_to(np.asarray(forward_hint, float), (len(c), 3))
    h = (c.W[:, BI["spine_03"]] @ hint[..., None])[..., 0]
    ax = h - pm * (h * pm).sum(1, keepdims=True) * share
    c.W[:, sk] = aim([0, 0, 1.0], [0, 1.0, 0], ax, pm)
    return c

def hold(c, off=0.0, w=1.0):
    ctr, ax = np.array([-0.10, 0.20, 0.33]) + off, (0.05, 0.95, 0.3)
    grip(c, "r", ctr, ax, (-0.85, 0, -0.5), (0.3, 0.6, 0.7), (-0.45, -1, -0.3), w)
    grip(c, "l", ctr, ax, (0.7, 0.1, 0.7), (-0.8, 0.3, -0.2), (0.5, -1, 0.0), w)
    helpers_keep(c)
    return c

def tuck(c, off=0.0, w=1.0):
    grip(c, "r", np.array([-0.185, 0.12, 0.235]) + off, (0.45, 0.5, 0.75), (-0.3, -0.3, 0.9), (0.6, 0.7, -0.1), (-0.2, -1, -0.6), w, depth=0.08)
    helpers_keep(c)
    return c

def helpers_keep(c):
    sk = c.W[:, BI["socket_ball"]].copy()
    helpers(c)
    c.W[:, BI["socket_ball"]] = sk

OPEN_HANDS = both(hand_=(0.17, 0.40, 0.52), hdir_=(-0.15, 0.9, 0.4), hpalm_=(-0.2, -0.4, 1), pole_=(0.7, -1, 0), curl_=-20)
SECURE = both(hand_=(0.16, 0.15, 0.26), hdir_=(-0.6, 0.1, 0.8), hpalm_=(-0.8, 0.1, -0.6), pole_=(0.4, -1, -0.4), curl_=-6)
BLOCK = both(hand_=(0.15, 0.36, 0.54), hdir_=(-0.1, 1, -0.2), hpalm_=(-0.2, 0.2, 1), pole_=(0.35, -1, 0), curl_=-20, reach_=10)
BLOCK_IN = both(hand_=(0.19, 0.16, 0.34), hdir_=(-0.1, 1, 0.1), hpalm_=(-0.3, -0.1, 1), pole_=(0.4, -1, -0.3), curl_=-15, reach_=0)

def ready():
    """Athletic ready stance on the move: quick chopping feet and pumping hands."""
    spec = {**READY, "pos": (0, 0.80, -0.06)}

    def change(sp, u):
        w = lambda k, a=0.0: np.sin(TAU * k * (u - a))
        add(sp, "pos", vec(0.03 * w(1), 0, 0))
        sp["twist"] = 8 * w(1, 0.2)
        sp["look_yaw"] = 14 * w(1, 0.1)
        sp["side"] = -3 * w(1)
        for s, sg in (("l", 1), ("r", -1)):
            k = (0.5 + 0.5 * w(2, 0.0 if s == "l" else 0.25))
            sp[f"hand_{s}"] = mix(flip((0.32, -0.06, 0.28), sg), flip((0.22, 0.22, 0.48), sg), k)
            sp[f"hdir_{s}"] = mix(flip((-0.1, -0.4, 1), sg), flip((-0.2, 0.4, 1), sg), k)
            sp[f"curl_{s}"] = -10 + 20 * k
            sp[f"reach_{s}"] = 8 * k
            add(sp, f"foot_{s}", vec(sg * 0.04 * w(1, 0.1), 0, sg * 0.07 * w(1, 0.3)))
        for s in "lr":
            # hold the feet still while they are down
            down = sp.pop(f"_w_{s}")
            sp[f"foot_{s}"] = settle(sp[f"foot_{s}"], down)
    sp, contact, f = steps(spec, 0, 0, 1.6, 0.55, width=0.30, lift=0.07, bob=0.012, strides=4, fps=30, marks=True)
    change(sp, f)
    c = key_pose(sp, len(f))
    c.meta = {"loop": True, "speed": 0, "duration": len(f) / 30, "fps": 30, "strides": 4, "contact": contact, "source": "authored"}
    return c


def stance_wr():
    def change(sp, u):
        w = lambda k, a=0.0: np.sin(TAU * k * (u - a))
        rock = w(2)
        add(sp, "pos", vec(0.008 * w(1), 0.008 * w(2, 0.1), 0.025 * rock))
        add(sp, "pitch", 3 * rock)
        add(sp, "twist", 5 * w(1, 0.1))
        # a look across to the quarterback and back
        sp["look_yaw"] = -35 * pulse(u, 0.45, 0.12, 0.12, 0.14) + 5 * w(2)
        add(sp, "hand_l", vec(0.02 * w(2, 0.2), 0.05 * w(1, 0.1), 0.10 * w(1, 0.1)))
        add(sp, "hand_r", vec(-0.02 * w(2), 0.04 * w(1, 0.6), 0.12 * w(1, 0.6)))
        add(sp, "hdir_l", vec(0 * u, 0.4 * w(1, 0.1), 0 * u))
        add(sp, "hdir_r", vec(0 * u, 0.4 * w(1, 0.6), 0 * u))
        sp["curl_l"], sp["curl_r"] = 12 * w(3), 12 * w(3, 0.1)
        add(sp, "heel_r", 6 * rock)
    return alive(STANCE_WR, 2.6, change)


def stance_ol():
    """Set, but restless: the free arm shifts and points, hips rock, heels work."""
    def change(sp, u):
        w = lambda k, a=0.0: np.sin(TAU * k * (u - a))
        add(sp, "pos", vec(0.02 * w(1), 0.012 * w(1, 0.25), 0.02 * w(2)))
        add(sp, "pitch", 2 * w(2))
        add(sp, "twist", 4 * w(1, 0.1))
        sp["look_yaw"] = 16 * w(1, 0.1)
        point = pulse(u, 0.5, 0.1, 0.12, 0.12)
        free = vec(0.20 + 0.06 * w(1), 0.46 + 0.05 * w(2, 0.1), 0.52 + 0.06 * w(1, 0.2))
        sp["hworld_l"] = mix(free, (0.34, 0.58, 0.70), point)
        sp["hdir_l"] = mix(STANCE_OL["hdir_l"], (0.1, 1, 0.5), point)
        sp["hpalm_l"] = mix(STANCE_OL["hpalm_l"], (-0.6, -0.2, 0.8), point)
        sp["curl_l"] = 15 * (1 - point) * (0.5 + 0.5 * w(3)) - 15 * point
        # the free leg digs in once
        dig = pulse(u, 0.12, 0.06, 0.0, 0.06)
        add(sp, "foot_l", vec(0.03 * dig, 0.06 * dig, -0.04 * dig))
        add(sp, "heel_r", 6 * w(2))
    c = alive(STANCE_OL, 3.0, change)
    c.meta.update(fitted=True, contact={"l": [0.24, 0.12], "r": [0, 1]})
    return c


def qb_set():
    """Bouncing in the pocket with the ball high."""
    def change(sp, u):
        w = lambda k, a=0.0: np.sin(TAU * k * (u - a))
        add(sp, "twist", 8 * w(1))
        sp["look_yaw"] = 18 * w(1, 0.05)
    sp, contact, f = steps({**QB_SET, "pos": (0, 0.91, -0.02)}, 0, 0, 1.2, 0.6, lift=0.06, bob=0.014, strides=3, fps=30,
                           at={"l": QB_SET["foot_l"], "r": QB_SET["foot_r"]})
    change(sp, f)
    c = key_pose(sp, len(f))
    c.meta = {"loop": True, "speed": 0, "duration": len(f) / 30, "fps": 30, "strides": 3, "contact": contact, "source": "authored"}
    return hold(c, vec(0.02 * np.sin(TAU * f), 0.025 * np.sin(6 * TAU * f + 1), 0.02 * np.sin(2 * TAU * f)))


def stances():
    return {"idle": idle_loop(STAND), "ready": ready(), "stance_receiver": stance_wr(), "stance_lineman": stance_ol(), "qb_set": qb_set()}


def steps(spec, speed, travel, dur, duty, width=0.25, stagger=0.0, lift=0.07, bob=0.015, phase_r=0.5, strides=1, fps=60, at=None, marks=False):
    """Keys for stepping in place with feet locked to the ground speed while down."""
    n = int(round(dur * fps))
    ph = np.arange(n) / n
    d = np.array([np.sin(travel), 0, np.cos(travel)])
    span = speed * n / fps * duty / strides
    sp = dict(spec)
    sp["pos"] = np.array(spec["pos"]) + vec(0.012 * np.sin(TAU * strides * ph), -bob * np.cos(2 * TAU * (strides * ph - duty / 2)), 0)
    contact = {}
    for s, sg, off in (("l", 1, 0.0), ("r", -1, phase_r)):
        u = (ph * strides - off) % 1
        down = u < duty
        w = np.clip((u - duty) / (1 - duty), 0, 1)
        along = np.where(down, (0.5 - u / duty) * span, (ss(0, 1, w) - 0.5) * span)
        up = np.where(down, 0, lift * np.sin(np.pi * w) ** 1.2)
        base = np.array(at[s]) if at else np.array([sg * width, 0, sg * stagger + 0.12])
        sp[f"foot_{s}"] = base + along[:, None] * d + up[:, None] * [0, 1, 0]
        h0 = spec.get(f"heel_{s}", 10)
        sp[f"heel_{s}"] = h0 + np.where(down, 22 * ss(0.55, 1, u / duty), 22 * (1 - ss(0, 0.4, w)))
        contact[s] = [round(off, 3), round((off + duty) % 1, 3)]
        if marks:
            sp[f"_w_{s}"] = (np.floor(ph * strides - off).astype(int), ss(0, 1, w), strides)
    return sp, contact, ph


def settle(F, mark):
    """Moves a wandering foot path only while the foot is in the air."""
    i, e, k = mark
    n = len(F)
    spot = lambda j: F[(np.round((j % k) / k * n)).astype(int) % n] * [1, 0, 1]
    return mix(spot(i), spot(i + 1), e) + F * [0, 1, 0]


def gait(spec, speed, travel, dur, duty, change=None, **kw):
    sp, contact, ph = steps(spec, speed, travel, dur, duty, **kw)
    if change:
        change(sp, ph)
    c = key_pose(sp, len(ph))
    c.meta = {"loop": True, "speed": round(speed / YARD, 3), "heading": round(float(travel), 4), "duration": round(len(ph) / 60, 4),
              "contact": contact, "source": "authored", "fps": 60}
    return c


def shuffle():
    spec = {**READY, "pos": (0, 0.82, -0.05), "pitch": 28, "side": -5}

    def change(sp, u):
        for s, sg in (("l", 1), ("r", -1)):
            k = 0.5 + 0.5 * np.cos(TAU * (u - (0.15 if s == "l" else 0.65)))
            sp[f"hand_{s}"] = mix(flip((0.30, -0.04, 0.28), sg), flip((0.36 if s == "l" else 0.24, 0.16, 0.44), sg), k)
            sp[f"hdir_{s}"] = mix(flip((-0.1, -0.3, 1), sg), flip((0.1, 0.6, 0.8), sg), k)
            sp[f"reach_{s}"] = 8 * k
        sp["twist"] = -9 * np.cos(TAU * (u - 0.15))
    return gait(spec, 2.2, np.pi / 2, 0.5, 0.45, change, width=0.35, lift=0.10, phase_r=0.5, bob=0.018)


def kick_slide():
    spec = {**BLOCK_IN, "pos": (0, 0.83, -0.04), "pitch": 20, "heel_l": 10, "heel_r": 14, "look_pitch": 4, "kpole_l": (0.3, 0, 1), "kpole_r": (-0.3, 0, 1)}

    def change(sp, u):
        for s, sg in (("l", 1), ("r", -1)):
            k = 0.5 + 0.5 * np.cos(TAU * (u - (0.3 if s == "l" else 0.8)))
            for key in ("hand", "hdir", "hpalm", "pole", "reach", "curl"):
                sp[f"{key}_{s}"] = mix(BLOCK_IN[f"{key}_{s}"], BLOCK[f"{key}_{s}"], (0.85 if s == "l" else 0.7) * k)
            add(sp, f"hand_{s}", vec(sg * 0.03 * (1 - k), -0.04 * (1 - k), 0.0 * u))
        sp["twist"] = -10 * np.cos(TAU * (u - 0.3))
        sp["side"] = 3 * np.sin(TAU * u)
    return gait(spec, 1.6, np.pi, 0.5, 0.58, change, width=0.27, stagger=0.12, lift=0.10, bob=0.014)


def line_charge():
    """A defender's first strides at the blocker: low, knees high, hands coming up to strike."""
    spec = {**BLOCK_IN, "pos": (0, 0.80, -0.02), "pitch": 40, "heel_l": 22, "heel_r": 22, "look_pitch": 10, "pelvis_share": 0.55}

    def change(sp, u):
        for s, sg in (("l", 1), ("r", -1)):
            k = 0.5 + 0.5 * np.cos(TAU * (u - (0.45 if s == "l" else 0.95)))
            sp[f"hand_{s}"] = mix(flip((0.28, -0.10, 0.14), sg), flip((0.18, 0.34, 0.46), sg), k)
            sp[f"hdir_{s}"] = mix(flip((0, -0.6, 0.8), sg), flip((-0.15, 0.9, 0.4), sg), k)
            sp[f"hpalm_{s}"] = mix(flip((-1, 0, 0), sg), flip((-0.4, 0, 1), sg), k)
            sp[f"pole_{s}"] = mix(flip((0.4, -0.6, -0.8), sg), flip((0.5, -1, -0.1), sg), k)
            sp[f"curl_{s}"] = 20 - 25 * k
            sp[f"reach_{s}"] = -5 + 14 * k
            add(sp, f"foot_{s}", (0, 0, -0.06))
        sp["twist"] = -14 * np.cos(TAU * (u - 0.45))
        sp["hipyaw"] = 5 * np.cos(TAU * (u - 0.45))
    return gait(spec, 2.4, 0.0, 0.42, 0.5, change, width=0.24, lift=0.16, bob=0.014)

def catch():
    """Hands reach wide, snatch the ball in stride and tuck it to the chest."""
    base = {**READY, "pos": (0, 0.88, -0.03), "pitch": 18, "reach_l": 0, "reach_r": 0, "shrug_l": 0, "shrug_r": 0, "curl_l": 0, "curl_r": 0, "twist": 0,
            "look_yaw": 0, "side": 0}
    wide = {**both(hand_=(0.30, 0.36, 0.50), hdir_=(-0.1, 0.8, 0.6), hpalm_=(-0.5, -0.3, 1), pole_=(0.8, -1, 0), curl_=-20),
            "pitch": 10, "pos": (0, 0.93, -0.02), "look_pitch": -8, "reach_l": 12, "reach_r": 12, "shrug_l": 6, "shrug_r": 6}
    up = {**OPEN_HANDS, "pos": (0, 0.95, -0.02), "pitch": 8, "reach_l": 10, "reach_r": 10, "foot_l": (0.26, 0.08, 0.26), "heel_r": 30}
    give = {**both(hand_=(0.16, 0.34, 0.44), curl_=-6), "pitch": 8, "pos": (0, 0.92, -0.03), "look_pitch": 8, "foot_l": (0.25, 0, 0.30)}
    hold_ = {**SECURE, "pos": (0, 0.87, -0.03), "pitch": 24, "look_pitch": 8, "reach_l": 2, "reach_r": 2, "shrug_l": 4, "shrug_r": 2,
             "twist": -14, "side": 5, "heel_r": 34, "look_yaw": 0}
    end = {"pos": (0, 0.90, -0.03), "pitch": 20, "twist": -6, "side": 0, "shrug_l": 0, "shrug_r": 0, "heel_r": 18, "foot_l": READY["foot_l"]}
    settle_ = {"foot_l": (0.28, 0.05, 0.22)}
    c = animate([(0, base), (0.2, wide), (0.33, up), (0.38, up), (0.50, give), (0.72, hold_), (0.86, settle_), (1.0, end)], holds=(0.86,))
    t = np.arange(len(c)) / FPS
    k = ss(0.45, 0.75, t)[:, None]
    c = ball_axes(c, np.array([1, 0.1, 0.3]) * (1 - k) + np.array([0.5, 0.8, -0.3]) * k, share=0)
    P = c.fk()
    place_ball(c, (P[:, BI["fingers_l"]] + P[:, BI["fingers_r"]]) / 2, np.ones(len(c)))
    c.meta = {"loop": False, "duration": 1.0, "catch": 0.35, "upper_body": True, "source": "authored"}
    return c


def celebrate():
    base = {**STAND, "pos": (0, 0.98, 0), "twist": 0, "side": 0, "look_pitch": 0, "look_yaw": 0, "heel_l": 0, "heel_r": 0, "shrug_l": 0, "shrug_r": 0}
    dip = {"look_pitch": 10, "pos": (0, 0.86, 0), "pitch": 22, **both(hand_=(0.24, -0.05, 0.30), hdir_=(-0.2, 0.3, 1), hpalm_=(-1, 0, 0), curl_=30, pole_=(0.6, -0.8, -0.5))}
    hi = {"pos": (0, 1.03, 0), "pitch": -6, "look_pitch": -18, "twist": 0, "side": 0,
          **both(heel_=25, hand_=(0.40, 0.80, 0.14), hdir_=(0.3, 1, 0.1), hpalm_=(-0.3, 0, 1), pole_=(1, -0.5, 0.2), shrug_=14, curl_=25)}
    via = both(hand_=(0.45, 0.35, 0.30), hdir_=(0.4, 1, 0.3), pole_=(1, -0.6, 0))

    def piston(s):
        # one fist drives down while the other pumps up
        o, g = ("r", 1) if s == "l" else ("l", -1)
        return {"pitch": 8, "pos": (0, 0.95, 0), "look_pitch": -4, "twist": g * 14, "side": g * 5, "look_yaw": g * 10,
                f"hand_{s}": (g * 0.36, 0.34, 0.26), f"shrug_{s}": 0, f"hand_{o}": (-g * 0.38, 0.82, 0.12), f"shrug_{o}": 16}
    hop = {"pos": (0, 1.10, 0), "foot_l": (0.17, 0.07, 0.16), "foot_r": (-0.17, 0.07, 0.04), "heel_l": 30, "heel_r": 30}
    land = {"foot_l": STAND["foot_l"], "foot_r": STAND["foot_r"], "heel_l": 6, "heel_r": 6}
    c = animate([(0, base), (0.28, dip), (0.42, via), (0.56, {**hi, **hop}), (0.74, {**piston("l"), **land}), (1.02, piston("r")),
                 (1.30, piston("l")), (1.58, piston("r")), (1.85, {**hi, "look_yaw": 0}), (2.2, {**via, "pitch": 2, **both(hpalm_=(-1, 0, 0.3))}), (2.55, base)],
                holds=(0.42, 2.2))
    c.meta = {"loop": False, "duration": round((len(c) - 1) / 30, 4), "source": "authored"}
    return c
