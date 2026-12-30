// How the menus sit with the HUD, the tutorial and the other parts of the
// game that draw over play.
//
// `api`: {
//   shell, host, info(), open(what, arg), guide(), ask(q, yes),
//   ready()     joins the other parts' settings now,
//   exposed     window.fpMenus, to add calls to,
//   refresh()   builds the start menu again if it is showing.
// }
//
// Optional, beside the three below:
//   key(ev, code, s)   a key in an open menu; true when it was taken.
//   offer(act, g)      the tutorial action screens get ({ label, go }), or null.
//   start(g, { inGame, state, ask, daily })   true when it started the tutorial itself.
import { guideOf, onGuideMoved } from "./bridge.js";
import { settingChanged } from "./settings.js";

// What a screen was told about the tutorial, to tell when that has gone stale.
const offerNow = (win) => {
  const g = guideOf(win);
  return g ? { sig: `${g.status}|${g.label}`, label: g.label } : { sig: "", label: "" };
};

// Puts the new label wherever the entry shows the old one.
function relabel(el, from, to) {
  const walk = el.ownerDocument.createTreeWalker(el, 4);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) if (n.nodeValue.includes(from)) n.nodeValue = n.nodeValue.replace(from, to);
  for (const name of ["aria-label", "title"]) {
    const v = el.getAttribute(name);
    if (v && v.includes(from)) el.setAttribute(name, v.replace(from, to));
  }
}

export function integrate(api) {
  const { shell } = api;
  const win = globalThis.window;
  const built = new WeakMap(); // screen -> the offer it shows
  let told = offerNow(win).sig;
  let queued = false;
  let held = null; // watches for an open question to be answered

  function follow() {
    queued = false;
    const now = offerNow(win);
    if (now.sig !== told) {
      told = now.sig;
      settingChanged("guide");
    }
    const s = shell.top;
    const was = s && built.get(s);
    if (!was || was.sig === now.sig) return;
    if (s.id === "home") {
      if (!shell.asking) return api.refresh();
      if (held || !win.MutationObserver) return;
      held = new win.MutationObserver(() => {
        if (shell.asking) return;
        held.disconnect();
        held = null;
        moved();
      });
      held.observe(shell.root, { attributes: true, attributeFilter: ["data-asking"] });
      return;
    }
    if (!was.label || !now.label) return;
    if (was.label !== now.label) for (const el of s.el.querySelectorAll('[data-nav="guide"]')) relabel(el, was.label, now.label);
    built.set(s, now);
  }
  // (After whatever changed it has finished, which may be closing the menu.)
  function moved() {
    if (queued || !shell.top) return;
    queued = true;
    Promise.resolve().then(follow);
  }
  onGuideMoved(moved);
  win.addEventListener("fp-guide-change", moved);

  return {
    // A screen came up, or the menus closed (null).
    shown(root, s) {
      if (!s) {
        if (held) held.disconnect();
        held = null;
        return;
      }
      const now = offerNow(win);
      if (!built.has(s)) {
        built.set(s, now);
        told = now.sig;
      } else if (built.get(s).sig !== now.sig) moved();
    },
    // Screens that word the offer themselves get the tutorial's state too.
    offer(act, g) {
      return g.status ? { ...act, status: g.status } : act;
    },
    // The game was left for the start menu.
    left() {},
    // The tutorial is about to start; `inGame` says whether one is running.
    guide(inGame) {},
  };
}
