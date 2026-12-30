// Span: a loud, engineered bowl. Two white steel arches run the length of
// the sidelines and carry deep cantilevered roofs over steep stacked
// decks. The north end is a great glazed wall with the board hung in a
// steel gantry; the south end opens to the sky over a low deck and a wide
// cable-stayed bridge of boards.

import { CENTER_X, MID_Y, mix3 } from "../render/shared.js";
import { BOWL, at, EAST, NORTH, WEST, SOUTH, bays, grow } from "./bowl.js";
import { K, add, sub, cross, norm, lerp, mix, clamp, smooth, UP, DOWN } from "./kit.js";
import { tier, bankAt, M, grey, dye } from "./parts.js";
import { hold } from "./dye.js";
import { SIGN, aspect } from "./signs.js";
import { PI, sideSpan, endSpan, endT, lowerBowl, walk, plaza, bezel, crest, flagRow, parapet, boxTruss, house, boardWing } from "./common.js";
import { ribbonBand, rib, girderAlong, flowRim, colonnade, arcSign, array } from "./forms.js";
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
const TIMBER = [[0.34, 0.2, 0.09], K.slat, { extra: 1 }];
const SOFFIT = [[0.4, 0.26, 0.13], K.soffit];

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

function sideRoof(S0, W, side) {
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
  const cut = 84, N = 36, AW = 6, AR = 0.8;
  const path = Array.from({ length: N + 1 }, (_, k) => A(mix(-cut, cut, k / N)));
  const tr = boxTruss(S, path, AW, (u) => archH(mix(-cut, cut, u)), { m: WHITE, r: AR, cast: false });
  use(WHITE);
  for (let k = 0; k <= N; k++) { W.strut(tr.L[k], tr.R[k], 0.26); W.strut(tr.L[k], tr.D[k], 0.24); W.strut(tr.R[k], tr.D[k], 0.24); }
  use(P.accent);
  B.tube(tr.D.slice(3, N - 2).map((p) => add(p, DOWN, 0.8)), 0.2, 4);
  for (const e of [-1, 1]) {
    const k = e < 0 ? 0 : N;
    const lp = Array.from({ length: 9 }, (_, j) => A(e * mix(cut, ARCH.len, j / 8)));
    const leg = archTruss(S, W, lp, [1, 0, 0], (u) => mix(AW, 3.4, u), (u) => mix(archH(cut) * 0.85, 3, u), AR, WHITE, W.team, use);
    use(WHITE); B.bar(tr.D[k], leg.D[0], AR, 6);
    // Abutment: a raked concrete pier with a pinned shoe.
    const foot = lerp(lp[8], leg.D[8], 0.5);
    const G = S.T.frame([foot[0], foot[1], 0], (e > 0 ? PI / 2 : -PI / 2)); // y runs away from midfield
    const zt = foot[2] - 2.5;
    S0.use(P.concL);
    const prof = [[-7, 0], [9, 0], [9, zt - 6], [3, zt], [-4, zt], [-7, zt - 8]];
    for (const s of [-1, 1]) B.poly(prof.map(([y, z]) => G.P(s * 5, y, z)), G.H(s, 0));
    for (let i = 1; i < prof.length; i++) {
      const [y0, z0] = prof[i], [y1, z1] = prof[(i + 1) % prof.length];
      S0.use(i === 3 ? IRON : i === 4 ? W.team : P.concL);
      G.quad([-5, y0, z0], [5, y0, z0], [5, y1, z1], [-5, y1, z1], [0, (y0 + y1) / 2 - 1, (z0 + z1) / 2 - 10], 6);
    }
    S0.use(W.team);
    for (const s of [-1, 1]) G.quad([s * 5.5, -6, zt - 11], [s * 5.5, 8, zt - 9], [s * 5.5, 8, zt - 7], [s * 5.5, -6, zt - 9], [s, 0, 0]);
    S0.use(IRON);
    for (const s of [-1, 1]) G.box(s * 2.6, s * 3.8, -3, 2.5, zt, foot[2] + 1.5, { rear: true, bot: false });
    S0.use(GALV); G.bar([-4.4, 0, foot[2]], [4.4, 0, foot[2]], 1.5, 10);
  }

  // Roof.
  const RL = 80, NB = 14, BW = (2 * RL) / NB;
  const front = (y) => archX(y) + 2.5;
  const rear = (y) => HW + 62 - 10 * smooth(45, RL, Math.abs(y));
  const zF = (y) => 68 - 10.5 * Math.pow(Math.abs(y) / RL, 2);
  const zB = (y) => 73 - 5 * Math.pow(Math.abs(y) / RL, 2);
  const R = (y, u, dz = 0) => Q(mix(front(y), rear(y), u), y, mix(zF(y), zB(y), u) + 1.8 * Math.sin(u * PI) + dz);
  const depth = (u) => 1.0 + 2.4 * Math.pow(Math.sin(Math.min(1, u * 0.8 + 0.06) * PI * 0.92), 1.3);
  const US = [0, 0.14, 0.3, 0.44, 0.58, 0.72, 0.86, 1];
  const sky = [[0.66, 0.7, 0.75], K.cushion, { extra: 0.9 }];
  for (let b = 0; b < NB; b++) {
    const y0 = -RL + b * BW, y1 = y0 + BW;
    const row = (u, dz = 0) => [0, 0.5, 1].map((f) => R(mix(y0, y1, f), u, dz));
    for (let k = 0; k + 1 < US.length; k++) {
      const uv = (j, i) => [y0 + i * BW * 0.5, US[k + j] * 44];
      // Glazed cushion throughout, so that daylight reaches the deck.
      use(sky);
      B.sheet([row(US[k]), row(US[k + 1])], DOWN, { uv });
      use([[0.6, 0.64, 0.68], K.cushion, { extra: 0.5 }]);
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
  }
  for (let b = 0; b <= NB; b++) {
    const y = -RL + b * BW, n = 10, hi = [], lo = [];
    const endT_ = b === 0 || b === NB;
    for (let k = 0; k <= n; k++) { const u = mix(0.045, 1, k / n); hi.push(R(y, u, -0.4)); lo.push(R(y, u, -0.4 - depth(u) * (endT_ ? 1.25 : 1))); }
    use(endT_ ? W.team : IRON);
    W.web(hi, lo, endT_ ? 0.5 : 0.4, endT_ ? 0.24 : 0.19);
    // Hangers up to the arch, in pairs.
    const top = Q(archX(y), y, archZ(y) - archH(y));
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
  for (const u of [0.3]) {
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
  const cw = walkAt(0.1, 3.6);
  const bankY = [0, 1, 2, 3].map((i) => ({ i, p: bankAt(i, 22).p })).filter(({ p }) => (p[0] > CENTER_X) === !west).map(({ i, p }) => ({ i, y: p[1] - MID_Y }));
  for (let b = 0; b < NB * 2; b++) {
    const y = -RL + (b + 0.5) * (BW / 2);
    if (Math.abs(y) > RL - 5 || bankY.some((q) => Math.abs(q.y - y) < 10)) continue;
    const p = cw(y), x = Math.abs(p[0] - CENTER_X);
    S0.lampBank(F, fx(y), x - 1.5, p[2] - 2.0, 4.2, 1.3, { power: 0.35, cols: 4, rows: 1 });
  }
  for (const { i, y } of bankY) {
    const p = cw(y), x = Math.abs(p[0] - CENTER_X) - 2.4, z = Math.max(52, p[2] - 4.05);
    const G = S0.mainBank(i, Q(x, y, z), { w: 13, h: 4.2 });
    use(IRON);
    for (const s of [-4.5, 4.5]) { G.bar([s, 0.9, z + 1.5], [s, 0.9, zF(y) + 0.5], 0.18, 4); B.bar(G.P(s, 0.9, z - 1.5), Q(x + 6, y - side * s, zF(y) - 2), 0.14, 4); }
    G.box(-7, 7, 0.8, 2.4, z - 2.7, z - 2.35, { rear: true });
    S.rail(G.P(-7, 2.4, z - 2.35), G.P(7, 2.4, z - 2.35), 1.2, 1);
  }
  for (let b = 1; b < NB - 1; b++) {
    const y = -RL + (b + 0.5) * BW, p = R(y, 0.3, -depth(0.3)), x = Math.abs(p[0] - CENTER_X);
    if (b % 3 === 1) { const q = cw(y); S.speakers(F, fx(y), Math.abs(q[0] - CENTER_X) + 3, q[2] - 3, 5.5); }
    else if (Math.abs(y) < 55) S.banner(F, fx(y), x, p[2] - 0.9, 6.5, b, 0.5);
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
function podium(S, W, t0, t1, z, { d0 = 36, lift = 6.5, rows = 12, rise = 0.62, run = 0.86, rib: rh = 1.9, backH = 2.5, k = 0, shops = true, ...o } = {}) {
  const { T, use } = S;
  const G = tier({ d0, z0: z + lift, rows, rise, run });
  S.seating(G, t0, t1, { upper: true, w: 12, portals: 0, ...o });
  const top = G.z0 - G.rise, r0 = top - rh - 0.4;
  use(W.team); T.strip(t0, t1, d0 + 0.6, r0 - 0.6, d0, r0);
  S.band(t0, t1, d0, r0, top, 0.2, 0.12, (a, b, d, p, q) => S.ribbon(a, b, d, p, q, { game: false }));
  // Bays of concourse glass, with a timber-lined concession now and then.
  colonnade(S, t0, t1, d0 + 0.6, z, r0 - 0.6, { bay: 10, pier: 1.0, deep: 0.8, head: 0.5, m: IRON2, fill: (a, b, d, p, q, i) => {
    if (shops && (i + k) % 3 === 1) arcSign(S, a, b, d, p, q, "sign", [SIGN.concessions, SIGN.club, SIGN.lounge][(i + k) % 3], { m: TIMBER, mode: M.lit, gain: 1.1, pad: 0.6 });
    else S.arcGlass(a, b, d, p, q, 2);
  } });
  S.arcRail(t0, t1, d0 + 0.15, top, 1.2, 1);
  if (backH > 0) parapet(S, t0, t1, G.dEnd, G.zEnd, G.zEnd + backH, W.darkClad, IRON2);
  for (const [t, dir] of [[t0, -1], [t1, 1]]) {
    S.cheekWall(G, t, dir, { foot: r0 - 0.6, m: W.teamClad });
    use(W.teamClad); T.sideBox(t, dir, d0 + 1.4, G.dEnd, z, r0 - 0.6);
  }
  return G;
}

// A glazed club box standing in a deck in place of one section: rows of
// seats in front, a railed terrace, then glass under a projecting roof
// that carries its name.
function clubBox(S, W, G, s, { front = 3, floors = 1, name = SIGN.lounge, back = G.dEnd, party = false } = {}) {
  const { T, P, use } = S, { a, b } = s, c = (a + b) / 2, g = grow(c, G.d(front));
  S.seating(tier({ d0: G.d0, z0: G.z0, rows: front, rise: G.rise, run: G.run }), a, b, { upper: true, w: 40, portals: 0, seatC: P.clubSeat });
  const d0 = G.d(front), zf = G.z(front), dg = d0 + 2.6, e = 0.5 / g;
  use(P.floor); T.deck(a, b, d0, dg, zf);
  S.arcRail(a + e, b - e, d0 + 0.2, zf, 1.1, 2);
  S.standArc(a + e, b - e, d0 + 0.7, dg - 1.3, zf, { gap: 1.0, rows: 1, upper: true });
  const fh = Math.max(4.2, (G.z(G.rows) - 0.6 - zf) / floors);
  const zt = S.suites(a + e, b - e, dg, zf, { floors, fh, lip: 1.0, slab: WHITE, pier: IRON, ceil: SOFFIT, bay: 5, kind: 0, accent: P.trim, railStyle: -1 });
  for (const [t, dir] of [[a, -1], [b, 1]]) {
    const [p, q] = dir < 0 ? [t, t + e] : [t - e, t];
    use(TIMBER); T.block(p + (dir < 0 ? 0.15 / g : 0), q - (dir > 0 ? 0.15 / g : 0), dg - 1.6, back, zf - 1, zt);
    use(P.conc); T.side(t + (dir < 0 ? e : -e), -dir, [[d0, zf], [dg - 1.6, zf], [dg - 1.6, G.z(front + 1.2) + 1], [d0, zf + 1]]);
    T.sweep(p, q, d0, zf + 1, dg - 1.6, G.z(front + 1.2) + 1, UP); T.wall(p, q, d0, zf, zf + 1);
    T.side(t, dir, [[d0, zf - 0.5], [dg - 1.6, zf], [dg - 1.6, G.z(front + 1.2) + 1], [d0, zf + 1]]);
  }
  // Roof slab with the name in its fascia.
  const o = 0.4 / g, rf = dg - 2.2, rh = 1.9;
  use(WHITE); T.block(a - o, b + o, rf, back, zt, zt + rh, { front: false, bot: true, top: !party });
  const sw = Math.min((b - a) / 2 - e, 3.6 / g);
  arcSign(S, c - sw, c + sw, rf, zt, zt + rh, "sign", name, { m: W.team, mode: M.lit, gain: 1.2, pad: 0.2 });
  use(W.team); T.wall(a - o, c - sw, rf, zt, zt + rh); T.wall(c + sw, b + o, rf, zt, zt + rh);
  if (party) {
    use(P.floor); T.deck(a - o, b + o, rf, back, zt + rh);
    S.arcRail(a, b, rf + 0.3, zt + rh, 1.1, 1);
    S.standArc(a + e, b - e, rf + 1, rf + 4, zt + rh, { gap: 1.0, rows: 3, upper: true });
  }
  return zt + rh;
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
  const common = { lipM: W.team, cheek: W.teamClad, soffit: DECKL, flankM: CLAD, underM: LOUVRE, w: 14, drop, backH: 0, railStyle: 1 };
  // A club box toward each goal line breaks up the club deck.
  const isBox = (s) => !s.curved && (s.k === 1 || s.k === s.n - 2);
  const doors = (G, p, q, r, pick) => { for (const s of bays(p, q, G.d(G.rows / 2), 14)) if (pick(s)) S.portal(G, (s.a + s.b) / 2, r, { label: s.k + s.leg }); };
  doors(C, a, b, 3, (s) => (s.curved ? s.k === 1 : s.k === 3));
  const D1 = S.upperDeck(C, a, b, { ...common, meet, portals: 0, skip: isBox, club: (s) => !s.curved && s.k > 1 && s.k < s.n - 2, tint: (s) => (s.k % 2 ? P.seat2 : null) });
  for (const s of D1.secs) if (isBox(s)) clubBox(S, W, C, s, { front: 5, name: s.k === 1 ? SIGN.club : SIGN.lounge, back: C.dEnd - 0.2 });
  undercroft(S, D1, a, b, meet, z1);
  braces(S, W, D1, meet, z1);
  const td = C.dEnd + 1.6, zc = walk(S, C, a, b, td);
  for (const [e, dir] of [[a, -1], [b, 1]]) { const t = e - (dir * 0.3) / grow(e - dir * 0.1, 40); use(CLAD); T.side(t, dir, [[meet, z1 - 4], [td + 0.6, z1 - 4], [td + 0.6, D1.under(C.dEnd)], [meet, D1.under(meet)]]); T.sideBox(t, dir, C.dEnd, td + 0.6, D1.under(C.dEnd), zc); }

  // Shoulders beyond the upper deck: more seats sweeping down to the corner.
  for (const [p, q, outer] of [[a, a2, a], [b2, b, b]]) {
    const H = tier({ d0: td, z0: zc + 0.6, rows: 16, rise: 0.66, run: 0.86, cheek: W.teamClad });
    const secs = S.seating(H, p, q, { upper: true, w: 11, portals: 0, rowsAt: (t) => mix(6, 15, Math.abs(t - outer) / (q - p)) });
    const rim = flowRim(S, H, secs, { h: 3.4, m: W.darkClad, cap: IRON2, stripe: W.team2, soft: 5, rear: CLAD, foot: z1 - 4, th: 0.6 });
    S.cheekWall(H, outer, outer === a ? -1 : 1, { r1: secs[outer === a ? 0 : secs.length - 1].rows, foot: z1 - 4, m: W.teamClad });
    for (const s of secs) { const t = (s.a + s.b) / 2; S.flag(at(t, rim.dAt(t) + 0.4, rim.zAt(t)), { pole: 7, len: 3.4, tall: 2.2 }); }
  }

  // Mezzanine suites on a plinth, so that they show over the club deck.
  const zp = zc + 1.8;
  use(W.darkClad); T.wall(a2, b2, td - 1.2, zc, zp); use(P.floor); T.deck(a2, b2, td - 1.2, td, zp);
  const z2 = S.suites(a2, b2, td, zp, { floors: 1, fh: 5.0, lip: 1.2, slab: IRON2, pier: IRON, ceil: DECK2, people: true, accent: P.trim, bay: 9, railStyle: 1 });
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
  const U = deckAt(z2, meet2, { d0: td - 2.2, rows: 17, rise: 0.7, run: 0.84, clear: 2.9, drop: drop2 });
  U.cheek = W.teamClad; U.cheekUp = 1.0;
  const hl = (b2 - a2) / 2;
  // A press box at midfield on the west side, a party deck on the east,
  // and a smaller box near each end.
  const isMid = (s) => !s.curved && s.k === (s.n >> 1);
  const isEnd = (s) => !s.curved && (s.k === 0 || s.k === s.n - 1);
  doors(U, a2, b2, 6, (s) => !s.curved && (s.k === 2 || s.k === 4));
  const D2 = S.upperDeck(U, a2, b2, { ...common, drop: drop2, meet: meet2, portals: 0, skip: (s) => isMid(s) || isEnd(s),
    rowsAt: (t) => mix(17, 12, smooth(0.75, 1, Math.abs(t - c) / hl)), tint: (s) => (s.k % 2 ? P.seat2 : null) });
  for (const s of D2.secs) {
    if (isMid(s)) clubBox(S, W, U, s, west ? { front: 3, floors: 2, name: SIGN.press } : { front: 7, name: SIGN.deck, party: true });
    else if (isEnd(s)) clubBox(S, W, U, s, { front: 7, name: SIGN.deck, party: true });
  }
  use(LOUVRE); T.wall(a2, b2, meet2, z2, D2.under(meet2) + 0.05);
  const rim = flowRim(S, U, D2.secs, { h: 2.6, m: W.darkClad, cap: W.team, stripe: W.team2, soft: 8, rear: CLAD, band: 0.7 });
  for (const [t, dir] of [[a2, -1], [b2, 1]]) {
    const dE = rim.dAt(t) + 0.8;
    use(CLAD); T.sideBox(t, dir, td - 1.2, meet2, 0, z2);
    T.side(t, dir, [[meet2, 0], [dE, 0], [dE, D2.under(dE)], [meet2, D2.under(meet2)]], 8);
    // Braced frame on the end wall.
    const o = t + (dir * 1.4) / grow(t - dir * 0.1, td + 8), n = 3;
    use(IRON2);
    for (let k = 0; k <= n; k++) {
      const d = mix(td + 1, dE - 0.8, k / n), top = k ? D2.under(d) : z2;
      B.beam(at(o, d, zc - 2), at(o, d, top), 0.7, 0.7);
      if (k < n) {
        const d2 = mix(td + 1, dE - 0.8, (k + 1) / n), t2 = Math.min(top, D2.under(d2)) - 0.5;
        use(GALV); W.brace(at(o, d, zc + 2), at(o, d2, zc + 2), at(o, d2, t2), at(o, d, t2), 0.16); use(IRON2);
      }
    }
  }
  // An open frame behind the last row, so that daylight comes through.
  const L = airy(S), dF = U.dEnd + 1.8, zF = U.z(U.rows) + 8;
  const bs = bays(c - 50, c + 50, dF, 12.5);
  bs.forEach((s, i) => {
    L.use(IRON2);
    B.beam(at(s.a, dF, U.z(U.rows) - 2), at(s.a, dF, zF), 0.7, 0.9);
    if (i === bs.length - 1) B.beam(at(s.b, dF, U.z(U.rows) - 2), at(s.b, dF, zF), 0.7, 0.9);
    B.bar(at(s.a, dF, zF - 0.2), at(s.b, dF, zF - 0.2), 0.22, 4);
    if (i % 2) { L.use(GALV); W.brace(at(s.a, dF, zF - 4.6), at(s.b, dF, zF - 4.6), at(s.b, dF, zF - 0.2), at(s.a, dF, zF - 0.2), 0.13); }
    else for (const f of [0.3, 0.7]) S.banner(T.frameAt(mix(s.a, s.b, f), dF), 0, 0, zF - 0.6, 4.2, i + (f > 0.5 ? 1 : 0), 0.4);
  });
}

// The base under a main board: one continuous apron that holds the live
// strip between full-height signs, over a colonnade of lit bays.
// `sides` lists the sign groups either side, from the strip outward.
function plinth(S, W, F, E, z, h, sides, k = 0, { y = -0.6, deep = 3, back = 9 } = {}) {
  const { use, P } = S;
  const cell = (name, s, j) => {
    const i = name === "sign" ? (s < 0 ? SIGN.home : k ? SIGN.visitors : SIGN.club) : (s > 0 ? 1 : 0) + j;
    return [h * aspect(name), name === "sign" ? S.sign(F, name, i, M.lit, 1.2) : S.sign(F, name, i)];
  };
  const cells = [...sides.map((n, j) => cell(n, -1, j)).reverse(), [h * 8, S.board(F, "strip")], ...sides.map((n, j) => cell(n, 1, j))];
  const A = S.housing(F, 0, y, y + deep, E.z0 - 0.45 - h, h, cells, { lip: 0.35, gap: 0.4, deep: 0.25, body: W.team });
  const half = A.x1;
  use(P.accent); F.box(-half + 0.5, half - 0.5, y + 0.2, y + 1.6, A.z0 - 0.35, A.z0);
  // Colonnade.
  const top = A.z0 - 0.35, n = Math.max(3, Math.round((2 * half) / 7.5)), bw = (2 * half - 0.8) / n, yb = y + 1.4;
  use(IRON); F.box(-half + 0.4, half - 0.4, yb, back, z, top, { front: false, bot: false, rear: true });
  for (let i = 0; i < n; i++) {
    const x0 = -half + 0.4 + i * bw, x1 = x0 + bw, mid = Math.min(i, n - 1 - i);
    use(IRON2);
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

// ---- North: the glazed end wall and the board's gantry ---------------------------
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
    const G = podium(S, W, g0, g1, z, { d0: 34, lift: 7.4, rows: 11, rise: 0.68, run: 0.84, backH: 0, k, tint: (q) => (q.k % 2 ? P.seat2 : null) });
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
  const A = plinth(S, W, F, E, z, 3.05, ["sign", "ad"], 0, { back: 10 });
  for (const s of [-1, 1]) {
    const wb = boardWing(S, RB, s, { turn: 0.18, h: 14, i: 0, body: W.team, lip: 0.6, thick: 3, back: 1.4, gap: 0.2 });
    use(P.accent); wb.G.box(wb.x0, wb.x1, -0.3, 0.4, wb.z0 - 0.5, wb.z0);
    use(W.team2); wb.G.box(wb.x0, wb.x1, -0.5, 3, wb.z1, wb.z1 + 0.6);
    // Under each wing: a lit bay that ties it down to the apron.
    const G = wb.G, cx = (wb.x0 + wb.x1) / 2, hw = (wb.x1 - wb.x0) / 2 - 0.5, z0 = A.z1, z1 = wb.z0 - 0.5;
    use(IRON2); G.box(cx - hw, cx + hw, 1.2, 3.6, z0 - 0.3, z1, { front: false, bot: false, top: false, rear: true });
    G.opening(cx - hw, cx + hw, z0 - 0.3, z1, cx - hw + 0.7, cx + hw - 0.7, z0 + 0.7, z1 - 0.6, 1.2, 0.6, S.pane(G, 2));
    use(WHITE);
    for (const e of [-1, 1]) G.box(cx + e * (hw + 0.3), cx + e * (hw - 0.4), 0.6, 1.4, z0, z1, { bot: false, top: false });
    tower(S, W, F, s * gx, 3.2, z, top);
    // Speakers hang over the wings, clear of their faces.
    const sx = G.P(cx, 1, 0)[0] - CENTER_X;
    array(S, F, sx, 1.4, top - 4.3, { n: 5, w: 2.6, hang: 0.6 });
    // Ties back to the wall.
    use(IRON2);
    for (const zz of [44, top - 2]) F.beam([s * gx, 5, zz], [s * 34, wy(34) - 1.5, zz + 5], 0.7, 0.9);
    use(IRON);
    for (const q of [0.12, 0.9]) { const p = G.P(wb.out * q, 2, wb.z1); B.bar(p, F.P(p[0] - CENTER_X, 2.4, top - 3.6), 0.18, 4); }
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
  const gx = 55;
  // Decks either side of the board under a run of suites, and one behind it.
  const i0 = endT(SOUTH, -27, 36), i1 = endT(SOUTH, 27, 36);
  for (const [g0, g1] of [[a + 0.3, i0], [i1, b - 0.3]]) {
    const G = podium(S, W, g0, g1, z, { d0: 35, lift: 7.6, rows: 11, rise: 0.66, run: 0.86, backH: 0, k: g0 < i0 ? 2 : 0, tint: (s) => (s.k % 2 ? P.seat2 : null) });
    const S2 = gallery(S, W, G, g0, g1, { floors: 1, fh: 5, foot: z, deep: 8 });
    // A party deck on the roof.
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
  podium(S, W, i0 + 0.2, i1 - 0.2, z, { d0: 46, lift: 5, rows: 12, rise: 0.55, shops: false });
  // Closes the view through the gaps beside the board.
  use(W.darkClad); S.T.wall(i0 - 1, i1 + 1, 57.5, z, 37.5);
  use(CLAD); S.T.rear(i0 - 1, i1 + 1, 58.2, 0, 37.5); S.T.deck(i0 - 1, i1 + 1, 57.5, 58.2, 37.5);

  // The bridge: a solid deck girder carried on two sculpted pylons, its
  // arms stayed back to them.
  const mx = 24.6, mz = 77, A0 = airy(S);
  const A = plinth(S, W, F, E, z, 3.0, ["sign"], 1, { y: -1.4, deep: 2.2, back: 8 });
  const cr = crest(S, { ...R, ...E }, { w: 40, i: 1, up: 0.3, body: IRON });
  const zd = cr.z1 + 1.3, xs = Array.from({ length: 25 }, (_, k) => mix(-gx, gx, k / 24));
  const lift2 = (x) => 1.2 * smooth(mx, gx, Math.abs(x));
  ribbonBand(A0, F, xs.map((x) => [x, zd + lift2(x)]), { raw: true, y: 3, w: (u) => mix(1.4, 2.4, 1 - smooth(0.2, 0.5, Math.abs(u - 0.5))), deep: 6, m: WHITE, face: WHITE, outer: SOFFIT, edge: W.team, bevel: 0.3 });
  use(P.accent);
  B.tube(xs.slice(1, 24).map((x) => F.P(x, -0.1, zd + lift2(x) - 0.1)), 0.16, 4);
  // A bow truss rides over the deck.
  const bow = (x) => { const q = Math.abs(x); return zd + lift2(x) + (q < mx ? 8 + 3 * (1 - (q / mx) ** 2) : mix(8, 3.4, (q - mx) / (gx - mx))); };
  for (const y of [1.6, 5.2]) {
    const hi = xs.map((x) => F.P(x, y, bow(x))), lo = xs.map((x) => F.P(x, y, zd + lift2(x) + 1.0));
    A0.use(WHITE); W.web(hi, lo, 0.5, 0.24);
  }
  A0.use(W.team);
  for (let k = 0; k < xs.length; k += 2) W.strut(F.P(xs[k], 1.6, bow(xs[k])), F.P(xs[k], 5.2, bow(xs[k])), 0.25);
  for (const s of [-1, 1]) {
    // Pylon: two legs that lean together over the deck.
    const leg = (e) => [[s * mx + e * 1.5, z, 3.4], [s * mx + e * 1.3, 40, 3.4], [s * mx + e * 1.5, zd, 3.4], [s * mx + e * 0.9, zd + 12, 3.4], [s * mx + e * 0.35, mz, 3.4]];
    for (const e of [-1, 1]) ribbonBand(A0, F, leg(e), { w: (u) => mix(1.7, 1.0, u), deep: (u) => mix(4.4, 2.4, u), m: WHITE, face: W.team, n: 5 });
    A0.use(WHITE);
    for (const zz of [A.z1 + 1, 38, cr.z1 - 1, zd + 8, zd + 15]) F.box(s * mx - 1.2, s * mx + 1.2, 2.4, 4.4, zz - 0.5, zz + 0.5, { rear: true });
    A0.use(P.accent); F.box(s * mx - 0.2, s * mx + 0.2, 1.6, 2.2, E.z0 + 1, E.z1 - 1);
    A0.use(WHITE); F.box(s * mx - 1.1, s * mx + 1.1, 1.9, 4.9, mz - 0.4, mz + 1.0, { rear: true, bevel: 0.25 });
    use(P.concL); F.box(s * mx - 2.8, s * mx + 2.8, 2.4, 6.2, z, z + 2.4, { bot: false, rear: true, bevel: 0.3 });
    // Stays.
    A0.use(WHITE);
    [gx - 1.5, gx - 8, gx - 14.5, gx - 21].forEach((x, i) => { for (const y of [1.6, 5.2]) F.bar([s * mx, 3.4 + (y < 3 ? -0.8 : 0.8), mz - 1.5 - i * 2.6], [s * x, y, bow(x)], 0.2, 4); });
    [3, 9, 15].forEach((x, i) => F.bar([s * mx, 4.2, mz - 1.5 - i * 3], [s * x, 5.2, bow(x)], 0.2, 4));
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
    array(S, F, s * (gx - 1.0), 2.2, zd - 1.0, { n: 8, w: 2.0, hang: 1.2 });
    for (const q of [6, 16, 34, 45]) {
      const zl = zd + lift2(q) + 1.6;
      S.lampBank(F, s * q, 0.0, zl, 7.5, 2.0, { power: 0.6, cols: 7, rows: 2 });
      use(IRON); for (const e of [-2.5, 2.5]) F.box(s * q + e - 0.2, s * q + e + 0.2, 0.8, 1.6, zl - 1, zl + 1);
    }
    S.flag(F.P(s * mx, 3.4, mz + 1.0), { pole: 6, len: 4, tall: 2.6 });
  }
}

export function* build(S, v) {
  const { T, P, use } = S;
  const W = works(S);
  const { cD, z } = lowerBowl(S, { tunnel: { style: "square", body: [P.conc[0], K.concrete] }, wall: { cap: IRON2, railStyle: 0, led: true } });
  const reach = 46, reach2 = 28;
  yield;
  for (const [c, side] of [[EAST, 1], [WEST, -1]]) {
    const [a, b] = sideSpan(c, reach);
    const z1 = suiteRun(S, W, c, a, b, cD, z, { floors: 2, fh: 4.0, lip: 1.6, slab: IRON2, pier: IRON, ceil: DECK2, people: true, railStyle: 1, accent: P.trim });
    for (const [t, dir] of [[a, -1], [b, 1]]) { use(CLAD); T.sideBox(t, dir, cD - 1.6, cD + 2, z, z1); }
    stand(S, W, c, reach, reach2, cD, z1, side < 0);
    yield;
    sideRoof(S, W, side);
    yield;
  }
  for (const [end, c] of [[1, NORTH], [-1, SOUTH]]) {
    const [a, b] = endSpan(c, 90 - reach);
    plaza(S, a, b, cD, 68, z, { rail: -1, fans: false });
    S.arcRail(a + 0.2, b - 0.2, cD - 3.2, z, 1.1, 1);
    S.standArc(a + 0.5, b - 0.5, cD - 2.6, cD - 0.5, z, { gap: 1.0, rows: 2, upper: true });
    use(CLAD); T.rear(a, b, 68, 0, z);
    (end > 0 ? north : south)(S, W, z, a, b);
    yield;
  }
  backdrop(S, v);
  return { top: 54, depth: 66 };
}
