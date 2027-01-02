// The carry of a settled run on the measured body: the back's track out of
// the mesh, his cut at the line, the man who brings him down and everyone
// else (run-block.js). The yards are already rolled; the carry ends on them.

import { solidStep } from "./solid.js";
import { LANES, readFront, startWay, wayStep, wayAt, wayWent, wayPart, wayRoom, wayAfter, wayEase, wayMove, endWay, lanesOn, inTheWay, spared, takeOver, waitPace, anyTaker } from "./carry-lanes.js";
import { endSolid } from "./solid.js";
import { clamp, lerp, angleDiff } from "./geom.js";
import { hypot, sin, cos, atan2 } from "./math.js";
import { FIELD_WIDTH, GOAL_OPP, END_LINE_OPP } from "./field.js";
import { createRng } from "./rng.js";
import { integrate, timeToCover } from "./players.js";
import { startTackle, struggleStep, missed } from "./contact.js";
import { TRACKS, along, carryOutStep } from "./mesh.js";
import { heldPairs } from "./line-engine.js";
import { fitRun, resumeFit, moveFit, endFit, shakeOff, release, foeOf, manOf, ease, runTo } from "./run-block.js";

export const CARRY = {
  atLine: [4.6, 5.9], // yd/s crossing the line
  atLineLong: 0.12, // more of it for each yard the run gains past 3
  dip: 0.75, // most he eases off while he reads
  press: 1.2, // most his mean pace to the line is over his pace at the mesh
  swell: [0.5, 0.75], // about the least his pace changes on the way to the line
  presses: 0.3, // share of carries on which he presses early and settles
  readAt: [0.4, 0.55], // share of the way to the line at which he has read it
  burst: 5.4, // yd/s per second once through
  ease: 3.5, // yd/s per second he settles into his read
  round: 1.0, // yd/s over which a burst rounds off into his top pace
  cruise: [[0, 6.4], [4, 7.2], [8, 7.5], [14, 7.8], [25, 8.2], [60, 8.8]],
  meet: [3.3, 4.2], // yd/s as he meets the tackler
  gather: 4.5, // yd/s per second he slows for him
  gain: [1.0, 2.5], // yards after contact
  fall: [0.8, 1.1], // seconds from contact to the ground
  reach: 1.1,
  closing: [3, 4], // yd/s the tackler means to close at
  longest: 12, // seconds a carry may take before contact
  miss: 0.5, // chance of a missed tackle on a run of 10+
  edge: 2.5, // yards kept inside the sideline
  bend: 0.5, // radians a yard he turns behind the line
  cut: 0.65, // and in a cut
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
  const w = fit.wide || 1;
  let h = T.cross * w;
  // A gap run hits off the last man on the line, inside the kick-out.
  if (gap && T.cross > 2.5) h = lerp(h, clamp(fit.edge + 1.2, 3.4 * w, 5.5 * w), 0.5);
  let aim = T.aim * w + (h - T.cross * w) * 0.6;
  if (cut === "bend") {
    // A cutback off a wide track is mostly a plant and a turn upfield.
    const slant = wide || (gap && T.cross > 2.5);
    aim = Math.max(aim, h) + (slant ? -0.6 : 0.4);
    h = aim - (slant ? g.range(0, 0.5) : g.range(0.8, 1.4));
  } else if (cut === "bounce") {
    aim = Math.min(aim, h);
    h = aim + (wide ? g.range(1.8, 3) : g.range(1.2, 2));
  } else h += g.range(-0.4, 0.4);
  const dir = cut === "bend" ? -g.range(0.3, 0.8) * (wide || gap ? 0.5 : 1) : cut === "bounce" ? g.range(0.5, 1) : wide ? 0.4 : gap ? g.range(0.2, 0.8) : g.range(-0.4, 0.6);
  return { cut, h, aim, dir };
}

function buildPath(state, fit, rb, runType, side, yards, td, g) {
  const C = CARRY;
  const los = state.los;
  const m = state.mesh && state.mesh.path ? state.mesh : null;
  const L = (x) => (x - state.ballX) * side;
  const X = (l) => inX(state.ballX + l * side);
  const k = state.clock ? state.clock.kind : "gun";
  const home = rb.home || rb;
  const table = state.mesh && TRACKS[state.mesh.track] ? state.mesh.track : k === "center" ? "center" : k === "pistol" || Math.abs(home.x - state.ballX) < 0.7 ? "pistol" : (home.x - state.ballX) * side > 0 ? "same" : "cross";
  const T = (TRACKS[table] || TRACKS.center)[runType] || TRACKS.center.insideZone;
  const v0 = hypot(rb.vx, rb.vy);
  const l0 = L(rb.x);
  const f0 = rb.y - los;
  let lane = chooseLane(fit, runType, yards, T, g);
  if (state.solid) {
    const w = fit.wide || 1;
    const hole = (runType === "power" || runType === "counter") && T.cross > 2.5 ? lerp(T.cross * w, clamp(fit.edge + 1.2, 3.4 * w, 5.5 * w), 0.5) : T.cross * w;
    const seen = readFront(state, fit, rb, runType, side, yards, { ...lane, aim: T.aim * w + (hole - T.cross * w) * 0.6 }, hole, m ? m.line : Math.max(T.line - 0.1, state.t + 1.1));
    if (seen.read) lane = seen;
  }
  const endY = los + (yards > 0 ? (td ? yards + 3 : yards) : yards === 0 ? -0.5 : yards);
  const room = endY - rb.y;
  let head = atan2(rb.vy, rb.vx);
  const toward = atan2(Math.max(1, -2 - f0), X(lane.aim) - rb.x);
  if (v0 < 0.6) head = toward;
  else if (v0 < 2 && sin(head) < 0.3) head = toward + clamp(angleDiff(toward, head), -0.6, 0.6);
  const legs = [];
  const leg = (x, y, bend, near = 0.9, cut = false) => legs.push({ x, y, bend, near, cut });
  // The quarterback is right in his path (a give called early): he turns up
  // in front of him and the quarterback gives ground.
  const qb = state.qb;
  const qd = dist(qb, rb);
  const inWay = !m && qd < 2.5 && qd > 1e-3 && ((qb.x - rb.x) * cos(head) + (qb.y - rb.y) * sin(head)) / qd > 0.5;
  if (inWay) {
    fit.giveWay = state.t + 0.6;
    if (state.carryOut) {
      state.carryOut.y = Math.min(state.carryOut.y, Math.min(qb.y, rb.y) - 1);
      delete state.carryOut.shape;
    }
  }

  // On a loss, the man most likely to make it and how long he needs.
  let foe = null;
  let wait = 0;
  if (yards <= 0 && !td) {
    const way = Math.abs(cos(head)) > 0.2 ? Math.sign(cos(head)) : side;
    const gx = rb.x + way * Math.max(1, 3.5 - room * 0.5);
    const gy = endY - 0.8;
    let best = Infinity;
    for (const d of fit.foes) {
      const q = state.byId[d.id];
      if (d.lvl > 1 || d.role === "read" || (q.x - rb.x) * way < -1.5) continue;
      const need = 0.3 + hypot(q.x - gx, q.y - gy) / 5 + (d.by.length ? 0.25 : 0) + (d.lvl ? 0.2 : 0);
      if (need < best) {
        best = need;
        foe = q;
      }
    }
    wait = clamp(best, 0.6, 1.4);
  }
  // Ground he covers meanwhile, and a yard after contact.
  const stretch = wait ? wait * Math.max(3.2, v0 * 0.85) + 1 : 0;
  if (room < 2.8) {
    // Hardly any ground ahead: he works sideways along his track.
    let way = Math.abs(cos(head)) > 0.2 ? Math.sign(cos(head)) : side;
    if (Math.abs(cos(head)) <= 0.2) {
      if (foe && Math.abs(foe.x - rb.x) > 0.5) way = Math.sign(foe.x - rb.x);
      else if (Math.abs(qb.x - rb.x) > 0.3) way = Math.sign(rb.x - qb.x);
    }
    if (inWay) way = Math.sign(rb.x - qb.x) || -way;
    const wide = clamp(Math.max(5.4 - room, Math.sqrt(Math.max(0, stretch * stretch - room * room))), 3, 6);
    if (rb.x + way * wide < C.edge || rb.x + way * wide > FIELD_WIDTH - C.edge) way = -way;
    const B = bendOff(rb.x, rb.y, head, way, endY, wide, v0, Math.min(1.6, -yards - 1.5));
    const R = finishPath(state, m, T, lane, B.P, []);
    if (B.back) {
      R.end = B.back;
      R.back = true;
    }
    return R;
  }

  if (yards <= 0) {
    // Met in the backfield, somewhere along his track.
    const u = clamp(room / Math.max(0.5, -f0), 0, 1);
    const hl = cos(head) * side;
    const way = hl >= -0.2 ? 1 : -1;
    const least = Math.min(5, Math.max(0, 3 - room, Math.sqrt(Math.max(0, stretch * stretch - room * room))));
    let l = lerp(l0, lane.h, u);
    // Toward the man most likely to be there.
    if (foe) l = clamp(lerp(l, L(foe.x), 0.7), l0 - room - 1.5, l0 + room + 1.5);
    if ((l - l0) * way < least) l = l0 + way * least;
    const ex = X(l);
    leg(ex + (ex - rb.x) * 0.5, endY + room * 0.5, C.bend);
  } else {
    const cutY = los - (lane.cut === "bang" ? 2 : 2.6);
    if (cutY - rb.y > 1) {
      leg(X(lane.aim), cutY, C.bend, 0.8);
    }
    const from = legs.length ? legs[0] : rb;
    const reach = Math.min(3.2, Math.max(1.2, (los - from.y) * 1.1));
    let hx = clamp(X(lane.h), from.x - reach, from.x + reach);
    const back = runType === "wideZone" || runType === "power" || runType === "counter" ? 0.6 : 1.3;
    if (lane.cut === "bend" && (hx - from.x) * side < -back) hx = from.x - side * back;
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
      const rail = far > 20 && g.chance(runType === "wideZone" ? 0.5 : 0.2);
      if (runType === "wideZone" && lane.cut === "bounce") turn = side * g.range(4, 8);
      if (rail) turn = (runType === "wideZone" ? side : Math.sign(turn)) * g.range(12, 22);
      let x2 = x1 + turn;
      if (!rail && (x2 < C.edge + 2 || x2 > FIELD_WIDTH - C.edge - 2)) x2 = x1 - turn;
      const f2 = f1 + (rail ? 22 : Math.min(14, far - f1 + 3));
      leg(inX(x2), los + f2, C.cut * 0.6, 1.5, true);
      const x3 = inX(rail ? x2 : x2 + g.range(-3, 5));
      leg(x3, Math.max(endY, los + f2) + 8, C.open);
    } else if (far > 2.5) {
      const run = Math.max(far, 4) + 3;
      leg(inX(hx + side * drift * (run / Math.max(far, 1)) * 0.8), los + run, C.bend * 0.7);
    }
  }
  if (inWay) {
    const way = Math.sign(qb.x - rb.x) || side;
    const up = Math.min(1.3, room * 0.6);
    legs.unshift({ x: qb.x + way * 0.3, y: Math.max(qb.y, rb.y) + up, bend: 1.8, near: 0.5, cut: false, sharp: true });
  }
  const { P, marks } = drive(rb.x, rb.y, head, legs, endY, qb);
  return finishPath(state, m, T, lane, P, marks);
}

// Bends off a heading onto a line that ends about `wide` yards to one side
// and on endY, turning evenly. With too little room ahead for that he runs
// on past endY, to be driven back to it.
function bendOff(x, y, a, way, endY, wide, v, over) {
  const h = 0.05;
  const room = endY - y;
  // In (across, forward).
  const a0 = atan2(sin(a), cos(a) * way);
  const rate = clamp(14 / Math.max(9, v * v), 0.45, 0.9);
  const lay = (end, most) => {
    const xs = [x];
    const ys = [y];
    const ss = [0];
    let u = 0;
    let f = 0;
    let s = 0;
    let b = a0;
    while (s < (most || 14)) {
      b += clamp(angleDiff(b, end), -rate * h, rate * h);
      const nu = u + cos(b) * h;
      const nf = f + sin(b) * h;
      if (!most && nf >= room && nf > f) {
        const k = clamp((room - f) / (nf - f), 0, 1);
        u += (nu - u) * k;
        s += h * k;
        xs.push(x + way * u);
        ys.push(endY);
        ss.push(s);
        return { u, f: room, P: { xs, ys, ss, len: s } };
      }
      u = nu;
      f = nf;
      s += h;
      xs.push(x + way * u);
      ys.push(y + f);
      ss.push(s);
    }
    return { u: most ? u : Infinity, f, P: { xs, ys, ss, len: s } };
  };
  // The flattest line that still gets him there in about that width.
  let lo = 0.04;
  let hi = 1.4;
  for (let i = 0; i < 9; i++) {
    const mid = (lo + hi) / 2;
    if (lay(mid, 0).u > wide) lo = mid;
    else hi = mid;
  }
  const B = lay(hi, 0);
  const need = Math.max(3.6, hypot(wide, room) * 0.85);
  if (B.P.len >= need || over < 0.5) return { P: B.P, back: null };
  const O = lay(0.1, need);
  if (O.f - room < 0.25 || O.f - room > over) return { P: B.P, back: null };
  return { P: O.P, back: { x: x + way * (O.u + 0.5), y: endY } };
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
    if (qd < 3 && qd > 1e-3) {
      const qa = atan2(qy, qx);
      const off = angleDiff(qa, want);
      const clear = Math.min(1.1, 0.95 / qd);
      if (Math.abs(off) < clear) want += angleDiff(want, qa + (off >= 0 ? clear : -clear)) * clamp(3 - qd, 0, 1);
    }
    // Keep inside the sidelines.
    const edge = Math.min(x, FIELD_WIDTH - x);
    if (edge < CARRY.edge + 2 && cos(want) * (x < FIELD_WIDTH / 2 ? -1 : 1) > 0) want += angleDiff(want, Math.PI / 2) * clamp((CARRY.edge + 2 - edge) / 2, 0, 1);
    // Never flatter than a shallow angle upfield.
    const flat = clamp(0.15 + (endY - y) * 0.1, 0.2, 0.35);
    want = clamp(Math.PI / 2 + angleDiff(Math.PI / 2, want), flat, Math.PI - flat);
    const err = angleDiff(a, want);
    const most2 = Math.abs(err) > 1.6 ? Math.max(G.bend, 1) : G.bend;
    const ask = clamp(err * 1.2, -most2, most2);
    const jerk = (G.sharp ? 12 : 1.5) * h;
    w += clamp(ask - w, -jerk, jerk);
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

// The lesser of two speeds, rounded where they cross.
function softMin(a, b, k) {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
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
  if (yards <= 0) gain = Math.min(gain, R.back ? 0.1 : 1.2);
  // A short gain is met at the line or just past it.
  if (!td && R.sLine > 0) gain = Math.min(gain, Math.max(1.3, P.len - R.sLine + 0.4));
  // Into a crowded front he is met later and falls shorter.
  if (!td && R.lane.read && R.lane.read.crowded && yards < 6) gain = Math.min(gain, Math.max(0.6, P.len * 0.12));
  vMeet = R.back ? Math.min(vMeet, 3.2) : Math.min(vMeet, Math.max(2.4, (2 * gain) / 0.6));
  const sEnd = Math.max(0.2, P.len - gain);
  const vLine = g.range(C.atLine[0], C.atLine[1]) + clamp((yards - 3) * C.atLineLong, -0.3, 1.2);
  const through = R.sLine > 0.5 && R.sLine < sEnd;
  const pre = through ? R.sLine : sEnd;
  const want = clamp(R.line - state.t, 0.6, 2.4) + g.range(-0.12, 0.15);
  const left = Math.max(0, sEnd - pre);
  const budget = (C.longest - want) * 0.85;
  if (left / cruise > budget) cruise = Math.max(cruise, Math.min(10, left / budget));
  const burst = C.burst * (cruise > 9.2 ? 1.5 : 1);
  const start = Math.max(v0, 0.5);
  const pace = Math.max(start, 3.6);

  // How this carry is shaped. Drawn apart, so the rest of it is as it was.
  const h = createRng(`${state.setup.seed ?? 1}:${state.setup.throwSeed ?? 0}:pace:${yards}`);
  const readAt = h.range(C.readAt[0], C.readAt[1]);
  const swell = h.range(C.swell[0], C.swell[1]);
  const presses = h.chance(C.presses);
  const roll = h.range(0, 6.28);
  const wave = h.range(10, 16);

  // From the mesh to the line his pace is always on its way somewhere. `k`
  // is how far his mean pace over that stretch sits above his pace at the
  // mesh. With time in hand he gathers to read and then goes; in a hurry
  // he builds the whole way; between the two he presses and settles.
  const leg = (a, b, u) => a + (b - a) * (0.4 * u + 0.6 * smooth(u));
  const shape = (k) => {
    const mean = start + k;
    const tilt = (vLine - 5.25) * 0.5;
    let mid;
    let end;
    let at = readAt;
    if (start < 2.5 || k > 0.45 + tilt) {
      // Building all the way.
      end = Math.min(7.6, start + Math.max(swell * 1.5, 2 * k));
      mid = lerp(start, end, presses ? 0.62 : 0.4);
    } else if (presses ? k > -0.15 : k > 0.4) {
      // Pressing the hole, then settling for the cut.
      at = readAt + 0.1;
      mid = start + Math.max(swell, k + swell);
      // mean ~ at (start+mid)/2 + (1-at) (mid+end)/2
      end = clamp((2 * (mean - (at * (start + mid)) / 2)) / (1 - at) - mid, Math.max(3.8, start - 0.6), mid - swell * 0.8);
    } else {
      // Gathering, then going.
      mid = start - clamp(swell - k, swell * 0.7, C.dip);
      end = clamp((2 * (mean - (at * (start + mid)) / 2)) / (1 - at) - mid, mid + swell * 1.8, 7.4);
    }
    return { mid, end, at };
  };
  const top = Math.max(cruise, vLine + 0.5);

  const run = (k, keep) => {
    const S = shape(k);
    const ss = [0];
    const vs = [start];
    let s = 0;
    let v = start;
    let tLine = -1;
    for (let i = 0; i < 60 * 13.5 && s < sEnd - 1e-6; i++) {
      let w;
      let up = burst;
      let down = C.gather * 1.2;
      if (s < pre) {
        if (through) {
          const u = s / pre;
          w = u < S.at ? leg(start, S.mid, u / S.at) : leg(S.mid, S.end, (u - S.at) / (1 - S.at));
          up = 6.5;
          down = C.ease;
        } else {
          w = Math.max(start + k, pace) + 0.4 * sin(Math.PI * Math.min(1, s / pre));
          up = start < 2.5 ? 6 : C.burst;
          down = C.ease;
        }
      } else {
        // Past the line his pace keeps drifting a little about his cruise.
        w = Math.max(top, S.end + 0.4) + 0.2 * sin(roll + ((s - pre) / wave) * 2 * Math.PI);
        for (const c of R.cuts) if (c > pre && Math.abs(s - c) < 2.5) w *= 1 - 0.09 * (0.5 + 0.5 * cos((Math.PI * (s - c)) / 2.5));
        up = burst * clamp((w - v) / C.round, 0.25, 1);
        down = 3;
      }
      if (!td) {
        const cap = Math.sqrt(vMeet * vMeet + 2 * C.gather * Math.max(0, sEnd - s));
        if (cap < w + C.round) {
          w = Math.max(Math.min(w, vMeet), softMin(w, cap, C.round));
          if (cap < v + 0.3) down = C.gather * 1.3;
        }
      }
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
  let lo = Math.max(Math.min(pace, 3.4), pace - C.dip * 0.6) - start;
  let hi = pace + C.press - start;
  if (through) {
    for (let i = 0; i < 9; i++) {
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
  const td = state.los + yards >= GOAL_OPP - 0.051 || (run === state.run && !!(state.result && state.result.td));
  const g = createRng(`${state.setup.seed ?? 1}:${state.setup.throwSeed ?? 0}:carry:${yards}`);
  if (!state.blocks) state.blocks = [];
  if (state.runFit) resumeFit(state);
  else {
    const kept = state.rpoRun && state.rpoRun.line ? heldPairs(state) : null;
    for (const b of state.blocks) if (b.t1 === null) b.t1 = state.t;
    fitRun(state, runType, side, kept);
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
  // Given early, with the quarterback still coming back at him: the
  // quarterback steps out of his way.
  let aside = 0;
  if (!(state.mesh && state.mesh.path) && !fit.giveWay && state.qb.y > rb.y + 0.5 && state.qb.vy < -2 && dist(state.qb, rb) < 6) {
    const c = along(R.P, Math.min(R.P.len, (state.qb.y - rb.y) * 0.45), {});
    if (Math.abs(c.x - state.qb.x) < 1.1) aside = Math.abs(state.qb.x - c.x) > 0.05 ? Math.sign(state.qb.x - c.x) : -side;
  }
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
  // On an option the man read either has the back or has left him.
  const read = (d) => {
    const ai = state.byId[d.id].ai;
    if (!ai || d.id !== state.conflictId) return 0;
    if (ai.optionRead) return ai.optionRead === "crash" ? -2.5 : 4;
    return state.rpoBite ? -1 : 3;
  };
  const cost = (d, c, t, depth) => {
    const q = state.byId[d.id];
    const need = eta(q, c) + (d.by.length ? 0.3 : 0);
    let w = Math.max(0, need - t + 0.8) * 15 + Math.max(0, t - need - 0.8) * 0.3;
    if (depth <= 0) w += need * 4 + (d.by.length ? 1 : 0);
    const want = depth < 1 ? 0 : depth < 9 ? 1 : 2;
    w += Math.abs(d.lvl - want) * (depth < 1 ? (depth < -1.5 ? 2.5 : 0.9) : 1.3);
    if (d.by.length) w += 0.4 + 0.4 * d.by.length;
    const ahead = (q.x - c.x) * c.hx + (q.y - c.y) * c.hy;
    const across = Math.abs((q.x - c.x) * c.hy - (q.y - c.y) * c.hx);
    if (ahead < -2) w += 1 - ahead * 0.3;
    else if (across < ahead * 0.7) w += 1.2;
    // A man well short of the spot has to run him down: the quickest do.
    if (depth > 8 && ahead < -3) w += 2 + Math.max(0, 10.2 - q.attrs.speed) * 4;
    w += read(d);
    if (lanesOn(state) && depth < 12) w += inTheWay(state, q, c.x, c.y) * LANES.traffic + spared(R.lane.read, d);
    if (d.meets) w += 2;
    else if (d.role === "spill") w += 1.5;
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
  // Nobody near enough yet: he picks his way a little longer.
  let easy = 1;
  if (hunter && tEnd < 1.6) {
    const q = state.byId[hunter.id];
    easy = clamp(tEnd / (eta(q, meet) + 0.2), 0.7, 1);
    // Into the backfield he needs time to get going and to pull up.
    if (yards <= 0) easy = Math.min(easy, clamp(tEnd / (0.4 + dist(q, meet) / 5.5), 0.65, 1));
  }
  // Run down from behind on a long run.
  let down = null;
  if (hunter && yards > 8 && K.tLine >= 0) {
    const q = state.byId[hunter.id];
    if (meet.y - q.y > 2.5) {
      // Where beside the carrier's path he takes up the chase.
      let tp = Math.min(tEnd - 0.8, K.tLine + 0.3);
      for (; tp < tEnd - 1; tp += 0.1) {
        const c = at(tp);
        if (c.y > q.y - 4 && eta(q, c) < tp + 0.2) break;
      }
      const c = at(tp, {});
      const sg = (q.x - c.x) * c.hy - (q.y - c.y) * c.hx >= 0 ? 1 : -1;
      down = { tp, sg, off: clamp(Math.abs((q.x - c.x) * c.hy - (q.y - c.y) * c.hx) * 0.5, 2.2, 3.5), lag: 0 };
    }
  }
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
    fit.tackler = hunter.id;
    fit.meetT = state.t + tEnd;
    const q = state.byId[hunter.id];
    if (hunter.by.length > 1) shakeOff(state, hunter.id);
    for (const id of hunter.by) {
      const m = manOf(fit, id);
      m.cake = 0;
      m.leave = 0;
      m.next = null;
      m.until = Math.max(0.05, state.t - m.since + clamp(tEnd - eta(q, meet) - 0.7, 0.05, 1.2));
      if (q.rush) {
        q.rush.shedAt = m.since + m.until;
        q.rush.winSide = Math.sign(meet.x - q.x) || side;
      }
    }
    for (const m of fit.men) {
      if (m.next === hunter.id) m.next = null;
      if (m.on === hunter.id && m.rec < 0 && !(m.kick && tEnd > 1.2)) m.on = null;
    }
  }
  if (misser) shakeOff(state, misser.id);

  // The side of the carrier the tackler comes from.
  let from = { x: 0, y: 1 };
  if (hunter) {
    const q = state.byId[hunter.id];
    const h = atan2(meet.hy, meet.hx);
    let a = angleDiff(h, atan2(q.y - meet.y, q.x - meet.x));
    const sg = a >= 0 ? 1 : -1;
    a = sg * clamp(Math.abs(a), g.range(0.8, 1.4), 2.3);
    if (R.back) a = sg * Math.min(Math.abs(a), 0.9);
    if (down) a = -down.sg * g.range(2.0, 2.6);
    from = { x: cos(h + a), y: sin(h + a) };
  }

  const film = { t: 0, idx: 0, done: false, tackler: hunter ? hunter.id : null, arrivedT: null };
  const view = { rb, t: 0, end: tEnd, left: tEnd, at, tackler: film.tackler, misser: misser ? misser.id : null, spot };
  // He may leave that track for a gap, or be knocked off it (carry-lanes.js).
  const W = state.solid ? startWay(state, rb, { side, td, read: R.lane.read }) : null;
  const goal = { x: 0, y: 0 };
  const seenAt = { x: 0, y: 0, hx: 0, hy: 1 };
  if (W) {
    view.at = (t, out = seenAt) => wayAt(W, at(t, out), out);
    view.gap = LANES.gap;
    view.part = (d, q, c) => wayPart(state, W, rb, d, q, c, td ? 9 : view.left);
    view.room = (p, held, foe, room) => wayRoom(state, W, p, held, foe, room, td ? 9 : view.left);
  }
  // How far off the planned meeting he is likely to end up.
  const drift = (rem) => (W ? W.off * (rem < 0.4 ? 1 : clamp(1 - (rem - 0.4) / 1.2, 0, 1)) : 0);

  // Brings a defender to the carrier at time `when`, closing on him from
  // the side (ox, oy).
  const approach = (c, when, ox, oy, close, last, gathers) => {
    const tx = c.x + ox * last;
    const ty = c.y + oy * last;
    let on = false;
    return (q, d, dt) => {
      const rem = when - view.t;
      const top = q.attrs.speed * 0.95;
      if (rem <= 0.02) {
        q.faceTarget = null;
        runTo(q, rb.x + ox * 0.4, rb.y + oy * 0.4, top, dt, top, 0, 0, 12);
        return true;
      }
      const ex = tx - q.x + (W ? W.nx * drift(rem) : 0);
      const ey = ty - q.y + (W ? W.ny * drift(rem) : 0);
      const e = hypot(ex, ey) || 1e-3;
      const need = e / rem;
      // Until he has to go he plays his fit, staying over the top.
      if (!on && rem > 1.8 && need < 3.5 && (rem > 3.5 || (q.y - rb.y > 7 && q.y > ty - 3))) return false;
      on = true;
      const rx = q.x - rb.x;
      const ry = q.y - rb.y;
      const gap = hypot(rx, ry) || 1e-3;
      if (gathers && q.gathering == null && gap < 6 && rem < 0.9) {
        q.gathering = state.breakdowns.length;
        state.breakdowns.push({ id: q.id, t0: state.t, t1: state.t + 0.3 });
      }
      if (q.gathering != null) state.breakdowns[q.gathering].t1 = Math.max(state.breakdowns[q.gathering].t1, state.t);
      // Straight to the spot, in time. Early, he waits a step beyond it.
      const hold = clamp((rem - e / 5 - 0.2) * 2.5, 0, 2.5);
      const fx = ex + ox * hold;
      const fy = ey + oy * hold;
      const f = hypot(fx, fy) || 1e-3;
      const v = clamp((f / rem) * 1.4 + 0.8, 2, top);
      const go = Math.min(v, f * 4 + 0.5);
      let wx = (fx / f) * go;
      let wy = (fy / f) * go;
      // Keep off the carrier's line on the way there.
      if (rem > 0.7 && gap < 5) {
        const w = ((5 - gap) / 5) * 6 * clamp((rem - 0.7) / 0.4, 0, 1);
        wx += (rx / gap) * w;
        wy += (ry / gap) * w;
      }
      // Near the end he squares up and closes at an even rate.
      const mix = smooth(clamp(1 - (rem - 0.6) / 0.5, 0, 1)) * clamp(1.5 - (gap - last) / (close * rem + 0.5) / 2, 0, 1);
      if (mix > 0) {
        const k = 1 / Math.max(rem, 0.15);
        let ux = lerp(rx / gap, ox, 0.4);
        let uy = lerp(ry / gap, oy, 0.4);
        const ul = hypot(ux, uy) || 1;
        ux /= ul;
        uy /= ul;
        let cx = (ux * last - rx) * k;
        let cy = (uy * last - ry) * k;
        const cl = hypot(cx, cy);
        const cap = close * 1.8;
        if (cl > cap && rem > 0.4) {
          cx *= cap / cl;
          cy *= cap / cl;
        }
        wx = lerp(wx, rb.vx + cx, mix);
        wy = lerp(wy, rb.vy + cy, mix);
      }
      const sp = hypot(wx, wy);
      if (sp > top) {
        wx *= top / sp;
        wy *= top / sp;
      }
      q.faceTarget = sp < 4.5 ? { x: rb.x, y: rb.y } : null;
      ease(q, wx, wy, dt, rem < 0.8 ? 11 : 8);
      // Coming in too fast to pull up beside him, he plants harder.
      const into = ((rb.vx - q.vx) * rx + (rb.vy - q.vy) * ry) / gap;
      const stop = into > 0 ? (into * into) / (2 * Math.max(0.1, gap - last)) : 0;
      if (stop > 9) {
        const cut = Math.min(into, (Math.min(stop * 1.3, 22) - 9) * dt) / gap;
        if (cut > 0) {
          q.vx += rx * cut;
          q.vy += ry * cut;
        }
      }
      return true;
    };
  };
  // Comes down on an angle, lets the carrier by and runs him down.
  const runDown = (last) => {
    const c0 = at(down.tp, {});
    const sx = c0.x + c0.hy * down.sg * down.off;
    const sy = c0.y - c0.hx * down.sg * down.off;
    const c = { x: 0, y: 0, hx: 0, hy: 1 };
    let on = false;
    return (q, d, dt) => {
      const rem = tEnd - view.t;
      const top = q.attrs.speed;
      if (rem <= 0.02) {
        q.faceTarget = null;
        runTo(q, rb.x + from.x * 0.4, rb.y + from.y * 0.4, top, dt, top, 0, 0, 12);
        return true;
      }
      const gap = dist(q, rb);
      if (q.gathering == null && gap < 4 && rem < 0.8) {
        q.gathering = state.breakdowns.length;
        state.breakdowns.push({ id: q.id, t0: state.t, t1: state.t + 0.3 });
      }
      if (q.gathering != null) state.breakdowns[q.gathering].t1 = Math.max(state.breakdowns[q.gathering].t1, state.t);
      q.faceTarget = null;
      const pre = down.tp - view.t;
      if (!on && pre > 0.1) {
        const e = hypot(sx - q.x, sy - q.y);
        if (pre > 2.5 && e / pre < 2.5) return false;
        runTo(q, sx, sy, clamp((e / pre) * 1.3, 2.5, top * 0.95), dt, 2.5);
        return true;
      }
      if (!on) {
        on = true;
        down.t1 = view.t;
        down.lag = clamp(sAt(view.t) - sAt(down.tp) + 1.2, 0.5, 2.5);
      }
      const u = clamp((view.t - down.t1) / Math.max(0.3, tEnd - down.t1), 0, 1);
      const ahead = 0.25;
      const k = smooth(clamp(u + ahead / Math.max(0.5, tEnd - down.t1), 0, 1));
      const kl = k * k;
      along(R.P, sAt(view.t + ahead) - down.lag * (1 - kl), c);
      const off = down.off * (1 - k) * down.sg;
      const tx = c.x + c.hy * off + from.x * last * k + (W ? W.nx * W.off : 0);
      const ty = c.y - c.hx * off + from.y * last * k + (W ? W.ny * W.off : 0);
      let wx = (tx - q.x) / ahead;
      let wy = (ty - q.y) / ahead;
      const sp = hypot(wx, wy);
      const cap = top * (rem < 1 ? 1.08 : 1);
      if (sp > cap) {
        wx *= cap / sp;
        wy *= cap / sp;
      }
      ease(q, wx, wy, dt, rem < 0.8 ? 12 : 9);
      return true;
    };
  };
  if (hunter) view.hunt = down ? runDown(0.6) : approach(meet, tEnd, from.x, from.y, g.range(CARRY.closing[0], CARRY.closing[1]), 0.6, true);
  // His man is caught up in traffic: a nearer one comes instead.
  const handOn = (q) => {
    const o = takeOver(state, W, rb, q, meet, tEnd - clock);
    if (!o) return q;
    if (q.gathering != null) q.gathering = null;
    shakeOff(state, o.id);
    view.tackler = film.tackler = fit.tackler = W.tackler = o.id;
    const d = dist(o, meet) || 1;
    from = { x: (o.x - meet.x) / d, y: (o.y - meet.y) / d };
    view.hunt = approach(meet, tEnd, from.x, from.y, CARRY.closing[1], 0.6, true);
    return o;
  };
  let missWay = 1; // +1 when the man who misses is on his left
  let moved = null;
  let beaten = null;
  if (misser) {
    const q = state.byId[misser.id];
    const sg = (q.x - missAt.x) * missAt.hy - (q.y - missAt.y) * missAt.hx > 0 ? 1 : -1;
    view.miss = approach(missAt, tMiss, missAt.hy * sg, -missAt.hx * sg, 3.5, W ? LANES.passBy + 0.3 : 0.9, false);
    missWay = -sg;
    if (W) {
      const come = view.miss;
      view.miss = (o, d, dt) => {
        const on = come(o, d, dt);
        if (moved) beside(o, dt);
        return on;
      };
    }
  }
  // The man beaten goes by on his own side of the carrier.
  const beside = (o, dt) => {
    const v = hypot(rb.vx, rb.vy) || 1;
    const hx = rb.vx / v;
    const hy = rb.vy / v;
    const nx = -hy * missWay;
    const ny = hx * missWay;
    const rx = o.x - rb.x;
    const ry = o.y - rb.y;
    const f = rx * hx + ry * hy;
    const l = rx * nx + ry * ny;
    if (f < -1.5 || f > 4 || Math.abs(l) > 3) return;
    const by = LANES.passBy;
    const rel = o.vx * nx + o.vy * ny - (rb.vx * nx + rb.vy * ny);
    const want = clamp((by - l) * 5, -1.5, 5);
    if (rel < want) {
      const add = Math.min(want - rel, 30 * dt);
      o.vx += nx * add;
      o.vy += ny * add;
    }
    // And on past him.
    const go = (o.vx - rb.vx) * hx + (o.vy - rb.vy) * hy;
    if (go > -3 && f > -0.5) {
      const cut = Math.min(go + 3, 12 * dt);
      o.vx -= hx * cut;
      o.vy -= hy * cut;
    }
  };

  const finish = () => {
    if (W) endWay(state, W);
    film.done = true;
    state.phase = "dead";
    if (state.solid) endSolid(state);
    if (R.back) rb.faceTarget = null;
    endFit(state);
    return true;
  };

  let drag = 2;
  let hitV = [0, 0];
  const prior = [];
  let joins = [];
  let fitted = false;
  const nearest = (q) => {
    let best = q;
    for (const o of state.defense) if (!(o.down > 0) && dist(o, rb) < dist(best, rb)) best = o;
    return best;
  };
  const tackle = (q) => {
    const d = foeOf(fit, q.id);
    if (d && d.by.length) shakeOff(state, q.id);
    film.tackler = q.id;
    film.arrivedT = film.t;
    const v = hypot(rb.vx, rb.vy);
    if (q.gathering != null) {
      state.breakdowns[q.gathering].t1 = Math.max(state.t, state.breakdowns[q.gathering].t0 + 0.15);
      q.gathering = null;
    }
    if (W) {
      endWay(state, W);
      // Off his track, he goes down where that has taken him.
      if (Math.abs(W.off) > 0.01) spot.x = clamp(spot.x + W.nx * W.off, 1.5, FIELD_WIDTH - 1.5);
    }
    const T = startTackle(state, rb, q, true);
    T.spot = { x: spot.x, y: spot.y };
    if (!T.hit) T.hit = { cvx: rb.vx, cvy: rb.vy, dvx: q.vx, dvy: q.vy, facing: rb.facing };
    const S = state.struggle;
    // A struggle that fits itself to a given spot is left to it.
    fitted = Array.isArray(S.joiners);
    joins = fitted ? S.joiners : state.defense.filter((o) => o !== q && !(o.down > 0) && !(o.blockedUntil > state.t)).sort((a, b) => dist(a, rb) - dist(b, rb)).slice(0, yards < 8 ? 2 : 1).map((o) => o.id);
    // He slows from the speed he had.
    const dur = R.back ? 1 : clamp((2 * dist(rb, spot)) / Math.max(1.5, v), dist(q, rb) > 1.3 ? 0.8 : 0.5, 1.3);
    hitV = [rb.vx, rb.vy];
    if (R.back && !fitted) rb.faceTarget = { x: rb.x + rb.vx * 3, y: rb.y + rb.vy * 3 };
    drag = clamp((v * dur) / Math.max(0.05, dist(rb, spot)), 0.8, 3);
    const fall = fitted ? clamp(T.t1 - T.fallT, 0.25, 0.5) : 0.35;
    // Otherwise he always goes forward to the spot.
    if (fitted && T.fall === "back" && !R.back) {
      T.fall = "forward";
      if (T.kind === "hit") T.kind = "wrap";
    }
    T.t1 = T.t0 + Math.min(dur, Math.max(0.3, 14.8 - film.t));
    T.fallT = T.t0 + Math.max(0.1, T.t1 - T.t0 - fall);
  };

  const quarterback = (dt) => {
    if (fit.giveWay > state.t) {
      state.qb.faceTarget = null;
      ease(state.qb, Math.sign(rb.x - state.qb.x) * 1.5, -2.5, dt, 14);
      return;
    }
    const qb = state.qb;
    if (aside && film.t < 0.8 && qb.y > rb.y - 0.5) {
      qb.faceTarget = null;
      ease(qb, aside * 3.2, Math.max(qb.vy, -5), dt, 18);
      return;
    }
    if (carryOutStep(state, dt)) return;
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
      const S = state.struggle;
      for (let i = 0; i < state.defense.length; i++) {
        const o = state.defense[i];
        prior[2 * i] = o.vx;
        prior[2 * i + 1] = o.vy;
        // Only the nearest few pile on.
        if (!fitted && o.id !== state.tackle.by && !joins.includes(o.id) && !(o.blockedUntil > state.t)) o.blockedUntil = state.t + 0.01;
      }
      const over = struggleStep(state, dt);
      if (!over && !fitted) {
        // The same struggle, leaving contact at his own speed.
        const T = state.tackle;
        const u = clamp((state.t - T.t0) / (T.t1 - T.t0), 0, 1);
        if (R.back) {
          // His momentum dies away as he is driven back.
          const all = (T.t1 - T.t0) / 3;
          const w = smooth(u);
          const c = all * (1 - (1 - u) * (1 - u) * (1 - u) - w);
          rb.vx = (lerp(T.at.x, T.spot.x, w) + hitV[0] * c - rb.x) / dt;
          rb.vy = (lerp(T.at.y, T.spot.y, w) + hitV[1] * c - rb.y) / dt;
        } else {
          const s = drag * u * (1 - u) * (1 - u) + smooth(u);
          rb.vx = (lerp(T.at.x, T.spot.x, s) - rb.x) / dt;
          rb.vy = (lerp(T.at.y, T.spot.y, s) - rb.y) / dt;
        }
      }
      // Men joining the pile come onto it without a jolt.
      for (const h of S.holds || []) {
        const i = state.defense.indexOf(state.byId[h.id]);
        if (i < 0) continue;
        const o = state.defense[i];
        let wx = o.vx;
        let wy = o.vy;
        const T = state.tackle;
        const left = T.t1 - state.t;
        const far = dist(o, rb);
        const late = h.id === T.by && far > (fitted ? 0.8 : 0.9) && left < 0.5;
        if (late) {
          const k = Math.min(8, (far - 0.7) / Math.max(0.12, left * 0.8)) / far;
          wx = rb.vx + (rb.x - o.x) * k;
          wy = rb.vy + (rb.y - o.y) * k;
        } else if (fitted) continue;
        else {
          // Beside the carrier, never inside him.
          const l = hypot(h.ox, h.oy);
          const ux = l > 0.1 ? h.ox / l : from.x;
          const uy = l > 0.1 ? h.oy / l : from.y;
          const keep = clamp(l, 0.55, 0.7);
          let ex = (rb.x + ux * keep - o.x) * 7;
          let ey = (rb.y + uy * keep - o.y) * 7;
          const e = hypot(ex, ey);
          if (e > 3) {
            ex *= 3 / e;
            ey *= 3 / e;
          }
          wx = rb.vx + ex;
          wy = rb.vy + ey;
        }
        o.vx = prior[2 * i];
        o.vy = prior[2 * i + 1];
        ease(o, wx, wy, dt, late ? 70 : 35);
      }
      if (!fitted) for (const o of state.defense) {
        if (o.down > 0 || S.holds.some((h) => h.id === o.id)) continue;
        const far = dist(o, rb);
        const keep = 2.2 + ((o.num || 0) % 3) * 0.7;
        if (far < keep + 0.8 && !joins.includes(o.id)) {
          const into = ((rb.x - o.x) * o.vx + (rb.y - o.y) * o.vy) / (far || 1);
          if (into > 0.5) {
            const cut = Math.min(into - 0.5, 12 * dt) / (far || 1);
            o.vx -= (rb.x - o.x) * cut;
            o.vy -= (rb.y - o.y) * cut;
          }
        }
      }
      qb.vx = qvx;
      qb.vy = qvy;
      quarterback(dt);
      for (const m of fit.men) {
        if (!fitted && state.byId[m.id].down > 0) state.byId[m.id].down = Math.max(0, state.byId[m.id].down - dt);
        if (m.rec < 0) continue;
        const p = state.byId[m.id];
        const q = state.byId[m.on];
        if (dist(p, q) > 1.8 || (q.rush && q.rush.phase !== "engaged")) release(state, m, foeOf(fit, m.on));
        else runTo(p, q.x + m.ox * m.gap, q.y + m.oy * m.gap, 3, dt, 0, q.vx, q.vy, 10);
      }
      if (state.solid) solidStep(state, dt, "struggle");
      for (const p of state.offense) integrate(p, dt);
      for (const p of state.defense) integrate(p, dt);
      return over ? finish() : false;
    }

    // The carrier keeps to his timetable, gathering if his man is late.
    let q = hunter ? state.byId[view.tackler] : null;
    if (W && q) q = handOn(q);
    let slowTo = easy;
    if (q && tEnd - clock < 1 && held < 1.5) {
      const can = Math.max(0, tEnd - clock) * 7.5 + 1.3;
      if (dist(q, rb) > can) slowTo = 0.7;
    }
    rate += clamp(slowTo - rate, -1.2 * dt, 1 * dt);
    if (rate < 0.95) held += dt;
    const was = clock;
    const go = W ? rate * wayStep(state, W, rb, R.P, creep, K.vs[Math.min(N, Math.round(clock / STEP))] * rate, tEnd - clock, view.tackler, view.misser, dt) : rate;
    clock = Math.min(tEnd, clock + dt * go);
    if (was >= tEnd - 1e-6 && !td) {
      // Still nobody on him: he works on, slower and slower.
      held += dt;
      pace = W && !R.back ? waitPace(W, pace, R.P.len - creep, dt) : Math.max(0, Math.min(pace - 5 * dt, (R.P.len - creep) * 2.5));
      creep += pace * dt;
    } else {
      const next = td ? sAt(clock) : Math.min(R.P.len, sAt(clock) + Math.max(0, was + dt * go - tEnd) * K.vMeet);
      pace = (next - creep) / dt;
      creep = next;
    }
    const c = along(R.P, creep, buf);
    if (W) {
      wayAt(W, c, goal);
      rb.vx = (goal.x - rb.x) / dt;
      rb.vy = (goal.y - rb.y) / dt;
      wayWent(W, rb, dt);
    } else {
      rb.vx = (c.x - rb.x) / dt;
      rb.vy = (c.y - rb.y) / dt;
    }
    if (rb.kin) {
      rb.kin.want = hypot(rb.vx, rb.vy);
      rb.kin.asked = true;
    }
    if (rb.y >= state.los) film.idx = 1;
    view.t = clock;
    view.left = tEnd - clock;

    if (W && view.misser && !moved && clock >= tMiss - LANES.moveAt) {
      const o = state.byId[view.misser];
      if (dist(o, rb) < 4.5) moved = wayMove(state, W, rb, o, missWay, Math.max(0.1, tMiss - clock));
    }
    if (view.misser && clock >= tMiss) {
      const o = state.byId[view.misser];
      if (dist(o, rb) < (moved ? 2.4 : 1.8)) {
        if (W && !moved) moved = wayMove(state, W, rb, o, missWay, 0.1);
        missed(state, rb, o, moved);
        if (W) beaten = { o, until: state.t + 0.8 };
      }
      view.misser = null;
    }
    moveFit(state, dt, view);
    if (W) {
      if (beaten && state.t < beaten.until) beside(beaten.o, dt);
      if (W.shoves.length || W.whole) wayAfter(state, W, dt);
    }
    quarterback(dt);
    if (state.solid) solidStep(state, dt, "carry");
    if (W && W.whole) {
      const back = wayEase(state, W, rb, dt);
      if (back > 0 && clock < tEnd - 1e-6) {
        clock = Math.max(was, clock - (back * dt * go) / Math.max(1e-4, pace * dt));
        creep = sAt(clock);
      }
    }
    for (const p of state.offense) integrate(p, dt);
    for (const p of state.defense) integrate(p, dt);

    if (td) return clock >= tEnd || rb.y >= GOAL_OPP + 2.5 ? finish() : false;
    if (!q) return clock >= tEnd ? finish() : false;
    const gap = dist(q, rb);
    const over = clock >= tEnd - 1e-6;
    if ((over && gap < CARRY.reach) || (tEnd - clock < (yards <= 0 ? 0.25 : 0.1) && gap < (yards <= 0 ? 0.95 : 0.8))) tackle(q);
    else if (over && W && !R.back) {
      const by = anyTaker(state, W, rb, q);
      if (by) tackle(by);
    } else if (over) {
      // Someone else is there first.
      let by = null;
      let bd = 1.2;
      if (held > 0.25) for (const o of state.defense) if (!(o.down > 0) && dist(o, rb) < bd) {
        bd = dist(o, rb);
        by = o;
      }
      if (by) tackle(by);
      else if ((gap < 1.5 && held > 0.8) || held > 2.5 || film.t > 13.5) tackle(gap < 1.5 ? q : nearest(q));
    }
    return false;
  };
  return film;
}
