import { baseline } from "./baseline.js";
import { ik } from "./ik.js";
import { ragdoll } from "./ragdoll.js";
export const APPROACHES = { ik, ragdoll, baseline };
export const LABELS = { ik: "IK + momentum", ragdoll: "Active ragdoll", baseline: "Separate clips" };
export const DEFAULT = "ik";
export async function init() {}
