// Only the shipped approach is copied here.
import { keyed, warmUp } from "./keyed.js";
export const APPROACHES = { keyed };
export const DEFAULT = "keyed";
export async function init() { warmUp(); }
