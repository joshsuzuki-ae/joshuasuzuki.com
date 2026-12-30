// The spectrum the body motion model is built to (see shake-model.js), and
// the two generators that fill it: a gait waveform of harmonics and bands
// of filtered noise with a known RMS. No DOM or WebGL here.
import { DEG } from "./track.js";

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

// Steps a second: measured at a sprint and at a jog.
export const CADENCE = Object.freeze({ sprint: 4.5, jog: 3.2, walk: 2.6 });

// The bands the reference was measured in, in Hz. The fourth, 8-15 Hz,
// held almost nothing and is left empty.
export const BANDS = Object.freeze([[0.5, 1.5], [1.5, 4], [4, 8]]);

// RMS in degrees per band over five seconds of straight sprinting.
export const MEASURED = Object.freeze({
  yaw: [1.142, 0.52, 0.168],
  pitch: [0.326, 0.212, 1.097],
  roll: [1.028, 0.706, 0.043],
});

// The part of that tied to the stride (two steps): [harmonic, amplitude
// in degrees, phase]. The bob is all but a pure sine.
export const STRIDE = Object.freeze({
  yaw: [[1, 0.38, 0.18]],
  pitch: [[1, 0.12, -2.85], [2, 1.52, 0.02], [4, 0.035, 2.6]],
  roll: [[1, 0.91, 0]],
});

// ------------------------------------------------------------ adapted

// Our narrower lens shows the same angle larger. Roll looks the same.
export const LENS = Object.freeze({ yaw: 0.73, pitch: 0.73, roll: 1 });

// How much of each channel's stride a quarterback keeps, and how much of
// what is left over in each band. Slow yaw is the runner looking about,
// and most slow roll is weaving, which lean on real cuts supplies here.
export const KEEP = Object.freeze({
  yaw: { stride: 0.6, rest: [0.08, 0.25, 0.3] },
  pitch: { stride: 1, rest: [0.8, 1, 1] },
  roll: { stride: 1, rest: [0.3, 1, 1] },
});

// The least share of a band's energy left to noise, so that even the
// steadiest rhythm breathes.
const FLOOR = 0.04;

// ------------------------------------------------------------ generators

// The gait waveform of one channel at stride angle `a`. Harmonics fade
// out between 6 and 9 Hz, so a quick stride never buzzes.
export function gaitAt(table, a, strideHz) {
  let v = 0;
  for (let k = 0; k < table.length; k++) {
    const h = table[k];
    const f = h[0] * strideHz;
    const keep = f < 6 ? 1 : f > 9 ? 0 : (9 - f) / 3;
    if (keep > 0) v += h[1] * keep * Math.cos(h[0] * a + h[2]);
  }
  return v;
}

// One second-order Butterworth section.
function section(f, high) {
  const w = 2 * Math.PI * f * TICK, c = Math.cos(w), al = Math.sin(w) / Math.SQRT2, a0 = 1 + al;
  const b0 = ((high ? 1 + c : 1 - c) / 2) / a0;
  return { b0, b1: high ? -2 * b0 : 2 * b0, b2: b0, a1: (-2 * c) / a0, a2: (1 - al) / a0 };
}

function power(s, f) {
  const w = 2 * Math.PI * f * TICK, c1 = Math.cos(w), s1 = Math.sin(w), c2 = Math.cos(2 * w), s2 = Math.sin(2 * w);
  const nr = s.b0 + s.b1 * c1 + s.b2 * c2, ni = s.b1 * s1 + s.b2 * s2;
  const dr = 1 + s.a1 * c1 + s.a2 * c2, di = s.a1 * s1 + s.a2 * s2;
  return (nr * nr + ni * ni) / (dr * dr + di * di);
}

const SOFT = 2.6, MAKEUP = 1.13;

// A band of noise: white noise through a high and a low pass, twice. Its
// gain brings the output to unit RMS, and `spread` says how much of its
// energy lands in each measured band.
function shape(lo, hi) {
  const parts = [section(lo, true), section(lo, true), section(hi, false), section(hi, false)];
  const spread = BANDS.map(() => 0);
  let all = 0;
  for (let f = 0; f < 0.5 / TICK;) {
    const df = f < 20 ? 0.02 : 0.5, mid = f + df / 2;
    let p = df;
    for (const s of parts) p *= power(s, mid);
    all += p;
    for (let b = 0; b < BANDS.length; b++) if (mid >= BANDS[b][0] && mid < BANDS[b][1]) spread[b] += p;
    f += df;
  }
  // Uniform noise in -1..1 has variance 1/3, spread over 0..1/(2 TICK).
  const gain = MAKEUP / Math.sqrt((all * 2 * TICK) / 3);
  return { parts, gain, spread: spread.map((p) => p / all), warm: Math.ceil(3 / lo / TICK) };
}

// Where each generator sits. The top one stops short of 8 Hz.
const SHAPES = [shape(0.55, 1.4), shape(1.6, 3.3), shape(4.1, 6.3)];
const SLOW = shape(0.15, 0.6);

export function createNoise(band) {
  return { c: band < 0 ? SLOW : SHAPES[band], z: new Float64Array(8), v: 0 };
}

export function noiseStep(f, dice) {
  const parts = f.c.parts, z = f.z;
  let x = dice.signed();
  for (let k = 0; k < 4; k++) {
    const s = parts[k], j = 2 * k;
    const y = s.b0 * x + z[j];
    z[j] = s.b1 * x - s.a1 * y + z[j + 1];
    z[j + 1] = s.b2 * x - s.a2 * y;
    x = y;
  }
  // Rare far excursions are rounded off; the gain allows for that.
  f.v = SOFT * Math.tanh((x * f.c.gain) / SOFT);
  return f.v;
}

export function noiseReset(f, dice) {
  f.z.fill(0);
  f.v = 0;
  for (let k = 0; k < f.c.warm; k++) noiseStep(f, dice);
}

// ------------------------------------------------------------ derived

const bandOf = (f) => BANDS.findIndex(([lo, hi]) => f >= lo && f < hi);

// The RMS wanted in each band at a full sprint, in radians.
export const TARGET = {};
// Harmonics in radians (or yards), and the RMS of each noise generator.
export const GAIT = { right: [], ahead: [], up: [[2, 0.01, 0.9]] };
export const RESIDUAL = { right: [0, 0, 0], ahead: [0, 0, 0], up: [0, 0, 0] };

for (const c of Object.keys(MEASURED)) {
  const k = DEG * LENS[c], keep = KEEP[c];
  GAIT[c] = STRIDE[c].map(([h, a, p]) => [h, a * k * keep.stride, p]);
  const tied = BANDS.map(() => 0);
  for (const [h, a] of STRIDE[c]) {
    const b = bandOf((h * CADENCE.sprint) / 2);
    if (b >= 0) tied[b] += (a * a) / 2;
  }
  const rest = MEASURED[c].map((m, b) => Math.max(m * m - tied[b], FLOOR * m * m) * (keep.rest[b] * k) ** 2);
  TARGET[c] = rest.map((e, b) => Math.sqrt(e + tied[b] * (keep.stride * k) ** 2));
  // Solve for the generator energies that fill the bands, allowing for
  // what each spills into its neighbours.
  const g = rest.slice();
  for (let n = 0; n < 40; n++) {
    for (let b = 0; b < g.length; b++) {
      let spill = 0;
      for (let o = 0; o < g.length; o++) if (o !== b) spill += g[o] * SHAPES[o].spread[b];
      g[b] = Math.max(0, (rest[b] - spill) / SHAPES[b].spread[b]);
    }
  }
  RESIDUAL[c] = g.map(Math.sqrt);
}

// RMS of a set stance in the slowest band: barely there.
export const STANCE = Object.freeze({ right: 0, ahead: 0, up: 0, yaw: 0.00012, pitch: 0.0005, roll: 0.0004 });
