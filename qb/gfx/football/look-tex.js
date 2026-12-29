// Textures for the new renderer's football, made in code once and kept.
// Plain RGBA arrays: no canvas, no document. The work is cut into short
// steps so a loader can spread it over several tasks.

const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const clock = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
function dice(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Tiling value noise on a W x H grid with cx x cy cells, added into `out`.
function noise(out, W, H, cx, cy, amp, rnd) {
  const g = new Float32Array(cx * cy);
  for (let i = 0; i < g.length; i++) g[i] = (rnd() - 0.5) * amp;
  const xi = new Int32Array(W), xt = new Float32Array(W), line = new Float32Array(cx + 1);
  for (let x = 0; x < W; x++) {
    const f = ((x + 0.5) / W) * cx, i = Math.floor(f), t = f - i;
    xi[x] = i; xt[x] = t * t * (3 - 2 * t);
  }
  for (let y = 0; y < H; y++) {
    const f = ((y + 0.5) / H) * cy, j = Math.floor(f), t0 = f - j, t = t0 * t0 * (3 - 2 * t0);
    const r0 = (j % cy) * cx, r1 = ((j + 1) % cy) * cx, o = y * W;
    for (let i = 0; i < cx; i++) line[i] = g[r0 + i] + (g[r1 + i] - g[r0 + i]) * t;
    line[cx] = line[0];
    for (let x = 0; x < W; x++) { const i = xi[x], p = line[i]; out[o + x] += p + (line[i + 1] - p) * xt[x]; }
  }
  return out;
}

export const GRAIN = { size: 384, cells: 24 };

// Embossed pebble grain. Seeds start on a loose staggered lattice and push
// apart until they pack like pressed leather. Each pebble is a dome of its
// own size, stretch and height; where two meet they share a narrow crease.
// rg: slope of the surface. b: height. a: roughness.
function* makeGrain() {
  const S = GRAIN.size, C = GRAIN.cells, N = C * C;
  const rnd = dice(1907);
  const px = new Float32Array(N), py = new Float32Array(N), rad = new Float32Array(N);
  for (let j = 0; j < C; j++)
    for (let i = 0; i < C; i++) {
      const k = j * C + i;
      // Seeds wander in slow waves so no rows show.
      const u = (i / C) * 6.2832, v = (j / C) * 6.2832;
      px[k] = i + (j & 1) * 0.5 + 0.6 * Math.sin(2 * v + u) + (rnd() - 0.5) * 0.7;
      py[k] = j + 0.6 * Math.sin(2 * u - v + 1) + (rnd() - 0.5) * 0.7;
      rad[k] = 0.84 + 0.34 * rnd();
    }
  const mx = new Float32Array(N), my = new Float32Array(N);
  for (let it = 0; it < 5; it++) {
    mx.fill(0); my.fill(0);
    for (let j = 0; j < C; j++)
      for (let i = 0; i < C; i++) {
        const k = j * C + i;
        for (let b = -1; b <= 1; b++) {
          const row = ((j + b + C) % C) * C;
          for (let a = -1; a <= 1; a++) {
            if (!a && !b) continue;
            const n = row + ((i + a + C) % C);
            let dx = px[k] - px[n], dy = py[k] - py[n];
            if (dx > C / 2) dx -= C; else if (dx < -C / 2) dx += C;
            if (dy > C / 2) dy -= C; else if (dy < -C / 2) dy += C;
            const d = Math.sqrt(dx * dx + dy * dy) + 1e-4, want = 0.56 * (rad[k] + rad[n]);
            if (d < want) { const f = ((want - d) / d) * 0.25; mx[k] += dx * f; my[k] += dy * f; }
          }
        }
      }
    for (let k = 0; k < N; k++) { px[k] += mx[k]; py[k] += my[k]; }
  }
  yield;
  const step = S / C;
  const h1 = new Float32Array(S * S), h2 = new Float32Array(S * S), id = new Uint16Array(S * S);
  for (let k = 0; k < N; k++) {
    const cx = (((px[k] % C) + C) % C) * step, cy = (((py[k] % C) + C) % C) * step, R = rad[k] * step * 0.72;
    const ang = rnd() * Math.PI, st = 1 + rnd() * 0.18, ca = Math.cos(ang), sa = Math.sin(ang);
    mx[k] = 0.8 + 0.2 * rnd(); my[k] = rnd();
    const ext = Math.ceil(R * st), ix = Math.floor(cx), iy = Math.floor(cy);
    const A = ca / (R * st), B = (sa * st) / R, D = sa / (R * st), E = (ca * st) / R;
    for (let b = -ext; b <= ext; b++) {
      const y = iy + b, dy = y + 0.5 - cy, row = ((y + S) % S) * S;
      const u0 = dy * D, v0 = dy * E;
      for (let a = -ext; a <= ext; a++) {
        const x = ix + a, dx = x + 0.5 - cx;
        const u = dx * A + u0, v = v0 - dx * B;
        const val = 1 - u * u - v * v;
        if (val <= 0) continue;
        const o = row + (x < 0 ? x + S : x >= S ? x - S : x);
        if (val > h1[o]) { h2[o] = h1[o]; h1[o] = val; id[o] = k; } else if (val > h2[o]) h2[o] = val;
      }
    }
    if ((k & 127) === 127) yield;
  }
  const fine = noise(new Float32Array(S * S), S, S, 96, 96, 0.08, rnd);
  yield;
  for (let o = 0; o < S * S; o++) {
    const a = h1[o], k = id[o], e = a - h2[o];
    // Shoulders rise quickly out of the crease onto a rounded crown.
    const t = e > 0.8 ? 1 : e * 1.25, sh = t * (2 - t) * 0.5 + t * t * (3 - 2 * t) * 0.5;
    const c = a > 0.85 ? 1 : a * 1.1765, crown = c * (2 - c);
    const h = (0.25 + 0.75 * sh) * crown * mx[k] * (0.96 + fine[o]);
    h1[o] = h;
    // Burnished crowns are smoother than the creases between them.
    const top = h <= 0.15 ? 0 : h >= 0.75 ? 1 : (h - 0.15) / 0.6;
    h2[o] = 0.66 - 0.26 * top * top * (3 - 2 * top) + 0.08 * (my[k] - 0.5) * sh;
  }
  yield;
  const data = new Uint8Array(S * S * 4);
  // Slopes: a pebble stands about a fifth of its width.
  const gain = step * 0.5 * 0.2 * 100;
  let mean = 0, rough = 0;
  for (let y = 0; y < S; y++) {
    const r = y * S, up = ((y + 1) % S) * S, dn = ((y + S - 1) % S) * S;
    for (let x = 0; x < S; x++) {
      const o = r + x, c = o * 4;
      const dx = 128.5 + (h1[r + (x === S - 1 ? 0 : x + 1)] - h1[r + (x === 0 ? S - 1 : x - 1)]) * gain;
      const dy = 128.5 + (h1[up + x] - h1[dn + x]) * gain;
      data[c] = dx < 0 ? 0 : dx > 255 ? 255 : dx;
      data[c + 1] = dy < 0 ? 0 : dy > 255 ? 255 : dy;
      data[c + 2] = h1[o] * 255;
      data[c + 3] = h2[o] * 255;
      mean += h1[o]; rough += h2[o];
    }
  }
  return { size: S, data, mean: mean / (S * S), rough: rough / (S * S) };
}

export const HIDE = { width: 512, height: 256 };

// What handling does to the hide, laid round the ball: u runs round the
// axis with the laces at 0.5, v from tip to tip.
// r: broad mottling. g: wear, where the finish has rubbed pale.
// b: where soil and grass collect. a: fine breakup.
function* makeHide() {
  const W = HIDE.width, H = HIDE.height, n = W * H;
  const w = W / 4, h = H / 4, m = w * h;
  const rnd = dice(4411);
  const fbm = (W, H, cx, cy, oct) => {
    const f = new Float32Array(W * H);
    for (let i = 0, a = 1; i < oct; i++, a *= 0.55) noise(f, W, H, cx << i, cy << i, a, rnd);
    return f;
  };
  const stroke = (f, W, H, x0, y0, ang, len, wid, amp) => {
    const dx = Math.cos(ang), dy = Math.sin(ang), R = Math.ceil(wid * 1.8), inc = Math.max(0.7, wid * 0.6), inv = 1 / (wid * wid * 3);
    for (let s = 0; s < len; s += inc) {
      const t = s / len, fade = Math.sin(Math.PI * t) * amp;
      const cx = x0 + dx * s, cy = y0 + dy * s, bx = Math.round(cx), by = Math.round(cy);
      for (let b = -R; b <= R; b++) {
        const Y = by + b;
        if (Y < 0 || Y >= H) continue;
        for (let a = -R; a <= R; a++) {
          const X = bx + a, ex = X - cx, ey = Y - cy, q = 1 - (ex * ex + ey * ey) * inv;
          if (q <= 0) continue;
          const o = Y * W + (X & (W - 1)), v = fade * q * q;
          if (v > f[o]) f[o] = v;
        }
      }
    }
  };
  // Broad marks on a coarse grid. They nearly match the same spot with the
  // ball turned end for end, so that turn does not show.
  const broad = fbm(w, h, 8, 4, 3), mid = fbm(w, h, 16, 8, 3), soil = fbm(w, h, 8, 4, 4);
  const drag = new Float32Array(m);
  for (let i = 0; i < 30; i++) stroke(drag, w, h, rnd() * w, 5 + rnd() * (h - 10), Math.PI / 2 + (rnd() - 0.5) * 1.8, 6 + rnd() * 12, 1.4 + rnd() * 2, 0.5 + rnd() * 0.5);
  const low = new Float32Array(m * 3);
  for (let y = 0; y < h; y++) {
    const tip = smooth(0.7, 1, Math.abs((y + 0.5) / h - 0.5) * 2);
    for (let x = 0; x < w; x++) {
      const o = y * w + x, f = m - 1 - o;
      low[o * 3] = 0.5 + (broad[o] + broad[f]) * 0.6;
      low[o * 3 + 1] = 0.6 * smooth(0.12, 0.55, mid[o] * 0.75 + mid[f] * 0.25 + 0.25 * tip);
      low[o * 3 + 2] = 0.42 + (soil[o] * 0.6 + soil[f] * 0.4) * 0.8 + (drag[o] * 0.6 + drag[f] * 0.4) * 0.36;
    }
  }
  yield;
  // Scuffs: short dragged strokes, mostly along the ball.
  const scuff = new Float32Array(n);
  for (let i = 0; i < 26; i++) {
    const x = rnd() * W, y = 30 + rnd() * (H - 60), ang = Math.PI / 2 + (rnd() - 0.5) * 1.6;
    for (let k = 0; k < 4; k++) stroke(scuff, W, H, x + (rnd() - 0.5) * 9, y + (rnd() - 0.5) * 9, ang + (rnd() - 0.5) * 0.3, 8 + rnd() * 22, 0.7 + rnd() * 1.3, 0.35 + rnd() * 0.6);
  }
  yield;
  const grit = noise(new Float32Array(n), W, H, 48, 24, 0.55, rnd);
  noise(grit, W, H, 128, 64, 0.6, rnd);
  yield;
  noise(grit, W, H, 256, 128, 0.6, rnd);
  // Dragged streaks that break up soil and grass marks.
  const streak = fbm(W, H, 96, 12, 2);
  yield;
  const data = new Uint8ClampedArray(n * 4), line = new Float32Array(w * 3);
  for (let y = 0; y < H; y++) {
    const fy = clamp((y + 0.5) / 4 - 0.5, 0, h - 1), y0 = Math.floor(fy), y1 = Math.min(h - 1, y0 + 1), ty = fy - y0;
    for (let i = 0; i < w * 3; i++) { const a = low[y0 * w * 3 + i]; line[i] = a + (low[y1 * w * 3 + i] - a) * ty; }
    for (let x = 0; x < W; x++) {
      const fx = (x + 0.5) / 4 - 0.5 + w, i = Math.floor(fx), tx = fx - i, x0 = (i & (w - 1)) * 3, x1 = ((i + 1) & (w - 1)) * 3;
      const o = y * W + x, c = o * 4, g = grit[o];
      const r = line[x0] + (line[x1] - line[x0]) * tx;
      const gr = line[x0 + 1] + (line[x1 + 1] - line[x0 + 1]) * tx;
      const b = line[x0 + 2] + (line[x1 + 2] - line[x0 + 2]) * tx;
      data[c] = r * 255;
      data[c + 1] = (gr + scuff[o] * (0.7 + g * 0.8)) * 255;
      data[c + 2] = (b + g * 0.14 + streak[o] * 0.16) * 255;
      data[c + 3] = (0.5 + g * 0.85) * 255;
    }
    if ((y & 63) === 63) yield;
  }
  return { width: W, height: H, data: new Uint8Array(data.buffer) };
}

let made = null, job = null, spent = 0;
function* work() {
  const grain = yield* makeGrain();
  yield;
  const hide = yield* makeHide();
  return { grain, hide, ms: 0 };
}
// Runs steps until `budget` ms have passed. True once both maps are made.
export function stepTextures(budget = Infinity) {
  if (made) return true;
  job ||= work();
  const t0 = clock();
  for (;;) {
    const r = job.next();
    const dt = clock() - t0;
    if (r.done) { made = r.value; made.ms = spent + dt; job = null; return true; }
    if (dt >= budget) { spent += dt; return false; }
  }
}
// Both textures' pixels, generated on first use.
export function ballTextures() {
  stepTextures();
  return made;
}
export const texturesMade = () => made;
export function dropTextures() { made = job = null; spent = 0; }
