// Paints a score, a turnover or another moment (`c.event`) on the main
// screen or a ribbon. The context is clipped to the box and scaled to
// W × H; `P` is the pen and `pal` each team's colors (scoreboard-pen.js).
// Return false to leave the usual layout in place.
//
// c.event: { key, kind, family, title, line, short, good, side, mark, t }
//   family  "score" | "kick" | "steal" | "close"
//   side    the team the moment belongs to (0 or 1; -1 for neither)
//   short   a shorter `line` for the low, wide screen
//   good    true on a "steal" when the player's own defense made the stop
//   t       how far the intro has run, 0 to 1; 1 or absent is settled
import { INK, PAPER, DIM, GOLD, TONES, clamp, mix, contrast } from "./scoreboard-pen.js";

const GOOD = TONES.good[0], BAD = TONES.bad[0];
const GOOD_LIT = "#3ddc84", BAD_LIT = "#ff5a4f";
const SLATE = "#18202d", NIGHT = "#0d131d";
const ICE = "#cfe3f7";

const ease = (t) => 1 - (1 - clamp(t, 0, 1)) ** 3;
// Progress of one part of the intro, from `a` to `b`.
const part = (t, a, b) => ease((t - a) / (b - a));

function poly(g, c, pts) {
  g.fillStyle = c;
  g.beginPath();
  g.moveTo(pts[0], pts[1]);
  for (let i = 2; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]);
  g.closePath();
  g.fill();
}
// A bar leaning right by `lean` over its height.
const slant = (g, c, x, y, w, h, lean) => poly(g, c, [x + lean, y, x + w + lean, y, x + w, y + h, x, y + h]);

function stripes(g, c, x, y, w, h, step, on, shift = 0) {
  g.save();
  g.beginPath(); g.rect(x, y, w, h); g.clip();
  for (let at = x - h - step + (((shift % step) + step) % step); at < x + w; at += step) slant(g, c, at, y, on, h, h);
  g.restore();
}

function glow(g, P, x, y, w, h, c, r) {
  const l = g.createRadialGradient(x + w / 2, y + h / 2, 0, x + w / 2, y + h / 2, r);
  l.addColorStop(0, c); l.addColorStop(1, "rgba(0,0,0,0)");
  P.fill(l, x, y, w, h);
}

// Heavy capitals with a hard shadow under them.
function big(P, s, x, y, px, max, c, shade, drop) {
  const size = P.fit(s, px, max);
  if (shade) P.text(s, x + drop, y + drop, size, shade);
  P.text(s, x, y, size, c);
  return size;
}

// A trim color that reads on the dark.
const lit = (p) => (contrast(p.trim, INK) >= 4 ? p.trim : mix(p.ground, "#ffffff", 0.6));

// ---------------------------------------------------------------- the score

const barOf = (wide) => (wide ? 100 : 124);

// Both teams and the score along the foot, the clock between them. `note`
// ({ text, bg, fg, icon }) takes the clock's place on the wide screen.
function scoreBar(g, P, c, pal, W, y, h, wide, edge, note) {
  P.fill(INK, 0, y, W, h);
  const side = Math.round(W * (wide ? 0.32 : 0.34)), mid = W - 2 * side, cy = y + h / 2;
  const tag = Math.round(side * 0.48);
  c.teams.forEach((t, i) => {
    const p = pal[i], x = i ? W - side : 0;
    P.grad(x, y, side, h, p.ground, p.deep);
    const tx = i ? W - tag : 0;
    P.fill(p.trim, tx, y, tag, h);
    P.text(t.abbr, tx + tag / 2, cy, h * (wide ? 0.78 : 0.68), p.onTrim, { max: tag - 24 });
    const sx = i ? x + (side - tag) / 2 : x + tag + (side - tag) / 2;
    P.figures(t.points, sx, cy, h * (wide ? 0.94 : 0.86), PAPER, { max: side - tag - 24 });
  });
  if (note && note.text) {
    slant(g, note.bg, side + 14, y + 10, mid - 48, h - 20, 20);
    const icon = note.icon ? h * 0.52 : 0, gap = icon ? 20 : 0;
    const size = P.fit(note.text, h * 0.7, mid - icon - gap - 90);
    const tw = P.width(note.text, size), left = W / 2 - (icon + gap + tw) / 2;
    if (icon) swap(g, P, left + icon / 2, cy, icon, "rgba(255,255,255,0.55)", note.fg);
    P.text(note.text, left + icon + gap + tw / 2, cy, size, note.fg);
  } else {
    P.grad(side, y, mid, h, SLATE, INK);
    P.text(c.quarter, side + mid * 0.23, cy, h * (wide ? 0.66 : 0.54), GOLD, { max: mid * 0.26 });
    P.figures(c.clock, side + mid * 0.67, cy, h * (wide ? 0.78 : 0.64), PAPER, { max: mid * 0.52 });
  }
  P.fill(edge, 0, y - 8, W, 8);
}

const shortOf = (e) => (e.short ?? e.line);

// ---------------------------------------------------------------- score

function paintScore(g, P, c, pal, W, H, wide, e, t) {
  const p = pal[e.side] || pal[0], bar = barOf(wide), top = H - bar;
  P.grad(0, 0, W, top, p.ground, p.deep);
  // Rays from behind the word.
  const cx = W / 2, ty = wide ? top / 2 + 2 : 212, R = W;
  const turn = (1 - ease(t)) * 0.5;
  for (let i = 0; i < 20; i += 2) {
    const a = turn + (i / 20) * Math.PI * 2, b = a + Math.PI / 10;
    poly(g, "rgba(0,0,0,0.24)", [cx, ty, cx + Math.cos(a) * R, ty + Math.sin(a) * R, cx + Math.cos(b) * R, ty + Math.sin(b) * R]);
  }
  glow(g, P, 0, 0, W, top, "rgba(0,0,0,0.3)", W * 0.5);
  // A dark band sweeps across behind the word.
  const bh = wide ? 170 : 176, sweep = W * part(t, 0, 0.4);
  P.fill("rgba(0,0,0,0.28)", cx - sweep / 2, ty - bh / 2, sweep, bh);
  // Bands in the trim at both edges.
  const band = wide ? 70 : 44, off = (1 - part(t, 0, 0.5)) * 260;
  const lean = top * (wide ? 0.3 : 0.16);
  for (const [at, w] of [[0, band], [band + 16, 14]]) {
    slant(g, p.trim, -lean - off + at, 0, w, top, lean);
    slant(g, p.trim, W - w - at + off, 0, at ? w : w + lean, top, lean);
  }
  P.fill(p.trim, 0, 0, W, wide ? 10 : 12);

  scoreBar(g, P, c, pal, W, top, bar, wide, p.trim, wide ? { text: shortOf(e), bg: p.trim, fg: p.onTrim } : null);

  const room = W - (wide ? 300 : 210);
  const pop = 1 + 0.16 * (1 - part(t, 0.05, 0.55));
  big(P, e.title, cx, ty, (wide ? 220 : 236) * pop, room * (1 + (pop - 1) * 0.5), PAPER, "rgba(0,0,0,0.6)", wide ? 9 : 10);

  if (!wide && e.line) {
    const lh = 78, ly = 34;
    const size = P.fit(e.line, lh * 0.82, room - 60);
    const lw = (P.width(e.line, size) + 70) * (0.7 + 0.3 * part(t, 0.1, 0.6));
    slant(g, p.trim, cx - lw / 2 - 8, ly, lw, lh, 16);
    if (t > 0.15) P.text(e.line, cx, ly + lh / 2, size, p.onTrim);
  }
  if (!wide) {
    // Yard-line ticks running out from the middle.
    const n = Math.round(9 * part(t, 0.25, 0.9));
    for (let i = 0; i < n; i++) {
      const h = i % 2 ? 18 : 34, y = 340 - h / 2;
      for (const d of i ? [-1, 1] : [1]) slant(g, p.trim, cx - 12 + d * i * 40, y, 14, h, 10);
    }
  }
  if (t < 0.4) P.fill(`rgba(255,255,255,${(0.45 * (1 - t / 0.4)).toFixed(3)})`, 0, 0, W, top - 8);
}

// ---------------------------------------------------------------- emblems

function posts(g, P, x, y, s, c, good) {
  const k = s * 0.09, w = s * 0.78, y0 = y - s / 2, cross = y + s * 0.12;
  P.fill(c, x - w / 2, y0, k, cross - y0 + k);
  P.fill(c, x + w / 2 - k, y0, k, cross - y0 + k);
  P.fill(c, x - w / 2, cross, w, k);
  P.fill(c, x - k / 2, cross, k, s / 2 - s * 0.12);
  P.fill(c, x - s * 0.16, y + s / 2 - k * 0.8, s * 0.32, k * 0.8);
  // The ball between the uprights, or wide of them.
  const bx = good ? x : x + w / 2 + s * 0.2, by = y - s * 0.2, r = s * 0.13;
  g.fillStyle = PAPER;
  g.beginPath();
  g.moveTo(bx - r * 1.2, by + r * 0.5);
  g.quadraticCurveTo(bx - r * 0.3, by - r * 1.3, bx + r * 1.2, by - r * 0.5);
  g.quadraticCurveTo(bx + r * 0.3, by + r * 1.3, bx - r * 1.2, by + r * 0.5);
  g.closePath(); g.fill();
}

function verdict(g, x, y, r, good, c) {
  g.strokeStyle = c; g.lineWidth = r * 0.36; g.lineCap = "square"; g.lineJoin = "miter";
  g.beginPath();
  if (good) { g.moveTo(x - r * 0.8, y); g.lineTo(x - r * 0.25, y + r * 0.55); g.lineTo(x + r * 0.85, y - r * 0.6); }
  else { g.moveTo(x - r * 0.65, y - r * 0.65); g.lineTo(x + r * 0.65, y + r * 0.65); g.moveTo(x + r * 0.65, y - r * 0.65); g.lineTo(x - r * 0.65, y + r * 0.65); }
  g.stroke();
}

// Two arrows passing: the ball changes hands.
function swap(g, P, x, y, s, a, b) {
  const arrow = (cy, dir, c) => {
    const L = s * 0.5, k = s * 0.09, hd = s * 0.24, hw = s * 0.2;
    poly(g, c, [x - dir * L, cy - k, x + dir * (L - hd), cy - k, x + dir * (L - hd), cy - hw, x + dir * L, cy, x + dir * (L - hd), cy + hw, x + dir * (L - hd), cy + k, x - dir * L, cy + k]);
  };
  arrow(y - s * 0.24, 1, a);
  arrow(y + s * 0.24, -1, b);
}

// ---------------------------------------------------------------- kick

// A check or a cross and the verdict, centered on (cx, cy).
function call(g, P, e, cx, cy, vh, room) {
  const r = vh * 0.24, gap = vh * 0.22;
  const size = P.fit(e.line, vh * 0.92, room - 2 * r - gap - 60);
  const tw = P.width(e.line, size), left = cx - (tw + 2 * r + gap) / 2;
  verdict(g, left + r, cy, r, e.good, PAPER);
  P.text(e.line, left + 2 * r + gap + tw / 2, cy, size, PAPER);
}

function paintKick(g, P, c, pal, W, H, wide, e, t) {
  const p = pal[e.side] || pal[0], bar = barOf(wide), top = H - bar;
  const tone = e.good ? GOOD : BAD, spark = e.good ? GOOD_LIT : BAD_LIT;
  P.grad(0, 0, W, top, SLATE, NIGHT);
  stripes(g, "rgba(255,255,255,0.035)", 0, 0, W, top, 90, 40, (1 - ease(t)) * 180);
  // The emblem's panel, in the kicking team's colors when it is good.
  const pw = Math.round(W * (wide ? 0.17 : 0.28)), lean = wide ? 36 : 56;
  const slide = (1 - part(t, 0, 0.4)) * pw * 0.6;
  poly(g, tone, [0, 0, pw + lean + 20 - slide, 0, pw + 20 - slide, top, 0, top]);
  const l = g.createLinearGradient(0, 0, 0, top);
  l.addColorStop(0, e.good ? p.ground : "#3a1a1d"); l.addColorStop(1, e.good ? p.deep : "#170c0f");
  poly(g, l, [0, 0, pw + lean - slide, 0, pw - slide, top, 0, top]);
  const ex = pw / 2 + lean * 0.35 - slide, ey = top / 2 - 2, es = top * (wide ? 0.74 : 0.62);

  scoreBar(g, P, c, pal, W, top, bar, wide, tone);

  if (e.mark === "two") big(P, "2", ex, ey, top * 0.92, pw * 0.8, PAPER, "rgba(0,0,0,0.5)", 8);
  else if (e.good) posts(g, P, ex, ey, es, GOLD, true);
  else posts(g, P, ex - es * 0.16, ey, es * 0.9, DIM, false);

  const grow = part(t, 0.15, 0.6);
  const x0 = pw + lean + (wide ? 40 : 44);
  if (wide) {
    // Side by side: what was tried, in two lines, and how it went.
    const vw = Math.round(W * 0.37), vx = W - vw, room = vx - x0 - 36, cx = x0 + room / 2;
    const cut = e.title.indexOf(" ");
    const rows = cut > 0 ? [e.title.slice(0, cut), e.title.slice(cut + 1)] : [e.title];
    const size = Math.min(...rows.map((r) => P.fit(r, 112, room)));
    rows.forEach((r, i) => big(P, r, cx, top / 2 + (i - (rows.length - 1) / 2) * 94 - 3, size, room, PAPER, "rgba(0,0,0,0.6)", 5));
    const at = vx + (1 - grow) * vw * 0.4;
    poly(g, spark, [at + lean - 14, 0, W, 0, W, top - 8, at - 14, top - 8]);
    poly(g, tone, [at + lean, 0, W, 0, W, top - 8, at, top - 8]);
    if (t > 0.15) call(g, P, e, vx + vw / 2 + 10, top / 2 - 2, 150, vw - 10);
    return;
  }
  const room = W - x0 - 40, cx = x0 + room / 2, vh = 156, vy = 198;
  big(P, e.title, cx, 116, 140, room, PAPER, "rgba(0,0,0,0.6)", 5);
  const vw = room * (0.6 + 0.4 * grow);
  slant(g, tone, cx - vw / 2 - 10, vy, vw, vh, 20);
  P.fill(spark, cx - vw / 2 - 10, vy + vh, vw, 8);
  if (t > 0.15) call(g, P, e, cx, vy + vh / 2, vh, room);
}

// ---------------------------------------------------------------- steal

// A turnover given up, and a stop made.
const LOST = { tone: BAD, top: "#3a0f12", foot: "#14080b", glow: "rgba(255,60,50,0.22)", chevron: "255,90,79" };
const WON = { tone: GOOD, top: "#0f3a26", foot: "#07150f", glow: "rgba(60,220,130,0.2)", chevron: "61,220,132" };

function paintSteal(g, P, c, pal, W, H, wide, e, t) {
  const p = pal[e.side] || pal[1], bar = barOf(wide), top = H - bar, k = e.good ? WON : LOST;
  P.grad(0, 0, W, top, k.top, k.foot);
  const hz = wide ? 20 : 30, drift = (1 - ease(t)) * 240;
  P.fill(k.tone, 0, 0, W, hz);
  stripes(g, k.foot, 0, 0, W, hz, hz * 2.4, hz * 1.2, drift);
  glow(g, P, 0, hz, W, top - hz, k.glow, W * 0.45);
  // Chevrons driving toward the team that takes the ball.
  const dir = e.side === 0 ? -1 : 1, push = (1 - part(t, 0, 0.6)) * 200;
  const d = wide ? 48 : 50, w = wide ? 36 : 30, gap = wide ? 18 : 20;
  for (let i = 0; i < 3; i++) {
    const cy = hz + (top - hz) / 2, hh = (top - hz) * 0.4;
    const x = (dir > 0 ? 22 + i * (w + gap) : W - 22 - i * (w + gap)) - dir * push;
    poly(g, `rgba(${k.chevron},${(0.25 + i * 0.2).toFixed(2)})`, [x, cy - hh, x + dir * w, cy - hh, x + dir * (w + d), cy, x + dir * w, cy + hh, x, cy + hh, x + dir * d, cy]);
  }

  scoreBar(g, P, c, pal, W, top, bar, wide, k.tone, wide ? { text: shortOf(e), bg: p.ground, fg: PAPER, icon: true } : null);

  const shake = t < 0.6 && !e.good ? Math.round(Math.sin(t * 60) * 14 * (1 - t / 0.6)) : 0;
  const used = 22 + 3 * (w + gap) + d + 10, room = W - used - 40, cx = (dir > 0 ? used : 40) + room / 2;
  if (wide) {
    big(P, e.title, cx + shake, hz + (top - hz) / 2 - 4, 190, room, PAPER, k.tone, 8);
    return;
  }
  const words = e.title.split(" ");
  const lh = 88, ly = top - lh - 34, mid = (hz + ly) / 2;
  if (e.title.length > 13 && words.length > 1) {
    // Two rows of the nearest lengths.
    let a = words[0], b = words.slice(1).join(" ");
    for (let i = 2; i < words.length; i++) {
      const x = words.slice(0, i).join(" "), y = words.slice(i).join(" ");
      if (Math.max(x.length, y.length) < Math.max(a.length, b.length)) [a, b] = [x, y];
    }
    const size = Math.min(P.fit(a, 124, room), P.fit(b, 124, room));
    big(P, a, cx + shake, mid - 50, size, room, PAPER, k.tone, 6);
    big(P, b, cx + shake, mid + 50, size, room, PAPER, k.tone, 6);
  } else big(P, e.title, cx + shake, mid, 180, room, PAPER, k.tone, 8);

  if (e.line) {
    const icon = lh * 0.62, sp = 22;
    const size = P.fit(e.line, lh * 0.8, room - icon - sp - 70);
    const tw = P.width(e.line, size), all = icon + sp + tw;
    const lw = (all + 70) * (0.7 + 0.3 * part(t, 0.1, 0.6));
    slant(g, lit(p), cx - lw / 2 - 16, ly - 5, lw + 12, lh + 10, 20);
    slant(g, p.ground, cx - lw / 2 - 10, ly, lw, lh, 20);
    if (t > 0.15) {
      const left = cx - all / 2;
      swap(g, P, left + icon / 2, ly + lh / 2, icon, "rgba(255,255,255,0.55)", PAPER);
      P.text(e.line, left + icon + sp + tw / 2, ly + lh / 2, size, PAPER);
    }
  }
}

// ---------------------------------------------------------------- close

function paintClose(g, P, c, pal, W, H, wide, e, t) {
  const fin = e.kind === "final";
  const accent = fin ? GOLD : ICE, ink = fin ? "#14110a" : "#0d1b2e";
  const head = wide ? 112 : 128;
  P.grad(0, 0, W, H, fin ? "#1c1a14" : "#15263c", INK);
  const open = part(t, 0, 0.55);
  const side = Math.round(W * (wide ? 0.35 : 0.36)), mid = W - 2 * side, body = H - head;
  c.teams.forEach((tm, i) => {
    const p = pal[i], won = fin && e.side === i, lost = fin && e.side >= 0 && e.side !== i;
    const x = i ? W - side : 0, cx = x + side / 2;
    g.save();
    g.translate((1 - open) * side * 0.6 * (i ? 1 : -1), 0);
    if (lost) P.grad(x, head, side, body, mix(p.ground, INK, 0.6), INK);
    else P.grad(x, head, side, body, p.ground, p.deep);
    P.fill(lost ? "#3a4250" : p.trim, x, head, side, wide ? 8 : 12);
    if (wide) {
      const tag = Math.round(side * 0.44), tx = i ? x + side - tag : x;
      P.fill(lost ? "#2a313d" : p.trim, tx, head, tag, body);
      if (won) P.fill(GOLD, i ? tx - 10 : tx + tag, head, 10, body);
      P.text(tm.abbr, tx + tag / 2, head + body / 2, 110, lost ? DIM : p.onTrim, { max: tag - 28 });
      P.figures(tm.points, i ? x + (side - tag) / 2 : x + tag + (side - tag) / 2, head + body / 2, 190, lost ? DIM : PAPER, { max: side - tag - 36 });
    } else {
      const nh = 112;
      P.fill("rgba(0,0,0,0.3)", x, head + 12, side, nh);
      P.text(tm.abbr, cx, head + 12 + nh / 2, 100, lost ? DIM : PAPER, { max: side - 50 });
      P.figures(tm.points, cx, head + 12 + nh + (body - nh - 12) / 2 - 4, 250, lost ? DIM : PAPER, { max: side - 50 });
    }
    if (won) {
      P.fill(GOLD, x, H - 14, side, 14);
      if (!wide) P.fill(GOLD, i ? x : x + side - 10, head, 10, body);
    }
    g.restore();
  });
  P.grad(side, head, mid, body, SLATE, INK);
  const cx = W / 2;
  if (wide) {
    P.text(c.quarter, side + mid * 0.25, head + 56, 72, accent, { max: mid * 0.28 });
    P.figures(c.clock, side + mid * 0.66, head + 56, 86, PAPER, { max: mid * 0.5 });
  } else {
    P.text(c.quarter, cx, head + 78, 84, accent, { max: mid - 40 });
    P.figures(c.clock, cx, head + 172, 110, PAPER, { max: mid - 36 });
  }

  // The head: a band that opens from the middle.
  const hw = W * (0.6 + 0.4 * part(t, 0, 0.5));
  P.fill(accent, cx - hw / 2, 0, hw, head);
  const size = P.fit(e.title, head * (wide ? 1 : 0.86), W * 0.6), tw = P.width(e.title, size);
  const rule = Math.max(0, (hw - tw) / 2 - 70);
  if (rule > 20) {
    for (const s of [-1, 1]) {
      const x = s < 0 ? cx - tw / 2 - 36 - rule : cx + tw / 2 + 36;
      if (fin) {
        P.fill(ink, x, head / 2 - 14, rule, 10);
        P.fill(ink, x, head / 2 + 4, rule, 10);
      } else {
        // Halftime: hash marks running off from the word.
        const n = Math.floor(rule / 34), hh = head * 0.4;
        for (let k = 0; k < n; k++) {
          const h = k % 3 ? hh * 0.55 : hh;
          P.fill(ink, s < 0 ? x + rule - 10 - k * 34 : x + k * 34, head / 2 - h / 2, 10, h);
        }
      }
    }
  }
  P.text(e.title, cx, head / 2 + 2, size, ink);

  if (e.line) {
    const lh = wide ? 84 : 90, ly = H - lh - (wide ? 14 : 34);
    const lead = e.side >= 0 ? pal[e.side] : null;
    const bg = fin && lead ? GOLD : lead ? lead.ground : "#2a3444", fg = fin && lead ? ink : PAPER;
    P.fill(bg, side + 14, ly, mid - 28, lh);
    if (!fin && lead) P.fill(lead.trim, side + 14, ly + lh - 7, mid - 28, 7);
    P.text(e.line, cx, ly + lh / 2 - (fin ? 0 : 3), lh * 0.78, fg, { max: mid - 52 });
  }
}

const FAMILIES = { score: paintScore, kick: paintKick, steal: paintSteal, close: paintClose };
const known = (e) => !!e && Object.hasOwn(FAMILIES, e.family) && !!e.title;

export function paintEventScreen(g, P, c, pal, W, H, wide) {
  const e = c.event;
  if (!known(e)) return false;
  FAMILIES[e.family](g, P, c, pal, W, H, wide, e, Number.isFinite(e.t) ? clamp(e.t, 0, 1) : 1);
  return true;
}

export function paintEventRibbon(g, P, c, pal, W, H) {
  const e = c.event;
  if (!known(e)) return false;
  const long = W / H >= 11;
  const p = pal[e.side] || pal[0];
  let bg = GOLD, fg = "#14110a", words = e.title;
  if (e.family === "score") {
    bg = p.trim; fg = p.onTrim;
    // The opponent's score names them, as a ribbon has little else to say whose it is.
    const who = e.side === 1 && e.good === false && e.short && c.teams[1] && c.teams[1].abbr;
    if (who) words = `${who} ${e.title}`;
  }
  else if (e.family === "kick") { bg = e.good ? GOOD : BAD; fg = PAPER; words = `${long ? e.title : e.title.replace(/^\d+-YD /, "")} ${e.line}`; }
  else if (e.family === "steal") { bg = e.good ? GOOD : BAD; fg = PAPER; }
  else if (e.kind === "halftime") { bg = ICE; fg = "#0d1b2e"; }

  // Each part takes the width its words need. Long names give way to
  // abbreviations, for both teams at once.
  const box = long ? 116 : 100, pad = long ? 28 : 18, fixed = 10 + box + pad;
  const need = (names, px) => fixed + Math.max(...names.map((n) => P.width(n, px)));
  const ask = P.width(words, long ? 78 : 66) + (long ? 80 : 36);
  let names = c.teams.map((t) => (long && t.name) || t.abbr || t.name || "");
  if (long && need(names, 58) > (W - ask) / 2) names = c.teams.map((t) => t.abbr || t.name || "");
  const least = Math.min(W * 0.36, need(names, long ? 58 : 50));
  const side = Math.round(clamp((W - ask) / 2, least, Math.max(least, Math.min(W * 0.34, need(names, 78)))));
  const mid = W - 2 * side;
  c.teams.forEach((t, i) => {
    const x0 = i ? W - side : 0, q = pal[i];
    P.fill(q.ground, x0, 0, side, H);
    P.fill(q.trim, i ? x0 : x0 + side - 10, 0, 10, H);
    const bx = i ? x0 + 10 : x0 + side - 10 - box;
    P.fill("rgba(0,0,0,0.5)", bx, 0, box, H);
    P.figures(t.points, bx + box / 2, 50, 86, PAPER, { max: box - 12 });
    const room = side - 10 - box;
    P.text(names[i], (i ? bx + box : 0) + room / 2, 50, 78, PAPER, { max: room - pad });
  });
  P.fill(bg, side, 0, mid, H);
  const size = P.fit(words, 80, mid - (long ? 60 : 28)), tw = P.width(words, size);
  const run = (mid - tw) / 2 - 50;
  if (long && run > 60) {
    stripes(g, "rgba(0,0,0,0.28)", side + 16, 14, run, H - 28, 44, 20);
    stripes(g, "rgba(0,0,0,0.28)", side + mid - 16 - run, 14, run, H - 28, 44, 20);
  }
  P.text(words, W / 2, 50, size, fg);
  return true;
}
