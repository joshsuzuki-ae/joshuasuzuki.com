// A tiling map of cloth, made in code when the players load.
// r, g: slope of an open jersey mesh (0.5 level); b: its height;
// a: loose clumps of fiber, for grain, damp and snow.
// Every channel averages 0.5, so the far mips change nothing.
import { THREE } from "../../../render/shared.js";

export const CELLS = 16; // mesh cells across the map
export const SLOPE = 4; // stored slope is dh/d(cell) / SLOPE

function dice(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Tiling value noise over n x n, gx by gy lattice points.
function noise(n, gx, gy, rnd, out, amp) {
  const v = Float32Array.from({ length: gx * gy }, rnd);
  const ix = new Int32Array(n), jx = new Int32Array(n), fx = new Float32Array(n);
  for (let x = 0; x < n; x++) {
    const X = (x / n) * gx, i = Math.floor(X), u = X - i;
    ix[x] = i; jx[x] = (i + 1) % gx; fx[x] = u * u * (3 - 2 * u);
  }
  for (let y = 0; y < n; y++) {
    const Y = (y / n) * gy, j = Math.floor(Y), w = Y - j, b = w * w * (3 - 2 * w);
    const r0 = j * gx, r1 = ((j + 1) % gy) * gx;
    for (let x = 0; x < n; x++) {
      const a = fx[x], p = ix[x], q = jx[x];
      const t = v[r0 + p] + (v[r0 + q] - v[r0 + p]) * a, d = v[r1 + p] + (v[r1 + q] - v[r1 + p]) * a;
      out[y * n + x] += amp * (t + (d - t) * b);
    }
  }
  return out;
}

// Moves the mean to 0.5 and scales the spread.
function level(F, spread) {
  let m = 0, s = 0;
  for (let i = 0; i < F.length; i++) m += F[i];
  m /= F.length;
  for (let i = 0; i < F.length; i++) s += (F[i] - m) ** 2;
  const k = spread / Math.max(Math.sqrt(s / F.length), 1e-6);
  for (let i = 0; i < F.length; i++) F[i] = Math.max(0, Math.min(1, 0.5 + (F[i] - m) * k));
  return F;
}

const sm = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export function weaveData(n = 256) {
  const rnd = dice(20261229), C = CELLS, N = n * n;
  // Each hole sits a little off its place and differs in size.
  const jit = Float32Array.from({ length: C * C * 3 }, rnd);
  const grain = new Float32Array(N);
  noise(n, 64, 64, rnd, grain, 0.6); noise(n, 32, 32, rnd, grain, 0.4);
  // Distance to the nearest hole of a staggered lattice, laid down hole by hole.
  const D = new Float32Array(N).fill(9), px = n / C, R = Math.ceil(px * 0.95);
  for (let r = 0; r < C; r++) for (let c = 0; c < C; c++) {
    const o = (r * C + c) * 3, cx = (c + (r & 1) * 0.5 + 0.5 + (jit[o] - 0.5) * 0.1) * px, cy = (r + 0.5 + (jit[o + 1] - 0.5) * 0.08) * px;
    const k = 1 / (px * (0.9 + 0.2 * jit[o + 2])), x0 = Math.floor(cx), y0 = Math.floor(cy);
    for (let j = -R; j <= R; j++) {
      const yy = ((y0 + j + n) % n) * n, dy = (y0 + j + 0.5 - cy) * k * 0.9;
      for (let i = -R; i <= R; i++) {
        const dx = (x0 + i + 0.5 - cx) * k * 1.12, d = dx * dx + dy * dy, q = yy + ((x0 + i + n) % n);
        if (d < D[q]) D[q] = d;
      }
    }
  }
  const H = new Float32Array(N), TAU = Math.PI * 2;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x, u = ((x + 0.5) / n) * C, v = ((y + 0.5) / n) * C;
    // Yarn runs in crossing diagonals between the holes.
    const yarn = 0.5 + 0.25 * (Math.cos(TAU * (u * 2 + v)) + Math.cos(TAU * (u * 2 - v)));
    H[i] = sm(0.1, 0.52, Math.sqrt(D[i])) * (0.74 + 0.26 * yarn) * (0.88 + 0.24 * grain[i]) + 0.05 * grain[i];
  }
  // A light blur keeps the edges of holes from ringing.
  const S = new Float32Array(N), at = (F, x, y) => F[((y + n) % n) * n + ((x + n) % n)];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    S[y * n + x] = (at(H, x, y) * 4 + (at(H, x + 1, y) + at(H, x - 1, y) + at(H, x, y + 1) + at(H, x, y - 1)) * 2 + at(H, x + 1, y + 1) + at(H, x - 1, y + 1) + at(H, x + 1, y - 1) + at(H, x - 1, y - 1)) / 16;
  }
  level(S, 0.22);

  // Clumps: soft noise with scattered flecks.
  const A = new Float32Array(N);
  noise(n, 6, 6, rnd, A, 0.3); noise(n, 12, 12, rnd, A, 0.3); noise(n, 24, 24, rnd, A, 0.25); noise(n, 48, 48, rnd, A, 0.15);
  level(A, 0.18);

  const out = new Uint8Array(N * 4), per = n / C / 2 / SLOPE;
  const b8 = (v) => Math.max(0, Math.min(255, Math.round(v * 255)));
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x, o = i * 4;
    out[o] = b8(0.5 + 0.5 * (at(S, x + 1, y) - at(S, x - 1, y)) * per);
    out[o + 1] = b8(0.5 + 0.5 * (at(S, x, y + 1) - at(S, x, y - 1)) * per);
    out[o + 2] = b8(S[i]);
    out[o + 3] = b8(A[i]);
  }
  return out;
}

export function weaveMap(n = 256) {
  const t = new THREE.DataTexture(weaveData(n), n, n, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.name = "clothWeave";
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.anisotropy = 4; t.needsUpdate = true;
  t.userData.freeAfterUpload = true;
  return t;
}
