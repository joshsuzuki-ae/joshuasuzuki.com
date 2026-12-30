// First Person's interface sounds, drawn as samples so they need no download
// and come out the same every time. No Web Audio here: each recipe returns a
// Float32Array of mono samples at `rate`.
import { SYNTH_RATE, buf } from "./synth-kit.js";
import { RECIPES as MENU } from "./menu-sounds.js";
import { HUD_RECIPES } from "./hud-sounds.js";
import { STINGERS } from "./stingers.js";

export { SYNTH_RATE };

const RECIPES = { ...MENU, ...HUD_RECIPES };

export const TRANSITIONS = Object.freeze(Object.keys(STINGERS));
export const CUES = Object.freeze(Object.keys(RECIPES));
export const cueGap = (name) => (Object.hasOwn(RECIPES, name) ? RECIPES[name].gap : null);
export const isCue = (name) => typeof name === "string" && Object.hasOwn(RECIPES, name);

export function renderCue(name, rate = SYNTH_RATE) {
  const rec = isCue(name) ? RECIPES[name] : Object.hasOwn(STINGERS, name) ? STINGERS[name] : null;
  if (!rec) return null;
  const out = buf(rec.len, rate);
  rec.draw(out, rate);
  let peak = 0;
  for (let i = 0; i < out.length; i++) peak = Math.max(peak, Math.abs(out[i]));
  const k = peak > 0 ? 10 ** (rec.db / 20) / peak : 0;
  // Every cue ends in silence.
  const tail = Math.min(out.length, Math.floor(rate * Math.min(0.3, rec.len * 0.25)));
  for (let i = 0; i < out.length; i++) {
    const left = out.length - 1 - i;
    out[i] *= left < tail ? k * (left / tail) : k;
  }
  return out;
}
