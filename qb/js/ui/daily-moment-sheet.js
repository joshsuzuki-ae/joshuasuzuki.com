// A Daily snap's moment at the head of QB1's huddle sheet. Styled through
// the style object, since the sheet's own stylesheets stay as they are.
import { h } from "./dom.js";
import { momentLabel } from "./daily-moment.js";

const LOOK = {
  display: "inline-block",
  margin: "0 0 8px",
  padding: "4px 8px 3px",
  background: "var(--qb-raised-2, rgba(255, 255, 255, 0.12))",
  boxShadow: "inset 3px 0 0 var(--qb-label, var(--accent))",
  color: "var(--text, #f5f6f7)",
  font: '700 14px / 1.1 var(--qb-face, "Arial Narrow", sans-serif)',
  letterSpacing: "0.08em",
  textTransform: "uppercase",
};

export function momentSheetTag(app) {
  const label = app.game && app.game.mode === "daily" ? momentLabel(app.scenario) : "";
  return label ? h("div", { class: "sheet-moment", style: LOOK, text: label }) : null;
}
