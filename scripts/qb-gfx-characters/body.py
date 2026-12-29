"""Loads the CC0 MakeHuman hm08 base mesh, applies build targets and fits
every build onto one shared skeleton."""
import gzip
import json
import os
import numpy as np
from scipy.spatial import cKDTree
from mlib import SRC, norm, rot_axis, between

MH = os.path.join(SRC, "mpfb2/src/mpfb/data")
SYS = os.path.join(SRC, "mhsys")

FINGERS = ["index", "middle", "ring", "pinky"]
BONES = ["root", "pelvis", "spine_01", "spine_02", "spine_03", "neck_01", "head"]
PARENT = {"root": None, "pelvis": "root", "spine_01": "pelvis", "spine_02": "spine_01",
          "spine_03": "spine_02", "neck_01": "spine_03", "head": "neck_01"}
for s in "lr":
    chain = [("clavicle", "spine_03"), ("upperarm", "clavicle"), ("lowerarm", "upperarm"),
             ("hand", "lowerarm"), ("fingers", "hand"),
             ("thigh", "pelvis"), ("calf", "thigh"), ("foot", "calf"), ("ball", "foot"),
             ("pad", "clavicle")]
    for b, p in chain:
        BONES.append(f"{b}_{s}")
        PARENT[f"{b}_{s}"] = p if p in ("spine_03", "pelvis") else f"{p}_{s}"
BONES.append("socket_ball")
PARENT["socket_ball"] = "hand_r"
BI = {b: i for i, b in enumerate(BONES)}
HEIGHT = 1.88  # barefoot height of the shared skeleton, metres


def read_obj(path):
    V, T, F, FT, G = [], [], [], [], []
    g = ""
    for line in open(path, encoding="utf8", errors="ignore"):
        if line.startswith("v "):
            V.append([float(x) for x in line.split()[1:4]])
        elif line.startswith("vt "):
            T.append([float(x) for x in line.split()[1:3]])
        elif line.startswith("g "):
            g = line[2:].strip()
        elif line.startswith("f "):
            p = [c.split("/") for c in line.split()[1:]]
            vi = [int(c[0]) - 1 for c in p]
            ti = [int(c[1]) - 1 if len(c) > 1 and c[1] else 0 for c in p]
            for k in range(1, len(p) - 1):
                F.append([vi[0], vi[k], vi[k + 1]])
                FT.append([ti[0], ti[k], ti[k + 1]])
                G.append(g)
    return np.array(V), np.array(T), np.array(F), np.array(FT), np.array(G)


_cache = {}


def base():
    if "base" not in _cache:
        V, T, F, FT, G = read_obj(f"{MH}/3dobjs/base.obj")
        groups = {}
        for k, rr in json.load(open(f"{MH}/mesh_metadata/basemesh_vertex_groups.json")).items():
            groups[k] = np.concatenate([np.arange(a, b + 1) for a, b in rr])
        rig = json.load(open(f"{MH}/rigs/standard/rig.game_engine.json"))
        w = json.load(open(f"{MH}/rigs/standard/weights.game_engine.json"))["weights"]
        names = [n for n in w if w[n]]
        W = np.zeros((len(V), len(names)))
        for i, n in enumerate(names):
            a = np.array(w[n])
            W[a[:, 0].astype(int), i] = a[:, 1]
        _cache["base"] = dict(V=V, T=T, F=F, FT=FT, G=G, groups=groups, rig=rig, wn=names, W=W)
    return _cache["base"]


def target(name):
    if name not in _cache:
        rows = [l.split() for l in gzip.open(f"{MH}/targets/{name}.target.gz", "rt") if l.strip() and l[0] != "#"]
        a = np.array(rows, float)
        _cache[name] = (a[:, 0].astype(int), a[:, 1:])
    return _cache[name]


def morph(targets):
    V = base()["V"].copy()
    for n, w in targets.items():
        names = [n.replace("{s}", "l"), n.replace("{s}", "r")] if "{s}" in n else [n]
        for m in names:
            i, d = target(m)
            V[i] += d * w
    return V


def joint(V, g):
    return V[base()["groups"][g]].mean(0)


def bone_seg(V, n):
    r = base()["rig"][n]
    pt = lambda e: joint(V, e["cube_name"]) if "cube_name" in e else V[e["vertex_indices"]].mean(0)
    return pt(r["head"]), pt(r["tail"])


def stand(V, height=HEIGHT):
    """Metres, soles on y=0, scaled to `height`."""
    body = V[base()["groups"]["body"]]
    lo, hi = body[:, 1].min(), body[:, 1].max()
    s = height / (hi - lo)
    V = V * s
    V[:, 1] -= lo * s
    V[:, 2] -= joint(V, "joint-pelvis")[2]
    return V, s


def refit(V, R):
    """Moves a morphed body onto the reference skeleton, keeping its girth."""
    b = base()
    out = np.zeros_like(V)
    W = b["W"]
    tot = W.sum(1)
    for i, n in enumerate(b["wn"]):
        h0, t0 = bone_seg(V, n)
        h1, t1 = bone_seg(R, n)
        d0, d1 = t0 - h0, t1 - h1
        L0, L1 = np.linalg.norm(d0), np.linalg.norm(d1)
        Rm = between(d0, d1) if n not in ("pelvis", "head", "spine_01") else np.eye(3)
        u = norm(d0)
        m = W[:, i] > 0
        p = V[m] - h0
        along = (p @ u)[:, None]
        p = p + along * u * (L1 / L0 - 1) if L0 > 0.05 else p
        out[m] += (p @ Rm.T + h1) * W[m, i, None]
    out /= np.maximum(tot, 1e-9)[:, None]
    miss = tot < 1e-6
    if miss.any():
        idx = np.where(~miss)[0]
        _, j = cKDTree(R[idx]).query(R[miss])
        out[miss] = R[miss] + (out[idx[j]] - R[idx[j]])
    return out


def curl_fingers(V, deg=(28, 38, 25)):
    """Bakes a relaxed curl into the fingers."""
    b = base()
    W, wn = b["W"], b["wn"]
    col = {n: i for i, n in enumerate(wn)}
    acc = np.zeros_like(V)
    used = np.zeros(len(V))
    for s, sg in (("l", 1), ("r", -1)):
        wrist = joint(V, f"joint-{s}-hand")
        k2 = joint(V, f"joint-{s}-finger-2-1")
        k5 = joint(V, f"joint-{s}-finger-5-1")
        across = norm(k2 - k5)
        fwd = norm((k2 + k5) / 2 - wrist)
        palm = norm(np.cross(fwd, across)) * sg  # palm side
        for fi, f in enumerate(FINGERS + ["thumb"]):
            M = np.eye(3)
            t = np.zeros(3)
            angs = [d + fi * 5 for d in deg] if f != "thumb" else [4, 12, 14]
            for j in range(3):
                n = f"{f}_0{j+1}_{s}"
                h, tl = bone_seg(V, n)
                d = norm(tl - h)
                ax = norm(np.cross(d, palm))
                Rj = rot_axis(ax, np.radians(angs[j]))
                # compose in rest space: x' = M (Rj (x-h) + h) + t
                t = M @ (h - Rj @ h) + t
                M = M @ Rj
                w = W[:, col[n]]
                acc += (V @ M.T + t) * w[:, None]
                used += w
    return V * (1 - used[:, None]) + acc


def shared_weights():
    b = base()
    W = np.zeros((len(b["V"]), len(BONES)))
    for i, n in enumerate(b["wn"]):
        f, s = n.split("_")[0], n[-1]
        m = f"fingers_{s}" if f in FINGERS else f"hand_{s}" if f == "thumb" else n
        W[:, BI[m]] += b["W"][:, i]
    return W / np.maximum(W.sum(1, keepdims=True), 1e-9)


def read_mhclo(path, V):
    """Fits a MakeHuman proxy/clothes mesh onto base vertices V (decimetres)."""
    sc = np.ones(3)
    inv = False
    rows = []
    obj = None
    for line in open(path, encoding="utf8"):
        if line.startswith("#"):
            continue
        p = line.split()
        if not p:
            continue
        if p[0] == "obj_file":
            obj = p[1]
        elif p[0] in ("x_scale", "y_scale", "z_scale"):
            ax = "xyz".index(p[0][0])
            sc[ax] = abs(V[int(p[1]), ax] - V[int(p[2]), ax]) / float(p[3])
        elif p[0] == "verts":
            inv = True
        elif p[0] == "delete_verts":
            break
        elif inv and (p[0][0].isdigit()):
            if len(p) == 1:
                rows.append(([int(p[0])] * 3, [1, 0, 0], [0, 0, 0]))
            elif len(p) >= 9:
                rows.append(([int(x) for x in p[:3]], [float(x) for x in p[3:6]], [float(x) for x in p[6:9]]))
    I = np.array([r[0] for r in rows])
    Wt = np.array([r[1] for r in rows], float)
    O = np.array([r[2] for r in rows], float) * sc
    P = (V[I] * Wt[..., None]).sum(1) + O
    _, T, F, FT, _ = read_obj(os.path.join(os.path.dirname(path), obj))
    return P, T, F, FT, I, Wt
