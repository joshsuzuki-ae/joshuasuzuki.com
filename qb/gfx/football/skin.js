// The skin of the football, made in code: pebbled leather on four panels,
// sunken seams and the lacing. Returns plain RGBA arrays, so
// it needs no canvas and no document.
import { profile, LACES, laceAt, laceReach, SHELL_V } from "./shape.js";

const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
function dice(seed) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0), s / 4294967296);
}

// A tiling patch of pebbles, `cells` across.
function pebbles(size, cells, seed) {
  const rnd = dice(seed);
  const pts = new Float32Array(cells * cells * 3);
  for (let i = 0; i < cells * cells; i++) {
    pts[i * 3] = 0.2 + rnd() * 0.6;
    pts[i * 3 + 1] = 0.2 + rnd() * 0.6;
    pts[i * 3 + 2] = 0.75 + rnd() * 0.25;
  }
  const out = new Float32Array(size * size);
  const k = cells / size;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const fx = x * k;
      const fy = y * k;
      const cx = Math.floor(fx);
      const cy = Math.floor(fy);
      let d1 = 9;
      let d2 = 9;
      let tall = 1;
      for (let j = -1; j <= 1; j++)
        for (let i = -1; i <= 1; i++) {
          const c = (((cy + j + cells) % cells) * cells + ((cx + i + cells) % cells)) * 3;
          const dx = cx + i + pts[c] - fx;
          const dy = cy + j + pts[c + 1] - fy;
          const d = dx * dx + dy * dy;
          if (d < d1) {
            d2 = d1;
            d1 = d;
            tall = pts[c + 2];
          } else if (d < d2) d2 = d;
        }
      const edge = Math.sqrt(d2) - Math.sqrt(d1);
      const dome = 1 - Math.min(1, d1 * 1.8);
      out[y * size + x] = smooth(0.02, 0.45, edge) * (0.55 + 0.45 * dome) * tall;
    }
  return out;
}

// Tiling value noise.
function mottle(size, cells, seed) {
  const rnd = dice(seed);
  const g = Float32Array.from({ length: cells * cells }, rnd);
  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const fy = (y / size) * cells;
    const cy = Math.floor(fy);
    const ty = smooth(0, 1, fy - cy);
    for (let x = 0; x < size; x++) {
      const fx = (x / size) * cells;
      const cx = Math.floor(fx);
      const tx = smooth(0, 1, fx - cx);
      const x1 = (cx + 1) % cells;
      const r0 = cy * cells;
      const r1 = ((cy + 1) % cells) * cells;
      const a = g[r0 + cx] + (g[r0 + x1] - g[r0 + cx]) * tx;
      const b = g[r1 + cx] + (g[r1 + x1] - g[r1 + cx]) * tx;
      out[y * size + x] = a + (b - a) * ty;
    }
  }
  return out;
}

export const LEATHER = [128, 62, 32];
export const LACE_COLOR = [244, 240, 230];

// opts.stripes: paint college stripes on the two panels beside the laces.
// The laces are painted on the shell too, to stand in for the raised ones
// when spin blurs those away.
export function makeSkin({ width = 1024, height = 512, stripes = false, leather = LEATHER, laces = LACE_COLOR } = {}) {
  const W = width;
  const H = height;
  const color = new Uint8Array(W * H * 4);
  const normal = new Uint8Array(W * H * 4);
  const rough = new Uint8Array(W * H * 4);
  const bump = new Float32Array(W * H);
  const T = 128;
  const grain = pebbles(T, 16, 7);
  const low = mottle(T, 6, 11);
  const mid = mottle(T, 16, 23);
  const top = Math.floor(H * (SHELL_V[1] + 0.018));
  const TAU = Math.PI * 2;
  // Each panel was cut from a different part of the hide (paired across,
  // so the ball looks the same end for end).
  const tone = [1.04, 0.94, 0.94, 1.04];
  const reach = Array.from({ length: LACES.count }, (_, i) => laceReach(i));
  const pitch = (LACES.half * 2) / LACES.count;
  const px = 1 / ((SHELL_V[1] - SHELL_V[0]) * H);
  for (let j = 0; j < top; j++) {
    const v = clamp(((j + 0.5) / H - SHELL_V[0]) / (SHELL_V[1] - SHELL_V[0]));
    const y = v - 0.5;
    const r = Math.max(0.004, profile(y));
    const round = r * TAU;
    const tip = smooth(0.36, 0.47, Math.abs(y));
    const gy = ((j * 0.75) | 0) & (T - 1);
    const laceRow = Math.abs(y) < LACES.half + 0.05;
    const stripeRow = stripes ? smooth(0.258, 0.263, Math.abs(y)) - smooth(0.312, 0.317, Math.abs(y)) : 0;
    const li = clamp(Math.floor((y + LACES.half) / pitch), 0, LACES.count - 1);
    const dyLace = y - laceAt(li);
    for (let i = 0; i < W; i++) {
      // Angle from the laced seam, as a share of a turn in [-0.5, 0.5).
      const u = (i + 0.5) / W - 0.5;
      const s = u * round;
      const q = u * 4;
      const seam = Math.abs(q - Math.round(q)) * 0.25 * round;
      const panel = Math.floor(q + 4) & 3;
      // Grain keeps its size on the leather until the panels narrow.
      const gx = (u * 600 * (0.35 + 0.65 * Math.min(1, r / 0.27)) + 4096) | 0;
      const g0 = grain[gy * T + (gx & (T - 1))];
      const g = g0 + (0.6 - g0) * tip;
      const m = low[(((j >> 2) & (T - 1)) * T) + ((i >> 3) & (T - 1))] * 0.65 + mid[(((j >> 1) & (T - 1)) * T) + ((i >> 2) & (T - 1))] * 0.35;
      const cut = 1 - smooth(0.0015, 0.006, seam);
      const lip = 1 - smooth(0.005, 0.028, seam);
      let h = g * 0.55 + (1 - lip) * 0.9 - cut * 0.8;
      let shade = (0.8 + 0.3 * g) * (0.9 + 0.2 * m) * tone[panel] * (1 - 0.2 * lip) * (1 - 0.6 * cut) * (1 + 0.06 * tip);
      let cr = leather[0] * shade;
      let cg = leather[1] * shade;
      let cb = leather[2] * shade;
      let ro = 0.6 - 0.14 * g + 0.12 * lip - 0.08 * tip + (m - 0.5) * 0.1;
      if (stripeRow > 0 && Math.abs(u) < 0.25) {
        const k = stripeRow * (1 - cut);
        const sh = 0.86 + 0.16 * g;
        cr += (228 * sh - cr) * k;
        cg += (224 * sh - cg) * k;
        cb += (214 * sh - cb) * k;
      }
      if (laceRow && Math.abs(s) < LACES.across + 0.03) {
        const as = Math.abs(s);
        const inside = Math.abs(y) <= LACES.half;
        const reachI = reach[li];
        // Rounded ends where each stitch dives into the leather.
        const endK = Math.max(0, as - (reachI - LACES.thick));
        const dCross = inside ? Math.hypot(endK, dyLace) - LACES.thick : 1;
        const dSpine = Math.hypot(s * 0.95, Math.max(0, Math.abs(y) - LACES.half - 0.012)) - LACES.spine;
        const d = Math.min(dCross, dSpine);
        const slot = (1 - smooth(LACES.spine, LACES.spine + 0.012, as)) * (1 - smooth(LACES.half + 0.01, LACES.half + 0.04, Math.abs(y)));
        const ao = 1 - 0.45 * (1 - smooth(0, 0.012, d)) - 0.35 * slot;
        cr *= ao;
        cg *= ao;
        cb *= ao;
        h -= slot * 0.6;
        const k = 1 - smooth(-px, px, d);
        if (k > 0) {
          const sh = dCross <= dSpine ? 1 - 0.25 * clamp((dyLace / LACES.thick) ** 2) : 0.86;
          cr += (laces[0] * sh - cr) * k;
          cg += (laces[1] * sh - cg) * k;
          cb += (laces[2] * sh - cb) * k;
          ro += (0.78 - ro) * k;
          h += 1.6 * k;
        }
      }
      const o = j * W + i;
      bump[o] = h;
      const c = o * 4;
      color[c] = clamp(cr, 0, 255);
      color[c + 1] = clamp(cg, 0, 255);
      color[c + 2] = clamp(cb, 0, 255);
      color[c + 3] = 255;
      rough[c] = 255;
      rough[c + 1] = clamp(ro, 0.05, 1) * 255;
      rough[c + 2] = 0;
      rough[c + 3] = 255;
    }
  }
  const strength = 1.15 * (W / 1024);
  for (let j = 0; j < top; j++) {
    const up = (j < top - 1 ? j + 1 : j) * W;
    const dn = (j > 0 ? j - 1 : j) * W;
    for (let i = 0; i < W; i++) {
      const dx = (bump[j * W + ((i + 1) % W)] - bump[j * W + ((i + W - 1) % W)]) * strength;
      const dy = (bump[up + i] - bump[dn + i]) * strength;
      const n = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      const c = (j * W + i) * 4;
      normal[c] = 127.5 - dx * n * 127.5;
      normal[c + 1] = 127.5 - dy * n * 127.5;
      normal[c + 2] = 127.5 + n * 127.5;
      normal[c + 3] = 255;
    }
  }
  // The strip for the raised laces.
  for (let j = top; j < H; j++)
    for (let i = 0; i < W; i++) {
      const c = (j * W + i) * 4;
      color[c] = laces[0];
      color[c + 1] = laces[1];
      color[c + 2] = laces[2];
      color[c + 3] = 255;
      normal[c] = normal[c + 1] = 128;
      normal[c + 2] = normal[c + 3] = 255;
      rough[c] = rough[c + 3] = 255;
      rough[c + 1] = 190;
      rough[c + 2] = 0;
    }
  return { width: W, height: H, color, normal, rough };
}
