import { KNOBS } from "../sim/knobs.js";

// How the page asks for a date's Daily (`oracle.daily(knobs, options)`), and
// so how scripts/qb-sim/build-first-snaps.mjs draws the shipped first snaps:
// an option added here reaches both, and the shipped snap stays the page's.
export function dailyRequest(dateKey, playbook) {
  return { knobs: KNOBS, options: { dateKey, playbook } };
}
