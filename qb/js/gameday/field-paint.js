import { FIELD_WIDTH, CENTER_X, HASH_LEFT, HASH_RIGHT } from "../sim/field.js";

// The painted field, top down, in field coordinates (yards). One painter
// for every look; each look brings its own palette.
export const TEX = { x0: -16, x1: FIELD_WIDTH + 16, y0: -26, y1: 126 };

// One turf for both games: natural grass, moderately saturated, with
// off-white paint. The fine grain is the turf shader's (scene.js); `noise`
// is only the faint clumping left in the painting.
const TURF = { a: "#4c8a3e", b: "#447e38", apron: "#3a6c31", line: "#e9ebe3", noise: 0.06 };
const TURF_NIGHT = { a: "#3f8240", b: "#38773a", apron: "#2d6231", line: "#eeeeea", noise: 0.05 };
export const PALETTES = { day: TURF, night: TURF_NIGHT, fpDay: TURF, fpDusk: TURF, fpNight: TURF_NIGHT };

// Block numerals built from seven bars inside a chamfered box, so the field
// numbers and jersey numbers need no font. Local box: x 0..1, y 0..1.5 (up).
const SEG = {
  0: "abcdef",
  1: "bc",
  2: "abged",
  3: "abgcd",
  4: "fgbc",
  5: "afgcd",
  6: "afgedc",
  7: "abc",
  8: "abcdefg",
  9: "abcdfg",
};

export function blockDigit(ctx, d, x, y, w, h, t = 0.24, pad = 0) {
  const T = t * w;
  const c = T * 0.55 + pad * 0.45;
  const x0 = -pad;
  const y0 = -pad;
  const x1 = w + pad;
  const y1 = h + pad;
  ctx.save();
  ctx.translate(x, y);
  ctx.beginPath();
  ctx.moveTo(x0 + c, y0);
  ctx.lineTo(x1 - c, y0);
  ctx.lineTo(x1, y0 + c);
  ctx.lineTo(x1, y1 - c);
  ctx.lineTo(x1 - c, y1);
  ctx.lineTo(x0 + c, y1);
  ctx.lineTo(x0, y1 - c);
  ctx.lineTo(x0, y0 + c);
  ctx.closePath();
  ctx.clip();
  ctx.beginPath();
  const bar = (bx, by, bw, bh) => ctx.rect(bx - pad, by - pad, bw + pad * 2, bh + pad * 2);
  if (d === 1) {
    bar(w / 2 - T / 2, 0, T, h);
    bar(w / 2 - T * 1.1, h - T, T * 0.7, T);
  } else {
    const mid = h / 2 - T / 2;
    const s = SEG[d] || "";
    if (s.includes("a")) bar(0, h - T, w, T);
    if (s.includes("g")) bar(0, mid, w, T);
    if (s.includes("d")) bar(0, 0, w, T);
    if (s.includes("f")) bar(0, mid, T, h - mid);
    if (s.includes("b")) bar(w - T, mid, T, h - mid);
    if (s.includes("e")) bar(0, 0, T, mid + T);
    if (s.includes("c")) bar(w - T, 0, T, mid + T);
  }
  ctx.fill();
  ctx.restore();
}

function dice(seed) {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0), seed / 4294967296);
}

// Smooth noise that tiles, `size` by `size`, in 0..1: `cells` lattice cells
// across in the first octave, twice as many and half as strong in each next.
export function tileNoise(size, cells, octaves = 4, seed = 7) {
  const out = new Float32Array(size * size);
  const rnd = dice(seed * 7919 + 13);
  let amp = 1;
  for (let o = 0, n = cells; o < octaves && n <= size; o++, n *= 2, amp *= 0.5) {
    const lat = Float32Array.from({ length: n * n }, rnd);
    const i0 = new Int32Array(size);
    const i1 = new Int32Array(size);
    const w = new Float32Array(size);
    for (let i = 0; i < size; i++) {
      const f = (i / size) * n;
      i0[i] = Math.floor(f) % n;
      i1[i] = (i0[i] + 1) % n;
      const t = f - Math.floor(f);
      w[i] = t * t * (3 - 2 * t);
    }
    for (let y = 0; y < size; y++) {
      const r0 = i0[y] * n;
      const r1 = i1[y] * n;
      for (let x = 0; x < size; x++) {
        const a = lat[r0 + i0[x]] + (lat[r0 + i1[x]] - lat[r0 + i0[x]]) * w[x];
        const b = lat[r1 + i0[x]] + (lat[r1 + i1[x]] - lat[r1 + i0[x]]) * w[x];
        out[y * size + x] += (a + (b - a) * w[y]) * amp;
      }
    }
  }
  // Spread to the full range, so every use has the same contrast.
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of out) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  for (let i = 0; i < out.length; i++) out[i] = (out[i] - lo) / (hi - lo || 1);
  return out;
}

const kept = {};
const noiseOnce = (key, ...args) => (kept[key] ||= tileNoise(...args));

function canvasOf(w, h) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

// Clumps of grass a few inches across, light and dark.
function clumpTile(strength) {
  const S = 256;
  const n = noiseOnce("clump", S, 128, 2, 3);
  const c = canvasOf(S, S);
  const g = c.getContext("2d");
  const img = g.createImageData(S, S);
  for (let i = 0; i < n.length; i++) {
    const v = n[i] - 0.5;
    const k = v < 0 ? 10 : 235;
    img.data[i * 4] = k;
    img.data[i * 4 + 1] = v < 0 ? 24 : 240;
    img.data[i * 4 + 2] = v < 0 ? 8 : 200;
    img.data[i * 4 + 3] = Math.min(255, Math.abs(v) * 3 * 255 * strength);
  }
  g.putImageData(img, 0, 0);
  return c;
}

const smooth = (a, b, v) => {
  const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// How much snow lies at (x, y), 0..1, given the noise there. It lies in
// drifts, thinner where the game is played and swept back softly from the
// yard lines and numbers; off the field it is left alone.
export function snowCover(x, y, drift, grain, amount) {
  const off = Math.max(-x - 2, x - FIELD_WIDTH - 2, -y - 12, y - 112);
  const outside = smooth(-0.5, 4, off);
  const inZone = y < 0 || y > 100;
  let cover = amount * 1.22 + (drift - 0.5) * 0.55 + (grain - 0.5) * 0.6;
  const mid = 1 - smooth(4, 16, Math.abs(x - CENTER_X));
  cover -= mid * 0.14;
  if (off < 0) {
    if (inZone) cover *= 0.5;
    else {
      const ragged = (grain - 0.5) * 0.9;
      const toLine = Math.abs(y - Math.round(y / 5) * 5) + ragged;
      const toNum = Math.hypot(Math.min(Math.abs(x - 11), Math.abs(x - (FIELD_WIDTH - 11))) * 1.5, y - Math.round(y / 10) * 10) + ragged * 2;
      cover *= 0.75 + 0.25 * smooth(0.15, 1.6, toLine);
      cover *= 0.8 + 0.2 * smooth(0.4, 1.8, Math.min(Math.abs(x - HASH_LEFT), Math.abs(x - HASH_RIGHT)) + ragged);
      if (y > 5 && y < 95) cover *= 0.66 + 0.34 * smooth(1.4, 3.8, toNum);
    }
  }
  cover += (1.05 + (grain - 0.5) * 0.3 - cover) * outside * 0.8;
  return Math.max(0, Math.min(0.94, cover));
}

function snowSheet(amount) {
  const per = 6;
  const W = Math.round((TEX.x1 - TEX.x0) * per);
  const H = Math.round((TEX.y1 - TEX.y0) * per);
  const S = 256;
  const drift = noiseOnce("drift", S, 6, 5, 11);
  const grain = noiseOnce("grain", S, 64, 3, 5);
  const c = canvasOf(W, H);
  const g = c.getContext("2d");
  const img = g.createImageData(W, H);
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) {
      const x = TEX.x0 + (i + 0.5) / per;
      const y = TEX.y1 - (j + 0.5) / per;
      // (Turned against each other so neither shows its tile.)
      const d = drift[(((i + (j >> 1)) & 255) << 8) | ((j - (i >> 1)) & 255)];
      const n = grain[((j + 77) & 255) * S + ((i + 31) & 255)];
      const o = (j * W + i) * 4;
      const tone = 232 + n * 16;
      img.data[o] = tone - 4;
      img.data[o + 1] = tone;
      img.data[o + 2] = tone + 6;
      img.data[o + 3] = snowCover(x, y, d, n, amount) * 255;
    }
  g.putImageData(img, 0, 0);
  return c;
}

// Relative luminance and contrast ratio, as WCAG has them.
function luminance(hex) {
  const [r, g, b] = parseColorRGB(hex).map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
function blend(a, b, t) {
  const [p, q] = [parseColorRGB(a), parseColorRGB(b)];
  return `#${p.map((v, i) => Math.round(v + (q[i] - v) * t).toString(16).padStart(2, "0")).join("")}`;
}

const PAINT_WHITE = "#eeeee8";
const PAINT_DARK = "#1d2026";
// Charcoal: every route drawn over the field has a strong color of its own.
export const SNOW_LINE = "#2b2e32";
// The colors of an end zone: its ground, its lettering and the edge round
// the letters. White letters on most grounds; on a light one the team's
// second color if that reads, else near black. The edge is whichever of
// the team's colors or a neutral stands off the letters.
export function endZoneColors(home, endText = null) {
  const ground = blend(home.primary, "#3c4a38", 0.1);
  const second = /^#[0-9a-f]{6}$/i.test(home.secondary || "") ? blend(home.secondary, "#3c4a38", 0.06) : null;
  let fill = endText || PAINT_WHITE;
  if (!endText && contrast(PAINT_WHITE, ground) < 3.4) fill = second && contrast(second, ground) >= 3.8 && luminance(second) < luminance(ground) ? second : PAINT_DARK;
  const neutral = luminance(fill) > 0.3 ? blend(ground, PAINT_DARK, 0.78) : PAINT_WHITE;
  const edge = second && second !== fill && contrast(second, fill) >= 4 && contrast(second, ground) >= 1.5 ? second : neutral;
  return { ground, fill, edge, trim: second && contrast(second, ground) >= 1.5 ? second : fill };
}

// Paints into `canvas` (already sized). opts: palette, home {primary,
// secondary, label}, endText, wear, snow (0..1: how much of the grass is
// under snow; the yard lines and numbers are painted dark to show).
export function paintField(canvas, opts) {
  const pal = opts.palette;
  const ctx = canvas.getContext("2d");
  const W = canvas.width;
  const H = canvas.height;
  const sx = W / (TEX.x1 - TEX.x0);
  const sy = H / (TEX.y1 - TEX.y0);
  const flat = () => ctx.setTransform(1, 0, 0, 1, 0, 0);
  // Field coordinates, y up the canvas.
  const onField = () => ctx.setTransform(sx, 0, 0, -sy, -TEX.x0 * sx, TEX.y1 * sy);
  flat();
  ctx.fillStyle = pal.apron;
  ctx.fillRect(0, 0, W, H);
  onField();

  // Mowing: five-yard bands, light and dark, and a fainter pass across them.
  for (let y = -10; y < 110; y += 5) {
    ctx.fillStyle = (Math.floor(y / 5) & 1) === 0 ? pal.a : pal.b;
    ctx.fillRect(0, y, FIELD_WIDTH, 5);
  }
  ctx.fillStyle = "rgba(16,40,12,0.06)";
  for (let i = 0; i < 10; i += 2) ctx.fillRect((i * FIELD_WIDTH) / 10, 0, FIELD_WIDTH / 10, 100);

  // Clumping in the grass, under the paint.
  const snow = opts.snow || 0;
  const grain = (k) => {
    if (!pal.noise) return;
    flat();
    ctx.fillStyle = ctx.createPattern(clumpTile(pal.noise * k), "repeat");
    ctx.fillRect(0, 0, W, H);
    onField();
  };
  grain(1.6);

  // End zones in the home colors, the city across them.
  const home = opts.home;
  const zone = endZoneColors(home, opts.endText);
  for (const far of [true, false]) {
    const y0 = far ? 100 : -10;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, y0, FIELD_WIDTH, 10);
    ctx.clip();
    ctx.fillStyle = zone.ground;
    ctx.fillRect(0, y0, FIELD_WIDTH, 10);
    // A quiet chevron laid into the paint.
    ctx.fillStyle = "rgba(0,0,0,0.07)";
    for (let x = -6; x < FIELD_WIDTH + 6; x += 4.4) {
      const lean = x < CENTER_X ? 3 : -3;
      ctx.beginPath();
      ctx.moveTo(x, y0);
      ctx.lineTo(x + 2.2, y0);
      ctx.lineTo(x + 2.2 + lean, y0 + 10);
      ctx.lineTo(x + lean, y0 + 10);
      ctx.fill();
    }
    ctx.restore();
    ctx.fillStyle = zone.trim;
    ctx.globalAlpha = 0.85;
    ctx.fillRect(0.8, y0 + 0.8, 0.7, 8.4);
    ctx.fillRect(FIELD_WIDTH - 1.5, y0 + 0.8, 0.7, 8.4);
    ctx.fillRect(1.9, y0 + 0.8, 0.25, 8.4);
    ctx.fillRect(FIELD_WIDTH - 2.15, y0 + 0.8, 0.25, 8.4);
    ctx.globalAlpha = 1;
    ctx.save();
    ctx.translate(CENTER_X, y0 + 5);
    if (!far) ctx.rotate(Math.PI);
    ctx.scale(1 / 20, -1 / 20);
    ctx.font = "800 140px 'Barlow Condensed', 'Arial Narrow', 'Helvetica Neue', Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const letters = (home.label || "").toUpperCase().split("");
    const widths = letters.map((ch) => ctx.measureText(ch).width);
    const natural = widths.reduce((a, b) => a + b, 0) || 1;
    const room = (FIELD_WIDTH - 10) * 20;
    // Letters keep near their own shape; what room is left goes between them.
    const k = Math.min(1.3, room / natural);
    const gaps = Math.max(1, letters.length - 1);
    const gap = Math.max(0, Math.min(40, (room / k - natural) / gaps));
    const total = natural + gap * (letters.length - 1);
    ctx.scale(k, 1);
    ctx.lineJoin = "round";
    const each = (draw) => {
      let x = -total / 2;
      letters.forEach((ch, i) => {
        draw(ch, x + widths[i] / 2);
        x += widths[i] + gap;
      });
    };
    ctx.strokeStyle = zone.edge;
    ctx.lineWidth = contrast(zone.fill, zone.ground) > 4.2 ? 6 : 8;
    each((ch, x) => ctx.strokeText(ch, x, 8));
    ctx.fillStyle = zone.fill;
    each((ch, x) => ctx.fillText(ch, x, 8));
    ctx.restore();
  }

  if (snow) {
    flat();
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(snowSheet(snow), 0, 0, W, H);
    onField();
    grain(0.8);
  }
  // The six-foot border.
  ctx.fillStyle = pal.line;
  ctx.globalAlpha = snow ? 0.35 : 1;
  ctx.fillRect(-2, -12, 2, 124);
  ctx.fillRect(FIELD_WIDTH, -12, 2, 124);
  ctx.fillRect(-2, -12, FIELD_WIDTH + 4, 2);
  ctx.fillRect(-2, 110, FIELD_WIDTH + 4, 2);
  ctx.globalAlpha = 1;
  // On snow the markings are painted in a color that shows against it.
  if (snow) {
    ctx.fillStyle = SNOW_LINE;
    ctx.fillRect(-0.3, -10.3, 0.3, 120.6);
    ctx.fillRect(FIELD_WIDTH, -10.3, 0.3, 120.6);
    ctx.fillRect(0, -10.3, FIELD_WIDTH, 0.3);
    ctx.fillRect(0, 110, FIELD_WIDTH, 0.3);
  }
  // Yard lines and goal lines.
  const lw = snow ? 0.2 : 0.13;
  const hw = snow ? 0.14 : 0.11;
  for (let y = 5; y <= 95; y += 5) ctx.fillRect(0, y - lw / 2, FIELD_WIDTH, lw);
  ctx.fillRect(0, -0.11, FIELD_WIDTH, 0.24);
  ctx.fillRect(0, 99.87, FIELD_WIDTH, 0.24);
  // Hash marks every yard: at the inbounds lines and along both sidelines.
  for (let y = 1; y < 100; y++) {
    if (y % 5 === 0) continue;
    for (const hx of [HASH_LEFT, HASH_RIGHT]) ctx.fillRect(hx - 0.33, y - hw / 2, 0.66, hw);
    ctx.fillRect(0.25, y - hw / 2, 0.66, hw);
    ctx.fillRect(FIELD_WIDTH - 0.91, y - hw / 2, 0.66, hw);
  }
  // Short crosses where the yard lines meet the hashes.
  for (let y = 5; y <= 95; y += 5) for (const hx of [HASH_LEFT, HASH_RIGHT]) ctx.fillRect(hx - 0.055, y - 0.4, 0.11, 0.8);
  // Try lines.
  ctx.fillRect(CENTER_X - 0.5, 1.95, 1, 0.11);
  ctx.fillRect(CENTER_X - 0.5, 97.95, 1, 0.11);

  // Numbers every ten yards, read from the near sideline, with arrows
  // toward the nearer goal line.
  if (opts.numbers !== false) {
    const dw = 1.2;
    const dh = 1.9;
    const gap = 0.42;
    for (let y = 10; y <= 90; y += 10) {
      const n = y <= 50 ? y : 100 - y;
      const tens = Math.floor(n / 10);
      for (const left of [true, false]) {
        ctx.save();
        if (left) ctx.transform(0, -1, 1, 0, 11, y);
        else ctx.transform(0, 1, -1, 0, FIELD_WIDTH - 11, y);
        ctx.globalAlpha = 0.96;
        blockDigit(ctx, tens, -gap - dw, -dh / 2, dw, dh, 0.22);
        blockDigit(ctx, 0, gap, -dh / 2, dw, dh, 0.22);
        if (y !== 50) {
          // +u runs toward the near goal line on the left side below
          // midfield, and away from it on the right.
          const toward = (y < 50) === left ? 1 : -1;
          const ax = toward > 0 ? gap + dw + 0.3 : -gap - dw - 0.3;
          ctx.beginPath();
          ctx.moveTo(ax, dh * 0.42);
          ctx.lineTo(ax, dh * 0.42 - 0.5);
          ctx.lineTo(ax + toward * 0.55, dh * 0.42 - 0.25);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();
      }
    }
  }
  // Team areas: a broken line behind each bench, between the 25s.
  ctx.globalAlpha = 0.7;
  for (const x of [-6.2, FIELD_WIDTH + 6]) for (let y = 25; y < 75; y += 1.5) ctx.fillRect(x, y, 0.2, 0.9);
  ctx.globalAlpha = 1;

  // Wear down the middle.
  const wear = ctx.createLinearGradient(HASH_LEFT - 6, 0, HASH_RIGHT + 6, 0);
  wear.addColorStop(0, "rgba(40,60,20,0)");
  wear.addColorStop(0.5, `rgba(40,60,20,${opts.wear ?? (snow ? 0.03 : 0.07)})`);
  wear.addColorStop(1, "rgba(40,60,20,0)");
  ctx.fillStyle = wear;
  ctx.fillRect(HASH_LEFT - 6, 0, HASH_RIGHT - HASH_LEFT + 12, 100);
  flat();
  return canvas;
}

function parseColorRGB(hex) {
  const s = String(hex || "").replace("#", "");
  if (s.length !== 6) return [255, 255, 255];
  const n = parseInt(s, 16);
  if (!Number.isFinite(n)) return [255, 255, 255];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// Fill transparent background pixels with the outer stroke's RGB at alpha 0 so
// WebGL mipmaps never blend bright jersey numerals with transparent black.
// `ctx` is read back: make it with READBACK, or the browser keeps it on the
// graphics card and every read waits for that.
const READBACK = { willReadFrequently: true };
function bleedTransparent(ctx, x, y, w, h, hex, to = ctx, toX = x, toY = y) {
  if (typeof ctx.getImageData !== "function" || typeof ctx.putImageData !== "function") return;
  const rx = Math.max(0, Math.floor(x));
  const ry = Math.max(0, Math.floor(y));
  const rw = Math.ceil(w);
  const rh = Math.ceil(h);
  if (rw <= 0 || rh <= 0) return;
  const img = ctx.getImageData(rx, ry, rw, rh);
  const d = img.data;
  const [r, g, b] = parseColorRGB(hex);
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) {
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
    }
  }
  to.putImageData(img, Math.max(0, Math.floor(toX)), Math.max(0, Math.floor(toY)));
}

let scratch = null;
function scratchCell(cell) {
  if (!scratch) scratch = document.createElement("canvas").getContext("2d", READBACK);
  // (Sizing a canvas clears it.)
  scratch.canvas.width = scratch.canvas.height = Math.ceil(cell);
  return scratch;
}

// One jersey number in the square cell whose top left corner is (cx, cy). A
// number that bleeds is painted on a canvas of its own and put in the cell
// whole, so that the caller's canvas is never read back.
export function paintNumber(ctx, n, cx, cy, cell, fill, outline, outlineWeight = 0.08, bleed = true) {
  if (bleed && typeof document !== "undefined") {
    const own = scratchCell(cell);
    paintNumber(own, n, 0, 0, cell, fill, outline, outlineWeight, false);
    bleedTransparent(own, 0, 0, cell, cell, outline || fill, ctx, cx, cy);
    return;
  }
  const digits = n < 10 ? [n] : [Math.floor(n / 10), n % 10];
  const h = cell * 0.8;
  const w = h * 0.58;
  const gap = w * 0.16;
  const total = digits.length * w + (digits.length - 1) * gap;
  let x = cx + (cell - total) / 2;
  for (const d of digits) {
    ctx.save();
    // Canvas y runs down; the digit painter draws y up.
    ctx.translate(x, cy + (cell + h) / 2);
    ctx.scale(1, -1);
    if (outline) {
      ctx.fillStyle = outline;
      blockDigit(ctx, d, 0, 0, w, h, 0.295, w * outlineWeight);
    }
    ctx.fillStyle = fill;
    blockDigit(ctx, d, 0, 0, w, h, 0.295, 0);
    ctx.restore();
    x += w + gap;
  }
  if (bleed) bleedTransparent(ctx, cx, cy, cell, cell, outline || fill);
}

// A 10x10 sheet of jersey numbers 0-99, for one uniform.
export function paintNumberSheet(canvas, fill, outline, outlineWeight = 0.08) {
  const ctx = canvas.getContext("2d", READBACK);
  const cell = canvas.width / 10;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  for (let n = 0; n < 100; n++) paintNumber(ctx, n, (n % 10) * cell, Math.floor(n / 10) * cell, cell, fill, outline, outlineWeight, false);
  bleedTransparent(ctx, 0, 0, canvas.width, canvas.height, outline || fill);
  return canvas;
}
