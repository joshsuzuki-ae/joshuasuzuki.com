// Whether an answer key has an answer: the Daily's own tests on its first
// read. A leaf module (no imports), so the engine, the oracle, the draw and
// the grade read one definition. The Daily draws a snap again until its key
// passes them (game.js); a key made under his calls at the line has an answer
// only if it passes them too (engine.js answerRead: the no-pick rule, the
// grade, the card and the day's best possible).

// Worth at least this much: what a clear key needs, so a right read isn't a
// shovel for no gain on third and one.
export const ANSWER_WORTH = 0.25;
// A good throw is caught at least half the time; a deep ball (DEEP_AIR yards
// in the air) three times in eight. A sound read is held to it too
// (oracle.js).
const CAUGHT = 0.5;
const DEEP_CAUGHT = 0.375;
const DEEP_AIR = 20;
export const caughtEnough = (rd) => rd.comp >= ((rd.air ?? 0) >= DEEP_AIR ? DEEP_CAUGHT : CAUGHT) - 1e-9;

// True when the key's first read is its answer: studied as the best
// (bestId), worth ANSWER_WORTH or more, caught enough on its fresh study, and
// not out-valued by another read on the numbers the card shows (beaten). A
// key with no reads has none. A pure function of the key's own fields.
// `atTheLine`: a key made under his calls at the line, which can't be drawn
// again as the Daily's is when another read beats its first, so being beaten
// doesn't count against it. (The Daily also makes a shovel's only throw once
// and draws again if it isn't caught: game.js onlyThrowCaught, which needs the
// game.)
export function keyHasAnswer(key, { atTheLine = false } = {}) {
  if (!key || !key.bestId || (key.beaten && !atTheLine)) return false;
  const rd = key.reads[0];
  return !!rd && rd.value >= ANSWER_WORTH && caughtEnough(rd);
}
