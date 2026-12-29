"""Carries a mocap take onto the shared skeleton."""
import numpy as np
from scipy.ndimage import gaussian_filter1d
import rig
from bvh import Take, calibrate
from mlib import norm, aim, rot_axis, blendm, frame, smoothstep as ss
from pose import Clip, BI, NB, REST, BALL_H, hand_neutral, helpers, ortho

UP = np.array([0, 1.0, 0])
MID = (rig.j("thigh_l") + rig.j("thigh_r")) / 2
_cache = {}


def yaw_of(f):
    return np.arctan2(f[..., 0], f[..., 2])


def source(name):
    if name not in _cache:
        _cache[name] = calibrate(Take(name))
    return _cache[name]


def retarget(name, t0=0.0, t1=None, lean_fix=0.0, head_fix=0.0):
    t = source(name)
    a, b = int(t0 / t.dt), (int(t1 / t.dt) if t1 else t.n)
    sl = slice(a, b)
    p = lambda n: t.p(n)[sl]
    dR = lambda n: t.dR(n)[sl]
    F = len(p("Hips"))
    W = np.tile(np.eye(3), (F, NB, 1, 1))
    sm = lambda x, s=0.025: gaussian_filter1d(x, max(s / t.dt, 0.5), axis=0, mode="nearest")

    # Trunk orientation comes from joint positions, which do not depend on
    # how each subject stood in the calibration pose.
    hipmid = (p("LeftUpLeg") + p("RightUpLeg")) / 2
    shmid = (p("LeftArm") + p("RightArm")) / 2
    hips = norm(p("LeftUpLeg") - p("RightUpLeg"))
    shs = norm(p("LeftArm") - p("RightArm"))
    up1 = sm(norm(shmid - p("LowerBack" if t.cmu else "ToSpine")))
    dst0 = rig.j("upperarm_l") * [0, 1, 1] - MID
    bias = np.radians(lean_fix)

    def trunk(up, lat, extra=0.0):
        Fr = frame(up, lat)  # cols: up, side, up x side
        R = Fr @ np.swapaxes(frame(dst0, [1, 0, 0.0]), -1, -2)
        return R @ rot_axis([1, 0, 0], bias + extra)

    whole = sm(norm(shmid - hipmid))
    pel = trunk(norm(whole * 0.7 + sm(dR("Hips") @ UP) * 0.3), hips)
    ch = trunk(norm(whole * 0.6 + up1 * 0.4), shs)
    W[:, BI["pelvis"]] = pel
    W[:, BI["spine_01"]] = blendm(pel, ch, 0.35)
    W[:, BI["spine_02"]] = blendm(pel, ch, 0.7)
    W[:, BI["spine_03"]] = ch
    hd = ortho(sm(dR("Head"))) @ rot_axis([1, 0, 0], np.radians(head_fix))
    W[:, BI["head"]] = hd
    W[:, BI["neck_01"]] = blendm(ch, hd, 0.5)
    pos = hipmid - W[:, 1] @ (MID - rig.j("pelvis"))
    c = Clip(W, pos)
    W = c.W
    for s, S, sg in (("l", "Left", 1), ("r", "Right", -1)):
        W[:, BI[f"clavicle_{s}"]] = ch
        a_, e, h = p(f"{S}Arm"), p(f"{S}ForeArm"), p(f"{S}Hand")
        u, f = norm(e - a_), norm(h - e)
        cr = np.cross(u, f)
        bend = np.linalg.norm(cr, axis=1, keepdims=True)
        fwd = ch @ np.array([0, 0, 1.0])
        fb = norm(np.cross(u, fwd))
        hinge = norm(sm(cr + fb * 0.3 * (1 - ss(0.1, 0.45, bend)), 0.035))
        W[:, BI[f"upperarm_{s}"]] = aim(*REST[f"upperarm_{s}"], u, hinge)
        laR = aim(*REST[f"lowerarm_{s}"], f, hinge)
        W[:, BI[f"lowerarm_{s}"]] = laR
        hR = hand_neutral(s, f, hinge, laR)
        W[:, BI[f"hand_{s}"]] = hR
        W[:, BI[f"fingers_{s}"]] = hR @ rot_axis(REST[f"fingers_{s}"], np.radians(10))

        hp, kn, an, toe = p(f"{S}UpLeg"), p(f"{S}Leg"), p(f"{S}Foot"), p(f"{S}ToeBase")
        u, f = norm(kn - hp), norm(an - kn)
        ax = norm(an - hp)
        k = kn - hp
        kp = k - ax * (k * ax).sum(1, keepdims=True)
        kmag = np.linalg.norm(kp, axis=1, keepdims=True)
        fd = norm(toe - an)
        hinge = norm(sm(np.cross(kp, ax) / 0.08 + hips * 0.25 * (1 - ss(0.02, 0.1, kmag)) + np.cross(fd, ax) * 0.1, 0.03))
        W[:, BI[f"thigh_{s}"]] = aim(*REST[f"thigh_{s}"], u, hinge)
        W[:, BI[f"calf_{s}"]] = aim(*REST[f"calf_{s}"], f, hinge)

    # foot pitch: the planted source foot has its own slope
    allf = []
    for S in ("Left", "Right"):
        an, toe = t.p(f"{S}Foot"), t.p(f"{S}ToeBase")
        d = norm(toe - an)
        sp = np.linalg.norm(np.gradient(toe, t.dt, axis=0), axis=1)
        h = 0.5 * (an[:, 1] + toe[:, 1])
        score = (h - np.percentile(h, 3)) * 10 + sp
        sel = score <= np.percentile(score, 12)
        allf.append(np.degrees(np.arcsin(np.clip(-d[sel, 1], -1, 1))))
    src_pitch = np.median(np.concatenate(allf))
    r0 = REST["foot_l"][0]
    dst_pitch = np.degrees(np.arcsin(-r0[1]))
    for s, S, sg in (("l", "Left", 1), ("r", "Right", -1)):
        fd = norm(p(f"{S}ToeBase") - p(f"{S}Foot"))
        lat = W[:, BI[f"calf_{s}"]] @ REST[f"calf_{s}"][1]
        side = norm(np.cross(fd, np.cross(lat, fd)))
        rest_flat = np.array([0, r0[1], np.hypot(r0[0], r0[2])])
        R = aim(rest_flat, [1, 0, 0], fd, side) @ rot_axis([1, 0, 0], np.radians(dst_pitch - src_pitch))
        W[:, BI[f"foot_{s}"]] = R
        W[:, BI[f"ball_{s}"]] = R
    P = c.fk()
    low = np.minimum(P[:, BI["ball_l"], 1], P[:, BI["ball_r"], 1])
    c.pos[:, 1] -= np.percentile(low, 4) - BALL_H
    helpers(c)
    c.dt = t.dt
    return c


def feet_fix(c, wrap_sigma=None):
    """Toes stay on top of the ground."""
    P = c.fk()
    for s in "lr":
        ft, bl = BI[f"foot_{s}"], BI[f"ball_{s}"]
        R = c.W[:, ft].copy()
        f = R @ np.array([0, 0, 1.0])
        near = 1 - ss(0.0, 0.09, P[:, bl, 1] - BALL_H)
        flat = rot_axis(UP, yaw_of(f))
        down = ss(-0.05, 0.25, -f[:, 1])
        k = near * down
        if wrap_sigma:
            k = gaussian_filter1d(k, wrap_sigma, mode="wrap")
        c.W[:, bl] = blendm(R, flat, np.minimum(k, 1))


def stabilize_head(c, pitch=8.0, keep=0.25, look=None):
    """Head looks where the chest faces on average, with a fraction of the captured motion kept."""
    ch, hd = c.W[:, BI["spine_03"]], c.W[:, BI["head"]]
    yaw = yaw_of(ch @ np.array([0, 0, 1.0])) if look is None else look
    tgt = rot_axis(UP, yaw) @ rot_axis([1, 0, 0], np.radians(pitch))
    H = blendm(np.broadcast_to(tgt, hd.shape), hd, keep)
    c.W[:, BI["head"]] = H
    c.W[:, BI["neck_01"]] = blendm(ch, H, 0.45)
