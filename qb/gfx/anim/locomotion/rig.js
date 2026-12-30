// The 28-bone skeleton of the characters drop. Rig space: yards, +Y up,
// +Z forward, +X to the player's left. The rest pose has identity rotations.
import { qmul, qinvmul, qrotV, qfromtoV } from "./math.js";
import { hypot3, hypotInto } from "./hypot.js";

export const BONES = ["root", "pelvis", "spine_01", "spine_02", "spine_03", "neck_01", "head",
  "clavicle_l", "upperarm_l", "lowerarm_l", "hand_l", "fingers_l", "thigh_l", "calf_l", "foot_l", "ball_l", "pad_l",
  "clavicle_r", "upperarm_r", "lowerarm_r", "hand_r", "fingers_r", "thigh_r", "calf_r", "foot_r", "ball_r", "pad_r", "socket_ball"];
export const NB = BONES.length;
export const B = Object.fromEntries(BONES.map((n, i) => [n, i]));
export const PARENT = Int8Array.from([-1, 0, 1, 2, 3, 4, 5, 4, 7, 8, 9, 10, 1, 12, 13, 14, 7, 4, 17, 18, 19, 20, 1, 22, 23, 24, 17, 20]);
export const UPPER = Uint8Array.from(BONES.map((n) => (/spine_03|neck|head|clavicle|arm|hand|fingers|pad|socket/.test(n) ? 1 : 0)));
export const mirrorOf = (i) => {
  const n = BONES[i];
  return n.endsWith("_l") ? B[n.slice(0, -2) + "_r"] : n.endsWith("_r") ? B[n.slice(0, -2) + "_l"] : i;
};

const len3 = (a, i) => hypot3(a[i], a[i + 1], a[i + 2]);

// rest: Float32Array(NB*3) of parent-relative offsets.
export function makeRig(rest) {
  rest = Float32Array.from(rest);
  const world = new Float32Array(NB * 3);
  for (let i = 1; i < NB; i++) for (let k = 0; k < 3; k++) world[i * 3 + k] = world[PARENT[i] * 3 + k] + rest[i * 3 + k];
  const legs = ["l", "r"].map((s) => {
    const th = B[`thigh_${s}`], ca = B[`calf_${s}`], ft = B[`foot_${s}`], ba = B[`ball_${s}`];
    const l1 = len3(rest, ca * 3), l2 = len3(rest, ft * 3);
    return { th, ca, ft, ba, l1, l2, reach: l1 + l2, ankleH: world[ft * 3 + 1], ballH: world[ba * 3 + 1] };
  });
  const arms = ["l", "r"].map((s) => ({ cl: B[`clavicle_${s}`], up: B[`upperarm_${s}`], lo: B[`lowerarm_${s}`], ha: B[`hand_${s}`], fi: B[`fingers_${s}`], pad: B[`pad_${s}`] }));
  return { rest, world, legs, arms };
}

export function makePose() {
  const q = new Float32Array(NB * 4);
  for (let i = 0; i < NB; i++) q[i * 4 + 3] = 1;
  return { q, p: new Float32Array(3), c: new Float32Array(2) };
}
export const makeFK = () => ({ gq: new Float32Array(NB * 4), gp: new Float32Array(NB * 3) });

const f32 = Math.fround;
// Bones i0 up to i1, each placed from its parent.
function chainAll(rig, q, fk, i0, i1) {
  const r = rig.rest, gq = fk.gq, gp = fk.gp;
  for (let i = i0; i < i1; i++) {
    const par = PARENT[i], o = i * 3, po = par * 3, b = i * 4, a = par * 4;
    const ax = gq[a], ay = gq[a + 1], az = gq[a + 2], aw = gq[a + 3];
    const bx = q[b], by = q[b + 1], bz = q[b + 2], bw = q[b + 3];
    gq[b] = aw * bx + ax * bw + ay * bz - az * by;
    gq[b + 1] = aw * by - ax * bz + ay * bw + az * bx;
    gq[b + 2] = aw * bz + ax * by - ay * bx + az * bw;
    gq[b + 3] = aw * bw - ax * bx - ay * by - az * bz;
    const x = r[o], y = r[o + 1], z = r[o + 2];
    const tx = 2 * (ay * z - az * y), ty = 2 * (az * x - ax * z), tz = 2 * (ax * y - ay * x);
    gp[o] = f32(x + aw * tx + ay * tz - az * ty) + gp[po];
    gp[o + 1] = f32(y + aw * ty + az * tx - ax * tz) + gp[po + 1];
    gp[o + 2] = f32(z + aw * tz + ax * ty - ay * tx) + gp[po + 2];
  }
}
const chain = (rig, q, fk, i) => chainAll(rig, q, fk, i, i + 1);
export { chainAll as forwardBones };
// Forward kinematics of a whole pose.
export function forward(rig, pose, fk) {
  const gq = fk.gq, gp = fk.gp;
  gq[0] = gq[1] = gq[2] = 0; gq[3] = 1; gp[0] = gp[1] = gp[2] = 0;
  gq[4] = pose.q[4]; gq[5] = pose.q[5]; gq[6] = pose.q[6]; gq[7] = pose.q[7];
  gp[3] = pose.p[0]; gp[4] = pose.p[1]; gp[5] = pose.p[2];
  chainAll(rig, pose.q, fk, 2, NB);
  return fk;
}
export function forwardLegs(rig, pose, fk) {
  const gq = fk.gq, gp = fk.gp;
  gq[4] = pose.q[4]; gq[5] = pose.q[5]; gq[6] = pose.q[6]; gq[7] = pose.q[7];
  gp[3] = pose.p[0]; gp[4] = pose.p[1]; gp[5] = pose.p[2];
  chainAll(rig, pose.q, fk, 12, 16);
  chainAll(rig, pose.q, fk, 22, 26);
  return fk;
}
export { chain as forwardBone };

const t1 = new Float64Array(4), t2 = new Float64Array(4), foot = new Float64Array(4), tv = new Float64Array(3);
const hv = new Float64Array(4), AHEAD = Float64Array.of(0, 0, 1);
const legIn = new Float64Array(4), old = new Float64Array(3), now = new Float64Array(3), to = new Float64Array(3);

// Two-bone IK that moves the ankle of `leg` to (tx, ty, tz), keeps the
// bend plane of the animated pose (turning it by `twist` radians about Y)
// and keeps the foot's orientation `fq` (defaults to the current one).
// With `bend` [x, y, z, w] the knee bends toward that rig-space point by w.
export function solveLeg(rig, pose, fk, leg, tx, ty, tz, twist = 0, fq = null, bend = null) {
  legIn[0] = tx; legIn[1] = ty; legIn[2] = tz; legIn[3] = twist || 0;
  solveNow(rig, pose, fk, leg, fq, bend);
}
// solveLeg() toward the point at T[ti], with no twist.
export function solveLegAt(rig, pose, fk, leg, T, ti, fq = null, bend = null) {
  legIn[0] = T[ti]; legIn[1] = T[ti + 1]; legIn[2] = T[ti + 2]; legIn[3] = 0;
  solveNow(rig, pose, fk, leg, fq, bend);
}
function solveNow(rig, pose, fk, leg, fq, bend) {
  const tx = legIn[0], ty = legIn[1], tz = legIn[2], twist = legIn[3];
  const th = leg.th, ca = leg.ca, ft = leg.ft, ba = leg.ba, l1 = leg.l1, l2 = leg.l2, gp = fk.gp, gq = fk.gq;
  const hx = gp[th * 3], hy = gp[th * 3 + 1], hz = gp[th * 3 + 2];
  const kx = gp[ca * 3], ky = gp[ca * 3 + 1], kz = gp[ca * 3 + 2];
  const ax = gp[ft * 3], ay = gp[ft * 3 + 1], az = gp[ft * 3 + 2];
  if (fq) { foot[0] = fq[0]; foot[1] = fq[1]; foot[2] = fq[2]; foot[3] = fq[3]; } else for (let k = 0; k < 4; k++) foot[k] = gq[ft * 4 + k];
  // Old hip->ankle.
  let ox = ax - hx, oy = ay - hy, oz = az - hz;
  hv[0] = ox; hv[1] = oy; hv[2] = oz; hypotInto(hv, 0, hv, 3);
  const od = hv[3] || 1e-6;
  ox /= od; oy /= od; oz /= od;
  // Pole: knee's offset from that line, steadied by the thigh's own forward.
  qrotV(tv, 0, gq, th * 4, AHEAD);
  let px = kx - hx, py = ky - hy, pz = kz - hz;
  let d = px * ox + py * oy + pz * oz;
  px -= ox * d; py -= oy * d; pz -= oz * d;
  const mix = 0.06;
  px += tv[0] * mix; py += tv[1] * mix; pz += tv[2] * mix;
  d = px * ox + py * oy + pz * oz;
  px -= ox * d; py -= oy * d; pz -= oz * d;
  hv[0] = px; hv[1] = py; hv[2] = pz; hypotInto(hv, 0, hv, 3);
  let l = hv[3] || 1;
  px /= l; py /= l; pz /= l;
  // New direction.
  let nx = tx - hx, ny = ty - hy, nz = tz - hz;
  hv[0] = nx; hv[1] = ny; hv[2] = nz; hypotInto(hv, 0, hv, 3);
  let nd = hv[3] || 1e-6;
  nx /= nd; ny /= nd; nz /= nd;
  // Soft limit so the knee never snaps straight.
  const max = (l1 + l2) * 0.995, soft = Math.max(max - 0.03, Math.min(od, max - 0.004));
  if (nd > soft) { const span = max - soft; nd = soft + span * (1 - Math.exp(-(nd - soft) / span)); }
  nd = Math.max(nd, 0.2);
  old[0] = ox; old[1] = oy; old[2] = oz; now[0] = nx; now[1] = ny; now[2] = nz;
  qfromtoV(t1, 0, old, now);
  tv[0] = px; tv[1] = py; tv[2] = pz;
  qrotV(tv, 0, t1, 0, tv);
  let qx = tv[0], qy = tv[1], qz = tv[2];
  if (twist) {
    const c = Math.cos(twist), s = Math.sin(twist), x = qx * c + qz * s;
    qz = -qx * s + qz * c; qx = x;
  }
  d = qx * nx + qy * ny + qz * nz;
  qx -= nx * d; qy -= ny * d; qz -= nz * d;
  hv[0] = qx; hv[1] = qy; hv[2] = qz; hypotInto(hv, 0, hv, 3);
  l = hv[3] || 1;
  qx /= l; qy /= l; qz /= l;
  if (bend && bend[3] > 0) {
    let bx = bend[0] - hx, by = bend[1] - hy, bz = bend[2] - hz;
    d = bx * nx + by * ny + bz * nz;
    bx -= nx * d; by -= ny * d; bz -= nz * d;
    hv[0] = bx; hv[1] = by; hv[2] = bz; hypotInto(hv, 0, hv, 3);
    l = hv[3];
    if (l > 1e-3) {
      const w = bend[3] * Math.min(1, l / 0.08);
      bx = qx + (bx / l - qx) * w; by = qy + (by / l - qy) * w; bz = qz + (bz / l - qz) * w;
      hv[0] = bx; hv[1] = by; hv[2] = bz; hypotInto(hv, 0, hv, 3);
      l = hv[3];
      if (l > 1e-3) { qx = bx / l; qy = by / l; qz = bz / l; }
    }
  }
  const along = (l1 * l1 - l2 * l2 + nd * nd) / (2 * nd), out = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  const mx = hx + nx * along + qx * out, my = hy + ny * along + qy * out, mz = hz + nz * along + qz * out;
  const ex = hx + nx * nd, ey = hy + ny * nd, ez = hz + nz * nd;
  // Thigh: carry over by the swing, then aim.
  qmul(t2, 0, t1, 0, gq, th * 4);
  to[0] = (mx - hx) / l1; to[1] = (my - hy) / l1; to[2] = (mz - hz) / l1;
  aim(rig, ca);
  qinvmul(pose.q, th * 4, gq, 4, t2, 0);
  chainAll(rig, pose.q, fk, th, th + 1);
  qmul(t2, 0, t1, 0, gq, ca * 4);
  to[0] = (ex - mx) / l2; to[1] = (ey - my) / l2; to[2] = (ez - mz) / l2;
  aim(rig, ft);
  qinvmul(pose.q, ca * 4, gq, th * 4, t2, 0);
  chainAll(rig, pose.q, fk, ca, ca + 1);
  qinvmul(pose.q, ft * 4, gq, ca * 4, foot, 0);
  chainAll(rig, pose.q, fk, ft, ba + 1);
}
const ta = new Float64Array(4), tb = new Float64Array(3);
// Turns t2 so that `child` lies along `to`.
function aim(rig, child) {
  const r = rig.rest, o = child * 3;
  hypotInto(r, o, hv, 0);
  const l = 1 / hv[0];
  tb[0] = r[o] * l; tb[1] = r[o + 1] * l; tb[2] = r[o + 2] * l;
  qrotV(tb, 0, t2, 0, tb);
  qfromtoV(ta, 0, tb, to);
  qmul(t2, 0, ta, 0, t2, 0);
}

// Rotates bone i by the rig-space rotation R.
export function rotateGlobal(pose, fk, i, R) {
  const par = PARENT[i];
  qinvmul(t2, 0, fk.gq, par * 4, R, 0);
  qmul(t2, 0, t2, 0, fk.gq, par * 4);
  qmul(pose.q, i * 4, t2, 0, pose.q, i * 4);
}
