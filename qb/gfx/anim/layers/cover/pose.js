// Posing pieces for a defender in coverage: hips let down over planted
// feet, the trunk and head turned, and an arm carried to a spot.
import { clamp, smooth, wrap } from "../../locomotion/math.js";
import { forwardBone, forwardBones } from "../../locomotion/rig.js";
import { q4, v3, qcopy, qput, qmul, qrel, qrot, qaxis, qmix, qfromto, qframe, vnorm, vset, vperp, fk1, setG, getG } from "../react/kin.js";

const R = q4(), G = q4(), H = q4(), W = q4(), D = q4(), U = v3(), V = v3(), N = v3(), E = v3(), M = v3(), F = v3(), P = v3(), O = v3();
const feet = new Float64Array(6);
const SPINE = [0.3, 0.35, 0.35];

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

// What one arm remembers from frame to frame, so that it goes round the
// same way while it is carried.
export const createArm = () => ({ on: false, ang: new Float64Array(3), back: new Uint8Array(3), way: q4(), turn: q4(), set: false, lag: false });
const Q0 = q4(), Q1 = q4(), Q2 = q4(), Q3 = q4(), A0 = v3(), B0 = v3(), A1 = v3(), B1 = v3(), T1 = v3(), E1 = v3(), K = v3();
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function cross(o, a, b) { return vset(o, a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]); }
// The angle from a to b about unit n.
function about(a, b, n) {
  return Math.atan2((a[1] * b[2] - a[2] * b[1]) * n[0] + (a[2] * b[0] - a[0] * b[2]) * n[1] + (a[0] * b[1] - a[1] * b[0]) * n[2], dot(a, b));
}
// Follows angle j the way it has been going. Wound too far round, it
// comes back the other way at a steady pace.
function follow(mem, j, now, dt, lim = 3.7, pace = 8) {
  if (!mem.on) { mem.back[j] = 0; return (mem.ang[j] = now); }
  const was = mem.ang[j], next = was + wrap(now - was);
  if (Math.abs(next) > lim) mem.back[j] = 1;
  if (!mem.back[j]) return (mem.ang[j] = next);
  const gap = now - was, step = pace * dt;
  if (Math.abs(gap) <= step) { mem.back[j] = 0; return (mem.ang[j] = now); }
  return (mem.ang[j] = was + Math.sign(gap) * step);
}
// Turns unit vector v about unit n by `ang`, in place.
function spin(v, n, ang) { return qrot(v, qaxis(R, n[0], n[1], n[2], ang), v[0], v[1], v[2]); }
// Carries v round with the turn from a to b.
function carry(v, a, b) { return vnorm(vperp(qrot(v, qfromto(R, a[0], a[1], a[2], b[0], b[1], b[2]), v[0], v[1], v[2]), b), v[0], v[1], v[2]); }

// Carries arm i's wrist toward (x, y, z) by `w`, its elbow toward `pole`.
// `fingers` and `palm` say how the hand lies there; `curl` closes it.
// `guide` is the way round the shoulder should the two lie opposite.
// The wrist goes along an arc about the shoulder and the elbow turns
// about that line, so neither can jump from one side to the other.
export function carryArm(sk, pose, fk, i, x, y, z, pole, fingers, palm, curl, w, mem, guide, dt, wr = 1) {
  if (w <= 1e-3) { mem.on = false; return; }
  const S = sk.sides[i], L = S.arm, g = fk.gp, q = pose.q, l1 = L.lu, l2 = L.ll, max = l1 + l2 - 0.001;
  const a = L.a * 3, b = L.b * 3, c = L.c * 3, sx = g[a], sy = g[a + 1], sz = g[a + 2];
  getG(D, fk, L.a); getG(W, fk, L.b);
  vnorm(vset(A0, g[b] - sx, g[b + 1] - sy, g[b + 2] - sz));
  vnorm(vset(B0, g[c] - g[b], g[c + 1] - g[b + 1], g[c + 2] - g[b + 2]));
  vset(O, g[c] - sx, g[c + 1] - sy, g[c + 2] - sz);
  const r0 = clamp(Math.sqrt(dot(O, O)), Math.abs(l1 - l2) + 0.01, max);
  vnorm(O);
  // Where the elbow points now; a straight arm says so by its hinge.
  qrot(K, D, L.H[0], L.H[1], L.H[2]);
  cross(E, O, K);
  vperp(vset(V, A0[0], A0[1], A0[2]), O);
  vnorm(vset(E, V[0] + E[0] * 0.08, V[1] + E[1] * 0.08, V[2] + E[2] * 0.08), guide[0], guide[1], guide[2]);

  vset(T1, x - sx, y - sy, z - sz);
  let r1 = Math.sqrt(dot(T1, T1));
  vnorm(T1, O[0], O[1], O[2]);
  const soft = 0.03;
  if (r1 > max - soft) r1 = max - soft + soft * (1 - Math.exp((max - soft - r1) / soft));
  r1 = clamp(r1, 0.4 * (l1 + l2), max);
  vnorm(vperp(vset(E1, pole[0], pole[1], pole[2]), T1), E[0], E[1], E[2]);

  // Along the arc.
  const opp = 1 - dot(O, T1), bow = 0.5 * opp * opp * w * (1 - w);
  vnorm(vset(N, O[0] + (T1[0] - O[0]) * w + guide[0] * bow, O[1] + (T1[1] - O[1]) * w + guide[1] * bow, O[2] + (T1[2] - O[2]) * w + guide[2] * bow), guide[0], guide[1], guide[2]);
  const r = r0 + (r1 - r0) * w;
  carry(E, O, N); carry(E1, T1, N);
  spin(E, N, follow(mem, 0, about(E, E1, N), dt) * w);
  vnorm(vperp(E, N));

  const along = (l1 * l1 - l2 * l2 + r * r) / (2 * r), out = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  for (let k = 0; k < 3; k++) { A1[k] = (N[k] * along + E[k] * out) / l1; B1[k] = (N[k] * r - A1[k] * l1) / l2; }
  vnorm(A1); vnorm(B1);
  cross(K, E, N); // the hinge
  const dx = B1[0], dy = B1[1], dz = B1[2];

  // The upper arm swings there and rolls with its elbow.
  qfromto(Q0, A0[0], A0[1], A0[2], A1[0], A1[1], A1[2]);
  qmul(D, Q0, D);
  qrot(V, D, L.H[0], L.H[1], L.H[2]);
  vnorm(vperp(V, A1), K[0], K[1], K[2]);
  qaxis(R, A1[0], A1[1], A1[2], follow(mem, 1, about(V, K, A1), dt) * w);
  qmul(Q0, R, Q0);
  setG(sk, pose, fk, L.a, qmul(D, R, D));
  // The forearm goes with it.
  qmul(W, Q0, W);
  qrot(V, Q0, B0[0], B0[1], B0[2]);
  qmul(W, qfromto(R, V[0], V[1], V[2], dx, dy, dz), W);
  setG(sk, pose, fk, L.b, W);
  fk1(sk, pose, fk, L.c);

  // The hand, its wrist bent only so far.
  vnorm(vset(F, fingers[0], fingers[1], fingers[2]), dx, dy, dz);
  const off = dot(F, B1);
  if (off < 0.4) {
    vperp(F, B1);
    // Bent far back, it leans the way the elbow folds.
    const k = 0.6 * (1 - smooth(-0.7, 0.3, off));
    cross(V, K, B1);
    vnorm(vperp(vset(F, F[0] + V[0] * k, F[1] + V[1] * k, F[2] + V[2] * k), B1), V[0], V[1], V[2]);
    const o = Math.sqrt(1 - 0.16);
    vset(F, dx * 0.4 + F[0] * o, dy * 0.4 + F[1] * o, dz * 0.4 + F[2] * o);
  }
  // The palm as asked, or as it hangs when that lies along the fingers.
  vperp(vset(P, palm[0], palm[1], palm[2]), F);
  const lean = 0.5 * (1 - smooth(0.1, 0.6, Math.sqrt(dot(P, P)))) * -S.sg;
  vset(P, P[0] + K[0] * lean, P[1] + K[1] * lean, P[2] + K[2] * lean);
  qmul(H, qframe(H, F[0], F[1], F[2], P[0], P[1], P[2]), S.invHand);
  // The forearm takes part of the hand's roll.
  qrot(U, getG(G, fk, L.c), S.palm[0], S.palm[1], S.palm[2]);
  qrot(V, H, S.palm[0], S.palm[1], S.palm[2]);
  vperp(U, B1); vperp(V, B1);
  // Barely carried, it may still pick the other way round.
  const roll = clamp(follow(mem, 2, about(U, V, B1), dt, w < 0.4 ? 3.3 : 3.5, w < 0.4 ? 40 : 16), -1.6, 1.6);
  setG(sk, pose, fk, L.b, qmul(W, qaxis(R, dx, dy, dz, roll * 0.5 * w), W));
  fk1(sk, pose, fk, L.c);
  // The hand turns the same way round as the frame before. `wr` holds
  // the turn back; until it starts, the hand takes the short way.
  qrel(Q2, getG(G, fk, L.c), H);
  const way = mem.way, spun = mem.turn, hw = w * wr;
  const same = Q2[0] * way[0] + Q2[1] * way[1] + Q2[2] * way[2] + Q2[3] * way[3];
  let d = Q2[3];
  if (!mem.on || !mem.set) mem.lag = false;
  else if (hw >= 0.999 || (same < 0 ? -Q2[3] : Q2[3]) < -0.6) {
    // Changing sides part way there must not flip the hand over at once.
    if ((d < 0) !== (same < 0) && hw < 0.999) mem.lag = true;
  } else d = same;
  mem.set = hw > 1e-3;
  if (d < 0) for (let k = 0; k < 4; k++) Q2[k] = -Q2[k];
  qcopy(way, Q2);
  const sn = Math.sqrt(Q2[0] * Q2[0] + Q2[1] * Q2[1] + Q2[2] * Q2[2]);
  if (sn > 1e-7) {
    const half = Math.atan2(sn, Q2[3]) * hw, f = Math.sin(half) / sn;
    Q2[0] *= f; Q2[1] *= f; Q2[2] *= f; Q2[3] = Math.cos(half);
  } else { Q2[0] = Q2[1] = Q2[2] = 0; Q2[3] = 1; }
  if (mem.lag) {
    const gap = 2 * Math.acos(Math.min(1, Math.abs(Q2[0] * spun[0] + Q2[1] * spun[1] + Q2[2] * spun[2] + Q2[3] * spun[3]))), step = 14 * dt;
    if (gap <= step) mem.lag = false;
    else qmix(Q2, spun, Q2, step / gap);
  }
  qcopy(spun, Q2);
  setG(sk, pose, fk, L.c, qmul(Q3, G, Q2));
  mem.on = true;
  qput(q, S.fingers * 4, qmix(Q1, qcopy(Q1, q, S.fingers * 4), qaxis(R, S.curl[0], S.curl[1], S.curl[2], curl), w));
  fk1(sk, pose, fk, S.fingers);
  // The pad follows the upper arm part of the way.
  qrot(U, qcopy(G, q, L.a * 4), L.U[0], L.U[1], L.U[2]);
  qfromto(R, L.U[0], L.U[1], L.U[2], U[0], U[1], U[2]);
  H[0] = H[1] = H[2] = 0; H[3] = 1;
  qput(q, S.pad * 4, qmix(Q1, qcopy(Q1, q, S.pad * 4), qmix(R, H, R, 0.45), w));
  forwardBone(sk.rig, q, fk, S.pad);
}
