// Pair rules for rushers and blockers. See solid-rules.js.

export const FIGHT_RULES = { on: true };

// Once a step, before any pair is looked at.
export function fightStep(state, dt, how) {}

// Adjusts `out` for the pair a, b. True when this settles the pair.
export function fightRule(state, a, b, how, out) {
  return false;
}
