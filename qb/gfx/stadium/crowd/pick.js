// Decides each frame which spectators are drawn, and on which sheet: the
// largest on screen get relief, the rest in view stay flat. Works on any
// arrangement of seats.

// Per quality level: the most spectators on the near, mid and flat
// sheets, and the pixels per yard (on a 720-line picture) from which
// each is used.
export const BUDGETS = [
  { most: [350, 2200, 9000], from: [42, 13, 7], soft: 0, blend: 1 },
  { most: [160, 1200, 6000], from: [50, 16, 9], soft: 0.15, blend: 1 },
  { most: [0, 500, 3000], from: [1e4, 22, 12], soft: 0.3, blend: 0 },
];
export const MOST = [0, 1].map((l) => Math.max(...BUDGETS.map((b) => b.most[l])));
export const NEVER = 1e4;

const CELL = 8, BINS = 128, BIN0 = 1, PER = 16; // histogram of log2 size
const binOf = (s) => { const b = Math.floor((Math.log2(s) - BIN0) * PER); return b < 0 ? 0 : b >= BINS ? BINS - 1 : b; };
const sizeOf = (b) => 2 ** (b / PER + BIN0);

// The order that keeps neighbors together, and the runs it makes.
export function arrange(pos, n) {
  const key = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const x = Math.floor(pos[i * 4] / CELL) + 512, y = Math.floor(pos[i * 4 + 1] / CELL) + 512, z = Math.floor(pos[i * 4 + 2] / (CELL * 1.5)) + 16;
    key[i] = (z * 2048 + x) * 2048 + y;
  }
  const order = new Uint32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;
  order.sort((a, b) => key[a] - key[b] || a - b);
  const chunks = [];
  for (let s = 0; s < n;) {
    let e = s, x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (; e < n && key[order[e]] === key[order[s]]; e++) {
      const o = order[e] * 4, x = pos[o], y = pos[o + 1], z = pos[o + 2];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    chunks.push({ s, e, x: (x0 + x1) / 2, y: (y0 + y1) / 2, z: (z0 + z1) / 2 + 1, r: Math.hypot(x1 - x0, y1 - y0, z1 - z0 + 2) / 2 + 1.5, d: 0 });
    s = e;
  }
  return { order, chunks };
}

// pos: xyz per spectator in arranged order. kind: 0 empty chair, 1 seated
// spectator, 2 spectator with no chair.
export function createSelector(pos, chunks, kind) {
  const n = kind.length;
  const lists = [MOST[0], MOST[1], n, n].map((m) => new Float32Array(Math.max(1, m)));
  const counts = [0, 0, 0, 0], from = [NEVER, NEVER, NEVER];
  const size = new Float32Array(n), hist = new Int32Array(BINS), planes = new Float32Array(24), seen = [], last = new Float32Array(16);
  let budget = BUDGETS[0], stale = true;

  // Before any camera is known, everyone is drawn flat.
  const all = () => {
    counts.fill(0);
    for (let i = 0; i < n; i++) { const l = kind[i] === 0 ? 2 : 3; lists[l][counts[l]++] = i; }
    from.fill(NEVER); stale = true;
  };
  all();

  const inside = (x, y, z, r) => {
    for (let i = 0; i < 24; i += 4) if (planes[i] * x + planes[i + 1] * y + planes[i + 2] * z + planes[i + 3] < -r) return false;
    return true;
  };

  // m: projection * view, column-major. eye: [x, y, z]. k: pixels per yard at one yard.
  function select(m, eye, k, force = false) {
    if (!force && !stale) {
      let d = 0;
      for (let i = 0; i < 12; i++) d = Math.max(d, Math.abs(m[i] - last[i]));
      if (d < 0.006 && Math.abs(m[12] - last[12]) + Math.abs(m[13] - last[13]) + Math.abs(m[15] - last[15]) < 0.3) return false;
    }
    last.set(m); stale = false;
    for (let i = 0; i < 6; i++) {
      const r = i >> 1, sg = i & 1 ? -1 : 1;
      const a = m[3] + sg * m[r], b = m[7] + sg * m[4 + r], c = m[11] + sg * m[8 + r], d = m[15] + sg * m[12 + r], l = Math.hypot(a, b, c) || 1;
      planes[i * 4] = a / l; planes[i * 4 + 1] = b / l; planes[i * 4 + 2] = c / l; planes[i * 4 + 3] = d / l;
    }
    seen.length = 0; hist.fill(0);
    for (const c of chunks) {
      if (!inside(c.x, c.y, c.z, c.r + 1.5)) continue;
      c.d = Math.hypot(c.x - eye[0], c.y - eye[1], c.z - eye[2]);
      seen.push(c);
      for (let i = c.s; i < c.e; i++) {
        const s = k / Math.max(m[3] * pos[i * 3] + m[7] * pos[i * 3 + 1] + m[11] * (pos[i * 3 + 2] + 1) + m[15], 0.5);
        size[i] = s;
        hist[binOf(s)]++;
      }
    }
    // Raise each threshold until its sheet fits. What the finest leaves
    // unused passes on to the next.
    let b = BINS - 1, spare = 0, above = NEVER;
    for (let l = 0; l < 3; l++) {
      if (!budget.most[l]) { from[l] = NEVER; continue; }
      const cap = l < 2 ? Math.min(MOST[l], budget.most[l] + spare) : budget.most[l];
      let t = budget.from[l], used = 0;
      while (b >= 0 && sizeOf(b) >= t && used + hist[b] <= cap) { used += hist[b]; b--; }
      if (b >= 0 && sizeOf(b) >= t) t = sizeOf(b + 1);
      from[l] = above = Math.min(t, above);
      spare = l === 0 ? (cap - used) * 3 : 0;
    }
    // Nearest first, so what is hidden is not shaded.
    seen.sort((p, q) => p.d - q.d);
    counts.fill(0);
    for (const c of seen) {
      for (let i = c.s; i < c.e; i++) {
        const s = size[i];
        let l = s >= from[0] ? 0 : s >= from[1] ? 1 : s >= from[2] ? 2 : 3;
        if (kind[i] === 0 && l > 0) l = 2;
        else if (kind[i] === 2 && l === 2) l = 3;
        if (l < 2 && counts[l] >= MOST[l]) l = kind[i] === 2 ? 3 : 2;
        lists[l][counts[l]++] = i;
      }
    }
    return true;
  }

  return {
    lists, counts, from, select, all,
    get budget() { return budget; },
    force(b) { budget = b; stale = true; },
    quality(level) { const b = BUDGETS[Math.max(0, Math.min(BUDGETS.length - 1, level | 0))]; if (b !== budget) { budget = b; stale = true; } return budget; },
  };
}
