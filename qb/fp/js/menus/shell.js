// The stack of screens in the overlay, and the keys that work them.
//
// A screen is { id, el, first(), back(), go(), keys(ev, code), tab(d),
// shown(again), gone(), left() }. Only `id` and `el` are needed. `back` is
// what Escape does; without it Escape goes to the screen under this one, or
// closes a screen that was opened by itself.
import { h } from "../../../js/ui/dom.js";
import { DIRS, move, focusOn, focusables, trapTab } from "./nav.js";
import { cue } from "./bridge.js";

const NAMED = { " ": "Space", Spacebar: "Space", Esc: "Escape", Left: "ArrowLeft", Right: "ArrowRight", Up: "ArrowUp", Down: "ArrowDown" };
// (Some remote desktops and on-screen keyboards give no code.)
function codeOf(ev) {
  let code = ev.code && ev.code !== "Unidentified" ? ev.code : "";
  if (!code) code = /^[a-z]$/i.test(ev.key || "") ? `Key${ev.key.toUpperCase()}` : NAMED[ev.key] || ev.key || "";
  return code.replace(/^NumpadEnter$/, "Enter");
}

// A phone starts without the keyboard's focus ring.
export const firstInput = () => (typeof matchMedia === "function" && matchMedia("(hover: none) and (pointer: coarse)").matches ? "touch" : "keys");

export function createShell({ overlay, open, close, blocked = () => false, help = null, wake = () => {}, onChange = () => {}, key = null }) {
  const stack = [];
  let root = null;
  let layer = null;
  let ask = null;
  let input = firstInput();
  let openedAt = 0;
  let pressed = null; // the screen the first of two quick presses landed on

  const live = () => !!root && root.parentNode === overlay && !overlay.hidden;
  const top = () => (live() ? stack[stack.length - 1] || null : null);
  const scope = () => (ask ? ask.el : top() ? top().el : null);

  function setInput(kind) {
    if (input === kind) return;
    input = kind;
    if (root) root.dataset.input = kind;
  }

  function drop() {
    if (ask) ask.el.remove();
    ask = null;
    while (stack.length) {
      const s = stack.pop();
      if (s.gone) s.gone();
    }
    root = layer = null;
    onChange(null);
  }

  function land(s, again = false) {
    const kept = again && s.kept && s.kept.isConnected && !s.kept.disabled ? s.kept : null;
    const to = kept || (s.first && s.first()) || focusables(s.el)[0] || s.el;
    focusOn(to, { scroll: !!kept || !s.still });
  }

  function mount(s) {
    s.el.dataset.screen = s.id;
    if (!s.el.hasAttribute("tabindex")) s.el.tabIndex = -1;
    layer.append(s.el);
    root.dataset.top = s.id;
    openedAt = performance.now();
  }

  function remember(s) {
    const at = document.activeElement;
    if (s && at && s.el.contains(at) && at !== s.el) s.kept = at;
  }

  const shell = {
    get root() {
      return live() ? root : null;
    },
    get top() {
      return top();
    },
    get input() {
      return input;
    },
    get asking() {
      return !!ask && live();
    },
    has: (id) => live() && stack.some((s) => s.id === id),
    get depth() {
      return live() ? stack.length : 0;
    },

    // A new stack with this screen alone.
    show(s, { kind = s.id, dress = null } = {}) {
      if (root) drop();
      layer = h("div", { class: "qm-layer" });
      root = h("div", { class: "tv qm", dataset: { kind, input }, "data-audio-cue": "none" }, h("div", { class: "qm-shade", "aria-hidden": "true" }), layer);
      if (dress) dress(root);
      stack.push(s);
      mount(s);
      open(root, () => shell.go(), () => shell.back(), (ev, code) => shell.key(ev, code));
      if (s.shown) s.shown(false);
      land(s);
      onChange(s);
      return s;
    },

    // Another screen over this one. Escape comes back here.
    push(s) {
      const under = top();
      if (!under) return shell.show(s, { kind: "alone" });
      if (ask) shell.answer(false);
      remember(under);
      under.el.hidden = true;
      if (under.left) under.left();
      stack.push(s);
      s.el.dataset.enter = "push";
      mount(s);
      if (s.shown) s.shown(false);
      land(s);
      onChange(s);
      return s;
    },

    // Puts `s` in the place of the top screen, keeping where the focus was.
    swap(s, focusId = null) {
      const old = top();
      if (!old) return shell.show(s);
      const at = document.activeElement;
      const id = focusId || (at && at.dataset && at.dataset.nav) || null;
      if (old.gone) old.gone();
      stack[stack.length - 1] = s;
      s.el.dataset.screen = s.id;
      s.el.dataset.enter = "none";
      s.el.tabIndex = -1;
      old.el.replaceWith(s.el);
      root.dataset.top = s.id;
      if (s.shown) s.shown(true);
      const to = id && s.el.querySelector(`[data-nav="${id}"]`);
      if (to) focusOn(to);
      else land(s);
      onChange(s);
      return s;
    },

    // Puts `s` in the place of the screen with its id, wherever that is in the stack.
    renew(s) {
      const i = live() ? stack.findIndex((x) => x.id === s.id) : -1;
      if (i < 0) return null;
      if (i === stack.length - 1) return shell.swap(s);
      const old = stack[i];
      const id = old.kept && old.kept.dataset && old.kept.dataset.nav;
      if (old.gone) old.gone();
      stack[i] = s;
      s.el.dataset.screen = s.id;
      s.el.tabIndex = -1;
      s.el.hidden = true;
      s.kept = (id && s.el.querySelector(`[data-nav="${id}"]`)) || null;
      old.el.replaceWith(s.el);
      return s;
    },

    pop() {
      if (!live()) return;
      if (stack.length < 2) return close();
      const s = stack.pop();
      s.el.remove();
      if (s.gone) s.gone();
      const under = top();
      under.el.hidden = false;
      under.el.dataset.enter = "pop";
      root.dataset.top = under.id;
      openedAt = performance.now();
      if (under.shown) under.shown(true);
      land(under, true);
      onChange(under);
    },

    back() {
      if (!live()) return;
      if (ask) {
        cue("back");
        return shell.answer(false);
      }
      const s = top();
      if (s.back) return s.back();
      if (stack.length > 1 || root.dataset.kind === "alone") {
        cue("back");
        shell.pop();
      }
    },

    go() {
      if (ask || !live()) return;
      const s = top();
      if (s.go) s.go();
    },

    close() {
      close();
    },

    // Asks before something that can't be undone. `view(q, answer)` builds
    // { el, first }. The safe answer has the focus.
    ask(q, yes, view) {
      if (!q) return yes();
      if (ask) shell.answer(false);
      const from = document.activeElement;
      const v = view(q, (ok) => shell.answer(ok));
      ask = { ...v, yes, from };
      layer.inert = true;
      root.append(v.el);
      root.dataset.asking = "";
      cue("open");
      focusOn(v.first);
    },
    answer(ok) {
      if (!ask) return;
      const a = ask;
      ask = null;
      a.el.remove();
      layer.inert = false;
      delete root.dataset.asking;
      if (a.from && a.from.isConnected) focusOn(a.from, { scroll: false });
      else if (top()) land(top(), true);
      if (ok) a.yes();
    },

    focus: (el) => focusOn(el),
    // Whether the top screen opened less than `ms` ago.
    fresh: (ms) => live() && performance.now() - openedAt < ms,

    // True when the key was the menu's.
    key(ev, code = codeOf(ev)) {
      const s = top();
      if (!s) return false;
      const box = scope();
      const at = document.activeElement;
      const inside = !!at && at !== box && box.contains(at);
      const press = code === "Enter" || code === "Space";
      if (DIRS[code] || press || code === "Tab" || code === "Escape") setInput("keys");

      if (code === "Tab") {
        trapTab(box, ev);
        return true;
      }
      if (ev.key === "?" && !ev.repeat) {
        ev.preventDefault();
        if (!ask && help) help();
        return true;
      }
      if (code === "Escape" || (code === "Backspace" && !(at && (at.tagName === "TEXTAREA" || (at.tagName === "INPUT" && at.type === "text"))))) {
        ev.preventDefault();
        if (!ev.repeat) shell.back();
        return true;
      }
      if (!ask && key && key(ev, code, s)) return true;
      if (!ask && s.keys && s.keys(ev, code, inside ? at : null)) return true;
      if (!ask && s.tab && (code === "KeyQ" || code === "KeyE" || code === "PageUp" || code === "PageDown")) {
        ev.preventDefault();
        if (!ev.repeat) s.tab(code === "KeyQ" || code === "PageUp" ? -1 : 1);
        return true;
      }
      const dir = DIRS[code];
      if (dir) {
        ev.preventDefault();
        if (!inside) {
          if (ask) focusOn(ask.first);
          else land(s, true);
          return true;
        }
        const to = move(box, dir, at);
        if (to && to !== at) {
          focusOn(to);
          cue("move");
        }
        return true;
      }
      if (press) {
        ev.preventDefault();
        if (ev.repeat) return true;
        // A key still coming down from the game doesn't press what just opened.
        if (s.guard && performance.now() - openedAt < s.guard) return true;
        if (inside && at.matches("button, a[href]")) at.click();
        else if (!ask && s.go) s.go();
        else if (!inside) land(s, true);
        return true;
      }
      if (code === "Home" || code === "End") {
        const list = (inside && at.closest("[data-nav-list]")) || box;
        const all = focusables(list);
        if (all.length) {
          ev.preventDefault();
          focusOn(all[code === "Home" ? 0 : all.length - 1]);
          cue("move");
        }
        return true;
      }
      return false;
    },
  };

  // Ahead of the game's own keys, so none of them reaches the game under a menu.
  window.addEventListener(
    "keydown",
    (ev) => {
      if (!live() || blocked() || ev.ctrlKey || ev.metaKey || ev.altKey) return;
      const code = codeOf(ev);
      if (code === "Backquote" || /^F\d+$/.test(code)) return;
      wake();
      shell.key(ev, code);
      ev.stopPropagation();
    },
    true
  );
  // Space presses a button as it comes up; it was pressed on the way down.
  window.addEventListener("keyup", (ev) => live() && codeOf(ev) === "Space" && document.activeElement.tagName !== "TEXTAREA" && ev.preventDefault(), true);
  window.addEventListener("pointerdown", (ev) => setInput(ev.pointerType === "mouse" ? "mouse" : "touch"), true);
  // A double press that opened or closed a screen doesn't also act on what came up under it.
  // Keys and gamepads click with a detail of 0.
  window.addEventListener("click", (ev) => {
    if (ev.detail === 1) pressed = top();
    else if (ev.detail > 1 && input !== "touch" && live() && !blocked() && (pressed ? pressed.id : null) !== top().id) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
    }
  }, true);
  window.addEventListener("dblclick", (ev) => { if (live() && pressed !== top()) ev.stopPropagation(); }, true);
  window.addEventListener("pointermove", (ev) => ev.pointerType === "mouse" && (ev.movementX || ev.movementY) && setInput("mouse"), { capture: true, passive: true });
  new MutationObserver(() => root && !live() && drop()).observe(overlay, { childList: true, attributes: true, attributeFilter: ["hidden"] });
  return shell;
}
