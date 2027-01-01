// Brings the arms of the quarterback the camera sits in into the load of a
// throw at a steadier pace when that camera is carried above his eyes
// (ctx.eyesUp, motion.js), on the measured bodies (state.physics === 2).
// From the higher carry his hands have further to go to the load in the
// same tenth of a second. Eased in and out as steeply as the rest of him,
// the middle of that way came in one frame. Here they cover it more evenly
// and arrive with the rest of him.

// Indices of the points of each arm below the shoulder in a take (captured.js).
const ARMS = [15, 16, 17, 19, 20, 21];
// How far up (yards) the camera is for all of this, and how much of the
// easing is given up for an even pace.
const FULL = 0.2;
const EVEN = 0.8;

// How much of this a blend into the load gets (0 to 1).
export function raisedLoad(state, ctx, id, kind) {
  if (state.physics !== 2 || kind !== "load" || ctx.eyes !== id || !(ctx.eyesUp > 0)) return 0;
  return Math.min(1, ctx.eyesUp / FULL);
}

// `out` holds `P + off * k`, `fade` of the way through the blend.
export function easeRaisedLoad(out, P, off, fade, k, share) {
  const left = k + (1 - fade - k) * EVEN * share;
  for (let n = 0; n < ARMS.length; n++) {
    for (let i = ARMS[n] * 3; i < ARMS[n] * 3 + 3; i++) out[i] = P[i] + off[i] * left;
  }
}
