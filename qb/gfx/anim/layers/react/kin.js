// Kinematics over flat arrays for the reaction poses. Nothing here
// allocates. Quaternions are (x, y, z, w) in rig space.

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const ease = (t) => { t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); };
export const ramp = (a, b, v) => ease((v - a) / (b - a));
export const damp = (half, dt) => 1 - Math.exp((-0.693147 * dt) / half);
export const TAU = Math.PI * 2;
export function wrap(a) {
  a = (a + Math.PI) % TAU;
  if (a < 0) a += TAU;
  return a - Math.PI;
}
// A repeatable number in [0, 1) for a seed and a slot.
export function dice(seed, k = 0) {
  let h = (Math.imul(seed | 0, 0x9e3779b1) ^ Math.imul((k | 0) + 0x7f4a7c15, 0x85ebca6b)) >>> 0;
  h ^= h >>> 16; h = Math.imul(h, 0x7feb352d); h ^= h >>> 15; h = Math.imul(h, 0x846ca68b); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
export const pick = (list, u) => list[Math.min(list.length - 1, Math.floor(u * list.length))];
// Smooth wandering in [-1, 1].
export const drift = (t, s) => 0.6 * Math.sin(t * 0.83 + s * 1.7) + 0.4 * Math.sin(t * 1.91 + s * 4.3);

export const q4 = () => Float64Array.of(0, 0, 0, 1);
export const v3 = () => new Float64Array(3);

export function qcopy(o, a, ai = 0) { o[0] = a[ai]; o[1] = a[ai + 1]; o[2] = a[ai + 2]; o[3] = a[ai + 3]; return o; }
export function qput(A, ai, q) { A[ai] = q[0]; A[ai + 1] = q[1]; A[ai + 2] = q[2]; A[ai + 3] = q[3]; }
export function qmul(o, a, b) {
  const ax = a[0], ay = a[1], az = a[2], aw = a[3], bx = b[0], by = b[1], bz = b[2], bw = b[3];
  o[0] = aw * bx + ax * bw + ay * bz - az * by;
  o[1] = aw * by - ax * bz + ay * bw + az * bx;
  o[2] = aw * bz + ax * by - ay * bx + az * bw;
  o[3] = aw * bw - ax * bx - ay * by - az * bz;
  return o;
}
// o = conj(a) * b
export function qrel(o, a, b) {
  const ax = -a[0], ay = -a[1], az = -a[2], aw = a[3], bx = b[0], by = b[1], bz = b[2], bw = b[3];
  o[0] = aw * bx + ax * bw + ay * bz - az * by;
  o[1] = aw * by - ax * bz + ay * bw + az * bx;
  o[2] = aw * bz + ax * by - ay * bx + az * bw;
  o[3] = aw * bw - ax * bx - ay * by - az * bz;
  return o;
}
export function qrot(o, q, x, y, z) {
  const qx = q[0], qy = q[1], qz = q[2], qw = q[3];
  const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
  o[0] = x + qw * tx + qy * tz - qz * ty;
  o[1] = y + qw * ty + qz * tx - qx * tz;
  o[2] = z + qw * tz + qx * ty - qy * tx;
  return o;
}
export function qunrot(o, q, x, y, z) {
  const qx = -q[0], qy = -q[1], qz = -q[2], qw = q[3];
  const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
  o[0] = x + qw * tx + qy * tz - qz * ty;
  o[1] = y + qw * ty + qz * tx - qx * tz;
  o[2] = z + qw * tz + qx * ty - qy * tx;
  return o;
}
export function qaxis(o, x, y, z, ang) {
  const s = Math.sin(ang / 2);
  o[0] = x * s; o[1] = y * s; o[2] = z * s; o[3] = Math.cos(ang / 2);
  return o;
}
// Turn about Y (toward his left), then tip forward about X, then lean
// toward his right about Z.
export function qypr(o, yaw, pitch, roll) {
  const cy = Math.cos(yaw / 2), sy = Math.sin(yaw / 2), cp = Math.cos(pitch / 2), sp = Math.sin(pitch / 2), cr = Math.cos(roll / 2), sr = Math.sin(roll / 2);
  // (Y * X) * Z
  const x = cy * sp, y = sy * cp, z = -sy * sp, w = cy * cp;
  o[0] = x * cr + y * sr; o[1] = y * cr - x * sr; o[2] = w * sr + z * cr; o[3] = w * cr - z * sr;
  return o;
}
export function qmix(o, a, b, t) {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const s = d < 0 ? -1 : 1;
  d *= s;
  let ka = 1 - t, kb = t;
  if (d < 0.99) { const th = Math.acos(d), sn = 1 / Math.sin(th); ka = Math.sin(ka * th) / sn; kb = Math.sin(t * th) / sn; }
  kb *= s;
  const x = a[0] * ka + b[0] * kb, y = a[1] * ka + b[1] * kb, z = a[2] * ka + b[2] * kb, w = a[3] * ka + b[3] * kb;
  const l = 1 / (Math.sqrt(x * x + y * y + z * z + w * w) || 1);
  o[0] = x * l; o[1] = y * l; o[2] = z * l; o[3] = w * l;
  return o;
}
export function qfromto(o, ax, ay, az, bx, by, bz) {
  const d = ax * bx + ay * by + az * bz;
  if (d < -0.9999) { o[0] = 0; o[1] = 1; o[2] = 0; o[3] = 0; return o; }
  const x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx, w = 1 + d, l = 1 / Math.sqrt(x * x + y * y + z * z + w * w);
  o[0] = x * l; o[1] = y * l; o[2] = z * l; o[3] = w * l;
  return o;
}
export function qbasis(o, xx, xy, xz, yx, yy, yz, zx, zy, zz) {
  const tr = xx + yy + zz;
  if (tr > 0) {
    const s = 0.5 / Math.sqrt(tr + 1);
    o[3] = 0.25 / s; o[0] = (yz - zy) * s; o[1] = (zx - xz) * s; o[2] = (xy - yx) * s;
  } else if (xx > yy && xx > zz) {
    const s = 2 * Math.sqrt(1 + xx - yy - zz);
    o[3] = (yz - zy) / s; o[0] = 0.25 * s; o[1] = (yx + xy) / s; o[2] = (zx + xz) / s;
  } else if (yy > zz) {
    const s = 2 * Math.sqrt(1 + yy - xx - zz);
    o[3] = (zx - xz) / s; o[0] = (yx + xy) / s; o[1] = 0.25 * s; o[2] = (zy + yz) / s;
  } else {
    const s = 2 * Math.sqrt(1 + zz - xx - yy);
    o[3] = (xy - yx) / s; o[0] = (zx + xz) / s; o[1] = (zy + yz) / s; o[2] = 0.25 * s;
  }
  return o;
}
// As skeleton's frame(): +Y along unit y, +X near x.
export function qframe(o, yx, yy, yz, x, y, z) {
  let d = x * yx + y * yy + z * yz;
  x -= yx * d; y -= yy * d; z -= yz * d;
  let l = Math.sqrt(x * x + y * y + z * z);
  if (l < 1e-5) {
    if (Math.abs(yz) < 0.9) { x = yy; y = -yx; z = 0; } else { x = 0; y = yz; z = -yy; }
    l = Math.sqrt(x * x + y * y + z * z);
  }
  x /= l; y /= l; z /= l;
  return qbasis(o, x, y, z, yx, yy, yz, y * yz - z * yy, z * yx - x * yz, x * yy - y * yx);
}
// Heading of a rotation's left axis.
export function yawOf(q) {
  const x = q[0], y = q[1], z = q[2], w = q[3];
  return -Math.atan2(2 * (x * z - w * y), 1 - 2 * (y * y + z * z));
}
export function vnorm(o, fx = 0, fy = -1, fz = 0) {
  const l = Math.sqrt(o[0] * o[0] + o[1] * o[1] + o[2] * o[2]);
  if (l < 1e-7) { o[0] = fx; o[1] = fy; o[2] = fz; return o; }
  o[0] /= l; o[1] /= l; o[2] /= l;
  return o;
}
export function vset(o, x, y, z) { o[0] = x; o[1] = y; o[2] = z; return o; }
export function vmix(o, a, b, t) { o[0] = a[0] + (b[0] - a[0]) * t; o[1] = a[1] + (b[1] - a[1]) * t; o[2] = a[2] + (b[2] - a[2]) * t; return o; }
// Takes the part along unit n out of o.
export function vperp(o, n) {
  const d = o[0] * n[0] + o[1] * n[1] + o[2] * n[2];
  o[0] -= n[0] * d; o[1] -= n[1] * d; o[2] -= n[2] * d;
  return o;
}

const PARENT = Int8Array.from([-1, 0, 1, 2, 3, 4, 5, 4, 7, 8, 9, 10, 1, 12, 13, 14, 7, 4, 17, 18, 19, 20, 1, 22, 23, 24, 17, 20]);
const A = q4(), Bq = q4(), C = q4(), T = v3();

// Refreshes one bone's FK from its parent.
export function fk1(sk, pose, fk, i) {
  const par = PARENT[i], r = sk.rig.rest, gq = fk.gq, gp = fk.gp, o = i * 3, po = par * 3;
  qcopy(A, gq, par * 4); qcopy(Bq, pose.q, i * 4);
  qput(gq, i * 4, qmul(C, A, Bq));
  qrot(T, A, r[o], r[o + 1], r[o + 2]);
  gp[o] = gp[po] + T[0]; gp[o + 1] = gp[po + 1] + T[1]; gp[o + 2] = gp[po + 2] + T[2];
}
// Gives bone i the rig-space rotation q. Its parent's FK must be fresh.
export function setG(sk, pose, fk, i, q) {
  if (i === 1) {
    qput(pose.q, 4, q); qput(fk.gq, 4, q);
    fk.gp[3] = pose.p[0]; fk.gp[4] = pose.p[1]; fk.gp[5] = pose.p[2];
    return;
  }
  qrel(C, qcopy(A, fk.gq, PARENT[i] * 4), q);
  qput(pose.q, i * 4, C);
  fk1(sk, pose, fk, i);
}
export function getG(o, fk, i) { return qcopy(o, fk.gq, i * 4); }
export function getP(o, fk, i) { o[0] = fk.gp[i * 3]; o[1] = fk.gp[i * 3 + 1]; o[2] = fk.gp[i * 3 + 2]; return o; }
// A point fixed to bone i.
export function atG(o, fk, i, x, y, z) {
  qrot(o, qcopy(A, fk.gq, i * 4), x, y, z);
  o[0] += fk.gp[i * 3]; o[1] += fk.gp[i * 3 + 1]; o[2] += fk.gp[i * 3 + 2];
  return o;
}

const N = v3(), Pl = v3(), H = v3(), U = v3(), V = v3(), LQ = q4();
export const solved = { mid: v3(), end: v3(), hinge: H, dir: V, n: N, bend: Pl };

// Two-bone IK from L.a to (tx, ty, tz), the middle joint toward pole.
// Leaves `solved` filled.
export function limb(sk, pose, fk, L, tx, ty, tz, pole, soft = 0.02, minR = 0.14) {
  const gp = fk.gp, sx = gp[L.a * 3], sy = gp[L.a * 3 + 1], sz = gp[L.a * 3 + 2];
  const l1 = L.lu, l2 = L.ll, max = l1 + l2 - 0.001;
  vset(N, tx - sx, ty - sy, tz - sz);
  let r = Math.sqrt(N[0] * N[0] + N[1] * N[1] + N[2] * N[2]);
  vnorm(N);
  if (soft > 0 && r > max - soft) r = max - soft + soft * (1 - Math.exp((max - soft - r) / soft));
  r = clamp(r, Math.max(Math.abs(l1 - l2) + 0.01, minR), max);
  vperp(vset(Pl, pole[0], pole[1], pole[2]), N);
  if (Pl[0] * Pl[0] + Pl[1] * Pl[1] + Pl[2] * Pl[2] < 1e-8) vperp(vset(Pl, 0, 0, 1), N);
  vnorm(Pl, 0, 1, 0);
  const x = (l1 * l1 - l2 * l2 + r * r) / (2 * r), h = Math.sqrt(Math.max(0, l1 * l1 - x * x));
  const M = solved.mid, E = solved.end;
  for (let k = 0; k < 3; k++) { const s0 = k === 0 ? sx : k === 1 ? sy : sz; M[k] = s0 + N[k] * x + Pl[k] * h; E[k] = s0 + N[k] * r; U[k] = M[k] - s0; V[k] = E[k] - M[k]; }
  vnorm(U); vnorm(V);
  vset(H, Pl[1] * N[2] - Pl[2] * N[1], Pl[2] * N[0] - Pl[0] * N[2], Pl[0] * N[1] - Pl[1] * N[0]);
  setG(sk, pose, fk, L.a, qmul(LQ, qframe(LQ, U[0], U[1], U[2], H[0], H[1], H[2]), L.invU));
  setG(sk, pose, fk, L.b, qmul(LQ, qframe(LQ, V[0], V[1], V[2], H[0], H[1], H[2]), L.invL));
  return solved;
}
