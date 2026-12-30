// The skeleton under every person on the sideline and the solver that
// poses it. A pose is a short list of numbers (where the hips, hands and
// feet are, how the spine bends), so any two poses blend. Model space:
// x forward, y left, z up, in yards. No drawing here.

// Bones the vertex shader reads. Hands ride the forearms, fingers are
// curled once in the mesh, and shoulder pads share clavicle and arm.
export const BONES = ["pelvis", "spine", "chest", "neck", "head",
  "clav_l", "arm_l", "fore_l", "clav_r", "arm_r", "fore_r",
  "thigh_l", "shin_l", "foot_l", "thigh_r", "shin_r", "foot_r", "held", "plant"];
export const NB = BONES.length;
export const B = Object.fromEntries(BONES.map((n, i) => [n, i]));
const CLAV = [5, 8], ARM = [6, 9], FORE = [7, 10], THIGH = [11, 14], SHIN = [12, 15], FOOT = [13, 16];
export const armOf = (s) => ARM[s], foreOf = (s) => FORE[s], thighOf = (s) => THIGH[s], shinOf = (s) => SHIN[s], footOf = (s) => FOOT[s];

// Layout of a pose. Hands are offsets from the shoulder in the chest's
// frame as (forward, outward, up); elbows and knees point the same way.
// Feet are absolute (forward, left, up).
export const PX = 0, PY = 1, PZ = 2, PITCH = 3, TWIST = 4, ROLL = 5, HYAW = 6, HPITCH = 7;
export const HAND = [8, 11], ELBOW = [14, 17], FEET = [20, 23], KNEE = [26, 29], FPITCH = [32, 33], FYAW = [34, 35];
export const POSE = 36;
export const newPose = () => new Float32Array(POSE);

const { sin, cos, sqrt, atan2, asin, min, max, abs, hypot } = Math;

// Joints of the source skeleton each bone turns about.
const SRC = ["pelvis", "spine_01", "spine_03", "neck_01", "head",
  "clavicle_l", "upperarm_l", "lowerarm_l", "clavicle_r", "upperarm_r", "lowerarm_r",
  "thigh_l", "calf_l", "foot_l", "thigh_r", "calf_r", "foot_r"];
const WRIST = ["hand_l", "hand_r"], MID = ["fingers_l", "fingers_r"];

// Which bones carry a source joint's weight.
export function carriers(name) {
  const s = name.endsWith("_r") ? 1 : 0, side = s ? "r" : "l";
  if (name === "root" || name === "pelvis") return [[B.pelvis, 1]];
  if (name === "spine_01") return [[B.spine, 1]];
  if (name === "spine_02") return [[B.spine, 0.5], [B.chest, 0.5]];
  if (name === "spine_03") return [[B.chest, 1]];
  if (name === "neck_01") return [[B.neck, 1]];
  if (name === "head") return [[B.head, 1]];
  if (name === "held") return [[B.held, 1]];
  if (name.startsWith("clavicle")) return [[B[`clav_${side}`], 1]];
  if (name.startsWith("pad")) return [[B[`clav_${side}`], 0.55], [B[`arm_${side}`], 0.45]];
  if (name.startsWith("upperarm")) return [[ARM[s], 1]];
  if (name.startsWith("thigh")) return [[THIGH[s], 1]];
  if (name.startsWith("calf")) return [[SHIN[s], 1]];
  if (name.startsWith("foot")) return [[FOOT[s], 1]];
  return [[FORE[s], 1]];
}

// ---- rotations as row-major 3x3 at R[o..o+8]
function euler(R, o, pitch, yaw, roll) {
  const cz = cos(yaw), sz = sin(yaw), cy = cos(pitch), sy = sin(pitch), cx = cos(roll), sx = sin(roll);
  R[o] = cz * cy; R[o + 1] = cz * sy * sx - sz * cx; R[o + 2] = cz * sy * cx + sz * sx;
  R[o + 3] = sz * cy; R[o + 4] = sz * sy * sx + cz * cx; R[o + 5] = sz * sy * cx - cz * sx;
  R[o + 6] = -sy; R[o + 7] = cy * sx; R[o + 8] = cy * cx;
}
function angles(R, o) {
  return [asin(max(-1, min(1, -R[o + 6]))), atan2(R[o + 3], R[o]), atan2(R[o + 7], R[o + 8])];
}
// out = A * Bm
function mul(out, o, A, a, Bm, b) {
  for (let r = 0; r < 9; r += 3) {
    const x = A[a + r], y = A[a + r + 1], z = A[a + r + 2];
    out[o + r] = x * Bm[b] + y * Bm[b + 3] + z * Bm[b + 6];
    out[o + r + 1] = x * Bm[b + 1] + y * Bm[b + 4] + z * Bm[b + 7];
    out[o + r + 2] = x * Bm[b + 2] + y * Bm[b + 5] + z * Bm[b + 8];
  }
}
// The least turn that takes unit vector a onto unit vector b.
function between(R, o, ax, ay, az, bx, by, bz) {
  let c = ax * bx + ay * by + az * bz;
  let x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx;
  if (c < -0.9999) {
    // Half a turn about any axis square to a.
    if (abs(ax) < 0.9) { x = 0; y = az; z = -ay; } else { x = -az; y = 0; z = ax; }
    const l = sqrt(x * x + y * y + z * z); x /= l; y /= l; z /= l;
    R[o] = 2 * x * x - 1; R[o + 1] = 2 * x * y; R[o + 2] = 2 * x * z;
    R[o + 3] = 2 * x * y; R[o + 4] = 2 * y * y - 1; R[o + 5] = 2 * y * z;
    R[o + 6] = 2 * x * z; R[o + 7] = 2 * y * z; R[o + 8] = 2 * z * z - 1;
    return;
  }
  const k = 1 / (1 + c);
  R[o] = c + x * x * k; R[o + 1] = x * y * k - z; R[o + 2] = x * z * k + y;
  R[o + 3] = x * y * k + z; R[o + 4] = c + y * y * k; R[o + 5] = y * z * k - x;
  R[o + 6] = x * z * k - y; R[o + 7] = y * z * k + x; R[o + 8] = c + z * z * k;
}
// Halfway between two rotations, near enough for a neck.
function halfway(out, o, A, a, Bm, b) {
  let x = A[a] + Bm[b], y = A[a + 3] + Bm[b + 3], z = A[a + 6] + Bm[b + 6];
  let l = 1 / (sqrt(x * x + y * y + z * z) || 1); x *= l; y *= l; z *= l;
  let u = A[a + 2] + Bm[b + 2], v = A[a + 5] + Bm[b + 5], w = A[a + 8] + Bm[b + 8];
  const d = u * x + v * y + w * z; u -= d * x; v -= d * y; w -= d * z;
  l = 1 / (sqrt(u * u + v * v + w * w) || 1); u *= l; v *= l; w *= l;
  out[o] = x; out[o + 3] = y; out[o + 6] = z;
  out[o + 2] = u; out[o + 5] = v; out[o + 8] = w;
  out[o + 1] = v * z - w * y; out[o + 4] = w * x - u * z; out[o + 7] = u * y - v * x;
}

// ---- one body's measurements
// rest: 3 numbers per source joint; names: the source joints.
export function createBody(rest, names) {
  const at = (n) => { const i = names.indexOf(n) * 3; return [rest[i], rest[i + 1], rest[i + 2]]; };
  const J = new Float64Array(NB * 3);
  SRC.forEach((n, i) => J.set(at(n), i * 3));
  const dist = (a, b) => hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const unit = (a, b) => { const l = dist(a, b); return [(b[0] - a[0]) / l, (b[1] - a[1]) / l, (b[2] - a[2]) / l]; };
  const j = (i) => [J[i * 3], J[i * 3 + 1], J[i * 3 + 2]];
  const sides = [0, 1].map((s) => {
    const sh = j(ARM[s]), el = j(FORE[s]), wr = at(WRIST[s]), fg = at(MID[s]);
    const hip = j(THIGH[s]), kn = j(SHIN[s]), an = j(FOOT[s]);
    return { sg: s ? -1 : 1, sh, el, wr, fg, hip, kn, an,
      a1: dist(sh, el), a2: dist(el, wr), l1: dist(hip, kn), l2: dist(kn, an),
      da1: unit(sh, el), da2: unit(el, wr), dl1: unit(hip, kn), dl2: unit(kn, an) };
  });
  const hip = J[2];
  return { J, sides, hip, k: hip / 1.05, ankle: sides[0].an[2], arm: sides[0].a1 + sides[0].a2, leg: sides[0].l1 + sides[0].l2, src: names };
}

// ---- solving
// Scratch shared by every solve: rotations and joint positions.
const R = new Float64Array(NB * 9), W = new Float64Array(NB * 3), T = new Float64Array(27), IK = new Float64Array(6);
export const solved = { R, W };

function place(J, b, p) {
  const o = b * 3, q = p * 3, r = p * 9;
  const x = J[o] - J[q], y = J[o + 1] - J[q + 1], z = J[o + 2] - J[q + 2];
  W[o] = W[q] + R[r] * x + R[r + 1] * y + R[r + 2] * z;
  W[o + 1] = W[q + 1] + R[r + 3] * x + R[r + 4] * y + R[r + 5] * z;
  W[o + 2] = W[q + 2] + R[r + 6] * x + R[r + 7] * y + R[r + 8] * z;
}
function aim(b, p, d, tx, ty, tz) {
  const r = p * 9, o = b * 3;
  const ax = R[r] * d[0] + R[r + 1] * d[1] + R[r + 2] * d[2], ay = R[r + 3] * d[0] + R[r + 4] * d[1] + R[r + 5] * d[2], az = R[r + 6] * d[0] + R[r + 7] * d[1] + R[r + 8] * d[2];
  let bx = tx - W[o], by = ty - W[o + 1], bz = tz - W[o + 2];
  const l = 1 / (sqrt(bx * bx + by * by + bz * bz) || 1); bx *= l; by *= l; bz *= l;
  between(T, 0, ax, ay, az, bx, by, bz);
  mul(R, b * 9, T, 0, R, r);
}
// Two-bone reach from joint b toward t, bending toward pole.
function reach(b, tx, ty, tz, l1, l2, px, py, pz) {
  const o = b * 3, ax = W[o], ay = W[o + 1], az = W[o + 2];
  let dx = tx - ax, dy = ty - ay, dz = tz - az, len = sqrt(dx * dx + dy * dy + dz * dz);
  if (len < 1e-5) { dx = 0; dy = 0; dz = -1; len = 0.05; } else { dx /= len; dy /= len; dz /= len; }
  len = min(max(len, max(0.05, abs(l1 - l2) + 0.02)), (l1 + l2) * 0.995);
  const x = (l1 * l1 - l2 * l2 + len * len) / (2 * len), r = sqrt(max(0, l1 * l1 - x * x));
  let d = px * dx + py * dy + pz * dz;
  px -= d * dx; py -= d * dy; pz -= d * dz;
  let pl = sqrt(px * px + py * py + pz * pz);
  if (pl < 1e-4) { px = dz; py = 0; pz = -dx; pl = sqrt(px * px + pz * pz) || 1; }
  px /= pl; py /= pl; pz /= pl;
  IK[0] = ax + dx * x + px * r; IK[1] = ay + dy * x + py * r; IK[2] = az + dz * x + pz * r;
  IK[3] = ax + dx * len; IK[4] = ay + dy * len; IK[5] = az + dz * len;
}

// Poses `body` into the shared scratch. `ends` (12 numbers) receives the
// wrists and ankles.
export function solve(body, P, ends = null) {
  const J = body.J, pitch = P[PITCH], twist = P[TWIST], roll = P[ROLL];
  W[0] = P[PX]; W[1] = P[PY]; W[2] = P[PZ];
  euler(R, 0, pitch * 0.35, twist * 0.2, roll);
  place(J, 1, 0); euler(R, 9, pitch * 0.6, twist * 0.6, roll);
  place(J, 2, 1); euler(R, 18, pitch, twist, roll);
  euler(R, 36, P[HPITCH] + pitch * 0.35, P[HYAW] + twist * 0.6, 0);
  place(J, 3, 2); halfway(R, 27, R, 18, R, 36);
  place(J, 4, 3);
  const c0 = R[18], c1 = R[19], c2 = R[20], c3 = R[21], c4 = R[22], c5 = R[23], c6 = R[24], c7 = R[25], c8 = R[26];
  for (let s = 0; s < 2; s++) {
    const S = body.sides[s], sg = S.sg, h = HAND[s], e = ELBOW[s];
    // Target in the chest's frame.
    const rx = S.sh[0] - J[6], ry = S.sh[1] - J[7], rz = S.sh[2] - J[8];
    const sh0 = W[8] + c6 * rx + c7 * ry + c8 * rz;
    const x = rx + P[h], y = ry + P[h + 1] * sg, z = rz + P[h + 2];
    const tx = W[6] + c0 * x + c1 * y + c2 * z, ty = W[7] + c3 * x + c4 * y + c5 * z, tz = W[8] + c6 * x + c7 * y + c8 * z;
    place(J, CLAV[s], 2);
    const raise = max(0, min(1, (tz - sh0) / 0.4));
    euler(T, 9, 0, 0, sg * raise * 0.3);
    mul(R, CLAV[s] * 9, R, 18, T, 9);
    place(J, ARM[s], CLAV[s]);
    const ex = P[e], ey = P[e + 1] * sg, ez = P[e + 2];
    reach(ARM[s], tx, ty, tz, S.a1, S.a2, c0 * ex + c1 * ey + c2 * ez, c3 * ex + c4 * ey + c5 * ez, c6 * ex + c7 * ey + c8 * ez);
    aim(ARM[s], CLAV[s], S.da1, IK[0], IK[1], IK[2]);
    place(J, FORE[s], ARM[s]);
    aim(FORE[s], ARM[s], S.da2, IK[3], IK[4], IK[5]);
    if (ends) { ends[s * 3] = IK[3]; ends[s * 3 + 1] = IK[4]; ends[s * 3 + 2] = IK[5]; }

    const f = FEET[s], n = KNEE[s];
    place(J, THIGH[s], 0);
    reach(THIGH[s], P[f], P[f + 1], P[f + 2], S.l1, S.l2, P[n], P[n + 1] * sg, P[n + 2]);
    aim(THIGH[s], 0, S.dl1, IK[0], IK[1], IK[2]);
    place(J, SHIN[s], THIGH[s]);
    aim(SHIN[s], THIGH[s], S.dl2, IK[3], IK[4], IK[5]);
    place(J, FOOT[s], SHIN[s]);
    euler(R, FOOT[s] * 9, P[FPITCH[s]], P[FYAW[s]], 0);
    if (ends) { ends[6 + s * 3] = IK[3]; ends[7 + s * 3] = IK[4]; ends[8 + s * 3] = IK[5]; }
  }
}

// Skinning matrices of the last solve, in model space, 12 numbers a bone.
export function skinInto(body, out, o = 0) {
  const J = body.J;
  for (let b = 0; b < 17; b++) {
    const r = b * 9, q = b * 3, m = o + b * 12;
    for (let i = 0; i < 3; i++) {
      const a = R[r + i * 3], c = R[r + i * 3 + 1], d = R[r + i * 3 + 2];
      out[m + i * 4] = a; out[m + i * 4 + 1] = c; out[m + i * 4 + 2] = d;
      out[m + i * 4 + 3] = W[q + i] - (a * J[q] + c * J[q + 1] + d * J[q + 2]);
    }
  }
}

// The same carried into the world: turned by (c, s), scaled by k, set at (x, y, z).
export function worldInto(body, out, o, x, y, z, c, s, k) {
  const J = body.J, ck = c * k, sk = s * k;
  for (let b = 0; b < 17; b++) {
    const r = b * 9, q = b * 3, m = o + b * 12, jx = J[q], jy = J[q + 1], jz = J[q + 2];
    const r0 = R[r], r1 = R[r + 1], r2 = R[r + 2], r3 = R[r + 3], r4 = R[r + 4], r5 = R[r + 5], r6 = R[r + 6], r7 = R[r + 7], r8 = R[r + 8];
    const tx = W[q] - (r0 * jx + r1 * jy + r2 * jz), ty = W[q + 1] - (r3 * jx + r4 * jy + r5 * jz), tz = W[q + 2] - (r6 * jx + r7 * jy + r8 * jz);
    out[m] = ck * r0 - sk * r3; out[m + 1] = ck * r1 - sk * r4; out[m + 2] = ck * r2 - sk * r5; out[m + 3] = x + ck * tx - sk * ty;
    out[m + 4] = sk * r0 + ck * r3; out[m + 5] = sk * r1 + ck * r4; out[m + 6] = sk * r2 + ck * r5; out[m + 7] = y + sk * tx + ck * ty;
    out[m + 8] = k * r6; out[m + 9] = k * r7; out[m + 10] = k * r8; out[m + 11] = z + k * tz;
  }
}

// out = A * Bm for 3x4 matrices.
export function chain(out, o, A, a, Bm, b) {
  for (let r = 0; r < 12; r += 4) {
    const x = A[a + r], y = A[a + r + 1], z = A[a + r + 2], w = A[a + r + 3];
    out[o + r] = x * Bm[b] + y * Bm[b + 4] + z * Bm[b + 8];
    out[o + r + 1] = x * Bm[b + 1] + y * Bm[b + 5] + z * Bm[b + 9];
    out[o + r + 2] = x * Bm[b + 2] + y * Bm[b + 6] + z * Bm[b + 10];
    out[o + r + 3] = x * Bm[b + 3] + y * Bm[b + 7] + z * Bm[b + 11] + w;
  }
}
// Inverse of a rigid 3x4.
export function invert(A, a) {
  const out = new Float64Array(12);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) out[r * 4 + c] = A[a + c * 4 + r];
    out[r * 4 + 3] = -(out[r * 4] * A[a + 3] + out[r * 4 + 1] * A[a + 7] + out[r * 4 + 2] * A[a + 11]);
  }
  return out;
}

// ---- reading a pose back out of baked matrices
// mats: 12 numbers per source joint from `base`.
export function recover(body, mats, base) {
  const idx = (n) => (base + body.src.indexOf(n)) * 12;
  const rot = (n) => { const m = idx(n); return [0, 1, 2, 4, 5, 6, 8, 9, 10].map((i) => mats[m + i]); };
  const apply = (n, p) => { const m = idx(n); return [0, 4, 8].map((r) => mats[m + r] * p[0] + mats[m + r + 1] * p[1] + mats[m + r + 2] * p[2] + mats[m + r + 3]); };
  const back = (Rm, v) => [0, 1, 2].map((c) => Rm[c] * v[0] + Rm[3 + c] * v[1] + Rm[6 + c] * v[2]);
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const j = (i) => [body.J[i * 3], body.J[i * 3 + 1], body.J[i * 3 + 2]];
  const pole = (a, m, e, fallback) => {
    const d = sub(e, a), l = hypot(...d) || 1, v = sub(m, a), t = (v[0] * d[0] + v[1] * d[1] + v[2] * d[2]) / (l * l);
    const p = [v[0] - d[0] * t, v[1] - d[1] * t, v[2] - d[2] * t], pl = hypot(...p);
    return pl < 0.01 ? fallback : p.map((q) => q / pl);
  };
  const P = newPose();
  P.set(apply("pelvis", j(0)), 0);
  const C = rot("spine_03"), [pitch, twist, roll] = angles(C, 0);
  P[PITCH] = pitch; P[TWIST] = twist; P[ROLL] = roll;
  const [hp, hy] = angles(rot("head"), 0);
  P[HPITCH] = hp - pitch * 0.35; P[HYAW] = hy - twist * 0.6;
  const chest = apply("spine_03", j(2));
  ["l", "r"].forEach((n, s) => {
    const S = body.sides[s], sg = S.sg;
    const sh = apply(`upperarm_${n}`, S.sh), el = apply(`lowerarm_${n}`, S.el), wr = apply(WRIST[s], S.wr);
    const rel = back(C, sub(wr, chest));
    P.set([rel[0] + body.J[6] - S.sh[0], (rel[1] + body.J[7] - S.sh[1]) * sg, rel[2] + body.J[8] - S.sh[2]], HAND[s]);
    const e = back(C, pole(sh, el, wr, [-1, 0.4 * sg, -0.3]));
    P.set([e[0], e[1] * sg, e[2]], ELBOW[s]);
    const hip = apply(`thigh_${n}`, S.hip), kn = apply(`calf_${n}`, S.kn), an = apply(`foot_${n}`, S.an);
    P.set(an, FEET[s]);
    const q = pole(hip, kn, an, [1, 0.15 * sg, 0]);
    P.set([q[0], q[1] * sg, q[2]], KNEE[s]);
    const [fp, fy] = angles(rot(`foot_${n}`), 0);
    P[FPITCH[s]] = fp; P[FYAW[s]] = fy;
    // Poses baked without a foot of their own crossed the right leg over.
    if (s && P[PZ] > body.hip * 0.9 && an[1] > 0) {
      P[FEET[1] + 1] = -(abs(S.hip[1]) + 0.03);
      P[FEET[1]] -= 0.04;
      P.set([1, 0.15, 0], KNEE[1]);
    }
  });
  // Standing people carry their weight on nearly straight legs.
  if (P[PZ] > body.hip * 0.95 && P[PITCH] < 0.3) {
    let room = 0.03;
    for (let s = 0; s < 2; s++) {
      const S = body.sides[s], f = FEET[s];
      const dx = P[f] - (P[PX] + S.hip[0] - body.J[0]), dy = P[f + 1] - (P[PY] + S.hip[1] - body.J[1]);
      const L = (S.l1 + S.l2) * 0.985, up = sqrt(max(0, L * L - dx * dx - dy * dy));
      room = min(room, P[f + 2] + up - (P[PZ] + S.hip[2] - body.J[2]));
    }
    P[PZ] += max(0, room);
  }
  return P;
}

// ---- making poses
// A hand target given in model space, as the chest-frame offset the pose wants.
const HR = new Float64Array(27), HW = new Float64Array(9);
function chestOf(body, P) {
  const J = body.J, pitch = P[PITCH], twist = P[TWIST], roll = P[ROLL];
  euler(HR, 0, pitch * 0.35, twist * 0.2, roll); euler(HR, 9, pitch * 0.6, twist * 0.6, roll); euler(HR, 18, pitch, twist, roll);
  HW[0] = P[PX]; HW[1] = P[PY]; HW[2] = P[PZ];
  for (let b = 1; b < 3; b++) {
    const o = b * 3, q = o - 3, r = (b - 1) * 9, x = J[o] - J[q], y = J[o + 1] - J[q + 1], z = J[o + 2] - J[q + 2];
    for (let i = 0; i < 3; i++) HW[o + i] = HW[q + i] + HR[r + i * 3] * x + HR[r + i * 3 + 1] * y + HR[r + i * 3 + 2] * z;
  }
}
export function handAt(body, P, s, x, y, z) {
  chestOf(body, P);
  const S = body.sides[s], J = body.J, dx = x - HW[6], dy = y - HW[7], dz = z - HW[8], h = HAND[s];
  P[h] = HR[18] * dx + HR[21] * dy + HR[24] * dz + J[6] - S.sh[0];
  P[h + 1] = (HR[19] * dx + HR[22] * dy + HR[25] * dz + J[7] - S.sh[1]) * S.sg;
  P[h + 2] = HR[20] * dx + HR[23] * dy + HR[26] * dz + J[8] - S.sh[2];
}
export function handFrom(body, P, s, out) {
  chestOf(body, P);
  const S = body.sides[s], J = body.J, h = HAND[s];
  const x = S.sh[0] - J[6] + P[h], y = S.sh[1] - J[7] + P[h + 1] * S.sg, z = S.sh[2] - J[8] + P[h + 2];
  for (let i = 0; i < 3; i++) out[i] = HW[6 + i] + HR[18 + i * 3] * x + HR[19 + i * 3] * y + HR[20 + i * 3] * z;
  return out;
}

export function mixPose(out, a, b, t) {
  for (let i = 0; i < POSE; i++) out[i] = a[i] + (b[i] - a[i]) * t;
  return out;
}
export function mixPart(out, b, i, n, t) {
  for (let k = i; k < i + n; k++) out[k] += (b[k] - out[k]) * t;
}

// The model-to-world transform as a 3x4.
export function frameInto(out, x, y, z, c, s, k) {
  out[0] = c * k; out[1] = -s * k; out[2] = 0; out[3] = x;
  out[4] = s * k; out[5] = c * k; out[6] = 0; out[7] = y;
  out[8] = 0; out[9] = 0; out[10] = k; out[11] = z;
  return out;
}
