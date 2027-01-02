// How large the football is drawn in a player's hands. Every caller that
// sizes a held ball, or poses hands round one, asks here.

// Length of a regulation ball in yards.
export const TRUE_LENGTH = 0.31;

// Held size over true size, beside the body that holds it: seen from
// outside, and seen from the quarterback's own eyes.
export const HELD = 1;
// From the eyes a little over, to match the model's long hands.
export const HELD_IN_EYES = 1.04;

// How large the body seen from inside is drawn (EYES.size in anim/core.js).
export const EYES_BODY = 0.8;
// The ball in that body's hands over true length.
export const EYES_BALL = EYES_BODY * HELD_IN_EYES;

// A ball enlarged for a far camera keeps this share of its flying size
// in the hands.
const ENLARGED = 0.72;

// Drawn length of a held ball seen from outside. ballK: how far beyond
// true size the ball is asked for; scale: the same for the players.
export const heldLength = (ballK = 1, scale = 1) => TRUE_LENGTH * Math.max(scale * HELD, ballK * ENLARGED);

// The same in the hands of the man whose eyes the view is from.
export const eyesLength = (ballK = 1, eyesBall = EYES_BALL) => TRUE_LENGTH * ballK * eyesBall;

// Whether the ball is asked for enlarged all the time, as QB1's live
// broadcast view does. Its changes of size stay as they always were.
export const broadcastBall = (ballK = 1, scale = 1) => ballK > 1.6 * scale;
