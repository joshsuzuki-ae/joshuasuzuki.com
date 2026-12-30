// Before the snap: the dock, the protection drawer, the audible menu and the
// play card. main.js says what can be done; this draws it, keeps it in place
// from one refresh to the next and lays it out around the rest of the HUD.
import { h, kbd, clear } from "../../../js/ui/dom.js";
import { cue, icon } from "./kit.js";
import { keyCode } from "../controls/keys.js";
import { renderDiagram, renderPlayCard, playDiagram } from "../play-card.js";
import { arrange, screenShape, PANEL, PREVIEW, drawerModel, audibleModel, audiblePreview, protectionSummary, situationTools, dockItem } from "./presnap-model.js";

export const part = "presnap";

const setText = (el, t) => {
  if (el.textContent !== t) el.textContent = t;
};
const setAttr = (el, k, v) => {
  if (v === null || v === undefined || v === false) {
    if (el.hasAttribute(k)) el.removeAttribute(k);
  } else if (el.getAttribute(k) !== String(v)) el.setAttribute(k, String(v));
};
const setClass = (el, c) => {
  if (el.className !== c) el.className = c;
};
const cls = (...a) => a.filter(Boolean).join(" ");
const px = (v) => `${Math.round(v)}px`;

// A press with the mouse leaves no focus behind, so a later Enter or Space
// stays the game's.
const noFocus = (ev) => ev.preventDefault();
const press = (props, ...kids) => h("button", { type: "button", onmousedown: noFocus, ...props }, ...kids);

const TOOL_RUN = {
  next: (c) => c.nextSnap(),
  pat: (c) => c.chooseTry("pat"),
  two: (c) => c.chooseTry("two"),
  onside: (c) => c.advancePossessionStep({ onside: true }),
  kickoff: (c) => c.advancePossessionStep({ onside: false }),
  timeout: (c) => c.callOffenseTimeout(),
  spike: (c) => c.doSpike(),
  kneel: (c) => c.doKneel(),
  fg: (c) => c.doFieldGoal(),
  punt: (c) => c.doPunt(),
  tempo: (c) => c.toggleTempo(),
};

const RANK = { cam: 0, card: 1, adjust: 2 };

// deps: { app, stage, actions, bottom, play, layout, scale(), clear, card,
//   diagram(s), sync(), refresh(), dismiss(), hear() }
export function createPresnap(deps) {
  const { app, stage, actions, bottom, play, layout } = deps;
  let shape = screenShape(window.innerWidth, window.innerHeight);
  let dirty = true;
  let placed = null;
  let drawn = "";
  let diagram = null;
  let diagramKey = "";
  let panel = null; // { kind, el, update, natural }
  let cardOn = false;
  let look = "";
  let called = "";

  // A new snap: nothing drawn for the last one is trusted.
  const invalidate = () => {
    dirty = true;
    diagramKey = look = called = "";
  };
  const relayout = () => {
    dirty = true;
    deps.sync();
  };

  // ------------------------------------------------------------ dock

  const dock = { sig: "", items: new Map(), bar: null, first: null, mode: "" };

  function tools(ctrl, opts) {
    return situationTools(ctrl.availableActions(), opts).map((t) => ({ ...t, id: `sit-${t.id}`, keys: t.key ? [t.key] : [], run: () => TOOL_RUN[t.id](ctrl), sit: t.id }));
  }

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
    setClass(el, cls("ps-btn", it.primary && "primary", it.id === "go" && "go", it.on && "on", it.wait && "wait", it.role && `is-${it.role}`, it.group === "tool" && "tool", it.tone && `t-${it.tone}`, it.mine && "mine", it.sub && "two", it.lead && "lead", it.big && "big", rec.aside && "fp-cam"));
    setText(rec.label, it.label);
    setText(rec.sub, it.sub || "");
    rec.sub.hidden = !it.sub;
    if (el.disabled !== !!it.disabled) el.disabled = !!it.disabled;
    if (it.pips !== undefined && it.pips !== rec.pips) {
      rec.pips = it.pips;
      if (!rec.pipEl) rec.el.prepend((rec.pipEl = h("span", { class: "ps-pips", "aria-hidden": "true" }, h("i"), h("i"), h("i"))));
      [...rec.pipEl.children].forEach((p, i) => p.classList.toggle("on", i < it.pips));
    }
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
    if (it.role === "card" || it.sit === "tempo") setAttr(el, "aria-pressed", String(!!it.on));
    if (it.role === "adjust") setAttr(el, "aria-expanded", String(!!it.expanded));
  }

  // `list`: the buttons main.js built (and tools()), in any order.
  function show(list, ctx = {}) {
    setAttr(bottom, "data-shape", shape);
    const items = list.flat().map((el) => read(el, ctx)).filter(Boolean);
    const s = app.state;
    // Skipping the run stays in the corner the pocket moves were in.
    const mode = ctx.live ? "live" : ctx.hold ? "hold" : app.runFilm ? "film" : s ? (s.phase === "presnap" ? (app.huddle ? "huddle" : "line") : s.phase) : "";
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
        const strip = extra.length ? h("div", { class: "ps-tools", "data-n": String(Math.min(extra.length, 6)), role: "group", "aria-label": "Clock and special teams" }, extra.map(take)) : null;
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
    if (look !== dock.look) {
      dock.look = look;
      dirty = true;
    }
    if (panel && panel.update && s) panel.update(s);
  }

  // ------------------------------------------------------------ panels

  function closeBtn(onClose, key) {
    return press({ class: "ps-x", "aria-label": "Close", title: `Close (${key})`, onclick: onClose }, kbd(key), icon("close"));
  }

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

  // on: { mike(id), slide(v), protect(on), audible(), kill(), hardCount(), dummy(), hear(), close() }
  function drawer(s, on) {
    const group = (name, title, key, shows = false) => {
      const state = h("b", { class: "ps-state" });
      const note = h("p", { class: "ps-note" });
      const brief = h("p", { class: "ps-note brief" });
      const body = h("div", { class: "ps-ctl" });
      const el = h("section", { class: `ps-group g-${name}`, "aria-label": title }, h("div", { class: "ps-ghead" }, h("h3", { class: "hud-label", text: title }), shows ? state : null, note, brief, key ? kbd(key) : null), body);
      return { el, state, body, say: (g) => {
        setText(note, g.note);
        setText(brief, g.brief);
      } };
    };
    const mike = group("mike", "Mike", "M", true);
    const slide = group("slide", "Slide");
    const prot = group("protect", "Protection", "P");
    mike.body.classList.add("ps-mikes");

    const segs = (g, list, run, sound) => {
      g.body.classList.add("ps-seg");
      g.body.setAttribute("role", "group");
      return list.map((o) => {
        const arrow = o.id === "left" ? icon("left") : o.id === "right" ? icon("right") : null;
        const words = h("span", { class: "ps-seg-t" }, h("b", { text: o.title }), h("span", { text: o.sub }));
        const el = press(
          { class: `ps-opt o-${o.id}`, "aria-label": o.name, "aria-keyshortcuts": o.key || null, onclick: () => {
            if (el.getAttribute("aria-pressed") === "true") return;
            cue(sound(o));
            run(o.value);
          } },
          o.id === "left" ? [o.key ? kbd(o.key) : null, arrow, words] : [words, arrow, o.key ? kbd(o.key) : null]
        );
        g.body.append(el);
        return el;
      });
    };

    const calls = (name, title, list) => {
      const recs = list.map((c) => {
        const r = { c };
        r.word = h("span", { class: "ps-word" });
        r.cost = h("span", { class: "ps-cost hud-num", text: c.cost, title: "Play clock" });
        r.note = h("span", { class: "ps-note" });
        r.el = press(
          { class: `ps-call c-${c.id}`, "aria-keyshortcuts": c.key, onclick: () => {
            if (r.c.off) return cue("error");
            if (c.id !== "audible") cue("select");
            on[c.id]();
          } },
          h("span", { class: "ps-call-t" }, h("b", { text: c.title }), r.word),
          r.cost,
          kbd(c.key),
          r.note
        );
        return r;
      });
      return { recs, el: h("section", { class: `ps-group g-${name}`, "aria-label": title }, h("div", { class: "ps-ghead" }, h("h3", { class: "hud-label", text: title })), h("div", { class: "ps-calls" }, recs.map((r) => r.el))) };
    };

    const m0 = drawerModel(s);
    const slideEls = segs(slide, m0.slide.options, on.slide, () => "adjust");
    const protEls = segs(prot, m0.protect.options, on.protect, (o) => (o.value ? "toggleOn" : "toggleOff"));
    const line = calls("calls", "Calls at the line", m0.calls);
    const cadence = calls("cadence", "Cadence", m0.cadence);
    const by = h("span", { class: "ps-by" });
    const head = h(
      "header",
      { class: "ps-head" },
      h("h2", { text: "Adjust" }),
      by,
      press({ class: "ps-hear", "aria-label": "Hear call", "aria-keyshortcuts": "R", title: "Hear the call again (R)", onclick: on.hear }, icon("speaker"), h("span", { text: "Hear call" }), kbd("R")),
      closeBtn(on.close, "Esc")
    );
    const el = h(
      "div",
      { class: "fp-drawer ps-panel hud-panel", role: "dialog", "aria-label": "Adjust at the line", dataset: { drawer: "adjust" } },
      head,
      h("div", { class: "ps-body" }, h("div", { class: "ps-col c1" }, mike.el, slide.el, prot.el), h("div", { class: "ps-col c2" }, line.el, cadence.el))
    );

    let seen = "";
    let men = "";
    const update = (st) => {
      const m = drawerModel(st);
      const key = JSON.stringify(m);
      if (key === seen) return;
      const first = !seen;
      seen = key;
      setText(by, m.by);
      setClass(by, cls("ps-by", m.mine && "mine"));

      setText(mike.state, m.mike.num);
      mike.say(m.mike);
      const ids = m.mike.men.map((d) => d.id).join(",");
      if (ids !== men) {
        men = ids;
        const n = m.mike.men.length;
        mike.body.style.setProperty("--cols", String(n > 4 ? Math.ceil(n / 2) : Math.max(1, n)));
        clear(mike.body).append(
          ...m.mike.men.map((d) => press({ class: "ps-mike hud-num", "aria-label": `Point Mike ${d.num}`, text: d.num, onclick: (ev) => {
            if (ev.currentTarget.getAttribute("aria-pressed") === "true") return;
            cue("adjust");
            on.mike(d.id);
          } }))
        );
      }
      m.mike.men.forEach((d, i) => setAttr(mike.body.children[i], "aria-pressed", String(d.on)));

      slide.say(m.slide);
      m.slide.options.forEach((o, i) => setAttr(slideEls[i], "aria-pressed", String(o.on)));
      prot.say(m.protect);
      m.protect.options.forEach((o, i) => {
        setAttr(protEls[i], "aria-pressed", String(o.on));
        protEls[i].disabled = m.protect.off;
      });

      for (const [recs, list] of [[line.recs, m.calls], [cadence.recs, m.cadence]]) {
        recs.forEach((r, i) => {
          const c = (r.c = list[i]);
          setText(r.word, c.word ? `“${c.word}”` : "");
          r.word.hidden = !c.word;
          setText(r.note, c.note);
          setClass(r.el, cls("ps-call", `c-${c.id}`, c.off && "off", c.warn && "warn", c.spent && "spent"));
          setAttr(r.el, "aria-disabled", c.off ? "true" : null);
        });
      }
      // Most changes leave the drawer's height alone.
      if (!first && panel && (panel.el.classList.contains("scrolls") || panel.el.offsetHeight !== panel.natural)) {
        panel.natural = 0;
        dirty = true;
      }
    };
    update(s);
    return mount("drawer", el, { update });
  }

  function audibles(s, { name, pick, close }) {
    const m = audibleModel(s, name);
    const cache = new Map();
    const preview = (k) => {
      if (!cache.has(k)) cache.set(k, audiblePreview(s, k));
      return cache.get(k);
    };
    const cost = h("span", { class: "ps-cost hud-num", text: m.cost });
    const costNote = h("span", { class: "ps-cost-note", text: m.costNote });
    const costBox = h("span", { class: cls("ps-price", m.late && "warn") }, icon("clock"), cost, costNote);
    const el = h("div", { class: "fp-menu ps-panel ps-menu hud-panel", role: "dialog", "aria-label": "Audibles" });
    let rows = [];
    let at = -1;
    let focus = () => {};
    let thumbs = false;

    const build = () => {
      const size = PREVIEW[shape];
      const was = Math.max(0, at);
      // Phones give every row its own small diagram.
      thumbs = shape !== "wide";
      at = -1;
      const view = h("div", { class: "ps-view" });
      focus = (j, sound = false) => {
        if (j === at || !rows[j]) return;
        if (rows[at]) rows[at].classList.remove("at");
        at = j;
        if (thumbs) return;
        rows[j].classList.add("at");
        if (sound) cue("move");
        const d = preview(m.rows[j].concept);
        clear(view);
        if (d) view.append(renderDiagram(d, { w: size.w, h: size.h }));
      };
      rows = m.rows.map((r, j) => {
        const d = thumbs ? preview(r.concept) : null;
        return press(
          { class: cls("ps-aud", r.name.length > 12 && "long"), "aria-keyshortcuts": String(r.n), "aria-label": `${r.name}${r.code ? `, code ${r.code}` : ""}`, onclick: () => {
            cue("select");
            pick(r.i);
          }, onpointermove: (ev) => ev.pointerType === "mouse" && focus(j), onfocus: () => focus(j) },
          h("span", { class: "ps-n hud-num", text: String(r.n) }),
          h("span", { class: "ps-what" }, h("b", { text: r.name }), r.kind ? h("span", { class: "ps-kind", text: r.kind }) : null),
          r.code ? h("span", { class: "ps-code", text: r.code }) : null,
          d ? h("span", { class: "ps-thumb", "aria-hidden": "true" }, renderDiagram(d, { w: size.w, h: size.h, mini: true })) : null
        );
      });
      clear(el);
      // The rows come first in the page; the header is drawn above them.
      el.append(h("div", { class: "ps-auds" }, rows.length ? rows : h("p", { class: "ps-note", text: "No audibles for this play" })));
      if (!thumbs && rows.length) el.append(h("div", { class: "ps-preview", "aria-hidden": "true" }, view));
      el.append(h("header", { class: "ps-head" }, h("h2", { text: "Audible" }), costBox, thumbs ? null : h("span", { class: "ps-hint" }, kbd("↑", "↓"), "Preview"), closeBtn(close, "Esc")));
      focus(was);
    };
    build();

    // Up and down move the preview while the menu is open.
    const onKey = (ev) => {
      if (thumbs || !rows.length || app.paused || ev.ctrlKey || ev.metaKey || ev.altKey) return;
      const code = keyCode(ev);
      if (code !== "ArrowUp" && code !== "ArrowDown") return;
      const over = document.querySelector("[data-overlay]");
      if (over && !over.hidden) return;
      ev.preventDefault();
      ev.stopImmediatePropagation();
      if (!ev.repeat) focus((at + (code === "ArrowDown" ? 1 : rows.length - 1)) % rows.length, true);
    };
    window.addEventListener("keydown", onKey, true);
    const update = (st) => {
      const late = st.playClock < 3;
      if (late === costBox.classList.contains("warn")) return;
      setText(costNote, audibleModel(st, name).costNote);
      costBox.classList.toggle("warn", late);
    };
    return mount("audibles", el, { update, build, drop: () => window.removeEventListener("keydown", onKey, true) });
  }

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

  function put(el, box) {
    el.style.left = px(box.left);
    el.style.bottom = px(box.bottom);
    el.style.width = px(box.w);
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
    if (open && (key !== diagramKey || !diagram)) {
      diagramKey = key;
      diagram = deps.diagram ? deps.diagram(s) : playDiagram(s, null);
    }
    const input = { ...room, touch: !!app.touch, align: app.touch ? "right" : "center", card: open ? { expanded, facts: !!(diagram && diagram.facts.length) } : null, panel: null };
    if (panel) {
      const w = Math.min(room.w - room.inset.left - room.inset.right, PANEL[panel.kind][shape]);
      if (!panel.natural || panel.w !== w) {
        panel.w = w;
        panel.el.style.width = px(w);
        panel.el.style.maxHeight = "";
        panel.natural = panel.el.offsetHeight;
      }
      input.panel = { kind: panel.kind, h: panel.natural };
    }
    placed = arrange(input);
    if (panel && placed.panel) {
      put(panel.el, placed.panel);
      panel.el.style.maxHeight = px(placed.panel.maxH);
      panel.el.classList.toggle("scrolls", panel.natural > placed.panel.maxH);
    }
    const c = placed.card;
    paintCardBtn(!!c);
    if (!c) play.hidden = true;
    else {
      put(play, c);
      play.classList.toggle("wide", c.expanded);
      const want2 = `${key}|${c.dw}x${c.dh}|${c.expanded}|${c.side}|${hear}`;
      const call = `${s.concept}|${s.killed ? 1 : 0}|${s.audibled || ""}`;
      const fresh = !!called && call !== called;
      called = call;
      if (want2 !== look || !play.firstChild) {
        look = want2;
        const was = !play.hidden && play.firstChild ? play.firstChild.classList.contains("big") : null;
        const el = renderPlayCard(diagram, {
            onExpand: () => {
              cue(c.expanded ? "close" : "open");
              if (c.expanded) deps.card.hold(false);
              else if (panel && deps.card.expanded) deps.dismiss();
              deps.card.expand(!c.expanded);
              deps.sync();
            },
            onHear: hear ? deps.hear : null,
            expanded: c.expanded,
            side: c.side,
            w: c.dw,
            h: c.dh,
          });
        if (was !== null && was !== c.expanded) el.classList.add(c.expanded ? "grow" : "shrink");
        // A new play called at the line is marked on the card.
        if (fresh) el.classList.add("fresh");
        clear(play).append(el);
      }
      play.hidden = false;
    }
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

  return { show, update, tools, drawer, audibles, unmount, syncCard, invalidate, relayout };
}
