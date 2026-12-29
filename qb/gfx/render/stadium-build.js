// The stadium's shape, with no drawing in it, so that the same geometry can
// be built here and have its occlusion baked offline (assets/stadium-ao.bin).
// Nothing that decides where a vertex is may depend on the teams.
import { CENTER_X, MID_Y, dice, mix3 } from "./shared.js";

export const BOWL = { hw: CENTER_X + 13, hl: 74, r: 24 };
const sx = 2 * (BOWL.hw - BOWL.r), sy = 2 * (BOWL.hl - BOWL.r), arc = (BOWL.r * Math.PI) / 2;
const cx0 = BOWL.hw - BOWL.r, cy0 = BOWL.hl - BOWL.r;
const LEGS = [
  { len: sy, p: [BOWL.hw, -cy0, 0, 1, 0] },
  { len: arc, c: [cx0, cy0], a: 0 },
  { len: sx, p: [cx0, BOWL.hl, -1, 0, Math.PI / 2] },
  { len: arc, c: [-cx0, cy0], a: Math.PI / 2 },
  { len: sy, p: [-BOWL.hw, cy0, 0, -1, Math.PI] },
  { len: arc, c: [-cx0, -cy0], a: Math.PI },
  { len: sx, p: [-cx0, -BOWL.hl, 1, 0, Math.PI * 1.5] },
  { len: arc, c: [cx0, -cy0], a: Math.PI * 1.5 },
];
let acc = 0;
for (const L of LEGS) { L.t = acc; acc += L.len; }
export const PERIMETER = acc;
const legStart = (i) => LEGS[i].t;
function legOf(t) {
  const w = ((t % PERIMETER) + PERIMETER) % PERIMETER;
  for (let i = 7; i >= 0; i--) if (w >= LEGS[i].t) return [LEGS[i], w - LEGS[i].t];
}
// `t` is yards along the inner wall, counter-clockwise; d yards outside it.
export function at(t, d, z = 0) {
  const [L, s] = legOf(t);
  if (L.p) { const [x, y, ux, uy, a] = L.p; return [CENTER_X + x + ux * s + Math.cos(a) * d, MID_Y + y + uy * s + Math.sin(a) * d, z]; }
  const a = L.a + s / BOWL.r;
  return [CENTER_X + L.c[0] + Math.cos(a) * (BOWL.r + d), MID_Y + L.c[1] + Math.sin(a) * (BOWL.r + d), z];
}
const normalAt = (t) => { const [L, s] = legOf(t); return L.p ? L.p[4] : L.a + s / BOWL.r; };
const grow = (t, d) => (legOf(t)[0].c ? 1 + d / BOWL.r : 1);
// Samples along a stretch, including where legs join.
function samples(t0, t1, d, step = 6, arcStep = 2.2) {
  const out = [t0];
  let t = t0;
  while (t < t1 - 1e-6) {
    const [L, s] = legOf(t + 1e-7);
    const end = Math.min(t1, t + (L.len - s + 1e-7));
    const n = Math.max(1, Math.ceil((end - t) / (L.c ? arcStep * 40 / (24 + Math.max(0, d)) : step) - 1e-6));
    for (let k = 1; k <= n; k++) out.push(k === n ? end : t + ((end - t) * k) / n);
    t = end;
  }
  return out;
}

// The pieces of a stretch that lie on one leg each.
function pieces(t0, t1) {
  const out = [];
  for (let t = t0; t < t1 - 1e-4; ) {
    const [L, s] = legOf(t + 1e-6), e = Math.min(t1, t + L.len - s);
    out.push({ a: t, b: e, curved: !!L.c, len: e - t, leg: L });
    t = e;
  }
  return out;
}

export const SURF = { concrete: 0, metal: 1, floor: 2, grime: 3, panel: 4, fabric: 5, plain: 6, slat: 7 };

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const UP = [0, 0, 1], DOWN = [0, 0, -1];
const lift = (v, i) => (i === 2 ? v + 0.35 : v);

function collector() {
  const pos = [], nor = [], col = [], fin = [], idx = [];
  let M = { c: [0.5, 0.5, 0.5], rough: 0.8, surf: 0, glow: 0 };
  const vert = (p, n) => { pos.push(p[0], p[1], p[2]); nor.push(n[0], n[1], n[2]); col.push(M.c[0], M.c[1], M.c[2]); fin.push(1, M.rough, M.surf, M.glow); };
  const api = {
    pos, nor, col, fin, idx,
    use(c, surf = SURF.concrete, rough = 0.85, glow = 0) { M = { c, surf, rough, glow }; return api; },
    // A four-cornered face looking along `hint`, split about every `cell`.
    face(a, b, c, d, hint, cell = 0) {
      let n = cross(sub(c, a), sub(d, b));
      if (Math.hypot(...n) < 1e-9) return;
      n = norm(n);
      if (dot(n, hint) < 0) { [b, d] = [d, b]; n = [-n[0], -n[1], -n[2]]; }
      const nu = cell ? Math.max(1, Math.round(dist(a, b) / cell)) : 1, nv = cell ? Math.max(1, Math.round(dist(a, d) / cell)) : 1;
      const i0 = pos.length / 3;
      for (let j = 0; j <= nv; j++) {
        const l = lerp(a, d, j / nv), r = lerp(b, c, j / nv);
        for (let i = 0; i <= nu; i++) vert(lerp(l, r, i / nu), n);
      }
      for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const k = i0 + j * (nu + 1) + i; idx.push(k, k + 1, k + nu + 2, k, k + nu + 2, k + nu + 1); }
    },
    tri(a, b, c, hint) {
      let n = norm(cross(sub(b, a), sub(c, a)));
      if (dot(n, hint) < 0) { [b, c] = [c, b]; n = [-n[0], -n[1], -n[2]]; }
      const i = pos.length / 3;
      vert(a, n); vert(b, n); vert(c, n); idx.push(i, i + 1, i + 2);
    },
    bar(a, b, r, sides = 6, r1 = r) {
      const D = norm(sub(b, a));
      const U = norm(cross(Math.abs(D.z) < 0.9 ? UP : [1, 0, 0], D)), V = cross(D, U);
      const i0 = pos.length / 3;
      for (let s = 0; s <= sides; s++) {
        const t = (s / sides) * Math.PI * 2, cs = Math.cos(t), sn = Math.sin(t);
        const n = [U[0] * cs + V[0] * sn, U[1] * cs + V[1] * sn, U[2] * cs + V[2] * sn];
        vert([a[0] + n[0] * r, a[1] + n[1] * r, a[2] + n[2] * r], n);
        vert([b[0] + n[0] * r1, b[1] + n[1] * r1, b[2] + n[2] * r1], n);
        const i = i0 + s * 2;
        if (s < sides) idx.push(i, i + 2, i + 3, i, i + 3, i + 1);
      }
    },
  };
  return api;
}

// Flat cards with their own coordinates: signs, railings, glass.
function cards() {
  const pos = [], uv = [], ex = [], idx = [];
  return {
    pos, uv, ex, idx,
    // a, b bottom left and right as seen; c, d top right and left.
    quad(a, b, c, d, [u0, v0, u1, v1], e = [0, 0, 0, 0]) {
      const i = pos.length / 3;
      pos.push(...a, ...b, ...c, ...d);
      uv.push(u0, v0, u1, v0, u1, v1, u0, v1);
      for (let k = 0; k < 4; k++) ex.push(...e);
      idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
    },
  };
}

// The sign atlas, in pixels of a 4096 square; stadium-signs.js paints it.
export const ATLAS = 4096;
export function signs() {
  const R = (x, y, w, h, e = 2) => [(x + e) / ATLAS, 1 - (y + h - e) / ATLAS, (x + w - e) / ATLAS, 1 - (y + e) / ATLAS];
  const list = (n, f) => Array.from({ length: n }, (_, i) => f(i));
  const boxes = {
    screen: [[0, 0, 2048, 1024], [2048, 0, 2048, 1024]],
    ribbon: list(16, (i) => [(i % 2) * 2048, 1024 + (i >> 1) * 128, 2048, 128]), // 16:1
    pad: list(12, (i) => [0, 2048 + i * 160, 1024, 160]), // 6.4:1
    board: list(6, (i) => [1024 + (i % 4) * 512, 2048 + (i >> 2) * 256, 512, 256]), // 2:1
    wing: list(2, (i) => [3072 + i * 512, 2048, 512, 1024]), // 1:2
    banner: list(4, (i) => [1024 + i * 256, 2560, 256, 640]), // 1:2.5
    low: list(2, (i) => [1024 + (i % 2) * 1536, 3200 + (i >> 1) * 200, 1536, 200]), // wide lit strips
  };
  const uv = {};
  for (const k in boxes) uv[k] = boxes[k].map((b) => R(...b));
  return { boxes, uv };
}

const LOWER = { rows: 30, d0: 1.4, z0: 3.0, run: 0.92, rise: 0.47 };
const UPPER = { rows: 28, d0: 26.5, z0: 30.5, run: 0.92, rise: 0.6 };
const rowD = (T, r) => T.d0 + r * T.run, rowZ = (T, r) => T.z0 + r * T.rise;

export function buildStadium({ home, second }) {
  const B = collector(), lit = cards(), matte = cards(), rails = cards(), glass = cards();
  const S = signs().uv;
  const rnd = dice(77);
  const seats = [];
  const grey = (v, w = 0) => [v * (1 + w), v, v * (1 - w)];
  const conc = grey(0.36, 0.05), concD = grey(0.2, 0.04), concL = grey(0.46, 0.05);
  const steel = [0.075, 0.08, 0.09], white = [0.62, 0.62, 0.6], dark = [0.025, 0.026, 0.03], alu = [0.4, 0.41, 0.43];
  const trim = mix3(home, [0.08, 0.08, 0.08], 0.25).map((v) => v * 0.8), trimD = mix3(home, [0.03, 0.03, 0.035], 0.72);
  const gold = second.map((v) => v * 0.65), lamp = [1, 0.93, 0.82];
  const { concrete, metal, floor, grime, panel, fabric, plain, slat } = SURF;

  const inward = (t) => { const a = normalAt(t); return [-Math.cos(a), -Math.sin(a), 0]; };
  const outward = (t) => { const a = normalAt(t); return [Math.cos(a), Math.sin(a), 0]; };
  const along = (t) => { const a = normalAt(t) + Math.PI / 2; return [Math.cos(a), Math.sin(a), 0]; };
  const back = (t) => along(t).map((v) => -v);
  // A surface swept along the bowl. hint: function of t, or a vector.
  const sweep = (t0, t1, d0, z0, d1, z1, hint, cell = 0, step = 6) => {
    const ts = samples(t0, t1, Math.max(d0, d1), step);
    for (let i = 0; i + 1 < ts.length; i++) {
      const a = ts[i], b = ts[i + 1];
      B.face(at(a, d0, z0), at(b, d0, z0), at(b, d1, z1), at(a, d1, z1), typeof hint === "function" ? hint((a + b) / 2) : hint, cell);
    }
  };
  const wall = (t0, t1, d, z0, z1, cell = 0) => sweep(t0, t1, d, z0, d, z1, inward, cell);
  const deck = (t0, t1, d0, d1, z, cell = 0) => sweep(t0, t1, d0, z, d1, z, UP, cell);
  const under = (t0, t1, d0, d1, z, cell = 0) => sweep(t0, t1, d0, z, d1, z, DOWN, cell);
  // A face across the stands at t; `dir` +1 looks toward larger t.
  const side = (t, dir, pts, cell = 0) => B.face(...pts.map(([d, z]) => at(t, d, z)), dir > 0 ? along(t) : back(t), cell);
  const sideBox = (t, dir, d0, d1, z0, z1, cell) => side(t, dir, [[d0, z0], [d1, z0], [d1, z1], [d0, z1]], cell);
  // Solid block in bowl coordinates.
  const block = (t0, t1, d0, d1, z0, z1, { top = true, bot = false, rear = false, cell = 0 } = {}) => {
    wall(t0, t1, d0, z0, z1, cell);
    sideBox(t0, -1, d0, d1, z0, z1, cell); sideBox(t1, 1, d0, d1, z0, z1, cell);
    if (top) deck(t0, t1, d0, d1, z1, cell);
    if (bot) under(t0, t1, d0, d1, z0, cell);
    if (rear) sweep(t0, t1, d1, z0, d1, z1, outward, cell);
  };
  // A rigid frame at an origin: x to the viewer's right when looking out
  // from the field, y outward, z up.
  const frame = (o, yaw) => {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const P = (x, y, z) => [o[0] + s * x + c * y, o[1] - c * x + s * y, z];
    const H = (x, y, z = 0) => [s * x + c * y, -c * x + s * y, z];
    const box = (x0, x1, y0, y1, z0, z1, { cell = 0, bot = true, rear = false, top = true } = {}) => {
      B.face(P(x0, y0, z0), P(x1, y0, z0), P(x1, y0, z1), P(x0, y0, z1), H(0, -1), cell);
      B.face(P(x0, y0, z0), P(x0, y1, z0), P(x0, y1, z1), P(x0, y0, z1), H(-1, 0), cell);
      B.face(P(x1, y0, z0), P(x1, y1, z0), P(x1, y1, z1), P(x1, y0, z1), H(1, 0), cell);
      if (top) B.face(P(x0, y0, z1), P(x1, y0, z1), P(x1, y1, z1), P(x0, y1, z1), UP, cell);
      if (bot) B.face(P(x0, y0, z0), P(x1, y0, z0), P(x1, y1, z0), P(x0, y1, z0), DOWN, cell);
      if (rear) B.face(P(x0, y1, z0), P(x1, y1, z0), P(x1, y1, z1), P(x0, y1, z1), H(0, 1), cell);
    };
    const card = (C, x0, x1, y, z0, z1, uv, e) => C.quad(P(x0, y, z0), P(x1, y, z0), P(x1, y, z1), P(x0, y, z1), uv, e);
    return { P, H, box, card };
  };
  const frameAt = (t, d) => frame(at(t, d), normalAt(t));
  // A sign on the bowl wall, reading left to right from the field.
  const arcCard = (C, t0, t1, d, z0, z1, [u0, v0, u1, v1], e) => {
    const ts = samples(t0, t1, d, 30);
    const u = (t) => u1 + ((u0 - u1) * (t - t0)) / (t1 - t0);
    for (let i = 0; i + 1 < ts.length; i++) {
      const a = ts[i], b = ts[i + 1];
      C.quad(at(b, d, z0), at(a, d, z0), at(a, d, z1), at(b, d, z1), [u(b), v0, u(a), v1], e);
    }
  };
  const rail = (a, b, h = 1.1, style = 0, off = 0) => {
    const l = dist(a, b);
    rails.quad(a, b, [b[0], b[1], b[2] + h], [a[0], a[1], a[2] + h], [off, 0, off + l, h], [style, h, 0, 0]);
    return off + l;
  };
  const arcRail = (t0, t1, d, z, h = 1.1, style = 0) => {
    const ts = samples(t0, t1, d, 30);
    let o = 0;
    for (let i = 0; i + 1 < ts.length; i++) o = rail(at(ts[i], d, z), at(ts[i + 1], d, z), h, style, o);
  };

  // ---- Sections, tunnels and openings --------------------------------
  const sec = [];
  [8, 3, 3, 3, 8, 3, 3, 3].forEach((n, i) => {
    for (let k = 0; k < n; k++) { const w = LEGS[i].len / n; sec.push({ i: sec.length, leg: i, k, n, a: legStart(i) + k * w, b: legStart(i) + (k + 1) * w }); }
  });
  const mid = (s) => (s.a + s.b) / 2;
  // Holes in a tier: [t0, t1) over rows [r0, r1).
  const holes = { [0]: [], [1]: [] };
  const TUN = { hw: 4.4, rows: 11 }; // half width in t at the wall
  const tunnels = [1, 3, 5, 7].map((i) => legStart(i) + arc / 2);
  for (const c of tunnels) holes[0].push({ t0: c - TUN.hw, t1: c + TUN.hw, r0: 0, r1: TUN.rows });
  const cut = (spans, h) => spans.flatMap(([a, b]) => (h.t1 <= a || h.t0 >= b ? [[a, b]] : [[a, h.t0], [h.t1, b]].filter(([x, y]) => y - x > 0.02)));
  const open = (a, b, list) => list.reduce(cut, [[a, b]]);

  function vomitory(T, L, tm, r0) {
    const d0 = rowD(T, r0), z0 = rowZ(T, r0 - 1), zTop = z0 + 3.0;
    const rows = Math.ceil((zTop - T.z0) / T.rise) - r0;
    const g = grow(tm, d0), hw = 1.7 / g, th = 0.35 / g;
    const t0 = tm - hw, t1 = tm + hw, dEnd = rowD(T, r0 + rows);
    holes[L].push({ t0, t1, r0, r1: r0 + rows });
    const zR = Math.max(zTop, rowZ(T, r0 + rows - 1) + 0.05);
    B.use(conc, concrete); block(t0, t0 + th, d0, dEnd, z0, zR); block(t1 - th, t1, d0, dEnd, z0, zR);
    B.use(concL, concrete); block(t0, t1, d0 - 0.05, dEnd, zR - 0.45, zR + 0.02, { bot: true }); wall(t0, t1, dEnd, zR, Math.max(zR + 0.01, rowZ(T, r0 + rows)));
    // Passage running back under the rows.
    B.use(concD, concrete);
    sideBox(t0 + th, 1, dEnd, dEnd + 5, z0, zR - 0.45); sideBox(t1 - th, -1, dEnd, dEnd + 5, z0, zR - 0.45); under(t0 + th, t1 - th, dEnd, dEnd + 5, zR - 0.45);
    B.use(grey(0.25), floor); deck(t0 + th, t1 - th, d0, dEnd + 5, z0 + 0.02);
    B.use([0.12, 0.1, 0.08], concrete, 0.8, 0.12); wall(t0 + th, t1 - th, dEnd + 5, z0, zR - 0.45);
    B.use(lamp, plain, 0.5, 0.25); wall(tm - 0.6 / g, tm + 0.6 / g, dEnd + 4.9, zR - 0.9, zR - 0.75);
    B.use(trim, slat, 0.5); wall(t0, t1, d0 - 0.07, zR - 0.45, zR - 0.33);
    arcCard(matte, tm - 0.5 / g, tm + 0.5 / g, d0 - 0.08, zR - 0.44, zR + 0.0, S.board[4 + (Math.floor(tm) % 2)]);
    arcRail(t0, t1, d0 + 0.1, zR, 1.05);
    rail(at(t0 + 0.1, d0 + 0.1, zR), at(t0 + 0.1, dEnd, zR)); rail(at(t1 - 0.1, d0 + 0.1, zR), at(t1 - 0.1, dEnd, zR));
  }

  function seating(T, L, s, r0 = 0, r1 = T.rows) {
    const mine = holes[L].filter((h) => h.t1 > s.a && h.t0 < s.b);
    const seatC = mix3(home, grey(0.12), 0.55).map((v) => v * 0.45);
    const east = s.leg === 0 || s.leg === 4;
    for (let r = r0; r < r1; r++) {
      const d = rowD(T, r), z = rowZ(T, r), g = grow(mid(s), d), gap = 0.75 / g;
      const spans = open(s.a, s.b, mine.filter((h) => r >= h.r0 && r < h.r1));
      for (const [a, b] of spans) {
        B.use(conc, concrete); wall(a, b, d, z - T.rise, z);
        B.use(grey(0.2, 0.03), floor); deck(a, b, d, d + T.run, z);
        const A = Math.max(a, s.a + gap), Bq = Math.min(b, s.b - gap);
        for (const [x, y, edge, dir] of [[a, Math.min(b, s.a + gap), s.a + gap, 1], [Math.max(a, s.b - gap), b, s.b - gap, -1]]) {
          if (y - x < 0.05 || (dir > 0 ? a > s.a + 1e-6 : b < s.b - 1e-6)) continue;
          // Half step in the aisle with a painted nosing.
          B.use(concL, floor); wall(x, y, d - T.run / 2, z - T.rise, z - T.rise / 2); deck(x, y, d - T.run / 2, d, z - T.rise / 2);
          if (r > r0) { sideBox(edge, dir, d - T.run / 2, d, z - T.rise, z - T.rise / 2); }
          B.use([0.6, 0.42, 0.05], plain, 0.6); deck(x, y, d - T.run / 2, d - T.run / 2 + 0.1, z - T.rise / 2 + 0.012); deck(x, y, d, d + 0.1, z + 0.012);
        }
        if (Bq - A < 0.5) continue;
        const club = east && T === LOWER && r >= 18 && s.k > 0 && s.k < s.n - 1;
        B.use(club ? gold.map((v) => v * 0.4) : seatC, plain, 0.45);
        if (T === LOWER && r < 12) { wall(A, Bq, d + 0.8, z + 0.35, z + 0.95); deck(A, Bq, d + 0.4, d + 0.8, z + 0.45); }
        const n = Math.floor(((Bq - A) * g) / 0.6);
        for (let k = 0; k < n; k++) {
          const t = A + ((Bq - A) * (k + 0.5)) / n, p = at(t, d + T.run * 0.6, z);
          seats.push({ x: p[0], y: p[1], z, yaw: normalAt(t) + Math.PI, sky: 1, section: s.i, upper: T === UPPER, row: r });
        }
      }
      // Handrail down the middle of each aisle.
      if (r % 6 === 2 && r + 4 <= r1 && !mine.some((h) => h.t0 <= s.a + 0.5 && r + 4 > h.r0 && r < h.r1)) {
        B.use(alu, plain, 0.35);
        const r2 = r + 4, p = (q, h) => at(s.a, rowD(T, q) - 0.2, rowZ(T, q) + h);
        B.bar(p(r, 1.0), p(r2, 1.0), 0.045, 4); B.bar(p(r, 0), p(r, 1.0), 0.04, 4); B.bar(p(r2, 0), p(r2, 1.0), 0.04, 4);
      }
    }
  }

  // ---- Lower bowl ------------------------------------------------------
  for (const s of sec) {
    if (tunnels.some((c) => c > s.a && c < s.b)) continue;
    if (s.i % 2 === 0) vomitory(LOWER, 0, mid(s), 15);
  }
  for (const s of sec) seating(LOWER, 0, s);
  const loD = rowD(LOWER, LOWER.rows), loZ = rowZ(LOWER, LOWER.rows - 1);

  // ---- Field wall ------------------------------------------------------
  const PADH = 2.7;
  for (const [a, b] of open(0, PERIMETER, holes[0].filter((h) => h.r0 === 0))) {
    B.use(concL, concrete);
    block(a, b, -0.02, 0.45, PADH, 3.25);
    deck(a, b, 0.45, LOWER.d0, 3.0);
    B.use(conc, concrete); sweep(a, b, 0.45, 3.0, 0.45, 3.25, outward);
    B.use(trimD, plain, 0.6); wall(a, b, 0.12, 0, PADH);
    arcRail(a, b, 0.2, 3.25, 1.15, 1);
    // Panels laid out per leg so that each keeps its proportions.
    let n = Math.floor(a);
    const order = [0, 4, 0, 3, 6, 0, 2, 0, 8, 3, 0, 7, 0, 9, 0, 5, 3, 10, 0, 0, 11, 3];
    for (const p of pieces(a, b)) {
      const count = Math.max(1, Math.round(p.len / 17)), w = p.len / count, u0 = S.pad;
      for (let k = 0; k < count; k++) {
        // Plain or striped behind the goal posts and on short runs.
        const short = w < 12, whole = !p.curved && p.len > p.leg.len - 0.1 && p.leg.len === sx;
        const u = u0[short ? (n++ % 2) * 3 : whole ? (k === 0 ? 3 : 5) : order[n++ % order.length]];
        arcCard(matte, p.a + k * w, p.a + (k + 1) * w, 0.1, 0, PADH, [u[0], u[1], u[0] + (u[2] - u[0]) * (short ? w / 17 : 1), u[3]]);
      }
    }
  }

  // ---- Tunnels -----------------------------------------------------------
  tunnels.forEach((c, ti) => {
    const t0 = c - TUN.hw, t1 = c + TUN.hw, dEnd = rowD(LOWER, TUN.rows), zEnd = rowZ(LOWER, TUN.rows - 1);
    // Retaining walls stepping up beside the cut.
    for (const [t, dir] of [[t0, 1], [t1, -1]]) {
      const inner = t + dir * 0.6;
      const [x, y] = dir > 0 ? [t, inner] : [inner, t];
      const steps = 4;
      for (let k = 0; k < steps; k++) {
        const ra = Math.round((k * TUN.rows) / steps), rb = Math.round(((k + 1) * TUN.rows) / steps);
        const zt = Math.max(4.2, rowZ(LOWER, rb - 1) + (k === steps - 1 ? 1.4 : 0.9)), da = k ? rowD(LOWER, ra) : -0.4;
        B.use(conc, concrete); block(x, y, da, rowD(LOWER, rb), 0, zt, { cell: 2.5 });
        B.use(concL, concrete); block(x - 0.05, y + 0.05, da - 0.05, rowD(LOWER, rb), zt, zt + 0.15);
        rail(at((x + y) / 2, da + 0.1, zt + 0.15), at((x + y) / 2, rowD(LOWER, rb) - 0.1, zt + 0.15), 0.8);
      }
    }
    // The vault. Built in a rigid frame; fillers close the wedge around it.
    const F = frameAt(c, 0), dF = 2.6, R = 3.0, spring = 2.9, crown = 5.3, W = 4.7, top = zEnd + 1.0;
    const prof = (k, more = 0) => { // k 0..1 across the opening, left to right
      const a = Math.PI - (k * Math.PI);
      return [Math.cos(a) * (R + more), spring + Math.sin(a) * (crown - spring + more)];
    };
    const N = 14;
    const front = (x0, z0, x1, z1, x2, z2, x3, z3, y) => B.face(F.P(x0, y, z0), F.P(x1, y, z1), F.P(x2, y, z2), F.P(x3, y, z3), F.H(0, -1));
    B.use(concL, concrete);
    F.box(-W, -R, dF, dEnd + 0.5, 0, top, { bot: false, cell: 3 }); F.box(R, W, dF, dEnd + 0.5, 0, top, { bot: false, cell: 3 });
    F.box(-R, R, dF, dEnd + 0.5, crown + 0.6, top);
    for (let k = 0; k < N; k++) {
      const [ax, az] = prof(k / N), [bx, bz] = prof((k + 1) / N);
      B.use(concL, concrete); front(ax, az, bx, bz, bx, top, ax, top, dF);
      // Moulded arch ring.
      const [cx, cz] = prof((k + 1) / N, 0.55), [dx, dz] = prof(k / N, 0.55);
      B.use(ti % 3 === 0 ? trim : grey(0.1), panel, 0.5); front(ax, az, bx, bz, cx, cz, dx, dz, dF - 0.18);
      B.use(dark, plain); B.face(F.P(dx, dF - 0.18, dz), F.P(cx, dF - 0.18, cz), F.P(cx, dF, cz), F.P(dx, dF, dz), F.H(cx, 0, 1));
      B.use(concD, concrete); B.face(F.P(ax, dF - 0.18, az), F.P(bx, dF - 0.18, bz), F.P(bx, dF + 16, bz), F.P(ax, dF + 16, az), F.H(-ax, 0, -1), 3);
    }
    for (const s of [-1, 1]) {
      B.use(concD, concrete); B.face(F.P(s * R, dF, 0), F.P(s * R, dF + 16, 0), F.P(s * R, dF + 16, spring), F.P(s * R, dF, spring), F.H(-s, 0), 3);
      B.use(ti % 3 === 0 ? trim : grey(0.1), panel, 0.5);
      const [x0, x1] = s < 0 ? [-R - 0.55, -R] : [R, R + 0.55];
      F.box(x0, x1, dF - 0.18, dF, 0, spring, { bot: false });
      B.use(trimD, plain, 0.5);
      F.box(s < 0 ? -R : R - 0.15, s < 0 ? -R + 0.15 : R, dF, dF + 8, 0, 2.0, { bot: false });
    }
    for (let k = 0; k < 6; k++) { // ribs and lights down the passage
      const y = dF + 1.2 + k * 2.6;
      B.use(lamp, plain, 0.5, 0.6);
      for (let j = 4; j < 10; j++) { const [ax, az] = prof(j / N, -0.06), [bx, bz] = prof((j + 1) / N, -0.06); B.face(F.P(ax, y, az), F.P(bx, y, bz), F.P(bx, y + 0.25, bz), F.P(ax, y + 0.25, az), DOWN); }
    }
    B.use(grey(0.16), floor); B.face(F.P(-4, 0, 0.015), F.P(4, 0, 0.015), F.P(4, dF + 16, 0.015), F.P(-4, dF + 16, 0.015), UP, 3);
    B.use([0.12, 0.1, 0.09], concrete, 0.8, 0.03); front(-R, 0, R, 0, R, crown + 0.4, -R, crown + 0.4, dF + 16);
    // Forecourt fill between the rigid portal and the splayed walls.
    for (const [t, e] of [[t0 + 0.5, W - 0.1], [t1 - 0.5, -W + 0.1]]) {
      B.use(conc, concrete); B.face(F.P(e, dF + 0.3, 0), at(t, dF + 0.3, 0), at(t, dF + 0.3, top), F.P(e, dF + 0.3, top), F.H(0, -1));
      B.use(conc, floor); B.face(F.P(e, dF + 0.3, top - 0.02), at(t, dF + 0.3, top - 0.02), at(t, dEnd + 0.5, top - 0.02), F.P(e, dEnd, top - 0.02), UP);
      B.face(at(t, 3, 0), at(t, dEnd, 0), at(t, dEnd, top), at(t, 3, top), F.H(-e, 0));
    }
    // Crown, sign and terrace over the portal.
    B.use(steel, panel, 0.5); F.box(-W - 0.1, W + 0.1, dF - 0.25, dF + 0.4, top - 0.3, top + 0.12);
    F.card(lit, -1.8, 1.8, dF - 0.33, crown + 0.75, crown + 2.55, S.board[ti]);
    B.use(dark, panel, 0.5); F.box(-1.95, 1.95, dF - 0.3, dF, crown + 0.62, crown + 2.68);
    B.use(trimD, slat, 0.6); front(-W + 0.3, spring + 1.6, W - 0.3, spring + 1.6, W - 0.3, top - 0.3, -W + 0.3, top - 0.3, dF - 0.03);
    for (const s of [-1, 1]) {
      B.use(concL, concrete); const x = s * (W - 0.35);
      F.box(x - 0.35, x + 0.35, dF - 0.45, dF, 0, top - 0.3, { bot: false });
    }
    rail(F.P(-4.3, dF + 0.2, top + 0.1), F.P(4.3, dF + 0.2, top + 0.1), 1.1);
    for (let k = -5; k <= 5; k++) { const p = F.P(k * 0.7, dF + 1.4 + rnd() * 2, top); seats.push({ x: p[0], y: p[1], z: top, yaw: normalAt(c) + Math.PI, sky: 1, section: 90 + ti, upper: false, row: 12 }); }
  });

  // ---- Where the upper decks run -------------------------------------------
  const NOTCH = (arc * 22) / 90;
  const halves = [[legStart(7) + NOTCH - PERIMETER, legStart(1) + arc - NOTCH], [legStart(3) + NOTCH, legStart(5) + arc - NOTCH]];
  const gaps = [[legStart(1) + arc - NOTCH, legStart(3) + NOTCH], [legStart(5) + arc - NOTCH, legStart(7) + NOTCH]];

  // ---- Club level ------------------------------------------------------------
  const cD = loD + 3.2; // glass line
  const FH = 4.3, cTop = loZ + 3 * FH;
  B.use(grey(0.28), floor); deck(0, PERIMETER, loD, cD, loZ);
  // Two floors all round and a third tucked under the upper decks.
  for (let f = 0; f < 3; f++) for (const [r0, r1] of f < 2 ? [[0, PERIMETER]] : halves) {
    const z0 = loZ + f * FH, gd = cD + Math.min(f, 1) * 1.2, lip = gd - (f === 2 ? 0.7 : 1.6);
    B.use(dark, plain); wall(r0, r1, gd + 0.3, z0 - 0.1, z0 + FH + 0.1);
    if (f === 2) B.use(trim, panel, 0.5); else B.use(concL, concrete);
    wall(r0, r1, lip, z0 + FH - 0.55, z0 + FH + (f === 1 ? 0.5 : 0.05));
    B.use(concD, concrete); under(r0, r1, lip, gd, z0 + FH - 0.55);
    B.use(conc, concrete); deck(r0, r1, lip, f === 2 ? cD + 2 : cD + 1.2, z0 + FH);
    if (f < 2) arcRail(r0, r1, f ? gd - 2.7 : cD - 2.6, z0, 1.1, 2);
    for (const L of pieces(r0, r1)) {
      const n = Math.max(1, Math.round((L.len * grow(L.a + 0.1, gd)) / 8.5)), w = L.len / n;
      for (let k = 0; k < n; k++) {
        const a = L.a + k * w, b = a + w, g2 = grow(a + 0.1, gd);
        glassCard(a, b, gd, z0, z0 + FH - 0.55, w * g2);
        const F = frameAt(a + 0.01, gd);
        B.use(steel, panel, 0.5); F.box(-0.25, 0.25, -0.5, 0.3, z0, z0 + FH - 0.55, { bot: false, top: false });
        B.use(alu, plain, 0.4); F.box(-0.05, 0.05, -0.08, 0, z0, z0 + FH - 0.55, { bot: false, top: false });
        for (const q of [1, 2, 3, 4]) { const t = a + (w * q) / 5; B.use(dark, plain, 0.5); sweep(t - 0.05 / g2, t + 0.05 / g2, gd - 0.06, z0, gd - 0.06, z0 + FH - 0.55, inward); }
        B.use(lamp, plain, 0.5, 0.5); sweep(a + w * 0.3, a + w * 0.7, gd - 0.55, z0 + FH - 0.57, gd - 0.4, z0 + FH - 0.57, DOWN, 0, 30);
      }
    }
    B.use(dark, plain, 0.5); wall(r0, r1, gd - 0.08, z0 + 2.8, z0 + 2.92);
  }
  function glassCard(a, b, d, z0, z1, w) { arcCard(glass, a, b, d, z0, z1, [0, 0, w, z1 - z0], [w, z1 - z0, rnd() * 100, 0]); }

  // ---- Upper decks -----------------------------------------------------------
  const uD = rowD(UPPER, UPPER.rows), uZ = rowZ(UPPER, UPPER.rows - 1);
  const fascia = UPPER.d0 - 0.5, soffit = (d) => UPPER.z0 - 2.6 + (d - UPPER.d0) * (UPPER.rise / UPPER.run);
  const ROOF_Z = uZ + 8;
  let ribbonI = 0, usi = 40;
  for (const [h0, h1] of halves) {
    // Split each half into bays of roughly equal width.
    const ts = [];
    for (const { a, b } of pieces(h0, h1)) {
      const n = Math.max(1, Math.round(((b - a) * grow((a + b) / 2, 40)) / 17));
      for (let k = 0; k < n; k++) ts.push({ i: usi++, leg: -1, k, n: 9, a: a + ((b - a) * k) / n, b: a + ((b - a) * (k + 1)) / n });
    }
    ts.forEach((s, i) => { if (i % 2 === 1 && i < ts.length - 1) vomitory(UPPER, 1, mid(s), 11); seating(UPPER, 1, s); });
    // Underside with raker beams, and the wall closing it off behind.
    B.use(concD, concrete); sweep(h0, h1, fascia, soffit(fascia), uD, soffit(uD), DOWN, 6);
    B.use(grey(0.1), slat); wall(h0, h1, cD + 2, cTop, soffit(cD + 2) + 0.3, 5);
    for (const s of ts) {
      const w = 0.5 / grow(s.a + 0.1, 30);
      B.use(conc, concrete);
      const q = (dd) => [[fascia + 0.5, soffit(fascia + 0.5) - dd], [cD + 2, soffit(cD + 2) - dd]];
      const [p, r] = q(1.1), [p2, r2] = q(0);
      side(s.a, -1, [p, r, r2, p2]); side(s.a + w, 1, [p, r, r2, p2]); sweep(s.a, s.a + w, p[0], p[1], r[0], r[1], DOWN);
    }
    // Front edge: dark frame around a ribbon board, with an accent below.
    B.use(dark, panel, 0.5); wall(h0, h1, fascia, soffit(fascia), UPPER.z0 + 0.3);
    B.use(trim, panel, 0.4); sweep(h0, h1, fascia + 0.8, soffit(fascia) - 0.7, fascia - 0.1, soffit(fascia) + 0.05, (t) => [...inward(t).slice(0, 2), -1]);
    B.use(steel, panel); deck(h0, h1, fascia - 0.15, UPPER.d0, UPPER.z0 + 0.3); wall(h0, h1, fascia - 0.15, UPPER.z0 + 0.15, UPPER.z0 + 0.3);
    arcRail(h0, h1, fascia + 0.1, UPPER.z0 + 0.3, 0.9, 2);
    for (const { a, b } of pieces(h0, h1)) {
      const n = Math.max(1, Math.round(((b - a) * grow((a + b) / 2, fascia)) / 32));
      for (let k = 0; k < n; k++) arcCard(lit, a + ((b - a) * k) / n, a + ((b - a) * (k + 1)) / n, fascia - 0.06, soffit(fascia) + 0.25, UPPER.z0 + 0.05, S.ribbon[ribbonI++ % 16]);
    }
    // Ends of the deck: a sloping concrete cheek with a clad flank.
    for (const [e, dir] of [[h0, -1], [h1, 1]]) {
      B.use(concL, concrete);
      side(e, dir, [[fascia, soffit(fascia)], [uD, soffit(uD)], [uD, uZ + 1.2], [fascia, UPPER.z0 + 1.0]], 4);
      const e2 = e - (dir * 0.5) / grow(e + 0.1, 40), [x, y] = dir < 0 ? [e, e2] : [e2, e];
      sweep(x, y, fascia, UPPER.z0 + 1.0, uD, uZ + 1.2, UP);
      B.use(trim, metal, 0.5);
      const o = e + dir * 0.04;
      side(o, dir, [[cD + 2.5, soffit(cD + 2.5) + 0.5], [uD - 1, soffit(uD - 1) + 0.5], [uD - 1, soffit(uD - 1) + 2.6], [cD + 2.5, soffit(cD + 2.5) + 2.6]]);
      // The building under the deck, seen from the plaza.
      B.use(grey(0.3), slat, 0.6); side(e + dir * 0.02, dir, [[cD - 0.4, cTop - FH], [uD, cTop - FH], [uD, soffit(uD)], [cD - 0.4, soffit(cD - 0.4)]], 6);
    }
    // Back wall with an open clerestory and trusses.
    B.use(concD, concrete); wall(h0, h1, uD, uZ, uZ + 3.5, 6);
    B.use(steel, metal, 0.6); wall(h0, h1, uD + 3, 0, uZ + 3.5);
    B.use(steel, metal); sweep(h0, h1, uD + 3, 0, uD + 3, ROOF_Z, outward); under(h0, h1, uD, uD + 3, uZ + 3.5);
    B.use(grey(0.12), metal, 0.6); wall(h0, h1, uD + 2.9, uZ + 3.5, ROOF_Z - 1.5);
    canopy(h0, h1, ts);
  }

  function canopy(h0, h1, bays) {
    const hm = (h0 + h1) / 2, hl = (h1 - h0) / 2;
    // How far in the edge reaches: deepest at midfield, swept back at the ends.
    const shape = (t) => { const q = Math.abs((t - hm) / hl); return Math.max(0, 1 - q * q * q); };
    const backD = uD + 5;
    const edgeD = (t) => uD - 5 - 25 * Math.sqrt(shape(t));
    const edgeZ = (t) => ROOF_Z + 4.5 * shape(t);
    const P = (t, u, dz = 0) => { const d = backD + (edgeD(t) - backD) * u; return at(t, d, ROOF_Z + (edgeZ(t) - ROOF_Z + 1.5) * u + 2.2 * Math.sin(u * Math.PI) + dz); };
    const thick = (u) => 0.5 + 1.6 * Math.sin(Math.min(1, u * 0.9 + 0.2) * Math.PI) * (1 - u * 0.6);
    const K = 8;
    bays.forEach((s, bi) => {
      const sub3 = 3;
      for (let j = 0; j < sub3; j++) {
        const a = s.a + ((s.b - s.a) * j) / sub3, b = s.a + ((s.b - s.a) * (j + 1)) / sub3;
        for (let k = 0; k < K; k++) {
          const u0 = k / K, u1 = (k + 1) / K;
          // Each bay's membrane bellies between its trusses.
          const belly = (q, u) => P(a + (s.b - s.a) * ((q - j) / sub3), u, Math.sin((q / sub3) * Math.PI) * Math.sin(u * Math.PI) * 1.6);
          const clear = k === K - 1;
          if (k < 2) B.use([0.2, 0.21, 0.23], metal, 0.6);
          else B.use(clear ? [0.7, 0.78, 0.86] : [0.58, 0.57, 0.55], fabric, 0.7, clear ? 0.14 : k % 2 ? 0.03 : 0.05);
          B.face(belly(j, u0), belly(j + 1, u0), belly(j + 1, u1), belly(j, u1), DOWN);
          B.use(white, fabric, 0.7); B.face(belly(j, u0).map(lift), belly(j + 1, u0).map(lift), belly(j + 1, u1).map(lift), belly(j, u1).map(lift), UP);
          B.use([0.3, 0.31, 0.33], panel, 0.45);
          if (k && k % 2 === 0) B.bar(P(a, u0, -0.25), P(b, u0, -0.25), 0.18, 4);
          if (j === 0 && bi % 2 === 0) B.bar(P(s.a, u0, -0.5), P(s.b, u1, -0.5), 0.06, 3);
        }
        // Rounded leading edge.
        B.use(white, panel, 0.4);
        const lip = (t, o, dz) => at(t, edgeD(t) + o, edgeZ(t) + 1.5 + dz);
        B.face(lip(a, 0, -0.7), lip(b, 0, -0.7), lip(b, 0, 0.45), lip(a, 0, 0.45), inward(a));
        B.use(trim, panel, 0.4); B.face(lip(a, -0.05, -0.7), lip(b, -0.05, -0.7), lip(b, -0.05, -0.35), lip(a, -0.05, -0.35), inward(a));
        B.use(steel, panel); B.face(lip(a, 2.5, -1.0), lip(b, 2.5, -1.0), lip(b, 0, -0.7), lip(a, 0, -0.7), DOWN);
        // Catwalk lights.
        if (shape(a) > 0.6) for (let q = 0; q < 4; q++) { B.use(lamp, plain, 0.5, 1.4); const m1 = a + ((b - a) * (q + 0.3)) / 4, m2 = a + ((b - a) * (q + 0.7)) / 4; B.face(lip(m1, 1.9, -1.0), lip(m2, 1.9, -1.0), lip(m2, 1.0, -0.89), lip(m1, 1.0, -0.89), DOWN); }
        B.use(white, panel); B.face(P(a, 0, -0.5), P(b, 0, -0.5), P(b, 0, 0.35), P(a, 0, 0.35), outward(a));
      }
      // Main truss on each bay line.
      const truss = (t) => {
        B.use([0.4, 0.41, 0.43], panel, 0.45);
        const lo = (u) => P(t, u, -thick(u) * (1 + 1.3 * shape(t)) - 0.3);
        for (let k = 0; k < K; k++) {
          const u0 = k / K, u1 = (k + 1) / K;
          B.bar(P(t, u0, -0.4), P(t, u1, -0.4), 0.4, 5); B.bar(lo(u0), lo(u1), 0.4, 5);
          B.bar(k % 2 ? lo(u0) : P(t, u0, -0.4), k % 2 ? P(t, u1, -0.4) : lo(u1), 0.18, 4);
        }
        const foot = at(t, uD + 0.8, uZ + 3.5), head = lo(0.15);
        B.bar(foot, head, 0.55, 6, 0.45);
        B.bar(at(t, uD + 0.8, uZ + 4), lo(0.4), 0.25, 5);
      };
      truss(s.a + 0.001);
      if (bi === bays.length - 1) truss(s.b - 0.001);
      // Hanging banners and speaker clusters.
      const m = mid(s);
      if (shape(m) > 0.75) {
        const F = frame(P(m, 0.55), normalAt(m)), z = P(m, 0.55)[2] - 4;
        B.use(steel, plain); B.bar(F.P(-0.9, 0, z), F.P(-0.9, 0, z + 4), 0.04, 3); B.bar(F.P(0.9, 0, z), F.P(0.9, 0, z + 4), 0.04, 3);
        if (bi % 2) { F.box(-1.6, 1.6, -0.05, 0.05, z - 0.1, z + 0.05); F.card(matte, -1.5, 1.5, 0, z - 7.6, z - 0.1, S.banner[(bi >> 1) % 4]); }
        else { B.use(dark, plain, 0.6); for (let k = 0; k < 5; k++) F.box(-0.8, 0.8, -0.6 + k * 0.08, 0.6, z - 0.5 * k, z - 0.5 * k + 0.45); }
      }
    });
    for (const [e, dir] of [[h0, -1], [h1, 1]]) for (let k = 0; k < K; k++) { B.use(white, panel); const u0 = k / K, u1 = (k + 1) / K; B.face(P(e, u0, -0.3), P(e, u1, -0.3), P(e, u1, 0.35), P(e, u0, 0.35), dir > 0 ? along(e) : back(e)); }
  }

  // ---- Scoreboard plazas -----------------------------------------------------
  gaps.forEach(([g0, g1], gi) => {
    const end = gi === 0 ? 1 : -1;
    const pz = cTop - FH + 0.5;
    B.use(conc, floor); sweep(g0, g1, cD - 0.4, pz, uD + 30, pz, UP, 8);
    B.use(grey(0.2), slat, 0.7); wall(g0, g1, uD + 8, pz, pz + 14, 8);
    // Towers of glass and flags closing the plaza's flanks.
    for (const t of [g0 + 4.5, g1 - 4.5]) {
      const G = frameAt(t, uD - 6), top = pz + 16;
      B.use(steel, metal, 0.6); G.box(-7, 7, 0.3, 12, pz, top, { bot: false, cell: 6 });
      for (let k = 0; k < 3; k++) { G.card(glass, -6.2, 6.2, 0.2, pz + 2 + k * 4.5, pz + 5.6 + k * 4.5, [0, 0, 12.4, 3.6], [12.4, 3.6, t + k, 0]); B.use(white, panel, 0.4); G.box(-7.3, 7.3, -0.6, 0.4, pz + 5.6 + k * 4.5, pz + 6.5 + k * 4.5); }
      for (let k = -2; k <= 2; k++) {
        B.use(alu, plain, 0.4); B.bar(G.P(k * 3, 2, top), G.P(k * 3, 2, top + 7), 0.1, 5);
        B.use(k % 2 ? gold : trim, fabric, 0.7, 0.05); B.face(G.P(k * 3, 2, top + 5.2), G.P(k * 3 + 2.4, 2.3, top + 5), G.P(k * 3 + 2.4, 2.3, top + 6.7), G.P(k * 3, 2, top + 6.9), G.H(0, -1));
      }
    }
    arcRail(g0 + 0.2, g1 - 0.2, cD - 0.2, pz, 1.1, 0);
    const F = frame([CENTER_X, MID_Y + end * (BOWL.hl + cD + 3)], end > 0 ? Math.PI / 2 : -Math.PI / 2);
    const z0 = pz + 7.5, W = 19, H = 19, z1 = z0 + H;
    // Plinth building.
    B.use(concD, concrete); F.box(-30, 30, 0.5, 16, pz - 0.2, z0 - 1.5, { bot: false, cell: 5 });
    B.use([0.32, 0.2, 0.11], slat, 0.6); F.box(-29, 29, 0.3, 0.5, pz, z0 - 2.3, { bot: false, cell: 5 });
    B.use(concL, concrete); F.box(-31, 31, -0.6, 16, z0 - 2.3, z0 - 1.4, { cell: 6 });
    for (let k = -4; k <= 4; k++) { B.use(steel, panel, 0.5); F.box(k * 7 - 0.35, k * 7 + 0.35, -0.3, 0.6, pz, z0 - 2.3, { bot: false }); }
    F.card(glass, -27.5, -14.5, 0.25, pz, pz + 3.6, [0, 0, 13, 3.6], [13, 3.6, 7.3 + gi, 0]);
    F.card(glass, 14.5, 27.5, 0.25, pz, pz + 3.6, [0, 0, 13, 3.6], [13, 3.6, 3.1 + gi, 0]);
    F.card(lit, -13.5, 13.5, 0.2, pz + 1.4, pz + 4.9, S.low[gi]);
    B.use(dark, plain); F.box(-13.8, 13.8, 0.24, 0.4, pz + 1.1, pz + 5.2);
    // Housing of the main screen.
    B.use(steel, metal, 0.6); F.box(-W - 1.4, W + 1.4, 2.2, 8, z0 - 1.5, z1 + 1.2, { cell: 6, rear: true });
    B.use(dark, plain, 0.5);
    F.box(-W - 1.0, W + 1.0, 1.4, 2.2, z1, z1 + 1.0); F.box(-W - 1.0, W + 1.0, 1.4, 2.2, z0 - 1.2, z0);
    F.box(-W - 1.0, -W, 1.4, 2.2, z0, z1); F.box(W, W + 1.0, 1.4, 2.2, z0, z1);
    F.card(lit, -W, W, 2.15, z0, z1, S.screen[gi], [1, 0, 0, 0]);
    B.use(gold, panel, 0.35); F.box(-W - 1.05, W + 1.05, 1.34, 1.6, z1 + 0.75, z1 + 1.0); F.box(-W - 1.05, W + 1.05, 1.34, 1.6, z0 - 1.2, z0 - 0.95);
    // Angled wings with tapered crowns.
    for (const s of [-1, 1]) {
      const piv = F.P(s * (W + 1.6), 3, 0);
      const yaw = (end > 0 ? Math.PI / 2 : -Math.PI / 2) - s * 0.38;
      const G = frame(piv, yaw);
      const X = (x) => (s > 0 ? x : -x), span = (a, b) => (s > 0 ? [a, b] : [-b, -a]);
      const wz0 = z0 + 1.5, wz1 = z1 - 1.5, ww = (wz1 - wz0) / 2;
      B.use(trim, metal, 0.5); G.box(...span(0, ww + 1.4), 0.4, 5, z0 - 1.5, z1 - 0.2, { cell: 6, rear: true });
      B.use(dark, plain); G.box(...span(0.4, ww + 1.0), 0.3, 0.5, wz0 - 0.3, wz1 + 0.3);
      const [l, r] = span(0.7, ww + 0.7);
      G.card(lit, l, r, 0.28, wz0, wz1, S.wing[s > 0 ? 1 : 0], [1, 0, 0, 0]);
      // Speaker tower.
      const sp = span(ww + 1.4, ww + 5.4);
      B.use(white, panel, 0.45); G.box(...sp, 0.8, 5, z0 - 1.5, z1 - 3, { cell: 5, rear: true });
      for (let k = 0; k < 6; k++) { B.use([0.04, 0.04, 0.045], slat, 0.8); const [a, b] = span(ww + 1.9, ww + 4.9); G.box(a, b, 0.6, 0.9, z0 + 0.5 + k * 2.7, z0 + 2.9 + k * 2.7); }
      // Raking blade above the wing.
      B.use(white, panel, 0.4);
      const bl = (y) => [G.P(0, y, z1 + 2.6), G.P(X(ww + 5.8), y, z1 - 1.6)];
      const [a0, b0] = bl(0.2), [a1, b1] = bl(5);
      const bladeZ = (x) => { const u = x / (ww + 5.8); return z1 + 2.6 - 4.2 * u - (1.3 - 0.8 * u) + 0.1; };
      const lo = (p, dz = 1.3) => [p[0], p[1], p[2] - dz];
      B.face(lo(a0), lo(b0, 0.5), b0, a0, G.H(0, -1)); B.face(lo(a0), lo(b0, 0.5), lo(b1, 0.5), lo(a1), DOWN); B.face(a0, b0, b1, a1, UP);
      B.use(trimD, metal); B.face(G.P(0, 0.5, z1 - 0.3), G.P(X(ww + 1.4), 0.5, z1 - 0.3), G.P(X(ww + 1.4), 0.5, bladeZ(ww + 1.4)), G.P(0, 0.5, z1 + 1.4), G.H(0, -1));
      B.use(trimD, metal); B.face(G.P(X(ww + 1.4), 0.9, z1 - 3.1), G.P(X(ww + 5.4), 0.9, z1 - 3.1), G.P(X(ww + 5.4), 0.9, z1 - 1.8), G.P(X(ww + 1.4), 0.9, bladeZ(ww + 1.4)), G.H(0, -1));
      // Mast and stays.
      B.use(white, panel, 0.4);
      const base = F.P(s * 24, 10, pz), tipM = F.P(s * 22, 10, z1 + 11);
      B.bar(base, tipM, 1.0, 10, 0.35);
      for (const x of [4, 11, 17]) { B.use(alu, plain, 0.4); B.bar(F.P(s * 22.2, 10, z1 + 9), F.P(s * x, 5, z1 + 1.2), 0.09, 4); }
    }
    // Crown truss carrying floodlights.
    B.use(white, panel, 0.45);
    const cz = z1 + 1.2;
    for (const y of [2.6, 7]) {
      B.bar(F.P(-W, y, cz + 3.2), F.P(W, y, cz + 3.2), 0.25, 6); B.bar(F.P(-W, y, cz + 0.4), F.P(W, y, cz + 0.4), 0.2, 6);
      for (let k = 0; k < 12; k++) { const x = -W + (k * 2 * W) / 12, x2 = x + (2 * W) / 12; B.bar(F.P(x, y, cz + (k % 2 ? 3.2 : 0.4)), F.P(x2, y, cz + (k % 2 ? 0.4 : 3.2)), 0.12, 4); }
    }
    B.use(trim, panel, 0.4); F.box(-W - 3, W + 3, 1.0, 8, cz + 3.2, cz + 4.0, { rear: true });
    for (let k = 0; k < 4; k++) {
      const x = -15 + k * 10;
      B.use(dark, plain); F.box(x - 3.8, x + 3.8, 4, 4.8, cz + 4.6, cz + 7.4, { rear: true });
      F.box(x - 0.2, x + 0.2, 4.2, 4.6, cz + 4, cz + 4.7);
      B.use(lamp, plain, 0.5, 1.6);
      for (let i = 0; i < 6; i++) for (let j = 0; j < 2; j++) { const a = x - 3.6 + i * 1.22, z = cz + 4.85 + j * 1.25; B.face(F.P(a, 3.95, z), F.P(a + 1, 3.95, z), F.P(a + 1, 3.95, z + 1.05), F.P(a, 3.95, z + 1.05), F.H(0, -1)); }
    }
    // Terrace crowd and banners on the flanks of the plaza.
    for (let k = 0; k < 70; k++) {
      const x = (rnd() - 0.5) * 58, p = F.P(x, -1.3 - rnd() * 0.8, pz);
      seats.push({ x: p[0], y: p[1], z: pz, yaw: end > 0 ? -Math.PI / 2 : Math.PI / 2, sky: 1, section: 95 + gi, upper: false, row: 0 });
    }
  });
  return { B, lit, matte, rails, glass, seats };
}
