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

// The controls' stylesheet, added once, after the design tokens it reads
// (unless the page already brought those).
export function loadControlStyles() {
  if (document.querySelector("link[data-controls-css]")) return;
  const add = (href, mark) => {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = href;
    link.dataset[mark] = "";
    document.head.append(link);
  };
  const boot = document.querySelector("script[data-css]");
  const brought = (boot && /menus-tokens/.test(boot.dataset.css)) || document.querySelector('link[href*="menus-tokens"]');
  if (!brought) add(new URL("../../menus-tokens.css", import.meta.url).href, "controlsTokens");
  add(new URL("../../controls.css", import.meta.url).href, "controlsCss");
}
