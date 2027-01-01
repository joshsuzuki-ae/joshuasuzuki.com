// Reading a throw before it is made, on the measured model: which kind of
// ball suits the moment, and how near the first defender will be when it
// comes down. engine.js catchContest and readSnapshot put that on the
// picture's scale.

import { clamp, pointSegment } from "./geom.js";
import { hypot } from "./math.js";
import { FIELD_WIDTH, END_LINE_OPP } from "./field.js";
import { COVER, ballSteer } from "./cover-move.js";
import { CONTACT, meetBall } from "./contact.js";
import { CATCH, ballHeightAt } from "./ball.js";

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
  // at 0, four in five at 0.2.
  at: [0, 0.4, 1, 1.6, 2.4, 3.5, 5, 10],
  airs: [2, 9, 16, 25],
  late: [
    [-0.42, -0.32, -0.22, -0.05, 0.18, 0.32, 0.48, 1.2],
    [-0.24, -0.14, -0.02, 0.1, 0.24, 0.34, 0.48, 1.2],
    [-0.26, -0.16, -0.05, 0.08, 0.2, 0.3, 0.45, 1.2],
    [-0.4, -0.27, -0.12, 0.02, 0.15, 0.26, 0.42, 1.2],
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

// The kind of ball for a throw to `r` now.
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

const ghost = { x: 0, y: 0, vx: 0, vy: 0, attrs: null, legs: { t: -1 }, cover: { tech: "zone", openT: 0, gaits: [] }, down: 0, fatigue: 1, held: 1, faceTarget: null, kin: null, facing: 0, side: "D", ai: null, id: null, pos: "" };
const dry = { t: 0, los: 0, physics: 2, phase: "air", ball: { state: "air", T: 1, releaseT: 0, target: { x: 0, y: 0 }, aim: { x: 0, y: 0 }, from: { x: 0, y: 0 }, targetId: null, type: "bullet" }, qb: null, byId: null, free: null };
const ARRIVE = { arrive: true };

export const reactOf = (d) => d.ai.ballReact + (d.faceTarget ? 0 : READ.blind);

// Yards off `P` that `d` will be when a ball thrown now comes down in `T`
// seconds: he carries on until he reads it, then breaks as cover-move.js
// has him break.
export function roomAt(state, d, P, T, react = reactOf(d)) {
  const wait = Math.min(T, react);
  const g = ghost;
  g.x = d.x + d.vx * wait;
  g.y = d.y + d.vy * wait;
  g.vx = d.vx;
  g.vy = d.vy;
  const left = T - wait;
  if (left > 1e-3) {
    g.attrs = d.attrs;
    g.down = d.down > 0 ? d.down : 0;
    g.fatigue = d.fatigue ?? 1;
    g.held = d.held ?? 1;
    g.facing = d.facing || 0;
    g.ai = d.ai;
    g.id = d.id;
    g.pos = d.pos;
    g.faceTarget = null;
    g.cover.gaits.length = 0;
    const b = dry.ball;
    b.T = T;
    b.target.x = b.aim.x = P.x;
    b.target.y = b.aim.y = P.y;
    b.from.x = state.qb.x;
    b.from.y = state.qb.y;
    dry.los = state.los;
    dry.qb = state.qb;
    dry.byId = state.byId;
    dry.t = wait;
    const n = clamp(Math.ceil(left / READ.step), READ.fewest, READ.most);
    const h = left / n;
    const tx = clamp(P.x, 0.6, FIELD_WIDTH - 0.6);
    for (let i = 0; i < n; i++) {
      ballSteer(dry, g, tx, P.y, h, ARRIVE);
      g.x += g.vx * h;
      g.y += g.vy * h;
      dry.t += h;
    }
    dry.qb = dry.byId = g.ai = null;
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

// The first defender to the catch: { late, by, room }.
export function raceTo(state, C, T) {
  let n = 0;
  for (const d of state.defense) {
    if (!covering(d)) continue;
    const react = reactOf(d);
    const wait = Math.min(T, react);
    const gap = hypot(d.x + d.vx * wait - C.x, d.y + d.vy * wait - C.y);
    // No nearer than a flat-out run could bring him.
    const least = Math.max(0, gap - Math.max(d.attrs.speed * COVER.ballPace, hypot(d.vx, d.vy)) * (T - wait) - 0.5);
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
  let by = null;
  for (let i = 0; i < n; i++) {
    if (bound[i] >= room) break;
    const e = bound[i] > READ.far ? bound[i] : roomAt(state, order[i], C, T);
    if (e < room) {
      room = e;
      by = order[i].id;
    }
  }
  order.fill(null, 0, n);
  return { late: by === null ? Infinity : lateFor(room, C.y - state.los), by, room };
}

// A man in the lane where the ball passes within his reach.
export function inLane(state, arc, C) {
  const qb = state.qb;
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

const runner = { x: 0, y: 0, vx: 0, vy: 0, attrs: null, down: 0, fatigue: 1, held: 1, faceTarget: null, kin: null, facing: 0, side: "O", id: null, pos: "", route: null, status: "route" };

// Where a receiver going to `P` ends up when the ball comes down.
function meetAt(state, r, P, T) {
  const g = runner;
  const wait = Math.min(T, CONTACT.read);
  g.x = r.x + r.vx * wait;
  g.y = r.y + r.vy * wait;
  g.vx = r.vx;
  g.vy = r.vy;
  g.attrs = r.attrs;
  g.fatigue = r.fatigue ?? 1;
  g.held = 1;
  g.facing = r.facing || 0;
  g.id = r.id;
  g.pos = r.pos;
  g.route = r.route;
  g.status = r.status;
  const b = dry.ball;
  b.T = T;
  b.target.x = b.aim.x = P.x;
  b.target.y = b.aim.y = P.y;
  b.targetId = r.id;
  b.from.x = state.qb.x;
  b.from.y = state.qb.y;
  dry.los = state.los;
  dry.qb = state.qb;
  dry.byId = state.byId;
  const left = T - wait;
  const n = Math.max(1, Math.ceil(left / LEAD.meetStep));
  const h = left / n;
  dry.t = wait;
  for (let i = 0; i < n && left > 1e-3; i++) {
    meetBall(dry, g, P.x, P.y, h);
    g.x += g.vx * h;
    g.y += g.vy * h;
    dry.t += h;
  }
  dry.qb = dry.byId = g.route = b.targetId = null;
  return { x: g.x, y: g.y };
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
