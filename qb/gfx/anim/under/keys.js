// The holds the under-center snap passes through before the quarterback's
// own body is back in view. Directions are in view space: +X left, +Y up,
// +Z forward. `nose` is the end that leads in flight, so it points down
// once the ball stands up. Places are [across, up, deep]: across in half
// picture heights to the right, up in half picture heights, deep in arm
// lengths.

const n = (v) => { const l = Math.hypot(v[0], v[1], v[2]); return [v[0] / l, v[1] / l, v[2] / l]; };
// out: from the ball's middle to the palm. along: where the fingers point.
// slide: along the nose in ball lengths. back: wrist behind the palm's
// middle in palm lengths.
const grip = (out, along, slide = 0, back = 1.05) => ({ out: n(out), along: n(along), slide, back });
const key = (k) => ({ twist: 0, lean: 0.12, curl: [0.2, 0.25], ...k, nose: n(k.nose), lace: n(k.lace), hang: k.hang.map(n) });

// `hang` runs from each wrist to its elbow, left then right.
const DOWN = [[0.55, -0.8, -0.25], [-0.4, -0.88, -0.25]];

// The ball lands between the hands: the throwing hand over it, the other
// under it, the long axis mostly across.
export const MEET = key({
  at: [0.02, -0.66, 0.98],
  nose: [-0.86, -0.32, 0.4], lace: [0.1, 0.62, 0.78],
  r: grip([-0.42, 0.9, 0.05], [0.3, -0.1, 0.95], -0.1, 1.0),
  l: grip([0.45, -0.88, 0.12], [-0.25, 0.2, 0.95], 0.08, 1.1),
  hang: [[0.6, -0.7, -0.4], [-0.75, -0.5, -0.42]], curl: [0.1, 0.15], lean: 0.2,
});

// Pulled in toward the belly.
export const PULL = key({
  at: [0.12, -0.9, 0.84],
  nose: [-0.62, -0.68, 0.4], lace: [-0.3, 0.6, 0.74],
  r: grip([-0.78, 0.55, -0.3], [-0.05, 0.35, 0.93], -0.1, 1.05),
  l: grip([0.78, -0.55, 0.3], [-0.1, 0.45, 0.88], 0.06, 1.15),
  hang: [[0.6, -0.75, -0.3], [-0.6, -0.75, -0.3]], twist: -0.1,
});

// On its way up to the chest, where whatever carry follows takes it over.
export const GATHER = key({
  at: [0.3, -0.9, 0.92],
  nose: [-0.25, -0.82, 0.52], lace: [-0.72, 0.42, 0.55],
  r: grip([-0.9, -0.05, -0.42], [-0.4, 0.6, 0.7], -0.1, 1.1),
  l: grip([0.88, -0.12, 0.45], [-0.4, 0.6, 0.7], 0.04, 1.25),
  hang: DOWN, twist: -0.2,
});

// Held at the belly before and after a fake.
export const BELLY = key({
  at: [0.1, -0.92, 0.86],
  nose: [-0.45, -0.78, 0.43], lace: [-0.35, 0.58, 0.73],
  r: grip([-0.9, 0.3, -0.3], [-0.1, 0.55, 0.83], -0.1, 1.05),
  l: grip([0.9, -0.3, 0.3], [-0.1, 0.55, 0.83], 0.06, 1.15),
  hang: [[0.6, -0.75, -0.3], [-0.6, -0.75, -0.3]], twist: -0.1,
});

// Held out to the back on the right, and on the left.
export const OFFER = {
  1: key({
    at: [0.95, -0.86, 1.0],
    nose: [-0.55, -0.72, 0.42], lace: [-0.8, 0.55, 0.2],
    r: grip([-0.55, 0.05, -0.83], [-0.7, 0.6, 0.38], -0.1, 1.05),
    l: grip([0.55, -0.05, 0.83], [-0.7, 0.6, 0.38], 0.06, 1.15),
    hang: [[0.75, -0.6, -0.3], [0.1, -0.85, -0.5]], twist: -0.55, lean: 0.2,
  }),
  "-1": key({
    at: [-0.9, -0.86, 1.0],
    nose: [0.2, -0.8, 0.56], lace: [-0.2, 0.55, 0.81],
    r: grip([-0.95, -0.05, 0.3], [0.45, 0.6, 0.66], -0.1, 1.05),
    l: grip([0.95, 0.05, -0.3], [0.45, 0.6, 0.66], 0.06, 1.15),
    hang: [[-0.1, -0.85, -0.5], [-0.75, -0.6, -0.3]], twist: 0.55, lean: 0.2,
  }),
};
