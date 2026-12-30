// Tools for drawing interface sounds as samples. No Web Audio here.

export const SYNTH_RATE = 32000;

export function noise(seed) {
  let x = (seed * 2654435761) >>> 0 || 1;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return ((x >>> 0) / 4294967296) * 2 - 1;
  };
}

export const buf = (seconds, rate) => new Float32Array(Math.ceil(seconds * rate));

// A struck tone: a sine (with a few partials) that glides from f0 to f1 and
// dies away with time constant `tau`.
export function tone(out, rate, { at = 0, f0, f1 = f0, glide = 0.03, tau = 0.02, amp = 1, attack = 0.002, partials = [[1, 1]], hold = 0 }) {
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
export function air(out, rate, { at = 0, len = 0.05, f0 = 2000, f1 = f0, q = 1.2, amp = 0.3, shape = "hit", seed = 1 }) {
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

export const MALLET = [[1, 1], [2, 0.22, 2.2], [3.01, 0.08, 3.5]];
export const WOOD = [[1, 1], [2.76, 0.18, 3]];
export const WARM = [[1, 1], [2, 0.35, 1.6], [3, 0.14, 2.4], [4, 0.05, 3]];
