// How much sky each point of the stadium sees, worked out from its own
// geometry when it is built, so every venue gets its own.
import { CENTER_X, MID_Y } from "../render/shared.js";

const CELL = 2, HX = 120, HY = 156, HZ = 92;
const NX = (2 * HX) / CELL, NY = (2 * HY) / CELL, NZ = HZ / CELL, NXY = NX * NY;
const X0 = CENTER_X - HX, Y0 = MID_Y - HY;

// Directions over the upper hemisphere, spread evenly.
const ND = 12, DX = new Float32Array(ND), DY = new Float32Array(ND), DZ = new Float32Array(ND);
for (let i = 0; i < ND; i++) {
  const z = 0.1 + (0.88 * (i + 0.5)) / ND, r = Math.sqrt(1 - z * z), a = i * 2.39996;
  DX[i] = Math.cos(a) * r; DY[i] = Math.sin(a) * r; DZ[i] = z;
}
// Steps along each ray, in cells.
const STEPS = [1.2, 2, 2.9, 4, 5.3, 7, 9, 11.5, 14.5, 18, 22, 27, 33, 40];
const NS = STEPS.length;
const OFF = new Int32Array(ND * NS * 3);
for (let d = 0; d < ND; d++) for (let s = 0; s < NS; s++) {
  const o = (d * NS + s) * 3, L = STEPS[s];
  OFF[o] = Math.round(DX[d] * L); OFF[o + 1] = Math.round(DY[d] * L); OFF[o + 2] = Math.round(DZ[d] * L);
}
// Share of light a cell of each solidity lets through, near and far.
const NEAR = new Float32Array(256), FAR = new Float32Array(256);
for (let g = 0; g < 256; g++) { NEAR[g] = 1 - (g / 255) * 0.92; FAR[g] = 1 - (g / 255) * 0.85; }

export function createOcclusion() {
  const grid = new Uint8Array(NXY * NZ);
  const top = new Int8Array(NXY).fill(-1);
  let ceiling = 0;
  // weight(v) gives how solid the triangle starting at vertex v is, 0..255.
  function fill(pos, idx, weight, from = 0, to = idx.length) {
    for (let t = from; t < to; t += 3) {
      const w = weight ? weight(idx[t]) : 255;
      if (!w) continue;
      const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
      const ax = (pos[a] - X0) / CELL, ay = (pos[a + 1] - Y0) / CELL, az = pos[a + 2] / CELL;
      const ux = (pos[b] - pos[a]) / CELL, uy = (pos[b + 1] - pos[a + 1]) / CELL, uz = (pos[b + 2] - pos[a + 2]) / CELL;
      const vx = (pos[c] - pos[a]) / CELL, vy = (pos[c + 1] - pos[a + 1]) / CELL, vz = (pos[c + 2] - pos[a + 2]) / CELL;
      const lu = Math.sqrt(ux * ux + uy * uy + uz * uz), lv = Math.sqrt(vx * vx + vy * vy + vz * vz);
      if (lu < 0.15 && lv < 0.15) continue;
      const nu = Math.max(1, Math.ceil(lu * 1.25)), nv = Math.max(1, Math.ceil(lv * 1.25));
      for (let i = 0; i <= nu; i++) {
        const s = i / nu, m = Math.ceil(nv * (1 - s)), k = m ? (1 - s) / m : 0;
        const bx = ax + ux * s, by = ay + uy * s, bz = az + uz * s;
        for (let j = 0; j <= m; j++) {
          const r = j * k, x = (bx + vx * r) | 0, y = (by + vy * r) | 0, z = (bz + vz * r) | 0;
          if (x < 0 || y < 0 || z < 0 || x >= NX || y >= NY || z >= NZ) continue;
          const q = y * NX + x, cc = z * NXY + q;
          if (grid[cc] < w) grid[cc] = w;
          if (z > top[q]) { top[q] = z; if (z > ceiling) ceiling = z; }
        }
      }
    }
  }
  // Visibility per direction is kept per cell, so neighbours share the work.
  const slot = new Int32Array(NXY * NZ);
  let store = new Float32Array(ND * 8192), used = 0;
  function probe(i, j, k) {
    const key = k * NXY + j * NX + i;
    let o = slot[key];
    if (o) return o - 1;
    o = used * ND;
    if (o + ND > store.length) { const b = new Float32Array(store.length * 2); b.set(store); store = b; }
    used++; slot[key] = o + 1;
    for (let d = 0; d < ND; d++) {
      let vis = 1, prev = -1;
      for (let s = 0, p = d * NS * 3; s < NS; s++, p += 3) {
        const x = i + OFF[p], y = j + OFF[p + 1], z = k + OFF[p + 2];
        if (x < 0 || y < 0 || x >= NX || y >= NY || z > ceiling) break;
        const c = z * NXY + y * NX + x;
        if (c === prev) continue;
        prev = c;
        const g = grid[c];
        if (g) { vis *= s < 7 ? NEAR[g] : FAR[g]; if (vis < 0.06) { vis = 0; break; } }
      }
      store[o + d] = vis;
    }
    return o;
  }
  // Sky seen from p by a face turned to n, 0..1.
  function sky(x, y, z, nx = 0, ny = 0, nz = 1) {
    const down = nz < -0.3;
    let mx = nx, my = ny, mz = nz;
    // Undersides take their light from the open side toward the field.
    if (down) { const ex = CENTER_X - x, ey = (MID_Y - y) * 0.6, l = Math.sqrt(ex * ex + ey * ey) || 1; mx = ex / l; my = ey / l; mz = 0.1; }
    const px = x + mx * 2.4, py = y + my * 2.4, pz = Math.max(1, down ? z - 2.2 : z + nz * 2.2 + 0.8);
    const i = ((px - X0) / CELL) | 0, j = ((py - Y0) / CELL) | 0, k = (pz / CELL) | 0;
    if (i < 0 || j < 0 || i >= NX || j >= NY || k > ceiling) return 1;
    const o = probe(i, j, k);
    let sum = 0, all = 0;
    for (let d = 0; d < ND; d++) {
      let w = DX[d] * mx + DY[d] * my + DZ[d] * mz + 0.3;
      if (w < 0.05) w = 0.05;
      sum += store[o + d] * w; all += w;
    }
    return sum / all;
  }
  // Share of the way straight up that is open, for rain and snow.
  function open(x, y, z) {
    const i = ((x - X0) / CELL) | 0, j = ((y - Y0) / CELL) | 0;
    if (i < 0 || j < 0 || i >= NX || j >= NY) return 1;
    const q = j * NX + i, hi = top[q];
    let vis = 1;
    for (let k = Math.max(0, ((z + 3) / CELL) | 0); k <= hi; k++) { const g = grid[k * NXY + q]; if (g) { vis *= 1 - g / 255; if (vis < 0.05) return 0; } }
    return vis;
  }
  return { fill, sky, open };
}
