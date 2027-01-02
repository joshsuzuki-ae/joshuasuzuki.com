// The holds the under-center snap passes through before the quarterback's
// own body is back in view. Directions are in view space: +X left, +Y up,
// +Z forward. `nose` is the end that leads in flight, so it points down
// once the ball stands up. Places are [across, up, deep]: across in half
// picture heights to the right, up in half picture heights, deep in arm
// lengths.
import { norm, qv } from "../vec.js";
import { CARRY, HOLD, STEADIES } from "../layers/eyes/poses.js";
import { ballFrame, facing, onBall } from "../layers/eyes/clutch.js";

// The grip, kept in the ball's own frame and laid out as the carry's is
// (layers/eyes/clutch.js), so the same fingers close on it and the laces
// need not roll over on the way to the carry.
export const GRIP = { r: HOLD, l: STEADIES };
const grip = (r, l = {}) => ({ r: { ...GRIP.r, ...r }, l: { ...GRIP.l, ...l } });
// The same grip as the ball lands and is drawn in: the fingers lean a
// little toward the tail and the hands sit a touch back.
const TAKING = grip({ at: -0.19, turn: -110, reach: 1.0 }, { at: 0.01, turn: 118 });
const DRAWING = grip({ at: -0.21, turn: -106, reach: 0.98 }, { at: 0.01, turn: 116 });
// Through a fake both hands cup the ball, one up either side with the
// fingers running along it toward the tail. The laces stay about where
// the carry has them between the hands.
const cupping = (r = {}, l = {}) => grip(
  { at: -0.13, round: 84, turn: -146, reach: 1.05, side: 0.1, roll: 4, cup: 0, cock: 4, ...r },
  { at: 0.01, round: 214, turn: 150, reach: 1.05, side: 0.1, roll: -4, cup: 0, cock: 4, ...l },
);
const OFFERING = cupping();

// `hang` runs from each wrist to its elbow, left then right.
const DOWN = [[0.55, -0.8, -0.2], [-0.35, -0.9, -0.2]];
// Parted hands, left then right: how far the fingers tip away, how far
// the palm stands off in arm lengths, how far it slides on in palms.
const OPEN = [[0.4, 0.12, -0.2], [0.1, 0.08, -0.4]];

// `over` is roughly where the throwing hand sits from the ball's middle.
export function key(k, G = k.grip || GRIP) {
  const r = G.r === HOLD ? CARRY.r : onBall(G.r), l = G.l === STEADIES ? CARRY.l : onBall(G.l);
  const att = facing(k.nose, r, k.over), q = ballFrame(att.nose, att.lace);
  const hand = (g) => ({ ...g, out: qv(q, g.out), along: qv(q, g.along), seat: qv(q, g.seat) });
  return { twist: 0, lean: 0.12, curl: [0.2, 0.25], open: OPEN, ...k, grip: G, ...att, r: hand(r), l: hand(l), hang: (k.hang || DOWN).map((v) => norm(v)) };
}

// The ball lands between the hands: the throwing hand over it, the other
// under it, the long axis mostly across.
export const MEET = key({
  at: [0.06, -0.8, 1.0], grip: TAKING,
  nose: [-0.68, -0.47, 0.55], over: [-0.72, 0.66, 0.28],
  hang: [[0.5, -0.8, -0.3], [-0.25, -0.95, -0.15]], curl: [0.1, 0.15], lean: 0.2,
});

// Pulled in toward the belly.
export const PULL = key({
  at: [0.16, -0.92, 0.9], grip: DRAWING,
  nose: [-0.45, -0.75, 0.45], over: [-0.9, 0.35, 0.12],
  hang: [[0.55, -0.8, -0.25], [-0.45, -0.86, -0.25]], twist: -0.1,
});

// On its way up to the chest, in the carry's own grip and near its
// attitude, turned a little with his shoulders as on the drop.
export const GATHER = key({
  at: [0.32, -0.9, 1.05], curl: CARRY.curl,
  nose: [-0.21, -0.96, 0.14], over: [-0.92, 0, -0.38],
  hang: [[0.45, -0.88, -0.2], [-0.5, -0.82, -0.28]], twist: -0.15,
});

// Held at the belly before and after a fake.
export const BELLY = key({
  at: [0.08, -0.88, 0.95], grip: OFFERING,
  nose: [0.1, -0.95, 0.25], over: [-1, 0.05, -0.3],
  hang: [[0.55, -0.8, -0.25], [-0.45, -0.86, -0.25]], twist: -0.1,
});

// Held out to the back on the right, and on the left, the ball standing
// broadside between the hands.
export const OFFER = {
  1: key({
    at: [0.88, -0.85, 1.0], grip: cupping({}, { round: 208 }),
    nose: [-0.32, -0.93, 0.17], over: [-0.95, 0.1, -0.1],
    hang: [[0.75, -0.62, -0.25], [0.05, -0.9, -0.42]], twist: -0.5, lean: 0.2,
  }),
  "-1": key({
    at: [-0.82, -0.85, 1.0], grip: OFFERING,
    nose: [0.45, -0.88, 0.12], over: [-0.95, -0.25, -0.2],
    hang: [[-0.05, -0.9, -0.42], [-0.75, -0.62, -0.25]], twist: 0.5, lean: 0.2,
  }),
};

// Held out straight ahead, the ball standing between the hands.
export const AHEAD = key({
  at: [0.04, -0.7, 1.2], grip: OFFERING,
  nose: [0.05, -0.97, 0.22], over: [-1, 0.02, -0.3],
  hang: [[0.5, -0.82, -0.3], [-0.45, -0.84, -0.3]], twist: 0, lean: 0.22,
});
