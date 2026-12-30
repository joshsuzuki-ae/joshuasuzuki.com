// Authored holds and throws for the view from the quarterback's eyes.
// Directions are in view space: +X left, +Y up, +Z forward.
// Places are [across, up, deep]: across in half picture heights to the
// right, up in half picture heights, deep in arm lengths.
// Grips are kept in the ball's own frame (hold.js). The nose is the end
// that leads in flight; carried, it points down.
import { norm, mul, qm, qa } from "../../vec.js";
import { onBall, inView, ballQ, byNose, axes, fingers } from "./hold.js";

const n = (v) => norm(v);
const free = (at, fwd, palm) => ({ at, fwd: n(fwd), palm: n(palm) });

// How much larger the ball is drawn in his own hands, nearer its true
// size beside them.
export const BIGGER = 1.2;

// The throwing grip, kept from the carry to the release: on the back
// half of the ball, the forefinger toward the tail, the middle fingers
// across the laces, the thumb opposite and a little air under the palm.
export const GRIP = onBall(1, {
  deg: 78, at: -0.09, tip: -28, cup: -10, seat: [0, 10.5], air: 1.2,
  fit: fingers({ spread: [8, 1, -6, -12], bend: [28, 28], thumb: [45, 52, 22], air: 0.6, pull: 1.2, tie: 0.5, web: 0.2 }),
});
// The other hand steadies it from the far side, fingers spread and short
// of the laces, its thumb just under the throwing thumb.
const STEADY = onBall(0, {
  deg: 258, at: 0.02, way: 1, tip: -28, cup: -5, seat: [0, 11.5], air: 0.5,
  fit: fingers({ spread: [12, 2, -8, -17], bend: [20, 24], thumb: [35, 66, 22], air: 0.2, pull: 1, tie: 0.8, web: 0.4 }),
});
const LIGHT = fingers({ spread: [10, 2, -7, -15], bend: [18, 22], thumb: [40, 40, 16], air: 0.2, pull: 1, tie: 1, web: 0.6 });
const OPEN = fingers({ spread: [14, 3, -9, -20], bend: [16, 20], thumb: [50, 35, 14], air: 0.2, pull: 1, tie: 1, web: 1 });

// A hold with the ball turned by `B`. Hands left out keep the carry's
// grips; hands described in view are laid on the ball there.
function held(B, k) {
  const on = (i, g, or, fit) => (!g ? or : g.q ? g : inView(i, B, { air: 0.5, fit, ...g }));
  return { ...k, ...axes(B), r: on(1, k.r, GRIP), l: on(0, k.l, STEADY, LIGHT) };
}
// The ball's frame with its nose along `nose` and the throwing palm
// facing `palm`, rolled `deg` further about the nose.
const rolled = (nose, palm, deg = 0) => qm(qa(n(nose), (deg * Math.PI) / 180), byNose(GRIP, nose, palm));

// In the pocket, high before the throwing-side chest: nearly upright,
// tail on top, the laces turned away under the throwing fingers and both
// thumbs toward the body. `top`: `up` is where the top of the ball sits.
export const CARRY = held(ballQ([-0.11, -0.96, 0.26], [-0.55, 0.27, 0.79]), {
  at: [0.32, -0.62, 0.85], top: true,
  pole: [n([0.6, -0.8, -0.1]), n([-0.2, -1, -0.2])], curl: [0.25, 0.25],
  body: [0, 0, 0], twist: -0.15, lean: 0.12, roll: 0,
});

// Meeting a shotgun snap end-on: palms forward, thumbs together behind
// the ball, fingers spread up and out. The laces land a quarter turn off
// the throwing fingers and are rolled round to them.
const MEET = [-0.75, 0.05, -0.65];
export const CATCH = held(rolled([-0.05, -0.2, 1], mul(MEET, -1), 75), {
  at: [0.04, -0.8, 0.95],
  r: { out: MEET, fwd: [-0.5, 0.8, 0.35], at: -0.12, seat: [1, 11], fit: OPEN },
  l: { out: [0.75, 0.05, -0.65], fwd: [0.5, 0.8, 0.35], at: -0.12, seat: [1, 11], fit: OPEN },
  pole: [n([0.6, -0.8, -0.1]), n([-0.6, -0.8, -0.1])], curl: [-0.2, -0.2],
  body: [0, 0, 0], twist: 0, lean: 0.15, roll: 0,
});

// Taking it from under center: the throwing hand on top with the laces
// in its fingers, the other folded under, the far tip to become the nose.
export const UNDER = held(rolled([-0.1, -0.25, 1], [0.3, -0.95, 0]), {
  at: [0.05, -0.88, 0.9],
  l: { out: [0.3, -0.95, 0], fwd: [-0.7, 0, 0.7], at: 0.05, seat: [0, 11] },
  pole: [n([0.6, -0.8, -0.1]), n([-0.8, -0.5, -0.2])], curl: [0.2, 0.2],
  body: [0, 0, 0], twist: 0, lean: 0.2, roll: 0,
});

// Offered out to the back at the mesh in both hands.
export const MESH = held(rolled([0, -0.1, 1], [0.75, -0.65, 0]), {
  at: [0, -0.8, 0.95],
  l: { out: [0.75, -0.65, 0], fwd: [-0.2, 0.3, 0.9], at: 0.05, seat: [0, 11.5] },
  pole: [n([0.6, -0.8, -0.1]), n([-0.6, -0.8, -0.1])], curl: [0.2, 0.2],
  body: [0, 0, 0], twist: 0, lean: 0.15, roll: 0,
});

// High and tight on the run: the hand slid up over the top tip, the
// forearm along the outside of the ball.
const CAP = [-0.65, 0.45, 0.4];
export const TUCK = held(rolled([-0.25, -0.9, -0.35], mul(CAP, -1)), {
  at: [0.62, -0.7, 0.8], top: true,
  r: { out: CAP, fwd: [0.6, 0.5, -0.3], at: -0.28, seat: [0, 11], air: 0.6, fit: fingers({ spread: [12, 2, -8, -18], bend: [35, 40], thumb: [40, 40, 18], air: 0.3, pull: 1.3, tie: 0.6, web: 0.5 }) },
  free: free([-0.75, -1.22, 0.82], [-0.2, 0.55, 0.8], [-0.95, -0.2, 0.1]),
  pole: [n([0.4, -0.8, -0.45]), n([-0.35, -0.9, -0.3])], curl: [0.4, 0.3],
  body: [0, -0.02, 0], twist: 0, lean: 0.2, roll: 0,
});

// Arms down once the ball is gone, fingers hanging. Unlike the other
// places these are laid out against the picture's lower edge (rest.js):
// [left, up from that edge, on along it], `at` in arm lengths.
export const REST = {
  l: free([0.34, -0.48, 0.98], [-0.05, -0.9, 0.45], [-1, 0, 0]),
  r: free([-0.32, -0.48, 0.98], [0.05, -0.9, 0.45], [1, 0, 0]),
  pole: [n([0.5, -0.5, -0.7]), n([-0.5, -0.5, -0.7])],
};

const aim = (at) => free(at, [-0.2, 0.7, 0.7], [-0.6, -0.55, 0.5]);
// The off hand pulls in here, and on to `down` as the ball leaves.
const tuckIn = { ...free([-0.75, -1.8, 0.5], [-0.6, -0.2, 0.7], [-0.5, -0.3, -0.8]), down: [-0.75, -1.9, 0.55] };

// A throw: where the ball is cocked, where it leaves the hand, and the
// path the wrist takes after. `over` bows the swing out and up. The grip
// never changes. As it lets go the nose trails the line of flight by
// `trail` [left, up] and the laces lie toward `lace`; the ball comes
// round onto its line just out of the hand. After, the forearm turns
// over and the thumb goes down.
export const THROWS = {
  // Flat and quick, the arm coming across and down.
  bullet: {
    cock: held(ballQ([-0.25, -0.9, -0.35], [-0.85, 0.1, 0.5]), {
      at: [1.05, -0.62, 0.82],
      free: aim([-0.3, -1.12, 0.88]),
      pole: [n([0.6, -0.8, 0]), n([-0.8, -0.55, -0.2])], curl: [-0.2, 0.25],
      body: [-0.04, 0, 0], twist: -0.35, lean: 0.05, roll: 0.05,
    }),
    over: [1.3, 0.1, 0.8],
    let: {
      at: [0.88, 0.18, 1.05], nose: n([0.15, 0.15, 1]), trail: [-0.35, -0.35], lace: n([-0.1, 1, 0.2]),
      pole: n([-0.9, -0.4, -0.1]), curl: 0.1,
      // `hang`: how the forearm runs from wrist to elbow: out to the
      // side, down through the picture's lower edge, and on along it.
      hang: [0.45, 1, 0.3],
      body: [0.02, 0.06, 0.12], twist: 0.45, lean: 0.15, roll: -0.12,
    },
    // [seconds after release, place, fingers, palm]
    after: [
      [0.06, [0.8, -0.12, 1.2], n([0.05, 0.1, 1]), n([-0.2, -0.95, 0.1])],
      [0.15, [0.56, -0.6, 1.15], n([0.25, -0.4, 0.88]), n([-0.8, -0.55, -0.05])],
      [0.27, [0.35, -1.1, 1.0], n([0.3, -0.7, 0.65]), n([-0.85, -0.45, -0.1])],
      [0.5, [0.45, -1.9, 0.6], n([0.3, -0.5, 0.8]), n([0.8, -0.4, -0.3])],
    ],
    // `bend`: how far the wrist may snap over after the release.
    end: { body: [0.02, -0.18, 0.05], twist: 0.5, lean: 0.28, roll: -0.05, pole: n([-0.7, -0.7, 0.1]), hang: [0.5, 1, 0.3], bend: 1.5 },
    off: tuckIn,
  },
  // Drawn lower, let go high, and held up after it.
  lob: {
    cock: held(ballQ([-0.25, -0.85, -0.45], [-0.85, 0.1, 0.5]), {
      at: [0.98, -0.74, 0.8],
      free: aim([-0.3, -1.05, 0.9]),
      pole: [n([0.6, -0.8, 0]), n([-0.8, -0.6, -0.2])], curl: [-0.2, 0.25],
      body: [-0.04, -0.03, -0.02], twist: -0.4, lean: -0.02, roll: 0.08,
    }),
    over: [1.15, 0.55, 0.8],
    let: {
      at: [0.75, 0.5, 1.03], nose: n([0.1, 0.6, 0.8]), trail: [-0.3, -0.6], lace: n([-0.1, 1, 0]),
      pole: n([-0.8, -0.6, 0]), curl: 0.1,
      hang: [0.35, 1, 0.3],
      body: [0.02, 0.1, 0.1], twist: 0.4, lean: 0.05, roll: -0.15,
    },
    after: [
      [0.1, [0.92, -0.12, 1.3], n([0, 0, 1]), n([-0.3, -0.95, 0])],
      [0.24, [0.92, -0.35, 1.3], n([0.05, -0.4, 0.9]), n([-0.8, -0.55, -0.2])],
      [0.42, [0.7, -0.9, 1.15], n([0.1, -0.7, 0.7]), n([-0.85, -0.4, -0.3])],
      [0.66, [0.5, -1.9, 0.6], n([0.3, -0.5, 0.8]), n([0.8, -0.4, -0.3])],
    ],
    end: { body: [0.05, -0.3, 0.3], twist: 0.45, lean: 0.2, roll: -0.05, pole: n([-0.4, -0.9, 0.1]), hang: [0.3, 1, 0.3], bend: 1.55 },
    off: tuckIn,
  },
};

// The shovel: the ball gathered low in both hands, palms under it, then
// pushed out underhand. `push` is where it leaves them.
export const SHOVEL = held(rolled([0, 0.2, 1], [0.7, 0.7, 0]), {
  at: [0, -0.88, 0.92], push: [0, -0.72, 1.12],
  r: { out: [-0.7, -0.7, -0.05], fwd: [0.1, 0.3, 0.95], at: -0.05, seat: [0, 11] },
  l: { out: [0.7, -0.7, -0.05], fwd: [-0.1, 0.3, 0.95], at: -0.05, seat: [0, 11] },
  pole: [n([0.55, -0.85, -0.1]), n([-0.55, -0.85, -0.1])], curl: [0.1, 0.1],
  body: [0, -0.03, 0], twist: 0, lean: 0.22, roll: 0,
});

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
