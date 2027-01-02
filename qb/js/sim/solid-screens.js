// Pair rules for called and option screens. See solid-rules.js.

export const SCREENS_RULES = { on: true };

// Once a step, before any pair is looked at.
export function screensStep(state, dt, how) {}

// Adjusts `out` for the pair a, b. True when this settles the pair.
export function screensRule(state, a, b, how, out) {
  return false;
}
