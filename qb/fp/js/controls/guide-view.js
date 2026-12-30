// The guide on screen: one card in the stage and a ring around the control
// it points at. Only the Skip button takes the pointer.
import { h, clear } from "../../../js/ui/dom.js";
import { icon as hudIcon, ICON_NAMES } from "../hud/kit.js";
import { placeCard, besideHeld, stripRooms, rowSpot, shareLine, isShort } from "./guide-place.js";

let svgNs = null;
function svg(tag, attrs, ...kids) {
  if (!svgNs) {
    const any = document.querySelector("svg");
    svgNs = (any && any.namespaceURI) || document.createRange().createContextualFragment("<svg></svg>").firstChild.namespaceURI;
  }
  const el = document.createElementNS(svgNs, tag);
  for (const k in attrs) el.setAttribute(k, attrs[k]);
  for (const c of kids) el.append(c);
  return el;
}

const ICONS = {
  check: "M5.5 12.5l4.2 4.2 8.8-9.4",
  left: "M19 12H5.5M11 6.5L5.5 12l5.5 5.5",
  up: "M12 19V5.5M6.5 11L12 5.5l5.5 5.5",
  down: "M12 5v13.5M6.5 13l5.5 5.5 5.5-5.5",
  right: "M5 12h13.5M13 6.5l5.5 5.5-5.5 5.5",
  radio: "M5 13v-1a7 7 0 0 1 14 0v1M5 13h3v5H6.5A1.5 1.5 0 0 1 5 16.5zM19 13h-3v5h1.5a1.5 1.5 0 0 0 1.5-1.5zM17.5 18c0 1.5-1.5 2.5-4.5 2.5",
  eye: "M3 12s3.3-6 9-6 9 6 9 6-3.3 6-9 6-9-6-9-6zM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z",
  target: "M12 5a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4",
  bolt: "M13.5 3L6 13.5h5L10 21l8-11h-5.2z",
  arc: "M4 18C6.5 7 15 5.5 19.5 14M20.5 9.5l-1 4.5-4.5-1",
  move: "M12 3.5v17M3.5 12h17M9 6.5l3-3 3 3M9 17.5l3 3 3-3M6.5 9l-3 3 3 3M17.5 9l3 3-3 3",
  swap: "M5 8.5h13.5M15 5l3.5 3.5L15 12M19 15.5H5.5M9 12l-3.5 3.5L9 19",
  run: "M14.5 4.5h.01M8 20l3-6-1-5 4-1 2.5 3.5H19M10 9l-3.5 2L6 14M11 14l3.5 2.5V20",
  play: "M8 5.5v13l10.5-6.5z",
  info: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 11v5M12 8h.01",
  rotate: "M4 10h11v8H4zM9 6.5A6 6 0 0 1 19.5 10M20 6.5V10h-3.5",
  mouse: "M12 3.5a5.5 5.5 0 0 0-5.5 5.5v6a5.5 5.5 0 0 0 11 0V9A5.5 5.5 0 0 0 12 3.5zM12 7v3",
  click: "M12 3.5a5.5 5.5 0 0 0-5.5 5.5v6a5.5 5.5 0 0 0 11 0V9A5.5 5.5 0 0 0 12 3.5zM12 3.5V10M6.5 10h11M9.3 7.3h.01",
  tap: "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 3v2M12 19v2M3 12h2M19 12h2",
  hold: "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 3.5a8.5 8.5 0 1 1-8.5 8.5",
  drag: "M12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM6.5 12H2.5M5 9.5L2.5 12 5 14.5M17.5 12h4M19 9.5l2.5 2.5-2.5 2.5",
  stick: "M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17zM13.5 7.5a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
  close: "M7 7l10 10M17 7L7 17",
};

const OWN = new Set(Object.keys(ICONS));
export const addIcons = (more) => Object.assign(ICONS, more);
function icon(name) {
  // The HUD's own drawing of the same thing, where it has one.
  if ((OWN.has(name) || !ICONS[name]) && ICON_NAMES.includes(name)) return hudIcon(name, "fpg-ico");
  return svg("svg", { class: "fpg-ico", viewBox: "0 0 24 24", "aria-hidden": "true", focusable: "false" }, svg("path", { d: ICONS[name] || (/^[Mm][\d .-]/.test(name || "") ? name : ICONS.info), fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round" }));
}

const cap = (k) => (k === "left" || k === "right" || k === "up" || k === "down" ? h("kbd", { class: "fpg-key", "aria-label": `${k} arrow` }, icon(k)) : h("kbd", { class: "fpg-key", text: k }));

function inputEl(i) {
  if (!i) return null;
  if (i.pad) return h("span", { class: "fpg-keys fpg-pad" }, [].concat(i.pad).map((b) => h("kbd", { class: "fpg-key fpg-padkey", "data-pad": String(b), text: String(b) })));
  if (i.keys) return h("span", { class: "fpg-keys" }, i.keys.map(cap));
  if (i.button) return h("span", { class: "fpg-btnref", text: i.button });
  return h("span", { class: "fpg-gesture" }, icon(i.gesture), h("span", { text: i.label }));
}

const PIECES = "[data-hud-tl], .fp-top-right, [data-yardage], [data-hud-center] > *, [data-bark], [data-radio], [data-tape], [data-lower], [data-play], .fp-drawer, .fp-menu, [data-panel], [data-sit-board], [data-all22], .fp-stick, [data-choice] [data-move], [data-hud-piece], [data-hud-extra], [data-perf]";
const KNOWN = "canvas, [data-marks], [data-helmet], .fp-edge, .fp-topbar, [data-bottom], [data-actions], [data-hud-center], [data-choice], .fp-guide, .fp-guide-ring";
// Pieces the live HUD moves out of the guide's way.
const FLOATS = { radio: "[data-radio]", toast: "[data-bark]", banner: "[data-hud-center]" };
// How long a new card waits for the HUD of its part of the play.
const PATIENCE = { pre: 0.3, live: 0.3, post: 1.5 };

const shownEl = (el) => !!el && !el.hidden && !el.closest("[hidden]");
const over = (a, b) => a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1;
function labelOf(el) {
  if (!el) return "";
  let t = "";
  for (const n of el.childNodes) {
    if (n.nodeType === 3) t += n.textContent;
    else if (n.nodeType === 1 && !n.hidden && !n.matches("kbd, svg, small, [aria-hidden='true']")) t += ` ${labelOf(n)}`;
  }
  return t.replace(/\s+/g, " ").trim();
}
const textOf = (el) => (el && !el.hidden ? el.textContent.replace(/\s+/g, " ").trim() : "");

export function createGuideView({ stage, onSkip, scale = () => 1, layout: shared = null }) {
  const body = h("div", { class: "fpg-body" });
  const skipKey = cap("Backspace");
  const skipWord = h("span", { text: "Skip" });
  const skip = h(
    "button",
    { class: "fpg-skip", type: "button", "data-fp-ui": "", "data-audio-cue": "none", "aria-label": "Skip tutorial", "aria-keyshortcuts": "Backspace", onmousedown: (ev) => ev.preventDefault(), onclick: (ev) => { ev.currentTarget.blur(); onSkip(); } },
    skipWord,
    skipKey
  );
  const pips = h("span", { class: "fpg-pips", "aria-hidden": "true" });
  const eyebrow = h("span", { class: "fpg-eyebrow" });
  const head = h("div", { class: "fpg-head" }, eyebrow, pips, skip);
  const inner = h("div", { class: "fpg-inner" }, head, body);
  const card = h("div", { class: "fp-guide", role: "status", "aria-live": "polite", hidden: true }, inner);
  const ring = h("div", { class: "fp-guide-ring", "aria-hidden": "true", hidden: true }, h("i"));
  stage.append(ring, card);

  let meter = null;
  let meterAt = -1;
  let copy = null;
  let anchor = null;
  let scene = "";
  let partNow = "";
  let size = { w: 0, h: 0 };
  let at = "";
  let ringAt = "";
  let ringOn = null;
  let stale = true;
  let waited = 0;
  let settle = 0;
  let placed = null;
  let seenTargets = 0;
  let ctxNow = null;
  let extras = [];
  let pipsKey = "";
  let hold = null; // { age, frames } while a new card waits for the HUD
  let version = -1;
  let yields = true; // floating HUD pieces make way for this card
  let pinned = false;
  let margins = null;
  let kept = null; // the live controls' room, held after the throw
  const hud = { labels: { primary: "", card: true }, wide: false, stick: "" };
  let hudStale = true;
  let hudAge = 0;
  let hudVersion = -1;

  const mo = typeof MutationObserver === "function" ? new MutationObserver((list) => {
    for (const m of list) {
      if (m.target === card || m.target === ring || card.contains(m.target)) continue;
      // A thumb on the stick changes its look, never its place.
      if (m.attributeName === "class" && m.target.classList.contains("fp-stick")) continue;
      stale = hudStale = true;
      if (m.target === stage && m.type === "childList") watch();
      return;
    }
  }) : null;
  const watched = new WeakSet();
  function watch() {
    if (!mo) return;
    extras = [];
    for (const el of stage.children) {
      if (el === card || el === ring || el.matches("canvas, [data-marks], [data-helmet], .fp-edge")) continue;
      if (!el.matches(KNOWN) && !el.matches(PIECES)) extras.push(el);
      if (watched.has(el)) continue;
      watched.add(el);
      mo.observe(el, { childList: true, attributes: true, attributeFilter: ["hidden", "class"] });
      const dock = el.matches("[data-bottom]") && el.querySelector("[data-actions]");
      if (dock) mo.observe(dock, { childList: true });
    }
  }
  if (mo) mo.observe(stage, { childList: true });
  watch();
  window.addEventListener("resize", () => {
    stale = true;
    margins = null;
  });
  // A piece that slid in is measured again where it came to rest.
  const rested = (ev) => {
    if (card.contains(ev.target) || ring.contains(ev.target)) return;
    stale = true;
    if (shared) shared.invalidate();
    if (scene !== "live" && settle <= 0 && ev.target.closest && ev.target.closest("[data-all22], [data-play]")) settle = 0.1;
  };
  stage.addEventListener("animationend", rested);
  stage.addEventListener("transitionend", rested);

  const q = (sel) => stage.querySelector(sel);
  const first = (scope, sel) => (scope ? [...scope.querySelectorAll(sel)].find(shownEl) || null : null);
  const primary = () => {
    const bar = q("[data-all22]");
    if (shownEl(bar)) return first(bar, ".rs-next") || first(bar, ".primary, [data-primary]");
    return first(q("[data-actions]"), ".primary, [data-primary], .go");
  };

  function targetOf(point) {
    if (point && typeof point === "object") {
      if (point.sel) return [...stage.querySelectorAll(point.sel)].find(shownEl) || null;
      if (point.text) {
        const want = point.text instanceof RegExp ? point.text : new RegExp(String(point.text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
        return [...stage.querySelectorAll("button")].find((b) => !card.contains(b) && shownEl(b) && want.test(b.textContent)) || null;
      }
      return null;
    }
    if (point === "primary" || point === "next") return primary();
    if (point === "breakdown") return first(stage, "[data-breakdown-btn]");
    if (point === "stick") return q(".fp-stick-base") || q(".fp-stick");
    if (point === "climb") return q("[data-choice] [data-move='climb']");
    if (point === "scramble") return [...stage.querySelectorAll("[data-actions] button")].find((b) => /scramble/i.test(b.textContent)) || null;
    return null;
  }

  function gradeEl(c) {
    const g = c.grade;
    const shown = g.shown || String(g.text || "").replace("\u2212", "-");
    const cut = c.title && g.name && c.title.startsWith(`${g.name}: `) ? g.name.length + 2 : 0;
    const title = cut ? h("strong", { class: "fpg-title" }, h("span", { class: "fpg-tier-now", text: g.name }), " ", h("span", { class: "fpg-means", text: c.title.slice(cut) })) : h("strong", { class: "fpg-title", text: c.title });
    const steps = (g.scale || []).map((t) =>
      h("span", { class: `fpg-tier ${t.tone}${t.on ? " on" : ""}` }, h("i"), t.on ? h("b", { class: "fpg-score", text: shown }) : h("b", { text: t.range }), h("em", { text: t.name }))
    );
    return h("div", { class: "fpg-grade" }, title, steps.length ? h("div", { class: "fpg-scale", role: "img", "aria-label": `${shown}, ${g.name}. Scale: ${g.scale.map((t) => `${t.name} ${t.range}`).join(", ")}` }, steps) : h("b", { class: "fpg-score", text: shown }));
  }

  function build(c, done, total) {
    const isCard = c.mode === "card";
    card.dataset.mode = c.mode;
    card.dataset.step = c.id;
    card.dataset.tone = c.tone || (c.grade ? c.grade.tone : "");
    card.classList.toggle("fpg-live", !!c.live);
    card.classList.toggle("fpg-brief", !!c.brief);
    card.classList.toggle("fpg-graded", isCard && !!c.grade);
    head.hidden = !isCard;
    card.classList.toggle("fpg-tip", !!c.tip);
    skipWord.textContent = c.tip ? "Got it" : "Skip";
    skip.setAttribute("aria-label", c.tip ? "Dismiss tip" : "Skip tutorial");
    meter = null;
    meterAt = -1;
    clear(body);
    if (isCard) {
      eyebrow.textContent = c.eyebrow || (c.tip ? "Tip" : "");
      const pk = `${done}/${total}`;
      if (pk !== pipsKey) {
        pipsKey = pk;
        clear(pips).append(...Array.from({ length: total }, (_, i) => h("i", { class: i < done ? "on" : i === done ? "now" : "" })));
      }
      if (c.grade) body.append(gradeEl(c));
      else body.append(h("div", { class: "fpg-lead" }, h("span", { class: "fpg-badge" }, icon(c.icon)), h("strong", { class: "fpg-title", text: c.title })));
      if (c.text) body.append(h("p", { class: "fpg-text", text: c.text }));
      if (c.rows) body.append(h("div", { class: `fpg-rows${c.rows.length > 1 ? " two" : ""}` }, c.rows.map((r) => h("div", { class: "fpg-row" }, inputEl(r.input), r.head ? h("b", { class: "fpg-name" }, r.icon ? icon(r.icon) : null, r.head) : null, h("span", { class: "fpg-what", text: r.text })))));
      if (c.id === "look" || c.meter) {
        meter = h("div", { class: "fpg-meter", "aria-hidden": "true" }, Array.from({ length: 8 }, () => h("i")));
        body.append(meter);
      }
      if (c.aside) body.append(h("p", { class: "fpg-aside", text: c.aside }));
      if (c.act) {
        const a = c.act;
        // An action that only moves the game on is also lit on its own button.
        const onward = a.point === "primary" || a.point === "next" || a.point === "breakdown" || !a.input;
        body.append(h("div", { class: `fpg-act${a.input ? "" : " idle"}${onward ? " onward" : ""}` }, a.lead ? h("span", { class: "fpg-do", text: a.lead }) : null, inputEl(a.input), a.text ? h("span", { class: "fpg-do", text: a.text }) : null, c.alt ? h("span", { class: "fpg-alt" }, h("span", { text: "or" }), inputEl(c.alt)) : null));
      }
      return;
    }
    if (c.pair) {
      body.append(h("div", { class: "fpg-cue" }, c.pair.map((p) => h("span", { class: "fpg-pair" }, inputEl(p.input), h("strong", { text: p.text })))));
      return;
    }
    const lead = c.input ? inputEl(c.input) : h("span", { class: "fpg-badge" }, icon(c.icon || "move"));
    body.append(h("div", { class: "fpg-cue" }, lead, h("span", { class: "fpg-say" }, h("strong", { text: c.title }), c.text ? h("span", { text: c.text }) : null)));
  }

  // How far a panel still sliding in is from where it will rest.
  function slide(el) {
    const host = el.closest(".enter");
    if (!host || !host.getAnimations || !host.getAnimations().some((a) => a.playState === "running")) return 0;
    const ty = String(getComputedStyle(host).translate || "").split(" ")[1] || "";
    return ty.endsWith("px") ? parseFloat(ty) || 0 : 0;
  }

  function rectOf(el, all, live = false) {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return null;
    const dy = live ? 0 : slide(el);
    return { left: r.left - all.left, top: r.top - all.top - dy, right: r.right - all.left, bottom: r.bottom - all.top - dy };
  }

  const floats = () => !!shared && typeof shared.onChange === "function";

  function measure(all) {
    const hard = [];
    const dock = q("[data-actions]");
    let main = null;
    if (shared) {
      const rects = shared.measure();
      version = shared.version;
      const panel = rects.has("choice-panel");
      for (const [name, r] of rects) {
        if (name === "guide") continue;
        if (panel && name !== "choice-panel" && name.startsWith("choice-")) continue;
        let o = r;
        if (name === "result") {
          const bar = q("[data-all22]");
          const dy = bar ? slide(bar) : 0;
          if (dy) o = rectOf(bar, all) || r;
          o = { ...o, name };
        }
        hard.push(o);
        if (name === "dock") main = o;
      }
      const perf = q("[data-perf]");
      const pr = shownEl(perf) ? rectOf(perf, all) : null;
      if (pr) hard.push(pr);
    } else {
      for (const el of stage.querySelectorAll(PIECES)) {
        if (!shownEl(el) || card.contains(el)) continue;
        const r = rectOf(el, all);
        if (r) hard.push(el.matches("[data-all22]") ? { ...r, name: "result" } : r);
      }
      if (shownEl(dock)) for (const el of dock.children) {
        const r = rectOf(el, all);
        if (!r) continue;
        hard.push(r);
        if (!el.classList.contains("fp-cam") && (!main || r.left < main.left)) main = r;
      }
    }
    // Scramble joins the dock a moment into the play: its place is kept.
    if (scene === "live" && partNow !== "live" && kept) hard.push(...kept);
    else if (main && dock && scene === "live" && partNow === "live" && copy && copy.touch && !/scramble|run|keep|give|slide/i.test(dock.textContent) && !(shared && shared.rects.has("choice-panel"))) {
      hard.push({ name: "kept", left: main.left - 115 * (scale() || 1), top: main.top, right: main.left, bottom: main.bottom });
    }
    // Whatever else another part of the game has put over the field.
    for (const el of extras) {
      if (!el.isConnected || !shownEl(el)) continue;
      if (shared ? el.matches("[data-hud-extra]") || el.querySelector("[data-hud-extra], .fp-drawer, .fp-menu") : el.querySelector(PIECES)) continue;
      const r = rectOf(el, all);
      if (!r || (r.right - r.left) * (r.bottom - r.top) > all.width * all.height * 0.3) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === "hidden" || Number(cs.opacity) < 0.05) continue;
      hard.push(r);
    }
    return hard;
  }

  // The HUD's own margins, which take in a phone's safe areas.
  function marginsOf(all, z, rects) {
    const edge = Math.round((all.width >= 1000 && all.height >= 600 ? 24 : 12) * z);
    const top = q(".fp-topbar");
    const tr = top ? rectOf(top, all) : null;
    const side = (v) => (v >= 8 && v <= 80 * z ? Math.round(v) : edge);
    const inset = tr ? { left: side(tr.left), right: side(all.width - tr.right), top: side(tr.top), bottom: edge } : { left: edge, right: edge, top: edge, bottom: edge };
    for (const r of rects) {
      if (!["dock", "card", "result", "cam"].includes(r.name)) continue;
      const under = all.height - r.bottom;
      if (under > edge && under <= 48 * z) inset.bottom = Math.max(inset.bottom, Math.round(under));
    }
    if (margins && margins.w === all.width && margins.h === all.height) inset.bottom = Math.max(inset.bottom, margins.bottom);
    margins = { w: all.width, h: all.height, bottom: inset.bottom };
    return { edge, inset };
  }

  function put(left, top, z) {
    const next = `${(left / z).toFixed(1)}px ${(top / z).toFixed(1)}px`;
    if (next === at) return false;
    at = next;
    card.style.transform = `translate(${(left / z).toFixed(1)}px, ${(top / z).toFixed(1)}px)`;
    return true;
  }

  // Tells the shared layout where the card now is, so the HUD's floating
  // pieces step aside before the frame is painted.
  function tell() {
    if (!shared) return;
    shared.invalidate();
    if (floats()) shared.onChange();
    shared.measure();
    version = shared.version;
  }

  function unfit() {
    card.classList.remove("fpg-tight", "fpg-tighter", "fpg-wide", "fpg-flat", "fpg-snug");
    card.style.width = "";
    unshare();
  }

  function unshare() {
    card.classList.remove("fpg-stack");
    const t = body.querySelector(".fpg-text");
    if (t) t.style.flex = "";
  }

  // Text and rows share the line beside the title while each fits in two
  // lines there. Otherwise the rows go under it.
  function share() {
    const t = body.querySelector(".fpg-text");
    const rows = body.querySelector(".fpg-rows");
    if (!t || !rows) return;
    // Several rows beside the text are as tall as under it, and narrower.
    const pair = rows.classList.contains("two");
    if (!cramped(pair ? 1 : 2)) return;
    const what = rows.querySelector(".fpg-what");
    if (what && !pair) {
      const room = t.offsetWidth + rows.offsetWidth;
      const fixed = rows.offsetWidth - what.offsetWidth;
      const one = (el) => {
        const r = document.createRange();
        r.selectNodeContents(el);
        return [...r.getClientRects()].reduce((n, q) => n + q.width, 0) / (scale() || 1);
      };
      const w = shareLine(room, one(t), one(what), fixed);
      if (w) {
        t.style.flex = `0 0 ${w}px`;
        if (!cramped()) return;
        t.style.flex = "";
      }
    }
    card.classList.add("fpg-stack");
  }

  // How the text and the rows' words run when they share one line.
  function cramped(most = 2) {
    return [...body.querySelectorAll(most > 1 ? ".fpg-text, .fpg-what" : ".fpg-what")].some((el) => {
      const st = getComputedStyle(el);
      return Math.round(el.offsetHeight / (parseFloat(st.lineHeight) || parseFloat(st.fontSize) * 1.2 || 16)) > most;
    });
  }

  function layout(fresh) {
    const all = stage.getBoundingClientRect();
    if (all.width < 10) return;
    const z = scale() || 1;
    const W = all.width;
    const H = all.height;
    if (shared && fresh) shared.invalidate();
    let rects = measure(all);
    if (copy.brief) return layBrief(all, z, rects, fresh);
    if (scene === "live" && !pinned && floats() && rects.some((r) => r.name === "choice-panel")) {
      // The choice takes its own place before the cue sits beside it.
      card.hidden = true;
      tell();
      card.hidden = false;
      rects = measure(all);
    }
    if (scene === "live" && partNow === "live") kept = rects.filter((r) => /^(dock|kept|stick|cam)/.test(r.name || ""));
    const short = isShort(W, H);
    const isCard = copy.mode === "card";
    const radioUp = rects.some((r) => r.name === "radio");
    // The call being taught keeps its place on an upright phone; elsewhere
    // the floating pieces make way.
    const giveWay = floats() && yields && (scene !== "pre" || (short ? partNow === "line" || partNow === "huddle" : W > H && W >= 1000 * z));
    const hard = giveWay ? rects.filter((r) => !FLOATS[r.name]) : rects;
    const soft = [];
    // After the play the receivers left over from it don't move the card.
    for (const t of (scene !== "post" && ctxNow && ctxNow.targets) || []) {
      const chip = t.el && t.el.isConnected ? rectOf(t.el, all) : null;
      soft.push(chip || { left: t.x - 34, right: t.x + 34, top: t.y - 30, bottom: t.y + 30 });
      // On a phone on its side the cue sits among the linemen's feet, where
      // following bodies would only slide it about.
      if (short && scene === "live" && ctxNow.cam !== "sky") continue;
      if (t.body && Number.isFinite(t.body.top)) soft.push({ left: t.body.x - t.body.halfW, right: t.body.x + t.body.halfW, top: t.body.top, bottom: t.body.bottom });
    }
    const choice = scene === "live" ? rects.find((r) => r.name === "choice-panel") || null : null;
    const near = scene === "post" ? rects.find((r) => r.name === "result") || null : choice;
    // Once the choice is made its answer stays where the cue was.
    if (!!choice !== pinned) {
      pinned = !!choice;
      if (choice) anchor = null;
      else if (anchor) anchor = { ...anchor, after: true };
    }
    const { edge, inset } = marginsOf(all, z, rects);
    // The live HUD keeps 10px from the card, so the card asks no more.
    const gap = choice ? Math.ceil(14 * z) : Math.round((short ? 8 : floats() ? 10 : 12) * z); // the choice keeps 12px from the card
    const sized = () => (size = { w: card.offsetWidth * z, h: card.offsetHeight * z });
    const align = copy.grade || copy.id === "soon" ? "right" : "";

    const solve = () => {
      sized();
      // In play, room is kept for a wider prompt so the next one lands in the same spot.
      const own = !!choice || !!(anchor && anchor.after);
      // On a phone on its side a prompt wraps to two lines to stay low,
      // between the stick and the held ball.
      let snug = card.classList.contains("fpg-snug");
      let most = Infinity;
      if (short && scene === "live" && !own && !isCard && !snug && ctxNow.cam !== "sky" && (settle > 0 || !anchor || anchor.ax === 1)) {
        const free = besideHeld({ w: W, h: H, ch: 60 * z, hard, inset, gap });
        if (size.w <= free) most = free;
        else if (!copy.pair && free >= 160 * z && free >= size.w * 0.6) {
          card.classList.add("fpg-snug");
          card.style.width = `${Math.floor(free / z)}px`;
          if (sized().h > 68 * z) {
            unfit();
            sized();
          } else snug = true;
        }
      }
      const cw = scene === "live" && !own && !snug ? Math.max(size.w, Math.min(W - 2 * edge, most, (short ? 290 : W < 600 ? 300 : 360) * z)) : size.w;
      const ch = scene === "live" && !own ? Math.max(size.h, (short ? 40 : 52) * z) : size.h;
      const args = { w: W, h: H, cw, ch, hard, soft: choice ? [] : soft, near, keep: settle > 0 || choice ? null : anchor, scene, cam: ctxNow.cam, edge, inset, gap, align, low: (partNow === "huddle" && !giveWay) || (radioUp && !giveWay), corner: partNow === "huddle" && giveWay };
      let spot = placeCard(args);
      let room = cw;
      // Where the wider room doesn't fit low, the prompt's own width may.
      if ((short || (W > H && ctxNow.cam !== "sky")) && cw > size.w && !args.keep && spot.top + ch < H - inset.bottom - 4) {
        const own = placeCard({ ...args, cw: size.w, keep: null });
        if (own.clear && own.top > spot.top + 20) {
          spot = own;
          room = size.w;
        }
      }
      // Beside the held ball the prompt keeps to the side nearer it.
      const side = scene === "live" && !own && ctxNow.cam !== "sky" ? (spot.anchor.ax ?? 0.5) : 0.5;
      return { ...spot, left: spot.left + (room - size.w) * side, top: spot.top + (ch - size.h) };
    };

    // On a phone on its side a card lies low and wide, off the field.
    const strip = () => {
      const rooms = stripRooms({ w: W, h: H, hard, near, scene, inset, gap, z }).filter((r) => r.width >= 300 * z);
      card.classList.add("fpg-wide");
      const shape = (r, fit) => {
        const flat = r.width >= 600 * z;
        card.classList.toggle("fpg-flat", flat);
        card.classList.toggle("fpg-tight", fit > 0);
        card.classList.toggle("fpg-tighter", fit > 1);
        unshare();
        card.style.width = `${Math.floor(r.width / z)}px`;
        if (flat && copy.text && copy.rows && copy.rows.length) share();
        return sized().h;
      };
      // The room that ends highest; a tighter fit only when none will do.
      for (const fit of [0, 1, 2]) {
        let best = null;
        for (const r of rooms) {
          const ch = shape(r, fit);
          if (ch <= r.most && (!best || r.top + ch < best.end - 6)) best = { r, end: r.top + ch };
        }
        if (best) {
          const r = best.r;
          shape(r, fit);
          const top = r.up ? r.bottom - size.h : r.top;
          return { left: r.left, top, clear: true, anchor: { x: r.left, y: r.up ? r.bottom : top, ax: 0, up: !!r.up, strip: true } };
        }
      }
      unfit();
      return null;
    };

    const again = fresh || settle > 0;
    let spot = null;
    if (again) unfit();
    if (!again && anchor && anchor.strip) {
      if (copy.text && copy.rows && copy.rows.length && card.classList.contains("fpg-flat")) {
        unshare();
        share();
      }
      sized();
      const top = anchor.up ? anchor.y - size.h : anchor.y;
      const box = { left: anchor.x, top, right: anchor.x + size.w, bottom: top + size.h };
      if (top >= inset.top - 1 && !hard.some((r) => over(box, r))) spot = { left: box.left, top, clear: true, anchor };
      else {
        unfit();
        anchor = null;
      }
    }
    const stripFits = short && isCard && (scene === "post" ? !!near : scene === "pre" && partNow !== "huddle" && (giveWay || !radioUp));
    if (!spot && stripFits && (again || !anchor)) spot = strip();
    if (!spot) {
      if (card.classList.contains("fpg-wide")) unfit();
      spot = solve();
      // A little narrower keeps a card in its corner beside the dock.
      if (isCard && scene === "pre" && W >= 1000 && !card.style.width && spot.top + size.h < H - inset.bottom - 24) {
        const right = W - inset.right;
        const beside = hard.filter((r) => r.bottom > H - inset.bottom - size.h && r.right <= right).reduce((m, r) => Math.max(m, r.right), 0);
        const room = right - beside - gap;
        if (room < size.w && room >= 310 * z) {
          card.style.width = `${Math.floor(room / z)}px`;
          spot = solve();
        }
      }
      if (isCard) {
        for (const fit of ["fpg-tight", "fpg-tighter"]) {
          if (spot.clear) break;
          if (card.classList.contains(fit)) continue;
          card.classList.add(fit);
          spot = solve();
        }
      }
    }
    anchor = spot.clear ? spot.anchor : null;
    const resized = !placed || placed.w !== size.w || placed.h !== size.h;
    placed = { ...spot, w: size.w, h: size.h };
    const moved = put(spot.left, spot.top, z);
    if (shared && (moved || resized || fresh)) {
      tell();
      if (giveWay) {
        const box = { left: spot.left, top: spot.top, right: spot.left + size.w, bottom: spot.top + size.h };
        const radio = q(FLOATS.radio);
        const lost = scene === "pre" && (!short || partNow === "huddle") && radioUp && radio && radio.classList.contains("hud-away");
        const clash = Object.keys(FLOATS).some((n) => shared.rects.has(n) && over(box, shared.rects.get(n)));
        if (lost || clash) {
          // No way round: the card makes way instead.
          yields = false;
          anchor = null;
          card.hidden = true;
          tell();
          card.hidden = false;
          layout(true);
          return;
        }
      }
    }
    aim(all);
  }

  // One line in the score's row while the caption has the strip under it.
  function layBrief(all, z, rects, fresh) {
    const { inset } = marginsOf(all, z, rects);
    const was = card.hidden;
    card.hidden = false;
    unfit();
    size = { w: card.offsetWidth * z, h: card.offsetHeight * z };
    const spot = rowSpot({ w: all.width, cw: size.w, ch: size.h, hard: rects, inset, gap: Math.round(10 * z) });
    ring.hidden = true;
    ringOn = null;
    anchor = null;
    if (!spot) {
      card.hidden = true;
      placed = null;
      if (!was) tell();
      return;
    }
    placed = { ...spot, w: size.w, h: size.h };
    if (put(spot.left, spot.top, z) || fresh || was) tell();
  }

  function aim(all) {
    const point = copy.point || (copy.act && copy.act.point);
    const t = point ? targetOf(point) : null;
    const r = t && shownEl(t) && !t.disabled && !t.classList.contains("wait") ? rectOf(t, all, true) : null;
    ringOn = r ? t : null;
    if (ring.hidden !== !r) ring.hidden = !r;
    if (r) {
      const k = `${r.left | 0},${r.top | 0},${r.right | 0},${r.bottom | 0},${typeof point === "object" ? point.sel || point.text : point}`;
      if (k !== ringAt) {
        ringAt = k;
        ring.classList.toggle("round", point === "stick" || !!point.round);
        ring.style.transform = `translate(${r.left.toFixed(1)}px, ${r.top.toFixed(1)}px)`;
        ring.style.width = `${(r.right - r.left).toFixed(1)}px`;
        ring.style.height = `${(r.bottom - r.top).toFixed(1)}px`;
      }
    }
  }

  // Whether the HUD on screen belongs to this part of the play.
  function hudReady() {
    const bar = q("[data-all22]");
    if (partNow === "post") return !bar || (shownEl(bar) && !bar.classList.contains("rs-wait") && !bar.querySelector(".grading"));
    const dock = q("[data-bottom]");
    const mode = dock && dock.getAttribute("data-ps");
    if (!mode || (partNow !== "huddle" && partNow !== "line" && partNow !== "live")) return true;
    return mode === partNow && !shownEl(bar);
  }

  function reveal(same) {
    card.hidden = false;
    inner.classList.remove("in", "swap");
    void inner.offsetWidth;
    inner.classList.add(same ? "swap" : "in");
  }

  return {
    card,
    // What the HUD offers now, looked up again only when it changes.
    hud(dt) {
      hudAge += dt;
      if (shared && shared.version !== hudVersion) {
        hudVersion = shared.version;
        hudStale = true;
      }
      if (hudStale || hudAge > 0.25) {
        hudStale = false;
        hudAge = 0;
        const play = q("[data-play]");
        const stick = q(".fp-stick");
        const p = primary();
        const bar = q("[data-all22]");
        const up = shownEl(bar);
        const g = up ? first(bar, ".fp-all22-grade") : null;
        const num = g && !g.classList.contains("grading") ? textOf(g.querySelector("b")) : "";
        hud.labels = {
          primary: labelOf(p).replace(/\s*·.*$/, ""),
          card: shownEl(play),
          wait: !!p && p.classList.contains("wait"),
          bar: up,
          breakdown: up ? labelOf(first(bar, "[data-breakdown-btn]")) : "",
          radio: shownEl(q(FLOATS.radio)),
          grade: num ? { name: textOf(g.querySelector("small")), text: num, word: textOf(g.querySelector("span")), why: textOf(first(bar, ".rs-reason")) } : null,
        };
        hud.wide = hud.labels.card && play.classList.contains("wide");
        hud.stick = stick ? (shownEl(stick) && stick.getClientRects().length ? "shown" : "there") : "";
      }
      return hud;
    },
    show(c, { done = 0, total = 7, scene: sc, part = sc, cam, targets }) {
      const same = copy && copy.id === c.id && copy.mode === c.mode && scene === sc;
      // Carried from the huddle to the line, a card goes home once the call has cleared.
      const moved = same && part !== partNow;
      partNow = part;
      // Each lesson finds its own home; a change within one holds still.
      const held = scene === "live" && sc === "live" && !!anchor && !!copy;
      if (!same && !held) anchor = null;
      if (!same || moved) yields = true;
      scene = sc;
      copy = c;
      ctxNow = { cam, targets };
      build(c, done, total);
      if (moved || (!same && !held)) settle = 0.6;
      stale = true; // the HUD catches up a frame later
      waited = 0;
      hudStale = true;
      if (hold) return;
      if (!same && !held) {
        // Shown once the HUD for this moment is laid out, so it lands in place.
        hold = { age: 0, frames: 0 };
        if (!card.hidden) {
          card.hidden = true;
          placed = null;
          if (shared) shared.invalidate();
        }
        ring.hidden = true;
        ringOn = null;
        return;
      }
      reveal(same);
      layout(!same || moved);
    },
    frame(dt, { meter: m, targets }) {
      if (!copy) return;
      if (meter && m !== undefined) {
        const n = Math.round(m * 8);
        if (n !== meterAt) {
          meterAt = n;
          [...meter.children].forEach((el, i) => el.classList.toggle("on", i < n));
        }
      }
      if (hold) {
        if (hold.frames++ === 0) return;
        hold.age += dt;
        if (!hudReady() && hold.age < (PATIENCE[scene] || 0.3)) return;
        // Words read before the HUD caught up are read again first.
        if (hudStale && !hold.reread) {
          hold.reread = true;
          return;
        }
        hold = null;
        ctxNow.targets = targets;
        placed = null;
        reveal(false);
        layout(true);
        stale = false;
        waited = 0;
        return;
      }
      waited += dt;
      if (shared && (shared.stale || shared.version !== version)) stale = true;
      if (scene === "live" && placed && targets && !pinned) {
        if (targets.length !== seenTargets) stale = true;
        seenTargets = targets.length;
        for (const t of targets) if (t.x > placed.left - 24 && t.x < placed.left + size.w + 24 && t.y > placed.top - 24 && t.y < placed.top + size.h + 24) stale = true;
      }
      settle -= dt;
      const every = settle > 0 || scene === "live" ? 0.2 : 0.5;
      if ((stale && waited > 0.03) || waited > every) {
        stale = false;
        waited = 0;
        ctxNow.targets = targets;
        layout(false);
      } else if (ringOn && settle > 0) aim(stage.getBoundingClientRect());
    },
    hide() {
      if (!copy) return;
      copy = null;
      hold = null;
      placed = null;
      ringOn = null;
      card.hidden = true;
      ring.hidden = true;
      if (shared) shared.invalidate();
    },
    reset(resized = false) {
      anchor = null;
      kept = null;
      margins = null;
      // A card that stays up through a resize isn't drawn again, so it keeps
      // its scene and looks for its place afresh.
      if (resized && copy) {
        settle = 0.6;
        yields = true;
        stale = true;
      } else scene = "";
    },
  };
}
