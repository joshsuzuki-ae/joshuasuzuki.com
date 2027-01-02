// What the controls remember between presses: where the pointer is, which
// receiver is lit and why, and a press kept for a moment later.
import { AIM, GUARD, pickTarget, centeredTarget, cycleOrder, cycleTarget, yawToShow, createGuard, notePress, strayPress, strayKey, insideRect } from "./aim.js";
import { LOOK, steerMouse, edgeTurn, steerThumb, steerKeys, restLook } from "./look.js";
import { keepEarly, earlyNow, turnMove } from "./moves.js";
import { LOB_HOLD } from "./settings.js";
import { keepPace, runnerPace } from "./footing/pace.js";
import { createTaps, createBearing, keepsTurn, exitTurn, steerNote, takesSteer } from "./footing/feet.js";
import { justCrossed, throwBeforeLine, PAST_LINE } from "./footing/line.js";
import { noteFeet } from "../pocket.js";
import { freeOn } from "../../../js/sim/free-scramble.js";
import { LOOK_LIMIT, clamp, anchorMouseLook, eligible, halfAcross } from "../view.js";
import { openedBy } from "../camera/watch-open.js";

// Panels over the field: the pointer on its way to one leaves the head alone.
export const OVER_UI = ".fp-play, .fp-bottom, .fp-drawer, .fp-menu, .fp-topbar, .fp-side, .fp-all22, .overlay, [data-fp-ui], [data-controls-block], [data-play], [data-bottom], [data-panel], [data-all22]";

const PAIR_MS = 300; // two keys pressed this close together are one diagonal

export function createInput({ app, view, values, now, manual = () => false }) {
  const guard = createGuard();
  const ramp = { t: 0, way: 0 };
  const taps = createTaps();
  const bearing = createBearing();
  const st = {
    x: null, // the pointer in the picture's pixels
    y: null,
    over: false, // on the field or a tag
    chip: null, // the tag it is on
    lit: null,
    by: "", // "pointer", "cycle", "center", "hold"
    cycled: null,
    cycledFrom: null,
    order: null, // left to right when this round of Tab presses began
    chose: null, // what this frame's pick was made from
    picked: null, // the movement key, still down, that made the pick in the choice
    early: null,
    taken: 0,
    dock: null,
    blurred: false,
    said: -Infinity,
    drive: null, // a movement vector from another device
    from: "", // what moved him last: "keys", "stick" or "drive"
    asking: false, // steering is held, whether or not his feet are free yet
    looked: -Infinity, // when the player last turned his head
    left: null, // the snap on which he has been seen out of the pocket
    warned: null, // the snap on which a late throw was answered
  };
  // Hooks of the further parts (host.js), once the page has attached them.
  const ask = (k, ...a) => (api.hooks && api.hooks.has(k) ? api.hooks.first(k, ...a) : undefined);
  const pass = (k, ...a) => (api.hooks && api.hooks.has(k) ? api.hooks.chain(k, ...a) : undefined);
  const has = (k) => !!api.hooks && api.hooks.has(k);
  const feel = () => ({ gain: values.sensitivity, invert: values.invertY, grab: values.dragStyle === "grab" });
  // Event stamps run on the page's clock; a stepped capture runs on its own.
  const stamp = (ev) => (manual() || !ev || !Number.isFinite(ev.timeStamp) ? now() : ev.timeStamp);

  const leftSpot = (x, y) => !!st.cycledFrom && Math.hypot(x - st.cycledFrom.x, y - st.cycledFrom.y) >= AIM.letGo;
  const markOf = (id) => app.visibleTargets.find((t) => t.id === id) || null;

  const api = {
    st,
    hooks: null,
    ask,
    guard,
    stamp,
    lobMs: (fallback) => (values.lobHold === "standard" ? fallback : LOB_HOLD[values.lobHold] || fallback),

    // After a change of settings: the charge on a held tag keeps time with the hold, and the head stays put.
    syncHold(el) {
      const ms = values.lobHold === "standard" || !LOB_HOLD[values.lobHold] ? "" : `${LOB_HOLD[values.lobHold]}ms`;
      if (ms) el.style.setProperty("--fp-lob-ms", ms);
      else el.style.removeProperty("--fp-lob-ms");
      el.classList.toggle("fp-lob-timed", !!ms);
      if (app.mouseLook) restLook(app.mouseLook);
    },

    reset() {
      Object.assign(st, { chip: null, lit: null, by: "", cycled: null, cycledFrom: null, order: null, chose: null, picked: null, early: null, taken: 0, drive: null, from: "", asking: false, looked: -Infinity, left: null, warned: null });
      taps.clear();
      bearing.clear();
      ramp.t = 0;
    },

    // ---- presses meant for the moment before
    moved(ev) {
      if (ev) notePress(guard, ev.clientX, ev.clientY, stamp(ev));
      else guard.key = stamp(null);
    },
    stray: (ev) => strayPress(guard, ev.clientX, ev.clientY, stamp(ev)),
    strayKey: (ev, s = null) => strayKey(guard, stamp(ev), s && s.drop && s.drop.option && !s.qbPulled ? GUARD.keepKey : GUARD.key),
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
      // Moved off toward something else, whether or not the head turned with it.
      if (st.cycled && st.cycledFrom && leftSpot(x, y)) st.cycled = null;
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
      const own = ask("steer", nx, ny, dx, dy);
      if (own !== undefined) {
        if (own && app.ease) {
          app.ease = null;
          st.taken = 0;
        }
        if (own) api.letGo();
        return own;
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
      if (!ask("thumb", dx, dy)) steerThumb(app.look, dx, dy, feel());
      api.letGo();
    },
    turn(dYaw, dPitch = 0) {
      const look = app.look;
      const before = look.yaw;
      look.yaw = clamp(look.yaw + dYaw, -LOOK_LIMIT, LOOK_LIMIT);
      if (dPitch) look.pitch = clamp(look.pitch + dPitch, -0.28, 0.28);
      if (look.yaw !== before) api.letGo();
    },
    keys(dt) {
      if (ask("look", dt)) return;
      const before = app.look.yaw;
      steerKeys(app.look, app.held, ramp, dt, feel());
      if (app.look.yaw !== before) api.letGo();
    },
    // True while a pointer at the edge is turning him.
    edge(dt) {
      if (ask("look", dt)) return true;
      if (app.lookSource !== "mouse" || view.mode !== "helmet" || !st.over || st.chip || app.drawer || app.menu) return false;
      if (Math.abs(app.mouseLook.nx) <= LOOK.edge || st.by === "pointer") return false;
      // Up by the scorebug and the menu button, the pointer is on its way there.
      if (app.mouseLook.ny < LOOK.edgeTop) return false;
      return edgeTurn(app.mouseLook, app.look, dt, values.sensitivity);
    },

    // ---- who the ball goes to
    // The man Tab picked, for a click made before the pointer has moved off.
    // He may still be coming into view.
    cycledAt(x, y) {
      if (!st.cycled) return null;
      if (leftSpot(x, y)) {
        st.cycled = null;
        return null;
      }
      return markOf(st.cycled) || { id: st.cycled, el: null };
    },
    // Someone other than the man whose tag was pressed: the one Tab picked,
    // or the one lit where two tags overlap.
    onTag(id, x, y) {
      const cycled = api.cycledAt(x, y);
      if (cycled) return cycled;
      if (app.lookSource !== "mouse" || app.touch || !st.over || st.x !== x || st.y !== y) return null;
      const hit = api.pointed(x, y);
      return hit && hit.id !== id ? hit : null;
    },
    under(x, y) {
      return api.cycledAt(x, y) || api.pointed(x, y);
    },
    pointed(x, y) {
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
      st.chose = { s, held, aimed };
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
        const hit = mouse && st.over && st.x !== null ? api.pointed(st.x, st.y) : null;
        if (hit) {
          id = hit.id;
          by = "pointer";
        } else if (aimed) {
          id = aimed;
          by = "center";
        } else if (!app.touch && app.lookSource === "keys" && marks.length) {
          // Only the arrow keys get the wider pick. With a mouse a click on
          // open grass throws to the lit man, so he is lit in the engine's
          // own narrow cone alone; a thumb's tap on grass never throws.
          const p = centeredTarget(s, Math.PI / 2 + app.look.yaw + openedBy(view), { was: st.lit, seen: new Set(marks.map((t) => t.id)) });
          if (p) {
            id = p.id;
            by = "center";
          }
        }
      }
      if (has("choose")) ({ id, by } = pass("choose", s, { held, aimed }, { id, by }));
      st.lit = id;
      st.by = by;
      return id;
    },
    // The same pick again once this frame's tags are placed, so the one lit
    // is the one a click there would find. Undefined when none was made.
    rechoose(s) {
      const c = st.chose;
      st.chose = null;
      if (!c || c.s !== s || app.lookSource !== "mouse" || app.touch || s.phase !== "live" || s.ball.state !== "held" || s.throwQueue) return undefined;
      const id = api.choose(s, c);
      st.chose = null;
      return id;
    },
    // Once this frame's tags are placed: the light goes with the pick made from them.
    placed(s, box) {
      const lit = app.visibleTargets.length ? api.rechoose(s) : undefined;
      if (lit !== undefined && lit !== app.aimId) {
        app.aimId = lit;
        for (const t of app.visibleTargets) t.el.classList.toggle("on", t.id === lit);
      }
      box.classList.toggle("fp-cycled", !!st.cycled);
    },
    // The man an open-field click throws to.
    away(x, y) {
      const mark = values.clickAway === "near" || api.nearDock(x, y) || !app.aimId ? null : markOf(app.aimId);
      const to = has("away") ? pass("away", x, y, mark) : mark;
      if (!to && has("miss")) api.hooks.all("miss", x, y);
      return to;
    },
    // The man Space throws to with nobody lit, and what it says without one.
    fallback: (s, id) => (has("fallback") ? pass("fallback", s, id) : id),
    noTarget: (s, text) => (has("noTarget") ? pass("noTarget", s, text) : text),
    // A throw made at once on a press, "none" for no throw, or undefined to charge.
    press: (id, ev, thumb) => ask("press", id, ev, thumb),
    charging(rec, ev, thumb) {
      if (has("hold")) api.hooks.all("hold", rec, ev, thumb);
    },
    dragged: (args, was) => (has("drag") ? pass("drag", args, was) : was),
    chip: (x, y, hit) => (has("chip") ? pass("chip", x, y, hit) : hit),
    tapped: (marks, x, y, floor, hit) => (has("tapped") ? pass("tapped", marks, x, y, floor, hit) : hit),
    mike: (s, x, y, men, id) => (has("mike") ? pass("mike", s, x, y, men, id) : id),
    rightClick: (ev, where) => !!ask("rightClick", ev, where),
    cycle(s, way, aspect) {
      if (!st.cycled || !st.order) st.order = cycleOrder(s);
      const p = cycleTarget(s, st.cycled || app.aimId, way, st.order);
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
      st.looked = now();
      if (!st.cycled) return;
      const f = st.cycledFrom;
      if (app.lookSource === "mouse" && f && st.x !== null && !leftSpot(st.x, st.y)) return;
      st.cycled = null;
    },

    // ---- feet
    move(v, s, from = "") {
      let out = !v.x && !v.y && st.drive ? st.drive : v;
      if (out === st.drive) from = "drive";
      st.from = from;
      st.asking = !!(out.x || out.y);
      if (out.pace !== undefined && freeOn(s)) out = runnerPace(out, s);
      if (!(values.moveRelative !== "view" || view.mode !== "helmet" || !s || s.qbRunner)) {
        // (A bearing is only kept once his feet take it.)
        const yaw = freeOn(s) && takesSteer(s) ? bearing.yaw(out, app.look.yaw) : app.look.yaw;
        out = turnMove(out, yaw);
      }
      return has("move") ? pass("move", out, s, from) : keepPace(out);
    },
    // A fresh press of a movement key, and the keys' vector with any tap
    // that fell between two frames.
    pressed: (dir, s) => taps.press(dir, s),
    keyed: (keys, s, choosing = false) => taps.keys(keys, s, choosing),
    // He is steered this frame. `began`: he wasn't the frame before. Returns
    // what to tell the guide, or null.
    steered(v, s, began) {
      const free = freeOn(s);
      const tied = values.moveRelative === "view" && view.mode === "helmet";
      if (!keepsTurn(app.ease, s, { picked: !!st.cycled, tied })) app.ease = null; // on his own feet now
      if (!free) return null;
      noteFeet(s, false);
      if (!began) return null;
      // Setting off himself after an early press for the choice: the later wish wins.
      if (st.early && st.early.kind === "scramble" && st.early.of === s && !st.early.moving) st.early = null;
      return steerNote(v, st.from, app.inputDevice || (app.touch ? "touch" : "desktop"), !s.steered && !s.free);
    },
    // An assisted move was taken.
    helped(move, s) {
      if (move === "left" || move === "right" || move === "run") noteFeet(s, true);
    },
    // Each frame before he moves: the turn after his own way out, and
    // whether a throw being charged has to go before the line.
    feet(s, dt, aspect, charging = false) {
      if (!freeOn(s) || s.phase !== "live" || s.tackle) return false;
      if (s.scramble && st.left !== s) {
        st.left = s;
        const helmet = view.mode === "helmet";
        const turn = helmet && exitTurn(s, { touch: app.lookSource === "touch", aspect, yaw: app.look.yaw, since: now() - st.looked, tied: values.moveRelative === "view", picked: !!st.cycled });
        if (turn) app.ease = turn;
      }
      return charging && throwBeforeLine(s, dt);
    },
    // A throw input where it would slide him. "" slides; otherwise it is
    // dropped, with the words to show the first time. `begun`: the press
    // came down before he crossed.
    lateThrow(s, begun = false) {
      if (!justCrossed(s) && !(begun && freeOn(s) && s.free && s.qbRunner && !s.tucked && !s.optionKeep)) return "";
      if (st.warned === s) return "drop";
      st.warned = s;
      return PAST_LINE;
    },
    // The key that picked in the choice does nothing more by itself. A second
    // key across it, pressed with it, makes the pair a diagonal.
    pickedWith(dir) {
      st.picked = { dir, at: now() };
    },
    pairWith(held, dir) {
      const across = (d) => d === "left" || d === "right";
      const p = st.picked;
      if (p && across(p.dir) !== across(dir) && now() - p.at <= PAIR_MS) held[p.dir] = true;
      st.picked = null;
    },
    lifted(dir = null) {
      if (dir !== null) taps.lift(dir, app.state);
      if (dir === null) {
        taps.clear();
        bearing.clear();
        st.drive = null;
        st.asking = false;
        if (has("release")) api.hooks.all("release");
      }
      if (st.picked && (dir === null || dir === st.picked.dir)) st.picked = null;
    },
    later(kind, s) {
      if (st.early && st.early.kind === kind && st.early.of === s) return true;
      // (A press that can't be kept leaves the one that was.)
      const e = keepEarly(kind, s);
      if (e && freeOn(s)) e.moving = !!app.wasdSent || st.asking || !!st.drive || !!(app.wasd && Object.values(app.wasd).some(Boolean));
      if (e) st.early = e;
      return !!e;
    },
    // The kept press to take now, if any. A throw being charged outranks it.
    due(s, charging = false) {
      if (charging) st.early = null;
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
