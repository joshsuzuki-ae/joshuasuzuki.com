// The helpers of vec.js writing into an array given first, so that work
// done every frame makes no garbage. Results are the same to the last bit.
// The output may be one of the inputs, except in `withinTo`.

const ID = [0, 0, 0, 1], UP = [0, 1, 0], LEFT = [1, 0, 0], FWD = [0, 0, 1];

export const v3 = () => [0.5, 0.5, 0.5];
export const v4 = () => [0.5, 0.5, 0.5, 0.5];

export function set3(o, x, y, z) { o[0] = x; o[1] = y; o[2] = z; return o; }
export function set4(o, x, y, z, w) { o[0] = x; o[1] = y; o[2] = z; o[3] = w; return o; }
export function copy3(o, a) { o[0] = a[0]; o[1] = a[1]; o[2] = a[2]; return o; }
export function copy4(o, a) { o[0] = a[0]; o[1] = a[1]; o[2] = a[2]; o[3] = a[3]; return o; }
export function addTo(o, a, b) { o[0] = a[0] + b[0]; o[1] = a[1] + b[1]; o[2] = a[2] + b[2]; return o; }
export function subTo(o, a, b) { o[0] = a[0] - b[0]; o[1] = a[1] - b[1]; o[2] = a[2] - b[2]; return o; }
export function mulTo(o, a, k) { o[0] = a[0] * k; o[1] = a[1] * k; o[2] = a[2] * k; return o; }
export function madTo(o, a, b, k) { o[0] = a[0] + b[0] * k; o[1] = a[1] + b[1] * k; o[2] = a[2] + b[2] * k; return o; }
export function mixTo(o, a, b, t) { o[0] = a[0] + (b[0] - a[0]) * t; o[1] = a[1] + (b[1] - a[1]) * t; o[2] = a[2] + (b[2] - a[2]) * t; return o; }
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a) => Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]);
export function crossTo(o, a, b) {
  const x = a[1] * b[2] - a[2] * b[1], y = a[2] * b[0] - a[0] * b[2], z = a[0] * b[1] - a[1] * b[0];
  o[0] = x; o[1] = y; o[2] = z; return o;
}
export function normTo(o, a, or = UP) {
  const l = len(a);
  if (l > 1e-9) { o[0] = a[0] / l; o[1] = a[1] / l; o[2] = a[2] / l; } else { o[0] = or[0]; o[1] = or[1]; o[2] = or[2]; }
  return o;
}
export function perpTo(o, v, n) { return madTo(o, v, n, -dot(v, n)); }
export function get3To(o, A, i) { o[0] = A[i]; o[1] = A[i + 1]; o[2] = A[i + 2]; return o; }
export function get4To(o, A, i) { o[0] = A[i]; o[1] = A[i + 1]; o[2] = A[i + 2]; o[3] = A[i + 3]; return o; }
export const pTo = (o, fk, i) => get3To(o, fk.gp, i * 3);
export const qTo = (o, fk, i) => get4To(o, fk.gq, i * 4);

export function qiTo(o, q) { o[0] = -q[0]; o[1] = -q[1]; o[2] = -q[2]; o[3] = q[3]; return o; }
export function qmTo(o, a, b) {
  const ax = a[0], ay = a[1], az = a[2], aw = a[3], bx = b[0], by = b[1], bz = b[2], bw = b[3];
  o[0] = aw * bx + ax * bw + ay * bz - az * by;
  o[1] = aw * by + ay * bw + az * bx - ax * bz;
  o[2] = aw * bz + az * bw + ax * by - ay * bx;
  o[3] = aw * bw - ax * bx - ay * by - az * bz;
  return o;
}
export function qvTo(o, q, v) {
  const x = q[0], y = q[1], z = q[2], w = q[3], a = v[0], b = v[1], c = v[2];
  const tx = 2 * (y * c - z * b), ty = 2 * (z * a - x * c), tz = 2 * (x * b - y * a);
  o[0] = a + w * tx + y * tz - z * ty; o[1] = b + w * ty + z * tx - x * tz; o[2] = c + w * tz + x * ty - y * tx;
  return o;
}
export function qaTo(o, ax, ang) { const s = Math.sin(ang / 2); o[0] = ax[0] * s; o[1] = ax[1] * s; o[2] = ax[2] * s; o[3] = Math.cos(ang / 2); return o; }
export function qsTo(o, a, b, t) {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const s = d < 0 ? -1 : 1;
  d *= s;
  let ka = 1 - t, kb = t;
  if (d < 0.995) { const th = Math.acos(d), sn = 1 / Math.sin(th); ka = Math.sin(ka * th) * sn; kb = Math.sin(t * th) * sn; }
  kb *= s;
  const x = a[0] * ka + b[0] * kb, y = a[1] * ka + b[1] * kb, z = a[2] * ka + b[2] * kb, w = a[3] * ka + b[3] * kb, l = 1 / Math.sqrt(x * x + y * y + z * z + w * w);
  o[0] = x * l; o[1] = y * l; o[2] = z * l; o[3] = w * l;
  return o;
}
const X1 = [1, 0, 0], Y1 = [0, 1, 0], tc = v3();
export function betweenTo(o, a, b) {
  const d = dot(a, b);
  if (d > 0.999999) return set4(o, 0, 0, 0, 1);
  if (d < -0.99999) return qaTo(o, normTo(tc, crossTo(tc, a, Math.abs(a[0]) < 0.8 ? X1 : Y1)), Math.PI);
  const x = a[1] * b[2] - a[2] * b[1], y = a[2] * b[0] - a[0] * b[2], z = a[0] * b[1] - a[1] * b[0];
  const w = 1 + d, l = 1 / Math.sqrt(x * x + y * y + z * z + w * w);
  o[0] = x * l; o[1] = y * l; o[2] = z * l; o[3] = w * l;
  return o;
}
export function frameTo(o, y, x) {
  const yx = y[0], yy = y[1], yz = y[2], k = -(x[0] * yx + x[1] * yy + x[2] * yz);
  let X = x[0] + yx * k, Y = x[1] + yy * k, Z = x[2] + yz * k;
  if (X * X + Y * Y + Z * Z < 1e-10) {
    const b = Math.abs(yz) < 0.9 ? FWD : LEFT;
    X = yy * b[2] - yz * b[1]; Y = yz * b[0] - yx * b[2]; Z = yx * b[1] - yy * b[0];
  }
  const l = Math.sqrt(X * X + Y * Y + Z * Z);
  if (l > 1e-9) { X /= l; Y /= l; Z /= l; } else { X = 0; Y = 1; Z = 0; }
  // qbasis() of locomotion/math.js, written out so nine numbers are not boxed.
  const zx = Y * yz - Z * yy, zy = Z * yx - X * yz, zz = X * yy - Y * yx, tr = X + yy + zz;
  if (tr > 0) {
    const s = 0.5 / Math.sqrt(tr + 1);
    o[3] = 0.25 / s; o[0] = (yz - zy) * s; o[1] = (zx - Z) * s; o[2] = (Y - yx) * s;
  } else if (X > yy && X > zz) {
    const s = 2 * Math.sqrt(1 + X - yy - zz);
    o[3] = (yz - zy) / s; o[0] = 0.25 * s; o[1] = (yx + Y) / s; o[2] = (zx + Z) / s;
  } else if (yy > zz) {
    const s = 2 * Math.sqrt(1 + yy - X - zz);
    o[3] = (zx - Z) / s; o[0] = (yx + Y) / s; o[1] = 0.25 * s; o[2] = (zy + yz) / s;
  } else {
    const s = 2 * Math.sqrt(1 + zz - X - yy);
    o[3] = (Y - yx) / s; o[0] = (zx + Z) / s; o[1] = (zy + yz) / s; o[2] = 0.25 * s;
  }
  return o;
}
export function angleAbout(a, b, n) {
  const x = a[1] * b[2] - a[2] * b[1], y = a[2] * b[0] - a[0] * b[2], z = a[0] * b[1] - a[1] * b[0];
  return Math.atan2(x * n[0] + y * n[1] + z * n[2], dot(a, b));
}
const tq = v4();
// As within(): `to` itself when it is near enough.
export function withinTo(o, from, to, max) {
  const ang = Math.acos(Math.max(-1, Math.min(1, dot(from, to))));
  if (ang <= max) return to;
  return qvTo(o, qsTo(tq, ID, betweenTo(tq, from, to), max / ang), from);
}

// The same with the arguments of vec.js. Each result lives in an array
// that is used again after the next `rewind()`. Only for functions that
// call rewind() on entry, keep none of the results and call nothing else
// that rewinds.
const N3 = 512, N4 = 128, R3 = Array.from({ length: N3 }, v3), R4 = Array.from({ length: N4 }, v4);
let i3 = 0, i4 = 0;
export function rewind() { i3 = i4 = 0; }
const n3 = () => (i3 < N3 ? R3[i3++] : v3()), n4 = () => (i4 < N4 ? R4[i4++] : v4());
export const vec = (x, y, z) => set3(n3(), x, y, z);
export const add = (a, b) => addTo(n3(), a, b);
export const sub = (a, b) => subTo(n3(), a, b);
export const mul = (a, k) => mulTo(n3(), a, k);
export const mad = (a, b, k) => madTo(n3(), a, b, k);
export const mix = (a, b, t) => mixTo(n3(), a, b, t);
export const cross = (a, b) => crossTo(n3(), a, b);
export const norm = (a, or = UP) => normTo(n3(), a, or);
export const perp = (v, n) => perpTo(n3(), v, n);
export const get3 = (A, i) => get3To(n3(), A, i);
export const get4 = (A, i) => get4To(n4(), A, i);
export const P = (fk, i) => get3To(n3(), fk.gp, i * 3);
export const Q = (fk, i) => get4To(n4(), fk.gq, i * 4);
export const qi = (q) => qiTo(n4(), q);
export const qm = (a, b) => qmTo(n4(), a, b);
export const qv = (q, v) => qvTo(n3(), q, v);
export const qa = (ax, ang) => qaTo(n4(), ax, ang);
export const qs = (a, b, t) => qsTo(n4(), a, b, t);
export const between = (a, b) => betweenTo(n4(), a, b);
export const frame = (y, x) => frameTo(n4(), y, x);
export const within = (from, to, max) => withinTo(n3(), from, to, max);
