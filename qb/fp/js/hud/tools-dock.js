// The Situation tools as buttons in the dock.
import { setAttr } from "./presnap-kit.js";
import { h } from "../../../js/ui/dom.js";
import { situationTools } from "./tools-model.js";

const TOOL_RUN = {
  next: (c) => c.nextSnap(),
  pat: (c) => c.chooseTry("pat"),
  two: (c) => c.chooseTry("two"),
  onside: (c) => c.advancePossessionStep({ onside: true }),
  kickoff: (c) => c.advancePossessionStep({ onside: false }),
  timeout: (c) => c.callOffenseTimeout(),
  spike: (c) => c.doSpike(),
  kneel: (c) => c.doKneel(),
  fg: (c) => c.doFieldGoal(),
  punt: (c) => c.doPunt(),
  tempo: (c) => c.toggleTempo(),
};

export const TOOLS_NAME = "Clock and special teams";

// A detail too long for a narrow button.
export const toolClass = (t) => ((t.sub || "").length > 12 ? "tl-long" : "");

// The tools as dock items.
export function dockTools(ctrl, opts) {
  return situationTools(ctrl.availableActions(), opts).map((t) => ({ ...t, id: `sit-${t.id}`, keys: t.key ? [t.key] : [], run: () => TOOL_RUN[t.id](ctrl), sit: t.id, cls: t.group === "tool" ? toolClass(t) : "" }));
}

// Timeout pips and anything else only a tool's button carries.
export function paintTool(rec, it) {
  if (it.pips !== undefined && it.pips !== rec.pips) {
    rec.pips = it.pips;
    if (!rec.pipEl) rec.el.prepend((rec.pipEl = h("span", { class: "ps-pips", "aria-hidden": "true" }, h("i"), h("i"), h("i"))));
    [...rec.pipEl.children].forEach((p, i) => p.classList.toggle("on", i < it.pips));
  }
  if (it.sit === "tempo") setAttr(rec.el, "aria-pressed", String(!!it.on));
}

// The strip the clock tools stand in.
export const toolStrip = (els) => h("div", { class: "ps-tools", "data-n": String(Math.min(els.length, 6)), role: "group", "aria-label": TOOLS_NAME }, els);

// Called after every refresh of a dock that carries tools or choices.
// bar: the `.ps-bar`; at: { mode, shape, main, extra, touch }.
export function paintTools(bar, at) {}
