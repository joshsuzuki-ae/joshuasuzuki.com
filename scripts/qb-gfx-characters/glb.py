"""Minimal glTF 2.0 binary writer for the skinned players and their clips."""
import io
import json
import struct
import numpy as np
from mlib import YARD

CT = {np.dtype("float32"): 5126, np.dtype("uint16"): 5123, np.dtype("uint32"): 5125,
      np.dtype("uint8"): 5121, np.dtype("int16"): 5122, np.dtype("int8"): 5120}
TY = {1: "SCALAR", 2: "VEC2", 3: "VEC3", 4: "VEC4", 16: "MAT4"}


class GLB:
    def __init__(self):
        self.j = {"asset": {"version": "2.0", "generator": "qb-gfx-characters"},
                  "scene": 0, "scenes": [{"nodes": []}], "nodes": [], "accessors": [],
                  "bufferViews": [], "buffers": []}
        self.bin = bytearray()

    def view(self, data, target=None):
        while len(self.bin) % 4:
            self.bin.append(0)
        v = {"buffer": 0, "byteOffset": len(self.bin), "byteLength": len(data)}
        if target:
            v["target"] = target
        self.bin += data
        self.j["bufferViews"].append(v)
        return len(self.j["bufferViews"]) - 1

    def acc(self, a, dtype="float32", target=None, minmax=False, normalized=False):
        a = np.ascontiguousarray(np.asarray(a).astype(dtype))
        n = 1 if a.ndim == 1 else a.shape[1]
        o = {"bufferView": self.view(a.tobytes(), target), "componentType": CT[a.dtype],
             "count": len(a), "type": TY[n]}
        if normalized:
            o["normalized"] = True
        if minmax:
            r = a.reshape(len(a), -1)
            o["min"] = [float(x) for x in r.min(0)]
            o["max"] = [float(x) for x in r.max(0)]
        self.j["accessors"].append(o)
        return len(self.j["accessors"]) - 1

    def node(self, **kw):
        self.j["nodes"].append(kw)
        return len(self.j["nodes"]) - 1

    def skeleton(self, names, parents, pos):
        """Adds bones with identity rest rotation. pos in metres -> yards."""
        pos = np.asarray(pos) / YARD
        first = len(self.j["nodes"])
        for i, n in enumerate(names):
            p = parents[i]
            t = pos[i] - (pos[p] if p >= 0 else 0)
            self.node(name=n, translation=[round(float(x), 6) for x in t])
            if p >= 0:
                self.j["nodes"][first + p].setdefault("children", []).append(first + i)
        return first

    def skin(self, first, pos):
        pos = np.asarray(pos) / YARD
        M = np.tile(np.eye(4), (len(pos), 1, 1))
        M[:, 3, :3] = -pos  # column major
        self.j["skins"] = [{"name": "player", "joints": list(range(first, first + len(pos))),
                            "skeleton": first, "inverseBindMatrices": self.acc(M.reshape(-1, 16))}]

    def image(self, img, name, fmt="JPEG", q=88):
        b = io.BytesIO()
        img.save(b, fmt, **({"quality": q} if fmt in ("JPEG", "WEBP") else {}))
        self.j.setdefault("images", []).append({"name": name, "bufferView": self.view(b.getvalue()),
                                                "mimeType": "image/" + fmt.lower()})
        self.j.setdefault("samplers", [{"magFilter": 9729, "minFilter": 9987, "wrapS": 10497, "wrapT": 10497}])
        t = {"sampler": 0}
        if fmt == "WEBP":
            t["extensions"] = {"EXT_texture_webp": {"source": len(self.j["images"]) - 1}}
            self.ext("EXT_texture_webp", True)
        else:
            t["source"] = len(self.j["images"]) - 1
        self.j.setdefault("textures", []).append(t)
        return len(self.j["textures"]) - 1

    def ext(self, e, req=False):
        for k in (["extensionsUsed", "extensionsRequired"] if req else ["extensionsUsed"]):
            l = self.j.setdefault(k, [])
            if e not in l:
                l.append(e)

    def save(self, path):
        while len(self.bin) % 4:
            self.bin.append(0)
        self.j["buffers"] = [{"byteLength": len(self.bin)}]
        js = json.dumps(self.j, separators=(",", ":")).encode()
        js += b" " * (-len(js) % 4)
        with open(path, "wb") as f:
            f.write(struct.pack("<III", 0x46546C67, 2, 28 + len(js) + len(self.bin)))
            f.write(struct.pack("<II", len(js), 0x4E4F534A) + js)
            f.write(struct.pack("<II", len(self.bin), 0x004E4942) + self.bin)
