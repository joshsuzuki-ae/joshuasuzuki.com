// An engaged run block. `spec` is what fight/ takes, plus `sim`.
import { fight } from "../fight/index.js";

// Whether this pair is a run block. `s.run` is only set at the handoff.
export const isRunBlock = (spec) => !!spec.run;

export function runBlock(spec) {
  return fight(spec);
}
