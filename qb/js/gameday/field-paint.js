import { FIELD_WIDTH, CENTER_X, HASH_LEFT, HASH_RIGHT } from "../sim/field.js";

// The painted field, top down, in field coordinates (yards). One painter
// for every look; each look brings its own palette.
export const TEX = { x0: -16, x1: FIELD_WIDTH + 16, y0: -26, y1: 126 };

export const PALETTES = {
  day: { a: "#4e8d3a", b: "#437c33", apron: "#3a6b2e", line: "#f4f5f0", noise: 0.1 },
  night: { a: "#39853f", b: "#317538", apron: "#27592d", line: "#ffffff", noise: 0.08 },
  fpDay: { a: "#34882e", b: "#276e25", apron: "#1f591f", line: "#ffffff", noise: 0.065 },
  fpDusk: { a: "#35862d", b: "#286d24", apron: "#1f571e", line: "#fffdf8", noise: 0.065 },
  fpNight: { a: "#277d34", b: "#1d6529", apron: "#164e21", line: "#ffffff", noise: 0.06 },
};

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

function noiseTile(size, strength) {
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const g = c.getContext("2d");
  const img = g.createImageData(size, size);
  let seed = 1234567;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0), seed / 4294967296);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = rnd();
    const dark = v < 0.5;
    img.data[i] = dark ? 0 : 255;
    img.data[i + 1] = dark ? 0 : 255;
    img.data[i + 2] = dark ? 0 : 200;
    img.data[i + 3] = Math.abs(v - 0.5) * 2 * 255 * strength;
  }
  g.putImageData(img, 0, 0);
  return c;
}

// Paints into `canvas` (already sized). opts: palette, home {primary,
// secondary, label}, endText, wear, snow (0..1: how much of the grass is
// under snow; the yard lines and numbers are swept clear).
export function paintField(canvas, opts) {
  const pal = opts.palette;
  const ctx = canvas.getContext("2d");
  const W = canvas.width;
  const H = canvas.height;
  const sx = W / (TEX.x1 - TEX.x0);
  const sy = H / (TEX.y1 - TEX.y0);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = pal.apron;
  ctx.fillRect(0, 0, W, H);
  // Field coordinates from here on, y up the canvas.
  ctx.setTransform(sx, 0, 0, -sy, -TEX.x0 * sx, TEX.y1 * sy);

  // Mowing: five-yard bands, light and dark.
  for (let y = -10; y < 110; y += 5) {
    ctx.fillStyle = (Math.floor(y / 5) & 1) === 0 ? pal.a : pal.b;
    ctx.fillRect(0, y, FIELD_WIDTH, 5);
  }
  // End zones in the home colors, the city across them.
  const home = opts.home;
  const vibrant = !!opts.vibrant;
  for (const far of [true, false]) {
    const y0 = far ? 100 : -10;
    ctx.fillStyle = home.primary;
    ctx.globalAlpha = vibrant ? 0.95 : 0.9;
    ctx.fillRect(0, y0, FIELD_WIDTH, 10);
    if (vibrant && home.secondary) {
      ctx.fillStyle = home.secondary;
      ctx.globalAlpha = 0.85;
      ctx.fillRect(0.6, y0 + 0.55, 0.55, 8.9);
      ctx.fillRect(FIELD_WIDTH - 1.15, y0 + 0.55, 0.55, 8.9);
    }
    ctx.globalAlpha = 1;
    ctx.save();
    ctx.translate(CENTER_X, y0 + 5);
    if (!far) ctx.rotate(Math.PI);
    ctx.scale(1 / 20, -1 / 20);
    ctx.fillStyle = opts.endText || "#ffffff";
    ctx.font = "900 118px 'Barlow Condensed', 'Arial Narrow', 'Helvetica Neue', Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const label = (home.label || "").toUpperCase();
    const wide = ctx.measureText(label).width;
    const room = (FIELD_WIDTH - 9) * 20;
    const spaced = label.split("").join("\u2009");
    const sp = ctx.measureText(spaced).width;
    const text = sp < room ? spaced : label;
    const tw = sp < room ? sp : wide;
    const k = Math.min(1.9, room / tw);
    ctx.scale(k, 1);
    ctx.globalAlpha = vibrant ? 0.97 : 0.92;
    ctx.fillText(text, 0, 6);
    ctx.restore();
  }

  const snow = opts.snow || 0;
  if (snow) {
    // Snow over everything, heavier off the field, then the lines swept.
    const snowRgb = vibrant ? "244,249,255" : "238,242,247";
    ctx.fillStyle = `rgba(${snowRgb},${snow})`;
    ctx.fillRect(TEX.x0, TEX.y0, TEX.x1 - TEX.x0, TEX.y1 - TEX.y0);
    ctx.fillStyle = `rgba(${snowRgb},${snow * 0.4})`;
    ctx.fillRect(TEX.x0, TEX.y0, -TEX.x0 - 2, TEX.y1 - TEX.y0);
    ctx.fillRect(FIELD_WIDTH + 2, TEX.y0, TEX.x1 - FIELD_WIDTH - 2, TEX.y1 - TEX.y0);
    ctx.fillStyle = pal.b;
    ctx.globalAlpha = 0.8;
    for (let y = 0; y <= 100; y += 5) ctx.fillRect(0, y - 0.5, FIELD_WIDTH, 1);
    ctx.globalAlpha = 0.45;
    for (const hx of [HASH_LEFT, HASH_RIGHT]) ctx.fillRect(hx - 0.45, 0, 0.9, 100);
    ctx.globalAlpha = 0.8;
    ctx.fillRect(-0.5, -10, 1.2, 120);
    ctx.fillRect(FIELD_WIDTH - 0.7, -10, 1.2, 120);
    for (let y = 10; y <= 90; y += 10) {
      ctx.fillRect(9.6, y - 2.4, 2.8, 4.8);
      ctx.fillRect(FIELD_WIDTH - 12.4, y - 2.4, 2.8, 4.8);
    }
    ctx.globalAlpha = 1;
  }
  ctx.fillStyle = pal.line;
  // The six-foot border.
  ctx.fillRect(-2, -12, 2, 124);
  ctx.fillRect(FIELD_WIDTH, -12, 2, 124);
  ctx.fillRect(-2, -12, FIELD_WIDTH + 4, 2);
  ctx.fillRect(-2, 110, FIELD_WIDTH + 4, 2);
  // Yard lines and goal lines.
  const lw = 0.13;
  for (let y = 5; y <= 95; y += 5) ctx.fillRect(0, y - lw / 2, FIELD_WIDTH, lw);
  ctx.fillRect(0, -0.11, FIELD_WIDTH, 0.24);
  ctx.fillRect(0, 99.87, FIELD_WIDTH, 0.24);
  // Hash marks every yard: at the inbounds lines and along both sidelines.
  for (let y = 1; y < 100; y++) {
    if (y % 5 === 0) continue;
    for (const hx of [HASH_LEFT, HASH_RIGHT]) ctx.fillRect(hx - 0.33, y - 0.055, 0.66, 0.11);
    ctx.fillRect(0.25, y - 0.055, 0.66, 0.11);
    ctx.fillRect(FIELD_WIDTH - 0.91, y - 0.055, 0.66, 0.11);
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
        ctx.globalAlpha = 0.95;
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

  // Grain: the turf's blades, and wear down the middle.
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (pal.noise) {
    ctx.fillStyle = ctx.createPattern(noiseTile(256, pal.noise * 2.2), "repeat");
    ctx.fillRect(0, 0, W, H);
  }
  ctx.setTransform(sx, 0, 0, -sy, -TEX.x0 * sx, TEX.y1 * sy);
  const wear = ctx.createLinearGradient(HASH_LEFT - 6, 0, HASH_RIGHT + 6, 0);
  wear.addColorStop(0, "rgba(40,60,20,0)");
  wear.addColorStop(0.5, `rgba(40,60,20,${opts.wear ?? 0.07})`);
  wear.addColorStop(1, "rgba(40,60,20,0)");
  ctx.fillStyle = wear;
  ctx.fillRect(HASH_LEFT - 6, 0, HASH_RIGHT - HASH_LEFT + 12, 100);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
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
  const h = cell * 0.72;
  // (Two digits are set a little narrower, to stay on his back.)
  const w = h * (digits.length > 1 ? 0.48 : 0.54);
  const gap = w * (digits.length > 1 ? 0.18 : 0.22);
  const total = digits.length * w + (digits.length - 1) * gap;
  // A varsity numeral: heavy strokes with cut corners, slab feet and the
  // diagonals a seven-segment figure lacks. Each stroke is a polygon in the
  // digit's box (y up), all wound the same way so one fill joins them.
  const numeral = (d, pad) => {
    const T = w * 0.27;
    const B = h * 0.17;
    const C = T * 0.62;
    const mid = h * 0.5 - B * 0.5;
    const parts = [];
    const poly = (...pts) => {
      const out = [];
      for (let i = 0; i < pts.length; i += 2) {
        const k = out.length;
        if (k && Math.abs(out[k - 2] - pts[i]) < 1e-6 && Math.abs(out[k - 1] - pts[i + 1]) < 1e-6) continue;
        out.push(pts[i], pts[i + 1]);
      }
      const k = out.length;
      if (k > 2 && Math.abs(out[0] - out[k - 2]) < 1e-6 && Math.abs(out[1] - out[k - 1]) < 1e-6) out.length = k - 2;
      parts.push(out);
    };
    const box = (x0, y0, x1, y1) => poly(x0, y0, x1, y0, x1, y1, x0, y1);
    // A stroke from (ax, ay) to (bx, by), `t` thick, cut level at its ends.
    const slant = (ax, ay, bx, by, t) => {
      const half = (t * 0.5 * Math.hypot(bx - ax, by - ay)) / Math.abs(by - ay);
      poly(ax - half, ay, ax + half, ay, bx + half, by, bx - half, by);
    };
    // The bars of a box, with the outer corners cut where asked.
    const top = (cl, cr) => poly(0, h - B, w, h - B, w, h - (cr ? C : 0), w - (cr ? C : 0), h, cl ? C : 0, h, 0, h - (cl ? C : 0));
    const bot = (cl, cr) => poly(cl ? C : 0, 0, w - (cr ? C : 0), 0, w, cr ? C : 0, w, B, 0, B, 0, cl ? C : 0);
    const left = (y0, y1, cb, ct) => poly(0, y0 + (cb ? C : 0), cb ? C : 0, y0, T, y0, T, y1, ct ? C : 0, y1, 0, y1 - (ct ? C : 0));
    const right = (y0, y1, cb, ct) => poly(w - T, y0, w - (cb ? C : 0), y0, w, y0 + (cb ? C : 0), w, y1 - (ct ? C : 0), w - (ct ? C : 0), y1, w - T, y1);
    const bar = (y0) => box(T * 0.5, y0, w - T * 0.5, y0 + B);
    // A slab foot or cap across the end of an upright.
    const foot = (x, y, up) => box(x - T * 0.42, up ? y - B * 0.62 : y, x + T * 1.42, up ? y : y + B * 0.62);
    // A short drop off the free end of a bar.
    const drop = (x, y, down) => box(x, down ? y - B * 0.7 : y, x + T * 0.8, down ? y : y + B * 0.7);
    switch (d) {
      case 0:
        top(1, 1); bot(1, 1); left(0, h, 1, 1); right(0, h, 1, 1);
        break;
      case 1: {
        const x = w * 0.5 - T * 0.5;
        poly(x, 0, x + T, 0, x + T, h, x + T * 0.35, h, x, h - C);
        poly(x - T * 0.85, h - B * 1.9, x + T * 0.4, h - B * 1.2, x + T * 0.4, h, x - T * 0.85, h - B * 0.95);
        foot(x, 0, false);
        break;
      }
      case 2:
        top(1, 1); right(h * 0.6, h, 0, 1); left(h - B * 1.75, h, 0, 1);
        poly(0, B * 0.5, T * 1.25, B * 0.5, w, h * 0.6, w - T, h * 0.6 + B * 0.4);
        bot(0, 0); drop(w - T * 0.8, B, false);
        break;
      case 3:
        top(0, 1); drop(0, h - B, true); right(mid + B * 0.5, h, 1, 1);
        box(w * 0.3, mid, w - T * 0.4, mid + B);
        right(0, mid + B * 0.5, 1, 1); bot(1, 1); left(0, B * 1.75, 1, 0);
        break;
      case 4: {
        const x = w * 0.56;
        const y = h * 0.26;
        box(x, 0, x + T, h);
        slant(T * 0.5, y + B * 0.5, x + T * 0.45, h, T * 0.95);
        box(0, y, w, y + B);
        foot(x, 0, false);
        break;
      }
      case 5:
        top(0, 0); drop(w - T * 0.8, h - B, true); left(mid, h, 0, 0);
        poly(0, mid + B * 0.2, w, mid + B * 0.2, w, mid + B * 1.2 - C, w - C, mid + B * 1.2, 0, mid + B * 1.2);
        right(0, mid + B * 1.2, 1, 1); bot(1, 1); left(0, B * 1.75, 1, 0);
        break;
      case 6:
        top(1, 1); right(h - B * 1.6, h, 0, 1); left(0, h, 1, 1);
        poly(T * 0.5, mid, w, mid, w, mid + B - C, w - C, mid + B, T * 0.5, mid + B);
        right(0, mid + B, 1, 1); bot(1, 1);
        break;
      case 7:
        top(0, 0); drop(0, h - B, true);
        poly(w * 0.2, 0, w * 0.2 + T * 1.1, 0, w, h - B, w - T * 1.15, h - B);
        foot(w * 0.2 + T * 0.05, 0, false);
        break;
      case 8:
        top(1, 1); bot(1, 1); left(mid + B * 0.5, h, 1, 1); right(mid + B * 0.5, h, 1, 1);
        left(0, mid + B * 0.5, 1, 1); right(0, mid + B * 0.5, 1, 1); bar(mid);
        break;
      case 9:
        top(1, 1); right(0, h, 1, 1); left(mid, h, 1, 1); bar(mid);
        bot(1, 1); left(0, B * 1.6, 1, 0);
        break;
      default:
        break;
    }
    ctx.beginPath();
    for (const pts of parts) {
      const m = pts.length / 2;
      let area = 0;
      for (let i = 0; i < m; i++) {
        const j = (i + 1) % m;
        area += pts[i * 2] * pts[j * 2 + 1] - pts[j * 2] * pts[i * 2 + 1];
      }
      if (Math.abs(area) < 1e-9) continue;
      const at = (i) => {
        const k = ((area > 0 ? i : m - 1 - i) % m + m) % m;
        return [pts[k * 2], pts[k * 2 + 1]];
      };
      for (let i = 0; i < m; i++) {
        let [x, y] = at(i);
        if (pad > 0) {
          // Grown outward along the corner's mitre.
          const [ax, ay] = at(i - 1);
          const [bx, by] = at(i + 1);
          const l1 = Math.hypot(x - ax, y - ay) || 1;
          const l2 = Math.hypot(bx - x, by - y) || 1;
          const n1x = (y - ay) / l1, n1y = -(x - ax) / l1;
          const n2x = (by - y) / l2, n2y = -(bx - x) / l2;
          const dot = Math.max(0.35, 1 + n1x * n2x + n1y * n2y);
          // (Never past the digit's own box and its outline.)
          x = Math.max(-pad, Math.min(w + pad, x + ((n1x + n2x) / dot) * pad));
          y = Math.max(-pad, Math.min(h + pad, y + ((n1y + n2y) / dot) * pad));
        }
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
    }
    ctx.fill();
  };
  let x = cx + (cell - total) / 2;
  for (const d of digits) {
    ctx.save();
    // Canvas y runs down; the digit painter draws y up.
    ctx.translate(x, cy + (cell + h) / 2);
    ctx.scale(1, -1);
    if (outline) {
      ctx.fillStyle = outline;
      numeral(d, w * outlineWeight);
    }
    ctx.fillStyle = fill;
    numeral(d, 0);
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
