// What the sideline card holds between possessions.
import { h } from "../../../js/ui/dom.js";

// `view` is app.sideline: { kind, tag, lines, board }.
export function cardParts(view, app) {
  return [
    h("span", { class: "sit-sl-tag", text: view.tag }),
    ...(view.lines || []).filter(Boolean).map((line) => h("p", { text: line })),
  ];
}
