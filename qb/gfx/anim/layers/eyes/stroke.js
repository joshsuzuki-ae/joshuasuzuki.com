// Throws shaped by what was measured on tape: how far the ball goes, how
// it is thrown, and whether he is on the run or hit. Each is built from
// the authored throws in poses.js and keeps their grips.
import { norm, mix } from "../../vec.js";
import { clamp, lerp } from "../../locomotion/math.js";
import { THROWS } from "./poses.js";
import { facing } from "./clutch.js";

const n = (v) => norm(v);
const B = THROWS.bullet, L = THROWS.lob;
const [, , F1, P1] = B.after[0], [, , , P2] = B.after[1], [, , F3, P3] = B.after[2], [, , F4, P4] = B.after[3];

// Crossing, the fingers lead down and on toward the far side.
const C2 = n([0.5, -0.6, 0.62]), C3 = n([0.55, -0.72, 0.42]);
// The hand drives out at the target, then down and across toward the
// opposite thigh by +0.24, and is home by the recovery.
// Let go higher, the hand has further to come down.
const drive = (end, cross, high) => [
  [0.06 + 0.01 * high, [0.66, -0.06 + 0.12 * high, 1.22], F1, P1],
  [0.13 + 0.03 * high, [0.4 - 0.1 * cross + 0.08 * high, -0.46 + 0.1 * high, 1.2], C2, P2],
  [0.23 + 0.01 * cross + 0.06 * high, [0.16 - 0.18 * cross, -1.0, 1.1], C3, P3],
  [end, [0.3, -1.9, 0.6], F4, P4],
];
// A touch throw is held up toward the target until +0.2 and ends near +0.38.
const held = (end) => [
  [0.08, [0.84, -0.02, 1.28], F1, P1],
  [0.2, [0.8, -0.12, 1.28], n([-0.05, -0.2, 0.98]), n([-0.6, -0.75, -0.3])],
  [0.38, [0.5, -1.02, 1.12], F3, P3],
  [end, [0.45, -1.9, 0.6], F4, P4],
];
// On the run the slot drops and the hand sweeps flatter across.
const sweep = (end) => [
  [0.06, [0.78, -0.2, 1.22], F1, P1],
  [0.13, [0.34, -0.5, 1.22], C2, P2],
  [0.23, [0.0, -0.98, 1.1], C3, P3],
  [end, [0.4, -1.9, 0.6], F4, P4],
];
// Hit as he throws, the arm is left up a moment.
const struck = (end) => [
  [0.08, [0.86, -0.02, 1.2], F1, P1],
  [0.18, [0.82, -0.22, 1.2], n([-0.05, -0.3, 0.95]), n([-0.6, -0.75, -0.3])],
  [0.34, [0.6, -1.05, 1.08], F3, P3],
  [end, [0.45, -1.9, 0.6], F4, P4],
];
// On a deep throw the off arm swings out wide beside him, out of sight.
const WIDE = { ...B.off, at: [-1.5, -1.6, 0.4], down: [-1.5, -1.9, 0.4] };
// The off hand on the way back: it reaches out at the target, fingers
// leading and the palm turned in and down, then is drawn in to the chest
// with the fingers closing.
const REACHING = { fwd: n([-0.3, 0.36, 0.88]), palm: n([-0.55, -0.82, 0.15]), pole: n([0.75, -0.65, -0.1]) };
const DRAWING = { fwd: n([-0.75, 0.25, 0.6]), palm: n([-0.55, -0.3, -0.78]), pole: n([0.9, -0.4, -0.25]) };

const mixPath = (a, b, k) => (k <= 0 ? a : k >= 1 ? b : a.map((p, i) => [lerp(p[0], b[i][0], k), mix(p[1], b[i][1], k), n(mix(p[2], b[i][2], k)), n(mix(p[3], b[i][3], k))]));

function build(lob, depth, run, hit) {
  // A lob laid in short or middling is a touch throw too. Deep throws
  // of any kind finish as quickly as the rest.
  const high = lob, near = 1 - clamp((depth - 0.45) / 0.5, 0, 1);
  const touch = near * (lob <= 0.5 ? lob * 2 : lerp(1, 0.9, lob * 2 - 1));
  const end = lerp(0.5, 0.62, high) + 0.04 * depth;
  let after = mixPath(drive(end, depth, high), held(end + 0.04), touch);
  if (run > 0) after = mixPath(after, sweep(end), run * (1 - 0.6 * touch));
  if (hit) after = mixPath(after, struck(end + 0.04), 0.8);
  const base = high < 0.75 ? B : L;
  const slot = run * (1 - 0.5 * high);
  const rel = mix(B.let.at, L.let.at, high);
  rel[0] += 0.16 * slot; rel[1] += 0.04 * depth - 0.24 * slot;
  const nose = n(mix(B.let.nose, L.let.nose, high));
  // Full cock is the top of one unbroken arc out and up.
  const cock = [1.1 + 0.08 * depth + 0.06 * slot, -0.3 + 0.1 * high - 0.03 * depth - 0.16 * slot, 0.99 - 0.03 * depth];
  const over = [cock[0] + 0.02 + 0.12 * slot, rel[1] - 0.12 - 0.1 * slot, 0.92];
  const draw = [-0.4 - 0.25 * clamp((depth - 0.55) / 0.35, 0, 1) * (hit ? 0 : 1), -1.16, 0.86];
  const wide = hit ? 0 : clamp((depth - 0.55) / 0.35, 0, 1);
  const off = wide > 0 ? { at: mix(B.off.at, WIDE.at, wide), fwd: n(mix(B.off.fwd, WIDE.fwd, wide)), palm: n(mix(B.off.palm, WIDE.palm, wide)), down: mix(B.off.down, WIDE.down, wide) } : B.off;
  return {
    stroke: true, high, dip: 0.01 + 0.02 * depth + 0.03 * slot,
    reach: { ...REACHING, at: [-0.12 - 0.08 * depth, -0.84 + 0.04 * high + 0.02 * depth, 1.16 + 0.04 * depth] },
    draw: { ...DRAWING, at: draw },
    cock: {
      ...base.cock, at: cock,
      ...facing(mix([-0.6, -0.78, -0.08], [-0.58, -0.8, -0.16], high), B.cock.r, mix([-0.82, 0.12, -0.55], [-0.8, 0.16, -0.57], high)),
      free: { ...DRAWING, at: draw },
      body: [-0.18, 0.02, 0.08],
      twist: lerp(-0.35, -0.42, depth), lean: lerp(0.06, -0.04, depth),
    },
    over,
    let: { ...base.let, at: rel, ...facing(nose, B.let.r, [-0.92, -0.38, -0.08]), lean: lerp(0.16, 0.08, high), twist: lerp(0.45, 0.4, high) },
    after,
    end: { ...base.end, twist: lerp(0.4, 0.6, depth), roll: lerp(-0.05, -0.14, depth), lean: lerp(0.28, 0.2, high), hang: mix([1.1, 0.8, 0.3], base.end.hang, Math.max(touch, hit ? 0.8 : 0)) },
    off,
  };
}

const made = new Map();
// `lob` 0 bullet, 0.5 touch, 1 lob. `depth` 0 short .. 1 deep. `run` 0..1.
export function strokeOf(lob, depth = 0.5, run = 0, hit = false) {
  const a = Math.round(clamp(lob, 0, 1) * 4), b = Math.round(clamp(depth, 0, 1) * 4), c = Math.round(clamp(run, 0, 1) * 2);
  const key = ((a * 5 + b) * 3 + c) * 2 + (hit ? 1 : 0);
  let T = made.get(key);
  if (!T) made.set(key, (T = build(a / 4, b / 4, c / 2, !!hit)));
  return T;
}
