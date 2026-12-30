// A flagged screen on the result slab and the lower third.
import { h } from "../../../js/ui/dom.js";
import { icon } from "./kit.js";

export const flagMark = () => h("span", { class: "rs-flag-mark", "aria-hidden": "true" }, icon("flag"));

// The slab's lines for an accepted flag: what came back, why, and the coaching.
export function flagLines(f) {
  return [
    h("span", { class: "rs-flag-back" }, h("b", { text: f.foul }), " ", h("span", { text: [f.back, f.after].filter(Boolean).join(" ") })),
    " ",
    h("span", { class: "rs-flag-why", text: f.why }),
    " ",
    h("span", { class: "rs-flag-coach" }, h("i", { "aria-hidden": "true" }), f.coach),
  ];
}

// The lower third's lines under its headline.
export function lowerLines(f) {
  return h("span", { class: "rs-l-flag", dataset: { flag: f.outcome } }, f.head ? h("b", { text: f.head }) : null, ...f.lines.map((t, i) => h("span", { class: f.head && i === f.lines.length - 1 ? "coach" : "", text: t })));
}
