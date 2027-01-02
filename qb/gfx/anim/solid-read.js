// What the simulation tells about solid bodies, collisions, line fights and
// touches on the ball. Read only; absent on snaps without them.
export { isSolid, bulkOf, gapOf, bumpAt, swerveAt, reachAt, touchAt, fightAt, fightNow, createFightNow, carryLaneAt, fightHelpAt, fightSway, fightSways, createFightSway, drivesAcross } from "../../js/sim/solid-read.js";

// When the quarterback began moving on his own feet with the ball, once
// that has happened by `t`, else null.
export function afootSince(s, t = s.t) {
  const B = s && s.qbBody;
  return B && B.since <= t ? B.since : null;
}
