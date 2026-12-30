import { INK, PAPER, GOLD, clamp, boardColors, within, scored, status } from "./scoreboard-pen.js";
import { paintEventRibbon } from "./scoreboard-event.js";

// Ribbons are often only 15–25 pixels tall on screen, so each part takes
// the width its words need. Laid out in a space 100 high.
const H = 100, TRIM = 10, GAP = 16;
const LONG = { box: 116, pad: 24, score: 88, label: 78, quarter: 72, clock: 84, news: 76, least: 58, most: 0.36 };
const SHORT = { box: 100, pad: 16, score: 86, label: 76, quarter: 70, clock: 82, news: 66, least: 50, most: 0.33 };
// Full names give way to abbreviations below this size.
const NAME_MIN = 58;

const textW = (P, s, px) => (s ? P.width(String(s), px) : 0);
const figW = (P, s, px) => [...String(s || "")].reduce((a, ch) => a + (/\d/.test(ch) ? px * 0.5 : P.width(ch, px) + px * 0.04), 0);
// status() in scoreboard-pen.js leaves its words this share of its width.
const statusW = (P, s, px, news) => textW(P, s, px) / (news ? 0.92 : 0.9);

// Quarter and clock. The clock keeps room for "00:00", so nothing shifts
// or shrinks when it passes 10:00.
function clockGroup(P, c, L) {
  const q = textW(P, c.quarter, L.quarter);
  const slot = c.clock ? Math.max(figW(P, c.clock, L.clock), figW(P, "00:00", L.clock)) : 0;
  const gap = q && slot ? GAP : 0, inner = q + gap + slot;
  return { q, slot, gap, inner, w: inner ? inner + 2 * L.pad : 0 };
}
function drawClock(P, c, L, G, x, w) {
  if (!G.inner) return;
  const k = Math.min(1, (w - L.pad) / G.inner), x0 = x + (w - G.inner * k) / 2;
  P.text(c.quarter || "", x0 + (G.q * k) / 2, 50, L.quarter * k, GOLD);
  P.figures(c.clock || "", x0 + (G.q + G.gap + G.slot / 2) * k, 50, L.clock * k, PAPER);
}

// Both teams in one form: full names while each stays legible.
function labels(P, teams, long, room) {
  const names = teams.map((t) => t.name || t.abbr || "");
  if (long && names.every((n) => !n || P.fit(n, NAME_MIN, room) >= NAME_MIN)) return names;
  return teams.map((t) => t.abbr || t.name || "");
}

// One line for a ribbon board or a strip under the screen.
export function paintRibbon(g, c, x, y, w, h, opts) {
  within(g, x, y, w, h, opts, (P) => {
    const k = h / H, W = w / k;
    g.scale(k, k);
    P.fill(INK, 0, 0, W, H);
    const pal = c.teams.map(boardColors);
    const live = c.kind === "live" && scored(c);
    if (live && c.event && paintEventRibbon(g, P, c, pal, W, H)) return;
    const long = W / H >= 11, L = long ? LONG : SHORT;
    const ends = (side) => c.teams.forEach((t, i) => {
      const x0 = i ? W - side : 0;
      P.fill(pal[i].ground, x0, 0, side, H);
      P.fill(pal[i].trim, i ? x0 : x0 + side - TRIM, 0, TRIM, H);
    });

    if (!live) {
      const side = Math.round(W * (long ? 0.27 : 0.29)), mid = W - 2 * side;
      ends(side);
      labels(P, c.teams, long, side - 50).forEach((s, i) => P.text(s, (i ? W - side : 0) + side / 2, 50, 74, PAPER, { max: side - 50 }));
      P.text(c.kind === "message" ? c.main : c.news || c.down, W / 2, 50, 78, GOLD, { max: mid - 40 });
      return;
    }

    const fixed = TRIM + L.box + L.pad;
    const G = clockGroup(P, c, L);
    const sideFor = (mid) => Math.round(clamp((W - mid) / 2, W * 0.2, W * L.most));
    // The steady layout holds room for the longest down, so the sides and
    // the form of the names stay put from down to down.
    const downW = long ? Math.min(W * 0.3, statusW(P, "4TH & GOAL", 80)) : 0;
    let side = sideFor(G.w + downW), clockW = G.w;
    const names = labels(P, c.teams, long, side - fixed);
    const said = c.news || (long ? c.down : "");
    if (c.news) {
      const ask = statusW(P, said, L.news, true);
      const least = clamp(fixed + Math.max(...names.map((n) => textW(P, n, L.least))), W * 0.2, side);
      const spare = W - 2 * least;
      // A long headline has the middle to itself.
      if (!long || (L.news * (spare - clockW)) / ask < NAME_MIN) clockW = 0;
      side = Math.min(side, sideFor(clockW + Math.min(ask, spare - clockW)));
    } else if (long && said) {
      side = sideFor(G.w + Math.max(downW, Math.min(W * 0.3, statusW(P, said, 80))));
    }
    const mid = W - 2 * side;
    clockW = said ? Math.min(clockW, mid) : mid;

    ends(side);
    c.teams.forEach((t, i) => {
      const bx = i ? W - side + TRIM : side - TRIM - L.box;
      P.fill("rgba(0,0,0,0.5)", bx, 0, L.box, H);
      P.figures(t.points, bx + L.box / 2, 50, L.score, PAPER, { max: L.box - 12 });
      const room = side - TRIM - L.box;
      P.text(names[i], (i ? bx + L.box : 0) + room / 2, 50, L.label, PAPER, { max: room - L.pad });
    });
    if (clockW > 0) drawClock(P, c, L, G, side, clockW);
    if (said) status(P, { ...c, spot: "" }, side + clockW, 0, mid - clockW, H);
  });
}
