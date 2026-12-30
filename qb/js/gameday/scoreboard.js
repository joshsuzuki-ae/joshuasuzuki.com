// What a stadium scoreboard says and how it is painted, for either
// renderer. No three.js here: these functions read a snap and paint into
// a 2D canvas context.

const ORD = ["1ST", "2ND", "3RD", "4TH"];
import { INK, PAPER, DIM, GOLD, clamp, up, boardColors, within, scored, pips, field, status } from "./scoreboard-pen.js";
import { paintEventScreen } from "./scoreboard-event.js";

export { boardColors };
export { paintRibbon } from "./scoreboard-ribbon.js";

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
// Optional `live.event` ({ key, ... }) is drawn by scoreboard-event.js.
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
    key: [side(a), side(b), c.quarter, c.clock, c.down, c.spot, c.los, c.togo, c.news, c.tone, ...(c.event ? [c.event.key] : [])].join("|"),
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
    if (c.kind === "live" && scored(c)) {
      if (!(c.event && paintEventScreen(g, P, c, pal, W, H, wide))) (wide ? wideLive : tallLive)(P, c, pal, W, H);
    }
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
