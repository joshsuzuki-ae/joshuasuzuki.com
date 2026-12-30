// The pieces every menu screen is built from.
import { h } from "../../../js/ui/dom.js";
import { cue } from "./bridge.js";
import { DIAGRAM } from "./model.js";

export { h };

let svgNs = null;
export function svg(tag, attrs = {}, ...kids) {
  if (!svgNs) {
    const any = document.querySelector("svg");
    svgNs = any ? any.namespaceURI : document.createRange().createContextualFragment("<svg></svg>").firstChild.namespaceURI;
  }
  const el = document.createElementNS(svgNs, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined && v !== false) el.setAttribute(k, String(v));
  for (const k of kids.flat()) if (k) el.append(k);
  return el;
}

const ICONS = {
  back: "M15 5l-7 7 7 7",
  next: "M9 5l7 7-7 7",
  up: "M5 15l7-7 7 7",
  down: "M5 9l7 7 7-7",
  play: "M7 4.5v15l12-7.5z",
  pause: "M8 5v14M16 5v14",
  check: "M5 12.5l4.5 4.5L19 7.5",
  close: "M6 6l12 12M18 6L6 18",
  sound: "M4 9.5v5h3.5L12 18V6L7.5 9.5zM15.5 9a4.2 4.2 0 010 6M18 6.5a8 8 0 010 11",
  mute: "M4 9.5v5h3.5L12 18V6L7.5 9.5zM16 9.5l5 5M21 9.5l-5 5",
  out: "M9 5H5v14h14v-4M13 5h6v6M19 5l-8 8",
  restart: "M5 12a7 7 0 107-7H8M11 2L8 5l3 3",
  copy: "M9 9h10v11H9zM15 9V4H5v11h4",
  warn: "M12 3.5L2.5 20h19zM12 10v4.5M12 17.2v.3",
  screen: "M3 5h18v11H3zM9 20h6M12 16v4",
  clock: "M12 3a9 9 0 100 18 9 9 0 000-18zM12 7v5l3.5 2",
  sliders: "M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5",
  pad: "M7 8h10a4 4 0 014 4v2.5a2.5 2.5 0 01-4.5 1.5L15 14H9l-1.5 2A2.5 2.5 0 013 14.5V12a4 4 0 014-4zM8 10v3M6.5 11.5h3M16 11.5h.01",
  book: "M5 4h12a2 2 0 012 2v14H7a2 2 0 01-2-2zM5 18a2 2 0 012-2h12",
  quit: "M14 4h5v16h-5M10 8l-4 4 4 4M6 12h9",
  help: "M12 3a9 9 0 100 18 9 9 0 000-18zM9.5 9.5a2.5 2.5 0 114 2c-1 .7-1.5 1.2-1.5 2.5M12 17v.2",
  info: "M12 3a9 9 0 100 18 9 9 0 000-18zM12 11v6M12 7.5v.2",
  flag: "M6 21V4M6 5h12l-2.5 4L18 13H6",
  list: "M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01",
  trophy: "M8 4h8v6a4 4 0 01-8 0zM8 6H4.5a3.5 3.5 0 003.7 4M16 6h3.5a3.5 3.5 0 01-3.7 4M12 14v4M8 20h8",
  sun: "M12 16a4 4 0 100-8 4 4 0 000 8zM12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4",
  moon: "M20 14.5A8.5 8.5 0 019.5 4 8.5 8.5 0 1020 14.5z",
  wind: "M3 9h11a3 3 0 10-3-3M3 13h15a3 3 0 11-3 3M3 17h7",
  rain: "M7 15a4.5 4.5 0 011-8.9A5.5 5.5 0 0118.5 8 3.5 3.5 0 0118 15zM8 18l-1 2.5M12.5 18l-1 2.5M17 18l-1 2.5",
  snow: "M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9",
  arrows: "M12 3v18M3 12h18M9.5 5.5L12 3l2.5 2.5M9.5 18.5L12 21l2.5-2.5M5.5 9.5L3 12l2.5 2.5M18.5 9.5L21 12l-2.5 2.5",
  arrowUp: "M12 19V5M6 11l6-6 6 6",
  arrowDown: "M12 5v14M6 13l6 6 6-6",
  arrowLeft: "M19 12H5M11 6l-6 6 6 6",
  arrowRight: "M5 12h14M13 6l6 6-6 6",
};
export const icon = (name, cls = "") => svg("svg", { class: `qm-icon ${cls}`.trim(), viewBox: "0 0 24 24", "aria-hidden": "true", "data-icon": name }, svg("path", { d: ICONS[name] || ICONS.next }));

const ARROWS = { "✥": "arrows", "↑": "arrowUp", "↓": "arrowDown", "←": "arrowLeft", "→": "arrowRight" };
const SPOKEN = { "✥": "Arrows", "↑": "Up", "↓": "Down", "←": "Left", "→": "Right" };
// A keycap. `real` keeps it on a touch screen, where it is the content.
export function key(k, real = false) {
  const cls = real ? "qm-key qm-key-real" : "qm-key";
  return ARROWS[k] ? h("kbd", { class: cls, "aria-label": SPOKEN[k] }, icon(ARROWS[k])) : h("kbd", { class: cls, text: k });
}

// A button. `sound` is the cue it makes; pass null when `go` makes its own.
export function button({ label, go, kind = "", nav = null, sound = "select", glyph = null, hint = null, cls = "", ...more }, ...kids) {
  const el = h(
    "button",
    { type: "button", class: `qm-btn${kind ? ` qm-btn-${kind}` : ""}${cls ? ` ${cls}` : ""}`, "data-nav": nav, ...more },
    glyph ? icon(glyph) : null,
    label !== undefined ? h("span", { class: "qm-btn-label", text: label }) : null,
    ...kids,
    hint ? key(hint) : null
  );
  el.addEventListener("click", (ev) => {
    if (sound) cue(typeof sound === "function" ? sound() : sound);
    if (go) go(ev);
  });
  return el;
}

export function link({ label, href, kind = "", nav = "main", glyph = "out", cls = "", before = null }) {
  const el = h("a", { class: `qm-btn${kind ? ` qm-btn-${kind}` : ""}${cls ? ` ${cls}` : ""}`, href, "data-nav": nav }, glyph ? icon(glyph) : null, h("span", { class: "qm-btn-label", text: label }));
  el.addEventListener("click", (ev) => {
    cue("select");
    if (before) before(ev);
  });
  return el;
}

export const setLabel = (el, text) => ((el.querySelector(".qm-btn-label") || el).textContent = text);

export const wearVars = (t, p = "--t") => ({ [p]: t.color, [`${p}-ink`]: t.ink, [`${p}-trim`]: t.trim, [`${p}-glow`]: t.glow || t.trim, [`${p}-wash`]: t.wash || t.color });
export function wear(el, t, p = "--t") {
  if (t) for (const [k, v] of Object.entries(wearVars(t, p))) el.style.setProperty(k, v);
  return el;
}

export const mark = (name = "QB1", sub = "First Person") => h("div", { class: "qm-mark" }, h("b", { text: name }), h("span", { text: sub }));
export const over = (text, cls = "") => h("p", { class: `qm-over ${cls}`.trim(), text });
export const chip = (text, tone = "") => h("span", { class: "qm-chip", "data-tone": tone || null, text });

export const pips = (marks, label = "") => h("span", { class: "qm-pips", role: label ? "img" : null, "aria-label": label || null, "aria-hidden": label ? null : "true" }, marks.map((m, i) => h("i", { "data-tier": m }, h("b", { text: String(i + 1) }))));
export const grade = (text, tier) => h("b", { class: "qm-grade", "data-tier": tier, text });
export const teamTag = (t) => h("span", { class: "qm-team", vars: wearVars(t) }, h("span", { text: t.code }));
export const stats = (list) => h("dl", { class: "qm-stats" }, list.map((s) => h("div", {}, h("dt", { text: s.label }), h("dd", { text: s.value }))));
export const timeouts = (n, who) => h("span", { class: "qm-timeouts", role: "img", "aria-label": `${who}: ${n} ${n === 1 ? "timeout" : "timeouts"}` }, [0, 1, 2].map((i) => h("i", { class: i < n ? "on" : "" })));
export const level = (n, text) => h("span", { class: "qm-level" }, h("span", { class: "qm-level-bars", "aria-hidden": "true" }, [1, 2, 3, 4, 5].map((i) => h("i", { class: i <= n ? "on" : "" }))), text);

// Where the ball is, own goal on the left.
export const fieldStrip = (los, us, them) =>
  h("div", { class: "qm-field", "aria-hidden": "true", vars: { "--los": `${Math.max(0, Math.min(100, los))}%`, "--a": us.color, "--b": them.color } }, h("div", { class: "qm-field-in" }, h("i"), h("b")));

// A row of tabs. `pick(id)` is called on a change.
export function tabs(list, at, pick, label) {
  const el = h("div", { class: "qm-tabs", role: "tablist", "aria-label": label, "data-nav-list": "x" });
  const api = {
    el,
    at,
    set(id) {
      api.at = id;
      for (const b of el.children) {
        const on = b.dataset.tab === String(id);
        b.setAttribute("aria-selected", String(on));
        if (on && el.scrollWidth > el.clientWidth) el.scrollLeft = b.offsetLeft - (el.clientWidth - b.offsetWidth) / 2;
      }
    },
    turn(d) {
      const i = list.findIndex((t) => t.id === api.at);
      const to = list[(i + d + list.length) % list.length];
      if (!to || to.id === api.at) return;
      cue("tab");
      api.set(to.id);
      pick(to.id);
    },
  };
  for (const t of list) {
    el.append(button({ cls: "qm-tab", role: "tab", "data-tab": t.id, sound: null, go: () => (api.at === t.id ? null : (cue("tab"), api.set(t.id), pick(t.id))) }, h("span", { text: t.name }), t.count ? h("small", { text: String(t.count) }) : null));
  }
  api.set(at);
  return api;
}

// The strip of keys along the bottom: [[keys, does], ...].
export const legend = (rows) => h("div", { class: "qm-legend", "aria-hidden": "true" }, rows.filter(Boolean).map(([keys, does]) => h("span", {}, [].concat(keys).map((k) => key(k)), h("span", { text: does }))));

// A box that scrolls, with its edges fading where there is more.
export function scroller(cls, ...kids) {
  const el = h("div", { class: `qm-scroll ${cls}`.trim(), "data-scroll": "" }, ...kids);
  const sync = () => {
    const room = el.scrollHeight - el.clientHeight;
    el.toggleAttribute("data-above", el.scrollTop > 4);
    el.toggleAttribute("data-below", room - el.scrollTop > 4);
  };
  el.addEventListener("scroll", sync, { passive: true });
  if (typeof ResizeObserver === "function") {
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    for (const k of el.children) ro.observe(k);
  }
  el.sync = sync;
  return el;
}

// Arrow keys scroll a page of reading.
export function scrollKeys(el) {
  return (ev, code) => {
    const by = { ArrowDown: 72, ArrowUp: -72, PageDown: el.clientHeight * 0.85, PageUp: -el.clientHeight * 0.85, Home: -1e6, End: 1e6 }[code];
    if (by === undefined) return false;
    ev.preventDefault();
    el.scrollBy({ top: by, behavior: Math.abs(by) > 1e5 || matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    return true;
  };
}

// The frame of a submenu: Back and its title on top, keys along the bottom.
export function frame({ id, title, kicker = "", back, side = null, keys = [[["↑", "↓"], "Move"], ["Enter", "Select"], ["Esc", "Back"]], foot = null }, ...body) {
  const backBtn = button({ cls: "qm-back", glyph: "back", label: "Back", nav: "back", sound: null, go: back });
  const el = h(
    "section",
    { class: `qm-screen qm-sub qm-${id}`, "aria-label": title },
    h("header", { class: "qm-head" }, backBtn, h("div", { class: "qm-head-title" }, kicker ? over(kicker) : null, h("h1", { text: title })), side ? h("div", { class: "qm-head-side" }, side) : null),
    h("div", { class: "qm-body" }, ...body),
    h("footer", { class: "qm-foot" }, legend(keys), foot ? h("div", { class: "qm-foot-side" }, foot) : null)
  );
  return { el, backBtn };
}

// One play from above.
export function diagram(men) {
  const { half, back, ahead } = DIAGRAM;
  const X = (x) => (x * 10).toFixed(1);
  const Y = (y) => (-y * 10).toFixed(1);
  const el = svg("svg", { class: "qm-diagram", viewBox: `${-half * 10 - 10} ${-ahead * 10 - 14} ${half * 20 + 20} ${(ahead + back) * 10 + 24}`, "aria-hidden": "true" });
  for (let y = 5; y <= ahead; y += 5) el.append(svg("line", { class: "qm-d-yard", x1: -half * 10, x2: half * 10, y1: Y(y), y2: Y(y) }));
  el.append(svg("line", { class: "qm-d-los", x1: -half * 10, x2: half * 10, y1: 0, y2: 0 }));
  const routes = men.filter((m) => m.route.length > 1).sort((a, b) => a.lead - b.lead);
  for (const m of routes) {
    const cls = `qm-d-${m.kind}${m.lead ? " qm-d-lead" : ""}`;
    const pts = m.route.map((p) => [p.x * 10, -p.y * 10]);
    const [bx, by] = pts[pts.length - 1];
    const [ax, ay] = pts[pts.length - 2];
    const len = Math.hypot(bx - ax, by - ay) || 1;
    const ux = (bx - ax) / len;
    const uy = (by - ay) / len;
    const g = svg("g", { class: cls });
    if (m.kind === "block") {
      g.append(svg("path", { d: `M${pts.map((p) => p.map((v) => v.toFixed(1)).join(",")).join("L")}M${(bx - uy * 8).toFixed(1)},${(by + ux * 8).toFixed(1)}L${(bx + uy * 8).toFixed(1)},${(by - ux * 8).toFixed(1)}` }));
    } else {
      const k = Math.min(13, len * 0.8);
      const nx = bx - ux * k;
      const ny = by - uy * k;
      const body = [...pts.slice(0, -1), [nx + ux * 2, ny + uy * 2]];
      g.append(svg("path", { d: `M${body.map((p) => p.map((v) => v.toFixed(1)).join(",")).join("L")}`, pathLength: m.kind === "check" ? null : 1 }));
      g.append(svg("path", { class: "qm-d-tip", d: `M${bx.toFixed(1)},${by.toFixed(1)}L${(nx - uy * 7).toFixed(1)},${(ny + ux * 7).toFixed(1)}L${(nx + uy * 7).toFixed(1)},${(ny - ux * 7).toFixed(1)}Z` }));
    }
    el.append(g);
  }
  for (const m of men) el.append(svg("circle", { class: `qm-d-man qm-d-${m.role}${m.lead ? " qm-d-lead" : ""}`, cx: X(m.x), cy: Y(m.y), r: m.role === "line" ? 5 : 7 }));
  return el;
}

// Counts a figure up once. Returns a function that stops it.
export function countUp(el, to, ms = 700) {
  const done = () => (el.textContent = to.toFixed(1));
  if (matchMedia("(prefers-reduced-motion: reduce)").matches || !(to > 0)) return (done(), () => {});
  let id = 0;
  const t0 = performance.now();
  const tick = (now) => {
    const k = Math.min(1, Math.max(0, (now - t0) / ms));
    if (k >= 1) return done();
    el.textContent = (to * (1 - (1 - k) ** 3)).toFixed(1);
    id = requestAnimationFrame(tick);
  };
  el.textContent = "0.0";
  id = requestAnimationFrame(tick);
  // (A page that draws no frames still ends on the figure.)
  const late = setTimeout(() => (cancelAnimationFrame(id), done()), ms + 400);
  return () => (cancelAnimationFrame(id), clearTimeout(late), done());
}
