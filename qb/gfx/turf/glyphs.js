// Numerals and end zone lettering, drawn straight from outlines into one
// texture. No canvas is touched and nothing is read back.
//
// r: signed distance to the edge (0.5 on it, more inside), for crisp edges
//    up close.
// g: share of the texel the fill covers, which filters true far off.
// b: the same for the outline and drop shadow around end zone letters, or
//    for the overspray around numerals.
import { THREE } from "../render/shared.js";
import { OUTLINES, SPACE } from "./outlines.js";

const CAP = 600;
// Texels. The lettering fills the lower rows, the numerals the upper.
export const ATLAS = { w: 1536, h: 512, text: 288, cell: [192, 224], digit: 80 };
// Yards of distance either side of an edge that r can hold.
export const RANGE = { text: 0.6, digit: 0.2 };
export const EDGE = { line: 0.24, dx: 0.2, dy: -0.26 };

// Edges of a run of contours, as x0 y0 x1 y1 in the target's own units.
function edgesOf(contours, put, out) {
  for (const c of contours) {
    const n = c.length / 2;
    let [ax, ay] = put(c[(n - 1) * 2], c[(n - 1) * 2 + 1]);
    for (let i = 0; i < n; i++) {
      const [bx, by] = put(c[i * 2], c[i * 2 + 1]);
      if (ax !== bx || ay !== by) out.push(ax, ay, bx, by);
      ax = bx; ay = by;
    }
  }
  return out;
}

// Signed distance in yards at the centre of each texel of a w by h block
// whose texels are sx by sy yards. Edges are in yards from the block's corner.
function distance(edges, w, h, sx, sy, range) {
  const inside = new Uint8Array(w * h), dist = new Float32Array(w * h).fill(range * range);
  const rows = Array.from({ length: h }, () => []);
  for (let e = 0; e < edges.length; e += 4) {
    const x0 = edges[e], y0 = edges[e + 1], x1 = edges[e + 2], y1 = edges[e + 3];
    if (y0 !== y1) {
      const lo = Math.max(0, Math.ceil(Math.min(y0, y1) / sy - 0.5)), hi = Math.min(h - 1, Math.ceil(Math.max(y0, y1) / sy - 0.5) - 1);
      const k = (x1 - x0) / (y1 - y0), dir = y1 > y0 ? 1 : -1;
      for (let r = lo; r <= hi; r++) rows[r].push(x0 + ((r + 0.5) * sy - y0) * k, dir);
    }
    // Nearest distance to this edge for the texels around it.
    const ex = x1 - x0, ey = y1 - y0, inv = 1 / (ex * ex + ey * ey);
    const ra = Math.max(0, Math.floor((Math.min(y0, y1) - range) / sy)), rb = Math.min(h - 1, Math.ceil((Math.max(y0, y1) + range) / sy));
    const xa = Math.min(x0, x1) - range, xb = Math.max(x0, x1) + range;
    for (let r = ra; r <= rb; r++) {
      const py = (r + 0.5) * sy;
      // Only the stretch of the edge within reach of this row.
      let ca = xa, cb = xb;
      if (Math.abs(ey) > 1e-6) {
        const t0 = Math.min(1, Math.max(0, (py - range - y0) / ey)), t1 = Math.min(1, Math.max(0, (py + range - y0) / ey));
        const u = x0 + ex * t0, v = x0 + ex * t1;
        ca = Math.min(u, v) - range; cb = Math.max(u, v) + range;
      }
      const c0 = Math.max(0, Math.floor(ca / sx)), c1 = Math.min(w - 1, Math.ceil(cb / sx));
      const dy = py - y0;
      for (let c = c0, i = r * w + c0; c <= c1; c++, i++) {
        const dx = (c + 0.5) * sx - x0;
        let t = (dx * ex + dy * ey) * inv;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const qx = dx - ex * t, qy = dy - ey * t, d = qx * qx + qy * qy;
        if (d < dist[i]) dist[i] = d;
      }
    }
  }
  const order = [];
  for (let r = 0; r < h; r++) {
    const row = rows[r];
    if (!row.length) continue;
    order.length = 0;
    for (let i = 0; i < row.length; i += 2) order.push(i);
    order.sort((a, b) => row[a] - row[b]);
    let wind = 0;
    for (let j = 0; j < order.length - 1; j++) {
      wind += row[order[j] + 1];
      if (!wind) continue;
      const a = Math.max(0, Math.ceil(row[order[j]] / sx - 0.5)), b = Math.min(w, Math.ceil(row[order[j + 1]] / sx - 0.5));
      if (b > a) inside.fill(1, r * w + a, r * w + b);
    }
  }
  for (let i = 0; i < dist.length; i++) dist[i] = inside[i] ? Math.sqrt(dist[i]) : -Math.sqrt(dist[i]);
  return dist;
}

const byte = (v) => (v <= 0 ? 0 : v >= 1 ? 255 : (v * 255 + 0.5) | 0);

// The numerals never change, so they are drawn once.
let digits = null;
export function drawDigits() {
  if (digits) return digits;
  const { w, h, text } = ATLAS, [cw, ch] = ATLAS.cell, s = 1 / ATLAS.digit, R = RANGE.digit;
  digits = new Uint8Array(w * (h - text) * 4);
  for (let n = 0; n < 6; n++) {
    const ox = (cw * s - 4 / 3) / 2, oy = (ch * s - 2) / 2;
    const d = distance(edgesOf(OUTLINES[n][1], (x, y) => [ox + x / 300, oy + y / 300], []), cw, ch, s, s, R);
    for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
      const v = d[y * cw + x], o = (y * w + n * cw + x) * 4;
      digits[o] = byte(0.5 + v / (2 * R));
      digits[o + 1] = byte(0.5 + v / s);
      digits[o + 2] = byte(0.5 + (v + 0.04) / 0.14);
      digits[o + 3] = 255;
    }
  }
  return digits;
}

// What is painted in the end zone for a team's label.
export const paintedName = (label) => String(label || "").replace(/\s+(Powder|Royal|Blue|Green)$/i, "").toUpperCase().trim();

// Size of the lettering in yards and where each letter starts.
export function setLine(label, room = 34, tall = 5.4) {
  const chars = [...paintedName(label)].filter((c) => c === " " || OUTLINES[c]);
  const track = 0.07 * CAP;
  let run = 0;
  const at = [];
  for (const c of chars) {
    if (c === " ") { run += SPACE * 1.1; continue; }
    at.push({ c, x: run });
    run += OUTLINES[c][0] + track;
  }
  run = Math.max(1, run - track);
  const natural = run / CAP;
  const width = Math.min(room, natural * tall * 1.4);
  const height = Math.min(tall, (width / natural) * 1.2);
  return { at, width, height, kx: width / run, ky: height / CAP, slant: 0.12 };
}

// -> { texture, box: [x0, y0, 1/w, 1/h] in yards from the end zone's middle, half }
export function paintGlyphs(label) {
  const { w, h, text } = ATLAS;
  const data = new Uint8Array(w * h * 4);
  data.set(drawDigits(), w * text * 4);
  const L = setLine(label);
  let box = [0, 0, 0, 0], half = 0;
  if (L.at.length) {
    const pad = RANGE.text + 0.35;
    const bw = L.width + L.slant * L.height + 2 * pad, bh = L.height + 2 * pad;
    const sx = bw / w, sy = bh / text, R = RANGE.text;
    const x0 = (bw - L.width) / 2, y0 = pad;
    const edges = [];
    for (const { c, x } of L.at) edgesOf(OUTLINES[c][1], (gx, gy) => [x0 + (x + gx) * L.kx + (gy * L.ky - L.height / 2) * L.slant, y0 + gy * L.ky], edges);
    const d = distance(edges, w, text, sx, sy, R);
    const ox = Math.round(EDGE.dx / sx), oy = Math.round(EDGE.dy / sy), px = Math.max(sx, sy);
    for (let y = 0; y < text; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x, v = d[i];
      const sxp = x - ox, syp = y - oy;
      const sh = sxp >= 0 && syp < text ? d[syp * w + sxp] : -R;
      data[i * 4] = byte(0.5 + v / (2 * R));
      data[i * 4 + 1] = byte(0.5 + v / px);
      data[i * 4 + 2] = byte(0.5 + (Math.max(v, sh) + EDGE.line) / px);
      data[i * 4 + 3] = 255;
    }
    box = [-bw / 2, -bh / 2, 1 / bw, 1 / bh];
    half = L.width / 2;
  }
  const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  t.userData.freeAfterUpload = true;
  return { texture: t, box, half, tall: L.at.length ? L.height : 0 };
}
