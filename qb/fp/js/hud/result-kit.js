// Small DOM helpers the result pieces share.
import { h } from "../../../js/ui/dom.js";

export const setText = (el, t) => {
  if (el.textContent !== t) el.textContent = t;
};
export const setAttr = (el, k, v) => {
  if (el.getAttribute(k) !== v) el.setAttribute(k, v);
};
export const show = (el, on) => {
  if (el.hidden === !!on) el.hidden = !on;
};

export function button(cls, props, ...kids) {
  return h("button", { class: `hud-btn ${cls}`, type: "button", ...props }, ...kids);
}

export const chip = (text, tone = "") => h("span", { class: `rs-chip${tone ? ` ${tone}` : ""}`, text });

export const stats = (list) =>
  list && list.length
    ? h(
        "dl",
        { class: "rs-stats" },
        list.map((x) => h("div", { class: `rs-stat${x.tone ? ` ${x.tone}` : ""}` }, h("dt", { text: x.label }), h("dd", { class: "hud-num", text: x.value })))
      )
    : null;

export const notes = (list) => (list && list.length ? h("ul", { class: "rs-notes" }, list.map((n) => h("li", { text: n }))) : null);
