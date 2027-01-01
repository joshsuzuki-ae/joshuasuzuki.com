// How hard a runner drives, read from his velocity against what his body
// can give at that speed: a = A0 (1 - v / S). A committed drive keeps its
// forward lean, quick short steps and long arm swing for as long as the
// acceleration lasts, and rises out of it as he nears the speed he is
// driving toward. A cruise at the same speed runs taller and easier.
import { clamp, smooth, damp, qrot, qexp, qmul, qinvmul } from "./math.js";
import { sample } from "./library.js";
import { makePose, makeFK, forward } from "./rig.js";

// Capacity assumed for bodies that don't state one.
export const TOP = 9.8, A0 = 8.9;
const RAD = Math.PI / 180, S0 = 1.0264;

// Tuning.
export const TUNE = {
  lo: 0.3, hi: 0.85, // share of a committed drive's acceleration that counts as driving
  curve: 0.9, // asymptote of a committed drive in play, as a share of the all-out one
  rise: 0.06, fall: 0.11, glide: 0.2, drop: 0.07, // half lives of the posture; `glide` once a start has leveled off
  linger: 0.3, flat: 0.6, // bodies with constant acceleration: half life and share of the depth kept
  cad0: 3.85, cad1: 0.05, // steps a second while driving, by rig speed
  longest: 2.0, // longest step taken while driving
  reach: 0.25, // longest driving step over its natural share in a start
  duty: 0.6, // share of a stride mismatch taken by contact time
  back: 1.85, fore: 0.68, // radians the upper arm reaches behind and ahead in a full drive
  pumpB: 0.35, pumpF: 0.14, open: 0.25, // most added to the swing behind and ahead, and at the elbow
  easy: 0.12, // arm swing taken off a cruise
  byStep: 0.5, // how far the cruise cycles are chosen by step length
  after: 0.75, // depth kept just out of a break
  rolling: 0.8, // depth kept by a push begun on the move
  rest: 0.14, // most tilt added beyond what the cycles give
  settle: 0.55, // seconds before a known cruise speed that he starts to rise
  // On the measured body (gait-shape.js).
  tip: 0.3, // most the whole body is tipped beyond what the clips give
  spare: 0.06, // lean a start clip may show beyond the drive's before it is eased
  under: -0.3, // middle of a foot's contact against the hips in a full drive
  over: 0.16, low: 0.3, // most the hips go ahead of the stride, and how far they sink for it
  handOn: 0.45, outrun: 1.2, // when a start clip that outruns him gives way to the cycles
  open1: 0.95, // shortest the first steps are drawn
  chop: 0.18, // quicker steps while braking
};

// What a caller fills each frame and passes as inp.gait.
// `near` 0..1: a break or stop he knows of is close. `planned`: `near`
// comes from planned breaks, so route hints are not read again.
// `use`: share of his acceleration he gives in play. `cap`: the speed he
// means to level off at, or 0 when unknown. `cadence` multiplies the steps
// a second of the cycles; ease it in and out.
export const createGaitInput = () => ({ w: 0, arms: 1, most: 1, push: 0, near: 0, planned: false, top: TOP, accel: A0, use: 0.95, cap: 0, measured: false, hold: 0, known: NaN, cadence: 1, was: 0 });

const S = () => ({ x: 0, v: 0 });
const SPRINGS = ["sw", "sWork", "sDeep", "sPace", "sArm", "sPump", "sCalm", "sLo", "sHi", "sTurnL", "sTurnR", "sOpenL", "sOpenR", "sShape", "sTip", "sOver", "sSit", "sCap", "sFree"];
export function createGait() {
  const G = { on: false, fresh: true, age: 0, w: 0, v0: 0, quick: 0, acc: 0, avail: A0, share: 0, effort: 0, work: 0, drive: 0,
    top: TOP, a0: A0, use: 0.95, measured: false, hold: 0, u: 0, aim: 0, along: 0, lean: 0, pace: 0, tilt: 0, keep: 0, calm: 0, bent: 0, cad: 0,
    lo: -1, hi: 0.6, swung: false, pump: 0, armL: 0, armR: 0, deep: 0, from: 0, facing: 0, most: 1, near: 0, planned: false, rate: 1,
    shape: 0, tip: 0, over: 0, low: 0, sit: 0, cap: 0, heldL: 0, heldR: 0, wantTip: 0, wantOver: 0, peak: 0, free: 0, sunk: 0, plant: 0, shaped: false, seat: false };
  for (const k of SPRINGS) G[k] = S();
  return G;
}
export function resetGait(G) {
  G.on = false; G.fresh = true; G.swung = false; G.age = 0; G.w = 0; G.v0 = G.quick = G.acc = 0; G.share = G.effort = G.work = G.drive = 0;
  G.lean = G.pace = G.tilt = G.keep = G.calm = G.bent = G.pump = G.armL = G.armR = G.deep = G.from = G.facing = G.near = G.aim = G.along = 0; G.hold = 0;
  G.planned = false;
  G.shape = G.tip = G.over = G.low = G.sit = G.cap = G.heldL = G.heldR = G.wantTip = G.wantOver = G.peak = G.free = G.sunk = G.plant = 0; G.shaped = G.seat = false;
  for (let i = 0; i < SPRINGS.length; i++) { const s = G[SPRINGS[i]]; s.x = 0; s.v = 0; }
}
const ease = (G, s, goal, half, dt) => (G.fresh || G.seat ? ((s.x = goal), (s.v = 0), goal) : settle(s, goal, half, dt));
// A spring that rests once it has arrived.
function settle(s, goal, half, dt) {
  const d = s.x - goal, v = s.v;
  if (d === 0 && v === 0) return goal;
  if (d > -1e-4 && d < 1e-4 && v > -1e-3 && v < 1e-3) { s.x = goal; s.v = 0; return goal; }
  const y = (2 * 0.693147) / (half + 1e-5), j1 = v + d * y, e = Math.exp(-y * dt);
  s.x = e * (d + j1 * dt) + goal;
  s.v = e * (v - j1 * y * dt);
  return s.x;
}

// Degrees a full drive leans beyond a cruise, by how far along his push
// he is. About 43 in all near 0.5 s, 38 at 1 s, 33 at 1.5 s, upright by 2.5 s.
const DEPTH = Float64Array.of(0, 20, 0.15, 28, 0.3, 32, 0.42, 31, 0.52, 29, 0.6, 28, 0.66, 25, 0.71, 18, 0.76, 9, 0.81, 4, 0.87, 0, 3, 0);
// The same on the measured body, where the whole frame tips from the
// feet: about 46 near 0.5 s, 41 at 1 s, 34 at 1.5 s. Routes level off
// between 0.7 and 0.8 of the way along their curve.
const DEPTH2 = Float64Array.of(0, 26, 0.15, 31, 0.3, 34, 0.4, 34, 0.48, 32.5, 0.58, 30, 0.66, 27, 0.73, 23, 0.78, 17, 0.83, 9, 0.88, 3, 0.92, 0, 3, 0);
function depthAt(u, D = DEPTH) {
  if (u >= 0.92) return 0;
  for (let i = 2; i < D.length; i += 2) if (u <= D[i]) {
    const k = clamp((u - D[i - 2]) / (D[i] - D[i - 2]), 0, 1);
    return D[i - 1] + (D[i + 1] - D[i - 1]) * k;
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
  G.rate = I && I.cadence > 0 && I.cadence !== 1 ? clamp(I.cadence, 0.7, 1.5) : 1;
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
    G.use = I.use > 0.3 ? Math.min(1.3, I.use) : 0.95;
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
  let go = G.acc > 0.3 ? smooth(TUNE.lo, TUNE.hi, commit) * smooth(0.3, 0.9, G.acc) : 0;
  // The push ends the moment his speed levels off.
  if (go > 0 && G.measured && G.quick < G.acc) go *= smooth(0.1, 0.5, G.quick / Math.max(0.5, G.acc));
  if (I && I.push > 0) go = Math.max(go, clamp(I.push, 0, 1));

  // Only running forward shows it: not a backpedal, a shuffle or a hip flip.
  const mode = st.mode, cyc = mode === "loco" || !mode;
  const steered = St.live && !St.given;
  let facing = cyc ? (st.sector === 0 ? 1 : 0) : mode === "start" || mode === "idle" ? 1 : 0;
  // Out of a hip flip the push is under way before the hips are round.
  let opening = facing;
  if (steered && St.way > 0) facing = opening = 0;
  else if (steered) {
    if (St.flip) facing = 0;
    else if (St.flipT < 0.45) facing *= smooth(0.15, 0.45, St.flipT);
    if (St.flipT < 0.3) opening *= smooth(0.05, 0.3, St.flipT);
  }
  if (cyc && a.speed > 1) { facing *= smooth(0.45, 0.8, a.lvz / a.speed); opening *= smooth(0.2, 0.7, a.lvz / a.speed); }
  G.facing = facing;

  // Braking, hard turns and breaks let go of it.
  const brake = smooth(0.6, 2.2, -Math.min(G.acc, G.quick));
  const tr = Math.abs(a.turnRate);
  let ahead = I ? clamp(I.near || 0, 0, 1) : 0, bend = 0;
  if (G.measured) {
    // The sway of a release off the line is no break.
    if (v > 3) bend = Math.max(smooth(1.6, 3.2, tr), smooth(5.5, 9, tr * v)) * smooth(3, 5, v);
    // Nor is a bend his plan has him build speed through.
    if (E) bend = Math.max(bend, E.load.x * smooth(3, 5, v), G.planned ? E.brake.x * Math.max(smooth(0.1, 0.4, ahead), smooth(0.5, 1.5, -G.acc)) : E.brake.x);
  } else {
    if (v > 2.5) bend = smooth(1.3, 2.8, tr) * smooth(2.5, 4, v);
    if (E) bend = Math.max(bend, E.load.x, E.brake.x);
  }
  const R = G.planned ? null : a.route || far;
  if (R && R.sure !== false && Math.abs(R.turn) > 0.7) {
    const sharp = 0.3 + 0.7 * smooth(0.7, 1.3, Math.abs(R.turn));
    ahead = Math.max(ahead, sharp * (R.ahead > 0 ? 1 - smooth(0.4, 0.95, R.ahead / Math.max(3, v)) : 1 - smooth(0.5, 2, -R.ahead)));
  }
  G.near = ahead;
  const other = mode === "cut" || mode === "stop" || mode === "turn";
  G.bent = Math.max(G.bent - dt * 1.2, bend, other ? 1 : 0, mode === "loco" && st.sector !== 0 ? 0.8 : 0);
  go *= (1 - brake) * (1 - 0.8 * bend) * (1 - ahead);
  if (cyc) go *= G.measured ? opening : facing;

  const most = I ? clamp(I.most ?? 1, 0, 1) : 0;
  G.most = most;
  const quit = Math.max(brake, ahead, bend * 0.8);
  // Out of a start from rest he comes up gradually once he has leveled off.
  const eased = G.measured ? TUNE.fall + (TUNE.glide - TUNE.fall) * (1 - smooth(0.1, 0.35, G.from / G.top)) * (1 - G.bent) : 0.22, fall = eased + (TUNE.drop - eased) * quit;
  // The speed this push began from, and the speed its curve heads for.
  const idle = !G.fresh && G.sWork.x < 0.15 && G.quick < 1;
  if (v < G.from || idle) G.from = v;
  const work = ease(G, G.sWork, go, go > G.sWork.x ? TUNE.rise : fall, dt);
  G.work = clamp(work, 0, 1);

  let deep, left = 1;
  if (G.measured) {
    // What is left of the acceleration says where the curve levels off.
    // The smoothing reads a fading push a little late.
    const late = G.fresh ? 1 : (1 - gain * 0.05) * (1 - gain * 0.072);
    const aim = clamp(v + (Math.max(0, G.acc) * late) / gain, 0.82 * G.top, s0);
    if (G.fresh || idle || !G.aim) G.aim = aim;
    else if (commit > 0.5 && G.quick > 0.7 * G.acc && v > 1.5) G.aim += (aim - G.aim) * damp(0.12, dt);
    G.along = v / G.aim;
    deep = depthAt(G.along, DEPTH2);
    // Knowing where he will level off, he comes up into it.
    const cap = I && I.cap > 2 ? I.cap : 0;
    if (cap && v < cap + 0.3) {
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
  const goal = (deep / DEEPEST) * most * held * (other ? 0 : cyc && G.measured ? 0.4 + 0.6 * facing : 1);
  const d = ease(G, G.sDeep, goal, 0.08, dt);
  G.drive = clamp(G.work * d, 0, 1.2) * w;
  G.lean = G.drive * DEEPEST * RAD;

  // Quick steps last until he is nearly up to speed. Older bodies keep
  // the cadence their bursts were matched to.
  const pace = G.measured && go > 0 ? go * (1 - smooth(0.76, 0.9, G.along)) * (0.4 + 0.6 * left) * smooth(0.8, 2, a.speed) * most * (1 - 0.5 * G.bent) * (cyc ? facing : 1) : 0;
  G.pace = clamp(ease(G, G.sPace, pace, pace < G.sPace.x ? 0.08 : 0.1, dt), 0, 1) * w;
  G.cad = driveCadence(a.speed);

  const fwd = cyc ? facing : mode === "start" ? 1 : 0;
  const calm = fwd <= 0 || u <= 0.25 || u >= 0.8 ? 0 : (1 - G.work) * smooth(0.25, 0.4, u) * (1 - smooth(0.66, 0.8, u)) * fwd * most * (1 - G.bent) * (a.flags & 2 ? 0 : 1);
  G.calm = ease(G, G.sCalm, calm, 0.2, dt) * w;

  const arms = I ? clamp(I.arms ?? 1, 0, 1) : 0;
  const free = ease(G, G.sArm, arms * fwd * smooth(1, 2.4, a.speed) * (1 - 0.8 * bend) * (1 - ahead), 0.08, dt) * w;
  const pump = go <= 0 ? 0 : go * most * (1 - smooth(0.78, 0.92, G.along)) * (1 - 0.4 * G.bent) * (0.4 + 0.6 * left);
  G.pump = ease(G, G.sPump, pump, pump > G.sPump.x ? 0.1 : Math.max(0.12, fall), dt);
  const W = a.layerW;
  G.armL = free * (1 - W[0]) * (1 - W[2]);
  G.armR = G.armL * (1 - (a.started ? W[1] : a.flags & 2 ? 1 : 0));
  if (G.measured || G.shaped) posture(a, G, v, dt, fwd, most, quit, arms, mode, cyc && st.sector === 0);
  G.fresh = false;
}

// A route break shaped by its own layer (a.effort.brk, where there is one)
// has the body.
function taken(a) {
  const E = a.effort, K = E && E.brk;
  return K && K.live ? clamp(K.hold ? 1 : K.w || 0, 0, 1) : 0;
}

// Weights for gait-shape.js.
function posture(a, G, v, dt, fwd, most, quit, arms, mode, ahead) {
  const own = G.measured ? (1 - taken(a)) * G.w : 0;
  const W = a.layerW;
  G.heldL = Math.max(W[0], W[2]); G.heldR = Math.max(G.heldL, a.started ? W[1] : a.flags & 2 ? 1 : 0);
  const free = most * own * (1 - G.heldL);
  // Out of a stance the back is set before the push has been read in full.
  const early = mode === "start" || (mode === "idle" && v > 0.2) ? smooth(0.3, 0.7, G.quick / Math.max(1, G.avail)) * (1 - quit) : 0;
  const going = Math.max(G.work, early) * (mode === "start" ? 1 : fwd);
  const shape = going > 0 && free > 0 ? going * Math.max(smooth(0.05, 0.5, G.drive), early > 0 ? early * (1 - smooth(0.3, 0.5, G.u)) : 0) * free : 0;
  G.shape = clamp(ease(G, G.sShape, shape, shape > G.sShape.x ? 0.05 : 0.1, dt), 0, 1);
  const cap = G.pump <= 0.1 && G.shape <= 0.1 ? 0 : smooth(0.1, 0.6, Math.max(G.pump, G.shape)) * smooth(0.05, 0.4, Math.max(G.drive, early)) * arms * own * (1 - quit);
  G.cap = clamp(ease(G, G.sCap, cap, cap > G.sCap.x ? 0.06 : 0.1, dt), 0, 1);

  // Braking: the chest comes up, and as the speed goes the hips sit down
  // and the chest tips back.
  const dec = -Math.min(G.acc, 0.5 * (G.acc + G.quick));
  if (G.fresh) G.peak = G.acc < -1.5 ? v - G.acc * 0.4 : v;
  else G.peak = Math.max(v, G.peak - dt * (G.acc < -1.5 ? 0.8 : 3));
  let sit = 0;
  if (dec > 1.5 && own > 0 && ahead) {
    const shed = 1 - v / Math.max(G.peak, 1);
    sit = smooth(1.8, 3.8, dec) * smooth(0.3, 1.8, -G.quick) * smooth(3, 4.5, G.peak) * (0.3 + 0.7 * smooth(0.1, 0.6, shed))
      * smooth(0.2, 1, v) * (1 - smooth(1.2, 2.5, Math.abs(a.turnRate))) * fwd * free;
    // Where effort.js was retuned for this body it already sits him back some.
    if (a.effort && a.effort.soft) sit *= 0.6;
  }
  G.sit = clamp(ease(G, G.sSit, sit, sit > G.sSit.x ? 0.1 : 0.12, dt), 0, 1);
  G.free = clamp(ease(G, G.sFree, arms * (1 - G.heldL), 0.08, dt), 0, 1);
  G.shaped = true; G.seat = G.fresh;
}
// After the gait is chosen: eases toward the tip and shift it asked for.
export function settleShape(a, G, dt) {
  const own = G.measured && (G.wantTip || G.wantOver) ? (1 - taken(a)) * G.w : 0, want = G.wantTip * own;
  G.tip = ease(G, G.sTip, want, G.sTip.x < 0 && want > G.sTip.x ? 0.04 : 0.07, dt);
  G.over = ease(G, G.sOver, G.wantOver * own, 0.12, dt);
  G.seat = false;
  G.low = G.over * TUNE.low;
  // The hips come back over the feet for the last step.
  G.plant = G.sit > 0 ? G.sit * smooth(0.8, 2.4, a.speed) : 0;
  const E = a.effort;
  G.sunk = E && E.live ? E.sink : 0;
  if (!G.measured && G.shape < 1e-3 && G.sit < 1e-3 && G.cap < 1e-3 && Math.abs(G.tip) + G.over < 1e-3) {
    G.shaped = false; G.shape = G.sit = G.plant = G.cap = G.tip = G.over = G.low = 0;
    for (let i = SPRINGS.length - 6; i < SPRINGS.length; i++) { G[SPRINGS[i]].x = 0; G[SPRINGS[i]].v = 0; }
  }
}
// How far ahead of its stride a body leaning `lean` carries its hips,
// when the clips put the middle of each contact at `mid`.
export const overStride = (G, mid) => (G.lean < 1e-3 ? 0 : clamp(mid - (-0.08 + (TUNE.under + 0.08) * clamp(G.lean / (DEEPEST * RAD), 0, 1.1)), 0, TUNE.over) * smooth(0.05, 0.4, G.drive));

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
  const r = rig.rest, o = A.lo * 3;
  qmul(CL, 0, Q, 12, q, A.cl * 4); qmul(UP, 0, CL, 0, q, A.up * 4);
  qrot(U, 0, UP, 0, r[o], r[o + 1], r[o + 2]);
  return Math.atan2(U[2] * hx - U[0] * hz, -U[1]);
}
const leanOf = (g) => Math.atan2((g[26] + g[56] - g[38] - g[68]) / 2, (g[25] + g[55] - g[37] - g[67]) / 2);

// { lean, lo, hi, step, cad } of a cycle, or of a start with its lean over time.
let lastC = null, lastK = null;
export function clipGait(lib, c) {
  if (c === lastC) return lastK;
  lastK = known.get(c) || measureClip(lib, c); lastC = c;
  return lastK;
}
function measureClip(lib, c) {
  let K;
  const rig = lib.rig, P = probe.pose;
  let lo = 9, hi = -9, lean = 0, mid = 0, down = 0;
  const leg = rig.legs[0].reach;
  const look = (t, arms) => {
    const g = forward(rig, sample(lib, c, t, P), probe.fk).gp;
    for (let s = 0; s < 2; s++) if (P.c[s] > 0.5) { mid += (g[44 + s * 30] - (g[38] + g[68]) / 2) / leg; down++; }
    if (arms) { chest(P.q); for (let s = 0; s < 2; s++) { const x = swingOf(rig, P.q, rig.arms[s]); if (x < lo) lo = x; if (x > hi) hi = x; } }
    return leanOf(g);
  };
  if (c.loop) {
    for (let i = 0; i < 16; i++) lean += look((i / 16) * c.dur, true) / 16;
    K = { lean, lo, hi, step: (c.speed * c.dur) / 2, curve: null, raw: null, cad: 2 / c.dur, mid: down ? mid / down : -0.1, mids: null };
  } else {
    const n = Math.ceil(c.dur * 10) + 1, raw = new Float64Array(n), curve = new Float64Array(n), at = new Float64Array(n), cnt = new Float64Array(n), mids = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const t = Math.min(c.dur, i / 10);
      mid = down = 0; look(Math.min(c.dur, t + 0.05), false); raw[i] = look(t, t > 0.3); at[i] = mid; cnt[i] = down;
    }
    for (let i = 0; i < n; i++) {
      let s = 0, m = 0; for (let j = Math.max(0, i - 2); j <= Math.min(n - 1, i + 2); j++) { s += raw[j]; m++; } curve[i] = s / m;
      s = m = 0; for (let j = Math.max(0, i - 3); j <= Math.min(n - 1, i + 3); j++) { s += at[j]; m += cnt[j]; } mids[i] = m ? s / m : -0.2;
    }
    let cad = 4.3;
    const k = c.clock;
    if (k && k.length > 1) {
      let i = 0; while (i < k.length - 2 && k[i][0] < 0.25) i++;
      let j = k.length - 1; while (j > i + 1 && k[j][0] > c.dur + 0.15) j--;
      if (k[j][0] > k[i][0]) cad = clamp(Math.abs(k[j][1] - k[i][1]) / (k[j][0] - k[i][0]), 2.5, 6);
    }
    if (hi < lo) { lo = -1.5; hi = 0.6; }
    K = { lean: curve[n >> 1], lo, hi, step: 0, curve, raw, cad, mid: -0.2, mids };
  }
  known.set(c, K);
  return K;
}
// The same for a whole ladder of cycles, a row of numbers each and the
// last row twice over.
export const ROW = 7, LEAN = 1, BACK = 2, FORE = 3, MID = 4;
const CAD = 5, STEP = 6;
const tables = new WeakMap();
export function ladderGait(lib, lad) {
  let T = tables.get(lad);
  if (T) return T;
  const n = lad.length;
  T = new Float64Array((n + 1) * ROW);
  for (let i = 0; i <= n; i++) {
    const c = lad[Math.min(i, n - 1)], K = clipGait(lib, c);
    T.set([c.speed, K.lean, K.lo, K.hi, K.mid, K.cad, K.step], i * ROW);
  }
  tables.set(lad, T);
  return T;
}
export const between = (T, o, w, k) => T[o + k] + (T[o + ROW + k] - T[o + k]) * w;
function readAt(T, v, k) {
  const end = T.length - 3 * ROW;
  let o = 0;
  while (o < end && v > T[o + ROW]) o += ROW;
  const x = T[o], y = T[o + ROW], p = T[o + k];
  return o > end ? p : p + (T[o + ROW + k] - p) * clamp((v - x) / (y - x), 0, 1);
}
export const cadAt = (T, v) => readAt(T, v, CAD);
export const leanAt = (T, v) => readAt(T, v, LEAN);
// Speed on a ladder whose cycles step `step` long.
export function speedFor(T, step) {
  const end = T.length - 2 * ROW;
  if (end < ROW || step <= T[STEP]) return T[0];
  for (let o = ROW; o <= end; o += ROW) {
    const s1 = T[o + STEP];
    if (step <= s1) { const s0 = T[o - ROW + STEP]; return T[o - ROW] + ((T[o] - T[o - ROW]) * (step - s0)) / Math.max(1e-3, s1 - s0); }
  }
  return T[end];
}
function along(C, t) {
  const x = clamp(t * 10, 0, C.length - 1.001), i = Math.floor(x);
  return C[i] + (C[i + 1] - C[i]) * (x - i);
}
export const startLean = (K, t) => along(K.curve, t);

// ---- Starts.
// Whether a start from a ready stance is hard enough to drive out of.
export const hardStart = (G) => G.quick > 0.45 * G.a0;
// Whether the push behind a start is over, or too easy for the clip.
export const spent = (a, G) => a.surge < -20 || (G.age > 0.1 && G.quick < 0.1 * G.a0 && G.acc < 0.18 * G.a0)
  || (a.sel.st.age > 0.25 && G.sWork.x < 0.4 && G.quick < 0.4 * G.a0);

// Playback rate of start clip c at rig speed v and clip speed cs.
export function startRate(a, G, c, age, v, cs, old) {
  if (!G.measured) return old;
  const K = clipGait(a.lib, c);
  // The first step keeps pace with the body; after that the steps keep
  // a driving rhythm as far as the stride allows.
  const fit = clamp(v / Math.max(1.5, cs), 0.6, 1.4);
  let r = G.cad / K.cad;
  r = clamp(r, fit / (1 + TUNE.reach), fit / 0.78);
  r = clamp(r, 0.75, 1.4);
  return old + (r - old) * smooth(0.1, 0.35, age) * G.w;
}
// The first steps out of a stance keep their length.
export function startStride(a, stride) {
  const st = a.sel.st;
  if (st.mode !== "start" || !a.gait.measured || !st.c.full || stride >= TUNE.open1) return stride;
  return Math.max(stride, TUNE.open1 + (0.75 - TUNE.open1) * smooth(0.3, 0.6, st.age));
}
// How far the whole body tips over start clip K at time t. It makes up
// what the clip lacks; a clip that leans well past a full drive is eased
// up once the get-off is over.
export function startTip(G, K, t, age) {
  const have = startLean(K, t), more = 12 * RAD + G.lean - have;
  if (more > 0) return Math.min(more, TUNE.tip) * smooth(0.1, 0.6, G.work) * smooth(0.1, 0.4, age);
  // Neither a held-back drive nor the smoothed curve of a clip that is
  // rising fast takes off more than the clip shows too much of now.
  const full = Math.min(G.lean / Math.max(G.most, 0.4), DEEPEST * RAD * 1.06);
  const less = 12 * RAD + Math.max(G.lean, full) - Math.min(have, along(K.raw, t));
  return Math.max(Math.min(0, less + TUNE.spare), -0.2) * smooth(0.3, 0.8, G.work) * smooth(0.05, 0.35, age);
}
// Lean and swing over a start clip.
export function overStart(a, G, c, t, age, dt) {
  const K = clipGait(a.lib, c), have = startLean(K, t);
  const more = 12 * RAD + G.lean - have;
  if (G.measured) {
    G.wantTip = startTip(G, K, t, age); G.wantOver = overStride(G, along(K.mids, t)) * smooth(0.1, 0.5, age);
    G.tilt = 0; G.keep = G.w;
  } else {
    // Only add to what the clip shows, once the get-off is past.
    G.tilt = more > 0 ? Math.min(more, 0.25) * smooth(0.1, 0.6, G.work) * smooth(0.2, 0.5, age) * G.w : 0;
    G.keep = 0; G.wantTip = G.wantOver = 0;
  }
  swingAbout(G, K.lo, K.hi, dt);
}
// Whether a start clip built for a harder push has run ahead of the body
// into a taller, longer stride than his drive calls for.
export function outrun(a, G, c, t, age, v, cs) {
  if (age < TUNE.handOn || G.work < 0.5) return false;
  // Not before the first step has landed.
  const k = c.clock;
  if (k) for (let i = 0; i < k.length; i++) if (k[i][0] > 0.05) { if (t < k[i][0]) return false; break; }
  return cs > v * TUNE.outrun || 12 * RAD + G.lean - startLean(clipGait(a.lib, c), t) > 0.14;
}
export function swingAbout(G, lo, hi, dt) {
  if (!G.swung) { G.sLo.x = lo; G.sHi.x = hi; G.sLo.v = G.sHi.v = 0; G.swung = true; }
  else if (dt > 0) { settle(G.sLo, lo, 0.1, dt); settle(G.sHi, hi, 0.1, dt); }
  G.lo = G.sLo.x; G.hi = G.sHi.x;
}
// Nothing of it over other clips.
export function overOther(G) { G.tilt = 0; G.keep = 0; G.wantTip = G.wantOver = 0; }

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
    if (w <= 0 && T.x === 0 && O.x === 0 && T.v === 0 && O.v === 0) continue;
    const n = clamp((swingOf(rig, q, A) - mid) / half, -1, 1);
    const goal = n * (n > 0 ? fore : back) * w;
    // The elbow opens as the arm drives back, throwing the hand behind the hip.
    const open = n < 0 ? -TUNE.open * p * smooth(0, 1, -n) * w : 0;
    let turn, hinge;
    if (dt > 0) { turn = settle(T, goal, 0.025, dt); hinge = settle(O, open, 0.03, dt); }
    else { turn = T.x = goal; hinge = O.x = open; T.v = O.v = 0; }
    // About the chest's left the arm goes back.
    if (turn > 1e-4 || turn < -1e-4) {
      qexp(Rq, 0, -hx * turn, 0, -hz * turn);
      qinvmul(Lq, 0, CL, 0, Rq, 0); qmul(Lq, 0, Lq, 0, CL, 0);
      qmul(q, A.up * 4, Lq, 0, q, A.up * 4);
    }
    if (hinge < -1e-3) {
      const r = rig.rest, o = A.ha * 3;
      qmul(LO, 0, UP, 0, q, A.lo * 4); qrot(F, 0, LO, 0, r[o], r[o + 1], r[o + 2]);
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
