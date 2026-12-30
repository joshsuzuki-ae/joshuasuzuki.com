// The helmet frame worked out once as pixels: the shade inside the opening,
// the facemask bar, the shell and the rim, each softened as a Gaussian blur
// would soften it. The frame is the same on both sides, so only its left
// half is worked out and the right half mirrors it. Runs under Node.

// Pixels along the short side. The tightest softening spans about three.
export const FRAME_PIXELS = 320;

const [DR, DG, DB] = [5, 6, 8];
const BAR = [7, 8, 11];
const GLINT = [169, 185, 208];
const RIM_HI = [143, 163, 192];
const RIM_LO = [169, 186, 210];
const FADE = [[0, 1], [0.14, 0.9], [0.3, 0.3], [0.42, 0]];

// The cubic curves of a path made of one M and some C commands.
function curves(d) {
  const n = d.match(/-?\d*\.?\d+/g).map(Number);
  const out = [];
  for (let i = 2; i + 5 < n.length; i += 6) out.push(n.slice(i - 2, i + 6));
  return out;
}

function flatten(list, steps, t1 = 1) {
  const pts = new Float64Array((list.length * steps + 1) * 2);
  pts[0] = list[0][0];
  pts[1] = list[0][1];
  let o = 2;
  for (const c of list) {
    for (let i = 1; i <= steps; i++) {
      const t = (i / steps) * t1, s = 1 - t;
      const a = s * s * s, b = 3 * s * s * t, e = 3 * s * t * t, g = t * t * t;
      pts[o++] = a * c[0] + b * c[2] + e * c[4] + g * c[6];
      pts[o++] = a * c[1] + b * c[3] + e * c[5] + g * c[7];
    }
  }
  return pts;
}

// Share of a Gaussian below x (Abramowitz and Stegun 7.1.26).
function cdf(x) {
  const z = Math.abs(x) * Math.SQRT1_2;
  const t = 1 / (1 + 0.3275911 * z);
  const e = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z);
  return x < 0 ? 0.5 - e / 2 : 0.5 + e / 2;
}
const band = (d, half, sigma) => cdf((half - d) / sigma) - cdf((-half - d) / sigma);

// ------------------------------------------------------------------ soft layers

// A grid over the left half with `pad` cells beyond its three outer edges.
function grid(s, sigma, per) {
  const cell = sigma / per;
  const inner = Math.max(8, Math.round(s.W / 2 / cell));
  const tall = Math.max(8, Math.round(s.H / cell));
  const pad = Math.ceil(per * 3);
  return { cols: inner + pad, rows: tall + 2 * pad, pad, sx: s.W / 2 / inner, sy: s.H / tall };
}

// Distance from each cell to the line, up to `reach`.
function distances(g, pts, reach) {
  const { cols, rows, pad, sx, sy } = g;
  const out = new Float32Array(cols * rows).fill(reach * reach);
  for (let k = 0; k + 3 < pts.length; k += 2) {
    const ax = pts[k], ay = pts[k + 1], bx = pts[k + 2], by = pts[k + 3];
    const ex = bx - ax, ey = by - ay;
    const inv = 1 / (ex * ex + ey * ey || 1);
    const i0 = Math.max(0, Math.floor((Math.min(ax, bx) - reach) / sx) + pad);
    const i1 = Math.min(cols - 1, Math.ceil((Math.max(ax, bx) + reach) / sx) + pad);
    const j0 = Math.max(0, Math.floor((Math.min(ay, by) - reach) / sy) + pad);
    const j1 = Math.min(rows - 1, Math.ceil((Math.max(ay, by) + reach) / sy) + pad);
    for (let j = j0; j <= j1; j++) {
      const py = (j - pad + 0.5) * sy - ay;
      let o = j * cols + i0;
      for (let i = i0; i <= i1; i++, o++) {
        const px = (i - pad + 0.5) * sx - ax;
        let t = (px * ex + py * ey) * inv;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const dx = px - ex * t, dy = py - ey * t;
        const d = dx * dx + dy * dy;
        if (d < out[o]) out[o] = d;
      }
    }
  }
  for (let o = 0; o < out.length; o++) out[o] = Math.sqrt(out[o]);
  return out;
}

// Where the left half of the opening crosses each row; right of it is inside.
function crossings(g, pts) {
  const at = new Float64Array(g.rows).fill(Infinity);
  for (let k = 0; k + 3 < pts.length; k += 2) {
    const ax = pts[k], ay = pts[k + 1], bx = pts[k + 2], by = pts[k + 3];
    if (ay === by) continue;
    const lo = Math.min(ay, by), hi = Math.max(ay, by);
    for (let j = Math.max(0, Math.ceil(lo / g.sy - 0.5) + g.pad); j < g.rows; j++) {
      const y = (j - g.pad + 0.5) * g.sy;
      if (y >= hi) break;
      at[j] = Math.min(at[j], ax + ((bx - ax) * (y - ay)) / (by - ay));
    }
  }
  return at;
}

const cover = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

// A layer reaching `half` units in from the line, and either `half` out
// (a stroke) or everywhere out (the shell), softened by `sigma`.
function* softLayer(s, pts, half, stroke, weight, sigma) {
  const g = grid(s, sigma, 3.5);
  const v = distances(g, pts, half + g.sx);
  const at = crossings(g, pts);
  for (let j = 0, o = 0; j < g.rows; j++) {
    for (let i = 0; i < g.cols; i++, o++) {
      const inside = (i - g.pad + 0.5) * g.sx > at[j];
      const d = stroke || inside ? v[o] : -v[o];
      v[o] = weight * cover(0.5 + (half - d) / g.sx);
    }
  }
  yield;
  return { g, v: yield* blur(g, v, sigma) };
}

// One running box filter along a line, with fractional ends so that three
// of them in a row have the variance asked for.
function boxPass(line, tmp, n, r, edge) {
  const norm = 1 / (2 * r + 1 + 2 * edge);
  const last = n - 1, first = line[0], end = line[last];
  let sum = first * r;
  for (let k = 0; k <= r; k++) sum += line[k < n ? k : last];
  for (let i = 0; i < n; i++) {
    const lo = i - r - 1, hi = i + r + 1;
    const before = lo < 0 ? first : line[lo];
    const after = hi > last ? end : line[hi];
    tmp[i] = (sum + edge * (before + after)) * norm;
    sum += after - (lo + 1 < 0 ? first : line[lo + 1]);
  }
}

function soften(line, tmp, n, sigma) {
  const each = (sigma * sigma) / 3;
  const r = Math.max(0, Math.floor((Math.sqrt(12 * each + 1) - 1) / 2));
  const edge = ((2 * r + 1) * (each - (r * (r + 1)) / 3)) / (2 * ((r + 1) * (r + 1) - each));
  boxPass(line, tmp, n, r, edge);
  boxPass(tmp, line, n, r, edge);
  boxPass(line, tmp, n, r, edge);
}

function* blur(g, v, sigma) {
  const { cols, rows } = g;
  const ext = g.pad;
  const size = Math.max(cols + ext, rows);
  const line = new Float32Array(size), tmp = new Float32Array(size);
  for (let j = 0; j < rows; j++) {
    if (j % 48 === 47) yield;
    const o = j * cols;
    for (let i = 0; i < cols; i++) line[i] = v[o + i];
    for (let i = 0; i < ext; i++) line[cols + i] = v[o + Math.max(0, cols - 1 - i)];
    soften(line, tmp, cols + ext, sigma / g.sx);
    for (let i = 0; i < cols; i++) v[o + i] = tmp[i];
  }
  yield;
  for (let i = 0; i < cols; i++) {
    if (i % 48 === 47) yield;
    for (let j = 0; j < rows; j++) line[j] = v[j * cols + i];
    soften(line, tmp, rows, sigma / g.sy);
    for (let j = 0; j < rows; j++) v[j * cols + i] = tmp[j];
  }
  return v;
}

// Reads a coarse layer along one row of the fine grid.
function sampler({ g, v }, cols, sx) {
  const ci = new Int32Array(cols), cf = new Float32Array(cols);
  for (let i = 0; i < cols; i++) {
    const p = ((i + 0.5) * sx) / g.sx - 0.5 + g.pad;
    ci[i] = Math.min(g.cols - 2, p | 0);
    cf[i] = Math.min(1, p - ci[i]);
  }
  const mixed = new Float32Array(g.cols), out = new Float32Array(cols);
  return (y) => {
    const p = y / g.sy - 0.5 + g.pad;
    const r = p | 0, fy = p - r;
    const a = r * g.cols, b = a + g.cols;
    for (let c = 0; c < g.cols; c++) mixed[c] = v[a + c] + (v[b + c] - v[a + c]) * fy;
    for (let i = 0; i < cols; i++) {
      const c = ci[i];
      out[i] = mixed[c] + (mixed[c + 1] - mixed[c]) * cf[i];
    }
    return out;
  };
}

// ------------------------------------------------------------------ the picture

function fade(t) {
  for (let i = 1; i < FADE.length; i++) {
    if (t <= FADE[i][0]) {
      const [a, va] = FADE[i - 1], [b, vb] = FADE[i];
      return va + ((vb - va) * (t - a)) / (b - a);
    }
  }
  return 0;
}

const LITTLE = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;
const pack = (r, g, b, a) => (LITTLE ? (a << 24) | (b << 16) | (g << 8) | r : (r << 24) | (g << 16) | (b << 8) | a);
const DARK_WORD = pack(DR, DG, DB, 0);
const alphaWord = (a) => (LITTLE ? DARK_WORD | (a << 24) : DARK_WORD | a);

// The facemask: a dark bar under a thin glint, softened together. Across
// the bar it has one profile, read off each column it shows in.
function barLayer(s, cols, rows, sx, sy, sigma) {
  const { u } = s;
  const reach = 17 * u + 3.2 * sigma;
  const per = 4 / sy;
  const N = Math.ceil(2 * reach * per);
  const table = new Float32Array((N + 2) * 4);
  for (let q = 0; q <= N; q++) {
    const d = q / per - reach;
    const ga = 0.3 * band(d + 12 * u, 3.5 * u, sigma);
    const ba = 0.7 * band(d, 17 * u, sigma) * (1 - ga);
    for (let c = 0; c < 3; c++) table[q * 4 + c] = GLINT[c] * ga + BAR[c] * ba;
    table[q * 4 + 3] = ga + ba;
  }
  const pts = flatten(curves(s.bar), 48, 0.5);
  let wide = 0;
  while (wide < cols && fade((wide + 0.5) / (2 * cols)) > 0) wide++;
  const at = new Float32Array(wide), step = new Float32Array(wide), mask = new Float32Array(wide);
  let lo = rows, hi = -1;
  for (let i = 0, seg = 0; i < wide; i++) {
    const x = (i + 0.5) * sx;
    while (seg + 5 < pts.length && pts[seg + 2] < x) seg += 2;
    const dx = pts[seg + 2] - pts[seg], dy = pts[seg + 3] - pts[seg + 1];
    const y = pts[seg + 1] + (dy * (x - pts[seg])) / dx;
    const cos = dx / Math.sqrt(dx * dx + dy * dy);
    at[i] = ((0.5 * sy - y) * cos + reach) * per;
    step[i] = sy * cos * per;
    mask[i] = fade((i + 0.5) / (2 * cols));
    lo = Math.min(lo, Math.floor((y - reach / cos) / sy));
    hi = Math.max(hi, Math.ceil((y + reach / cos) / sy));
  }
  return { table, N, wide, at, step, mask, lo: Math.max(0, lo), hi: Math.min(rows - 1, hi) };
}

// The rim's strength by distance from its line, which sits a little inside
// the opening. `from` and `to` bound the columns it touches in each row.
function* rimLayer(s, left, cols, rows, sx, sy, sigma) {
  const { W, H, u } = s;
  const tx = Math.round(W * 0.06) / 10, ty = Math.round(H * 0.04) / 10;
  const reach = 4 * u + 3.2 * sigma, lim = reach * reach;
  const N = 256, k = N / lim;
  const table = new Float32Array(N + 1);
  for (let q = 0; q < N; q++) table[q] = band(Math.sqrt((q + 0.5) / k), 4 * u, sigma);
  const v = new Float32Array(cols * rows);
  const from = new Int32Array(rows).fill(cols), to = new Int32Array(rows).fill(-1);
  let ax = tx + left[0] * 0.988, ay = ty + left[1] * 0.986;
  for (let q = 2; q < left.length; q += 2) {
    if (q % 16 === 0) yield;
    const bx = tx + left[q] * 0.988, by = ty + left[q + 1] * 0.986;
    const ex = bx - ax, ey = by - ay;
    const inv = 1 / (ex * ex + ey * ey || 1);
    const i0 = Math.max(0, Math.floor((Math.min(ax, bx) - reach) / sx));
    const i1 = Math.min(cols - 1, Math.floor((Math.max(ax, bx) + reach) / sx));
    const j0 = Math.max(0, Math.floor((Math.min(ay, by) - reach) / sy));
    const j1 = Math.min(rows - 1, Math.floor((Math.max(ay, by) + reach) / sy));
    for (let j = j0; j <= j1; j++) {
      if (i0 < from[j]) from[j] = i0;
      if (i1 > to[j]) to[j] = i1;
      const py = (j + 0.5) * sy - ay;
      let px = (i0 + 0.5) * sx - ax;
      for (let o = j * cols + i0, end = j * cols + i1; o <= end; o++, px += sx) {
        let t = (px * ex + py * ey) * inv;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const dx = px - ex * t, dy = py - ey * t;
        const d = dx * dx + dy * dy;
        if (d < lim) {
          const val = table[(d * k) | 0];
          if (val > v[o]) v[o] = val;
        }
      }
    }
    ax = bx;
    ay = by;
  }
  return { v, from, to, ty };
}

// The frame as straight-alpha RGBA pixels. `s` is frameShape()'s result.
export function framePixels(s, short = FRAME_PIXELS) {
  const steps = frameSteps(s, short);
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

// The same work in short pieces, so that it can be spread over several tasks.
export function* frameSteps(s, short = FRAME_PIXELS) {
  const { W, H, u } = s;
  const k = short / Math.min(W, H);
  const cols = Math.max(1, Math.round((W * k) / 2));
  const rows = Math.max(1, Math.round(H * k));
  const sx = W / 2 / cols, sy = H / rows;

  // The last four curves run up the left side.
  const half = curves(s.hole).slice(4);
  const left = flatten(half, 16);

  // Shade and shell share a color, so they join on the shell's grid.
  const shade = yield* softLayer(s, left, 35 * u, true, 0.45, 60 * u);
  yield;
  const shell = yield* softLayer(s, left, 12 * u, false, 1, 20 * u);
  yield;
  const g = shell.g, over = shell.v, under = new Float32Array(over.length);
  const sg = shade.g;
  for (let j = 0, o = 0; j < g.rows; j++) {
    const p = Math.max(0, Math.min(sg.rows - 1.001, ((j - g.pad + 0.5) * g.sy) / sg.sy - 0.5 + sg.pad));
    const r = p | 0, fy = p - r;
    for (let i = 0; i < g.cols; i++, o++) {
      const q = Math.max(0, Math.min(sg.cols - 1.001, ((i - g.pad + 0.5) * g.sx) / sg.sx - 0.5 + sg.pad));
      const c = q | 0, fx = q - c, a = r * sg.cols + c, b = a + sg.cols;
      const t0 = shade.v[a] + (shade.v[a + 1] - shade.v[a]) * fx;
      const t1 = shade.v[b] + (shade.v[b + 1] - shade.v[b]) * fx;
      under[o] = t0 + (t1 - t0) * fy;
    }
  }
  const both = new Float32Array(over.length);
  for (let o = 0; o < over.length; o++) both[o] = under[o] + over[o] * (1 - under[o]);
  const bothAt = sampler({ g, v: both }, cols, sx);
  const shellAt = sampler(shell, cols, sx);
  const underAt = sampler({ g, v: under }, cols, sx);

  const sigma = 9 * u;
  const bar = barLayer(s, cols, rows, sx, sy, sigma);
  yield;
  const rim = yield* rimLayer(s, left, cols, rows, sx, sy, sigma);
  yield;

  const top = left[left.length - 1], span = left[1] - top;
  const width = cols * 2;
  const pixels = new Uint8ClampedArray(width * rows * 4);
  const words = new Uint32Array(pixels.buffer);
  const tint = [0, 0, 0, 0];
  for (let j = 0; j < rows; j++) {
    if (j % 32 === 31) yield;
    const y = (j + 0.5) * sy;
    const a = bothAt(y);
    const row = j * width;
    fillDark(words, row, cols, width, a);
    const inBar = j >= bar.lo && j <= bar.hi;
    if (rim.to[j] < 0 && !inBar) continue;
    const t = cover(((y - rim.ty) / 0.986 - top) / span);
    const lo = t < 0.5 ? 0 : (t - 0.5) * 2;
    tint[0] = RIM_HI[0] + (RIM_LO[0] - RIM_HI[0]) * lo;
    tint[1] = RIM_HI[1] + (RIM_LO[1] - RIM_HI[1]) * lo;
    tint[2] = RIM_HI[2] + (RIM_LO[2] - RIM_HI[2]) * lo;
    tint[3] = t < 0.5 ? 0.04 + 0.08 * t : 0.08 + 0.18 * lo;
    const wide = inBar ? bar.wide : 0;
    if (wide) overBar(words, row, width, j, wide, bar, rim.v, j * cols, underAt(y), shellAt(y), tint);
    overRim(words, row, width, Math.max(wide, rim.from[j]), rim.to[j], rim.v, j * cols, a, tint);
  }
  return { width, height: rows, pixels };
}

function fillDark(words, row, cols, width, a) {
  for (let i = 0; i < cols; i++) {
    const alpha = (a[i] * 255 + 0.5) | 0;
    if (alpha > 0) words[row + i] = words[row + width - 1 - i] = alphaWord(alpha);
  }
}

function put(words, row, width, i, r, g, b, a) {
  const alpha = (a * 255 + 0.5) | 0;
  if (alpha <= 0) return;
  const inv = 1 / a;
  words[row + i] = words[row + width - 1 - i] = pack((r * inv + 0.5) | 0, (g * inv + 0.5) | 0, (b * inv + 0.5) | 0, alpha > 255 ? 255 : alpha);
}

// Rim over the dark layers.
function overRim(words, row, width, i0, i1, rim, base, a, tint) {
  const tr = tint[0], tg = tint[1], tb = tint[2], ta = tint[3];
  for (let i = i0; i <= i1; i++) {
    const ra = rim[base + i] * ta;
    if (ra < 0.0005) continue;
    const d = a[i] * (1 - ra);
    put(words, row, width, i, DR * d + tr * ra, DG * d + tg * ra, DB * d + tb * ra, d + ra);
  }
}

// Shade, bar, shell and rim, from the bottom up.
function overBar(words, row, width, j, wide, bar, rim, base, under, shell, tint) {
  const { table, N, at, step, mask } = bar;
  const tr = tint[0], tg = tint[1], tb = tint[2], ta = tint[3];
  for (let i = 0; i < wide; i++) {
    let q = (at[i] + j * step[i] + 0.5) | 0;
    if (q < 0 || q > N) q = N + 1;
    q *= 4;
    const keep = 1 - shell[i], m = mask[i] * keep;
    const ra = rim[base + i] * ta, over = 1 - ra;
    const ba = table[q + 3] * mask[i];
    const d = (under[i] * (1 - ba) * keep + shell[i]) * over;
    const w = m * over;
    put(words, row, width, i, DR * d + table[q] * w + tr * ra, DG * d + table[q + 1] * w + tg * ra, DB * d + table[q + 2] * w + tb * ra, d + table[q + 3] * w + ra);
  }
}

// Milliseconds of painting done in one task.
const SLICE_MS = 6;

// A canvas holding the frame, to be stretched over the stage. It paints in
// short slices between other tasks; a newer shape replaces one under way.
export function frameCanvas() {
  const el = document.createElement("canvas");
  el.className = "fp-helmet hud-frame";
  el.setAttribute("aria-hidden", "true");
  const ctx = el.getContext("2d");
  if (!ctx) return null;
  let timer = 0, shape = null;
  const frame = {
    el,
    paint(s) {
      shape = s;
      clearTimeout(timer);
      const steps = frameSteps(s);
      function paintFrameSlice() {
        const end = performance.now() + SLICE_MS;
        let r = steps.next();
        while (!r.done && performance.now() < end) r = steps.next();
        if (!r.done) {
          timer = setTimeout(paintFrameSlice, 0);
          return;
        }
        const { width, height, pixels } = r.value;
        el.width = width;
        el.height = height;
        ctx.putImageData(new ImageData(pixels, width, height), 0, 0);
      }
      timer = setTimeout(paintFrameSlice, 0);
    },
  };
  // A GPU reset hands the canvas back blank.
  el.addEventListener("contextrestored", () => shape && frame.paint(shape));
  return frame;
}
