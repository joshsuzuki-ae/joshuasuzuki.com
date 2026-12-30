// Authored holds and throws for the view from the quarterback's eyes.
// Directions are in view space: +X left, +Y up, +Z forward.
// Places are [across, up, deep]: across in half picture heights to the
// right, up in half picture heights, deep in arm lengths.
// Grips are kept in the ball's own frame (hold.js). The nose is the end
// that leads in flight; carried, it points down.
import { norm, mad, qi, qv, LEFT } from "../../vec.js";
import { onBall, inView, ballQ, byNose, axes, fingers } from "./hold.js";

const n = (v) => norm(v);
const free = (at, fwd, palm) => ({ at, fwd: n(fwd), palm: n(palm) });

// How much larger the ball is drawn in his own hands, nearer its true
// size beside them.
export const BIGGER = 1.2;

// The throwing grip, kept from the carry to the release: on the back
// half of the ball, the forefinger toward the tail, the middle fingers
// across the laces, the thumb opposite and a little air under the palm.
const THUMB_ON = fingers({ spread: [12, 3, -6, -14], bend: [28, 28], thumb: [42, 66, 28], air: 0.6, pull: 1.2, tie: 0.5, web: 0.2 });
const HOLD = { deg: 74, at: -0.16, tip: -18, cup: -10, seat: [0, 10.4], air: 1.2, fit: THUMB_ON };
export const GRIP = onBall(1, HOLD);
// In the last instant of the swing the same hand turns a little on the
// ball, fingers coming round after the nose, so the wrist stays easy.
export const LET_GO = onBall(1, { ...HOLD, tip: 6 });
// A lob leaves steeper and asks a little more of it.
export const LET_HIGH = onBall(1, { ...HOLD, tip: 12 });
// The other hand steadies it lower and further round the far side,
// fingers spread and lightly laid on, short of the laces.
const STEADY = onBall(0, {
  deg: 260, at: 0.02, way: 1, tip: -22, cup: -4, seat: [0, 12.4], air: 0.3,
  fit: fingers({ spread: [14, 3, -8, -18], bend: [18, 22], thumb: [40, 52, 16], air: 0.3, pull: 1, tie: 1.2, web: 0.5 }),
});
const OPEN = fingers({ spread: [14, 3, -9, -20], bend: [22, 26], thumb: [50, 52, 16], air: 0.3, pull: 1, tie: 1, web: 0.8 });

// A hold with the ball turned by `B`. Hands left out keep the carry's
// grips; hands described in view are laid on the ball there.
function held(B, k) {
  const on = (i, g, or) => (!g ? or : g.q ? g : inView(i, B, { air: 0.5, ...g }));
  return { ...k, B, ...axes(B), r: on(1, k.r, GRIP), l: on(0, k.l, STEADY) };
}
const mirror = (g) => ({ ...g, out: [-g.out[0], g.out[1], g.out[2]], fwd: [-g.fwd[0], g.fwd[1], g.fwd[2]] });

// In the pocket, high before the throwing-side chest: nearly upright,
// tail on top, the laces turned away under the throwing fingers and both
// thumbs toward the body. `top`: `up` is where the top of the ball sits.
export const CARRY = held(ballQ([-0.3, -0.94, 0.1], [-0.67, 0.3, 0.68]), {
  at: [0.36, -0.635, 0.98], top: true,
  pole: [n([0.4, -0.9, 0.2]), n([-0.3, -0.95, 0])], curl: [0.25, 0.25],
  body: [0, -0.08, 0.14], twist: -0.22, lean: 0.12, roll: 0,
});

// Meeting a shotgun snap end-on. `shown` is how the hands wait for it:
// palms forward, fingers up, thumbs together. They close round its sides
// with the thumbs behind it. The laces land off the throwing fingers and
// are rolled round to them.
const MET = ballQ([-0.12, -0.25, 0.96], [0.35, 0.9, 0.25]);
const MEET = { out: [-0.82, 0.15, -0.52], fwd: [-0.38, 0.8, 0.48], at: -0.11, seat: [1.5, 11], air: 0.5, fit: OPEN };
const WAIT = { out: [-0.7, 0.1, -0.7], fwd: [-0.45, 0.8, 0.4], at: -0.15, seat: [2, 10], air: 0.5, fit: OPEN };
// Waiting hands stand a little apart.
function waiting(i) {
  const g = inView(i, MET, i ? WAIT : mirror(WAIT));
  g.off = mad(g.off, qv(qi(MET), LEFT), i ? -2 : 2);
  return g;
}
export const CATCH = held(MET, {
  at: [0.05, -0.78, 0.98],
  r: MEET, l: mirror(MEET),
  shown: [waiting(0), waiting(1)],
  pole: [n([0.5, -0.85, 0]), n([-0.5, -0.85, 0])], curl: [-0.2, -0.2],
  body: [0, -0.15, 0.12], twist: 0, lean: 0.15, roll: 0,
});

// Coming up from the belly after a snap under center, already in the
// grip: nearer the middle, the nose still reaching out and forward
// before it drops.
export const UNDER = held(ballQ([-0.46, -0.8, 0.4], [-0.36, 0.58, 0.73]), {
  at: [0.18, -0.93, 0.95],
  pole: [n([0.5, -0.85, 0.1]), n([-0.5, -0.85, 0])], curl: [0.25, 0.25],
  body: [0, -0.08, 0.12], twist: -0.1, lean: 0.2, roll: 0,
});

// Offered out to the back at the mesh in both hands, the grip kept. One
// for each side; `at` is straight ahead and is moved out to that side.
const mesh = (nose, lace) => held(ballQ(nose, lace), {
  at: [0, -0.8, 0.95],
  pole: [n([0.5, -0.85, 0.1]), n([-0.5, -0.85, 0.1])], curl: [0.25, 0.25],
  body: [0, -0.08, 0.12], twist: 0, lean: 0.2, roll: 0,
});
export const MESH = { right: mesh([-0.38, -0.88, 0.29], [-0.76, 0.47, 0.44]), left: mesh([-0.23, -0.93, 0.28], [-0.16, 0.32, 0.93]) };

// High and tight on the run: the hand slid up over the top tip, the
// forearm down the outside of the ball.
const CAP = onBall(1, {
  deg: 74, at: -0.29, tip: -72, cup: -16, seat: [0, 9.5], air: 0.6,
  fit: fingers({ spread: [12, 2, -8, -18], bend: [35, 40], thumb: [40, 50, 18], air: 0.3, pull: 1.3, tie: 0.6, web: 0.5 }),
});
export const TUCK = held(byNose(CAP, [-0.25, -0.9, -0.3], [0.85, -0.5, 0]), {
  at: [0.68, -0.6, 0.86], top: true,
  r: CAP,
  free: free([-0.75, -1.22, 0.82], [-0.2, 0.55, 0.8], [-0.95, -0.2, 0.1]),
  pole: [n([0.4, -0.8, -0.45]), n([-0.1, -1, 0.1])], curl: [0.4, 0.3],
  body: [-0.1, -0.15, 0.2], twist: -0.1, lean: 0.2, roll: 0,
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
// path the wrist takes after. `over` bows the swing out and up. Cocked,
// the nose kicks back. As it lets go the nose trails the line of flight
// by `trail` [left, up], the hand outside the ball with its palm toward
// `palm`; the ball comes round onto its line just out of the hand. After,
// the wrist snaps down and the forearm turns over, thumb going down.
export const THROWS = {
  // Flat and quick, the arm coming across and down.
  bullet: {
    cock: held(ballQ([-0.42, -0.89, -0.15], [-0.72, 0.27, 0.64]), {
      at: [1.02, -0.68, 0.94],
      free: aim([-0.4, -1.1, 0.9]),
      pole: [n([0.6, -0.8, 0]), n([-0.6, -0.8, -0.1])], curl: [-0.2, 0.25],
      body: [-0.04, -0.06, 0.1], twist: -0.35, lean: 0.05, roll: 0.05,
    }),
    over: [1.3, 0.1, 0.85],
    let: {
      at: [0.88, 0.18, 1.05], nose: n([0.15, 0.15, 1]), trail: [0.03, -0.12], palm: n([0.95, 0.3, -0.05]), grip: LET_GO,
      pole: n([-0.9, -0.4, -0.1]), curl: 0.1,
      // `hang`: how the forearm runs from wrist to elbow: out to the
      // side, down through the picture's lower edge, and on along it.
      hang: [0.45, 1, 0.3],
      body: [0.02, 0.06, 0.12], twist: 0.45, lean: 0.15, roll: -0.12,
    },
    // [seconds after release, place, fingers, palm]
    after: [
      [0.06, [0.8, -0.12, 1.2], n([0.1, -0.2, 0.97]), n([-0.15, -0.96, -0.2])],
      [0.15, [0.56, -0.6, 1.15], n([0.28, -0.4, 0.87]), n([-0.42, -0.85, -0.25])],
      [0.27, [0.35, -1.1, 1.0], n([0.3, -0.7, 0.65]), n([-0.45, -0.65, -0.5])],
      [0.5, [0.45, -1.9, 0.6], n([0.3, -0.5, 0.8]), n([0.8, -0.4, -0.3])],
    ],
    // `bend`: how far the wrist may snap over after the release.
    end: { body: [0.02, -0.18, 0.05], twist: 0.5, lean: 0.28, roll: -0.05, pole: n([-0.7, -0.7, 0.1]), hang: [0.5, 1, 0.3], bend: 1.5 },
    off: tuckIn,
  },
  // Drawn lower, let go high, and held up after it.
  lob: {
    cock: held(ballQ([-0.42, -0.87, -0.25], [-0.74, 0.22, 0.64]), {
      at: [0.94, -0.7, 0.93],
      free: aim([-0.38, -1.04, 0.92]),
      pole: [n([0.6, -0.8, 0]), n([-0.6, -0.8, -0.1])], curl: [-0.2, 0.25],
      body: [-0.04, -0.08, 0.1], twist: -0.4, lean: -0.02, roll: 0.08,
    }),
    over: [1.15, 0.55, 0.85],
    let: {
      at: [0.75, 0.5, 1.03], nose: n([0.1, 0.6, 0.8]), trail: [0.08, -0.32], palm: n([0.95, 0.32, -0.05]), grip: LET_HIGH,
      pole: n([-0.8, -0.6, 0]), curl: 0.1,
      hang: [0.35, 1, 0.3],
      body: [0.02, 0.1, 0.1], twist: 0.4, lean: 0.05, roll: -0.15,
    },
    after: [
      [0.1, [0.92, -0.12, 1.3], n([0.05, -0.22, 0.97]), n([-0.15, -0.96, -0.22])],
      [0.24, [0.92, -0.35, 1.3], n([0.22, -0.4, 0.89]), n([-0.42, -0.85, -0.28])],
      [0.42, [0.7, -0.9, 1.15], n([0.15, -0.7, 0.7]), n([-0.45, -0.65, -0.55])],
      [0.66, [0.5, -1.9, 0.6], n([0.3, -0.5, 0.8]), n([0.8, -0.4, -0.3])],
    ],
    end: { body: [0.05, -0.3, 0.3], twist: 0.45, lean: 0.2, roll: -0.05, pole: n([-0.4, -0.9, 0.1]), hang: [0.3, 1, 0.3], bend: 1.55 },
    off: tuckIn,
  },
};

// The shovel: the ball gathered low in both hands, tipped over so the
// throwing palm comes under it, then pushed out underhand. `push` is
// where it leaves.
export const SHOVEL = held(ballQ([0.38, -0.88, 0.28], [-0.26, 0.18, 0.95]), {
  at: [0.06, -0.84, 0.97], push: [0.06, -0.72, 1.12],
  pole: [n([0.5, -0.85, 0.1]), n([-0.45, -0.9, 0])], curl: [0.1, 0.1],
  body: [0, -0.08, 0.12], twist: 0, lean: 0.22, roll: 0,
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
