// Which day the Daily is on, for a page that may stay open past midnight.
// The page's today moves; a game keeps the date it was started with.
import { todayKey } from "../sim/game.js";

const DAY_MS = 86400000;
export const WATCH_MS = 30000;

const utcOf = (key) => {
  const [y, m, d] = key.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
};
const keyOf = (ms) => new Date(ms).toISOString().slice(0, 10);

// `key` when it is a real calendar date written YYYY-MM-DD, else null.
export function validDateKey(key) {
  if (typeof key !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(key)) return null;
  const ms = utcOf(key);
  return Number.isFinite(ms) && keyOf(ms) === key ? key : null;
}

// The date `n` days after `key` (before it when n is negative).
export const shiftDay = (key, n) => keyOf(utcOf(key) + n * DAY_MS);

// `pinned`: a date asked for in the address. A valid one holds for good; any
// other is ignored.
export function createDailyClock({ pinned = null, now = () => new Date(), warn = (text) => console.warn(text) } = {}) {
  const held = validDateKey(pinned);
  if (pinned && !held) warn(`Ignoring ?date=${pinned}: use a real date written YYYY-MM-DD.`);
  const today = () => held || todayKey(now());

  // Calls onChange(day, before) once each time the day turns. A sleeping
  // laptop or a changed time zone outlasts any one timer set for midnight,
  // so the clock is read again whenever the page comes back into view.
  function watch(onChange, { win = globalThis.window, doc = globalThis.document, every = WATCH_MS, timers = globalThis } = {}) {
    if (held || !win || !doc) return () => {};
    let seen = today();
    const check = () => {
      if (doc.hidden) return;
      const day = today();
      if (day === seen) return;
      const before = seen;
      seen = day;
      onChange(day, before);
    };
    doc.addEventListener("visibilitychange", check);
    win.addEventListener("focus", check);
    win.addEventListener("pageshow", check);
    const timer = timers.setInterval(check, every);
    return () => {
      doc.removeEventListener("visibilitychange", check);
      win.removeEventListener("focus", check);
      win.removeEventListener("pageshow", check);
      timers.clearInterval(timer);
    };
  }

  return { pinned: !!held, today, watch };
}

// ------------------------------------------------------------ saved days across tabs

const isMap = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const text = (v) => (v === undefined ? undefined : JSON.stringify(v));
const texts = (map) => Object.fromEntries(Object.entries(isMap(map) ? map : {}).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, text(v)]));

// One map of days from this tab's and the stored one. `base`: what this tab
// last saw stored, as text. A day this tab left alone takes the stored value;
// a day it changed keeps its own, unless `wins(stored)` holds for the stored one.
export function mergeDays(mine, stored, base = {}, wins = () => false) {
  const a = isMap(mine) ? mine : {};
  const b = isMap(stored) ? stored : {};
  const out = {};
  for (const k of new Set([...Object.keys(b), ...Object.keys(a)])) {
    const changed = text(a[k]) !== base[k];
    const v = changed && !(b[k] && wins(b[k])) ? a[k] : b[k];
    if (v !== undefined) out[k] = v;
  }
  return out;
}

// Keeps `prefs` in step with what other tabs saved under `key`.
// `maps`: fields holding one entry per day. `slots`: fields holding one entry.
// A finished result already stored stays: the first finish counts.
export function createDaySync(prefs, key, { maps = ["daily"], slots = [], storage = () => globalThis.localStorage } = {}) {
  const base = {};
  const note = () => {
    for (const f of maps) base[f] = texts(prefs[f]);
    for (const f of slots) base[f] = text(prefs[f]);
  };
  note();
  const read = () => {
    try {
      const v = JSON.parse(storage().getItem(key));
      return isMap(v) ? v : null;
    } catch {
      return null;
    }
  };
  const finished = (d) => !!d.done;

  // Takes in what other tabs saved. True when anything here changed.
  function pull() {
    const stored = read();
    if (!stored) return false;
    let moved = false;
    for (const f of maps) {
      if (!isMap(prefs[f]) && !isMap(stored[f])) continue;
      const next = mergeDays(prefs[f], stored[f], base[f], f === "daily" ? finished : undefined);
      if (text(texts(next)) !== text(texts(prefs[f]))) {
        moved = true;
        prefs[f] = next;
      }
      base[f] = texts(stored[f]);
    }
    for (const f of slots) {
      if (text(prefs[f]) === base[f] && text(stored[f]) !== base[f]) {
        moved = true;
        if (stored[f] === undefined) delete prefs[f];
        else prefs[f] = stored[f];
      }
      base[f] = text(stored[f]);
    }
    return moved;
  }

  // Writes `prefs` with other tabs' days kept. Throws as setItem does.
  function save() {
    pull();
    storage().setItem(key, JSON.stringify(prefs));
    note();
  }

  function watch(onChange, win = globalThis.window) {
    if (!win) return () => {};
    const heard = (ev) => {
      if (ev.key === key && pull()) onChange();
    };
    win.addEventListener("storage", heard);
    return () => win.removeEventListener("storage", heard);
  }

  return { pull, save, watch };
}
