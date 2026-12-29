// The break a receiver is about to make, or is making, read from the route
// the simulation gave him. Nothing here changes that state or looks into
// what happens to the ball.
import { wrap } from "./locomotion/math.js";

const MIN_TURN = 0.5; // radians; gentler bends are run through
const INTO = 3.5, OUT = 2.5; // yards before and after a corner it counts for

const dirOf = (a, b) => Math.atan2(b.y - a.y, b.x - a.x);
const gap = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);

// Heading out of corner i, taken over the next few yards so that a break
// drawn as several short pieces counts as one cut.
function leaving(pts, i) {
  const w = pts[i], first = dirOf(w, pts[i + 1]);
  let b = pts[i + 1], left = 4 - gap(w, b);
  for (let j = i + 2; left > 0 && !b.stop && j < pts.length; j++) {
    const c = pts[j], l = gap(b, c);
    if (l < 1e-3) continue;
    const h = dirOf(b, c);
    if (Math.abs(wrap(h - first)) > 1.4) break; // a second cut
    if (l > left) return Math.atan2(b.y - w.y + Math.sin(h) * left, b.x - w.x + Math.cos(h) * left);
    b = c; left -= l;
  }
  return dirOf(w, b);
}

// Fills `o` with { out, turn, ahead } and returns it, or returns null.
// `out` is the heading out of it, `turn` the signed angle turned, and
// `ahead` the yards left to the corner (negative once past it).
export function routeBreak(o, p, s, replay = false) {
  const r = p.route, pts = r && r.pts;
  if (!pts || pts.length < 2 || r.block || r.stalk || p.screenBlock || p.pos === "QB") return null;
  if (s.phase !== "live" && s.phase !== "air") return null;
  if (s.scramble && (s.scramble.t0 === undefined || s.t - s.scramble.t0 > 0.3)) return null;
  if (s.phase === "air" && s.ball.targetId === p.id && !s.ball.throwaway) return null;
  // A replay moves the same players, whose route has since been run.
  let from = 0, to = pts.length - 2;
  if (!replay) {
    if (p.status !== "route" || r.sideline) return null;
    from = Math.max(0, r.idx - 1); to = Math.min(to, r.idx);
  }
  const sp = Math.hypot(p.vx || 0, p.vy || 0);
  if (sp < 1.5) return null;
  const now = Math.atan2(p.vy, p.vx);
  let best = Infinity, hit = false;
  for (let i = from; i <= to; i++) {
    const w = pts[i], a = i ? pts[i - 1] : p.home;
    if (w.stop) break;
    const d = gap(p, w);
    if (!a || d > INTO || d >= best) continue;
    if (gap(a, w) < 0.8 || gap(w, pts[i + 1]) < 0.3) continue;
    // Turning back to settle a step away is a stop more than a cut.
    if (pts[i + 1].stop && gap(w, pts[i + 1]) < 2) continue;
    const into = dirOf(a, w), out = leaving(pts, i), turn = wrap(out - into);
    if (Math.abs(turn) < MIN_TURN) continue;
    const gone = wrap(now - into) * Math.sign(turn);
    if (gone < -0.5 || gone > Math.abs(turn) + 0.5) continue; // off his route
    const past = replay ? gone > Math.abs(turn) * 0.5 : i < r.idx;
    if (past && d > OUT) continue;
    o.out = out; o.turn = turn; o.ahead = past ? -d : d;
    best = d; hit = true;
  }
  return hit ? o : null;
}
