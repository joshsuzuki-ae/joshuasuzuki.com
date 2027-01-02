import { CONCEPTS } from "./offense.js";
import { DT, autoThrowType, leadPoint, leadArm } from "./engine.js";
import { routeThrow, routeLead } from "./engine.js";
import { throwSpeed, flightTime } from "./ball.js";
import { hypot } from "./math.js";
import { roomAt, reactOf } from "./ball-read.js";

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

// The lean is not a commitment: a man half a second late to both routes is
// the nearer of the two and on neither. He is on a route when he can get
// there: he would be at a ball thrown to it now within KEY_THERE of its
// arrival. He has left a route when he would be KEY_GONE late to it or more.
// (Between the two he may or may not turn up: a flat defender half a second
// late to a curl is under it when the ball arrives two times in five.)
export const KEY_THERE = 0.1;
export const KEY_GONE = 0.7;
// The post safety's own route: he is on it by staying, and on the route under
// him only by jumping it.
const POST = "post";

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

// Whether the route that starts the read has broken. On the measured clock
// that is when he is into the break and the ball can come out to him
// (route-run.js RUN.lead), a moment before he is through it.
function broken(p) {
  return p.status === "settled" || (!!p.route && (p.route.idx >= 1 || !!(p.route.run && p.route.run.ready)));
}

// The ball is still his to throw: not once a rusher has hold of him.
const holding = (state) => state.phase === "live" && !state.struggle;

// Seconds for him to be on a ball caught at P: he carries on as he is going
// through his reaction, stops if he is going away, then runs to it. The same
// sum as the engine's catch contest (engine.js reachTime), for this one man.
const REACH = 0.6;
function reachTime(d, P, react) {
  const dx = P.x - d.x;
  const dy = P.y - d.y;
  const dist = hypot(dx, dy) || 1e-6;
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

// On the measured bodies he is run out as the engine's catch contest runs
// him (ball-read.js roomAt), and the yards left at the catch are put on the
// scale above. (Not lateFor's: that one is set by how often a ball is caught
// and stops at ten yards, where this asks only where he will be.)
export const KEY_REACH = {
  even: 1.5, // yards left at the catch that read as no time late
  pace: 5, // yards a second near the ball: 2 yd is KEY_THERE
  near: 3, // yards inside which that pace holds
  on: 1, // seconds more he is run out, further off, to see how fast he closes
  least: 2, // yards a second he is given at the least
};

function runLate(state, d, r) {
  const K = KEY_REACH;
  const type = state.pressure.level === "hurried" ? "bullet" : routeThrow(state, r);
  const C = routeLead(state, r, type);
  const T = flightTime(type, hypot(C.x - state.qb.x, C.y - state.qb.y), leadArm(state, r, C, type));
  const react = reactOf(d);
  const room = roomAt(state, d, C, T, react, r.id, type);
  if (room <= K.near) return (room - K.even) / K.pace;
  // Further off, how fast he is closing tells a man running onto the route
  // from one running away from it.
  const closing = Math.max(K.least, (room - roomAt(state, d, C, T + K.on, react, r.id, type)) / K.on);
  return (K.near - K.even) / K.pace + (room - K.near) / closing;
}

// How late he would be to a ball thrown to `r` now: below zero he is there first.
function lateTo(state, d, r) {
  if (state.physics === 2) return runLate(state, d, r);
  const type = autoThrowType(state, r);
  const C = leadPoint(state, r, type);
  const dist = hypot(C.x - state.qb.x, C.y - state.qb.y);
  const react = d.ai.ballReact + (d.faceTarget ? 0 : 0.18);
  return react + reachTime(d, C, react) - dist / throwSpeed(type, dist, leadArm(state, r, C, type));
}

// What the engine itself has him on this tick, where it keeps such a thing,
// read from the defender and never worked out here:
//   "jumped"  a middle safety playing the quarterback's eyes has committed
//             to a route under him (coverage.js ai.jumped; he drives on it)
//   "man"     his man, in man coverage
//   "deep"    the route a deep zone man has in the deep men's plan
//             (coverage.js deepPlan, as of the engine's last tick)
// { id, by, on }: the receiver, the kind of fact, and his role in the read
// (null for a man outside it). Null where the engine keeps none: an
// underneath zone man is handed receivers tick by tick, and a deep man has
// no route in the plan until one is deep in his reach.
function factOf(state, d, read) {
  const a = assignOf(d);
  let id = null;
  let by = null;
  if (d.ai && d.ai.jumped) {
    id = d.ai.jumped.id;
    by = "jumped";
  } else if (a.t === "man" && a.targetId) {
    id = a.targetId;
    by = "man";
  } else if (a.t === "zone" && state.deepPlan && state.deepPlanT != null && state.t - state.deepPlanT < 2 * DT && state.deepPlan.get(d.id)) {
    id = state.deepPlan.get(d.id).id;
    by = "deep";
  }
  if (!id) return null;
  const roles = [...new Set(read.moves.flatMap((m) => [m.on, m.to]))];
  return { id, by, on: roles.find((r) => state.byRole[r] && state.byRole[r].id === id) || null };
}

const deepMan = (state, d) => {
  const z = zoneOf(state, d);
  return !!z && z.kind === "deep";
};

// The move he has made, as a fact. He is on one of the read's routes (he can
// get there) and has left the other (he can't), and the engine says the same
// wherever it keeps a fact about him:
//   - a fact that has him on one of the read's routes has to be that route.
//     (A man corner whose man is the hitch and who is playing over the corner
//     route has made neither move.)
//   - a deep zone man is on a route when the deep men's plan gives it to him.
//     With none he is on his landmark: getting to the route isn't being on
//     it. (A deep-third corner backing off a hitch can get to the corner
//     route long before the plan puts him on it; thrown then, he is over it
//     and off it one time in ten.)
//   - the post safety is on the route under him only when the engine
//     committed him to it (`jumped`), and on the post only when it hasn't.
//     Staying is his landmark: he needs no route in the plan for it.
// Null while he is on neither, on both, or against the engine's fact.
function commitOf(state, read, d, late, fact) {
  const pick = (m, by) => ({ move: m.name, on: m.on, to: m.to, toId: state.byRole[m.to].id, by });
  const [a, b] = read.moves;
  const m = !b ? (late[a.on] <= KEY_THERE ? a : null) : late[a.on] <= KEY_THERE && late[b.on] >= KEY_GONE ? a : late[b.on] <= KEY_THERE && late[a.on] >= KEY_GONE ? b : null;
  if (!m) return null;
  const agrees = !!fact && fact.on === m.on;
  if (fact && fact.on && !agrees) return null;
  if (read.key === "post") {
    const jumped = !!fact && fact.by === "jumped";
    if (state.byRole[m.on].routeKey === POST) return jumped ? null : pick(m, agrees ? fact.by : "reach");
    return jumped && agrees ? pick(m, "jumped") : null;
  }
  if (agrees) return pick(m, fact.by);
  return deepMan(state, d) ? null : pick(m, "reach");
}

// The read right now: the key defender, the move he is leaning to, and the
// move he has made.
//   { concept, job, id, side, after, started, move, on, to, toId, by, late,
//     fact, commit }
//
// The lean. `move` is the name of the move he is on (null before the route
// breaks, or while he is between the two routes); `on` is the role of the
// route he is on, `to` and `toId` the role and the receiver the read then
// points to, and `by` how many seconds later he would be to that one than to
// the one he is on (for a read with one move, how far inside KEY_MARGIN he
// is). `late` is how late he would be to a ball thrown now to each of the
// read's routes, by role (below zero he is there first), once the read has
// started. The lean is the nearer of two throws, not a commitment: at the
// break of an early route he hasn't moved yet (Slant-Flat read at 0.75 s
// finds him under the slant every time), and a cross running by under a
// safety who is over the post is the nearer route.
//
// What he did. `fact` is the engine's own fact about him (factOf), or null,
// from the snap on (the engine can commit a safety before the read starts).
// `commit` is the move he has made, { move, on, to, toId, by }, or null: he
// can get to `on`, he has left the other route, and the engine's fact agrees
// (commitOf). `by` says what it rests on: "jumped", "man" or "deep" (the
// engine's fact), or "reach" where the engine keeps none. A card or a
// quarterback that wants what the defender did reads `commit`; one that
// wants only whether the engine committed the safety reads `fact`. A named
// move is true when the ball arrives: thrown to `on` he is within 4 yards of
// it at the catch, thrown to `to` he isn't (scripts/qb-concept-keys.test.js).
//
// Null when the snap has no key.
export function keyMove(state) {
  const read = readOf(state);
  const key = read ? keyDefender(state) : null;
  if (!key) return null;
  const out = { concept: state.concept, job: key.job, id: key.id, side: key.side, after: read.after, started: false, move: null, on: null, to: null, toId: null, by: 0, late: null, fact: null, commit: null };
  if (!holding(state)) return out;
  const d = state.byId[key.id];
  out.fact = factOf(state, d, read);
  if (!broken(state.byRole[read.after])) return out;
  out.started = true;
  const [a, b] = read.moves;
  const la = lateTo(state, d, state.byRole[a.on]);
  out.late = b ? { [a.on]: la, [b.on]: lateTo(state, d, state.byRole[b.on]) } : { [a.on]: la };
  out.commit = commitOf(state, read, d, out.late, out.fact);
  if (!b) {
    // A read with one move: he is on its route when he would be there
    // within KEY_MARGIN of the ball, and has made no move otherwise.
    if (la >= KEY_MARGIN) return out;
    out.move = a.name;
    out.on = a.on;
    out.to = a.to;
    out.toId = state.byRole[a.to].id;
    out.by = KEY_MARGIN - la;
    return out;
  }
  const lb = out.late[b.on];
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
//   state.keyMoves = { concept, job, id, side, after, startedAt, now, moves,
//                      fact, commit, commits }
// `startedAt` is when the read's route broke. The lean: `now` is the move he
// is on at the latest tick (null between the two routes), and `moves` each
// move he has leaned to while the ball was held, oldest first:
// [{ move, to, toId, at }], a new entry when he goes from one route to the
// other. What he did: `fact` is the engine's fact about him at the latest
// tick with `at`, when it first held ({ id, by, on, at }, or null), `commit`
// the move he has made at the latest tick (keyMove's, or null), and
// `commits` each move he has made, oldest first: [{ move, to, toId, by, at }].
// It is null on a snap with no key. Nothing in the simulation reads it.
export function watchKey(state) {
  if (!holding(state) || !state.ball || state.ball.state !== "held") return state.keyMoves ?? null;
  const r = keyMove(state);
  if (!r) {
    state.keyMoves = null;
    return null;
  }
  let rec = state.keyMoves;
  if (!rec || rec.id !== r.id || rec.concept !== r.concept) rec = { concept: r.concept, job: r.job, id: r.id, side: r.side, after: r.after, startedAt: null, now: null, moves: [], fact: null, commit: null, commits: [] };
  if (r.started && rec.startedAt == null) rec.startedAt = state.t;
  rec.now = r.move;
  const last = rec.moves[rec.moves.length - 1];
  if (r.move && (!last || last.move !== r.move)) rec.moves.push({ move: r.move, to: r.to, toId: r.toId, at: state.t });
  rec.fact = r.fact ? { ...r.fact, at: rec.fact && rec.fact.id === r.fact.id && rec.fact.by === r.fact.by ? rec.fact.at : state.t } : null;
  rec.commit = r.commit;
  const made = rec.commits[rec.commits.length - 1];
  if (r.commit && (!made || made.move !== r.commit.move)) rec.commits.push({ move: r.commit.move, to: r.commit.to, toId: r.commit.toId, by: r.commit.by, at: state.t });
  state.keyMoves = rec;
  return rec;
}
