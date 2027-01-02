import { postPlayTiming, POST_PLAY_TIMING } from "../view.js";
import { drawnEarly, fromHelmet } from "../motion/aftermath.js";
import { inStruggle, tackleOutcome } from "../../../js/app/play-moment.js";
import { SACK_AFTER } from "../../../js/gameday/down-view.js";
import { hitOf } from "../camera/measured.js";

// First Person's flow around a tackle that is played out before the whistle
// (sim/contact.js). Where he is drawn on the ground as the play ends, the
// whistle and the cut to the replay come sooner than when the fall follows
// it.

// Whether the picture takes the carrier down during the tackle, so that he
// lies on the turf when the play ends. While it doesn't, the fall is drawn
// after the end, and the wait for the replay (endTiming) and the sound of
// the landing (audio/director.js) keep their earlier timing. A renderer
// that draws the fall early answers true here for the tackles it covers.
// `s` is the finished play, with s.tackle.
export const fallsEarly = drawnEarly;

// Seconds after the play ends. The gap stays under BANNER_MIN
// (hud/live-banner-words.js), so the same banners show as before.
export const DOWNED = {
  tackle: { whistle: 0.2, replay: 0.75 },
  scramble: { whistle: 0.15, replay: 0.4 },
};

const TACKLES = new Set([POST_PLAY_TIMING.completeTackle, POST_PLAY_TIMING.intTackle, POST_PLAY_TIMING.runTackle]);

// A sack seen from the helmet. The fall plays out in the struggle before
// the whistle (camera/down-fall.js) and only settles after it. With no
// struggle the whole fall follows the whistle.
export const SACKED = Object.freeze({
  settle: Object.freeze({ whistle: 0.05, replay: SACK_AFTER.settle }),
  late: Object.freeze({ whistle: 0.2, replay: SACK_AFTER.late }),
});

export function endTiming(s, early = fallsEarly, helmet = fromHelmet) {
  const was = postPlayTiming(s);
  const r = s && s.result;
  if (was === POST_PLAY_TIMING.instant && r && r.kind === "sack" && r.by && !r.oob && helmet()) {
    const T = hitOf(s);
    return T && s.qb && T.carrier === s.qb.id ? SACKED.settle : SACKED.late;
  }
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
const SNAP_RECORDS = ["physics", "clock", "dropPlan", "dropPath", "hitches", "hitch", "mesh", "carryOut", "moves", "misses", "breakdowns", "blocks", "tackle", "struggle", "playAction", "rpoRun", "runFit", "boxAt", "pocket", "feet", "catchWindow", "checkOn", "handed"];
const MAN_RECORDS = ["kin", "breaks", "brk", "brkIn", "startAt", "cover", "carry", "chase", "gathering", "heldBy"];
export function withoutRecords(s) {
  if (!s || s.physics === undefined) return s;
  for (const k of SNAP_RECORDS) delete s[k];
  for (const list of [s.offense, s.defense]) for (const p of list) for (const k of MAN_RECORDS) delete p[k];
  return s;
}
