// What the controls remember between presses: where the pointer is, which
// receiver is lit and why, and a press kept for a moment later.
import { AIM, GUARD, pickTarget, centeredTarget, cycleTarget, yawToShow, createGuard, notePress, strayPress, strayKey, insideRect } from "./aim.js";
import { LOOK, steerMouse, edgeTurn, steerThumb, steerKeys, restLook } from "./look.js";
import { keepEarly, earlyNow, turnMove } from "./moves.js";
import { LOB_HOLD } from "./settings.js";
import { LOOK_LIMIT, anchorMouseLook, eligible, halfAcross } from "../view.js";

// Panels over the field: the pointer on its way to one leaves the head alone.
export const OVER_UI = ".fp-play, .fp-bottom, .fp-drawer, .fp-menu, .fp-topbar, .fp-side, .fp-all22, .overlay, [data-fp-ui], [data-controls-block], [data-play], [data-bottom], [data-panel], [data-all22]";

export function createInput({ app, view, values, now, manual = () => false }) {
  const guard = createGuard();
  const ramp = { t: 0, way: 0 };
  const st = {
    x: null, // the pointer in the picture's pixels
    y: null,
    over: false, // on the field or a tag
    chip: null, // the tag it is on
    lit: null,
    by: "", // "pointer", "cycle", "center", "hold"
    cycled: null,
    cycledFrom: null,
    early: null,
    taken: 0,
    dock: null,
    blurred: false,
    said: -Infinity,
  };
  const feel = () => ({ gain: values.sensitivity, invert: values.invertY, grab: values.dragStyle === "grab" });
  // Event stamps run on the page's clock; a stepped capture runs on its own.
  const stamp = (ev) => (manual() || !ev || !Number.isFinite(ev.timeStamp) ? now() : ev.timeStamp);

  const api = {
    st,
    guard,
    stamp,
    lobMs: (fallback) => (values.lobHold === "standard" ? fallback : LOB_HOLD[values.lobHold] || fallback),

    // After a change of settings: the charge on a held tag keeps time with the hold, and the head stays put.
    syncHold(el) {
      const ms = values.lobHold === "standard" ? "" : `${LOB_HOLD[values.lobHold]}ms`;
      if (ms) el.style.setProperty("--fp-lob-ms", ms);
      else el.style.removeProperty("--fp-lob-ms");
      el.classList.toggle("fp-lob-timed", !!ms);
      if (app.mouseLook) restLook(app.mouseLook);
    },

    reset() {
      Object.assign(st, { chip: null, lit: null, by: "", cycled: null, cycledFrom: null, early: null, taken: 0 });
      ramp.t = 0;
    },

    // ---- presses meant for the moment before
    moved(ev) {
      if (ev) notePress(guard, ev.clientX, ev.clientY, stamp(ev));
      else guard.key = stamp(null);
    },
    stray: (ev) => strayPress(guard, ev.clientX, ev.clientY, stamp(ev)),
    strayKey: (ev) => strayKey(guard, stamp(ev)),
    blurred() {
      st.blurred = true;
    },
    focused() {
      if (st.blurred) guard.focus = stamp(null);
      st.blurred = false;
    },
    nearDock: (x, y) => insideRect(st.dock, x, y, GUARD.nearDock),
    setDock(r, origin) {
      st.dock = r && r.width > 0 ? { left: r.left - origin.left, right: r.right - origin.left, top: r.top - origin.top, bottom: r.bottom - origin.top, width: r.width, height: r.height } : null;
    },

    // ---- the pointer
    point(x, y, over, chip = null) {
      st.x = x;
      st.y = y;
      st.over = over;
      st.chip = chip;
    },
    leave() {
      st.over = false;
      st.chip = null;
      restLook(app.mouseLook);
    },
    // The pointer is on a tag: the head waits, and goes on from here after.
    restOn(nx) {
      const m = app.mouseLook;
      if (m.held) return;
      anchorMouseLook(m, nx, app.look.yaw);
      m.relevel = true;
      m.steering = false;
    },
    rest: () => restLook(app.mouseLook),
    steer(nx, ny, dx, dy) {
      const m = app.mouseLook;
      const s = app.state;
      if (app.ease) {
        // A twitch of the hand doesn't take the head from the opening turn.
        st.taken += Math.abs(dx) + Math.abs(dy);
        if (st.taken < LOOK.takeOver) {
          m.nx = nx;
          m.ny = ny;
          return false;
        }
      }
      const near = !!pickTarget(app.visibleTargets, st.x, st.y);
      const ok = steerMouse(m, app.look, nx, ny, dx, dy, { ...feel(), nearTarget: near, live: !!s && s.phase === "live", dock: st.dock, x: st.x, y: st.y });
      if (ok && app.ease) {
        app.ease = null;
        st.taken = 0;
      }
      if (ok) api.letGo();
      return ok;
    },
    thumb(dx, dy) {
      steerThumb(app.look, dx, dy, feel());
      api.letGo();
    },
    keys(dt) {
      const before = app.look.yaw;
      steerKeys(app.look, app.held, ramp, dt, feel());
      if (app.look.yaw !== before) api.letGo();
    },
    // True while a pointer at the edge is turning him.
    edge(dt) {
      if (app.lookSource !== "mouse" || view.mode !== "helmet" || !st.over || st.chip || app.drawer || app.menu) return false;
      if (Math.abs(app.mouseLook.nx) <= LOOK.edge || st.by === "pointer") return false;
      return edgeTurn(app.mouseLook, app.look, dt, values.sensitivity);
    },

    // ---- who the ball goes to
    under(x, y) {
      const marks = app.visibleTargets;
      if (st.chip && st.x === x && st.y === y) {
        const on = marks.find((t) => t.id === st.chip);
        // (He may have run out from under a pointer that stayed.)
        if (on && Math.hypot(on.x - x, on.y - y) < AIM.onChip + 8) return on;
      }
      return pickTarget(marks, x, y, AIM.reach, st.by === "pointer" ? st.lit : null);
    },
    // `held` is the receiver a press is down on; `aimed` the one the engine has his eyes on.
    choose(s, { held = null, aimed = null } = {}) {
      const marks = app.visibleTargets;
      let id = null;
      let by = "";
      if (held) {
        id = held;
        by = "hold";
        st.cycled = null;
      } else if (st.cycled && eligible(s, s.byId[st.cycled])) {
        id = st.cycled;
        by = "cycle";
      } else {
        st.cycled = null;
        const mouse = app.lookSource === "mouse" && !app.touch;
        const hit = mouse && st.over && st.x !== null ? api.under(st.x, st.y) : null;
        if (hit) {
          id = hit.id;
          by = "pointer";
        } else if (aimed) {
          id = aimed;
          by = "center";
        } else if (!app.touch && !(mouse && view.mode === "sky") && marks.length) {
          // (A tap on open grass never throws, so a thumb gets no wider pick.)
          const p = centeredTarget(s, Math.PI / 2 + app.look.yaw, { was: st.lit, seen: new Set(marks.map((t) => t.id)) });
          if (p) {
            id = p.id;
            by = "center";
          }
        }
      }
      st.lit = id;
      st.by = by;
      return id;
    },
    // The man an open-field click throws to.
    away(x, y) {
      if (values.clickAway === "near" || api.nearDock(x, y) || !app.aimId) return null;
      return app.visibleTargets.find((t) => t.id === app.aimId) || null;
    },
    cycle(s, way, aspect) {
      const p = cycleTarget(s, st.cycled || app.aimId, way);
      if (!p) return null;
      st.cycled = p.id;
      st.cycledFrom = st.x === null ? null : { x: st.x, y: st.y };
      st.lit = p.id;
      st.by = "cycle";
      app.aimId = p.id;
      if (view.mode === "helmet") {
        const to = yawToShow(s, p, app.look.yaw, halfAcross(aspect), LOOK_LIMIT);
        if (to !== null) app.ease = { to, from: 0, rate: 12 };
      }
      return p;
    },
    // Steering by hand gives the pick back to the view.
    letGo() {
      if (!st.cycled) return;
      const f = st.cycledFrom;
      if (app.lookSource === "mouse" && f && st.x !== null && Math.hypot(st.x - f.x, st.y - f.y) < 40) return;
      st.cycled = null;
    },

    // ---- feet
    move(v, s) {
      if (values.moveRelative !== "view" || view.mode !== "helmet" || !s || s.qbRunner) return v;
      return turnMove(v, app.look.yaw);
    },
    later(kind, s) {
      if (st.early && st.early.kind === kind && st.early.of === s) return true;
      st.early = keepEarly(kind, s);
      return !!st.early;
    },
    // The kept press to take now, if any.
    due(s) {
      if (!st.early) return null;
      const what = earlyNow(st.early, s);
      if (what === "wait") return null;
      const e = st.early;
      if (what === "drop" || e.kind !== "away") st.early = null;
      return what === "go" ? e.kind : null;
    },
    drop() {
      st.early = null;
    },
    // Refusals, no oftener than they can be read.
    mayRefuse() {
      const t = now();
      if (t - st.said < 500) return false;
      st.said = t;
      return true;
    },
  };
  return api;
}
