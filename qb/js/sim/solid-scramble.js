// Pair rules for a quarterback on the move. See solid-rules.js.

export const SCRAMBLE_RULES = { on: true };

// Once a step, before any pair is looked at.
export function scrambleStep(state, dt, how) {}

// Adjusts `out` for the pair a, b. True when this settles the pair.
export function scrambleRule(state, a, b, how, out) {
  return false;
}
