// Small helpers for motion that repeats exactly at the same moment.
const { sin, floor, max, min, PI } = Math;
export const hash = (n) => { const s = sin(n * 127.1 + 311.7) * 43758.5453; return s - floor(s); };
export const ease = (t) => { t = min(1, max(0, t)); return t * t * (3 - 2 * t); };
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const wrap = (a) => { a = (a + PI) % (2 * PI); if (a < 0) a += 2 * PI; return a - PI; };
export const mix = (a, b, t) => a + (b - a) * t;
// Holds a value for a while, then eases to another. -1..1.
export function drift(t, seed, every, glide = 0.9) {
  const u = t / every + seed * 17, i = floor(u), k = (u - i) * every;
  const a = hash(i + seed * 91), b = hash(i + 1 + seed * 91);
  return (a + (b - a) * ease(k / glide)) * 2 - 1;
}
// A burst of activity now and then: 0 at rest, 1 under way.
export function burst(t, seed, every, share, ramp = 0.5) {
  const u = t / every + seed * 13, i = floor(u), k = (u - i) * every, len = every * share * (0.7 + 0.5 * hash(i * 3.1 + seed * 57));
  return ease(k / ramp) * ease((len - k) / (ramp * 1.2));
}
