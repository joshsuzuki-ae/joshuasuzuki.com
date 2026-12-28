import { FIELD_WIDTH, CENTER_X, HASH_LEFT, HASH_RIGHT } from "../sim/field.js";

// The painted field, top down, in field coordinates (yards). One painter
// for every look; each look brings its own palette.
export const TEX = { x0: -16, x1: FIELD_WIDTH + 16, y0: -26, y1: 126 };

export const PALETTES = {
  day: { a: "#508838", b: "#41702d", apron: "#37652b", line: "#f2f3ec", noise: 0.05 },
  dusk: { a: "#568432", b: "#446c29", apron: "#3e6227", line: "#f8efe0", noise: 0.05 },
  night: { a: "#2f6f2a", b: "#245821", apron: "#1d481e", line: "#f4f6f4", noise: 0.04 },
  fpDay: { a: "#448536", b: "#326c2a", apron: "#2a5e25", line: "#f6f7f1", noise: 0.045 },
  fpDusk: { a: "#488433", b: "#356a27", apron: "#2d5d23", line: "#f8f3e8", noise: 0.045 },
  fpNight: { a: "#2b712a", b: "#1f5920", apron: "#1a491d", line: "#f5f7f5", noise: 0.04 },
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

// Yard numerals: athletic block figures drawn as outlines, so the field
// never waits on a font. Each is laid out in a box 10 wide and 15 tall (y
// up): an outer outline and the counters cut out of it. "M x y", "L x y",
// "Q cx cy x y" and "Z".
const YARD = {
  0: "M3 0 L7 0 Q10 0 10 3 L10 12 Q10 15 7 15 L3 15 Q0 15 0 12 L0 3 Q0 0 3 0 Z M3.6 2.7 Q3.1 2.7 3.1 3.2 L3.1 11.8 Q3.1 12.3 3.6 12.3 L6.4 12.3 Q6.9 12.3 6.9 11.8 L6.9 3.2 Q6.9 2.7 6.4 2.7 Z",
  1: "M1.2 0 L9.2 0 L9.2 2.6 L6.9 2.6 L6.9 15 L3.6 15 L0.8 12.4 L0.8 9.6 L3.6 11.2 L3.6 2.6 L1.2 2.6 Z",
  2: "M0 0 L10 0 L10 2.8 L4.4 2.8 L8.6 7 Q10 8.4 10 10.4 L10 12 Q10 15 7 15 L3 15 Q0 15 0 12 L0 10.2 L3.1 10.2 L3.1 11.8 Q3.1 12.3 3.6 12.3 L6.4 12.3 Q6.9 12.3 6.9 11.8 L6.9 10.6 Q6.9 9.9 6.3 9.3 L0 3.2 Z",
  3: "M3 0 L7 0 Q10 0 10 3 L10 5.6 Q10 7.2 8.4 7.8 Q10 8.4 10 10 L10 12 Q10 15 7 15 L3 15 Q0 15 0 12 L0 10.8 L3.1 10.8 L3.1 11.8 Q3.1 12.3 3.6 12.3 L6.4 12.3 Q6.9 12.3 6.9 11.8 L6.9 9.6 Q6.9 9.1 6.4 9.1 L3.4 9.1 L3.4 6.5 L6.4 6.5 Q6.9 6.5 6.9 6 L6.9 3.2 Q6.9 2.7 6.4 2.7 L3.6 2.7 Q3.1 2.7 3.1 3.2 L3.1 4.4 L0 4.4 L0 3 Q0 0 3 0 Z",
  4: "M5.6 0 L8.6 0 L8.6 3.2 L10 3.2 L10 5.8 L8.6 5.8 L8.6 15 L5.4 15 L0 6.2 L0 3.2 L5.6 3.2 Z M2.9 5.8 L5.6 5.8 L5.6 10.4 Z",
  5: "M3 0 L7 0 Q10 0 10 3 L10 6.6 Q10 9.6 7 9.6 L3.2 9.6 L3.2 12.3 L9.6 12.3 L9.6 15 L0.3 15 L0.3 6.9 L6.4 6.9 Q6.9 6.9 6.9 6.4 L6.9 3.2 Q6.9 2.7 6.4 2.7 L3.6 2.7 Q3.1 2.7 3.1 3.2 L3.1 4.6 L0 4.6 L0 3 Q0 0 3 0 Z",
  6: "M3 0 L7 0 Q10 0 10 3 L10 6.4 Q10 9.2 7.2 9.2 L3.1 9.2 L3.1 11.8 Q3.1 12.3 3.6 12.3 L6.4 12.3 Q6.9 12.3 6.9 11.8 L6.9 11 L10 11 L10 12 Q10 15 7 15 L3 15 Q0 15 0 12 L0 3 Q0 0 3 0 Z M3.6 2.7 Q3.1 2.7 3.1 3.2 L3.1 6 Q3.1 6.5 3.6 6.5 L6.4 6.5 Q6.9 6.5 6.9 6 L6.9 3.2 Q6.9 2.7 6.4 2.7 Z",
  7: "M2.2 0 L5.6 0 L10 12.2 L10 15 L0 15 L0 12.2 L6.6 12.2 Z",
  8: "M3 0 L7 0 Q10 0 10 3 L10 5.6 Q10 7.2 8.6 7.8 Q10 8.4 10 10 L10 12 Q10 15 7 15 L3 15 Q0 15 0 12 L0 10 Q0 8.4 1.4 7.8 Q0 7.2 0 5.6 L0 3 Q0 0 3 0 Z M3.6 2.7 Q3.1 2.7 3.1 3.2 L3.1 5.9 Q3.1 6.4 3.6 6.4 L6.4 6.4 Q6.9 6.4 6.9 5.9 L6.9 3.2 Q6.9 2.7 6.4 2.7 Z M3.6 9.1 Q3.1 9.1 3.1 9.6 L3.1 11.8 Q3.1 12.3 3.6 12.3 L6.4 12.3 Q6.9 12.3 6.9 11.8 L6.9 9.6 Q6.9 9.1 6.4 9.1 Z",
};
YARD[9] = YARD[6].replace(/(-?[\d.]+) (-?[\d.]+)/g, (_, x, y) => `${+(10 - x).toFixed(2)} ${+(15 - y).toFixed(2)}`);

// The outline of yard numeral `d` as commands in its 10 by 15 box.
const yardShapes = {};
export function yardShape(d) {
  if (yardShapes[d]) return yardShapes[d];
  const words = (YARD[d] || YARD[0]).match(/[MLQZ]|-?[\d.]+/g);
  const out = [];
  for (let i = 0; i < words.length; ) {
    const op = words[i++];
    const n = op === "Q" ? 4 : op === "Z" ? 0 : 2;
    out.push([op, ...words.slice(i, i + n).map(Number)]);
    i += n;
  }
  return (yardShapes[d] = out);
}

// One yard numeral with its lower left corner at (x, y), `w` wide and `h`
// tall, y up.
export function yardDigit(ctx, d, x, y, w, h) {
  const kx = w / 10;
  const ky = h / 15;
  ctx.beginPath();
  for (const [op, a, b, c, e] of yardShape(d)) {
    if (op === "M") ctx.moveTo(x + a * kx, y + b * ky);
    else if (op === "L") ctx.lineTo(x + a * kx, y + b * ky);
    else if (op === "Q") ctx.quadraticCurveTo(x + a * kx, y + b * ky, x + c * kx, y + e * ky);
    else ctx.closePath();
  }
  ctx.fill("evenodd");
}

// Block capitals for the end zones, as the middle of each stroke in a box 4
// wide and 6 tall (y up). Strokes are separated by "|".
const LETTERS = {
  A: "0,0 0,4.6 1.4,6 2.6,6 4,4.6 4,0|0,2.4 4,2.4",
  B: "0,0 0,6 3.2,6 4,5.2 4,3.8 3.2,3.1 0,3.1|3.2,3.1 4,2.4 4,0.8 3.2,0 0,0",
  C: "4,5 3,6 1,6 0,5 0,1 1,0 3,0 4,1",
  D: "0,0 0,6 2.8,6 4,4.8 4,1.2 2.8,0 0,0",
  E: "4,6 0,6 0,0 4,0|0,3.1 3.2,3.1",
  F: "4,6 0,6 0,0|0,3.1 3.2,3.1",
  G: "4,5 3,6 1,6 0,5 0,1 1,0 3,0 4,1 4,2.8 2.2,2.8",
  H: "0,0 0,6|4,0 4,6|0,3.1 4,3.1",
  I: "2,0 2,6|0.8,6 3.2,6|0.8,0 3.2,0",
  J: "4,6 4,1 3,0 1,0 0,1 0,1.8",
  K: "0,0 0,6|4,6 0.4,2.8|1.6,3.8 4,0",
  L: "0,6 0,0 4,0",
  M: "0,0 0,6 2,3 4,6 4,0",
  N: "0,0 0,6 4,0 4,6",
  O: "1,0 3,0 4,1 4,5 3,6 1,6 0,5 0,1 1,0",
  P: "0,0 0,6 3.2,6 4,5.2 4,3.6 3.2,2.8 0,2.8",
  Q: "1,0 3,0 4,1 4,5 3,6 1,6 0,5 0,1 1,0|2.4,1.4 4.3,-0.4",
  R: "0,0 0,6 3.2,6 4,5.2 4,3.6 3.2,2.8 0,2.8|2.2,2.8 4,0",
  S: "4,5.2 3.2,6 0.8,6 0,5.2 0,3.9 0.8,3.1 3.2,3.1 4,2.3 4,0.8 3.2,0 0.8,0 0,0.8",
  T: "0,6 4,6|2,6 2,0",
  U: "0,6 0,1 1,0 3,0 4,1 4,6",
  V: "0,6 2,0 4,6",
  W: "0,6 0.9,0 2,3.6 3.1,0 4,6",
  X: "0,6 4,0|4,6 0,0",
  Y: "0,6 2,3 4,6|2,3 2,0",
  Z: "0,6 4,6 0,0 4,0",
  ".": "0.4,0 0.6,0",
  "'": "0.5,6 0.5,4.6",
  "-": "0.6,3 3.4,3",
};
const LETTER_WIDE = { I: 2.4, M: 4.8, W: 4.8, ".": 1, "'": 1, " ": 2.2 };
export const letterWidth = (ch) => LETTER_WIDE[ch] ?? 4;

// Lays `text` out across `room` yards in capitals `tall` yards high: how big
// each unit is and how far apart the letters stand. Letters keep their
// proportions; spacing takes up what room is left.
export function endZoneLayout(text, room, tall) {
  const chars = [...String(text || "").toUpperCase()].filter((ch) => ch === " " || LETTERS[ch]);
  const weight = 1.25;
  const units = chars.reduce((sum, ch) => sum + letterWidth(ch) + weight, 0);
  const gaps = Math.max(1, chars.length - 1);
  const least = 1.1;
  const k = Math.min(tall / (6 + weight), room / Math.max(1, units + gaps * least));
  const gap = Math.max(least, Math.min(3.2, (room / k - units) / gaps));
  return { chars, k, gap, weight, width: (units + gaps * gap) * k };
}

function endZoneText(ctx, layout, color, width) {
  const { chars, k, gap, weight } = layout;
  let x = -layout.width / 2;
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = "square";
  ctx.lineJoin = "miter";
  ctx.miterLimit = 2;
  ctx.beginPath();
  for (const ch of chars) {
    const wide = letterWidth(ch);
    const left = x + (weight / 2) * k;
    const sx = ch === "." || ch === "'" ? 1 : wide / 4;
    if (LETTERS[ch])
      for (const stroke of LETTERS[ch].split("|")) {
        stroke.split(" ").forEach((pt, i) => {
          const [px, py] = pt.split(",").map(Number);
          const X = left + px * sx * k;
          const Y = (py - 3) * k;
          if (i) ctx.lineTo(X, Y);
          else ctx.moveTo(X, Y);
        });
      }
    x += (wide + weight + gap) * k;
  }
  ctx.stroke();
}

function dice(seed) {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0), seed / 4294967296);
}

// Smooth value noise over a `n` by `n` lattice that repeats, read at (x, y)
// in lattice cells.
function lattice(n, seed) {
  const rnd = dice(seed);
  const v = Float32Array.from({ length: n * n }, rnd);
  return (x, y) => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const fx = x - xi;
    const fy = y - yi;
    const ux = fx * fx * (3 - 2 * fx);
    const uy = fy * fy * (3 - 2 * fy);
    const at = (i, j) => v[(((j % n) + n) % n) * n + (((i % n) + n) % n)];
    const top = at(xi, yi) + (at(xi + 1, yi) - at(xi, yi)) * ux;
    const low = at(xi, yi + 1) + (at(xi + 1, yi + 1) - at(xi, yi + 1)) * ux;
    return top + (low - top) * uy;
  };
}

function smallCanvas(w, h) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

// A picture of `w` by `h` pixels from `fill(x, y, out)`, x and y in 0..1.
function picture(w, h, fill) {
  const c = smallCanvas(w, h);
  const g = c.getContext("2d");
  const img = g.createImageData(w, h);
  const out = [0, 0, 0, 0];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      fill(x / w, y / h, out);
      const o = (y * w + x) * 4;
      img.data[o] = out[0];
      img.data[o + 1] = out[1];
      img.data[o + 2] = out[2];
      img.data[o + 3] = out[3];
    }
  g.putImageData(img, 0, 0);
  return c;
}

const rgbOf = (hex) => {
  const n = parseInt(String(hex).replace("#", ""), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

// The grass itself, a few pixels to a yard: five-yard mowing bands with soft
// edges, a faint cross cut, and broad patches of lighter and darker growth.
function grassPicture(pal) {
  const A = rgbOf(pal.a);
  const B = rgbOf(pal.b);
  const E = rgbOf(pal.apron);
  const broad = lattice(32, 11);
  const mid = lattice(64, 23);
  const warm = lattice(16, 37);
  const spanX = TEX.x1 - TEX.x0;
  const spanY = TEX.y1 - TEX.y0;
  return picture(256, 456, (u, v, out) => {
    const x = TEX.x0 + u * spanX;
    const y = TEX.y1 - v * spanY;
    const inside = x >= 0 && x <= FIELD_WIDTH && y >= -10 && y <= 110;
    let r;
    let g;
    let b;
    if (inside) {
      // 0 on a dark band, 1 on a light one, eased across each edge.
      const band = (y + 10) / 5;
      const i = Math.floor(band);
      const f = band - i;
      const here = i & 1 ? 0 : 1;
      const edge = 0.035;
      let k = here;
      if (f < edge) k = 0.5 + (here - 0.5) * (f / edge);
      else if (f > 1 - edge) k = 0.5 + (here - 0.5) * ((1 - f) / edge);
      // A gentle swell across each band from the mower's pass.
      k += (here ? 1 : -1) * 0.12 * Math.sin(f * Math.PI);
      const cross = Math.floor(x / (FIELD_WIDTH / 6)) & 1 ? 0.08 : -0.08;
      k = Math.max(-0.2, Math.min(1.2, k + cross));
      r = B[0] + (A[0] - B[0]) * k;
      g = B[1] + (A[1] - B[1]) * k;
      b = B[2] + (A[2] - B[2]) * k;
    } else [r, g, b] = E;
    const n = broad(x / 16, y / 16) * 0.6 + mid(x / 5, y / 5) * 0.4;
    const lift = 0.84 + Math.max(0, Math.min(1, (n - 0.25) / 0.5)) * 0.3;
    const hue = (warm(x / 20, y / 20) - 0.5) * 22;
    out[0] = r * lift + hue;
    out[1] = g * lift;
    out[2] = b * lift - hue * 0.5;
    out[3] = 255;
  });
}

// Fine grain of blades, laid faintly over the grass and the paint on it:
// a dense, even mottle of short blades leaning one way.
function grainTile(size, strength) {
  const rnd = dice(1234567);
  const v = new Float32Array(size * size);
  for (let i = 0; i < v.length; i++) v[i] = rnd();
  const at = (x, y) => v[((y + size) % size) * size + ((x + size) % size)];
  const clump = lattice(16, 99);
  return picture(size, size, (u, w, out) => {
    const x = Math.round(u * size);
    const y = Math.round(w * size);
    const blade = (at(x, y) + at(x, y - 1) + at(x, y - 2) + at(x + 1, y - 3)) / 4;
    const k = (blade - 0.5) * 2.4 + (clump((x / size) * 16, (y / size) * 16) - 0.5) * 0.5;
    const light = k > 0;
    out[0] = light ? 214 : 10;
    out[1] = light ? 232 : 30;
    out[2] = light ? 170 : 8;
    out[3] = Math.min(1, Math.abs(k) * strength * 1.6) * 255;
  });
}

// Where snow lies: an even cover with soft shading, worn thinner in a narrow
// band between the hashes and along the sidelines.
function snowPicture(snow, rgb) {
  const broad = lattice(32, 71);
  const mid = lattice(64, 83);
  const fine = lattice(128, 97);
  const grit = lattice(256, 113);
  const spanX = TEX.x1 - TEX.x0;
  const spanY = TEX.y1 - TEX.y0;
  const clamp = (v) => Math.max(0, Math.min(1, v));
  const half = (HASH_RIGHT - HASH_LEFT) / 2;
  return picture(640, 1140, (u, v, out) => {
    const x = TEX.x0 + u * spanX;
    const y = TEX.y1 - v * spanY;
    const wander = (mid(x / 4, y / 4) - 0.5) * 1.6;
    const along = clamp((y + 2) / 6) * clamp((102 - y) / 6);
    const middle = clamp((half + 0.6 - Math.abs(x - CENTER_X) + wander) / 3.2) * along * (0.6 + 0.4 * clamp((broad(x / 6, y / 6) - 0.3) / 0.4));
    const side = x < CENTER_X ? -x : x - FIELD_WIDTH;
    const bench = clamp((y - 24) / 8) * clamp((76 - y) / 8);
    const edge = clamp(1 - Math.abs(side - 5.5 + wander) / 4) * bench;
    const rim = clamp(1 - Math.abs(side - 2.6 + wander * 0.4) / 1.4) * along;
    const trod = Math.max(middle, edge * 0.85, rim * 0.45);
    const scuff = clamp((fine(x / 0.24, y / 0.24) * 0.5 + grit(x / 0.14, y / 0.14) * 0.5 - 0.52) / 0.12);
    const cover = 0.97 - trod * (0.12 + 0.5 * scuff) + (snow - 0.65) * 0.1;
    const shade = 0.9 + (broad(x / 12, y / 12) - 0.5) * 0.09 + (mid(x / 2.5, y / 2.5) - 0.5) * 0.06 + (grit(x / 0.2, y / 0.2) - 0.5) * 0.03 - trod * 0.07;
    out[0] = rgb[0] * shade;
    out[1] = rgb[1] * shade;
    out[2] = rgb[2] * shade;
    out[3] = clamp(cover) * 255;
  });
}

// Small scuffs and footprints through the snow, most of them between the
// hashes and in front of the benches.
function footprints(ctx) {
  const rnd = dice(4242);
  const width = HASH_RIGHT - HASH_LEFT;
  const spread = () => (rnd() + rnd() + rnd()) / 1.5 - 1;
  const print = (x, y, a, r) => {
    ctx.moveTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
    ctx.ellipse(x, y, r, r * 0.45, a, 0, Math.PI * 2);
  };
  ctx.fillStyle = "rgb(72,94,56)";
  for (let k = 0; k < 3; k++) {
    ctx.globalAlpha = 0.3 + k * 0.13;
    ctx.beginPath();
    for (let i = 0; i < 1400; i++) {
      const x = CENTER_X + spread() * (width / 2 + 0.8);
      print(x, 1 + rnd() * 98, rnd() * Math.PI, 0.07 + rnd() * 0.09);
    }
    for (let i = 0; i < 250; i++) {
      const off = 2.6 + spread() * 1.2;
      print(i % 2 ? -off : FIELD_WIDTH + off, 1 + rnd() * 98, rnd() * Math.PI, 0.06 + rnd() * 0.07);
    }
    for (let i = 0; i < 450; i++) {
      const off = 5.5 + spread() * 3.5;
      const x = i % 2 ? -off : FIELD_WIDTH + off;
      print(x, 26 + rnd() * 48, rnd() * Math.PI, 0.08 + rnd() * 0.1);
    }
    ctx.fill();
  }
  // A few short trails of footprints out on the open snow.
  ctx.fillStyle = "rgb(110,120,118)";
  ctx.globalAlpha = 0.3;
  ctx.beginPath();
  for (let t = 0; t < 40; t++) {
    let x = 2 + rnd() * (FIELD_WIDTH - 4);
    let y = 4 + rnd() * 92;
    let a = rnd() * Math.PI * 2;
    const steps = 4 + Math.floor(rnd() * 5);
    for (let i = 0; i < steps; i++) {
      a += (rnd() - 0.5) * 0.5;
      x += Math.cos(a) * 0.55;
      y += Math.sin(a) * 0.55;
      if (x < 0.3 || x > FIELD_WIDTH - 0.3 || y < 0.3 || y > 99.7) break;
      const side = i % 2 ? 0.1 : -0.1;
      print(x - Math.sin(a) * side, y + Math.cos(a) * side, a, 0.13);
    }
  }
  ctx.fill();
  ctx.globalAlpha = 1;
}

// A thin darker rim under the white paint, so it reads on snow.
const SNOW_RIM = "rgb(52,72,50)";
function snowRims(ctx) {
  ctx.fillStyle = SNOW_RIM;
  ctx.globalAlpha = 0.8;
  for (let y = 5; y <= 95; y += 5) ctx.fillRect(0, y - 0.2, FIELD_WIDTH, 0.4);
  ctx.fillRect(0, -0.22, FIELD_WIDTH, 0.46);
  ctx.fillRect(0, 99.76, FIELD_WIDTH, 0.46);
  ctx.globalAlpha = 0.55;
  for (let y = 1; y < 100; y++) {
    if (y % 5 === 0) continue;
    for (const hx of [HASH_LEFT, HASH_RIGHT]) ctx.fillRect(hx - 0.4, y - 0.12, 0.8, 0.24);
    ctx.fillRect(0.18, y - 0.12, 0.8, 0.24);
    ctx.fillRect(FIELD_WIDTH - 0.98, y - 0.12, 0.8, 0.24);
  }
  ctx.globalAlpha = 1;
}

// The team area's painted edge, just in front of where the coaches stand
// (sideline.js's TEAM_AREA).
export const TEAM_LINE = { off: 2.35, from: 30, to: 70 };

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
  const toField = () => ctx.setTransform(sx, 0, 0, -sy, -TEX.x0 * sx, TEX.y1 * sy);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.fillStyle = pal.apron;
  ctx.fillRect(0, 0, W, H);
  const grass = grassPicture(pal);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(grass, 0, 0, W, H);
  grass.width = grass.height = 0;
  // Field coordinates from here on, y up the canvas.
  toField();

  // End zones in the home colors, the city across them.
  const home = opts.home;
  const vibrant = !!opts.vibrant;
  const label = endZoneLayout(home.label, FIELD_WIDTH - 8, 5.6);
  const [pr, pg, pb] = rgbOf(home.primary);
  const pale = (pr * 0.299 + pg * 0.587 + pb * 0.114) / 255 > 0.62;
  const ink = opts.endText || (pale ? "#14181f" : "#ffffff");
  const edge = home.secondary && home.secondary.toLowerCase() !== ink ? home.secondary : "#14181f";
  for (const far of [true, false]) {
    const y0 = far ? 100 : -10;
    ctx.fillStyle = home.primary;
    ctx.globalAlpha = vibrant ? 0.93 : 0.9;
    ctx.fillRect(0, y0, FIELD_WIDTH, 10);
    // The mowing shows through the paint.
    ctx.fillStyle = "#000000";
    ctx.globalAlpha = 0.07;
    ctx.fillRect(0, y0 + 5, FIELD_WIDTH, 5);
    if (home.secondary) {
      ctx.fillStyle = home.secondary;
      ctx.globalAlpha = vibrant ? 0.85 : 0.75;
      ctx.fillRect(0.7, y0 + 0.6, 0.5, 8.8);
      ctx.fillRect(FIELD_WIDTH - 1.2, y0 + 0.6, 0.5, 8.8);
    }
    ctx.globalAlpha = 1;
    ctx.save();
    ctx.translate(CENTER_X, y0 + 5);
    if (!far) ctx.rotate(Math.PI);
    const w = label.weight * label.k;
    ctx.globalAlpha = 0.9;
    endZoneText(ctx, label, edge, w + 0.42);
    ctx.globalAlpha = 0.96;
    endZoneText(ctx, label, ink, w);
    ctx.restore();
  }

  const snow = opts.snow || 0;
  if (snow) {
    const cover = snowPicture(snow, vibrant ? [244, 249, 255] : [238, 242, 247]);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(cover, 0, 0, W, H);
    cover.width = cover.height = 0;
    toField();
    footprints(ctx);
    snowRims(ctx);
  }
  ctx.fillStyle = pal.line;
  ctx.globalAlpha = 0.94;
  // The six-foot border.
  ctx.fillRect(-2, -12, 2, 124);
  ctx.fillRect(FIELD_WIDTH, -12, 2, 124);
  ctx.fillRect(0, -12, FIELD_WIDTH, 2);
  ctx.fillRect(0, 110, FIELD_WIDTH, 2);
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
  for (let y = 5; y <= 95; y += 5)
    for (const hx of [HASH_LEFT, HASH_RIGHT]) {
      ctx.fillRect(hx - 0.055, y - 0.4, 0.11, 0.4 - lw / 2);
      ctx.fillRect(hx - 0.055, y + lw / 2, 0.11, 0.4 - lw / 2);
    }
  // Try lines.
  ctx.fillRect(CENTER_X - 0.5, 1.95, 1, 0.11);
  ctx.fillRect(CENTER_X - 0.5, 97.95, 1, 0.11);

  // Numbers every ten yards, read from the near sideline, with arrows
  // toward the nearer goal line.
  if (opts.numbers !== false) {
    const dw = 1.3;
    const dh = 2;
    const gap = 0.4;
    for (let y = 10; y <= 90; y += 10) {
      const n = y <= 50 ? y : 100 - y;
      const tens = Math.floor(n / 10);
      for (const left of [true, false]) {
        ctx.save();
        if (left) ctx.transform(0, -1, 1, 0, 11, y);
        else ctx.transform(0, 1, -1, 0, FIELD_WIDTH - 11, y);
        for (const [d, x] of [[tens, -gap - dw], [0, gap]]) {
          if (snow) {
            ctx.fillStyle = ctx.strokeStyle = SNOW_RIM;
            ctx.globalAlpha = 0.85;
            ctx.lineWidth = 0.3;
            ctx.lineJoin = "round";
            yardDigit(ctx, d, x, -dh / 2, dw, dh);
            ctx.stroke();
            ctx.fillStyle = pal.line;
            ctx.globalAlpha = 0.94;
            ctx.fill("evenodd");
          } else yardDigit(ctx, d, x, -dh / 2, dw, dh);
        }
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
          if (snow) {
            ctx.globalAlpha = 0.85;
            ctx.stroke();
            ctx.globalAlpha = 0.94;
          }
          ctx.fill();
        }
        ctx.restore();
      }
    }
  }
  // Team areas: a broken line along the front of each, between the 30s.
  ctx.globalAlpha = 0.6;
  for (const x of [-TEAM_LINE.off - 0.1, FIELD_WIDTH + TEAM_LINE.off - 0.1])
    for (let y = TEAM_LINE.from; y < TEAM_LINE.to; y += 1.5) ctx.fillRect(x, y, 0.16, 0.9);
  ctx.globalAlpha = 1;

  // Grain: the turf's blades, showing a little through the paint too, and
  // wear down the middle.
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (pal.noise) {
    const tile = grainTile(256, pal.noise * (snow ? 0.8 : 1.4));
    ctx.fillStyle = ctx.createPattern(tile, "repeat");
    ctx.fillRect(0, 0, W, H);
    tile.width = tile.height = 0;
  }
  toField();
  const wear = ctx.createLinearGradient(HASH_LEFT - 6, 0, HASH_RIGHT + 6, 0);
  wear.addColorStop(0, "rgba(60,62,24,0)");
  wear.addColorStop(0.5, `rgba(60,62,24,${opts.wear ?? 0.07})`);
  wear.addColorStop(1, "rgba(60,62,24,0)");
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
