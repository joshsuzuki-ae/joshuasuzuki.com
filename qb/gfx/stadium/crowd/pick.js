// Decides each frame which spectators are drawn, and on which sheet: the
// largest on screen get relief, the rest in view stay flat. Works on any
// arrangement of seats.

// Per quality level: the most spectators on the near, mid and flat
// sheets, and the pixels per yard (on a 720-line picture) from which
// each is used.
export const BUDGETS = [
  { most: [200, 1500, 6000], from: [46, 13, 7], soft: 0, blend: 1, cast: 1, tris: 109000 },
  { most: [80, 650, 4500], from: [54, 16, 9], soft: 0.15, blend: 1, cast: 1, tris: 70000 },
  { most: [0, 300, 2500], from: [1e4, 22, 12], soft: 0.3, blend: 0, cast: 0, tris: 40000 },
];
// Triangles one spectator costs on each sheet, thrown shade included.
export const COST = [134, 52, 4, 2];
export const MOST = [0, 1].map((l) => Math.max(...BUDGETS.map((b) => b.most[l])));
export const NEVER = 1e4;

const RUN = 4, CELL = 8, BINS = 160, BIN0 = 1, PER = 16; // histogram of log2 size
const sizeOf = (b) => 2 ** (b / PER + BIN0);
// log2 read off a float's bits.
const f32 = new Float32Array(1), i32 = new Int32Array(f32.buffer);
const SHIFT = 19, OFF = (127 + BIN0) * PER; // 23 - log2(PER)

// The order that keeps neighbors together, and the runs it makes.
export function arrange(pos, n, stride = 4) {
  const cell = new Int32Array(n), ids = new Map(), sizes = [], keys = [];
  let lastKey = -1, lastId = 0;
  for (let i = 0; i < n; i++) {
    const o = i * stride;
    const x = (Math.floor(pos[o] / CELL) + 512) & 1023, y = (Math.floor(pos[o + 1] / CELL) + 512) & 1023, z = (Math.floor(pos[o + 2] / (CELL * 1.5)) + 16) & 1023;
    const key = (z * 1024 + x) * 1024 + y;
    if (key !== lastKey) {
      let id = ids.get(key);
      if (id === undefined) { id = keys.length; ids.set(key, id); keys.push(key); sizes.push(0); }
      lastKey = key; lastId = id;
    }
    cell[i] = lastId; sizes[lastId]++;
  }
  // Keys hold 30 bits; the id rides below them.
  const packed = new Float64Array(keys.length), rank = new Uint32Array(keys.length);
  for (let i = 0; i < keys.length; i++) packed[i] = keys[i] * 1048576 + i;
  packed.sort();
  for (let i = 0; i < keys.length; i++) rank[i] = packed[i] % 1048576;
  const start = new Int32Array(keys.length), fill = new Int32Array(keys.length);
  for (let r = 0, s = 0; r < rank.length; r++) { start[rank[r]] = fill[rank[r]] = s; s += sizes[rank[r]]; }
  const order = new Uint32Array(n);
  for (let i = 0; i < n; i++) order[fill[cell[i]]++] = i;
  const chunks = [];
  for (let r = 0; r < rank.length; r++) {
    const s = start[rank[r]], e = s + sizes[rank[r]];
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let j = s; j < e; j++) {
      const o = order[j] * stride, x = pos[o], y = pos[o + 1], z = pos[o + 2];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    chunks.push({ s, e, x: (x0 + x1) / 2, y: (y0 + y1) / 2, z: (z0 + z1) / 2 + 1, r: Math.hypot(x1 - x0, y1 - y0, z1 - z0 + 2) / 2 + 1.5 });
  }
  return { order, chunks };
}

// pos: xyz per spectator in arranged order. kind: 0 empty chair, 1 seated
// spectator, 2 spectator with no chair.
export function createSelector(pos, chunks, kind) {
  const n = kind.length;
  const lists = [MOST[0], MOST[1], n, n].map((m) => new Float32Array(Math.max(1, m)));
  const counts = [0, 0, 0, 0], from = [NEVER, NEVER, NEVER];
  const bin = new Uint8Array(n), hist = new Int32Array(BINS), planes = new Float64Array(24), last = new Float64Array(16);
  const cut = [0, 0, 0], low = [0, 0, 0];
  const NC = chunks.length, box = new Float32Array(NC * 4), span = new Int32Array(NC * 2), top = new Int16Array(NC);
  const chairs = new Uint8Array(NC);
  chunks.forEach((c, q) => {
    box.set([c.x, c.y, c.z, c.r], q * 4); span[q * 2] = c.s; span[q * 2 + 1] = c.e;
    for (let i = c.s; i < c.e; i++) if (kind[i] === 0) { chairs[q] = 1; break; }
  });
  // Chunks in view, kept in buckets by distance.
  const FAR = 64, heads = new Int32Array(FAR), link = new Int32Array(NC);
  let budget = BUDGETS[0], stale = true;

  // Before any camera is known, everyone is drawn flat.
  const all = () => {
    counts.fill(0);
    for (let i = 0; i < n; i++) { const l = kind[i] === 0 ? 2 : 3; lists[l][counts[l]++] = i; }
    from.fill(NEVER); stale = true;
  };
  all();

  const binOf = (s) => { f32[0] = s; const b = (i32[0] >> SHIFT) - OFF; return b < 0 ? 0 : b >= BINS ? BINS - 1 : b; };

  // m: projection * view, column-major. eye: [x, y, z]. k: pixels per yard at one yard.
  function select(m, eye, k, force = false) {
    if (!force && !stale) {
      let d = 0;
      for (let i = 0; i < 12; i++) { const v = Math.abs(m[i] - last[i]); if (v > d) d = v; }
      if (d < 0.015 && Math.abs(m[12] - last[12]) + Math.abs(m[13] - last[13]) + Math.abs(m[15] - last[15]) < 0.6) return false;
    }
    last.set(m); stale = false;
    for (let i = 0; i < 6; i++) {
      const r = i >> 1, sg = i & 1 ? -1 : 1;
      const a = m[3] + sg * m[r], b = m[7] + sg * m[4 + r], c = m[11] + sg * m[8 + r], d = m[15] + sg * m[12 + r], l = Math.hypot(a, b, c) || 1;
      planes[i * 4] = a / l; planes[i * 4 + 1] = b / l; planes[i * 4 + 2] = c / l; planes[i * 4 + 3] = d / l;
    }
    let floor = BINS;
    for (let l = 0; l < 3; l++) {
      let t = binOf(budget.from[l]);
      if (sizeOf(t) < budget.from[l]) t++;
      low[l] = budget.most[l] ? t : BINS;
      if (low[l] < floor) floor = low[l];
    }
    // Beyond this depth no one is large enough for more than the far sheet.
    const reach = floor < BINS ? k / sizeOf(floor) : 0;
    hist.fill(0); heads.fill(-1);
    const m3 = m[3], m7 = m[7], m11 = m[11], m15 = m[15] + m[11], ex = eye[0], ey = eye[1], ez = eye[2];
    let total = 0;
    for (let q = 0, o4 = 0; q < NC; q++, o4 += 4) {
      const x = box[o4], y = box[o4 + 1], z = box[o4 + 2], r = box[o4 + 3], lim = -(r + 3);
      let out = false;
      for (let i = 0; i < 24; i += 4) if (planes[i] * x + planes[i + 1] * y + planes[i + 2] * z + planes[i + 3] < lim) { out = true; break; }
      if (out) continue;
      const s = span[q * 2], e = span[q * 2 + 1];
      total += e - s;
      const dx = x - ex, dy = y - ey, dz = z - ez, slot = Math.min(FAR - 1, (Math.sqrt(dx * dx + dy * dy + dz * dz) * 0.3) | 0);
      link[q] = heads[slot]; heads[slot] = q;
      if (m3 * x + m7 * y + m11 * z + m[15] - r > reach) { top[q] = -1; continue; }
      let hi = 0;
      // A few neighbors share one measure.
      for (let i = s; i < e; i += RUN) {
        const c = e - i < RUN ? e - i : RUN, o = (i + (c >> 1)) * 3;
        const w = m3 * pos[o] + m7 * pos[o + 1] + m11 * pos[o + 2] + m15;
        f32[0] = k / (w > 0.5 ? w : 0.5);
        let b = (i32[0] >> SHIFT) - OFF;
        b = b < 0 ? 0 : b >= BINS ? BINS - 1 : b;
        bin[i] = b; hist[b] += c;
        if (b > hi) hi = b;
      }
      top[q] = hi;
    }
    // Raise each threshold until its sheet fits. What the finest leaves
    // unused passes on to the next, and all of them share one budget of
    // triangles.
    let b = BINS - 1, spare = 0, room = budget.tris - total * (COST[3] + 0.2);
    for (let l = 0; l < 3; l++) {
      if (!budget.most[l]) { from[l] = NEVER; cut[l] = BINS; continue; }
      const extra = COST[l] - COST[3];
      let cap = l < 2 ? Math.min(MOST[l], budget.most[l] + spare) : budget.most[l];
      cap = Math.min(cap, Math.max(0, Math.floor(room / extra)));
      const t = low[l];
      let used = 0;
      while (b >= t && used + hist[b] <= cap) { used += hist[b]; b--; }
      cut[l] = b >= t ? b + 1 : t;
      from[l] = sizeOf(cut[l]);
      room -= used * extra;
      spare = l === 0 ? Math.max(0, cap - used) * 2 : 0;
    }
    // Nearest first, so what is hidden is not shaded.
    const c0 = cut[0], c1 = cut[1], c2 = cut[2], L0 = lists[0], L1 = lists[1], L2 = lists[2], L3 = lists[3];
    let n0 = 0, n1 = 0, n2 = 0, n3 = 0;
    for (let slot = 0; slot < FAR; slot++) for (let q = heads[slot]; q >= 0; q = link[q]) {
      const s0 = span[q * 2], e = span[q * 2 + 1];
      if (top[q] < c2) {
        if (chairs[q]) { for (let i = s0; i < e; i++) if (kind[i] === 0) L2[n2++] = i; else L3[n3++] = i; }
        else for (let i = s0; i < e; i++) L3[n3++] = i;
        continue;
      }
      for (let j = s0; j < e; j += RUN) {
        const s = bin[j], end = j + RUN < e ? j + RUN : e;
        if (s >= c0) { for (let i = j; i < end; i++) L0[n0++] = i; continue; }
        const l = s >= c1 ? 1 : s >= c2 ? 2 : 3;
        for (let i = j; i < end; i++) {
          const kd = kind[i];
          if (kd === 0) L2[n2++] = i;
          else if (l === 1) L1[n1++] = i;
          else if (l === 2 && kd === 1) L2[n2++] = i;
          else L3[n3++] = i;
        }
      }
    }
    counts[0] = n0; counts[1] = n1; counts[2] = n2; counts[3] = n3;
    return true;
  }

  return {
    lists, counts, from, select, all,
    get budget() { return budget; },
    quality(level) { const b = BUDGETS[Math.max(0, Math.min(BUDGETS.length - 1, level | 0))]; if (b !== budget) { budget = b; stale = true; } return budget; },
  };
}
