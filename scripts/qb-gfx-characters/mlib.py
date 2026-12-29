"""Small math and mesh helpers shared by the character build scripts.

Working space while authoring: metres, +Y up, +Z the way the player faces,
+X the player's left (the glTF convention). Export scales to yards.
"""
import os
import numpy as np
from scipy import sparse
from scipy.spatial.transform import Rotation

SRC = os.environ.get("GFX_SRC", "/tmp/work")
YARD = 0.9144


def norm(v):
    v = np.asarray(v, float)
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


def smoothstep(a, b, x):
    t = np.clip((np.asarray(x, float) - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def lerp(a, b, t):
    return a + (b - a) * t


def rot_axis(axis, ang):
    """Rotation matrix (or stack) about axis by ang radians."""
    a = norm(axis)
    ang = np.asarray(ang, float)
    a, ang = np.broadcast_arrays(a, ang[..., None])
    ang = ang[..., 0]
    x, y, z = a[..., 0], a[..., 1], a[..., 2]
    c, s = np.cos(ang), np.sin(ang)
    C = 1 - c
    R = np.stack([c + x * x * C, x * y * C - z * s, x * z * C + y * s,
                  y * x * C + z * s, c + y * y * C, y * z * C - x * s,
                  z * x * C - y * s, z * y * C + x * s, c + z * z * C], -1)
    return R.reshape(ang.shape + (3, 3))


def rx(deg):
    return rot_axis([1, 0, 0], np.radians(deg))


def ry(deg):
    return rot_axis([0, 1, 0], np.radians(deg))


def rz(deg):
    return rot_axis([0, 0, 1], np.radians(deg))


def frame(d, hint):
    """Orthonormal frame with d as first column and hint fixing the roll."""
    d = norm(d)
    h = np.broadcast_to(np.asarray(hint, float), d.shape)
    s = norm(np.cross(d, h))
    u = np.cross(s, d)
    return np.stack([d, u, s], -1)


def aim(d0, h0, d1, h1):
    """Rotation taking direction d0 (roll hint h0) onto d1 (roll hint h1)."""
    return frame(d1, h1) @ np.swapaxes(frame(d0, h0), -1, -2)


def between(a, b):
    a, b = norm(a), norm(b)
    ax = np.cross(a, b)
    s = np.linalg.norm(ax, axis=-1)
    c = np.sum(a * b, -1)
    ax = np.where(s[..., None] < 1e-9, np.array([1.0, 0, 0]), ax)
    return rot_axis(ax, np.arctan2(s, c))


def mat2quat(m):
    """Rotation matrices to xyzw quaternions."""
    m = np.asarray(m, float)
    return Rotation.from_matrix(m.reshape(-1, 3, 3)).as_quat().reshape(m.shape[:-2] + (4,))


def quat2mat(q):
    q = norm(q)
    x, y, z, w = q[..., 0], q[..., 1], q[..., 2], q[..., 3]
    R = np.stack([1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
                  2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
                  2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)], -1)
    return R.reshape(q.shape[:-1] + (3, 3))


def slerp(a, b, t):
    d = np.sum(a * b, -1, keepdims=True)
    b = np.where(d < 0, -b, b)
    d = np.abs(d)
    t = np.asarray(t, float)
    t = t[..., None] if t.ndim == a.ndim - 1 else t
    th = np.arccos(np.clip(d, -1, 1))
    sn = np.maximum(np.sin(th), 1e-8)
    wa = np.where(d > 0.9995, 1 - t, np.sin((1 - t) * th) / sn)
    wb = np.where(d > 0.9995, t, np.sin(t * th) / sn)
    return norm(wa * a + wb * b)


def blendm(A, B, t):
    return quat2mat(slerp(mat2quat(A), mat2quat(B), t))


def vnormals(V, F):
    fn = np.cross(V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 0]])
    N = np.zeros_like(V)
    for k in range(3):
        np.add.at(N, F[:, k], fn)
    return norm(N)


def edges(F):
    E = np.concatenate([F[:, [0, 1]], F[:, [1, 2]], F[:, [2, 0]]])
    return np.unique(np.sort(E, 1), axis=0)


def boundary_mask(n, F):
    E = np.sort(np.concatenate([F[:, [0, 1]], F[:, [1, 2]], F[:, [2, 0]]]), 1)
    u, c = np.unique(E, axis=0, return_counts=True)
    m = np.zeros(n, bool)
    m[u[c == 1].ravel()] = True
    return m


def laplace(X, E, iters=5, k=0.5, fixed=None, taubin=False):
    X = np.array(X, float)
    flat = X.ndim == 1
    if flat:
        X = X[:, None]
    n = len(X)
    deg = np.bincount(E.ravel(), minlength=n).astype(float)
    deg[deg == 0] = 1
    i, j = np.concatenate([E[:, 0], E[:, 1]]), np.concatenate([E[:, 1], E[:, 0]])
    M = sparse.csr_matrix((1 / deg[i], (i, j)), shape=(n, n))

    def step(X, f):
        Y = X + f * (M @ X - X)
        if fixed is not None:
            Y[fixed] = X[fixed]
        return Y

    for _ in range(iters):
        X = step(X, k)
        if taubin:
            X = step(X, -k * 1.04)
    return X[:, 0] if flat else X


def hash3(i, j, k, seed=0):
    n = (i.astype(np.int64) * 73856093) ^ (j.astype(np.int64) * 19349663) ^ (k.astype(np.int64) * 83492791) ^ (seed * 2654435761)
    n = (n ^ (n >> 13)) * 1274126177
    n = n ^ (n >> 16)
    return ((n & 0xFFFF).astype(float)) / 65535.0


def vnoise(P, seed=0):
    """Value noise in [-1, 1] at points P (n,3)."""
    I = np.floor(P).astype(np.int64)
    f = P - I
    f = f * f * (3 - 2 * f)
    i, j, k = I[:, 0] + 1000, I[:, 1] + 1000, I[:, 2] + 1000
    c = {}
    for a in (0, 1):
        for b in (0, 1):
            for d in (0, 1):
                c[a, b, d] = hash3(i + a, j + b, k + d, seed)
    x0 = lerp(lerp(c[0, 0, 0], c[0, 0, 1], f[:, 2]), lerp(c[0, 1, 0], c[0, 1, 1], f[:, 2]), f[:, 1])
    x1 = lerp(lerp(c[1, 0, 0], c[1, 0, 1], f[:, 2]), lerp(c[1, 1, 0], c[1, 1, 1], f[:, 2]), f[:, 1])
    return lerp(x0, x1, f[:, 0]) * 2 - 1


def fbm(P, octaves=3, seed=0):
    out, amp, tot = 0, 1, 0
    for o in range(octaves):
        out = out + amp * vnoise(P * (2.03 ** o) + o * 17.1, seed + o)
        tot += amp
        amp *= 0.5
    return out / tot
