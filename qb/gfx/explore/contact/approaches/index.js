import { baseline } from "./baseline.js";
import { ik } from "./ik.js";
import { ragdoll } from "./ragdoll.js";
import { keyed, warmUp } from "./keyed.js";
export const APPROACHES = { ik, ragdoll, keyed, baseline };
export const LABELS = { ik: "IK + momentum", ragdoll: "Active ragdoll", keyed: "Paired keyframes", baseline: "Separate clips" };
export const DEFAULT = "ik";
export async function init() { warmUp(); }
