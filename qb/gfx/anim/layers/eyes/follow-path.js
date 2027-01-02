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

// Driven out at the target, then down and across toward the far hip.
const drive = (cross) => [
  [0.07, 0.82, -0.16, 1.22, 46, -0.3, 132, 85, 14],
  [0.16, 0.46 - 0.06 * cross, -0.46, 1.32, 22, -0.32, 112, 105, 16],
  [0.26, 0.02 - 0.12 * cross, -0.78, 1.32, 8, -0.3, 100, 110, 13],
  [0.36, -0.36 - 0.14 * cross, -1.2, 1.24, 8, -0.25, 98, 118, 10],
  [0.5, -0.5 - 0.14 * cross, -1.9, 1.08, 8, -0.2, 102, 118, 6],
];
// Let go high, held toward the target a moment, then brought across.
const lob = (cross, hold) => [
  [0.09, 0.78, -0.1 + 0.04 * hold, 1.3, 64, -0.25, 138, 85, 18],
  [0.2 + 0.03 * hold, 0.58 - 0.06 * cross, -0.34 + 0.04 * hold, 1.38, 44, -0.3, 122, 100, 18],
  [0.32 + 0.03 * hold, 0.14 - 0.1 * cross, -0.68, 1.36, 20, -0.3, 102, 110, 13],
  [0.44 + 0.03 * hold, -0.26 - 0.12 * cross, -1.18, 1.24, 10, -0.25, 98, 118, 10],
  [0.58 + 0.03 * hold, -0.42 - 0.12 * cross, -1.9, 1.08, 8, -0.2, 102, 118, 6],
];
// On the run the arm comes round lower and flatter.
const sweep = [
  [0.07, 0.88, -0.3, 1.22, 40, -0.3, 132, 75, 13],
  [0.15, 0.44, -0.52, 1.3, 20, -0.32, 112, 95, 14],
  [0.24, -0.08, -0.76, 1.3, 10, -0.3, 100, 110, 12],
  [0.33, -0.5, -1.18, 1.22, 6, -0.25, 98, 118, 8],
  [0.47, -0.66, -1.9, 1.08, 6, -0.2, 102, 118, 6],
];
// Hit as he throws, the arm is left up a moment and crosses less.
const struck = [
  [0.09, 0.86, -0.1, 1.18, 60, -0.3, 130, 75, 14],
  [0.2, 0.7, -0.3, 1.24, 44, -0.3, 116, 95, 16],
  [0.3, 0.4, -0.7, 1.24, 28, -0.28, 104, 110, 13],
  [0.4, 0.12, -1.2, 1.18, 20, -0.24, 100, 118, 10],
  [0.54, 0.0, -1.9, 1.05, 16, -0.2, 104, 118, 6],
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
