// The guide on screen: one card in the stage and a ring around the control
// it points at. Only the Skip button takes the pointer.
import { h, clear } from "../../../js/ui/dom.js";
import { placeCard } from "./guide-place.js";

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

export const addIcons = (more) => Object.assign(ICONS, more);
function icon(name) {
  return svg("svg", { class: "fpg-ico", viewBox: "0 0 24 24", "aria-hidden": "true", focusable: "false" }, svg("path", { d: ICONS[name] || (/^[Mm][\d .-]/.test(name || "") ? name : ICONS.info), fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round" }));
}

const SCALE = [[-2, "danger"], [-1.5, "danger"], [-1, "danger"], [-0.5, "minus"], [0, "even"], [0.5, "plus"], [1, "dime"], [1.5, "dime"], [2, "dime"]];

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

const shownEl = (el) => !!el && !el.hidden && !el.closest("[hidden]");
function labelOf(el) {
  if (!el) return "";
  let t = "";
  for (const n of el.childNodes) {
    if (n.nodeType === 3) t += n.textContent;
    else if (n.nodeType === 1 && !n.matches("kbd, svg, [aria-hidden='true']")) t += ` ${labelOf(n)}`;
  }
  return t.replace(/\s+/g, " ").trim();
}

export function createGuideView({ stage, onSkip, scale = () => 1 }) {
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
  let stale = true;
  let waited = 0;
  let settle = 0;
  let placed = null;
  let seenTargets = 0;
  let ctxNow = null;
  let extras = [];
  let pipsKey = "";
  const hud = { labels: { primary: "", card: true }, wide: false, stick: "" };
  let hudStale = true;
  let hudAge = 0;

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
  window.addEventListener("resize", () => (stale = true));
  // A piece that slid in is measured again where it came to rest.
  const rested = (ev) => {
    if (card.contains(ev.target) || ring.contains(ev.target)) return;
    stale = true;
    if (scene !== "live" && settle <= 0 && ev.target.closest && ev.target.closest("[data-all22], [data-play], [data-radio]")) settle = 0.1;
  };
  stage.addEventListener("animationend", rested);
  stage.addEventListener("transitionend", rested);

  const q = (sel) => stage.querySelector(sel);
  const primary = () => {
    const bar = q("[data-all22]");
    const scope = shownEl(bar) ? bar : q("[data-actions]");
    return scope ? scope.querySelector(".primary, [data-primary]") : null;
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
    if (point === "breakdown") return q("[data-breakdown-btn]");
    if (point === "stick") return q(".fp-stick-base") || q(".fp-stick");
    if (point === "climb") return q("[data-choice] [data-move='climb']");
    if (point === "scramble") return [...stage.querySelectorAll("[data-actions] button")].find((b) => /scramble/i.test(b.textContent)) || null;
    return null;
  }

  function build(c, done, total) {
    const isCard = c.mode === "card";
    card.dataset.mode = c.mode;
    card.dataset.step = c.id;
    card.dataset.tone = c.tone || (c.grade ? c.grade.tone : "");
    card.classList.toggle("fpg-live", !!c.live);
    head.hidden = !isCard;
    card.classList.toggle("fpg-tip", !!c.tip);
    skipWord.textContent = c.tip ? "Got it" : "Skip";
    skip.setAttribute("aria-label", c.tip ? "Dismiss tip" : "Skip tutorial");
    meter = null;
    meterAt = -1;
    clear(body);
    if (isCard) {
      eyebrow.textContent = c.eyebrow;
      const pk = `${done}/${total}`;
      if (pk !== pipsKey) {
        pipsKey = pk;
        clear(pips).append(...Array.from({ length: total }, (_, i) => h("i", { class: i < done ? "on" : i === done ? "now" : "" })));
      }
      if (c.grade) {
        const g = c.grade;
        body.append(
          h("div", { class: "fpg-grade" },
            h("b", { class: "fpg-score", text: g.text.replace("\u2212", "-") }),
            h("div", { class: "fpg-verdict" },
              h("strong", { class: "fpg-title", text: c.title }),
              h("div", { class: "fpg-scale", "aria-hidden": "true" },
                h("span", { text: "-2" }),
                h("span", { class: "fpg-track" }, SCALE.map(([v, t]) => h("i", { class: `${t}${Math.abs(v - g.value) < 0.25 ? " on" : ""}` }))),
                h("span", { text: "+2" }))))
        );
      } else body.append(h("div", { class: "fpg-lead" }, h("span", { class: "fpg-badge" }, icon(c.icon)), h("strong", { class: "fpg-title", text: c.title })));
      if (c.text) body.append(h("p", { class: "fpg-text", text: c.text }));
      if (c.rows) body.append(h("div", { class: `fpg-rows${c.rows.length > 1 ? " two" : ""}` }, c.rows.map((r) => h("div", { class: "fpg-row" }, inputEl(r.input), r.head ? h("b", { class: "fpg-name" }, r.icon ? icon(r.icon) : null, r.head) : null, h("span", { class: "fpg-what", text: r.text })))));
      if (c.id === "look" || c.meter) {
        meter = h("div", { class: "fpg-meter", "aria-hidden": "true" }, Array.from({ length: 8 }, () => h("i")));
        body.append(meter);
      }
      if (c.aside) body.append(h("p", { class: "fpg-aside", text: c.aside }));
      if (c.act) {
        const a = c.act;
        body.append(h("div", { class: `fpg-act${a.input ? "" : " idle"}` }, a.lead ? h("span", { class: "fpg-do", text: a.lead }) : null, inputEl(a.input), a.text ? h("span", { class: "fpg-do", text: a.text }) : null, c.alt ? h("span", { class: "fpg-alt" }, h("span", { text: "or" }), inputEl(c.alt)) : null));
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

  function rectOf(el, all) {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return null;
    // A panel still sliding in is counted where it will rest.
    let dy = 0;
    if (el.classList.contains("enter") && el.getAnimations && el.getAnimations().length) {
      const ty = String(getComputedStyle(el).translate || "").split(" ")[1] || "";
      if (ty.endsWith("px")) dy = parseFloat(ty) || 0;
    }
    return { left: r.left - all.left, top: r.top - all.top - dy, right: r.right - all.left, bottom: r.bottom - all.top - dy };
  }

  function measure(all) {
    const hard = [];
    const seen = new Set();
    for (const el of stage.querySelectorAll(PIECES)) {
      if (!shownEl(el) || card.contains(el)) continue;
      const r = rectOf(el, all);
      if (r) {
        hard.push(r);
        seen.add(el);
      }
    }
    const dock = q("[data-actions]");
    let first = null;
    if (shownEl(dock)) for (const el of dock.children) {
      const r = rectOf(el, all);
      if (!r) continue;
      hard.push(r);
      if (!el.classList.contains("fp-cam") && (!first || r.left < first.left)) first = r;
    }
    // Scramble joins the dock a moment into the play: its place is kept.
    if (first && scene === "live" && copy && copy.touch && !/scramble/i.test(dock.textContent)) hard.push({ ...first, left: first.left - 115 * (scale() || 1) });
    // Whatever else another part of the game has put over the field.
    for (const el of extras) {
      if (!el.isConnected || !shownEl(el) || seen.has(el) || [...seen].some((s) => el.contains(s))) continue;
      const r = rectOf(el, all);
      if (!r || (r.right - r.left) * (r.bottom - r.top) > all.width * all.height * 0.3) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === "hidden" || Number(cs.opacity) < 0.05) continue;
      hard.push(r);
    }
    return hard;
  }

  function layout(fresh) {
    const all = stage.getBoundingClientRect();
    if (all.width < 10) return;
    const z = scale() || 1;
    const hard = measure(all);
    const soft = [];
    for (const t of (ctxNow && ctxNow.targets) || []) {
      const chip = t.el && t.el.isConnected ? rectOf(t.el, all) : null;
      soft.push(chip || { left: t.x - 34, right: t.x + 34, top: t.y - 30, bottom: t.y + 30 });
      if (t.body && Number.isFinite(t.body.top)) soft.push({ left: t.body.x - t.body.halfW, right: t.body.x + t.body.halfW, top: t.body.top, bottom: t.body.bottom });
    }
    const bar = scene === "post" ? q("[data-all22]") : null;
    const near = shownEl(bar) ? rectOf(bar, all) : null;
    const edge = Math.round((all.width >= 1000 && all.height >= 600 ? 24 : 12) * z);
    const gap = Math.round((all.height <= 520 ? 8 : 12) * z);
    // The HUD's own margins, which take in a phone's safe areas.
    const top = q(".fp-topbar");
    const tr = top ? rectOf(top, all) : null;
    const side = (v) => (v >= 8 && v <= 80 * z ? Math.round(v) : edge);
    const inset = tr ? { left: side(tr.left), right: side(all.width - tr.right), top: side(tr.top), bottom: edge } : null;
    if (inset) {
      const dock = q("[data-bottom]");
      const dr = shownEl(dock) ? rectOf(dock, all) : null;
      const under = dr ? all.height - dr.bottom : 0;
      if (under > edge && under <= 48) inset.bottom = Math.round(under);
    }
    const solve = () => {
      size = { w: card.offsetWidth * z, h: card.offsetHeight * z };
      // In play, room is kept for the widest prompt so the next one lands in the same spot.
      const cw = scene === "live" ? Math.max(size.w, Math.min(all.width - 2 * edge, (all.width < 600 ? 300 : 360) * z)) : size.w;
      const ch = scene === "live" ? Math.max(size.h, (all.height <= 520 ? 44 : 52) * z) : size.h;
      const spot = placeCard({ w: all.width, h: all.height, cw, ch, hard, soft, near, keep: settle > 0 ? null : anchor, scene, cam: ctxNow.cam, edge, inset, gap });
      return { ...spot, left: spot.left + (cw - size.w) / 2, top: spot.top + (ch - size.h) };
    };
    if (fresh || settle > 0) {
      card.classList.remove("fpg-tight", "fpg-tighter");
      card.style.width = "";
    }
    let spot = solve();
    // A little narrower keeps a card in its corner beside the call.
    if (copy.mode === "card" && scene === "pre" && all.width >= 1000 && !card.style.width && spot.top + size.h < all.height - edge - 60) {
      const right = all.width - (inset ? inset.right : edge);
      const beside = hard.filter((r) => r.bottom > all.height - edge - size.h && r.right <= right).reduce((m, r) => Math.max(m, r.right), 0);
      const room = right - beside - gap;
      if (room < size.w && room >= 320 * z) {
        card.style.width = `${Math.floor(room / z)}px`;
        spot = solve();
      }
    }
    if (copy.mode === "card") {
      for (const fit of ["fpg-tight", "fpg-tighter"]) {
        if (spot.clear) break;
        if (card.classList.contains(fit)) continue;
        card.classList.add(fit);
        spot = solve();
      }
    }
    anchor = spot.clear ? spot.anchor : null;
    placed = spot;
    const next = `${(spot.left / z).toFixed(1)}px ${(spot.top / z).toFixed(1)}px`;
    if (next !== at) {
      at = next;
      card.style.transform = `translate(${(spot.left / z).toFixed(1)}px, ${(spot.top / z).toFixed(1)}px)`;
    }
    const point = copy.point || (copy.act && copy.act.point);
    const t = point ? targetOf(point) : null;
    const r = t && shownEl(t) && !t.disabled ? rectOf(t, all) : null;
    ring.hidden = !r;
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

  return {
    card,
    // What the HUD offers now, looked up again only when it changes.
    hud(dt) {
      hudAge += dt;
      if (hudStale || hudAge > 0.25) {
        hudStale = false;
        hudAge = 0;
        const play = q("[data-play]");
        const stick = q(".fp-stick");
        hud.labels = { primary: labelOf(primary()).replace(/\s*·.*$/, ""), card: shownEl(play) };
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
      const held = scene === "live" && !!anchor;
      if (!same && !(scene === "live" && sc === "live")) anchor = null;
      scene = sc;
      copy = c;
      ctxNow = { cam, targets };
      build(c, done, total);
      card.hidden = false;
      inner.classList.remove("in", "swap");
      void inner.offsetWidth;
      inner.classList.add(same ? "swap" : "in");
      if (moved || (!same && !(held && sc === "live"))) settle = 0.6;
      layout(!same);
      stale = true; // the HUD catches up a frame later
      waited = 0;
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
      waited += dt;
      if (scene === "live" && placed && targets) {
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
      }
    },
    hide() {
      if (!copy) return;
      copy = null;
      card.hidden = true;
      ring.hidden = true;
    },
    reset() {
      anchor = null;
      scene = "";
    },
  };
}
