// The color grade, baked into a 3D lookup table over sRGB.
import { THREE } from "./shared.js";

// A gentle S, cool shade and golden light, turf greens calmed toward
// olive and the most electric colors held back a little.
export const GRADE = {
  contrast: 0.38, vib: 0.16, sat: 1.02, green: 0.38, olive: 0.08, teal: 0.03,
  shadow: [-0.012, 0.0, 0.02], high: [0.034, 0.014, -0.03],
  lift: 0.006, gain: 0.995, calm: 0.06,
  // Off unless a look asks: calm saturated reds and blues, soften the
  // deepest blacks, and scale the three channels.
  red: 0, blue: 0, toe: 0, balance: [1, 1, 1],
  // A tint through the mid-tones, and how early the highlights' tint begins.
  mid: [0, 0, 0], reach: 0,
  // How far clear blues, such as sky, are spared the mid and high tints.
  spare: 0,
  // How far bright, near-neutral colors, such as white kit, are spared
  // the mid and high tints and drawn back toward neutral.
  clean: 0,
};

const sm = (a, b, x) => ((x = Math.min(1, Math.max(0, (x - a) / (b - a)))), x * x * (3 - 2 * x));
const sat1 = (v) => Math.min(1, Math.max(0, v));
const luma = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

const made = new Map();

function bake(size, G) {
  const balanced = Array.isArray(G.balance) && G.balance.some((v) => v !== 1);
  const { contrast, toe, lift } = G, span = G.gain - G.lift, S0 = G.shadow, H0 = G.high, M0 = G.mid || [0, 0, 0];
  const from = 0.4 - 0.25 * sat1(G.reach || 0), to = 0.95 - 0.2 * sat1(G.reach || 0);
  // S curve on brightness, keeping most of the hue.
  const S = toe
    ? (v) => { const o = v + (v * v * (3 - 2 * v) - v) * contrast * (1 - toe * (1 - sm(0.05, 0.4, v))); return o + toe * 0.03 * sm(0, 0.1, v) * (1 - sm(0.1, 0.4, v)); }
    : (v) => v + (v * v * (3 - 2 * v) - v) * contrast;
  const out = (v, off) => Math.round(sat1(lift + span * sat1(0.5 * (v + off) + 0.5 * S(v))) * 255);
  const data = new Uint8Array(size ** 3 * 4), n = size - 1;
  let i = 0;
  for (let b = 0; b < size; b++)
    for (let g = 0; g < size; g++)
      for (let r = 0; r < size; r++) {
        let R = r / n, Gr = g / n, B = b / n;
        if (balanced) { R = sat1(R * G.balance[0]); Gr = sat1(Gr * G.balance[1]); B = sat1(B * G.balance[2]); }
        const l = 0.2126 * R + 0.7152 * Gr + 0.0722 * B;
        const chroma = Math.max(R, Gr, B) - Math.min(R, Gr, B);
        // Greens, yellow-greens included, calm toward a natural turf.
        const green = Math.max(0, Gr - Math.max(R * 0.92, B));
        let vib = G.sat + G.vib * (1 - chroma) - G.green * green - G.calm * sm(0.55, 0.95, chroma);
        // Strong reds and blues, skin and pale sky left alone.
        if (G.red) vib -= G.red * 0.3 * sm(0.3, 0.8, R - Math.max(Gr * 1.15, B));
        if (G.blue) vib -= G.blue * 0.3 * sm(0.25, 0.75, B - Math.max(R, Gr));
        R = l + (R - l) * vib + green * G.olive;
        Gr = l + (Gr - l) * vib;
        B = l + (B - l) * vib + green * G.teal;
        let keep = G.spare ? 1 - sat1(G.spare) * sm(0.06, 0.2, B - R) : 1, spared = 0;
        if (G.clean > 0) {
          // Measured against brightness, since the same cast spreads wider up high.
          const pale = sat1(G.clean) * sm(0.4, 0.72, l) * (1 - sm(0.2, 0.4, chroma / Math.max(l, 0.05)));
          const back = 0.6 * pale, m = 0.2126 * R + 0.7152 * Gr + 0.0722 * B;
          R += (m - R) * back; Gr += (m - Gr) * back; B += (m - B) * back;
          // What the tints would have added in brightness stays.
          spared = keep * pale;
          keep -= spared;
        }
        const sh = (1 - sm(0.0, 0.45, l)) * sm(0, 0.1, l), hi = sm(from, to, l) * (1 - 0.6 * sm(0.92, 1, l)) * keep;
        const md = sm(0.08, 0.4, l) * (1 - sm(0.55, 0.9, l)) * keep;
        if (spared > 0) {
          const y = spared * (sm(from, to, l) * (1 - 0.6 * sm(0.92, 1, l)) * luma(H0) + sm(0.08, 0.4, l) * (1 - sm(0.55, 0.9, l)) * luma(M0));
          R += y; Gr += y; B += y;
        }
        R = sat1(R + S0[0] * sh + M0[0] * md + H0[0] * hi);
        Gr = sat1(Gr + S0[1] * sh + M0[1] * md + H0[1] * hi);
        B = sat1(B + S0[2] * sh + M0[2] * md + H0[2] * hi);
        const m = 0.2126 * R + 0.7152 * Gr + 0.0722 * B, off = S(m) - m;
        data[i++] = out(R, off); data[i++] = out(Gr, off); data[i++] = out(B, off);
        data[i++] = 255;
      }
  return data;
}

export function makeLut(size = 32, look = GRADE) {
  const G = { ...GRADE, ...look }, key = `${size}${JSON.stringify(G)}`;
  let data = made.get(key);
  if (!data) {
    data = bake(size, G);
    if (made.size >= 6) made.delete(made.keys().next().value);
    made.set(key, data);
  }
  const t = new THREE.Data3DTexture(data, size, size, size);
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}
