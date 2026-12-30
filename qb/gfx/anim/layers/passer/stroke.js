// The whole throwing stroke, for throws known ahead of time: gather, stride,
// separation of hips and shoulders, cock, release and follow-through. It is
// a pure function of `u`, seconds from the release. Vectors lie in the
// throw's frame (x left, y up, z along the throw) unless marked otherwise.
import { clamp, lerp, smooth } from "../../locomotion/math.js";
import { STYLES } from "../../qb-throw.js";

export const BEGIN = -0.55; // the gather starts
export const PART = -0.42; // the hands come apart
export const PLANT = -0.16; // the front foot lands

// u, hip turn, chest turn, lean left, lean forward, dip, drive, shift left
const BODY = [
  [-0.55, -0.85, -0.58, 0.0, 0.13, 0.03, -0.02, 0.0],
  [-0.46, -1.08, -0.98, -0.06, 0.08, 0.06, -0.1, -0.01],
  [-0.38, -1.22, -1.26, -0.11, 0.04, 0.075, -0.13, -0.02],
  [-0.3, -1.24, -1.42, -0.14, 0.0, 0.075, -0.11, -0.02],
  [-0.23, -1.12, -1.48, -0.15, -0.03, 0.07, -0.06, -0.02],
  [-0.17, -0.92, -1.44, -0.14, -0.03, 0.065, 0.0, -0.01],
  [-0.12, -0.72, -1.24, -0.1, 0.0, 0.055, 0.05, 0.0],
  [-0.08, -0.57, -0.94, -0.05, 0.03, 0.045, 0.09, 0.01],
  [-0.04, -0.45, -0.52, 0.0, 0.06, 0.035, 0.12, 0.02],
  [0, -0.35, -0.1, 0.06, 0.1, 0.03, 0.15, 0.03],
  [0.05, -0.24, 0.24, 0.12, 0.16, 0.04, 0.18, 0.04],
  [0.11, -0.13, 0.46, 0.17, 0.23, 0.055, 0.21, 0.04],
  [0.2, -0.02, 0.6, 0.2, 0.3, 0.075, 0.24, 0.04],
  [0.32, 0.06, 0.62, 0.18, 0.31, 0.08, 0.26, 0.03],
  [0.5, 0.08, 0.52, 0.12, 0.26, 0.065, 0.26, 0.02],
  [0.8, 0.06, 0.34, 0.06, 0.17, 0.04, 0.25, 0.01],
];

// Throwing arm: u, wrist from the shoulder in arm lengths, where the elbow
// points, where the palm faces, how far the wrist bends back.
const ARM = [
  [-0.46, -0.36, -0.3, 0.02, 0.05, -1, -0.3, -0.3, 0.1, 0.95, 0.3],
  [-0.38, -0.42, -0.14, -0.24, 0.1, -1, -0.2, -0.75, 0.1, 0.65, 0.4],
  [-0.3, -0.36, 0.08, -0.44, 0.1, -1, -0.15, -1, 0.15, 0.1, 0.5],
  [-0.22, -0.28, 0.24, -0.54, 0.05, -1, -0.1, -0.95, 0.25, -0.15, 0.55],
  [-0.16, -0.25, 0.33, -0.54, -0.05, -1, 0.0, -0.85, 0.35, 0.1, 0.6],
  [-0.11, -0.26, 0.44, -0.45, -0.3, -0.95, 0.1, -0.6, 0.55, 0.55, 0.7],
  [-0.07, -0.27, 0.56, -0.28, -0.6, -0.8, 0.2, -0.15, 0.5, 0.85, 0.7],
  [-0.035, -0.25, 0.66, -0.06, -0.8, -0.55, 0.3, 0.15, 0.25, 0.95, 0.5],
  [0, -0.21, 0.7, 0.2, -0.85, -0.4, 0.4, 0.4, 0.0, 0.92, 0.1],
  [0.04, -0.15, 0.64, 0.48, -0.85, -0.35, 0.4, 0.7, -0.3, 0.65, -0.3],
  [0.085, -0.05, 0.44, 0.7, -0.85, -0.25, 0.4, 0.8, -0.55, 0.2, -0.45],
  [0.14, 0.12, 0.1, 0.8, -0.85, -0.1, 0.45, 0.6, -0.7, -0.35, -0.4],
  [0.21, 0.32, -0.3, 0.7, -0.8, 0.0, 0.6, 0.2, -0.7, -0.7, -0.3],
  [0.3, 0.46, -0.6, 0.48, -0.7, 0.1, 0.7, -0.2, -0.6, -0.75, -0.2],
  [0.45, 0.5, -0.72, 0.32, -0.7, 0.1, 0.7, -0.3, -0.5, -0.8, -0.15],
  [0.8, 0.42, -0.8, 0.26, -0.7, 0.0, 0.7, -0.2, -0.4, -0.9, -0.1],
];

const SHORT = [-0.3, 0.15, -0.1];

// Guide arm in the chest's frame: u, wrist, elbow, palm.
const GUIDE = [
  [-0.46, -0.5, -0.3, 0.42, 0.6, -0.8, 0.2, -0.8, 0.0, -0.5],
  [-0.36, -0.1, -0.2, 0.66, 0.3, -0.95, 0.1, -0.8, -0.5, 0.0],
  [-0.26, 0.42, -0.12, 0.68, 0.1, -1, -0.2, -0.7, -0.7, 0.1],
  [-0.17, 0.5, -0.12, 0.62, 0.1, -1, -0.25, -0.7, -0.7, 0.1],
  [-0.1, 0.25, -0.22, 0.56, 0.5, -0.85, -0.2, -0.8, -0.4, -0.4],
  [-0.04, 0.0, -0.34, 0.46, 0.7, -0.7, -0.2, -0.7, -0.1, -0.7],
  [0.03, -0.08, -0.46, 0.38, 0.6, -0.7, -0.4, -0.7, 0.0, -0.7],
  [0.12, 0.04, -0.58, 0.24, 0.35, -0.6, -0.7, -0.9, 0.0, -0.4],
  [0.24, 0.1, -0.68, 0.14, 0.3, -0.5, -0.8, -1, 0.0, -0.1],
  [0.45, 0.12, -0.76, 0.14, 0.35, -0.4, -0.85, -1, 0.0, -0.1],
  [0.8, 0.13, -0.82, 0.14, 0.4, -0.3, -0.85, -1, 0.0, -0.1],
];

// How each style reshapes the stroke. `span`: front foot to back foot at
// the plant. `lift`: how high the stride foot rises.
const SHAPES = {
  quick: { coil: 0.86, turn: 0.7, lean: 0.7, side: 0.6, dip: 0.6, drive: 0.7, span: 0.66, lift: 0.07, kick: 0.04, through: 0.55, hold: 0.34, out: 0.45, slot: 0.12, loft: 0.25 },
  drive: { coil: 1, turn: 1, lean: 1.1, side: 1, dip: 1, drive: 1, span: 0.84, lift: 0.1, kick: 0.12, through: 1, hold: 0.45, out: 0.55, slot: 0.05, loft: 0.05 },
  touch: { coil: 0.95, turn: 0.75, lean: 0.65, side: 0.8, dip: 0.8, drive: 0.85, span: 0.76, lift: 0.09, kick: 0.07, through: 0.75, hold: 0.5, out: 0.55, slot: -0.1, loft: 0.75 },
  deep: { coil: 1.06, turn: 1.05, lean: 1.15, side: 1.05, dip: 1.25, drive: 1.1, span: 0.9, lift: 0.13, kick: 0.17, through: 1, hold: 0.55, out: 0.6, slot: -0.06, loft: 0.35 },
  rushed: { coil: 0.88, turn: 0.7, lean: 0.25, side: 0.7, dip: 1, drive: -0.4, span: 0.6, lift: 0.06, kick: 0, through: 0, hold: 0.4, out: 0.5, slot: 0.3, loft: 0.4 },
  run: { coil: 0.85, turn: 0.8, lean: 0.65, side: 0.75, dip: 0.5, drive: 0.3, span: 0.7, lift: 0.08, kick: 0.05, through: 0.6, hold: 0.4, out: 0.5, slot: 0.15, loft: 0.2 },
};

// `S` is what pickThrow() gave. `amp` scales the windup down when time is short.
export function shapeOf(S, amp = 1) {
  const K = SHAPES[S.name] || SHAPES.drive, B = STYLES[S.name] || STYLES.drive, d = (n) => S[n] - B[n];
  // The small per-throw variation pickThrow() added is kept.
  return {
    ...S, ...K, amp,
    coil: K.coil * amp + d("coil"), turn: K.turn + d("turn"), slot: K.slot + d("slot") * 0.7,
    hold: K.hold + d("hold") * 0.7, loft: clamp(K.loft + d("loft"), 0, 1), lean: K.lean + d("lean") * 0.7,
    span: K.span * lerp(0.82, 1, clamp((amp - 0.6) / 0.4, 0, 1)),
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

// Reference time for `t` seconds from release once the ball is gone.
export function after(S, t) {
  if (t <= 0) return t;
  const u = t / S.tempo, stop = 0.1;
  return u < stop ? u : stop + (u - stop) / (1 + (u - stop) * S.loft * 2.5);
}

// Reference time `r` seconds before release when only `W` seconds were
// there for the windup. The last stretch keeps close to its own pace.
export function before(r, W, u0 = BEGIN) {
  if (W >= -BEGIN) return r;
  const x = clamp(1 + r / W, 0, 1), e = Math.min(1, (W / -u0) * 1.25), s0 = Math.min(1.8, 2 - e);
  const x2 = x * x, x3 = x2 * x;
  return u0 * (1 - ((x3 - 2 * x2 + x) * s0 + 3 * x2 - 2 * x3 + (x3 - x2) * e));
}

export function strokeBody(S, u, t = u) {
  const i = row(BODY, u), g = (c) => val(BODY, i, u, c);
  const post = smooth(-0.06, 0.12, u), rot = lerp(S.coil, S.turn, post);
  const chest0 = g(2), pre = 1 - smooth(-0.1, 0.1, u);
  // Separation survives a shallower coil.
  const hip0 = g(1), sep = Math.max(0, hip0 - chest0) * (1 - Math.min(1, S.coil)) * pre * 0.8;
  const arch = S.arch * (1 - 0.6 * smooth(0.02, 0.42, u)) * smooth(BEGIN, -0.3, u);
  return {
    hip: hip0 * rot + sep, chest: chest0 * rot, chest0, off: chest0 * (rot - 1),
    side: g(3) * S.side,
    lean: g(4) * lerp(0.8, S.lean, post) - arch,
    dip: g(5) * S.dip, drive: g(6) * S.drive, shift: g(7) * S.side,
    settle: smooth(S.hold, S.hold + S.out, t),
    // How far the stroke has taken over from what he was doing.
    take: smooth(BEGIN, BEGIN + 0.24, u),
    gather: smooth(BEGIN, PART + 0.02, u),
    part: smooth(PART - 0.03, PART + 0.13, u),
  };
}

// Throwing arm in the throw's frame. `off`: how much further round the
// chest is than the reference.
export function strokeArm(S, u, off, line = 0) {
  const i = row(ARM, u);
  const w = smooth(-0.36, -0.14, u) * (1 - smooth(0.06, 0.26, u)), c = Math.cos(S.slot * w), s = Math.sin(S.slot * w);
  // Through the release the hand keeps to the line of the throw.
  const free = smooth(-0.12, -0.04, u) * (1 - smooth(0.05, 0.16, u));
  const yaw = off * lerp(1, 0.35 - 0.25 * line, free);
  const T = (v) => turnY([v[0] * c - v[1] * s, v[0] * s + v[1] * c, v[2]], yaw);
  const r = lerp(1, S.reach, smooth(-0.4, -0.2, u));
  // Short of time the ball is drawn back less far.
  const cut = (1 - smooth(0.3, 0.9, S.amp)) * (1 - smooth(-0.14, -0.03, u)) * 0.55;
  const p = vec(ARM, i, u, 1).map((x, j) => lerp(x, SHORT[j], cut) * r);
  return { p: T(p), e: T(vec(ARM, i, u, 4)), n: T(vec(ARM, i, u, 7)), bend: val(ARM, i, u, 10) };
}

// Where the ball's nose points in the throw's frame.
const NOSE = [[-0.46, -0.1, 0.85, 0.5], [-0.34, -0.2, 0.9, 0.35], [-0.2, -0.1, 0.8, 0.6], [-0.1, 0.0, 0.6, 0.8], [0, 0.05, 0.3, 0.95], [0.1, 0.1, 0.1, 1]];
export const strokeNose = (u) => vec(NOSE, row(NOSE, u), u, 1);

// Guide arm in the chest's frame.
export function strokeGuide(u) {
  const i = row(GUIDE, u);
  return { p: vec(GUIDE, i, u, 1), e: vec(GUIDE, i, u, 4), n: vec(GUIDE, i, u, 7), reach: smooth(-0.4, -0.26, u) * (1 - smooth(-0.16, -0.06, u)) };
}
