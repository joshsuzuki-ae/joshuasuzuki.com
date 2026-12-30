// Authored holds and throws for the view from the quarterback's eyes.
// Directions are in view space: +X left, +Y up, +Z forward.
// Places are [across, up, deep]: across in half picture heights to the
// right, up in half picture heights, deep in arm lengths.
import { norm } from "../../vec.js";

const n = (v) => norm(v);
const grip = (out, along, slide = 0, back = 1.1) => ({ out: n(out), along: n(along), slide, back, gap: 0 });
const free = (at, fwd, palm) => ({ at, fwd: n(fwd), palm: n(palm) });

// In the pocket: nose up and in, the throwing hand's fingers over the
// laces from the right, the other hand cupping the front from below.
// `top`: `up` is where the top of the ball sits.
export const CARRY = {
  at: [0.22, -0.74, 0.95], top: true,
  nose: n([0.58, 0.62, 0.5]), lace: n([-0.2, 0.55, -0.85]),
  r: grip([-0.88, -0.25, 0.3], [0.35, 0.82, 0.4], -0.08, 1.1),
  l: grip([0.7, -0.7, 0.15], [-0.25, 0.62, 0.72], 0.14, 1.4),
  pole: [n([0.6, -0.8, -0.1]), n([-0.65, -0.75, -0.15])], curl: [0.25, 0.25],
  body: [0, 0, 0], twist: -0.1, lean: 0.12, roll: 0,
};

// Meeting the snap: the ball nearly level, as it comes, cupped from
// either side.
export const CATCH = {
  at: [0, -0.8, 0.95],
  nose: n([0.05, 0.15, 1]), lace: n([0, 1, -0.15]),
  r: grip([-0.8, -0.6, 0.1], [-0.1, 0.5, 0.85], -0.05, 1.4),
  l: grip([0.8, -0.6, 0.1], [0.1, 0.5, 0.85], -0.05, 1.4),
  pole: [n([0.6, -0.8, -0.1]), n([-0.6, -0.8, -0.1])], curl: [-0.2, -0.2],
  body: [0, 0, 0], twist: 0, lean: 0.15, roll: 0,
};

// High and tight on the run, the right hand over the nose.
export const TUCK = {
  at: [0.85, -0.78, 0.85], top: true,
  nose: n([0.3, 0.75, 0.6]), lace: n([-0.3, 0.5, -0.8]),
  r: grip([-0.8, -0.3, 0.5], [0.5, 0.8, 0.3], 0.12, 1.05),
  l: CARRY.l,
  free: free([-0.85, -1.2, 0.85], [-0.15, 0.55, 0.8], [-0.95, -0.2, 0.1]),
  pole: [n([0.4, -0.8, -0.45]), n([-0.5, -0.8, -0.35])], curl: [0.9, 0.3],
  body: [0, -0.02, 0], twist: 0, lean: 0.2, roll: 0,
};

// Arms down once the ball is gone, fingers hanging. Unlike the other
// places these are laid out against the picture's lower edge (rest.js):
// [left, up from that edge, on along it], `at` in arm lengths.
export const REST = {
  l: free([0.34, -0.48, 0.98], [-0.05, -0.9, 0.45], [-1, 0, 0]),
  r: free([-0.32, -0.48, 0.98], [0.05, -0.9, 0.45], [1, 0, 0]),
  pole: [n([0.5, -0.5, -0.7]), n([-0.5, -0.5, -0.7])],
};

const aim = (at) => free(at, [-0.12, 0.6, 0.8], [-0.45, -0.65, 0.55]);
// The off hand pulls in here, and on to `down` as the ball leaves.
const tuckIn = { ...free([-0.75, -1.8, 0.5], [-0.6, -0.2, 0.7], [-0.5, -0.3, -0.8]), down: [-0.75, -1.9, 0.55] };

// A throw: where the ball is cocked, where it leaves the hand, and the
// path the wrist takes after. `over` bows the swing out and up.
export const THROWS = {
  // Flat and quick, the arm coming across and down.
  bullet: {
    cock: {
      at: [1.05, -0.62, 0.82], nose: n([0.3, 0.75, 0.6]), lace: n([0.5, 0.3, -0.8]),
      r: grip([-0.8, -0.5, 0.3], [0.3, 0.9, 0.3], -0.08, 1.1),
      free: aim([-0.55, -1.1, 0.9]),
      pole: [n([0.6, -0.8, 0]), n([-0.85, -0.5, -0.2])], curl: [-0.3, 0.25],
      body: [-0.04, 0, 0], twist: -0.35, lean: 0.05, roll: 0.05,
    },
    over: [1.3, 0.1, 0.8],
    let: {
      at: [0.88, 0.18, 1.05], nose: n([0.15, 0.15, 1]),
      r: grip([-0.88, 0.05, -0.45], [0.15, 0.7, 0.7], -0.07, 1.25),
      pole: n([-0.9, -0.4, -0.1]), curl: 0.1,
      // `hang`: how the forearm runs from wrist to elbow: out to the
      // side, down through the picture's lower edge, and on along it.
      hang: [0.45, 1, 0.3],
      body: [0.02, 0.06, 0.12], twist: 0.45, lean: 0.15, roll: -0.12,
    },
    // [seconds after release, place, fingers, palm]
    after: [
      [0.06, [0.8, -0.12, 1.2], n([-0.1, -0.2, 0.95]), n([0.35, -0.9, -0.15])],
      [0.15, [0.56, -0.6, 1.15], n([0.25, -0.45, 0.85]), n([0.4, -0.8, -0.45])],
      [0.27, [0.35, -1.1, 1.0], n([0.3, -0.7, 0.65]), n([0.3, -0.6, -0.75])],
      [0.5, [0.45, -1.9, 0.6], n([0.3, -0.5, 0.8]), n([0.8, -0.4, -0.3])],
    ],
    // `bend`: how far the wrist may snap over after the release.
    end: { body: [0.02, -0.18, 0.05], twist: 0.5, lean: 0.28, roll: -0.05, pole: n([-0.7, -0.7, 0.1]), hang: [0.5, 1, 0.3], bend: 1.5 },
    off: tuckIn,
  },
  // Drawn lower, let go high, and held up after it.
  lob: {
    cock: {
      at: [0.98, -0.74, 0.8], nose: n([0.25, 0.92, 0.3]), lace: n([0.5, 0.15, -0.85]),
      r: grip([-0.75, -0.6, 0.25], [0.25, 0.95, 0.2], -0.1, 1.1),
      free: aim([-0.5, -1.02, 0.92]),
      pole: [n([0.6, -0.8, 0]), n([-0.8, -0.6, -0.2])], curl: [-0.3, 0.25],
      body: [-0.04, -0.03, -0.02], twist: -0.4, lean: -0.02, roll: 0.08,
    },
    over: [1.15, 0.55, 0.8],
    let: {
      at: [0.75, 0.5, 1.03], nose: n([0.1, 0.6, 0.8]),
      r: grip([-0.8, -0.3, -0.5], [0.15, 0.9, 0.4], -0.07, 1.25),
      pole: n([-0.8, -0.6, 0]), curl: 0.1,
      hang: [0.35, 1, 0.3],
      body: [0.02, 0.1, 0.1], twist: 0.4, lean: 0.05, roll: -0.15,
    },
    after: [
      [0.1, [0.92, -0.12, 1.3], n([-0.1, -0.25, 0.95]), n([0.35, -0.9, -0.25])],
      [0.24, [0.92, -0.35, 1.3], n([0, -0.45, 0.9]), n([0.4, -0.8, -0.45])],
      [0.42, [0.7, -0.9, 1.15], n([0.1, -0.7, 0.7]), n([0.35, -0.65, -0.7])],
      [0.66, [0.5, -1.9, 0.6], n([0.3, -0.5, 0.8]), n([0.8, -0.4, -0.3])],
    ],
    end: { body: [0.05, -0.3, 0.3], twist: 0.45, lean: 0.2, roll: -0.05, pole: n([-0.4, -0.9, 0.1]), hang: [0.3, 1, 0.3], bend: 1.55 },
    off: tuckIn,
  },
};

// The shovel: the ball gathered low in both hands, palms under it, then
// pushed out underhand. `push` is where it leaves them.
export const SHOVEL = {
  at: [0, -0.88, 0.92], push: [0, -0.72, 1.12],
  nose: n([0, 0.3, 1]), lace: n([0, 1, -0.3]),
  r: grip([-0.7, -0.7, -0.05], [0.1, 0.3, 0.95], -0.05, 1.35),
  l: grip([0.7, -0.7, -0.05], [-0.1, 0.3, 0.95], -0.05, 1.35),
  pole: [n([0.55, -0.85, -0.1]), n([-0.55, -0.85, -0.1])], curl: [0.1, 0.1],
  body: [0, -0.03, 0], twist: 0, lean: 0.22, roll: 0,
};

// Both hands going on after a ball let go underhand or handed off.
// [seconds after, wrist of the right hand, fingers, palm]; the left mirrors it.
export const PUSHES = {
  flip: {
    after: [
      [0.1, [0.42, -0.86, 1.28], n([-0.15, 0.2, 0.95]), n([0.3, 0.85, 0.4])],
      [0.2, [0.5, -0.9, 1.26], n([-0.25, 0.25, 0.95]), n([0.4, 0.8, 0.4])],
      [0.4, [0.7, -1.7, 0.9], n([-0.2, -0.3, 0.95]), n([0.8, 0.3, 0.2])],
    ],
    curl: -0.3, lean: 0.22,
  },
  give: {
    after: [
      [0.1, [0.36, -0.92, 1.12], n([0.1, 0.05, 1]), n([0.7, -0.3, 0.6])],
      [0.18, [0.42, -1.0, 1.1], n([0, -0.05, 1]), n([0.75, -0.4, 0.5])],
      [0.36, [0.6, -1.7, 0.85], n([0.1, -0.4, 0.9]), n([0.9, -0.3, 0])],
    ],
    curl: -0.15, lean: 0.2,
  },
};
