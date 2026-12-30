// Hand-keyed curves for the helmet camera's body motion (shake-model.js).
// Keys are written in thousandths: milliradians for yaw, pitch and roll
// (one is about half a pixel on a 720 line screen) and thousandths of a
// yard for right, ahead and up. Each curve is baked to a table once, when
// the module loads. +yaw turns left, +pitch looks up, +roll leans left.

export const LANES = Object.freeze(["right", "ahead", "up", "yaw", "pitch", "roll"]);
export const RIGHT = 0, AHEAD = 1, UP = 2, YAW = 3, PITCH = 4, ROLL = 5;
const UNIT = 0.001;

// Slopes that pass through every key without swinging past one.
function slopes(ts, vs) {
  const n = ts.length, d = [], m = new Array(n).fill(0);
  for (let k = 0; k < n - 1; k++) d.push((vs[k + 1] - vs[k]) / (ts[k + 1] - ts[k]));
  for (let k = 1; k < n - 1; k++) {
    if (d[k - 1] * d[k] <= 0) continue;
    const a = ts[k] - ts[k - 1], b = ts[k + 1] - ts[k];
    m[k] = (3 * (a + b)) / ((2 * b + a) / d[k - 1] + (b + 2 * a) / d[k]);
  }
  return m;
}
function hermite(ts, vs, m, t) {
  let k = 0;
  while (k < ts.length - 2 && t > ts[k + 1]) k++;
  const h = ts[k + 1] - ts[k], u = Math.min(1, Math.max(0, (t - ts[k]) / h));
  const u2 = u * u, u3 = u2 * u;
  return (2 * u3 - 3 * u2 + 1) * vs[k] + (u3 - 2 * u2 + u) * h * m[k] + (3 * u2 - 2 * u3) * vs[k + 1] + (u3 - u2) * h * m[k + 1];
}
const split = (keys) => [keys.filter((_, k) => k % 2 === 0), keys.filter((_, k) => k % 2 === 1)];

// ------------------------------------------------------------ strides

// A stride is two footfalls. The first lands at 0 and the second near 0.5.
export const LOOP = 96;

function loopLane(keys) {
  const [ts, vs] = split(keys);
  const n = ts.length;
  // Three times round, keeping the middle, so the seam is smooth.
  const T = [], V = [];
  for (let r = -1; r <= 1; r++) for (let k = 0; k < n; k++) { T.push(ts[k] + r); V.push(vs[k]); }
  T.push(ts[0] + 2); V.push(vs[0]);
  const m = slopes(T, V);
  const out = new Float32Array(LOOP);
  for (let k = 0; k < LOOP; k++) out[k] = hermite(T, V, m, k / LOOP) * UNIT;
  return out;
}
function tableLane(table) {
  const n = table.length, out = new Float32Array(LOOP);
  for (let k = 0; k < LOOP; k++) {
    const x = (k / LOOP) * n, j = Math.floor(x), u = x - j;
    const a = table[(j + n - 1) % n], b = table[j], c = table[(j + 1) % n], d = table[(j + 2) % n];
    out[k] = (b + 0.5 * u * (c - a + u * (2 * a - 5 * b + 4 * c - d + u * (3 * (b - c) + d - a)))) * UNIT;
  }
  return out;
}
// `rate`: footfalls a second at `pace` yards a second.
function stride(rate, pace, lanes, lean = {}) {
  const tab = new Float32Array(LOOP * 6);
  LANES.forEach((name, c) => {
    const src = lanes[name];
    if (!src) return;
    const lane = src.table ? tableLane(src.table) : loopLane(src);
    for (let k = 0; k < LOOP; k++) tab[k * 6 + c] = lane[k];
  });
  const hold = new Float32Array(6);
  LANES.forEach((name, c) => (hold[c] = (lean[name] || 0) * UNIT));
  return { rate, pace, tab, hold };
}
// The same footfall twice, the second `late` and scaled by `k`.
const twice = (keys, k = 1, late = 0.5, flip = 1) => {
  const out = [];
  for (let j = 0; j < keys.length; j += 2) out.push(keys[j] * late * 2, keys[j + 1]);
  for (let j = 0; j < keys.length; j += 2) out.push(late + keys[j] * (1 - late) * 2, keys[j + 1] * k * flip);
  return out;
};

// The measured stride of a runner at full speed: the mean of ten strides,
// 4.5 footfalls a second, from the low point of one footfall.
const RUN_PITCH = [-20.0, -17.8, -12.8, -5.7, 2.4, 10.4, 17.0, 21.1, 22.2, 20.1, 15.3, 8.5, 0.5, -7.6, -14.4, -19.0, -20.6, -19.1, -14.9, -8.6, -1.2, 6.1, 12.3, 16.4, 17.8, 16.4, 12.4, 6.3, -1.0, -8.5, -14.9, -19.0];
const RUN_ROLL = [1.0, -2.0, -4.8, -7.4, -9.7, -11.6, -13.0, -13.8, -14.1, -13.9, -13.2, -12.0, -10.5, -8.6, -6.4, -3.8, -1.0, 2.0, 4.8, 7.4, 9.7, 11.6, 13.0, 13.8, 14.1, 13.9, 13.2, 12.0, 10.5, 8.6, 6.4, 3.8];
const RUN_YAW = [-1.3, -2.4, -3.4, -4.0, -4.5, -4.7, -5.0, -5.2, -5.2, -5.0, -4.4, -3.6, -2.6, -1.7, -0.8, 0.2, 1.3, 2.4, 3.4, 4.0, 4.5, 4.7, 5.0, 5.2, 5.2, 5.0, 4.4, 3.6, 2.6, 1.7, 0.8, -0.2];
// A quarterback carries his head a little quieter than that runner. The
// low point is drawn in a touch so each landing reads.
const RUN_GAIN = 0.85;
const firm = (v, top) => {
  const x = v / top;
  return (x < 0 ? -Math.pow(-x, 1.25) * 1.12 : Math.pow(x, 0.92) * 0.94) * top * RUN_GAIN;
};
const scaled = (t, k) => ({ table: t.map((v) => v * k) });

export const STRIDES = Object.freeze({
  run: stride(4.2, 8, {
    pitch: { table: RUN_PITCH.map((v) => firm(v, 21)) },
    roll: scaled(RUN_ROLL, RUN_GAIN),
    yaw: scaled(RUN_YAW, 0.6),
    // The drawn eye already bobs and sways with the animated head, so the
    // strides add little travel of their own.
    up: { table: RUN_PITCH.map((_, k) => RUN_PITCH[(k + 2) % 32] * 0.5) },
  }, { pitch: -3, up: -5 }),

  // Short, quick steps straight back on the balls of the feet: a tap, a
  // light float, the chin held level.
  backpedal: stride(3.6, 2.6, {
    pitch: twice([0, -6.5, 0.07, -3.2, 0.2, 2.6, 0.32, 3.4, 0.43, 0.6], 0.85),
    up: twice([0, -9, 0.08, -6, 0.26, 6, 0.4, 2], 0.85),
    roll: [0.08, -4.6, 0.3, -3.2, 0.58, 4.2, 0.8, 3.0],
    yaw: [0.05, -1.4, 0.55, 1.4],
  }, { pitch: 1.5, up: -6 }),

  // The crossover drop of a right-handed passer: a long reach with the
  // right foot, then the left crosses over it. Hips open to the right.
  drop: stride(3.5, 5.2, {
    pitch: [0.03, -11, 0.12, -5, 0.3, 6.5, 0.44, 3.5, 0.58, -7, 0.66, -3.5, 0.8, 5, 0.93, 1],
    up: [0.02, -12, 0.28, 8, 0.57, -8, 0.8, 6],
    roll: [0.1, -10, 0.32, -7, 0.64, 6, 0.84, 3],
    yaw: [0.08, -3.6, 0.34, -2.2, 0.62, 2.4, 0.86, 1],
  }, { roll: -3, yaw: -1.5, up: -8, pitch: 1 }),

  // Shuffling to the right: the lead foot reaches, the trail foot closes
  // up under him. Low and gliding, the eyes kept quiet.
  shuffle: stride(4.4, 2.8, {
    pitch: [0.04, -3.0, 0.24, 1.4, 0.46, -2.0, 0.66, 1.0, 0.88, 0.6],
    up: [0.03, -6, 0.24, 3, 0.46, -4, 0.7, 2],
    right: [0.06, -5, 0.26, 6, 0.48, 1, 0.7, 3],
    roll: [0.08, 1.5, 0.26, -3.6, 0.5, -0.8, 0.7, -2.4],
    yaw: [0.26, -1.0, 0.7, 0.6],
  }, { roll: -2.5, up: -6 }),

  // Climbing the pocket: compact steps forward, weight over the toes.
  climb: stride(3.6, 3, {
    pitch: twice([0, -3.4, 0.1, -1.6, 0.28, 1.8, 0.42, 0.4], 0.8),
    up: twice([0, -6, 0.26, 4], 0.8),
    ahead: twice([0, -3, 0.25, 4]),
    roll: [0.1, -2.8, 0.6, 2.4],
    right: [0.1, 4, 0.6, -4],
  }, { pitch: -1.5, up: -6 }),
});

// Adds stride `S` at `u` (0..1) into `acc`. `side` -1 mirrors it.
export function addStride(acc, S, u, w, side = 1) {
  if (w < 1e-4) return;
  const x = u * LOOP, j = Math.floor(x), f = x - j;
  const a = (j % LOOP) * 6, b = ((j + 1) % LOOP) * 6, T = S.tab, H = S.hold;
  for (let c = 0; c < 6; c++) {
    const v = T[a + c] + (T[b + c] - T[a + c]) * f + H[c];
    acc[c] += v * (c === RIGHT || c === YAW || c === ROLL ? w * side : w);
  }
}

// ------------------------------------------------------------ one-shots

// Seconds. Every lane starts and ends at rest.
const RATE = 120;
function clip(len, lanes) {
  const n = Math.ceil(len * RATE) + 1, tab = new Float32Array(n * 6);
  LANES.forEach((name, c) => {
    if (!lanes[name]) return;
    const [ts, vs] = split([0, 0, ...lanes[name], len, 0]);
    const m = slopes(ts, vs);
    for (let k = 0; k < n; k++) tab[k * 6 + c] = hermite(ts, vs, m, Math.min(len, k / RATE)) * UNIT;
  });
  return { len, n, tab };
}
export function addClip(acc, C, t, g, k = 1) {
  if (t >= C.len) return;
  const x = t * RATE, j = Math.min(C.n - 2, Math.floor(x)), f = x - j, a = j * 6, T = C.tab;
  for (let c = 0; c < 6; c++) acc[c] += (T[a + c] + (T[a + 6 + c] - T[a + c]) * f) * g[c] * k;
}

// Clips marked "to the right" are mirrored for the left.
export const CLIPS = Object.freeze({
  // The ball hits his hands and he sinks to push off.
  snap: clip(0.42, { pitch: [0.07, -5, 0.22, 1.2], up: [0.1, -12, 0.28, 2] }),

  // Top of the drop: the back foot digs in, his weight rides over it, then
  // rocks forward onto the front foot and sets.
  plant: clip(0.62, {
    up: [0.09, -16, 0.26, 3, 0.4, -3],
    pitch: [0.08, 5, 0.24, -7.5, 0.4, 1.5],
    roll: [0.1, -6, 0.3, 2.5],
    yaw: [0.1, -2, 0.3, 1.2],
  }),

  // A hitch: one crisp gather forward.
  hitch: clip(0.46, { up: [0.08, -10, 0.2, 4, 0.32, -5], pitch: [0.1, -4.5, 0.26, 1.8, 0.36, -1], ahead: [0.16, 10, 0.34, -2] }),

  // Pushing off forward. `push` and `pushSide` are mixed by direction.
  push: clip(0.6, { pitch: [0.12, -12, 0.3, -6, 0.46, 1.5], ahead: [0.16, 12], up: [0.1, -20, 0.32, 5] }),
  pushBack: clip(0.5, { pitch: [0.12, 6, 0.32, -1.5], ahead: [0.14, -10], up: [0.1, -14, 0.3, 3] }),
  pushSide: clip(0.6, { roll: [0.14, -16, 0.34, -7, 0.48, 1.5], right: [0.16, 12], yaw: [0.16, -3], up: [0.1, -18, 0.32, 4], pitch: [0.12, -5, 0.34, 1] }),

  // Pulling up from a run forward: the chest carries on, the knees take it.
  stop: clip(0.62, { pitch: [0.1, -15, 0.3, 4, 0.46, -1.2], ahead: [0.12, 16, 0.34, -4], up: [0.12, -26, 0.34, 4, 0.48, -3] }),
  stopSide: clip(0.6, { roll: [0.11, -16, 0.32, 4, 0.47, -1], right: [0.12, 14, 0.34, -3], up: [0.12, -22, 0.34, 3], pitch: [0.12, -5, 0.32, 1.5] }),

  // Cutting to the right: load the left foot, drop the hips, throw the
  // shoulders right and drive out of it.
  cut: clip(0.62, {
    roll: [0.05, 4, 0.17, -30, 0.32, -17, 0.48, 3],
    up: [0.1, -30, 0.24, -16, 0.4, 6],
    pitch: [0.1, -13, 0.3, 3, 0.45, -1],
    yaw: [0.18, -7, 0.4, 1.5],
    right: [0.06, -6, 0.24, 16],
  }),

  // Tucking the ball as he becomes a runner.
  tuck: clip(0.4, { pitch: [0.1, -8, 0.26, 2], up: [0.1, -12, 0.26, 3], roll: [0.12, -6] }),

  // Right-handed throw: the shoulders come through to the left and the
  // head follows the ball down and over the front foot.
  throw: clip(0.62, {
    pitch: [0.05, 2.5, 0.17, -13, 0.36, -4, 0.5, 0.8],
    yaw: [0.16, 6, 0.38, 2],
    roll: [0.18, 11, 0.4, 2],
    ahead: [0.16, 22, 0.4, 5],
    up: [0.18, -16, 0.42, 2],
    right: [0.18, -8],
  }),

  // Struck from the left: head and shoulders go right.
  knock: clip(0.34, {
    roll: [0.05, -40, 0.16, 9, 0.26, -2],
    yaw: [0.05, -18, 0.17, 4],
    pitch: [0.05, -20, 0.16, 6, 0.26, -1.5],
    right: [0.06, 26, 0.2, -4],
    up: [0.07, -22, 0.2, 4],
  }),
  // Struck from in front: the chin comes up, then he folds.
  knockFront: clip(0.34, { pitch: [0.05, 22, 0.17, -10, 0.27, 2], ahead: [0.06, -26, 0.2, 5] }),

  // Running through an arm tackle from the left: shrugged off, a stumble
  // step, and back over his feet.
  shrug: clip(0.6, {
    roll: [0.06, -42, 0.2, 14, 0.34, -12, 0.48, 3],
    yaw: [0.07, -16, 0.22, 6, 0.38, -2],
    pitch: [0.07, -22, 0.2, 6, 0.32, -12, 0.46, 2],
    up: [0.08, -30, 0.2, -6, 0.32, -20],
    right: [0.08, 28, 0.3, 6],
  }),

  // Slipping a rusher on the left: dip away to the right and come up.
  slip: clip(0.55, {
    roll: [0.1, -30, 0.28, 8, 0.42, -2],
    yaw: [0.12, -8, 0.3, 2],
    pitch: [0.1, -12, 0.28, 4],
    up: [0.1, -26, 0.3, 5],
    right: [0.12, 24, 0.34, -3],
  }),

  slide: clip(0.7, { up: [0.2, -50, 0.45, -20], pitch: [0.14, 18, 0.36, -6], ahead: [0.2, -20] }),
  score: clip(0.8, { pitch: [0.25, 14, 0.55, -3], up: [0.25, 16] }),

  // Set in the pocket: a small shift of weight, to the right.
  shift: clip(0.7, { roll: [0.22, -2.6, 0.46, 0.5], right: [0.24, 5], up: [0.16, -5, 0.4, 1], pitch: [0.18, -1.6, 0.42, 0.6] }),
  // And a pat of the ball.
  pat: clip(0.4, { pitch: [0.1, -2.2, 0.24, 0.7], up: [0.1, -4, 0.24, 1] }),
});
