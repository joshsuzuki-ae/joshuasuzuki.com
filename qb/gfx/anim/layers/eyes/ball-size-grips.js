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
const CLAMP = { air: 0, sink: 4, f: [[14, 40, 70, 1.5, 2.5], [6, 40, 70, 1.5, 2.5], [-4, 45, 46, 1.5, 2], [-14, 45, 41, 1.5, 2]], t: [70, 54, 15, 0.2, 1.5, 1.5] };

// The throwing grip, the same from the carry to the throw: the hand on
// the tail half, fingers wrapping across toward the laces, the ring and
// little fingers over them and the thumb round the other side.
export const HOLD = { at: -0.2, round: 61, turn: -106, reach: 0.78, side: 0.07, cup: -4, fit: FIRM };
export const GRIP = onBall(HOLD);
// The off hand steadies it from the other side, lower and lighter, its
// fingers stopping short of the throwing hand's.
export const STEADYING = { at: -0.04, round: 256, turn: 115, reach: 1.1, side: 0.15, roll: -6, cup: -8, cock: 6, fit: LIGHT };
export const STEADY = onBall(STEADYING);
// Through the fastest part of the swing the hand pivots about the middle
// of the palm, fingers toward the nose, so the wrist stays in line.
export const LET = onBall({ ...HOLD, at: -0.23, round: 50, turn: -82, reach: 0.87, side: 0.04, roll: 8, cup: -3 });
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
export const tuckGrip = (att) => laidOn(att, [-0.86, 0.47, -0.15], [0.81, 0.5, 0.34], { at: -0.3, reach: 0.68, side: -0.04, cup: 2, roll: -3, cock: 3, fit: CLAMP });

// Shovelled: palms under either side of the ball.
const scoop = { at: -0.08, reach: 1.0, side: 0.05, fit: SOFT };
export const shovelGrips = (att) => ({
  r: laidOn(att, [-0.88, -0.45, 0], [0.15, 0.4, 0.9], scoop),
  l: laidOn(att, [0.88, -0.45, 0], [-0.15, 0.4, 0.9], scoop),
});
