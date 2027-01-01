// The carry of a settled run on the measured body: the back's track out of
// the mesh, his cut at the line, the man who brings him down and everyone
// else (run-block.js). The yards are already rolled; the carry ends on them.

import { clamp, lerp, angleDiff } from "./geom.js";
import { hypot, sin, cos, atan2 } from "./math.js";
import { FIELD_WIDTH, GOAL_OPP, END_LINE_OPP } from "./field.js";
import { createRng } from "./rng.js";
import { integrate, timeToCover } from "./players.js";
import { startTackle, struggleStep, missed } from "./contact.js";
import { TRACKS, curve, along, carryOutStep } from "./mesh.js";
import { fitRun, resumeFit, moveFit, endFit, shakeOff, release, foeOf, manOf, ease, runTo } from "./run-block.js";

export const CARRY = {
  atLine: [4.9, 5.8], // yd/s crossing the line
  atLineLong: 0.1, // more of it for each yard the run gains past 3
  dip: 1.1, // most he eases off while he reads
  press: 1.5, // most he adds to his pace before the line
  burst: 4.8, // yd/s per second once through
  ease: 2.6, // yd/s per second he settles into his read
  cruise: [[0, 5.8], [4, 6.5], [8, 7.1], [14, 7.9], [25, 8.7], [60, 9.2]],
  meet: [3.8, 4.8], // yd/s as he meets the tackler
  gather: 5, // yd/s per second he slows for him
  gain: [1.0, 3.0], // yards after contact
  fall: [0.85, 1.2], // seconds from contact to the ground
  reach: 1.15,
  closing: [3, 4.2], // yd/s the tackler closes at
  longest: 12, // seconds a carry may take before contact
  miss: 0.5, // chance of a missed tackle on a run of 10+
  edge: 2.5, // yards kept inside the sideline
  bend: 0.75, // radians a yard he turns behind the line
  cut: 1.1, // and in a cut
  open: 0.3, // and in the open field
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
const smooth = (u) => u * u * (3 - 2 * u);

function cruiseFor(yards) {
  const C = CARRY.cruise;
  for (let i = 1; i < C.length; i++) if (yards <= C[i][0]) return lerp(C[i - 1][1], C[i][1], clamp((yards - C[i - 1][0]) / (C[i][0] - C[i - 1][0]), 0, 1));
  return C[C.length - 1][1];
}

// Where the run hits and where it ends, in yards toward the run side.
function chooseLane(fit, runType, yards, T, g) {
  const wide = runType === "wideZone";
  const gap = runType === "power" || runType === "counter";
  let cut = g.weighted(CARRY.cuts[runType] || CARRY.cuts.insideZone);
  if (yards <= 0) cut = "bang";
  let h = T.cross;
  // A gap run hits off the last man on the line, inside the kick-out.
  if (gap && T.cross > 2.5) h = lerp(T.cross, clamp(fit.edge + 0.6, 2.6, 5.5), 0.6);
  let aim = T.aim + (h - T.cross) * 0.6;
  if (cut === "bend") {
    aim = Math.max(aim, h) + (wide ? 0.3 : 0.5);
    h = aim - (wide ? g.range(2, 3.2) : g.range(1.2, 2));
  } else if (cut === "bounce") {
    aim = Math.min(aim, h);
    h = aim + (wide ? g.range(2.2, 3.4) : g.range(1.3, 2.2));
  } else h += g.range(-0.4, 0.4);
  const dir = cut === "bend" ? -g.range(0.5, 1) : cut === "bounce" ? g.range(0.5, 1) : wide ? 0.4 : g.range(-0.4, 0.6);
  return { cut, h, aim, dir };
}

function buildPath(state, fit, rb, runType, side, yards, td, g) {
  const C = CARRY;
  const los = state.los;
  const m = state.mesh && state.mesh.path ? state.mesh : null;
  const L = (x) => (x - state.ballX) * side;
  const X = (l) => inX(state.ballX + l * side);
  const k = state.clock ? state.clock.kind : "gun";
  const beside = Math.abs(rb.x - state.qb.x) > 0.5 && Math.abs(rb.y - state.qb.y) < 1.6;
  const table = m ? m.track : k === "center" ? "center" : k === "pistol" ? "pistol" : beside && (rb.x - state.qb.x) * side > 0 && rb.vx * side < 0 ? "same" : "cross";
  const T = (TRACKS[table] || TRACKS.center)[runType] || TRACKS.center.insideZone;
  const v0 = hypot(rb.vx, rb.vy);
  const l0 = L(rb.x);
  const f0 = rb.y - los;
  const lane = chooseLane(fit, runType, yards, T, g);
  const endY = los + (yards > 0 ? (td ? yards + 3 : yards) : yards === 0 ? -0.5 : yards);
  const room = endY - rb.y;
  let head = atan2(rb.vy, rb.vx);
  const toward = atan2(Math.max(1, -2 - f0), X(lane.aim) - rb.x);
  if (v0 < 0.6) head = toward;
  const legs = [];
  const leg = (x, y, bend, near = 0.9, cut = false) => legs.push({ x, y, bend, near, cut });

  if (room < 1.5) {
    // Hardly any ground ahead: he works sideways along his track.
    let way = Math.abs(cos(head)) > 0.3 ? Math.sign(cos(head)) : side;
    if (Math.abs(cos(head)) <= 0.3 && Math.abs(state.qb.x - rb.x) > 0.3) way = Math.sign(rb.x - state.qb.x);
    const wide = clamp(3.2 - room, 1.8, 4);
    if (rb.x + way * wide < C.edge || rb.x + way * wide > FIELD_WIDTH - C.edge) way = -way;
    const e = { x: rb.x + way * wide, y: endY };
    return finishPath(state, m, T, lane, curve([{ x: rb.x, y: rb.y }, e], [cos(head), sin(head)], [way, 0], 24), []);
  }

  if (yards <= 0) {
    // Met in the backfield, somewhere along his track.
    const u = clamp(room / Math.max(0.5, -f0), 0, 1);
    let l = lerp(l0, lane.h, u);
    const hl = cos(head) * side;
    const way = hl >= -0.2 ? 1 : -1;
    const least = Math.max(0, 3 - room);
    if ((l - l0) * way < least) l = l0 + way * least;
    const ex = X(l);
    leg(ex + (ex - rb.x) * 0.5, endY + room * 0.5, C.bend);
  } else {
    const cutY = los - (lane.cut === "bang" ? 2 : 2.3);
    if (cutY - rb.y > 1) {
      // No sharper a turn out of the mesh than a man can make.
      const ax = X(lane.aim);
      leg(ax, cutY, C.bend, 0.8);
    }
    const from = legs.length ? legs[0] : rb;
    const hx = clamp(X(lane.h), from.x - 3.2, from.x + 3.2);
    const far = endY - los;
    const drift = lane.dir * clamp(far * 0.3, 0, 8);
    const bend = lane.cut === "bang" ? C.bend : C.cut;
    if (far > 2.5) leg(hx, los + 0.3, bend, 1, lane.cut !== "bang");
    else leg(hx + (hx - from.x) * (2 / Math.max(1, los - from.y)), los + 2, bend, 1, lane.cut !== "bang");
    if (far > 13) {
      // A second cut in the open field.
      const f1 = g.range(5, 8);
      const x1 = inX(hx + side * lane.dir * f1 * 0.35);
      leg(x1, los + f1, C.bend * 0.7, 1.2);
      let turn = (g.chance(0.5) ? 1 : -1) * g.range(2.5, 6);
      if (runType === "wideZone" && lane.cut === "bounce") turn = side * g.range(4, 8);
      let x2 = x1 + turn;
      if (x2 < C.edge + 2 || x2 > FIELD_WIDTH - C.edge - 2) x2 = x1 - turn;
      const f2 = f1 + Math.min(14, far - f1 + 3);
      leg(inX(x2), los + f2, C.cut * 0.6, 1.5, true);
      const x3 = inX(x2 + g.range(-3, 5));
      leg(x3, Math.max(endY, los + f2) + 8, C.open);
    } else if (far > 2.5) {
      const run = Math.max(far, 4) + 3;
      leg(inX(hx + side * drift * (run / Math.max(far, 1)) * 0.8), los + run, C.bend * 0.7);
    }
  }
  const { P, marks } = drive(rb.x, rb.y, head, legs, endY, state.qb);
  return finishPath(state, m, T, lane, P, marks);
}

function finishPath(state, m, T, lane, P, marks) {
  let sLine = -1;
  for (let i = 1; i < P.ys.length; i++) if (P.ys[i] >= state.los) {
    sLine = P.ss[i];
    break;
  }
  const n = P.xs.length - 1;
  const line = m ? m.line : Math.max(T.line - 0.1, state.t + 1.1);
  return { P, end: { x: P.xs[n], y: P.ys[n] }, lane, sLine, cuts: marks, line };
}

// Runs a point through the legs, turning no tighter than each allows, until
// it reaches endY.
function drive(x, y, a, legs, endY, qb) {
  const h = 0.1;
  const xs = [x];
  const ys = [y];
  const ss = [0];
  const marks = [];
  let i = 0;
  let w = 0;
  let s = 0;
  const most = (endY - y) * 1.8 + 12;
  while (s < most) {
    let G = legs[i];
    while (i < legs.length - 1 && (y > G.y - 0.3 || hypot(G.x - x, G.y - y) < G.near)) {
      G = legs[++i];
      if (G.cut) marks.push(s + 0.4);
    }
    let want = atan2(Math.max(0.25, G.y - y), G.x - x);
    // Round the quarterback if he stands in the way.
    const qx = qb.x - x;
    const qy = qb.y - y;
    const qd = hypot(qx, qy);
    if (qd < 2.5 && qd > 1e-3) {
      const qa = atan2(qy, qx);
      const off = angleDiff(qa, want);
      const clear = Math.min(1.3, 0.95 / qd);
      if (Math.abs(off) < clear) want = qa + (off >= 0 ? clear : -clear);
    }
    // Keep inside the sidelines.
    const edge = Math.min(x, FIELD_WIDTH - x);
    if (edge < CARRY.edge + 2 && cos(want) * (x < FIELD_WIDTH / 2 ? -1 : 1) > 0) want += angleDiff(want, Math.PI / 2) * clamp((CARRY.edge + 2 - edge) / 2, 0, 1);
    // Never flatter than a shallow angle upfield.
    const flat = clamp(0.15 + (endY - y) * 0.1, 0.2, 0.35);
    want = clamp(Math.PI / 2 + angleDiff(Math.PI / 2, want), flat, Math.PI - flat);
    const err = angleDiff(a, want);
    const most2 = Math.abs(err) > 1.4 ? Math.max(G.bend, 1.3) : G.bend;
    const ask = clamp(err * 1.5, -most2, most2);
    w += clamp(ask - w, -3 * h, 3 * h);
    a += w * h;
    const nx = x + cos(a) * h;
    const ny = y + sin(a) * h;
    if (ny >= endY) {
      const u = (endY - y) / (ny - y);
      xs.push(x + (nx - x) * u);
      ys.push(endY);
      ss.push(s + h * u);
      return { P: { xs, ys, ss, len: s + h * u }, marks };
    }
    x = nx;
    y = ny;
    s += h;
    xs.push(x);
    ys.push(y);
    ss.push(s);
  }
  const n = xs.length - 1;
  ss.push(ss[n] + (endY - y));
  xs.push(x);
  ys.push(endY);
  return { P: { xs, ys, ss, len: ss[n + 1] }, marks };
}

// The carry's timetable: distance along the path and speed at each step.
// Speed only ever changes at a runner's rate.
function schedule(state, R, v0, yards, td, g) {
  const C = CARRY;
  const { P } = R;
  let cruise = cruiseFor(yards) * g.range(0.94, 1.06);
  let vMeet = g.range(C.meet[0], C.meet[1]) + (yards > 10 ? 0.4 : 0);
  if (yards <= 0) vMeet = Math.min(vMeet, Math.max(3.2, v0));
  // Ground after contact that he covers slowing evenly from that speed.
  let gain = td ? 0 : Math.min(clamp((vMeet * g.range(C.fall[0], C.fall[1])) / 2, C.gain[0], C.gain[1]), Math.max(0.3, P.len * 0.45));
  // A short gain is met at the line or just past it.
  if (!td && R.sLine > 0) gain = Math.min(gain, Math.max(1.3, P.len - R.sLine + 0.4));
  vMeet = Math.min(vMeet, Math.max(2.4, (2 * gain) / 0.6));
  const sEnd = Math.max(0.2, P.len - gain);
  const vLine = g.range(C.atLine[0], C.atLine[1]) + clamp((yards - 3) * C.atLineLong, -0.3, 1.2);
  const through = R.sLine > 0.5 && R.sLine < sEnd;
  const pre = through ? R.sLine : sEnd;
  const want = clamp(R.line - state.t, 0.6, 2.4) + g.range(-0.12, 0.15);
  const left = Math.max(0, sEnd - pre);
  const budget = (C.longest - want) * 0.85;
  if (left / cruise > budget) cruise = Math.max(cruise, Math.min(10, left / budget));
  const burst = C.burst * (cruise > 9 ? 1.5 : 1);
  const start = Math.max(v0, 0.5);
  const pace = Math.max(start, 3.6);

  const run = (vRead, keep) => {
    const ss = [0];
    const vs = [start];
    let s = 0;
    let v = start;
    let tLine = -1;
    for (let i = 0; i < 60 * 13.5 && s < sEnd - 1e-6; i++) {
      let w;
      let up = burst;
      if (s < pre) {
        // Press, read, then go.
        const u = s / pre;
        w = through ? (u < 0.4 ? vRead : lerp(vRead, vLine, smooth(clamp((u - 0.4) / 0.4, 0, 1)))) : Math.max(vRead, pace);
        up = start < 2.5 ? 6 : C.burst;
      } else {
        w = Math.max(cruise, vLine);
        for (const c of R.cuts) if (c > pre && Math.abs(s - c) < 1.5) w *= 0.92;
      }
      if (!td) w = Math.min(w, Math.sqrt(vMeet * vMeet + 2 * C.gather * Math.max(0, sEnd - s)));
      const down = s < pre * 0.6 && sEnd - s > 3 ? C.ease : C.gather * 1.2;
      v = w > v ? Math.min(w, v + up * STEP) : Math.max(w, v - down * STEP);
      s = Math.min(td ? sEnd : P.len, s + v * STEP);
      if (tLine < 0 && R.sLine >= 0 && s >= R.sLine) {
        tLine = (i + 1) * STEP;
        if (!keep) return tLine;
      }
      if (keep) {
        ss.push(s);
        vs.push(v);
      }
    }
    if (!keep) return 99;
    return { ss, vs, tLine, gain: P.len - s, vMeet: v };
  };
  // The pace he reads at, so as to reach the line about on time.
  let lo = Math.max(3.4, pace - C.dip);
  let hi = pace + C.press;
  if (through) {
    for (let i = 0; i < 7; i++) {
      const mid = (lo + hi) / 2;
      if (run(mid, false) > want) lo = mid;
      else hi = mid;
    }
  }
  return run((lo + hi) / 2, true);
}

export function createCarry(state, run) {
  const rb = state.byRole.rb;
  const runType = run.runType || "insideZone";
  const side = run.side || 1;
  const yards = run.yards ?? run.roll.yards;
  const td = state.los + yards >= GOAL_OPP - 1e-9;
  const g = createRng(`${state.setup.seed ?? 1}:${state.setup.throwSeed ?? 0}:carry:${yards}`);
  if (!state.blocks) state.blocks = [];
  if (state.runFit) resumeFit(state);
  else {
    for (const b of state.blocks) if (b.t1 === null) b.t1 = state.t;
    fitRun(state, runType, side);
    for (const r of state.offense) {
      if (r.breaks) for (const b of r.breaks) if (b.off == null && b.doneT > state.t) b.off = state.t;
      if (r.screenBlock) r.screenBlock.engaged = null;
    }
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
  const sAt = (t) => {
    const f = clamp(t / STEP, 0, N);
    const i = Math.min(N - 1, Math.floor(f));
    return N < 1 ? 0 : lerp(K.ss[i], K.ss[i + 1], f - i);
  };
  const at = (t, out = buf) => along(R.P, sAt(t), out);
  const meet = at(tEnd, {});
  const spot = { x: R.end.x, y: Math.min(R.end.y, END_LINE_OPP - 1) };

  // Cuts, known ahead.
  for (const s of R.cuts) {
    if (s > K.ss[N] - 0.5) continue;
    const a = along(R.P, Math.max(0, s - 1.2), {});
    const b = along(R.P, Math.min(R.P.len, s + 1.5), {});
    const turn = a.hx * b.hy - a.hy * b.hx;
    if (Math.abs(turn) < 0.3) continue;
    const t = state.t + timeAt(s);
    state.moves.push({ id: rb.id, kind: "cut", side: turn > 0 ? 1 : -1, t0: Math.max(state.t, t - 0.2), t1: t + 0.3 });
  }

  // Who makes the tackle.
  const eta = (q, c) => {
    const d = dist(q, c) || 1;
    return timeToCover(q.attrs, Math.max(0, (q.vx * (c.x - q.x) + q.vy * (c.y - q.y)) / d), d, q.attrs.speed * 0.85) + (q.down > 0 ? q.down : 0);
  };
  const left = (d) => {
    const ai = state.byId[d.id].ai;
    return !!ai && (ai.optionRead === "crash" || (d.id === state.conflictId && !state.rpoBite));
  };
  const cost = (d, c, t, depth) => {
    const q = state.byId[d.id];
    const need = eta(q, c) + (d.by.length ? 0.3 : 0);
    let w = Math.max(0, need - t + 0.25) * 15 + Math.max(0, t - need) * 0.3;
    const want = depth < 1 ? 0 : depth < 9 ? 1 : 2;
    w += Math.abs(d.lvl - want) * (depth < 1 ? 0.9 : 1.3);
    if (d.by.length) w += 0.4 + 0.4 * d.by.length;
    if ((q.x - c.x) * c.hx + (q.y - c.y) * c.hy < -1.5) w += 1.5;
    if (left(d)) w += 4;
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
    tMiss = timeAt(R.sLine + g.range(3, Math.min(10, yards - 5)));
    missAt = at(tMiss, {});
    const d = pick(missAt, tMiss, 5, hunter && hunter.id);
    if (d && eta(state.byId[d.id], missAt) < tMiss) misser = d;
  }
  if (hunter) {
    const q = state.byId[hunter.id];
    if (hunter.by.length > 1) shakeOff(state, hunter.id);
    for (const id of hunter.by) {
      const m = manOf(fit, id);
      m.cake = 0;
      m.leave = 0;
      m.next = null;
      m.until = Math.max(0.05, state.t - m.since + clamp(tEnd - eta(q, meet) - 0.6, 0.05, 1.2));
      if (q.rush) {
        q.rush.shedAt = m.since + m.until;
        q.rush.winSide = Math.sign(meet.x - q.x) || side;
      }
    }
    for (const m of fit.men) {
      if (m.next === hunter.id) m.next = null;
      if (m.on === hunter.id && m.rec < 0 && !m.kick && (hunter.lvl > 0 || tEnd < 1.8)) m.on = null;
    }
  }
  if (misser) shakeOff(state, misser.id);

  // The side of the carrier the tackler comes from: across his shoulder
  // more often than head on.
  let from = { x: 0, y: 1 };
  if (hunter) {
    const q = state.byId[hunter.id];
    const h = atan2(meet.hy, meet.hx);
    let a = angleDiff(h, atan2(q.y - meet.y, q.x - meet.x));
    const sg = a >= 0 ? 1 : -1;
    const mag = Math.abs(a);
    a = sg * (mag < 0.6 && g.chance(0.3) ? mag : clamp(mag, g.range(0.7, 1.2), 2.2));
    from = { x: cos(h + a), y: sin(h + a) };
  }

  const film = { t: 0, idx: 0, done: false, tackler: hunter ? hunter.id : null, arrivedT: null };
  const view = { rb, t: 0, end: tEnd, left: tEnd, at, tackler: film.tackler, misser: misser ? misser.id : null, spot };

  // Brings a defender to the carrier at time `when`, closing on him from
  // the side (ox, oy).
  const approach = (c, when, ox, oy, close, last, gathers) => {
    const tx = c.x + ox * last;
    const ty = c.y + oy * last;
    let on = false;
    let shut = false;
    return (q, d, dt) => {
      const rem = when - view.t;
      const top = q.attrs.speed * 0.95;
      if (rem <= 0.02) {
        q.faceTarget = null;
        runTo(q, rb.x + ox * 0.4, rb.y + oy * 0.4, top, dt, top, 0, 0, 12);
        return true;
      }
      const e = hypot(tx - q.x, ty - q.y);
      const need = e / rem;
      // Until he has to go he plays his fit.
      if (!on && rem > 1.8 && need < 3.5) return false;
      on = true;
      const rx = q.x - rb.x;
      const ry = q.y - rb.y;
      const gap = hypot(rx, ry) || 1e-3;
      // Once near enough he closes on the carrier at an even rate.
      if (!shut && (gap - last < close * rem * 1.3 || rem < 0.45) && rem < 1.3) shut = true;
      if (gathers && q.gathering == null && gap < 6 && rem < 1) {
        q.gathering = state.breakdowns.length;
        state.breakdowns.push({ id: q.id, t0: state.t, t1: state.t + 0.3 });
      }
      if (q.gathering != null) state.breakdowns[q.gathering].t1 = Math.max(state.breakdowns[q.gathering].t1, state.t);
      if (shut) {
        const k = 1 / Math.max(rem, 0.12);
        let wx = rb.vx + (ox * last - rx) * k;
        let wy = rb.vy + (oy * last - ry) * k;
        const sp = hypot(wx, wy);
        if (sp > top) {
          wx *= top / sp;
          wy *= top / sp;
        }
        q.faceTarget = sp < 5.5 ? { x: rb.x, y: rb.y } : null;
        ease(q, wx, wy, dt, 11);
        return true;
      }
      // With time to spare he sets up a little off the spot.
      const spare = clamp((rem - e / 6) / 1.2, 0, 1) * 2;
      const v = clamp(need * 1.3 + 1, 3, top);
      q.faceTarget = v < 3.5 ? { x: rb.x, y: rb.y } : null;
      runTo(q, tx + ox * spare, ty + oy * spare, v, dt, Math.min(v, 3), 0, 0, 9);
      return true;
    };
  };
  if (hunter) view.hunt = approach(meet, tEnd, from.x, from.y, g.range(CARRY.closing[0], CARRY.closing[1]), 0.7, true);
  if (misser) {
    const q = state.byId[misser.id];
    const sg = (q.x - missAt.x) * missAt.hy - (q.y - missAt.y) * missAt.hx > 0 ? 1 : -1;
    view.miss = approach(missAt, tMiss, missAt.hy * sg, -missAt.hx * sg, 3.5, 0.9, false);
  }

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
    // He slows evenly from the speed he had.
    const dur = clamp((2 * dist(rb, spot)) / Math.max(1.5, v), 0.45, 1.3);
    T.t1 = T.t0 + Math.min(dur, Math.max(0.3, 14.8 - film.t));
    T.fallT = T.t0 + Math.max(0.1, T.t1 - T.t0 - 0.35);
    if (q.gathering != null) state.breakdowns[q.gathering].t1 = state.t;
  };

  const quarterback = (dt) => {
    if (carryOutStep(state, dt)) return;
    const qb = state.qb;
    const C = state.carryOut;
    if (C && !C.shape && state.t < C.t1) {
      qb.faceTarget = null;
      runTo(qb, C.x, C.y, 4, dt);
    } else {
      qb.faceTarget = { x: rb.x, y: rb.y };
      ease(qb, 0, 0, dt, 5);
    }
  };

  let clock = 0;
  let held = 0;
  let rate = 1;
  let creep = 0;
  let pace = 0;
  film.step = (dt) => {
    if (film.done) return true;
    film.t += dt;
    state.t += dt;
    if (state.struggle) {
      const qb = state.qb;
      const qvx = qb.vx;
      const qvy = qb.vy;
      const over = struggleStep(state, dt);
      qb.vx = qvx;
      qb.vy = qvy;
      quarterback(dt);
      for (const m of fit.men) {
        if (m.rec < 0) continue;
        const p = state.byId[m.id];
        const q = state.byId[m.on];
        if (dist(p, q) > 1.8) release(state, m, foeOf(fit, m.on));
        else runTo(p, q.x + m.ox * m.gap, q.y + m.oy * m.gap, 3, dt, 0, q.vx, q.vy, 10);
      }
      for (const p of state.offense) integrate(p, dt);
      for (const p of state.defense) integrate(p, dt);
      return over ? finish() : false;
    }

    // The carrier keeps to his timetable, gathering if his man is late.
    const q = hunter ? state.byId[view.tackler] : null;
    let slowTo = 1;
    if (q && tEnd - clock < 1 && held < 1.5) {
      const can = Math.max(0, tEnd - clock) * 7 + 1.3;
      if (dist(q, rb) > can) slowTo = 0.65;
    }
    rate += clamp(slowTo - rate, -1 * dt, 1 * dt);
    if (rate < 0.95) held += dt;
    clock = Math.min(tEnd, clock + dt * rate);
    if (clock >= tEnd && !td) {
      // Still nobody on him: he works on, slower and slower.
      held += dt;
      pace = Math.max(0, Math.min(pace - 5 * dt, (R.P.len - creep) * 2.5));
      creep += pace * dt;
    } else {
      const next = sAt(clock);
      pace = (next - creep) / dt;
      creep = next;
    }
    const c = along(R.P, creep, buf);
    rb.vx = (c.x - rb.x) / dt;
    rb.vy = (c.y - rb.y) / dt;
    if (rb.kin) {
      rb.kin.want = hypot(rb.vx, rb.vy);
      rb.kin.asked = true;
    }
    if (rb.y >= state.los) film.idx = 1;
    view.t = clock;
    view.left = tEnd - clock;

    if (view.misser && clock >= tMiss) {
      const o = state.byId[view.misser];
      if (dist(o, rb) < 1.8) missed(state, rb, o);
      view.misser = null;
    }
    moveFit(state, dt, view);
    quarterback(dt);
    for (const p of state.offense) integrate(p, dt);
    for (const p of state.defense) integrate(p, dt);

    if (td) return clock >= tEnd || rb.y >= GOAL_OPP + 2.5 ? finish() : false;
    if (!q) return clock >= tEnd ? finish() : false;
    const gap = dist(q, rb);
    const over = clock >= tEnd - 1e-6;
    if ((over && gap < CARRY.reach) || (tEnd - clock < 0.15 && gap < 0.85)) tackle(q);
    else if (over) {
      // Someone else is there first.
      let by = null;
      let bd = 1.2;
      if (held > 0.25) for (const o of state.defense) if (!(o.down > 0) && dist(o, rb) < bd) {
        bd = dist(o, rb);
        by = o;
      }
      if (by) tackle(by);
      else if ((gap < 1.8 && held > 0.6) || held > 2.5 || film.t > 14) tackle(q);
    }
    return false;
  };
  return film;
}
