// The phases of a ball carrier's moves, keyed from the plant (t = 0).
// Angles in degrees, hip height as a share of standing. Sideways values
// are positive toward the side he goes.

const D = Math.PI / 180;

// Each row: t, weight, forward lean, sideways lean, hips, sideways shift of
// the body (rig yd), chest turn toward the cut, free arm out.
const COLS = 8;
const table = (rows) => Float64Array.from(rows.flat());

// One-cut run: gather, plant, drive, exit.
const CUT = table([
  [-0.38, 0, 24, 0, 0.89, 0, 0, 0],
  [-0.18, 0.8, 25, 0, 0.86, -0.03, -4, 0.2],
  [0, 1, 24, 3, 0.8, -0.02, 0, 0.6],
  [0.1, 1, 23, 8, 0.79, 0.04, 6, 0.8],
  [0.2, 1, 22, 15, 0.8, 0.1, 12, 0.8],
  [0.32, 1, 21, 20, 0.81, 0.1, 14, 0.6],
  [0.48, 0.8, 21, 11, 0.86, 0.05, 6, 0.2],
  [0.68, 0, 20, 4, 0.89, 0, 0, 0],
]);
// Jump cut: a quarter-second hop sideways onto a wide base, then drive.
const JUMP = table([
  [-0.45, 0, 24, 0, 0.89, 0, 0, 0],
  [-0.3, 1, 24, -4, 0.83, -0.22, -8, 0.3],
  [-0.25, 1, 22, 4, 0.84, -0.2, -6, 0.5],
  [-0.12, 1, 18, 8, 0.95, 0.02, 0, 0.8],
  [0, 1, 24, 2, 0.79, 0.2, 2, 0.8],
  [0.1, 1, 24, 6, 0.77, 0.2, 6, 0.8],
  [0.22, 1, 23, 14, 0.8, 0.16, 12, 0.7],
  [0.34, 1, 22, 18, 0.82, 0.1, 12, 0.5],
  [0.5, 0.8, 21, 10, 0.86, 0.04, 5, 0.2],
  [0.7, 0, 20, 3, 0.89, 0, 0, 0],
]);
// Juke: sink, one hard push, shoulders away from the tackler, and back
// in stride by half a second.
const JUKE = table([
  [-0.4, 0, 20, 0, 0.9, 0, 0, 0],
  [-0.25, 0.6, 24, -3, 0.86, -0.06, -8, 0.2],
  [-0.12, 1, 35, -8, 0.76, -0.13, -14, 0.5],
  [-0.02, 1, 36, -2, 0.72, -0.1, -2, 0.7],
  [0.05, 1, 32, 11, 0.76, 0.06, 20, 0.9],
  [0.13, 1, 28, 17, 0.8, 0.17, 30, 1],
  [0.24, 1, 25, 12, 0.85, 0.22, 26, 0.6],
  [0.35, 0.85, 22, 5, 0.89, 0.17, 10, 0.2],
  [0.47, 0.45, 20, 2, 0.9, 0.07, 3, 0],
  [0.62, 0, 20, 0, 0.9, 0, 0, 0],
]);
// Spin: keyed over a 0.6 s turn, both hands on the ball.
const SPIN = table([
  [-0.2, 0, 22, 0, 0.88, 0, 0, 0],
  [0, 1, 26, 4, 0.82, 0, 0, 0],
  [0.15, 1, 20, 6, 0.8, 0.08, 0, 0],
  [0.3, 1, 16, 6, 0.8, 0.12, 0, 0],
  [0.45, 1, 20, 5, 0.81, 0.1, 0, 0],
  [0.6, 1, 25, 2, 0.83, 0.06, 0, 0],
  [0.9, 0, 21, 0, 0.89, 0, 0, 0],
]);

export const TABLES = { cut: CUT, jump: JUMP, juke: JUKE, spin: SPIN };
export const startOf = (kind) => TABLES[kind][0];
export const endOf = (kind) => { const T = TABLES[kind]; return T[T.length - COLS]; };

export const createKey = () => ({ w: 0, fwd: 0, side: 0, hip: 0.9, shift: 0, twist: 0, arm: 0, spin: 0 });

// Fills `o` for move `kind` at `t` seconds from its plant. Radians out.
export function keyAt(o, kind, t) {
  const T = TABLES[kind], n = T.length / COLS;
  let i = 0;
  while (i < n - 2 && t > T[(i + 1) * COLS]) i++;
  const a = i * COLS, b = a + COLS;
  let u = (t - T[a]) / (T[b] - T[a]);
  u = u < 0 ? 0 : u > 1 ? 1 : u;
  // Mostly straight between keys, so the peaks keep their snap.
  u = u * 0.5 + u * u * (3 - 2 * u) * 0.5;
  o.w = T[a + 1] + (T[b + 1] - T[a + 1]) * u;
  o.fwd = (T[a + 2] + (T[b + 2] - T[a + 2]) * u) * D;
  o.side = (T[a + 3] + (T[b + 3] - T[a + 3]) * u) * D;
  o.hip = T[a + 4] + (T[b + 4] - T[a + 4]) * u;
  o.shift = T[a + 5] + (T[b + 5] - T[a + 5]) * u;
  o.twist = (T[a + 6] + (T[b + 6] - T[a + 6]) * u) * D;
  o.arm = T[a + 7] + (T[b + 7] - T[a + 7]) * u;
  o.spin = kind === "spin" ? spinAt(t) : 0;
  return o;
}
// A spin of `arc` radians begun at `from`, ending a full turn on, so that
// one begun facing another way still comes out along his run.
export function spinBy(t, arc, from = 0) {
  if (arc === 2 * Math.PI && !from) return spinAt(t);
  const s = t < from ? 0 : t > 0.6 ? 1 : (t - from) / (0.6 - from);
  return 2 * Math.PI - arc * (1 - (s * s * (3 - 2 * s) * 0.4 + s * 0.6));
}
// How far round a spin has come at `t`.
export function spinAt(t) {
  const s = t < 0 ? 0 : t > 0.6 ? 1 : t / 0.6;
  // An even turn over the whole 0.6 s, eased only at its ends.
  return (s * s * (3 - 2 * s) * 0.3 + s * 0.7) * 2 * Math.PI;
}
