// The turf's share of a lighter picture (../turf/lean.js). Only games
// that pass a weight take part; the others keep the turf untouched.
import { FULL } from "../../js/gameday/weight.js";

export function hooks(world) {
  const { weight, renderer } = world;
  if (!weight || weight === FULL) return {};
  return {
    // Before the shared maps go up to the GPU.
    made(b, job) {
      if (!b.turf.shed) return;
      for (const t of b.turf.shed()) if (job && job.kept) job.kept.delete(t);
    },
    // After light.finish(), so the lighter program holds every edit.
    async lit(b) {
      if (b.turf.stamp) b.turf.stamp(renderer);
      if (b.turf.attach) await b.turf.attach(renderer);
    },
    // Also runs whenever the weight changes.
    graded(b) { if (b.turf.lean) b.turf.lean(weight.lean); },
    // Contacts are stamped on the GPU just ahead of each drawn frame.
    frame(b, frame, camera) { if (b.turf.ahead && !(frame && frame.blind)) b.turf.ahead(camera); },
  };
}
