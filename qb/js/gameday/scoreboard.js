// What a stadium scoreboard says and how it is painted, for either
// renderer. No three.js here: these functions read a snap and paint into
// a 2D canvas context.

const ORD = ["1ST", "2ND", "3RD", "4TH"];
const FONT = "'Barlow Condensed', 'Arial Narrow', 'Helvetica Neue', Arial, sans-serif";
const INK = "#0a0e15";
const PAPER = "#f4f6f8";
const DIM = "#aab4c2";
const GOLD = "#ffd21f";
const TONES = { good: ["#12804a", PAPER], bad: ["#b3261e", PAPER], "": [GOLD, "#14110a"] };

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const up = (s) => String(s ?? "").toUpperCase();

export function downWords(down, togo, los) {
  const dist = los + togo >= 100 ? "GOAL" : String(Math.max(1, Math.round(togo)));
  return `${ORD[clamp(Math.round(down) || 1, 1, 4) - 1]} & ${dist}`;
}

export function spotWords(los) {
  const y = Math.round(clamp(los, 1, 99));
  return y === 50 ? "50" : y < 50 ? `OWN ${y}` : `OPP ${100 - y}`;
}

// A team as the board shows it.
export function boardTeam(team, more = {}) {
  const t = team || {};
  return {
    abbr: up(t.abbr || t.label || ""),
    name: up(t.label || t.abbr || ""),
    primary: t.primary || "#1c3b73",
    secondary: t.secondary || "#c8ccd2",
    points: null,
    timeouts: null,
    ball: false,
    ...more,
  };
}

// Builds `snap.board` from live content. The older `top`, `main` and `sub`
// lines say the same in words, and `key` changes with anything shown.
export function liveBoard(live) {
  const c = { quarter: "", clock: "", down: "", spot: "", los: null, togo: null, news: "", tone: "", ...live };
  const [a, b] = c.teams;
  const scored = Number.isFinite(a.points) && Number.isFinite(b.points);
  const line = c.news || [c.down, c.spot].filter(Boolean).join(" · ");
  const side = (t) => [t.abbr, t.primary, t.secondary, t.points, t.timeouts, t.ball ? 1 : 0].join(",");
  return {
    top: [c.quarter, c.clock].filter(Boolean).join(" · "),
    main: scored ? `${a.points} – ${b.points}` : line || `${a.abbr} – ${b.abbr}`,
    sub: line,
    key: [side(a), side(b), c.quarter, c.clock, c.down, c.spot, c.los, c.togo, c.news, c.tone].join("|"),
    live: c,
  };
}

// Changes whenever what the board shows does.
export function boardKey(snap) {
  const s = snap || {};
  const b = s.board;
  if (b && b.live && b.key) return `L${b.key}`;
  if (b && b.main) return `M${b.top || ""}|${b.main}|${b.sub || ""}`;
  return `D${s.down || 1}|${s.togo ?? 10}|${s.los ?? 35}`;
}

// What to show for a snap: { kind: "live" | "message" | "plain", teams, ... }.
export function boardContent(snap, theme) {
  const s = snap || {};
  const b = s.board;
  if (b && b.live && Array.isArray(b.live.teams) && b.live.teams.length === 2) return { kind: "live", ...b.live };
  const t = theme || {};
  const teams = [boardTeam(t.home || { abbr: "HOME" }), boardTeam(t.away || { abbr: "AWAY" })];
  const los = clamp(Number.isFinite(s.los) ? s.los : 35, 1, 99);
  const togo = Math.max(1, Number.isFinite(s.togo) ? s.togo : 10);
  const base = { teams, quarter: "", clock: "", down: downWords(s.down || 1, togo, los), spot: spotWords(los), los, togo, news: "", tone: "" };
  if (b && b.main) return { kind: "message", ...base, top: up(b.top), main: up(b.main), sub: up(b.sub) };
  teams[t.road ? 1 : 0].ball = true;
  return { kind: "plain", ...base, road: !!t.road };
}

// ---------------------------------------------------------------- color

function rgb(hex) {
  let h = String(hex || "").replace("#", "");
  if (h.length === 3) h = h.replace(/./g, "$&$&");
  const n = parseInt(h.slice(0, 6), 16);
  return Number.isFinite(n) ? [(n >> 16) & 255, (n >> 8) & 255, n & 255] : [40, 60, 110];
}
const hex = (c) => `#${c.map((v) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, "0")).join("")}`;
const mix = (a, b, k) => { const x = rgb(a), y = rgb(b); return hex(x.map((v, i) => v + (y[i] - v) * k)); };
const lum = (c) => { const [r, g, b] = rgb(c).map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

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

function pen(g, font) {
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

function within(g, x, y, w, h, opts, draw) {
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

const scored = (c) => c.teams.every((t) => Number.isFinite(t.points));
const toneOf = (c) => TONES[c.tone] || TONES[""];

function pips(P, n, cx, y, w, h, gap, on) {
  if (!Number.isFinite(n)) return;
  const x0 = cx - (3 * w + 2 * gap) / 2;
  for (let i = 0; i < 3; i++) P.fill(i < n ? on : "rgba(0,0,0,0.45)", x0 + i * (w + gap), y, w, h);
}

// The field in miniature, the offense driving left to right.
function field(P, c, x, y, w, h, own, theirs) {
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

function status(P, c, x, y, w, h) {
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

// ---------------------------------------------------------------- screens

// The main screen. Laid out for 2:1, or in one wide row from 2.6:1 up.
// `opts.foot`: the share of its height at the bottom to leave dark, where
// a roof hides it from the field.
export function paintScreen(g, c, x, y, w, h, opts) {
  within(g, x, y, w, h, opts, (P) => {
    const wide = w / h >= 2.6;
    const foot = clamp((opts && opts.foot) || 0, 0, 0.4);
    if (foot) P.fill(INK, 0, 0, w, h);
    const H = wide ? 320 : 512, k = (h * (1 - foot)) / H, W = w / k;
    g.scale(k, k);
    P.fill(INK, 0, 0, W, H);
    const pal = c.teams.map(boardColors);
    if (c.kind === "live" && scored(c)) (wide ? wideLive : tallLive)(P, c, pal, W, H);
    else (wide ? widePlain : tallPlain)(P, c, pal, W, H);
  });
}

function tallLive(P, c, pal, W, H) {
  const hasField = Number.isFinite(c.los) && !c.news;
  const top = 352, bar = hasField ? 100 : H - top;
  const side = Math.round(W * 0.35), mid = W - 2 * side;
  c.teams.forEach((t, i) => {
    const x = i ? W - side : 0, cx = x + side / 2, p = pal[i];
    P.grad(x, 0, side, top, p.ground, p.deep);
    P.fill(p.trim, x, 0, side, 92);
    P.text(t.abbr, cx, 47, 84, p.onTrim, { max: side - (t.ball ? 110 : 40) });
    if (t.ball) P.mark(i ? x + 30 : x + side - 30, 47, 22, i ? -1 : 1, p.onTrim);
    const timed = Number.isFinite(t.timeouts);
    P.figures(t.points, cx, timed ? 204 : 222, timed ? 196 : 220, PAPER, { max: side - 36 });
    pips(P, t.timeouts, cx, 304, 62, 20, 16, GOLD);
  });
  P.grad(side, 0, mid, top, "#18202d", INK);
  P.text(c.quarter, W / 2, 92, 104, GOLD, { max: mid - 40 });
  P.figures(c.clock, W / 2, 222, 150, PAPER, { max: mid - 28 });
  status(P, c, 0, top, W, bar);
  if (hasField) field(P, c, 0, top + bar + 8, W, H - top - bar - 8, pal[0].ground, pal[1].ground);
}

function wideLive(P, c, pal, W, H) {
  const top = 218, bar = H - top;
  const side = Math.round(W * 0.37), mid = W - 2 * side;
  c.teams.forEach((t, i) => {
    const x = i ? W - side : 0, p = pal[i];
    P.grad(x, 0, side, top, p.ground, p.deep);
    const tag = Math.round(side * 0.42);
    const tx = i ? x + side - tag : x, sx = i ? x + (side - tag) / 2 : x + tag + (side - tag) / 2;
    P.fill(p.trim, tx, 0, tag, top);
    const timed = Number.isFinite(t.timeouts);
    P.text(t.abbr, tx + tag / 2, timed ? 88 : top / 2, 88, p.onTrim, { max: tag - 28 });
    if (t.ball) P.fill(GOLD, tx, top - 14, tag, 14);
    if (timed) {
      const w = (tag - 44) / 3;
      for (let j = 0; j < 3; j++) P.fill(j < t.timeouts ? p.onTrim : "rgba(0,0,0,0.3)", tx + 14 + j * (w + 8), 158, w, 18);
    }
    P.figures(t.points, sx, top / 2, 180, PAPER, { max: side - tag - 36 });
  });
  P.grad(side, 0, mid, top, "#18202d", INK);
  P.text(c.quarter, W / 2, 54, 76, GOLD, { max: mid - 30 });
  P.figures(c.clock, W / 2, 150, 124, PAPER, { max: mid - 28 });
  status(P, c, 0, top, W, bar);
}

function plainLines(c) {
  return c.kind === "message" ? { top: c.top, main: c.main, sub: c.sub } : { top: "GAME DAY", main: c.down, sub: `BALL ON ${c.spot}` };
}

function tallPlain(P, c, pal, W, H) {
  const L = plainLines(c);
  const top = c.kind === "message" ? H : 420;
  P.grad(0, 0, W, top, pal[0].deep, INK);
  P.fill(pal[0].trim, 0, 0, W / 2, 14);
  P.fill(pal[1].trim, W / 2, 0, W / 2, 14);
  if (c.kind === "message") {
    P.text(L.top, W / 2, 96, 76, GOLD, { max: W - 120 });
    P.text(L.main, W / 2, 250, 190, PAPER, { max: W - 100 });
    if (L.sub) status(P, { news: L.sub, tone: "" }, 0, 392, W, 120);
    return;
  }
  const side = Math.round(W * 0.27), mid = W - 2 * side;
  c.teams.forEach((t, i) => {
    const x = i ? W - side : 0, p = pal[i];
    P.grad(x, 0, side, top, p.ground, p.deep);
    P.fill(p.trim, x, 0, side, 18);
    P.text(i ? "AWAY" : "HOME", x + side / 2, 110, 54, DIM, { max: side - 40 });
    P.text(t.abbr, x + side / 2, 220, 150, PAPER, { max: side - 36 });
    if (t.ball) P.fill(GOLD, x + side / 2 - 50, 320, 100, 16);
  });
  P.grad(side, 0, mid, top, "#18202d", INK);
  P.text(L.main, W / 2, 170, 150, GOLD, { max: mid - 44 });
  P.text(L.sub, W / 2, 300, 70, PAPER, { max: mid - 50 });
  const own = c.road ? pal[1] : pal[0], theirs = c.road ? pal[0] : pal[1];
  field(P, c, 0, top + 10, W, H - top - 10, own.ground, theirs.ground);
}

function widePlain(P, c, pal, W, H) {
  const L = plainLines(c);
  const side = Math.round(W * 0.27), mid = W - 2 * side;
  c.teams.forEach((t, i) => {
    const x = i ? W - side : 0, p = pal[i];
    P.grad(x, 0, side, H, p.ground, p.deep);
    P.fill(p.trim, x, H - 18, side, 18);
    P.text(i ? "AWAY" : "HOME", x + side / 2, 70, 44, DIM);
    P.text(t.abbr, x + side / 2, 170, 140, PAPER, { max: side - 40 });
  });
  P.grad(side, 0, mid, H, "#18202d", INK);
  P.text(L.top, W / 2, 52, 48, GOLD, { max: mid - 40 });
  P.text(L.main, W / 2, 150, 130, PAPER, { max: mid - 40 });
  if (L.sub) status(P, { news: L.sub, tone: "" }, side, 232, mid, 88);
}

// One line for a ribbon board or a strip under the screen.
export function paintRibbon(g, c, x, y, w, h, opts) {
  within(g, x, y, w, h, opts, (P) => {
    const H = 100, k = h / H, W = w / k;
    g.scale(k, k);
    P.fill(INK, 0, 0, W, H);
    const pal = c.teams.map(boardColors);
    const live = c.kind === "live" && scored(c);
    const long = W / H >= 11;
    const side = Math.round(W * (long ? 0.27 : 0.29)), mid = W - 2 * side;
    c.teams.forEach((t, i) => {
      const x0 = i ? W - side : 0, p = pal[i];
      P.fill(p.ground, x0, 0, side, H);
      P.fill(p.trim, i ? x0 : x0 + side - 10, 0, 10, H);
      const label = long ? t.name : t.abbr;
      if (!live) { P.text(label, x0 + side / 2, 50, 74, PAPER, { max: side - 50 }); return; }
      const box = long ? 150 : 112;
      const bx = i ? x0 + 10 : x0 + side - 10 - box;
      P.fill("rgba(0,0,0,0.5)", bx, 0, box, H);
      P.figures(t.points, bx + box / 2, 50, 84, PAPER, { max: box - 16 });
      const room = side - 10 - box;
      P.text(label, (i ? x0 + 10 + box : x0) + room / 2, 50, 72, PAPER, { max: room - 30 });
    });
    const line = c.kind === "message" ? c.main : c.news || c.down;
    if (!live) { P.text(line, W / 2, 50, 78, GOLD, { max: mid - 40 }); return; }
    if (long) {
      const cw = mid * 0.42;
      P.text(c.quarter, side + cw * 0.24, 50, 70, GOLD, { max: cw * 0.3 });
      P.figures(c.clock, side + cw * 0.66, 50, 80, PAPER, { max: cw * 0.5 });
      status(P, { ...c, spot: "" }, side + cw, 0, mid - cw, H);
    } else if (c.news) status(P, c, side, 0, mid, H);
    else {
      P.text(c.quarter, side + mid * 0.24, 50, 70, GOLD, { max: mid * 0.3 });
      P.figures(c.clock, side + mid * 0.66, 50, 82, PAPER, { max: mid * 0.52 });
    }
  });
}
