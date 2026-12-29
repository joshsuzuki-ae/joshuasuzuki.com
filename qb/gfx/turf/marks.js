// The field's markings, carried over from the prototype's turf so both
// draw the same numerals, lettering and yard lines.
import { THREE, FIELD_WIDTH as FW, CENTER_X, HASH_LEFT, HASH_RIGHT } from "../render/shared.js";
import { packChannels } from "../render/assets.js";

export const FONT = "'Gfx Field', 'Arial Narrow', Arial, sans-serif";

// A field numeral, 4 by 6 units with y down: heavy round-cornered strokes
// in the proportions groundskeepers use.
const GLYPHS = {
  0: "M2 .55C1 .55 .55 1.1 .55 2V4C.55 4.9 1 5.45 2 5.45C3 5.45 3.45 4.9 3.45 4V2C3.45 1.1 3 .55 2 .55Z",
  1: "M1.05 1.45C1.75 1.35 2.2 1 2.25 .55V5.45M1.1 5.45H3.35",
  2: "M.6 1.8C.6 .9 1.1 .55 2 .55C2.9 .55 3.4 1 3.4 1.85C3.4 2.7 2.9 3.15 2.2 3.7C1.4 4.3 .6 4.8 .6 5.45H3.45",
  3: "M.6 .55H3.3L1.85 2.45C2.9 2.4 3.45 2.95 3.45 3.95C3.45 4.95 2.9 5.45 1.95 5.45C1.05 5.45 .6 5.05 .55 4.35",
  4: "M2.85 5.45V.55H2.55L.5 4.1H3.6",
  5: "M3.3 .55H.85L.7 2.75C1.05 2.45 1.5 2.3 2 2.3C2.95 2.3 3.45 2.85 3.45 3.85C3.45 4.95 2.9 5.45 1.95 5.45C1.1 5.45 .65 5.1 .55 4.4",
};
export const CELL = { w: 8, h: 3, k: 84 }; // yards, pixels per yard
// Cells: numerals 10 to 50 with the arrow to the right (row 0) and left (row 1).
// r holds the paint and g the overspray.
export function numerals() {
  const { w, h, k } = CELL;
  const cv = document.createElement("canvas");
  cv.width = 3 * w * k; cv.height = 3 * h * k;
  const g = cv.getContext("2d");
  g.fillStyle = "#000"; g.fillRect(0, 0, cv.width, cv.height);
  for (let i = 0; i < 9; i++) {
    const n = i < 5 ? i + 1 : i - 4, d = i < 5 ? 1 : -1;
    g.setTransform(k, 0, 0, k, ((i % 3) + 0.5) * w * k, (Math.floor(i / 3) + 0.5) * h * k);
    const glyph = (n, x, s) => {
      g.save(); g.translate(x - 0.72, -1); g.scale(0.36, 1 / 3);
      g.lineWidth = s; g.lineCap = g.lineJoin = "round";
      g.stroke(new Path2D(GLYPHS[n])); g.restore();
    };
    const all = (grow) => {
      glyph(n, -1.05, 1.05 + grow * 6); glyph(0, 1.05, 1.05 + grow * 6);
      if (n < 5) {
        g.beginPath();
        g.moveTo(d * 2.1, -0.95); g.lineTo(d * 2.1, -0.45); g.lineTo(d * 3.1, -0.7); g.closePath();
        g.fill();
        if (grow) { g.lineWidth = grow * 2; g.stroke(); }
      }
    };
    // Blue: a faint overspray. Red: the paint itself.
    g.globalCompositeOperation = "lighter";
    g.save(); g.translate(100, 0); g.shadowColor = "#00f"; g.shadowBlur = 8; g.shadowOffsetX = -100 * k; g.fillStyle = g.strokeStyle = "#00f"; all(0.04); g.restore();
    g.fillStyle = g.strokeStyle = "#f00"; all(0);
  }
  return packChannels(cv, [0, 2]);
}

// One end zone, read from the field. r: fill. g: outline and shadow. b: trim.
export function endZone(label) {
  const W = 4096, k = W / FW, H = Math.round(10 * k);
  const cv = document.createElement("canvas");
  cv.width = W; cv.height = H;
  const g = cv.getContext("2d");
  g.fillStyle = "#000"; g.fillRect(0, 0, W, H);
  const text = (label || "").toUpperCase();
  g.setTransform(k, 0, 0, k, W / 2, H / 2);
  // Framing: an inset keyline and chevrons at both ends.
  g.fillStyle = g.strokeStyle = "#00f";
  g.lineWidth = 0.14; g.strokeRect(-FW / 2 + 0.7, -4.2, FW - 1.4, 8.4);
  for (const s of [-1, 1]) for (let i = 0; i < 3; i++) {
    const x = s * (FW / 2 - 4.4 + i * 1.05), bw = i === 1 ? 0.6 : 0.3;
    g.beginPath();
    g.moveTo(x, -3.6); g.lineTo(x + s * bw, -3.6); g.lineTo(x + s * (bw + 1.1), 0); g.lineTo(x + s * bw, 3.6); g.lineTo(x, 3.6); g.lineTo(x + s * 1.1, 0); g.fill();
  }
  if (text) {
    g.font = `800 100px ${FONT}`;
    g.textAlign = "center"; g.textBaseline = "alphabetic"; g.lineJoin = "miter"; g.miterLimit = 3;
    const m = g.measureText(text), cap = m.actualBoundingBoxAscent || 70;
    const natural = m.width / cap;
    const w = Math.min(FW - 14, natural * 5.6 * 1.45), h = Math.min(5.6, (w / natural) * 1.25);
    const sy = h / cap, sx = w / m.width;
    const put = (dx, dy, stroke, color) => {
      g.save(); g.translate(dx, dy + h / 2); g.transform(sx, 0, -sx * 0.12, sy, h * 0.06, 0);
      g.fillStyle = g.strokeStyle = color;
      if (stroke) { g.lineWidth = stroke / sy; g.strokeText(text, 0, 0); }
      g.fillText(text, 0, 0); g.restore();
    };
    put(0.2, 0.24, 0.5, "#0f0");
    put(0, 0, 0.5, "#0f0");
    g.globalCompositeOperation = "lighter";
    put(0, 0, 0, "#f00");
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

export const f = (v) => v.toFixed(4);
export const MARKS = /* glsl */ `
// Box-filtered coverage of a band |d| < w along an axis whose pixel is px wide.
float gBand(float d, float w, float px){ px = max(px, 1e-4); return (clamp(d + w, -px * 0.5, px * 0.5) - clamp(d - w, -px * 0.5, px * 0.5)) / px; }
float gEdge(float d, float px){ return clamp(d / max(px, 1e-4) + 0.5, 0.0, 1.0); }
float gNear(float v, float s){ return v - floor(v / s + 0.5) * s; }
float gLines(vec2 p, vec2 ft, float inX, float inY, float inF, float bpx, float onField){
  float lw = 0.06;
  float d5 = gNear(p.y, 5.0), d1 = gNear(p.y, 1.0);
  float field = step(0.5, inY) * gEdge(inX - 0.11, ft.x);
  float ln = gBand(d5, lw, ft.y) * field;
  ln = max(ln, gBand(inY + 0.05, 0.11, ft.y) * onField);
  float hx = min(abs(p.x - ${f(HASH_LEFT)}), abs(p.x - ${f(HASH_RIGHT)}));
  float hs = max(gBand(hx, 0.333, ft.x), gBand(inX - 0.44, 0.333, ft.x));
  ln = max(ln, hs * gBand(d1, lw, ft.y) * field);
  ln = max(ln, gBand(hx, lw, ft.x) * gBand(d5, 0.35, ft.y) * field);
  ln = max(ln, gBand(p.x - ${f(CENTER_X)}, 0.5, ft.x) * gBand(inY - 2.0, lw, ft.y) * onField);
  return max(ln, gBand(inF + 1.0, 1.0, bpx));
}
// Where in the numerals' atlas; mask is 0 outside every cell.
vec2 gNumUv(vec2 p, out float mask){
  bool left = p.x < ${f(CENTER_X)};
  float tens = clamp(floor(p.y / 10.0 + 0.5), 1.0, 9.0);
  vec2 q = p - vec2(left ? 11.0 : ${f(FW - 11)}, tens * 10.0);
  vec2 l = left ? vec2(q.y, -q.x) : vec2(-q.y, q.x);
  float n = tens <= 5.0 ? tens : 10.0 - tens;
  bool right = (tens < 5.0) == left;
  float i = right || tens == 5.0 ? n - 1.0 : n + 4.0;
  vec2 c = clamp(l / vec2(${f(CELL.w)}, ${f(CELL.h)}) + 0.5, 0.01, 0.99);
  mask = step(abs(l.x), ${f(CELL.w / 2 - 0.2)}) * step(abs(l.y), ${f(CELL.h / 2 - 0.1)});
  float col = mod(i, 3.0), row = floor(i / 3.0 + 0.01);
  return (vec2(col, 2.0 - row) + c) / 3.0;
}
vec2 gZoneUv(vec2 p){ return p.y > 50.0 ? vec2(p.x / ${f(FW)}, (p.y - 100.0) / 10.0) : vec2(1.0 - p.x / ${f(FW)}, -p.y / 10.0); }
vec2 gFieldUv(vec2 p){ return (p - vec2(-17.33, -28.0)) / vec2(88.0, 156.0); }
`;
