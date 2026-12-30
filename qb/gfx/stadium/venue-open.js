// Open: a horseshoe of weathered steel and concrete. Tall roofed stands
// close the south end and both sides; the north end stays low and opens
// onto a river city or a mountain range, with the board carried over the
// view on two slender forked piers.
import { CENTER_X, MID_Y, mix3 } from "../render/shared.js";
import { PERIMETER, ARC, at, corner, from, normalAt, EAST, NORTH, WEST, SOUTH, bays, grow, samples, runAt, outside } from "./bowl.js";
import { K, mix, clamp, smooth, add, sub, cross, norm, dot, lerp, dist, UP, DOWN, inward, outward, along, back } from "./kit.js";
import { tier, grey, dye, M } from "./parts.js";
import { SIGN, aspect, signUV } from "./signs.js";
import { MEMBRANE, walk, deckOver, boardWing, plinth, bezel, crest, house, hangBanks, curve } from "./common.js";
import { ribbonBand, arcSign } from "./forms.js";
import { vista } from "./backdrop-open.js";

export const sceneryKind = "city";
export const vary = 2;

const PI = Math.PI;
const k3 = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
const luma = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

// Weathering steel and board-formed concrete.
const RUST_C = [0.25, 0.095, 0.04];
const RUST = [RUST_C, K.metal, { rough: 0.7 }];
const RUST_D = [[0.13, 0.055, 0.03], K.metal, { rough: 0.75 }];
const RUST_F = [[0.27, 0.105, 0.045], K.fins];
const RUST_S = [[0.22, 0.09, 0.04], K.steel, { rough: 0.6 }];
const IRON = [[0.075, 0.072, 0.07], K.steel, { rough: 0.5 }];
const GALV = [[0.3, 0.3, 0.3], K.steel, { rough: 0.45 }];
const CONC = [grey(0.36, 0.05), K.concrete];
const CONC_L = [grey(0.48, 0.05), K.concrete];
const CONC_D = [grey(0.2, 0.04), K.worn];
const SOFFIT = [[0.26, 0.2, 0.15], K.soffit];
const HEDGE = [[0.06, 0.11, 0.035], K.hedge];

export function palette() {
  return {
    conc: CONC, concL: CONC_L, concD: CONC_D, steel: IRON, clad: [[0.16, 0.1, 0.07], K.panel, { extra: 1 }],
    soffit: SOFFIT, portal: RUST, railTone: 0.25,
    seat2: dye((a, b, c) => k3(mix3(c, grey(0.1), 0.45), 0.42)),
  };
}

// ---- Small builders -----------------------------------------------------------

// A tapered square member along a path: w and h may be functions of 0..1.
function spar(G, path, w, h = w, { side, caps = true } = {}) {
  const n = path.length, W = typeof w === "function" ? w : () => w, H = typeof h === "function" ? h : () => h;
  const rings = path.map((p, i) => {
    const D = norm(sub(path[Math.min(n - 1, i + 1)], path[Math.max(0, i - 1)]));
    const U = norm(side ? sub(side, add([0, 0, 0], D, dot(side, D))) : cross(D, Math.abs(D[2]) > 0.95 ? [1, 0, 0] : UP)), V = cross(U, D);
    const u = i / (n - 1), a = W(u) / 2, b = H(u) / 2;
    return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([s, t]) => add(add(p, U, s * a), V, t * b));
  });
  let run = 0;
  for (let i = 0; i + 1 < n; i++) {
    const len = dist(path[i], path[i + 1]), mid = lerp(path[i], path[i + 1], 0.5);
    for (let k = 0; k < 4; k++) {
      const a = rings[i][k], b = rings[i + 1][k], c = rings[i + 1][(k + 1) % 4], d = rings[i][(k + 1) % 4];
      G.face(a, b, c, d, sub(lerp(a, c, 0.5), mid), { uv: [run, 0, run + len, dist(a, d)] });
    }
    run += len;
  }
  if (caps) { G.face(...rings[0], sub(path[0], path[1])); G.face(...rings[n - 1], sub(path[n - 1], path[n - 2])); }
}

// A Warren girder between two lines of points in a frame, doubled in depth.
function trussRun(S, F, n, top, bot, y0, y1, { m = RUST_S, web = IRON, r = 0.4, w = 0.16, posts = true } = {}) {
  const T = [], L = [];
  for (let i = 0; i <= n; i++) { T.push(top(i / n)); L.push(bot(i / n)); }
  for (const y of y0 === y1 ? [y0] : [y0, y1]) {
    const P = ([x, z]) => F.P(x, y, z);
    S.use(m); spar(S.B, T.map(P), r * 1.6, r * 1.8, { side: F.H(0, 1) }); spar(S.B, L.map(P), r * 1.6, r * 1.8, { side: F.H(0, 1) });
    S.use(web);
    for (let i = 0; i < n; i++) {
      S.B.bar(P(i % 2 ? L[i] : T[i]), P(i % 2 ? T[i + 1] : L[i + 1]), w, 4);
      if (posts && i) S.B.bar(P(T[i]), P(L[i]), w * 0.8, 4);
    }
  }
  if (y0 !== y1) {
    S.use(web);
    for (let i = 0; i <= n; i += 2) { S.B.bar(F.P(L[i][0], y0, L[i][1]), F.P(L[i][0], y1, L[i][1]), w, 4); S.B.bar(F.P(T[i][0], y0, T[i][1]), F.P(T[i][0], y1, T[i][1]), w, 4); }
  }
}

// Rows of tier Tr over [t0, t1] whose depth follows `rowsAt(t)` smoothly:
// each row stops where the curve crosses it.
function tapered(S, Tr, t0, t1, rowsAt, { w = 11, sec0 = 500 } = {}) {
  const { B, T, P, use } = S;
  const N = 80, ts = Array.from({ length: N + 1 }, (_, i) => mix(t0, t1, i / N)), rs = ts.map(rowsAt);
  // Where the curve crosses `r` rows, as a list of spans that hold row r.
  const spans = (r) => {
    const out = []; let a = rs[0] >= r ? ts[0] : null;
    for (let i = 1; i <= N; i++) {
      const was = rs[i - 1] >= r, is = rs[i] >= r;
      if (was === is) continue;
      const x = mix(ts[i - 1], ts[i], (r - rs[i - 1]) / (rs[i] - rs[i - 1]));
      if (is) a = x; else { out.push([a, x]); a = null; }
    }
    if (a !== null) out.push([a, ts[N]]);
    return out;
  };
  const secs = bays(t0, t1, 8, w);
  for (let r = 0; r < Tr.rows; r++) {
    const d = Tr.d(r), z = Tr.z(r);
    for (const [p, q] of spans(r + 1.59)) secs.forEach((s, i) => {
      const a = Math.max(p, s.a), b = Math.min(q, s.b);
      if (b - a < 0.05) return;
      use(P.riser); T.strip(a, b, d, z - Tr.rise, d, z, { ao: [0.55, 1], v0: z - Tr.rise, v1: z });
      use(P.floor); T.strip(a, b, d, z, d + Tr.run, z, { ao: [1, 0.6] });
      const g = grow((a + b) / 2, d), gap = 0.7 / g;
      const A = Math.max(a, s.a + gap), Bq = Math.min(b, s.b - gap);
      if (Bq - A < 0.4) return;
      if (r < 12) {
        B.use(i % 2 ? P.seat2 : P.seat, K.paint, { rough: 0.45 });
        T.strip(A, Bq, d + 0.78, z + 0.4, d + 0.84, z + 0.95, { ao: [0.6, 1] });
        T.strip(A, Bq, d + 0.4, z + 0.45, d + 0.78, z + 0.45, { ao: [1, 0.6] });
      }
      const n = Math.floor(((Bq - A) * g) / 0.6);
      for (let k = 0; k < n; k++) {
        const t = A + ((Bq - A) * (k + 0.5)) / n, o = at(t, d + Tr.run * 0.6, z);
        S.seats.push({ x: o[0], y: o[1], z, yaw: normalAt(t) + PI, sky: 1, section: sec0 + i, upper: false, row: r });
      }
    });
  }
}

// A smooth band swept along the bowl through a profile that may change
// with t. prof(t) gives [[d, z], ...]; each edge takes mats[k].
function loft(S, ts, prof, mats) {
  const P = ts.map(prof);
  for (let k = 0; k + 1 < P[0].length; k++) {
    const m = mats[Math.min(k, mats.length - 1)];
    if (!m) continue;
    S.use(m);
    const A = ts.map((t, i) => at(t, P[i][k][0], P[i][k][1])), C = ts.map((t, i) => at(t, P[i][k + 1][0], P[i][k + 1][1]));
    // Outside on the left going along the profile, as in T.profile.
    S.B.sheet([A, C], (j, i) => {
      const [d0, z0] = P[i][k], [d1, z1] = P[i][k + 1], o = outward(ts[i]);
      return [-o[0] * (z1 - z0), -o[1] * (z1 - z0), d1 - d0];
    });
  }
}
const steps = (a, b, n) => Array.from({ length: n + 1 }, (_, i) => mix(a, b, i / n));

// A walk across a sideline stand. The rows behind it stand on a taller
// wall that carries a lit band, and climb back to the same concourse.
function crossWalk(S, L, c, { TRIM, PAINT }) {
  const { T, use, P } = S;
  const a = c - 50, b = c + 50, r0 = 11, r1 = 14;
  L.holes.push({ t0: a, t1: b, r0, r1: L.rows });
  const d0 = L.d(r0), d1 = L.d(r1), z0 = L.z(r0 - 1), z1 = z0 + 3.3, zE = L.z(L.rows);
  const rows = L.rows - r1, rise = (zE - z1) / (rows - 1);
  const L2 = tier({ d0: d1, z0: z1, rows, rise });
  const dW = d1 - 0.4;
  use(P.floor); T.strip(a, b, d0, z0, dW, z0, { ao: [1, 0.7] });
  use(CONC); T.wall(a, b, dW, z0, z1 - 1.7);
  S.band(a, b, dW, z1 - 1.7, z1, 0.2, 0.12, (p, q, d, lo, hi) => S.ribbon(p, q, d, lo, hi, { game: false, gain: 0.85, pick: (i) => (i % 2 ? 7 : 1) }), TRIM);
  use(TRIM); T.strip(a, b, dW, z1, d1, z1);
  S.arcRail(a, b, d1 - 0.2, z1, 1.0, 2);
  [-31.25, -18.75, 18.75, 31.25].forEach((k, i) => S.portal(L2, c + k, 1, { cap: TRIM, label: i + 1 }));
  S.seating(L2, a, b, { w: 12.5, portals: 0, club: (s) => s.k > 1 && s.k < s.n - 2 });
  for (const [t, dir] of [[a, 1], [b, -1]]) {
    use(CONC); T.side(t, dir, [[d0, z0], [dW, z0], [dW, z1], [d0, z0 + 0.8]]);
    T.side(t, -dir, [[dW, L.z(r1) - 1], [L.dEnd, zE - 1], [L.dEnd, zE + 1], [dW, z1 + 1]]);
    T.side(t, dir, [[dW, z1 - 0.5], [L.dEnd, zE - 0.5], [L.dEnd, zE + 1], [dW, z1 + 1]]);
    use(PAINT); S.B.bar(at(t, dW, z1 + 1), at(t, L.dEnd, zE + 1), 0.15, 4);
  }
}

// ---- The bowl -------------------------------------------------------------------

export function* build(S, v) {
  const { T, P, use } = S;
  // The team's bright color on painted steel, and a deeper body color.
  const bright = dye((a, b, c) => { const l = luma(c); return l > 0.34 ? k3(c, 0.34 / l) : c; });
  const body = dye((a) => { const l = luma(a); return l < 0.02 ? mix3(a, [0.1, 0.11, 0.13], 0.45) : l > 0.2 ? k3(a, 0.2 / l) : a; });
  const PAINT = [bright, K.steel, { rough: 0.42 }];
  const TRIM = [bright, K.panel];
  const BODY = [body, K.panel, { extra: 1 }];
  const BODY_F = [body, K.fins];
  const kit = { PAINT, TRIM, BODY, BODY_F };

  // The horseshoe runs from the north-west tip round the south to the north-east tip.
  const TIP = 14, CUT = 52;
  const h0 = corner(3, TIP), h1 = corner(1, TIP) + PERIMETER;
  const s0 = corner(5, CUT), s1 = corner(7, CUT);

  // ---- Lower bowl ----
  const L = tier({ rows: 29, z0: 2.2, rise: 0.46 });
  [[5, 0], [7, 1]].forEach(([leg, i]) => S.tunnel(L, corner(leg, 48), { style: "chamfer", body: CONC_L, trim: TRIM, ring: i ? [grey(0.08), K.panel] : TRIM, label: i ? SIGN.visitors : SIGN.home }));
  for (const c of [WEST, EAST + PERIMETER]) crossWalk(S, L, c, kit);
  S.seating(L, h0, h1, { club: (s) => (s.leg === 0 || s.leg === 4) && s.k > 1 && s.k < s.n - 2, portals: 2, w: 12.5, tint: (s) => (s.curved && s.k % 2 ? P.seat2 : null) });
  // The middle of the north end is left open behind a low wall.
  const GAP = 18, o0 = NORTH - GAP, o1 = NORTH + GAP;
  S.fieldWall(L, o1, o0 + PERIMETER, { cap: CONC_L, railStyle: 1 });
  const cD = L.dEnd + 3.2, z = walk(S, L, h0, h1, cD);

  // The north end: the bowl sweeps down quickly from both tips to a few
  // low rows, which stop either side of the open middle.
  const n0 = corner(1, TIP), n1 = corner(3, TIP);
  const LOW = 3, FALL = (40 * ARC) / 90;
  const fall = (t) => { const u = clamp(Math.min(t - n0, n1 - t) / FALL); return mix(smooth(0, 1, u), 1 - (1 - u) ** 2, 0.6); };
  const rowsAt = (t) => mix(L.rows + 0.6, LOW + 0.6, fall(t));
  const m0 = n0 + FALL, m1 = n1 - FALL;
  tapered(S, L, n0, m0, rowsAt, { sec0: 600 });
  tapered(S, L, m1, n1, rowsAt, { sec0: 620 });
  const N = tier({ rows: LOW, z0: L.z0, rise: L.rise });
  for (const [a, b] of [[m0, o0], [o1, m1]]) S.seating(N, a, b, { w: 11, portals: 0, tint: (s) => (s.k % 2 ? P.seat2 : null) });
  // A walk behind the rows, widening toward the tips, edged by a swept rim.
  const rimD = (t) => L.d(rowsAt(t) - 0.6) + mix(3.2, 1.6, fall(t));
  const rimZ = (t) => L.z(rowsAt(t) - 0.6);
  const rimH = (t) => mix(1.6, 0.45, fall(t));
  for (const ts of [[...steps(n0, m0, 28), ...samples(m0, o0, 8, 8).slice(1)], [...samples(o1, m1, 8, 8).slice(0, -1), ...steps(m1, n1, 28)]]) {
    loft(S, ts, (t) => [[L.d(rowsAt(t) - 0.6), rimZ(t) - 1.0], [L.d(rowsAt(t) - 0.6), rimZ(t)], [rimD(t), rimZ(t)]], [P.riser, P.floor]);
    loft(S, ts, (t) => { const d = rimD(t), zz = rimZ(t), h = rimH(t); return [[d, zz - 0.3], [d, zz + h - 0.3], [d - 0.15, zz + h - 0.3], [d - 0.15, zz + h], [d + 0.7, zz + h], [d + 0.7, -1]]; }, [RUST_F, TRIM, TRIM, CONC_L, CONC_D]);
    for (let i = 0; i + 1 < ts.length; i++) if (fall(ts[i]) < 0.85 && fall(ts[i + 1]) < 0.85) S.rail(at(ts[i], rimD(ts[i]) + 0.4, rimZ(ts[i]) + rimH(ts[i])), at(ts[i + 1], rimD(ts[i + 1]) + 0.4, rimZ(ts[i + 1]) + rimH(ts[i + 1])), 0.8, 1, i * 3);
  }
  overlook(S, N, o0, o1, rimD(o0), kit);

  yield;

  // ---- Suites and upper decks ----
  const meet = cD + 3.5;
  const FH = 3.9, zS = z + 3 * FH;
  const U = deckOver(zS, meet, { d0: 26.5, rows: 30, rise: 0.62, clear: 1.0 });
  const backD = U.dEnd + 2.5;
  const roof = roofPlan(h0, h1, backD + 5, U.zEnd);
  const suiteO = { floors: 3, fh: FH, lip: 1.7, slab: CONC_L, pier: RUST_D, pierW: 0.4, ceil: SOFFIT, people: true, accent: TRIM, bay: 9 };
  for (const [a, b, tipFirst] of [[h0, s0, true], [s1, h1, false]]) {
    const mid = tipFirst ? WEST : EAST + PERIMETER;
    S.suites(a, b, cD, z, suiteO);
    // Concrete buttresses every third bay.
    bays(a, b, cD, 27).forEach((q, i) => {
      if (!i) return;
      const w = 0.7 / grow(q.a + 0.01, cD);
      use(CONC); T.block(q.a - w, q.a + w, cD - 2.3, cD, z, zS, { cell: 6 });
      use(RUST); T.block(q.a - w * 0.4, q.a + w * 0.4, cD - 2.9, cD - 2.3, z + 0.8, zS - 0.6, { cell: 6, bot: true });
    });
    use(P.floor); T.deck(a, b, cD, meet, zS);
    const tip = tipFirst ? a : b, inner = tipFirst ? b : a;
    const laid = S.signs.pos.length / 3;
    const D = S.upperDeck(U, a, b, { meet, base: zS, ribbonO: { game: false }, lipM: TRIM, cheek: CONC_L, soffit: SOFFIT, flankM: RUST_F, backH: 0, w: 15, portals: 3, portalRow: 9, underM: [RUST_D[0], K.slat], tint: (s) => (s.curved ? (s.k % 2 ? P.seat2 : null) : s.k === 0 || s.k === s.n - 1 ? P.seat2 : null) });
    marquee(S, mid, { a, b, cD, z, D, laid }, kit);
    walk(S, U, a, b, backD);
    backOf(S, a, b, backD, U.z(U.rows), roof, kit, mid);
    for (const [t, dir] of [[a, -1], [b, 1]]) { use(CONC); T.sideBox(t, dir, cD - 1.7, meet, z - 1, zS, 6); }
    headhouse(S, tip, tipFirst ? -1 : 1, { cD, meet, z, zS, U, backD, roof, i: tipFirst ? 0 : 1 }, kit);
    use(CONC_D); T.sideBox(inner, tipFirst ? 1 : -1, meet, backD + 1, z, zS, 6);
    yield;
  }

  southEnd(S, s0, s1, { cD, z, backD, roof }, kit);
  yield;
  buildRoof(S, roof, kit);
  yield;
  northBoard(S, kit);
  northYard(S, { n0, n1 });

  // ---- Main banks under the roof edge ----
  const roofT = (t) => (t < h0 ? t + PERIMETER : t), BANK_D = 23;
  const over = (b) => roof.z(roofT(b.t), BANK_D);
  hangBanks(S, BANK_D, (b) => roof.was(roofT(b.t), BANK_D) - 4.4, { up: (b) => over(b) + 0.2, w: 13, h: 3.6, body: IRON });

  yield;
  yield* vista(S, v);
  return { top: 52, depth: 66 };
}

// The open middle of the north end: a low padded wall and a terrace
// behind it that stays under the sight line to the far shore.
function overlook(S, N, a, b, dEnd, { TRIM, PAINT }) {
  const { T, use } = S;
  const padH = 1.45, top = 1.7, fl = 1.3;
  bays(a, b, 0, padH * aspect("pad")).forEach((s, i) => S.arc(S.signs, s.a, s.b, 0, 0, padH, signUV("pad", [2, 1, 4, 2, 5, 4, 1][i % 7]), S.ex(M.print, 0.04)));
  use(TRIM); T.strip(a, b, 0, padH, 0, top); T.strip(a, b, 0, top, 0.5, top); T.strip(a, b, 0.5, top, 0.5, fl);
  use([[0.3, 0.27, 0.23], K.stone]); T.deck(a, b, 0.5, 16, fl, 8);
  use(CONC); T.rear(a, b, 16, 0, fl);
  // Planting beds set into the terrace, kept below the wall's top.
  for (const [p, q] of [[a + 2, NORTH - 5], [NORTH + 5, b - 2]]) {
    use(HEDGE); T.block(p, q, 5, 13, fl, fl + 0.3, { back: true });
    use([[0.36, 0.22, 0.12], K.wood]); T.block(p, q, 2.6, 3.4, fl, fl + 0.35, { back: true });
  }
  // Cheek walls close the low rows either side.
  for (const [t, dir] of [[a, 1], [b, -1]]) {
    const zE = N.z(N.rows) + 0.45, [p, q] = dir > 0 ? [t, t + 0.6] : [t - 0.6, t];
    use(CONC); T.side(dir > 0 ? q : p, dir, [[0.45, 0], [dEnd + 0.7, 0], [dEnd + 0.7, zE], [0.45, N.z0 + 0.5]]);
    T.side(t, -dir, [[0.45, N.z0 - 0.5], [dEnd + 0.7, N.z(N.rows) - 0.5], [dEnd + 0.7, zE], [0.45, N.z0 + 0.5]]);
    use(TRIM); T.sweep(p, q, 0.45, N.z0 + 0.5, dEnd + 0.7, zE, UP);
    use(CONC_L); T.block(p - 0.2, q + 0.2, 0.5, 1.4, 0, N.z0 + 0.75, { back: true });
    use(PAINT); T.block(p - 0.3, q + 0.3, 0.5, 1.5, N.z0 + 0.75, N.z0 + 1.0, { back: true, bot: true });
  }
}

// A marquee over midfield on the deck's front, carrying the live score
// under a low swept cap.
function marquee(S, c, { a, b, cD, z, D, laid }, { PAINT, TRIM, BODY }) {
  const { use, P } = S;
  const F = S.T.frameAt(c, cD);
  const fy = D.fd - cD - 1.3, h = 2.5, w = h * 16;
  const R = S.housing(F, 0, fy, fy + 1.4, D.zb + 0.25, h, [[w, S.board(F, "ribbon")]], { lip: 0.4, deep: 0.2, body: BODY });
  use(P.accent); F.box(R.x0, R.x1, fy - 0.2, fy + 1.2, R.z0 - 0.3, R.z0);
  // The deck's ribbon stops either side of the marquee, so no words are cut.
  const C = S.signs, end = C.pos.length / 3;
  let k = end;
  while (k > laid && C.ex[(k - 4) * 4] === M.ribbon) k -= 4;
  if (k < end) {
    const z0 = C.pos[k * 3 + 2], z1 = C.pos[k * 3 + 11], d = outside(C.pos[k * 3], C.pos[k * 3 + 1]), half = R.x1 + 0.7;
    C.pos.length = k * 3; C.uv.length = C.loc.length = k * 2; C.ex.length = k * 4; C.idx.length = (k / 4) * 6;
    S.ribbon(a, c - half, d, z0, z1, { game: false }); S.ribbon(c + half, b, d, z0, z1, { game: false });
    use(P.dark); S.T.strip(c - half, c + half, d, z0, d, z1);
  }
  const capZ = (x) => { const u = Math.abs(x) / (R.x1 + 4); return R.z1 + 0.4 + 0.8 * (1 - u * u) - 0.7 * smooth(0.8, 1, u); };
  ribbonBand(S, F, steps(-1, 1, 12).map((u) => [u * (R.x1 + 4), capZ(u * (R.x1 + 4))]), { w: (u) => 0.5 + 0.5 * Math.sin(u * PI), deep: 2.2, y: fy + 0.5, m: RUST, face: TRIM, edge: RUST_D, raw: true, bevel: 0.15 });
  use(RUST_F); F.slab([[-R.x1, R.z1], [R.x1, R.z1], ...steps(R.x1, -R.x1, 8).map((x) => [x, capZ(x)])], fy + 0.3, fy + 1.2, { rear: true });
  for (const s of [-1, 1]) {
    use(TRIM); F.box(s * R.x1, s * (R.x1 + 0.7), fy - 0.3, fy + 1.4, R.z0 - 0.3, capZ(R.x1), { rear: true });
    // Raking struts from the concourse up to the marquee.
    use(PAINT); spar(S.B, [F.P(s * 13, -1.8, z), F.P(s * 16, fy + 0.8, R.z0)], 0.7, 0.8, { side: F.H(1, 0) });
  }
}

// The wall behind an upper deck: a low wall, then bays of
// clerestory between steel frames, cross-braced in every third bay.
// Over midfield the bays carry the club's murals.
function backOf(S, a, b, d, zE, roof, { TRIM, BODY_F, BODY }, mid) {
  const { T, B, use, P } = S;
  const z1 = zE + 2.4;
  use(CONC_D); T.wall(a, b, d, zE - 0.5, z1);
  use(TRIM); T.block(a, b, d - 0.8, d, z1 - 0.6, z1, { bot: true });
  const bs = bays(a, b, d, 13);
  bs.forEach((s, i) => {
    const zr = Math.min(roof.z(s.a, d), roof.z(s.b, d)), zt = Math.max(roof.z(s.a, d), roof.z(s.b, d), roof.z((s.a + s.b) / 2, d)) + 0.4;
    const z2 = Math.min(z1 + 6.5, zr - 2.5), e = 0.7 / grow(s.a + 0.01, d);
    const off = from((s.a + s.b) / 2, mid);
    if (z2 > z1 + 1.5) {
      const centre = Math.abs(off) < 20, braced = !centre && i % 3 === 1;
      if (centre) arcSign(S, s.a + e, s.b - e, d, z1, z2, Math.abs(off) < 10 ? "hero" : "ad", Math.abs(off) < 10 ? (off < 0 ? 0 : 1) : i, { m: BODY, gain: 0.85, pad: 0.35 });
      else if (braced) { use([RUST_C, K.slat, { extra: 1 }]); T.wall(s.a + e, s.b - e, d, z1, z2, { v0: z1 }); }
      else S.arcGlass(s.a + e, s.b - e, d, z1, z2, 3);
      use(CONC); T.block(s.a, s.a + e, d - 1.2, d, z1, z2, { top: false }); T.block(s.b - e, s.b, d - 1.2, d, z1, z2, { top: false });
      if (braced) {
        use(IRON);
        B.bar(at(s.a + e, d - 0.6, z1), at(s.b - e, d - 0.6, z2), 0.2, 4); B.bar(at(s.b - e, d - 0.6, z1), at(s.a + e, d - 0.6, z2), 0.2, 4);
      } else if (!centre) { use(IRON); T.block(s.a + e, s.b - e, d - 0.5, d, (z1 + z2) / 2 - 0.15, (z1 + z2) / 2 + 0.15, { bot: true }); }
      use(CONC_L); T.block(s.a, s.b, d - 1.3, d, z2, z2 + 0.8, { bot: true });
      use(BODY_F); T.wall(s.a, s.b, d, z2 + 0.8, Math.max(zt, z2 + 1));
    } else { use(RUST_F); T.wall(s.a, s.b, d, z1, zt); }
    use(P.clad); T.rear(s.a, s.b, d + 1, 0, zt);
  });
}

// ---- Roof -------------------------------------------------------------------------

function roofPlan(h0, h1, backD, zE) {
  const zb = Math.max(53, zE + 10);
  const tipness = (t) => 1 - smooth(0, 40, Math.min(t - h0, h1 - t));
  // The banks keep the height they had under the longer roof.
  const g0 = corner(3, 36), g1 = corner(1, 36) + PERIMETER, tipWas = (t) => 1 - smooth(0, 40, Math.min(t - g0, g1 - t));
  const side = (t) => { const o = Math.min(Math.abs(from(t, EAST)), Math.abs(from(t, WEST))); return Math.max(0, 1 - (o / 75) ** 2); };
  const south = (t) => 1 - smooth(14, 48, Math.abs(from(t, SOUTH)));
  const edgeOf = (t, k) => mix(mix(26, 20, side(t)), 32, south(t)) + 3 * k ** 2, edge = (t) => edgeOf(t, tipness(t));
  const zBack = (t) => zb + 1.5 * side(t) + 5 * south(t);
  const zEdge = (t, k) => zb + 5 + 4 * side(t) + 8 * south(t) + 5 * k ** 1.5;
  const zfOf = (t, u, k) => mix(zBack(t), zEdge(t, k), u) + 1.2 * Math.sin(u * PI), zf = (t, u) => zfOf(t, u, tipness(t));
  const zOf = (t, d, k) => zfOf(t, clamp((backD - d) / (backD - edgeOf(t, k))), k);
  return { h0, h1, backD, edge, zf, z: (t, d) => zOf(t, d, tipness(t)), was: (t, d) => zOf(t, d, tipWas(t)), tipness, south };
}

function buildRoof(S, R, { PAINT, TRIM, BODY }) {
  const { B, T, use } = S;
  const { h0, h1, backD, edge, zf } = R;
  const Pt = (t, u, dz = 0) => at(t, mix(backD, edge(t), u), zf(t, u) + dz);
  const bs = bays(h0, h1, 40, 14);
  const US = [0, 0.2, 0.4, 0.6, 0.8, 1], TH = 0.5;
  const glassSkin = MEMBRANE(0.9, [0.6, 0.64, 0.68]);
  const warm = [[0.42, 0.27, 0.16], K.cloth, { extra: 0 }];
  const warm2 = [[0.34, 0.21, 0.12], K.cloth, { extra: 0 }];
  bs.forEach((b, bi) => {
    const ns = b.curved ? 4 : 2, ts = steps(b.a, b.b, ns);
    const len = runAt(b.a, b.b, 40), m = (b.a + b.b) / 2, span = backD - edge(m);
    const sunny = at(m, 40)[0] < CENTER_X + 10; // west and south: let some sun through
    const daylit = Math.abs(from(m, SOUTH)) < 50; // skylights over the south end
    for (let k = 0; k + 1 < US.length; k++) {
      if (daylit && k < 4) continue;
      const G = [US[k], US[k + 1]].map((u) => ts.map((t) => Pt(t, u)));
      const clear = k >= 3 || (R.south(m) > 0.5 && k >= 1);
      const o = clear && (sunny || daylit) ? { cast: false } : undefined;
      use(clear ? glassSkin : (bi + k) % 2 ? warm : warm2, o);
      B.sheet(G, DOWN, { uv: (j, i) => [US[k + j] * span, (i / ns) * len] });
      use(clear ? glassSkin : [[0.42, 0.42, 0.41], K.decking], o);
      B.sheet(G.map((r) => r.map((p) => add(p, UP, TH))), UP);
    }
    // Deep fascia: a dark blade over a painted chamfer, lamps beneath.
    for (let j = 0; j < ns; j++) {
      const a = ts[j], c = ts[j + 1], u2 = 1 - 2.4 / span;
      const o = (t, f, dz) => at(t, edge(t) - f, zf(t, 1) + dz);
      const q = (A, Bq, mat, hint) => { use(mat); B.face(o(a, ...A), o(c, ...A), o(c, ...Bq), o(a, ...Bq), hint(a)); };
      q([0.6, -1.0], [0.6, 0.6], BODY, inward);
      q([0.6, 0.6], [0, TH + 0.6], RUST, () => UP);
      q([0, TH + 0.6], [-1.4, TH], RUST, () => UP);
      q([0, -2.0], [0.6, -1.0], TRIM, (t) => add(inward(t), DOWN));
      const l0 = Pt(a, u2, -2.0), l1 = Pt(c, u2, -2.0);
      B.use([0.5, 0.5, 0.5], K.lamp, { glow: 1.4 });
      B.face(l0, l1, o(c, 0, -2.0), o(a, 0, -2.0), DOWN, { uv: [0, 0, Math.max(1, Math.round(dist(l0, l1) / 1.2)), 1] });
      use(IRON); B.face(l0, l1, Pt(c, u2, 0.1), Pt(a, u2, 0.1), outward(a));
      use(IRON); B.face(Pt(a, 0), Pt(c, 0), Pt(c, 0, TH), Pt(a, 0, TH), outward(a));
      if (daylit) B.face(Pt(a, 0.8), Pt(c, 0.8), Pt(c, 0.8, TH), Pt(a, 0.8, TH), outward(a));
    }
    if (daylit) for (const [e, dir] of [[b.a, 1], [b.b, -1]]) {
      if (Math.abs(from(e - dir * 4, SOUTH)) < 50) continue;
      use(IRON);
      for (let k = 0; k < 4; k++) B.face(Pt(e, US[k]), Pt(e, US[k + 1]), Pt(e, US[k + 1], TH), Pt(e, US[k], TH), dir > 0 ? along(e) : back(e));
    }
    if (bi % 3 === 1) { const c = Pt(m, 0.97, -2.2); S.lamps.push({ at: c, aim: norm(sub([CENTER_X, MID_Y, 0], c)), w: 4, h: 1.2, cols: 4, rows: 1, power: 0.4, draw: "glare" }); }
    // Purlins, banners and speakers.
    use(IRON);
    for (const u of [0.2, 0.4, 0.6, 0.8]) for (let j = 0; j < ns; j++) B.bar(Pt(ts[j], u, -0.3), Pt(ts[j + 1], u, -0.3), 0.2, 4);
    if (R.south(m) < 0.1 && R.tipness(m) < 0.5 && Math.min(Math.abs(from(m, EAST)), Math.abs(from(m, WEST))) > 20) {
      const p = Pt(m, 0.5), F = T.frame(p, normalAt(m));
      if (bi % 2) S.banner(F, 0, 0, p[2] - 4, 8, bi >> 1, 4); else S.speakers(F, 0, 0, p[2] - 4, 4);
    }
  });
  // Open trusses under the roof at every bay.
  const ribs = [...bs.map((b) => b.a), h1];
  ribs.forEach((t, i) => {
    const sideV = along(t), end = i === 0 || i === ribs.length - 1;
    const n = 8, hi = [], lo = [];
    for (let k = 0; k <= n; k++) {
      const u = mix(0.1, 0.93, k / n);
      hi.push(Pt(t, u, -0.45)); lo.push(Pt(t, u, -0.9 - mix(4.2, 1.2, (k / n) ** 0.8)));
    }
    use(end ? PAINT : RUST_S);
    spar(B, hi, end ? 1.3 : 0.8, 0.7, { side: sideV });
    spar(B, lo, end ? 1.3 : 0.7, 0.7, { side: sideV });
    use(end ? PAINT : GALV);
    for (let k = 0; k < n; k++) { B.bar(k % 2 ? lo[k] : hi[k], k % 2 ? hi[k + 1] : lo[k + 1], end ? 0.3 : 0.18, 4); B.bar(hi[k], lo[k], 0.14, 4); }
    if (!end && i % 2 === 0 && Math.abs(from(t, SOUTH)) > 30) {
      // Back stay down the outside.
      use(RUST_S); spar(B, [Pt(t, 0.02, 0.5), at(t, backD + 3.5, zf(t, 0) - 14), at(t, backD + 3, 20)], 1.2, 1.6, { side: sideV });
    }
  });
  // A bowstring arch standing on the leading edge over each side and the south end.
  const arch = (c, half, lift, n) => {
    const hi = [], lo = [];
    for (let k = 0; k <= n; k++) {
      const u = (k / n) * 2 - 1, t = c + u * half, d = edge(t) + 0.6, zz = zf(t, 1) + TH + 0.5;
      lo.push(at(t, d, zz)); hi.push(at(t, d, zz + 0.6 + lift * (1 - u * u)));
    }
    use(PAINT); spar(B, hi, 1.1, (u) => 0.8 + 0.8 * Math.sin(u * PI), { side: outward(c) });
    use(RUST_S); spar(B, lo, 0.8, 0.6, { side: outward(c) });
    use(IRON);
    for (let k = 1; k < n; k++) B.bar(lo[k], hi[k], 0.16, 4);
    for (let k = 0; k < n; k++) B.bar(k < n / 2 ? lo[k] : hi[k], k < n / 2 ? hi[k + 1] : lo[k + 1], 0.14, 4);
    // Ties back to the roof.
    use(GALV); for (let k = 3; k < n - 2; k += 3) B.bar(hi[k], Pt(c + ((k / n) * 2 - 1) * half, 0.55, TH), 0.12, 4);
  };
  arch(EAST + PERIMETER, 50, 11, 24);
  arch(WEST, 50, 11, 24);
  arch(SOUTH, 30, 7, 16);
  // Close the roof's ends.
  for (const [e, dir] of [[h0, -1], [h1, 1]]) {
    use(BODY);
    for (let k = 0; k + 1 < US.length; k++) B.face(Pt(e, US[k], -0.6), Pt(e, US[k + 1], -0.6), Pt(e, US[k + 1], TH + 0.2), Pt(e, US[k], TH + 0.2), dir > 0 ? along(e) : back(e));
  }
}

// ---- The tips of the horseshoe ------------------------------------------------------

function headhouse(S, t, dir, { cD, meet, z, zS, U, backD, roof, i }, { PAINT, TRIM, BODY, BODY_F }) {
  const { B, T, use, P } = S;
  const dE = U.dEnd;
  const off = (w, d) => t + (dir * w) / grow(t + dir * 0.1, d);
  const runOf = (w0, w1, d) => (dir > 0 ? [off(w0, d), off(w1, d)] : [off(w1, d), off(w0, d)]);
  const out = dir > 0 ? along(t) : back(t);
  // Close everything below and behind the deck's end.
  use(CONC); T.sideBox(t, dir, cD - 1.7, backD + 1, -1, z, 8);
  use(CONC_D); T.sideBox(t, dir, meet, backD + 1, z, zS, 6);
  use(RUST_F); T.sideBox(t, dir, dE + 1.0, backD + 1, zS, roof.z(t, backD) + 0.3, 8);
  use(CONC); T.sideBox(t, dir, dE + 0.6, dE + 1.0, zS, U.z(U.rows) + 0.7);

  // Exposed raker and raking columns under the deck's end, like a cut section.
  const rake = (d) => U.z0 + (d - U.d0) * (U.rise / U.run);
  const tc = off(1.6, 45);
  use(RUST_S); spar(B, [at(tc, 30, rake(30) - 3), at(tc, dE + 1, rake(dE + 1) - 3)], 1.0, 1.8, { side: out });
  for (let d = 40; d < dE; d += 6) {
    const [p, q] = runOf(0.9, 2.4, d);
    use(CONC); T.block(p, q, d, d + 1.4, -1, rake(d) - 3.2, { top: false, back: true });
    use(IRON); B.bar(at(tc, d + 1.4, z), at(tc, Math.min(dE, d + 6), rake(Math.min(dE, d + 6)) - 4), 0.25, 4);
    // Lit floors of the concourse show between the columns.
    const G = T.frame(at(t, d + 3.7), normalAt(t) - (dir * PI) / 2);
    for (let f = 0; f < 3; f++) {
      const z0 = z - 8 + f * 4;
      use(CONC_L); G.housing(-2.2, 2.2, -1.3, -0.7, z0, z0 + 3.6, 0.35, 0.3, S.pane(G, f ? 0 : 2));
    }
  }

  // A slim glazed stair tower tucked against the prow's nose, turned a
  // little to the field.
  const F = T.frameAt(off(3.4, 32), 31.5, -dir * 0.45);
  const half = 3.2, deep = 7;
  const o = -dir; // the side of the frame that faces the opening
  use(CONC); F.box(-half, half, 0, deep, -1, z + 1.5, { bot: false, rear: true, bevel: 0.6, cell: 6 });
  use(RUST); F.box(-half - 0.4, half + 0.4, -0.6, deep, z + 1.5, z + 2.3, { rear: true });
  const zb = z + 2.3;
  const zz = house(S, F, -half + 0.3, half - 0.3, 0.8, deep, zb, { floors: 3, fh: 4.2, bay: 8, pier: 0.8, sill: 0.4, head: 0.6, deep: 0.5, body: RUST_D, cap: RUST, rear: true });
  use(CONC_L); for (let f = 1; f < 3; f++) F.box(-half + 0.1, half - 0.1, 0.1, 0.8, zb + f * 4.2 - 0.3, zb + f * 4.2 + 0.2);
  const sw = 2 * half - 1.4, sh = sw / aspect("wing"), zTop = zz + sh + 1.2;
  use(BODY); F.box(-half + 0.3, half - 0.3, 0.8, deep, zz, zTop, { front: false, bot: false, rear: true });
  F.opening(-half + 0.3, half - 0.3, zz, zTop, -sw / 2, sw / 2, zz + 0.6, zz + 0.6 + sh, 0.8, 0.3, S.sign(F, "wing", i + 2));
  use(P.accent); F.box(-sw / 2, sw / 2, 0.2, 0.8, zz, zz + 0.3);
  // Concrete pier on the deck side; one swept steel blade on the view side.
  use(CONC); F.box(-o * (half - 0.3), -o * (half + 0.7), 0.0, deep, zb, zTop + 2.0, { bot: false, rear: true, bevel: 0.3 });
  use(RUST_F); F.box(-o * (half + 0.7), -o * (half + 1.3), 1.2, deep - 1.2, z + 4, zTop + 0.5, { rear: true });
  const fx = o * (half + 0.4);
  use(TRIM); F.slab([[-o * (half + 0.9), zTop], [o * (half + 0.8), zTop], [o * (half + 0.8), zTop + 0.9], [-o * (half + 0.9), zTop + 2.6]], -0.4, deep, { rear: true });
  use(BODY_F); F.box(-half + 1.2, half - 1.2, 3, deep - 1, zTop + 1, zTop + 3.4, { bot: false, rear: true });

  // A short horn carries the roof's leading edge on past the tip.
  const e0 = roof.edge(t), z0r = roof.z(t, e0) - 0.6;
  const horn = steps(0, 1, 10).map((u) => {
    const d = mix(e0 + 0.4, e0 + 3.5, u * u);
    return at(off(mix(-6, 7, u), d), d, z0r + 9 * u ** 2.2);
  });
  use(PAINT); spar(B, horn, (u) => mix(1.6, 0.4, u), (u) => mix(2.6, 0.4, u), { side: outward(t) });
  // The blade rises from the ground past the tower and forks under the horn.
  const p0 = F.P(fx, 0.6, zb), p1 = F.P(fx, 0.6, zTop), knot = lerp(p1, horn[6], 0.5);
  use(RUST_S);
  spar(B, curve([F.P(fx, 0.6, 0), p0, p1, knot, horn[6]], 4), (u) => mix(1.3, 0.8, u), (u) => mix(1.8, 1.0, u), { side: F.H(1, 0) });
  spar(B, [F.P(fx, deep - 0.5, zb), F.P(fx, deep - 0.5, zTop), knot], 0.9, 1.1, { side: out });
  spar(B, [knot, horn[3]], 0.8, 1.0, { side: out });
  use(IRON);
  for (let k = 0; k < 5; k++) {
    const z0 = zb + k * 4.2, z1 = Math.min(zTop, z0 + 4.2);
    F.bar([fx, 0.6, z1], [fx, deep - 0.5, z1], 0.14, 4);
    F.bar([fx, k % 2 ? 0.6 : deep - 0.5, z0], [fx, k % 2 ? deep - 0.5 : 0.6, z1], 0.14, 4);
  }
  S.flag(F.P(0, deep - 2, zTop + 3.4), { pole: 6, len: 3.4, tall: 2.2 });
  B.use([1, 0.15, 0.1], K.glow, { glow: 2 }); B.bar(horn[10], add(horn[10], UP, 0.8), 0.3, 6);
}

// ---- South end ------------------------------------------------------------------------

function southEnd(S, a, b, { cD, z, backD, roof }, kit) {
  const { PAINT, TRIM, BODY, BODY_F } = kit;
  const { B, T, use, P } = S;
  use(P.floor); T.deck(a, b, cD, 41, z, 10);
  S.arcRail(a + 0.3, b - 0.3, cD + 0.3, z, 1.1, 2);

  // Rear stand behind the board, brought forward on a glazed podium so
  // more of its crowd shows either side of the screen.
  const G = tier({ d0: 40, z0: z + 11.5, rows: 15, rise: 0.66 });
  S.seating(G, a, b, { upper: true, w: 15, portals: 0, tint: (s) => (s.k % 2 ? P.seat2 : null) });
  walk(S, G, a, b, backD);
  const zP = S.suites(a, b, G.d0 + 1.5, z, { floors: 2, fh: 4.0, lip: 1.5, slab: CONC_L, pier: RUST_D, ceil: SOFFIT, people: true });
  S.band(a, b, G.d0, zP, G.z0 - G.rise, 0.4, 0.12, (p, q, d, z0, z1) => S.ribbon(p, q, d, z0, z1, { game: false }), IRON);

  // Above the rear stand the wall opens to the sky between columns, so
  // daylight reaches the seats. Banners hang in every other bay.
  const zg = G.z(G.rows), z1 = zg + 1.6;
  use(CONC_D); T.wall(a, b, backD, zg - 0.5, z1);
  use(TRIM); T.block(a, b, backD - 0.7, backD + 1, z1, z1 + 0.6, { bot: true, back: true });
  use(P.clad); T.rear(a, b, backD + 1, 0, z1);
  const bs = bays(a, b, backD, 12), beamZ = z1 + 10;
  [...bs.map((s) => s.a), b].forEach((t) => {
    const e = 0.6 / grow(clamp(t, a + 0.1, b - 0.1), backD), tt = clamp(t, a + e, b - e);
    use(CONC_L); T.block(tt - e, tt + e, backD - 0.6, backD + 1, z1 + 0.6, roof.z(tt, backD) + 0.2, { top: false, back: true, cell: 8 });
  });
  use(RUST_S); T.block(a, b, backD - 0.3, backD + 0.7, beamZ, beamZ + 0.8, { bot: true, back: true });
  S.arcRail(a, b, backD + 0.2, z1 + 0.6, 1.1, 1);
  bs.forEach((s, i) => {
    const m = (s.a + s.b) / 2, H = T.frameAt(m, backD + 0.2);
    if (i % 2 === 0) { S.banner(H, -2.4, 0, beamZ - 0.8, 7.2, i * 2, 0.8); S.banner(H, 2.4, 0, beamZ - 0.8, 7.2, i * 2 + 1, 0.8); }
    else {
      // Light bracing in the open bays.
      use(IRON);
      B.bar(at(s.a, backD + 0.2, z1 + 0.6), at(s.b, backD + 0.2, beamZ), 0.16, 4); B.bar(at(s.b, backD + 0.2, z1 + 0.6), at(s.a, backD + 0.2, beamZ), 0.16, 4);
    }
  });
  // A ring beam under the roof.
  loft(S, samples(a, b, backD, 8), (t) => { const r = roof.z(t, backD); return [[backD - 0.4, r - 1.4], [backD - 0.4, r + 0.2], [backD + 0.8, r + 0.2], [backD + 0.8, r - 1.4], [backD - 0.4, r - 1.4]]; }, [RUST_S, RUST_S, RUST_S, RUST_S]);

  const R = S.mainScreen(-1, { lip: 0.9, body: IRON, thick: 5 });
  const F = R.F, E = bezel(S, R, { m: BODY, line: TRIM, out: 1.0 });
  const RB = { ...R, ...E };
  // Raised on a base so the live strip clears the plaza's front edge.
  use(CONC_D); F.box(-28.6, 28.6, -4.2, 6, z, z + 1.8, { bot: false, rear: true });
  plinth(S, RB, z + 1.8, { half: 28, y: -3.5, deep: 9, body: CONC, cap: CONC_L, strip: 26, gap: 0.5, post: RUST_S, side: (H, k) => (k % 2 ? S.solid(H, [RUST_C, K.slat, { extra: 1 }]) : S.pane(H, 2)) });
  const cr = crest(S, RB, { w: 38, i: 1, up: 0.3, body: IRON });
  const zA = cr.z1 + 1.0, AH = 31.5;
  const bow = (x) => Math.max(0, 1 - (x / AH) ** 2), archZ = (x) => zA + 1.0 + 5.5 * bow(x);
  for (const s of [-1, 1]) {
    const W = boardWing(S, RB, s, { turn: 0.3, h: 13, i: 2, body: RUST });
    use(CONC); W.G.box(W.x0, W.x1, 0.8, 5, z, W.z0, { top: false, bot: false, rear: true, front: false });
    W.G.opening(W.x0, W.x1, z, W.z0, W.x0 + 1, W.x1 - 1, z + 11, W.z0 - 1, 0.8, 0.4, S.solid(W.G, [RUST_C, K.slat, { extra: 1 }]));
    use(BODY_F); W.G.box(W.x0, W.x1, 0.8, 5, W.z1, E.z1, { bot: false, rear: true });
    use(P.accent); W.G.box(W.x0, W.x1, -0.3, 0.2, W.z0 - 0.5, W.z0);
    // A raking pylon outside each wing, carrying the arch over the board.
    const px = W.out + s * 2.0;
    const foot = W.G.P(px, 2.8, z + 6), knee = F.P(s * AH, 3.2, zA + 0.5), head = F.P(s * (AH - 1.5), 3.4, zA + 7);
    use(CONC_L); W.G.box(px - 2.2, px + 2.2, 0.4, 5.4, z, z + 6, { bot: false, rear: true, bevel: 0.4 });
    use(PAINT); spar(B, [foot, knee, head], (u) => mix(2.6, 1.0, u), (u) => mix(3.2, 1.2, u), { side: F.H(1, 0) });
    use(GALV); for (const k of [8, 16, 24]) B.bar(add(head, DOWN, 1.5), F.P(s * (AH - k), 2.2, archZ(AH - k)), 0.13, 4);
  }
  // A bowstring arch over the crest, echoing the north board.
  trussRun(S, F, 20, (u) => { const x = mix(-AH, AH, u); return [x, archZ(x)]; }, (u) => [mix(-AH, AH, u), zA], 2.2, 4.4, { m: PAINT, r: 0.42, w: 0.16 });
  use(IRON); for (const x of [-14, -5, 5, 14]) F.bar([x, 2.2, cr.z1], [x, 2.2, zA], 0.2, 4);
  for (const x of [-10, 0, 10]) {
    const zz = archZ(x) + 0.4;
    use(IRON); F.box(x - 0.25, x + 0.25, 2.8, 3.4, zz - 1, zz + 0.8, { top: false, bot: false });
    S.lampBank(F, x, 2.4, zz + 0.8, 6, 2.2, { power: 0.6 });
  }
}

// ---- North board on its piers -----------------------------------------------------------

function northBoard(S, { PAINT, TRIM, BODY }) {
  const { B, use, P } = S;
  const R = S.mainScreen(1, { lip: 0.8, body: IRON, thick: 4 });
  const F = R.F, E = bezel(S, R, { m: RUST, line: TRIM, out: 0.9 });
  const RB = { ...R, ...E };
  const g1 = E.z0 - 0.3, g0 = g1 - 2.0, GH = E.x1 + 0.6;
  // A shallow girder tight under the board.
  trussRun(S, F, 14, (u) => [mix(-GH, GH, u), g1], (u) => [mix(-GH, GH, u), g0 + 0.8 * smooth(15, GH, Math.abs(mix(-GH, GH, u)))], 1.0, 4.2, { r: 0.34, w: 0.15, posts: false });
  // Live strip slung in front of the girder.
  S.auxBoard(F, 0, -0.5, g1 - 2.5, 20, { body: IRON, lip: 0.3 });

  // Arched crown.
  const cr = crest(S, RB, { w: 36, i: 0, up: 0.3, body: IRON });
  const half = E.x1 + 1.6, zc = cr.z1 + 0.4;
  const bow = (u) => 1 - (u * 2 - 1) ** 2;
  const arch = (u) => zc + 1.2 + 6.5 * bow(u), under = (u) => zc + 3.4 * bow(u);

  for (const s of [-1, 1]) {
    // One slender pier each side, forking under the girder. The outer
    // arm climbs beside the board and meets the crown.
    const fx = s * 17.5, kx = s * 16.5, kz = 15.5;
    use(CONC); F.box(fx - 2.4, fx + 2.4, -0.5, 9, -1, 1.6, { bot: false, rear: true, bevel: 0.4 });
    use(CONC_L); F.box(fx - 1.9, fx + 1.9, 0, 8.5, 1.6, 2.2, { bot: false, rear: true });
    ribbonBand(S, F, [[fx, 1.5], [s * 17.1, 8], [kx, kz + 0.6]], { w: (u) => mix(3.4, 2.5, u), deep: 3.6, y: 2.8, m: RUST, face: RUST_S, edge: RUST_D, n: 4, bevel: 0.35 });
    ribbonBand(S, F, [[kx, kz - 1], [s * 15.2, kz + 3.6], [s * 12, g0 - 1.6], [s * 7, g0 + 0.3]], { w: (u) => mix(2.1, 1.2, u), deep: 2.6, y: 2.8, m: RUST, face: RUST_S, edge: RUST_D, n: 5 });
    ribbonBand(S, F, [[kx, kz - 1], [s * 18.2, kz + 4], [s * 21.6, g0 + 0.5], [s * half, E.z0 + 6], [s * half, E.z1 - 4], [s * (half - 0.4), zc + 0.8]], { w: (u) => mix(2.3, 1.3, u), deep: (u) => mix(3.0, 2.2, u), y: 2.8, m: RUST, face: PAINT, edge: RUST_D, n: 5 });
    // A raking strut behind, and a light web inside the fork.
    use(RUST_S); spar(B, [F.P(fx, 7.6, 1.8), F.P(kx, 4.2, kz)], 1.2, 1.4, { side: F.H(1, 0) });
    use(IRON);
    F.bar([s * 13.6, 2.8, g0 - 3.6], [s * 16.5, 2.8, g0], 0.16, 4);
    F.bar([s * 19.6, 2.8, g0 - 3.2], [s * 16.5, 2.8, g0], 0.16, 4);
    F.bar([kx, 2.8, kz], [s * 16.5, 2.8, g0], 0.16, 4);
    // A painted strip up the pier.
    use(P.accent); F.beam([s * 17.35, 0.95, 4], [s * 16.75, 0.95, kz - 2], 0.4, 0.3, { up: F.H(0, 1) });
    for (const zz of [E.z0 + 5, E.z1 - 5]) { use(IRON); F.box(s * (E.x1 - 0.2), s * half, 2.2, 3.4, zz - 0.4, zz + 0.4, { rear: true }); }
    // A compact sign high on each arm, above the view.
    const sh = 8, sw = sh * aspect("wing"), mx = s * (half + sw / 2 + 0.6), sz = E.z1 - sh - 1;
    const W = S.housing(F, mx, 0.2, 1.4, sz, sh, [[sw, S.sign(F, "wing", s > 0 ? 1 : 0)]], { lip: 0.4, deep: 0.25, body: BODY });
    use(TRIM); F.box(W.x0 - 0.2, W.x1 + 0.2, -0.2, 1.6, W.z1, W.z1 + 0.5, { rear: true });
    use(P.accent); F.box(W.x0, W.x1, -0.1, 0.8, W.z0 - 0.35, W.z0);
    use(RUST_S); spar(B, [F.P(s * half, 2.8, W.z0 - 5), F.P(mx + s * 1.5, 2.8, W.z0 + 0.5), F.P(mx + s * 1.5, 2.8, W.z1 - 1), F.P(s * half, 2.8, W.z1 + 2.5)], 0.8, 0.9, { side: F.H(0, 1) });
    use(IRON); for (const zz of [W.z0 + 1.5, W.z1 - 1.5]) F.box(s * half, mx + s * 1.5, 1.4, 2.8, zz - 0.3, zz + 0.3, { rear: true });
    // Floodlights over the crown's shoulders.
    const lx = s * 16.5, lz = arch((lx + half) / (2 * half)) + 0.4;
    use(IRON); F.box(lx - 0.25, lx + 0.25, 2.2, 2.8, lz - 1.5, lz + 1.4, { top: false, bot: false });
    S.lampBank(F, lx, 1.8, lz + 1.4, 5.5, 2.6, { power: 0.7 });
    S.flag(F.P(s * (half - 0.4), 2.8, zc + 0.6), { pole: 11, len: 4, tall: 2.6 });
  }

  trussRun(S, F, 16, (u) => [mix(-half, half, u), arch(u)], (u) => [mix(-half, half, u), under(u)], 1.6, 3.8, { m: PAINT, r: 0.42, w: 0.16 });
  use(IRON);
  for (let k = 2; k < 7; k++) { const u = k / 8, x = mix(-half, half, u); F.bar([x, 1.6, cr.z1], [x, 1.6, under(u)], 0.12, 4); }
  for (const x of [-8, 0, 8]) {
    const zz = arch((x + half) / (2 * half)) + 0.5;
    use(IRON); F.box(x - 0.25, x + 0.25, 2.2, 2.8, zz - 1, zz + 0.8, { top: false, bot: false });
    S.lampBank(F, x, 1.8, zz + 0.8, 6, 2.2, { power: 0.6 });
  }
}

// The plaza behind the north rim.
function northYard(S, { n0, n1 }) {
  const { T, use } = S;
  use([[0.2, 0.19, 0.17], K.floor]); T.deck(n0 - 6, n1 + 6, 5, 58, 0.2, 12);
  // Lawns in the plaza either side of the piers' feet.
  use(HEDGE);
  for (const [p, q] of [[n0 + 6, NORTH - 24], [NORTH + 24, n1 - 6]]) if (q > p) T.block(p, q, 36, 54, 0.2, 0.8, { back: true });
  T.block(NORTH - 11, NORTH + 11, 20, 30, 0.2, 0.8, { back: true });
}
