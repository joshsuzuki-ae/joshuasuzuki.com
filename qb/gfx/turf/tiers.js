// What each quality level draws, and the tests that drop work on lower ones.

// Tiers by the share world.js passes: 1, 0.6, 0. They differ only in
// uniforms and instance counts, so a change compiles nothing.
export const TIERS = {
  high: { detail: 2, grad: 1, near: 1, reach: 1 },
  medium: { detail: 1, grad: 1.2, near: 0.55, reach: 0.75 },
  low: { detail: 0, grad: 1.3, near: 0.3, reach: 0.55 },
};

// Snow and mud keep every footprint, even at lower quality.
export const tramples = (T, W) => T.detail > 1 || ((W.snow || W.wet) && T.detail > 0);
// uQ.w, free for this file's own use.
export const tierW = (T, W) => 0;

// GLSL conditions under which the costlier lookups run.
export const GATE = {
  macro: "uQ.x > 0.5",  // second broad lookup in tFetch
  side: "hiQ",          // canopy seen from the side
  broad: "hiQ",         // enlarged canopy at mid distance
  micro: "uQ.x > 1.5",  // the canopy's own fine shadow
};

// How widely the ground is filtered. Sets `gw`.
export const tierFilter = (W) => "float gw = uQ.y * (1.0 + 0.15 * smoothstep(0.004, 0.02, px)) * (1.0 + uSwardCalm.y + 0.35 * lowCam * smoothstep(0.003, 0.012, px));";

// May wrap or rewrite the whole ground body, the blades' vertex body and
// the blades' fragment body. Other files write those, so lean on their
// exact text as little as you can.
export const tierGround = (body, W) => body;
export const tierBlade = (body, W) => body;
export const tierBladeBody = (body, W) => body;

// Declarations and statements added to the turf's shaders (see glsl.js).
export const hooks = (W) => ({});
// Runtime state of this part (see turf.js).
export const part = (ctx) => null;
