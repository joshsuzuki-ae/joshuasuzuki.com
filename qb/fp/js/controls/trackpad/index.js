// Trackpad feel (see ../host.js for the hooks).
// - A two-finger swipe sideways turns the head. The pointer stays where it
//   is and picks the head up from there, and who is lit is judged as with a
//   mouse, so a click on open field throws no more readily than before.
// - Pinching and the swipe back a page do nothing over the field.
// - The first right-click in play that does nothing says which key throws away.
import { OVER_UI } from "../input.js";
import { carryLook } from "../look.js";
import { keepEarly } from "../moves.js";
import { SWIPE_ID } from "./options.js";
import { createSwipe, feedSwipe, brakeSwipe, endSwipe, swiping, wheelPixels } from "./swipe.js";

export const HINT_STORE = "qb-fp:trackpad:v1";
export const AWAY_HINT = "Press T to throw the ball away.";

const FIELDS = "input, select, textarea, [contenteditable='true'], [data-controls-block], [role='slider'], [role='listbox']";
const BRAKES = /^(Tab|Space|Enter|ArrowLeft|ArrowRight|Escape|KeyV|Digit[1-6])$/;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// Whether T would throw the ball away now, or keep the press until it can.
export function canThrowAway(s) {
  if (!s || s.phase !== "live" || !s.ball || s.ball.state !== "held" || s.noPass || s.qbRunner || s.throwQueue) return false;
  if (!s.qb || !s.drop || s.qb.y > s.los + 0.3) return false;
  const d = s.drop;
  const from = Math.max(d.fake || 0, d.rpo && !d.run ? 0.3 : 0, Math.min(0.42, (d.setTime || 0.5) * 0.55));
  return (s.t >= from && !s.blind) || !!keepEarly("away", s);
}

// Whether something between `el` and `stop` scrolls by itself.
export function scrollsInside(el, stop, styleOf) {
  for (let n = el; n && n !== stop; n = n.parentElement) {
    const wide = n.scrollWidth - n.clientWidth > 1;
    const tall = n.scrollHeight - n.clientHeight > 1;
    if (!wide && !tall) continue;
    const cs = styleOf(n);
    if ((wide && /auto|scroll/.test(cs.overflowX)) || (tall && /auto|scroll/.test(cs.overflowY))) return true;
  }
  return false;
}

export function create(host, env = globalThis) {
  const { app, view, input, values, stage } = host;
  const win = env.window || env;
  if (!stage || !win.addEventListener) return null;
  const styleOf = (el) => win.getComputedStyle(el);

  const g = createSwipe();
  let owner = ""; // whose this swipe is: "field", "hud" (over the field, nothing to scroll), "idle" or "panel"
  let of = null; // the snap and phase it began in
  let phase = "";
  let owed = 0; // radians of a wheel's notch still to come
  let box = null;
  let rest = null; // where the pointer was when the swipe began

  const mode = () => values[SWIPE_ID] || "on";

  // Whether the head is the player's to turn.
  function free() {
    const s = app.state;
    if (!s || mode() === "off" || view.mode !== "helmet" || host.held()) return false;
    if (app.paused || app.replay || app.runFilm || app.sitSnap || app.sideline || app.drawer || app.menu) return false;
    if (app.pocket && app.pocket.mode === "choose") return false;
    if (host.holding()) return false;
    if (s.phase === "presnap" ? app.huddle : s.phase !== "live" || !s.ball || s.ball.state !== "held") return false;
    return !host.situationHold();
  }

  function ownerOf(el) {
    if (!el || !stage.contains(el)) return "panel";
    if (el === host.canvas() || (host.marks && host.marks.contains(el))) return "field";
    if (!el.closest) return "panel";
    if (el.closest(FIELDS) || scrollsInside(el, stage, styleOf)) return "panel";
    return el.closest(OVER_UI) || el.closest("button, a") ? "hud" : "field";
  }

  function turn(right) {
    if (!right) return;
    const st = input.st;
    const way = mode() === "reversed" ? -1 : 1;
    app.ease = null;
    st.taken = 0;
    // A deliberate turn gives back a man picked with Tab.
    st.cycled = null;
    input.turn(-right * way);
    if (app.touch || app.lookSource === "touch") return;
    app.lookSource = "mouse";
    if (app.held) app.held.left = app.held.right = app.held.up = app.held.down = false;
    const nx = clamp((rest.x / box.width) * 2 - 1, -1, 1);
    const ny = clamp((rest.y / box.height) * 2 - 1, -1, 1);
    if (st.x === null) input.point(rest.x, rest.y, owner === "field");
    carryLook(app.mouseLook, app.look, nx, ny);
    if (app.mouse) {
      app.mouse.nx = nx;
      app.mouse.ny = ny;
    }
  }

  function stop() {
    owed = 0;
    brakeSwipe(g);
  }

  function onWheel(ev) {
    if (ev.defaultPrevented || host.held() || !app.state) return;
    const at = input.stamp(ev);
    if (ev.ctrlKey) {
      // A pinch. The field doesn't zoom.
      if (ownerOf(ev.target) === "field") ev.preventDefault();
      return;
    }
    if (ev.metaKey || ev.altKey) return;
    const going = !!owner && swiping(g, at);
    if (!going) {
      owner = ownerOf(ev.target);
      endSwipe(g);
      of = app.state;
      phase = of.phase;
      box = host.canvas().getBoundingClientRect();
      rest = { x: ev.clientX - box.left, y: ev.clientY - box.top };
      if (owner !== "panel" && !free()) owner = "idle";
    }
    if (owner === "panel") {
      // Followed only so that its tail, sliding off the panel, stays the panel's.
      if (ev.deltaX || ev.deltaY) g.at = at;
      return;
    }
    const w = wheelPixels(ev.deltaX, ev.deltaY, ev.deltaMode, box.width);
    if (Math.abs(w.dx) > Math.abs(w.dy) || g.axis === "x") ev.preventDefault();
    if (owner === "idle" || !(box.width > 0) || !(box.height > 0)) {
      if (w.dx || w.dy) g.at = at;
      return;
    }
    const open = free();
    if (app.state !== of || app.state.phase !== phase || !open) {
      // What is left of a swipe from before the snap, or from before a
      // press, is dropped.
      of = app.state;
      phase = of.phase;
      stop();
      if (!open) {
        if (!g.spent) owner = "idle";
        if (w.dx || w.dy) g.at = at;
        return;
      }
    }
    const r = feedSwipe(g, w.dx, w.dy, at, { width: box.width, gain: values.sensitivity || 1, stepped: w.stepped, momentum: ev.momentum === true });
    if (!r.turn) return;
    if (r.stepped) owed = clamp(owed + r.turn, -0.6, 0.6);
    else turn(r.turn);
  }

  // A fault here must not reach the page as an error on every event.
  let broken = false;
  const guard = (fn) => (ev) => {
    if (broken) return;
    try {
      fn(ev);
    } catch (err) {
      broken = true;
      console.warn("controls: trackpad stopped", err);
    }
  };

  stage.addEventListener("wheel", guard(onWheel), { passive: false });
  // Safari's own pinch events.
  const noPinch = guard((ev) => {
    if (!host.held() && app.state && ownerOf(ev.target) === "field") ev.preventDefault();
  });
  stage.addEventListener("gesturestart", noPinch, { passive: false });
  stage.addEventListener("gesturechange", noPinch, { passive: false });

  win.addEventListener("pointerdown", guard(() => stop()), { capture: true, passive: true });
  win.addEventListener(
    "pointermove",
    guard((ev) => {
      if (!rest || ev.pointerType !== "mouse" || !box) return;
      const x = ev.clientX - box.left;
      const y = ev.clientY - box.top;
      const far = Math.hypot(x - rest.x, y - rest.y);
      if (far < 8) return;
      // The hand is back on the pointer: a glide still running gives way.
      if (g.coast) brakeSwipe(g);
      owed = 0;
      rest = { x, y };
    }),
    { capture: true, passive: true }
  );

  // ---- the one hint about throwing away
  let known = false;
  try {
    known = !!(host.storage && host.storage.getItem(HINT_STORE));
  } catch {
    /* private mode: once a visit */
  }
  const learn = () => {
    if (known) return;
    known = true;
    try {
      if (host.storage) host.storage.setItem(HINT_STORE, "1");
    } catch {
      /* private mode */
    }
  };

  return {
    tick(dt) {
      if (!owed) return;
      if (!free() || app.state !== of) {
        owed = 0;
        return;
      }
      const step = Math.abs(owed) < 0.004 || host.calm() ? owed : owed * (1 - Math.exp(-Math.max(0, dt) * 22));
      owed -= step;
      turn(step);
    },
    key(ev, code) {
      if (code === "KeyT" && host.live(app.state) && host.canPass(app.state) && !ev.fpSynthetic) learn();
      else if (BRAKES.test(code) && (owed || g.axis === "x")) {
        // Before the snap the arrows look too; in play they move his feet.
        if (!/^Arrow/.test(code) || !host.live(app.state)) stop();
      }
      return undefined;
    },
    rightClick(ev) {
      if (known || values.rightClickAway || host.device() !== "desktop") return undefined;
      const s = app.state;
      if (!host.live(s) || (app.pocket && app.pocket.mode === "choose") || app.runFilm || input.stray(ev) || !canThrowAway(s)) return undefined;
      learn();
      host.showBark(AWAY_HINT, 2200);
      return undefined;
    },
    release() {
      stop();
    },
  };
}
