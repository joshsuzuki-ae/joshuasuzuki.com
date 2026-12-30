// The lighter picture's quality ladder (weight.lean): how many pixels it
// draws and what its post passes, shadows and texture filtering spend. `near` and `turf`
// stay as the full ladder has them.
import { kitFor } from "../render/lighting-warm.js";
import { LEAN_BAKED } from "../render/lighting-memory.js";
import { createAnisoCap } from "../render/lighting-aniso.js";
import { FULL } from "../../js/gameday/weight.js";

// One entry per level of world.js's LEVELS. `step`: share of each side
// of the lighter best level (perf/frame.js). `ao`: scene pixels per
// occlusion texel, 0 for none. `shadow`: texels of the players' shadows.
export const LADDER = [
  { step: 1, shadow: 1024, ao: 4 },
  { step: 0.9, shadow: 1024, ao: 4 },
  { step: 0.8, shadow: 768, ao: 0 },
];
// Most samples a pixel in a world that starts out lighter.
export const LEAN_SAMPLES = 2;
// Most taps of anisotropic filtering.
export const LEAN_ANISO = 8;
// Sizes chosen when a stadium is built: its shadow map and the map of
// floodlights' cross shadows.
export const BUILT = { baked: LEAN_BAKED, cross: 512 };

// The level to draw: `L` itself for the full picture.
export function levelFor(L, lean) {
  const R = lean && LADDER[L.level];
  if (!R) return L;
  return { ...L, ao: L.ao && R.ao > 0, shadow: Math.min(L.shadow, R.shadow), lean: { step: R.step, ao: L.ao ? R.ao : 0, samples: LEAN_SAMPLES, kept: 1 } };
}

// Calls this module takes in a world's life (perf/hooks.js lists them).
// world.weight.lean says whether the lighter picture is asked for.
export function hooks(world) {
  const lean = () => !!(world.weight && world.weight.lean);
  // (A weight that never turns lean needs no watch over its textures.)
  const aniso = world.weight && world.weight !== FULL ? createAnisoCap(world.renderer, LEAN_ANISO, world.aniso) : null;
  const stop = aniso ? (aniso.set(lean()), world.weight.on((v) => aniso.set(v))) : null;
  return {
    loaded() { kitFor(world.renderer).lean = lean() ? BUILT : null; },
    // Sized before the map is made, so no full-size one is thrown away.
    part(name, b) { if (name === "light" && lean()) b.light.quality(levelFor(world.levels[world.level], true).shadow); },
    dispose() { if (aniso) { stop(); aniso.dispose(); } },
  };
}
