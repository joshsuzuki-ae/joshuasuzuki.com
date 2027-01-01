// The break a receiver means to make, read from the route the simulation
// gave him. Pass the result to animator.update() as `route`.
//
//   const hint = createBreakHint();
//   inp.route = routeBreak(hint, player, simState);            // live
//   inp.route = routeBreak(hint, player, simState, true);      // on a replay
//
// This only reads simulation state. Only the route of one of the offense's
// own receivers is ever read: defenders' assignments, pursuit and the run
// after the catch get no hint. A route the simulation may convert according
// to the coverage, or one its receiver busted, is released only once he is
// visibly turning, so the animation never gives it away early.
import { wrap, clamp } from "./locomotion/math.js";
import { measured } from "./sim-read.js";

export const MIN_BREAK = 0.6; // radians; gentler bends are run through as curves
const INTO = 4.5, OUT = 3; // yards before and after a corner it counts for
const CHAIN = 3.2; // yards; corners closer than this that bend one way are one break

const dirOf = (a, b) => Math.atan2(b.y - a.y, b.x - a.x);
const gap = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);

// out:   heading out of the break (world radians)
// turn:  signed angle of the whole break, positive to the left
// ahead: yards to the corner, negative once past it
// run:   yards from the corner to where the route stops, or Infinity
// stem:  yards of straight running into the corner
// sure:  false while the coverage may still have him stop at the corner
// plain: false when the coverage may change what he does at the corner
export const createBreakHint = () => ({ out: 0, turn: 0, ahead: 0, run: Infinity, stem: 0, sure: true, plain: true });

// Angle turned at corner i, 0 at the end of the route or on a degenerate leg.
function corner(pts, home, i) {
  const a = i ? pts[i - 1] : home, w = pts[i], b = pts[i + 1];
  if (!a || !w || !b || w.stop || gap(a, w) < 0.3 || gap(w, b) < 0.3) return 0;
  return wrap(dirOf(w, b) - dirOf(a, w));
}
const joins = (pts, home, i) => {
  const t0 = corner(pts, home, i), t1 = corner(pts, home, i + 1);
  return Math.abs(t0) > 0.15 && Math.abs(t1) > 0.15 && t0 * t1 > 0 && Math.abs(t0 + t1) < 2.8 && gap(pts[i], pts[i + 1]) < CHAIN;
};

// `o` is filled and returned, or null comes back when there is no break to
// act on. On a replay the same players are moved along their old path after
// the route has been run, so `replay` finds the corner by position. `into`
// is how many yards before a corner it is told.
export function routeBreak(o, p, s, replay = false, into = INTO) {
  const r = p.route, pts = r && r.pts;
  if (!pts || pts.length < 2 || r.block || r.stalk || p.side === "D" || p.pos === "QB" || p.pos === "OL") return null;
  if (p.screenBlock || (s.phase !== "live" && s.phase !== "air")) return null;
  if (s.scramble && (s.scramble.t0 === undefined || s.t - s.scramble.t0 > 0.3)) return null;
  const ball = s.ball;
  if (s.phase === "air" && ball && ball.targetId === p.id && !ball.throwaway) return null;
  if (!replay && (p.status !== "route" || r.sideline)) return null;
  if (Math.hypot(p.vx || 0, p.vy || 0) < 1.5) return null;
  const now = Math.atan2(p.vy, p.vx), home = p.home, last = pts.length - 2;
  const covert = !!r.vsMan || !!p.busted || (!!p.routeKey && !!r.key && r.key !== p.routeKey && !p.jetSnap);
  let best = Infinity;
  for (let i = 0; i <= last; i++) {
    if (pts[i].stop) break;
    let j = i;
    while (j < last && joins(pts, home, j)) j++;
    const from = i; i = j;
    if (!replay && (from > r.idx || j < r.idx - 2)) continue;
    const a = from ? pts[from - 1] : home, w = pts[from], e = pts[j], b = pts[j + 1];
    if (!a || gap(a, w) < 0.8 || gap(e, b) < 0.3) continue;
    const way = dirOf(a, w), out = dirOf(e, b);
    let turn = wrap(out - way);
    // Near a half turn, the first corner says which way round he goes.
    const lead = corner(pts, home, from);
    if (Math.abs(turn) > 2.6 && lead * turn < 0) turn += Math.sign(lead) * 2 * Math.PI;
    const size = Math.abs(turn), sign = turn < 0 ? -1 : 1;
    if (size < MIN_BREAK) continue;
    let run = Infinity, walk = 0;
    for (let k = from + 1; k < pts.length && walk < 12; k++) { walk += gap(pts[k - 1], pts[k]); if (pts[k].stop) { run = walk; break; } }
    // Coming back a step to settle is a stop, not a cut.
    if (run < 2) continue;
    const gone = wrap(now - way) * sign;
    if (gone < -0.5 || gone > size + 0.5) continue; // off his route
    const past = replay ? gone > size * 0.5 : from < r.idx;
    const d = !past ? gap(p, w) : replay ? Math.min(gap(p, w), gap(p, e)) : j < r.idx ? gap(p, e) : 0;
    if (d > (past ? OUT : into)) continue;
    if (past && (gone > size - 0.35)) continue; // already through it
    // Withheld until the body is already a visible way round.
    if ((covert || w.window || b.window || (!replay && p.contact)) && (!past || gone < 0.25)) continue;
    const rank = past ? -1 : d;
    if (rank >= best) continue;
    best = rank;
    o.out = out; o.turn = turn; o.ahead = past ? -d : d; o.run = run;
    let stem = gap(a, w);
    for (let k = from - 1; k >= 0 && Math.abs(corner(pts, home, k)) < 0.3; k--) { const q = k ? pts[k - 1] : home; if (!q) break; stem += gap(q, pts[k]); }
    o.stem = stem;
    o.sure = !(w.settleVsZone || e.settleVsZone) || (past && gone >= 0.25);
    o.plain = !(covert || r.check || w.window || b.window || w.settleVsZone || e.settleVsZone || (!replay && p.contact));
  }
  return best < Infinity ? o : null;
}

// ---- The whole break, about a second ahead.
// planBreak() tells every break of a route, stops included, and keeps one
// he still runs after the ball was thrown to him. It reads the simulation's
// planned breaks (p.breaks) where a body has them and works the same
// figures out from the route's waypoints where it has not. Unlike
// routeBreak() it also tells breaks the coverage decides, marked `covert`:
// whoever draws one must keep its direction hidden in live play.

const TAU = 2 * Math.PI;
const WIDE = 160 / 3, EDGE = 2.5, BACK = 110 - 1.8; // field width, where lateral routes pull up, end of the field
const SOON = 1.15; // seconds ahead a break is told
const LATE = 0.9; // seconds after the plant it is still told
const fin = Number.isFinite, NO_ATTRS = Object.freeze({});

// key:    the same for one break from frame to frame
// kind:   "speed" | "square" | "stop"; style: "sharp" | "round"
// x, y:   the corner; in, out, turn: headings and the signed angle
// until:  seconds to the plant, negative after it
// brake:  seconds he slows for before the plant
// after:  seconds from the plant until he is through it
// vIn, vCut: speed going in and at the plant
// back:   yards he comes back after a stop
// stem:   yards run into it
// covert: the coverage decides it; maybe: he may not slow for it at all
// known:  read from p.breaks; thrown: the ball is on its way to him
// edge:   pulled up at the sideline
export const createBreakPlan = () => ({ key: -1, kind: "", style: "sharp", x: 0, y: 0, in: 0, out: 0, turn: 0, until: 0, brake: 0, after: 0.6,
  vIn: 0, vCut: 0, back: 0, stem: 0, decel: 8, covert: false, maybe: false, known: false, thrown: false, edge: false, settled: false });

// The angle from `from` to `to`, taken the way `sign` says when near a half turn.
export function turnToward(from, to, sign) {
  let t = wrap(to - from);
  if (sign && t * sign < -2.4) t += sign * TAU;
  return t;
}

// Where a ball thrown to him will come down, or null.
function thrownTo(p, s) {
  if (s.phase !== "air") return null;
  const ti = s.throwInfo, b = s.ball;
  const id = ti ? ti.targetId : b && b.targetId;
  if (id == null || id !== p.id || (ti && ti.throwaway) || (b && b.throwaway)) return null;
  const at = (b && b.target) || (ti && ti.aim);
  return at && fin(at.x) && fin(at.y) ? at : null;
}

// Heading from (x, y) back toward the passer.
function toPasser(s, x, y, way) {
  const ti = s.phase === "air" ? s.throwInfo : null, q = (ti && ti.qb) || s.qb;
  const qx = q && fin(q.x) ? q.x : fin(s.ballX) ? s.ballX : WIDE / 2;
  const qy = q && fin(q.y) ? q.y : fin(s.los) ? s.los - 6 : y - 10;
  return Math.hypot(qx - x, qy - y) > 0.5 ? Math.atan2(qy - y, qx - x) : way + Math.PI;
}

// `slowing`: he is visibly braking, so a spot he only might sit at counts.
export function planBreak(o, p, s, replay = false, soon = SOON, slowing = false) {
  if (!p || !s || p.side === "D" || p.pos === "QB" || p.pos === "OL") return null;
  if (s.phase !== "live" && s.phase !== "air") return null;
  const r = p.route;
  if (p.screenBlock || p.block || (r && (r.block || r.stalk || r.legal))) return null;
  const L = p.breaks;
  if (Array.isArray(L)) {
    const got = planned(o, L, p, s, replay, soon);
    if (got || L.length) return got;
  }
  return worked(o, p, s, replay, soon, slowing);
}

function planned(o, L, p, s, replay, soon) {
  const t = s.t, v = Math.hypot(p.vx || 0, p.vy || 0);
  let b = null, at = -1;
  for (let i = 0; i < L.length; i++) {
    const k = L[i];
    if (!k || !fin(k.t) || !fin(k.x) || !fin(k.y)) continue;
    if (k.off != null && fin(k.off) && t >= k.off) return null;
    const done = fin(k.doneT) ? Math.max(k.doneT, k.t + 0.5) : k.t + 0.6;
    if (t > Math.max(done, k.t + (k.kind === "stop" ? 1.3 : LATE))) continue;
    // A break just made gives way once the next one is close.
    const n = L[i + 1];
    if (t > k.t + 0.25 && n && fin(n.t) && n.t - t < 0.6 && t - k.t > (n.t - k.t) * 0.4) continue;
    b = k; at = i; break;
  }
  if (!b) return null;
  let until = b.t - t;
  if (!replay && p.brk === b && fin(p.brkIn) && until > -0.2) until = p.brkIn;
  const brake = fin(b.brakeT) ? clamp(b.t - b.brakeT, 0, 2) : 0;
  if (until > Math.max(soon, brake + 0.3)) return null;
  const dx = b.x - p.x, dy = b.y - p.y, d = Math.hypot(dx, dy);
  const way = fin(b.in) ? b.in : d > 0.3 && until > 0 ? Math.atan2(dy, dx) : Math.atan2(p.vy || 0, p.vx || 0);
  let out = fin(b.out) ? b.out : fin(b.turn) ? way + b.turn : way;
  let turn = fin(b.turn) ? b.turn : wrap(out - way);
  const kind = b.kind === "speed" || b.kind === "square" || b.kind === "stop" ? b.kind : Math.abs(turn) < 1.05 ? "speed" : Math.abs(turn) < 2.1 ? "square" : "stop";
  // A body moved off its route (a drill, a shove) makes no break.
  const A = p.attrs || NO_ATTRS, top = A.speed > 0 ? A.speed : 9.5;
  const vIn = b.vIn > 0 ? b.vIn : Math.max(v, 4), vCut = fin(b.vCut) && b.vCut >= 0 ? b.vCut : kind === "stop" ? 1 : vIn * (kind === "speed" ? 0.95 : 0.7);
  const slack = 3 + 0.25 * vIn;
  if (until > 0) {
    if (d > Math.max(v, vIn) * until + slack + 1) return null;
    if (v > 2.5 && until > 0.5 && Math.abs(wrap(Math.atan2(p.vy, p.vx) - way)) > 0.9) return null;
    if (v < 1 && until > 0.3 && d > 2) return null;
  } else if (d > Math.max(v, vIn, 3) * -until + slack) return null;
  if (kind === "stop" && Math.abs(turn) < 0.8) {
    // A settle with no way back of its own turns to the passer.
    out = toPasser(s, b.x, b.y, way); turn = turnToward(way, out, 0);
  }
  const decel = A.decel > 0 ? A.decel : 6;
  o.key = 1000 + at; o.kind = kind; o.style = b.style === "round" ? "round" : "sharp";
  o.x = b.x; o.y = b.y; o.in = way; o.out = out; o.turn = turn; o.until = until;
  o.brake = brake; o.after = fin(b.doneT) ? clamp(b.doneT - b.t, 0.3, 1.5) : 0.6;
  o.vIn = vIn; o.vCut = Math.min(vCut, vIn); o.decel = decel;
  o.covert = !!b.covert; o.maybe = !!b.covert; o.known = true; o.thrown = !!thrownTo(p, s); o.edge = false;
  o.settled = !!b.settled && until < 0;
  o.stem = fin(s.los) ? Math.max(0, b.y - s.los) : 10;
  o.back = kind === "stop" ? (o.stem > 9 ? 1.6 : 0.6) : 0;
  if (kind === "stop" && p.route && p.route.pts && fin(b.idx)) {
    const w = p.route.pts[b.idx], n = p.route.pts[b.idx + 1];
    if (w && n && n.stop && gap(w, n) < 6) o.back = gap(w, n);
  }
  if (o.vIn > top * 1.3) o.vIn = top;
  return o;
}

// Seconds to cover `d` yards from speed v, braking at `dec` down to `end`.
function timeIn(d, v, end, dec) {
  if (d <= 0) return 0;
  v = Math.max(v, 1);
  if (end >= v) return d / v;
  const room = (v * v - end * end) / (2 * dec);
  if (d >= room) return (d - room) / v + (v - end) / dec;
  // Less room than that: arrive sooner and faster.
  const arrive = Math.sqrt(Math.max(end * end, v * v - 2 * dec * d));
  return (2 * d) / (v + arrive);
}

// The same for the older steering, which brakes to rest at the corner
// itself and lets go `short` yards before it.
function timeOld(d, v, short, dec) {
  v = Math.max(v, 1);
  const go = d - short;
  if (go <= 0) return 0;
  const end = Math.min(v, Math.sqrt(2 * dec * Math.max(0.02, short - 0.05)));
  const room = (v * v - end * end) / (2 * dec);
  if (go >= room) return (go - room) / v + (v - end) / dec;
  return (2 * go) / (v + Math.max(end, Math.sqrt(Math.max(0, v * v - 2 * dec * go))));
}

function worked(o, p, s, replay, soon, slowing) {
  const r = p.route, pts = r && r.pts, home = p.home;
  if (!pts || !pts.length || !home || r.check || r.key === "screen" || r.key === "bubble" || r.key === "shovel") return null;
  if (s.scramble && (s.scramble.t0 === undefined || s.t - s.scramble.t0 > 0.3)) return null;
  const aim = thrownTo(p, s);
  if (!replay && !aim && p.status !== "route" && p.status !== "settled") return null;
  const A = p.attrs || NO_ATTRS, soft = measured(s);
  const top = (A.speed > 0 ? A.speed : 9.5) * (r.pace > 0 ? r.pace : 1), dec = A.decel > 0 ? A.decel : soft ? 5.7 : 16;
  const v = Math.hypot(p.vx || 0, p.vy || 0), now = Math.atan2(p.vy || 0, p.vx || 0);
  const covert = !!r.vsMan || !!p.busted || (!!p.routeKey && !!r.key && r.key !== p.routeKey && !p.jetSnap);
  const held = !replay && !!p.contact;
  const n = pts.length, reach = Math.max(v, 5) * soon + 2;
  let best = Infinity;
  for (let i = 0; i < n; i++) {
    const w = pts[i], a = i ? pts[i - 1] : home;
    if (!w) break;
    const ends = !!w.stop;
    let j = i;
    if (!ends) {
      while (j < n - 2 && joins(pts, home, j)) j++;
    }
    const from = i; i = j;
    const e = pts[j], b = pts[j + 1];
    const leg = gap(a, w);
    if (leg < 0.8) { if (ends) break; continue; }
    const way = dirOf(a, w), cx = Math.cos(way), cy = Math.sin(way);
    let kind, out, turn, back = 0, maybe = false;
    const first = ends ? 0 : Math.abs(corner(pts, home, from));
    if (ends) {
      kind = "stop"; out = toPasser(s, w.x, w.y, way); turn = turnToward(way, out, 0);
    } else if (b && b.stop && gap(e, b) < 5 && (Math.abs(wrap(dirOf(e, b) - way)) > 1.2 || gap(e, b) < 2)) {
      kind = "stop"; back = gap(w, b); out = dirOf(w, b); turn = wrap(out - way);
      const lead = corner(pts, home, from);
      if (Math.abs(turn) > 2.6 && lead * turn < 0) turn += Math.sign(lead) * TAU;
      i = n; // the route ends there
    } else if (b && gap(e, b) >= 0.3) {
      out = dirOf(e, b); turn = wrap(out - way);
      const size = Math.abs(turn);
      if (size < 0.5) {
        // Straight through a spot where he may sit against zone.
        if (!w.settleVsZone || !slowing) continue;
        kind = "stop"; maybe = true; out = toPasser(s, w.x, w.y, way); turn = turnToward(way, out, 0);
      } else if (size > 2.1) { kind = "stop"; back = 3; }
      else kind = (soft ? size >= 1.05 : first > Math.PI / 4 && size >= 1.05) ? "square" : "speed";
    } else {
      if (w.settleVsZone && !b && slowing) { kind = "stop"; maybe = true; out = toPasser(s, w.x, w.y, way); turn = turnToward(way, out, 0); }
      else break;
    }
    const dx = w.x - p.x, dy = w.y - p.y, d = Math.hypot(dx, dy);
    const stop = kind === "stop";
    if (d > reach) { if (stop && !maybe) break; continue; }
    if (!replay && !aim && (from > r.idx + 1 || (j < r.idx - 2 && !stop))) continue;
    const sign = turn < 0 ? -1 : 1, size = Math.abs(turn);
    const ahead = dx * cx + dy * cy, aside = Math.abs(dx * cy - dy * cx);
    const gone = v > 1.2 ? wrap(now - way) * sign : 0, fwd = (p.vx || 0) * cx + (p.vy || 0) * cy;
    const vIn = Math.max(v, Math.min(top, 3 + leg * 0.9));
    const brakeAt = ends ? dec * 0.75 : dec;
    // How far short of the corner he plants.
    const short = ends ? 0.15 : soft ? (stop ? 0.3 : 0.4) : stop ? 0.55 : kind === "square" ? 0.75 : 0.3;
    const vCut = soft || kind === "speed" ? (stop ? 1.2 : vIn * (kind === "square" ? 0.72 : 0.95)) : Math.min(vIn, Math.max(1.2, Math.sqrt(2 * brakeAt * (short - 0.05))));
    let past;
    if (stop) past = fwd < (soft || ends ? 1.6 : 2.6) && (d < 3.2 || (back && gap(p, pts[Math.min(n - 1, j + 1)]) < 2.5)) && (ahead < 2.5 || fwd < 0.3);
    else past = (gone > Math.min(0.35, size * 0.4) && d < 6) || ahead - short < 0;
    if (!replay && !aim && !stop && from < r.idx) past = true;
    let until;
    if (!past) {
      if (v < 2.5 || Math.abs(wrap(now - way)) > 0.6 || aside > 2.5 + 0.1 * ahead || ahead < -1.5) { if (stop && !maybe) break; continue; }
      until = soft || kind === "speed" ? timeIn(ahead - short, v, vCut, brakeAt) : timeOld(ahead, v, short, brakeAt);
      if (until > soon) { if (stop && !maybe) break; continue; }
    } else {
      // Through it already: how long ago, from how far he has come.
      if (stop) {
        if (d > 4.5 || fwd > 2) break;
        until = -Math.min(1.2, 0.05 + Math.max(0, d - short) / 2.5);
        if (v < 0.4 && d > Math.max(0.6, back * 0.6)) until = -1.2;
      } else {
        if (v < 2 || gone < -0.3 || gone > size + 0.6) continue;
        const ox = Math.cos(out), oy = Math.sin(out), along = -(dx * ox + dy * oy);
        until = -Math.max(0.02, (along + 0.2) / Math.max(3, v * 0.85), (gone / size) * 0.3);
        if (until < -LATE || d > 9) continue;
      }
    }
    if (aim && !past && !stillRuns(aim, p, w, way, out, kind, ahead, back)) { if (stop && !maybe) break; continue; }
    // The nearest break still to come, unless one just made is fresher.
    const rank = past ? (until > -0.35 ? -1 : 2 - until) : until;
    if (rank < best) {
      best = rank;
      let stem = leg;
      for (let k = from - 1; k >= 0 && Math.abs(corner(pts, home, k)) < 0.3; k--) stem += gap(k ? pts[k - 1] : home, pts[k]);
      o.key = from; o.kind = kind;
      // Bends spread over several corners, and the soft ones, are rounded off.
      o.style = kind === "speed" ? (stem < 5 && size > 0.7 ? "sharp" : "round") : kind === "square" && (j - from > 1 || (first < 1.15 && size < 1.3)) ? "round" : "sharp";
      o.x = w.x - cx * short; o.y = w.y - cy * short;
      o.in = way; o.out = out; o.turn = turn; o.until = until;
      o.vIn = vIn; o.vCut = vCut; o.decel = brakeAt;
      o.brake = kind === "speed" ? 0.15 : clamp((vIn - vCut) / brakeAt + (stop && !soft && !ends ? 0.15 : 0), 0.3, 1.4);
      o.after = kind === "speed" ? 0.5 : 0.6;
      o.back = back; o.stem = stem;
      const sits = !!(w.settleVsZone || e.settleVsZone || w.window || (b && (b.window || (b.settleVsZone && gap(e, b) < 5))));
      o.covert = covert || sits || held; o.maybe = maybe || (sits && first <= Math.PI / 4) || held;
      o.known = false; o.thrown = !!aim; o.edge = false; o.settled = stop && past && v < 0.5;
    }
    if (stop && !maybe) break;
  }
  if (!aim && !r.vertical && v > 2.5 && !(best < 0.5) && edgeStop(o, p, s, r, pts, v, now, dec, top, soon, best, covert)) return o;
  return best < Infinity ? o : null;
}

// Whether a receiver sent straight to `aim` still makes something like this break.
function stillRuns(aim, p, w, way, out, kind, ahead, back) {
  const dx = aim.x - w.x, dy = aim.y - w.y, d = Math.hypot(dx, dy);
  if (kind === "stop") return d < Math.max(3.5, back + 2);
  if (d < 2) return true;
  const cx = Math.cos(way), cy = Math.sin(way);
  if (dx * cx + dy * cy < -2) return false;
  // The line to the ball must still bend most of the way he meant to.
  const off = Math.abs(wrap(Math.atan2(dy, dx) - out));
  return off < 0.6 && (ahead > 2 || off < 0.8);
}

// Lateral routes pull up inside the sideline and work back to the passer.
function edgeStop(o, p, s, r, pts, v, now, dec, top, soon, best, covert) {
  const ux = Math.cos(now), uy = Math.sin(now);
  const sl = r.sideline;
  if (Math.abs(ux) < 0.3 || (sl && sl.phase === "back" && !s.tape)) return false;
  const wall = ux < 0 ? EDGE : WIDE - EDGE, d = (wall - p.x) / ux;
  if (d < 0.2) return false;
  // Only when nothing on the route turns him away first.
  for (let i = 0; i < pts.length; i++) {
    const w = pts[i], on = (w.x - p.x) * ux + (w.y - p.y) * uy;
    if (on < 0.5 || on > d - 0.3) continue;
    const off = Math.abs((w.x - p.x) * uy - (w.y - p.y) * ux);
    if (off > 2.5) continue;
    if (w.stop || (i < pts.length - 1 && Math.abs(corner(pts, p.home, i)) > 0.4)) return false;
  }
  const last = pts[pts.length - 1], prev = pts[pts.length - 2] || p.home;
  if (last.stop || Math.abs(wrap(dirOf(prev, last) - now)) > 0.7) return false;
  const decel = dec * 0.75, until = timeIn(d - 0.2, v, 1.2, decel);
  if (until > soon || until > best) return false;
  const y = clamp(p.y + uy * d, fin(s.los) ? s.los + 1 : -1e9, BACK);
  const out = toPasser(s, wall, y, now);
  o.key = 500; o.kind = "stop"; o.style = "sharp"; o.x = wall; o.y = y; o.in = now; o.out = out; o.turn = turnToward(now, out, 0);
  o.until = until; o.vIn = Math.max(v, Math.min(top, v + 1)); o.vCut = 1.2; o.decel = decel;
  o.brake = clamp((o.vIn - 1.2) / decel, 0.3, 1.4); o.after = 0.7; o.back = 1.5; o.stem = 10;
  o.covert = covert; o.maybe = false; o.known = false; o.thrown = false; o.edge = true; o.settled = false;
  return true;
}
