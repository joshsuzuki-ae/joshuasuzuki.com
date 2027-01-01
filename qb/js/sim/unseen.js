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
