// What exchange this snap holds and when each part of it happens. Read off
// s.mesh where the simulation plans one, off s.drop otherwise. Everything
// here is a function of the play's clock, so a scrub lands where play would.
import { snapDuration } from "../../../../js/gameday/ball.js";
import { isFlip } from "../../../../js/gameday/motion.js";
import { freeSince } from "../../../../js/gameday/free-animation.js";
import { runCall } from "../../../../js/sim/run-game.js";
import { fakePlan, fakeMate, pathAt, laidFake, laidAt } from "../../avoid.js";
import { meshOf, clockOf, replayed } from "../../sim-read.js";
import { planOf } from "../passer/plan.js";
import { clamp, lerp, smooth, wrap } from "../../locomotion/math.js";
import { foreseeMesh } from "./approach.js";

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
  if (M && M.kind === "fake") return fakeMate(s);
  if (M && M.rb != null && s.byId && s.byId[M.rb]) return s.byId[M.rb];
  // Planned without a mesh: the back is too far off for one.
  if (!M && s.rpoRun && typeof s.rpoRun === "object" && s.rpoRun.rb == null && d.mesh) return null;
  if (d.mesh) return s.offense.find((p) => p.routeKey === "mesh") || null;
  return d.fake ? fakeMate(s) : null;
}

// Whether this snap has any exchange in it. A measured snap always plans
// its mesh, so one without any has had it taken away.
export const hasExchange = (s) => !!s && !!s.drop && !!s.qb && !!s.ball && (!!meshOf(s) || (!(s.physics === 2 && s.mesh === null) && ((num(s.drop.mesh) && s.drop.mesh > 0 && !!(s.drop.run || s.drop.rpo || s.drop.option)) || !!s.drop.fake)));

// When the ball was handed over, or -1. On a tape this may lie ahead.
export function givenAt(s) {
  const M = meshOf(s);
  if (M && M.given === true) return M.t;
  if (s.throwInfo || !(s.run || s.rpoGave)) return -1;
  return num(s.handoffT) ? s.handoffT : num(s.yacStart) ? s.yacStart : -1;
}

// The finished play behind a tape, where the tape carries it.
const recordOf = (s, tape) => { const rec = tape && tape.recording; return rec && rec.state && rec.state.offense === s.offense ? rec : null; };
// The recorded steps and where the two men sit in them.
function stepsOf(s, mate, tape) {
  const rec = recordOf(s, tape), f = rec && rec.frames;
  if (!f || !f.length || !rec.state.defense) return null;
  const qi = s.offense.indexOf(s.qb), bi = s.offense.indexOf(mate);
  if (qi < 0 || bi < 0 || f[0].length !== (s.offense.length + s.defense.length) * 7 + 5) return null;
  return { f, q: qi * 7, b: bi * 7 };
}
// On a tape with its recording, when the back really passes the
// quarterback. Null without one.
function passed(s, mate, tape) {
  const R = stepsOf(s, mate, tape);
  if (!R) return null;
  const { f, q, b } = R;
  let best = Infinity, at = -1, x = 0;
  const n = Math.min(f.length, Math.ceil(((s.drop.setTime || 2) + 0.3) * 60));
  for (let i = 0; i < n; i++) {
    const r = f[i];
    if (r[r.length - 1] !== 0) break;
    const dx = r[b] - r[q], g = Math.hypot(dx, r[b + 1] - r[q + 1]);
    if (g < best) { best = g; at = i; x = dx; }
  }
  if (at < 0) return null;
  const a = R.f[Math.max(0, at - 3)], c = R.f[Math.min(n - 1, at + 3)];
  return { t: (at + 1) / 60, gap: best, x, v: Math.hypot(c[b] - a[b] - c[q] + a[q], c[b + 1] - a[b + 1] - c[q + 1] + a[q + 1]) * 10 };
}
// On a tape with its recording, when the quarterback set off running.
function keptOnTape(s, X, tape) {
  const mate = s.byId && s.byId[X.id], R = mate && stepsOf(s, mate, tape);
  if (!R) return -1;
  const { f, q } = R, n = Math.min(f.length - 6, Math.ceil((X.T + 0.4) * 60));
  for (let i = 12; i < n; i++) {
    const a = f[i], c = f[i + 6];
    if (Math.hypot(c[q] - a[q], c[q + 1] - a[q + 1]) * 10 > 2.2 && c[q + 1] > a[q + 1]) return Math.max(0.25, i / 60 - 0.08);
  }
  return -1;
}

// Whether the simulation has laid this exchange out itself: the back
// really runs through (x, y) at `t`. An earlier mesh only marked a spot
// 0.7 yd beside the quarterback's set point and 0.2 behind it.
function laidMesh(s, M, E) {
  if (!M || M.kind === "fake" || !num(M.x) || !num(M.y)) return false;
  if (M.track || M.path || num(M.head)) return true;
  return Math.abs(Math.abs(M.x - E.x) - 0.7) > 0.02 || Math.abs(M.y - E.y + 0.2) > 0.02;
}
// The end of a laid path and the way it arrives.
function endOf(P) {
  if (!P || !P.xs || !P.ys || P.xs.length < 3) return null;
  const n = P.xs.length - 1, i = Math.max(0, n - 2), dx = P.xs[n] - P.xs[i], dy = P.ys[n] - P.ys[i], l = Math.hypot(dx, dy);
  return num(P.xs[n]) && num(P.ys[n]) && l > 1e-4 ? { x: P.xs[n], y: P.ys[n], hx: dx / l, hy: dy / l } : null;
}
const unit = (x, y) => { const l = Math.hypot(x, y) || 1; return [x / l, y / l]; };

// An RPO, zone read or shovel whose mesh the simulation runs itself.
export const plannedOption = (s) => {
  const M = meshOf(s);
  return !!M && (M.kind === "rpo" || M.kind === "option") && num(M.at) && num(M.qx) && num(M.qy);
};
// When that mesh was settled, or -1.
const settledAt = (s, M) => (s.rpoRun && num(s.rpoRun.decided) ? s.rpoRun.decided : M.given != null ? M.t : -1);
// A keep pressed this close to a zone read's mesh rides it out to just past it.
const LATE = 0.25, RIDES = 0.08;
// Until when the back of a planned option runs through the mesh as a
// runner, whatever protection he was given. 0 once he has the ball.
export function runsThrough(s) {
  const M = s.mesh, at = M.at, D = settledAt(s, M), t = s.t;
  if (D < 0 || t < D - 1e-6) return at + 0.6;
  if (M.given) return 0;
  const p = s.byId && s.byId[M.rb];
  if (!p || (p.screenBlock && p.screenBlock.released)) return 0;
  // Kept in to block with a man to pick up, he goes back to that: the
  // man may meet him while he still sells the fake.
  const meets = !!(p.block && p.block.rusherId);
  if (M.kind === "option" && s.optionKeep) return Math.max(D, at) + (meets ? 0.2 : 1);
  return at + (meets ? 0.2 : 0.8);
}

// Plans already made, so that a decision that rewrites s.mesh leaves the
// same picture on every showing.
const MADE = new WeakMap();

// The lasting facts of one snap's exchange, or null when there is none to show.
export function planFor(s, F) {
  const d = s.drop, M = meshOf(s), mate = mateOf(s);
  if (!mate) return null;
  const A = s.qbStart || s.qb.home || s.qb, E = s.dropTarget || A, H = mate.home || mate;
  const snap = snapDuration(s), c = clockOf(s);
  const under = c && c.kind ? c.kind === "center" : snap < 0.2;
  const X = { kind: "", style: "", under, snap, id: mate.id, qb: s.qb.id, timed: !!M, laid: false, T: 0, side: 1, from: 1, way: -1, reverse: false, boot: 0,
    ax: A.x, ay: A.y, ex: E.x, ey: E.y, hx: H.x, hy: H.y, mx: 0, my: 0, run: "", go: c && num(c.dropStart) ? c.dropStart : under ? 0.08 : 0.1,
    top: c && num(c.dropEnd) ? c.dropEnd : d.setTime || 1, cx: 0, cy: 0, carried: false, carryFor: 1.2,
    // The back's heading and speed through it, the quarterback's speed,
    // the back's arm nearer him, one hand or two, and the window.
    dx: 0, dy: 1, v: 4, qvx: 0, qvy: 0, near: 1, one: false, pre: 0, post: 0, mid: 0, lead: 0, off: Infinity, flipSide: 0, leaves: NaN, roll: NaN, rel: 5, next: "", kept: -2, fore: null, way2: null, option: false, reads: false, arc: false };

  const fake = M ? M.kind === "fake" : !d.mesh;
  if (fake) {
    const P = fakePlan(s, F.ctx);
    if (!P) return null;
    X.kind = "fake"; X.id = P.id; X.T = P.t; X.side = P.side < 0 ? -1 : 1;
    X.boot = d.boot && s.bootSide ? Math.sign(s.bootSide) : 0;
    const L = laidFake(s);
    if (L && L.id === P.id) {
      X.laid = true; X.side = L.side; X.T = L.t; X.ex = L.qx; X.ey = L.qy; X.mx = L.x - L.qx; X.my = L.y - L.qy;
      X.from = L.beside ? Math.sign(H.x - A.x) || L.side : L.side;
      X.style = !L.beside ? "open" : L.cross ? "cross" : "side";
      X.way = X.style === "open" ? -X.side : -X.from;
      X.one = X.style === "open";
      const a = dropAt(s, X, X.T - 0.1), ax = a.x, ay = a.y, b = dropAt(s, X, X.T + 0.1);
      X.qvx = (b.x - ax) / 0.2; X.qvy = (b.y - ay) / 0.2;
      if (L.path) {
        const o = laidAt(L.path, X.T - 0.05, { x: 0, y: 0 }), ox = o.x, oy = o.y;
        laidAt(L.path, X.T + 0.05, o);
        const vx = (o.x - ox) / 0.1, vy = (o.y - oy) / 0.1;
        X.v = Math.hypot(vx, vy); [X.dx, X.dy] = unit(vx, vy);
      } else {
        X.v = X.style === "open" ? 4.2 : 3.2;
        [X.dx, X.dy] = X.style === "open" ? unit(X.side * 0.6, 0.8) : X.style === "cross" ? unit(X.side * 0.9, 0.4) : unit(-X.side * 0.2, 1);
      }
      X.near = nearOf(X);
      X.pre = M && num(M.t0) ? clamp(X.T - M.t0, 0.06, 0.25) : 0.12; X.post = M && num(M.t1) ? clamp(M.t1 - X.T, 0.04, 0.2) : 0.1;
      X.mid = meetShift(X);
      X.rel = Math.hypot(X.dx * X.v - X.qvx, X.dy * X.v - X.qvy);
      X.off = L.out; X.next = L.then;
      X.roll = rollOf(s, X);
      return X;
    }
    X.from = X.side;
    X.style = under || H.y < A.y - 1.5 ? "open" : "side";
    const R = passed(s, mate, F.tape);
    if (R && R.gap < 1.8 && Math.abs(R.t - P.t) < 0.5) {
      // The pocket passes a little before the back himself is level.
      X.rel = clamp(R.v, 1, 12);
      X.T = X.style === "open" ? R.t - clamp(0.5 / X.rel, 0.04, 0.12) : R.t;
    } else if (X.style === "open") X.rel = 7;
    X.mx = X.side * 0.85; X.my = X.style === "open" ? -0.3 : 0.25;
    X.way = -X.side; X.near = X.side; X.one = X.style === "open";
    X.roll = rollOf(s, X);
    return X;
  }

  if (M && MADE.has(M)) return MADE.get(M);
  X.kind = d.run || (M && M.kind === "handoff") ? "run" : d.option || (M && M.kind === "option") ? "read" : d.shovel ? "shovel" : "rpo";
  X.T = M ? (num(M.at) ? M.at : M.given == null || !(num(d.mesh) && d.mesh > 0) ? M.t : d.mesh) : d.mesh;
  const call = callOf(s), RP = s.rpoRun && typeof s.rpoRun === "object" ? s.rpoRun : null;
  X.run = (M && typeof M.runType === "string" && M.runType) || (call && call.runType) || (s.run && s.run.runType) || "";
  const off = H.x - A.x;
  let side = call ? Math.sign(call.side) || 1 : Math.sign(s.dir || 1) || 1;
  X.laid = laidMesh(s, M, E);
  if (X.laid) {
    if (num(M.qx) && num(M.qy)) { X.ex = M.qx; X.ey = M.qy; }
    const end = endOf(M.path);
    X.option = plannedOption(s);
    // Decided early, the mesh may have been moved to where the back was.
    const early = M.given != null && M.t < X.T - 0.02 && !num(M.at);
    if (num(M.side) && M.side) side = Math.sign(M.side);
    else if (RP && num(RP.side) && RP.side) side = Math.sign(RP.side);
    else if (X.kind === "read" && s.readSide && !(s.setup && s.setup.runSide)) side = -Math.sign(s.readSide);
    else if (!early && Math.abs(M.x - X.ex) > 0.1 && M.y > X.ey) side = Math.sign(M.x - X.ex);
    X.side = side;
    X.from = Math.abs(off) > 0.4 ? Math.sign(off) : side;
    const track = M.track || "";
    if (track === "cross") X.style = "cross";
    else if (track === "same") X.style = "side";
    else if (track === "center" || track === "pistol" || track === "under") X.style = "open";
    else if (M.cross === true) X.style = "cross";
    else if (under || (H.y < E.y - 1.2 && Math.abs(off) < 1)) X.style = "open";
    else X.style = X.from !== side ? "cross" : "side";
    // Waited for, the spot was moved to where the back took it.
    const waited = X.option && M.given === true && M.t > X.T + 0.05;
    if (X.option && X.style === "cross" && X.kind !== "rpo") {
      // t0 stays where it was laid out.
      X.reads = waited ? num(M.t0) && X.T - M.t0 < 0.15 : (M.x - X.ex) * side < 0;
    }
    if (end) { X.mx = end.x - X.ex; X.my = end.y - X.ey; }
    else if (waited) {
      const [ox, oy] = X.reads ? [-0.6, 0.56] : X.style === "cross" ? [0.25, 0.8] : X.style === "side" ? [0.64, 0.52] : [0.8, -0.3];
      X.mx = side * ox; X.my = oy;
    }
    else if (!early) { X.mx = M.x - X.ex; X.my = M.y - X.ey; }
    else if (X.style === "open") { X.mx = side * 0.8; X.my = -0.35; }
    else if (X.style === "cross") { X.mx = side * 0.2; X.my = 0.72; }
    else { X.mx = side * 0.65; X.my = 0.5; }
    if (X.style === "open" && Math.abs(X.mx) > 0.15 && !(num(M.side) && M.side) && !(RP && RP.side)) X.side = side = Math.sign(X.mx);
    if (num(M.head)) { X.dx = Math.cos(M.head); X.dy = Math.sin(M.head); }
    else if (end) { X.dx = end.hx; X.dy = end.hy; }
    else [X.dx, X.dy] = X.style === "open" ? unit(side * 0.35, 0.94) : X.style === "cross" ? unit(side * 0.8, 0.6) : unit(-side * 0.35, 0.94);
    X.v = num(M.v) && M.v > 0 ? M.v : X.style === "open" ? 4.8 : X.style === "cross" ? 3.9 : 3.2;
    const a = dropAt(s, X, X.T - 0.15), ax = a.x, ay = a.y, b = dropAt(s, X, X.T);
    X.qvx = (b.x - ax) / 0.15; X.qvy = (b.y - ay) / 0.15;
    X.reverse = X.style === "open" && (M.pivot ? M.pivot === "reverse" : X.kind === "run" && REVERSE.has(X.run));
    X.way = X.style === "open" ? (X.reverse ? side : -side) : -X.from;
    X.one = M.hands === 1 || M.hands === 2 ? M.hands === 1 : X.style === "open" && X.kind === "run";
    X.near = M.near === 1 || M.near === -1 ? M.near : nearOf(X);
    if (num(M.t0) && num(M.t1) && M.t1 > M.t0) {
      X.pre = clamp(M.t - M.t0, 0.05, 0.3); X.post = clamp(M.t1 - M.t, 0.04, 0.25);
      if (early) { X.pre = 0.18; X.post = 0.08; }
      else if (X.option && M.given != null && (M.early || waited)) {
        // The decision rewrote the window it was laid out with.
        X.pre = X.reads ? 0.12 : 0.18; X.post = X.reads ? 0.14 : 0.08;
      }
    } else { X.pre = X.kind === "run" ? 0.1 : 0.18; X.post = 0.08; }
    if (num(M.reach) && num(M.t0)) X.lead = clamp(X.T - X.pre - M.reach, 0.15, 0.45);
    if (num(M.go)) X.leaves = M.go;
    X.mid = meetShift(X);
    X.rel = Math.hypot(X.dx * X.v - X.qvx, X.dy * X.v - X.qvy);
  } else {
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
      X.one = true; X.near = side;
    } else {
      // Opens toward the back as he comes. Crossing in front, the back has
      // the quarterback on his other side.
      X.way = -X.from;
      X.near = X.style === "cross" ? -X.from : X.from;
      if (X.style === "side" && !M) { X.mx = off; X.my = H.y - E.y; }
    }
    if (M && X.kind === "run" && mate.home) {
      X.fore = foreseeMesh(s, mate, X);
      if (X.fore) {
        const wide = X.run === "wideZone";
        if (X.style === "cross") { [X.dx, X.dy] = unit(side * (wide ? 0.92 : 0.8), wide ? 0.4 : 0.6); X.v = wide ? 3.6 : 3.3; }
        else if (X.style === "side") { [X.dx, X.dy] = unit(-side * 0.45, 0.9); X.v = 2.8; }
        else { [X.dx, X.dy] = unit(X.fore.vx, X.fore.vy); X.v = Math.hypot(X.fore.vx, X.fore.vy); }
        X.rel = X.v;
      }
    }
  }
  if (X.kind === "shovel") {
    const r = s.offense.find((p) => p.routeKey === "shovel"), h = r && (r.home || r);
    X.flipSide = !h ? 0 : X.option && num(s.ballX) ? -Math.sign(h.x - s.ballX) || 1 : -Math.sign(h.x - A.x);
  }
  const C = s.carryOut;
  if (C && num(C.x) && num(C.y)) {
    X.carried = true; X.cx = C.x - X.ex; X.cy = C.y - X.ey;
    if (num(C.t1) && num(C.t0) && C.t1 > C.t0) X.carryFor = clamp(C.t1 - C.t0, 0.5, 2.5);
    // A carry-out cut short once he arrives keeps the time it was given.
    if (C.shape || num(C.peak)) X.carryFor = clamp(0.35 + Math.hypot(X.cx, X.cy) / (C.peak > 0 ? C.peak : 4), 1.1, 1.7);
    // A called run's carry-out swells along an arc of its own length.
    if (M && M.kind === "handoff" && C.shape && num(C.t0) && num(C.t1) && C.t1 > C.t0) { X.arc = true; X.carryFor = arcFor(C); }
  } else if (X.laid) {
    X.cx = -side * 2; X.cy = X.style === "open" ? -3 : -0.3; X.carryFor = 1.4;
  } else {
    // Away from where the back goes. Where he crosses in front, a step
    // back out of his way.
    if (X.style === "side" && side !== X.from) { X.cx = X.from * 0.45; X.cy = -0.85; }
    else { X.cx = -side * 1.0; X.cy = -0.4; }
    X.carryFor = 1.0;
  }
  if (M && (X.laid || X.fore)) MADE.set(M, X);
  return X;
}

// How long an arced carry-out lasts. Its end is settled as the ball goes.
const arcFor = (C) => clamp(C.t1 - C.t0 - 0.05, 1.0, 2.6);

// On a boot that opened toward the fake, when his path bends out toward
// the boot side. He spins on through until then. NaN on any other.
function rollOf(s, X) {
  const L = s.dropPath;
  if (!X.boot || X.style !== "open" || X.way !== X.boot || !Array.isArray(L) || L.length < 3 || !num(L[1].t)) return NaN;
  const end = L[L.length - 1].t;
  for (let t = X.T + 0.2; t < Math.min(end, X.T + 1.6); t += 0.05) {
    const a = dropAt(s, X, t - 0.1), ax = a.x, ay = a.y, b = dropAt(s, X, t + 0.1), dx = b.x - ax, dy = b.y - ay;
    if (Math.hypot(dx, dy) > 0.3 && dx * X.boot > 0 && Math.abs(bearing(dx, dy)) < 2.4) return t;
  }
  return NaN;
}

// Which of the back's arms is nearer the quarterback: +1 left, -1 right.
function nearOf(X) {
  const c = X.dx * -X.my - X.dy * -X.mx;
  return Math.abs(c) < 0.05 ? (X.style === "cross" ? -X.from : X.from) : c > 0 ? 1 : -1;
}

// Seconds off the planned moment at which the back's pocket passes nearest
// the quarterback. Where the two pass fast, the ball is shared about then.
function meetShift(X) {
  const rx = X.dx * X.v - X.qvx, ry = X.dy * X.v - X.qvy, r2 = rx * rx + ry * ry;
  if (r2 < 4) return 0;
  const px = X.mx + X.dx * 0.3, py = X.my + X.dy * 0.3;
  return clamp(-(px * rx + py * ry) / r2, -0.12, 0.12);
}

// When he pulled the ball, or -1 while he has not. On a tape this may lie ahead.
export function keptAt(X, s, F, mem) {
  const d = s.drop, M = meshOf(s), old = replayed(s, F.ctx) || !!mem.old;
  if (X.kind === "fake") return X.T;
  if (X.kind === "run" || givenAt(s) >= 0) return -1;
  if (M && M.given === false) return X.option ? settledAt(s, M) : M.t;
  // A planned option says so itself, also when he waits for the back.
  if (X.option && M && M.given == null && !old && s.phase === "live" && s.t < X.T + 0.7) return -1;
  if (X.kind === "read") {
    const rec = recordOf(s, F.tape), sc = s.scramble || (rec && rec.state.scramble);
    if (s.optionKeep || (!old && s.qbPulled)) {
      if (sc && num(sc.t0)) return (mem.kept = sc.t0);
      if (mem.kept >= 0) return mem.kept;
      // A tape that hides when he kept it: once he is seen going.
      if (old) {
        if (X.kept === -2) X.kept = keptOnTape(s, X, F.tape);
        if (X.kept >= 0) return (mem.kept = X.kept);
        return s.t >= X.T - 0.02 ? (mem.kept = Math.min(s.t, X.T)) : -1;
      }
      return (mem.kept = s.t);
    }
    return -1;
  }
  let at = X.T;
  const ti = s.throwInfo;
  if (X.kind === "shovel") {
    // He rides on until the flip is called for.
    const called = old ? (ti ? ti.commandT ?? ti.t : Infinity) : s.throwQueue ? s.throwQueue.t0 ?? s.t : Infinity;
    at = Math.max(X.T, Math.min(called, (d.shovel || X.T) - 0.05));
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
  const t = s.t, old = replayed(s, F.ctx) || !!mem.old;
  const G = X.kind === "fake" ? -1 : givenAt(s), P = keptAt(X, s, F, mem);
  const T = X.T;
  // Kept just before a zone read's mesh, he rides it out first.
  const D = G >= 0 ? G : P >= 0 ? (X.reads && X.kind === "read" && P >= T - LATE ? Math.max(P, T + RIDES) : P) : T;
  K.known = G >= 0 ? "give" : P >= 0 ? "keep" : "";
  K.D = D;

  const open = X.style === "open", fake = X.kind === "fake", run = X.kind === "run";
  // Seconds the ball is shared, reached out and brought back.
  let ride = fake ? 0.2 : open ? (run ? 0.13 : 0.2) : X.style === "cross" ? 0.2 : run ? 0.17 : 0.17;
  let reach = X.lead ? clamp(X.lead + 0.16, 0.34, 0.44) : open ? 0.42 : 0.4, pull = fake ? 0.36 : 0.28;
  let after = fake ? 0.05 : run ? (open ? 0.07 : 0.08) : 0.06;
  const first = X.under ? X.snap + 0.12 : X.snap - (run || fake ? 0.02 : 0.06);

  // Nominal, from the planned moment.
  if (fake) { ride = clamp(1.3 / X.rel, 0.16, 0.22); after = ride * 0.55; }
  let c0 = T + (run || fake ? after : 0) - ride;
  if (X.laid) {
    ride = clamp(X.pre + X.post, 0.14, 0.36);
    if (run || fake) {
      // Fast past each other, the shared stretch is short and centred on
      // where the pocket passes.
      ride = clamp(Math.min(Math.max(ride, 0.16), (fake ? 1.7 : 1.3) / Math.max(X.rel, 1)), 0.14, fake ? 0.26 : open ? 0.18 : 0.24);
      // Out of the gun a fake is shown while the back is still coming.
      // A fake is let go before the back has carried it round behind him.
      const mid = T + X.mid * (open ? 1 : 0.5) - (fake ? (open ? 0.04 : 0.1) : 0);
      c0 = mid - ride * (fake ? 0.45 : 0.55);
      after = c0 + ride - T;
    } else {
      // The pocket passes before the back does, so most of it comes early.
      const pre = X.style === "cross" ? clamp(X.pre - Math.min(0, X.mid) * 0.3, 0.14, 0.2) : clamp(X.pre, 0.12, 0.15);
      c0 = T - pre; after = Math.min(X.post, X.mid < -0.06 ? 0.05 : 0.07);
      ride = pre + after;
    }
  } else {
    const win = meshOf(s);
    if (win && !fake && num(win.t1) && num(win.t0)) {
      ride = clamp(lerp(ride, clamp(win.t1 - win.t0, 0.16, 0.5) * (open ? 0.4 : 0.65), 0.5), 0.1, 0.3);
      c0 = T + (run ? after : 0) - ride;
    }
  }
  let r0 = c0 - reach;
  if (r0 < first) {
    // Little time between the catch and the mesh: share it out.
    const room = Math.max(0.06, T - first);
    r0 = first;
    reach = Math.min(reach, Math.max(0.1, room * 0.55, T - first - ride));
    c0 = Math.max(c0, r0 + reach);
  }
  K.r0 = r0; K.c0 = c0; K.reach = reach;

  // Release from the shared ball.
  let c1;
  K.feed = 0;
  if (K.known === "give") {
    const short = Math.max(0, ride - (D - c0));
    c1 = D + (run ? clamp(after, 0.04, 0.16) : clamp(short, Math.min(0.05, Math.max(0.03, after)), Math.max(0.05, after)));
    // Given before it was ever out: fed across at once.
    if (D < c0) { K.feed = 0.16; c1 = Math.max(c1, D + 0.2); }
  } else if (fake) c1 = Math.max(c0 + 0.08, D + after);
  // Kept on time, the ball rides a moment longer.
  else c1 = X.laid && Math.abs(D - T) < 0.04 && X.kind !== "shovel" ? D + Math.min(after, 0.05) : D;
  K.c1 = c1;

  // The throw that follows.
  K.rel = Infinity; K.flip = false; K.hurry = 0; K.wind = Infinity;
  const ti = s.throwInfo;
  // Live out of a planned option or a fake, the release first planned is kept to.
  const eased = X.option || (fake && !!X.laid), heard = fake ? t : Math.max(D, t);
  K.quick = false;
  const live = eased && !old && K.known === "keep";
  if (live && mem.due > 0) {
    K.rel = mem.due; K.flip = !!mem.flip;
    // A flip held back a moment longer is still to come.
    if (K.flip && ti && num(ti.t)) K.rel = mem.due = ti.t;
    else if (K.flip && s.throwQueue && num(s.throwQueue.releaseT)) K.rel = mem.due = Math.max(mem.due, s.throwQueue.releaseT);
    else if (K.flip && !s.throwQueue) { K.rel = Infinity; K.flip = false; mem.due = 0; }
    if (!K.flip && K.rel < Infinity) K.wind = K.rel - 0.4;
  } else if (ti && num(ti.t) && (old || t >= ti.t - 1e-6)) {
    K.rel = ti.t; K.flip = isFlip(s);
    const W = !K.flip && m ? planOf(s, m.seed, m.frame.k) : null;
    K.wind = W && num(W.from) ? W.from : ti.t - 0.4;
    if (live) { mem.due = ti.t; mem.flip = K.flip; mem.heard = heard; }
  } else {
    const q = !old && s.throwQueue;
    if (q && s.byId && s.byId[q.id]) {
      K.flip = s.byId[q.id].routeKey === "shovel";
      if (live) {
        mem.due = K.rel = Math.max(t, num(q.releaseT) ? q.releaseT : num(s.drop.ride) ? s.drop.ride : t);
        mem.flip = K.flip; mem.heard = heard;
        if (!K.flip) K.wind = K.rel - 0.4;
      } else if (!K.flip && K.known === "keep") {
        // A throw held for later leaves time to finish the pull.
        const due = num(q.releaseT) ? q.releaseT : num(s.drop.ride) ? Math.max(s.drop.ride, t) : t;
        if (due - t < 0.4) K.hurry = 1;
      }
    } else if (!old && F.windup && K.known === "keep") K.hurry = 1;
  }
  // Thrown before there was time to show the ball at all.
  K.skip = old && K.known === "keep" && !fake && !K.flip && (K.rel <= T + 0.02 || K.rel - K.r0 < 0.45);
  const from = live && mem.due > 0 ? mem.heard : D;
  if (K.known === "keep" && K.rel < Infinity && !K.flip && eased) {
    // Out of a planned mesh the ball comes straight back up to throw.
    // Known ahead, a quick one is pulled a touch sooner.
    const soonest = old ? (fake ? Math.min(K.c1, Math.max(K.r0, K.rel - 0.3)) : Math.min(D, Math.max(K.c0 + 0.08, D - 0.1))) : Math.min(K.c1, from);
    K.c1 = Math.max(soonest, Math.min(K.c1, K.rel - 0.32));
    // A pull already under way keeps its pace.
    if (from <= K.c1 + 0.02 || !live) pull = clamp((K.rel - K.c1) * 0.6, 0.12, pull);
  } else if (K.known === "keep" && K.rel < Infinity && !K.flip) {
    // Out of the mesh in time to throw.
    const latest = Math.max(K.r0, K.rel - 0.3);
    if (K.c1 > latest) K.c1 = Math.max(latest, Math.min(K.c1, K.rel - 0.22));
    pull = clamp((K.rel - K.c1) * 0.55, 0.1, pull);
  }
  if (K.known === "keep" && K.flip && K.rel < Infinity) {
    pull = clamp((K.rel - K.c1) * 0.7, 0.1, pull);
    // Live, a flip called for at once is still shown coming.
    K.flipAt = live && mem.due > 0 ? Math.max(K.rel, mem.heard + 0.12) : K.rel;
    K.flipIn = live && mem.due > 0 ? mem.heard : -Infinity;
  }
  K.pull = pull; K.p1 = K.c1 + pull;
  K.out = t >= (K.known === "keep" ? Math.min(D, K.c1) : D) - 1e-6 ? K.known : "";
  // Never reached out at all.
  K.none = K.known === "keep" && K.c1 <= K.r0 + 0.04;

  // When the body turns back to whatever comes next, and when it is gone.
  if (K.known === "give") {
    const C = X.arc ? s.carryOut : null;
    if (C && num(C.t0) && num(C.t1) && C.t1 > C.t0) X.carryFor = arcFor(C);
    // Straight away from the mesh.
    K.b0 = K.c1 + (open ? 0.02 : 0.04); K.b1 = K.c1 + (open ? (X.reverse ? 0.5 : 0.55) : 0.55);
    K.e0 = Math.max(K.b1, D + X.carryFor + (X.carried ? 0.1 : 0.05)); K.e1 = K.e0 + 0.45;
  } else if (K.known === "keep") {
    if (fake) {
      const spin = X.boot ? clamp(X.top - K.c1 - 0.3, 0.8, 1.1) : open ? 0.45 : 0.35;
      K.b0 = K.c1 + (X.boot ? 0.02 : 0.05); K.b1 = K.b0 + spin;
      K.e0 = X.boot ? K.b1 - 0.2 : K.c1 + 0.32; K.e1 = K.e0 + 0.35;
      if (num(X.roll)) {
        // Spins through and keeps him until the legs beneath roll out too.
        K.e0 = clamp(X.roll + 0.3, K.c1 + 0.6, K.c1 + 1.3); K.e1 = K.e0 + 0.4;
        K.b1 = Math.max(K.b0 + 0.7, K.e0 + 0.1);
      }
    } else if (X.kind === "read") { K.b0 = K.c1; K.b1 = K.c1 + 0.3; K.e0 = K.c1 + 0.14; K.e1 = K.e0 + 0.28; }
    else if (X.kind === "shovel" && (K.flip || K.rel === Infinity)) {
      const end = K.flip && K.rel < Infinity ? K.flipAt + 0.45 : Math.max(K.p1 + 0.3, (s.drop.shovel || K.D) + 0.5);
      K.b0 = K.c1; K.b1 = K.c1 + 0.3; K.e0 = end; K.e1 = end + 0.35;
    } else { K.b0 = K.c1 + 0.04; K.b1 = K.c1 + (open ? 0.5 : 0.42); K.e0 = K.c1 + (open ? 0.3 : 0.2); K.e1 = K.e0 + 0.32; }
    if (K.rel < Infinity && !K.flip && eased) {
      const go = live && mem.due > 0 ? Math.max(K.c1, from) : K.c1;
      const lim = Math.max(go + 0.22, Math.min(K.rel - 0.04, Math.max(K.wind + 0.25, K.p1 + 0.12)));
      if (K.e1 > lim) {
        K.e1 = lim; K.e0 = Math.max(go, Math.min(K.e0, lim - 0.26));
        if (go <= K.b0) { K.b0 = Math.min(K.b0, K.e0); K.b1 = Math.min(K.b1, lim); K.quick = fake && K.b1 - K.b0 < 0.6; }
      }
    } else if (K.rel < Infinity && !K.flip) {
      const lim = Math.max(K.c1 + 0.12, Math.min(K.rel - 0.08, Math.max(K.wind + 0.2, K.p1 + 0.1)));
      if (K.e1 > lim) {
        K.e1 = lim; K.e0 = Math.max(K.c1, Math.min(K.e0, lim - 0.22));
        K.b1 = Math.min(K.b1, lim); K.b0 = Math.min(K.b0, K.b1 - 0.12);
      }
    }
  } else { K.b0 = K.b1 = K.e0 = K.e1 = Infinity; }
  // A planned option's back still runs by, so the two are kept apart.
  if (K.skip && X.option) { K.none = true; K.c1 = Math.min(K.c1, K.r0); K.p1 = K.c1; K.b0 = K.b1 = K.e0 = K.e1 = -1; }
  return K;
}

export const createClock = () => ({ known: "", out: "", D: 0, r0: 0, c0: 0, c1: 0, p1: 0, reach: 0.3, pull: 0.25, feed: 0, none: false, skip: false, quick: false, flipAt: Infinity, flipIn: -Infinity, rel: Infinity, wind: Infinity, flip: false, hurry: 0, b0: 0, b1: 0, e0: 0, e1: 0 });

// How far the ball has been reached out by `t`, before any pull.
export function reachAt(K, t) {
  // Out briskly, then held for him to run onto.
  const u = clamp((t - K.r0) / Math.max(0.05, K.c0 - K.r0), 0, 1), e = 1 - (1 - u) * (1 - u);
  const a = lerp(e, e * e * (3 - 2 * e), 0.35) * 0.8 + 0.2 * u * u * (3 - 2 * u);
  return K.feed > 0 ? Math.max(a, smooth(K.D, K.D + K.feed, t)) : a;
}
// How far it has come back after a pull.
export function pullAt(K, t) {
  if (K.known !== "keep") return 0;
  // Comes straight back in, easing home.
  const u = clamp((t - K.c1) / Math.max(0.05, K.p1 - K.c1), 0, 1);
  return lerp(u, u * u * (3 - 2 * u), 0.7);
}

// Where the planned drop has the quarterback.
const AT = { x: 0, y: 0 };
export function dropAt(s, X, t) {
  const L = s.dropPath;
  if (Array.isArray(L) && L.length > 1 && num(L[1].t)) return pathAt(L, t, AT);
  const u = smooth(X.go, Math.max(X.go + 0.1, X.top), t);
  AT.x = lerp(X.ax, X.ex, u); AT.y = lerp(X.ay, X.ey, u);
  return AT;
}
