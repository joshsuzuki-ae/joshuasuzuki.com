// Where textures are compressed unasked, and the memory of a device on
// which that went badly. The encoders' shaders are heavy, and a driver
// that hangs compiling them holds up the whole page, where no timer helps.
import { GFX_FORGET_MS } from "../../js/gameday/policy.js";

export const FELL_KEY = "qb.gfx.textures.fell";

// Apple's own GPUs, on which the encoders have been timed. Safari calls
// every GPU "Apple GPU", Intel and AMD ones too, so that name is not enough.
export const isAppleGpu = (gpu) => /\bapple (m\d|a\d|paravirtual)/i.test(String(gpu || ""));
// The software renderers of test machines. Windows' own ("Basic Render
// Driver") goes through the Direct3D compiler and is left out.
const isTestGpu = (gpu) => /swiftshader|llvmpipe|softpipe/i.test(String(gpu || ""));

// Whether a world that would like compression gets it on this GPU. Games
// build a world on a software renderer only under ?gfx=force.
export const trusted = (gpu) => isAppleGpu(gpu) || isTestGpu(gpu);

const pageStore = () => { try { return globalThis.localStorage || null; } catch { return null; } };
const unstored = new WeakMap(), nowhere = {}; // what storage would not take

// { fell(): why compression gave up on this device, or "", remember(why) }.
// A fall is forgotten after as long as the renderer's own.
export function deviceMemory(storage = pageStore(), now = () => Date.now()) {
  const at = storage || nowhere;
  return {
    fell() {
      let v = unstored.get(at);
      if (!v) try { v = JSON.parse((storage && storage.getItem(FELL_KEY)) || "null"); } catch { v = null; }
      return v && v.at > 0 && now() - v.at < GFX_FORGET_MS ? String(v.why || "failed") : "";
    },
    remember(why) {
      const v = { at: now(), why };
      try { storage.setItem(FELL_KEY, JSON.stringify(v)); unstored.delete(at); } catch { unstored.set(at, v); }
    },
  };
}

// Watches whether the page was out of sight, where browsers slow timers
// down and time spent says little about the GPU.
export function watchHidden(doc = globalThis.document) {
  let seen = false;
  const look = () => { if (doc && doc.hidden) seen = true; };
  const can = !!(doc && doc.addEventListener);
  return {
    start() { look(); if (can) doc.addEventListener("visibilitychange", look); },
    stop() { look(); if (can) doc.removeEventListener("visibilitychange", look); },
    hidden() { look(); return seen; },
  };
}
