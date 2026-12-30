// When a knocked ball meets the turf in the new renderer. It follows the
// seeded fall in gfx/football/loose.js (KNOCKS, looseRun) as gfx/anim/ball.js
// starts it. That code can't be imported here without loading the renderer,
// so the numbers are repeated; scripts/qb-polish-audio-bounces.test.js holds
// the two together.

const GRAVITY = 10.73;
const HANG = 0.9; // most seconds a knocked ball stays up
const STEP = 1 / 120;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

// keep: share of forward pace kept. pop: upward speed. side: sideways speed.
// hold: seconds in the hands first. carry: share of its fall kept.
const KNOCKS = {
  dropped: { keep: [0.06, 0.12], pop: [0.6, 2.2], side: [0.5, 1.4], hold: 0.06, carry: 0 },
  "broken up": { keep: [0.12, 0.26], pop: [-1.8, 1.2], side: [1.8, 3.2], hold: 0, carry: 0.1 },
  contested: { keep: [0.1, 0.2], pop: [2.0, 3.4], side: [1.0, 2.2], hold: 0.03, carry: 0 },
  tipped: { keep: [0.22, 0.32], pop: [3.0, 4.2], side: [1.0, 2.2], hold: 0, carry: 0.05 },
  "batted at the line": { keep: [-0.06, 0.12], pop: [2.8, 4.2], side: [1.2, 2.2], hold: 0, carry: 0 },
};

function seedOf(...xs) {
  let h = 2166136261;
  for (const x of xs) {
    h = Math.imul(h ^ Math.round((Number.isFinite(x) ? x : 0) * 997), 16777619);
    h ^= h >>> 13;
    h = Math.imul(h, 0x5bd1e995);
    h ^= h >>> 15;
  }
  return h >>> 0;
}
function diceOf(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const between = (r, [a, b]) => a + (b - a) * r();
// The fall is stepped at 120 Hz and lands at the end of the step it touches in.
const stepped = (t) => Math.ceil(t / STEP - 1e-6) * STEP;

// [{ t, x, y, hard }] as bounces() gives, or null when this isn't such a ball.
export function drawnBounces(b, why, t, inside = true) {
  if (!Object.hasOwn(KNOCKS, why || "") || !b || !(b.T > 0) || !b.from || !b.target) return null;
  const K = KNOCKS[why];
  const seed = seedOf(b.releaseT || 0, b.from.x, b.from.y, b.target.x, b.target.y, b.T) ^ 0x51ed;
  const r = diceOf(seed);
  const vx = (b.target.x - b.from.x) / b.T;
  const vy = (b.target.y - b.from.y) / b.T;
  const vz = (b.vz0 || 0) - GRAVITY * clamp(t - (b.releaseT || 0), 0, b.T);
  const flat = Math.hypot(vx, vy);
  const dx = flat > 1e-3 ? vx / flat : 0;
  const dy = flat > 1e-3 ? vy / flat : 1;
  const sign = r() < 0.5 ? -1 : 1;
  const keep = between(r, K.keep);
  const pop = between(r, K.pop);
  const side = between(r, K.side) * sign;

  // How high its middle is when it touches: the drawn ball tumbles, so an average.
  const floor = (inside ? 0.3875 : 0.31) * 0.4;
  let x = b.x;
  let y = b.y;
  let z = Math.max(0.12, b.z || 0, floor);
  let at = 0;
  if (K.hold > 0) {
    let hx = vx;
    let hy = vy;
    let hz = vz;
    const k = Math.exp(-STEP * 45);
    for (let n = 0; ; n++) {
      hx *= k;
      hy *= k;
      hz = Math.max(0, hz) * k;
      x += hx * STEP;
      y += hy * STEP;
      z += hz * STEP;
      at = (n + 1) * STEP;
      if (at >= K.hold) break;
    }
  }
  let up = pop + clamp(vz, -8, 8) * K.carry;
  up = Math.min(up, Math.max(Math.min(2.2, pop), (0.5 * GRAVITY * HANG * HANG - z) / HANG));
  let fall = stepped((up + Math.sqrt(up * up + 2 * GRAVITY * (z - floor))) / GRAVITY);
  let down = GRAVITY * fall - up;
  // The renderer reins in a ball that would roll far from where it was hit.
  const goes = (fall + 0.6) * Math.hypot(flat * keep, side);
  const rein = goes > 3.2 ? clamp(2.6 / goes, 0.3, 1) : 1;
  let mx = vx * keep * rein + dy * side * rein;
  let my = vy * keep * rein - dx * side * rein;

  const q = diceOf(seed ^ 0x9e3779b9);
  if (pop > 1.5) q();
  const out = [];
  for (let n = 0; n < 3; n++) {
    x += mx * fall;
    y += my * fall;
    at += fall;
    out.push({ t: at, x, y, hard: clamp(down / 7, 0.3, 1) });
    const e = clamp(0.34 + 0.2 * 0.5 + (q() - 0.5) * 0.14, 0.3, 0.56);
    up = Math.min(down * e, 3.6);
    if (n === 0) up = Math.max(up, 2.0 + q() * 0.8);
    const pace = Math.hypot(mx, my);
    let next = Math.min(pace * (0.55 + 0.2 * q()), 10);
    q();
    if (next < 0.8 && n < 2) next = 0.8 + q() * 0.8;
    if (up < 0.9) break;
    q();
    q();
    const k = pace > 1e-6 ? next / pace : 0;
    mx *= k;
    my *= k;
    fall = stepped((2 * up) / GRAVITY);
    down = GRAVITY * fall - up;
  }
  return out;
}
