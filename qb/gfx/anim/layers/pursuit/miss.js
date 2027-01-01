// A missed tackle: the lunge at a carrier who is no longer there, the
// stumble after it or the dive onto the turf, and the climb back up
// through hands and knees. Whole-body poses are keyed in the frame of the
// dive (+Z along it, +X toward the side the carrier was on) and sized
// from the skeleton.
import { clamp, lerp, smooth, wrap, damp, qexp, qnlerp } from "../../locomotion/math.js";
import { forwardBones, forwardBone, solveLeg, rotateGlobal } from "../../locomotion/rig.js";
import { newPose, makeFK, fkOf, blend, copy } from "../../skeleton.js";
import { q4, v3, qypr, qframe, qmul, qaxis, qrot, qfromto, qmix, setG, getG, fk1, limb, solved, vnorm, vset, vmix, vperp, dice } from "../react/kin.js";
import { sizeOf, leanOf, yawOf } from "./body.js";

// ---- keys
// Body: y hip height, z hips forward, pitch of the trunk, curl of the
// spine, roll onto the carrier's side, twist toward it, nod of the head.
// Lengths in leg lengths; feet from the root, x outward; hands from the
// shoulder in arm lengths, x outward; `down` plants the hand on the turf.
const BODY = ["y", "z", "pitch", "curl", "roll", "twist", "nod"];
const FOOT = ["x", "y", "z", "kx", "ky", "kz", "toe"];
const HAND = ["x", "y", "z", "down", "ex", "ey", "ez", "grip"];
const NBODY = BODY.length, NF = FOOT.length, NH = HAND.length, NCH = NBODY + 2 * NF + 2 * NH;
const F0 = NBODY, H0 = NBODY + 2 * NF;

const foot = (x, y, z, toe = 0, kx = 0.2, ky = 0, kz = 1) => [x, y, z, kx, ky, kz, toe];
const hand = (x, y, z, down = 0, grip = 0.3, ex = 0.6, ey = -0.5, ez = -0.5) => [x, y, z, down, ex, ey, ez, grip];
function key(b, f0, f1, h0, h1) {
  const o = new Float64Array(NCH);
  BODY.forEach((n, i) => (o[i] = b[n] || 0));
  o.set(f0, F0); o.set(f1, F0 + NF); o.set(h0, H0); o.set(h1, H0 + NH);
  return o;
}

// Pushing off the trailing leg, arms thrown out.
const LAUNCH = key({ y: 0.74, z: 0.05, pitch: 0.95, curl: 0.1, roll: 0.12, twist: 0.15, nod: -0.5 },
  foot(0.2, 0.2, -0.15, 0.5), foot(0.18, 0.06, -0.62, 0.9),
  hand(0.25, -0.15, 0.92, 0, 0.1), hand(0.05, -0.2, 0.92, 0, 0.1));
// Laid out in the air.
const FLY = key({ y: 0.56, z: 0.15, pitch: 1.3, curl: 0.05, roll: 0.3, twist: 0.1, nod: -0.6 },
  foot(0.22, 0.3, -0.72, 1.2, 0.3, -0.8, 0.5), foot(0.2, 0.22, -0.82, 1.3, 0.2, -0.9, 0.4),
  hand(0.3, -0.25, 0.9, 0, 0.5), hand(0.1, -0.35, 0.9, 0, 0.5));
// Hands and chest meet the turf.
const LAND = key({ y: 0.27, z: 0.15, pitch: 1.5, curl: -0.12, roll: 0.35, twist: 0.05, nod: -0.65 },
  foot(0.3, 0.02, -0.7, 1.3, 0.7, -0.5, 0.5), foot(0.2, 0.06, -0.8, 1.4, 0.3, -0.9, 0.3),
  hand(0.45, -0.6, 0.6, 1, 0.1, 0.9, 0.2, -0.3), hand(0.35, -0.6, 0.55, 1, 0.1, 0.9, 0.2, -0.3));
// Settled partly on his side, one knee drawn up.
const LIE = key({ y: 0.2, z: 0.12, pitch: 1.52, curl: -0.05, roll: 0.5, twist: 0.1, nod: -0.45 },
  foot(0.42, 0.0, -0.45, 1.1, 1, -0.15, 0.6), foot(0.2, 0.02, -0.82, 1.4, 0.4, -0.9, 0.3),
  hand(0.55, -0.6, 0.45, 1, 0.3, 1, 0.3, -0.2), hand(0.3, -0.6, 0.6, 1, 0.3, 0.8, 0.4, -0.4));
// Pressing the chest up.
const PRESS = key({ y: 0.3, z: 0.08, pitch: 1.22, curl: -0.2, roll: 0.15, twist: 0, nod: -0.6 },
  foot(0.3, 0.0, -0.5, 1.2, 0.6, -0.7, 0.5), foot(0.22, 0.02, -0.7, 1.3, 0.3, -0.9, 0.4),
  hand(0.2, -0.9, 0.15, 1, 0.05, 0.6, 0.3, -0.8), hand(0.2, -0.9, 0.15, 1, 0.05, 0.6, 0.3, -0.8));
// Hands and knees.
const FOURS = key({ y: 0.54, z: 0.0, pitch: 1.42, curl: 0.05, roll: 0.05, twist: 0, nod: -0.7 },
  foot(0.2, 0.0, -0.48, 1.2, 0.15, -0.8, 0.6), foot(0.2, 0.0, -0.5, 1.2, 0.15, -0.8, 0.6),
  hand(0.12, -0.95, 0.15, 1, 0.05, 0.5, 0.1, -0.9), hand(0.12, -0.95, 0.15, 1, 0.05, 0.5, 0.1, -0.9));
// One foot brought under him.
const KNEE = key({ y: 0.56, z: 0.0, pitch: 1.05, curl: 0.2, roll: 0.05, twist: 0.1, nod: -0.55 },
  foot(0.26, 0.0, 0.28, 0, 0.4, 0.5, 1), foot(0.2, 0.02, -0.52, 1.1, 0.15, -0.7, 0.7),
  hand(0.25, -0.75, 0.4, 0, 0.3, 0.6, -0.2, -0.7), hand(0.15, -0.95, 0.3, 0.8, 0.05, 0.5, 0, -0.9));
// Both feet under, low and driving up.
const CROUCH = key({ y: 0.68, z: 0.0, pitch: 0.85, curl: 0.2, roll: 0, twist: 0.05, nod: -0.5 },
  foot(0.24, 0.0, 0.22, 0, 0.3, 0.2, 1), foot(0.22, 0.05, -0.3, 0.6, 0.2, -0.2, 1),
  hand(0.2, -0.75, -0.2, 0, 0.6), hand(0.1, -0.6, 0.5, 0, 0.6));
const UP = key({ y: 0.9, z: 0.0, pitch: 0.5, curl: 0.1, roll: 0, twist: 0, nod: -0.3 },
  foot(0.2, 0.0, 0.15, 0), foot(0.2, 0.05, -0.25, 0.4),
  hand(0.15, -0.7, -0.25, 0, 0.6), hand(0.05, -0.5, 0.45, 0, 0.6));
// A sprawl: caught on hands and knees without going flat.
const CATCH = key({ y: 0.5, z: 0.08, pitch: 1.3, curl: 0.1, roll: 0.2, twist: 0.1, nod: -0.6 },
  foot(0.26, 0.02, -0.4, 1.1, 0.4, -0.7, 0.6), foot(0.2, 0.04, -0.6, 1.2, 0.2, -0.8, 0.5),
  hand(0.25, -0.9, 0.4, 1, 0.05, 0.6, 0.1, -0.8), hand(0.2, -0.9, 0.35, 1, 0.05, 0.6, 0.1, -0.8));

const SEQ = {
  dive: { fall: [[0, LAUNCH], [0.4, FLY], [1, LAND]], lie: LIE, rise: [[0, LIE], [0.18, PRESS], [0.4, FOURS], [0.62, KNEE], [0.82, CROUCH], [1, UP]], tFall: 0.42, tRise: 0.9 },
  sprawl: { fall: [[0, LAUNCH], [0.45, FLY], [1, CATCH]], lie: FOURS, rise: [[0, FOURS], [0.4, KNEE], [0.72, CROUCH], [1, UP]], tFall: 0.34, tRise: 0.6 },
};

function along(o, L, u) {
  let i = 0;
  while (i < L.length - 2 && u > L[i + 1][0]) i++;
  const a = L[i], b = L[i + 1], t = clamp((u - a[0]) / (b[0] - a[0]), 0, 1);
  // Mostly even, so the motion carries through the keys.
  const e = 0.5 * t + 0.5 * t * t * (3 - 2 * t);
  for (let k = 0; k < NCH; k++) o[k] = a[1][k] + (b[1][k] - a[1][k]) * e;
  return o;
}

// ---- choosing
const GROUND = /dive|fall|ground|launch|layout|flat|turf|down/i;
const KNEES = /sprawl|knee|trip|slip|crawl|cut|low|roll/i;
const FEET = /arm|lunge|stumble|whiff|grab|swipe|juke|stiff|miss|overrun|spin|broken|shrug|stagger|reach/i;

// How a miss of `kind` lasting `len` seconds at speed `v` is played.
export function styleOf(kind, len, v, seed = 1) {
  const k = typeof kind === "string" ? kind : "";
  const d = dice(seed, 3);
  if (len < 0.75) return "stumble";
  if (GROUND.test(k)) return len >= 1.25 ? "dive" : "sprawl";
  if (KNEES.test(k)) return "sprawl";
  if (FEET.test(k)) return len >= 1.6 && d < 0.5 ? "sprawl" : "stumble";
  if (len >= 1.4) return v > 3 || d < 0.5 ? "dive" : "sprawl";
  return len >= 1.0 || d < 0.5 ? "sprawl" : "stumble";
}

export function createMiss(sk) {
  return { on: false, style: "", t: 0, len: 0, t0: 0, rec: null, dir: 0, side: 1, w: 0, out: 0, quit: false, fall: 0, rise: 0, open: false, old: false, deep: 1,
    aim: 0, has: false, look: 0, ch: new Float64Array(NCH), pose: newPose(sk), fk: makeFK(), from: newPose(sk), held: false, seed: 1, after: 0 };
}

// Begins a miss. `len` is how long he is kept out of the play.
export function beginMiss(M, style, len, dir, side, seed) {
  M.on = true; M.style = style; M.t = 0; M.len = len; M.dir = dir; M.side = side; M.w = 0; M.quit = false; M.out = 0; M.held = false; M.seed = seed; M.look = 0; M.after = 0;
  M.deep = 0.85 + 0.3 * dice(seed, 5);
  timeMiss(M, len);
}
export function timeMiss(M, len) {
  M.len = len;
  const S = SEQ[M.style];
  if (!S) return;
  // Short of time both ends give; the climb gives a little more.
  const need = S.tFall + S.tRise, k = Math.min(1, len / (need + 0.1));
  M.fall = S.tFall * Math.max(k, 0.7);
  M.rise = Math.min(S.tRise * 1.15, Math.max(S.tRise * k * 0.95, Math.min(S.tRise, len - M.fall - 0.1)));
  if (M.fall + M.rise > len) M.rise = Math.max(0.3, len - M.fall);
}
// Seconds from the start until he is wholly his own again.
export const spanOf = (M) => (M.style === "stumble" ? M.len + 0.15 : Math.max(M.len, M.fall + M.rise) + 0.12);

// ---- posing
const C = q4(), Q = q4(), Q2 = q4(), Q3 = q4(), Q4 = q4(), Q5 = q4(), ID = q4(), P = v3(), D = v3(), N = v3(), U = v3(), V = v3();
// Turned to `yaw`, tipped forward by `pitch`, then rolled about the spine.
function frameQ(o, yaw, pitch, roll) {
  return qmul(o, qypr(o, yaw, pitch, 0), qaxis(Q5, 0, 1, 0, roll));
}
const SHARE = [0, 0, 0.35, 0.7, 1];

function lay(sk, pose, fk, ch, yaw, side, look, gaze) {
  const z = sizeOf(sk), L = z.leg, A = z.arm, rig = sk.rig, g = fk.gp, q = pose.q;
  for (let i = 0; i < 28; i++) { q[i * 4] = q[i * 4 + 1] = q[i * 4 + 2] = 0; q[i * 4 + 3] = 1; }
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const y = ch[0], fz = ch[1] * L, pitch = ch[2], curl = ch[3], roll = ch[4] * side, twist = ch[5] * side, nod = ch[6];
  // Lying flat, the chest's depth holds him off the turf.
  const flat = smooth(1.0, 1.5, pitch);
  const floor = (sk.chest.front * 0.75 + 0.04) * flat;
  pose.p[0] = s * fz; pose.p[1] = Math.max(y * L, floor); pose.p[2] = c * fz;
  pose.c[0] = pose.c[1] = 0;
  // The hips take the pitch less half the curl; the spine adds the curl.
  const p0 = pitch - curl * 0.6;
  setG(sk, pose, fk, 1, frameQ(Q, yaw, p0, roll));
  for (let b = 2; b <= 4; b++) { const w = SHARE[b]; setG(sk, pose, fk, b, frameQ(Q, yaw, p0 + curl * 1.1 * w, roll + twist * w)); }
  getG(C, fk, 4);
  // Head: nodded off the chest, turned toward what he watches.
  frameQ(Q2, yaw + look * gaze, pitch + curl * 0.5 + nod, roll * 0.6 + twist);
  qmix(Q4, C, Q2, 0.5); setG(sk, pose, fk, 5, Q4);
  setG(sk, pose, fk, 6, Q2);

  for (let i = 0; i < 2; i++) {
    const S = sk.sides[i], sg = S.sg, lead = sg === side ? 0 : 1;
    fk1(sk, pose, fk, S.clav); fk1(sk, pose, fk, S.arm.a); fk1(sk, pose, fk, S.leg.a);
    // Leg.
    let o = F0 + lead * NF;
    let lx = ch[o] * sg * L, ly = S.ankle + ch[o + 1] * L + 0.06 * L * smooth(0.6, 1.3, ch[o + 6]), lz = ch[o + 2] * L;
    vset(P, ch[o + 3] * sg, ch[o + 4], ch[o + 5]);
    const px = P[0] * c + P[2] * s, pz = -P[0] * s + P[2] * c; P[0] = px; P[2] = pz;
    limb(sk, pose, fk, S.leg, lx * c + lz * s, ly, -lx * s + lz * c, P, 0.03, 0.3 * L);
    // A knee never goes through the turf.
    const low = 0.08 * L - solved.mid[1];
    if (low > 0) {
      vnorm(vset(P, P[0] + (sg * c) * 0.8, P[1] + low * 12, P[2] - sg * s * 0.8));
      limb(sk, pose, fk, S.leg, lx * c + lz * s, ly, -lx * s + lz * c, P, 0.03, 0.3 * L);
    }
    const toe = ch[o + 6];
    qypr(Q, yaw + sg * 0.15, toe, 0);
    // Pointed toes follow the shin.
    getG(Q3, fk, S.leg.b);
    qmul(Q4, Q3, qaxis(Q2, 1, 0, 0, 0.5));
    qmix(Q, Q, Q4, smooth(0.7, 1.3, toe));
    setG(sk, pose, fk, S.foot, Q);
    qput(q, S.toe, qaxis(Q2, 1, 0, 0, -0.6 * smooth(0.3, 0.8, toe) * (1 - smooth(1.0, 1.3, toe))));
    fk1(sk, pose, fk, S.toe);

    // Arm.
    o = H0 + lead * NH;
    const a = S.arm.a * 3, down = ch[o + 3];
    lx = ch[o] * sg * A; ly = ch[o + 1] * A; lz = ch[o + 2] * A;
    let tx = g[a] + lx * c + lz * s, ty = g[a + 1] + ly, tz = g[a + 2] - lx * s + lz * c;
    const turf = 0.07 * L;
    ty = Math.max(turf, lerp(ty, turf, down));
    vset(P, ch[o + 4] * sg, ch[o + 5], ch[o + 6]);
    const ex = P[0] * c + P[2] * s, ez = -P[0] * s + P[2] * c; P[0] = ex; P[2] = ez;
    arm(sk, pose, fk, S, tx, ty, tz, P, down, ch[o + 7], s, c);
  }
  fkOf(sk, pose, fk);
}
function qput(q, b, v) { q[b * 4] = v[0]; q[b * 4 + 1] = v[1]; q[b * 4 + 2] = v[2]; q[b * 4 + 3] = v[3]; }

// One arm to a point, the hand on along the forearm or flat on the turf.
function arm(sk, pose, fk, S, tx, ty, tz, pole, down, grip, fx, fz) {
  const A = S.arm.lu + S.arm.ll, q = pose.q, sg = S.sg;
  limb(sk, pose, fk, S.arm, tx, ty, tz, pole, 0.03, 0.3 * A);
  const fa = solved.dir;
  vnorm(vset(D, fa[0] + (fx - fa[0]) * down, fa[1] * (1 - down) - 0.05 * down, fa[2] + (fz - fa[2]) * down));
  // Palm inward and down; flat down on the turf.
  const ix = -fz * sg, iz = fx * sg;
  vnorm(vset(N, ix * 0.8 * (1 - down), -0.6 - down, iz * 0.8 * (1 - down)));
  qmul(Q, qframe(Q, D[0], D[1], D[2], N[0], N[1], N[2]), S.invHand);
  // The forearm takes part of the roll, and the wrist no more than it can.
  getG(Q3, fk, S.arm.b);
  qrot(V, Q3, S.fwd[0], S.fwd[1], S.fwd[2]);
  qmul(Q4, qfromto(Q4, V[0], V[1], V[2], D[0], D[1], D[2]), Q3);
  qmix(Q, Q4, Q, 0.75);
  qrot(V, Q3, S.palm[0], S.palm[1], S.palm[2]); qrot(U, Q, S.palm[0], S.palm[1], S.palm[2]);
  vperp(V, fa); vperp(U, fa); vnorm(V); vnorm(U);
  const cr = (V[1] * U[2] - V[2] * U[1]) * fa[0] + (V[2] * U[0] - V[0] * U[2]) * fa[1] + (V[0] * U[1] - V[1] * U[0]) * fa[2];
  const ang = Math.atan2(cr, V[0] * U[0] + V[1] * U[1] + V[2] * U[2]);
  setG(sk, pose, fk, S.arm.b, qmul(Q3, qaxis(Q4, fa[0], fa[1], fa[2], clamp(ang, -1.8, 1.8) * 0.5), Q3));
  setG(sk, pose, fk, S.hand, Q);
  qput(q, S.fingers, qaxis(Q2, S.curl[0], S.curl[1], S.curl[2], grip));
  fk1(sk, pose, fk, S.fingers);
  getLocal(Q3, q, S.arm.a);
  const Ua = S.arm.U;
  qrot(U, Q3, Ua[0], Ua[1], Ua[2]);
  qmix(Q4, ID, qfromto(Q4, Ua[0], Ua[1], Ua[2], U[0], U[1], U[2]), 0.45);
  qput(q, S.pad, Q4);
}
function getLocal(o, q, b) { o[0] = q[b * 4]; o[1] = q[b * 4 + 1]; o[2] = q[b * 4 + 2]; o[3] = q[b * 4 + 3]; return o; }

// The keyed pose at `t` seconds into the miss.
function channels(M, t) {
  const S = SEQ[M.style], ch = M.ch, end = Math.max(M.len, M.fall + M.rise), up = end - M.rise;
  if (t < M.fall) along(ch, S.fall, t / M.fall);
  else if (t < up) {
    const last = S.fall[S.fall.length - 1][1], u = smooth(0, Math.min(0.35, up - M.fall) + 1e-3, t - M.fall);
    for (let k = 0; k < NCH; k++) ch[k] = lerp(last[k], S.lie[k], u);
    // Breathing, and a first stir before he gets up.
    const stir = smooth(up - 0.4, up, t) * smooth(0.3, 0.8, up - M.fall);
    ch[3] += 0.03 * Math.sin(t * 5) * u;
    ch[6] -= 0.25 * stir;
  } else along(ch, S.rise, (t - up) / M.rise);
  return ch;
}

// Lays the miss over m.base. `to` is the world heading of the carrier, or
// NaN when he is out of sight.
export function poseMiss(M, m, to, dt, snap) {
  const yaw = wrap(M.dir - m.frame.face);
  const want = to === to ? clamp(wrap(to - M.dir), -1.1, 1.1) * (1 - smooth(2.2, 3.0, Math.abs(wrap(to - M.dir)))) : 0;
  M.look = snap ? want : M.look + clamp((want - M.look) * damp(0.08, dt), -5 * dt, 5 * dt);
  if (M.style === "stumble") return stumble(M, m, yaw);
  const end = Math.max(M.len, M.fall + M.rise), t = M.t;
  const ch = channels(M, t);
  const gaze = 0.3 + 0.6 * smooth(M.fall, M.fall + 0.4, t);
  lay(m.sk, M.pose, M.fk, ch, yaw, M.side, M.look, gaze);
  const w = (M.w = smooth(0, Math.min(0.16, M.fall * 0.5), t) * (1 - smooth(end - 0.22, end + 0.12, t)) * (1 - M.out));
  if (w <= 0) return;
  if (w >= 1) copy(m.base, M.pose); else blend(m.base, m.base, M.pose, w);
  fkOf(m.sk, m.base, m.fk);
}

// ---- the stumble, over locomotion's legs
const R = new Float64Array(4), L0 = new Float64Array(2), feet = new Float64Array(6), fq = [new Float64Array(4), new Float64Array(4)];
const keep = new Float32Array(20), ARMS = [[8, 9, 10, 11, 16], [18, 19, 20, 21, 26]], G0 = v3(), G1 = v3(), K0 = q4(), K1 = q4(), P0 = v3(), P1 = v3();
function tip(rig, pose, fk, b, x, y, z) {
  qexp(R, 0, x, y, z); rotateGlobal(pose, fk, b, R);
  if (b === 1) for (let k = 0; k < 4; k++) fk.gq[4 + k] = pose.q[4 + k]; else forwardBone(rig, pose.q, fk, b);
}

function stumble(M, m, yaw) {
  const t = M.t, len = Math.max(0.4, M.len), gone = 1 - M.out;
  // Thrown out at once, off balance through the middle, gathered by the end.
  const grab = smooth(0, 0.1, t) * (1 - smooth(0.18, Math.min(0.5, len * 0.6), t)) * gone;
  const fall = smooth(0.02, Math.min(0.24, len * 0.4), t) * (1 - smooth(len * 0.5, len + 0.15, t)) * gone;
  const w = (M.w = Math.max(grab, fall));
  if (w < 0.005) return;
  const sk = m.sk, rig = sk.rig, pose = m.base, fk = m.fk, g = fk.gp, q = pose.q, z = sizeOf(sk), L = z.leg, A = z.arm;
  const hip = yawOf(g, 12, 22), aim = hip + clamp(wrap(yaw - hip), -1.0, 1.0);
  const ax = Math.sin(aim), az = Math.cos(aim);
  for (let i = 0; i < 2; i++) {
    const Lg = rig.legs[i];
    for (let k = 0; k < 3; k++) feet[i * 3 + k] = g[Lg.ft * 3 + k];
    for (let k = 0; k < 4; k++) fq[i][k] = fk.gq[Lg.ft * 4 + k];
  }
  leanOf(g, L0);
  const had = L0[0] * ax + L0[1] * az;
  // Each catching step jolts him.
  const jolt = Math.sin(t * 17 + M.seed) * 0.06 * fall;
  const want = 0.1 + 0.95 * M.deep;
  const add = clamp(want - had, 0, 0.85) * Math.max(fall, 0.8 * grab) + jolt;
  const sink = clamp(pose.p[1] - z.tall * (0.66 - 0.1 * (M.deep - 0.85)), 0, 0.28 * L) * fall + 0.03 * L * grab;
  // Weight thrown toward where the carrier was.
  const sway = (0.12 * grab + 0.1 * Math.sin(t * 9) * fall) * M.side;
  pose.p[1] -= sink; pose.p[0] += az * 0.06 * L * M.side * grab; pose.p[2] -= ax * 0.06 * L * M.side * grab;
  g[3] = pose.p[0]; g[4] = pose.p[1]; g[5] = pose.p[2];
  const dx = ax * add + az * sway, dz = az * add - ax * sway;
  const twist = clamp(M.look, -0.8, 0.8) * 0.6 * w + 0.25 * M.side * grab;
  tip(rig, pose, fk, 1, dz * 0.5, 0, -dx * 0.5);
  const k = 0.5 / z.gain / 3;
  for (let b = 2; b <= 4; b++) { forwardBone(rig, q, fk, b); tip(rig, pose, fk, b, dz * k, twist / 3, -dx * k); }
  const look = clamp(M.look - twist, -0.8, 0.8) * w;
  forwardBone(rig, q, fk, 5); tip(rig, pose, fk, 5, -dz * 0.3, look * 0.4, dx * 0.3);
  forwardBone(rig, q, fk, 6); tip(rig, pose, fk, 6, -dz * 0.45, look * 0.6, dx * 0.45);
  forwardBones(rig, q, fk, 7, 28);
  for (let i = 0; i < 2; i++) {
    const Lg = rig.legs[i], lift = feet[i * 3 + 1] - Lg.ankleH;
    solveLeg(rig, pose, fk, Lg, feet[i * 3], feet[i * 3 + 1] - sink * 0.8 * smooth(0.2, 0.5, lift), feet[i * 3 + 2], 0, fq[i]);
  }
  // The near arm grabs and is dragged round after the carrier; the other
  // reaches for the turf to catch him.
  const to = hip + clamp(wrap(yaw - hip) + M.look, -1.5, 1.5);
  for (let i = 0; i < 2; i++) {
    const S = sk.sides[i], sg = S.sg, near = sg === M.side, a = S.arm.a * 3, h = S.hand * 3, b = S.arm.b * 3;
    const wa = near ? Math.max(grab, 0.7 * fall) : Math.max(0.8 * grab, 0.9 * fall);
    if (wa < 0.01) continue;
    const B = ARMS[i];
    for (let j = 0; j < 5; j++) for (let c = 0; c < 4; c++) keep[j * 4 + c] = q[B[j] * 4 + c];
    vset(G0, g[h] - g[a], g[h + 1] - g[a + 1], g[h + 2] - g[a + 2]);
    vnorm(vset(V, G0[0], G0[1], G0[2]));
    vperp(vset(P0, g[b] - g[a], g[b + 1] - g[a + 1], g[b + 2] - g[a + 2]), V);
    P0[0] += az * sg * 0.05; P0[1] -= 0.06; P0[2] -= ax * sg * 0.05; vnorm(P0);
    getG(K0, fk, S.hand);
    const rel = clamp(wrap(to - aim) * sg, -0.4, 1.5), ry = aim + rel * sg + (near ? 0 : sg * 0.35);
    let gx = Math.sin(ry) * 0.95 * A, gy = -0.2 * A, gz = Math.cos(ry) * 0.95 * A;
    const caught = near ? 0 : smooth(0.08, 0.25, t);
    if (near) {
      // Flung out wide for balance once the grab has failed.
      const u = smooth(0.2, 0.45, t);
      gx = lerp(gx, (az * sg * 0.8 + ax * 0.2) * A, u); gy = lerp(gy, -0.35 * A, u); gz = lerp(gz, (-ax * sg * 0.8 + az * 0.2) * A, u);
    } else {
      gx = lerp(gx, (az * sg * 0.25 + ax * 0.45) * A, caught); gy = lerp(gy, -1.0 * A, caught); gz = lerp(gz, (-ax * sg * 0.25 + az * 0.45) * A, caught);
    }
    vmix(G1, G0, vset(G1, gx, gy, gz), wa);
    vnorm(vmix(P1, P0, vnorm(vset(P1, az * sg * 0.7 - ax * 0.4, -0.6, -ax * sg * 0.7 - az * 0.4)), smooth(0, 0.7, wa)));
    arm(sk, pose, fk, S, g[a] + G1[0], Math.max(0.07 * L, g[a + 1] + G1[1]), g[a + 2] + G1[2], P1, caught * 0.6, near ? 0.9 * grab + 0.3 : 0.2, ax, az);
    getG(K1, fk, S.hand); setG(sk, pose, fk, S.hand, qmix(K1, K0, K1, smooth(0, 0.8, wa)));
    if (wa < 0.3) { const kk = smooth(0, 0.3, wa); for (let j = 0; j < 5; j++) qnlerp(q, B[j] * 4, keep, j * 4, q, B[j] * 4, kk); }
  }
  fkOf(sk, pose, fk);
}
