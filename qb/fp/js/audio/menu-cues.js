// Which interface sound a control in a menu gets when nobody named one.
import { hudCue } from "./hud-cues.js";
import { isCue } from "./synth.js";
import { gather, noteAsked, turnBook } from "./interface-turns.js";
import { wireMenus } from "./interface-menus.js";

const CONTROL = 'button, a[href], summary, input[type="radio"], input[type="checkbox"], [role="button"], [role="tab"], [role="switch"], [role="checkbox"], [role="radio"], [role="menuitem"], [role="option"], [role="link"]';
const SCOPE = "[data-overlay], .fp-lost";

const START = /^(play|play again|play it again|resume|start|start over|restart|continue|kick ?off|today's five|try again)\b/i;
const BACK = /^(back|cancel|done|close|menu|main menu|exit|quit|leave|not now)\b/i;
const OPEN = /^(settings|controls|options|how to play|help)\b/i;

// `c` describes a control: { tag, type, role, cls, text, value, checked, inTabs }.
export function guessCue(c) {
  const cls = ` ${c.cls || ""} `;
  const text = String(c.text || "").trim();
  const has = (name) => cls.includes(` ${name} `);
  if (c.role === "tab" || c.inTabs) return "tab";
  if (c.tag === "SUMMARY") return c.open ? "close" : "open";
  if (c.type === "checkbox" || c.role === "switch" || c.role === "checkbox") return c.checked ? "toggleOn" : "toggleOff";
  if (c.type === "radio" || c.role === "radio") {
    const v = String(c.value || "").toLowerCase();
    return v === "on" ? "toggleOn" : v === "off" ? "toggleOff" : "select";
  }
  if (/^sound (on|off)$/i.test(text)) return /off$/i.test(text) ? "toggleOn" : "toggleOff";
  if (has("tv-lead") || has("tv-act") || has("primary") || has("tv-slow-primary")) return "start";
  if (has("tv-back") || has("tv-done")) return "back";
  if (has("tv-row")) return c.current ? "select" : "move";
  if (START.test(text)) return "start";
  if (BACK.test(text)) return "back";
  if (OPEN.test(text)) return "open";
  return "select";
}

function describe(el) {
  const attr = (n) => el.getAttribute(n);
  const role = attr("role");
  const label = el.tagName === "INPUT" && el.labels && el.labels[0] ? el.labels[0].textContent : el.textContent;
  // A checkbox is already flipped when its click arrives; an ARIA switch is not.
  const checked = el.tagName === "INPUT" ? el.checked : attr("aria-checked") !== "true";
  return {
    tag: el.tagName,
    type: el.type,
    role,
    cls: typeof el.className === "string" ? el.className : "",
    text: attr("aria-label") || label,
    value: el.value || attr("data-value"),
    checked,
    open: el.tagName === "SUMMARY" && !!el.parentElement && el.parentElement.open,
    current: attr("aria-current") === "true",
    inTabs: !!el.closest('.tv-tabs, [role="tablist"]'),
  };
}

export function wireMenuCues({ api, inner, overlay, win = window, doc = document, game = null }) {
  const book = turnBook(inner);
  const menus = wireMenus({ api, inner, book, overlay, win, doc, game });
  const hold = gather(
    () => null,
    (asked) => {
      const one = book.hud(asked);
      if (one) api.cue(one);
    }
  );
  win.addEventListener(
    "fp-audio-cue",
    (ev) => {
      const name = ev.detail && ev.detail.cue;
      if (!isCue(name)) return false;
      if (menus.take(name)) return true;
      noteAsked(book, name);
      if (!overlay.hidden) return api.cue(name);
      const mine = hudCue(name, ev, game);
      if (!mine) return mine;
      // Notices keep their own voice.
      if (!book.hud || mine === "notify") return api.cue(mine);
      hold(mine);
      return true;
    },
    true
  );

  doc.addEventListener(
    "click",
    (ev) => {
      const t = ev.target;
      if (!t || !t.closest) return;
      const named = t.closest("[data-audio-cue]");
      const el = t.closest(CONTROL);
      if (named) {
        const name = named.getAttribute("data-audio-cue");
        if (name === "none") return;
        // A label passes its click on to its input.
        const label = t.closest("label");
        if (!el && label && label.control) return;
        api.cue(name);
        return;
      }
      if (!el) {
        // A press beside an open sheet puts it away.
        if (t.matches && t.matches(".tv") && overlay.contains(t) && t.querySelector(".tv-sheet")) inner.auto("close");
        return;
      }
      if (!el.closest(SCOPE) || el.disabled || el.getAttribute("aria-disabled") === "true") return;
      if (el.tagName === "INPUT" && el.type === "radio") return; // heard on change
      inner.auto(guessCue(describe(el)));
    },
    true
  );

  doc.addEventListener(
    "change",
    (ev) => {
      const el = ev.target;
      if (!el || !el.closest || !el.closest(SCOPE) || el.closest("[data-audio-cue]")) return;
      if (el.tagName === "SELECT") inner.auto("select");
      else if (el.type === "radio") inner.auto(guessCue(describe(el)));
    },
    true
  );

  doc.addEventListener(
    "input",
    (ev) => {
      const el = ev.target;
      if (!el || el.type !== "range" || el.closest("[data-audio-cue]")) return;
      if (el.hasAttribute("data-all22-range")) inner.auto("scrub");
      else if (el.closest(SCOPE)) inner.auto("adjust");
    },
    true
  );

  // Keys: moving the focus, and the shortcuts that act without a click.
  let keyAt = -1e9;
  let key = "";
  const shape = () => (overlay.hidden ? "closed" : `${overlay.firstElementChild ? overlay.firstElementChild.className : ""}|${overlay.querySelectorAll('[role="dialog"]').length}`);
  win.addEventListener(
    "keydown",
    (ev) => {
      if (ev.ctrlKey || ev.metaKey || ev.altKey || overlay.hidden) return;
      key = ev.key;
      keyAt = performance.now();
      const t = ev.target;
      if (ev.repeat || (key !== "Escape" && t && t.closest && t.closest("[data-audio-cue]"))) return;
      const onControl = t && t.closest && overlay.contains(t) && t.closest(CONTROL);
      const go = (key === "Enter" || key === " ") && (!onControl || onControl.matches('.tv-row[aria-current="true"]'));
      const esc = key === "Escape";
      if (!go && !esc) return;
      if (go && t && (t.tagName === "SELECT" || t.tagName === "INPUT")) return;
      const before = shape();
      const first = overlay.firstElementChild;
      setTimeout(() => {
        if (shape() === before && overlay.firstElementChild === first) return;
        inner.auto(esc ? (overlay.hidden ? "close" : "back") : "start", 2);
      }, 0);
    },
    true
  );
  doc.addEventListener(
    "focusin",
    (ev) => {
      const el = ev.target;
      if (performance.now() - keyAt > 120 || !/^(Tab|Arrow|Home|End|Page)/.test(key)) return;
      if (!el || !el.closest || !el.closest(SCOPE) || !el.matches(`${CONTROL}, select, input`)) return;
      if (el.closest('[data-audio-cue="none"]') && !el.closest(".fp-audio")) return;
      inner.auto("move", 0);
    },
    true
  );
}
