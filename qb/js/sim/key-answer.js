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

// The answer's twin, while the key still holds what made it one.
function twinOf(key) {
  if (!key.twin || key.beaten || key.answers) return null;
  const [a, b] = key.reads;
  const holds = !!b && a.id === key.bestId && b.id === key.twin && b.grade === "B" && !!a.route && b.route === a.route && b.value <= a.value;
  return holds && b.value >= ANSWER_WORTH && caughtEnough(b) && b.int === 0 && !(b.chosenOn && b.chosenOn.int) ? b : null;
}

// The key's answers, in order: the reads a right read is thrown to. A
// pure function of the key's own fields. Each passes the answer's tests:
// studied as the best (bestId), or named in `answers`; worth ANSWER_WORTH or
// more; caught enough on its fresh study. The Daily's keys have one, their
// first read, and must not be out-valued by another read on the numbers the
// card shows (beaten). `atTheLine`: a key made under his calls at the line,
// which can't be drawn again as the Daily is when another read beats its
// first, so being beaten doesn't count against it; the best of the reads that
// beat it is a second answer (`answers`, oracle.js) if it was picked in none
// of its studied throws. If only the second passes, it is the answer alone.
// (The Daily also makes a shovel's only throw once and draws again if it
// isn't caught: game.js onlyThrowCaught, which needs the game.)
// `twin`: on any key, the id of the second read when it runs the first's
// route and neither is clearly the better throw (oracle.js TWIN). Both are
// answers, wherever the key was made.
export function keyAnswers(key, { atTheLine = false } = {}) {
  if (!key || !key.bestId || !key.reads.length) return [];
  const passes = (rd) => !!rd && rd.value >= ANSWER_WORTH && caughtEnough(rd);
  const twin = twinOf(key);
  if (twin) return passes(key.reads[0]) ? [key.reads[0], twin] : [];
  if (!atTheLine) return !key.beaten && passes(key.reads[0]) ? [key.reads[0]] : [];
  const ids = key.answers || [key.bestId];
  return ids.map((id) => key.reads.find((rd) => rd.id === id)).filter((rd, i) => passes(rd) && (i === 0 || (rd.chosenOn && rd.chosenOn.int === 0 && rd.int === 0)));
}

// Whether the key has an answer (keyAnswers): the one place that decides.
export function keyHasAnswer(key, opts) {
  return keyAnswers(key, opts).length > 0;
}
