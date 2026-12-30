// The lighter picture's quality ladder (weight.lean): how many pixels it
// draws, what its post passes and shadows spend. `near` and `turf` stay
// as the full ladder has them.
import { kitFor } from "../render/lighting-warm.js";
import { LEAN_BAKED } from "../render/lighting-memory.js";
import { LEAN_POST } from "../render/pipeline-lean.js";

// One entry per level of world.js's LEVELS. `step`: share of each side
// of the lighter best level (perf/frame.js). `post`: pipeline-lean.js.
export const LADDER = [
  { step: 1, shadow: 1536, post: { ...LEAN_POST } },
  { step: 0.88, shadow: 1024, post: { ...LEAN_POST, ao: 4, taps: 6, far: 80, up: "quick", lens: 4, lensTaps: 6, meter: 6 } },
  { step: 0.76, shadow: 768, post: { ...LEAN_POST, ao: 0, edges: "quick", lens: 0, meter: 8 } },
];

// Chosen when a stadium is built: shadow filtering and the sizes of the
// maps made then.
export const BUILT = { filter: true, baked: LEAN_BAKED, ground: 1, cross: 512, probe: 256 };

// The level to draw: `L` itself for the full picture.
export function levelFor(L, lean) {
  const R = lean && LADDER[L.level];
  if (!R) return L;
  return { ...L, ao: R.post.ao > 0, shadow: Math.min(L.shadow, R.shadow), lean: { ...R.post, step: R.step } };
}

// Calls this module takes in a world's life (perf/hooks.js lists them).
// world.weight.lean says whether the lighter picture is asked for.
export function hooks(world) {
  return {
    loaded() { kitFor(world.renderer).lean = world.weight && world.weight.lean ? BUILT : null; },
  };
}
