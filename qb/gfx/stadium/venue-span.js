// Span: a loud, engineered bowl. Two white steel arches run the length of
// the sidelines and carry deep cantilevered roofs over steep stacked
// decks. The north end is a great glazed wall with the board hung in a
// steel gantry; the south end opens to the sky over a low deck and a wide
// cable-stayed bridge of boards.

import { CENTER_X, MID_Y, mix3 } from "../render/shared.js";
import { BOWL, at, EAST, NORTH, WEST, SOUTH, bays, grow, runAt, corner } from "./bowl.js";
import { K, add, sub, cross, norm, lerp, mix, clamp, smooth, UP, DOWN } from "./kit.js";
import { tier, bankAt, M, grey, dye } from "./parts.js";
import { hold } from "./dye.js";
import { SIGN, aspect, ribbonRun } from "./signs.js";
import { PI, sideSpan, endSpan, endT, lowerBowl, walk, plaza, bezel, crest, flagRow, parapet, boxTruss, house, boardWing, WOOD } from "./common.js";
import { loft, spline, ribbonBand, rib, girderAlong, flowRim, colonnade, arcSign, array, prow } from "./forms.js";
import { backdrop } from "./backdrop.js";

export const sceneryKind = "city";

const luma = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
// Dark navies are lifted so that the paint still reads as a color.
const lift = (c, lo = 0.07, hi = 0.26) => {
  const l = Math.max(luma(c), 1e-4);
  if (l >= lo) return hold(c, 0.03, hi);
  const k = lo / l, m = Math.max(...c) * k, s = m > 0.6 ? 0.6 / Math.max(...c) : k;
  const o = c.map((v) => v * s), l2 = luma(o);
  return l2 < lo ? mix3(o, grey(0.4), (lo - l2) / (0.4 - l2)) : o;
};
export function palette() {
  return {
    trim: [dye((a) => mix3(lift(a), grey(0.08), 0.08)), K.panel],
    trimD: [dye((a) => mix3(lift(a), grey(0.04), 0.6)), K.paint],
    trim2: [dye((a, b) => lift(b, 0.08, 0.4)), K.panel],
    conc: [[0.34, 0.34, 0.34], K.concrete], concD: [[0.17, 0.175, 0.18], K.concrete], concL: [[0.48, 0.48, 0.47], K.concrete],
    riser: [[0.26, 0.26, 0.265], K.concrete],
    seat: dye((a) => mix3(lift(a, 0.06, 0.2), grey(0.14), 0.45).map((v) => v * 0.75)),
    seat2: dye((a) => mix3(lift(a, 0.06, 0.2), grey(0.2), 0.7).map((v) => v * 0.8)),
    steel: [[0.075, 0.08, 0.09], K.steel], clad: [[0.16, 0.17, 0.185], K.decking],
    white: [[0.72, 0.72, 0.7], K.paint, { rough: 0.4 }],
    portal: [dye((a) => lift(a)), K.panel],
    railTone: 0.15,
  };
}

const WHITE = [[0.74, 0.74, 0.72], K.paint, { rough: 0.38 }];
const IRON = [[0.085, 0.09, 0.1], K.steel];
const IRON2 = [[0.15, 0.16, 0.175], K.steel];
const GALV = [[0.36, 0.38, 0.4], K.steel];
const DECKL = [[0.6, 0.61, 0.63], K.decking, { glow: 0.1 }];
const DECK2 = [[0.3, 0.31, 0.33], K.decking];
const CLAD = [[0.13, 0.14, 0.155], K.decking];
const LOUVRE = [[0.1, 0.105, 0.115], K.slat];
const GRATE = [[0.12, 0.125, 0.13], K.grille];
// Steel that catches a little light after dark.
const LIT = [[0.16, 0.17, 0.19], K.steel, { glow: 0.35 }];
const ROOF = [[0.5, 0.51, 0.52], K.decking];
const SILVER = [[0.46, 0.48, 0.5], K.panel];
const PALE = [[0.5, 0.52, 0.55], K.steel];
const TIMBER = [[0.38, 0.22, 0.1], K.slat, { extra: 1 }];
const SOFFIT = [[0.42, 0.27, 0.14], K.soffit];
const HEDGE = [[0.07, 0.14, 0.04], K.hedge];

// ---- Steelwork --------------------------------------------------------------
function works(S) {
  const { B, P, use } = S;
  const team = [P.trim[0], K.paint, { rough: 0.45 }];
  const team2 = [P.trim2[0], K.paint, { rough: 0.45 }];
  const teamClad = [P.trim[0], K.decking];
  const darkClad = [P.trimD[0], K.fins];
  const lattice = [P.trim[0], K.lattice, { extra: 0.35 }];
  const W = { team, team2, teamClad, darkClad, lattice };

  // A light three-sided strut.
  W.strut = (a, b, r = 0.12) => {
    const D0 = sub(b, a), len = Math.hypot(D0[0], D0[1], D0[2]);
    if (len < 1e-3) return;
    const D = [D0[0] / len, D0[1] / len, D0[2] / len];
    const U = norm(cross(Math.abs(D[2]) < 0.9 ? UP : [1, 0, 0], D)), V = cross(D, U);
    const i0 = B.count;
    for (let s = 0; s < 3; s++) {
      const t = s * 2.0944 + 0.5, cs = Math.cos(t), sn = Math.sin(t);
      const n = [U[0] * cs + V[0] * sn, U[1] * cs + V[1] * sn, U[2] * cs + V[2] * sn];
      B.vert(add(a, n, r * 1.2), n, s, 0, 1); B.vert(add(b, n, r * 1.2), n, s, len, 1);
    }
    for (let s = 0; s < 3; s++) { const i = i0 + s * 2, j = i0 + ((s + 1) % 3) * 2; B.quadI(i, j, j + 1, i + 1); }
  };
  // A flat truss between two lines of points.
  W.web = (hi, lo, r = 0.25, w = r * 0.5, posts = true) => {
    B.tube(hi, r, 5); B.tube(lo, r, 5);
    for (let i = 0; i + 1 < hi.length; i++) {
      W.strut(i % 2 ? lo[i] : hi[i], i % 2 ? hi[i + 1] : lo[i + 1], w);
      if (posts) W.strut(hi[i], lo[i], w * 0.8);
    }
    if (posts) W.strut(hi[hi.length - 1], lo[lo.length - 1], w * 0.8);
  };
  // A four-chord girder along x in a frame.
  W.girder = (F, x0, x1, y0, y1, z0, z1, { m = IRON, r = 0.3, n = Math.max(2, Math.round((x1 - x0) / ((z1 - z0) * 1.1))), webM } = {}) => {
    const xs = Array.from({ length: n + 1 }, (_, k) => mix(x0, x1, k / n));
    use(m);
    for (const y of [y0, y1]) for (const z of [z0, z1]) B.beam(F.P(x0, y, z), F.P(x1, y, z), r * 1.7, r * 1.7, { caps: true });
    if (webM) use(webM);
    for (let k = 0; k < n; k++) {
      const a = xs[k], b = xs[k + 1], f = k % 2;
      for (const y of [y0, y1]) {
        W.strut(F.P(a, y, f ? z0 : z1), F.P(b, y, f ? z1 : z0), r * 0.55);
        W.strut(F.P(a, y, z0), F.P(a, y, z1), r * 0.45);
      }
      W.strut(F.P(a, y0, z0), F.P(b, y1, z0), r * 0.4);
      W.strut(F.P(a, y0, z1), F.P(a, y1, z1), r * 0.4);
    }
    for (const y of [y0, y1]) W.strut(F.P(x1, y, z0), F.P(x1, y, z1), r * 0.45);
  };
  // A braced lattice column in a frame, tapering from w0 to w1.
  W.column = (F, x, y, z0, z1, w0, w1 = w0, { m = IRON, r = 0.3, d0 = w0, d1 = w1, step = 4.5, webM, cross: xx = true } = {}) => {
    const n = Math.max(1, Math.round((z1 - z0) / step));
    const c = (k, i) => { const u = k / n, w = mix(w0, w1, u) / 2, d = mix(d0, d1, u) / 2; return F.P(x + (i === 0 || i === 3 ? -w : w), y + (i < 2 ? -d : d), mix(z0, z1, u)); };
    use(m);
    for (let i = 0; i < 4; i++) B.beam(c(0, i), c(n, i), r * 1.8, r * 1.8);
    if (webM) use(webM);
    for (let k = 0; k < n; k++) for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      W.strut(c(k + 1, i), c(k + 1, j), r * 0.45);
      if (xx && i !== 2) { W.strut(c(k, i), c(k + 1, j), r * 0.4); W.strut(c(k, j), c(k + 1, i), r * 0.4); }
      else W.strut(c(k, k % 2 ? i : j), c(k + 1, k % 2 ? j : i), r * 0.45);
    }
  };
  // A catwalk along x in a frame, with rails on both sides.
  W.catwalk = (F, x0, x1, y, z, { w = 1.6, m = IRON2, edge } = {}) => {
    use(m); F.box(x0, x1, y, y + w, z - 0.35, z, { rear: true, front: !edge });
    if (edge) { use(edge); F.front(x0, x1, y, z - 0.35, z); }
    S.rail(F.P(x0, y + 0.05, z), F.P(x1, y + 0.05, z), 1.2, 1, 0, 0.4);
    S.rail(F.P(x0, y + w - 0.05, z), F.P(x1, y + w - 0.05, z), 1.2, 1, 0, 0.4);
  };
  // A cross-braced panel between four world points.
  W.brace = (a, b, c, d, r = 0.14) => { W.strut(a, c, r); W.strut(b, d, r); };
  return W;
}

// ---- The great arches and the roofs they carry --------------------------------
const HW = BOWL.hw;
const ARCH = { x: HW + 19, len: 110, top: 82.5, foot: 27, splay: 9 };
const archU = (y) => clamp(Math.abs(y) / ARCH.len);
const archZ = (y) => ARCH.foot + (ARCH.top - ARCH.foot) * Math.pow(Math.max(0, 1 - Math.pow(archU(y), 2.2)), 0.8);
const archX = (y) => ARCH.x + ARCH.splay * Math.pow(archU(y), 2.4);
const archH = (y) => mix(7.5, 4.5, Math.pow(archU(y), 1.6));

// A three-chord truss whose depth stays square to its path.
function archTruss(S, W, path, side, w, h, r, m, webM, use = S.use) {
  const { B } = S, n = path.length;
  const val = (f, i) => (typeof f === "function" ? f(i / (n - 1)) : f);
  const L = [], R = [], D = [];
  path.forEach((p, i) => {
    const T = norm(sub(path[Math.min(n - 1, i + 1)], path[Math.max(0, i - 1)]));
    let N = norm(cross(T, side)); if (N[2] > 0) N = N.map((v) => -v);
    L.push(add(p, side, -val(w, i) / 2)); R.push(add(p, side, val(w, i) / 2)); D.push(add(p, N, val(h, i)));
  });
  use(m); B.tube(L, r, 6); B.tube(R, r, 6); B.tube(D, r, 6);
  use(webM || m);
  for (let i = 0; i + 1 < n; i++) {
    const p = i + (i % 2), q = i + 1 - (i % 2);
    W.strut(L[p], D[q], r * 0.42); W.strut(R[p], D[q], r * 0.42); W.strut(L[p], R[q], r * 0.36);
    W.strut(L[i], R[i], r * 0.32); W.strut(L[i], D[i], r * 0.32); W.strut(R[i], D[i], r * 0.32);
  }
  return { L, R, D };
}

// Everything built through this site lets the sun through.
function airy(S) {
  const use = (m, o) => S.use(m, { ...o, cast: false });
  return { ...S, use };
}

function sideRoof(S0, W, side, land) {
  const { B, P } = S0;
  const west = side < 0;
  // Both roofs are light, glazed skins: the sun reaches the field and the
  // upper decks through them.
  const S = airy(S0), use = S.use;
  const Q = (x, y, z) => [CENTER_X + side * x, MID_Y + y, z];
  const F = S.T.frame([CENTER_X, MID_Y, 0], west ? PI : 0); // x = -side*y, y = outward
  const fx = (y) => -side * y;
  const A = (y) => Q(archX(y), y, archZ(y));

  // The arch: a deep box truss over the span, gathered into lattice legs.
  const cut = 80, N = 34, AW = 6, AR = 0.8;
  const path = Array.from({ length: N + 1 }, (_, k) => A(mix(-cut, cut, k / N)));
  const tr = boxTruss(S, path, AW, (u) => archH(mix(-cut, cut, u)), { m: WHITE, r: AR, cast: false });
  use(WHITE);
  for (let k = 0; k <= N; k++) { W.strut(tr.L[k], tr.R[k], 0.26); W.strut(tr.L[k], tr.D[k], 0.24); W.strut(tr.R[k], tr.D[k], 0.24); }
  use(P.accent);
  B.tube(tr.D.slice(3, N - 2).map((p) => add(p, DOWN, 0.8)), 0.2, 4);
  for (const e of [-1, 1]) {
    // Each leg lands high on a pier in the joint between the stands, so
    // that it stays above the ribbons as the field sees it.
    const k = e < 0 ? 0 : N, L = land(e);
    const p0 = A(e * cut), p1 = A(e * (cut + 9)), p3 = L.top;
    const p2 = [mix(p1[0], p3[0], 0.55), mix(p1[1], p3[1], 0.55), mix(p1[2], p3[2], 0.42)];
    const lp = spline([p0, p1, p2, p3], 3), n = lp.length - 1;
    const leg = archTruss(S, W, lp, [1, 0, 0], (u) => mix(AW, 3.2, u), (u) => mix(archH(cut) * 0.85, 2.6, u), AR, WHITE, W.team, use);
    use(WHITE); B.bar(tr.D[k], leg.D[0], AR, 6);
    // A pinned shoe on the pier's cap.
    const foot = lerp(lp[n], leg.D[n], 0.5), G = S0.T.frame([foot[0], foot[1], 0], e > 0 ? PI / 2 : -PI / 2);
    S0.use(IRON);
    for (const s of [-1, 1]) G.box(s * 2.2, s * 3.2, -2.6, 2.4, L.cap - 1, foot[2] + 1.4, { rear: true, bot: false, bevel: 0.3 });
    S0.use(GALV); G.bar([-3.8, 0, foot[2]], [3.8, 0, foot[2]], 1.3, 10);
  }

  // Roof.
  const RL = 80, NB = 14, BW = (2 * RL) / NB;
  const front = (y) => archX(y) + 2.5;
  const rear = (y) => HW + 62 - 10 * smooth(45, RL, Math.abs(y));
  const zF = (y) => 68 - 10.5 * Math.pow(Math.abs(y) / RL, 2);
  const zB = (y) => 70 - 4 * Math.pow(Math.abs(y) / RL, 2);
  const R = (y, u, dz = 0) => Q(mix(front(y), rear(y), u), y, mix(zF(y), zB(y), u) + 1.8 * Math.sin(u * PI) + dz);
  const depth = (u) => 1.0 + 3.0 * Math.pow(Math.sin(Math.min(1, u * 0.8 + 0.06) * PI * 0.92), 1.3);
  const US = [0, 0.14, 0.3, 0.44, 0.58, 0.72, 0.86, 1];
  const sky = [[0.72, 0.76, 0.8], K.cushion, { extra: 1 }], sky2 = [[0.6, 0.64, 0.7], K.cushion, { extra: 0.7 }];
  const skyTop = [[0.6, 0.64, 0.68], K.cushion, { extra: 0.5 }];
  const deckA = [[0.66, 0.67, 0.69], K.decking, { glow: 0.12 }];
  for (let b = 0; b < NB; b++) {
    const y0 = -RL + b * BW, y1 = y0 + BW;
    const row = (u, dz = 0) => [0, 0.5, 1].map((f) => R(mix(y0, y1, f), u, dz));
    for (let k = 0; k + 1 < US.length; k++) {
      const uv = (j, i) => [y0 + i * BW * 0.5, US[k + j] * 44];
      // One solid strip carries the catwalk; the rest is glazed cushion.
      const clear = k !== 2;
      use(clear ? (b % 2 ? sky : sky2) : deckA);
      B.sheet([row(US[k]), row(US[k + 1])], DOWN, { uv });
      use(clear ? skyTop : ROOF);
      B.sheet([row(US[k], 0.5), row(US[k + 1], 0.5)], UP, { uv });
    }
    for (let i = 0; i < 2; i++) {
      const a = mix(y0, y1, i / 2), c = mix(y0, y1, i / 2 + 0.5), inn = [-side, 0, 0];
      const o = (y, dx, dz) => add(R(y, 0, dz), [side * dx, 0, 0]);
      use(W.team); B.face(o(a, -0.4, -0.8), o(c, -0.4, -0.8), o(c, -0.4, 0.6), o(a, -0.4, 0.6), inn);
      use(WHITE); B.face(o(a, -0.4, 0.6), o(c, -0.4, 0.6), o(c, 0.3, 1.2), o(a, 0.3, 1.2), [-side, 0, 1]);
      B.face(o(a, 0.3, 1.2), o(c, 0.3, 1.2), o(c, 1.6, 0.5), o(a, 1.6, 0.5), UP);
      use(P.accent); B.face(o(a, -0.4, -0.8), o(c, -0.4, -0.8), o(c, 0, -1.3), o(a, 0, -1.3), [-side, 0, -1]);
      use(IRON); B.face(o(a, 0, -1.3), o(c, 0, -1.3), o(c, 1.8, -1.3), o(a, 1.8, -1.3), DOWN);
      B.face(o(a, 1.8, -1.3), o(c, 1.8, -1.3), o(c, 1.8, 0.1), o(a, 1.8, 0.1), [side, 0, 0]);
      use(IRON2); B.face(R(a, 1, -1.5), R(c, 1, -1.5), R(c, 1, 0.6), R(a, 1, 0.6), [side, 0, 0]);
    }
    use(GALV);
    for (let k = 1; k < US.length - 1; k++) B.bar(R(y0, US[k], -0.35), R(y1, US[k], -0.35), 0.22, 4);
    use(GALV);
    if (b % 4 === 1 || b === NB - 2) for (const [p, q] of [[0, 2], [2, 4], [4, 6]]) W.brace(R(y0, US[p] + 0.02, -0.7), R(y1, US[p] + 0.02, -0.7), R(y1, US[q], -0.7), R(y0, US[q], -0.7), 0.11);
  }
  for (let b = 0; b <= NB; b++) {
    const y = -RL + b * BW, n = 10, hi = [], lo = [];
    const endT_ = b === 0 || b === NB;
    for (let k = 0; k <= n; k++) { const u = mix(0.045, 1, k / n); hi.push(R(y, u, -0.4)); lo.push(R(y, u, -0.4 - depth(u) * (endT_ ? 1.25 : 1))); }
    use(endT_ ? W.team : PALE);
    W.web(hi, lo, endT_ ? 0.5 : 0.4, endT_ ? 0.24 : 0.19);
    // Hangers up to the arch, in pairs.
    const top = Q(archX(y), y, archZ(y) - archH(y));
    use(GALV);
    B.bar(top, R(y, 0.03, 0.5), 0.2, 4);
    if (b % 2 === 0) B.bar(top, R(y, 0.32, 0.5), 0.17, 4);
    use(IRON); B.bar(add(top, UP, 1), add(top, DOWN, 1), 0.95, 6);
    // Back columns and knee braces.
    use(GALV);
    const cx = rear(y) - 1;
    B.beam(Q(cx, y, 20), R(y, 0.98, -0.4 - depth(0.98) * 0.8), 1.2, 1.5);
    B.bar(Q(cx, y, zB(y) - 9), R(y, 0.8, -0.4 - depth(0.8)), 0.4, 5);
    if (endT_) {
      use(WHITE);
      for (let k = 0; k + 1 < US.length; k++) B.face(R(y, US[k]), R(y, US[k + 1]), R(y, US[k + 1], 0.5), R(y, US[k], 0.5), [0, Math.sign(y), 0]);
    }
  }
  for (const u of [0.3, 0.72]) {
    const hi = [], lo = [], n = NB * 3;
    for (let k = 0; k <= n; k++) { const y = mix(-RL, RL, k / n); hi.push(R(y, u, -0.5)); lo.push(R(y, u, -depth(u))); }
    use(GALV); W.web(hi, lo, 0.22, 0.12, false);
  }
  const walkAt = (u, drop) => {
    const n = NB * 2, a = [], c = [], a2 = [], c2 = [];
    for (let k = 0; k <= n; k++) {
      const y = mix(-RL + 3, RL - 3, k / n), p = R(y, u, -drop);
      a.push(add(p, [-side * 0.9, 0, 0])); c.push(add(p, [side * 0.9, 0, 0]));
      a2.push(add(p, [-side * 0.9, 0, -0.45])); c2.push(add(p, [side * 0.9, 0, -0.45]));
    }
    use(GRATE); B.sheet([a2, c2], DOWN); B.sheet([a, c], UP);
    use(IRON); B.sheet([a2, a], [-side, 0, 0]); B.sheet([c2, c], [side, 0, 0]);
    use(IRON);
    for (let k = 0; k < n; k++) {
      S.rail(a[k], a[k + 1], 1.2, 1, k * 6, 0.6);
      if (k % 2 === 1) { W.strut(a[k], add(a[k], UP, drop), 0.09); W.strut(c[k], add(c[k], UP, drop), 0.09); }
    }
    return (y) => R(y, u, -drop);
  };
  const cw = walkAt(0.1, 3.6), cw2 = walkAt(0.36, depth(0.36) + 0.6);
  const bankY = [0, 1, 2, 3].map((i) => ({ i, p: bankAt(i, 22).p })).filter(({ p }) => (p[0] > CENTER_X) === !west).map(({ i, p }) => ({ i, y: p[1] - MID_Y }));
  for (let b = 0; b < NB * 2; b++) {
    const y = -RL + (b + 0.5) * (BW / 2);
    if (Math.abs(y) > RL - 5 || bankY.some((q) => Math.abs(q.y - y) < 10)) continue;
    const p = cw(y), x = Math.abs(p[0] - CENTER_X);
    S0.lampBank(F, fx(y), x - 1.5, p[2] - 2.0, 4.2, 1.3, { power: 0.35, cols: 4, rows: 1 });
  }
  for (const { i, y } of bankY) {
    const p = cw(y), x = Math.abs(p[0] - CENTER_X) - 2.4, z = Math.max(52, p[2] - 3.4);
    const G = S0.mainBank(i, Q(x, y, z), { w: 13, h: 4.2 });
    use(IRON);
    for (const s of [-4.5, 4.5]) { G.bar([s, 0.9, z + 1.5], [s, 0.9, zF(y) + 0.5], 0.18, 4); B.bar(G.P(s, 0.9, z - 1.5), Q(x + 6, y - side * s, zF(y) - 2), 0.14, 4); }
    G.box(-7, 7, 0.8, 2.4, z - 2.7, z - 2.35, { rear: true });
    S.rail(G.P(-7, 2.4, z - 2.35), G.P(7, 2.4, z - 2.35), 1.2, 1);
  }
  for (let b = 1; b < NB - 1; b++) {
    const y = -RL + (b + 0.5) * BW, p = cw2(y), x = Math.abs(p[0] - CENTER_X);
    if (b % 3 === 1) { const q = cw(y); S.speakers(F, fx(y), Math.abs(q[0] - CENTER_X) + 3, q[2] - 3, 5.5); }
    else if (Math.abs(y) < 55) for (const o of [-2.5, 2.5]) S.banner(F, fx(y + o), x, p[2] - 0.9, 6.5, b + (o > 0 ? 3 : 0), 0.5);
  }
}

// ---- Stacked decks along a sideline ---------------------------------------------
// Exposed steel under a cantilevered deck: knee braces and cross bracing.
function braces(S, W, D, meet, base) {
  const { B, use } = S;
  D.secs.forEach((s, i) => {
    if (i) {
      use(IRON2);
      B.bar(at(s.a, meet - 0.4, base), at(s.a, D.fd + 2.2, D.under(D.fd + 2.2) - 0.9), 0.3, 5);
      B.bar(at(s.a, D.fd + 1.4, D.under(D.fd + 1.4) - 1.0), at(s.a, meet, D.under(meet) - 1.3), 0.32, 4);
    }
    if (i % 2 === 0 && D.under(meet) - base > 1.8) {
      use(GALV);
      const d = meet - 0.7, top = D.under(meet) - 0.3;
      W.brace(at(s.a, d, base + 0.2), at(s.b, d, base + 0.2), at(s.b, d, top), at(s.a, d, top), 0.14);
    }
  });
}
// A deck whose underside clears `base` at `meet`, with a slim fascia.
const deckAt = (base, meet, { d0, rows, rise, run = 0.86, clear = 1.5, drop = 1.7 }) => tier({ d0, rows, rise, run, z0: base + clear + drop - (meet - d0) * (rise / run) });

// The wall under a deck's overhang: concourse glass between steel posts.
function undercroft(S, D, a, b, meet, base) {
  const { T, use } = S, top = D.under(meet);
  if (top - base < 2) { use(LOUVRE); T.wall(a, b, meet, base, top + 0.05); return; }
  const g1 = Math.min(top, base + 3.4);
  for (const s of bays(a, b, meet, 10)) {
    const e = 0.4 / grow(s.a + 0.01, meet);
    S.arcGlass(s.a + e, s.b - e, meet, base, g1, 2);
    use(IRON); T.block(s.a, s.a + e, meet - 0.5, meet, base, g1, { top: false }); T.block(s.b - e, s.b, meet - 0.5, meet, base, g1, { top: false });
  }
  if (top > g1) { use(LOUVRE); T.wall(a, b, meet, g1, top + 0.05); }
}

// Seats on a podium whose ribbon sits high enough to clear the rail below.
function podium(S, W, t0, t1, z, { d0 = 36, lift = 6.5, rows = 12, rise = 0.62, run = 0.86, rib: rh = 1.9, backH = 2.5, k = 0, ...o } = {}) {
  const { T, use } = S;
  const G = tier({ d0, z0: z + lift, rows, rise, run });
  const secs = S.seating(G, t0, t1, { upper: true, w: 12, portals: 0, ...o });
  const top = G.z0 - G.rise, r0 = top - rh - 0.4;
  use(W.team); T.strip(t0, t1, d0 + 0.6, r0 - 0.6, d0, r0);
  S.band(t0, t1, d0, r0, top, 0.2, 0.12, (a, b, d, p, q) => S.ribbon(a, b, d, p, q, { game: false }));
  // Bays of concourse glass, with a timber-lined concession now and then.
  colonnade(S, t0, t1, d0 + 0.6, z, r0 - 0.6, { bay: 10, pier: 1.0, deep: 0.8, head: 0.5, m: SILVER, fill: (a, b, d, p, q, i) => {
    if ((i + k) % 3 === 1) arcSign(S, a, b, d, p, q, "sign", [SIGN.concessions, SIGN.club, SIGN.lounge][(i + k) % 3], { m: TIMBER, mode: M.lit, gain: 1.1, pad: 0.6 });
    else S.arcGlass(a, b, d, p, q, 2);
  } });
  S.arcRail(t0, t1, d0 + 0.15, top, 1.2, 1);
  if (backH > 0) parapet(S, t0, t1, G.dEnd, G.zEnd, G.zEnd + backH, W.darkClad, IRON2);
  for (const [t, dir] of [[t0, -1], [t1, 1]]) {
    S.cheekWall(G, t, dir, { foot: r0 - 0.6, m: W.teamClad });
    use(W.teamClad); T.sideBox(t, dir, d0 + 1.4, G.dEnd, z, r0 - 0.6);
  }
  return { G, secs };
}

// A lounge let into a deck in place of one section: a few rows in front,
// a terrace of standing fans, and a glazed room under a canopy behind.
function lounge(S, W, G, s, { front = 4, room = 4.2, name = SIGN.lounge, roof = true } = {}) {
  const { T, B, P, use } = S, { a, b } = s, g = grow((a + b) / 2, G.d(front)), e = 0.5 / g;
  const F0 = tier({ d0: G.d0, z0: G.z0, rows: front, rise: G.rise, run: G.run });
  S.seating(F0, a, b, { upper: true, w: 40, portals: 0, seatC: P.clubSeat });
  const d0 = G.d(front), zf = G.z(front), d1 = G.dEnd, zt = G.z(G.rows), dr = d1 - room;
  use(P.floor); T.deck(a, b, d0, dr, zf);
  // Retaining walls against the seats either side.
  for (const [t, dir] of [[a, 1], [b, -1]]) {
    const [p, q] = dir > 0 ? [t, t + e] : [t - e, t];
    use(P.concL); T.side(t + dir * e, dir, [[d0, zf], [d1, zf], [d1, zt + 1], [d0, zf + 1]], 5);
    T.sweep(p, q, d0, zf + 1, d1, zt + 1, UP); T.wall(p, q, d0, zf, zf + 1);
    T.side(t, -dir, [[d0, zf - 0.5], [d1, zt - 0.5], [d1, zt + 1], [d0, zf + 1]]);
  }
  S.arcRail(a + e, b - e, d0 + 0.2, zf, 1.1, 2);
  S.standArc(a + e, b - e, d0 + 0.8, dr - 0.6, zf, { gap: 0.95, rows: 3, upper: true });
  // The room.
  const zh = Math.max(zt, zf + 4.2);
  colonnade(S, a + e, b - e, dr, zf, zh, { bay: 6, pier: 0.8, deep: 0.7, head: 1.5, m: TIMBER, kind: 0 });
  const w = runAt(a, b, dr), sw = Math.min(w - 3, 5.2) / g / 2, c = (a + b) / 2;
  use(IRON); T.block(c - sw - 0.3 / g, c + sw + 0.3 / g, dr - 0.6, dr, zh - 1.8, zh - 0.2, { front: false, bot: true });
  arcSign(S, c - sw - 0.3 / g, c + sw + 0.3 / g, dr - 0.6, zh - 1.8, zh - 0.2, "sign", name, { mode: M.lit, gain: 1.2, pad: 0.2 });
  if (roof) {
    const dc = mix(d0, dr, 0.35), zr = zh + 0.5;
    use(SOFFIT); T.sweep(a, b, dc, zr + 0.5, d1, zh, DOWN);
    use(WHITE); T.sweep(a, b, dc, zr + 1.0, d1, zh + 0.5, UP); T.rear(a, b, d1, zh, zh + 0.5);
    use(W.team); T.wall(a, b, dc, zr + 0.5, zr + 1.0);
    for (const [t, dir] of [[a, -1], [b, 1]]) T.side(t, dir, [[dc, zr + 0.5], [d1, zh], [d1, zh + 0.5], [dc, zr + 1.0]]);
    use(PALE);
    for (const t of [a + 2 * e, b - 2 * e]) B.bar(at(t, dc + 1, zf), at(t, dc + 1, zr + 0.4), 0.16, 5);
  } else { use(P.floor); T.deck(a + e, b - e, dr, d1, zh); }
}

// A glazed press box standing in the deck at midfield.
function pressBox(S, W, G, a, b, { floors = 2, fh = 4.0 } = {}) {
  const { T, P, use } = S, d0 = G.d(2), zf = G.z(2);
  S.seating(tier({ d0: G.d0, z0: G.z0, rows: 2, rise: G.rise, run: G.run }), a, b, { upper: true, w: 40, portals: 0, seatC: P.clubSeat });
  use(P.floor); T.deck(a, b, d0, d0 + 1.6, zf);
  const top = S.suites(a, b, d0 + 1.6, zf, { floors, fh, lip: 1.2, slab: WHITE, pier: IRON, ceil: SOFFIT, bay: 6, kind: 0, accent: P.trim, railStyle: 2 });
  const back = Math.max(G.dEnd, d0 + 8), zt = Math.max(top, G.z(G.rows));
  if (zt > top) { use(W.darkClad); T.wall(a, b, d0 + 1.6, top, zt); }
  use(WHITE); T.block(a - 0.4, b + 0.4, d0 - 0.6, back, zt, zt + 0.8, { bot: true, back: true });
  use(P.accent); T.block(a - 0.4, b + 0.4, d0 - 0.9, d0 - 0.6, zt + 0.25, zt + 0.55);
  for (const [t, dir] of [[a, -1], [b, 1]]) { use(TIMBER); T.sideBox(t, dir, d0 + 0.4, back, zf - 1, zt, 5); }
  const c = (a + b) / 2, g = grow(c, d0);
  use(IRON); T.block(c - 4 / g, c + 4 / g, d0 - 0.4, d0 + 1, zt + 0.8, zt + 3.2, { front: false, back: true });
  arcSign(S, c - 4 / g, c + 4 / g, d0 - 0.4, zt + 0.8, zt + 3.2, "sign", SIGN.press, { mode: M.lit, gain: 1.2, pad: 0.3 });
  return zt + 0.8;
}

// Suites on a plinth behind a podium, closed at both ends.
function gallery(S, W, G, t0, t1, { floors = 2, fh = 4.3, lift = 1.4, deep = 6, foot = 0 } = {}) {
  const { T, P, use } = S, d = G.dEnd + 1.4, z0 = walk(S, G, t0, t1, d), zp = z0 + lift;
  use(W.darkClad); T.wall(t0, t1, d - 1.3, z0, zp); use(P.floor); T.deck(t0, t1, d - 1.3, d, zp);
  const top = S.suites(t0, t1, d, zp, { floors, fh, lip: 1.3, slab: SILVER, pier: IRON, ceil: SOFFIT, people: true, accent: P.trim, bay: 8, railStyle: 1 });
  use(P.floor); T.deck(t0, t1, d, d + deep, top);
  use(CLAD); T.rear(t0, t1, d + deep, foot, top);
  for (const [t, dir] of [[t0, -1], [t1, 1]]) T.sideBox(t, dir, d - 1.3, d + deep, foot, top);
  return { d, top, back: d + deep };
}

// Suites along a sideline, broken into runs by solid bays of timber and
// lit lattice that carry a sign.
function suiteRun(S, W, c, a, b, d, z, o) {
  const { T, use } = S, cuts = [-50, -22, 22, 50].map((x) => c + x), hw = 3.2;
  let t = a, top = z, i = 0;
  for (const m of [...cuts, null]) {
    const e = m === null ? b : m - hw;
    top = S.suites(t, e, d, z, o);
    if (m === null) break;
    const f = d - o.lip - 0.4;
    use(TIMBER); T.block(m - hw, m + hw, f, d + 1, z, top - 0.2, { front: false });
    const zm = z + (top - z) / 2;
    arcSign(S, m - hw, m + hw, f, zm - 1.2, zm + 1.2, "sign", [SIGN.suites, SIGN.club, SIGN.lounge, SIGN.deck][i++], { m: IRON, mode: M.lit, gain: 1.2, pad: 0.5 });
    use(TIMBER); T.wall(m - hw, m + hw, f, z, zm - 1.2);
    use(W.lattice); T.wall(m - hw, m + hw, f, zm + 1.2, top - 0.2);
    t = m + hw;
  }
  return top;
}

function stand(S, W, c, reach, reach2, cD, z1, west) {
  const { B, T, P, use } = S;
  const [a, b] = sideSpan(c, reach), [a2, b2] = sideSpan(c, reach2);
  const meet = cD + 2, drop = 1.8;
  use(P.floor); T.deck(a, b, cD, meet, z1);
  const C = deckAt(z1, meet, { d0: 28, rows: 13, rise: 0.66, clear: 2.6, drop });
  const common = { lipM: W.team, cheek: SILVER, soffit: SOFFIT, flankM: CLAD, underM: LOUVRE, w: 14, drop, backH: 0, railStyle: 1 };
  // Lounges break up the club deck, one toward each 20.
  const isLounge = (s) => !s.curved && (s.k === 1 || s.k === s.n - 2);
  const doors = (G, p, q, r, pick) => { for (const s of bays(p, q, G.d(G.rows / 2), 14)) if (pick(s)) S.portal(G, (s.a + s.b) / 2, r, { label: s.k + s.leg }); };
  doors(C, a, b, 3, (s) => (s.curved ? s.k === 1 : s.k === 3));
  const D1 = S.upperDeck(C, a, b, { ...common, meet, portals: 0, skip: isLounge, club: (s) => !s.curved && s.k > 1 && s.k < s.n - 2, tint: (s) => (s.curved && s.k % 2 ? P.seat2 : null) });
  for (const s of D1.secs) if (isLounge(s)) lounge(S, W, C, s, { front: 4, room: 3.4, name: s.k === 1 ? SIGN.club : SIGN.lounge });
  undercroft(S, D1, a, b, meet, z1);
  braces(S, W, D1, meet, z1);
  const td = C.dEnd + 1.6, zc = walk(S, C, a, b, td);
  for (const [e, dir] of [[a, -1], [b, 1]]) { const t = e - (dir * 0.3) / grow(e - dir * 0.1, 40); use(CLAD); T.side(t, dir, [[meet, z1 - 4], [td + 0.6, z1 - 4], [td + 0.6, D1.under(C.dEnd)], [meet, D1.under(meet)]]); T.sideBox(t, dir, C.dEnd, td + 0.6, D1.under(C.dEnd), zc); }

  // Shoulders beyond the upper deck: more seats sweeping down to the corner.
  for (const [p, q, outer] of [[a, a2, a], [b2, b, b]]) {
    const H = tier({ d0: td, z0: zc + 0.6, rows: 16, rise: 0.66, run: 0.86, cheek: W.teamClad });
    const secs = S.seating(H, p, q, { upper: true, w: 11, portals: 0, rowsAt: (t) => mix(6, 15, Math.abs(t - outer) / (q - p)) });
    const rim = flowRim(S, H, secs, { h: 3.4, m: W.darkClad, cap: WHITE, stripe: W.team2, soft: 5, rear: CLAD });
    S.cheekWall(H, outer, outer === a ? -1 : 1, { r1: secs[outer === a ? 0 : secs.length - 1].rows, foot: z1 - 4, m: W.teamClad });
    for (const s of secs) { const t = (s.a + s.b) / 2; S.flag(at(t, rim.dAt(t) + 0.4, rim.zAt(t)), { pole: 7, len: 3.4, tall: 2.2 }); }
  }

  // Mezzanine suites on a plinth, so that they show over the club deck.
  const zp = zc + 1.8;
  use(W.darkClad); T.wall(a2, b2, td - 1.2, zc, zp); use(P.floor); T.deck(a2, b2, td - 1.2, td, zp);
  const z2 = S.suites(a2, b2, td, zp, { floors: 1, fh: 5.0, lip: 1.2, slab: SILVER, pier: IRON, ceil: SOFFIT, people: true, accent: P.trim, bay: 9, railStyle: 1 });
  // Timber piers break up the run of glass.
  bays(a2, b2, td, 27).forEach((s, i) => {
    if (!i) return;
    const w = 1.1 / grow(s.a + 0.01, td);
    use(TIMBER); T.block(s.a - w, s.a + w, td - 1.7, td - 0.6, zc, z2 - 1.2, { cell: 6 });
    use(W.team2); T.block(s.a - w * 0.3, s.a + w * 0.3, td - 2.2, td - 1.7, zc + 0.5, z2 - 1.5, { cell: 6 });
  });
  // The upper deck oversails the suites, its soffit clear of their slab.
  const meet2 = td + 0.6, drop2 = 1.6;
  use(P.floor); T.deck(a2, b2, td, meet2, z2);
  const U = deckAt(z2, meet2, { d0: td - 2.2, rows: 16, rise: 0.7, run: 0.84, clear: 2.9, drop: drop2 });
  U.cheek = SILVER; U.cheekUp = 1.0;
  const hl = (b2 - a2) / 2;
  // A press box at midfield on the west side, a party deck on the east.
  const isMid = (s) => !s.curved && s.k === (s.n >> 1);
  const isEnd = (s) => !s.curved && (s.k === 1 || s.k === s.n - 2);
  doors(U, a2, b2, 5, (s) => !s.curved && (s.k === 2 || s.k === 4));
  const D2 = S.upperDeck(U, a2, b2, { ...common, drop: drop2, meet: meet2, portals: 0, skip: (s) => isMid(s) || isEnd(s),
    rowsAt: (t) => mix(16, 10, smooth(0.62, 1, Math.abs(t - c) / hl)), tint: (s) => (s.k % 2 ? P.seat2 : null) });
  for (const s of D2.secs) {
    if (isMid(s)) { if (west) pressBox(S, W, U, s.a, s.b); else lounge(S, W, U, s, { front: 5, room: 4, name: SIGN.deck }); }
    else if (isEnd(s)) lounge(S, W, U, s, { front: 6, room: 3.6, name: SIGN.concessions, roof: false });
  }
  use([[0.3, 0.31, 0.33], K.slat]); T.wall(a2, b2, meet2, z2, D2.under(meet2) + 0.05);
  const rim = flowRim(S, U, D2.secs, { h: 2.6, m: W.darkClad, cap: WHITE, stripe: W.team2, soft: 8, rear: CLAD, band: 0.8 });
  for (const [t, dir] of [[a2, -1], [b2, 1]]) {
    const dE = rim.dAt(t) + 0.8;
    use(CLAD); T.sideBox(t, dir, td - 1.2, meet2, 0, z2);
    T.side(t, dir, [[meet2, 0], [dE, 0], [dE, D2.under(dE)], [meet2, D2.under(meet2)]], 8);
    // A raking blade finishes the deck's end.
    rib(S, t + (dir * 1.6) / grow(t - dir * 0.1, td), [[U.d0 - 1.2, zc], [U.d0 - 1.6, U.z0 + 1], [U.d0 + 2, U.z0 + 5], [dE, rim.zAt(t) + 2.5]], { w: 1.4, h: (u) => mix(2.2, 1.2, u), m: WHITE, mats: { low: W.team, high: W.team }, n: 5 });
    use(GALV);
    for (const f of [0.3, 0.7]) { const d = mix(td, dE, f), o = t + (dir * 1.6) / grow(t - dir * 0.1, td); B.bar(at(o, d, zc), at(o, d, mix(U.z0 + 5, rim.zAt(t) + 2.5, (d - U.d0 - 2) / (dE - U.d0 - 2))), 0.4, 5); }
  }
  // An open frame behind the last row, so that daylight comes through.
  const bs = bays(a2, b2, U.dEnd + 1, 16);
  bs.forEach((s, i) => {
    const t = (s.a + s.b) / 2, d = rim.dAt(t) + 1.6, zb = rim.zAt(t);
    if (i % 2 === 0 && Math.abs(t - c) < 46) {
      const F = T.frameAt(t, d);
      S.banner(F, 0, 0, zb + 6.2, 5, i, 0);
      use(PALE); F.bar([-1.5, 0.3, zb - 2], [-1.5, 0.3, zb + 6.4], 0.12, 4); F.bar([-1.5, 0.3, zb + 6.3], [1.4, 0, zb + 6.3], 0.08, 4);
    }
  });
  return { C, D1, zc };
}

// The pier in each corner that takes the foot of an arch: glazed floors
// facing the field between the side stand and the end deck.
function cornerPier(S, W, t, dir, z, gap) {
  const { T, P, use } = S, d0 = 33, d1 = 60, g = grow(t + dir, 45), w = gap;
  const [a, b] = dir < 0 ? [t - w, t] : [t, t + w], c = (a + b) / 2;
  const zf = z + 17, cap = 44, dc = 47;
  // Lower block with a sign over glass.
  const pa = at(a, d0), pb = at(b, d0), hw = Math.hypot(pa[0] - pb[0], pa[1] - pb[1]) / 2;
  const F = T.frameAt(c, d0);
  for (const [e, s] of [[a, -1], [b, 1]]) { use(TIMBER); T.side(e, s, [[d0, z], [d1, z], [d1, cap], [dc - 6, cap], [d0, zf]], 6); }
  use(W.team); T.sweep(a, b, d0, zf, dc - 6, cap, UP);
  use(P.concL); T.deck(a, b, dc - 6, d1, cap);
  use(CLAD); T.rear(a, b, d1, 0, cap);
  use(SILVER);
  F.opening(-hw, hw, z, z + 5.5, -hw + 0.7, hw - 0.7, z + 0.6, z + 4.9, 0, 0.6, S.pane(F, 2));
  const sh = zf - z - 5.5 - 1.6, sw = Math.min(hw * 2 - 1.4, sh * aspect("wing")), hh = sw / aspect("wing");
  use(W.team);
  F.opening(-hw, hw, z + 5.5, zf, -sw / 2, sw / 2, zf - 0.8 - hh, zf - 0.8, 0, 0.3, S.sign(F, "wing", 2 + (dir > 0 ? 1 : 0), M.video, 0.95));
  use(WHITE);
  for (const s of [-1, 1]) F.box(s * (hw - 0.5), s * (hw + 0.1), -0.8, 0.2, z, zf + 0.4, { bot: false });
  F.box(-hw - 0.3, hw + 0.3, -1.1, 0.6, zf, zf + 0.7);
  return { top: at(c, dc, cap + 4.5), cap };
}

// ---- North: the glazed end wall and the board's gantry ---------------------------
// Cells that fill a ribbon `w` long and `h` high without squeezing it.
const ribbonCells = (S, F, w, h, i = 0) => ribbonRun(w / (h * 16), () => i++, () => i++).map(({ share, uv }) => [share * w, (x0, x1, y, z0, z1) => F.card(S.signs, x0, x1, y, z0, z1, uv, S.ex(M.ribbon, 0.95, S.rnd()))]);

// The base under a main board: one continuous apron that holds the live
// strip between two signs, over a colonnade of lit bays.
function plinth(S, W, F, E, z, half, k = 0, { y = 0.2, back = 9 } = {}) {
  const { use, P } = S, w = 26, h = w / 8, sw = half - w / 2 - 0.9, sh = Math.min(h, sw / 4);
  const side = (i) => [sw, (x0, x1, yy, z0, z1) => {
    const c = (x0 + x1) / 2, m = (z0 + z1) / 2;
    use(P.dark); F.opening(x0, x1, z0, z1, c - sh * 2, c + sh * 2, m - sh / 2, m + sh / 2, yy, 0, S.sign(F, "sign", i, M.lit, 1.2));
  }];
  const zs = E.z0 - 0.45 - h;
  const A = S.housing(F, 0, y - 0.8, 3, zs, h, [side(SIGN.home), [w, S.board(F, "strip")], side(k ? SIGN.visitors : SIGN.club)], { lip: 0.35, gap: 0.5, deep: 0.25, body: W.team });
  use(P.accent); F.box(-half + 0.5, half - 0.5, y - 0.6, y + 1, A.z0 - 0.35, A.z0);
  // Colonnade.
  const top = A.z0 - 0.35, n = Math.max(3, Math.round((2 * half) / 7.5)), bw = (2 * half) / n, yb = y + 0.6;
  use(IRON); F.box(-half, half, yb, back, z, top, { front: false, bot: false, rear: true });
  for (let i = 0; i < n; i++) {
    const x0 = -half + i * bw, x1 = x0 + bw, mid = Math.min(i, n - 1 - i);
    use(SILVER);
    const fill = mid % 3 === 1 ? S.solid(F, TIMBER) : mid % 3 === 2 ? S.solid(F, W.lattice) : S.pane(F, 2);
    F.opening(x0, x1, z, top, x0 + 0.6, x1 - 0.6, z + 0.5, top - 0.7, yb, 0.9, fill);
    if (i) { use(WHITE); F.box(x0 - 0.35, x0 + 0.35, yb - 0.9, yb, z, top - 0.2, { bot: false }); }
  }
  return A;
}

// A slim upright lattice tower that keeps to its own slot beside a board.
function tower(S, W, F, x, y, z, top, { w = 1.5, d = 2.2, m = W.team, webM = GALV } = {}) {
  const { B, use } = S, n = Math.round((top - z) / 3.6);
  const cs = [[-1, -1], [1, -1], [1, 1], [-1, 1]], col = (k, i, j) => F.P(x + i * w, y + j * d, mix(z, top, k / n));
  use(m);
  for (const [i, j] of cs) B.beam(col(0, i, j), col(n, i, j), 0.8, 0.8, { caps: true });
  use(webM);
  for (let k = 0; k < n; k++) for (let q = 0; q < 4; q++) {
    const [i, j] = cs[q], [i2, j2] = cs[(q + 1) % 4];
    W.strut(col(k + 1, i, j), col(k + 1, i2, j2), 0.16);
    if (q === 2) W.strut(col(k, i, j), col(k + 1, i2, j2), 0.13);
    else W.brace(col(k, i, j), col(k, i2, j2), col(k + 1, i2, j2), col(k + 1, i, j), 0.13);
  }
  use(S.P.concL); F.box(x - w - 0.8, x + w + 0.8, y - d - 0.8, y + d + 0.8, z, z + 2.2, { bot: false, rear: true, bevel: 0.3 });
}

function north(S, W, z, a, b) {
  const { B, P, use } = S;
  const R = S.mainScreen(1, { lip: 0.8, body: IRON, thick: 4 });
  const F = R.F, E = bezel(S, R, { m: P.trim, line: P.accent, out: 0.9 });

  // One great arch over a bowed wall of glass.
  const half = 68, spring = 30, crownZ = 79.5;
  const wy = (x) => 19 - 17 * (x / half) ** 2;
  const wallZ = (x) => spring + (crownZ - spring) * Math.pow(Math.max(0, 1 - (Math.min(Math.abs(x), half) / half) ** 2), 0.62);
  const nb = 20, bw = (2 * half) / nb;
  const reachX = (zz) => { let xm = 0; for (let x = 0; x <= half; x += 0.25) if (wallZ(x) >= zz) xm = x; return xm; };
  const FH = 4.5, lvl = (f) => z + f * FH;
  for (let k = 0; k < nb; k++) {
    const x0 = -half + k * bw, x1 = x0 + bw, y0 = wy(x0), y1 = wy(x1);
    const G = F.turn(x0, y0, Math.atan2(y1 - y0, bw)), L = Math.hypot(bw, y1 - y0);
    const t0 = wallZ(x0), t1 = wallZ(x1), lo = Math.min(t0, t1), sd = S.rnd() * 100;
    const mid = Math.min(k, nb - 1 - k);
    const pane = (za, za1, kind) => {
      if (kind === 1 || kind === 3) S.glass.quad(G.P(0, 0, za), G.P(L, 0, za), G.P(L, 0, za1), G.P(0, 0, za1), [k * L, za, (k + 1) * L, za1], [L, za1 - za, sd, kind], [1, 0, 1, 0]);
      else S.pane(G, kind)(0, L, 0, za, za1);
    };
    const bar = (za, zb, m = IRON) => { use(m); G.front(0, L, 0, za, zb); };
    const ledge = (zz, m, rail) => {
      use(m); G.box(0, L, -2.6, 0, zz - 0.6, zz, { sides: false });
      if (rail) S.rail(G.P(0, -2.5, zz), G.P(L, -2.5, zz), 1.1, 1, k * L, 0.5);
    };
    // What each floor of this bay holds: a run of suites over the stands,
    // lit cores stepping up the flanks and open glass between.
    const kindAt = (f) => {
      if (f < 2) return f ? 0 : 2;
      if (f === 5 || f === 6) return 0;
      if (f < 5) return 1;
      if (mid === 4 && f < 10) return 1;
      if (mid === 8 && f < 11) return f % 2 ? 2 : 0;
      if (mid === 3 && f < 9) return f === 7 ? 0 : 2;
      return 3;
    };
    let f = 0;
    while (lvl(f + 1) < lo - 3) {
      const kind = kindAt(f);
      if (kind === 3 || kind === 1) {
        let g = f + 1;
        while (lvl(g + 1) < lo - 3 && kindAt(g) === kind) g++;
        pane(lvl(f), lvl(g), kind);
        f = g; continue;
      }
      pane(lvl(f), lvl(f + 1) - 0.8, kind);
      bar(lvl(f + 1) - 0.8, lvl(f + 1), f === 6 ? W.team : IRON);
      if (f === 5) { ledge(lvl(f), IRON, true); S.standIn(G, 0.5, L - 0.5, -2, -0.6, lvl(f), { gap: 1.6, rows: 1, upper: true }); }
      if (f === 6) ledge(lvl(f + 1) + 0.1, W.team2, false);
      f++;
    }
    const za = lvl(f), h = Math.max(t0, t1) - za;
    S.glass.quad(G.P(0, 0, za), G.P(L, 0, za), G.P(L, 0, t1), G.P(0, 0, t0), [k * L, za, (k + 1) * L, za + h], [L, h, sd, 3], [1, 0, 1, 0]);
    // Back of the wall.
    use(CLAD); G.quad([0, 2.5, 0], [L, 2.5, 0], [L, 2.5, t1 + 1], [0, 2.5, t0 + 1], [0, 1, 0]);
    use(IRON); G.quad([0, 0, t0], [L, 0, t1], [L, 2.5, t1 + 1], [0, 2.5, t0 + 1], [0, 0, 1]);
  }
  // Mullions: fish-bellied trusses, three of them heavier team-painted masts.
  for (let k = 0; k <= nb; k++) {
    const x = -half + k * bw, y = wy(x), t = wallZ(x), n = Math.max(3, Math.round((t - z) / 5)), hi = [], lo = [];
    const big = k === 5 || k === 15 || k === 10;
    for (let j = 0; j <= n; j++) { const zz = mix(z, t, j / n); hi.push(F.P(x, y - 0.5, zz)); lo.push(F.P(x, y - 1 - (big ? 4 : 2.2) * Math.sin((j / n) * PI), zz)); }
    use(big ? W.team : LIT); W.web(hi, lo, big ? 0.55 : 0.3, big ? 0.22 : 0.13, big);
    if (big) { use(P.accent); B.tube(lo.slice(2, n - 1).map((p) => add(p, F.H(0, -1), 0.6)), 0.16, 4); }
  }
  // Transoms and cross bracing.
  for (const zz of [lvl(9), lvl(11)]) {
    const xm = reachX(zz + 1.5), pts = [];
    for (let k = 0; k <= 24; k++) { const x = mix(-xm, xm, k / 24); pts.push(F.P(x, wy(x) - 0.6, zz)); }
    use(LIT); B.tube(pts, 0.3, 5);
  }
  use(GALV);
  for (let k = 0; k < nb; k++) {
    const mid = Math.min(k, nb - 1 - k);
    if (mid !== 2 && mid !== 6) continue;
    const x0 = -half + k * bw, x1 = x0 + bw;
    if (Math.min(wallZ(x0), wallZ(x1)) < lvl(9) + 1.5) continue;
    W.brace(F.P(x0, wy(x0) - 1.2, lvl(7) + 0.4), F.P(x1, wy(x1) - 1.2, lvl(7) + 0.4), F.P(x1, wy(x1) - 1.2, lvl(9)), F.P(x0, wy(x0) - 1.2, lvl(9)), 0.14);
  }
  // The arch over the wall, and a ribbed eave under it.
  const NA = 36, ax = (k) => (half + 1.5) * -Math.cos((k / NA) * PI) * 0.6 + mix(-half - 1.5, half + 1.5, k / NA) * 0.4;
  const ap = Array.from({ length: NA + 1 }, (_, k) => F.P(ax(k), wy(ax(k)) - 5, wallZ(ax(k)) + 3.6));
  const tr = archTruss(S, W, ap, F.H(0, 1), 5.5, (u) => 3.4 + 2.4 * Math.sin(u * PI), 0.85, WHITE, W.team);
  use(P.accent); B.tube(tr.D.slice(4, NA - 3).map((p) => add(p, DOWN, 0.8)), 0.2, 4);
  {
    const xs = Array.from({ length: NA + 1 }, (_, k) => mix(-half, half, k / NA));
    const row = (dy, dz) => xs.map((x) => F.P(x, wy(x) + dy, wallZ(x) + dz));
    use(DECKL); B.sheet([row(0, 0.3), row(-4, 0.6)], DOWN);
    use(ROOF); B.sheet([row(2.5, 1.2), row(-4, 1.4)], UP);
    // A painted band following the arch, with a line of light under it.
    use(W.team); B.sheet([row(-0.8, -2.6), row(-0.8, 0.4)], F.H(0, -1));
    use(P.accent); B.sheet([row(-0.8, -3.1), row(-0.8, -2.6)], F.H(0, -1));
    use(IRON2);
    for (let k = 1; k < nb; k++) { const x = -half + k * bw; F.beam([x, wy(x), wallZ(x) - 3], [x, wy(x) - 5, wallZ(x)], 0.4, 0.6); }
  }
  // Banners hung in the crown.
  for (let k = 0; k < 6; k++) { const x = mix(-17, 17, k / 5); S.banner(F, x, wy(x) - 4, wallZ(x) - 5, 5.5, k, 3.5); }

  // Abutments where the arch lands.
  for (const s of [-1, 1]) {
    const x = s * half, y = wy(x);
    use(CLAD); F.flank(x, s, y, y + 2.5, 0, spring + 1);
    const G = F.turn(x + s * 0.5, y - 4, -s * 0.4);
    use(P.concL); G.box(-4.5, 4.5, -4.5, 6, 0, spring + 2, { rear: true, bot: false, bevel: 1 });
    // Closes the corner between the wall's end and the side stand.
    const e = s > 0 ? a : b, p0 = F.P(x - s * 2, y + 1, 0), p1 = at(e, 48);
    use(CLAD);
    for (const h of [[-s, -1, 0], [s, 1, 0]]) B.face(p0, [p1[0], p1[1], 0], [p1[0], p1[1], spring + 1], [p0[0], p0[1], spring + 1], h);
    use(W.team); G.box(-5, 5, -5, 6.5, spring + 2, spring + 3.4, { rear: true });
    S.flag(G.P(s * 3, -3, spring + 3.4), { pole: 10, len: 4.5, tall: 3 });
  }

  // Seating either side of the gantry, with suites over it. The towers
  // stand in a slot of their own between the wings and the seats.
  const gx = 34.6, px = 38.4;
  for (const [g0, g1, k] of [[a + 0.3, endT(NORTH, -px, 34), 0], [endT(NORTH, px, 34), b - 0.3, 1]]) {
    const { G } = podium(S, W, g0, g1, z, { d0: 34, lift: 7.4, rows: 11, rise: 0.68, run: 0.84, backH: 0, k, tint: (q) => (q.k % 2 ? P.seat2 : null) });
    const S2 = gallery(S, W, G, g0, g1, { floors: 1, fh: 5, foot: z, deep: 5 });
    S.arcRail(g0, g1, S2.d - 1.1, S2.top, 1.2, 1);
    S.standArc(g0 + 0.3, g1 - 0.3, S2.d - 0.4, S2.d + 2.5, S2.top, { gap: 1.1, rows: 2, upper: true });
    use(W.darkClad); S.T.wall(g0, g1, S2.back, S2.top, S2.top + 1.5);
    use(CLAD); S.T.rear(g0, g1, S2.back + 0.5, S2.top, S2.top + 1.5); S.T.deck(g0, g1, S2.back, S2.back + 0.5, S2.top + 1.5);
    flagRow(S, g0 + 1, g1 - 1, S2.back + 0.25, S2.top + 1.5, 3, { pole: 6, len: 3.2, tall: 2.1 });
  }
  // A low clubhouse behind the gantry.
  house(S, F, -gx - 6, gx + 6, 10.5, 12.5, z, { floors: 3, fh: 4.2, bay: 8, body: IRON2, cap: W.team, kind: 2, sill: 0.6, head: 0.7 });

  // The gantry.
  const top = 56;
  const RB = { ...R, ...E };
  const A = plinth(S, W, F, E, z, E.x1 + 0.2, 0, { back: 10 });
  for (const s of [-1, 1]) {
    const wb = boardWing(S, RB, s, { turn: 0.18, h: 14, i: 0, body: W.team, lip: 0.6, thick: 3, back: 1.4, gap: 0.2 });
    use(P.accent); wb.G.box(wb.x0, wb.x1, -0.3, 0.4, wb.z0 - 0.5, wb.z0);
    use(W.team2); wb.G.box(wb.x0, wb.x1, -0.5, 3, wb.z1, wb.z1 + 0.6);
    // Under each wing: a small board on a timber-clad base.
    const G = wb.G, cx = (wb.x0 + wb.x1) / 2, hw = (wb.x1 - wb.x0) / 2;
    const ab = S.housing(G, cx, 0.3, 3, A.z0 + 0.35 + 0.3, 3.6, [[7.2, S.sign(G, "ad", s > 0 ? 1 : 0)]], { lip: 0.3, deep: 0.25, body: IRON });
    use(TIMBER); G.box(cx - hw + 0.4, cx + hw - 0.4, 1.2, 4.5, z, ab.z0, { bot: false, rear: true });
    use(W.darkClad); G.box(cx - hw + 0.8, cx + hw - 0.8, 1.6, 3.4, ab.z1, wb.z0 - 0.5, { bot: false, top: false, rear: true });
    use(WHITE);
    for (const e of [-1, 1]) G.box(cx + e * (hw - 0.1), cx + e * (hw - 0.7), 0.6, 1.4, z, wb.z0 - 0.5, { bot: false });
    tower(S, W, F, s * gx, 3.2, z, top);
    // Speakers hang over the wings, clear of their faces.
    const sp = G.P(cx, 1, 0), sx = sp[0] - CENTER_X;
    S.speakers(F, sx, 1.6, top - 4.2, 0.8);
    // Ties back to the wall.
    use(IRON2);
    for (const zz of [44, top - 2]) F.beam([s * gx, 5, zz], [s * 34, wy(34) - 1.5, zz + 5], 0.7, 0.9);
    use(IRON);
    for (const q of [0.15, 0.85]) { const p = G.P(wb.out * q, 2, wb.z1); B.bar(p, F.P(p[0] - CENTER_X, 2.4, top - 3.6), 0.18, 4); }
  }
  W.girder(F, -gx - 1.5, gx + 1.5, 1.6, 5, top - 3.4, top, { m: W.team, r: 0.45, webM: GALV });
  crest(S, RB, { w: 40, i: 0, up: 0.3, body: IRON });
  W.catwalk(F, -gx - 1, gx + 1, 2, top + 0.8, { w: 2.2, edge: W.team2 });
  // Floodlights ride the shoulders of the girder.
  for (const s of [-1, 1]) for (const x of [24, 32]) {
    S.lampBank(F, s * x, 0.4, top + 1.2, 6.6, 2.4, { power: 0.6 });
    use(IRON); for (const e of [-2, 2]) F.box(s * x + e - 0.2, s * x + e + 0.2, 1.2, 2, top - 0.5, top + 2.5);
  }
  // Hangers from the arch.
  use(GALV);
  for (const x of [-24, -12, 0, 12, 24]) B.bar(F.P(x, 5, top), F.P(x * 1.1, wy(x * 1.1) - 5, wallZ(x * 1.1) - 1.2), 0.18, 4);
}

// ---- South: a low deck and a wide bridge of boards ---------------------------------
function south(S, W, z, a, b) {
  const { B, P, use } = S;
  const R = S.mainScreen(-1, { lip: 0.8, body: IRON, thick: 4 });
  const F = R.F, E = bezel(S, R, { m: P.trim, line: P.accent, out: 0.9 });
  const gx = 53;
  // Decks either side of the board under a run of suites, and one behind it.
  const i0 = endT(SOUTH, -27, 36), i1 = endT(SOUTH, 27, 36);
  for (const [g0, g1] of [[a + 0.3, i0], [i1, b - 0.3]]) {
    const { G } = podium(S, W, g0, g1, z, { d0: 35, lift: 7.6, rows: 11, rise: 0.66, run: 0.86, backH: 0, k: g0 < i0 ? 2 : 0, tint: (s) => (s.k % 2 ? P.seat2 : null) });
    const S2 = gallery(S, W, G, g0, g1, { floors: 1, fh: 5, foot: z, deep: 8 });
    // A party deck on the roof, with flags and an open steel screen.
    S.arcRail(g0, g1, S2.d - 1.1, S2.top, 1.2, 1);
    S.standArc(g0 + 0.3, g1 - 0.3, S2.d - 0.4, S2.d + 3, S2.top, { gap: 1.1, rows: 3, upper: true });
    const bs = bays(g0, g1, S2.back, 12), dd = S2.back - 0.5, r = S2.top;
    use(W.darkClad); S.T.wall(g0, g1, S2.back, r, r + 2);
    // A pergola of white ribs under one sweeping beam.
    const L = airy(S), zh = (t) => r + 6.5 + 2 * Math.sin(((t - g0) / (g1 - g0)) * PI);
    const posts = [...bs.map((q) => q.a), g1];
    for (const t of posts) rib(L, t, [[dd, r], [dd - 0.2, zh(t) - 2], [dd - 1.5, zh(t)], [S2.d + 1, zh(t) + 0.6]], { w: 0.6, h: (u) => mix(1.2, 0.5, u), m: WHITE, n: 3 });
    girderAlong(L, g0, g1, (t) => [dd - 1.2, zh(t) + 0.2], { w: 1.0, h: 1.0, m: WHITE, mats: { face: W.team }, n: 16 });
    for (const q of bs) { const t = (q.a + q.b) / 2; S.flag(at(t, dd - 1.2, zh(t) + 0.6), { pole: 6, len: 3.6, tall: 2.4 }); }
  }
  podium(S, W, i0 + 0.2, i1 - 0.2, z, { d0: 46, lift: 5, rows: 12, rise: 0.55 });
  // Closes the view through the gaps beside the board.
  use(W.darkClad); S.T.wall(i0 - 1, i1 + 1, 57.5, z, 37.5);
  use(CLAD); S.T.rear(i0 - 1, i1 + 1, 58.2, 0, 37.5); S.T.deck(i0 - 1, i1 + 1, 57.5, 58.2, 37.5);

  // The bridge: a solid deck girder carried on two sculpted pylons, its
  // arms stayed back to them.
  const mx = 24.6, mz = 76, A0 = airy(S);
  const A = plinth(S, W, F, E, z, E.x1 + 0.2, 1, { back: 8 });
  const cr = crest(S, { ...R, ...E }, { w: 40, i: 1, up: 0.3, body: IRON });
  const zd = cr.z1 + 1.3, xs = Array.from({ length: 25 }, (_, k) => mix(-gx, gx, k / 24));
  const lift2 = (x) => 1.2 * smooth(mx, gx, Math.abs(x));
  ribbonBand(A0, F, xs.map((x) => [x, zd + lift2(x)]), { raw: true, y: 3, w: (u) => mix(1.0, 2.2, 1 - smooth(0.25, 0.5, Math.abs(u - 0.5))), deep: 6, m: WHITE, face: WHITE, outer: SOFFIT, edge: W.team, bevel: 0.3 });
  use(P.accent);
  B.tube(xs.slice(1, 24).map((x) => F.P(x, -0.1, zd + lift2(x) - 0.1)), 0.16, 4);
  // An open bow truss rides over the middle of the deck.
  const bow = (x) => { const q = Math.abs(x); return zd + lift2(x) + (q < mx ? 6.5 + 2 * (1 - (q / mx) ** 2) : mix(6.5, 2.2, (q - mx) / (gx - mx))); };
  const hi = xs.map((x) => F.P(x, 4.5, bow(x))), lo = xs.map((x) => F.P(x, 4.5, zd + lift2(x) + 0.8));
  A0.use(WHITE); W.web(hi, lo, 0.45, 0.22);
  for (const s of [-1, 1]) {
    // Pylon: two legs that lean together over the deck.
    const leg = (e) => [[s * mx + e * 1.5, z, 3.4], [s * mx + e * 1.3, 40, 3.4], [s * mx + e * 1.5, zd, 3.4], [s * mx + e * 0.9, zd + 12, 3.4], [s * mx + e * 0.35, mz, 3.4]];
    for (const e of [-1, 1]) ribbonBand(A0, F, leg(e), { w: (u) => mix(1.5, 0.9, u), deep: (u) => mix(4.4, 2.4, u), m: WHITE, face: W.team, n: 5 });
    A0.use(WHITE);
    for (const zz of [A.z0 + 1, 38, cr.z1 - 1, zd + 8, zd + 15]) F.box(s * mx - 1.2, s * mx + 1.2, 2.4, 4.4, zz - 0.5, zz + 0.5, { rear: true });
    A0.use(P.accent); F.box(s * mx - 0.2, s * mx + 0.2, 1.6, 2.2, E.z0 + 1, E.z1 - 1);
    A0.use(WHITE); F.box(s * mx - 1.1, s * mx + 1.1, 1.9, 4.9, mz - 0.4, mz + 1.0, { rear: true, bevel: 0.25 });
    use(P.concL); F.box(s * mx - 2.8, s * mx + 2.8, 0.6, 6.2, z, z + 2.4, { bot: false, rear: true, bevel: 0.3 });
    // Stays.
    A0.use(WHITE);
    [gx - 1.5, gx - 7, gx - 12.5, gx - 18].forEach((x, i) => { for (const y of [1.2, 5.4]) F.bar([s * mx, 3.4 + (y < 3 ? -0.8 : 0.8), mz - 1.5 - i * 2.6], [s * x, y, zd + lift2(x) + 0.6], 0.17, 4); });
    [3, 9, 15].forEach((x, i) => F.bar([s * mx, 4.2, mz - 1.5 - i * 3], [s * x, 4.5, bow(x)], 0.17, 4));
    // Side boards hung from the deck in a framed cradle.
    const hx = s * 39, hb = S.housing(F, hx, 1.2, 4.2, 40.2, 10.5, [[21, S.sign(F, "hero", s > 0 ? 1 : 0)]], { lip: 0.7, body: W.team });
    const rb = S.housing(F, hx, 1.0, 3.6, hb.z0 - 2.1, 1.35, [[21.6, S.sign(F, "ribbon", s > 0 ? 3 : 0, M.ribbon, 0.95)]], { lip: 0.3, body: IRON });
    use(P.accent); F.box(rb.x0 + 0.5, rb.x1 - 0.5, 1.2, 3, rb.z0 - 0.3, rb.z0);
    A0.use(WHITE);
    for (const q of [-9, -3, 3, 9]) F.bar([hx + q, 2.8, hb.z1], [hx + q, 2.8, zd + lift2(hx + q)], 0.25, 5);
    F.box(hb.x0, hb.x1, 0.6, 4.4, hb.z1, hb.z1 + 0.4, { rear: true });
    // A raking fin closes the outer end.
    const ox = s * (Math.abs(hx) + 12.4);
    ribbonBand(A0, F, [[ox - s * 3, rb.z0 - 0.6], [ox, rb.z0 + 2], [ox + s * 0.6, hb.z1 - 2], [ox + s * 0.2, zd + 1]], { y: 2.8, w: (u) => mix(0.6, 1.3, u), deep: 4.2, m: WHITE, face: W.team, n: 4 });
    array(S, F, s * (gx + 4.5), 2.4, zd - 2.5, { n: 8, w: 2.4, hang: 3.2 });
    A0.use(WHITE); F.beam([s * (gx - 1), 3, zd + 1.2], [s * (gx + 6), 3, zd + 1.2], 1.0, 0.8, { caps: true });
    for (const q of [6, 16, 34, 45]) {
      const zl = zd + lift2(q) + 1.5;
      S.lampBank(F, s * q, 0.4, zl, 7.5, 2.0, { power: 0.6, cols: 7, rows: 2 });
      use(IRON); for (const e of [-2.5, 2.5]) F.box(s * q + e - 0.2, s * q + e + 0.2, 1.2, 1.8, zl - 1, zl + 1);
    }
    S.flag(F.P(s * mx, 3.4, mz + 1.0), { pole: 6, len: 4, tall: 2.6 });
  }
}

export function* build(S, v) {
  const { T, P, use } = S;
  const W = works(S);
  const { cD, z } = lowerBowl(S, { tunnel: { style: "chamfer", body: [P.concL[0], K.concrete] }, wall: { cap: IRON2, railStyle: 0, led: true },
    seat: { tint: (s) => (s.curved ? (s.k % 2 ? P.seat2 : null) : (s.leg === 2 || s.leg === 6) && s.k % 2 ? P.seat2 : null) } });
  const reach = 42, reach2 = 26, gap = 7;
  const lands = {};
  yield;
  for (const [c, side] of [[EAST, 1], [WEST, -1]]) {
    const [a, b] = sideSpan(c, reach);
    const z1 = suiteRun(S, W, c, a, b, cD, z, { floors: 2, fh: 4.0, lip: 1.6, slab: SILVER, pier: IRON, ceil: SOFFIT, people: true, railStyle: 1, accent: P.trim });
    for (const [t, dir] of [[a, -1], [b, 1]]) { use(CLAD); T.sideBox(t, dir, cD - 1.6, cD + 2, z, z1); }
    stand(S, W, c, reach, reach2, cD, z1, side < 0);
    yield;
    const g = (gap * 24) / 57.3;
    for (const [t, dir] of [[a, -1], [b, 1]]) { const L = cornerPier(S, W, t, dir, z, g); lands[`${side}${L.top[1] > MID_Y ? 1 : -1}`] = L; }
    sideRoof(S, W, side, (e) => lands[`${side}${e}`]);
    yield;
  }
  for (const [end, c] of [[1, NORTH], [-1, SOUTH]]) {
    const [a0, b0] = endSpan(c, 90 - reach), [a, b] = endSpan(c, 90 - reach - gap);
    plaza(S, a0, b0, cD, 68, z, { rail: -1, fans: false });
    S.arcRail(a0 + 0.2, b0 - 0.2, cD - 3.2, z, 1.1, 1);
    S.standArc(a0 + 0.5, b0 - 0.5, cD - 2.6, cD - 0.5, z, { gap: 1.0, rows: 2, upper: true });
    use(CLAD); T.rear(a0, b0, 68, 0, z);
    (end > 0 ? north : south)(S, W, z, a, b);
    yield;
  }
  backdrop(S, v);
  return { top: 54, depth: 66 };
}
