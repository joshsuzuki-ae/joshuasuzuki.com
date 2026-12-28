import { seen } from "../sim/vision.js";
import { drawWeather } from "../render/stadium.js";
import { BRAND } from "../brand.js";
import { readColor } from "./scene.js";
import { LABEL_FONT, placeTagBox, chip, tag, anchorShown, fitFont } from "../render/renderer.js";

export { placeTagBox };

// The flat layer over the 3D picture: the receivers' badges, defender labels
// on the film, the teach tape's notes, rain and snow in front of the lens,
// the replay stinger, and the edge of the screen going red under pressure.

const FONT = LABEL_FONT;
const SHORT = { LE: "DE", RE: "DE", LDT: "DT", RDT: "DT", LCB: "CB", RCB: "CB", NB: "NB", FS: "FS", SS: "SS", MIKE: "M", WILL: "W", SAM: "S", DIME: "DB" };

export const blindfoldShown = (s, { coach = false } = {}) => !coach && !!s.blind;
export const pressureVignetteShown = (s, { coach = false } = {}) => !coach && s.phase === "live" && !!s.ball && s.ball.state === "held" && !!s.pressure;

// TV replay: a team-color wipe over the cut in and out, and a REPLAY bug
// while it runs.
const replayFx = { on: false, at: -9 };
function replayGraphics(g, W, H, now, on, theme, insets = null) {
  if (on !== replayFx.on) {
    replayFx.on = on;
    replayFx.at = now;
  }
  const k = now - replayFx.at;
  if (k >= 0 && k < 0.5) {
    const u = Math.max(0, (k - 0.12) / 0.38);
    const e = u * u * (3 - 2 * u);
    const slant = H * 0.4;
    const band = W + slant + 24;
    const x = e * (W + slant + 30);
    g.fillStyle = theme.home.primary;
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x + band, 0);
    g.lineTo(x + band - slant, H);
    g.lineTo(x - slant, H);
    g.closePath();
    g.fill();
    g.fillStyle = theme.home.secondary;
    g.beginPath();
    g.moveTo(x - 16, 0);
    g.lineTo(x, 0);
    g.lineTo(x - slant, H);
    g.lineTo(x - slant - 16, H);
    g.closePath();
    g.fill();
    g.fillStyle = "#ffffff";
    const words = on ? `${BRAND.wordmark} REPLAY` : theme.home.label.toUpperCase();
    fitFont(g, words, Math.min(96, H * 0.16), W - 32);
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(words, x + W / 2, H / 2);
  }
  if (!on || k < 0.3) return;
  const w = 124;
  const h = 30;
  const x0 = insets ? W - insets.right - w - 16 : W - w - 20;
  const y0 = insets ? insets.top + 12 : 64;
  g.fillStyle = "rgba(11,13,17,0.92)";
  g.fillRect(x0, y0, w, h);
  g.fillStyle = theme.home.primary;
  g.fillRect(x0, y0 + h - 4, w, 4);
  g.fillStyle = (now * 2) % 2 < 1.3 ? "#ff3b30" : "rgba(255,59,48,0.25)";
  g.beginPath();
  g.arc(x0 + 18, y0 + h / 2 - 1, 4.5, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = "#ffffff";
  g.font = `800 italic 18px ${FONT}`;
  g.textAlign = "left";
  g.textBaseline = "middle";
  g.fillText("REPLAY", x0 + 32, y0 + h / 2);
}

// o: { g, W, H, state, view, now, project(x, y, z), info (who is drawn and
// where his head is), small }
export function drawOverlay(o) {
  const { g, W, H, state: s, view, now, project, info } = o;
  const vis = view.vision;
  const presnap = s.phase === "presnap";
  const aids = view.aids || {};
  const theme = view.theme;

  if (theme) drawWeather(g, s.weather, { W, H }, now, view.quality || 0, theme);

  // QB1 hands over the boxes its graphics cover; other callers keep the plain layout.
  const hud = o.hud || null;
  const placed = [];
  const chips = view.chips || null;
  if (chips) chips.length = 0;

  // Badges: the reads at the line; after the snap the man in focus (and the
  // read numbers when that aid is on).
  if (!view.huddle && (presnap || s.phase === "live")) {
    const items = [];
    for (const p of s.offense) {
      if (p.pos === "OL" || p.pos === "QB") continue;
      if (p.routeKey === "block" && !presnap) continue;
      const focus = view.focusId === p.id;
      if (!p.readNum && !focus) continue;
      if (!presnap && !aids.readNums && !focus) continue;
      const hi = info.get(p.id);
      if (!hi) continue;
      const sp = project(hi.head[0], hi.head[1], hi.head[2] + 0.25);
      if (sp) items.push({ p, sp, focus });
    }
    items.sort((a, b) => b.sp.y - a.sp.y);
    for (const { p, sp, focus } of items) {
      const route = presnap && focus && view.routeNames && view.routeNames[p.id] ? ` ${view.routeNames[p.id]}` : "";
      chip(g, sp.x, sp.y, { num: p.readNum, text: `${p.label}${route}`, color: readColor(p.readNum), hot: s.hotId === p.id && presnap, focus, dim: vis && seen(vis.v, p.x, p.y) < 1 && !focus, placed, small: o.small, W, H, hud, chips, id: p.id });
    }
  }
  if (hud) placed.push(...hud);
  if (view.defLabels) {
    const defs = [];
    for (const d of s.defense) {
      if ((d.pos === "DL" || d.pos === "EDGE") && s.phase !== "dead") continue;
      const hi = info.get(d.id);
      if (!hi) continue;
      const sp = project(hi.head[0], hi.head[1], hi.head[2] + 0.2);
      if (sp && (!hud || anchorShown(sp.x, sp.y, W, H, hud))) defs.push({ d, sp });
    }
    defs.sort((a, b) => b.sp.y - a.sp.y || a.sp.x - b.sp.x);
    for (const { d, sp } of defs) {
      tag(g, sp.x, sp.y, SHORT[d.role] || d.role, "#ffffff", "rgba(10,12,16,0.74)", { placed, W, H });
    }
  }
  if (view.tele) {
    for (const m of view.tele) {
      if (!m.label) continue;
      const sp = project(m.x, m.y, 2.8);
      if (sp) tag(g, sp.x, sp.y, m.label, "#0b0d11", m.color || "#ffd84a", { placed, W, H });
    }
  }

  const coach = !!view.coach;
  // Play-action: his back is to the defense.
  if (blindfoldShown(s, { coach })) {
    g.fillStyle = "rgba(5,10,20,0.55)";
    g.fillRect(0, 0, W, H);
    g.fillStyle = "rgba(255,255,255,0.9)";
    fitFont(g, "BACK TO THE DEFENSE: SELLING THE FAKE", 26, W - 24, "700 italic");
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText("BACK TO THE DEFENSE: SELLING THE FAKE", W / 2, H * 0.3);
  }

  // Pressure: the edge of the screen he is coming from goes red.
  if (pressureVignetteShown(s, { coach })) {
    const pr = s.pressure;
    const k = pr.level === "hurried" ? 0.75 : pr.level === "muddy" ? 0.4 : pr.ttc < 1.6 ? 0.15 : 0;
    const r = k ? s.byId[pr.rusherId] : null;
    const a = r && project(s.qb.x, s.qb.y, 1);
    const b = r && project(r.x, r.y, 1);
    if (a && b) {
      const dx = b.x - a.x;
      const side = Math.abs(dx) < 30 ? "bottom" : dx < 0 ? "left" : "right";
      const grad = side === "left" ? g.createLinearGradient(0, 0, W * 0.22, 0) : side === "right" ? g.createLinearGradient(W, 0, W * 0.78, 0) : g.createLinearGradient(0, H, 0, H * 0.75);
      grad.addColorStop(0, `rgba(255,40,40,${0.55 * k})`);
      grad.addColorStop(1, "rgba(255,40,40,0)");
      g.fillStyle = grad;
      g.fillRect(0, 0, W, H);
    }
  }
  if (theme) replayGraphics(g, W, H, now, !!view.replay, theme, o.insets || null);
}
