// Reading a standard gamepad: its buttons, its sticks, and which button
// does what in each moment of play. No DOM.
import { paceFor, wayFor, slackSteps } from "../footing/pace.js";

// Buttons by their index in the standard mapping.
export const BUTTONS = ["A", "B", "X", "Y", "LB", "RB", "LT", "RT", "View", "Menu", "L3", "R3", "up", "down", "left", "right"];
export const DIRS = { up: "ArrowUp", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight" };
const ARROW = { up: "▲", down: "▼", left: "◀", right: "▶" };
// What a button is called on screen.
export const glyph = (b) => ARROW[b] || b;

export const FEEL = Object.freeze({
  dead: 0.16, // share of a stick's travel that counts as rest
  rim: 0.95, // and the share that counts as full
  curve: 1.8, // above 1, small pushes turn finely
  yaw: 2.3, // radians a second at full push
  pitch: 0.9,
  wake: 0.5, // a push this far takes over from mouse and keys
  move: 0.35, // the left stick moves him from here
  pick: 0.55, // and picks a direction from here
  rest: 0.3, // back under this it may pick again
  trigger: 0.4,
  repeatAfter: 380, // ms before a held direction repeats
  repeatEvery: 110,
  scrubEvery: 120,
  guard: 250, // ms after a change of moment in which a press is dropped
  after: 300, // ms after the scramble choice closes in which its buttons rest
  swap: 400, // ms after a Situation tool or choice gives way to another in which A rests
});

// The first pad that speaks the standard mapping.
export function findPad(list) {
  for (const p of list || []) if (p && p.connected !== false && p.mapping === "standard") return p;
  return null;
}

export function isDown(b, i) {
  if (!b) return false;
  if (typeof b === "number") return b > 0.5;
  if (i === 6 || i === 7) return b.value >= FEEL.trigger || (!!b.pressed && !(b.value > 0));
  return !!b.pressed || b.value > 0.5;
}

// A stick past its dead zone: direction and 0..1 push.
export function stick(x, y, dead = FEEL.dead) {
  x = Number(x) || 0;
  y = Number(y) || 0;
  const far = Math.hypot(x, y);
  if (far <= dead) return { x: 0, y: 0, far: 0 };
  const push = Math.min(1, (far - dead) / (FEEL.rim - dead));
  return { x: (x / far) * push, y: (y / far) * push, far: push };
}

// Radians to turn for the right stick over dt. Yaw is positive to the left,
// pitch positive up.
export function lookBy(x, y, dt, { sensitivity = 1, invertY = false } = {}) {
  const v = stick(x, y);
  if (!v.far || !(dt > 0)) return { yaw: 0, pitch: 0 };
  const k = Math.pow(v.far, FEEL.curve) / v.far;
  const gain = Number(sensitivity) > 0 ? Number(sensitivity) : 1;
  const yaw = -v.x * k * FEEL.yaw * gain * dt;
  const pitch = -v.y * k * FEEL.pitch * gain * dt * (invertY ? -1 : 1);
  return { yaw: yaw || 0, pitch: pitch || 0 };
}

// The left stick where he may scramble freely. A smaller dead zone than
// FEEL.move leaves room for a light push before the firm one.
export const STRIDE = Object.freeze({
  dead: 0.22, // it moves him from here
  rest: 0.17, // and stops him back under this
  at: Object.freeze([0.48, 0.56, 0.64, 0.72]), // where each quarter of pace begins: a pocket step before, a full scramble after
  back: 0.06, // how much nearer the middle before it eases off again
  slack: 0.09, // sideways tremor that keeps his line
});

// Direction and pace for the left stick, or null at rest. `was` is the
// answer held before, or null.
export function strideBy(x, y, was = null) {
  x = Number(x) || 0;
  y = Number(y) || 0;
  const far = Math.hypot(x, y);
  if (!(far >= (was ? STRIDE.rest : STRIDE.dead))) return null;
  const w = wayFor(x, y, was ? was.way : null, slackSteps(STRIDE.slack, far));
  return { ...w, pace: paceFor(far, was ? was.pace : null, STRIDE) };
}

// The direction a stick points, or "".
export function wayOf(x, y, from = FEEL.pick) {
  x = Number(x) || 0;
  y = Number(y) || 0;
  if (Math.hypot(x, y) < from) return "";
  return Math.abs(x) > Math.abs(y) ? (x > 0 ? "right" : "left") : y > 0 ? "down" : "up";
}

// Turns each poll into presses. A button held through `hold()` does nothing
// until it is let go and pressed again.
export function createReader() {
  const down = new Array(BUTTONS.length).fill(false);
  const spent = new Array(BUTTONS.length).fill(false);
  const next = new Array(BUTTONS.length).fill(0);
  let way = "";
  let waySpent = false;
  let wayNext = 0;
  const out = { pressed: [], repeated: [], way: "", wayPressed: "", wayRepeated: "", any: false, lx: 0, ly: 0, rx: 0, ry: 0 };

  return {
    out,
    held: (b) => !!down[BUTTONS.indexOf(b)],
    // Held and not spent by a change of moment.
    live: (b) => {
      const i = BUTTONS.indexOf(b);
      return !!down[i] && !spent[i];
    },
    read(pad, now) {
      out.pressed.length = 0;
      out.repeated.length = 0;
      out.any = false;
      const bs = pad.buttons || [];
      for (let i = 0; i < BUTTONS.length; i++) {
        const d = isDown(bs[i], i);
        const b = BUTTONS[i];
        if (d && !down[i]) {
          out.pressed.push(b);
          out.any = true;
          spent[i] = false;
          next[i] = now + FEEL.repeatAfter;
        } else if (d && !spent[i] && DIRS[b] && now >= next[i]) {
          out.repeated.push(b);
          next[i] = now + FEEL.repeatEvery;
        } else if (!d) spent[i] = false;
        down[i] = d;
      }
      const a = pad.axes || [];
      out.lx = Number(a[0]) || 0;
      out.ly = Number(a[1]) || 0;
      out.rx = Number(a[2]) || 0;
      out.ry = Number(a[3]) || 0;
      out.wayPressed = out.wayRepeated = "";
      const far = Math.hypot(out.lx, out.ly);
      const w = wayOf(out.lx, out.ly, way ? FEEL.rest : FEEL.pick);
      if (w && !way) {
        waySpent = false;
        out.wayPressed = w;
        wayNext = now + FEEL.repeatAfter;
      } else if (w && !waySpent && now >= wayNext) {
        out.wayRepeated = w;
        wayNext = now + FEEL.repeatEvery;
      }
      if (!w) waySpent = false;
      way = out.way = w;
      if (far >= FEEL.wake || Math.hypot(out.rx, out.ry) >= FEEL.wake) out.any = true;
      return out;
    },
    // Whatever is held now was meant for the moment before.
    hold() {
      for (let i = 0; i < BUTTONS.length; i++) if (down[i]) spent[i] = true;
      if (way) waySpent = true;
    },
    reset() {
      down.fill(false);
      spent.fill(false);
      way = "";
      waySpent = false;
      out.pressed.length = out.repeated.length = 0;
      Object.assign(out, { way: "", wayPressed: "", wayRepeated: "", any: false, lx: 0, ly: 0, rx: 0, ry: 0 });
    },
  };
}

// What the scramble choice and the snap leave behind. The button that closed
// the choice, and B, rest a moment so a second press doesn't throw or tuck.
// LT held from before the snap makes no lob until it is let go.
export function createCarry() {
  let picked = "";
  let closed = -Infinity;
  let early = false;
  let before = false;
  return {
    // A button pressed in the choice.
    pick(b) {
      picked = b;
    },
    // The moment changed from `was` to `m`. `same`: within one snap.
    change(was, m, same, live, now) {
      closed = same && was === "choose" ? now : -Infinity;
      if (m === "choose") picked = "";
      before = !live;
      if (!same || !live) early = true;
    },
    rests: (b, now) => now - closed < FEEL.after && (b === "B" || b === picked),
    // Whether LT, held or not, makes the throw a lob.
    lob(held) {
      if (!held && !before) early = false;
      return held && !early;
    },
  };
}

// A second press of A meant for what the first one did: a Situation tool
// that went away and left another under the focus, the next step between
// possessions, or a panel waiting behind a closed menu.
export function createEcho() {
  let used = null; // the tool just pressed: { key, at }
  let from = -Infinity;
  let span = 0;
  const rest = (now, ms) => {
    from = now;
    span = ms;
  };
  return {
    // A pressed the button `key`. `tool`: one of a Situation's own.
    press(key, tool, now) {
      used = tool ? { key, at: now } : null;
    },
    // The focus went to `key` by itself, or "" when nothing is left.
    moved(key, now) {
      if (!used || key === used.key) return;
      if (now - used.at < FEEL.swap) rest(used.at, FEEL.swap);
      used = null;
    },
    // The stop between possessions moved on to its next step.
    next: (now) => rest(now, FEEL.swap),
    // The moment changed from `was`.
    change(was, now) {
      used = null;
      from = -Infinity;
      if (was === "menu") rest(now, FEEL.guard);
    },
    // The player moved the focus: the next press is meant.
    clear() {
      used = null;
      from = -Infinity;
    },
    rests: (now) => now >= from && now - from < span,
  };
}

// Which step of a stop between possessions `info` (availableActions()) is at.
export function holdStep(info) {
  if (!info) return "";
  return info.pendingTry ? "try" : info.recap ? "recap" : info.series && info.series.over ? "over" : "";
}

// ---- what each button does. A value is the key it stands for, or an
// action of the pad's own (lowercase words).

export const THROWS = ["A", "B", "X", "Y", "right"];

// The receivers with a button of their own: reads by number, then a
// checkdown without one on the next free button.
export function throwSlots(s, back = null, can = () => true) {
  const slots = [];
  for (const r of (s && s.reads) || []) {
    const i = r.n - 1;
    if (i >= 0 && i < THROWS.length) slots[i] = { button: THROWS[i], id: r.id, code: `Digit${r.n}`, tag: String(r.n) };
  }
  if (back && can(back) && !((s && s.reads) || []).some((r) => r.id === back.id)) {
    const i = THROWS.findIndex((_, j) => !slots[j]);
    if (i >= 0) slots[i] = { button: THROWS[i], id: back.id, code: "KeyC", tag: "C" };
  }
  return slots;
}

const COMMON = { Menu: "menu", View: "dismiss", R3: "KeyV" };
const NAV = { up: "nav", down: "nav", left: "nav", right: "nav" };

export const MAPS = {
  menu: { A: "Enter", B: "Escape", X: "help", Y: "KeyS", Menu: "resume", LB: "KeyQ", RB: "KeyE", ...NAV },
  huddle: { ...COMMON, A: "Space", LT: "KeyW", ...NAV },
  line: { ...COMMON, A: "Space", X: "KeyC", Y: "KeyA", LT: "KeyW", LB: "KeyQ", RB: "KeyE", ...NAV },
  drawer: { ...COMMON, A: "click", B: "Escape", X: "KeyC", Y: "KeyA", LB: "KeyQ", RB: "KeyE", ...NAV },
  audibles: { ...COMMON, A: "click", B: "Escape", Y: "KeyA", ...NAV },
  focus: { A: "click", B: "leave", ...NAV },
  hold: { ...COMMON, A: "Space", X: "KeyB", Y: "KeyR", LT: "KeyP", RT: "KeyH", ...NAV },
  skip: { ...COMMON, A: "Space" },
  post: { ...COMMON, A: "Space", X: "KeyB", Y: "KeyR", LT: "KeyP", RT: "KeyH", L3: "Home", left: "ArrowLeft", right: "ArrowRight", up: "nav", down: "nav" },
  breakdown: { ...COMMON, A: "Space", B: "Escape", X: "KeyB", Y: "KeyR", LT: "KeyP", RT: "KeyH", L3: "Home", LB: "KeyQ", RB: "KeyE", left: "ArrowLeft", right: "ArrowRight", up: "ArrowUp", down: "ArrowDown" },
  tape: { ...COMMON, A: "Space", B: "Escape", Y: "KeyR", X: "KeyP", LT: "KeyP", RT: "KeyH", L3: "Home", left: "ArrowLeft", right: "ArrowRight" },
  choose: { ...COMMON, B: "Escape", up: "ArrowUp", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight" },
  option: { ...COMMON, A: "Space", RT: "Space", B: "KeyG" },
  run: { ...COMMON, A: "slide", RT: "slide", down: "slide" },
  idle: { ...COMMON },
};

// In the pocket. `can` is pocketMoves(s); `give` while an RPO's handoff is open.
export function passMap(slots, can, give = false) {
  const m = { ...COMMON, LB: "prev", RB: "next", RT: "Space", left: "KeyT", down: can.plant ? "ArrowDown" : "KeyE", up: "KeyR" };
  for (const t of slots) if (t) m[t.button] = t.code;
  if (give) m.right = "KeyG";
  return m;
}

// The button a keycap on screen stands for in this map, or "".
const CODE = { "?": "help", Space: "Space", Enter: "Enter", Esc: "Escape", Home: "Home", "↑": "ArrowUp", "↓": "ArrowDown", "←": "ArrowLeft", "→": "ArrowRight" };
export function buttonFor(map, cap) {
  const code = CODE[cap] || (/^[A-Z]$/.test(cap) ? `Key${cap}` : /^[1-9]$/.test(cap) ? `Digit${cap}` : "");
  if (!code) return "";
  if (code === "Space" && map.A === "slide") return "A";
  for (const b of BUTTONS) if (map[b] === code) return b;
  return "";
}

// The short legend for a moment: [[buttons], words].
export function legendFor(mode, x = {}) {
  switch (mode) {
    case "huddle":
      return [[["A"], "Go on"], [["LT"], "Play card"], [["D-pad"], "Buttons"]];
    case "line":
      return [[["R stick"], "Look"], [["Y"], "Audible"], [["D-pad"], x.sit ? "Clock & kicks" : "Buttons"], [["R3"], "Camera"]];
    case "drawer":
      return [[["D-pad"], "Move"], [["A"], "Select"], [["B"], "Close"]];
    case "audibles":
      return [[["▲", "▼"], "Move"], [["A"], "Call it"], [["B"], "Close"]];
    case "focus":
      return [[["D-pad"], "Move"], [["A"], "Select"], [["B"], "Back"]];
    case "hold":
      return [[["D-pad"], "Choose"], [["A"], "Go on"]];
    case "pass": {
      const rows = [];
      const faces = (x.slots || []).filter(Boolean).map((t) => glyph(t.button));
      if (faces.length) rows.push([faces.slice(0, 4), "Throw"]);
      rows.push([["LT"], x.lob ? "Lob ready" : "Hold to lob"]);
      rows.push([["LB", "RB"], "Pick"], [["RT"], "Throw to lit"]);
      rows.push([["L stick"], "Move"]);
      if (x.run && !x.plant) rows.push([["▲"], "Run"]);
      return rows;
    }
    case "choose":
      return [[["L stick"], "Pick a way"], [["B"], "Cancel"]];
    case "option":
      return [[["A"], "Keep"], [["B"], "Give"]];
    case "run":
      return x.slide ? [[["L stick"], "Steer"], [["A"], "Slide"]] : [[["L stick"], "Steer"]];
    case "post":
      return [[["◀", "▶"], "Scrub"], [["▲", "▼"], x.sit ? "Clock & kicks" : "Buttons"]];
    case "breakdown":
      return [[["LB", "RB"], "Page"], [["▲", "▼"], "Scroll"], [["B"], "Close"]];
    case "tape":
      return [[["◀", "▶"], "Moments"], [["RT"], "Speed"], [["B"], "Stop"]];
    default:
      return [];
  }
}
