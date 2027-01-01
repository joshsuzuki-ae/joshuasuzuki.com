// The whole throwing stroke: load, stride, separation of hips and
// shoulders, cock, release and follow-through. It is a pure function of
// `u`, seconds from the release. Vectors lie in the throw's frame (x left,
// y up, z along the throw) unless marked otherwise. The tables follow the
// key poses measured off game tape.
import { clamp, lerp, smooth } from "../../locomotion/math.js";
import { STYLES } from "../../qb-throw.js";
import { plainStyle } from "../throw/style.js";

export const BEGIN = -0.55; // the load starts
export const PART = -0.32; // the hands come apart
export const PLANT = -0.2; // the front foot lands

const D2R = Math.PI / 180;

// u, hip closed, chest closed, lean left, lean forward (all degrees),
// shoulder tilt, front knee flexion, weight along the stride (0 back foot,
// 1 front foot), shift left (yd).
const BODY = [
  [-0.55, 56, 60, 0, 5, 0, 36, 0.35, 0],
  [-0.44, 68, 76, -3, 1, 0, 34, 0.33, -0.01],
  [-0.33, 76, 88, -5, -3, 0, 30, 0.33, -0.02],
  [-0.26, 77, 93, -6, -5, 0, 25, 0.34, -0.02],
  [-0.2, 73, 93, -6, -5, 0, 22, 0.39, -0.02],
  [-0.16, 65, 90, -5, -4, 1, 23, 0.45, -0.01],
  [-0.13, 55, 83, -4, -2, 3, 24, 0.51, -0.01],
  [-0.1, 42, 70, -3, 1, 6, 24, 0.57, 0],
  [-0.07, 29, 52, -1, 4, 10, 23, 0.62, 0.01],
  [-0.035, 15, 27, 3, 9, 15, 21, 0.66, 0.02],
  [0, 3, 5, 7, 12, 18, 20, 0.68, 0.03],
  [0.05, -11, -19, 12, 17, 17, 23, 0.7, 0.04],
  [0.11, -21, -34, 15, 21, 13, 28, 0.73, 0.05],
  [0.17, -24, -40, 14, 22, 9, 31, 0.75, 0.05],
  [0.24, -24, -40, 11, 18, 6, 31, 0.77, 0.05],
  [0.32, -21, -35, 7, 11, 4, 29, 0.8, 0.05],
  [0.42, -15, -26, 4, 6, 2, 26, 0.83, 0.04],
  [0.55, -8, -15, 1, 5, 1, 23, 0.86, 0.03],
  [0.72, -3, -7, 0, 5, 0, 22, 0.87, 0.02],
  [1.0, 0, -3, 0, 4, 0, 20, 0.88, 0.01],
];

// How far the wrist is from the shoulder, in arm lengths, for a flexion.
const reachOf = (deg) => Math.sqrt(0.5 + 0.5 * Math.cos(deg * D2R));
// Rows of [u, direction x y z, flexion, ...] become [u, x y z, reach, ...].
function path(K) {
  return K.map((r) => {
    const n = Math.hypot(r[1], r[2], r[3]);
    return [r[0], r[1] / n, r[2] / n, r[3] / n, reachOf(r[4]), ...r.slice(5)];
  });
}

// Throwing arm: u, wrist from the shoulder, elbow flexion, where the elbow
// points, where the palm faces, how far the wrist bends back.
const ARM = path([
  [-0.42, -0.64, -0.426, 0.64, 120, -0.2, -0.9, -0.4, -0.2, 0.1, 0.95, 0.3],
  [-0.35, -0.896, -0.314, 0.314, 122, -0.1, -0.9, -0.45, -0.5, 0.1, 0.85, 0.35],
  [-0.3, -0.981, -0.0467, -0.187, 122, -0.15, -0.95, -0.3, -0.8, 0.1, 0.6, 0.4],
  [-0.25, -0.795, 0.164, -0.584, 120, -0.21, -0.98, 0.016, -0.95, 0.15, 0.2, 0.5],
  [-0.21, -0.778, 0.399, -0.486, 110, -0.52, -0.85, 0.13, -0.95, 0.25, -0.1, 0.55],
  [-0.17, -0.704, 0.502, -0.502, 100, -0.69, -0.64, 0.33, -0.9, 0.3, 0.1, 0.6],
  [-0.135, -0.715, 0.495, -0.495, 93, -0.7, -0.51, 0.51, -0.75, 0.45, 0.45, 0.68],
  [-0.11, -0.752, 0.479, -0.453, 90, -0.65, -0.42, 0.63, -0.55, 0.5, 0.65, 0.7],
  [-0.1, -0.776, 0.475, -0.415, 89, -0.61, -0.4, 0.68, -0.46, 0.5, 0.71, 0.7],
  [-0.085, -0.811, 0.478, -0.337, 87, -0.51, -0.34, 0.79, -0.34, 0.5, 0.79, 0.7],
  [-0.07, -0.81, 0.531, -0.25, 82, -0.5, -0.33, 0.8, -0.23, 0.49, 0.86, 0.69],
  [-0.058, -0.785, 0.593, -0.181, 77, -0.5, -0.35, 0.78, -0.12, 0.42, 0.88, 0.6],
  [-0.046, -0.742, 0.662, -0.108, 71, -0.51, -0.39, 0.76, -0.012, 0.35, 0.91, 0.52],
  [-0.034, -0.685, 0.729, -0.0221, 65, -0.52, -0.43, 0.72, 0.11, 0.28, 0.94, 0.43],
  [-0.022, -0.618, 0.782, 0.0839, 57, -0.54, -0.47, 0.69, 0.21, 0.19, 0.94, 0.32],
  [-0.011, -0.561, 0.802, 0.207, 47, -0.55, -0.51, 0.66, 0.31, 0.092, 0.93, 0.21],
  [0, -0.519, 0.778, 0.353, 36, -0.55, -0.52, 0.65, 0.4, -0.00019, 0.92, 0.1],
  [0.016, -0.453, 0.685, 0.571, 31, -0.59, -0.54, 0.59, 0.48, -0.095, 0.86, -0.015],
  [0.033, -0.353, 0.55, 0.757, 31, -0.64, -0.56, 0.52, 0.56, -0.2, 0.76, -0.13],
  [0.05, -0.233, 0.391, 0.89, 31, -0.68, -0.57, 0.47, 0.63, -0.32, 0.64, -0.24],
  [0.07, -0.0824, 0.194, 0.978, 31, -0.72, -0.56, 0.43, 0.68, -0.44, 0.45, -0.33],
  [0.09, 0.0656, 0.00119, 0.998, 36, -0.75, -0.54, 0.4, 0.7, -0.56, 0.24, -0.39],
  [0.115, 0.233, -0.216, 0.948, 46, -0.76, -0.47, 0.44, 0.6, -0.64, -0.08, -0.4],
  [0.145, 0.395, -0.426, 0.814, 54, -0.76, -0.4, 0.5, 0.45, -0.7, -0.4, -0.38],
  [0.18, 0.521, -0.591, 0.616, 58, -0.74, -0.31, 0.58, 0.25, -0.68, -0.64, -0.32],
  [0.22, 0.596, -0.69, 0.411, 58, -0.73, -0.23, 0.63, 0.034, -0.63, -0.74, -0.24],
  [0.27, 0.629, -0.736, 0.25, 58, -0.72, -0.17, 0.67, -0.15, -0.57, -0.79, -0.17],
  [0.33, 0.636, -0.746, 0.199, 58, -0.72, -0.15, 0.68, -0.2, -0.55, -0.8, -0.15],
  [0.44, 0.52, -0.83, 0.2, 54, -0.75, -0.15, 0.6, -0.35, -0.5, -0.8, -0.12],
  [0.58, 0.3, -0.92, 0.24, 48, -0.75, -0.12, 0.35, -0.5, -0.4, -0.75, -0.1],
  [0.76, 0.04, -0.97, 0.2, 48, -0.65, -0.1, -0.1, -0.7, -0.25, -0.65, -0.1],
  [1.0, -0.1, -0.97, 0.16, 52, -0.6, -0.1, -0.4, -0.8, -0.2, -0.5, -0.1],
]);

// The held finish: the arm reaches out after the ball and lingers there
// before it comes down.
const HELD = path([
  [0, -0.519, 0.778, 0.353, 36, -0.55, -0.52, 0.65, 0.4, -0.00019, 0.92, 0.1],
  [0.016, -0.461, 0.696, 0.55, 31, -0.59, -0.54, 0.59, 0.47, -0.086, 0.86, -0.0031],
  [0.033, -0.394, 0.605, 0.692, 31, -0.62, -0.55, 0.55, 0.53, -0.16, 0.81, -0.088],
  [0.05, -0.331, 0.521, 0.787, 31, -0.65, -0.56, 0.51, 0.57, -0.23, 0.74, -0.15],
  [0.075, -0.253, 0.418, 0.873, 31, -0.68, -0.57, 0.48, 0.62, -0.3, 0.67, -0.22],
  [0.1, -0.193, 0.338, 0.921, 31, -0.7, -0.57, 0.46, 0.65, -0.35, 0.6, -0.27],
  [0.14, -0.123, 0.247, 0.961, 31, -0.71, -0.57, 0.44, 0.67, -0.41, 0.51, -0.31],
  [0.18, -0.0713, 0.179, 0.981, 32, -0.72, -0.56, 0.43, 0.68, -0.45, 0.43, -0.33],
  [0.22, 0.024, 0.0552, 0.998, 34, -0.74, -0.54, 0.41, 0.69, -0.53, 0.3, -0.37],
  [0.26, 0.206, -0.181, 0.962, 44, -0.75, -0.49, 0.43, 0.62, -0.63, -0.024, -0.4],
  [0.3, 0.421, -0.461, 0.781, 55, -0.75, -0.38, 0.51, 0.42, -0.7, -0.45, -0.37],
  [0.35, 0.591, -0.683, 0.43, 58, -0.73, -0.23, 0.63, 0.056, -0.63, -0.74, -0.25],
  [0.42, 0.636, -0.746, 0.199, 58, -0.72, -0.15, 0.68, -0.2, -0.55, -0.8, -0.15],
  [0.52, 0.48, -0.85, 0.22, 52, -0.75, -0.15, 0.6, -0.35, -0.5, -0.8, -0.12],
  [0.72, 0.12, -0.96, 0.22, 48, -0.7, -0.1, 0.1, -0.6, -0.3, -0.7, -0.1],
  [1.0, -0.1, -0.97, 0.16, 52, -0.6, -0.1, -0.4, -0.8, -0.2, -0.5, -0.1],
]);

// Sidearm: the ball drops on the way back and the arm sweeps round flat.
const SIDE = path([
  [-0.42, -0.3, -0.26, 0.3, 112, -0.2, -0.9, -0.4, -0.2, 0.1, 0.95, 0.3],
  [-0.35, -0.42, -0.3, 0.1, 108, -0.3, -0.8, -0.5, -0.3, 0.4, 0.85, 0.35],
  [-0.3, -0.5, -0.5, -0.2, 92, -0.4, -0.7, -0.55, -0.3, 0.6, 0.7, 0.4],
  [-0.25, -0.5, -0.58, -0.55, 74, -0.5, -0.75, -0.4, 0.0, 0.8, 0.6, 0.5],
  [-0.2, -0.5, -0.5, -0.72, 66, -0.7, -0.7, -0.1, 0.2, 0.8, 0.55, 0.55],
  [-0.15, -0.6, -0.36, -0.72, 68, -0.75, -0.6, 0.25, 0.3, 0.7, 0.65, 0.6],
  [-0.11, -0.72, -0.24, -0.62, 70, -0.65, -0.5, 0.55, 0.4, 0.55, 0.72, 0.6],
  [-0.075, -0.85, -0.12, -0.44, 64, -0.45, -0.45, 0.75, 0.45, 0.4, 0.8, 0.6],
  [-0.045, -0.93, -0.03, -0.2, 50, -0.25, -0.5, 0.82, 0.45, 0.25, 0.86, 0.45],
  [-0.02, -0.95, 0.03, 0.06, 38, -0.05, -0.6, 0.8, 0.45, 0.15, 0.88, 0.25],
  [0, -0.93, 0.06, 0.28, 30, 0.1, -0.7, 0.7, 0.5, 0.1, 0.86, 0.1],
  [0.03, -0.78, 0.07, 0.6, 28, 0.1, -0.85, 0.5, 0.65, 0.0, 0.75, -0.2],
  [0.065, -0.45, 0.06, 0.88, 32, -0.3, -0.9, 0.3, 0.8, -0.2, 0.55, -0.35],
  [0.1, -0.05, 0.02, 0.98, 42, -0.55, -0.8, 0.25, 0.85, -0.45, 0.2, -0.4],
  [0.14, 0.38, -0.04, 0.92, 56, -0.7, -0.7, 0.25, 0.7, -0.65, -0.2, -0.4],
  [0.19, 0.66, -0.14, 0.72, 68, -0.7, -0.65, 0.3, 0.4, -0.75, -0.5, -0.3],
  [0.25, 0.78, -0.26, 0.55, 72, -0.7, -0.6, 0.4, 0.1, -0.75, -0.65, -0.2],
  [0.42, 0.62, -0.62, 0.46, 58, -0.75, -0.4, 0.5, -0.2, -0.6, -0.75, -0.15],
  [0.7, 0.15, -0.94, 0.24, 42, -0.7, -0.1, 0.2, -0.6, -0.3, -0.7, -0.1],
  [1.0, -0.05, -0.95, 0.16, 44, -0.6, -0.1, -0.4, -0.8, -0.2, -0.5, -0.1],
]);

const SHORT = [-0.5, 0.3, -0.2], SHORT_SIDE = [-0.7, -0.2, -0.2];

// Guide arm in the chest's frame: u, wrist, flexion, elbow, palm.
const GUIDE = path([
  [-0.42, -0.3, -0.3, 0.45, 112, 0.55, -0.8, -0.2, -0.8, 0.0, -0.5],
  [-0.32, -0.12, -0.24, 0.52, 110, 0.6, -0.78, -0.2, -0.8, -0.4, -0.3],
  [-0.25, 0.26, -0.2, 0.48, 108, 0.2, -0.85, -0.5, -0.7, -0.6, -0.2],
  [-0.19, 0.38, -0.18, 0.42, 110, 0.1, -0.85, -0.5, -0.7, -0.7, 0.0],
  [-0.13, 0.26, -0.22, 0.42, 116, 0.2, -0.8, -0.55, -0.8, -0.5, -0.3],
  [-0.07, -0.04, -0.28, 0.42, 122, 0.25, -0.9, -0.3, -0.8, -0.3, -0.5],
  [-0.02, -0.24, -0.32, 0.38, 126, 0.2, -0.95, -0.2, -0.6, -0.1, -0.8],
  [0.06, -0.32, -0.34, 0.34, 128, 0.15, -0.97, -0.15, -0.5, 0.0, -0.85],
  [0.16, -0.34, -0.36, 0.32, 128, 0.12, -0.97, -0.15, -0.5, 0.0, -0.85],
  [0.32, -0.3, -0.4, 0.32, 124, 0.15, -0.95, -0.25, -0.6, 0.0, -0.8],
  [0.52, -0.06, -0.7, 0.2, 96, 0.3, -0.6, -0.7, -0.9, 0.0, -0.4],
  [0.75, 0.1, -0.88, 0.18, 60, 0.5, -0.15, -0.85, -1, 0.0, -0.1],
  [1.0, 0.13, -0.9, 0.14, 60, 0.45, -0.1, -0.9, -1, 0.0, -0.1],
]);
// The same arm swung out wide for balance.
const WIDE = path([
  [-0.13, 0.26, -0.22, 0.42, 116, 0.2, -0.8, -0.55, -0.8, -0.5, -0.3],
  [-0.07, 0.36, -0.26, 0.4, 106, 0.4, -0.75, -0.55, -0.7, -0.5, -0.5],
  [-0.02, 0.6, -0.26, 0.3, 88, 0.4, -0.72, -0.55, -0.5, -0.65, -0.55],
  [0.04, 0.78, -0.3, 0.16, 62, 0.3, -0.72, -0.62, -0.3, -0.85, -0.4],
  [0.11, 0.88, -0.34, 0.02, 42, 0.2, -0.72, -0.66, -0.25, -0.93, -0.25],
  [0.2, 0.88, -0.42, -0.06, 40, 0.2, -0.7, -0.68, -0.3, -0.93, -0.2],
  [0.32, 0.82, -0.54, -0.04, 46, 0.2, -0.65, -0.72, -0.4, -0.9, -0.15],
  [0.48, 0.64, -0.72, 0.06, 52, 0.35, -0.4, -0.85, -0.6, -0.75, -0.1],
  [0.72, 0.3, -0.9, 0.12, 54, 0.5, -0.12, -0.86, -0.9, -0.4, -0.1],
  [1.0, 0.13, -0.9, 0.14, 60, 0.45, -0.1, -0.9, -1, 0.0, -0.1],
]);

// `S` is what pickThrow() gave. `amp` scales the windup down when time is
// short. `K` is styleOf()'s account of this throw.
export function shapeOf(S, amp = 1, K = null) {
  const B = STYLES[S.name] || STYLES.drive, d = (n) => S[n] - B[n];
  K ||= plainStyle(S.name);
  const off = K.how === "set" ? 0 : 1;
  // The small per-throw variation pickThrow() added is kept.
  return {
    ...S, ...K, amp, reach: 1,
    coil: (K.how === "run" ? 0.75 : off ? 0.88 : 1) * lerp(0.55, 1, clamp((amp - 0.4) / 0.6, 0, 1)) + d("coil") * 0.6,
    turn: 1 + d("turn") * 0.5, slot: 62 * D2R - K.slotAt,
    lean: 1, side: 1, arch: 0, dip: 1, drive: K.how === "hit" ? 0.3 : off ? 0.6 : 1,
    tempo: K.follow / 0.24, loft: K.held,
    through: K.foot === "through" ? 1 : K.foot === "step" ? 0.5 : 0,
    hold: K.held > 0.5 ? 0.48 : 0.42, out: K.foot === "drag" ? 0.52 : 0.45,
    span: K.span * lerp(0.85, 1, clamp((amp - 0.6) / 0.4, 0, 1)),
  };
}

// Cubic Hermite through unevenly spaced rows, flat at the ends.
function row(K, t) {
  let i = 0;
  while (i < K.length - 2 && K[i + 1][0] < t) i++;
  return i;
}
function val(K, i, t, c) {
  const n = K.length, a = K[i], b = K[i + 1], h = b[0] - a[0], u = clamp((t - a[0]) / h, 0, 1);
  const ma = i > 0 ? ((b[c] - K[i - 1][c]) / (b[0] - K[i - 1][0])) * h : 0;
  const mb = i + 2 < n ? ((K[i + 2][c] - a[c]) / (K[i + 2][0] - a[0])) * h : 0;
  const u2 = u * u, u3 = u2 * u;
  return (2 * u3 - 3 * u2 + 1) * a[c] + (u3 - 2 * u2 + u) * ma + (3 * u2 - 2 * u3) * b[c] + (u3 - u2) * mb;
}
const vec = (K, i, t, c) => [val(K, i, t, c), val(K, i, t, c + 1), val(K, i, t, c + 2)];
const turnY = (v, a) => { const c = Math.cos(a), s = Math.sin(a); return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c]; };
const mix3 = (a, b, w) => [lerp(a[0], b[0], w), lerp(a[1], b[1], w), lerp(a[2], b[2], w)];
// A wrist on its arc, so that the arm keeps its length between rows.
function along(K, i, t) {
  const x = val(K, i, t, 1), y = val(K, i, t, 2), z = val(K, i, t, 3), r = val(K, i, t, 4) / (Math.hypot(x, y, z) || 1);
  return [x * r, y * r, z * r];
}
function arc(a, b, w) {
  const ra = Math.hypot(a[0], a[1], a[2]), rb = Math.hypot(b[0], b[1], b[2]), m = mix3(a, b, w), n = Math.hypot(m[0], m[1], m[2]) || 1, r = lerp(ra, rb, w) / n;
  return [m[0] * r, m[1] * r, m[2] * r];
}

// Reference time for `t` seconds from release once the ball is gone.
export function after(S, t) {
  if (t <= 0) return t;
  // The hand leaves at one speed whatever the pace of the finish.
  const e = 0.12, g = t < e ? (t * t) / (2 * e) : t - e / 2;
  return t + g * (1 / (S.tempo || 1) - 1);
}

// This throw's own pace before release. The last stretch into the release
// keeps its speed; the load and takeback before it stretch or shrink.
const KEEP = 0.1;
const paceOf = (S) => clamp(((S.wind || -PART) - KEEP) / (-PART - KEEP), 0.6, 1.4);
export function pace(S, r) {
  if (r >= -KEEP) return r;
  const k = paceOf(S), x = -r - KEEP, e = 0.06;
  // Eased into the new pace over `e`.
  const g = x < e ? (x * x) / (2 * e) : x - e / 2;
  return r - g * (1 / k - 1);
}
// Seconds before release at which reference time u falls.
export function unpace(S, u) {
  if (u >= -KEEP) return u;
  const k = paceOf(S);
  let r = -KEEP + (u + KEEP) * k;
  for (let i = 0; i < 4; i++) r += (u - pace(S, r)) * k;
  return r;
}

// Reference time `r` seconds before release when only `W` seconds were
// there for the windup. The last stretch keeps close to its own pace.
export function before(r, W, u0 = BEGIN) {
  if (W >= -BEGIN) return r;
  const x = clamp(1 + r / W, 0, 1), e = Math.min(1, (W / -u0) * 1.25), s0 = Math.min(1.8, 2 - e);
  const x2 = x * x, x3 = x2 * x;
  return u0 * (1 - ((x3 - 2 * x2 + x) * s0 + 3 * x2 - 2 * x3 + (x3 - x2) * e));
}

// Lean in the units the body is built with, for an angle of the trunk.
const LEAN = 0.9;
const leanOf = (deg) => Math.tan(deg * D2R) * LEAN;

export function strokeBody(S, u, t = u) {
  const i = row(BODY, u), g = (c) => val(BODY, i, u, c);
  const post = smooth(-0.02, 0.14, u), past = (S.past / D2R) / 40;
  const hip0 = -g(1) * D2R, chest0 = -g(2) * D2R;
  // Separation survives a shallower coil.
  const sep = Math.max(0, hip0 - chest0) * (1 - Math.min(1, S.coil)) * (1 - post) * 0.8;
  const rotC = lerp(S.coil, S.turn * past, post), rotH = lerp(S.coil, S.turn * lerp(1, past, 0.8) * (S.foot === "through" ? 1.25 : S.foot === "step" ? 1 : 0.7), post);
  const chest = chest0 * rotC;

  // Lean: the reference's -5 at the plant and 12 at release become this throw's.
  const f0 = g(4), mine = u < -0.2 ? (S.back / D2R + 5) * smooth(BEGIN, -0.24, u) : lerp(S.back / D2R + 5, S.fwd / D2R - 12, smooth(-0.2, 0, u)) * lerp(1, 0.4, smooth(0.05, 0.3, u)) * (1 - smooth(0.3, 0.6, u));
  let fwd = f0 + mine;
  fwd = lerp(fwd, fwd * S.lean, smooth(-0.06, 0.1, u));
  if (S.sidearm && fwd > 0) fwd *= lerp(1, 0.7, post);
  const arch = (S.arch || 0) * (1 - 0.6 * smooth(0.02, 0.42, u)) * smooth(BEGIN, -0.3, u);
  const s0 = g(3), sk = (S.sideMax / D2R) / 14;
  const side = s0 * lerp(S.sidearm ? 0.3 : lerp(0.85, 1.15, S.deep), sk, smooth(-0.12, 0.1, u)) * S.side;
  const tilt = g(5) * ((S.tilt / D2R) / 18);
  const knee = g(6) + (S.knee / D2R - 20) * (1 - smooth(0.4, 0.9, u));
  // Weight. A leg swung through carries it on over the front foot; a
  // dragged foot leaves it between the two.
  let w = g(7);
  if (u > 0) {
    const more = S.foot === "through" ? 0.1 : S.foot === "drag" ? -0.14 : S.foot === "stay" ? -0.28 : -0.04;
    w += more * smooth(0, S.foot === "through" ? 0.3 : 0.5, u);
    if (S.foot === "through") w += 0.08 * smooth(-0.02, 0.16, u) * (1 - smooth(0.25, 0.5, u));
  }
  return {
    hip: hip0 * rotH + sep, chest, chest0, off: chest - chest0,
    side: leanOf(side), lean: leanOf(fwd) - arch,
    tilt: tilt * D2R, knee: knee * D2R, weight: w,
    dip: 0.02 * S.dip * (1 - smooth(-0.15, 0, u)),
    drive: (w - 0.6) * S.span * S.drive, shift: g(8) * S.side,
    settle: smooth(S.hold, S.hold + S.out, t),
    // How far the stroke has taken over from what he was doing.
    take: smooth(BEGIN, BEGIN + 0.22, u),
    gather: smooth(BEGIN + 0.04, PART, u),
    part: smooth(PART - 0.03 - (S.how === "run" ? 0.06 : 0), PART + 0.11, u),
  };
}

function armAt(K, u) {
  const i = row(K, u);
  return { p: along(K, i, u), e: vec(K, i, u, 5), n: vec(K, i, u, 8), bend: val(K, i, u, 11) };
}

// Throwing arm in the throw's frame. `off`: how much further round the
// chest is than the reference.
export function strokeArm(S, u, off, line = 0) {
  let A = armAt(S.sidearm ? SIDE : ARM, u);
  const held = S.sidearm ? 0 : clamp(S.loft || 0, 0, 1);
  if (held > 0 && u > 0) {
    const H = armAt(HELD, u);
    A = { p: arc(A.p, H.p, held), e: mix3(A.e, H.e, held), n: mix3(A.n, H.n, held), bend: lerp(A.bend, H.bend, held) };
  } else if (S.sidearm && S.loft > 0 && u > 0.03) {
    // Left out toward the target.
    const H = armAt(SIDE, 0.03 + (u - 0.03) * 0.35 + 0.65 * Math.max(0, u - 0.3));
    A = { p: arc(A.p, H.p, S.loft), e: mix3(A.e, H.e, S.loft), n: mix3(A.n, H.n, S.loft), bend: A.bend };
  }
  let p = A.p;
  if (S.low > 0) {
    // Dropped toward the hip on the way back.
    const l = S.low * smooth(-0.36, -0.27, u) * (1 - smooth(-0.24, -0.13, u));
    if (l > 0) p = arc(p, [p[0] - 0.1, p[1] - 0.6, p[2]], l);
  }
  // Short of time the ball is drawn back less far.
  const cut = (1 - smooth(0.3, 0.9, S.amp)) * (1 - smooth(-0.14, -0.04, u)) * 0.5;
  if (cut > 0) p = mix3(p, S.sidearm ? SHORT_SIDE : SHORT, cut);
  const w = S.sidearm ? 0 : smooth(-0.2, -0.04, u) * (1 - smooth(0.06, 0.22, u)), c = Math.cos(S.slot * w), s = Math.sin(S.slot * w);
  // Through the release the hand keeps to the line of the throw.
  const free = smooth(-0.16, -0.02, u) * (1 - smooth(0.05, 0.18, u));
  // With the chest already open, the arm takes a shorter way round.
  const far = off > 0.6 ? 0.6 + 0.4 * Math.tanh((off - 0.6) / 0.4) : off;
  const yaw = far * lerp(1, 0.35 - 0.25 * line, free);
  const T = (v) => turnY([v[0] * c - v[1] * s, v[0] * s + v[1] * c, v[2]], yaw);
  return { p: T(p), e: T(A.e), n: T(A.n), bend: A.bend };
}

// Where the ball's nose points in the throw's frame.
const NOSE = [[-0.4, -0.1, 0.85, 0.5], [-0.3, -0.2, 0.9, 0.35], [-0.2, -0.1, 0.8, 0.6], [-0.1, 0.0, 0.6, 0.8], [0, 0.05, 0.3, 0.95], [0.1, 0.1, 0.1, 1]];
export const strokeNose = (u) => vec(NOSE, row(NOSE, u), u, 1);

// Guide arm in the chest's frame.
export function strokeGuide(u, S = null) {
  const i = row(GUIDE, u);
  let p = along(GUIDE, i, u), e = vec(GUIDE, i, u, 5), n = vec(GUIDE, i, u, 8);
  const w = S && S.wide > 0 ? S.wide * smooth(-0.13, -0.04, u) : 0;
  if (w > 0) {
    const j = row(WIDE, u);
    p = arc(p, along(WIDE, j, u), w); e = mix3(e, vec(WIDE, j, u, 5), w); n = mix3(n, vec(WIDE, j, u, 8), w);
  }
  return { p, e, n, reach: smooth(-0.3, -0.2, u) * (1 - smooth(-0.14, -0.06, u)) };
}
