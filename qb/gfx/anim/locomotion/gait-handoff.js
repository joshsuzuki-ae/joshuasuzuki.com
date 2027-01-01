// Leaving a start that ran on into the drive: the trunk and arms of the
// clip play on and cross over to the cycles, so a swing caught out of step
// with them eases across instead of snapping.
import { smooth } from "./math.js";
import { sample, maskOf } from "./library.js";
import { UPPER, NB } from "./rig.js";

export const HANDOFF = 0.28; // seconds the crossover takes
// Trunk, head and arms. The hips and legs change over as before.
const OVER = new Float32Array(NB);
for (let i = 2; i < NB - 1; i++) OVER[i] = UPPER[i] || i < 4 ? 1 : 0;
maskOf(OVER);

export const createHandoff = () => ({ c: null, t: 0, rate: 1, age: 0, len: HANDOFF, was: 0, ph: 0 });

// Whether start clip c at time t has just enough left for the crossover.
export const handoffDue = (c, t, rate) => t >= c.dur - HANDOFF * rate - 0.02;

// Begins crossing over from clip c. Returns the bones it carries, or null.
export function beginHandoff(H, c, t, rate, was) {
  H.c = null;
  const r = Math.max(0.5, rate), len = Math.min(HANDOFF, (c.dur - t) / r);
  if (len < 0.08) return null;
  H.c = c; H.t = t; H.rate = r; H.age = 0; H.len = len; H.was = was;
  return OVER;
}
export function stepHandoff(H, dt) {
  if (!H.c) return;
  H.age += dt; H.t += dt * H.rate;
  if (H.age >= H.len) H.c = null;
}
const left = (H, back) => 1 - smooth(0, H.len, H.age - back);
export function overHandoff(H, lib, out, back) {
  const k = left(H, back);
  if (k > 0.001) sample(lib, H.c, H.t - back * H.rate, out, k, OVER);
  return out;
}
export const handoffLeft = (H) => left(H, 0);
// The tip laid over the clip (`was`) goes with it.
export const handoffTip = (H, tip, was) => tip + (was - tip) * left(H, 0);
