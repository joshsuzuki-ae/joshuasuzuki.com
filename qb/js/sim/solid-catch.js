// Pair rules for men going for the same pass. See solid-rules.js.

export const CATCH_RULES = { on: true };

// Once a step, before any pair is looked at.
export function catchStep(state, dt, how) {}

// Adjusts `out` for the pair a, b. True when this settles the pair.
export function catchRule(state, a, b, how, out) {
  return false;
}
