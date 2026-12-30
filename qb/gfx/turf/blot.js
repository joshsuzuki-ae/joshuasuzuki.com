// Small CPU maps and the soft blotches stamped into them.
import { THREE } from "../render/shared.js";

export function gray(n, m = n, ch = 1) {
  const data = new Uint8Array(n * m * ch);
  const t = new THREE.DataTexture(data, n, m, ch === 2 ? THREE.RGFormat : THREE.RedFormat, THREE.UnsignedByteType);
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return { data, t };
}

// exp(-e) for e in 0..4, looked up.
const STEPS = 256, FALL = Float32Array.from({ length: 4 * STEPS + 2 }, (_, i) => Math.exp(-i / STEPS));
const REACH = Math.sqrt(4 / 1.2); // radii out to where e reaches 4

// A gaussian blotch, stretched along (ax, ay), laid over what is there.
// `run` lengthens it into a capsule.
export function blot(data, w, h, cx, cy, rx, ry, ax, ay, k, ch = 1, c = 0, run = 0) {
  if (k <= 0.004) return;
  const A = rx * REACH, B = ry * REACH;
  const ex = Math.sqrt(A * A * ax * ax + B * B * ay * ay) + run * Math.abs(ax);
  const ey = Math.sqrt(A * A * ay * ay + B * B * ax * ax) + run * Math.abs(ay);
  const x0 = Math.max(1, Math.floor(cx - ex)), x1 = Math.min(w - 2, Math.ceil(cx + ex));
  const y0 = Math.max(1, Math.floor(cy - ey)), y1 = Math.min(h - 2, Math.ceil(cy + ey));
  const ix = 1 / rx, iy = 1 / ry, K = 1.2 * STEPS;
  for (let y = y0; y <= y1; y++) {
    const dy = y + 0.5 - cy, dx = x0 + 0.5 - cx;
    let along = dx * ax + dy * ay, v = (dy * ax - dx * ay) * iy;
    const dv = -ay * iy;
    for (let x = x0, i = (y * w + x0) * ch + c; x <= x1; x++, i += ch, along += ax, v += dv) {
      const vv = v * v * K;
      if (vv >= 4 * STEPS) continue;
      const u = (along > run ? along - run : along < -run ? along + run : 0) * ix;
      const e = vv + u * u * K;
      if (e > 4 * STEPS) continue;
      const d = data[i];
      data[i] = Math.min(255, d + (255 - d) * k * FALL[e | 0] + 0.5);
    }
  }
}
