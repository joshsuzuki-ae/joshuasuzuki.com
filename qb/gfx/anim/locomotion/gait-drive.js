// How hard a runner drives, read from his velocity against what his body
// can give at that speed: a = A0 (1 - v / S). A committed drive keeps its
// forward lean, quick short steps and long arm swing for as long as the
// acceleration lasts, and rises out of it as he nears his top speed. A
// cruise at the same speed runs taller and easier.
import { clamp, smooth, wrap, damp, spring, qrot, qexp, qmul, qinvmul } from "./math.js";
import { sample } from "./library.js";
import { makePose, makeFK, forward } from "./rig.js";

// Capacity assumed for bodies that don't state one.
export const TOP = 9.8, A0 = 8.9;
const RAD = Math.PI / 180;

// Tuning.
export const TUNE = {
  lo: 0.2, hi: 0.75, // share of available acceleration that counts as driving
  rise: 0.07, fall: 0.28, drop: 0.07, // half lives of the posture
  linger: 0.5, // half life of the depth remembered on bodies with constant acceleration
  cad0: 3.62, cad1: 0.06, // steps a second while driving, by rig speed
  reach: 0.25, // longest driving step over its natural share
  duty: 0.5, // share of a stride mismatch taken by contact time
  pumpF: 0.22, pumpB: 0.4, open: 0.25, // arm swing added in front and behind
  easy: 0.1, // arm swing taken off a cruise
  leave: 0.95, // seconds into a start at which the cycles take over
  byStep: 0.6,
  after: 0.55, // depth kept just out of a break
};

// What a caller fills each frame and passes as inp.gait.
export const createGaitInput = () => ({ w: 0, arms: 1, most: 1, push: 0, top: TOP, accel: A0, measured: false, hold: 0, known: NaN, was: 0 });

const S = () => ({ x: 0, v: 0 });
export function createGait() {
  const G = { on: false, fresh: true, age: 0, w: 0, v0: 0, quick: 0, acc: 0, avail: A0, share: 0, effort: 0, work: 0, drive: 0,
    top: TOP, a0: A0, measured: false, hold: 0, u: 0, lean: 0, pace: 0, tilt: 0, keep: 0, calm: 0, bent: 0, cad: 0,
    mid: 0, half: 1, swung: false, pump: 0, armL: 0, armR: 0, want: 0, deep: 0,
    sw: S(), sWork: S(), sDeep: S(), sPace: S(), sArm: S(), sMid: S(), sHalf: S(), sPump: S(), sCalm: S() };
  return G;
}
export function resetGait(G) {
  G.on = false; G.fresh = true; G.swung = false; G.age = 0; G.w = 0; G.v0 = G.quick = G.acc = 0; G.share = G.effort = G.work = G.drive = 0;
  G.lean = G.pace = G.tilt = G.keep = G.calm = G.bent = G.pump = G.armL = G.armR = G.want = G.deep = 0; G.hold = 0;
  G.sw.x = G.sw.v = G.sWork.x = G.sWork.v = G.sDeep.x = G.sDeep.v = G.sPace.x = G.sPace.v = 0;
  G.sArm.x = G.sArm.v = G.sPump.x = G.sPump.v = G.sCalm.x = G.sCalm.v = G.sMid.v = G.sHalf.v = 0;
}
function ease(G, s, goal, half, dt) {
  if (G.fresh) { s.x = goal; s.v = 0; return goal; }
  return spring(s, goal, half, dt);
}

// Degrees a full drive leans beyond a cruise, by share of top speed.
// About 43 in all near 0.5 s, 38 at 1 s, 32 at 1.5 s, upright by 2.3 s.
const DEPTH = [0, 18, 0.15, 26, 0.3, 32, 0.42, 32, 0.52, 29, 0.6, 27, 0.7, 22, 0.77, 16, 0.83, 9, 0.88, 4, 0.94, 0, 2, 0];
function depthAt(u) {
  for (let i = 2; i < DEPTH.length; i += 2) if (u <= DEPTH[i]) {
    const k = clamp((u - DEPTH[i - 2]) / (DEPTH[i] - DEPTH[i - 2]), 0, 1);
    return DEPTH[i - 1] + (DEPTH[i + 1] - DEPTH[i - 1]) * k;
  }
  return 0;
}
const DEEPEST = 32;

// Steps a second of a committed drive at rig speed v.
export const driveCadence = (v) => TUNE.cad0 + TUNE.cad1 * clamp(v, 1.5, 10);

// Before the gait is chosen. I is inp.gait or null; v is the input speed.
export function stepGait(a, I, v, dt) {
  const G = a.gait;
  const want = I && !(a.flags & 57) ? clamp(I.w || 0, 0, 1) : 0;
  if (!G.on) {
    if (want <= 0) return;
    resetGait(G);
    G.on = true; G.v0 = v;
    // Joining a player already running eases in.
    G.fresh = !a.started || v < 0.5;
    if (I && Number.isFinite(I.known)) G.quick = G.acc = clamp(I.known, -20, 20);
  }
  const w = ease(G, G.sw, want, 0.08, dt);
  if (want <= 0 && w < 0.01) { resetGait(G); return; }
  G.w = w;
  if (I) {
    G.top = I.top > 3 ? I.top : TOP; G.a0 = I.accel > 2 ? I.accel : A0;
    G.measured = !!I.measured; G.hold = I.hold > 0 ? I.hold : 0;
  }

  // Acceleration. The change of speed goes in whole, so that slivers of
  // time and a velocity that steps at 60 Hz read the same.
  if (dt > 0) {
    const dv = clamp(v - G.v0, -40 * Math.max(dt, 1 / 60), 40 * Math.max(dt, 1 / 60));
    const k = damp(0.035, dt);
    G.quick = clamp(G.quick + (dv / dt - G.quick) * k, -25, 25);
    G.acc += (G.quick - G.acc) * damp(0.05, dt);
    G.v0 = v; G.age += dt;
  }
  const u = v / G.top;
  G.u = u;
  const avail = Math.max(0, G.a0 * (1 - v / (G.top * 1.026)));
  G.avail = avail;
  const share = clamp(G.acc / Math.max(avail, 0.12 * G.a0), 0, 1);
  G.share = share;
  G.effort = clamp(Math.max(share, u), 0, 1);

  const st = a.sel.st, E = a.effort && a.effort.live ? a.effort : null;
  let go = smooth(TUNE.lo, TUNE.hi, share) * smooth(0.25, 0.8, G.acc);
  if (I && I.push > 0) go = Math.max(go, clamp(I.push, 0, 1));

  // Braking, hard turns and breaks let go of it.
  const brake = smooth(0.6, 2.5, -Math.min(G.acc, G.quick));
  let bend = smooth(1.3, 2.8, Math.abs(a.turnRate)) * smooth(2, 3.5, v);
  if (E) bend = Math.max(bend, E.load.x, E.brake.x);
  const R = a.route;
  let ahead = 0;
  if (R && R.sure !== false && Math.abs(R.turn) > 0.8) ahead = R.ahead > 0 ? 1 - smooth(0.15, 0.5, R.ahead / Math.max(3, v)) : 1 - smooth(0.5, 2, -R.ahead);
  const mode = st.mode, other = mode === "cut" || mode === "stop" || mode === "turn";
  G.bent = Math.max(G.bent - dt * 1.4, bend, other && mode !== "turn" ? 1 : 0);
  go *= (1 - brake) * (1 - 0.7 * bend) * (1 - 0.8 * ahead);

  const most = I ? clamp(I.most ?? 1, 0, 1) : 0;
  const quit = Math.max(brake, ahead, bend * 0.8);
  const fall = TUNE.fall + (TUNE.drop - TUNE.fall) * quit;
  const work = ease(G, G.sWork, go, go > G.sWork.x ? TUNE.rise : fall, dt);
  G.work = clamp(work, 0, 1);

  // Depth of the posture. Bodies that gain speed at one rate reach the top
  // in a second; their posture is let down over a while longer.
  let deep = depthAt(u);
  if (!G.measured) {
    if (G.fresh) G.deep = deep;
    else if (deep >= G.deep || u < 0.4) G.deep = deep;
    else G.deep += (deep - G.deep) * damp(TUNE.linger, dt);
    deep = G.deep;
  }
  const held = 1 - (1 - TUNE.after) * G.bent;
  const goal = (deep / DEEPEST) * most * held * (other ? 0 : 1);
  const d = ease(G, G.sDeep, goal, goal < G.sDeep.x && (other || most < 0.5) ? 0.08 : 0.1, dt);
  G.drive = clamp(G.work * d, 0, 1) * w;
  G.lean = G.drive * DEEPEST * RAD;

  // Quick steps last until he is nearly up to speed.
  const pace = G.work * (1 - smooth(0.8, 0.95, u)) * smooth(0.8, 2, a.speed) * most * (1 - 0.6 * G.bent);
  G.pace = clamp(ease(G, G.sPace, pace, 0.08, dt), 0, 1) * w;
  G.cad = driveCadence(a.speed);

  // Which gait shows it.
  const fwd = mode === "loco" || !mode ? (st.sector === 0 ? 1 : 0) : mode === "start" ? 1 : 0;
  const calm = (1 - G.work) * smooth(0.25, 0.4, u) * (1 - smooth(0.62, 0.8, u)) * fwd * most * (1 - G.bent) * (a.flags & 2 ? 0 : 1);
  G.calm = ease(G, G.sCalm, calm, 0.2, dt) * w;

  const arms = I ? clamp(I.arms ?? 1, 0, 1) : 0;
  const free = ease(G, G.sArm, arms * fwd * smooth(1.2, 2.6, a.speed) * (1 - 0.7 * bend), 0.07, dt) * w;
  const pump = G.work * most * (1 - smooth(0.78, 0.95, u)) * (1 - 0.4 * G.bent);
  G.pump = ease(G, G.sPump, pump, pump > G.sPump.x ? 0.1 : 0.2, dt);
  const W = a.layerW;
  G.armL = free * (1 - W[0]) * (1 - W[2]);
  G.armR = G.armL * (1 - (a.started ? W[1] : a.flags & 2 ? 1 : 0));
  G.fresh = false;
}

// ---- What each clip already shows.
const known = new WeakMap();
const probe = { pose: makePose(), fk: makeFK() };
const Q = new Float64Array(20), CL = new Float64Array(4), UP = new Float64Array(4), LO = new Float64Array(4);
const ax = new Float64Array(3), ay = new Float64Array(3), az = new Float64Array(3), U = new Float64Array(3), F = new Float64Array(3);
const Rq = new Float64Array(4), Lq = new Float64Array(4), Tq = new Float64Array(4), ID = new Float64Array([0, 0, 0, 1]);

function chest(q) {
  for (let i = 0; i < 4; i++) Q[i] = q[4 + i];
  for (let i = 4; i <= 12; i += 4) qmul(Q, i, Q, i - 4, q, i + 4);
  qrot(ax, 0, Q, 12, 1, 0, 0); qrot(ay, 0, Q, 12, 0, 1, 0); qrot(az, 0, Q, 12, 0, 0, 1);
}
// Swing of the upper arm in the chest's frame, forward positive.
function swingOf(rig, q, A) {
  const r = rig.rest;
  qmul(CL, 0, Q, 12, q, A.cl * 4); qmul(UP, 0, CL, 0, q, A.up * 4);
  let o = A.lo * 3; qrot(U, 0, UP, 0, r[o], r[o + 1], r[o + 2]);
  qmul(LO, 0, UP, 0, q, A.lo * 4);
  o = A.ha * 3; qrot(F, 0, LO, 0, r[o], r[o + 1], r[o + 2]);
  return Math.atan2(U[0] * az[0] + U[1] * az[1] + U[2] * az[2], -(U[0] * ay[0] + U[1] * ay[1] + U[2] * ay[2]));
}
const leanOf = (g) => Math.atan2((g[26] + g[56] - g[38] - g[68]) / 2, (g[25] + g[55] - g[37] - g[67]) / 2);

// { lean, mid, half } of a cycle, or of a start with its lean over time
// and its cadence.
export function clipGait(lib, c) {
  let K = known.get(c);
  if (K) return K;
  const rig = lib.rig, P = probe.pose;
  let lo = 9, hi = -9, lean = 0;
  const look = (t, arms) => {
    const g = forward(rig, sample(lib, c, t, P), probe.fk).gp;
    if (arms) { chest(P.q); for (let s = 0; s < 2; s++) { const x = swingOf(rig, P.q, rig.arms[s]); if (x < lo) lo = x; if (x > hi) hi = x; } }
    return leanOf(g);
  };
  if (c.loop) {
    for (let i = 0; i < 16; i++) lean += look((i / 16) * c.dur, true) / 16;
    K = { lean, mid: (lo + hi) / 2, half: Math.max(0.3, (hi - lo) / 2), step: (c.speed * c.dur) / 2, curve: null, cad: 2 / c.dur };
  } else {
    const n = Math.ceil(c.dur * 10) + 1, raw = new Float64Array(n), curve = new Float64Array(n);
    for (let i = 0; i < n; i++) { const t = Math.min(c.dur, i / 10); raw[i] = look(t, t > 0.3); }
    for (let i = 0; i < n; i++) { let s = 0, m = 0; for (let j = Math.max(0, i - 2); j <= Math.min(n - 1, i + 2); j++) { s += raw[j]; m++; } curve[i] = s / m; }
    let cad = 4.3;
    const k = c.clock;
    if (k && k.length > 1) {
      let i = 0; while (i < k.length - 2 && k[i][0] < 0.25) i++;
      let j = k.length - 1; while (j > i + 1 && k[j][0] > c.dur + 0.15) j--;
      if (k[j][0] > k[i][0]) cad = clamp(Math.abs(k[j][1] - k[i][1]) / (k[j][0] - k[i][0]), 2.5, 6);
    }
    if (hi < lo) { lo = -0.7; hi = 1.2; }
    K = { lean: curve[n >> 1], mid: (lo + hi) / 2, half: Math.max(0.3, (hi - lo) / 2), step: 0, curve, cad };
  }
  known.set(c, K);
  return K;
}
export function startLean(K, t) {
  const x = clamp(t * 10, 0, K.curve.length - 1.001), i = Math.floor(x);
  return K.curve[i] + (K.curve[i + 1] - K.curve[i]) * (x - i);
}

// ---- Starts.
// Whether a start from a ready stance is hard enough to drive out of.
export const hardStart = (G) => G.quick > 0.45 * G.a0;
// Whether the push behind a start is over.
export const spent = (a, G) => a.surge < -20 || (G.age > 0.1 && G.quick < 0.12 * G.a0 && G.acc < 0.2 * G.a0) || (G.sWork.x < 0.15 && a.sel.st.age > 0.3);

// Playback rate of start clip c at rig speed v and clip speed cs.
export function startRate(a, G, c, t, age, v, cs, old) {
  const K = clipGait(a.lib, c);
  // The first step keeps pace with the body; after that the steps keep
  // a driving rhythm as far as the stride allows.
  const fit = clamp(v / Math.max(1.5, cs), 0.7, 1.4);
  let r = G.cad / K.cad;
  r = clamp(r, fit / (1 + TUNE.reach), fit / 0.8);
  r = clamp(r, 0.75, 1.4);
  const k = smooth(0.15, 0.4, age) * G.w;
  return old + (r - old) * k;
}

// Lean and swing over a start clip.
export function overStart(a, G, c, t, age, dt) {
  const K = clipGait(a.lib, c), have = startLean(K, t);
  const cruise = 11 * RAD;
  // Only add to what the clip shows, once the get-off is past; a clip that
  // leans far past the tape is eased up a little.
  let more = cruise + G.lean - have;
  more = more > 0 ? Math.min(more, 0.3) * smooth(0.1, 0.6, G.work) : Math.max(more * 0.6, -0.1);
  G.tilt = more * smooth(0.2, 0.5, age) * G.w;
  G.keep = G.w;
  swingAbout(G, K.mid, K.half, dt);
}
export function swingAbout(G, mid, half, dt) {
  if (!dt && !G.swung) { G.sMid.x = mid; G.sHalf.x = half; G.sMid.v = G.sHalf.v = 0; }
  else { spring(G.sMid, mid, 0.08, dt); spring(G.sHalf, half, 0.08, dt); }
  G.swung = true; G.mid = G.sMid.x; G.half = G.sHalf.x;
}
// Nothing of it over other clips.
export function overOther(G) { G.tilt = 0; G.keep = 0; }

// ---- Body.
// Forward tilt for post.js. The part of `gz` that came from speeding up
// gives way to the drive's own.
export function gaitTilt(G, a, gz, g, extra) {
  if (G.keep <= 0 && !G.tilt) return gz;
  const plain = a.accZ > 0 ? Math.min(0.14, a.accZ * 0.016 * g) : 0;
  const out = gz - plain * G.keep * (G.measured ? 1 : 0.6) + G.tilt * 1.05;
  return clamp(out, Math.min(gz, -0.16), Math.max(gz, 0.34));
}

// Fuller arm swing in a drive, an easier one in a cruise.
export function swingArms(G, rig, P) {
  const p = G.pump, e = G.calm * TUNE.easy;
  if (G.armL < 0.01 || (p < 0.01 && e < 0.003)) return;
  const q = P.q;
  chest(q);
  for (let s = 0; s < 2; s++) {
    const w = s ? G.armR : G.armL;
    if (w < 0.01) continue;
    const A = rig.arms[s];
    const sw = swingOf(rig, q, A) - G.mid, n = clamp(sw / G.half, -1.2, 1.2);
    const gain = (n > 0 ? TUNE.pumpF : TUNE.pumpB) * p - e;
    const turn = clamp(n * G.half * gain, -0.45, 0.4) * w;
    // About +X the arm goes back.
    qexp(Rq, 0, -ax[0] * turn, -ax[1] * turn, -ax[2] * turn);
    qinvmul(Lq, 0, CL, 0, Rq, 0); qmul(Lq, 0, Lq, 0, CL, 0);
    qmul(q, A.up * 4, Lq, 0, q, A.up * 4);
    // The elbow opens as the arm drives back, throwing the hand behind the hip.
    const hinge = -TUNE.open * p * smooth(0.1, 1, -n) * w;
    if (hinge < -1e-3) {
      const nx = U[1] * F[2] - U[2] * F[1], ny = U[2] * F[0] - U[0] * F[2], nz = U[0] * F[1] - U[1] * F[0];
      const m = Math.sqrt(nx * nx + ny * ny + nz * nz);
      if (m > 1e-6) {
        const len = Math.sqrt((U[0] * U[0] + U[1] * U[1] + U[2] * U[2]) * (F[0] * F[0] + F[1] * F[1] + F[2] * F[2]));
        const c = (hinge * smooth(0.15, 0.5, m / len)) / m;
        qinvmul(Tq, 0, UP, 0, ID, 0); qrot(Tq, 0, Tq, 0, nx * c, ny * c, nz * c);
        qexp(Lq, 0, Tq[0], Tq[1], Tq[2]);
        qmul(q, A.lo * 4, Lq, 0, q, A.lo * 4);
      }
    }
  }
}
