import { hypot } from "./math.js";

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const len = (x, y) => hypot(x, y);
export const dist = (a, b) => hypot(a.x - b.x, a.y - b.y);
export const sign = (v) => (v < 0 ? -1 : 1);

export function norm(x, y) {
  const l = hypot(x, y);
  return l > 1e-9 ? { x: x / l, y: y / l } : { x: 0, y: 0 };
}

export function angleDiff(a, b) {
  let d = b - a;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return d;
}

export function rotateToward(current, target, maxStep) {
  const d = angleDiff(current, target);
  if (Math.abs(d) <= maxStep) return target;
  return current + Math.sign(d) * maxStep;
}

// Distance from point p to segment ab, plus the parameter t of the closest point.
export function pointSegment(p, a, b) {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const l2 = abx * abx + aby * aby;
  const t = l2 > 1e-9 ? clamp(((p.x - a.x) * abx + (p.y - a.y) * aby) / l2, 0, 1) : 0;
  const cx = a.x + abx * t;
  const cy = a.y + aby * t;
  return { d: hypot(p.x - cx, p.y - cy), t, x: cx, y: cy };
}
