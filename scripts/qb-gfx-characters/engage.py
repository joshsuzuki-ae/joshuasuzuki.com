"""A hand fight between two linemen. `block` and `rush` are the two halves of
one exchange: stand them `gap` apart facing each other and play them in step.

Legs churn in short fast strides, and each arm strikes, gives and refits on
the shared beat. Chest height moves once per stride; the arms carry most of
the motion."""
import numpy as np
from scipy.ndimage import gaussian_filter1d
from scipy.interpolate import CubicSpline
from pose import key_pose, set_arm, helpers, BI
from mlib import YARD, smoothstep as ss, lerp, norm

FPS = 30
GAP = 1.06  # metres between the two players' origins
N = 72  # frames in one exchange
STRIDES = 5
T = N / FPS
SIDES = (("l", 1), ("r", -1))

u = np.arange(N) / N
tau = 2 * np.pi


def wave(k, at=0.0):
    """Sine with k periods per loop, rising through zero at `at`."""
    return np.sin(tau * k * (u - at))


def peak(k, at):
    return np.cos(tau * k * (u - at))


def vec(x, y, z):
    return np.stack(np.broadcast_arrays(x, y, z), -1).astype(float) + np.zeros((N, 3))


def track(*keys):
    """Periodic spline through (phase, value) keys."""
    t = np.array([k[0] for k in keys], float)
    v = np.array([k[1] for k in keys], float)
    s = CubicSpline(np.append(t, t[0] + 1), np.concatenate([v, v[:1]]), bc_type="periodic")
    return s((u - t[0]) % 1 + t[0])


# Who is winning the shove: +1 pushes the whole exchange toward the rusher.
SHOVE = track((0.0, 0.0), (0.14, 0.8), (0.30, 0.1), (0.44, -0.8), (0.60, -0.2), (0.72, 0.9), (0.88, 0.2))
SWAY = track((0.05, 0.8), (0.38, -0.9), (0.62, 0.3), (0.80, -0.3))


def churn(speed=0.0, travel=0.0, depth=0.0, width=0.27, lift=0.13, drive=0.16, duty=0.6, heel=32.0, off=0.0, stagger=0.0):
    """Short fast strides. Each foot is fixed to the ground while it is down;
    in the air the knee punches forward before the foot stamps back down."""
    d = np.array([np.sin(travel), 0, np.cos(travel)])
    span = speed * T / STRIDES * duty
    sp = {}
    for s, sg in SIDES:
        q = u * STRIDES + (0.5 if s == "r" else 0) + off
        p = q % 1
        down = p < duty
        w = np.clip((p - duty) / (1 - duty), 0, 1)
        along = np.where(down, (0.5 - p / duty) * span, (ss(0, 1, w) - 0.5) * span)
        arc = np.sin(np.pi * w) ** 1.3
        # reach past the landing spot, then come straight down on it
        over = np.sin(np.pi * ss(0.0, 1.0, w)) ** 2 * (0.4 + w)
        # each landing spot differs; the change happens only in the air
        i = np.floor(q).astype(int)
        hop = lambda spots: lerp(np.roll(spots, sg)[i % STRIDES], np.roll(spots, sg)[(i + 1) % STRIDES], ss(0, 1, w))
        drift = 0.09 * hop([0.8, -0.6, 0.3, 1.0, -1.0])
        spread = 0.05 * hop([0.0, 1.0, -0.5, 0.6, -0.8])
        base = vec(sg * (width + spread), 0 * u, depth + sg * stagger + drift)
        sp[f"foot_{s}"] = base + along[:, None] * d + vec(sg * 0.03 * arc, lift * arc, drive * over * (1 - min(abs(speed), 1.2) / 2))
        push = 25 * ss(0.5, 1, p / duty)
        sp[f"heel_{s}"] = heel + np.where(down, push, 25 * (1 - ss(0, 0.6, w)) - 12 * arc)
        sp[f"fyaw_{s}"] = sg * 14
        sp[f"kpole_{s}"] = (sg * 0.3, 0, 1)
    return sp


def arm(c, s, wrist, fingers, palm, pole, curl):
    """World-space arm target. Hands stop short of locking the elbow straight."""
    sg = 1 if s == "l" else -1
    sh = c.fk()[:, BI[f"upperarm_{s}"]]
    r = wrist - sh
    L = np.linalg.norm(r, axis=1, keepdims=True)
    soft = np.where(L > 0.50, 0.50 + 0.06 * np.tanh((L - 0.50) / 0.06), L)
    fingers = norm(fingers)
    set_arm(c, s, sh + norm(r) * soft, pole, (fingers, np.cross(palm, fingers) * sg), curl)


def chest_at(c, x, y, z):
    """A point on the front of the chest in model space, given in chest space."""
    v = vec(x, y, z)
    return c.fk()[:, BI["spine_03"]] + (c.W[:, BI["spine_03"]] @ v[..., None])[..., 0]


def on_shared(P):
    """Between the two players' model spaces (the mapping is its own inverse)."""
    return np.array([-1, 1, -1.0]) * P + [0, 0, GAP]


def body(role, speed, travel, off):
    sgn = 1 if role == "block" else -1
    rush = role == "rush"
    stride = (u * STRIDES + off) % 1
    bounce = -np.cos(2 * tau * (stride - 0.3))
    legs = np.sin(tau * (stride - 0.1))
    # `hands` activity twists the shoulders toward the striking side
    tw = STRIKE[role]
    lean = -5 if speed and travel > 3 else 0
    fore = 3 if speed and travel < 0.1 else 0
    pitch = (24 if rush else 22) + lean + fore + 3 * sgn * SHOVE
    spec = dict(pos=vec(sgn * 0.05 * SWAY + 0.06, (0.83 if rush else 0.81) + 0.012 * bounce, -0.02 + sgn * 0.025 * SHOVE),
                pitch=pitch, pelvis_share=0.5, yaw=sgn * 4 * SWAY,
                roll=2 * legs, side=sgn * -4 * SWAY,
                hipyaw=-4 * np.cos(tau * stride), twist=14 * gaussian_filter1d(tw["r"] - tw["l"], 2.5, mode="wrap") + 7 * np.cos(tau * stride),
                look_yaw=4, look_pitch=10 + 4 * sgn * SHOVE)
    for s, sg in SIDES:
        spec[f"reach_{s}"] = -4 + 18 * tw[s]
        spec[f"shrug_{s}"] = 2 + 6 * tw[s]
    depth = -0.12 if rush else -0.08
    spec.update(churn(speed, travel, depth + (0.08 if lean else -0.06 if fore else 0), off=off, stagger=0.05 if rush else 0.0,
                      lift=0.14))
    return key_pose(spec, N)


def strike(*beats, out=0.065, back=0.12):
    """0 guarded, 1 extended, for beats of (phase, hold, reach). The punch
    goes out faster than it returns."""
    k = np.zeros(N)
    for a, hold, reach in beats:
        t = (u - a) % 1
        k = np.maximum(k, reach * ss(0, out, t) * (1 - ss(out + hold, out + hold + back, t)))
    return k


STRIKE = {
    "block": {"l": strike((0.05, 0.16, 1.0), (0.42, 0.08, 0.85), (0.70, 0.12, 1.0)),
              "r": strike((0.08, 0.10, 1.0), (0.30, 0.0, 0.6), (0.55, 0.10, 1.0), (0.82, 0.06, 0.85))},
    "rush": {"l": strike((0.24, 0.06, 1.0), (0.58, 0.05, 0.85), (0.86, 0.06, 1.0)),
             "r": strike((0.36, 0.12, 1.0), (0.68, 0.06, 0.9), (0.98, 0.07, 0.8))},
}

# Wind-ups that sit in the gaps between a rusher's strikes.
CLUB = {"l": strike((0.44, 0.0, 1.0), out=0.07, back=0.08), "r": strike((0.17, 0.0, 1.0), out=0.08, back=0.09)}


def fight(speed=0.0):
    """Both halves. `speed` > 0: the blocker drives the rusher back; < 0: the
    rusher walks the blocker back. Each clip keeps its own travel direction."""
    bodies = {"block": body("block", abs(speed), 0.0 if speed >= 0 else np.pi, 0.0),
              "rush": body("rush", abs(speed), np.pi if speed > 0 else 0.0, 0.25)}
    for me, other in (("block", "rush"), ("rush", "block")):
        c, o = bodies[me], bodies[other]
        rush = me == "rush"
        for s, sg in SIDES:
            k = STRIKE[me][s][:, None]
            wob = vec(0.025 * wave(3, 0.2 * sg), 0.03 * wave(4, 0.1 * sg + 0.3), 0.01 * wave(5, 0.4))
            # the blocker works inside on the chest, the rusher outside on the shoulders
            tx, ty = (0.27, 0.29) if rush else (0.15, 0.20)
            target = on_shared(chest_at(o, -sg * tx, ty + 0.06 * wave(2, 0.25 * sg), 0.27)) + wob
            target = target - [0, 0.04, 0.05]
            guard = chest_at(c, sg * (0.34 if rush else 0.22), 0.10 if rush else -0.02, 0.30) + wob
            wrist = lerp(guard, target, k)
            if rush:
                # the hand arcs outward on its way in
                # and winds up high and wide once per exchange
                mid = np.sin(np.pi * np.clip(k[:, 0], 0, 1))[:, None]
                club = CLUB[s][:, None]
                wrist = lerp(wrist + mid * vec(sg * 0.08, 0.06, 0.0), chest_at(c, sg * 0.40, 0.50, 0.22), club)
            else:
                # the blocker chops up from the hips and resets low
                mid = np.sin(np.pi * np.clip(k[:, 0], 0, 1))[:, None]
                wrist = wrist + mid * vec(-sg * 0.02, 0.07 if s == "l" else -0.05, 0.02)
            ext = np.clip(k, 0, 1)
            fingers = lerp(vec(-sg * 0.1, 1, 0.5), vec(-sg * (0.5 if rush else 0.25), 1, 0.25), ext)
            palm = lerp(vec(-sg * 0.6, -0.2, 0.8), vec(-sg * (0.6 if rush else 0.3), -0.1, 1), ext)
            pole = vec(sg * 0.8 + 0.6 * CLUB[s], -1 + 1.2 * CLUB[s], -0.2) if rush else vec(sg * 0.5, -1, -0.25)
            curl = lerp(10.0, 15.0 if rush else -18.0, ext[:, 0])
            arm(c, s, wrist, fingers, palm, pole, curl)
        helpers(c)
        ahead = (speed >= 0) == (me == "block")
        off = 0.0 if me == "block" else 0.25
        win = lambda a: [round((a - off) % 1, 3), round((a - off + 0.6) % 1, 3)]
        # `contact` holds one stride, which repeats `strides` times per loop
        c.meta = {"loop": True, "strides": STRIDES, "contact": {"l": win(0.0), "r": win(0.5)}, "speed": round(abs(speed) / YARD, 3), "duration": round(T, 4), "fps": FPS,
                  "source": "authored", "pair": {"gap": round(GAP / YARD, 3)}}
        if speed:
            c.meta["heading"] = 0.0 if ahead else round(float(np.pi), 4)
    return bodies


def library():
    """Clip name -> clip. Partners are named in each clip's `pair` extras."""
    out = {}
    for speed, a, b in ((0.0, "block", "rush"), (0.9, "block_drive", "rush_give"), (-0.9, "block_give", "rush_drive")):
        f = fight(speed)
        for name, role, mate in ((a, "block", b), (b, "rush", a)):
            f[role].meta["pair"]["with"] = mate
            out[name] = f[role]
    return out
