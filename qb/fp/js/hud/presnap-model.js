// What the dock says and where it, the panels and the play card sit.
// No DOM here, so tests run it under Node.
import { screenShape } from "./presnap-shared.js";
import { DRAWER_W } from "./presnap-drawer-model.js";
import { AUDIBLES_W } from "./presnap-audibles-model.js";
import { runoffWords } from "./tools-model.js";
import { cardSizer } from "./card-size.js";
export * from "./presnap-shared.js";
export * from "./presnap-drawer-model.js";
export * from "./presnap-audibles-model.js";
export * from "./tools-model.js";
export * from "./card-size.js";

const LIVE_ICONS = { Scramble: "run", "Throw away": "arc", Run: "run", Give: "swap", Keep: "run", Slide: "down", "Set feet": "target" };

// How a button main.js asked for is drawn in the dock.
// Null for one that has nothing to add: Scramble while its choice is open.
export function dockItem({ label, keys = [], cls = "", disabled = false, role = "", live = false, choosing = false, runoff = null }) {
  if (live && choosing && label === "Scramble") return null;
  const has = (c) => cls.split(/\s+/).includes(c);
  const it = { id: role || label, label, sub: "", keys, primary: has("primary"), on: has("on"), disabled, tone: "", icon: "", group: "main", role };
  if (role === "card") return { ...it, label: "Play card", short: "Card", icon: "card" };
  if (role === "adjust") return { ...it, label: "Adjust", icon: "sliders" };
  if (role === "cam") return { ...it, icon: label === "Helmet" ? "helmet" : "camera" };
  if (live) return { ...it, icon: LIVE_ICONS[label] || "", lead: label === "Give", big: label === "Give" || label === "Keep" || label === "Slide" };
  if (label.startsWith("Next Snap")) {
    const r = runoffWords(runoff);
    return { ...it, id: "go", label: "Next snap", sub: r.text, tone: r.tone, title: r.long || "" };
  }
  if (it.primary || has("go")) it.id = "go";
  if (label === "Reading… held") return { ...it, label: "Reading…", sub: "Snap queued", wait: true };
  if (label === "Reading…") return { ...it, wait: true };
  if (label === "Snap armed") return { ...it, label: "Snap armed", sub: "After motion", wait: true };
  if (label === "Stop tape") return { ...it, icon: "stop" };
  if (label === "Skip the run") return { ...it, icon: "skip" };
  if (label === "Teach tape") return { ...it, icon: "film" };
  return it;
}


// Which dock this is. Skipping the run, watching the ball and the moment
// after the whistle keep to the corners the pocket moves were in.
export function dockMode(app, ctx = {}, items = []) {
  const s = app.state;
  if (ctx.live) return "live";
  if (ctx.hold) return "hold";
  if (app.runFilm) return "film";
  if (!s) return "";
  if (s.phase === "presnap") return app.huddle ? "huddle" : "line";
  if (s.phase === "air" || s.phase === "yac") return "film";
  return items.length && items.every((it) => it.role === "cam") ? "film" : s.phase;
}

// Widths the panels are built for.
export const PANEL = { drawer: DRAWER_W, audibles: AUDIBLES_W };

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// Where the play card and an open panel go, in HUD pixels.
//   w, h    the stage
//   inset   { left, right, bottom } margins
//   top     the lowest edge of the score bug and clock
//   dock    { left, top, right, bottom } or null
//   card    null, or { expanded, facts }
//   panel   null, or { kind: "drawer" | "audibles", h, w?, fit? }
// Returns { shape, card, panel, yields }. `bottom` is measured up from the
// stage's bottom edge; `yields` says the card stepped aside for the panel.
export function arrange(input) {
  const out = arrangeAll(input);
  // A panel may adjust the layout it was given.
  return input.panel && input.panel.fit ? input.panel.fit(out, input) || out : out;
}

function arrangeAll({ w, h, inset = {}, top = 48, dock = null, card = null, panel = null, touch = false, align = "center" }) {
  const shape = screenShape(w, h);
  const L = inset.left ?? 12;
  const R = inset.right ?? 12;
  const B = inset.bottom ?? 12;
  const gap = shape === "wide" ? 12 : 8;
  const ceil = top + gap;
  const full = w - L - R;
  const floor = h - B;
  const overDock = dock ? dock.top - gap : floor;
  // The lowest a box from the left margin, `bw` wide, may reach.
  const floorFor = (bw) => (shape === "narrow" || (dock && L + bw > dock.left - gap) ? overDock : floor);

  const pick = card ? cardSizer({ w, h, shape, L, ceil, full, floor, overDock, floorFor, card, touch }) : null;

  if (!panel) return { shape, card: card ? pick(full) : null, panel: null, yields: false };

  const pw = Math.min(full, panel.w || PANEL[panel.kind][shape]);
  const room = Math.floor(overDock - ceil);
  // Keep a strip above the panel for the radio where there is one to keep.
  const radio = shape === "short" ? 0 : 96;
  const ph = panel.h || 340;
  const maxH = room - radio >= ph ? room - radio : room;
  const place = (lo) => {
    const want = !dock ? (w - pw) / 2 : align === "right" ? dock.right - pw : (dock.left + dock.right - pw) / 2;
    return { left: Math.round(clamp(want, lo, Math.max(lo, w - R - pw))), bottom: Math.round(h - overDock), w: pw, maxH };
  };

  if (!card) return { shape, card: null, panel: place(L), yields: false };
  const beside = full - pw - gap;
  if (shape !== "narrow" && beside >= 236) {
    const c = pick(beside);
    return { shape, card: c, panel: place(L + c.w + gap), yields: false };
  }
  return { shape, card: null, panel: place(L), yields: true };
}
