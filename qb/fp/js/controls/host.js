// What the further parts of the controls may ask of the page, and the
// places where the page asks them. main.js hands over its own functions
// once; each part's `create(host)` returns the hooks it wants.
import * as trackpad from "./trackpad/index.js";
import * as keyboard from "./keyboard/index.js";
import * as gamepad from "./gamepad/index.js";
import * as access from "./access/index.js";
import * as touch from "./touch/index.js";
import * as footing from "./footing/index.js";
import { cleanPace, keepPace } from "./footing/pace.js";

const MAKERS = { access, gamepad, trackpad, keyboard, touch, footing };

// Hooks, all optional. Where one answer serves, the first part to give one
// (anything but undefined) wins, in the order above.
//   tick(dt)                 every frame, menus and replays included
//   key(ev, code)            a key for the game: true takes it, a string is
//                            the code to act on instead
//   keyUp(ev, code)          a string is the code let go instead
//   steer(nx, ny, dx, dy)    a mouse move over the field: true steered, false didn't
//   thumb(dx, dy)            a thumb's drag: true took it
//   look(dt)                 each frame the head is free: true took it
//   choose(s, { held, aimed }, { id, by })   { id, by } to light another man
//   away(x, y, mark)         the man an open-field click throws to, or null
//   fallback(s, id)          the man Space throws to with nobody lit, or null
//   noTarget(s, text)        what Space says then
//   press(id, ev, thumb)     "bullet" or "lob" throws at once, "none" doesn't
//   hold(rec, ev, thumb)     a press has begun charging; may change rec
//   drag(args, was)          whether a press was dragged off
//   chip(x, y, hit)          the tag a thumb came down on
//   tapped(marks, x, y, floor, hit)   the jersey a thumb tapped
//   mike(s, x, y, men, id)   the defender a right-click points
//   rightClick(ev, where)    a right-click in play ("tag" or "field"): true took it
//   miss(x, y)               a click in play that threw to nobody
//   move(v, s, from)         the movement vector { x, y, pace? }; `from`
//                            "keys", "stick" or "drive". An answer without
//                            `pace` keeps the one it was given.
//   release()                every held input is let go
//   note(kind, detail)       "throw" { id, type } or "move" { move } was taken.
//                            Steering himself is "move" { move: "keys"|"stick",
//                            direct: true, from, device, x, y, pace, analog, first }
//   copy(c, o)               the guide's words, changed or not
//   copyKey(o)               a string that changes when those words would
const CHAINED = { choose: 2, away: 2, fallback: 1, noTarget: 1, drag: 1, chip: 2, tapped: 4, mike: 4, move: 0, copy: 0 };

export function createHooks(parts = []) {
  const by = {};
  const add = (name, hooks) => {
    if (!hooks) return;
    for (const k of Object.keys(hooks)) {
      if (typeof hooks[k] !== "function") continue;
      (by[k] = by[k] || []).push({ name, fn: hooks[k], dead: false });
    }
  };
  for (const [name, hooks] of parts) add(name, hooks);
  // A fault in one part leaves the game playable.
  const call = (h, args) => {
    if (h.dead) return undefined;
    try {
      return h.fn(...args);
    } catch (err) {
      h.dead = true;
      console.warn(`controls: ${h.name} stopped`, err);
      return undefined;
    }
  };
  const api = {
    add,
    has: (k) => !!by[k],
    // The first answer, or undefined.
    first(k, ...args) {
      const list = by[k];
      if (!list) return undefined;
      for (const h of list) {
        const r = call(h, args);
        if (r !== undefined) return r;
      }
      return undefined;
    },
    // Each part in turn sees what the one before made of the value.
    chain(k, ...args) {
      const at = CHAINED[k];
      const list = by[k];
      if (list) {
        for (const h of list) {
          const r = call(h, args);
          if (r !== undefined) args[at] = k === "move" ? keepPace(r, args[at]) : r;
        }
      }
      return args[at];
    },
    all(k, ...args) {
      const list = by[k];
      if (list) for (const h of list) call(h, args);
    },
    copyKey(o) {
      const list = by.copyKey;
      return list ? list.map((h) => call(h, [o]) || "").join(",") : "";
    },
  };
  return api;
}

const KEY_OF = { Space: " ", Escape: "Escape", Enter: "Enter", Tab: "Tab", Backspace: "Backspace" };
const keyName = (code) => KEY_OF[code] || (/^Key/.test(code) ? code.slice(3).toLowerCase() : /^Digit/.test(code) ? code.slice(5) : code);

// A key press made by another device, heard by everything that hears keys.
// It carries `fpSynthetic`, so parts can tell it from a real one.
export function sendKey(type, code, { shift = false, repeat = false, key = keyName(code), target = null } = {}) {
  const ev = new KeyboardEvent(type, { code, key, shiftKey: shift, repeat, bubbles: true, cancelable: true });
  ev.fpSynthetic = true;
  const to = target || (document.activeElement && document.activeElement !== document.body ? document.activeElement : document.body);
  to.dispatchEvent(ev);
  return ev.defaultPrevented;
}

// `page` is what main.js hands over (see attachControls there).
export function attachControls(page, makers = MAKERS) {
  const hooks = createHooks();
  const { app, input } = page;
  const shared = {};
  const host = {
    ...page,
    hooks,
    shared, // anything one part offers another, by name
    values: page.controls.settings.values,
    storage: page.storage || null,
    // The device in the player's hands when it is neither mouse, keys nor
    // thumb: "gamepad", or "" again.
    setDevice(name) {
      const next = name || "";
      if ((app.inputDevice || "") === next) return;
      app.inputDevice = next;
      document.body.dataset.input = next;
      if (!next) delete document.body.dataset.input;
      window.dispatchEvent(new CustomEvent("fp-input-device", { detail: { device: next } }));
    },
    device: () => app.inputDevice || (app.touch ? "touch" : "desktop"),
    keyDown: (code, opts) => sendKey("keydown", code, opts),
    keyUp: (code, opts) => sendKey("keyup", code, opts),
    tap(code, opts) {
      const took = sendKey("keydown", code, opts);
      sendKey("keyup", code, opts);
      return took;
    },
    // Turns the head by radians (yaw positive to the left), as the arrow keys do.
    turn(dYaw, dPitch = 0) {
      if (app.pocket.mode === "choose") return;
      app.ease = null;
      app.lookSource = "keys";
      input.turn(dYaw, dPitch);
    },
    // A movement vector from another device, used while no key or thumb moves him.
    // `pace` (0..1) is a stick's push; left out, it moves as a key does.
    drive(x = 0, y = 0, pace) {
      const p = cleanPace(pace);
      input.st.drive = x || y ? (p === undefined ? { x, y } : { x, y, pace: p }) : null;
    },
    cycle: (way = 1) => (page.live(app.state) && page.canPass(app.state) && !app.state.throwQueue && app.pocket.mode !== "choose" ? input.cycle(app.state, way, page.aspect()) : null),
    cue(name) {
      window.dispatchEvent(new CustomEvent("fp-audio-cue", { detail: { cue: name } }));
    },
  };
  input.hooks = hooks;
  if (!page.bench) {
    for (const name of Object.keys(makers)) {
      try {
        const make = makers[name].create;
        const made = make ? make(host) : null;
        if (made) hooks.add(name, made);
      } catch (err) {
        console.warn(`controls: ${name} did not start`, err);
      }
    }
  }
  return {
    host,
    hooks,
    tick: (dt) => hooks.all("tick", dt),
    note: (kind, detail) => hooks.all("note", kind, detail),
    // The code to act on, or "" when a part took the key.
    key(ev, code) {
      const r = hooks.first("key", ev, code);
      return r === true ? "" : typeof r === "string" ? r : code;
    },
    keyUp: (ev, code) => hooks.first("keyUp", ev, code) || code,
  };
}
