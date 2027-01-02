// A run out of bounds played on past the whistle in First Person's replay
// (aftermath.js). The carrier runs on over the sideline and pulls up, as
// shoveEase() in js/gameday/motion.js draws him live.
import { holdSpot } from "../../js/gameday/motion.js";

export const RUNS_OUT = 1.0; // seconds

// Seconds of run-out `n` ({ state, out }) asks for, or 0. `n.out` is the
// page's request to keep him near the yardage mark (holdSpot), or true.
export function runOutOf(n) {
  const s = n && n.out ? n.state : null, r = s && s.result;
  if (!r || s.phase !== "dead" || !r.oob || r.td || r.fumble || s.incompleteTail || (r.kind !== "complete" && r.kind !== "run")) return 0;
  return s.byId && s.qb && s.offense && s.defense && s.carrier && s.byId[s.carrier] ? RUNS_OUT : 0;
}

export function holdOut(result, out) {
  if (out && typeof out === "object") holdSpot(result, out);
}
