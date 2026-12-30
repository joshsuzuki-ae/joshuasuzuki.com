"""Builds qb/gfx/players/assets/players.bin from the part folders.

usage: build.py <parts dir> <out.bin> [--bodies DIR] [--only lineman,...]
See README.md.
"""
import os, copy, json, argparse
import numpy as np, cv2
from scipy.spatial import cKDTree
from pack import *
from arm import fit_arm, arm_maps, grow, widen, wrist_weights, tuck_socks
import fingers, hooks

HERE = os.path.dirname(os.path.abspath(__file__))
LEGACY = os.environ.get('LEGACY', os.path.join(HERE, '../../qb/gfx/render/assets/characters'))
FIT = dict(receiver='lean', quarterback='lean', backer='heavy', lineman='heavy')
BASE = dict(receiver=dict(w=0.93, belly=0.04, thigh=0.93), quarterback=dict(w=0.95, belly=0.04, thigh=0.96),
            backer=dict(w=1.07, belly=0.16, thigh=1.12), lineman=dict(w=1.23, belly=0.75, thigh=1.32))
SPAN = dict(receiver=dict(bulk=0.08, belly=0.4, thigh=0.12), quarterback=dict(bulk=0.09, belly=0.4, thigh=0.14),
            backer=dict(bulk=0.08, belly=0.35, thigh=0.14), lineman=dict(bulk=0.08, belly=0.5, thigh=0.12))


def variant(src, base, name, slot=None, recolor=None, **ex):
    m = copy.deepcopy(src.mats[base]); m['name'] = name; e = m.setdefault('extras', {})
    if slot: e['slot'] = slot
    if recolor is not None: e['recolor'] = recolor
    e.update(ex); src.mats[name] = m; return name


def calm(A, B, src, prims, I_, idx):
    """Softens the busiest wrinkles on the old models' cloth."""
    H, W = A.shape[:2]
    cl = [(prims[i]['UV'], prims[i]['I']) for i in idx if re.match('jersey|trim|pants', I_[i]['slot'])]
    if not cl: return A, B
    m = cv2.GaussianBlur(cv2.dilate(cover(cl, W, H).astype(np.uint8), np.ones((15, 15), np.uint8)).astype(np.float32), (0, 0), 4)[..., None]
    n = A[..., :2] - .5
    low = cv2.GaussianBlur(n, (0, 0), 2.2)
    soft = low * 0.85 + (n - low) * 0.6
    A = A.copy(); A[..., :2] = .5 + n * (1 - m) + soft * m
    sh = A[..., 2]; shs = 1 - (1 - cv2.GaussianBlur(sh, (0, 0), 1.5)) * 0.8
    A[..., 2] = sh * (1 - m[..., 0]) + shs * m[..., 0]
    # Coarse triangles reach past the many small islands of these maps:
    # fill what no full-detail triangle covers with the nearest cloth.
    cloth = [(prims[i]['UV'], prims[i]['I']) for i in idx if CLOTH.match(I_[i]['slot'])]
    full = cover([(prims[i]['UV'], prims[i]['I']) for i in idx], W, H)
    inside = cv2.erode(cover(cloth, W, H).astype(np.uint8), np.ones((5, 5), np.uint8)) > 0
    other = cv2.dilate((full & ~cover(cloth, W, H)).astype(np.uint8), np.ones((5, 5), np.uint8)) > 0
    B = B.copy(); B[inside, 0] = np.maximum(B[inside, 0], 0.55)
    gap = ~inside & ~other
    A[gap] = dilate(A, inside)[gap]; B[gap] = dilate(B, inside)[gap]
    return A, B


def field(P, X, Q, k=12, soft=0.012):
    dist, nn = cKDTree(P).query(Q, k=k); w = 1 / (dist + soft) ** 2; w /= w.sum(1, keepdims=True)
    return (X[nn] * w[..., None]).sum(1)


def ring(P, c, ax, lo=-0.02, hi=0.02):
    t = (P - c) @ ax; q = P[(t > lo) & (t < hi)] - c; r = q - (q @ ax)[:, None] * ax; m = r.mean(0)
    return m, np.linalg.norm(r - m, axis=1).mean()


def fit_hand(hand, arm, extend=0.0):
    """Fits a borrowed left hand to the forearm it joins."""
    a, w = rig['lowerarm_l'], rig['hand_l']; ax = unit(w - a)
    end = ((arm['P'] - w) @ ax).max()
    ca, ra = ring(arm['P'], w, ax, end - 0.03, end + 0.001)
    start = ((hand['P'] - w) @ ax).min()
    ch, rh = ring(hand['P'], w, ax, start - 0.001, start + 0.03)
    k = float(np.clip(ra / rh, 0.9, 1.5)); fwd = unit(rig['fingers_l'] - w)
    t = (hand['P'] - w) @ fwd; r = hand['P'] - w - t[:, None] * fwd
    near = 1 - ss(-0.01, 0.07, t); kk = (1 + (k - 1) * 0.45) + (k - 1) * 0.55 * near
    P = w + t[:, None] * fwd + r * kk[:, None] + (ca - ch) * near[:, None]
    gap = max(0.0, start - end) + extend
    P -= ax * (0.012 + gap) * (1 - ss(start, start + 0.05, (hand['P'] - w) @ ax))[:, None]
    return {**hand, 'P': P}


def seat_weight(P, whole=False):
    """How far each point follows its hand off the ball: +left, -right."""
    t = arm_t(P)[0]
    return np.sign(P[:, 0]) * (np.ones(len(P)) if whole else ss(1.25, 1.85, t))


def cuff_of(prims):
    J = np.concatenate([p['P'] for p in prims if p['part'] == 'body' and re.match('jersey|trim', p['mat'])])
    J = J[np.abs(J[:, 0]) > 0.3]
    return round(float(np.percentile(arm_t(J)[0], 99)), 2)


# ------------------------------------------------------------------ old models
def old_models():
    S3 = {b: Src(f'{LEGACY}/{b}.glb', b) for b in ('receiver', 'quarterback', 'lineman')}
    q = S3['quarterback']; d = {p['mat']: p for p in q.prims}
    C = lin(rs(q.im(3), 1024, 1024)); c = cover([(d['skin']['UV'], d['skin']['I'])], 1024, 1024)
    C = C * (SKIN_MEAN / np.median(C[c], 0))
    L = C @ [0.2126, 0.7152, 0.0722]; Lm = SKIN_MEAN @ [0.2126, 0.7152, 0.0722]
    C = 0.5 * C + 0.5 * (L / Lm)[..., None] * SKIN_MEAN
    skin = srgb(C).astype(np.float32)
    for src in S3.values():
        relod([p for p in src.prims if p['mat'] not in ('brows', 'sleeves', 'eyes', 'facemask') and not p['mat'].startswith('helmet')])
        src.cache[3] = skin; src.cache[5] = q.im(5)
        src.cache[4] = np.dstack([np.ones((8, 8)), np.full((8, 8), .55), np.zeros((8, 8))]).astype(np.float32)
        src.mats['skin'].setdefault('extras', {})['skinMean'] = list(prig.SKIN_MEAN)
    return S3


def old_parts(src, b, S3, hands=None):
    d = {p['mat']: p for p in src.prims}; parts = []
    side = -1 if b == 'quarterback' else 1
    arm = sub(d['skin'], lambda c: c[:, 0] * side > 0.27)
    grown = None
    if hands is not None:
        arm = arm if side > 0 else mirror(arm)
        fit = FIT[b]
        _, ratio = fit_arm(arm, fit)
        r = float(ratio[-6:].mean())
        k = float(np.clip(1 + (r - 1) * 0.7, 1, 1.3)); g = 1 + (k - 1) * 0.5
        if k < 1.05: k = g = 1.0
        print(f'  {b}: wrist x{r:.2f} -> {k:.2f}')
        arm, _ = fit_arm(arm, fit, k, k + 0.12)
        C, N, O = arm_maps(arm)
        src.cache[3], src.cache[5], src.cache[4] = C, N, O
        grown = (k, g)
    elif b == 'quarterback':
        hand = sub(arm, lambda c: arm_t(c)[0] > 2.0, part='hand_r'); arm = sub(arm, lambda c: arm_t(c)[0] <= 2.0)
        parts += [hand, {**mirror(hand), 'part': 'hand_l'}]
    else:
        qs = {p['mat']: p for p in S3['quarterback'].prims}['skin']
        h = fit_hand(sub(qs, lambda c: c[:, 0] > 0.4, part='hand_l'), arm)
        parts += [h, {**mirror(h), 'part': 'hand_r'}]
    if grown: arm['seat'] = seat_weight(arm['P'])
    parts += [arm, mirror(arm)]
    for p in src.prims:
        m = p['mat']
        if m in ('brows', 'sleeves', 'skin', 'eyes', 'facemask') or m.startswith('helmet'): continue
        if m == 'gloves':
            parts += [sub(p, lambda c: c[:, 0] > 0, part='glove_l'), sub(p, lambda c: c[:, 0] < 0, part='glove_r')]
        elif m == 'tape':
            tw = sub(p, lambda c: (c[:, 1] > 0.8) & (c[:, 1] < 1.3) & (np.abs(c[:, 0]) < 0.4), part='towel_front' if b == 'quarterback' else 'towel_left',
                     mat=variant(src, 'tape', 'towel', 'towel', True, cloth=1.0))
            if len(tw['I']): parts += [tw, {**mirror(tw), 'part': 'towel_right'}]
            sp = sub(p, lambda c: c[:, 1] < 0.4, part='spat', mat=variant(src, 'tape', 'gear@spat', 'gear', True, cloth=0.6))
            if len(sp['I']): parts.append(sp)
            tm = variant(src, 'tape', 'gear@tape', 'gear', True, cloth=0.6)
            if b == 'quarterback':
                parts.append(sub(p, lambda c: c[:, 0] > 0.4, part='wristband'))
                if grown is None: parts.append(sub(p, lambda c: c[:, 0] < -0.4, part='tape_r', mat=tm))
            elif grown is None:
                parts += [sub(p, lambda c: c[:, 0] > 0.4, part='tape_l', mat=tm), sub(p, lambda c: c[:, 0] < -0.4, part='tape_r', mat=tm)]
        elif m == 'hardware':
            parts.append(sub(p, lambda c: c[:, 0] > 0.4, part='wristband'))
        elif m == 'metal': parts.append(sub(p, lambda c: c[:, 1] < 1.7))
        elif m in ('cleats', 'sole'): parts.append({**p, 'part': 'cleats'})
        elif m == 'socks_low' and hands is not None and 'cleats' in hands: parts.append({**p, 'P': tuck_socks(p['P'], FIT[b])})
        else: parts.append(p)
    parts = [p for p in parts if len(p['I'])]
    if grown:
        for p in parts:
            if p['part'] == 'wristband':
                p['seat'] = seat_weight(p['P'])
    bod = [p for p in parts if p['part'] in ('body', 'towel_front', 'towel_left', 'towel_right', 'tape_l', 'tape_r')]
    allP = np.concatenate([p['P'] for p in bod if p['part'] == 'body']); allD = np.concatenate([p['D'] for p in bod if p['part'] == 'body'])
    F = shape_morphs(allP, allD, 1.0)
    for p in bod: p['morphs'] = {k: (field(allP, v, p['P'], 16, 0.015), np.zeros_like(p['P'])) for k, v in F.items()}
    return parts, grown


def old_extremities(S3, fit, body, skip=()):
    """Hands, gloves and cleats of the old models, fitted to a new body."""
    g = S3['lineman' if fit == 'heavy' else 'receiver']; d = {p['mat']: p for p in g.prims}
    src = Src(None, 'old-ends-' + fit); src.mats = copy.deepcopy(g.mats); src.ims = g.ims; src.cache = dict(g.cache); src.ex = {}
    src.mats['skin'] = copy.deepcopy(S3['quarterback'].mats['skin'])
    arm = sub(join([p for p in body.prims if p['mat'].startswith('skin')]), lambda c: c[:, 0] > 0)
    qs = {p['mat']: p for p in S3['quarterback'].prims}['skin']
    h = fit_hand(sub(qs, lambda c: c[:, 0] > 0.4, part='hand_l'), arm, 0.01)
    gl = sub(d['gloves'], lambda c: c[:, 0] > 0, part='glove_l')
    a, w = rig['lowerarm_l'], rig['hand_l']; ax = unit(w - a)
    end = ((arm['P'] - w) @ ax).max(); start = ((gl['P'] - w) @ ax).min(); t = (gl['P'] - w) @ ax
    gl['P'] = gl['P'] - ax * max(0, start - end + 0.025) * (1 - ss(start, start + 0.06, t))[:, None]
    parts = [h, {**mirror(h), 'part': 'hand_r'}, gl, {**mirror(gl), 'part': 'glove_r'}]
    parts += [{**d[m], 'part': 'cleats'} for m in ('cleats', 'sole')]
    sp = sub(d['tape'], lambda c: c[:, 1] < 0.4, part='spat', mat=variant(src, 'tape', 'gear@spat', 'gear', True, cloth=0.6))
    if len(sp['I']): parts.append(sp)
    src.prims = [p for p in parts if p['part'] not in skip and not (p['part'] == 'spat' and 'cleats' in skip)]
    return src


def load_hands(path, fit):
    """New hands, gloves and cleats. First-person hands need only their full mesh."""
    src = Src(path, 'ends-' + fit); src.rigged = False
    hands = [p for p in src.prims if re.match('(fp)?(hand|glove)_[lr]$', p['part'])]
    W = [fingers.weights(p['P'], fit, p['part'][-1]) for p in hands]
    # Hands built on the reference mannequins get finger bones.
    src.rigged = bool(hands) and all(d < 0.8 for _, d in W)
    if hands and not src.rigged: print(f'  ! {path}: hands do not match the finger rig and stay rigid')
    for p, (w, _) in zip(hands, W):
        p['D'] = wrist_weights(p['P'], p['D'], p['part'][-1]); p['morphs'] = {}
        if src.rigged: p['fing'] = w; p['seat'] = seat_weight(p['P'], not p['part'].startswith('glove'))
        if p['part'].startswith('fphand'): p['mid'] = p['far'] = p['I'][:0]
    # One map serves both pairs of hands where they were painted alike.
    base = lambda m: src.mats[m].get('pbrMetallicRoughness', {}).get('baseColorTexture', {}).get('index')
    if 'skin@fp' in src.mats and 'skin' in src.mats and base('skin') is not None and base('skin@fp') is not None:
        if np.abs(rs(src.im(base('skin')), 256, 256) - rs(src.im(base('skin@fp')), 256, 256)).mean() < 0.004:
            for p in src.prims:
                if p['mat'] == 'skin': p['mat'] = 'skin@fp'
    return src


def polar(P, c):
    dx, dz = P[:, 0] - c[0], P[:, 2] - c[2]; return np.hypot(dx, dz), np.arctan2(dx, dz)


def bins(a, i, N, w=0.13):
    return np.abs((a - i / N * 2 * np.pi + np.pi) % (2 * np.pi) - np.pi) < w


def ring_smooth(v, n=2):
    for _ in range(n): v = (np.roll(v, 1, 0) + 2 * v + np.roll(v, -1, 0)) / 4
    return v


def fill_collar(head, parts, fit):
    """A ring of skin from inside the neck to under the collar, so that no gap shows."""
    c = prig.fit(fit)['P'][prig.interfaces()['neck']].mean(0)
    C = join([p for p in parts if p['part'] == 'body' and re.match('jersey|trim', p['mat'])])
    hp = [p for p in head.prims if p['mat'] == 'skin' and p['part'] == 'body'][0]
    r, a = polar(C['P'], c); hr, ha = polar(hp['P'], c)
    N = 40; R = np.zeros(N); Y = np.zeros(N); D = np.zeros((N, 28)); NR = np.zeros(N); ND = np.zeros((N, 28)); UV = np.zeros((N, 2))
    ok = (C['P'][:, 1] > 1.66) & (r < 0.22)
    for i in range(N):
        m = np.where(ok & bins(a, i, N))[0]
        if len(m) < 4: m = np.where(ok & bins(a, i, N, 0.3))[0]
        m = m[np.argsort(r[m])]
        edge = m[r[m] < r[m[0]] + 0.015]
        R[i] = r[m[0]]; Y[i] = np.percentile(C['P'][edge, 1], 70); D[i] = C['D'][edge].mean(0)
    R, Y, D = ring_smooth(R), ring_smooth(Y), ring_smooth(D)
    for i in range(N):
        m = np.where(bins(ha, i, N, 0.2) & (hp['P'][:, 1] < 1.88))[0]
        k = m[np.argsort(np.abs(hp['P'][m, 1] - (Y[i] + 0.015)))[:6]]
        NR[i] = hr[k].min(); ND[i] = hp['D'][k].mean(0); UV[i] = hp['UV'][k[0]]
    NR, ND = ring_smooth(NR), ring_smooth(ND)
    # profile: (share of the way out, height over the collar's edge)
    prof = [(-0.6, 0.035), (0.0, 0.016), (0.3, 0.002), (0.7, -0.008), (1.0, -0.014), (1.0, -0.04)]
    out = [0, 0, 0, 0, 0.022, 0.03]
    ang = np.arange(N) / N * 2 * np.pi; d = np.c_[np.sin(ang), 0 * ang, np.cos(ang)]
    P, W, T = [], [], []
    for (s, dy), o in zip(prof, out):
        rr = NR - 0.004 + (np.maximum(R, NR + 0.004) - NR + 0.004) * s + o
        rr = np.maximum(rr, 0.03)
        q = c + d * rr[:, None]; q[:, 1] = Y + dy; P.append(q)
        w = np.clip(s * 1.3, 0, 1); W.append(ND * (1 - w) + D * w); T.append(UV[0] + np.c_[d[:, 0], d[:, 2] + s] * 0.004)
    P, W, T = np.concatenate(P), np.concatenate(W), np.concatenate(T)
    I = []
    for j in range(len(prof) - 1):
        for i in range(N):
            i2 = (i + 1) % N; p0, p1, p2, p3 = j * N + i, j * N + i2, (j + 1) * N + i, (j + 1) * N + i2
            I += [[p0, p2, p1], [p1, p2, p3]]
    I = np.array(I)
    fn = np.cross(P[I[:, 1]] - P[I[:, 0]], P[I[:, 2]] - P[I[:, 0]])
    if fn[N * 4:N * 6, 1].mean() < 0: I = I[:, ::-1].copy()
    Nn = unit(vnormals(P, I) * 0.4 + np.tile(d, (len(prof), 1)) * 0.6)
    q = dict(hp); q.update(P=P, N=Nn, UV=T, D=W, I=I, mid=I, far=I[:0], attrs={}, morphs={})
    # coarse copy for the middle level
    idx = np.arange(0, N, 2); rows = [1, 3, 4, 5]; M = []
    for j0, j1 in zip(rows, rows[1:]):
        for u, v in zip(idx, np.roll(idx, -1)):
            p0, p1, p2, p3 = j0 * N + u, j0 * N + v, j1 * N + u, j1 * N + v
            M += [[p0, p2, p1], [p1, p2, p3]]
    M = np.array(M)
    if fn[N * 4:N * 6, 1].mean() < 0: M = M[:, ::-1].copy()
    q['mid'] = M
    head.prims.append(q)


# ------------------------------------------------------------------ new parts
def where(root, rel):
    return hooks.chain('path', f'{root}/{rel}', rel)


def load_faces(root):
    at = where(root, 'faces/faces/faces.json'); here = os.path.dirname(at)
    fs = json.load(open(at))
    if isinstance(fs, dict): fs = fs['faces']
    for f in fs:
        for k in ('albedo', 'normal', 'orm', 'hairmask'):
            if f.get(k): f[k] = os.path.join(here, f[k])
    return hooks.chain('faces', fs)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('parts'); ap.add_argument('out')
    ap.add_argument('--bodies', default='', help='folder of body_<build>.glb'); ap.add_argument('--only', default='', help='take only these builds from it')
    ap.add_argument('--hands', default='hands', help="folder of hands_<fit>.glb, or 'none'"); ap.add_argument('--hair', action='store_true', help='include hair below the helmet')
    ap.add_argument('--drop', default='mouthguard', help='parts to leave out'); ap.add_argument('--face', type=int, default=448)
    ap.add_argument('--body', type=int, default=1344); ap.add_argument('--helmet', type=int, default=832)
    ap.add_argument('--qa', type=int, default=86); ap.add_argument('--qb', type=int, default=84)
    ap.add_argument('--scale', type=float, default=1.0)
    ap.add_argument('--most', type=int, default=3712, help='tallest atlas; 3712 rows hold about 97 MB')
    ap.add_argument('--bscale', type=float, default=0.5)
    A = ap.parse_args()
    hooks.call('args', A)
    drop = set(filter(None, A.drop.split(',')))
    keep = lambda src: setattr(src, 'prims', [p for p in src.prims if p['part'] not in drop and not (not A.hair and p['part'].startswith('hair'))]) or src

    pk = Pack(); S3 = old_models(); faces = load_faces(A.parts)
    cal = json.load(open(os.path.join(HERE, 'rigs.json')))
    skin_uvs = []
    for src in S3.values():
        k = [p for p in src.prims if p['mat'] == 'skin'][0]
        skin_uvs.append((k['UV'], np.concatenate([k[l][np.abs(k['P'][k[l]].mean(1)[:, 0]) > 0.27] for l in ('I', 'mid', 'far')])))
    heads = {f: keep(Src(where(A.parts, f'faces/head_{f}.glb'), 'head-' + f)) for f in ('lean', 'heavy')}
    hp = heads['lean'].prims[0]; face_uvs = [(hp['UV'], np.concatenate([hp[l] for l in ('I', 'mid', 'far') if hp.get(l) is not None]))]

    def add_head(src, prefix, fit):
        mine = [f for f in faces if fit in f.get('fits', ['lean', 'heavy'])]
        pk.add(src, prefix, size=384, skin=A.face, eye=192, faces=mine, face_set='faces', rename={'body': 'head'},
               opts=dict(share={3: 'eyes'}, gear_share='hair', face_uvs=face_uvs, outside=True, arms=False, all_faces=faces))
        return [dict(name=f['name'], tones=f['tones'], morph=i, at=pk.shared['faces'][faces.index(f)], **({'hair': f['hair']} if 'hair' in f else {})) for i, f in enumerate(mine)]

    ends = {}; grips = {}
    def hands_of(fit):
        hf = where(A.parts, f'{A.hands}/hands_{fit}.glb')
        if fit not in ends: ends[fit] = keep(load_hands(hf, fit)) if A.hands and os.path.exists(hf) else None
        return ends[fit]

    def add_ends(fit, ext=None):
        src = hands_of(fit)
        if src is None: return set()
        if ('ends-' + fit) not in done:
            if ext: src.prims = [grow(p, fit, *ext) if re.match('(fp)?(hand|glove)_', p['part']) else p for p in src.prims]
            if src.rigged:
                grown = (lambda P: widen(P, fit, *ext)) if ext and (abs(ext[0] - 1) > 1e-3 or abs(ext[1] - 1) > 1e-3) else None
                G = fingers.describe(fit, grown); G['surf'] = {}
                for kind in ('hand', 'glove'):
                    own = [p for p in src.prims if p['part'] in (kind + '_l', 'fp' + kind + '_l')]
                    if own:
                        own = max(own, key=lambda p: len(p['P']))
                        G['surf'][kind] = fingers.surface(own['P'], own['fing'], fit, 'l', grown)
                grips['ends-' + fit] = G
            pk.add(src, 'ends-' + fit, size=768, skin=448, opts=dict(skin_sizes={p['part']: 896 for p in src.prims if p['mat'] == 'skin@fp'}))
            done['ends-' + fit] = 1
        return {p['part'] for p in src.prims}

    for f in ('lean', 'heavy'):
        pk.add(keep(Src(where(A.parts, f'helmet/helmet_{f}.glb'), 'helmet-' + f)), 'helmet-' + f, size=A.helmet, opts=dict(outside=True))

    new = {}
    for b in ('receiver', 'backer', 'lineman'):
        p = where(A.parts, f'{A.bodies or "bodies"}/body_{b}.glb')
        if (A.bodies or p != f'{A.parts}/bodies/body_{b}.glb') and os.path.exists(p) and (not A.only or b in A.only.split(',')): new[b] = p
    bodies = {}; done = {}
    for b, path in new.items():
        src = keep(Src(path, b)); fit = src.ex.get('fit', FIT[b])
        if hands_of(fit) is not None and hands_of(fit).rigged:
            for p in src.prims:
                if p['mat'].startswith('skin') or p['part'] == 'wristband': p['seat'] = seat_weight(p['P']) * (np.abs(p['P'][:, 0]) > 0.3)
                if p['mat'].startswith('skin'):
                    for sd, sg in (('l', 1), ('r', -1)):
                        on = p['P'][:, 0] * sg > 0.3; p['D'] = p['D'].copy(); p['D'][on] = wrist_weights(p['P'][on], p['D'][on], sd)
        if fit not in done: done[fit] = add_head(heads[fit], 'head-' + fit, fit)
        sets = [b, 'head-' + fit, 'helmet-' + fit]
        pk.add(src, b, size=A.body, skin=768, auto_morph=0 if any('bulk' in p['morphs'] for p in src.prims) else 1.0, bump=1.1)
        have = add_ends(fit)
        if have: sets.append('ends-' + fit)
        rest = old_extremities(S3, fit, src, have)
        if rest.prims:
            pk.add(rest, 'ends-' + b, size=640, skin=1024, opts=dict(share={3: 'lskin'}, skin_uvs=skin_uvs, crop=False))
            sets.append('ends-' + b)
        bodies[b] = dict(sets=sets, faces=done[fit], base=BASE[b], span=SPAN[b], cuff=cuff_of(src.prims))

    pick = {}
    for role in ('quarterback', 'receiver', 'backer', 'lineman'):
        want = 'receiver' if role == 'quarterback' else role
        if want in bodies: pick[role] = want; continue
        b = 'receiver' if role == 'backer' else role
        pick[role] = b
        if b in bodies: continue
        src = copy.copy(S3[b]); src.mats = dict(src.mats); src.cache = dict(src.cache)
        fit = FIT[b]; hs = hands_of(fit); hp_ = {p['part']: p for p in hs.prims} if hs else {}
        src.prims, grown = old_parts(src, b, S3, hp_ if 'hand_l' in hp_ else None)
        more = []
        if grown:
            have = add_ends(fit, grown); more = ['ends-' + fit]
            src.prims = [p for p in src.prims if p['part'] not in have and not (p['part'] == 'spat' and 'cleats' in have)]
        hn = 'head-' + fit + '-old'
        if hn not in done:
            h = Src(None, hn); h.mats, h.ims, h.ex, h.cache = heads[fit].mats, heads[fit].ims, heads[fit].ex, heads[fit].cache
            h.prims = [dict(p) for p in heads[fit].prims]
            fill_collar(h, src.prims, fit)
            done[hn] = add_head(h, hn, fit)
        fl = done[hn]
        own = dict(share={3: 'farm'}, skin_uvs=[(src.prims[0]['UV'], src.prims[0]['I'])]) if more else dict(share={3: 'lskin'}, skin_uvs=skin_uvs)
        pk.add(src, b, size=A.body, skin=512 if more else 1024, bump=1.25, opts=dict(gear_fix=calm, crop=False, **own))
        base = dict(BASE[b]); span = dict(SPAN[b])
        if b == 'receiver': span.update(bulk=0.11, thigh=0.2)
        if b == 'lineman': base.update(belly=0.85); span.update(bellyMin=-0.5)
        bodies[b] = dict(sets=[b, hn, 'helmet-' + fit, *more], faces=fl, base=base, span=span, cuff=cuff_of(src.prims), taped=b == 'lineman')

    rigs = {b: dict(extras=cal[b]['extras'], calibration=cal[b]['calibration']) for b in cal}
    meta = dict(bodies=bodies, rigs=rigs, pick=pick, grips=grips)
    hooks.call('extra', pk, meta, A)
    pk.write(A.out, meta, width=4096, bscale=A.bscale, qa=A.qa, qb=A.qb, scale=A.scale, most=A.most)


if __name__ == '__main__': main()
