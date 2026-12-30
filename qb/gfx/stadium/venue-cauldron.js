// Cauldron: a steep, loud, open-air bowl. A club ring runs unbroken
// round the field, the upper decks rise and fall in one saddle under
// trussed canopies, and the far board is cradled between two great
// horns under a crown of blades, with stands climbing round it. The
// near board hangs in an open steel gantry before a wall of stands.
import { mix3 } from "../render/shared.js";
import { PERIMETER, at, normalAt, EAST, NORTH, WEST, SOUTH, bays, grow } from "./bowl.js";
import { K, mix, smooth, clamp, UP, DOWN, add, sub, cross, norm, lerp, along } from "./kit.js";
import { tier, grey, dye, bankAt, M } from "./parts.js";
import { hold } from "./dye.js";
import { sideSpan, endSpan, lowerBowl, walk, deckOver, MEMBRANE, boardWing, bezel, sweepAlong } from "./common.js";
import { backdrop } from "./backdrop.js";
import { spline, rib, girderAlong, flowRim, liveFascia, prow, colonnade, array } from "./forms.js";
import { SIGN, aspect } from "./signs.js";

const PI = Math.PI;
const luma = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const chroma = (c) => { const m = Math.max(...c); return m > 1e-4 ? (m - Math.min(...c)) / m : 0; };
// Deep navies and greens are lifted so the paint reads as a color;
// near-black becomes a cool gunmetal.
const lift = (c, lo = 0.085, hi = 0.3) => {
  const l = luma(c);
  if (l >= lo) return hold(c, 0.03, hi);
  if (l < 0.004) return [0.085, 0.092, 0.105];
  const k = Math.min(lo / l, 0.62 / Math.max(...c)), o = c.map((v) => v * k), l2 = luma(o);
  return l2 < lo ? mix3(o, [0.36, 0.38, 0.42], (lo - l2) / (0.38 - l2)) : o;
};
const lead = (a) => (luma(a) >= 0.085 ? mix3(hold(a, 0.03, 0.3), grey(0.08), 0.1) : lift(a));
const second = (a, b, c) => (luma(b) >= 0.03 ? lift(b, 0.13, 0.42) : luma(a) > 0.2 ? [0.1, 0.105, 0.12] : mix3(lift(c, 0.2, 0.4), [0.5, 0.5, 0.5], 0.35));
// Light strips burn in the team's accent, or its own color at full
// strength where that accent is only a pale tint.
const burn = (a, b, c) => {
  if (chroma(c) > 0.45) return [...c];
  const s = chroma(b) > 0.5 && luma(b) > 0.03 ? b : chroma(a) > 0.5 && luma(a) > 0.01 ? a : null;
  if (!s) return [...c];
  const m = Math.max(...s), u = mix3(s.map((v) => v / m), [1, 0.85, 0.7], 0.15), k = clamp(0.55 / luma(u), 1, 2.2);
  return u.map((v) => v * k);
};

export const sceneryKind = "hills";
export const palette = () => ({
  trim: [dye(lead), K.panel],
  trimD: [dye((a) => mix3(lift(a), grey(0.03), 0.62)), K.paint],
  trim2: [dye(second), K.panel],
  accent: [dye(burn), K.glow, { glow: 1.2, extra: 1 }],
  seat: dye((a) => (luma(a) >= 0.085 ? a : lift(a, 0.07)).map((v) => Math.min(0.3, v * 0.55 + 0.015))),
  seat2: dye((a) => (luma(a) >= 0.085 ? a : lift(a, 0.07)).map((v) => Math.min(0.2, v * 0.3 + 0.03))),
  flag: dye((a) => lift(a, 0.1, 0.4).map((v) => v * 1.1)),
  flag2: dye(second),
  conc: [grey(0.3, 0.05), K.concrete],
  portal: [grey(0.32, 0.04), K.concrete],
});
const CHAR = [[0.075, 0.078, 0.086], K.panel];
const BONE = [[0.6, 0.59, 0.56], K.panel];
const IVORY = [[0.74, 0.73, 0.7], K.paint, { rough: 0.4 }];
const STEEL = [[0.52, 0.52, 0.52], K.steel];
const IRON = [[0.09, 0.095, 0.105], K.steel];
const IRON2 = [[0.17, 0.175, 0.19], K.steel];
const GALV = [[0.38, 0.39, 0.41], K.steel];
const DECK = [[0.6, 0.6, 0.6], K.decking, { glow: 0.1 }];
const CLAD = [[0.14, 0.145, 0.155], K.decking];
const range = (n, f) => Array.from({ length: n + 1 }, (_, i) => f(i / n, i));
const u2 = (x) => Math.min(1, x * x);
const val = (v, u) => (typeof v === "function" ? v(u) : v);

// ---- Steelwork and sculpted blades ------------------------------------------
function works(S) {
  const { B, P, use } = S;
  const W = {
    team: [P.trim[0], K.paint, { rough: 0.42 }],
    team2: [P.trim2[0], K.paint, { rough: 0.42 }],
    fins: [P.trim[0], K.fins],
    slats: [P.trimD[0], K.slat],
    clad: [P.trim[0], K.decking],
    mesh: [[0.5, 0.5, 0.5], K.lattice, { extra: 0.8 }],
  };
  // A light three-sided strut.
  W.strut = (a, b, r = 0.14) => {
    const D0 = sub(b, a), len = Math.hypot(D0[0], D0[1], D0[2]);
    if (len < 1e-3) return;
    const D = [D0[0] / len, D0[1] / len, D0[2] / len];
    const U = norm(cross(Math.abs(D[2]) < 0.9 ? UP : [1, 0, 0], D)), V = cross(D, U), i0 = B.count;
    for (let s = 0; s < 3; s++) {
      const t = s * 2.0944 + 0.5, cs = Math.cos(t), sn = Math.sin(t);
      const n = [U[0] * cs + V[0] * sn, U[1] * cs + V[1] * sn, U[2] * cs + V[2] * sn];
      B.vert(add(a, n, r * 1.2), n, s, 0, 1); B.vert(add(b, n, r * 1.2), n, s, len, 1);
    }
    for (let s = 0; s < 3; s++) { const i = i0 + s * 2, j = i0 + ((s + 1) % 3) * 2; B.quadI(i, j, j + 1, i + 1); }
  };
  // A flat truss between two lines of points.
  W.web = (hi, lo, r = 0.3, w = r * 0.5, { posts = true, webM, chords = true, last = true } = {}) => {
    if (chords) { B.tube(hi, r, 5); B.tube(lo, r, 5); }
    if (webM) use(webM);
    for (let i = 0; i + 1 < hi.length; i++) {
      W.strut(i % 2 ? lo[i] : hi[i], i % 2 ? hi[i + 1] : lo[i + 1], w);
      if (posts) W.strut(hi[i], lo[i], w * 0.8);
    }
    if (posts && last) W.strut(hi[hi.length - 1], lo[lo.length - 1], w * 0.8);
  };
  W.brace = (a, b, c, d, r = 0.15) => { W.strut(a, c, r); W.strut(b, d, r); };
  // A braced lattice column leaning from [x0, y0] to [x1, y1].
  W.column = (F, [x0, y0], [x1, y1], z0, z1, w0, w1, { m = IRON, r = 0.35, step = 4.5, webM = GALV, d = w0 } = {}) => {
    const n = Math.max(1, Math.round((z1 - z0) / step));
    const c = (k, i) => { const u = k / n, w = mix(w0, w1, u) / 2, e = (d * mix(1, w1 / w0, u)) / 2; return F.P(mix(x0, x1, u) + (i === 0 || i === 3 ? -w : w), mix(y0, y1, u) + (i < 2 ? -e : e), mix(z0, z1, u)); };
    use(m);
    for (let i = 0; i < 4; i++) B.beam(c(0, i), c(n, i), r * 1.9, r * 1.9, { caps: true });
    use(webM);
    for (let k = 0; k < n; k++) for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      W.strut(c(k + 1, i), c(k + 1, j), r * 0.45);
      if (i === 2) W.strut(c(k, i), c(k + 1, j), r * 0.4); else W.brace(c(k, i), c(k, j), c(k + 1, j), c(k + 1, i), r * 0.4);
    }
  };
  // A sculpted blade in the elevation of F through [[x, z, y], ...],
  // mirrored by s. Its section has a ridge down the front, and its
  // "inner" edge is the left of travel for s > 0.
  W.blade = (F, s, pts, { w = 2, deep = 3, y = 0, n = 5, m = IVORY, face = m, face2 = face, inner = m, outer = m, rear = m, ridge = 0.35, caps = true, raw = false, dy = 0 } = {}) => {
    const P3 = pts.map((p) => [p[0], p[2] ?? y, p[1]]), path = raw ? P3 : spline(P3, n), N = path.length;
    const secs = path.map((p, i) => {
      const a = path[Math.max(0, i - 1)], b = path[Math.min(N - 1, i + 1)], u = i / (N - 1);
      const tx = b[0] - a[0], tz = b[2] - a[2], l = Math.hypot(tx, tz) || 1, nx = -tz / l, nz = tx / l;
      const hw = val(w, u) / 2, hd = val(deep, u) / 2, e = Math.min(hw, hd) * 0.35, r = ridge * Math.min(1.6, hw);
      const q = [[-hw + e, -hd], [0, -hd - r], [hw - e, -hd], [hw, -hd + e], [hw, hd - e], [hw - e, hd], [-hw + e, hd], [-hw, hd - e], [-hw, -hd + e]];
      const yy = p[1] + val(dy, u), c = F.P(s * (p[0]), yy, p[2]);
      return { c, pts: q.map(([k, d]) => F.P(s * (p[0] + nx * k), yy + d, p[2] + nz * k)) };
    });
    const mats = [face2, face, face, inner, inner, rear, outer, outer, face2];
    for (let k = 0; k < 9; k++) {
      const k2 = (k + 1) % 9;
      use(mats[k]);
      B.sheet([secs.map((q) => q.pts[k]), secs.map((q) => q.pts[k2])], (j, i) => sub(lerp(secs[i].pts[k], secs[i].pts[k2], 0.5), secs[i].c));
    }
    if (caps) {
      use(m);
      B.poly(secs[0].pts, sub(secs[0].c, secs[1].c)); B.poly(secs[N - 1].pts, sub(secs[N - 1].c, secs[N - 2].c));
    }
    return secs.map((q) => q.c);
  };
  return W;
}

export function* build(S, v) {
  const { B, T, P, use } = S;
  const W = works(S), { fins, slats } = W;
  const { cD, z } = lowerBowl(S, { rows: 24, rise: 0.46, walk: 3.0, tunnel: { style: "arch", body: [grey(0.36, 0.05), K.concrete] }, wall: { cap: [grey(0.4, 0.04), K.concrete], railStyle: 1 } });
  yield;

  // ---- The ring: suites, a live fascia and a club tier all the way round.
  const zA = S.suites(0, PERIMETER, cD, z, { floors: 1, fh: 4.0, lip: 1.6, slab: BONE, people: true });
  const C = tier({ d0: cD - 1.0, z0: zA + 3.2, rows: 6, rise: 0.6 });
  const fd = cD - 1.6;
  liveFascia(S, 0, PERIMETER, fd, zA, C.z0 - 0.2, { face: "strip", lip: 0.3, m: CHAR, pick: (i) => [0, 1, 3, 4, 5, 7, 8, 9][i % 8] });
  use(P.trim); T.strip(0, PERIMETER, fd, C.z0 - 0.2, fd, C.z0 + 0.3);
  use(P.steel); T.strip(0, PERIMETER, fd, C.z0 + 0.3, C.d0, C.z0 + 0.3);
  use(P.riser); T.strip(0, PERIMETER, C.d0, C.z0 + 0.3, C.d0, C.z0);
  S.arcRail(0, PERIMETER, fd + 0.25, C.z0 + 0.3, 0.85, 2);
  yield;
  S.seating(C, 0, PERIMETER, { upper: true, w: 14, portals: 0, club: (s) => !s.curved && (s.leg === 0 || s.leg === 4) && s.k > 0 && s.k < s.n - 1 });
  const sd = C.dEnd + 2.2, zc = walk(S, C, 0, PERIMETER, sd);

  yield;
  // ---- Upper decks ----
  const reach = 54, rims = {};
  let top;
  for (const c of [EAST, WEST]) {
    const [a, b] = sideSpan(c, reach), hl = (b - a) / 2;
    const zC = zc + 8.4, m2 = sd + 3;
    suiteRun(S, W, c, a, b, sd, zc);
    use(P.floor);
    if (c === WEST) { T.deck(a, c - 24, sd, m2, zC); T.deck(c - 24, c + 24, sd + 0.8, m2, zC); T.deck(c + 24, b, sd, m2, zC); } else T.deck(a, b, sd, m2, zC);
    const U = deckOver(zC, m2, { d0: sd - 3, rows: 28, rise: 0.66, clear: 1.8 });
    U.cheek = [grey(0.16), K.concrete]; U.cheekUp = 0.9;
    const rowsAt = (t) => mix(28, 16, smooth(0.4, 1.0, Math.abs(t - c) / hl));
    // Features cut into the deck: a press box on the west, a club
    // terrace on the east, and stair towers on both.
    const feats = c === WEST ? [{ t: c, hw: 20, r0: 11, kind: "press" }] : [{ t: c, hw: 14, r0: 4, r1: 16, kind: "club" }];
    for (const s of [-1, 1]) feats.push({ t: c + s * (c === WEST ? 27 : 31), hw: 3.2, r0: 6, kind: "core" });
    for (const f of feats) U.holes.push({ t0: f.t - f.hw, t1: f.t + f.hw, r0: f.r0, r1: f.r1 ?? 40 });
    const D = S.upperDeck(U, a, b, { meet: m2, base: zC, lipM: P.trim, cheek: BONE, soffit: P.soffit, flankM: fins, backH: 0, w: 11, portals: 3, portalRow: 8, front: "slim", fascia: CHAR, ribbonO: { game: true, gain: 0.85, pick: (i) => [2, 6, 0, 7, 4, 3][i % 6] }, rowsAt, tint: (s) => (s.k % 2 ? P.seat2 : null) });
    const R = rims[c] = flowRim(S, U, D.secs, { h: 4.2, m: slats, cap: BONE, stripe: P.trim, soft: 10, th: 1.2 });
    top = R.zAt(c);
    for (const f of feats) feature(S, W, U, R, f);
    yield;

    // Raking walls finish each end of the deck.
    for (const [t, dir] of [[a, -1], [b, 1]]) {
      const d1 = R.dAt(t) + 1.6;
      const E = prow(S, t, dir, { d0: C.dEnd + 0.3, z0: U.z0 + 2.6, d1, z1: R.zAt(t) + 0.6, foot: zc, w: 2.6, m: BONE, side: fins, edge: P.trim, nose: 3, fins: 5 });
      S.flag(E.at(d1 - 1), { pole: 9, len: 4, tall: 2.6 });
    }
    canopy(S, W, c, R, feats);
    yield;
    for (const s of D.secs) { const t = (s.a + s.b) / 2; if (Math.abs(t - c) > R.lh + 1) S.flag(at(t, R.dAt(t) + 0.4, R.zAt(t)), { pole: 8, len: 3.6, tall: 2.4 }); }
  }

  // Main banks ride on the girder in a sculpted yoke.
  for (let i = 0; i < 4; i++) {
    const b = bankAt(i, 40), R = rims[b.p[0] > 26 ? EAST : WEST];
    const d = R.gD(b.t) - 1.5, zz = Math.min(70, R.gZ(b.t) + 6), p = at(b.t, d, zz);
    const F = S.mainBank(i, p, { w: 15, h: 5.5, yaw: normalAt(b.t) });
    use(BONE);
    for (const s of [-1, 1]) B.tube(spline([F.P(s * 3, 2.5, R.gZ(b.t) - 0.5), F.P(s * 4.5, 2.0, zz - 4), F.P(s * 6, 1.4, zz + 1)], 5), (u) => 0.7 - 0.35 * u, 8);
    use(P.trim); F.box(-8.2, 8.2, -0.3, 1.2, zz - 3.7, zz - 3.1, { rear: true });
    for (const s of [-1, 1]) W.blade(F, s, [[2, zz - 4.2], [8.6, zz - 3.6], [9.6, zz + 0.5], [11.5, zz + 4.5]], { y: 1.6, w: (u) => mix(1.3, 0.25, u), deep: (u) => mix(2.2, 0.8, u), face: W.team, n: 4 });
  }
  yield;

  for (const [end, c] of [[1, NORTH], [-1, SOUTH]]) {
    const [a0, b0] = endSpan(c, 90 - reach), e = 4.2 / grow(a0 + 1, 42);
    use(P.floor); T.deck(a0, b0, sd, 50, zc, 10);
    yield* (end > 0 ? north : south)(S, W, zc, a0 + e, b0 - e);
    yield;
  }
  backdrop(S, v);
  return { top: Math.round(top), depth: 68 };
}

// ---- Sideline suites, broken into runs by piers and pavilions ----------------
function suiteRun(S, W, c, a, b, sd, zc) {
  const { T, P, use } = S, zC = zc + 8.4;
  const base = { floors: 2, fh: 4.2, lip: 1.5, slab: BONE, accent: P.trim, people: true };
  // [from, to, kind] along the straight; corners stay plain suites.
  const cuts = c === WEST
    ? [[-50, -30, "s"], [-30, -24, "core"], [-24, 24, "owner"], [24, 30, "core"], [30, 50, "s"]]
    : [[-50, -34, "s"], [-34, -28, "core"], [-28, -10, "s"], [-10, 10, "lounge"], [10, 28, "s"], [28, 34, "core"], [34, 50, "s"]];
  S.suites(a, c - 50, sd, zc, { ...base, slab: IRON2, accent: W.team2, bay: 7 });
  S.suites(c + 50, b, sd, zc, { ...base, slab: IRON2, accent: W.team2, bay: 7 });
  for (const [p, q, kind] of cuts) {
    const t0 = c + p, t1 = c + q, F = T.frameAt((t0 + t1) / 2, sd), hw = (q - p) / 2;
    if (kind === "s") { S.suites(t0, t1, sd, zc, base); continue; }
    if (kind === "owner") {
      // The owners' club: a tall glazed hall behind raking fins.
      S.suites(t0, t1, sd + 0.8, zc, { floors: 2, fh: 4.2, lip: 2.3, slab: W.team2, accent: W.team, people: true, bay: 6, pier: IRON, edge: 0.8 });
      for (let k = -4; k <= 4; k++) {
        const x = k * 6;
        W.blade(F, x < 0 ? -1 : 1, [[Math.abs(x), zc, -1.2], [Math.abs(x) + 0.8, zc + 4.2, -1.6], [Math.abs(x) + 1.8, zC, -1.8]], { w: 0.7, deep: 1.6, n: 2, face: IVORY, ridge: 0.1 });
      }
      continue;
    }
    if (kind === "lounge") {
      // A double-height lounge under a lit sign.
      use(IRON); F.box(-hw, hw, -1.7, 0.5, zc, zC, { front: false, bot: false, top: false });
      use(P.floor); F.top(-hw, hw, -1.7, 0, zC);
      use(W.team);
      F.opening(-hw, hw, zc, zc + 5.6, -hw + 0.8, hw - 0.8, zc + 0.4, zc + 5.2, -1.7, 0.6, S.pane(F, 2));
      use(CHAR);
      F.opening(-hw, hw, zc + 5.6, zC, -4.4, 4.4, zc + 5.9, zc + 8.1, -1.7, 0.2, S.sign(F, "sign", SIGN.lounge, M.lit, 1.1));
      use(W.team2); for (const x of [-6, -3, 0, 3, 6]) F.box(x - 0.15, x + 0.15, -2.1, -1.6, zc + 0.4, zc + 5.2);
      continue;
    }
    // A stair core faced in fins, with a sign.
    use(IRON2); F.box(-hw, hw, -1.9, 0.5, zc, zC, { front: false, bot: false, top: false });
    use(P.floor); F.top(-hw, hw, -1.9, 0, zC);
    use(W.fins);
    F.opening(-hw, hw, zc, zC, -2.4, 2.4, zc + 5.4, zc + 6.6, -1.9, 0.2, S.sign(F, "sign", p < 0 ? SIGN.suites : SIGN.club, M.lit, 1.1));
    use(IVORY); for (const s of [-1, 1]) F.box(s * hw - 0.35, s * hw + 0.35, -2.4, -1.7, zc, zC + 0.2, { bot: false });
    use(P.accent); F.box(-0.2, 0.2, -2.3, -1.9, zc + 0.6, zc + 4.8);
  }
}

// ---- Features set into the upper deck ----------------------------------------
function feature(S, W, U, R, { t, hw, r0, r1, kind }) {
  const { P, use } = S;
  const F = S.T.frameAt(t, U.d(r0)), z0 = U.z(r0 - 1), back = R.dAt(t) - U.d(r0), rim = R.zAt(t);
  if (kind === "press") {
    // Two glazed floors stepping out over the seats, a shorter booth above.
    const y = 1.0, fh = 3.5, z1 = z0 + 2.6;
    use(W.slats); F.box(-hw, hw, y, back, z0 - 1, z1, { bot: false, top: false });
    use(P.floor); F.top(-hw, hw, y, back, z1);
    let z = z1;
    for (let f = 0; f < 3; f++) {
      const w = f === 2 ? hw - 8 : hw, yy = y - f * 0.8, n = f === 2 ? 4 : 7, bw = (2 * w) / n;
      use(IRON); F.box(-w, w, yy, back, z, z + fh, { front: false, top: false, bot: f > 0 });
      for (let k = 0; k < n; k++) {
        const x = -w + k * bw;
        use(f === 2 ? W.team : IRON2);
        F.opening(x, x + bw, z, z + fh, x + 0.25, x + bw - 0.25, z + 0.7, z + fh - 0.3, yy, 0.4, S.pane(F, 0));
      }
      use(f === 1 ? W.team2 : IVORY); F.box(-w - 0.3, w + 0.3, yy - 0.7, yy, z - 0.1, z + 0.6);
      z += fh;
      if (f === 1) { use(P.floor); F.top(-hw, hw, yy, back, z); S.rail(F.P(-hw, yy + 0.2, z), F.P(hw, yy + 0.2, z), 1.1, 2); S.standIn(F, -hw + 1, -hw + 8, yy + 0.8, yy + 3, z, { upper: true }); S.standIn(F, hw - 8, hw - 1, yy + 0.8, yy + 3, z, { upper: true }); }
    }
    // A swept cap over the booth.
    const w = hw - 6;
    use(IRON); F.top(-hw + 8, hw - 8, y + 2, back, z);
    W.blade(F, 1, range(8, (u) => { const x = mix(-w, w, u); return [x, z + 0.5 + 0.9 * (1 - (x / w) ** 2)]; }), { raw: true, y: 1.5, w: (u) => 0.6 + 0.7 * Math.sin(u * PI), deep: 6, face: W.team, outer: IVORY, inner: IVORY, ridge: 0.2 });
    use(P.accent); F.box(-hw + 8, hw - 8, y - 2.0, y - 1.6, z - 0.3, z - 0.05);
    S.adBoard(F, 0, y - 0.8, z0 + 0.35, 1.9, "sign", SIGN.press, { mode: M.lit, gain: 1.2 });
    // Flanking pylons.
    for (const s of [-1, 1]) {
      use(W.fins); F.box(s * (hw - 0.4), s * (hw + 1.6), y - 1.2, back, z0 - 1, z1 + 2 * fh + 1.5, { bot: false });
      use(IVORY); F.box(s * (hw + 0.3), s * (hw + 1.1), y - 1.9, y - 1.2, z0, z1 + 2 * fh + 2.5, { bot: false });
    }
    return;
  }
  if (kind === "club") {
    // A terraced club deck with a bar behind it.
    const y1 = U.d(r1) - U.d(r0), zr = U.z(r1), zt = z0 + 0.4;
    use(W.team); F.box(-hw, hw, 0, y1, z0 - 1, zt, { bot: false, top: false });
    use(P.floor); F.top(-hw, hw, 0, y1, zt);
    S.rail(F.P(-hw, 0.15, zt), F.P(hw, 0.15, zt), 1.1, 2);
    S.standIn(F, -hw + 0.8, hw - 0.8, 0.8, 5, zt, { gap: 1.0, rows: 4, upper: true });
    const yb = 6.5, top = Math.max(zr + 1.5, zt + 6.5);
    use(IRON); F.box(-hw, hw, yb, y1 + 0.2, zt, top, { front: false, bot: false });
    for (let k = 0; k < 4; k++) {
      const x = -hw + (k * hw) / 2;
      use(W.team); F.opening(x, x + hw / 2, zt, top, x + 0.4, x + hw / 2 - 0.4, zt + 0.3, top - 1.2, yb, 0.5, S.pane(F, 2));
    }
    S.adBoard(F, 0, yb - 0.8, top + 0.5, 2.2, "sign", SIGN.club, { mode: M.lit, gain: 1.2 });
    // An open pergola over the terrace.
    use(W.team2); F.box(-hw - 0.5, hw + 0.5, 1.2, 2.0, top - 0.9, top, { rear: true });
    use(P.accent); F.box(-hw, hw, 0.9, 1.2, top - 0.6, top - 0.3);
    use(IVORY); for (let x = -hw; x <= hw; x += 2) F.beam([x, 2.0, top - 0.3], [x, yb, top - 0.3], 0.3, 0.5);
    use(IRON); for (const x of [-hw + 0.5, -hw / 3, hw / 3, hw - 0.5]) F.bar([x, 1.6, zt], [x, 1.6, top - 0.9], 0.25, 6);
    use(W.fins); for (const s of [-1, 1]) F.slab([[s * hw, z0 - 1], [s * (hw + 0.8), z0 - 1], [s * (hw + 0.8), zt + 1.2], [s * hw, zt + 1.2]], 0, yb);
    return;
  }
  // A stair tower climbing the deck, glazed up its front.
  const top = rim + 1.5, y = 0.6;
  use(W.clad); F.box(-hw, hw, y, back + 0.5, z0 - 1, top, { front: false, bot: false, rear: true });
  const n = Math.floor((top - z0 - 1) / 4), fh = (top - z0 - 1) / n;
  use(IRON2); F.front(-hw, hw, y, z0 - 1, z0 + 1);
  for (let k = 0; k < n; k++) {
    use(k % 2 ? IRON2 : IRON);
    F.opening(-hw, hw, z0 + 1 + k * fh, z0 + 1 + (k + 1) * fh, -hw + 0.9, hw - 0.9, z0 + 1.5 + k * fh, z0 + 0.6 + (k + 1) * fh, y, 0.4, S.pane(F, 1));
  }
  for (const s of [-1, 1]) W.blade(F, s, [[hw, z0 - 1], [hw, mix(z0, top, 0.6)], [hw + 0.8, top + 3]], { y: y + 0.2, w: (u) => mix(1.0, 0.4, u), deep: 2.2, n: 3, face: IVORY, inner: W.team });
  use(W.team2); F.box(-hw, hw, y - 0.5, back + 0.5, top, top + 0.6);
}

// ---- Canopy: curved ribs and open trusses carrying a girder of floodlights ----
function canopy(S, W, c, R, feats) {
  const { B, T, P, use } = S;
  const [, l1o] = sideSpan(c, 52), lh0 = l1o - c;
  const env = (t) => { const q = clamp(Math.abs(t - c) / lh0); return Math.pow(1 - q * q * q, 0.7); };
  const gD = (t) => R.dAt(t) - 3 - 18 * env(t), gZ = (t) => R.zAt(t) + 3 + 11 * env(t);
  // The skin stops short, where the canopy still has depth.
  const [l0, l1] = sideSpan(c, 45), lh = l1 - c;
  Object.assign(R, { gD, gZ, lh });
  const bell = (u) => 0.45 + 0.55 * Math.sin(u * PI);
  girderAlong(S, l0, l1, (t) => [gD(t), gZ(t)], { w: (u) => 1.2 + 1.6 * bell(u), h: (u) => 1.0 + 2.4 * bell(u), m: BONE, mats: { under: CHAR, face: P.trim, edge: IVORY }, bevel: 0.5, n: 56 });
  // A line of light under the girder's face.
  sweepAlong(S, l0 + 4, l1 - 4, (t) => { const k = bell((t - l0) / (2 * lh)); return [gD(t) - (0.6 + 0.8 * k) - 0.25, gZ(t) - (0.5 + 1.2 * k) + 0.5]; }, [[0, 0, P.accent], [0, 0.35]], 40);
  // The lower chord of the edge truss, the full length of the canopy.
  const sag = (t) => 2.0 + 4.4 * Math.pow(Math.sin(clamp((t - l0) / (2 * lh)) * PI), 0.6);
  const low = (t) => [gD(t) + 1.6, gZ(t) - 1.2 - sag(t)];
  girderAlong(S, l0, l1, low, { w: 1.1, h: 1.1, m: W.team2, n: 44, bevel: 0.15 });
  const bs = bays(l0, l1, 50, 12.5), ts = [...bs.map((s) => s.a), l1];
  use(STEEL);
  for (const s of bs) {
    const q = [0, 1, 2, 3].map((k) => mix(s.a, s.b, k / 3));
    W.web(q.map((t) => at(t, gD(t) + 0.6, gZ(t) - 0.8)), q.map((t) => { const [d, z] = low(t); return at(t, d, z); }), 0.3, 0.22, { chords: false, last: s.b === l1 });
  }
  const backOf = (t) => [R.dAt(t) + 2.5, R.zAt(t) + 2 + 5 * env(t)];
  const sk = (t, u) => { const [d1, z1] = backOf(t); return [mix(gD(t) + 0.8, d1, u), mix(gZ(t) + 0.6, z1, u) + 2.2 * env(t) * Math.sin(u * PI)]; };
  const skin = (t, u, dz = 0) => { const [d, z] = sk(t, u); return at(t, d, z + dz); };
  const clear = (t, m = 6) => !feats.some((f) => f.kind !== "club" && Math.abs(t - f.t) < f.hw + m);
  bs.forEach((s, i) => {
    const G = range(6, (u) => [0, 0.25, 0.5, 0.75, 1].map((f) => skin(mix(s.a, s.b, f), u, 1.0 * Math.sin(f * PI) * Math.sin(u * PI))));
    // Translucent cloth in front, ribbed decking toward the back.
    use(MEMBRANE(i % 2 ? 0.45 : 0.7, [0.66, 0.65, 0.62])); B.sheet(G.slice(0, 6), DOWN);
    use(DECK); B.sheet(G.slice(5), DOWN);
    use(BONE); B.sheet(G.map((r) => r.map((p) => [p[0], p[1], p[2] + 0.4])), UP);
    // Purlins and a cross brace.
    use(GALV);
    for (const j of [2, 3, 5]) B.tube(G[j].map((p) => add(p, DOWN, 0.4)), j === 5 ? 0.3 : 0.16, 4);
    const tm = (s.a + s.b) / 2;
    const F = T.frameAt(tm, gD(tm) - 2.4);
    if (env(tm) > 0.55) S.lampBank(F, 0, 0, gZ(tm) - 0.9, Math.min(8, s.w * 0.6), 2.0, { power: i % 2 ? 0.5 : 0.3 });
    if (env(tm) > 0.8 && clear(tm)) {
      const [d, z] = sk(tm, 0.4), H = T.frameAt(tm, d);
      if (i % 2 === 0) S.banner(H, 0, 0, z - 2.5, 7.5, i >> 1, 3);
      else if (i % 4 === 1) S.speakers(H, 0, 0, z - 3.5, 4);
    }
    // Bracing in the open band between rim and roof.
    if (backOf(tm)[1] - R.zAt(tm) > 4 && i % 2 && clear(tm, 3)) {
      const A = at(s.a, backOf(s.a)[0] - 0.5, R.zAt(s.a)), Bq = at(s.b, backOf(s.b)[0] - 0.5, R.zAt(s.b));
      const Cq = at(s.b, backOf(s.b)[0] - 0.5, backOf(s.b)[1] - 0.5), Dq = at(s.a, backOf(s.a)[0] - 0.5, backOf(s.a)[1] - 0.5);
      use(GALV); W.brace(A, Bq, Cq, Dq, 0.14);
    }
  });
  // Back beam along the roof.
  girderAlong(S, l0, l1, (t) => { const [d, z] = backOf(t); return [d, z - 0.2]; }, { w: 1.2, h: 1.4, m: IRON2, n: 36 });
  ts.forEach((t, i) => {
    const end = i === 0 || i === ts.length - 1;
    const tt = clamp(t, l0 + 0.3, l1 - 0.3), d0 = R.dAt(tt), z0 = R.zAt(tt), e = env(tt), [d1, z1] = backOf(tt);
    const pts = [[d0 + 3.5, z0 - 14], [d0 + 4.5, z0 - 2], [d1 + 0.5, z1 + 1.5 + 2 * e], [mix(gD(tt), d1, 0.55), mix(gZ(tt), z1, 0.55) + 2.5 + 3.5 * e], [gD(tt) - 0.5, gZ(tt) + 1.5], [gD(tt) - 2.2, gZ(tt) - 0.5]];
    const k = end ? 1.9 : 1;
    rib(S, tt, pts, { w: 1.1 * k, h: (u) => mix(2.6, 0.7, u) * k, m: BONE, n: 4, mats: { low: i % 2 || end ? P.trim : BONE, high: i % 2 || end ? P.trim : BONE } });
    // A fish-bellied truss under the skin.
    const span = d1 - gD(tt), n = 6, dep = Math.min(3.6, span * 0.18) * (end ? 1.4 : 1);
    const hi = range(n, (u) => skin(tt, mix(0.06, 0.97, u), -0.7));
    const lo = range(n, (u) => skin(tt, mix(0.06, 0.97, u), -0.9 - dep * Math.pow(Math.sin(mix(0.08, 1, u) * PI * 0.82), 1.2)));
    use(end ? W.team : i % 2 ? W.team : IVORY);
    W.web(hi, lo, end ? 0.5 : 0.36, end ? 0.24 : 0.17, { webM: end ? IVORY : GALV });
    // Column and knee brace from the rim.
    use(IRON2);
    const foot = at(tt, d0 + 0.6, z0 - 0.5);
    B.beam(foot, lo[n], 0.9, 1.1);
    B.bar(at(tt, d0 + 0.4, z0 + 0.5), lo[n - 2], 0.32, 5);
  });
  // Each end of the canopy finishes in a raked horn and a raking leg.
  for (const [t, dir] of [[l0, -1], [l1, 1]]) {
    const F = T.frameAt(t, gD(t)), s = -dir, g = gZ(t), z0 = R.zAt(t);
    // In this frame +x runs against t, so `s` points past the end.
    W.blade(F, s, [[-12, g + 0.8, 0.8], [-4, g + 1.0, 0.6], [2, g + 2.4, 0.4], [6, g + 6.5, 0.2]], { w: (u) => 0.5 + 2.6 * Math.sin(mix(0.1, 1, u) * PI), deep: (u) => mix(3.4, 1.2, u), face: IVORY, face2: W.team, inner: W.team, n: 5 });
    // Raking leg down to the rim beyond the end.
    const te = t + (dir * 9) / grow(t, R.dAt(t));
    use(IVORY); B.bar(at(te, R.dAt(te) + 0.8, R.zAt(te) - 1), at(t, gD(t) + 1.5, g - 2.5), 0.9, 8, 0.6);
    use(W.team); B.bar(at(te, R.dAt(te) + 0.8, R.zAt(te) - 1), skin(t, 0.5, -3), 0.6, 6, 0.45);
    use(IRON2); B.bar(at(t, R.dAt(t) + 0.6, z0), at(t, gD(t) + 1.5, g - 2.5), 0.6, 6);
    // Closes the skin's edge.
    use(CHAR);
    B.sheet([range(6, (u) => skin(t, u, 0)), range(6, (u) => skin(t, u, 0.4))], along(t).map((v) => v * dir));
  }
}

// ---- Stands round the boards ---------------------------------------------------
// Seats on a podium: glass below, a ribbon above.
function podium(S, W, t0, t1, z, { d0 = 38, lift = 6, rows = 16, rise = 0.66, run = 0.88, rimH = 3.5, ...o } = {}) {
  const { T, P, use } = S;
  const G = tier({ d0, z0: z + lift, rows, rise, run });
  G.cheek = [grey(0.16), K.concrete]; G.cheekUp = 0.9;
  const secs = S.seating(G, t0, t1, { upper: true, w: 11, portals: 0, tint: (s) => (s.k % 2 ? P.seat2 : null), ...o });
  const top = G.z0 - G.rise, r0 = top - 2.2;
  use(W.team); T.strip(t0, t1, d0 + 0.7, r0 - 0.6, d0, r0);
  S.band(t0, t1, d0, r0, top, 0.2, 0.12, (a, b, d, p, q) => S.ribbon(a, b, d, p, q, { game: false, pick: (i) => [1, 4, 6, 9][i % 4] }));
  colonnade(S, t0, t1, d0 + 0.7, z, r0 - 0.6, { bay: 9, m: IRON2, pier: 1.0, head: 0.4, deep: 0.8 });
  S.arcRail(t0, t1, d0 + 0.2, top, 1.2, 1);
  for (const [t, dir] of [[t0, -1], [t1, 1]]) S.cheekWall(G, t, dir, { r1: (dir < 0 ? secs[0] : secs[secs.length - 1]).rows, foot: z, m: W.fins });
  const R = rimH ? flowRim(S, G, secs, { h: rimH, m: W.slats, cap: BONE, stripe: P.trim, soft: 6 }) : null;
  return { G, secs, R };
}

// A chamfered frame round the main housing, built up in two layers.
function frame8(S, W, R, { out = 1.0, cut = 1.6 } = {}) {
  const { F, x1: X, z0, z1, y, back } = R, { use, B } = S;
  const oct = (o, c) => [[-X - o + c, z0 - o], [X + o - c, z0 - o], [X + o, z0 - o + c], [X + o, z1 + o - c], [X + o - c, z1 + o], [-X - o + c, z1 + o], [-X - o, z1 + o - c], [-X - o, z0 - o + c]];
  const ring = (A, Bq, ya, yb, yb2, m, m2) => {
    for (let i = 0; i < 8; i++) {
      const j = (i + 1) % 8, p = (q, yy) => F.P(q[0], yy, q[1]);
      const mx = (A[i][0] + A[j][0]) / 2, mz = (A[i][1] + A[j][1]) / 2 - 38;
      use(m); B.face(p(Bq[i], ya), p(Bq[j], ya), p(A[j], yb), p(A[i], yb), F.H(0, -1));
      use(m2); B.face(p(A[i], yb), p(A[j], yb), p(A[j], yb2), p(A[i], yb2), F.H(mx, 0, mz));
    }
  };
  const sq = [[-X, z0], [X, z0], [X, z0], [X, z1], [X, z1], [-X, z1], [-X, z1], [-X, z0]];
  const o1 = oct(out, cut * 0.5), o2 = oct(out + 0.9, cut);
  ring(o1, sq, y + 0.5, y + 1.0, back + 0.5, W.team, CHAR);
  ring(o2, o1, y + 1.5, y + 2.1, back + 1.5, IVORY, IRON2);
  use(CLAD); B.poly(o2.map((q) => F.P(q[0], back + 1.5, q[1])), F.H(0, 1));
  use(S.P.accent);
  F.box(-X + 0.6, X - 0.6, y - 0.45, y, z1 - 0.5, z1 - 0.15);
  F.box(-X + 0.6, X - 0.6, y - 0.45, y, z0 + 0.15, z0 + 0.5);
  return { x: X + out + 0.9, z0: z0 - out - 0.9, z1: z1 + out + 0.9 };
}

// ---- North: the board cradled between horns under a crown ----------------------
function* north(S, W, zc, a, b) {
  const { T, P, use } = S, c = NORTH;
  const R = S.mainScreen(1, { lip: 0.8, body: CHAR, thick: 5 });
  const F = R.F, E = frame8(S, W, R);

  // One stand sweeps behind the board and climbs to meet the side decks.
  const { R: R2 } = podium(S, W, a, b, zc, { d0: 45, lift: 7, rows: 25, rise: 0.8, run: 0.84, rimH: 3.2, w: 9, rowsAt: (t) => mix(13, 25, smooth(6, 24, Math.abs(t - c))) });
  // Raking ribs stand behind its rim, banners and flags between them.
  const bs = bays(a, b, 62, 8);
  bs.forEach((q, i) => {
    const t = (q.a + q.b) / 2;
    if (Math.abs(t - c) < 15) return;
    const d = R2.dAt(t), z = R2.zAt(t), e = q.a + 0.05, de = R2.dAt(e), ze = R2.zAt(e);
    rib(S, e, [[de + 1.5, ze - 6], [de + 2.2, ze + 3], [de + 0.5, ze + 9], [de - 2.5, ze + 11.5]], { w: 0.9, h: (u) => mix(2.0, 0.5, u), m: IVORY, mats: { low: W.team, high: W.team }, n: 3 });
    if (i % 2) {
      const H = T.frameAt(t, d + 0.6);
      use(IRON2); H.bar([0, 1.2, z - 0.5], [0, 1.2, z + 10.5], 0.2, 5); H.bar([0, 1.2, z + 10], [0, 0, z + 9.6], 0.12, 4);
      S.banner(H, 0, 0, z + 9.4, 7.4, i, 0.3);
    } else S.flag(at(t, d + 0.5, z), { pole: 11, len: 4.4, tall: 2.9 });
  });
  yield;

  // Keel under the board, faced with a lit lattice.
  use(IRON2); F.box(-R.x1, R.x1, 2.5, 8.5, zc - 1, R.z0, { bot: false, top: false, rear: true, front: false });
  use(W.mesh); F.front(-R.x1, R.x1, 2.5, zc - 1, R.z0);

  const cr = S.housing(F, 0, R.y - 0.3, 4.5, R.z1 + 1.3, 2.5, [[40, S.sign(F, "crest", 0, M.video, 0.95)]], { lip: 0.35, deep: 0.15, body: CHAR });
  use(CHAR); F.box(-R.x1, R.x1, 4.8, 6, R.z1 + 1, cr.z1, { bot: false, rear: true });

  // Wings, raised so the cradle sweeps under them.
  for (const s of [-1, 1]) {
    const Wg = boardWing(S, { ...R, x1: E.x - 0.5 }, s, { turn: 0.16, h: 13, i: 0, body: W.team, lip: 0.55, thick: 3.5, dz: 2.2, back: 2.0 });
    const G = Wg.G, o = Math.abs(Wg.out);
    use(P.accent); G.box(s * 0.4, s * (o - 0.4), -0.4, 0, Wg.z0 + 0.1, Wg.z0 + 0.42);
    use(IVORY); G.box(s * -0.3, s * (o + 0.4), -0.5, 3.8, Wg.z1, Wg.z1 + 0.7, { rear: true });
    // Open steel and a speaker stack under each wing.
    use(IVORY);
    W.web(range(6, (u) => G.P(s * 1.2, 2.2, mix(zc - 1, Wg.z0, u))), range(6, (u) => G.P(s * (o - 1.5), 2.2, mix(zc - 1, Wg.z0, u))), 0.3, 0.16, { webM: GALV });
    use(W.slats); G.box(s * 1.5, s * (o - 1.8), 3.0, 3.4, zc - 1, Wg.z0, { bot: false, top: false, rear: true });
  }

  // The horns. Each sweeps out from under the board, round the wing and
  // up into a flared point, with a second horn laced behind it.
  const horn = [[5, 25.4, 1.2], [18, 26.0, 0.6], [28.5, 28.0, -0.6], [34.6, 32.8, -1.2], [36.6, 40, -1.2], [37.2, 48, -0.8], [39.2, 56, -0.2], [43.5, 63, 0.6], [50, 68, 1.4]];
  const hw = (u) => 0.4 + 4.4 * Math.pow(Math.sin(mix(0.22, 1, u) * PI), 0.85) * mix(0.55, 1, smooth(0.05, 0.4, u));
  const hd = (u) => mix(5, 1.2, u);
  for (const s of [-1, 1]) {
    const main = W.blade(F, s, horn, { w: hw, deep: hd, face: IVORY, face2: W.team, inner: W.team, outer: IVORY, rear: IRON2, n: 5, ridge: 0.5 });
    // Light along the ridge.
    W.blade(F, s, horn, { w: (u) => (u < 0.2 || u > 0.85 ? 0.05 : 0.8), deep: 0.3, dy: (u) => -hd(u) / 2 - 0.5 * Math.min(1.6, hw(u) / 2) - 0.05, m: P.accent, n: 5, ridge: 0, caps: false });
    const horn2 = [[22, 25, 5], [32, 27.5, 4.2], [39.5, 33.5, 3.8], [42.4, 42, 3.8], [44, 50, 4.2], [48, 57, 4.6], [54, 61.5, 5]];
    const outer = W.blade(F, s, horn2, { w: (u) => 0.4 + 3.0 * Math.pow(Math.sin(mix(0.3, 1, u) * PI), 0.8), deep: (u) => mix(4, 1, u), m: W.team, face: W.team, face2: W.team, inner: W.team2, outer: IRON2, n: 5, ridge: 0.4 });
    use(IVORY);
    for (let k = 4; k < 25; k += 3) { W.strut(outer[k], main[k + 8], 0.2); W.strut(outer[k], main[k + 11], 0.2); }
  }
  yield;

  // The crown: a deep truss that sweeps down
  // over the wings into the horns, before a fan of broad blades.
  const z0 = cr.z1 + 1.0, half = 38;
  const lo = (x) => z0 + 0.8 * (1 - u2(x / 22)) - 6.5 * smooth(20, half, Math.abs(x));
  const hi = (x) => z0 + 5.0 - 1.0 * u2(x / half) - 5 * smooth(20, half, Math.abs(x));
  const xs = range(28, (u) => mix(-half, half, u));
  const line = (f, k = 1) => xs.map((x) => [x * k, f(x * k)]);
  W.blade(F, 1, line(lo), { raw: true, y: 2.6, w: 1.5, deep: 4.4, face: W.team, face2: W.team, inner: IVORY, outer: CHAR, ridge: 0.25 });
  W.blade(F, 1, line(hi), { raw: true, y: 3.2, w: (u) => 1.2 + 0.8 * Math.sin(u * PI) ** 2, deep: 5.4, face: IVORY, face2: W.team, inner: IVORY, outer: CHAR, ridge: 0.3 });
  W.blade(F, 1, line(lo, 0.9), { raw: true, y: -0.05, w: 0.45, deep: 0.4, m: P.accent, ridge: 0, caps: false });
  for (const y of [2, 4.6]) { use(y < 3 ? IVORY : GALV); W.web(xs.map((x) => F.P(x, y, hi(x))), xs.map((x) => F.P(x, y, lo(x))), 0.3, y < 3 ? 0.26 : 0.18, { chords: false }); }
  use(IRON2); for (const x of [-16, -6, 6, 16]) F.bar([x, 3, cr.z1 - 0.2], [x, 3, lo(x)], 0.4, 6);
  // Struts from the wings up to the truss.
  use(IVORY); for (const s of [-1, 1]) for (const x of [25, 30]) F.bar([s * x, 2.6, 47.5], [s * (x + 1.5), 2.6, lo(x + 1.5)], 0.35, 6);
  // The fan: blades radiate from behind the truss, laced together.
  const N = 5, tips = [];
  for (let k = -N; k <= N; k++) {
    const q = Math.abs(k) / N, s = k < 0 ? -1 : 1, x = Math.abs(k) * 4.0, alt = Math.abs(k) % 2;
    const zb = hi(x) - 2.5, top = 74 - 11 * Math.pow(q, 1.2), lean = q * 13, w = k ? 3.6 : 5.2;
    tips.push(W.blade(F, s, [[x, zb, 6.6], [x + lean * 0.45, mix(zb, top, 0.55), 6.2], [x + lean, top, 6.4]], { w: (u) => w * (1 - 0.55 * u * u - 0.35 * u), deep: (u) => mix(2.6, 0.8, u), face: alt ? W.team : IVORY, face2: alt ? W.team : W.team2, inner: alt ? W.team : IVORY, outer: alt ? W.team : IVORY, n: 4, ridge: 0.6 }));
  }
  use(GALV);
  for (let k = 0; k < 2 * N; k++) { W.strut(tips[k][5], tips[k + 1][5], 0.2); W.strut(tips[k][2], tips[k + 1][5], 0.15); }
  // Floodlights set in the truss.
  for (const s of [-1, 1]) for (const [x, w] of [[9.5, 8.8], [18.5, 5.5]]) {
    const z = lo(x) + 1.25;
    S.lampBank(F, s * x, 0.6, z, w, 2.2, { power: 0.6 });
  }
}

// ---- South: an open gantry before one wall of stands ----------------------------
function* south(S, W, zc, a, b) {
  const { T, P, use } = S, c = SOUTH;
  // One deep stand across the end, crowned by a run of suites.
  const { G } = podium(S, W, a, b, zc, { d0: 43, lift: 6.5, rows: 15, rise: 0.72, run: 0.88, rimH: 0, portals: 3, portalRow: 3 });
  const d = G.dEnd + 1.6, z = walk(S, G, a, b, d), zp = z + 1.2;
  use(W.slats); T.wall(a, b, d - 1.3, z, zp); use(P.floor); T.deck(a, b, d - 1.3, d, zp);
  const zt = S.suites(a, b, d, zp, { floors: 1, fh: 4.6, lip: 1.3, slab: IRON2, accent: W.team, people: true, bay: 8 });
  use(P.floor); T.deck(a, b, d, d + 6, zt);
  use(CLAD); T.rear(a, b, d + 6, 0, zt);
  for (const [t, dir] of [[a, -1], [b, 1]]) { use(W.fins); T.sideBox(t + (dir * 0.3) / grow(t - dir * 0.1, d), dir, d - 1.3, d + 6, zc, zt); }
  // An open screen of raking fins and banners over the suites.
  const bs = bays(a, b, d, 10);
  bs.forEach((q, i) => {
    const t = (q.a + q.b) / 2, h = 6 + 5 * (1 - Math.abs(t - c) / ((b - a) / 2));
    rib(S, q.a + 0.05, [[d + 5, zt - 0.5], [d + 4.5, zt + h * 0.6], [d + 1.5, zt + h + 1]], { w: 0.9, h: (u) => mix(2.2, 0.6, u), m: i % 2 ? W.team : IVORY, n: 3 });
    if (i % 2) S.banner(T.frameAt(t, d + 3.5), 0, 0, zt + h - 0.5, 5.5, i, 0.5);
    else S.flag(at(t, d + 2, zt), { pole: h + 3, len: 4, tall: 2.6 });
  });
  girderAlong(S, a, b, (t) => [d + 3.5, zt + 6 + 5 * (1 - Math.abs(t - c) / ((b - a) / 2))], { w: 0.7, h: 0.7, m: IRON2, n: 24 });
  yield;

  const R = S.mainScreen(-1, { lip: 0.8, body: IRON, thick: 4 });
  const F = R.F, E = bezel(S, R, { m: W.team, line: P.accent, out: 0.9 });
  const cr = S.housing(F, 0, R.y + 0.3, 4, E.z1 + 0.4, 2.5, [[40, S.sign(F, "crest", 1, M.video, 0.95)]], { lip: 0.3, deep: 0.15, body: CHAR });
  // Gantry: two raked lattice masts and a cambered truss between them.
  const mx = 25.5, zg = cr.z1 + 1.2, half = 40;
  const bow = (x) => zg + 2.4 + 4.5 * Math.max(0, 1 - (x / half) ** 2);
  const xs = range(20, (u) => mix(-half, half, u));
  for (const y of [2, 6]) { use(IVORY); W.web(xs.map((x) => F.P(x, y, bow(x))), xs.map((x) => F.P(x, y, zg)), 0.5, 0.24, { webM: GALV }); }
  use(IRON2); for (let k = 0; k <= 20; k += 2) { W.strut(F.P(xs[k], 2, zg), F.P(xs[k], 6, zg), 0.2); W.strut(F.P(xs[k], 2, bow(xs[k])), F.P(xs[k], 6, bow(xs[k])), 0.2); }
  W.blade(F, 1, range(16, (u) => { const x = mix(-half - 3, half + 3, u); return [x, bow(clamp(x, -half, half)) + 0.9]; }), { raw: true, y: 4, w: (u) => 0.6 + 1.6 * Math.sin(u * PI), deep: (u) => 2 + 5 * Math.sin(u * PI), face: W.team, face2: W.team, outer: CHAR, ridge: 0.2 });
  use(IRON2); F.box(-half - 2.5, half + 2.5, 1.5, 6.5, zg - 0.6, zg - 0.2, { rear: true });
  use(P.accent); F.box(-half - 2.5, half + 2.5, 1.1, 1.5, zg - 0.6, zg - 0.25);
  for (const s of [-1, 1]) {
    W.column(F, [s * (mx + 3), 4], [s * mx, 4], zc - 1, zg, 4.2, 3.4, { m: W.team, r: 0.42, d: 4.4 });
    // Mast above the gantry with stays.
    const tip = zg + 15;
    use(IVORY); F.bar([s * mx, 4, zg], [s * (mx - 1.5), 4, tip], 0.9, 8, 0.4);
    use(GALV); for (const x of [4, 12, 19, 33, 39]) W.strut(F.P(s * (mx - 1.4), 4, tip - 1), F.P(s * x, 4, bow(x) + 0.5), 0.16);
    S.flag(F.P(s * (mx - 1.5), 4, tip), { pole: 5, len: 4.5, tall: 3 });
    // A hung wing screen.
    const wx = s * 34, wh = 13, ww = wh * aspect("wing");
    const hb = S.housing(F, wx, 2, 4.5, 36, wh, [[ww, S.sign(F, "wing", s > 0 ? 3 : 2)]], { lip: 0.6, body: W.team });
    use(IRON2); for (const o of [-3, 3]) F.bar([wx + o, 3.2, hb.z1], [wx + o, 3.2, zg - 0.5], 0.2, 4);
    use(P.accent); F.box(hb.x0, hb.x1, 1.8, 4.5, hb.z0 - 0.5, hb.z0);
    array(S, F, s * 41, 2.5, zg - 3, { n: 9, w: 2.4, hang: 2.2 });
    for (const x of [6, 16, 32]) S.lampBank(F, s * x, 0.6, zg + 0.2, 7, 2.2, { power: 0.5 });
  }
  // Open steel under the board.
  use(IRON2);
  const lo = range(10, (u) => F.P(mix(-26, 26, u), 3, zc)), hi = range(10, (u) => F.P(mix(-26, 26, u), 3, E.z0));
  W.web(hi, lo, 0.35, 0.2);
}
