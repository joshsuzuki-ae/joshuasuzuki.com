// Procedural contact: shared momentum, full-body IK and capsule separation.
import { Pose } from "../rig.js";
import { blockPair } from "./ik/block.js";
import { tacklePair } from "./ik/tackle.js";

export function ik(spec) {
  const poses = spec.builds.map((b) => new Pose(b));
  return spec.kind === "block" ? blockPair(spec, poses) : tacklePair(spec, poses);
}
