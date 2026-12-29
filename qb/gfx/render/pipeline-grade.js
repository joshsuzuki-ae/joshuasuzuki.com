// The color grade, baked into a 3D lookup table over sRGB.
import { THREE } from "./shared.js";

// A gentle S, cool shade and golden light, turf greens calmed toward
// olive and the most electric colors held back a little.
export const GRADE = {
  contrast: 0.38, vib: 0.16, sat: 1.02, green: 0.38, olive: 0.08, teal: 0.03,
  shadow: [-0.012, 0.0, 0.02], high: [0.034, 0.014, -0.03],
  lift: 0.006, gain: 0.995, calm: 0.06,
};

const sm = (a, b, x) => ((x = Math.min(1, Math.max(0, (x - a) / (b - a)))), x * x * (3 - 2 * x));
const sat1 = (v) => Math.min(1, Math.max(0, v));

export function makeLut(size = 32, look = GRADE) {
  const G = { ...GRADE, ...look };
  const data = new Uint8Array(size ** 3 * 4);
  let i = 0;
  for (let b = 0; b < size; b++)
    for (let g = 0; g < size; g++)
      for (let r = 0; r < size; r++) {
        let c = [r, g, b].map((v) => v / (size - 1));
        const l = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
        const chroma = Math.max(...c) - Math.min(...c);
        // Greens, yellow-greens included, calm toward a natural turf.
        const green = Math.max(0, c[1] - Math.max(c[0] * 0.92, c[2]));
        const vib = G.sat + G.vib * (1 - chroma) - G.green * green - G.calm * sm(0.55, 0.95, chroma);
        c = c.map((v) => l + (v - l) * vib);
        c[0] += green * G.olive;
        c[2] += green * G.teal;
        const sh = (1 - sm(0.0, 0.45, l)) * sm(0, 0.1, l), hi = sm(0.4, 0.95, l) * (1 - 0.6 * sm(0.92, 1, l));
        c = c.map((v, k) => sat1(v + G.shadow[k] * sh + G.high[k] * hi));
        // S curve on brightness, keeping most of the hue.
        const m = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
        const S = (v) => v + (v * v * (3 - 2 * v) - v) * G.contrast;
        const off = S(m) - m;
        c = c.map((v) => G.lift + (G.gain - G.lift) * sat1(0.5 * (v + off) + 0.5 * S(v)));
        for (let k = 0; k < 3; k++) data[i++] = Math.round(sat1(c[k]) * 255);
        data[i++] = 255;
      }
  const t = new THREE.Data3DTexture(data, size, size, size);
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}
