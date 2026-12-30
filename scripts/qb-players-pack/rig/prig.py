"""Rig and glTF reader for player models.

Yards, +Y up, the player faces +Z, +X is the player's left, feet on y=0.
"""
import json, os, struct
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
RECOLOR = ["jersey", "trim", "trim2", "pants", "pants_trim", "pants_trim2", "belt", "socks", "socks_low",
           "sleeves", "gloves", "cleats", "helmet", "helmet_stripe", "helmet_stripe2", "facemask",
           "gear", "gear2", "hair", "towel", "chinstrap"]
SKIN_MEAN = (0.50, 0.30, 0.21)

_T = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
_S = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}

class Glb:
    def __init__(self, path):
        b = open(path, 'rb').read(); n = struct.unpack_from('<I', b, 12)[0]
        self.j = json.loads(b[20:20 + n]); self.b = b[28 + n:]
    def acc(self, i):
        a = self.j['accessors'][i]; v = self.j['bufferViews'][a['bufferView']]; n = _S[a['type']]
        dt = np.dtype(_T[a['componentType']])
        off = v.get('byteOffset', 0) + a.get('byteOffset', 0); st = v.get('byteStride') or n * dt.itemsize
        x = np.ndarray((a['count'], n), dt, self.b, off, (st, dt.itemsize)).copy()
        if a.get('normalized'): x = np.maximum(-1, x / np.iinfo(dt).max).astype(np.float32)
        return x
    def view(self, i):
        v = self.j['bufferViews'][i]; o = v.get('byteOffset', 0); return self.b[o:o + v['byteLength']]

class Rig:
    def __init__(self, path=os.path.join(HERE, 'skeleton.json')):
        d = json.load(open(path))
        self.names = [b['name'] for b in d]; self.parent = [b['parent'] for b in d]
        self.local = np.array([b['t'] for b in d]); self.id = {n: i for i, n in enumerate(self.names)}
        self.world = self.local.copy()
        for i, p in enumerate(self.parent):
            if p >= 0: self.world[i] += self.world[p]
    def __getitem__(self, n): return self.world[self.id[n]].copy()
    def dense(self, J, W):
        D = np.zeros((len(J), len(self.names)), np.float32)
        for k in range(4): np.add.at(D, (np.arange(len(J)), J[:, k].astype(int)), W[:, k])
        return D
    @staticmethod
    def top4(D):
        D = np.asarray(D, np.float32); J = np.argsort(-D, 1)[:, :4]; W = np.take_along_axis(D, J, 1)
        s = W.sum(1, keepdims=True); assert (s > 0).all(), "unweighted vertices"
        W = W / s; J = np.where(W > 0, J, 0); return J.astype(np.uint8), W.astype(np.float32)

def read(path):
    """Returns (materials: {name: gltf dict}, prims: [dict], images: [bytes], extras)."""
    g = Glb(path); mats = {m['name']: m for m in g.j['materials']}; out = []
    for m in g.j['meshes']:
        for p in m['primitives']:
            A = p['attributes']; e = p.get('extras', {})
            lod = lambda k: None if k not in e else (np.zeros((0, 3), int) if e[k] < 0 else g.acc(e[k]).reshape(-1, 3).astype(int))
            out.append(dict(mat=g.j['materials'][p['material']]['name'], P=g.acc(A['POSITION']), N=g.acc(A['NORMAL']),
                            UV=g.acc(A['TEXCOORD_0']) if 'TEXCOORD_0' in A else None,
                            J=g.acc(A['JOINTS_0']), W=g.acc(A['WEIGHTS_0']), I=g.acc(p['indices']).reshape(-1, 3).astype(int),
                            mid=lod('midIndices'), far=lod('farIndices'), extras=e, part=e.get('part', 'body'),
                            attrs={a: g.acc(i) for a, i in A.items() if a.startswith('_')},
                            morphs={n: (g.acc(t['POSITION']), g.acc(t['NORMAL']) if 'NORMAL' in t else None) for n, t in zip(e.get('targetNames', []), p.get('targets', []))}))
    ims = [g.view(g.j['images'][t['source']]['bufferView']) for t in g.j.get('textures', [])]
    return mats, out, ims, g.j['nodes'][0].get('extras', {})

def fit(size):
    """Reference mannequin for an interface size ('lean' or 'heavy')."""
    return dict(np.load(os.path.join(HERE, f'fit_{size}.npz')))
def interfaces(): return dict(np.load(os.path.join(HERE, 'interfaces.npz')))
