"""Seamless in-place locomotion cycles cut from mocap."""
import numpy as np
from scipy.ndimage import gaussian_filter1d, minimum_filter1d
import rig
from mlib import norm, rot_axis, rx, ry, blendm, smoothstep as ss, YARD
from pose import Clip, BI, NB, LEN, BALL_H, REST, resample, concat, fourier, ortho, set_leg, set_arm, helpers
from retarget import retarget, yaw_of, feet_fix, stabilize_head, UP

FPS = 60
TRUNK = ["pelvis", "spine_01", "spine_02", "spine_03", "neck_01", "head", "clavicle_l", "clavicle_r"]
LEGLEN = LEN("thigh_l", "calf_l") + LEN("calf_l", "foot_l")


def aligned(c, travel=0.0):
    """Turns a take so its direction of travel points along angle `travel` (0 = +Z)."""
    d = c.pos[-1] - c.pos[0]
    out = c.transformed(travel - yaw_of(d), c.pos[0])
    out.dt = c.dt
    return out


def feature(c):
    P = c.fk()
    ids = [BI[f"{b}_{s}"] for b in ("calf", "foot", "hand", "lowerarm") for s in "lr"]
    f = (P[:, ids] - c.pos[:, None]).reshape(len(c), -1)
    return f * np.tile([0.5, 1, 1, 0.5, 1, 1, 0.3, 0.6, 0.6, 0.2, 0.4, 0.4], 2)


def find_step(c, lo, hi, half=True):
    A, dt = feature(c), c.dt
    B = feature(c.mirror()) if half else A
    best = None
    for n in range(int(lo / dt), int(hi / dt) + 1):
        for i in range(1, len(c) - n):
            e = ((A[i] - B[i + n]) ** 2).sum() + 0.3 * ((A[i - 1] - B[i + n - 1]) ** 2).sum()
            if best is None or e < best[0]:
                best = (e, i, n)
    return best


def close_loop(X, end):
    """Spreads the mismatch between X[0] and the frame after X[-1]."""
    k = np.linspace(0, 1, len(X) + 1)[:-1]
    k = (k - 0.5).reshape((-1,) + (1,) * (X.ndim - 1))
    return X + (X[0] - end) * k


def cut(c, lo, hi, half=True, travel=0.0):
    c = aligned(c, travel)
    e, i, n = find_step(c, lo, hi, half)
    dur = n * c.dt * (2 if half else 1)
    N = int(round(dur * FPS / 2)) * 2
    m = N // 2 if half else N
    seg = resample(c, (i + np.linspace(0, n, m + 1)) * c.dt, c.dt)
    d = seg.pos[-1] - seg.pos[0]
    # the cycle is resampled to whole frames, so speed follows the stride length
    speed = np.linalg.norm(d[[0, 2]]) / (m / FPS)
    # remove the linear travel
    seg.pos -= np.linspace(0, 1, m + 1)[:, None] * d
    seg.pos[:, 1] += np.mean(c.pos[i:i + n, 1]) - np.mean(seg.pos[:, 1])
    seg.pos[:, [0, 2]] -= seg.pos[:, [0, 2]].mean(0)
    endp = (seg.mirror() if half else seg).take(slice(m, m + 1))
    pos = close_loop(seg.pos[:m], endp.pos[0])
    W = ortho(close_loop(seg.W[:m], endp.W[0]))
    out = Clip(W, pos)
    if half:
        out = concat([out, out.mirror()])
    out.meta = {"speed_m": float(speed), "err": float(e), "at": i * c.dt}
    return out


def plant(c, speed, travel=0.0, duty=None, lift=0.0):
    """Holds each foot to the ground speed through its contact and returns contact windows."""
    N = len(c)
    v = np.array([np.sin(travel), 0, np.cos(travel)]) * speed / FPS
    t = np.arange(N)
    P = c.fk()
    out = {}
    for s in "lr":
        b = P[:, BI[f"ball_{s}"]]
        rel = (np.roll(b, -1, 0) - np.roll(b, 1, 0)) / 2 + v
        sp = np.linalg.norm(rel, axis=1)
        score = gaussian_filter1d(sp * FPS / max(speed, 1) + (b[:, 1] - b[:, 1].min()) * 12, FPS / 30, mode="wrap")
        mid = int(np.argmin(score))
        thr = score[mid] + 0.7
        a0 = a1 = 0
        while a0 < N // 3 and score[(mid - a0 - 1) % N] < thr:
            a0 += 1
        while a1 < N // 3 and score[(mid + a1 + 1) % N] < thr:
            a1 += 1
        if duty and (a0 + a1) > duty * N:
            a0, a1 = min(a0, int(duty * N / 2)), min(a1, int(duty * N / 2))
        a0, a1 = max(a0, 1), max(a1, 1)
        k = ((t - (mid - a0)) % N).astype(float)
        L = a0 + a1
        inside = k <= L
        idx = (np.arange(L + 1) + mid - a0) % N
        anchor = (b[idx] + np.arange(L + 1)[:, None] * v).mean(0)
        anchor[1] = BALL_H + lift
        want = anchor - k[:, None] * v
        delta = want - b
        d0, d1 = delta[(mid - a0) % N], delta[(mid + a1) % N]
        # carry the correction into the swing and fade it
        u = np.clip((k - L) / (N - L), 0, 1)[:, None]
        fade = d1 * (1 - ss(0, 0.45, u)) + d0 * ss(0.55, 1, u)
        delta = np.where(inside[:, None], delta, fade)
        delta = gaussian_filter1d(delta, 1.4, axis=0, mode="wrap")
        tgt = P[:, BI[f"foot_{s}"]] + delta
        nb = b + delta
        tgt[:, 1] += np.maximum(BALL_H - nb[:, 1], 0)
        out[s] = dict(tgt=tgt, contact=[((mid - a0) % N) / N, ((mid + a1) % N) / N], mid=mid)
    return out


def reach(c, feet, limit=0.985, wrap=True, sigma=1.5):
    """Lowers the pelvis just enough for both legs to reach their targets."""
    P = c.fk()
    drop = np.zeros(len(c))
    for s, tgt in feet.items():
        d = P[:, BI[f"thigh_{s}"]] - tgt
        h = np.hypot(d[:, 0], d[:, 2])
        L = LEGLEN * limit
        maxy = np.sqrt(np.maximum(L * L - h * h, 0.05))
        drop = np.maximum(drop, d[:, 1] - maxy)
    return drop


def ground(c, feet, k=2):
    drop = reach(c, {s: f["tgt"] for s, f in feet.items()}, 0.975)
    # a smooth whole-cycle or low-order drop, so no extra bounce appears
    need = drop.max()
    Fq = np.fft.rfft(drop)
    Fq[[1] + list(range(k + 1, len(Fq)))] = 0
    prof = np.fft.irfft(Fq, len(c))
    prof += max(0, (drop - prof).max())
    c.pos[:, 1] -= np.maximum(prof, 0)
    for s, f in feet.items():
        set_leg(c, s, f["tgt"])
    feet_fix(c, wrap_sigma=2.5)
    return need


def cycle(name, t0, t1, lo, hi, half=True, travel=0.0, lean=0.0, bob=1.0, maxbob=0.03,
          head=6.0, arms_out=4.0, limbs=7, phase=True, sink=0.0):
    c = cut(retarget(name, t0, t1), lo, hi, half, travel)
    speed, err, at = c.meta["speed_m"], c.meta["err"], c.meta["at"]
    N = len(c)
    # one chest bounce per step
    y = c.pos[:, 1]
    F = np.fft.rfft(y - y.mean())
    G = np.zeros_like(F)
    G[2] = F[2] * bob
    if not half:
        G[1] = F[1] * 0.5 * bob
    amp = 2 * abs(G[2]) / N
    if amp > maxbob:
        G *= maxbob / amp
    c.pos[:, 1] = y.mean() + np.fft.irfft(G, N)
    c.pos[:, 0] = np.clip(fourier(c.pos[:, 0] - c.pos[:, 0].mean(), 1), -0.06, 0.06)
    c.pos[:, 2] = 0
    W = ortho(fourier(c.W, limbs))
    for b in TRUNK:
        W[:, BI[b]] = ortho(fourier(c.W[:, BI[b]], 2))
    c.W = W
    if lean:
        c.rotate_tree("spine_01", rx(lean * 0.5))
        c.rotate_tree("spine_02", rx(lean * 0.5))
    for s, sg in (("l", 1), ("r", -1)):
        c.rotate_tree(f"upperarm_{s}", rot_axis(c.W[:, BI["spine_03"]] @ np.array([0, 0, 1.0]), np.radians(sg * arms_out)))
    stabilize_head(c, head, 0.15, look=np.zeros(N))
    P = c.fk()
    low = min(P[:, BI["ball_l"], 1].min(), P[:, BI["ball_r"], 1].min())
    c.pos[:, 1] -= low - BALL_H
    feet = plant(c, speed, travel)
    c.pos[:, 1] -= sink
    need = ground(c, feet)
    if phase:
        # phase 0: left foot furthest along the direction of travel
        P = c.fk()
        d = np.array([np.sin(travel), 0, np.cos(travel)])
        r = fourier((P[:, BI["foot_l"]] - P[:, BI["foot_r"]]) @ d, 1)
        r = int(np.argmax(r))
        c = Clip(np.roll(c.W, -r, 0), np.roll(c.pos, -r, 0))
        for f in feet.values():
            f["contact"] = [(x - r / N) % 1 for x in f["contact"]]
    helpers(c)
    c.meta = meta(c, speed, travel, feet, f"{'ACCAD' if name.startswith('Male') else 'CMU'} {name}")
    print(f"  {name}: {speed:.2f} m/s, {N / FPS:.2f}s, mismatch {err:.3f} at {at:.2f}s, drop {need * 100:.1f}cm")
    return c


def meta(c, speed, travel, feet, src, **kw):
    return {"loop": True, "speed": round(float(speed) / YARD, 3), "heading": round(float(travel), 4),
            "duration": round(len(c) / FPS, 4), "fps": FPS,
            "contact": {s: [round(float(x), 3) for x in f["contact"]] for s, f in feet.items()},
            "source": src, **kw}


def closed(c):
    """Repeats the first frame so a glTF player loops without a gap."""
    out = Clip(np.concatenate([c.W, c.W[:1]]), np.concatenate([c.pos, c.pos[:1]]))
    out.meta = dict(c.meta)
    if c.ball is not None:
        out.ball = np.concatenate([c.ball, c.ball[:1]])
    return out


def refoot(c, change):
    """Calls `change` on the body while keeping the feet where they were."""
    P = c.fk()
    feet = {s: P[:, BI[f"foot_{s}"]].copy() for s in "lr"}
    poles = {}
    for s in "lr":
        u0 = norm(P[:, BI[f"foot_{s}"]] - P[:, BI[f"thigh_{s}"]])
        poles[s] = np.cross(u0, c.W[:, BI[f"thigh_{s}"]] @ REST[f"thigh_{s}"][1])
    change(c)
    for s in "lr":
        set_leg(c, s, feet[s], pole=poles[s])
    return c
