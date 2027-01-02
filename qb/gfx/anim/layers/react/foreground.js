// Seen from the quarterback's helmet, a teammate close in front of the
// lens is only a helmet at the lower edge, and an arm he raises looks
// like the quarterback's own. Such men keep their arms down.
import { ramp } from "./kin.js";

// Yards from the lens inside which arms stay down, and beyond which
// they are free.
export const NEAR = 7, FREE = 9;
const RAISED = new Set(["one", "high", "point", "fist", "flex", "wide"]);
const WAIST = 1.0, HEAD = 1.9; // heights that must both be in the picture
const SIDE = 0.8, LOW = -0.85; // how near its edges he may stand

export const raises = (mv) => !!mv && RAISED.has(mv.look);

// The lens when it sits in his helmet, else null.
function lensOf(F) {
  const L = F.lens, e = F.eye, k = Math.max(1, F.scale || 1);
  if (!e || !L || !L.fwd || !Number.isFinite(L.x + L.y + L.z + L.fwd[0] + L.fwd[1] + L.fwd[2])) return null;
  return Math.hypot(L.x - e[0], L.y - e[1]) < 3 * k ? L : null;
}

// Yards from the helmet camera to (x, y). Infinity outside that view.
export function fromLens(F, x, y) {
  const e = F.eye;
  if (!e) return Infinity;
  const L = lensOf(F);
  return Math.hypot((L ? L.x : e[0]) - x, (L ? L.y : e[1]) - y) / (F.scale || 1);
}

export const inForeground = (F, x, y) => fromLens(F, x, y) < FREE;

// How much of move `mv` a teammate at (x, y) may show with his arms.
export const armsRoom = (F, mv, x, y) => (F.eye && raises(mv) ? ramp(NEAR, FREE, fromLens(F, x, y)) : 1);

// Where a point lands in the picture, -1..1 each way. False behind it.
const at = [0, 0];
function project(L, x, y, z) {
  const f = L.fwd, dx = x - L.x, dy = y - L.y, dz = z - L.z;
  const d = dx * f[0] + dy * f[1] + dz * f[2], flat = Math.hypot(f[0], f[1]);
  if (d < 0.1 || flat < 1e-3) return false;
  const rx = f[1] / flat, ry = -f[0] / flat;
  const ux = ry * f[2], uy = -rx * f[2], uz = rx * f[1] - ry * f[0];
  const h = Math.tan(((L.fov > 1 ? L.fov : 60) * Math.PI) / 360) * d;
  at[0] = (dx * rx + dy * ry) / (h * (L.aspect > 0.1 ? L.aspect : 16 / 9));
  at[1] = (dx * ux + dy * uy + dz * uz) / h;
  return true;
}

// How poorly a man at (x, y) would show a signal from the helmet: lower
// is better, Infinity when his body is out of the picture or too near.
// Without a lens, the view is taken to be on the spot (sx, sy).
export function signalCost(F, x, y, sx, sy) {
  const d = fromLens(F, x, y);
  if (d < FREE) return Infinity;
  const L = lensOf(F), k = F.scale || 1;
  if (!L) {
    const e = F.eye, a = Math.atan2(y - e[1], x - e[0]) - Math.atan2(sy - e[1], sx - e[0]);
    const off = Math.abs(Math.atan2(Math.sin(a), Math.cos(a)));
    return off > 0.45 ? Infinity : d + 20 * off;
  }
  if (!project(L, x, y, WAIST * k) || at[1] < LOW || Math.abs(at[0]) > SIDE) return Infinity;
  const off = Math.abs(at[0]);
  if (!project(L, x, y, HEAD * k) || at[1] > 0.8) return Infinity;
  return d + 8 * off;
}
