// Span: a loud, engineered bowl. Two white steel arches run the length of
// the sidelines and carry deep cantilevered roofs over steep stacked
// decks. The north end is a great glazed wall with the board hung in a
// steel gantry; the south end opens to the sky over a low deck and a wide
// bridge of boards.


import { CENTER_X, MID_Y, mix3 } from "../render/shared.js";
import { BOWL, at, EAST, NORTH, WEST, SOUTH, bays, grow, corner, from } from "./bowl.js";
import { K, add, sub, cross, norm, lerp, mix, clamp, smooth, UP, DOWN, outward, along, back } from "./kit.js";
import { tier, bankAt, M, grey, dye } from "./parts.js";
import { hold } from "./dye.js";
import { SIGN } from "./signs.js";
import { PI, sideSpan, endSpan, endT, lowerBowl, walk, plaza, bezel, crest, flagRow, scenery, parapet, sweptRim, boxTruss, girder, house, boardWing, plinth } from "./common.js";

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
    conc: [[0.3, 0.3, 0.3], K.concrete], concD: [[0.15, 0.155, 0.16], K.concrete], concL: [[0.42, 0.42, 0.41], K.concrete],
    riser: [[0.22, 0.22, 0.225], K.concrete],
    steel: [[0.075, 0.08, 0.09], K.steel], clad: [[0.16, 0.17, 0.185], K.decking],
    white: [[0.72, 0.72, 0.7], K.paint, { rough: 0.4 }],
    portal: [[0.12, 0.125, 0.135], K.panel],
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

// ---- Steelwork --------------------------------------------------------------
function works(S) {
  const { B, P, use } = S;
  const team = [P.trim[0], K.paint, { rough: 0.45 }];
  const team2 = [P.trim2[0], K.paint, { rough: 0.45 }];
  const teamClad = [P.trim[0], K.decking];
  const darkClad = [P.trimD[0], K.fins];
  const W = { team, team2, teamClad, darkClad };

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
function archTruss(S, W, path, side, w, h, r, m, webM) {
  const { B, use } = S, n = path.length;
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

function sideRoof(S, W, side) {
  const { B, P } = S;
  const west = side < 0;
  // The west roof lets the sun through to the field.
  const use = west ? (m) => S.use(m, { cast: false }) : S.use;
  const Q = (x, y, z) => [CENTER_X + side * x, MID_Y + y, z];
  const F = S.T.frame([CENTER_X, MID_Y, 0], west ? PI : 0); // x = -side*y, y = outward
  const fx = (y) => -side * y;
  const A = (y) => Q(archX(y), y, archZ(y));

  // The arch: a deep box truss over the span, gathered into lattice legs.
  const cut = 84, N = 36, AW = 6, AR = 0.8;
  const path = Array.from({ length: N + 1 }, (_, k) => A(mix(-cut, cut, k / N)));
  const tr = boxTruss(S, path, AW, (u) => archH(mix(-cut, cut, u)), { m: WHITE, r: AR });
  use(WHITE);
  for (let k = 0; k <= N; k++) { W.strut(tr.L[k], tr.R[k], 0.26); W.strut(tr.L[k], tr.D[k], 0.24); W.strut(tr.R[k], tr.D[k], 0.24); }
  use(P.accent);
  B.tube(tr.D.slice(3, N - 2).map((p) => add(p, DOWN, 0.8)), 0.2, 4);
  for (const e of [-1, 1]) {
    const k = e < 0 ? 0 : N;
    const lp = Array.from({ length: 9 }, (_, j) => A(e * mix(cut, ARCH.len, j / 8)));
    const leg = archTruss(S, W, lp, [1, 0, 0], (u) => mix(AW, 3.4, u), (u) => mix(archH(cut) * 0.85, 3, u), AR, WHITE, W.team);
    use(WHITE); B.bar(tr.D[k], leg.D[0], AR, 6);
    // Abutment: a raked concrete pier with a pinned shoe.
    const fy = e * ARCH.len, foot = lerp(lp[8], leg.D[8], 0.5);
    const G = S.T.frame([foot[0], foot[1], 0], (e > 0 ? PI / 2 : -PI / 2)); // y runs away from midfield
    const zt = foot[2] - 2.5;
    use(P.concL);
    const prof = [[-7, 0], [9, 0], [9, zt - 6], [3, zt], [-4, zt], [-7, zt - 8]];
    for (const s of [-1, 1]) B.poly(prof.map(([y, z]) => G.P(s * 5, y, z)), G.H(s, 0));
    for (let i = 1; i < prof.length; i++) {
      const [y0, z0] = prof[i], [y1, z1] = prof[(i + 1) % prof.length];
      use(i === 3 ? IRON : i === 4 ? W.team : P.concL);
      G.quad([-5, y0, z0], [5, y0, z0], [5, y1, z1], [-5, y1, z1], [0, (y0 + y1) / 2 - 1, (z0 + z1) / 2 - 10], 6);
    }
    use(W.team);
    for (const s of [-1, 1]) G.quad([s * 5.5, -6, zt - 11], [s * 5.5, 8, zt - 9], [s * 5.5, 8, zt - 7], [s * 5.5, -6, zt - 9], [s, 0, 0]);
    use(IRON);
    for (const s of [-1, 1]) G.box(s * 2.6, s * 3.8, -3, 2.5, zt, foot[2] + 1.5, { rear: true, bot: false });
    use(GALV); G.bar([-4.4, 0, foot[2]], [4.4, 0, foot[2]], 1.5, 10);
  }

  // Roof.
  const RL = 80, NB = 14, BW = (2 * RL) / NB;
  const front = (y) => archX(y) + 2.5;
  const rear = (y) => HW + 62 - 10 * smooth(45, RL, Math.abs(y));
  const zF = (y) => 68 - 10.5 * Math.pow(Math.abs(y) / RL, 2);
  const zB = (y) => 66.5 - 3.5 * Math.pow(Math.abs(y) / RL, 2);
  const R = (y, u, dz = 0) => Q(mix(front(y), rear(y), u), y, mix(zF(y), zB(y), u) + 1.8 * Math.sin(u * PI) + dz);
  const depth = (u) => 1.0 + 3.6 * Math.pow(Math.sin(Math.min(1, u * 0.8 + 0.06) * PI * 0.92), 1.3);
  const US = [0, 0.14, 0.3, 0.44, 0.58, 0.72, 0.86, 1];
  const sky = [[0.66, 0.7, 0.75], K.cushion, { extra: 0.9, cast: false }];
  const deckA = [[0.62, 0.63, 0.65], K.decking, { glow: 0.1 }], deckB = [[0.5, 0.51, 0.54], K.decking, { glow: 0.1 }];
  for (let b = 0; b < NB; b++) {
    const y0 = -RL + b * BW, y1 = y0 + BW;
    const row = (u, dz = 0) => [0, 0.5, 1].map((f) => R(mix(y0, y1, f), u, dz));
    for (let k = 0; k + 1 < US.length; k++) {
      const uv = (j, i) => [y0 + i * BW * 0.5, US[k + j] * 44];
      const clear = k < (west ? 3 : 2) || k === 5;
      use(clear ? sky : b % 2 ? deckA : deckB);
      B.sheet([row(US[k]), row(US[k + 1])], DOWN, { uv });
      use(clear ? [[0.6, 0.64, 0.68], K.cushion, { extra: 0.5, cast: false }] : ROOF);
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
    use(IRON2);
    for (let k = 1; k < US.length - 1; k++) B.bar(R(y0, US[k], -0.35), R(y1, US[k], -0.35), 0.22, 4);
    use(IRON);
    if (b % 4 === 1 || b === NB - 2) for (const [p, q] of [[0, 2], [2, 4], [4, 6]]) W.brace(R(y0, US[p] + 0.02, -0.7), R(y1, US[p] + 0.02, -0.7), R(y1, US[q], -0.7), R(y0, US[q], -0.7), 0.11);
  }
  for (let b = 0; b <= NB; b++) {
    const y = -RL + b * BW, n = 10, hi = [], lo = [];
    const endT_ = b === 0 || b === NB;
    for (let k = 0; k <= n; k++) { const u = mix(0.045, 1, k / n); hi.push(R(y, u, -0.4)); lo.push(R(y, u, -0.4 - depth(u) * (endT_ ? 1.25 : 1))); }
    use(endT_ ? W.team : IRON);
    W.web(hi, lo, endT_ ? 0.5 : 0.4, endT_ ? 0.24 : 0.19);
    // Hangers up to the arch, in pairs.
    const top = Q(archX(y), y, archZ(y) - archH(y) * (Math.abs(y) > cut ? 0.8 : 1));
    use(GALV);
    B.bar(top, R(y, 0.03, 0.5), 0.2, 4);
    if (b % 2 === 0) B.bar(top, R(y, 0.32, 0.5), 0.17, 4);
    use(IRON); B.bar(add(top, UP, 1), add(top, DOWN, 1), 0.95, 6);
    // Back columns and knee braces.
    use(IRON2);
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
    use(IRON2); W.web(hi, lo, 0.22, 0.12, false);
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
    S.lampBank(F, fx(y), x - 1.5, p[2] - 2.0, 4.2, 1.3, { power: 0.35, cols: 4, rows: 1 });
  }
  for (const { i, y } of bankY) {
    const p = cw(y), x = Math.abs(p[0] - CENTER_X) - 2.4, z = Math.max(52, p[2] - 3.4);
    const G = S.mainBank(i, Q(x, y, z), { w: 13, h: 4.2 });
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
function podium(S, W, t0, t1, z, { d0 = 36, lift = 6.5, rows = 12, rise = 0.62, run = 0.86, rib = 1.9, backH = 2.5, ...o } = {}) {
  const { T, use } = S;
  const G = tier({ d0, z0: z + lift, rows, rise, run });
  const secs = S.seating(G, t0, t1, { upper: true, w: 12, portals: 0, ...o });
  const top = G.z0 - G.rise, r0 = top - rib - 0.4;
  use(W.team); T.strip(t0, t1, d0 + 0.6, r0 - 0.6, d0, r0);
  S.band(t0, t1, d0, r0, top, 0.2, 0.12, (a, b, d, p, q) => S.ribbon(a, b, d, p, q, { game: false }));
  for (const s of bays(t0, t1, d0, 10)) {
    const e = 0.4 / grow(s.a + 0.01, d0);
    S.arcGlass(s.a + e, s.b - e, d0 + 0.6, z, r0 - 0.6, 2);
    use(IRON); T.wall(s.a, s.a + e, d0 + 0.6, z, r0 - 0.6); T.wall(s.b - e, s.b, d0 + 0.6, z, r0 - 0.6);
  }
  S.arcRail(t0, t1, d0 + 0.15, top, 1.2, 1);
  const rim = G.zEnd + backH;
  if (backH > 0) parapet(S, t0, t1, G.dEnd, G.zEnd, rim, W.darkClad, IRON2);
  for (const [t, dir] of [[t0, -1], [t1, 1]]) S.cheekWall(G, t, dir, { foot: z, m: W.teamClad });
  return { G, secs, rim };
}

// Suites on a plinth behind a podium, closed at both ends.
function gallery(S, W, G, t0, t1, { floors = 2, fh = 4.3, lift = 1.4, deep = 6, foot = 0 } = {}) {
  const { T, P, use } = S, d = G.dEnd + 1.4, z0 = walk(S, G, t0, t1, d), zp = z0 + lift;
  use(W.darkClad); T.wall(t0, t1, d - 1.3, z0, zp); use(P.floor); T.deck(t0, t1, d - 1.3, d, zp);
  const top = S.suites(t0, t1, d, zp, { floors, fh, lip: 1.3, slab: IRON2, pier: IRON, ceil: DECK2, people: true, accent: P.trim, bay: 8, railStyle: 1 });
  use(P.floor); T.deck(t0, t1, d, d + deep, top);
  use(CLAD); T.rear(t0, t1, d + deep, foot, top);
  for (const [t, dir] of [[t0, -1], [t1, 1]]) T.sideBox(t, dir, d - 1.3, d + deep, foot, top);
  return { d, top, back: d + deep };
}

function stand(S, W, c, reach, reach2, cD, z1) {
  const { B, T, P, use } = S;
  const [a, b] = sideSpan(c, reach), [a2, b2] = sideSpan(c, reach2);
  const meet = cD + 2, drop = 1.8;
  use(P.floor); T.deck(a, b, cD, meet, z1);
  const C = deckAt(z1, meet, { d0: 28, rows: 13, rise: 0.66, clear: 2.6, drop });
  const common = { lipM: W.team, cheek: W.teamClad, soffit: DECKL, flankM: CLAD, underM: LOUVRE, w: 14, drop, backH: 0, railStyle: 1 };
  const D1 = S.upperDeck(C, a, b, { ...common, meet, portals: 3, portalRow: 3, club: (s) => !s.curved && s.k > 0 && s.k < s.n - 1 });
  undercroft(S, D1, a, b, meet, z1);
  braces(S, W, D1, meet, z1);
  const td = C.dEnd + 1.6, zc = walk(S, C, a, b, td);
  for (const [t, dir] of [[a, -1], [b, 1]]) { use(CLAD); T.side(t, dir, [[meet, z1 - 4], [td + 0.6, z1 - 4], [td + 0.6, D1.under(C.dEnd)], [meet, D1.under(meet)]]); T.sideBox(t, dir, C.dEnd, td + 0.6, D1.under(C.dEnd), zc); }

  // Shoulders beyond the upper deck: more seats sweeping down to the corner.
  for (const [p, q, outer] of [[a, a2, a], [b2, b, b]]) {
    const H = tier({ d0: td, z0: zc + 0.6, rows: 16, rise: 0.66, run: 0.86, cheek: W.teamClad });
    const secs = S.seating(H, p, q, { upper: true, w: 11, portals: 0, rowsAt: (t) => mix(6, 16, Math.abs(t - outer) / (q - p)) });
    const rim = sweptRim(S, H, secs, { h: 3.4, m: W.darkClad, cap: IRON2, stripe: W.team2 });
    S.cheekWall(H, outer, outer === a ? -1 : 1, { r1: secs[outer === a ? 0 : secs.length - 1].rows, foot: z1 - 4, m: W.teamClad });
    for (const s of secs) { const t = (s.a + s.b) / 2; S.flag(at(t, rim.dAt(t) + 0.3, rim.zAt(t)), { pole: 7, len: 3.4, tall: 2.2 }); }
  }

  // Mezzanine suites on a plinth, so that they show over the club deck.
  const zp = zc + 1.8;
  use(W.darkClad); T.wall(a2, b2, td - 1.2, zc, zp); use(P.floor); T.deck(a2, b2, td - 1.2, td, zp);
  const z2 = S.suites(a2, b2, td, zp, { floors: 1, fh: 5.0, lip: 1.2, slab: IRON2, pier: IRON, ceil: DECK2, people: true, accent: P.trim, bay: 9, railStyle: 1 });
  // Steel piers break up the run of glass.
  bays(a2, b2, td, 27).forEach((s, i) => {
    if (!i) return;
    const w = 0.9 / grow(s.a + 0.01, td);
    use(IRON); T.block(s.a - w, s.a + w, td - 1.7, td, zc, z2, { cell: 6, top: false });
    use(W.team2); T.block(s.a - w * 0.35, s.a + w * 0.35, td - 2.2, td - 1.7, zc + 0.5, z2 - 0.8, { cell: 6 });
  });
  const meet2 = td + 2.5;
  use(P.floor); T.deck(a2, b2, td, meet2, z2);
  const U = deckAt(z2, meet2, { d0: td + 0.3, rows: 17, rise: 0.7, run: 0.84, clear: 1.6, drop });
  const D2 = S.upperDeck(U, a2, b2, { ...common, meet: meet2, portals: 3, portalRow: 6, tint: (s) => (s.k % 2 ? P.seat2 : null) });
  undercroft(S, D2, a2, b2, meet2, z2);
  braces(S, W, D2, meet2, z2);
  for (const [t, dir] of [[a2, -1], [b2, 1]]) {
    use(CLAD); T.sideBox(t, dir, td - 1.2, meet2, 0, z2);
    T.side(t, dir, [[meet2, 0], [U.dEnd + 0.8, 0], [U.dEnd + 0.8, D2.under(U.dEnd)], [meet2, D2.under(meet2)]], 8);
    // Braced frame on the end wall.
    const o = t + (dir * 1.4) / grow(t - dir * 0.1, td + 8);
    use(IRON2);
    const n = 3;
    for (let k = 0; k <= n; k++) {
      const d = mix(td + 1, U.dEnd, k / n), top = k ? D2.under(d) : z2;
      B.beam(at(o, d, zc - 2), at(o, d, top), 0.7, 0.7);
      if (k < n) {
        const d2 = mix(td + 1, U.dEnd, (k + 1) / n), t2 = Math.min(top, D2.under(d2)) - 0.5;
        use(GALV); W.brace(at(o, d, zc + 2), at(o, d2, zc + 2), at(o, d2, t2), at(o, d, t2), 0.16); use(IRON2);
      }
    }
  }
  const zb = U.zEnd + U.rise, dE = U.dEnd;
  use(W.darkClad); T.wall(a2, b2, dE, zb, zb + 2.0);
  use(W.team); T.block(a2, b2, dE - 0.2, dE + 0.8, zb + 2.0, zb + 2.6, { bot: true });
  use(CLAD); T.rear(a2, b2, dE + 0.8, 0, zb + 2.6);
  const bs = bays(a2, b2, dE + 1, 12);
  bs.forEach((s, i) => {
    use(IRON); B.beam(at(s.a, dE + 1.2, zb), at(s.a, dE + 1.2, zb + 6), 0.8, 1.0);
    if (i === bs.length - 1) B.beam(at(s.b, dE + 1.2, zb), at(s.b, dE + 1.2, zb + 6), 0.8, 1.0);
    use(IRON2); B.bar(at(s.a, dE + 1.2, zb + 5.8), at(s.b, dE + 1.2, zb + 5.8), 0.22, 4);
    if (i % 2) { use(GALV); W.brace(at(s.a, dE + 1.2, zb + 2.6), at(s.b, dE + 1.2, zb + 2.6), at(s.b, dE + 1.2, zb + 5.8), at(s.a, dE + 1.2, zb + 5.8), 0.13); }
    else S.arcRail(s.a, s.b, dE + 1.6, zb + 2.6, 3.2, 5, 0.2);
  });
  return { C, U, a, b, a2, b2 };
}

// ---- North: the glazed end wall and the board's gantry ---------------------------
// The live strip and its neighbours on a bridge under a main board, held
// clear of the plaza's edge.
function bridge(S, W, F, E, z, half, k = 0) {
  const { use } = S;
  const zs = E.z0 - 3.9;
  W.girder(F, -half, half, 1.4, 5.5, Math.max(z + 0.6, zs - 1.6), E.z0 - 0.4, { m: IRON, r: 0.36, webM: IRON2, n: Math.round(half / 2.2) });
  use(IRON);
  for (const x of [-half + 4, -8, 8, half - 4]) F.beam([x, 3.5, z], [x, 3.5, zs], 1.1, 1.4);
  S.auxBoard(F, 0, -0.6, zs, 26, { body: IRON });
  use(S.P.accent); F.box(-13.3, 13.3, -0.6, 0.9, zs - 0.75, zs - 0.35);
  for (const s of [-1, 1]) {
    S.adBoard(F, s * 18.6, -0.2, zs + 0.4, 2.4, "sign", s > 0 ? (k ? SIGN.visitors : SIGN.club) : SIGN.home, { mode: M.lit, gain: 1.2 });
    if (half > 30) S.adBoard(F, s * 27.6, 0.2, zs + 0.1, 3, "ad", (s > 0 ? 1 : 0) + k * 2);
  }
}

// A lattice tower leaning in toward its top.
function tower(S, W, F, s, gx, z, top, { lean = 2.5, w0 = 3, w1 = 2.1, y = 3.5, m = W.team, webM = GALV } = {}) {
  const { B, use } = S;
  const n = Math.round((top - z) / 4.5), col = (k, i, j) => { const u = k / n, cx = s * mix(gx + lean, gx, u), w = mix(w0, w1, u); return F.P(cx + i * w, y + j * mix(w0 + 0.2, w1 + 0.4, u), mix(z, top, u)); };
  const cs = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  use(m);
  for (const [i, j] of cs) B.beam(col(0, i, j), col(n, i, j), 0.95, 0.95, { caps: true });
  use(webM);
  for (let k = 0; k < n; k++) for (let q = 0; q < 4; q++) {
    const [i, j] = cs[q], [i2, j2] = cs[(q + 1) % 4];
    W.strut(col(k + 1, i, j), col(k + 1, i2, j2), 0.2);
    if (q === 2) W.strut(col(k, i, j), col(k + 1, i2, j2), 0.15);
    else W.brace(col(k, i, j), col(k, i2, j2), col(k + 1, i2, j2), col(k + 1, i, j), 0.15);
  }
}

function north(S, W, cD, z, a, b) {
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

  // Seating either side of the gantry, with suites over it.
  const gx = 33;
  for (const [g0, g1] of [[a + 0.3, endT(NORTH, -gx - 6, 40)], [endT(NORTH, gx + 6, 40), b - 0.3]]) {
    const { G } = podium(S, W, g0, g1, z, { d0: 34, lift: 7.4, rows: 11, rise: 0.68, run: 0.84, backH: 0, tint: (q) => (q.k % 2 ? P.seat2 : null) });
    const S2 = gallery(S, W, G, g0, g1, { floors: 1, fh: 5, foot: z, deep: 5 });
    S.arcRail(g0, g1, S2.d - 1.1, S2.top, 1.2, 1);
    S.standArc(g0 + 0.3, g1 - 0.3, S2.d - 0.4, S2.d + 2.5, S2.top, { gap: 1.1, rows: 2, upper: true });
    use(W.darkClad); S.T.wall(g0, g1, S2.back, S2.top, S2.top + 1.5);
    use(CLAD); S.T.rear(g0, g1, S2.back + 0.5, S2.top, S2.top + 1.5); S.T.deck(g0, g1, S2.back, S2.back + 0.5, S2.top + 1.5);
    flagRow(S, g0 + 1, g1 - 1, S2.back + 0.25, S2.top + 1.5, 3, { pole: 6, len: 3.2, tall: 2.1 });
  }
  // A low clubhouse behind the gantry.
  house(S, F, -gx - 6, gx + 6, 10, 15, z, { floors: 3, fh: 4.2, bay: 8, body: IRON2, cap: W.team, kind: 2, sill: 0.6, head: 0.7 });

  // The gantry.
  const top = 54.5;
  const RB = { ...R, ...E };
  for (const s of [-1, 1]) {
    const wb = boardWing(S, RB, s, { turn: 0.22, h: 14, i: 0, body: W.team, lip: 0.6, thick: 3, back: 1.4, gap: 0.2 });
    use(P.accent); wb.G.box(wb.x0, wb.x1, -0.3, 0.4, wb.z0 - 0.5, wb.z0);
    use(W.team2); wb.G.box(wb.x0, wb.x1, -0.5, 3, wb.z1, wb.z1 + 0.6);
    tower(S, W, F, s, gx + 0.5, z, top, { y: 4.5 });
    S.speakers(F, s * (gx + 1.2), -0.6, 47, 3.5);
    S.speakers(F, s * (gx + 1.6), -0.6, 40, 3.5);
    // Ties back to the wall.
    use(IRON2);
    for (const zz of [44, top - 2]) F.beam([s * gx, 6, zz], [s * 34, wy(34) - 1.5, zz + 5], 0.7, 0.9);
    use(IRON);
    for (const q of [0.3, 0.75]) { const p = wb.G.P(wb.out * q, 2, wb.z1); B.bar(p, F.P(p[0] - CENTER_X, 3.4, top - 4), 0.2, 4); }
  }
  W.girder(F, -gx - 3, gx + 3, 3.4, 7, top - 4, top, { m: W.team, r: 0.5, webM: GALV });
  crest(S, RB, { w: 40, i: 0, up: 0.3, body: IRON });
  W.catwalk(F, -gx - 2, gx + 2, 3.6, top + 0.8, { w: 2.2, edge: W.team2 });
  // Floodlights ride the towers and the shoulders of the girder.
  for (const s of [-1, 1]) for (const x of [25.5, 33.5]) {
    S.lampBank(F, s * x, 2.2, top + 1.4, 6.6, 2.4, { power: 0.6 });
    use(IRON); for (const e of [-2, 2]) F.box(s * x + e - 0.2, s * x + e + 0.2, 3, 3.6, top - 0.5, top + 2.5);
  }
  // Hangers from the arch.
  use(GALV);
  for (const x of [-24, -12, 0, 12, 24]) B.bar(F.P(x, 7, top), F.P(x * 1.1, wy(x * 1.1) - 5, wallZ(x * 1.1) - 1.2), 0.18, 4);
  bridge(S, W, F, E, z, gx);
}

// ---- South: a low deck and a wide bridge of boards ---------------------------------
function south(S, W, cD, z, a, b) {
  const { B, P, use } = S;
  const R = S.mainScreen(-1, { lip: 0.8, body: IRON, thick: 4 });
  const F = R.F, E = bezel(S, R, { m: P.trim, line: P.accent, out: 0.9 });
  const gx = 52, zc = 54;
  // Decks either side of the board under a run of suites, and one behind it.
  const i0 = endT(SOUTH, -25.5, 36), i1 = endT(SOUTH, 25.5, 36);
  for (const [g0, g1] of [[a + 0.3, i0], [i1, b - 0.3]]) {
    const { G } = podium(S, W, g0, g1, z, { d0: 35, lift: 7.6, rows: 11, rise: 0.66, run: 0.86, backH: 0, tint: (s) => (s.k % 2 ? P.seat2 : null) });
    const S2 = gallery(S, W, G, g0, g1, { floors: 1, fh: 5, foot: z, deep: 8 });
    // A party deck on the roof, with flags and an open steel screen.
    S.arcRail(g0, g1, S2.d - 1.1, S2.top, 1.2, 1);
    S.standArc(g0 + 0.3, g1 - 0.3, S2.d - 0.4, S2.d + 3, S2.top, { gap: 1.1, rows: 3, upper: true });
    const bs = bays(g0, g1, S2.back, 10), dd = S2.back - 0.5, r = S2.top;
    use(W.darkClad); S.T.wall(g0, g1, S2.back, r, r + 2);
    use(IRON);
    bs.forEach((q, i) => { B.bar(at(q.a, dd, r), at(q.a, dd, r + 7), 0.3, 4); if (i === bs.length - 1) B.bar(at(q.b, dd, r), at(q.b, dd, r + 7), 0.3, 4); B.bar(at(q.a, dd, r + 7), at(q.b, dd, r + 7), 0.25, 4); W.brace(at(q.a, dd, r + 2), at(q.b, dd, r + 2), at(q.b, dd, r + 7), at(q.a, dd, r + 7), 0.12); });
    flagRow(S, g0 + 1, g1 - 1, dd, r + 7, 5, { pole: 6, len: 3.6, tall: 2.4 });
  }
  podium(S, W, i0 + 0.2, i1 - 0.2, z, { d0: 46, lift: 5, rows: 12, rise: 0.55 });
  // Closes the view through the gaps beside the board.
  use(W.darkClad); S.T.wall(i0 - 1, i1 + 1, 57.5, z, 36);
  use(CLAD); S.T.rear(i0 - 1, i1 + 1, 58.2, 0, 36); S.T.deck(i0 - 1, i1 + 1, 57.5, 58.2, 36);

  // The bridge: a bowstring truss on raking legs.
  const bow = (x) => zc + 2.5 + 7 * (1 - (x / gx) ** 2);
  const n = 24, hi = [], lo = [];
  for (let k = 0; k <= n; k++) { const x = mix(-gx, gx, k / n); hi.push([x, bow(x)]); lo.push([x, zc]); }
  for (const y of [1, 5.5]) { use(WHITE); W.web(hi.map(([x, q]) => F.P(x, y, q)), lo.map(([x, q]) => F.P(x, y, q)), 0.55, 0.26); }
  use(W.team); for (let k = 0; k <= n; k += 2) { W.strut(F.P(hi[k][0], 1, hi[k][1]), F.P(hi[k][0], 5.5, hi[k][1]), 0.25); W.strut(F.P(lo[k][0], 1, zc), F.P(lo[k][0], 5.5, zc), 0.25); }
  W.catwalk(F, -gx, gx, 1.5, zc + 0.6, { w: 3.5, edge: W.team });
  crest(S, { ...R, ...E }, { w: 40, i: 1, up: 0.3, body: IRON });
  for (const s of [-1, 1]) {
    const o = (u) => [s * mix(gx + 5, gx, u), mix(z, zc + 2.5, u)], i = (u) => [s * mix(gx - 3, gx, u), mix(z, zc + 2.5, u)];
    use(W.team);
    for (const y of [1, 5.5]) for (const f of [o, i]) F.beam([f(0)[0], y, f(0)[1]], [f(1)[0], y, f(1)[1]], 1.3, 1.3, { up: F.H(0, 1), caps: true });
    use(IRON2);
    for (let k = 1; k < 7; k++) {
      const u = k / 7, u2 = (k - 1) / 7;
      for (const y of [1, 5.5]) { W.strut(F.P(o(u)[0], y, o(u)[1]), F.P(i(u)[0], y, i(u)[1]), 0.22); W.strut(F.P(o(u2)[0], y, o(u2)[1]), F.P(i(u)[0], y, i(u)[1]), 0.18); }
      W.strut(F.P(o(u)[0], 1, o(u)[1]), F.P(o(u)[0], 5.5, o(u)[1]), 0.22); W.strut(F.P(i(u)[0], 1, i(u)[1]), F.P(i(u)[0], 5.5, i(u)[1]), 0.22);
    }
    const hx = s * 36;
    const hb = S.housing(F, hx, 1.5, 4.5, 39.5, 10.5, [[21, S.sign(F, "hero", s > 0 ? 1 : 0)]], { lip: 0.7, body: W.team });
    use(IRON);
    for (const q of [-8, 0, 8]) F.bar([hx + q, 3, hb.z1], [hx + q, 3, zc], 0.22, 4);
    S.housing(F, hx, 1.8, 3.5, hb.z0 - 2.4, 1.35, [[21.6, S.sign(F, "ribbon", s > 0 ? 3 : 0, M.ribbon, 0.95)]], { lip: 0.3, body: IRON });
    W.catwalk(F, hx - 11, hx + 11, 4.6, hb.z0 + 0.5, { w: 1.5 });
    for (const q of [-12, 0, 12]) { const x = s * 30 + q, zz = bow(x) + 1.2; S.lampBank(F, x, 0.6, zz, 7, 2.2, { power: 0.6 }); use(IRON); for (const e of [-2.5, 2.5]) F.box(x + e - 0.2, x + e + 0.2, 0.9, 1.3, bow(x + e) - 0.3, zz); }
    W.column(F, s * 23.5, 3.3, z, zc, 3.5, 3, { m: IRON, r: 0.35, webM: IRON2 });
    S.flag(F.P(s * gx, 3, zc + 3), { pole: 8, len: 4, tall: 2.6 });
  }
  bridge(S, W, F, E, z, 24, 1);
}

// What stands beyond the open south end, tall enough to clear the rim.
function beyond(S, v) {
  const to = -PI / 2;
  scenery(S, v.scenery, to + 0.25, { water: v.water });
  if (v.scenery === "city") S.skyline(to - 0.15, 330, { n: 22, spread: 0.6, h: 230 });
  else if (v.scenery === "peaks") S.hills(to - 1.1, to + 1.1, 560, 260, { c: [0.24, 0.2, 0.19], peaks: 6, n: 80, snow: true });
  else if (v.scenery === "trees" || v.scenery === "hills") { S.hills(to - 1.2, to + 1.2, 520, 150, { c: [0.1, 0.13, 0.07], n: 60 }); S.skyline(to + 0.3, 420, { n: 14, spread: 0.3, h: 190 }); }
}

export function build(S, v) {
  const { T, P, use } = S;
  const W = works(S);
  const { cD, z } = lowerBowl(S, { tunnel: { style: "square", body: [P.conc[0], K.concrete] }, wall: { cap: IRON2, railStyle: 0, led: true } });
  const reach = 46, reach2 = 28;
  for (const [c, side] of [[EAST, 1], [WEST, -1]]) {
    const [a, b] = sideSpan(c, reach);
    const z1 = S.suites(a, b, cD, z, { floors: 2, fh: 4.0, lip: 1.6, slab: IRON2, pier: IRON, ceil: DECK2, people: true, railStyle: 1, accent: P.trim });
    for (const [t, dir] of [[a, -1], [b, 1]]) { use(CLAD); T.sideBox(t, dir, cD - 1.6, cD + 2, z, z1); }
    stand(S, W, c, reach, reach2, cD, z1);
    sideRoof(S, W, side);
  }
  for (const [end, c] of [[1, NORTH], [-1, SOUTH]]) {
    const [a, b] = endSpan(c, 90 - reach);
    plaza(S, a, b, cD, 68, z, { rail: -1, fans: false });
    S.arcRail(a + 0.2, b - 0.2, cD - 3.2, z, 1.1, 1);
    S.standArc(a + 0.5, b - 0.5, cD - 2.6, cD - 0.5, z, { gap: 1.0, rows: 2, upper: true });
    use(CLAD); T.rear(a, b, 68, 0, z);
    (end > 0 ? north : south)(S, W, cD, z, a, b);
  }
  beyond(S, v);
  return { top: 54, depth: 66 };
}
