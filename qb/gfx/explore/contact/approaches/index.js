import { baseline } from "./baseline.js";
import { keyed } from "./keyed.js";
export const APPROACHES = { baseline, keyed };
export const LABELS = { baseline: "Separate clips", keyed: "Paired keyframes" };
export const DEFAULT = "baseline";
