// The ball in flight meets bodies and raised hands. Recorded in
// state.reaches and state.ballTouch.

export const FLIGHT_BODY = { on: true };

// How likely a throw from `from` to `to` is touched on the way.
export function laneRisk(state, from, to, type = "bullet") {
  return { risk: 0, by: null, t: 0, x: 0, y: 0, z: 0 };
}
