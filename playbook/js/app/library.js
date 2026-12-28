// The coach's own plays, kept in this browser. Each play is one storage entry,
// so saving an edit writes that play and nothing else, and one bad entry can
// never take the others with it. The page may be open in several tabs, so every
// write first checks that the stored play is still the one this tab last saw.
import { clonePlay, MAX_NAME, nameWith, parsePlay } from "../sim/schema.js";
import { snapPlay } from "./grid.js";

export const PLAY_PREFIX = "playbook.play.";
export const BAD_PREFIX = "playbook.unreadable.";
export const SETTINGS_KEY = "playbook.settings";
export const TAB_KEY = "playbook.open";
const VERSION = 1;
const PLAY_ID = /^[a-z0-9_-]{1,64}$/i;
const SAVE_DELAY = 250;

const isFull = (err) => err && (err.name === "QuotaExceededError" || err.name === "NS_ERROR_DOM_QUOTA_REACHED" || err.code === 22);

const inOrder = (a, b) => a.made - b.made || (a.id < b.id ? -1 : 1);

let serial = 0;
export function newPlayId() {
  serial += 1;
  return `mine_${Date.now().toString(36)}_${serial.toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
}

export function uniqueName(name, taken) {
  const base = name.trim().slice(0, MAX_NAME) || "Untitled Play";
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const next = nameWith(base, ` ${n}`);
    if (!taken.has(next)) return next;
  }
}

// A play this tab can still bring back is in the list again, as `back`, because
// another tab did that. Returns what is left to bring back here: nothing, or, when
// the other tab started from an older version, this one as a play of its own.
export function leftToBring(gone, back) {
  if (back.backAt >= gone.at) return null;
  const id = newPlayId();
  return { ...gone, id, play: { ...gone.play, id } };
}

// The next free number after the one a name has: "My Play 3" makes "My Play 4".
function nextName(name, taken) {
  const [, stem, n] = /^(.*\S) (\d{1,3})$/.exec(name) || [name, name, 1];
  for (let k = Number(n) + 1; ; k++) {
    const next = nameWith(stem, ` ${k}`);
    if (!taken.has(next)) return next;
  }
}

// `openStorage` returns the browser's storage, and may throw where it is turned
// off; `openTabStorage` the same for this tab alone. `schedule` runs a save a
// moment later. `onStatus` hears "saving", "saved", "full" or "blocked".
//   isHeld(id)         true while that play must not change on screen
//   onOutside(list, renamed)
//                      plays other tabs changed: [{ id, before, after }], where
//                      `after` is null for one that was deleted, and new plays
//                      of this tab that took another name because one of those
//                      has it: [{ id, from, to }]
//   onClash(clash)     a play changed both here and in another tab:
//                      { id, name, copy, deleted }, where `copy` is the new play
//                      holding this tab's version, or null when this tab had
//                      deleted it and it stays because of the other's changes
export function createLibrary({
  openStorage,
  openTabStorage = () => null,
  schedule = (fn, ms) => setTimeout(fn, ms),
  cancel = (t) => clearTimeout(t),
  now = () => Date.now(),
  onStatus = () => {},
  isHeld = () => false,
  onOutside = () => {},
  onClash = () => {},
}) {
  // { id, play, made, at, backAt, from }: when it was made and last changed, the
  // same `at` of the version it was last brought back from, and its starter.
  const entries = new Map();
  const unsaved = new Set();
  // The text each play had in storage when this tab last read or wrote it.
  const seen = new Map();
  // Plays added in this tab that still have the name the page chose for them.
  const namedHere = new Set();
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
    const at = Number.isFinite(rec.at) ? rec.at : made;
    const backAt = Number.isFinite(rec.backAt) ? rec.backAt : made;
    return { id, play, made, at, backAt, from: typeof rec.from === "string" ? rec.from : null };
  }

  const storedText = (id) => storage.getItem(PLAY_PREFIX + id);
  const seenText = (id) => seen.get(id) ?? null;
  const storedKeys = () => Array.from({ length: storage.length }, (_, i) => storage.key(i)).filter((k) => k && k.startsWith(PLAY_PREFIX));

  // Stored plays this tab has not read.
  function strangers() {
    try {
      return storedKeys().map((k) => k.slice(PLAY_PREFIX.length)).filter((id) => !seen.has(id));
    } catch {
      return [];
    }
  }

  function readSettings() {
    try {
      const raw = JSON.parse(storage.getItem(SETTINGS_KEY) || "{}");
      if (raw && typeof raw === "object" && !Array.isArray(raw)) settings = raw;
    } catch {
      settings = {};
    }
  }

  // Reads everything stored. An entry that cannot be read is set aside under
  // another name, never drawn and never deleted.
  function load() {
    let keys = [];
    try {
      storage = openStorage();
      if (!storage) throw new Error("no storage");
      keys = storedKeys();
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
        else {
          found.push(entry);
          seen.set(entry.id, text);
        }
      } catch {
        unreadable += 1;
        setAside(key, text);
      }
    }
    found.sort(inOrder);
    for (const e of found) entries.set(e.id, e);
    readSettings();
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

  // The text to store for a play, and the play as a reload would read it back,
  // so one that could not be opened again is never what gets stored.
  function pack(e) {
    const text = JSON.stringify({ version: VERSION, made: e.made, at: e.at, backAt: e.backAt, from: e.from, play: e.play });
    return { text, play: readEntry(PLAY_PREFIX + e.id, text).play };
  }

  function writeEntry(id) {
    const e = entries.get(id);
    if (!e) {
      storage.removeItem(PLAY_PREFIX + id);
      seen.delete(id);
      return;
    }
    const { text } = pack(e);
    storage.setItem(PLAY_PREFIX + id, text);
    seen.set(id, text);
  }

  // The play another tab stored, or null when there is none this page can read.
  function readOutside(id, text) {
    if (text === null) return null;
    try {
      const entry = readEntry(PLAY_PREFIX + id, text);
      return entry === "newer" ? null : entry;
    } catch {
      return null;
    }
  }

  function take(id, text, entry) {
    if (entry) entries.set(id, entry);
    else entries.delete(id);
    if (text === null) seen.delete(id);
    else seen.set(id, text);
  }

  // This tab and another one both changed a play. The other tab's stays where it
  // is and this tab's becomes a play of its own, so neither is lost.
  function part(id, text) {
    const mine = entries.get(id);
    const theirs = readOutside(id, text);
    const kept = mine && pack(mine).play;
    take(id, text, theirs);
    unsaved.delete(id);
    if (!mine) return text === null ? null : { id, name: theirs?.play.name || "", copy: null, deleted: false };
    if (theirs && JSON.stringify(theirs.play) === JSON.stringify(kept)) return null;
    const { name } = mine.play;
    const copyId = newPlayId();
    const taken = new Set([...entries.values()].map((e) => e.play.name));
    const copy = { ...mine, id: copyId, made: now(), play: { ...mine.play, id: copyId, name: text === null ? uniqueName(name, taken) : uniqueName(nameWith(name, " copy"), taken) } };
    entries.set(copyId, copy);
    namedHere.add(copyId);
    unsaved.add(copyId);
    return { id, name, copy, deleted: text === null };
  }

  // Two tabs can choose the same name for a new play at the same moment. The one
  // made later takes another, in the tab that made it, so both tabs agree. A play
  // another tab brought back is not a second one.
  function settleNames(changes) {
    const renamed = [];
    for (const { before, after } of changes) {
      // Another tab may also have just moved its own play onto this name.
      if (!after || (before && before.play.name === after.play.name)) continue;
      for (const id of namedHere) {
        const e = entries.get(id);
        if (!e || id === after.id || e.play.name !== after.play.name || e.made < after.made || (e.made === after.made && id < after.id)) continue;
        const from = e.play.name;
        const to = nextName(from, names());
        e.play = { ...e.play, name: to };
        touch(id);
        renamed.push({ id, from, to });
      }
    }
    return renamed;
  }

  // Takes in what other tabs have saved, for some plays or for all of them.
  // Returns the ones that have to wait because they are being used here.
  function sync(ids = null) {
    const waiting = [];
    if (!storage) return waiting;
    const changes = [];
    try {
      const look = ids || new Set([...storedKeys().map((k) => k.slice(PLAY_PREFIX.length)), ...seen.keys()]);
      for (const id of look) {
        const text = storedText(id);
        // One this tab has changed too is sorted out when that change is saved.
        if (text === seenText(id) || unsaved.has(id)) continue;
        if (isHeld(id)) {
          waiting.push(id);
          continue;
        }
        const after = readOutside(id, text);
        if (text !== null && !after) continue;
        const before = entries.get(id) || null;
        take(id, text, after);
        changes.push({ id, before, after });
      }
    } catch {
      // Storage was turned off since the page opened; the next save says so.
    }
    if (changes.length) onOutside(changes, settleNames(changes));
    // One of them may have made room for what could not be saved here.
    if (changes.length && status === "full" && unsaved.size) wait();
    return waiting;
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
    // A new play of another tab may have the name this one is about to store.
    if ([...unsaved].some((id) => namedHere.has(id) && !seen.has(id))) sync(strangers());
    let trouble = null;
    const clashes = [];
    // Deleted plays go first, since they may make room for the others.
    for (let id of [...unsaved].sort((a, b) => entries.has(a) - entries.has(b))) {
      try {
        const text = storedText(id);
        if (text !== seenText(id)) {
          const clash = part(id, text);
          if (clash) clashes.push(clash);
          if (!clash?.copy) continue;
          id = clash.copy.id;
        }
        writeEntry(id);
        unsaved.delete(id);
      } catch (err) {
        trouble = isFull(err) ? "full" : "blocked";
      }
    }
    report(trouble || "saved");
    for (const clash of clashes) onClash(clash);
    return status;
  }

  function wait() {
    if (timer !== null) cancel(timer);
    timer = schedule(() => {
      timer = null;
      if (!busy) flush();
    }, SAVE_DELAY);
  }

  const names = () => new Set([...entries.values()].map((e) => e.play.name));

  function touch(id) {
    unsaved.add(id);
    if (storage && status !== "full") report("saving");
    wait();
  }

  // The ids to open first, best first: the play this tab had, then the last one
  // opened in any tab.
  function lastPlays() {
    let mine = null;
    try {
      mine = openTabStorage()?.getItem(TAB_KEY);
    } catch {
      // The tab's own memory is turned off.
    }
    return [mine, settings.lastPlay].filter((id) => typeof id === "string");
  }

  function saveSetting(key, value) {
    if (storage) readSettings();
    if (settings[key] === value) return;
    settings = { ...settings, version: VERSION, [key]: value };
    try {
      storage?.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // A lost preference is not worth a warning; the plays have their own.
    }
  }

  return {
    load,
    flush,
    sync,
    lastPlays,
    // Oldest first, so every tab lists them the same way.
    list: () => [...entries.values()].sort(inOrder),
    get: (id) => entries.get(id) || null,
    has: (id) => entries.has(id),
    names,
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
    // `named` is true when a person chose the name.
    add(play, { from = null, id = newPlayId(), made = now(), named = false } = {}) {
      const kept = clonePlay(play);
      kept.id = id;
      entries.set(id, { id, play: kept, made, at: made, backAt: made, from });
      if (!named) namedHere.add(id);
      touch(id);
      return entries.get(id);
    },
    update(id, play) {
      const e = entries.get(id);
      if (!e) return;
      if (play.name !== e.play.name) namedHere.delete(id);
      e.play = clonePlay(play);
      e.play.id = id;
      e.at = now();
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
      const at = now();
      entries.set(entry.id, { ...entry, at, backAt: at });
      touch(entry.id);
    },
    // Restores a play deleted a while ago and returns it. One that is in the list
    // again stays as it is, since it may be newer. A play made since may have its
    // name, and then it takes the next number.
    bringBack(entry) {
      if (entries.has(entry.id)) return entries.get(entry.id);
      const { name } = entry.play;
      const taken = names();
      const back = { ...entry, backAt: entry.at, play: taken.has(name) ? { ...entry.play, name: nextName(name, taken) } : entry.play };
      entries.set(back.id, back);
      touch(back.id);
      return back;
    },
    setting: (key) => settings[key],
    rememberPlay(id) {
      try {
        openTabStorage()?.setItem(TAB_KEY, id);
      } catch {
        // Without it a reload opens the last play opened in any tab.
      }
      saveSetting("lastPlay", id);
    },
    saveSetting,
  };
}
