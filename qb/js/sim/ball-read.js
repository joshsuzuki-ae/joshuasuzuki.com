// Reading a throw before it is made, on the measured model: which kind of
// ball suits the moment, and how near the first defender will be when it
// comes down. engine.js catchContest and readSnapshot put that on the
// picture's scale.

import { clamp, pointSegment } from "./geom.js";
import { hypot } from "./math.js";
import { FIELD_WIDTH, END_LINE_OPP } from "./field.js";
import { COVER, ballSteer } from "./cover-move.js";
import { shortReact } from "./cover-move.js";
import { CONTACT, meetBall } from "./contact.js";
import { CATCH, wideShare, helpOf, ballHeightAt, flightTime, throwFeel, feelArm } from "./ball.js";

export const READ = {
  // The dry run of a defender breaking on the ball.
  step: 0.1, // seconds a step
  fewest: 4,
  most: 12,
  blind: 0.18, // seconds more for a man not facing the passer (coverage.js)
  far: 7, // yards past which nobody is run out
  // From yards off the ball at the catch (`at`) to seconds late, by how far
  // downfield it comes down (`airs`). Set so the same lateness is caught
  // about as often at any depth: a fifth at -0.3, half at -0.1, two in three
  // near 0, four in five at 0.2. Past 12 yards it stops a little short of
  // that, so a sound deep throw is seldom read as the worse one.
  at: [0, 0.4, 1, 1.6, 2.4, 3.5, 5, 10],
  airs: [2, 9, 16, 25],
  late: [
    [-0.32, -0.22, -0.12, 0.06, 0.24, 0.38, 0.5, 1.2],
    [-0.16, -0.06, 0.02, 0.1, 0.26, 0.38, 0.5, 1.2],
    [-0.22, -0.14, -0.07, 0.02, 0.1, 0.22, 0.36, 1.2],
    [-0.4, -0.34, -0.17, -0.05, 0.08, 0.24, 0.42, 1.2],
  ],
  // What a man in the lane takes off the picture: about one such throw in
  // twenty-five more is tipped.
  lane: 0.12,
  laneFrom: 2.5,
  laneTo: 2,
  // Which ball.
  lobFrom: 14, // yards downfield from which a vertical is lofted
  touchFrom: 12,
  overFrom: 8, // yards downfield from which a man in the lane calls for touch
};

export const LEAD = {
  rounds: 8,
  done: 0.02,
  // Where he would run through the spot, the ball goes on to meet him.
  meet: 0.8, // share of that overrun taken up
  meetMost: 1,
  meetStep: 1 / 15,
  meetFrom: 0.25, // yards of overrun under which the spot stands
};

const VERTICAL = new Set(["go", "fade", "wheel", "sluggo", "outUp"]);
const DEEP = new Set(["corner", "post", "bendSeam", "seam"]);
const OVER = new Set(["deepCross", "sail", "daggerDig", "dig", "basic", "glance"]);
const FLOAT = new Set(["swing", "tunnel", "screen"]);

const covering = (d) => !(d.rush && d.rush.phase !== "dropped");

// The kind of ball for a throw to `r` now. (On solid bodies this is where
// the choice starts: lane-read.js may take another to clear a body.)
export function pickThrow(state, r, after) {
  const route = r.route;
  const key = route ? route.key : "";
  if (key === "bubble") return "bullet";
  if (FLOAT.has(key)) return "touch";
  let depth = 5;
  if (route) {
    depth = -Infinity;
    for (const p of route.pts) depth = Math.max(depth, p.y - state.los);
  }
  const at = r.y - state.los;
  if (VERTICAL.has(key)) return Number.isNaN(at) || at + Math.max(0, r.vy || 0) * 1.5 >= READ.lobFrom ? "lob" : "touch";
  if (DEEP.has(key) && depth > 15 && state.t > after) return "touch";
  if (OVER.has(key) && at >= READ.overFrom && depth >= READ.touchFrom - 2 && state.defense) {
    // Laid over a man sitting under it.
    const qb = state.qb;
    const to = { x: r.x + (r.vx || 0), y: r.y + (r.vy || 0) };
    const len = hypot(to.x - qb.x, to.y - qb.y);
    for (const d of state.defense) {
      if (!covering(d)) continue;
      const ps = pointSegment(d, qb, to);
      if (ps.d < 1.5 && ps.t * len > 6 && (1 - ps.t) * len > 3) return "touch";
    }
  }
  return "bullet";
}

// ------------------------------------------------------------ the race

// Stand-ins for the man and the snap in a dry run.
const legs = { t: -1 };
const gaits = [];
const cover = { tech: "zone", openT: 0, gaits };
const ghost = { x: 0, y: 0, vx: 0, vy: 0, attrs: null, legs, cover, down: 0, fatigue: 1, held: 1, faceTarget: null, kin: null, facing: 0, side: "D", ai: null, id: null, pos: "", status: "" };
const dryBall = { state: "air", T: 1, releaseT: 0, target: { x: 0, y: 0, z: 1.5 }, aim: { x: 0, y: 0 }, from: { x: 0, y: 0 }, x: 0, y: 0, z: 2, targetId: null, type: "bullet", throwaway: false };
const dry = { t: 0, los: 0, ballX: 0, physics: 2, phase: "air", ball: dryBall, qb: null, byId: null, setup: null, knobs: null, defense: null, receivers: null, free: null, scramble: null, moves: [], misses: [], breakdowns: [], tackle: null, throwInfo: null };
const ARRIVE = { arrive: true };

function stage(state, P, T, id, type) {
  dry.los = state.los;
  dry.ballX = state.ballX;
  dry.qb = state.qb;
  dry.byId = state.byId;
  dry.setup = state.setup;
  dry.knobs = state.knobs;
  dry.defense = state.defense;
  dry.receivers = state.receivers;
  dry.free = state.free || null;
  dry.scramble = state.scramble || null;
  dryBall.T = T;
  dryBall.releaseT = state.t;
  dryBall.target.x = dryBall.aim.x = P.x;
  dryBall.target.y = dryBall.aim.y = P.y;
  dryBall.from.x = dryBall.x = state.qb.x;
  dryBall.from.y = dryBall.y = state.qb.y;
  dryBall.targetId = id;
  dryBall.type = type;
}
function stand(g, p, wait) {
  g.x = p.x + p.vx * wait;
  g.y = p.y + p.vy * wait;
  g.vx = p.vx;
  g.vy = p.vy;
  g.attrs = p.attrs;
  g.down = p.down > 0 ? p.down : 0;
  g.fatigue = p.fatigue ?? 1;
  g.held = p.held ?? 1;
  g.facing = p.facing || 0;
  g.id = p.id;
  g.pos = p.pos;
  g.status = p.status;
  g.faceTarget = null;
  dry.t = dryBall.releaseT + wait;
}
function walk(g, h) {
  g.x += g.vx * h;
  g.y += g.vy * h;
  dry.t += h;
  const k = (dry.t - dryBall.releaseT) / dryBall.T;
  dryBall.x = dryBall.from.x + (dryBall.target.x - dryBall.from.x) * k;
  dryBall.y = dryBall.from.y + (dryBall.target.y - dryBall.from.y) * k;
}

export const reactOf = (d) => d.ai.ballReact + (d.faceTarget ? 0 : READ.blind);

// Yards off `P` that `d` will be when a ball thrown now comes down in `T`
// seconds: he carries on until he reads it, then breaks as cover-move.js
// has him break.
export function roomAt(state, d, P, T, react = reactOf(d), id = null, type = "bullet") {
  const wait = Math.min(T, shortReact(state, d, P.y, id, react));
  const left = T - wait;
  if (left <= 1e-3) return hypot(d.x + d.vx * wait - P.x, d.y + d.vy * wait - P.y);
  const g = ghost;
  stage(state, P, T, id, type);
  stand(g, d, wait);
  g.ai = d.ai;
  Object.assign(legs, d.legs);
  legs.t = -1;
  cover.tech = d.cover ? d.cover.tech : "zone";
  cover.openT = d.cover ? d.cover.openT : 0;
  gaits.length = 0;
  const n = clamp(Math.ceil(left / READ.step), READ.fewest, READ.most);
  const h = left / n;
  const tx = clamp(P.x, 0.6, FIELD_WIDTH - 0.6);
  for (let i = 0; i < n; i++) {
    ballSteer(dry, g, tx, P.y, h, ARRIVE);
    walk(g, h);
  }
  return hypot(g.x - P.x, g.y - P.y);
}

function along(X, Y, x) {
  if (x <= X[0]) return Y[0];
  for (let i = 1; i < X.length; i++) if (x <= X[i]) return Y[i - 1] + ((Y[i] - Y[i - 1]) * (x - X[i - 1])) / (X[i] - X[i - 1]);
  return Y[X.length - 1];
}

// Seconds late for a defender `room` yards off a ball caught `air` yards
// downfield.
export function lateFor(room, air) {
  const A = READ.airs;
  const n = A.length - 1;
  if (air <= A[0]) return along(READ.at, READ.late[0], room);
  if (air >= A[n]) return along(READ.at, READ.late[n], room);
  let i = 1;
  while (air > A[i]) i++;
  const lo = along(READ.at, READ.late[i - 1], room);
  return lo + ((along(READ.at, READ.late[i], room) - lo) * (air - A[i - 1])) / (A[i] - A[i - 1]);
}

const order = [];
const bound = [];

// The first defender to the catch: { late, by, room }. `room` is the yards
// he will be off it, less what a second defender there takes off (ball.js
// helpOf).
export function raceTo(state, C, T, id = null, type = "bullet") {
  const pace = COVER.ballPace ?? 1;
  const air = C.y - state.los;
  let n = 0;
  for (const d of state.defense) {
    if (!covering(d)) continue;
    const react = shortReact(state, d, C.y, id, reactOf(d));
    const wait = Math.min(T, react);
    const gap = hypot(d.x + d.vx * wait - C.x, d.y + d.vy * wait - C.y);
    // No nearer than a flat-out run could bring him.
    const least = Math.max(0, gap - Math.max(d.attrs.speed * pace, hypot(d.vx, d.vy)) * (T - wait) - 0.5);
    let i = n++;
    while (i > 0 && bound[i - 1] > least) {
      bound[i] = bound[i - 1];
      order[i] = order[i - 1];
      i--;
    }
    bound[i] = least;
    order[i] = d;
  }
  let room = Infinity;
  let second = Infinity;
  let by = null;
  const two = wideShare(air) > 0 && CATCH.help > 0;
  for (let i = 0; i < n; i++) {
    if (bound[i] >= (two ? Math.max(room, Math.min(second, CATCH.helpAt)) : room)) break;
    const e = bound[i] > READ.far ? bound[i] : roomAt(state, order[i], C, T, reactOf(order[i]), id, type);
    if (e < room) {
      second = room;
      room = e;
      by = order[i].id;
    } else if (e < second) second = e;
  }
  order.fill(null, 0, n);
  if (two) room = Math.max(0, room - helpOf(second, air));
  return { late: by === null ? Infinity : lateFor(room, air), by, room };
}

// On solid bodies the lane is read off the real flight (lane-read.js sets
// this once, as it loads): rushers count too.
let solidLane = null;
export const readLanesWith = (fn) => (solidLane = fn);

// A man in the lane where the ball passes within his reach. `type` and `id`
// say which throw it is, for solid bodies.
export function inLane(state, arc, C, type = "bullet", id = null) {
  const qb = state.qb;
  if (state.solid && solidLane) {
    const man = solidLane(state, arc, C, type, id);
    if (man !== undefined) return man;
  }
  for (const d of state.defense) {
    if (!covering(d)) continue;
    const ps = pointSegment(d, qb, C);
    if (ps.d > CATCH.laneWide || ps.t * arc.dist < READ.laneFrom || (1 - ps.t) * arc.dist < READ.laneTo) continue;
    const z = ballHeightAt(arc, ps.t * arc.T);
    if (z >= 0.4 && z <= d.attrs.reach + CATCH.laneUp) return d.id;
  }
  return null;
}

// ------------------------------------------------------------ the lead

// The lead with this arm and this throw's own pace. `ahead(T)` is where his
// route has him in T seconds.
export function bodyLead(state, r, typeKey, arm, ahead, edge) {
  const qb = state.qb;
  const feel = throwFeel(state, r.id);
  let P = { x: r.x, y: r.y };
  let T = 0;
  for (let i = 0; i < LEAD.rounds; i++) {
    const d = hypot(P.x - qb.x, P.y - qb.y);
    T = flightTime(typeKey, d, arm * feelArm(feel, typeKey, d));
    const fut = ahead(T);
    const moved = hypot(fut.x - P.x, fut.y - P.y);
    P = { x: fut.x, y: fut.y };
    if (moved < LEAD.done) break;
  }
  return meetLead(state, r, P, () => ahead(T / 2), T, edge);
}

const runner = { x: 0, y: 0, vx: 0, vy: 0, attrs: null, down: 0, fatigue: 1, held: 1, faceTarget: null, kin: null, facing: 0, side: "O", id: null, pos: "", route: null, status: "route" };

// Where a receiver going to `P` ends up when the ball comes down.
function meetAt(state, r, P, T) {
  const g = runner;
  const wait = Math.min(T, CONTACT.read ?? 0.08);
  stage(state, P, T, r.id, "bullet");
  stand(g, r, wait);
  g.held = 1;
  g.route = r.route;
  const left = T - wait;
  const n = Math.max(1, Math.ceil(left / LEAD.meetStep));
  const h = left / n;
  for (let i = 0; i < n && left > 1e-3; i++) {
    meetBall(dry, g, P.x, P.y, h);
    walk(g, h);
  }
  g.route = null;
  return { x: g.x, y: g.y };
}

// Yards off `P` he is left when the ball comes down there.
export function shortOf(state, r, P, T) {
  const at = meetAt(state, r, P, T);
  return hypot(at.x - P.x, at.y - P.y);
}

// Moves a lead that the receiver would run through or fall short of toward
// where his legs take him. `edge` is how near the sideline it may go.
// `mid` is where his route has him halfway there. A man running straight on
// in stride meets the ball as it is.
export function meetLead(state, r, P, mid, T, edge) {
  const run = r.route && r.route.run;
  if (!LEAD.meet || !run || run.left || (state.scramble && state.t - state.scramble.t0 > 0.3)) return P;
  const v = hypot(r.vx, r.vy);
  if (v < 1.5) return P;
  const ax = P.x - r.x;
  const ay = P.y - r.y;
  const len = hypot(ax, ay);
  const M = mid();
  const tail = (2 * hypot(P.x - M.x, P.y - M.y)) / T;
  if (tail > 4.5 && len > 1 && (ax * r.vx + ay * r.vy) / (len * v) > 0.97) return P;
  const at = meetAt(state, r, P, T);
  const dx = at.x - P.x;
  const dy = at.y - P.y;
  const off = hypot(dx, dy);
  if (off < LEAD.meetFrom) return P;
  const k = Math.min(LEAD.meetMost, (off - LEAD.meetFrom) * LEAD.meet) / off;
  const lo = Math.min(edge, P.x, FIELD_WIDTH - P.x);
  return { x: clamp(P.x + dx * k, lo, FIELD_WIDTH - lo), y: Math.min(P.y + dy * k, Math.max(P.y, END_LINE_OPP - 1)) };
}
