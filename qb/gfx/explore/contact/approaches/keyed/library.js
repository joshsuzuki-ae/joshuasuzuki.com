import { BLOCKS } from "./blocks.js";
import { TACKLES } from "./tackles.js";
import { SACKS } from "./sacks.js";

export const LIB = Object.fromEntries([...BLOCKS, ...TACKLES, ...SACKS].map((d) => [d.name, d]));
