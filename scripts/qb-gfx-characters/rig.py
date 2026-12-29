"""The one skeleton every player shares, and its reference body."""
import numpy as np
import body as B
from mlib import norm

SOLE = 0.018  # cleat sole under the foot, metres
REF = {"macrodetails/caucasian-male-young": 0.5, "macrodetails/african-male-young": 0.5,
       "macrodetails/universal-male-young-maxmuscle-averageweight": 1.0,
       "macrodetails/proportions/male-young-maxmuscle-averageweight-idealproportions": 0.6,
       "torso/measure-shoulder-dist-incr": 0.4}
BONES = B.BONES
BI = B.BI
PAR = [BI[B.PARENT[b]] if B.PARENT[b] else -1 for b in BONES]


def ref_body():
    V, _ = B.stand(B.morph(REF))
    V[:, 1] += SOLE
    return V


R = ref_body()


def hand_frame(V, s):
    wrist = B.joint(V, f"joint-{s}-hand")
    k2, k5 = B.joint(V, f"joint-{s}-finger-2-1"), B.joint(V, f"joint-{s}-finger-5-1")
    fwd = norm((k2 + k5) / 2 - wrist)
    across = norm(k2 - k5)  # toward the thumb
    palm = norm(np.cross(fwd, across)) * (1 if s == "l" else -1)
    return fwd, norm(np.cross(palm, fwd)) * (1 if s == "l" else -1), palm


def _joints():
    J = {}
    for b in BONES:
        if b in B.base()["rig"]:
            J[b] = B.bone_seg(R, b)[0]
    J["root"] = np.zeros(3)
    for s in "lr":
        J[f"fingers_{s}"] = B.joint(R, f"joint-{s}-finger-3-1")
        J[f"pad_{s}"] = J[f"upperarm_{s}"] + np.array([0, 0.03, 0])
    for b in list(J):
        if b.endswith("_l"):
            o = b[:-2] + "_r"
            m = (J[b] + J[o] * [-1, 1, 1]) / 2
            J[b], J[o] = m, m * [-1, 1, 1]
    # where the football's middle sits in the right hand
    fwd, th, palm = hand_frame(R, "r")
    J["socket_ball"] = J["hand_r"] + fwd * 0.085 + palm * 0.075 + th * 0.02
    return np.array([J[b] for b in BONES])


J = _joints()


def j(n):
    return J[BI[n]]


# Rest directions and roll hints used to retarget motion.
def rest_frames():
    out = {}
    for s, sg in (("l", 1), ("r", -1)):
        sh, el, wr = j(f"upperarm_{s}"), j(f"lowerarm_{s}"), j(f"hand_{s}")
        ua, fa = norm(el - sh), norm(wr - el)
        # elbow hinge: rotating the upper arm direction about it flexes forward
        hinge = norm(np.cross(ua, fa))
        fwd, th, palm = hand_frame(R, s)
        out[f"upperarm_{s}"] = (ua, hinge)
        out[f"lowerarm_{s}"] = (fa, hinge)
        out[f"hand_{s}"] = (fwd, th)
        out[f"fingers_{s}"] = norm(np.cross(fwd, palm))  # positive curl axis
        hp, kn, an, bl = j(f"thigh_{s}"), j(f"calf_{s}"), j(f"foot_{s}"), j(f"ball_{s}")
        out[f"thigh_{s}"] = (norm(kn - hp), np.array([1.0, 0, 0]))
        out[f"calf_{s}"] = (norm(an - kn), np.array([1.0, 0, 0]))
        out[f"foot_{s}"] = (norm(bl - an), np.array([1.0, 0, 0]))
        out[f"palm_{s}"] = palm
    return out


REST = rest_frames()
