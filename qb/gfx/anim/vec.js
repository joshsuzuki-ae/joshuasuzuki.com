// Small vector and quaternion helpers on plain arrays.
import { frameTo, betweenTo, withinTo } from "./scratch.js";

export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
export const mad = (a, b, k) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
export const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a) => Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]);
export const dist = (a, b) => Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2);
export function norm(a, or = UP) {
  const l = len(a);
  return l > 1e-9 ? [a[0] / l, a[1] / l, a[2] / l] : or.slice();
}
// `v` with its part along the unit vector `n` taken out.
export const perp = (v, n) => mad(v, n, -dot(v, n));
export const get3 = (A, o) => [A[o], A[o + 1], A[o + 2]];
export const get4 = (A, o) => [A[o], A[o + 1], A[o + 2], A[o + 3]];
export function put3(A, o, v) { A[o] = v[0]; A[o + 1] = v[1]; A[o + 2] = v[2]; }
export function put4(A, o, q) { A[o] = q[0]; A[o + 1] = q[1]; A[o + 2] = q[2]; A[o + 3] = q[3]; }

export const ID = [0, 0, 0, 1];
export const qi = (q) => [-q[0], -q[1], -q[2], q[3]];
export const qm = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] + a[1] * b[3] + a[2] * b[0] - a[0] * b[2],
  a[3] * b[2] + a[2] * b[3] + a[0] * b[1] - a[1] * b[0],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
export function qv(q, v) {
  const x = q[0], y = q[1], z = q[2], w = q[3];
  const tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + y * tz - z * ty, v[1] + w * ty + z * tx - x * tz, v[2] + w * tz + x * ty - y * tx];
}
export const qa = (ax, ang) => { const s = Math.sin(ang / 2); return [ax[0] * s, ax[1] * s, ax[2] * s, Math.cos(ang / 2)]; };
export function qs(a, b, t) {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const s = d < 0 ? -1 : 1;
  d *= s;
  let ka = 1 - t, kb = t;
  if (d < 0.995) { const th = Math.acos(d), sn = 1 / Math.sin(th); ka = Math.sin(ka * th) * sn; kb = Math.sin(t * th) * sn; }
  kb *= s;
  const x = a[0] * ka + b[0] * kb, y = a[1] * ka + b[1] * kb, z = a[2] * ka + b[2] * kb, w = a[3] * ka + b[3] * kb, l = 1 / Math.sqrt(x * x + y * y + z * z + w * w);
  return [x * l, y * l, z * l, w * l];
}
export const between = (a, b) => {
  const d = dot(a, b);
  if (d > 0.999999) return ID;
  if (d < -0.99999) return betweenTo([0, 0, 0, 1], a, b);
  const x = a[1] * b[2] - a[2] * b[1], y = a[2] * b[0] - a[0] * b[2], z = a[0] * b[1] - a[1] * b[0];
  const w = 1 + d, l = 1 / Math.sqrt(x * x + y * y + z * z + w * w);
  return [x * l, y * l, z * l, w * l];
};
export const UP = [0, 1, 0], LEFT = [1, 0, 0], FWD = [0, 0, 1];
// Frame with +Y along `y` and +X near `x`.
export function frame(y, x) { return frameTo([0, 0, 0, 1], y, x); }
// Signed angle from a to b about unit axis n.
export { angleAbout } from "./scratch.js";
// Turns unit vector `v` toward unit vector `to`, by at most `max` radians.
export function within(from, to, max) {
  const ang = Math.acos(Math.max(-1, Math.min(1, dot(from, to))));
  if (ang <= max) return to;
  return withinTo([0, 0, 0], from, to, max);
}
