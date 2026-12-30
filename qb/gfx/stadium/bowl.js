// The bowl's outline. `t` is yards along the inner wall, counter-clockwise
// from the south end of the east side; `d` is yards outside the wall.
import { CENTER_X, MID_Y } from "../render/shared.js";

export const BOWL = { hw: CENTER_X + 13, hl: 74, r: 24 };
export const SX = 2 * (BOWL.hw - BOWL.r), SY = 2 * (BOWL.hl - BOWL.r), ARC = (BOWL.r * Math.PI) / 2;
const cx0 = BOWL.hw - BOWL.r, cy0 = BOWL.hl - BOWL.r;
export const LEGS = [
  { len: SY, p: [BOWL.hw, -cy0, 0, 1, 0] },
  { len: ARC, c: [cx0, cy0], a: 0 },
  { len: SX, p: [cx0, BOWL.hl, -1, 0, Math.PI / 2] },
  { len: ARC, c: [-cx0, cy0], a: Math.PI / 2 },
  { len: SY, p: [-BOWL.hw, cy0, 0, -1, Math.PI] },
  { len: ARC, c: [-cx0, -cy0], a: Math.PI },
  { len: SX, p: [-cx0, -BOWL.hl, 1, 0, Math.PI * 1.5] },
  { len: ARC, c: [cx0, -cy0], a: Math.PI * 1.5 },
];
let acc = 0;
LEGS.forEach((L, i) => {
  L.t = acc; L.i = i; acc += L.len;
  if (L.p) { L.nx = Math.round(Math.cos(L.p[4])); L.ny = Math.round(Math.sin(L.p[4])); }
});
const T1 = LEGS[1].t, T2 = LEGS[2].t, T3 = LEGS[3].t, T4 = LEGS[4].t, T5 = LEGS[5].t, T6 = LEGS[6].t, T7 = LEGS[7].t;
const legAt = (w) => LEGS[w < T4 ? (w < T2 ? (w < T1 ? 0 : 1) : w < T3 ? 2 : 3) : w < T6 ? (w < T5 ? 4 : 5) : w < T7 ? 6 : 7];
export const PERIMETER = acc;
export const legStart = (i) => LEGS[i].t;
export const wrapT = (t) => ((t % PERIMETER) + PERIMETER) % PERIMETER;

export function legOf(t) {
  const w = wrapT(t);
  for (let i = 7; i >= 0; i--) if (w >= LEGS[i].t) return [LEGS[i], w - LEGS[i].t];
  return [LEGS[0], 0];
}
export function at(t, d, z = 0) {
  const w = t >= 0 && t < PERIMETER ? t : wrapT(t), L = legAt(w), s = w - L.t;
  if (L.p) { const p = L.p; return [CENTER_X + p[0] + p[2] * s + L.nx * d, MID_Y + p[1] + p[3] * s + L.ny * d, z]; }
  const a = L.a + s / BOWL.r, r = BOWL.r + d;
  return [CENTER_X + L.c[0] + Math.cos(a) * r, MID_Y + L.c[1] + Math.sin(a) * r, z];
}
export const normalAt = (t) => { const w = t >= 0 && t < PERIMETER ? t : wrapT(t), L = legAt(w); return L.p ? L.p[4] : L.a + (w - L.t) / BOWL.r; };
export const grow = (t, d) => (legAt(wrapT(t)).c ? 1 + d / BOWL.r : 1);

// Middles of the four sides, in t.
export const EAST = SY / 2, NORTH = LEGS[2].t + SX / 2, WEST = LEGS[4].t + SY / 2, SOUTH = LEGS[6].t + SX / 2;
// t of a point `deg` degrees round a corner from the long side toward the end.
export const corner = (leg, deg) => LEGS[leg].t + (ARC * (leg % 4 === 1 ? deg : 90 - deg)) / 90;
// Signed yards along the wall from `c` to `t`.
export const from = (t, c) => { const w = wrapT(t - c); return w > PERIMETER / 2 ? w - PERIMETER : w; };

// Yards outside the wall, and the t nearest a point.
export function outside(x, y) {
  const qx = Math.abs(x - CENTER_X) - cx0, qy = Math.abs(y - MID_Y) - cy0;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - BOWL.r;
}
export function tOf(x, y) {
  const px = x - CENTER_X, py = y - MID_Y, qx = Math.abs(px) - cx0, qy = Math.abs(py) - cy0;
  if (qx > 0 && qy > 0) {
    const a = Math.atan2(qy, qx) * BOWL.r;
    if (px > 0) return py > 0 ? LEGS[1].t + a : LEGS[7].t + ARC - a;
    return py > 0 ? LEGS[3].t + ARC - a : LEGS[5].t + a;
  }
  if (qx > qy) return px > 0 ? py + cy0 : LEGS[4].t + cy0 - py;
  return py > 0 ? LEGS[2].t + cx0 - px : LEGS[6].t + cx0 + px;
}

export function samples(t0, t1, d, step = 8, arcStep = 2.4) {
  const out = [t0];
  let t = t0;
  while (t < t1 - 1e-6) {
    const [L, s] = legOf(t + 1e-7);
    const end = Math.min(t1, t + (L.len - s + 1e-7));
    const n = Math.max(1, Math.ceil((end - t) / (L.c ? (arcStep * 40) / (24 + Math.max(0, d)) : step) - 1e-6));
    for (let k = 1; k <= n; k++) out.push(k === n ? end : t + ((end - t) * k) / n);
    t = end;
  }
  return out;
}
export function pieces(t0, t1) {
  const out = [];
  for (let t = t0; t < t1 - 1e-4; ) {
    const [L, s] = legOf(t + 1e-5);
    let e = Math.min(t1, t + 1e-5 + L.len - s);
    if (t1 - e < 1e-4) e = t1;
    out.push({ a: t, b: e, curved: !!L.c, len: e - t, leg: L.i, whole: e - t > L.len - 0.01 });
    t = e;
  }
  return out;
}
// Yards along the bowl at depth d between t0 and t1.
export const runAt = (t0, t1, d) => pieces(t0, t1).reduce((s, p) => s + p.len * (p.curved ? 1 + d / BOWL.r : 1), 0);
// Splits a stretch into about `w` yards each at depth d, never across a joint.
export function bays(t0, t1, d, w) {
  const out = [];
  for (const p of pieces(t0, t1)) {
    const g = p.curved ? 1 + d / BOWL.r : 1, n = Math.max(1, Math.round((p.len * g) / w));
    for (let k = 0; k < n; k++) out.push({ a: p.a + (p.len * k) / n, b: p.a + (p.len * (k + 1)) / n, k, n, leg: p.leg, curved: p.curved, w: (p.len * g) / n });
  }
  return out;
}
