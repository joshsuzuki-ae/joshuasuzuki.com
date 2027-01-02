// How the hold seen from the quarterback's eyes is framed for a ball of
// full size. The grips themselves are fitted to it in poses.js.
import { lerp, smooth } from "../../locomotion/math.js";

// The ball's length over the arm's length that the holds are fitted to.
export const FITTED = 0.493;
// How much further off than an arm's length a fitted ball is carried, so
// the whole hold stays compact in the picture.
const OFF = 1.49;
// The share of any other size that distance makes up for.
const FOLLOW = 0.5;
// The distance the holds were authored at.
export const AUTHORED = 1.09;

// How many times further off than authored a hold is laid out, for a ball
// `size` long beside an arm `L` long.
export function farther(size, L) {
  return Math.min(1.8, Math.max(1, OFF * Math.pow(size / (FITTED * L), FOLLOW)));
}

// Brings the shoulders along under a hold at `c`, carried `far` times
// further off than authored, so the arms keep their bend. They slide
// along `floor`, the inward normal of the picture's lower edge, and stay
// below it. `body` is in arm lengths.
export function follow(body, c, far, floor, L) {
  const k = (1.5 * Math.max(0, 1 - AUTHORED / far)) / L;
  const up = c[1] * floor[1] + c[2] * floor[2];
  body[0] += c[0] * k * 0.9;
  body[1] += (c[1] - up * floor[1]) * k;
  body[2] += (c[2] - up * floor[2]) * k;
  return body;
}

// Brings a free hand waiting under the picture at `at` along the same
// way, straight out, so it leaves the ball without crossing it.
export function followFree(at, c, far, floor) {
  const k = 0.9 * Math.max(0, 1 - AUTHORED / far);
  const up = c[1] * floor[1] + c[2] * floor[2];
  at[1] += (c[1] - up * floor[1]) * k;
  at[2] += (c[2] - up * floor[2]) * k;
  return at;
}

// How much further off, in authored depths, the ball is cocked, so it
// does not grow on the way back. `up` is the authored height of the place
// it will be let go from: a high release has less reach, so less is added.
export const cockOff = (up) => lerp(0.04, 0.03, smooth(0.2, 0.5, up));
// And midway back, in arm lengths.
export const BACK_OFF = 0.03;
// The same where it is let go.
export const LET_OFF = 0.04;
// Where it is let go moves a little toward the middle and down, more for
// a high release, in half picture heights [across, up].
export const letShift = (up) => { const k = smooth(0.15, 0.5, up); return [-0.03 - 0.06 * k, -0.02 - 0.08 * k]; };
// Radians the chest rolls at full cock to lift the throwing shoulder
// toward the ball, more on an upright screen (`tall` 0..1).
export const cockRoll = (tall) => -0.1 - 0.25 * tall;
// How much nearer the picture's lower edge, in arm lengths, the shoulders
// may come under a wrist `up` arm lengths above that edge, so a high
// release reaches further.
export const swingRoom = (up) => 0.05 * smooth(0.6, 0.8, up);
// How high over the picture's lower edge a wrist can reach from a
// shoulder kept below it, in arm lengths.
const REACH_UP = 0.84;
// Draws place `c` in along the line of sight until the wrist at `w`,
// holding the ball there, is within that reach.
export function withinReach(c, w, floor, L) {
  const up = w[1] * floor[1] + w[2] * floor[2], most = REACH_UP * L;
  if (up <= most) return c;
  const own = c[1] * floor[1] + c[2] * floor[2];
  if (own <= 1e-3) return c;
  const k = Math.max(0.5, (most - (up - own)) / own);
  c[0] *= k; c[1] *= k; c[2] *= k;
  return c;
}

// On an upright screen the hold is carried at this share of that distance.
export const TALL_NEAR = 0.85;
// The stand-in hands under center (anim/under/) take this share of it.
export const UNDER_OFF = 0.92;
