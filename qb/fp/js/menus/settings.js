// The settings the menu offers. Other parts of the game add their own here,
// at any time before or after the menu is up:
//
//   registerSetting({ id: "look-speed", group: "Controls", label: "Mouse sensitivity",
//     type: "range", min: 0.5, max: 2, step: 0.1, default: 1, format: (v) => `${v.toFixed(1)}x` });
//   settingValue("look-speed");
//   onSettingChange((id, value) => ...);
//
// A value is kept in this browser under its id unless the setting brings its
// own get() and set(). `override()` may give a value held for this visit
// until set() lets it go. This module touches no page, so it loads anywhere.

const STORE = "qb-fp:settings:v1";
export const GROUPS = ["Game", "Controls", "Audio", "Graphics"];
const TYPES = ["toggle", "choice", "range", "action"];

const registry = new Map();
const changed = new Set();
const listed = new Set();
let kept = null;

function store() {
  if (kept) return kept;
  try {
    const v = JSON.parse(globalThis.localStorage.getItem(STORE));
    kept = v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    kept = {};
  }
  return kept;
}
function keep(id, value) {
  if (value === undefined) delete store()[id];
  else store()[id] = value;
  try {
    globalThis.localStorage.setItem(STORE, JSON.stringify(kept));
  } catch {
    /* private mode: it lasts for this visit */
  }
}

const option = (o) => (Array.isArray(o) ? { value: o[0], label: String(o[1]) } : { value: o.value, label: String(o.label) });

// A value made to fit its setting, or undefined when it can't.
export function fitValue(def, v) {
  if (def.type === "toggle") return typeof v === "boolean" ? v : undefined;
  if (def.type === "choice") return def.options.some((o) => o.value === v) ? v : undefined;
  if (def.type === "range") {
    if (typeof v !== "number" || !Number.isFinite(v)) return undefined;
    const n = Math.round((Math.min(def.max, Math.max(def.min, v)) - def.min) / def.step);
    return Math.min(def.max, Number((def.min + n * def.step).toFixed(6)));
  }
  return undefined;
}

function normalize(spec) {
  if (!spec || typeof spec.id !== "string" || !spec.id) throw new Error("a setting needs an id");
  const def = { group: "Game", order: 100, ...spec, type: spec.type || spec.kind || "toggle" };
  if (!TYPES.includes(def.type)) throw new Error(`setting ${def.id}: unknown type ${def.type}`);
  if (!def.label) throw new Error(`setting ${def.id}: needs a label`);
  if (def.type === "choice") {
    def.options = (def.options || def.choices || []).map(option);
    if (def.options.length < 2) throw new Error(`setting ${def.id}: a choice needs two options or more`);
    if (def.default === undefined) def.default = def.options[0].value;
  } else if (def.type === "range") {
    def.min = Number.isFinite(def.min) ? def.min : 0;
    def.max = Number.isFinite(def.max) ? def.max : 1;
    if (!(def.max > def.min)) throw new Error(`setting ${def.id}: max must be above min`);
    if (!(def.step > 0)) def.step = (def.max - def.min) / 20;
    if (def.default === undefined) def.default = def.min;
    def.format ||= (v) => `${Math.round(((v - def.min) / (def.max - def.min)) * 100)}%`;
  } else if (def.type === "toggle") {
    if (def.default === undefined) def.default = false;
  } else if (typeof def.run !== "function") {
    throw new Error(`setting ${def.id}: an action needs run()`);
  }
  return def;
}

const tell = (set, ...args) => {
  for (const fn of [...set]) {
    try {
      fn(...args);
    } catch (e) {
      console.error(e);
    }
  }
};

// Adds a setting, or replaces the one with the same id. Returns a function
// that takes it away again.
export function registerSetting(spec) {
  const def = normalize(spec);
  registry.set(def.id, def);
  tell(listed);
  return () => {
    if (registry.get(def.id) !== def) return;
    registry.delete(def.id);
    tell(listed);
  };
}

export function settingValue(id) {
  const def = registry.get(id);
  if (!def || def.type === "action") return undefined;
  const v = fitValue(def, def.get ? def.get() : (def.override && def.override()) ?? store()[id]);
  return v === undefined ? def.default : v;
}

export function setSetting(id, value) {
  const def = registry.get(id);
  if (!def || def.type === "action") return undefined;
  const v = fitValue(def, value);
  if (v === undefined) return settingValue(id);
  if (v === settingValue(id)) return v;
  if (def.set) def.set(v);
  if (!def.get) keep(id, v);
  if (def.onChange) def.onChange(v);
  tell(changed, id, v);
  return v;
}

// Puts a setting back to its default. One whose default follows the device
// (`follows`) forgets what was kept, so it goes on following.
export function restoreSetting(id, value) {
  const def = registry.get(id);
  if (!def || !def.follows || def.get) return setSetting(id, value);
  const was = settingValue(id);
  if (def.set) def.set(def.default);
  keep(id, undefined);
  if (was !== def.default) {
    if (def.onChange) def.onChange(def.default);
    tell(changed, id, def.default);
  }
  return def.default;
}

// Says a value changed somewhere else, so an open settings screen follows.
export function settingChanged(id = null) {
  tell(changed, id, id === null ? undefined : settingValue(id));
}

export const hasSetting = (id) => registry.has(id);

const listen = (set) => (fn) => {
  set.add(fn);
  return () => set.delete(fn);
};
// fn(id, value) after any setting changes. Returns a function that stops it.
export const onSettingChange = listen(changed);
// fn() when a setting is added or taken away.
export const onSettingsListed = listen(listed);

// What to show now, as [{ name, items }], in the order of GROUPS and then as
// new groups arrived. `ctx` is { inGame, touch }.
export function settingGroups(ctx = {}) {
  const names = [...GROUPS];
  const by = new Map();
  for (const def of registry.values()) {
    if (def.when && !def.when(ctx)) continue;
    if (!names.includes(def.group)) names.push(def.group);
    if (!by.has(def.group)) by.set(def.group, []);
    by.get(def.group).push(def);
  }
  return names.filter((n) => by.has(n)).map((name) => ({ name, items: by.get(name).sort((a, b) => a.order - b.order) }));
}

// ------------------------------------------------------------ controls sheet

let controls = null;
// Replaces what the Controls screen lists. `source` is, or is a function
// returning, { keys: groups, touch: groups }. A group is [title, rows] or
// { title, rows }; a row is [[key, ...], does], [gesture, does] or
// { keys, gesture, action, hint }. A list left out keeps the menu's own.
export function registerControls(source) {
  controls = source || null;
}
export function controlsFor(kind, fallback) {
  const src = typeof controls === "function" ? controls() : controls;
  const list = src && src[kind];
  return controlGroups(Array.isArray(list) && list.length ? list : fallback);
}

// Any of the shapes above as [{ id, title, rows: [{ keys, gesture, action, hint }] }].
export function controlGroups(list, title = "") {
  if (!Array.isArray(list) || !list.length) return [];
  const isGroup = (g) => (Array.isArray(g) ? Array.isArray(g[1]) : !!(g && g.rows));
  if (!isGroup(list[0])) return controlGroups([[title, list]]);
  return list
    .map((g, i) => {
      const [name, rows] = Array.isArray(g) ? g : [g.title, g.rows];
      return {
        id: (!Array.isArray(g) && g.id) || `group-${i}`,
        title: name || "",
        rows: (rows || []).map((r) => {
          if (!Array.isArray(r)) return { keys: [].concat(r.keys || []).map(String), gesture: r.gesture || "", action: r.action || "", hint: r.hint || "" };
          return Array.isArray(r[0]) ? { keys: r[0].map(String), gesture: "", action: r[1], hint: "" } : { keys: [], gesture: r[0], action: r[1], hint: "" };
        }),
      };
    })
    .filter((g) => g.rows.length);
}

// ------------------------------------------------------------ credits

const credits = [];
// More lines for the Credits screen, "Subject: who and under what license".
export function registerCredits(...lines) {
  for (const line of lines.flat()) if (line && !credits.includes(line)) credits.push(String(line));
}
export const extraCredits = () => credits.slice();

// ------------------------------------------------------------ without an import

// The same registry for code built on a branch that doesn't have this file:
// window.fpMenus, and whatever was pushed on window.fpMenusQueue before it.
export function exposeMenus(win, more = {}) {
  const api = { register: registerSetting, get: settingValue, set: setSetting, changed: settingChanged, onChange: onSettingChange, controls: registerControls, credits: registerCredits, ...more };
  win.fpMenus = api;
  onSettingChange((id, value) => win.dispatchEvent(new CustomEvent("fp-setting-change", { detail: { id, value } })));
  const take = (spec) => {
    try {
      registerSetting(spec);
    } catch (e) {
      console.warn(e.message);
    }
  };
  const queued = Array.isArray(win.fpMenusQueue) ? win.fpMenusQueue : [];
  win.fpMenusQueue = { push: (...specs) => specs.forEach(take) };
  queued.forEach(take);
  win.dispatchEvent(new CustomEvent("fp-menus-ready", { detail: api }));
  return api;
}
