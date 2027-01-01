// Free scrambling: what moving costs the throw, and what the grade reads of
// his feet. See free-scramble.js.
//
// The cost comes from state.free.carry, the pace his feet still carry: how
// fast he is going, how far the ball has to go, and which way he moves
// against the throw. A light step in the pocket costs a little and keeps all
// of his arm. A run costs more the deeper he throws, and most across his
// body or while backing away. Once his feet are set again it costs nothing.

import { clamp } from "./geom.js";
import { hypot } from "./math.js";
import { pressureRead } from "./rush.js";
import { POCKET } from "./pocket.js";

export const THROW = {
  // Pace (yd/s) under which his feet are set.
  still: 0.6,
  // A pocket step costs in full from `stepFull` and no more up to `stepTop`.
  stepFull: 2.3,
  stepTop: 3.4,
  // Pace from which he is running, and from which a run costs all it can.
  hard: 4.5,
  runFull: 5.9,
  // Backing away is slower: its pace past `stepTop` counts this much more.
  backPace: 0.4,

  // Error (yd, one standard deviation) of a pocket step.
  stepSd: 0.05,
  stepAcross: 0.02,
  stepBack: 0.01,

  // Depths (yards) the curves below are given at.
  depths: [7, 14, 22, 30],
  // How much of a throw's depth is its length, less `drop`, beside its air yards.
  lengthShare: 0.3,
  drop: 7,
  // Error of a full run with the flow, and what across the body or backing away adds.
  runSd: [0.24, 0.55, 1.4, 1.8],
  acrossSd: [0.4, 0.6, 0.6, 0.6],
  backSd: [0.35, 0.55, 0.5, 0.5],
  // Share of arm speed a full run loses, and what across or back adds.
  arm: [0.03, 0.05, 0.09, 0.1],
  armOff: [0.03, 0.03, 0.03, 0.03],
  // Share of his longest throw a full run loses.
  reach: 0.12,
  reachOff: 0.12,

  // Across the body: running one way across the field and throwing to the
  // other. Shares of his path and of the throw that run across the field.
  acrossRun: [0.4, 0.7],
  acrossThrow: [0.15, 0.4],
  // Share of his path going backward.
  back: [0.35, 0.75],
  // A designed boot, rolled the way it was called: the share of a run's cost.
  boot: 0.3,

  // Seconds a pressed throw keeps the pace it was pressed at.
  pressHold: 0.6,

  // What the grade reads of his feet.
  // Seconds from a rusher under which he had to move (grading.js CLOSE).
  close: 1.4,
  // Pace from which a run has begun, and seconds below `settle` that end it.
  runFrom: 3.7,
  builtFor: 0.8, // most seconds of building up to that pace
  settle: 1.5,
  settleFor: 0.25,
  // Seconds past the end of his drop in which depth given up is added back.
  grace: 0.3,
  // A hard run in a clean pocket, and what it takes off a plus.
  hardGrade: 4.9,
  // Seconds after a hard run in which a throw still on the run counts as one.
  hardFor: 0.4,
  hardCost: 0.5,
  // Yards within which a free rusher, often one his own running drew off a
  // block, keeps that charge from calling the pocket clean.
  near: 4,
  // Running into the man who sacks him: pace, share of it toward him, and
  // seconds that count before the sack.
  intoPace: 3.7,
  intoShare: 0.5,
  intoFor: 0.4,
  // Yards run up toward the line from a clean start that count as well,
  // also once he has stopped there.
  charge: 2,
  // Yards behind his drop, in the pocket, that cost on a sack.
  drift: 2.5,
  // Circling: yards covered in the pocket and changes of direction.
  circlePath: 10,
  circleTurns: 2,
  // Seconds an escape from pressure is given: before a sack is a hold again,
  // and in which a throw or a sack inside the pocket still follows it.
  escapeFor: 3,
  // An escape in the pocket: about a yard and a half of his own movement
  // under pressure, at any pace, made within `dodgeOver` seconds. Taps with
  // less than `dodgeGap` seconds between them are one move.
  dodge: 1.15,
  dodgeOver: 1.2,
  dodgeGap: 0.4,
  // Share of that move away from the rusher, at least: a sidestep across his
  // path counts, going at him doesn't.
  dodgeAway: -0.3,
  // Seconds before the rush came that a move may begin and still count the
  // ground it covers once the rush is there.
  dodgeEarly: 0.4,
  // Seconds a step in a clean pocket may last and be over once let go.
  calmStep: 0.25,
  // Seconds standing still after it that end it before a sack.
  stand: 0.6,
  // Yards short of his drop's depth from which abandoning it costs on an early sack.
  short: 1.5,
  // Broke out of his drop and kept running: a sack costs one `fault`, the
  // hold timed `brokeFor` seconds back, unless he stood `stand` seconds or
  // went upfield by more than `brokeUp` of his way.
  brokeFor: 3,
  brokeUp: 0.85,
  // Moved away from a rush he could see during his drop: pressure showing,
  // or a rusher nobody blocks within `fleeNear` yards. `flee` yards of it
  // count. A sack then costs what one at that moment did, the hold timed
  // `fleeFor` seconds back at most.
  fleeNear: 9,
  flee: 0.75,
  fleeFor: 4,
  // What leaving a clean pocket, cutting the drop short, running into a
  // rusher, drifting and circling cost.
  fault: 0.5,
};

// The name of a run's error, by the way he runs.
const RUN_LABEL = { flow: "throwing on the run", across: "throwing across his body", back: "throwing on the retreat" };

const closeOf = (state, d) => (state.physics === 2 ? POCKET.close : Math.max(4, d.attrs.speed * 0.9));
// When the tackle that ended the play began: the struggle after it isn't his.
const hitAt = (state, t) => (state.tackle && state.qb && state.tackle.carrier === state.qb.id ? Math.min(t, state.tackle.t0) : t);

const ramp = (v, a, b) => clamp((v - a) / (b - a), 0, 1);
const span = (v, [a, b]) => ramp(v, a, b);

function curve(ys, x) {
  const xs = THROW.depths;
  if (x <= xs[0]) return ys[0];
  for (let i = 1; i < xs.length; i++) if (x <= xs[i]) return ys[i - 1] + (ys[i] - ys[i - 1]) * ramp(x, xs[i - 1], xs[i]);
  return ys[ys.length - 1];
}

// The pace his feet carry into a throw now. A throw already pressed keeps
// the pace it was pressed at.
export function carryOf(state) {
  const f = state.free;
  const qb = state.qb;
  const c = f.carry || { vx: qb.vx, vy: qb.vy, speed: hypot(qb.vx, qb.vy) };
  const p = f.throwPress && state.t - f.throwPress.t <= THROW.pressHold ? f.throwPress.carry : null;
  const best = p && p.speed > c.speed ? p : c;
  const sp = best.speed > 0 ? best.speed : 0;
  const l = hypot(best.vx, best.vy);
  if (!sp || l < 1e-6) return { vx: 0, vy: 0, speed: 0 };
  return { vx: (best.vx / l) * sp, vy: (best.vy / l) * sp, speed: sp };
}

// His pace as the cost counts it.
export function paceOf(c) {
  if (!(c.speed > 0)) return 0;
  if (c.speed <= THROW.stepTop) return c.speed;
  return c.speed + (c.speed - THROW.stepTop) * THROW.backPace * Math.max(0, -c.vy / c.speed);
}

// Rolling with the boot the play called.
export const onBoot = (state, vx) => !!(state.drop && state.drop.boot && !state.scramble && state.bootSide && vx * state.bootSide > 0 && state.t < state.drop.setTime + 1.8);

export const depthBand = (air) => (air < 10 ? "short" : air < 20 ? "mid" : "deep");

const rush = (p) => (p ? { t: p.t, pressure: p.pressure, ttc: p.ttc, rusherId: p.rusherId || null } : null);
const rushNow = (state) => ({ t: state.t, pressure: state.pressure.level, ttc: state.pressure.ttc, rusherId: state.pressure.rusherId || null });

// Whether a step laid over a boot's roll leaves the roll going. The throw
// then costs what it costs off that roll.
export const ridesRoll = (state) => !!(state.free && state.free.ride && state.drop && state.drop.boot && state.platform === "moving");

// The rush as the grade reads it: as it stands on him, without the time his
// own pace away buys. Having broken off his drop early, he is nearer the rush
// than the play put him, so until the drop would have ended the depth he gave
// up is added back.
function rushRead(state) {
  const qb = state.qb;
  let now = rushNow(state);
  if (state.rushers && (qb.vx || qb.vy)) {
    const { vx, vy } = qb;
    qb.vx = 0;
    qb.vy = 0;
    const p = pressureRead(state);
    qb.vx = vx;
    qb.vy = vy;
    now = { t: state.t, pressure: p.level, ttc: p.ttc, rusherId: p.rusherId || null };
  }
  const d = now.rusherId && state.byId[now.rusherId];
  const set = state.dropTarget;
  if (!d || !set || !state.drop || state.drop.boot || state.free.ride || state.t >= state.drop.setTime + THROW.grace) return now;
  const short = state.qb.y - set.y;
  if (short <= 0 || d.y <= state.qb.y) return now;
  const dx = d.x - state.qb.x;
  const dy = d.y - state.qb.y;
  const ttc = now.ttc + (hypot(dx, dy + short) - hypot(dx, dy)) / closeOf(state, d);
  return { ...now, ttc, pressure: ttc < 0.45 ? "hurried" : ttc < 1 ? "muddy" : "clean" };
}

// What moving costs a throw at `aim` now, or null with no free scramble.
//   sd     error added to the throw, yards (one standard deviation)
//   label  the name of that error
//   arm    share of his arm speed he keeps (1 is all of it)
//   reach  share of his longest throw he keeps
//   info   kept on state.throwInfo.run for the grade and the result card
// Pure: it may be asked several times for one throw.
export function freeThrow(state, aim, typeKey) {
  const f = state.free;
  if (!f) return null;
  const qb = state.qb;
  const c = carryOf(state);
  const pace = paceOf(c);
  const dx = aim.x - qb.x;
  const dy = aim.y - qb.y;
  const dist = hypot(dx, dy);
  const air = aim.y - state.los;
  const step = ramp(pace, THROW.still, THROW.stepFull);
  const boot = step > 0 && onBoot(state, c.vx);
  const run = ramp(pace, THROW.stepTop, THROW.runFull) * (boot ? THROW.boot : 1);
  let sd = 0;
  let arm = 1;
  let reach = 1;
  let across = 0;
  let back = 0;
  if (step > 0) {
    const ux = c.vx / c.speed;
    const uy = c.vy / c.speed;
    back = span(-uy, THROW.back);
    const against = dist > 0.5 ? (-Math.sign(ux) * dx) / dist : 0;
    across = span(Math.abs(ux), THROW.acrossRun) * span(against, THROW.acrossThrow);
    const off = Math.max(across, back);
    const depth = (1 - THROW.lengthShare) * Math.max(0, air) + THROW.lengthShare * Math.max(0, dist - THROW.drop);
    const stepSd = (THROW.stepSd + Math.max(THROW.stepAcross * across, THROW.stepBack * back)) * step;
    const runSd = curve(THROW.runSd, depth) + Math.max(curve(THROW.acrossSd, depth) * across, curve(THROW.backSd, depth) * back);
    sd = stepSd + (runSd - stepSd) * run;
    arm = 1 - (curve(THROW.arm, depth) + curve(THROW.armOff, depth) * off) * run;
    reach = 1 - (THROW.reach + THROW.reachOff * off) * run;
  }
  const gait = step <= 0 ? "set" : pace >= THROW.hard ? "run" : "step";
  const way = gait === "set" ? "set" : back >= 0.5 && back >= across ? "back" : across >= 0.5 ? "across" : "flow";
  const label = gait === "set" ? null : gait === "step" ? "resetting feet" : RUN_LABEL[way];
  const press = f.throwPress || null;
  const pressedAt = press ? press.t : state.throwQueue ? state.throwQueue.t0 : state.t;
  const feet = f.footwork || null;
  const now = rushRead(state);
  // (Letting go just before the press doesn't undo a hard run.)
  const hard = pace >= THROW.hardGrade || (!!feet && !!feet.go && feet.hardAt !== null && pressedAt - feet.hardAt <= THROW.hardFor);
  return {
    sd,
    label,
    arm,
    reach,
    info: {
      gait, // "set", "step" or "run"
      way, // "set", "flow", "across" or "back"
      label,
      speed: c.speed,
      vx: c.vx,
      vy: c.vy,
      effort: run, // 0 for a step, 1 for a full run
      dist,
      air,
      band: depthBand(air),
      type: typeKey,
      sd,
      arm,
      reach,
      boot,
      pace,
      // Off schedule when he pressed throw.
      off: offAt(state, pressedAt),
      pressedAt,
      // The rush when this run began, when he committed to leaving, and now.
      go: rush(feet ? feet.go : f.go),
      left: commitment(state),
      now,
      // The rush when he began escaping it inside the pocket.
      dodge: dodgeAt(state, pressedAt),
      // Running hard with nobody near him, then or now.
      needless: gait === "run" && !boot && hard && !pressed(now) && !(feet && feet.go && pressed(feet.go)) && !state.hotFree,
      near: rusherNear(state),
    },
  };
}

// Whether the grade reads his feet on this snap. Called runs and option
// keeps are graded as ever.
export const freeGraded = (state) => !!(state && state.free && state.setup && state.setup.scramble && !state.optionKeep && !(state.drop && (state.drop.run || state.drop.option)));

// Whether the rush made him move.
export const pressed = (p) => !!p && ((!!p.pressure && p.pressure !== "clean") || p.ttc < THROW.close);

// Whether the play was off schedule at `t`.
export const offAt = (state, t) => !!state.scramble && !state.optionKeep && state.scramble.t0 <= t + 1e-9;

// Whether this snap's throw, or with none its play, was off schedule.
export function offSchedule(state) {
  const ti = state.throwInfo;
  if (ti && ti.run && typeof ti.run.off === "boolean") return ti.run.off;
  return !!state.scramble && !state.optionKeep;
}

// The rush when he began escaping it inside the pocket, if that was within
// THROW.escapeFor of `t`.
export function dodgeAt(state, t) {
  const m = state.free && state.free.footwork;
  return m && m.dodge && hitAt(state, t) - m.dodge.t <= THROW.escapeFor ? rush(m.dodge) : null;
}

// The same before a sack at `t`: an escape he then stood still after excuses
// nothing.
export function dodgeHeld(state, t) {
  const d = dodgeAt(state, t);
  return d && !state.free.footwork.stood ? d : null;
}

// Whether a rusher nobody blocks, or a defender chasing him, is near.
function rusherNear(state) {
  const qb = state.qb;
  const men = (state.free.def && state.free.def.men) || {};
  for (const d of state.defense || []) {
    if (d.down > 0) continue;
    const free = d.rush ? d.rush.phase === "free" : !!men[d.id] && men[d.id].chase !== null && men[d.id].chase !== undefined;
    if (free && hypot(d.x - qb.x, d.y - qb.y) < THROW.near) return true;
  }
  return false;
}

// He pressed throw: the pace he had then goes into the throw.
export function pressThrow(state) {
  const f = state.free;
  f.throwPress = null;
  f.throwPress = { t: state.t, carry: carryOf(state) };
}

function newFeet() {
  return { go: null, hardAt: null, up: 0, climb: 0, dodge: null, slip: null, idle: 0, stood: false, calm: null, rest: 0, out: false, outAt: null, slow: 0, seen: [], commit: null, path: 0, turns: 0, leg: null, into: {}, drift: 0, back: 0, broke: null, flee: null, fled: null };
}

// An escape inside the pocket: ground covered under pressure, away from the
// rusher or across his path, however fast.
function trackDodge(state, m, vx, vy, sp, dt) {
  const t = state.t;
  const moving = sp > THROW.still;
  m.rest = moving ? 0 : m.rest + dt;
  // A move begun in a clean pocket stays that move until he stops or turns.
  // A short step is over as soon as he lets go of it.
  const k = state.free.body;
  const pushing = !!k && (k.gap === 0 || !!k.assist);
  if (m.calm) {
    const c = m.calm;
    if (c.pushed && !pushing && t - c.t <= THROW.calmStep + 1e-9) c.over = true;
    if (m.rest > THROW.dodgeGap || (c.over && pushing) || (moving && (vx * c.x + vy * c.y) / sp < 0.5)) m.calm = null;
  }
  m.climb = Math.max(0, m.climb + (m.calm || vy < 0 ? vy * dt : 0));
  if (m.dodge && !m.stood) {
    // (A twitch doesn't wipe out the time he stood.)
    m.idle = sp < THROW.settle ? m.idle + dt : Math.max(0, m.idle - dt);
    if (m.idle > THROW.stand) m.stood = true;
  }
  if (m.dodge && !m.stood && t - m.dodge.t <= THROW.escapeFor) return;
  if (m.slip && (m.rest > THROW.dodgeGap || t - m.slip.at.t > THROW.dodgeOver)) m.slip = null;
  if (m.slip) {
    const k = m.slip;
    k.x += vx * dt;
    k.y += vy * dt;
    const d = hypot(k.x, k.y);
    const away = d > 1e-6 ? -(k.x * k.ux + k.y * k.uy) / d : 0;
    if (d >= THROW.dodge && away >= THROW.dodgeAway) {
      // (An escape stands for as long as it is given, unless he stood still
      // after it and then escaped again.)
      Object.assign(m, { dodge: k.at, slip: null, idle: 0, stood: false });
      return;
    }
    // Gone the wrong way first: the escape starts where he turns from it.
    if (d > 0.5 && moving && away < THROW.dodgeAway && (vx * k.x + vy * k.y) / (sp * d) < 0.5) m.slip = null;
    else return;
  }
  if (!moving || onBoot(state, vx)) return;
  // Begun only a little before the rush came, a move counts from then on.
  if (m.calm && (m.calm.over || t - m.calm.t > THROW.dodgeEarly + 1e-9)) return;
  const now = rushRead(state);
  if (m.calm && !pressed(now)) return;
  m.calm = null;
  if (!pressed(now)) {
    m.calm = { x: vx / sp, y: vy / sp, t, pushed: pushing, over: false };
    m.climb += Math.max(0, vy * dt);
    return;
  }
  const r = now.rusherId && state.byId[now.rusherId];
  const dx = r ? r.x - state.qb.x : 0;
  const dy = r ? r.y - state.qb.y : 1;
  const l = hypot(dx, dy) || 1;
  m.slip = { at: now, x: vx * dt, y: vy * dt, ux: dx / l, uy: dy / l };
}

// The rush he could see: pressure showing, or the nearest rusher nobody
// blocks. A screen lets the rush through on purpose.
function seenRush(state) {
  if (state.screen && !state.screen.option) return null;
  const p = state.pressure;
  if (p && p.level && p.level !== "clean") return rushNow(state);
  let near = null;
  let best = THROW.fleeNear;
  for (const r of state.rushers || []) {
    if (!r.rush || r.rush.phase !== "free" || r.down > 0 || r.rush.readsScreen || r.rush.chaseFake) continue;
    const d = hypot(r.x - state.qb.x, r.y - state.qb.y);
    if (d < best) [near, best] = [r, d];
  }
  return near ? { t: state.t, pressure: "muddy", ttc: Math.min(p.ttc, best / closeOf(state, near)), rusherId: near.id } : null;
}

// A move away from a rush he saw, begun before his drop was over.
function trackFlee(state, m, vx, vy, sp, dt) {
  if (m.fled || !state.drop) return;
  const moving = sp > THROW.still;
  if (m.flee && (state.t - m.flee.at.t > THROW.dodgeOver || m.rest > THROW.dodgeGap)) m.flee = null;
  if (!m.flee) {
    if (!moving || state.scramble || state.t >= state.drop.setTime + THROW.grace || onBoot(state, vx)) return;
    // (A run or a breakout begun in a clean pocket stays one.)
    if (m.calm && state.t - m.calm.t > THROW.dodgeEarly + 1e-9) return;
    if (state.free.abandoned && state.t - state.free.abandoned.t > THROW.dodgeEarly + 1e-9) return;
    const at = seenRush(state);
    if (!at) return;
    const r = at.rusherId && state.byId[at.rusherId];
    const dx = r ? r.x - state.qb.x : 0;
    const dy = r ? r.y - state.qb.y : 1;
    const l = hypot(dx, dy) || 1;
    m.flee = { at, x: 0, y: 0, ux: dx / l, uy: dy / l };
  }
  const k = m.flee;
  k.x += vx * dt;
  k.y += vy * dt;
  const d = hypot(k.x, k.y);
  const away = d > 1e-6 ? -(k.x * k.ux + k.y * k.uy) / d : 0;
  if (d >= THROW.flee && away >= THROW.dodgeAway) Object.assign(m, { fled: k.at, flee: null });
  else if (d > 0.5 && moving && away < THROW.dodgeAway && (vx * k.x + vy * k.y) / (sp * d) < 0.5) m.flee = null;
}

// How he carried on after breaking out of his drop.
function trackBreak(state, m, vx, vy, sp, dt) {
  const b = m.broke;
  if (!b) return;
  if (b.for < THROW.calmStep + 0.15) {
    b.for += dt;
    b.x += vx * dt;
    b.y += vy * dt;
  }
  if (state.t - b.t < 0.3) return;
  b.idle = sp < THROW.settle ? b.idle + dt : Math.max(0, b.idle - dt);
  if (b.idle > THROW.stand) b.stood = true;
}

// Each step while he holds the ball: what the grade will read of his feet,
// kept in state.free.footwork.
export function trackFeet(state, dt) {
  const f = state.free;
  if (!f || state.phase !== "live" || state.ball.state !== "held") return;
  if (f.throwPress && !state.throwQueue) f.throwPress = null;
  // A throw pressed before he was first steered.
  if (!f.throwPress && state.throwQueue) f.throwPress = { t: state.throwQueue.t0, carry: carryOf(state) };
  const qb = state.qb;
  const t = state.t;
  const m = f.footwork || (f.footwork = newFeet());
  // A brief breakout taken back: the drop has that ground again.
  if (m.out && !f.abandoned) Object.assign(m, { go: null, hardAt: null, up: 0, climb: 0, dodge: null, slip: null, idle: 0, stood: false, calm: null, into: {}, broke: null, flee: null, fled: null });
  if (!m.out && f.abandoned) {
    m.outAt = rushRead(state);
    m.broke = { t, x: 0, y: 0, for: 0, idle: 0, stood: false };
  }
  m.out = !!f.abandoned;
  // His own steering alone: a step laid over the drop leaves the drop's pace out.
  const { vx, vy } = f.own || qb;
  const sp = hypot(vx, vy);
  // (The game's own step up into the pocket is no run.)
  const mv = state.moveInput;
  const pace = mv && !mv.manual && !mv.sprint && !state.scramble ? 0 : paceOf({ vx, vy, speed: sp });
  const last = m.seen[m.seen.length - 1];
  if (!m.commit && (!last || t - last.t >= 0.1 - 1e-6)) {
    m.seen.push(rushRead(state));
    if (m.seen.length > 30) m.seen.shift();
  }
  if (!m.go && pace >= THROW.runFrom) {
    // The run began with the push that built it.
    const since = t - Math.min(f.held || 0, THROW.builtFor);
    const first = m.seen.find((p) => p.t >= since - 0.1) || rushRead(state);
    m.go = rush(first);
    m.hardAt = null;
    m.up = 0;
    m.slow = 0;
  } else if (m.go) {
    m.slow = sp < THROW.settle ? m.slow + dt : 0;
    if (m.slow >= THROW.settleFor) m.go = null;
  }
  if (m.go) {
    if (pace >= THROW.hardGrade) m.hardAt = t;
    m.up += vy * dt;
  }
  if (!state.scramble) trackDodge(state, m, pace > 0 ? vx : 0, pace > 0 ? vy : 0, pace > 0 ? sp : 0, dt);
  trackFlee(state, m, pace > 0 ? vx : 0, pace > 0 ? vy : 0, pace > 0 ? sp : 0, dt);
  trackBreak(state, m, vx, vy, sp, dt);
  if (!state.scramble) {
    m.path += sp * dt;
    if (sp > 1.5) {
      const ux = vx / sp;
      const uy = vy / sp;
      if (!m.leg) m.leg = { x: ux, y: uy, d: 0 };
      else if (ux * m.leg.x + uy * m.leg.y < 0.2) {
        if (m.leg.d >= 1.5) m.turns++;
        m.leg = { x: ux, y: uy, d: 0 };
      }
      m.leg.d += sp * dt;
    }
  }
  const set = state.setPoint || state.dropTarget;
  if (vy < 0 && state.moveInput && state.moveInput.manual && state.moveInput.y < 0 && !state.qbRunner) m.back -= vy * dt;
  m.drift = set ? Math.max(0, Math.min(set.y - qb.y, m.back)) : 0;
  if (pace >= THROW.intoPace) {
    for (const d of state.defense) {
      const dx = d.x - qb.x;
      const dy = d.y - qb.y;
      const l = hypot(dx, dy);
      if (l > 3.5 || l < 1e-6 || d.down > 0) continue;
      if ((vx * dx + vy * dy) / (sp * l) >= THROW.intoShare) m.into[d.id] = t;
    }
  }
  if (state.scramble && !m.commit) {
    m.commit = commitment(state);
    m.seen = [];
  }
}

// When he committed to leaving the pocket and what the rush was then, or
// null in the pocket. free-scramble.js dates it along his path in
// state.free.left; state.decidedAt gives the assisted choice's own press.
export function commitment(state) {
  const f = state.free;
  const sc = state.scramble;
  if (!f || !sc || state.optionKeep) return null;
  const m = f.footwork;
  if (m && m.commit) return { ...m.commit };
  const left = f.left || { t: sc.t0, pressure: sc.pressure, ttc: sc.ttc, rusherId: sc.rusherId };
  const at = Number.isFinite(state.decidedAt) && state.decidedAt < left.t - 1e-9 ? state.decidedAt : left.t;
  const c = { ...rush(left), t: Math.min(sc.t0, at) };
  // Moved away from a rush he saw: he left under it.
  const fled = m && (m.fled || (m.flee && hypot(m.flee.x, m.flee.y) > 0.3 && -(m.flee.x * m.flee.ux + m.flee.y * m.flee.uy) / hypot(m.flee.x, m.flee.y) >= THROW.dodgeAway ? m.flee.at : null));
  if (fled && !pressed(c) && c.t - fled.t <= THROW.escapeFor) return { ...rush(fled), t: Math.min(c.t, fled.t) };
  return c;
}

// The rush he saw and moved away from during his drop, or null.
export function fledAt(state) {
  const m = state.free && state.free.footwork;
  return m && m.fled ? rush(m.fled) : null;
}

// When he broke out of his drop, if he kept running from then on and didn't
// go straight upfield. Null otherwise.
export function brokeAt(state) {
  const f = state.free;
  const b = f && f.abandoned && f.footwork && f.footwork.broke;
  if (!b || b.stood || (state.drop && state.drop.boot)) return null;
  const d = hypot(b.x, b.y);
  return d > 1e-6 && b.y / d <= THROW.brokeUp ? b.t : null;
}

// When he abandoned his drop well short of its depth, and how short:
// { t, short } from state.free.abandoned, or null. Read as it stands, since
// a breakout he lets go of may go back to the drop. Null too when the rush
// made him break out. Backing up to that depth afterwards doesn't undo it.
export function cutShort(state) {
  const f = state.free;
  const a = f && f.abandoned;
  if (!a || !Number.isFinite(a.t) || !Number.isFinite(a.short) || a.short < THROW.short) return null;
  const m = f.footwork;
  // Partway through a drop a rusher can read as near in a clean pocket, so
  // only a rush the player could see counts.
  if (m && m.out && m.outAt && m.outAt.pressure && m.outAt.pressure !== "clean") return null;
  if (m && m.out && m.fled && m.fled.t <= a.t + THROW.dodgeEarly + 1e-9) return null;
  // (The assisted choice breaks out a moment after it is made. Leaving the
  // pocket under his own steering dates state.decidedAt too.)
  if (f.body && f.body.chosen && Number.isFinite(state.decidedAt) && state.decidedAt <= a.t + 1e-9 && pressed(commitment(state))) return null;
  return { t: a.t, short: a.short };
}

// Whether he ran into the man who brought him down, or up into the rush.
export function ranInto(state, id) {
  const m = state.free && state.free.footwork;
  if (!m || !id) return false;
  if (m.into[id] !== undefined && hitAt(state, state.t) - m.into[id] <= THROW.intoFor) return true;
  return !!m.go && m.up >= THROW.charge;
}

// Whether he climbed well up toward the rush from a clean pocket and is
// still there, moving or not.
export function climbed(state) {
  const m = state.free && state.free.footwork;
  const set = state.setPoint || state.dropTarget;
  if (!m || !set || state.scramble || (state.drop && state.drop.boot)) return false;
  return Math.min(state.qb.y - set.y, m.climb) >= THROW.charge;
}

export const circled = (state) => {
  const m = state.free && state.free.footwork;
  return !!(m && m.path >= THROW.circlePath && m.turns >= THROW.circleTurns);
};
