// Who gives way to whom, and which pairs may come closer than two free
// bodies. solid.js asks these for each pair near each other.

import { coverStep, coverRule } from "./solid-cover.js";
import { backfieldStep, backfieldRule } from "./solid-backfield.js";
import { screensStep, screensRule } from "./solid-screens.js";
import { scrambleStep, scrambleRule } from "./solid-scramble.js";
import { carryStep, carryRule } from "./solid-carry.js";
import { fightStep, fightRule } from "./solid-fight.js";
import { catchStep, catchRule } from "./solid-catch.js";

export const RULES = {
  on: true,
  hold: 0.45, // yards two men in one block or tackle keep at least
  mesh: 0.5, // and the quarterback and back through the exchange
};

// Fills `out` for the pair a, b and returns it.
//   gap    yards their middles keep apart; 0 leaves the pair alone
//   give   share of any correction `a` takes (0..1); -1 splits it by mass
//   avoid  whether they steer round each other ahead of time
//   kind   bump kind to record, or null to let solid.js choose; "" records none
export const createPair = () => ({ gap: 0, give: -1, avoid: true, kind: null });

export function pairRule(state, a, b, how, out) {
  if (scrambleRule(state, a, b, how, out)) return out;
  if (catchRule(state, a, b, how, out)) return out;
  if (carryRule(state, a, b, how, out)) return out;
  if (screensRule(state, a, b, how, out)) return out;
  if (backfieldRule(state, a, b, how, out)) return out;
  if (fightRule(state, a, b, how, out)) return out;
  if (coverRule(state, a, b, how, out)) return out;
  return out;
}

// Once a step before pairs are looked at, to note who is tied to whom.
export function rulesStep(state, dt, how) {
  coverStep(state, dt, how);
  backfieldStep(state, dt, how);
  screensStep(state, dt, how);
  scrambleStep(state, dt, how);
  carryStep(state, dt, how);
  fightStep(state, dt, how);
  catchStep(state, dt, how);
}
