"""Finger bones for hands built on the reference mannequins. rig/fingers.npz
holds each fit's joints, the relaxed pose its meshes are bound in and
per-finger weights over that surface. qb/gfx/players/hands.js poses them."""
import os
import numpy as np
from scipy.spatial import cKDTree
from scipy.spatial.transform import Rotation
from rig import prig

CM = 91.44  # per yard
_rig = prig.Rig()
_data = None


def data():
    global _data
    if _data is None: _data = dict(np.load(os.path.join(os.path.dirname(__file__), 'rig', 'fingers.npz')))
    return _data


def to_hand(P, side='l'):
    """Rig yards to the hand's own centimeters: x to the thumb, y along the hand, z out of the palm."""
    m = np.array([1. if side == 'l' else -1., 1, 1])
    return (np.asarray(P) * m - _rig['hand_l']) @ data()['FR'].T * CM


def from_hand(C):
    return (np.asarray(C) / CM) @ data()['FR'] + _rig['hand_l']


def dense(fit):
    d = data(); b, w = d[fit + '_b'], d[fit + '_w'] / 255.
    W = np.zeros((len(b), 15))
    for k in range(3): np.add.at(W, (np.arange(len(b)), b[:, k]), w[:, k])
    return d[fit + '_P'] / 250., W


def weights(P, fit, side):
    """Dense (n, 15) finger weights for points of a hand or glove, and how far off the reference they lie."""
    B, W = dense(fit)
    C = to_hand(P, side)
    dist, nn = cKDTree(B).query(C, k=6)
    k = 1 / (dist + 0.08) ** 2; k /= k.sum(1, keepdims=True)
    out = (W[nn] * k[..., None]).sum(1)
    # A cuff reaching up the arm stays with the wrist.
    out[dist[:, 0] > 2.0] = 0
    return out, float(np.median(dist[:, 0]))


def bound(fit):
    d = data(); J, R, t = (d[f'{fit}_{k}'].astype(float) for k in 'JRt')
    return np.array([[R[3 * i + min(k, 2)] @ J[i, k] + t[3 * i + min(k, 2)] for k in range(4)] for i in range(5)])


def quat(M): return [round(float(v), 5) for v in Rotation.from_matrix(M).as_quat()]
def flat(a, n=3): return [round(float(v), n) for v in np.asarray(a).ravel()]


def describe(fit, grown=None):
    """What the runtime needs of one fit's fingers. grown(P) moves rig points as the hand was widened."""
    d = data(); J, F, R = (d[f'{fit}_{k}'].astype(float) for k in 'JFR')
    B = bound(fit)
    if grown is not None: B = to_hand(grown(from_hand(B.reshape(-1, 3)))).reshape(5, 4, 3)
    return dict(
        frame=flat(d['FR'], 6), at=flat(_rig['hand_l'], 6),
        joints=flat(B),
        # Each bone's frame as bound: side, along, palmar.
        frames=[q for i in range(5) for k in range(3) for q in quat(R[3 * i + k] @ F[i, k])],
        # The thumb is posed from the mannequin's own frames.
        thumb=[q for k in range(3) for q in quat(F[0, k])],
    )


def surface(P, W, fit, side, grown=None):
    """Thickness of each finger bone toward its pad and points over the palm, measured on one mesh."""
    d = data(); F, R = d[fit + '_F'].astype(float), d[fit + '_R'].astype(float)
    C = to_hand(P, side); B = bound(fit)
    if grown is not None: B = to_hand(grown(from_hand(B.reshape(-1, 3)))).reshape(5, 4, 3)
    rad = np.zeros((5, 3))
    for i in range(5):
        for k in range(3):
            a, b = B[i, k], B[i, k + 1]; ax = b - a; L = np.linalg.norm(ax); ax /= L
            pad = (R[3 * i + k] @ F[i, k])[:, 2]
            q = C[W[:, 3 * i + k] > 0.6] - a; t = q @ ax / L
            r = q - np.outer(t * L, ax)
            sel = (t > 0.2) & (t < (0.8 if k == 2 else 0.9))
            if sel.sum() > 4:
                across = np.linalg.norm(r[sel], axis=1)
                rad[i, k] = 0.6 * np.percentile(r[sel] @ pad, 95) + 0.4 * np.percentile(across, 60)
            else: rad[i, k] = rad[i, k - 1] * 0.9 if k else 1.2
    rad[0, 0] = rad[0, 1] * 1.3
    # The palm's face: the outermost point in each cell.
    palm = C[(W[:, 1:].sum(1) < 0.6) & (C[:, 1] > 0)]
    pts, k = [], B[2, 0, 1] / 12
    for y in np.linspace(2.5 * k, B[2, 0, 1] - 0.3, 5):
        for x in np.linspace(B[4, 0, 0] + 0.6, B[1, 0, 0] - 0.3, 4):
            near = palm[np.hypot(palm[:, 0] - x, palm[:, 1] - y) < 1.6 * k]
            if len(near) > 2 and near[:, 2].max() > 1.6 * k: pts.append([x, y, np.percentile(near[:, 2], 90)])
    return dict(rad=flat(rad, 2), palm=flat(pts, 2))
