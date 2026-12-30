// The spectrum the body motion model is built to (see shake-model.js), and
// the two generators that fill it: a gait waveform of harmonics and bands
// of filtered noise with a known RMS. No DOM or WebGL here.

export const TICK = 1 / 240; // seconds of one internal step

// Channels in the order the tables below use.
export const AXES = Object.freeze(["right", "ahead", "up", "yaw", "pitch", "roll"]);

// A small seeded generator (mulberry32). Returns 0..1.
export function createDice(seed = 1) {
  const d = { a: seed >>> 0 };
  d.seed = (v) => { d.a = (v ^ 0x9e3779b9) >>> 0; };
  d.next = () => {
    d.a = (d.a + 0x6d2b79f5) >>> 0;
    let t = d.a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  d.signed = () => d.next() * 2 - 1;
  return d;
}

// ------------------------------------------------------------ measured

// Steps a second at a full sprint, measured on the reference clip.
export const CADENCE = Object.freeze({ sprint: 4.4, walk: 2.3 });

// The gait at a full sprint. Per channel, harmonics of the stride (two
// steps): [harmonic, amplitude, phase]. Rotations in radians as measured;
// translations in yards, kept small because the drawn eye already bobs.
export const GAIT = Object.freeze({
  right: [[1, 0.006, 0.5]],
  ahead: [[2, 0.003, 1.2]],
  up: [[2, 0.011, 0.9], [4, 0.0016, 2.4]],
  yaw: [[1, 0.0055, 0.28], [3, 0.0006, 0.7]],
  pitch: [[1, 0.0015, -2.54], [2, 0.02, 0.13], [4, 0.0016, 1.56]],
  roll: [[1, 0.014, 0], [3, 0.0006, 2.47]],
});

// Bands of what the gait does not explain, in Hz.
export const BANDS = Object.freeze([[0.35, 1.2], [1.2, 2.5], [2.5, 5], [5, 8]]);

// RMS left in each band at a full sprint once the gait is taken out.
// The slow yaw of the clip is mostly steering, so only a trace is kept.
export const RESIDUAL = Object.freeze({
  right: [0.003, 0.0015, 0.0006, 0],
  ahead: [0.002, 0.001, 0.0005, 0],
  up: [0.004, 0.002, 0.0012, 0],
  yaw: [0.004, 0.0035, 0.002, 0.0006],
  pitch: [0.0065, 0.0038, 0.003, 0.001],
  roll: [0.005, 0.0015, 0.0012, 0.0003],
});

// RMS of a set, breathing stance in the two slowest bands.
export const STANCE = Object.freeze({
  right: [0.0022, 0.0006],
  ahead: [0.0015, 0.0004],
  up: [0.0022, 0.0008],
  yaw: [0.0011, 0.0004],
  pitch: [0.0015, 0.0005],
  roll: [0.0014, 0.0004],
});

// ------------------------------------------------------------ generators

// The gait waveform of one channel at stride angle `a`. Harmonics above
// `top` Hz fade out, so a quick stride never buzzes.
export function gaitAt(table, a, strideHz, top = 9.5) {
  let v = 0;
  for (let k = 0; k < table.length; k++) {
    const h = table[k];
    const f = h[0] * strideHz;
    const keep = f < top * 0.75 ? 1 : f > top * 1.25 ? 0 : 1 - (f - top * 0.75) / (top * 0.5);
    v += h[1] * keep * Math.cos(h[0] * a + h[2]);
  }
  return v;
}

// One band-pass section (constant 0 dB peak), as biquad coefficients.
function section(lo, hi) {
  const f0 = Math.sqrt(lo * hi), w = 2 * Math.PI * f0 * TICK;
  const q = f0 / (hi - lo);
  const al = Math.sin(w) / (2 * q), a0 = 1 + al;
  return { b0: al / a0, a1: (-2 * Math.cos(w)) / a0, a2: (1 - al) / a0 };
}

// Two sections in a row, driven by white noise. `gain` brings the output
// to unit RMS; it follows from the energy of the impulse response.
function shape(lo, hi) {
  const c = section(lo, hi);
  const f = createBand(c);
  let e = 0;
  const n = Math.ceil(12 / lo / TICK);
  for (let k = 0; k < n; k++) { const y = run(f, k ? 0 : 1); e += y * y; }
  c.gain = MAKEUP / Math.sqrt(e / 3); // uniform noise in -1..1 has variance 1/3
  c.warm = Math.ceil(2.5 / lo / TICK);
  return c;
}

function createBand(c) {
  return { c, x1: 0, x2: 0, y1: 0, y2: 0, z1: 0, z2: 0, v: 0 };
}

function run(f, x) {
  const c = f.c;
  const y = c.b0 * (x - f.x2) - c.a1 * f.y1 - c.a2 * f.y2;
  const z = c.b0 * (y - f.y2) - c.a1 * f.z1 - c.a2 * f.z2;
  f.x2 = f.x1; f.x1 = x;
  f.y2 = f.y1; f.y1 = y;
  f.z2 = f.z1; f.z1 = z;
  return z;
}

const SOFT = 2.6, MAKEUP = 1.14;
const SHAPES = BANDS.map(([lo, hi]) => shape(lo, hi));
const SLOW = shape(0.15, 0.6);

export const createNoise = (band) => createBand(band < 0 ? SLOW : SHAPES[band]);

export function noiseStep(f, dice) {
  // Rare far excursions are rounded off; `c.gain` allows for that.
  f.v = SOFT * Math.tanh((run(f, dice.signed()) * f.c.gain) / SOFT);
  return f.v;
}

export function noiseReset(f, dice) {
  f.x1 = f.x2 = f.y1 = f.y2 = f.z1 = f.z2 = f.v = 0;
  for (let k = 0; k < f.c.warm; k++) noiseStep(f, dice);
}
