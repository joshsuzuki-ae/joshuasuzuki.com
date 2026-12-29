// Canvas helpers and team colors shared by the signs and the scoreboard.
import { THREE } from "../render/shared.js";

export const FONT = "'Gfx Stadium', 'Gfx Field', 'Arial Narrow', Arial, sans-serif";
export const SANS = "'Helvetica Neue', Helvetica, Arial, sans-serif", SERIF = "Georgia, 'Times New Roman', serif";
export const INK = "#0b0f15";

export const luminance = (hex) => { const c = new THREE.Color(hex); return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b; };
export const onColor = (hex) => (luminance(hex) > 0.32 ? INK : "#f2f3f4");
export const tint = (hex, to, k) => `#${new THREE.Color(hex).lerp(new THREE.Color(to), k).getHexString()}`;
export const cityOf = (label, or) => String(label || or).replace(/\s+(Powder|Royal|Blue|Green)$/i, "").toUpperCase();

// The colors a board is dressed in. Near-black teams lead with a lifted
// slate and let their second color carry the accents.
export function colorsOf(theme) {
  const P0 = theme.home.primary || "#1d3557", Q0 = theme.home.secondary || "#c8c8c8", A0 = (theme.away && theme.away.primary) || "#444444";
  const dark = luminance(P0) < 0.012;
  const P = dark ? tint(P0, "#5a6270", 0.28) : P0;
  const A = luminance(A0) < 0.012 ? tint(A0, "#5a6270", 0.28) : A0;
  // An accent that reads on ink.
  let hi = Q0;
  if (luminance(hi) < 0.16) hi = luminance(P) > 0.16 ? P : tint(luminance(Q0) > luminance(P0) ? Q0 : P0, "#ffffff", 0.45);
  if (luminance(hi) < 0.16) hi = "#e8e8e8";
  return {
    P, Q: Q0, A, hi, deep: tint(P, INK, 0.8), mid: tint(P, INK, 0.45), awayDeep: tint(A, INK, 0.6),
    home: cityOf(theme.home.label, "Home"), away: cityOf(theme.away && theme.away.label, "Away"),
    homeAbbr: String(theme.home.abbr || cityOf(theme.home.label, "HOM").slice(0, 3)), awayAbbr: String((theme.away && theme.away.abbr) || cityOf(theme.away && theme.away.label, "AWY").slice(0, 3)),
  };
}

export const heavy = (s) => `800 ${s}px ${FONT}`, italic = (s) => `italic 700 ${s}px ${FONT}`, light = (s) => `600 ${s}px ${FONT}`;

export function brush(g) {
  const fill = (c, x, y, w, h) => { g.fillStyle = c; g.fillRect(x, y, w, h); };
  const grad = (x, y, w, h, c0, c1, dx = 0, dy = 1) => { const l = g.createLinearGradient(x, y, x + w * dx, y + h * dy); l.addColorStop(0, c0); l.addColorStop(1, c1); fill(l, x, y, w, h); };
  // Text fitted inside `max` by shrinking first, squeezing only a little.
  const text = (s, x, y, size, c, { font = heavy, max = 4000, align = "center", track = 0 } = {}) => {
    s = String(s);
    const set = (z, tr) => { g.font = font(z); if ("letterSpacing" in g) g.letterSpacing = `${tr}px`; };
    set(size, track);
    const w = g.measureText(s).width || 0;
    if (w > max * 1.12) { const k = (max * 1.12) / w; size *= k; track *= k; set(size, track); }
    g.fillStyle = c; g.textAlign = align; g.textBaseline = "middle";
    g.fillText(s, x + (align === "center" ? track / 2 : 0), y + size * 0.05, max);
    if ("letterSpacing" in g) g.letterSpacing = "0px";
  };
  const poly = (c, pts) => { g.fillStyle = c; g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); g.fill(); };
  const chev = (x, y, s, c, dir = 1) => poly(c, [[x, y - s], [x + dir * s * 0.5, y - s], [x + dir * s * 1.2, y], [x + dir * s * 0.5, y + s], [x, y + s], [x + dir * s * 0.7, y]]);
  return { g, fill, grad, text, poly, chev };
}
