// Finds the Situation tools on screen and reads what they say, so a tip
// names and rings the button the player actually sees. Only reads the DOM.

// The game's own keys and names, for when no button can be read.
export const TOOLS = Object.freeze({
  timeout: { key: "O", label: "Timeout", words: /^time ?out/i },
  spike: { key: "X", label: "Spike", words: /^spike/i },
  kneel: { key: "N", label: "Kneel", words: /^kneel/i },
  fg: { key: "G", label: "Field goal", words: /\b(fg|field goal)\b/i },
  punt: { key: "U", label: "Punt", words: /^punt/i },
  tempo: { key: "T", label: "Tempo", words: /^(tempo|hurry|no.huddle)/i },
  pat: { key: "1", label: "Kick extra point", words: /\b(pat|extra point)\b/i },
  two: { key: "2", label: "Go for 2", words: /\b(for (2|two)|two.point|2.pt)\b/i },
});

const HOOKS = ["data-tool", "data-sit", "data-sit-tool", "data-sit-act", "data-action"];
const GROUPS = ".sit-tools, .ps-tools, .rs-tools, [role='group'][aria-label='Clock and special teams']";
const SCOPES = "[data-all22], [data-actions]";
const LONGEST = 22;

const tidy = (t) => String(t || "").replace(/\s+/g, " ").trim();
const shown = (el) => !!el && !el.hidden && !el.closest("[hidden]") && !el.closest(".fp-guide") && (!el.getClientRects || el.getClientRects().length > 0);
const quote = (v) => `"${String(v).replace(/["\\]/g, "\\$&")}"`;

function keyOf(el) {
  const k = el.querySelector("kbd");
  const key = tidy(el.getAttribute("aria-keyshortcuts") || (k && k.textContent));
  return /^[a-z0-9]$/i.test(key) ? key.toUpperCase() : "";
}

// The button's name without its detail ("3 left", "83%") or its key.
export function nameIn(text) {
  return tidy(String(text || "").split(/ · |, |: | \(/)[0]);
}

function labelOf(el) {
  const named = el.querySelector(".ps-label, [data-label], .rs-tool-text > span");
  if (named && tidy(named.textContent)) return nameIn(named.textContent);
  for (const n of el.childNodes) if (n.nodeType === 3 && tidy(n.textContent)) return nameIn(n.textContent);
  const aria = el.getAttribute("aria-label");
  if (aria) return nameIn(aria);
  let t = "";
  for (const n of el.childNodes) if (n.nodeType === 1 && !n.matches("kbd, svg, small, [aria-hidden='true']")) t += ` ${n.textContent}`;
  return nameIn(t);
}

function hooked(stage, id) {
  const sels = [`[data-act="sit-${id}"]`, ...HOOKS.map((a) => `[${a}="${id}"]`), `[data-act="${id}"]`];
  for (const sel of sels) {
    const el = [...stage.querySelectorAll(`button${sel}`)].find(shown);
    if (el) return { el, sel: `button${sel}` };
  }
  return null;
}

// A selector for a button that carries no hook of its own.
function pathTo(el, stage) {
  const scope = el.closest("[data-all22]") ? "[data-all22] " : el.closest("[data-actions]") ? "[data-actions] " : "";
  const group = el.closest(".sit-tools") ? ".sit-tools " : el.closest(".rs-tools") ? ".rs-tools " : "";
  const aria = el.getAttribute("aria-label");
  if (aria) return `${scope}${group}button[aria-label=${quote(aria)}]`;
  const parts = [];
  for (let e = el; e && e !== stage && e.parentElement; e = e.parentElement) {
    if (e.matches(SCOPES)) {
      parts.unshift(e.matches("[data-all22]") ? "[data-all22]" : "[data-actions]");
      return parts.join(" > ");
    }
    parts.unshift(`:nth-child(${[...e.parentElement.children].indexOf(e) + 1})`);
  }
  return null;
}

// { id: { key, label, point } } for each tool on screen, or null where
// there is no screen to read.
export function readTools(stage, ids = Object.keys(TOOLS)) {
  if (!stage || !stage.querySelectorAll) return null;
  const out = {};
  let loose = null;
  const candidates = () => {
    if (loose) return loose;
    const all = [...stage.querySelectorAll(SCOPES)].filter(shown).flatMap((s) => [...s.querySelectorAll("button")]).filter(shown);
    // Buttons that name some other action are never taken for a tool.
    loose = all.filter((b) => !b.hasAttribute("data-act") && !b.hasAttribute("data-tool") && !b.matches(".rs-next, [data-breakdown-btn]"));
    return loose;
  };
  for (const id of ids) {
    const tool = TOOLS[id];
    let hit = hooked(stage, id);
    if (!hit) {
      const list = candidates();
      const el = list.find((b) => b.closest(GROUPS) && keyOf(b) === tool.key) || list.find((b) => tool.words.test(labelOf(b)) && (b.closest(GROUPS) || keyOf(b) === tool.key));
      if (el) hit = { el, sel: pathTo(el, stage) };
    }
    if (!hit || hit.el.disabled) continue;
    const label = labelOf(hit.el);
    out[id] = {
      key: keyOf(hit.el) || tool.key,
      label: label && label.length <= LONGEST ? label : tool.label,
      point: hit.sel ? { sel: hit.sel } : { text: label || tool.label },
    };
  }
  return out;
}
