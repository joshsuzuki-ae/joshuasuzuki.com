"""Writes a built player and the clip library to glb."""
import numpy as np
from PIL import Image
import body as B
import rig
import shape
from bake import ROUGH
from glb import GLB
from mlib import YARD, norm, mat2quat

# slot: default colour, roughness, metalness
KIT = {"jersey": "#9E1B32", "trim": "#F2F2F0", "trim2": "#1B2430", "pants": "#ECEBE6",
       "pants_trim": "#9E1B32", "belt": "#1B2430", "socks": "#9E1B32",
       "socks_low": "#ECEBE6", "sleeves": "#ECEBE6", "helmet": "#9E1B32", "helmet_stripe": "#F2F2F0",
       "helmet_stripe2": "#1B2430", "facemask": "#D5D6D8"}
FIXED = {"hardware": "#1E1F22", "tape": "#E8E6E0", "sole": "#D9D9D6", "metal": "#A4A7AC"}

def lin(h):
    c = np.array([int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)])
    return [round(float(x), 4) for x in np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)] + [1.0]


def top4(W):
    i = np.argsort(-W, 1)[:, :4]
    w = np.take_along_axis(W, i, 1)
    w[w.sum(1) <= 0, 0] = 1
    w /= w.sum(1, keepdims=True)
    q = np.round(w * 255).astype(int)
    q[:, 0] += 255 - q.sum(1)
    i[q == 0] = 0
    return i, q


def write(path, name, parts, cfg, tex, extras, lighter=None):
    g = GLB()
    top = g.node(name=name, extras=extras)
    J = rig.J
    first = g.skeleton(rig.BONES, rig.PAR, J)
    g.skin(first, J)
    cols = {**KIT, **FIXED, "gloves": cfg["glove"], "cleats": cfg["cleat"]}
    mats, prims = [], []
    T = {k: g.image(img, k, "JPEG", q) for k, (img, q) in tex.items()}
    if "skin" not in T:
        cols["skin"] = cfg["tone"]
    if "eyes" in parts:
        T["eyes"] = g.image(Image.open(f"{B.SYS}/eyes/materials/brown_eye.png").convert("RGB").resize((128, 128)), "eyes")
        br = Image.open(f"{B.SYS}/eyebrows/{cfg['brow']}/{cfg['brow']}.png").convert("RGBA").resize((256, 256))
        T["brows"] = g.image(br, "brows", "PNG")
    for slot in sorted(parts):
        m = parts[slot]
        if slot == "skin" and "skin" in T:
            mat = {"pbrMetallicRoughness": {"baseColorTexture": {"index": T["skin"]}, "metallicRoughnessTexture": {"index": T["skin_orm"]},
                                            "roughnessFactor": 1.0, "metallicFactor": 0},
                   "normalTexture": {"index": T["skin_normal"], "scale": 1.0}}
        elif slot in ("eyes", "brows"):
            mat = {"pbrMetallicRoughness": {"baseColorTexture": {"index": T[slot]}, "roughnessFactor": 0.3 if slot == "eyes" else 0.9, "metallicFactor": 0}}
            if slot == "brows":
                mat["alphaMode"] = "BLEND"
        else:
            pbr = {"baseColorFactor": lin(cols[slot]), "roughnessFactor": ROUGH.get(slot, 0.6), "metallicFactor": 0.8 if slot == "metal" else 0}
            mat = {"pbrMetallicRoughness": pbr}
            if slot not in FIXED and slot != "skin":
                mat["extras"] = {"recolor": True}
            if "shade" in T:
                pbr.update(baseColorTexture={"index": T["shade"]}, metallicRoughnessTexture={"index": T["orm"]},
                           roughnessFactor=1.0, metallicFactor=1.0)
                mat["occlusionTexture"] = {"index": T["orm"], "strength": 1.0}
                mat["normalTexture"] = {"index": T["normal"], "scale": 1.0}
            if slot.startswith("helmet") and T:
                mat["extensions"] = {"KHR_materials_clearcoat": {"clearcoatFactor": 1.0, "clearcoatRoughnessFactor": 0.12}}
                g.ext("KHR_materials_clearcoat")
        mat["name"] = slot
        j, w = top4(m.A["W"])
        at = {"POSITION": g.acc(shape.broaden(m.V, cfg) / YARD, target=34962, minmax=True),
              "NORMAL": g.acc(norm(m.A["N"]), target=34962),
              "JOINTS_0": g.acc(j, "uint8", 34962),
              "WEIGHTS_0": g.acc(w, "uint8", 34962, normalized=True)}
        if not T:
            ao = np.clip(0.3 + 0.8 * m.A["ao"], 0, 1).repeat(3, 1)
            at["COLOR_0"] = g.acc(np.concatenate([ao, np.ones_like(ao[:, :1])], 1) * 255, "uint8", 34962, normalized=True)
        if "UV" in m.A:
            uv = m.A["UV"].copy()
            uv[:, 1] = 1 - uv[:, 1]
            at["TEXCOORD_0"] = g.acc(np.round(np.clip(uv, 0, 1) * 65535), "uint16", 34962, normalized=True)
        it = "uint16" if len(m.V) < 65535 else "uint32"
        prim = {"attributes": at, "indices": g.acc(m.F.ravel(), it, 34963), "material": len(mats)}
        if lighter:
            # fewer triangles over the same vertices, for renderers that want one vertex buffer
            prim["extras"] = {k: g.acc(v[slot].ravel(), it, 34963) if len(v[slot]) else -1 for k, v in lighter.items()}
        prims.append(prim)
        mats.append(mat)
    g.j["materials"] = mats
    g.j["meshes"] = [{"name": name, "primitives": prims}]
    body = g.node(name=f"{name}_mesh", mesh=0, skin=0)
    g.j["nodes"][top]["children"] = [first, body]
    g.j["scenes"][0]["nodes"] = [top]
    g.save(path)


def write_clips(path, clips, fps=30):
    """clips: {name: Clip}. Rotations for every bone and the pelvis translation."""
    g = GLB()
    g.j["scenes"][0]["nodes"] = [g.skeleton(rig.BONES, rig.PAR, rig.J)]
    g.j["scenes"][0]["name"] = "clips"
    first = 0
    g.j["animations"] = []
    for name, c in clips.items():
        F = len(c)
        ex = dict(c.meta)
        rate = ex.pop("fps", fps)
        tin = g.acc(np.arange(F) / rate, minmax=True)
        q = mat2quat(c.local())
        for i in range(1, F):
            flip = (q[i] * q[i - 1]).sum(-1) < 0
            q[i, flip] *= -1
        samplers, chans = [], []
        tend = g.acc([0, (F - 1) / rate], minmax=True)

        def track(b, what, data):
            src = tin
            if np.abs(data - data[0]).max() < 2e-4:
                src, data = tend, data[[0, -1]]
            chans.append({"sampler": len(samplers), "target": {"node": first + b, "path": what}})
            samplers.append({"input": src, "output": g.acc(data), "interpolation": "LINEAR"})

        track(1, "translation", c.pos / YARD)
        sk, hd = rig.BI["socket_ball"], rig.BI["hand_r"]
        off = np.tile(rig.J[sk] - rig.J[hd], (F, 1))
        if c.ball is not None:
            off += (np.swapaxes(c.W[:, hd], -1, -2) @ c.ball[..., None])[..., 0]
        track(sk, "translation", off / YARD)
        for b in range(1, len(rig.BONES)):
            track(b, "rotation", q[:, b])
        g.j["animations"].append({"name": name, "samplers": samplers, "channels": chans, "extras": ex})
    g.save(path)
