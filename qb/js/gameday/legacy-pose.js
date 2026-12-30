// The target pose motion.js eases a player toward. It is read within the
// one call of pose() that makes it, so one serves every player in turn.
import { DIM, basePose } from "./rig.js";
import { set3, v3 } from "./legacy-math.js";

// What target() may add to a base pose. Unset, each reads as undefined,
// as on a new pose.
const EXTRA = ["airBeat", "airFree", "back", "beat", "beaten", "carries", "freed", "gives", "givesAll", "grip", "handTarget", "low", "pivots", "reach", "sets", "since", "steps", "strides", "tuck", "wrap"];

export function createTarget() {
  const o = { ...basePose(), rate: 10.5, limbRate: 14.5, rise: 0.5, walks: false, face: 0.5, look: 0.5, chest: null, free: undefined, room: undefined, helmet: undefined };
  for (const k of EXTRA) o[k] = undefined;
  return { o, feet: [v3(), v3()], hands: [v3(), v3()], f0: v3(), f1: v3(), h0: v3(), h1: v3() };
}

// The target as basePose() would give it.
export function resetTarget(S) {
  const o = S.o;
  o.pelvisF = 0; o.pelvisZ = 1.0; o.pitch = 0.06; o.roll = 0; o.twist = 0; o.headPitch = 0; o.headYaw = 0;
  o.fall = 0; o.kind = "stand"; o.role = ""; o.engaged = false;
  S.feet[0] = set3(S.f0, 0, -0.13, DIM.ankleZ); S.feet[1] = set3(S.f1, 0, 0.13, DIM.ankleZ);
  S.hands[0] = set3(S.h0, 0.06, -0.3, 0.98); S.hands[1] = set3(S.h1, 0.06, 0.3, 0.98);
  o.feet = S.feet; o.hands = S.hands;
  o.airBeat = o.airFree = o.back = o.beat = o.beaten = o.carries = o.freed = o.gives = o.givesAll = o.grip = undefined;
  o.handTarget = o.low = o.pivots = o.reach = o.sets = o.since = o.steps = o.strides = o.tuck = o.wrap = undefined;
  o.free = o.room = o.helmet = undefined;
  return o;
}

// o.feet or o.hands set to [[a, b, c], [d, e, f]].
export function setPair(P, a, b, c, d, e, f) {
  const L = P[0], R = P[1];
  L[0] = a; L[1] = b; L[2] = c;
  R[0] = d; R[1] = e; R[2] = f;
}
