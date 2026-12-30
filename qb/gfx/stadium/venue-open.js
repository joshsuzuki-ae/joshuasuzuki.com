// Open: a horseshoe of weathered steel and concrete. Tall roofed stands
// close the south end and both sides; the north end stays low and opens
// onto a river city or a mountain range, with the board carried over the
// view on an open steel trestle.
import { CENTER_X, MID_Y, mix3 } from "../render/shared.js";
import { PERIMETER, ARC, at, corner, from, normalAt, EAST, NORTH, WEST, SOUTH, bays, grow, samples, runAt } from "./bowl.js";
import { K, mix, clamp, smooth, add, sub, cross, norm, dot, lerp, dist, UP, DOWN, inward, outward, along, back } from "./kit.js";
import { tier, bankAt, grey, dye } from "./parts.js";
import { SIGN, aspect } from "./signs.js";
import { MEMBRANE, walk, deckOver, speakerTower, boardWing, plinth, bezel, crest, house, hangBanks } from "./common.js";

export const sceneryKind = "city";
export const vary = 2;

const PI = Math.PI, DEG = PI / 180;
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

// An open lattice tower in a frame: four battered legs, girts and bracing.
function bent(S, F, x0, y0, z0, x1, y1, z1, w0, d0, w1, d1, { m = RUST_S, web = IRON, leg = 0.7, r = 0.16, lifts = 4, cross: X = true } = {}) {
  const C = (i, u) => {
    const sx = i === 0 || i === 3 ? -1 : 1, sy = i < 2 ? -1 : 1;
    return F.P(mix(x0, x1, u) + (sx * mix(w0, w1, u)) / 2, mix(y0, y1, u) + (sy * mix(d0, d1, u)) / 2, mix(z0, z1, u));
  };
  S.use(m);
  for (let i = 0; i < 4; i++) S.B.beam(C(i, 0), C(i, 1), leg, leg, { up: F.H(0, 1) });
  S.use(web);
  for (let j = 0; j < lifts; j++) {
    const u0 = j / lifts, u1 = (j + 1) / lifts;
    for (let i = 0; i < 4; i++) {
      const k = (i + 1) % 4;
      S.B.bar(C(i, u1), C(k, u1), r * 1.3, 4);
      if (X || j % 2) S.B.bar(C(i, u0), C(k, u1), r, 4);
      if (X || !(j % 2)) S.B.bar(C(k, u0), C(i, u1), r, 4);
    }
  }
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

// ---- The bowl -------------------------------------------------------------------

export function* build(S, v) {
  const { B, T, P, use } = S;
  // The team's bright color on painted steel, and a deeper body color.
  const bright = dye((a, b, c) => { const l = luma(c); return l > 0.34 ? k3(c, 0.34 / l) : c; });
  const body = dye((a) => { const l = luma(a); return l < 0.02 ? mix3(a, [0.1, 0.11, 0.13], 0.45) : l > 0.2 ? k3(a, 0.2 / l) : a; });
  const PAINT = [bright, K.steel, { rough: 0.42 }];
  const TRIM = [bright, K.panel];
  const BODY = [body, K.panel, { extra: 1 }];
  const BODY_F = [body, K.fins];
  const kit = { PAINT, TRIM, BODY, BODY_F };

  // The horseshoe runs from the north-west tip round the south to the north-east tip.
  const TIP = 36, CUT = 58;
  const h0 = corner(3, TIP), h1 = corner(1, TIP) + PERIMETER;
  const s0 = corner(5, CUT), s1 = corner(7, CUT);

  // ---- Lower bowl ----
  const L = tier({ rows: 29, z0: 2.2, rise: 0.46 });
  [[5, 0], [7, 1]].forEach(([leg, i]) => S.tunnel(L, corner(leg, 48), { style: "chamfer", body: CONC_L, trim: TRIM, ring: i ? [grey(0.08), K.panel] : TRIM, label: i ? SIGN.visitors : SIGN.home }));
  S.seating(L, h0, h1, { club: (s) => (s.leg === 0 || s.leg === 4) && s.k > 1 && s.k < s.n - 2, portals: 2, w: 12.5, tint: (s) => (s.curved && s.k % 2 ? P.seat2 : null) });
  S.fieldWall(L, 0, PERIMETER, { cap: CONC_L, railStyle: 1 });
  const cD = L.dEnd + 3.2, z = walk(S, L, h0, h1, cD);

  // The north end: the bowl sweeps down from both tips to a few low rows.
  const n0 = corner(1, TIP), n1 = corner(3, TIP);
  const LOW = 4, FALL = (36 * ARC) / 90;
  const fall = (t) => smooth(0, FALL, Math.min(t - n0, n1 - t));
  const rowsAt = (t) => mix(L.rows + 0.6, LOW + 0.6, fall(t) ** 0.8);
  const m0 = n0 + FALL, m1 = n1 - FALL;
  tapered(S, L, n0, m0, rowsAt, { sec0: 600 });
  tapered(S, L, m1, n1, rowsAt, { sec0: 620 });
  const N = tier({ rows: LOW, z0: L.z0, rise: L.rise });
  S.seating(N, m0, m1, { w: 11, portals: 0, tint: (s) => (s.k % 2 ? P.seat2 : null) });
  // A walk behind the rows, widening toward the tips, edged by a swept rim.
  // It stays low in the middle so the water shows from the higher cameras.
  const rimD = (t) => L.d(rowsAt(t) - 0.6) + mix(3.2, 2.0, fall(t));
  const rimZ = (t) => L.z(rowsAt(t) - 0.6);
  const rimH = (t) => mix(1.6, 0.6, fall(t));
  const ts = [...steps(n0, m0, 28), ...samples(m0, m1, 12, 8).slice(1, -1), ...steps(m1, n1, 28)];
  loft(S, ts, (t) => [[L.d(rowsAt(t) - 0.6), rimZ(t) - 1.0], [L.d(rowsAt(t) - 0.6), rimZ(t)], [rimD(t), rimZ(t)]], [P.riser, P.floor]);
  loft(S, ts, (t) => { const d = rimD(t), zz = rimZ(t), h = rimH(t); return [[d, zz - 0.3], [d, zz + h - 0.35], [d - 0.15, zz + h - 0.35], [d - 0.15, zz + h], [d + 0.7, zz + h], [d + 0.7, -1]]; }, [RUST_F, TRIM, TRIM, CONC_L, CONC_D]);
  for (let i = 0; i + 1 < ts.length; i++) S.rail(at(ts[i], rimD(ts[i]) + 0.4, rimZ(ts[i]) + rimH(ts[i])), at(ts[i + 1], rimD(ts[i + 1]) + 0.4, rimZ(ts[i + 1]) + rimH(ts[i + 1])), 0.8, 1, i * 3);

  yield;

  // ---- Suites and upper decks ----
  const meet = cD + 3.5;
  const FH = 3.9, zS = z + 3 * FH;
  const U = deckOver(zS, meet, { d0: 26.5, rows: 30, rise: 0.62, clear: 1.0 });
  const backD = U.dEnd + 2.5;
  const roof = roofPlan(h0, h1, backD + 5, U.zEnd);
  for (const [a, b, tipFirst] of [[h0, s0, true], [s1, h1, false]]) {
    S.suites(a, b, cD, z, { floors: 3, fh: FH, lip: 1.7, slab: CONC_L, pier: RUST_D, pierW: 0.4, ceil: SOFFIT, people: true, accent: TRIM, bay: 9 });
    // Concrete buttresses every third bay.
    bays(a, b, cD, 27).forEach((q, i) => {
      if (!i) return;
      const w = 0.7 / grow(q.a + 0.01, cD);
      use(CONC); T.block(q.a - w, q.a + w, cD - 2.3, cD, z, zS, { cell: 6 });
      use(RUST); T.block(q.a - w * 0.4, q.a + w * 0.4, cD - 2.9, cD - 2.3, z + 0.8, zS - 0.6, { cell: 6, bot: true });
    });
    use(P.floor); T.deck(a, b, cD, meet, zS);
    const tip = tipFirst ? a : b, inner = tipFirst ? b : a;
    S.upperDeck(U, a, b, { meet, base: zS, lipM: TRIM, cheek: CONC_L, soffit: SOFFIT, flankM: RUST_F, backH: 0, w: 15, portals: 3, portalRow: 9, underM: [RUST_D[0], K.slat], tint: (s) => (s.curved ? (s.k % 2 ? P.seat2 : null) : s.k === 0 || s.k === s.n - 1 ? P.seat2 : null) });
    walk(S, U, a, b, backD);
    backOf(S, a, b, backD, U.z(U.rows), roof, kit);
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
  northYard(S, { n0, n1, m0, m1, rimD, rimZ, rimH });

  // ---- Main banks under the roof edge ----
  const roofT = (t) => (t < h0 ? t + PERIMETER : t), BANK_D = 23;
  const over = (b) => roof.z(roofT(b.t), BANK_D);
  hangBanks(S, BANK_D, (b) => over(b) - 4.4, { up: (b) => over(b) + 0.2, w: 13, h: 3.6, body: IRON });

  yield;
  yield* vista(S, v);
  return { top: 52, depth: 66 };
}

// The wall behind an upper deck: a low wall, then bays of
// clerestory between steel frames, cross-braced in every third bay.
function backOf(S, a, b, d, zE, roof, { TRIM, BODY_F }) {
  const { T, B, use, P } = S;
  const z1 = zE + 2.4;
  use(CONC_D); T.wall(a, b, d, zE - 0.5, z1);
  use(TRIM); T.block(a, b, d - 0.8, d, z1 - 0.6, z1, { bot: true });
  const bs = bays(a, b, d, 13);
  bs.forEach((s, i) => {
    const zr = Math.min(roof.z(s.a, d), roof.z(s.b, d)), zt = Math.max(roof.z(s.a, d), roof.z(s.b, d), roof.z((s.a + s.b) / 2, d)) + 0.4;
    const z2 = Math.min(z1 + 6.5, zr - 2.5), e = 0.7 / grow(s.a + 0.01, d);
    if (z2 > z1 + 1.5) {
      const braced = i % 3 === 1;
      if (braced) { use([RUST_C, K.slat, { extra: 1 }]); T.wall(s.a + e, s.b - e, d, z1, z2, { v0: z1 }); }
      else S.arcGlass(s.a + e, s.b - e, d, z1, z2, 3);
      use(CONC); T.block(s.a, s.a + e, d - 1.2, d, z1, z2, { top: false }); T.block(s.b - e, s.b, d - 1.2, d, z1, z2, { top: false });
      if (braced) {
        use(IRON);
        B.bar(at(s.a + e, d - 0.6, z1), at(s.b - e, d - 0.6, z2), 0.2, 4); B.bar(at(s.b - e, d - 0.6, z1), at(s.a + e, d - 0.6, z2), 0.2, 4);
      } else { use(IRON); T.block(s.a + e, s.b - e, d - 0.5, d, (z1 + z2) / 2 - 0.15, (z1 + z2) / 2 + 0.15, { bot: true }); }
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
  const side = (t) => { const o = Math.min(Math.abs(from(t, EAST)), Math.abs(from(t, WEST))); return Math.max(0, 1 - (o / 75) ** 2); };
  const south = (t) => 1 - smooth(14, 48, Math.abs(from(t, SOUTH)));
  const edge = (t) => mix(mix(26, 20, side(t)), 32, south(t)) + 3 * tipness(t) ** 2;
  const zBack = (t) => zb + 1.5 * side(t) + 5 * south(t);
  const zEdge = (t) => zb + 5 + 4 * side(t) + 8 * south(t) + 5 * tipness(t) ** 1.5;
  const zf = (t, u) => mix(zBack(t), zEdge(t), u) + 1.2 * Math.sin(u * PI);
  const z = (t, d) => zf(t, clamp((backD - d) / (backD - edge(t))));
  return { h0, h1, backD, edge, zf, z, tipness, south };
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
    for (let k = 0; k + 1 < US.length; k++) {
      const G = [US[k], US[k + 1]].map((u) => ts.map((t) => Pt(t, u)));
      const clear = k >= 3 || (R.south(m) > 0.5 && k >= 1);
      const o = clear && sunny ? { cast: false } : undefined;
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
    }
    if (bi % 3 === 1) { const c = Pt(m, 0.97, -2.2); S.lamps.push({ at: c, aim: norm(sub([CENTER_X, MID_Y, 0], c)), w: 4, h: 1.2, cols: 4, rows: 1, power: 0.4, draw: "glare" }); }
    // Purlins, banners and speakers.
    use(IRON);
    for (const u of [0.2, 0.4, 0.6, 0.8]) for (let j = 0; j < ns; j++) B.bar(Pt(ts[j], u, -0.3), Pt(ts[j + 1], u, -0.3), 0.2, 4);
    if (R.south(m) < 0.1 && R.tipness(m) < 0.5) {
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
    if (!end && i % 2 === 0) {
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
  arch(EAST + PERIMETER, 52, 11, 24);
  arch(WEST, 52, 11, 24);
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
  const dE = U.dEnd, zE = U.z(U.rows);
  const off = (w, d) => t + (dir * w) / grow(t + dir * 0.1, d);
  const runOf = (w0, w1, d) => (dir > 0 ? [off(w0, d), off(w1, d)] : [off(w1, d), off(w0, d)]);
  const out = dir > 0 ? along(t) : back(t);
  // Close everything below and behind the deck's end.
  use(CONC); T.sideBox(t, dir, cD - 1.7, backD + 1, -1, z, 8);
  use(CONC_D); T.sideBox(t, dir, meet, backD + 1, z, zS, 6);
  use(RUST_F); T.sideBox(t, dir, dE + 0.6, backD + 1, zS, roof.z(t, backD) + 0.3, 8);

  // Exposed raker and raking columns under the deck's end, like a cut section.
  const rake = (d) => U.z0 + (d - U.d0) * (U.rise / U.run);
  const tc = off(1.6, 45);
  use(RUST_S); spar(B, [at(tc, 30, rake(30) - 3), at(tc, dE + 1, rake(dE + 1) - 3)], 1.0, 1.8, { side: out });
  for (let d = 40; d < dE; d += 6) {
    const [p, q] = runOf(0.9, 2.4, d);
    use(CONC); T.block(p, q, d, d + 1.4, -1, rake(d) - 3.2, { top: false, back: true });
    use(IRON); B.bar(at(tc, d + 1.4, z), at(tc, Math.min(dE, d + 6), rake(Math.min(dE, d + 6)) - 4), 0.25, 4);
  }

  // A glazed stair tower at the prow's nose, turned a little to the field.
  const F = T.frameAt(off(4.6, 32), 31, -dir * 0.4);
  const half = 4.0, deep = 8;
  const o = -dir; // the side of the frame that faces the opening
  use(CONC); F.box(-half, half, 0, deep, -1, z + 2, { bot: false, rear: true, bevel: 0.6, cell: 6 });
  use(RUST); F.box(-half - 0.4, half + 0.4, -0.6, deep, z + 2, z + 2.8, { rear: true });
  const zz = house(S, F, -half + 0.4, half - 0.4, 0.8, deep, z + 2.8, { floors: 4, fh: 3.9, bay: 8, pier: 0.9, sill: 0.4, head: 0.6, deep: 0.5, body: RUST_D, cap: RUST, rear: true });
  // Balcony lips on each floor.
  use(CONC_L); for (let f = 1; f < 4; f++) F.box(-half + 0.2, half - 0.2, 0.1, 0.8, z + 2.8 + f * 3.9 - 0.3, z + 2.8 + f * 3.9 + 0.2);
  const sh = 10, sw = sh * aspect("wing"), zTop = zz + sh + 1.2;
  use(BODY); F.box(-half + 0.4, half - 0.4, 0.8, deep, zz, zTop, { front: false, bot: false, rear: true });
  F.opening(-half + 0.4, half - 0.4, zz, zTop, -sw / 2, sw / 2, zz + 0.6, zz + 0.6 + sh, 0.8, 0.3, S.sign(F, "wing", i + 2));
  use(P.accent); F.box(-sw / 2, sw / 2, 0.2, 0.8, zz, zz + 0.3);
  // Slim concrete pier on the deck side; an open steel frame on the view side.
  use(CONC); F.box(-o * (half - 0.4), -o * (half + 0.6), 0.0, deep, z + 2.8, zTop + 2.4, { bot: false, rear: true, bevel: 0.3 });
  use(RUST_F); F.box(-o * (half + 0.6), -o * (half + 1.2), 1.2, deep - 1.2, z + 4, zTop + 0.5, { rear: true });
  use(CONC_L); for (const y of [3.2, 5.4]) F.box(-o * (half + 1.2), -o * (half + 1.8), y - 0.3, y + 0.3, z + 4, zTop + 0.5, { rear: true });
  const fx = o * (half + 0.5);
  use(RUST_S);
  spar(B, [F.P(fx, 0.3, z + 2.8), F.P(fx, 0.3, zTop + 0.5)], 0.8, 0.9, { side: F.H(1, 0) });
  spar(B, [F.P(fx, deep - 0.5, z + 2.8), F.P(fx, deep - 0.5, zTop + 0.5)], 0.8, 0.9, { side: F.H(1, 0) });
  use(IRON);
  for (let k = 0; k < 7; k++) {
    const z0 = z + 2.8 + k * 3.9, z1 = Math.min(zTop, z0 + 3.9);
    F.bar([fx, 0.3, z1], [fx, deep - 0.5, z1], 0.14, 4);
    F.bar([fx, k % 2 ? 0.3 : deep - 0.5, z0], [fx, k % 2 ? deep - 0.5 : 0.3, z1], 0.14, 4);
  }
  // A raked cap.
  use(TRIM); F.slab([[-o * (half + 0.8), zTop], [o * (half + 1.2), zTop], [o * (half + 1.2), zTop + 0.9], [-o * (half + 0.8), zTop + 2.8]], -0.4, deep, { rear: true });
  use(BODY_F); F.box(-half + 1.4, half - 1.4, 3.5, deep - 1, zTop + 1, zTop + 3.6, { bot: false, rear: true });

  // A horn carries the roof's leading edge on past the tip and up over the
  // opening.
  const e0 = roof.edge(t), z0r = roof.z(t, e0) - 0.6;
  const horn = steps(0, 1, 10).map((u) => {
    const d = mix(e0 + 0.4, e0 + 5, u * u);
    return at(off(mix(-6, 11, u), d), d, z0r + 11 * u ** 2.2);
  });
  use(PAINT); spar(B, horn, (u) => mix(1.6, 0.4, u), (u) => mix(2.6, 0.4, u), { side: outward(t) });
  // The tower's outer frame carries on up as a V under the horn.
  const p0 = F.P(fx, 0.3, zTop), p1 = F.P(fx, deep - 0.5, zTop), knot = lerp(lerp(p0, p1, 0.5), horn[5], 0.45);
  use(RUST_S);
  spar(B, [p0, knot, horn[5]], (u) => mix(1.1, 0.9, u), (u) => mix(1.4, 1.0, u), { side: out });
  spar(B, [p1, knot], 1.0, 1.2, { side: out });
  spar(B, [knot, horn[3]], 0.8, 1.0, { side: out });
  use(IRON); B.bar(lerp(knot, horn[3], 0.6), lerp(knot, horn[5], 0.6), 0.2, 4);
  B.use([1, 0.15, 0.1], K.glow, { glow: 2 }); B.bar(horn[10], add(horn[10], UP, 0.8), 0.3, 6);
}

// ---- South end ------------------------------------------------------------------------

function southEnd(S, a, b, { cD, z, backD, roof }, kit) {
  const { PAINT, TRIM, BODY, BODY_F } = kit;
  const { B, T, use, P } = S;
  use(P.floor); T.deck(a, b, cD, 45, z, 10);
  S.arcRail(a + 0.3, b - 0.3, cD + 0.3, z, 1.1, 2);

  // Rear stand behind the board, raised on a glazed podium so its crowd
  // shows either side of the screen.
  const G = tier({ d0: 43, z0: z + 12.5, rows: Math.floor((backD - 44.5) / 0.92), rise: 0.72 });
  S.seating(G, a, b, { upper: true, w: 15, portals: 0, tint: (s) => (s.k % 2 ? P.seat2 : null) });
  walk(S, G, a, b, backD);
  const zP = S.suites(a, b, 44.5, z, { floors: 2, fh: 4.4, lip: 1.5, slab: CONC_L, pier: RUST_D, ceil: SOFFIT, people: true });
  S.band(a, b, 43, zP, G.z0 - G.rise, 0.4, 0.12, (p, q, d, z0, z1) => S.ribbon(p, q, d, z0, z1, { game: false }), IRON);
  // Above the rear stand: banners between steel frames, clerestory over them.
  const zg = G.z(G.rows);
  use(CONC_D); T.wall(a, b, backD, zg - 0.5, zg + 1.5);
  const zc = zg + 11;
  bays(a, b, backD, 12).forEach((s, i) => {
    const e = 0.7 / grow(s.a + 0.01, backD);
    use(i % 2 ? RUST_F : BODY_F); T.wall(s.a + e, s.b - e, backD, zg + 1.5, zc, 6);
    use(CONC_L); T.block(s.a, s.a + e, backD - 1.2, backD, zg + 1.5, zc, { top: false }); T.block(s.b - e, s.b, backD - 1.2, backD, zg + 1.5, zc, { top: false });
    const F = T.frameAt((s.a + s.b) / 2, backD - 0.8);
    S.banner(F, -2.4, 0, zc - 1.2, 7.5, i * 2); S.banner(F, 2.4, 0, zc - 1.2, 7.5, i * 2 + 1);
  });
  backOf(S, a, b, backD, zc, roof, kit);

  const R = S.mainScreen(-1, { lip: 0.9, body: IRON, thick: 5 });
  const F = R.F, E = bezel(S, R, { m: BODY, line: TRIM, out: 1.0 });
  const RB = { ...R, ...E };
  // Raised on a base so the live strip clears the plaza's front edge.
  use(CONC_D); F.box(-28.6, 28.6, -4.2, 6, z, z + 1.8, { bot: false, rear: true });
  plinth(S, RB, z + 1.8, { half: 28, y: -3.5, deep: 9, body: CONC, cap: CONC_L, strip: 26, gap: 0.5, post: RUST_S, side: (H, k) => (k % 2 ? S.solid(H, [RUST_C, K.slat, { extra: 1 }]) : S.pane(H, 2)) });
  const cr = crest(S, RB, { w: 38, i: 1, up: 0.3, body: IRON });
  const zA = cr.z1 + 1.0, AH = 33;
  const bow = (x) => Math.max(0, 1 - (x / AH) ** 2), archZ = (x) => zA + 1.0 + 5.5 * bow(x);
  for (const s of [-1, 1]) {
    const W = boardWing(S, RB, s, { turn: 0.3, h: 15, i: 2, body: RUST });
    use(CONC); W.G.box(W.x0, W.x1, 0.8, 5, z, W.z0, { top: false, bot: false, rear: true, front: false });
    W.G.opening(W.x0, W.x1, z, W.z0, W.x0 + 1, W.x1 - 1, z + 11, W.z0 - 1, 0.8, 0.4, S.solid(W.G, [RUST_C, K.slat, { extra: 1 }]));
    use(BODY_F); W.G.box(W.x0, W.x1, 0.8, 5, W.z1, E.z1, { bot: false, rear: true });
    use(P.accent); W.G.box(W.x0, W.x1, -0.3, 0.2, W.z0 - 0.5, W.z0);
    // A raking pylon outside each wing, carrying the arch over the board.
    const px = W.out + s * 2.0;
    const foot = W.G.P(px, 2.8, z + 6), knee = F.P(s * AH, 3.2, zA + 0.5), head = F.P(s * (AH - 1.5), 3.4, zA + 7);
    use(CONC_L); W.G.box(px - 2.2, px + 2.2, 0.4, 5.4, z, z + 6, { bot: false, rear: true, bevel: 0.4 });
    use(PAINT); spar(B, [foot, knee, head], (u) => mix(2.6, 1.0, u), (u) => mix(3.2, 1.2, u), { side: F.H(1, 0) });
    speakerTower(S, W.G, px - 1.3, px + 1.3, 0.2, E.z0 + 2, E.z1 - 6, { body: IRON, deep: 1.2 });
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

// ---- North board on its trestle ---------------------------------------------------------

function northBoard(S, { PAINT, TRIM, BODY }) {
  const { B, use, P } = S;
  const R = S.mainScreen(1, { lip: 0.8, body: IRON, thick: 4 });
  const F = R.F, E = bezel(S, R, { m: RUST, line: TRIM, out: 0.9 });
  const RB = { ...R, ...E };
  const g0 = E.z0 - 3.2, g1 = E.z0 - 0.3;
  // Girder under the board, haunched over the bents.
  trussRun(S, F, 16, (u) => [mix(-26, 26, u), g1], (u) => { const x = mix(-26, 26, u); return [x, g0 + 1.0 * Math.max(0, 1 - (x / 17) ** 2) + 1.2 * smooth(20, 26, Math.abs(x))]; }, 0.6, 4.4, { r: 0.4, w: 0.17 });
  // Catwalk.
  use(IRON); F.box(-22, 22, -1.2, 0.4, E.z0 - 0.5, E.z0 - 0.25, { rear: true });
  S.rail(F.P(-22, -1.1, E.z0 - 0.25), F.P(22, -1.1, E.z0 - 0.25), 1.0, 1);

  // One open arch between the bents, carrying the girder on short posts.
  const span = 17.5, spring = 12, crownZ = g0 + 0.6;
  const archZ = (x) => mix(spring, crownZ, Math.sqrt(Math.max(0, 1 - (x / span) ** 2)));
  for (const y of [0.8, 4.2]) {
    use(RUST_S); spar(B, steps(-span, span, 20).map((x) => F.P(x, y, archZ(x))), 0.8, 1.0, { side: F.H(0, 1) });
    use(IRON); for (const x of [-14, -11, 11, 14]) F.bar([x, y, archZ(x)], [x, y, g0 + 0.6], 0.18, 4);
  }

  for (const s of [-1, 1]) {
    // Battered trestle bents.
    const xt = s * 19, xf = s * 22.5;
    use(CONC); F.box(xf - 5, xf + 5, -2.5, 8.5, -1, 3.2, { bot: false, rear: true, bevel: 0.5 });
    use(CONC_L); F.box(xf - 4.4, xf + 4.4, -1.8, 7.8, 3.2, 3.8, { bot: false, rear: true });
    bent(S, F, xf, 3, 3.8, xt, 2.5, g0, 7.5, 8, 4.2, 3.8, { lifts: 4, leg: 1.0, r: 0.2, cross: false });
    // Mast beside the board, carrying a slim sign and speakers.
    const mx = s * (E.x1 + 3.0);
    bent(S, F, mx, 2.6, g1, mx, 2.6, E.z1 + 6, 3.8, 3.6, 2.6, 2.8, { lifts: 7, leg: 0.6, r: 0.14, cross: false });
    const sh = 10, sw = sh * aspect("wing");
    S.housing(F, mx, -0.4, 1.0, 36.5, sh, [[sw, S.sign(F, "wing", s > 0 ? 1 : 0)]], { lip: 0.45, deep: 0.25, body: BODY });
    use(TRIM); F.box(mx - sw / 2 - 0.45, mx + sw / 2 + 0.45, -0.9, 1.0, 46.95, 47.6, { rear: true });
    use(P.accent); F.box(mx - sw / 2 - 0.45, mx + sw / 2 + 0.45, -0.7, 0.2, 35.6, 36.05);
    speakerTower(S, F, mx - 1.6, mx + 1.6, 0, 29, 34.5, { body: RUST, deep: 1.2 });
    S.lampBank(F, mx, 1.2, E.z1 + 6.4, 6, 3, { power: 0.7 });
    use(PAINT); F.box(mx - 3.4, mx + 3.4, 1.0, 4.2, E.z1 + 5.8, E.z1 + 6.2, { rear: true });
    S.flag(F.P(mx, 3.5, E.z1 + 6.2), { pole: 10, len: 4, tall: 2.6 });
  }
  // Live strip slung in the middle of the girder.
  S.auxBoard(F, 0, -0.6, g0 + 0.4, 20, { body: IRON, lip: 0.3 });

  // Arched crown.
  const cr = crest(S, RB, { w: 36, i: 0, up: 0.3, body: IRON });
  const half = E.x1 + 1.8, zc = cr.z1 + 0.4;
  const bow = (u) => 1 - (u * 2 - 1) ** 2;
  const arch = (u) => zc + 1.2 + 6.5 * bow(u), under = (u) => zc + 3.4 * bow(u);
  trussRun(S, F, 16, (u) => [mix(-half, half, u), arch(u)], (u) => [mix(-half, half, u), under(u)], 1.2, 3.8, { m: PAINT, r: 0.42, w: 0.16 });
  use(IRON);
  for (let k = 2; k < 7; k++) { const u = k / 8, x = mix(-half, half, u); F.bar([x, 1.6, cr.z1], [x, 1.6, under(u)], 0.12, 4); }
  for (const x of [-8, 0, 8]) {
    const zz = arch((x + half) / (2 * half)) + 0.5;
    use(IRON); F.box(x - 0.25, x + 0.25, 2.2, 2.8, zz - 1, zz + 0.8, { top: false, bot: false });
    S.lampBank(F, x, 1.8, zz + 0.8, 6, 2.2, { power: 0.6 });
  }
}

// The plaza behind the north rim, and flags down the shoulders.
function northYard(S, { n0, n1, m0, m1, rimD, rimZ, rimH }) {
  const { T, use } = S;
  use([[0.2, 0.19, 0.17], K.floor]); T.deck(n0 - 6, n1 + 6, 6, 58, 0.2, 12);
  // Lawns in the plaza either side of the trestle's feet.
  use([[0.06, 0.11, 0.035], K.hedge]);
  for (const [p, q] of [[n0 + 6, NORTH - 22], [NORTH + 22, n1 - 6]]) if (q > p) T.block(p, q, 36, 54, 0.2, 0.8, { back: true });
  T.block(m0, m1, rimD(m0) + 3, rimD(m0) + 6, 0.2, 1.2, { back: true });
  T.block(NORTH - 12, NORTH + 12, 14, 28, 0.2, 0.8, { back: true });
  for (const [e, dir] of [[n0, 1], [n1, -1]]) for (let k = 0; k < 3; k++) {
    const t = e + dir * (3 + k * 3.2);
    S.flag(at(t, rimD(t) + 0.3, rimZ(t) + rimH(t)), { pole: 6 - k, len: 3, tall: 2 });
  }
}

// ---- Scenery --------------------------------------------------------------------------------
// Everything beyond the walls goes in S.far, which casts no shadow.

const W3 = (x, y, z = 0) => [CENTER_X + x, MID_Y + y, z];
// A point seen `deg` degrees right of straight ahead from the quarterback, `r` yards off.
const EYE = 10;
const seen = (deg, r) => [Math.sin(deg * DEG) * r, EYE + Math.cos(deg * DEG) * r];
// The finishes without the kit's extra haze: distance alone softens them.
const ROCK = K.stone, MATTE = { rough: 0.95 };
const AIR = [0.3, 0.38, 0.5];

function hash2(x, y) { let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
function noise(x, y) {
  const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, a = u * u * (3 - 2 * u), b = v * v * (3 - 2 * v);
  return mix(mix(hash2(i, j), hash2(i + 1, j), a), mix(hash2(i, j + 1), hash2(i + 1, j + 1), a), b);
}
const fbm = (x, y, n = 4) => { let s = 0, a = 0.5, t = 0; for (let k = 0; k < n; k++) { s += a * noise(x, y); t += a; x = x * 2.03 + 17.1; y = y * 2.03 + 9.7; a *= 0.5; } return s / t; };
const ridged = (x, y, n = 4) => { let s = 0, a = 0.5, t = 0; for (let k = 0; k < n; k++) { const r = 1 - Math.abs(noise(x, y) * 2 - 1); s += a * r * r; t += a; x = x * 2.1 + 5.3; y = y * 2.1 + 1.9; a *= 0.5; } return s / t; };

// A grid of ground with a color at every corner. `col(p, n, hollow)` gives
// a color or [color, finish]. With `facet` each face leans toward its own
// normal, which sharpens ridges.
function land(G, ni, nj, pos, col, { kind = K.hill, facet = 0, o, tex = 1, lift = 0 } = {}) {
  const P = [];
  for (let j = 0; j <= nj; j++) { const r = []; for (let i = 0; i <= ni; i++) r.push(pos(i / ni, j / nj)); P.push(r); }
  const Q = (j, i) => P[clamp(j, 0, nj)][clamp(i, 0, ni)];
  const N = P.map((r, j) => r.map((p, i) => {
    const n = norm(cross(sub(Q(j, i + 1), Q(j, i - 1)), sub(Q(j + 1, i), Q(j - 1, i))));
    return n[2] < 0 ? k3(n, -1) : n;
  }));
  // How far a corner lies below its neighbours: gullies are positive.
  const H = P.map((r, j) => r.map((p, i) => (Q(j, i - 3)[2] + Q(j, i + 3)[2] + Q(j - 2, i)[2] + Q(j + 2, i)[2]) / 4 - p[2]));
  const C = P.map((r, j) => r.map((p, i) => { const c = col(p, N[j][i], H[j][i]); return Array.isArray(c[0]) ? c : [c, kind]; }));
  const emit = (j, i, n, k) => {
    const p = P[j][i]; G.use(C[j][i][0], k, o);
    return G.vert(p, lift ? norm([n[0], n[1], n[2] + lift]) : n, (p[0] + p[1] * 0.3) * tex, (p[2] + p[1] * 0.5) * tex, clamp(1 - H[j][i] * 0.05, 0.55, 1));
  };
  if (!facet) {
    const flip = cross(sub(P[0][1], P[0][0]), sub(P[1][0], P[0][0]))[2] < 0;
    const I = P.map((r, j) => r.map((p, i) => emit(j, i, N[j][i], kind)));
    for (let j = 0; j < nj; j++) for (let i = 0; i < ni; i++) {
      const a = I[j][i], b = I[j][i + 1], c = I[j + 1][i + 1], d = I[j + 1][i];
      if (flip) G.quadI(a, d, c, b); else G.quadI(a, b, c, d);
    }
    return;
  }
  for (let j = 0; j < nj; j++) for (let i = 0; i < ni; i++) {
    let L = [[j, i], [j, i + 1], [j + 1, i + 1], [j + 1, i]];
    const [pa, pb, pc, pd] = L.map(([y, x]) => P[y][x]);
    let n = norm(cross(sub(pc, pa), sub(pd, pb)));
    if (n[2] < 0) { n = k3(n, -1); L = [L[0], L[3], L[2], L[1]]; }
    const k = C[j][i][1];
    const [A, Bq, Cq, D] = L.map(([y, x]) => emit(y, x, norm(lerp(N[y][x], n, facet)), k));
    if (Math.abs(pa[2] - pc[2]) < Math.abs(pb[2] - pd[2])) G.quadI(A, Bq, Cq, D);
    else { G.tri(A, Bq, D); G.tri(Bq, Cq, D); }
  }
}

// A cheap tree for the distance.
function farTree(G, p, h, c, pine = false, n = 6) {
  G.use(c, K.leaf);
  const ph = p[0] * 0.37 + p[1] * 0.11;
  const ring = (z, r, ao, nz) => {
    const i0 = G.count;
    for (let k = 0; k < n; k++) {
      const a = ph + (k / n) * 2 * PI, cs = Math.cos(a), sn = Math.sin(a), q = r * (0.85 + 0.3 * hash2(k + (p[0] | 0), (z * 10) | 0));
      G.vert([p[0] + cs * q, p[1] + sn * q, p[2] + z], norm([cs, sn, nz]), k * 3 + p[0], z + p[1], ao);
    }
    return i0;
  };
  const join = (a, b) => { for (let k = 0; k < n; k++) G.quadI(a + k, a + ((k + 1) % n), b + ((k + 1) % n), b + k); };
  const cap = (a, z) => { const t = G.vert([p[0], p[1], p[2] + z], UP, p[0], p[1], 1); for (let k = 0; k < n; k++) G.tri(a + k, a + ((k + 1) % n), t); };
  if (pine) {
    cap(ring(0, h * 0.24, 0.45, 0.3), h * 0.7); cap(ring(h * 0.4, h * 0.17, 0.75, 0.45), h);
    return;
  }
  const r = h * 0.42;
  const a = ring(0, r * 0.55, 0.4, -0.3), b = ring(h * 0.45, r, 0.7, 0.15), c2 = ring(h * 0.82, r * 0.7, 0.95, 0.7);
  join(a, b); join(b, c2); cap(c2, h);
}
const LEAVES = [[0.05, 0.1, 0.03], [0.07, 0.12, 0.035], [0.04, 0.085, 0.035], [0.1, 0.13, 0.04], [0.06, 0.1, 0.025]];
const AUTUMN = [[0.32, 0.2, 0.03], [0.26, 0.13, 0.03], [0.22, 0.18, 0.04]];
const PINE = [[0.025, 0.06, 0.035], [0.035, 0.07, 0.04], [0.03, 0.055, 0.03]];

// Bearings spread so that the view ahead gets most of the detail.
const spread = (u, a0, a1, focus = 0.45) => { const w = u * 2 - 1; return mix(a0, a1, 0.5 + 0.5 * Math.sign(w) * mix(Math.abs(w), Math.abs(w) ** 1.6, focus)); };
// The same, with `share` of the samples inside ±`core` degrees.
const focused = (u, a1, core = 42, share = 0.72) => {
  const w = u * 2 - 1, m = Math.abs(w);
  return Math.sign(w) * (m < share ? (m / share) * core : mix(core, a1, (m - share) / (1 - share)));
};

// Rolling hills around the horizon. Bearings in degrees right of north.
function range(G, { a0, a1, r, depth, h, peaks = [], rough = 0.5, seed = 1, ni = 100, nj = 8, col, kind = K.hill, base = 0.6, taper = 0.12, tex = 1, o }) {
  const crest = (a) => {
    let z = base * (0.6 + 0.8 * fbm(a * 0.05 + seed * 7, seed));
    for (const [pa, ph, pw] of peaks) z = Math.max(z, ph * smooth(0, 1, 1 - Math.abs(a - pa) / pw));
    return z + rough * 0.3 * (fbm(a * 0.2 + seed * 3, seed * 1.7, 3) - 0.5);
  };
  const pos = (a, s) => {
    const u = (a - a0) / (a1 - a0), env = smooth(0, taper, u) * smooth(0, taper, 1 - u), arc = a * DEG * r;
    const c = 0.65 + (fbm(arc / 160 + seed, 3.3) - 0.5) * 0.3;
    const prof = smooth(0, 1, s < c ? s / c : 1 - ((s - c) / (1 - c)) * 0.7);
    const spur = fbm(arc / (depth * 0.5) + seed * 11, s * 1.5 + seed, 3) - 0.5;
    const rr = r - depth * (1 - s) + (fbm(a * 0.05 + seed, 8.1) - 0.5) * depth * 0.5;
    return W3(Math.sin(a * DEG) * rr, Math.cos(a * DEG) * rr, Math.max(0.05, crest(a)) * h * env * prof * (1 + rough * spur * 1.6) - 3);
  };
  land(G, ni, nj, (u, s) => pos(spread(u, a0, a1), s), col, { kind, tex, o });
  return pos;
}

// A range of mountains built from ridges: each summit sends spurs down
// toward the field, and the ground falls away from the nearest ridge.
// peaks: [[deg, height 0..1, half width in degrees], ...]
function massif(G, { a0, a1, r, depth, h, peaks, seed = 1, ni = 160, nj = 16, col, facet = 0.45, saddle = 0.5, slope = 1.1, tex = 0.08, lift = 0.12, o = MATTE }) {
  const rnd = (k) => hash2(k * 7 + seed * 131, seed * 17 + k);
  const X = (a) => a * DEG * r;
  const segs = [];
  const seg = (x0, y0, z0, x1, y1, z1, k = 1) => segs.push({ x0, y0, z0, dx: x1 - x0, dy: y1 - y0, dz: z1 - z0, l2: (x1 - x0) ** 2 + (y1 - y0) ** 2 || 1, k, lo: Math.min(x0, x1), hi: Math.max(x0, x1) });
  let key = 100;
  // A ridge broken into kinked, notched lengths.
  const ridge = (A, Bq, n = 3, k = 1, jag = 0.07) => {
    let p = A;
    const len = Math.hypot(Bq[0] - A[0], Bq[1] - A[1]) || 1, nx = -(Bq[1] - A[1]) / len, ny = (Bq[0] - A[0]) / len;
    for (let i = 1; i <= n; i++) {
      const u = i / n, w = i < n ? (rnd(key++) - 0.5) * len * 0.22 : 0, dz = i < n ? (rnd(key++) - 0.4) * h * jag : 0;
      const q = [mix(A[0], Bq[0], u) + nx * w, mix(A[1], Bq[1], u) + ny * w, mix(A[2], Bq[2], u) + dz];
      seg(...p, ...q, k); p = q;
    }
  };
  const tops = peaks.map(([a, ph, pw], i) => ({ x: X(a), y: depth * (0.6 + 0.2 * rnd(i)), z: ph * h, w: X(pw) })).sort((p, q) => p.x - q.x);
  tops.forEach((T, i) => {
    const S0 = [T.x, T.y, T.z], nx = tops[i + 1];
    if (nx) {
      const m = 0.4 + 0.2 * rnd(key++), sd = [mix(T.x, nx.x, m), mix(T.y, nx.y, m) + depth * 0.08, Math.min(T.z, nx.z) * (saddle + 0.25 * rnd(key++))];
      ridge(S0, sd); ridge(sd, [nx.x, nx.y, nx.z]);
      // A lesser spur off the saddle.
      ridge(sd, [sd[0] + (rnd(key++) - 0.5) * T.w, depth * 0.1, T.z * 0.06], 3, 1.2);
    }
    for (const s of [-1, 1]) {
      const sh = [T.x + s * T.w * (0.3 + 0.3 * rnd(key++)), T.y + depth * (rnd(key++) - 0.3) * 0.2, T.z * (0.7 + 0.18 * rnd(key++))];
      ridge(S0, sh, 2); ridge(sh, [T.x + s * T.w * 1.4, T.y, T.z * 0.3], 3);
      ridge(sh, [sh[0] + s * T.w * 0.5, depth * 0.15, T.z * 0.08], 3, 1.2);
    }
    const ns = 3;
    for (let k = 0; k < ns; k++) {
      const lean = ((k + 0.5) / ns - 0.5) * 1.7 + (rnd(key++) - 0.5) * 0.5;
      const M0 = [T.x + lean * T.w * 0.4, T.y * (0.5 + 0.15 * rnd(key++)), T.z * (0.5 + 0.22 * rnd(key++))];
      ridge(S0, M0, 3, 1.25); ridge(M0, [T.x + lean * T.w * (0.9 + 0.5 * rnd(key++)), depth * 0.05 * rnd(key++), T.z * 0.06], 3, 1.1);
      const b = rnd(key++) < 0.5 ? -1 : 1;
      ridge(M0, [M0[0] + b * T.w * 0.6, M0[1] * 0.3, T.z * 0.08], 2, 1.25);
    }
  });
  // Bucket the ridges along the range.
  const BW = 40, buckets = new Map();
  for (const g of segs) {
    const reach = Math.max(g.z0, g.z0 + g.dz) / (slope * g.k * 0.8);
    for (let b = Math.floor((g.lo - reach) / BW); b <= Math.floor((g.hi + reach) / BW); b++) { if (!buckets.has(b)) buckets.set(b, []); buckets.get(b).push(g); }
  }
  const height = (x, y) => {
    let z = 0;
    const L = buckets.get(Math.floor(x / BW));
    if (!L) return 0;
    for (const g of L) {
      const u = clamp(((x - g.x0) * g.dx + (y - g.y0) * g.dy) / g.l2);
      const ex = x - g.x0 - g.dx * u, ey = y - g.y0 - g.dy * u;
      const zr = g.z0 + g.dz * u, f = Math.sqrt(ex * ex + ey * ey) * slope * g.k;
      // Concave below the ridge, like scree.
      const v = zr - f * (1.3 - 0.5 * Math.min(1, f / (zr + 1)));
      if (v > z) z = v;
    }
    return z;
  };
  const pos = (a, s) => {
    const u = (a - a0) / (a1 - a0), env = smooth(0, 0.1, u) * smooth(0, 0.1, 1 - u);
    const x = X(a), y = s * depth;
    let z = height(x + (fbm(x / 80 + seed, y / 80, 2) - 0.5) * 30, y);
    const q = Math.min(1, (z / h) * 3);
    // Gullies running down the fall line, and crags.
    z += (ridged(x / 40 + seed * 3 + y / 140, y / 90 + seed, 3) - 0.42) * h * 0.15 * q;
    z += (noise(x / 13 + seed, y / 13) - 0.5) * h * 0.035 * q;
    z *= env * smooth(0, 0.1, s) * (1 - 0.6 * smooth(0.85, 1, s));
    const rr = r - depth + y;
    return W3(Math.sin(a * DEG) * rr, Math.cos(a * DEG) * rr, Math.max(0, z) - 4);
  };
  land(G, ni, nj, (u, s) => pos(focused(u, a1), s), (p, n, hol) => col(p, n, p[2] / h, hol), { facet, tex, o, lift });
  return pos;
}

function* vista(S, v) {
  const kind = v.scenery || sceneryKind, flip = v.variant ? -1 : 1;
  if (v.water) riverView(S, kind, flip);
  else if (kind === "peaks") yield* mountainView(S, flip);
  else countryView(S, kind, flip);
}

// ---- Mountains ------------------------------------------------------------------------

const SNOW = [0.8, 0.84, 0.92];
// Rock, forest and snow by height and slope; snow lingers in the gullies.
function alpine({ rock, wood, snowAt = 9, treeAt = 0.4, air = 0, kind = ROCK, leaf = K.leaf, ice = K.paint, meadow }) {
  return (p, n, f, hol) => {
    const q = fbm(p[0] / 50, p[1] / 50 + p[2] / 70, 3), q2 = noise(p[0] / 10, p[2] / 8 + p[1] / 10);
    const gully = clamp(hol / 6, -1, 1);
    const streak = noise((p[0] + p[1] * 0.4) / 14, p[2] / 50) - 0.5;
    const sv = f + (q - 0.5) * 0.3 + (n[2] - 0.6) * 0.6 + gully * 0.13 + streak * 0.16;
    const snow = smooth(snowAt - 0.025, snowAt + 0.025, sv);
    const tv = f + (q - 0.5) * 0.3 - gully * 0.08 + (0.65 - n[2]) * 0.4;
    const tree = smooth(treeAt + 0.05, treeAt - 0.05, tv);
    let c = k3(rock, 0.7 + 0.6 * q2);
    const green = meadow ? mix3(wood, meadow, smooth(0.58, 0.68, fbm(p[0] / 60 + 7, p[1] / 60, 2))) : wood;
    c = mix3(c, k3(green, 0.8 + 0.45 * q2), tree);
    c = mix3(c, SNOW, snow);
    return [air ? mix3(c, AIR, air) : c, snow > 0.5 ? ice : tree > 0.5 ? leaf : kind];
  };
}
const wooded = (a, b, air = 0) => (p) => {
  const q = fbm(p[0] / 50, p[1] / 50, 3), q2 = noise(p[0] / 12, p[1] / 12);
  return mix3(k3(mix3(a, b, smooth(0.42, 0.62, q)), 0.75 + 0.5 * q2), AIR, air);
};

function* mountainRanges(S, flip, { r0 = 0, k = 1 } = {}) {
  const G = S.far;
  const pk = (list) => list.map(([a, h, w]) => [a * flip, h, w]);
  // The farthest, bluest wall.
  massif(G, { a0: -100, a1: 100, r: 680 + r0 * 0.6, depth: 200, h: 215 * k, seed: 3, ni: 150, nj: 12, facet: 0.4, saddle: 0.55, o: null, lift: 0.2,
    peaks: pk([[-80, 0.7, 16], [-55, 0.85, 14], [-34, 0.95, 12], [-13, 0.85, 11], [2, 0.9, 12], [14, 0.95, 10], [36, 1.0, 13], [60, 0.8, 14], [85, 0.7, 14]]),
    col: alpine({ rock: [0.12, 0.14, 0.2], wood: [0.05, 0.07, 0.1], snowAt: 0.55, treeAt: 0.3, kind: K.hill, leaf: K.hill, ice: K.hill }) });
  yield;
  // The main range, its two great summits either side of the board.
  massif(G, { a0: -105, a1: 105, r: 520 + r0, depth: 190, h: 160 * k, seed: 8, ni: 210, nj: 22, saddle: 0.45, slope: 1.2,
    peaks: pk([[-85, 0.6, 14], [-62, 0.75, 13], [-41, 0.78, 11], [-24, 1.08, 12], [-11, 0.62, 9], [2, 0.66, 10], [12, 0.6, 8], [24.5, 1.18, 12], [41, 0.82, 11], [62, 0.85, 14], [86, 0.65, 14]]),
    col: alpine({ rock: [0.14, 0.125, 0.12], wood: [0.03, 0.055, 0.035], snowAt: 0.64, treeAt: 0.38, air: 0.1 }) });
  yield;
  // A nearer, lower ridge of red rock over forest.
  return massif(G, { a0: -110, a1: 110, r: 380 + r0, depth: 130, h: 82 * k, seed: 5, ni: 170, nj: 12, saddle: 0.5, slope: 1.0,
    peaks: pk([[-80, 0.8, 16], [-52, 1.0, 14], [-33, 0.95, 11], [-17, 0.7, 9], [-5, 0.55, 10], [7, 0.6, 10], [16, 0.7, 8], [34, 1.0, 12], [58, 0.9, 14], [82, 0.8, 16]]),
    col: alpine({ rock: [0.22, 0.13, 0.09], wood: [0.035, 0.07, 0.03], meadow: [0.12, 0.12, 0.05], treeAt: 0.7, air: 0.03 }) });
}

function* mountainView(S, flip) {
  const G = S.far, rnd = S.rnd;
  S.ground([0.08, 0.1, 0.045]);
  const fore = yield* mountainRanges(S, flip);
  yield;
  // Near foothills with meadows and stands of pine.
  const near = range(G, { a0: -120, a1: 120, r: 270, depth: 120, h: 30, seed: 12, ni: 120, nj: 8, base: 0.6, rough: 0.6, kind: K.hedge, tex: 0.25, o: MATTE,
    peaks: [[-40 * flip, 1.2, 22], [36 * flip, 1.1, 20], [4 * flip, 0.8, 14], [80, 1, 20], [-80, 1, 20]],
    col: wooded([0.045, 0.08, 0.03], [0.17, 0.15, 0.06]) });
  for (let i = 0; i < 600; i++) {
    const a = (rnd() - 0.5) * 110, s = 0.15 + rnd() * 0.55, p = near(a, s);
    if (fbm(p[0] / 50, p[1] / 50, 3) > 0.56) continue;
    const gold = fbm(p[0] / 30 + 9, p[1] / 30, 2) > 0.66;
    farTree(G, add(p, DOWN, 1.2), 6 + rnd() * 5, gold ? AUTUMN[i % 3] : k3(PINE[i % 3], 0.8 + rnd() * 0.5), !gold, 5);
  }
  yield;
  for (let i = 0; i < 350; i++) {
    const a = (rnd() - 0.5) * 90, p = fore(a, 0.06 + rnd() * 0.35);
    if (p[2] > 45) continue;
    farTree(G, add(p, DOWN, 2), 8 + rnd() * 6, mix3(PINE[i % 3], AIR, 0.04), true, 4);
  }
  // Hamlets in the valley, their windows lit at night.
  for (const [ca, cs] of [[-22, 0.3], [6, 0.25], [24, 0.32]]) for (let i = 0; i < 12; i++) {
    const a = ca * flip + (rnd() - 0.5) * 10, p = near(a, cs + (rnd() - 0.5) * 0.2);
    lodge(G, add(p, DOWN, 0.5), 6 + rnd() * 6, 4 + rnd() * 4, -a * DEG + (rnd() - 0.5), i);
  }
  for (const s of [-1, 1]) S.treeline(PI / 2 + s * 0.75 - 0.3, PI / 2 + s * 0.75 + 0.3, 150, 10, { kind: "pine", c: [0.035, 0.07, 0.04] });
  S.hills(-PI, 0, 650, 90, { c: [0.16, 0.16, 0.17], peaks: 6, n: 60, snow: true });
}

function lodge(G, p, w, h, yaw, i) {
  const c = [[0.26, 0.16, 0.1], [0.34, 0.28, 0.22], [0.2, 0.12, 0.08]][i % 3];
  block3(G, p, w, w * 0.7, -4, h, yaw, c, K.tower);
  gable(G, p, w * 1.12, w * 0.82, h, h * 0.6, yaw, i % 4 ? [0.14, 0.08, 0.06] : [0.1, 0.12, 0.12]);
  const f = [Math.cos(yaw), Math.sin(yaw), 0], o = [f[1], -f[0], 0];
  for (const k of [-0.25, 0.25]) if ((i + (k > 0)) % 3) nightLight(G, add(add(add(p, f, k * w), o, w * 0.35 + 0.8), UP, h * 0.55), 1.8, 1.6, k3(c, 0.5));
}

// Ground all round, cut off at the bank `bank(x)` so none of it lies in
// the water's plane.
function apron(G, c, bank) {
  G.use(c, K.hill);
  const n = 48;
  const p = (t, d) => { const q = at(t, d, -0.6); q[1] = Math.min(q[1], MID_Y + bank(q[0] - CENTER_X) - 0.5); return q; };
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * PERIMETER, a1 = ((i + 1) / n) * PERIMETER;
    for (const [d0, d1] of [[15, 70], [70, 200], [200, 450], [450, 820]]) {
      const m = at((a0 + a1) / 2, (d0 + d1) / 2);
      if (d0 > 60 && m[1] - MID_Y > bank(m[0] - CENTER_X) - 80) continue;
      G.face(p(a0, d0), p(a1, d0), p(a1, d1), p(a0, d1), UP);
    }
  }
}

// ---- Distant buildings -------------------------------------------------------------------

// An upright prism over an outline in plan, optionally tapering to `k` at the top.
// `skin` = { c, n, upright, share } splits each face into strips that
// alternate plain wall with bands of windows, for contrast in daylight.
function prism(G, c, outline, z0, z1, { k = 1, top = true, ao = 1, uv, skin, base } = {}) {
  let u = c[0] * 0.1;
  const n = outline.length, lo = outline.map(([x, y]) => [c[0] + x, c[1] + y, c[2] + z0]), hi = outline.map(([x, y]) => [c[0] + x * k, c[1] + y * k, c[2] + z1]);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, w = dist(lo[i], lo[j]);
    const hint = [(outline[i][0] + outline[j][0]) / 2, (outline[i][1] + outline[j][1]) / 2, 0];
    // Skip faces turned well away from the field.
    if (dot(norm(hint), norm([CENTER_X - lo[i][0], MID_Y - lo[i][1], 0])) > -0.45) {
      if (skin) {
        const P = (s, t) => lerp(lerp(lo[i], lo[j], s), lerp(hi[i], hi[j], s), t);
        const m = Math.max(1, Math.round((skin.upright ? w : z1 - z0) / skin.n));
        for (let q = 0; q < m; q++) for (const [f0, f1, plain] of [[q / m, (q + skin.share) / m, true], [(q + skin.share) / m, (q + 1) / m, false]]) {
          if (plain) G.use(skin.c, K.paint, MATTE); else G.use(base, K.tower);
          const [s0, s1, t0, t1] = skin.upright ? [f0, f1, 0, 1] : [0, 1, f0, f1];
          const A0 = mix(ao, 1, t0), A1 = mix(ao, 1, t1);
          const Q = [P(s0, t0), P(s1, t0), P(s1, t1), P(s0, t1)];
          let N = norm(cross(sub(Q[2], Q[0]), sub(Q[3], Q[1])));
          const flip = dot(N, hint) < 0;
          if (flip) N = k3(N, -1);
          // Lean the normal skyward so walls facing the field take some sun.
          N = norm([N[0], N[1], N[2] + 0.5]);
          const T4 = [[u + w * s0, mix(z0, z1, t0), A0], [u + w * s1, mix(z0, z1, t0), A0], [u + w * s1, mix(z0, z1, t1), A1], [u + w * s0, mix(z0, z1, t1), A1]];
          const i0 = G.count;
          Q.forEach((p, e) => G.vert(p, N, ...T4[e]));
          if (flip) G.quadI(i0, i0 + 3, i0 + 2, i0 + 1); else G.quadI(i0, i0 + 1, i0 + 2, i0 + 3);
        }
      } else G.face(lo[i], lo[j], hi[j], hi[i], hint, { uv: uv || [u, z0, u + w, z1], ao: [ao, ao, 1, 1] });
    }
    u += w;
  }
  if (skin) G.use(skin.c, K.paint, MATTE);
  if (top && k > 0.05) G.poly(hi, UP);
  return hi;
}
const rect = (w, d, yaw, ch = 0) => {
  const cs = Math.cos(yaw), sn = Math.sin(yaw), a = w / 2, b = d / 2;
  const pts = ch ? [[-a + ch, -b], [a - ch, -b], [a, -b + ch], [a, b - ch], [a - ch, b], [-a + ch, b], [-a, b - ch], [-a, -b + ch]] : [[-a, -b], [a, -b], [a, b], [-a, b]];
  return pts.map(([x, y]) => [x * cs - y * sn, x * sn + y * cs]);
};
const ngon = (r, n, yaw = 0) => Array.from({ length: n }, (_, i) => { const a = yaw + (i / n) * 2 * PI; return [Math.cos(a) * r, Math.sin(a) * r]; });
function block3(G, c, w, d, z0, z1, yaw, col, kind = K.tower, o) { G.use(col, kind); return prism(G, c, rect(w, d, yaw), z0, z1, o && { base: col, ...o }); }
function gable(G, c, w, d, z, h, yaw, col, kind = K.paint) {
  const q = rect(w, d, yaw).map(([x, y]) => [c[0] + x, c[1] + y, c[2] + z]);
  const r0 = add(lerp(q[0], q[3], 0.5), UP, h), r1 = add(lerp(q[1], q[2], 0.5), UP, h);
  G.use(col, kind);
  G.face(q[0], q[1], r1, r0, add(sub(q[0], q[3]), UP, d)); G.face(q[2], q[3], r0, r1, add(sub(q[3], q[0]), UP, d));
  G.poly([q[1], q[2], r1], sub(q[1], q[0])); G.poly([q[3], q[0], r0], sub(q[0], q[1]));
}


// The kit's window hash, so a panel can be given one window that lights at night.
function windowHash(x, y) {
  const f = Math.fround, fr = (v) => f(v - Math.floor(v));
  let a = fr(f(x * f(0.1031))), b = fr(f(y * f(0.1031))), c = a;
  const d = f(f(f(a * f(b + f(33.33))) + f(b * f(c + f(33.33)))) + f(c * f(a + f(33.33))));
  a = f(a + d); b = f(b + d); c = f(c + d);
  return fr(f(f(a + b) * c));
}
// Texture coordinates of a single window that lights after dark.
const LIT = new Map();
function litUV(p) {
  const gx = Math.floor(p[0] / 30), gy = Math.floor(p[1] / 30), key = gx * 4096 + gy;
  let r = LIT.get(key);
  if (!r) {
    let i = 0;
    while (i < 40 && windowHash(gx + i, gy + 1) < 0.75) i++;
    const u = (i + 0.5) * 3.2, v = 1.55 * 4.2;
    LIT.set(key, (r = [u, v, u + 0.01, v + 0.01]));
  }
  return r;
}
// A small panel facing the field that glows warm only at night.
function nightLight(G, p, w, h = w, c = [0.2, 0.2, 0.2]) {
  const n = norm([CENTER_X - p[0], MID_Y - p[1], 0]), t = [-n[1] * w / 2, n[0] * w / 2, 0];
  G.use(c, K.tower);
  const q = (s, z) => [p[0] + t[0] * s, p[1] + t[1] * s, p[2] + z * h / 2];
  G.face(q(-1, -1), q(1, -1), q(1, 1), q(-1, 1), n, { uv: litUV(p) });
}

const TOWERS = [[0.02, 0.045, 0.09], [0.34, 0.2, 0.08], [0.03, 0.033, 0.04], [0.28, 0.07, 0.03], [0.02, 0.08, 0.08], [0.42, 0.35, 0.26], [0.13, 0.07, 0.035], [0.07, 0.11, 0.17]];

// A skyscraper with a crown of its own. Strips of plain wall between the
// windows hold their color in the haze; `rich` towers carry more detail.
function tower(G, c, w, h, style, col, yaw, rich = false) {
  const far = clamp((Math.hypot(c[0] - CENTER_X, c[1] - MID_Y) - 250) / 450);
  const air = (cc) => mix3(cc, AIR, 0.12 * far);
  const d = w * 0.8, trim = air(k3(col, 1.35)), dark = air(k3(col, 0.6));
  const st = style % 7;
  const flat = st === 1 || st === 2 || st === 5;
  const skin = { c: air(col), n: (flat ? 8.4 : 6.4) * (rich ? 1 : 1.7), upright: !flat, share: 0.58 };
  const body = (o, z0, z1, opt) => { G.use(col, K.tower); return prism(G, c, o, z0, z1, { ao: z0 < 1 ? 0.6 : 1, skin, base: col, ...opt }); };
  const cap = (o, z0, z1, opt, cc = trim) => { G.use(cc, K.paint, MATTE); return prism(G, c, o, z0, z1, opt); };
  const lit = (o, z0, z1, opt = {}) => { G.use(k3(col, 1.1), K.tower); return prism(G, c, o, z0, z1, { ...opt, uv: litUV(c) }); };
  const spire = (z, len, r = w * 0.06) => { G.use(air([0.45, 0.45, 0.47]), K.paint, MATTE); G.bar(add(c, UP, z), add(c, UP, z + len), Math.max(0.8, r), 4, 0.2); };
  const bands = (o, z0, z1, step, cc = dark) => {
    if (!rich) return;
    const g = o.map(([x, y]) => { const l = Math.hypot(x, y); return [x + (x / l) * 1.0, y + (y / l) * 1.0]; });
    for (let z = z0; z < z1; z += step) cap(g, z, z + 1.8, { top: false }, cc);
  };
  switch (st) {
    case 0: { // Stepped setbacks and a mast.
      const o = rect(w, d, yaw, w * 0.12), o2 = rect(w * 0.74, d * 0.74, yaw, w * 0.1), o3 = rect(w * 0.5, d * 0.5, yaw);
      body(o, 0, h * 0.62); cap(rect(w * 1.05, d * 1.06, yaw, w * 0.12), h * 0.6, h * 0.625);
      body(o2, h * 0.62, h * 0.84);
      body(o3, h * 0.84, h);
      lit(rect(w * 0.42, d * 0.42, yaw), h, h * 1.05);
      cap(rect(w * 0.42, d * 0.42, yaw), h * 1.05, h * 1.1, { k: 0.3 });
      spire(h * 1.08, h * 0.16);
      break;
    }
    case 1: { // Glass slab with a slanted top.
      const o = rect(w * 1.15, d * 0.8, yaw);
      body(o, 0, h * 0.9, { top: false });
      bands(o, h * 0.45, h * 0.85, h * 0.3, trim);
      G.use(trim, K.paint, { rough: 0.4 });
      const lo = o.map(([x, y]) => [c[0] + x, c[1] + y, c[2] + h * 0.9]), hi = lo.map((p, i) => add(p, UP, i === 1 || i === 2 ? h * 0.16 : h * 0.02));
      for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; G.face(lo[i], lo[j], hi[j], hi[i], [(o[i][0] + o[j][0]) / 2, (o[i][1] + o[j][1]) / 2, 0]); }
      G.face(...hi, UP);
      break;
    }
    case 2: { // Round tower with a lantern.
      const o = ngon(w * 0.5, 12, yaw);
      body(o, 0, h * 0.92); bands(o, h * 0.3, h * 0.9, h * 0.25, trim);
      cap(ngon(w * 0.55, 12, yaw), h * 0.92, h * 0.95);
      lit(ngon(w * 0.36, 12, yaw), h * 0.95, h * 1.02);
      cap(ngon(w * 0.36, 12, yaw), h * 1.02, h * 1.1, { k: 0.1 });
      break;
    }
    case 3: { // Gothic cluster of pinnacles.
      const o = rect(w, w, yaw, w * 0.22);
      body(o, 0, h * 0.86); bands(o, h * 0.4, h * 0.8, h * 0.22, trim);
      lit(o, h * 0.86, h * 0.89, { top: false });
      cap(o, h * 0.89, h * 1.1, { k: 0.06 }, dark);
      for (const [x, y] of rect(w * 0.95, w * 0.95, yaw)) {
        const q = [c[0] + x * 0.85, c[1] + y * 0.85, c[2]], oq = rect(w * 0.28, w * 0.28, yaw);
        G.use(col, K.tower); prism(G, q, oq, 0, h * 0.74, { skin, base: col });
        G.use(dark, K.paint, MATTE); prism(G, q, oq, h * 0.74, h * 0.87, { k: 0.05 });
      }
      spire(h * 1.08, h * 0.1, 0.8);
      break;
    }
    case 4: { // Tapering shaft with a pyramid.
      const o = rect(w, w, yaw, w * 0.15);
      body(o, 0, h * 0.9, { k: 0.72 });
      cap(rect(w * 0.76, w * 0.76, yaw, w * 0.1), h * 0.9, h * 0.92);
      cap(rect(w * 0.72, w * 0.72, yaw, w * 0.1), h * 0.92, h * 1.1, { k: 0.05 }, air([0.1, 0.26, 0.2]));
      spire(h * 1.08, h * 0.08, 0.8);
      break;
    }
    case 5: { // Twin-shouldered slab.
      const o = rect(w * 1.3, d * 0.7, yaw);
      body(o, 0, h * 0.7); bands(o, h * 0.25, h * 0.7, h * 0.15);
      const q = [c[0] + Math.cos(yaw) * w * 0.25, c[1] + Math.sin(yaw) * w * 0.25, c[2]];
      G.use(col, K.tower); prism(G, q, rect(w * 0.8, d * 0.72, yaw), h * 0.7, h, { skin, base: col });
      cap(rect(w * 1.33, d * 0.76, yaw), h * 0.7, h * 0.72);
      G.use(trim, K.paint, MATTE); prism(G, q, rect(w * 0.5, d * 0.5, yaw), h, h * 1.05);
      break;
    }
    default: { // Plain block with a cornice and plant room.
      const o = rect(w, d, yaw, w * 0.08);
      body(o, 0, h); bands(o, h * 0.5, h * 0.6, h);
      cap(rect(w * 1.06, d * 1.08, yaw, w * 0.08), h, h + Math.max(1.5, h * 0.025));
      cap(rect(w * 0.5, d * 0.5, yaw), h, h + h * 0.08, {}, dark);
    }
  }
}

// ---- River and city -------------------------------------------------------------------------

const BRICKS = [[0.26, 0.07, 0.04], [0.32, 0.2, 0.1], [0.18, 0.08, 0.05], [0.34, 0.3, 0.25], [0.12, 0.11, 0.1]];

function riverView(S, kind, flip) {
  const G = S.far, rnd = S.rnd, city = kind === "city";
  const X = (x) => x * flip;
  // The river crosses in front of the open end and bends away on one side,
  // where the bridge spans it; downtown stands on the point opposite.
  const nearB = (x) => 134 - 0.0012 * Math.max(0, Math.abs(x) - 70) ** 2;
  const farB = (x) => {
    const q = x * flip;
    return 345 + 150 * smooth(0, -300, q) - 45 * smooth(20, 140, q) + 50 * smooth(240, 600, q) + 6 * Math.sin(q / 60);
  };
  const WZ = -0.6, GZ = -0.1;
  apron(G, [0.1, 0.1, 0.08], nearB);
  const xs = []; for (let i = 0; i <= 64; i++) xs.push(spread(i / 64, -820, 820, 0.5));
  // Keep everything inside a disc of about 900.
  const lim = (x, y, z) => { const r = Math.hypot(x, y), k = r > 880 ? 880 / r : 1; return W3(x * k, y * k, z); };
  const strip = (f0, f1, z0, z1, c, k = K.hill, o) => {
    G.use(c, k, o);
    for (let i = 0; i + 1 < xs.length; i++) {
      const a = xs[i], b = xs[i + 1];
      G.face(lim(a, f0(a), z0), lim(b, f0(b), z0), lim(b, f1(b), z1), lim(a, f1(a), z1), f0 === f1 ? [0, -1, 0] : UP);
    }
  };
  strip((x) => Math.min(nearB(x) - 1, -150), nearB, GZ, GZ, [0.12, 0.12, 0.1]);
  strip(nearB, (x) => farB(x) + 2, WZ, WZ, [0.015, 0.06, 0.12], K.water);

  // Far shore: quay, promenade, then ground climbing to a bluff.
  const QZ = 5;
  const rise = (x, s) => {
    const q = x * flip, bluff = city ? 24 : kind === "palms" ? 12 : 60;
    return QZ + bluff * smooth(50, 240, s) * (0.7 + 0.6 * fbm(q / 200, 4.4)) + 30 * smooth(250, 600, s) * fbm(q / 150, s / 150);
  };
  strip(farB, farB, WZ - 1, QZ, [0.28, 0.26, 0.23], K.stone);
  strip(farB, (x) => farB(x) + 12, QZ, QZ, [0.3, 0.28, 0.25], K.paint, MATTE);
  land(G, 56, 10, (u, s) => { const x = mix(-820, 820, u), dd = 12 + s * s * 700; return lim(x, farB(x) + dd, rise(x, dd)); },
    city ? wooded([0.09, 0.11, 0.07], [0.15, 0.14, 0.12]) : wooded([0.06, 0.1, 0.04], [0.14, 0.14, 0.06]));
  const onFar = (x, dd, dz = -1) => W3(x, farB(x) + dd, rise(x, dd) + dz);
  const yawAt = (x) => Math.atan2(farB(x + 5) - farB(x - 5), 10);

  // The bridge crosses the bend of the river at a slant, so that its
  // towers show their portals from the field.
  const T0 = seen(-23, 250), hd = (flip > 0 ? 44 : 34) * DEG, dirB = [Math.cos(hd), Math.sin(hd)];
  const onB = (l) => [X(T0[0] + dirB[0] * l), T0[1] + dirB[1] * l];
  const L0 = -150;
  let land0 = 100; while (land0 < 400 && onB(land0)[1] < farB(onB(land0)[0])) land0 += 5;
  const L1 = land0 + 70, A = onB(L0), Bp = onB(L1), sOf = (l) => (l - L0) / (L1 - L0);
  // Distance in plan from the bridge's line.
  const offB = (x, y) => { const px = x * flip - T0[0], py = y - T0[1], l = clamp(px * dirB[0] + py * dirB[1], L0, L1); return Math.hypot(px - dirB[0] * l, py - dirB[1] * l); };
  // A headland carries the near end of the bridge out over the water.
  land(G, 14, 8, (u, v) => {
    const [hx, hy] = onB(-85);
    const x = mix(X(-640), hx + X(50), u), y = mix(nearB(x) - 20, hy + 60 * (1 - u), v);
    return lim(x, y, WZ - 1 + 13 * smooth(1, 0.7, u) * smooth(1, 0.6, v));
  }, wooded([0.07, 0.1, 0.05], [0.14, 0.13, 0.1]));

  // Waterfront: warehouses, trees and lamps along the quay.
  const hallX = X(Math.max(150, onB(land0)[0] * flip + 70));
  for (let x = -520, i = 0; x < 520; i++) {
    const w = 22 + rnd() * 22, cx = x + w / 2; x += w + 5 + rnd() * (city ? 10 : 30);
    if (Math.abs(cx - hallX) < 48 || offB(cx, farB(cx) + 28) < 30) continue;
    const yaw = yawAt(cx), h = (city ? 18 : 10) + rnd() * (city ? 18 : 8);
    const p = onFar(cx, 28), col = BRICKS[i % 5];
    block3(G, p, w, 18, -6, h, yaw, col, K.tower, { skin: { c: mix3(col, AIR, 0.04), n: 7, upright: i % 2 === 0, share: 0.6 } });
    if (i % 3 === 0) gable(G, p, w + 1, 19, h, 7, yaw, [0.12, 0.13, 0.14]);
    else { block3(G, p, w + 1.6, 19.8, h, h + 1.8, yaw, [0.42, 0.39, 0.34], K.paint); if (i % 3 === 1) block3(G, p, w * 0.5, 11, h, h + 8, yaw, BRICKS[(i + 2) % 5]); }
  }
  for (let x = -500; x < 500; x += 12 + rnd() * 10) {
    farTree(G, W3(x, farB(x) + 8, QZ), 9 + rnd() * 4, LEAVES[(rnd() * 5) | 0], false, 5);
    nightLight(G, W3(x + 6, farB(x + 6) - 1, QZ - 1.2), 2.2, 1.4, [0.3, 0.28, 0.25]);
  }
  // A domed hall on the point.
  {
    const p = onFar(hallX, 34, 0), yaw = yawAt(hallX), stone = [0.46, 0.41, 0.34];
    block3(G, p, 56, 28, -6, 22, yaw, stone, K.tower, { skin: { c: stone, n: 7, upright: true, share: 0.5 } });
    block3(G, p, 58, 30, 22, 24.5, yaw, stone, K.paint);
    G.use(stone, K.tower); prism(G, p, ngon(12, 12), 24, 38, { skin: { c: stone, n: 6, upright: true, share: 0.5 }, base: stone });
    G.use(stone, K.paint, MATTE); prism(G, p, ngon(13, 12), 38, 40);
    G.use([0.1, 0.26, 0.2], K.paint, { rough: 0.6 });
    for (let k = 1; k <= 5; k++) { const a0 = ((k - 1) / 5) * 1.5, a1 = (k / 5) * 1.5; prism(G, p, ngon(12.5 * Math.cos(a0), 12), 40 + 15 * Math.sin(a0), 40 + 15 * Math.sin(a1), { k: Math.cos(a1) / Math.cos(a0) }); }
    G.use([0.6, 0.45, 0.2], K.paint, MATTE); G.bar(add(p, UP, 54), add(p, UP, 66), 1.3, 5, 0.3);
  }

  const stand = (a, r, back = 60) => {
    const [x, y0] = seen(a, r);
    let y = Math.max(y0, farB(x) + back);
    while (offB(x, y) < 40) y += 20;
    return W3(x, y, rise(x, y - farB(x)) - 4);
  };
  if (city) {
    // Downtown: the tallest towers stand in the gaps either side of the board.
    const heroes = [[24, 420, 40, 190, 3, 0], [30, 480, 34, 160, 0, 1], [19, 500, 34, 165, 2, 5], [36, 410, 34, 110, 1, 3], [-28, 480, 38, 165, 0, 6], [-34, 450, 34, 125, 5, 7], [-18, 540, 34, 150, 1, 2], [7, 530, 42, 215, 4, 4], [-8, 510, 36, 185, 0, 2], [13, 450, 32, 100, 5, 1]];
    for (const [a, r, w, h, st, ci] of heroes) tower(G, stand(a * flip, r, 70), w, h, st, TOWERS[ci], -0.75 + (ci % 3) * 0.15, true);
    for (let i = 0; i < 50; i++) {
      const a = (rnd() - 0.42) * 110, r = 370 + rnd() * 240, p = stand(a * flip, r, 60 + rnd() * 60);
      if (Math.hypot(p[0] - CENTER_X, p[1] - MID_Y) > 820) continue;
      const core = Math.exp(-(((a - 22) / 22) ** 2)) + 0.6 * Math.exp(-(((a + 28) / 14) ** 2));
      const h = 38 + rnd() * 40 + core * (30 + rnd() * 60);
      tower(G, p, 22 + rnd() * 16, h, [6, 5, 1, 6, 0, 2, 4][i % 7], k3(TOWERS[(rnd() * 8) | 0], 0.8 + rnd() * 0.4), -0.7 + (rnd() < 0.5 ? 0 : 0.25), i % 4 === 0);
    }
    range(G, { a0: -100, a1: 100, r: 860, depth: 180, h: 110, seed: 4, ni: 80, nj: 6, base: 0.7, rough: 0.4, col: wooded([0.07, 0.1, 0.06], [0.12, 0.12, 0.08]) });
    S.skyline(-PI / 2, 420, { n: 14, spread: 0.9, h: 70 });
  } else if (kind === "peaks") {
    const it = mountainRanges(S, flip, { r0: 220, k: 1.35 });
    while (!it.next().done);
    for (let i = 0; i < 200; i++) { const x = (rnd() - 0.5) * 900, dd = 50 + rnd() * 200; farTree(G, onFar(x, dd), 12 + rnd() * 10, PINE[i % 3], true, 5); }
  } else {
    const palm = kind === "palms";
    range(G, { a0: -110, a1: 110, r: 760, depth: 220, h: kind === "hills" ? 170 : palm ? 60 : 120, seed: 6, ni: 90, nj: 8, base: 0.7, rough: 0.5, kind: K.hedge, tex: 0.2, o: MATTE, col: wooded([0.05, 0.09, 0.05], [0.13, 0.13, 0.07], 0.25) });
    for (let i = 0; i < 500; i++) {
      const x = (rnd() - 0.5) * 800, dd = 50 + rnd() * 240, p = onFar(x, dd);
      if (Math.hypot(p[0] - CENTER_X, p[1] - MID_Y) > 860) continue;
      if (palm && i % 8 === 0) S.tree(p, 24, { kind: "palm", G }); else farTree(G, p, 12 + rnd() * 10, mix3(!palm && i % 9 === 0 ? AUTUMN[i % 3] : LEAVES[i % 5], AIR, 0.08), !palm && i % 3 === 0, 5);
    }
    if (palm) for (let i = 0; i < 18; i++) {
      const a = 14 + rnd() * 26, p = stand(a * flip, 420 + rnd() * 120, 70);
      tower(G, p, 24 + rnd() * 12, 70 + rnd() * 90, [2, 1, 5, 0, 6][i % 5], [[0.45, 0.42, 0.36], [0.05, 0.16, 0.18], [0.4, 0.28, 0.2], [0.1, 0.18, 0.26]][i % 4], -0.7, i % 3 === 0);
    }
  }

  // One tower, or the crown of the arch, stands clear beside the board.
  if (flip > 0) suspension(G, A, Bp, { deck: 25, top: 104, t0: sOf(0), t1: sOf(Math.min(160, land0 - 20)), col: [0.62, 0.35, 0.04] });
  else archBridge(G, A, Bp, { deck: 25, top: 98, t0: sOf(-70), t1: sOf(70), col: [0.48, 0.1, 0.06] });

  // Boats.
  riverboat(G, W3(...seen(22 * flip, 250), WZ), -0.25 * flip);
  barge(G, W3(...seen(-20 * flip, 300), WZ), 0.5 * flip);
  for (const [a, r, s] of [[-10, 200, 1], [12, 215, 1.1], [-22, 215, 1.0], [28, 220, 1.1], [4, 300, 1], [-30, 260, 1]]) sailboat(G, W3(...seen(a * flip, r), WZ), s * 1.2, rnd() * 3);
  // Trees along the near shore, off to the sides.
  for (let i = 0; i < 40; i++) { const x = (i % 2 ? 1 : -1) * (120 + rnd() * 250); farTree(G, W3(x, nearB(x) - 8 - rnd() * 20, -1), 12 + rnd() * 8, LEAVES[i % 5]); }
}

// Frame along a bridge from a to b: P(s along 0..1, w across, z).
function span(a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy), ux = dx / len, uy = dy / len;
  return { P: (s, w, z) => W3(a[0] + dx * s - uy * w, a[1] + dy * s + ux * w, z), side: [-uy, ux, 0] };
}
const PAINTED = { rough: 0.6 };
function bridgeDeck(G, F, deck, col, hw = 7) {
  const n = 28, zAt = (s) => deck - 14 * (1 - smooth(0, 0.25, Math.min(s, 1 - s))) ** 1.5;
  const path = (w, dz) => Array.from({ length: n + 1 }, (_, i) => F.P(i / n, w, zAt(i / n) + dz));
  const near = F.side[1] < 0 ? 1 : -1;
  G.use([0.1, 0.1, 0.11], K.paint); G.sheet([path(-hw, 0), path(hw, 0)], UP);
  G.use(k3(col, 0.5), K.paint, MATTE); G.sheet([path(-hw, -3.5), path(hw, -3.5)], DOWN);
  G.use(col, K.paint, PAINTED);
  for (const w of [-hw, hw]) G.sheet([path(w, -3.5), path(w, 1.2)], k3(F.side, Math.sign(w)));
  // A stiffening truss along the near side.
  G.use(k3(col, 0.45), K.paint, MATTE);
  for (let i = 0; i < n * 2; i++) { const s0 = i / (n * 2), s1 = (i + 1) / (n * 2), w = near * (hw + 0.6); G.bar(F.P(s0, w, zAt(s0) + (i % 2 ? 1 : -3.3)), F.P(s1, w, zAt(s1) + (i % 2 ? -3.3 : 1)), 0.35, 3); }
  // Piers under the approaches.
  G.use([0.36, 0.34, 0.31], K.concrete);
  for (const s of [0.05, 0.12, 0.19, 0.26, 0.84, 0.9, 0.96]) for (const w of [-4.5, 4.5]) G.beam(F.P(s, w, -4), F.P(s, w, zAt(s) - 3), 3, 4);
  // Lamps set in the deck's side.
  for (let i = 1; i < 70; i++) { const s = i / 70; nightLight(G, F.P(s, near * (hw + 1.4), zAt(s) + 0.5), 1.4, 1.0, col); }
  return zAt;
}
// A small light seen from every side.
function lampDot(G, p, r) {
  const a = [p[0] - r, p[1], p[2] - r], b = [p[0] + r, p[1], p[2] - r], c = [p[0], p[1] + r, p[2] - r], d = [p[0], p[1] - r, p[2] - r], t = [p[0], p[1], p[2] + r];
  G.poly([a, d, t], [-1, -1, 0.5]); G.poly([d, b, t], [1, -1, 0.5]); G.poly([b, c, t], [1, 1, 0.5]); G.poly([c, a, t], [-1, 1, 0.5]);
}

function suspension(G, a, b, { deck, top, t0, t1, col }) {
  const F = span(a, b), hw = 9;
  const zAt = bridgeDeck(G, F, deck, col, hw);
  const near = F.side[1] < 0 ? 1 : -1;
  for (const t of [t0, t1]) {
    G.use([0.38, 0.36, 0.33], K.concrete); G.beam(F.P(t, -hw - 7, 2), F.P(t, hw + 7, 2), 12, 10);
    G.use(col, K.paint, PAINTED);
    for (const w of [-hw - 2, hw + 2]) {
      spar(G, [F.P(t, w * 1.2, 6), F.P(t, w, deck), F.P(t, w * 0.92, top + 4)], (u) => mix(5, 3.2, u), (u) => mix(6, 3.6, u), { side: F.side });
      spar(G, [F.P(t, w * 0.92, top + 4), F.P(t, w * 0.92, top + 9)], (u) => mix(3.4, 1.2, u), (u) => mix(3.8, 1.4, u), { side: F.side });
    }
    const H = top - deck;
    for (const [z, th] of [[deck - 7, 4], [deck + H * 0.36, 4], [deck + H * 0.68, 4], [top - 4, 7]]) G.beam(F.P(t, -hw, z), F.P(t, hw, z), 3, th);
    for (const [z0, z1] of [[deck + H * 0.38, deck + H * 0.66], [deck + H * 0.7, top - 8]]) { G.bar(F.P(t, -hw, z0), F.P(t, hw, z1), 0.8, 4); G.bar(F.P(t, hw, z0), F.P(t, -hw, z1), 0.8, 4); }
    for (let z = deck + 8; z < top; z += 12) nightLight(G, F.P(t, near * (hw + 5), z), 1.4, 2.4, col);
    G.use([1, 0.15, 0.1], K.glow, { glow: 1.5 }); for (const w of [-hw - 2, hw + 2]) lampDot(G, F.P(t, w * 0.92, top + 10), 1.4);
  }
  // Main cables and hangers.
  const s0 = Math.max(0.1, t0 - (t1 - t0) * 0.6), s1 = Math.min(0.95, t1 + (t1 - t0) * 0.6);
  const cab = (s) => {
    if (s >= t0 && s <= t1) { const u = ((s - t0) / (t1 - t0)) * 2 - 1; return mix(deck + 5, top, u * u); }
    const u = s < t0 ? (t0 - s) / (t0 - s0) : (s - t1) / (s1 - t1);
    return mix(top, zAt(s < t0 ? s0 : s1) + 2, u) - 9 * Math.sin(u * PI);
  };
  for (const w of [-hw - 1, hw + 1]) {
    G.use(col, K.paint, PAINTED);
    for (const [p, q, n] of [[s0, t0, 12], [t0, t1, 24], [t1, s1, 12]]) {
      const pts = Array.from({ length: n + 1 }, (_, i) => { const s = mix(p, q, i / n); return F.P(s, w, cab(s)); });
      G.tube(pts, 1.4, 5);
      for (let i = 1; i < n; i++) { const s = mix(p, q, i / n); if (cab(s) - zAt(s) > 3) G.bar(F.P(s, w, zAt(s)), pts[i], 0.32, 3); }
    }
  }
  for (let i = 1; i < 60; i++) { const s = mix(s0, s1, i / 60); nightLight(G, F.P(s, near * (hw + 2.8), cab(s)), 1.2, 1.2, col); }
  G.use([0.38, 0.36, 0.33], K.concrete);
  for (const s of [s0, s1]) G.beam(F.P(s, -hw - 4, zAt(s) / 2), F.P(s, hw + 4, zAt(s) / 2), 14, zAt(s) + 8);
}

function archBridge(G, a, b, { deck, top, t0, t1, col }) {
  const F = span(a, b), hw = 7;
  const zAt = bridgeDeck(G, F, deck, col, hw);
  const near = F.side[1] < 0 ? 1 : -1;
  const n = 20, bow = (u) => 1 - (u * 2 - 1) ** 2, up = (u) => mix(deck - 10, top, bow(u)), lo = (u) => up(u) - mix(12, 6, bow(u));
  for (const w of [-hw - 1, hw + 1]) {
    const A = [], Bq = [];
    for (let i = 0; i <= n; i++) { const u = i / n, s = mix(t0, t1, u); A.push(F.P(s, w, up(u))); Bq.push(F.P(s, w, lo(u))); }
    G.use(col, K.paint, PAINTED); G.truss(A, Bq, 1.5, 0.7, 5, true);
    for (let i = 1; i < n; i++) { const s = mix(t0, t1, i / n); if (Bq[i][2] > deck + 2) G.bar(F.P(s, w, deck), Bq[i], 0.4, 3); }
  }
  for (let i = 4; i <= n - 4; i += 2) { const u = i / n, s = mix(t0, t1, u); G.bar(F.P(s, -hw, up(u)), F.P(s, hw, up(u)), 0.8, 4); }
  // Side trusses.
  for (const [p, q] of [[Math.max(0.05, t0 - 0.2), t0], [t1, Math.min(0.95, t1 + 0.3)]]) for (const w of [-hw, hw]) {
    const A = [], Bq = [];
    for (let i = 0; i <= 8; i++) { const s = mix(p, q, i / 8); A.push(F.P(s, w, zAt(s) + 11)); Bq.push(F.P(s, w, zAt(s))); }
    G.truss(A, Bq, 0.9, 0.5, 4, true);
  }
  G.use([0.38, 0.36, 0.33], K.concrete);
  for (const t of [t0, t1]) G.beam(F.P(t, -hw - 6, (deck - 10) / 2), F.P(t, hw + 6, (deck - 10) / 2), 13, deck - 4);
  for (let i = 2; i < n - 1; i++) nightLight(G, F.P(mix(t0, t1, i / n), near * (hw + 3.2), up(i / n)), 2, 2, col);
}

function riverboat(G, p, yaw) {
  const hull = rect(54, 13, yaw, 5);
  G.use([0.6, 0.6, 0.58], K.paint); prism(G, p, hull, -1, 4);
  G.use([0.7, 0.68, 0.62], K.tower); prism(G, p, rect(44, 11, yaw, 3), 4, 9); prism(G, p, rect(36, 9, yaw, 2), 9, 14); prism(G, p, rect(12, 7, yaw), 14, 18);
  const f = [Math.cos(yaw), Math.sin(yaw), 0], s = [-f[1], f[0], 0];
  for (const k of [-3, 3]) { const q = add(add(p, f, 14), s, k); G.use([0.05, 0.05, 0.05], K.paint); G.bar(add(q, UP, 12), add(q, UP, 30), 1.1, 6); G.use([0.6, 0.45, 0.1], K.paint); G.bar(add(q, UP, 30), add(q, UP, 32), 1.1, 6, 1.8); }
  const wheel = add(add(p, f, -29), UP, 4);
  G.use([0.5, 0.06, 0.04], K.paint); G.bar(add(wheel, s, -5), add(wheel, s, 5), 4.5, 8);
}
function barge(G, p, yaw) {
  const f = [Math.cos(yaw), Math.sin(yaw), 0];
  for (let i = 0; i < 3; i++) { const q = add(p, f, i * 32 - 32); block3(G, q, 30, 11, -1, 3, yaw, [0.2, 0.1, 0.06], K.paint); block3(G, q, 26, 8, 3, 5, yaw, [0.08, 0.08, 0.08], K.paint, { k: 0.8 }); }
  const q = add(p, f, -58); block3(G, q, 16, 10, -1, 5, yaw, [0.6, 0.6, 0.6], K.paint); block3(G, q, 10, 8, 5, 11, yaw, [0.7, 0.7, 0.7]); block3(G, q, 6, 7, 11, 15, yaw, [0.7, 0.7, 0.7]);
}
function sailboat(G, p, s, yaw) {
  G.use([0.7, 0.7, 0.7], K.paint); prism(G, p, rect(10 * s, 3.4 * s, yaw, 1.4 * s), -0.5, 1.5 * s);
  const f = [Math.cos(yaw), Math.sin(yaw), 0], n = [-f[1], f[0], 0];
  G.use([0.85, 0.84, 0.8], K.paint);
  const m = add(p, UP, 2.5 * s), t = add(p, UP, 17 * s);
  for (const h of [n, k3(n, -1)]) { G.poly([m, add(m, f, -5 * s), t], h); G.poly([add(m, f, 1 * s), add(m, f, 5.5 * s), add(t, DOWN, 3 * s)], h); }
}

// ---- Inland: a low city, woods or hills ---------------------------------------------------------

function countryView(S, kind, flip) {
  const G = S.far, rnd = S.rnd, city = kind === "city", palm = kind === "palms";
  S.ground([0.06, 0.09, 0.04]);
  const tall = kind === "hills" ? 1.6 : palm ? 0.6 : 1;
  range(G, { a0: -120, a1: 120, r: 700, depth: 240, h: 120 * tall, seed: 2, ni: 100, nj: 8, base: 0.65, rough: 0.5, col: wooded([0.06, 0.09, 0.08], [0.12, 0.13, 0.09], 0.15) });
  const mid = range(G, { a0: -120, a1: 120, r: 460, depth: 200, h: (city ? 50 : 64) * tall, seed: 9, ni: 120, nj: 10, base: 0.6, rough: 0.6, kind: K.hedge, tex: 0.2, o: MATTE,
    peaks: [[-28 * flip, 1.15, 22], [26 * flip, 1.05, 20]], col: wooded([0.035, 0.07, 0.03], [0.13, 0.13, 0.05], 0.1) });
  const fore = city ? null : range(G, { a0: -110, a1: 110, r: 290, depth: 130, h: 26 * tall, seed: 14, ni: 100, nj: 8, base: 0.6, rough: 0.5, kind: K.hedge, tex: 0.25, o: MATTE,
    peaks: [[-34 * flip, 1.2, 20], [30 * flip, 1.0, 18]], col: wooded([0.04, 0.075, 0.03], [0.15, 0.14, 0.06]) });
  if (city) {
    for (const [a, r, w, h, st, ci] of [[24, 330, 30, 120, 0, 1], [31, 300, 26, 90, 4, 0], [-25, 320, 28, 100, 2, 4], [8, 360, 30, 130, 3, 7], [-31, 280, 24, 70, 5, 3]]) tower(G, W3(...seen(a * flip, r), -1), w, h, st, TOWERS[ci], -0.7, true);
    for (let i = 0; i < 60; i++) {
      const a = (rnd() - 0.5) * 120, [x, y] = seen(a, 210 + rnd() * 130), core = Math.exp(-(((a * flip - 24) / 22) ** 2));
      tower(G, W3(x, y, -1), 16 + rnd() * 14, 16 + rnd() * 22 + core * rnd() * 50, [6, 5, 6, 1, 0][i % 5], k3(TOWERS[(rnd() * 8) | 0], 0.8 + rnd() * 0.4), -0.7);
    }
  }
  const n = city ? 260 : 900;
  for (let i = 0; i < n; i++) {
    const a = (rnd() - 0.5) * 120;
    const p = city ? (i % 2 ? mid(a, rnd() * 0.6) : W3(...seen(a, 165 + rnd() * 60), 0)) : i % 3 ? fore(a, 0.1 + rnd() * 0.6) : mid(a, 0.2 + rnd() * 0.45);
    if (!city && fbm(p[0] / 50, p[1] / 50, 3) > 0.6) continue;
    const far = p[1] - MID_Y > 280, h = (far ? 11 : 8) + rnd() * 7;
    if (palm && i % 6 === 0) { S.tree(p, 16 + rnd() * 6, { kind: "palm", G }); continue; }
    const gold = !palm && fbm(p[0] / 30 + 9, p[1] / 30, 2) > 0.68, pine = !palm && !gold && i % 3 === 0;
    const c = gold ? AUTUMN[i % 3] : pine ? PINE[i % 3] : k3(LEAVES[i % 5], 0.8 + rnd() * 0.4);
    farTree(G, add(p, DOWN, 1.5), h, far ? mix3(c, AIR, 0.1) : c, pine, 5);
  }
  if (fore) for (const [ca, cs] of [[-22, 0.3], [5, 0.25], [24, 0.32]]) for (let i = 0; i < 12; i++) {
    const a = ca * flip + (rnd() - 0.5) * 10;
    lodge(G, add(fore(a, cs + (rnd() - 0.5) * 0.2), DOWN, 0.5), 7 + rnd() * 6, 5 + rnd() * 4, -a * DEG + (rnd() - 0.5), i);
  }
  S.hills(-PI, 0, 650, 70, { c: [0.1, 0.12, 0.07], n: 50 });
}
