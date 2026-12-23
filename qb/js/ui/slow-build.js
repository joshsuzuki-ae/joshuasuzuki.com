import { h } from "./dom.js";

export const SLOW_BUILD_MS = 10000;

// The build should be here by now. It still may be (the sheet goes when it
// lands), but he isn't held to it.
export function slowBuildSheet({ tv, text, onTryAgain, onMenu, onClose = onMenu }) {
  const again = h("button", { class: "tv-slow-primary", type: "button", onclick: onTryAgain }, "Try again");
  const sheet = tv.sheet(
    "Taking a while",
    onClose,
    h("p", { class: "tv-slow-copy", text: `${text} It starts by itself when ready. Try again, or go back to the menu.` }),
    h("div", { class: "tv-slow-actions" }, again, h("button", { type: "button", onclick: onMenu }, "Menu"))
  );
  return { sheet, again };
}
