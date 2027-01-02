// Snaps only the answer key plays (oracle-replay.js studySnap). Of each one
// the key reads whether the ball was thrown, where it came down and the
// result, so work that serves only the picture or the grade is left out.
// Kept beside the state, never in it.

// state -> the time by which the key stops playing it.
const studied = new WeakMap();

export function markStudied(state, until) {
  studied.set(state, until);
}

// Undefined for a snap somebody may watch or grade.
export const studiedUntil = (state) => studied.get(state);

// Every snap a key plays, its scan and shared start too: nobody sees them.
const hidden = new WeakSet();

export function markUnwatched(state) {
  hidden.add(state);
}

export const unwatched = (state) => hidden.has(state) || studied.has(state);

// While the key builds a snap only to time the rush (oracle-replay.js
// sackSnap): asked at the snap, before its bodies are planned, whether that
// same snap has been played already. If so the snap is left unplanned and
// thrown away.
let asked = null;

export function askAtSnap(fn) {
  asked = fn;
}

export const snapKnown = (state) => asked !== null && asked(state);
