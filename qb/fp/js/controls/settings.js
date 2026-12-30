// The player's own control settings: how fast the view turns, which way is
// up, how long a hold takes to become a lob. The defaults play the way the
// game always has, except that a right-click no longer throws the ball away
// unless asked for: a trackpad makes one by accident too easily. Kept apart
// from the rest of first person's settings.

import { withOptions, withLobHold } from "./parts.js";

export const CONTROLS_STORE = "qb-fp:controls:v1";

const times = (v) => `${v.toFixed(1)}×`;
const pick = (...pairs) => pairs.map(([value, label]) => ({ value, label }));

export const LOB_HOLD = Object.freeze(withLobHold({ quick: 200, standard: 260, relaxed: 360 }));

export const OPTIONS = Object.freeze(withOptions([
  { id: "sensitivity", kind: "range", label: "Look sensitivity", hint: "How far the view turns for the same movement.", default: 1, min: 0.5, max: 2, step: 0.1, format: times, device: "all", stops: [0.6, 0.8, 1, 1.3, 1.6, 2] },
  { id: "invertY", kind: "toggle", label: "Invert look", hint: "Moving up looks down.", default: false, device: "all" },
  { id: "lobHold", kind: "choice", label: "Hold for a lob", hint: "How long to hold before a throw becomes a lob.", default: "standard", choices: pick(["quick", "Quick"], ["standard", "Standard"], ["relaxed", "Relaxed"]), device: "all" },
  { id: "clickAway", kind: "choice", label: "Click on open field", hint: "Whether a click away from every receiver throws to the highlighted one.", default: "anywhere", choices: pick(["anywhere", "Throws to lit receiver"], ["near", "Does nothing"]), device: "desktop" },
  { id: "rightClickAway", kind: "toggle", label: "Right-click throws away", hint: "Right-clicking in play throws the ball away. T always does.", default: false, device: "desktop" },
  { id: "dragStyle", kind: "choice", label: "Drag to look", hint: "Whether your head or the field follows your finger.", default: "steer", choices: pick(["steer", "Head follows"], ["grab", "Field follows"]), device: "touch" },
  { id: "touchStick", kind: "toggle", label: "Movement stick", hint: "A stick in the corner: push lightly to step in the pocket, firmly to scramble.", default: true, device: "touch" },
  { id: "moveRelative", kind: "choice", label: "Forward moves me", hint: "Whether forward means downfield or wherever you are looking.", default: "field", choices: pick(["field", "Downfield"], ["view", "Where I look"]), device: "all" },
  { id: "openingTurn", kind: "toggle", label: "Auto-turn toward play at snap", hint: "The view can turn toward the play at the snap when your reads are off to one side.", default: true, device: "all" },
]));

const BY_ID = new Map(OPTIONS.map((o) => [o.id, o]));
const listed = (o, device) => (device === "all" || o.device === "all" || o.device === device) && (!o.shown || !!o.shown());

// A value fit for the option, or undefined when it can't be made one.
export function cleanValue(id, value) {
  const o = BY_ID.get(id);
  if (!o) return undefined;
  if (o.kind === "toggle") {
    if (typeof value === "boolean") return value;
    if (value === "on" || value === "true") return true;
    if (value === "off" || value === "false") return false;
    return undefined;
  }
  if (o.kind === "choice") return o.choices.some((c) => c.value === value) ? value : undefined;
  const n = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  if (typeof n !== "number" || !Number.isFinite(n)) return undefined;
  const stepped = o.min + Math.round((Math.min(o.max, Math.max(o.min, n)) - o.min) / o.step) * o.step;
  return Math.round(stepped * 100) / 100;
}

export function createControlSettings(storage = null) {
  const values = Object.fromEntries(OPTIONS.map((o) => [o.id, o.default]));
  const listeners = new Set();
  try {
    const saved = JSON.parse((storage && storage.getItem(CONTROLS_STORE)) || "{}");
    if (saved && typeof saved === "object") {
      for (const o of OPTIONS) {
        const v = cleanValue(o.id, saved[o.id]);
        if (v !== undefined) values[o.id] = v;
      }
    }
  } catch {
    /* unreadable or private: the defaults */
  }
  const save = () => {
    try {
      const changed = Object.fromEntries(OPTIONS.filter((o) => values[o.id] !== o.default).map((o) => [o.id, values[o.id]]));
      if (storage) storage.setItem(CONTROLS_STORE, JSON.stringify(changed));
    } catch {
      /* private mode */
    }
  };
  const tell = (id, value) => {
    for (const fn of [...listeners]) fn({ id, value });
  };
  const api = {
    values,
    get: (id) => values[id],
    set(id, value) {
      const v = cleanValue(id, value);
      if (v === undefined) return values[id];
      if (v !== values[id]) {
        values[id] = v;
        save();
        tell(id, v);
      }
      return v;
    },
    reset() {
      for (const o of OPTIONS) values[o.id] = o.default;
      save();
      tell(null, null);
    },
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    list(device = "all") {
      return OPTIONS.filter((o) => listed(o, device)).map(({ stops, shown, ...o }) => ({
        ...o,
        value: values[o.id],
        ...(o.choices ? { choices: o.choices.map((c) => ({ ...c })) } : {}),
      }));
    },
    // The same settings in the shape of the older settings sheet: one row of choices each.
    legacy(device = "all") {
      return OPTIONS.filter((o) => listed(o, device)).map((o) => {
        const now = values[o.id];
        const set = (v) => api.set(o.id, v);
        if (o.kind === "toggle") return { label: o.label, value: now ? "on" : "off", options: [["on", "On"], ["off", "Off"]], set };
        if (o.kind === "choice") return { label: o.label, value: now, options: o.choices.map((c) => [c.value, c.label]), set };
        const all = o.stops || [o.min, o.default, o.max].filter((v, i, a) => a.indexOf(v) === i);
        const stops = all.includes(now) ? all : [...all, now].sort((a, b) => a - b);
        return { label: o.label, value: String(now), options: stops.map((v) => [String(v), o.format ? o.format(v) : String(v)]), set };
      });
    },
  };
  return api;
}
