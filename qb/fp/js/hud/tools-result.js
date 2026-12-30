// The Situation tools on the result bar, dressed as the dock dresses them.
import { show } from "./result-kit.js";
import { cls } from "./presnap-kit.js";
import { h, clear } from "../../../js/ui/dom.js";
import { paintTool, toolClass, TOOLS_NAME } from "./tools-dock.js";
import { kneelGivesAway } from "./tools-model.js";
import { resultTools, nextRunoffText } from "./tools-result-model.js";

const labelOf = (b) => (b.firstChild && b.firstChild.nodeType === 3 ? b.firstChild.textContent : "");
const keyOf = (b) => {
  const k = b.querySelector("kbd");
  return k ? k.textContent : null;
};

// The game's own button stays, with its action and its key.
function fill(b, t) {
  b.setAttribute("aria-label", t.sub ? `${t.label}, ${t.sub}` : t.label);
  const key = keyOf(b);
  if (key) b.setAttribute("aria-keyshortcuts", key);
  if (t.id) b.setAttribute("data-tool", t.id);
  if (t.title) b.setAttribute("title", t.title);
  const sub = t.sub ? h("span", { class: "ps-sub hud-num", "aria-hidden": "true", text: t.sub }) : null;
  b.firstChild.replaceWith(h("span", { class: "ps-text" }, h("span", { class: "ps-label", text: t.label }), sub));
}

// A choice that moves the game on keeps the look of the bar's actions.
function dressChoice(b, t) {
  if (!labelOf(b)) return;
  if (!t.sub && t.label === labelOf(b)) {
    if (t.id) b.setAttribute("data-tool", t.id);
    return;
  }
  fill(b, t);
  b.classList.add("rs-pick");
}

function dressTool(b, t) {
  if (!labelOf(b)) return;
  fill(b, t);
  const primary = b.classList.contains("primary");
  b.className = cls("ps-btn tool rs-tool", primary && "primary", t.on && "on", t.tone && `t-${t.tone}`, t.sub && "two", toolClass(t));
  paintTool({ el: b }, { ...t, sit: t.id });
}

function dressTools(el, info, phase) {
  const list = [...el.children];
  const pairs = resultTools(list.map(labelOf), info, phase);
  for (const { at, tool } of pairs) dressTool(list[at], tool);
  el.setAttribute("data-n", String(Math.min(list.length, 6)));
  el.setAttribute("role", "group");
  el.setAttribute("aria-label", TOOLS_NAME);
  clear(el).append(...pairs.map((p) => list[p.at]));
}

// The line under "Next snap". next: { label, sub, quiet, runoff, done }.
export const nextSubOf = (next) => nextRunoffText(next);

// The row of a drive's own tools on the result bar. host.drive() is the
// Situation controller (availableActions() and the calls in tools-dock.js).
export function createTools({ actions, top, next, host }) {
  const tools = h("div", { class: "rs-tools", hidden: true });
  let toolsKey = "";

  const read = () => {
    const drive = host && host.drive ? host.drive() : null;
    return drive && drive.availableActions ? drive.availableActions() : null;
  };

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
    const raw = list.map((el) => el.outerHTML).join("");
    // The game's labels don't tell a quarter's end from plain seconds, or a
    // kneel that gives the ball away.
    const info = list.length ? read() : null;
    const key = info ? `${raw}|${JSON.stringify([info.spikeRunoff, info.kickRunoff, kneelGivesAway(info.series)])}` : raw;
    if (key !== toolsKey) {
      toolsKey = key;
      const phase = (v.s && v.s.phase) || "dead";
      for (const old of actions.querySelectorAll(".rs-hold")) old.remove();
      clear(tools);
      const choice = !v.next && list.length > 1;
      tools.classList.toggle("rs-choice", choice);
      root.classList.toggle("choosing", choice);
      if (choice) top.after(tools);
      else root.append(tools);
      const loose = list.filter((el) => !el.classList.contains("sit-tools"));
      for (const el of list) if (el.classList.contains("sit-tools")) dressTools(el, info, phase);
      const picks = resultTools(loose.map(labelOf), info, phase).map(({ at, tool }) => {
        dressChoice(loose[at], tool);
        return loose[at];
      });
      const shown = loose.length === list.length ? picks : list;
      if (!v.next && list.length === 1) {
        list[0].classList.add("rs-hold");
        actions.append(list[0]);
      } else tools.append(...shown);
    }
    show(tools, tools.childElementCount > 0);
  }
  return { el: tools, reset, render };
}
