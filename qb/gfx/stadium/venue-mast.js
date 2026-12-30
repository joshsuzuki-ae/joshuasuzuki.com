// Mast: a modern open park. A stepped tower of suites under a
// cable-stayed roof on the east side, a sweeping bowl under tensile
// sails on the west, a north board cradled between two rigged masts
// and an open terrace round the south board.
import { mix3 } from "../render/shared.js";
import { PERIMETER, at, normalAt, EAST, NORTH, WEST, SOUTH, bays, grow } from "./bowl.js";
import { K, mix, smooth, clamp, add, sub, lerp, UP, DOWN, along } from "./kit.js";
import { tier, scale, grey, bankAt, M, dye } from "./parts.js";
import { sideSpan, endSpan, WOOD, MEMBRANE, lowerBowl, walk, deckOver, endT, bezel } from "./common.js";
import { backdrop } from "./backdrop.js";
import { rib, girderAlong, flowRim, pier, prow, colonnade, arcSign, array, sail, spline } from "./forms.js";
import { aspect, SIGN } from "./signs.js";

const PI = Math.PI;
const luma = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const held = (c, lo, hi) => { const l = Math.max(luma(c), 1e-4), k = l > hi ? hi / l : l < lo ? Math.min(lo / l, 4) : 1; return c.map((v) => v * k); };
const lead = (a) => held(a, 0.06, 0.3);
// A near-black second color gives way to a pale silver.
const second = (a, b) => (luma(b) < 0.04 ? [0.46, 0.5, 0.55] : held(b, 0.12, 0.42));
const light = (a, b, c) => { const u = luma(b) < 0.04 && luma(a) > 0.1 ? a : c, m = Math.max(...u, 1e-3); return u.map((v) => (v / m) * 0.9); };

export const sceneryKind = "hills";
export const palette = () => ({
  trim: [dye(lead), K.panel],
  trimD: [dye((a) => mix3(lead(a), grey(0.03), 0.6)), K.paint],
  trim2: [dye(second), K.panel],
  accent: [dye(light), K.glow, { glow: 1.2, extra: 1 }],
  flag: dye((a) => held(a, 0.08, 0.4)),
  flag2: dye(second),
  clubSeat: dye((a, b) => mix3(second(a, b), grey(0.1), 0.45).map((v) => v * 0.7)),
  conc: [grey(0.4, 0.04), K.concrete],
  concL: [grey(0.52, 0.04), K.concrete],
  riser: [grey(0.26, 0.04), K.concrete],
});
const WHITE = [[0.64, 0.64, 0.62], K.panel];
const PEARL = [[0.74, 0.74, 0.71], K.paint, { rough: 0.38 }];
const CABLE = [[0.55, 0.56, 0.58], K.steel];
const GRAPHITE = [[0.07, 0.075, 0.085], K.panel];
const SILVER = [[0.42, 0.44, 0.46], K.panel, { extra: 1 }];
const TIMBER = [[0.4, 0.24, 0.12], K.slat, { extra: 1 }];
const TEAK = [[0.46, 0.29, 0.15], K.wood];
const CEIL = [[0.5, 0.36, 0.24], K.soffit];
const HEDGE = [[0.08, 0.15, 0.045], K.hedge];
const CLOTH = MEMBRANE(0.8, [0.74, 0.74, 0.71]);
const SOFT = { cast: false };

const range = (n, f) => Array.from({ length: n + 1 }, (_, i) => f(i / n, i));
const val = (v, u) => (typeof v === "function" ? v(u) : v);

// The team's colors as this venue's rigging wears them.
function dress(P) {
  const t = P.trim[0], t2 = P.trim2[0];
  return {
    paint: [t, K.paint, { rough: 0.38 }],
    paint2: [t2, K.paint, { rough: 0.38 }],
    cloth: [dye((a) => held(a, 0.07, 0.3)), K.cloth, { extra: 0.5 }],
    cloth2: [dye((a, b) => held(second(a, b), 0.2, 0.5)), K.cloth, { extra: 0.7 }],
    pale: [dye((a) => mix3(held(a, 0.1, 0.34), [0.74, 0.74, 0.71], 0.62)), K.cloth, { extra: 0.8 }],
    fins: [scale(t, 0.9), K.fins],
  };
}

// A tapered mast and the cables fanning from its head.
function mast(S, foot, tip, to, { r = 1.2, m = WHITE, collar = S.P.trim } = {}) {
  S.use(m); S.B.bar(foot, tip, r, 12, r * 0.3);
  S.use(collar); S.B.bar(lerp(foot, tip, 0.86), lerp(foot, tip, 0.92), r * 0.46, 12, r * 0.42);
  S.use(CABLE);
  to.forEach((p, i) => S.B.bar(lerp(foot, tip, 0.97 - 0.012 * (i % 4)), p, 0.14, 4));
}

// A sculpted spar in frame F along [[x, y, z], ...]. `w` is its width in
// elevation and `d` its depth. Its front is split: `stripe` runs along
// the side that faces `toward` ([x, z]), `face` covers the rest.
function spar(S, F, pts, { w = 2, d = 3, n = 5, m = PEARL, face = m, stripe = face, cut = 0.3, toward = [0, 40], o, raw = false } = {}) {
  const path = raw ? pts : spline(pts, n), N = path.length;
  const mid = path[N >> 1];
  const tan = (i) => { const a = path[Math.max(0, i - 1)], b = path[Math.min(N - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1; return [(b[0] - a[0]) / l, (b[2] - a[2]) / l]; };
  const t0 = tan(N >> 1), sg = (-t0[1]) * (toward[0] - mid[0]) + t0[0] * (toward[1] - mid[2]) < 0 ? -1 : 1;
  // Section from the inner edge round the front: [across, back].
  const e = 1 - 2 * cut;
  const sec = [[1, -0.1], [0.92, -0.7], [0.7, -1], [e, -1.08], [-0.7, -1], [-0.92, -0.7], [-1, -0.1], [-0.8, 0.8], [0, 1], [0.8, 0.8]];
  const mats = [stripe, stripe, stripe, face, face, face, m, m, m, stripe];
  const C = path.map((p) => F.P(...p));
  const R = path.map((p, i) => {
    const u = i / (N - 1), [tx, tz] = tan(i), nx = -tz * sg, nz = tx * sg, hw = val(w, u) / 2, hd = val(d, u) / 2;
    return sec.map(([a, b]) => F.P(p[0] + nx * a * hw, p[1] + b * hd, p[2] + nz * a * hw));
  });
  for (let k = 0; k < sec.length;) {
    let k1 = k + 1;
    while (k1 < sec.length && mats[k1] === mats[k]) k1++;
    S.use(mats[k], o);
    const G = range(k1 - k, (_, j) => R.map((r) => r[(k + j) % sec.length]));
    S.B.sheet(G, (j, i, p) => sub(p, C[i]));
    k = k1;
  }
  S.use(m, o);
  S.B.poly(R[0], sub(C[0], C[1])); S.B.poly(R[N - 1], sub(C[N - 1], C[N - 2]));
  return (u) => { const f = clamp(u) * (N - 1), i = Math.min(N - 2, Math.floor(f)); return lerp(path[i], path[i + 1], f - i); };
}

// Stretched cloth in frame F between two edges A(v) and B(v), each
// giving [x, y, z]. `bands` lists [v1, material] up the cloth. `belly`
// pushes its middle back (+) or forward (-). Seen from both sides.
function cloth(S, F, A, B, { nu = 6, nv = 10, belly = 1.5, bands = [[1, CLOTH]], o, hem } = {}) {
  const at2 = (u, v) => {
    const p = lerp(A(v), B(v), u), k = Math.sin(u * PI) * Math.sin(v * PI);
    return [p[0], p[1] + belly * k, p[2]];
  };
  // A band's end may slant across the cloth.
  let v0 = 0;
  for (const [v1, m] of bands) {
    const rows = Math.max(1, Math.round((val(v1, 0.5) - val(v0, 0.5)) * nv));
    const G = (dy) => range(rows, (s) => range(nu, (u) => { const p = at2(u, mix(val(v0, u), val(v1, u), s)); return F.P(p[0], p[1] + dy, p[2]); }));
    S.use(m, o);
    const uv = (j, i) => [i * 1.6, (val(v0, 0.5) * nv + j) * 2];
    S.B.sheet(G(0), F.H(0, -1, -0.3), { uv });
    S.B.sheet(G(0.06), F.H(0, 1, 0.3), { uv });
    v0 = v1;
  }
  if (hem) {
    S.use(hem, o);
    for (const E of [A, B]) S.B.tube(range(nv, (v) => { const p = E(v); return F.P(p[0], p[1] - 0.1, p[2]); }), 0.13, 5, { side: F.H(0, 1) });
  }
  return at2;
}
// A quadratic curve through control point c.
const bow = (a, c, b) => (u) => lerp(lerp(a, c, u), lerp(c, b, u), u);
const line = (a, b) => (u) => lerp(a, b, u);

// A smooth round tube through control points of frame F.
function tubeF(S, F, pts, r0, r1, m, { n = 4, sides = 8, o } = {}) {
  S.use(m, o);
  S.B.tube(spline(pts, n).map((p) => F.P(...p)), (u) => mix(r0, r1, u), sides, { side: F.H(0, 1) });
}

export function* build(S, v) {
  const { B, T, P, use } = S;
  const D0 = dress(P), finned = D0.fins;
  const { cD, z } = lowerBowl(S, { rows: 26, rise: 0.46, walk: 3.2, tunnel: { style: "chamfer", body: [[0.5, 0.49, 0.46], K.concrete] }, wall: { cap: WHITE, railStyle: 2 } });
  const z0 = S.suites(0, PERIMETER, cD, z, { floors: 1, fh: 4.2, lip: 1.8, slab: WHITE, ceil: WOOD, people: true });
  const reach = 52;
  const club = (a, b) => S.suites(a, b, cD, z0, { floors: 2, fh: 3.9, lip: 1.8, slab: WHITE, ceil: WOOD, people: true, accent: P.trim, pier: WHITE, pierW: 0.5 });
  const close = (t, dir, U, d1, z1) => {
    const E = prow(S, t, dir, { d0: cD - 1.6, z0: U.z0 + 3.2, d1, z1, foot: z0, w: 2.6, m: WHITE, side: TIMBER, edge: P.trim, nose: 2.5, fins: 6 });
    S.flag(E.at(d1 - 1), { pole: 9, len: 4, tall: 2.6 });
  };

  yield;
  // ---- East: club deck, stepped suite tower, cable-stayed roof ----
  const [e0, e1] = sideSpan(EAST, reach);
  let roof;
  {
    const z1 = club(e0, e1), meet = cD + 3;
    use(P.floor); T.deck(e0, e1, cD, meet, z1);
    const C = deckOver(z1, meet, { d0: cD - 3.5, rows: 12, rise: 0.58, clear: 2.2 });
    const E = S.upperDeck(C, e0, e1, { meet, base: z1, lipM: P.trim, cheek: WHITE, soffit: CEIL, backH: 0, portals: 3, portalRow: 2, flankM: TIMBER, front: "ribbon", drop: 1.8, fascia: GRAPHITE, club: (s) => !s.curved });
    dressFront(S, E, e0, e1, { cD, z0, z2: z1, meet }, D0);
    const td = C.dEnd + 2.5, zc = walk(S, C, e0, e1, td);
    const t0 = EAST - 48, t1 = EAST + 48;
    const z2 = S.suites(t0, t1, td, zc, { floors: 3, fh: 4.2, lip: 1.4, slab: WHITE, ceil: WOOD, people: true, bay: 8, accent: P.trim });
    // Timber-clad piers every three bays, and slim white fins between.
    bays(t0, t1, td, 24).forEach((b, i) => {
      if (!i) return;
      use(TIMBER); T.block(b.a - 1.3, b.a + 1.3, td - 2.2, td - 0.3, zc + 3.2, z2 + 1.5, { cell: 6, back: true, bot: true });
      use(PEARL); T.block(b.a - 0.35, b.a + 0.35, td - 2.8, td - 2.2, zc + 3.0, z2 + 2.2, { cell: 6, bot: true });
      use(P.accent); T.wall(b.a - 0.12, b.a + 0.12, td - 3.1, zc + 4, z2 + 1.2);
    });
    bays(t0, t1, td, 8).forEach((b, i) => {
      if (!i || i % 3 === 0) return;
      use(PEARL); T.block(b.a - 0.25, b.a + 0.25, td - 2.0, td - 0.5, zc + 0.5, z2 + 0.6, { bot: true });
      use(D0.paint); T.block(b.a - 0.25, b.a + 0.25, td - 2.0, td - 0.5, z2 + 0.6, z2 + 1.4, { back: true });
    });
    // Projecting balconies on alternate bays of the middle floor.
    bays(t0, t1, td, 8).forEach((b, i) => {
      if (i % 3 !== 1) return;
      const zb = zc + 8.4;
      use(PEARL); T.block(b.a + 0.6, b.b - 0.6, td - 3.2, td - 1.4, zb - 0.6, zb, { bot: true });
      S.arcRail(b.a + 0.7, b.b - 0.7, td - 3.1, zb, 1.05, 2);
      S.standArc(b.a + 1, b.b - 1, td - 2.7, td - 1.8, zb, { gap: 1.5, rows: 1, upper: true });
    });
    use(SILVER); T.rear(t0, t1, td + 12, 0, z2);
    use(P.floor); T.deck(t0, t1, td, td + 12, z2);
    S.arcRail(t0, t1, td - 1.2, z2, 1.1, 2);
    // Hedges along the terrace ends.
    use(HEDGE); for (const [p, q] of [[t0 + 1, EAST - 36], [EAST + 36, t1 - 1]]) T.block(p, q, td - 0.6, td + 0.8, z2, z2 + 1.2, { back: true });
    // Two more floors set back over the middle, with a terrace in front.
    const u0 = EAST - 34, u1 = EAST + 34, ud = td + 4;
    S.standArc(u0, u1, td + 0.5, ud - 2, z2, { gap: 1.6, rows: 1, upper: true });
    const z3 = S.suites(u0, u1, ud, z2, { floors: 2, fh: 4.2, lip: 1.2, slab: WHITE, ceil: WOOD, bay: 8.5, accent: P.trim, parapet: 0.6, pier: WHITE, pierW: 0.5 });
    // Sun fins over the upper floors.
    for (let t = u0 + 4.25; t < u1 - 1; t += 8.5) { use(TIMBER); T.block(t - 0.3, t + 0.3, ud - 1.8, ud - 0.5, z2 + 0.3, z3 + 0.3, { bot: true }); }
    use(SILVER); T.rear(u0, u1, td + 11.5, z2, z3); T.deck(u0, u1, ud, td + 11.5, z3);
    for (const [t, dir] of [[u0, -1], [u1, 1]]) { use(TIMBER); T.sideBox(t, dir, ud - 1.2, td + 11.5, z2, z3, 6); }
    // Glazed stair cores at the tower's ends.
    for (const [t, dir] of [[t0, -1], [t1, 1]]) {
      pier(S, t, dir, { d0: td - 2.0, d1: td + 16, foot: zc - 1, z0: z2 + 5, z1: z2 + 5, w: 6, inset: 0.8, m: WHITE, side: TIMBER, cap: P.trim, fin: P.trim, kind: 1, fins: false, front: "wing", i: dir < 0 ? 2 : 3 });
      // Shoulders falling away from the tower.
      const [a, b] = dir < 0 ? [e0, t - 6.5] : [t + 6.5, e1];
      const U = tier({ d0: td, z0: zc + 0.6, rows: 20, rise: 0.6 });
      U.cheek = [grey(0.2), K.concrete]; U.cheekUp = 0.9;
      const secs = S.seating(U, a, b, { upper: true, w: 12, portals: 0, rowsAt: (q) => mix(20, 11, smooth(54, 77, Math.abs(q - EAST))) });
      const R = flowRim(S, U, secs, { h: 3.6, m: finned, cap: WHITE, stripe: P.trim2, soft: 6 });
      const inner = dir < 0 ? b : a;
      use(P.floor); T.deck(Math.min(inner, t), Math.max(inner, t), td, td + 1, zc);
      S.cheekWall(U, inner, -dir, { r1: (dir < 0 ? secs[secs.length - 1] : secs[0]).rows, foot: zc, m: WHITE });
      const out = dir < 0 ? a : b;
      close(out, dir, C, R.dAt(out) + 1.6, R.zAt(out) + 0.6);
    }
    yield;
    // Roof.
    const backD = td + 14, hl = 66;
    const shape = (t) => 1 - Math.pow(clamp(Math.abs(t - EAST) / hl), 3);
    const edge = (t) => mix(td + 4, 18, Math.pow(shape(t), 0.6));
    const zf = (t, u) => z3 + 2.5 + 1.0 * u + 4 * u * shape(t) + 1.4 * Math.sin(u * Math.PI) - 4 * (1 - shape(t));
    // Clerestory glass closes the gap behind the tower. Each pane stops
    // under the lowest point of the roof over it, and a solid head
    // carries on up into the roof.
    for (const b of bays(t0, t1, td + 12.5, 12)) {
      const inner = Math.abs((b.a + b.b) / 2 - EAST) < 34, zf0 = inner ? z3 : z2;
      const zr = (t) => zf(t, 1.5 / (backD - edge(t)));
      const zf1 = Math.min(zr(b.a), zr(b.b)) - 0.9, zh = Math.max(zr(b.a), zr(b.b)) + 0.3;
      S.arcGlass(b.a + 0.4, b.b - 0.4, td + 12.5, zf0, zf1, 3);
      use(WHITE); T.block(b.a, b.a + 0.4, td + 11.8, td + 12.5, zf0, zf1, { top: false }); T.block(b.b - 0.4, b.b, td + 11.8, td + 12.5, zf0, zf1, { top: false });
      use(GRAPHITE); T.block(b.a, b.b, td + 12.0, td + 12.6, zf1, zh, { top: false, bot: true });
    }
    use(SILVER); T.rear(t0, t1, td + 13.2, z2, z3 + 2);
    roof = S.canopy(EAST - hl, EAST + hl, {
      backD, edge, zf, bay: 14, K: 8, sub: 3, belly: 0.8, rim: WHITE, rimH: 2.0, accent: P.trim, truss: [[0.7, 0.7, 0.68], K.steel], depth: 3.0, chord: 0.45,
      skin: (u, bi, k) => (k < 3 ? WOOD : k >= 6 ? MEMBRANE(1, [0.7, 0.78, 0.86]) : MEMBRANE(bi % 2 ? 0.3 : 0.55)),
      foot: (t) => at(t, backD, Math.abs(t - EAST) < 48 ? z2 : zc + 8), hangIf: (t) => shape(t) > 0.85, lightIf: (t) => shape(t) > 0.6, hangAt: 0.72,
    });
    roof.edge = edge;
    girderAlong(S, EAST - hl, EAST + hl, (t) => [edge(t) + 0.2, zf(t, 1) + 0.9], { w: 1.6, h: (u) => 0.6 + 0.8 * Math.sin(u * Math.PI), m: WHITE, mats: { face: P.trim }, n: 60 });
    // Four masts rise through the roof and lean out over it, stays
    // fanning to its edge.
    for (const o of [-51, -24, 24, 51]) {
      const t = EAST + o, to = [];
      for (let k = -2; k <= 2; k++) to.push(roof.Pt(clamp(t + k * 6.5, EAST - hl + 2, EAST + hl - 2), 0.95, 1.2));
      for (const k of [-1, 1]) to.push(roof.Pt(t + k * 10, 0.15, 0.5));
      to.push(at(t - 5, backD + 10, zc), at(t + 5, backD + 10, zc));
      mast(S, at(t, td + 14, zc), at(t, td - 2, 84), to, { r: 2.0 });
    }
    // Branching columns carry the roof's wings over the shoulders.
    for (const o of [-60, 60]) {
      const t = EAST + o, d = mix(backD, edge(t), 0.45), foot = at(t, d + 2, zc + 6), fork = at(t, d, roof.zAt(t, d) - 7);
      use(PEARL); B.bar(foot, fork, 0.9, 8, 0.65);
      for (const [dt, u, r, k] of [[-4, 0.3, 0.5, 1], [4, 0.3, 0.5, 1], [-3, 0.75, 0.45, 3], [3, 0.75, 0.45, 3]]) {
        const tip = roof.Pt(t + dt, u, -0.3);
        B.tube(range(5, bow(add(fork, DOWN, k), add(fork, UP, 5 - k), tip)), (v) => r - 0.2 * v, 6, { side: along(t) });
      }
    }
  }

  yield;
  // ---- West: a sweeping bowl under tensile sails ----
  const [w0, w1] = sideSpan(WEST, reach);
  let west;
  {
    const z2 = club(w0, w1), meet = cD + 3.5;
    use(P.floor); T.deck(w0, w1, cD, meet, z2);
    const U = deckOver(z2, meet, { d0: cD - 3.5, rows: 28, rise: 0.62, clear: 2.2 });
    U.cheek = [grey(0.2), K.concrete]; U.cheekUp = 0.9;
    const hl = 76.8;
    // Loge boxes across the middle break up the long rake.
    const la = WEST - 30, lb = WEST + 30, r0 = 8, r1 = 15;
    U.holes.push({ t0: la, t1: lb, r0, r1 });
    const D = S.upperDeck(U, w0, w1, { meet, base: z2, lipM: P.trim, cheek: WHITE, soffit: CEIL, flankM: TIMBER, backH: 0, w: 11, portals: 2, front: "ribbon", drop: 1.8, fascia: GRAPHITE, rowsAt: (t) => mix(28, 14, smooth(0.45, 1, Math.abs(t - WEST) / hl)), tint: (s) => (s.k % 2 ? P.seat2 : null) });
    loges(S, U, la, lb, r0, r1, D0);
    dressFront(S, D, w0, w1, { cD, z0, z2, meet }, D0);
    const R = west = flowRim(S, U, D.secs, { h: 4, m: finned, cap: WHITE, stripe: P.trim2, soft: 10, th: 1.2 });
    for (const [t, dir] of [[w0, -1], [w1, 1]]) close(t, dir, U, R.dAt(t) + 1.6, R.zAt(t) + 0.6);
    yield;
    // A glazed press gallery along the rim under the sails.
    const ga = WEST - 32, gb = WEST + 32, gd = U.dEnd + 0.5, gz = U.z(27) + 3.6;
    const gt = S.suites(ga, gb, gd + 1.2, gz, { floors: 1, fh: 4.0, lip: 1.2, slab: WHITE, ceil: CEIL, bay: 8, accent: P.trim, pier: WHITE, pierW: 0.5 });
    use(SILVER); T.rear(ga, gb, gd + 6, gz - 6, gt); T.deck(ga, gb, gd + 1.2, gd + 6, gt);
    use(WHITE); T.deck(ga, gb, U.dEnd, gd, gz);
    for (const [t, dir] of [[ga, -1], [gb, 1]]) { use(TIMBER); T.sideBox(t + dir * 0.3, dir, gd, gd + 6, gz - 1, gt); }
    {
      const F = T.frameAt(WEST, U.dEnd - 0.9), cw = 36;
      S.housing(F, 0, 0, 0.8, gz - 2.9, cw / 16, [[cw, S.sign(F, "crest", 0, M.video, 0.95)]], { lip: 0.25, deep: 0.15, body: GRAPHITE });
    }
    // Sails stretched between raking masts, each twisted from a high
    // corner to a low one.
    const n = 5, half = 40, step = (2 * half) / n;
    const posts = [];
    for (let k = 0; k <= n; k++) {
      const t = WEST - half + k * step, d = R.dAt(t), zr = R.zAt(t), e = 1 - Math.pow(Math.abs(t - WEST) / half, 2);
      const fd = d - 24 - 6 * e, fz = zr + 9 + 3 * e + (k % 2 ? 3 : 0), az = zr + 7 + (k % 2 ? 0 : 3);
      const tip = at(t, d - 10, Math.min(84, zr + 26 + 4 * e)), fore = at(t, fd, fz), aft = at(t, d + 1, az);
      posts.push({ t, d, zr, fd, fz, tip, fore, aft });
      mast(S, at(t, d + 3, zr - 12), tip, [fore, aft, at(t, d + 10, zr - 16)], { r: 1.4, m: PEARL });
      rib(S, t, [[d + 2, zr - 5], [d - 1, zr + 5], [mix(d, fd, 0.5), mix(zr + 5, fz, 0.55) - 1], [fd, fz]], { w: 1.3, h: (u) => mix(2.6, 0.8, u), m: PEARL, mats: { right: D0.paint } });
      // A strut forks off the rib to brace it.
      use(PEARL);
      B.tube(range(5, bow(at(t, d - 0.5, zr + 1), at(t, d - 5, zr + 6), at(t, mix(d, fd, 0.42), mix(zr + 5, fz, 0.46) - 1.4))), (u) => 0.6 - 0.25 * u, 6, { side: along(t) });
      B.bar(at(t, d + 1, zr), aft, 0.35, 6);
    }
    for (let k = 0; k < n; k++) {
      const A = posts[k], C = posts[k + 1];
      const G = sail(S, [A.fore, C.fore, C.aft, A.aft], { m: MEMBRANE(k % 2 ? 0.6 : 0.9, [0.72, 0.72, 0.69]), sag: 1.0, n: 8 });
      // A band of team color along the leading edge, and a hem cable.
      use(k % 2 ? D0.cloth2 : D0.cloth);
      B.sheet([G[0], G[1]].map((r) => r.slice(1, -1).map((p) => add(p, DOWN, 0.3))), DOWN);
      use(PEARL); B.tube(G[0], 0.3, 6);
      use(CABLE); B.bar(A.tip, C.fore, 0.12, 4); B.bar(C.tip, A.fore, 0.12, 4);
      const tm = (A.t + C.t) / 2, F = T.frameAt(tm, (A.fd + C.fd) / 2 + 3.5), zl = Math.min(A.fz, C.fz) - 3.6;
      S.lampBank(F, 0, 0, zl, 10, 1.8, { power: 0.5 });
      use(PEARL); F.box(-5.6, 5.6, -0.2, 1.2, zl + 2.0, zl + 2.4, { rear: true });
      use(CABLE); B.bar(F.P(5, 0.5, zl + 2.3), A.fore, 0.14, 4); B.bar(F.P(-5, 0.5, zl + 2.3), C.fore, 0.14, 4);
    }
    // Banners hang from the ribs.
    for (const k of [1, 4]) {
      const A = posts[k], d = mix(A.d, A.fd, 0.7), z = mix(A.zr + 5, A.fz, 0.7) - 1.5;
      S.banner(T.frameAt(A.t, d), 0, 0, z - 1, 7, k === 1 ? 0 : 2, 1.2);
    }
    // Championship banners on standards outboard of the floodlight banks.
    for (const s of [-1, 1]) for (let k = 0; k < 3; k++) {
      const t = WEST + s * (61 + k * 4.2), d = R.dAt(t), z = R.zAt(t), F = T.frameAt(t, d + 0.3);
      use(PEARL); F.bar([-2.3, 0, z - 1], [-2.3, 0, z + 11], 0.22, 6, 0.14); F.bar([-2.3, 0, z + 10.2], [2.3, 0, z + 10.2], 0.12, 4);
      use(D0.paint); F.bar([-2.3, 0, z + 11], [-2.3, 0, z + 12], 0.3, 6);
      S.banner(F, 0, 0, z + 10, 8, k + (s > 0 ? 3 : 0));
    }
  }

  yield;
  // ---- Ends ----
  for (const [end, c] of [[1, NORTH], [-1, SOUTH]]) {
    const [a0, b0] = endSpan(c, 90 - reach), e = 3.8 / grow(a0 + 1, 40), a = a0 + e, b = b0 - e;
    use(P.floor); T.deck(a0, b0, cD, 48, z0, 10);
    S.arcRail(a, b, cD - 1.6, z0, 1.1, 2);
    S.standArc(a, b, cD - 1, cD + 2, z0, { gap: 1.0, rows: 2, upper: true });
    if (end > 0) { northEnd(S, a, b, z0, D0); yield; northBoard(S, z0, D0); }
    else { southEnd(S, a, b, z0, D0, v); yield; southBoard(S, z0, D0); }
    yield;
  }

  for (let i = 0; i < 4; i++) {
    const east = i % 2 === 1;
    if (east) {
      const b0 = bankAt(i, 22), d = roof.edge(b0.t) + 1.5, b = bankAt(i, d), zz = roof.zAt(b.t, d) - 3.4, F = S.mainBank(i, [b.p[0], b.p[1], zz], { w: 14, h: 2.6, yaw: normalAt(b.t) });
      use(P.steel); for (const s of [-4, 4]) F.bar([s, 0.5, zz + 1.2], [s, 0.5, zz + 3.6], 0.15, 4);
    } else {
      const b0 = bankAt(i, 50), d = west.dAt(b0.t) - 3, b = bankAt(i, d), zr = west.zAt(b.t), zz = clamp(zr + 13, 55, 70), F = S.mainBank(i, [b.p[0], b.p[1], zz], { w: 13, h: 4.4 });
      const foot = at(b.t, d + 5, zr - 10), knee = at(b.t, d + 3, zz - 8);
      use(WHITE); B.tube([foot, knee, F.P(0, 1.6, zz)], (u) => 1.3 - 0.7 * u, 10);
      for (const s of [-5, 5]) B.bar(knee, F.P(s, 1.3, zz - 1.5), 0.35, 6, 0.25);
      use(P.trim); F.box(-7, 7, 1.0, 2.2, zz - 3.2, zz - 2.6, { rear: true });
    }
  }
  backdrop(S, v);
  return { top: 52, depth: 68 };
}


// The core both boards share: the screen in a stepped frame, a crest
// over it and the live strip under it.
function core(S, end, D, { strip = 24, crest = 40 } = {}) {
  const R = S.mainScreen(end, { lip: 0.7, body: GRAPHITE, thick: 3 });
  const F = R.F, E = bezel(S, R, { m: D.paint, line: D.paint2, out: 0.8, back: 0.7 });
  const ch = crest / 16, cr = S.housing(F, 0, R.y + 0.1, 3, E.z1 + 0.5, ch, [[crest, S.sign(F, "crest", end > 0 ? 0 : 1, M.video, 0.95)]], { lip: 0.3, deep: 0.15, body: GRAPHITE });
  const sh = strip / 8, A = S.housing(F, 0, R.y - 0.2, 2.5, E.z0 - 0.5 - sh, sh, [[strip, S.board(F, "strip")]], { lip: 0.3, deep: 0.15, body: GRAPHITE });
  // Backing that closes the joints.
  S.use(GRAPHITE);
  F.box(-cr.x1 + 0.5, cr.x1 - 0.5, 1.2, 2.8, E.z1 - 0.2, cr.z0 + 0.2, { rear: true, top: false, bot: false });
  F.box(-A.x1 + 0.5, A.x1 - 0.5, 1.2, 2.3, A.z1 - 0.2, E.z0 + 0.2, { rear: true, top: false, bot: false });
  return { R, F, E, cr, A };
}

// A strip of wall in frame F along xs, its face at y(x), between za(x) and zb(x).
function runF(S, F, xs, y, za, zb, m, { o0 = 0, o1 = o0, hint = [0, -1, 0] } = {}) {
  S.use(m);
  S.B.sheet([xs.map((x) => F.P(x, y(x) + o0, val(za, x))), xs.map((x) => F.P(x, y(x) + o1, val(zb, x)))], F.H(...hint));
}
const span = (a, b, st = 2.5) => range(Math.max(1, Math.ceil((b - a) / st)), (u) => mix(a, b, u));

// A curved club front in frame F. Bays of glass between white piers;
// `top(x)` is its roof line.
function clubFront(S, F, x0, x1, y, z0, top, D, { bay = 6, deep = 10, kind = 0, fill } = {}) {
  const { B, use, P } = S, xs = span(x0, x1), n = Math.max(1, Math.round((x1 - x0) / bay)), w = (x1 - x0) / n;
  const lo = z0 + 0.5, hi = (x) => top(x) - 1.1;
  runF(S, F, xs, y, z0, lo, WHITE, { o0: -0.5 });
  runF(S, F, xs, y, lo, lo, WHITE, { o0: -0.5, o1: 0, hint: [0, 0, 1] });
  runF(S, F, xs, y, hi, hi, CEIL, { o0: 0, o1: -0.5, hint: [0, 0, -1] });
  runF(S, F, xs, y, hi, (x) => top(x) - 0.8, P.accent, { o0: -0.5 });
  // Overhanging cap.
  const cx = span(x0 - 0.6, x1 + 0.6), T = (x) => top(clamp(x, x0, x1));
  runF(S, F, cx, y, (x) => T(x) - 0.8, (x) => T(x) - 0.8, CEIL, { o0: -0.5, o1: -1.6, hint: [0, 0, -1] });
  runF(S, F, cx, y, (x) => T(x) - 0.8, (x) => T(x) - 0.45, D.paint, { o0: -1.6, o1: -1.8 });
  runF(S, F, cx, y, (x) => T(x) - 0.45, T, PEARL, { o0: -1.8, o1: -1.6 });
  runF(S, F, cx, y, T, T, PEARL, { o0: -1.6, o1: deep, hint: [0, 0, 1] });
  runF(S, F, cx, y, z0, T, SILVER, { o0: deep, hint: [0, 1, 0] });
  for (const [x, s] of [[x0, -1], [x1, 1]]) {
    use(WHITE); F.flank(x, s, y(x) - 0.5, y(x) + deep, z0, top(x) - 0.8);
    use(PEARL); F.flank(x + s * 0.6, s, y(x) - 1.7, y(x) + deep, top(x) - 0.8, top(x));
  }
  for (let k = 0; k < n; k++) {
    const a = x0 + k * w, b = a + w, g = span(a, b, 3);
    const m = fill && fill(k, n);
    if (m) runF(S, F, g, y, lo, hi, m);
    else for (let i = 0; i + 1 < g.length; i++) {
      const p = g[i], q = g[i + 1], W = q - p, H = hi(p) - lo;
      S.glass.quad(F.P(p, y(p), lo), F.P(q, y(q), lo), F.P(q, y(q), hi(q)), F.P(p, y(p), hi(p)), [p - a, 0, q - a, H], [w, H, k * 7.3 + x0, kind], [1, 0, 1, 0]);
    }
    use(PEARL);
    for (const x of k ? [a] : [a + 0.3, x1 - 0.3]) B.beam(F.P(x, y(x) - 0.2, z0), F.P(x, y(x) - 0.9, top(x) - 0.8), 0.6, 1.0);
  }
}

// ---- North: the board between two rigged masts ----
function northBoard(S, z0, D) {
  const { B, P, use } = S;
  const { F, E, cr, A } = core(S, 1, D);
  const X = E.x1;
  use(SILVER); F.box(-X + 0.4, X - 0.4, 3.6, 8, E.z0 + 0.4, E.z1 - 0.4, { rear: true, front: false });

  // Base: a low club bowed round the end zone, and behind it shoulders
  // that climb from the live strip out to the masts.
  const low = A.z0 - 0.5, bowY = (x) => -3.2 - 0.0022 * x * x;
  clubFront(S, F, -44, 44, bowY, z0, () => low, D, { bay: 7.3, deep: 12, kind: 2, fill: (k, n) => (k === 0 || k === n - 1 ? HEDGE : k % 4 === 2 ? TIMBER : null) });
  const mx = 34;
  for (const s of [-1, 1]) {
    const f = (x, y, z) => [s * x, y, z];
    const a = A.x1 + 0.8, b = 40, sh = (x) => mix(E.z0 - 0.2, E.z0 + 3.4, smooth(a, b, Math.abs(x)));
    clubFront(S, F, s < 0 ? -b : a, s < 0 ? -a : b, (x) => 0.8 - 0.001 * x * x, low, sh, D, { bay: 6.5, deep: 7, fill: (k, n) => ((s < 0 ? k : n - 1 - k) === 0 ? D.fins : null) });

    // Wing sign hinged toward the field.
    const G = F.turn(s * (X + 0.6), 2.0, -s * 0.3), wh = 13.5, ww = wh * aspect("wing"), cx = s * (ww / 2 + 0.55), W1 = ww + 1.1;
    const W = S.housing(G, cx, 0, 2.6, 32.2, wh, [[ww, S.sign(G, "wing", s > 0 ? 1 : 0)]], { lip: 0.55, deep: 0.3, body: GRAPHITE });
    use(GRAPHITE); G.box(-s * 2.0, s * 0.4, 1.0, 2.4, W.z0 + 0.3, W.z1 - 0.3);
    use(TIMBER); G.box(W.x0 + 0.4, W.x1 - 0.4, 0.9, 2.4, E.z0, W.z0, { rear: true, top: false, bot: false });
    use(P.accent); G.box(W.x0, W.x1, -0.25, 0.5, W.z0 - 0.4, W.z0);
    use(PEARL); G.slab([[-s * 0.2, W.z1], [s * (W1 + 0.4), W.z1], [s * (W1 + 1.0), W.z1 + 0.8], [-s * 0.2, W.z1 + 1.8]], -0.5, 3, { rear: true });
    use(D.paint); G.box(W.x0, W.x1, -0.8, -0.5, W.z1 + 0.1, W.z1 + 0.6);

    // The mast: a tall blade that springs from the club and leans out.
    const mastAt = spar(S, F, [f(mx - 4, 4, low), f(mx - 0.8, 3.6, 31), f(mx + 0.6, 3.8, 44), f(mx + 1.8, 4.4, 58), f(mx + 5, 5.2, 74)], { w: (u) => mix(4.4, 0.5, Math.pow(u, 1.2)), d: (u) => mix(6, 1.0, u), n: 6, stripe: D.paint, cut: 0.35, toward: [0, 45] });
    tubeF(S, F, [f(mx + 13, 7, z0), f(mx + 7, 6, 27), f(mx + 1, 4.6, 35)], 1.1, 0.6, PEARL);

    // Mainsail outside the mast, a sweep of color across it.
    const tack = f(mx + 2.8, 5.4, 34), head = f(mx + 5.6, 6, 71.5), clew = f(mx + 20, 13, 37);
    const luff = bow(tack, f(mx + 2.8, 5.6, 55), head), leech = bow(clew, f(mx + 19.5, 11, 58), f(mx + 7.2, 6.6, 70.8));
    const sw = (v) => (u) => v + 0.16 * u * u + 0.04 * u;
    const C = cloth(S, F, luff, leech, { nu: 8, nv: 18, belly: 3.4, hem: CABLE, bands: [[sw(0.1), CLOTH], [sw(0.24), D.cloth], [sw(0.27), CLOTH], [sw(0.32), D.cloth2], [sw(0.66), CLOTH], [sw(0.72), D.cloth], [1, CLOTH]] });
    use(CABLE);
    B.tube(range(6, (u) => { const p = C(u, 0.52); return F.P(p[0], p[1] - 0.15, p[2]); }), 0.12, 4);
    const bm = lerp(tack, clew, 0.5);
    tubeF(S, F, [f(mx, 4.6, 33.2), [bm[0], bm[1], bm[2] - 0.9], f(mx + 21, 13.4, 36.5)], 0.8, 0.35, PEARL);
    use(CABLE); F.bar(f(mx + 19, 12.6, 36), f(mx + 15, 12, z0), 0.16, 4); F.bar(f(mx + 12, 9.4, 34.6), f(mx + 4, 5.5, 29), 0.2, 4);

    // Over the crest a gull wing reaches in from each mast.
    const zc = cr.z1 + 4.4;
    const wing = (u) => f(mix(mx + 2, 0, u), mix(4, 2.6, u), zc + 8.5 * (1 - u) ** 2.2);
    spar(S, F, range(16, wing), { raw: true, w: (u) => mix(2.8, 1.3, Math.sqrt(u)), d: (u) => mix(5, 4, u), stripe: D.paint, cut: 0.35, toward: [0, 30] });
    // Cloth stretched from the wing up to a slimmer spar behind it.
    const up = (u) => { const p = wing(u); return [p[0], p[1] + 4.5, p[2] + 3.2 + 5 * (1 - u) ** 1.6]; };
    spar(S, F, range(14, up), { raw: true, w: (u) => mix(1.3, 0.7, u), d: 1.4, face: D.paint, stripe: D.paint });
    const nc = 5;
    for (let k = 0; k < nc; k++) {
      const u0 = k / nc, u1 = (k + 1) / nc;
      cloth(S, F, (v) => { const p = wing(mix(u0, u1, v)); return [p[0], p[1] + 1.5, p[2] + 0.3]; }, (v) => up(mix(u0, u1, v)), { nu: 3, nv: 4, belly: 0.8, bands: [[1, k % 2 ? D.pale : CLOTH]] });
      if (k) { use(PEARL); F.bar(wing(u0), up(u0), 0.25, 6); }
    }
    use(CABLE);
    const tip = F.P(...mastAt(0.96));
    for (const u of [0.5, 0.75, 0.97]) B.bar(tip, F.P(...up(u)), 0.15, 4);
    B.bar(tip, F.P(s * (mx - 8), 24, z0), 0.15, 4);
    B.bar(tip, F.P(s * (mx + 14), 24, z0), 0.15, 4);
    // Floodlights slung under the wing.
    for (const x of [6, 15]) {
      S.lampBank(F, s * x, 0.4, cr.z1 + 1.1, 7.4, 2.0, { power: 0.6 });
      use(P.steel); for (const o of [-2.5, 2.5]) F.bar([s * x + o, 1.0, cr.z1 + 3.2], [s * x + o, 2.2, zc + 0.2], 0.15, 4);
    }
    // Speakers in the open bay between wing sign and gull wing.
    const sp = wing(0.3);
    array(S, F, s * (X + 5), 3, sp[2] - 1.6, { n: 7, w: 2.4, hang: 1.2 });
  }
  // Posts under the wings' meeting point.
  use(PEARL);
  for (const x of [0, -10.5, 10.5, -19.6, 19.6]) F.bar([x, 2.4, cr.z1 - 0.1], [x, 2.8, cr.z1 + 5.4], 0.3, 6);
  F.bar([0, 4, cr.z1 + 4.4], [0, 7.1, cr.z1 + 7.6], 0.3, 6);
}

// ---- North end: low stands in the corners behind the sails ----
function northEnd(S, a, b, z0, D) {
  const { T, use } = S;
  const G = tier({ d0: 46, z0: z0 + 5.5, rows: 22, rise: 0.6 });
  G.cheek = [grey(0.2), K.concrete]; G.cheekUp = 0.9;
  for (const s of [-1, 1]) {
    const inner = endT(NORTH, s * 26, 46), [p, q] = s < 0 ? [a, inner] : [inner, b];
    const secs = S.seating(G, p, q, { upper: true, w: 12, portals: 0, rowsAt: (t) => mix(10, 22, smooth(0.1, 0.9, Math.abs(t - inner) / Math.abs((s < 0 ? a : b) - inner))) });
    colonnade(S, p, q, G.d0, z0, G.z0 - G.rise, { bay: 10, m: WHITE, pier: 1.0, head: 0.8, fill: (u, v, d, y0, y1, i) => {
      if (i % 2) arcSign(S, u, v, d, y0, y1, "ad", i + (s > 0 ? 1 : 0), { m: TIMBER }); else S.arcGlass(u, v, d, y0, y1, 2);
    } });
    for (const [t, dir] of [[p, -1], [q, 1]]) S.cheekWall(G, t, dir, { r1: (dir < 0 ? secs[0] : secs[secs.length - 1]).rows, foot: z0, m: WHITE });
    const R = flowRim(S, G, secs, { h: 3.2, m: D.fins, cap: WHITE, stripe: S.P.trim2, soft: 5 });
    for (let k = 0; k < 4; k++) { const t = mix(p + 1, q - 1, k / 3); S.flag(at(t, R.dAt(t) + 0.4, R.zAt(t)), { pole: 7 }); }
  }
  // A planted wall closes the back behind the board.
  const m0 = endT(NORTH, -26, 46), m1 = endT(NORTH, 26, 46);
  use(S.P.floor); T.deck(m0, m1, 48, 63, z0, 10);
  use(HEDGE); T.wall(m0, m1, 62, z0, z0 + 4);
  use(WHITE); T.block(m0, m1, 61.8, 63, z0 + 4, z0 + 4.5, { bot: true, back: true });
  use(SILVER); T.rear(m0, m1, 63, 0, z0 + 4);
}

// A parasol on the terrace.
function parasol(S, p, r, m) {
  const { B, use } = S, top = add(p, UP, 4.2);
  use(PEARL); B.bar(p, top, 0.1, 4);
  use(m, SOFT);
  const ring = range(8, (u) => add(p, [Math.cos(u * 2 * PI) * r, Math.sin(u * 2 * PI) * r, 3.2]));
  for (let k = 0; k < 8; k++) for (const h of [UP, DOWN]) B.poly([top, ring[k], ring[k + 1]], h);
}

// ---- South end: an open terrace stepping up either side of the board ----
function southEnd(S, a, b, z0, D, v) {
  const { T, use } = S;
  const kind = v.scenery === "palms" ? "palm" : "round";
  for (const s of [-1, 1]) {
    const inner = endT(SOUTH, s * 38, 40), [p, q] = s < 0 ? [a, inner] : [inner, b];
    let z = z0;
    for (let k = 0; k < 3; k++) {
      const d = 33 + k * 7, h = k ? 3.6 : 5.2;
      if (!k) colonnade(S, p, q, d, z, z + h, { bay: 9, m: WHITE, pier: 0.8, head: 0.6, deep: 0.7, fill: (u, w, dd, y0, y1, i) => {
        if (i % 3 === 1) arcSign(S, u, w, dd, y0, y1, "sign", [SIGN.lounge, SIGN.deck, SIGN.concessions][(i + (s > 0 ? 1 : 0)) % 3], { m: TIMBER, mode: M.lit, gain: 0.7 });
        else S.arcGlass(u, w, dd, y0, y1, 2);
      } });
      else {
        use(TIMBER); T.wall(p, q, d, z, z + h - 0.5);
        use(PEARL); T.block(p, q, d - 0.4, d, z + h - 0.5, z + h, { bot: true, top: false });
        use(D.paint); T.block(p, q, d - 0.3, d, z + 1.2, z + 1.8, { bot: true });
      }
      z += h;
      use(TEAK); T.deck(p, q, d - (k ? 0.4 : 0), d + 7, z, 8);
      S.arcRail(p, q, d + 0.2, z, 1.05, 2);
      S.standArc(p + 0.5, q - 0.5, d + 0.8, d + 3.4, z, { gap: 1.0, rows: 3, upper: true });
      for (const [t, dir] of [[p, -1], [q, 1]]) { use(WHITE); T.sideBox(t, dir, d, d + 7, z0, z); }
      if (k < 2) bays(p, q, d + 5, 9).forEach((c, i) => parasol(S, at((c.a + c.b) / 2, d + 4.8, z), 2.6, (i + k) % 2 ? D.cloth : CLOTH));
    }
    // The top terrace: trees in planters and a run of shade sails.
    const d = 54;
    use(HEDGE); T.block(p, q, d - 1.6, d, z, z + 1.0);
    use(SILVER); T.rear(p, q, d, 0, z + 1.0);
    const bs = bays(p, q, 52, 13);
    bs.forEach((c, j) => {
      const i = s < 0 ? bs.length - 1 - j : j;
      if (i) S.tree(at(c.a + (c.b - c.a) * 0.5, d - 0.8, z + 0.8), kind === "palm" ? 11 : 8, { kind });
      if (i % 2 === 1) shadeBay(S, { dAt: () => d - 1, zAt: () => z }, c.a + 0.3, c.b - 0.3, D, { reach: 12, lift: 10, m: i % 4 === 3 ? D.pale : CLOTH, i: i >> 1 });
      else S.flag(at(c.a + (c.b - c.a) * 0.2, d - 0.8, z + 1), { pole: 12, len: 4, tall: 2.6 });
    });
  }
  // Behind the board a low planted edge keeps the view open.
  const m0 = endT(SOUTH, -38, 40), m1 = endT(SOUTH, 38, 40);
  use(TEAK); T.deck(m0, m1, 48, 56, z0, 10);
  use(HEDGE); T.block(m0, m1, 54.5, 56, z0, z0 + 1.2);
  use(SILVER); T.rear(m0, m1, 56, 0, z0 + 1.2);
  for (const x of [-28, -14, 0, 14, 28]) S.tree(at(endT(SOUTH, x, 55), 55, z0 + 1), kind === "palm" ? 11 : 9, { kind });
}

// The south board hangs in an open frame between two forked masts.
function southBoard(S, z0, D) {
  const { B, P, use } = S;
  const { F, E, cr, A } = core(S, -1, D, { strip: 22, crest: 36 });
  const X = E.x1, o = SOFT;
  use(SILVER); F.box(-X + 0.4, X - 0.4, 3.6, 6, E.z0 + 0.4, E.z1 - 0.4, { rear: true, front: false });
  // A keel under the board, sweeping up into the masts.
  const zg = E.z0 - 0.9, mx = X + 9;
  use(TIMBER); F.box(-X + 1, X - 1, 3.0, 5.5, zg, E.z0 + 0.5, { rear: true, top: false });
  clubFront(S, F, -22, 22, (x) => 0.6 - 0.002 * x * x, z0, () => A.z0 - 0.4, D, { bay: 6.3, deep: 8, kind: 2, fill: (k) => (k % 3 === 1 ? TIMBER : null) });
  use(GRAPHITE); F.box(-22, 22, 2.6, 6, A.z0 - 0.5, zg + 0.3, { rear: true, bot: false });

  for (const s of [-1, 1]) {
    const f = (x, y, z) => [s * x, y, z];
    // The mast forks: one arm carries the board, the other the sail.
    const fork = f(mx - 1, 3.5, 31), head = f(mx + 1.5, 4, 66);
    spar(S, F, [f(mx - 3, 3.5, z0), fork, f(mx, 3.8, 48), head], { w: (u) => mix(3.6, 0.7, u), d: (u) => mix(5, 1.4, u), stripe: D.paint, cut: 0.35, toward: [0, 40], o });
    spar(S, F, [f(A.x1 + 0.5, 2.5, zg - 1.2), f(X, 2.8, zg - 0.8), f(mx - 1.5, 3.4, 30)], { w: (u) => mix(1.2, 2.2, u), d: 3.2, stripe: D.paint, cut: 0.35, toward: [0, 40], o });
    spar(S, F, [fork, f(X + 4.5, 3.5, 42), f(X + 1.8, 3.5, cr.z1 + 1)], { w: (u) => mix(1.8, 0.8, u), d: 2.2, stripe: D.paint2, cut: 0.3, toward: [0, 40], o });
    tubeF(S, F, [f(mx + 5, 7, z0), f(mx + 2, 5.5, 25), fork], 0.9, 0.6, PEARL, { o });
    // A small wing sign hung in the fork.
    const wh = 10.5, ww = wh * aspect("wing");
    const W = S.housing(F, s * (X + 4.4), 0.2, 2.2, 35.5, wh, [[ww, S.sign(F, "wing", s > 0 ? 3 : 2)]], { lip: 0.45, deep: 0.25, body: GRAPHITE });
    use(P.accent); F.box(W.x0, W.x1, 0.0, 0.8, W.z0 - 0.4, W.z0);
    use(PEARL); F.box(W.x0 - 0.3, W.x1 + 0.3, -0.2, 2.6, W.z1, W.z1 + 0.6, { rear: true });
    // A jib outside the mast.
    const tack = f(mx + 1.2, 5, 34), top = f(mx + 2.2, 4.6, 64), clew = f(mx + 17, 12, 37);
    cloth(S, F, line(tack, top), bow(clew, f(mx + 12, 9, 52), f(mx + 3.2, 5, 63.2)), { nu: 6, nv: 12, belly: 2.4, hem: CABLE, o, bands: [[(u) => 0.18 + 0.1 * u, CLOTH], [(u) => 0.32 + 0.12 * u, D.cloth], [(u) => 0.38 + 0.12 * u, D.cloth2], [1, CLOTH]] });
    tubeF(S, F, [f(mx - 0.5, 4.2, 33.4), f(mx + 18, 12.4, 36.6)], 0.6, 0.3, PEARL, { o });
    use(CABLE, o);
    F.bar(clew, f(mx + 12, 12, z0 + 12.4), 0.14, 4);
    for (const x of [4, 12]) F.bar(head, f(x, 3, cr.z1 + 1.5), 0.15, 4);
    F.bar(head, f(mx, 19, z0), 0.15, 4);
    // Floodlights on a yard at the masthead.
    use(PEARL, o); F.box(s * (mx - 3), s * (mx + 6), 1.6, 3.6, 58.6, 59.3, { rear: true });
    S.lampBank(F, s * (mx + 1.5), 1.4, 59.5, 8, 2.6, { power: 0.6 });
  }
  // A light canopy of three twisted sails floats over the crest.
  use(PEARL, o); F.box(-X - 2, X + 2, 1.5, 4.5, cr.z1 + 0.6, cr.z1 + 1.5, { rear: true });
  for (const x of [-15, -5, 5, 15]) F.bar([x, 2.5, cr.z1 - 0.1], [x, 2.5, cr.z1 + 0.6], 0.3, 6);
  const zc = cr.z1 + 4.5;
  for (let k = 0; k < 3; k++) {
    const x0 = -22.5 + k * 15 + 0.5, x1 = x0 + 14, fl = k % 2 ? 1 : -1;
    const c = [[x0, 0, zc + 1.2 * fl], [x1, 0, zc - 1.2 * fl], [x1, 8, zc + 5 + 1.5 * fl], [x0, 8, zc + 5 - 1.5 * fl]];
    sail(S, c.map((p) => F.P(...p)), { m: k === 1 ? D.cloth : CLOTH, sag: 0.6, n: 6, cast: false });
    use(PEARL, o);
    for (const p of c) F.bar([p[0], clamp(p[1], 2, 4), cr.z1 + 1.5], p, 0.22, 5);
  }
}

// Curved brackets under a deck's front and pilasters down the club
// below it, so that the long run has a rhythm.
function dressFront(S, D, a, b, { cD, z0, z2, meet }, K0) {
  const { B, T, use } = S;
  D.secs.forEach((s, i) => {
    if (!i) return;
    const t = s.a, g = grow(t, cD);
    use(PEARL);
    B.tube(range(5, bow(at(t, meet - 0.2, z2), at(t, mix(meet, D.fd, 0.45), D.zb - 1.2), at(t, D.fd + 1.0, D.zb - 0.8))), (u) => 0.6 - 0.22 * u, 6, { side: along(t) });
    if (i % 2) {
      const e = 1.4 / g;
      use(TIMBER); T.block(t - e, t + e, cD - 2.3, cD - 0.4, z0, z2, { back: true, top: false });
      use(K0.paint); T.block(t - e * 0.35, t + e * 0.35, cD - 2.8, cD - 2.3, z0 + 0.4, D.zb - 2.6, { bot: true });
    }
  });
  // A rounded chin under the ribbon.
  girderAlong(S, a + 0.5, b - 0.5, () => [D.fd + 0.5, D.zb - 0.75], { w: 1.5, h: 0.8, m: PEARL, mats: { under: K0.paint }, n: 50, bevel: 0.3 });
}

// A row of loge boxes let into the middle of a deck.
function loges(S, U, a, b, r0, r1, K0) {
  const { T, use, P } = S;
  const d0 = U.d(r0), d1 = U.d(r1), zf = U.z(r0 - 1), zr = U.z(r1 - 1);
  use(P.floor); T.deck(a, b, d0, d1, zf);
  S.band(a, b, d0 - 0.3, zf - 0.5, zf + 1.3, 0.15, 0.12, (p, q, d, y0, y1) => S.ribbon(p, q, d, y0, y1, { game: false, pick: (i) => [0, 8, 3, 7, 5][i % 5] }), GRAPHITE);
  use(PEARL); T.deck(a, b, d0 - 0.3, d0 + 0.2, zf + 1.3); T.rear(a, b, d0 + 0.2, zf, zf + 1.3); T.under(a, b, d0 - 0.3, d0 + 0.3, zf - 0.5);
  const gd = d1 - 1.6, zc = zr - 0.7;
  bays(a, b, gd, 6).forEach((s, i) => {
    S.arcGlass(s.a + 0.25, s.b - 0.25, gd, zf, zc, 0);
    use(PEARL); T.block(s.a, s.a + 0.25, d0 + 1.2, gd, zf, zc, { top: false }); T.block(s.b - 0.25, s.b, d0 + 1.2, gd, zf, zc, { top: false });
    if (i % 2) { use(TIMBER); T.wall(s.a + 0.25, s.a + 1.3, gd - 0.5, zf, zc); }
  });
  S.standArc(a + 1, b - 1, d0 + 0.8, gd - 1, zf, { gap: 1.8, rows: 1, upper: true });
  use(CEIL); T.under(a, b, d0 + 0.8, gd, zc);
  use(K0.paint); T.wall(a, b, d0 + 0.8, zc, zc + 0.3);
  use(PEARL); T.wall(a, b, d0 + 0.8, zc + 0.3, zr + 0.1); T.deck(a, b, d0 + 0.8, d1, zr + 0.1);
  S.arcRail(a, b, d0 + 1.0, zr + 0.1, 1.0, 2);
  for (const [t, dir] of [[a, -1], [b, 1]]) {
    const e = t + dir * 0.4, [p, q] = dir < 0 ? [e, t] : [t, e];
    use(WHITE); T.block(p, q, d0 - 0.4, d1 + 0.2, zf - 0.6, zr + 0.6, { bot: true });
  }
}

// A shade sail on two curved ribs over a stretch of rim.
function shadeBay(S, R, t0, t1, K0, { reach = 14, lift = 7, m = CLOTH, i = 0 } = {}) {
  const { B, use } = S;
  const P2 = [t0, t1].map((t, k) => {
    const d = R.dAt(t), z = R.zAt(t), hi = (k + i) % 2 ? 2.5 : 0;
    const fore = at(t, d - reach, z + lift + hi), aft = at(t, d + 0.8, z + lift - 1 + (2.5 - hi));
    use(PEARL, SOFT);
    B.tube(range(6, bow(at(t, d + 1.5, z - 4), at(t, d - 1, z + lift + 1), fore)), (u) => 0.6 - 0.35 * u, 6, { side: along(t) });
    B.bar(at(t, d + 0.8, z - 0.5), aft, 0.25, 5);
    return { fore, aft };
  });
  sail(S, [P2[0].fore, P2[1].fore, P2[1].aft, P2[0].aft], { m, sag: 0.8, n: 6, cast: false });
  use(K0.paint, SOFT); B.bar(P2[0].fore, P2[1].fore, 0.22, 5);
}
