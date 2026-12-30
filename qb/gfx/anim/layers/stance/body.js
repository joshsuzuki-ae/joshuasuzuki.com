// Builds a whole-body pose from a short description: where the hips ride,
// how the trunk leans and turns, where the head looks, and where feet and
// hands go. Everything is in rig space (+X left, +Y up, +Z forward) and
// works on flat arrays, so posing a player allocates nothing.
import { clamp, wrap, qmul, qinvmul, qrot, qnlerp, qaxis, qbasisV, qaxisV, qfromtoV, qrotV, load3 } from "../../locomotion/math.js";
import { NB, PARENT, forward, forwardBone, forwardBones } from "../../locomotion/rig.js";
import { hypot2 } from "../../locomotion/hypot.js";

// ---- Layout of a description.
// Trunk.
export const PX = 0, PY = 1, PZ = 2; // pelvis
export const YAW = 3, TWIST = 4; // hips' turn and the chest's over them, +left
export const LEAN = 5; // angle of the line from hips to shoulders off upright
export const ARCH = 6; // extra rounding of the upper back
export const SIDE = 7; // sideways lean of the trunk, +left
export const ROLL = 8; // hips' roll, + drops the left hip
export const LOOK = 9, NOD = 10, TILT = 11; // head against the chest: +left, +down, +left
export const SHRUG = 12, REACH = 13; // collarbones up and forward
export const SINK = 14; // how far the hips may drop to keep a foot down
export const DROP = 15; // hips lowered by this much besides
// Each foot.
export const F0 = 16, FN = 8;
export const FX = 0, FZ = 1; // where the ankle stands with the foot flat
export const LIFT = 2, FYAW = 3, HEEL = 4; // off the turf, turn +left, heel raised
export const TOE = 5; // share of the heel's pitch the toes take
export const KNEE = 6; // knees turned out
export const DOWN = 7; // how firmly it is planted
// Each arm. In a plan the palm is measured from the shoulder and every
// direction lies in the frame the chest faces; placeArms() turns that into
// the rig space arm() takes.
export const A0 = 32, AN = 16;
export const HX = 0; // middle of the palm
export const EX = 3; // way the elbow points
export const DX = 6, NX = 9; // fingers and palm
export const GRIP = 12; // 0 hand follows the forearm, 1 as given
export const CURL = 13;
export const PIN = 14; // how firmly the hand holds its spot on the turf
export const SIZE = A0 + 2 * AN;

export const newSpec = () => new Float64Array(SIZE);
// ---- Scratch.
const q1 = new Float64Array(4), q2 = new Float64Array(4), q3 = new Float64Array(4), q4 = new Float64Array(4), q5 = new Float64Array(4);
const v1 = new Float64Array(3), v2 = new Float64Array(3), v3 = new Float64Array(3), v4 = new Float64Array(3);
const sol = new Float64Array(12); // mid, end, hinge, n
const ank = new Float64Array(6), fq = new Float64Array(8), tq = new Float64Array(8);
const ID = Float64Array.of(0, 0, 0, 1);

const DOWN3 = Float64Array.of(0, -1, 0), AHEAD3 = Float64Array.of(0, 0, 1);
function norm3(v, fb = DOWN3) {
  const l = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
  if (l < 1e-7) { v[0] = fb[0]; v[1] = fb[1]; v[2] = fb[2]; return; }
  v[0] /= l; v[1] /= l; v[2] /= l;
}
function perp3(v, n) {
  const nx = n[0], ny = n[1], nz = n[2], d = v[0] * nx + v[1] * ny + v[2] * nz;
  v[0] -= nx * d; v[1] -= ny * d; v[2] -= nz * d;
}
// Rotation with +Y along unit y and +X near the vector at X[xi].
const fX = new Float64Array(3);
function frameQ(o, Y, X, xi) {
  const yx = Y[0], yy = Y[1], yz = Y[2];
  let xx = X[xi], xy = X[xi + 1], xz = X[xi + 2];
  const d = xx * yx + xy * yy + xz * yz;
  xx -= yx * d; xy -= yy * d; xz -= yz * d;
  let l = Math.sqrt(xx * xx + xy * xy + xz * xz);
  if (l < 1e-5) {
    if (Math.abs(yz) < 0.9) { xx = yy; xy = -yx; xz = 0; } else { xx = 0; xy = yz; xz = -yy; }
    l = Math.sqrt(xx * xx + xy * xy + xz * xz) || 1;
  }
  fX[0] = xx / l; fX[1] = xy / l; fX[2] = xz / l;
  qbasisV(o, 0, fX, Y);
}
// Turn, then lean forward, then roll.
export function turnQ(o, oi, yaw, pitch, roll = 0) {
  const cy = Math.cos(yaw / 2), sy = Math.sin(yaw / 2), cp = Math.cos(pitch / 2), sp = Math.sin(pitch / 2), cr = Math.cos(roll / 2), sr = Math.sin(roll / 2);
  // Y * X
  const x = cy * sp, y = sy * cp, z = -sy * sp, w = cy * cp;
  // * Z
  o[oi] = x * cr + y * sr; o[oi + 1] = y * cr - x * sr; o[oi + 2] = z * cr + w * sr; o[oi + 3] = w * cr - z * sr;
}
// turnQ() with its angles laid in `ang`, and with `ang[3]` a twist about
// the leaning spine after them.
const ang = new Float64Array(4);
const aim = (yaw, pitch, roll, twist) => { ang[0] = yaw; ang[1] = pitch; ang[2] = roll; ang[3] = twist; };
function turnNow(o, oi) {
  const yaw = ang[0], pitch = ang[1], roll = ang[2], twist = ang[3];
  const cy = Math.cos(yaw / 2), sy = Math.sin(yaw / 2), cp = Math.cos(pitch / 2), sp = Math.sin(pitch / 2), cr = Math.cos(roll / 2), sr = Math.sin(roll / 2);
  const x = cy * sp, y = sy * cp, z = -sy * sp, w = cy * cp;
  o[oi] = x * cr + y * sr; o[oi + 1] = y * cr - x * sr; o[oi + 2] = z * cr + w * sr; o[oi + 3] = w * cr - z * sr;
  if (twist) {
    const s = Math.sin(twist / 2);
    q5[0] = 0 * s; q5[1] = 1 * s; q5[2] = 0 * s; q5[3] = Math.cos(twist / 2);
    qmul(o, oi, o, oi, q5, 0);
  }
}
function setG(pose, fk, i, q, qi) {
  const g = fk.gq, j = i * 4;
  g[j] = q[qi]; g[j + 1] = q[qi + 1]; g[j + 2] = q[qi + 2]; g[j + 3] = q[qi + 3];
  if (i === 1) { pose.q[4] = q[qi]; pose.q[5] = q[qi + 1]; pose.q[6] = q[qi + 2]; pose.q[7] = q[qi + 3]; }
  else qinvmul(pose.q, j, g, PARENT[i] * 4, q, qi);
}
// Places bone i from its parent and gives it the turn q.
const f32 = Math.fround;
function putG(sk, pose, fk, i, q, qi) {
  const r = sk.rig.rest, gq = fk.gq, gp = fk.gp, o = i * 3, po = PARENT[i] * 3, a = PARENT[i] * 4;
  const ax = gq[a], ay = gq[a + 1], az = gq[a + 2], aw = gq[a + 3], x = r[o], y = r[o + 1], z = r[o + 2];
  const tx = 2 * (ay * z - az * y), ty = 2 * (az * x - ax * z), tz = 2 * (ax * y - ay * x);
  gp[o] = f32(x + aw * tx + ay * tz - az * ty) + gp[po];
  gp[o + 1] = f32(y + aw * ty + az * tx - ax * tz) + gp[po + 1];
  gp[o + 2] = f32(z + aw * tz + ax * ty - ay * tx) + gp[po + 2];
  setG(pose, fk, i, q, qi);
}

// ---- Two bones. Fills sol: mid xyz, end xyz, hinge xyz, n xyz. Takes
// its numbers from `ask`: target, second length, pole, soft, minR.
const ask = new Float64Array(9);
function solve(g, o, L) {
  const sx = g[o], sy = g[o + 1], sz = g[o + 2], l1 = L.lu;
  const tx = ask[0], ty = ask[1], tz = ask[2], l2 = ask[3], px = ask[4], py = ask[5], pz = ask[6], soft = ask[7], minR = ask[8];
  let nx = tx - sx, ny = ty - sy, nz = tz - sz, r = Math.sqrt(nx * nx + ny * ny + nz * nz);
  if (r < 1e-6) { nx = 0; ny = -1; nz = 0; } else { nx /= r; ny /= r; nz /= r; }
  const max = l1 + l2 - 0.001;
  if (soft > 0 && r > max - soft) r = max - soft + soft * (1 - Math.exp((max - soft - r) / soft));
  r = clamp(r, Math.max(Math.abs(l1 - l2) + 0.01, minR), max);
  const d = px * nx + py * ny + pz * nz;
  let bx = px - nx * d, by = py - ny * d, bz = pz - nz * d, l = Math.sqrt(bx * bx + by * by + bz * bz);
  if (l < 1e-5) { bx = 0; by = nz; bz = -ny; l = Math.sqrt(by * by + bz * bz); if (l < 1e-5) { bx = 0; by = 0; bz = 1; l = 1; } }
  bx /= l; by /= l; bz /= l;
  const x = (l1 * l1 - l2 * l2 + r * r) / (2 * r), h = Math.sqrt(Math.max(0, l1 * l1 - x * x));
  sol[0] = sx + nx * x + bx * h; sol[1] = sy + ny * x + by * h; sol[2] = sz + nz * x + bz * h;
  sol[3] = sx + nx * r; sol[4] = sy + ny * r; sol[5] = sz + nz * r;
  sol[6] = by * nz - bz * ny; sol[7] = bz * nx - bx * nz; sol[8] = bx * ny - by * nx;
  sol[9] = nx; sol[10] = ny; sol[11] = nz;
}
// Lays the solved limb on the bones; v4 gets the lower bone's direction.
function limb(sk, pose, fk, L, inv) {
  const g = fk.gp, a = L.a * 3, b = L.b * 3, c = L.c * 3;
  v3[0] = sol[0] - g[a]; v3[1] = sol[1] - g[a + 1]; v3[2] = sol[2] - g[a + 2]; norm3(v3);
  v4[0] = sol[3] - sol[0]; v4[1] = sol[4] - sol[1]; v4[2] = sol[5] - sol[2]; norm3(v4);
  frameQ(q1, v3, sol, 6); qmul(q1, 0, q1, 0, inv, 0); setG(pose, fk, L.a, q1, 0);
  g[b] = sol[0]; g[b + 1] = sol[1]; g[b + 2] = sol[2];
  frameQ(q1, v4, sol, 6); qmul(q1, 0, q1, 0, inv, 4); setG(pose, fk, L.b, q1, 0);
  g[c] = sol[0] + v4[0] * L.ll; g[c + 1] = sol[1] + v4[1] * L.ll; g[c + 2] = sol[2] + v4[2] * L.ll;
}

// ---- What the poser needs to know of a skeleton, measured once.
const SHARE = [0.8, 0.9, 0.98, 1.03];
const known = new WeakMap();
export function bodyOf(sk) {
  let B = known.get(sk);
  if (B) return B;
  const S = sk.sides[0], W = sk.rig.world;
  const sides = sk.sides.map((s) => ({
    leg: Float64Array.from([...s.leg.invU, ...s.leg.invL]), arm: Float64Array.from([...s.arm.invU, ...s.arm.invL]),
    hand: Float64Array.from(s.invHand),
    ids: [s.leg.a, s.leg.b, s.foot, s.arm.a, s.arm.b, s.hand, s.foot, s.toe, s.hand, s.leg.a, s.arm.a],
    chain: [s.leg.a, s.leg.b, s.foot, s.toe, s.arm.a, s.arm.b, s.hand, s.fingers],
  }));
  const stand = W[4];
  B = {
    sk, sides,
    // Sizes against the body the stances were laid out on.
    u: (S.leg.reach + S.ankle) / 1.14,
    w: Math.max(0.7, Math.min(1.5, sk.hip[0] / 0.13)),
    stand, leg: S.leg.reach, arm: S.arm.lu + S.arm.ll, reach: S.arm.reach, palm: S.palmLen,
    hipW: sk.hip[0], shW: sk.shoulder[0], torso: sk.torso,
    // How much broader than a receiver this chest is.
    girth: clamp((sk.chest.half - sk.shoulder[0] * 0.88) / 0.06, 0, 1.5),
    front: sk.chest.front, half: sk.chest.half,
    gain: 1, rest: Math.atan2(sk.shoulder[2] - W[2], sk.shoulder[1] - W[4]),
  };
  known.set(sk, B);
  // Find the gain that makes LEAN the true angle from hips to shoulders.
  const pose = { q: new Float32Array(NB * 4), p: new Float32Array(3), c: new Float32Array(2) }, fk = { gq: new Float32Array(NB * 4), gp: new Float32Array(NB * 3) };
  for (let i = 0; i < NB; i++) pose.q[i * 4 + 3] = 1;
  const s = newSpec(); s[LEAN] = 1;
  for (let k = 0; k < 4; k++) {
    trunk(B, pose, fk, s);
    const g = fk.gp, a = Math.atan2((g[26] + g[56]) / 2 - g[5], (g[25] + g[55]) / 2 - g[4]) - B.rest;
    B.gain /= a;
  }
  return B;
}

// Hips and spine.
function trunk(B, pose, fk, s) {
  const sk = B.sk, g = fk.gp, gq = fk.gq;
  gq[0] = gq[1] = gq[2] = 0; gq[3] = 1; g[0] = g[1] = g[2] = 0;
  pose.p[0] = g[3] = s[PX]; pose.p[1] = g[4] = s[PY] - 0; pose.p[2] = g[5] = s[PZ];
  const lean = s[LEAN] * B.gain, arch = s[ARCH], yaw = s[YAW], tw = s[TWIST], side = -s[SIDE], roll = -s[ROLL];
  // The deeper the fold, the more of it the hips take.
  const deep = clamp((s[LEAN] - 0.5) / 0.9, 0, 1) * 0.12;
  aim(yaw, lean * (SHARE[0] + deep) - arch * 0.5, roll + side * 0.3, 0); turnNow(q2, 0); setG(pose, fk, 1, q2, 0);
  aim(yaw, lean * (SHARE[1] + deep * 0.5) - arch * 0.15, roll * 0.4 + side * 0.7, tw * 0.3); turnNow(q2, 0); putG(sk, pose, fk, 2, q2, 0);
  aim(yaw, lean * SHARE[2] + arch * 0.35, roll * -0.1 + side, tw * 0.65); turnNow(q2, 0); putG(sk, pose, fk, 3, q2, 0);
  aim(yaw, lean * SHARE[3] + arch, roll * -0.4 + side * 1.1, tw); turnNow(q2, 0); putG(sk, pose, fk, 4, q2, 0);
  for (let i = 0; i < 2; i++) {
    const S = sk.sides[i];
    aim(-S.sg * s[REACH], 0, S.sg * s[SHRUG], 0); turnNow(pose.q, S.clav * 4);
    forwardBones(sk.rig, pose.q, fk, S.clav, S.arm.a + 1); forwardBone(sk.rig, pose.q, fk, S.leg.a);
  }
}

// Ankle and foot turns of foot i, into ank, fq, tq.
function footOf(B, s, i) {
  const S = B.sk.sides[i], o = F0 + i * FN, yaw = s[o + FYAW], heel = s[o + HEEL], t = load3(S.toeOff);
  aim(yaw, 0, 0, 0); turnNow(q3, 0); aim(yaw, heel, 0, 0); turnNow(fq, i * 4); aim(yaw, heel * s[o + TOE], 0, 0); turnNow(tq, i * 4);
  qrotV(v1, 0, q3, 0, t); qrotV(v2, 0, fq, i * 4, t);
  // Raised on the toes, the foot turns about the ball of the foot.
  const k = heel > 0 ? 1 : 0;
  ank[i * 3] = s[o + FX] + (v1[0] - v2[0]) * k;
  ank[i * 3 + 1] = S.ankle + s[o + LIFT] + (v1[1] - v2[1]) * k;
  ank[i * 3 + 2] = s[o + FZ] + (v1[2] - v2[2]) * k;
}

// Poses the trunk, head and legs. Arms follow with arm(). Returns how far
// the hips would have to drop for every planted foot to stay down.
export function pose(B, out, fk, s) {
  const sk = B.sk, g = fk.gp;
  footOf(B, s, 0); footOf(B, s, 1);
  trunk(B, out, fk, s);
  let need = 0;
  for (let i = 0; i < 2; i++) {
    const S = sk.sides[i], h = S.leg.a * 3, o = F0 + i * FN, R = S.leg.reach * 0.985;
    const dx = ank[i * 3] - g[h], dz = ank[i * 3 + 2] - g[h + 2], top = ank[i * 3 + 1] + Math.sqrt(Math.max(0.1 * R * R, R * R - dx * dx - dz * dz));
    need = Math.max(need, (g[h + 1] - top) * s[o + DOWN]);
  }
  const drop = Math.max(s[DROP], Math.min(need, s[SINK]));
  if (drop > 0) {
    out.p[1] -= drop;
    for (let i = 1; i <= 22; i++) g[i * 3 + 1] -= drop;
  }
  // Head: turned about the upright, whatever the trunk does.
  const cy = s[YAW] + s[TWIST];
  aim(cy + s[LOOK], s[NOD], -s[TILT] - s[SIDE] * 0.5, 0); turnNow(q3, 0);
  // The neck carries part of the way from chest to head.
  aim(cy + s[LOOK] * 0.45, s[NOD] + (s[LEAN] + s[ARCH] - s[NOD]) * 0.5, -s[TILT] * 0.5 - s[SIDE] * 0.8, 0); turnNow(q4, 0);
  putG(sk, out, fk, 5, q4, 0); putG(sk, out, fk, 6, q3, 0);

  for (let i = 0; i < 2; i++) {
    const S = sk.sides[i], L = S.leg, o = F0 + i * FN, h = L.a * 3;
    // Knees track between the hips and the toes.
    const k = s[YAW] + clamp(wrap(s[o + FYAW] - s[YAW]), -1.2, 1.2) * 0.65 + S.sg * s[o + KNEE], kx = Math.sin(k), kz = Math.cos(k);
    // A leg reaching far ahead or behind bends about the upright's normal
    // to that line, so the knee never flips.
    const ahead = ((ank[i * 3] - g[h]) * kx + (ank[i * 3 + 2] - g[h + 2]) * kz) / L.reach, up = Math.max(0.2, g[h + 1] - ank[i * 3 + 1]) / L.reach;
    ask[0] = ank[i * 3]; ask[1] = ank[i * 3 + 1]; ask[2] = ank[i * 3 + 2]; ask[3] = L.ll; ask[4] = kx * up; ask[5] = 0.1 + Math.max(0, ahead); ask[6] = kz * up; ask[7] = 0.03; ask[8] = 0.2 * B.u;
    solve(g, h, L);
    limb(sk, out, fk, L, B.sides[i].leg);
    setG(out, fk, S.foot, fq, i * 4);
    putG(sk, out, fk, S.toe, tq, i * 4);
    out.c[i] = s[o + DOWN];
  }
  return need;
}

// Turns the arms of plan `rel` into rig space in `abs`, over a posed trunk.
// `pins` holds, per hand, the rig-space spot a pinned hand keeps.
export function placeArms(B, fk, rel, abs, pins = null) {
  const g = fk.gp, a = rel[YAW] + rel[TWIST], c = Math.cos(a), sn = Math.sin(a);
  for (let i = 0; i < 2; i++) {
    const o = A0 + i * AN, h = B.sk.sides[i].arm.a * 3;
    for (let j = 0; j < 12; j += 3) {
      const x = rel[o + j], z = rel[o + j + 2];
      abs[o + j] = x * c + z * sn; abs[o + j + 1] = rel[o + j + 1]; abs[o + j + 2] = z * c - x * sn;
    }
    abs[o] += g[h]; abs[o + 1] += g[h + 1]; abs[o + 2] += g[h + 2];
    const pin = pins ? rel[o + PIN] : 0;
    if (pin > 0) for (let j = 0; j < 3; j++) abs[o + j] += (pins[i * 3 + j] - abs[o + j]) * pin;
    if (abs[o + 1] < 0.06 * B.u) abs[o + 1] = 0.06 * B.u;
    abs[o + GRIP] = rel[o + GRIP]; abs[o + CURL] = rel[o + CURL];
  }
  return abs;
}
// The reverse, for laying out a stance: rig-space arms in `abs` become a plan.
export function liftArms(B, fk, abs, rel) {
  const g = fk.gp, a = rel[YAW] + rel[TWIST], c = Math.cos(a), sn = Math.sin(a);
  for (let i = 0; i < 2; i++) {
    const o = A0 + i * AN, h = B.sk.sides[i].arm.a * 3;
    for (let j = 0; j < 12; j += 3) {
      const x = abs[o + j] - (j ? 0 : g[h]), z = abs[o + j + 2] - (j ? 0 : g[h + 2]);
      rel[o + j] = x * c - z * sn; rel[o + j + 1] = abs[o + j + 1] - (j ? 0 : g[h + 1]); rel[o + j + 2] = z * c + x * sn;
    }
    rel[o + GRIP] = abs[o + GRIP]; rel[o + CURL] = abs[o + CURL]; rel[o + PIN] = abs[o + PIN];
  }
  return rel;
}

// Poses arm i from the description.
export function arm(B, out, fk, s, i) {
  const sk = B.sk, S = sk.sides[i], L = S.arm, g = fk.gp, gq = fk.gq, o = A0 + i * AN, a = L.a * 3, inv = B.sides[i];
  const grip = clamp(s[o + GRIP], 0, 1);
  let tx = s[o + HX], ty = s[o + HX + 1], tz = s[o + HX + 2];
  if (grip > 0) {
    v1[0] = s[o + DX]; v1[1] = s[o + DX + 1]; v1[2] = s[o + DX + 2]; norm3(v1);
    frameQ(q3, v1, s, o + NX);
    qmul(q3, 0, q3, 0, inv.hand, 0);
  }
  // Solve to the palm, then back the wrist off along the given hand.
  // The elbow's way, steadied toward down and back where the given one
  // runs along the arm.
  v4[0] = s[o + EX]; v4[1] = s[o + EX + 1]; v4[2] = s[o + EX + 2]; norm3(v4);
  v2[0] = S.sg * 0.6; v2[1] = 0; v2[2] = -0.8; qrotV(v2, 0, gq, 4, v2);
  const ex = v4[0] + v2[0] * 0.3, ey = v4[1] - 0.12, ez = v4[2] + v2[2] * 0.3;
  ask[0] = tx; ask[1] = ty; ask[2] = tz; ask[3] = L.ll + S.palmLen; ask[4] = ex; ask[5] = ey; ask[6] = ez; ask[7] = 0.02; ask[8] = 0.24 * B.u;
  solve(g, a, L);
  if (grip > 0) {
    v2[0] = sol[3] - sol[0]; v2[1] = sol[4] - sol[1]; v2[2] = sol[5] - sol[2]; norm3(v2);
    v2[0] += (v1[0] - v2[0]) * grip; v2[1] += (v1[1] - v2[1]) * grip; v2[2] += (v1[2] - v2[2]) * grip; norm3(v2);
    tx -= v2[0] * S.palmLen; ty -= v2[1] * S.palmLen; tz -= v2[2] * S.palmLen;
    ask[0] = tx; ask[1] = ty; ask[2] = tz; ask[3] = L.ll; ask[4] = ex; ask[5] = ey; ask[6] = ez; ask[7] = 0.015; ask[8] = 0.22 * B.u;
    solve(g, a, L);
  }
  limb(sk, out, fk, L, inv.arm);
  // A loose hand carries on from the forearm, thumb leading the bend.
  v2[0] = sol[6] * S.sg; v2[1] = sol[7] * S.sg; v2[2] = sol[8] * S.sg; frameQ(q4, v4, v2, 0);
  qmul(q4, 0, q4, 0, inv.hand, 0);
  if (grip > 0) {
    qnlerp(q4, 0, q4, 0, q3, 0, grip);
    // The forearm takes part of the hand's roll.
    const b = L.b * 4;
    qrotV(v1, 0, gq, b, load3(S.thumb)); perp3(v1, v4);
    qrotV(v2, 0, q4, 0, load3(S.fwd));
    qfromtoV(q2, 0, v2, v4); qmul(q2, 0, q2, 0, q4, 0);
    qrotV(v2, 0, q2, 0, load3(S.thumb)); perp3(v2, v4);
    const cx = v1[1] * v2[2] - v1[2] * v2[1], cyy = v1[2] * v2[0] - v1[0] * v2[2], cz = v1[0] * v2[1] - v1[1] * v2[0];
    const ang = clamp(Math.atan2(cx * v4[0] + cyy * v4[1] + cz * v4[2], v1[0] * v2[0] + v1[1] * v2[1] + v1[2] * v2[2]), -1.7, 1.7) * 0.55;
    qaxisV(q2, 0, v4, ang); qmul(q2, 0, q2, 0, gq, b); setG(out, fk, L.b, q2, 0);
  }
  setG(out, fk, S.hand, q4, 0);
  qaxisV(out.q, S.fingers * 4, load3(S.curl), s[o + CURL]);
  forwardBone(sk.rig, out.q, fk, S.fingers);
  qrotV(v1, 0, out.q, L.a * 4, load3(S.arm.U));
  qfromtoV(q2, 0, load3(S.arm.U), v1);
  qnlerp(out.q, S.pad * 4, ID, 0, q2, 0, 0.45);
  forwardBone(sk.rig, out.q, fk, S.pad);
}

export function finish(B, out, fk) {
  const sk = B.sk;
  out.q[108] = out.q[109] = out.q[110] = 0; out.q[111] = 1;
  if (out.s) { out.s[0] = sk.socket[0]; out.s[1] = sk.socket[1]; out.s[2] = sk.socket[2]; }
  forwardBone(sk.rig, out.q, fk, 27);
}

// ---- Handing over.
// Per side: hip, knee, ankle, shoulder, elbow, wrist; then the turns of
// foot, toe, hand, thigh and upper arm.
const GP = [new Float64Array(36), new Float64Array(36)], GQ = [new Float64Array(40), new Float64Array(40)];
const under = new Float32Array(NB * 4), underP = new Float32Array(3);
function grab(B, fk, k) {
  const g = fk.gp, gq = fk.gq, P = GP[k], Q = GQ[k];
  for (let i = 0; i < 2; i++) {
    const ids = B.sides[i].ids, o = i * 18, p = i * 20;
    for (let j = 0; j < 6; j++) for (let c = 0; c < 3; c++) P[o + j * 3 + c] = g[ids[j] * 3 + c];
    for (let j = 0; j < 5; j++) for (let c = 0; c < 4; c++) Q[p + j * 4 + c] = gq[ids[6 + j] * 4 + c];
  }
}
// The way a grabbed limb bends, steadied by its upper bone's own hinge.
function bendOf(B, k, i, isArm, out) {
  const P = GP[k], o = i * 18 + (isArm ? 9 : 0), S = B.sk.sides[i], L = isArm ? S.arm : S.leg;
  v1[0] = P[o + 6] - P[o]; v1[1] = P[o + 7] - P[o + 1]; v1[2] = P[o + 8] - P[o + 2]; norm3(v1);
  qrotV(v2, 0, GQ[k], i * 20 + (isArm ? 16 : 12), load3(L.H));
  // hinge = bend x n, so bend = n x hinge.
  const bx = v1[1] * v2[2] - v1[2] * v2[1], by = v1[2] * v2[0] - v1[0] * v2[2], bz = v1[0] * v2[1] - v1[1] * v2[0];
  out[0] = P[o + 3] - P[o]; out[1] = P[o + 4] - P[o + 1]; out[2] = P[o + 5] - P[o + 2];
  perp3(out, v1);
  out[0] += bx * 0.08; out[1] += by * 0.08; out[2] += bz * 0.08;
  norm3(out, AHEAD3);
}
const b0 = new Float64Array(3), b1 = new Float64Array(3);
function yawOf(q, i) {
  qrot(v1, 0, q, i, 1, 0, 0);
  return -Math.atan2(v1[2], v1[0]);
}

// Lays `top` (with its FK `topFk`) over `o` (with `fk`) by weight w. Legs
// may take their own weight `wl`. Feet and hands travel straight between
// the two poses, or with `carry` each foot rides that far off the one
// underneath. `held` ({ on, d }), kept by the caller for one player,
// holds the hips to the way they began turning for the length of a blend.
export function mixOver(B, o, fk, top, topFk, w, wl = w, wa = w, carry = null, held = null) {
  const sk = B.sk;
  if (w >= 1 && wl >= 1 && wa >= 1) {
    if (held) held.on = false;
    o.q.set(top.q); o.p.set(top.p); o.c.set(top.c); if (o.s && top.s) o.s.set(top.s);
    fk.gq.set(topFk.gq); fk.gp.set(topFk.gp);
    return;
  }
  grab(B, fk, 0); grab(B, topFk, 1);
  under.set(o.q); underP.set(o.p);
  for (let i = 1; i < NB; i++) {
    const j = i * 4, isLeg = (i >= 12 && i <= 15) || (i >= 22 && i <= 25), isArm = (i >= 7 && i <= 11) || (i >= 16 && i <= 21) || i >= 26;
    const k = isLeg ? wl : isArm ? wa : i === 1 ? (w + wl) / 2 : i === 2 ? w * 0.7 + wl * 0.3 : w;
    qnlerp(o.q, j, under, j, top.q, j, k);
  }
  // Turn the hips the short way round.
  const wp = (w + wl) / 2, ya = yawOf(under, 4);
  let d = wrap(yawOf(top.q, 4) - ya);
  if (held) {
    if (held.on) { const u = held.d + wrap(d - held.d); if (Math.abs(u) > Math.PI) d = u; }
    held.d = d; held.on = true;
  }
  if (Math.abs(d) > 1.2) {
    qaxis(q1, 0, 0, 1, 0, -ya); qmul(q2, 0, q1, 0, under, 4);
    qaxis(q1, 0, 0, 1, 0, -ya - d); qmul(q3, 0, q1, 0, top.q, 4);
    qnlerp(q2, 0, q2, 0, q3, 0, wp); qaxis(q1, 0, 0, 1, 0, ya + d * wp); qmul(o.q, 4, q1, 0, q2, 0);
  }
  for (let c = 0; c < 3; c++) o.p[c] = underP[c] + (top.p[c] - underP[c]) * wp;
  for (let c = 0; c < 2; c++) o.c[c] += (top.c[c] - o.c[c]) * wl;
  forward(sk.rig, o, fk);
  const g = fk.gp, A = GP[0], C = GP[1];
  for (let i = 0; i < 2; i++) {
    const S = sk.sides[i], inv = B.sides[i], a = i * 18, p = i * 20;
    for (let n = 0; n < 2; n++) {
      const isArm = n === 1, L = isArm ? S.arm : S.leg, k = isArm ? wa : wl, e = a + n * 9 + 6, h = L.a * 3;
      let tx, ty, tz;
      if (isArm) {
        // Hands keep their place against the shoulder.
        const s0 = a + 9;
        tx = g[h] + (A[e] - A[s0]) * (1 - k) + (C[e] - C[s0]) * k;
        ty = g[h + 1] + (A[e + 1] - A[s0 + 1]) * (1 - k) + (C[e + 1] - C[s0 + 1]) * k;
        tz = g[h + 2] + (A[e + 2] - A[s0 + 2]) * (1 - k) + (C[e + 2] - C[s0 + 2]) * k;
      } else if (carry) {
        tx = A[e] + carry[i * 3]; ty = A[e + 1] + carry[i * 3 + 1]; tz = A[e + 2] + carry[i * 3 + 2];
      } else {
        tx = A[e] + (C[e] - A[e]) * k; ty = A[e + 1] + (C[e + 1] - A[e + 1]) * k; tz = A[e + 2] + (C[e + 2] - A[e + 2]) * k;
        // A foot that has to travel steps over.
        const far = hypot2(A[e] - C[e], A[e + 2] - C[e + 2]);
        ty += Math.min(0.07 * B.u, far * 0.3) * Math.sin(Math.PI * k);
      }
      bendOf(B, 0, i, isArm, b0); bendOf(B, 1, i, isArm, b1);
      let px = b0[0] + (b1[0] - b0[0]) * k, py = b0[1] + (b1[1] - b0[1]) * k, pz = b0[2] + (b1[2] - b0[2]) * k;
      // Where the two disagree, lean on the body's own way.
      const mid = Math.sin(Math.PI * k) * 0.25;
      if (isArm) qrot(v2, 0, fk.gq, 16, S.sg * 0.5, -0.6, -0.6); else qrot(v2, 0, fk.gq, 4, S.sg * 0.2, 0.3, 1);
      px += v2[0] * mid; py += v2[1] * mid; pz += v2[2] * mid;
      ask[0] = tx; ask[1] = ty; ask[2] = tz; ask[3] = L.ll; ask[4] = px; ask[5] = py; ask[6] = pz; ask[7] = 0.004; ask[8] = 0.15 * B.u;
      solve(g, h, L);
      limb(sk, o, fk, L, isArm ? inv.arm : inv.leg);
      const qi = p + (isArm ? 8 : 0);
      qnlerp(q3, 0, GQ[0], qi, GQ[1], qi, k); setG(o, fk, L.c, q3, 0);
      if (isArm) forwardBone(sk.rig, o.q, fk, S.fingers);
      else { qnlerp(q3, 0, GQ[0], p + 4, GQ[1], p + 4, k); putG(sk, o, fk, S.toe, q3, 0); }
      // Meet the pose underneath exactly.
      const edge = Math.min(1, k / 0.12);
      if (edge < 1) {
        for (let j = 0; j < 4; j++) {
          const b = inv.chain[n * 4 + j];
          if (b < 0) continue;
          qnlerp(o.q, b * 4, under, b * 4, o.q, b * 4, edge);
          forwardBone(sk.rig, o.q, fk, b);
        }
      }
    }
  }
  forwardBone(sk.rig, o.q, fk, 27);
}
