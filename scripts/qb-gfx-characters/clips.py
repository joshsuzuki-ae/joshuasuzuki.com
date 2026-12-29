"""Builds the shared clip library."""
import sys
import numpy as np
from scipy.ndimage import gaussian_filter1d
import authored as A
import engage
import export
from cycles import cycle, closed, aligned
from energy import enliven
from mlib import aim, rot_axis, rx, blendm, smoothstep as ss
from pose import BI, REST, ortho, resample, helpers
from retarget import retarget, stabilize_head, feet_fix, yaw_of

def variant(c, kind="hold", sway=0.01):
    """The same cycle with the football tucked or held in both hands."""
    o = c.copy()
    n = len(o)
    if kind == "hold":
        # quiet the counter-rotation when both hands hold the ball
        ch = yaw_of(o.W[:, BI["spine_03"]] @ np.array([0, 0, 1.0]))
        for b, k in (("spine_01", 0.4), ("spine_02", 0.5), ("spine_03", 0.6)):
            o.rotate_tree(b, rot_axis([0, 1, 0], -ch * k))
    k = c.meta.get("strides", 1)
    ph = np.arange(n) / n * 2 * np.pi * k
    # the ball rides the rhythm of the stride
    off = np.stack([0.4 * sway * np.sin(ph), sway * np.sin(2 * ph + 2), 1.2 * sway * np.sin(ph + 1)], 1)
    (A.tuck if kind == "tuck" else A.hold)(o, off)
    return o

def mirrored(c):
    o = c.mirror()
    o.meta = dict(c.meta, heading=-c.meta["heading"], contact={"l": c.meta["contact"]["r"], "r": c.meta["contact"]["l"]})
    return o

def one_shot(name, t0, t1):
    """A take with its travel left in the pelvis track."""
    c = aligned(retarget(name, max(0, t0 - 0.1), t1 + 0.1))
    k = min(t0, 0.1)
    o = resample(c, k + np.arange(int((t1 - t0) * 30) + 1) / 30, c.dt)
    o.pos[:, [0, 2]] -= o.pos[0, [0, 2]]
    o.pos = gaussian_filter1d(o.pos, 1.0, axis=0, mode="nearest")
    stabilize_head(o, 8, 0.1, look=gaussian_filter1d(yaw_of(o.W[:, BI["spine_03"]] @ np.array([0, 0, 1.0])), 6) * 0.3)
    feet_fix(o)
    amplify(o, 0.3)
    helpers(o)
    o.meta = {"loop": False, "duration": round((len(o) - 1) / 30, 4), "root_motion": True, "source": f"CMU {name}"}
    return o

def amplify(c, gain):
    """Widens the forward and back swing of both arms in a one-shot clip."""
    P = c.fk()
    for s in "lr":
        d = P[:, BI[f"lowerarm_{s}"]] - P[:, BI[f"upperarm_{s}"]]
        a = np.degrees(np.arctan2(d[:, 2], -d[:, 1]))
        c.rotate_tree(f"upperarm_{s}", rx(-gain * np.clip(a - 10, -60, 60)))
    return c


def smooth_arms(c, sigma):
    L = c.local()
    for b in ("upperarm", "lowerarm", "hand", "pad"):
        for s in "lr":
            i = BI[f"{b}_{s}"]
            L[:, i] = ortho(gaussian_filter1d(L[:, i], sigma, axis=0, mode="nearest"))
    c.set_local(L)
    return c


def throw():
    c = smooth_arms(A.throw(), 1.0)
    t = np.arange(len(c)) / 60
    hd, sk = BI["hand_r"], BI["socket_ball"]
    fwd, thumb = REST["hand_r"]
    palm = REST["palm_r"]
    # The grip in hand space: nose up along the fingers early, across the
    # throwing hand toward the target at release.
    g0 = aim([0, 0, 1.0], [0, 1.0, 0], fwd + 0.4 * thumb, palm)
    i = int(round(c.meta["release"] * 60))
    w1 = aim([0, 0, 1.0], [0, 1.0, 0], [0, 0.2, 1.0], c.W[i, hd] @ palm)
    g1 = c.W[i, hd].T @ w1
    c.W[:, sk] = c.W[:, hd] @ blendm(np.broadcast_to(g0, (len(c), 3, 3)), np.broadcast_to(g1, (len(c), 3, 3)), ss(0.2, 0.5, t))
    keep = c.W[:, sk].copy()
    w = 1 - ss(0.02, 0.24, t)
    A.hold(c, 0.0, w)
    c.W[:, sk] = blendm(keep, c.W[:, sk], w)
    return c


def build():
    print("cycles")
    walk = cycle("16_15", 0.5, 3.0, 0.45, 0.7, maxbob=0.02, head=4, arms_out=7)
    jog = cycle("35_17", 0, 1.4, 0.3, 0.45, lean=5, arms_out=5)
    run = cycle("102_10", 0, 0.8, 0.25, 0.42, lean=8, arms_out=5)
    sprint = cycle("143_01", 0.05, 0.7, 0.25, 0.4, lean=12, head=10, arms_out=5)
    back = cycle("Male2_C7_RunBackwards", 0.8, 2.5, 0.25, 0.45, travel=np.pi, lean=6, sink=0.04, maxbob=0.02)
    enliven(walk, -24, 24, (20, 40), kick=0.03, knee=0.02, twist=4, wide=13, cross=6, curl=12)
    enliven(jog, -40, 35, (85, 100), kick=0.06, knee=0.05, twist=4)
    enliven(run, -55, 45, (80, 105), kick=0.06, knee=0.05, twist=3)
    enliven(sprint, -65, 55, (70, 110), kick=0.16, knee=0.13, twist=6)
    enliven(back, -35, 40, (80, 100), kick=0.06, twist=4, wide=18)
    sh = A.shuffle()
    C = A.stances()
    C.update(walk=walk, jog=jog, run=run, sprint=sprint, backpedal=back, strafe_left=sh, strafe_right=mirrored(sh),
             kick_slide=A.kick_slide(), line_charge=A.line_charge())
    C.update(engage.library())
    C["idle_carry"] = variant(A.idle_loop(A.STAND, busy=0.8), "tuck", 0.012)
    C["run_carry"] = variant(run, "tuck", 0.03)
    C["sprint_carry"] = variant(sprint, "tuck", 0.035)
    C["jog_carry"] = variant(jog, "tuck", 0.025)
    C["backpedal_hold"] = variant(back, "hold", 0.03)
    C["jog_hold"] = variant(jog, "hold", 0.03)
    C["strafe_left_hold"] = variant(C["strafe_left"], "hold", 0.03)
    C["strafe_right_hold"] = variant(C["strafe_right"], "hold", 0.03)
    C.update({"throw": throw(), "catch": A.catch(), "celebrate": smooth_arms(A.celebrate(), 1.5),
              "start": one_shot("143_03", 0.85, 1.95)})
    return {k: (closed(v) if v.meta.get("loop") else v) for k, v in C.items()}

def chest_report(c):
    """Bounces per cycle and rms jerk of the chest in cm per 1/60 s."""
    P = c.fk()[:-1, BI["neck_01"]]
    n = len(P)
    fps = c.meta.get("fps", 30)
    y = P[:, 1]
    peaks = int(((y > np.roll(y, 1)) & (y >= np.roll(y, -1))).sum())
    j = np.roll(P, -1, 0) - 2 * P + np.roll(P, 1, 0)
    j = np.linalg.norm(j, axis=1) * 100 * (fps / 60) ** 2
    return peaks, float(np.sqrt((j ** 2).mean())), float(j.max())

if __name__ == "__main__":
    C = build()
    export.write_clips(sys.argv[1], C)
    for k, c in C.items():
        if c.meta.get("loop") and c.meta.get("speed"):
            print(f"  {k}: {c.meta['speed']} yd/s, chest bounces %d, jerk rms %.3f cm, max %.3f cm" % chest_report(c))
