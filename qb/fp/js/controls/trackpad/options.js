// Trackpad feel: settings and bindings (see ../parts.js). No DOM.
export const SWIPE_ID = "trackpadSwipe";

export const OPTIONS = [
  {
    id: SWIPE_ID,
    kind: "choice",
    label: "Two-finger swipe to look",
    hint: "Swiping sideways on a trackpad turns the view.",
    default: "on",
    choices: [
      { value: "on", label: "On" },
      { value: "reversed", label: "Reversed" },
      { value: "off", label: "Off" },
    ],
    device: "desktop",
  },
];

const on = (values) => !values || values[SWIPE_ID] !== "off";

export function bindings(device, values, groups) {
  if (device === "touch" || !on(values)) return groups;
  // ("scroll" is the word the menus draw a wheel for.)
  const row = { id: SWIPE_ID, keys: [], gesture: "Two-finger scroll", action: "Look around on a trackpad", hint: "Swipe left or right" };
  return groups.map((g) => {
    if (g.id !== "basics") return g;
    const rows = [...g.rows];
    const at = rows.findIndex((r) => r.id === "look");
    rows.splice(at < 0 ? rows.length : at + 1, 0, row);
    return { ...g, rows };
  });
}

// The older sheet has no room for another line, so this joins the look line.
export function legacy(device, values, sheet) {
  if (device === "touch" || !on(values)) return sheet;
  return sheet.map(([title, lines]) => [title, lines.map(([caps, text]) => [caps, text === "Look around" ? "Look around (or two-finger swipe)" : text])]);
}
