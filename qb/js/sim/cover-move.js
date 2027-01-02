// How a coverage defender's legs carry out what coverage.js asks of him, on
// the measured body (players.js). coverage.js names a spot each step. Here
// that spot's own motion is read off its last few places, so a defender runs
// with a moving spot instead of charging at it, eases into a still one, and
// opens his hips when a backpedal or a shuffle can no longer keep up.
//
// Technique, from tape: a press man stays square about a second and gives
// under a yard; an off man pedals for a little over a second and opens near
// 1.65 s with 4 yd left; a catch man waits and opens late and close; a bail
// corner opens at the snap and runs side-on with his chest inside.
//
// d.cover is what a picture may read:
//   tech   "press" | "off" | "catch" | "bail" | "zone"
//   openT  when he first opened his hips, or null
//   gaits  [{ t, gait }] each change of how he means to move

import { clamp, lerp, angleDiff } from "./geom.js";
import { FIELD_WIDTH as FIELD_W } from "./field.js";
import { hypot, sin, cos, atan2, log, exp } from "./math.js";
import { moveDir, steer, brake, speedOf, delayedState, closeTime, S0_OVER_TOP } from "./players.js";
import { createRng } from "./rng.js";
import { fitTime } from "./ball.js";
import { routeAhead } from "./route-run.js";
import { spaceFace, startRoom, spotFor, spotTagged, spotHeld, unstep, roomOf, jamOf, hipSide, handsOn, JOB, SPACE, chaseAim, outletEnd } from "./cover-space.js";
import { gapOf } from "./solid-read.js";
import { COVERAGES } from "./defense.js";

export const COVER = {
  gain: 2.2, // yd/s of closing for each yard off his spot
  ease: 0.22, // share of each step's motion of the spot taken into its estimate
  jump: 1.2, // yards in one step past which the spot is a new one
  follow: 1, // share of the spot's motion he matches
  pace: 0.8, // share of top speed he uses in coverage
  chase: 0.9, // and when he has fallen behind a moving spot
  behind: 3, // yards behind from which he chases
  drop: 0.62, // share of top speed in an unhurried drop to a still spot
  dropFar: 9, // yards from which a drop to a still spot is run harder
  open: 1.1, // asked for this many times his pedal, he opens his hips
  openFor: 0.12, // seconds of asking before he does
  shut: 0.7, // under this share of his pedal he squares up again
  hold: 0.6, // least seconds his hips stay open
  // Which way his body faces (coverFace).
  face: {
    drift: 2.5, // yd/s under which a man with open hips keeps the facing he has
    unwind: 4, // radians he will go the long way round to undo a turn just made
    sure: 1, // radians that way has to save, so a turn just begun carries on
    forget: 1, // seconds over which that turn is forgotten
    rate: 7.5, // rad/s, as integrate() turns him
  },
  brake: 0.9,
  turn: 0.75,
  drive: 1,
  plant: 0.2, // cosine of the turn past which he plants
  flip: 3.9, // cushion under which an off man turns and runs with a vertical
  ballEnd: 3.5, // speed he comes through the catch point with
  ballPace: 0.92,
  ballMost: 0.98, // and running under a long ball with its receiver
  stride: 4, // yd/s from which a ball is taken in stride
  strideFrom: 12, // and yards downfield
  strideOff: 1.0, // yards off the spot he keeps, on his own side of it
  strideVary: 0.3, // and yards either way from one man to the next
  strideMid: 1.1, // the same on a ball that comes down at `strideFrom`, easing to `strideOff` by `strideDeep`
  strideDeep: 21,
  strideCos: 0.6, // how nearly along the receiver's line he has to be going
  strideGain: 1.5,
  // An underneath man reads a throw near the line off the passer's motion.
  short: {
    to: 3, // yards downfield up to which he reads it early
    fade: 2, // and yards more over which that eases off
    react: 0.4, // share of his usual delay he takes
    away: 3, // yd/s upfield from which a man with his hips open still sees it late
  },
  most: 0.97, // the most he gives to stay with a fast receiver
  spare: 0.7, // yd/s over that receiver's speed he may use
  // Working backpedal and shuffle, yd/s.
  pedal: { CB: 3.6, S: 3.9, LB: 3.4, EDGE: 3.5 },
  side: { CB: 4.4, S: 4.4, LB: 3.9, EDGE: 3.9 },
  // Gait log: seconds a new gait must last, and least seconds between changes.
  settle: 0.12,
  dwell: 0.4,
  // Which technique his alignment calls for.
  pressDepth: 2.7, // yards off the line within which a man defender presses
  pressCushion: 4.1,
  catchDepth: 4.8, // and within which he plays catch
  catchSlot: 0.3, // share of slot safeties and walked-out men who play catch from deeper
  bailDepth: 3.6, // a deep corner this tight bails
  bailOff: 0.15, // share of off corners in a deep third who shuffle open early
  vary: 0.2, // seconds either way on when he means to open
  off: { go: 0.28, at: 1.5, early: 0.4, late: 0.35, slack: 0.5, least: 1.9 },
  press: { go: 0.35, at: 0.95, early: 0.25, late: 0.3, flip: 1.7, give: 0.8, push: 2.8 },
  catch: { go: 0.5, at: 1.5, late: 0.5, flip: 2.3, pedal: 2.8 },
  bail: { go: 0.1, speed: 5.8, until: 1.7, commit: 2.5, offAt: 0.6, offSpeed: 4.8 },
  // Seconds a zone defender keeps his hips square in his drop.
  zone: { go: 0.25, deep: 1.65, safety: 1.8, under: 1.45, back: 1.35, carry: 0.8, flip: 4.2 },
  // A safety who has committed to the route under him.
  bite: {
    pace: 0.88, lead: 0.72, // share of a ball's flight he leads the route by
    slack: 0.4, // seconds to spare at the place he meets it
    into: 4, later: 0.8, // yards he will go against the route, and seconds later he will meet it to save that
    roll: 0.5, push: 4.5, // his run-up
    // A route still going at `fast` yd/s past its break gets a longer run-up
    // and is met further along, no later than `fastBy` s from the last beat.
    fast: 7.4, fastRoll: 1.2, fastInto: -1, fastLater: 1.6, fastBy: -0.3, fastBack: 2,
    hurry: 1.6, gain: 2.2, look: 0, reread: 0.25,
    after: 1.1, most: 1.2, // how long past the break, and past the last beat, he stays with it
  },
  // A deep zone man over his route.
  deep: {
    read: 1.5, // seconds ahead he reads a climbing route
    vertical: 14, // yards downfield then that make it his
    mid: 1, // and yards past his landmark for a middle safety
    over: 1.6, // yards over the route he settles at
    overMid: 2.4,
    overCross: 2.6,
    hip: 0.8, // yards inside it
    lead: 0.3, // seconds ahead across the field
    gain: 1.5,
    keep: 0.8,
    floor: 2, // yards under his landmark he will come down to
    run: 0.86,
    drift: 4, // yd/s across the field he allows himself
    see: 0.25, // seconds before a break that he reads it
    until: 2.4, // seconds he keeps gaining depth toward his landmark
    idle: 3, // yards past his landmark an idle deep corner sinks
    look: 0.15, // and the share of the way inside he cheats
    creep: 0.8, // yd/s under which he waits for the route
    down: 1.0, // and the most he comes down at it
    from: 2, // yards downfield before a climber is read ahead
    spare: 12, // yards across a spare deep man goes to double a route
    zone: 0.9, // share of the way from his landmark to a route in his zone
  },
  // An underneath zone man.
  under: {
    from: 1.5, // yards past the line from which a receiver is his
    hold: 1.0, // yards under his landmark he holds while a receiver is on his stem
    over: 0.6, // yards over a climber he carries
    seam: 0.8, // and in a match carry
    carry: 3, // yards past his zone he carries a vertical
    seamTo: 18, // yards downfield a match carry goes
    wall: 2.4, // yards in front of a receiver who has broken
    lead: 0.4,
    see: 0.2,
    hip: 1.0,
    gain: 1.8,
    keep: 1,
    drop: 3.6, // yd/s he drops at before the receiver is on him
    turn: 2.5, // cushion under which he turns to carry
    run: 0.84,
    wide: 12.5, // yards from the ball past which a climber is the corner's
    flat: 5, // yards a flat man favors a route into the flat by
    stick: 3, // yards he favors the man he has by
    squat: 1.2, // yards a cloud corner sits off a man who has stopped
    cloud: 4.5, // yards off the line a cloud corner holds at
    tight: 1.4, // yards off a man running into the flat
  },
  // The underneath zone man who stays over a back checking out.
  check: {
    on: 1,
    from: 1.2, // seconds from the snap before he takes him
    see: -4, // yards past the line the back has to have reached
    hold: 5.5, // least yards off the line he waits at
    over: 3.2, // yards over the back he plays
    lead: 0.5, // seconds ahead of him
    reach: 11, // yards across from which a man will take him
    wide: 7, // yards outside his zone he will go with him
    hand: 7, // yards downfield from which he hands a capped climber off
  },
  // A shallow crosser, played from over him.
  cross: {
    to: 7.5, // yards downfield up to which a man running across is one
    over: 2, // yards over him a zone man plays
    lead: 0.45, // seconds ahead of him
    keep: 4, // yards past his zone he stays with him
    room: 1.5, // yards over him a man defender plays
    trail: 0.02, // seconds a man defender trails him by
    read: 1.2, // yd/s across from which an off man reads it
  },
  // Who has the flat when two short routes cross in front of one man.
  sort: {
    on: 1,
    swap: 1, // a curl-flat man widens with a route into the flat and hands his man inside
    cloud: 1, // a cloud corner takes a route running out under the man he sits on
    hand: 4.5, // yards past his zone an inside man takes the one handed to him
    reach: 10, // yards across from which he will
    see: 0.8, // seconds ahead a route bending out is read
    still: 1, // an idle man's spot, drifting with the passer's eyes, is no runner to match
  },
  // Man coverage once he has read the release, for every man defender.
  man: {
    lag: 1.1, // share of his reaction time he trails by
    over: 1.7, // yards over a vertical he settles at
    overPress: 1.2,
    under: -0.8, // and in trail technique
    hip: 1.1, // yards inside him
    vary: 0.5, // yards either way from one man to the next
    lead: 0.05, // seconds ahead of a break he drives
    gain: 1.8,
    room: 2.3, // yards he stays off a man who has broken
    sink: 1.0, // yd/s his man slows by before he reads a break
    carry: 0.6, // share of his man's speed upfield he keeps as he sinks
    keep: 1, // share of the ground he loses getting up to speed that he allows for
    run: 0.87, // share of top speed in phase
    drive: 0.72, // and driving on a break
    body: 1.0, // yards he keeps between their bodies
    back: 3.5, // yards off the line he waits for a back at
    backOver: 2.2, // and yards over him once he is out
    behind: 0.22, // seconds he trails a man running across the field
  },
};

// A shallow crosser: a short route that runs flat across the formation.
export const isDrag = (r) => !!r.crosser && !!r.route && r.route.key === "shallow";

// Whether this is an ordinary dropback on the measured legs: the plays the
// rules for checkdowns, crossers and the flat are for.
export const dropback = (state) => {
  const D = state.drop;
  return state.physics === 2 && !!D && !(D.run || D.rpo || D.option || D.shovel) && !state.screen;
};

const isBack = (d) => d.pos === "CB" || d.pos === "S";

// The receiver lined up across from a zone defender.
function across(state, d) {
  let best = null;
  let k = 5;
  for (const r of state.receivers) {
    if (r.y < state.los - 3 || r.status === "blocking") continue;
    const dx = Math.abs(r.x - d.x);
    if (dx < k) {
      k = dx;
      best = r;
    }
  }
  return best;
}

// In dime the extra back replaces the Will. Given the Sam's zone, which the
// nickel already has, he fills in for the Will: the underneath men between
// him and the empty zone each bump over one, so nobody crosses the field.
function fillDime(state) {
  const d = state.defense.find((o) => o.role === "DIME");
  const a = d && d.ai && d.ai.assign;
  const call = COVERAGES[state.coverageKey];
  const w = call && call.roles.WILL;
  if (!a || a.t !== "zone" || !w || w.t !== "zone" || !state.zones[w.zone] || !state.zones[a.zone]) return;
  const zoneOf = (o) => (o.ai && o.ai.assign.t === "zone" ? state.zones[o.ai.assign.zone] : null);
  if (!state.defense.some((o) => o !== d && zoneOf(o) === state.zones[a.zone])) return;
  if (state.defense.some((o) => zoneOf(o) === state.zones[w.zone])) return;
  const from = state.zones[a.zone].lx;
  const to = state.zones[w.zone].lx;
  const dir = to < from ? -1 : 1;
  const between = state.defense.filter((o) => {
    const z = zoneOf(o);
    return z && z.kind !== "deep" && !z.flat && !z.robber && o.pos !== "EDGE" && (z.lx - from) * dir > 0 && (to - z.lx) * dir > 0;
  });
  between.sort((p, q) => (zoneOf(p).lx - zoneOf(q).lx) * dir);
  let name = w.zone;
  for (let i = between.length - 1; i >= 0; i--) {
    const o = between[i];
    if ((o.x - d.x) * dir <= 0) break;
    [o.ai.assign.zone, name] = [name, o.ai.assign.zone];
  }
  a.zone = name;
}

// Sets d.cover at the snap.
export function startCover(state, d) {
  const a = d.ai && d.ai.assign;
  if (!a || a.t === "rush") return;
  const g = createRng(`${state.setup ? state.setup.seed : 1}:cover:${d.id}`);
  const pick = g.next();
  const jit = g.range(-1, 1) * COVER.vary;
  const jit2 = g.range(-1, 1);
  const depth = d.y - state.los;
  if (d === state.defense.find((o) => o.ai && o.ai.assign.t !== "rush") && dropback(state)) fillDime(state);
  const z = a.t === "zone" ? state.zones[a.zone] : null;
  const deep = !!z && z.kind === "deep";
  const r = a.t === "man" ? state.byId[a.targetId] : across(state, d);
  const lined = !state.drop.run && !!r && r.y > state.los - 3 && Math.abs(r.x - d.x) < 3.5 && r.status !== "blocking" && r.status !== "check";
  let tech = "zone";
  let own = false; // whether he plays his own man by technique
  if (a.t === "man") {
    tech = "off";
    if (lined && (isBack(d) || a.press)) {
      own = true;
      const c = d.y - r.y;
      if (a.press || (depth <= COVER.pressDepth && c <= COVER.pressCushion)) tech = "press";
      else if (depth < COVER.catchDepth) tech = "catch";
      else if (d.role !== "LCB" && d.role !== "RCB" && depth < 6 && pick < COVER.catchSlot) tech = "catch";
    }
  } else if (deep && d.pos === "CB" && r && !state.drop.run) {
    if (depth < COVER.bailDepth) tech = "bail";
    else if (!z.quarter && pick < COVER.bailOff) tech = "bail";
  }
  d.cover = { tech, openT: null, gaits: [] };
  const Z = COVER.zone;
  let go = Z.go + jit2 * 0.08;
  let at = Z.under + jit;
  let flip = Z.flip + jit2 * 0.3;
  if (own) {
    const T = COVER[tech];
    go = T.go + jit2 * 0.07;
    at = T.at + jit;
    if (T.flip) flip = T.flip + jit2 * 0.25;
    else flip = COVER.flip + jit2 * 0.3;
  } else if (tech === "bail") {
    go = COVER.bail.go;
    at = depth < COVER.bailDepth ? 0 : COVER.bail.offAt + jit;
  } else if (deep) {
    // A man with a long way to his landmark gets going sooner.
    const far = z.ld - depth;
    at = (d.pos === "S" ? Z.safety : Z.deep) + jit;
    if (d.pos !== "CB" && far > 6) at = Z.carry + jit;
    else if (far > 9) at -= 0.3;
  } else {
    if (d.pos === "LB") at = Z.back + jit;
    if (d.pos === "EDGE" || d.pos === "DL") at = Z.carry + jit;
    if (z && hypot(z.lx - d.x, state.los + z.ld - d.y) > 9) at = Math.min(at, Z.carry + jit);
  }
  // After a fake his drop starts late.
  if (d.ai.paBite && state.drop.fake) at = Math.max(at, state.drop.fake + 0.8);
  if (d.ai.runFit) at = Math.max(at, d.ai.runFit.until + 0.6);
  if (state.drop.run) at = go = 0;
  d.legs = {
    x: d.x, y: d.y, vx: 0, vy: 0, t: -1, open: false, ask: 0, hips: -1,
    gait: "still", since: -1, next: "still", nextT: 0, side: false,
    x0: d.x, y0: d.y, c0: r ? d.y - r.y : 0, lev: r ? clamp(d.x - r.x, -1.2, 1.2) : 0,
    on: r ? r.id : null, own, sq: own, deep, go, at, flip,
    bail: tech === "bail", inside: d.x < state.ballX ? 1 : -1,
    peak: 0, sink: false, meet: null, roll: 0, fast: false, path: null, look: true,
    slack: g.range(-1, 1), back: a.t === "man" && !!r && r.y < state.los - 2.5, broke: false, low: false,
    reads: !deep && !(state.drop.run || state.drop.rpo || state.drop.option || state.drop.shovel), read: null,
    wound: 0, face: null,
  };
  if (state.solid) startRoom(state, d);
}

// Logs a change of gait once it has lasted, and no sooner than `dwell`
// after the last. `now` logs at once.
function note(d, t, gait, now = false) {
  const L = d.legs;
  if (gait === L.gait) {
    L.next = gait;
    return;
  }
  if (gait !== L.next) {
    L.next = gait;
    L.nextT = t;
  }
  if (!now && (t - L.nextT < COVER.settle || t - L.since < COVER.dwell)) return;
  L.gait = gait;
  L.since = t;
  if (d.cover.gaits.length < 40) d.cover.gaits.push({ t, gait });
}

function openHips(d, t) {
  const L = d.legs;
  if (!L.open) L.hips = t;
  L.open = true;
  L.ask = 0;
  if (d.cover.openT === null) d.cover.openT = t;
}

const OPTS = { speed: 0, cruise: 0, drive: 1, brake: 1, turn: 1, free: true, planned: false };

function go(d, wx, wy, w, cruise, dt) {
  // Inside the sidelines.
  if ((d.x < 1 && wx < 0) || (d.x > FIELD_W - 1 && wx > 0)) {
    wx = d.x < 1 ? 0.5 : -0.5;
    w = Math.min(w, Math.abs(wy) + 0.5);
  }
  // Asked to go well off the way he is moving, he plants and comes out of
  // it, where running the arc would carry him yards wide.
  const sp = hypot(d.vx, d.vy);
  const wl = hypot(wx, wy);
  if (sp > 1.6 && wl > 1e-6) {
    const c = (d.vx * wx + d.vy * wy) / (sp * wl);
    if (c < COVER.plant) {
      brake(d, dt, 1);
      return;
    }
    if (c < 0.85) w = Math.min(w, Math.max(2.5, 2.5 + (sp + 2) * ((c - COVER.plant) / (0.85 - COVER.plant))));
  }
  OPTS.speed = w;
  OPTS.cruise = Math.max(w, cruise);
  OPTS.drive = COVER.drive;
  OPTS.brake = COVER.brake;
  OPTS.turn = COVER.turn;
  moveDir(d, wx, wy, 1, dt, OPTS);
  const nx = d.x + d.vx * dt;
  if (nx < 0.4 && d.vx < 0) d.vx = Math.max(d.vx, Math.min(0, (0.4 - d.x) / dt));
  else if (nx > FIELD_W - 0.4 && d.vx > 0) d.vx = Math.min(d.vx, Math.max(0, (FIELD_W - 0.4 - d.x) / dt));
}

// Yards a man covers in `T` seconds driving from speed `v` up to `cap`.
function covered(a, v, cap, T) {
  const s0 = a.speed * S0_OVER_TOP * 0.97;
  const tau = (a.speed * S0_OVER_TOP) / (a.accel * COVER.drive);
  const v0 = Math.max(0, v);
  const top = Math.min(cap, s0 * 0.95);
  if (v0 >= top) return v0 * T;
  const tc = tau * log((s0 - v0) / (s0 - top));
  if (tc <= T) return s0 * tc - (top - v0) * tau + top * (T - tc);
  return s0 * T - (s0 - v0) * tau * (1 - exp(-T / tau));
}

// Yards a receiver going upfield at `vr` gains over the next moments on a
// defender going at `v` who drives to keep up.
function lost(d, r, v, vr) {
  const T = 1.2;
  return Math.max(0, covered(r.attrs, vr, r.attrs.speed * 0.8, T) - covered(d.attrs, v, d.attrs.speed * 0.88, T));
}

// The pace he runs with a receiver at: `share` of his top, or what it takes
// to stay with a faster one.
const paceWith = (d, share, v) => Math.max(d.attrs.speed * share, Math.min(d.attrs.speed * COVER.most, v + COVER.spare));

const pedalOf = (d) => COVER.pedal[d.pos] || 3.4;
const sideOf = (d) => COVER.side[d.pos] || 4;

// Chest toward the line, turned part of the way to what he watches.
function square(d, x, share) {
  const dx = clamp((x - d.x) * share, -5, 5);
  d.faceTarget = { x: d.x + dx, y: d.y - 8 };
}

// Works d's velocity toward (wx, wy) on his feet, as in close quarters.
function close(d, wx, wy, top, dt) {
  const a = d.attrs;
  const w = hypot(wx, wy);
  if (w > top) {
    wx *= top / w;
    wy *= top / w;
  }
  let ex = wx - d.vx;
  let ey = wy - d.vy;
  const e = hypot(ex, ey);
  const lim = Math.min(a.decel, a.lat) * SPACE.jam.feet * dt;
  if (e > lim) {
    ex *= lim / e;
    ey *= lim / e;
  }
  d.vx += ex;
  d.vy += ey;
  if (d.kin) {
    d.kin.want = Math.min(w, top);
    d.kin.asked = true;
  }
}

// The jam in press: he steps up to meet his man on the shoulder, gets his
// hands on him, and rides him a moment before he opens. True when it moved him.
function pressStep(state, d, r, dt) {
  const J = SPACE.jam;
  const L = d.legs;
  const t = state.t;
  if (!J.on || (L.room && L.room.jam && L.room.jam.press === 3)) return false;
  const room = roomOf(state, d);
  if (!room) return false;
  const R = room.jam || jamOf(state, d, room);
  if (R.press === 0) {
    const g = hypot(d.x - r.x, d.y - r.y);
    R.press = g < J.press && !(r.startAt > 0.9) ? 1 : 3;
    R.side = Math.abs(d.x - r.x) > 0.1 ? Math.sign(d.x - r.x) : L.inside;
  }
  if (R.press === 3) return false;
  unstep(d);
  const g = hypot(d.x - r.x, d.y - r.y);
  const body = gapOf(d, r) + J.ride;
  if (R.press === 1 && g < handsOn(d, r)) {
    R.press = 2;
    R.at = t;
  }
  if (state.ball.state !== "held" || state.scramble || r.status !== "route" || (R.press === 1 && (t > J.by || d.y - r.y < -0.3)) || (R.press === 2 && (t - R.at > J.hold || g > handsOn(d, r) + 0.5))) {
    R.press = 3;
    L.sq = false;
    L.t = -1;
    if (r.vy > 2) openHips(d, t);
    return false;
  }
  const sx = Math.min(J.side, body * 0.9);
  const sy = Math.sqrt(Math.max(0, body * body - sx * sx));
  const tx = r.x + R.side * sx;
  const ty = r.y + sy;
  let wx = r.vx + (tx - d.x) * 4;
  let wy = r.vy + (ty - d.y) * 5;
  if (R.press === 1) {
    // He holds his ground until his hands are on, then gives with him.
    wy = clamp((Math.max(state.los + J.floor, ty) - d.y) * 3, -J.step, 0);
    wy += Math.max(0, r.vy) * clamp(1 - (g - handsOn(d, r)) / 0.4, 0, 1) * 0.5;
    wx = clamp(wx, -sideOf(d), sideOf(d));
  }
  spotHeld(state, d, JOB.square, r, d.x, d.y);
  d.faceTarget = { x: lerp(d.x, r.x, 0.5), y: Math.min(r.y, d.y - 3) };
  L.t = -1;
  const w = hypot(wx, wy);
  note(d, t, w < 0.4 ? "still" : wy > Math.abs(wx) ? "pedal" : "shuffle");
  close(d, wx, wy, d.attrs.speed * 0.8, dt);
  return true;
}

const crossAt = (state, r, T) => (r.route && r.route.run ? routeAhead(state, r, T) : { x: r.x + r.vx * T, y: r.y + r.vy * T });
const MEET = { T: 0, x: 0, y: 0, late: 0 };

// The first place on r's path that d can step into ahead of him without
// running back at him. `late` is how many seconds short of it he is.
function meetAt(state, d, r, dir, up, body, top) {
  const J = SPACE.jam;
  MEET.late = 9;
  const v = d.vx * dir;
  for (let T = 0.1; T <= J.ahead + 1e-6; T += 0.1) {
    const q = crossAt(state, r, T);
    const x = q.x;
    const y = q.y + up * body * J.into;
    // He won't come back toward him further than his momentum takes him.
    const back = (d.x + (v < 0 ? d.vx * 0.3 : 0) - x) * dir;
    if (back > 0.6 && T < J.ahead - 0.05) continue;
    const D = hypot(x - d.x, y - d.y) || 1e-6;
    const late = closeTime(d, Math.max(0, D - J.hands), (d.vx * (x - d.x) + d.vy * (y - d.y)) / D, top) - T;
    if (late < MEET.late) {
      MEET.T = T;
      MEET.x = x;
      MEET.y = y;
      MEET.late = late;
    }
    if (late <= 0) break;
  }
  return MEET;
}

// Seconds until d can cut crosser r, or -1 when he can't get to him inside
// the five yards where contact is legal.
export function cutChance(state, d, r) {
  const J = SPACE.jam;
  if (state.t < J.read || r.status !== "route" || !r.route || !r.route.run) return -1;
  const dir = r.home ? -Math.sign(r.home.x - state.ballX) : Math.sign(r.vx);
  const ahead = (d.x - r.x) * dir;
  if (ahead < J.front || ahead > J.reach || Math.abs(d.y - r.y) > 5 || r.vx * dir < J.seen || r.y - state.los > 7) return -1;
  // Only a route that runs flat across inside those five yards.
  const q = crossAt(state, r, 0.8);
  const across = (q.x - r.x) * dir;
  const depth = q.y - state.los;
  if (across < 2.5 || across < 1.5 * Math.abs(q.y - r.y) || depth < 0.5 || depth > 5) return -1;
  const m = meetAt(state, d, r, dir, d.y >= r.y - 0.3 ? 1 : -1, gapOf(d, r) + J.ride, d.attrs.speed * J.pace);
  return m.late <= J.slack && m.y - state.los < 5.6 ? m.T : -1;
}

// Cutting a crosser: into his path to meet him on the shoulder, with him
// while he has hold of him, and on his hip after. True when it moved him.
export function cutStep(state, d, r, cut, dt) {
  const J = SPACE.jam;
  const L = d.legs;
  const t = state.t;
  unstep(d);
  const body = gapOf(d, r) + J.ride;
  const sp = hypot(r.vx, r.vy);
  if (cut.t0 === undefined) {
    cut.t0 = t;
    cut.dir = Math.sign(r.vx) || 1;
    cut.up = d.y >= r.y - 0.3 ? 1 : -1;
    cut.look = -1;
    cut.at = t;
    cut.x = d.x;
    cut.y = d.y;
    cut.late = 0;
  }
  const dir = sp > 1.5 ? Math.sign(r.vx) || cut.dir : cut.dir;
  const holding = !!r.contact && r.contact.by === d.id;
  const top = paceWith(d, J.pace, sp);
  if (!cut.collided) {
    if (t - cut.t0 > J.quit || r.status !== "route") return false;
    if (t >= cut.look) {
      const m = meetAt(state, d, r, dir, cut.up, body, top);
      cut.look = t + J.every;
      cut.at = t + m.T;
      cut.x = m.x;
      cut.y = m.y;
      cut.late = m.late;
    }
    if (cut.late > J.slack + 0.5 && t - cut.t0 > 0.4) return false;
    spotHeld(state, d, JOB.cut, r, cut.x, cut.y);
    const ex = cut.x - d.x;
    const ey = cut.y - d.y;
    const e = hypot(ex, ey) || 1e-6;
    // Down into his path, and across with him as he comes.
    const left = Math.max(0.1, cut.at - t);
    const T = Math.max(left, 0.25);
    const wy = clamp(ey / T + r.vy * 0.3, -top, top);
    const wx = (ex * dir > 0 ? ex / T : ex * 1.5) + r.vx * J.roll * clamp(1 - (left - 0.1) / 0.8, 0, 1);
    L.t = -1;
    L.sq = false;
    d.faceTarget = e < 2.5 ? { x: r.x, y: r.y } : null;
    if (!L.open && e >= 2.5) openHips(d, t);
    note(d, t, "run");
    close(d, wx, wy, top, dt);
    return true;
  }
  if (state.ball.state !== "held" || r.status !== "route") return false;
  // On the shoulder he met him on, easing off once he lets go.
  const off = holding ? body : J.carry;
  const along = holding ? clamp((d.x - r.x) * dir, -0.2, 0.45) : -0.1;
  const tx = r.x + dir * along;
  const ty = r.y + cut.up * Math.sqrt(Math.max(0.1, off * off - along * along));
  if (holding) spotHeld(state, d, JOB.cut, r, tx, ty);
  else spotHeld(state, d, JOB.help, r, tx, ty);
  L.t = -1;
  L.sq = false;
  if (!L.open && sp > 3) openHips(d, t);
  d.faceTarget = L.open ? null : { x: r.x, y: r.y };
  note(d, t, sp < 0.5 ? "still" : "run");
  close(d, r.vx + (tx - d.x) * J.gain, r.vy + (ty - d.y) * J.gain, top, dt);
  return true;
}

// A man defender's technique before he opens. True when it moved him.
export function squareStep(state, d, r, dt) {
  const L = d.legs;
  const tech = d.cover.tech;
  const t = state.t;
  if (!L.sq) return false;
  if (state.solid && tech === "press" && pressStep(state, d, r, dt)) return true;
  if (!L.sq) return false;
  const T = COVER[tech];
  const seen = delayedState(r, t, d.ai.react);
  const c = d.y - r.y;
  const sp = hypot(seen.vx, seen.vy);
  if (sp > L.peak) L.peak = sp;
  const wide = (Math.abs(seen.vx) > 2.2 && Math.abs(seen.vx) > seen.vy * 1.1) || (isDrag(r) && seen.y - state.los < 3 && Math.abs(seen.vx) > COVER.cross.read && seen.vx * (state.ballX - r.x) > 0 && Math.abs(seen.vx) > seen.vy * 0.35);
  const sunk = L.peak > 3 && sp < L.peak - COVER.man.sink * 0.7;
  const climbing = r.vy > 2.2 && Math.abs(r.vx) < r.vy * 1.1 && hypot(r.vx, r.vy) > L.peak - 0.3;
  if (state.scramble || sunk || r.status === "settled" || t > L.at + T.late + 0.6 || (wide && (tech !== "press" || t > L.at - 0.2))) {
    L.sq = false;
    L.t = -1;
    return false;
  }
  let open = false;
  if (climbing) {
    if (tech === "press") open = (t >= L.at && c < L.flip + 0.8) || (t >= L.at - T.early && c < L.flip - 0.4) || c < 0.7 || t >= L.at + T.late;
    else if (tech === "catch") open = c < L.flip || (t >= L.at + T.late && c < L.flip + 1.5);
    else open = (t >= L.at - T.early && c < L.flip) || (t >= L.at && c < L.flip + T.slack) || c < L.flip - 1 || (t >= L.at + T.late && c < L.flip + 3);
  }
  if (open) {
    L.sq = false;
    L.t = -1;
    openHips(d, t);
    return false;
  }
  // Where he wants to be across, and how fast he gives ground.
  const lev = tech === "press" ? L.lev * 0.8 : L.inside * 0.8;
  let wx = seen.vx * 0.8 + (seen.x + lev - d.x) * 2;
  let wy = 0;
  const top = pedalOf(d);
  if (t >= L.go) {
    if (tech === "press") {
      // A short kick back, quicker as the receiver closes.
      const left = Math.max(0.25, L.at - t);
      const give = T.give + clamp((2.6 - L.c0) * 0.8, -0.3, 0.6);
      wy = clamp((L.y0 + give - d.y) / left, 0, T.push);
      if (c < 2.2) wy = Math.max(wy, Math.min(T.push, r.vy * 0.6));
    } else if (tech === "catch") {
      wy = clamp(r.vy * 0.6, 0, T.pedal);
    } else {
      // Spend the spare cushion so that about `flip` is left when he opens.
      const left = Math.max(0.35, L.at - t);
      const coming = Math.max(r.vy, 0) + 0.4;
      wy = clamp(coming - (c - L.flip) / left, sp > 0.5 || t > L.go + 0.2 ? T.least : 0, top);
      wx *= 0.6;
    }
  } else wx = tech === "press" ? wx * 0.5 : 0;
  wx = clamp(wx, -sideOf(d), sideOf(d));
  if (tech === "press") d.faceTarget = { x: lerp(d.x, r.x, 0.5), y: Math.min(r.y, d.y - 3) };
  else square(d, lerp(r.x, state.qb.x, 0.3), 1);
  const w = hypot(wx, wy);
  L.t = -1;
  if (state.solid) {
    spotHeld(state, d, JOB.square, r, d.x, d.y);
    unstep(d);
  }
  if (w < 0.3) {
    note(d, t, "still");
    brake(d, dt, COVER.brake);
    return true;
  }
  note(d, t, wy > Math.abs(wx) * 0.6 ? "pedal" : "shuffle");
  go(d, wx, wy, w, d.attrs.speed * 0.8, dt);
  return true;
}

// A man defender after the release: in phase on a vertical, braking as soon
// as his man sinks, driving on the break he saw a reaction ago.
export function manStep(state, d, r, dt, trail) {
  const L = d.legs;
  if (L.room) unstep(d);
  const M = COVER.man;
  const a = d.attrs;
  const t = state.t;
  const seen = delayedState(r, t, d.ai.react * M.lag);
  const sp = hypot(seen.vx, seen.vy);
  // Sinking: losing speed on the stem. A bend that keeps its speed is no sink.
  if (!L.sink) {
    if (sp > L.peak) L.peak = sp;
    else if (L.peak > 3 && sp < L.peak - M.sink) {
      L.sink = true;
      L.peak = sp;
    }
  } else if (sp < L.peak) L.peak = sp;
  else if (sp > L.peak + 0.8 || (sp > 5.5 && seen.vy > 5)) {
    L.sink = false;
    L.peak = sp;
  }
  // Inside him, fading out across the middle of the field.
  let inside = clamp((state.ballX - r.x) / 3, -1, 1);
  const slack = L.slack * M.vary;
  const still = r.status === "settled" || sp < 1;
  const X = COVER.cross;
  // A shallow's release inside is the start of his cross, not a stem.
  const crossing = isDrag(r) && !L.back && seen.y - state.los < X.to && Math.abs(seen.vx) > X.read && Math.abs(seen.vx) > seen.vy * 0.35;
  const up = !L.sink && !crossing && seen.vy > 2.5 && Math.abs(seen.vx) < seen.vy * 1.1;
  let tx;
  let ty;
  let fx = still ? 0 : seen.vx;
  let fy = still ? 0 : seen.vy;
  let top;
  if (up) {
    const over = trail ? M.under - slack : (d.cover.tech === "press" ? M.overPress : M.over) + slack;
    if (state.solid && Math.abs(inside) > 0.5) inside *= hipSide(state, d, r, Math.sign(inside)) * Math.sign(inside);
    tx = seen.x + inside * M.hip;
    ty = seen.y + over;
    L.broke = false;
    top = paceWith(d, M.run, hypot(r.vx, r.vy));
    if (!L.open && d.y - r.y < L.flip + 0.5 && seen.vy > 3.5) openHips(d, t);
  } else {
    // Across the field he trails the hip; on the way back he sits over him.
    // Caught under his man as he breaks, he stays under him.
    const across = clamp((Math.abs(seen.vx) - 2) / 3, 0, 1);
    const drag = isDrag(r) && !L.back ? (crossing ? 1 : across) * clamp((X.to + 2 - (seen.y - state.los)) / 2, 0, 1) : 0;
    const room = lerp(M.room, X.room, drag) + slack;
    if (!L.broke && (L.sink || across > 0.5)) {
      L.broke = true;
      L.low = d.y < r.y - 0.3;
    }
    const low = trail || (L.broke && L.low);
    const end = L.room && !L.back ? outletEnd(r) : null;
    const lead = still ? 0 : L.back ? M.lead + 0.15 : M.lead - lerp(M.behind * across, X.trail, drag);
    tx = seen.x + seen.vx * lead + inside * M.hip * 0.8 * (1 - across);
    ty = Math.max(state.los + 1, seen.y + seen.vy * Math.max(0, lead) + (low ? -room * 0.7 : room));
    if (L.sink && seen.vy > 0) fy = seen.vy * Math.max(low ? 0 : M.carry, clamp(Math.abs(seen.vx) / 4, 0, 1));
    if (end) {
      // He pulls up over the spot his man will work back to. Matching his
      // pace toward the sideline would carry a late man through it.
      tx = end.bx + inside * M.hip * 0.8;
      ty = Math.max(state.los + 1, end.by + (low ? -room * 0.7 : room));
      fx = fy = 0;
    }
    top = a.speed * (sp > 4.5 ? M.run : M.drive);
    if (drag > 0.5) {
      top = paceWith(d, M.run, hypot(r.vx, r.vy));
      if (!L.open && sp > 3) openHips(d, t);
    }
    if (L.open && t - L.hips > COVER.hold && d.vy < 1.5 && seen.vy < 2 && Math.abs(seen.vx) < 3 && speedOf(d) < 3.5) L.open = false;
    if (!L.open && sp > 4 && ((ty > d.y - 1.5 && (Math.abs(seen.vx) > 3.2 || seen.vy > 4.5)) || (Math.abs(seen.vx) > 4.5 && Math.abs(tx - d.x) > 1.5))) openHips(d, t);
  }
  tx = clamp(tx, 0.8, FIELD_W - 0.8);
  if (L.back) {
    // A back is waited for past the line, and met from over him.
    const wait = state.los + clamp(L.y0 - state.los, M.backOver, M.back);
    ty = Math.max(seen.y + M.backOver, wait);
    if (seen.y + M.backOver < wait) {
      fx = seen.vx * 0.8;
      fy = Math.max(0, seen.vy) * clamp((seen.y + M.backOver - wait + 2) / 2, 0, 1);
    }
  }
  if (state.solid) {
    const q = spotFor(state, d, JOB.man, r, tx, ty);
    tx = q.x;
    ty = q.y;
  }
  const ex = tx - d.x;
  const ey = ty - d.y;
  const e = hypot(ex, ey);
  let wx;
  let wy;
  if (up && !(L.back && seen.y < state.los)) {
    // Allow for the ground he loses while he gets up to speed.
    const vr = Math.max(seen.vy, r.vy);
    const lose = lost(d, r, d.vy, vr) * M.keep;
    wy = Math.max(0, vr + (ey + lose) * 1.6);
    wx = fx + clamp(ex * M.gain, -3, 3);
  } else {
    const c = Math.min(e * M.gain, Math.sqrt(2 * a.decel * 0.8 * e) + 0.5);
    wx = fx + (e > 1e-6 ? (ex / e) * c : 0);
    wy = fy + (e > 1e-6 ? (ey / e) * c : 0);
  }
  // Two bodies don't share a spot: he gives way across the field.
  const gx = d.x - r.x;
  const gy = d.y - r.y;
  const gap = hypot(gx, gy);
  if (gap < M.body && !(L.room && L.room.t === t && SPACE.room.on)) {
    const side = Math.abs(gx) > 0.15 ? Math.sign(gx) : L.inside;
    const push = (M.body - gap) * 3;
    if (Math.abs(gy) > Math.abs(gx) * 1.5 && !up) wy += Math.sign(gy) * push;
    else wx += side * push;
  }
  let w = hypot(wx, wy);
  if (w > top) {
    wx *= top / w;
    wy *= top / w;
    w = top;
  }
  L.t = -1;
  if (L.open) d.faceTarget = null;
  else square(d, r.x, 0.8);
  if (w < 0.3) {
    note(d, t, "still");
    brake(d, dt, COVER.brake);
    return;
  }
  let gait = "run";
  if (!L.open) {
    const k = -wy / w;
    if (k <= 0.5) {
      L.side = L.side ? k > -0.45 : k > -0.25;
      gait = L.side ? "shuffle" : "pedal";
      w = Math.min(w, L.side ? sideOf(d) : pedalOf(d));
    } else if (d.vy > 0.8) gait = "pedal";
  }
  note(d, t, gait);
  go(d, wx, wy, w, a.speed * 0.9, dt);
}

// Where a route will be `T` seconds from now, as a defender reads it: on
// along its line, through a break only once he can see it coming.
export function ahead(state, r, T, see = 0.25) {
  const t = state.t;
  let x = r.x;
  let y = r.y;
  let v = hypot(r.vx, r.vy);
  let ux = v > 0.8 ? r.vx / v : 0;
  let uy = v > 0.8 ? r.vy / v : 1;
  const list = r.breaks;
  if (!list || r.status !== "route" || state.scramble) return { x: x + r.vx * T, y: y + r.vy * T, vx: r.vx, vy: r.vy };
  let now = t;
  const end = t + T;
  for (let i = 0; i < list.length; i++) {
    const b = list[i];
    if (b.off != null) continue;
    if (b.t <= t) {
      if (b.kind !== "stop" && t < b.doneT + 0.2) {
        ux = cos(b.out);
        uy = sin(b.out);
      }
      continue;
    }
    if (b.covert) break;
    // A rounded break shows from the moment he starts to bend.
    const arc = b.kind === "stop" ? 0 : Math.max(0, b.doneT - b.t);
    if (b.t - t > see + arc) break;
    if (b.kind === "stop") {
      if (b.t >= end) break;
      return { x: b.x, y: b.y, vx: 0, vy: 0 };
    }
    if (b.t >= end && t < b.t - arc) break;
    if (b.t > t && arc < 0.3) {
      x = b.x;
      y = b.y;
      now = b.t;
    }
    ux = cos(b.out);
    uy = sin(b.out);
    v = Math.max(Math.min(v, b.vCut + 0.5), 3);
  }
  const left = Math.max(0, end - now);
  const v1 = Math.min(Math.max(v, r.attrs.speed * 0.78), v + 2.5 * left);
  const run = ((v + v1) / 2) * left;
  return { x: clamp(x + ux * run, 1.5, FIELD_W - 1.5), y: y + uy * run, vx: ux * v1, vy: uy * v1 };
}

// A deep man over his route: he gives ground only as fast as keeps `over`
// yards between them, and turns to run with it before it gets level.
// `tx` is where across the field he wants to be, `floor` the least depth.
export function deepStep(state, d, r, tx, floor, over, dt) {
  const D = COVER.deep;
  const L = d.legs;
  if (L.room) unstep(d);
  const a = d.attrs;
  const t = state.t;
  const p = ahead(state, r, D.lead, D.see);
  const up = p.vy > 2.5 && Math.abs(p.vx) < p.vy * 1.6;
  tx = clamp(tx, 1, FIELD_W - 1);
  if (state.solid) {
    const y0 = Math.max(floor, (up ? r.y : p.y) + over);
    const q = spotFor(state, d, JOB.deep, r, tx, y0);
    tx = q.x;
    over += q.y - y0;
    if (q.y > y0) floor += q.y - y0;
  }
  const ex = tx - d.x;
  const top = up ? paceWith(d, D.run, hypot(r.vx, r.vy)) : a.speed * D.run;
  // Across: never faster than he can stop in.
  const cx = Math.min(Math.abs(ex) * D.gain, Math.sqrt(a.decel * 0.9 * Math.abs(ex)), D.drift) * Math.sign(ex);
  let wx = p.vx + cx;
  let wy;
  let ty;
  let lose = 0;
  if (up) {
    // The ground a receiver at speed gains while he gets going.
    lose = lost(d, r, d.vy, p.vy) * D.keep;
    ty = Math.max(floor, r.y + over);
    wy = p.vy + (r.y + over + lose - d.y) * D.gain;
    // Spare cushion: let it come, but don't charge downhill at it.
    if (wy < D.creep) wy = Math.max(Math.min(wy, 0), -D.down);
    if (d.y < floor) wy = Math.max(wy, Math.min(pedalOf(d), (floor - d.y) * D.gain));
    // Early on he keeps gaining depth toward his landmark.
    if (t < D.until && d.y < floor + D.floor) wy = Math.max(wy, Math.min(pedalOf(d) * 0.8, (floor + D.floor - d.y) * 1.2 + 1));
  } else {
    ty = Math.max(floor, p.y + over);
    const ey = ty - d.y;
    const cy = Math.min(Math.abs(ey) * D.gain, Math.sqrt(a.decel * 0.9 * Math.abs(ey))) * Math.sign(ey);
    wy = (ty > floor ? p.vy : 0) + cy;
  }
  let w = hypot(wx, wy);
  if (w > top) {
    wx *= top / w;
    wy *= top / w;
    w = top;
  }
  L.x = tx;
  L.y = ty;
  L.t = t;
  L.vx = p.vx;
  L.vy = p.vy;
  L.bail = false;
  const cush = d.y - r.y;
  const early = d.cover.openT === null && t < L.at && cush > 3.5;
  if (!L.open && !early && ((up && cush - lose < over + 1.5) || (w > pedalOf(d) * 1.15 && wy > -1) || w > 5.5)) openHips(d, t);
  else if (L.open && t - L.hips > COVER.hold && w < 2.5 && speedOf(d) < 3) L.open = false;
  if (L.open) d.faceTarget = null;
  else square(d, lerp(state.qb.x, r.x, 0.5), 0.5);
  if (w < 0.3) {
    note(d, t, "still");
    brake(d, dt, COVER.brake);
    return;
  }
  let gait = "run";
  if (!L.open && wy / w > -0.5) {
    L.side = L.side ? wy / w < 0.45 : wy / w < 0.25;
    gait = L.side ? "shuffle" : "pedal";
    w = Math.min(w, L.side ? sideOf(d) : pedalOf(d));
  }
  note(d, t, gait);
  go(d, wx, wy, w, a.speed * 0.9, dt);
}

// Whether a receiver is still climbing on his stem or up the field.
export const climbing = (r) => r.status === "route" && r.vy > 2.5 && Math.abs(r.vx) < r.vy * 0.9;

// An underneath man on a receiver who is still climbing: he gains his depth
// on the inside hip and carries him as far as `most`.
export function carryStep(state, d, r, tx, floor, most, over, dt) {
  const U = COVER.under;
  const L = d.legs;
  if (L.room) unstep(d);
  const a = d.attrs;
  const t = state.t;
  const p = ahead(state, r, U.lead, U.see);
  let ty = clamp(r.y + over, floor, most);
  tx = clamp(tx, 1, FIELD_W - 1);
  if (state.solid) {
    const q = spotFor(state, d, JOB.carry, r, tx, ty);
    tx = q.x;
    over += q.y - ty;
    ty = q.y;
  }
  const ex = tx - d.x;
  const top = paceWith(d, U.run, hypot(r.vx, r.vy));
  const cx = Math.min(Math.abs(ex) * U.gain, Math.sqrt(a.decel * 1.1 * Math.abs(ex))) * Math.sign(ex);
  let wx = p.vx + cx;
  let wy;
  if (r.y + over >= most) wy = Math.max(0, Math.min((most - d.y) * U.gain, Math.sqrt(a.decel * Math.max(0, most - d.y))));
  else {
    const lose = lost(d, r, d.vy, Math.max(p.vy, r.vy)) * U.keep;
    wy = Math.max(p.vy, r.vy) + (r.y + over + lose - d.y) * U.gain;
    if (wy < 0) wy = 0;
    if (d.y < floor) wy = Math.max(wy, Math.min(U.drop, (floor - d.y) * 1.6 + 0.8));
    wy = Math.min(wy, Math.sqrt(2 * a.decel * 0.8 * Math.max(0, most - d.y)) + 0.5);
  }
  let w = hypot(wx, wy);
  if (w > top) {
    wx *= top / w;
    wy *= top / w;
    w = top;
  }
  L.x = tx;
  L.y = ty;
  L.t = t;
  L.vx = p.vx;
  L.vy = p.vy;
  const cush = d.y - r.y;
  const early = d.cover.openT === null && t < L.at && cush > U.turn;
  if (!L.open && !early && ((cush < U.turn && r.y + over < most) || w > pedalOf(d) * 1.2)) openHips(d, t);
  else if (L.open && t - L.hips > COVER.hold && w < 2.5 && speedOf(d) < 3) L.open = false;
  if (L.open) d.faceTarget = null;
  else square(d, lerp(state.qb.x, r.x, 0.5), 0.5);
  if (w < 0.3) {
    note(d, t, "still");
    brake(d, dt, COVER.brake);
    return;
  }
  let gait = "run";
  if (!L.open && wy / w > -0.5) {
    L.side = L.side ? wy / w < 0.45 : wy / w < 0.25;
    gait = L.side ? "shuffle" : "pedal";
    w = Math.min(w, L.side ? sideOf(d) : pedalOf(d));
  }
  note(d, t, gait);
  go(d, wx, wy, w, a.speed * 0.9, dt);
}

// The climbing receiver a deep defender is most worried about.
function threat(state, d) {
  const L = d.legs;
  let best = L.on ? state.byId[L.on] : null;
  if (d.ai.deepId && state.byId[d.ai.deepId]) best = state.byId[d.ai.deepId];
  if (best && best.vy > 3 && Math.abs(best.vx) < best.vy && Math.abs(best.x - d.x) < 10) return best;
  best = null;
  for (const r of state.receivers) {
    if (r.vy < 3.5 || Math.abs(r.vx) > r.vy || Math.abs(r.x - d.x) > 8) continue;
    if (!best || r.y > best.y) best = r;
  }
  return best;
}

// One step toward the spot (tx, ty). `opts` as coverage.js gives steer.
export function coverSteer(state, d, tx, ty, dt, opts) {
  if (d.down > 0) return steer(d, tx, ty, dt, opts);
  const a = d.attrs;
  const L = d.legs;
  const t = state.t;
  if (L.room) unstep(d);
  // The spot's own motion.
  const gapT = t - L.t;
  const mx = tx - L.x;
  const my = ty - L.y;
  if (gapT <= 0 || gapT > 0.1 || hypot(mx, my) > COVER.jump || (opts && opts.still)) {
    L.vx = 0;
    L.vy = 0;
  } else {
    L.vx += (mx / gapT - L.vx) * COVER.ease;
    L.vy += (my / gapT - L.vy) * COVER.ease;
  }
  L.x = tx;
  L.y = ty;
  L.t = t;
  if (state.solid && !(opts && opts.own)) {
    const q = spotTagged(state, d, tx, ty);
    tx = q.x;
    ty = q.y;
  }
  const sv = hypot(L.vx, L.vy);
  const ex = tx - d.x;
  const ey = ty - d.y;
  const e = hypot(ex, ey);
  const frac = (opts && opts.speedFrac) ?? 1;
  const through = !!opts && opts.arrive === false;
  const dec = a.decel * COVER.brake;
  let top = a.speed * frac * COVER.pace;
  if (sv > 2) {
    if (e > COVER.behind) top = Math.max(top, a.speed * COVER.chase);
    top = Math.max(top, Math.min(a.speed * COVER.chase, sv + 0.8));
  } else if (!through && e < COVER.dropFar) top = Math.min(top, a.speed * COVER.drop);
  // Closing on the spot, never faster than he can stop in.
  let c = Math.min(e * COVER.gain, Math.sqrt(2 * dec * 0.8 * e));
  if (through && sv < 2) c = Math.max(c, Math.min(top, e * 4));
  if (e < 0.15 && sv < 0.5) c = 0;
  let wx = L.vx * COVER.follow + (e > 1e-6 ? (ex / e) * c : 0);
  let wy = L.vy * COVER.follow + (e > 1e-6 ? (ey / e) * c : 0);

  const held = state.ball.state === "held" && !state.scramble;
  const busy = (d.ai.runFit && t < d.ai.runFit.until) || (d.ai.held && t < d.ai.held.until) || !!d.ai.jumped || !!d.ai.jump;

  // Bail: open at once, chest inside, crossover down the field.
  if (L.bail && !busy) {
    const B = COVER.bail;
    const r = L.on ? state.byId[L.on] : null;
    const cush = r ? d.y - r.y : 9;
    const fromOff = L.at > 0;
    if (t >= L.at) {
      if (!L.open) openHips(d, t);
      const end = L.at + (fromOff ? 1.1 : B.until);
      const level = r && t > 0.9 && cush < B.commit && r.vy > 3;
      if (t > end || level || !held) {
        L.bail = false;
        L.hips = t;
        if (!level && (!r || r.vy < 3)) L.open = false;
      } else {
        const vy = t < L.go ? 0.8 : fromOff ? B.offSpeed : B.speed;
        const vx = clamp(wx, -1.8, 1.8);
        d.faceTarget = { x: d.x + L.inside * 8, y: d.y + 1.5 };
        note(d, t, "shuffle");
        go(d, vx, vy, hypot(vx, vy), a.speed * 0.9, dt);
        return;
      }
    }
  }

  // An ordinary drop: hips stay square for its first stretch.
  let keep = false;
  let turn = false;
  if (!L.own && !L.open && d.cover.openT === null && held && !busy) {
    const r = L.deep ? threat(state, d) : null;
    const cush = r ? d.y - r.y : 99;
    if (t < L.at && cush > (L.deep ? 3 : 0)) {
      keep = true;
      // A carry that has fallen well behind can't wait.
      if (!L.deep && t > COVER.zone.carry && e > 7 && sv > 3) keep = false;
    } else if (L.deep && r && (cush < L.flip + 3.5 || ey > 2) && t < L.at + 1.5) turn = true;
    if (keep) {
      if (t < L.go) {
        wx = 0;
        wy = 0;
      } else if (L.deep && d.pos === "CB") {
        // A purposeful pedal from the first step.
        const v = pedalOf(d);
        if (ey > 1 || (r && cush < 9)) {
          wy = v;
          wx = clamp(wx, -1.8, 1.8);
        }
      }
    }
    if (turn) {
      openHips(d, t);
      if (r) wy = Math.max(wy, Math.min(a.speed * COVER.chase, r.vy + 0.5));
    }
  }

  let w = hypot(wx, wy);
  if (w > top && !keep) {
    wx *= top / w;
    wy *= top / w;
    w = top;
  }
  if (w < 0.25) {
    if (L.open && speedOf(d) < 1.5 && t - L.hips > COVER.hold) L.open = false;
    if (L.open) d.faceTarget = null;
    else if (keep) square(d, state.qb.x, 0.35);
    note(d, t, "still");
    brake(d, dt, COVER.brake);
    return;
  }
  const ux = wx / w;
  const uy = wy / w;
  // Hips: square to what he watches while his feet can keep up.
  let gait = "run";
  if (keep) {
    const look = d.faceTarget ? d.faceTarget.x : state.qb.x;
    square(d, look, 0.35);
  }
  if (d.faceTarget) {
    const fx = d.faceTarget.x - d.x;
    const fy = d.faceTarget.y - d.y;
    const fl = hypot(fx, fy) || 1;
    const k = (fx * ux + fy * uy) / fl;
    // (A margin, so a diagonal doesn't flicker between the two.)
    const side = L.side ? k > -0.45 : k > -0.25;
    const cap = k > 0.5 ? Infinity : side ? sideOf(d) : pedalOf(d);
    if (L.open) {
      const sp = speedOf(d);
      const settled = cap === Infinity ? sp < 3 || uy < -0.5 : w < cap * COVER.shut && sp < cap;
      if (t - L.hips > COVER.hold && settled) {
        L.open = false;
        L.ask = 0;
      }
    } else if (!keep && w > cap * COVER.open) {
      L.ask += dt;
      if (L.ask > COVER.openFor && t - L.hips > COVER.hold * 0.5) openHips(d, t);
    } else L.ask = Math.max(0, L.ask - dt);
    if (L.open) d.faceTarget = null;
    else if (cap !== Infinity) {
      L.side = side;
      gait = side ? "shuffle" : "pedal";
      w = Math.min(w, cap);
    }
  } else if (!L.open && w > 3) {
    // Asked to run: it is a hip turn only when he turns away from the backfield.
    if (uy > -0.2) openHips(d, t);
    else {
      L.open = true;
      L.hips = t;
    }
  }
  note(d, t, gait);
  go(d, ux, uy, w, Math.min(top, a.speed * 0.9), dt);
}

// Seconds a ball thrown to `p` now would be in the air.
const flight = (state, p) => fitTime(hypot(p.x - state.qb.x, p.y - state.qb.y)) / (state.knobs.arm || 1);

// The path a route is about to run, sampled every PATH_STEP seconds.
const PATH_STEP = 0.1;
const PATH_N = 36;
function pathOf(state, r) {
  const xs = [];
  const ys = [];
  const runs = r.route && r.route.run && r.status === "route" && !state.scramble;
  for (let i = 0; i <= PATH_N; i++) {
    const T = i * PATH_STEP;
    const q = runs ? routeAhead(state, r, T) : { x: r.x + r.vx * T, y: r.y + r.vy * T };
    xs.push(q.x);
    ys.push(q.y);
  }
  return { t: state.t, xs, ys };
}
function pathAt(P, t) {
  const f = clamp((t - P.t) / PATH_STEP, 0, PATH_N - 1e-6);
  const i = Math.floor(f);
  const u = f - i;
  const dx = P.xs[i + 1] - P.xs[i];
  const dy = P.ys[i + 1] - P.ys[i];
  return { x: P.xs[i] + dx * u, y: P.ys[i] + dy * u, vx: dx / PATH_STEP, vy: dy / PATH_STEP };
}

// Until when a committed safety stays on his route: past the last beat when
// the route itself breaks late.
export function biteUntil(state, r) {
  const B = COVER.bite;
  const b = r.breaks && r.breaks[0];
  return b ? Math.max(state.lastBeat, Math.min(state.lastBeat + B.most, b.t + B.after)) : state.lastBeat;
}

const SET = { speed: 0, vEnd: 0, drive: 1, brake: 0.9, turn: 1, free: true };

// The jump: he drives on the place a ball to that route will be caught,
// sets a step behind it with his eyes on the quarterback, and runs with the
// receiver.
export function biteStep(state, d, r, dt) {
  const B = COVER.bite;
  const L = d.legs;
  if (L.room) unstep(d);
  const a = d.attrs;
  const t = state.t;
  const b = r.breaks && r.breaks[0];
  const top = paceWith(d, B.pace, hypot(r.vx, r.vy));
  if (!L.path || t - L.path.t > B.reread) L.path = pathOf(state, r);
  const P = L.path;
  const air = flight(state, pathAt(P, Math.max(t, b ? b.t : t) + 0.9));
  const soon = t + air * B.lead;
  if (L.meet == null) {
    // Where he means to meet it, chosen as he commits: the first place past
    // the break that he can reach. A route coming at him he meets nearer his
    // own side, so that he can turn and run with it.
    const first = Math.max(t, b ? b.t : t) + air * B.lead;
    let m = first;
    // A route still at speed past the break can't be met from a stand. He
    // meets it further along, with room to get up to speed.
    const q0 = pathAt(P, first + 0.3);
    L.fast = hypot(q0.vx, q0.vy) > B.fast;
    const into0 = L.fast ? B.fastInto : B.into;
    const later = L.fast ? clamp(state.lastBeat + air * B.lead + B.fastBy - first, B.later, B.fastLater) : B.later;
    for (let k = 0; k < (L.fast ? 18 : 12); k++) {
      const q = pathAt(P, m);
      const dist = hypot(q.x - d.x, q.y - d.y) || 1e-6;
      const v = (d.vx * (q.x - d.x) + d.vy * (q.y - d.y)) / dist;
      const into = -((q.x - d.x) * q.vx + (q.y - d.y) * q.vy) / (hypot(q.vx, q.vy) || 1);
      if ((into <= into0 || m >= first + later) && closeTime(d, dist, v, top) + B.slack <= m - t) break;
      m += 0.1;
    }
    L.meet = m;
    if (L.fast) {
      const q = pathAt(P, m);
      const qv = hypot(q.vx, q.vy) || 1;
      const along = ((q.x - d.x) * q.vx + (q.y - d.y) * q.vy) / qv;
      // No further back for it than `fastBack` yards against the route.
      const room = Math.max(0, along + B.fastBack);
      L.roll = clamp(Math.sqrt((2 * room) / B.push), Math.min(B.roll, qv / B.push), B.fastRoll);
    }
  }
  const p = pathAt(P, Math.max(soon, L.meet));
  const sp = hypot(p.vx, p.vy);
  const ux = sp > 0.5 ? p.vx / sp : 0;
  const uy = sp > 0.5 ? p.vy / sp : 0;
  // He gathers speed over the last `roll` seconds before the ball gets there.
  const roll = L.fast ? L.roll : Math.min(B.roll, sp / B.push);
  const early = Math.max(0, L.meet - soon);
  const going = roll - early;
  const lag = early <= 0 ? 0 : 0.5 * B.push * (roll * roll - (going > 0 ? going * going : 0));
  let tx = clamp(p.x - ux * lag, 1.5, FIELD_W - 1.5);
  let ty = Math.max(state.los + 6, p.y - uy * lag);
  if (state.solid) {
    const q = spotFor(state, d, JOB.bite, r, tx, ty);
    tx = q.x;
    ty = q.y;
  }
  const ex = tx - d.x;
  const ey = ty - d.y;
  const e = hypot(ex, ey);
  L.t = -1;
  L.x = tx;
  L.y = ty;
  const qx = state.qb.x - d.x;
  const qy = state.qb.y - d.y;
  let wx;
  let wy;
  if (going <= 0) {
    // There in time to set, without charging past it.
    const need = e / Math.max(0.3, -going);
    SET.speed = clamp(need * B.hurry, 3, top);
    d.faceTarget = { x: state.qb.x, y: state.qb.y };
    L.look = true;
    note(d, t, speedOf(d) < 0.7 && e < 1 ? "still" : "run");
    steer(d, tx, ty, dt, SET);
    return;
  }
  const k0 = early > 0 ? clamp((B.push * going) / (sp || 1), 0, 1) : 1;
  const past = -(ex * ux + ey * uy);
  if (past > 0.5 && sp > 2) {
    // Ahead of it: onto the route's line, and let it come to him.
    const along = Math.max(0, sp * k0 - past * 1.5);
    wx = ux * along + (ex + ux * past) * B.gain;
    wy = uy * along + (ey + uy * past) * B.gain;
  } else {
    const c = Math.min(e * B.gain, Math.sqrt(2 * a.decel * e) + 1);
    wx = p.vx * k0 + (e > 1e-6 ? (ex / e) * c : 0);
    wy = p.vy * k0 + (e > 1e-6 ? (ey / e) * c : 0);
  }
  const w = hypot(wx, wy);
  if (w < 0.3) {
    d.faceTarget = { x: state.qb.x, y: state.qb.y };
    note(d, t, "still");
    brake(d, dt, COVER.brake);
    return;
  }
  // Eyes on the quarterback while he comes downhill or across in front.
  const k = (qx * wx + qy * wy) / ((hypot(qx, qy) || 1) * w);
  L.look = L.look ? k > B.look || w < 4.5 : k > B.look + 0.2 || w < 3.2;
  if (L.look) d.faceTarget = { x: state.qb.x, y: state.qb.y };
  else {
    d.faceTarget = null;
    if (wy / w > -0.2 && w > 3) openHips(d, t);
  }
  note(d, t, L.look && k <= 0.3 ? "shuffle" : "run");
  go(d, wx, wy, Math.min(w, top), top, dt);
}

const BALL = { speed: 0, vEnd: 0, drive: 1, brake: 1, turn: 0.8, free: true };
const STRIDE = { speed: 0, cruise: 0, drive: 1, brake: 0.8, turn: 0.9, free: true, planned: true };
// A ball led out in front of a running receiver is taken in stride, and a
// defender running that way with him runs through the spot too.
function inStride(state, d, tx, ty, remain, dt) {
  const b = state.ball;
  const r = b.targetId && state.byId ? state.byId[b.targetId] : null;
  if (!r || ty - state.los < COVER.strideFrom) return false;
  const vr = hypot(r.vx, r.vy);
  const v = hypot(d.vx, d.vy);
  if (vr < COVER.stride || v < COVER.stride * 0.75) return false;
  const rx = tx - r.x;
  const ry = ty - r.y;
  const rl = hypot(rx, ry);
  if (rl > 1 && (rx * r.vx + ry * r.vy) / (rl * vr) < COVER.strideCos) return false;
  // He plays it from his own side of the receiver's line: shoulder to
  // shoulder on a long ball, a step wider on a shorter one.
  const off = ((d.x - tx) * r.vy - (d.y - ty) * r.vx) / vr;
  const pc = d.ai && d.ai.pc && d.ai.pc.off !== null && d.ai.pc.on === b.targetId ? d.ai.pc : null;
  const room = pc ? pc.off : lerp(COVER.strideMid, COVER.strideOff, clamp((ty - state.los - COVER.strideFrom) / (COVER.strideDeep - COVER.strideFrom), 0, 1));
  const side = (Math.abs(off) > 0.05 ? Math.sign(off) : d.legs.inside || 1) * Math.max(0, room + (d.legs.slack || 0) * COVER.strideVary);
  const dx = tx + (r.vy / vr) * side - d.x;
  const dy = ty - (r.vx / vr) * side - d.y;
  const dist = hypot(dx, dy);
  if (dist < 0.3) return false;
  const ux = dx / dist;
  const uy = dy / dist;
  if ((ux * r.vx + uy * r.vy) / vr < COVER.strideCos || (ux * d.vx + uy * d.vy) / v < COVER.strideCos) return false;
  const need = dist / remain;
  const top = Math.max(d.attrs.speed * COVER.ballPace, Math.min(d.attrs.speed * COVER.ballMost, vr + COVER.spare));
  // Close in, the line to the spot swings wide for a small miss.
  const k = clamp(dist / 2, 0, 1);
  STRIDE.speed = clamp(v + (need - v) * COVER.strideGain, Math.min(v, vr) * 0.6, top);
  STRIDE.cruise = top;
  moveDir(d, lerp(d.vx / v, ux, k), lerp(d.vy / v, uy, k), 1, dt, STRIDE);
  return true;
}

// Seconds after the release that `d` breaks on a ball coming down at `y`
// for receiver `id`, given `react`, his delay on any other throw. Underneath,
// with the passer in front of him, he starts on the throwing motion.
export function shortReact(state, d, y, id, react) {
  if (d.ai && d.ai.pc) react = Math.max(0.1, react + (d.ai.pc.on === id ? d.ai.pc.wait : d.ai.pc.waitElse));
  const S = COVER.short;
  const k = clamp((S.to + S.fade - (y - state.los)) / S.fade, 0, 1);
  if (k <= 0 || !id || !d.legs || !d.legs.reads || state.screen) return react;
  const own = d.ai.ballReact;
  const late = d.vy > S.away ? react - own : 0;
  return lerp(react, own * S.react + late, k);
}

// The same for the ball in the air, settled as it leaves the hand.
export function readReact(state, d, react) {
  const L = d.legs;
  if (L.read === null) {
    const r = shortReact(state, d, state.ball.target.y, state.ball.targetId, react);
    if (r === react) return react;
    L.read = r;
  }
  return L.read;
}

// Breaking on a ball in the air: he comes through the catch point.
export function ballSteer(state, d, tx, ty, dt, opts) {
  const a = d.attrs;
  const b = state.ball;
  const L = d.legs;
  L.t = -1;
  L.sq = false;
  L.bail = false;
  if (state.solid) {
    unstep(d);
    spotHeld(state, d, JOB.ball, null, tx, ty);
  }
  note(d, state.t, "run", true);
  BALL.speed = a.speed * Math.min(COVER.ballPace, (opts && opts.speedFrac) ?? 1);
  if (opts && opts.arrive === false) {
    BALL.vEnd = BALL.speed = Math.min(BALL.speed, a.speed * COVER.pace);
  } else {
    const remain = Math.max(0.05, b.T - (state.t - b.releaseT));
    const need = hypot(tx - d.x, ty - d.y) / remain;
    BALL.vEnd = clamp(need, 1.5, COVER.ballEnd);
    BALL.speed = Math.min(BALL.speed, Math.max(need * 1.3, 3));
    if (inStride(state, d, tx, ty, remain, dt)) return;
    if (state.solid) {
      const q = chaseAim(state, d, tx, ty, remain, a.speed * COVER.ballPace);
      tx = q.x;
      ty = q.y;
    }
  }
  steer(d, tx, ty, dt, BALL);
}

// Turns his body for this step, after coverage has moved him. His hips and
// what he watches (d.faceTarget) stay as they are. Drifting with his hips
// open he holds his facing, and a wide turn soon after another goes back the
// way he came, so he never winds all the way round.
export function coverFace(state, d, dt) {
  const L = d.legs;
  if (!L || d.attrs.body !== 2 || d.down > 0 || state.drop.run) return;
  const F = COVER.face;
  let target = null;
  if (d.faceTarget) target = atan2(d.faceTarget.y - (d.y + d.vy * dt), d.faceTarget.x - (d.x + d.vx * dt));
  if (target !== null) target = spaceFace(state, d, target, dt);
  else if (speedOf(d) > F.drift) target = atan2(d.vy, d.vx);
  let turn = 0;
  L.face = d.facing;
  if (target !== null) {
    let diff = angleDiff(d.facing, target);
    const other = diff - Math.sign(diff) * 2 * Math.PI;
    if (Math.abs(other) < F.unwind && Math.abs(L.wound + other) + F.sure < Math.abs(L.wound + diff)) diff = other;
    const most = F.rate * dt;
    turn = clamp(diff, -most, most);
    L.face = turn === diff ? target : d.facing + turn;
  }
  L.wound += turn - (L.wound * dt) / F.forget;
}
