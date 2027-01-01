// Field coordinates, in yards. x runs across the field from the offense's left
// sideline (0) to its right sideline (FIELD_WIDTH). y runs from the offense's own
// goal line (0) to the opponent's goal line (100); end zones extend 10 more each
// way. z is height above the turf.

export const FIELD_WIDTH = 160 / 3;
export const CENTER_X = FIELD_WIDTH / 2;
export const HASH_LEFT = 23.583; // NFL hashes sit 70'9" in from each sideline.
export const HASH_RIGHT = FIELD_WIDTH - HASH_LEFT;
export const NUMBERS_LEFT = 12; // top of the painted numbers
export const NUMBERS_RIGHT = FIELD_WIDTH - 12;
export const GOAL_OPP = 100;
export const END_LINE_OPP = 110;
export const END_LINE_OWN = -10;
export const GRAVITY = 10.73; // yd/s^2

export const OL_SPACING = 1.3; // center to center, with 2-3 ft splits
// The shared engine's front (front.js): measured splits, and where an inline
// tight end stands, inside the 4.5 yards that mark him as inline.
export const LINE_SPLIT = 1.6;
export const INLINE_TE = 4.38;
export const WING_OUT = 5.7; // a wing off an inline tight end's hip

export function hashX(spot) {
  if (spot === "L") return HASH_LEFT;
  if (spot === "R") return HASH_RIGHT;
  return CENTER_X;
}

export function inBounds(x, y) {
  return x > 0 && x < FIELD_WIDTH && y > END_LINE_OWN && y < END_LINE_OPP;
}

export function describeSpot(y) {
  const yl = Math.round(y);
  if (yl === 50) return "midfield";
  if (yl < 50) return `your ${Math.max(1, yl)}`;
  return `their ${Math.max(1, 100 - yl)}`;
}

export function downLabel(down) {
  return ["", "1st", "2nd", "3rd", "4th"][down] || `${down}th`;
}

export function distanceLabel(togo, los) {
  if (los + togo >= GOAL_OPP) return "Goal";
  if (togo < 1) return "inches";
  return String(Math.round(togo));
}

// A successful play: 40% of the distance on first down, 60% on second, all
// of it on third and fourth. It keeps the offense on schedule.
const SUCCESS_SHARE = { 1: 0.4, 2: 0.6 };
export function successYards({ down, togo }) {
  return togo * (SUCCESS_SHARE[down] ?? 1);
}
