// Color grades as 32³ lookup tables. "stock" is the prototype's own;
// "film" is a print-style grade meant to follow the AgX curve.
import * as THREE from "./gpu.js";
import { makeLut } from "../../render/pipeline.js";

const sm = (a, b, x) => ((x = Math.min(1, Math.max(0, (x - a) / (b - a)))), x * x * (3 - 2 * x));

function table(fn, size = 32) {
  const data = new Uint8Array(size ** 3 * 4);
  let i = 0;
  for (let b = 0; b < size; b++) for (let g = 0; g < size; g++) for (let r = 0; r < size; r++) {
    const c = fn([r, g, b].map((v) => v / (size - 1)));
    for (let k = 0; k < 3; k++) data[i++] = Math.round(Math.min(1, Math.max(0, c[k])) * 255);
    data[i++] = 255;
  }
  const t = new THREE.Data3DTexture(data, size, size, size);
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}

export function lutFor(name) {
  if (name !== "film") return makeLut();
  return table((c) => {
    const l = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    const sat = Math.max(...c) - Math.min(...c);
    const green = Math.max(0, c[1] - Math.max(c[0], c[2]));
    // AgX is muted; restore saturation in the mids, keep it off the ends.
    const mids = sm(0.05, 0.3, l) * (1 - sm(0.75, 1, l));
    const vib = 1 + 0.15 * mids * (1 - sat * 0.6) - 0.3 * green;
    c = c.map((v) => l + (v - l) * vib);
    c[0] += green * 0.1;
    const sh = 1 - sm(0, 0.4, l), hi = sm(0.5, 1, l);
    const split = [-0.01 * sh + 0.02 * hi, 0.004 * sh + 0.008 * hi, 0.018 * sh - 0.016 * hi];
    return c.map((v, k) => {
      v = Math.min(1, Math.max(0, v + split[k] * sm(0, 0.1, l + 0.02)));
      const s = v * v * (3 - 2 * v);
      return (v + (s - v) * 0.3) * 0.99 + 0.004;
    });
  });
}
