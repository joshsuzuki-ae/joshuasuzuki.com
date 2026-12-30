// Everything the crowd's shader reads that does not depend on the teams:
// the table of baked figures and views, their relief, and the sheets
// spectators are drawn on.
import { THREE } from "../../render/shared.js";

export const TAB_W = 256;
export const CELL = 4;       // texels per cell of the table
export const ACROSS = 16;    // relief grids per row of their texture

// Stands in when no atlas was given.
export const BLANK = {
  size: [64, 64], scale: 32, pivot: 1, grid: [2, 2], range: 0.8,
  views: [[0, 0.05], [0.62, 0.05], [1.25, 0.05], [0.25, 0.55], [1, 0.55]],
  cast: [{ hat: 0, fem: 0, warm: 0.5, fan: 0.5, club: 0, skin: [0, 7], grey: 0, broad: 0 }],
  figs: [[1.5, 1.1, 0, 0.1], [1.95, 1.5, 0, 0.1], [1.95, 1.55, 1, 0.1]],
  cells: Array.from({ length: 15 }, (_, i) => [0, 0, 20, i < 5 ? 48 : 60, -0.3, -1, 0.6, i < 5 ? 1.5 : 2, 0.9, 0.2, 0, 0]),
};

export function dataTexture(data, w, h, format = THREE.RGBAFormat, type = THREE.FloatType) {
  const t = new THREE.DataTexture(data, w, h, format, type);
  t.minFilter = t.magFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  t.userData.freeAfterUpload = true;
  return t;
}

// Three bytes in one float.
export const pack3 = (a, b, c) => a + b * 256 + c * 65536;
const BYTES = Uint8Array.from({ length: 4097 }, (_, i) => Math.round(Math.sqrt(i / 4096) * 255));
const byte = (v) => (v >= 1 ? 255 : v > 0 ? BYTES[(v * 4096) | 0] : 0);
export const packColor = (r, g, b) => pack3(byte(r), byte(g), byte(b));

export const usable = (meta) => !!meta && Array.isArray(meta.cast) && Array.isArray(meta.figs) && Array.isArray(meta.cells) && Array.isArray(meta.views) && meta.views.length === 5;

// Builds the shared tables. `relief` holds four bytes per grid point of
// every cell: depth, left arm, right arm, head.
export function prepare(meta, relief = null) {
  if (!usable(meta)) { meta = BLANK; relief = null; }
  const [W, H] = meta.size, [GX, GY] = meta.grid, NV = meta.views.length, NC = meta.cells.length, NF = meta.figs.length;
  const figsAt = NC * CELL, rows = Math.ceil((figsAt + NF) / TAB_W);
  const T = new Float32Array(rows * TAB_W * 4);
  const g = GX * GY * 4, have = relief && relief.length >= NC * g;
  const rw = ACROSS * GX, rh = Math.ceil(NC / ACROSS) * GY, R = new Uint8Array(rw * rh * 4);
  for (let i = 0; i < NC; i++) {
    const src = typeof meta.cells[i] === "number" ? meta.cells[i] : i, c = meta.cells[src], v = meta.views[src % NV];
    const [px, py, w, h, x0, y0, cw, ch, , a0, bu, bv, split = 0.5] = c;
    T.set([px / W, py / H, w / W, h / H, x0, y0, cw, ch, a0, bu, bv, split, v[0], v[1], w / cw, src], i * CELL * 4);
    for (let j = 0; j < GY; j++) for (let k = 0; k < GX; k++) {
      const o = (((Math.floor(i / ACROSS)) * GY + j) * rw + (i % ACROSS) * GX + k) * 4;
      if (have) for (let q = 0; q < 4; q++) R[o + q] = relief[src * g + (j * GX + k) * 4 + q];
      else R[o] = Math.round(255 * (0.5 + 0.5 * (a0 + bu * (k / (GX - 1) - 0.5) + bv * (j / (GY - 1) - 0.5)) / meta.range));
    }
  }
  meta.figs.forEach((f, i) => T.set(f, (figsAt + i) * 4));
  const grid = dataTexture(R, rw, rh, THREE.RGBAFormat, THREE.UnsignedByteType);
  grid.minFilter = grid.magFilter = THREE.LinearFilter;
  return { meta, table: dataTexture(T, TAB_W, rows), grid, figsAt, gridSize: [rw, rh] };
}

// The sheets, finest first: grid points across and up, and which chair.
export const SHEETS = [
  { name: "near", nx: 7, ny: 11, chair: 2 },
  { name: "mid", nx: 5, ny: 7, chair: 1 },
  { name: "flat", nx: 2, ny: 2, chair: 1 },
  { name: "far", nx: 2, ny: 2, chair: 0 },
];

// One sheet as plain arrays, four numbers a vertex: u, v, side, and kind
// (0 body, 1 chair back, 2 chair pan, 3 armrest).
export function sheetOf({ nx, ny, chair }) {
  const V = [], I = [];
  const grid = (cx, cy, kind, side = 0) => {
    const o = V.length / 4;
    for (let j = 0; j < cy; j++) for (let i = 0; i < cx; i++) V.push(i / (cx - 1), j / (cy - 1), side, kind);
    for (let j = 0; j < cy - 1; j++) for (let i = 0; i < cx - 1; i++) {
      const a = o + j * cx + i, b = a + 1, c = a + cx, d = c + 1;
      // Mirrored diagonals, so both sides fold alike.
      if (i < (cx - 1) / 2) I.push(a, b, d, a, d, c); else I.push(a, b, c, b, d, c);
    }
  };
  grid(nx, ny, 0);
  if (chair) grid(chair > 1 ? 4 : 2, 2, 1);
  if (chair > 1) { grid(2, 2, 2); grid(2, 2, 3, -1); grid(2, 2, 3, 1); }
  return { V: new Float32Array(V), I: new Uint16Array(I), tris: I.length / 3 };
}
