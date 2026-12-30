// Authored throws and resting arms for the view from the quarterback's
// eyes. The holds themselves are in body.js.
// Directions are in view space: +X left, +Y up, +Z forward.
// Places are [across, up, deep]: across in half picture heights to the
// right, up in half picture heights, deep in arm lengths.
import { norm } from "../../vec.js";

const n = (v) => norm(v);
const free = (at, fwd, palm) => ({ at, fwd: n(fwd), palm: n(palm) });

// Arms down once the ball is gone, fingers hanging. Unlike the other
// places these are laid out against the picture's lower edge (rest.js):
// [left, up from that edge, on along it], `at` in arm lengths.
export const REST = {
  l: free([0.34, -0.48, 0.98], [-0.05, -0.9, 0.45], [-1, 0, 0]),
  r: free([-0.32, -0.48, 0.98], [0.05, -0.9, 0.45], [1, 0, 0]),
  pole: [n([0.5, -0.5, -0.7]), n([-0.5, -0.5, -0.7])],
};

// The off hand pulls in here, and on to `down` as the ball leaves.
const tuckIn = { ...free([-0.75, -1.8, 0.5], [-0.6, -0.2, 0.7], [-0.5, -0.3, -0.8]), down: [-0.75, -1.9, 0.55] };

// A throw: where the ball leaves the hand and the path the wrist takes
// after. `over` bows the swing out and up; `top` and `under` are the nose
// and the way to the palm halfway through it. `palm` is that way at release
// and `dip` how far under the line of flight the nose still points.
export const THROWS = {
  // Flat and quick, the arm coming across and down.
  bullet: {
    over: [1.3, 0.1, 0.8], top: n([-0.95, 0.1, -0.1]), under: n([-0.4, 0.7, -0.4]),
    let: {
      at: [0.88, 0.18, 1.05], nose: n([0.15, 0.15, 1]),
      palm: n([-0.92, -0.2, -0.3]), dip: 0.4,
      pole: n([-0.9, -0.4, -0.1]), curl: 0.1,
      // `hang`: how the forearm runs from wrist to elbow: out to the
      // side, down through the picture's lower edge, and on along it.
      hang: [0.45, 1, 0.3],
      body: [0.02, 0.06, 0.12], twist: 0.45, lean: 0.15, roll: -0.12,
    },
    // [seconds after release, place, fingers, palm]
    after: [
      [0.06, [0.8, -0.12, 1.2], n([0.05, 0.15, 0.98]), n([0.1, -0.98, 0.15])],
      [0.15, [0.56, -0.6, 1.15], n([0.25, -0.2, 0.95]), n([-0.65, -0.75, 0.02])],
      [0.27, [0.35, -1.1, 1.0], n([0.3, -0.55, 0.78]), n([-0.85, -0.5, -0.03])],
      [0.5, [0.45, -1.9, 0.6], n([0.3, -0.5, 0.8]), n([-0.3, -0.8, -0.4])],
    ],
    // `bend`: how far the wrist may snap over after the release.
    end: { body: [0.02, -0.18, 0.05], twist: 0.5, lean: 0.28, roll: -0.05, pole: n([-0.7, -0.7, 0.1]), hang: [0.5, 1, 0.3], bend: 1.5 },
    off: tuckIn,
  },
  // Drawn lower, let go high, and held up after it.
  lob: {
    over: [1.15, 0.55, 0.8], top: n([-0.95, 0.1, -0.1]), under: n([-0.2, 0.9, -0.4]),
    let: {
      at: [0.75, 0.5, 1.03], nose: n([0.1, 0.6, 0.8]),
      palm: n([-0.9, -0.25, -0.3]), dip: 0.7,
      pole: n([-0.8, -0.6, 0]), curl: 0.1,
      hang: [0.35, 1, 0.3],
      body: [0.02, 0.1, 0.1], twist: 0.4, lean: 0.05, roll: -0.15,
    },
    after: [
      [0.1, [0.92, -0.12, 1.3], n([0, 0.1, 0.99]), n([-0.2, -0.97, 0.1])],
      [0.24, [0.92, -0.35, 1.3], n([0.05, -0.2, 0.98]), n([-0.7, -0.7, -0.1])],
      [0.42, [0.7, -0.9, 1.15], n([0.15, -0.3, 0.94]), n([-0.85, -0.5, -0.02])],
      [0.66, [0.5, -1.9, 0.6], n([0.3, -0.5, 0.8]), n([-0.3, -0.8, -0.4])],
    ],
    end: { body: [0.05, -0.3, 0.3], twist: 0.45, lean: 0.2, roll: -0.05, pole: n([-0.4, -0.9, 0.1]), hang: [0.3, 1, 0.3], bend: 1.55 },
    off: tuckIn,
  },
};

// The shovel: where the ball is gathered and where it leaves the hands.
export const SHOVEL = {
  at: [0, -0.88, 0.92], push: [0, -0.72, 1.12],
  pole: [n([0.55, -0.85, -0.1]), n([-0.55, -0.85, -0.1])],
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
