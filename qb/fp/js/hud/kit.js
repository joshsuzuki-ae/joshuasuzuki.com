// What every part of the HUD over play shares: icons, interface sounds and
// the map of what is on screen. Safe to import under Node.

// An interface sound, when the game's audio listens for one.
export function cue(name) {
  if (typeof window === "undefined" || typeof CustomEvent !== "function") return;
  window.dispatchEvent(new CustomEvent("fp-audio-cue", { detail: { cue: name } }));
}

let svgNs = null;
export function svg(tag, attrs = {}, ...children) {
  if (!svgNs) {
    const existing = document.querySelector("svg");
    svgNs = existing ? existing.namespaceURI : document.createRange().createContextualFragment("<svg></svg>").firstChild.namespaceURI;
  }
  const el = document.createElementNS(svgNs, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) el.setAttribute(k, String(v));
  for (const c of children) if (c) el.append(c);
  return el;
}

// The replay's camera angles, when the game offers more than the two it
// always had: { available, list(), current, select(id), next(), shot,
// subscribe(fn), ownControl }. Null otherwise.
let angles = null;
export function connectReplayAngles(source) {
  angles = source || null;
}
export function replayAngles() {
  return angles || (typeof window !== "undefined" && window.fpReplayAngles) || null;
}

// One family of 24-unit icons. `f` fills, everything else strokes.
const ICONS = {
  play: { f: "M8 5.5v13l10.5-6.5z" },
  pause: { f: "M7 5.5h3.5v13H7zM13.5 5.5H17v13h-3.5z" },
  restart: { d: "M5 12a7 7 0 1 0 2.2-5.1M5 4.5V9h4.5" },
  close: { d: "M6.5 6.5l11 11M17.5 6.5l-11 11" },
  check: { d: "M5.5 12.5l4.2 4.2 8.8-9.4" },
  up: { d: "M12 19V5.5M6 11.5l6-6 6 6" },
  down: { d: "M12 5v13.5M6 12.5l6 6 6-6" },
  left: { d: "M19 12H5.5M11.5 6l-6 6 6 6" },
  right: { d: "M5 12h13.5M12.5 6l6 6-6 6" },
  chevUp: { d: "M6.5 14.5L12 9l5.5 5.5" },
  chevDown: { d: "M6.5 9.5L12 15l5.5-5.5" },
  chevLeft: { d: "M14.5 6.5L9 12l5.5 5.5" },
  chevRight: { d: "M9.5 6.5L15 12l-5.5 5.5" },
  expand: { d: "M14 4.5h5.5V10M10 19.5H4.5V14M19.5 4.5L13.5 10.5M4.5 19.5l6-6" },
  shrink: { d: "M19.5 10H14V4.5M4.5 14H10v5.5M14 10l5.5-5.5M10 14l-5.5 5.5" },
  speaker: { f: "M4 9.5h3.5L12 5.5v13l-4.5-4H4z", d: "M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11" },
  radio: { d: "M5 13v-1a7 7 0 0 1 14 0v1M19 16.5c0 2-1.8 3-4.5 3H13", f: "M4 12.5h3.5v5H5.5A1.5 1.5 0 0 1 4 16zM20 12.5h-3.5v5h2a1.5 1.5 0 0 0 1.5-1.5z" },
  camera: { f: "M3.5 7h11.5v10H3.5zM16.5 10.5l4-2.5v8l-4-2.5z" },
  helmet: { d: "M4 13a8 8 0 0 1 16 0v1.5h-6.5V19H8a4 4 0 0 1-4-4zM13.5 14.5L15 19h5v-4.5" },
  sliders: { d: "M4.5 7.5h8M16.5 7.5h3M4.5 16.5h3M11.5 16.5h8M14.5 5v5M9.5 14v5" },
  shield: { d: "M12 3.8l7 2.7v5c0 4.3-2.9 7.3-7 8.7-4.1-1.4-7-4.4-7-8.7v-5z" },
  swap: { d: "M5 8.5h13.5M15 5l3.5 3.5L15 12M19 15.5H5.5M9 12l-3.5 3.5L9 19" },
  route: { d: "M6 19v-7l6-6h6M14.5 2.8L18 6l-3.5 3.2" },
  card: { d: "M4 5.5h16v13H4zM7.5 15l3-4 3 2 3-4.5" },
  list: { d: "M9 7h10.5M9 12h10.5M9 17h10.5M5 7h.01M5 12h.01M5 17h.01" },
  clock: { d: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8v4.3l2.8 1.7" },
  alert: { d: "M12 4.5l8.5 14.5h-17zM12 10v4M12 16.5h.01" },
  info: { d: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 11v5M12 8h.01" },
  flag: { d: "M6 20V4.5M6 5h11l-2.5 4 2.5 4H6" },
  eye: { d: "M3 12s3.3-6 9-6 9 6 9 6-3.3 6-9 6-9-6-9-6zM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z" },
  target: { d: "M12 5a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4" },
  bolt: { f: "M13.5 3L6 13.5h5L10 21l8-11h-5.2z" },
  arc: { d: "M4 18C6.5 7 15 5.5 19.5 14M20.5 9.5l-1 4.5-4.5-1" },
  run: { d: "M14 4.5h.01M8 20l3-6-1-5 4-1 2.5 3.5H19M10 9l-3.5 2L6 14M11 14l3.5 2.5V20" },
  stop: { f: "M7 7h10v10H7z" },
  skip: { f: "M6 6l9 6-9 6zM16 6h2.5v12H16z" },
  film: { d: "M4 5h16v14H4zM8 5v14M16 5v14M4 10h4M4 14h4M16 10h4M16 14h4" },
};
export const ICON_NAMES = Object.freeze(Object.keys(ICONS));

export function icon(name, cls = "") {
  const def = ICONS[name] || ICONS.info;
  return svg(
    "svg",
    { class: `hud-ico${cls ? ` ${cls}` : ""}`, viewBox: "0 0 24 24", "aria-hidden": "true", focusable: "false" },
    def.f ? svg("path", { d: def.f, fill: "currentColor" }) : null,
    def.d ? svg("path", { d: def.d, fill: "none", stroke: "currentColor", "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round" }) : null
  );
}

// The fixed pieces of the HUD and where they sit, in stage pixels. Measured
// only when something changed, so a frame can read `rects` for free.
const PIECES = {
  score: "[data-hud-tl]",
  clock: ".fp-top-right",
  yardage: "[data-yardage]",
  banner: "[data-hud-center] > *",
  toast: "[data-bark]",
  radio: "[data-radio]",
  tape: "[data-tape]",
  lower: "[data-lower]",
  card: "[data-play]",
  drawer: ".fp-drawer",
  audibles: ".fp-menu",
  side: "[data-panel]",
  sideline: "[data-sit-board]",
  result: "[data-all22]",
  guide: ".fp-guide",
  stick: ".fp-stick",
};

export function createLayout(stage) {
  const rects = new Map();
  const layout = {
    rects, // name -> { name, left, top, right, bottom }
    w: 0,
    h: 0,
    version: 0,
    stale: true,
    onChange: null, // told before the next paint, so followers never lag
    invalidate() {
      layout.stale = true;
    },
    measure() {
      if (!layout.stale) return rects;
      layout.stale = false;
      const all = stage.getBoundingClientRect();
      layout.w = all.width;
      layout.h = all.height;
      rects.clear();
      const put = (name, r) => {
        if (r.width < 1 || r.height < 1) return;
        rects.set(name, { name, left: r.left - all.left, top: r.top - all.top, right: r.right - all.left, bottom: r.bottom - all.top });
      };
      const veiled = !!stage.ownerDocument.querySelector("[data-overlay]:not([hidden])");
      for (const name in PIECES) {
        const el = stage.querySelector(PIECES[name]);
        if (!el || el.hidden || el.parentElement.hidden) continue;
        // A piece a stylesheet steps aside, like the card behind a drawer on a narrow screen.
        if (!veiled && el.checkVisibility && !el.checkVisibility({ visibilityProperty: true })) continue;
        put(name, el.getBoundingClientRect());
      }
      const dock = stage.querySelector("[data-actions]");
      if (dock && !dock.parentElement.hidden && dock.firstElementChild) {
        // The dock spans the stage; only its buttons take room.
        let u = null;
        let i = 0;
        for (const el of dock.children) {
          const r = el.getBoundingClientRect();
          if (r.width < 1) continue;
          if (el.classList.contains("fp-cam")) {
            put(`cam${i++ || ""}`, r);
            continue;
          }
          u = u ? { left: Math.min(u.left, r.left), top: Math.min(u.top, r.top), right: Math.max(u.right, r.right), bottom: Math.max(u.bottom, r.bottom) } : { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
        }
        if (u) put("dock", { ...u, width: u.right - u.left, height: u.bottom - u.top });
      }
      const choice = stage.querySelector("[data-choice]");
      if (choice && !choice.hidden) for (const el of choice.querySelectorAll("[data-move], [data-hud-piece]")) put(`choice-${el.dataset.move || el.dataset.hudPiece}`, el.getBoundingClientRect());
      for (const el of stage.querySelectorAll("[data-hud-extra]")) if (!el.hidden) put(el.dataset.hudExtra, el.getBoundingClientRect());
      layout.version++;
      return rects;
    },
  };
  if (typeof MutationObserver === "function") {
    // A class written again unchanged is no change.
    const watch = (el) => {
      if (el.nodeType !== 1 || el.matches("canvas, [data-marks], [data-helmet], .fp-edge")) return;
      mo.observe(el, { childList: true, attributes: true, attributeOldValue: true, attributeFilter: ["hidden", "class"] });
    };
    const mo = new MutationObserver((list) => {
      // Pieces other parts of the game add later are watched too.
      for (const m of list) if (m.target === stage && m.type === "childList") m.addedNodes.forEach(watch);
      if (list.some((m) => m.attributeName !== "class" || m.oldValue !== m.target.getAttribute("class"))) changed();
    });
    let burst = 0;
    function changed() {
      layout.invalidate();
      if (!layout.onChange) return;
      // A follower that keeps changing what it follows waits for the next tick.
      if (burst++ === 0) setTimeout(() => (burst = 0), 0);
      if (burst <= 4) layout.onChange();
    }
    mo.observe(stage, { childList: true, attributes: true, attributeOldValue: true, attributeFilter: ["class"] });
    const menu = stage.ownerDocument.querySelector("[data-overlay]");
    if (menu) mo.observe(menu, { attributes: true, attributeFilter: ["hidden"] });
    for (const el of stage.children) watch(el);
    const dockEl = stage.querySelector("[data-actions]");
    if (dockEl) mo.observe(dockEl, { childList: true });
    if (typeof ResizeObserver === "function") {
      const ro = new ResizeObserver(changed);
      ro.observe(stage);
      for (const el of stage.querySelectorAll("[data-bottom], [data-all22], [data-play], [data-radio], [data-panel], .fp-topbar")) ro.observe(el);
    }
  }
  return layout;
}
