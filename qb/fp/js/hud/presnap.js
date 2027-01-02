// Before the snap: the dock, the protection drawer, the audible menu and the
// play card. main.js says what can be done; this draws it, keeps it in place
// from one refresh to the next and lays it out around the rest of the HUD.
import { h, kbd, clear } from "../../../js/ui/dom.js";
import { cue, icon } from "./kit.js";
import { arrange, screenShape, PANEL, protectionSummary, dockItem, dockMode } from "./presnap-model.js";
import { setText, setAttr, setClass, cls, px, press, put } from "./presnap-kit.js";
import { createDrawer } from "./presnap-drawer.js";
import { createAudibles } from "./presnap-audibles.js";
import { dockTools as tools, paintTool, paintTools, toolStrip } from "./tools-dock.js";
import { createCardView } from "./card-view.js";
import { waitWords } from "./snap-wait-model.js";

export const part = "presnap";

const RANK = { cam: 0, card: 1, adjust: 2 };

// deps: { app, stage, actions, bottom, play, layout, scale(), clear, card,
//   diagram(s), sync(), refresh(), dismiss(), hear() }
export function createPresnap(deps) {
  const { app, stage, actions, bottom, play, layout } = deps;
  let shape = screenShape(window.innerWidth, window.innerHeight);
  let dirty = true;
  let placed = null;
  let drawn = "";
  let panel = null; // { kind, el, update, natural }
  let cardOn = false;
  const cardView = createCardView(deps, () => !!panel);

  // A new snap: nothing drawn for the last one is trusted.
  const invalidate = () => {
    dirty = true;
    cardView.invalidate();
  };
  const relayout = () => {
    dirty = true;
    deps.sync();
  };

  // ------------------------------------------------------------ dock

  const dock = { sig: "", items: new Map(), bar: null, first: null, mode: "" };

  function read(el, ctx) {
    if (!el) return null;
    if (!(el instanceof Element)) return el;
    const cam = el.classList.contains("fp-cam");
    const role = cam ? "cam" : el.hasAttribute("data-play-btn") ? "card" : el.hasAttribute("data-drawer-btn") ? "adjust" : "";
    let label = "";
    const keys = [];
    for (const n of el.childNodes) {
      if (n.nodeType === 3) label += n.textContent;
      else if (n.tagName === "KBD") keys.push(n.textContent);
      else if (cam && n.tagName === "SPAN") label += n.textContent;
    }
    const it = dockItem({ label: label.trim(), keys, cls: el.className, disabled: el.hasAttribute("disabled"), role, live: ctx.live, choosing: !!app.pocket && app.pocket.mode === "choose", runoff: ctx.runoff });
    if (!it) return null;
    it.run = () => el.click();
    if (it.wait && it.label === "Snap armed") it.sub = waitWords(app.state);
    if (cam) {
      it.name = el.getAttribute("aria-label");
      it.on = false;
    }
    if (role === "adjust") {
      const sum = protectionSummary(app.state);
      it.sub = shape === "wide" ? sum.text : sum.brief;
      it.mine = sum.mine;
      it.expanded = el.getAttribute("aria-expanded") === "true";
      it.name = `Adjust. ${sum.spoken}`;
    }
    if (role === "card") {
      it.on = cardOn;
      it.name = "Play card";
      if (shape !== "wide") it.label = it.short;
    }
    return it;
  }

  function buildItem(it) {
    const rec = { it, ico: "", keys: "" };
    rec.label = h("span", { class: "ps-label" });
    rec.sub = h("span", { class: "ps-sub hud-num", "aria-hidden": "true" });
    rec.text = h("span", { class: "ps-text" }, rec.label, rec.sub);
    rec.el = press({ class: "ps-btn", "data-act": it.id, onclick: () => activate(rec) }, rec.text);
    if (it.role === "card") rec.el.setAttribute("data-play-btn", "");
    if (it.role === "adjust") rec.el.setAttribute("data-drawer-btn", "adjust");
    return rec;
  }

  function activate(rec) {
    const it = rec.it;
    if (it.disabled) return;
    if (!it.role && !dock.live && it.id !== "go") cue(it.sit === "tempo" ? (it.on ? "toggleOff" : "toggleOn") : "select");
    if (it.role === "card") cue(cardOn ? "close" : "open");
    it.run();
  }

  function paintItem(rec, it) {
    rec.it = it;
    const el = rec.el;
    setClass(el, cls("ps-btn", it.primary && "primary", it.id === "go" && "go", it.on && "on", it.wait && "wait", it.role && `is-${it.role}`, it.group === "tool" && "tool", it.tone && `t-${it.tone}`, it.mine && "mine", it.sub && "two", it.lead && "lead", it.big && "big", it.cls, rec.aside && "fp-cam"));
    setText(rec.label, it.label);
    setText(rec.sub, it.sub || "");
    rec.sub.hidden = !it.sub;
    if (el.disabled !== !!it.disabled) el.disabled = !!it.disabled;
    if ((it.icon || "") !== rec.ico) {
      if (rec.icoEl) rec.icoEl.remove();
      rec.ico = it.icon || "";
      rec.icoEl = rec.ico ? icon(rec.ico) : null;
      if (rec.icoEl) el.prepend(rec.icoEl);
    }
    const keys = (it.keys || []).join("+");
    if (keys !== rec.keys) {
      for (const k of el.querySelectorAll("kbd")) k.remove();
      rec.keys = keys;
      el.append(...kbd(...(it.keys || [])));
    }
    setAttr(el, "title", it.title || null);
    setAttr(el, "aria-label", it.name || (it.sub ? `${it.label}, ${it.sub}` : null));
    setAttr(el, "aria-keyshortcuts", keys || null);
    if (it.role === "card") setAttr(el, "aria-pressed", String(!!it.on));
    if (it.sit) paintTool(rec, it);
    if (it.role === "adjust") setAttr(el, "aria-expanded", String(!!it.expanded));
  }

  // `list`: the buttons main.js built (and tools()), in any order.
  function show(list, ctx = {}) {
    setAttr(bottom, "data-shape", shape);
    const items = list.flat().map((el) => read(el, ctx)).filter(Boolean);
    const s = app.state;
    const mode = dockMode(app, ctx, items);
    // Between possessions the choices keep their order, 1 before 2.
    const rank = (it) => (it.sit ? 6 : it.id === "go" ? 9 : it.primary && !ctx.live ? 8 : RANK[it.role] ?? 5);
    // In play the camera switch keeps the left corner, under the touch stick.
    const aside = mode === "live" || mode === "film" ? items.find((it) => it.role === "cam") : null;
    const main = items.filter((it) => it.group !== "tool" && it !== aside).map((it, i) => [it, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map((x) => x[0]);
    const extra = items.filter((it) => it.group === "tool");
    const sig = `${mode}|${aside ? "cam" : ""}|${main.map((it) => it.id).join(",")}|${extra.map((it) => it.id).join(",")}`;
    // Any new text may change the dock's size.
    const look = items.map((it) => `${it.label}/${it.sub}/${it.keys}`).join(",");
    dock.live = !!ctx.live;

    if (sig !== dock.sig || (dock.first && dock.first.parentNode !== actions)) {
      dock.sig = sig;
      const same = mode === dock.mode;
      dock.mode = mode;
      const keep = dock.items;
      dock.items = new Map();
      const take = (it) => {
        const rec = (same && keep.get(it.id)) || buildItem(it);
        rec.aside = it === aside;
        dock.items.set(it.id, rec);
        paintItem(rec, it);
        return rec.el;
      };
      dock.bar = dock.first = null;
      clear(actions);
      if (aside) actions.append((dock.first = take(aside)));
      if (main.length || extra.length) {
        const row = h("div", { class: "ps-row" }, main.map(take));
        const strip = extra.length ? toolStrip(extra.map(take)) : null;
        dock.bar = h("div", { class: cls("ps-bar", `m-${mode}`, strip && "has-tools", !same && "enter"), "data-n": String(main.length), role: "toolbar", "aria-label": ctx.live ? "Pocket moves" : "Actions" }, strip, row);
        actions.append(dock.bar);
        dock.first = dock.first || dock.bar;
      }
      setAttr(bottom, "data-ps", mode);
      layout.invalidate();
      dirty = true;
    } else {
      for (const it of items) paintItem(dock.items.get(it.id), it);
    }
    if (dock.bar && (extra.length || mode === "hold")) paintTools(dock.bar, { mode, shape, main, extra, touch: !!app.touch });
    if (look !== dock.look) {
      dock.look = look;
      dirty = true;
    }
    if (panel && panel.update && s) panel.update(s);
  }

  // ------------------------------------------------------------ panels

  function mount(kind, el, rest = {}) {
    el.setAttribute("data-fp-ui", "");
    el.setAttribute("data-shape", shape);
    panel = { kind, el, natural: 0, cardWas: deps.card.isOpen(app.state), ...rest };
    // The play clock runs down whether or not the card is up.
    if (panel.update) panel.timer = setInterval(() => panel && app.state && app.state.phase === "presnap" && update(app.state), 250);
    stage.append(el);
    cue("open");
    relayout();
    return el;
  }

  function unmount(el, quiet = false) {
    if (!el) return;
    if (panel && panel.el === el) {
      if (panel.drop) panel.drop();
      clearInterval(panel.timer);
      panel = null;
      if (!quiet && app.state && app.state.phase === "presnap") cue("close");
    }
    el.remove();
    relayout();
  }

  const host = {
    app,
    deps,
    mount,
    relayout,
    get shape() {
      return shape;
    },
    resized() {
      if (panel && (panel.el.classList.contains("scrolls") || panel.el.offsetHeight !== panel.natural)) {
        panel.natural = 0;
        dirty = true;
      }
    },
  };
  // on: { mike(id), slide(v), protect(on), audible(), kill(), hardCount(), dummy(), hear(), close() }
  const drawer = (s, on) => createDrawer(host, s, on);
  const audibles = (s, on) => createAudibles(host, s, on);

  // ------------------------------------------------------------ layout

  function measure() {
    layout.invalidate();
    const rects = layout.measure();
    const z = deps.scale() || 1;
    const sc = (r) => (r ? { left: r.left / z, top: r.top / z, right: r.right / z, bottom: r.bottom / z } : null);
    const w = (layout.w || window.innerWidth) / z;
    const ht = (layout.h || window.innerHeight) / z;
    const c = deps.clear;
    const edge = (v) => Math.max(12, Math.round((v || 12) / z));
    let top = 0;
    for (const k of ["score", "clock"]) if (rects.get(k)) top = Math.max(top, rects.get(k).bottom / z);
    const dock = sc(rects.get("dock"));
    // The card rests on the same line as the dock.
    const low = dock ? Math.max(12, Math.round(ht - dock.bottom)) : edge(c.left);
    return { w, h: ht, z, top: top || (c.top || 48) / z, inset: { left: edge(c.left), right: edge(c.right), bottom: low }, dock };
  }

  function paintCardBtn(on) {
    cardOn = on;
    const rec = dock.items.get("card");
    if (rec && rec.it.on !== on) paintItem(rec, { ...rec.it, on });
  }

  // `key` names what the card shows; the same key and place cost nothing.
  function syncCard(s, key) {
    if (panel && panel.update && s) panel.update(s);
    // Asking for the card while a panel has its place puts the panel away.
    if (panel && s && s.phase === "presnap") {
      const now = deps.card.isOpen(s);
      if (placed && placed.yields && (!now || deps.card.held)) {
        if (!now) deps.card.open();
        deps.dismiss();
      } else if (now && !panel.cardWas && !deps.card.held && shape !== "wide") deps.dismiss();
      if (panel) panel.cardWas = deps.card.isOpen(s);
    }
    const open = deps.card.isOpen(s);
    if (!open && !panel) {
      if (!play.hidden) {
        play.hidden = true;
        layout.invalidate();
      }
      placed = null;
      dirty = true;
      paintCardBtn(false);
      return;
    }
    const expanded = deps.card.expanded;
    const hear = !app.huddle;
    const want = `${key}|${expanded ? 1 : 0}|${hear ? 1 : 0}|${open ? 1 : 0}|${app.touch ? 1 : 0}`;
    if (!dirty && want === drawn) return;
    dirty = false;
    drawn = want;

    const room = measure();
    const next = screenShape(room.w, room.h);
    if (next !== shape) {
      shape = next;
      if (panel) {
        panel.el.setAttribute("data-shape", shape);
        panel.natural = 0;
        if (panel.build) panel.build();
      }
      deps.refresh();
    }
    setAttr(bottom, "data-shape", shape);
    const diagram = open ? cardView.read(s, key) : null;
    const input = { ...room, touch: !!app.touch, align: app.touch ? "right" : "center", card: open ? { expanded, facts: !!(diagram && diagram.facts.length) } : null, panel: null };
    if (panel) {
      const w = Math.min(room.w - room.inset.left - room.inset.right, panel.width ? panel.width(shape, room) : PANEL[panel.kind][shape]);
      if (!panel.natural || panel.w !== w) {
        panel.w = w;
        panel.el.style.width = px(w);
        panel.el.style.maxHeight = "";
        panel.natural = panel.el.offsetHeight;
      }
      input.panel = { kind: panel.kind, h: panel.natural, w: panel.width ? w : 0, fit: panel.fit };
    }
    placed = arrange(input);
    if (panel && placed.panel) {
      put(panel.el, placed.panel);
      panel.el.style.maxHeight = px(placed.panel.maxH);
      panel.el.classList.toggle("scrolls", panel.natural > placed.panel.maxH);
      if (panel.placed) panel.placed(placed.panel, room);
    }
    const c = placed.card;
    paintCardBtn(!!c);
    if (!c) play.hidden = true;
    else cardView.draw(s, key, c, hear);
    layout.invalidate();
  }

  window.addEventListener("resize", () => {
    const z = deps.scale() || 1;
    const next = screenShape(window.innerWidth / z, window.innerHeight / z);
    if (next !== shape && !panel) {
      shape = next;
      setAttr(bottom, "data-shape", shape);
      deps.refresh();
    }
    relayout();
  });
  if (typeof ResizeObserver === "function") {
    let last = "";
    const ro = new ResizeObserver(() => {
      const now = `${bottom.offsetWidth}x${bottom.offsetHeight}|${deps.clear.top}|${deps.clear.left}`;
      if (now === last) return;
      last = now;
      relayout();
    });
    ro.observe(bottom);
    const bar = stage.querySelector(".fp-topbar");
    if (bar) ro.observe(bar);
  }
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => {
    if (panel) panel.natural = 0;
    relayout();
  });

  function update(s) {
    if (!panel || !panel.update) return;
    panel.update(s);
    if (dirty) deps.sync();
  }

  return { show, update, tools, drawer, audibles, unmount, syncCard, invalidate, relayout, places: (s) => !!panel || deps.card.isOpen(s) };
}
