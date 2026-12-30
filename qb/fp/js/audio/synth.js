// First Person's interface sounds, drawn as samples so they need no download
// and come out the same every time. No Web Audio here: each recipe returns a
// Float32Array of mono samples at `rate`.

export const SYNTH_RATE = 32000;

function noise(seed) {
  let x = (seed * 2654435761) >>> 0 || 1;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return ((x >>> 0) / 4294967296) * 2 - 1;
  };
}

const buf = (seconds, rate) => new Float32Array(Math.ceil(seconds * rate));

// A struck tone: a sine (with a few partials) that glides from f0 to f1 and
// dies away with time constant `tau`.
function tone(out, rate, { at = 0, f0, f1 = f0, glide = 0.03, tau = 0.02, amp = 1, attack = 0.002, partials = [[1, 1]], hold = 0 }) {
  const start = Math.floor(at * rate);
  const len = Math.min(out.length - start, Math.ceil((attack + hold + tau * 7) * rate));
  const rise = Math.max(1, Math.round(attack * rate));
  const fall = rise + Math.round(hold * rate);
  const bend = f0 === f1 ? 0 : Math.min(len, Math.ceil(glide * rate));
  const turn = (2 * Math.PI) / rate;
  for (const [mult, share, damp = 1] of partials) {
    if (Math.max(f0, f1) * mult > rate * 0.45) continue;
    const decay = Math.exp(-damp / (tau * rate));
    const pre = Math.exp(-(damp - 1) / (tau * rate));
    let g = amp * share;
    let phase = 0;
    let step = f1 * mult * turn;
    let i = 0;
    for (; i < len && (i < fall || i < bend); i++) {
      if (i < bend) {
        const k = i / bend;
        step = f0 * (f1 / f0) ** (1 - (1 - k) ** 2) * mult * turn;
      } else step = f1 * mult * turn;
      phase += step;
      out[start + i] += Math.sin(phase) * g * (i < rise ? i / rise : 1);
      g *= i < fall ? pre : decay;
    }
    // Past the glide and the attack: a rotating phasor and a steady decay.
    const c = Math.cos(step);
    const d = Math.sin(step);
    let x = Math.cos(phase);
    let y = Math.sin(phase);
    for (; i < len; i++) {
      const nx = x * c - y * d;
      y = y * c + x * d;
      x = nx;
      out[start + i] += y * g;
      g *= decay;
    }
  }
}

// Filtered noise through a state-variable band-pass that sweeps f0 -> f1.
// `shape` "hit" decays from the start; "swell" rises and falls.
function air(out, rate, { at = 0, len = 0.05, f0 = 2000, f1 = f0, q = 1.2, amp = 0.3, shape = "hit", seed = 1 }) {
  const start = Math.floor(at * rate);
  const n = Math.min(out.length - start, Math.ceil(len * rate));
  const rnd = noise(seed);
  let low = 0;
  let band = 0;
  const damp = 1 / q;
  for (let i = 0; i < n; i++) {
    const k = i / n;
    const f = Math.min(rate / 6.5, f0 * (f1 / f0) ** k);
    const c = 2 * Math.sin((Math.PI * f) / rate);
    low += c * band;
    const high = rnd() - low - damp * band;
    band += c * high;
    const env = shape === "swell" ? Math.sin(Math.PI * k) ** 2 : Math.min(1, i / (rate * 0.001)) * Math.exp(-5 * k);
    out[start + i] += band * env * amp * damp;
  }
}

const MALLET = [[1, 1], [2, 0.22, 2.2], [3.01, 0.08, 3.5]];
const WOOD = [[1, 1], [2.76, 0.18, 3]];
const WARM = [[1, 1], [2, 0.35, 1.6], [3, 0.14, 2.4], [4, 0.05, 3]];

// Each cue: its length in seconds, its peak level (dBFS before the mix) and how
// soon it may sound again (ms).
const RECIPES = {
  move: { len: 0.06, db: -27, gap: 45, draw: (o, r) => {
    tone(o, r, { f0: 1500, f1: 1250, tau: 0.007, partials: WOOD });
    air(o, r, { len: 0.012, f0: 3200, amp: 0.5, seed: 3 });
  } },
  select: { len: 0.14, db: -20, gap: 50, draw: (o, r) => {
    tone(o, r, { f0: 760, f1: 620, glide: 0.02, tau: 0.016, partials: MALLET });
    tone(o, r, { f0: 240, f1: 170, tau: 0.018, amp: 0.7 });
    air(o, r, { len: 0.016, f0: 2800, amp: 0.9, seed: 5 });
  } },
  start: { len: 0.7, db: -17, gap: 250, draw: (o, r) => {
    tone(o, r, { f0: 150, f1: 82, glide: 0.08, tau: 0.09, amp: 1, partials: WARM });
    tone(o, r, { f0: 392, tau: 0.05, amp: 0.5, partials: MALLET });
    tone(o, r, { at: 0.075, f0: 587.3, tau: 0.085, amp: 0.6, partials: MALLET });
    tone(o, r, { at: 0.075, f0: 293.7, tau: 0.08, amp: 0.4, partials: WARM });
    air(o, r, { len: 0.02, f0: 2600, amp: 0.8, seed: 7 });
    air(o, r, { at: 0.02, len: 0.22, f0: 700, f1: 2600, amp: 0.35, shape: "swell", seed: 8 });
  } },
  back: { len: 0.16, db: -22, gap: 60, draw: (o, r) => {
    tone(o, r, { f0: 620, f1: 400, glide: 0.05, tau: 0.02, partials: MALLET });
    tone(o, r, { f0: 200, f1: 150, tau: 0.018, amp: 0.6 });
    air(o, r, { len: 0.014, f0: 2000, amp: 0.6, seed: 9 });
  } },
  open: { len: 0.24, db: -22, gap: 120, draw: (o, r) => {
    air(o, r, { len: 0.16, f0: 500, f1: 2200, q: 1.4, amp: 1.6, shape: "swell", seed: 11 });
    tone(o, r, { at: 0.07, f0: 523.3, tau: 0.022, amp: 0.5, partials: MALLET, attack: 0.004 });
  } },
  close: { len: 0.22, db: -23, gap: 120, draw: (o, r) => {
    air(o, r, { len: 0.14, f0: 2000, f1: 480, q: 1.4, amp: 1.6, shape: "swell", seed: 12 });
    tone(o, r, { at: 0.06, f0: 392, tau: 0.02, amp: 0.5, partials: MALLET, attack: 0.004 });
  } },
  tab: { len: 0.16, db: -23, gap: 60, draw: (o, r) => {
    air(o, r, { len: 0.09, f0: 1200, f1: 3000, q: 1.6, amp: 1.4, shape: "swell", seed: 13 });
    tone(o, r, { at: 0.03, f0: 880, tau: 0.014, amp: 0.55, partials: WOOD });
  } },
  toggleOn: { len: 0.22, db: -21, gap: 80, draw: (o, r) => {
    tone(o, r, { f0: 523.3, tau: 0.016, amp: 0.8, partials: MALLET });
    tone(o, r, { at: 0.055, f0: 784, tau: 0.022, partials: MALLET });
    air(o, r, { len: 0.012, f0: 2600, amp: 0.5, seed: 14 });
  } },
  toggleOff: { len: 0.22, db: -22, gap: 80, draw: (o, r) => {
    tone(o, r, { f0: 698.5, tau: 0.016, amp: 0.8, partials: MALLET });
    tone(o, r, { at: 0.055, f0: 466.2, tau: 0.022, partials: MALLET });
    air(o, r, { len: 0.012, f0: 2200, amp: 0.5, seed: 15 });
  } },
  adjust: { len: 0.05, db: -27, gap: 55, draw: (o, r) => {
    tone(o, r, { f0: 1100, f1: 1000, tau: 0.006, partials: WOOD });
  } },
  error: { len: 0.3, db: -20, gap: 200, draw: (o, r) => {
    for (const at of [0, 0.1]) {
      tone(o, r, { at, f0: 196, f1: 175, tau: 0.025, partials: [[1, 1], [2, 0.5, 1.5], [3, 0.3, 2]] });
      air(o, r, { at, len: 0.02, f0: 900, amp: 0.6, seed: 16 });
    }
  } },
  notify: { len: 0.8, db: -23, gap: 400, draw: (o, r) => {
    tone(o, r, { f0: 659.3, tau: 0.11, attack: 0.008, partials: [[1, 1], [2, 0.15, 2], [3, 0.04, 3]] });
  } },
  arm: { len: 0.14, db: -22, gap: 100, draw: (o, r) => {
    tone(o, r, { f0: 700, f1: 1150, glide: 0.05, tau: 0.018, hold: 0.015, partials: MALLET });
  } },
  scrub: { len: 0.04, db: -30, gap: 70, draw: (o, r) => {
    tone(o, r, { f0: 1900, f1: 1700, tau: 0.004, partials: WOOD });
    air(o, r, { len: 0.01, f0: 3500, amp: 0.6, seed: 17 });
  } },
};

// The game's own transitions and the end of a game.
const chord = (o, r, notes, { step = 0.11, tau = 0.32, amp = 0.5 } = {}) =>
  notes.forEach((f, i) => tone(o, r, { at: i * step, f0: f, tau, amp, attack: 0.012, partials: WARM }));
const STINGERS = {
  "slow.in": { len: 0.7, db: -13, draw: (o, r) => {
    tone(o, r, { f0: 220, f1: 55, glide: 0.35, tau: 0.14, attack: 0.01, partials: WARM });
    air(o, r, { len: 0.4, f0: 2400, f1: 300, q: 1.1, amp: 0.9, shape: "swell", seed: 31 });
  } },
  "slow.out": { len: 0.45, db: -16, draw: (o, r) => {
    tone(o, r, { f0: 70, f1: 160, glide: 0.18, tau: 0.07, attack: 0.02, amp: 0.7, partials: WARM });
    air(o, r, { len: 0.28, f0: 350, f1: 2600, q: 1.1, amp: 1, shape: "swell", seed: 32 });
  } },
  "replay.in": { len: 0.6, db: -19, draw: (o, r) => {
    air(o, r, { len: 0.5, f0: 400, f1: 1800, q: 0.9, amp: 1, shape: "swell", seed: 33 });
    air(o, r, { at: 0.12, len: 0.4, f0: 1600, f1: 500, q: 0.9, amp: 0.6, shape: "swell", seed: 34 });
  } },
  "end.good": { len: 3, db: -8, draw: (o, r) => {
    tone(o, r, { f0: 130, f1: 65.4, glide: 0.12, tau: 0.3, amp: 0.9, partials: WARM });
    chord(o, r, [261.6, 392, 523.3, 659.3], { step: 0.1, tau: 0.36 });
    air(o, r, { len: 0.5, f0: 600, f1: 3200, amp: 0.4, shape: "swell", seed: 21 });
  } },
  "end.even": { len: 2.6, db: -10, draw: (o, r) => {
    tone(o, r, { f0: 130, f1: 98, glide: 0.1, tau: 0.25, amp: 0.7, partials: WARM });
    chord(o, r, [293.7, 392, 440], { step: 0.13, tau: 0.3 });
  } },
  "end.bad": { len: 2.6, db: -10, draw: (o, r) => {
    tone(o, r, { f0: 110, f1: 73.4, glide: 0.15, tau: 0.3, amp: 0.8, partials: WARM });
    chord(o, r, [392, 311.1, 261.6], { step: 0.17, tau: 0.3 });
  } },
};

export const TRANSITIONS = Object.freeze(Object.keys(STINGERS));
export const CUES = Object.freeze(Object.keys(RECIPES));
export const cueGap = (name) => (Object.hasOwn(RECIPES, name) ? RECIPES[name].gap : null);
export const isCue = (name) => typeof name === "string" && Object.hasOwn(RECIPES, name);

export function renderCue(name, rate = SYNTH_RATE) {
  const rec = isCue(name) ? RECIPES[name] : Object.hasOwn(STINGERS, name) ? STINGERS[name] : null;
  if (!rec) return null;
  const out = buf(rec.len, rate);
  rec.draw(out, rate);
  let peak = 0;
  for (let i = 0; i < out.length; i++) peak = Math.max(peak, Math.abs(out[i]));
  const k = peak > 0 ? 10 ** (rec.db / 20) / peak : 0;
  // Every cue ends in silence.
  const tail = Math.min(out.length, Math.floor(rate * Math.min(0.3, rec.len * 0.25)));
  for (let i = 0; i < out.length; i++) {
    const left = out.length - 1 - i;
    out[i] *= left < tail ? k * (left / tail) : k;
  }
  return out;
}
