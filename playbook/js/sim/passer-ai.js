// The passer. He works the read order the user set, one man at a time, and
// throws to the first who will be open when the ball gets there. Nobody left
// off the list is ever thrown to. When the rush gets to him first he finds
// something quick, gets out of the pocket, throws it away or goes down.
// His dice are his own stream (never state.rng).
import { FIELD_WIDTH, END_LINE_OPP, GRAVITY } from "../../../qb/js/sim/field.js";
import { clamp, rotateToward, angleDiff } from "../../../qb/js/sim/geom.js";
import { hypot, atan2 } from "../../../qb/js/sim/math.js";
import { speedOf } from "../../../qb/js/sim/players.js";
import { throwSpeed, launch, THROW_TYPES } from "../../../qb/js/sim/ball.js";
import { findLane, covers } from "./ball-carrier.js";
import { finalHeading } from "./pass-play.js";

const THINK_STEP = 0.1;
const LOOK_DT = 0.08; // seconds a step when he pictures where a route is going
const RELEASE_Z = 2.05;
const SHOT_FROM = 19; // yards downfield that make a throw a shot
const SHOT_HELP = 2; // yards from the ball a second defender has to stay for it to be one on one
const SHOTS = 0.35; // the share of snaps he takes one at his first read, covered one on one
const GLIMPSE = 0.6; // yards more open a man has to be for him to catch sight of him out of order, under pressure
const COVERED = 0.8; // yards of room or less that tell him at a glance that a read is not there
const QUICK_DEEP = 28; // the farthest downfield he can get it to with no time to step into it
const FORCES = 0.9; // the share of snaps he gives a covered man a chance at it, with only deep routes to pick from
const SHORT = 8; // yards downfield, or less, that make a read a short one
const CONTESTED = -0.5; // the least room he has to think he sees for that, in yards
const ESCAPES = 0.45; // the chance that he slips out of the pocket away from a rusher who is on him
const DIRTS = 0.6; // the chance, when he does not, that he gets it to the ground before he is hit; once he has held it past his last hitch he is ready to
const SPOTS = 0.68; // the share of rushers in front of him he sees come free
const BLIND = 0.36; // and of those who come from behind his eyes, or who showed something else before the snap
const IN_HIS_FACE = 3; // yards: a rusher loose this near him is why he threw it
const UNSEEN = 0.8; // the soonest he feels one he did not see, as a share of how soon he feels one he did; often it is too late
const HOT_FROM = 0.75; // how much of his drop he takes before anything makes him throw
const HOT_BY = 1.02; // and the longest that is, in seconds, on a deep drop: a man nobody blocks is there soon after
const BLIND_FROM = 1.05; // radians off where he is looking that a rusher is behind his eyes
const DIRT_REACH = 14; // the farthest receiver, in yards, whose feet he can put it at
const RUN_ROOM = 3.5; // yards he has to picture ahead of him before he tucks it

// Yards of room (at the catch, to the nearest defender) he wants before he
// lets it go: on a read in rhythm, once he has been through them all, and
// with somebody in his face.
export const DEFAULT_PASSER_PROFILE = {
  arm: 54,
  openBar: 2.4,
  lateBar: 1.6,
  hotBar: 1.6,
  misjudge: 0.8, // how far off he sees a window, yards (one standard deviation)
  dwell: 0.3, // seconds on a man who is not open before the next
  patience: 0.55, // and on a man who has not come out of his break yet
  windup: 0.22, // from making up his mind to letting it go
  placement: 0.45, // how far off he puts it, yards, on top of the engine's own error
  misses: 0.13, // the share of throws he just misses with
};

export function createPasserAi(dice, profile = DEFAULT_PASSER_PROFILE) {
  return {
    dice,
    profile,
    order: null,
    readIdx: 0,
    lookFrom: 0,
    activeReadId: null,
    throughReads: false,
    nextThink: 0,
    windup: null,
    bias: {},
    shot: {},
    spots: {},
    slips: {},
    dirts: dice.chance(DIRTS),
    threw: null,
    log: [],
    // How soon he feels the rush, how long he will hold it with nobody open and
    // how fast he gets through his reads differ from snap to snap.
    feels: clamp(dice.gauss(0.6, 0.16), 0.22, 0.95),
    holds: clamp(dice.gauss(2.1, 0.3), 1.4, 2.8),
    tempo: clamp(dice.gauss(1, 0.14), 0.7, 1.35),
    forces: dice.chance(FORCES),
  };
}

// The user's reads, in order: only men who are running a route and may catch it.
function readOrder(state) {
  const order = [];
  for (const id of state.passNode?.reads || []) {
    const p = state.byId[id];
    if (p && p.route && !p.route.block && (state.noFlags || p.eligible) && !order.includes(id)) order.push(id);
  }
  return order;
}

// Where a receiver will be `T` seconds from now, running the route as he runs
// it: up to speed, and through his breaks at the pace his legs allow.
function forecast(state, r, T) {
  const rt = r.route;
  let { x, y, vx, vy } = r;
  if (r.status === "settled") return { x, y, broke: true, onLast: true };
  const pts = rt.pts;
  const last = pts.length - 1;
  let idx = rt.idx;
  let out = rt.finished;
  let broke = idx > 0 || out;
  let left = T - Math.max(0, rt.delay + (r.releaseDelay || 0) * 0.6 - state.t);
  const top = r.attrs.speed;
  const turn = r.attrs.decel * (0.75 + 0.35 * r.attrs.agility);
  while (left > 0) {
    const dt = Math.min(LOOK_DT, left);
    left -= dt;
    const wp = pts[Math.min(idx, last)];
    let wx;
    let wy;
    let v = top * wp.pace;
    if (out) {
      const h = finalHeading(r);
      if ((h.x < 0 && x < 3) || (h.x > 0 && x > FIELD_WIDTH - 3) || y > END_LINE_OPP - 2.5) return { x, y, broke: true, onLast: true };
      wx = h.x;
      wy = h.y;
    } else {
      const spot = wp.stop && rt.sitSpot && idx === last ? rt.sitSpot : wp;
      wx = spot.x - x;
      wy = spot.y - y;
      const d = hypot(wx, wy);
      if (d < (wp.cut ? 0.9 : wp.stop ? 0.6 : 1.1)) {
        broke = true;
        if (idx < last) idx += 1;
        else if (wp.stop) return { x: spot.x, y: spot.y, broke, onLast: true };
        else out = true;
        continue;
      }
      if (wp.stop && idx === last) v = Math.min(v, Math.sqrt(2 * r.attrs.decel * d));
      wx /= d;
      wy /= d;
    }
    let dvx = wx * v - vx;
    let dvy = wy * v - vy;
    const dv = hypot(dvx, dvy);
    const most = (vx * wx + vy * wy > 0.85 * hypot(vx, vy) && v > hypot(vx, vy) ? r.attrs.accel : turn) * dt;
    if (dv > most) {
      dvx *= most / dv;
      dvy *= most / dv;
    }
    vx += dvx;
    vy += dvy;
    x += vx * dt;
    y += vy * dt;
  }
  return { x, y, broke, onLast: idx === last };
}

// How near defender `d` can be to a spot `t` seconds from now, if the ball is
// thrown there now: he keeps going until he has seen it, then drives on it.
function nearIn(d, x, y, t) {
  const react = Math.min(t, d.faceTarget ? d.ai.ballReact : d.ai.ballReact + 0.18);
  const dx = x - d.x - d.vx * react;
  const dy = y - d.y - d.vy * react;
  const dist = hypot(dx, dy);
  if (dist < 0.05) return 0;
  const toward = clamp((d.vx * dx + d.vy * dy) / dist, -4, d.attrs.speed);
  return t <= react ? dist : Math.max(0, dist - covers(toward, d.attrs.speed, d.attrs.accel * 1.2, t - react));
}

function windowOf(state, r, type) {
  const qb = state.qb;
  let T = 0.6;
  let P = null;
  let dist = 0;
  const arm = state.knobs.arm;
  for (let i = 0; i < 3; i++) {
    P = forecast(state, r, T);
    dist = hypot(P.x - qb.x, P.y - qb.y);
    T = Math.max(0.18, dist / throwSpeed(type, dist, arm));
  }
  const depth = P.y - state.los;
  const oob = P.x < 1.1 || P.x > FIELD_WIDTH - 1.1 || P.y > END_LINE_OPP - 0.8;
  const vz = (THROW_TYPES[type].catchZ - RELEASE_Z + 0.5 * GRAVITY * T * T) / T;
  let sep = 6;
  let next = 6;
  let by = null;
  for (const d of state.defense) {
    if (d.rush || d.down > 0) continue;
    let gap = nearIn(d, P.x, P.y, T);
    // Somebody under it, in the throwing lane, is as good as somebody on the man.
    const k = ((d.x - qb.x) * (P.x - qb.x) + (d.y - qb.y) * (P.y - qb.y)) / Math.max(1, dist * dist);
    if (k > 0.2 && k < 0.92) {
      const s = k * T;
      const z = RELEASE_Z + vz * s - 0.5 * GRAVITY * s * s;
      if (z < d.attrs.reach + 0.3) gap = Math.min(gap, 1.5 * Math.max(0, nearIn(d, qb.x + (P.x - qb.x) * k, qb.y + (P.y - qb.y) * k, s) - 0.5));
    }
    if (gap < sep) {
      next = sep;
      sep = gap;
      by = d.id;
    } else if (gap < next) next = gap;
  }
  return { P: { x: P.x, y: P.y }, broke: P.broke, onLast: P.onLast, type, dist, T, depth, sep: oob ? 0 : sep, alone: next > SHOT_HELP, by, oob };
}

// The better of a throw on a line and one with some air under it.
export function evaluateWindow(state, r) {
  const far = hypot(r.x - state.qb.x, r.y - state.qb.y);
  const depth = r.y - state.los;
  const flat = far < 32 ? windowOf(state, r, "bullet") : null;
  if (depth < 7 && flat) return flat;
  const air = windowOf(state, r, depth >= 17 || far > 26 ? "lob" : "touch");
  return flat && flat.sep >= air.sep - 0.4 ? flat : air;
}

function look(ai, state, r) {
  const w = evaluateWindow(state, r);
  if (ai.bias[r.id] === undefined) {
    ai.bias[r.id] = ai.dice.gauss(0, ai.profile.misjudge);
    ai.shot[r.id] = ai.dice.chance(SHOTS / (1 + ai.order.indexOf(r.id)));
  }
  const rushed = state.pressure.level === "clean" ? 0 : 0.25;
  w.seen = w.oob || w.dist > ai.profile.arm ? -1 : w.sep + ai.bias[r.id] + (rushed ? ai.dice.gauss(0, rushed) : 0);
  // A long throw has to be more open: more can go wrong on the way. So does
  // one at the line, or it is a catch for nothing, and one to a man with a
  // better part of his route still to run.
  w.need = 0.08 * clamp(w.depth - 10, 0, 20) + 0.6 * clamp(4.5 - w.depth, 0, 5) + (w.onLast ? 0 : 0.8);
  // Deep with one man on him and no help near: now and then he lets him go and get it.
  w.shot = ai.shot[r.id] && w.seen > -1 && w.depth >= SHOT_FROM && w.alone && !!w.by && state.byId[w.by].ai.assign.t === "man";
  if (w.shot) w.need = -9;
  return w;
}

function turnEyes(ai, state, id, dt) {
  const r = id && state.byId[id];
  if (!state.qbEyes) state.qbEyes = { id: null, targetId: null, x: state.qb.x, y: state.qb.y + 10, angle: Math.PI / 2, since: 0, stare: 0, follow: true };
  const eyes = state.qbEyes;
  if (!r) return;
  if (eyes.id !== id) {
    eyes.id = id;
    eyes.targetId = id;
    eyes.since = state.t;
    eyes.stare = 0;
  }
  ai.activeReadId = id;
  eyes.x = r.x;
  eyes.y = r.y;
  const want = atan2(r.y - state.qb.y, r.x - state.qb.x);
  eyes.angle = rotateToward(eyes.angle, want, state.knobs.eyeSpeed * dt);
  if (Math.abs(angleDiff(eyes.angle, want)) < 0.2) eyes.stare = Math.min(1.2, eyes.stare + dt);
}

function cock(ai, state, id, why, quick = false) {
  ai.windup = { id, why, at: state.t + (quick ? 0.6 : 1) * ai.profile.windup };
}

const gapTo = (men, p) => men.reduce((m, d) => Math.min(m, hypot(d.x - p.x, d.y - p.y)), Infinity);

// Why he threw it, as anybody watching would say it: the rush only counts when
// somebody is on him. Otherwise it went to whichever read that man is.
function reason(ai, state) {
  const { id, why } = ai.windup;
  if (why === "hot" || (why === "pressure" && (state.escape || gapTo(state.rushers.filter((d) => d.rush.phase !== "engaged"), state.qb) < IN_HIS_FACE))) return why;
  return why === "pressure" ? `read${ai.order.indexOf(id) + 1}` : why;
}

function letGo(ai, state) {
  const { id } = ai.windup;
  const { qb, pressure } = state;
  const r = state.byId[id];
  const w = evaluateWindow(state, r);
  const moving = !!state.escape || speedOf(qb) > 2.5;
  const why = reason(ai, state);
  // Where he puts it.
  const off = ai.profile.placement * (0.7 + w.dist / 16) * (ai.dice.chance(ai.profile.misses) ? 2.6 : 1);
  const aim = { x: clamp(w.P.x + ai.dice.gauss(0, off), 0.6, FIELD_WIDTH - 0.6), y: w.P.y + ai.dice.gauss(0, off) };
  launch(state, aim, w.type, { targetId: id, pressure: pressure.level, hit: pressure.ttc < 0.22, platform: moving ? "moving" : state.qbSet ? "set" : "dropping", eyeAngle: state.qbEyes.angle }, state.rng);
  state.phase = "air";
  state.throwInfo = { t: state.t, targetId: id, type: w.type, aim, open: w.sep, sep: gapTo(state.defense, r), depth: w.depth, why, throwaway: false };
  ai.windup = null;
  ai.threw = { id, t: state.t, why, type: w.type };
  ai.log.push({ t: state.t, kind: "throw", targetId: id, why, open: w.sep });
}

// Out of bounds from outside the tackles; from the pocket, where nobody can
// catch it but near `near`: at his feet, or well past him when he is deep.
function throwAway(ai, state, why, near = null) {
  const qb = state.qb;
  const right = state.escape ? state.escape.dir > 0 : qb.x > FIELD_WIDTH / 2;
  const past = near && hypot(near.x - qb.x, near.y - qb.y) > DIRT_REACH;
  const aim = past
    ? { x: near.x + Math.sign(near.x - FIELD_WIDTH / 2) * 4, y: Math.min(near.y + near.vy + 9, END_LINE_OPP + 3) }
    : near ? { x: near.x + near.vx * 0.5, y: Math.max(state.los + 0.5, near.y + near.vy * 0.5 - 2.5) } : { x: right ? FIELD_WIDTH + 2 : -2, y: Math.max(state.los + 4, qb.y + 9) };
  const type = past ? "lob" : "touch";
  launch(state, aim, type, { throwaway: true, pressure: state.pressure.level, platform: "moving", eyeAngle: 0, noError: true }, state.rng);
  state.phase = "air";
  state.throwInfo = { t: state.t, targetId: null, type, aim, throwaway: true, why };
  ai.threw = { id: null, t: state.t, why };
  ai.log.push({ t: state.t, kind: "throwaway", why });
}

// Out of the pocket, away from whoever is closest, eyes still downfield.
function getOut(ai, state) {
  const qb = state.qb;
  const from = state.pressure.rusherId ? state.byId[state.pressure.rusherId] : null;
  let dir = from && Math.abs(from.x - qb.x) > 0.4 ? Math.sign(qb.x - from.x) : ai.dice.chance(0.5) ? 1 : -1;
  if (qb.x < 9) dir = 1;
  else if (qb.x > FIELD_WIDTH - 9) dir = -1;
  state.escape = { dir, up: from && from.y < qb.y ? 0.45 : 0.05, t0: state.t };
  state.scramble = { t0: state.t };
  state.qbSet = true;
}

// The end he was rolling to is coming at him: he stops short of him and reads from there.
function pullUp(state) {
  state.pulledUp = true;
  state.qbSet = true;
  state.setPoint = { x: state.qb.x, y: state.qb.y };
}

function takeOff(ai, state) {
  state.qbRunner = true;
  ai.activeReadId = null;
  ai.log.push({ t: state.t, kind: "run" });
}

// Outside the tackles, where he may throw it out of bounds.
const outside = (state, qb) => Math.abs(qb.x - state.ballX) > 4.2;

function nearest(state, order) {
  let best = null;
  let at = 45;
  for (const id of order) {
    const r = state.byId[id];
    const d = hypot(r.x - state.qb.x, r.y - state.qb.y);
    if (d < at && r.status !== "check") {
      at = d;
      best = r;
    }
  }
  return best;
}

function onTheMove(ai, state, order) {
  const qb = state.qb;
  const since = state.t - state.escape.t0;
  if (since < 0.3) return;
  const best = pickBest(ai, state, order, 2.2);
  if (best) return cock(ai, state, best.id, "pressure", true);
  const lane = findLane(state, qb);
  if (lane.gain > RUN_ROOM - 1.2 * since) return takeOff(ai, state);
  const boxedIn = state.pressure.ttc < 0.42 || qb.x < 3.5 || qb.x > FIELD_WIDTH - 3.5 || since > 1.7;
  if (outside(state, qb) && boxedIn && ai.dice.chance(0.6)) throwAway(ai, state, "pressure");
}

// The most open man on the list, an earlier read when it is close.
function pickBest(ai, state, order, bar) {
  let best = null;
  for (let i = 0; i < order.length; i++) {
    const r = state.byId[order[i]];
    if (r.status === "check") continue;
    const w = look(ai, state, r);
    if (!w.broke && w.depth < 8) continue;
    const score = Math.min(w.seen, 3.2) - w.need - 0.15 * i;
    if (w.seen >= bar + w.need && (!best || score > best.score)) best = { id: order[i], score, i };
  }
  return best;
}

// The least covered man, for a jump ball. Only when every read is deep: with
// somebody short to come back to he never needs one.
function fiftyFifty(ai, state, order) {
  let best = null;
  let most = CONTESTED;
  for (const id of order) {
    const r = state.byId[id];
    if (r.status === "check") continue;
    const w = look(ai, state, r);
    if (w.depth < SHORT) return null;
    if (w.oob || w.depth > QUICK_DEEP || w.seen <= most) continue;
    most = w.seen;
    best = id;
  }
  return best;
}

// How much of his feel for the rush he has for this man: all of it when he sees
// him coming. Decided once, when that man is nearly on his way.
function spotted(ai, state, d) {
  if (ai.spots[d.id] === undefined) {
    const off = Math.abs(angleDiff(state.qbEyes.angle, atan2(d.y - state.qb.y, d.x - state.qb.x)));
    const seen = ai.dice.chance(d.ai.rotateDelay > 0 || (d.rush.blockerId && off > BLIND_FROM) ? BLIND : SPOTS);
    ai.spots[d.id] = seen ? 1 : ai.dice.range(0, UNSEEN);
  }
  return ai.spots[d.id];
}

// Whether he can get away from this one.
function slips(ai, d) {
  const id = d ? d.id : "none";
  if (ai.slips[id] === undefined) ai.slips[id] = ai.dice.chance(ESCAPES);
  return ai.slips[id];
}

// With somebody in his face there is no time for the whole list: his first
// read (the hot man when it is a blitz), the man he is on, the next one, and
// the checkdown. A run switched to a pass has no pass step until somebody gets a route.
function quickList(ai, order, node, hot) {
  const i = Math.min(ai.readIdx, order.length - 1);
  const ids = [hot ? node?.hotId : order[0], order[i], order[i + 1], node?.checkdownId];
  return ids.filter((id, k) => order.includes(id) && ids.indexOf(id) === k);
}

export function passerAiStep(ai, state, dt) {
  if (state.phase !== "live" || state.ball.state !== "held" || state.qbRunner || ai.threw) return;
  if (!ai.order) ai.order = readOrder(state);
  const { order, profile } = ai;
  const { t, drop, pressure } = state;
  turnEyes(ai, state, ai.windup ? ai.windup.id : order[Math.min(ai.readIdx, order.length - 1)], dt);

  if (ai.windup) {
    if (t >= ai.windup.at) letGo(ai, state);
    return;
  }
  if (t < ai.nextThink) return;
  ai.nextThink = t + THINK_STEP;
  if (state.escape) return onTheMove(ai, state, order);

  const earliest = state.pulledUp ? 0 : drop.setTime * (0.92 + 0.35 * (ai.tempo - 1));
  const node = state.passNode;

  // A rusher nobody has: the hot man first, then down the list, whoever is open now.
  const free = pressure.rusherId ? state.byId[pressure.rusherId] : null;
  const unblocked = free && free.rush.phase === "free" && !free.rush.blockerId && !(t < free.ai.comesAt);
  const hot = unblocked && pressure.ttc < ai.feels + 0.5 && spotted(ai, state, free) === 1;
  const feels = free && pressure.ttc < ai.feels + 0.5 ? ai.feels * spotted(ai, state, free) : ai.feels;
  if (t > (drop.fake ? drop.fake + 0.15 : Math.min(drop.setTime * HOT_FROM, HOT_BY)) && (hot || pressure.ttc < feels)) {
    for (const id of quickList(ai, order, node, hot)) {
      const r = state.byId[id];
      if (r.status === "check") continue;
      const w = look(ai, state, r);
      if (w.depth < QUICK_DEEP && w.seen >= profile.hotBar + w.need) return cock(ai, state, id, hot ? "hot" : "pressure", true);
    }
    const open = pickBest(ai, state, order, profile.hotBar + GLIMPSE);
    if (open) return cock(ai, state, open.id, "pressure", true);
    if (hot && state.bootSide && !state.qbSet && !outside(state, state.qb)) return pullUp(state);
    if (pressure.ttc < feels) {
      if (outside(state, state.qb)) return throwAway(ai, state, "pressure");
      const contested = ai.forces && fiftyFifty(ai, state, order);
      if (contested) return cock(ai, state, contested, "pressure", true);
      if (t > 1.1 && findLane(state, state.qb).gain > RUN_ROOM + 1) return takeOff(ai, state);
      if (slips(ai, free)) return getOut(ai, state);
      const near = pressure.ttc < 0.45 && nearest(state, order);
      if (near && (ai.dirts || t > state.lastBeat)) return throwAway(ai, state, "pressure", near);
    }
  }
  if (t < earliest) return;

  // Before he starts down the list: is a man further down it alone deep?
  if (!ai.lookFrom) {
    for (let i = 1; i < order.length; i++) {
      const r = state.byId[order[i]];
      if (r.status !== "check" && look(ai, state, r).shot) return cock(ai, state, r.id, `read${i + 1}`);
    }
  }

  if (!ai.throughReads && order.length) {
    const id = order[ai.readIdx];
    const r = state.byId[id];
    if (!ai.lookFrom) ai.lookFrom = t;
    const w = r.status === "check" ? null : look(ai, state, r);
    // He throws it as the man comes out of his break, not while he is still
    // running at the coverage; a man going deep needs time to get there.
    const ready = w && (w.broke || w.depth >= 14);
    if (ready && w.seen >= profile.openBar + w.need) return cock(ai, state, id, `read${ai.readIdx + 1}`);
    if (t - ai.lookFrom < (!ready ? profile.patience : w.seen < COVERED ? profile.dwell / 2 : profile.dwell) * ai.tempo) return;
    ai.lookFrom = t;
    if (ai.readIdx < order.length - 1) {
      ai.readIdx += 1;
      return;
    }
    ai.throughReads = true;
  }

  // Nobody came open in order. Whoever has the most room, for less and less
  // of it, and then it is time to go.
  const late = clamp((t - state.lastBeat) / 1.2, 0, 1);
  const best = pickBest(ai, state, order, profile.lateBar - 0.8 * late);
  if (best) return cock(ai, state, best.id, best.id === node?.checkdownId ? "checkdown" : best.i === ai.readIdx ? `read${best.i + 1}` : "lateRead");
  if (t > drop.setTime + (order.length ? ai.holds : 0.6)) {
    const contested = ai.forces && fiftyFifty(ai, state, order);
    if (contested) return cock(ai, state, contested, "lateRead");
    if (findLane(state, state.qb).gain > RUN_ROOM - 1) return takeOff(ai, state);
    getOut(ai, state);
  }
}
