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
//   firstBroke  when he first broke out, on snaps that took the drop up again
//   abandoned  { t, short }: he gave up his designed drop before it was
//            done. `t` is when he broke out of it and `short` how many
//            yards short of the drop's depth he was then (0 or more). Null
//            while he takes the drop and when he finished it. It is set as
//            he breaks out, so that a sack or a throw finds it, and is null
//            again if he lets go soon and takes the drop up again
//   ride     while the drop carries him, or null: `g` the drop's own path,
//            `ox, oy` and `vx, vy` the step over it. `lag` is how far he
//            still is off that path after a brief breakout
//   home     { x, y }: where the drop alone would have him. How far his own
//            steering has taken him is the distance from here
//   own      { vx, vy }: the part of his velocity that is his own steering
//   boot     { side, y } on a boot: the side it rolls to and its depth
//   body, trail, face   this file's own bookkeeping
import { clamp, lerp, angleDiff } from "./geom.js";
import { hypot, atan2, sin, cos } from "./math.js";
import { LINE_SPLIT, END_LINE_OWN, FIELD_WIDTH } from "./field.js";
import { oldSteer as steer, oldMoveDir as moveDir, oldBrake as brake, integrate, oldLegs } from "./players.js";
import { dropAt, dropStep, rollStep, SNAP } from "./play-clock.js";
import { pressureRead } from "./rush.js";
import { solidQb, glideStep, leanOff, pressedUp } from "./solid-scramble.js";

// Tuning. Mutable, so that sweeps and tuning panels can vary it.
export const FREE = {
  // Control: seconds after the snap on the earlier clock. On the measured
  // clock (state.clock) his feet are his `caught` seconds after the snap
  // reaches him, and no sooner than `center`.
  gun: 0.3,
  center: 0.35,
  caught: 0.05,
  afterFake: 0, // added to the end of a play fake
  afterMesh: 0, // added to the end of an RPO mesh
  pullFrom: 0.25, // steering held in an RPO's mesh from here pulls the ball
  // A step during the drop shifts the drop and lets it finish, by at most
  // `rideMax` yards sideways or back and `rideUp` forward. He breaks out of
  // it once his effort reaches `rideBreak`.
  rideBreak: 0.5,
  rideMax: 1.0,
  rideUp: 0.6,
  // A breakout let go within `brief` seconds (all such together, a key's
  // build-up included) takes the drop up again, if he is still in the
  // pocket and hasn't pressed on to within `briefNear` yards of the line.
  // He turns back to it over at most `regainTurn` seconds, changing his
  // velocity by `regainPlant` yd/s per second,
  // and catches up with it at up to `regain` yd/s, `regainAccel` yd/s per
  // second, for `regainFor` seconds at most. For `regainClear` seconds
  // after he lets go, a blocked rusher he glides past can't sack him.
  brief: 0.3,
  briefNear: 0.6,
  regain: 6,
  regainOver: 1.8, // yd/s more than the drop's own pace he may use to catch it
  regainAccel: 14,
  regainPlant: 24,
  regainTurn: 0.15,
  regainClear: 0.3,
  regainFor: 2,
  shed: 0.2, // least seconds the drop's pace across his way out takes to die
  shedMost: 18, // and the most yd/s per second it dies at
  // Speeds, as shares of attrs.speed (8.0).
  pace: 0.93, // behind the line, ball up
  run: 1, // as a runner: tucked or across the line
  step: 0.37, // a pocket step, and the lightest push
  side: 0.95, // share of top speed sideways
  back: 0.78, // and straight back
  // Building from a step to a run.
  dwell: 0.16, // seconds a held key stays a step
  build: 0.3, // seconds to build from there to full effort
  stickBuild: 0, // seconds a stick (input that names its pace) takes
  outBuild: 0.1, // off schedule, with no dwell
  minHold: 0.15, // a shorter tap is carried on to this
  grace: 0.15, // a gap this short keeps a run's effort
  drain: 4, // effort shown lost per second after letting go
  // The body: partway from the old arcade legs to measured ones. The
  // first step still answers at once, and speed builds from there.
  push: 1.4, // yd/s of his first step
  stepAccel: 13, // yd/s per second up to a pocket step's pace
  accel: 10.5, // yd/s per second from a standstill
  taper: 0.72, // share of that lost by top speed
  brake: 12.5,
  stepBrake: 13, // letting go at a step's pace
  ease: 9, // slowing to a lighter push
  cut: 18, // yd/s per second shed in a cut or a reversal
  turn: 4.5, // rad/s his heading comes round in a cut
  keep90: 0.7, // share of speed kept through a right-angle cut
  keep180: 0.22, // and driven out of a reversal with
  plant: 0.9, // yd/s under which his feet go any way at once
  moveFrom: 5, // yd/s from which a runner's hard cut is recorded in state.moves
  // The lane of an assisted run tucked out of an assisted escape.
  laneAccel: 10, // yd/s per second his course is expected to bend
  laneRoom: 2.2, // yards of room that make a lane open
  laneWide: 0.4, // what carrying on out to the side costs
  // Gait.
  runFrom: 4.6, // yd/s from which he is running
  runTo: 4.0, // and under which he is stepping again
  // Off schedule.
  box: 2 * LINE_SPLIT + 0.9 + 1.2, // yards either side of the ball
  deep: 4, // yards behind his drop
  bootWide: 14, // a boot's own ground: yards out its side
  bootDeep: 4, // and behind its depth
  // Commitment.
  commitMax: 1.8, // the furthest back (s) a commitment is dated
  commitGap: 0.35, // seconds without gaining ground that end a move
  commitBack: 0.8, // yards given back that end one
  commitPause: 0.2, // seconds let go after which steps before a run are apart from it
  commitLead: 0.45, // most seconds of stepping that lead into a run
  commitHot: 1.4, // steps begun with the rush this close (s) always lead into it
  commitNear: 0.25, // the rush counts this long (s) either side of it
  // Carry.
  carryHold: 0.2, // seconds it holds after he lets go or eases off
  fade: 9, // then yd/s per second it fades
  // Brushing through his own blockers, without solid bodies.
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
  const qb = state.formDef && state.formDef.qb;
  let base = qb === "center" ? FREE.center : FREE.gun;
  const flight = state.clock ? state.clock.snap : d.was !== undefined ? (SNAP[qb] || SNAP.gun).flight : null;
  if (flight !== null) base = qb === "center" ? Math.max(FREE.center, flight + FREE.caught) : flight + FREE.caught;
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

// Whether an assisted run with no steering before it goes on these feet.
// One called for before his feet are his waits for them.
export const freeTuck = (state) => !!state.tucked && state.physics === 2 && freeDrop(state) && freeReady(state);

// Whether steering now pulls the ball from an RPO's mesh.
export function freePulls(state) {
  if (!freeOn(state) || state.phase !== "live" || !state.ball || state.ball.state !== "held") return false;
  const d = state.drop || {};
  return !!d.rpo && !d.run && !state.qbPulled && state.t >= FREE.pullFrom && state.t < d.mesh;
}

const legsOf = (qb) => oldLegs(qb).speed * (qb.fatigue ?? 1);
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
  endHitch(state);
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
      cutDone: false, // the speed this cut costs has been shed
      gx: 0,
      gy: 0,
      goAt: 0,
      carryAt: -1,
      rub: 0,
      assist: false,
      chosen: false, // the assisted choice made the breakout final
      coast: !!state.dropPlan && !sc && !!state.qbSet && !boot, // what pace he has is the drop's
      fresh: false, // just out of the drop
      move: -1, // index in state.moves of the cut under way
      rode: null, // when the press that took him out of the drop began
      out: false, // whether this breakout may still be given up (defense waits on it)
      spent: 0, // seconds spent in breakouts from the drop
      rest: null, // where the drop would have brought him to rest
      path: null, // the drop going on without him meanwhile
      shed: null, // the drop's pace still dying away after a breakout
      climb: null, // the drop's path under an assisted step up out of it
    },
    trail: [{ t: state.t, x: qb.x, y: qb.y, r: rushNow(state) }],
  };
  return state.free;
}

// A pocket hitch his own feet cut short ends in the record where it ended.
function endHitch(state) {
  if (state.hitch) state.hitch = null;
  const list = state.hitches;
  const h = list && list[list.length - 1];
  if (!h || !(state.t < h.t1)) return;
  const u = clamp((state.t - h.t0) / (h.t1 - h.t0), 0, 1);
  const done = u * u * (3 - 2 * u);
  h.t1 = state.t;
  h.dx *= done;
  h.dy *= done;
}

// ------------------------------------------------------------ the drop

// One tick of the drop, and of a boot's roll after it.
function dropTick(state, h, t, dt) {
  if (state.dropPlan) return dropStep(state, h, t, dt);
  const a = dropAim(state, t);
  steer(h, a.x, a.y, dt, { arrive: true });
}
function rollTick(state, h, dt) {
  if (state.dropPlan) return rollStep(state, h, dt);
  moveDir(h, state.bootSide, 0.12, 0.4, dt);
}

function dropAim(state, t) {
  const s = clamp(t / state.drop.setTime, 0, 1);
  return { x: lerp(state.qbStart.x, state.dropTarget.x, s), y: lerp(state.qbStart.y, state.dropTarget.y, Math.min(1, s * 1.15)) };
}

function ghostOf(qb) {
  return { side: qb.side, x: qb.x, y: qb.y, vx: qb.vx, vy: qb.vy, facing: qb.facing, faceTarget: qb.faceTarget, attrs: oldLegs(qb), fatigue: qb.fatigue, held: qb.held, down: 0 };
}

// Where the drop would have set him had he finished it.
function naturalSpot(state, g, dt) {
  if (state.dropPlan) return dropAt(state, state.drop.setTime);
  const h = ghostOf(g);
  for (let t = state.t; t < state.drop.setTime; t += dt) {
    dropTick(state, h, t, dt);
    if (t + dt >= state.drop.setTime) break;
    integrate(h, dt);
  }
  return { x: h.x, y: h.y };
}

// One tick of the drop as designed, and of what follows it.
function design(state, h, t, dt) {
  if (t - dt < state.drop.setTime) {
    dropTick(state, h, t, dt);
  } else if (state.drop.boot && t < state.drop.setTime + 1.8) rollTick(state, h, dt);
  else brake(h, dt);
}

// Where the drop would have brought him to rest, its last glide included.
function restSpot(state, g, dt) {
  if (state.dropPlan) return dropAt(state, state.drop.setTime);
  const h = ghostOf(g);
  let t = state.t;
  for (; t - dt < state.drop.setTime; t += dt) {
    design(state, h, t, dt);
    integrate(h, dt);
  }
  if (!state.drop.boot) {
    for (let i = 0; i < 120 && hypot(h.vx, h.vy) > 0.05; i++) {
      brake(h, dt);
      integrate(h, dt);
    }
  }
  return { x: h.x, y: h.y };
}

const rolling = (state) => !!state.drop.boot && !state.scramble && !state.bootPlanted && state.t < state.drop.setTime + 1.8;

// Whether his designed drop (or a boot's roll) is still carrying him.
export function freeRiding(state) {
  const f = state.free;
  if (f && f.broke !== null) return false;
  if (f && f.ride && f.ride.again) return !state.drop.boot || rolling(state);
  return !state.qbSet || rolling(state);
}

function readInput(mv) {
  const l = hypot(mv.x, mv.y) || 1;
  const named = Number.isFinite(mv.pace);
  return { ux: mv.x / l, uy: mv.y / l, pace: named ? clamp(mv.pace, 0, 1) : 1, named };
}

// Once a boot is rolling, a step with the roll or forward keeps it. A step
// against the roll or back ends it, as it always has.
const leavesBoot = (state, k) => !!state.drop.boot && state.qbSet && state.t >= state.drop.setTime && (k.ux * state.bootSide < -0.3 || k.uy < -0.5);

// The most a step may still move one way with `room` yards left.
const roomPace = (v, room, dt) => (v <= 0 ? v : Math.min(v, Math.sqrt(2 * FREE.stepBrake * Math.max(0, room)), Math.max(0, room) / dt));

// Steps shift the drop only so far, least of all forward, and never up
// into the line or back through the end line.
function capShift(state, r, dt) {
  const y = r.g.y + r.oy;
  r.vx = Math.sign(r.vx) * roomPace(Math.abs(r.vx), FREE.rideMax - r.ox * Math.sign(r.vx), dt);
  if (r.vy > 0) r.vy = roomPace(r.vy, Math.min(FREE.rideUp - r.oy, state.los - 1.5 - y), dt);
  else r.vy = -roomPace(-r.vy, Math.min(FREE.rideMax + r.oy, y - (END_LINE_OWN + 0.5)), dt);
}

// A step laid over the drop never takes him past his top speed.
function capPace(r, vx, vy, most) {
  const sp = hypot(vx + r.vx, vy + r.vy);
  const top = Math.max(most, hypot(vx, vy));
  if (sp <= top) return;
  // The largest share of the step that keeps the sum within `top`.
  const a = r.vx * r.vx + r.vy * r.vy;
  const b = vx * r.vx + vy * r.vy;
  const c = vx * vx + vy * vy - top * top;
  const s = clamp((-b + Math.sqrt(Math.max(0, b * b - a * c))) / a, 0, 1);
  r.vx *= s;
  r.vy *= s;
}

// The pace he may catch the drop up at.
const catchPace = (state, g) => Math.max(FREE.regain, hypot(g.vx, g.vy), Math.min(legsOf(state.qb), hypot(g.vx, g.vy) + FREE.regainOver));

const LEAN = { x: 0, y: 0 }; // scratch for one tick

// One tick of catching up with the drop after a brief breakout. `lag` is
// how far off the drop's path he is and how fast that changes. `g` has
// taken its velocity for this tick.
function regain(state, r, dt) {
  const g = r.g;
  const l = r.lag;
  const d = hypot(l.x, l.y);
  const spent = state.t > l.until;
  const close = spent ? 0 : Math.min(Math.sqrt(2 * FREE.regainAccel * 0.5 * d), d * 6, d / dt);
  let wx = g.vx - (d > 1e-6 ? (l.x / d) * close : 0);
  let wy = g.vy - (d > 1e-6 ? (l.y / d) * close : 0);
  if (state.solid) {
    LEAN.x = wx;
    LEAN.y = wy;
    if (leanOff(state, LEAN)) {
      wx = LEAN.x;
      wy = LEAN.y;
    }
  }
  const w = hypot(wx, wy);
  const top = catchPace(state, g);
  if (w > top) {
    wx *= top / w;
    wy *= top / w;
  }
  let vx = g.vx + l.vx;
  let vy = g.vy + l.vy;
  const ex = wx - vx;
  const ey = wy - vy;
  const e = hypot(ex, ey);
  // The turn back is spread over a few ticks.
  const turning = l.turning && state.t - l.from < FREE.regainTurn - 1e-6;
  const most = (turning ? FREE.regainPlant : FREE.regainAccel) * dt;
  if (e <= most) l.turning = false;
  const k = e > most ? most / e : 1;
  vx += ex * k;
  vy += ey * k;
  l.vx = vx - g.vx;
  l.vy = vy - g.vy;
  l.x += l.vx * dt;
  l.y += l.vy * dt;
  slow(l.was, FREE.brake, dt);
  const left = hypot(l.vx, l.vy);
  // Out of time, he keeps what ground is left once his pace has died away.
  if ((spent || hypot(l.x, l.y) < 0.08) && left <= FREE.regainAccel * dt) {
    r.ox += l.x;
    r.oy += l.y;
    r.lag = null;
  }
}

// Whether a blocked rusher lets him by while he turns back to the drop.
export function freeClears(state, r) {
  const l = state.free.ride && state.free.ride.lag;
  return !!l && state.t - l.from < FREE.regainClear && !!r.rush && r.rush.phase === "engaged";
}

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
    if (k.gap > 0) f.trail = [mark(state, f, r.ox, r.oy, 1)];
    press(f, mv, dt);
  } else if (tapping(state, k)) {
    k.tap += dt;
    on = true;
  }
  if (on) {
    const e = buildUp(state, f, hypot(own.vx, own.vy), dt);
    if (mv && (e >= FREE.rideBreak || leavesBoot(state, k))) {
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
  const was = r.lag ? { vx: g.vx + r.lag.vx, vy: g.vy + r.lag.vy } : null;
  if (r.again) design(state, g, state.t, dt);
  else if (!state.qbSet) {
    dropTick(state, g, state.t, dt);
  } else rollTick(state, g, dt);
  let lx = 0;
  let ly = 0;
  let lvx = 0;
  let lvy = 0;
  if (was) {
    r.lag.vx = was.vx - g.vx;
    r.lag.vy = was.vy - g.vy;
    const l = r.lag;
    regain(state, r, dt);
    if (r.lag) {
      lx = l.x;
      ly = l.y;
      lvx = l.vx;
      lvy = l.vy;
    }
  }
  capShift(state, r, dt);
  capPace(r, g.vx + lvx, g.vy + lvy, legs * (state.dropPlan && state.drop.boot ? FREE.run : FREE.pace));
  r.ox += r.vx * dt;
  r.oy += r.vy * dt;
  qb.vx = (g.x + g.vx * dt + r.ox + lx - qb.x) / dt;
  qb.vy = (g.y + g.vy * dt + r.oy + ly - qb.y) / dt;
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
    const vx = qb.vx;
    const vy = qb.vy;
    keepAlong(qb, k.ux, k.uy);
    const own = hypot(r.vx, r.vy);
    if (hypot(qb.vx, qb.vy) < own) {
      qb.vx = r.vx;
      qb.vy = r.vy;
    }
    if (state.dropPlan) shedOff(qb, k, vx, vy);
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
  f.trail.push(mark(state, f, qb.x, qb.y, going ? 1 : 0));
}

// Of the drop's momentum he keeps what goes his way.
function keepAlong(qb, ux, uy) {
  const along = Math.max(0, qb.vx * ux + qb.vy * uy);
  qb.vx = ux * along;
  qb.vy = uy * along;
}

// The drop's pace that doesn't go his way dies off over a few ticks.
function shedOff(qb, k, vx, vy) {
  const sx = vx - qb.vx;
  const sy = vy - qb.vy;
  const rate = Math.min(FREE.shedMost, hypot(sx, sy) / FREE.shed);
  k.shed = rate > 1e-6 ? { vx: sx, vy: sy, rate, on: null } : null;
}

// It rides on top of his own stride, which starts as promptly as ever.
function takeShed(state) {
  const d = state.free.body.shed;
  const qb = state.qb;
  if (!d || !d.on) return;
  if (qb.vx === d.on.vx && qb.vy === d.on.vy) {
    qb.vx = d.on.ox;
    qb.vy = d.on.oy;
  } else state.free.body.shed = null; // something else moved him
}

function giveShed(state, dt) {
  const k = state.free.body;
  const d = k.shed;
  if (!d) return;
  slow(d, d.rate, dt);
  if (!d.vx && !d.vy) {
    k.shed = null;
    return;
  }
  const qb = state.qb;
  const ox = qb.vx;
  const oy = qb.vy;
  capPace(d, ox, oy, legsOf(qb));
  qb.vx = ox + d.vx;
  qb.vy = oy + d.vy;
  holdLine(state, dt);
  d.on = { vx: qb.vx, vy: qb.vy, ox, oy };
}

// Whether `mv` is the assisted step up into the pocket.
const stepsUp = (state, mv) => !!mv && !mv.manual && !mv.sprint && !mv.hitch && !!state.moveUntil && !state.scramble && !isRunner(state) && !state.drop.boot;

// An assisted step up out of the drop goes as it does for a quarterback
// nobody steered: the drop's pace carries on and turns round at the
// ordinary rate. It is the game's footwork, so none of it is his own and
// the drop doesn't count as abandoned.
function climbOut(state, f, r, g, dt) {
  const qb = state.qb;
  const k = f.body;
  const h = ghostOf(g);
  h.facing = qb.facing;
  h.faceTarget = qb.faceTarget;
  const ox = qb.x - h.x;
  const oy = qb.y - h.y;
  const lag = r && r.lag ? { x: r.lag.x, y: r.lag.y, vx: qb.vx - h.vx, vy: qb.vy - h.vy } : null;
  if (state.t < state.drop.setTime) {
    dropTick(state, h, state.t, dt);
  } else stepUp(h, dt);
  k.climb = { g: h, lag, first: true };
  f.abandoned = null;
  k.out = false;
  k.path = null;
  k.shed = null;
  k.tap = 0;
  k.cut = 0;
  k.fresh = false;
  k.coast = true;
  f.home.x = h.x;
  f.home.y = h.y;
  f.ride = null;
  f.broke = state.t;
  leaveRide(state, f, r, false);
  return { x: state.dropTarget.x + ox - (lag ? lag.x : 0), y: state.dropTarget.y + oy - (lag ? lag.y : 0) };
}

function stepUp(h, dt) {
  if (hypot(h.vx, h.vy) < 1) {
    h.vx = 0;
    h.vy = 2;
  }
  moveDir(h, 0, 1, 0.42, dt);
}

// One tick of that step up and of coming to rest after it.
function climbStep(state, f, up, dt) {
  const qb = state.qb;
  const c = f.body.climb;
  const h = c.g;
  h.facing = qb.facing;
  h.faceTarget = qb.faceTarget;
  if (c.first) c.first = false;
  else if (up) stepUp(h, dt);
  else brake(h, dt);
  let lx = 0;
  let ly = 0;
  if (c.lag) {
    // Off the drop's path after a brief breakout, he comes back to it.
    const l = c.lag;
    const d = hypot(l.x, l.y);
    const close = Math.min(Math.sqrt(2 * FREE.regainAccel * 0.5 * d), d * 6, d / dt);
    let wx = h.vx - (d > 1e-6 ? (l.x / d) * close : 0);
    let wy = h.vy - (d > 1e-6 ? (l.y / d) * close : 0);
    const sp = hypot(wx, wy);
    const top = catchPace(state, h);
    if (sp > top) {
      wx *= top / sp;
      wy *= top / sp;
    }
    const ex = wx - h.vx - l.vx;
    const ey = wy - h.vy - l.vy;
    const e = hypot(ex, ey);
    const most = FREE.regainPlant * dt;
    const w = e > most ? most / e : 1;
    l.vx += ex * w;
    l.vy += ey * w;
    l.x += l.vx * dt;
    l.y += l.vy * dt;
    lx = l.vx;
    ly = l.vy;
    if (hypot(l.x, l.y) < 0.08 && hypot(l.vx, l.vy) < 0.8) c.lag = null;
  }
  qb.vx = h.vx + lx;
  qb.vy = h.vy + ly;
  holdLine(state, dt);
  h.x += h.vx * dt;
  h.y += h.vy * dt;
  f.home.x = h.x;
  f.home.y = h.y;
  f.body.coast = true;
  if (!up && !c.lag && hypot(h.vx, h.vy) < 0.05) {
    f.body.climb = null;
    f.body.coast = false;
  }
}

// He breaks out of the drop toward `mv`. Returns where the drop would
// have set him.
export function freeBreak(state, mv, dt) {
  const f = startFree(state);
  const qb = state.qb;
  const k = f.body;
  const r = f.ride;
  const g = r ? r.g : qb;
  if (stepsUp(state, mv) && (r || !state.qbSet)) return climbOut(state, f, r, g, dt);
  const spot = state.qbSet && state.setPoint ? state.setPoint : naturalSpot(state, g, dt);
  if ((r && r.again && (r.lag || !state.drop.boot)) || (!state.qbSet && state.t < state.drop.setTime)) {
    if (!k.rest) k.rest = restSpot(state, g, dt);
    f.abandoned = { t: state.t, short: Math.max(0, qb.y - k.rest.y) };
    // Only his own steering may be taken back. What a key took to build
    // up counts toward how long he has been at it.
    k.out = !!mv.manual;
    k.chosen = !k.out;
    k.path = k.out ? ghostOf(g) : null;
    if (k.out && r && !k.named) k.spent += Math.max(0, k.clock - FREE.dwell);
  }
  const { ux, uy } = readInput(mv);
  const vx = qb.vx;
  const vy = qb.vy;
  keepAlong(qb, ux, uy);
  if (r) {
    const own = Math.max(0, r.vx * ux + r.vy * uy);
    if (hypot(qb.vx, qb.vy) < own) {
      qb.vx = ux * own;
      qb.vy = uy * own;
    }
  }
  shedOff(qb, k, vx, vy);
  f.home.x = qb.x;
  f.home.y = qb.y;
  f.ride = null;
  f.broke = state.t;
  f.body.fresh = true;
  leaveRide(state, f, r, true);
  return { x: spot.x, y: spot.y };
}

// Each tick after a breakout from the drop, before he moves. `mv` is his
// steering or null. Returns true when a brief breakout has been let go and
// the drop carries him again.
export function freeResume(state, mv, dt) {
  const f = state.free;
  const k = f.body;
  if (!k.out) return false;
  const qb = state.qb;
  const input = state.moveInput;
  // An assisted step up takes the drop back first, and steps up out of it.
  const helped = (input && !input.manual && (input.x || input.y) && !stepsUp(state, input)) || state.hitchUntil > state.t || k.assist;
  if (state.scramble || isRunner(state) || helped || state.throwQueue || k.spent >= FREE.brief - 1e-6) {
    k.out = false;
    k.chosen = !!(helped || state.tucked);
    k.path = null;
    return false;
  }
  // The drop has gone on without him.
  design(state, k.path, state.t - dt, dt);
  integrate(k.path, dt);
  if (mv && readInput(mv).pace >= FREE.rideBreak) {
    k.spent += dt;
    // Pressed on up into the line, he has committed.
    if ((qb.vy > 0 && state.los - qb.y < FREE.briefNear) || (state.qbBody && pressedUp(state))) k.spent = Math.max(k.spent, FREE.brief);
    if (k.spent >= FREE.brief - 1e-6) {
      k.out = false;
      k.path = null;
    }
    return false;
  }
  const g = k.path;
  k.out = false;
  k.path = null;
  k.shed = null;
  f.abandoned = null;
  if (f.firstBroke === undefined) f.firstBroke = f.broke; // when he first broke out, kept for drawing replays
  f.broke = null;
  // Of the ground he took he keeps what a step could have, sideways or
  // back. A boot goes back onto its own path.
  const glide = hypot(qb.vx, qb.vy) / (2 * FREE.regainPlant);
  const dx = qb.x - g.x;
  const dy = qb.y - g.y;
  const most = state.drop.boot ? 0 : FREE.rideMax;
  const ox = clamp(dx + qb.vx * glide, -most, most);
  const oy = clamp(dy, -most, 0);
  // He keeps the pace he has and turns it round over the next ticks.
  const lag = { x: dx - ox, y: dy - oy, vx: qb.vx - g.vx, vy: qb.vy - g.vy, was: { vx: qb.vx, vy: qb.vy }, from: state.t, turning: true, until: state.t + FREE.regainFor };
  f.ride = { g, ox, oy, vx: 0, vy: 0, again: true, lag };
  f.trail = [mark(state, f, ox, oy, 1)];
  k.rode = null;
  k.fresh = false;
  k.coast = false;
  k.cut = 0;
  k.tap = 0;
  return true;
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
// for him. Contact that lasts lets him slip free. (On solid bodies he
// meets them for real, in solid-scramble.js.)
function brush(state, k, weight, dt) {
  if (solidQb(state)) return 1;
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

// Speed gained in one tick at `sp`: a firm push up to a pocket step's pace,
// then less and less toward top speed.
function gainAt(sp, legs, dt) {
  const a = FREE.accel * (1 - FREE.taper * clamp(sp / legs, 0, 1));
  return (sp < legs * FREE.step ? Math.max(a, FREE.stepAccel) : a) * dt;
}

// drive(), unless contact has just turned him off that way.
function strideTo(state, qb, k, ux, uy, want, legs, dt) {
  if (state.qbBody && glideStep(state, ux, uy, want, gainAt(hypot(qb.vx, qb.vy), legs, dt), dt)) {
    k.cut = 0;
    return;
  }
  drive(qb, k, ux, uy, want, legs, dt);
}

// Take his velocity toward heading (ux, uy) at `want` yd/s.
function drive(qb, k, ux, uy, want, legs, dt) {
  const sp = hypot(qb.vx, qb.vy);
  if (want < 1e-6) return slow(qb, FREE.brake, dt);
  const gain = gainAt(sp, legs, dt);
  if (sp < FREE.plant) {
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
    const keep = c >= 0 ? lerp(FREE.keep90, 1, 1 - (1 - c) * (1 - c)) : Math.max(FREE.keep180, lerp(FREE.keep90, FREE.keep180, -c));
    // Cuts stacked on cuts never take more than one right angle would.
    const stacked = Math.min(k.cutKeep, Math.max((sp * keep) / from, Math.min(keep, FREE.keep90)));
    k.cutKeep = k.cut ? stacked : keep;
    k.cut = from;
    k.cutX = ux;
    k.cutY = uy;
    k.hard = c < -0.35;
    k.cutDone = false;
  }
  // A pocket step's pace comes round any way but back.
  const carried = Math.min(want, k.hard ? k.cut * k.cutKeep : Math.max(k.cut * k.cutKeep, legs * FREE.step));
  if (k.hard) {
    const next = sp - FREE.cut * dt;
    if (next > FREE.plant * 0.6 && c < 0) {
      qb.vx = hx * next;
      qb.vy = hy * next;
      return;
    }
    // Out of the plant he drives off again, a little harder the faster he came.
    const p = Math.min(want, Math.max(Math.min(carried, legs * FREE.step * 0.8), FREE.push));
    qb.vx = ux * p;
    qb.vy = uy * p;
    k.cut = 0;
    return;
  }
  // Slower feet come round quicker.
  const stepA = FREE.turn * lerp(2.4, 1, clamp((sp - legs * 0.25) / (legs * 0.6), 0, 1)) * dt;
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
  // He builds on through a bend, less the sharper it is.
  const on = k.cut ? gain * clamp((c - 0.2) / 0.7, 0, 1) : gain;
  let v;
  if (sp > carried + 1e-6 && !k.cutDone) v = Math.max(carried, sp - FREE.cut * dt);
  else {
    k.cutDone = true;
    v = want > sp ? Math.min(want, sp + on) : Math.max(want, sp - FREE.ease * dt);
  }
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
  takeShed(state);
  f.body.climb = null;
  stride(state, f, dt);
  giveShed(state, dt);
}

// The share of his pace a runner keeps before a tackler in his path
// (free-scramble-defense.js).
const braced = (f) => (f.def && f.def.brace) || 1;

function stride(state, f, dt) {
  const k = f.body;
  const qb = state.qb;
  const legs = legsOf(qb);
  const runner = isRunner(state);
  if (k.coast) {
    const vx = qb.vx;
    const vy = qb.vy;
    keepAlong(qb, k.ux, k.uy);
    if (state.dropPlan && !k.shed) shedOff(qb, k, vx, vy);
  }
  const e = buildUp(state, f, hypot(qb.vx, qb.vy), dt);
  f.effort = e >= f.effort ? e : Math.max(e, f.effort - FREE.drain * dt);
  // A pocket step is the same pace every way, and so is a runner.
  f.top = runner ? legs * FREE.run : legs * lerp(FREE.step, FREE.pace, e) * lerp(1, wayShare(k.uy), e);
  const want = f.top * Math.min(brush(state, k, e, dt), braced(f));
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
      else strideTo(state, qb, k, wx / w, wy / w, w, legs, dt);
    } else strideTo(state, qb, k, k.ux, k.uy, want, legs, dt);
    easeTo(state, -FREE.guardAt, dt);
    capAt(state, FREE.holdAt, dt);
  } else strideTo(state, qb, k, k.ux, k.uy, want, legs, dt);
  if (runner) noteMove(state, k);
  holdLine(state, dt);
  trackGo(state, f, k.ux, k.uy);
}

// A runner's hard cut at speed goes on the record of carrier moves.
function noteMove(state, k) {
  const list = state.moves;
  if (!list) return;
  const open = k.move >= 0 ? list[k.move] : null;
  if (open) {
    open.t1 = Math.max(open.t0 + 0.25, state.t + 0.1);
    if (!k.cut) k.move = -1;
    return;
  }
  if (!(k.cut >= FREE.moveFrom) || k.cutKeep > (1 + FREE.keep90) / 2 + 0.02) return;
  const last = list[list.length - 1];
  if (last && last.id === state.qb.id && state.t - last.t0 < 0.4) return;
  const qb = state.qb;
  const side = qb.vx * k.cutY - qb.vy * k.cutX >= 0 ? 1 : -1;
  k.move = list.length;
  list.push({ id: qb.id, kind: k.hard ? "juke" : "cut", side, t0: state.t, t1: state.t + 0.3 });
}

// One step of an assisted move (climb, escape, run) or of the lane he
// takes when let go as a runner, on the same feet.
export function freeAssist(state, mv, dt) {
  startFree(state);
  takeShed(state);
  assist(state, mv, dt);
  giveShed(state, dt);
}

function assist(state, mv, dt) {
  const f = state.free;
  const k = f.body;
  const qb = state.qb;
  const legs = legsOf(qb);
  const { ux, uy } = readInput(mv);
  const runner = isRunner(state);
  const sprint = !mv.hitch && (runner || !!mv.sprint || !!state.scramble);
  if (k.climb && stepsUp(state, mv)) {
    k.assist = true;
    k.gap += dt;
    k.built = 0;
    f.held = 0;
    f.effort = Math.max(0, f.effort - FREE.drain * dt);
    f.top = legs * FREE.climb;
    climbStep(state, f, true, dt);
    return;
  }
  k.climb = null;
  k.assist = true;
  k.tap = 0;
  if (k.coast && state.dropPlan && !k.shed) {
    const vx = qb.vx;
    const vy = qb.vy;
    keepAlong(qb, ux, uy);
    shedOff(qb, k, vx, vy);
  }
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
  strideTo(state, qb, k, ux, uy, f.top * braced(f), legs, dt);
  holdLine(state, dt);
}

export function freeBrake(state, dt) {
  takeShed(state);
  ease(state, dt);
  giveShed(state, dt);
}

function ease(state, dt) {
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
  if (k.climb) climbStep(state, f, false, dt);
  else if (k.coast) {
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

// Stop at once on a plant out of the drop: no tap is carried on.
export function freePlant(state) {
  const f = state.free;
  f.body.tap = 0;
  f.body.shed = null;
  f.body.fresh = false;
  f.body.gap = Math.max(f.body.gap, 1);
  f.body.built = 0;
}

// ------------------------------------------------------------ off schedule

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

// A point on his trail. `m`: 0 let go, 1 stepping, 2 running.
function mark(state, f, x, y, m) {
  const k = f.body;
  if (m === undefined) {
    if (k.gap > 0) m = 0;
    else m = Math.min(k.pace, k.built) >= FREE.rideBreak || k.assist || isRunner(state) ? 2 : 1;
  }
  return { t: state.t, x, y, r: rushNow(state), m };
}

// Footwork before a run out is a move of its own when he paused after it
// or stepped for longer than a run takes to build.
function runFrom(tr, from) {
  let i = from;
  while (i < tr.length && tr[i].m !== 2) i++;
  if (i === tr.length) return from;
  let j = i;
  let idle = 0;
  for (let n = i - 1; n >= from; n--) {
    if (tr[i].t - tr[n].t > FREE.commitLead + 1e-6) return j;
    if (tr[n].m) {
      j = n;
      idle = 0;
    } else {
      idle += tr[n + 1].t - tr[n].t;
      if (idle >= FREE.commitPause - 1e-6) return j;
    }
  }
  return from;
}

// When he committed to going out along (ax, ay), and the rush then: the
// start of the last unbroken gain of ground that way. Short gaps between
// taps and small wiggles don't break it; turning back or waiting does.
export function freeCommit(state, ax, ay) {
  const f = state.free;
  const qb = state.qb;
  const now = mark(state, f, qb.x, qb.y);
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
  const rushAt = (s0) => {
    // Out of the drop, the rush counts until he has broken from it.
    const until = (f.body.rode === s0.t ? Math.max(s0.t, f.broke) : s0.t) + FREE.commitNear + 1e-6;
    const near = (t) => t >= s0.t - FREE.commitNear - 1e-6 && t <= until;
    let r = s0.r;
    for (const s of f.trail) if (near(s.t) && s.r.ttc < r.ttc) r = s.r;
    if (near(now.t) && now.r.ttc < r.ttc) r = now.r;
    return r;
  };
  let r = rushAt(tr[from]);
  // Steps taken in a clean pocket aren't the escape. Steps taken under
  // pressure, a hesitation among them, are.
  if (r.pressure === "clean" && !(r.ttc < FREE.commitHot)) {
    const cut = runFrom(tr, from);
    if (cut !== from) {
      from = cut;
      r = rushAt(tr[from]);
    }
  }
  return { t: tr[from].t, pressure: r.pressure, ttc: r.ttc, rusherId: r.rusherId };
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
  const was = f.ride && f.ride.lag && f.ride.lag.was;
  const on = k.shed && k.shed.on && k.shed.on.vx === qb.vx && k.shed.on.vy === qb.vy ? k.shed.on : null;
  const vx = f.ride ? f.ride.vx + (was ? was.vx : 0) : k.coast ? 0 : on ? on.ox : qb.vx;
  const vy = f.ride ? f.ride.vy + (was ? was.vy : 0) : k.coast ? 0 : on ? on.oy : qb.vy;
  const sp = hypot(vx, vy);
  f.own.vx = vx;
  f.own.vy = vy;
  if (sp >= (f.gait === "run" ? FREE.runTo : FREE.runFrom)) f.gait = "run";
  else f.gait = sp > (f.gait === "set" ? 0.6 : 0.3) ? "step" : "set";
  if (f.gait === "run" && f.runAt === null) f.runAt = state.t;
  trackCarry(state, f, vx, vy, dt);
  if (qb.kin && !f.ride) {
    qb.kin.want = f.top;
    qb.kin.asked = true;
  }
  if (state.scramble || state.phase !== "live") return 0;
  const last = f.trail[f.trail.length - 1];
  if (f.ride) {
    if (k.gap === 0 && last && state.t - last.t >= TRAIL_DT - 1e-6) f.trail.push(mark(state, f, f.ride.ox, f.ride.oy, 1));
    return 0;
  }
  if (!last || state.t - last.t >= TRAIL_DT - 1e-6) {
    f.trail.push(mark(state, f, qb.x, qb.y));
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

// The lane for an assisted run tucked on the move out of an assisted
// escape. Each lane is judged along the bend his momentum carries him
// through. When every lane upfield is shut he carries on out to the side.
export function bentLane(state) {
  const qb = state.qb;
  const top = legsOf(qb);
  const ahead = Math.max(3, state.los + 1.5 - qb.y);
  const near = state.defense.filter((d) => !(d.down > 0) && d.y > qb.y - 1.5 && hypot(d.x - qb.x, d.y - qb.y) < 14);
  const h = 0.1;
  let best = 0;
  let bx = 0;
  let by = ahead;
  let score = -Infinity;
  // Lanes -9..9, then 10 and 11 on out to the escape's side.
  for (let i = -9; i <= 11; i++) {
    const wide = i > 9;
    const dx = wide ? state.escapeDir * 9 : i;
    const dy = wide ? (i === 10 ? 3 : 0.5) : ahead;
    const l = hypot(dx, dy);
    const wx = (dx / l) * top;
    const wy = (dy / l) * top;
    let x = qb.x;
    let y = qb.y;
    let vx = qb.vx;
    let vy = qb.vy;
    let room = Math.min(qb.x + dx, FIELD_WIDTH - qb.x - dx) + 1;
    for (let k = 1; k <= 14 && y < state.los + 1.5; k++) {
      const ex = wx - vx;
      const ey = wy - vy;
      const e = hypot(ex, ey);
      const f = e > FREE.laneAccel * h ? (FREE.laneAccel * h) / e : 1;
      vx += ex * f;
      vy += ey * f;
      x += vx * h;
      y += vy * h;
      const t = Math.min(k * h, 0.5);
      for (const d of near) room = Math.min(room, hypot(d.x + d.vx * t - x, d.y + d.vy * t - y));
    }
    const v = Math.min(room, FREE.laneRoom) - (wide ? FREE.laneWide * (i - 9) : Math.abs(dx) * 0.04) + (i === state.runLaneAt ? 0.35 : 0);
    if (v > score) {
      score = v;
      best = i;
      bx = dx;
      by = dy;
    }
  }
  state.runLaneAt = best;
  state.runLaneDx = bx;
  return { x: bx, y: by, sprint: true };
}
