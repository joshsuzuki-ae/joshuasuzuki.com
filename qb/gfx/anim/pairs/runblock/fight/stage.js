// Staging a run block for the quarterback's eyes. A pair seen end-on
// hides the defender behind his blocker, so the defender is set a little
// out to one side, never so far that the blocker's pads leave him.
import { clamp, ramp, wrap } from "../../math.js";

// How far across the line of sight the defender's shoulders sit from the
// blocker's, as a share of half the width of their pads: at least `least`
// and at most `most`. At 1 half of him is still covered. `turn`: the most
// a pair is turned off its own line. `trade`: how far either way he
// is worked out and back across that line.
export const STAGE = { least: 0.62, most: 0.85, turn: 0.22, trade: 0.15 };

// Where the play is watched from, in the pair's units, or null.
export function eyeOf(s, scale, out) {
  const q = s && s.qb;
  if (!q || !Number.isFinite(q.x) || !Number.isFinite(q.y)) return null;
  out[0] = q.x / scale; out[1] = q.y / scale;
  return out;
}

// How much staging a pair at (x, y) facing `axis` wants: 1 when the eye
// looks straight through the blocker at the defender.
export function endOn(eye, x, y, axis) {
  if (!eye) return 0;
  const dx = x - eye[0], dy = y - eye[1], d = Math.sqrt(dx * dx + dy * dy);
  if (d < 1.5) return 0;
  const off = Math.abs(wrap(axis - Math.atan2(dy, dx)));
  return (1 - ramp(off, 0.55, 1.1)) * (1 - ramp(d, 16, 26));
}

// The turn that opens the pair toward `way` (+1 counter-clockwise, which
// sets the defender to the left of the blocker as seen).
export function openBy(eye, x, y, axis, way) {
  if (!eye) return 0;
  const off = wrap(axis - Math.atan2(y - eye[1], x - eye[0]));
  return way * clamp(0.15 - off * way, 0, STAGE.turn);
}

// How far to move the defender across the line of sight (+ to the left
// as seen) so that, standing (dx, dy) from his blocker, he shows past him
// on side `way` and stays covered. `pads`: half the width of the pads.
// `open`: share of the least offset asked for. `slack`: extra allowed.
export function across(eye, x, y, dx, dy, way, pads, open, slack = 0) {
  const ex = x - eye[0], ey = y - eye[1], d = Math.sqrt(ex * ex + ey * ey) || 1;
  const now = ((-ey * dx + ex * dy) / d) * way;
  const lo = STAGE.least * pads * open, hi = STAGE.most * pads + slack, knee = hi - 0.25 * pads;
  // Eased into the limit, so that the fight still moves him.
  let want = now > knee ? knee + (hi - knee) * Math.tanh((now - knee) / (hi - knee)) : now;
  if (open > 0 && want < lo) want = lo;
  return (want - now) * way;
}

// Which way to open: the way the pair already leans, else away from the
// nearer neighbour, else `fallback`.
export function wayOf(eye, x, y, axis, around, fallback) {
  if (!eye) return fallback;
  const sight = Math.atan2(y - eye[1], x - eye[0]), off = wrap(axis - sight);
  if (Math.abs(off) > 0.3) return off > 0 ? 1 : -1;
  const lx = -Math.sin(sight), ly = Math.cos(sight);
  let crowd = 0;
  for (let i = 0; i < around.length; i++) {
    const n = around[i], dx = n.x - x, dy = n.y - y, d = Math.sqrt(dx * dx + dy * dy);
    if (d < 2.6) crowd += (dx * lx + dy * ly > 0 ? 1 : -1) * (2.6 - d);
  }
  if (Math.abs(crowd) > 0.8) return crowd > 0 ? -1 : 1;
  return fallback;
}
