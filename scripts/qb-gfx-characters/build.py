"""Builds every player model and the clip library.

    GFX_SRC=/path/to/sources python build.py ../../qb/gfx/characters/assets
"""
import os
import sys
from multiprocessing import Pool
from PIL import Image
import bake
import clips
import export
import gear
import player
import skin
from builds import BUILDS

NEAR = {"gloves": 0.1, "hardware": 0.25, "helmet": 0.2, "jersey": 0.115, "pants": 0.105, "skin": 0.34, "metal": 0.3, "sleeves": 0.45, "sole": 1.0,
        "tape": 0.22, "cleats": 1.0, "socks": 0.55, "belt": 0.4}
FAR = {"gloves": 0.04, "hardware": 0.07, "helmet": 0.04, "jersey": 0.025, "pants": 0.03, "skin": 0.06, "facemask": 1.0, "sole": 0.15, "cleats": 0.25, "metal": 0.1}


def extras(name, parts, lod):
    cfg = BUILDS[name]
    return {"build": name, "scale": cfg["scale"], "splay": cfg.get("splay", 0), "triangles": tris(parts), "lod": lod}


def tris(p):
    return sum(len(m.F) for m in p.values())


def model(args):
    name, out = args
    cfg = BUILDS[name]
    builder = player.Builder(name)
    raw = builder.build()
    recut = {k: builder.cuts[k] for k in ("jersey", "pants")}
    ratios = {**NEAR, "gloves": 0.08, "tape": 0.18, "socks": 0.45, "helmet": 0.18, "jersey": 0.11} if cfg.get("heavy") else NEAR
    near = bake.unwrap(bake.reduce(raw, ratios, 0.0025, cuts=recut), 2048)
    maps = bake.bake(near, builder)
    face = skin.paint(near["skin"], cfg)
    half = lambda im, n=1024: im.resize((n, n), Image.LANCZOS)
    tex = {"shade": (maps["shade"], 74), "orm": (half(maps["orm"]), 75), "normal": (maps["normal"], 74),
           "skin": (face["skin"], 80), "skin_orm": (half(face["skin_orm"], 512), 80),
           "skin_normal": (half(face["skin_normal"]), 75)}
    light = {"midIndices": bake.lighter(near, 0.45, 0.008), "farIndices": bake.lighter(near, 0.2, 0.025, ("brows", "eyes", "metal"))}
    export.write(f"{out}/{name}.glb", name, near, cfg, tex, extras(name, near, 0), light)
    levels = [sum(len(f) for f in v.values()) for v in light.values()]

    far = dict(raw)
    del far["brows"], far["eyes"]
    mask = player.rigid(gear.facemask(cfg["mask"], coarse=True)[0], "head")
    mask.A["N"] = mask.N()
    far["facemask"] = mask
    for m in far.values():
        m.A.pop("UV", None)
    far = bake.reduce(far, FAR, 0.02, default=0.12, cuts=builder.cuts, far=True)
    bake.vertex_ao(far)
    export.write(f"{out}/{name}_lod1.glb", name, far, cfg, {}, extras(name, far, 1))
    return f"{name}: {tris(raw)} -> {tris(near)} (lod0, lighter {levels}), {tris(far)} (lod1)"


if __name__ == "__main__":
    out = sys.argv[1]
    os.makedirs(out, exist_ok=True)
    what = sys.argv[2:] or [*BUILDS, "clips"]
    if "clips" in what:
        export.write_clips(f"{out}/animations.glb", clips.build())
    names = [w for w in what if w in BUILDS]
    if names:
        with Pool(len(names)) as p:
            print("\n".join(p.map(model, [(n, out) for n in names])))
