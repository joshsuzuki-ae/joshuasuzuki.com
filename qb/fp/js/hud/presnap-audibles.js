// The audible menu. host: { app, deps, mount, resized(), relayout(), shape }.
// mount(kind, el, { update, build, drop, width(shape, room), fit(out, input), placed(box, room) }).
import { setText, cls, press, closeBtn } from "./presnap-kit.js";
import { h, kbd, clear } from "../../../js/ui/dom.js";
import { cue, icon } from "./kit.js";
import { keyCode } from "../controls/keys.js";
import { renderDiagram } from "../play-card.js";
import { PREVIEW, audibleModel, audiblePreview } from "./presnap-audibles-model.js";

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
  const costBox = h("span", { class: cls("ps-price", m.late && "warn") }, icon("clock"), cost, costNote);
  const el = h("div", { class: "fp-menu ps-panel ps-menu hud-panel", role: "dialog", "aria-label": "Audibles" });
  let rows = [];
  let at = -1;
  let focus = () => {};
  let thumbs = false;

  const build = () => {
    const size = PREVIEW[host.shape];
    const was = Math.max(0, at);
    // Phones give every row its own small diagram.
    thumbs = host.shape !== "wide";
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
  return host.mount("audibles", el, { update, build, drop: () => window.removeEventListener("keydown", onKey, true) });
}
