// The carry of a settled run on the measured body: the back's track out of
// the mesh, his cut at the line, the man who brings him down and everyone
// else (run-block.js). The yards are already rolled; the carry ends on them.

import { clamp, lerp } from "./geom.js";
import { hypot, sin } from "./math.js";
import { FIELD_WIDTH, GOAL_OPP, END_LINE_OPP } from "./field.js";
import { createRng } from "./rng.js";
import { integrate, timeToCover } from "./players.js";
import { startTackle, struggleStep, missed } from "./contact.js";
import { TRACKS, curve, along, carryOutStep } from "./mesh.js";
import { fitRun, resumeFit, moveFit, endFit, shakeOff, release, foeOf, manOf, ease, runTo } from "./run-block.js";

export const CARRY = {
  atLine: [4.5, 5.3], // yd/s crossing the line
  read: 0.5,
  dip: 1.3, // most he eases off while he reads
  burst: 3.6, // yd/s per second once through
  cruise: [[0, 5.0], [4, 5.6], [8, 6.3], [14, 7.3], [25, 8.4], [60, 9.2]],
  meet: [3.0, 3.9], // yd/s as he meets the tackler
  gather: 3.2, // yd/s per second he slows for him
  gain: [0.9, 2.2], // yards after contact
  reach: 1.25,
  longest: 12.5, // seconds a carry may take
  miss: 0.55, // chance of a missed tackle on a run of 10+
  edge: 2.5, // yards kept inside the sideline
  cuts: {
    insideZone: [["bang", 0.5], ["bend", 0.32], ["bounce", 0.18]],
    wideZone: [["bang", 0.4], ["bend", 0.3], ["bounce", 0.3]],
    duo: [["bang", 0.55], ["bend", 0.3], ["bounce", 0.15]],
    power: [["bang", 0.7], ["bend", 0.15], ["bounce", 0.15]],
    counter: [["bang", 0.7], ["bend", 0.15], ["bounce", 0.15]],
    draw: [["bang", 0.5], ["bend", 0.25], ["bounce", 0.25]],
  },
};

const STEP = 1 / 60;
const dist = (a, b) => hypot(a.x - b.x, a.y - b.y);
const inX = (x, e = CARRY.edge) => clamp(x, e, FIELD_WIDTH - e);

function cruiseFor(yards) {
  const C = CARRY.cruise;
  for (let i = 1; i < C.length; i++) if (yards <= C[i][0]) return lerp(C[i - 1][1], C[i][1], clamp((yards - C[i - 1][0]) / (C[i][0] - C[i - 1][0]), 0, 1));
  return C[C.length - 1][1];
}

// Where the run hits and where it ends, in yards toward the run side.
function chooseLane(state, fit, runType, yards, hole, g) {
  const wide = runType === "wideZone";
  const gap = runType === "power" || runType === "counter";
  let cut = g.weighted(CARRY.cuts[runType] || CARRY.cuts.insideZone);
  if (yards <= 0) cut = "bang";
  let h = hole;
  if (gap) h = clamp(fit.edge + 0.3, 2.4, 5.5) + (hole < 2.5 ? -1 : 0);
  if (cut === "bend") h -= wide ? g.range(2.5, 4.5) : g.range(1.3, 2.4);
  else if (cut === "bounce") h += wide ? g.range(2, 3.5) : g.range(1.2, 2.2);
  else h += g.range(-0.4, 0.4);
  const dir = cut === "bend" ? -1 : cut === "bounce" ? 1 : wide ? 0.3 : g.range(-0.4, 0.6);
  return { cut, h, dir };
}

function buildPath(state, fit, rb, runType, side, yards, td, g) {
  const los = state.los;
  const m = state.mesh && state.mesh.path ? state.mesh : null;
  const L = (x) => (x - state.ballX) * side;
  const W = (l, f) => ({ x: inX(state.ballX + l * side), y: los + f });
  const k = state.clock ? state.clock.kind : "gun";
  const T = (TRACKS[m ? m.track : k === "center" ? "center" : "cross"] || TRACKS.center)[runType] || TRACKS.center.insideZone;
  const v0 = hypot(rb.vx, rb.vy);
  const hx = v0 > 0.5 ? rb.vx / v0 : 0;
  const hy = v0 > 0.5 ? rb.vy / v0 : 1;
  const l0 = L(rb.x);
  const f0 = rb.y - los;
  const lane = chooseLane(state, fit, runType, yards, T.cross, g);
  const pts = [{ x: rb.x, y: rb.y }];
  const endF = yards > 0 ? yards : yards === 0 ? -0.5 : yards;
  // Out of the mesh on the line he was on.
  const room = Math.max(0.4, endF - f0);
  const lead = Math.min(0.9, room * 0.3);
  pts.push({ x: rb.x + hx * lead, y: rb.y + hy * lead });
  let end;
  let cutAt = -1;
  if (yards <= 0) {
    // Met in the backfield, somewhere along his track.
    const u = clamp((endF - f0) / Math.max(0.5, -f0), 0, 1);
    let l = lerp(l0, lane.h, u * 0.9);
    const hl = hx * side;
    const way = hl >= -0.2 ? 1 : -1;
    // He needs ground to cover: short of it he bends away along his track.
    const least = Math.max(0, 2.4 - room);
    if ((l - l0) * way < least) l = l0 + way * least;
    end = W(l, endF);
    pts.push(end);
  } else {
    const aimL = lane.cut === "bend" ? Math.max(T.aim, lane.h + 0.8) : lane.cut === "bounce" ? Math.min(T.aim, lane.h - 1) : lerp(T.aim, lane.h, 0.4);
    if (f0 < -3.2) {
      pts.push(W(aimL, -2));
      if (lane.cut !== "bang") cutAt = pts.length - 1;
    }
    pts.push(W(lane.h, 0));
    const far = td ? yards + 3 : yards;
    const drift = lane.dir * clamp(far * 0.35, 0, 9);
    if (far > 12) {
      // A second cut in the open field.
      const f1 = g.range(5, 8);
      const l1 = lane.h + lane.dir * f1 * 0.4;
      pts.push(W(l1, f1));
      lane.second = pts.length - 1;
      const turn = (g.chance(0.5) ? 1 : -1) * g.range(2, 6);
      const l2 = l1 + turn + (runType === "wideZone" && lane.cut === "bounce" ? 4 : 0);
      if (far > 35) pts.push(W(l2, f1 + 14));
      end = W(l2 + (far > 35 ? g.range(-3, 5) : 0), far);
    } else end = W(lane.h + drift, far);
    pts.push(end);
  }
  // Drop points too close together to bend through.
  const keep = [pts[0]];
  const idx = [0];
  for (let i = 1; i < pts.length; i++) {
    const last = i === pts.length - 1;
    if (!last && (dist(pts[i], keep[keep.length - 1]) < 0.7 || dist(pts[i], end) < 0.9)) continue;
    if (last && keep.length > 1 && dist(pts[i], keep[keep.length - 1]) < 0.5) {
      keep.pop();
      idx.pop();
    }
    keep.push(pts[i]);
    idx.push(i);
  }
  const per = 24;
  const raw = curve(keep, [hx, hy], yards > 6 ? [0, 1] : null, per);
  const P = even(raw, 0.25);
  const sOf = (i) => {
    const j = idx.indexOf(i);
    return i < 0 || j < 0 ? -1 : (raw.ss[j * per] / (raw.len || 1)) * P.len;
  };
  let sLine = -1;
  for (let i = 1; i < P.ys.length; i++) if (P.ys[i] >= los) {
    sLine = P.ss[i];
    break;
  }
  return { P, end, lane, sLine, sCut: sOf(cutAt), sCut2: sOf(lane.second ?? -1), line: m ? m.line : state.t + 1.3 };
}

// The same path in even steps with its corners rounded off.
function even(P, h) {
  const n = Math.max(2, Math.ceil(P.len / h));
  let xs = [];
  let ys = [];
  const o = {};
  for (let i = 0; i <= n; i++) {
    along(P, (P.len * i) / n, o);
    xs.push(o.x);
    ys.push(o.y);
  }
  for (let pass = 0; pass < 6; pass++) {
    const nx = xs.slice();
    const ny = ys.slice();
    for (let i = 1; i < n; i++) {
      nx[i] = (xs[i - 1] + 2 * xs[i] + xs[i + 1]) / 4;
      ny[i] = (ys[i - 1] + 2 * ys[i] + ys[i + 1]) / 4;
    }
    xs = nx;
    ys = ny;
  }
  const ss = [0];
  for (let i = 1; i <= n; i++) ss.push(ss[i - 1] + hypot(xs[i] - xs[i - 1], ys[i] - ys[i - 1]));
  return { xs, ys, ss, len: ss[n] };
}

const smooth = (u) => u * u * (3 - 2 * u);

// The carry's timetable: distance along the path and speed at each step.
// Speed only ever changes at a runner's rate.
function schedule(state, R, v0, yards, td, g, slow = 1) {
  const C = CARRY;
  const { P } = R;
  let cruise = cruiseFor(yards) * g.range(0.95, 1.05);
  const vMeet = g.range(C.meet[0], C.meet[1]);
  let gain = td ? 0 : clamp(g.range(C.gain[0], C.gain[1]) * (yards > 8 ? 1.2 : 1), 0.3, Math.max(0.3, P.len * 0.35));
  // A short gain is met at the line or just past it.
  if (!td && R.sLine > 0) gain = Math.min(gain, Math.max(0.5, P.len - R.sLine + 0.3));
  const sEnd = Math.max(0.2, P.len - gain);
  const vLine = g.range(C.atLine[0], C.atLine[1]) + (yards > 10 ? 0.5 : 0);
  const pre = R.sLine > 0.5 ? Math.min(R.sLine, sEnd) : sEnd;
  const want = Math.max(0.3, (R.line - state.t) * (R.sLine > 0.5 ? pre / R.sLine : 0.8)) * slow;
  // The pace he reads at, so as to reach the line about on time.
  const vRead = clamp(2 * (pre / want) - (v0 + vLine) / 2 - C.read, Math.max(2.8, v0 - C.dip), v0 + 1) / slow;
  const left = sEnd - pre;
  const budget = C.longest - want;
  if (left / cruise > budget * 0.85) cruise = Math.max(cruise, left / (budget * 0.85));
  const burst = C.burst * (cruise > 9 ? 1.6 : 1);
  const ss = [0];
  const vs = [v0];
  let s = 0;
  let v = Math.max(v0, 1);
  let tLine = -1;
  for (let i = 0; i < 60 * 14 && s < sEnd - 1e-6; i++) {
    let w;
    let up = burst;
    if (s < pre) {
      // Press, read, then go.
      const u = s / pre;
      w = u < 0.55 ? vRead : lerp(vRead, vLine, smooth(clamp((u - 0.55) / 0.4, 0, 1)));
      if (R.sLine < 0) w = Math.max(vRead, Math.min(v0, 4.2));
      up = C.burst;
    } else {
      w = cruise;
      if (R.sCut2 > 0 && Math.abs(s - R.sCut2) < 1.5) w = cruise * 0.9;
    }
    if (!td) w = Math.min(w, Math.sqrt(vMeet * vMeet + 2 * C.gather * Math.max(0, sEnd - s)));
    const down = i * STEP < 0.25 ? 2.2 : C.gather * 1.3;
    v = w > v ? Math.min(w, v + up * STEP) : Math.max(w, v - down * STEP);
    s = Math.min(sEnd, s + v * STEP);
    if (tLine < 0 && R.sLine >= 0 && s >= R.sLine) tLine = (i + 1) * STEP;
    ss.push(s);
    vs.push(v);
  }
  return { ss, vs, tLine, gain: P.len - s, vMeet: v };
}

export function createCarry(state, run) {
  const rb = state.byRole.rb;
  const runType = run.runType || "insideZone";
  const side = run.side || 1;
  const yards = run.yards ?? run.roll.yards;
  const td = state.los + yards >= GOAL_OPP;
  const g = createRng(`${state.setup.seed ?? 1}:${state.setup.throwSeed ?? 0}:carry:${yards}`);
  if (state.runFit) resumeFit(state);
  else {
    if (!state.blocks) state.blocks = [];
    for (const b of state.blocks) if (b.t1 === null) b.t1 = state.t;
    fitRun(state, runType, side);
    for (const r of state.offense) if (r.breaks) for (const b of r.breaks) if (b.off == null && b.doneT > state.t) b.off = state.t;
  }
  if (!state.moves) state.moves = [];
  if (!state.misses) state.misses = [];
  if (!state.breakdowns) state.breakdowns = [];
  const fit = state.runFit;
  fit.live = true;
  fit.lean = clamp((yards - 4) * 0.08, -0.6, 0.5);

  state.phase = "yac";
  state.carrier = rb.id;
  state.ball = { ...state.ball, state: "carried" };
  state.yacStart = state.t;
  rb.status = "run";
  rb.faceTarget = null;

  const R = buildPath(state, fit, rb, runType, side, yards, td, g);
  const K = schedule(state, R, hypot(rb.vx, rb.vy), yards, td, g);
  const N = K.ss.length - 1;
  const tEnd = N * STEP;
  const timeAt = (s) => {
    for (let i = 0; i <= N; i++) if (K.ss[i] >= s) return i * STEP;
    return tEnd;
  };
  const buf = { x: 0, y: 0, hx: 0, hy: 1 };
  const at = (t, out = buf) => {
    const f = clamp(t / STEP, 0, N);
    const i = Math.min(N - 1, Math.floor(f));
    if (N < 1) return along(R.P, 0, out);
    return along(R.P, lerp(K.ss[i], K.ss[i + 1], f - i), out);
  };
  const meet = at(tEnd, {});
  const spot = { x: R.end.x, y: Math.min(R.end.y, END_LINE_OPP - 1) };

  // Cuts, known ahead.
  const cutMove = (s) => {
    if (s < 0) return;
    const a = along(R.P, Math.max(0, s - 1.2), {});
    const b = along(R.P, Math.min(R.P.len, s + 1.5), {});
    const turn = a.hx * b.hy - a.hy * b.hx;
    if (Math.abs(turn) < 0.25) return;
    const t = state.t + timeAt(s);
    state.moves.push({ id: rb.id, kind: "cut", side: turn > 0 ? 1 : -1, t0: Math.max(state.t, t - 0.2), t1: t + 0.3 });
  };
  cutMove(R.sCut);
  cutMove(R.sCut2);

  // Who makes the tackle.
  const eta = (q, c) => timeToCover(q.attrs, Math.max(0, ((q.vx * (c.x - q.x) + q.vy * (c.y - q.y)) / (dist(q, c) || 1))), dist(q, c), q.attrs.speed * 0.85);
  const cost = (d, c, t, depth) => {
    const q = state.byId[d.id];
    const need = eta(q, c) + (d.by.length ? 0.35 : 0) + (q.down > 0 ? q.down : 0);
    let w = Math.max(0, need - t + 0.15) * 15 + Math.max(0, t - need) * 0.25;
    const want = depth < 1 ? 0 : depth < 9 ? 1 : 2;
    w += Math.abs(d.lvl - want) * (depth < 1 ? 0.9 : 1.3);
    if (d.by.length) w += 0.5;
    if (q.y < c.y - 2) w += 1.5;
    if (d.id === state.conflictId && !state.rpoBite) w += 3;
    return w + g.range(0, 0.5);
  };
  const pick = (c, t, depth, skip) => {
    let best = null;
    let bw = Infinity;
    for (const d of fit.foes) {
      if (d.id === skip) continue;
      const w = cost(d, c, t, depth);
      if (w < bw) {
        bw = w;
        best = d;
      }
    }
    return best;
  };
  const hunter = td ? null : pick(meet, tEnd, yards, null);
  let misser = null;
  let tMiss = 0;
  let missAt = null;
  if (yards >= 10 && K.tLine >= 0 && g.chance(CARRY.miss + (yards > 20 ? 0.3 : 0))) {
    const s = R.sLine + g.range(3, Math.min(10, yards - 5));
    tMiss = timeAt(s);
    missAt = at(tMiss, {});
    const d = pick(missAt, tMiss, 5, hunter && hunter.id);
    if (d && eta(state.byId[d.id], missAt) < tMiss) misser = d;
  }
  if (hunter) {
    for (const id of hunter.by) {
      const m = manOf(fit, id);
      m.cake = 0;
      m.leave = 0;
      if (m.next) m.next = null;
      const q = state.byId[hunter.id];
      const need = eta(q, meet);
      m.until = Math.max(0.05, state.t - m.since + clamp(tEnd - need - 0.5, 0.05, 1.2));
      if (q.rush) {
        q.rush.shedAt = m.since + m.until;
        q.rush.winSide = Math.sign(meet.x - q.x) || side;
      }
    }
    if (hunter.by.length > 1) shakeOff(state, hunter.id);
    for (const m of fit.men) {
      if (m.next === hunter.id) m.next = null;
      if (m.on === hunter.id && m.rec < 0 && (hunter.lvl > 0 || tEnd < 1.6)) m.on = null;
    }
  }
  if (misser) shakeOff(state, misser.id);

  // The side of the carrier the tackler comes from.
  let from = { x: 0, y: 1 };
  if (hunter) {
    const q = state.byId[hunter.id];
    let fx = q.x - meet.x;
    let fy = q.y - meet.y;
    const l = hypot(fx, fy) || 1;
    fx /= l;
    fy /= l;
    // Mostly from in front or the side.
    fx = fx * 0.7 + meet.hx * 0.5;
    fy = fy * 0.7 + meet.hy * 0.5;
    const k = hypot(fx, fy) || 1;
    from = { x: fx / k, y: fy / k };
  }

  const film = { t: 0, idx: 0, done: false, tackler: hunter ? hunter.id : null, arrivedT: null };
  const view = { rb, t: 0, end: tEnd, left: tEnd, at, tackler: film.tackler, misser: misser ? misser.id : null, spot };

  // Brings a defender to a point beside the carrier's path at time `when`.
  const arrive = (q, c, when, ox, oy, dt) => {
    const rem = when - view.t;
    const tx = c.x + ox * 0.75;
    const ty = c.y + oy * 0.75;
    const d = hypot(tx - q.x, ty - q.y);
    const top = q.attrs.speed * 0.95;
    if (rem <= 0.05) {
      q.faceTarget = null;
      runTo(q, rb.x, rb.y, top, dt, top, 0, 0, 14);
      return true;
    }
    const need = d / rem;
    // Until he has to go he plays his fit.
    if (rem > 1.6 && need < 3.2 && !q.hunting) return false;
    q.hunting = true;
    if (rem < 0.7) {
      // Close on the carrier himself.
      const w = clamp(rem / 0.7, 0, 1);
      const ax = lerp(rb.x + ox * 0.6, tx, w);
      const ay = lerp(rb.y + oy * 0.6, ty, w);
      const e = hypot(ax - q.x, ay - q.y) || 1e-3;
      const v = Math.min(top, e / Math.max(rem, 0.12));
      if (q.gathering == null && dist(q, rb) < 6) {
        q.gathering = state.breakdowns.length;
        state.breakdowns.push({ id: q.id, t0: state.t, t1: state.t + 0.3 });
      }
      if (q.gathering != null) state.breakdowns[q.gathering].t1 = Math.max(state.breakdowns[q.gathering].t1, state.t);
      q.faceTarget = v < 5 ? { x: rb.x, y: rb.y } : null;
      ease(q, ((ax - q.x) / e) * v, ((ay - q.y) / e) * v, dt, 12);
      return true;
    }
    // With time to spare he sets up a little beyond the spot and comes down.
    const spare = clamp((rem - d / 6) / 1.5, 0, 1);
    const sx = tx + ox * 2.5 * spare;
    const sy = ty + oy * 2.5 * spare;
    const v = clamp(need * 1.25 + 0.8, 2.5, top);
    q.faceTarget = v < 3.5 ? { x: rb.x, y: rb.y } : null;
    runTo(q, sx, sy, v, dt, Math.min(v, 2), 0, 0, 9);
    return true;
  };
  view.hunt = (q, d, dt) => arrive(q, meet, tEnd, from.x, from.y, dt);
  let missSide = 1;
  if (misser) {
    const q = state.byId[misser.id];
    missSide = (q.x - missAt.x) * missAt.hy - (q.y - missAt.y) * missAt.hx > 0 ? 1 : -1;
  }
  view.miss = (q, d, dt) => arrive(q, missAt, tMiss, missAt.hy * missSide * 1.3, -missAt.hx * missSide * 1.3, dt);
  for (const q of state.defense) q.hunting = false;

  const finish = () => {
    film.done = true;
    state.phase = "dead";
    endFit(state);
    return true;
  };

  const tackle = (q) => {
    const d = foeOf(fit, q.id);
    if (d && d.by.length) shakeOff(state, q.id);
    film.tackler = q.id;
    film.arrivedT = film.t;
    const v = hypot(rb.vx, rb.vy);
    const T = startTackle(state, rb, q, true);
    T.spot = { x: spot.x, y: spot.y };
    // Carry his speed into the struggle.
    const gone = dist(rb, spot);
    const dur = clamp((2 * gone) / Math.max(2, v), 0.4, 1.25);
    T.t1 = T.t0 + dur;
    T.fallT = T.t0 + Math.max(0.1, dur - 0.35);
    if (q.gathering != null) state.breakdowns[q.gathering].t1 = state.t;
  };

  let clock = 0;
  let held = 0;
  let rate = 1;
  film.step = (dt) => {
    if (film.done) return true;
    film.t += dt;
    state.t += dt;
    if (state.struggle) {
      const over = struggleStep(state, dt);
      for (const p of state.offense) {
        if (p === rb) continue;
        if (p === state.qb) {
          if (!carryOutStep(state, dt)) p.faceTarget = { x: rb.x, y: rb.y };
          continue;
        }
        const m = manOf(fit, p.id);
        if (m && m.rec >= 0) {
          const q = state.byId[m.on];
          if (dist(p, q) > 1.8) release(state, m, foeOf(fit, m.on));
          else runTo(p, q.x + m.ox * m.gap, q.y + m.oy * m.gap, 3, dt, 0, q.vx, q.vy, 10);
        } else if (p.down > 0) p.down = Math.max(0, p.down - dt);
      }
      for (const p of state.offense) integrate(p, dt);
      for (const p of state.defense) integrate(p, dt);
      return over ? finish() : false;
    }

    // The carrier keeps to his timetable, gathering if his man is late.
    const q = hunter ? state.byId[view.tackler] : null;
    let slowTo = 1;
    if (q && tEnd - clock < 0.8 && held < 1.5) {
      const gap = dist(q, rb);
      const can = Math.max(0, tEnd - clock) * 6.5 + 1.2;
      if (gap > can) slowTo = 0.5;
    }
    rate += clamp(slowTo - rate, -1.2 * dt, 1.2 * dt);
    if (rate < 0.95) held += dt;
    clock = Math.min(tEnd, clock + dt * rate);
    const c = at(clock, {});
    if (clock < tEnd || td) {
      rb.vx = (c.x - rb.x) / dt;
      rb.vy = (c.y - rb.y) / dt;
    } else {
      // Held up at the spot.
      held += dt;
      const e = dist(rb, spot);
      const v = Math.min(1.2, e * 1.5);
      ease(rb, ((spot.x - rb.x) / (e || 1)) * v, ((spot.y - rb.y) / (e || 1)) * v, dt, 8);
    }
    if (rb.kin) {
      rb.kin.want = hypot(rb.vx, rb.vy);
      rb.kin.asked = true;
    }
    if (K.tLine >= 0 && clock >= K.tLine) film.idx = 1;
    view.t = clock;
    view.left = tEnd - clock;

    if (view.misser && clock >= tMiss) {
      const o = state.byId[view.misser];
      if (dist(o, rb) < 1.8) missed(state, rb, o);
      view.misser = null;
    }
    moveFit(state, dt, view);
    if (!carryOutStep(state, dt)) {
      const qb = state.qb;
      const C = state.carryOut;
      if (C && !C.shape && state.t < C.t1) {
        qb.faceTarget = null;
        runTo(qb, C.x, C.y, 4, dt);
      } else {
        qb.faceTarget = { x: rb.x, y: rb.y };
        ease(qb, 0, 0, dt, 5);
      }
    }
    for (const p of state.offense) integrate(p, dt);
    for (const p of state.defense) integrate(p, dt);

    if (td) {
      if (clock >= tEnd || rb.y >= GOAL_OPP + 2.5 || film.t > 14) return finish();
      return false;
    }
    if (q) {
      const gap = dist(q, rb);
      if ((clock >= tEnd - 1e-6 && gap < CARRY.reach) || (tEnd - clock < 0.25 && gap < 0.85)) tackle(q);
      else if (clock >= tEnd - 1e-6) {
        // Someone else is there first.
        let by = null;
        for (const o of state.defense) if (!(o.down > 0) && dist(o, rb) < 1.1 && held > 0.3) by = o;
        if (by) tackle(by);
        else if ((gap < 1.7 && held > 0.6) || held > 3) tackle(q);
      }
    } else if (clock >= tEnd) return finish();
    if (film.t > 14 && !state.struggle) {
      rb.x = spot.x;
      rb.y = spot.y;
      return finish();
    }
    return false;
  };
  return film;
}
