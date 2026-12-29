import { baseline } from "./baseline.js";
import { ik } from "./ik.js";
export const APPROACHES = { ik, baseline };
export const LABELS = { ik: "IK + momentum", baseline: "Separate clips" };
export const DEFAULT = "ik";
export async function init() {}
