// Quaternion and vector helpers over flat arrays (x, y, z, w), safe when
// the output aliases an input.
import { hypot2 } from "./hypot.js";

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
export function wrap(a) {
  a = (a + Math.PI) % (2 * Math.PI);
  if (a < 0) a += 2 * Math.PI;
  return a - Math.PI;
}
// Frame-rate independent easing factor for a half-life in seconds.
export const damp = (half, dt) => 1 - Math.exp((-0.693147 * dt) / half);

export function qmul(o, oi, a, ai, b, bi) {
  const ax = a[ai], ay = a[ai + 1], az = a[ai + 2], aw = a[ai + 3];
  const bx = b[bi], by = b[bi + 1], bz = b[bi + 2], bw = b[bi + 3];
  o[oi] = aw * bx + ax * bw + ay * bz - az * by;
  o[oi + 1] = aw * by - ax * bz + ay * bw + az * bx;
  o[oi + 2] = aw * bz + ax * by - ay * bx + az * bw;
  o[oi + 3] = aw * bw - ax * bx - ay * by - az * bz;
}
// o = conj(a) * b
export function qinvmul(o, oi, a, ai, b, bi) {
  const ax = -a[ai], ay = -a[ai + 1], az = -a[ai + 2], aw = a[ai + 3];
  const bx = b[bi], by = b[bi + 1], bz = b[bi + 2], bw = b[bi + 3];
  o[oi] = aw * bx + ax * bw + ay * bz - az * by;
  o[oi + 1] = aw * by - ax * bz + ay * bw + az * bx;
  o[oi + 2] = aw * bz + ax * by - ay * bx + az * bw;
  o[oi + 3] = aw * bw - ax * bx - ay * by - az * bz;
}
// o = a * conj(b)
export function qmulinv(o, oi, a, ai, b, bi) {
  const ax = a[ai], ay = a[ai + 1], az = a[ai + 2], aw = a[ai + 3];
  const bx = -b[bi], by = -b[bi + 1], bz = -b[bi + 2], bw = b[bi + 3];
  o[oi] = aw * bx + ax * bw + ay * bz - az * by;
  o[oi + 1] = aw * by - ax * bz + ay * bw + az * bx;
  o[oi + 2] = aw * bz + ax * by - ay * bx + az * bw;
  o[oi + 3] = aw * bw - ax * bx - ay * by - az * bz;
}
export function qrot(o, oi, q, qi, x, y, z) {
  const qx = q[qi], qy = q[qi + 1], qz = q[qi + 2], qw = q[qi + 3];
  const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
  o[oi] = x + qw * tx + qy * tz - qz * ty;
  o[oi + 1] = y + qw * ty + qz * tx - qx * tz;
  o[oi + 2] = z + qw * tz + qx * ty - qy * tx;
}
export function qnorm(o, oi) {
  const l = 1 / (Math.sqrt(o[oi] * o[oi] + o[oi + 1] * o[oi + 1] + o[oi + 2] * o[oi + 2] + o[oi + 3] * o[oi + 3]) || 1);
  o[oi] *= l; o[oi + 1] *= l; o[oi + 2] *= l; o[oi + 3] *= l;
}
export function qnlerp(o, oi, a, ai, b, bi, t) {
  const d = a[ai] * b[bi] + a[ai + 1] * b[bi + 1] + a[ai + 2] * b[bi + 2] + a[ai + 3] * b[bi + 3];
  const s = d < 0 ? -t : t, u = 1 - t;
  const x = a[ai] * u + b[bi] * s, y = a[ai + 1] * u + b[bi + 1] * s, z = a[ai + 2] * u + b[bi + 2] * s, w = a[ai + 3] * u + b[bi + 3] * s;
  const l = 1 / Math.sqrt(x * x + y * y + z * z + w * w);
  o[oi] = x * l; o[oi + 1] = y * l; o[oi + 2] = z * l; o[oi + 3] = w * l;
}
export function qaxis(o, oi, x, y, z, ang) {
  const s = Math.sin(ang / 2);
  o[oi] = x * s; o[oi + 1] = y * s; o[oi + 2] = z * s; o[oi + 3] = Math.cos(ang / 2);
}
export function qexp(o, oi, x, y, z) {
  const a = Math.sqrt(x * x + y * y + z * z);
  if (a < 1e-8) { o[oi] = x / 2; o[oi + 1] = y / 2; o[oi + 2] = z / 2; o[oi + 3] = 1; return; }
  const s = Math.sin(a / 2) / a;
  o[oi] = x * s; o[oi + 1] = y * s; o[oi + 2] = z * s; o[oi + 3] = Math.cos(a / 2);
}
export function qlog(o, oi, q, qi) {
  let x = q[qi], y = q[qi + 1], z = q[qi + 2], w = q[qi + 3];
  if (w < 0) { x = -x; y = -y; z = -z; w = -w; }
  const l = Math.sqrt(x * x + y * y + z * z);
  const k = l < 1e-8 ? 2 : (2 * Math.atan2(l, w)) / l;
  o[oi] = x * k; o[oi + 1] = y * k; o[oi + 2] = z * k;
}
// Shortest rotation from one unit vector to another.
export function qfromto(o, oi, ax, ay, az, bx, by, bz) {
  const d = ax * bx + ay * by + az * bz;
  if (d < -0.99999) {
    let x = -az, y = 0, z = ax, l = hypot2(x, z);
    if (l < 1e-3) { x = 0; y = az; z = -ay; l = hypot2(y, z); }
    o[oi] = x / l; o[oi + 1] = y / l; o[oi + 2] = z / l; o[oi + 3] = 0;
    return;
  }
  o[oi] = ay * bz - az * by; o[oi + 1] = az * bx - ax * bz; o[oi + 2] = ax * by - ay * bx; o[oi + 3] = 1 + d;
  qnorm(o, oi);
}
// Rotation from orthonormal columns X, Y, Z.
export function qbasis(o, oi, xx, xy, xz, yx, yy, yz, zx, zy, zz) {
  const tr = xx + yy + zz;
  if (tr > 0) {
    const s = 0.5 / Math.sqrt(tr + 1);
    o[oi + 3] = 0.25 / s; o[oi] = (yz - zy) * s; o[oi + 1] = (zx - xz) * s; o[oi + 2] = (xy - yx) * s;
  } else if (xx > yy && xx > zz) {
    const s = 2 * Math.sqrt(1 + xx - yy - zz);
    o[oi + 3] = (yz - zy) / s; o[oi] = 0.25 * s; o[oi + 1] = (yx + xy) / s; o[oi + 2] = (zx + xz) / s;
  } else if (yy > zz) {
    const s = 2 * Math.sqrt(1 + yy - xx - zz);
    o[oi + 3] = (zx - xz) / s; o[oi] = (yx + xy) / s; o[oi + 1] = 0.25 * s; o[oi + 2] = (zy + yz) / s;
  } else {
    const s = 2 * Math.sqrt(1 + zz - xx - yy);
    o[oi + 3] = (xy - yx) / s; o[oi] = (zx + xz) / s; o[oi + 1] = (zy + yz) / s; o[oi + 2] = 0.25 * s;
  }
}

// Critically damped decay of an offset x and its velocity v toward zero,
// stored in a flat pair. Holden-style exact spring.
export function decay(X, V, i, half, dt) {
  const y = (2 * 0.693147) / (half + 1e-5);
  const x = X[i], v = V[i];
  const j1 = v + x * y, e = Math.exp(-y * dt);
  X[i] = e * (x + j1 * dt);
  V[i] = e * (v - j1 * y * dt);
}
// Critically damped spring toward a goal: state {x, v}.
export function spring(s, goal, half, dt) {
  const y = (2 * 0.693147) / (half + 1e-5);
  const j0 = s.x - goal, j1 = s.v + j0 * y, e = Math.exp(-y * dt);
  s.x = e * (j0 + j1 * dt) + goal;
  s.v = e * (s.v - j1 * y * dt);
  return s.x;
}
export function springAngle(s, goal, half, dt, maxRate = Infinity) {
  spring(s, s.x + wrap(goal - s.x), half, dt);
  if (Math.abs(s.v) > maxRate) s.v = Math.sign(s.v) * maxRate;
  return s.x;
}
