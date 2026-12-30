// What the rest of first person may ask of the controls: the settings, the
// list of bindings for a controls sheet, and the first-time guide. Also on
// window.fpControls, so a menu built apart from this code can find it.
import { createControlSettings } from "./settings.js";
import { bindingsFor } from "./bindings.js";

function storageOf() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
const announce = (name, detail) => {
  if (typeof window !== "undefined" && typeof CustomEvent === "function") window.dispatchEvent(new CustomEvent(name, { detail }));
};

const NO_GUIDE = { status: "new", step: null, replay: () => false, skip() {} };

export function createControlsApi({ storage = null, device = () => "desktop", tell = announce } = {}) {
  const settings = createControlSettings(storage);
  settings.onChange((change) => tell("fp-controls-change", change));
  let guide = NO_GUIDE;
  const api = {
    settings,
    ownSettings: false,
    options: ({ device: d = device() } = {}) => settings.list(d),
    get: settings.get,
    set: settings.set,
    reset: settings.reset,
    onChange: settings.onChange,
    bindings: ({ device: d = device() } = {}) => bindingsFor(d === "all" ? "desktop" : d, settings.values),
    guide: {
      get status() {
        return guide.status;
      },
      get step() {
        return guide.step ?? null;
      },
      replay: () => !!guide.replay(),
      skip: () => guide.skip(),
    },
    // For the page that builds the guide.
    attachGuide(g) {
      guide = g || NO_GUIDE;
    },
    guideChanged() {
      tell("fp-guide-change", { status: guide.status, step: guide.step ?? null });
    },
    legacySettings: () => (api.ownSettings ? [] : settings.legacy(device())),
  };
  return api;
}

let current = null;
export function installControls(opts = {}) {
  current = createControlsApi({ storage: storageOf(), ...opts });
  window.fpControls = current;
  return current;
}
export const fpControls = () => current;

// The controls' stylesheet, added once.
export function loadControlStyles() {
  if (document.querySelector("link[data-controls-css]")) return;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = new URL("../../controls.css", import.meta.url).href;
  link.dataset.controlsCss = "";
  document.head.append(link);
}
