// Line play on RPOs, the shovel option, quick screens and runs.
//
// On RPOs and shovels the line fires out from the snap and blocks the run,
// as on a zone read, but no further downfield than a pass allows. Who is
// blocked stays the protection's; only which lineman takes which of them
// is sorted out so that nobody crosses.
//
// State a picture may read: s.rpoRun.line (true on these snaps) and
// s.blocks records of kind "run", "double" and "climb". s.rpoRun.front is
// internal.

import { clamp } from "./geom.js";
import { hypot, sin } from "./math.js";
import { createRng } from "./rng.js";
import { steer } from "./players.js";
import { plainHip, offHip } from "./solid-fight.js";
import { afterThrowMan } from "./line-late.js";
import { backPace } from "./carry-lanes.js";

export const LINE = {
  off: [0.03, 0.1], // seconds before a lineman moves
  lag: 0.06, // and how much later his man does
  fire: 3.6, // yd/s a lineman comes off the ball
  fireFar: 4.6, // and at a man lined up wide of him
  acc: 11,
  come: 2.2, // yd/s his man comes to meet him
  comeFar: 4.2, // from depth
  front: 3.2, // yards off the ball within which a rusher is on the line
  meet: 1.25, // yards at which hands go on
  gap: 0.86, // between an engaged pair
  lev: 0.32, // how far toward the run's side a blocker stands on his man
  flow: { insideZone: 1.1, wideZone: 1.9, other: 0.8 }, // yd/s a pair goes with the run
  flowFor: 1.3,
  push: 0.9, // yd/s upfield at contact
  pushFor: 1.0,
  top: 0.7, // yards past the ball a blocker goes at most
  floor: -1.0, // and behind it
  sway: 0.55, // yd/s of give and take
  // Men with nobody of their own.
  combos: 2,
  comboReach: 2.9,
  comboFor: [1.3, 1.9], // seconds a double team lasts
  climb: 0.6, // yards past the ball a climber goes
  climbStep: 1.2,
  climbSpeed: 2.8,
  grab: 1.35, // yards within which a free lineman takes a free rusher
  // The ball out: seconds a block is kept, and how much that differs.
  after: 0.7,
  afterVary: 0.12,
  caught: 0.6, // seconds a block still held at the catch goes on at least
  caughtNear: 2.5, // unless the carrier comes this near
  // A ball held past its moment: from `late` seconds on the rush drives
  // its man back and wears blocks `wear` times faster.
  late: 2.1,
  wear: 0.2,
  give: 2.4,
  burst: 1.0, // yd/s a winner leaves with
  // The quarterback running: seconds on before men near him come off.
  ran: 0.35,
  ranNear: 6,
  // The shovel. Its man crosses just behind the line and turns up through
  // the middle, so the line gets up over his path and opens that lane.
  shovel: { floor: -0.15, top: 0.9, push: 1.3, lane: 0.2, wide: 1.15, open: 1.6, 
    // Seconds a block is kept after the flip, [end chased, end sat], and
    // the same where the screen rules hold its man behind the line.
    keep: [1.7, 1.3], keepLegal: [1.08, 0.7],
    // Where its man crosses the line, from where the flip is caught, and
    // the room each man of a pair leaves him there.
    laneLegal: 0.5, cross: 1.0, crossLegal: 0.9, crossOn: 0.5, room: 1.2, aside: 2.8, asideAcc: 12, crowd: 1.05 },
  room: 1.0, // yards a pair keeps off the faking back
};

// With solid bodies.
export const LINE_SOLID = {
  on: true,
  down: true, // a hold ends when its man goes down after the catch
  // On a quick screen a lineman whose man is beyond the waiting screen man
  // beside him steps up before he goes across.
  round: true,
  roundNear: 1.5, // yards across within which the screen man is in his way
  roundKeep: 0.2, // share of the step across he keeps while that man is level
  roundUp: 0.6, // yards ahead he aims meanwhile
};

const dist = (a, b) => hypot(a.x - b.x, a.y - b.y);
const GO = { speed: 0, arrive: false, drive: 1, turn: 1, free: true };

function ease(p, wx, wy, acc, dt) {
  let ex = wx - p.vx;
  let ey = wy - p.vy;
  const e = hypot(ex, ey);
  const lim = acc * dt;
  if (e > lim) {
    ex *= lim / e;
    ey *= lim / e;
  }
  p.vx += ex;
  p.vy += ey;
  if (p.kin) {
    p.kin.want = hypot(wx, wy);
    p.kin.asked = true;
  }
}

function go(p, x, y, v, dt, vEnd = 0, acc = LINE.acc) {
  const dx = x - p.x;
  const dy = y - p.y;
  const d = hypot(dx, dy);
  if (d < 1e-4) return ease(p, 0, 0, acc, dt);
  const w = Math.min(v, vEnd + d * 4);
  ease(p, (dx / d) * w, (dy / d) * w, acc, dt);
}

function face(p, x, y) {
  if (p.faceTarget) {
    p.faceTarget.x = x;
    p.faceTarget.y = y;
  } else p.faceTarget = { x, y };
}

const manOf = (F, id) => {
  for (const m of F.men) if (m.id === id) return m;
  return null;
};
const foeOf = (F, id) => {
  for (const f of F.foes) if (f.id === id) return f;
  return null;
};

// ------------------------------------------------------------ the plan

// Order-keeping match of linemen to rushers, both sorted across the field.
function match(men, foes) {
  const n = men.length;
  const k = foes.length;
  const cost = Array.from({ length: n + 1 }, () => new Array(k + 1).fill(Infinity));
  cost[0][0] = 0;
  const c = (i, j) => Math.abs(men[i].x - foes[j].x) + (foes[j].y - men[i].y > LINE.front + 1 ? 1 : 0);
  for (let i = 1; i <= n; i++) {
    cost[i][0] = 0;
    for (let j = 1; j <= Math.min(i, k); j++) cost[i][j] = Math.min(cost[i - 1][j], cost[i - 1][j - 1] + c(i - 1, j - 1));
  }
  const out = [];
  for (let i = n, j = k; j > 0; i--) {
    if (cost[i][j] === cost[i - 1][j]) continue;
    out.push([men[i - 1], foes[j - 1]]);
    j--;
  }
  return out;
}

export function planLine(state) {
  const P = state.rpoRun;
  if (!P || P.fam === "option" || !state.blocks) return;
  const g = createRng(`${state.setup.seed ?? 1}:line`);
  const line = state.blockers.filter((b) => b.block && b.id !== P.rb && (b.pos === "OL" || (b.pos === "TE" && b.status === "blocking" && b.y > state.los - 2.2))).sort((a, b) => a.x - b.x);
  if (!line.length) return;
  const mine = new Set(line.map((b) => b.id));
  const foes = state.rushers.filter((d) => d.rush && d.rush.phase === "approach" && mine.has(d.rush.blockerId) && !(P.fam === "shovel" && d.id === state.conflictId)).sort((a, b) => a.x - b.x);
  if (foes.length > line.length) return;
  const F = { men: [], foes: [], flow: LINE.flow[P.runType] ?? LINE.flow.other, ran: null, lane: null };
  if (P.fam === "shovel") {
    const fl = P.flip ? state.byId[P.flip] : null;
    F.legal = !!(fl && fl.route.legal);
    F.lane = state.ballX + (P.flipSide || 1) * (F.legal ? LINE.shovel.laneLegal : LINE.shovel.lane);
    F.flow *= 0.5;
  }
  const pairs = new Map(match(line, foes).map(([b, d]) => [b.id, d]));
  for (const b of line) {
    const d = pairs.get(b.id) || null;
    const only = b.block.only || (b.pos === "OL" ? state.counted || null : null);
    const m = { id: b.id, on: d ? d.id : null, job: d ? "base" : "climb", rec: -1, ox: 0, oy: -1, since: 0, off: g.range(LINE.off[0], LINE.off[1]), k: g.range(0.85, 1.15), push: g.range(-0.5, 0.6), ph: g.range(0, 6.28), leave: 0, x: b.x, y: b.y, vary: g.range(-1, 1) };
    F.men.push(m);
    b.block = d ? { rusherId: d.id, engaged: false } : { rusherId: null, help: true, only };
    if (!d) continue;
    const rs = d.rush;
    rs.blockerId = b.id;
    rs.crash = null;
    rs.loop = null;
    F.foes.push({ id: d.id, by: b.id, two: null, up: d.y - state.los > LINE.front, x: d.x, y: d.y, off: m.off + LINE.lag, way: 0, going: 0 });
  }
  // Uncovered men join a neighbour on an inside defender.
  let combos = 0;
  const edge = (f) => Math.abs(f.x - state.ballX) > 3.6;
  for (const m of F.men) {
    if (m.on || combos >= LINE.combos) continue;
    let best = null;
    let bd = LINE.comboReach;
    for (const f of F.foes) {
      if (f.two || f.up || edge(f) || f.id === state.conflictId) continue;
      const o = manOf(F, f.by);
      const gap = Math.abs(f.x - m.x) - ((f.x - m.x) * P.side > 0 ? 0.4 : 0);
      if (gap < bd && Math.abs(o.x - m.x) < 2.4) {
        bd = gap;
        best = f;
      }
    }
    if (!best) continue;
    combos++;
    best.two = m.id;
    m.on = best.id;
    m.job = "combo";
    m.leave = g.range(LINE.comboFor[0], LINE.comboFor[1]);
  }
  P.line = true;
  P.front = F;
}

// ------------------------------------------------------------ records

function note(state, m, f, kind) {
  m.rec = state.blocks.length;
  state.blocks.push({ by: m.id, on: f.id, t0: state.t, t1: null, kind });
  const rs = state.byId[f.id].rush;
  if (m.id === f.by) rs.held = m.rec;
}
function close(state, m) {
  if (m.rec >= 0 && state.blocks[m.rec].t1 === null) state.blocks[m.rec].t1 = state.t;
  m.rec = -1;
}
const kindOf = (f) => (f.up ? "climb" : "run");

function engage(state, F, m, f) {
  const b = state.byId[m.id];
  const d = state.byId[f.id];
  const l = dist(b, d) || 1;
  m.ox = (b.x - d.x) / l;
  m.oy = (b.y - d.y) / l;
  m.since = state.t;
  if (m.id === f.by) {
    d.rush.phase = "engaged";
    d.rush.engagedT = 0;
    b.block.engaged = true;
    note(state, m, f, kindOf(f));
    return;
  }
  const o = manOf(F, f.by);
  close(state, o);
  note(state, o, f, "double");
  note(state, m, f, "double");
}

// The second man comes off.
function leave(state, F, f) {
  const m = f.two ? manOf(F, f.two) : null;
  f.two = null;
  if (!m) return;
  const was = m.rec >= 0;
  close(state, m);
  m.on = null;
  m.job = "climb";
  const b = state.byId[m.id];
  m.x = b.x;
  m.y = b.y;
  const o = manOf(F, f.by);
  if (was && o && o.rec >= 0) {
    close(state, o);
    note(state, o, f, kindOf(f));
  }
}

// The block is over.
function drop(state, F, f, shed) {
  const d = state.byId[f.id];
  const o = manOf(F, f.by);
  if (o) close(state, o);
  leave(state, F, f);
  const rs = d.rush;
  rs.held = -1;
  if (rs.phase === "engaged") {
    rs.phase = "free";
    if (shed) rs.shedAt = state.t;
  }
  d.faceTarget = null;
  if (shed) {
    const l = dist(d, state.qb) || 1;
    d.vx += ((state.qb.x - d.x) / l) * LINE.burst;
    d.vy += ((state.qb.y - d.y) / l) * LINE.burst;
  }
  if (!o) return;
  const b = state.byId[o.id];
  if (b.block) b.block.engaged = false;
  if (shed) b.down = 0.25;
  o.on = null;
  o.job = "done";
  o.x = b.x;
  o.y = b.y;
}

const running = (state) => !!state.scramble || !!state.qbRunner || state.rpoRun.ran != null;

// ------------------------------------------------------------ defenders

// One step of a rusher the line has. False leaves him to the engine.
export function lineFoe(state, d, dt) {
  const P = state.rpoRun;
  const F = P.front;
  const rs = d.rush;
  if (!rs || (state.phase !== "live" && state.phase !== "air")) return false;
  const f = foeOf(F, d.id);
  if (!f) return false;
  const o = manOf(F, f.by);
  const b = state.byId[f.by];
  if (!o || o.on !== f.id || !b.block || rs.blockerId !== f.by || (rs.phase !== "approach" && rs.phase !== "engaged")) {
    if (o && o.on === f.id) drop(state, F, f, false);
    return false;
  }
  const t = state.t;
  const air = state.phase === "air";
  const S = LINE.shovel;
  const shovel = F.lane !== null;
  if (rs.phase === "approach") {
    if (air || (running(state) && state.qbRunner)) {
      drop(state, F, f, false);
      return false;
    }
    if (dist(b, d) >= LINE.meet) {
      if (t < f.off) {
        ease(d, 0, 0, 8, dt);
        return true;
      }
      face(d, b.x, b.y);
      // He comes to meet the block, squeezing with the run.
      const far = f.up ? LINE.comeFar : LINE.come;
      // An end lined up wide squeezes in to meet his man.
      const wide = Math.abs(f.x - state.ballX) > 3.6;
      const tx = d.x + clamp(b.x - d.x, -2, 2) * (wide ? 1 : 0.5) + (wide ? 0 : P.side * F.flow * 0.25);
      const ty = Math.max(b.y + 0.5, state.los + (shovel ? S.floor : LINE.floor) + LINE.gap);
      if (f.up) {
        GO.speed = far;
        steer(d, b.x + (d.x - b.x) * 0.2, b.y, dt, GO);
      } else go(d, tx, ty, (wide ? far * 1.4 : far) * o.k, dt, 1, 9);
      return true;
    }
    engage(state, F, o, f);
  }
  const age = t - o.since;
  if (air) {
    if (rs.keepTo === undefined) rs.keepTo = state.ball.releaseT + keepFor(state, F, o, d);
    if (t >= rs.keepTo) {
      drop(state, F, f, false);
      return false;
    }
  } else {
    rs.engagedT += dt * (1 + (state.pocketCollapse || 0) * 0.8 + (t > LINE.late ? LINE.wear : 0));
    if (running(state)) {
      if (F.ran == null) F.ran = t;
      if (t - F.ran > LINE.ran + 0.2 * (o.vary + 1) && dist(d, state.qb) < LINE.ranNear) {
        drop(state, F, f, true);
        return false;
      }
    }
    if (rs.engagedT >= rs.winT) {
      drop(state, F, f, true);
      return false;
    }
  }
  const two = f.two && manOf(F, f.two).rec >= 0;
  const fade = clamp(1.2 - age / LINE.flowFor, 0.25, 1);
  const out = Math.abs(f.x - state.ballX) > 3.6 && (f.x - state.ballX) * P.side > 0 ? 0.5 : 1;
  let vx = P.side * F.flow * o.k * fade * out + LINE.sway * sin(t * 5.2 + o.ph);
  let vy = ((shovel ? S.push : LINE.push) + o.push + (two ? 0.3 : 0)) * clamp(1.3 - age / LINE.pushFor, 0.15, 1.3) + LINE.sway * 0.8 * sin(t * 4.1 + o.ph * 2);
  // Where the blocker may stand.
  const over = air ? 0 : Math.max(0, t - LINE.late);
  const top = state.los + (shovel ? S.top : LINE.top) - o.oy * LINE.gap;
  const floor = state.los + (shovel ? S.floor : LINE.floor) - o.oy * LINE.gap - over * LINE.give;
  if (over > 0) vy -= LINE.give * clamp(over * 2, 0, 1.3);
  vy = clamp(vy, Math.min(0.5, (floor - d.y) * 4), Math.max(-0.5, (top - d.y) * 4));
  let acc = age < 0.4 ? 14 : 8;
  if (shovel) {
    const fs = P.flipSide || 1;
    const thrown = air && state.ball.targetId === P.flip && !!state.ball.target;
    const at = thrown ? state.ball.target.x + fs * (F.legal ? S.crossLegal : S.cross) : F.lane;
    const a = t > LINE.late && !air ? 0 : aside(state, F, f, d, at, at + fs * (F.legal ? S.crossOn : S.crossOn * 2), thrown ? S.aside : S.open);
    f.going = Math.abs(a);
    if (a) {
      vx = a;
      acc = Math.max(acc, S.asideAcc);
    } else if (f.way) vx = f.way * Math.max(0, vx * f.way);
    if (thrown) vy = Math.max(vy, 0);
    const fl = state.byId[P.flip];
    if (fl && Math.abs(fl.x - b.x) < 2 && b.y - fl.y < 0.9 && (b.x - fl.x) * (P.flipSide || 1) > -0.5) vy = Math.max(vy, Math.min(2.2, (top + 0.3 - d.y) * 5));
  }
  // Off the back selling his fake.
  const rb = P.rb ? state.byId[P.rb] : null;
  if (rb && P.decided !== null && dist(rb, b) < LINE.room + 0.6 && rb.y < b.y) vy = Math.max(vy, 0.6);
  ease(d, vx, vy, acc, dt);
  face(d, b.x, b.y);
  return true;
}

// The extra wear a held block takes late on these snaps, or null.
const WEAR = { line: false, more: 0, from: 0 };
export function lineWear(state, r) {
  const F = state.rpoRun && state.rpoRun.front;
  if (F) {
    const f = foeOf(F, r.id);
    if (!f || f.by !== r.rush.blockerId) return null;
    WEAR.line = true;
    WEAR.more = LINE.wear;
    WEAR.from = LINE.late;
    return WEAR;
  }
  const rs = r.rush;
  if (state.screen && quickOn(state) && !rs.crash && !rs.loop && !state.free && onLine(state.byId[rs.blockerId])) {
    WEAR.line = false;
    WEAR.more = QUICK.wear;
    WEAR.from = Math.max(QUICK.until, QUICK.wearFrom);
    return WEAR;
  }
  return null;
}

// Seconds a block is kept once the ball is out.
function keepFor(state, F, o, d) {
  const S = LINE.shovel;
  const v = o.vary * LINE.afterVary;
  if (F.lane === null) return LINE.after + v;
  const K = state.byId[state.rpoRun.flip] && state.byId[state.rpoRun.flip].route.legal ? S.keepLegal : S.keep;
  return (state.rpoBite ? K[0] : K[1]) + v;
}

// Whether a rusher is still held after the catch. Null where the engine decides.
export function lineKeeps(state, d) {
  if (!d.rush || d.rush.keepTo === undefined) return null;
  return d.rush.phase === "engaged" && state.t < d.rush.keepTo;
}

// The ball is caught: blocks still held carry on into the run after it.
export function lineCaught(state, caught) {
  const F = state.rpoRun.front;
  for (const f of F.foes) {
    const o = manOf(F, f.by);
    if (!o || o.on !== f.id) continue;
    const d = state.byId[f.id];
    const rs = d.rush;
    if (!caught || o.rec < 0 || rs.phase !== "engaged") {
      drop(state, F, f, false);
      continue;
    }
    if (rs.keepTo === undefined) rs.keepTo = state.ball.releaseT + keepFor(state, F, o, d);
    rs.keepTo = Math.max(rs.keepTo, state.t + LINE.caught + o.vary * LINE.afterVary);
    state.blocks[o.rec].t1 = null;
    rs.held = o.rec;
  }
}

// A rusher who goes down while still held after the catch is out of the block.
export function lineDown(state, d) {
  const rs = d.rush;
  if (!LINE_SOLID.on || !LINE_SOLID.down || state.solid !== 1 || !rs || rs.keepTo === undefined || rs.phase !== "engaged") return;
  const F = state.rpoRun.front;
  const f = foeOf(F, d.id);
  const o = f && manOf(F, f.by);
  if (!o || o.on !== f.id || o.rec < 0) return;
  drop(state, F, f, false);
  for (const m of F.men) if (m.rec < 0) state.byId[m.id].faceTarget = null;
}

// One step of a rusher still held after the catch. False once he is off.
export function lineAfter(state, d, c, dt) {
  const rs = d.rush;
  if (!rs || rs.keepTo === undefined || rs.phase !== "engaged") return false;
  const F = state.rpoRun.front;
  const f = foeOf(F, d.id);
  const o = f && manOf(F, f.by);
  if (!o || o.on !== f.id || o.rec < 0) return false;
  const g = dist(d, c) || 1;
  if (state.t >= rs.keepTo || (F.lane === null && g < LINE.caughtNear)) {
    drop(state, F, f, false);
    for (const m of F.men) if (m.rec < 0) state.byId[m.id].faceTarget = null;
    return false;
  }
  const v = 0.7;
  if (F.lane !== null) {
    // The shovel's man runs through: the pair makes way to one side.
    const b = state.byId[f.by];
    const up = Math.max(c.vy, 3);
    const x1 = c.x + (c.vx * clamp((b.y - c.y) / up, 0, 0.6));
    const x2 = c.x + (c.vx * clamp((d.y - c.y) / up, 0, 0.8));
    const a = c.y > d.y + 0.8 ? 0 : aside(state, F, f, d, x1, x2, f.turned ? backPace(f, d, LINE.shovel.aside) : LINE.shovel.aside);
    f.going = Math.abs(a);
    ease(d, a, a ? 0.4 : 0.2, LINE.shovel.asideAcc, dt);
  } else ease(d, ((c.x - d.x) / g) * v, ((c.y - d.y) / g) * v, 8, dt);
  for (const id of [f.by, f.two]) {
    const m = id ? manOf(F, id) : null;
    if (!m || m.rec < 0) continue;
    const b = state.byId[m.id];
    face(b, d.x, d.y);
    ease(b, d.vx + clamp((d.x + m.ox * LINE.gap - b.x) * 5, -3, 3), d.vy + clamp((d.y + m.oy * LINE.gap - b.y) * 5, -3, 3), F.lane !== null ? 18 : 14, dt);
  }
  face(d, state.byId[f.by].x, state.byId[f.by].y);
  return true;
}

// The pace across at which a pair clears the way of a runner crossing at
// x1 (by the blockers) and x2 (by the defender). The side is chosen once.
function aside(state, F, f, d, x1, x2, most = LINE.shovel.aside) {
  const S = LINE.shovel;
  let lo = d.x - x2;
  let hi = lo;
  for (const id of [f.by, f.two]) {
    const m = id ? manOf(F, id) : null;
    if (!m || m.rec < 0) continue;
    const off = state.byId[id].x - x1;
    lo = Math.min(lo, off);
    hi = Math.max(hi, off);
  }
  if (lo > S.room || hi < -S.room) {
    // A pair inside this one is making way: give it room.
    for (const e of F.foes) {
      if (e === f || !e.way || !(e.going > 0)) continue;
      const q = state.byId[e.id];
      const gap = (d.x - q.x) * e.way;
      if (q.rush.phase === "engaged" && gap > 0 && gap < 2.2 && Math.abs(q.y - d.y) < 1.2) return e.way * Math.min(most, e.going * clamp((2.2 - gap) / 0.8, 0, 1));
    }
    return 0;
  }
  if (!f.way) f.way = Math.abs(lo + hi) < 0.2 ? state.rpoRun.side : lo + hi > 0 ? 1 : -1;
  const need = f.way > 0 ? S.room - lo : S.room + hi;
  let v = Math.min(most, need * 4);
  // Not into a neighbour.
  for (const o of F.men) {
    if (o.on === f.id && o.rec >= 0) continue;
    const q = state.byId[o.id];
    for (const id of [f.by, f.two]) {
      const m = id ? manOf(F, id) : null;
      if (!m || m.rec < 0) continue;
      const b = state.byId[id];
      const ahead = (q.x - b.x) * f.way;
      if (ahead <= 0 || Math.abs(q.y - b.y) > 1.0) continue;
      v = Math.min(v, Math.max(0, (ahead - S.crowd) * 5 + Math.max(0, q.vx * f.way) * 0.8));
    }
  }
  return f.way * v;
}

// ------------------------------------------------------------ blockers

// One step of a lineman. False leaves him to rush.js.
export function lineMan(state, b, dt) {
  const P = state.rpoRun;
  const F = P.front;
  if ((state.phase !== "live" && state.phase !== "air") || !b.block || b.screenBlock) return false;
  const m = manOf(F, b.id);
  if (!m) return false;
  if (state.lateHolds && afterThrowMan(state, b, dt)) return true;
  const t = state.t;
  const S = LINE.shovel;
  const shovel = F.lane !== null;
  const top = state.los + (shovel ? S.top : LINE.top);
  const floor = state.los + (shovel ? S.floor : LINE.floor);
  // Handed a late rusher by the engine.
  if (b.block.rusherId && b.block.rusherId !== m.on && m.job !== "done" && !foeOf(F, b.block.rusherId)) {
    const f = m.on ? foeOf(F, m.on) : null;
    if (f && f.two === m.id) leave(state, F, f);
    const d = state.byId[b.block.rusherId];
    m.on = null;
    m.job = "out";
    if (d && d.rush && d.rush.phase === "approach" && d.rush.blockerId === b.id) {
      F.foes.push({ id: d.id, by: b.id, two: null, up: d.y - state.los > LINE.front, x: d.x, y: d.y, off: 0 });
      m.on = d.id;
      m.job = "base";
    }
  }
  if (m.job === "out") return false;
  if (t < m.off) {
    ease(b, 0, 0, 8, dt);
    return true;
  }
  const f = m.on ? foeOf(F, m.on) : null;
  if (f) {
    const d = state.byId[f.id];
    const rs = d.rush;
    const second = m.id !== f.by;
    if (!rs || rs.phase === "free" || rs.blockerId !== f.by) {
      drop(state, F, f, false);
      return false;
    }
    face(b, d.x, d.y);
    const mate = second ? state.byId[f.by] : f.two ? state.byId[f.two] : null;
    const paired = second || (mate && manOf(F, f.two).rec >= 0);
    let wx = P.side * LINE.lev;
    if (paired) wx = (Math.sign(b.x - mate.x) || 1) * 0.6;
    const wl = hypot(wx, 1);
    wx /= wl;
    let wy = -1 / wl;
    const hip = !paired && m.rec >= 0 ? plainHip(state, rs) : 0;
    if (hip > 0) {
      offHip(rs, wx, wy, hip, W);
      wx = W.x;
      wy = W.y;
    }
    if (m.rec < 0) {
      const g = dist(b, d);
      if (second && g < LINE.meet && rs.phase === "engaged") engage(state, F, m, f);
      else {
        let tx = d.x + d.vx * 0.15 + wx * LINE.gap * 0.8;
        let ty = Math.min(top, d.y + wy * LINE.gap * 0.8);
        if (f.up || ty >= top) tx = d.x + (state.qb.x - d.x) * clamp((d.y - top) / Math.max(1, d.y - state.qb.y), 0, 1);
        const v = (g > 2.6 ? LINE.fireFar : LINE.fire) * m.k;
        // Beside the shovel's man: up over his path before going across it.
        const fl = shovel ? state.byId[P.flip] : null;
        if (fl && Math.abs(fl.x - b.x) < 2.2 && b.y < floor + 0.25 && (b.x - fl.x) * (P.flipSide || 1) > -0.3) {
          tx = b.x + clamp(tx - b.x, -0.3, 0.3);
          ty = Math.max(ty, floor + 0.4);
        }
        go(b, tx, Math.max(ty, Math.min(floor, b.y + 0.5)), v, dt, g > 2 && ty >= top ? 0 : 1.2);
        return true;
      }
    }
    if (second && t - m.since > m.leave) {
      leave(state, F, f);
      return true;
    }
    const k = Math.min(1, dt * 5);
    m.ox += (wx - m.ox) * k;
    m.oy += (wy - m.oy) * k;
    const l = hypot(m.ox, m.oy) || 1;
    m.ox /= l;
    m.oy /= l;
    const gap = LINE.gap + (paired ? 0.06 : 0);
    let ex = (d.x + m.ox * gap - b.x) * 6;
    let ey = (d.y + m.oy * gap - b.y) * 6;
    const e = hypot(ex, ey);
    if (e > 3.5) {
      ex *= 3.5 / e;
      ey *= 3.5 / e;
    }
    ease(b, d.vx + ex, d.vy + ey, 18, dt);
    return true;
  }
  if (b.down > 0) {
    b.down = Math.max(0, b.down - dt);
    ease(b, 0, 0, 8, dt);
    return true;
  }
  if (running(state)) {
    b.faceTarget = null;
    return false;
  }
  // A free rusher coming through his reach.
  if (m.job === "climb" && state.phase === "live") {
    for (const d of state.rushers) {
      const rs = d.rush;
      if (!rs || rs.phase !== "free" || rs.blockerId || d.id === state.conflictId || d.down > 0 || foeOf(F, d.id)) continue;
      if (b.block.only && !b.block.only.has(d.id)) continue;
      if (d.y < b.y - 0.2 || dist(b, d) > LINE.grab) continue;
      const nf = { id: d.id, by: b.id, two: null, up: d.y - state.los > 1.5 || (d.pos !== "DL" && d.pos !== "EDGE"), x: d.x, y: d.y, off: 0 };
      F.foes.push(nf);
      rs.blockerId = b.id;
      rs.winT = 1.6;
      rs.crash = rs.loop = null;
      b.block = { rusherId: d.id, engaged: false };
      m.on = d.id;
      m.job = "base";
      engage(state, F, m, nf);
      return true;
    }
  }
  // A short climb, legal for a pass, eyes on the second level.
  let tx = m.x + P.side * (m.job === "done" ? 0.3 : LINE.climbStep) * m.k;
  let ty = Math.min(top, Math.max(m.y, state.los + (shovel ? S.floor + 0.5 : LINE.climb)));
  if (m.job === "done") ty = Math.min(top, Math.max(floor, m.y));
  if (shovel) {
    const off = tx - F.lane;
    if (Math.abs(off) < S.wide) tx = F.lane + (Math.abs(b.x - F.lane) < 0.05 ? P.side : Math.sign(b.x - F.lane)) * S.wide;
  }
  // Keep off neighbours.
  for (let pass = 0; pass < 2; pass++) for (const o of F.men) {
    if (o === m) continue;
    const q = state.byId[o.id];
    if (Math.abs(q.y - ty) > 1.2 || Math.abs(tx - q.x) >= 1.1) continue;
    if (o.rec < 0 && F.men.indexOf(o) > F.men.indexOf(m)) continue;
    tx = q.x + (Math.sign(b.x - q.x) || P.side) * 1.1;
  }
  const drift = 0.25 * sin(t * 3 + m.ph);
  face(b, b.x + P.side * 1.5, b.y + 4);
  go(b, tx + drift, ty, (m.job === "done" ? 1.5 : LINE.climbSpeed) * m.k, dt, 0, 8);
  return true;
}

// ------------------------------------------------------------ the give

// The pairs held as the ball is handed off: [{ by, on, rec, since, two }].
export function heldPairs(state) {
  const F = state.rpoRun && state.rpoRun.front;
  if (!F) return [];
  const out = [];
  for (const f of F.foes) {
    for (const id of [f.by, f.two]) {
      const m = id ? manOf(F, id) : null;
      if (!m || m.rec < 0 || m.on !== f.id) continue;
      const r = state.blocks[m.rec];
      if (!r || (r.t1 !== null && Math.abs(r.t1 - state.t) > 1e-6)) continue;
      out.push({ by: m.id, on: f.id, rec: m.rec, since: m.since, two: id !== f.by });
    }
  }
  return out;
}

// ------------------------------------------------------------ quick screens

// On a bubble or another quick screen the line sets short and meets the
// rush early. From `until` seconds on, with the ball still held, pairs give
// ground as in any pocket.
export const QUICK = {
  set: 0.25, // yards a lineman gives before contact
  fire: 3.8,
  fireFar: 4.8,
  acc: 10,
  come: 3.0,
  meet: 1.3,
  gap: 0.92,
  give: 0.9, // yd/s a pair gives early
  until: 1.3,
  wearFrom: 2.3,
  wear: 1.5, // extra rate blocks wear from then
  help: 3.2, // yards within which a spare lineman steps to a neighbour's man
  // Tackles on the other screens: how much faster they recover, and how
  // much of his pace the rusher keeps while his man is behind him.
  pull: 4.5,
  rate: 13,
  lag: 0.45,
};

const quickOn = (state) => {
  const sc = state.screen;
  return !!sc && (sc.kind === "bubble" || sc.kind === "other") && !state.scramble && !state.qbRunner;
};
const onLine = (b) => !!b && !!b.block && (b.pos === "OL" || b.pos === "TE");

// Sorts out who takes whom on a quick screen, so that nobody crosses.
export function planQuick(state) {
  const sc = state.screen;
  if (!sc || !(sc.kind === "bubble" || sc.kind === "other")) return;
  const line = state.blockers.filter((b) => b.block && (b.pos === "OL" || (b.pos === "TE" && b.y > state.los - 2.2))).sort((a, b) => a.x - b.x);
  const mine = new Set(line.map((b) => b.id));
  const foes = state.rushers.filter((d) => d.rush && d.rush.phase === "approach" && mine.has(d.rush.blockerId)).sort((a, b) => a.x - b.x);
  if (foes.length > line.length) return;
  const pairs = new Map(match(line, foes).map(([b, d]) => [b.id, d]));
  for (const b of line) {
    const d = pairs.get(b.id);
    if (d) {
      b.block = { rusherId: d.id, engaged: false };
      d.rush.blockerId = b.id;
      d.rush.crash = null;
      d.rush.loop = null;
    } else if (b.block.rusherId) b.block = { rusherId: null, help: true, only: b.pos === "OL" ? state.counted || null : null };
  }
}

// The way from rusher to blocker, kept on the backfield side.
const W = { x: 0, y: 0 };
function between(state, r) {
  let x = state.qb.x - r.x;
  let y = Math.min(state.qb.y - r.y, -1.5);
  const l = hypot(x, y) || 1;
  x /= l;
  y /= l;
  if (y > -0.6) {
    x = Math.sign(x) * 0.8;
    y = -0.6;
  }
  W.x = x;
  W.y = y;
  return W;
}

// One step of a rusher on a quick screen. False leaves him to rush.js.
export function quickRush(state, r, b, dt) {
  const rs = r.rush;
  if (!quickOn(state) || !onLine(b) || rs.crash || rs.loop || state.free) return false;
  if (rs.phase === "approach") {
    if (state.t > 2) return false;
    const g = dist(b, r);
    if (g < QUICK.meet || (g < 1.9 && r.y < b.y + 0.4)) {
      rs.phase = "engaged";
      rs.engagedT = 0;
      b.block.engaged = true;
      return true;
    }
    GO.speed = g > 3.5 ? 5.5 : QUICK.come;
    steer(r, b.x + (r.x - b.x) * (rs.edge ? 0.1 : 0.4), b.y + 0.5, dt, GO);
    return true;
  }
  if (rs.phase !== "engaged") return false;
  if (state.t > QUICK.until) {
    if (state.t > QUICK.wearFrom) rs.engagedT += dt * QUICK.wear;
    return false;
  }
  const w = between(state, r);
  const ph = (r.home ? r.home.x : r.x) * 1.7;
  const v = QUICK.give * clamp(state.t / QUICK.until, 0.3, 1) + 0.4 * sin(state.t * 4.5 + ph);
  ease(r, w.x * v + 0.5 * sin(state.t * 5 + ph), w.y * v, 12, dt);
  return true;
}

// One step of a lineman on a quick screen. False leaves him to rush.js.
export function quickBlock(state, b, r, dt) {
  if (!quickOn(state) || !onLine(b) || b.down > 0 || state.free) return false;
  const home = b.home || b;
  if (r && r.rush) {
    const rs = r.rush;
    if (rs.crash || rs.loop) return false;
    const w = between(state, r);
    if (rs.phase === "approach" && state.phase === "live" && state.t <= 2) {
      b.squared = true;
      face(b, r.x, Math.max(r.y, b.y + 0.5));
      const g = dist(b, r);
      let tx = r.x + w.x * QUICK.gap;
      let ty = Math.min(r.y + w.y * QUICK.gap, Math.max(home.y + 0.5, state.los - 0.2));
      if (g > 3) {
        // From depth: meet him on his way in.
        const u = clamp((r.y - ty) / Math.max(1, r.y - state.qb.y), 0, 1);
        tx = r.x + (state.qb.x - r.x) * u;
      }
      ty = Math.max(ty, home.y - QUICK.set - 0.4);
      const man = LINE_SOLID.on && LINE_SOLID.round && state.solid === 1 ? state.byId[state.screen.targetId] : null;
      if (man && man !== b) {
        const ox = man.x - b.x;
        const oy = man.y - b.y;
        if (Math.abs(ox) < LINE_SOLID.roundNear && oy < 0.3 && oy > -0.9 && (tx - b.x) * ox > 0) {
          const level = clamp((0.9 + oy) * 2.5, 0, 1) * clamp((LINE_SOLID.roundNear - Math.abs(ox)) * 5, 0, 1);
          tx = b.x + (tx - b.x) * (1 - (1 - LINE_SOLID.roundKeep) * level);
          ty = Math.max(ty, Math.min(Math.max(home.y + 0.5, state.los - 0.2), b.y + LINE_SOLID.roundUp * level));
        }
      }
      go(b, tx, ty, g > 2.5 ? QUICK.fireFar : QUICK.fire, dt, g > 3 ? 0.3 : 1, QUICK.acc);
      return true;
    }
    if (rs.phase === "engaged" && state.phase === "live") {
      b.squared = true;
      face(b, r.x, r.y);
      const hip = plainHip(state, rs);
      hold(b, r, hip > 0 ? offHip(rs, w.x, w.y, hip, w) : w, 4, 13, dt);
      return true;
    }
    return false;
  }
  if (state.phase !== "live" || !b.block.help || state.t > 2) return false;
  // A spare lineman steps across to the neighbour's man.
  let near = null;
  let nd = QUICK.help;
  for (const d of state.rushers) {
    if (!d.rush || (b.block.only && !b.block.only.has(d.id))) continue;
    if (d.rush.phase === "free" && dist(d, b) < 4) return false;
    const g = dist(d, b);
    if (g < nd && d.rush.blockerId) {
      nd = g;
      near = d;
    }
  }
  face(b, near ? near.x : b.x, near ? near.y : b.y + 4);
  let tx = home.x;
  let ty = home.y - QUICK.set;
  const mate = near && state.byId[near.rush.blockerId];
  if (mate && mate !== b) {
    const side = Math.sign(home.x - (mate.home || mate).x) || 1;
    tx = (side > 0 ? Math.max(near.x, mate.x) : Math.min(near.x, mate.x)) + side * 1.0;
    ty = Math.min(near.y - 0.6, home.y + 0.4);
  }
  go(b, tx, ty, 3, dt, 0, 8);
  return true;
}

function hold(b, r, w, most, acc, dt) {
  let ex = (r.x + w.x * QUICK.gap - b.x) * 6;
  let ey = (r.y + w.y * QUICK.gap - b.y) * 6;
  const e = hypot(ex, ey);
  if (e > most) {
    ex *= most / e;
    ey *= most / e;
  }
  ease(b, r.vx + ex, r.vy + ey, acc, dt);
}

// On the other called screens: a tackle who stays in to block recovers
// harder when his man gets level with him, and that man is slowed meanwhile.
const trailing = (state, b, r) => !!state.screen && !!state.screen.kind && b.pos === "OL" && !b.screenBlock && (r.rush.edge || b.label === "LT" || b.label === "RT");

export function fixHold(state, b, r, dt) {
  if (!trailing(state, b, r) || state.phase !== "live") return false;
  b.squared = true;
  face(b, r.x, r.y);
  hold(b, r, between(state, r), QUICK.pull, QUICK.rate, dt);
  return true;
}
export function fixRush(state, r, b, dt, vx, vy) {
  if (!trailing(state, b, r)) return;
  const w = between(state, r);
  const off = hypot(r.x + w.x * QUICK.gap - b.x, r.y + w.y * QUICK.gap - b.y);
  const u = clamp((off - 0.3) / 0.8, 0, 1);
  if (u <= 0) return;
  const most = 3.6 - (3.6 - 3.6 * QUICK.lag) * u;
  const v = hypot(r.vx, r.vy);
  if (v <= most) return;
  r.vx = vx;
  r.vy = vy;
  const v0 = hypot(vx, vy) || 1;
  ease(r, (vx / v0) * Math.min(v0, most), (vy / v0) * Math.min(v0, most), 10, dt);
}

// ------------------------------------------------------------ runs

// On runs a lineman with nobody in his hands takes a free defender in
// reach, and one whose block is over gets out of that man's way.
export const PICK = {
  from: 0.7, // seconds after the snap
  reach: 1.4,
  far: 2.6, // yards off his own man must be before he takes another
  again: 0.5, // seconds before he takes the man who beat him again
  hold: 1.6, // seconds such a block lasts
  sustain: 1.6, // scale on how long an even block is kept
  past: 6, // yards further past the carrier gets before it is let go
  clear: 2.4, // yards he gives a man he can't take
  spread: 1.1, // yards neighbouring linemen and pairs keep between them
  square: 3.2, // yards from which a defender turns to meet a climber
  gather: 2.5, // yd/s he gathers to
};

// The free defender in reach of lineman `m` at `p`, or null.
export function pickFoe(state, fit, m, p, own, run) {
  if (m.unit !== "line" || state.t < PICK.from || m.job === "pull" || m.kick) return null;
  if (own && (dist(p, own) < PICK.far || m.job === "combo")) return null;
  if (run && run.left < 0.3) return null;
  let best = null;
  let bd = PICK.reach;
  for (const e of fit.foes) {
    if (e.by.length || e.role === "read" || e.id === m.on) continue;
    if (run && (e.id === run.tackler || e.id === run.misser)) continue;
    if (e.id === m.was && state.t < (m.left || 0) + PICK.again) continue;
    const o = state.byId[e.id];
    if (o.down > 0 || o.y < p.y - 0.6) continue;
    // Not a man running across him at speed.
    if (e.lvl > 0 && hypot(o.vx - p.vx, o.vy - p.vy) > 4) continue;
    const g = dist(o, p);
    if (g >= bd) continue;
    if (run && dist(o, run.rb) < 2) continue;
    // Not one a teammate is about to take, or two are coming for.
    if (fit.men.some((q) => q !== m && q.on === e.id && (q.mate || dist(state.byId[q.id], o) < 2))) continue;
    bd = g;
    best = e;
  }
  return best;
}

// The way off a free defender beside `p` whom he isn't taking, into `out`.
export function stepClear(state, fit, p, out) {
  out.x = out.y = 0;
  for (const e of fit.foes) {
    if (e.by.length) continue;
    const o = state.byId[e.id];
    const dx = p.x - o.x;
    const dy = p.y - o.y;
    if (dx > PICK.clear || dx < -PICK.clear || dy > PICK.clear || dy < -PICK.clear) continue;
    const g = hypot(dx, dy) || 0.1;
    if (g >= PICK.clear) continue;
    const w = (PICK.clear - g) / PICK.clear;
    // Mostly across, off his path.
    const sx = Math.abs(dx) < 0.15 ? (p.x < state.ballX ? -1 : 1) : Math.sign(dx);
    out.x += sx * (1 + w * 4);
    out.y += (dy / g) * w * 2;
  }
  return out;
}

// Before the catch on a called screen, a lineman in protection with nobody
// in his hands keeps off his neighbours. After his own step.
export const APART = { room: 1.0, push: 5, most: 3, acc: 14 };
export function keepApart(state, b, dt) {
  const sc = state.screen;
  if (!sc || !sc.kind || b.pos !== "OL" || b.down > 0 || (b.block && b.block.engaged) || (b.screenBlock && b.screenBlock.released)) return;
  let px = 0;
  let py = 0;
  for (const o of state.offense) {
    if (o === b || o.pos !== "OL") continue;
    const dx = b.x - o.x + (b.vx - o.vx) * 0.15;
    const dy = b.y - o.y + (b.vy - o.vy) * 0.15;
    if (dx > APART.room || dx < -APART.room || dy > APART.room || dy < -APART.room) continue;
    const g = hypot(dx, dy);
    if (g >= APART.room) continue;
    const hx = ((b.home || b).x - (o.home || o).x) || 1;
    const nx = g < 0.1 ? Math.sign(hx) : dx / g;
    const ny = g < 0.1 ? 0 : dy / g;
    const w = Math.min(APART.most, (APART.room - g) * APART.push);
    // Only what is still missing of that pace apart.
    const have = (b.vx - o.vx) * nx + (b.vy - o.vy) * ny;
    const add = Math.max(0, w - have);
    px += nx * add;
    py += ny * add;
  }
  const add = hypot(px, py);
  if (add > 0) {
    const k = Math.min(1, (APART.acc * dt) / add);
    b.vx += px * k;
    b.vy += py * k;
  }
}

// A second-level defender whom a climbing lineman is about to reach
// squares up to him and gathers.
export function meetClimber(state, fit, d, q, dt) {
  for (const m of fit.men) {
    if (m.on !== d.id || m.unit !== "line" || m.rec >= 0) continue;
    const b = state.byId[m.id];
    const g = dist(b, q);
    if (g > PICK.square || q.y < b.y - 0.3) return;
    face(q, b.x, b.y);
    const v = hypot(q.vx, q.vy);
    const most = PICK.gather + (g - 1.2) * 2;
    if (v > most) ease(q, (q.vx / v) * most, (q.vy / v) * most, 8, dt);
    return;
  }
}
