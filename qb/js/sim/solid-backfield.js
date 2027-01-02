// Pair rules for the quarterback, backs and fakes in the backfield. See solid-rules.js.

export const BACKFIELD_RULES = { on: true };

// Once a step, before any pair is looked at.
export function backfieldStep(state, dt, how) {}

// Adjusts `out` for the pair a, b. True when this settles the pair.
export function backfieldRule(state, a, b, how, out) {
  return false;
}
