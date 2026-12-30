// Gamepad support: settings and bindings (see ../parts.js). No DOM.
export const OPTIONS = [];

// Set by the part on the page while a pad is connected.
let connected = false;
export function setConnected(on) {
  connected = !!on;
}

const row = (id, action, keys, hint = "") => ({ id: `gamepad-${id}`, keys, gesture: "", action, hint });

export function padRows(v = {}) {
  return [
    row("snap", "Snap, go on, next snap", ["A"], "A selects and B goes back in menus"),
    row("look", "Look around", ["R stick"]),
    row("move", "Move and scramble", ["L stick"], `Push lightly to step, firmly to break out. ${v.moveRelative === "view" ? "Up goes where you look" : "Up goes downfield"}`),
    row("throw", "Throw to receivers 1–4", ["A", "B", "X", "Y"], "D-pad ▶ throws to a fifth"),
    row("lob", "Lob", ["LT"], "Hold LT while you throw"),
    row("cycle", "Pick a receiver", ["LB", "RB"], "RT throws to the highlighted one"),
    row("away", "Throw it away", ["◀"], "On the D-pad"),
    row("runThrow", "Throw on the run", ["A", "B", "X", "Y"], "Keep moving as you throw. A throw begun before the line still goes"),
    row("scramble", "Assisted scramble", ["▼"], "Then push the left stick or D-pad. B cancels"),
    row("run", "Assisted run", ["▲"], "Tucks it to run, and steers for you unless you're headed downfield. ▼ does too once you've scrambled out, or sets your feet during an assisted escape"),
    row("slide", "Slide past the line", ["▼", "A"], "A works a moment after crossing"),
    row("option", "Keep or hand off on an option", ["A", "B"], "On an RPO, ▶ hands off and moving keeps it"),
    row("adjust", "Adjust, audible", ["X", "Y"], "LB and RB slide protection"),
    row("card", "Show or hide the play card", ["LT"]),
    row("buttons", "Reach on-screen buttons", ["D-pad"], "Situation actions too. After a play, ▲ or ▼"),
    row("breakdown", "Breakdown, teach tape", ["X", "Y"], "LB and RB turn the breakdown's pages"),
    row("replay", "Pause, half speed", ["LT", "RT"], "◀ and ▶ scrub. Click the left stick to restart"),
    row("cam", "Switch camera", ["R3"], "Click the right stick"),
    row("menu", "Menu", ["Menu"], "View skips the tutorial or a tip"),
  ];
}

export function bindings(device, values, groups) {
  if (!connected || device === "touch") return groups;
  const mine = { id: "gamepad", title: "Gamepad", rows: padRows(values || {}) };
  // After the essentials, which the controls screen draws from the first group.
  const at = groups.length && groups[0].id === "basics" ? 1 : 0;
  return [...groups.slice(0, at), mine, ...groups.slice(at)];
}

// The older sheet keeps its three groups, each with its share of the pad.
export function legacy(device, values, sheet) {
  if (!connected || device === "touch") return sheet;
  const lines = [
    [
      [["A"], "Gamepad: snap, go on, next snap"],
      [["R stick"], "Look around"],
      [["L stick"], "Light push steps, firm push scrambles"],
      [["A", "B", "X", "Y"], "Throw to receivers 1–4"],
      [["LT"], "Hold for a lob"],
      [["LB", "RB", "RT"], "Pick receiver / throw to lit one"],
      [["◀"], "Throw away"],
      [["▼", "▲"], "Assisted scramble / assisted run"],
      [["▼", "A"], "Slide past the line"],
      [["A", "B"], "Keep / hand off on an option"],
    ],
    [
      [["X", "Y"], "Gamepad: adjust / audible"],
      [["LB", "RB"], "Slide protection"],
      [["LT"], "Show or hide play card"],
      [["X", "Y"], "After: breakdown / teach tape"],
      [["LT", "RT"], "Replay: pause / half speed"],
      [["◀", "▶"], "Scrub the replay"],
    ],
    [
      [["D-pad"], "Gamepad: reach on-screen buttons"],
      [["R3"], "Switch camera"],
      [["Menu"], "Menu"],
      [["View"], "Skip tutorial or tip"],
    ],
  ];
  return sheet.map(([title, l], i) => [title, lines[i] || l]);
}
