// The Situation tools on the result bar.
import { show } from "./result-kit.js";
import { h, clear } from "../../../js/ui/dom.js";
import { toolOf } from "./tools-result-model.js";

// A Situation's button, reworded in place as a name over its detail.
function dress(b) {
  const first = b.firstChild;
  if (!first || first.nodeType !== 3) return "";
  const label = first.textContent;
  const t = toolOf(label);
  if (!t.detail && t.name === label) return t.group;
  b.setAttribute("aria-label", label);
  first.replaceWith(h("span", { class: "rs-tool-text" }, h("span", { text: t.name }), t.detail ? h("small", { class: t.tone, text: t.detail }) : null));
  return t.group;
}

const GROUP = { clock: "Clock", kick: "Kick" };
function dressTools(el) {
  if (!el.classList.contains("sit-tools")) return dress(el), el;
  const groups = new Map();
  for (const b of [...el.children]) {
    const g = dress(b);
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(b);
  }
  clear(el).append(...[...groups].map(([g, list]) => h("div", { class: "rs-tool-group", role: "group", "aria-label": GROUP[g] || "Options" }, GROUP[g] ? h("span", { class: "hud-label", "aria-hidden": "true", text: GROUP[g] }) : null, list)));
  return el;
}

// The line under "Next snap". next: { label, sub, quiet, runoff, done }.
export const nextSubOf = (next) => next.sub;

// The row of a drive's own tools on the result bar. host.drive() is the
// Situation controller (availableActions() and the calls in tools-dock.js).
export function createTools({ actions, top, next, host }) {
  const tools = h("div", { class: "rs-tools", hidden: true });
  let toolsKey = "";

  function reset() {
    toolsKey = null;
    clear(tools);
    for (const old of actions.querySelectorAll(".rs-hold")) old.remove();
  }

  function render(v) {
    const root = top.parentNode;
    // A drive's one way on takes the primary action's place; a choice of two
    // gets a row of its own under the result.
    const list = v.tools || [];
    const key = list.map((el) => el.outerHTML).join("");
    if (key !== toolsKey) {
      toolsKey = key;
      for (const old of actions.querySelectorAll(".rs-hold")) old.remove();
      clear(tools);
      const choice = !v.next && list.length > 1;
      tools.classList.toggle("rs-choice", choice);
      root.classList.toggle("choosing", choice);
      if (choice) top.after(tools);
      else root.append(tools);
      list.forEach(dressTools);
      tools.classList.toggle("crowded", !choice && list.reduce((n, el) => n + (el.classList.contains("sit-tools") ? el.querySelectorAll("button").length : 1), 0) > 4);
      if (!v.next && list.length === 1) {
        list[0].classList.add("rs-hold");
        actions.append(list[0]);
      } else tools.append(...list);
    }
    show(tools, tools.childElementCount > 0);
  }
  return { el: tools, reset, render };
}
