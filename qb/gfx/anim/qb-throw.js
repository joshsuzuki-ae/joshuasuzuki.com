// Shapes of the quarterback's throws. A reference stroke, traced from the
// throw clip, is reshaped into one of a few styles picked from what was
// thrown and how, and nudged a little on every throw. Times are seconds
// from the release. Vectors lie in the throw's frame: x left, y up, z
// along the throw.

export const START = -0.55, COCK = -0.14, END = 0.45;

// t, hip turn, chest turn, lean left, lean forward, dip, drive
const BODY = [
  [-0.55, -0.59, -0.54, -0.08, 0.16, 0.03, 0.0],
  [-0.4, -1.16, -1.19, -0.17, 0.03, 0.1, 0.03],
  [-0.3, -1.27, -1.43, -0.26, -0.06, 0.12, 0.05],
  [-0.2, -1.13, -1.46, -0.27, -0.1, 0.12, 0.08],
  [-0.13, -0.83, -1.3, -0.2, -0.06, 0.1, 0.09],
  [-0.08, -0.58, -1.04, -0.1, -0.03, 0.07, 0.1],
  [-0.04, -0.44, -0.62, -0.01, 0.0, 0.05, 0.1],
  [0, -0.33, -0.1, 0.06, 0.05, 0.04, 0.11],
  [0.04, -0.15, 0.24, 0.13, 0.11, 0.05, 0.12],
  [0.08, 0.11, 0.43, 0.2, 0.19, 0.05, 0.12],
  [0.13, 0.22, 0.67, 0.27, 0.25, 0.06, 0.14],
  [0.2, 0.31, 0.88, 0.35, 0.28, 0.06, 0.16],
  [0.3, 0.45, 1.05, 0.4, 0.29, 0.05, 0.2],
  [0.45, 0.43, 0.98, 0.35, 0.29, 0.06, 0.2],
];
// t, wrist from the shoulder in arm lengths, elbow, fingers, palm
const HAND = [
  [-0.55, [-0.1, -0.3, 0.38], [-0.15, -0.8, -0.6], [-0.45, 0.72, 0.52], [0.52, -0.24, 0.82]],
  [-0.45, [-0.33, -0.15, 0.25], [-0.1, -0.84, -0.54], [-0.41, 0.82, 0.4], [0.37, -0.25, 0.89]],
  [-0.3, [-0.44, 0.08, -0.19], [0.02, -0.89, -0.45], [-0.18, 0.98, -0.1], [-0.63, -0.04, 0.78]],
  [-0.2, [-0.29, 0.1, -0.57], [0.28, -0.91, -0.3], [-0.01, 0.86, -0.51], [-0.99, 0.07, 0.14]],
  [-0.13, [-0.22, 0.24, -0.61], [0.07, -0.92, -0.38], [0.22, 0.88, -0.42], [-0.96, 0.28, 0.07]],
  [-0.08, [-0.27, 0.34, -0.47], [-0.42, -0.83, -0.37], [0.3, 0.87, -0.38], [-0.53, 0.5, 0.68]],
  [-0.04, [-0.34, 0.43, -0.15], [-0.77, -0.64, -0.05], [0.2, 0.95, -0.25], [0.4, 0.2, 0.89]],
  [0, [-0.23, 0.54, 0.26], [-0.73, -0.54, 0.41], [0.1, 0.99, 0.05], [0.75, -0.1, 0.65]],
  [0.04, [0.04, 0.52, 0.52], [-0.63, -0.5, 0.59], [0.16, 0.96, 0.22], [0.96, -0.16, 0.2]],
  [0.08, [0.32, 0.38, 0.63], [-0.61, -0.45, 0.65], [0.45, 0.78, 0.43], [0.89, -0.38, -0.24]],
  [0.13, [0.61, 0.08, 0.63], [-0.6, -0.42, 0.68], [0.8, 0.33, 0.5], [0.56, -0.7, -0.44]],
  [0.2, [0.76, -0.41, 0.38], [-0.57, -0.38, 0.73], [0.87, -0.4, 0.28], [-0.22, -0.83, -0.51]],
  [0.3, [0.61, -0.76, -0.1], [-0.42, -0.47, 0.78], [0.55, -0.82, -0.16], [-0.79, -0.45, -0.42]],
  [0.45, [0.48, -0.78, -0.25], [-0.45, -0.55, 0.7], [0.4, -0.85, -0.3], [-0.88, -0.15, -0.4]],
];
const GUIDE = [
  [-0.55, [-0.5, -0.3, 0.2], [0.45, -0.89, 0.08], [-0.87, 0.28, 0.41], [-0.33, 0.29, -0.9]],
  [-0.3, [-0.42, -0.15, 0.0], [0.1, -0.88, 0.45], [-0.6, 0.7, -0.35], [0.3, -0.31, -0.9]],
  [-0.13, [-0.52, -0.2, 0.32], [0.49, -0.81, 0.31], [-0.92, 0.33, 0.21], [-0.36, -0.48, -0.8]],
  [-0.04, [-0.38, -0.27, 0.34], [0.61, -0.79, 0.06], [-0.9, 0.2, 0.39], [-0.44, -0.55, -0.72]],
  [0.04, [-0.23, -0.39, 0.23], [0.54, -0.63, -0.55], [-0.73, 0.02, 0.68], [-0.66, -0.26, -0.71]],
  [0.13, [-0.03, -0.56, 0.01], [0.22, -0.03, -0.98], [-0.28, -0.57, 0.77], [-0.93, -0.03, -0.36]],
  [0.2, [-0.01, -0.63, -0.16], [0.14, 0.26, -0.95], [-0.24, -0.83, 0.51], [-0.96, 0.12, -0.25]],
  [0.3, [-0.03, -0.62, -0.28], [0.17, 0.4, -0.9], [-0.35, -0.9, 0.26], [-0.93, 0.35, -0.13]],
  [0.45, [0.0, -0.62, -0.18], [0.1, 0.3, -0.94], [-0.29, -0.84, 0.45], [-0.93, 0.36, 0.05]],
];

// coil, turn: scale on the wind-up and the follow-through rotation.
// arch: extra lean back before release. lean, side, dip, drive: scales.
// stride: how far the front foot reaches (yards). kick: how high the back
// foot rises; through: whether it swings through.
// slot: radians the arm path rolls out from overhead. reach: path scale.
// tempo: seconds per reference second after release. loft: holds the
// finish higher and straighter ahead. hold, out: seconds before letting
// the finish go and how long that takes.
const BASE = { coil: 1, turn: 1, arch: 0, lean: 1, side: 1, dip: 1, drive: 1, stride: 0.48, kick: 0.12, through: 1, slot: 0, reach: 1, tempo: 1, loft: 0, hold: 0.48, out: 0.5 };
export const STYLES = {
  // Short and quick: compact, a short stride, an upright finish.
  quick: { ...BASE, coil: 0.8, turn: 0.65, lean: 0.55, side: 0.5, dip: 0.4, drive: 0.55, stride: 0.12, kick: 0, through: 0, slot: 0.22, reach: 0.92, tempo: 0.95, loft: 0.3, hold: 0.36, out: 0.45 },
  // Firm, on a line: the full stroke, driven over the front foot.
  drive: { ...BASE, lean: 1.2, slot: 0.08 },
  // Over a defender: taller, higher slot, softer and slower finish.
  touch: { ...BASE, coil: 0.92, turn: 0.7, arch: 0.06, lean: 0.6, side: 0.75, dip: 0.7, drive: 0.8, stride: 0.36, kick: 0.05, through: 0.5, slot: -0.12, tempo: 1.3, loft: 0.8, hold: 0.5, out: 0.5 },
  // Deep: sinks onto the back leg, arches and finishes long.
  deep: { ...BASE, coil: 1.08, turn: 1.05, arch: 0.14, lean: 1.15, side: 1.05, dip: 1.3, drive: 1.1, stride: 0.56, kick: 0.18, slot: -0.06, reach: 1.06, tempo: 1.25, loft: 0.35, hold: 0.55, out: 0.5 },
  // Falling away under pressure.
  rushed: { ...BASE, coil: 0.9, turn: 0.7, arch: 0.22, lean: 0.1, side: 0.6, dip: 1, drive: -0.6, stride: 0.05, kick: 0, through: 0, slot: 0.38, tempo: 1.1, loft: 0.4, hold: 0.42 },
  // On the move: the legs keep stepping.
  run: { ...BASE, coil: 0.8, turn: 0.8, lean: 0.6, side: 0.7, dip: 0.4, drive: 0, stride: 0, kick: 0, through: 0, slot: 0.2, reach: 0.95, tempo: 1.05, loft: 0.2, hold: 0.4 },
};

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const ease = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
const hash = (a) => { const x = Math.sin(a * 12.9898 + 4.1414) * 43758.5453; return x - Math.floor(x); };

// ti: throwInfo, or the queued command. dist: yards. speed: yards a second.
export function pickThrow(ti, dist, speed, seed = 0) {
  const type = ti.type || ti.throwType || "bullet", t = ti.commandT ?? ti.t0 ?? ti.t ?? 0;
  // Keyed on the call so a queued throw keeps the style it loaded in.
  const j = (i, a) => (hash(Math.round(t * 60) * 0.731 + (seed % 97) * 1.37 + i * 5.17) - 0.5) * 2 * a;
  const D = dist + j(0, 2.5);
  let name = (ti.platform === "moving" && speed > 1.6) || speed > 3.8 ? "run"
    : ti.hit || (ti.pressure === "hurried" && type !== "lob" && j(9, 1) > -0.2) ? "rushed"
    : D > (type === "touch" ? 36 : 30) || (type === "lob" && D > 18) || (type === "bullet" && D > 25) ? "deep"
    : type === "touch" || type === "lob" || ti.throwaway ? (D < 9 ? "quick" : "touch")
    : D < 14 ? "quick" : "drive";
  if (type === "lob" && name === "quick") name = "touch";
  const S = { ...STYLES[name], name };
  const far = clamp((dist - 15) / 25, -0.6, 1);
  S.slot += j(1, 0.1); S.turn += j(2, 0.1); S.coil += j(3, 0.05); S.tempo *= 1 + j(4, 0.1);
  S.hold += j(5, 0.08); S.side += j(6, 0.12); S.lean += j(7, 0.15); S.loft = clamp(S.loft + j(8, 0.15), 0, 1);
  if (S.stride > 0.2) S.stride += far * 0.08;
  if (type === "lob") { S.slot -= 0.08; S.arch += 0.05; S.loft = Math.max(S.loft, 0.6); }
  if (type === "bullet" && name === "deep") { S.loft = 0.1; S.lean += 0.15; S.tempo *= 0.9; }
  return S;
}

// Hermite spline through unevenly spaced rows, flat at both ends.
function find(K, t) {
  const n = K.length, x = clamp(t, K[0][0], K[n - 1][0]);
  let i = 0; while (i < n - 2 && K[i + 1][0] < x) i++;
  return i;
}
function at(K, i, t, get) {
  const n = K.length, a = K[i], b = K[i + 1], h = b[0] - a[0], u = clamp((t - a[0]) / h, 0, 1);
  const va = get(a), vb = get(b), sl = (k) => (k <= 0 || k >= n - 1 ? 0 : (get(K[k + 1]) - get(K[k - 1])) / (K[k + 1][0] - K[k - 1][0]));
  const ma = sl(i) * h, mb = sl(i + 1) * h, u2 = u * u, u3 = u2 * u;
  return (2 * u3 - 3 * u2 + 1) * va + (u3 - 2 * u2 + u) * ma + (3 * u2 - 2 * u3) * vb + (u3 - u2) * mb;
}
// Reference time for clock t; a lofted finish brakes early.
export const refT = (S, t) => { if (t <= 0) return t; const u = t / S.tempo, stop = 0.12; return u < stop ? u : stop + (u - stop) / (1 + (u - stop) * S.loft * 5); };

export function throwBody(S, t) {
  const u = refT(S, t), i = find(BODY, u), g = (c) => at(BODY, i, u, (k) => k[c]);
  const post = ease((u + 0.04) / 0.16), rot = S.coil + (S.turn - S.coil) * post;
  const chest0 = g(2), fwd0 = g(4);
  return {
    hip: g(1) * rot, chest: chest0 * rot, off: chest0 * (rot - 1),
    side: g(3) * S.side,
    lean: fwd0 * (0.6 + (S.lean - 0.6) * post) - S.arch * (1 - 0.6 * ease((u - 0.02) / 0.4)),
    dip: g(5) * S.dip, drive: (g(6) - 0.04) * S.drive,
    settle: ease((t - S.hold) / S.out), u,
  };
}

export function throwArm(S, i, t, off) {
  const u = refT(S, t), K = i ? HAND : GUIDE, k = find(K, u);
  const g = (c) => [0, 1, 2].map((a) => at(K, k, u, (r) => r[c][a]));
  const w = i ? ease((u + 0.3) / 0.2) * (1 - ease((u - 0.05) / 0.2)) : 0, c = Math.cos(S.slot * w), s = Math.sin(S.slot * w);
  // Most of the path follows however much more or less the chest turned.
  const yaw = off * (0.7 + 0.25 * ease(u / 0.1)), yc = Math.cos(yaw), ys = Math.sin(yaw);
  const turn = (v) => { const x = v[0] * c - v[1] * s, y = v[0] * s + v[1] * c; return [x * yc + v[2] * ys, y, -x * ys + v[2] * yc]; };
  const r = i ? 1 + (S.reach - 1) * ease((u + 0.45) / 0.2) : 1;
  const p = turn(g(1)).map((x) => x * r);
  return { p, e: turn(g(2)), f: turn(g(3)), n: turn(g(4)) };
}
