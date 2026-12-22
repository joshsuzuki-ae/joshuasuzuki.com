// The coach's own plays, kept in this browser. Each play is one storage entry,
// so saving an edit writes that play and nothing else, and one bad entry can
// never take the others with it.
import { clonePlay, parsePlay } from "../sim/schema.js";
import { snapPlay } from "./grid.js";

export const PLAY_PREFIX = "playbook.play.";
export const BAD_PREFIX = "playbook.unreadable.";
export const SETTINGS_KEY = "playbook.settings";
const VERSION = 1;
const PLAY_ID = /^[a-z0-9_-]{1,64}$/i;
const SAVE_DELAY = 250;

const isFull = (err) => err && (err.name === "QuotaExceededError" || err.name === "NS_ERROR_DOM_QUOTA_REACHED" || err.code === 22);

let serial = 0;
export function newPlayId() {
  serial += 1;
  return `mine_${Date.now().toString(36)}_${serial.toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
}

export function uniqueName(name, taken) {
  const base = name.trim().slice(0, 48) || "Untitled Play";
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const tail = ` ${n}`;
    const next = base.slice(0, 48 - tail.length) + tail;
    if (!taken.has(next)) return next;
  }
}

// `openStorage` returns the browser's storage, and may throw where it is turned
// off. `schedule` runs a save a moment later. `onStatus` hears "saving",
// "saved", "full" or "blocked".
export function createLibrary({ openStorage, schedule = (fn, ms) => setTimeout(fn, ms), cancel = (t) => clearTimeout(t), now = () => Date.now(), onStatus = () => {} }) {
  const entries = new Map();
  const unsaved = new Set();
  let storage = null;
  let timer = null;
  let busy = false;
  let status = "saved";
  let settings = {};
  let unreadable = 0;
  let newer = 0;

  const report = (next) => {
    status = next;
    onStatus(next);
  };

  function readEntry(key, text) {
    const id = key.slice(PLAY_PREFIX.length);
    if (!PLAY_ID.test(id)) throw new Error("bad id");
    const rec = JSON.parse(text);
    if (rec && typeof rec === "object" && typeof rec.version === "number" && rec.version > VERSION) return "newer";
    if (!rec || rec.version !== VERSION) throw new Error("bad version");
    const play = snapPlay(parsePlay(rec.play));
    play.id = id;
    const made = Number.isFinite(rec.made) ? rec.made : 0;
    return { id, play, made, from: typeof rec.from === "string" ? rec.from : null };
  }

  // Reads everything stored. An entry that cannot be read is set aside under
  // another name, never drawn and never deleted.
  function load() {
    let keys = [];
    try {
      storage = openStorage();
      if (!storage) throw new Error("no storage");
      keys = Array.from({ length: storage.length }, (_, i) => storage.key(i)).filter((k) => k && k.startsWith(PLAY_PREFIX));
    } catch {
      storage = null;
      report("blocked");
      return;
    }
    const found = [];
    for (const key of keys) {
      let text = null;
      try {
        text = storage.getItem(key);
        const entry = readEntry(key, text);
        if (entry === "newer") newer += 1;
        else found.push(entry);
      } catch {
        unreadable += 1;
        setAside(key, text);
      }
    }
    found.sort((a, b) => a.made - b.made || (a.id < b.id ? -1 : 1));
    for (const e of found) entries.set(e.id, e);
    try {
      const raw = JSON.parse(storage.getItem(SETTINGS_KEY) || "{}");
      if (raw && typeof raw === "object" && !Array.isArray(raw)) settings = raw;
    } catch {
      settings = {};
    }
  }

  function setAside(key, text) {
    if (typeof text !== "string") return;
    try {
      storage.setItem(BAD_PREFIX + key.slice(PLAY_PREFIX.length), text);
      storage.removeItem(key);
    } catch {
      // Storage is full: the entry stays where it is and is skipped again next time.
    }
  }

  function writeEntry(id) {
    const e = entries.get(id);
    const key = PLAY_PREFIX + id;
    if (!e) {
      storage.removeItem(key);
      return;
    }
    const text = JSON.stringify({ version: VERSION, made: e.made, from: e.from, play: e.play });
    // Read back through the same check a reload uses, so a play that could not
    // be opened again is never what gets stored.
    readEntry(key, text);
    storage.setItem(key, text);
  }

  // Writes everything waiting. Called by the timer, and at once when the page is
  // being left.
  function flush() {
    if (timer !== null) {
      cancel(timer);
      timer = null;
    }
    if (!unsaved.size) return status;
    if (!storage) {
      report("blocked");
      return status;
    }
    let trouble = null;
    for (const id of [...unsaved]) {
      try {
        writeEntry(id);
        unsaved.delete(id);
      } catch (err) {
        trouble = isFull(err) ? "full" : "blocked";
      }
    }
    report(trouble || "saved");
    return status;
  }

  function wait() {
    if (timer !== null) cancel(timer);
    timer = schedule(() => {
      timer = null;
      if (!busy) flush();
    }, SAVE_DELAY);
  }

  function touch(id) {
    unsaved.add(id);
    if (storage && status !== "full") report("saving");
    wait();
  }

  return {
    load,
    flush,
    list: () => [...entries.values()],
    get: (id) => entries.get(id) || null,
    has: (id) => entries.has(id),
    names: () => new Set([...entries.values()].map((e) => e.play.name)),
    get status() {
      return status;
    },
    get unreadable() {
      return unreadable;
    },
    get newer() {
      return newer;
    },
    // While a finger or the mouse is down nothing is written; the save waits for
    // the gesture to end.
    setBusy(on) {
      busy = on;
      if (!on && unsaved.size && timer === null) wait();
    },
    add(play, { from = null, id = newPlayId(), made = now() } = {}) {
      const kept = clonePlay(play);
      kept.id = id;
      entries.set(id, { id, play: kept, made, from });
      touch(id);
      return entries.get(id);
    },
    update(id, play) {
      const e = entries.get(id);
      if (!e) return;
      e.play = clonePlay(play);
      e.play.id = id;
      touch(id);
    },
    remove(id) {
      const e = entries.get(id);
      if (!e) return null;
      entries.delete(id);
      touch(id);
      return e;
    },
    restore(entry) {
      entries.set(entry.id, entry);
      touch(entry.id);
    },
    setting: (key) => settings[key],
    saveSetting(key, value) {
      if (settings[key] === value) return;
      settings = { ...settings, version: VERSION, [key]: value };
      try {
        storage?.setItem(SETTINGS_KEY, JSON.stringify(settings));
      } catch {
        // A lost preference is not worth a warning; the plays have their own.
      }
    },
  };
}
