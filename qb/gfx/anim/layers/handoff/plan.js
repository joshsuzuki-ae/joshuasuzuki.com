// What exchange this snap holds and when each part of it happens. Read off
// s.mesh where the simulation plans one, off s.drop otherwise. Everything
// here is a function of the play's clock, so a scrub lands where play would.
import { snapDuration } from "../../../../js/gameday/ball.js";
import { isFlip } from "../../../../js/gameday/motion.js";
import { freeSince } from "../../../../js/gameday/free-animation.js";
import { runCall } from "../../../../js/sim/run-game.js";
import { fakePlan, fakeMate, pathAt } from "../../avoid.js";
import { meshOf, clockOf, replayed } from "../../sim-read.js";
import { planOf } from "../passer/plan.js";
import { clamp, lerp, smooth, wrap } from "../../locomotion/math.js";

export const DOWNFIELD = Math.PI / 2;
const TAU = Math.PI * 2;
const num = (v) => typeof v === "number" && Number.isFinite(v);
// Bearing of a world offset, off downfield; positive is to the left.
export const bearing = (dx, dy) => wrap(Math.atan2(dy, dx) - DOWNFIELD);
// The same bearing, unwrapped to lie nearest `near`.
export const near = (a, to) => to + wrap(a - to);
// The same bearing reached by turning the way `way` points from `from`.
export function round(a, from, way, slack = 0.5) {
  let d = wrap(a - from);
  if (d * way < -slack) d += way * TAU;
  return from + d;
}

const REVERSE = new Set(["counter", "power"]);
const callOf = (s) => { try { return s.setup ? runCall(s) : null; } catch { return null; } };

export function mateOf(s) {
  const M = meshOf(s), d = s.drop;
  if (!d || !s.offense || !s.qb) return null;
  if (M && M.rb != null && s.byId && s.byId[M.rb]) return s.byId[M.rb];
  if (d.mesh) return s.offense.find((p) => p.routeKey === "mesh") || null;
  return d.fake ? fakeMate(s) : null;
}

// Whether this snap has any exchange in it.
export const hasExchange = (s) => !!s && !!s.drop && !!s.qb && !!s.ball && (!!meshOf(s) || (num(s.drop.mesh) && s.drop.mesh > 0 && !!(s.drop.run || s.drop.rpo || s.drop.option)) || !!s.drop.fake);

// When the ball was handed over, or -1. On a tape this may lie ahead.
export function givenAt(s) {
  const M = meshOf(s);
  if (M && M.given === true) return M.t;
  if (s.throwInfo || !(s.run || s.rpoGave)) return -1;
  return num(s.handoffT) ? s.handoffT : num(s.yacStart) ? s.yacStart : -1;
}

// On a tape with its recording, when the back really passes the
// quarterback. Null without one.
function passed(s, mate, tape) {
  const rec = tape && tape.recording, f = rec && rec.frames, st = rec && rec.state;
  if (!f || !f.length || !st || st.offense !== s.offense || !st.defense) return null;
  const qi = s.offense.indexOf(s.qb), bi = s.offense.indexOf(mate);
  if (qi < 0 || bi < 0 || f[0].length !== (s.offense.length + s.defense.length) * 7 + 5) return null;
  let best = Infinity, at = -1, x = 0;
  const n = Math.min(f.length, Math.ceil(((s.drop.setTime || 2) + 0.3) * 60));
  for (let i = 0; i < n; i++) {
    const r = f[i];
    if (r[r.length - 1] !== 0) break;
    const dx = r[bi * 7] - r[qi * 7], g = Math.hypot(dx, r[bi * 7 + 1] - r[qi * 7 + 1]);
    if (g < best) { best = g; at = i; x = dx; }
  }
  return at < 0 ? null : { t: (at + 1) / 60, gap: best, x };
}

// The lasting facts of one snap's exchange, or null when there is none to show.
export function planFor(s, F) {
  const d = s.drop, M = meshOf(s), mate = mateOf(s);
  if (!mate) return null;
  const A = s.qbStart || s.qb.home || s.qb, E = s.dropTarget || A, H = mate.home || mate;
  const snap = snapDuration(s), c = clockOf(s);
  const under = c && c.kind ? c.kind === "center" : snap < 0.2;
  const X = { kind: "", style: "", under, snap, id: mate.id, qb: s.qb.id, timed: !!M, T: 0, side: 1, from: 1, way: -1, reverse: false, boot: 0,
    ax: A.x, ay: A.y, ex: E.x, ey: E.y, hx: H.x, hy: H.y, mx: 0, my: 0, sure: true, run: "", go: c && num(c.dropStart) ? c.dropStart : under ? 0.08 : 0.1,
    top: c && num(c.dropEnd) ? c.dropEnd : d.setTime || 1, cx: 0, cy: 0, carried: false, carryFor: 1.2, live: false };

  const fake = M ? M.kind === "fake" : !d.mesh;
  if (fake) {
    const P = fakePlan(s, F.ctx);
    if (!P) return null;
    X.kind = "fake"; X.id = P.id; X.T = P.t; X.side = P.side < 0 ? -1 : 1;
    const R = passed(s, mate, F.tape);
    if (R && R.gap < 1.8 && Math.abs(R.t - P.t) < 0.5) X.T = R.t;
    X.boot = d.boot && s.bootSide ? Math.sign(s.bootSide) : 0;
    X.from = X.side;
    X.style = under || H.y < A.y - 1.5 ? "open" : "side";
    // Where the two meet: the back beside him and a little deep.
    X.mx = X.side * 0.85; X.my = X.style === "open" ? -0.3 : 0.25;
    X.way = -X.side;
    return X;
  }

  X.kind = d.run || (M && M.kind === "handoff") ? "run" : d.option || (M && M.kind === "option") ? "read" : d.shovel ? "shovel" : "rpo";
  X.T = M ? (num(d.mesh) && d.mesh > 0 ? d.mesh : M.t) : d.mesh;
  if (M && M.given == null) X.T = M.t;
  const call = callOf(s);
  X.run = (call && call.runType) || (s.run && s.run.runType) || "";
  const off = H.x - A.x;
  let side = call ? Math.sign(call.side) || 1 : Math.sign(s.dir || 1) || 1;
  if (M && num(M.x) && Math.abs(M.x - E.x) > 0.1) side = Math.sign(M.x - E.x);
  X.side = side;
  X.from = Math.abs(off) > 0.4 ? Math.sign(off) : side;
  X.mx = M && num(M.x) ? M.x - E.x : side * 0.7; X.my = M && num(M.y) ? M.y - E.y : -0.2;
  const deep = H.y < E.y - 1.2;
  if (under || (deep && Math.abs(off) < 0.8 && X.kind === "run")) X.style = "open";
  else if (M && X.from !== side) X.style = "cross";
  else X.style = "side";
  if (X.style === "open") {
    X.reverse = X.kind === "run" && REVERSE.has(X.run) && X.T > 1;
    X.way = X.reverse ? side : -side;
  } else {
    // Opens toward the back as he comes.
    X.way = -X.from;
    if (X.style === "side" && !M) { X.mx = off; X.my = H.y - E.y; }
  }
  const C = s.carryOut;
  if (C && num(C.x) && num(C.y)) {
    X.carried = true; X.cx = C.x - E.x; X.cy = C.y - E.y;
    if (num(C.t1) && num(C.t0) && C.t1 > C.t0) X.carryFor = clamp(C.t1 - C.t0, 0.5, 2.5);
  } else {
    // Away from where the back goes.
    const away = X.style === "side" && !M ? -X.from : -side;
    X.cx = away * 1.05; X.cy = -0.4; X.carryFor = 1.0;
  }
  return X;
}

// When he pulled the ball, or -1 while he has not. On a tape this may lie ahead.
export function keptAt(X, s, F, mem) {
  const d = s.drop, M = meshOf(s), old = replayed(s, F.ctx);
  if (X.kind === "fake") return X.T;
  if (X.kind === "run" || givenAt(s) >= 0) return -1;
  if (M && M.given === false) return M.t;
  if (X.kind === "read") {
    if (s.optionKeep || (!old && s.qbPulled)) return s.scramble && num(s.scramble.t0) ? s.scramble.t0 : mem.kept >= 0 ? mem.kept : (mem.kept = s.t);
    return -1;
  }
  let at = X.T;
  const ti = s.throwInfo;
  if (X.kind === "shovel") {
    // He rides on until the flip is called for.
    const called = old ? (ti ? ti.commandT ?? ti.t : Infinity) : s.throwQueue ? s.throwQueue.t0 ?? s.t : Infinity;
    at = Math.max(X.T, Math.min(called, (d.shovel || X.T) - 0.05));
    if (called < X.T) at = X.T;
    if (!old && !s.qbPulled && !s.throwQueue && s.t < at + 0.1) return -1;
    if (s.free && num(freeSince(s.free))) at = Math.min(at, Math.max(X.T, freeSince(s.free)));
    return at;
  }
  if (old) {
    if (s.free && num(freeSince(s.free)) && freeSince(s.free) > X.snap) at = Math.min(at, freeSince(s.free));
    return at;
  }
  if (s.qbPulled || s.qbRunner || (s.t > X.T + 0.12 && s.phase !== "presnap")) return mem.kept >= 0 ? mem.kept : (mem.kept = Math.abs(s.t - X.T) < 0.1 ? X.T : s.t);
  if (ti && num(ti.t)) return Math.min(at, ti.t);
  return -1;
}

// Lays out the moments of the exchange for what is known now.
// D: when it is decided. out: "give", "keep" or "" while open.
export function timeIt(X, s, F, m, mem, K) {
  const t = s.t, old = replayed(s, F.ctx);
  let G = X.kind === "fake" ? -1 : givenAt(s), P = keptAt(X, s, F, mem);
  const T = X.T;
  const D = G >= 0 ? G : P >= 0 ? P : T;
  K.known = G >= 0 ? "give" : P >= 0 ? "keep" : "";
  K.out = t >= D - 1e-6 ? K.known : "";
  K.D = D;

  const open = X.style === "open", fake = X.kind === "fake", run = X.kind === "run";
  const win = meshOf(s), half = win && num(win.t1) && num(win.t0) ? clamp((win.t1 - win.t0) / 2, 0.08, 0.3) : 0.15;
  // Seconds the ball is shared, reached out and brought back.
  let ride = fake ? 0.2 : open ? (run ? 0.16 : 0.22) : X.style === "cross" ? 0.3 : run ? 0.24 : 0.28;
  if (win && !fake) ride = clamp(lerp(ride, half * 2 * (open ? 0.6 : 1), 0.5), 0.12, 0.4);
  let reach = open ? 0.34 : 0.3, pull = fake ? 0.26 : 0.24;
  // The shared stretch ends a little after a give and at a pull.
  const after = fake ? 0.06 : run ? (open ? 0.05 : X.style === "cross" ? 0.08 : 0.08) : 0.1;
  const first = X.under ? X.snap + 0.12 : X.snap - 0.02;

  // Nominal, from the planned moment.
  let c0 = fake ? T - 0.14 : T + (run ? after : 0) - ride;
  let r0 = c0 - reach;
  if (r0 < first) {
    // Little time between the catch and the mesh: share it out.
    const room = Math.max(0.06, T - first);
    r0 = first;
    reach = Math.min(reach, Math.max(0.1, room * 0.45));
    c0 = r0 + reach;
  }
  K.r0 = r0; K.c0 = c0; K.reach = reach;

  // Release from the shared ball.
  let c1;
  if (K.known === "give") {
    const short = Math.max(0, ride - (D - c0));
    c1 = D + (run ? after : clamp(short, after, 0.16));
    // Given before it was ever out: fed across at once.
    if (D < c0) { K.feed = 0.16; c1 = Math.max(c1, D + 0.2); }
    else K.feed = 0;
  } else if (fake) { c1 = D + after; K.feed = 0; }
  else { c1 = D; K.feed = 0; }
  K.c1 = c1;

  // The throw that follows.
  K.rel = Infinity; K.flip = false; K.hurry = 0;
  const ti = s.throwInfo;
  if (ti && num(ti.t) && (old || t >= ti.t - 1e-6)) {
    K.rel = ti.t; K.flip = isFlip(s);
    const W = !K.flip && m ? planOf(s, m.seed, m.frame.k) : null;
    K.wind = W && num(W.from) ? W.from : ti.t - 0.4;
  } else {
    K.wind = Infinity;
    const q = !old && s.throwQueue;
    if (q && s.byId && s.byId[q.id]) { K.flip = s.byId[q.id].routeKey === "shovel"; if (!K.flip && K.out === "keep") K.hurry = 1; }
    else if (!old && F.windup && K.out === "keep") K.hurry = 1;
  }
  if (K.known === "keep" && K.rel < Infinity && !K.flip) {
    // Out of the mesh in time to throw.
    const latest = Math.max(K.r0, K.rel - 0.3);
    if (K.c1 > latest) K.c1 = Math.max(latest, Math.min(K.c1, K.rel - 0.22));
    pull = clamp((K.rel - K.c1) * 0.55, 0.1, pull);
  }
  if (K.known === "keep" && K.flip && K.rel < Infinity) pull = clamp((K.rel - K.c1) * 0.7, 0.1, pull);
  K.pull = pull; K.p1 = K.c1 + pull;

  // When the body turns back to whatever comes next, and when it is gone.
  if (K.known === "give") {
    K.b0 = K.c1 + 0.05; K.b1 = K.c1 + (open ? 0.75 : 0.6);
    K.e0 = D + X.carryFor + (X.carried ? 0.15 : 0.05); K.e1 = K.e0 + 0.4;
  } else if (K.known === "keep") {
    if (fake) {
      K.b0 = K.c1 + (X.boot ? 0.02 : 0.08); K.b1 = K.b0 + (X.boot ? 0.85 : 0.5);
      K.e0 = X.boot ? K.b1 - 0.2 : K.b1 - 0.25; K.e1 = K.e0 + 0.35;
    } else if (X.kind === "read") { K.b0 = K.c1; K.b1 = K.c1 + 0.3; K.e0 = K.c1 + 0.14; K.e1 = K.e0 + 0.28; }
    else if (X.kind === "shovel" && (K.flip || K.rel === Infinity)) {
      const end = K.flip ? K.rel + 0.45 : Math.max(K.p1 + 0.3, (s.drop.shovel || K.D) + 0.5);
      K.b0 = K.c1; K.b1 = K.c1 + 0.35; K.e0 = end; K.e1 = end + 0.35;
    } else { K.b0 = K.c1 + 0.04; K.b1 = K.c1 + 0.34; K.e0 = K.c1 + 0.16; K.e1 = K.e0 + 0.3; }
    if (K.rel < Infinity && !K.flip) {
      const lim = Math.max(K.c1 + 0.12, Math.min(K.rel - 0.08, Math.max(K.wind + 0.2, K.p1 + 0.1)));
      if (K.e1 > lim) {
        K.e1 = lim; K.e0 = Math.max(K.c1, Math.min(K.e0, lim - 0.22));
        K.b1 = Math.min(K.b1, lim); K.b0 = Math.min(K.b0, K.b1 - 0.12);
      }
    }
  } else { K.b0 = K.b1 = K.e0 = K.e1 = Infinity; }
  return K;
}

export const createClock = () => ({ known: "", out: "", D: 0, r0: 0, c0: 0, c1: 0, p1: 0, reach: 0.3, pull: 0.25, feed: 0, rel: Infinity, wind: Infinity, flip: false, hurry: 0, b0: 0, b1: 0, e0: 0, e1: 0 });

// How far the ball has been reached out by `t`, before any pull.
export function reachAt(K, t) {
  const a = smooth(K.r0, Math.max(K.c0, K.r0 + 0.05), t);
  return K.feed > 0 ? Math.max(a, smooth(K.D, K.D + K.feed, t)) : a;
}
// How far it has come back after a pull.
export const pullAt = (K, t) => (K.known === "keep" ? smooth(K.c1, K.p1, t) : 0);

// Where the planned drop has the quarterback.
const AT = { x: 0, y: 0 };
export function dropAt(s, X, t) {
  const L = s.dropPath;
  if (Array.isArray(L) && L.length > 1 && num(L[1].t)) return pathAt(L, t, AT);
  const u = smooth(X.go, Math.max(X.go + 0.1, X.top), t);
  AT.x = lerp(X.ax, X.ex, u); AT.y = lerp(X.ay, X.ey, u);
  return AT;
}
