// The paths the throwing arm takes once the ball has left the hand.
// Each key is [seconds after release, right, up, reach, lie, away, elbow, turn, flex]:
//   right, up: the wrist in the picture, in half picture heights
//   reach: its depth over the depth it was let go at
//   lie: degrees the forearm runs from wrist to elbow, 0 to the right, 90 down
//   away: how far the elbow leans off from the eye along the line of sight
//   elbow: degrees inside the elbow
//   turn: degrees the forearm has turned over, 0 palm in, 90 palm down and away, 180 thumb down
//   flex: degrees the wrist bends toward the palm
import { clamp, lerp } from "../../locomotion/math.js";

export const KEY = 9;

// Driven out at the target, then down the right side and across low in
// the picture toward the far hip, clear of where the ball is watched.
const drive = (cross) => [
  [0.06, 0.86, -0.28, 1.26, 38, -0.25, 126, 85, 12],
  [0.13, 0.6 - 0.04 * cross, -0.6, 1.36, 14, -0.25, 106, 100, 12],
  [0.2, 0.14 - 0.08 * cross, -0.84, 1.36, 6, -0.25, 100, 110, 10],
  [0.27, -0.3 - 0.1 * cross, -1.1, 1.26, 8, -0.24, 102, 115, 8],
  [0.42, -0.46 - 0.1 * cross, -1.9, 1.08, 8, -0.2, 106, 115, 6],
];
// Let go high, held toward the target a moment, then brought down and across.
const lob = (cross, hold) => [
  [0.08, 0.8, -0.14 + 0.04 * hold, 1.3, 64, -0.25, 138, 85, 14],
  [0.17 + 0.02 * hold, 0.68 - 0.04 * cross, -0.5 + 0.04 * hold, 1.4, 26, -0.25, 112, 100, 14],
  [0.26 + 0.02 * hold, 0.18 - 0.08 * cross, -0.82, 1.38, 8, -0.25, 100, 110, 10],
  [0.34 + 0.02 * hold, -0.28 - 0.1 * cross, -1.1, 1.26, 10, -0.24, 102, 115, 8],
  [0.5 + 0.02 * hold, -0.5 - 0.1 * cross, -1.9, 1.08, 8, -0.2, 106, 115, 6],
];
// On the run the arm comes round lower and flatter.
const sweep = [
  [0.06, 0.9, -0.4, 1.26, 32, -0.25, 126, 85, 12],
  [0.12, 0.62, -0.66, 1.34, 12, -0.25, 106, 100, 12],
  [0.19, 0.18, -0.86, 1.34, 6, -0.25, 100, 110, 10],
  [0.26, -0.34, -1.1, 1.24, 6, -0.24, 102, 115, 8],
  [0.4, -0.56, -1.9, 1.08, 6, -0.2, 106, 115, 6],
];
// Hit as he throws, the arm is left up a moment and crosses less.
const struck = [
  [0.08, 0.88, -0.18, 1.2, 60, -0.28, 130, 80, 12],
  [0.17, 0.76, -0.46, 1.26, 44, -0.3, 116, 95, 14],
  [0.25, 0.5, -0.82, 1.26, 26, -0.28, 106, 108, 10],
  [0.33, 0.2, -1.16, 1.2, 20, -0.24, 102, 112, 8],
  [0.47, 0.05, -1.9, 1.05, 16, -0.2, 106, 112, 6],
];

const mixKeys = (a, b, k) => (k <= 0 ? a : k >= 1 ? b : a.map((p, i) => p.map((v, j) => lerp(v, b[i][j], k))));

const made = new Map();
// `lob` 0 bullet, 0.5 touch, 1 lob. `depth` 0 short .. 1 deep. `run` 0..1.
export function followOf(high, depth = 0.5, run = 0, hit = false) {
  const a = Math.round(clamp(high, 0, 1) * 2), b = Math.round(clamp(depth, 0, 1) * 4), c = Math.round(clamp(run, 0, 1) * 2);
  const key = ((a * 5 + b) * 3 + c) * 2 + (hit ? 1 : 0);
  let P = made.get(key);
  if (!P) {
    const h = a / 2, d = b / 4, r = c / 2;
    let keys = mixKeys(drive(d), lob(d, 1 - d), h === 0.5 ? 0.75 : h);
    keys = mixKeys(keys, sweep, r * (1 - 0.5 * h));
    if (hit) keys = mixKeys(keys, struck, 0.8);
    made.set(key, (P = { keys, out: keys[3][0], end: keys[4][0] }));
  }
  return P;
}

// One unbroken curve through `keys`, leaving `first` (a key at time 0)
// at speed. Writes the key at `t` into `o`.
export function along(keys, first, t, o) {
  const n = keys.length, at = (i) => (i < 0 ? first : keys[i]);
  let i = -1;
  while (i < n - 2 && t > keys[i + 1][0]) i++;
  const a = at(i), b = at(i + 1), h = b[0] - a[0], u = clamp((t - a[0]) / h, 0, 1), u2 = u * u, u3 = u2 * u;
  const p = i >= 0 ? at(i - 1) : null, q = i + 2 < n ? at(i + 2) : null;
  o[0] = t;
  for (let k = 1; k < KEY; k++) {
    const ma = p ? (b[k] - p[k]) / (b[0] - p[0]) : (1.2 * (b[k] - a[k])) / h;
    const mb = q ? (q[k] - a[k]) / (q[0] - a[0]) : 0;
    o[k] = (2 * u3 - 3 * u2 + 1) * a[k] + (u3 - 2 * u2 + u) * h * ma + (3 * u2 - 2 * u3) * b[k] + (u3 - u2) * h * mb;
  }
  return o;
}
