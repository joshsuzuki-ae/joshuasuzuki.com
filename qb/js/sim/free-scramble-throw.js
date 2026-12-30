// Free scrambling: what moving costs the throw, and what the grade reads of
// his feet. See free-scramble.js.
//
// The cost comes from state.free.carry, the pace his feet still carry: how
// fast he is going, how far the ball has to go, and which way he moves
// against the throw. A light step in the pocket costs a little and keeps all
// of his arm. A run costs more the deeper he throws, and most across his
// body or while backing away. Once his feet are set again it costs nothing.

import { clamp, angleDiff } from "./geom.js";
import { hypot } from "./math.js";

export const THROW = {
  // Pace (yd/s) under which his feet are set.
  still: 0.6,
  // A pocket step costs in full from `stepFull` and no more up to `stepTop`.
  stepFull: 2.5,
  stepTop: 3.8,
  // Pace from which he is running, and from which a run costs all it can.
  hard: 4.8,
  runFull: 6.2,
  // Backing away is slower: its pace counts this much more.
  backPace: 0.15,

  // Error (yd, one standard deviation) of a pocket step.
  stepSd: 0.07,
  stepAcross: 0.02,
  stepBack: 0.01,

  // Depths (yards) the curves below are given at.
  depths: [6, 15, 26],
  // How much of a throw's depth is its length, less `drop`, beside its air yards.
  lengthShare: 0.3,
  drop: 7,
  // Error of a full run with the flow, and what across the body or backing away adds.
  runSd: [0.24, 0.55, 1.4],
  acrossSd: [0.6, 0.65, 0.8],
  backSd: [0.55, 0.6, 0.6],
  // Share of arm speed a full run loses, and what across or back adds.
  arm: [0.03, 0.05, 0.09],
  armOff: [0.03, 0.03, 0.03],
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

  // A throw pressed just before he crosses the line leaves this many seconds
  // of his run before it, with his eyes at most `lineEyes` radians off.
  lineAhead: 0.04,
  lineEyes: 0.45,
  // Seconds a pressed throw keeps the pace it was pressed at.
  pressHold: 0.6,

  // What the grade reads of his feet.
  // Seconds from a rusher under which he had to move (grading.js CLOSE).
  close: 1.4,
  // Pace from which a run has begun, and seconds below `settle` that end it.
  runFrom: 4,
  settle: 1.5,
  settleFor: 0.25,
  // The longest a commitment to leave can come before he is out.
  commitMax: 1.5,
  // Yards he may double back on the way out and still be on that run.
  wander: 1.5,
  // Seconds after committing in which an arriving rush still counts.
  grace: 0.3,
  // A hard run in a clean pocket, and what it takes off a plus.
  hardGrade: 5.6,
  hardCost: 0.5,
  // Running into the man who sacks him: pace, share of it toward him, and
  // seconds that count before the sack.
  intoPace: 4,
  intoShare: 0.2,
  intoFor: 0.4,
  // Yards run up toward the line from a clean start that count as well.
  charge: 2,
  // Yards behind his drop, in the pocket, that cost on a sack.
  drift: 2.5,
  // Circling: yards covered in the pocket and changes of direction.
  circlePath: 10,
  circleTurns: 2,
  // Seconds an escape from pressure is given before a sack is a hold again.
  escapeFor: 3,
  // What leaving a clean pocket, running into a rusher, drifting and circling cost.
  fault: 0.5,
};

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
  const p = f.press && state.t - f.press.t <= THROW.pressHold ? f.press.carry : null;
  const best = p && p.speed > c.speed ? p : c;
  const sp = best.speed > 0 ? best.speed : 0;
  const l = hypot(best.vx, best.vy);
  if (!sp || l < 1e-6) return { vx: 0, vy: 0, speed: 0 };
  return { vx: (best.vx / l) * sp, vy: (best.vy / l) * sp, speed: sp };
}

// His pace as the cost counts it.
export function paceOf(c) {
  if (!(c.speed > 0)) return 0;
  return c.speed * (1 + THROW.backPace * Math.max(0, -c.vy / c.speed));
}

// Rolling with the boot the play called.
export const onBoot = (state, vx) => !!(state.drop && state.drop.boot && !state.scramble && state.bootSide && vx * state.bootSide > 0 && state.t < state.drop.setTime + 1.8);

export const depthBand = (air) => (air < 10 ? "short" : air < 20 ? "mid" : "deep");

const rush = (p) => (p ? { t: p.t, pressure: p.pressure, ttc: p.ttc, rusherId: p.rusherId || null } : null);
const rushNow = (state) => ({ t: state.t, pressure: state.pressure.level, ttc: state.pressure.ttc, rusherId: state.pressure.rusherId || null });

// The rush as the grade reads it. Having broken off his drop early, he is
// nearer the rush than the play put him: until the drop would have ended,
// the depth he gave up is added back.
function rushRead(state) {
  const now = rushNow(state);
  const d = now.rusherId && state.byId[now.rusherId];
  const set = state.dropTarget;
  if (!d || !set || !state.drop || state.drop.boot || state.t >= state.drop.setTime + THROW.grace) return now;
  const short = state.qb.y - set.y;
  if (short <= 0 || d.y <= state.qb.y) return now;
  const dx = d.x - state.qb.x;
  const dy = d.y - state.qb.y;
  const ttc = now.ttc + (hypot(dx, dy + short) - hypot(dx, dy)) / Math.max(4, d.attrs.speed * 0.9);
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
  const label = gait === "set" ? null : gait === "step" ? "resetting feet" : way === "flow" ? "throwing on the run" : "throwing across his body";
  const press = f.press || null;
  const feet = f.feet || null;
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
      off: offAt(state, press ? press.t : state.t),
      pressedAt: press ? press.t : state.t,
      atLine: !!(press && press.atLine),
      // The rush when this run began, when he committed to leaving, and now.
      go: rush(feet ? feet.go : f.go),
      left: commitment(state),
      now: rushRead(state),
      // Running hard with nobody near him, then or now.
      needless: gait === "run" && !boot && pace >= THROW.hardGrade && !pressed(rushRead(state)) && !(feet && feet.go && pressed(feet.go)) && !state.hotFree,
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

// He pressed throw: the pace he had then goes into the throw.
export function pressThrow(state) {
  const f = state.free;
  f.press = null;
  f.press = { t: state.t, carry: carryOf(state), atLine: false };
}

// Whether he is about to cross the line with a throw waiting.
export function atTheLine(state, dt) {
  const qb = state.qb;
  if (!state.steered || state.crossedAt !== undefined || qb.vy <= 0) return false;
  return qb.y + qb.vy * Math.max(THROW.lineAhead, 2 * dt) > state.los + 0.3;
}

// The eyes' angle for a throw let go at the line, `want` being the man's.
export function lineEyes(state, want) {
  if (!state.free.press) pressThrow(state);
  state.free.press.atLine = true;
  const d = angleDiff(want, state.qbEyes.angle);
  return want + clamp(d, -THROW.lineEyes, THROW.lineEyes);
}

function newFeet(state) {
  const qb = state.qb;
  return { go: null, up: 0, slow: 0, seen: [], commit: null, path: 0, turns: 0, leg: null, x: qb.x, y: qb.y, into: {}, drift: 0, back: 0 };
}

// Each step while he holds the ball: what the grade will read of his feet.
export function trackFeet(state, dt) {
  const f = state.free;
  if (!f || state.phase !== "live" || state.ball.state !== "held") return;
  if (f.press && !state.throwQueue) f.press = null;
  const qb = state.qb;
  const t = state.t;
  const m = f.feet || (f.feet = newFeet(state));
  const sp = hypot(qb.vx, qb.vy);
  const pace = paceOf({ vx: qb.vx, vy: qb.vy, speed: sp });
  const last = m.seen[m.seen.length - 1];
  if (!m.commit && (!last || t - last.t >= 0.1 - 1e-6)) {
    m.seen.push({ ...rushRead(state), x: qb.x, y: qb.y });
    if (m.seen.length > 30) m.seen.shift();
  }
  if (!m.go && pace >= THROW.runFrom) {
    // The run began with the push that built it.
    const since = t - Math.min(f.held || 0, 0.6);
    const first = m.seen.find((p) => p.t >= since - 0.1) || rushRead(state);
    m.go = rush(first);
    m.up = 0;
    m.slow = 0;
  } else if (m.go) {
    m.slow = sp < THROW.settle ? m.slow + dt : 0;
    if (m.slow >= THROW.settleFor) m.go = null;
  }
  if (m.go) m.up += qb.vy * dt;
  if (!state.scramble) {
    const d = hypot(qb.x - m.x, qb.y - m.y);
    if (d < 1) m.path += d;
    if (sp > 1.5) {
      const ux = qb.vx / sp;
      const uy = qb.vy / sp;
      if (!m.leg) m.leg = { x: ux, y: uy, d: 0 };
      else if (ux * m.leg.x + uy * m.leg.y < 0.2) {
        if (m.leg.d >= 1.5) m.turns++;
        m.leg = { x: ux, y: uy, d: 0 };
      }
      m.leg.d += sp * dt;
    }
  }
  m.x = qb.x;
  m.y = qb.y;
  const set = state.setPoint || state.dropTarget;
  if (qb.vy < 0 && state.moveInput && state.moveInput.manual && state.moveInput.y < 0 && !state.qbRunner) m.back -= qb.vy * dt;
  m.drift = set ? Math.max(0, Math.min(set.y - qb.y, m.back)) : 0;
  if (pace >= THROW.intoPace) {
    for (const d of state.defense) {
      const dx = d.x - qb.x;
      const dy = d.y - qb.y;
      const l = hypot(dx, dy);
      if (l > 3.5 || l < 1e-6 || d.down > 0) continue;
      if ((qb.vx * dx + qb.vy * dy) / (sp * l) >= THROW.intoShare) m.into[d.id] = t;
    }
  }
  if (state.scramble && !m.commit) {
    m.commit = commitment(state);
    m.seen = [];
  }
}

// When he committed to leaving the pocket and what the rush was then, or
// null in the pocket. state.free.left and state.decidedAt give the time. A
// run that wandered in the pocket first commits where it turned for the way
// out. The rush is the one read at that moment, or just after it: a rush he
// ran into on the way out doesn't make it an escape.
export function commitment(state) {
  const f = state.free;
  const sc = state.scramble;
  if (!f || !sc || state.optionKeep) return null;
  const m = f.feet;
  if (m && m.commit) return { ...m.commit };
  const left = f.left || { t: sc.t0, pressure: sc.pressure, ttc: sc.ttc, rusherId: sc.rusherId };
  const t = Math.min(sc.t0, left.t);
  // The assisted choice's own press.
  if (Number.isFinite(state.decidedAt) && state.decidedAt < left.t - 1e-9) return { ...rush(left), t: Math.min(sc.t0, state.decidedAt) };
  if (!m || !m.seen.length) return { ...rush(left), t };
  const qb = state.qb;
  const seen = [...m.seen, { ...rushRead(state), x: qb.x, y: qb.y }];
  let i = seen.findIndex((p) => p.t >= t - 0.05);
  if (i < 0) i = seen.length - 1;
  // Back from the way out, for as long as he was heading there.
  const gap = (p) => hypot(p.x - qb.x, p.y - qb.y);
  let far = 0;
  let j = seen.length - 1;
  for (let k = j; k >= i; k--) {
    const d = gap(seen[k]);
    if (sc.t0 - seen[k].t > THROW.commitMax || d < far - THROW.wander) break;
    if (d >= far - 0.3) {
      far = Math.max(far, d);
      j = k;
    }
  }
  const kept = j === i;
  const start = seen[j];
  const at = kept ? t : start.t;
  const own = rush(start);
  if (pressed(own)) return { ...own, t: at };
  const soon = seen.find((p) => p.t > start.t && p.t <= at + THROW.grace + 1e-9 && pressed(p));
  return { ...(soon ? rush(soon) : own), t: at };
}

// Whether he ran into the man who brought him down, or up into the rush.
export function ranInto(state, id) {
  const m = state.free && state.free.feet;
  if (!m || !id) return false;
  if (m.into[id] !== undefined && state.t - m.into[id] <= THROW.intoFor) return true;
  return !!m.go && m.up >= THROW.charge;
}

export const circled = (state) => {
  const m = state.free && state.free.feet;
  return !!(m && m.path >= THROW.circlePath && m.turns >= THROW.circleTurns);
};
