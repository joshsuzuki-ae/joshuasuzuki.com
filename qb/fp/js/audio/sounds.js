// How each field sound is played (field.js). Packs adjust entries here.
import { merged } from "./packs/index.js";

// db: level against the bank's -20 LUFS. carry: how far it travels (space.js).
// rank: what gives way when too many sound. vary: spread of pitch between
// plays. lead: the clip starts early so its peak lands on the moment; given
// late, it skips at most that many seconds.
// dip: how far the crowd gives way under it. steady: slow motion leaves its
// pitch alone. clear: it passes around the filters of slow motion and replay.
// keep: a replay starting lets it finish.
const S = (level, carry, rank, vary = 0.04, more = {}) => ({ level, carry, rank, vary, ...more });
const BASE = {
  snap: S(0, "play", 3, 0.03, { dip: 0.85 }),
  snapUnder: S(-2, "play", 3),
  throw: S(1.5, "play", 3, 0.05, { lead: 0.02, dip: 0.88 }),
  lob: S(0.5, "play", 3, 0.05, { lead: 0.06 }),
  catch: S(3, "play", 3, 0.04, { dip: 0.8 }),
  tip: S(1, "play", 3),
  bounce: S(-2.5, "body", 2, 0.08),
  handoff: S(-3, "play", 3),
  kick: S(2, "play", 3),
  hit: S(2, "play", 3, 0.06, { dip: 0.78 }),
  hitHeavy: S(4, "play", 3, 0.05, { dip: 0.7 }),
  hitLight: S(-3.5, "body", 2, 0.07),
  clash: S(-1, "body", 2, 0.04),
  scuffle: S(-6, "near", 1, 0.08),
  sack: S(5, "play", 3, 0.03, { dip: 0.65 }),
  bodyfall: S(-2, "body", 2, 0.06),
  slide: S(-3, "body", 2),
  step: S(-5, "feet", 0, 0.1, { dry: true }),
  stepWet: S(-6.5, "feet", 0, 0.1, { dry: true }),
  stepSnow: S(-5, "feet", 0, 0.1, { dry: true }),
  plant: S(-8, "feet", 1, 0.06, { dry: true }),
  gear: S(-6, "feet", 0, 0.08, { dry: true }),
  breath: S(-6, "self", 1, 0.06, { dry: true }),
  whistle: S(1.5, "play", 3, 0.015, { wet: 0.3, steady: true, keep: true }),
  whistleLong: S(1.5, "play", 3, 0.01, { wet: 0.3, steady: true, keep: true }),
  clap: S(-1, "play", 3, 0.03),
  heartbeat: S(-5, "self", 3, 0.02, { dry: true, steady: true, clear: true }),
  slowIn: S(-1, "self", 3, 0, { dry: true, steady: true, clear: true }),
  slowOut: S(-1, "self", 3, 0, { dry: true, steady: true, lead: 0.3, clear: true }),
  whoosh: S(-4, "self", 3, 0.04, { dry: true, steady: true, clear: true }),
};

export const SOUNDS = { ...BASE };
for (const [name, more] of Object.entries(merged("sounds"))) SOUNDS[name] = { ...S(0, "play", 2), ...BASE[name], ...more };
