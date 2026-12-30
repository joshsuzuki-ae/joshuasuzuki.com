// Colors, type and drawing tools for the stadium's fixed signs.
import { THREE } from "../render/shared.js";
import { FONT, SANS } from "./paint.js";

const SRGB = THREE.SRGBColorSpace, col = new THREE.Color(), hsl = {};
const hex = () => `#${col.getHexString()}`;
const lum = () => 0.2126 * col.r + 0.7152 * col.g + 0.0722 * col.b;
export const L = (c) => (col.set(c), lum());
export const mix = (a, b, k) => { const x = parseInt(a.slice(1), 16), y = parseInt(b.slice(1), 16); let o = 0; for (let s = 16; s >= 0; s -= 8) o |= Math.round(((x >> s) & 255) * (1 - k) + ((y >> s) & 255) * k) << s; return `#${o.toString(16).padStart(6, "0")}`; };
export const al = (c, a) => c + Math.round(Math.max(0, Math.min(1, a)) * 255).toString(16).padStart(2, "0");
const norm = (c, or) => (col.set(c || or), hex());
const hslOf = (c) => ({ ...col.set(c).getHSL(hsl, SRGB) });
const chroma = (c) => { const { s, l } = hslOf(c); return s * (1 - Math.abs(2 * l - 1)); };
// The same hue brought to a luminance between lo and hi.
export function hold(c, lo, hi = lo, sat = 1) {
  const { h, s, l } = hslOf(c), S = Math.min(1, s * sat);
  col.setHSL(h, S, l, SRGB);
  const y = lum();
  if (y >= lo && y <= hi) return hex();
  const want = y < lo ? lo : hi;
  let a = 0, b = 1;
  for (let i = 0; i < 12; i++) { col.setHSL(h, S, (a + b) / 2, SRGB); if (lum() < want) a = (a + b) / 2; else b = (a + b) / 2; }
  return hex();
}
// Reds and oranges.
const warm = (c) => { const { h, s } = hslOf(c); return s > 0.5 && chroma(c) > 0.3 && (h > 0.9 || h < 0.1); };
// `hold` turns reds and oranges pink and salmon, so these brighten at
// full strength, leaning a little toward amber, with a touch of white.
function vivid(c, lo = 0.42, white = 0.09) {
  if (L(c) >= lo) return c;
  const { h, s } = hslOf(c), h0 = h > 0.5 ? h - 1 : h, turn = h0 < 0.02 ? 0.04 : 0.025;
  const at = (k) => { col.setHSL((h0 + turn * k + 1) % 1, Math.max(s, 0.95), 0.5 + white * k, SRGB); return lum(); };
  let a = 0, b = 1;
  if (at(1) > lo) for (let i = 0; i < 10; i++) { if (at((a + b) / 2) < lo) a = (a + b) / 2; else b = (a + b) / 2; }
  at(b);
  return hex();
}
const apart = (a, b) => { const d = Math.abs(hslOf(a).h - hslOf(b).h); return Math.min(d, 1 - d) > 0.04; };

export const INK = "#0c0f14";
export const on = (bg, light = "#f4f5f6") => (L(bg) > 0.24 ? INK : light);

// M main fill (white reads on it), S and D its shades, A accent fill,
// T accent for type on dark, V the visitors' fill.
export function palette(theme) {
  const h = theme.home || {}, aw = theme.away || {};
  let P = norm(h.primary, "#1d3557"), Q = norm(h.secondary, "#c8c8c8");
  const X = norm(h.accent, "#ffffff");
  // A bright first color over a dark second one leads as the accent.
  if (L(P) > 0.24 && L(Q) < 0.05) [P, Q] = [Q, P];
  let A = [Q, X].find((c) => chroma(c) > 0.2 && (apart(c, P) || chroma(P) < 0.12));
  const mono = !A;
  if (mono) A = L(Q) > 0.25 ? Q : L(X) > 0.25 && L(X) < 0.8 ? X : "#c9ced6";
  const grey = chroma(P) < 0.12;
  const M = grey ? hold(P, 0.05, 0.07) : hold(P, 0.05, 0.19);
  const D = grey ? "#101318" : hold(P, 0.011, 0.011, 0.85);
  let V = norm(aw.primary, "#555b66");
  if (L(V) > 0.24 && aw.secondary && L(norm(aw.secondary)) < 0.05) V = norm(aw.secondary);
  V = chroma(V) < 0.12 ? "#3a3f48" : hold(V, 0.05, 0.19);
  const own = mono && !grey && L(Q) < 0.1, hot = warm(own ? P : A);
  // Red type over a red ground needs more lift than red over blue.
  const T = hot ? vivid(own ? P : A, 0.42, own ? 0.15 : 0.09) : null;
  if (own) A = hot ? vivid(P, 0.23) : hold(P, 0.42, 0.42, 0.9);
  return {
    M, D, S: mix(D, M, 0.5), H: hold(M, L(M) * 1.7), A: hot ? vivid(A, 0.2) : hold(A, 0.2, 0.6), T: T || hold(A, 0.42, 0.72), V };
}

const SERIF = "Georgia, 'Times New Roman', 'Liberation Serif', serif";
const WIDE = "'Avenir Next', Futura, 'Century Gothic', 'Helvetica Neue', Arial, sans-serif";
// [css before size, family, stretch across, cap height]
const F = {
  ital: ["italic 700", FONT, 1, 0.7], heavy: ["800", FONT, 1, 0.7], lite: ["600", FONT, 1, 0.7],
  wide: ["800", FONT, 1.22, 0.7], thin: ["600", FONT, 1.25, 0.7],
  serif: ["700", SERIF, 0.88, 0.7], slabS: ["700", SERIF, 0.78, 0.7], serifI: ["italic 700", SERIF, 0.95, 0.7],
  sans: ["800", WIDE, 1, 0.72], sansL: ["600", WIDE, 1, 0.72], air: ["400", SANS, 1, 0.72],
};
export const face = (k) => F[k];

// Wraps a 2D context. Canvases without the richer calls get stand-ins.
export function kit(g) {
  const has = (k) => typeof g[k] === "function";
  const rich = has("strokeText") && has("scale") && has("rotate") && has("quadraticCurveTo");
  const seen = new Map();
  const rect = (c, x, y, w, h) => { g.fillStyle = c; g.fillRect(x, y, w, h); };
  const lin = (x0, y0, x1, y1, ...cs) => { const l = g.createLinearGradient(x0, y0, x1, y1); cs.forEach((c, i) => l.addColorStop(i / (cs.length - 1), c)); return l; };
  const rad = (x, y, r, ...cs) => { const l = g.createRadialGradient(x, y, 0, x, y, r); cs.forEach((c, i) => l.addColorStop(i / (cs.length - 1), c)); return l; };
  const glow = (x, y, r, c, a) => rect(rad(x, y, r, al(c, a), al(c, a * 0.35), al(c, 0)), x - r, y - r, 2 * r, 2 * r);
  const path = (p, open) => { g.beginPath(); g.moveTo(p[0], p[1]); for (let i = 2; i < p.length; i += 2) g.lineTo(p[i], p[i + 1]); if (!open) g.closePath(); };
  const poly = (c, ...p) => { path(p); g.fillStyle = c; g.fill(); };
  const line = (c, w, ...p) => { path(p, 1); g.strokeStyle = c; g.lineWidth = w; g.stroke(); };
  const disc = (c, x, y, r) => { g.beginPath(); g.arc(x, y, r, 0, 6.2832); g.fillStyle = c; g.fill(); };
  const ring = (c, w, x, y, r, a = 0, b = 6.2832) => { g.beginPath(); g.arc(x, y, r, a, b); g.strokeStyle = c; g.lineWidth = w; g.stroke(); };
  const box = (c, w, x, y, W, H) => line(c, w, x, y, x + W, y, x + W, y + H, x, y + H, x, y - w / 2);
  // A slanted bar leaning right by k of its height.
  const bar = (c, x, y, w, h, k = 0.3) => poly(c, x + h * k, y, x + w + h * k, y, x + w, y + h, x, y + h);
  // Many slanted bars in one fill.
  const bars = (c, x, y, w, h, step, t, k = 1) => {
    g.beginPath();
    for (let i = x - h * Math.max(k, 0); i < x + w - h * Math.min(k, 0); i += step) { g.moveTo(i + h * k, y); g.lineTo(i + h * k + t, y); g.lineTo(i + t, y + h); g.lineTo(i, y + h); }
    g.fillStyle = c; g.fill();
  };
  const curve = (c, w, x0, y0, cx, cy, x1, y1) => { g.beginPath(); g.moveTo(x0, y0); if (rich) g.quadraticCurveTo(cx, cy, x1, y1); else g.lineTo(x1, y1); g.strokeStyle = c; g.lineWidth = w; g.stroke(); };
  // A filled shape: x, y then triples [cx, cy, x, y] or pairs.
  const shape = (c, x, y, ...seg) => {
    g.beginPath(); g.moveTo(x, y);
    for (const s of seg) if (s.length === 4 && rich) g.quadraticCurveTo(...s); else g.lineTo(s[s.length - 2], s[s.length - 1]);
    g.closePath(); g.fillStyle = c; g.fill();
  };
  const neon = (c, w, draw) => { draw(al(c, 0.16), w * 4.5); draw(al(c, 0.35), w * 2.3); draw(mix(c, "#ffffff", 0.3), w); };
  const star = (c, x, y, r, n = 5, k = 0.42) => { const p = []; for (let i = 0; i < n * 2; i++) { const a = (i / n) * Math.PI - Math.PI / 2, q = i % 2 ? r * k : r; p.push(x + Math.cos(a) * q, y + Math.sin(a) * q); } poly(c, ...p); };
  const chev = (c, x, y, s, t = 0.5, d = 1) => poly(c, x, y - s, x + d * s * t, y - s, x + d * s * (t + 0.7), y, x + d * s * t, y + s, x, y + s, x + d * s * 0.7, y);
  const clip = (fn, ...p) => { g.save(); path(p); g.clip(); fn(); g.restore(); };
  const clipR = (x, y, w, h, fn) => { g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip(); fn(); g.restore(); };
  const at = (x, y, rot, sx, sy, fn) => { g.save(); g.translate(x, y); if (rich) { if (rot) g.rotate(rot); if (sx !== 1 || sy !== 1) g.scale(sx, sy); } fn(); g.restore(); };

  const setF = (f, z, tr) => { g.font = `${f[0]} ${z.toFixed(1)}px ${f[1]}`; g.letterSpacing = `${tr.toFixed(1)}px`; };
  // Width of s at size 100, unstretched.
  const em = (s, f) => { const k = f[0] + f[1].length + s; let w = seen.get(k); if (w === undefined) { setF(f, 100, 0); w = +g.measureText(s).width || 1; seen.set(k, w); } return w; };
  const width = (s, z, f, tr = 0, sx = f[2]) => ((em(s, f) * z) / 100 + tr * z * (s.length - 1)) * sx;
  // Size at which s fills `max`, no taller than z.
  const fit = (s, z, max, f, tr = 0, sx = f[2]) => Math.min(z, (z * max) / width(s, z, f, tr, sx));
  // Type centered on its capitals at y. o: f face, max, a align (-1 left,
  // 0, 1 right), tr tracking in ems, sx stretch, sh [color, dx, dy] shadow
  // in ems, ol [color, width] outline.
  const say = (s, x, y, z, c, o = {}) => {
    s = String(s);
    const f = o.f || F.heavy, tr = o.tr || 0, sx = o.sx || f[2];
    if (o.max) z = fit(s, z, o.max, f, tr, sx);
    const w = width(s, z, f, tr, sx), a = o.a || 0;
    setF(f, z, tr * z);
    g.textAlign = "left"; g.textBaseline = "alphabetic";
    const x0 = x - (w * (a + 1)) / 2 - (f[0][0] === "i" ? z * 0.04 : 0), by = (z * f[3]) / 2;
    const draw = () => {
      const put = (cc, dx, dy) => { g.fillStyle = cc; g.fillText(s, dx, by + dy); };
      if (o.sh) put(o.sh[0], o.sh[1] * z, o.sh[2] * z);
      if (o.ol && rich) { g.strokeStyle = o.ol[0]; g.lineWidth = o.ol[1] * z; g.lineJoin = "round"; g.strokeText(s, 0, by); g.lineJoin = "miter"; }
      if (c) put(c, 0, 0);
    };
    at(x0, y, 0, sx, 1, draw);
    g.letterSpacing = "0px";
    return w;
  };
  // Lines stacked to one width inside a box, the way posters set them.
  const stack = (rows, x, y, w, h, o, each) => {
    const f = o.f || F.heavy, gap = o.gap ?? 0.16, cap = o.cap || 200;
    let zs = rows.map((r) => fit(r, cap, w, f, o.tr || 0));
    const tot = zs.reduce((s, z) => s + z * (f[3] + gap), -zs[0] * gap), k = Math.min(1, h / tot);
    zs = zs.map((z) => z * k);
    let yy = y + (h - tot * k) / 2;
    rows.forEach((r, i) => { const z = zs[i], ch = z * f[3]; each(r, x, yy + ch / 2, z, i, ch); yy += ch + z * gap; });
    return tot * k;
  };
  return { g, rich, rect, lin, rad, glow, poly, line, disc, ring, box, bar, bars, curve, shape, neon, star, chev, clip, clipR, at, width, fit, say, stack };
}
