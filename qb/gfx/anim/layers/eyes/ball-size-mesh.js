// How far out a true-size ball may be held while a back meets it out of
// the gun. Held as far off as in the carry, it would go into a back who
// comes close to the eye. It then comes in along the line of sight, no
// nearer than the smaller ball was held, and stays out where the back is
// drawn with room to spare.
import { aheadX, aheadY } from "../../../../js/gameday/motion.js";
import { clamp, smooth } from "../../locomotion/math.js";

// Yards between the two at the exchange at which the ball is held all
// the way in, and all the way out.
const TIGHT = 0.95, ROOMY = 1.3;
// Seconds after the pull it is kept in while he goes by, and takes to go out.
const BY = 0.12, OUT = 0.4;

// Share of the carry's extra depth to give up, 0..1. `X` is the mesh
// (timing.js), `it` the back as drawn, `V` the view, `t` the time.
export function tightAt(X, it, V, qb, t, lead = 0) {
  if (!it || X.one || X.kind === "fake" || !Number.isFinite(it.x + it.y)) return 0;
  const p = it.p;
  let d;
  if (X.planned) {
    // The planned meeting, moved as far as the back is drawn off his path.
    d = Math.hypot(X.x + it.x - aheadX(p, lead) - X.qx, X.y + it.y - aheadY(p, lead) - X.qy);
  } else {
    const w = clamp(X.t - t, 0, 0.4), v = it.v || [p.vx || 0, p.vy || 0];
    d = Math.hypot(it.x + (v[0] - (qb.vx || 0)) * w - V.at[0], it.y + (v[1] - (qb.vy || 0)) * w - V.at[1]) + 0.15;
  }
  return 1 - smooth(TIGHT, ROOMY, d);
}

// Eased toward `want`, so the ball never jumps in depth.
export const easeTight = (was, want, dt, now) => (now ? want : clamp(want, was - 3 * dt, was + 5 * dt));

// How far that holds at `t`: in with the reach, and out again once he is by.
export function keptIn(X, t, pull) {
  const up = smooth(X.go, X.meet, t);
  return X.gives ? up : up * (1 - smooth(pull + BY, pull + BY + OUT, t));
}
