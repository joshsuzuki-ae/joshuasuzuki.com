// Posing pieces for a defender in coverage: hips let down over planted
// feet, the trunk and head turned, and an arm carried to a spot.
import { clamp, smooth } from "../../locomotion/math.js";
import { forwardBone, forwardBones } from "../../locomotion/rig.js";
import { q4, v3, qcopy, qput, qmul, qrel, qrot, qaxis, qmix, qfromto, qframe, vnorm, vset, vperp, fk1, setG, getG, limb } from "../react/kin.js";

const R = q4(), G = q4(), H = q4(), W = q4(), D = q4(), U = v3(), V = v3(), N = v3(), E = v3(), M = v3(), F = v3(), P = v3(), O = v3();
const feet = new Float64Array(6), keep = new Float32Array(20);
const SPINE = [0.3, 0.35, 0.35];
const ARM = [[8, 9, 10, 11, 16], [18, 19, 20, 21, 26]];

// Turns bone i by the rig-space rotation q and refreshes it.
function turn(sk, pose, fk, i, q) {
  setG(sk, pose, fk, i, qmul(G, q, getG(G, fk, i)));
}

// Lets the hips down by `drop` over feet that stay where they are. A foot
// kicked up high comes down with them.
export function lower(sk, pose, fk, drop) {
  if (drop < 1e-4) return;
  const rig = sk.rig, g = fk.gp;
  for (let s = 0; s < 2; s++) {
    const L = rig.legs[s], o = L.ft * 3;
    feet[s * 3] = g[o]; feet[s * 3 + 2] = g[o + 2];
    feet[s * 3 + 1] = g[o + 1] - drop * smooth(0.25 * L.reach, 0.55 * L.reach, g[o + 1] - L.ankleH);
  }
  pose.p[1] -= drop; g[4] = pose.p[1];
  for (let s = 0; s < 2; s++) {
    const L = rig.legs[s];
    forwardBones(rig, pose.q, fk, L.th, L.ba + 1);
    reachLeg(sk, pose, fk, L, feet[s * 3], feet[s * 3 + 1], feet[s * 3 + 2]);
  }
  forwardBone(rig, pose.q, fk, 2);
}

// Brings the ankle exactly to (x, y, z), bending the knee the way it bends
// and keeping the foot as it lies.
function reachLeg(sk, pose, fk, L, x, y, z) {
  const g = fk.gp, h = L.th * 3, k = L.ca * 3, a = L.ft * 3, l1 = L.l1, l2 = L.l2;
  const hx = g[h], hy = g[h + 1], hz = g[h + 2];
  const ux = g[k] - hx, uy = g[k + 1] - hy, uz = g[k + 2] - hz;
  const vx = g[a] - g[k], vy = g[a + 1] - g[k + 1], vz = g[a + 2] - g[k + 2];
  vnorm(vset(O, g[a] - hx, g[a + 1] - hy, g[a + 2] - hz));
  getG(D, fk, L.th); getG(W, fk, L.ca); getG(H, fk, L.ft);
  qrot(F, D, 0, 0, 1);
  vperp(vset(E, ux + F[0] * 0.06, uy + F[1] * 0.06, uz + F[2] * 0.06), O);
  vnorm(E, F[0], F[1], F[2]);
  vset(N, x - hx, y - hy, z - hz);
  const r = clamp(Math.sqrt(N[0] * N[0] + N[1] * N[1] + N[2] * N[2]), 0.2, (l1 + l2) * 0.9995);
  vnorm(N);
  qrot(E, qfromto(R, O[0], O[1], O[2], N[0], N[1], N[2]), E[0], E[1], E[2]);
  vnorm(vperp(E, N), 0, 0, 1);
  const along = (l1 * l1 - l2 * l2 + r * r) / (2 * r), out = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  for (let c = 0; c < 3; c++) { M[c] = N[c] * along + E[c] * out; P[c] = (N[c] * r - M[c]) / l2; M[c] /= l1; }
  vnorm(vset(U, ux, uy, uz));
  setG(sk, pose, fk, L.th, qmul(D, qfromto(R, U[0], U[1], U[2], M[0], M[1], M[2]), D));
  vnorm(vset(U, vx, vy, vz));
  setG(sk, pose, fk, L.ca, qmul(W, qfromto(R, U[0], U[1], U[2], P[0], P[1], P[2]), W));
  setG(sk, pose, fk, L.ft, H);
  fk1(sk, pose, fk, L.ba);
}

// Bends the trunk through the spine by the rotation vector (x, y, z).
export function bendTrunk(sk, pose, fk, x, y, z) {
  const a = Math.sqrt(x * x + y * y + z * z);
  for (let i = 0; i < 3; i++) {
    fk1(sk, pose, fk, 2 + i);
    if (a >= 1e-4) turn(sk, pose, fk, 2 + i, qaxis(R, x / a, y / a, z / a, a * SPINE[i]));
  }
}
export function bendHead(sk, pose, fk, x, y, z) {
  const a = Math.sqrt(x * x + y * y + z * z);
  fk1(sk, pose, fk, 5);
  if (a < 1e-4) { fk1(sk, pose, fk, 6); return; }
  turn(sk, pose, fk, 5, qaxis(R, x / a, y / a, z / a, a * 0.4));
  fk1(sk, pose, fk, 6);
  turn(sk, pose, fk, 6, qaxis(R, x / a, y / a, z / a, a * 0.6));
}

// Refreshes the arms hung off the chest.
export function refresh(sk, pose, fk) {
  forwardBones(sk.rig, pose.q, fk, 7, 12); forwardBone(sk.rig, pose.q, fk, 16);
  forwardBones(sk.rig, pose.q, fk, 17, 22); forwardBone(sk.rig, pose.q, fk, 26);
}
export function seat(sk, pose, fk) {
  forwardBone(sk.rig, pose.q, fk, 27);
  if (pose.s) {
    qrot(U, getG(G, fk, 20), pose.s[0], pose.s[1], pose.s[2]);
    fk.gp[81] = fk.gp[60] + U[0]; fk.gp[82] = fk.gp[61] + U[1]; fk.gp[83] = fk.gp[62] + U[2];
  }
}

// What one arm remembers of the way round its joints turn.
export const createArm = () => ({ on: false, way: new Float64Array(20) });
const Q0 = q4(), Q1 = q4(), Q2 = q4();
// Turns joint j part of the way from `keep` to what `q` holds, going round
// the same way as the frame before even past half a turn.
function partway(q, o, j, w, mem) {
  qcopy(Q0, keep, j * 4); qcopy(Q1, q, o); qrel(Q2, Q0, Q1);
  const way = mem.way, k = j * 4;
  let d = mem.on ? Q2[0] * way[k] + Q2[1] * way[k + 1] + Q2[2] * way[k + 2] + Q2[3] * way[k + 3] : Q2[3];
  // Gone much past half a turn, or all the way there, take the short way.
  if (mem.on && (w >= 1 || (d < 0 ? -Q2[3] : Q2[3]) < -0.5)) d = Q2[3];
  if (d < 0) for (let c = 0; c < 4; c++) Q2[c] = -Q2[c];
  for (let c = 0; c < 4; c++) way[k + c] = Q2[c];
  if (w >= 1) return;
  const sn = Math.sqrt(Q2[0] * Q2[0] + Q2[1] * Q2[1] + Q2[2] * Q2[2]);
  if (sn < 1e-7) { qput(q, o, Q0); return; }
  const half = Math.atan2(sn, Q2[3]) * w, f = Math.sin(half) / sn;
  Q2[0] *= f; Q2[1] *= f; Q2[2] *= f; Q2[3] = Math.cos(half);
  qput(q, o, qmul(Q1, Q0, Q2));
}

// Carries arm i's wrist toward (x, y, z) by `w`, its elbow toward `pole`.
// `fingers` and `palm` say how the hand lies there; `curl` closes it.
// The arm is solved whole at the spot and each joint turned part of the
// way there, so the elbow never swings round between the two.
export function carryArm(sk, pose, fk, i, x, y, z, pole, fingers, palm, curl, w, mem) {
  if (w <= 1e-3) return;
  const S = sk.sides[i], L = S.arm, A = ARM[i], q = pose.q;
  for (let j = 0; j < 5; j++) for (let c = 0; c < 4; c++) keep[j * 4 + c] = q[A[j] * 4 + c];
  const sol = limb(sk, pose, fk, L, x, y, z, pole, 0.03, 0.4 * (L.lu + L.ll));
  const hx = sol.hinge[0], hy = sol.hinge[1], hz = sol.hinge[2];
  const dx = sol.dir[0], dy = sol.dir[1], dz = sol.dir[2];
  getG(W, fk, L.b);
  fk1(sk, pose, fk, L.c);

  // The hand, its wrist bent only so far.
  vnorm(vset(F, fingers[0], fingers[1], fingers[2]), dx, dy, dz);
  vset(N, dx, dy, dz);
  const off = F[0] * dx + F[1] * dy + F[2] * dz;
  if (off < 0.4) {
    vperp(F, N);
    const k = 0.5 * (1 - smooth(-0.6, 0.2, off));
    vnorm(vset(F, F[0] + hx * k, F[1] + hy * k, F[2] + hz * k), hx, hy, hz);
    const o = Math.sqrt(1 - 0.16);
    vset(F, dx * 0.4 + F[0] * o, dy * 0.4 + F[1] * o, dz * 0.4 + F[2] * o);
  }
  qmul(H, qframe(H, F[0], F[1], F[2], palm[0], palm[1], palm[2]), S.invHand);
  // The forearm takes part of the hand's roll.
  qrot(U, getG(G, fk, L.c), S.palm[0], S.palm[1], S.palm[2]);
  qrot(V, H, S.palm[0], S.palm[1], S.palm[2]);
  vperp(U, N); vperp(V, N);
  const roll = Math.atan2((U[1] * V[2] - U[2] * V[1]) * dx + (U[2] * V[0] - U[0] * V[2]) * dy + (U[0] * V[1] - U[1] * V[0]) * dz, U[0] * V[0] + U[1] * V[1] + U[2] * V[2]);
  setG(sk, pose, fk, L.b, qmul(W, qaxis(R, dx, dy, dz, clamp(roll, -1.6, 1.6) * (1 - smooth(2.2, 3.1, Math.abs(roll))) * 0.5), W));
  setG(sk, pose, fk, L.c, H);
  qput(q, S.fingers * 4, qaxis(R, S.curl[0], S.curl[1], S.curl[2], curl));
  // The pad follows the upper arm part of the way.
  qrot(U, qcopy(G, q, L.a * 4), L.U[0], L.U[1], L.U[2]);
  qfromto(R, L.U[0], L.U[1], L.U[2], U[0], U[1], U[2]);
  H[0] = H[1] = H[2] = 0; H[3] = 1;
  qput(q, S.pad * 4, qmix(R, H, R, 0.45));

  for (let j = 0; j < 5; j++) partway(q, A[j] * 4, j, w, mem);
  mem.on = true;
  forwardBones(sk.rig, q, fk, L.a, S.fingers + 1);
  forwardBone(sk.rig, q, fk, S.pad);
}
