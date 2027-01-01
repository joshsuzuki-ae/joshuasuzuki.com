// When the ball comes out on a called run timed by the measured clock
// (state.mesh). The back waits and builds up speed on his way, while the
// quarterback comes back to him, so how far apart they are no longer says
// that the handoff is near.

// Seconds before the planned handoff that the ball is held out.
export const HANDOFF_LEAD = 0.4;
// Yards apart at the snap beyond which the back comes downhill for it.
const DEEP = 3.2;

// Whether `back` comes downhill for a handoff on the measured clock.
export function downhill(state, back) {
  const m = state.mesh;
  if (state.physics !== 2 || !m || m.kind !== "handoff" || !back.home || !state.qbStart) return false;
  return Math.hypot(back.home.x - state.qbStart.x, back.home.y - state.qbStart.y) > DEEP;
}

// Whether it is still too early to hold the ball out for him. (Read off the
// planned time, which a replay has too.)
export function beforeHandoff(state, back) {
  return state.phase === "live" && downhill(state, back) && state.t < (state.drop.mesh || state.mesh.t) - HANDOFF_LEAD;
}
