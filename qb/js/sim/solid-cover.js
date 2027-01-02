// Pair rules for coverage defenders and the receivers they cover. See solid-rules.js.

export const COVER_RULES = { on: true };

// Once a step, before any pair is looked at.
export function coverStep(state, dt, how) {}

// Adjusts `out` for the pair a, b. True when this settles the pair.
export function coverRule(state, a, b, how, out) {
  return false;
}
