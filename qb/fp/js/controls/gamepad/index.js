// Gamepad support (see ../host.js for the hooks). Nothing is polled or drawn
// until a standard pad connects.
import { nearest, focusables, focusOn, move, FOCUSABLE } from "../../menus/nav.js";
import { pocketMoves } from "../../pocket.js";
import { stickVector, STICK } from "../stick.js";
import { freeOn } from "../../../../js/sim/free-scramble.js";
import { justCrossed } from "../footing/line.js";
import { FEEL, STRIDE, strideBy, DIRS, MAPS, glyph, findPad, lookBy, createReader, createCarry, createEcho, holdStep, throwSlots, passMap, buttonFor, legendFor } from "./pad.js";
import { setConnected } from "./options.js";
import { padCopy } from "./words.js";
import { createView, shown } from "./view.js";

const FIELD = "[data-marks], .fp-guide, .fp-guide-ring, .fp-pad-legend, [data-perf]";
const TOOLS = '[data-act^="sit-"], [data-tool], .ps-tools button, .rs-tools button';
const MAIN = '.go, .rs-next, .primary, [data-act="go"]';
const PICKS = `${TOOLS}, .sit-tools button, .rs-hold`;
const MENU_CAPS = { Arrows: "D-pad", Enter: "A", Space: "A", Esc: "B", Q: "LB", E: "RB", "?": "X", S: "Y" };
const PLAYING = new Set(["pass", "choose", "option", "run"]);
const BETWEEN = new Set(["huddle", "line", "hold", "post"]);
const MENUS = new Set(["menu", "drawer", "audibles", "focus"]);

export function create(host) {
  const win = typeof window !== "undefined" ? window : null;
  if (!win || !win.navigator || typeof win.navigator.getGamepads !== "function" || !host.stage) return null;
  const { app, overlay, stage } = host;
  const doc = stage.ownerDocument;
  const now = () => host.clock.now();
  const reader = createReader();
  const carry = createCarry();
  const echo = createEcho();

  let on = false; // a pad is connected
  let active = false; // and in the player's hands
  let view = null;
  let mode = "";
  let base = "";
  let seen = null;
  let since = -Infinity;
  let focus = null; // the on-screen button the pad is on
  let focusKey = "";
  let roaming = false;
  let offered = false; // the focus was put on a choice for the player
  let held = ""; // the step of the stop between possessions
  let resumed = null; // the pad is in hand again: { key } it was on
  let left = ""; // the button the pad was on when it was put down
  let slots = [];
  let can = pocketMoves(null);
  let give = false;
  let way = null;
  let stride = null; // the push held where he may scramble freely
  let driving = false;
  let stickSpent = false;
  let tucking = false;
  let scrubAt = 0;
  let drawIn = 0;
  let placeIn = 0;
  let settle = 0; // looks left while the HUD settles into a new moment
  let laid = -1;
  let byTag = {};
  let mouse = 0;
  let map = MAPS.idle;

  const pads = () => {
    try {
      return win.navigator.getGamepads();
    } catch {
      return [];
    }
  };

  function stop() {
    if (driving) host.drive(0, 0);
    driving = false;
    way = null;
    stride = null;
  }
  const restAt = () => (freeOn(app.state) ? STRIDE.rest : FEEL.rest);
  // A throw on its way out: he keeps running under it, as with keys or a thumb.
  const winding = (s) => freeOn(s) && s.phase === "live" && !!s.throwQueue && !!s.ball && s.ball.state === "held" && !host.held() && !app.replay;

  function connect() {
    if (on || !findPad(pads())) return;
    on = true;
    setConnected(true);
    reader.reset();
    win.addEventListener("keydown", onKey, true);
    win.addEventListener("pointerdown", onPointer, true);
    win.addEventListener("pointermove", onMouse, { capture: true, passive: true });
    win.addEventListener("resize", onResize);
  }
  function disconnect() {
    if (!on) return;
    setActive(false);
    stop();
    reader.reset();
    on = false;
    setConnected(false);
    win.removeEventListener("keydown", onKey, true);
    win.removeEventListener("pointerdown", onPointer, true);
    win.removeEventListener("pointermove", onMouse, { capture: true });
    win.removeEventListener("resize", onResize);
  }
  function onKey(ev) {
    if (active && !ev.fpSynthetic) setActive(false);
  }
  function onPointer() {
    if (active) setActive(false);
  }
  function onMouse(ev) {
    if (!active || ev.pointerType !== "mouse") return;
    mouse += Math.abs(ev.movementX || 0) + Math.abs(ev.movementY || 0);
    if (mouse > 24) setActive(false);
  }
  function onResize() {
    if (view) view.resize();
    drawIn = placeIn = 0;
  }

  function setActive(v) {
    if (v === active) return;
    active = v;
    mouse = 0;
    host.setDevice(v ? "gamepad" : "");
    if (v) {
      if (!view) view = createView(host);
      // The head answers to the stick from here, as it does to the arrow keys.
      if (app.lookSource !== "keys" && !app.touch) app.lookSource = "keys";
      mode = "";
      drawIn = 0;
      resumed = { key: left };
    } else {
      stop();
      left = focusKey;
      echo.clear();
      leave();
      if (view) view.clear();
    }
  }

  // ---- the moment
  function moment() {
    if (!overlay.hidden) return "menu";
    const s = app.state;
    if (!s || host.held()) return "idle";
    if (app.sitSnap || app.postPlay || app.runFilm) return "skip";
    if (app.replay) return "tape";
    if (s.phase === "presnap" || s.phase === "dead") {
      if (host.situationHold()) return app.breakdownOpen && host.replayActive() ? "breakdown" : "hold";
    }
    if (s.phase === "presnap") {
      if (app.menu) return "audibles";
      if (app.drawer) return "drawer";
      return app.huddle ? "huddle" : "line";
    }
    if (s.phase === "live") {
      if (!s.ball || s.ball.state !== "held" || s.throwQueue || s.tackle) return "idle";
      if (app.pocket.mode === "choose") return "choose";
      if (s.drop && s.drop.option && !s.qbPulled) return s.rpoRun && s.rpoRun.asked != null ? "idle" : "option";
      if (s.qbRunner || s.tucked) return "run";
      return host.canPass(s) ? "pass" : "idle";
    }
    if (s.phase === "dead") {
      if (host.replayActive()) return app.breakdownOpen ? "breakdown" : "post";
      return app.lastEntry || host.isSituation() ? "post" : "skip";
    }
    return "idle";
  }

  // ---- focus on the field's own buttons
  const scope = () => (base === "drawer" ? app.drawerEl : base === "audibles" ? app.menu : stage);
  function buttons(root = scope()) {
    if (!root) return [];
    return [...root.querySelectorAll("button:not([disabled]), a[href], summary, [role='button']")].filter((el) => el.tabIndex >= 0 && !el.closest(FIELD) && shown(el) && !(root !== stage && el.matches(".ps-x")));
  }
  const keyOf = (el) => (el ? el.getAttribute("data-act") || el.getAttribute("data-tool") || el.getAttribute("aria-label") || el.textContent : "");
  function aim(el) {
    focus = el || null;
    focusKey = keyOf(focus);
    if (focus) focusOn(focus);
  }
  function leave() {
    if (focus && doc.activeElement === focus) focus.blur();
    focus = null;
    focusKey = "";
    roaming = false;
    offered = false;
  }
  function first(list) {
    if (base === "drawer") return list.find((el) => !el.closest(".ps-head")) || list[0];
    if (base === "audibles") return list.find((el) => el.classList.contains("at")) || list[0];
    if (base === "hold") {
      const picks = list.filter((el) => el.matches(PICKS));
      return picks.find((el) => el.matches(MAIN)) || picks[0] || list.find((el) => el.matches(MAIN)) || list.find((el) => !el.matches("[data-menu]")) || list[0];
    }
    return list.find((el) => el.matches(TOOLS)) || list.find((el) => el.matches(MAIN)) || list.find((el) => !el.matches("[data-menu]")) || list[0];
  }
  // The focus an open panel or a pending try starts with.
  function enter(key = "") {
    if (base === "drawer" || base === "audibles") {
      const list = buttons();
      roaming = true;
      aim((key && base === "drawer" && list.find((el) => keyOf(el) === key)) || first(list));
    } else if (base === "hold" && choosing()) offer();
  }
  // Buttons are rebuilt as the game moves; the focus finds its own again.
  function keep() {
    if (!roaming) return;
    if (focus && shown(focus) && !focus.disabled && scope() && scope().contains(focus)) return;
    const list = buttons();
    if (offered) {
      // The choices come in after the stop itself.
      const pick = list.find((el) => el.matches(PICKS) && keyOf(el) === focusKey) || (list.some((el) => el.matches(PICKS)) ? first(list) : null);
      if (pick) {
        if (!focusKey) since = now();
        echo.moved(keyOf(pick), now());
        aim(pick);
      } else focus = null;
      return;
    }
    const again = list.find((el) => keyOf(el) === focusKey) || first(list);
    echo.moved(keyOf(again), now());
    if (again) aim(again);
    else if (base !== "drawer" && base !== "audibles") leave();
    else focus = null;
  }
  function roam() {
    const list = buttons();
    if (!list.length) return false;
    roaming = true;
    aim(first(list));
    host.cue("move");
    return true;
  }
  function step(dir) {
    keep();
    if (!focus) return roam();
    const list = buttons();
    const i = nearest(focus.getBoundingClientRect(), list.map((el) => (el === focus ? null : el.getBoundingClientRect())), dir);
    if (i >= 0) {
      echo.clear();
      aim(list[i]);
      host.cue("move");
    }
    return true;
  }
  function click() {
    keep();
    const el = focus;
    if (!el || (offered && now() - since < FEEL.guard) || echo.rests(now())) return;
    echo.press(keyOf(el), el.matches(PICKS), now());
    el.click();
    // A press that moved the game on leaves the buttons.
    if (moment() !== base) leave();
    else keep();
  }

  // ---- menus
  const inMenu = () => {
    const el = doc.activeElement;
    return el && el !== overlay && overlay.contains(el) ? el : null;
  };
  function menuStep(dir, repeat) {
    if (host.tap(DIRS[dir], { repeat })) return;
    const to = move(overlay, dir, inMenu());
    if (to) focusOn(to);
  }
  function menuPress() {
    const el = inMenu();
    if (host.tap("Enter")) return;
    if (el && el.isConnected && el.matches("button, a[href], summary, input, [role='button'], [tabindex='0']")) el.click();
    else if (!el) {
      const to = focusables(overlay)[0];
      if (to) focusOn(to);
    }
  }

  // ---- acting
  function tap(code, opts) {
    // Sent from the page itself, so a focused button doesn't stand in the way.
    return host.tap(code, { target: doc.body, ...opts });
  }

  function act(b, repeat = false) {
    const what = map[b];
    if (!what) return;
    const s = app.state;
    if (mode === "menu") {
      if (what === "nav") return menuStep(b, repeat);
      if (repeat) return;
      if (what === "Enter") return menuPress();
      if (what === "resume") return app.state && app.game ? host.tap("Escape") : undefined;
      if (what === "help") return host.tap("Slash", { key: "?", shift: true });
      const took = host.tap(what);
      // A new tab may have taken the focused row with it.
      if (took && (what === "KeyQ" || what === "KeyE") && !inMenu()) host.tap("ArrowDown");
      return took;
    }
    if (what === "nav") return roaming ? step(b) : repeat ? undefined : roam();
    if (repeat) {
      if (what === "ArrowUp" || what === "ArrowDown") return mode === "breakdown" ? tap(what, { repeat }) : undefined;
      if ((what === "ArrowLeft" || what === "ArrowRight") && (base === "post" || base === "breakdown")) return tap(what, { repeat });
      return;
    }
    switch (what) {
      case "menu":
        leave();
        return host.showMenu();
      case "dismiss":
        return host.guide && host.guide.dismiss ? host.guide.dismiss() : undefined;
      case "click":
        return click();
      case "leave":
        return leave();
      case "prev":
        return host.cycle(-1);
      case "next":
        return host.cycle(1);
      case "slide":
        if (!can.slide) return;
        // The D-pad throws to nobody: it slides at once.
        return b === "down" && freeOn(s) ? host.pocketMove("slide") : tap("Space");
    }
    if (what === "Space" && echo.rests(now())) return;
    // A second press meant for the moment before.
    if (now() - since < FEEL.guard && (what === "Space" || /^Digit|^KeyC$/.test(what)) && (PLAYING.has(mode) || what === "Space")) {
      if (!(mode === "option" && now() - since >= 90)) return;
    }
    if (mode === "choose") carry.pick(b);
    else if (PLAYING.has(mode) && carry.rests(b, now())) return;
    if (mode === "pass") {
      tucking = what === "KeyR" || what === "KeyE";
      const took = tap(what, { shift: carry.lob(reader.held("LT")) && (what === "Space" || /^Digit|^KeyC$/.test(what)) });
      tucking = false;
      return took;
    }
    if (mode === "hold" && what === "Space" && choosing()) return offer();
    if (s) return tap(what);
  }

  // After a touchdown the focus waits on the suggested try.
  function choosing() {
    const info = host.situationHold();
    return !!info && !!info.pendingTry;
  }
  function offer() {
    roaming = offered = true;
    focus = null;
    focusKey = "";
    keep();
  }

  function sync() {
    const s = app.state;
    const m = moment();
    if (m !== base || s !== seen) {
      const was = base;
      const same = s === seen;
      base = m;
      seen = s;
      // (Not for the first look, nor between two steps of the same stop.)
      if (was && !(same && (was === "drawer" || was === "audibles" || was === "breakdown" || was === "choose"))) since = now();
      carry.change(was, m, same, !!s && s.phase === "live", now());
      leave();
      resumed = null;
      held = "";
      echo.change(was, now());
      reader.hold();
      drawIn = 0;
      // A stick held into the choice, or out of it, waits to be let go.
      const through = same && m === "idle" && winding(s);
      if (m === "choose" || (same && was === "choose")) stickSpent = Math.hypot(reader.out.lx, reader.out.ly) > restAt();
      // (So does one that was working a menu when the ball was snapped.)
      else if (freeOn(s) && PLAYING.has(m) && MENUS.has(mode)) stickSpent = Math.hypot(reader.out.lx, reader.out.ly) > restAt();
      else if ((!PLAYING.has(m) && !through) || !same) stickSpent = false;
      if ((!PLAYING.has(m) && !through) || m === "choose") stop();
      enter();
    }
    if (resumed) {
      enter(resumed.key);
      resumed = null;
    }
    if (s && s.phase === "live") {
      can = pocketMoves(s);
      if (base === "pass") {
        const back = host.checkdown ? host.checkdown(s) : null;
        slots = throwSlots(s, back, (p) => !host.eligible || host.eligible(s, p));
        give = !!(s.drop && s.drop.rpo && !s.qbPulled && !(s.rpoRun && s.rpoRun.asked != null));
      }
    }
    if (base === "hold") {
      const info = host.situationHold();
      const at = holdStep(info);
      // The try was taken or the ball kicked off: A now does something else.
      if (held && at !== held) echo.next(now());
      held = at;
      if (offered && !(info && info.pendingTry)) leave();
    }
    const next = roaming && BETWEEN.has(base) ? "focus" : base;
    if (next !== mode) {
      drawIn = 0;
      settle = 4;
    }
    mode = next;
    map = mode === "pass" ? passMap(slots, can, give) : mode === "focus" ? { ...MAPS[base], ...MAPS.focus } : MAPS[mode];
    if (mode === "pass") {
      byTag = {};
      for (const t of slots) if (t) byTag[t.tag] = glyph(t.button);
    }
    return mode;
  }

  function sticks(r, dt) {
    const s = app.state;
    const far = Math.hypot(r.lx, r.ly);
    if (stickSpent && far < restAt()) stickSpent = false;

    if (mode === "choose") {
      if (r.wayPressed && !stickSpent) {
        act(r.wayPressed);
        carry.pick("");
        stickSpent = true;
      }
      return;
    }
    if (mode === "menu" || mode === "drawer" || mode === "audibles" || mode === "focus" || mode === "breakdown") {
      if (r.wayPressed) act(r.wayPressed);
      else if (r.wayRepeated) act(r.wayRepeated, true);
    }
    if (mode === "post" && Math.abs(r.lx) > FEEL.pick && now() >= scrubAt) {
      scrubAt = now() + FEEL.scrubEvery;
      tap(r.lx < 0 ? "ArrowLeft" : "ArrowRight", { repeat: true });
    }

    const feet = mode === "pass" || mode === "run" || mode === "option";
    if (freeOn(s) && (feet || (mode === "idle" && winding(s)))) {
      stride = stickSpent ? null : strideBy(r.lx, r.ly, stride);
      if (stride) {
        driving = true;
        host.drive(stride.x, stride.y, stride.pace);
      } else stop();
    } else if (mode === "idle" && driving) stop();
    else if (feet) {
      const v = !stickSpent && far >= (driving ? FEEL.rest : FEEL.move) ? stickVector(r.lx * STICK.travel, r.ly * STICK.travel, way) : null;
      if (v && v.way !== null) {
        way = v.way;
        driving = true;
        host.drive(v.x, v.y);
      } else stop();
    }

    if (s && (mode === "huddle" || mode === "line" || mode === "pass" || mode === "run" || mode === "option" || (mode === "idle" && !host.held() && s.phase !== "dead"))) {
      const t = lookBy(r.rx, r.ry, dt, host.values || {});
      if (t.yaw || t.pitch) host.turn(t.yaw, t.pitch);
    }
  }

  // ---- drawing
  function capFor(text, k) {
    if (k.closest(".fpg-skip")) return "View";
    if (k.closest("[data-choice] [data-move]")) {
      const mv = k.closest("[data-move]").getAttribute("data-move");
      return mv === "run" || mv === "plant" ? "▼" : null;
    }
    if (k.closest(".ps-hint")) return null;
    const b = buttonFor(map, text);
    return b ? glyph(b) : "";
  }
  const menuCap = (text) => (MENU_CAPS[text] !== undefined ? MENU_CAPS[text] : ["Up", "Down", "Left", "Right"].includes(text) ? null : "");

  function draw(dt) {
    if (mode === "menu") {
      const el = inMenu();
      view.ring(el && el.matches(FOCUSABLE) && !el.hasAttribute("data-scroll") ? el : null);
    } else view.ring(roaming ? focus : null);
    if (mode === "pass" || mode === "choose") view.tags(byTag);
    placeIn -= dt;
    drawIn -= dt;
    if (drawIn > 0) return;
    drawIn = 0.15;
    if (mode === "menu") {
      view.show([]);
      view.caps(overlay, menuCap);
      return;
    }
    const s = app.state;
    const sit = !!host.isSituation();
    const rows = legendFor(mode, { sit, slots, lob: carry.lob(reader.held("LT")), run: can.run, plant: can.plant, slide: can.slide && !(s && justCrossed(s)) });
    if (mode === "pass" && s && !(s.setup && s.setup.scramble)) rows.splice(rows.findIndex((r) => r[1] === "Move"), 1);
    const fresh = view.show(rows);
    // Measuring the HUD costs a layout: only when it or the legend changed,
    // while a new moment settles, and now and then besides.
    const L = host.hudLayout;
    if (L && L.stale && L.measure) L.measure();
    const moved = !!L && L.version !== laid;
    if (fresh) settle = Math.max(settle, 2);
    if (fresh || moved || settle > 0 || placeIn <= 0) {
      if (settle > 0) settle--;
      placeIn = 1;
      view.place(fresh);
      laid = L ? L.version : -1;
    }
    view.caps(stage, capFor);
  }

  function tick(dt) {
    if (!on) return;
    const pad = findPad(pads());
    if (!pad) return disconnect();
    const r = reader.read(pad, now());
    if (!active) {
      if (!r.any) return;
      setActive(true);
    }
    if (doc.hidden) return stop();
    sync();
    keep();
    carry.lob(reader.held("LT"));
    for (const b of r.pressed.slice()) {
      act(b);
      const was = base;
      sync();
      drawIn = 0;
      if (was !== base) break;
    }
    if (!r.pressed.length) for (const b of r.repeated.slice()) act(b, true);
    sticks(r, dt);
    if (r.wayPressed) sync();
    if (active) draw(dt);
  }

  win.addEventListener("gamepadconnected", connect);
  win.addEventListener("gamepaddisconnected", () => {
    if (on && !findPad(pads())) disconnect();
  });
  connect();

  return {
    tick,
    release() {
      if (!on) return;
      // The game let go of his feet: a stick still pushed waits for a new push.
      // (Tucking it on the move keeps the stick steering him.)
      const s = app.state;
      // (Where he scrambles freely the page decides, and doesn't let go then.)
      const runs = tucking && s && (s.tucked || s.qbRunner) && !freeOn(s);
      if (driving && !runs && Math.hypot(reader.out.lx, reader.out.ly) > restAt()) stickSpent = true;
      driving = false;
      way = null;
      stride = null;
    },
    noTarget(s, text) {
      return active ? "Press LB or RB to pick a receiver, or a receiver's button to throw." : text;
    },
    copy: (c, o) => (o && o.pad ? padCopy(c, o) : c),
    copyKey: (o) => (o && o.pad ? `gp${o.reads || 0}${o.phase || ""}` : ""),
  };
}
