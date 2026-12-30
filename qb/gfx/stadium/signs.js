// Everything lettered in the stadium that stays put through a game:
// ribbon boards, wall padding, banners, wayfinding and the fixed panels
// around the video boards. Words and plain shapes only; the businesses
// named are made up. Painted once per game.
import { THREE, dice } from "../render/shared.js";
import { brush, colorsOf, tint, onColor, luminance, heavy, italic, light, SANS, SERIF, INK } from "./paint.js";

const W = 2048, H = 1280;
// name: [x, y, w, h, count, per row]
const GROUPS = {
  ribbon: [0, 0, 1024, 64, 10, 2], // 16:1
  pad: [0, 320, 512, 96, 8, 4], // 5.33:1
  hero: [0, 512, 640, 320, 2, 2], // 2:1
  wing: [1280, 512, 192, 320, 4, 4], // 0.6:1
  banner: [0, 832, 128, 256, 6, 6], // 1:2
  mural: [768, 832, 384, 256, 2, 2], // 1.5:1
  ad: [1536, 832, 256, 128, 4, 2], // 2:1
  sign: [0, 1088, 256, 64, 12, 6], // 4:1
  num: [1536, 1088, 128, 64, 8, 4], // 2:1
  crest: [0, 1216, 1024, 64, 2, 2], // 16:1
};
const box = (name, i = 0) => { const [x, y, w, h, n, per] = GROUPS[name]; i = ((i % n) + n) % n; return [x + (i % per) * w, y + Math.floor(i / per) * h, w, h]; };
export const aspect = (name) => GROUPS[name][2] / GROUPS[name][3];
export const count = (name) => GROUPS[name][4];
// Texture rectangle, or the slice s0..s1 across it.
export function signUV(name, i = 0, s0 = 0, s1 = 1) {
  const [x, y, w, h] = box(name, i), e = 2.5, iw = w - 2 * e;
  return [(x + e + iw * s0) / W, 1 - (y + h - e) / H, (x + e + iw * s1) / W, 1 - (y + e) / H];
}
// Fills a ribbon `k` panels long without squeezing its words: whole
// panels, then thirds of a three-word panel, then chevrons alone. Returns
// [{ share, uv }] in reading order, shares adding up to 1. `turn` counts
// up by one so that short pieces in a row show different words.
export function ribbonRun(k, next, turn = next) {
  const out = [], add = (w, uv) => out.push({ share: w, uv });
  const words = (n, i) => {
    const j = Math.abs(Math.floor(i)), s0 = n === 1 ? ((j >> 2) % 3) / 3 : 0;
    add(n / 3, signUV("ribbon", [0, 3, 5, 8][j % 4], s0 + 0.012, s0 + n / 3 - 0.012));
  };
  // Whole chevrons from ribbon 7, 36 px apart from x = 24; a sliver
  // shows plain ground.
  const iw = 1019, u = (x) => (x - 2.5) / iw;
  const marks = (w) => {
    const n = Math.floor((w * iw) / 36 + 0.3);
    if (!n) { add(w, signUV("ribbon", 7, 0, Math.min(w, u(27)))); return; }
    for (let left = n; left > 0; left -= 6) {
      const c = Math.min(6, left);
      add((w * c) / n, signUV("ribbon", 7, u(24), u(24 + 36 * c)));
    }
  };
  const whole = Math.round(k);
  if (whole >= 1 && k / whole > 0.82 && k / whole < 1.25) for (let j = 0; j < whole; j++) add(1, signUV("ribbon", next()));
  else {
    const n = Math.floor(k), rest = k - n, thirds = Math.min(2, Math.round(rest * 3));
    for (let j = 0; j < n; j++) add(1, signUV("ribbon", next()));
    if (thirds && rest / (thirds / 3) > 0.82 && rest / (thirds / 3) < 1.25) words(thirds, turn());
    else {
      const fit = Math.min(2, Math.floor(rest * 3));
      if (fit) words(fit, turn());
      if (rest - fit / 3 > 1e-3) marks(rest - fit / 3);
    }
  }
  const sum = out.reduce((s, o) => s + o.share, 0);
  for (const o of out) o.share /= sum;
  return out;
}
export const SIGN = { home: 0, visitors: 1, exit: 2, field: 3, club: 4, suites: 5, press: 6, gate: 7, tunnel: 8, concessions: 9, deck: 10, lounge: 11 };

const ADS = [
  ["#12324a", "#f3efe6", "Northline Rail", (s) => `600 ${s * 0.72}px ${SANS}`, "ACROSS THE PLAINS BY DAY OR NIGHT"],
  ["#d9d2c2", "#7a2a1a", "KESTREL COFFEE", (s) => `700 ${s * 0.7}px ${SERIF}`, "SLOW ROASTED"],
  ["#0f524c", "#f0f0ea", "verde&co", (s) => `italic 700 ${s * 0.85}px ${SERIF}`, "GARDEN SUPPLY"],
  ["#c98d1c", "#1b1b1b", "BOLTWAY", (s) => italic(s * 1.05), "HARDWARE & TOOL"],
  ["#1f2228", "#7cc4ec", "HALCYON AIR", (s) => `300 ${s * 0.7}px ${SANS}`, "FLY THE QUIET WAY"],
  ["#d8dadc", "#1d3c8f", "Meridian Bank", (s) => `700 ${s * 0.72}px ${SANS}`, "YOUR NEIGHBORHOOD BANK"],
  ["#5a1f3a", "#f1d9a8", "Copperleaf", (s) => `italic 700 ${s * 0.85}px ${SERIF}`, "KITCHEN & TAPROOM"],
  ["#243b1e", "#e6e2c8", "FERNHILL OUTFITTERS", (s) => heavy(s * 0.9), "GEAR FOR THE LONG WAY ROUND"],
];
const CHEERS = ["GET LOUD", "DEFENSE", "MAKE SOME NOISE", "THIS IS OUR HOUSE", "BRING THE NOISE", "STAND UP", "ONE MORE STOP", "LOUDER", "HOLD THE LINE", "ALL IN"];

// A plain geometric mark per team, drawn from its seed.
function mark(g, x, y, r, c, kind, bg) {
  g.save(); g.translate(x, y); g.fillStyle = c; g.strokeStyle = c; g.lineWidth = r * 0.16; g.lineJoin = "miter";
  const path = (pts) => { g.beginPath(); pts.forEach(([a, b], i) => (i ? g.lineTo(a * r, b * r) : g.moveTo(a * r, b * r))); g.closePath(); };
  const k = kind % 6;
  if (k === 0) { path([[0, -1], [0.85, -0.6], [0.7, 0.4], [0, 1], [-0.7, 0.4], [-0.85, -0.6]]); g.stroke(); path([[0, -0.5], [0.4, -0.25], [0.3, 0.2], [0, 0.5], [-0.3, 0.2], [-0.4, -0.25]]); g.fill(); }
  else if (k === 1) { for (let i = 0; i < 3; i++) { const o = -0.7 + i * 0.55; path([[-0.9, o + 0.5], [0, o - 0.2], [0.9, o + 0.5], [0.9, o + 0.85], [0, o + 0.15], [-0.9, o + 0.85]]); g.fill(); } }
  else if (k === 2) { g.beginPath(); g.arc(0, 0, r * 0.9, 0, 7); g.stroke(); path([[-0.5, 0.45], [-0.1, -0.5], [0.1, -0.1], [0.25, -0.3], [0.55, 0.45]]); g.fill(); }
  else if (k === 3) { path([[0, -1], [1, 0], [0, 1], [-1, 0]]); g.fill(); g.fillStyle = bg; path([[0, -0.5], [0.5, 0], [0, 0.5], [-0.5, 0]]); g.fill(); }
  else if (k === 4) { path(Array.from({ length: 6 }, (_, i) => [Math.cos((i / 6) * 6.283 + 0.52), Math.sin((i / 6) * 6.283 + 0.52)])); g.stroke(); for (let i = -1; i <= 1; i++) g.fillRect(-r * 0.45, i * r * 0.32 - r * 0.09, r * 0.9, r * 0.18); }
  else { g.beginPath(); for (let i = 0; i < 16; i++) { const a = (i / 16) * 6.283, q = i % 2 ? 0.5 : 1; g.lineTo(Math.cos(a) * r * q, Math.sin(a) * r * q); } g.closePath(); g.fill(); g.fillStyle = bg; g.beginPath(); g.arc(0, 0, r * 0.28, 0, 7); g.fill(); }
  g.restore();
}

function paint(cv, theme, look = {}) {
  const g = cv.getContext("2d"), c = colorsOf(theme), seed = look.seed || 1, rnd = dice(seed * 7 + 3);
  const { fill, grad, text, poly, chev } = brush(g);
  const { P, Q, A, hi, deep, mid, home, away } = c;
  const on = onColor(P), style = look.style || 0;
  const ads = ADS.map((_, i) => ADS[(i + seed) % ADS.length]);
  const cheers = CHEERS.map((_, i) => CHEERS[(i * 3 + seed) % CHEERS.length]);
  const each = (name, fn) => { for (let i = 0; i < count(name); i++) { const [x, y, w, h] = box(name, i); g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip(); g.translate(x, y); fn(w, h, i); g.restore(); } };
  // Background texture in the team's manner.
  const pattern = (w, h, a = 0.06) => {
    const col = `rgba(255,255,255,${a})`;
    if (style % 4 === 0) for (let x = -h; x < w; x += h * 0.5) poly(col, [[x, h], [x + h * 0.6, 0], [x + h * 0.8, 0], [x + h * 0.2, h]]);
    else if (style % 4 === 1) { g.strokeStyle = col; g.lineWidth = Math.max(2, h * 0.05); for (let r = h * 0.3; r < w + h; r += h * 0.28) { g.beginPath(); g.arc(0, h, r, 0, 7); g.stroke(); } }
    else if (style % 4 === 2) for (let y = 0; y < h; y += h / 8) fill(col, 0, y, w, h / 20);
    else { const s = h / 6; for (let y = 0; y < 6; y++) for (let x = 0; x * s < w; x++) if (rnd() < 0.35) fill(col, x * s, y * s, s - 2, s - 2); }
  };
  fill(INK, 0, 0, W, H);

  each("ribbon", (w, h, i) => {
    const k = i % 5;
    if (k === 0 || k === 3) {
      grad(0, 0, w, h, P, tint(P, INK, 0.35)); pattern(w, h); fill(Q, 0, h - 5, w, 5);
      const words = k === 0 ? (i ? ["FOOTBALL", home, "GAMEDAY"] : [home, "FOOTBALL", home]) : i ? [cheers[4], cheers[5], cheers[6]] : [cheers[0], cheers[0], cheers[0]];
      words.forEach((s, j) => text(s, (j + 0.5) * (w / 3), h / 2 - 2, 50, on, { font: italic, max: 290, track: 1 }));
      for (const x of [w / 3, (2 * w) / 3]) chev(x - 10, h / 2 - 2, 14, on);
    } else if (k === 1 || k === 4) {
      const [bg, fg, name, font, tag] = ads[k === 1 ? (i > 4 ? 2 : 0) : i > 4 ? 3 : 1];
      fill(bg, 0, 0, w, h);
      text(name, w * 0.27, h / 2, 50, fg, { font, max: 460 });
      fill(fg, w / 2, 14, 3, h - 28);
      text(tag, w * 0.75, h / 2, 28, fg, { font: light, max: 450, track: 3 });
    } else if (i < 5) {
      fill(INK, 0, 0, w, h); fill(P, 0, 0, 360, h); fill(A, w - 360, 0, 360, h); fill(hi, 360, 0, 8, h); fill(hi, w - 368, 0, 8, h);
      text(home, 180, h / 2, 44, on, { max: 320 }); text("GAMEDAY", w / 2, h / 2, 44, hi, { max: 260, track: 6 }); text(away, w - 180, h / 2, 44, onColor(A), { max: 320 });
    } else {
      const bg = tint(luminance(Q) < 0.05 ? hi : Q, INK, 0.18);
      fill(bg, 0, 0, w, h);
      const fg = onColor(bg);
      for (let j = 0; j < 6; j++) { chev(30 + j * 36, h / 2, 20, fg); chev(w - 30 - j * 36, h / 2, 20, fg, -1); } // ribbonRun() reuses the left six
      text(cheers[1], w / 2, h / 2, 48, fg, { max: 480, track: 6 });
    }
  });

  // Wall padding, four cushions to a panel. Kept dark so players read.
  const padBase = look.pad || tint(P, INK, 0.84), padAlt = tint(P, INK, 0.5), padHot = tint(P, INK, 0.12);
  each("pad", (w, h, i) => {
    fill(padBase, 0, 0, w, h);
    const soft = tint(hi, padBase, 0.12);
    if (i === 1) { fill(padAlt, 0, 0, w, h); text(home, w / 2, h / 2, 66, tint(onColor(padAlt), padAlt, 0.15), { font: italic, max: 440, track: 2 }); fill(soft, 0, h - 10, w, 6); }
    else if (i === 2) for (const [y, t] of [[14, 6], [26, 3], [67, 3], [76, 6]]) fill(soft, 0, y, w, t);
    else if (i === 3 || i === 6) { const [bg, fg, name, font] = ads[i === 3 ? 4 : 5]; fill(tint(bg, "#333", 0.3), 136, 20, 240, 56); text(name, w / 2, 48, 40, tint(fg, "#777", 0.15), { font, max: 220 }); }
    else if (i === 4) for (let j = 0; j < 7; j++) chev(40 + j * 64, h / 2, 30, j % 3 === 1 ? soft : padHot);
    else if (i === 5) text("FOOTBALL", w / 2, h / 2, 44, "rgba(255,255,255,0.7)", { font: light, track: 22, max: 460 });
    else if (i === 7) { fill(tint(P, INK, 0.25), 0, 30, w, 36); fill(soft, 0, 26, w, 3); fill(soft, 0, 67, w, 3); }
    for (let x = 0; x < w; x += 64) {
      const l = g.createLinearGradient(x, 0, x + 64, 0);
      l.addColorStop(0, "rgba(0,0,0,0.5)"); l.addColorStop(0.07, "rgba(255,255,255,0.06)"); l.addColorStop(0.5, "rgba(255,255,255,0.02)"); l.addColorStop(0.93, "rgba(0,0,0,0.1)"); l.addColorStop(1, "rgba(0,0,0,0.55)");
      fill(l, x, 0, 64, h); fill("rgba(0,0,0,0.6)", x, 0, 2, h);
    }
    grad(0, 0, w, 14, "rgba(0,0,0,0.45)", "rgba(0,0,0,0)"); grad(0, h - 26, w, 26, "rgba(0,0,0,0)", "rgba(10,8,4,0.5)");
  });

  each("hero", (w, h, i) => {
    grad(0, 0, w, h, i ? deep : P, i ? mid : deep, 0.4, 1);
    if (i === 0) {
      g.fillStyle = "rgba(255,255,255,0.05)";
      for (let j = 0; j < 18; j++) { const a = (j / 18) * 6.283; g.beginPath(); g.moveTo(w / 2, h / 2); g.arc(w / 2, h / 2, 600, a, a + 0.16); g.fill(); }
      const r = g.createRadialGradient(w / 2, h / 2, 20, w / 2, h / 2, 360); r.addColorStop(0, "rgba(255,255,255,0.1)"); r.addColorStop(1, "rgba(0,0,0,0.6)"); fill(r, 0, 0, w, h);
      text(look.venue ? `WELCOME TO ${look.venue}` : "GAMEDAY AT HOME", w / 2, 62, 34, "#e8e8e8", { font: light, track: 6, max: 560 });
      text(home, w / 2 + 5, 160, 140, "rgba(0,0,0,0.5)", { font: italic, max: 580 });
      text(home, w / 2, 155, 140, "#f4f4f2", { font: italic, max: 580 });
      fill(hi, 120, 232, 400, 8);
      text(cheers[2], w / 2, 274, 40, hi, { track: 8, max: 520 });
    } else {
      pattern(w, h, 0.05);
      fill(P, 0, 70, w / 2, 180); fill(A, w / 2, 70, w / 2, 180);
      poly(A, [[w / 2, 70], [w / 2 + 30, 70], [w / 2 - 30, 250], [w / 2 - 60, 250]]);
      poly(INK, [[w / 2 + 10, 70], [w / 2 + 60, 70], [w / 2 - 10, 250], [w / 2 - 60, 250]]);
      text("VS", w / 2, 160, 60, hi, { font: italic });
      text(c.homeAbbr, 140, 160, 120, on, { font: italic, max: 220 }); text(c.awayAbbr, w - 140, 160, 120, onColor(A), { font: italic, max: 220 });
      text("TODAY'S MATCHUP", w / 2, 38, 36, "#e8e8e8", { font: light, track: 8 });
      text(`${home}  ·  ${away}`, w / 2, 286, 40, "#f0f0f0", { max: 580, track: 3 });
    }
  });
  each("wing", (w, h, i) => {
    fill(INK, 0, 0, w, h);
    grad(0, 0, w, 210, tint(P, INK, 0.15), deep); pattern(w, 210);
    const rows = [["THIS", "IS", "OURS"], ["MAKE", "SOME", "NOISE"], ["ONE", "MORE", "STOP"], ["ALL", "IN", "NOW"]][(i + seed) % 4];
    rows.forEach((s, j) => text(s, w / 2, 48 + j * 60, 64, j === 1 ? hi : "#f0f0f0", { font: italic, max: 170 }));
    const [bg, fg, name, font] = ads[(i + 2) % 8];
    fill(bg, 0, 216, w, 104); text(name, w / 2, 268, 40, fg, { font, max: 172 });
  });
  each("banner", (w, h, i) => {
    const bg = i % 3 === 1 ? (luminance(Q) < 0.03 ? "#d8d6d0" : Q) : i % 3 === 2 ? tint(P, INK, 0.5) : P, fg = onColor(bg);
    fill(bg, 0, 0, w, h);
    fill(fg, 8, 8, w - 16, 4); fill(fg, 8, 8, 4, h - 40); fill(fg, w - 12, 8, 4, h - 40); fill(fg, 0, h - 30, w, 12);
    if (i < 3) {
      text(["CHAMPIONS", "DIVISION", "CONFERENCE"][i], w / 2, 40, 26, fg, { max: 96 });
      mark(g, w / 2, 110, 36, fg, seed, bg);
      text(String(1970 + ((seed * 13 + i * 17) % 52)), w / 2, 186, 44, fg, { max: 96 });
    } else {
      text(String(10 + ((seed * 7 + i * 23) % 80)), w / 2, 100, 96, fg, { max: 96 });
      fill(fg, 28, 160, 72, 4);
      text("HONOR", w / 2, 190, 28, fg, { max: 90, track: 3 });
    }
  });
  each("mural", (w, h, i) => {
    grad(0, 0, w, h, i ? mid : P, deep, 0.6, 1); pattern(w, h, 0.07);
    mark(g, i ? w - 90 : 90, h / 2, 70, tint(hi, mid, 0.1), seed, mid);
    const x = i ? 120 : w - 120;
    text(i ? cheers[3].split(" ")[0] : home, x, 100, 70, "#ececec", { font: italic, max: 200 });
    text(i ? cheers[3].split(" ").slice(1).join(" ") || "NOW" : "FOOTBALL", x, 165, 44, hi, { max: 200, track: 4 });
  });
  each("ad", (w, h, i) => {
    const [bg, fg, name, font, tag] = ads[(i * 2 + 1) % 8];
    fill(bg, 0, 0, w, h); text(name, w / 2, 54, 56, fg, { font, max: 224 }); fill(fg, 60, 86, 136, 3); text(tag, w / 2, 104, 18, fg, { font: light, max: 224, track: 1 });
  });
  const signs = [[home, P], ["VISITORS", A], ["EXIT", "#17402c"], ["FIELD LEVEL", INK], ["CLUB", mid], ["SUITES", INK], ["PRESS BOX", INK], ["GATE", P], ["TUNNEL", INK], ["CONCESSIONS", "#3a2a1a"], ["UPPER DECK", mid], ["LOUNGE", INK]];
  each("sign", (w, h, i) => {
    const [s, bg] = signs[i], fg = bg === INK ? hi : onColor(bg);
    fill(bg, 0, 0, w, h); fill(i === 2 ? "#e8e8e8" : hi, 0, h - 7, w, 7);
    text(s, w / 2, h / 2 - 3, 42, fg, { max: 230, track: 3 });
  });
  each("num", (w, h, i) => { fill(i % 2 ? mid : INK, 0, 0, w, h); text(String((i < 4 ? 101 : 301) + ((i * 7 + seed) % 30)), w / 2, h / 2, 46, "#e6e6e6", { track: 2 }); });
  each("crest", (w, h, i) => {
    grad(0, 0, w, h, tint(P, INK, 0.2), deep); fill(hi, 0, 0, w, 4); fill(hi, 0, h - 4, w, 4);
    text(i ? `${home} FOOTBALL` : look.venue || `${home} FOOTBALL`, w / 2, h / 2, 48, "#f0f0f0", { max: 700, track: 12 });
    mark(g, 70, h / 2, 22, hi, seed, mid); mark(g, w - 70, h / 2, 22, hi, seed, mid);
  });
}

export function createSigns(theme, look, aniso = 4) {
  const cv = document.createElement("canvas");
  cv.width = W; cv.height = H;
  paint(cv, theme, look);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = aniso;
  return t;
}
