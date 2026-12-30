// Where the menus, the HUD and the game's own keys meet: a press that closed
// a menu doesn't carry on into the game, a teach tape caption waits out the
// pause, and Space presses a HUD button the player tabbed to.
import { GUARD } from "../controls/aim.js";
import { keyCode } from "../controls/keys.js";

const PRESSES = new Set(["Space", "Enter"]);
const MODIFIER = /^(Shift|Control|Alt|Meta|CapsLock)/;
const byMouse = (ev) => ev.button === 0 && ev.pointerType !== "touch" && ev.pointerType !== "pen";

// A teach tape caption's hold is a deadline on the clock. `pause` notes it
// and `resume` moves it on by the time spent paused.
export function createTapeHold(app, now) {
  let held = null;
  return {
    pause() {
      const rp = app.replay;
      const at = now();
      held = rp && Number.isFinite(rp.holdUntil) && rp.holdUntil > at ? { rp, until: rp.holdUntil, at } : null;
    },
    resume() {
      const h = held;
      held = null;
      if (h && app.replay === h.rp && h.rp.holdUntil === h.until) h.rp.holdUntil += Math.max(0, now() - h.at);
    },
  };
}

// Whether Space may go to a HUD button now: only between plays.
const betweenPlays = (app) => {
  const s = app.state;
  return !!s && (s.phase === "presnap" || s.phase === "dead") && !app.paused && !app.postPlay && !app.runFilm && !app.sitSnap;
};
const moment = (app) => [app.state, app.state && app.state.phase, !!app.replay, !!app.sideline];
const sameMoment = (a, b) => a.every((v, i) => v === b[i]);
const tabList = (el) => (el && el.closest ? el.closest('[role="tablist"]') : null);
const pressable = (el) => !!el && el.tagName === "BUTTON" && !el.disabled && el.isConnected !== false && el.getClientRects().length > 0 && !el.closest("[hidden], [inert], [data-marks]");

// Make this before the menus and the HUD add their own key listeners, so it
// hears the press that closes a menu.
//   now: the game's clock. real: the clock presses are timed on.
export function createInterfaceInput({ app, overlay, now, win = window, real = () => performance.now(), soon = (fn) => setTimeout(fn, 0), watch = (fn) => new MutationObserver(fn).observe(overlay, { attributes: true, attributeFilter: ["hidden"] }) }) {
  const tape = createTapeHold(app, now);
  let open = !overlay.hidden;
  let under = null; // the snap the menu was opened over
  let cause = null; // the press being handled while the menu is open
  let guard = null; // the press that closed it
  let tabbing = false;
  let reached = null; // the button Tab moved to

  function sync() {
    const isOpen = !overlay.hidden;
    if (isOpen === open) return;
    open = isOpen;
    guard = null;
    reached = null;
    tabbing = false;
    if (open) {
      under = app.state || null;
      cause = null;
      tape.pause();
      return;
    }
    tape.resume();
    if (cause && under && app.state === under) guard = { ...cause, at: real() };
    cause = under = null;
  }
  watch(sync);

  // Only a close that this very press brings about counts as its doing.
  function offer(c) {
    cause = c;
    soon(() => {
      sync();
      if (cause === c) cause = null;
    });
  }
  const within = (ms) => !!guard && real() - guard.at >= 0 && real() - guard.at < ms;

  const on = (type, fn) => win.addEventListener(type, (ev) => (sync(), fn(ev)), true);
  on("keydown", (ev) => {
    const code = keyCode(ev);
    if (MODIFIER.test(code)) return;
    if (open) {
      if (!ev.repeat) offer(PRESSES.has(code) ? { code } : null);
      return;
    }
    if (guard && guard.code !== code) guard = null;
    // The audible list hears Enter ahead of the game, so its echo stops here.
    else if (guard && code === "Enter" && app.menu && !app.paused && !ev.ctrlKey && !ev.metaKey && !ev.altKey && within(GUARD.key)) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
    }
    tabbing = code === "Tab" && !ev.ctrlKey && !ev.metaKey;
  });
  on("keyup", (ev) => {
    const code = keyCode(ev);
    if (code === "Tab") tabbing = false;
    // A plain button under Space acts as the key comes up.
    if (open && PRESSES.has(code)) offer({ code });
  });
  on("pointerdown", (ev) => {
    reached = null;
    tabbing = false;
    if (open) offer(byMouse(ev) ? { x: ev.clientX, y: ev.clientY } : null);
    else if (guard && guard.code) guard = null;
  });
  on("click", (ev) => {
    if (open && ev.detail > 0 && byMouse(ev)) offer({ x: ev.clientX, y: ev.clientY });
  });
  on("focusin", (ev) => {
    if (open) return;
    if (tabbing && !overlay.contains(ev.target)) reached = betweenPlays(app) ? { el: ev.target, when: moment(app) } : null;
    else if (reached && reached.el !== ev.target) {
      // A tab list that moves the focus along (E and Q) keeps it the keyboard's.
      const list = tabList(reached.el);
      reached = list && tabList(ev.target) === list ? { el: ev.target, when: reached.when } : null;
    }
  });

  return {
    sync,
    // True when this Space (or Enter acting as Space) isn't the game's.
    key(ev) {
      sync();
      if (guard && guard.code) {
        if (guard.code === keyCode(ev) && within(GUARD.key)) return true;
        guard = null;
      }
      if (!reached) return false;
      const { el, when } = reached;
      if (!betweenPlays(app) || !sameMoment(when, moment(app)) || ev.target !== el || !pressable(el)) {
        reached = null;
        return false;
      }
      if (!ev.repeat) el.click();
      return true;
    },
    // True for the second half of a double click that closed the menu.
    echo(ev) {
      sync();
      if (!guard || guard.code) return false;
      if (byMouse(ev) && within(GUARD.echo) && Math.hypot(ev.clientX - guard.x, ev.clientY - guard.y) <= GUARD.echoPx) return true;
      guard = null;
      return false;
    },
  };
}
