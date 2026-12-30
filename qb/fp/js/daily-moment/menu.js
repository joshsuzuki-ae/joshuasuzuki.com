// A Daily snap's moment in the pause menu and on the final screen. Each
// helper leaves a snap without a moment exactly as it was.
import { h } from "../../../js/ui/dom.js";
import { momentLabel, MOMENT_SEP } from "../../../js/ui/daily-moment.js";

// The eyebrow over the current snap, with the moment after it.
export function momentEyebrow(el, sc) {
  const label = momentLabel(sc);
  if (!label) return el;
  el.append(h("span", { class: "dm-sep", text: MOMENT_SEP }), h("span", { class: "dm-name", text: label }));
  return el;
}

// The moment as a line of its own in a list of snaps.
export function momentLine(snap) {
  const label = momentLabel(snap);
  return label ? h("small", { class: "dm-line", text: label }) : null;
}

// The same on a row of the final screen.
export function momentTag(snap) {
  const label = momentLabel(snap);
  return label ? h("span", { class: "dm-tag", text: label }) : null;
}

// What a final screen's card carries of its snap's moment.
export { keptMoment as momentCard } from "../../../js/ui/daily-moment.js";
