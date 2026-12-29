// Small vector and quaternion helpers on plain arrays. Quaternions are [x, y, z, w].
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const sat = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const smooth = (v) => { v = sat(v); return v * v * (3 - 2 * v); };
export const smoother = (v) => { v = sat(v); return v * v * v * (v * (v * 6 - 15) + 10); };
export const ramp = (t, a, b) => smooth((t - a) / (b - a));
export const wrap = (a) => { a = (a + Math.PI) % (2 * Math.PI); if (a < 0) a += 2 * Math.PI; return a - Math.PI; };
export const lerpA = (a, b, t) => a + wrap(b - a) * t;
export const sgn = (v) => (v < 0 ? -1 : 1);

export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const madd = (a, b, s) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a) => Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]);
export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
export const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const norm = (a, fb = [0, 0, 1]) => { const l = len(a); return l > 1e-9 ? [a[0] / l, a[1] / l, a[2] / l] : [fb[0], fb[1], fb[2]]; };
export const reject = (a, n) => madd(a, n, -dot(a, n));
export const dir = (yaw, z = 0) => [Math.cos(yaw), Math.sin(yaw), z];
export const flat = (a) => [a[0], a[1], 0];
export const yawOf = (a) => Math.atan2(a[1], a[0]);
export const clampLen = (a, m) => { const l = len(a); return l > m ? mul(a, m / l) : a; };

export const QI = [0, 0, 0, 1];
export function qm(a, b) {
  const ax = a[0], ay = a[1], az = a[2], aw = a[3], bx = b[0], by = b[1], bz = b[2], bw = b[3];
  return [aw * bx + ax * bw + ay * bz - az * by, aw * by + ay * bw + az * bx - ax * bz, aw * bz + az * bw + ax * by - ay * bx, aw * bw - ax * bx - ay * by - az * bz];
}
export const qi = (q) => [-q[0], -q[1], -q[2], q[3]];
export function qn(q) { const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1; return [q[0] / l, q[1] / l, q[2] / l, q[3] / l]; }
export function qa(axis, ang) { const s = Math.sin(ang / 2); return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(ang / 2)]; }
export function qrot(q, v) {
  const x = q[0], y = q[1], z = q[2], w = q[3], vx = v[0], vy = v[1], vz = v[2];
  const tx = 2 * (y * vz - z * vy), ty = 2 * (z * vx - x * vz), tz = 2 * (x * vy - y * vx);
  return [vx + w * tx + (y * tz - z * ty), vy + w * ty + (z * tx - x * tz), vz + w * tz + (x * ty - y * tx)];
}
export function slerp(a, b, t, side) {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const s = side || (d < 0 ? -1 : 1); d *= s;
  let ka = 1 - t, kb = t;
  if (d < 0.9995) { const th = Math.acos(d), sn = Math.sin(th); ka = Math.sin((1 - t) * th) / sn; kb = Math.sin(t * th) / sn; }
  kb *= s;
  return qn([a[0] * ka + b[0] * kb, a[1] * ka + b[1] * kb, a[2] * ka + b[2] * kb, a[3] * ka + b[3] * kb]);
}
export const qangle = (a, b) => 2 * Math.acos(Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3])));
// Shortest rotation taking unit vector u to unit vector v.
export function qbetween(u, v) {
  const d = dot(u, v);
  if (d < -0.99999) { const ax = norm(cross(u, Math.abs(u[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0])); return [ax[0], ax[1], ax[2], 0]; }
  const c = cross(u, v);
  return qn([c[0], c[1], c[2], 1 + d]);
}
// Rotation vector (axis * angle) <-> quaternion.
export function qrv(v) { const l = len(v); return l < 1e-12 ? [0, 0, 0, 1] : qa(mul(v, 1 / l), l); }
export function rv(q) {
  const s = q[3] < 0 ? -1 : 1, l = Math.hypot(q[0], q[1], q[2]);
  if (l < 1e-12) return [0, 0, 0];
  const k = (s * 2 * Math.atan2(l, s * q[3])) / l;
  return [q[0] * k, q[1] * k, q[2] * k];
}
// Quaternion whose columns are the orthonormal axes x, y, z.
export function qbasis(x, y, z) {
  const m00 = x[0], m10 = x[1], m20 = x[2], m01 = y[0], m11 = y[1], m21 = y[2], m02 = z[0], m12 = z[1], m22 = z[2];
  const tr = m00 + m11 + m22;
  let q;
  if (tr > 0) { const s = 0.5 / Math.sqrt(tr + 1); q = [(m21 - m12) * s, (m02 - m20) * s, (m10 - m01) * s, 0.25 / s]; }
  else if (m00 > m11 && m00 > m22) { const s = 2 * Math.sqrt(1 + m00 - m11 - m22); q = [0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s]; }
  else if (m11 > m22) { const s = 2 * Math.sqrt(1 + m11 - m00 - m22); q = [(m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s]; }
  else { const s = 2 * Math.sqrt(1 + m22 - m00 - m11); q = [(m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s]; }
  return qn(q);
}
// Frame with its y axis along `y` and its x axis as near `x` as it can be.
export function frameYX(y, x) {
  const Y = norm(y);
  let X = reject(x, Y);
  if (len(X) < 1e-6) X = cross(Y, Math.abs(Y[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]);
  X = norm(X);
  return qbasis(X, Y, cross(X, Y));
}
// Rotation taking (restY, restX) onto (y, x).
export const qmap = (restY, restX, y, x) => qm(frameYX(y, x), qi(frameYX(restY, restX)));

// Critically damped spring, exact for any dt. s = {x, v}.
export function spring(s, goal, w, dt) {
  const d = s.x - goal, e = Math.exp(-w * dt), c = s.v + w * d;
  s.x = goal + (d + c * dt) * e;
  s.v = (s.v - w * c * dt) * e;
  return s.x;
}
export function springV(s, goal, w, dt) {
  const e = Math.exp(-w * dt);
  for (let i = 0; i < 3; i++) {
    const d = s.x[i] - goal[i], c = s.v[i] + w * d;
    s.x[i] = goal[i] + (d + c * dt) * e;
    s.v[i] = (s.v[i] - w * c * dt) * e;
  }
  return [s.x[0], s.x[1], s.x[2]];
}

export function hash(str) { let h = 2166136261; for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619); return h >>> 0; }
export function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// Closest points between segments p1q1 and p2q2. Returns [s, t].
export function segSeg(p1, q1, p2, q2) {
  const d1 = sub(q1, p1), d2 = sub(q2, p2), r = sub(p1, p2);
  const a = dot(d1, d1), e = dot(d2, d2), f = dot(d2, r);
  let s = 0, t = 0;
  if (a <= 1e-10 && e <= 1e-10) return [0, 0];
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
  return [s, t];
}
