// Every binding, as data for a controls sheet. `keys` are keycaps and
// `gesture` is what the mouse or a finger does; either may be empty.
import { withBindings, withLegacy } from "./parts.js";

const row = (id, action, keys = [], gesture = "", hint = "") => ({ id, keys, gesture, action, hint });

function desktop(v) {
  const away = v.rightClickAway === true;
  const anywhere = v.clickAway !== "near";
  return [
    {
      id: "basics",
      title: "Basics",
      rows: [
        row("snap", "Skip the huddle, snap, next snap", ["Space"], "", "Enter works too"),
        row("look", "Look around", ["←", "→"], "Move the mouse"),
        row("bullet", "Throw a bullet", [], "Click a receiver"),
        row("lob", "Throw a lob", ["Shift"], "Hold the click", "Or Shift with a click"),
        row("move", "Move and scramble", ["W", "A", "S", "D"], "", `Tap to step, hold to break out. ${v.moveRelative === "view" ? "W goes where you look" : "W goes downfield"}`),
      ],
    },
    {
      id: "pocket",
      title: "In play",
      rows: [
        row("runThrow", "Throw on the run", ["W", "A", "S", "D"], "", "Keep moving as you throw. A throw begun before the line still goes"),
        row("throwKey", "Throw by number or letter", ["1–6", "X", "Z", "Y", "H", "F"], "", "Add Shift for a lob"),
        row("check", "Throw to the checkdown", ["C"]),
        row("cycle", "Pick the next receiver", ["Tab"], "", "Shift+Tab goes back"),
        row("throwLit", "Throw to the highlighted receiver", ["Space"], anywhere ? "Click open field" : "", "Add Shift for a lob"),
        row("cancel", "Call off a throw", [], "Drag away"),
        row("away", "Throw it away", ["T"], away ? "Right-click" : ""),
        row("scramble", "Assisted scramble", ["E"], "", "Slows time to pick a move. E again or Esc closes it"),
        row("choose", "In assisted scramble: step up, left, right", ["W", "A", "D"], "", "Arrow keys work too. R or ↓ picks Run"),
        row("run", "Assisted run", ["R"], "", "Tucks it to run, and steers for you unless you're headed downfield. E does too once you've scrambled out, ↑ during an assisted escape"),
        row("plant", "Set your feet", ["↓"], "", "During an assisted escape or a bootleg"),
        row("slide", "Slide past the line", ["↓", "E", "Space"], "", "Space works a moment after crossing"),
        row("give", "Hand off", ["G"], "", "On an option, Space keeps the ball. On an RPO, moving keeps it"),
      ],
    },
    {
      id: "line",
      title: "At the line",
      rows: [
        row("card", "Show or hide the play card", ["W"], "", "Hold Tab to enlarge it"),
        row("hear", "Hear the call again", ["R"]),
        row("adjust", "Adjust menu", ["C"]),
        row("mike", "Point the Mike", ["M"], "Right-click a defender", "Shift+M goes back"),
        row("protect", "Slide protection left or right", ["Q", "E"]),
        row("max", "Max protect", ["P"]),
        row("audible", "Audible", ["A"], "", "Then 1–9 to pick, ↑ ↓ to preview"),
        row("kill", "Kill to the second play", ["K"]),
        row("count", "Hard count, dummy call", ["H", "D"]),
      ],
    },
    {
      id: "replay",
      title: "After the play",
      rows: [
        row("breakdown", "Breakdown", ["B"], "", "Q and E switch its tabs, ↑ ↓ scroll it, Esc closes it"),
        row("pause", "Pause or play the replay", ["P"]),
        row("scrub", "Scrub the replay", ["←", "→"]),
        row("restart", "Replay from the start", ["Home"]),
        row("slow", "Half speed", ["H"]),
        row("tape", "Teach tape", ["R"], "", "← → step through it, P, H and Home work as in the replay, Space or Esc stops it"),
      ],
    },
    {
      id: "situations",
      title: "Situations",
      rows: [
        row("timeout", "Timeout, or onside kick", ["O"]),
        row("spike", "Spike, kneel", ["X", "N"], "", "Kneel when tied or ahead"),
        row("kick", "Field goal, punt", ["G", "U"], "", "Punt on 4th down only"),
        row("tempo", "Hurry-up or huddle", ["T"]),
        row("try", "Extra point or two-point try", ["1", "2"]),
      ],
    },
    {
      id: "anytime",
      title: "Anytime",
      rows: [row("cam", "Switch camera", ["V"]), row("lines", "Broadcast lines", ["L"]), row("menu", "Menu, controls", ["Esc", "?"])],
    },
  ];
}

function touch(v) {
  const stick = v.touchStick === true;
  return [
    {
      id: "basics",
      title: "Basics",
      rows: [
        row("snap", "Snap the ball", [], "Tap Snap or Hut"),
        row("look", "Look around", [], "Drag on the field"),
        row("bullet", "Throw a bullet", [], "Tap a receiver's tag or jersey"),
        row("lob", "Throw a lob", [], "Hold his tag, then let go"),
        ...(stick ? [row("move", "Move and scramble", [], "Drag the stick", `Short drag steps, longer drag breaks out. ${v.moveRelative === "view" ? "Up goes where you look" : "Up goes downfield"}`)] : []),
      ],
    },
    {
      id: "pocket",
      title: "In play",
      rows: [
        ...(stick ? [row("runThrow", "Throw on the run", [], "Tap a tag as you move", "A throw begun before the line still goes")] : []),
        row("edge", "Throw to a receiver off screen", [], "Tap the tag at the edge"),
        row("cancel", "Call off a lob", [], "Drag away"),
        row("scramble", "Assisted scramble", [], "Tap Scramble", stick ? "Pick a move in slow motion. Tap outside to close" : "Step up, get out or run. Tap outside to close"),
        ...(stick ? [row("run", "Assisted run", [], "Tap Run", "Tucks it once you've scrambled out. Steers for you unless you're headed downfield")] : []),
        row("escape", "Set your feet or run", [], "Tap Set feet or Run", "During an assisted escape or a bootleg"),
        row("away", "Throw it away", [], "Tap Throw away"),
        stick ? row("slide", "Slide past the line", [], "Tap Slide", "Or tap the field a moment after crossing") : row("slide", "Slide past the line", [], "Tap the field"),
        row("give", "Hand off", [], "Tap Give", stick ? "On an option, Keep takes the ball. On an RPO, moving keeps it" : "On an option, Keep takes the ball"),
      ],
    },
    {
      id: "line",
      title: "At the line",
      rows: [
        row("skip", "Skip the huddle", [], "Tap the field"),
        row("card", "Enlarge the play card", [], "Tap the play card", "Card or Play card shows or hides it"),
        row("adjust", "Protection, audibles and calls", [], "Tap Adjust"),
      ],
    },
    { id: "anytime", title: "Anytime", rows: [row("cam", "Switch camera", [], "Tap Film or Helmet")] },
  ];
}

export function bindingsFor(device = "desktop", values = {}) {
  return withBindings(device, values, device === "touch" ? touch(values) : desktop(values));
}

// The same, folded into the older sheet's three short groups. Each line
// gathers one or more bindings under a shorter wording.
const SHORT = { "Move the mouse": "Mouse", "Click a receiver": "Click", "Hold the click": "Hold", "Right-click a defender": "Right-click" };
const FOLDED = [
  ["Basics & pocket", [
    [["snap"], "Skip huddle, snap, next snap", ["Space", "Enter"]],
    [["look"], "Look around"],
    [["bullet", "lob"], "Bullet / lob (or Shift + click)", ["Click", "Hold"]],
    [["throwKey", "check"], "Throw by key (Shift: lob)", ["1–6", "X/Z/Y/H", "C"]],
    [["cycle", "throwLit"], "Pick / throw to lit receiver", ["Tab", "Space"]],
    [["move"], "Tap to step, hold to scramble"],
    [["give"], "Hand off / keep on an option", ["G", "Space"]],
    [["away"], "Throw away"],
    [["scramble"], "Assisted scramble (again to close) / slide"],
    [["choose"], "Assisted: up, left, right, run", ["W/A/D", "↑", "←", "→", "↓"]],
    [["run"], "Assisted run (E once scrambled out)", ["R", "↑"]],
    [["plant", "slide"], "Set feet / slide past the line", ["↓", "Space"]],
  ]],
  ["At the line & after", [
    [["card"], "Show or hide / enlarge play card", ["W", "Tab"]],
    [["hear"], "Hear the call again"],
    [["adjust", "audible"], "Adjust menu / audible (1–9 pick)"],
    [["mike"], "Point the Mike (Shift+M back)", ["M", "Right-click"]],
    [["protect"], "Slide Lion ◀ / Ram ▶"],
    [["max"], "Max protect"],
    [["kill"], "Kill to second play"],
    [["count"], "Hard count / dummy call"],
    [["breakdown"], "Breakdown"],
    [["pause", "scrub", "slow"], "Replay: pause / scrub / half speed"],
    [["restart", "tape"], "Restart replay / teach tape"],
  ]],
  ["Situations & anytime", [
    [["timeout"], "Timeout / onside kick"],
    [["spike"], "Spike / kneel"],
    [["kick"], "Field goal / 4th-down punt"],
    [["tempo", "try"], "Hurry-up · extra point / two-point try"],
    [["cam", "lines"], "Switch camera / broadcast lines"],
    [["menu"], "Menu / controls"],
  ]],
];
export function legacyBindings(device, values = {}) {
  return withLegacy(device, values, folded(device, values));
}
// The older touch sheet has no hints, so these lines carry their own.
const FOLDED_TOUCH = { move: "Short drag steps, longer drag scrambles", scramble: "Assisted scramble: step up, get out or run" };
function folded(device, values) {
  const rows = bindingsFor(device, values).flatMap((g) => g.rows);
  if (device === "touch") return rows.map((r) => [r.gesture, FOLDED_TOUCH[r.id] || r.action]);
  const byId = new Map(rows.map((r) => [r.id, r]));
  return FOLDED.map(([title, lines]) => [
    title,
    lines.map(([ids, text, keys]) => {
      const own = ids.map((id) => byId.get(id)).filter(Boolean);
      const caps = keys || own.flatMap((r) => [...(r.gesture ? [SHORT[r.gesture] || r.gesture] : []), ...r.keys]);
      const away = ids.includes("away") && byId.get("away").gesture;
      const open = ids.includes("throwLit") && byId.get("throwLit").gesture;
      return [caps, away ? `${text} (or right-click)` : open ? `${text} (or click grass)` : text];
    }),
  ]);
}
