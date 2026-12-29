"""Unwraps the clothes and gear into one atlas and bakes fabric detail and
ambient occlusion into neutral maps, so material colours can still tint them."""
import json
import os
import subprocess
import tempfile
import numpy as np
import xatlas
from PIL import Image
from scipy.ndimage import distance_transform_edt, gaussian_filter
from scipy.spatial import cKDTree
import cloth
import gear
import rig
import shape
from mesh import Mesh, carve, inside, merge
from mlib import norm, smoothstep as ss, lerp, fbm, vnoise

HERE = os.path.dirname(os.path.abspath(__file__))
SKIN = ("skin", "eyes", "brows")
GROUPS = [("jersey", "trim", "trim2"), ("pants", "pants_trim"), ("socks", "socks_low"),
          ("helmet", "helmet_stripe", "helmet_stripe2")]
ROUGH = {"jersey": 0.74, "trim": 0.72, "trim2": 0.7, "pants": 0.5, "pants_trim": 0.5, "belt": 0.7, "socks": 0.88,
         "socks_low": 0.88, "sleeves": 0.6, "gloves": 0.55, "tape": 0.85, "helmet": 0.26, "helmet_stripe": 0.3,
         "helmet_stripe2": 0.3, "facemask": 0.38, "hardware": 0.55, "cleats": 0.55, "sole": 0.55, "metal": 0.35}
ANK = rig.j("foot_l")


# ------------------------------------------------------------------ reduction
def simplify(jobs):
    """jobs: [(Mesh, ratio, error, flags, locked vertices)] -> new index arrays."""
    with tempfile.TemporaryDirectory() as d:
        spec = []
        for i, (m, ratio, err, flags, lock) in enumerate(jobs):
            p = f"{d}/{i}"
            m.V.astype("f4").tofile(p + ".v")
            m.F.astype("u4").tofile(p + ".i")
            j = {"pos": p + ".v", "idx": p + ".i", "out": p + ".o", "ratio": ratio, "error": err, "flags": flags}
            at = [m.A["N"]] + ([m.A["UV"]] if "UV" in m.A else [])
            np.concatenate(at, 1).astype("f4").tofile(p + ".a")
            j.update(attr=p + ".a", weights=[0.4] * 3 + ([4.0, 4.0] if "UV" in m.A else []))
            (np.zeros(len(m.V)) if lock is None else lock).astype("u1").tofile(p + ".l")
            j["lock"] = p + ".l"
            spec.append(j)
        json.dump(spec, open(f"{d}/job.json", "w"))
        subprocess.run(["node", f"{HERE}/simplify.mjs", f"{d}/job.json"], check=True)
        return [np.fromfile(s["out"], "u4").astype(int).reshape(-1, 3) for s in spec]


def weld(m):
    _, first, inv = np.unique(np.round(m.V, 5), axis=0, return_index=True, return_inverse=True)
    F = inv.ravel()[m.F]
    F = F[(F[:, 0] != F[:, 1]) & (F[:, 1] != F[:, 2]) & (F[:, 0] != F[:, 2])]
    return Mesh(m.V[first], F, {k: a[first] for k, a in m.A.items()})


def grouped(parts):
    seen, out = set(), []
    for g in GROUPS:
        g = [s for s in g if s in parts]
        out.append(g)
        seen.update(g)
    return out + [[s] for s in sorted(parts) if s not in seen]


def reduce(parts, ratios, err, default=1.0, cuts=None, far=False):
    """Simplifies each garment as one welded surface. Vertices on the border
    between two colour zones are locked, so stripes keep their edges. For
    garments in `cuts` borders move freely and are cut again afterwards."""
    cuts = cuts or {}
    jobs, groups = [], grouped(parts)
    for g in groups:
        coarse = far or g[0] in cuts
        lab = np.concatenate([np.full(len(parts[s].F), i) for i, s in enumerate(g)])
        if g[0] in SKIN and not coarse:
            m, lock = parts[g[0]], None
        else:
            ms = []
            for i, s in enumerate(g):
                q = parts[s].copy()
                q.A["lo"] = np.full((len(q.V), 1), float(i))
                ms.append(q)
            m0 = merge(ms)
            _, first, inv = np.unique(np.round(m0.V, 5), axis=0, return_index=True, return_inverse=True)
            inv = inv.ravel()
            z = m0.A.pop("lo")[:, 0]
            zmin, zmax = np.full(len(first), 99.0), np.full(len(first), -1.0)
            np.minimum.at(zmin, inv, z)
            np.maximum.at(zmax, inv, z)
            lock = None if coarse else zmin != zmax
            m = Mesh(m0.V[first], inv[m0.F], {k: v[first] for k, v in m0.A.items()})
        groups[len(jobs)] = (g, lab)
        flags = ["ErrorAbsolute", "Prune"] if far else ["ErrorAbsolute"]
        jobs.append((m, ratios.get(g[0], default), err, flags, lock))
    out = {}
    for (g, lab), (m0, *_), F in zip(groups, jobs, simplify(jobs)):
        new, coarse = np.zeros(len(F), int), far or g[0] in cuts
        if len(g) > 1 and not coarse:
            # each reshaped face takes the zone that owns its unlocked corners
            zone = np.full(len(m0.V), -1)
            cnt = np.zeros((len(m0.V), len(g)))
            np.add.at(cnt, (m0.F.ravel(), np.repeat(lab, 3)), 1)
            zone[(cnt > 0).sum(1) == 1] = cnt.argmax(1)[(cnt > 0).sum(1) == 1]
            known = {tuple(sorted(f)): l for f, l in zip(m0.F.tolist(), lab)}
            near = lab[cKDTree(m0.V[m0.F].mean(1)).query(m0.V[F].mean(1))[1]]
            zf = zone[F].max(1)
            guess = np.where(zf < 0, near, zf)
            new = np.array([known.get(tuple(sorted(f)), n) for f, n in zip(F.tolist(), guess)])
        if coarse and len(g) > 1:
            # cut the zones again on the coarse surface so stripes survive
            rest = m0.compact(F)
            for slot, fs in cuts[g[0]]:
                rest = carve(rest, fs)
                rest.A["N"] = norm(rest.A["N"])
                mine = inside(fs, rest.V[rest.F].mean(1))
                if mine.any():
                    part = rest.subset(mine)
                    out[slot] = merge([out[slot], part]) if slot in out else part
                    rest = rest.subset(~mine)
            out[g[0]] = rest
            continue
        for i, s in enumerate(g):
            if (new == i).any():
                out[s] = m0.compact(F[new == i])
    return out


def thin_borders(P, faces, tol):
    """Thins vertices along the shared border of two zones, collapsing each
    the same way on both sides. faces: list of face arrays over welded P.
    Returns where each welded vertex goes."""
    owner = {}
    nb = {}
    for z, F in enumerate(faces):
        for f in F.tolist():
            for i in range(3):
                a, b = f[i], f[(i + 1) % 3]
                owner.setdefault(a, set()).add(z)
                nb.setdefault((min(a, b), max(a, b)), set()).add(z)
    link = {}
    for (a, b), zs in nb.items():
        if len(zs) == 2:
            link.setdefault(a, set()).add(b)
            link.setdefault(b, set()).add(a)
    moved = np.arange(len(P))
    drift = {}
    for v in sorted(link, key=lambda v: min(np.linalg.norm(P[v] - P[u]) for u in link[v])):
        if len(link[v]) != 2 or len(owner[v]) != 2 or v in drift:
            continue
        a, b = link[v]
        if owner[a] != owner[v] or owner[b] != owner[v] or b in link[a]:
            continue
        d = P[b] - P[a]
        L = np.linalg.norm(d)
        off = np.linalg.norm(np.cross(d, P[v] - P[a])) / max(L, 1e-9)
        if off > tol * 0.4 or L > tol * 12:
            continue
        u, o = (a, b) if np.linalg.norm(P[v] - P[a]) < np.linalg.norm(P[v] - P[b]) else (b, a)
        moved[v] = u
        for k in (u, o):
            link[k].discard(v)
            link[k].add(o if k == u else u)
            drift[k] = max(drift.get(k, 0), off)
    return moved


def lighter(parts, ratio, err, drop=()):
    """Reduced index lists over the same vertices. Borders between zones of
    one surface are thinned together, then locked so no cracks open."""
    count = {}
    key = lambda m: list(map(tuple, np.round(m.V, 4).tolist()))
    for m in parts.values():
        for k in set(key(m)):
            count[k] = count.get(k, 0) + 1
    names = [s for s in parts if s not in drop]
    jobs = []
    for g in grouped({s: parts[s] for s in names}):
        if len(g) < 2:
            continue
        ids, P = {}, []
        welded = []
        for s in g:
            w = []
            for k, p in zip(key(parts[s]), parts[s].V):
                if k not in ids:
                    ids[k] = len(P)
                    P.append(p)
                w.append(ids[k])
            welded.append(np.array(w))
        moved = thin_borders(np.array(P), [w[parts[s].F] for w, s in zip(welded, g)], err)
        for s, w in zip(g, welded):
            m = parts[s]
            G = moved[w[m.F]]
            F = m.F.copy()
            # keep each corner's own texture coordinates where it stays put
            for f, c in zip(*np.nonzero(G != w[m.F])):
                same = w[m.F[f]] == G[f, c]
                F[f, c] = m.F[f][same][0] if same.any() else np.argmin(((m.A.get("UV", m.V) - m.A.get("UV", m.V)[m.F[f, c]]) ** 2).sum(1) + (w != G[f, c]) * 1e9)
            F = F[(G[:, 0] != G[:, 1]) & (G[:, 1] != G[:, 2]) & (G[:, 0] != G[:, 2])]
            lock = np.array([count[k] > 1 for k in key(m)])
            jobs.append((s, (Mesh(m.V, F, m.A), ratio, err, ["ErrorAbsolute"], lock)))
    done = {s for s, _ in jobs}
    for s in names:
        if s in done:
            continue
        m = parts[s]
        lock = np.array([count[k] > 1 for k in key(m)])
        jobs.append((s, (m, ratio, err, ["ErrorAbsolute"], lock)))
    out = {s: np.zeros((0, 3), int) for s in parts}
    for (s, _), F in zip(jobs, simplify([j for _, j in jobs])):
        out[s] = F if len(F) else parts[s].F
    return out


# ------------------------------------------------------------------ atlas
def unwrap(parts, size):
    atlas = xatlas.Atlas()
    gs = [g for g in grouped(parts) if g[0] not in SKIN]
    ms = []
    for g in gs:
        cat = []
        for i, s in enumerate(g):
            m = parts[s].copy()
            m.A["slot"] = np.full((len(m.V), 1), float(i))
            cat.append(m)
        m = weld(merge(cat))
        # thin and hidden parts get fewer texels
        k = {"facemask": 0.1, "hardware": 0.35, "metal": 0.3, "helmet": 0.75, "sole": 0.3, "belt": 0.5, "jersey": 1.25, "gloves": 0.7}.get(g[0], 1.0)
        atlas.add_mesh((m.V * k).astype("f4"), m.F.astype("u4"), m.A["N"].astype("f4"))
        ms.append(m)
    po = xatlas.PackOptions()
    po.resolution, po.padding, po.bilinear = size, 4, True
    co = xatlas.ChartOptions()
    co.max_iterations = 2
    atlas.generate(co, po)
    out = {s: parts[s] for s in SKIN if s in parts}
    for i, (g, m) in enumerate(zip(gs, ms)):
        vm, F, uv = atlas[i]
        vm, F = vm.astype(int), F.astype(int)
        A = {k: a[vm] for k, a in m.A.items()}
        A["UV"] = uv.astype(float)
        U = Mesh(m.V[vm], F, A)
        U.A.pop("slot")
        # face labels from the original split: nearest original face centre
        C = np.concatenate([parts[s].V[parts[s].F].mean(1) for s in g])
        L = np.concatenate([np.full(len(parts[s].F), j) for j, s in enumerate(g)])
        lab = L[cKDTree(C).query(U.V[U.F].mean(1))[1]] if len(g) > 1 else np.zeros(len(F), int)
        for j, s in enumerate(g):
            out[s] = U.subset(lab == j)
    return out


def raster(Q, F, size):
    """Texel coverage of UV triangles: pixel index, face, barycentrics."""
    px, fi, bc = [], [], []
    T = Q[F] * size - 0.5
    lo = np.clip(np.ceil(T.min(1) - 0.35).astype(int), 0, size - 1)
    hi = np.clip(np.floor(T.max(1) + 0.35).astype(int), 0, size - 1)
    for f in range(len(F)):
        (x0, y0), (x1, y1), (x2, y2) = T[f]
        den = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2)
        if abs(den) < 1e-9:
            continue
        xs, ys = np.meshgrid(np.arange(lo[f, 0], hi[f, 0] + 1), np.arange(lo[f, 1], hi[f, 1] + 1))
        xs, ys = xs.ravel(), ys.ravel()
        a = ((y1 - y2) * (xs - x2) + (x2 - x1) * (ys - y2)) / den
        b = ((y2 - y0) * (xs - x2) + (x0 - x2) * (ys - y2)) / den
        c = 1 - a - b
        edge = max(np.hypot(x1 - x0, y1 - y0), np.hypot(x2 - x1, y2 - y1), np.hypot(x0 - x2, y0 - y2))
        e = max(-0.6 * edge / abs(den), -0.5)
        m = (a >= e) & (b >= e) & (c >= e)
        if not m.any():
            continue
        w = np.clip(np.stack([a[m], b[m], c[m]], 1), 0, 1)
        w /= w.sum(1, keepdims=True)
        px.append(ys[m] * size + xs[m])
        fi.append(np.full(m.sum(), f))
        bc.append(w)
    px, fi, bc = np.concatenate(px), np.concatenate(fi), np.concatenate(bc)
    _, keep = np.unique(px, return_index=True)
    return px[keep], fi[keep], bc[keep]


# ------------------------------------------------------------------ occlusion
def surface_samples(parts, step=0.006):
    rng = np.random.default_rng(1)
    out = []
    for s, m in parts.items():
        if s in ("facemask", "brows", "eyes"):
            continue
        T = m.V[m.F]
        area = 0.5 * np.linalg.norm(np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0]), axis=1)
        n = np.maximum(1, np.ceil(area / step ** 2)).astype(int)
        f = np.repeat(np.arange(len(T)), n)
        r = rng.random((len(f), 2))
        r = np.where(r.sum(1, keepdims=True) > 1, 1 - r, r)
        out.append(T[f, 0] + r[:, :1] * (T[f, 1] - T[f, 0]) + r[:, 1:] * (T[f, 2] - T[f, 0]))
    return np.concatenate(out)


def occlusion(parts, P, N, dirs=64, cell=0.008):
    """Fraction of the hemisphere above each point that sees open sky."""
    S = surface_samples(parts)
    k = np.arange(dirs) + 0.5
    y = 1 - 2 * k / dirs
    r = np.sqrt(1 - y * y)
    th = k * 2.399963
    D = np.stack([r * np.cos(th), y, r * np.sin(th)], 1)
    ctr = np.array([0, 1.0, 0])
    G = 320
    vis, tot = np.zeros(len(P)), np.zeros(len(P))
    Q = P + N * 0.01 - ctr
    S = S - ctr
    for d in D:
        u = norm(np.cross(d, [0.3, 1, 0.2] if abs(d[1]) < 0.95 else [1, 0, 0]))
        v = np.cross(d, u)
        cellof = lambda X: (np.clip((X @ u / cell + G / 2).astype(int), 0, G - 1), np.clip((X @ v / cell + G / 2).astype(int), 0, G - 1))
        zb = np.full((G, G), -9.0)
        np.maximum.at(zb, cellof(S), S @ d)
        ci = cellof(Q)
        w = np.maximum(N @ d, 0) * (1.0 if d[1] > -0.3 else 0.6)
        gap = zb[ci] - Q @ d
        # far occluders such as the other arm count for less
        occ = ss(0.012, 0.03, gap) * lerp(1.0, 0.45, ss(0.15, 0.6, gap))
        vis += w * (1 - occ)
        tot += w
    return np.clip(vis / np.maximum(tot, 1e-6), 0, 1)


# ------------------------------------------------------------------ surface detail
def ridge(x):
    return 1 - np.abs(np.sin(x))


def seam(d, w=0.0025):
    return np.exp(-(d / w) ** 2)


def knit(u, v, p=0.0055):
    """Staggered athletic mesh, 0 in the holes and 1 on the yarn."""
    j = np.floor(v / p)
    a = (u / p + 0.5 * (j % 2)) % 1 - 0.5
    b = v / p - j - 0.5
    return ss(0.15, 0.5, np.hypot(a, b))


def wrinkle(P, f, seed):
    """Fine crinkle of stretched fabric."""
    return (0.5 - np.abs(vnoise(P * f, seed))) * 2


def detail(slot, P, N, B):
    """Returns height (metres), shade multiplier and roughness offset."""
    x, y, z = P.T
    ax = np.abs(x)
    h = np.zeros(len(P))
    shade = np.ones(len(P))
    ro = np.zeros(len(P))
    n1 = fbm(P * 9, 3, 11)
    n2 = fbm(P * 28, 2, 17)
    fine = vnoise(P * 380, 23)
    if slot in ("jersey", "trim", "trim2"):
        arm, soft, nd = B.lookup(P)
        f = B.jfolds(P, arm) * soft
        sm, panel, hem = cloth.jersey_seams(P, arm, B.sleeve)
        u, v = cloth.torso_uv(P)
        al, an = shape.arm_coords(P)
        ku = np.where(arm > 0.5, an * 0.07, u)
        kv = np.where(arm > 0.5, al, v)
        k = knit(ku, kv, 0.006)
        collar = 1 - ss(0.014, 0.017, nd)
        rib = np.sin(np.arctan2(x, z - 0.03) * 150) * collar
        # faint padding quilting over the pads and crinkle elsewhere
        cr = wrinkle(P, [16, 40, 16], 41) * soft
        under = np.exp(-((cloth.yoke_line(P, B.cfg["pad"]) + 0.012) / 0.012) ** 2) * (1 - arm)
        stitch = 0.65 + 0.35 * np.sin((ku + kv) * 1100)
        seams = np.clip(sm + hem, 0, 1) * (1 - collar)
        seams = np.maximum(seams, seam(nd - 0.019, 0.0018))
        bundle = f / 0.006
        h = 0.8 * f - 0.0013 * seams * stitch + 0.00022 * k * (1 + panel) + 0.0004 * rib + 0.0007 * cr
        shade = 0.97 + 0.12 * np.clip(bundle, -1, 0.4) - 0.18 * seams - 0.10 * panel - 0.06 * (1 - k) * (1 + panel)
        shade += 0.04 * n1 - 0.10 * under + 0.04 * cr + 0.06 * rib
        ro = 0.06 * n1 + 0.08 * (1 - k) - 0.12 * (1 - soft) + 0.05 * panel
    elif slot in ("pants", "pants_trim"):
        f = B.pfolds(P)
        sm = cloth.pants_seams(P, B.hemy, B.waist)
        u, v = cloth.leg_uv(P)
        pads = np.maximum.reduce([1 - ss(0.85, 1.05, cloth.pad_r(u, v, p)) for p in cloth.LEG_PADS])
        cr = wrinkle(P, [20, 45, 20], 43) * (1 - pads)
        weave = np.sin((u + v) * 900) * np.sin((v - u) * 900)
        # grass and turf scuffing on knees and thighs
        dirt = ss(0.15, 0.6, fbm(P * 14, 4, 51) * 1.8) * pads * 0.5
        h = 0.7 * f - 0.0012 * sm + 0.00007 * weave + 0.0005 * cr
        edge = np.maximum.reduce([np.exp(-((cloth.pad_r(u, v, p) - 1.08) / 0.12) ** 2) for p in cloth.LEG_PADS])
        shade = 0.97 - 0.07 * edge + 0.13 * np.clip(f / 0.005, -1, 0.3) - 0.16 * sm + 0.025 * n1 + 0.02 * cr - 0.12 * dirt + 0.012 * weave
        ro = 0.08 * n1 + 0.1 * (f > 0.002) + 0.25 * dirt
    elif slot in ("socks", "socks_low"):
        Q = shape.mirror(P) - shape.shin_c(y)
        rib = np.sin(np.arctan2(Q[:, 0], Q[:, 2]) * 56)
        bunch = ridge(y * 130 + n1 * 8) ** 2 * np.exp(-((y - 0.2) / 0.05) ** 2)
        h = 0.0004 * rib - 0.0015 * bunch
        shade = 0.95 + 0.04 * rib - 0.1 * bunch
    elif slot == "sleeves":
        t, c = shape.arm_frame(P)
        cr = ridge(t * 0.28 * 150 + n1 * 8 + n2 * 2) ** 3 * np.exp(-((t - 1.0) / 0.3) ** 2)
        h = 0.0001 * fine - 0.0014 * cr + 0.0004 * wrinkle(P, 40, 5)
        shade = 0.97 + 0.02 * n1 - 0.1 * cr
        ro = 0.06 * n1
    elif slot == "tape":
        wrap = (np.sin((x - y + z * 0.5) * 2 * np.pi / 0.018 + n1 * 2) + 1) / 2
        towelm = (y > 0.7) & (y < 1.15) & (ax < 0.3)
        wrapm = (~towelm & (y < 1.5)).astype(float)
        h = np.where(towelm, 0.0004 * fine + 0.002 * np.sin((x + z) * 160 + n1 * 3), 0.0006 * wrap ** 3 * wrapm + 0.0001 * fine)
        shade = 0.95 + 0.03 * fine - 0.08 * (1 - wrap) ** 4 * wrapm
    elif slot == "gloves":
        for s, sg in (("l", 1), ("r", -1)):
            pm = rig.REST[f"palm_{s}"]
            m = (x * sg) > 0
            palm = ss(0.1, 0.5, N @ pm) * m
            grip = (np.sin(x * 1500 + y * 800) > 0.5) * palm
            h += 0.0004 * grip + 0.0006 * wrinkle(P, 80, 9) * m * (1 - palm)
            shade -= 0.25 * palm
            ro -= 0.2 * palm
    elif slot == "cleats":
        lx = (ax - ANK[0] - 0.006)
        lz = (z - (ANK[2] - 0.075)) / 0.295
        top = ss(0.5, 0.8, N[:, 1]) * (1 - ss(0.014, 0.02, np.abs(lx))) * ss(0.36, 0.4, lz) * (1 - ss(0.7, 0.74, lz))
        lace = (np.sin(lz * 0.31 / 0.014 * 2 * np.pi + lx * 250) > 0.3) * top
        overlay = np.clip(ss(0.8, 0.82, lz) + (1 - ss(0.22 + y * 2, 0.24 + y * 2, lz)), 0, 1)
        k = knit(z, y, 0.005)
        h = 0.0015 * lace + 0.0008 * overlay + 0.0002 * k * (1 - overlay) + 0.0008 * seam(y - 0.045, 0.004) * ss(0.2, 0.3, lz)
        shade = 1 - 0.12 * overlay - 0.25 * top * (1 - lace) - 0.08 * (1 - k) * (1 - overlay)
        ro = -0.05 * overlay + 0.25 * top + 0.2 * (1 - overlay)
    elif slot.startswith("helmet"):
        q = P - gear.HC
        a, b = gear.channel(q)
        ch = np.maximum(seam(a, 0.0022), seam(b, 0.0020))
        hole = gear.trim_holes(q)
        inside = 1 - ss(-0.001, 0.0012, hole)
        lip = seam(hole - 0.002, 0.002)
        scuff = ss(0.45, 0.8, fbm(P * [60, 200, 60], 2, 31) * 2.2) * ss(0.1, 0.5, n1 * 2 + 0.2)
        h = -0.0016 * ch - 0.004 * inside + 0.0006 * lip
        shade = (1 - 0.4 * ch - 0.06 * scuff) * (1 - 0.97 * inside)
        ro = 0.25 * scuff + 0.3 * ch + 0.6 * inside
    elif slot == "belt":
        h = 0.0003 * np.sin(y * 2 * np.pi / 0.005)
        shade = 0.95 + 0.05 * np.sin(y * 2 * np.pi / 0.005)
    elif slot in ("hardware", "metal"):
        h = 0.0 * fine
        ro = 0.1 * n2
    elif slot == "facemask":
        ro = 0.15 * ss(0.2, 0.6, n2)
    return h, shade, ro


def soften(A, mask):
    ind = distance_transform_edt(~mask, return_distances=False, return_indices=True)
    return A[ind[0], ind[1]]


def srgb(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)


def img(a):
    return Image.fromarray((np.clip(a, 0, 1) * 255 + 0.5).astype("u1"))


def bake(parts, B, size=2048):
    """parts with atlas UVs -> images for export.write."""
    slots = sorted(s for s in parts if s not in SKIN)
    vertex_ao(parts)
    shade = np.ones(size * size)
    ao = np.ones(size * size)
    rough = np.full(size * size, 0.7)
    H = np.zeros(size * size)
    metal = np.zeros(size * size)
    area, texels = 0.0, 0
    cover = np.zeros(size * size, bool)
    for s in slots:
        m = parts[s]
        A = m.A["ao"][:, 0]
        uv = np.stack([m.A["UV"][:, 0], 1 - m.A["UV"][:, 1]], 1)
        px, fi, bc = raster(uv, m.F, size)
        F = m.F[fi]
        at = lambda X: (X[F] * bc[..., None]).sum(1)
        P, N = at(m.V), norm(at(m.A["N"]))
        h, sh, ro = detail(s, P, N, B)
        if s in ("jersey", "pants"):
            T = m.V[m.F]
            area += 0.5 * np.linalg.norm(np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0]), axis=1).sum()
            texels += len(px)
        metal[px] = 0.8 if s == "metal" else 0
        H[px] = h
        shade[px] = sh
        rough[px] = np.clip(ROUGH[s] + ro, 0.05, 1)
        ao[px] = at(A[:, None])[:, 0]
        cover[px] = True
    sq = lambda X: soften(X.reshape(size, size), cover.reshape(size, size))
    H, shade, rough, ao, metal = map(sq, (H, shade, rough, ao, metal))
    ao = gaussian_filter(ao, 2.5)
    # normals from the height field, scaled by the cloth's texel size
    tex = np.sqrt(area / texels)
    H = gaussian_filter(H, 0.6)
    gy, gx = np.gradient(H, tex)
    nrm = norm(np.stack([-gx * 1.7, gy * 1.7, np.ones_like(H)], -1))
    occ = np.clip(0.2 + 0.9 * ao, 0, 1)
    # part of the occlusion goes into the base colour, gently so cloth stays bright
    base = srgb(np.clip(shade, 0, 1.0) * lerp(1, occ, 0.4))
    orm = np.stack([occ, gaussian_filter(rough, 0.7), metal], -1)
    return {"shade": img(np.repeat(base[..., None], 3, -1)), "orm": img(orm), "normal": img(nrm * 0.5 + 0.5)}


def vertex_ao(parts):
    todo = [s for s in parts if s not in ("eyes", "brows")]
    V = np.concatenate([parts[s].V for s in todo])
    ao = occlusion(parts, V, np.concatenate([parts[s].A["N"] for s in todo]))
    # arms and legs move, so soften how dark their insides get
    ao = np.maximum(ao, 0.7 * ss(0.32, 0.42, np.abs(V[:, 0])))
    i = 0
    for s in todo:
        n = len(parts[s].V)
        parts[s].A["ao"] = (np.full(n, 0.95) if s == "facemask" else ao[i:i + n])[:, None]
        i += n
