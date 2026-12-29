import { TACKLES } from "./tackles.js";
import { SACKS } from "./sacks.js";

export const LIB = Object.fromEntries([...TACKLES, ...SACKS].map((d) => [d.name, d]));
