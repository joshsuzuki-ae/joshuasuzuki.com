// Small DOM helpers the pre-snap pieces share.
import { h, kbd } from "../../../js/ui/dom.js";
import { icon } from "./kit.js";

export const setText = (el, t) => {
  if (el.textContent !== t) el.textContent = t;
};
export const setAttr = (el, k, v) => {
  if (v === null || v === undefined || v === false) {
    if (el.hasAttribute(k)) el.removeAttribute(k);
  } else if (el.getAttribute(k) !== String(v)) el.setAttribute(k, String(v));
};
export const setClass = (el, c) => {
  if (el.className !== c) el.className = c;
};
export const cls = (...a) => a.filter(Boolean).join(" ");
export const px = (v) => `${Math.round(v)}px`;

// A press with the mouse leaves no focus behind, so a later Enter or Space
// stays the game's.
export const noFocus = (ev) => ev.preventDefault();
export const press = (props, ...kids) => h("button", { type: "button", onmousedown: noFocus, ...props }, ...kids);

export function closeBtn(onClose, key) {
  return press({ class: "ps-x", "aria-label": "Close", title: `Close (${key})`, onclick: onClose }, kbd(key), icon("close"));
}

export function put(el, box) {
  el.style.left = px(box.left);
  el.style.bottom = px(box.bottom);
  el.style.width = px(box.w);
}
