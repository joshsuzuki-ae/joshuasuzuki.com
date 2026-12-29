// First Person's interface sounds and volume settings: the small surface the
// menus and the HUD use. Safe to import anywhere; until the game attaches its
// mixer (index.js) cues are silent and volumes are only kept.
//
// Without an import: dispatch CustomEvent("fp-audio-cue", { detail: { cue } })
// on window or any element, put data-audio-cue="<cue>" (or "none") on a
// control, and read window.fpAudio.
import { CUES, cueGap, isCue } from "./synth.js";

export { CUES };

export const CHANNELS = Object.freeze([
  { id: "master", label: "Volume", hint: "Everything you hear" },
  { id: "voice", label: "Voices", hint: "The coach on the radio and the quarterback" },
  { id: "crowd", label: "Crowd", hint: "The stadium and its reactions" },
  { id: "effects", label: "Effects", hint: "The ball, hits, footsteps, whistles and weather" },
  { id: "ui", label: "Interface", hint: "Menu and button sounds" },
].map(Object.freeze));

export const STORE_KEY = "qb-fp:audio:v1";
const IDS = CHANNELS.map((c) => c.id);
const known = (id) => IDS.includes(id);
const clamp01 = (v) => Math.max(0, Math.min(1, v));

// Slider position to gain: half way is about -12 dB.
export const gainOf = (v) => clamp01(v) ** 2;

function defaultStore() {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function createUiAudio({ store = defaultStore(), target = typeof window !== "undefined" ? window : null, now = () => (typeof performance !== "undefined" ? performance.now() : Date.now()) } = {}) {
  const volumes = Object.fromEntries(IDS.map((id) => [id, 1]));
  try {
    const saved = JSON.parse((store && store.getItem(STORE_KEY)) || "null");
    if (saved && saved.volumes) for (const id of IDS) if (Number.isFinite(saved.volumes[id])) volumes[id] = clamp01(saved.volumes[id]);
  } catch {
    /* unreadable: the designed mix */
  }
  const subs = new Set();
  const last = new Map();
  let backend = null;
  let explicitAt = -1e9;
  let auto = null;

  const snapshot = () => ({ enabled: api.enabled, volumes: { ...volumes } });
  function changed(save = true) {
    if (save) {
      try {
        if (store) store.setItem(STORE_KEY, JSON.stringify({ volumes }));
      } catch {
        /* private mode */
      }
    }
    if (backend) backend.apply(volumes);
    const s = snapshot();
    for (const fn of [...subs]) fn(s);
    if (target && typeof CustomEvent === "function") target.dispatchEvent(new CustomEvent("fp-audio-change", { detail: s }));
  }

  function sound(name, opts) {
    if (!isCue(name) || !backend || !backend.enabled()) return false;
    if (volumes.ui <= 0 || volumes.master <= 0) return false;
    const t = now();
    if (t - (last.get(name) ?? -1e9) < cueGap(name)) return false;
    if (!backend.play(name, opts)) return false;
    last.set(name, t);
    return true;
  }

  const api = {
    cue(name) {
      if (!isCue(name)) return false;
      explicitAt = now();
      auto = null;
      return sound(name);
    },
    getVolume(id = "master") {
      return known(id) ? volumes[id] : 0;
    },
    setVolume(id, value) {
      if (!known(id)) return 0;
      const v = Number(value);
      if (value === null || value === "" || !Number.isFinite(v)) return volumes[id];
      const next = Math.round(clamp01(v) * 1000) / 1000;
      if (next !== volumes[id]) {
        volumes[id] = next;
        changed();
      }
      return next;
    },
    get enabled() {
      return backend ? !!backend.enabled() : true;
    },
    setEnabled(on) {
      if (backend) backend.setEnabled(!!on);
      return api.enabled;
    },
    resetVolumes() {
      for (const id of IDS) volumes[id] = 1;
      changed();
    },
    onChange(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    get status() {
      return backend ? backend.status() : "locked";
    },
    // `compact` sets the rows after the first two abreast.
    createControls({ channels = IDS, compact = false } = {}) {
      const root = buildControls(api, channels.filter(known), (id, v) => {
        if (id === "ui" || id === "master" || !backend || !backend.preview || !backend.preview(id)) sound("adjust", { rate: 0.8 + v * 0.5 });
      });
      if (compact) root.classList.add("compact");
      return root;
    },
  };

  // What the game's own audio layer uses.
  const inner = {
    attach(b) {
      backend = b;
      if (b) b.apply(volumes);
    },
    changed: () => changed(false),
    // A guessed cue: it waits for the end of this event, so an explicit one wins.
    auto(name, rank = 1) {
      if (!isCue(name) || now() - explicitAt < 30) return;
      if (auto) {
        if (rank >= auto.rank) auto = { ...auto, name, rank };
        return;
      }
      auto = { name, rank };
      setTimeout(() => {
        const a = auto;
        auto = null;
        if (a && now() - explicitAt >= 30) sound(a.name);
      }, 0);
    },
    play: sound,
    get recent() {
      return now() - Math.max(explicitAt, ...last.values(), -1e9);
    },
  };
  return { api, inner };
}

function buildControls(api, ids, feedback) {
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };
  const root = el("div", "fp-audio");
  root.setAttribute("data-audio-cue", "none");
  root.setAttribute("role", "group");
  root.setAttribute("aria-label", "Volume");
  const rows = ids.map((id) => {
    const ch = CHANNELS.find((c) => c.id === id);
    const row = el("label", "fp-audio-row");
    row.dataset.channel = id;
    row.title = ch.hint;
    const input = el("input", "fp-audio-slider");
    input.type = "range";
    input.min = "0";
    input.max = "100";
    input.step = "5";
    input.setAttribute("aria-label", ch.label);
    const out = el("output", "fp-audio-value");
    out.setAttribute("aria-hidden", "true");
    input.addEventListener("input", () => feedback(id, api.setVolume(id, input.value / 100)));
    // Home, End and the page keys stay with the slider.
    input.addEventListener("keydown", (ev) => {
      if (/^(Home|End|PageUp|PageDown|Arrow)/.test(ev.key)) ev.stopPropagation();
    });
    row.append(el("span", "fp-audio-label", ch.label), input, out);
    root.append(row);
    return { id, input, out };
  });
  const sync = () => {
    root.classList.toggle("off", !api.enabled);
    for (const { id, input, out } of rows) {
      const v = Math.round(api.getVolume(id) * 100);
      input.value = String(v);
      input.disabled = !api.enabled;
      input.style.setProperty("--fill", `${v}%`);
      input.setAttribute("aria-valuetext", `${v} percent`);
      out.textContent = String(v);
    }
  };
  sync();
  let seen = false;
  const off = api.onChange(() => {
    if (root.isConnected) seen = true;
    else if (seen) return off();
    sync();
  });
  queueMicrotask(() => (seen = seen || root.isConnected));
  return root;
}

const shared = createUiAudio();
export const fpAudio = shared.api;
export const cue = (name) => fpAudio.cue(name);
export const uiInner = shared.inner;
