// Colors and drawing helpers shared by the scoreboard's painters.

export const FONT = "'Barlow Condensed', 'Arial Narrow', 'Helvetica Neue', Arial, sans-serif";
export const INK = "#0a0e15";
export const PAPER = "#f4f6f8";
export const DIM = "#aab4c2";
export const GOLD = "#ffd21f";
export const TONES = { good: ["#12804a", PAPER], bad: ["#b3261e", PAPER], "": [GOLD, "#14110a"] };

export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const up = (s) => String(s ?? "").toUpperCase();

// ---------------------------------------------------------------- color

export function rgb(hex) {
  let h = String(hex || "").replace("#", "");
  if (h.length === 3) h = h.replace(/./g, "$&$&");
  const n = parseInt(h.slice(0, 6), 16);
  return Number.isFinite(n) ? [(n >> 16) & 255, (n >> 8) & 255, n & 255] : [40, 60, 110];
}
export const hex = (c) => `#${c.map((v) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, "0")).join("")}`;
export const mix = (a, b, k) => { const x = rgb(a), y = rgb(b); return hex(x.map((v, i) => v + (y[i] - v) * k)); };
export const lum = (c) => { const [r, g, b] = rgb(c).map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

// A team's colors made fit for a lit board: a ground dark enough for white
// figures and light enough to stand off the black around it, and a trim.
const palettes = new Map();
export function boardColors(team) {
  const id = `${team.primary}|${team.secondary}`;
  let p = palettes.get(id);
  if (p) return p;
  let ground = team.primary;
  for (let i = 0; i < 12 && contrast(ground, PAPER) < 4.2; i++) ground = mix(ground, "#000000", 0.12);
  // Near-black colors are lifted in their own hue.
  const c = rgb(ground), top = Math.max(...c);
  if (lum(ground) < 0.03) ground = top < 24 ? "#2a2f38" : hex(c.map((v) => 10 + (v * 92) / top));
  let trim = team.secondary;
  if (contrast(trim, ground) < 1.8 || lum(trim) < 0.04) trim = lum(team.primary) > lum(ground) + 0.05 ? team.primary : mix(ground, "#ffffff", 0.62);
  p = { ground, deep: mix(ground, INK, 0.55), trim, onTrim: contrast(trim, INK) > contrast(trim, PAPER) ? INK : PAPER };
  palettes.set(id, p);
  return p;
}

// ---------------------------------------------------------------- pen

export function pen(g, font) {
  const face = (px) => `800 ${Math.max(1, Math.round(px))}px ${font}`;
  const width = (s, px) => { g.font = face(px); return Number(g.measureText(s).width) || s.length * px * 0.45; };
  const fill = (c, x, y, w, h) => { g.fillStyle = c; g.fillRect(x, y, w, h); };
  const grad = (x, y, w, h, c0, c1) => {
    const l = g.createLinearGradient(x, y, x, y + h);
    l.addColorStop(0, c0); l.addColorStop(1, c1);
    fill(l, x, y, w, h);
  };
  const fit = (s, px, max) => { const w = width(s, px); return max && w > max ? (px * max) / w : px; };
  // Capitals centered on y.
  const text = (s, x, y, px, c, { max = 0, align = "center" } = {}) => {
    s = String(s);
    if (!s) return;
    const size = fit(s, px, max);
    g.font = face(size);
    g.fillStyle = c;
    g.textAlign = align;
    g.textBaseline = "alphabetic";
    g.fillText(s, x, y + size * 0.35);
  };
  // Figures in cells of one width, so a ticking clock holds still.
  const figures = (s, x, y, px, c, { max = 0 } = {}) => {
    s = String(s);
    if (!s) return;
    const cells = (size) => [...s].map((ch) => (/\d/.test(ch) ? size * 0.5 : width(ch, size) + size * 0.04));
    let size = px, ws = cells(size), total = ws.reduce((a, b) => a + b, 0);
    if (max && total > max) { size = (px * max) / total; ws = cells(size); total = ws.reduce((a, b) => a + b, 0); }
    g.font = face(size);
    g.fillStyle = c;
    g.textAlign = "center";
    g.textBaseline = "alphabetic";
    let at = x - total / 2;
    [...s].forEach((ch, i) => { g.fillText(ch, at + ws[i] / 2, y + size * 0.35); at += ws[i]; });
  };
  // A pointer for the team with the ball.
  const mark = (x, y, r, dir, c) => {
    g.fillStyle = c;
    g.beginPath();
    g.moveTo(x + dir * r * 0.8, y); g.lineTo(x - dir * r * 0.6, y - r); g.lineTo(x - dir * r * 0.6, y + r);
    g.closePath(); g.fill();
  };
  return { fill, grad, text, figures, width, fit, mark };
}

export function within(g, x, y, w, h, opts, draw) {
  g.save();
  g.beginPath();
  g.rect(x, y, w, h);
  g.clip();
  g.translate(x, y);
  if ("letterSpacing" in g) g.letterSpacing = "0px";
  g.globalAlpha = 1;
  draw(pen(g, (opts && opts.font) || FONT));
  g.restore();
}

export const scored = (c) => c.teams.every((t) => Number.isFinite(t.points));
export const toneOf = (c) => TONES[c.tone] || TONES[""];

export function pips(P, n, cx, y, w, h, gap, on) {
  if (!Number.isFinite(n)) return;
  const x0 = cx - (3 * w + 2 * gap) / 2;
  for (let i = 0; i < 3; i++) P.fill(i < n ? on : "rgba(0,0,0,0.45)", x0 + i * (w + gap), y, w, h);
}

// The field in miniature, the offense driving left to right.
export function field(P, c, x, y, w, h, own, theirs) {
  const ez = w / 12, yd = (w - 2 * ez) / 100;
  P.fill("#1f5a2c", x, y, w, h);
  for (let i = 0; i < 10; i += 2) P.fill("rgba(255,255,255,0.07)", x + ez + i * 10 * yd, y, 10 * yd, h);
  P.fill(own, x, y, ez, h);
  P.fill(theirs, x + w - ez, y, ez, h);
  const line = Math.max(2, w / 400);
  for (let i = 0; i <= 10; i++) P.fill("rgba(255,255,255,0.55)", x + ez + i * 10 * yd - line / 2, y, line, h);
  const bx = x + ez + clamp(c.los, 0, 100) * yd;
  const fx = x + ez + clamp(c.los + (c.togo || 0), 0, 100) * yd;
  P.fill("rgba(255,210,31,0.28)", bx, y, fx - bx, h);
  const k = Math.max(4, w / 110);
  P.fill(GOLD, fx - k / 2, y, k, h);
  P.fill("#4db2ff", bx - k / 2, y, k, h);
}

export function status(P, c, x, y, w, h) {
  if (c.news) {
    const [bg, fg] = toneOf(c);
    P.fill(bg, x, y, w, h);
    P.text(c.news, x + w / 2, y + h / 2, h * 0.78, fg, { max: w * 0.92 });
    return;
  }
  const split = c.spot ? w * 0.6 : w;
  P.fill(GOLD, x, y, split, h);
  P.text(c.down, x + split / 2, y + h / 2, h * 0.8, "#14110a", { max: split * 0.9 });
  if (c.spot) {
    P.fill("#1a2230", x + split, y, w - split, h);
    P.text(c.spot, x + split + (w - split) / 2, y + h / 2, h * 0.72, PAPER, { max: (w - split) * 0.88 });
  }
}
