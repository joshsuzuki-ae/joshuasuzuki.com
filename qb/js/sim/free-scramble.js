// setup.freeScramble (off by default, and only with setup.scramble): the
// player's own steering (`move` with `manual`) runs the quarterback at a
// scrambler's pace from the moment he has the ball. Nothing here acts until
// he is first steered, so a snap nobody steers plays as it always has.
// Called runs and option keeps never start it.
//
// state.free, kept from his first steered step to the end of the snap:
//   since    when he was first steered
//   held     seconds the input has been held without a break
//   effort   0..1, how far he has built from a pocket step to a run
//   gait     "set", "step" (a pocket step) or "run"
//   runAt    when he first ran at a scrambler's pace, or null
//   top      the speed (yd/s) he is working toward
//   left     { t, pressure, ttc, rusherId }: the rush when he committed to
//            leaving the pocket, or null
//   go       the same for the moment his present run began, or null
//   threat   when he began attacking the line, or null
//   carry    { vx, vy, speed }: the pace his feet still carry, which fades
//            after he lets go, for the cost of a throw on the run
//   broke    when he left his designed drop for his own feet, or null
//   abandoned  { t, short }: he gave up his designed drop before it was
//            done. `t` is when he broke out of it and `short` how many
//            yards short of the drop's depth he was then (0 or more). Null
//            while he takes the drop and when he finished it
//   ride     while a step only shifts the drop he is still taking, or null:
//            `g` the drop as designed, `ox, oy` and `vx, vy` the step over it
//   home     { x, y }: where the drop alone would have him. How far his own
//            steering has taken him is the distance from here
//   own      { vx, vy }: the part of his velocity that is his own steering
//   boot     { side, y } on a boot: the side it rolls to and its depth
//   body, trail, face   this file's own bookkeeping
import { clamp, lerp, angleDiff } from "./geom.js";
import { hypot, atan2, sin, cos } from "./math.js";
import { OL_SPACING, END_LINE_OWN } from "./field.js";
import { steer, moveDir, brake, integrate } from "./players.js";
import { pressureRead } from "./rush.js";

// Tuning. Mutable, so that sweeps and tuning panels can vary it.
export const FREE = {
  // Control: seconds after the snap.
  gun: 0.3,
  center: 0.35,
  afterFake: 0, // added to the end of a play fake
  afterMesh: 0, // added to the end of an RPO mesh
  pullFrom: 0.25, // steering held in an RPO's mesh from here pulls the ball
  // A step during the drop shifts the drop and lets it finish. He breaks
  // out of it once his effort reaches `rideBreak` or he has shifted it
  // `rideMax` yards.
  rideBreak: 0.5,
  rideMax: 1.5,
  // Speeds, as shares of attrs.speed (8.0).
  pace: 0.93, // behind the line, ball up
  run: 1, // as a runner: tucked or across the line
  step: 0.42, // a pocket step, and the lightest push
  side: 0.95, // share of top speed sideways
  back: 0.78, // and straight back
  // Building from a step to a run.
  dwell: 0.15, // seconds a held key stays a step
  build: 0.25, // seconds to build from there to full effort
  stickBuild: 0, // seconds a stick (input that names its pace) takes
  outBuild: 0.1, // off schedule, with no dwell
  minHold: 0.12, // a shorter tap is carried on to this
  grace: 0.15, // a gap this short keeps a run's effort
  drain: 4, // effort shown lost per second after letting go
  // The body.
  push: 3.0, // yd/s of his first step
  accel: 14, // yd/s per second
  brake: 22,
  stepBrake: 24, // letting go at a step's pace
  ease: 12, // slowing to a lighter push
  cut: 28, // yd/s per second shed in a cut or a reversal
  turn: 8, // rad/s his heading comes round in a cut
  keep90: 0.78, // share of speed kept through a right-angle cut
  keep180: 0.4, // and driven out of a reversal with
  // Gait.
  runFrom: 4.6, // yd/s from which he is running
  runTo: 4.0, // and under which he is stepping again
  // Off schedule.
  box: 2 * OL_SPACING + 0.9 + 1.2, // yards either side of the ball
  deep: 4, // yards behind his drop
  bootWide: 14, // a boot's own ground: yards out its side
  bootDeep: 4, // and behind its depth
  // Commitment.
  commitMax: 1.5, // the furthest back (s) a commitment is dated
  commitGap: 0.45, // seconds without gaining ground that end a move
  commitBack: 0.8, // yards given back that end one
  commitNear: 0.25, // the rush counts this long (s) either side of it
  // Carry.
  carryHold: 0.2, // seconds it holds after he lets go or eases off
  fade: 10, // then yd/s per second it fades
  // Brushing through his own blockers.
  room: 0.8, // yards from one at which contact starts
  rub: 0.15, // share of speed it costs
  slip: 0.4, // seconds of contact before he slips free
  // Facing.
  twist: 0.9, // most radians his body turns off his eyes
  faceRate: 7, // rad/s
  // The line. Input shallower than `guardCos` (its downfield share, 30
  // degrees up from sideways) or a stick push of `guardPace` or less slides
  // along `guardAt` yards behind it. A queued throw holds him `holdAt` past it.
  guardCos: 0.5,
  guardPace: 0.25,
  guardAt: 0.6,
  holdAt: 0.2,
  climb: 0.5, // share of attrs.speed in an assisted climb
};

const UP = Math.PI / 2;
const TRAIL_DT = 0.05;

export const freeOn = (state) => !!(state && state.setup && state.setup.freeScramble && state.setup.scramble);

// Whether this snap's drop is one he can steer freely on.
export const freeDrop = (state) => freeOn(state) && !!state.drop && !state.drop.run && !state.drop.option;

// When his feet are his on this drop.
export function freeFrom(state) {
  const d = state.drop || {};
  const base = state.formDef && state.formDef.qb === "center" ? FREE.center : FREE.gun;
  return Math.max(base, d.fake ? d.fake + FREE.afterFake : 0, d.rpo ? (d.mesh || 0) + FREE.afterMesh : 0);
}

// Whether steering moves him now.
export function freeReady(state) {
  if (!freeOn(state) || state.phase !== "live" || !state.ball || state.ball.state !== "held") return false;
  if (state.qbRunner) return true;
  const d = state.drop || {};
  if (d.run) return false;
  if (d.option) return !!state.optionKeep;
  if (d.rpo && !state.qbPulled && state.t < d.mesh) return false;
  return !state.blind && state.t >= freeFrom(state);
}

// Whether steering now pulls the ball from an RPO's mesh.
export function freePulls(state) {
  if (!freeOn(state) || state.phase !== "live" || !state.ball || state.ball.state !== "held") return false;
  const d = state.drop || {};
  return !!d.rpo && !d.run && !state.qbPulled && state.t >= FREE.pullFrom && state.t < d.mesh;
}

const legsOf = (qb) => qb.attrs.speed * (qb.fatigue ?? 1);
const isRunner = (state) => !!(state.tucked || state.qbRunner);

// The rush as it stands on him. His own pace away from it is left out:
// that pace is the escape, and would hide the rush he escaped.
function rushNow(state) {
  const qb = state.qb;
  if (!state.rushers) {
    const p = state.pressure || { level: "clean", ttc: Infinity };
    return { t: state.t, pressure: p.level, ttc: p.ttc, rusherId: p.rusherId || null };
  }
  const vx = qb.vx;
  const vy = qb.vy;
  qb.vx = 0;
  qb.vy = 0;
  const p = pressureRead(state);
  qb.vx = vx;
  qb.vy = vy;
  return { t: state.t, pressure: p.level, ttc: p.ttc, rusherId: p.rusherId || null };
}

export function startFree(state) {
  if (state.free) return state.free;
  const qb = state.qb;
  const sc = state.scramble;
  const boot = state.drop && state.drop.boot && state.bootSide && state.dropTarget;
  state.free = {
    since: state.t,
    held: 0,
    effort: 0,
    gait: "set",
    runAt: null,
    top: 0,
    left: sc ? { t: state.decidedAt ?? sc.t0, pressure: sc.pressure || "clean", ttc: sc.ttc ?? Infinity, rusherId: sc.rusherId || null } : null,
    threat: null,
    carry: { vx: 0, vy: 0, speed: 0 },
    go: null,
    broke: state.qbSet && !(boot && rolling(state)) ? state.t : null,
    abandoned: null,
    ride: null,
    home: { x: qb.x, y: qb.y },
    own: { vx: 0, vy: 0 },
    boot: boot ? { side: state.bootSide, y: state.dropTarget.y } : null,
    face: clamp(angleDiff(UP, qb.facing ?? UP), -1.4, 1.4),
    body: {
      built: 0, // 0..1, the effort built up, kept through a short gap
      clock: 0, // seconds toward the build
      gap: 1, // seconds since input
      tap: 0, // seconds this press has run
      ux: 0,
      uy: 0,
      pace: 1,
      named: false,
      cut: 0, // speed going into the present cut
      cutKeep: 1,
      cutX: 0,
      cutY: 0,
      hard: false,
      gx: 0,
      gy: 0,
      goAt: 0,
      carryAt: -1,
      rub: 0,
      assist: false,
      coast: false, // what pace he has is the drop's
      fresh: false, // just out of the drop
      rode: null, // when the press that took him out of the drop began
    },
    trail: [{ t: state.t, x: qb.x, y: qb.y, r: rushNow(state) }],
  };
  return state.free;
}

// ------------------------------------------------------------ the drop

function dropAim(state, t) {
  const s = clamp(t / state.drop.setTime, 0, 1);
  return { x: lerp(state.qbStart.x, state.dropTarget.x, s), y: lerp(state.qbStart.y, state.dropTarget.y, Math.min(1, s * 1.15)) };
}

function ghostOf(qb) {
  return { side: qb.side, x: qb.x, y: qb.y, vx: qb.vx, vy: qb.vy, facing: qb.facing, faceTarget: qb.faceTarget, attrs: qb.attrs, fatigue: qb.fatigue, held: qb.held, down: 0 };
}

// Where the drop would have set him had he finished it.
function naturalSpot(state, g, dt) {
  const h = ghostOf(g);
  for (let t = state.t; t < state.drop.setTime; t += dt) {
    const a = dropAim(state, t);
    steer(h, a.x, a.y, dt, { arrive: true });
    if (t + dt >= state.drop.setTime) break;
    integrate(h, dt);
  }
  return { x: h.x, y: h.y };
}

const rolling = (state) => !!state.drop.boot && !state.scramble && !state.bootPlanted && state.t < state.drop.setTime + 1.8;

// Whether his designed drop (or a boot's roll) is still carrying him.
export function freeRiding(state) {
  const f = state.free;
  if (f && f.broke !== null) return false;
  return !state.qbSet || rolling(state);
}

function readInput(mv) {
  const l = hypot(mv.x, mv.y) || 1;
  const named = Number.isFinite(mv.pace);
  return { ux: mv.x / l, uy: mv.y / l, pace: named ? clamp(mv.pace, 0, 1) : 1, named };
}

// Once a boot is rolling, a step with the roll or forward keeps it. A step
// against the roll or back ends it, as it always has.
const leavesBoot = (state, k) => !!state.drop.boot && state.qbSet && (k.ux * state.bootSide < -0.3 || k.uy < -0.5);

// One tick of a step laid over the drop. `mv` is the input or null.
// Returns false when he breaks out of the drop instead.
export function freeRide(state, mv, dt) {
  const f = startFree(state);
  const k = f.body;
  const qb = state.qb;
  if (!f.ride) f.ride = { g: ghostOf(qb), ox: 0, oy: 0, vx: 0, vy: 0 };
  const r = f.ride;
  const g = r.g;
  g.facing = qb.facing;
  g.faceTarget = qb.faceTarget;
  const legs = legsOf(qb);
  const own = { vx: r.vx, vy: r.vy };
  let on = !!mv;
  if (mv) {
    // While riding, the trail holds the step alone.
    if (k.gap > 0) f.trail = [{ t: state.t, x: r.ox, y: r.oy, r: rushNow(state) }];
    press(f, mv, dt);
  } else if (tapping(state, k)) {
    k.tap += dt;
    on = true;
  }
  if (on) {
    const e = buildUp(state, f, hypot(own.vx, own.vy), dt);
    if (mv && (e >= FREE.rideBreak || hypot(r.ox, r.oy) > FREE.rideMax || leavesBoot(state, k))) {
      f.held -= dt;
      k.tap -= dt;
      k.clock -= dt;
      return false;
    }
    f.effort = e;
    f.top = legs * lerp(FREE.step, FREE.pace, e) * lerp(1, wayShare(k.uy), e);
    drive(own, k, k.ux, k.uy, f.top, legs, dt);
    trackGo(state, f, k.ux, k.uy);
  } else {
    letGo(f, dt);
    slow(own, FREE.stepBrake, dt);
    if (f.go && k.gap > FREE.commitGap) f.go = null;
  }
  r.vx = own.vx;
  r.vy = own.vy;
  // The drop as designed.
  if (!state.qbSet) {
    const a = dropAim(state, state.t);
    steer(g, a.x, a.y, dt, { arrive: true });
  } else moveDir(g, state.bootSide, 0.12, 0.4, dt);
  // A step never takes him up into the line or back through the end line.
  if (r.vy > 0 && g.y + r.oy > state.los - 1.5) r.vy = 0;
  if (r.vy < 0 && g.y + r.oy + r.vy * dt < END_LINE_OWN + 0.5) r.vy = 0;
  r.ox += r.vx * dt;
  r.oy += r.vy * dt;
  qb.vx = (g.x + g.vx * dt + r.ox - qb.x) / dt;
  qb.vy = (g.y + g.vy * dt + r.oy - qb.y) / dt;
  integrate(g, dt);
  f.home.x = g.x;
  f.home.y = g.y;
  return true;
}

// The drop he rode has ended: his feet are his own from here.
export function freeSettle(state, thrown = false) {
  const f = state.free;
  const k = f.body;
  const qb = state.qb;
  const r = f.ride;
  f.ride = null;
  f.broke = state.t;
  if (r) {
    f.home.x = qb.x - r.ox;
    f.home.y = qb.y - r.oy;
  }
  if (thrown) {
    k.tap = 0;
    k.coast = true;
  } else if (r && k.gap === 0) {
    // Still stepping: the step goes on, with what of the drop goes its way.
    keepAlong(qb, k.ux, k.uy);
    const own = hypot(r.vx, r.vy);
    if (hypot(qb.vx, qb.vy) < own) {
      qb.vx = r.vx;
      qb.vy = r.vy;
    }
  } else k.coast = true; // what is left of the drop's own pace is not his
  leaveRide(state, f, r, !thrown && k.gap === 0);
}

// The ground he gained stepping over the drop leads into the move he goes on with.
function leaveRide(state, f, r, going) {
  const qb = state.qb;
  f.body.rode = going && r ? f.trail[0].t : null;
  if (going && r) {
    for (const s of f.trail) {
      s.x += qb.x - r.ox;
      s.y += qb.y - r.oy;
    }
  } else f.trail = [];
  f.trail.push({ t: state.t, x: qb.x, y: qb.y, r: rushNow(state) });
}

// Of the drop's momentum he keeps what goes his way.
function keepAlong(qb, ux, uy) {
  const along = Math.max(0, qb.vx * ux + qb.vy * uy);
  qb.vx = ux * along;
  qb.vy = uy * along;
}

// He breaks out of the drop toward `mv`. Returns where the drop would
// have set him.
export function freeBreak(state, mv, dt) {
  const f = startFree(state);
  const qb = state.qb;
  const g = f.ride ? f.ride.g : qb;
  const spot = state.qbSet && state.setPoint ? state.setPoint : naturalSpot(state, g, dt);
  const { ux, uy } = readInput(mv);
  keepAlong(qb, ux, uy);
  const r = f.ride;
  if (r) {
    const own = Math.max(0, r.vx * ux + r.vy * uy);
    if (hypot(qb.vx, qb.vy) < own) {
      qb.vx = ux * own;
      qb.vy = uy * own;
    }
  }
  if (!state.qbSet && !f.abandoned) f.abandoned = { t: state.t, short: Math.max(0, qb.y - spot.y) };
  f.home.x = qb.x;
  f.home.y = qb.y;
  f.ride = null;
  f.broke = state.t;
  f.body.fresh = true;
  leaveRide(state, f, r, true);
  return { x: spot.x, y: spot.y };
}

// ------------------------------------------------------------ the body

function wayShare(uy) {
  return uy >= 0 ? lerp(FREE.side, 1, uy) : lerp(FREE.side, FREE.back, -uy);
}

function press(f, mv, dt) {
  const k = f.body;
  if (k.gap > 0 || k.assist) k.tap = 0;
  k.tap += dt;
  k.assist = false;
  Object.assign(k, readInput(mv));
  f.held += dt;
}

// A very short tap still makes a whole step.
const tapping = (state, k) => k.tap > 0 && k.tap < FREE.minHold - 1e-9 && k.gap === 0 && !state.throwQueue && state.phase === "live";

function letGo(f, dt) {
  const k = f.body;
  f.held = 0;
  k.tap = 0;
  k.cut = 0;
  k.assist = false;
  k.gap += dt;
  f.effort = Math.max(0, f.effort - FREE.drain * dt);
  f.top = 0;
}

function buildUp(state, f, sp, dt) {
  const k = f.body;
  const legs = legsOf(state.qb);
  const resumed = k.gap > 0;
  // Only a run already under way survives a gap: repeated taps stay steps.
  if (k.gap > FREE.grace + 1e-9 || (resumed && k.built < 0.5)) {
    k.built = 0;
    k.clock = 0;
  }
  // Pace he already has counts as built.
  if (!k.coast && (k.fresh || resumed)) {
    const has = clamp((sp / legs - FREE.step) / Math.max(0.05, FREE.pace - FREE.step), 0, 1);
    if (has > k.built) k.built = has;
  }
  k.fresh = false;
  k.coast = false;
  k.gap = 0;
  k.clock += dt;
  // As a runner any push is a full run.
  if (isRunner(state)) {
    k.built = 1;
    return 1;
  }
  const dwell = state.scramble || k.named ? 0 : FREE.dwell;
  const build = k.named ? FREE.stickBuild : state.scramble ? FREE.outBuild : FREE.build;
  if (k.clock > dwell + 1e-9 || k.built > 0) k.built = build > 0 ? Math.min(1, k.built + dt / build) : 1;
  return Math.min(k.pace, k.built);
}

// Brushing through one of his own blockers costs a little speed. He is
// never stopped or turned aside: blockers stand between him and the rush,
// so a wall would trap him and steering round them would dodge the rush
// for him. Contact that lasts lets him slip free.
function brush(state, k, weight, dt) {
  const qb = state.qb;
  let touch = 0;
  if (weight > 0 && state.blockers) {
    for (const b of state.blockers) {
      if (b.down > 0 || (b.pos !== "OL" && b.status !== "blocking")) continue;
      const d = hypot(b.x - qb.x, b.y - qb.y);
      if (d < FREE.room) touch = Math.max(touch, clamp((FREE.room - d) / (FREE.room * 0.5), 0, 1));
    }
  }
  if (touch <= 0) {
    k.rub = Math.max(0, k.rub - dt);
    return 1;
  }
  k.rub += dt;
  return 1 - FREE.rub * weight * touch * clamp(1 - (k.rub - FREE.slip) / 0.2, 0, 1);
}

// Take his velocity toward heading (ux, uy) at `want` yd/s.
function drive(qb, k, ux, uy, want, legs, dt) {
  const sp = hypot(qb.vx, qb.vy);
  if (want < 1e-6) return slow(qb, FREE.brake, dt);
  const gain = FREE.accel * dt;
  if (sp < 1) {
    const p = Math.min(want, Math.max(FREE.push, sp + gain));
    qb.vx = ux * p;
    qb.vy = uy * p;
    k.cut = 0;
    return;
  }
  let hx = qb.vx / sp;
  let hy = qb.vy / sp;
  const c = clamp(hx * ux + hy * uy, -1, 1);
  if (c > 0.995) {
    k.cut = 0;
    const v = want > sp ? Math.min(want, sp + gain) : Math.max(want, sp - FREE.ease * dt);
    qb.vx = ux * v;
    qb.vy = uy * v;
    return;
  }
  if (!k.cut || k.cutX * ux + k.cutY * uy < 0.9) {
    // A fresh cut. A stick swept round keeps the speed it began with.
    const from = k.cut ? Math.max(sp, k.cut) : sp;
    const keep = c >= 0 ? lerp(FREE.keep90, 1, c) : Math.max(FREE.keep180, lerp(FREE.keep90, FREE.keep180, -c));
    k.cutKeep = k.cut ? Math.min(k.cutKeep, (sp * keep) / from) : keep;
    k.cut = from;
    k.cutX = ux;
    k.cutY = uy;
    k.hard = c < -0.35;
  }
  const carried = Math.min(want, k.cut * k.cutKeep);
  if (k.hard) {
    const next = sp - FREE.cut * dt;
    if (next > 0.5 && c < 0) {
      qb.vx = hx * next;
      qb.vy = hy * next;
      return;
    }
    const p = Math.min(want, Math.max(carried, FREE.push));
    qb.vx = ux * p;
    qb.vy = uy * p;
    k.cut = 0;
    return;
  }
  // Slower feet come round quicker.
  const stepA = FREE.turn * lerp(1.8, 1, clamp((sp - legs * FREE.step) / (legs * 0.4), 0, 1)) * dt;
  const ca = cos(stepA);
  if (c >= ca) {
    hx = ux;
    hy = uy;
    k.cut = 0;
  } else {
    const sa = sin(stepA) * (hx * uy - hy * ux >= 0 ? 1 : -1);
    const nx = hx * ca - hy * sa;
    hy = hx * sa + hy * ca;
    hx = nx;
  }
  const v = sp > carried ? Math.max(carried, sp - FREE.cut * dt) : Math.min(want, sp + gain);
  qb.vx = hx * v;
  qb.vy = hy * v;
}

function slow(qb, dec, dt) {
  const sp = hypot(qb.vx, qb.vy);
  const v = sp - dec * dt;
  if (v <= 1e-6) {
    qb.vx = 0;
    qb.vy = 0;
  } else {
    qb.vx *= v / sp;
    qb.vy *= v / sp;
  }
}

// Never further than `limit` yards past the line this tick.
function capAt(state, limit, dt) {
  const qb = state.qb;
  if (qb.vy <= 0 || state.qbRunner) return;
  const room = Math.max(0, state.los + limit - qb.y);
  if (qb.vy * dt > room) qb.vy = room / dt;
}

// A throw waiting to come out keeps him behind the line, so that it is
// thrown. Sideways he goes on.
function holdLine(state, dt) {
  if (state.throwQueue) capAt(state, FREE.holdAt, dt);
}

// Ease the downfield part of his pace away before `limit`.
function easeTo(state, limit, dt) {
  const qb = state.qb;
  if (qb.vy <= 0) return;
  const room = Math.max(0, state.los + limit - qb.y);
  const most = Math.sqrt(2 * FREE.brake * room);
  if (qb.vy > most) qb.vy = Math.max(most, qb.vy - FREE.cut * dt);
}

// `go`: when his present run began. It follows the ground he is gaining,
// so wandering about the pocket first doesn't age it.
function trackGo(state, f, ux, uy) {
  const k = f.body;
  if (!f.go || ux * k.gx + uy * k.gy < -0.2) {
    f.go = rushNow(state);
    k.gx = ux;
    k.gy = uy;
    k.goAt = state.t;
    return;
  }
  const gx = lerp(k.gx, ux, 0.08);
  const gy = lerp(k.gy, uy, 0.08);
  const n = hypot(gx, gy) || 1;
  k.gx = gx / n;
  k.gy = gy / n;
  if (!state.scramble && !f.ride && state.t - k.goAt >= 0.1 - 1e-6 && state.t - f.go.t > 0.3) {
    k.goAt = state.t;
    const c = freeCommit(state, k.gx, k.gy);
    if (c.t > f.go.t + 0.2 && c.t < state.t - 0.1) f.go = c;
  }
}

// One steered step. Without `mv.pace` it is a key, which builds from a step
// to a run. With it (0..1) it is a stick, pushed that hard at once.
export function freeMove(state, mv, dt) {
  const f = startFree(state);
  if (f.broke === null) {
    f.broke = state.t;
    f.ride = null;
  }
  press(f, mv, dt);
  stride(state, f, dt);
}

function stride(state, f, dt) {
  const k = f.body;
  const qb = state.qb;
  const legs = legsOf(qb);
  const runner = isRunner(state);
  if (k.coast) keepAlong(qb, k.ux, k.uy);
  const e = buildUp(state, f, hypot(qb.vx, qb.vy), dt);
  f.effort = e >= f.effort ? e : Math.max(e, f.effort - FREE.drain * dt);
  // A pocket step is the same pace every way, and so is a runner.
  f.top = runner ? legs * FREE.run : legs * lerp(FREE.step, FREE.pace, e) * lerp(1, wayShare(k.uy), e);
  const want = f.top * brush(state, k, e, dt);
  // A shallow angle or a light push slides along behind the line.
  const guard = !runner && k.uy > 0 && (k.uy < FREE.guardCos - 1e-6 || k.pace <= FREE.guardPace);
  if (guard) {
    const room = Math.max(0, state.los - FREE.guardAt - qb.y);
    const most = Math.sqrt(2 * FREE.brake * 0.7 * room);
    const wy = Math.min(k.uy * want, most);
    if (wy < k.uy * want) {
      const wx = k.ux * want;
      const w = hypot(wx, wy);
      if (w < 0.3) slow(qb, FREE.brake, dt);
      else drive(qb, k, wx / w, wy / w, w, legs, dt);
    } else drive(qb, k, k.ux, k.uy, want, legs, dt);
    easeTo(state, -FREE.guardAt, dt);
    capAt(state, FREE.holdAt, dt);
  } else drive(qb, k, k.ux, k.uy, want, legs, dt);
  holdLine(state, dt);
  trackGo(state, f, k.ux, k.uy);
}

// One step of an assisted move (climb, escape, run) or of the lane he
// takes when let go as a runner, on the same feet.
export function freeAssist(state, mv, dt) {
  const f = startFree(state);
  const k = f.body;
  const qb = state.qb;
  const legs = legsOf(qb);
  const { ux, uy } = readInput(mv);
  const runner = isRunner(state);
  const sprint = !mv.hitch && (runner || !!mv.sprint || !!state.scramble);
  k.assist = true;
  k.tap = 0;
  k.coast = false;
  k.ux = ux;
  k.uy = uy;
  f.held = 0;
  if (sprint) {
    k.gap = 0;
    k.built = 1;
    f.effort = Math.min(1, f.effort + dt / Math.max(0.01, FREE.outBuild));
    f.top = runner ? legs * FREE.run : legs * FREE.pace * wayShare(uy);
    trackGo(state, f, ux, uy);
  } else {
    k.gap += dt;
    k.built = 0;
    f.effort = Math.max(0, f.effort - FREE.drain * dt);
    f.top = legs * (mv.hitch ? 0.33 : FREE.climb);
  }
  drive(qb, k, ux, uy, f.top, legs, dt);
  holdLine(state, dt);
}

export function freeBrake(state, dt) {
  const f = state.free;
  const k = f.body;
  const qb = state.qb;
  f.held = 0;
  if (tapping(state, k)) {
    k.tap += dt;
    stride(state, f, dt);
    return;
  }
  letGo(f, dt);
  const sp = hypot(qb.vx, qb.vy);
  if (k.coast) {
    // The drop's own pace dies away as it always did.
    brake(qb, dt);
    f.home.x += qb.vx * dt;
    f.home.y += qb.vy * dt;
    if (sp < 0.05) k.coast = false;
  } else {
    slow(qb, sp <= legsOf(qb) * FREE.step + 0.05 ? FREE.stepBrake : FREE.brake, dt);
    // Letting go never carries him over the line.
    if (!isRunner(state) && state.phase === "live") {
      easeTo(state, FREE.holdAt - 0.05, dt);
      capAt(state, FREE.holdAt, dt);
    }
  }
  holdLine(state, dt);
  if (f.go && k.gap > FREE.commitGap) f.go = null;
}

// Stop at once on a plant: no tap is carried on.
export function freePlant(state) {
  const f = state.free;
  f.body.tap = 0;
  f.body.fresh = false;
  f.body.gap = Math.max(f.body.gap, 1);
  f.body.built = 0;
  if (f.ride) {
    f.ride = null;
    f.broke = state.t;
    f.body.coast = true;
    f.trail = [{ t: state.t, x: state.qb.x, y: state.qb.y, r: rushNow(state) }];
  }
}

// ------------------------------------------------------------ off schedule

// Whether he is on the ground his boot was designed to cover.
export function onBootPath(state) {
  const f = state.free;
  if (!f || !f.boot) return false;
  const out = (state.qb.x - state.ballX) * f.boot.side;
  return out > -FREE.box && out <= FREE.bootWide && f.boot.y - state.qb.y <= FREE.bootDeep;
}

// The way out of the pocket he has taken, [x, y], or null inside it.
function wayOut(state, f) {
  const qb = state.qb;
  const off = qb.x - state.ballX;
  if (f.boot) {
    const out = off * f.boot.side;
    if (out > FREE.bootWide) return [f.boot.side, 0];
    if (out < -FREE.box) return [-f.boot.side, 0];
    return f.boot.y - qb.y > FREE.bootDeep ? [0, -1] : null;
  }
  if (Math.abs(off) > FREE.box) return [Math.sign(off), 0];
  const set = state.setPoint || state.dropTarget;
  return set && set.y - qb.y > FREE.deep ? [0, -1] : null;
}

// When he committed to going out along (ax, ay), and the rush then: the
// start of the last unbroken gain of ground that way. Short gaps between
// taps and small wiggles don't break it; turning back or waiting does.
export function freeCommit(state, ax, ay) {
  const f = state.free;
  const qb = state.qb;
  const now = { t: state.t, x: qb.x, y: qb.y, r: rushNow(state) };
  const tr = f.trail.filter((s) => s.t < now.t && s.t >= now.t - FREE.commitMax - 1e-6);
  tr.push(now);
  const along = (s) => s.x * ax + s.y * ay;
  let from = 0;
  let high = along(tr[0]);
  let gainAt = tr[0].t;
  let going = false;
  for (let i = 1; i < tr.length; i++) {
    const p = along(tr[i]);
    const t = tr[i].t;
    if (going && t - gainAt > FREE.commitGap) {
      going = false;
      high = along(tr[i - 1]);
      from = i - 1;
    }
    if (!going) {
      if (p <= high) {
        high = p;
        from = i;
      } else if (p > high + 0.1) {
        going = true;
        high = p;
        gainAt = t;
      } else if (t - tr[from].t > FREE.commitGap) {
        from = i - 1;
        high = Math.min(high, along(tr[i - 1]));
      }
    } else if (p > high + 0.05) {
      high = p;
      gainAt = t;
    } else if (p < high - FREE.commitBack) {
      going = false;
      high = p;
      from = i;
    }
  }
  if (!going) from = tr.length - 1;
  const s0 = tr[from];
  // Out of the drop, the rush counts until he has broken from it.
  const until = (f.body.rode === s0.t ? Math.max(s0.t, f.broke) : s0.t) + FREE.commitNear + 1e-6;
  const near = (t) => t >= s0.t - FREE.commitNear - 1e-6 && t <= until;
  let r = s0.r;
  for (const s of f.trail) if (near(s.t) && s.r.ttc < r.ttc) r = s.r;
  if (near(now.t) && now.r.ttc < r.ttc) r = now.r;
  return { t: s0.t, pressure: r.pressure, ttc: r.ttc, rusherId: r.rusherId };
}

// Record leaving. (ax, ay) is the way out; without it, the way he is going.
export function freeLeave(state, ax, ay) {
  const f = startFree(state);
  if (f.left) return f.left;
  const qb = state.qb;
  if (ax === undefined) {
    const sp = hypot(qb.vx, qb.vy);
    ax = sp > 0.5 ? qb.vx / sp : 0;
    ay = sp > 0.5 ? qb.vy / sp : 1;
  }
  const c = freeCommit(state, ax, ay);
  // An assisted escape or run is decided when it was called for.
  if ((f.body.assist || state.tucked) && Number.isFinite(state.decidedAt) && state.t - state.decidedAt <= FREE.commitMax) c.t = Math.min(c.t, state.decidedAt);
  f.left = c;
  return c;
}

function trackCarry(state, f, vx, vy, dt) {
  const c = f.carry;
  const k = f.body;
  const sp = hypot(vx, vy);
  if (sp >= c.speed) {
    c.vx = vx;
    c.vy = vy;
    c.speed = sp;
    k.carryAt = state.t;
    return;
  }
  // Through a cut he is still running: the hold starts when he lets go.
  if (f.top > c.speed * 0.75 && sp > c.speed * 0.5 && state.t - k.carryAt <= FREE.carryHold + dt) k.carryAt = state.t;
  const next = state.t - k.carryAt > FREE.carryHold ? Math.max(sp, c.speed - FREE.fade * dt) : c.speed;
  let ux = c.vx / c.speed;
  let uy = c.vy / c.speed;
  if (sp > 1.5) {
    // Going a new way takes the carry round with him.
    const w = Math.min(1, (sp / c.speed) * 14 * dt);
    const nx = lerp(ux, vx / sp, w);
    const ny = lerp(uy, vy / sp, w);
    const n = hypot(nx, ny);
    if (n < 0.3 || (ux * vx + uy * vy) / sp < -0.5) {
      if (sp > c.speed * 0.5 || n < 0.3) {
        ux = vx / sp;
        uy = vy / sp;
      }
    } else {
      ux = nx / n;
      uy = ny / n;
    }
  }
  c.vx = next > 0 ? ux * next : 0;
  c.vy = next > 0 ? uy * next : 0;
  c.speed = next;
}

// After each step of his. Returns the side he leaves by when this step takes
// the play off schedule, else 0.
export function freeTrack(state, mv, dt) {
  const f = state.free;
  const k = f.body;
  const qb = state.qb;
  // Only his own pace counts, not the drop's.
  const vx = f.ride ? f.ride.vx : k.coast ? 0 : qb.vx;
  const vy = f.ride ? f.ride.vy : k.coast ? 0 : qb.vy;
  const sp = hypot(vx, vy);
  f.own.vx = vx;
  f.own.vy = vy;
  if (sp >= (f.gait === "run" ? FREE.runTo : FREE.runFrom)) f.gait = "run";
  else f.gait = sp > (f.gait === "set" ? 0.6 : 0.3) ? "step" : "set";
  if (f.gait === "run" && f.runAt === null) f.runAt = state.t;
  trackCarry(state, f, vx, vy, dt);
  if (state.scramble || state.phase !== "live") return 0;
  const last = f.trail[f.trail.length - 1];
  if (f.ride) {
    if (k.gap === 0 && last && state.t - last.t >= TRAIL_DT - 1e-6) f.trail.push({ t: state.t, x: f.ride.ox, y: f.ride.oy, r: rushNow(state) });
    return 0;
  }
  if (!last || state.t - last.t >= TRAIL_DT - 1e-6) {
    f.trail.push({ t: state.t, x: qb.x, y: qb.y, r: rushNow(state) });
    while (f.trail.length > 2 && f.trail[0].t < state.t - FREE.commitMax - FREE.commitNear - 0.1) f.trail.shift();
  }
  // An assisted escape or run takes the play off schedule as it always did,
  // and so does a tuck he goes on steering through.
  if (state.tucked && !k.assist) {
    freeLeave(state, 0, 1);
    return Math.sign((mv && mv.x) || qb.x - state.ballX) || 1;
  }
  if (k.assist && mv && mv.sprint && !(f.boot && !mv.y)) {
    const l = hypot(mv.x, mv.y) || 1;
    freeLeave(state, mv.x / l, mv.y / l);
    return Math.sign(mv.x || qb.x - state.ballX) || 1;
  }
  const out = wayOut(state, f);
  if (!out) return 0;
  freeLeave(state, out[0], out[1]);
  return out[0] || Math.sign((mv && mv.x) || qb.x - state.ballX) || 1;
}

// ------------------------------------------------------------ facing

// His body faces his eyes at a walk and turns into a run, never so far
// that his head can't stay on what he is reading. Angles are kept about
// straight downfield, so a turn from one side to the other comes round
// through the field. Called once his eyes are set for the tick.
export function freeFace(state, dt) {
  const f = state.free;
  const qb = state.qb;
  if (f.ride || state.phase !== "live") {
    f.face = clamp(angleDiff(UP, qb.facing), -1.4, 1.4);
    return;
  }
  const sp = hypot(qb.vx, qb.vy);
  if (isRunner(state)) {
    qb.faceTarget = null;
    f.face = clamp(angleDiff(UP, qb.facing), -1.4, 1.4);
    return;
  }
  const eyes = state.qbEyes;
  const look = eyes && Number.isFinite(eyes.x) ? angleDiff(UP, atan2(eyes.y - qb.y, eyes.x - qb.x)) : 0;
  const aim = clamp(look, -1.6, 1.6);
  let want = aim;
  if (sp > 1 && !state.throwQueue && !f.body.coast) {
    const rel = angleDiff(UP, atan2(qb.vy, qb.vx));
    // Straight back he stays square to the field.
    const w = clamp((sp - 3.6) / 2.6, 0, 1) * clamp((2.9 - Math.abs(rel)) / 0.7, 0, 1);
    const run = clamp(rel, -1.7, 1.7);
    want = aim + clamp(run - aim, -FREE.twist, FREE.twist) * w;
  }
  const m = FREE.faceRate * dt;
  f.face += clamp(want - f.face, -m, m);
  qb.faceTarget = { x: qb.x + cos(UP + f.face) * 10, y: qb.y + sin(UP + f.face) * 10 };
}
