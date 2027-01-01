// An engaged run block. `spec` is what fight/ takes, plus `sim`.
import { fight } from "../fight/index.js";

export function runBlock(spec) {
  return fight(spec);
}
