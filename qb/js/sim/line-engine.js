// The line on RPOs and the shovel option. It fires out from the snap and
// blocks the run, as on a zone read, but no further downfield than a pass
// allows. Who is blocked stays the protection's; only which lineman takes
// which of them is sorted out so that nobody crosses.
//
// State a picture may read: s.rpoRun.line (true on these snaps) and
// s.blocks records of kind "run", "double" and "climb". s.rpoRun.front is
// internal.

import { clamp } from "./geom.js";
import { hypot, sin } from "./math.js";
import { createRng } from "./rng.js";
import { steer } from "./players.js";

export const LINE = {
  on: true,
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
  shovel: { floor: -0.15, top: 0.9, push: 1.3, lane: 0.2, wide: 1.3, open: 1.8, 
    // Seconds a block is kept after the flip, [end chased, end sat], and
    // the same where the screen rules hold its man behind the line.
    keep: [0.95, 1.3], keepLegal: [0.97, 0.7] },
  room: 1.0, // yards a pair keeps off the faking back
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
  if (!LINE.on || !P || P.fam === "option" || !state.blocks) return;
  const g = createRng(`${state.setup.seed ?? 1}:line`);
  const line = state.blockers.filter((b) => b.block && b.id !== P.rb && (b.pos === "OL" || (b.pos === "TE" && b.status === "blocking" && b.y > state.los - 2.2))).sort((a, b) => a.x - b.x);
  if (!line.length) return;
  const mine = new Set(line.map((b) => b.id));
  const foes = state.rushers.filter((d) => d.rush && d.rush.phase === "approach" && mine.has(d.rush.blockerId) && !(P.fam === "shovel" && d.id === state.conflictId)).sort((a, b) => a.x - b.x);
  if (foes.length > line.length) return;
  const F = { men: [], foes: [], flow: LINE.flow[P.runType] ?? LINE.flow.other, ran: null, lane: null };
  if (P.fam === "shovel") {
    F.lane = state.ballX + (P.flipSide || 1) * LINE.shovel.lane;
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
    F.foes.push({ id: d.id, by: b.id, two: null, up: d.y - state.los > LINE.front, x: d.x, y: d.y, off: m.off + LINE.lag });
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
      const tx = d.x + clamp(b.x - d.x, -1, 1) * 0.5 + P.side * F.flow * 0.25;
      const ty = Math.max(b.y + 0.5, state.los + (shovel ? S.floor : LINE.floor) + LINE.gap);
      if (f.up) {
        GO.speed = far;
        steer(d, b.x + (d.x - b.x) * 0.2, b.y, dt, GO);
      } else go(d, tx, ty, far * o.k, dt, 1, 9);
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
  let vx = P.side * F.flow * o.k * fade + LINE.sway * sin(t * 5.2 + o.ph);
  let vy = ((shovel ? S.push : LINE.push) + o.push + (two ? 0.3 : 0)) * clamp(1.3 - age / LINE.pushFor, 0.15, 1.3) + LINE.sway * 0.8 * sin(t * 4.1 + o.ph * 2);
  // Where the blocker may stand.
  const over = air ? 0 : Math.max(0, t - LINE.late);
  const top = state.los + (shovel ? S.top : LINE.top) - o.oy * LINE.gap;
  const floor = state.los + (shovel ? S.floor : LINE.floor) - o.oy * LINE.gap - over * LINE.give;
  if (over > 0) vy -= LINE.give * clamp(over * 2, 0, 1.3);
  vy = clamp(vy, Math.min(0.5, (floor - d.y) * 4), Math.max(-0.5, (top - d.y) * 4));
  if (shovel) vx += laneOut(state, F, (d.x + b.x) / 2) * S.open;
  // Off the back selling his fake.
  const rb = P.rb ? state.byId[P.rb] : null;
  if (rb && P.decided !== null && dist(rb, b) < LINE.room + 0.6 && rb.y < b.y) vy = Math.max(vy, 0.6);
  ease(d, vx, vy, age < 0.4 ? 14 : 8, dt);
  face(d, b.x, b.y);
  return true;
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
  ease(d, ((c.x - d.x) / g) * v, ((c.y - d.y) / g) * v, 8, dt);
  for (const id of [f.by, f.two]) {
    const m = id ? manOf(F, id) : null;
    if (!m || m.rec < 0) continue;
    const b = state.byId[m.id];
    face(b, d.x, d.y);
    ease(b, d.vx + clamp((d.x + m.ox * LINE.gap - b.x) * 5, -3, 3), d.vy + clamp((d.y + m.oy * LINE.gap - b.y) * 5, -3, 3), 14, dt);
  }
  face(d, state.byId[f.by].x, state.byId[f.by].y);
  return true;
}

// Which way, and how hard, to step out of the shovel's lane.
function laneOut(state, F, x) {
  const off = x - F.lane;
  const w = clamp(1 - Math.abs(off) / LINE.shovel.wide, 0, 1);
  return w * (Math.abs(off) < 0.05 ? state.rpoRun.side : Math.sign(off));
}

// ------------------------------------------------------------ blockers

// One step of a lineman. False leaves him to rush.js.
export function lineMan(state, b, dt) {
  const P = state.rpoRun;
  const F = P.front;
  if ((state.phase !== "live" && state.phase !== "air") || !b.block || b.screenBlock) return false;
  const m = manOf(F, b.id);
  if (!m) return false;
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
    const wy = -1 / wl;
    if (m.rec < 0) {
      const g = dist(b, d);
      if (second && g < LINE.meet && rs.phase === "engaged") engage(state, F, m, f);
      else {
        let tx = d.x + d.vx * 0.15 + wx * LINE.gap * 0.8;
        let ty = Math.min(top, d.y + wy * LINE.gap * 0.8);
        if (f.up || ty >= top) tx = d.x + (state.qb.x - d.x) * clamp((d.y - top) / Math.max(1, d.y - state.qb.y), 0, 1);
        const v = (g > 2.6 ? LINE.fireFar : LINE.fire) * m.k;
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
  for (const o of F.men) {
    if (o === m) continue;
    const q = state.byId[o.id];
    const dx = b.x - q.x;
    const g = dist(b, q);
    if (g < 1.1) tx += (Math.sign(dx) || P.side) * (1.1 - g) * 2;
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
