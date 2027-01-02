// Reading the lane a throw has to travel, on solid bodies (state.solid).
// ball-body.js laneRisk says how likely a throw is touched on the way. From
// that the passer may take the ball that gets past a body, or move his lead
// a little inside what the receiver can still catch, and what risk is left
// counts against how open the man is. He does it sparingly: a throw into a
// plainly covered window goes in as it is. engine.js autoThrowType,
// leadPoint, catchContest and readSnapshot ask here.

import { clamp } from "./geom.js";
import { hypot } from "./math.js";
import { FIELD_WIDTH, END_LINE_OPP, GRAVITY } from "./field.js";
import { solveArc, throwFeel, feelZ, aheadOfBreak } from "./ball.js";
import { laneRisk, flightOn } from "./ball-body.js";
import { contestRoom } from "./catch-body.js";
import { raceTo, roomAt, reactOf, lateFor, readLanesWith, inLane, shortOf } from "./ball-read.js";

export const LANE_READ = {
  on: true,
  // Where the risk comes from (a test may put its own here).
  risk: laneRisk,
  // Risk under `from` leaves the throw as it is, and so does risk over
  // `shut`: that window is plainly covered, and a throw pressed into it
  // stays as it is through the windup. From `flag` up the man in the way is
  // named (catchContest's `lane`, throwInfo.lane).
  from: 0.12,
  shut: 0.5,
  flag: 0.1,
  // Nor is a throw worked round a body when the defender at the catch is
  // there this many seconds early.
  covered: -0.12,
  // Share of the risk charged to the picture, risk let go free, and what
  // the chance of a pick on the way costs on top.
  charge: 1,
  free: 0,
  pick: 1,
  lift: 0, // added to every picture, to hold the scale where it was
  // How often a throw at each point of the picture's scale is caught.
  scale: [-0.3, 0, 0.2, 0.4, 0.6, 0.8, 1.0, 1.2, 1.4, 1.8],
  odds: [0.02, 0.12, 0.22, 0.36, 0.52, 0.69, 0.78, 0.84, 0.88, 0.93],
  // Another ball. What each costs in odds beyond the race to the catch, and
  // how much better it has to be.
  cost: { bullet: 0.03, touch: 0.03, lob: 0.08 },
  gain: 0.05,
  otherRisk: 0.2, // risk under which the ball stays the same
  otherFrom: 4, // yards downfield under which the ball stays the same
  lobFrom: 9, // and under which nobody lobs it over a man
  // Moving the lead: yards tried either way, the odds each yard costs, and
  // how much better the spot has to be.
  steps: [0.4, 0.6],
  perYard: 0.04,
  perYardSet: 0.08,
  shiftGain: 0.04,
  shiftDrop: 0.08, // least risk a moved lead has to take off
  shiftFrom: 0.4, // seconds of flight under which the lead stays
  reach: 1.1, // yards a second of flight he can give
  mostSet: 0.4, // most for a man standing or jogging
  // For a man in stride the flight is timed to the moved spot, so he meets
  // it without breaking stride: a little longer for a spot further on, a
  // little shorter for one sooner. Most share of the flight taken off and
  // added, and most yards off his path.
  quick: 0.1,
  slow: 0.12,
  side: 0.45,
  short: 0.2, // most yards further off the ball he may be left
  guess: 0.1, // how far ahead of his break (ball.js aheadOfBreak) a lead may still move
  knocked: 0.4, // seconds since another body knocked him under which it stays
  tangled: 0.15, // seconds held up by another body past which his throw stays
  edge: 3, // yards inside the sideline a lead moved outward keeps
  deep: 3, // and inside the end line
  // The answer key's scan: one look at the plain throw, less `eased` of
  // the risk where the passer would work round it.
  eased: 0.4,
  // While a lane reads under `watch`, the scan looks down it once in
  // `every` moments; from there up, at every one.
  every: 3,
  watch: 0.05,
  // The answer key (oracle.js). A moment is judged with `steady` of what the
  // lane costs at the moments beside it, so a gap open for an instant isn't
  // chosen. A beat touched on the way `blocked` of the time gives way to the
  // other beat, touched `clear` of the time or less and worth up to `give` less.
  steady: 0.5,
  blocked: 0.375,
  clear: 0.125,
  give: 0.15,
};

const KINDS = ["bullet", "touch", "lob"];
// Throws laid out by the play itself.
const FIXED = new Set(["bubble", "screen", "tunnel", "shovel"]);
const CLEAR = { risk: 0, pick: 0, by: null };

export const readsLanes = (state) => LANE_READ.on && flightOn(state) && state.phase === "live" && !!state.qb && !!state.defense && !!state.pressure;

// ------------------------------------------------------------ the scale

function along(X, Y, x) {
  if (x <= X[0]) return Y[0];
  for (let i = 1; i < X.length; i++) if (x <= X[i]) return Y[i - 1] + ((Y[i] - Y[i - 1]) * (x - X[i - 1])) / (X[i] - X[i - 1]);
  return Y[X.length - 1];
}
// engine.js readSnapshot's scale.
const scaleOf = (late) => 0.7 + 1.6 * late;
export const oddsAt = (open) => along(LANE_READ.scale, LANE_READ.odds, open);

// The picture's `open` once `risk` of the throws are touched on the way.
export function throughLane(open, risk, pick = 0) {
  const K = LANE_READ;
  const top = clamp(open + K.lift, 0, 1.4);
  const k = clamp((risk - K.free) * K.charge + pick * K.pick, 0, 1);
  if (k <= 0) return top;
  // (Past the top of the scale a wide-open man keeps a little in hand.)
  const p = oddsAt(Math.min(open + K.lift, K.scale[K.scale.length - 1])) * (1 - k);
  return clamp(Math.min(top, along(K.odds, K.scale, p)), 0, 1.4);
}

// ------------------------------------------------------------ one look

// What was worked out for this moment of this snap. Only ever reused for
// the same field, so it saves work and changes nothing.
const memo = { s: null, t: -1, print: 0, src: null, men: new Map() };

function printOf(state) {
  let h = state.pressure.level === "hurried" ? 7 : state.pressure.level === "muddy" ? 5 : 3;
  if (state.platform === "dropping") h += 11;
  else if (state.platform === "moving") h += 13;
  if (state.knobs) h += (state.knobs.arm || 1) * 17;
  // (On the run his feet set the arm, apart from where his body is going.)
  const f = state.free;
  if (f) {
    h += 211;
    const c = f.carry;
    const p = f.throwPress && f.throwPress.carry;
    if (c) h += (c.vx || 0) * 1.3 + (c.vy || 0) * 2.9 + (c.speed || 0) * 0.7;
    if (p) h += 401 + (p.vx || 0) * 1.9 + (p.vy || 0) * 3.7 + (p.speed || 0) * 0.3;
  }
  if (state.laneShut) h += 101;
  // (laneRisk allows for what is left of the windup.)
  if (state.throwQueue && state.throwQueue.releaseT !== undefined) h += 307 + state.throwQueue.releaseT;
  if (state.qbEyes && state.qbEyes.angle) h += state.qbEyes.angle;
  const D = state.defense;
  for (let i = 0; i < D.length; i++) {
    const p = D[i];
    h = h * 1.0000001 + p.x * 3.1 + p.y * 7.3 + p.vx * 1.7 + p.vy * 2.3 + (p.facing || 0) + (p.faceTarget ? 0.5 : 0) + (p.down > 0 ? 1 : 0);
  }
  const O = state.offense || [];
  for (let i = 0; i < O.length; i++) h = h * 1.0000001 + O[i].x * 3.1 + O[i].y * 7.3 + O[i].vx * 1.7 + O[i].vy * 2.3;
  return h;
}
function lookAt(state, r) {
  const print = printOf(state);
  if (memo.s !== state || memo.t !== state.t || memo.print !== print || memo.src !== LANE_READ.risk) {
    memo.s = state;
    memo.t = state.t;
    memo.print = print;
    memo.src = LANE_READ.risk;
    memo.men.clear();
  }
  let m = memo.men.get(r);
  if (!m) memo.men.set(r, (m = { kinds: {}, pick: null }));
  return m;
}
// Forgets what was worked out (after retuning).
export function forgetLanes() {
  memo.s = null;
  memo.men.clear();
}

function arcTo(state, r, P, type, how) {
  return solveArc(state.qb, P, type, how.arm(state, r, P, type), undefined, feelZ(throwFeel(state, r.id), type));
}

// laneRisk for a throw to `r` coming down at `P`.
const FROM = { x: 0, y: 0 };
const TO = { x: 0, y: 0, z: 0, id: null, T: 0 };
export function riskTo(state, r, P, type, arc) {
  FROM.x = state.qb.x;
  FROM.y = state.qb.y;
  TO.x = P.x;
  TO.y = P.y;
  TO.z = arc.catchZ;
  TO.id = r.id;
  TO.T = arc.T;
  const out = LANE_READ.risk(state, FROM, TO, type);
  return out && out.risk > 0 ? { risk: Math.min(1, out.risk), pick: clamp(out.pick || 0, 0, 1), by: out.by ?? null } : CLEAR;
}

function fixed(state, r) {
  const key = (r.route && r.route.key) || r.routeKey;
  if (FIXED.has(key) || (r.route && r.route.legal) || (state.drop && state.drop.shovel)) return true;
  const sc = state.screen;
  return !!sc && (sc.targetId === r.id || !!(sc.men && sc.men[r.id]) || !!(sc.rules && sc.rules.id === r.id));
}
// A man held up by another body has no yards to give.
function tangled(state, r) {
  const run = r.route && r.route.run;
  if ((r.contact && r.contact.until > state.t) || (r.held !== undefined && r.held < 1)) return true;
  const G = run && run.give;
  return !!G && (G.stuck > LANE_READ.tangled || !!G.slip);
}
// Whether he has the time and the feet to work a throw round a body.
const canShape = (state, r) => state.pressure.level !== "hurried" && !state.scramble && !(state.laneShut && state.laneShut === r.id) && !fixed(state, r) && !tangled(state, r);
const worthShaping = (risk) => risk >= LANE_READ.from && risk <= LANE_READ.shut;

// Seconds late, as the contest at the catch now plays out (catch-body.js).
const lateNow = (room, air) => lateFor(contestRoom(room, air), air);
function raceOf(state, r, c) {
  const got = raceTo(state, c.P, c.arc.T, r.id, c.type);
  if (got.by !== null) got.late = lateNow(got.room, c.P.y - state.los);
  return got;
}
function race(state, r, c) {
  if (!c.race) c.race = raceOf(state, r, c);
  return c.race;
}
const worth = (late, lane) => oddsAt(scaleOf(late)) * (1 - Math.min(1, lane.risk + lane.pick * LANE_READ.pick));

function plainKind(state, r, type, how) {
  const P = how.lead(state, r, type);
  const arc = arcTo(state, r, P, type, how);
  const lane = riskTo(state, r, P, type, arc);
  return { type, P, arc, lane, was: lane, shift: null, race: null, plain: P, plainArc: arc };
}

// The throw of one kind, its lead moved where that finds a cleaner lane.
function kindOf(state, r, m, type, how) {
  let c = m.kinds[type];
  if (c) return c;
  c = m.kinds[type] = plainKind(state, r, type, how);
  if (worthShaping(c.lane.risk) && c.arc.T >= LANE_READ.shiftFrom && canShape(state, r) && !(how.moving && how.moving(state, r, type))) moveLead(state, r, c, how);
  return c;
}

// The same arc flown in `k` times the time.
function timed(arc, k) {
  const T = arc.T * k;
  const vz0 = (arc.catchZ - arc.releaseZ + 0.5 * GRAVITY * T * T) / T;
  return { ...arc, T, vh: arc.dist / T, vz0, apex: vz0 > 0 ? arc.releaseZ + (vz0 * vz0) / (2 * GRAVITY) : arc.releaseZ };
}

function moveLead(state, r, c, how) {
  const K = LANE_READ;
  const qb = state.qb;
  const P = c.P;
  const dist = c.arc.dist || 1;
  // Only a throw he can put where he wants it, to a man running freely.
  if (state.pressure.level === "muddy" || aheadOfBreak(state, r, 0.2 + dist * 0.034) > K.guess) return;
  const G = r.route && r.route.run && r.route.run.give;
  if (G && state.t - G.hit < K.knocked) return;
  const base = race(state, r, c);
  if (base.late < K.covered) return;
  // Across the line of the throw, away from the man in it first.
  let ax = -(P.y - qb.y) / dist;
  let ay = (P.x - qb.x) / dist;
  const man = c.lane.by != null && state.byId ? state.byId[c.lane.by] : null;
  if (man && (man.x - qb.x) * ax + (man.y - qb.y) * ay > 0) {
    ax = -ax;
    ay = -ay;
  }
  // His way and pace where the ball comes down.
  let ux = r.vx || 0;
  let uy = r.vy || 0;
  if (how.ahead) {
    const A = how.ahead(state, r, c.arc.T - 0.1);
    const Z = how.ahead(state, r, c.arc.T + 0.1);
    ux = (Z.x - A.x) / 0.2;
    uy = (Z.y - A.y) / 0.2;
  }
  const v = hypot(ux, uy);
  const runs = v > 3;
  if (runs) {
    ux /= v;
    uy /= v;
  }
  const most = Math.min(runs ? Infinity : K.mostSet, K.reach * c.arc.T);
  const per = runs ? K.perYard : K.perYardSet;
  const d = base.by != null ? state.byId[base.by] : null;
  const air = P.y - state.los;
  const near = d && base.room < 6;
  let own = null;
  let off = null;
  const edge = Math.min(K.edge, P.x, FIELD_WIDTH - P.x);
  const end = Math.max(P.y, END_LINE_OPP - K.deep);
  let best = worth(base.late, c.lane) + K.shiftGain;
  let got = null;
  const tryAt = (dx, dy) => {
    let on = 0;
    if (runs) {
      // No further along his path than the timing of the flight makes up.
      on = clamp(dx * ux + dy * uy, -K.quick * c.arc.T * v, K.slow * c.arc.T * v);
      const wide = clamp(dy * ux - dx * uy, -K.side, K.side);
      dx = ux * on - uy * wide;
      dy = uy * on + ux * wide;
    }
    const len = hypot(dx, dy);
    if (len < 0.25) return;
    const Q = { x: P.x + dx, y: P.y + dy };
    if (Q.x < edge || Q.x > FIELD_WIDTH - edge || Q.y > end) return;
    let arc = arcTo(state, r, Q, c.type, how);
    let pace = 1;
    if (runs) {
      pace = (c.arc.T + on / v) / arc.T;
      arc = timed(arc, pace);
    }
    const lane = riskTo(state, r, Q, c.type, arc);
    if (c.lane.risk - lane.risk < K.shiftDrop) return;
    const cost = per * len;
    if (worth(base.late, lane) - cost <= best) return;
    let late = base.late;
    if (near) {
      if (own === null) own = roomAt(state, d, P, c.arc.T, reactOf(d), r.id, c.type);
      late += lateNow(Math.max(0, base.room + roomAt(state, d, Q, arc.T, reactOf(d), r.id, c.type) - own), air) - lateNow(base.room, air);
    }
    const w = worth(late, lane) - cost;
    if (w <= best) return;
    // He has to get there about as well as he would have.
    if (off === null) off = shortOf(state, r, P, c.arc.T);
    if (shortOf(state, r, Q, arc.T) > off + K.short) return;
    best = w;
    got = { Q, arc, lane, late, pace };
  };
  let tried = 0;
  for (const s of K.steps) {
    const len = Math.min(s, most);
    if (len < tried + 0.15) break;
    tried = len;
    tryAt(ax * len, ay * len);
    tryAt(-ax * len, -ay * len);
    // (Along his path, where that isn't the same way.)
    if (runs && Math.abs(ux * ax + uy * ay) < 0.8) {
      tryAt(ux * len, uy * len);
      tryAt(-ux * len, -uy * len);
    }
  }
  if (!got) return;
  c.P = got.Q;
  c.arc = got.arc;
  c.lane = got.lane;
  c.pace = got.pace;
  c.shift = { x: got.Q.x - P.x, y: got.Q.y - P.y };
  c.race = { late: got.late, by: base.by, room: base.room };
}

// The ball to throw, starting from `plain`, the kind the route asks for.
// `get(type)` gives the throw of a kind and `peek(type)` its lane.
function choose(state, r, plain, get, peek) {
  const K = LANE_READ;
  const first = get(plain);
  let c = first;
  if (!worthShaping(first.lane.risk) || first.lane.risk < K.otherRisk || !canShape(state, r) || first.plain.y - state.los < K.otherFrom) return c;
  const late = race(state, r, first).late;
  if (late < K.covered) return c;
  let best = worth(late, first.lane) + K.gain;
  for (const type of KINDS) {
    if (type === plain || (type === "lob" && first.P.y - state.los < K.lobFrom)) continue;
    // (A first look at the same spot saves working out another lead.)
    if (peek(first, type).risk > first.lane.risk - K.gain) continue;
    const o = get(type);
    const cost = K.cost[type] || 0;
    if (worth(late, o.lane) - cost + 0.05 <= best) continue;
    const w = worth(race(state, r, o).late, o.lane) - cost;
    if (w > best) {
      if (shortOf(state, r, o.plain, o.plainArc.T) > shortOf(state, r, first.plain, first.plainArc.T) + K.short) continue;
      best = w;
      c = o;
    }
  }
  return c;
}

function pickOf(state, r, m, plain, how) {
  if (m.pick && m.pick.plain === plain) return m.pick.c;
  const c = choose(state, r, plain, (type) => kindOf(state, r, m, type, how), (first, type) => (m.kinds[type] ? m.kinds[type].was : riskTo(state, r, first.plain, type, arcTo(state, r, first.plain, type, how))));
  m.pick = { plain, c };
  return c;
}

// ------------------------------------------------------------ what the engine asks

// `how`: { lead(state, r, type), arm(state, r, P, type) }, the engine's own
// lead and arm, `moving(state, r, type)` when he throws on the run, and
// `ahead(state, r, T)` where his route has him in T seconds.

// The kind of ball for a throw to `r` pressed now, given the kind his route
// asks for.
export function laneThrow(state, r, plain, how) {
  if (!canShape(state, r)) return plain;
  return pickOf(state, r, lookAt(state, r), plain, how).type;
}

// Where to put a `type` throw to `r`.
export function laneLead(state, r, type, how) {
  if (!canShape(state, r)) return how.lead(state, r, type);
  const c = kindOf(state, r, lookAt(state, r), type, how);
  return { x: c.P.x, y: c.P.y };
}

// The contest for a throw to `r` now: catchContest's answer, with `risk`
// the chance it is touched on the way, `pick` the part of that which is an
// interception, and `type` the ball judged.
export function laneContestFor(state, r, plain, how, type = null) {
  const m = lookAt(state, r);
  const c = type ? kindOf(state, r, m, type, how) : state.pressure.level === "hurried" ? kindOf(state, r, m, "bullet", how) : pickOf(state, r, m, plain, how);
  const { late, by, room } = race(state, r, c);
  return { late, by, T: c.arc.T, C: { x: c.P.x, y: c.P.y }, lane: inLane(state, c.arc, c.P, c.type, r.id), room, risk: c.lane.risk, pick: c.lane.pick, type: c.type };
}

// What one scan of the answer key hands readSnapshot at each of its
// moments. It keeps what was last seen down each lane. Past `until` (snap
// time) the key chooses no moment, so no lane is read there. `keeps(r)`
// says whose looks the key keeps: the count of moments starts with the
// first of those, whoever else is asked about.
export const laneScan = (until = Infinity, keeps = null) => ({ glance: true, until, keeps, seen: {} });

// The same for the answer key's scan, which asks hundreds of times: one
// look down the plain throw's lane, and fewer while that lane is clear.
// `held` marks a moment that carries the last look's risk.
export function laneGlance(state, r, plain, how, scan = null) {
  const K = LANE_READ;
  const type = state.pressure.level === "hurried" ? "bullet" : plain;
  const seen = scan && scan.seen;
  const dropped = !!seen && !!scan.keeps && !scan.keeps(r);
  const was = seen && !dropped ? seen[r.id] : null;
  if (seen && (dropped || state.t > scan.until || (was && was.skip > 0 && state.t > was.t))) {
    if (was) {
      was.skip--;
      was.t = state.t;
    }
    const P = how.lead(state, r, type);
    const arc = arcTo(state, r, P, type, how);
    const got = raceTo(state, P, arc.T, r.id, type);
    const late = got.by !== null ? lateNow(got.room, P.y - state.los) : got.late;
    return { late, by: got.by, T: arc.T, C: P, lane: was ? was.lane : null, room: got.room, risk: was ? was.risk : 0, pick: was ? was.pick : 0, type, held: true };
  }
  const c = plainKind(state, r, type, how);
  const { late, by, room } = raceOf(state, r, c);
  let risk = c.lane.risk;
  let pick = c.lane.pick;
  if (worthShaping(risk) && late >= K.covered && canShape(state, r)) {
    risk *= 1 - K.eased;
    pick *= 1 - K.eased;
  }
  const lane = named(c.lane);
  if (seen) seen[r.id] = { t: state.t, skip: c.lane.risk < K.watch ? K.every - 1 : 0, risk, pick, lane };
  return { late, by, T: c.arc.T, C: c.P, lane, room, risk, pick, type };
}

function named(lane) {
  return lane.risk >= LANE_READ.flag ? lane.by : null;
}
// The man in the way of a throw coming down at `P`.
export function laneManTo(state, arc, P, type, id) {
  const r = id != null && memo.s === state && memo.t === state.t && state.byId ? state.byId[id] : null;
  const m = r && memo.men.get(r);
  const c = m && m.kinds[type];
  if (c && c.P === P && c.arc === arc) return named(c.lane);
  return named(riskTo(state, { id }, P, type, arc));
}
readLanesWith((state, arc, P, type, id) => (readsLanes(state) ? laneManTo(state, arc, P, type, id) : undefined));

// As a throw is pressed: what the lane had to do with it, to keep on the
// queued throw. { shut } when the window was plainly covered, the change of
// ball when one was made, or null.
export function lanePressed(state, r, plain, type, how) {
  if (!r || !canShape(state, r)) return null;
  type = type || "bullet";
  const m = lookAt(state, r);
  const c = kindOf(state, r, m, type, how);
  if (c.was.risk > LANE_READ.shut) return { shut: true };
  if (type === plain || pickOf(state, r, m, plain, how).type !== type) return null;
  const was = kindOf(state, r, m, plain, how).was;
  return { from: plain, type, by: was.by, was: was.risk };
}

// What goes on throwInfo.lane for a `type` throw to `r`: null when the lane
// was clear. `chose` is what lanePressed kept. `pace`, where there is one,
// is the share of its usual time the flight is to take (ball.js launch).
export function laneRecord(state, r, type, chose, how) {
  const c = kindOf(state, r, lookAt(state, r), type, how);
  const other = chose && chose.type === type ? chose : null;
  const shaped = !!other || !!c.shift;
  if (!shaped && c.lane.risk < LANE_READ.flag) return null;
  const r3 = (x) => Math.round(x * 1000) / 1000;
  const from = other ? other.from : type;
  return {
    by: (other ? other.by : c.was.by) ?? c.lane.by,
    risk: r3(c.lane.risk),
    over: KINDS.indexOf(type) > KINDS.indexOf(from),
    was: r3(other ? other.was : c.was.risk),
    from,
    shift: c.shift ? { x: r3(c.shift.x), y: r3(c.shift.y) } : null,
    ...(c.pace && c.pace !== 1 ? { pace: Math.round(c.pace * 10000) / 10000 } : null),
  };
}

// ------------------------------------------------------------ the answer key

const keysRead = () => LANE_READ.on;
// Whether the throw just over was touched on the way.
export const touchedInLane = (state) => keysRead() && state.solid === 1 && !!state.ballTouch && !!state.ballTouch.lane;

// A read's moments [{ t, open, look, risk, held }] with the lane's cost
// steadied. Moments between two looks take a blend of what those cost.
export function steadyLanes(curve) {
  const k = LANE_READ.steady;
  if (!curve.some((c) => c.look !== undefined)) return curve;
  const cost = curve.map((c) => (c.look === undefined ? 0 : c.look - c.open));
  let a = -1;
  for (let b = 0; b <= curve.length; b++) {
    if (b < curve.length && curve[b].held) continue;
    for (let i = a + 1; i < b; i++) {
      if (a < 0) cost[i] = b < curve.length ? cost[b] : 0;
      else cost[i] = b < curve.length ? cost[a] + ((cost[b] - cost[a]) * (i - a)) / (b - a) : cost[a];
    }
    a = b;
  }
  return curve.map((c, i) => {
    const near = Math.max(cost[i - 1] || 0, cost[i + 1] || 0);
    const more = near > cost[i] ? k * (near - cost[i]) : 0;
    if (c.held) return { ...c, open: Math.max(0, c.look - cost[i] - more) };
    return more > 0 ? { ...c, open: Math.max(0, c.open - more) } : c;
  });
}

// Of `others`, a studied throw through a cleaner lane to take in place of
// `a`, or `a` itself.
export function clearAnswer(a, others) {
  const K = LANE_READ;
  if (!keysRead() || !((a.touched || 0) >= K.blocked - 1e-9)) return a;
  for (const b of others) {
    if (b === a || (b.touched || 0) > K.clear + 1e-9 || b.out < 1 || b.int > 0 || b.comp < a.comp) continue;
    if (b.value >= a.value - K.give) return b;
  }
  return a;
}
