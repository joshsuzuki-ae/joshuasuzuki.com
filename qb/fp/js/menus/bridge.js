// Joins the menu to the parts of the game that keep their own settings and
// offer them on `window`: the sound mix (fpAudio) and the controls (fpControls).
// Either may be missing, and then nothing of it shows.
import * as gate from "../../../js/gameday/gfx-gate.js";
import { registerSetting, settingChanged, registerControls, hasSetting } from "./settings.js";
import { loadProgress as keptGuide, guideGate } from "../controls/guide-steps.js";

// An interface sound, where the game has them.
export function cue(name, win = globalThis) {
  if (name && win.dispatchEvent && typeof CustomEvent === "function") win.dispatchEvent(new CustomEvent("fp-audio-cue", { detail: { cue: name } }));
}

const joined = new WeakSet();
const safely = (fn) => {
  try {
    return fn();
  } catch (e) {
    console.warn(e && e.message);
    return null;
  }
};

function joinAudio(a) {
  const channels = Array.isArray(a.CHANNELS) ? a.CHANNELS : [];
  if (typeof a.getVolume !== "function" || typeof a.setVolume !== "function") return;
  channels.forEach((c, i) => {
    const id = `audio.${c.id}`;
    if (hasSetting(id)) return;
    safely(() => registerSetting({ id, group: "Audio", order: 20 + i, type: "range", label: c.label || c.id, hint: c.hint || "", min: 0, max: 1, step: 0.05, default: 1, format: (v) => `${Math.round(v * 100)}%`, dim: () => a.enabled === false, get: () => a.getVolume(c.id), set: (v) => a.setVolume(c.id, v) }));
  });
  if (channels.length) a.ownSettings = true;
  if (channels.length && typeof a.resetVolumes === "function") registerSetting({ id: "audio.reset", group: "Audio", order: 900, type: "action", label: "Reset volumes", hint: "Every channel back to full.", button: "Reset", done: "Reset", run: () => (a.resetVolumes(), settingChanged()) });
  if (typeof a.onChange === "function") a.onChange(() => settingChanged());
}

function joinControls(c) {
  if (typeof c.options === "function") {
    const all = safely(() => c.options({ device: "all" })) || [];
    let touch = false; // which device the list was last asked for
    // On touch only the stick moves him, so how forward is read rests with it.
    const idle = () => touch && c.get("touchStick") === false;
    all.forEach((o, i) => {
      const id = `controls.${o.id}`;
      if (hasSetting(id)) return;
      safely(() =>
        registerSetting({
          ...o,
          id,
          group: "Controls",
          order: 20 + i,
          type: o.kind || o.type,
          get: () => c.get(o.id),
          set: (v) => c.set(o.id, v),
          onChange: null,
          ...(o.id === "moveRelative" && !o.dim ? { dim: idle } : {}),
          when: (ctx) => {
            touch = !!ctx.touch;
            return !o.device || o.device === "all" || o.device === (ctx.touch ? "touch" : "desktop");
          },
        })
      );
    });
    if (all.length) c.ownSettings = true;
    if (all.length && typeof c.reset === "function") registerSetting({ id: "controls.reset", group: "Controls", order: 900, type: "action", label: "Reset controls", hint: "Every control setting back to how it started.", button: "Reset", done: "Reset", run: () => (c.reset(), settingChanged()) });
  }
  if (typeof c.onChange === "function") c.onChange(() => settingChanged());
  if (typeof c.bindings === "function") registerControls(() => safely(() => ({ keys: c.bindings({ device: "desktop" }), touch: c.bindings({ device: "touch" }) })));
}

// The choice between the enhanced and the standard graphics, where the game keeps one.
export const GFX_HINT = "Enhanced is more detailed. Standard is lighter.";
export const GFX_ABOUT = "Enhanced draws a more detailed stadium and players. Standard is lighter on your device.";

function joinGraphics(g, win) {
  if (typeof g.get !== "function" || typeof g.set !== "function" || hasSetting("graphics.renderer")) return;
  let pending = false;
  const avail = () => (typeof g.available === "function" ? g.available() : g.available !== false);
  registerSetting({
    id: "graphics.renderer",
    group: "Graphics",
    order: 5,
    type: "choice",
    label: "Graphics mode",
    hint: () => (pending ? "Takes effect after a reload." : g.hint || GFX_HINT),
    about: GFX_ABOUT,
    options: [["enhanced", "Enhanced"], ["standard", "Standard"]],
    default: "enhanced",
    when: () => !!safely(avail),
    get: () => g.get(),
    set: (v) => {
      g.set(v);
      if (g.needsReload) pending = true;
    },
  });
  registerSetting({ id: "graphics.reload", group: "Graphics", order: 6, type: "action", label: "Apply graphics mode", hint: "Reloads the page. Finished Daily snaps are kept.", button: "Reload", when: () => pending, run: () => win.location.reload() });
  if (typeof g.onChange === "function") g.onChange(() => settingChanged());
}

// The same choice read from the renderer's gate, where nothing offered it already.
export function joinGate(from = gate) {
  if (typeof from.gfxSetting !== "function" || hasSetting("graphics.renderer")) return;
  const row = () => safely(() => from.gfxSetting());
  const now = row();
  if (!now || !Array.isArray(now.options)) return;
  registerSetting({
    id: "graphics.renderer",
    group: "Graphics",
    order: 5,
    type: "choice",
    label: "Graphics mode",
    hint: () => (row() || {}).note || "",
    about: GFX_ABOUT,
    options: now.options,
    default: "enhanced",
    when: () => !!row(),
    get: () => (row() || now).value,
    set: (v) => (row() || now).set(v),
  });
  if (typeof from.onGfxChoice === "function") from.onGfxChoice(() => settingChanged("graphics.renderer"));
}

// Takes in whatever has arrived since the last look.
export function joinOthers(win = globalThis) {
  for (const [api, join] of [[win.fpAudio, joinAudio], [win.fpControls, joinControls], [win.fpGraphics, joinGraphics]]) {
    if (!api || joined.has(api)) continue;
    joined.add(api);
    safely(() => join(api, win));
  }
  safely(() => joinGate());
}

// How far the 3D picture has come, where the renderer says: { stage, share, words } or null.
const STAGES = { code: "Loading the renderer", assets: "Loading the stadium and players", build: "Building the stadium", shaders: "Preparing the lighting", ready: "Ready" };
export function loadProgress(picture) {
  let p = picture && picture.progress;
  if (typeof p === "function") p = safely(() => p.call(picture));
  if (!p || typeof p.share !== "number" || !Number.isFinite(p.share)) return null;
  return { stage: p.stage || "", share: Math.max(0, Math.min(1, p.share)), words: STAGES[p.stage] || "" };
}

// The first-time guide, when the game has one: { label, status, replay() }.
// `status` is "new", "active", "done" or "skipped", or "" for a guide that doesn't say.
// `replay()` is false when there turned out to be none, and then it isn't offered again.
let ownGuide = null;
const refused = new WeakSet();
const inner = new WeakMap(); // the guide behind its public face
const watchers = new Set();
const guideMoved = () => watchers.forEach((fn) => safely(fn));
// fn() when a guide is attached, taken away or found missing. Returns a function that stops it.
export function onGuideMoved(fn) {
  watchers.add(fn);
  return () => watchers.delete(fn);
}
// A guide that says of itself it isn't there, before its public face does.
export function watchGuide(win = globalThis) {
  const c = win.fpControls;
  if (!c || !c.guide || typeof c.attachGuide !== "function") return;
  const attach = c.attachGuide;
  c.attachGuide = (g) => {
    if (!g || g.available === false) refused.add(c.guide);
    else refused.delete(c.guide);
    if (g) inner.set(c.guide, g);
    else inner.delete(c.guide);
    const out = attach.call(c, g);
    guideMoved();
    return out;
  };
}
export function registerGuide(guide) {
  ownGuide = guide && typeof guide.replay === "function" ? guide : null;
  guideMoved();
}
// Lessons begun on an earlier visit read "new" until the next snap picks them up.
function carried(g, win) {
  const behind = inner.get(g);
  if (!behind || behind.owns !== true) return false;
  return !!safely(() => {
    const params = new URLSearchParams((win.location && win.location.search) || "");
    return !guideGate({ params }).fresh && keptGuide(win.localStorage).status === "active";
  });
}
export function guideOf(win = globalThis) {
  const g = ownGuide || (win.fpControls && win.fpControls.guide);
  if (!g || typeof g.replay !== "function" || g.available === false || refused.has(g)) return null;
  const status = g.status === "new" && !ownGuide && carried(g, win) ? "active" : g.status || "";
  return {
    label: g.label || (status === "new" ? "How to play" : status === "active" ? "Restart tutorial" : "Replay tutorial"),
    status,
    replay() {
      const ok = safely(() => g.replay());
      if (ok === false || ok === null) {
        refused.add(g);
        settingChanged();
        guideMoved();
        return false;
      }
      return true;
    },
  };
}
