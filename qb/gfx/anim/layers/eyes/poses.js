// Authored holds and throws for the view from the quarterback's eyes.
// Directions are in view space: +X left, +Y up, +Z forward.
// Places are [across, up, deep]: across in half picture heights to the
// right, up in half picture heights, deep in arm lengths.
//
// `nose` is the end of the ball that leads in flight. Carried, it points
// down, and the tail, by the throwing hand's forefinger, is on top.
import { norm } from "../../vec.js";
import { attitude, facing, rolledBy } from "./clutch.js";
import { GRIP, STEADY, LET, MIRROR, catchGrips, tuckGrip, shovelGrips } from "./ball-size-grips.js";

const n = (v) => norm(v);
const free = (at, fwd, palm) => ({ at, fwd: n(fwd), palm: n(palm) });

// How much larger the ball is drawn in his own hands than the game asks.
// The game asks for its true size (football/ball-size.js).
export const GROW = 1;

// The throwing grip, the same from the carry to the throw
// (ball-size-grips.js).
export { GRIP };

// In the pocket: upright before the throwing shoulder, the tail leaning
// a little back and the laces turned away under the fingers. Both thumbs
// lie on the near side.
export const CARRY = {
  at: [0.33, -0.9, 1.0],
  ...facing([-0.2, -0.975, 0.1], GRIP, [-0.88, 0, -0.47]),
  r: GRIP, l: STEADY,
  pole: [n([0.45, -0.9, -0.1]), n([-0.55, -0.8, -0.25])], curl: [0.25, 0.25],
  body: [0, 0, 0], twist: -0.15, lean: 0.12, roll: 0,
};

// Meeting a long snap end-on: fingers up either side, thumbs together
// behind the ball. `show`: degrees the ball arrives rolled off the grip,
// laces toward the eye, before the hands work them round. `offer`: the
// right hand as it waits for the snap, back to the eye; the left mirrors it.
const met = attitude([-0.2, -0.4, 1], [-0.08, 0.92, 0.36]);
export const CATCH = {
  at: [0, -0.71, 0.97], ...met, show: 90,
  ...catchGrips(met),
  offer: free([0.19, -0.97, 0.92], [-0.5, 0.7, 0.5], [0.1, 0.55, 0.8]),
  pole: [n([0.5, -0.85, -0.1]), n([-0.5, -0.85, -0.1])], curl: [-0.2, -0.2],
  body: [0, 0, 0], twist: 0, lean: 0.15, roll: 0,
};

// Coming up from under the center already in the grip: nearer the middle
// and leaned a little, a hand either side. By the time his body is back
// in view the stand-in hands (anim/under/) have brought it to the carry.
export const UNDER = {
  ...CARRY, at: [0.2, -0.93, 0.96],
  ...facing([-0.38, -0.9, 0.2], GRIP, [-0.88, 0.1, -0.45]),
};

// Held out to the back at the mesh in both hands, in the same grip.
export const MESH = {
  at: [0, -0.82, 0.97],
  ...rolledBy(facing([0.1, -0.95, 0.2], GRIP, [-0.88, 0, -0.47]), -30),
  r: GRIP, l: STEADY,
  pole: [n([0.6, -0.8, -0.1]), n([-0.6, -0.8, -0.1])], curl: [0.25, 0.25],
  body: [0, 0, 0], twist: 0, lean: 0.15, roll: 0,
};

// Reached out to the left in the off hand alone, which takes it up as
// the throwing hand would.
export const MESH_LEFT = {
  ...MESH, ...rolledBy(facing([-0.1, -0.95, 0.2], MIRROR, [0.88, 0, -0.47]), 30),
  l: MIRROR,
};

// High and tight on the run: the tail up and in, fingers hooked over it,
// the forearm up the outside and the nose down toward the elbow.
const tucked = attitude([-0.3, -0.92, -0.23], [-0.6, 0.3, 0.75]);
export const TUCK = {
  at: [0.68, -0.935, 0.92], ...tucked,
  r: tuckGrip(tucked),
  l: STEADY,
  free: free([-0.85, -1.22, 0.85], [-0.15, 0.55, 0.8], [-0.95, -0.2, 0.1]),
  pole: [n([-0.7, -0.6, -0.4]), n([-1, -0.96, 0.14])], curl: [0.5, 0.3],
  // The shoulder comes out beside the ball, so the forearm runs in line
  // with the hand.
  body: [-0.45, -0.1, 0.25], twist: 0, lean: 0.2, roll: 0,
};

// Arms down once the ball is gone, fingers hanging. Unlike the other
// places these are laid out against the picture's lower edge (rest.js):
// [left, up from that edge, on along it], `at` in arm lengths.
export const REST = {
  l: free([0.34, -0.48, 0.98], [-0.05, -0.9, 0.45], [-1, 0, 0]),
  r: free([-0.32, -0.48, 0.98], [0.05, -0.9, 0.45], [1, 0, 0]),
  pole: [n([0.5, -0.5, -0.7]), n([-0.5, -0.5, -0.7])],
};

// The off hand waits open in front of the chest.
const aim = (at) => free(at, [-0.2, 0.65, 0.75], [-0.55, -0.55, 0.6]);
// The off hand pulls in here, and on to `down` as the ball leaves.
const tuckIn = { ...free([-0.75, -1.8, 0.5], [-0.6, -0.2, 0.7], [-0.5, -0.3, -0.8]), down: [-0.75, -1.9, 0.55] };

// A throw: where the ball is cocked, where it leaves the hand, and the
// path the wrist takes after. `over` bows the swing out and up. Cocked,
// the nose kicks out to the right and back; let go, the hand is outside and under.
export const THROWS = {
  // Flat and quick, the arm coming across and down.
  bullet: {
    cock: {
      at: [0.88, -0.54, 0.97], ...facing([-0.5, -0.85, 0.12], GRIP, [-0.75, 0.1, -0.65]),
      r: GRIP,
      free: aim([-0.25, -1.04, 0.9]),
      pole: [n([0.6, -0.8, 0]), n([-0.8, -0.6, -0.2])], curl: [-0.3, 0.25],
      body: [-0.04, 0, 0], twist: -0.35, lean: 0.05, roll: 0.05,
    },
    over: [1.3, 0.1, 0.8],
    let: {
      at: [0.88, 0.18, 1.05], ...facing([0.15, 0.15, 1], LET, [-0.92, -0.4, 0]),
      r: LET,
      pole: n([-0.9, -0.4, -0.1]), curl: 0.1,
      // `hang`: how the forearm runs from wrist to elbow: out to the
      // side, down through the picture's lower edge, and on along it.
      hang: [0.45, 1, 0.3],
      body: [0.02, 0.06, 0.12], twist: 0.45, lean: 0.15, roll: -0.12,
    },
    // [seconds after release, place, fingers, palm]. The forearm turns
    // over until the thumb points down.
    after: [
      [0.06, [0.8, -0.12, 1.2], n([-0.1, -0.2, 0.95]), n([-0.45, -0.88, -0.2])],
      [0.15, [0.56, -0.6, 1.15], n([0.25, -0.45, 0.85]), n([-0.75, -0.55, -0.35])],
      [0.27, [0.35, -1.1, 1.0], n([0.3, -0.7, 0.65]), n([-0.7, -0.45, -0.55])],
      [0.5, [0.45, -1.9, 0.6], n([0.3, -0.5, 0.8]), n([0.3, -0.8, -0.5])],
    ],
    // `bend`: how far the wrist may snap over after the release.
    end: { body: [0.02, -0.18, 0.05], twist: 0.5, lean: 0.28, roll: -0.05, pole: n([-0.7, -0.7, 0.1]), hang: [0.5, 1, 0.3], bend: 1.5 },
    off: tuckIn,
  },
  // Drawn lower, let go high, and held up after it.
  lob: {
    cock: {
      at: [0.85, -0.55, 0.97], ...facing([-0.5, -0.85, 0.0], GRIP, [-0.7, 0.2, -0.7]),
      r: GRIP,
      free: aim([-0.28, -0.98, 0.92]),
      pole: [n([0.6, -0.8, 0]), n([-0.8, -0.6, -0.2])], curl: [-0.3, 0.25],
      body: [-0.04, -0.03, -0.02], twist: -0.4, lean: -0.02, roll: 0.08,
    },
    over: [1.15, 0.55, 0.8],
    let: {
      at: [0.75, 0.5, 1.03], ...facing([0.1, 0.6, 0.8], LET, [-0.9, -0.42, 0]),
      r: LET,
      pole: n([-0.8, -0.6, 0]), curl: 0.1,
      hang: [0.35, 1, 0.3],
      body: [0.02, 0.1, 0.1], twist: 0.4, lean: 0.05, roll: -0.15,
    },
    after: [
      [0.1, [0.92, -0.12, 1.3], n([-0.1, -0.25, 0.95]), n([-0.45, -0.85, -0.25])],
      [0.24, [0.92, -0.35, 1.3], n([0, -0.45, 0.9]), n([-0.75, -0.55, -0.35])],
      [0.42, [0.7, -0.9, 1.15], n([0.1, -0.7, 0.7]), n([-0.7, -0.45, -0.55])],
      [0.66, [0.5, -1.9, 0.6], n([0.3, -0.5, 0.8]), n([0.3, -0.8, -0.5])],
    ],
    end: { body: [0.05, -0.3, 0.3], twist: 0.45, lean: 0.2, roll: -0.05, pole: n([-0.4, -0.9, 0.1]), hang: [0.3, 1, 0.3], bend: 1.55 },
    off: tuckIn,
  },
};

// The shovel: the ball gathered low in both hands, palms under it, then
// pushed out underhand. `push` is where it leaves them.
const cupped = attitude([0, 0.1, 1], [-0.87, 0.5, -0.05]);
export const SHOVEL = {
  at: [0, -0.86, 0.94], push: [0, -0.73, 1.12], ...cupped,
  ...shovelGrips(cupped),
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
  // Empty hands drawn in to the belly after a handoff, which lies under
  // the picture. Laid out against its lower edge like REST, for the
  // right hand; the left mirrors it. `open`: how the fingers let go.
  fold: {
    ...free([-0.3, -0.42, 0.9], [0.6, -0.3, 0.75], [0.7, -0.55, -0.45]),
    open: { fwd: n([0.15, 0.05, 0.98]), palm: n([0.85, -0.4, 0.3]) },
    curl: 0.45, lean: 0.3,
  },
};
