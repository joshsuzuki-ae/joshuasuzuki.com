import { biteRead } from "./play-action.js";
import { fakeCover } from "./play-action-cover.js";
import { clamp, lerp } from "./geom.js";
import { FIELD_WIDTH as FIELD_W } from "./field.js";
import { steer as rawSteer, delayedState } from "./players.js";
import { hypot, atan2, sin, cos } from "./math.js";
import { coverSteer, ballSteer, squareStep, manStep, biteStep, biteUntil, deepStep, carryStep, climbing as climbs, ahead, COVER } from "./cover-move.js";
import { readReact, coverFace } from "./cover-move.js";
import { SHIFT } from "./play-clock.js";
import { isDrag, dropback } from "./cover-move.js";
import { spotIs, untag, hipSide, spareZone, handsOn, jamming, cutDue, jamOf, holdInside, JOB, SPACE } from "./cover-space.js";
import { cutStep, cutChance } from "./cover-move.js";

const EDGE_PAD = 0.6;
const EDGE_FLOOR = 0.35;
const EDGE_BACK = 3; // yd/s a defender found outside the floor walks back in, once the QB is steered
let guarded = false; // whether the snap being stepped has state.free; set on entry below
let snapNow = null; // the snap being stepped, for the measured legs (cover-move.js)
let onBall = false;

// Keep every coverage defender in bounds without altering normal sideline play.
function steer(d, tx, ty, dt, opts) {
  let x = clamp(tx, EDGE_PAD, FIELD_W - EDGE_PAD);
  const stop = (d.vx * d.vx) / (2 * Math.max(1, d.attrs.decel));
  const nearL = d.vx < -0.5 && d.x - stop < 0.25;
  const nearR = d.vx > 0.5 && d.x + stop > FIELD_W - 0.25;
  if (nearL) {
    x = Math.max(x, 1.2);
    opts = opts ? { ...opts, arrive: true } : { arrive: true };
  } else if (nearR) {
    x = Math.min(x, FIELD_W - 1.2);
    opts = opts ? { ...opts, arrive: true } : { arrive: true };
  }
  if (d.legs && d.attrs.body === 2) (onBall ? ballSteer : coverSteer)(snapNow, d, x, ty, dt, opts);
  else rawSteer(d, x, ty, dt, opts);
  const nextX = d.x + d.vx * dt;
  if (guarded && (d.x < EDGE_FLOOR || d.x > FIELD_W - EDGE_FLOOR)) {
    // Already outside: closing that gap in one step would launch him.
    if (d.x < EDGE_FLOOR) d.vx = Math.max(d.vx, Math.min(EDGE_BACK, (EDGE_FLOOR - d.x) / dt));
    else d.vx = Math.min(d.vx, Math.max(-EDGE_BACK, (FIELD_W - EDGE_FLOOR - d.x) / dt));
    return;
  }
  if (nextX < EDGE_FLOOR && d.vx < 0) d.vx = Math.max(0, (EDGE_FLOOR - d.x) / dt);
  else if (nextX > FIELD_W - EDGE_FLOOR && d.vx > 0) d.vx = Math.min(0, (FIELD_W - EDGE_FLOOR - d.x) / dt);
}

function inZone(z, los, x, y, pad = 0) {
  const d = y - los;
  return x >= z.x0 - pad && x <= z.x1 + pad && d >= z.d0 - pad && d <= z.d1 + pad;
}

function project(p, t) {
  return { x: p.x + p.vx * t, y: p.y + p.vy * t };
}

// On the measured legs a ball is in the air for less time and a defender
// takes longer to get going, so deep men read a vertical sooner.
const measured = (state) => state.physics === 2;
function readAhead(state, r) {
  if (!measured(state)) return project(r, 1);
  // (A receiver still gathering speed on his stem.)
  if (r.vy > 3 && Math.abs(r.vx) < r.vy * 0.6 && r.y > state.los + COVER.deep.from) {
    const p = { x: r.x + r.vx, y: r.y + Math.max(r.vy, 7) * COVER.deep.read };
    // Only a climber who is still gathering speed, and only to call him deep.
    if (p.y - state.los >= COVER.deep.vertical && !slowing(state, r)) return p;
  }
  return project(r, 1);
}
function slowing(state, r) {
  const was = delayedState(r, state.t, 0.25);
  return hypot(r.vx, r.vy) < hypot(was.vx, was.vy) - 0.3;
}

// How hard this defender bites on the QB's eyes this tick (0..1).
function eyePull(state, d) {
  const eyes = state.qbEyes;
  if (!eyes || state.ball.state !== "held") return null;
  const k = state.knobs.eyeBite * (0.6 + Math.min(eyes.stare, 1.2));
  return { x: eyes.x, y: eyes.y, k: clamp(k * d.ai.eyeTrust, 0, 0.85) };
}

const MAX_ADD_ONS = 2; // defenders a snap who rush because their man stayed in

// Adding on is worth it only if it gives the rush one more man than the
// protection has blockers. Against eight blocking a four-man rush it can't,
// so he stays in coverage (a rat in the hole or a robber) instead.
function freesARusher(state) {
  let blockers = 0;
  for (const p of state.offense) if (p.pos === "OL" || p.status === "blocking") blockers++;
  let rushers = 0;
  for (const d of state.defense) if ((d.rush && d.rush.phase !== "dropped") || d.ai.rushConvert) rushers++;
  return rushers + 1 > blockers;
}

const TRAIL_UNDERCUT = 0.45; // seconds ahead of an in-breaker a trail man drives to
const TRAIL_FLOOR = 1.2; // yards past the line a trail man holds until his man gets there

function manCover(state, d, dt, a = d.ai.assign) {
  const r = state.byId[a.targetId];
  if (!r) return zoneCover(state, d, dt, spareZone(state, d));
  const los = state.los;
  const qb = state.qb;
  // Scramble drill: man defenders stay with their man but peel toward the QB
  // about half a second after he leaves the pocket.
  if (state.scramble && state.t - state.scramble.t0 > 0.5 && r.y - los < 6 && hypot(qb.x - d.x, qb.y - d.y) < 9) {
    d.faceTarget = null;
    steer(d, qb.x, qb.y, dt, { arrive: false });
    return;
  }
  // Cushion is measured from the line for a man who starts behind it (a back),
  // or the defender drops to stay eight yards on top of a back in the backfield.
  if (a.cushion0 === undefined) a.cushion0 = Math.max(0, d.y - Math.max(r.y, los));
  // His man stayed in to block. A linebacker on him adds on to the rush, at
  // most two of them a snap, when that makes a rusher the protection can't
  // block; anyone else (a safety or corner on a tight end, a third linebacker,
  // or a linebacker whose add-on buys nothing) holds his man until he has seen
  // him block (through the fake plus his read, or a read after the snap with
  // no fake), then drops to help from where he stands and picks his man back
  // up if he releases.
  if (r.status === "blocking") {
    if (a.addOn === undefined) {
      a.addOn = !!a.hug && d.pos === "LB" && (state.addOns || 0) < MAX_ADD_ONS && freesARusher(state);
      if (a.addOn) state.addOns = (state.addOns || 0) + 1;
    }
    if (!a.addOn) {
      if (state.t < blockReadAt(state, d)) {
        d.faceTarget = { x: qb.x, y: qb.y };
        // A safety over a backfield blocker who did not bite on a fake eases
        // a step off the box while still holding his man through the read.
        const cushion = d.pos === "S" && !d.ai.paBite && r.y < los - 1 && state.t >= 0.35
          ? Math.max(a.cushion0, 6.5) : a.cushion0;
        const holdY = Math.max(los + 2, Math.max(r.y, los) + Math.max(2, Math.min(cushion, 7)));
        const holdX = clamp(r.x + (r.x < state.ballX ? 0.9 : -0.9), 0.8, FIELD_W - 0.8);
        steer(d, holdX, holdY, dt, { speedFrac: 0.45 });
        return;
      }
      if (!r.route || !r.route.check) {
        const rob = blockDropHelp(state, d, dt);
        if (rob) return;
      }
      return zoneCover(state, d, dt, spareZone(state, d), true);
    }
    if (d.ai.paBite && state.t < d.ai.addOnAt) {
      d.faceTarget = { x: qb.x, y: qb.y };
      steer(d, d.x, d.ai.biteY, dt, { speedFrac: 0.5 });
      return;
    }
    d.ai.rushConvert = true;
    return;
  }
  // On the measured legs his technique carries him until he opens his hips,
  // and from there he plays his man in phase.
  if (d.legs && d.attrs.body === 2 && a === d.ai.assign && !state.scramble) {
    if (!squareStep(state, d, r, dt)) manStep(state, d, r, dt, !!a.trail);
    return;
  }
  if (state.solid) spotIs(state, d, a === d.ai.assign ? JOB.man : JOB.help, r);
  const seen = delayedState(r, state.t, d.ai.react);
  const insideSign = r.x < state.ballX ? 1 : -1;
  const settled = r.status === "settled" || !!(r.route && r.route.sideline && r.route.sideline.phase === "back");
  const lead = settled ? 0 : 0.25;
  const vertical = seen.vy > 3.2 && Math.abs(seen.vx) < seen.vy * 0.8;
  const gained = Math.max(0, r.y - r.home.y);
  const trail = a.trail || a.press;
  let tx = seen.x + seen.vx * lead + insideSign * (trail ? 0.55 : 0.8);
  let ty;
  const seenSpeed = hypot(seen.vx, seen.vy);
  if (!trail && gained < 2.5 && seenSpeed < 3.2) {
    // Read step: hold the cushion and leverage until the release declares.
    // He holds his spot while a man comes straight at him, never stepping
    // toward him; to anything else he plays off what he sees.
    ty = r.y + Math.max(1.5, a.cushion0 - gained);
    if (seen.vy > 1 && seen.vy > 2 * Math.abs(seen.vx)) ty = Math.max(ty, d.y);
    d.faceTarget = { x: qb.x, y: qb.y };
    steer(d, clamp(seen.x + insideSign * 0.9, 0.8, FIELD_W - 0.8), ty, dt, { speedFrac: 0.6 });
    return;
  }
  // (Trail technique as a coverage's own man call, not a help man trailing.)
  const ownTrail = a.trail && a === d.ai.assign;
  const inBreak = ownTrail && seen.vx * insideSign > 2.5 && seen.vx * insideSign > 0.45 * seen.vy;
  if (inBreak) {
    // Trail technique on an in-breaker: he is on the inside hip and drives
    // under the break, into the throw's path.
    tx = seen.x + seen.vx * TRAIL_UNDERCUT + insideSign * 0.6;
    ty = Math.max(los + 1, seen.y + seen.vy * TRAIL_UNDERCUT - 0.9);
    d.faceTarget = null;
  } else if (vertical) {
    // On a vertical stem: off-man keeps a shrinking cushion on top; press and
    // trail technique ride the hip.
    const cushion = trail ? -0.4 : Math.max(1.1, a.cushion0 - gained * 0.6);
    ty = r.y + cushion;
    // Off him, he gives ground as the man comes on: never planted on a
    // vertical stem.
    if (!trail) ty = Math.max(ty, d.y + seen.vy * lead);
    const flip = d.legs && d.attrs.body === 2 ? cushion < COVER.flip || r.y > d.y - COVER.flip - 1 : cushion < 3 || r.y > d.y - 4;
    d.faceTarget = flip ? null : { x: qb.x, y: qb.y };
    if (!flip) tx = seen.x + insideSign * 0.9;
  } else {
    // Break or settle: drive on what he saw a reaction-time ago.
    ty = seen.y + seen.vy * lead + (trail ? -0.4 : 0.3);
    d.faceTarget = null;
  }
  // A press man stays on top of him through the release instead of chasing
  // him back to the line, and runs with him while he is still on top.
  if (a.press && (gained < PRESS_RELEASE || (vertical && d.y > r.y))) ty = Math.max(ty, r.y + PRESS_ON_TOP, d.y + Math.max(0, seen.vy) * lead);
  // A trail man doesn't come back to the line for a man who started off it.
  if (ownTrail) ty = Math.max(ty, los + TRAIL_FLOOR);
  steer(d, clamp(tx, 0.8, FIELD_W - 0.8), ty, dt, { arrive: settled });
}

// Yards a pressed receiver gains before the press man is off the release,
// and how far on top of him he stays through it.
const PRESS_RELEASE = 3;
const PRESS_ON_TOP = 0.6;

// Third or fourth and a few: an underneath zone defender doesn't just wall a
// crosser in front of the sticks, he cuts him. The first defender the crosser
// runs at takes him: he steps into his path, gets his hands on him inside the
// five yards where that's legal, and carries him across the field. What it
// costs the defense is the zone that man left.
const CUT_REACH = 4; // yards: how close a crosser comes before the defender takes him
const CONTACT_REACH = 1.8; // yards: close enough to get hands on him
const CONTACT_DEPTH = 5; // yards past the line where contact is legal
const CONTACT_SPEED = 0.45; // the share of his speed a receiver keeps while he fights through it
const CONTACT_TIME = 0.6; // seconds a defender can hold him up

export function shortYardage(state) {
  return state.down >= 3 && state.togo <= 4;
}

// A crosser in front of the sticks, running flat across the field.
function crossing(state, r) {
  if (!r.crosser || r.status === "blocking") return false;
  const depth = r.y - state.los;
  return depth >= 0.5 && depth <= state.togo + 3 && Math.abs(r.vx) >= 4 && Math.abs(r.vx) >= 1.5 * Math.abs(r.vy);
}

function cutCrosser(state, d, dt) {
  let cut = d.ai.cut;
  const solid = !!state.solid && jamming(state, d);
  if (!cut && solid) {
    // He takes the crosser he can get into the path of.
    if (state.ball.state !== "held" || state.t < SPACE.jam.read) return false;
    if (!cutDue(state)) return false;
    let best = null;
    let soon = 9;
    for (const r of state.receivers) {
      if (!r.crosser || r.cutBy) continue;
      const T = cutChance(state, d, r);
      if (T >= 0 && T < soon) {
        soon = T;
        best = r;
      }
    }
    if (!best) return false;
    best.cutBy = d.id;
    cut = d.ai.cut = { targetId: best.id, trail: true, collided: false };
    jamOf(state, d, d.legs.room);
  } else if (!cut) {
    if (state.ball.state !== "held") return false;
    let best = null;
    let bestD = CUT_REACH;
    for (const r of state.receivers) {
      if (r.cutBy || !crossing(state, r)) continue;
      // He has to be in front of where the crosser is going, not chasing him.
      // On the measured legs he needs room in front to get there and turn.
      const ahead = (d.x - r.x) * Math.sign(r.vx);
      const dist = hypot(d.x - r.x, d.y - r.y);
      if (ahead > (measured(state) ? 1.5 : -1) && dist < bestD) {
        bestD = dist;
        best = r;
      }
    }
    if (!best) return false;
    best.cutBy = d.id;
    cut = d.ai.cut = { targetId: best.id, trail: true, collided: false };
  }
  const r = state.byId[cut.targetId];
  if (solid) {
    // Hands on at body distance, and only while he can get there.
    if (!cut.collided && !cut.quit && r.y - state.los <= CONTACT_DEPTH && state.ball.state === "held") {
      if (hypot(d.x - r.x, d.y - r.y) < handsOn(d, r)) {
        cut.collided = true;
        r.contact = { by: d.id, until: state.t + CONTACT_TIME };
        r.held = CONTACT_SPEED;
      } else if (cutStep(state, d, r, cut, dt)) return true;
      else cut.quit = true;
    }
    if (cut.collided && cutStep(state, d, r, cut, dt)) return true;
    manCover(state, d, dt, cut);
    return true;
  }
  // Contact is legal only until the ball is thrown.
  if (!cut.collided && r.y - state.los <= CONTACT_DEPTH && state.ball.state === "held") {
    if (hypot(d.x - r.x, d.y - r.y) < CONTACT_REACH) {
      // The collision: the crosser has to fight through him.
      cut.collided = true;
      r.contact = { by: d.id, until: state.t + CONTACT_TIME };
      r.held = CONTACT_SPEED;
    } else if ((d.x - r.x) * Math.sign(r.vx) > 0) {
      // Leverage: into the crosser's path, square to him.
      d.faceTarget = { x: r.x, y: r.y };
      steer(d, r.x + r.vx * 0.25, r.y + r.vy * 0.25, dt, { arrive: false });
      return true;
    }
  }
  // The carry: on his hip across the field.
  manCover(state, d, dt, cut);
  return true;
}

// A receiver in a defender's hands gets free when the time is up, when he is
// past the five yards, when the defender has fallen off him, or when the ball
// is thrown (holding on after that is pass interference).
export function contactStep(state, r) {
  const c = r.contact;
  if (!c) return;
  const d = state.byId[c.by];
  if (state.t >= c.until || state.ball.state !== "held" || r.y - state.los > CONTACT_DEPTH + 1 || !d || hypot(d.x - r.x, d.y - r.y) > CONTACT_REACH + 1) {
    r.contact = null;
    r.held = 1;
  }
}

function threatScore(z, los, r, d) {
  const depth = r.y - los;
  if (z.kind === "deep") return depth + (r.vy > 3 ? 6 : 0);
  // Underneath: closer to the defender and in front of him matters most.
  return 20 - hypot(r.x - d.x, r.y - d.y) + (depth > 2 ? 2 : 0);
}

// With everybody kept in to block, the coverage outnumbers the routes by
// this many or more (seven in coverage on two routes), and the spare men find
// work. The deep men stay over the verticals, two on the deepest (a bracket
// on the post), and a spare one over a deep cross coming into his third
// (deepPlan), so nothing gets behind them late in a long down. The underneath men spread over the routes, the fewest helpers
// first, and trail them on the hip (a rat in the hole under the post, a man on
// the crosser all the way across), to HELP_UNDER_MAX. A man defender whose man
// stays in and can't make a free rusher drops to the middle hook and does the
// same. With a third route out (a back checking and releasing) none of this.
const HELP_EXCESS = 5;
const HELP_MAX_ROUTES = 3;
const DEEP_UNDER = 2; // yards under a deep man's landmark depth where a crosser is the underneath men's
const HELP_UNDER_MAX = 22; // yards downfield an underneath helper will sink to
const HELP_DEEP_CUSHION = 3; // yards a deep man keeps over the deepest route
const SHALLOW_OUTLET = new Set(["flat", "arrow", "swing", "checkdown"]);

function threatens(r) {
  return !SHALLOW_OUTLET.has(r.routeKey) && !(r.route && r.route.check);
}

function teamPaBite(state) {
  if (state.teamPaBite === undefined) {
    let m = 0;
    for (const o of state.defense) if (o.ai.paBite > m) m = o.ai.paBite;
    state.teamPaBite = m;
  }
  return state.teamPaBite;
}

// When a convincing play-action fake pulls the second level up on a concept
// attacking behind the linebackers with an underneath in-breaker (e.g. a
// long-fake dig), underneath spare men bite into their normal zone/run-fit
// instead of sitting under the dig; when the fake fails, they rob it.
function fakeBitesUnder(state) {
  if (!state.drop.fake || teamPaBite(state) < 0.65) return false;
  let hasUnderIn = false;
  for (const r of routesOut(state)) {
    if (r.routeKey === "deepCross") return false;
    if (IN_BREAKERS.has(r.routeKey) && !DEEP_ROUTES.has(r.routeKey)) hasUnderIn = true;
  }
  return hasUnderIn;
}

function fakeCleared(state, d, scale = 0.75) {
  if (!state.drop.fake) return true;
  const bite = d && d.ai.paBite > 0 ? biteRead(d, d.ai.paBite) : teamPaBite(state) * scale;
  if (bite <= 0) return state.t >= state.drop.fake + 0.15;
  return state.t >= state.drop.fake + SINK_READS * (0.45 + 1.15 * bite);
}

const BLOCK_READ_BASE = 0.45;
function blockReadAt(state, d) {
  const react = (d && d.ai && d.ai.react) || 0.25;
  if (state.drop.fake) {
    const extra = d && d.ai.paBite > 0 ? d.ai.paBite * 0.35 : 0;
    return state.drop.fake + react + extra;
  }
  return BLOCK_READ_BASE + react;
}

function helping(state) {
  if (state.helpCount === undefined || state.helpCountT !== state.t) {
    let routes = 0;
    let threats = 0;
    let cover = 0;
    for (const r of state.receivers) {
      if (!r.route || r.route.block) continue;
      routes++;
      if (threatens(r)) threats++;
    }
    for (const d of state.defense) if (!d.rush || d.rush.phase === "dropped") cover++;
    state.helpCount = routes <= HELP_MAX_ROUTES ? cover - threats : cover - routes;
    state.helpCountT = state.t;
  }
  return state.helpCount >= HELP_EXCESS;
}

function routesOut(state) {
  return state.receivers.filter((r) => r.status !== "blocking" && r.route && !r.route.block);
}

const HELP_DEEP_MIN = 10; // yards downfield (a second from now) that makes a route a deep man's

const HELP_VERTICAL = 16; // yards downfield, still climbing, that make a route a vertical
const HELP_VERTICAL_ANY = 22; // yards downfield (plus 8) that make any route one

// The deep men's routes, worked out together each tick (a second from now).
// A man keeps the route he has while it is deep and in his reach (sticky, so
// two safeties don't trade routes back and forth); otherwise the deepest
// vertical gets two of them (a bracket on the post), every other vertical
// one, each the man nearest it and on top of it; a deep man left over takes the nearest route 10 or more yards
// down that has nobody over it (the corner on a deep cross coming into his
// third), else he doubles the deepest vertical. A deep man only takes a route
// near his own third or half (reaches: a single-high safety stays in the
// middle and leaves the go to the corner); with none, or before
// anything is deep, he holds his landmark. A crosser that isn't climbing is the underneath men's.
// Yards past his third or half a deep man goes for a route: a lone safety
// stays in the middle; with three or more deep, a corner comes over the post.
const HELP_DEEP_REACH_ALONE = 6;
const HELP_DEEP_REACH = 12;

function reaches(state, d, p) {
  const z = state.zones[d.ai.assign.zone];
  const reach = state.deepMen === 1 ? HELP_DEEP_REACH_ALONE : HELP_DEEP_REACH;
  return p.x >= z.x0 - reach && p.x <= z.x1 + reach;
}

// A deep man doesn't leave his third or half for a route in front of him:
// one that isn't climbing has to be at his landmark's depth (less DEEP_UNDER).
function mineToTake(state, d, r, p) {
  const climbing = r.vy > 2 && r.vy > 0.5 * Math.abs(r.vx);
  return climbing || p.y - state.los >= state.zones[d.ai.assign.zone].ld - DEEP_UNDER;
}

function deepPlan(state) {
  if (state.deepPlanT === state.t) return state.deepPlan;
  const los = state.los;
  const men = state.defense.filter((d) => d.ai.assign.t === "zone" && state.zones[d.ai.assign.zone] && state.zones[d.ai.assign.zone].kind === "deep" && !d.rush);
  state.deepMen = men.length;
  const routes = routesOut(state)
    .map((r) => ({ r, p: readAhead(state, r) }))
    .sort((a, b) => b.p.y - a.p.y);
  const plan = new Map();
  const count = new Map();
  // Going up the field more than across it: a crosser climbing at 20 yards isn't one.
  const climbing = (r) => r.vy > 2 && r.vy > 0.5 * Math.abs(r.vx);
  const vert = measured(state) ? COVER.deep.vertical : HELP_VERTICAL;
  const verticals = routes.filter(({ r, p }) => p.y - los >= vert && (climbing(r) || p.y - los >= HELP_VERTICAL_ANY + 8));
  const vertical = (r) => verticals.some((x) => x.r === r);
  // A deep man keeps the route he has while it's deep and in his reach: a
  // vertical first, then a deep cross unless a vertical in his reach has
  // nobody over it (then he comes off the cross for it).
  const help = helping(state);
  const deepNow = (r) => routes.some((x) => x.r === r && x.p.y - los >= HELP_DEEP_MIN);
  const keep = (d, r) => {
    plan.set(d.id, r);
    count.set(r.id, (count.get(r.id) || 0) + 1);
  };
  const hasFlat = state.defense.some(
    (o) => !o.rush && o.ai.assign.t === "zone" && state.zones[o.ai.assign.zone] && state.zones[o.ai.assign.zone].flat
  );
  const crossInZone = (d, r, p) => {
    const z = state.zones[d.ai.assign.zone];
    if (men.length === 2) {
      // In 2-Man (man underneath, no flat corners), a half safety with no bare
      // vertical in his half carries the deep cross over the top across the
      // field rather than stopping at the midline and turning him loose.
      if (!hasFlat) return true;
      return p.x >= z.x0 - 2 && p.x <= z.x1 + 2;
    }
    if ((p.x < z.x0 || p.x > z.x1) && (r.x < z.x0 || r.x > z.x1)) return false;
    // Once a crosser is moving away from this defender and across the midline
    // into the opposite half, let the backside deep man take him over the top.
    const trailing = r.vx * (d.x - r.x) < -2 && (p.x - state.ballX) * (z.lx - state.ballX) < 0;
    return !trailing;
  };
  const held = men.map((d) => [d, d.ai.deepId && state.byId[d.ai.deepId]]).filter(([d, r]) => {
    if (!r || !deepNow(r)) return false;
    const p = readAhead(state, r);
    if (help && r.routeKey === "deepCross") return crossInZone(d, r, p);
    return reaches(state, d, p);
  });
  for (const [d, r] of held) if (vertical(r)) keep(d, r);
  for (const [d, r] of held) {
    if (vertical(r)) continue;
    const bare = verticals.some((x) => !count.get(x.r.id) && reaches(state, d, x.p));
    if (!bare) keep(d, r);
  }
  // Read this early, one vertical shows a moment before another. With two
  // deep, a half safety doesn't help bracket the far one while a climber is
  // coming up his own half, and leaves that bracket for him.
  const halves = measured(state) && men.length === 2;
  const sideOf = (d) => Math.sign(state.zones[d.ai.assign.zone].lx - state.ballX);
  const ownSide = (d, x) => (x - state.ballX) * sideOf(d) > 0;
  const coming = (d, r) => routes.some((x) => x.r !== r && !(count.get(x.r.id) > 0) && ownSide(d, x.p.x) && climbs(x.r) && x.r.y - los > 0 && !slowing(state, x.r));
  if (halves) {
    for (const d of men) {
      const r = plan.get(d.id);
      if (!r || count.get(r.id) < 2) continue;
      const other = men.find((o) => o !== d);
      const x = verticals.find((v) => !count.get(v.r.id) && ownSide(d, v.p.x) && v.r.routeKey !== "deepCross");
      // (Both on one side: the man further from the bracket leaves it.)
      const leaves = x && (!ownSide(other, x.p.x) || Math.abs(d.x - r.x) > Math.abs(other.x - r.x));
      if (!leaves) continue;
      count.set(r.id, 1);
      plan.set(d.id, x.r);
      d.ai.deepId = x.r.id;
      count.set(x.r.id, 1);
    }
  }
  // New ones go to the man nearest it and on top of it.
  const give = ({ r, p }, want) => {
    while ((count.get(r.id) || 0) < want) {
      const free = men.filter((d) => !plan.has(d.id) && (help && r.routeKey === "deepCross" ? crossInZone(d, r, p) : reaches(state, d, p)) && mineToTake(state, d, r, p) && !(halves && count.get(r.id) > 0 && coming(d, r)));
      if (!free.length) return;
      const cost = (d) => hypot(d.x - p.x, d.y - p.y) + 1.5 * Math.max(0, p.y - d.y);
      free.sort((a, b) => cost(a) - cost(b));
      plan.set(free[0].id, r);
      free[0].ai.deepId = r.id;
      count.set(r.id, (count.get(r.id) || 0) + 1);
    }
  };
  if (men.length > verticals.length) verticals.forEach((x, i) => give(x, i === 0 ? 2 : 1));
  else {
    // As many verticals as deep men: each takes the one nearest him and on
    // top (a lone Cover 1 safety the one nearest the middle), and the corners
    // have the rest in man.
    for (const d of men) {
      if (plan.has(d.id)) continue;
      const mine = verticals.filter((x) => reaches(state, d, x.p));
      const open = mine.filter((x) => !(count.get(x.r.id) > 0));
      const pool = open.length ? open : mine;
      if (!pool.length) break;
      // A lone safety stays with the vertical nearest the middle of the field.
      const cost = men.length === 1 ? (x) => Math.abs(x.p.x - state.ballX) : (x) => hypot(d.x - x.p.x, d.y - x.p.y) + 1.5 * Math.max(0, x.p.y - d.y);
      const x = pool.reduce((m, y) => (cost(y) < cost(m) ? y : m));
      plan.set(d.id, x.r);
      d.ai.deepId = x.r.id;
      count.set(x.r.id, (count.get(x.r.id) || 0) + 1);
    }
  }
  const has = { has: (id) => (count.get(id) || 0) > 0 };
  for (const x of routes) if (!has.has(x.r.id) && x.p.y - los >= HELP_DEEP_MIN) give(x, 1);
  // With three or more deep, a route going deep with nobody over it into a
  // deep man's own third takes him off a route that has two (the corner whose
  // third the deep cross is coming into leaves the post to the safety). Two
  // deep keep their bracket.
  for (const x of routes) {
    if (has.has(x.r.id) || x.p.y - los < HELP_DEEP_MIN) continue;
    const isCross = x.r.routeKey === "deepCross";
    const xp = isCross && men.length >= 3 ? project(x.r, 1.25) : x.p;
    const inside = (d) => {
      const z = state.zones[d.ai.assign.zone];
      const pad = isCross ? 1.5 : 0;
      return xp.x >= z.x0 - pad && xp.x <= z.x1 + pad;
    };
    const canLeave = (d) => {
      if (!isCross) return true;
      const v = plan.get(d.id);
      const pv = project(v, 1);
      const myDist = hypot(d.x - pv.x, d.y - pv.y);
      return men.some((o) => {
        if (o === d || plan.get(o.id) !== v) return false;
        const od = hypot(o.x - pv.x, o.y - pv.y);
        return o.y >= v.y + 1 && od < 9 && od <= myDist + 1;
      });
    };
    const spare = men.length >= 3
      ? men.filter((d) => plan.has(d.id) && count.get(plan.get(d.id).id) >= 2 && (inside(d) || (isCross && reaches(state, d, xp))) && mineToTake(state, d, x.r, xp) && canLeave(d))
      : [];
    if (!spare.length) continue;
    const cost = (d) => hypot(d.x - xp.x, d.y - xp.y);
    const d = spare.reduce((a, b) => (cost(b) < cost(a) ? b : a));
    count.set(plan.get(d.id).id, count.get(plan.get(d.id).id) - 1);
    plan.set(d.id, x.r);
    d.ai.deepId = x.r.id;
    count.set(x.r.id, 1);
  }
  // Spare deep men double the deepest vertical; with none yet they hold their
  // landmarks (no plan: zoneCover as usual).
  const top = verticals.length ? verticals[0].r : null;
  // (Doubling is worked out again every tick: he comes off it as soon as a
  // route of his own goes deep.)
  for (const d of men) {
    if (plan.has(d.id) || !top || !reaches(state, d, verticals[0].p)) continue;
    if (measured(state) && Math.abs(verticals[0].p.x - d.x) > COVER.deep.spare) continue;
    if (halves && coming(d, top)) continue;
    plan.set(d.id, top);
  }
  state.deepPlan = plan;
  state.deepPlanT = state.t;
  return plan;
}

// An underneath helper keeps the route he took: the one with the fewest
// helpers when he took it, the nearer of those. Routes already covered in man
// count as taken, so robbers and extra droppers help underneath instead of
// doubling a man-covered flat.
function underTarget(state, d) {
  const out = routesOut(state);
  if (!out.length) return null;
  const held = d.ai.helpId && state.byId[d.ai.helpId];
  if (held && out.includes(held)) return held;
  if (!state.helpTaken) {
    state.helpTaken = {};
    for (const o of state.defense) {
      if (o.ai.assign.t === "man" && o.ai.assign.targetId) {
        const mr = state.byId[o.ai.assign.targetId];
        if (mr && mr.status !== "blocking") state.helpTaken[mr.id] = (state.helpTaken[mr.id] || 0) + 1;
      }
    }
  }
  const taken = state.helpTaken;
  let best = null;
  let key = Infinity;
  for (const r of out) {
    const k = (taken[r.id] || 0) * 100 + (threatens(r) ? 0 : 50) + hypot(r.x - d.x, r.y - d.y);
    if (k < key) {
      key = k;
      best = r;
    }
  }
  // The first man on a route carries it; a second is an extra man.
  d.ai.helpExtra = (taken[best.id] || 0) > 0;
  taken[best.id] = (taken[best.id] || 0) + 1;
  d.ai.helpId = best.id;
  return best;
}

// The vertical a deep man stays on top of (deepPlan), with two exceptions on
// time: a single-high middle safety, who can't be on top of two seams, goes
// with the quarterback's eyes on MOF_EYES_SHARE of snaps (unless a match
// coverage's seam-flat men carry the seams), and a spot-drop outside third lets a post go into the middle
// third, the middle safety's. Null: he plays his zone.
function deepMine(state, d, z) {
  // Past the last beat the deep men keep the deepest routes again (the
  // corner takes back a post he handed inside), so a window there on the
  // beat is closed half a second later.
  const late = longDown(state) || (state.ball.state === "held" && state.t > state.lastBeat);
  // On the later clock a committed safety stays with a route that breaks late.
  if (late && d.ai.jumped && d.legs && d.attrs.body === 2 && !state.scramble && state.t <= biteUntil(state, d.ai.jumped)) return d.ai.jumped;
  const mid = state.zones.thirdM;
  const middle = !z.quarter && z.x0 > 5 && z.x1 < FIELD_W - 5;
  if (!late && middle && !seamCarried(state)) {
    if (d.ai.expand < MOF_EYES_SHARE) {
      // He jumps a route breaking in or crossing at depth in front of him
      // (JUMPS) once the quarterback's eyes have been on it a beat, from the
      // end of his drop or fake up to a hitch before the last beat, and
      // drives on it (deepOver): at the post's beat he has left or he
      // hasn't. Eyes down the middle hold him there; anything short, or a
      // deep route under the eyes, he plays in his zone.
      if (!d.ai.jumped && state.phase === "live" && biteOn(state, d)) d.ai.jumped = state.byId[state.qbEyes.id];
      return d.ai.jumped || null;
    }
    // Otherwise he is on top of the deepest route coming into the middle
    // third, not a crosser under him.
    if (mid) {
      const qualifies = (r) => {
        const pr = measured(state) ? readAhead(state, r) : project(r, 1.5);
        return r.vy > 2 && pr.y - state.los >= z.ld + (measured(state) ? COVER.deep.mid : 4) && pr.x > mid.x0 - 4 && pr.x < mid.x1 + 4 ? pr : null;
      };
      // He keeps the one he has while it still comes into his third.
      if (d.ai.top && qualifies(d.ai.top)) return d.ai.top;
      let top = null;
      for (const r of routesOut(state)) {
        const pr = qualifies(r);
        if (pr && (!top || pr.y > top.p.y)) top = { r, p: pr };
      }
      d.ai.top = top ? top.r : null;
      if (top) return top.r;
    }
  }
  const mine = deepPlan(state).get(d.id) || null;
  if (mine && !late && middleSafety(state) && !z.quarter && (z.x0 <= 5 || z.x1 >= FIELD_W - 5) && !seamCarried(state)) {
    // Only a route breaking inside (a post), not one that starts there and
    // breaks out (a corner route from the slot).
    const pr = project(mine, 1);
    if (pr.x > mid.x0 && pr.x < mid.x1 && Math.abs(pr.x - state.ballX) < Math.abs(mine.x - state.ballX) - 1) {
      return null;
    }
  }
  return mine;
}

// The routes a single-high safety jumps (breaking in or crossing at depth in
// front of him), and when.
const JUMPS = new Set(["dig", "daggerDig", "deepCross"]);
const MOF_BEAT = 0.4;
const MIDDLE_LOOK = 0.17;
function biteOn(state, d) {
  const eyes = state.qbEyes;
  const r = eyes && eyes.id && state.byId[eyes.id];
  if (!r || !r.route || !JUMPS.has(r.routeKey)) return false;
  const qb = state.qb;
  // A look at a spot straight down the field (eyes on nobody) holds him.
  const look = atan2(eyes.y - qb.y, eyes.x - qb.x) - Math.PI / 2;
  if (!eyes.follow && Math.abs(atan2(sin(look), cos(look))) < MIDDLE_LOOK) return false;
  const t = state.t;
  if (t < Math.max(MOF_COMMIT, state.drop.fake || 0) || t > state.lastBeat - (state.drop.beat || 0.45)) return false;
  // (Eyes kept from before the snap have been there since it.)
  if ((eyes.since > t ? t : t - eyes.since) < MOF_BEAT) return false;
  return r.y < d.y;
}

function deepCovered(state, r) {
  const plan = deepPlan(state);
  for (const v of plan.values()) if (v === r) return true;
  return false;
}

function helpCover(state, d, dt, z) {
  const r = z.kind === "deep" ? deepMine(state, d, z) : underTarget(state, d);
  if (!r) return false;
  if (z.kind === "deep") deepOver(state, d, dt, z, r);
  else {
    if (fakeBitesUnder(state)) return false;
    if (state.helpSitT !== state.t) {
      state.helpSit = new Set();
      state.helpSitFlat = new Set();
      state.helpSitT = state.t;
    }
    // An underneath defender whose target is a deep vertical already capped by
    // the deep men drops off underneath an incoming crosser instead of chasing
    // the vertical down the sideline, without piling two interior helpers onto
    // the same spot.
    const cappedVert = DEEP_ROUTES.has(r.routeKey) && r.y - state.los > 9 && deepCovered(state, r);
    const spotDrop3 = !seamCarried(state)
      && state.defense.some((o) => !o.rush && o.ai.assign.t === "zone" && o.ai.assign.zone === "thirdM")
      && !state.defense.some((o) => o.rush && o.rush.phase === "dropped");
    if (d.ai.helpExtra || (cappedVert && !spotDrop3)) {
      if (!fakeCleared(state, d)) return false;
      const taken = z.flat ? state.helpSitFlat : state.helpSit;
      let ib = inBreakerOver(state, d, cappedVert || !!z.flat, taken, z.flat ? UNDER_AREA_WIDE : 0, true);
      // A Cover-2 cloud corner with no flat threat sinks inside his own half
      // when a broken deep cross is heading into his side of the field.
      if (!ib && z.flat) {
        const cross = inBreakerOver(state, d, true, taken, 26, true);
        if (cross && cross.routeKey === "deepCross" && (z.lx - state.ballX) * cross.vx > 0 && Math.abs(cross.x - state.ballX) <= 14) {
          ib = cross;
        }
      }
      // If an interior helper already took the near window on a deep cross, an
      // extra helper ahead of the crosser within his area walls the far window too.
      if (!ib && !z.flat && d.ai.helpExtra) {
        const cross = inBreakerOver(state, d, true, null, UNDER_AREA, true);
        if (cross && cross.routeKey === "deepCross" && (d.x - cross.x) * cross.vx > 0 && !state.helpSitFlat.has(cross.id)) {
          ib = cross;
        }
      }
      if (!ib) return false;
      // A flat corner only sinks under a deep cross heading into his half;
      // away from him he holds the flat.
      if (z.flat && ib.routeKey === "deepCross" && (z.lx - state.ballX) * ib.vx < 0) return false;
      if (!z.flat && d.ai.helpExtra && state.helpSit.has(ib.id)) state.helpSitFlat.add(ib.id);
      else taken.add(ib.id);
      const halfClamp = z.flat ? (z.lx < state.ballX ? [1.5, state.ballX - 2] : [state.ballX + 2, FIELD_W - 1.5]) : null;
      sitUnder(state, d, dt, ib, UNDER_LEAD, halfClamp);
      return true;
    }
    if (!fakeCleared(state, d) && r.routeKey === "deepCross") {
      d.faceTarget = { x: state.qb.x, y: state.qb.y };
      steer(d, d.x, d.y, dt, { speedFrac: 0.3 });
    } else {
      if (r.routeKey === "deepCross" && !r.carriedBy) r.carriedBy = d.id;
      underTrail(state, d, dt, r, threatens(r));
    }
  }
  return true;
}

// A man defender whose assignment stayed in to block helps from where he
// stands once he has read the block and cleared any fake: in Cover 0 a free
// safety may fall off over a route that is actually threatening deep, and
// underneath droppers help on an in-breaker once it has broken.
function blockDropHelp(state, d, dt) {
  if (state.ball.state !== "held" || state.t < blockReadAt(state, d)) return false;
  if (state.blockRobT !== state.t) {
    state.blockRob = new Set();
    state.blockRobDeep = new Set();
    state.blockRobT = state.t;
  }
  const hasDeepSafety = state.defense.some(
    (o) => !o.rush && o.ai.assign.t === "zone" && state.zones[o.ai.assign.zone] && state.zones[o.ai.assign.zone].kind === "deep"
  );
  const help = helping(state);
  if (!hasDeepSafety && d.pos === "S") {
    // Among blocker-dropping safeties in Cover 0, the deepest one falls off
    // over a route threatening vertically once he has read his man.
    const deeperPeer = state.defense.some(
      (o) => o !== d && !o.rush && o.pos === "S" && o.ai.assign.t === "man" && state.byId[o.ai.assign.targetId]?.status === "blocking" && !o.ai.assign.addOn && o.y > d.y + 0.5
    );
    if (!deeperPeer || state.blockRob.size > 0) {
      let vert = null;
      let bestScore = -Infinity;
      for (const r of routesOut(state)) {
        if (state.blockRobDeep.has(r.id)) continue;
        const seen = delayedState(r, state.t, d.ai.react);
        const gain = r.y - state.los;
        const climbing = (gain >= 3.0 && seen.vy > 5.0 && Math.abs(seen.vx) < seen.vy * 0.55) || (gain >= 11 && seen.vy > 1.5);
        if (!climbing) continue;
        const score = r.y + seen.vy * 0.5 - Math.abs(seen.vx) * 1.2 + (d.ai.deepRobId === r.id && gain >= 8 ? 2.0 : 0);
        if (score > bestScore) { bestScore = score; vert = r; }
      }
      if (vert) {
        d.ai.deepRobId = vert.id;
        state.blockRobDeep.add(vert.id);
        const pr = project(vert, 0.95);
        // Help from the box gains depth down the inside/post lane first rather
        // than chasing a wide receiver sideways toward the sideline.
        const tx = clamp(vert.y - state.los < 12 ? (state.ballX + pr.x) * 0.5 : pr.x, 1.5, FIELD_W - 1.5);
        const needY = Math.max(state.los + 20, pr.y + 5);
        d.faceTarget = d.y < needY - 2 ? null : { x: state.qb.x, y: state.qb.y };
        steer(d, tx, needY, dt, { arrive: false });
        return true;
      }
    }
  }
  const hasRobber = state.defense.some(
    (o) => !o.rush && o.ai.assign.t === "zone" && state.zones[o.ai.assign.zone] && state.zones[o.ai.assign.zone].robber
  );
  let ib = inBreakerOver(state, d, true, state.blockRob, 0, true);
  if (ib && ib.routeKey !== "deepCross" && (!help || fakeBitesUnder(state))) ib = null;
  if (!ib) return false;
  // With a dedicated robber on convincing play-action, if the deep safety is
  // already capping this crosser, the box defender stays in his hook/run-fit.
  if (hasRobber && state.drop.fake && teamPaBite(state) > 0.35 && ib.routeKey === "deepCross" && deepCovered(state, ib)) return false;
  state.blockRob.add(ib.id);
  sitUnder(state, d, dt, ib, UNDER_LEAD);
  return true;
}

// An extra underneath man, with nobody of his own to carry, doesn't ride a
// hip: he sits under the deepest in-breaker in his area, eyes on the
// quarterback, in the window it's breaking into (sitUnder).
const IN_BREAKERS = new Set(["dig", "daggerDig", "deepCross", "post", "glance", "slant", "meshHigh", "shallow", "angle"]);
const UNDER_AREA = 15;
const UNDER_AREA_WIDE = 18;
function inBreakerOver(state, d, wide = false, skip = null, reachOverride = 0, afterBreak = false) {
  // A crosser at depth (an over, a dig) before a post, which the deep men are
  // over: he sinks under the over.
  const reach = reachOverride || (wide ? UNDER_AREA_WIDE : UNDER_AREA);
  let best = null;
  let cross = null;
  for (const r of routesOut(state)) {
    if (!IN_BREAKERS.has(r.routeKey) || Math.abs(r.x - d.x) > reach || r.y - state.los > HELP_UNDER_MAX) continue;
    if (skip && skip.has(r.id)) continue;
    if (wide && (r.y - state.los < 3 || DEEP_ROUTES.has(r.routeKey))) continue;
    if (afterBreak) {
      const seen = delayedState(r, state.t, d.ai.react);
      if (Math.abs(seen.vx) < 2.5) continue;
    }
    if (!best || r.y > best.y) best = r;
    if (JUMPS.has(r.routeKey) && (!cross || r.y > cross.y)) cross = r;
  }
  return cross || best;
}

// A deep man over his route: on top of where it's going, hips turned to run
// once it's on him.
// A single-high middle safety is the last man: he keeps MIDDLE_CUSHION over
// the deepest route in his third and turns to run sooner.
const MIDDLE_CUSHION = 5;
const DEEP_ROUTES = new Set(["go", "fade", "seam", "bendSeam", "post", "wheel", "corner", "glance"]);
const MIDDLE_TURN = 7;
function deepOver(state, d, dt, z, r) {
  const qb = state.qb;
  d.faceTarget = { x: qb.x, y: qb.y };
  const middle = !z.quarter && z.x0 > 5 && z.x1 < FIELD_W - 5;
  const pr = project(r, r.routeKey === "deepCross" && Math.abs(r.vx) >= 2.5 ? 1.0 : 0.8);
  const land = state.los + z.ld;
  if (d.ai.jumped === r) {
    // Jumping the route under him the eyes took him to: on it, not over it.
    if (d.legs && d.attrs.body === 2 && !(d.down > 0)) return biteStep(state, d, r, dt);
    d.faceTarget = { x: qb.x, y: qb.y };
    steer(d, clamp(pr.x, 1.5, FIELD_W - 1.5), pr.y + 1, dt, { arrive: false });
    return;
  }
  let tx = clamp(pr.x, 1.5, FIELD_W - 1.5);
  if (r.routeKey === "deepCross") {
    const isHalf = !middle && z.x1 - z.x0 > 24;
    if (Math.abs(r.vx) < 2.5) {
      const cap = isHalf ? z.lx : r.x;
      tx = r.x > state.ballX ? Math.min(tx, Math.min(r.x - 1.5, cap)) : Math.max(tx, Math.max(r.x + 1.5, cap));
    }
    if (middle) tx = clamp(tx, Math.max(1.5, z.x0 - 2), Math.min(FIELD_W - 1.5, z.x1 + 2));
  }
  if (d.legs && d.attrs.body === 2) {
    const D = COVER.deep;
    const p = ahead(state, r, D.lead, D.see);
    const cross = r.routeKey === "deepCross";
    if (!cross) tx = p.x + (r.x < state.ballX ? D.hip : -D.hip);
    else if (Math.abs(r.vx) >= 2.5) tx = middle ? clamp(p.x, Math.max(1.5, z.x0 - 2), Math.min(FIELD_W - 1.5, z.x1 + 2)) : p.x;
    return deepStep(state, d, r, tx, land - D.floor, cross ? D.overCross : middle ? D.overMid : D.over, dt);
  }
  const ty = Math.max(land - 2, pr.y + (middle ? MIDDLE_CUSHION : HELP_DEEP_CUSHION));
  if ((r.y > d.y - (middle ? MIDDLE_TURN : 4) && r.vy > 3) || (!middle && r.routeKey === "deepCross" && Math.abs(r.vx) > 3 && hypot(tx - d.x, ty - d.y) > 3.5)) d.faceTarget = null;
  steer(d, tx, ty, dt, { arrive: false });
}

// Underneath, he trails his route on its hip, as man coverage does (or, with
// trail off, plays in front of him, in his path), to HELP_UNDER_MAX downfield.
function underTrail(state, d, dt, r, trail = true) {
  const los = state.los;
  d.faceTarget = { x: state.qb.x, y: state.qb.y };
  if (state.solid) spotIs(state, d, JOB.help, r);
  if (r.route && r.route.check && r.y < los + 3) {
    steer(d, clamp(r.x, 4, FIELD_W - 4), Math.max(los + 5.5, r.y + 3.5), dt, { speedFrac: 0.85 });
    return;
  }
  if (r.y - los > HELP_UNDER_MAX) {
    const pr = project(r, 0.35);
    steer(d, clamp(pr.x, 0.8, FIELD_W - 0.8), los + HELP_UNDER_MAX, dt, { speedFrac: 1 });
    return;
  }
  if (!d.ai.helpMan || d.ai.helpMan.targetId !== r.id || d.ai.helpMan.trail !== trail) d.ai.helpMan = { targetId: r.id, trail };
  manCover(state, d, dt, d.ai.helpMan);
}

// Who plasters whom. A man picks his receiver once and keeps him: he re-picks
// only when the receiver leaves his area (PLASTER_AREA yards away), another
// is clearly nearer (by PLASTER_SWITCH), or one nobody has comes out nearer. New picks go closest pair
// first, every receiver getting a man before any gets two (the crosser is
// picked up by whoever he runs into); spare men double the nearest.
const PLASTER_AREA = 12;
const DEEP_COVERS = 8;
const PLASTER_SWITCH = 5;
function plasterPlan(state) {
  if (state.plasterT === state.t) return state.plaster;
  const men = state.defense.filter((d) => d.ai.assign.t === "zone" && state.zones[d.ai.assign.zone] && state.zones[d.ai.assign.zone].kind !== "deep" && !d.rush);
  // A receiver a deep man is on (DEEP_COVERS) is his; the underneath men
  // take the rest, so every receiver has a man before any has two.
  const deep = deepPlan(state);
  const onTop = new Set([...deep].filter(([id, r]) => {
    const d = state.defense.find((x) => x.id === id);
    return d && hypot(d.x - r.x, d.y - r.y) < DEEP_COVERS;
  }).map(([, r]) => r));
  const all = routesOut(state);
  const left = all.filter((r) => !onTop.has(r));
  const out = (left.length ? left : all).map((r) => ({ r, p: project(r, 0.3) }));
  const dist = (d, x) => hypot(x.p.x - d.x, x.p.y - d.y);
  const prev = state.plaster || new Map();
  const plan = new Map();
  const has = new Set();
  const held = new Set(prev.values());
  const spare = (state.plasterSpare = new Set());
  for (const d of men) {
    const x = out.find((o) => o.r === prev.get(d.id));
    if (!x || has.has(x.r.id) || dist(d, x) > PLASTER_AREA) continue;
    const k = dist(d, x);
    if (out.some((o) => dist(d, o) < k - (held.has(o.r) ? PLASTER_SWITCH : 0))) continue;
    plan.set(d.id, x.r);
    has.add(x.r.id);
  }
  const pairs = [];
  for (const d of men) if (!plan.has(d.id)) for (const x of out) pairs.push({ d, r: x.r, k: dist(d, x) });
  pairs.sort((a, b) => a.k - b.k);
  for (const { d, r } of pairs) {
    if (plan.has(d.id) || has.has(r.id)) continue;
    plan.set(d.id, r);
    has.add(r.id);
  }
  for (const { d } of pairs) if (!plan.has(d.id)) spare.add(d.id);
  for (const { d, r } of pairs) if (!plan.has(d.id)) plan.set(d.id, prev.get(d.id) && out.some((o) => o.r === prev.get(d.id)) ? prev.get(d.id) : r);
  state.plaster = plan;
  state.plasterT = state.t;
  return plan;
}

// A vertical past him with nobody left in front: he doesn't chase it or hunt
// for someone, he sinks under it, eyes on the quarterback, to HELP_UNDER_MAX.
function goneDeep(state, d, r) {
  return r.y > d.y + 2 && r.vy > 3 && Math.abs(r.vx) < r.vy * 0.8;
}
// Every route out is past him, or far from him: the nearest vertical past him.
function nobodyInFront(state, d) {
  if (state.ball.state !== "held") return null;
  let near = null;
  let k = Infinity;
  for (const r of routesOut(state)) {
    if (!goneDeep(state, d, r)) {
      if (Math.abs(r.x - d.x) < PLASTER_AREA) return null;
      continue;
    }
    const dist = hypot(r.x - d.x, r.y - d.y);
    if (dist < k) {
      k = dist;
      near = r;
    }
  }
  return near;
}
function sinkUnder(state, d, dt, r) {
  if (state.solid) spotIs(state, d, JOB.zone, r);
  // His leverage is taken once, inside the man, and kept.
  if (!d.ai.sink || d.ai.sink.id !== r.id) d.ai.sink = { id: r.id, inside: r.x < state.ballX ? 0.8 : -0.8 };
  const pr = project(r, 0.35);
  const tx = pr.x + d.ai.sink.inside;
  const ty = Math.max(d.y, Math.min(pr.y - 3, state.los + HELP_UNDER_MAX));
  eyesOrRun(state, d, tx, ty);
  steer(d, tx, ty, dt, { speedFrac: 0.85, brakeScale: 0.6 });
}

// Under an in-breaker: in the throwing lane, a few yards in front of where
// he's breaking to, eyes on the quarterback.
const UNDER_LANE = 2.5;
// How long after a play fake ends a spare man starts to sink under a crosser.
const SINK_READS = 0.55;
// An over crossing underneath zones: one interior hook defender walls and
// carries it across the field (handing off cleanly to an interior hook
// defender ahead of the crosser if the first defender was bitten behind him),
// and curl-flat / seam-flat defenders still wall an over crossing above their
// own zone when they have no other threat.
function carryCross(state, d, z, best) {
  if (z.flat || state.ball.state !== "held") return null;
  const ready = helping(state) ? fakeCleared(state, d) : !(state.drop.fake && state.t < state.drop.fake + SINK_READS);
  if (!ready) return null;
  const los = state.los;
  if (z.flatCurl || z.seamFlat) {
    if (best && threatens(best) && best.routeKey !== "deepCross") return null;
    let found = null;
    for (const r of routesOut(state)) {
      if (r.routeKey !== "deepCross" || r.y - los <= z.ld + 1 || r.y - los > HELP_UNDER_MAX) continue;
      const pr = project(r, 0.5);
      if (pr.x < z.x0 - 2 || pr.x > z.x1 + 2) continue;
      if (!found || r.y > found.y) found = r;
    }
    return found;
  }
  if (d.ai.carryOver) {
    const held = state.byId[d.ai.carryOver];
    if (held && held.status !== "blocking" && held.y - los <= HELP_UNDER_MAX && held.carriedBy === d.id) return held;
    d.ai.carryOver = null;
  }
  if (best && threatens(best) && best.routeKey !== "deepCross") return null;
  let found = null;
  for (const r of routesOut(state)) {
    if (r.routeKey !== "deepCross" || r.y - los < 6 || r.y - los > HELP_UNDER_MAX) continue;
    const pr = project(r, 0.65);
    if (pr.x < z.x0 - 3 || pr.x > z.x1 + 3) continue;
    if (r.carriedBy && r.carriedBy !== d.id) {
      const cur = state.byId[r.carriedBy];
      // Allow a fresher interior hook defender in front of the crosser to take
      // the handoff when the previous carrier is trailing far behind.
      if (cur && hypot(cur.x - pr.x, cur.y - pr.y) <= hypot(d.x - pr.x, d.y - pr.y) + 2.5) continue;
    }
    if (!found || r.y > found.y) found = r;
  }
  if (found) {
    if (found.carriedBy && found.carriedBy !== d.id) {
      const prev = state.byId[found.carriedBy];
      if (prev && prev.ai.carryOver === found.id) prev.ai.carryOver = null;
    }
    found.carriedBy = d.id;
    d.ai.carryOver = found.id;
  }
  return found;
}

// A deep corner with no vertical threat on his side squeezes a deep cross
// coming into his half from the outside-overtop shoulder, staying inside his
// own third or quarter.
function sideHasVertical(state, side) {
  const los = state.los;
  for (const r of routesOut(state)) {
    if (r.routeKey === "deepCross") continue;
    if ((r.x - state.ballX) * side <= 0) continue;
    if (r.y - los > 5.5 || r.vy > 2.0) return true;
    if (Math.abs(r.x - state.ballX) > 6 && state.t < 1.35 + (state.physics === 2 ? SHIFT : 0)) return true;
  }
  return false;
}

function squeezeCross(state, d, dt, z) {
  if (z.x0 > 5 && z.x1 < FIELD_W - 5) return false;
  const side = z.lx < state.ballX ? -1 : 1;
  if (sideHasVertical(state, side)) return false;
  const los = state.los;
  const matchLike = !!z.quarter || seamCarried(state);
  const minIn = matchLike ? -4 : 0;
  let target = null;
  for (const r of routesOut(state)) {
    if (r.routeKey !== "deepCross" || r.y - los < 7) continue;
    if (r.vx * side <= 1.5) continue;
    const pr = project(r, 0.8);
    if ((pr.x - state.ballX) * side < minIn) continue;
    if (!target || r.y > target.y) target = r;
  }
  if (!target) return false;
  if (state.solid) spotIs(state, d, JOB.zone, target);
  const pr = project(target, 0.65);
  const lo = matchLike ? (side < 0 ? 1.5 : state.ballX + 4) : Math.max(1.5, z.x0);
  const hi = matchLike ? (side < 0 ? state.ballX - 4 : FIELD_W - 1.5) : Math.min(FIELD_W - 1.5, z.x1);
  const tx = clamp(pr.x + side * 2.0, lo, hi);
  const ty = Math.max(los + z.ld - 2, pr.y + 1.8);
  d.faceTarget = { x: state.qb.x, y: state.qb.y };
  steer(d, tx, ty, dt, { arrive: false });
  return true;
}

const UNDER_DEEP = 12;
const UNDER_LANE_DEEP = 1.5;
const UNDER_LEAD = 0.9; // about a ball's flight: where he's breaking to, not where he is
const UNDER_LEAD_MAX = 1.0;
function sitUnder(state, d, dt, r, lead = UNDER_LEAD, xBounds = null) {
  if (state.solid) spotIs(state, d, JOB.zone, r);
  const qb = state.qb;
  const effLead = Math.min(lead, UNDER_LEAD_MAX);
  const pr = project(r, effLead);
  const l = hypot(qb.x - pr.x, qb.y - pr.y) || 1;
  // Under a deep one he sits close enough to get a hand on a ball dropped
  // in over him.
  const lane = pr.y - state.los > UNDER_DEEP ? UNDER_LANE_DEEP : UNDER_LANE;
  let tx = pr.x + ((qb.x - pr.x) / l) * lane;
  // Already ahead of a crossing receiver: hold ahead-of-route wall leverage
  // rather than backing toward his hip and letting him run past.
  if (Math.abs(r.vx) >= 2.5 && (d.x - r.x) * r.vx > 0 && Math.abs(d.x - r.x) <= 12) {
    tx = r.vx > 0 ? Math.max(tx, d.x - 0.5) : Math.min(tx, d.x + 0.5);
  }
  const lo = xBounds ? xBounds[0] : 1.5;
  const hi = xBounds ? xBounds[1] : FIELD_W - 1.5;
  tx = clamp(tx, lo, hi);
  const ty = Math.max(state.los + 3, Math.min(pr.y + ((qb.y - pr.y) / l) * lane, state.los + HELP_UNDER_MAX));
  const far = hypot(tx - d.x, ty - d.y) > 4.5;
  if (far) d.faceTarget = null;
  else eyesOrRun(state, d, tx, ty);
  steer(d, tx, ty, dt, { speedFrac: far ? 1 : 0.9, brakeScale: 0.6 });
}

// Eyes on the quarterback once he's nearly stopped, or while he runs at an
// angle he can look over his shoulder; when sprinting away he flips his hips
// and runs.
const LOOK_OVER = Math.PI / 4;
function eyesOrRun(state, d, tx, ty) {
  const qb = state.qb;
  if (d.legs && d.attrs.body === 2) {
    // (cover-move.js opens his hips when his feet can't keep up.)
    d.faceTarget = { x: qb.x, y: qb.y };
    return;
  }
  const run = atan2(ty - d.y, tx - d.x);
  const look = atan2(qb.y - d.y, qb.x - d.x);
  const over = Math.abs(atan2(sin(run - look), cos(run - look))) < LOOK_OVER;
  d.faceTarget = hypot(d.vx, d.vy) < 2 || over ? { x: qb.x, y: qb.y } : null;
}

// Who the underneath zone men have, worked out together each tick: among the
// receivers in each man's zone, the one fewest men can reach first, each to
// the nearest free man, every receiver getting a man before any gets two. A crosser leaving one man's zone into
// the next is the next man's, so somebody always has him.
const MATCH_PAST_LINE = 3;
function hookInside(state, men, d) {
  const side = Math.sign(state.zones[d.ai.assign.zone].lx - state.ballX);
  for (const o of men) {
    const z = state.zones[o.ai.assign.zone];
    if (o !== d && !z.flat && !z.flatCurl && !z.seamFlat && (z.lx - state.ballX) * side > 2) return true;
  }
  return false;
}
// A receiver running out toward the flat.
const toFlat = (state, r) => r.y - state.los < 7 && Math.abs(r.vx) > 2.5 && Math.abs(r.vx) > r.vy && r.vx * (r.x - state.ballX) > 0;
function zoneMatch(state) {
  if (state.zoneMatchT === state.t) return state.zoneMatch;
  const los = state.los;
  const men = state.defense.filter((d) => d.ai.assign.t === "zone" && state.zones[d.ai.assign.zone] && state.zones[d.ai.assign.zone].kind !== "deep" && !d.rush);
  const pairs = [];
  const legs = measured(state);
  const was = state.zoneMatch;
  const rules = legs && dropback(state);
  const handed = rules && state.handed;
  for (const d of men) {
    const z = state.zones[d.ai.assign.zone];
    for (const r of state.receivers) {
      // Routes past the line are handed on; a screen behind it is rallied to.
      if (r.status === "blocking") continue;
      if (legs) {
        const U = COVER.under;
        const kept = !!handed && handed[d.id] === r.id;
        const out = toFlat(state, r) || (kept && !!(z.flat || z.flatCurl));
        const mine = !!was && was.get(d.id) === r;
        const own = !!z.flat && d.legs && d.legs.on === r.id;
        if (r.y - los < (own ? -3 : out ? 0.5 : MATCH_PAST_LINE)) continue;
        const pr = project(r, 0.45);
        const up = climbs(r);
        const drag = rules && !z.flat && dragging(state, r);
        const stays = (drag && mine && inZone(z, los, r.x, r.y, COVER.cross.keep)) || (kept && r.y - los < 9 && inZone(z, los, r.x, r.y, COVER.sort.hand + 1));
        if (!own && !stays && !inZone(z, los, pr.x, pr.y, 1.5) && !inZone(z, los, r.x, r.y, 0.5) && !(up && mine && inZone(z, los, r.x, r.y - U.carry, 1.5))) continue;
        if (own && !inZone(z, los, pr.x, pr.y, 4)) continue;
        let k = hypot(pr.x - d.x, pr.y - d.y);
        if (mine) k -= U.stick;
        if (kept && stays) k -= U.flat * 3;
        if (drag) {
          // The man he is running at takes a crosser, and keeps him.
          if ((d.x - r.x) * r.vx > 0) k -= U.stick;
          if (mine) k -= U.stick;
        }
        // A cloud corner plays his outside man until that man is gone.
        if (own) k -= U.flat * 2;
        else if (out && (z.flat || z.flatCurl || z.seamFlat)) {
          // With a hook man inside him he widens; alone, he walls his man.
          const widens = z.flat || (z.flatCurl && hookInside(state, men, d));
          k += widens ? -U.flat : U.flat * 0.6;
        }
        // An outside climber is the corner's.
        if (up && !z.flat && Math.abs(r.x - state.ballX) > U.wide) k += 30;
        else if (up && z.seamFlat) k -= U.flat;
        pairs.push({ d, r, k });
        continue;
      }
      if (r.y - los < MATCH_PAST_LINE) continue;
      const pr = project(r, 0.45);
      if (!inZone(z, los, pr.x, pr.y, 1.5) && !inZone(z, los, r.x, r.y, 0.5)) continue;
      pairs.push({ d, r, k: hypot(pr.x - d.x, pr.y - d.y) });
    }
  }
  // The receiver fewest men can reach is matched first, to the nearest free one.
  const reach = new Map();
  for (const x of pairs) reach.set(x.r.id, (reach.get(x.r.id) || 0) + 1);
  if (legs) pairs.sort((a, b) => a.k - b.k);
  else pairs.sort((a, b) => reach.get(a.r.id) - reach.get(b.r.id) || a.k - b.k);
  const plan = new Map();
  const has = new Set();
  for (const { d, r } of pairs) {
    if (plan.has(d.id) || has.has(r.id)) continue;
    plan.set(d.id, r);
    has.add(r.id);
  }
  if (rules) {
    if (COVER.sort.on) flatSwap(state, plan, men);
    checkPlan(state, plan, men);
  }
  state.zoneMatch = plan;
  state.zoneMatchT = state.t;
  return plan;
}

// A short route bending out toward the flat on `side`.
const OUTS = new Set(["flat", "arrow", "swing", "quickOut", "speedOut", "stickOut"]);
function outTo(state, r, side) {
  if (r.status !== "route" || !r.route || !OUTS.has(r.route.key) || r.crosser) return false;
  if (r.y - state.los < 0.5 || r.y - state.los > 7.5 || (r.x - state.ballX) * side < 2) return false;
  const p = ahead(state, r, COVER.sort.see, 0.3);
  return p.vx * side > 2.5 && p.vx * side > p.vy * 0.9 && r.vx * side > 1.5;
}

// The man with the flat widens with a route running into it that nobody
// has, or that an inside man is chasing. The receiver he leaves is the
// inside man's. A seam-flat man stays with his own.
function flatSwap(state, plan, men) {
  const S = COVER.sort;
  const los = state.los;
  const handed = {};
  const was = state.handed || {};
  state.handed = handed;
  for (const id in was) if (plan.has(id) && plan.get(id).id === was[id]) handed[id] = was[id];
  const zoneOf = (d) => state.zones[d.ai.assign.zone];
  const inner = (d) => {
    const z = zoneOf(d);
    return !z.flat && !z.flatCurl && !z.seamFlat && !z.robber && !d.ai.carryOver && !d.ai.cut;
  };
  for (const d of men) {
    const z = zoneOf(d);
    if (!(z.flat ? S.cloud : z.flatCurl && S.swap) || handed[d.id]) continue;
    const m = plan.get(d.id);
    const side = z.lx < state.ballX ? -1 : 1;
    if (!m || toFlat(state, m) || outTo(state, m, side) || m.y - los > 8 || m.y - los < MATCH_PAST_LINE) continue;
    // He leaves only a man who is stopping in front of him. A slant he carries in.
    const pts = m.route && m.route.pts;
    if (!pts || !pts.length || !pts[pts.length - 1].stop) continue;
    if (climbs(m) && !slowing(state, m) && ahead(state, m, 0.5, 0.3).vy >= 1) continue;
    const x = state.receivers.find((r) => r !== m && outTo(state, r, side) && inZone(z, los, r.x + r.vx * 0.6, r.y, 2));
    if (!x || state.defense.some((o) => o.ai.assign.t === "man" && o.ai.assign.targetId === x.id)) continue;
    const holder = men.find((o) => plan.get(o.id) === x) || null;
    if (holder && !inner(holder)) continue;
    const takes = (o) => inner(o) && !handed[o.id] && inZone(zoneOf(o), los, m.x, m.y, S.hand) && Math.abs(o.x - m.x) < S.reach;
    let to = holder && takes(holder) ? holder : null;
    if (!to) {
      for (const o of men) {
        if (o === holder || !takes(o)) continue;
        const h = plan.get(o.id);
        if (h && !checking(h)) continue;
        if (!to || Math.abs(o.x - m.x) < Math.abs(to.x - m.x)) to = o;
      }
    }
    // A cloud corner's first job is the flat; a curl-flat man needs cover.
    if (!to && !(z.flat && !holder)) continue;
    if (holder) plan.delete(holder.id);
    if (to) {
      plan.set(to.id, m);
      handed[to.id] = m.id;
    }
    plan.set(d.id, x);
    handed[d.id] = x.id;
  }
}

// A receiver running flat across the field near the line.
const dragging = (state, r) => isDrag(r) && r.status === "route" && r.y - state.los < COVER.cross.to && Math.abs(r.vx) > 3 && Math.abs(r.vx) > Math.abs(r.vy) * 1.3;
const checking = (r) => !!r.route && !!r.route.check && r.status !== "blocking";

// Who stays over each back checking out. A man with nobody of his own takes
// him; failing that, a hook man hands a climber the deep men have off to
// them. A man on a receiver who has broken in front of him keeps that one.
function checkPlan(state, plan, men) {
  const K = COVER.check;
  const was = state.checkOn || {};
  const on = (state.checkOn = {});
  if (!K.on || state.t < K.from + (state.drop.fake || 0)) return;
  const los = state.los;
  const busy = new Set();
  for (const r of state.receivers) {
    if (!checking(r) || r.y - los < K.see || r.y - los > 9) continue;
    if (state.defense.some((o) => o.ai.assign.t === "man" && o.ai.assign.targetId === r.id)) continue;
    const pr = project(r, 0.8);
    let best = null;
    let key = Infinity;
    for (const d of men) {
      const z = state.zones[d.ai.assign.zone];
      if (z.flat || z.robber || busy.has(d.id) || d.ai.carryOver || d.ai.cut) continue;
      const mine = was[r.id] === d.id;
      const off = Math.abs(pr.x - d.x);
      if (off > K.reach + (mine ? 4 : 0)) continue;
      if (!mine && (pr.x < z.x0 - K.wide || pr.x > z.x1 + K.wide)) continue;
      const m = plan.get(d.id);
      let cost = 0;
      if (m && m !== r && !checking(m)) {
        const inner = !z.flatCurl && !z.seamFlat;
        const gone = m.y - los > K.hand - (mine ? 3 : 0) && (climbs(m) || (mine && m.vy > 2)) && (deepCovered(state, m) || m.y - los > z.d1);
        if (!gone || (!inner && !mine)) continue;
        cost = 6;
      }
      const k = off + cost - (mine ? 6 : 0);
      if (k < key) {
        key = k;
        best = d;
      }
    }
    if (!best) continue;
    on[r.id] = best.id;
    busy.add(best.id);
    for (const [id, m] of plan) if (m === r) plan.delete(id);
    plan.set(best.id, r);
  }
}

function overCheck(state, d, dt, r) {
  if (state.solid) spotIs(state, d, JOB.zone, r);
  const K = COVER.check;
  const pr = project(r, K.lead);
  const tx = clamp(pr.x, 3, FIELD_W - 3);
  const ty = Math.max(state.los + K.hold, pr.y + K.over);
  d.faceTarget = { x: state.qb.x, y: state.qb.y };
  steer(d, tx, ty, dt, { speedFrac: 0.9 });
}

// The down has run long: past his last hitch by this much, or he has left the
// pocket. The underneath men plaster the nearest receivers, as a scramble
// drill is coached.
const LONG_DOWN = 0.5;
// A match coverage's seam-flat men carry the seams, so its middle safety
// stays on top of them.
// Whether the coverage has a man in the deep middle third.
function middleSafety(state) {
  if (state.middleSafety === undefined) state.middleSafety = !!state.zones.thirdM && state.defense.some((d) => d.ai.assign.t === "zone" && d.ai.assign.zone === "thirdM");
  return state.middleSafety;
}
function seamCarried(state) {
  if (state.seamCarried === undefined) state.seamCarried = state.defense.some((d) => d.ai.assign.t === "zone" && state.zones[d.ai.assign.zone] && state.zones[d.ai.assign.zone].seamFlat);
  return state.seamCarried;
}
const MOF_EYES = 10;
const MOF_EYES_SHARE = 1 / 3;
// The earliest a middle safety going with the eyes commits (or as the fake ends).
const MOF_COMMIT = 0.6;
function longDown(state) {
  return state.ball.state === "held" && !state.drop.run && (!!state.scramble || state.t > state.lastBeat + LONG_DOWN);
}

function zoneCover(state, d, dt, z, noHelp = false) {
  const los = state.los;
  const qb = state.qb;
  const t = state.t;
  const land = { x: z.lx, y: los + z.ld };
  const rotateDelay = d.ai.rotateDelay || 0;
  // A run-fit safety on run action comes downhill until he reads pass.
  const fit = d.ai.runFit;
  if (fit && state.t < fit.until && state.ball.state === "held") {
    d.faceTarget = { x: qb.x, y: qb.y };
    steer(d, d.x + (state.ballX - d.x) * 0.2, Math.min(d.y, fit.y), dt, { speedFrac: 0.8 + 0.2 * fit.k });
    return;
  }
  // A deep man held by run action keeps his spot, eyes in the backfield.
  if (d.ai.held && state.t < d.ai.held.until && state.ball.state === "held") {
    d.faceTarget = { x: qb.x, y: qb.y };
    steer(d, d.x, d.y, dt, { speedFrac: 0.5 });
    return;
  }
  // Disguised defenders spend the first beat rotating to their real landmark.
  if (t < rotateDelay) {
    d.faceTarget = { x: qb.x, y: qb.y };
    steer(d, land.x, land.y, dt, { speedFrac: 1 });
    return;
  }
  if (z.kind === "under" && shortYardage(state) && cutCrosser(state, d, dt)) return;
  if (!noHelp && helping(state) && helpCover(state, d, dt, z)) return;
  // A deep man stays on top of the vertical he has (deepMine). Once the down
  // runs long the underneath men plaster the receivers.
  if (z.kind === "deep") {
    const mine = deepMine(state, d, z);
    if (mine) return deepOver(state, d, dt, z, mine);
    if (squeezeCross(state, d, dt, z)) return;
  } else if (longDown(state)) {
    const r = plasterPlan(state).get(d.id);
    const ib = r && state.plasterSpare.has(d.id) ? inBreakerOver(state, d) : null;
    if (ib) return sitUnder(state, d, dt, ib);
    if (r && !goneDeep(state, d, r)) return underTrail(state, d, dt, r, false);
    const v = r || nobodyInFront(state, d);
    if (v) return sinkUnder(state, d, dt, v);
  }
  const look = z.kind === "deep" ? 0.8 : 0.45;
  let best = null;
  let bestScore = -Infinity;
  const legs = !!d.legs && d.attrs.body === 2;
  for (const r of state.receivers) {
    if (r.status === "blocking") continue;
    // On the measured legs he drops first and reads who is coming.
    if (legs && z.kind !== "deep" && r.y - los < COVER.under.from) continue;
    const pr = project(r, look);
    // A deep outside third lets a man go into the middle (the post is the
    // middle safety's); other deep zones carry him a little past the edge.
    const outsideThird = z.kind === "deep" && !z.quarter && (z.x0 <= 5 || z.x1 >= FIELD_W - 5) && state.zones.thirdM;
    if (!inZone(z, los, pr.x, pr.y, z.kind === "deep" ? (outsideThird ? 0 : 2) : 1.5) && !inZone(z, los, r.x, r.y, 0.5)) continue;
    // A deep man doesn't come down for a crosser running under him.
    if (z.kind === "deep" && pr.y - los < z.ld - DEEP_UNDER && !(r.vy > 2 && r.vy > 0.5 * Math.abs(r.vx))) continue;
    let sc = threatScore(z, los, r, d) + d.ai.bias * (r.id.charCodeAt(r.id.length - 1) % 3);
    // A middle-of-the-field safety can't be on top of two seams: he goes
    // with the quarterback's eyes.
    if (z.kind === "deep" && z.x0 > 5 && z.x1 < FIELD_W - 5 && state.qbEyes && state.qbEyes.id === r.id) sc += MOF_EYES;
    if (z.flat && r.y - los < 6) sc += 8;
    if (z.seamFlat && r.y - los > 5 && r.vy > 3 && Math.abs(r.x - z.lx) < 6) sc += 12;
    if (z.flatCurl) {
      const inFlat = r.y - los < 5 && Math.abs(r.x - state.ballX) > 8;
      sc += inFlat ? 4 + d.ai.expand * 8 : 6;
    }
    if (sc > bestScore) {
      bestScore = sc;
      best = r;
    }
  }
  // Underneath, the men in zone hand receivers on to each other: whoever's
  // zone he is in and nobody else has takes him (zoneMatch).
  if (z.kind !== "deep") {
    const m = zoneMatch(state).get(d.id);
    if (m && !(best && best.y - los < MATCH_PAST_LINE && !legs)) best = m;
    if (!noHelp) {
      const over = carryCross(state, d, z, best);
      if (over) return sitUnder(state, d, dt, over);
    }
    if (legs && m && state.checkOn && state.checkOn[m.id] === d.id) return overCheck(state, d, dt, m);
    if (legs && m && !z.flat && !z.robber && dragging(state, m) && dropback(state)) {
      const X = COVER.cross;
      const pr = project(m, X.lead);
      if (state.solid) spotIs(state, d, JOB.zone, m);
      d.faceTarget = { x: qb.x, y: qb.y };
      // Ahead of him he waits in his path.
      let x = pr.x;
      if ((d.x - m.x) * m.vx > 0 && (d.x - x) * m.vx > 0) x = lerp(d.x, x, 0.3);
      steer(d, x, Math.max(los + 3, pr.y + X.over), dt, { speedFrac: 1 });
      return;
    }
  }
  let tx = land.x;
  let ty = land.y;
  const pull = eyePull(state, d);
  const rules = legs && z.kind !== "deep" && !!COVER.sort.on && dropback(state);
  const kept = rules && !!best && !!state.handed && state.handed[d.id] === best.id;
  if (z.kind === "deep") {
    d.faceTarget = { x: qb.x, y: qb.y };
    if (z.quarter === "inside") {
      best = quarterInsideRead(state, d, z) || best;
      if (d.ai.jump) {
        const pr = project(d.ai.jump, 0.4);
        if (state.solid) spotIs(state, d, JOB.bite, d.ai.jump);
        d.faceTarget = { x: qb.x, y: qb.y };
        steer(d, pr.x, pr.y + 1, dt, { arrive: false });
        return;
      }
    }
    if (z.quarter === "outside") {
      const side = d.x < state.ballX ? -1 : 1;
      const one = outsideMost(state, side);
      if (z.palms) {
        // Two-read corner: #2 out to the flat fast means drive on him.
        const two = secondFrom(state, side);
        if (two && two.y - los < 6 && Math.abs(two.vx) > 3 && Math.sign(two.vx) === side && state.t < 1.8 + (state.physics === 2 ? SHIFT : 0)) {
          d.faceTarget = { x: qb.x, y: qb.y };
          const pr = project(two, 0.3);
          if (state.solid) spotIs(state, d, JOB.zone, two);
          steer(d, pr.x, pr.y, dt, { arrive: false });
          return;
        }
      }
      if (one && one.y - los > 7 && one.vy > 2) best = one;
    }
    if (best && d.legs && d.attrs.body === 2 && !d.legs.bail) {
      const D = COVER.deep;
      const p = ahead(state, best, D.lead, D.see);
      const middle = !z.quarter && z.x0 > 5 && z.x1 < FIELD_W - 5;
      const x = clamp(lerp(land.x, p.x, z.quarter ? 1 : D.zone), Math.max(0.8, z.x0 - 1), Math.min(FIELD_W - 0.8, z.x1 + 1));
      return deepStep(state, d, best, x, land.y - D.floor * 0.5, middle ? D.overMid : D.over, dt);
    }
    if (best) {
      const pr = project(best, 0.35);
      const cushion = 2.2 + Math.max(0, 7 - (best.y - los)) * 0.25;
      tx = lerp(land.x, pr.x, z.quarter ? 0.9 : 0.72);
      ty = Math.max(land.y, pr.y + cushion);
      if (best.y > d.y - 3.5 && best.vy > 4) d.faceTarget = null; // flip hips and run
    } else if (pull) {
      const middle = z.x0 > 5 && z.x1 < FIELD_W - 5;
      const cap = middle ? 6 : 1.6;
      tx += clamp((pull.x - tx) * pull.k * (middle ? 0.6 : 0.25), -cap, cap);
    }
    if (legs && !best && d.pos === "CB" && t > 1.5) {
      // With his man gone short, a deep corner keeps sinking and looks inside.
      ty = Math.max(ty + COVER.deep.idle, d.y);
      tx = lerp(tx, state.ballX, COVER.deep.look);
    }
    tx = clamp(tx, Math.max(0.8, z.x0 - 1), Math.min(FIELD_W - 0.8, z.x1 + 1));
  } else {
    d.faceTarget = { x: qb.x, y: qb.y };
    if (best && state.solid) spotIs(state, d, JOB.zone, best);
    if (best && legs && !z.robber && climbs(best) && !(d.down > 0) && !(z.flat && best.y - los < 9) && !(kept && (z.flat || z.flatCurl))) {
      const U = COVER.under;
      const p = ahead(state, best, U.lead, U.see);
      if (!z.flat && Math.abs(best.x - state.ballX) > U.wide) {
        // He lets the outside climber go by and sinks a little under him.
        tx = lerp(land.x, p.x, 0.5);
        ty = clamp(best.y, land.y - U.hold, land.y + 2);
        steer(d, tx, ty, dt, { speedFrac: 0.85 });
        return;
      }
      if (p.vy > 2.5 && Math.abs(p.vx) < p.vy * 1.1) {
        const hip = state.solid ? hipSide(state, d, best, best.x < state.ballX ? 1 : -1) : best.x < state.ballX ? 1 : -1;
        const x = clamp(p.x + hip * U.hip, Math.max(0.8, z.x0 - 2.5), Math.min(FIELD_W - 0.8, z.x1 + 2.5));
        // One man carries him; a second sinks under him.
        if (!z.flat && !state.zoneMatch.has(d.id) && [...state.zoneMatch].some(([id, r]) => r === best && !state.zones[state.byId[id].ai.assign.zone].flat)) {
          steer(d, x, clamp(best.y - 2, land.y - U.hold, los + z.d1), dt, { speedFrac: 0.85 });
          return;
        }
        if (z.seamFlat) return carryStep(state, d, best, x, land.y - U.hold, los + U.seamTo, U.seam, dt);
        if (z.flat) return carryStep(state, d, best, x, los + 5, los + 12, -1.2, dt);
        return carryStep(state, d, best, x, land.y - U.hold, los + z.d1 + U.carry, U.over, dt);
      }
    }
    if (best && legs && z.flat && d.legs.on === best.id && best.y - los < 9) {
      // A cloud corner sits on his outside man, inside him, and carries a
      // slant in under him.
      const U = COVER.under;
      const p = ahead(state, best, U.lead + 0.1, U.see);
      const inside = best.x < state.ballX ? 1 : -1;
      const x = clamp(p.x + inside * U.squat, Math.max(0.8, z.x0 - 2.5), Math.min(FIELD_W - 0.8, z.x1 + 2.5));
      const y = p.vy > 2.5 && Math.abs(p.vx) < p.vy ? los + U.cloud + 0.5 : clamp(best.y + (p.vx * inside > 2 ? 0.3 : 0.5), los + U.cloud, los + 11);
      steer(d, x, y, dt, { speedFrac: 1 });
      return;
    }
    if (best) {
      const pr = kept && (z.flat || z.flatCurl) ? ahead(state, best, COVER.under.lead, 0.3) : project(best, legs ? COVER.under.lead : 0.3);
      if (z.flat && best.y - los > 9 && best.vy > 3) {
        // Cover 2 corner: squat, then sink under a vertical #1 to the hole.
        tx = pr.x;
        ty = Math.min(pr.y - 1.2, los + 12);
      } else if (z.seamFlat && best.vy > 3 && best.y - los > 5 && best.y - los < 16) {
        // Match: carry the vertical, staying on his inside hip.
        tx = pr.x + (pr.x < state.ballX ? 0.9 : -0.9);
        ty = pr.y - 0.4;
      } else if (z.robber) {
        tx = pr.x;
        ty = clamp(pr.y, los + 7, los + 13);
      } else {
        // Wall the receiver: get into the throwing lane in front of him.
        const lx = pr.x - qb.x;
        const ly = pr.y - qb.y;
        const l = hypot(lx, ly) || 1;
        const U = COVER.under;
        const wall = legs ? (z.flat ? U.squat : toFlat(state, best) || (kept && z.flatCurl) ? U.tight : best.y - los < 4 ? 1.3 : U.wall) : best.y - los < 4 ? 1.3 : 2.4;
        tx = pr.x - (lx / l) * wall;
        ty = pr.y - (ly / l) * wall;
        ty = Math.max(ty, los + 2.5);
      }
      if (pull) {
        const k = legs && (z.flat || toFlat(state, best)) ? 0.4 : 1;
        tx = lerp(tx, pull.x, pull.k * 0.35 * k);
        ty = lerp(ty, pull.y, pull.k * 0.2 * k);
      }
    } else if (pull) {
      tx = lerp(tx, pull.x, pull.k * 0.75);
      ty = lerp(ty, clamp(pull.y, los + 4, los + 12), pull.k * 0.5);
    }
    const pad = kept ? Math.max(2.5, COVER.sort.hand) : 2.5;
    tx = clamp(tx, Math.max(0.8, z.x0 - pad), Math.min(FIELD_W - 0.8, z.x1 + pad));
    ty = clamp(ty, los + 1.5, los + z.d1 + 2);
  }
  const far = hypot(tx - d.x, ty - d.y) > 4;
  if (noHelp) eyesOrRun(state, d, tx, ty);
  // (A spot that only drifts with the passer's stare isn't one to run with.)
  if (rules && !best && pull && COVER.sort.still) steer(d, tx, ty, dt, { speedFrac: far ? 1 : 0.85, still: true });
  else steer(d, tx, ty, dt, { speedFrac: far ? 1 : 0.85 });
}

function secondFrom(state, side) {
  const mine = state.receivers.filter((r) => (r.x < state.ballX ? -1 : 1) === side && r.status !== "blocking").sort((a, b) => Math.abs(b.x - state.ballX) - Math.abs(a.x - state.ballX));
  return mine[1] || null;
}

function outsideMost(state, side) {
  let best = null;
  for (const r of state.receivers) {
    if ((r.x < state.ballX ? -1 : 1) !== side || r.status === "blocking") continue;
    if (!best || Math.abs(r.x - state.ballX) > Math.abs(best.x - state.ballX)) best = r;
  }
  return best;
}

// Quarters safety: if #2 goes vertical, carry him; otherwise help over #1.
function quarterInsideRead(state, d, z) {
  const side = z.lx < state.ballX ? -1 : 1;
  const mine = state.receivers.filter((r) => (r.x < state.ballX ? -1 : 1) === side && r.status !== "blocking").sort((a, b) => Math.abs(b.x - state.ballX) - Math.abs(a.x - state.ballX));
  const two = mine[1];
  const one = mine[0];
  // #2 breaking in under him: he jumps it, and the post behind him is the
  // window quarters gives.
  if (two && state.ball.state === "held" && two.y - state.los > 6 && two.y - state.los < 16 && (state.ballX - two.x) * Math.sign(state.ballX - two.x) > 0 && Math.abs(two.vx) > 2.5 && Math.sign(two.vx) === Math.sign(state.ballX - two.x)) {
    d.ai.jump = two;
    return two;
  }
  d.ai.jump = null;
  if (two && two.y - state.los > 7 && two.vy > 2.5) return two;
  if (state.t > 1.0 + (state.physics === 2 ? SHIFT : 0) && one && one.y - state.los > 8) return one;
  return null;
}

// After the throw: break on the ball once the defender has read it.
export function reactToBall(state, d, dt) {
  if (!d.legs) return readBall(state, d, dt);
  snapNow = state;
  onBall = true;
  const out = readBall(state, d, dt);
  onBall = false;
  return out;
}

function readBall(state, d, dt) {
  guarded = !!state.free;
  const ball = state.ball;
  const tSince = state.t - ball.releaseT;
  let react = d.faceTarget ? d.ai.ballReact : d.ai.ballReact + 0.18;
  if (onBall && d.attrs.body === 2) react = readReact(state, d, react);
  if (tSince < react) return false;
  const remain = Math.max(0.05, ball.T - (state.t - ball.releaseT));
  const dx = ball.target.x - d.x;
  const dy = ball.target.y - d.y;
  const dist = hypot(dx, dy);
  const reach = d.attrs.speed * remain * 1.05 + 2;
  if (dist > reach + 6 && dist > 14) {
    // Out of the play: pursue the likely catch point for the tackle.
    steer(d, ball.target.x, ball.target.y + 2, dt, { arrive: false, speedFrac: 0.9 });
    d.faceTarget = null;
    return true;
  }
  d.faceTarget = null;
  // A throw at the line (a screen, a swing): he can't beat the ball there, so
  // he drives at full speed to where the receiver will be just after the
  // catch instead of pulling up on the spot.
  const r = ball.targetId ? state.byId[ball.targetId] : null;
  if (r && ball.target.y < state.los + 2 && dist > d.attrs.speed * remain) {
    const lead = Math.min(0.8, (dist - d.attrs.speed * remain) / d.attrs.speed);
    steer(d, ball.target.x + r.vx * lead, ball.target.y + r.vy * lead, dt, { arrive: false });
    return true;
  }
  steer(d, ball.target.x, ball.target.y, dt, { arrive: true });
  return true;
}

const FAKE_KIT = { biteOn, plan: deepPlan, jumps: (state, d) => d.ai.expand < MOF_EYES_SHARE && !seamCarried(state) };
export function coverageStep(state, d, dt) {
  coverStep(state, d, dt);
  if (state.solid) {
    untag();
    holdInside(state, d);
  }
  coverFace(state, d, dt);
}

function coverStep(state, d, dt) {
  guarded = !!state.free;
  snapNow = state;
  const a = d.ai.assign;
  if (state.ball.state === "air") {
    if (reactToBall(state, d, dt)) return;
  }
  if (d.ai.pc && fakeCover(state, d, dt, FAKE_KIT)) return;
  if (a.t === "man") return manCover(state, d, dt);
  if (a.t === "zone") return zoneCover(state, d, dt, state.zones[a.zone] || state.zones.hookMid);
  if (a.t === "spy") {
    const qb = state.qb;
    d.faceTarget = { x: qb.x, y: qb.y };
    steer(d, qb.x, Math.max(state.los + 4, qb.y + 6), dt);
  }
}
