// How hard a runner drives, read from his velocity against what his body
// can give at that speed: a = A0 (1 - v / S). A committed drive keeps its
// forward lean, quick short steps and long arm swing for as long as the
// acceleration lasts, and rises out of it as he nears the speed he is
// driving toward. A cruise at the same speed runs taller and easier.
import { clamp, smooth, damp, spring, qrot, qexp, qmul, qinvmul } from "./math.js";
import { sample, clipSpeed } from "./library.js";
import { makePose, makeFK, forward } from "./rig.js";

// Capacity assumed for bodies that don't state one.
export const TOP = 9.8, A0 = 8.9;
const RAD = Math.PI / 180, S0 = 1.0264;

// Tuning.
export const TUNE = {
  lo: 0.3, hi: 0.85, // share of a committed drive's acceleration that counts as driving
  curve: 0.9, // asymptote of a committed drive in play, as a share of the all-out one
  rise: 0.06, fall: 0.14, drop: 0.07, // half lives of the posture
  linger: 0.3, flat: 0.6, // bodies with constant acceleration: half life and share of the depth kept
  cad0: 3.7, cad1: 0.05, // steps a second while driving, by rig speed
  longest: 2.0, // longest step taken while driving
  reach: 0.25, // longest driving step over its natural share in a start
  duty: 0.6, // share of a stride mismatch taken by contact time
  back: 1.8, fore: 0.85, // radians the upper arm reaches behind and ahead in a full drive
  pumpB: 0.35, pumpF: 0.16, open: 0.2, // most added to the swing behind and ahead, and at the elbow
  easy: 0.12, // arm swing taken off a cruise
  leave: 9, // seconds into a start at which the cycles take over
  fits: 0, // how much a start clip is chosen for how its speed builds
  byStep: 0.5,
  after: 0.75, // depth kept just out of a break
  rolling: 0.8, // depth kept by a push begun on the move
  rest: 0.14, // most tilt added beyond what the cycles give
  deep: 1, // scale on the depth of the posture
  settle: 0.55, // seconds before a known cruise speed that he starts to rise
};

// What a caller fills each frame and passes as inp.gait.
// `near` 0..1: a break or stop he knows of is close. `planned`: `near`
// comes from planned breaks, so route hints are not read again.
// `use`: share of his acceleration he gives in play. `cap`: the speed he
// means to level off at, or 0 when unknown.
export const createGaitInput = () => ({ w: 0, arms: 1, most: 1, push: 0, near: 0, planned: false, top: TOP, accel: A0, use: 0.95, cap: 0, measured: false, hold: 0, known: NaN, was: 0 });

const S = () => ({ x: 0, v: 0 });
const SPRINGS = ["sw", "sWork", "sDeep", "sPace", "sArm", "sPump", "sCalm", "sLo", "sHi", "sTurnL", "sTurnR", "sOpenL", "sOpenR"];
export function createGait() {
  const G = { on: false, fresh: true, age: 0, w: 0, v0: 0, quick: 0, acc: 0, avail: A0, share: 0, effort: 0, work: 0, drive: 0,
    top: TOP, a0: A0, use: 0.95, measured: false, hold: 0, u: 0, aim: 0, along: 0, lean: 0, pace: 0, tilt: 0, keep: 0, calm: 0, bent: 0, cad: 0,
    lo: -1, hi: 0.6, swung: false, pump: 0, armL: 0, armR: 0, deep: 0, from: 0, facing: 0, most: 1, near: 0, planned: false };
  for (const k of SPRINGS) G[k] = S();
  return G;
}
export function resetGait(G) {
  G.on = false; G.fresh = true; G.swung = false; G.age = 0; G.w = 0; G.v0 = G.quick = G.acc = 0; G.share = G.effort = G.work = G.drive = 0;
  G.lean = G.pace = G.tilt = G.keep = G.calm = G.bent = G.pump = G.armL = G.armR = G.deep = G.from = G.facing = G.near = G.aim = G.along = 0; G.hold = 0;
  G.planned = false;
  for (let i = 0; i < SPRINGS.length; i++) { const s = G[SPRINGS[i]]; s.x = 0; s.v = 0; }
}
function ease(G, s, goal, half, dt) {
  if (G.fresh) { s.x = goal; s.v = 0; return goal; }
  const d = s.x - goal;
  if (d > -1e-4 && d < 1e-4 && s.v > -1e-3 && s.v < 1e-3) { s.x = goal; s.v = 0; return goal; }
  return spring(s, goal, half, dt);
}

// Degrees a full drive leans beyond a cruise, by how far along his push
// he is. About 43 in all near 0.5 s, 38 at 1 s, 33 at 1.5 s, upright by 2.5 s.
const DEPTH = [0, 20, 0.15, 28, 0.3, 32, 0.42, 31, 0.52, 29, 0.6, 27, 0.66, 23, 0.71, 16, 0.76, 9, 0.81, 4, 0.87, 0, 3, 0];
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
    if (Number.isFinite(I.known)) { G.quick = G.acc = clamp(I.known, -20, 20); if (G.acc > 1) G.from = Math.max(0, v - G.acc * 0.8); }
  }
  const w = ease(G, G.sw, want, 0.08, dt);
  if (want <= 0 && w < 0.01) { resetGait(G); return; }
  G.w = w;
  if (I) {
    G.top = I.top > 3 ? I.top : TOP; G.a0 = I.accel > 2 ? I.accel : A0;
    G.use = I.use > 0.3 ? Math.min(1.2, I.use) : 0.95;
    G.measured = !!I.measured; G.hold = I.hold > 0 ? I.hold : 0; G.planned = !!I.planned;
  }

  // Acceleration. The change of speed goes in whole, so that slivers of
  // time and a velocity that steps at 60 Hz read the same.
  if (dt > 0) {
    const most = 40 * Math.max(dt, 1 / 60), dv = clamp(v - G.v0, -most, most);
    G.quick = clamp(G.quick + (dv / dt - G.quick) * damp(0.035, dt), -25, 25);
    G.acc += (G.quick - G.acc) * damp(0.05, dt);
    G.v0 = v; G.age += dt;
  }
  const s0 = G.top * S0, u = v / G.top;
  G.u = u;
  const avail = Math.max(0, G.a0 * (1 - v / s0));
  G.avail = avail;
  const share = clamp(G.acc / Math.max(avail, 0.15 * G.a0), 0, 1);
  G.share = share;
  G.effort = G.acc < -1 ? clamp(u, 0, 1) * 0.5 : clamp(Math.max(share, u), 0, 1);

  // In play a committed drive runs on a curve a little under the all-out one.
  const gain = (G.a0 * G.use) / s0; // 1 / time constant of the curve
  const full = G.measured ? gain * (s0 * TUNE.curve - v) : avail;
  const commit = clamp(G.acc / Math.max(full, 0.2 * G.a0), 0, 1);

  const st = a.sel.st, E = a.effort && a.effort.live ? a.effort : null, St = a.steer;
  let go = smooth(TUNE.lo, TUNE.hi, commit) * smooth(0.3, 0.9, G.acc);
  // The push ends the moment his speed levels off.
  if (G.measured && G.quick < G.acc) go *= smooth(0.1, 0.5, G.quick / Math.max(0.5, G.acc));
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
  const brake = smooth(0.6, 2.2, -Math.min(G.acc, G.quick));
  const lat = Math.abs(a.turnRate) * Math.max(v, 2);
  let bend = Math.max(smooth(1.3, 2.8, Math.abs(a.turnRate)), G.measured ? smooth(4.5, 8, lat) : 0) * smooth(2.5, 4, v);
  if (E) bend = Math.max(bend, E.load.x, E.brake.x);
  let ahead = I ? clamp(I.near || 0, 0, 1) : 0;
  const R = G.planned ? null : a.route || far;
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
  const eased = G.measured ? TUNE.fall : 0.22, fall = eased + (TUNE.drop - eased) * quit;
  // The speed this push began from, and the speed its curve heads for.
  const idle = !G.fresh && G.sWork.x < 0.15 && G.quick < 1;
  if (v < G.from || idle) G.from = v;
  const work = ease(G, G.sWork, go, go > G.sWork.x ? TUNE.rise + 0.08 * G.bent : fall, dt);
  G.work = clamp(work, 0, 1);

  let deep, left = 1;
  if (G.measured) {
    // What is left of the acceleration says where the curve levels off.
    const aim = clamp(v + Math.max(0, G.acc) / gain, 0.8 * G.top, s0);
    if (G.fresh || idle || !G.aim) G.aim = aim;
    else if (commit > 0.5 && G.quick > 0.7 * G.acc) G.aim += (aim - G.aim) * damp(0.15, dt);
    G.along = v / G.aim;
    deep = depthAt(G.along) * TUNE.deep;
    // Knowing where he will level off, he comes up into it.
    const cap = I && I.cap > 2 ? I.cap : 0;
    if (cap && TUNE.settle > 0 && v < cap + 0.3) {
      const until = Math.max(0, cap - v) / Math.max(1, G.acc);
      left = smooth(0, TUNE.settle, until);
      deep *= 0.25 + 0.75 * left;
    }
  } else {
    // Bodies that gain speed at one rate reach the top in a second; their
    // posture is let down over a while longer.
    G.along = u;
    deep = depthAt(u);
    if (G.fresh || deep >= G.deep || u < 0.4) G.deep = deep;
    else G.deep += (deep - G.deep) * damp(TUNE.linger, dt);
    deep = G.deep * TUNE.flat;
  }
  const held = (1 - (1 - TUNE.after) * G.bent) * (1 - (1 - TUNE.rolling) * smooth(0.15, 0.45, G.from / G.top));
  const goal = (deep / DEEPEST) * most * held * (other ? 0 : 1);
  const d = ease(G, G.sDeep, goal, 0.08, dt);
  G.drive = clamp(G.work * d, 0, 1.2) * w;
  G.lean = G.drive * DEEPEST * RAD;

  // Quick steps last until he is nearly up to speed. Older bodies keep
  // the cadence their bursts were matched to.
  const pace = G.measured ? G.work * (1 - smooth(0.74, 0.88, G.along)) * (0.4 + 0.6 * left) * smooth(0.8, 2, a.speed) * most * (1 - 0.5 * G.bent) : 0;
  G.pace = clamp(ease(G, G.sPace, pace, pace < G.sPace.x ? 0.06 : 0.08, dt), 0, 1) * w;
  G.cad = driveCadence(a.speed);

  const fwd = cyc ? facing : mode === "start" ? 1 : 0;
  const calm = (1 - G.work) * smooth(0.25, 0.4, u) * (1 - smooth(0.66, 0.8, u)) * fwd * most * (1 - G.bent) * (a.flags & 2 ? 0 : 1);
  G.calm = ease(G, G.sCalm, calm, 0.2, dt) * w;

  const arms = I ? clamp(I.arms ?? 1, 0, 1) : 0;
  const free = ease(G, G.sArm, arms * fwd * smooth(1, 2.4, a.speed) * (1 - 0.8 * bend) * (1 - ahead), 0.08, dt) * w;
  const pump = G.work * most * (1 - smooth(0.74, 0.9, G.along)) * (1 - 0.4 * G.bent) * (0.4 + 0.6 * left);
  G.pump = ease(G, G.sPump, pump, pump > G.sPump.x ? 0.08 : 0.1, dt);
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
    K = { lean: curve[n >> 1], lo, hi, step: 0, curve, cad, build: clipSpeed(lib, c, Math.min(c.dur, (c.mid || 0) + 0.8)) };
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
// Whether the push behind a start is over, or too easy for the clip.
export const spent = (a, G) => a.surge < -20 || (G.age > 0.1 && G.quick < 0.1 * G.a0 && G.acc < 0.18 * G.a0)
  || (a.sel.st.age > 0.25 && G.sWork.x < 0.4 && G.quick < 0.4 * G.a0);

// Cost of start clip c for a body that builds speed as his does.
export function startFit(a, G, c) {
  if (!G.measured || !TUNE.fits || !c.full) return 0;
  const s0 = G.top * S0, his = (s0 * TUNE.curve * (1 - Math.exp((-0.8 * G.a0 * G.use) / s0))) / a.scale;
  return TUNE.fits * Math.abs(clipGait(a.lib, c).build - his);
}

// Playback rate of start clip c at rig speed v and clip speed cs.
export function startRate(a, G, c, age, v, cs, old) {
  if (!G.measured) return old;
  const K = clipGait(a.lib, c);
  // The first step keeps pace with the body; after that the steps keep
  // a driving rhythm as far as the stride allows.
  const fit = clamp(v / Math.max(1.5, cs), 0.6, 1.4);
  let r = G.cad / K.cad;
  r = clamp(r, fit / (1 + TUNE.reach), fit / 0.8);
  r = clamp(r, 0.75, 1.4);
  return old + (r - old) * smooth(0.1, 0.35, age) * G.w;
}
// Whether the cycles should take over from start clip c.
export const startOver = (G, age, v, cs) => G.measured && age > TUNE.leave && G.drive > 0.2;

// Lean and swing over a start clip.
export function overStart(a, G, c, t, age, dt) {
  const K = clipGait(a.lib, c), have = startLean(K, t);
  // Only add to what the clip shows, once the get-off is past; a clip that
  // leans far past the tape is eased up a little.
  let more = 12 * RAD + G.lean - have;
  more = more > 0 ? Math.min(more, 0.25) * smooth(0.1, 0.6, G.work) : G.measured ? Math.max(more * 0.6, -0.12) * smooth(0.1, 0.5, G.work) : 0;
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
