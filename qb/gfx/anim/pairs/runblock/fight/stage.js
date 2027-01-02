// Staging a run block for the quarterback's eyes. A pair seen end-on
// hides the defender behind his blocker, so such a pair is turned off the
// line of sight and the defender set out to one side.
import { clamp, ramp, wrap } from "../../math.js";

// Least angle between the line through the two bodies and the line of
// sight, and the most a pair is turned to get there.
export const STAGE = { least: 0.6, most: 0.4 };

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
  return (1 - ramp(off, 0.5, 1.1)) * (1 - ramp(d, 16, 26));
}

// The turn that opens the pair toward `way` (+1 counter-clockwise, which
// sets the defender to the left of the blocker as seen). `own` is the
// angle the sideways offset already gives.
export function openBy(eye, x, y, axis, way, own = 0) {
  if (!eye) return 0;
  const off = wrap(axis + own * way - Math.atan2(y - eye[1], x - eye[0]));
  const need = STAGE.least - off * way;
  return need > 0 ? way * clamp(need, 0, STAGE.most) : 0;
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
