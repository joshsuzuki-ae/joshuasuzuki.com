// The shape of the pocket on the measured clock: how deep the line gives
// ground as the play goes on, how long blocks hold, and how a rusher comes
// off one. rush.js keeps who blocks whom.
//
// Figures from NFL tracking: the interior is about 3.5, 4.6 and 5.7 yards
// deep at 1.5, 2 and 2.5 s, the tackles 4.3, 6.1 and 6.8, and the pocket
// narrows late.
//
// State a picture may read: d.rush.shedAt, d.rush.winSide, d.rush.move and
// s.blocks.

import { clamp } from "./geom.js";
import { hypot } from "./math.js";
import { createRng } from "./rng.js";

export const POCKET = {
  hold: 1.0, // scale on how long a block holds
  holdAdd: 0.9, // and seconds added, for the later clock
  inside: [[0.5, 1.2], [1.5, 3.4], [2.0, 4.6], [2.5, 5.6], [3.5, 6.6]], // [t, depth] of the interior
  outside: [[0.5, 1.8], [1.5, 4.6], [2.0, 6.4], [2.5, 7.2], [3.5, 7.8]], // and of the tackles
  give: 2.6, // fastest an engaged pair gives ground inside
  giveOut: 3.4, // and outside
  room: 2.6, // yards an engaged pair stays off the quarterback
  ease: 10, // yd/s per second an engaged pair changes pace
  narrow: 0.5, // yd/s the edges come in late
  setIn: 1.4,
  setOut: 2.8,
  shed: 0.9, // speed a winner leaves the block with, on top of what he had
  build: 0.5, // seconds before the win that he works onto the hip
  approach: 0.85,
  free: 0.92,
  close: 6.5, // yd/s a free rusher is reckoned to close at
  held: 0.7, // seconds more a held rusher is reckoned to need
  wide: [[0.5, 3.6], [1.5, 4.3], [2.0, 4.0], [2.5, 3.5], [3.5, 2.8]], // [t, yards off the ball] of the edges
};

function depthAt(rows, t) {
  if (t <= rows[0][0]) return rows[0][1];
  for (let i = 1; i < rows.length; i++) {
    if (t <= rows[i][0]) {
      const a = rows[i - 1];
      const b = rows[i];
      return a[1] + ((b[1] - a[1]) * (t - a[0])) / (b[0] - a[0]);
    }
  }
  return rows[rows.length - 1][1];
}

export function startPocket(state) {
  state.blocks = [];
  const g = createRng(`${state.setup.seed ?? 1}:pocket`);
  for (const r of state.rushers) {
    const rs = r.rush;
    if (!rs) continue;
    rs.winT = rs.winT * POCKET.hold + POCKET.holdAdd;
    dressRush(state, r, g);
  }
}

export function dressRush(state, r, g = createRng(`${state.setup.seed ?? 1}:pocket:${r.id}`)) {
  const rs = r.rush;
  rs.move = rs.edge ? g.pick(["speed", "speed", "power", "inside", "swim"]) : g.pick(["power", "power", "swim", "inside", "speed"]);
  rs.winSide = rs.move === "inside" ? -rs.side : rs.move === "speed" ? rs.side : g.chance(0.5) ? 1 : -1;
  rs.shedAt = null;
  rs.give = g.range(-0.5, 0.5);
  rs.held = -1;
}

// Keeps s.blocks and each rusher's shedAt current.
export function trackBlocks(state) {
  for (const r of state.rushers) {
    const rs = r.rush;
    if (!rs) continue;
    if (rs.shedAt === undefined) dressRush(state, r);
    const on = rs.phase === "engaged" && (state.phase === "live" || state.phase === "air");
    const held = rs.held >= 0 ? state.blocks[rs.held] : null;
    if (on && (!held || held.by !== rs.blockerId)) {
      if (held) held.t1 = state.t;
      rs.held = state.blocks.length;
      state.blocks.push({ by: rs.blockerId, on: r.id, t0: state.t, t1: null, kind: state.runBlocking ? "run" : "pass" });
    } else if (!on && held) {
      held.t1 = state.t;
      rs.held = -1;
    }
    if (on && state.phase === "live" && Number.isFinite(rs.winT)) rs.shedAt = state.t + Math.max(0, rs.winT - rs.engagedT) / (1 + (state.pocketCollapse || 0) * 0.8);
    else if (!on && rs.shedAt !== null && rs.shedAt > state.t) rs.shedAt = null;
  }
}

const outside = (b, rs) => rs.edge || (b && (b.label === "LT" || b.label === "RT"));

// One step of an engaged pair.
export function pairStep(state, r, b, dt) {
  const rs = r.rush;
  const qb = state.qb;
  const out = outside(b, rs);
  const dx = qb.x - r.x;
  const dy = qb.y - r.y;
  const d = hypot(dx, dy) || 1;
  const collapse = state.pocketCollapse || 0;
  const want = depthAt(out ? POCKET.outside : POCKET.inside, state.t) + (rs.give || 0) + collapse;
  const depth = state.los - r.y;
  let back = clamp((want - depth) * 2.2, 0.2, out ? POCKET.giveOut : POCKET.give);
  if (rs.move === "power") back *= 1.2;
  let wx = (dx / d) * back * 0.6;
  let wy = -back;
  if (out) {
    // Up the arc, then in.
    const off = (r.x - state.ballX) * rs.side;
    wx = rs.side * clamp((depthAt(POCKET.wide, state.t) - off) * 2, -POCKET.narrow * 2, 1.6);
    if (r.y < qb.y + 0.3) {
      wx = (dx / d) * 1.5;
      wy = (dy / d) * 1.5;
    }
  }
  const room = clamp((d - POCKET.room) / 1.5, 0.15, 1);
  wx *= room;
  wy *= room;
  // Working onto the hip before he comes free.
  if (rs.shedAt !== null && rs.shedAt !== undefined && rs.shedAt - state.t < POCKET.build) wx += rs.winSide * 1.2;
  if (state.runBlocking) {
    wx *= 0.15;
    wy *= 0.15;
  }
  let ex = wx - r.vx;
  let ey = wy - r.vy;
  const e = hypot(ex, ey);
  const lim = POCKET.ease * dt;
  if (e > lim) {
    ex *= lim / e;
    ey *= lim / e;
  }
  r.vx += ex;
  r.vy += ey;
}

export function shedOff(state, r) {
  const qb = state.qb;
  const d = hypot(qb.x - r.x, qb.y - r.y) || 1;
  r.vx = r.vx * 0.8 + ((qb.x - r.x) / d) * POCKET.shed + (r.rush.winSide || 0) * 0.6;
  r.vy = r.vy * 0.8 + ((qb.y - r.y) / d) * POCKET.shed;
  r.rush.shedAt = state.t;
}
