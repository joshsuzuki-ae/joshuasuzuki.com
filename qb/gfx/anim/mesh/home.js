// How soon the back finds his own path again after a shotgun exchange.
// The room he is given off the camera (room.js) is let go before he
// reaches the bodies ahead of him, so that he goes through the line where
// the simulation takes him. This only decides how much of that room is
// left. It moves nobody else and never moves him further off.
import { clamp } from "../locomotion/math.js";

export const HOME = Object.freeze({
  reach: 1.0, near: 0.75, // yards from another body at which he is back on his path (RPO, other exchanges)
  ahead: 1.2, // seconds looked ahead
  early: 0.1, // seconds to spare
  soon: 0.35, most: 0.9, other: 1.5, // shortest and longest the way home takes
  clear: 1.25, look: 0.3, // yards he keeps off the camera on the way, and seconds looked ahead for it
  fast: 2.6, grip: 14, // yd/s and yd/s2 the room is let go at
});

export const createHome = () => ({ on: false, cut: false, x: 0, y: 0, n: 0, u: 1, v: 0, due: 0, from: 0 });

// Seconds until the back `it`, moved by (ox, oy), comes within `r` of
// anyone else in `list`, or `ahead` when nobody is near.
export function timeToBody(list, it, qb, ox, oy, r, ahead) {
  const p = it.p, vx = p.vx || 0, vy = p.vy || 0;
  let best = ahead;
  for (let i = 0; i < list.length; i++) {
    const q = list[i];
    if (q === it || q.p === qb || q.p.id === qb.id) continue;
    const dx = q.x - it.x, dy = q.y - it.y;
    if (dx * dx + dy * dy > 100) continue;
    const wx = (q.p.vx || 0) - vx, wy = (q.p.vy || 0) - vy;
    best = Math.min(best, enters(dx, dy, wx, wy, r, best), enters(dx - ox, dy - oy, wx, wy, r, best), enters(dx - ox / 2, dy - oy / 2, wx, wy, r, best));
    if (best <= 0) return 0;
  }
  return best;
}

// When a point (x, y) moving at (vx, vy) comes within `r` of the origin.
function enters(x, y, vx, vy, r, cap) {
  const c = x * x + y * y - r * r;
  if (c <= 0) return 0;
  const a = vx * vx + vy * vy, b = x * vx + y * vy;
  if (a < 1e-6 || b >= 0) return cap;
  const h = b * b - a * c;
  return h < 0 ? cap : Math.min(cap, (-b - Math.sqrt(h)) / a);
}

// The least share of the room (x, y) that keeps a point (rx, ry) from the
// camera `r` off it.
export function shareClear(rx, ry, x, y, r) {
  const a = x * x + y * y, c = rx * rx + ry * ry - r * r;
  if (c >= 0 || a < 1e-8) return 0;
  const b = rx * x + ry * y;
  return clamp((-b + Math.sqrt(Math.max(0, b * b - a * c))) / a, 0, 1);
}

// Begins the way home from the room (x, y) at `t`.
export function startHome(H, x, y, t, most = HOME.most) {
  H.on = true; H.x = x; H.y = y; H.n = Math.hypot(x, y); H.u = H.n > 1e-4 ? 1 : 0; H.v = 0; H.from = t; H.due = t + most;
}

// Lets more of the room go. `eta`: seconds until he reaches a body.
// `floor`: the least share that keeps him clear of the camera.
export function stepHome(H, t, eta, floor, k, dt) {
  if (H.u <= 0) return 0;
  H.due = Math.min(H.due, Math.max(H.from + HOME.soon, t + eta - HOME.early));
  const left = Math.max(0.06, H.due - t), n = Math.max(H.n, 0.2 * k);
  const top = (HOME.fast * k) / n, grip = (HOME.grip * k) / n;
  // Eased in, then steady enough to arrive in time, and eased out.
  const over = Math.max(0, H.u - floor);
  let want = Math.min(top, (H.u / left) * 1.1);
  want = Math.min(want, Math.sqrt(2 * grip * over) + (floor > 0 ? 0 : 0.3 / n));
  if (H.u - floor < 0.02 && floor > 0) want = 0;
  H.v += clamp(want - H.v, -grip * 1.5 * dt, grip * dt);
  if (H.u - H.v * dt < floor) H.v = Math.max(0, (H.u - floor) / dt);
  H.u -= H.v * dt;
  if (H.u * H.n < 2e-3 && floor <= 0) H.u = H.v = 0;
  return H.u;
}
