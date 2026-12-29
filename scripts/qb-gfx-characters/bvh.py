"""BVH reader with forward kinematics in Y-up space."""
import os
import numpy as np
from mlib import SRC, rot_axis

AX = {"X": (1, 0, 0), "Y": (0, 1, 0), "Z": (0, 0, 1)}


class Take:
    def __init__(self, name, step=None):
        path = f"{SRC}/accad/{name}.bvh" if name.startswith("Male") else f"{SRC}/bvh/{name}.bvh"
        txt = open(path).read()
        head, mot = txt.split("MOTION")
        tok = head.split()
        self.names, self.par, off, chans = [], [], [], []
        stack, i, nc = [], 0, 0
        while i < len(tok):
            t = tok[i]
            if t in ("ROOT", "JOINT", "End"):
                n = tok[i + 1] if t != "End" else self.names[stack[-1]] + ".end"
                self.names.append(n)
                self.par.append(stack[-1] if stack else -1)
                off.append([0, 0, 0])
                chans.append([])
                stack.append(len(self.names) - 1)
                i += 3
                continue
            if t == "}":
                stack.pop()
            elif t == "OFFSET":
                off[stack[-1]] = [float(x) for x in tok[i + 1:i + 4]]
                i += 3
            elif t == "CHANNELS":
                k = int(tok[i + 1])
                chans[stack[-1]] = [(c, nc + q) for q, c in enumerate(tok[i + 2:i + 2 + k])]
                nc += k
                i += 1 + k
            i += 1
        lines = mot.strip().splitlines()
        nf = int(lines[0].split()[1])
        dt = float(lines[1].split()[2])
        data = np.array(" ".join(lines[2:]).split(), float).reshape(nf, nc)
        self.name = name
        self.idx = {n: k for k, n in enumerate(self.names)}
        off = np.array(off)
        self.cmu = not name.startswith("Male")
        keep = np.arange(nf)
        if self.cmu and dt < 0.012:
            keep = np.concatenate([[0], np.arange(1, nf, 2)])
            dt *= 2
        data = data[keep]
        F, Jn = len(data), len(self.names)
        R, P = np.zeros((F, Jn, 3, 3)), np.zeros((F, Jn, 3))
        for k in range(Jn):
            L = np.tile(np.eye(3), (F, 1, 1))
            T = np.tile(off[k], (F, 1))
            for c, q in chans[k]:
                if c.endswith("position"):
                    T[:, "XYZ".index(c[0])] = data[:, q]
                else:
                    L = L @ rot_axis(AX[c[0]], np.radians(data[:, q]))
            p = self.par[k]
            if p < 0:
                R[:, k], P[:, k] = L, T
            else:
                R[:, k] = R[:, p] @ L
                P[:, k] = P[:, p] + (R[:, p] @ T[..., None])[..., 0]
        if self.cmu:
            self.R0, self.P0 = R[0], P[0]
            R, P = R[1:], P[1:]
        else:
            # ACCAD rest offsets are not a clean T pose; calibrate() fixes that
            P0 = off.copy()
            P0[0] = 0
            for k in range(1, Jn):
                P0[k] += P0[self.par[k]]
            self.R0, self.P0 = np.tile(np.eye(3), (Jn, 1, 1)), P0
        leg = np.linalg.norm(self.P0[self.idx["LeftLeg"]] - self.P0[self.idx["LeftUpLeg"]]) + \
            np.linalg.norm(self.P0[self.idx["LeftFoot"]] - self.P0[self.idx["LeftLeg"]])
        scale = 0.92 / leg
        self.P, self.P0, self.R, self.dt = P * scale, self.P0 * scale, R, dt
        self.n = len(self.P)

    def p(self, n):
        return self.P[:, self.idx[n]]

    def dR(self, n):
        k = self.idx[n]
        return self.R[:, k] @ self.R0[k].T


_cal = {}


def calibrate(t):
    """Rotation that stands each source joint upright and facing +Z."""
    if t.cmu:
        X = t.P0[t.idx["LeftUpLeg"]] - t.P0[t.idx["RightUpLeg"]]
        R, P = t.R0, t.P0
    else:
        who = t.name[:5]
        if who not in _cal:
            ref = Take({"Male1": "Male1_C01_StandToRun", "Male2": "Male2_C1_StandToRun"}[who])
            _cal[who] = (ref.R[2], ref.P[2])
        R, P = _cal[who]
        X = P[t.idx["LeftUpLeg"]] - P[t.idx["RightUpLeg"]]
    X = X * [1, 0, 1]
    X /= np.linalg.norm(X)
    C = np.stack([X, [0, 1, 0], np.cross(X, [0, 1, 0])])
    t.cal = C @ R
    t.dR = lambda n: t.R[:, t.idx[n]] @ np.swapaxes(t.cal[t.idx[n]], -1, -2)
    return t
