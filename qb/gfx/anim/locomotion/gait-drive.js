// How hard a runner drives, read from his velocity against what his body
// can give at that speed: a = A0 (1 - v / S). A committed drive keeps its
// forward lean, quick short steps and long arm swing for as long as the
// acceleration lasts, and rises out of it as he nears his top speed. A
// cruise at the same speed runs taller and easier.
import { clamp, smooth, damp, spring, qrot, qexp, qmul, qinvmul } from "./math.js";
import { sample } from "./library.js";
import { makePose, makeFK, forward } from "./rig.js";

// Capacity assumed for bodies that don't state one.
export const TOP = 9.8, A0 = 8.9;
const RAD = Math.PI / 180;

// Tuning.
export const TUNE = {
  lo: 0.22, hi: 0.85, // share of available acceleration that counts as driving
  rise: 0.07, fall: 0.25, drop: 0.07, // half lives of the posture
  linger: 0.3, flat: 0.75, // bodies with constant acceleration: half life and share of the depth kept
  cad0: 3.7, cad1: 0.05, // steps a second while driving, by rig speed
  longest: 2.0, // longest step taken while driving
  reach: 0.2, // longest driving step over its natural share in a start
  duty: 0.6, // share of a stride mismatch taken by contact time
  back: 1.7, fore: 0.8, // radians the upper arm reaches behind and ahead in a full drive
  pumpB: 0.3, pumpF: 0.14, open: 0.2, // most added to the swing behind and ahead, and at the elbow
  easy: 0.1, // arm swing taken off a cruise
  leave: 9, // seconds into a start at which the cycles take over
  byStep: 0.5,
  after: 0.6, // depth kept just out of a break
  rolling: 0.7, // depth kept by a push begun on the move
  rest: 0.14, // most tilt added beyond what the cycles give
};

// What a caller fills each frame and passes as inp.gait.
// `near` 0..1: a break or stop he knows of is close.
export const createGaitInput = () => ({ w: 0, arms: 1, most: 1, push: 0, near: 0, top: TOP, accel: A0, measured: false, hold: 0, known: NaN, was: 0 });

const S = () => ({ x: 0, v: 0 });
const SPRINGS = ["sw", "sWork", "sDeep", "sPace", "sArm", "sPump", "sCalm", "sLo", "sHi", "sTurnL", "sTurnR", "sOpenL", "sOpenR"];
export function createGait() {
  const G = { on: false, fresh: true, age: 0, w: 0, v0: 0, quick: 0, acc: 0, avail: A0, share: 0, effort: 0, work: 0, drive: 0,
    top: TOP, a0: A0, measured: false, hold: 0, u: 0, lean: 0, pace: 0, tilt: 0, keep: 0, calm: 0, bent: 0, cad: 0,
    lo: -1, hi: 0.6, swung: false, pump: 0, armL: 0, armR: 0, deep: 0, from: 0, facing: 0, most: 1, near: 0 };
  for (const k of SPRINGS) G[k] = S();
  return G;
}
export function resetGait(G) {
  G.on = false; G.fresh = true; G.swung = false; G.age = 0; G.w = 0; G.v0 = G.quick = G.acc = 0; G.share = G.effort = G.work = G.drive = 0;
  G.lean = G.pace = G.tilt = G.keep = G.calm = G.bent = G.pump = G.armL = G.armR = G.deep = G.from = G.facing = G.near = 0; G.hold = 0;
  for (let i = 0; i < SPRINGS.length; i++) { const s = G[SPRINGS[i]]; s.x = 0; s.v = 0; }
}
function ease(G, s, goal, half, dt) {
  if (G.fresh) { s.x = goal; s.v = 0; return goal; }
  const d = s.x - goal;
  if (d > -1e-4 && d < 1e-4 && s.v > -1e-3 && s.v < 1e-3) { s.x = goal; s.v = 0; return goal; }
  return spring(s, goal, half, dt);
}

// Degrees a full drive leans beyond a cruise, by share of top speed.
// About 43 in all near 0.5 s, 38 at 1 s, 33 at 1.5 s, upright by 2.5 s.
const DEPTH = [0, 18, 0.15, 26, 0.3, 32, 0.42, 32, 0.52, 30, 0.6, 28, 0.7, 24, 0.77, 18, 0.83, 11, 0.88, 5, 0.94, 0, 2, 0];
function depthAt(u) {
  for (let i = 2; i < DEPTH.length; i += 2) if (u <= DEPTH[i]) {
    const k = clamp((u - DEPTH[i - 2]) / (DEPTH[i] - DEPTH[i - 2]), 0, 1);
    return DEPTH[i - 1] + (DEPTH[i + 1] - DEPTH[i - 1]) * k;
  }
  return 0;
}
const DEEPEST = 32;

// Steps a second of a committed drive at rig speed v.
export const driveCadence = (v) => Math.max(TUNE.cad0 + TUNE.cad1 * clamp(v, 1.5, 10), v / TUNE.longest);

// Before the gait is chosen. I is inp.gait or null; v is the input speed.
// `far` is a break further off than a.route tells.
export function stepGait(a, I, v, dt, far) {
  const G = a.gait;
  const want = I && !(a.flags & 57) ? clamp(I.w || 0, 0, 1) : 0;
  if (!G.on) {
    if (want <= 0) return;
    resetGait(G);
    G.on = true; G.v0 = v; G.from = v;
    // Joining a player already running eases in.
    G.fresh = !a.started || v < 0.5;
    if (Number.isFinite(I.known)) { G.quick = G.acc = clamp(I.known, -20, 20); if (G.acc > 1) G.from = Math.max(0, v - G.acc * 0.6); }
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
    const most = 40 * Math.max(dt, 1 / 60), dv = clamp(v - G.v0, -most, most);
    G.quick = clamp(G.quick + (dv / dt - G.quick) * damp(0.035, dt), -25, 25);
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

  const st = a.sel.st, E = a.effort && a.effort.live ? a.effort : null, St = a.steer;
  let go = smooth(TUNE.lo, TUNE.hi, share) * smooth(0.25, 0.8, G.acc);
  if (I && I.push > 0) go = Math.max(go, clamp(I.push, 0, 1));

  // Only running forward shows it: not a backpedal, a shuffle or a hip flip.
  const mode = st.mode, cyc = mode === "loco" || !mode;
  const steered = St.live && !St.given;
  let facing = cyc ? (st.sector === 0 ? 1 : 0) : mode === "start" || mode === "idle" ? 1 : 0;
  if (steered && (St.way > 0 || St.flip)) facing = 0;
  else if (steered && St.flipT < 0.7) facing *= smooth(0.25, 0.7, St.flipT);
  if (cyc && a.speed > 1) facing *= smooth(0.45, 0.8, a.lvz / a.speed);
  G.facing = facing;

  // Braking, hard turns and breaks let go of it.
  const brake = smooth(0.6, 2.5, -Math.min(G.acc, G.quick));
  let bend = smooth(1.1, 2.6, Math.abs(a.turnRate)) * smooth(2, 3.5, v);
  if (E) bend = Math.max(bend, E.load.x, E.brake.x);
  let ahead = I ? clamp(I.near || 0, 0, 1) : 0;
  const R = a.route || far;
  if (R && R.sure !== false && Math.abs(R.turn) > 0.7) {
    const sharp = 0.3 + 0.7 * smooth(0.7, 1.3, Math.abs(R.turn));
    ahead = Math.max(ahead, sharp * (R.ahead > 0 ? 1 - smooth(0.4, 0.95, R.ahead / Math.max(3, v)) : 1 - smooth(0.5, 2, -R.ahead)));
  }
  G.near = ahead;
  const other = mode === "cut" || mode === "stop" || mode === "turn";
  G.bent = Math.max(G.bent - dt * 1.2, bend, other ? 1 : 0, mode === "loco" && st.sector !== 0 ? 0.8 : 0);
  go *= (1 - brake) * (1 - 0.8 * bend) * (1 - ahead);
  if (cyc) go *= facing;

  const most = I ? clamp(I.most ?? 1, 0, 1) : 0;
  G.most = most;
  const quit = Math.max(brake, ahead, bend * 0.8);
  const fall = TUNE.fall + (TUNE.drop - TUNE.fall) * quit;
  // The speed this push began from.
  if (v < G.from || (!G.fresh && G.sWork.x < 0.15 && G.quick < 1)) G.from = v;
  const work = ease(G, G.sWork, go, go > G.sWork.x ? TUNE.rise + 0.08 * G.bent : fall, dt);
  G.work = clamp(work, 0, 1);

  // Depth of the posture. Bodies that gain speed at one rate reach the top
  // in a second; their posture is let down over a while longer.
  let deep = depthAt(u);
  if (!G.measured) {
    if (G.fresh || deep >= G.deep || u < 0.4) G.deep = deep;
    else G.deep += (deep - G.deep) * damp(TUNE.linger, dt);
    deep = G.deep * TUNE.flat;
  }
  const held = (1 - (1 - TUNE.after) * G.bent) * (1 - (1 - TUNE.rolling) * smooth(0.15, 0.45, G.from / G.top));
  const goal = (deep / DEEPEST) * most * held * (other ? 0 : 1);
  const d = ease(G, G.sDeep, goal, goal < G.sDeep.x && (other || most < 0.5) ? 0.08 : 0.1, dt);
  G.drive = clamp(G.work * d, 0, 1) * w;
  G.lean = G.drive * DEEPEST * RAD;

  // Quick steps last until he is nearly up to speed. Older bodies keep
  // the cadence their bursts were matched to.
  const pace = G.measured ? G.work * (1 - smooth(0.8, 0.95, u)) * smooth(0.8, 2, a.speed) * most * (1 - 0.6 * G.bent) : 0;
  G.pace = clamp(ease(G, G.sPace, pace, 0.08, dt), 0, 1) * w;
  G.cad = driveCadence(a.speed);

  const fwd = cyc ? facing : mode === "start" ? 1 : 0;
  const calm = (1 - G.work) * smooth(0.25, 0.4, u) * (1 - smooth(0.62, 0.8, u)) * fwd * most * (1 - G.bent) * (a.flags & 2 ? 0 : 1);
  G.calm = ease(G, G.sCalm, calm, 0.2, dt) * w;

  const arms = I ? clamp(I.arms ?? 1, 0, 1) : 0;
  const free = ease(G, G.sArm, arms * fwd * smooth(1.2, 2.6, a.speed) * (1 - 0.8 * bend) * (1 - ahead), 0.08, dt) * w;
  const pump = G.work * most * (1 - smooth(0.78, 0.95, u)) * (1 - 0.5 * G.bent);
  G.pump = ease(G, G.sPump, pump, pump > G.sPump.x ? 0.1 : 0.15, dt);
  const W = a.layerW;
  G.armL = free * (1 - W[0]) * (1 - W[2]);
  G.armR = G.armL * (1 - (a.started ? W[1] : a.flags & 2 ? 1 : 0));
  G.fresh = false;
}

// ---- What each clip already shows.
const known = new WeakMap();
const probe = { pose: makePose(), fk: makeFK() };
const Q = new Float64Array(20), CL = new Float64Array(4), UP = new Float64Array(4), LO = new Float64Array(4);
const ax = new Float64Array(3), U = new Float64Array(3), F = new Float64Array(3);
const Rq = new Float64Array(4), Lq = new Float64Array(4), Tq = new Float64Array(4), ID = new Float64Array([0, 0, 0, 1]);
let hx = 1, hz = 0; // the chest's left, level

function chest(q) {
  for (let i = 0; i < 4; i++) Q[i] = q[4 + i];
  for (let i = 4; i <= 12; i += 4) qmul(Q, i, Q, i - 4, q, i + 4);
  qrot(ax, 0, Q, 12, 1, 0, 0);
  const n = Math.sqrt(ax[0] * ax[0] + ax[2] * ax[2]) || 1;
  hx = ax[0] / n; hz = ax[2] / n;
}
// Swing of the upper arm from hanging straight down, forward positive.
function swingOf(rig, q, A) {
  const r = rig.rest;
  qmul(CL, 0, Q, 12, q, A.cl * 4); qmul(UP, 0, CL, 0, q, A.up * 4);
  let o = A.lo * 3; qrot(U, 0, UP, 0, r[o], r[o + 1], r[o + 2]);
  qmul(LO, 0, UP, 0, q, A.lo * 4);
  o = A.ha * 3; qrot(F, 0, LO, 0, r[o], r[o + 1], r[o + 2]);
  return Math.atan2(U[2] * hx - U[0] * hz, -U[1]);
}
const leanOf = (g) => Math.atan2((g[26] + g[56] - g[38] - g[68]) / 2, (g[25] + g[55] - g[37] - g[67]) / 2);

// { lean, lo, hi, step, cad } of a cycle, or of a start with its lean over time.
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
    K = { lean, lo, hi, step: (c.speed * c.dur) / 2, curve: null, cad: 2 / c.dur };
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
    if (hi < lo) { lo = -1.5; hi = 0.6; }
    K = { lean: curve[n >> 1], lo, hi, step: 0, curve, cad };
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
export const hardStart = (G) => G.quick > 0.5 * G.a0;
// Whether the push behind a start is over, or too easy for the clip.
export const spent = (a, G) => a.surge < -20 || (G.age > 0.1 && G.quick < 0.12 * G.a0 && G.acc < 0.2 * G.a0)
  || (a.sel.st.age > 0.25 && G.sWork.x < 0.45 && G.quick < 0.5 * G.a0);

// Playback rate of start clip c at rig speed v and clip speed cs.
export function startRate(a, G, c, age, v, cs, old) {
  if (!G.measured) return old;
  const K = clipGait(a.lib, c);
  // The first step keeps pace with the body; after that the steps keep
  // a driving rhythm as far as the stride allows.
  const fit = clamp(v / Math.max(1.5, cs), 0.7, 1.4);
  let r = G.cad / K.cad;
  r = clamp(r, fit / (1 + TUNE.reach), fit / 0.8);
  r = clamp(r, 0.78, 1.4);
  return old + (r - old) * smooth(0.15, 0.4, age) * G.w;
}

// Lean and swing over a start clip.
export function overStart(a, G, c, t, age, dt) {
  const K = clipGait(a.lib, c), have = startLean(K, t);
  // Only add to what the clip shows, once the get-off is past; a clip that
  // leans far past the tape is eased up a little.
  let more = 11 * RAD + G.lean - have;
  more = more > 0 ? Math.min(more, 0.25) * smooth(0.1, 0.6, G.work) : G.measured ? Math.max(more * 0.6, -0.1) : 0;
  G.tilt = more * smooth(0.2, 0.5, age) * G.w;
  G.keep = G.measured ? G.w : 0;
  swingAbout(G, K.lo, K.hi, dt);
}
export function swingAbout(G, lo, hi, dt) {
  if (!G.swung) { G.sLo.x = lo; G.sHi.x = hi; G.sLo.v = G.sHi.v = 0; G.swung = true; }
  else if (dt > 0) { spring(G.sLo, lo, 0.1, dt); spring(G.sHi, hi, 0.1, dt); }
  G.lo = G.sLo.x; G.hi = G.sHi.x;
}
// Nothing of it over other clips.
export function overOther(G) { G.tilt = 0; G.keep = 0; }

// ---- Body.
// Forward tilt for post.js. The part of `gz` that came from speeding up
// gives way to the drive's own.
export function gaitTilt(G, a, gz, g) {
  if (G.keep <= 0 && !G.tilt) return gz;
  const plain = a.accZ > 0 ? Math.min(0.14, a.accZ * 0.016 * g) : 0;
  const out = gz - plain * G.keep + G.tilt * 1.05;
  return clamp(out, Math.min(gz, -0.16), Math.max(gz, 0.3));
}

// Fuller arm swing in a drive, an easier one in a cruise. Only what the
// clips fall short of is added, and it follows the arm softly so that a
// change of clip is never sharpened.
export function swingArms(G, rig, P, dt) {
  const p = G.pump, e = G.calm * TUNE.easy;
  const idle = G.armL < 0.01 || (p < 0.01 && e < 0.003);
  if (idle && Math.abs(G.sTurnL.x) + Math.abs(G.sTurnR.x) + Math.abs(G.sOpenL.x) + Math.abs(G.sOpenR.x) < 1e-3) {
    G.sTurnL.x = G.sTurnR.x = G.sOpenL.x = G.sOpenR.x = G.sTurnL.v = G.sTurnR.v = G.sOpenL.v = G.sOpenR.v = 0;
    return;
  }
  const q = P.q;
  chest(q);
  const mid = (G.lo + G.hi) / 2, half = Math.max(0.3, (G.hi - G.lo) / 2);
  const back = clamp(TUNE.back + G.lo, 0, TUNE.pumpB) * p - e * half, fore = clamp(TUNE.fore - G.hi, 0, TUNE.pumpF) * p - e * half;
  for (let s = 0; s < 2; s++) {
    const w = idle ? 0 : s ? G.armR : G.armL, A = rig.arms[s], T = s ? G.sTurnR : G.sTurnL, O = s ? G.sOpenR : G.sOpenL;
    const n = clamp((swingOf(rig, q, A) - mid) / half, -1, 1);
    const goal = n * (n > 0 ? fore : back) * w;
    // The elbow opens as the arm drives back, throwing the hand behind the hip.
    const open = -TUNE.open * p * smooth(0, 1, -n) * w;
    let turn, hinge;
    if (dt > 0) { turn = spring(T, goal, 0.025, dt); hinge = spring(O, open, 0.03, dt); }
    else { turn = T.x = goal; hinge = O.x = open; T.v = O.v = 0; }
    // About the chest's left the arm goes back.
    qexp(Rq, 0, -hx * turn, 0, -hz * turn);
    qinvmul(Lq, 0, CL, 0, Rq, 0); qmul(Lq, 0, Lq, 0, CL, 0);
    qmul(q, A.up * 4, Lq, 0, q, A.up * 4);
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
