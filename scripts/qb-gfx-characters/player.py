"""Builds one dressed player as a dict of material slot -> skinned Mesh."""
import numpy as np
from scipy.ndimage import gaussian_filter1d
from scipy.spatial import cKDTree
import body as B
import cloth
import gear
import rig
import shape
from builds import BUILDS
from mlib import norm, smoothstep as ss, lerp, vnormals, laplace
from shape import wsum
from mesh import Mesh, carve, inside, merge, grid, outward, blob

BI = rig.BI
NB = len(rig.BONES)
SH = rig.j("upperarm_l")
NECK = rig.j("neck_01")
KNEE = rig.j("calf_l")


def band(f, lo, hi):
    """The two half-spaces that bound a stripe."""
    return [lambda V: f(V) - lo, lambda V: hi - f(V)]


def rigid(m, bone):
    W = np.zeros((len(m.V), NB))
    W[:, BI[bone]] = 1
    m.A["W"] = W
    return m


def arm_t(P):
    """Position along the arm: 0 shoulder, 1 elbow, 2 wrist."""
    Q = P.copy()
    Q[:, 0] = np.abs(Q[:, 0])
    a, b, c = SH, rig.j("lowerarm_l"), rig.j("hand_l")
    def pr(a, b):
        d = b - a
        t = (Q - a) @ d / (d @ d)
        dist = np.linalg.norm(Q - (a + np.clip(t, -0.5, 1.5)[:, None] * d), axis=1)
        return t, dist
    t1, _ = pr(a, b)
    t2, _ = pr(b, c)
    k = ss(0.85, 1.15, t1)
    return lerp(t1, 1 + t2, k)


def middle(Q):
    """Centre of the trousers' left leg at each height, smoothed."""
    M = shape.mirror(Q)
    ys = np.arange(M[:, 1].min() + 0.005, M[:, 1].max(), 0.02)
    c = []
    for y in ys:
        S = M[np.abs(M[:, 1] - y) < 0.015]
        lo, hi = S.min(0), S.max(0)
        c.append([(lo[0] + hi[0]) / 2 if y < 0.95 else 0.12, min((lo[2] + hi[2]) / 2 - 0.008, 0.0)])
    c = np.array(c)
    return ys, gaussian_filter1d(c, 3.0, axis=0, mode="nearest")


def outside(V, mid):
    ys, c = mid
    M = shape.mirror(V)
    return np.stack([M[:, 0] - np.interp(M[:, 1], ys, c[:, 0]), M[:, 2] - np.interp(M[:, 1], ys, c[:, 1])], 1)


A_SIDE = np.cross(shape.UA, shape.UOUT)


def upper_arm(V):
    """Distance along the left upper arm, angle round it and the radial offset."""
    R = shape.mirror(V) - SH
    along = R @ shape.UA
    R = R - along[:, None] * shape.UA
    return along, np.arctan2(R @ A_SIDE, R @ shape.UOUT), R


def round_cuffs(V, E, bd, edge):
    """Moves each cuff onto a smooth ring and eases the sleeve above it."""
    for sg in (1, -1):
        ring = edge & (V[:, 0] * sg > 0)
        if ring.sum() < 8:
            continue
        P = V[ring]
        along, _, R = upper_arm(P)
        mid = R.mean(0)
        R = R - mid
        a = np.arctan2(R @ A_SIDE, R @ shape.UOUT)
        basis = lambda a: np.stack([np.ones_like(a)] + [f(k * a) for k in (1, 2, 3) for f in (np.sin, np.cos)], 1)
        fit = lambda v: basis(a) @ np.linalg.lstsq(basis(a), v, rcond=None)[0]
        goal = shape.flipx(P, SH + fit(along)[:, None] * shape.UA + mid + norm(R) * fit(np.linalg.norm(R, axis=1))[:, None])
        d, i = cKDTree(P).query(V, k=6)
        w = 1 / (d + 0.004) ** 2
        move = ((goal - P)[i] * w[..., None]).sum(1) / w.sum(1, keepdims=True)
        k = (1 - ss(0.0, 0.06, d[:, 0]))[:, None]
        V = V + move * k
        V[ring] = goal
        V = lerp(V, laplace(V, E, 6, 0.5, fixed=bd, taubin=True), k * ~bd[:, None])
    return V


def smooth_border(m, n=8):
    D = m.border_edges()
    V = m.V.copy()
    c = np.bincount(D.ravel(), minlength=len(V))
    i = c > 0
    for _ in range(n):
        S = np.zeros_like(V)
        np.add.at(S, D[:, 0], V[D[:, 1]])
        np.add.at(S, D[:, 1], V[D[:, 0]])
        V[i] = 0.5 * V[i] + 0.5 * S[i] / c[i, None]
    return V


def rings(m, y0, y1, lift, n=40, rows=3):
    """A clean band shrink-wrapped round the waist."""
    a = np.linspace(0, 2 * np.pi, n, endpoint=False)
    sel = (m.V[:, 1] > y0 - 0.03) & (m.V[:, 1] < y1 + 0.03)
    Q = m.V[sel]
    cz = (Q[:, 2].min() + Q[:, 2].max()) / 2
    ang = np.arctan2(Q[:, 0], Q[:, 2] - cz)
    rad = np.hypot(Q[:, 0], Q[:, 2] - cz)
    G = np.zeros((n, rows, 3))
    for jv, y in enumerate(np.linspace(y0, y1, rows)):
        r = np.zeros(n)
        for i, t in enumerate(a):
            da = np.abs((ang - t + np.pi) % (2 * np.pi) - np.pi)
            near = (da < 0.15) & (np.abs(Q[:, 1] - y) < 0.02)
            r[i] = rad[near].max() if near.any() else 0
        r[r == 0] = r.mean() if r.any() else 0.1
        r = np.maximum(r, (np.roll(r, 1) + np.roll(r, -1) + r) / 3)
        r = (np.roll(r, 1) + np.roll(r, -1) + 2 * r) / 4 + lift
        G[:, jv] = np.stack([np.sin(a) * r, np.full(n, y), cz + np.cos(a) * r], 1)
    return outward(grid(G, close_u=True), np.array([0, (y0 + y1) / 2, cz]))


def round_collar(m, edge):
    """Moves the neck opening onto a smooth closed curve and eases the cloth around it."""
    E = m.V[edge]
    cz = E[:, 2].mean()
    ang = lambda V: np.arctan2(V[:, 0], V[:, 2] - cz)
    basis = lambda a: np.stack([np.ones_like(a), np.cos(a), np.cos(2 * a), np.cos(3 * a)], 1)
    a = ang(E)
    fit = lambda v: np.linalg.lstsq(basis(a), v, rcond=None)[0]
    r = basis(a) @ fit(np.hypot(E[:, 0], E[:, 2] - cz))
    goal = np.stack([r * np.sin(a), basis(a) @ fit(E[:, 1]), cz + r * np.cos(a)], 1)
    d, i = cKDTree(E).query(m.V, k=6)
    w = 1 / (d + 0.004) ** 2
    move = ((goal - E)[i] * w[..., None]).sum(1) / w.sum(1, keepdims=True)
    k = 1 - ss(0.0, 0.07, d[:, 0])
    k[edge] = 1
    V = m.V + move * k[:, None]
    V[edge] = goal
    S = laplace(V, m.E(), 4, 0.5, fixed=m.border())
    return lerp(V, S, k[:, None] * ~m.border()[:, None])


def relax_out(Q, base, N, E, fixed, n=8, k=0.5):
    """Smooths like stretched cloth: fills hollows, never sinks under `base`."""
    for _ in range(n):
        Q = laplace(Q, E, 2, k, fixed=fixed)
        d = ((Q - base) * N).sum(1, keepdims=True)
        Q = Q - N * np.minimum(d, 0)
    return Q


class Builder:
    def __init__(self, name):
        self.name = name
        self.cfg = cfg = BUILDS[name]
        self.heavy = cfg.get("heavy", False)
        self.waist = 1.075 if self.heavy else 1.095
        self.hemy = KNEE[1] - (0.105 if self.heavy else 0.095)
        self.sleeve = 0.50 if self.heavy else 0.60
        raw = B.morph(cfg["targets"])
        V, s = B.stand(raw)
        V[:, 1] += rig.SOLE
        V = B.refit(V, rig.R)
        self.s = s
        self.W = B.shared_weights()
        self.b = B.base()
        self.Fc = self.b["F"][self.b["G"] == "helper-tights"]
        V = shape.reshape(V, self.W, self.Fc, cfg["form"])
        self.V = B.curl_fingers(V, (14, 24, 16))
        self.slots = {}
        a, b = gear.STRIPE
        self.cuts = {"helmet": [("helmet_stripe", band(lambda V: V[:, 0], -a, a)), ("helmet_stripe2", band(lambda V: V[:, 0], -b, b))]}
        self.Fb = self.b["F"][self.b["G"] == "body"]
        self.FTb = self.b["FT"][self.b["G"] == "body"]
        self.N = vnormals(self.V, self.Fb)
        self.jfolds = cloth.jersey_folds(self.waist, self.heavy, self.sleeve, cfg["seed"])
        self.pfolds = cloth.pants_folds(self.hemy, self.waist, cfg["seed"] + 40)

    def add(self, slot, m):
        if len(m.F):
            self.slots.setdefault(slot, []).append(m)

    def proxy(self, path):
        P, T, F, FT, I, Wt = B.read_mhclo(f"{B.SYS}/{path}", self.V / self.s)
        return uv_split(P * self.s, T, F, FT, self.W)

    # ------------------------------------------------------------ cloth base
    def cloth(self):
        m = Mesh(self.V, self.Fc, {"W": self.W}).compact()
        m = m.split(m.V[:, 1] - 0.07, keep=1)
        m.V = laplace(m.V, m.E(), 4, 0.5, fixed=m.border(), taubin=True)
        return m

    def jersey(self, base):
        cfg = self.cfg
        W = base.A["W"]
        m = base.copy()
        m.A["t"] = arm_t(m.V)[:, None]
        m.A["arm"] = wsum(W, "upperarm", "lowerarm", "hand")[:, None]
        m = m.split(m.V[:, 1] - (self.waist + 0.010), keep=1)
        cut = self.sleeve_field(m.A)
        m = m.split(cut, keep=1)
        m = m.split(self.neck_field(m.V), keep=1)
        m.V = smooth_border(m)
        m = m.subdivide()
        m.V = laplace(m.V, m.E(), 3, 0.4, fixed=m.border(), taubin=True)
        m = m.subdivide()
        m.V = laplace(m.V, m.E(), 4, 0.4, fixed=m.border(), taubin=True)
        E, N = m.E(), m.N()
        P = m.V.copy()
        t, arm = m.A["t"][:, 0], m.A["arm"][:, 0]
        bd = m.border()
        Q, soft = self.shape_pads(P, N, E, bd, t, arm, cfg["pad"])
        Q = self.fit_cuffs(Q, E, bd, t, arm)
        cuffv = bd & (self.sleeve_field(m.A) < 0.015) & (arm > 0.3)
        Q = round_cuffs(Q, E, bd, cuffv)
        self.asrc = arm
        Qn = vnormals(Q, m.F)
        self.soft = soft
        f = 0.65 * self.jfolds(Q, arm, 0.012) * soft * np.maximum(1 - arm, ss(0.0, 0.025, (self.sleeve - t) * 0.28))
        if self.name == "lineman":
            # follow the outermost line of the flank, flatter under the panel
            ys = np.linspace(self.waist, SH[1] - 0.15, 8)
            zs = []
            for y in ys:
                S = Q[(np.abs(Q[:, 1] - y) < 0.02) & (arm < 0.3)]
                zs.append(S[np.abs(S[:, 0]) > np.abs(S[:, 0]).max() - 0.012, 2].mean())
            k, c0 = np.polyfit(ys, zs, 1)
            self.flank = lambda V: V[:, 2] - (k * V[:, 1] + c0)
            f *= np.maximum(arm, 0.3 + 0.7 * ss(0.03, 0.07, np.abs(self.flank(Q))))
        Q = Q + Qn * (f * ~bd)[:, None]
        # shoulder-pad weights: the cap rides the pad bone
        W = m.A["W"].copy()
        for s, sg in (("l", 1), ("r", -1)):
            x = P[:, 0] * sg
            cap = ss(SH[0] - 0.07, SH[0] + 0.03, x) * (1 - ss(0.20, 0.44, t)) * ss(SH[1] - 0.12, SH[1] - 0.02, P[:, 1])
            torso = ss(SH[1] - 0.2, SH[1] - 0.08, P[:, 1]) * (1 - ss(-0.02, 0.12, t)) * (x > 0) * arm
            W[:, BI["spine_03"]] += W[:, BI[f"upperarm_{s}"]] * torso * 0.8
            W[:, BI[f"upperarm_{s}"]] *= 1 - torso * 0.8
            W *= (1 - cap * 0.7)[:, None]
            W[:, BI[f"pad_{s}"]] += cap * 0.7
        nw = W[:, BI["neck_01"]].copy()
        W[:, BI["spine_03"]] += nw * 0.7
        W[:, BI["neck_01"]] *= 0.3
        m.A["W"] = laplace(W, E, 12)
        m.V = Q
        edge = m.border() & (self.neck_field(P) < 0.02)
        m.V = round_collar(m, edge)
        D_ = m.border_edges()
        D_ = D_[edge[D_[:, 0]]]
        rimpts = (m.V[D_[:, :1]] + (m.V[D_[:, 1]] - m.V[D_[:, 0]])[:, None] * np.linspace(0, 1, 6)[None, :, None]).reshape(-1, 3)
        m.A["nd"] = cKDTree(rimpts).query(m.V)[0][:, None]
        # the ribbed collar stands a little proud of the cloth
        m.V = m.V + m.N() * (0.0025 * (1 - ss(0.012, 0.024, m.A["nd"][:, 0])))[:, None]
        self.jtree = m
        rim = m.hem(0.010, 0.02, idx=edge)
        back = lambda V: shape.flipx(V, np.tile(-shape.UA, (len(V), 1)))
        rim = rim.hem(0.008, 0.015, idx=cuffv, fold=lambda V: (shape.flipx(V, norm(upper_arm(V)[2])), back(V)))
        collar = cKDTree(rimpts)
        end = self.sleeve * 0.28
        cuff = lambda V: end - arm_t(V) * 0.28
        onarm = lambda V: 0.2 * (self.lookup(V)[0] - 0.6)
        rules = [("trim", [lambda V: 0.015 - collar.query(V)[0]])]
        if self.name == "lineman":
            # a panel down each flank from the armpit to the belt
            flank = self.flank
            gate = [lambda V: SH[1] - 0.17 - V[:, 1], lambda V: np.abs(V[:, 0]) - 0.12]
            rules += [("trim", band(flank, -0.022, 0.022) + gate), ("trim2", band(flank, -0.033, 0.033) + gate)]
        else:
            rules += [("trim", band(cuff, 0.046, 0.070) + [onarm]), ("trim2", band(cuff, 0.032, 0.046) + [onarm])]
        self.zones(rim, "jersey", rules)

    def fit_cuffs(self, Q, E, bd, t, arm):
        """Keeps each sleeve outside the arm it covers and draws it snug near the cuff."""
        K = shape.mirror(self.V[:13380])
        tk, ck = shape.arm_frame(K)
        sel = (self.V[:13380, 0] > 0) & (wsum(self.W[:13380], "upperarm", "lowerarm") > 0.6) & (np.abs(tk - self.sleeve) < 0.2)
        sel &= np.linalg.norm(K - ck, axis=1) < 0.19
        K, tk, ck = K[sel], tk[sel], ck[sel]
        side = A_SIDE
        polar = lambda r: (np.arctan2(r @ side, r @ shape.UOUT), np.linalg.norm(r, axis=1))
        ka, kr = polar(K - ck)
        M = shape.mirror(Q)
        tq, cq = shape.arm_frame(Q)
        R = M - cq
        qa, qr = polar(R)
        k = ss(0.3, 0.6, arm) * ss(self.sleeve - 0.2, self.sleeve - 0.06, tq)
        i = np.where(k > 0)[0]
        da = np.abs((qa[i, None] - ka[None] + np.pi) % (2 * np.pi) - np.pi)
        near = (da < 0.35) & (np.abs(tk[None] - np.minimum(tq[i, None], self.sleeve)) < 0.06)
        best = np.where(near, kr[None], 0).max(1)
        want = best + 0.006
        d = np.clip(want - qr[i], -0.012, 0.02) * (best > 0) * k[i]
        D = np.zeros(len(Q))
        D[i] = d
        D = laplace(D, E, 10, 0.6)
        return Q + shape.flipx(Q, norm(R) * D[:, None])

    def sleeve_field(self, A):
        """Distance left before the sleeve hem; continuous so the edge is clean."""
        return np.maximum((self.sleeve - A["t"][:, 0]) * 0.28, (0.3 - A["arm"][:, 0]) * 0.1)

    def neck_field(self, P):
        dx = P[:, 0]
        dz = P[:, 2] - (NECK[2] + 0.02)
        r = np.hypot(dx, dz)
        vee = np.clip(1 - np.abs(dx) / 0.06, 0, 1) * ss(0.0, 0.07, dz)
        rad = 0.096 if self.heavy else 0.080
        # a tilted cutting plane rising toward the back of the neck
        h = NECK[1] + 0.000 - 0.40 * np.maximum(dz, 0) - 0.030 * vee - 0.15 * np.minimum(dz, 0)
        return np.minimum(np.maximum(r - rad, h - P[:, 1]), h + 0.035 - P[:, 1] + np.maximum(r - 0.13, 0))

    def shape_pads(self, P, N, E, bd, t, arm, k):
        """Returns the padded surface and how free the cloth is to fold there."""
        x, y, z = np.abs(P[:, 0]), P[:, 1], P[:, 2]
        ta = np.where(arm > 0.2, t, np.minimum(t, 0.0))
        torso = 1 - ss(0.02, 0.16, ta)
        d = cloth.yoke_line(P, k)
        onplate = ss(-0.006, 0.010, d) * torso
        # cloth hangs from the plates' edge down to the body
        hang = ss(-0.11, 0.0, d) * (0.65 if self.heavy else 0.5) * torso * ss(0.15, 0.6, np.abs(N[:, 2]))
        cover = np.maximum(onplate, hang)

        # section of the chest and back shell
        ref = (y > SH[1] - 0.2) & (y < SH[1] - 0.05) & (x < 0.12)
        zf = np.percentile(P[ref, 2], 97) + 0.030 * k
        zb = np.percentile(P[ref, 2], 3) - 0.030 * k
        zc, hz = (zf + zb) / 2, (zf - zb) / 2
        hw = (0.232 if self.heavy else 0.205)
        top = y - (SH[1] - 0.02)
        shrink = np.sqrt(np.clip(1 - (np.maximum(top, 0) / 0.16) ** 2, 0.05, 1))
        e = 3.0
        rx, rz = x / hw, (z - zc) / hz
        # move out along depth mainly, so the flanks stay fitted
        want = np.sqrt(np.clip((1 - np.clip(rx, 0, 1) ** e), 0, 1) ** (2 / e)) * hz * shrink
        goal = np.stack([P[:, 0], y, zc + np.sign(rz) * np.maximum(np.abs(z - zc), want)], 1)
        flank = 0.006 * onplate * ss(0.1, 0.18, x)
        Q = lerp(P + N * 0.003 + N * flank[:, None], goal, (cover * ss(0.1, 0.5, np.abs(N[:, 2])))[:, None])

        # shoulder arch: a flat run out from the neck
        lift = (SH[1] + 0.080 + 0.026 * k + (0.008 if self.heavy else 0)) - 0.14 * np.maximum(x - 0.12, 0) - 2.5 * np.maximum(x - 0.22, 0) ** 2
        arch = lift - (9.0 if not self.heavy else 7.0) * np.maximum(np.abs(z - SH[2] + 0.005) - 0.045, 0) ** 2
        up = ss(0.2, 0.75, N[:, 1]) * ss(0.06, 0.13, x) * (1 - ss(0.12, 0.36, ta))
        Q[:, 1] += np.clip(arch - Q[:, 1], 0, 0.06) * up
        # fill between the arch and the plates
        Q += N * (0.022 * k * ss(SH[1] - 0.10, SH[1], y) * (1 - ss(0.05, 0.25, ta)) * ss(0.08, 0.15, x) * (1 - up))[:, None]

        # deltoid cap: a rounded shield over the outside of the shoulder
        Mq = shape.mirror(P)
        rel = Mq - SH
        along, ang = shape.arm_coords(P)
        radial = norm(rel - along[:, None] * shape.UA)
        outw = np.cos(ang)  # 1 on the outside of the arm
        edge = (0.075 if self.heavy else 0.085) * k
        capm = (1 - ss(edge - 0.012, edge + 0.03, along - 0.03 * (1 - outw))) * ss(-0.55, -0.1, outw) * ss(-0.10, -0.02, along)
        capm *= np.maximum(arm, ss(0.17, 0.21, x))
        capT = (0.026 if self.heavy else 0.030) * k * capm
        D = shape.flipx(P, radial * capT[:, None])
        Q += D + N * (0.006 * arm + 0.004 * ss(0.3, self.sleeve - 0.05, t) * arm)[:, None]
        # epaulet over the cap
        ep = (1 - ss(0.02, 0.035, along)) * ss(0.3, 0.6, outw) * ss(-0.06, -0.02, along)
        Q += shape.flipx(P, radial * (0.008 * k * ep)[:, None])

        if "flak" in self.cfg["dress"]:
            Q += N * (0.008 * ss(1.22, 1.25, y) * (1 - arm) * (1 - onplate))[:, None]
        nk = self.neck_field(P)
        fade = lerp(0.3, 1, ss(0.0, 0.06, nk)) * ss(self.waist + 0.01, self.waist + 0.07, y)
        Q = P + (Q - P) * fade[:, None]
        hard = np.maximum(onplate, capm)
        S = relax_out(Q, P + N * 0.002, N, E, bd, 14)
        S = laplace(S, E, 8, 0.5, fixed=bd, taubin=True)
        # cloth stretched taut across chest and back
        mid = (ss(0.14, 0.04, x) * ss(-0.08, 0.0, d) * ss(SH[1] + 0.06, SH[1], y))[:, None]
        S = lerp(S, relax_out(laplace(S, E, 10, 0.6, fixed=bd), S - N * 0.003, N, E, bd, 3), mid)
        # keep plate edges legible
        S2 = laplace(Q, E, 8, 0.5, fixed=bd, taubin=True)
        keep = (0.3 * np.exp(-(d / 0.02) ** 2) * torso)[:, None]
        Q = lerp(S, S2, keep)
        soft = (1 - 0.8 * laplace(hard, E, 6)) * ss(self.waist + 0.01, self.waist + 0.05, y) * ss(0.01, 0.05, nk)
        return Q, np.clip(soft + 0.25 * hang, 0, 1)

    def lookup(self, P):
        """Arm weight, looseness and collar distance of the jersey at P."""
        if not hasattr(self, "_kd"):
            self._kd = cKDTree(self.jtree.V)
            self._at = np.stack([self.asrc, self.soft, self.jtree.A["nd"][:, 0]], 1)
        d, i = self._kd.query(P, k=4, workers=2)
        w = 1 / (d + 0.002) ** 2
        return ((self._at[i] * w[..., None]).sum(1) / w.sum(1, keepdims=True)).T

    def zones(self, m, main, rules):
        """Splits m into named zones and adds them. Each rule is (slot, fields)
        and claims faces inside all its fields; earlier rules win. The rules
        are kept so a reduced mesh can be cut again."""
        rim = m
        for _, fs in rules:
            rim = carve(rim, fs)
        rim.A["N"] = rim.N()
        self.cuts[main] = rules
        C = rim.V[rim.F].mean(1)
        lab = np.array(["base"] * len(rim.F), dtype=object)
        for slot, fs in reversed(rules):
            lab[inside(fs, C)] = slot
        for l in sorted(set(lab)):
            self.add(main if l == "base" else l, rim.subset(lab == l))

    # ------------------------------------------------------------ pants
    def pants(self, base):
        m = base.copy()
        hem_y, waist = self.hemy, self.waist
        m = m.split((waist + 0.02) - m.V[:, 1], keep=1)
        m = m.split(m.V[:, 1] - hem_y, keep=1)
        m = m.subdivide()
        m.V = laplace(m.V, m.E(), 6, 0.5, fixed=m.border(), taubin=True)
        m = m.subdivide()
        E, bd = m.E(), m.border()
        m.V = laplace(m.V, E, 6, 0.5, fixed=bd, taubin=True)
        P, N = m.V.copy(), m.N()
        u, y = cloth.leg_uv(P)
        kp = 0.7 if self.heavy else 1.0
        thick = sum(h * kp * (1 - ss(0.82, 1.08, cloth.pad_r(u, y, p))) for p, h in zip(cloth.LEG_PADS, (0.011, 0.010, 0.010)))
        tail = 0.008 * (1 - ss(0.7, 1.1, np.hypot(P[:, 0] / 0.06, (y - 1.01) / 0.06))) * (P[:, 2] < 0)
        thick = np.maximum(thick, tail) + 0.005
        thick = laplace(thick * (1 - 0.7 * ss(waist - 0.06, waist, y)), E, 3)
        thick = thick * (ss(hem_y, hem_y + 0.03, y) * 0.8 + 0.2) + 0.004 * ss(hem_y + 0.06, hem_y, y)
        Q = relax_out(P + N * thick[:, None], P + N * (thick * 0.6)[:, None], N, E, bd, 6)
        # displacement stays even where the cut hem left crowded vertices
        D = laplace(Q - P, E, 12, 0.6)
        Q = P + lerp(D, Q - P, ss(hem_y + 0.04, hem_y + 0.10, y)[:, None])
        Q = Q + N * (0.7 * self.pfolds(Q, 0.012) * ~bd)[:, None]
        # cloth spans the cleft of the seat
        seat = (np.exp(-(Q[:, 0] / 0.07) ** 2) * ss(0.9, 0.96, y) * ss(0.0, -0.05, Q[:, 2]))[:, None]
        Q = lerp(Q, relax_out(laplace(Q, E, 40, 0.7, fixed=bd), Q - N * 0.002, N, E, bd, 10), seat)
        Q = shape.soften_inner(Q, m.A["W"])
        m.V = Q
        # blend the inner thighs so heavy legs do not tear at the crotch
        W = m.A["W"]
        inner = np.exp(-(Q[:, 0] / 0.07) ** 2) * ss(0.7, 0.88, Q[:, 1])
        m.A["W"] = lerp(W, laplace(W, E, 40, 0.7), inner[:, None])
        self.ptree = Mesh(Q, np.zeros((0, 3)), {"W": m.A["W"]})
        self.pants_mesh = Q
        m = m.hem(0.011, 0.012, sel=lambda c: c[:, 1] < 0.7, fold=lambda V: (
            norm((V - shape.flipx(V, shape.shin_c(V[:, 1]))) * [1, 0, 1]), np.tile([0, 1.0, 0], (len(V), 1))))
        # the stripe runs down the middle of each leg's outside
        self.mid = middle(Q)
        side = lambda V: outside(V, self.mid)[:, 1]
        self.zones(m, "pants", [("pants_trim", band(side, -0.017, 0.017) + [lambda V: outside(V, self.mid)[:, 0] - 0.02])])
        src = Mesh(np.concatenate([self.jtree.V, Q]), np.zeros((0, 3)))
        belt = self.transfer(rings(src, waist - 0.006, waist + 0.026, 0.005, 56), [self.ptree])
        self.add("belt", belt.hem(0.012, 0.006))
        fr = belt.V[1]
        self.add("metal", self.transfer(blob(fr + [0, 0, 0.002], [0.022, 0.015, 0.005], 10, 5, boxy=0.4), [belt]))

    def transfer(self, m, sources):
        """Skin weights from the nearest garment vertices."""
        V = np.concatenate([t.V for t in sources])
        W = np.concatenate([t.A["W"] for t in sources])
        d, i = cKDTree(V).query(m.V, k=4)
        w = 1 / (d + 0.005)
        w /= w.sum(1, keepdims=True)
        m.A["W"] = (W[i] * w[..., None]).sum(1)
        return m

    # ------------------------------------------------------------ limbs
    def limb(self, base, field, lift, slot=None, hem=0.004):
        m = base.copy()
        tight = base is self.skinbase
        m.A["t"] = arm_t(m.V)[:, None]
        m.A["arm"] = wsum(m.A["W"], "upperarm", "lowerarm", "hand")[:, None]
        m = m.split(field(m), keep=1)
        if not len(m.F):
            return m
        if tight:
            m.V = laplace(m.V, m.E(), 1, 0.3, fixed=m.border())
            m.V = m.V + m.N() * (lift + 0.0075)
        else:
            m.V = m.V + m.N() * lift
        m = m.hem(hem, 0.006) if hem else m
        if slot:
            self.add(slot, m)
        return m

    def limbs(self, base):
        cfg = self.cfg
        band = lambda lo, hi, sg: (lambda M: np.where((M.A["arm"][:, 0] > 0.5) & (M.V[:, 0] * sg > 0), np.minimum(M.A["t"][:, 0] - lo, hi - M.A["t"][:, 0]) * 0.28, -0.1))
        cover = {}
        for s in "lr":
            cover[s] = max(cfg["sleeves"][s], self.sleeve)
        d = cfg["dress"]
        skin = self.skinbase
        for s, sg in (("l", 1), ("r", -1)):
            end = cfg["sleeves"][s]
            if end > 0:
                self.limb(skin, band(self.sleeve - 0.1, end, sg), -0.005, "sleeves", 0.003 if end < 2 else 0)
        for s, sg in (("l", 1), ("r", -1)):
            if f"tape_{s}" in d:
                self.limb(skin, band(1.62 if self.heavy else 1.84, 1.92 if self.heavy else 2.0, sg), 0.002, "tape")
        if "wristband" in d:
            self.limb(skin, band(1.42, 1.84, 1), 0.004, "hardware")
            # play card window on the back of the forearm
            wm = self.limb(skin, band(1.48, 1.78, 1), 0.0065, hem=0)
            c = wm.V.mean(0)
            up = norm(np.array([0.6, 0.6, -0.1]))
            self.add("tape", wm.split((norm(wm.V - c) @ up) * 0.04 - 0.024, keep=1).hem(0.003, 0.002))
        self.cover = cover
        # socks
        top = self.hemy + 0.035
        sock = self.limb(base, lambda M: np.minimum(top - M.V[:, 1], M.V[:, 1] - 0.075), 0.002, hem=0)
        # tuck the sock under the trouser hem and into the cleat
        off = shape.mirror(sock.V) - shape.shin_c(sock.V[:, 1])
        y = sock.V[:, 1]
        pinch = 0.2 * ss(0.14, 0.08, y) + 0.2 * ss(self.hemy - 0.045, self.hemy + 0.005, y)
        sock.V[:, [0, 2]] -= shape.flipx(sock.V, off)[:, [0, 2]] * pinch[:, None]
        whole = sock.copy()
        y1 = 0.27
        self.zones(sock, "socks", [("socks_low", [lambda V: y1 - V[:, 1]])])
        if "spats" in d:
            self.limb(whole, lambda M: np.minimum(0.22 - M.V[:, 1], M.V[:, 1] - 0.11), 0.002, "tape", 0)

    # ------------------------------------------------------------ skin
    def skin(self):
        V = self.V.copy()
        W = self.W
        P = V[:13380]
        t = arm_t(P)
        arm = wsum(W[:13380], "upperarm", "lowerarm", "hand", "fingers")
        keep = np.zeros(13380, bool)
        glov = np.zeros(13380, bool)
        for s, sg in (("l", 1), ("r", -1)):
            me = (P[:, 0] * sg > 0) & (arm > 0.5)
            keep |= me & (t > self.cover[s] - 0.1)
            if s in self.cfg["gloves"]:
                glov |= me & (t > 1.97)
                keep &= ~(me & (t > 2.02))
        head = (wsum(W[:13380], "neck", "head") > 0.05) | ((self.neck_field(P) < 0.03) & (arm < 0.3))
        # nothing above the brow shows inside the helmet
        head &= ~((P[:, 1] > gear.HC[1] + 0.065) | ((P[:, 2] < 0.02) & (P[:, 1] > gear.HC[1] - 0.11)))
        head &= ~((np.abs(P[:, 0]) > 0.074) & (P[:, 1] > gear.HC[1] - 0.12) & (P[:, 2] < 0.06))
        keep |= head
        # draw covered skin inward so it cannot poke through cloth
        for s, sg in (("l", 1), ("r", -1)):
            inn = (P[:, 0] * sg > 0) & (arm > 0.5)
            under = (0.03, self.cover[s] + 0.02) if self.heavy else (0.014, self.cover[s])
            V[:13380][inn] -= (self.N[:13380] * (under[0] * (1 - ss(self.cover[s] - 0.05, under[1], t)))[:, None])[inn]
        V[:13380][head] -= (self.N[:13380] * (0.02 * ss(-0.004, 0.02, self.neck_field(P)) * (1 - ss(0.6, 0.9, wsum(W[:13380], "head"))))[:, None])[head]
        fm = keep[self.Fb].all(1)
        self.add("skin", uv_split(V, self.b["T"], self.Fb[fm], self.FTb[fm], W, N=self.N))
        if glov.any():
            g = Mesh(V, self.Fb[glov[self.Fb].all(1)], {"W": W}).compact()
            g.V = g.V + g.N() * 0.0025
            self.add("gloves", g)
            for s, sg in (("l", 1), ("r", -1)):
                if s in self.cfg["gloves"]:
                    self.limb(self.skinbase, lambda M, sg=sg: np.where((M.A["arm"][:, 0] > 0.5) & (M.V[:, 0] * sg > 0), np.minimum(M.A["t"][:, 0] - 1.9, 2.03 - M.A["t"][:, 0]) * 0.28, -0.1), 0.0, "gloves")

    def head(self):
        for k, m in gear.helmet(self.cfg["mask"]).items():
            self.add(k, rigid(m, "head"))
        self.add("eyes", rigid(self.proxy("eyes/low-poly/low-poly.mhclo"), "head"))
        b = self.cfg["brow"]
        self.add("brows", rigid(self.proxy(f"eyebrows/{b}/{b}.mhclo"), "head"))

    def feet(self):
        an = rig.j("foot_l")
        for s, sg in (("l", 1), ("r", -1)):
            up, so = gear.cleat(an[0] + 0.006, an[2] - 0.075, an[2] + (0.225 if self.heavy else 0.215), 1.15 if self.heavy else 1.05)
            for slot, m in (("cleats", up), ("sole", so)):
                if sg < 0:
                    m.V[:, 0] *= -1
                    m.flip()
                W = np.zeros((len(m.V), NB))
                tb = ss(rig.j("ball_l")[2] - 0.03, rig.j("ball_l")[2] + 0.03, m.V[:, 2])
                W[:, BI[f"ball_{s}"]] = tb
                W[:, BI[f"foot_{s}"]] = 1 - tb
                m.A["W"] = W
                self.add(slot, m)

    def towel(self):
        d = self.cfg["dress"]
        if "towel_front" in d:
            ang, L, w = 0.75, 0.24, 0.09
        elif "towel_hip" in d:
            ang, L, w = 1.0, 0.24, 0.09
        else:
            return
        Q = self.pants_mesh
        dirv = np.array([np.sin(ang), 0, np.cos(ang)])
        tan = np.array([np.cos(ang), 0, -np.sin(ang)])
        u, v = np.meshgrid(np.linspace(-1, 1, 9), np.linspace(0, 1, 12), indexing="ij")
        G = np.zeros(u.shape + (3,))
        prev = np.zeros(u.shape[0])
        for jv in range(u.shape[1]):
            y = self.waist + 0.01 - v[0, jv] * L
            for iu in range(u.shape[0]):
                lateral = u[iu, jv] * w / 2 * (0.8 + 0.25 * v[iu, jv])
                rel = Q - [0, 0, 0.01]
                near = (np.abs(Q[:, 1] - y) < 0.03) & (np.abs(rel @ tan - lateral) < 0.03)
                r = (rel[near] @ dirv).max() if near.any() else prev[iu]
                r = max(r, prev[iu] - 0.008)
                prev[iu] = r
                G[iu, jv] = dirv * (r + 0.007) + tan * lateral + [0, y, 0.01]
        r_ = (G @ dirv)
        r_s = np.maximum(r_, (np.roll(r_, 1, 0) + np.roll(r_, -1, 0) + r_) / 3)
        G += ((r_s - r_) + 0.004 * np.sin(u * 6) * v)[..., None] * dirv
        m = outward(grid(G), np.array([0, 1.0, 0]))
        back = m.copy().flip()
        back.V -= dirv * 0.003
        m = self.transfer(merge([m, back]), [self.ptree])
        self.add("tape", m)

    def build(self):
        self.base = self.cloth()
        am = wsum(self.W, "upperarm", "lowerarm", "hand") > 0.3
        self.skinbase = Mesh(self.V, self.Fb[am[self.Fb].all(1)], {"W": self.W}).compact()
        self.jersey(self.base)
        self.pants(self.base)
        self.limbs(self.base)
        self.skin()
        self.head()
        self.feet()
        self.towel()
        return {k: merge([self._prep(m) for m in v]) for k, v in self.slots.items()}

    def _prep(self, m):
        if "N" not in m.A:
            m.A["N"] = m.N()
        for k in list(m.A):
            if k not in ("W", "N", "UV"):
                del m.A[k]
        return m


def uv_split(P, T, F, FT, W, N=None):
    N = vnormals(P, F) if N is None else N
    key = F.ravel().astype(np.int64) * 100000 + FT.ravel()
    u, inv = np.unique(key, return_inverse=True)
    vi, ti = u // 100000, u % 100000
    return Mesh(P[vi], inv.reshape(-1, 3), {"W": W[vi] if len(W) >= len(P) else np.zeros((len(vi), NB)),
      "N": N[vi], "UV": T[ti]})
