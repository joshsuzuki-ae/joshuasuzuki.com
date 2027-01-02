// Where each hand lies on a true-size football (28 cm), and how its
// fingers close there. Places are as onBall() in clutch.js takes them.
//
// How the fingers close (players/hands.js). `air`: room under the palm.
// f: per finger from the forefinger [spread, bend at the knuckle, bend
// beyond, how firmly that bend is kept, how hard it seeks the ball].
// t: the thumb [swing, lift, bend, root, how firmly, how hard].
import { onBall, laidOn } from "./clutch.js";

const FIRM = { air: 0.8, f: [[24, 28, 40], [9, 28, 40], [3, 28, 40], [-18, 28, 12]], t: [85, 64, 27, 0, 3, 1.5] };
const LIGHT = { air: 0.5, f: [[26, 12, 22, 2, 1], [9, 12, 20, 2, 0.8], [-9, 13, 18, 2, 0.6], [-26, 16, 18, 2, 0.6]], t: [55, 45, 12, 0.3, 3, 1] };
const SOFT = { air: 0.3, f: [[22, 16, 26], [8, 16, 28], [-6, 18, 28], [-20, 20, 28]], t: [65, 45, 15, 0.2, 3, 1] };
// Taking a snap, each thumb keeps to its own side of the ball.
const CUPPED = { air: 0.3, f: [[20, 16, 26], [7, 16, 28], [-6, 18, 28], [-18, 20, 28]], t: [35, 40, 20, 0.3, 4, 0.8] };
const CLAMP = { air: 0, sink: 4, f: [[14, 25, 68, 1.5, 2.5], [6, 25, 68, 1.5, 2.5], [-4, 50, 35, 1.5, 2], [-14, 50, 30, 1.5, 2]], t: [68, 55, 15, 0.2, 1.5, 1.5] };

// The throwing grip, the same from the carry to the throw: the hand on
// the tail half, fingers wrapping across toward the laces, the ring and
// little fingers over them and the thumb round the other side.
export const HOLD = { at: -0.2, round: 61, turn: -106, reach: 0.78, side: 0.07, cup: -4, fit: FIRM };
export const GRIP = onBall(HOLD);
// Held out to the back, the same hand closes more gently: fingers less
// spread and curled round the ball.
export const OFFERING = { ...GRIP, fit: { ...FIRM, air: 0.4, f: [[13, 24, 48, 1.5, 1.5], [5, 26, 48, 1.5, 1.5], [-1, 28, 46, 1.5, 1.5], [-10, 30, 36, 1.5, 1.5]] } };
// The off hand steadies it from the other side, lower and lighter, its
// fingers stopping short of the throwing hand's.
export const STEADYING = { at: -0.04, round: 256, turn: 115, reach: 1.1, side: 0.15, roll: -6, cup: -8, cock: 6, fit: LIGHT };
export const STEADY = onBall(STEADYING);
// Through the fastest part of the swing the hand pivots about the middle
// of the palm, fingers toward the nose, so the wrist stays in line and
// the hand turns over smoothly once the ball is gone.
export const LET = onBall({ ...HOLD, at: -0.26, round: 58, turn: -87, reach: 0.75, side: 0.04, roll: 11, cup: 4, cock: 15 });
// The off hand alone, taking it up as the throwing hand would.
export const MIRROR = onBall({ ...HOLD, round: -HOLD.round, turn: -HOLD.turn });

// Meeting a long snap end-on: fingers up either side, thumbs together
// behind the ball.
const cup = { at: -0.16, reach: 0.85, side: 0, fit: CUPPED };
export const catchGrips = (att) => ({
  r: laidOn(att, [-0.85, 0, -0.3], [-0.1, 0.8, 0.6], cup),
  l: laidOn(att, [0.85, 0.15, -0.3], [0.1, 0.8, 0.6], { ...cup, at: -0.08, fit: { ...CUPPED, t: [45, 40, 20, 0.3, 4, 0.8] } }),
});

// Tucked: the palm on the outside of the upper third, the first two
// fingers hooked over the top tip.
export const tuckGrip = (att) => laidOn(att, [-0.85, 0.49, -0.27], [1, 0.63, 0.4], { at: -0.34, reach: 0.81, side: -0.05, cup: -3, cock: -5, fit: CLAMP });

// Shovelled: palms under either side of the ball.
const scoop = { at: -0.08, reach: 1.0, side: 0.05, fit: SOFT };
export const shovelGrips = (att) => ({
  r: laidOn(att, [-0.88, -0.45, 0], [0.15, 0.4, 0.9], scoop),
  l: laidOn(att, [0.88, -0.45, 0], [-0.15, 0.4, 0.9], scoop),
});
