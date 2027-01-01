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
import { hypot2 } from "../../js/gameday/hypot.js";
import { wrap, clamp } from "./locomotion/math.js";
import { measured } from "./sim-read.js";

export const MIN_BREAK = 0.6; // radians; gentler bends are run through as curves
const INTO = 4.5, OUT = 3; // yards before and after a corner it counts for
const CHAIN = 3.2; // yards; corners closer than this that bend one way are one break

const dirOf = (a, b) => Math.atan2(b.y - a.y, b.x - a.x);
const gap = (a, b) => hypot2(b.x - a.x, b.y - a.y);

// out:   heading out of the break (world radians)
// turn:  signed angle of the whole break, positive to the left
// ahead: yards to the corner, negative once past it
// run:   yards from the corner to where the route stops, or Infinity
// stem:  yards of straight running into the corner
// sure:  false while the coverage may still have him stop at the corner
// plain: false when the coverage may change what he does at the corner
export const createBreakHint = () => ({ out: 0, turn: 0, ahead: 0, run: Infinity, stem: 0, sure: true, plain: true, later: 0 });

// The layer that shapes planned breaks (layers/routes.js) mostly sets this
// hint aside. holdHint() has the next routeBreak() on `o` wait; owedHint()
// then fills it if one was asked for and `want`.
export const holdHint = (o) => { o.later = 1; };
export function owedHint(o, p, s, replay, want) {
  const owed = o.later === 2;
  o.later = 0;
  return owed && want ? routeBreak(o, p, s, replay) : null;
}

// Angle turned at corner i, 0 at the end of the route or on a degenerate leg.
function corner(pts, home, i) {
  const a = i ? pts[i - 1] : home, w = pts[i], b = pts[i + 1];
  if (!a || !w || !b || w.stop || gap(a, w) < 0.3 || gap(w, b) < 0.3) return 0;
  return wrap(dirOf(w, b) - dirOf(a, w));
}
const joins = (pts, home, i) => {
  const w = pts[i], b = pts[i + 1];
  if (!w || !b || !(gap(w, b) < CHAIN)) return false;
  const t0 = corner(pts, home, i);
  if (!(Math.abs(t0) > 0.15)) return false;
  const t1 = corner(pts, home, i + 1);
  return Math.abs(t1) > 0.15 && t0 * t1 > 0 && Math.abs(t0 + t1) < 2.8;
};

// `o` is filled and returned, or null comes back when there is no break to
// act on. On a replay the same players are moved along their old path after
// the route has been run, so `replay` finds the corner by position. `into`
// is how many yards before a corner it is told.
export function routeBreak(o, p, s, replay = false, into = INTO) {
  if (o.later) {
    if (o.later === 1) { o.later = 2; return null; }
    o.later = 0; // never collected
  }
  const r = p.route, pts = r && r.pts;
  if (!pts || pts.length < 2 || r.block || r.stalk || p.side === "D" || p.pos === "QB" || p.pos === "OL") return null;
  if (p.screenBlock || (s.phase !== "live" && s.phase !== "air")) return null;
  if (s.scramble && (s.scramble.t0 === undefined || s.t - s.scramble.t0 > 0.3)) return null;
  const ball = s.ball;
  if (s.phase === "air" && ball && ball.targetId === p.id && !ball.throwaway) return null;
  if (!replay && (p.status !== "route" || r.sideline)) return null;
  if (hypot2(p.vx || 0, p.vy || 0) < 1.5) return null;
  const now = Math.atan2(p.vy, p.vx), home = p.home, last = pts.length - 2;
  // Bending round somebody in the pocket is no break.
  if (r.run && r.run.around && detouring(p, s, -1, replay)) return null;
  const covert = !!r.vsMan || !!p.busted || (!!p.routeKey && !!r.key && r.key !== p.routeKey && !p.jetSnap);
  let best = Infinity;
  for (let i = 0; i <= last; i++) {
    if (pts[i].stop) break;
    let j = i;
    while (j < last && joins(pts, home, j)) j++;
    const from = i; i = j;
    if (!replay && (from > r.idx || j < r.idx - 2)) continue;
    const a = from ? pts[from - 1] : home, w = pts[from], e = pts[j], b = pts[j + 1];
    if (!a) continue;
    // Too far off either way to count.
    if (gap(p, w) > into && (replay ? gap(p, w) > OUT && gap(p, e) > OUT : j < r.idx && gap(p, e) > OUT)) continue;
    if (gap(a, w) < 0.8 || gap(e, b) < 0.3) continue;
    const way = dirOf(a, w), out = dirOf(e, b);
    let turn = wrap(out - way);
    if (Math.abs(turn) < MIN_BREAK) continue;
    // Near a half turn, the first corner says which way round he goes.
    if (Math.abs(turn) > 2.6) { const lead = corner(pts, home, from); if (lead * turn < 0) turn += Math.sign(lead) * 2 * Math.PI; }
    const size = Math.abs(turn), sign = turn < 0 ? -1 : 1;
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
// arc:    seconds before the plant that his path starts to curve
// curve:  rad/s his path bends through the break, or 0 when unknown
// soft:   on the measured movement, which slows and turns gently
// meet:   sent straight to the ball through this break
export const createBreakPlan = () => ({ key: -1, kind: "", style: "sharp", x: 0, y: 0, in: 0, out: 0, turn: 0, until: 0, brake: 0, after: 0.6,
  vIn: 0, vCut: 0, back: 0, stem: 0, decel: 8, covert: false, maybe: false, known: false, thrown: false, edge: false, settled: false, arc: 0, curve: 0, soft: false, meet: false });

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
  // On a miss that beats him he heads for a spot beside the ball.
  const miss = b && b.short, at = (miss && miss.beaten && miss) || (b && b.target) || (ti && ti.aim);
  return at && fin(at.x) && fin(at.y) ? at : null;
}

// Heading from (x, y) back toward the passer.
function toPasser(s, x, y, way) {
  const ti = s.phase === "air" ? s.throwInfo : null, q = (ti && ti.qb) || s.qb;
  const qx = q && fin(q.x) ? q.x : fin(s.ballX) ? s.ballX : WIDE / 2;
  const qy = q && fin(q.y) ? q.y : fin(s.los) ? s.los - 6 : y - 10;
  return hypot2(qx - x, qy - y) > 0.5 ? Math.atan2(qy - y, qx - x) : way + Math.PI;
}

// Heading from the called corner (x, y) to the pocket behind the snap. It
// is the same whenever it is read, so which way round he turns at a stop
// agrees between live play, the replay and a scrub into it.
function toPocket(s, x, y, way) {
  const h = s.qb && s.qb.home;
  const qx = h && fin(h.x) ? h.x : s.ballX, qy = fin(s.los) ? s.los - 7 : NaN;
  if (!fin(qx) || !fin(qy)) return toPasser(s, x, y, way);
  return hypot2(qx - x, qy - y) > 0.5 ? Math.atan2(qy - y, qx - x) : way + Math.PI;
}
// The angle from `from` to `to` the way `sign` says, unless that is far round.
function turnRound(from, to, sign) {
  const t = wrap(to - from);
  return t * sign < -1.8 ? t + sign * TAU : t;
}

// On a replay a man sent to block later still runs his route until then.
const blocks = (p, s) => !!p.screenBlock && !(p.screenBlock.from > s.t);
const isOff = (k, t) => k.off != null && fin(k.off) && t >= k.off;
const usable = (k) => !!k && fin(k.t) && fin(k.x) && fin(k.y);

// `slowing`: he is visibly braking, so a spot he only might sit at counts.
// `held`: the key of a planned break the caller already has. For that one
// only what may still change is filled: key, kind, until, brake, after,
// vIn, vCut, known, thrown and settled.
export function planBreak(o, p, s, replay = false, soon = SOON, slowing = false, held = -1) {
  if (!p || !s || p.side === "D" || p.pos === "QB" || p.pos === "OL") return null;
  if (s.phase !== "live" && s.phase !== "air") return null;
  const r = p.route;
  if (blocks(p, s) || p.block || (r && (r.block || r.stalk || r.legal))) return null;
  const L = p.breaks;
  if (!Array.isArray(L)) return worked(o, p, s, replay, soon, slowing, false, -1);
  // A step aside while he waits to go leads into no break.
  if (s.t < p.startAt && r && r.run && r.run.around) return null;
  const got = planned(o, L, p, s, replay, soon, held);
  if (got) return got;
  // The plan leaves out stops at the sideline and breaks far downfield.
  let from = -1;
  const aim = thrownTo(p, s);
  for (let i = 0; i < L.length; i++) {
    const k = L[i];
    if (!usable(k)) continue;
    if (fin(k.idx)) from = Math.max(from, k.idx);
    if (isOff(k, s.t)) {
      // A skipped sit leaves the rest of the route on.
      const w = r && r.pts && r.pts[k.idx];
      if (aim || !(k.kind === "stop" && w && w.settleVsZone && !w.stop)) return null;
    } else if (k.t > s.t + 0.2 && (k.kind !== "speed" || Math.abs(k.turn || 0) >= 0.4)) return null;
    else if (k.kind === "stop" && k.settled) return null;
  }
  return worked(o, p, s, replay, soon, slowing, true, from);
}
// The stop at the sideline that a planned route leaves out, even while a
// listed break is still being run out.
export function wallBreak(o, p, s, replay = false, soon = SOON) {
  const L = p.breaks, r = p.route;
  if (!Array.isArray(L) || !r || r.block || r.stalk || r.legal || blocks(p, s) || p.block || thrownTo(p, s)) return null;
  if (s.phase !== "live" && s.phase !== "air") return null;
  for (let i = 0; i < L.length; i++) {
    const k = L[i];
    if (usable(k) && !isOff(k, s.t) && (k.t > s.t + 0.2 || k.kind === "stop") && (k.kind !== "speed" || Math.abs(k.turn || 0) >= 0.4)) return null;
  }
  return worked(o, p, s, replay, soon, false, true, 1e9);
}

const kindOf = (b, turn) => (b.kind === "speed" || b.kind === "square" || b.kind === "stop" ? b.kind : Math.abs(turn) < 1.0 ? "speed" : Math.abs(turn) < 2.1 ? "square" : "stop");
const turnOf = (b) => (fin(b.turn) ? b.turn : fin(b.in) && fin(b.out) ? wrap(b.out - b.in) : 0);
// A square cut he never slows for, as on a slant, is run as a hard speed cut.
const runAs = (b) => {
  const kind = kindOf(b, turnOf(b));
  return kind === "square" && Math.abs(turnOf(b)) < 1.25 && b.vIn > 0 && b.vCut > 0.92 * b.vIn ? "speed" : kind;
};
// Half the seconds a curving path takes round the corner.
const halfOf = (b) => (fin(b.doneT) ? clamp(b.doneT - b.t, 0, 0.8) : 0);
// Seconds before a planned break's time that he plants. A curving path is
// timed at its middle; he plants early in the curve, where he stops slowing.
function early(b, kind) {
  // A settle with no way back is marked while he still carries speed.
  if (kind === "stop") return b.made !== undefined && b.vCut > 1.8 ? 0.05 - clamp((b.vCut - 1.6) * 0.25, 0, 0.2) : 0.05;
  const half = halfOf(b);
  // Records stamped as they are made slow on into the curve.
  if (b.made !== undefined) return half * (kind === "square" ? (b.style === "round" ? 0.4 : 0.5) : 0.4);
  return half * (kind === "square" ? (b.style === "round" ? 0.5 : 0.7) : 0.4);
}

// When he plants at a planned stop. A stop he comes back from can carry the
// time he came to rest, well after the plant, once he has settled there.
function stopTime(b, p, s, replay) {
  if (!b.settled || !fin(b.in) || b.made !== undefined) return b.t;
  const r = p.route, pts = r && r.pts, w = pts && pts[b.idx], n = pts && pts[b.idx + 1];
  if (!w || !n || !n.stop || w.stop || w.settleVsZone) return b.t;
  const run = r.run, legs = run && run.legs;
  if (legs && run.k > 0 && fin(run.cutT) && legs[run.k - 1] && legs[run.k - 1].i === b.idx && run.cutT <= b.t + 0.05 && b.t - run.cutT < 2.5) return Math.min(b.t, run.cutT);
  if (!replay) return b.t;
  const A = p.attrs || NO_ATTRS, dec = (A.decel > 0 ? A.decel : 5.7) * 0.75;
  const cx = Math.cos(b.in), cy = Math.sin(b.in), ahead = (b.x - p.x) * cx + (b.y - p.y) * cy;
  const vx = p.vx || 0, vy = p.vy || 0, v = hypot2(vx, vy), fwd = vx * cx + vy * cy, vc = b.vCut > 0 ? b.vCut : 1.5;
  let until;
  if (ahead > 0 && fwd > vc * 0.8 && fwd > 0.8 * v) until = timeIn(ahead, v, vc, dec, (A.accel > 0 ? A.accel : 8.5) * 0.9 * Math.max(0.2, 1 - v / 10), Math.max(v, b.vIn || 0));
  else until = -(hypot2(b.x - p.x, b.y - p.y) / 1.7 + (v < 0.8 ? 0.6 : 0));
  return clamp(s.t + until, b.t - 1.6, b.t);
}
const timeOf = (b, p, s, replay) => (kindOf(b, turnOf(b)) === "stop" ? stopTime(b, p, s, replay) : b.t);

// Whether a break dropped as the ball left for him is one he still makes
// on his way to it.
function stillMeets(k, p, s, aim) {
  const ti = s.throwInfo, t0 = ti && fin(ti.t) ? ti.t : s.ball && fin(s.ball.releaseT) ? s.ball.releaseT : NaN;
  if (!fin(t0) || k.off < t0 - 0.05 || k.off > t0 + 0.5 || !fin(k.in) || !fin(k.out)) return false;
  const kind = kindOf(k, turnOf(k));
  const dx = aim.x - k.x, dy = aim.y - k.y, d = hypot2(dx, dy);
  const cx = Math.cos(k.in), cy = Math.sin(k.in);
  if (kind === "stop") return d < 4 && (s.t > k.t || dx * cx + dy * cy < 1.5);
  if (d < 1) return k.t - t0 < 0.6;
  // The way to the ball must bend the way he meant to go.
  const bend = wrap(Math.atan2(dy, dx) - k.in), turn = turnOf(k);
  return bend * turn > 0 && Math.abs(bend) > Math.abs(turn) * 0.45 && Math.abs(wrap(bend - turn)) < 0.9;
}

// On a replay, whether sit `i` is one he gave up and ran on through. The
// route was laid out again without it.
function givenUp(k, i, p) {
  if (k.made !== false || !k.covert || k.kind !== "stop" || k.off == null || !fin(k.off)) return false;
  const run = p.route && p.route.run, legs = run && run.legs;
  if (!legs || run.sits !== false || !(run.dep >= 0)) return false;
  for (let j = 0; j < legs.length; j++) if (legs[j] && legs[j].b === i) return false;
  return true;
}

// ---- The way round the quarterback and linemen (route.run.around).
// The leg he runs into break `key` on, or the one he is on.
function legOf(run, p, s, key, replay) {
  const legs = run.legs;
  if (key >= 1000) { for (let i = 0; i < legs.length; i++) if (legs[i] && legs[i].b === key - 1000) return legs[i]; }
  else if (key === 500) { for (let i = 0; i < legs.length; i++) if (legs[i] && legs[i].wall === "side") return legs[i]; }
  if (!replay && legs[run.k]) return legs[run.k];
  // On a replay only where he is and how far he can have come tell.
  let best = null, cost = 1e9;
  const v = hypot2(p.vx || 0, p.vy || 0), most = Math.max(0, s.t - (p.startAt || 0)) * 9 + 1;
  for (let i = 0; i < legs.length; i++) {
    const L = legs[i];
    if (!L || L.back || L.d0 > most) continue;
    const dx = p.x - L.ax, dy = p.y - L.ay, along = dx * L.ux + dy * L.uy;
    const c = Math.abs(dy * L.ux - dx * L.uy) + 2 * Math.max(0, -along, along - L.l) + (v > 1 ? 3 * (1 - ((p.vx || 0) * L.ux + (p.vy || 0) * L.uy) / v) : 0);
    if (c < cost) { cost = c; best = L; }
  }
  return best;
}
// Whether he is bending round somebody, on the way into break `key` when given.
export function detouring(p, s, key = -1, replay = !!s.tape) {
  const run = p.route && p.route.run, D = run && run.around;
  if (!D || !Array.isArray(D.bumps) || !Array.isArray(run.legs) || !fin(D.end)) return false;
  if (run.left && !replay) return false;
  const ch = run.chase;
  if (s.phase === "air" && ch && s.t >= ch.from && !(s.t < ch.until) && thrownTo(p, s)) return false;
  if (s.t < p.startAt) return true;
  const L = legOf(run, p, s, key, replay);
  if (!L || L.back) return false;
  const at = L.d0 + clamp((p.x - L.ax) * L.ux + (p.y - L.ay) * L.uy, 0, L.l);
  // He may still be coming back onto his line a few yards past its end.
  if (!(at < D.end + 2)) return false;
  for (let i = 0; i < D.bumps.length; i++) { const b = D.bumps[i]; if (b && at > b.a - 2 && at < b.d + 3.5) return true; }
  return false;
}
// Whether a planned break lies near enough to now to explain a sharp turn.
export function breakDue(p, s) {
  const L = p.breaks;
  if (!Array.isArray(L)) return false;
  for (let i = 0; i < L.length; i++) {
    const k = L[i];
    if (usable(k) && !isOff(k, s.t) && s.t > k.t - halfOf(k) - 0.25 && s.t < k.t + Math.max(0.6, halfOf(k) + 0.3)) return true;
  }
  return false;
}

// Whether the ball is on its way to him.
export const isThrownTo = (p, s) => thrownTo(p, s) !== null;

function planned(o, L, p, s, replay, soon, held) {
  if (!L.length) return null;
  const t = s.t, aim = thrownTo(p, s);
  let b = null, at = -1, meet = false, when = 0;
  for (let i = 0; i < L.length; i++) {
    const k = L[i];
    if (!usable(k)) continue;
    // Long over, however it was timed.
    if (t - k.t > 3 && !(k.doneT - k.t > 1)) continue;
    const kind = runAs(k);
    if (kind === "speed" && Math.abs(turnOf(k)) < 0.4) continue; // a drift, run through
    let kept = false;
    if (replay && givenUp(k, i, p)) continue;
    if (isOff(k, t)) {
      // A skipped sit leaves the breaks after it on.
      if (!aim || !stillMeets(k, p, s, aim)) continue;
      kept = true;
    }
    const tk = timeOf(k, p, s, replay), t0 = tk - early(k, kind);
    const done = fin(k.doneT) ? Math.max(k.doneT - (k.t - tk), tk + 0.5) : tk + 0.6;
    if (t > Math.max(done, t0 + (kind === "stop" ? 1.3 : LATE))) continue;
    // A break just made gives way once the next one is close.
    if (t > t0 + 0.3) {
      let n = null;
      for (let j = i + 1; j < L.length && !n; j++) if (usable(L[j]) && !isOff(L[j], t) && (runAs(L[j]) !== "speed" || Math.abs(turnOf(L[j])) >= 0.4)) n = L[j];
      if (n) { const tn = timeOf(n, p, s, replay) - early(n, runAs(n)); if (tn - t < 0.9 && t - t0 > (tn - t0) * 0.4) continue; }
    }
    b = k; at = i; meet = kept; when = tk; break;
  }
  if (!b) return null;
  const v = hypot2(p.vx || 0, p.vy || 0);
  let mid = when - t;
  if (!replay && p.brk === b && fin(p.brkIn) && mid > -0.2) mid = p.brkIn;
  const dx = b.x - p.x, dy = b.y - p.y, d = hypot2(dx, dy);
  const way = fin(b.in) ? b.in : d > 0.3 && mid > 0 ? Math.atan2(dy, dx) : Math.atan2(p.vy || 0, p.vx || 0);
  let out = fin(b.out) ? b.out : fin(b.turn) ? way + b.turn : way;
  let turn = fin(b.turn) ? b.turn : wrap(out - way);
  const kind = runAs(b), lead = early(b, kind), half = halfOf(b);
  const brake = fin(b.brakeT) ? clamp(b.t - lead - b.brakeT, 0, 2) : 0;
  const until = mid - lead;
  if (until > Math.max(soon, Math.min(1.4, brake + 0.3))) return null;
  // A body moved off its route (a drill, a shove) makes no break.
  const A = p.attrs || NO_ATTRS, top = A.speed > 0 ? A.speed : 9.5;
  const vIn = b.vIn > 0 ? Math.min(b.vIn, top * 1.3) : Math.max(v, 4), vCut = fin(b.vCut) && b.vCut >= 0 ? b.vCut : kind === "stop" ? 1 : vIn * (kind === "speed" ? 0.95 : 0.7);
  const slack = 3 + 0.25 * vIn;
  if (mid > 0) {
    if (d > Math.max(v, vIn) * mid + slack + 1) return null;
    // Going round somebody he may run well off the line into it.
    if (v > 2.5 && mid > half + 0.3) {
      const off = Math.abs(wrap(Math.atan2(p.vy, p.vx) - way));
      if (off > 0.9 && !(off < 1.7 && detouring(p, s, 1000 + at, replay))) return null;
    }
    if (v < 1 && until > 0.3 && d > 2 && !(s.t < p.startAt + 0.4 && detouring(p, s, 1000 + at, replay))) return null;
  } else if (d > Math.max(v, vIn, 3) * -mid + slack) return null;

  o.key = 1000 + at; o.kind = kind; o.until = until;
  o.brake = brake; o.after = fin(b.doneT) ? clamp(b.doneT - b.t + lead, 0.3, 1.5) : 0.6;
  o.vIn = vIn; o.vCut = Math.min(vCut, vIn);
  o.known = true; o.thrown = !!aim; o.settled = !!b.settled && until < 0;
  if (held === o.key) return o;
  const pts = p.route && p.route.pts, w = pts && fin(b.idx) ? pts[b.idx] : null, n = w ? pts[b.idx + 1] : null;
  o.stem = fin(s.los) ? Math.max(0, b.y - s.los) : 10;
  if (w && p.home) {
    let k = b.idx; o.stem = 0;
    // A short last leg folded into the stem counts with it.
    do { const q = k ? pts[k - 1] : p.home; if (!q) break; o.stem += gap(q, pts[k]); k--; } while (k >= 0 && Math.abs(corner(pts, p.home, k)) < (b.made !== undefined && o.stem < 3.6 ? 1.2 : 0.4));
  }
  o.back = kind === "stop" ? (o.stem > 9 ? 1.6 : 0.6) : 0;
  if (kind === "stop") {
    const ends = !!w && (!n || !!w.stop || !!w.settleVsZone) && Math.abs(Math.abs(turn) - Math.PI) < 0.02;
    if (ends || Math.abs(turn) < 0.8) {
      // A settle with no way back of its own turns to the passer.
      out = toPasser(s, b.x, b.y, way); turn = turnToward(way, out, 0);
      if (b.made !== undefined) turn = turnRound(way, out, wrap(toPocket(s, w ? w.x : b.x, w ? w.y : b.y, way) - way) < 0 ? -1 : 1);
      if (ends) o.back = 0.3;
    } else if (n && n.stop) {
      o.back = Math.min(6, gap(w, n));
      // Over a short way back his body comes round to the passer.
      const to = toPasser(s, b.x, b.y, way);
      if (b.made !== undefined) {
        // A short drift, often sideways: he turns the short way to the
        // passer unless the drift clearly goes the other.
        const near = wrap(toPocket(s, w.x, w.y, way) - way);
        const own = Math.abs(turn) < 2.5 && Math.abs(near) > 2.6 ? (turn < 0 ? -1 : 1) : near < 0 ? -1 : 1;
        const face = turnRound(way, to, own);
        turn = face * turn > 0 ? turn + (face - turn) * (o.back < 2 ? 0.9 : 0.7) : face;
        // Never well past a half turn.
        turn = clamp(turn, -2.95, 2.95);
        out = way + turn;
        if (o.stem > 8) o.back = Math.max(o.back, 1.2);
      } else {
        const face = turnToward(way, to, turn < 0 ? -1 : 1);
        if (face * turn > 0) { turn += (face - turn) * (o.back < 1.2 ? 0.8 : 0.6); out = way + turn; }
      }
    } else if (n) o.back = 4;
  }
  if (meet && kind !== "stop" && gap(b, aim) > 1.5) { out = dirOf(b, aim); turn = wrap(out - way); }
  const cap = A.decel > 0 ? A.decel : 6;
  o.style = b.style === "round" ? "round" : "sharp";
  o.x = b.x; o.y = b.y; o.in = way; o.out = out; o.turn = turn;
  // Slowing ends where the curve begins.
  const slowed = fin(b.brakeT) ? b.t - (kind === "stop" || b.made !== undefined ? 0 : half) - b.brakeT : 0;
  o.decel = slowed > 0.15 && vIn - o.vCut > 0.3 ? clamp((vIn - o.vCut) / slowed, 1.5, cap * 1.2) : cap * 0.75;
  o.arc = kind === "stop" ? 0 : Math.max(0, half - lead);
  // His path bends at about the sideways load a cut takes.
  const lat = (A.lat > 0 ? A.lat : 7.5) * (kind === "square" ? (b.made !== undefined ? 1.1 : 0.93) : 0.67) * (o.style === "round" ? 0.9 : 1.1);
  o.curve = kind === "stop" ? 0 : clamp(lat / Math.max(3, o.vCut), 0.5, 3);
  o.soft = true; o.meet = meet;
  o.covert = !!b.covert; o.maybe = !!b.covert; o.edge = false;
  return o;
}

// Seconds to cover `d` yards from speed v, speeding up at `acc` toward
// `top` and braking at `dec` down to `end`.
function timeIn(d, v, end, dec, acc = 0, top = v) {
  if (d <= 0) return 0;
  v = Math.max(v, 1);
  let t = 0;
  if (acc > 0 && top > v + 0.2) {
    const e2 = end < v ? end * end : Math.min(end, top) ** 2;
    // Fastest he can get and still slow in time.
    const peak = end >= top ? top : Math.min(top, Math.sqrt((2 * acc * dec * d + dec * v * v + acc * e2) / (acc + dec)));
    if (peak > v) {
      const up = (peak * peak - v * v) / (2 * acc);
      if (up >= d) return (Math.sqrt(v * v + 2 * acc * d) - v) / acc;
      t = (peak - v) / acc; d -= up; v = peak;
    }
  }
  if (end >= v) return t + d / v;
  const room = (v * v - end * end) / (2 * dec);
  if (d >= room) return t + (d - room) / v + (v - end) / dec;
  // Less room than that: arrive sooner and faster.
  const arrive = Math.sqrt(Math.max(end * end, v * v - 2 * dec * d));
  return t + (2 * d) / (v + arrive);
}

// The same for the older steering, which brakes to rest at the corner
// itself and lets go `short` yards before it.
function timeOld(d, v, short, dec, acc, top) {
  const go = d - short;
  if (go <= 0) return 0;
  const end = Math.sqrt(2 * dec * Math.max(0.02, short - 0.05));
  return timeIn(go, v, end, dec, acc, top);
}

// `listed`: he has planned breaks, the last at waypoint `from`.
function worked(o, p, s, replay, soon, slowing, listed, last) {
  const r = p.route, pts = r && r.pts, home = p.home;
  if (!pts || !pts.length || !home || r.check || r.key === "screen" || r.key === "bubble" || r.key === "shovel") return null;
  if (s.scramble && (s.scramble.t0 === undefined || s.t - s.scramble.t0 > 0.3)) return null;
  const aim = thrownTo(p, s);
  if (!replay && !aim && p.status !== "route" && p.status !== "settled") return null;
  // Beside a plan, only what it leaves out.
  const walks = !listed || (s.t >= 4.5 && last < pts.length - 1);
  if (!walks && (aim || r.vertical)) return null;
  // On a measured snap a body without planned breaks keeps its earlier legs.
  const soft = measured(s) && (listed || !(p.attrs && p.attrs.was));
  const A = (!soft && measured(s) && p.attrs && p.attrs.was) || p.attrs || NO_ATTRS;
  const top = (A.speed > 0 ? A.speed : 9.5) * (soft ? 0.7 : r.pace > 0 ? r.pace : 1), dec = A.decel > 0 ? A.decel : soft ? 5.7 : 16;
  const v = hypot2(p.vx || 0, p.vy || 0), now = Math.atan2(p.vy || 0, p.vx || 0);
  const acc = slowing ? 0 : soft ? (A.accel > 0 ? A.accel : 8.5) * Math.max(0, 1 - v / (top * 1.15)) * 0.8 : A.accel > 0 ? A.accel : 9;
  const covert = !!r.vsMan || !!p.busted || (!!p.routeKey && !!r.key && r.key !== p.routeKey && !p.jetSnap);
  const held = !replay && !!p.contact;
  const n = pts.length, reach = Math.max(v, 5) * soon + 2;
  let best = Infinity;
  for (let i = walks ? 0 : n; i < n; i++) {
    const w = pts[i], a = i ? pts[i - 1] : home;
    if (!w) break;
    const ends = !!w.stop;
    let j = i;
    if (!ends) {
      while (j < n - 2 && joins(pts, home, j)) j++;
    }
    const from = i; i = j;
    if (listed && (from <= last || s.t < 4.5)) continue;
    const e = pts[j], b = pts[j + 1];
    const leg = gap(a, w);
    if (leg < 0.8) { if (ends) break; continue; }
    const way = dirOf(a, w), cx = Math.cos(way), cy = Math.sin(way);
    let kind, out, turn, back = 0, maybe = false;
    const first = ends ? 0 : Math.abs(corner(pts, home, from));
    if (ends) {
      kind = "stop"; out = toPasser(s, w.x, w.y, way); turn = turnToward(way, out, 0);
    } else if (b && b.stop && gap(e, b) < 5 && Math.abs(wrap(dirOf(e, b) - way)) > 1.2) {
      kind = "stop"; back = gap(w, b); out = dirOf(w, b); turn = wrap(out - way);
      const lead = corner(pts, home, from);
      if (Math.abs(turn) > 2.6 && lead * turn < 0) turn += Math.sign(lead) * TAU;
      i = n; // the route ends there
    } else if (b && gap(e, b) >= 0.3) {
      out = dirOf(e, b); turn = wrap(out - way);
      const size = Math.abs(turn);
      if (size < 0.5) {
        // Straight through a spot where he may sit against zone. The older
        // steering slows there either way, so only a near stop tells.
        if (!w.settleVsZone || !slowing || v > 3.5) continue;
        kind = "stop"; maybe = true; out = toPasser(s, w.x, w.y, way); turn = turnToward(way, out, 0);
      } else if (size > 2.1) { kind = "stop"; back = 3; }
      else kind = (soft ? size >= 1.0 : first > Math.PI / 4 && size >= 1.05) ? "square" : "speed";
    } else {
      if (w.settleVsZone && !b && slowing) { kind = "stop"; maybe = true; out = toPasser(s, w.x, w.y, way); turn = turnToward(way, out, 0); }
      else break;
    }
    const dx = w.x - p.x, dy = w.y - p.y, d = hypot2(dx, dy);
    const stop = kind === "stop";
    if (d > reach) { if (stop && !maybe) break; continue; }
    if (!replay && !aim && (from > r.idx + 1 || (j < r.idx - 2 && !stop))) continue;
    const sign = turn < 0 ? -1 : 1, size = Math.abs(turn);
    const ahead = dx * cx + dy * cy, aside = Math.abs(dx * cy - dy * cx);
    const gone = v > 1.2 ? wrap(now - way) * sign : 0, fwd = (p.vx || 0) * cx + (p.vy || 0) * cy;
    const brakeAt = soft ? dec * (stop ? 0.75 : 0.45) : ends ? dec * 0.75 : dec;
    // How far short of the corner he plants.
    const short = ends ? 0.2 : soft ? (stop ? 0.3 : 0.8) : stop ? 0.3 : kind === "square" ? 0.55 : 0.3;
    const vIn = Math.max(v, Math.min(top, Math.sqrt(v * v + 2 * acc * Math.max(0, ahead) * 0.6), 3 + leg * 0.9));
    const vCut = soft || kind === "speed" ? (stop ? 1.2 : vIn * (kind === "square" ? 0.72 : 0.95)) : stop ? 2.2 : Math.min(vIn, Math.max(1.2, Math.sqrt(2 * brakeAt * (short - 0.05))));
    let past;
    if (stop) past = fwd < (soft || ends ? 1.6 : 2.4) && (d < 3.2 || (back && gap(p, pts[Math.min(n - 1, j + 1)]) < 2.5)) && (ahead < 2.5 || fwd < 0.3);
    else past = (gone > Math.min(0.35, size * 0.4) && d < 6) || ahead - short < 0;
    if (!replay && !aim && !stop && from < r.idx && !soft && ahead < 0.8) past = past || ahead - short < 0.1;
    let until;
    if (!past) {
      if (v < 2.5 || Math.abs(wrap(now - way)) > 0.6 || aside > 2.5 + 0.1 * ahead || ahead < -1.5) { if (stop && !maybe) break; continue; }
      until = soft || kind === "speed" ? timeIn(ahead - short, v, vCut, brakeAt, acc, top) : timeOld(ahead, v, short, brakeAt, acc, top);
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
        until = -Math.max(0.02, (along + 0.1) / Math.max(3, v * 0.85), (gone / size) * 0.3);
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
      o.brake = kind === "speed" ? 0.15 : clamp((vIn - vCut) / brakeAt, 0.3, 1.4);
      o.after = kind === "speed" ? 0.5 : 0.6;
      o.back = back; o.stem = stem;
      o.arc = 0; o.curve = soft && !stop ? 1.5 : 0; o.soft = soft; o.meet = false;
      const sits = !!(w.settleVsZone || e.settleVsZone || w.window || (b && (b.window || (b.settleVsZone && gap(e, b) < 5))));
      o.covert = covert || sits || held; o.maybe = maybe || (sits && first <= Math.PI / 4) || held;
      o.known = false; o.thrown = !!aim; o.edge = false; o.settled = stop && past && v < 0.5;
    }
    if (stop && !maybe) break;
  }
  if (!aim && !r.vertical && v > 0.9 && !(best < 0.5) && edgeStop(o, p, s, r, pts, v, now, dec, top, soon, best, covert, soft, acc)) return o;
  return best < Infinity ? o : null;
}

// Whether a receiver sent straight to `aim` still makes something like this break.
function stillRuns(aim, p, w, way, out, kind, ahead, back) {
  const dx = aim.x - w.x, dy = aim.y - w.y, d = hypot2(dx, dy);
  if (kind === "stop") return d < Math.max(3.5, back + 2);
  if (d < 2) return true;
  const cx = Math.cos(way), cy = Math.sin(way);
  if (dx * cx + dy * cy < -2) return false;
  // The line to the ball must still bend most of the way he meant to.
  const off = Math.abs(wrap(Math.atan2(dy, dx) - out));
  return off < 0.6 && (ahead > 2 || off < 0.8);
}

// Lateral routes pull up inside the sideline and work back to the passer.
function edgeStop(o, p, s, r, pts, v, now, dec, top, soon, best, covert, soft, acc) {
  const sl = r.sideline, run = soft && r.run ? r.run : null;
  const legs = run && run.legs;
  let leg = legs && legs.length ? legs[legs.length - 1] : null;
  if (leg && leg.wall === "back" && legs.length > 1) leg = legs[legs.length - 2];
  if (leg && leg.wall === "side" && run.idle !== undefined && fin(leg.bx) && fin(leg.by) && leg.dec > 0) return wallStop(o, p, s, run, leg, v, now, soon, best, covert, acc);
  if (leg && fin(leg.ux) && fin(leg.uy) && !leg.end) {
    // The planned line says where he meets the wall.
    const way = Math.atan2(leg.uy, leg.ux);
    if (Math.abs(wrap(way - now)) < 0.6) now = way;
  }
  const ux = Math.cos(now), uy = Math.sin(now);
  if (Math.abs(ux) < 0.3 || (sl && sl.phase === "back" && !s.tape) || (run && run.left && !s.tape)) return false;
  const edge = run && fin(run.edge) ? run.edge : s.stopClock ? 1.3 : EDGE;
  const wall = ux < 0 ? edge : WIDE - edge, d = (wall - p.x) / ux;
  if (d < 0.2 || (v <= 2.5 && d > 2.5)) return false;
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
  // He plants with a little speed left, short of the wall.
  const decel = dec * 0.75, vCut = 1.3, short = soft ? 0.25 + (vCut * vCut) / (2 * decel) : 0.3;
  const until = timeIn(d - short, v, vCut, decel, acc, Math.max(v, top));
  if (until > soon || until > best) return false;
  const y = clamp(p.y + uy * d, fin(s.los) ? s.los + 1 : -1e9, BACK);
  const out = toPasser(s, wall, y, now);
  o.key = 500; o.kind = "stop"; o.style = "sharp"; o.x = wall; o.y = y; o.in = now; o.out = out; o.turn = turnToward(now, out, 0);
  // Nearly straight back, he comes round by the side the passer is on.
  if (Math.abs(o.turn) > 2.7 && fin(s.los)) { const back = Math.sign(Math.cos(now) * -1); if (back && o.turn * back < 0 && y > s.los + 1.5) o.turn += back * TAU; }
  o.until = until; o.vIn = Math.max(v, Math.min(top, Math.sqrt(vCut * vCut + 2 * decel * Math.max(0, d - short)))); o.vCut = vCut; o.decel = decel;
  o.brake = clamp((o.vIn - vCut) / decel, 0.3, 1.4); o.after = 0.7; o.back = 1.5; o.stem = 10;
  o.covert = covert; o.maybe = false; o.known = false; o.thrown = false; o.edge = true; o.settled = false;
  o.arc = 0; o.curve = 0; o.soft = soft; o.meet = false;
  return true;
}

// The same stop, read off the leg the measured route runner lays out to it.
function wallStop(o, p, s, run, L, v, now, soon, best, covert, acc) {
  if (run.left && !s.tape) return false;
  const way = Math.atan2(L.uy, L.ux);
  const off = Math.abs(wrap(way - now)), dx = L.bx - p.x, dy = L.by - p.y, d = dx * L.ux + dy * L.uy, aside = Math.abs(dx * L.uy - dy * L.ux);
  if (d < 0.1) return false;
  if ((off > 0.6 || aside > 1.5 + 0.25 * d) && !(run.around && off < 1.2 && aside < 5 + 0.25 * d && detouring(p, s, 500))) return false;
  // He turns back a little short of the wall, or pulls up on it.
  const turns = L.kind === "stop" && L.vEnd > 0;
  const vCut = turns ? L.vEnd : 1.8, short = turns ? 0.3 : 0.45, decel = L.dec;
  const top = Math.max(v, (L.v > 0 ? L.v : v) + (run.grow > 0 && run.grow < 5 ? run.grow * 0.5 : 0));
  const until = timeIn(d - short, v, vCut, decel, acc, top) - 0.05;
  if (until > soon || until > best) return false;
  const out = toPasser(s, L.bx, L.by, way);
  o.key = 500; o.kind = "stop"; o.style = "sharp"; o.x = L.bx; o.y = L.by; o.in = way; o.out = out; o.turn = turnToward(way, out, 0);
  // Nearly straight back, he comes round by the side the passer is on.
  if (Math.abs(o.turn) > 2.7 && fin(s.los)) { const back = Math.sign(Math.cos(way) * -1); if (back && o.turn * back < 0 && L.by > s.los + 1.5) o.turn += back * TAU; }
  o.until = until; o.vIn = Math.max(v, Math.min(top, Math.sqrt(vCut * vCut + 2 * decel * Math.max(0, d - short)))); o.vCut = vCut; o.decel = decel;
  o.brake = clamp((o.vIn - vCut) / decel, 0.3, 1.4); o.after = 0.7; o.back = turns ? 1.5 : 0.3; o.stem = 10;
  o.covert = covert; o.maybe = false; o.known = false; o.thrown = false; o.edge = true; o.settled = false;
  o.arc = 0; o.curve = 0; o.soft = true; o.meet = false;
  return true;
}
