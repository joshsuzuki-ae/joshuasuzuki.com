// How a thrown football carries itself in the air. Pure maths with no
// renderer and no game in it: give it a path and a time and it gives back
// where the nose points and how far the ball has turned.
//
// Vectors are [x, y, z] arrays and `up` is the world's up.

const TAU = Math.PI * 2;
export const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
export const smooth = (t) => {
  const x = clamp(t);
  return x * x * (3 - 2 * x);
};
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const length = (a) => Math.hypot(a[0], a[1], a[2]);
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mix = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
export const along = (a, b, k) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
export function unit(a, fallback = [0, 1, 0]) {
  const l = Math.hypot(a[0], a[1], a[2]);
  return l > 1e-9 ? [a[0] / l, a[1] / l, a[2] / l] : fallback.slice();
}
// Turn v about the unit axis by `angle` (right-handed).
export function turn(v, axis, angle) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const d = dot(v, axis) * (1 - c);
  const x = cross(axis, v);
  return [v[0] * c + x[0] * s + axis[0] * d, v[1] * c + x[1] * s + axis[1] * d, v[2] * c + x[2] * s + axis[2] * d];
}
// Any unit vector square to n, as near `hint` as it can be.
export function square(n, hint) {
  const d = dot(hint, n);
  const p = [hint[0] - n[0] * d, hint[1] - n[1] * d, hint[2] - n[2] * d];
  if (dot(p, p) > 1e-8) return unit(p);
  const other = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  return unit(cross(n, other));
}
export const angleBetween = (a, b) => Math.acos(clamp(dot(a, b), -1, 1));
// Signed angle about `axis` from a to b.
export const angleAbout = (a, b, axis) => Math.atan2(dot(cross(a, b), axis), dot(a, b));

function swingAxis(a, b) {
  const x = cross(a, b);
  return dot(x, x) > 1e-12 ? unit(x) : square(a, [0, 0, 0]);
}
// Swing direction a toward b by share k.
export function swing(a, b, k) {
  return unit(turn(a, swingAxis(a, b), angleBetween(a, b) * k), a);
}
// Carry vector v the shortest way from frame `a` into frame `b`.
export function carry(v, a, b) {
  return square(b, turn(v, swingAxis(a, b), angleBetween(a, b)));
}

// A pose is { nose, lace }: the way the nose points and the way the laces
// face, both unit length and square to each other.
export function pose(nose, laceHint) {
  const n = unit(nose);
  return { nose: n, lace: square(n, laceHint) };
}
// The same ball end for end. A football looks the same either way round
// and its laces stay where they are.
export const flipped = (p) => ({ nose: [-p.nose[0], -p.nose[1], -p.nose[2]], lace: p.lace });
// `p` labelled so that its nose is the end nearer `toward`.
export const endToward = (p, toward) => (dot(p.nose, toward) < 0 ? flipped(p) : p);
// Between two poses: the nose swings and the laces roll, each on its own,
// so a ball that keeps turning never wrings itself inside a blend.
// `roll` (radians) is extra turning about the long axis, laid on top.
export function blendPose(from, to, k, roll = 0) {
  const nose = swing(from.nose, to.nose, k);
  const l0 = carry(from.lace, from.nose, nose);
  const l1 = carry(to.lace, to.nose, nose);
  return { nose, lace: square(nose, turn(l0, nose, angleAbout(l0, l1, nose) * k + roll)) };
}

// ------------------------------------------------------------- the spiral

// spin: turns a second. A real throw turns about ten times a second, which
//   at 60 frames a second shows the laces in only two or three frames and
//   runs the seams backwards. These rates keep each step near 30 degrees,
//   so the laces sweep across the face.
// drift: how far the nose sits to the throwing-hand side by the end, and
//   lag: how far it trails above the path on the way down (radians). A
//   spinning ball does both as the gyroscope follows the arc over.
// cone / settle: the circle the nose draws out of the hand and what is left
//   of it (radians); precess: circles a second.
// trail: seconds of path behind the ball; alpha, tint: how it shows.
export const SPIRALS = {
  bullet: { spin: 5.2, drift: 0.03, lag: 0.012, cone: 0.03, settle: 0.006, precess: 3.2, trail: 0.085, alpha: 0.36, tint: 0xffffff },
  touch: { spin: 4.6, drift: 0.05, lag: 0.03, cone: 0.045, settle: 0.01, precess: 2.8, trail: 0.085, alpha: 0.32, tint: 0xfff4dc },
  lob: { spin: 4.0, drift: 0.065, lag: 0.05, cone: 0.07, settle: 0.018, precess: 2.4, trail: 0.08, alpha: 0.28, tint: 0xffe6c0 },
  snap: { spin: 4.5, drift: 0, lag: 0, cone: 0.05, settle: 0.03, precess: 2.5, trail: 0, alpha: 0, tint: 0xffffff },
};
// The time constant over which the spin comes up off the fingers.
const COME_UP = 0.025;

// How far (radians, unsigned) the ball has turned `t` seconds after release.
export function spun(style, t) {
  if (t <= 0) return 0;
  return style.spin * TAU * (t - COME_UP * (1 - Math.exp(-t / COME_UP)));
}
export const spinRate = (style, t) => (t <= 0 ? 0 : style.spin * TAU * (1 - Math.exp(-t / COME_UP)));
// Caught at rate `rate`, how far it has gone on turning `t` seconds later.
const BRAKE = 0.045;
export const braked = (rate, t) => (t <= 0 ? 0 : rate * BRAKE * (1 - Math.exp(-t / BRAKE)));

// A ballistic arc: from `from`, over `T` seconds, to `to` at height set by
// `vz0` under gravity `g`. Works for z-up worlds.
export function ballistic({ from, to, T, vz0, g = 10.73 }) {
  const vx = (to[0] - from[0]) / T;
  const vy = (to[1] - from[1]) / T;
  return {
    T,
    at: (t) => [from[0] + vx * t, from[1] + vy * t, from[2] + vz0 * t - 0.5 * g * t * t],
    vel: (t) => [vx, vy, vz0 - g * t],
  };
}

// The flight as drawn: the same arc, begun at the hand that let it go.
// `offset` is hand minus arc start. It melts away over `over` seconds so
// the path is one smooth curve that rejoins the arc without a kink.
// `lag` holds the ball `lag` seconds before it leaves, and it still
// arrives at arc.T. Times given here count from the arc's own start.
export function drawnPath(arc, { lag = 0, offset = [0, 0, 0], over } = {}) {
  const span = Math.max(1e-6, arc.T - lag);
  const speed = arc.T / span;
  const melt = Math.min(span, over ?? span * 0.8);
  // Leaves at a steady rate and eases onto the arc: (1 - u)^2 has no kink
  // at the join and the gentlest start of the curves that end smoothly.
  const left = (f) => {
    const u = clamp(f / melt);
    return (1 - u) * (1 - u);
  };
  const rate = (f) => (f >= melt ? 0 : (-2 * (1 - f / melt)) / melt);
  const flown = (t) => clamp(t - lag, 0, span);
  return {
    T: arc.T,
    lag,
    span,
    arcTime: (t) => Math.min(arc.T, flown(t) * speed),
    at(t) {
      const f = flown(t);
      return along(arc.at(Math.min(arc.T, f * speed)), offset, left(f));
    },
    vel(t) {
      const f = flown(t);
      const v = arc.vel(Math.min(arc.T, f * speed));
      const r = rate(f);
      return [v[0] * speed + offset[0] * r, v[1] * speed + offset[1] * r, v[2] * speed + offset[2] * r];
    },
  };
}

// Where the nose points `t` seconds into a flight of `T` seconds, moving
// along `vel`. hand: +1 right-handed, -1 left-handed.
export function spiralNose(style, vel, t, T, up = [0, 0, 1], hand = 1) {
  const v = unit(vel);
  let right = cross(v, up);
  right = dot(right, right) > 1e-8 ? unit(right) : square(v, [0, 0, 0]);
  const above = cross(right, v);
  const k = clamp(t / Math.max(T, 1e-6));
  // Longer flights wander more than short ones.
  const reachK = 0.35 + 0.65 * smooth(T / 2.2);
  const yaw = hand * style.drift * reachK * smooth(k * 1.25);
  // The nose begins to trail once the arc has bent over.
  const falling = clamp((k - 0.2) / 0.5);
  const lift = style.lag * reachK * smooth(falling);
  const grow = smooth(t / 0.12);
  const cone = grow * (style.settle + style.cone * Math.exp(-Math.max(0, t) * 2.6));
  const ph = hand * t * TAU * style.precess;
  const a = yaw + cone * Math.sin(ph);
  const b = lift + cone * Math.cos(ph);
  return unit([v[0] + right[0] * a + above[0] * b, v[1] + right[1] * a + above[1] * b, v[2] + right[2] * a + above[2] * b]);
}

// The laces' facing before any spin: as far up as the nose allows.
export const restLace = (nose, up = [0, 0, 1]) => square(nose, up);

// The whole spiral pose. `phase` is the roll the laces had at release,
// measured from restLace. Seen from behind, a right-hander's ball turns
// clockwise: the negative way about the nose.
export const spinSign = (hand = 1) => -hand;
export function spiralPose(style, vel, t, T, { up = [0, 0, 1], hand = 1, phase = 0 } = {}) {
  const nose = spiralNose(style, vel, t, T, up, hand);
  return { nose, lace: turn(restLace(nose, up), nose, phase + spinSign(hand) * spun(style, t)) };
}

// How wide an arc (radians) to smear the skin over for a ball turning at
// `rate` rad/s shown every `dt` seconds. A light exposure up to 30 degrees
// a frame keeps the laces crisp; beyond that (a slow display) it widens.
export function smearFor(rate, dt) {
  const step = Math.abs(rate) * clamp(dt, 0, 1 / 24);
  return clamp(step * 0.4 + Math.max(0, step - 0.6) * 0.5, 0, 0.9);
}
