// Run blocking by scheme, and the defense fitting it: who blocks whom on
// each run, how the pairs move, when a man comes off a double team, pulls
// or climbs, and how linebackers fill their gaps. It runs from the snap of
// a called run and on through the film (run-film.js). It decides nothing
// about the yards.
//
// Figures from NFL tracking and tape: a lineman covers 1.0-2.0 yd in the
// first second, mostly sideways; outside zone flows at 2.8 yd/s, inside
// zone at 1.5; contact near 0.6 s, 0.85 yd apart; doubles last about 1.1 s;
// two men a play reach the second level about 1.7 yd deep; pullers run at
// 3.8 yd/s 1.4 yd deep; linebackers commit near 0.8 s and fill 2 yd.
//
// State a picture may read: s.blocks, s.runFit.jobs, d.rush.shedAt.

import { solidStep } from "./solid.js";
import { clamp, lerp } from "./geom.js";
import { hypot, sin, log } from "./math.js";
import { FIELD_WIDTH, END_LINE_OPP, END_LINE_OWN } from "./field.js";
import { createRng } from "./rng.js";
import { integrate } from "./players.js";
import { meshStep, meshDone } from "./mesh.js";
import { keepBox } from "./run-game.js";
import { PICK, pickFoe, stepClear, meetClimber } from "./line-engine.js";

export const RUNBLOCK = {
  getOff: [0.05, 0.15], // seconds before a lineman moves
  lag: 0.1, // and how much later the defense does
  touch: 1.15, // yards at which hands go on
  gap: [0.72, 0.98], // between centers while engaged
  hold: 3.4, // seconds a line block can last
  holdUp: 1.7, // at the second level
  holdOut: 2.1, // a receiver's
  beaten: 0.1, // share of line blocks lost early
  shed: 0.12, // and shed later
  pancake: 0.012,
  combo: [0.8, 1.4], // seconds a double team lasts
  comboPush: 0.3,
  pull: 4.3, // yd/s a puller asks for
  wrap: 5, // and the man wrapping through behind him
  pullDepth: 1.45,
  kick: 0.8, // yd/s a kick-out drives
  climb: 3.3,
  read: [0.55, 1.0], // when a linebacker commits
  fill: 2.2,
  fillSpeed: 3.4,
  stalk: 0.62, // share of receivers who get hands on
  stalkSpeed: 3.8,
  chase: 7.1,
  room: 1.55, // yards a man who isn't making the tackle keeps off the carrier
  acc: 7,
  drive: -0.1, // yd/s an even pair drifts downfield
  push: 0.9, // spread of that between pairs
  surge: 0.9, // yd/s the front gains downfield once the back is coming
  // Keeping bodies apart.
  apart: {
    gap: 0.75, // yards between centers of two men not blocking each other
    rb: 0.95, // a blocker off the carrier
    qb: 0.95, // anyone off the quarterback
    look: 0.4, // seconds ahead a meeting is seen
    lookRb: 0.6, // and one with the carrier or the quarterback
    out: 5, // yd/s apart for each yard too close
    most: 3, // the most they part at
    mostRb: 4,
    acc: 8, // yd/s per second
    hard: 11, // and once touching
    hardRb: 13,
    all: 12, // yd/s per second for that and his own steering together
    back: 4, // yd/s per second he comes out of a step aside
    held: 0.35, // how much a man in a block gives way beside a free one
  },
};

// flow: yd/s the front moves to the play side; flowFor: seconds it keeps
// that up; late: yd/s it moves that way after that; fire: yd/s off the
// ball; give: yards the defense comes upfield; lb: linebacker flow;
// combos, combo: double teams and how long they last; sell: seconds of
// showing pass.
export const SCHEMES = {
  insideZone: { kind: "zone", flow: 1.9, flowFor: 1.7, fire: 2.5, give: 1.0, lb: 0.9, combos: 2, combo: 1 },
  wideZone: { kind: "zone", flow: 3.6, flowFor: 3.0, fire: 4.0, give: 1.3, lb: 4.0, combos: 1, combo: 0.8 },
  duo: { kind: "man", flow: 1.4, flowFor: 1.3, fire: 2.2, give: 0.9, lb: 0.3, combos: 2, combo: 1.15 },
  power: { kind: "gap", flow: -0.2, flowFor: 1.2, late: 0.6, fire: 2.2, give: 1.0, lb: 1.0, combos: 1, combo: 1, pulls: 1 },
  counter: { kind: "gap", flow: -0.6, flowFor: 1.2, late: 0.9, fire: 2.2, give: 0.9, lb: 2.2, combos: 1, combo: 1, pulls: 2 },
  draw: { kind: "draw", flow: 0.3, flowFor: 1.5, fire: 2.6, give: 1.4, lb: 0.6, combos: 1, combo: 0.8, sell: 0.8 },
};

// A pair that has been locked up a while settles onto its feet. The first
// stretch of a wide zone keeps its pace; after that no pair is carried
// faster than two men fighting each other can go.
export const SETTLE = {
  on: true,
  from: 1.4, // seconds after the snap when pairs begin to settle
  over: 0.9, // and how long that takes
  vary: 0.4, // how much sooner or later each pair does
  free: 4, // yd/s allowed as that begins
  most: 1.25, // and once it has settled
  flow: 0.45, // share of the front's flow it keeps
  surge: 0.5, // and of the surge downfield
  surgeFrom: 2, // when the surge begins to die away
  surgeFor: 1.4, // and over how many seconds
  left: 0.25, // share of it left then
  held: 0.8, // seconds a block has lasted before it can be torn apart
  torn: 1.7, // yards apart at which a pair knocked apart lets go
  drag: 4.5, // yd/s at which one carried along does
  dragFor: 0.25, // after this many seconds of it
};

// A block that holds gives only so much ground. A beaten one and a draw's
// rushers still come on.
export const ANCHOR = {
  on: true,
  give: 0.6, // yards a pair may be driven back from the deepest it got
  two: 0.3, // and a double team
  lost: 1.3, // and a beaten block
  vary: 0.3, // how much more or less each pair gives
  most: 0.8, // yd/s back at most while it has all of that left
  lostMost: 1.6, // and a beaten block
  push: 3, // yd/s on for each yard it has been carried past that
  acc: 10, // yd/s per second it digs in at
  join: 0.25, // yards more reach for the second man of a double team
};

const dice = (state, what) => createRng(`${state.setup.seed ?? 1}:${what}`);
const dist = (a, b) => hypot(a.x - b.x, a.y - b.y);

// ------------------------------------------------------------ legs

// Moves p's velocity toward (wx, wy), no faster than `acc` allows.
export function ease(p, wx, wy, dt, acc = RUNBLOCK.acc) {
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

// Runs p at (x, y) at up to `v`, arriving with `vEnd` (or carrying the
// spot's own velocity fx, fy).
export function runTo(p, x, y, v, dt, vEnd = 0, fx = 0, fy = 0, acc = RUNBLOCK.acc) {
  const dx = x - p.x;
  const dy = y - p.y;
  const d = hypot(dx, dy);
  if (d < 1e-4) return ease(p, fx, fy, dt, acc);
  const want = Math.min(v, Math.sqrt(vEnd * vEnd + 2 * acc * 0.6 * d), vEnd + d * 5);
  ease(p, (dx / d) * want + fx, (dy / d) * want + fy, dt, acc);
}

const face = (p, q) => {
  p.faceTarget = { x: q.x, y: q.y };
};

// ------------------------------------------------------------ the plan

// At the snap of a called run.
export function planRun(state) {
  const m = state.mesh;
  state.runFit = null;
  if (!m || m.kind !== "handoff" || !m.path) return;
  keepBox(state);
  fitRun(state, m.runType, m.side);
  const rb = state.byId[m.rb];
  if (rb.block) {
    // Kept in to block, he takes the handoff all the same.
    state.runFit.dealt.men.push({ id: rb.id, block: rb.block, status: rb.status });
    rb.block = null;
    rb.status = "blocking";
  }
  for (const r of state.receivers) {
    if (r.breaks) for (const b of r.breaks) if (b.off == null) b.off = 0;
    r.brk = null;
  }
}

// One step of a called run before the handoff. True when the ball is due.
export function fitStep(state, dt) {
  const m = state.mesh;
  const rb = state.byId[m.rb];
  meshStep(state, rb, dt);
  moveFit(state, dt, null);
  if (state.solid) solidStep(state, dt, "fit");
  for (const p of state.offense) integrate(p, dt);
  for (const p of state.defense) integrate(p, dt);
  return state.t >= m.at - dt * 0.5;
}

// `kept`: pairs already locked up when the ball is handed off (line-engine.js).
export function fitRun(state, runType, side, kept = null) {
  const S = SCHEMES[runType] || SCHEMES.insideZone;
  const B = RUNBLOCK;
  const g = dice(state, "runfit");
  const rb = state.byRole.rb;
  const late = state.t; // a fit made at the handoff starts now
  const at = (p) => (late > 0 && p.truePre ? p.truePre : p);
  const L = (p) => (at(p).x - state.ballX) * side;
  const F = (p) => at(p).y - state.los;
  // Distances across the front were laid out for linemen 1.3 yd apart.
  const lt = state.byId.o_LT;
  const rt = state.byId.o_RT;
  const W = lt && rt ? clamp(Math.abs((lt.home || lt).x - (rt.home || rt).x) / 5.2, 1, 1.4) : 1;
  const fit = { runType, side, t0: late, men: [], foes: [], jobs: [], live: false, edge: 0, wide: W, bias: g.range(-0.25, 0.25) };
  const w = fit.wide;
  state.runFit = fit;
  if (!state.blocks) state.blocks = [];

  for (const p of state.offense) {
    if (p === rb || p === state.qb) continue;
    const l = L(p);
    const f = F(p);
    const unit = p.pos === "OL" ? "line" : f < -2.6 && Math.abs(l) < 5 ? "lead" : Math.abs(l) < 6.8 + (w - 1) * 2 ? "line" : "wide";
    fit.men.push({
      id: p.id, unit, l, f, job: "free", on: null, next: null, rec: -1, off: g.range(B.getOff[0], B.getOff[1]) + (p.label === "C" ? 0.06 : 0),
      k: g.range(0.8, 1.2), push: g.range(-1, 1) * B.push, gap: g.range(B.gap[0], B.gap[1]), lev: 0, since: 0, until: 0, leave: 0, way: null, rest: 0, luck: g.next(), hold: 0.5 - log(Math.max(0.05, g.next())) * 0.75,
    });
  }
  for (const d of state.defense) {
    const l = L(d);
    const f = F(d);
    const rush = d.ai && d.ai.assign && d.ai.assign.t === "rush";
    const down = (d.pos === "DL" || d.pos === "EDGE" || (rush && f < 2.5) || f < 2.2) && Math.abs(l) < 8.5 && f < 3.5;
    const lvl = down ? 0 : (d.pos === "LB" && Math.abs(l) < 9) || rush || (Math.abs(l) < 7 && f < 9.5) ? 1 : 2;
    fit.foes.push({
      id: d.id, lvl, l, f, by: [], off: g.range(B.getOff[0], B.getOff[1]) + B.lag, read: g.range(B.read[0], B.read[1]) + (rush ? -0.5 : 0) + (lvl === 2 ? 0.5 : 0),
      k: g.range(0.8, 1.2), fill: B.fill * g.range(0.6, 1.4) * (rush ? 1.8 : 1), role: "fit", free: false, lane: g.range(-1, 1), man: d.ai && d.ai.assign && d.ai.assign.t === "man" ? d.ai.assign.targetId : null,
    });
    d.gathering = null;
  }
  const byL = (a, b) => a.l - b.l;
  const line = fit.men.filter((m) => m.unit === "line").sort(byL);
  const leads = fit.men.filter((m) => m.unit === "lead");
  const front = fit.foes.filter((d) => d.lvl === 0).sort(byL);
  const second = fit.foes.filter((d) => d.lvl === 1).sort(byL);
  fit.edge = line.length ? line[line.length - 1].l : 2.6;
  const taken = new Set();
  // The man an option reads is left unblocked.
  for (const d of fit.foes) {
    const q = state.byId[d.id];
    if (late > 0 && q.ai && (q.ai.optionRead || (state.drop.shovel && d.id === state.conflictId))) {
      d.role = "read";
      taken.add(d.id);
    }
  }
  const give = (m, d, job, lev = 0) => {
    m.job = job;
    m.on = d.id;
    m.lev = lev;
    taken.add(d.id);
  };
  const open = (m) => m.job === "free";
  const nearest = (list, l, ok = () => true, most = 99) => {
    let best = null;
    let bd = most;
    for (const q of list) {
      const dd = Math.abs(q.l - l);
      if (dd < bd && ok(q)) {
        bd = dd;
        best = q;
      }
    }
    return best;
  };
  const freeFoe = (d) => !taken.has(d.id);
  const end = front.length && front[front.length - 1].l > 2.5 * w ? front[front.length - 1] : null;
  const backEnd = front.length && front[0].l < -2.5 * w ? front[0] : null;
  const inner = (d) => d !== end && d !== backEnd;
  const climbers = [];
  const held = [];
  if (kept) {
    for (const h of kept) {
      const m = line.find((e) => e.id === h.by);
      const d = fit.foes.find((e) => e.id === h.on);
      if (!m || !d || d.role === "read" || d.lvl > 1) continue;
      if (!h.two) {
        give(m, d, S.kind === "zone" && d.lvl === 0 ? "reach" : d.lvl ? "climb" : "base", S.kind === "zone" ? 0.4 : 0.2);
        held.push({ h, m, d });
        continue;
      }
      const q = held.find((e) => e.d === d && !e.h.two);
      if (!q) continue;
      m.job = "combo";
      m.on = d.id;
      m.mate = q.m.id;
      q.m.mate = m.id;
      m.leave = g.range(B.combo[0], B.combo[1]) * S.combo;
      const lb = nearest(second, d.l + 0.8, freeFoe, 5);
      if (lb) {
        m.next = lb.id;
        taken.add(lb.id);
      }
      held.push({ h, m, d });
    }
  }

  if (S.kind === "gap") {
    // Pullers: the backside guard, and on counter the man outside him.
    const ol = line.filter((m) => state.byId[m.id].pos === "OL");
    const guard = ol[1];
    const pullers = [];
    if (guard && ol.length >= 4) {
      pullers.push(guard);
      if (S.pulls > 1) {
        const wing = line.find((m) => state.byId[m.id].pos !== "OL" && m.l < -2 && m.l > -5 * w);
        pullers.push(leads[0] || wing || ol[0]);
      }
    }
    for (const m of pullers) m.job = "pull";
    // The first man through kicks out the end; the next wraps inside him.
    const kickers = S.pulls > 1 ? pullers : [...leads.slice(0, 1), ...pullers];
    if (end && freeFoe(end) && kickers.length) {
      give(kickers[0], end, kickers[0].job === "pull" ? "pull" : "lead", -1);
      kickers[0].kick = true;
      end.role = "spill";
    } else if (kickers[0]) climbers.push(kickers[0]);
    for (const m of kickers.slice(1)) climbers.push(m);
    for (const m of leads) if (open(m)) climbers.push(m);
    // Down blocks: each man takes the defender inside him.
    const hole = fit.edge + 0.8;
    for (const d of front.filter(freeFoe).sort((a, b) => Math.abs(a.l - hole) - Math.abs(b.l - hole))) {
      const m = nearest(line, d.l + 0.7, open, 2.6 * w);
      if (m) give(m, d, d === backEnd ? "hinge" : "down", d === backEnd ? -0.6 : -0.8);
    }
    // Backside end: the backside tackle hinges on him if he's there.
    if (backEnd && freeFoe(backEnd)) backEnd.role = "chase";
    // The man wrapping through has first claim on a linebacker.
    const wrapper = climbers[0];
    if (wrapper) {
      const lb = nearest(second.filter((e) => e.f < 7 && e.l > -2.5), fit.edge * 0.6, freeFoe, 6);
      if (lb) {
        wrapper.on = lb.id;
        taken.add(lb.id);
      }
    }
    combo(1);
  } else if (S.kind === "zone") {
    // Covered men take the defender in their play-side gap.
    const order = front.slice().sort((a, b) => b.l - a.l);
    if (runType === "wideZone" && backEnd && freeFoe(backEnd) && line.length <= front.length + 1 && !leads.length && g.chance(0.5)) {
      backEnd.role = "chase";
      taken.add(backEnd.id);
    }
    for (const d of order) {
      if (!freeFoe(d)) continue;
      const m = nearest(line, d.l - 0.6, open, (d === end || d === backEnd ? 3.2 : 2.2) * w);
      if (m) give(m, d, "reach", runType === "wideZone" ? 0.55 : 0.4);
    }
    combo(S.combos);
    for (const m of leads) climbers.push(m);
  } else {
    for (const d of front.filter(freeFoe).sort((a, b) => Math.abs(a.l) - Math.abs(b.l))) {
      const m = nearest(line, d.l, open, 3.2 * w);
      // On a draw the ends are let upfield; on duo they are walled out.
      if (m) give(m, d, "base", inner(d) ? 0.2 : d.l > 0 ? -0.4 : 0.4);
    }
    if (S.kind === "draw") for (const d of front) if (!inner(d) && d.role !== "read") d.role = "rush";
    combo(S.combos);
    for (const m of leads) climbers.push(m);
  }

  // Uncovered men beside a covered one join him on an inside defender.
  function combo(n) {
    const pairs = [];
    for (const m of line) {
      if (!open(m)) continue;
      for (const q of line) {
        if (q === m || !q.on || q.job === "combo" || (kept && q.mate) || q.job === "pull" || Math.abs(q.l - m.l) > 1.9 * w) continue;
        const d = front.find((e) => e.id === q.on);
        if (!d || !inner(d) || Math.abs(d.l - m.l) > 2.4 * w) continue;
        pairs.push({ m, q, d, w: Math.abs(d.l - 1.2) + Math.abs(d.l - m.l) * 0.5 });
      }
    }
    pairs.sort((a, b) => a.w - b.w);
    const used = new Set();
    for (const { m, q, d } of pairs) {
      if (used.size >= n) break;
      if (!open(m) || used.has(d.id)) continue;
      used.add(d.id);
      m.job = "combo";
      m.on = d.id;
      m.mate = q.id;
      q.mate = m.id;
      // The man nearer the linebacker they work to comes off.
      const lb = nearest(second, d.l + (S.kind === "zone" ? 0.8 : 0), freeFoe, 5);
      const off = lb && Math.abs(q.l - lb.l) < Math.abs(m.l - lb.l) - 0.3 && !g.chance(0.3) ? q : m;
      off.leave = g.range(B.combo[0], B.combo[1]) * S.combo;
      if (lb) {
        off.next = lb.id;
        taken.add(lb.id);
      }
    }
  }

  // Whoever is left climbs, the pullers and leads first, to the play side.
  for (const m of line) if (open(m)) climbers.push(m);
  climbers.sort((a, b) => (a.job === "pull" || a.unit === "lead" ? 0 : 1) - (b.job === "pull" || b.unit === "lead" ? 0 : 1));
  for (const m of climbers) {
    const aim = m.job === "pull" || m.unit === "lead" ? fit.edge * 0.7 : m.l + (S.kind === "zone" ? 1.2 : 0);
    const near = second.filter((e) => e.f < 7);
    let d = (m.on && second.find((e) => e.id === m.on)) || nearest(near, aim, freeFoe, m.job === "pull" || m.unit === "lead" ? 9 : 5) || nearest(second, aim, freeFoe, 6);
    if (!d) d = nearest(front, aim, freeFoe, 3.5);
    const job = m.job === "pull" ? "pull" : m.unit === "lead" ? "lead" : d && d.lvl === 0 ? "base" : "climb";
    if (d) give(m, d, job, 0.3);
    else m.job = job === "base" ? "climb" : job;
    if (m.job === "pull") m.wrap = true;
    if (d && d.lvl === 1 && (m.job === "pull" || m.unit === "lead")) d.meets = m.id;
  }
  for (const m of fit.men) {
    if (m.job !== "pull") continue;
    const deep = m.wrap && S.pulls > 1 ? 0.6 : 0;
    m.way = { l: m.kick ? Math.min(fit.edge + 0.3, 4.2 * w) : Math.min(fit.edge, 3 * w) - 0.4, f: -B.pullDepth - deep, i: 0 };
    if (m.unit === "lead") m.way = null;
  }
  for (const m of fit.men) {
    if (m.unit !== "wide") continue;
    const d = fit.foes.find((e) => e.lvl === 2 && e.man === m.id && freeFoe(e)) || nearest(fit.foes.filter((e) => e.lvl === 2 && e.f < 11), m.l, freeFoe, 7);
    const keen = (m.l > 0 ? 0.25 : -0.1) + (runType === "wideZone" && m.l > 0 ? 0.15 : 0);
    if (d && g.chance(B.stalk + keen)) give(m, d, "stalk", 0);
    else m.job = "stalk";
    m.off += 0.15;
  }
  for (const d of front) if (!taken.has(d.id) && d.role === "fit") d.role = d === backEnd ? "chase" : d === end ? "contain" : "shoot";

  // Outcomes of the line's blocks, before the result is known.
  for (const m of fit.men) {
    if (m.unit !== "line" || !m.on || m.mate || m.job === "pull") continue;
    if (kept && held.some((e) => e.m === m)) continue;
    const d = front.find((e) => e.id === m.on);
    if (!d) continue;
    if (m.luck < B.beaten * 0.6) {
      m.until = g.range(0.5, 0.9);
      m.lost = true;
    } else if (m.luck < B.beaten * 0.6 + B.shed) m.until = g.range(1.1, 1.9);
    else if (m.luck > 1 - B.pancake * 2) m.cake = g.range(0.4, 0.7);
  }

  if (late === 0) {
    // What the engine had dealt, should the ball be thrown after all.
    fit.dealt = {
      men: fit.men.map((m) => ({ id: m.id, block: state.byId[m.id].block, status: state.byId[m.id].status })),
      foes: fit.foes.filter((d) => state.byId[d.id].rush).map((d) => ({ id: d.id, rush: { ...state.byId[d.id].rush } })),
    };
  }
  for (const m of fit.men) {
    const p = state.byId[m.id];
    fit.jobs.push({ id: m.id, job: m.kick ? "kick" : m.wrap ? "wrap" : m.job, on: m.on, next: m.next });
    if (m.unit !== "wide") {
      p.block = { rusherId: m.on, engaged: false, help: !m.on };
      if (p.pos !== "OL") p.status = "blocking";
    }
  }
  for (const d of fit.foes) {
    const q = state.byId[d.id];
    if (!q.rush) continue;
    const m = fit.men.find((e) => e.on === d.id && e.job !== "combo");
    Object.assign(q.rush, { blockerId: m ? m.id : null, phase: m ? "approach" : "free", engaged: false, engagedT: 0, winT: Infinity, held: -1, shedAt: null, crash: null, loop: null });
    if (q.rush.winSide === undefined) {
      q.rush.winSide = side;
      q.rush.move = "power";
    }
  }
  for (const { h, m, d } of held) {
    const p = state.byId[m.id];
    const q = state.byId[d.id];
    const l = dist(p, q) || 1;
    m.since = h.since;
    m.ox = (p.x - q.x) / l;
    m.oy = (p.y - q.y) / l;
    m.rec = h.rec;
    m.until = (d.lvl === 0 ? B.hold : B.holdUp) * Math.max(0.8, m.hold) * PICK.sustain;
    m.off = 0;
    d.off = 0;
    state.blocks[h.rec].t1 = null;
    d.by.push(m.id);
    if (p.block) p.block.engaged = true;
    q.blockedUntil = state.t + 30;
    mirror(state, fit, d);
  }
  return fit;
}

// ------------------------------------------------------------ blocks

export function foeOf(fit, id) {
  const L = fit.foes;
  for (let i = 0; i < L.length; i++) if (L[i].id === id) return L[i];
  return undefined;
}
export function manOf(fit, id) {
  const L = fit.men;
  for (let i = 0; i < L.length; i++) if (L[i].id === id) return L[i];
  return undefined;
}
// The first man going for defender `id`.
function manOn(fit, id) {
  const L = fit.men;
  for (let i = 0; i < L.length; i++) if (L[i].on === id) return L[i];
  return undefined;
}
function wanted(fit, id) {
  const L = fit.men;
  for (let i = 0; i < L.length; i++) if (L[i].on === id || L[i].next === id) return true;
  return false;
}
// The fit moveFit() is working on, whose players BODIES holds.
let fitting = null;
// The player of record `r`.
function bodyOf(state, fit, r) {
  if (fit === fitting) {
    const nb = fit.men.length;
    for (let i = nb; i < BODIES.length; i++) if (BODIES[i].r === r) return BODIES[i].p;
    for (let i = 0; i < nb; i++) if (BODIES[i].r === r) return BODIES[i].p;
  }
  return state.byId[r.id];
}

function kindOf(m, d) {
  if (m.job === "pull") return "pull";
  if (m.job === "stalk") return "stalk";
  if (m.job === "climb" || (d.lvl > 0 && m.unit === "line")) return "climb";
  return "run";
}

function record(state, m, d, kind) {
  m.rec = state.blocks.length;
  state.blocks.push({ by: m.id, on: d.id, t0: state.t, t1: null, kind });
}
function close(state, m) {
  if (m.rec >= 0 && state.blocks[m.rec]) state.blocks[m.rec].t1 = state.t;
  m.rec = -1;
}

function mirror(state, fit, d) {
  const q = state.byId[d.id];
  const rs = q.rush;
  if (!rs) return;
  const m = d.by.length ? manOf(fit, d.by[0]) : null;
  if (m) {
    rs.blockerId = m.id;
    rs.phase = "engaged";
    rs.engaged = true;
    rs.held = m.rec;
    rs.shedAt = d.by.length === 1 && m.until ? m.since + m.until : null;
  } else {
    rs.phase = "free";
    rs.engaged = false;
    rs.held = -1;
    rs.shedAt = state.t;
  }
}

function engage(state, fit, m, d) {
  const p = state.byId[m.id];
  const q = state.byId[d.id];
  m.since = state.t;
  if (!d.by.length) d.top = q.y;
  const l = dist(p, q) || 1;
  m.ox = (p.x - q.x) / l;
  m.oy = (p.y - q.y) / l;
  if (d.by.length) {
    const o = manOf(fit, d.by[0]);
    close(state, o);
    record(state, o, d, "double");
    record(state, m, d, "double");
  } else record(state, m, d, kindOf(m, d));
  d.by.push(m.id);
  if (fit.tackler === d.id) m.until = Math.max(0.05, Math.min(0.4, fit.meetT - state.t - 0.7));
  if (!m.until) m.until = (d.lvl === 0 ? RUNBLOCK.hold : m.job === "stalk" ? RUNBLOCK.holdOut : RUNBLOCK.holdUp) * m.hold * (m.unit === "line" ? PICK.sustain : 1);
  if (p.block) {
    p.block.rusherId = d.id;
    p.block.engaged = true;
  }
  q.blockedUntil = state.t + 30;
  mirror(state, fit, d);
}

export function release(state, m, d, rest = 0.6) {
  const fit = state.runFit;
  close(state, m);
  d.by = d.by.filter((id) => id !== m.id);
  if (d.by.length === 1) {
    const o = manOf(fit, d.by[0]);
    close(state, o);
    record(state, o, d, kindOf(o, d));
  }
  const p = state.byId[m.id];
  if (p.block) p.block.engaged = false;
  if (!d.by.length) state.byId[d.id].blockedUntil = 0;
  m.on = null;
  m.until = 0;
  m.cake = 0;
  if (m.drag) m.drag = 0;
  m.leave = 0;
  m.rest = state.t + rest;
  m.was = d.id;
  m.left = state.t;
  mirror(state, fit, d);
}

export function shakeOff(state, id) {
  const fit = state.runFit;
  const d = foeOf(fit, id);
  if (!d) return;
  for (const b of d.by.slice()) {
    const m = manOf(fit, b);
    release(state, m, d, 1.2);
    m.job = "done";
  }
  for (const m of fit.men) {
    if (m.on === id) m.on = null;
    if (m.next === id) m.next = null;
  }
}

export function endFit(state) {
  for (const b of state.blocks) if (b.t1 === null) b.t1 = state.t;
  const fit = state.runFit;
  if (!fit) return;
  for (const d of fit.foes) state.byId[d.id].blockedUntil = 0;
  for (const r of [...fit.men, ...fit.foes]) if (r.eyes) {
    state.byId[r.id].faceTarget = null;
    r.eyes = false;
  }
}

// The ball was thrown away on a called run: everyone goes back to the
// engine's own movement.
export function dropFit(state) {
  const fit = state.runFit;
  for (const d of fit.foes) shakeOff(state, d.id);
  endFit(state);
  if (fit.dealt) {
    for (const w of fit.dealt.men) Object.assign(state.byId[w.id], { block: w.block, status: w.status });
    for (const w of fit.dealt.foes) {
      const rs = state.byId[w.id].rush;
      for (const key of Object.keys(rs)) if (!(key in w.rush)) delete rs[key];
      Object.assign(rs, w.rush);
    }
  }
  state.runFit = null;
  meshDone(state, false);
}

// Blocks closed by the whistle at the handoff carry on into the film.
export function resumeFit(state) {
  const fit = state.runFit;
  for (const m of fit.men) if (m.rec >= 0 && state.blocks[m.rec]) state.blocks[m.rec].t1 = null;
}

// ------------------------------------------------------------ each step

// How fast the front is flowing at time t.
function flowAt(S, t) {
  const up = clamp((t - 0.05) / 0.35, 0, 1);
  if (S.late !== undefined) return lerp(S.flow * up, S.late, clamp((t - S.flowFor) / 0.6, 0, 1));
  const down = clamp(1 - (t - S.flowFor) / 1.2, 0.25, 1);
  return S.flow * up * down;
}

// `run`: null before the handoff, else the film's view of the carry:
// { rb, tackler, misser, at(t), t, end, left, spot, hunt, miss }.
export function moveFit(state, dt, run) {
  const fit = state.runFit;
  const S = SCHEMES[fit.runType] || SCHEMES.insideZone;
  const t = state.t;
  const side = fit.side;
  const flow = flowAt(S, t) * side;
  const rb = state.byRole.rb;
  before(state, fit);
  fitting = fit;
  ahead = false;
  const F = fit.foes;
  const nb = fit.men.length;
  for (let i = 0; i < F.length; i++) {
    const d = F[i];
    const q = BODIES[nb + i].p;
    if (q.down > 0) {
      q.down = Math.max(0, q.down - dt);
      ease(q, 0, 0, dt, 8);
      continue;
    }
    if (d.by.length) pair(state, fit, S, d, q, flow, dt, run);
    else {
      foe(state, fit, S, d, q, flow, dt, run, rb);
      if (d.lvl > 0 && !(run && (d.id === run.tackler || d.id === run.misser))) meetClimber(state, fit, d, q, dt);
    }
    if (q.cover && q.cover.gaits && d.gait !== 2 && t > d.off) {
      // What his coverage record says of how he moves. He only comes
      // forward, so his hips never open.
      const going = d.free || (run && run.t > 0.3 && t > d.read);
      const G = q.cover.gaits;
      const last = G[G.length - 1];
      if ((going || d.gait === undefined) && (!last || t - last.t >= 0.4)) {
        d.gait = going ? 2 : 1;
        const gait = going ? "run" : d.lvl === 2 ? "pedal" : "shuffle";
        if (!last || last.gait !== gait) G.push({ t, gait });
      }
    }
  }
  const M = fit.men;
  for (let i = 0; i < M.length; i++) {
    const m = M[i];
    const p = BODIES[i].p;
    if (p.down > 0) {
      p.down = Math.max(0, p.down - dt);
      ease(p, 0, 0, dt, 8);
      continue;
    }
    if (m.rec >= 0) hold(state, fit, S, m, p, dt, run);
    else seek(state, fit, S, m, p, flow, dt, run, rb);
  }
  apart(state, fit, dt, run);
  fitting = null;
}

// The share of its pace (vx, vy) a pair `calm` of the way settled keeps.
function settled(vx, vy, calm, k) {
  const v = hypot(vx, vy);
  const most = lerp(SETTLE.free, SETTLE.most * k, calm);
  return v > most ? most / v : 1;
}

// An engaged defender and the men on him.
function pair(state, fit, S, d, q, flow, dt, run) {
  const B = RUNBLOCK;
  const m = manOf(fit, d.by[0]);
  const two = d.by.length > 1;
  const age = state.t - m.since;
  let vx;
  let vy;
  const Z = SETTLE;
  const calm = Z.on && state.solid && m.job !== "stalk" ? clamp((state.t - Z.from + (m.luck - 0.5) * Z.vary) / Z.over, 0, 1) : 0;
  if (calm > 0) flow *= 1 - (1 - Z.flow) * calm;
  if (d.lvl === 0) {
    const edge = Math.abs(d.l) > 3.5 * fit.wide;
    let push = B.drive + m.push + fit.bias + (two ? B.comboPush : 0) + (fit.lean || 0);
    if (m.lost) push -= 1.2;
    // The first surge dies away, and the front rolls on after the back.
    push *= clamp(1.2 - age / 2.5, 0.3, 1.2);
    let surge = B.surge * clamp((state.t - 1.2) / 0.8, 0, 1) * (m.lost ? 0 : 1);
    if (calm > 0) surge *= lerp(1, Z.surge * clamp(1 - (state.t - Z.surgeFrom) / Z.surgeFor, Z.left, 1), calm);
    vx = flow * m.k * (edge && S.kind !== "zone" ? 0.6 : 0.9);
    vy = push + surge;
    if (m.kick) {
      vx = fit.side * B.kick * clamp(1.3 - age, 0.2, 1);
      vy = 0.3 + surge * 0.5;
    } else if (m.job === "hinge") {
      vx = fit.side * (1.0 + clamp(-(q.x - state.ballX) * fit.side - 3.2 * fit.wide, 0, 1));
      vy = push * 0.5 + surge;
    } else if (S.kind === "draw" && d.role === "rush") {
      vy = -1.2 * clamp(1.5 - age, 0.2, 1.2);
      vx = Math.sign(d.l) * fit.side * 0.8;
    } else if (m.job === "base" && edge) vx += Math.sign(d.l) * fit.side * 0.3 * clamp(1.2 - age, 0, 1);
    if (calm > 0) {
      const k = settled(vx, vy, calm, m.k);
      vx *= k;
      vy *= k;
    }
    // A little give and take.
    vy += 0.45 * sin(state.t * 3.1 + m.luck * 40);
    vx += 0.4 * sin(state.t * 2.3 + m.luck * 70);
  } else {
    vx = (S.kind === "zone" ? flow * 0.7 : flow * 0.6 + 0.3 * d.lane) * m.k;
    vy = 0.5 + m.push * 0.5;
    if (m.job === "stalk") {
      vx *= 0.5;
      vy = 0.2 + m.push * 0.4;
    } else if (calm > 0) {
      const k = settled(vx, vy, calm, m.k);
      vx *= k;
      vy *= k;
    }
  }
  // Working off toward the side he'll win on.
  if (!two && m.until && age > m.until - 0.5 && run) vx += (q.rush ? q.rush.winSide : Math.sign(run.rb.x - q.x) || 1) * 0.8;
  // The hole opens for the carrier.
  let acc = age < 0.5 ? (q.vy < -1.5 ? 11 : 8) : 5;
  if (run) {
    let c = clearOf(q, run, 1.5);
    if (run.part) c = run.part(d, q, c);
    if (c.own) {
      vx *= 1 - c.own;
      vy *= 1 - c.ownY;
      acc = Math.max(acc, 8);
    }
    vx += c.x * 3;
    vy += c.y * 3;
  }
  const A = ANCHOR;
  if (A.on && state.solid && d.lvl === 0 && !(S.kind === "draw" && d.role === "rush")) {
    // He digs in before he is walked back.
    if (!(d.top >= q.y)) d.top = q.y;
    const give = (m.lost ? A.lost : two ? A.two : A.give) * (1 + (m.luck - 0.5) * 2 * A.vary);
    const left = give - (d.top - q.y);
    const least = left > 0 ? -(m.lost ? A.lostMost : A.most) * Math.min(1, left / 0.3) : Math.min(1.5, -left * A.push);
    if (vy < least) {
      vy = least;
      if (q.vy < least - 0.3) acc = Math.max(acc, A.acc);
    }
  }
  ease(q, vx, vy, dt, acc);
  face(q, bodyOf(state, fit, m));
  if (q.rush) q.rush.engagedT += dt;
}

const backEndOf = (fit) => {
  let b = null;
  for (const d of fit.foes) if (d.lvl === 0 && d.l < -2.5 * fit.wide && (!b || d.l < b.l)) b = d;
  return b;
};

const CL = { x: 0.5, y: 0.5 };
// The carrier's path just ahead of him, the same for everyone in one step
// of moveFit(): x, y and heading at four moments.
const AHEAD = new Float64Array(16);
let ahead = false;
// A push away from the carrier's path just ahead of him.
function clearOf(q, run, room) {
  CL.x = 0;
  CL.y = 0;
  if (!ahead) {
    for (let i = 0; i < 16; i += 4) {
      const c = run.at(run.t + (i >> 2) * 0.25);
      AHEAD[i] = c.x;
      AHEAD[i + 1] = c.y;
      AHEAD[i + 2] = c.hx;
      AHEAD[i + 3] = c.hy;
    }
    ahead = true;
  }
  let best = room;
  const far2 = room * room * 1.0001 + 1e-9;
  const qx = q.x;
  const qy = q.y;
  for (let i = 0; i < 16; i += 4) {
    const dx = qx - AHEAD[i];
    const dy = qy - AHEAD[i + 1];
    if (dx * dx + dy * dy > far2) continue;
    const d = hypot(dx, dy);
    if (d < best) {
      best = d;
      const hx = AHEAD[i + 2];
      const hy = AHEAD[i + 3];
      // Sideways off his line.
      let s = dx * hy - dy * hx;
      s = Math.abs(s) < 0.05 ? (q.num % 2 ? 1 : -1) : Math.sign(s);
      const w = (room - d) / room;
      CL.x = hy * s * w;
      CL.y = -hx * s * w;
    }
  }
  return CL;
}

function hold(state, fit, S, m, p, dt, run) {
  const d = foeOf(fit, m.on);
  const q = bodyOf(state, fit, d);
  const age = state.t - m.since;
  // Where he wants to stand on his man.
  let wx = m.lev * fit.side;
  let wy = -1;
  if (m.kick) {
    wx = -fit.side * 1.4;
    wy = -0.6;
  } else if (m.job === "down") wx = fit.side * 0.8;
  if (d.lvl > 0 || m.job === "stalk") {
    const c = run ? run.at(run.t + 0.6) : state.byRole.rb;
    wx = c.x - q.x;
    wy = Math.min(-0.5, c.y - q.y);
  }
  if (d.by.length > 1) {
    const o = state.byId[d.by[0] === m.id ? d.by[1] : d.by[0]];
    const s = p.x === o.x ? 1 : Math.sign(p.x - o.x);
    wx = s * 0.62;
    wy = -1;
  }
  const wl = hypot(wx, wy) || 1;
  const k = Math.min(1, dt * 3);
  m.ox += (wx / wl - m.ox) * k;
  m.oy += (wy / wl - m.oy) * k;
  const ol = hypot(m.ox, m.oy) || 1;
  m.ox /= ol;
  m.oy /= ol;
  const gap = m.gap + (d.by.length > 1 ? 0.08 : 0);
  runTo(p, q.x + m.ox * gap, q.y + m.oy * gap, 3, dt, 0, q.vx, q.vy, 14);
  // Met at speed, the two trade momentum and keep off each other's chests.
  const gx = p.x - q.x;
  const gy = p.y - q.y;
  const g = hypot(gx, gy);
  if (g < gap && g > 1e-3) {
    const out = ((p.vx - q.vx) * gx + (p.vy - q.vy) * gy) / g;
    const want = (gap - g) * 5;
    if (out < -1.5 || (g < gap * 0.7 && out < want)) {
      const k = Math.min((want - out) / 2, 7 * dt) / g;
      p.vx += gx * k;
      p.vy += gy * k;
      q.vx -= gx * k;
      q.vy -= gy * k;
    }
  }
  face(p, q);

  if (m.cake && age > m.cake && d.by.length === 1) {
    release(state, m, d, 0.8);
    q.down = 1.1;
    m.job = "done";
    return;
  }
  if (m.leave) {
    const n = m.next ? state.byId[m.next] : null;
    const shows = n && dist(n, p) < 2.3 && age > 0.4;
    // He stays on while the carrier is coming through beside him.
    const waits = run && d.by.length > 1 && age < m.leave + 0.8 && run.rb.y < p.y + 0.5 && dist(run.rb, p) < 2.5;
    if ((age > m.leave || shows) && !waits) {
      const next = m.next;
      m.next = null;
      if (d.by.length > 1 || age > m.leave + 0.6) {
        if (d.by.length > 1) {
          release(state, m, d, 0);
          m.job = "climb";
          m.on = next;
          m.lev = 0.3;
          return;
        }
        m.leave = 0;
      }
    }
  }
  if (d.by.length > 1) return;
  let over = age > m.until;
  // Knocked off his man, or swept along with the play: the block is over.
  // (The one he means to run into holds on for that.)
  if (run && !over && SETTLE.on && state.solid && m.job !== "stalk" && age > SETTLE.held && state.t > SETTLE.from) {
    const dragged = hypot(q.vx, q.vy) > SETTLE.drag;
    if (dragged || m.drag) m.drag = Math.max(0, (m.drag || 0) + (dragged ? dt : -dt));
    if (g > SETTLE.torn || m.drag > SETTLE.dragFor) {
      const W = state.runWay;
      over = !(W && ((W.into && W.intoG === d.id) || (W.drive === d.id && !W.hits)));
    }
  }
  // Once the carrier is well past, the block is let go.
  if (run && !over && d.lvl === 0 && age > 1.2 && run.rb.y - q.y > 4 + m.luck * 6 + (m.unit === "line" ? PICK.past : 0)) over = true;
  if (over && (run || m.lost)) {
    release(state, m, d, 0.5);
    m.job = "done";
    d.free = true;
  }
}

const OFF = { x: 0.5, y: 0.5 };
function seek(state, fit, S, m, p, flow, dt, run, rb) {
  const B = RUNBLOCK;
  const t = state.t;
  const side = fit.side;
  const X = (l) => state.ballX + l * side;
  if (t < m.off) return ease(p, 0, 0, dt);
  let d = m.on ? foeOf(fit, m.on) : null;
  let q = d ? bodyOf(state, fit, d) : null;
  if (q && (q.down > 0 || (d.by.length && !(m.job === "combo" || m.mate)) || (run && d.id === run.tackler && run.left < 0.9) || (run && d.id === run.misser))) {
    m.on = null;
    d = q = null;
  }

  if (S.sell && t < S.sell && m.unit === "line") {
    // Showing pass.
    runTo(p, X(m.l * 1.15), state.los + m.f - 1.1, 2.4, dt);
    p.faceTarget = { x: p.x, y: p.y + 5 };
    return;
  }

  if (m.way && m.way.i === 0) {
    const tx = X(m.way.l);
    const ty = state.los + m.way.f;
    const left = (tx - p.x) * side;
    p.faceTarget = null;
    if (left < 0.6 || (q && m.kick && dist(p, q) < 2.2)) m.way.i = 1;
    else {
      // Drop step, then flat down the line.
      const ax = p.x + side * 1.6;
      const v = m.wrap ? B.wrap : B.pull;
      runTo(p, ax, ty, v * m.k, dt, v, 0, 0, 8);
      return;
    }
  }

  const other = pickFoe(state, fit, m, p, q, run);
  if (other) {
    m.on = other.id;
    m.job = other.lvl ? "climb" : "base";
    m.mate = null;
    m.leave = 0;
    m.next = null;
    m.cake = 0;
    m.lost = false;
    m.lev = 0.2;
    m.until = PICK.hold * (0.7 + 0.6 * m.luck);
    return engage(state, fit, m, other);
  }

  if (q) {
    const gap = dist(p, q);
    const join = d.by.length && ANCHOR.on && state.solid ? ANCHOR.join : 0;
    if (gap < B.touch + (d.lvl === 0 ? 0 : 0.1) + join && t >= m.rest) return engage(state, fit, m, d);
    // Aim at the half of him he means to take.
    let ax = q.x + q.vx * 0.25;
    let ay = q.y + q.vy * 0.25 - 0.6;
    if (m.kick) ax -= side * 0.6;
    else if (m.job === "reach") ax += side * (0.3 + Math.abs(flow) * 0.2);
    else if (m.job === "down") ax += side * 0.4;
    else if (m.job === "hinge") ax += side * 0.5;
    if (d.by.length) {
      const o = state.byId[d.by[0]];
      ax += (Math.sign(p.x - o.x) || 1) * 0.5;
    }
    let v = B.climb;
    if (m.job === "pull") v = m.wrap ? B.wrap : B.pull;
    else if (m.job === "lead") v = 5;
    else if (m.job === "stalk") v = gap > 6 ? 5.2 : B.stalkSpeed;
    else if (d.lvl === 0) v = Math.max(S.fire, gap > 2.5 ? 3.4 : 0);
    v *= m.k;
    if (m.job === "climb" && d.lvl > 0) {
      // Through his own gap first, then to his man.
      if (p.y < state.los + 0.2 && Math.abs(ax - p.x) > 1.5) ax = lerp(p.x + flow * 0.5, ax, 0.6);
      // Coming off a double, he goes up his own side of it.
      const was = m.was ? foeOf(fit, m.was) : null;
      if (was && was.by.length) {
        const o = state.byId[was.id];
        const b = state.byId[was.by[0]];
        if (o.y > p.y - 0.3 && dist(o, p) < 2.2) {
          const way = Math.sign(p.x - (o.x + b.x) / 2) || 1;
          const by = (way > 0 ? Math.max(o.x, b.x) : Math.min(o.x, b.x)) + way * 0.8;
          if ((ax - by) * way < 0) {
            ax = by;
            ay = Math.max(ay, p.y + 1.5);
          }
        }
      }
    }
    if (S.kind === "zone" && m.unit === "line" && t < 0.6 && !m.was) {
      // The first step is sideways, with the rest of the line.
      const w = clamp((t - 0.25) / 0.35, 0, 1);
      ax = lerp(p.x + side * 1.5, ax, 0.25 + 0.75 * w);
      ay = lerp(p.y + 0.7, ay, 0.25 + 0.75 * w);
    }
    if (m.job === "lead" && p.y < state.los - 1.5) {
      // Clear of the quarterback on the way out.
      const lx = X(Math.max(1.6, Math.min(fit.edge + 0.5, d.l + 0.8)));
      ax = lerp(lx, ax, clamp((p.y - (state.los - 4)) / 3, 0.2, 1));
      const qb = state.qb;
      if (qb.y > p.y - 0.5 && qb.y - p.y < 4.5) {
        const way = Math.abs(p.x - qb.x) > 0.8 ? Math.sign(p.x - qb.x) : side;
        const by = qb.x + way * 1.5;
        if ((ax - by) * way < 0) ax = by;
      }
      ay = Math.max(ay, p.y + 1);
      if (t < 0.12) return ease(p, 0, 0, dt);
    }
    if (gap < 2.5 && m.job !== "pull" && m.job !== "lead") face(p, q);
    else p.faceTarget = null;
    runTo(p, ax, ay, v, dt, v * 0.7, 0, 0, B.acc);
    // Chasing a man he can't catch: let him go.
    if (run && d.lvl > 0 && (gap > 9 || (q.y < p.y - 1 && gap > 2))) m.on = null;
    return;
  }

  // Nobody to block.
  if (t >= m.rest && m.job !== "done" && m.unit !== "wide" && t > 0.8) {
    let best = null;
    let bd = 3.5;
    for (const e of fit.foes) {
      if (e.by.length || e.id === m.was || e.lvl === 2 || e.role === "read") continue;
      if (run && (e.id === run.tackler || e.id === run.misser)) continue;
      const o = bodyOf(state, fit, e);
      const g = dist(o, p);
      if (g < bd && o.y > p.y - 0.5 && !(o.down > 0) && !wanted(fit, e.id)) {
        bd = g;
        best = e;
      }
    }
    if (best) {
      m.on = best.id;
      if (m.job === "free" || m.job === "combo") m.job = best.lvl ? "climb" : "base";
      m.rest = t;
      return;
    }
    m.rest = t + 0.3;
  }
  if (m.unit === "line" && t > PICK.from) {
    const c = stepClear(state, fit, p, OFF);
    if (c.x || c.y) {
      p.faceTarget = null;
      return ease(p, c.x, c.y + 0.5, dt, 10);
    }
  }
  const past = run ? rb.y - p.y : -5;
  if (m.unit === "wide") {
    p.faceTarget = null;
    if (run && past > -2 && rb.y - state.los > 6) runTo(p, lerp(p.x, rb.x, 0.3), Math.max(p.y + 2, rb.y), 4.5 * m.k, dt, 2);
    else runTo(p, X(m.l * 0.92), state.los + 5 + m.luck * 4, 3.2 * m.k, dt);
    return;
  }
  if (run && past > 6 && m.luck > 0.5) {
    // Trailing the play.
    p.faceTarget = null;
    runTo(p, lerp(p.x, rb.x, 0.5), rb.y - 5, 3.2 * m.k, dt, 1);
    return;
  }
  if (m.job === "done") {
    const o = m.was ? state.byId[m.was] : rb;
    if (m.unit !== "line" && dist(o, p) < 3 && o.y > p.y - 0.5) {
      face(p, o);
      // Each keeps to his own side of the man he had.
      runTo(p, o.x + (m.ox || 0) * 0.7, o.y - 1, 1.6, dt);
    } else {
      face(p, rb);
      ease(p, clamp((rb.x - p.x) * 0.3, -1.2, 1.2), clamp((rb.y - p.y) * 0.4, 0.6, 1.8), dt, 4);
    }
    return;
  }
  // Working upfield looking for someone.
  const top = state.los + 3 + m.luck * 2.5;
  p.faceTarget = null;
  if (p.y < top) runTo(p, p.x + flow * 0.8 + (run ? (rb.x - p.x) * 0.15 : 0), top + 0.5, (m.unit === "lead" ? 4 : 2.6) * m.k, dt);
  else {
    face(p, rb);
    ease(p, clamp((rb.x - p.x) * 0.3, -1, 1), 0.8, dt, 4);
  }
}

function foe(state, fit, S, d, q, flow, dt, run, rb) {
  const B = RUNBLOCK;
  const t = state.t;
  const side = fit.side;
  const los = state.los;
  if (run && d.id === run.tackler && run.hunt(q, d, dt)) return;
  if (run && d.id === run.misser && run.miss(q, d, dt)) return;
  if (t < d.off) return ease(q, 0, 0, dt);
  if (d.meets && t > d.read) {
    // Filling the hole the lead blocker is coming through.
    const m = manOf(fit, d.meets);
    if (m.on === d.id && !(run && (d.id === run.tackler || d.id === run.misser))) {
      const b = state.byId[m.id];
      face(q, b);
      const hx = m.way ? state.ballX + side * (m.way.l + 0.4) : lerp(b.x, state.ballX + side * fit.edge * 0.7, 0.5);
      const near = !m.way || m.way.i > 0;
      runTo(q, near ? lerp(hx, b.x, 0.7) : hx, Math.min(END_LINE_OPP - 2, los + Math.max(1.3, d.f - d.fill - 0.6)), B.fillSpeed * d.k, dt, 0.4, 0, 0, 6);
      return;
    }
    d.meets = null;
  }

  const chasing = run && (d.free || (run.t > 0.3 && t > d.read && (d.lvl > 0 ? rb.y > los - 1.5 || (d.lvl === 2 && run.t > 0.8) : true)));
  if (d.role === "read" && run && run.t < 1.2 && !(q.ai.optionRead === "crash" || (!q.ai.optionRead && state.rpoBite))) {
    // He stayed on the quarterback.
    face(q, state.qb);
    return ease(q, 0, 0, dt, 5);
  }
  if (chasing && !(d.lvl === 0 && !d.free && d.claimed)) return chase(state, fit, d, q, dt, run);

  const x0 = state.ballX + d.l * side;
  if (d.lvl === 0) {
    const claimed = manOn(fit, d.id) !== undefined;
    d.claimed = claimed;
    face(q, rb);
    if (d.role === "rush" || (S.sell && t < S.sell + 0.2)) {
      const out = Math.sign(d.l) * side;
      runTo(q, x0 + out * (d.role === "rush" ? 0.8 : 0), los - (d.role === "rush" ? 2.6 : 0.8), d.role === "rush" ? 4.2 : 2.6, dt, 0.5);
      return;
    }
    if (claimed && S.kind === "gap" && d.l < -3.4 * fit.wide && d === backEndOf(fit)) {
      // The backside end on a gap run comes inside to the hinge.
      return runTo(q, state.ballX - side * 3.2 * fit.wide, los + d.f - S.give, 2.4, dt, 0.3);
    }
    if (d.role === "spill") return runTo(q, Math.abs(d.l) > fit.edge + 1 ? state.ballX + side * (fit.edge + 1) : x0 - side * 0.9, los - 0.9, 2.6, dt);
    if (claimed) {
      // Meet the block, squeezing with the flow.
      const drift = S.kind === "zone" ? flow * 0.8 * d.k : S.kind === "man" ? flow * 0.6 : 0;
      const give = clamp((q.y - (los + d.f - S.give * d.k)) * 4, -2.4, 2.4);
      ease(q, drift, -give, dt, 7);
      return;
    }
    if (d.role === "chase") return runTo(q, lerp(x0, rb.x, 0.55), los - 1.6, 2.6, dt, 0.5);
    if (d.role === "contain") return runTo(q, x0 + side * 0.8 + flow, los - 0.6, 2.6, dt);
    return runTo(q, lerp(x0, rb.x, 0.4), los - 1.3, 3, dt);
  }

  if (d.lvl === 1) {
    const sold = S.sell ? 0.7 : 0;
    const fooled = fit.runType === "counter" && t < 0.8;
    face(q, rb);
    if (t < d.read + sold) {
      // Reading his key.
      const drift = fooled ? -side * 0.8 : S.kind === "zone" ? side * S.lb * 0.45 : side * 0.3;
      ease(q, drift * d.k, S.sell ? 1.2 : -0.9, dt, 4);
      return;
    }
    const since = t - d.read - sold;
    const shift = S.lb * Math.min(since + 0.4, S.flowFor) * d.k;
    let tx = x0 + side * shift;
    let ty = los + Math.max(0.8, d.f - d.fill * (d.f > 6 ? 1.6 : 1));
    if (run) tx = lerp(tx, run.at(run.t + 0.8).x + d.lane * 1.5, S.kind === "man" ? 0.15 : 0.3);
    if (S.kind === "zone" && since < S.flowFor) tx += side * 0.8;
    ty = Math.min(ty, END_LINE_OPP - 2);
    runTo(q, tx, ty, B.fillSpeed * d.k * (S.lb > 3 ? 1.3 : 1), dt, 0.6, 0, 0, 6);
    return;
  }

  // Deep men: give ground, then come downhill once they read run.
  face(q, rb);
  const stalker = manOn(fit, d.id);
  if (t < d.read + (S.sell ? 0.8 : 0)) {
    ease(q, side * 0.3, d.f < 3 ? 1.5 : 1.3 * d.k, dt, 4);
    return;
  }
  if (stalker) {
    const s = state.byId[stalker.id];
    runTo(q, lerp(q.x, s.x, 0.5) + (state.ballX - q.x) * 0.05, Math.max(los + 2.5, Math.min(q.y, los + d.f - 2.5)), 2.6 * d.k, dt, 0.3);
    return;
  }
  runTo(q, lerp(x0, rb.x, 0.3), Math.max(los + 4, los + d.f - 3), 3.2 * d.k, dt, 1);
}

// Pursuit of the carrier by a man who won't be the one to bring him down.
function chase(state, fit, d, q, dt, run) {
  const B = RUNBLOCK;
  const rb = run.rb;
  const gap = dist(q, rb);
  const top = Math.min(q.attrs.speed * 0.92, B.chase * d.k * (d.lvl === 0 ? 0.85 : 1) + (gap > 14 ? 0.8 : 0));
  let v = top;
  if (gap < 6) v = Math.min(v, 2.2 + gap * 0.8 + (run.left < 1 ? 1 : 0));
  if (gap > 30) v *= 0.8;
  // His angle: where he can cut the carrier off, each man a little off it.
  const rx = rb.x - q.x;
  const ry = rb.y - q.y;
  const sp = Math.max(Math.min(v, hypot(q.vx, q.vy) + 0.8), 3);
  const a2 = rb.vx * rb.vx + rb.vy * rb.vy - sp * sp;
  const b2 = rx * rb.vx + ry * rb.vy;
  const disc = b2 * b2 - a2 * gap * gap;
  let lead = gap / sp;
  if (a2 < -0.5 && disc > 0) lead = (b2 + Math.sqrt(disc)) / -a2;
  else if (a2 >= -0.5 && b2 < -0.5 && disc > 0) lead = (gap * gap) / (-b2 + Math.sqrt(disc));
  lead = clamp(lead, 0.2, 4) * (1 + 0.15 * d.lane);
  const c = run.at(Math.min(run.t + lead, run.end));
  // Far off he reads the carrier's line as it is; nearer, where it bends.
  const w = clamp((gap - 5) / 8, 0, 1) * 0.8;
  let tx = lerp(c.x, rb.x + rb.vx * lead, w);
  let ty = lerp(c.y, rb.y + rb.vy * lead, w);
  // Near the carrier each keeps to his own side of him.
  const s = (q.x - c.x) * c.hy - (q.y - c.y) * c.hx;
  const sg = Math.abs(s) < 0.3 ? Math.sign(d.lane) || 1 : Math.sign(s);
  const off = (run.left < 0.8 ? 1.3 : 2.1) * (0.8 + 0.5 * Math.abs(d.lane)) * clamp(1.5 - gap / 7, 0.2, 1.2);
  tx += c.hy * sg * off;
  ty += -c.hx * sg * off;
  q.faceTarget = gap < 4 && hypot(q.vx, q.vy) < 3.5 ? { x: rb.x, y: rb.y } : null;
  runTo(q, clamp(tx, 0.5, FIELD_WIDTH - 0.5), clamp(ty, END_LINE_OWN + 1, END_LINE_OPP - 1), v, dt, gap > 6 ? v : 1.5, 0, 0, 7);
  // Off the carrier's line until the end.
  const room = run.left < 0.25 ? 1.1 : B.room + 0.3;
  const k = clearOf(q, run, room + 0.6);
  if (k.x || k.y) {
    q.vx += k.x * 22 * dt;
    q.vy += k.y * 22 * dt;
  }
}

// Bodies keep out of one another. Each pair that is too close, or about to
// be, is given the change of velocity that parts them. A man in a block
// gives way less than a free one, and his whole block moves with him; the
// carrier, the quarterback and the man making the tackle give none.
const BODIES = [];
let FIX = new Float64Array(64);
const MEET = { x: 0.5, y: 0.5, hard: false };
// Where each body stands and how it moves, for one pass of apart().
let PX = new Float64Array(32), PY = new Float64Array(32), PVX = new Float64Array(32), PVY = new Float64Array(32);

// Whether parting() is sure to find nothing for any room whose square is under `room2` and
// any look up to `look`.
function unmet(rx, ry, vx, vy, room2, look) {
  if (!(rx * rx + ry * ry > room2)) return false;
  const vv = vx * vx + vy * vy;
  if (vv > 1) {
    const tc = -(rx * vx + ry * vy) / vv;
    if (tc > 0 && tc < look) {
      const mx = rx + vx * tc;
      const my = ry + vy * tc;
      return mx * mx + my * my > room2;
    }
  }
  return true;
}

// The change in b's velocity relative to a that keeps them `room` apart.
function parting(a, b, room, look, most, tie) {
  const A = RUNBLOCK.apart;
  MEET.x = 0;
  MEET.y = 0;
  MEET.hard = false;
  const rx = b.x - a.x;
  const ry = b.y - a.y;
  const vx = b.vx - a.vx;
  const vy = b.vy - a.vy;
  const vv = vx * vx + vy * vy;
  const tc = vv > 1 ? -(rx * vx + ry * vy) / vv : -1;
  if (tc > 0 && tc < look) {
    const mx = rx + vx * tc;
    const my = ry + vy * tc;
    if (mx * mx + my * my < room * room) {
      const v = Math.sqrt(vv);
      const px = -vy / v;
      const py = vx / v;
      const s = mx * px + my * py;
      const side = Math.abs(s) > 0.05 ? Math.sign(s) : tie;
      const need = Math.min(most, (room - s * side) / Math.max(tc, 0.18));
      MEET.x = px * side * need;
      MEET.y = py * side * need;
      if (tc < 0.25) MEET.hard = true;
    }
  }
  const g = rx * rx + ry * ry > room * room * 1.0001 + 1e-9 ? room : hypot(rx, ry);
  if (g < room) {
    const nx = g > 0.03 ? rx / g : tie;
    const ny = g > 0.03 ? ry / g : 0;
    const out = (vx + MEET.x) * nx + (vy + MEET.y) * ny;
    const want = Math.min(most, (room - g) * A.out);
    if (out < want) {
      MEET.x += nx * (want - out);
      MEET.y += ny * (want - out);
    }
    if (g < room * 0.85) MEET.hard = true;
  }
  return MEET.x !== 0 || MEET.y !== 0;
}

// The step aside each man is taking (r.sx, r.sy) rides on top of his own
// steering, which goes on underneath as if it weren't there.
function before(state, fit) {
  const nb = fit.men.length;
  const n = nb + fit.foes.length;
  if (BODIES.length !== n) BODIES.length = n;
  for (let i = 0; i < n; i++) {
    const B = BODIES[i] || (BODIES[i] = { p: null, r: null, w: 0.5, lead: -1, held: false, lim: 0.5, vx: 0.5, vy: 0.5 });
    const r = (B.r = i < nb ? fit.men[i] : fit.foes[i - nb]);
    const p = (B.p = state.byId[r.id]);
    if (r.sx === undefined) r.sx = r.sy = 0;
    B.vx = p.vx;
    B.vy = p.vy;
    if (r.eyes) {
      p.faceTarget = null;
      r.eyes = false;
    }
    p.vx -= r.sx;
    p.vy -= r.sy;
  }
}

function apart(state, fit, dt, run) {
  const A = RUNBLOCK.apart;
  const nb = fit.men.length;
  const n = BODIES.length;
  if (PX.length < n) {
    PX = new Float64Array(n * 2);
    PY = new Float64Array(n * 2);
    PVX = new Float64Array(n * 2);
    PVY = new Float64Array(n * 2);
    FIX = new Float64Array(n * 4);
  }
  for (let i = 0; i < n; i++) {
    const B = BODIES[i];
    const p = B.p;
    B.held = i < nb ? fit.men[i].rec >= 0 : fit.foes[i - nb].by.length > 0;
    B.lead = i;
    B.lim = 0;
    const fixed = p.down > 0 || (i >= nb && run && (p.id === run.tackler || p.id === run.misser));
    B.w = fixed ? 0 : B.held ? A.held : 1;
    FIX[2 * i] = 0;
    FIX[2 * i + 1] = 0;
  }
  for (let i = 0; i < nb; i++) {
    const m = fit.men[i];
    if (m.rec < 0) continue;
    for (let j = nb; j < n; j++) if (BODIES[j].p.id === m.on) {
      BODIES[i].lead = j;
      BODIES[i].w = BODIES[j].w;
      break;
    }
  }
  // What each would be doing without his step aside.
  for (let i = 0; i < n; i++) {
    const B = BODIES[i];
    if (B.w === 0) {
      B.p.vx += B.r.sx;
      B.p.vy += B.r.sy;
      B.r.sx = B.r.sy = 0;
    }
    PX[i] = B.p.x;
    PY[i] = B.p.y;
    PVX[i] = B.p.vx;
    PVY[i] = B.p.vy;
  }
  const reach = A.gap + 10 * A.lookRb;
  // The most room and the longest look any pair below can have.
  const widest = Math.max(A.gap, 0.6, PICK.spread, run && run.gap ? run.gap : 0) + 0.15;
  const wide2 = widest * widest * 1.0001 + 1e-9;
  const longest = Math.max(A.look, A.lookRb);
  for (let i = 0; i < n; i++) {
    const I = BODIES[i];
    const a = I.p;
    const ax = PX[i];
    const ay = PY[i];
    const avx = PVX[i];
    const avy = PVY[i];
    for (let j = i + 1; j < n; j++) {
      const dx = PX[j] - ax;
      if (dx > reach || dx < -reach) continue;
      const dy = PY[j] - ay;
      if (dy > reach || dy < -reach) continue;
      if (unmet(dx, dy, PVX[j] - avx, PVY[j] - avy, wide2, longest)) continue;
      const J = BODIES[j];
      if (I.lead === J.lead || I.w + J.w === 0) continue;
      const b = J.p;
      let room = A.gap;
      if (i < nb && j >= nb) {
        const m = fit.men[i];
        if (m.on === b.id) {
          // On his way to block him, until his hands are on.
          if (state.t >= m.rest - 0.1) continue;
          room = 0.6;
        } else if (m.next === b.id) room = 0.6;
      } else if (j < nb) {
        const m = fit.men[i];
        const o = fit.men[j];
        // Two men going for the same defender come in shoulder to shoulder.
        if (m.on && m.on === o.on) room = 0.6;
        else if (m.unit === "line" && o.unit === "line" && m.job !== "pull" && o.job !== "pull") room = PICK.spread;
      } else if (i >= nb && I.held && J.held) room = PICK.spread;
      else if (i >= nb && run && run.gap) room = run.gap;
      // The man going for the tackle is seen sooner.
      const one = I.w === 0 || J.w === 0;
      if (!parting(a, b, one ? room + 0.15 : room, one ? A.lookRb : I.held && J.held ? A.look * 0.5 : A.look, one ? A.mostRb : A.most, (i + j) % 2 ? 1 : -1)) continue;
      const lim = (MEET.hard || one ? A.hard : A.acc) * dt;
      const si = I.w / (I.w + J.w);
      shift(i, -MEET.x * si, -MEET.y * si, lim);
      shift(j, MEET.x * (1 - si), MEET.y * (1 - si), lim);
    }
  }

  const rb = state.byRole.rb;
  const qb = state.qb;
  for (let i = 0; i < n; i++) {
    const I = BODIES[i];
    const a = I.p;
    const isFoe = i >= nb;
    if (I.w === 0) continue;
    for (let c = 0; c < 2; c++) {
      const o = c ? qb : rb;
      let room = c ? A.qb : isFoe ? (run && run.left < 0.3 ? 0.9 : 1.25) : A.rb;
      if (!c && run && run.room && !(room = run.room(a, I.held, isFoe, room))) continue;
      const far = room + 10 * A.lookRb;
      if (Math.abs(a.x - o.x) > far || Math.abs(a.y - o.y) > far) continue;
      if (unmet(a.x - o.x, a.y - o.y, a.vx - o.vx, a.vy - o.vy, room * room * 1.0001 + 1e-9, A.lookRb)) continue;
      const tie = (a.x - o.x) * o.vy - (a.y - o.y) * o.vx >= 0 ? -1 : 1;
      if (!parting(o, a, room, A.lookRb, A.mostRb, tie)) continue;
      shift(i, MEET.x, MEET.y, (MEET.hard ? A.hardRb : A.acc) * dt);
    }
  }

  const still = A.mostRb >= 0 && A.back * dt >= 0;
  for (let i = 0; i < n; i++) {
    const B = BODIES[i];
    const a = B.p;
    const r = B.r;
    let x = FIX[2 * i];
    let y = FIX[2 * i + 1];
    if (x === 0 && y === 0 && r.sx === 0 && r.sy === 0 && still) {
      // No step aside now or before: what follows would leave him as he is.
      r.sx += x - r.sx;
      r.sy += y - r.sy;
      if (a.y > END_LINE_OPP - 1 && a.vy > 0) a.vy = Math.max(0, a.vy - 8 * dt);
      else if (a.y < END_LINE_OWN + 1 && a.vy < 0) a.vy = Math.min(0, a.vy + 8 * dt);
      continue;
    }
    const l = hypot(x, y);
    if (l > A.mostRb) {
      x *= A.mostRb / l;
      y *= A.mostRb / l;
    }
    let cx = x - r.sx;
    let cy = y - r.sy;
    const c = hypot(cx, cy);
    // Into it briskly, out of it gently.
    const lim = l > 1e-6 ? B.lim : A.back * dt;
    if (c > lim) {
      cx *= lim / c;
      cy *= lim / c;
    }
    r.sx += cx;
    r.sy += cy;
    if (r.sx !== 0 || r.sy !== 0) {
      // His chest stays on the way he means to go.
      if (!a.faceTarget && hypot(a.vx, a.vy) > 0.8 && hypot(a.vx + r.sx, a.vy + r.sy) < 5) {
        a.faceTarget = { x: a.x + a.vx * 3 + r.sx, y: a.y + a.vy * 3 + r.sy };
        r.eyes = true;
      }
      a.vx += r.sx;
      a.vy += r.sy;
      // Both together stay within what legs can do.
      const tx = a.vx - B.vx;
      const ty = a.vy - B.vy;
      const tl = hypot(tx, ty);
      const cap = Math.max(B.lim, A.all * dt);
      if (tl > cap) {
        a.vx = B.vx + (tx * cap) / tl;
        a.vy = B.vy + (ty * cap) / tl;
      }
    }
    // Nobody wanders off the back of an end zone.
    if (a.y > END_LINE_OPP - 1 && a.vy > 0) a.vy = Math.max(0, a.vy - 8 * dt);
    else if (a.y < END_LINE_OWN + 1 && a.vy < 0) a.vy = Math.min(0, a.vy + 8 * dt);
  }
}

// A blocker in a block is moved with the man he has.
function shift(i, x, y, lim) {
  if (x === 0 && y === 0) return;
  const lead = BODIES[i].lead;
  FIX[2 * lead] += x;
  FIX[2 * lead + 1] += y;
  if (lim > BODIES[lead].lim) BODIES[lead].lim = lim;
  if (lead !== i) {
    FIX[2 * i] += x;
    FIX[2 * i + 1] += y;
    if (lim > BODIES[i].lim) BODIES[i].lim = lim;
  }
}
