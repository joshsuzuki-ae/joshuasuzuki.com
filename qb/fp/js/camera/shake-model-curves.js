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

// The measured stride of a runner at full speed: the mean of ten strides
// at 4.5 footfalls a second, from the low point of one footfall, kept to
// its first few harmonics. Roll runs a quarter stride off the pitch.
const RUN_PITCH = [-27.6, -23.6, -12.9, 1.2, 14.7, 23.9, 26.6, 22.6, 12.8, -0.3, -13.6, -23.4, -27.1, -23.2, -12.9, 0.9, 14.2, 23.5, 26.5, 22.7, 13.0, -0.3, -13.8, -23.9];
const RUN_ROLL = [0.0, -3.9, -7.5, -10.6, -13.0, -14.7, -15.3, -15.0, -13.6, -11.3, -8.1, -4.4, -0.3, 3.9, 7.8, 11.1, 13.6, 15.1, 15.6, 15.0, 13.3, 10.8, 7.6, 3.9];
const RUN_YAW = [-2.9, -5.2, -7.2, -8.6, -9.5, -9.8, -9.4, -8.3, -6.7, -4.6, -2.2, 0.3, 2.9, 5.2, 7.2, 8.6, 9.5, 9.8, 9.4, 8.3, 6.7, 4.6, 2.2, -0.3];
// Our narrower lens shows the same angle larger, and a quarterback carries
// his head a little quieter than that runner.
const RUN_GAIN = 0.52;
const scaled = (t, k) => ({ table: t.map((v) => v * k) });

export const STRIDES = Object.freeze({
  run: stride(4.2, 8, {
    pitch: scaled(RUN_PITCH, RUN_GAIN),
    roll: scaled(RUN_ROLL, RUN_GAIN),
    yaw: scaled(RUN_YAW, 0.3),
    // The drawn eye already bobs and sways with the animated head, so the
    // strides add little travel of their own.
    up: scaled(RUN_PITCH, 0.2),
  }, { pitch: -2 }),

  // Short, quick steps straight back on the balls of the feet: a tap, a
  // light float, the chin held level.
  backpedal: stride(3.6, 2.6, {
    pitch: twice([0, -7, 0.1, -3.5, 0.24, 4, 0.34, 4.2, 0.44, 0], 0.88),
    up: twice([0, -7, 0.26, 5], 0.88),
    roll: [0.1, -5, 0.3, -3.6, 0.6, 4.6, 0.8, 3.4],
  }, { pitch: 1, up: -4 }),

  // The crossover drop of a right-handed passer: a long reach with the
  // right foot, then the left crosses over it. Hips open to the right.
  drop: stride(3.5, 5.2, {
    pitch: [0.03, -11, 0.14, -5, 0.3, 7.5, 0.45, 4, 0.58, -7.5, 0.68, -3.5, 0.81, 5.5, 0.93, 0.5],
    up: [0.02, -9, 0.28, 6, 0.57, -6, 0.8, 5],
    roll: [0.1, -10, 0.32, -7, 0.64, 6.5, 0.84, 3.5],
    yaw: [0.1, -1.6, 0.62, 1.2],
  }, { roll: -2.5, up: -5, pitch: 1 }),

  // Shuffling to the right: the lead foot reaches, the trail foot closes
  // up under him. Low and gliding, the eyes kept quiet.
  shuffle: stride(4.2, 2.8, {
    pitch: [0.04, -3.2, 0.24, 1.8, 0.46, -2.2, 0.7, 1.4],
    up: [0.03, -5, 0.24, 3, 0.46, -3, 0.7, 2],
    right: [0.06, -4, 0.26, 5, 0.48, 1, 0.7, 2.5],
    roll: [0.08, 1.5, 0.26, -3.6, 0.5, -0.8, 0.7, -2.4],
  }, { roll: -3, up: -4 }),

  // Climbing the pocket: compact steps forward, weight over the toes.
  climb: stride(3.6, 3, {
    pitch: twice([0, -3.6, 0.12, -1.6, 0.28, 2.4, 0.42, 0.5], 0.85),
    up: twice([0, -5, 0.26, 3.5], 0.85),
    roll: [0.1, -3, 0.6, 2.6],
  }, { pitch: -1.2, up: -4 }),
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

// One push and its return: out to `peak` in `rise` seconds, then home
// over `back`, swinging `over` of the peak past rest on the way.
const pulse = (peak, rise, back, over = 0) => (over > 0
  ? [rise, peak, rise + back * 0.5, -peak * over, rise + back * 0.8, -peak * over * 0.35]
  : [rise, peak, rise + back * 0.4, peak * 0.4, rise + back * 0.75, peak * 0.1]);

// Clips marked "to the right" are mirrored for the left.
export const CLIPS = Object.freeze({
  // The ball hits his hands and he sinks to push off.
  snap: clip(0.5, { pitch: pulse(-9, 0.16, 0.34), up: pulse(-8, 0.16, 0.34) }),

  // Top of the drop: the back foot digs in, his weight rides over it, then
  // comes down over his feet and sets.
  plant: clip(0.5, {
    pitch: [0.06, 2.5, 0.18, -8, 0.34, -2],
    roll: pulse(-5, 0.12, 0.38),
    up: pulse(-10, 0.14, 0.36),
  }),

  // A hitch: one crisp gather forward.
  hitch: clip(0.42, { pitch: pulse(-5, 0.12, 0.3), up: pulse(-7, 0.1, 0.32), ahead: pulse(6, 0.16, 0.26) }),

  // Pushing off forward. `push` and `pushSide` are mixed by direction.
  push: clip(0.55, { pitch: pulse(-15, 0.16, 0.39), up: pulse(-12, 0.14, 0.4) }),
  pushBack: clip(0.5, { pitch: pulse(7, 0.14, 0.36), up: pulse(-10, 0.12, 0.38) }),
  pushSide: clip(0.55, { roll: pulse(-18, 0.16, 0.39), pitch: pulse(-8, 0.14, 0.4), right: pulse(8, 0.16, 0.39), up: pulse(-12, 0.14, 0.4) }),

  // Pulling up from a run forward: the chest carries on, the knees take it.
  stop: clip(0.55, { pitch: pulse(-16, 0.12, 0.43, 0.15), ahead: pulse(10, 0.12, 0.4), up: pulse(-16, 0.14, 0.4) }),
  stopSide: clip(0.55, { roll: pulse(-18, 0.12, 0.43, 0.15), right: pulse(10, 0.12, 0.4), up: pulse(-14, 0.14, 0.4), pitch: pulse(-6, 0.14, 0.4) }),

  // Cutting to the right: load the left foot, drop the hips, throw the
  // shoulders right and come back level with one small swing past.
  cut: clip(0.65, {
    roll: [0.18, -40, 0.28, -24, 0.4, 7, 0.52, 2],
    pitch: pulse(-7, 0.14, 0.45),
    up: pulse(-12, 0.14, 0.45),
    yaw: pulse(-5, 0.2, 0.4),
  }),

  // Tucking the ball as he becomes a runner.
  tuck: clip(0.4, { pitch: pulse(-7, 0.12, 0.28), roll: pulse(-5, 0.12, 0.28) }),

  // Right-handed throw: the shoulders come through to the left and the
  // head follows the ball down and over the front foot.
  throw: clip(0.55, {
    pitch: [0.05, 2, 0.17, -14, 0.34, -4],
    yaw: pulse(5, 0.17, 0.38),
    roll: pulse(10, 0.18, 0.37),
    ahead: pulse(14, 0.17, 0.38),
    up: pulse(-10, 0.18, 0.37),
  }),

  // Struck from the left: head and shoulders go right and come straight
  // back. The timing is that of a measured hit.
  knock: clip(0.36, {
    roll: pulse(-50, 0.07, 0.29, 0.08),
    yaw: pulse(-24, 0.1, 0.26),
    pitch: pulse(26, 0.07, 0.29, 0.08),
    right: pulse(16, 0.07, 0.29),
  }),
  // Struck from in front: the chin comes up.
  knockFront: clip(0.36, { pitch: pulse(22, 0.07, 0.29, 0.08), ahead: pulse(-16, 0.07, 0.29) }),

  // Running through an arm tackle from the left: shrugged off to the
  // right, dipping as he pulls free, with one soft rebound.
  shrug: clip(0.5, {
    roll: pulse(-50, 0.08, 0.42, 0.15),
    yaw: pulse(-18, 0.1, 0.4),
    pitch: pulse(-22, 0.12, 0.38),
    up: pulse(-18, 0.14, 0.36),
    right: pulse(16, 0.08, 0.4),
  }),

  // Slipping a rusher on the left: dip away to the right and come up.
  slip: clip(0.55, {
    roll: pulse(-30, 0.12, 0.43, 0.15),
    pitch: pulse(-12, 0.12, 0.4),
    yaw: pulse(-4, 0.14, 0.4),
    up: pulse(-14, 0.12, 0.4),
    right: pulse(12, 0.14, 0.4),
  }),

  slide: clip(0.6, { up: pulse(-40, 0.2, 0.4), pitch: pulse(-24, 0.16, 0.44) }),
  score: clip(0.8, { pitch: pulse(14, 0.25, 0.55), up: pulse(12, 0.25, 0.55) }),

  // Standing set: a shift of weight to the right foot.
  shift: clip(0.7, { roll: pulse(-1.8, 0.24, 0.46), right: pulse(3, 0.26, 0.44), pitch: pulse(-1.2, 0.2, 0.5) }),
  // And a pat of the ball.
  pat: clip(0.4, { pitch: pulse(-1.5, 0.12, 0.28), up: pulse(-3, 0.12, 0.28) }),
});
