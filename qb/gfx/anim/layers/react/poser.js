// Builds a pose from a few numbers: how a man stands, bends and holds his
// hands. Every length comes from his skeleton, so another sculpt fits.
import { clamp, lerp, ease, ramp, damp, wrap, q4, v3, qcopy, qput, qmul, qrel, yawOf, vnorm, vset, vmix, vperp, fk1, setG, getG, getP, limbIn, limbV, atGV, qframeV, qfromtoV, qrotV, qunrotV, vcopy, vnormV, vsub, kinIn, put3, put1, qyprNow, qmixNow, qaxisNow, UP, AHEAD, load3, load4 } from "./kin.js";
import { hypot2 } from "../../locomotion/hypot.js";

// ---- Body channels. Lengths are shares of his leg; angles radians.
// Sideways ones count toward the leading hand.
export const DROP = 0; // hips below a tall stand
export const SHIFT = 1; // hips toward the leading side
export const FORE = 2; // hips forward
export const LIFT = 3; // off the turf
export const LEAN = 4; // trunk forward
export const ROUND = 5; // upper back rounded
export const TWIST = 6; // chest turned toward the leading side
export const TILT = 7; // trunk tipped toward the leading side
export const HYAW = 8, HPITCH = 9, HROLL = 10; // head: toward lead, down, toward lead
export const SHRUG = 11, HUNCH = 12; // shoulders up, forward
export const WIDE = 13, STAG = 14, TOE = 15, KNEES = 16; // stance
export const GAZE = 17; // share of the head given to what he watches
export const HEEL = 18; // up on his toes
export const NCH = 19;

// ---- Where a hand is held. x runs outward.
export const ARM = 0; // wrist from the shoulder, in arm lengths
export const CHEST = 1; // palm: x in half chests, y below the shoulders in torsos, z off the chest in arms
export const HEAD = 2; // palm from the helmet's middle, in helmet radii
export const HIP = 3; // palm: x in half chests, y above the hips in torsos, z in chest depths
export const KNEE = 4; // palm: x outward, y down the thigh (1 = knee), z off it
export const AIM = 5; // wrist along what he points at: x reach, y up, z outward

const A_ON = 0, A_AT = 1, A_X = 2, A_PX = 5, A_FX = 8, A_NX = 11, A_HW = 14, A_CURL = 15, A_LEVEL = 16, A_B = 17, A_BW = 21;
const NA = 22;

export function createShape() {
  return { c: new Float64Array(NCH), a: [new Float64Array(NA), new Float64Array(NA)], flip: 1, ball: 0 };
}
export function resetShape(S) {
  const c = S.c;
  c.fill(0);
  c[DROP] = 0.035; c[LEAN] = 0.05; c[WIDE] = 0.2; c[TOE] = 0.22; c[KNEES] = 0.15; c[GAZE] = 1;
  for (let i = 0; i < 2; i++) {
    const a = S.a[i];
    a.fill(0);
    a[A_ON] = 1; a[A_X] = 0.14; a[A_X + 1] = -0.9; a[A_X + 2] = 0.08;
    a[A_PX] = 0.35; a[A_PX + 1] = -0.2; a[A_PX + 2] = -1;
    a[A_CURL] = 0.3; a[A_LEVEL] = 0.6;
  }
  S.ball = 0;
  return S;
}
// Sets hand i (0 leads).
export function hand(S, i, at, x, y, z, px = 0.6, py = -0.6, pz = -0.3, curl = 0.3) {
  const a = S.a[i];
  a[A_ON] = 1; a[A_AT] = at; a[A_X] = x; a[A_X + 1] = y; a[A_X + 2] = z;
  a[A_PX] = px; a[A_PX + 1] = py; a[A_PX + 2] = pz;
  a[A_CURL] = curl; a[A_HW] = 0; a[A_BW] = 0;
  a[A_LEVEL] = at === ARM ? 0.6 : 0;
  return a;
}
// A second spot the hand travels toward by `w`, across anchors.
export function toward(a, w, at, x, y, z) { a[A_BW] = w; a[A_B] = at; a[A_B + 1] = x; a[A_B + 2] = y; a[A_B + 3] = z; return a; }
// Fingers and palm directions.
export function palm(a, fx, fy, fz, nx, ny, nz, w = 1) {
  a[A_FX] = fx; a[A_FX + 1] = fy; a[A_FX + 2] = fz; a[A_NX] = nx; a[A_NX + 1] = ny; a[A_NX + 2] = nz; a[A_HW] = w;
  return a;
}
export const free = (S, i, w = 0) => { S.a[i][A_ON] = w; };
export const weightOf = (a, w) => { a[A_ON] = w; return a; };
export const level = (a, w) => { a[A_LEVEL] = w; return a; };

// ---- Per-man state.
const armState = () => ({ p: v3(), e: v3(), q: q4(), dp: v3(), de: v3(), dq: q4(), w: 0, dw: 0, curl: 0, dc: 0, live: false, pole: new Float64Array(8) });
export function createBody() {
  return {
    c: new Float64Array(NCH), dc: new Float64Array(NCH), carry: 0, jump: false, live: false,
    arms: [armState(), armState()],
    feet: [0, 1].map(() => ({ x: 0, y: 0, yaw: 0, sx: 0, sy: 0, syaw: 0, u: -1, dur: 0.3, lift: 0 })),
    planted: false, yaw: 0, gaze: 0, nod: 0, gazeW: 0, aimRel: 0, aimHi: 0, rel: 0,
    // What the controller asks.
    w: 0, stand: 0, keepFeet: false, face: 0, look: 0, lookW: 0, lookDown: 0, aim: 0, aimUp: 0,
    freeArm: [1, 1], amp: 1, ballPole: new Float64Array(8), flip: 1, blend: 0.35, carryT: 0,
    held: { p: v3(), e: v3(), dp: v3(), de: v3(), live: false, jump: false },
  };
}
export function resetBody(B) {
  B.live = B.planted = B.jump = B.held.live = B.held.jump = false; B.carry = 0; B.gazeW = 0; B.gaze = B.nod = 0; B.w = B.stand = 0;
  for (const a of B.arms) { a.live = false; a.w = a.dw = 0; }
}

const q0 = q4(), q1 = q4(), q2 = q4(), q3 = q4(), t0 = v3(), t1 = v3(), t2 = v3(), t3 = v3(), t4 = v3();
const G = [0, 1, 2, 3, 4, 5, 6].map(q4), N6 = [0, 1, 2, 3, 4, 5, 6].map(q4);
const cq = q4(), uq = q4(), fq = q4(), hq = q4(), pq = q4();
const footT = [v3(), v3()], footQ = [q4(), q4()], toeQ = [q4(), q4()], kneeP = [v3(), v3()], baseFoot = [v3(), v3()], baseFootQ = [q4(), q4()], baseToeQ = [q4(), q4()], baseKnee = [v3(), v3()];
const mid = v3(), headC = v3(), aimD = v3();
const keep = new Float32Array(24);
const ID = q4();

function local(o, f, F) {
  const c = Math.cos(f.face), s = Math.sin(f.face), dx = (F.x - f.x) / f.k, dy = (F.y - f.y) / f.k;
  o[0] = -dx * s + dy * c; o[2] = dx * c + dy * s;
  return o;
}
function worldX(f, x, z) { return f.x + (z * Math.cos(f.face) - x * Math.sin(f.face)) * f.k; }
function worldY(f, x, z) { return f.y + (z * Math.sin(f.face) + x * Math.cos(f.face)) * f.k; }

function mixLocal(q, i, from, o) {
  qcopy(q3, from, o); qcopy(q2, q, i * 4); qput(q, i * 4, qmixNow(q2, q3, q2));
}

// Resolves an anchor to a rig-space point. `isPalm` says
// whether it is the palm's middle.
let isPalm = false;
function spot(o, sk, fk, i, a, k, F) {
  const at = a[k], x = a[k + 1], y = a[k + 2], z = a[k + 3];
  const S = sk.sides[i], sg = S.sg, L = S.arm.lu + S.arm.ll, C = sk.chest;
  isPalm = true;
  switch (at) {
    case ARM:
      isPalm = false;
      put3(sg * x * L, y * L, z * L); qrotV(o, F, kinIn);
      o[0] += fk.gp[S.arm.a * 3]; o[1] += fk.gp[S.arm.a * 3 + 1]; o[2] += fk.gp[S.arm.a * 3 + 2];
      return o;
    case CHEST: {
      // Measured from the shoulder line, out from the chest's surface.
      const front = C.front - (sk.shoulder[2] - sk.chestAt[2]);
      put3(sg * x * C.half, y * sk.torso, front + z * L); qrotV(o, cq, kinIn);
      o[0] += mid[0]; o[1] += mid[1]; o[2] += mid[2];
      return o;
    }
    case HEAD: {
      const r = sk.head.radius;
      put3(sg * x * r, y * r, z * r); qrotV(o, hq, kinIn);
      o[0] += headC[0]; o[1] += headC[1]; o[2] += headC[2];
      return o;
    }
    case HIP:
      put3(sg * x * C.half, y * sk.torso, z * C.front); qrotV(o, pq, kinIn);
      o[0] += fk.gp[3]; o[1] += fk.gp[4]; o[2] += fk.gp[5];
      return o;
    case KNEE: {
      const h = S.leg.a * 3, k = S.leg.b * 3, g = fk.gp, th = S.leg.lu;
      vsub(t4, g, k, g, h); vnorm(t4);
      // Off the top of the thigh.
      put3(0, 0.6, 1); qrotV(o, uq, kinIn); vnorm(vperp(o, t4), 0, 0, 1);
      const ox = o[0] * z * th, oy = o[1] * z * th, oz = o[2] * z * th;
      put3(sg * x * th, 0, 0); qrotV(o, uq, kinIn);
      o[0] += g[h] + (g[k] - g[h]) * y + ox; o[1] += g[h + 1] + (g[k + 1] - g[h + 1]) * y + oy; o[2] += g[h + 2] + (g[k + 2] - g[h + 2]) * y + oz;
      return o;
    }
    default: {
      isPalm = false;
      // aimD in rig space; sideways across it.
      vnorm(vset(t4, aimD[2], 0, -aimD[0]), 1, 0, 0);
      const side = sg * z * L;
      o[0] = fk.gp[S.arm.a * 3] + aimD[0] * x * L + t4[0] * side;
      o[1] = fk.gp[S.arm.a * 3 + 1] + aimD[1] * x * L + y * L;
      o[2] = fk.gp[S.arm.a * 3 + 2] + aimD[2] * x * L + t4[2] * side;
      return o;
    }
  }
}

const R = { p: v3(), e: v3(), q: q4(), w: 0, curl: 0 };
const from = v3(), sp0 = v3(), sp1 = v3(), dirF = v3(), dirN = v3(), rq = q4(), rq2 = q4();

// Keeps a wrist out of the trunk.
function clearTrunk(sk, fk, o, i) {
  const C = sk.chest, g = fk.gp, arm = sk.sides[i].arm, r = 0.07 * (arm.lu + arm.ll);
  qunrotV(t4, cq, vsub(t4, o, 0, g, 12));
  const top = sk.shoulder[1] - sk.chestAt[1];
  const w = ramp(-0.45 * sk.torso - 0.1, -0.3 * sk.torso, t4[1]) * (1 - ramp(top * 0.85, top * 1.25, t4[1]));
  if (w <= 0) return;
  const mz = (C.front - C.back) / 2, a = C.half * 0.92 + r, b = (C.front + C.back) / 2 + r;
  const ex = t4[0] / a, ez = (t4[2] - mz) / b, e = ex * ex + ez * ez;
  if (e >= 1) return;
  // Out the front, or the side when well off to it.
  const side = ramp(0.55, 0.9, Math.abs(ex));
  const fz = mz + b * Math.sqrt(Math.max(0, 1 - ex * ex));
  const k = 1 / Math.sqrt(Math.max(e, 0.04));
  const nx = lerp(t4[0], t4[0] * k, side), nz = lerp(fz, mz + (t4[2] - mz) * k, side);
  put3((nx - t4[0]) * w, 0, (nz - t4[2]) * w); qrotV(t4, cq, kinIn);
  o[0] += t4[0]; o[1] += t4[1]; o[2] += t4[2];
}

// The arm a shape asks for, against the shoulder.
function resolve(sk, fk, i, a) {
  const S = sk.sides[i], sg = S.sg, sh = S.arm.a * 3, g = fk.gp, L = S.arm.lu + S.arm.ll;
  put1(a[A_LEVEL]); qmixNow(fq, cq, uq);
  const F = a[A_AT] === HEAD ? hq : a[A_AT] === HIP ? pq : fq;
  let given = a[A_HW] > 0;
  if (given) {
    put3(sg * a[A_FX], a[A_FX + 1], a[A_FX + 2]); qrotV(dirF, F, kinIn); vnorm(dirF);
    put3(sg * a[A_NX], a[A_NX + 1], a[A_NX + 2]); qrotV(dirN, F, kinIn); vnorm(dirN, -sg, 0, 0);
  }
  spot(sp0, sk, fk, i, a, A_AT, fq);
  if (isPalm) backOff(sp0, S, g, sh, given);
  if (a[A_BW] > 0) {
    spot(sp1, sk, fk, i, a, A_B, fq);
    if (isPalm) backOff(sp1, S, g, sh, given);
    vmix(sp0, sp0, sp1, a[A_BW]);
  }
  if (a[A_AT] !== KNEE) clearTrunk(sk, fk, sp0, i);
  vsub(R.p, sp0, 0, g, sh);
  put3(sg * a[A_PX], a[A_PX + 1], a[A_PX + 2]); qrotV(R.e, fq, kinIn);
  vnorm(vcopy(t0, R.p));
  vnorm(vperp(R.e, t0), sg, 0, 0);
  // A straight wrist, thumb leading the bend, unless told otherwise.
  const r = clamp(Math.sqrt(R.p[0] ** 2 + R.p[1] ** 2 + R.p[2] ** 2), 0.3 * L, L * 0.99);
  const x = (S.arm.lu ** 2 - S.arm.ll ** 2 + r * r) / (2 * r), h = Math.sqrt(Math.max(0, S.arm.lu ** 2 - x * x));
  vnorm(vset(t1, t0[0] * (r - x) - R.e[0] * h, t0[1] * (r - x) - R.e[1] * h, t0[2] * (r - x) - R.e[2] * h));
  vset(t2, (R.e[1] * t0[2] - R.e[2] * t0[1]) * sg, (R.e[2] * t0[0] - R.e[0] * t0[2]) * sg, (R.e[0] * t0[1] - R.e[1] * t0[0]) * sg);
  qmul(R.q, qframeV(rq, t1, t2), load4(S.invHand));
  if (given) {
    qmul(rq2, qframeV(rq, dirF, dirN), load4(S.invHand));
    put1(a[A_HW]); qmixNow(R.q, R.q, rq2);
  }
  R.w = a[A_ON]; R.curl = a[A_CURL];
  return R;
}
function backOff(o, S, g, sh, given) {
  if (given) { o[0] -= dirF[0] * S.palmLen; o[1] -= dirF[1] * S.palmLen; o[2] -= dirF[2] * S.palmLen; return; }
  vnorm(vsub(t4, o, 0, g, sh));
  o[0] -= t4[0] * S.palmLen; o[1] -= t4[1] * S.palmLen; o[2] -= t4[2] * S.palmLen;
}

const ARM_BONES = [[8, 9, 10, 11, 16], [18, 19, 20, 21, 26]];
const aq = q4(), bq = q4(), fa = v3(), hf = v3(), th0 = v3(), th1 = v3();

// The way a hand goes from a to b: bowed out and forward of the shoulder,
// and never through it. In rig space, `sg` the side.
function swing(o, a, b, S) {
  const w = layIn[1], sg = S.sg, L = S.arm.lu + S.arm.ll;
  const r0 = Math.sqrt(a[0] ** 2 + a[1] ** 2 + a[2] ** 2) || 1e-3, r1 = Math.sqrt(b[0] ** 2 + b[1] ** 2 + b[2] ** 2) || 1e-3;
  const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, mz = (a[2] + b[2]) / 2;
  const half = Math.sqrt((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2 + (b[2] - a[2]) ** 2) / 2;
  const mid = Math.sqrt(mx * mx + my * my + mz * mz), want = Math.max((r0 + r1) / 2 * 0.9, 0.55 * L);
  // How far the middle of the straight way falls short.
  const short = Math.max(0, want - mid) + 0.15 * half;
  put3(sg * 0.6, -0.1, 0.8); qrotV(t3, uq, kinIn);
  const bias = 0.5 * L;
  vnorm(vset(t3, mx + t3[0] * bias, my + t3[1] * bias, mz + t3[2] * bias));
  const k = 4 * w * (1 - w) * Math.min(short, 0.8 * L);
  for (let c = 0; c < 3; c++) o[c] = a[c] + (b[c] - a[c]) * w + t3[c] * k;
  return o;
}

const ROLL = 2.25; // radians a hand rolls off the elbow's neutral
const rolled = new Float64Array(1);
// How far hand `aq` is rolled about forearm `fa`, into `rolled`.
function rollOf(S) {
  qrotV(th1, qmul(q1, qfromtoV(q1, hf, fa), aq), load3(S.thumb));
  vnormV(vperp(th1, fa), th0);
  const cr = (th0[1] * th1[2] - th0[2] * th1[1]) * fa[0] + (th0[2] * th1[0] - th0[0] * th1[2]) * fa[1] + (th0[0] * th1[1] - th0[1] * th1[0]) * fa[2];
  rolled[0] = Math.atan2(cr, th0[0] * th1[0] + th0[1] * th1[1] + th0[2] * th1[2]);
}

// Lays one arm by IK, mixed over what the pose has by `w`.
// p: wrist from the shoulder. `mem` is the caller's memory of the elbow
// (0..2), of the hand's roll (3) and of the hand against its forearm (4..7).
const layIn = new Float64Array(3); // curl, w, dt of layArm(); dt of stepFeet() and aimAt()
function layArm(sk, pose, fk, i, p, e, q, mem, keepCurl) {
  const curl = layIn[0], w = layIn[1], dt = layIn[2];
  const S = sk.sides[i], sg = S.sg, L = S.arm.lu + S.arm.ll, g = fk.gp, sh = S.arm.a * 3, el = S.arm.b * 3, wr = S.hand * 3;
  const ids = ARM_BONES[i];
  for (let k = 0; k < 5; k++) for (let c = 0; c < 4; c++) keep[k * 4 + c] = pose.q[ids[k] * 4 + c];
  vsub(sp0, g, wr, g, sh);
  getG(aq, fk, S.hand);
  if (w < 1) {
    // Round the outside of the shoulder, never through it.
    vnorm(vcopy(t0, sp0));
    const far = clamp(Math.sqrt((p[0] - sp0[0]) ** 2 + (p[1] - sp0[1]) ** 2 + (p[2] - sp0[2]) ** 2) / L, 0, 1.4), bow = 4 * w * (1 - w) * far;
    vperp(vsub(t2, g, el, g, sh), t0);
    put3(sg * 0.5, -0.5, -0.6); qrotV(t3, uq, kinIn);
    t2[0] += t3[0] * 0.08 * L; t2[1] += t3[1] * 0.08 * L; t2[2] += t3[2] * 0.08 * L;
    vnorm(vperp(t2, t0), sg, 0, 0);
    swing(sp1, sp0, p, S);
    put3(sg * 0.6, -0.6, -0.2); qrotV(t3, uq, kinIn);
    for (let c = 0; c < 3; c++) t2[c] = lerp(t2[c], e[c], w) + t3[c] * 0.4 * bow;
    put1(w); qmixNow(aq, aq, q);
  } else { vcopy(sp1, p); vcopy(t2, e); qcopy(aq, q); }
  vnorm(vcopy(t0, sp1));
  vnorm(vperp(t2, t0), sg, 0, 0);
  const known = mem && dt > 0 && (mem[0] || mem[1] || mem[2]);
  if (known) {
    // Elbows turn only so fast.
    vnormV(vperp(qrotV(t3, uq, mem), t0), t2);
    const d = clamp(t3[0] * t2[0] + t3[1] * t2[1] + t3[2] * t2[2], -1, 1), ang = Math.acos(d), max = 16 * dt;
    if (ang > max) vnormV(vperp(vmix(t2, t3, t2, max / ang), t0), t3);
  }
  if (mem) qunrotV(mem, uq, t2);
  limbIn[0] = g[sh] + sp1[0]; limbIn[1] = g[sh + 1] + sp1[1]; limbIn[2] = g[sh + 2] + sp1[2]; limbIn[3] = 0.03 * L; limbIn[4] = 0.28 * L;
  const sol = limbV(sk, pose, fk, S.arm, t2);
  vcopy(fa, sol.dir);
  // A wrist bends only so far.
  qrotV(hf, aq, load3(S.fwd));
  const d = clamp(hf[0] * fa[0] + hf[1] * fa[1] + hf[2] * fa[2], -1, 1), bend = Math.acos(d);
  if (bend > 1.15) {
    qfromtoV(bq, hf, fa);
    put1((bend - 1.15) / bend); qmixNow(bq, ID, bq);
    qmul(aq, bq, aq);
    qrotV(hf, aq, load3(S.fwd));
  }
  // The forearm takes part of the roll.
  getG(bq, fk, S.arm.b);
  vnorm(vperp(qrotV(th0, bq, load3(S.thumb)), fa), 1, 0, 0);
  // A wrist rolls only so far and turns only so fast, so that two poses
  // mixed half a turn apart never flip the hand.
  rollOf(S);
  let roll = rolled[0], to = clamp(roll, -ROLL, ROLL);
  if (known) {
    const was = mem[3], on = was + wrap(roll - was), most = 22 * dt;
    // Past the limit it waits there, until it is far enough round to come back.
    if (Math.abs(to) >= ROLL && Math.abs(on) < 3.8) to = clamp(on, -ROLL, ROLL);
    to = was + clamp(to - was, -most, most);
  }
  if (to !== roll) { put1(to - roll); qmul(aq, qaxisNow(q1, fa), aq); roll = to; }
  qrel(q2, bq, aq);
  if (known) {
    qcopy(q3, mem, 4);
    const ang = 2 * Math.acos(Math.min(1, Math.abs(q3[0] * q2[0] + q3[1] * q2[1] + q3[2] * q2[2] + q3[3] * q2[3]))), most = 26 * dt;
    if (ang > most) {
      put1(most / ang); qmixNow(q2, q3, q2);
      qmul(aq, bq, q2); qrotV(hf, aq, load3(S.fwd));
      rollOf(S); roll = rolled[0];
    }
  }
  if (mem) { mem[3] = roll; qput(mem, 4, q2); }
  roll = clamp(roll, -1.7, 1.7) * 0.55;
  put1(roll); setG(sk, pose, fk, S.arm.b, qmul(bq, qaxisNow(q1, fa), bq));
  setG(sk, pose, fk, S.hand, aq);
  if (!keepCurl) { put1(curl); qput(pose.q, S.fingers * 4, qaxisNow(q1, load3(S.curl))); }
  qcopy(q1, pose.q, S.arm.a * 4);
  qrotV(t3, q1, load3(S.arm.U));
  put1(0.45); qput(pose.q, S.pad * 4, qmixNow(q1, ID, qfromtoV(q1, load3(S.arm.U), t3)));
  // Meet the pose beneath exactly.
  const k = Math.min(1, w / 0.25);
  if (w < 1) for (let j = 0; j < 5; j++) { put1(j === 3 ? w : k); mixLocal(pose.q, ids[j], keep, j * 4); }
  for (let j = 0; j < 5; j++) fk1(sk, pose, fk, ids[j]);
}

// ---- Feet on the turf.
function homeOf(o, B, c, sk, i, f) {
  const yaw = B.yaw;
  const S = sk.sides[i], L = S.leg.reach, lead = B.flip;
  const x = S.sg * Math.max(c[WIDE] * L, sk.hip[0] * 0.9), z = S.sg * lead * c[STAG] * L * 0.5;
  const cs = Math.cos(yaw), sn = Math.sin(yaw);
  o[0] = f.x + (z * cs - x * sn) * f.k; o[1] = f.y + (z * sn + x * cs) * f.k; o[2] = yaw + S.sg * c[TOE];
  return o;
}
const home = v3();
function stepFeet(B, sk, f, snap) {
  const dt = layIn[2];
  const c = B.c, L = sk.sides[0].leg.reach * f.k;
  let busy = -1, worst = -1, far = 0;
  for (let i = 0; i < 2; i++) {
    const F = B.feet[i];
    homeOf(home, B, c, sk, i, f);
    if (snap) { F.x = home[0]; F.y = home[1]; F.yaw = home[2]; F.u = -1; F.lift = 0; continue; }
    const dx = home[0] - F.x, dy = home[1] - F.y, off = hypot2(dx, dy) / L, turn = wrap(home[2] - F.yaw);
    if (F.u >= 0) {
      F.u = Math.min(1, F.u + dt / F.dur);
      const e = ease(F.u);
      F.x = lerp(F.sx, home[0], e); F.y = lerp(F.sy, home[1], e); F.yaw = F.syaw + wrap(home[2] - F.syaw) * e;
      F.lift = Math.sin(Math.PI * F.u) * F.h;
      if (F.u >= 1) { F.u = -1; F.lift = 0; } else busy = i;
      continue;
    }
    F.lift = Math.max(0, F.lift - dt * 0.8);
    // A foot left far behind is dragged along until it can step.
    if (off > 0.5) { const k = 1 - 0.5 / off; F.x += dx * k; F.y += dy * k; }
    if (Math.abs(turn) > 1.2) F.yaw += turn - Math.sign(turn) * 1.2;
    const d = off + Math.abs(turn) * 0.3;
    if (d > far) { far = d; worst = i; }
  }
  if (snap || worst < 0 || far <= 0.13 || c[LIFT] >= 0.02) return;
  // In a hurry the second foot leaves before the first is down.
  if (busy >= 0 && !(far > 0.35 && B.feet[busy].u > 0.55)) return;
  const F = B.feet[worst];
  F.sx = F.x; F.sy = F.y; F.syaw = F.yaw; F.u = 0;
  F.dur = far > 0.4 ? 0.22 : clamp(0.2 + far * 0.35, 0.22, 0.32); F.h = clamp(0.04 + far * 0.15, 0.05, 0.1);
}

const SHARE = [0, 0, 0.3, 0.65, 1];
const SPINE_R = [0, 0, 0.1, 0.5, 1];

// Poses `pose` (FK fresh in `fk`) toward shape S. B holds the weights.
export function poseBody(B, S, sk, pose, fk, f, dt, snap) {
  const w = B.w;
  if (w <= 0.001) { B.live = false; B.planted = false; B.arms[0].live = B.arms[1].live = false; return; }
  const first = snap || !B.live;
  const fl = S.flip;
  B.flip = fl;
  // Channels, with the sideways ones in rig terms.
  const c = B.c, src = S.c;
  const jump = B.jump && !first;
  B.jump = false;
  if (jump) { for (let k = 0; k < NCH; k++) B.dc[k] = c[k]; B.carry = 1; B.carryT = 0; }
  if (first) B.carry = 0;
  else if (B.carry > 0) { B.carryT += dt; B.carry = 1 - ease(B.carryT / (B.blend || 0.35)); }
  for (let k = 0; k < NCH; k++) {
    let v = src[k];
    if (k === SHIFT || k === TWIST || k === TILT || k === HYAW || k === HROLL) v *= fl;
    if (jump) B.dc[k] -= v;
    c[k] = B.carry > 0 ? v + B.dc[k] * B.carry : v;
  }
  B.live = true;

  const legL = sk.sides[0].leg.reach, ankle = sk.sides[0].ankle, g = fk.gp;
  for (let i = 1; i <= 6; i++) getG(G[i], fk, i);
  const baseYaw = yawOf(G[1]);
  const st = B.keepFeet ? 0 : ease(B.stand) * w;
  const hipW = ease(B.stand) * w;

  // The way the hips face.
  let want = B.face - f.face;
  if (B.planted && !snap && st > 0.001) {
    // The hips wait a little for the feet.
    const a0 = B.feet[0].yaw - c[TOE], a1 = B.feet[1].yaw + c[TOE], mid0 = a0 + wrap(a1 - a0) / 2 - f.face;
    want = mid0 + clamp(wrap(want - mid0), -0.9, 0.9);
  }
  let rel = wrap(want - baseYaw);
  // Half turned, keep going round the same way.
  if (!first && st < 0.999 && Math.abs(rel - B.rel) > 4) rel += rel < B.rel ? 2 * Math.PI : -2 * Math.PI;
  B.rel = st >= 0.999 ? wrap(rel) : rel;
  B.yaw = f.face + baseYaw + rel * st;
  const yaw = B.yaw - f.face;

  // Feet.
  if (st > 0.001) {
    for (let i = 0; i < 2; i++) {
      const Sd = sk.sides[i];
      getP(baseFoot[i], fk, Sd.foot); getG(baseFootQ[i], fk, Sd.foot); getG(baseToeQ[i], fk, Sd.toe); getP(baseKnee[i], fk, Sd.leg.b);
      baseKnee[i][0] -= g[Sd.leg.a * 3]; baseKnee[i][1] -= g[Sd.leg.a * 3 + 1]; baseKnee[i][2] -= g[Sd.leg.a * 3 + 2];
    }
    if (!B.planted) {
      B.planted = true;
      if (snap || first && st > 0.9) { layIn[2] = 0; stepFeet(B, sk, f, true); }
      else for (let i = 0; i < 2; i++) {
        const F = B.feet[i], b = baseFoot[i];
        F.x = worldX(f, b[0], b[2]); F.y = worldY(f, b[0], b[2]);
        qrotV(t0, baseFootQ[i], AHEAD);
        F.yaw = f.face + Math.atan2(t0[0], t0[2]); F.u = -1; F.lift = clamp(b[1] - ankle, 0, 0.15) / legL;
      }
    }
    layIn[2] = dt; stepFeet(B, sk, f, snap);
  } else B.planted = false;

  bodyIn[0] = w; bodyIn[1] = st; bodyIn[2] = hipW; bodyIn[3] = yaw; bodyIn[4] = dt;
  poseTrunk(B);
  poseHips(B, sk, pose, fk, f);
  poseHead(B, sk, pose, fk, f, first);
  poseLegs(B, sk, pose, fk, f);
  poseArms(B, S, sk, pose, fk, f, first, jump);
}

// The parts of poseBody(), each small enough for V8 to inline its helpers.
const bodyIn = new Float64Array(5); // w, st, hipW, yaw, dt
// ---- Trunk.
function poseTrunk(B) {
  const w = bodyIn[0], st = bodyIn[1], hipW = bodyIn[2], yaw = bodyIn[3], dt = bodyIn[4], c = B.c;
  const lean = c[LEAN], rnd = c[ROUND], tw = c[TWIST], tilt = -c[TILT];
  const hipPitch = lean * 0.55, hipYaw = tw * 0.25, hipRoll = c[SHIFT] * 0.9;
  put3(yaw + hipYaw, hipPitch, hipRoll + tilt * 0.2); qyprNow(N6[1]);
  for (let i = 2; i <= 4; i++) {
    const s = SHARE[i];
    put3(yaw + lerp(hipYaw, tw, s), lerp(hipPitch, lean, s) + rnd * SPINE_R[i], lerp(hipRoll * 0.5 + tilt * 0.2, tilt, s)); qyprNow(N6[i]);
  }
  if (hipW < 1) {
    // On the move: bend what the stride already does.
    const cy = yawOf(G[4]);
    for (let i = 1; i <= 4; i++) {
      const s = i === 1 ? 0 : SHARE[i];
      if (i === 1) { qcopy(q1, G[1]); } else {
        const p = ((lean - 0.05) * 0.7 * s + rnd * SPINE_R[i] * 0.8) * B.amp, r = tilt * s * 0.7 * B.amp, y = tw * s * 0.8 * B.amp;
        put1(cy); qaxisNow(q2, UP); put3(y, p, r); qyprNow(q3); qmul(q1, q2, q3); put1(-cy); qmul(q1, q1, qaxisNow(q2, UP));
        qmul(q1, q1, G[i]);
      }
      put1(hipW); qmixNow(N6[i], q1, N6[i]);
    }
  }
  if (w < 1) { put1(w); for (let i = 1; i <= 4; i++) qmixNow(N6[i], G[i], N6[i]); }
}
// ---- Hips.
function poseHips(B, sk, pose, fk, f) {
  const w = bodyIn[0], st = bodyIn[1], hipW = bodyIn[2], yaw = bodyIn[3], dt = bodyIn[4], c = B.c;
  const legL = sk.sides[0].leg.reach, ankle = sk.sides[0].ankle, lean = c[LEAN], g = fk.gp;
  const tall = ankle + legL * 0.985 + (sk.rig.world[4] - sk.hip[1]);
  let px = pose.p[0], py = pose.p[1], pz = pose.p[2];
  const cs = Math.cos(yaw), sn = Math.sin(yaw);
  if (st > 0.001) {
    let cx = 0, cz = 0;
    for (let i = 0; i < 2; i++) {
      const F = B.feet[i], Sd = sk.sides[i], T = footT[i];
      local(T, f, F);
      cx += T[0] / 2; cz += T[2] / 2;
      const fy = F.yaw - f.face, up = Math.max(0, c[LIFT]) * legL, heel = clamp(c[HEEL] + (F.u >= 0 ? Math.sin(Math.PI * F.u) * 0.25 : 0) + Math.min(0.5, c[LIFT] * 4), 0, 0.7);
      put3(fy, heel, 0); qyprNow(footQ[i]);
      put3(fy, up > 0.01 ? heel * 0.6 : 0, 0); qyprNow(toeQ[i]);
      // Rising on the toes turns about the ball of the foot.
      const to = Sd.toeOff[2], on = (1 - Math.cos(heel)) * to - Math.sin(heel) * Sd.toeOff[1];
      T[1] = ankle + F.lift * legL + up + Math.sin(heel) * to;
      T[0] += Math.sin(fy) * on; T[2] += Math.cos(fy) * on;
    }
    const ox = c[SHIFT] * legL, oz = (c[FORE] - lean * 0.12) * legL;
    let tx = cx + ox * cs + oz * sn, tz = cz - ox * sn + oz * cs, ty = tall - c[DROP] * legL + Math.max(0, c[LIFT]) * legL + clamp(c[HEEL], 0, 0.7) * 0.1 * legL;
    // No higher than the legs reach.
    for (let i = 0; i < 2; i++) {
      const Sd = sk.sides[i], o = Sd.leg.a * 3, r = sk.rest;
      put3(r[o], r[o + 1], r[o + 2]); qrotV(t0, N6[1], kinIn);
      const dx = footT[i][0] - tx - t0[0], dz = footT[i][2] - tz - t0[2], rr = legL * 0.985;
      ty = Math.min(ty, footT[i][1] + Math.sqrt(Math.max(0.2 * rr * rr, rr * rr - dx * dx - dz * dz)) - t0[1]);
    }
    px = lerp(px, tx, st); py = lerp(py, ty, st); pz = lerp(pz, tz, st);
  } else if (B.keepFeet && hipW > 0) {
    for (let i = 0; i < 2; i++) {
      const Sd = sk.sides[i];
      getP(baseFoot[i], fk, Sd.foot); getG(baseFootQ[i], fk, Sd.foot); getG(baseToeQ[i], fk, Sd.toe); getP(baseKnee[i], fk, Sd.leg.b);
      baseKnee[i][0] -= g[Sd.leg.a * 3]; baseKnee[i][1] -= g[Sd.leg.a * 3 + 1]; baseKnee[i][2] -= g[Sd.leg.a * 3 + 2];
    }
    py -= Math.max(0, c[DROP] - 0.05) * legL * 0.6 * hipW;
  }
  pose.p[0] = px; pose.p[1] = py; pose.p[2] = pz;
}
// ---- Head.
function poseHead(B, sk, pose, fk, f, first) {
  const w = bodyIn[0], st = bodyIn[1], hipW = bodyIn[2], yaw = bodyIn[3], dt = bodyIn[4], c = B.c;
  const lean = c[LEAN], rnd = c[ROUND], tilt = -c[TILT];
  const chestYaw = yawOf(N6[4]);
  let gw = B.lookW * c[GAZE];
  let gy = wrap(B.look - f.face - chestYaw);
  // What is behind him is let go of.
  gw *= 1 - ramp(1.9, 2.6, Math.abs(gy));
  gy = clamp(gy, -1.25, 1.25);
  const kk = first ? 1 : damp(0.09, dt);
  B.gazeW += (gw - B.gazeW) * kk;
  if (gw > 0.01) { B.gaze += (gy - B.gaze) * (first || B.gazeW < 0.05 ? 1 : kk); B.nod += (B.lookDown - B.nod) * kk; }
  const hy = lerp(0, B.gaze, B.gazeW) + c[HYAW], hp = c[HPITCH] + B.nod * B.gazeW, hr = -c[HROLL];
  const chestPitch = lean + rnd;
  put3(chestYaw + hy * 0.4, chestPitch * 0.75 + hp * 0.4, tilt * 0.6 + hr * 0.4); qyprNow(N6[5]);
  put3(chestYaw + hy, chestPitch * 0.3 + hp, tilt * 0.3 + hr); qyprNow(N6[6]);
  if (hipW < 1) {
    // On the move the head keeps its own heading unless sent somewhere.
    const by = yawOf(G[6]);
    for (let i = 5; i <= 6; i++) {
      const s = i === 5 ? 0.45 : 1;
      const turn = clamp(wrap(chestYaw + hy - by), -1.3, 1.3) * B.gazeW + c[HYAW] * (1 - B.gazeW);
      const p = (c[HPITCH] + B.nod * B.gazeW + (lean - 0.05) * 0.3) * s;
      put1(by); qaxisNow(q2, UP); put3(turn * s, p, hr * s); qyprNow(q3); qmul(q1, q2, q3); put1(-by); qmul(q1, q1, qaxisNow(q2, UP));
      put1(hipW); qmixNow(N6[i], qmul(q1, q1, G[i]), N6[i]);
    }
  }
  if (w < 1) { put1(w); for (let i = 5; i <= 6; i++) qmixNow(N6[i], G[i], N6[i]); }
  for (let i = 1; i <= 6; i++) setG(sk, pose, fk, i, N6[i]);
}
// ---- Legs.
function poseLegs(B, sk, pose, fk, f) {
  const w = bodyIn[0], st = bodyIn[1], hipW = bodyIn[2], yaw = bodyIn[3], dt = bodyIn[4], c = B.c;
  const g = fk.gp;
  if (st > 0.001 || (B.keepFeet && hipW > 0)) {
    for (let i = 0; i < 2; i++) {
      const Sd = sk.sides[i], o = Sd.leg.a * 3;
      fk1(sk, pose, fk, Sd.leg.a);
      const b = baseFoot[i], T = footT[i];
      if (B.keepFeet) { vcopy(T, b); qcopy(footQ[i], baseFootQ[i]); qcopy(toeQ[i], baseToeQ[i]); }
      vnorm(vsub(t0, b, 0, g, o));
      vperp(baseKnee[i], t0);
      const fy = B.keepFeet ? yaw : B.feet[i].yaw - f.face + Sd.sg * c[KNEES];
      vset(t1, Math.sin(fy), 0.1, Math.cos(fy));
      vnorm(vperp(t1, t0), 0, 0, 1);
      baseKnee[i][0] += t1[0] * 0.05; baseKnee[i][1] += t1[1] * 0.05; baseKnee[i][2] += t1[2] * 0.05;
      vnorm(baseKnee[i], 0, 0, 1);
      if (B.keepFeet) vcopy(kneeP[i], baseKnee[i]);
      else {
        const far = hypot2(T[0] - b[0], T[2] - b[2]);
        vmix(T, b, T, st);
        T[1] += Math.min(0.06, far * 0.3) * Math.sin(Math.PI * st);
        vnorm(vmix(kneeP[i], baseKnee[i], t1, st), 0, 0, 1);
        put1(st); qmixNow(footQ[i], baseFootQ[i], footQ[i]); qmixNow(toeQ[i], baseToeQ[i], toeQ[i]);
        pose.c[i] = lerp(pose.c[i], B.feet[i].u >= 0 || c[LIFT] > 0.01 ? 0 : 1, st);
      }
      limbIn[0] = T[0]; limbIn[1] = T[1]; limbIn[2] = T[2]; limbIn[3] = 0.012; limbIn[4] = 0.2;
      limbV(sk, pose, fk, Sd.leg, kneeP[i]);
      setG(sk, pose, fk, Sd.foot, footQ[i]);
      setG(sk, pose, fk, Sd.toe, toeQ[i]);
    }
  } else for (let i = 0; i < 8; i++) fk1(sk, pose, fk, LEGS[i]);
}
// ---- Arms.
function poseArms(B, S, sk, pose, fk, f, first, jump) {
  const w = bodyIn[0], st = bodyIn[1], hipW = bodyIn[2], yaw = bodyIn[3], dt = bodyIn[4], c = B.c;
  const fl = S.flip, g = fk.gp;
  fk1(sk, pose, fk, 7); fk1(sk, pose, fk, 8); fk1(sk, pose, fk, 17); fk1(sk, pose, fk, 18);
  layIn[2] = dt; aimAt(B, fk, f, first || jump);
  frames(sk, fk, B);
  const lead = fl > 0 ? 0 : 1;
  for (let i = 0; i < 2; i++) {
    const Sd = sk.sides[i], a = S.a[i === lead ? 0 : 1], M = B.arms[i];
    // Shoulders rise with a raised arm.
    const raised = a[A_AT] === ARM ? ramp(-0.1, 0.8, a[A_X + 1]) : a[A_AT] === HEAD ? 0.6 : 0;
    const sh = (c[SHRUG] + raised * 0.22 * a[A_ON]) * w, hu = c[HUNCH] * w;
    qcopy(q0, pose.q, Sd.clav * 4);
    put1(hipW); qmixNow(q0, q0, ID);
    put3(-Sd.sg * hu, 0, Sd.sg * sh); qyprNow(q1);
    qput(pose.q, Sd.clav * 4, qmul(q0, q0, q1));
    for (let k = Sd.clav; k <= Sd.fingers; k++) fk1(sk, pose, fk, k);
    fk1(sk, pose, fk, Sd.pad);

    resolve(sk, fk, i, a);
    // Carried in the upright chest frame between moves.
    qunrotV(t0, uq, R.p); qunrotV(t1, uq, R.e); qrel(q0, uq, R.q);
    if (first || !M.live) { M.dp.fill(0); M.de.fill(0); qcopy(M.dq, ID); M.dw = M.dc = 0; M.pole.fill(0); M.live = true; }
    else if (jump) {
      for (let k = 0; k < 3; k++) { M.dp[k] = M.p[k] - t0[k]; M.de[k] = M.e[k] - t1[k]; }
      qcopy(M.dq, M.q); M.dw = M.w - R.w; M.dc = M.curl - R.curl;
    }
    const k = B.carry;
    if (k > 0) {
      for (let j = 0; j < 3; j++) { from[j] = t0[j] + M.dp[j]; t1[j] += M.de[j] * k; }
      // Swing wide on the way (in the upright frame).
      const d = Math.sqrt(M.dp[0] ** 2 + M.dp[1] ** 2 + M.dp[2] ** 2) / 2, L = Sd.arm.lu + Sd.arm.ll;
      vmix(t2, from, t0, 0.5);
      const mid0 = Math.sqrt(t2[0] ** 2 + t2[1] ** 2 + t2[2] ** 2);
      const rr = (Math.sqrt(from[0] ** 2 + from[1] ** 2 + from[2] ** 2) + Math.sqrt(t0[0] ** 2 + t0[1] ** 2 + t0[2] ** 2)) * 0.45;
      const bow = 4 * k * (1 - k) * Math.min(0.8 * L, Math.max(0, Math.max(rr, 0.55 * L) - mid0) + 0.2 * d);
      vnorm(vset(t2, t2[0] + Sd.sg * 0.3 * L, t2[1] - 0.05 * L, t2[2] + 0.4 * L));
      for (let j = 0; j < 3; j++) t0[j] += M.dp[j] * k + t2[j] * bow;
      put1(k); qmixNow(q0, q0, M.dq);
      R.w = clamp(R.w + M.dw * k, 0, 1); R.curl += M.dc * k;
    }
    vcopy(M.p, t0); vcopy(M.e, t1); qcopy(M.q, q0); M.w = R.w; M.curl = R.curl;
    const ww = R.w * B.freeArm[i] * w;
    if (ww <= 0.002) { M.pole.fill(0); continue; }
    qrotV(R.p, uq, t0); qrotV(R.e, uq, t1); qmul(R.q, uq, q0);
    layIn[0] = R.curl; layIn[1] = Math.min(1, ww); layIn[2] = first ? 0 : dt;
    layArm(sk, pose, fk, i, R.p, R.e, R.q, M.pole, false);
  }
  fk1(sk, pose, fk, 27);
  if (pose.s) { atGV(t0, fk, 20, load3(pose.s)); g[81] = t0[0]; g[82] = t0[1]; g[83] = t0[2]; }
}
const LEGS = [12, 13, 14, 15, 22, 23, 24, 25];

// He points only as far round as an arm goes, and swings there. What is
// behind him stays on the leading side.
function aimAt(B, fk, f, now) {
  const dt = layIn[2];
  const cy = yawOf(getG(q0, fk, 4)), fl = B.flip;
  let rel = wrap(B.aim - f.face - cy) * fl;
  if (rel < -2.3) rel += 2 * Math.PI;
  rel = clamp(rel, -0.75, 1.5) * fl;
  const up = clamp(B.aimUp, -0.6, 1.2);
  if (now) { B.aimRel = rel; B.aimHi = up; return; }
  const k = damp(0.07, dt), most = 7 * dt;
  B.aimRel += clamp((rel - B.aimRel) * k, -most, most);
  B.aimHi += (up - B.aimHi) * k;
}

function frames(sk, fk, B) {
  const g = fk.gp;
  getG(cq, fk, 4); getG(hq, fk, 6); getG(pq, fk, 1);
  put1(yawOf(cq)); qaxisNow(uq, UP);
  put1(yawOf(pq)); qaxisNow(q3, UP); put1(0.5); qmixNow(pq, q3, pq);
  vset(mid, (g[24] + g[54]) / 2, (g[25] + g[55]) / 2, (g[26] + g[56]) / 2);
  atGV(headC, fk, 6, load3(sk.head.mid));
  const ay = yawOf(cq) + B.aimRel, up = B.aimHi;
  vset(aimD, Math.sin(ay) * Math.cos(up), Math.sin(up), Math.cos(ay) * Math.cos(up));
}

// Moves the arm that holds the ball, after the hold has closed on it. The
// ball keeps its place in the hand. `to` is a hand set with hand().
const ballArm = new Float64Array(NA);
export const ballHand = { a: [ballArm, ballArm] };
export function carryBall(B, sk, pose, fk, f, dt, w, size, fresh) {
  const H = B.held;
  if (w <= 0.002) { B.ballPole.fill(0); H.live = H.jump = false; return; }
  frames(sk, fk, B);
  resolve(sk, fk, 1, ballArm);
  qunrotV(t0, uq, R.p); qunrotV(t1, uq, R.e);
  if (!H.live || fresh) { H.dp.fill(0); H.de.fill(0); H.live = true; }
  else if (H.jump) for (let j = 0; j < 3; j++) { H.dp[j] = H.p[j] - t0[j]; H.de[j] = H.e[j] - t1[j]; }
  H.jump = false;
  if (B.carry > 0) for (let j = 0; j < 3; j++) { t0[j] += H.dp[j] * B.carry; t1[j] += H.de[j] * B.carry; }
  vcopy(H.p, t0); vcopy(H.e, t1);
  qrotV(R.p, uq, t0); qrotV(R.e, uq, t1);
  layIn[0] = 0; layIn[1] = Math.min(1, w); layIn[2] = fresh ? 0 : dt;
  layArm(sk, pose, fk, 1, R.p, R.e, R.q, B.ballPole, true);
  // Cupped in the palm, the nose leading on from the fingers.
  const S = sk.sides[1], fit = Math.max(size, 0.6 * size + 0.12), k = ease(w * 1.4);
  for (let j = 0; j < 3; j++) pose.s[j] = lerp(pose.s[j], S.fwd[j] * 0.33 * fit + S.palm[j] * 0.27 * fit + S.thumb[j] * 0.05 * fit, k);
  vnorm(vset(t0, S.fwd[0] + S.palm[0] * 0.25, S.fwd[1] + S.palm[1] * 0.25, S.fwd[2] + S.palm[2] * 0.25));
  vnorm(vperp(vcopy(t1, load3(S.palm)), t0), 0, 1, 0);
  // Socket: +Z the nose, +Y into the palm.
  put3(t1[1] * t0[2] - t1[2] * t0[1], t1[2] * t0[0] - t1[0] * t0[2], t1[0] * t0[1] - t1[1] * t0[0]); qframeV(q0, t1, kinIn);
  put1(k); qput(pose.q, 108, qmixNow(q1, qcopy(q1, pose.q, 108), q0));
  fk1(sk, pose, fk, 27);
  atGV(t0, fk, 20, load3(pose.s));
  fk.gp[81] = t0[0]; fk.gp[82] = t0[1]; fk.gp[83] = t0[2];
}
