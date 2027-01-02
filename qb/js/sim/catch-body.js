// Bodies and hands at the catch point. Recorded in state.reaches and
// state.ballTouch.
//
// A few tenths before the ball arrives, the contest is settled from where
// each man's own run at the ball would have put him (cover-move.js
// ballSteer), at the odds of ball.js. A defender credited with the play
// then closes the last of the way for real: his hand on the ball to break
// it up or take it, his body on the receiver to contest it. One who can't
// get there is credited with nothing, and the receiver plays the ball alone.
// Other defenders converging on the spot take spots of their own. On a
// catch that is made, each of them keeps beside the ball's path.
//
// The plan is kept on the ball as `b.meet`.

import { clamp, lerp, angleDiff, rotateToward } from "./geom.js";
import { atan2, sin, cos } from "./math.js";
import { FIELD_WIDTH, END_LINE_OPP, GRAVITY } from "./field.js";
import { createRng, copyRng } from "./rng.js";
import { bulkOf, gapOf } from "./solid-read.js";
import { meetScreenAhead } from "./screen-play.js";
import { resolveCatch, meetSpot } from "./ball.js";
import { ballSteer, shortReact } from "./cover-move.js";
import { meetBall } from "./contact.js";
import { RPO, rpoDefend } from "./rpo-run.js";

export const CATCH_BODY = {
  on: true,
  lead: 0.55, // seconds before arrival that the contest is settled
  soonest: 0.05, // never sooner than this after the release
  kept: 1, // share of two bodies' gap a projected run keeps off the receiver
  far: 3.2, // yards off the ball past which nobody is looked at
  most: 3, // most defenders whose run is projected, likeliest first
  reach: 2.6, // yards off the ball the likeliest must be reckoned to get
  stride: 4, // steps of the game to one step of a projected run
  hands: 0.51, // seconds before arrival that hands go up
  after: 0.3, // and how long they stay up after it
  // Where the defender plays it from, yards between middles.
  fight: 0.5, // nearest he and the receiver come, hand fighting
  body: 0.57, // in a contest
  swat: 0.52, // off the ball to break it up
  take: 0.32, // off the ball to pick it
  give: 0.32, // most yards the receiver is edged off the ball on a pick
  show: 0.72, // off the receiver when the catch is made anyway
  showFrom: 1.25, // and only a man this near the ball puts a hand in then
  apart: 0.95, // a second defender's spot from the first one's
  wide: 0.85, // and from the receiver
  // On a catch that is made the ball goes by him, never through him.
  clear: 0.6, // yards his middle keeps off the ball's path (0: off)
  clearShow: 0.78, // and then off the receiver, so there is room beside it
  clearAcc: 14, // yd/s^2 he bends his run across with
  // What counts as contact when the ball arrives.
  hand: 0.92, // most yards from his middle to a ball he knocks away
  hold: 0.7, // and to one he catches
  touch: 0.15, // yards past two free bodies' gap that still counts as body contact
  // How hard he goes for it.
  burst: 11, // yd/s^2
  hard: 1.6, // times that to keep out of another body
  slack: 0.04, // yards to spare he wants before he commits
  over: 1.04, // share of top speed
  press: 1.25, // how much sooner than needed he makes up ground
  edgeAcc: 8, // yd/s^2 the receiver gives way with
  // What genuine contests win back for those given up, by depth
  // (short, medium, deep): scale on what a defender takes.
  edge: [1, 1.2, 1.15],
  // Yards taken off a defender's distance for picks alone, by depth. Bodies
  // keep him about that far off a ball the receiver is on, where the odds
  // were fitted to men standing in it. All of it inside `roomFull` yards
  // off the ball, none past `roomOut`, so only the tightest throws gain.
  // Deep balls need the least: there picks keep to the tightest contests
  // (`CATCH.deepPickAt`), and bodies cost fewer of them.
  room: [0.2, 0.15, 0.05],
  roomFull: 0.6,
  roomOut: 0.9,
  // Yards more of that on an RPO, where men who sit on a quick route used
  // to drive through the receiver onto the ball, and where a passer who
  // reads the lane no longer throws through the man who bit.
  rpoRoom: 0.1,
  bands: [10, 20],
  bandOver: 4,
  // For contestRoom: yards added to `room` close in and farther out, by depth.
  readNear: [0.1, 0, -0.05],
  readFar: [0.15, 0, 0],
};

const len = (x, y) => Math.sqrt(x * x + y * y);
const covering = (d) => !(d.rush && d.rush.phase !== "dropped");
const freeMan = (d, t) => covering(d) && !(d.down > 0) && !(d.blockedUntil > t);
const eligible = (r) => !(r.status === "blocking" || (r.route && r.route.stalk) || r.screenBlock);
const inX = (x) => clamp(x, 0.4, FIELD_WIDTH - 0.4);
const inY = (y) => Math.min(y, END_LINE_OPP - 0.4);

function byDepth(V, air) {
  const B = CATCH_BODY;
  const h = B.bandOver / 2;
  const a = lerp(V[0], V[1], clamp((air - B.bands[0] + h) / B.bandOver, 0, 1));
  return lerp(a, V[2], clamp((air - B.bands[1] + h) / B.bandOver, 0, 1));
}
// The odds a ball coming down `air` yards past the line is played at.
export function catchOdds(air, state) {
  const B = CATCH_BODY;
  const more = state && state.rpoRun && state.rpoRun.fam === "rpo" ? B.rpoRoom : 0;
  return { edge: byDepth(B.edge, air), room: byDepth(B.room, air) + more, roomFull: B.roomFull, roomOut: B.roomOut, near: null };
}

// For reading a throw beforehand: the yards off the ball at which the old
// contest (ball-read.js lateFor) costs what the contest costs now, given
// `room`, the yards ballSteer leaves a defender off a ball `air` downfield.
export function contestRoom(room, air) {
  if (!CATCH_BODY.on) return room;
  const B = CATCH_BODY;
  const shift = lerp(byDepth(B.readNear, air), byDepth(B.readFar, air), clamp((room - 1.2) / 0.8, 0, 1));
  // Nothing changes at the ball itself or well clear of anyone.
  const w = clamp(room / 0.6, 0, 1) * clamp((4 - room) / 1, 0, 1);
  return Math.max(0, room + shift * w);
}

const dice = (state, what) => {
  const set = state.setup || {};
  const b = state.ball;
  const which = set.throwSeed !== undefined ? set.throwSeed : `${b.targetId}:${Math.round(b.releaseT * 60)}`;
  return createRng(`${set.seed ?? 1}:catch-${what}:${which}`);
};

// The same throws of the dice each time it is asked.
function fixedDice(state) {
  const g = copyRng(state.rng) || dice(state, "odds");
  const rolls = [g.next(), g.next(), g.next(), g.next()];
  return rolls;
}
// Scratch for one call of resolveCatch. With `live` set the throws are
// drawn from it as they are asked for and kept in `rolls`.
const DICE = {
  rolls: null,
  live: null,
  i: 0,
  next() {
    const i = DICE.i++ % 4;
    if (DICE.live && DICE.rolls[i] < 0) DICE.rolls[i] = DICE.live.next();
    return DICE.rolls[i];
  },
  chance(p) {
    return DICE.next() < p;
  },
};
function replay(rolls) {
  DICE.rolls = rolls;
  DICE.i = 0;
  return DICE;
}

// ------------------------------------------------------------ looking ahead

function ghost(p) {
  return { id: p.id, side: p.side, pos: p.pos, role: p.role, x: p.x, y: p.y, vx: p.vx, vy: p.vy, attrs: p.attrs, down: 0, fatigue: p.fatigue ?? 1, held: p.held ?? 1, faceTarget: p.faceTarget, kin: null, facing: p.facing, ai: p.ai, status: p.status, route: p.route, rush: p.rush, legs: null, cover: null };
}

// A bare snap for projected runs, filled afresh for each. Nothing in it
// outlives the call that fills it.
const VIEW = { t: 0, los: 0, ballX: 0, physics: 2, phase: "air", ball: null, qb: null, byId: {}, setup: null, knobs: null, defense: null, receivers: null, free: null, scramble: null, screen: null, moves: [], misses: [], breakdowns: [], tackle: null, throwInfo: null };
function view(state, receivers, defense) {
  const V = VIEW;
  V.t = state.t;
  V.los = state.los;
  V.ballX = state.ballX;
  V.ball = state.ball;
  V.qb = state.qb;
  V.setup = state.setup;
  V.knobs = state.knobs;
  V.defense = defense;
  V.receivers = receivers;
  V.free = state.free || null;
  V.scramble = state.scramble || null;
  V.screen = state.screen || null;
  V.moves.length = V.misses.length = V.breakdowns.length = 0;
  return V;
}
function clearView() {
  const V = VIEW;
  if (V.byId[V.ball.targetId]) V.byId[V.ball.targetId] = null;
  V.ball = V.qb = V.setup = V.knobs = V.defense = V.receivers = V.free = V.scramble = V.screen = null;
}

const screenThrow = (state) => !!state.screen && !!state.screen.kind && state.ball.targetId === state.screen.targetId;

// Where receiver `r` will be after `n` steps of `dt`.
function ahead(state, r, n, dt) {
  const b = state.ball;
  const g = ghost(r);
  const left = n * dt;
  const run = r.route && r.route.run;
  const ch = run && !run.left && run.chase && run.chase.t0 === b.releaseT ? run.chase : null;
  const to = meetSpot(state, r);
  const bx = inX(to.x);
  const by = inY(to.y);
  let k = 0;
  if (ch && ch.path && state.t < ch.until && r.status !== "settled") {
    const m = ch.path.length / 2 - 1;
    const at = (t) => clamp(Math.round((t - ch.from) * 60), 0, m);
    const span = Math.min(n, Math.max(0, Math.ceil((ch.until - state.t) / dt)));
    const i = at(state.t + span * dt);
    const j = Math.max(0, i - 3);
    // He works off what is left of the miss on the way.
    const now = at(state.t);
    const ex = ch.ex + ch.path[2 * now] - (r.x + r.vx * dt);
    const ey = ch.ey + ch.path[2 * now + 1] - (r.y + r.vy * dt);
    const keep = Math.max(0, 1 - (span * dt) / Math.max(left, 0.2));
    g.x = ch.ex + ch.path[2 * i] - ex * keep;
    g.y = ch.ey + ch.path[2 * i + 1] - ey * keep;
    if (i > j) {
      g.vx = ((ch.path[2 * i] - ch.path[2 * j]) * 60) / (i - j);
      g.vy = ((ch.path[2 * i + 1] - ch.path[2 * j + 1]) * 60) / (i - j);
    }
    k = span;
    if (k >= n) return g;
  }
  if (run && !run.left) {
    const V = view(state, [g], []);
    const h = n - k > 12 ? dt * CATCH_BODY.stride : dt;
    let t = k * dt;
    g.x += g.vx * dt;
    g.y += g.vy * dt;
    t += dt;
    while (t < left - 1e-6) {
      const s = Math.min(h, left - t);
      V.t = state.t + t;
      meetBall(V, g, bx, by, s);
      g.x += g.vx * s;
      g.y += g.vy * s;
      t += s;
    }
    return g;
  }
  // A screen man meets it on his own legs.
  if (!run && screenThrow(state) && meetScreenAhead(state, r, g, bx, by, n, dt)) return g;
  // Other legs: he makes up what he can toward the spot.
  const dx = bx - r.x;
  const dy = by - r.y;
  const d = len(dx, dy);
  const v = len(r.vx, r.vy);
  const most = Math.min(r.attrs.speed, Math.max(v, 2) + 3 * left) * left;
  if (d <= most) {
    g.x = bx;
    g.y = by;
    const w = left > 0 ? 1 / left : 0;
    g.vx = lerp(r.vx, dx * w, 0.5);
    g.vy = lerp(r.vy, dy * w, 0.5);
  } else {
    g.x = r.x + (dx / d) * most;
    g.y = r.y + (dy / d) * most;
  }
  return g;
}

const ARRIVE = { arrive: true };
const THROUGH = { arrive: false };

// Seconds after the release that a defender an RPO scripts drives on the
// ball (rpo-run.js), or -1 when coverage moves him.
function rpoReact(state, d) {
  const P = state.rpoRun;
  if (!P || P.fam !== "rpo" || d.rush || !d.ai || state.free) return -1;
  const b = state.ball;
  if (d.ai.rpoOn && !(d.id === state.conflictId && d.ai.rpoBite)) {
    const r = state.byId[d.ai.rpoOn];
    return !r || r.screenBlock || state.scramble || state.qbRunner || state.tucked ? -1 : d.ai.ballReact;
  }
  const W = RPO.swarm;
  if (b.target.y - state.los > W.under || (state.screen && state.screen.option)) return -1;
  const at = state.rpoBite ? W.bit : W.after;
  if (d.id === state.conflictId && d.ai.rpoBite) return Math.max(at, Math.min(RPO.bite.late, state.drop.mesh + RPO.bite.hold - b.releaseT));
  return at;
}

// The snap as rpoDefend reads it while the ball is in the air.
const RPO_VIEW = { t: 0, los: 0, ballX: 0, physics: 2, phase: "air", ball: null, qb: null, byId: null, rpoRun: null, rpoBite: null, drop: null, conflictId: null, screen: null, scramble: null, free: null, qbRunner: null, tucked: null };
function rpoView(state) {
  const W = RPO_VIEW;
  W.los = state.los;
  W.ballX = state.ballX;
  W.ball = state.ball;
  W.qb = state.qb;
  W.byId = state.byId;
  W.rpoRun = state.rpoRun;
  W.rpoBite = state.rpoBite;
  W.drop = state.drop;
  W.conflictId = state.conflictId;
  W.screen = state.screen;
  W.scramble = state.scramble;
  W.qbRunner = state.qbRunner;
  W.tucked = state.tucked;
  return W;
}

function reactOf(state, d) {
  const b = state.ball;
  if (state.rpoRun) {
    const own = rpoReact(state, d);
    if (own >= 0) return own;
  }
  if (d.legs && d.legs.read != null) return d.legs.read;
  const own = d.ai && d.ai.ballReact != null ? d.ai.ballReact : 0.3;
  return shortReact(state, d, b.target.y, b.targetId, own + (d.faceTarget ? 0 : 0.18));
}

const runsOwn = (d, t, scr) => !!d.legs && d.attrs.body === 2 && !scr && freeMan(d, t);

// About the nearest defender `d` could get to the ball in `left` seconds,
// below nothing by the yards he has to spare. For choosing whom to project.
function reckon(state, d, left, scr) {
  const b = state.ball;
  const P = b.target;
  if (!runsOwn(d, state.t, scr)) return len(P.x - d.x - d.vx * left, P.y - d.y - d.vy * left);
  const wait = clamp(reactOf(state, d) - (state.t - b.releaseT), 0, left);
  const dx = P.x - d.x - d.vx * wait;
  const dy = P.y - d.y - d.vy * wait;
  const dd = len(dx, dy) || 1e-6;
  const t = left - wait;
  const v = (d.vx * dx + d.vy * dy) / dd;
  const top = Math.max(v, d.attrs.speed * 0.95);
  const ta = Math.min(t, (top - v) / 7);
  return dd - Math.max(0, v * ta + 3.5 * ta * ta + top * (t - ta));
}

// Where defender `d`'s own run at the ball puts him after `n` steps. `V`
// is a view holding `R`, the receiver running straight to where he ends.
function ownRun(state, d, r, V, R, n, dt, scr) {
  const b = state.ball;
  const g = ghost(d);
  const left = n * dt;
  if (!runsOwn(d, state.t, scr)) {
    g.x += g.vx * left;
    g.y += g.vy * left;
    return g;
  }
  g.legs = { ...d.legs, room: null, gait: "run" };
  g.cover = { tech: d.cover ? d.cover.tech : "zone", openT: d.cover ? d.cover.openT : 0, gaits: [] };
  R.x = r.x;
  R.y = r.y;
  V.defense[0] = g;
  const react = reactOf(state, d);
  const W = state.rpoRun && rpoReact(state, d) >= 0 ? rpoView(state) : null;
  if (W) {
    g.ai = { ...d.ai };
    g.cover = null;
  }
  const h = n > 12 ? dt * CATCH_BODY.stride : dt;
  const gap = gapOf(d, r) * CATCH_BODY.kept;
  const px = b.target.x;
  const py = b.target.y;
  const tx = clamp(px, 0.6, FIELD_WIDTH - 0.6);
  const flat = py < state.los + 2;
  let t = 0;
  let s = dt;
  while (t < left - 1e-6) {
    g.x += g.vx * s;
    g.y += g.vy * s;
    R.x += R.vx * s;
    R.y += R.vy * s;
    // Bodies keep him off the receiver, as solid.js does.
    const ox = g.x - R.x;
    const oy = g.y - R.y;
    const o2 = ox * ox + oy * oy;
    if (o2 < gap * gap && o2 > 1e-6) {
      const o = Math.sqrt(o2);
      const nx = ox / o;
      const ny = oy / o;
      g.x = R.x + nx * gap;
      g.y = R.y + ny * gap;
      const into = (g.vx - R.vx) * nx + (g.vy - R.vy) * ny;
      if (into < 0) {
        g.vx -= nx * into;
        g.vy -= ny * into;
      }
    }
    t += s;
    s = Math.min(h, left - t);
    if (s <= 1e-6) break;
    V.t = state.t + t;
    const since = V.t - b.releaseT;
    if (since < react) continue;
    if (W) {
      W.t = V.t;
      if (rpoDefend(W, g, s)) continue;
      if (!g.cover) g.cover = { tech: d.cover ? d.cover.tech : "zone", openT: d.cover ? d.cover.openT : 0, gaits: [] };
    }
    g.faceTarget = null;
    const remain = Math.max(0.05, b.T - since);
    const dist = flat ? len(px - g.x, py - g.y) : 0;
    if (flat && dist > g.attrs.speed * remain) {
      const lead = Math.min(0.8, (dist - g.attrs.speed * remain) / g.attrs.speed);
      ballSteer(V, g, inX(px + R.vx * lead), py + R.vy * lead, s, THROUGH);
    } else ballSteer(V, g, tx, py, s, ARRIVE);
  }
  if (W) {
    g.ai = d.ai;
    W.ball = W.qb = W.byId = W.rpoRun = W.drop = W.screen = W.scramble = W.qbRunner = W.tucked = null;
  }
  const sp = len(g.vx, g.vy);
  if (sp > 2.5) g.facing = rotateToward(d.facing, atan2(g.vy, g.vx), 7.5 * left);
  return g;
}

// ------------------------------------------------------------ going for it

// One step of `p` meaning to be at (tx, ty) in `left` seconds, moving about
// (ex, ey) when he gets there.
function close(p, tx, ty, ex, ey, left, dt, acc, top) {
  const B = CATCH_BODY;
  const h = Math.max(left, dt);
  const ax = (tx - p.x) / h;
  const ay = (ty - p.y) / h;
  // Make the ground up early, then settle into the pace he arrives with.
  const k = 1 + (B.press - 1) * clamp((h - 0.1) / 0.25, 0, 1);
  let wx = ex + (ax - ex) * k;
  let wy = ey + (ay - ey) * k;
  const w = len(wx, wy);
  const cap = Math.max(top, len(p.vx, p.vy));
  if (w > cap) {
    wx *= cap / w;
    wy *= cap / w;
  }
  let cx = wx - p.vx;
  let cy = wy - p.vy;
  const c = len(cx, cy);
  const lim = acc * dt;
  if (c > lim) {
    cx *= lim / c;
    cy *= lim / c;
  }
  p.vx += cx;
  p.vy += cy;
  if (p.kin) {
    p.kin.want = len(wx, wy);
    p.kin.asked = true;
  }
}

const topOf = (d) => d.attrs.speed * CATCH_BODY.over * (d.fatigue ?? 1);

// Keeps `p` from running into `o`: no nearer than `gap`.
function keepOff(p, o, gap, dt, acc) {
  let nx = p.x - o.x;
  let ny = p.y - o.y;
  let d = len(nx, ny);
  if (d > gap + 2) return;
  if (d < 1e-4) {
    nx = 1;
    ny = 0;
    d = 1e-4;
  } else {
    nx /= d;
    ny /= d;
  }
  const rel = (p.vx - o.vx) * nx + (p.vy - o.vy) * ny;
  // The fastest he may close and still stop at the gap.
  const room = d - gap;
  const most = room > 0 ? -Math.min(room / dt, Math.sqrt(2 * acc * 0.7 * room)) : Math.min(1.6, -room * 6);
  if (rel >= most) return;
  const add = Math.min(most - rel, acc * (room < 0.08 ? CATCH_BODY.hard : 1) * dt);
  p.vx += nx * add;
  p.vy += ny * add;
}

// Nearest the straight way from (ax, ay) to (bx, by) comes to the origin.
function passes(ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy;
  const u = l2 > 1e-9 ? clamp(-(ax * dx + ay * dy) / l2, 0, 1) : 0;
  return len(ax + dx * u, ay + dy * u);
}

// Fills S with where the defender means to be when the ball arrives.
function spotFor(b, M, rx, ry, S) {
  const B = CATCH_BODY;
  const ux = M.ux;
  const uy = M.uy;
  if (M.play === "contest" || M.play === "catch") {
    const g = M.play === "contest" ? M.body : M.show;
    S.x = rx + ux * g;
    S.y = ry + uy * g;
  } else {
    const off = M.play === "pick" ? B.take : B.swat;
    let x = b.target.x + ux * off;
    let y = b.target.y + uy * off;
    // Never inside the receiver.
    let nx = x - rx;
    let ny = y - ry;
    const n = len(nx, ny);
    if (n < M.body) {
      if (n < 0.05 || (nx * ux + ny * uy) / n < 0.3) {
        nx = ux;
        ny = uy;
      } else {
        nx /= n;
        ny /= n;
      }
      x = rx + nx * M.body;
      y = ry + ny * M.body;
    }
    S.x = x;
    S.y = y;
  }
  S.x = inX(S.x);
  S.y = inY(S.y);
  return S;
}

// The pace he arrives with.
function paceFor(M, rvx, rvy, d, S, left, E) {
  const rv = len(rvx, rvy);
  const ax = (S.x - d.x) / Math.max(left, 0.05);
  const ay = (S.y - d.y) / Math.max(left, 0.05);
  const a = len(ax, ay);
  if (rv > 3.5 && a > 1 && (ax * rvx + ay * rvy) / (a * rv) > 0.5) {
    E.x = rvx;
    E.y = rvy;
    return E;
  }
  // Coming at him: through the spot, under some control.
  const want = M.play === "contest" ? 4 : 3;
  const k = a > 1e-3 ? Math.min(a, want) / a : 0;
  E.x = ax * k + rvx * 0.3;
  E.y = ay * k + rvy * 0.3;
  return E;
}

const S = { x: 0, y: 0 };
const E = { x: 0, y: 0 };

function playOf(res) {
  if (res.kind === "int") return "pick";
  if (res.kind === "pbu") return "breakup";
  if (res.why === "contested") return "contest";
  return null;
}
const manOf = (res, play, odds) => (play === "pick" || !odds.near ? res.def : odds.near);

const handOf = (d) => CATCH_BODY.hand * (bulkOf(d).arm / 0.86);
const handOk = (d, b, x = d.x, y = d.y) => len(x - b.target.x, y - b.target.y) <= handOf(d);
const holdOk = (b, x, y) => len(x - b.target.x, y - b.target.y) <= CATCH_BODY.hold;
const bodyOk = (d, r, gap) => gap <= gapOf(d, r) + CATCH_BODY.touch;
const fightOf = (d, r) => CATCH_BODY.fight * (gapOf(d, r) / 0.6);

// Where `d` gets to in `n` steps going for (tx, ty), round the receiver
// who runs from `r` to (rx, ry).
const TRY = { x: 0, y: 0, vx: 0, vy: 0, kin: null, by: 9 };
const PAST = { x: 0, y: 0, vx: 0, vy: 0 };
function tryRun(d, r, tx, ty, rx, ry, ex, ey, n, dt, top, gap, b = null, side = 0) {
  const g = TRY;
  g.by = 9;
  const o = PAST;
  const left = n * dt;
  g.x = d.x;
  g.y = d.y;
  g.vx = d.vx;
  g.vy = d.vy;
  o.x = r.x;
  o.y = r.y;
  o.vx = (rx - r.x) / left;
  o.vy = (ry - r.y) / left;
  const h = n > 12 ? 4 : 1;
  for (let i = 0; i < n; i += h) {
    const s = Math.min(h, n - i) * dt;
    close(g, tx, ty, ex, ey, (n - i) * dt, s, CATCH_BODY.burst, top);
    if (b && side) letBy(b, g, side, (n - i) * dt, s);
    keepOff(g, o, gap, s, CATCH_BODY.burst);
    if (b) g.by = Math.min(g.by, sweptBy(b, g, (n - i) * dt, s));
    g.x += g.vx * s;
    g.y += g.vy * s;
    o.x += o.vx * s;
    o.y += o.vy * s;
  }
  return g;
}

const TURNS = [0, 0.45, -0.45, 0.9, -0.9, 1.4, -1.4];

// Picks the side of the receiver `d` plays the ball from: the one he is
// on, turned only as far as it takes to get there without crossing him.
function choose(state, M, d, r, R, G, n, dt, scr, ghosts) {
  const B = CATCH_BODY;
  const b = state.ball;
  const P = b.target;
  const left = n * dt;
  let cx = d.x - r.x;
  let cy = d.y - r.y;
  const c = len(cx, cy);
  let gx = G.x - R.x;
  let gy = G.y - R.y;
  const g = len(gx, gy);
  let base;
  if (c > 0.3) {
    base = atan2(cy, cx);
    // Lean toward where his own run was taking him, never across.
    if (g > 0.3) base += clamp(angleDiff(base, atan2(gy, gx)), -0.7, 0.7) * 0.6;
  } else if (g > 0.3) base = atan2(gy, gx);
  else base = atan2(b.from.y - P.y, b.from.x - P.x);
  const fight = fightOf(d, r);
  const floor = Math.min(fight, c) * 0.85;
  const speed = topOf(d);
  const most = M.play === "pick" ? B.hold : M.play === "breakup" ? handOf(d) : M.play === "contest" ? gapOf(d, r) + B.touch : handOf(d) + 0.25;
  let best = null;
  let top = -Infinity;
  let crowd = false;
  for (const q of ghosts) if (q !== G && len(q.x - R.x, q.y - R.y) < 1.8) crowd = true;
  for (let i = 0; i < TURNS.length; i++) {
    const a = base + TURNS[i];
    const ux = cos(a);
    const uy = sin(a);
    M.ux = ux;
    M.uy = uy;
    let ex = 0;
    let ey = 0;
    if (M.play === "pick" && !scr) {
      // The receiver is edged off the ball, away from him.
      const along = (R.x - P.x) * ux + (R.y - P.y) * uy;
      const need = clamp(M.body - B.take + along, 0, Math.min(B.give, 1.2 * left));
      ex = -ux * need;
      ey = -uy * need;
    }
    const rx = R.x + ex;
    const ry = R.y + ey;
    spotFor(b, M, rx, ry, S);
    const fx = S.x - rx;
    const fy = S.y - ry;
    if (c > 0.3 && passes(cx, cy, fx, fy) < floor) continue;
    paceFor(M, R.vx, R.vy, d, S, left, E);
    const end = tryRun(d, r, S.x, S.y, rx, ry, E.x, E.y, n, dt, speed, fight);
    const gap = len(end.x - rx, end.y - ry);
    const off = len(end.x - P.x, end.y - P.y);
    const spare = most - (M.play === "contest" ? gap : off);
    let score = Math.min(spare, 0.25) * 4 - Math.abs(TURNS[i]) * 0.5 - len(end.x - S.x, end.y - S.y) * 0.5;
    // In a contest, the shoulder nearer the ball.
    if (M.play === "contest") score -= Math.max(0, off - 0.8) * 1.5;
    let jam = 0;
    if (crowd) for (const q of ghosts) if (q !== G) jam = Math.max(jam, 0.9 - len(q.x - S.x, q.y - S.y));
    score -= jam;
    if (score > top) {
      top = score;
      best = { ux, uy, ex, ey, spare };
    }
    if (i === 0 && spare > 0.15 && !jam && (M.play !== "contest" || off < 0.9)) break;
    // A hand put in on a catch that is made anyway is for show.
    if (M.play === "catch" && i >= 2) break;
  }
  if (!best) return null;
  M.ux = best.ux;
  M.uy = best.uy;
  M.gx = best.ex;
  M.gy = best.ey;
  return best;
}

// ------------------------------------------------------------ letting it by

// The ball's path in its own terms: `al` yards past the catch point along
// it (under nothing before it), `off` yards to its left.
const WAY = { ux: 0, uy: 1, vh: 20 };
function wayOf(b) {
  const fx = b.target.x - b.from.x;
  const fy = b.target.y - b.from.y;
  const l = len(fx, fy) || 1;
  WAY.ux = fx / l;
  WAY.uy = fy / l;
  WAY.vh = Math.max(4, l / Math.max(0.1, b.T));
  return WAY;
}
const alongOf = (b, x, y) => (x - b.target.x) * WAY.ux + (y - b.target.y) * WAY.uy;
const offOf = (b, x, y) => (y - b.target.y) * WAY.ux - (x - b.target.x) * WAY.uy;
const offWay = (b, x, y) => len(Math.max(0, alongOf(b, x, y)), offOf(b, x, y));

// Nearest the ball comes to `p` over the next `s` seconds.
function sweptBy(b, p, left, s) {
  const ax = -WAY.vh * left - alongOf(b, p.x, p.y);
  const ay = -offOf(b, p.x, p.y);
  const va = p.vx * WAY.ux + p.vy * WAY.uy;
  const vo = p.vy * WAY.ux - p.vx * WAY.uy;
  const dx = (WAY.vh - va) * s;
  const dy = -vo * s;
  if (ax - dx > 1.5 || ax + dx < -1.5) return 9;
  return passes(ax, ay, ax + dx, ay + dy);
}

// Bends `p`'s run so the ball passes on his far side, he on `side` of it.
function letBy(b, p, side, left, dt) {
  const B = CATCH_BODY;
  const W = B.clear;
  const al = alongOf(b, p.x, p.y);
  const va = p.vx * WAY.ux + p.vy * WAY.uy;
  let k = (al + WAY.vh * left) / Math.max(4, WAY.vh - va);
  if (k < -0.03) return;
  k = clamp(k, 0, left);
  const at = al + va * k;
  if (at >= W) return;
  const need = at > 0 ? Math.sqrt(W * W - at * at) : W;
  const have = (offOf(b, p.x, p.y) + (p.vy * WAY.ux - p.vx * WAY.uy) * k) * side;
  if (have >= need) return;
  const add = Math.min((need - have) / Math.max(0.08, k * 0.8), B.clearAcc * dt) * side;
  p.vx -= WAY.uy * add;
  p.vy += WAY.ux * add;
}

// Turns the way (ux, uy) from (rx, ry) round the receiver, `g` out, until
// it is clear of the ball's path on `side`. False when no turn is.
function roundClear(b, rx, ry, ux, uy, g, side, O) {
  const W = CATCH_BODY.clear + 0.04;
  const a0 = atan2(uy, ux);
  // Which way round leads out to that side.
  const out = atan2(WAY.ux * side, -WAY.uy * side);
  const turn = angleDiff(a0, out) < 0 ? -1 : 1;
  for (let i = 0; i <= 24; i++) {
    const a = a0 + turn * i * 0.13;
    const cx = cos(a);
    const cy = sin(a);
    const x = rx + cx * g;
    const y = ry + cy * g;
    if (offWay(b, x, y) < W || offOf(b, x, y) * side < 0) continue;
    O.x = cx;
    O.y = cy;
    return true;
  }
  return false;
}
const O = { x: 0, y: 0 };

// The side the receiver is running in from across the path, or 0. A man
// who waits there is squeezed between him and the ball.
function sweptSide(b, r, R) {
  const from = offOf(b, r.x, r.y);
  const to = offOf(b, R.x, R.y);
  if (Math.abs(from) < 1 || Math.abs(from) - Math.abs(to) < 1) return 0;
  return from > 0 ? 1 : -1;
}

// Moves the spot of a defender who only contests a catch that is made to
// beside the ball's path, on whichever side he can get to.
function clearSpot(b, M, d, r, R, G, n, dt, ghosts) {
  const B = CATCH_BODY;
  const P = b.target;
  const left = n * dt;
  wayOf(b);
  const fight = fightOf(d, r);
  const speed = topOf(d);
  spotFor(b, M, R.x, R.y, S);
  paceFor(M, R.vx, R.vy, d, S, left, E);
  const mine = offOf(b, S.x, S.y) >= 0 ? 1 : -1;
  M.side = mine;
  if (offWay(b, S.x, S.y) >= B.clear && tryRun(d, r, S.x, S.y, R.x, R.y, E.x, E.y, n, dt, speed, fight, b).by >= B.clear) return;
  const ux0 = M.ux;
  const uy0 = M.uy;
  const a0 = atan2(uy0, ux0);
  const most = handOf(d) + 0.25;
  M.show = Math.max(M.show, B.clearShow);
  const swept = sweptSide(b, r, R);
  let top = -Infinity;
  for (let side = -1; side <= 1; side += 2) {
    if (!roundClear(b, R.x, R.y, ux0, uy0, M.show, side, O)) continue;
    const a1 = atan2(O.y, O.x);
    const on = angleDiff(a0, a1) < 0 ? -1 : 1;
    for (let j = 0; j < 3; j++) {
      const a = a1 + on * j * 0.4;
      const ux = cos(a);
      const uy = sin(a);
      const x = inX(R.x + ux * M.show);
      const y = inY(R.y + uy * M.show);
      if (offWay(b, x, y) < B.clear) continue;
      S.x = x;
      S.y = y;
      paceFor(M, R.vx, R.vy, d, S, left, E);
      const end = tryRun(d, r, x, y, R.x, R.y, E.x, E.y, n, dt, speed, fight, b, side);
      let score = -Math.max(0, B.clear - end.by) * 12 - Math.abs(angleDiff(a0, a)) * 0.4 - Math.max(0, len(end.x - P.x, end.y - P.y) - most) * 3;
      // Unless he is running in with him.
      if (side === swept && offOf(b, d.x, d.y) * side < 1.2) score -= 1.5;
      for (const q of ghosts) if (q !== G) score -= Math.max(0, 0.9 - len(q.x - x, q.y - y));
      if (score > top) {
        top = score;
        M.ux = ux;
        M.uy = uy;
        M.side = side;
      }
    }
  }
}

// The target where he will be, and any teammate who may end nearer the ball.
function others(state, r, R, left) {
  const P = state.ball.target;
  const recs = [R];
  const own = len(R.x - P.x, R.y - P.y);
  for (const o of state.receivers) {
    if (o === r) continue;
    const x = o.x + o.vx * left;
    const y = o.y + o.vy * left;
    if (len(x - P.x, y - P.y) >= own || !eligible(o)) continue;
    const g = ghost(o);
    g.x = x;
    g.y = y;
    recs.push(g);
  }
  return recs;
}

// What he is seen going for: a pick that will be saved is a breakup.
const shown = (state, M, saves) => (M.play === "pick" && saves && saves(state) ? "breakup" : M.play);

const WHO = [];
const HOW = [];

// The few defenders likeliest to be at the ball, likeliest first, in WHO.
function likeliest(state, left, scr) {
  const B = CATCH_BODY;
  const P = state.ball.target;
  WHO.length = HOW.length = 0;
  for (const d of state.defense) {
    if (!covering(d)) continue;
    const lim = B.far + Math.max(d.attrs.speed, len(d.vx, d.vy)) * left;
    const dx = d.x - P.x;
    const dy = d.y - P.y;
    if (dx * dx + dy * dy > lim * lim) continue;
    const e = reckon(state, d, left, scr);
    if (e > B.far) continue;
    let i = WHO.length;
    if (i >= B.most) {
      if (e >= HOW[i - 1]) continue;
      i--;
    }
    while (i > 0 && HOW[i - 1] > e) {
      WHO[i] = WHO[i - 1];
      HOW[i] = HOW[i - 1];
      i--;
    }
    WHO[i] = d;
    HOW[i] = e;
  }
  if (WHO.length && HOW[0] > B.reach) WHO.length = 0;
  return WHO;
}

function plan(state, n, dt) {
  const B = CATCH_BODY;
  const b = state.ball;
  const P = b.target;
  const left = n * dt;
  const M = { t0: state.t, at: state.t + left, rec: b.targetId, def: null, play: null, ux: 0, uy: 1, body: B.body, show: B.show, gx: 0, gy: 0, rx: 0, ry: 0, rvx: 0, rvy: 0, rolls: null, runs: null, others: [], pace: {}, reach: -1, lost: null, done: false };
  b.meet = M;
  const r = b.targetId ? state.byId[b.targetId] : null;
  if (!r || !eligible(r) || P.x < 0.15 || P.x > FIELD_WIDTH - 0.15 || P.y > END_LINE_OPP) return M;
  const F = state.playAction;
  if (F && F.rb === r.id && F.off === null && F.path !== undefined && state.t < F.out) return M;
  const scr = screenThrow(state);
  const who = likeliest(state, left, scr);
  if (!who.length) return M;
  const R = ahead(state, r, n, dt);
  const run = ghost(R);
  run.vx = (R.x - r.x) / left;
  run.vy = (R.y - r.y) / left;
  const V = view(state, [run], [null]);
  V.byId[r.id] = run;
  const ghosts = [];
  for (const d of who) {
    const g = ownRun(state, d, r, V, run, n, dt, scr);
    g.off = len(g.x - P.x, g.y - P.y);
    let i = ghosts.length;
    while (i > 0 && ghosts[i - 1].off > g.off) {
      ghosts[i] = ghosts[i - 1];
      i--;
    }
    ghosts[i] = g;
  }
  WHO.length = 0;
  if (ghosts[0].off > B.far) {
    clearView();
    return M;
  }
  M.rolls = fixedDice(state);
  V.t = state.t;
  V.receivers = others(state, r, R, left);
  V.defense = ghosts;
  const odds = catchOdds(P.y - state.los, state);
  const res = resolveCatch(V, replay(M.rolls), odds);
  clearView();
  if (res.rec && res.rec.id !== r.id) return M;
  let play = playOf(res);
  const G = play ? manOf(res, play, odds) : odds.near || res.def;
  if (!G) return M;
  const d = state.byId[G.id];
  if (!play && res.kind === "complete" && G.off < B.showFrom && !scr) play = "catch";
  M.rx = R.x;
  M.ry = R.y;
  M.rvx = R.vx;
  M.rvy = R.vy;
  if (play && !freeMan(d, state.t)) {
    if (play !== "catch") M.lost = play;
    play = null;
  }
  let got = null;
  if (play) {
    M.body = B.body * (gapOf(d, r) / 0.6);
    M.play = play;
    if (play === "catch") M.show = clamp(len(G.x - R.x, G.y - R.y), M.body + 0.06, B.show);
    got = choose(state, M, d, r, R, G, n, dt, scr, ghosts);
    if (!got || got.spare < B.slack) {
      // What he can't do one way he may do the other.
      const alt = play === "contest" ? "breakup" : play === "breakup" && len(R.x - P.x, R.y - P.y) < 1.2 ? "contest" : play === "pick" ? "breakup" : null;
      got = null;
      if (alt) {
        M.play = alt;
        M.gx = M.gy = 0;
        got = choose(state, M, d, r, R, G, n, dt, scr, ghosts);
        if (got && got.spare >= B.slack) M.lost = `${play}>${alt}`;
        else got = null;
      }
      if (!got && play !== "catch") M.lost = play;
    }
  }
  if (got) M.def = d.id;
  else {
    M.play = null;
    M.gx = M.gy = 0;
  }
  const by = B.clear > 0 && res.kind === "complete" && !scr;
  if (by && M.def) clearSpot(b, M, d, r, R, G, n, dt, ghosts);
  if (!scr) spread(state, M, ghosts, R, by);
  // Only the runs of men moved from here are needed at arrival.
  if (M.def || M.others.length) {
    M.runs = [];
    for (const g of ghosts) if (g.id === M.def || M.others.some((o) => o.id === g.id)) M.runs.push({ id: g.id, x: g.x, y: g.y, vx: g.vx, vy: g.vy, facing: g.facing });
  }
  return M;
}

// Separate spots for the other defenders coming to the same place.
function spread(state, M, ghosts, R, by) {
  const B = CATCH_BODY;
  const b = state.ball;
  const r = state.byId[R.id];
  const rx = R.x + M.gx;
  const ry = R.y + M.gy;
  const taken = [];
  if (M.def) {
    spotFor(b, M, rx, ry, S);
    taken.push({ x: S.x, y: S.y });
  }
  for (const g of ghosts) {
    if (g.id === M.def) continue;
    const d = state.byId[g.id];
    if (!freeMan(d, state.t)) continue;
    let x = g.x;
    let y = g.y;
    const fromR = len(x - rx, y - ry);
    if (fromR > 2.5) continue;
    const cx = d.x - r.x;
    const cy = d.y - r.y;
    const mine = len(cx, cy) > 0.2 ? atan2(cy, cx) : atan2(y - ry, x - rx);
    let moved = false;
    const least = taken.length ? B.wide : (B.body + 0.08) * (gapOf(d, r) / 0.6);
    if (fromR < least) {
      x = rx + cos(mine) * least;
      y = ry + sin(mine) * least;
      moved = true;
    }
    for (const o of taken) {
      if (len(x - o.x, y - o.y) >= B.apart) continue;
      // Round the receiver, on the side he is already on.
      const base = atan2(o.y - ry, o.x - rx);
      const turn = angleDiff(base, mine) < 0 ? -1 : 1;
      const rad = Math.max(B.wide, fromR, len(o.x - rx, o.y - ry));
      for (let k = 1; k <= 8; k++) {
        const a = base + turn * k * 0.3;
        x = rx + cos(a) * rad;
        y = ry + sin(a) * rad;
        if (taken.every((q) => len(x - q.x, y - q.y) >= B.apart)) break;
      }
      moved = true;
    }
    x = inX(x);
    y = inY(y);
    let side = 0;
    if (by && moved) {
      wayOf(b);
      const now = offOf(b, d.x, d.y);
      const then = offOf(b, x, y);
      side = (Math.abs(then) > 0.3 || Math.abs(now) < 0.15 ? then : now) >= 0 ? 1 : -1;
      const swept = sweptSide(b, r, R);
      const squeezed = side === swept && now * side < 1.2 && offWay(b, x, y) < 1.2;
      if (squeezed) side = -side;
      if (squeezed || offWay(b, x, y) < B.clear + 0.04) {
        const rad = Math.max(least, len(x - rx, y - ry));
        const spot = besideFor(b, rx, ry, x - rx, y - ry, rad, side, taken);
        if (spot) {
          x = spot.x;
          y = spot.y;
          side = spot.side;
        }
      }
    }
    taken.push({ x, y });
    if (moved) M.others.push(side ? { id: g.id, ox: x - rx, oy: y - ry, side } : { id: g.id, ox: x - rx, oy: y - ry });
  }
}

// A spot for a second defender beside the ball's path and clear of the
// others': on `side` if there is one, else across, else further back.
function besideFor(b, rx, ry, ox, oy, rad, side, taken) {
  const B = CATCH_BODY;
  let first = null;
  for (const sd of [side, -side]) {
    if (!roundClear(b, rx, ry, ox, oy, rad, sd, O)) continue;
    const x = inX(rx + O.x * rad);
    const y = inY(ry + O.y * rad);
    if (taken.every((q) => len(x - q.x, y - q.y) >= B.apart)) return { x, y, side: sd };
    if (!first) first = { x, y, side: sd };
  }
  if (!first) return null;
  const off = Math.max(B.clear + 0.04, offOf(b, first.x, first.y) * first.side) * first.side;
  let al = alongOf(b, first.x, first.y);
  for (let i = 0; i < 4; i++) {
    al -= B.apart * 0.5;
    first.x = inX(b.target.x + WAY.ux * al - WAY.uy * off);
    first.y = inY(b.target.y + WAY.uy * al + WAY.ux * off);
    if (taken.every((q) => len(first.x - q.x, first.y - q.y) >= B.apart) && len(first.x - rx, first.y - ry) >= rad * 0.9) break;
  }
  return first;
}

// ------------------------------------------------------------ each step

function handFor(d, x, y, both) {
  if (both) return "both";
  return cos(d.facing) * (y - d.y) - sin(d.facing) * (x - d.x) > 0 ? "left" : "right";
}

function raise(state, M, d, saves) {
  const b = state.ball;
  const play = shown(state, M, saves);
  M.reach = state.reaches.length;
  state.reaches.push({ id: d.id, t0: state.t, t: M.at, t1: M.at + CATCH_BODY.after, kind: "contest", x: b.target.x, y: b.target.y, z: b.catchZ ?? 1.5, hand: handFor(d, b.target.x, b.target.y, play === "pick" || play === "contest"), hit: null, play, with: M.rec, ax: d.x, ay: d.y, rx: M.rx, ry: M.ry });
}

// Where the two will be when the ball arrives, for whoever draws it.
function foretell(state, M, d, rx, ry, left) {
  const k = state.reaches[M.reach];
  if (!k) return;
  spotFor(state.ball, M, rx, ry, S);
  const w = clamp(1 - left / 0.3, 0, 1);
  k.ax = lerp(S.x, d.x + d.vx * left, w);
  k.ay = lerp(S.y, d.y + d.vy * left, w);
  k.rx = rx;
  k.ry = ry;
}

function lower(k, t) {
  k.hit = false;
  k.t1 = Math.max(k.t0, Math.min(k.t1, t + 0.15));
  if (k.t > t) k.t = Math.max(k.t0, t);
}

function shut(state, M) {
  const k = M.reach >= 0 ? state.reaches[M.reach] : null;
  if (k && k.hit === null) lower(k, state.t);
  M.reach = -1;
}

// The flight ended before the ball arrived: hands raised for the catch
// come down empty and the plan for it is dropped. Safe to call twice.
export function closeContest(state) {
  const b = state.ball;
  if (!b) return;
  const M = b.meet;
  if (M && M.done) return;
  if (state.reaches) for (const k of state.reaches) if (k.kind === "contest" && (k.hit === null || (k.hit === false && k.t > state.t))) lower(k, state.t);
  if (M) {
    letGo(state, M);
    delete b.meet;
  }
}

function letGo(state, M) {
  for (const id in M.pace) {
    const p = state.byId[id];
    if (p && p.solid) p.solid.blind = false;
  }
}

function face(d, x, y, dt) {
  if (d.legs) d.legs.face = rotateToward(d.facing, atan2(y - d.y, x - d.x), 7 * dt);
}

// A man moved from here goes on from the pace he really had over the last
// step, whatever his own steering has asked for since.
function held(M, p, dt) {
  // A step aside he was carrying (cover-space.js) is in that pace already.
  const R = p.legs && p.legs.room;
  if (R && !R.held) R.sx = R.sy = 0;
  const s = p.solid;
  if (s) {
    s.blind = true;
    // Nor is he led back to the line he swerved off.
    if (s.on) {
      s.lead = false;
      s.rest = 9;
    }
  }
  const v = M.pace[p.id];
  if (!v) return;
  const vx = (p.x - v[0]) / dt;
  const vy = (p.y - v[1]) / dt;
  // (A correction by the solver shows in where he is; only part in his pace.)
  p.vx = v[2] + clamp(vx - v[2], -0.5, 0.5);
  p.vy = v[3] + clamp(vy - v[3], -0.5, 0.5);
}
function hold(M, p) {
  const v = M.pace[p.id] || (M.pace[p.id] = [0, 0, 0, 0]);
  v[0] = p.x;
  v[1] = p.y;
  // With the step aside his own steering has taken off for this step.
  const R = p.legs && p.legs.room;
  const off = R && !R.held;
  v[2] = off ? p.vx + R.sx : p.vx;
  v[3] = off ? p.vy + R.sy : p.vy;
}

// Once a step while the ball is in the air, after everyone has steered.
// `saves(state)` says whether a pick on this throw will be broken up instead.
export function catchBodyStep(state, dt, saves = null) {
  const B = CATCH_BODY;
  const b = state.ball;
  if (!B.on || b.throwaway || !b.target || !state.reaches) return;
  let M = b.meet;
  const since = state.t - b.releaseT;
  if (M ? !M.runs : b.T - since > B.lead) return;
  const n = Math.ceil((b.T - since - 1e-6) / dt);
  if (n <= 0) return;
  const left = n * dt;
  if (!M && (left > B.lead || (since < B.soonest && left > 0.3))) return;
  const r = b.targetId ? state.byId[b.targetId] : null;
  if (!r) return;
  if (!M) {
    M = plan(state, n, dt);
    if (!M.runs) return;
  }
  const edged = !!(M.gx || M.gy);
  if (edged) {
    // Edged off the ball by the man taking it.
    held(M, r, dt);
    close(r, M.rx + M.gx, M.ry + M.gy, M.rvx, M.rvy, left, dt, B.edgeAcc, r.attrs.speed);
    const seen = r.route && r.route.run && r.route.run.seen;
    if (seen) {
      seen.vx = r.vx;
      seen.vy = r.vy;
    }
  } else {
    // Follow where the receiver is really going.
    const w = clamp(1 - left / 0.35, 0, 1) * 0.4;
    M.rx = lerp(M.rx, r.x + r.vx * left, w);
    M.ry = lerp(M.ry, r.y + r.vy * left, w);
  }
  let rx = M.rx + M.gx;
  let ry = M.ry + M.gy;
  if (edged) {
    const w = clamp(1 - left / 0.25, 0, 1);
    rx = lerp(rx, r.x + r.vx * left, w);
    ry = lerp(ry, r.y + r.vy * left, w);
  }
  const d = M.def ? state.byId[M.def] : null;
  if (d) {
    held(M, d, dt);
    spotFor(b, M, rx, ry, S);
    const fly = Math.max(dt, b.T - since);
    if (M.side) {
      wayOf(b);
      if (offWay(b, S.x, S.y) < B.clear && roundClear(b, rx, ry, M.ux, M.uy, M.show, M.side, O)) {
        S.x = inX(rx + O.x * M.show);
        S.y = inY(ry + O.y * M.show);
      }
    }
    paceFor(M, r.vx, r.vy, d, S, left, E);
    // Round the receiver's body when the straight way cuts across it.
    const cx = d.x - r.x;
    const cy = d.y - r.y;
    const fx = S.x - rx;
    const fy = S.y - ry;
    const c = len(cx, cy);
    const gap = M.body * (B.fight / B.body);
    if (c > 0.2 && left > 0.1 && passes(cx, cy, fx, fy) < gap * 0.9) {
      const a0 = atan2(cy, cx);
      const turn = angleDiff(a0, atan2(fy, fx));
      const a = a0 + clamp(turn, -1.1, 1.1);
      const rad = Math.max(gap + 0.12, Math.min(c, 1));
      const part = clamp(1.1 / Math.max(1.1, Math.abs(turn)), 0.4, 1) * left;
      const tx = r.x + (rx - r.x) * (part / left) + cos(a) * rad;
      const ty = r.y + (ry - r.y) * (part / left) + sin(a) * rad;
      close(d, tx, ty, E.x, E.y, Math.max(part, 0.12), dt, B.burst, topOf(d));
    } else close(d, S.x, S.y, E.x, E.y, left, dt, B.burst, topOf(d));
    if (M.side) letBy(b, d, M.side, fly, dt);
    keepOff(d, r, gap, dt, B.burst);
    if (len(d.vx, d.vy) < 4) face(d, b.from.x, b.from.y, dt);
    if (M.reach < 0 && left <= B.hands) raise(state, M, d, saves);
    if (M.reach >= 0) foretell(state, M, d, rx, ry, left);
  }
  if (edged) hold(M, r);
  if (d) hold(M, d);
  for (const o of M.others) {
    const q = state.byId[o.id];
    if (inLane(state, q.id)) {
      // He is playing the ball in flight; that comes first.
      delete M.pace[q.id];
      if (q.solid) q.solid.blind = false;
      continue;
    }
    if (!freeMan(q, state.t)) {
      hold(M, q);
      continue;
    }
    held(M, q, dt);
    S.x = inX(rx + o.ox);
    S.y = inY(ry + o.oy);
    paceFor(M, r.vx, r.vy, q, S, left, E);
    close(q, S.x, S.y, E.x, E.y, left, dt, B.burst * 0.8, topOf(q));
    if (o.side) {
      wayOf(b);
      letBy(b, q, o.side, Math.max(dt, b.T - since), dt);
    }
    keepOff(q, r, gapOf(q, r) + 0.08, dt, B.burst);
    if (d) keepOff(q, d, gapOf(q, d) + 0.1, dt, B.burst);
    hold(M, q);
  }
}


function inLane(state, id) {
  const R = state.reaches;
  for (let i = R.length - 1; i >= 0; i--) if (R[i].id === id && R[i].hit === null && R[i].kind === "lane") return true;
  return false;
}

// ------------------------------------------------------------ arrival

// Where each defender's own run had him. One left to run it is where he is.
function shadow(state, M) {
  const D = state.defense;
  const out = new Array(D.length);
  for (let i = 0; i < D.length; i++) {
    const d = D[i];
    out[i] = d;
    if (!M.pace[d.id]) continue;
    const q = M.runs.find((e) => e.id === d.id);
    if (q) out[i] = Object.assign(ghost(d), q);
  }
  return out;
}

// The ball has arrived. Stands in for resolveCatch on solid bodies.
export function arriveCatch(state, rng) {
  const B = CATCH_BODY;
  const b = state.ball;
  if (!B.on || b.throwaway) return resolveCatch(state, rng);
  const M = b.meet || null;
  if (M) {
    M.done = true;
    if (M.runs) letGo(state, M);
  }
  // With nothing settled early the dice are thrown here, and kept in case
  // the receiver has to play it alone.
  const kept = M && M.rolls;
  const rolls = kept || [-1, -1, -1, -1];
  const G = replay(rolls);
  if (!kept) G.live = rng;
  const own = M && M.runs ? shadow(state, M) : null;
  // The window the grade reads is the one their own runs left.
  if (own && b.aim) {
    let w = Infinity;
    for (const q of own) if (covering(q)) w = Math.min(w, len(q.x - b.aim.x, q.y - b.aim.y));
    state.catchWindow = w;
  }
  const odds = catchOdds(b.target.y - state.los, state);
  const was = resolveCatch(own ? view(state, state.receivers, own) : state, G, odds);
  if (kept) for (let i = G.i; i > 0; i--) rng.next();
  if (own) clearView();
  if (M) M.rolls = M.runs = null;
  let res = was;
  res.def = was.def ? state.byId[was.def.id] : null;
  const d = M && M.def ? state.byId[M.def] : null;
  const set = d && M.play !== "catch";
  const play = set ? M.play : playOf(was);
  let man = null;
  if (play) {
    man = set ? d : state.byId[manOf(was, play, odds).id];
    const rec = set ? state.byId[M.rec] : was.rec;
    let got = settle(b, play, man, rec);
    // A contest settled early stands only while he could still play the ball.
    if (got && set && was.why === "out of bounds") got = null;
    if (got) {
      if (res.why !== undefined) delete res.why;
      if (rec) {
        res.rec = rec;
        res.dr = len(rec.x - b.target.x, rec.y - b.target.y);
      }
      res.def = man;
      res.dd = len(man.x - b.target.x, man.y - b.target.y);
      res.kind = got === "pick" ? "int" : got === "breakup" ? "pbu" : "incomplete";
      if (got === "contest") res.why = "contested";
      if (M && got !== play) M.lost = `${play}>${got}`;
    } else {
      if (M && !M.lost) M.lost = `${play}>none`;
      res = was.why === "out of bounds" ? res : alone(state, rolls, res);
      man = null;
    }
  } else if (d) res.def = d;
  G.live = null;
  record(state, M, res, man);
  return res;
}

// What the contact there really is allows of `play`.
function settle(b, play, d, r) {
  const hand = handOk(d, b);
  const body = !!r && len(r.x - b.target.x, r.y - b.target.y) <= 1.75 && bodyOk(d, r, len(d.x - r.x, d.y - r.y));
  if (play === "pick") return holdOk(b, d.x, d.y) ? "pick" : hand ? "breakup" : null;
  if (play === "breakup") return hand ? "breakup" : body ? "contest" : null;
  return body ? "contest" : hand ? "breakup" : null;
}

// The receiver plays it with nobody on him.
function alone(state, rolls, was) {
  const own = resolveCatch(view(state, state.receivers, []), replay(rolls));
  clearView();
  const out = { ...was, kind: own.kind };
  delete out.why;
  if (own.why) out.why = own.why;
  return out;
}

function record(state, M, res, man) {
  if (!state.reaches) return;
  if (state.ballTouch && state.ballTouch.lane) {
    if (M) shut(state, M);
    return;
  }
  const B = CATCH_BODY;
  const b = state.ball;
  const t = state.t;
  const x = b.target.x;
  const y = b.target.y;
  const z = b.catchZ ?? b.z ?? 1.5;
  const r = res.rec || null;
  let kind = playOf(res);
  let by = man;
  if (!kind && res.kind === "complete" && M && M.play === "catch" && r && r.id === M.rec) {
    const d = state.byId[M.def];
    if (len(d.x - x, d.y - y) <= handOf(d) + 0.35) {
      kind = "catch";
      by = d;
    }
  }
  if (!kind && res.why === "dropped" && r) kind = "drop";
  const reach = M && M.reach >= 0 ? state.reaches[M.reach] : null;
  const hit = kind === "breakup" || kind === "pick";
  if (reach) {
    reach.t = t;
    reach.t1 = t + B.after;
    reach.hit = hit && reach.id === by.id;
    if (by && reach.id === by.id) reach.play = kind;
    const d = state.byId[reach.id];
    const w = state.byId[reach.with];
    reach.ax = d.x;
    reach.ay = d.y;
    reach.rx = w.x;
    reach.ry = w.y;
  }
  if (by && (!reach || reach.id !== by.id)) {
    // Contact nobody planned for: his hands still go up for it.
    state.reaches.push({ id: by.id, t0: Math.max(b.releaseT, t - 0.25), t, t1: t + B.after, kind: "contest", x, y, z, hand: handFor(by, x, y, kind !== "breakup"), hit, play: kind, with: r ? r.id : null, ax: by.x, ay: by.y, rx: r ? r.x : x, ry: r ? r.y : y });
  }
  if (!kind) return;
  const g = dice(state, "out");
  const fx = x - b.from.x;
  const fy = y - b.from.y;
  const fl = len(fx, fy) || 1;
  const ux = fx / fl;
  const uy = fy / fl;
  const vin = fl / Math.max(0.2, b.T);
  const vz = (b.vz0 || 0) - GRAVITY * b.T;
  const side = g.next() < 0.5 ? -1 : 1;
  const j = g.next();
  const k = g.next();
  const touch = { t, by: null, kind, x, y, z, part: "hands", with: null, force: 0, out: null, lane: false };
  const pace = clamp(vin / 24, 0.3, 1);
  if (kind === "drop") {
    touch.by = r.id;
    touch.force = clamp(0.15 + 0.3 * pace, 0, 1);
    // Off his hands: on a little with him, up or down, to one side.
    const on = 1.5 + 1.5 * j;
    const lat = side * (1 + 1.2 * k);
    touch.out = leaves(r.vx * 0.6 + ux * on - uy * lat, r.vy * 0.6 + uy * on + ux * lat, j < 0.6 ? 1.5 + 2 * k : -0.5 - k, ux, uy);
  } else {
    const d = by;
    const gap = r ? len(d.x - r.x, d.y - r.y) : 9;
    let nx = r ? (r.x - d.x) / (gap || 1) : ux;
    let ny = r ? (r.y - d.y) / (gap || 1) : uy;
    const closing = r ? Math.max(0, (d.vx - r.vx) * nx + (d.vy - r.vy) * ny) : 0;
    const met = !!r && bodyOk(d, r, gap);
    touch.by = d.id;
    touch.with = r && gap < 2 ? r.id : null;
    touch.gap = r ? gap : null;
    if (met) {
      touch.cx = (d.x + r.x) / 2;
      touch.cy = (d.y + r.y) / 2;
    }
    if (kind === "pick") {
      touch.force = clamp(0.2 + closing / 12 + 0.2 * pace, 0, 1);
    } else if (kind === "catch") {
      touch.by = r.id;
      touch.with = d.id;
      touch.force = clamp((met ? 0.3 : 0.15) + closing / 10, 0, 1);
    } else if (kind === "breakup") {
      touch.part = "hand";
      touch.force = clamp(0.35 + 0.35 * pace + closing / 15, 0, 1);
      // Swatted on across the way his hand came through.
      let sx = x - d.x;
      let sy = y - d.y;
      const sl = len(sx, sy);
      if (sl > 0.1) {
        sx /= sl;
        sy /= sl;
      } else {
        sx = -uy * side;
        sy = ux * side;
      }
      let ox = sx * 0.7 + ux * 0.6 - uy * side * 0.25 * j;
      let oy = sy * 0.7 + uy * 0.6 + ux * side * 0.25 * j;
      const ol = len(ox, oy) || 1;
      const sp = clamp(vin * (0.22 + 0.12 * k), 3.5, 7.5);
      touch.out = leaves((ox / ol) * sp + d.vx * 0.3, (oy / ol) * sp + d.vy * 0.3, clamp(clamp(vz * 0.2, -1.5, 1) + (j < 0.55 ? 1.5 + 2.5 * k : -0.5 - k), -2.5, 4.5), ux, uy);
    } else {
      touch.part = "hands";
      touch.force = clamp(0.35 + closing / 8 + 0.1 * j, 0, 1);
      // Jarred loose: up and away from the hit.
      const sp = 2 + 1.5 * k + Math.min(2, closing * 0.3);
      const lat = side * (0.5 + k);
      touch.out = leaves(r.vx * 0.5 + nx * sp - ny * lat, r.vy * 0.5 + ny * sp + nx * lat, 1.8 + 2.2 * j, nx, ny);
    }
  }
  state.ballTouch = touch;
}

// The velocity a loose ball leaves with, kept between 3 and 10 yd/s across.
function leaves(vx, vy, vz, ux, uy) {
  let h = len(vx, vy);
  if (h < 0.3) {
    vx = ux;
    vy = uy;
    h = 1;
  }
  const k = clamp(h, 3, 10) / h;
  return { vx: vx * k, vy: vy * k, vz };
}

// A pick on the right read thrown on time is broken up instead.
export function savedPick(state) {
  const k = state.ballTouch;
  if (!k || k.kind !== "pick" || k.lane) return;
  const b = state.ball;
  const d = state.byId[k.by];
  const fx = b.target.x - b.from.x;
  const fy = b.target.y - b.from.y;
  const fl = len(fx, fy) || 1;
  const g = dice(state, "saved");
  const side = g.next() < 0.5 ? -1 : 1;
  k.kind = "breakup";
  for (const q of state.reaches || []) if (q.kind === "contest" && q.id === k.by && q.t === k.t) q.play = "breakup";
  k.part = "hand";
  k.force = Math.max(k.force, 0.5);
  k.out = leaves(((fx / fl) * 0.6 - (fy / fl) * side * 0.8) * 4.5 + d.vx * 0.3, ((fy / fl) * 0.6 + (fx / fl) * side * 0.8) * 4.5 + d.vy * 0.3, 1 + 2 * g.next(), fx / fl, fy / fl);
}
