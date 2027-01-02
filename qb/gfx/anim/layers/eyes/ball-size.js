// How the hold seen from the quarterback's eyes is framed for a ball of
// full size. The grips themselves are fitted to it in poses.js.

// The ball's length over the arm's length that the holds are fitted to.
export const FITTED = 0.53;
// How much further off than an arm's length a fitted ball is carried, so
// the whole hold keeps a natural size in the picture.
const OFF = 1.25;
// The share of any other size that distance makes up for.
const FOLLOW = 0.5;

// How many times further off than authored a hold is laid out, for a ball
// `size` long beside an arm `L` long.
export function farther(size, L) {
  return Math.min(1.5, Math.max(1, OFF * Math.pow(size / (FITTED * L), FOLLOW)));
}

// How much further off, in authored depths, the ball goes through the
// windup and the swing, [bullet, lob]. A bullet is carried a little
// further so it grows only moderately where it crosses the field; a high
// lob comes in a touch to stay within reach.
export const THROW_OFF = { cock: [0.05, 0.01], over: [0.05, -0.02], let: [0.04, -0.02] };
export const throwOff = (what, lob = 0) => { const [a, b] = THROW_OFF[what]; return a + (b - a) * Math.min(1, Math.max(0, lob)); };
// How much nearer the picture's lower edge the shoulders may come under a
// high release, in arm lengths.
export const SWING_ROOM = 0.05;
// How much of the extra reach authored for the mesh is kept: the hold is
// already carried further off.
export const MESH_REACH = 0.4;
// On an upright screen the hold is carried at this share of that distance.
export const TALL_NEAR = 0.97;
// The stand-in hands under center (anim/under/) were laid out nearer than
// the carry; they take this share of the same distance.
export const UNDER_OFF = 0.94;
