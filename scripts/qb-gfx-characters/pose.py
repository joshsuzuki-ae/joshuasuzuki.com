"""Poses on the shared skeleton: world rotations per bone plus the pelvis
position, forward kinematics, two-bone IK and key poses."""
import numpy as np
import rig
from mlib import norm, aim, between, rot_axis, rx, ry, rz, mat2quat, quat2mat, slerp, blendm

J, BI, PAR, BONES = rig.J, rig.BI, rig.PAR, rig.BONES
NB = len(BONES)
REST = rig.REST
LEN = lambda a, b: np.linalg.norm(rig.j(a) - rig.j(b))
ANKLE_H = rig.j("foot_l")[1]
BALL_H = rig.j("ball_l")[1]


class Clip:
    """W: (F, NB, 3, 3) rotations in model space. root: (F, 3) pelvis."""

    def __init__(self, W, pos):
        self.W, self.pos = np.array(W, float), np.array(pos, float)
        self.meta = {}
        self.ball = None  # optional (F, 3) model-space offset added to socket_ball

    def __len__(self):
        return len(self.pos)

    def copy(self):
        c = Clip(self.W, self.pos)
        c.meta = dict(self.meta)
        c.ball = None if self.ball is None else self.ball.copy()
        return c

    def take(self, i):
        c = Clip(self.W[i], self.pos[i])
        c.meta = dict(self.meta)
        c.ball = None if self.ball is None else self.ball[i]
        return c

    def fk(self):
        P = np.zeros(self.W.shape[:2] + (3,))
        P[:, 1] = self.pos
        for b in range(2, NB):
            p = PAR[b]
            P[:, b] = P[:, p] + (self.W[:, p] @ (J[b] - J[p]))
        if self.ball is not None:
            P[:, BI["socket_ball"]] += self.ball
        return P

    def local(self):
        L = self.W.copy()
        for b in range(2, NB):
            L[:, b] = np.swapaxes(self.W[:, PAR[b]], -1, -2) @ self.W[:, b]
        return L

    def set_local(self, L):
        self.W = L.copy()
        for b in range(2, NB):
            self.W[:, b] = self.W[:, PAR[b]] @ L[:, b]

    def rotate_tree(self, bone, R):
        """Rotates a bone and all below it in model space."""
        i = BI[bone]
        mark = [False] * NB
        mark[i] = True
        for b in range(i, NB):
            mark[b] = mark[b] or (PAR[b] >= 0 and mark[PAR[b]])
            if mark[b]:
                self.W[:, b] = R @ self.W[:, b]

    def transformed(self, yaw, origin):
        """Rotates by yaw (rad, about +Y) after subtracting origin."""
        R = rot_axis([0, 1, 0], yaw)
        o = np.array(origin) * [1, 0, 1]
        c = Clip(R @ self.W, (self.pos - o) @ R.T)
        c.W[:, 0] = np.eye(3)
        return c

    def mirror(self):
        M = np.diag([-1.0, 1, 1])
        sw = [BI[b[:-2] + ("_r" if b.endswith("_l") else "_l")] if b[-2:] in ("_l", "_r") else i for i, b in enumerate(BONES)]
        W = M @ self.W[:, sw] @ M
        W[:, BI["socket_ball"]] = W[:, BI["hand_r"]]
        c = Clip(W, self.pos * [-1, 1, 1])
        c.meta = dict(self.meta)
        return c


def ik2(a, t, l1, l2, pole):
    """Middle joint for a two-bone chain from a to target t."""
    d = t - a
    dist = np.linalg.norm(d, axis=-1, keepdims=True)
    u = d / np.maximum(dist, 1e-9)
    dist = np.clip(dist, abs(l1 - l2) + 1e-4, (l1 + l2) * 0.9995)
    x = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist)
    h = np.sqrt(np.maximum(l1 * l1 - x * x, 0))
    n = norm(pole - u * (pole * u).sum(-1, keepdims=True))
    return a + u * x + n * h, a + u * dist, n, u


def set_leg(c, s, target, footR=None, pole=None, ballR=None):
    P = c.fk()
    th, ca, ft, bl = (BI[f"{b}_{s}"] for b in ("thigh", "calf", "foot", "ball"))
    hip = P[:, th]
    if pole is None:
        u0 = norm(P[:, ft] - hip)
        k = P[:, ca] - hip
        pole = (k - u0 * (k * u0).sum(-1, keepdims=True)) + 0.03 * np.cross(u0, c.W[:, th] @ REST[f"thigh_{s}"][1])
    footR = c.W[:, ft].copy() if footR is None else footR
    ballR = c.W[:, bl].copy() if ballR is None else ballR
    kn, an, n, u = ik2(hip, target, LEN(f"thigh_{s}", f"calf_{s}"), LEN(f"calf_{s}", f"foot_{s}"), pole)
    hinge = np.cross(n, u)
    c.W[:, th] = aim(*REST[f"thigh_{s}"], kn - hip, hinge)
    c.W[:, ca] = aim(*REST[f"calf_{s}"], an - kn, hinge)
    c.W[:, ft], c.W[:, bl] = footR, ballR


def set_arm(c, s, target, pole, hand=None, curl=10.0, w=1.0):
    """target: wrist position. hand: (forward, thumb) directions in model space."""
    P = c.fk()
    ua, la, hd, fg = (BI[f"{b}_{s}"] for b in ("upperarm", "lowerarm", "hand", "fingers"))
    sh = P[:, ua]
    el, wr, n, u = ik2(sh, target, LEN(f"upperarm_{s}", f"lowerarm_{s}"), LEN(f"lowerarm_{s}", f"hand_{s}"), pole)
    hinge = np.cross(n, u)
    new = {ua: aim(*REST[f"upperarm_{s}"], el - sh, hinge)}
    fa = norm(wr - el)
    laR = aim(*REST[f"lowerarm_{s}"], fa, hinge)
    if hand is None:
        hR = hand_neutral(s, fa, hinge, laR)
    else:
        hR = aim(*REST[f"hand_{s}"], *hand)
        laR = share_twist(s, laR, hR, fa)
    new[la], new[hd] = laR, hR
    new[fg] = hR @ rot_axis(REST[f"fingers_{s}"], np.radians(curl))
    for b, R in new.items():
        c.W[:, b] = R if np.all(np.asarray(w) == 1) else blendm(c.W[:, b], np.broadcast_to(R, c.W[:, b].shape), w)
    if s == "r":
        c.W[:, BI["socket_ball"]] = c.W[:, hd]


def hand_neutral(s, fa, hinge, laR):
    """Thumb points the way the elbow flexes, which is how it bends forward."""
    thumb = np.cross(hinge, fa)
    return aim(*REST[f"hand_{s}"], fa, thumb)


def share_twist(s, laR, hR, fa, k=0.5):
    """Turns the forearm part of the way toward the hand's roll."""
    r0 = (laR @ REST[f"hand_{s}"][1])
    r1 = (hR @ REST[f"hand_{s}"][1])
    r0 = norm(r0 - fa * (r0 * fa).sum(-1, keepdims=True))
    r1 = norm(r1 - fa * (r1 * fa).sum(-1, keepdims=True))
    ang = np.arctan2((np.cross(r0, r1) * fa).sum(-1), (r0 * r1).sum(-1))
    return rot_axis(fa, np.clip(ang, -1.6, 1.6) * k) @ laR


def helpers(c):
    """Shoulder pads follow part of the upper arm's lift."""
    for s in "lr":
        cl, ua, pd = BI[f"clavicle_{s}"], BI[f"upperarm_{s}"], BI[f"pad_{s}"]
        d0 = REST[f"upperarm_{s}"][0]
        cur = (np.swapaxes(c.W[:, cl], -1, -2) @ c.W[:, ua]) @ d0
        R = blendm(np.broadcast_to(np.eye(3), c.W[:, cl].shape), between(np.broadcast_to(d0, cur.shape), cur), 0.45)
        c.W[:, pd] = c.W[:, cl] @ R
    c.W[:, BI["socket_ball"]] = c.W[:, BI["hand_r"]]
    c.W[:, 0] = np.eye(3)


def resample(c, times, dt):
    f = np.clip(np.asarray(times) / dt, 0, len(c) - 1.000001)
    i = np.floor(f).astype(int)
    k = f - i
    q = mat2quat(c.W[i.min():i.max() + 2])
    o = i.min()
    qq = slerp(q[i - o], q[i - o + 1], np.broadcast_to(k[:, None], (len(k), NB)))
    out = Clip(quat2mat(qq), c.pos[i] * (1 - k[:, None]) + c.pos[i + 1] * k[:, None])
    out.meta = dict(c.meta)
    return out


def key_pose(spec, F=1):
    """An authored pose. Angles in degrees, positions in metres in model
    space (+X left, +Y up, +Z forward)."""
    g = lambda k, d=0.0: np.broadcast_to(np.asarray(spec.get(k, d), float), (F,) + np.shape(d))
    W = np.tile(np.eye(3), (F, NB, 1, 1))
    c = Clip(W, g("pos", (0, 1.0, 0)))
    W = c.W
    yaw, pitch, roll, twist = g("yaw"), g("pitch"), g("roll"), g("twist")
    side, hipy = g("side"), g("hipyaw")
    pf = g("pelvis_share", 0.45)
    base = ry(yaw)
    W[:, BI["pelvis"]] = base @ ry(hipy) @ rx(pitch * pf) @ rz(roll)
    for b, k in (("spine_01", 0.35), ("spine_02", 0.7), ("spine_03", 1.0)):
        W[:, BI[b]] = base @ ry(hipy + twist * k) @ rx(pitch * (pf + (1.15 - pf) * k)) @ rz(roll + side * k)
    ch = W[:, BI["spine_03"]]
    look = ry((g("look_yaw") if "look_yaw" in spec else yaw)) @ rx(g("look_pitch"))
    W[:, BI["neck_01"]] = blendm(ch, look, 0.45)
    W[:, BI["head"]] = look
    for s, sg in (("l", 1), ("r", -1)):
        c.W[:, BI[f"clavicle_{s}"]] = ch @ rz(sg * g(f"shrug_{s}")) @ ry(-sg * g(f"reach_{s}"))
    for s, sg in (("l", 1), ("r", -1)):
        fp = g(f"foot_{s}", (sg * 0.13, 0, 0))
        fy = g(f"fyaw_{s}", sg * 8)
        heel = g(f"heel_{s}")
        ballR = ry(fy)
        fR = ballR @ rx(heel)
        off = fR @ (rig.j(f"foot_{s}") - rig.j(f"ball_{s}"))
        ank = fp * [1, 0, 1] + np.array([0, BALL_H, 0]) + off + fp * [0, 1, 0]
        pole = ballR @ np.array([sg * 0.15, 0, 1.0]) if f"kpole_{s}" not in spec else g(f"kpole_{s}", (0, 0, 1))
        set_leg(c, s, ank, fR, pole, ballR)
    chest = c.fk()[:, BI["spine_03"]]
    for s, sg in (("l", 1), ("r", -1)):
        # hands given in chest space relative to spine_03 unless "hworld_" given
        if f"hworld_{s}" in spec:
            tgt = g(f"hworld_{s}", (0, 0, 0))
        elif f"sh_{s}" in spec:
            tgt = c.fk()[:, BI[f"upperarm_{s}"]] + (ch @ g(f"sh_{s}", (0, 0, 0))[..., None])[..., 0]
        else:
            tgt = chest + (ch @ g(f"hand_{s}", (sg * 0.26, -0.28, 0.06))[..., None])[..., 0]
        pole = (ch @ g(f"pole_{s}", (sg * 0.4, -0.3, -1))[..., None])[..., 0]
        hand = None
        if f"hpalm_{s}" in spec:
            d = (ch @ g(f"hdir_{s}", (0, 0, 1))[..., None])[..., 0]
            pm = (ch @ g(f"hpalm_{s}", (0, 1, 0))[..., None])[..., 0]
            hand = (d, np.cross(pm, d) * sg)
        elif f"hdir_{s}" in spec:
            hand = ((ch @ g(f"hdir_{s}", (0, 0, 1))[..., None])[..., 0], (ch @ g(f"hthumb_{s}", (0, 1, 0))[..., None])[..., 0])
        set_arm(c, s, tgt, pole, hand, g(f"curl_{s}"))
    helpers(c)
    return c


def fourier(X, k):
    """Keeps the first k harmonics of a periodic signal along axis 0."""
    F = np.fft.rfft(X, axis=0)
    F[k + 1:] = 0
    return np.fft.irfft(F, len(X), axis=0)


def ortho(M):
    U, _, Vt = np.linalg.svd(M)
    return U @ Vt


def concat(clips):
    return Clip(np.concatenate([c.W for c in clips]), np.concatenate([c.pos for c in clips]))


def arms(c, spec, w=1.0, sides="lr", offset=None):
    """Sets the arms of an existing clip from chest-space keys."""
    ch = c.W[:, BI["spine_03"]]
    chest = c.fk()[:, BI["spine_03"]]
    to = lambda v: ch @ np.asarray(v, float) if np.ndim(v) == 1 else (ch @ np.asarray(v)[..., None])[..., 0]
    for s, sg in (("l", 1), ("r", -1)):
        if s not in sides or f"hand_{s}" not in spec:
            continue
        h = np.broadcast_to(np.asarray(spec[f"hand_{s}"], float), (len(c), 3))
        if offset is not None:
            h = h + offset
        d, pm = to(spec[f"hdir_{s}"]), to(spec[f"hpalm_{s}"])
        set_arm(c, s, chest + to(h), to(spec[f"pole_{s}"]), (d, np.cross(pm, d) * sg), spec.get(f"curl_{s}", 0.0), w)
    helpers(c)
    return c


def place_ball(c, where, w):
    c.ball = None
    c.ball = (where - c.fk()[:, BI["socket_ball"]]) * np.asarray(w)[:, None]
    return c


def grip(c, s, center, axis, outward, along, pole, w=1.0, curl=-6.0, depth=0.07):
    """Wraps a hand around a football at `center` (chest space).
    outward: direction from the ball's middle to the palm. along: finger direction."""
    ch = c.W[:, BI["spine_03"]]
    chest = c.fk()[:, BI["spine_03"]]
    sg = 1 if s == "l" else -1
    to = lambda v: (ch @ np.broadcast_to(np.asarray(v, float), (len(c), 3))[..., None])[..., 0]
    ax = norm(to(axis))
    out = to(outward)
    out = norm(out - ax * (out * ax).sum(1, keepdims=True) * 0.8)
    d = norm(to(along))
    d = norm(d - out * (d * out).sum(1, keepdims=True))
    wrist = chest + to(center) + out * depth - d * 0.09
    set_arm(c, s, wrist, to(pole), (d, np.cross(-out, d) * sg), curl, w)
    if s == "r":
        c.W[:, BI["socket_ball"]] = aim([0, 0, 1.0], [0, 1.0, 0], ax, -out)
        place_ball(c, chest + to(center), np.broadcast_to(w, (len(c),)))
    return c
