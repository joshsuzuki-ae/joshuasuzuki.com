import { postPlayTiming, POST_PLAY_TIMING } from "../view.js";
import { inStruggle, tackleOutcome } from "../../../js/app/play-moment.js";
import { fallsEarly } from "./early-fall.js";

export { fallsEarly };

// First Person's flow around a tackle that is played out before the whistle
// (sim/contact.js). Where he is drawn on the ground as the play ends
// (early-fall.js), the whistle and the cut to the replay come sooner than
// when the fall follows it.

// Seconds after the play ends. The gap stays under BANNER_MIN
// (hud/live-banner-words.js), so the same banners show as before.
export const DOWNED = {
  tackle: { whistle: 0.2, replay: 0.75 },
  scramble: { whistle: 0.15, replay: 0.4 },
};

const TACKLES = new Set([POST_PLAY_TIMING.completeTackle, POST_PLAY_TIMING.intTackle, POST_PLAY_TIMING.runTackle]);

export function endTiming(s, early = fallsEarly) {
  const was = postPlayTiming(s);
  if (!s || !s.tackle || !early(s)) return was;
  if (TACKLES.has(was)) return DOWNED.tackle;
  return was === POST_PLAY_TIMING.scrambleTackle ? DOWNED.scramble : was;
}

// Who is bringing the quarterback down, for the helmet view.
export function sackerOf(s) {
  if (!s) return null;
  if (s.phase === "dead") return s.result && s.result.kind === "sack" && s.result.by ? s.result.by : null;
  return inStruggle(s) && tackleOutcome(s) === "sack" ? s.tackle.by : null;
}

// A scripted kneel or spike is copied from the snap before it. What that
// snap's bodies did isn't part of it.
const SNAP_RECORDS = ["physics", "clock", "dropPlan", "dropPath", "hitches", "hitch", "mesh", "carryOut", "moves", "misses", "breakdowns", "blocks", "tackle", "struggle", "playAction", "rpoRun", "runFit", "pocket", "feet", "catchWindow"];
const MAN_RECORDS = ["kin", "breaks", "brk", "brkIn", "startAt", "cover", "carry", "chase", "gathering", "heldBy"];
export function withoutRecords(s) {
  if (!s || s.physics === undefined) return s;
  for (const k of SNAP_RECORDS) delete s[k];
  for (const list of [s.offense, s.defense]) for (const p of list) for (const k of MAN_RECORDS) delete p[k];
  return s;
}
