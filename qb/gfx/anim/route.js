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
import { wrap } from "./locomotion/math.js";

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
