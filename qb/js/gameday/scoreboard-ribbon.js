import { INK, PAPER, GOLD, boardColors, within, scored, status } from "./scoreboard-pen.js";
import { paintEventRibbon } from "./scoreboard-event.js";

// One line for a ribbon board or a strip under the screen.
export function paintRibbon(g, c, x, y, w, h, opts) {
  within(g, x, y, w, h, opts, (P) => {
    const H = 100, k = h / H, W = w / k;
    g.scale(k, k);
    P.fill(INK, 0, 0, W, H);
    const pal = c.teams.map(boardColors);
    const live = c.kind === "live" && scored(c);
    if (live && c.event && paintEventRibbon(g, P, c, pal, W, H)) return;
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
