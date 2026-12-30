// How hard and which way a stick pushes him when he may scramble freely
// (setup.freeScramble). Shared by the thumbstick and the gamepad. No DOM.
import { cos, sin } from "../../../../js/sim/math.js";

export const PACE = Object.freeze({
  ways: 72, // directions told apart: five degrees each
});

const STEP = (Math.PI * 2) / PACE.ways;
const round = (v) => Math.round(v * 1000) / 1000 || 0;

// A pace fit for the engine, or undefined when there is none.
export function cleanPace(p) {
  return Number.isFinite(p) ? Math.min(1, Math.max(0, p)) : undefined;
}

// `v` with a clean pace, or with `was`'s when it lost its own on the way.
export function keepPace(v, was) {
  if (!v || (!v.x && !v.y)) return v;
  const pace = cleanPace(v.pace) ?? (was ? cleanPace(was.pace) : undefined);
  if (pace === v.pace) return v;
  const out = { ...v, pace };
  if (pace === undefined) delete out.pace;
  return out;
}

// With the ball tucked or across the line there are no pocket steps: any
// push runs.
export function runnerPace(v, s) {
  return v && v.pace !== undefined && v.pace < 1 && s && (s.tucked || s.qbRunner) && (v.x || v.y) ? { ...v, pace: 1 } : v;
}

// The pace for a push `far` out on a stick's `curve`: 0 a pocket step, 1 a
// full scramble. `at` lists where each level up begins, the last of them
// full pace; `back` is how much nearer the middle a level is left again, so
// a steady thumb sends one command. `was` is the pace held before, or null.
export function paceFor(far, was, { at, back }) {
  let k = Number.isFinite(was) ? Math.round(Math.min(1, Math.max(0, was)) * at.length) : 0;
  while (k < at.length && far >= at[k]) k++;
  while (k > 0 && !(far >= at[k - 1] - back)) k--;
  return k / at.length;
}

// The direction for a push `dx` right and `dy` down the screen (+y downfield
// in the answer). `was` is the `way` held before; `keep` how many steps off
// it the push may wander before it changes.
export function wayFor(dx, dy, was = null, keep = 1) {
  const at = Math.atan2(-dy, dx) / STEP;
  let way = Math.round(at);
  if (was !== null && was !== undefined) {
    const off = Math.abs(at - was) % PACE.ways;
    if (Math.min(off, PACE.ways - off) < keep) way = was;
  }
  return { x: round(cos(way * STEP)), y: round(sin(way * STEP)), way };
}

// Steps of direction that `slack` covers sideways at distance `far`.
export const slackSteps = (slack, far, least = 1) => Math.max(least, Math.atan2(slack, Math.max(far, 1e-6)) / STEP);

export const wayDegrees = (way) => (way * 360) / PACE.ways;
