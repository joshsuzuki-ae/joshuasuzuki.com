// The audible menu. host: { app, deps, mount, resized(), relayout(), shape }.
// mount(kind, el, { update, build, drop, width(shape, room), fit(out, input), placed(box, room) }).
import { setText, cls, press, closeBtn } from "./presnap-kit.js";
import { h, kbd, clear } from "../../../js/ui/dom.js";
import { cue, icon } from "./kit.js";
import { keyCode, ownsEnter } from "../controls/keys.js";
import { renderDiagram } from "../play-card.js";
import { AUDIBLES_W, PREVIEW, PREVIEW_TOUCH, audibleModel, audiblePreview, audibleKey, nameFit } from "./presnap-audibles-model.js";

const arrowKey = (dir) => h("kbd", { class: "ps-arrow", "aria-hidden": "true" }, icon(dir));
const hint = (keys, word, more) => h("span", { class: cls("ps-key", more) }, h("span", { class: "ps-caps" }, keys), h("span", { class: "ps-key-t", text: word }));

// The rest of a held Enter that picked an audible stays out of the game.
function holdBack(win) {
  const done = () => {
    win.removeEventListener("keydown", again, true);
    win.removeEventListener("keyup", up, true);
    win.removeEventListener("blur", done);
  };
  const again = (ev) => {
    if (keyCode(ev) !== "Enter") return;
    if (!ev.repeat) return done();
    ev.preventDefault();
    ev.stopImmediatePropagation();
  };
  const up = (ev) => {
    if (keyCode(ev) === "Enter") done();
  };
  win.addEventListener("keydown", again, true);
  win.addEventListener("keyup", up, true);
  win.addEventListener("blur", done);
}

export function createAudibles(host, s, { name, pick, close }) {
  const { app } = host;
  const m = audibleModel(s, name);
  const cache = new Map();
  const preview = (k) => {
    if (!cache.has(k)) cache.set(k, audiblePreview(s, k));
    return cache.get(k);
  };
  const cost = h("span", { class: "ps-cost hud-num", text: m.cost });
  const costNote = h("span", { class: "ps-cost-note", text: m.costNote });
  const costBrief = h("span", { class: "ps-cost-brief", text: m.costBrief });
  const costBox = h("span", { class: cls("ps-price", m.late && "warn") }, icon("clock"), cost, costNote, costBrief);
  const el = h("div", { class: cls("fp-menu ps-panel ps-menu hud-panel", !m.rows.length && "empty"), role: "dialog", "aria-label": "Audibles" });
  let rows = [];
  let at = -1;
  let focus = () => {};
  let thumbs = false;
  let less = 0;
  const fitOf = (r, shape) => {
    const touch = !!app.touch;
    return nameFit(r, shape, { touch, less: less + (shape === "wide" && touch ? PREVIEW_TOUCH.w - PREVIEW.wide.w : 0) });
  };

  const choose = (j) => {
    cue("select");
    pick(m.rows[j].i);
  };

  const build = () => {
    const shape = host.shape;
    const touch = !!app.touch;
    const size = shape === "wide" && touch ? PREVIEW_TOUCH : PREVIEW[shape];
    const was = Math.max(0, at);
    // Phones give every row its own small diagram.
    thumbs = shape !== "wide";
    at = -1;
    const view = h("div", { class: "ps-view" });
    focus = (j, sound = false) => {
      if (j === at || !rows[j]) return;
      if (rows[at]) rows[at].classList.remove("at");
      at = j;
      rows[j].classList.add("at");
      if (sound) cue("move");
      if (thumbs) return;
      const d = preview(m.rows[j].concept);
      clear(view);
      if (d) view.append(renderDiagram(d, { w: size.w, h: size.h }));
    };
    rows = m.rows.map((r, j) => {
      const d = thumbs ? preview(r.concept) : null;
      return press(
        { class: cls("ps-aud", fitOf(r, shape)), "aria-keyshortcuts": String(r.n), "aria-label": `${r.name}${r.code ? `, code ${r.code}` : ""}`, onclick: () => choose(j), onpointermove: (ev) => ev.pointerType === "mouse" && focus(j), onfocus: () => focus(j) },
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
    const hints = !thumbs && rows.length ? h("span", { class: "ps-hint", "aria-hidden": "true" }, hint([arrowKey("up"), arrowKey("down")], "Preview", "k-move"), hint(kbd("Enter"), "Pick", "k-pick")) : null;
    el.append(h("header", { class: "ps-head" }, h("h2", { text: "Audible" }), costBox, hints, closeBtn(close, "Esc")));
    focus(was);
  };
  build();

  // Up and down move the highlight while the menu is open; Enter picks it.
  const onKey = (ev) => {
    if (!rows.length || app.paused || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    const act = audibleKey(keyCode(ev), at, rows.length);
    if (!act) return;
    const over = document.querySelector("[data-overlay]");
    if ((over && !over.hidden) || el.closest("[inert]")) return;
    // A control reached with the keyboard, other than a row, keeps its Enter.
    if (act.pick && ownsEnter(ev.target) && !rows.includes(ev.target)) return;
    if (thumbs && app.touch) return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    if (ev.repeat) return;
    if (act.pick) {
      holdBack(window);
      choose(act.at);
    } else focus(act.at, true);
  };
  window.addEventListener("keydown", onKey, true);
  const update = (st) => {
    const late = st.playClock < 3;
    if (late === costBox.classList.contains("warn")) return;
    const now = audibleModel(st, name);
    setText(costNote, now.costNote);
    setText(costBrief, now.costBrief);
    costBox.classList.toggle("warn", late);
    host.resized();
  };
  // On a screen narrower than the menu, names are set to the width it gets.
  const width = (shape, room) => {
    const full = shape === "narrow" ? 366 : AUDIBLES_W[shape];
    const got = Math.min(AUDIBLES_W[shape], room.w - room.inset.left - room.inset.right);
    const now = Math.max(0, Math.round(full - got));
    if (now !== less) {
      less = now;
      rows.forEach((row, j) => (row.className = cls("ps-aud", fitOf(m.rows[j], shape), j === at && "at")));
    }
    return AUDIBLES_W[shape];
  };
  return host.mount("audibles", el, { update, build, width, drop: () => window.removeEventListener("keydown", onKey, true) });
}
