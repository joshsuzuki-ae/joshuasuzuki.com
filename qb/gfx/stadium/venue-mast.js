// Mast: a modern open park. A stepped tower of suites under a
// cable-stayed roof on the east side, a sweeping bowl under tensile
// sails on the west, and boards hung in a light frame between masts.
import { PERIMETER, at, normalAt, EAST, NORTH, WEST, SOUTH, bays, grow } from "./bowl.js";
import { K, mix, smooth, clamp, add, lerp } from "./kit.js";
import { tier, scale, grey, bankAt, M, SCREEN } from "./parts.js";
import { sideSpan, endSpan, WOOD, MEMBRANE, lowerBowl, walk, deckOver, scenery, boxTruss } from "./common.js";
import { ribbonBand, rib, girderAlong, flowRim, pier, prow, colonnade, arcSign, array, apron, sail } from "./forms.js";
import { aspect } from "./signs.js";

export const sceneryKind = "hills";
export const palette = () => ({
  conc: [grey(0.4, 0.04), K.concrete],
  concL: [grey(0.52, 0.04), K.concrete],
  riser: [grey(0.26, 0.04), K.concrete],
});
const WHITE = [[0.64, 0.64, 0.62], K.panel];
const CABLE = [[0.55, 0.56, 0.58], K.steel];
const GRAPHITE = [[0.09, 0.095, 0.105], K.panel];
const SILVER = [[0.42, 0.44, 0.46], K.panel, { extra: 1 }];
const TIMBER = [[0.36, 0.21, 0.1], K.slat, { extra: 1 }];
const HEDGE = [[0.07, 0.13, 0.04], K.hedge];

// A tapered mast and the cables fanning from its head.
function mast(S, foot, tip, to, { r = 1.2, m = WHITE, collar = S.P.trim } = {}) {
  S.use(m); S.B.bar(foot, tip, r, 12, r * 0.3);
  S.use(collar); S.B.bar(lerp(foot, tip, 0.86), lerp(foot, tip, 0.92), r * 0.46, 12, r * 0.42);
  S.use(CABLE);
  to.forEach((p, i) => S.B.bar(lerp(foot, tip, 0.97 - 0.012 * (i % 4)), p, 0.14, 4));
}

export function* build(S, v) {
  const { B, T, P, use } = S;
  const finned = [scale(P.trim[0], 0.9), K.fins];
  const { cD, z } = lowerBowl(S, { rows: 26, rise: 0.46, walk: 3.2, tunnel: { style: "chamfer", body: [[0.5, 0.49, 0.46], K.concrete] }, wall: { cap: WHITE, railStyle: 2 } });
  const z0 = S.suites(0, PERIMETER, cD, z, { floors: 1, fh: 4.2, lip: 1.8, slab: WHITE, ceil: WOOD, people: true });
  const reach = 64;
  const club = (a, b) => S.suites(a, b, cD, z0, { floors: 2, fh: 3.9, lip: 1.8, slab: WHITE, ceil: WOOD, people: true, accent: P.trim });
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
    S.upperDeck(C, e0, e1, { meet, base: z1, lipM: P.trim, cheek: WHITE, soffit: WOOD, backH: 0, portals: 3, portalRow: 2, flankM: TIMBER, front: "slim", fascia: WHITE, club: (s) => !s.curved });
    const td = C.dEnd + 2.5, zc = walk(S, C, e0, e1, td);
    const t0 = EAST - 48, t1 = EAST + 48;
    const z2 = S.suites(t0, t1, td, zc, { floors: 3, fh: 4.2, lip: 1.4, slab: WHITE, ceil: WOOD, people: true, bay: 8, accent: P.trim });
    // Timber-clad piers every three bays.
    bays(t0, t1, td, 24).forEach((b, i) => {
      if (!i) return;
      use(TIMBER); T.block(b.a - 1.3, b.a + 1.3, td - 2.2, td - 0.3, zc + 3.2, z2 + 1.5, { cell: 6, back: true, bot: true });
      use(WHITE); T.block(b.a - 0.35, b.a + 0.35, td - 2.8, td - 2.2, zc + 3.0, z2 + 2.2, { cell: 6, bot: true });
    });
    use(SILVER); T.rear(t0, t1, td + 12, 0, z2);
    use(P.floor); T.deck(t0, t1, td, td + 12, z2);
    S.arcRail(t0, t1, td - 1.2, z2, 1.1, 2);
    // Two more floors set back over the middle, with a terrace in front.
    const u0 = EAST - 34, u1 = EAST + 34, ud = td + 4;
    S.standArc(u0, u1, td + 0.5, ud - 2, z2, { gap: 1.6, rows: 1, upper: true });
    const z3 = S.suites(u0, u1, ud, z2, { floors: 2, fh: 4.2, lip: 1.2, slab: WHITE, ceil: WOOD, bay: 8.5, accent: P.trim, parapet: 0.6 });
    use(SILVER); T.rear(u0, u1, td + 11.5, z2, z3); T.deck(u0, u1, ud, td + 11.5, z3);
    for (const [t, dir] of [[u0, -1], [u1, 1]]) { use(TIMBER); T.sideBox(t, dir, ud - 1.2, td + 11.5, z2, z3, 6); }
    // Glazed stair cores at the tower's ends.
    for (const [t, dir] of [[t0, -1], [t1, 1]]) {
      pier(S, t, dir, { d0: td - 2.0, d1: td + 16, foot: zc - 1, z0: z2 + 5, z1: z2 + 5, w: 6, inset: 0.8, m: WHITE, side: TIMBER, cap: P.trim, fin: P.trim, kind: 1, fins: false });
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
    // Clerestory glass closes the gap behind the tower.
    for (const b of bays(t0, t1, td + 12.5, 12)) {
      const inner = Math.abs((b.a + b.b) / 2 - EAST) < 34, zf0 = inner ? z3 : z2, zf1 = zf((b.a + b.b) / 2, 0.05) + 0.3;
      S.arcGlass(b.a + 0.4, b.b - 0.4, td + 12.5, zf0, zf1, 3);
      use(WHITE); T.block(b.a, b.a + 0.4, td + 11.8, td + 12.5, zf0, zf1, { top: false }); T.block(b.b - 0.4, b.b, td + 11.8, td + 12.5, zf0, zf1, { top: false });
    }
    use(SILVER); T.rear(t0, t1, td + 13.2, z2, z3 + 2);
    roof = S.canopy(EAST - hl, EAST + hl, {
      backD, edge, zf, bay: 14, K: 8, sub: 3, belly: 0.8, rim: WHITE, rimH: 2.0, accent: P.trim, truss: CABLE, depth: 2.6,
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
    const hl = (w1 - w0) / 2;
    const D = S.upperDeck(U, w0, w1, { meet, base: z2, lipM: P.trim, cheek: WHITE, soffit: WOOD, flankM: TIMBER, backH: 0, w: 11, portals: 3, front: "slim", fascia: WHITE, rowsAt: (t) => mix(28, 14, smooth(0.45, 1, Math.abs(t - WEST) / hl)), tint: (s) => (s.k % 2 ? P.seat2 : null) });
    const R = west = flowRim(S, U, D.secs, { h: 4, m: finned, cap: WHITE, stripe: P.trim2, soft: 10, th: 1.2 });
    for (const [t, dir] of [[w0, -1], [w1, 1]]) close(t, dir, U, R.dAt(t) + 1.6, R.zAt(t) + 0.6);
    yield;
    // Sails stretched between raking masts, each twisted from a high
    // corner to a low one.
    const n = 5, half = 40, step = (2 * half) / n;
    const posts = [];
    for (let k = 0; k <= n; k++) {
      const t = WEST - half + k * step, d = R.dAt(t), zr = R.zAt(t), e = 1 - Math.pow(Math.abs(t - WEST) / half, 2);
      const fd = d - 24 - 6 * e, fz = zr + 8 + 3 * e + (k % 2 ? 3 : 0), az = zr + 5 + (k % 2 ? 0 : 4);
      const tip = at(t, d - 10, zr + 24 + 4 * e), fore = at(t, fd, fz), aft = at(t, d + 1, az);
      posts.push({ t, d, zr, fd, fz, tip, fore, aft });
      mast(S, at(t, d + 3, zr - 12), tip, [fore, aft, at(t, d + 10, zr - 16)], { r: 1.2 });
      rib(S, t, [[d + 2, zr - 5], [d - 1, zr + 3], [mix(d, fd, 0.5), mix(zr + 3, fz, 0.55) - 1], [fd, fz]], { w: 0.8, h: (u) => mix(1.8, 0.6, u), m: WHITE });
      if (k % 2 === 0) { use(WHITE); B.bar(at(t, d + 1, zr), aft, 0.3, 6); }
    }
    for (let k = 0; k < n; k++) {
      const A = posts[k], C = posts[k + 1];
      sail(S, [A.fore, C.fore, C.aft, A.aft], { m: MEMBRANE(k % 2 ? 0.6 : 0.9, [0.7, 0.7, 0.67]), sag: 1.0, n: 8 });
      use(CABLE); B.bar(A.tip, C.fore, 0.1, 4); B.bar(C.tip, A.fore, 0.1, 4);
      const tm = (A.t + C.t) / 2, F = T.frameAt(tm, (A.fd + C.fd) / 2 + 1.5), zl = Math.min(A.fz, C.fz) - 3.0;
      S.lampBank(F, 0, 0, zl, 10, 1.6, { power: 0.5 });
      use(CABLE); B.bar(F.P(4.5, 0.5, zl + 1.7), A.fore, 0.1, 4); B.bar(F.P(-4.5, 0.5, zl + 1.7), C.fore, 0.1, 4);
    }
    for (const s of D.secs) { const t = (s.a + s.b) / 2; if (Math.abs(t - WEST) > half + 3) S.flag(at(t, R.dAt(t) + 0.4, R.zAt(t)), { pole: 8 }); }
  }

  yield;
  // ---- Ends ----
  for (const [end, c] of [[1, NORTH], [-1, SOUTH]]) {
    const [a0, b0] = endSpan(c, 90 - reach), e = 3.8 / grow(a0 + 1, 40), a = a0 + e, b = b0 - e;
    use(P.floor); T.deck(a0, b0, cD, 48, z0, 10);
    S.arcRail(a, b, cD - 1.6, z0, 1.1, 2);
    S.standArc(a, b, cD - 1, cD + 2, z0, { gap: 1.0, rows: 2, upper: true });
    const G = tier({ d0: 44, z0: z0 + 6.5, rows: 24, rise: 0.6 });
    G.cheek = [grey(0.2), K.concrete]; G.cheekUp = 0.9;
    const secs = S.seating(G, a, b, { upper: true, w: 12, portals: 0, rowsAt: (t) => mix(8, 24, smooth(14, 25, Math.abs(t - c))) });
    colonnade(S, a, b, G.d0, z0, G.z0 - G.rise, { bay: 10, m: WHITE, pier: 1.0, head: 0.9, fill: (p, q, d, y0, y1, i) => {
      if (i % 3 === 0) { use(HEDGE); T.wall(p, q, d, y0, y1); } else if (i % 3 === 1) S.arcGlass(p, q, d, y0, y1, 2); else arcSign(S, p, q, d, y0, y1, "ad", i, { m: TIMBER });
    } });
    for (const [t, dir] of [[a, -1], [b, 1]]) S.cheekWall(G, t, dir, { r1: (dir < 0 ? secs[0] : secs[secs.length - 1]).rows, foot: z0, m: WHITE });
    const R2 = flowRim(S, G, secs, { h: 3.6, m: finned, cap: WHITE, stripe: P.trim2 });
    for (let k = 0; k < 15; k++) { const t = mix(a + 1, b - 1, k / 14); if (Math.abs(t - c) > 16) S.flag(at(t, R2.dAt(t) + 0.4, R2.zAt(t)), { pole: 8 }); }
    board(S, end, z0);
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
  scenery(S, v.scenery, Math.PI / 2 + 0.25, { water: v.water });
  return { top: 52, depth: 68 };
}

// A thin, wide board hung in an open frame between two leaning masts.
function board(S, end, z0) {
  const { B, P, use } = S;
  const k = end > 0 ? 0 : 2;
  const R = S.mainScreen(end, { lip: 0.6, body: GRAPHITE, thick: 2.5, gap: 0.8, wings: [(F, s) => [SCREEN.h * aspect("wing"), S.sign(F, "wing", k + (s > 0 ? 1 : 0))]] });
  const F = R.F, X = R.x1;
  // Live strip tight under the screen, between timber panels.
  const A = apron(S, R, { w: 28, half: X - 0.3, body: GRAPHITE, side: (G) => S.solid(G, [scale(P.trim[0], 0.8), K.fins]) });
  // V columns down to a low planted base.
  use(WHITE);
  for (const x of [-24, -8, 8, 24]) for (const s of [-1, 1]) F.bar([x, 2, z0], [x + s * 5, 1.5, A.z0 + 0.2], 0.55, 8, 0.4);
  use(HEDGE); F.box(-X + 2, X - 2, 3, 6, z0, z0 + 1.6, { bot: false, rear: true });
  use(WHITE); F.box(-X + 1.7, X - 1.7, 2.7, 6.3, z0, z0 + 0.6, { bot: false, rear: true });

  // Crest and an overhanging blade.
  const cr = S.housing(F, 0, R.y + 0.2, 2.5, R.z1 + 0.4, 2.5, [[40, S.sign(F, "crest", end > 0 ? 0 : 1, M.video, 0.95)]], { lip: 0.3, deep: 0.15, body: GRAPHITE });
  for (const s of [-1, 1]) { use(TIMBER); F.box(s * 21, s * (X - 0.5), 0.6, 2.2, R.z1, cr.z1, { bot: false, rear: true }); }
  const zb = cr.z1 + 0.9;
  ribbonBand(S, F, [[-X - 8, zb + 1.6], [-X, zb + 0.3], [0, zb], [X, zb + 0.3], [X + 8, zb + 1.6]], { y: 1.2, w: (u) => 0.4 + 1.0 * Math.pow(Math.sin(u * Math.PI), 0.5), deep: 6.5, m: WHITE, face: WHITE, inner: WOOD, edge: P.trim, n: 6 });

  // Open lattice behind the board.
  use(CABLE);
  const cols = 12, rowsN = 5, L = (i, j) => F.P(mix(-X + 1, X - 1, i / cols), 6, mix(A.z0, cr.z1, j / rowsN));
  for (let j = 0; j <= rowsN; j++) B.bar(L(0, j), L(cols, j), 0.22, 5);
  for (let i = 0; i <= cols; i++) {
    B.bar(add(L(i, 0), F.H(0, 1), 0.3), add(L(i, rowsN), F.H(0, 1), 0.3), 0.22, 5);
    for (let j = 0; j < rowsN; j++) {
      if (i < cols && (i + j) % 2 === 0) B.bar(L(i, j), L(i + 1, j + 1), 0.12, 4);
      if (i % 3 === 0) { const p = L(i, j); B.bar(p, add(p, F.H(0, -1), 3.5), 0.15, 4); }
    }
  }

  // Arched gantry carrying the floodlights.
  const gz = (x) => zb + 7.5 - 5 * (x / (X + 4)) ** 2;
  const path = Array.from({ length: 21 }, (_, i) => { const x = mix(-X - 4, X + 4, i / 20); return F.P(x, 3, gz(x)); });
  boxTruss(S, path, 2.6, (u) => 1.2 + 1.6 * Math.sin(u * Math.PI), { m: WHITE, r: 0.32, side: F.H(0, 1) });
  for (const x of [-20, -10, 0, 10, 20]) S.lampBank(F, x, 0.6, gz(x) + 0.7, 8, 2.4, { power: 0.6 });
  use(CABLE); for (const x of [-24, -12, 0, 12, 24]) F.bar([x, 3, zb], [x, 3, gz(x) - 1.5], 0.15, 4);

  for (const s of [-1, 1]) {
    // Slim uprights frame the board.
    use(WHITE); F.box(s * X, s * (X + 1.1), R.y - 0.5, 3, A.z0, zb, { rear: true, bevel: 0.2 });
    use(P.trim); F.box(s * (X + 1.1), s * (X + 1.6), R.y + 0.3, 2.6, A.z0 + 1, zb - 1, { rear: true });
    array(S, F, s * (X + 4.2), 0.5, R.z1 - 1.5, { n: 12, w: 2.6, hang: zb - R.z1 + 1.5 });
    // Outward-leaning mast.
    const foot = F.P(s * (X + 3), 7, z0), tip = F.P(s * (X + 11), 5, zb + 24);
    const to = [4, 12, 20, 28].map((x) => F.P(s * x, 3, gz(x)));
    to.push(F.P(s * (X + 6), 1.2, zb + 1.2), F.P(s * (X + 14), 20, z0), F.P(s * (X - 10), 22, z0));
    mast(S, foot, tip, to, { r: 1.7 });
    // A low fin ties the mast's foot to the board.
    ribbonBand(S, F, [[s * (X + 9), z0], [s * (X + 7.5), mix(z0, R.z0, 0.8)], [s * (X + 6.5), R.z0 + 6]], { y: 4, w: (u) => mix(2.2, 0.6, u), deep: 4, m: WHITE, face: P.trim, n: 4 });
  }
}
