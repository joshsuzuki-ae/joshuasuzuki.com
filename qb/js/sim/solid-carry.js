// Pair rules for ball carriers and those around them. See solid-rules.js.

export const CARRY_RULES = { on: true };

// Once a step, before any pair is looked at.
export function carryStep(state, dt, how) {}

// Adjusts `out` for the pair a, b. True when this settles the pair.
export function carryRule(state, a, b, how, out) {
  return false;
}
