// Team colors as the primetime package uses them: a saturated slab that holds
// white or dark type, a trim, and an accent bright enough to read on navy.

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const hex = (c) => "#" + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("");
const mix = (a, b, t) => hex(rgb(a).map((v, i) => v + (rgb(b)[i] - v) * t));

function lum(c) {
  const [r, g, b] = rgb(c).map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const chroma = (c) => (Math.max(...rgb(c)) - Math.min(...rgb(c))) / 255;
const contrast = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
const INK = "#070c18";

// Pushes a dark color up until it carries on a navy ground.
function lift(c, to) {
  let out = c;
  for (let i = 0; i < 12 && lum(out) < to; i++) {
    const v = rgb(out);
    const top = Math.max(...v, 1);
    out = top < 230 ? hex(v.map((x) => (x * Math.min(255, top * 1.18)) / top)) : mix(out, "#ffffff", 0.12);
  }
  return out;
}

export function palette(primary, secondary) {
  const dull = lum(primary) < 0.03 && chroma(primary) < 0.3;
  const vividTrim = chroma(secondary) > 0.35 && lum(secondary) > 0.06;
  let slab = primary;
  let trim = secondary;
  if (dull && vividTrim) [slab, trim] = [secondary, "#0b1220"];
  else if (lum(primary) < 0.03) slab = chroma(primary) < 0.1 ? "#3a4354" : lift(primary, 0.045);
  if (contrast(trim, slab) < (chroma(trim) > 0.35 ? 1.05 : 1.6)) trim = lum(slab) > 0.3 ? INK : "#f4f7fc";
  const ink = contrast("#ffffff", slab) >= 3.1 ? "#ffffff" : INK;
  const accent = lift(chroma(primary) >= 0.3 || !vividTrim ? (chroma(primary) < 0.1 ? "#c9d2e0" : primary) : secondary, 0.16);
  return { slab, deep: mix(slab, INK, 0.55), trim, ink, accent, accentInk: contrast("#ffffff", accent) >= 3.1 ? "#ffffff" : INK };
}

export function wearTeam(el, t) {
  const p = palette(t.color, t.trim);
  el.style.setProperty("--accent", p.accent);
  el.style.setProperty("--accent-ink", p.accentInk);
  el.style.setProperty("--slab", p.slab);
  el.style.setProperty("--slab-deep", p.deep);
  el.style.setProperty("--slab-ink", p.ink);
  return el;
}

export function teamVars(t) {
  const p = palette(t.color, t.trim);
  return { "--c": p.slab, "--c-deep": p.deep, "--c-trim": p.trim, "--c-ink": p.ink, "--c-hi": p.accent };
}
