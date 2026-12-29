import { BLOCKS } from "./blocks.js";
import { TACKLES } from "./tackles.js";

export const LIB = Object.fromEntries([...BLOCKS, ...TACKLES].map((d) => [d.name, d]));
