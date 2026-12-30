// The score bug in the less common states of a Situation: tries, the end
// of a quarter or a half, timeouts, the last minutes and the final whistle.

// `parts` are the cells about to be shown, already dressed (hud.js).
// Returns the cells to show.
export function stateParts(parts, app) {
  return parts;
}

// After the cells are in `bug`, on every refresh.
export function stateShown(bug, app) {}

// After the clock in `bug` has ticked.
export function stateTick(bug, app) {}

// More values that, changing, must reach the score bug in the same frame.
export const stateWatched = (app) => [];
