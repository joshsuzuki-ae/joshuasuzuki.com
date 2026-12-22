import { h } from "./dom.js";

export const SLOW_BUILD_MS = 10000;

export const loadingRow = (text) => h("div", { class: "loading" }, h("span", { class: "spinner" }), text);

// The build should be here by now. It still may be (the sheet goes when it lands), but he isn't held to it.
export function slowBuildModal({ text, onTryAgain, onMenu }) {
  const again = h("button", { class: "btn primary", type: "button", onclick: onTryAgain }, "Try again");
  const menu = h("button", { class: "btn", type: "button", onclick: onMenu }, "Menu");
  const node = h(
    "div",
    { class: "modal ask-modal slow-modal" },
    h("h1", { text: "Taking a while" }),
    h("p", { class: "lede", text: "It starts by itself when it's ready. If it doesn't, try again, or play something else from the Menu." }),
    loadingRow(text),
    h("div", { class: "cta" }, again, menu)
  );
  return { node, again };
}
