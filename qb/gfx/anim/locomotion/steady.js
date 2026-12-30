// Keeps knees and ankles from snapping when one gait gives way to another
// or a planted foot is let go. Each joint follows where the legs would put
// it, but while a change is under way it may change velocity only so fast.
import { hypot3 } from "./hypot.js";

export const createFollow = () => ({ p: new Float64Array(3), v: new Float64Array(3), t: new Float64Array(3), tv: new Float64Array(3), n: 0, off: false, seen: 0 });

// The shortest time over which a velocity is measured. A stray step far
// shorter than a frame, or deep slow motion on a fast screen, would
// otherwise turn a hair of movement into a fling.
const SPAN = 1 / 480;

// Follows (x, y, z), in world axes and rig units. `acc` is the most its
// velocity may change in a second, or 0 to follow exactly. `known` false:
// the target jumped this step and its motion is taken from `guess`.
// Leaves the result in f.p and returns whether it differs from the target.
export function follow(f, x, y, z, acc, dt, known, gx, gy, gz, slack = 0.3) {
  followIn[0] = x; followIn[1] = y; followIn[2] = z; followIn[3] = acc; followIn[4] = dt;
  followIn[5] = gx; followIn[6] = gy; followIn[7] = gz; followIn[8] = slack;
  return followNow(f, known);
}
// follow() with x, y, z, acc, dt, gx, gy, gz and slack laid in `followIn`.
export const followIn = new Float64Array(9);
export function followNow(f, known) {
  const I = followIn, x = I[0], y = I[1], z = I[2], dt = I[4], gx = I[5], gy = I[6], gz = I[7], slack = I[8];
  let acc = I[3];
  const p = f.p, v = f.v, t = f.t, tv = f.tv;
  if (!(dt > 0) || f.n < 1) {
    if (!(dt > 0) && f.n) return f.off;
    p[0] = t[0] = x; p[1] = t[1] = y; p[2] = t[2] = z; v.fill(0); tv.fill(0); f.n = 1; f.off = false; f.seen = 0;
    return false;
  }
  if (dt < SPAN) return creep(f, known);
  const inv = 1 / dt;
  if (known) { tv[0] = (x - t[0]) * inv; tv[1] = (y - t[1]) * inv; tv[2] = (z - t[2]) * inv; }
  else { tv[0] = gx; tv[1] = gy; tv[2] = gz; }
  t[0] = x; t[1] = y; t[2] = z;
  const dx = (x - p[0]) * inv, dy = (y - p[1]) * inv, dz = (z - p[2]) * inv;
  let most = acc * dt;
  if (acc <= 0 || f.n < 2 || hypot3(dx - v[0], dy - v[1], dz - v[2]) <= most) {
    v[0] = dx; v[1] = dy; v[2] = dz; p[0] = x; p[1] = y; p[2] = z; f.n = 2; f.off = false;
    return false;
  }
  // Take up the target's motion and close the gap no faster than it can stop.
  const ex = x - tv[0] * dt - p[0], ey = y - tv[1] * dt - p[1], ez = z - tv[2] * dt - p[2], g = hypot3(ex, ey, ez);
  if (g > slack) { acc *= 1 + 3 * (g / slack - 1); most = acc * dt; }
  const k = g > 1e-6 ? Math.min(g * inv, Math.sqrt(1.2 * acc * g), g * 25) / g : 0;
  const cx = tv[0] + ex * k - v[0], cy = tv[1] + ey * k - v[1], cz = tv[2] + ez * k - v[2], c = hypot3(cx, cy, cz);
  const u = c > most ? most / c : 1;
  v[0] += cx * u; v[1] += cy * u; v[2] += cz * u;
  p[0] += v[0] * dt; p[1] += v[1] * dt; p[2] += v[2] * dt;
  f.off = true;
  return true;
}
// follow() over a step shorter than SPAN: velocities move only as far as
// that share of SPAN says.
function creep(f, known) {
  const I = followIn, x = I[0], y = I[1], z = I[2], dt = I[4], gx = I[5], gy = I[6], gz = I[7], slack = I[8];
  let acc = I[3];
  const p = f.p, v = f.v, t = f.t, tv = f.tv, inv = 1 / dt;
  const fresh = f.n < 2;
  if (fresh) f.seen += dt;
  const span = fresh ? f.seen : SPAN, w = dt / span, per = 1 / span;
  if (known) { tv[0] += ((x - t[0]) * inv - tv[0]) * w; tv[1] += ((y - t[1]) * inv - tv[1]) * w; tv[2] += ((z - t[2]) * inv - tv[2]) * w; }
  else { tv[0] += (gx - tv[0]) * w; tv[1] += (gy - tv[1]) * w; tv[2] += (gz - tv[2]) * w; }
  t[0] = x; t[1] = y; t[2] = z;
  const dx = (x - p[0] - v[0] * dt) * per, dy = (y - p[1] - v[1] * dt) * per, dz = (z - p[2] - v[2] * dt) * per;
  let most = acc * dt;
  if (acc <= 0 || fresh || hypot3(dx, dy, dz) <= most) {
    v[0] += dx; v[1] += dy; v[2] += dz; p[0] = x; p[1] = y; p[2] = z; f.off = false;
    if (fresh && f.seen >= SPAN) f.n = 2;
    return false;
  }
  const ex = x - tv[0] * dt - p[0], ey = y - tv[1] * dt - p[1], ez = z - tv[2] * dt - p[2], g = hypot3(ex, ey, ez);
  if (g > slack) { acc *= 1 + 3 * (g / slack - 1); most = acc * dt; }
  const k = g > 1e-6 ? Math.min(g * inv, Math.sqrt(1.2 * acc * g), g * 25) / g : 0;
  const cx = tv[0] + ex * k - v[0], cy = tv[1] + ey * k - v[1], cz = tv[2] + ez * k - v[2], c = hypot3(cx, cy, cz);
  const u = c > most ? most / c : 1;
  v[0] += cx * u; v[1] += cy * u; v[2] += cz * u;
  p[0] += v[0] * dt; p[1] += v[1] * dt; p[2] += v[2] * dt;
  f.off = true;
  return true;
}
// Where the joint ended up, when reach or the floor held it elsewhere.
export function settleFollow(f, x, y, z, dt) {
  followIn[0] = x; followIn[1] = y; followIn[2] = z; followIn[4] = dt;
  settleNow(f);
}
// settleFollow() with x, y, z and dt laid in `followIn`.
export function settleNow(f) {
  const x = followIn[0], y = followIn[1], z = followIn[2], dt = followIn[4];
  const p = f.p, v = f.v, inv = 1 / Math.max(dt, SPAN);
  v[0] += (x - p[0]) * inv; v[1] += (y - p[1]) * inv; v[2] += (z - p[2]) * inv;
  p[0] = x; p[1] = y; p[2] = z;
}
