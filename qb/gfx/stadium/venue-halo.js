// Halo: a flowing sun-belt showpiece. One undulating ring of translucent
// cushions rides on branching white columns and soars over both ends.
// To the north a lens-shaped board floats inside a ring of light before
// open sky; to the south a winged gateway stands before tall glazing.
import { CENTER_X, MID_Y, mix3 } from "../render/shared.js";
import { PERIMETER, LEGS, at, normalAt, runAt, EAST, NORTH, WEST, SOUTH } from "./bowl.js";
import { K, add, sub, cross, norm, dot, lerp, dist, mix, clamp, smooth, UP, DOWN, inward, outward, along } from "./kit.js";
import { bankAt, M, dye, blend, grey } from "./parts.js";
import { sideSpan, lowerBowl } from "./common.js";
import { backdrop } from "./backdrop.js";
import { signUV, ribbonRun } from "./signs.js";
import { spline } from "./forms.js";

export const sceneryKind = "palms";

const PI = Math.PI, TAU = PI * 2;
const luma = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const held = (c, lo, hi) => {
  const l = Math.max(luma(c), 1e-4);
  if (l > hi) return c.map((v) => (v * hi) / l);
  if (l < lo) { const k = Math.min(lo / l, 4), u = c.map((v) => v * k); return luma(u) < lo ? mix3(u, [0.2, 0.22, 0.26], 0.35) : u; }
  return c;
};
// Near-black home colors lift to a deep slate; a black second color
// gives way to the bright accent.
const lead = (a) => (luma(a) < 0.02 ? mix3(a, [0.16, 0.18, 0.22], 0.4) : held(a, 0.05, 0.28));
const chroma = (c) => { const m = Math.max(...c); return m > 1e-4 ? (m - Math.min(...c)) / m : 0; };
// The color the light strips burn in: the team's accent, or its home
// color at full strength where that accent is only a pale tint of it.
const vivid = (a, b, c) => chroma(a) > 0.5 && chroma(c) < 0.6 && luma(b) < 0.03;
const full = (a) => { const m = Math.max(...a); return mix3(a.map((v) => v / m), [1, 0.8, 0.6], 0.12); };
const light = (a, b, c) => {
  if (!vivid(a, b, c)) return c;
  // Pushed much past 1 a deep red washes out to pink.
  const m = Math.max(...a), u = a.map((v) => (v / m) ** 1.5), k = clamp(0.25 / luma(u), 0.8, 1.1);
  return u.map((v) => v * k);
};
const second = (a, b, c) => held(vivid(a, b, c) ? full(a) : luma(b) < 0.03 ? c : b, 0.12, 0.42);

export function palette() {
  return {
    trim: [dye((a) => lead(a)), K.panel],
    trimD: [dye((a) => mix3(lead(a), grey(0.025), 0.7)), K.paint],
    trim2: [dye(second), K.panel],
    accent: [dye(light), K.glow, { glow: 1.2, extra: 1 }],
    seat: dye((a) => lead(a).map((v) => v * 0.6 + 0.02)),
    seat2: dye((a) => mix3(lead(a), grey(0.3), 0.45).map((v) => v * 0.7)),
    clubSeat: dye((a, b, c) => mix3(second(a, b, c), grey(0.12), 0.5).map((v) => v * 0.7)),
    flag: dye((a) => lead(a).map((v) => Math.min(1, v * 1.3))),
    flag2: dye(second),
    conc: [grey(0.36, 0.05), K.concrete], concL: [grey(0.5, 0.05), K.concrete], concD: [grey(0.2, 0.04), K.concrete],
    riser: [grey(0.24, 0.05), K.concrete], floor: [grey(0.2, 0.05), K.floor],
    clad: [[0.42, 0.42, 0.42], K.panel], railTone: 0.8,
  };
}

const PEARL = [[0.74, 0.73, 0.7], K.paint, { rough: 0.35 }];
const PEARL_P = [[0.66, 0.65, 0.62], K.panel];
const RIB = [[0.8, 0.8, 0.78], K.paint, { rough: 0.4 }];
const BONE = [[0.68, 0.68, 0.66], K.steel, { rough: 0.35 }];
const SILVER = [[0.5, 0.52, 0.55], K.panel, { extra: 1 }];
const CHAMP = [[0.6, 0.49, 0.35], K.panel, { extra: 1, rough: 0.35 }];
const CHAMP_S = [[0.6, 0.48, 0.33], K.steel, { rough: 0.3 }];
const TEAK = [[0.46, 0.28, 0.14], K.wood];
const CEIL = [[0.5, 0.36, 0.24], K.soffit];
const GRAPH = [[0.04, 0.042, 0.05], K.paint];
const HEDGE = [[0.08, 0.14, 0.04], K.hedge];
const SOFT = { cast: false };
const AISLE = grey(0.06, 0.03);

// ---- Shape helpers ---------------------------------------------------------

const range = (n, f) => Array.from({ length: n + 1 }, (_, i) => f(i / n, i));

const bez = (a, b, c, n = 6) => range(n, (u) => lerp(lerp(a, b, u), lerp(b, c, u), u));

// A solid lofted through closed cross-sections R[i][k]. `mats` is one
// material or one per edge; runs of one material shade smoothly.
function loft(S, R, mats, { caps = true, o } = {}) {
  const { B, use } = S, n = R.length, m = R[0].length;
  const mat = (k) => (Array.isArray(mats[0]) && Array.isArray(mats[0][0]) ? mats[k % mats.length] : mats);
  const cen = R.map((r) => r.reduce((s, p) => add(s, p, 1 / m), [0, 0, 0]));
  const U = [0];
  for (let i = 1; i < n; i++) U.push(U[i - 1] + dist(cen[i], cen[i - 1]));
  const mid = R[n >> 1], V = [0];
  for (let k = 0; k < m; k++) V.push(V[k] + dist(mid[k], mid[(k + 1) % m]));
  // Which way the sections wind.
  const im = n >> 1, r = R[im], D = sub(cen[Math.min(n - 1, im + 1)], cen[Math.max(0, im - 1)]);
  let wn = [0, 0, 0];
  for (let k = 0; k < m; k++) wn = add(wn, cross(sub(r[k], cen[im]), sub(r[(k + 1) % m], cen[im])));
  const sgn = dot(wn, D) > 0 ? 1 : -1;
  let k0 = 0;
  while (k0 < m) {
    let k1 = k0 + 1;
    const M0 = mat(k0);
    while (k1 < m && mat(k1) === M0) k1++;
    use(M0, o);
    const i0 = B.count, w = k1 - k0 + 1;
    for (let i = 0; i < n; i++) {
      const du = sub(cen[Math.min(n - 1, i + 1)], cen[Math.max(0, i - 1)]);
      for (let k = k0; k <= k1; k++) {
        const p = R[i][k % m];
        const a = k > k0 ? R[i][(k - 1 + m) % m] : p, b = k < k1 ? R[i][(k + 1) % m] : p;
        const nn = norm(cross(sub(b, a), du));
        B.vert(p, sgn > 0 ? nn : [-nn[0], -nn[1], -nn[2]], U[i], V[k], 1);
      }
      if (i) for (let k = 0; k < w - 1; k++) {
        const q = i0 + (i - 1) * w + k;
        if (sgn > 0) B.quadI(q, q + 1, q + w + 1, q + w); else B.quadI(q, q + w, q + w + 1, q + 1);
      }
    }
    k0 = k1;
  }
  if (caps) {
    use(mat(0), o);
    B.poly(R[0], sub(cen[0], cen[1])); B.poly(R[n - 1], sub(cen[n - 1], cen[n - 2]));
  }
}

// A rounded section: `w` across axis A, `h` across axis Bv.
const oval = (c, A, Bv, w, h, n = 8, e = 2) => Array.from({ length: n }, (_, k) => {
  const a = (k / n) * TAU, cs = Math.cos(a), sn = Math.sin(a);
  const f = (v) => Math.sign(v) * Math.pow(Math.abs(v), 2 / e);
  return add(add(c, A, f(cs) * w), Bv, f(sn) * h);
});

// ---- The ring, measured in yards at depth 40 from the east middle ----------
const REF = 40, QLEN = runAt(0, PERIMETER, REF), QUART = QLEN / 4;
const LEGQ = [];
LEGS.reduce((q, L) => { const g = L.c ? 1 + REF / 24 : 1; LEGQ.push({ t: L.t, q, l: L.len, g }); return q + L.len * g; }, 0);
const qOf = (t) => {
  const w = t >= 0 && t < PERIMETER ? t : ((t % PERIMETER) + PERIMETER) % PERIMETER;
  let i = w < LEGQ[4].t ? 0 : 4;
  if (w >= LEGQ[i + 2].t) i += 2;
  if (w >= LEGQ[i + 1].t) i++;
  const L = LEGQ[i];
  return L.q + (w - L.t) * L.g - 50;
};
const tOfQ = (q) => {
  const w = (((q + 50) % QLEN) + QLEN) % QLEN;
  let i = w < LEGQ[4].q ? 0 : 4;
  if (w >= LEGQ[i + 2].q) i += 2;
  if (w >= LEGQ[i + 1].q) i++;
  const L = LEGQ[i];
  return L.t + (w - L.q) / L.g;
};
// 0 at the middle of a long side, 1 at the middle of an end.
const endness = (t) => { const q = qOf(t) / QUART; const f = ((q % 2) + 2) % 2; return f > 1 ? 2 - f : f; };
// Unwrapped q for a t that may run past either end of the ring.
const qU = (t) => { const k = Math.floor(t / PERIMETER); return k * QLEN + qOf(t - k * PERIMETER); };
const tU = (q) => { const k = Math.floor((q + 50) / QLEN); return k * PERIMETER + tOfQ(q - k * QLEN); };
// n + 1 stations evenly spaced at depth REF.
const cuts = (t0, t1, n) => { const a = qU(t0), b = qU(t1); return range(n, (u, i) => (i === 0 ? t0 : i === n ? t1 : tU(mix(a, b, u)))); };
const stations = (t0, t1, d, step) => cuts(t0, t1, Math.max(2, Math.ceil(runAt(t0, t1, d) / step)));
// Yards (at depth REF) from the middle of the nearer end.
const fromEnd = (t) => (1 - endness(t)) * QUART;

// ---- Flowing decks -----------------------------------------------------------

// A raked surface whose front may wander in depth and height along t.
function rake({ d0, z0, rise = 0.6, run = 0.92 }) {
  const f = (v) => (typeof v === "function" ? v : () => v), D0 = f(d0), Z0 = f(z0);
  return { rise, run, D: (t, r) => D0(t) + r * run, Z: (t, r) => Z0(t) + r * rise };
}

const counters = new WeakMap();
const next = (S, key, start = 0) => {
  let c = counters.get(S);
  if (!c) counters.set(S, (c = {}));
  c[key] = (c[key] ?? start) + 1;
  return c[key];
};

// Seats on a raked surface up to rowsAt(t), which changes smoothly; the
// surface is cut along that line and a wall there hides the cut.
function flowDeck(S, K0, t0, t1, { rows, rowsAt = () => rows, w = 15, pitch = 0.62, tone, club }) {
  const { B, P } = S, { D, Z, rise, run } = K0;
  const R = (t) => clamp(rowsAt(t), 1.5, rows);
  const dm = D((t0 + t1) / 2, rows / 2);
  const ns = Math.max(1, Math.round(runAt(t0, t1, dm) / w)), cs = cuts(t0, t1, ns);
  const secs = [];
  const foot = (c, r) => at(c.t, c.d + r * run, c.z + (r - 0.6) * rise);
  for (let s = 0; s < ns; s++) {
    const a = cs[s], b = cs[s + 1], m = (a + b) / 2, id = next(S, "sec", 5000);
    const dmid = D(m, rows / 2), ga = tU(qU(a) + 0.5), gb = tU(qU(b) - 0.5);
    const sec = { a, b, m, k: s, n: ns, id };
    secs.push(sec);
    const isClub = club && club(sec), col0 = isClub ? P.clubSeat : (tone && tone(sec)) || P.seat;
    const ts = cuts(ga, gb, Math.max(2, Math.ceil(runAt(a, b, dmid) / 5)));
    // Each column of the deck: its front and how many rows it holds.
    const col = (t) => ({ t, d: D(t, 0), z: Z(t, 0), r: R(t) });
    const mid = ts.map(col), left = [col(a), mid[0]], right = [mid[mid.length - 1], col(b)];
    let rmax = 0;
    for (const c of [left[0], ...mid, right[1]]) rmax = Math.max(rmax, c.r);
    const slope = (cc, ra, rb) => {
      const lo = cc.map((c) => foot(c, Math.min(ra, c.r))), hi = cc.map((c) => foot(c, Math.min(rb, c.r)));
      let u = 0; const us = lo.map((p, i) => (i ? (u += dist(p, lo[i - 1])) : 0));
      B.sheet([lo, hi], UP, { uv: (j, i) => [us[i], Math.min(j ? rb : ra, cc[i].r)] });
    };
    for (let r = 0; r < rmax; r += 6) {
      const r1 = Math.min(rmax, r + 6);
      B.use(col0, K.seat); slope(mid, r, r1);
      B.use(AISLE, K.floor);
      slope(left, r, r1); slope(right, r, r1);
    }
    // Seats read the deck's shape from a table across the section.
    const qa = qU(ga), qb = qU(gb), N = 12, tab = range(N, (u) => col(tU(mix(qa, qb, u)))), cm = col(m);
    for (let r = 0; r < rmax; r++) {
      const len = runAt(ga, gb, cm.d + r * run), n = Math.floor(len / (isClub ? pitch * 1.15 : pitch));
      for (let k = 0; k < n; k++) {
        const f = ((k + 0.5) / n) * N, i = Math.min(N - 1, Math.floor(f)), u = f - i, c0 = tab[i], c1 = tab[i + 1];
        if (c0.r + (c1.r - c0.r) * u < r + 0.9) continue;
        const t = c0.t + (c1.t - c0.t) * u, z = c0.z + (c1.z - c0.z) * u + r * rise;
        const p = at(t, c0.d + (c1.d - c0.d) * u + (r + 0.6) * run, z);
        const st = { x: p[0], y: p[1], z, yaw: normalAt(t) + PI, sky: 1, section: id, upper: true, row: r };
        if (isClub) st.club = true;
        S.seats.push(st);
      }
    }
  }
  return { ...K0, R, secs, t0, t1, ts: stations(t0, t1, D(t0, 0), 4) };
}

// A strip along stations between two (d, z) functions.
function band(S, ts, f0, f1, hint, o = {}) {
  const A = ts.map((t, i) => { const [d, z] = f0(t, i); return at(t, d, z); });
  const C = ts.map((t, i) => { const [d, z] = f1(t, i); return at(t, d, z); });
  const h = hint === "in" ? (j, i) => inward(ts[i]) : hint === "out" ? (j, i) => outward(ts[i]) : hint === "inup" ? (j, i) => add(inward(ts[i]), UP) : hint === "indown" ? (j, i) => add(inward(ts[i]), DOWN) : hint;
  let u = 0; const us = A.map((p, i) => (i ? (u += dist(p, A[i - 1])) : 0));
  const im = ts.length >> 1, hv = dist(A[im], C[im]);
  S.B.sheet([A, C], h, { uv: (j, i) => [us[i], j ? hv : 0], ao: o.ao ? (j) => o.ao[j] : undefined });
}

// A card run along a curved path of [x, y] points, listed left to right
// as seen. `z0`, `z1` may be functions of 0..1.
function cardRun(C, pts, z0, z1, uv, e, loc) {
  const L = [0];
  for (let i = 1; i < pts.length; i++) L.push(L[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const tot = L[L.length - 1], f = (z, u) => (typeof z === "function" ? z(u) : z);
  for (let i = 0; i + 1 < pts.length; i++) {
    const s0 = L[i] / tot, s1 = L[i + 1] / tot, a = pts[i], b = pts[i + 1];
    const za = f(z0, s0), zb = f(z0, s1), zc = f(z1, s1), zd = f(z1, s0);
    C.quad([a[0], a[1], za], [b[0], b[1], zb], [b[0], b[1], zc], [a[0], a[1], zd], [mix(uv[0], uv[2], s0), uv[1], mix(uv[0], uv[2], s1), uv[3]], e, loc || [L[i], 0, L[i + 1], zd - za]);
  }
  return tot;
}

// Ribbon boards along a flowing front.
function flowRibbon(S, t0, t1, dF, zf, h, { game, pick, gain = 0.95 } = {}) {
  const dm = dF((t0 + t1) / 2);
  const run = (a, b, C, uv, e) => {
    const ts = stations(a, b, dm, 4).reverse();
    const [u0, v0, u1, v1] = uv, L = [0], pts = ts.map((t) => at(t, dF(t)));
    for (let i = 1; i < pts.length; i++) L.push(L[i - 1] + dist(pts[i], pts[i - 1]));
    const tot = L[L.length - 1];
    for (let i = 0; i + 1 < pts.length; i++) {
      const p = pts[i], q = pts[i + 1], za = zf(ts[i]), zb = zf(ts[i + 1]);
      C.quad([p[0], p[1], za], [q[0], q[1], zb], [q[0], q[1], zb + h], [p[0], p[1], za + h], [mix(u0, u1, L[i] / tot), v0, mix(u0, u1, L[i + 1] / tot), v1], e, [a * 2 + L[i], 0, a * 2 + L[i + 1], h]);
    }
  };
  const fill = (a, b) => {
    const len = runAt(a, b, dm);
    if (len < 1) return;
    const parts = ribbonRun(len / (h * 16), () => { const k = next(S, "rib"); return pick ? pick(k) : k; }, () => next(S, "rib"));
    const qa = qU(a), qb = qU(b);
    let q = qb;
    parts.forEach(({ share, uv }, i) => {
      const e = i ? tU(q) : b; q -= share * (qb - qa);
      const s = i + 1 < parts.length ? tU(q) : a;
      run(s, e, S.signs, uv, S.ex(M.ribbon, gain, S.rnd()));
    });
  };
  if (game !== undefined) {
    const hw = h * 8;
    run(game - hw, game + hw, S.live, [0, 0, 1, 1], [5, 1, 2, 1]);
    fill(t0, game - hw); fill(game + hw, t1);
  } else fill(t0, t1);
}

// A blade swept along the bowl: f(t) gives [d, z, halfDepth, halfHeight].
function blade(S, ts, f, mats) {
  loft(S, ts.map((t) => { const [d, z, w, h] = f(t); return oval(at(t, d, z), outward(t), UP, w, h, 8, 2.5); }), mats);
}

// The front of a flowing deck: a ribbon over a sculpted chin that swells
// and tapers along the run, and a soffit back to `meet`.
function deckFront(S, K0, { meet, base, swell, lineM, h, under = true, ribbon, drop = 1.6 }) {
  const { use, B } = S, ts = K0.ts;
  const f = (v) => (typeof v === "function" ? v : () => v), meetD = f(meet), baseZ = f(base);
  const fd = (t) => K0.D(t, 0) - 0.7, zt = (t) => K0.Z(t, 0) + 0.3, zb = (t) => zt(t) - h - 0.4;
  const slope = K0.rise / K0.run;
  const low = (t) => zb(t) - 0.5 - drop * swell(t);
  const mid = (t) => mix(zb(t) - 0.3, low(t), 0.4);
  const nose = (t) => fd(t) - 0.25 - 0.5 * swell(t);
  const zu = (t) => Math.max(baseZ(t), low(t), K0.Z(t, 0) - 2.4 + (meetD(t) - K0.D(t, 0)) * slope);
  use(GRAPH);
  band(S, ts, (t) => [fd(t), zb(t)], (t) => [fd(t), zb(t) + 0.2], "in");
  band(S, ts, (t) => [fd(t), zt(t) - 0.2], (t) => [fd(t), zt(t)], "in");
  ribbon(fd, (t) => zb(t) + 0.2, h);
  use(PEARL);
  band(S, ts, (t) => [fd(t), zt(t)], (t) => [K0.D(t, 0), zt(t)], UP);
  band(S, ts, (t) => [K0.D(t, 0), zt(t)], (t) => [K0.D(t, 0), K0.Z(t, 0) - K0.rise * 0.6], "out");
  let off = 0;
  for (let i = 0; i + 1 < ts.length; i++) off = S.rail(at(ts[i], fd(ts[i]) + 0.3, zt(ts[i])), at(ts[i + 1], fd(ts[i + 1]) + 0.3, zt(ts[i + 1])), 0.85, 2, off);
  use(lineM);
  band(S, ts, (t) => [fd(t) - 0.25, zb(t) - 0.3], (t) => [fd(t), zb(t)], "inup");
  use(PEARL);
  band(S, ts, (t) => [nose(t), mid(t)], (t) => [fd(t) - 0.25, zb(t) - 0.3], "in");
  band(S, ts, (t) => [fd(t) + 0.8, low(t)], (t) => [nose(t), mid(t)], "indown");
  band(S, ts, (t) => [fd(t) + 1.8, low(t) - 0.1], (t) => [fd(t) + 0.8, low(t)], DOWN);
  use(CEIL);
  band(S, ts, (t) => [meetD(t), zu(t)], (t) => [fd(t) + 1.8, low(t) - 0.1], DOWN, { ao: [0.7, 1] });
  if (under) {
    use([grey(0.14, 0.06), K.slat]);
    band(S, ts, (t) => [meetD(t), baseZ(t) - 0.2], (t) => [meetD(t), zu(t) + 0.05], "in", { ao: [0.8, 0.6] });
  }
  use(PEARL);
  for (const s of K0.secs.slice(1)) {
    const t = s.a, m = meetD(t);
    if (m - fd(t) < 4) continue;
    B.tube(bez(at(t, m, Math.max(baseZ(t), zu(t) - 2.2)), at(t, mix(fd(t), m, 0.6), low(t) - 0.2), at(t, fd(t) + 1.8, low(t)), 4), (u) => 0.5 - 0.28 * u, 5);
  }
  return { fd, zt, zb, low, zu, meetD };
}

// The wall along the back of a flowing deck.
function deckBack(S, K0, { h, m, line, ts }) {
  const { use, P } = S;
  const dB = (t) => K0.D(t, K0.R(t)), zB = (t) => K0.Z(t, K0.R(t)), zT = (t) => zB(t) + h(t);
  use(m);
  band(S, ts, (t) => [dB(t), zB(t) - 1.2], (t) => [dB(t), zT(t) - 1.2], "in", { ao: [0.7, 1] });
  use(line); band(S, ts, (t) => [dB(t), zT(t) - 1.2], (t) => [dB(t), zT(t) - 0.5], "in");
  use(PEARL);
  band(S, ts, (t) => [dB(t), zT(t) - 0.5], (t) => [dB(t) - 0.35, zT(t) - 0.15], "indown");
  band(S, ts, (t) => [dB(t) - 0.35, zT(t) - 0.15], (t) => [dB(t) - 0.1, zT(t) + 0.25], "inup");
  band(S, ts, (t) => [dB(t) - 0.1, zT(t) + 0.25], (t) => [dB(t) + 1, zT(t) + 0.25], UP);
  use(P.clad); band(S, ts, (t) => [dB(t) + 1, 0], (t) => [dB(t) + 1, zT(t) + 0.25], "out");
  return { dB, zB, zT };
}

// Closes the raked end of a deck above the base it runs into.
function deckCheek(S, K0, Fr, t, dir, { foot, back }) {
  const { B, use, P } = S;
  const r = K0.R(t), d0 = Fr.fd(t), d1 = K0.D(t, r), z0 = K0.Z(t, 0), z1 = K0.Z(t, r);
  const H = along(t).map((v) => v * dir), O = outward(t), o0 = at(t, 0, 0);
  const pt = (o, d, z) => [o0[0] + H[0] * o + O[0] * d, o0[1] + H[1] * o + O[1] * d, z];
  const zt = Fr.zt(t), zb = Fr.zb(t);
  // A low rounded parapet up the rake.
  loft(S, range(6, (u) => oval(pt(-0.2, mix(d0 + 0.6, d1 + 0.5, u), mix(zt, z1 + 0.3, u)), H, UP, 0.35, 0.5, 8, 2.5)), PEARL);
  use([P.trimD[0], K.fins]);
  B.face(pt(0, d0 + 0.3, zb), pt(0, d1 + 0.5, zb), pt(0, d1 + 0.5, z1 + 0.3), pt(0, d0 + 0.3, zt), H);
  B.face(pt(0, d1, foot), pt(0, back, foot), pt(0, back, z1 - 0.4), pt(0, d1, z1 - 0.4), H);
  B.face(pt(0, d0 + 0.3, foot), pt(0, d1, foot), pt(0, d1, zb), pt(0, d0 + 0.3, zb), H);
}

// Glass along the bowl between two height functions, one pane per span.
function glassRun(S, ts, d, lo, hi, kind = 3, seed = 5) {
  let u = 0;
  const dF = typeof d === "function" ? d : () => d;
  for (let i = 0; i + 1 < ts.length; i++) {
    const a = ts[i], b = ts[i + 1], w = dist(at(a, dF(a)), at(b, dF(b)));
    const la = lo(a), lb = lo(b), ha = hi(a), hb = hi(b);
    if (Math.max(ha - la, hb - lb) < 0.3) { u += w; continue; }
    S.glass.quad(at(b, dF(b), lb), at(a, dF(a), la), at(a, dF(a), Math.max(ha, la + 0.05)), at(b, dF(b), Math.max(hb, lb + 0.05)), [u, la, u + w, ha], [w, Math.max(1, ha - la), seed, kind], [1, 0, 1, 0]);
    u += w;
  }
}

// ---- The roof ------------------------------------------------------------------

function roofShape() {
  // A long wave: high over the ends, low at the corners, a gentler swell
  // over midfield. The ends stand back past the camera's path.
  const arch = (t) => { const k = clamp((endness(t) - 0.32) / 0.6); return k * k * (3 - 2 * k); };
  const midS = (t) => smooth(0.36, 0, endness(t));
  const edge = (t) => 20 + 1.5 * midS(t) + 10.5 * smooth(0.4, 0.9, endness(t)) + 3 * smooth(0.8, 1, endness(t));
  const backD = (t) => 64 - 4 * smooth(0.5, 0.95, endness(t));
  const zF = (t) => 62 + 6 * midS(t) + 21 * arch(t);
  const zB = (t) => 60 + 3 * midS(t) + 20.5 * arch(t);
  const z = (t, u) => mix(zB(t), zF(t), u) + mix(2.6, 1.2, arch(t)) * Math.sin(u * PI);
  const d = (t, u) => mix(backD(t), edge(t), u);
  const P = (t, u, dz = 0) => at(t, d(t, u), z(t, u) + dz);
  const zAt = (t, dd) => z(t, clamp((backD(t) - dd) / (backD(t) - edge(t))));
  return { arch, midS, edge, backD, zF, zB, z, d, P, zAt };
}

function buildRoof(S, Rf, glow) {
  const { B, use, P } = S;
  const NR = 24, NB = NR * 3, NV = 6;
  // Ribs sweep sideways as they reach in, mirrored about each axis.
  const skew = (x, u) => 1.6 * Math.sin((x / NB) * 4 * PI) * u * u;
  const tq = (x, u = 0) => tOfQ(((x + skew(x, u)) / NB) * QLEN);
  const G = (x, j, dz = 0) => Rf.P(tq(x, j / NV), j / NV, dz);
  const tint = blend([0.7, 0.73, 0.78], P.trim[0], 0.22);
  const skins = [[[0.76, 0.77, 0.78], 1], [[0.66, 0.72, 0.8], 0.8], [tint, 0.9], [[0.82, 0.75, 0.64], 0.6]];

  // One inflated cushion, mapped onto a single cell of the finish.
  const pillow = (c, cs, sk, puff) => {
    B.use(sk[0], K.cushion, { extra: sk[1], cast: false });
    const n = cs.length, cu = 3, cv = 2.25;
    const uvOf = (k, s) => { const a = (k / n) * TAU + (n === 4 ? PI / 4 : 0); return n === 4 ? [cu + Math.cos(a) * 4.24 * s, cv + Math.sin(a) * 3.18 * s] : [cu + Math.cos(a) * 2.6 * s, cv + Math.sin(a) * 2 * s]; };
    const i0 = B.count;
    B.vert(add(c, DOWN, puff), DOWN, cu, cv, 1);
    for (let k = 0; k < n; k++) { const o = norm(sub(cs[k], c)); B.vert(add(lerp(cs[k], c, 0.4), DOWN, puff * 0.75), norm([o[0] * 0.4, o[1] * 0.4, -1]), ...uvOf(k, 0.6), 1); }
    for (let k = 0; k < n; k++) { const o = norm(sub(cs[k], c)); B.vert(cs[k], norm([o[0] * 0.7, o[1] * 0.7, -1]), ...uvOf(k, 0.97), 0.8); }
    const flip = cross(sub(cs[0], c), sub(cs[1], c))[2] > 0;
    for (let k = 0; k < n; k++) {
      const a = i0 + 1 + k, b = i0 + 1 + ((k + 1) % n);
      if (flip) { B.tri(i0, b, a); B.quadI(a, b, b + n, a + n); } else { B.tri(i0, a, b); B.quadI(a, a + n, b + n, b); }
    }
  };
  const skinAt = (x, j) => {
    if (j <= 1) return skins[3];
    const f = ((x / NB) * 4) % 1, m = Math.min(f, 1 - f) * 18;
    const w = Math.abs((((m - j * 1.5) % 9) + 9) % 9 - 4.5);
    if (w < 0.8) return skins[2];
    return (Math.round(x * 2) + j) % 4 === 0 ? skins[1] : skins[0];
  };
  for (let j = 0; j <= NV; j++) for (let i = 0; i < NB; i++) {
    const x = i + (j % 2 ? 0 : 0.5), c = G(x, j), l = G(x - 0.5, j), r = G(x + 0.5, j), sk = skinAt(x, j);
    if (j === 0) pillow(lerp(c, G(x, 1), 0.33), [l, r, G(x, 1)], sk, 0.5);
    else if (j === NV) pillow(lerp(c, G(x, NV - 1), 0.33), [l, G(x, NV - 1), r], sk, 0.5);
    else pillow(c, [l, G(x, j - 1), r, G(x, j + 1)], sk, 1.1);
  }
  B.use([0.62, 0.64, 0.67], K.cushion, { extra: 0.5, cast: false });
  B.sheet(range(4, (u) => range(96, (_, i) => Rf.P(tOfQ((i / 96) * QLEN), u, 0.9))), UP, { uv: (j, i) => [i * 12, j * 9] });

  // Light diagrid between the cushions.
  use(RIB, SOFT);
  for (let j = 0; j < NV; j++) for (let i = 0; i < NB; i++) {
    const x = i + (j % 2 ? 0.5 : 0), a = G(x, j, -0.2);
    B.bar(a, G(x + 0.5, j + 1, -0.2), 0.15, 3);
    B.bar(a, G(x - 0.5, j + 1, -0.2), 0.15, 3);
  }
  // Primary ribs, deepest at mid span.
  const rib = (i, u, dz = 0) => Rf.P(tq(i * 3, u), u, dz);
  for (let i = 0; i < NR; i++) {
    const R = range(10, (u) => {
      const uu = u * 0.98, dep = 0.4 + 2.0 * Math.sin(Math.min(1, 0.2 + uu * 0.9) * PI);
      return oval(rib(i, uu, -dep - 0.1), along(tq(i * 3, uu)), UP, 0.5, dep, 6, 3);
    });
    loft(S, R, [RIB, RIB, RIB, RIB, CHAMP_S, RIB], { o: SOFT, caps: false });
  }

  // Leading edge: a sculpted blade that swells with the wave.
  const ts = range(192, (u) => tOfQ(u * QLEN));
  const thick = (t) => 1.0 + 1.4 * Rf.arch(t) + 0.8 * Rf.midS(t);
  const sec = (t) => {
    const d = Rf.edge(t), z = Rf.zF(t), h = thick(t);
    return [[d + 4, z + 1.1], [d + 1, z + 1.3], [d - 0.8, z + 1.0], [d - 1.5, z + 0.4], [d - 1.5, z - 0.1], [d - 1.4, z - 0.4], [d - 0.9, z - h * 0.75], [d + 0.4, z - h], [d + 2.6, z - h * 0.9], [d + 4, z - 0.2]].map(([a, b]) => at(t, a, b));
  };
  loft(S, ts.map(sec), [PEARL, PEARL, PEARL, PEARL, glow, PEARL, P.trim, GRAPH, CHAMP, CHAMP], { caps: false, o: SOFT });
  for (let i = 0; i < NR * 3; i++) {
    if (i % 3 === 1) continue;
    const q = ((i + 0.5) / (NR * 3)) * QLEN, a = tOfQ(q - 3), b = tOfQ(q + 3);
    const p = (t, k, dz) => at(t, Rf.edge(t) + k, Rf.zF(t) - thick(t) + dz);
    B.use([0.5, 0.5, 0.5], K.lamp, { glow: 1.4, cast: false });
    B.face(p(a, 2.5, -0.3), p(b, 2.5, -0.3), p(b, 0.8, -0.8), p(a, 0.8, -0.8), add(inward(a), DOWN), { uv: [0, 0, 5, 1] });
    if (i % 6 === 0) { const c = p(tOfQ(q), 1, -1); S.lamps.push({ at: c, aim: norm(sub([CENTER_X, MID_Y, 0], c)), w: 5, h: 1.2, cols: 5, rows: 1, power: 0.4, draw: "glare" }); }
  }
  loft(S, ts.filter((_, i) => i % 2 === 0).map((t) => oval(at(t, Rf.backD(t), Rf.zB(t)), outward(t), UP, 1.3, 1.5, 6)), PEARL, { caps: false, o: SOFT });
  return { NR, rib, tq: (i, u) => tq(i * 3, u), thick };
}

// A branching column.
function tree(S, foot, fork, tips, { r = 1.1, m = RIB, o } = {}) {
  const { B, use } = S;
  use(m, o);
  const side = norm(cross(sub(tips[0], foot), UP));
  B.tube(range(4, (u) => lerp(foot, fork, u)), (u) => r * (1.3 - 0.5 * Math.sin(u * PI * 0.75)), 8, { side });
  for (const tip of tips) {
    const c = add(lerp(fork, tip, 0.15), UP, (tip[2] - fork[2]) * 0.6);
    B.tube(bez(add(fork, DOWN, 2), c, tip, 7), (u) => r * (0.62 - 0.4 * u), 6, { side });
  }
}

// ---- The board -----------------------------------------------------------------

// A crescent canopy across a frame. zf(x) is the height of its edge.
function canopyF(S, F, { half, y0, y1, zf, th, m = PEARL, under = CEIL, lip, sweep = 5, tilt = 0, n = 36 }) {
  const secs = range(n, (u) => {
    const q = u * 2 - 1, x = q * half, k = Math.pow(Math.max(0.004, 1 - q * q), 0.6);
    const zz = zf(x), ya = mix(y0 + sweep, y0, k), yb = mix(y0 + sweep + 0.6, y1, k), t = th * (0.12 + 0.88 * k);
    const Y = (f) => mix(ya, yb, f), Z = (f, o) => zz + o * t + tilt * f * k;
    return [[Y(0), Z(0, 0.2)], [Y(0.1), Z(0.1, 0.75)], [Y(0.4), Z(0.4, 1)], [Y(1), Z(1, 0.2)], [Y(0.6), Z(0.6, -0.45)], [Y(0.12), Z(0.12, -0.4)], [Y(0), Z(0, -0.2)]].map(([y, w]) => F.P(x, y, w));
  });
  loft(S, secs, [m, m, m, under, under, under, lip || m]);
}

// A card on a curved path of frame points, listed left to right as seen.
function cardF(C, F, pts, z0, z1, uv, e, loc) { return cardRun(C, pts.map(([x, y]) => F.P(x, y, 0)), z0, z1, uv, e, loc); }

// A path in plan from (x, y), turning by heading(a) (radians, positive
// away from the field) over `len` yards. Returns f(a) -> [x, y, nx, ny].
function planPath(x, y, len, heading) {
  const N = Math.ceil(len * 4), st = len / N, tab = [[x, y, heading(0)]];
  for (let i = 1; i <= N; i++) {
    const th = heading((i - 0.5) * st);
    x += Math.cos(th) * st; y += Math.sin(th) * st;
    tab.push([x, y, heading(i * st)]);
  }
  return (a) => {
    const f = clamp(a / st, 0, N), i = Math.min(N - 1, Math.floor(f)), u = f - i;
    const th = mix(tab[i][2], tab[i + 1][2], u);
    return [mix(tab[i][0], tab[i + 1][0], u), mix(tab[i][1], tab[i + 1][1], u), Math.sin(th), -Math.cos(th)];
  };
}

// A curved slab standing on a plan path, mirrored by sg. Its front is
// laid out in cells; `zt` and `zb` bound it.
function shellPanel(S, F, path, len, sg, zt, zb, { deep = 3, back = SILVER } = {}) {
  const { B, use } = S;
  const pl = (a) => { const [x, y, nx, ny] = path(a); return [sg * x, y, sg * nx, ny]; };
  const xy = (a, o = 0) => { const [x, y, nx, ny] = pl(a); return [x + nx * o, y + ny * o]; };
  const on = (a, o, z) => F.P(...xy(a, o), z);
  const nrm = (a) => { const p = pl(a); return F.H(p[2], p[3]); };
  const seg = (a, b, n = Math.max(1, Math.ceil((b - a) / 1.5))) => range(n, (u) => mix(a, b, u));
  const fn = (z) => (typeof z === "function" ? z : () => z);
  const fill = (a, b, z0, z1, m = GRAPH, o = 0) => {
    const g = seg(a, b), f0 = fn(z0), f1 = fn(z1);
    use(m); B.sheet([g.map((s) => on(s, o, f0(s))), g.map((s) => on(s, o, f1(s)))], (j, i) => nrm(g[i]));
  };
  const card = (a, b, z0, z1, uv, mode = M.video, gain = 1) => {
    const g = seg(a, b), r = sg > 0 ? g : [...g].reverse();
    const f = (z) => (typeof z === "function" ? (u) => z(mix(r[0], r[r.length - 1], u)) : z);
    cardF(S.signs, F, r.map((s) => xy(s)), f(z0), f(z1), uv, S.ex(mode, gain, S.rnd()));
  };
  // A panel with plain face above and below it.
  const cell = (a, b, z0, z1, uv, mode, gain) => { card(a, b, z0, z1, uv, mode, gain); fill(a, b, zb, z0); fill(a, b, z1, zt); };
  const g = seg(0, len, Math.ceil(len / 1.5)), dp = fn(deep);
  use(back);
  const rows = [[0, 0], [0.6, 0.05], [1, 0.25], [1, 0.75], [0.6, 0.95], [0, 1]];
  B.sheet(rows.map(([o, f]) => g.map((s) => on(s, -o * dp(s), mix(zb(s), zt(s), f)))), (j, i) => nrm(g[i]).map((v) => -v));
  for (const [s, dir] of [[0, -1], [len, 1]]) {
    const [, , nx, ny] = pl(s), H = F.H(-ny * dir * sg, nx * dir * sg);
    B.poly(rows.map(([o, f]) => on(s, -o * dp(s), mix(zb(s), zt(s), f))), H);
  }
  // A rolled edge along the top or bottom.
  const edge = (zf, dir, size, mats) => loft(S, g.map((s) => {
    const [w, h] = size(s), c = (o, dz) => on(s, o, zf(s) + dir * dz);
    return [c(0.1, -0.25), c(w * 0.8, 0), c(w, h * 0.6), c(w * 0.5, h * 1.3), c(-dp(s) * 0.5, h * 1.4), c(-dp(s) * 0.9, h * 0.6), c(-dp(s) * 0.6, -0.6)];
  }), mats);
  return { on, fill, card, cell, edge, xy, nrm };
}

// A sculpted band through points [x, z, y] in a frame's elevation, with
// the same section as the halo. `k(u)` scales its width along the way.
function sweepF(S, F, pts, { w = 1.5, d = 1.2, mats, k = () => 1, n = 6, flip = 1 }) {
  const path = n ? spline(pts, n) : pts, N = path.length;
  loft(S, path.map(([x, z, y], i) => {
    const a = path[Math.max(0, i - 1)], b = path[Math.min(N - 1, i + 1)];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = ((b[1] - a[1]) / l) * flip, nz = (-(b[0] - a[0]) / l) * flip;
    const s = k(i / (N - 1)), P2 = (r, o) => F.P(x + nx * r * w * s, y + o * d * (0.35 + 0.65 * s), z + nz * r * w * s);
    return [P2(-0.35, -1), P2(0.35, -1), P2(1, -0.5), P2(1, 0.5), P2(0.35, 1), P2(-0.35, 1), P2(-1, 0.5), P2(-1, -0.5)];
  }), mats);
}

// A round emblem in a frame's elevation: a lit rim round a disc that
// carries three stacked chevrons.
function emblem(S, F, x, z, y, r, { glow, trimS, trim2S }) {
  const { B, use, P } = S, n = 28;
  const ring = (s, o) => range(n, (u) => F.P(x + Math.cos(u * TAU) * r * s, y + o, z + Math.sin(u * TAU) * r * s));
  use([P.trimD[0], K.paint, { glow: 0.3 }]); B.poly(ring(1, 0.3).slice(0, n), F.H(0, -1));
  use(SILVER); B.poly(ring(1, 2.2).slice(0, n), F.H(0, 1));
  B.sheet([ring(1, 0.3), ring(1, 2.2)], (j, i) => F.H(Math.cos((i / n) * TAU), 0, Math.sin((i / n) * TAU)));
  loft(S, range(n * 1.5, (u) => {
    const a = u * TAU, c = Math.cos(a), s = Math.sin(a), P2 = (q, o) => F.P(x + c * (r + q * r * 0.17), y + o, z + s * (r + q * r * 0.17));
    return [P2(-0.35, -1), P2(0.35, -1), P2(1, -0.5), P2(1, 0.8), P2(0.35, 1.6), P2(-0.35, 1.6), P2(-1, 0.8), P2(-1, -0.5)];
  }), [glow, PEARL, PEARL, trimS, PEARL, PEARL, trimS, trimS], { caps: false });
  for (let i = 0; i < 3; i++) {
    const o = (i - 1) * r * 0.42, w = r * (i === 1 ? 0.62 : 0.5), h = r * 0.2, lift = r * 0.3;
    use(i === 1 ? glow : trim2S);
    for (const sg of [-1, 1]) F.slab([[x, z + o + lift], [x + sg * w, z + o], [x + sg * w, z + o - h], [x, z + o + lift - h]], y - 0.4, y + 0.3);
  }
}

function buildBoard(S, end, zFloor, glow, J) {
  const { use, P } = S;
  const R = S.mainScreen(end, { lip: 0.7, body: GRAPH, thick: 4 });
  const F = R.F, ki = end > 0 ? 0 : 1;
  const trimS = [P.trim[0], K.paint, { rough: 0.35 }], trim2S = [P.trim2[0], K.paint, { rough: 0.35 }];
  const frameM = [glow, trimS, PEARL, PEARL, PEARL, CHAMP, GRAPH];

  // Crest over the screen.
  const cw = 38, ch = cw / 16, cz0 = R.z1 + 0.5;
  S.housing(F, 0, -0.3, 3, cz0, ch, [[cw, S.sign(F, "crest", ki, M.video, 0.95)]], { lip: 0.3, deep: 0.15, body: GRAPH });
  const TOP = cz0 + ch + 0.8, BOT = 27.0;

  // Core: a slab behind the housing with rolled edges.
  const CW = 21.6;
  use(GRAPH);
  F.front(-CW, CW, 0.8, BOT, R.z0); F.front(-CW, CW, 0.8, R.z1, TOP);
  F.front(-CW, R.x0, 0.8, R.z0, R.z1); F.front(R.x1, CW, 0.8, R.z0, R.z1);
  use(SILVER); F.box(-CW, CW, 0.8, 7, BOT, TOP, { front: false, rear: true });
  for (const [z, dir] of [[TOP, 1], [BOT, -1]]) {
    loft(S, range(16, (u) => {
      const x = mix(-CW - 1, CW + 1, u), k = 1 - 0.5 * smooth(CW - 6, CW + 1, Math.abs(x)), h = (dir > 0 ? 1.0 : 0.5) * k, w = 1.1 * k;
      return [[0.7, -0.25], [0.8 - w * 0.8, 0], [0.8 - w, h * 0.6], [0.8 - w * 0.5, h * 1.3], [4, h * 1.4], [7.4, h * 0.6], [7, -0.6]].map(([y, dz]) => F.P(x, y, z + dir * dz));
    }), frameM);
  }
  (end > 0 ? haloSurround : wingSurround)(S, F, { TOP, BOT, zFloor, glow, trimS, trim2S, frameM });
  podium(S, end > 0 ? NORTH : SOUTH, zFloor, glow, J);
  return R;
}

// North: a lens-shaped board inside a ring of light, crowned by a round emblem.
function haloSurround(S, F, { TOP, BOT, zFloor, glow, trimS, trim2S, frameM }) {
  const { B, use, P } = S;
  // Wings: curved shells set behind the core, sweeping toward the field
  // and rolling away at their tips.
  const WL = 22.6, path = planPath(20.5, 2.0, WL, (a) => -0.42 * smooth(0, 4, a) + 1.25 * smooth(12, WL, a));
  const kw = (a) => clamp(a / WL);
  const tipK = (a) => { const k = clamp((a - 18.6) / 4); return 1 - Math.sqrt(1 - k * k * 0.97); };
  const wt = (a) => mix(mix(TOP - 1.4, 45.8, Math.pow(kw(a), 2.6)), 40.5, tipK(a));
  const wb = (a) => mix(mix(BOT + 0.6, 33.6, Math.pow(kw(a), 2.8)), 39.5, tipK(a));
  for (const sg of [-1, 1]) {
    const W = shellPanel(S, F, path, WL, sg, wt, wb, { deep: (a) => mix(4.5, 1.6, kw(a)) });
    const a0 = 1.9, wh = 18, a1 = a0 + wh * 0.6, wz = 29.6;
    W.fill(0, a0, wb, wt);
    W.cell(a0, a1, wz, wz + wh, signUV("wing", sg > 0 ? 1 : 0));
    W.fill(a1, a1 + 0.8, wb, wt);
    // Outer bay: a banner lit like a screen.
    const b0 = a1 + 0.8, bh = 10.8, b1 = b0 + bh / 2, bz = 39.6 - bh / 2;
    W.cell(b0, b1, bz, bz + bh, signUV("banner", sg > 0 ? 1 : 0), M.video, 0.85);
    W.fill(b1, b1 + 0.6, wb, wt);
    W.fill(b1 + 0.6, b1 + 1.1, wb, wt, glow);
    W.fill(b1 + 1.1, WL, wb, wt, [P.trim[0], K.fins]);
    const size = (a) => [mix(1.0, 0.5, kw(a)), mix(1.1, 0.6, kw(a))];
    W.edge(wt, 1, size, frameM); W.edge(wb, -1, size, frameM);
    // A leg under each wing.
    use(RIB);
    B.tube(bez(W.on(7, -2.5, zFloor), W.on(7, -3, 24), W.on(10, -2, wb(10) + 1), 5), (u) => 1.0 - 0.4 * u, 8);
  }

  // A pearl brow close over the crest.
  const hoodZ = (x) => TOP + 0.5 + 0.8 * (1 - (x / 30) ** 2);
  canopyF(S, F, { half: 30, y0: -2.2, y1: 8, zf: hoodZ, th: 1.2, lip: glow, sweep: 4, tilt: 0.4 });
  use(BONE);
  for (const x of [-14, 0, 14]) F.bar([x, 4, TOP], [x, 4, hoodZ(x)], 0.45, 6);

  // The halo: a ring of light round the whole board, bent in plan to
  // follow the bowl so that it stands clear of the seats.
  const H = { rx: 49, rz: 29.5, cz: 45.5, y: 10.5, bend: 0.004 };
  nimbus(S, F, { ...H, a0: -1.05, a1: PI + 1.05, w: 2.0, d: 1.6, mats: [glow, PEARL, PEARL, trimS, PEARL, PEARL, CHAMP, trimS] });
  const I = { rx: 45, rz: 26, cz: 45.3, y: 9.5, bend: 0.004 };
  nimbus(S, F, { ...I, a0: -0.75, a1: PI + 0.75, w: 0.6, d: 0.8, mats: [glow, glow, trimS, trimS, trimS, trimS, trimS, glow], taper: true });

  // The crown: a round emblem standing over the brow, with broad swept
  // blades reaching from it to the ring.
  const ez = TOP + 9.4, ey = 2.6, er = 5.8;
  emblem(S, F, 0, ez, ey, er, { glow, trimS, trim2S });
  use(trimS); F.box(-3, 3, ey + 0.8, ey + 3.5, TOP - 0.5, ez, { bot: false });
  const inner = (sg, a) => { const x = I.rx * 0.99 * Math.cos(a); return [sg * x, I.cz + I.rz * 0.99 * Math.sin(a), I.y - I.bend * x * x - 1.0]; };
  for (const sg of [-1, 1]) {
    [[0.45, 1.12, 1.7, -1.2], [-0.35, 0.86, 1.9, -2.2]].forEach(([e0, a, w, sag], i) => {
      const p0 = [sg * (er - 0.5) * Math.cos(e0), ez + (er - 0.5) * Math.sin(e0), ey + 1.6];
      const p2 = inner(sg, a);
      const p1 = [mix(p0[0], p2[0], 0.45), mix(p0[1], p2[1], 0.45) + sag, mix(p0[2], p2[2], 0.5)];
      const m = i ? trim2S : PEARL;
      sweepF(S, F, [p0, p1, p2], { w, d: 0.9, n: 7, flip: sg, mats: [glow, m, m, trimS, m, m, trimS, trimS], k: (u) => Math.max(0.1, Math.sin(PI * (0.15 + 0.85 * u)) ** 0.7) });
    });
  }
  // Spokes tying the halo to the body.
  use(BONE);
  for (const sg of [-1, 1]) for (const a of [0.55, 0.95]) {
    const aa = sg > 0 ? a : PI - a, x = H.rx * Math.cos(aa), z = H.cz + H.rz * Math.sin(aa);
    B.bar(F.P(sg * 16, 7, 44), F.P(x, H.y - H.bend * x * x + 0.5, z), 0.3, 5);
  }
}

// South: a gateway. Two tall pylons flank the screen and flare apart
// over it, cradling a second screen, while swept wings spread outward
// and upward from their feet.
function wingSurround(S, F, { TOP, BOT, zFloor, glow, trimS, trim2S, frameM }) {
  const { B, use, P } = S;
  const ringM = [glow, PEARL, PEARL, trimS, PEARL, PEARL, CHAMP, trimS];
  const ring2 = [glow, trim2S, trim2S, trimS, trimS, trimS, trimS, trimS];
  const taper = (u) => (0.75 + 0.45 * Math.sin(Math.min(1, u * 1.15) * PI)) * (1 - 0.93 * smooth(0.6, 1, u));
  const leaf = (u) => Math.max(0.07, Math.sin(u * PI) ** 0.75);

  // The second screen over the crest, held in a cradle that springs
  // from the pylons.
  const hh = 10.5, hw = hh * 2, hz = TOP + 4.2;
  const A = S.housing(F, 0, 1.5, 6, hz, hh, [[hw, S.sign(F, "hero", 1, M.video, 0.95)]], { lip: 0.6, deep: 0.3, body: GRAPH });
  use([P.trim[0], K.lattice, { extra: 0.5 }]); F.slab([[-9, TOP - 1.3], [9, TOP - 1.3], [hw / 2, A.z0 + 0.4], [-hw / 2, A.z0 + 0.4]], 3.2, 5.6, { rear: true });
  sweepF(S, F, [[-23, TOP + 0.5, 3.4], [-12, A.z0 - 0.6, 2.2], [0, A.z0 - 1.0, 2.0], [12, A.z0 - 0.6, 2.2], [23, TOP + 0.5, 3.4]], { w: 1.0, d: 1.4, mats: ringM, k: (u) => 1.3 - 0.5 * Math.sin(u * PI) });
  sweepF(S, F, [[-hw / 2 - 3, A.z1 - 2.5, 3.6], [-hw / 2, A.z1 + 1.0, 3.0], [0, A.z1 + 2.2, 2.8], [hw / 2, A.z1 + 1.0, 3.0], [hw / 2 + 3, A.z1 - 2.5, 3.6]], { w: 1.1, d: 1.4, mats: ringM, flip: -1, k: (u) => 0.25 + 0.95 * Math.sin(u * PI) });
  use(BONE);
  for (const sg of [-1, 1]) F.bar([sg * (hw / 2), 4, hz + hh * 0.5], [sg * 22.5, 3.5, hz + hh * 0.3], 0.35, 5);

  const WL = 22, path = planPath(25.5, 3.5, WL, (a) => -0.38 - 0.25 * smooth(12, WL, a));
  const kw = (a) => clamp(a / WL);
  const wb = (a) => BOT + 4 + 2.5 * kw(a) + 14 * Math.pow(clamp((a - 16.5) / 5.5), 1.5);
  const wt = (a) => mix(46.5, 49, kw(a));
  for (const sg of [-1, 1]) {
    const X = (pts) => pts.map(([x, z, y]) => [sg * x, z, y]);
    // Pylon.
    sweepF(S, F, X([[19, zFloor, 5], [22.5, 27, 3.5], [23.8, 38, 2.5], [23.2, 50, 2.5], [21.5, 60, 3], [24, 69, 4], [30, 77, 5]]), { w: 2.1, d: 2.2, mats: ringM, flip: sg, k: (u) => (0.8 + 0.4 * Math.sin(u * PI)) * (1 - 0.93 * smooth(0.72, 1, u)) });
    sweepF(S, F, X([[25.5, 47, 6], [25.5, 58, 6], [29, 66, 6.5], [36, 72, 7]]), { w: 1.1, d: 1.1, mats: ring2, flip: sg, k: leaf });

    // Wing.
    const W = shellPanel(S, F, path, WL, sg, wt, wb, { deep: (a) => mix(4, 1.2, kw(a)) });
    const a0 = 1.2, mh = 10.4, a1 = a0 + mh * 1.5, mz = 35.4, rh = (mh * 1.5) / 16, rz = mz - 0.5 - rh;
    W.fill(0, a0, wb, wt);
    W.card(a0, a1, mz, mz + mh, signUV("mural", sg > 0 ? 1 : 0), M.video, 0.95);
    W.fill(a0, a1, mz + mh, wt);
    W.card(a0, a1, rz, rz + rh, signUV("ribbon", sg > 0 ? 7 : 2), M.ribbon, 0.95);
    W.fill(a0, a1, rz + rh, mz);
    W.fill(a0, a1, wb, rz, [P.trim[0], K.fins]);
    W.fill(a1, a1 + 0.6, wb, wt);
    W.fill(a1 + 0.6, a1 + 1.2, wb, wt, glow);
    W.fill(a1 + 1.2, WL, wb, wt, [P.trim[0], K.lattice, { extra: 0.6 }]);
    const size = (a) => [mix(0.9, 0.4, kw(a)), mix(0.9, 0.45, kw(a))];
    W.edge(wt, 1, size, frameM); W.edge(wb, -1, size, frameM);

    // Blades sweeping out under the wing and up past its tip.
    sweepF(S, F, X([[22, 25.5, 6], [32, 28.5, 3], [42, 33.5, -1.5], [50, 43, -5], [54, 55, -6.5], [55, 66, -7]]), { w: 2.1, d: 1.6, mats: ringM, k: taper, flip: sg });
    sweepF(S, F, X([[34, 27.5, 6], [45, 32.5, 1.5], [53.5, 42, -2.5], [58, 54, -4]]), { w: 1.2, d: 1.0, mats: ring2, k: leaf, flip: sg });
    use(RIB);
    B.tube(bez(W.on(2, -2.5, zFloor), W.on(3, -3, 26), W.on(9, -2, wb(9) + 1), 5), (u) => 1.0 - 0.4 * u, 8);
  }
}

// An upright elliptical ring in a frame, bent in plan. Its section runs
// from the front's middle round the outside.
function nimbus(S, F, { rx, rz, cz, y, bend = 0, a0, a1, w, d, mats, taper = false, n = 72 }) {
  const secs = range(n, (u) => {
    const a = mix(a0, a1, u), c = Math.cos(a), s = Math.sin(a);
    const x = rx * c, z = cz + rz * s, yy = y - bend * x * x;
    let nx = c / rx, nz = s / rz; const l = Math.hypot(nx, nz); nx /= l; nz /= l;
    const k = taper ? 0.15 + 0.85 * Math.sin(u * PI) ** 0.7 : (0.85 + 0.45 * Math.max(0, s)) * (0.4 + 0.6 * smooth(0, 0.12, Math.min(u, 1 - u)));
    const P2 = (r, o) => F.P(x + nx * r * w * k, yy + o * d * k, z + nz * r * w * k);
    return [P2(-0.35, -1), P2(0.35, -1), P2(1, -0.5), P2(1, 0.5), P2(0.35, 1), P2(-0.35, 1), P2(-1, 0.5), P2(-1, -0.5)];
  });
  loft(S, secs, mats);
}

// The base under the board. It carries on the line of the middle deck,
// easing back in front of the screen, and holds the live strip well above
// the plaza so that the rail in front never hides it.
// `J` gives the deck's front where the two meet: { cut, d, zt, zb, lo }.
function podium(S, c, z0, glow, J) {
  const { B, use, P } = S;
  const q0 = qOf(c), T = (f) => tOfQ(q0 + f);
  const k = (f) => smooth(J.cut, J.cut - 16, Math.abs(f));
  const D = (f) => mix(J.d, 29.6 + 0.8 * (1 - (f / J.cut) ** 2), k(f));
  const sh = 3.0, sw = sh * 8, top = 25.9;
  const zT = (f) => mix(J.zt, top, k(f)), zB = (f) => mix(J.zb, top - 0.4 - sh - 0.2, k(f));
  const zL = (f) => mix(J.lo, zB(f) - 0.75, k(f));
  const run = (a, b, step = 2) => range(Math.max(1, Math.ceil((b - a) / step)), (u) => mix(a, b, u));
  const pt = (f, o, z) => at(T(f), D(f) + o, z);
  const strip = (fs, f0, f1, m, hint = "in") => { use(m); band(S, fs.map(T), (t, i) => [D(fs[i]) + f0(fs[i])[0], f0(fs[i])[1]], (t, i) => [D(fs[i]) + f1(fs[i])[0], f1(fs[i])[1]], hint); };
  const wall = (fs, za, zb, m, o = 0) => strip(fs, (f) => [o, za(f)], (f) => [o, zb(f)], m);
  const card = (C, fs, za, zb, uv, e, loc, o = 0) => {
    const r = [...fs].reverse();
    for (let i = 0; i + 1 < r.length; i++) {
      const a = r[i], b = r[i + 1], s0 = (r[0] - a) / (r[0] - r[r.length - 1]), s1 = (r[0] - b) / (r[0] - r[r.length - 1]);
      C.quad(pt(a, o, za(a)), pt(b, o, za(b)), pt(b, o, zb(b)), pt(a, o, zb(a)), [mix(uv[0], uv[2], s0), uv[1], mix(uv[0], uv[2], s1), uv[3]], e, loc || [s0 * sw, 0, s1 * sw, sh]);
    }
  };
  const all = run(-J.cut, J.cut), mid = run(-sw / 2, sw / 2, 3);
  const ia = (f) => zB(f) + 0.2, ib = (f) => zT(f) - 0.2;
  wall(all, zB, ia, GRAPH); wall(all, ib, zT, GRAPH);
  // The live strip.
  const s0 = () => top - 0.4 - sh, s1 = () => top - 0.4;
  card(S.live, mid, s0, s1, [0, 0, 1, 1], [5, 1, 1, 1]);
  wall(mid, ia, s0, GRAPH); wall(mid, s1, ib, GRAPH);
  for (const sg of [-1, 1]) {
    const seg = (a, b, st) => (sg > 0 ? run(a, b, st) : run(-b, -a, st));
    wall(seg(sw / 2, sw / 2 + 0.8), ia, ib, GRAPH);
    const g0 = sw / 2 + 0.8, g1 = J.cut - 1.2, n = 3;
    for (let i = 0; i < n; i++) {
      const a = mix(g0, g1, i / n), b = mix(g0, g1, (i + 1) / n), fs = seg(a, b), w = b - a, h = ib((a + b) / 2) - ia((a + b) / 2);
      if (i === 0) {
        // A lit word beside the score.
        const kk = next(S, "rib") + (c === SOUTH ? 2 : 0), uv = ribbonRun(1 / 3, () => kk)[0].uv, hh = (w * 3) / 16, m = (ia(a) + ib(a)) / 2;
        card(S.signs, fs, () => m - hh / 2, () => m + hh / 2, uv, S.ex(M.ribbon, 1, S.rnd()));
        const tm = [P.trim[0], K.paint, { glow: 0.4 }];
        wall(fs, ia, () => m - hh / 2, tm); wall(fs, () => m + hh / 2, ib, tm);
      } else card(S.glass, fs, ia, ib, [0, 0, w, h], [w, h, S.rnd() * 50, 0], [1, 0, 1, 0]);
      use(CHAMP_S); B.bar(pt(sg * a, -0.2, ia(a)), pt(sg * a, -0.2, ib(a)), 0.22, 5);
    }
    use(CHAMP_S); B.bar(pt(sg * g1, -0.2, ia(g1)), pt(sg * g1, -0.2, ib(g1)), 0.22, 5);
    wall(seg(g1, J.cut), ia, ib, GRAPH);
  }
  // A slim chin, so that the club front under it shows from the field.
  const nose = (f) => -0.25 - 0.2 * k(f);
  strip(all, (f) => [-0.25, zB(f) - 0.3], (f) => [0, zB(f)], glow, "inup");
  strip(all, (f) => [nose(f), mix(zB(f) - 0.3, zL(f), 0.4)], (f) => [-0.25, zB(f) - 0.3], PEARL);
  strip(all, (f) => [0.8, zL(f)], (f) => [nose(f), mix(zB(f) - 0.3, zL(f), 0.4)], PEARL, "indown");
  strip(all, (f) => [1.8, zL(f) - 0.1], (f) => [0.8, zL(f)], CEIL, DOWN);
  clubFront(S, { c, z0, cut: J.cut, zL, pt, run, strip, wall, card, T, rail: J.rail });
  // Top, running back to close under the board.
  strip(all, (f) => [0, zT(f)], (f) => [0.7, zT(f)], PEARL, UP);
  use(P.floor); band(S, all.map(T), (t, i) => [D(all[i]) + 0.7, zT(all[i])], () => [J.back, top - 0.3], UP);
  use(SILVER); S.T.rear(T(-J.cut), T(J.cut), J.back, z0, top - 0.3);
}

// The front of the club under the podium: lit words and chevrons, warm
// glass and planted bays between pearl piers, with fans in front.
function clubFront(S, { c, z0, cut, zL, pt, run, wall, card, T, rail }) {
  const { B, use, P } = S, south = c === SOUTH;
  const O = 0.7, head = (f) => zL(f) + 0.1, foot = () => z0, sill = () => z0 + 0.7;
  const trimS = [P.trim[0], K.paint, { rough: 0.4, glow: 0.35 }], hot = [P.trim2[0], K.paint, { rough: 0.4, glow: 0.3 }];
  const leaf = [[0.13, 0.25, 0.06], K.hedge, { glow: 0.3 }];
  const glass = (a, b) => {
    const fs = run(a, b, 2.5), w = b - a, h = zL((a + b) / 2) - sill();
    wall(fs, foot, sill, hot, O);
    // The pane shows the upper part of a taller room, where the lights are.
    card(S.glass, fs, sill, head, [0, 0.5, w, h + 0.5], [w, h + 0.5, 7 + S.rnd() * 60, 0], [1, 0, 1, 0], O);
  };
  // `n` copies of a lit panel `h` tall, held high in the bay.
  const lit = (a, b, h, uv, n = 1) => {
    const fs = run(a, b, 2.5), z1 = Math.min(zL(a), zL(b)) - 0.3, e = S.ex(M.ribbon, 1.0, S.rnd());
    for (let i = 0; i < n; i++) card(S.signs, run(mix(a, b, i / n), mix(a, b, (i + 1) / n), 2.5), () => z1 - h, () => z1, uv, e, null, O);
    wall(fs, foot, () => z1 - h, trimS, O); wall(fs, () => z1, head, trimS, O);
  };
  const words = (a, b, n, i) => lit(a, b, ((b - a) * 3) / (16 * n), ribbonRun(n / 3, () => i)[0].uv);
  const chev = (a, b) => {
    const n = Math.max(1, Math.round((b - a) / 7.5)), k = (16 * 216) / 1019;
    lit(a, b, (b - a) / n / k, signUV("ribbon", 7, 21.5 / 1019, 237.5 / 1019), n);
  };
  const green = (a, b) => { const fs = run(a, b, 2.5); wall(fs, foot, sill, PEARL, O); wall(fs, sill, head, leaf, O); };
  const pier = (a, b) => {
    wall([a, b], foot, head, GRAPH, O);
    const m = (a + b) / 2;
    use(PEARL); B.bar(pt(m, O - 0.3, z0), pt(m, O - 0.3, zL(m) + 0.1), 0.42, 6);
  };

  const mid = south ? 9 : 11.5;
  if (south) chev(-mid, mid); else words(-mid, mid, 2, 0);
  const lay = south ? [[(a, b) => words(a, b, 1, a > 0 ? 6 : 3), 10.5], [glass, 7], [green, 0]] : [[glass, 6.5], [chev, 7.5], [glass, 0]];
  for (const sg of [-1, 1]) {
    let f = mid;
    const take = (w) => { const s = sg > 0 ? [f, f + w] : [-f - w, -f]; f += w; return s; };
    for (const [bay, w] of lay) { pier(...take(1)); bay(...take(w || cut - f)); }
  }
  // Fans in loose groups along the rail, clear of the words.
  for (const [a, b] of south ? [[-30, -24], [24, 30]] : [[-19.5, -13], [13, 19.5], [-34, -29], [29, 34]]) S.standArc(T(a), T(b), rail, rail + 1.6, z0, { gap: 1.2, rows: 2, upper: true });
}

// ---- The venue -------------------------------------------------------------------

export function* build(S, v) {
  const { B, T, P, use } = S;
  const glow = [P.accent[0], K.glow, { glow: 1.5, extra: 1 }];
  const fins = [P.trim[0], K.fins], slats = [P.trimD[0], K.slat];
  const e = endness, fe = fromEnd;
  const Rf = roofShape();
  // The stretch of a side that stops `f` yards short of each end's middle.
  const sideCut = (c, f) => { const h = QUART - f; return [tU(qU(c) - h), tU(qU(c) + h)]; };
  const endCut = (c, f) => [tU(qU(c) - f), tU(qU(c) + f)];

  const { cD, z } = lowerBowl(S, { rows: 24, z0: 2.8, rise: 0.47, walk: 4, tunnel: { style: "arch", body: [[0.6, 0.58, 0.55], K.concrete], ring: P.trim2 }, wall: { cap: PEARL, railStyle: 2, led: true } });
  yield;
  const suiteO = { fh: 4.0, lip: 1.6, slab: PEARL_P, ceil: TEAK, people: true, pier: CHAMP_S, edge: 0.7 };
  const z1 = S.suites(0, PERIMETER, cD, z, { ...suiteO, floors: 1 });
  const wave = (t, ph = 0) => 0.5 + 0.5 * Math.cos(e(t) * 9 + ph);

  // ---- Middle deck, wrapping in beside the boards ----
  const CUT = 36, SCUT = 98;
  const z2 = z1 + 4.0, meet = cD + 4;
  const tip = (t) => smooth(CUT + 24, CUT, fe(t));
  const CR = rake({ d0: (t) => 26.2 + 1.8 * smooth(0.05, 0.5, e(t)) + 1.0 * tip(t), z0: (t) => z2 + 2.5 + 0.7 * smooth(0.3, 0, e(t)), rise: 0.6 });
  const cRows = (t) => mix(mix(7, 9, smooth(100, 66, fe(t))), 3, tip(t));
  const zc = CR.Z(EAST, 7);

  // ---- Upper bowl, one sweep all the way round ----
  const sd = 37.5, zs = zc + 1.4, z3 = zs + 4.2, m2 = sd + 4;
  const zu0 = z3 + 2.6;
  const fall = (t) => smooth(130, 50, fe(t)), hide = (t) => smooth(72, 26, fe(t));
  // The front runs level wherever it carries ribbons, then sweeps down
  // behind the boards. LEVEL fits six whole ribbons to each side.
  const LEVEL = QUART - 96, dive = (t) => smooth(LEVEL, 24, fe(t));
  const UR = rake({
    d0: (t) => 35 + 5 * fall(t) + 13 * hide(t),
    z0: (t) => zu0 + 0.5 - 10.5 * dive(t),
    rise: 0.7, run: 0.9,
  });
  const uRows = (t) => 22 - 8 * smooth(140, 56, fe(t)) - 11 * smooth(84, 28, fe(t));

  // Where the front sweeps down it wears a lit fascia in place of words.
  const plain = (a, b, dF, zf, h) => {
    const ts = stations(a, b, 45, 3);
    const swell = (t) => 0.5 + 0.5 * Math.cos((fe(t) - LEVEL) * 0.22);
    const l0 = (t) => zf(t) + h * (0.12 + 0.3 * swell(t)), l1 = (t) => l0(t) + h * 0.4;
    const lit = [P.trim[0], K.paint, { rough: 0.4, glow: 0.5 }];
    use(lit); band(S, ts, (t) => [dF(t), zf(t)], (t) => [dF(t), l0(t)], "in");
    use(glow); band(S, ts, (t) => [dF(t), l0(t)], (t) => [dF(t), l1(t)], "in");
    use(lit); band(S, ts, (t) => [dF(t), l1(t)], (t) => [dF(t), zf(t) + h], "in");
  };
  yield;
  const U = flowDeck(S, UR, EAST, EAST + PERIMETER, { rows: 22, rowsAt: uRows, w: 16, tone: (s) => (s.k % 2 ? P.seat2 : null) });
  yield;
  const umeet = (t) => Math.max(m2, U.D(t, 0) + 3.5);
  const UF = deckFront(S, U, {
    meet: umeet, base: (t) => mix(z3, z1, smooth(SCUT, SCUT - 20, fe(t))), swell: (t) => wave(t, PI), lineM: P.trim, h: 2.0, drop: 1.4, under: false,
    ribbon: (fd, z0, h) => {
      for (const c of [EAST, WEST]) flowRibbon(S, ...sideCut(c, LEVEL), fd, z0, h, { gain: 0.85, pick: (i) => [2, 0, 6, 3, 9, 7, 1, 8][i % 8] });
      for (const c of [NORTH, SOUTH]) plain(...endCut(c, LEVEL), fd, z0, h);
    },
  });

  let J;
  for (const c of [EAST, WEST]) {
    yield;
    const [a, b] = sideCut(c, CUT), [ua, ub] = sideCut(c, SCUT);
    S.suites(a, b, cD, z1, { ...suiteO, floors: 1, accent: P.trim });
    use(P.floor); T.deck(a, b, cD, meet, z2);
    const C = flowDeck(S, CR, a, b, { rows: 9, rowsAt: cRows, w: 14, club: (s) => e(s.m) < 0.28, tone: (s) => (s.k % 2 ? P.seat2 : null) });
    const CF = deckFront(S, C, { meet, base: z2, swell: (t) => wave(t) * (1 - tip(t)), lineM: glow, h: 2.2, ribbon: (fd, z0, h) => flowRibbon(S, a, b, fd, z0, h, { game: c }) });
    J = { cut: CUT, d: CF.fd(a), zt: CF.zt(a), zb: CF.zb(a), lo: CF.low(a), back: 46, rail: cD - 0.8 };
    for (const [t, dir] of [[a, -1], [b, 1]]) deckCheek(S, C, CF, t, dir, { foot: z1, back: umeet(t) + 0.5 });
    const cB = (t) => [C.D(t, C.R(t)), C.Z(t, C.R(t)) - 0.4];

    // Upper suites on a raised sill behind the club deck.
    const uts = stations(ua, ub, sd, 4);
    use(P.floor); band(S, uts, cB, (t) => [sd - 1.6, cB(t)[1]], UP);
    use(slats); band(S, uts, (t) => [sd - 1.6, cB(t)[1] - 0.2], () => [sd - 1.6, zs - 0.4], "in");
    use(PEARL); T.strip(ua, ub, sd - 1.6, zs - 0.4, sd - 1.6, zs); T.deck(ua, ub, sd - 1.6, sd, zs);
    S.suites(ua, ub, sd, zs, { ...suiteO, floors: 1, fh: 4.2, accent: P.trim2, bay: 10 });
    use(P.floor); T.deck(ua, ub, sd, m2, z3);
    use(slats); band(S, uts, () => [m2, z3 - 0.2], (t) => [m2, UF.zu(t) + 0.05], "in", { ao: [0.8, 0.6] });
    for (const [t, dir] of [[ua, -1], [ub, 1]]) { use(SILVER); T.sideBox(t, dir, sd - 1.6, m2, zc - 3, z3); }

    // Beyond them, the wall from the middle deck up to the upper one.
    for (const [p, q] of [[a, ua], [ub, b]]) {
      const ts = stations(p, q, m2, 3);
      use(P.floor); band(S, ts, cB, (t) => [umeet(t), cB(t)[1]], UP);
      // A band of warm glass follows the deck, under a dark head.
      const g0 = (t) => cB(t)[1] + 0.8, g1 = (t) => Math.max(g0(t), Math.min(g0(t) + 3.6, UF.zu(t) - 0.6));
      use(PEARL); band(S, ts, (t) => [umeet(t), cB(t)[1] - 0.2], (t) => [umeet(t), g0(t)], "in");
      use(slats); band(S, ts, (t) => [umeet(t), g1(t)], (t) => [umeet(t), Math.max(UF.zu(t), g1(t)) + 0.05], "in");
      const cs = cuts(p, q, Math.round(runAt(p, q, 44) / 8));
      for (let i = 0; i + 1 < cs.length; i++) {
        const g = cuts(cs[i], cs[i + 1], 2).reverse(), w = runAt(cs[i], cs[i + 1], 44), h = Math.max(0.5, g1(g[1]) - g0(g[1]));
        if (g1(g[1]) - g0(g[1]) < 0.3) { use(slats); band(S, g, (t) => [umeet(t), g0(t)], (t) => [umeet(t), g1(t) + 0.05], "in"); continue; }
        cardRun(S.glass, g.map((t) => at(t, umeet(t))), (u) => g0(mix(g[0], g[2], u)), (u) => Math.max(g1(mix(g[0], g[2], u)), g0(mix(g[0], g[2], u)) + 0.02), [0, 0, w, h], [w, h, S.rnd() * 100, 0], [1, 0, 1, 0]);
        use(CHAMP_S); B.bar(at(g[0], umeet(g[0]) - 0.3, g0(g[0])), at(g[0], umeet(g[0]) - 0.3, g1(g[0]) + 0.1), 0.25, 5);
      }
    }
  }

  yield;
  const UB = deckBack(S, U, { h: (t) => mix(3.2, 2.0, hide(t)), m: fins, line: glow, ts: stations(EAST, EAST + PERIMETER, 52, 4) });
  const outer = (t) => Math.max(Rf.backD(t) + 0.5, UB.dB(t) + 2);
  use(P.floor); band(S, stations(EAST, EAST + PERIMETER, 58, 6), (t) => [UB.dB(t) + 1, UB.zT(t) - 1.5], (t) => [outer(t), UB.zT(t) - 1.5], UP);

  // Clerestory over the sides. What hangs from the roof throws no shadow.
  for (const c of [EAST, WEST]) {
    const [ga, gb] = sideSpan(c, 36), gts = stations(ga, gb, 64.5, 8);
    glassRun(S, gts, 64.5, (t) => UB.zT(t) - 1.5, (t) => Rf.zB(t));
    for (let k = -3; k <= 3; k++) {
      if (!k) continue;
      const t = tOfQ(qOf(c) + k * 22 + 11 * Math.sign(k)), p = Rf.P(t, 0.72);
      if (Math.abs(k) === 2) S.speakers(T.frame(p, normalAt(t)), 0, 0, p[2] - 4, 4, SOFT);
      else S.banner(T.frame(p, normalAt(t)), 0, 0, p[2] - 4, 7.5, k + 3 + (c === WEST ? 2 : 0), 4, SOFT);
    }
  }

  // ---- Ends ----
  for (const [end, c] of [[1, NORTH], [-1, SOUTH]]) {
    yield;
    const [a, b] = endCut(c, CUT), ts = stations(a, b, 45, 4);
    use(P.floor); band(S, ts, () => [cD, z1], (t) => [umeet(t), z1], UP);
    use(slats); band(S, ts, (t) => [umeet(t), z1 - 0.2], (t) => [umeet(t), UF.zu(t) + 0.05], "in");
    S.arcRail(a + 0.3, b - 0.3, cD - 1.4, z1, 1.05, 2);
    buildBoard(S, end, z1, glow, J);
    for (let k = -6; k <= 6; k++) {
      if (Math.abs(k) < 4) continue;
      const t = tOfQ(qOf(c) + k * 13);
      S.flag(at(t, UB.dB(t) + 0.5, UB.zT(t)), { pole: 7, len: 3.6, tall: 2.4 });
    }
    const [ga, gb] = endCut(c, QUART - 50 - (36 / 90) * 100.5), gts = stations(ga, gb, 62, 6);
    use(HEDGE); band(S, gts, (t) => [outer(t), UB.zT(t) - 2], (t) => [outer(t), Math.max(UB.zT(t) + 1, 33)], "in");
    if (end < 0) {
      const lo = (t) => Math.max(UB.zT(t) + 1, 33), hi = (t) => Rf.zAt(t, outer(t));
      blade(S, gts, (t) => [outer(t), lo(t), 0.7, 0.5], PEARL);
      glassRun(S, gts, outer, lo, hi);
      use(RIB, SOFT);
      const n = gts.length - 1, nr = 4, nd = (i, j) => at(gts[i], outer(gts[i]) - 1.2, mix(lo(gts[i]), hi(gts[i]), j / nr));
      for (let j = 0; j < nr; j++) for (let i = 0; i <= n; i++) {
        if ((i + j * 2) % 4 !== 0) continue;
        if (i + 2 <= n) B.bar(nd(i, j), nd(i + 2, j + 1), 0.4, 5);
        if (i - 2 >= 0) B.bar(nd(i, j), nd(i - 2, j + 1), 0.4, 5);
      }
    }
  }

  // ---- Roof and its columns ----
  yield;
  const roof = buildRoof(S, Rf, glow);
  yield;
  for (let i = 0; i < roof.NR; i += 2) {
    const t = roof.tq(i + 1, 0);
    if (e(t) > 0.82) continue;
    const big = e(t) > 0.55, dF = Math.min(Rf.backD(t) - 2, UB.dB(t) + 4), zF = UB.zT(t) - 2;
    const fork = at(t, dF - 2, mix(zF, Rf.zAt(t, dF), big ? 0.5 : 0.35));
    tree(S, at(t, dF, zF), fork, [roof.rib(i, 0.55, -2.5), roof.rib(i + 2, 0.55, -2.5), roof.rib(i, 0.2, -2.5), roof.rib(i + 2, 0.2, -2.5)], { r: big ? 1.7 : 1.3, o: SOFT });
  }
  // Like the roof they hang from, the banks throw no shadow.
  for (let i = 0; i < 4; i++) {
    const k = bankAt(i, 22), d = Rf.edge(k.t) + 1.5, zz = Rf.zF(k.t) - roof.thick(k.t) - 2.6;
    const F = S.mainBank(i, at(k.t, d, zz), { w: 12, h: 3.6, body: PEARL, cast: false });
    use(BONE, SOFT); for (const s of [-4, 4]) F.bar([s, 0.5, zz + 1.6], [s, 0.5, zz + 3.4], 0.2, 5);
  }
  yield;
  backdrop(S, v);
  return { top: 54, depth: 65 };
}
