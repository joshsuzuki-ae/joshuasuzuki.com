// Pieces every hub screen shares: icons, team light, meters, spatial focus.
import { h } from "../../../js/ui/dom.js";

const NS = "http://www.w3.org/2000/svg";
export function svg(tag, attrs = {}, ...kids) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.append(...kids.flat());
  return el;
}

const ICONS = {
  play: "M7 4.5v15l12.5-7.5z",
  pause: "M7 5h3.5v14H7zM13.5 5H17v14h-3.5z",
  restart: "M4.5 12a7.5 7.5 0 1 0 2.4-5.5M4.5 4v4.5H9",
  quit: "M10 4.5H5v15h5M10 12h10M16 8l4 4-4 4",
  settings: "M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5",
  controls: "M7.5 7h9a4.5 4.5 0 0 1 4.4 3.6l1 5.4a2.6 2.6 0 0 1-4.5 2.2L15.5 16h-7l-1.9 2.2a2.6 2.6 0 0 1-4.5-2.2l1-5.4A4.5 4.5 0 0 1 7.5 7zM8 10v4M6 12h4M15.5 11h.01M18 13h.01",
  credits: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5.5M12 7.6h.01",
  sound: "M4 9.5h3.5L12 5.5v13l-4.5-4H4zM15.5 9a4.2 4.2 0 0 1 0 6M18.3 6.3a8 8 0 0 1 0 11.4",
  mute: "M4 9.5h3.5L12 5.5v13l-4.5-4H4zM16 9.5l5 5M21 9.5l-5 5",
  out: "M14 4h6v6M20 4l-9 9M18 14v6H4V6h6",
  clock: "M12 21a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM12 9v4l2.5 2M9.5 2.5h5",
  book: "M4 5.5C7 4 9.5 4.3 12 6c2.5-1.7 5-2 8-.5V19c-3-1.5-5.5-1.2-8 .5-2.5-1.7-5-2-8-.5zM12 6v13.5",
  next: "M9 5l7 7-7 7",
  back: "M15 5l-7 7 7 7",
  check: "M5 12.5l4.5 4.5L19 7.5",
  warn: "M12 3.5L22 20H2zM12 10v4.5M12 17.2h.01",
  sun: "M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4",
  moon: "M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5z",
  wind: "M3 9h11a3 3 0 1 0-3-3M3 13h15a3 3 0 1 1-3 3M3 17h7",
  rain: "M7 15a4.5 4.5 0 1 1 1-8.9A5.5 5.5 0 0 1 18.5 8 3.5 3.5 0 0 1 18 15zM8 18l-1 2.5M12.5 18l-1 2.5M17 18l-1 2.5",
  snow: "M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9",
  arrows: "M12 3v18M3 12h18M9.5 5.5L12 3l2.5 2.5M9.5 18.5L12 21l2.5-2.5M5.5 9.5L3 12l2.5 2.5M18.5 9.5L21 12l-2.5 2.5",
  enter: "M20 5v8H5M10 8l-5 5 5 5",
};

export function icon(name, cls = "") {
  const filled = name === "play" || name === "pause";
  return svg("svg", { class: `hb-ico ${filled ? "fill" : ""} ${cls}`, viewBox: "0 0 24 24", "aria-hidden": "true" }, svg("path", { d: ICONS[name] }));
}

export const el = (cls, ...kids) => h("div", { class: cls }, ...kids);
export const sp = (cls, ...kids) => h("span", { class: cls }, ...kids);
export const key = (text) => h("kbd", { class: "hb-key" }, text);

// ---------------------------------------------------------------- color
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const hex = (c) => "#" + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("");
const lum = (c) => (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255;
const sat = (c) => (Math.max(...c) - Math.min(...c)) / 255;
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

// A team's colors as light on a dark stage: `wash` is deep enough to carry
// white type, `glow` bright enough to read on graphite.
export function light(primary, secondary) {
  let p = rgb(primary);
  let s = rgb(secondary);
  if (lum(p) < 0.13 && sat(p) < 0.2) {
    // Near-black teams are lit by their trim.
    const trim = s;
    p = mix(trim, [34, 38, 48], 0.8);
    return { wash: hex(p), glow: hex(lum(trim) < 0.45 ? mix(trim, [255, 255, 255], 0.3) : trim), deep: hex(mix(p, [8, 9, 12], 0.75)) };
  }
  let wash = p;
  if (p[0] > 200 && p[1] > 60 && p[2] < 80) wash = mix(p, [20, 12, 10], 0.28);
  if (lum(wash) > 0.36) wash = mix(wash, [10, 12, 16], Math.min(0.6, (lum(wash) - 0.36) * 1.6 + 0.15));
  if (lum(wash) < 0.18) {
    const k = Math.min(2.2, 125 / Math.max(...wash, 1));
    wash = k > 1 ? wash.map((v) => v * k + 8) : wash;
  }
  let glow = sat(s) > 0.25 && lum(s) > 0.3 ? s : sat(p) > 0.2 ? p : s;
  if (lum(glow) < 0.5) glow = mix(glow, [255, 255, 255], 0.5 - lum(glow) + 0.1);
  return { wash: hex(wash), glow: hex(glow), deep: hex(mix(wash, [8, 9, 12], 0.72)) };
}

export function teamVars(prefix, t) {
  const l = light(t.color, t.trim);
  return { [`--${prefix}`]: l.wash, [`--${prefix}-glow`]: l.glow, [`--${prefix}-deep`]: l.deep, [`--${prefix}-raw`]: t.color, [`--${prefix}-trim`]: t.trim };
}
export const paint = (node, vars) => {
  for (const [k, v] of Object.entries(vars)) node.style.setProperty(k, v);
  return node;
};

// ---------------------------------------------------------------- meters
export function pips(total, marks = [], current = -1) {
  return sp(
    "hb-pips",
    Array.from({ length: total }, (_, i) => {
      const m = marks[i];
      const state = m ? `done t-${m}` : i === current ? "now" : "";
      return h("span", { class: `hb-pip ${state}`, vars: { "--i": i } }, h("b", { text: String(i + 1) }));
    })
  );
}

export function meter(label, value, max = 1, segs = 12) {
  const on = Math.round((value / max) * segs);
  return sp(
    "hb-meter",
    sp("hb-meter-l", label),
    h("span", { class: "hb-meter-bar", "aria-hidden": "true" }, Array.from({ length: segs }, (_, i) => h("i", { class: i < on ? "on" : "", vars: { "--i": i } }))),
    h("b", { class: "hb-num", text: `${Math.round(value * 100)}%` })
  );
}

export function level(n, max = 5) {
  return h("span", { class: "hb-level", "aria-hidden": "true" }, Array.from({ length: max }, (_, i) => h("i", { class: i < n ? "on" : "" })));
}

// ---------------------------------------------------------------- tiles
export function tile({ id, cls = "", go, label, vars, start = false, i = 0, href }, ...kids) {
  const props = { class: `hb-tile ${cls}`, "data-nav": id, "data-f": "", "data-start": start, "aria-label": label, vars: { "--n": i, ...(vars || {}) } };
  const inner = sp("hb-face", ...kids, sp("hb-sheen"));
  return href ? h("a", { ...props, href }, inner) : h("button", { ...props, type: "button", onclick: go }, inner);
}

export const btn = (props, ...kids) => h("button", { type: "button", "data-f": "", ...props }, ...kids);

// ---------------------------------------------------------------- focus
const DIRS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

// The nearest focusable in the arrow's direction, preferring ones in line.
export function neighbor(from, all, [dx, dy]) {
  const a = from.getBoundingClientRect();
  const ax = a.left + a.width / 2;
  const ay = a.top + a.height / 2;
  let best = null;
  let score = Infinity;
  for (const c of all) {
    if (c === from) continue;
    const b = c.getBoundingClientRect();
    const bx = b.left + b.width / 2;
    const by = b.top + b.height / 2;
    const along = dx ? (bx - ax) * dx : (by - ay) * dy;
    if (along <= 4) continue;
    const gap = dx > 0 ? b.left - a.right : dx < 0 ? a.left - b.right : dy > 0 ? b.top - a.bottom : a.top - b.bottom;
    if (gap < -Math.min(a.width, a.height, b.width, b.height) * 0.5) continue;
    const cross = dx ? Math.max(0, b.top - a.bottom, a.top - b.bottom) : Math.max(0, b.left - a.right, a.left - b.right);
    const off = dx ? Math.abs(by - ay) : Math.abs(bx - ax);
    const s = Math.max(0, gap) + cross * 3 + off * 0.25 + (cross > 0 ? 200 : 0);
    if (s < score) {
      score = s;
      best = c;
    }
  }
  return best;
}

export function focusables(scope) {
  return [...scope.querySelectorAll("[data-f]")].filter((n) => !n.disabled && !n.closest("[inert]") && n.getClientRects().length);
}

export function focusOn(node, scroll = true) {
  if (!node) return;
  node.focus({ preventScroll: true });
  if (scroll) node.scrollIntoView({ block: "nearest", inline: "nearest" });
}

export function arrowKeys(scope, ev, code) {
  const dir = DIRS[code];
  if (!dir) return false;
  ev.preventDefault();
  const all = focusables(scope);
  const at = document.activeElement;
  if (!all.includes(at)) {
    focusOn(scope.querySelector("[data-start]") || all[0]);
    return true;
  }
  focusOn(neighbor(at, all, dir));
  return true;
}

// The mouse carries the same focus the keys do.
export function hoverFocus(root) {
  root.addEventListener("pointermove", (ev) => {
    if (ev.pointerType !== "mouse" || (!ev.movementX && !ev.movementY)) return;
    const t = ev.target.closest && ev.target.closest("[data-f]");
    if (t && t !== document.activeElement && !t.closest("[inert]")) t.focus({ preventScroll: true });
  });
}
