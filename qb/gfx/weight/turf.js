// The turf's share of a lighter picture (../turf/lean.js). Only games
// that pass a weight take part; the others keep the turf untouched.
import { FULL } from "../../js/gameday/weight.js";

export function hooks(world) {
  const { weight, renderer } = world;
  if (!weight || weight === FULL) return {};
  return {
    // Before the shared maps are gathered for upload.
    part(name, b) { if (name === "turf" && b.turf.shed) b.turf.shed(); },
    // After light.finish(), so the lighter program holds every edit.
    async lit(b) { if (b.turf.attach) await b.turf.attach(renderer, weight.lean); },
    // Also runs whenever the weight changes.
    graded(b) { if (b.turf.lean) b.turf.lean(weight.lean); },
  };
}
