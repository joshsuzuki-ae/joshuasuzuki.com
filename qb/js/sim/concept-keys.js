import { CONCEPTS } from "./offense.js";
import { autoThrowType, leadPoint } from "./engine.js";
import { throwSpeed } from "./ball.js";

// A concept's read, as the snap plays it: who the key defender is on this
// snap, and which of his two moves he has made so far.
//
// The data is on the concept (offense.js `keyRead`, beside `key` and `keyNote`,
// which say the same thing in words):
//   key    the key defender, by his job in the coverage on the side of the
//          two routes: "flat", "corner" or "post" (see JOBS)
//   after  the role whose route's break starts the read; before it there is
//          no move to read
//   moves  his two moves: { name, on, to }. `name` is the note's word for the
//          move, `on` the role of the route he is on when he makes it, `to`
//          the role the read then points to. A read with one move (Dagger-
//          Stick: is he on the stick?) has him on its route or nowhere
//
// This file only reads the snap. It draws nothing from the snap's dice and
// writes nothing the simulation reads: `watchKey` keeps a record on
// `state.keyMoves`, which no simulation code looks at. When and how well a
// quarterback sees the move, and what he does about it, is each game's own.

// His move is the throw he is taking away. For each of the read's two
// routes: where a ball thrown now would be caught (the engine's leadPoint)
// and when, and how late he would be getting there. He is on the route he
// would be less late to, once the gap is KEY_MARGIN seconds; closer than
// that and he is between the two, with no move to read. (Where he stands
// isn't the move: a corner backing off a hitch is standing over it.)
export const KEY_MARGIN = 0.2;

const sideOf = (state, p) => (p.home ? p.home.x : p.x) < state.ballX ? -1 : 1;
const assignOf = (d) => (d.ai && d.ai.assign) || {};
const zoneOf = (state, d) => (assignOf(d).t === "zone" ? state.zones[assignOf(d).zone] || null : null);
const zoneSide = (state, z) => (z.lx < state.ballX ? -1 : 1);
// Where he lined up, for telling apart two men with the same job.
const alignedAt = (d) => (d.truePre ? d.truePre.x : d.x);

// Who has each job, from the assignments. `side` is the side of the routes
// being read (-1 left, 1 right). Each returns a defender or null: a coverage
// with nobody in that job has no key on this snap. These are the true
// assignments, whatever the defense is showing: what a quarterback may know
// of them before the snap is each game's own.
export const JOBS = {
  // The underneath zone man who has the flat to that side: a flat corner
  // first, then a curl-flat or a seam-flat man. Man coverage has none, and
  // neither does Palms, where the corner and the curl man trade the flat by
  // what the number two receiver does.
  flat(state, side) {
    const rank = (z) => (z.flat ? 0 : z.flatCurl ? 1 : z.seamFlat ? 2 : -1);
    let best = null;
    for (const d of state.defense) {
      const z = zoneOf(state, d);
      if (!z || rank(z) < 0 || zoneSide(state, z) !== side) continue;
      const wide = Math.abs(alignedAt(d) - state.ballX);
      if (!best || rank(z) < best.rank || (rank(z) === best.rank && wide > best.wide)) best = { d, rank: rank(z), wide };
    }
    return best ? best.d : null;
  },
  // The cornerback to that side, whatever he is playing, unless he is coming.
  corner(state, side) {
    const d = state.defense.find((p) => p.role === (side < 0 ? "LCB" : "RCB"));
    return d && assignOf(d).t !== "rush" ? d : null;
  },
  // The one safety in the deep middle. A two-deep coverage has none.
  post(state) {
    return state.defense.find((d) => assignOf(d).t === "zone" && (assignOf(d).zone === "thirdM" || assignOf(d).zone === "deepMiddle")) || null;
  },
};

// The read of the concept this snap is running, and the men it names, or
// null when the snap has no read: the concept carries none, or one of the
// read's routes isn't being run as drawn (a tag, a hot route, a man kept in
// to block, a set without that receiver).
function readOf(state) {
  const c = CONCEPTS[state.concept];
  const read = c && c.keyRead;
  if (!read || !state.byRole || !state.routeMap) return null;
  const roles = [read.after, ...read.moves.flatMap((m) => [m.on, m.to])];
  for (const role of roles) {
    const p = state.byRole[role];
    if (!p || state.routeMap[role] !== c.routes[role] || p.routeKey !== c.routes[role]) return null;
  }
  return read;
}

// The key defender on this snap: { id, job, side } or null.
export function keyDefender(state) {
  const read = readOf(state);
  if (!read || !JOBS[read.key]) return null;
  const first = state.byRole[read.moves[0].on];
  const second = read.moves[1] ? state.byRole[read.moves[1].on] : first;
  // The side the read is on: where its two routes line up, the first route's
  // side when they come from both sides.
  const side = sideOf(state, first) === sideOf(state, second) ? sideOf(state, first) : sideOf(state, state.byRole[read.after]);
  const d = JOBS[read.key](state, side);
  return d ? { id: d.id, job: read.key, side } : null;
}

// Whether the route that starts the read has broken.
function broken(p) {
  return p.status === "settled" || (!!p.route && p.route.idx >= 1);
}

// Seconds for him to be on a ball caught at P: he carries on as he is going
// through his reaction, stops if he is going away, then runs to it. The same
// sum as the engine's catch contest (engine.js reachTime), for this one man.
const REACH = 0.6;
function reachTime(d, P, react) {
  const dx = P.x - d.x;
  const dy = P.y - d.y;
  const dist = Math.hypot(dx, dy) || 1e-6;
  let v = (d.vx * dx + d.vy * dy) / dist;
  let D = Math.max(0, dist - REACH - v * react);
  let t = 0;
  if (v < 0) {
    t = -v / d.attrs.decel;
    D += (v * v) / (2 * d.attrs.decel);
    v = 0;
  }
  const vmax = d.attrs.speed;
  const a = d.attrs.accel;
  const dAcc = (vmax * vmax - v * v) / (2 * a);
  if (D <= dAcc) return t + (Math.sqrt(v * v + 2 * a * D) - v) / a;
  return t + (vmax - v) / a + (D - dAcc) / vmax;
}

// How late he would be to a ball thrown to `r` now: below zero he is there first.
function lateTo(state, d, r) {
  const type = autoThrowType(state, r);
  const C = leadPoint(state, r, type);
  const dist = Math.hypot(C.x - state.qb.x, C.y - state.qb.y);
  const react = d.ai.ballReact + (d.faceTarget ? 0 : 0.18);
  return react + reachTime(d, C, react) - dist / throwSpeed(type, dist, state.knobs.arm);
}

// The read right now: the key defender and the move he is making.
//   { concept, job, id, side, after, started, move, on, to, toId, by, late }
// `move` is the name of the move he is on (null before the route breaks, or
// while he is between the two routes); `on` is the role of the route he is
// on, `to` and `toId` the role and the receiver the read then points to, and
// `by` how many seconds later he would be to that one than to the one he is
// on (for a read with one move, how far inside KEY_MARGIN he is). `late` is
// how late he would be to a ball thrown now to each of the read's routes, by
// role (below zero he is there first), once the read has started:
// a read that asks only whether he is on one route reads it there. Null when
// the snap has no key.
//
// Two things to know reading it. At the break of an early route he hasn't
// moved yet: Slant-Flat read at 0.75 s finds him under the slant every time.
// And "on a route" means the nearer of the two to him, not that he covers it:
// a quarterback checks it against his own picture of that throw.
export function keyMove(state) {
  const read = readOf(state);
  const key = read ? keyDefender(state) : null;
  if (!key) return null;
  const out = { concept: state.concept, job: key.job, id: key.id, side: key.side, after: read.after, started: false, move: null, on: null, to: null, toId: null, by: 0, late: null };
  if (state.phase !== "live" || !broken(state.byRole[read.after])) return out;
  out.started = true;
  const d = state.byId[key.id];
  const [a, b] = read.moves;
  const la = lateTo(state, d, state.byRole[a.on]);
  if (!b) {
    // A read with one move: he is on its route when he would be there
    // within KEY_MARGIN of the ball, and has made no move otherwise.
    out.late = { [a.on]: la };
    if (la >= KEY_MARGIN) return out;
    out.move = a.name;
    out.on = a.on;
    out.to = a.to;
    out.toId = state.byRole[a.to].id;
    out.by = KEY_MARGIN - la;
    return out;
  }
  const lb = lateTo(state, d, state.byRole[b.on]);
  out.late = { [a.on]: la, [b.on]: lb };
  if (Math.abs(la - lb) < KEY_MARGIN) return out;
  const m = la < lb ? a : b;
  out.move = m.name;
  out.on = m.on;
  out.to = m.to;
  out.toId = state.byRole[m.to].id;
  out.by = Math.abs(la - lb);
  return out;
}

// Keeps the read on the snap, for a card or a teaching tape to read after the
// whistle: call it once a tick. While the ball is held it writes
//   state.keyMoves = { concept, job, id, side, after, startedAt, now, moves }
// `startedAt` is when the read's route broke, `now` the move he is on at the
// latest tick (null between the two routes), and `moves` each move he has
// made while the ball was held, oldest first: [{ move, to, toId, at }], a
// new entry when he goes from one route to the other. It is null on a snap
// with no key. Nothing in the simulation reads it.
export function watchKey(state) {
  if (state.phase !== "live" || !state.ball || state.ball.state !== "held") return state.keyMoves ?? null;
  const r = keyMove(state);
  if (!r) {
    state.keyMoves = null;
    return null;
  }
  let rec = state.keyMoves;
  if (!rec || rec.id !== r.id || rec.concept !== r.concept) rec = { concept: r.concept, job: r.job, id: r.id, side: r.side, after: r.after, startedAt: null, now: null, moves: [] };
  if (r.started && rec.startedAt == null) rec.startedAt = state.t;
  rec.now = r.move;
  const last = rec.moves[rec.moves.length - 1];
  if (r.move && (!last || last.move !== r.move)) rec.moves.push({ move: r.move, to: r.to, toId: r.toId, at: state.t });
  state.keyMoves = rec;
  return rec;
}
