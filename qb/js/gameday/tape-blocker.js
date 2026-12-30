// A back kept in to block (max protect, or kept in alone) on an RPO, an
// option or a called run is still handed the ball. The run film then
// overwrites his status with "run" (sim/run-film.js), so a replay of the
// moments before the handoff no longer knew he was blocking: he was drawn
// leaning into a run, and the ball had further to go to reach his hands.
import { scrubbable } from "./tape-scrub.js";

// Whether `p` is blocking at this moment. `state` as motion.js reads it.
export function blocking(p, state) {
  if (p.status === "blocking") return true;
  // Only the back who took the handoff is left with "run".
  return p.status === "run" && state.phase === "live" && !!state.run && !!p.block && scrubbable(state);
}
