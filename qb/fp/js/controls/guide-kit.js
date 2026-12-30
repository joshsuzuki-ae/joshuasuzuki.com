// Building blocks for the words of further tips, the same shapes the guide's
// own lessons use (guide-copy.js). No DOM.
//
// A card:  { mode: "card", eyebrow, icon, title, text, rows: [{ input, icon, head, text }], aside, act, alt }
// A line:  { mode: "live", tone: "calm" | "go", input | icon, title, point } or { mode: "live", tone, pair: [{ input, text }] }
// A note:  { mode: "note", tone: "info" | "ok", icon, title, text }
// A check: { mode: "ok", title, live }
// `icon` is a name from guide-view.js or an SVG path on a 24 grid ("M...").
// `point` rings a control: "primary", "next", "breakdown", "stick", "climb",
// "scramble", { sel } for a selector, or { text } for a button by its words.

import { wayOf, moveInput } from "./guide-free.js";

export const keys = (...k) => ({ keys: k });
export const gesture = (g, label) => ({ gesture: g, label });
export const button = (b) => ({ button: b });
export const cap = (t) => (t ? t[0].toUpperCase() + t.slice(1) : t);
export const ICONS = {
  clock: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8v4.5l3 2",
  shield: "M12 3.5l7 2.5v5.5c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z",
  flag: "M6 21V4M6 4.5h11l-2.5 4 2.5 4H6",
  hand: "M8 13V6.5a1.5 1.5 0 0 1 3 0V11M11 10V5a1.5 1.5 0 0 1 3 0v5M14 10V6.5a1.5 1.5 0 0 1 3 0V14a6 6 0 0 1-6 6h-.5a5 5 0 0 1-4-2l-2.5-3.5a1.5 1.5 0 0 1 2.4-1.8L8 14.5",
  card: "M4 5.5h16v13H4zM8 15l3-4 3 2 3-4",
  away: "M4 18c3-8 9-11 15-11M15.5 3.5L19 7l-3.5 3.5",
  alert: "M12 4l9 15.5H3zM12 10v4M12 17h.01",
};

// How this player works the game. `pad` is true while a gamepad is in hand;
// its own part rewrites keycaps, so write for the keyboard then.
export function how(o) {
  const touch = o.device === "touch";
  const kb = !touch && (o.source === "keys" || !!o.pad);
  const n = Math.max(1, Math.min(6, o.reads || 4));
  const nums = n > 1 ? `1–${n}` : "1";
  return {
    touch,
    kb,
    pad: !!o.pad,
    stick: touch && !!o.stickMode,
    press: touch ? gesture("tap", "Tap") : kb ? keys(nums) : gesture("click", "Click"),
    hold: touch ? gesture("hold", "Hold") : kb ? keys("Shift", nums) : gesture("hold", "Hold"),
    verb: touch ? "Tap" : kb ? "Press" : "Click",
    move: touch ? (o.stickMode ? gesture("stick", "Stick") : button("Scramble")) : keys("W", "A", "S", "D"),
    // "keys", "stick" or "pad" where he can scramble on his own steering,
    // else "" (see guide-free.js); `steer` is that control.
    way: wayOf(o),
    steer: wayOf(o) ? moveInput(wayOf(o)) : null,
    // A key on a keyboard, the button of that name on a touch screen.
    either: (key, label) => (touch ? button(label) : keys(key)),
  };
}

// The press that moves the game on.
export function go(o, fallback, text, point = "primary", more = "") {
  const label = (o.labels && o.labels.primary) || fallback;
  if (o.device === "touch") return { lead: "Tap", input: button(label), text: more, point };
  return { input: keys("Space"), text, point };
}

export function snapAct(o) {
  if (o.phase === "huddle") return o.stage === "call" || o.stage === "recall" ? go(o, "To the line", "Go to the line") : { input: null, text: "Heading to the line…" };
  if (o.reading) return { input: null, text: "Getting the play ready…" };
  if (o.armed) return { input: null, text: "Snapping once everyone is set" };
  if (o.huts > 0) return go(o, "Snap", "Once more to snap", "primary", "once more");
  if (o.count === 2) return go(o, "Hut", "Twice to snap the ball", "primary", "twice");
  return go(o, "Snap", o.clock < 8 ? "Snap the ball" : "Snap when ready", "primary", "when ready");
}

// Every word a piece of copy shows, for tests of its length.
export const wordsOf = (c) => [c.title, c.text, c.aside, c.act && c.act.text, ...(c.rows || []).map((x) => x.text), ...(c.pair || []).map((x) => x.text)].filter(Boolean).join(" ");
