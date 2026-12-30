// The helpers of math.js writing into an array given first. What is kept
// on a pose is still made fresh; these are for the steps in between.
// Results are the same to the last bit. The output may be an input.
import { hypot3, hypot4 } from "../../../js/gameday/hypot.js";
import { dot, len, sat } from "./math.js";

export const v3 = () => [0.5, 0.5, 0.5];
export const v4 = () => [0.5, 0.5, 0.5, 0.5];
export const X1 = [1, 0, 0], Y1 = [0, 1, 0], Z1 = [0, 0, 1], QI = [0, 0, 0, 1];
export const own3 = (a) => [a[0], a[1], a[2]];
export const own4 = (a) => [a[0], a[1], a[2], a[3]];

export function set3(o, x, y, z) { o[0] = x; o[1] = y; o[2] = z; return o; }
export function set4(o, x, y, z, w) { o[0] = x; o[1] = y; o[2] = z; o[3] = w; return o; }
export function addTo(o, a, b) { o[0] = a[0] + b[0]; o[1] = a[1] + b[1]; o[2] = a[2] + b[2]; return o; }
export function subTo(o, a, b) { o[0] = a[0] - b[0]; o[1] = a[1] - b[1]; o[2] = a[2] - b[2]; return o; }
export function mulTo(o, a, s) { o[0] = a[0] * s; o[1] = a[1] * s; o[2] = a[2] * s; return o; }
export function maddTo(o, a, b, s) { o[0] = a[0] + b[0] * s; o[1] = a[1] + b[1] * s; o[2] = a[2] + b[2] * s; return o; }
export function mixTo(o, a, b, t) { o[0] = a[0] + (b[0] - a[0]) * t; o[1] = a[1] + (b[1] - a[1]) * t; o[2] = a[2] + (b[2] - a[2]) * t; return o; }
export function crossTo(o, a, b) {
  const x = a[1] * b[2] - a[2] * b[1], y = a[2] * b[0] - a[0] * b[2], z = a[0] * b[1] - a[1] * b[0];
  o[0] = x; o[1] = y; o[2] = z; return o;
}
export function normTo(o, a, fb = Z1) {
  const l = len(a);
  if (l > 1e-9) { o[0] = a[0] / l; o[1] = a[1] / l; o[2] = a[2] / l; } else { o[0] = fb[0]; o[1] = fb[1]; o[2] = fb[2]; }
  return o;
}
export const rejectTo = (o, a, n) => maddTo(o, a, n, -dot(a, n));
// sub(a, mul(n, dot(a, n)))
export function offTo(o, a, n) { const k = dot(a, n); o[0] = a[0] - n[0] * k; o[1] = a[1] - n[1] * k; o[2] = a[2] - n[2] * k; return o; }
export const clampLenTo = (o, a, m) => { const l = len(a); return l > m ? mulTo(o, a, m / l) : set3(o, a[0], a[1], a[2]); };

export function qiTo(o, q) { o[0] = -q[0]; o[1] = -q[1]; o[2] = -q[2]; o[3] = q[3]; return o; }
export function qmTo(o, a, b) {
  const ax = a[0], ay = a[1], az = a[2], aw = a[3], bx = b[0], by = b[1], bz = b[2], bw = b[3];
  o[0] = aw * bx + ax * bw + ay * bz - az * by; o[1] = aw * by + ay * bw + az * bx - ax * bz;
  o[2] = aw * bz + az * bw + ax * by - ay * bx; o[3] = aw * bw - ax * bx - ay * by - az * bz;
  return o;
}
// qm(qi(a), b)
export function qrelTo(o, a, b) {
  const ax = -a[0], ay = -a[1], az = -a[2], aw = a[3], bx = b[0], by = b[1], bz = b[2], bw = b[3];
  o[0] = aw * bx + ax * bw + ay * bz - az * by; o[1] = aw * by + ay * bw + az * bx - ax * bz;
  o[2] = aw * bz + az * bw + ax * by - ay * bx; o[3] = aw * bw - ax * bx - ay * by - az * bz;
  return o;
}
export const qrel = (a, b) => qrelTo([0, 0, 0, 1], a, b);
export function qnOf(o, x, y, z, w) { const l = hypot4(x, y, z, w) || 1; o[0] = x / l; o[1] = y / l; o[2] = z / l; o[3] = w / l; return o; }
export function qaTo(o, axis, ang) { const s = Math.sin(ang / 2); o[0] = axis[0] * s; o[1] = axis[1] * s; o[2] = axis[2] * s; o[3] = Math.cos(ang / 2); return o; }
export function qrotTo(o, q, v) {
  const x = q[0], y = q[1], z = q[2], w = q[3], vx = v[0], vy = v[1], vz = v[2];
  const tx = 2 * (y * vz - z * vy), ty = 2 * (z * vx - x * vz), tz = 2 * (x * vy - y * vx);
  o[0] = vx + w * tx + (y * tz - z * ty); o[1] = vy + w * ty + (z * tx - x * tz); o[2] = vz + w * tz + (x * ty - y * tx);
  return o;
}
// add(p, qrot(q, mul(v, k)))
export function atTo(o, p, q, v, k) {
  const x = q[0], y = q[1], z = q[2], w = q[3], vx = v[0] * k, vy = v[1] * k, vz = v[2] * k;
  const tx = 2 * (y * vz - z * vy), ty = 2 * (z * vx - x * vz), tz = 2 * (x * vy - y * vx);
  o[0] = p[0] + (vx + w * tx + (y * tz - z * ty)); o[1] = p[1] + (vy + w * ty + (z * tx - x * tz)); o[2] = p[2] + (vz + w * tz + (x * ty - y * tx));
  return o;
}
export function slerpTo(o, a, b, t, side) {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const s = side || (d < 0 ? -1 : 1); d *= s;
  let ka = 1 - t, kb = t;
  if (d < 0.9995) { const th = Math.acos(d), sn = Math.sin(th); ka = Math.sin((1 - t) * th) / sn; kb = Math.sin(t * th) / sn; }
  kb *= s;
  return qnOf(o, a[0] * ka + b[0] * kb, a[1] * ka + b[1] * kb, a[2] * ka + b[2] * kb, a[3] * ka + b[3] * kb);
}
const t1 = v3(), t2 = v3(), t3 = v3();
export function qbetweenTo(o, u, v) {
  const d = dot(u, v);
  if (d < -0.99999) { normTo(t1, crossTo(t1, u, Math.abs(u[0]) < 0.9 ? X1 : Y1)); return set4(o, t1[0], t1[1], t1[2], 0); }
  return qnOf(o, u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0], 1 + d);
}
export function qrvTo(o, v) { const l = len(v); return l < 1e-12 ? set4(o, 0, 0, 0, 1) : qaTo(o, mulTo(t1, v, 1 / l), l); }
export function rvTo(o, q) {
  const s = q[3] < 0 ? -1 : 1, l = hypot3(q[0], q[1], q[2]);
  if (l < 1e-12) return set3(o, 0, 0, 0);
  const k = (s * 2 * Math.atan2(l, s * q[3])) / l;
  return set3(o, q[0] * k, q[1] * k, q[2] * k);
}
export function qbasisTo(o, x, y, z) {
  const m00 = x[0], m10 = x[1], m20 = x[2], m01 = y[0], m11 = y[1], m21 = y[2], m02 = z[0], m12 = z[1], m22 = z[2];
  const tr = m00 + m11 + m22;
  if (tr > 0) { const s = 0.5 / Math.sqrt(tr + 1); return qnOf(o, (m21 - m12) * s, (m02 - m20) * s, (m10 - m01) * s, 0.25 / s); }
  if (m00 > m11 && m00 > m22) { const s = 2 * Math.sqrt(1 + m00 - m11 - m22); return qnOf(o, 0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s); }
  if (m11 > m22) { const s = 2 * Math.sqrt(1 + m11 - m00 - m22); return qnOf(o, (m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s); }
  const s = 2 * Math.sqrt(1 + m22 - m00 - m11); return qnOf(o, (m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s);
}
export function frameYXTo(o, y, x) {
  const Y = normTo(t1, y), X = rejectTo(t2, x, Y);
  if (len(X) < 1e-6) crossTo(X, Y, Math.abs(Y[2]) < 0.9 ? Z1 : X1);
  normTo(X, X);
  return qbasisTo(o, X, Y, crossTo(t3, X, Y));
}
// segSeg() into `o`.
export function segSegTo(o, p1, q1, p2, q2) {
  const d1 = subTo(t1, q1, p1), d2 = subTo(t2, q2, p2), r = subTo(t3, p1, p2);
  const a = dot(d1, d1), e = dot(d2, d2), f = dot(d2, r);
  let s = 0, t = 0;
  if (a <= 1e-10 && e <= 1e-10) { o[0] = 0; o[1] = 0; return o; }
  if (a <= 1e-10) t = sat(f / e);
  else {
    const c = dot(d1, r);
    if (e <= 1e-10) s = sat(-c / a);
    else {
      const b = dot(d1, d2), den = a * e - b * b;
      s = den > 1e-10 ? sat((b * f - c * e) / den) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = sat(-c / a); } else if (t > 1) { t = 1; s = sat((b - c) / a); }
    }
  }
  o[0] = s; o[1] = t;
  return o;
}

// Short-lived results under the names of math.js. Whoever uses them calls
// rewind() on entry, copies out what is kept and calls nothing else that
// rewinds.
const N3 = 256, N4 = 64, R3 = Array.from({ length: N3 }, v3), R4 = Array.from({ length: N4 }, v4);
let i3 = 0, i4 = 0;
export function rewind() { i3 = i4 = 0; }
const n3 = () => (i3 < N3 ? R3[i3++] : v3()), n4 = () => (i4 < N4 ? R4[i4++] : v4());
export const vec = (x, y, z) => set3(n3(), x, y, z);
export const add = (a, b) => addTo(n3(), a, b);
export const sub = (a, b) => subTo(n3(), a, b);
export const mul = (a, s) => mulTo(n3(), a, s);
export const madd = (a, b, s) => maddTo(n3(), a, b, s);
export const mix = (a, b, t) => mixTo(n3(), a, b, t);
export const cross = (a, b) => crossTo(n3(), a, b);
export const norm = (a, fb = Z1) => normTo(n3(), a, fb);
export const reject = (a, n) => rejectTo(n3(), a, n);
export const clampLen = (a, m) => { const l = len(a); return l > m ? mulTo(n3(), a, m / l) : a; };
export const qi = (q) => qiTo(n4(), q);
export const qm = (a, b) => qmTo(n4(), a, b);
export const qa = (ax, ang) => qaTo(n4(), ax, ang);
export const qrot = (q, v) => qrotTo(n3(), q, v);
export const slerp = (a, b, t, side) => slerpTo(n4(), a, b, t, side);
export const qrv = (v) => qrvTo(n4(), v);
export const qbetween = (u, v) => qbetweenTo(n4(), u, v);
export const at = (P, i, o) => atTo(n3(), P.p[i], P.q[i], o, P.k);
