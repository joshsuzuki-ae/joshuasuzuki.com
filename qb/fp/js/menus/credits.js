// The credits screen.
import { h, frame, scroller, scrollKeys } from "./kit.js";
import { extraCredits } from "./settings.js";
import { creditRow } from "./model.js";

// (The full notice is in fonts/menus/CREDITS.md.)
const FONT_CREDIT = "Type: Barlow and Barlow Condensed by Jeremy Tribby, SIL Open Font License 1.1.";

export function creditsScreen({ lines, back, kicker, name, about }) {
  const rows = [...lines, FONT_CREDIT, ...extraCredits()].map(creditRow);
  const inner = h(
    "div",
    { class: "qm-credits-in" },
    h("div", { class: "qm-credits-lead" }, h("p", { class: "qm-credits-name", text: name }), h("p", { class: "qm-credits-sub", text: "First Person" }), h("p", { class: "qm-prose", text: about })),
    h("dl", { class: "qm-credit-list" }, rows.map((r) => h("div", {}, h("dt", { text: r.head || "Credit" }), h("dd", { text: r.text }))))
  );
  const box = scroller("qm-credits-scroll", inner);
  box.tabIndex = 0;
  box.setAttribute("role", "region");
  box.setAttribute("aria-label", "Credits list");
  const { el } = frame({ id: "credits", title: "Credits", kicker, back, keys: [[["↑", "↓"], "Scroll"], ["Esc", "Back"]] }, box);
  const scroll = scrollKeys(box);
  return { id: "credits", el, still: true, first: () => box, keys: (ev, code, focus) => (focus && focus !== box ? false : scroll(ev, code)) };
}
