// Open: a horseshoe of weathered steel and concrete. Tall roofed stands
// close the south end and both sides; the north end stays low and opens
// onto a river city or a mountain range, with the board carried over the
// view on an open steel trestle.
import { CENTER_X, MID_Y, mix3 } from "../render/shared.js";
import { PERIMETER, ARC, at, corner, from, normalAt, EAST, NORTH, WEST, SOUTH, bays, grow, samples, runAt } from "./bowl.js";
import { K, mix, clamp, smooth, add, sub, cross, norm, dot, lerp, dist, UP, DOWN, inward, outward, along, back } from "./kit.js";
import { tier, grey, dye } from "./parts.js";
import { SIGN, aspect } from "./signs.js";
import { MEMBRANE, walk, deckOver, speakerTower, boardWing, plinth, bezel, crest, house, hangBanks } from "./common.js";
import { vista } from "./backdrop-open.js";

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
