// The holds the under-center snap passes through before the quarterback's
// own body is back in view. Directions are in view space: +X left, +Y up,
// +Z forward. `nose` is the end that leads in flight, so it points down
// once the ball stands up. Places are [across, up, deep]: across in half
// picture heights to the right, up in half picture heights, deep in arm
// lengths.
import { add, mul, mad, cross, norm, perp, qv } from "../vec.js";
import { CARRY } from "../layers/eyes/poses.js";
import { ballFrame, facing } from "../layers/eyes/clutch.js";

const RAD = Math.PI / 180;

// The grip, kept in the ball's own frame. `round` is degrees from the
// laces toward nose x lace; `tip` leans the fingers toward the tail.
// `slide` is along the nose in ball lengths, `back` how far the wrist
// sits behind the contact in palm lengths. The laces lie where the
// carry (layers/eyes/poses.js) has them, so they need not roll over.
export const GRIP = {
  r: { round: 64, tip: 0.3, slide: -0.16, back: 1.45 },
  l: { round: 262, tip: 0.35, slide: 0.05, back: 1.4 },
};
const grip = (r, l = {}) => ({ r: { ...GRIP.r, ...r }, l: { ...GRIP.l, ...l } });
// The same grip with the hands drawn back, so more leather shows.
const TAKING = grip({ tip: 0.75, back: 1.68, slide: -0.12 });
const DRAWING = grip({ tip: 0.7, back: 1.75 }, { tip: 0.5, back: 1.6 });
const OFFERING = grip({ tip: 0.8, back: 1.95, slide: -0.15 }, { round: 224, tip: 0.7, back: 1.9, slide: 0.15 });

const around = (deg) => [0, Math.cos(deg * RAD), Math.sin(deg * RAD)];

// `hang` runs from each wrist to its elbow, left then right.
const DOWN = [[0.55, -0.8, -0.2], [-0.35, -0.9, -0.2]];
// Parted hands, left then right: how far the fingers tip away, how far
// the palm stands off in arm lengths, how far it slides on in palms.
const OPEN = [[0.4, 0.14, -0.2], [0.1, 0.09, -0.5]];

// `over` is roughly where the throwing hand sits from the ball's middle.
export function key(k, G = k.grip || GRIP) {
  const nose = norm(k.nose), over = norm(perp(k.over, nose));
  const a = G.r.round * RAD;
  // over = cos a * lace + sin a * (nose x lace), so lace is `over` turned back.
  const lace = norm(mad(mul(over, Math.cos(a)), cross(nose, over), -Math.sin(a)));
  const palmSide = cross(nose, lace);
  const W = (v) => add(add(mul(nose, v[0]), mul(lace, v[1])), mul(palmSide, v[2]));
  const hand = (g, sg) => ({ out: W(around(g.round)), along: norm(W([-g.tip, ...around(g.round - sg * 90).slice(1)])), slide: g.slide, back: g.back });
  return { twist: 0, lean: 0.12, curl: [0.2, 0.25], open: OPEN, ...k, grip: G, nose, lace, r: hand(G.r, 1), l: hand(G.l, -1), hang: (k.hang || DOWN).map((v) => norm(v)) };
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
  at: [0.16, -0.93, 0.9], grip: DRAWING,
  nose: [-0.45, -0.75, 0.45], over: [-0.88, 0.35, 0.15],
  hang: [[0.55, -0.8, -0.25], [-0.45, -0.86, -0.25]], twist: -0.1,
});

// On its way up to the chest, in the carry's own grip and near its
// attitude, turned a little with his shoulders as on the drop.
function carried(k) {
  const att = facing(k.nose, CARRY.r, k.over), q = ballFrame(att.nose, att.lace);
  const hand = (g) => ({ ...g, out: qv(q, g.out), along: qv(q, g.along), seat: qv(q, g.seat), held: true });
  return { ...key({ ...k, curl: CARRY.curl }), ...att, r: hand(CARRY.r), l: hand(CARRY.l) };
}
export const GATHER = carried({
  at: [0.32, -0.9, 1.05],
  nose: [-0.21, -0.96, 0.14], over: [-0.92, 0, -0.38],
  hang: [[0.45, -0.88, -0.2], [-0.5, -0.82, -0.28]], twist: -0.15,
});

// Held at the belly before and after a fake.
export const BELLY = key({
  at: [0.08, -0.88, 0.95], grip: OFFERING,
  nose: [0.1, -0.95, 0.25], over: [-0.9, 0.05, 0.4],
  hang: [[0.55, -0.8, -0.25], [-0.45, -0.86, -0.25]], twist: -0.1,
});

// Held out to the back on the right, and on the left, the ball standing
// broadside between the hands.
export const OFFER = {
  1: key({
    at: [0.88, -0.85, 1.0], grip: grip({ tip: 0.7, back: 2.1, slide: -0.08 }, { round: 242, tip: 0.7, back: 1.9, slide: 0.15 }),
    nose: [-0.32, -0.93, 0.17], over: [-0.85, 0.28, 0.45],
    hang: [[0.75, -0.62, -0.25], [0.05, -0.9, -0.42]], twist: -0.5, lean: 0.2,
  }),
  "-1": key({
    at: [-0.82, -0.85, 1.0], grip: OFFERING,
    nose: [0.45, -0.88, 0.12], over: [-0.8, -0.42, 0.5],
    hang: [[-0.05, -0.9, -0.42], [-0.75, -0.62, -0.25]], twist: 0.5, lean: 0.2,
  }),
};
