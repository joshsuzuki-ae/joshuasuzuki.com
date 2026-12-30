// vec.js's helpers, sum for sum, writing each result into an array lent
// for the length of one call. A function takes `mark()` on entry and hands
// it to `release()` before it returns; nothing it was lent may outlive it.
import { qbasisV } from "../locomotion/math.js";
import { dot, len, dist, put3, put4, ID, UP, LEFT, FWD } from "../vec.js";

export { dot, len, dist, put3, put4, ID, UP, LEFT, FWD };

const N3 = 1024, N4 = 256;
const R3 = Array.from({ length: N3 }, () => [0.5, 0.5, 0.5]), R4 = Array.from({ length: N4 }, () => [0.5, 0.5, 0.5, 0.5]);
let i3 = 0, i4 = 0;
export const mark = () => i3 * 4096 + i4;
export function release(m) { i3 = Math.floor(m / 4096); i4 = m % 4096; }
const n3 = () => (i3 < N3 ? R3[i3++] : [0, 0, 0]);
const n4 = () => (i4 < N4 ? R4[i4++] : [0, 0, 0, 1]);

export function vec(x, y, z) { const o = n3(); o[0] = x; o[1] = y; o[2] = z; return o; }
function quat(x, y, z, w) { const o = n4(); o[0] = x; o[1] = y; o[2] = z; o[3] = w; return o; }
export const add = (a, b) => vec(a[0] + b[0], a[1] + b[1], a[2] + b[2]);
export const sub = (a, b) => vec(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
export const mul = (a, k) => vec(a[0] * k, a[1] * k, a[2] * k);
export const mad = (a, b, k) => vec(a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k);
export const mix = (a, b, t) => vec(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t);
export const cross = (a, b) => vec(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]);
export function norm(a, or = UP) {
  const l = len(a);
  return l > 1e-9 ? vec(a[0] / l, a[1] / l, a[2] / l) : vec(or[0], or[1], or[2]);
}
export const perp = (v, n) => mad(v, n, -dot(v, n));
export const get3 = (A, o) => vec(A[o], A[o + 1], A[o + 2]);
export const get4 = (A, o) => quat(A[o], A[o + 1], A[o + 2], A[o + 3]);
export const P = (fk, i) => get3(fk.gp, i * 3);
export const Q = (fk, i) => get4(fk.gq, i * 4);
export const at = (fk, i, off) => add(P(fk, i), qv(Q(fk, i), off));

export const qi = (q) => quat(-q[0], -q[1], -q[2], q[3]);
export const qm = (a, b) => quat(
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] + a[1] * b[3] + a[2] * b[0] - a[0] * b[2],
  a[3] * b[2] + a[2] * b[3] + a[0] * b[1] - a[1] * b[0],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
);
export function qv(q, v) {
  const x = q[0], y = q[1], z = q[2], w = q[3];
  const tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
  return vec(v[0] + w * tx + y * tz - z * ty, v[1] + w * ty + z * tx - x * tz, v[2] + w * tz + x * ty - y * tx);
}
export const qa = (ax, ang) => { const s = Math.sin(ang / 2); return quat(ax[0] * s, ax[1] * s, ax[2] * s, Math.cos(ang / 2)); };
export function qs(a, b, t) {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const s = d < 0 ? -1 : 1;
  d *= s;
  let ka = 1 - t, kb = t;
  if (d < 0.995) { const th = Math.acos(d), sn = 1 / Math.sin(th); ka = Math.sin(ka * th) * sn; kb = Math.sin(t * th) * sn; }
  kb *= s;
  const x = a[0] * ka + b[0] * kb, y = a[1] * ka + b[1] * kb, z = a[2] * ka + b[2] * kb, w = a[3] * ka + b[3] * kb, l = 1 / Math.sqrt(x * x + y * y + z * z + w * w);
  return quat(x * l, y * l, z * l, w * l);
}
export function between(a, b) {
  const d = dot(a, b);
  if (d > 0.999999) return ID;
  if (d < -0.99999) return qa(norm(cross(a, Math.abs(a[0]) < 0.8 ? LEFT : UP)), Math.PI);
  const c = cross(a, b), w = 1 + d, l = 1 / Math.sqrt(dot(c, c) + w * w);
  return quat(c[0] * l, c[1] * l, c[2] * l, w * l);
}
export function frame(y, x) {
  let X = perp(x, y);
  if (dot(X, X) < 1e-10) X = cross(y, Math.abs(y[2]) < 0.9 ? FWD : LEFT);
  X = norm(X);
  BX[0] = X[0]; BX[1] = X[1]; BX[2] = X[2]; BY[0] = y[0]; BY[1] = y[1]; BY[2] = y[2];
  qbasisV(BO, 0, BX, BY);
  return quat(BO[0], BO[1], BO[2], BO[3]);
}
const BX = new Float64Array(3), BY = new Float64Array(3), BO = new Float64Array(4);
export function angleAbout(a, b, n) {
  const x = a[1] * b[2] - a[2] * b[1], y = a[2] * b[0] - a[0] * b[2], z = a[0] * b[1] - a[1] * b[0];
  return Math.atan2(x * n[0] + y * n[1] + z * n[2], dot(a, b));
}
export function within(from, to, max) {
  const ang = Math.acos(Math.max(-1, Math.min(1, dot(from, to))));
  if (ang <= max) return to;
  return qv(qs(ID, between(from, to), max / ang), from);
}
// skeleton.js's handQ() and socketQ().
export const handQ = (s, fwd, palm) => qm(frame(norm(fwd), palm), s.invHand);
export function socketQ(nose, y) {
  const Z = norm(nose); let Y = perp(y, Z);
  Y = norm(Y, norm(perp(UP, Z), FWD));
  return frame(Y, cross(Y, Z));
}
// A copy that outlives release().
export const own3 = (a) => [a[0], a[1], a[2]];
export const own4 = (q) => [q[0], q[1], q[2], q[3]];
