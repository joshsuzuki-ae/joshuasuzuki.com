// The guide's words for a player holding a gamepad. No DOM.
import { THROWS, glyph } from "./pad.js";

const pad = (...b) => ({ pad: b });

const throws = (o) => THROWS.slice(0, Math.max(1, Math.min(4, o.reads || 4)));

// Whether this input throws, and how: "bullet", "lob" or "".
function throwKind(i) {
  if (!i) return "";
  if (i.keys) {
    const k = i.keys;
    if (k.some((x) => /^[1-6](–[1-6])?$/.test(x))) return k.includes("Shift") ? "lob" : "bullet";
    return "";
  }
  if (i.gesture === "click" || i.gesture === "tap") return "bullet";
  if (i.gesture === "hold") return "lob";
  return "";
}

const NAMED = { Space: "A", Enter: "A", B: "X", T: "◀", E: "▼", G: "B", V: "R3", Esc: "B", Tab: "RB", Backspace: "View" };
const BUTTON_WORDS = { Keep: "A", Give: "B", Slide: "A", Scramble: "▼", Run: "▲", "Throw away": "◀", Breakdown: "X" };

// A Situation's clock and kicking tools have no button of their own: the
// D-pad reaches them on screen.
const TOOL_KEYS = ["O", "X", "N", "U", "G"];
function isTool(i, o, c) {
  if (!o.situation || !i.keys || i.keys.length !== 1 || o.phase === "live") return false;
  const k = i.keys[0];
  if (TOOL_KEYS.includes(k)) return true;
  if (k === "T") return /tempo|hurry|huddle/i.test(`${c.eyebrow || ""} ${c.title || ""}`);
  return /^[12]$/.test(k) && (!!o.sitHold || o.phase === "post");
}

function one(k, o, c, said = "") {
  const post = o.phase === "post" || o.phase === "after";
  if (k === "R") return post && !/\b(run|tuck)/i.test(`${said} ${c.title || ""}`) ? "Y" : "▲";
  if (k === "C") return post || o.phase === "live" ? "" : "X";
  if (k === "A") return post || o.phase === "live" ? "" : "Y";
  if (k === "W") return o.phase === "live" || c.id === "move" ? "L stick" : "LT";
  return NAMED[k] || "";
}

// The pad's input for one of the guide's, or the same input when there is none.
export function padInput(i, o = {}, c = {}, said = "") {
  if (!i || i.pad) return i;
  if (isTool(i, o, c)) return pad("D-pad");
  const kind = throwKind(i);
  if (kind === "bullet") return pad(...throws(o));
  if (kind === "lob") return pad("LT", throws(o)[0]);
  if (i.keys) {
    const k = i.keys;
    if (k.length > 1 && k.every((x) => "WASD".includes(x))) return pad("L stick");
    if (k.length && k.every((x) => ["up", "down", "left", "right"].includes(x))) return c.id === "look" || /look/i.test(c.title || "") ? pad("R stick") : pad(...k.map(glyph));
    const out = k.map((x) => one(x, o, c, said));
    return out.length && out.every(Boolean) ? pad(...out) : i;
  }
  if (i.gesture === "mouse" || i.gesture === "drag") return pad("R stick");
  if (i.gesture === "stick") return pad("L stick");
  if (i.button) {
    if (i.button === "Scramble" && c.id === "move") return pad("L stick");
    if (BUTTON_WORDS[i.button]) return pad(BUTTON_WORDS[i.button]);
    return i;
  }
  return i;
}

function rowText(t, kind, was) {
  if (!t) return t;
  if (t === "Throw to that number") return "Throw to that receiver";
  if (t === "A receiver's tag to throw" || t === "A receiver to throw") return "Throw to that receiver";
  if (t === "Hold his tag, then let go" || (kind === "lob" && t === "High arc over defenders")) return "Hold LT for a high arc";
  if (t === "If defenders close in, pick a direction" || t === "If defenders close in, drag briefly") return "If defenders close in, take a quick step";
  t = t.replace(/^A receiver's number /, "Throw to a receiver ").replace(/^A receiver right away/, "Throw to a receiver right away");
  if (kind && was.gesture === "click" && !/^(Fast|High|Throw)/.test(t)) return `Throw to ${t[0].toLowerCase()}${t.slice(1)}`;
  return t;
}

const TITLES = {
  "a receiver to throw": "to throw",
  "a tag to throw": "to throw",
  "Pick Step up": "Push up to step up",
  "Pick a direction": "Push the stick to pick",
  "Click fast, or hand off": "Fast, or hand off",
  "Tap fast, or hand off": "Fast, or hand off",
  "Tap Keep, or wait": "Keep it, or wait",
  "You can tap Throw away": "to throw the ball away",
  "Tap Run to take off": "to tuck it and run",
  "Tap Scramble, then Run": "to tuck it and run",
  "You can tap Run": "lets you run if nobody's open",
  "You can tap Scramble, then Run": "lets you run if nobody's open",
};
const TITLE_INPUT = { "Click fast, or hand off": "throw", "Tap fast, or hand off": "throw", "Tap Keep, or wait": "A", "You can tap Throw away": "◀", "Tap Run to take off": "▲", "Tap Scramble, then Run": "▲", "You can tap Run": "▲", "You can tap Scramble, then Run": "▲" };

export function padCopy(c, o = {}) {
  if (!c || !o.pad) return c;
  const out = { ...c };
  if (c.input) out.input = padInput(c.input, o, c);
  // The one-line cue before the snap names the button on screen.
  if (c.brief && c.id === "snap" && out.input && out.input.button) out.input = pad("A");
  if (c.title && TITLES[c.title]) {
    const need = TITLE_INPUT[c.title];
    out.title = TITLES[c.title];
    if (need && !c.input) {
      out.input = need === "throw" ? pad(...throws(o)) : pad(need);
      delete out.icon;
    }
  }
  if (c.rows) {
    out.rows = c.rows.map((r) => {
      const input = padInput(r.input, o, c, r.text || "");
      return input === r.input ? r : { ...r, input, text: rowText(r.text, throwKind(r.input), r.input) };
    });
  }
  if (c.pair) out.pair = c.pair.map((p) => ({ ...p, input: padInput(p.input, o, c) }));
  if (c.act && c.act.input) {
    let input = padInput(c.act.input, o, c, c.act.text || "");
    let text = c.act.text;
    // On touch the act names the button on screen.
    if (input === c.act.input && input.button && (c.act.point === "primary" || c.act.point === "next")) {
      text = text ? `${input.button}, ${text}` : input.button;
      input = pad("A");
    } else if (c.act.lead && !text && c.act.input.button) text = c.act.input.button;
    out.act = { ...c.act, input, text };
    if (input !== c.act.input) delete out.act.lead;
  }
  if (c.alt) out.alt = null;
  return out;
}
