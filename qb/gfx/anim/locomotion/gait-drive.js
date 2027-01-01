// How hard a runner drives, read from his velocity against what his body
// can give at that speed: a = A0 (1 - v / S). A committed drive keeps its
// forward lean, quick short steps and long arm swing for as long as the
// acceleration lasts, and rises out of it as he nears the speed he is
// driving toward. A cruise at the same speed runs taller and easier.
import { clamp, smooth, damp, qrot, qmul } from "./math.js";
import { sample } from "./library.js";
import { makePose, makeFK, forward } from "./rig.js";

// Capacity assumed for bodies that don't state one.
export const TOP = 9.8, A0 = 8.9;
const RAD = Math.PI / 180, S0 = 1.0264;

// Tuning.
export const TUNE = {
  lo: 0.3, hi: 0.85, // share of a committed drive's acceleration that counts as driving
  curve: 0.9, // asymptote of a committed drive in play, as a share of the all-out one
  rise: 0.06, fall: 0.11, glide: 0.17, drop: 0.07, // half lives of the posture; `glide` once a start has leveled off
  linger: 0.3, flat: 0.6, // bodies with constant acceleration: half life and share of the depth kept
  pace0: 0.73, pace1: 0.87, // how far along his push the quick steps give way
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
  handOn: 0.45, outrun: 1.23, // when a start clip that outruns him gives way to the cycles
  open1: 0.95, // shortest the first steps are drawn
  chop: 0.18, // quicker steps while braking
  gather: 0.14, // half life of the depth and quick steps let go coming into a shaped break
};

// What a caller fills each frame and passes as inp.gait.
// `near` 0..1: a break or stop he knows of is close. `planned`: `near`
// comes from planned breaks, so route hints are not read again.
// `use`: share of his acceleration he gives in play. `cap`: the speed he
// means to level off at, or 0 when unknown. `cadence` multiplies the steps
// a second of the cycles; ease it in and out.
export const createGaitInput = () => ({ w: 0, arms: 1, most: 1, push: 0, near: 0, planned: false, top: TOP, accel: A0, use: 0.95, cap: 0, measured: false, hold: 0, known: NaN, cadence: 1, was: 0 });

// What the clips under him show and what is laid over them (gait-shape.js).
// `c0`..`k` are the cycles mixed, `shot` a start clip, `hand` its crossover.
const createLook = () => ({ lib: null, c0: null, c1: null, w: 0, d0: null, d1: null, dw: 0, k: 0, shot: null, hand: null, over: null, live: false,
  D: new Float64Array(10), A: new Float64Array(6), known: false, hang: 0, bal: 0, capL: false, capR: false });
function resetLook(L) { L.live = L.known = L.capL = L.capR = false; L.shot = L.hand = L.c0 = L.d0 = null; L.A.fill(0); L.hang = L.bal = 0; }

// Eased values, kept flat: S[i] the value and S[i + 1] its velocity.
const W_ = 0, WORK = 2, DEEP = 4, PACE = 6, PUMP = 8, CALM = 10, ARM = 12, SHAPE = 14, CAP = 16, SIT = 18, FREE = 20, TIP = 22, OVER = 24;
export function createGait() {
  return { on: false, fresh: true, age: 0, w: 0, v0: 0, quick: 0, acc: 0, avail: A0, share: 0, effort: 0, work: 0, drive: 0,
    top: TOP, a0: A0, use: 0.95, measured: false, hold: 0, u: 0, aim: 0, along: 0, lean: 0, pace: 0, tilt: 0, keep: 0, calm: 0, bent: 0, cad: 0,
    pump: 0, armL: 0, armR: 0, deep: 0, from: 0, facing: 0, most: 1, near: 0, planned: false, rate: 1, own: 0,
    shape: 0, tip: 0, over: 0, low: 0, sit: 0, cap: 0, heldL: 0, heldR: 0, wantTip: 0, wantOver: 0, peak: 0, free: 0, sunk: 0, plant: 0, shaped: false, seat: false, rest: false,
    S: new Float64Array(26),
    // What the clips under him show and what is laid over them (gait-shape.js).
    look: createLook(),
    // The last reading of the play (gait-read.js).
    seen: { at: -1, key: 0, ph: "", two: false, top: TOP, accel: A0, use: 0.95, held: 0, most: 1, arms: 1, cap: 0, near: 0, planned: false } };
}
export function resetGait(G) {
  G.on = false; G.fresh = true; G.age = 0; G.w = 0; G.v0 = G.quick = G.acc = 0; G.share = G.effort = G.work = G.drive = 0;
  G.lean = G.pace = G.tilt = G.keep = G.calm = G.bent = G.pump = G.armL = G.armR = G.deep = G.from = G.facing = G.near = G.aim = G.along = 0; G.hold = 0;
  G.planned = false; G.rest = false; G.own = 0;
  G.shape = G.tip = G.over = G.low = G.sit = G.cap = G.heldL = G.heldR = G.wantTip = G.wantOver = G.peak = G.free = G.sunk = G.plant = 0; G.shaped = G.seat = false;
  G.S.fill(0);
  resetLook(G.look);
}
// exp(-x) for the steps easing takes, close enough and cheap.
const decayOf = (x) => 1 / (1 + x * (1 + x * (0.48 + x * 0.235)));
let snap = false, step = 0;
// A critically damped spring that rests once it has arrived. A share on
// its way to nothing aims a little past it, so that it gets there.
function ease(S, i, goal, half) {
  if (snap) { S[i] = goal; S[i + 1] = 0; return goal; }
  const x = S[i], v = S[i + 1];
  if (x === goal && v === 0) return goal;
  const out = goal === 0 && x > 0, to = out ? -0.03 : goal, d = x - to;
  if (d > -5e-4 && d < 5e-4 && v > -5e-3 && v < 5e-3) { S[i] = goal; S[i + 1] = 0; return goal; }
  const y = 1.386294 / half, j1 = v + d * y, e = decayOf(y * step), n = e * (d + j1 * step) + to;
  if (out && n <= 0) { S[i] = 0; S[i + 1] = 0; return 0; }
  S[i] = n; S[i + 1] = e * (v - j1 * y * step);
  return n;
}
// The same for a value that may lie either side of zero.
function ease2(S, i, goal, half) {
  if (snap) { S[i] = goal; S[i + 1] = 0; return goal; }
  const x = S[i], v = S[i + 1];
  if (x === goal && v === 0) return goal;
  const d = x - goal;
  if (d > -1e-3 && d < 1e-3 && v > -1e-2 && v < 1e-2) { S[i] = goal; S[i + 1] = 0; return goal; }
  const y = 1.386294 / half, j1 = v + d * y, e = decayOf(y * step);
  S[i] = e * (d + j1 * step) + goal; S[i + 1] = e * (v - j1 * y * step);
  return S[i];
}
// A plainer ease for weights that follow eased ones.
function follow(S, i, goal, half) {
  if (snap) return (S[i] = goal);
  const x = S[i];
  if (x === goal) return goal;
  const d = goal - x;
  if (d > -2e-3 && d < 2e-3) return (S[i] = goal);
  const to = goal === 0 ? -0.02 : goal, n = to + (x - to) * decayOf((0.693147 * step) / half);
  return (S[i] = n < 0 ? 0 : n);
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
  const S = G.S;
  snap = G.fresh; step = dt;
  let w = ease(S, W_, want, 0.08);
  if (want <= 0 && w < 0.01) {
    // Posture still laid over the body eases off before the gait goes.
    if (S[SIT] < 0.01 && S[SHAPE] < 0.01 && S[CAP] < 0.01 && Math.abs(S[TIP]) + S[OVER] < 3e-3) { resetGait(G); return; }
    w = 0;
  }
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
  const acc = G.acc, quick = G.quick, two = G.measured, a0 = G.a0;
  const s0 = G.top * S0, u = v / G.top;
  G.u = u;
  const avail = Math.max(0, a0 * (1 - v / s0));
  G.avail = avail;
  const share = clamp(acc / Math.max(avail, 0.15 * a0), 0, 1);
  G.share = share;
  G.effort = acc < -1 ? clamp(u, 0, 1) * 0.5 : clamp(Math.max(share, u), 0, 1);

  // In play a committed drive runs on a curve a little under the all-out one.
  const gain = (a0 * G.use) / s0; // 1 / time constant of the curve
  const full = two ? gain * (s0 * TUNE.curve - v) : avail;
  const commit = clamp(acc / Math.max(full, 0.2 * a0), 0, 1);

  const st = a.sel.st, E = a.effort && a.effort.live ? a.effort : null, St = a.steer;
  let go = acc > 0.3 ? smooth(TUNE.lo, TUNE.hi, commit) * smooth(0.3, 0.9, acc) : 0;
  // The push ends the moment his speed levels off.
  if (go > 0 && two && quick < acc) go *= smooth(0.1, 0.5, quick / Math.max(0.5, acc));
  if (I && I.push > 0) go = Math.max(go, clamp(I.push, 0, 1));

  // Only running forward shows it: not a backpedal, a shuffle or a hip flip.
  const mode = st.mode, cyc = mode === "loco" || !mode, start = mode === "start";
  const steered = St.live && !St.given;
  let facing = cyc ? (st.sector === 0 ? 1 : 0) : start || mode === "idle" ? 1 : 0;
  // Out of a hip flip the push is under way before the hips are round.
  let opening = facing;
  if (steered && St.way > 0) facing = opening = 0;
  else if (steered) {
    if (St.flip) facing = 0;
    else if (St.flipT < 0.45) facing *= smooth(0.15, 0.45, St.flipT);
    if (St.flipT < 0.3) opening *= smooth(0.05, 0.3, St.flipT);
  }
  if (cyc && a.speed > 1 && (facing > 0 || opening > 0)) { const f = a.lvz / a.speed; facing *= smooth(0.45, 0.8, f); opening *= smooth(0.2, 0.7, f); }
  G.facing = facing;

  // Braking, hard turns and breaks let go of it.
  const slow = -Math.min(acc, quick), brake = slow > 0.6 ? smooth(0.6, 2.2, slow) : 0;
  const tr = Math.abs(a.turnRate);
  let ahead = I ? clamp(I.near || 0, 0, 1) : 0, bend = 0;
  if (two) {
    if (v > 3) {
      // The sway of a release off the line is no break.
      const k = smooth(3, 5, v);
      if (tr * v > 5.5 || tr > 1.6) bend = Math.max(smooth(1.6, 3.2, tr), smooth(5.5, 9, tr * v)) * k;
      if (E) bend = Math.max(bend, E.load.x * k);
    }
    // Nor is a bend his plan has him build speed through.
    if (E && E.brake.x > bend) bend = Math.max(bend, G.planned ? E.brake.x * Math.max(smooth(0.1, 0.4, ahead), smooth(0.5, 1.5, -acc)) : E.brake.x);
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
  const bent = (G.bent = Math.max(G.bent - dt * 1.2, bend, other ? 1 : 0, mode === "loco" && st.sector !== 0 ? 0.8 : 0));
  if (go > 0) {
    go *= (1 - brake) * (1 - 0.8 * bend) * (1 - ahead);
    if (cyc) go *= two ? opening : facing;
  }

  const most = I ? clamp(I.most ?? 1, 0, 1) : 0;
  G.most = most;
  // Coming into a break that takes his feet, he lets go of the drive
  // gradually, so the stride under it keeps its shape through a swing.
  const gather = comesIn(a);
  const quit = Math.max(brake, gather ? 0 : ahead, bend * 0.8);
  // The speed this push began from, and the speed its curve heads for.
  const idle = !G.fresh && S[WORK] < 0.15 && quick < 1;
  if (v < G.from || idle) G.from = v;
  let left = 1, fall = TUNE.fall;
  if (go > 0 || !G.rest) {
    // Out of a start from rest he comes up gradually once he has leveled off.
    const eased = two ? TUNE.fall + (TUNE.glide - TUNE.fall) * (1 - smooth(0.1, 0.35, G.from / G.top)) * (1 - bent) : 0.22;
    fall = eased + (TUNE.drop - eased) * quit;
    G.work = clamp(ease(S, WORK, go, go > S[WORK] ? TUNE.rise : fall), 0, 1);

    let deep;
    if (two) {
      // What is left of the acceleration says where the curve levels off.
      // The smoothing reads a fading push a little late.
      const late = G.fresh ? 1 : (1 - gain * 0.05) * (1 - gain * 0.072);
      const aim = clamp(v + (Math.max(0, acc) * late) / gain, 0.82 * G.top, s0);
      if (G.fresh || idle || !G.aim) G.aim = aim;
      else if (commit > 0.5 && quick > 0.7 * acc && v > 1.5) G.aim += (aim - G.aim) * damp(0.12, dt);
      G.along = v / G.aim;
      deep = depthAt(G.along, DEPTH2);
      // Knowing where he will level off, he comes up into it.
      const cap = I && I.cap > 2 ? I.cap : 0;
      if (cap && v < cap + 0.3) {
        const until = Math.max(0, cap - v) / Math.max(1, acc);
        left = smooth(0, TUNE.settle, until);
        deep *= 0.25 + 0.75 * left;
      }
    } else {
      // Bodies that gain speed at one rate reach the top in a second; their
      // posture is let down over a while longer.
      G.along = u;
      deep = depthAt(u, DEPTH);
      if (G.fresh || deep >= G.deep || u < 0.4) G.deep = deep;
      else G.deep += (deep - G.deep) * damp(TUNE.linger, dt);
      deep = G.deep * TUNE.flat;
    }
    const held = (1 - (1 - TUNE.after) * bent) * (1 - (1 - TUNE.rolling) * smooth(0.15, 0.45, G.from / G.top));
    const goal = (deep / DEEPEST) * most * held * (other ? 0 : cyc && two ? 0.4 + 0.6 * facing : 1);
    const d = ease2(S, DEEP, goal, gather && goal < S[DEEP] ? TUNE.gather : 0.08);
    G.drive = clamp(G.work * d, 0, 1.2) * w;
    G.lean = G.drive * DEEPEST * RAD;

    // Quick steps last until he is nearly up to speed. Older bodies keep
    // the cadence their bursts were matched to.
    const pace = two && go > 0 ? go * (1 - smooth(TUNE.pace0, TUNE.pace1, G.along)) * (0.4 + 0.6 * left) * smooth(0.8, 2, a.speed) * most * (1 - 0.5 * bent) * (cyc ? facing : 1) : 0;
    G.pace = clamp(ease(S, PACE, pace, pace < S[PACE] ? (gather ? TUNE.gather : 0.08) : 0.1), 0, 1) * w;
    const pump = go <= 0 ? 0 : go * most * (1 - smooth(0.78, 0.92, G.along)) * (1 - 0.4 * bent) * (0.4 + 0.6 * left);
    G.pump = ease(S, PUMP, pump, pump > S[PUMP] ? 0.1 : Math.max(0.12, fall));
    G.rest = go <= 0 && idle && S[WORK] === 0 && S[PACE] === 0 && S[PUMP] === 0;
  } else {
    // Nothing of a drive is left. Its depth waits where the next push finds it.
    G.aim = 0; G.along = two ? v / clamp(v, 0.82 * G.top, s0) : u;
    if (!two) G.deep = depthAt(u, DEPTH);
    S[DEEP] = ((two ? depthAt(G.along, DEPTH2) : G.deep * TUNE.flat) / DEEPEST) * most * (1 - (1 - TUNE.after) * bent) * (1 - (1 - TUNE.rolling) * smooth(0.15, 0.45, G.from / G.top)) * (other ? 0 : cyc && two ? 0.4 + 0.6 * facing : 1);
    S[DEEP + 1] = 0;
  }
  G.cad = driveCadence(a.speed);

  const fwd = cyc ? facing : start ? 1 : 0;
  const calm = fwd <= 0 || u <= 0.25 || u >= 0.8 || a.flags & 2 ? 0 : (1 - G.work) * smooth(0.25, 0.4, u) * (1 - smooth(0.66, 0.8, u)) * fwd * most * (1 - bent);
  G.calm = follow(S, CALM, calm, 0.24) * w;

  const arms = I ? clamp(I.arms ?? 1, 0, 1) : 0;
  const free = follow(S, ARM, fwd > 0 && arms > 0 ? arms * fwd * smooth(1, 2.4, a.speed) * (1 - 0.8 * bend) * (1 - ahead) : 0, 0.1) * w;
  const W = a.layerW, heldL = Math.max(W[0], W[2]), heldR = Math.max(heldL, a.started ? W[1] : a.flags & 2 ? 1 : 0);
  G.armL = free * (1 - heldL);
  G.armR = free * (1 - heldR);
  if (two || G.shaped) {
    // Weights for gait-shape.js.
    const own = (G.own = two ? (1 - taken(a)) * w : 0);
    G.heldL = heldL; G.heldR = heldR;
    const body = most * own * (1 - heldL);
    // Out of a stance the back is set before the push has been read in full.
    const early = start || (mode === "idle" && v > 0.2) ? smooth(0.3, 0.7, quick / Math.max(1, avail)) * (1 - quit) : 0;
    const going = Math.max(G.work, early) * (start ? 1 : fwd);
    const shape = going > 0 && body > 0 ? going * Math.max(smooth(0.05, 0.5, G.drive), early > 0 ? early * (1 - smooth(0.3, 0.5, u)) : 0) * body : 0;
    G.shape = follow(S, SHAPE, shape, shape > S[SHAPE] ? 0.06 : 0.12);
    const cap = G.pump <= 0.1 && G.shape <= 0.1 ? 0 : smooth(0.1, 0.6, Math.max(G.pump, G.shape)) * smooth(0.05, 0.4, Math.max(G.drive, early)) * arms * own * (1 - quit);
    G.cap = follow(S, CAP, cap, cap > S[CAP] ? 0.07 : 0.12);

    // Braking: the chest comes up, and as the speed goes the hips sit down
    // and the chest tips back.
    const dec = -Math.min(acc, 0.5 * (acc + quick));
    if (G.fresh) G.peak = acc < -1.5 ? v - acc * 0.4 : v;
    else G.peak = Math.max(v, G.peak - dt * (acc < -1.5 ? 0.8 : 3));
    let sit = 0;
    if (dec > 1.8 && own > 0 && cyc && st.sector === 0 && G.peak > 3) {
      const shed = 1 - v / Math.max(G.peak, 1);
      sit = smooth(1.8, 3.8, dec) * smooth(0.3, 1.8, -quick) * smooth(3, 4.5, G.peak) * (0.3 + 0.7 * smooth(0.1, 0.6, shed))
        * smooth(0.2, 1, v) * (1 - smooth(1.2, 2.5, tr)) * fwd * body;
      // Where effort.js was retuned for this body it already sits him back some.
      if (a.effort && a.effort.soft) sit *= 0.6;
    }
    G.sit = sit > 0 || S[SIT] !== 0 ? clamp(ease(S, SIT, sit, sit > S[SIT] ? 0.1 : want > 0 ? 0.12 : 0.08), 0, 1) : 0;
    G.free = follow(S, FREE, arms * (1 - heldL), 0.1);
    G.shaped = true; G.seat = G.fresh;
  }
  G.fresh = false;
}

// A route break shaped by its own layer (a.effort.brk, where there is one)
// has the body.
function taken(a) {
  const E = a.effort, K = E && E.brk;
  return K && K.live ? clamp(K.hold ? 1 : K.w || 0, 0, 1) : 0;
}
// Whether he is coming into a square or stop cut shaped that way.
export function comesIn(a) {
  const E = a.effort, K = E && E.brk;
  return !!K && !!K.live && K.kind > 0 && K.tau < 0.2 && (!!K.hold || K.w > 0);
}

// After the gait is chosen: eases toward the tip and shift it asked for.
export function settleShape(a, G, dt) {
  const S = G.S;
  snap = G.seat; step = dt; G.seat = false;
  const want = G.wantTip * G.own;
  G.tip = want !== 0 || S[TIP] !== 0 || S[TIP + 1] !== 0 ? ease2(S, TIP, want, S[TIP] < 0 && want > S[TIP] ? 0.04 : 0.07) : 0;
  const over = G.wantOver * G.own;
  G.over = over !== 0 || S[OVER] !== 0 ? Math.max(0, ease2(S, OVER, over, G.w > 0 ? 0.12 : 0.08)) : 0;
  G.low = G.over * TUNE.low;
  // The hips come back over the feet for the last step.
  G.plant = G.sit > 0 ? G.sit * smooth(0.8, 2.4, a.speed) : 0;
  const E = a.effort;
  G.sunk = E && E.live ? E.sink : 0;
  if (!G.measured && G.shape < 1e-3 && G.sit < 1e-3 && G.cap < 1e-3 && Math.abs(G.tip) + G.over < 1e-3) {
    G.shaped = false; G.shape = G.sit = G.plant = G.cap = G.tip = G.over = G.low = 0;
    S.fill(0, SHAPE);
  }
}
// How far ahead of its stride a body leaning `lean` carries its hips,
// when the clips put the middle of each contact at `mid`.
export const overStride = (G, mid) => (G.lean < 1e-3 ? 0 : clamp(mid - (-0.08 + (TUNE.under + 0.08) * clamp(G.lean / (DEEPEST * RAD), 0, 1.1)), 0, TUNE.over) * smooth(0.05, 0.4, G.drive));

// ---- What each clip already shows.
const known = new WeakMap();
const probe = { pose: makePose(), fk: makeFK() };
const Q = new Float64Array(20), CL = new Float64Array(4), UP = new Float64Array(4);
const ax = new Float64Array(3), U = new Float64Array(3);
let hx = 1, hz = 0; // the chest's left, level

export function chest(q) {
  for (let i = 0; i < 4; i++) Q[i] = q[4 + i];
  for (let i = 4; i <= 12; i += 4) qmul(Q, i, Q, i - 4, q, i + 4);
  qrot(ax, 0, Q, 12, 1, 0, 0);
  const n = Math.sqrt(ax[0] * ax[0] + ax[2] * ax[2]) || 1;
  hx = ax[0] / n; hz = ax[2] / n;
}
// Swing of the upper arm from hanging straight down, forward positive.
export function swingOf(rig, q, A) {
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
export const ROW = 7, LEAN = 1, MID = 4;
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
  || (a.sel.st.age > 0.25 && G.work < 0.4 && G.quick < 0.4 * G.a0);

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
// Lean over a start clip.
export function overStart(a, G, c, t, age) {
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
// Nothing of it over other clips.
export function overOther(G) { G.tilt = 0; G.keep = 0; G.wantTip = G.wantOver = 0; G.look.live = false; }

// ---- Body.
// Forward tilt for post.js. The part of `gz` that came from speeding up
// gives way to the drive's own.
export function gaitTilt(G, a, gz, g) {
  if (G.keep <= 0 && !G.tilt) return gz;
  const plain = a.accZ > 0 ? Math.min(0.14, a.accZ * 0.016 * g) : 0;
  const out = gz - plain * G.keep + G.tilt * 1.05;
  return clamp(out, Math.min(gz, -0.16), Math.max(gz, 0.3));
}
