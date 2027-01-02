// Reading the lane a throw has to travel, on solid bodies (state.solid).
// ball-body.js laneRisk says how likely a throw is touched on the way. From
// that the passer picks the ball that gets past a body, moves his lead a
// little inside what the receiver can still catch, and counts what risk is
// left against how open the man is. engine.js autoThrowType, leadPoint,
// catchContest and readSnapshot ask here.

import { clamp } from "./geom.js";
import { hypot } from "./math.js";
import { FIELD_WIDTH, END_LINE_OPP } from "./field.js";
import { solveArc, throwFeel, feelZ } from "./ball.js";
import { laneRisk, flightOn } from "./ball-body.js";
import { contestRoom } from "./catch-body.js";
import { raceTo, roomAt, reactOf, lateFor, readLanesWith, inLane } from "./ball-read.js";

export const LANE_READ = {
  on: true,
  // Where the risk comes from (a test may put its own here).
  risk: laneRisk,
  // Risk under `from` leaves the throw as it is. From `flag` up the man in
  // the way is named (catchContest's `lane`, throwInfo.lane).
  from: 0.08,
  flag: 0.1,
  // Share of the risk charged to the picture, and risk let go free.
  charge: 1,
  free: 0,
  lift: 0, // added to every picture, to hold the scale where it was
  pick: 1, // what the chance of a pick on the way costs on top
  // How often a throw at each point of the picture's scale is caught.
  scale: [-0.3, 0, 0.2, 0.4, 0.6, 0.8, 1.0, 1.2, 1.4, 1.8],
  odds: [0.02, 0.12, 0.22, 0.36, 0.52, 0.69, 0.78, 0.84, 0.88, 0.93],
  // Another ball. What each costs in odds beyond the race to the catch, and
  // how much better it has to be.
  cost: { bullet: 0.01, touch: 0.015, lob: 0.04 },
  gain: 0.03,
  lobFrom: 10, // yards of throw under which nobody lobs it over a man
  // Moving the lead: yards tried either way, the odds each yard costs, and
  // how much better the spot has to be.
  // (Measured: up to a yard costs a man in stride about a catch in fifty,
  // and 0.7 yards costs a settled one about three.)
  steps: [0.5, 0.9],
  perYard: 0.03,
  perYardSet: 0.06,
  shiftGain: 0.03,
  shiftFrom: 0.3, // seconds of flight under which the lead stays
  reach: 1.5, // yards a second of flight he can give
  least: 0.45, // yards he can always give
  mostSet: 0.7, // and most for a man standing or jogging
  back: 0.75, // share of a step taken behind a man in stride
  edge: 1.5, // yards inside the sideline a moved lead keeps
  // The answer key (oracle.js). A moment is judged with `steady` of what the
  // lane costs at the moments beside it, so a gap open for an instant isn't
  // chosen. A throw touched on the way `blocked` of the time gives way to
  // one touched `clear` of the time or less, worth up to `give` less.
  steady: 0.5,
  blocked: 0.375,
  clear: 0.125,
  give: 0.15,
};

const KINDS = ["bullet", "touch", "lob"];
// Throws laid out by the play itself.
const FIXED = new Set(["bubble", "screen", "tunnel", "shovel"]);
const CLEAR = { risk: 0, pick: 0, by: null, t: 0, x: 0, y: 0, z: 0 };

export const readsLanes = (state) => LANE_READ.on && flightOn(state) && state.phase === "live" && !!state.qb && !!state.defense;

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
  let h = state.pressure && state.pressure.level === "hurried" ? 7 : 3;
  if (state.platform === "dropping") h += 11;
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
export function riskTo(state, r, P, type, arc) {
  const qb = state.qb;
  const out = LANE_READ.risk(state, { x: qb.x, y: qb.y }, { x: P.x, y: P.y, z: arc.catchZ, id: r.id, T: arc.T }, type);
  return out && out.risk > 0 ? { risk: Math.min(1, out.risk), pick: clamp(out.pick || 0, 0, 1), by: out.by ?? null, t: out.t || 0, x: out.x || 0, y: out.y || 0, z: out.z || 0 } : CLEAR;
}

function fixed(state, r) {
  const key = (r.route && r.route.key) || r.routeKey;
  if (FIXED.has(key) || (r.route && r.route.legal) || (state.drop && state.drop.shovel)) return true;
  const sc = state.screen;
  return !!sc && (sc.targetId === r.id || !!(sc.men && sc.men[r.id]) || !!(sc.rules && sc.rules.id === r.id));
}

// Seconds late, as the contest at the catch now plays out (catch-body.js).
const lateNow = (room, air) => lateFor(contestRoom(room, air), air);
function race(state, r, c) {
  if (!c.race) {
    c.race = raceTo(state, c.P, c.arc.T, r.id, c.type);
    if (c.race.by !== null) c.race.late = lateNow(c.race.room, c.P.y - state.los);
  }
  return c.race;
}
const worth = (late, lane) => oddsAt(scaleOf(late)) * (1 - Math.min(1, lane.risk + lane.pick * LANE_READ.pick));

// The throw of one kind, its lead moved where that finds a cleaner lane.
function kindOf(state, r, m, type, how) {
  let c = m.kinds[type];
  if (c) return c;
  const P = how.lead(state, r, type);
  const arc = arcTo(state, r, P, type, how);
  const lane = riskTo(state, r, P, type, arc);
  c = m.kinds[type] = { type, P, arc, lane, was: lane, shift: null, race: null, plain: P, plainArc: arc };
  if (lane.risk >= LANE_READ.from && arc.T >= LANE_READ.shiftFrom && !fixed(state, r)) moveLead(state, r, c, how);
  return c;
}

function moveLead(state, r, c, how) {
  const K = LANE_READ;
  const qb = state.qb;
  const P = c.P;
  const dist = c.arc.dist || 1;
  // Across the line of the throw, away from the man in it first.
  let ax = -(P.y - qb.y) / dist;
  let ay = (P.x - qb.x) / dist;
  const man = c.lane.by != null && state.byId ? state.byId[c.lane.by] : null;
  if (man && (man.x - qb.x) * ax + (man.y - qb.y) * ay > 0) {
    ax = -ax;
    ay = -ay;
  }
  const v = hypot(r.vx || 0, r.vy || 0);
  const runs = v > 3;
  const most = Math.min(runs ? Infinity : K.mostSet, Math.max(K.least, K.reach * c.arc.T));
  const per = runs ? K.perYard : K.perYardSet;
  const base = race(state, r, c);
  const d = base.by != null ? state.byId[base.by] : null;
  const air = P.y - state.los;
  const near = d && base.room < 6;
  const own = near ? roomAt(state, d, P, c.arc.T, reactOf(d), r.id, c.type) : 0;
  const edge = Math.min(K.edge, P.x, FIELD_WIDTH - P.x);
  let best = worth(base.late, c.lane) + K.shiftGain;
  let got = null;
  const tryAt = (dx, dy, len) => {
    const Q = { x: P.x + dx, y: P.y + dy };
    if (Q.x < edge || Q.x > FIELD_WIDTH - edge || Q.y > Math.max(P.y, END_LINE_OPP - 1)) return;
    const arc = arcTo(state, r, Q, c.type, how);
    const lane = riskTo(state, r, Q, c.type, arc);
    const cost = per * len;
    if (worth(base.late, lane) - cost <= best) return;
    let late = base.late;
    if (near) late += lateNow(Math.max(0, base.room + roomAt(state, d, Q, arc.T, reactOf(d), r.id, c.type) - own), air) - lateNow(base.room, air);
    const w = worth(late, lane) - cost;
    if (w > best) {
      best = w;
      got = { Q, arc, lane, late };
    }
  };
  let tried = 0;
  for (const s of K.steps) {
    const len = Math.min(s, most);
    if (len < tried + 0.15) break;
    tried = len;
    tryAt(ax * len, ay * len, len);
    tryAt(-ax * len, -ay * len, len);
    if (runs) {
      const ux = r.vx / v;
      const uy = r.vy / v;
      // (Along his path, where that isn't the same way.)
      if (Math.abs(ux * ax + uy * ay) < 0.8) {
        tryAt(ux * len, uy * len, len);
        tryAt(-ux * len * K.back, -uy * len * K.back, len);
      }
    }
  }
  if (!got) return;
  c.P = got.Q;
  c.arc = got.arc;
  c.lane = got.lane;
  c.shift = { x: got.Q.x - P.x, y: got.Q.y - P.y };
  c.race = { late: got.late, by: base.by, room: base.room };
}

// The ball to throw, starting from `plain`, the kind the route asks for.
function pickOf(state, r, m, plain, how) {
  if (m.pick && m.pick.plain === plain) return m.pick.c;
  const K = LANE_READ;
  const first = kindOf(state, r, m, plain, how);
  let c = first;
  if (first.lane.risk >= K.from && !fixed(state, r) && state.pressure.level !== "hurried") {
    let best = worth(race(state, r, first).late, first.lane) + K.gain;
    for (const type of KINDS) {
      if (type === plain || (type === "lob" && first.arc.dist < K.lobFrom)) continue;
      // (A first look at the same spot saves working out another lead.)
      const peek = m.kinds[type] ? m.kinds[type].was : riskTo(state, r, first.plain, type, arcTo(state, r, first.plain, type, how));
      if (peek.risk > first.lane.risk - K.gain) continue;
      const o = kindOf(state, r, m, type, how);
      const cost = K.cost[type] || 0;
      if (worth(first.race.late, o.lane) - cost + 0.05 <= best) continue;
      const w = worth(race(state, r, o).late, o.lane) - cost;
      if (w > best) {
        best = w;
        c = o;
      }
    }
  }
  m.pick = { plain, c };
  return c;
}

// ------------------------------------------------------------ what the engine asks

// `how`: { lead(state, r, type), arm(state, r, P, type) }, the engine's own
// lead and arm.

// The kind of ball for `r` now, given the kind his route asks for.
export function laneThrow(state, r, plain, how) {
  if (state.pressure.level === "hurried" || fixed(state, r)) return plain;
  return pickOf(state, r, lookAt(state, r), plain, how).type;
}

// Where to put a `type` throw to `r`.
export function laneLead(state, r, type, how) {
  const c = kindOf(state, r, lookAt(state, r), type, how);
  return { x: c.P.x, y: c.P.y };
}

// The contest for a throw to `r` now: catchContest's answer, with `risk`
// the chance it is touched on the way and `type` the ball judged.
export function laneContestFor(state, r, plain, how, type = null) {
  const m = lookAt(state, r);
  const c = type ? kindOf(state, r, m, type, how) : state.pressure.level === "hurried" ? kindOf(state, r, m, "bullet", how) : pickOf(state, r, m, plain, how);
  const { late, by, room } = race(state, r, c);
  return { late, by, T: c.arc.T, C: { x: c.P.x, y: c.P.y }, lane: inLane(state, c.arc, c.P, c.type, r.id), room, risk: c.lane.risk, pick: c.lane.pick, type: c.type };
}

const named = (lane) => (lane.risk >= LANE_READ.flag ? lane.by : null);
// The man in the way of a throw coming down at `P`.
export function laneManTo(state, arc, P, type, id) {
  const r = id != null && memo.s === state && memo.t === state.t && state.byId ? state.byId[id] : null;
  const m = r && memo.men.get(r);
  const c = m && m.kinds[type];
  if (c && c.P === P && c.arc === arc) return named(c.lane);
  return named(riskTo(state, { id }, P, type, arc));
}
readLanesWith((state, arc, P, type, id) => (readsLanes(state) ? laneManTo(state, arc, P, type, id) : undefined));

// What goes on throwInfo.lane for a `type` throw to `r`: null when the lane
// was clear. `plain` is the kind his route asks for.
export function laneRecord(state, r, plain, type, how) {
  const m = lookAt(state, r);
  const c = kindOf(state, r, m, type, how);
  let from = type;
  let was = c.was;
  if (type !== plain && state.pressure.level !== "hurried" && pickOf(state, r, m, plain, how) === c) {
    from = plain;
    was = kindOf(state, r, m, plain, how).was;
  }
  const shaped = from !== type || !!c.shift;
  if (!shaped && c.lane.risk < LANE_READ.flag) return null;
  const r3 = (x) => Math.round(x * 1000) / 1000;
  return {
    by: (shaped ? was.by : c.lane.by) ?? c.lane.by,
    risk: r3(c.lane.risk),
    over: KINDS.indexOf(type) > KINDS.indexOf(from),
    was: r3(was.risk),
    from,
    shift: c.shift ? { x: r3(c.shift.x), y: r3(c.shift.y) } : null,
  };
}

// ------------------------------------------------------------ the answer key

const keysRead = () => LANE_READ.on;
// Whether the throw just over was touched on the way.
export const touchedInLane = (state) => keysRead() && state.solid === 1 && !!state.ballTouch && !!state.ballTouch.lane;

// A read's moments [{ t, open, look, risk }] with the lane's cost steadied.
export function steadyLanes(curve) {
  const k = LANE_READ.steady;
  if (!k || !curve.length || curve[0].look === undefined) return curve;
  const cost = curve.map((c) => (c.look === undefined ? 0 : c.look - c.open));
  return curve.map((c, i) => {
    const near = Math.max(cost[i - 1] || 0, cost[i + 1] || 0);
    return near > cost[i] ? { ...c, open: Math.max(0, c.open - k * (near - cost[i])) } : c;
  });
}

// Of `others`, a studied throw through a cleaner lane to take in place of
// `a`, or `a` itself. `answer`: `a` is the key's answer, and giving it up
// for a lesser throw would leave the key beaten.
export function clearAnswer(a, others, answer) {
  const K = LANE_READ;
  if (!keysRead() || !((a.touched || 0) >= K.blocked - 1e-9)) return a;
  for (const b of others) {
    if (b === a || (b.touched || 0) > K.clear + 1e-9 || b.out < 1 || b.int > 0 || b.comp < a.comp) continue;
    if (b.value >= a.value - (answer ? 0 : K.give)) return b;
  }
  return a;
}
