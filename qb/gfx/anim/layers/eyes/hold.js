// How each hand takes the football, laid out in the ball's own frame so
// the fingers keep to the laces wherever the ball goes.
//
// A grip names the spot on the leather the palm meets and how the hand
// lies across it:
//   at     along the nose from the middle, in ball lengths
//   round  degrees round the ball from the laces toward the throwing
//          palm's side (90 is nose x lace)
//   skew   degrees the fingers turn from wrapping straight round toward
//          the tail, so the thumb side of either hand faces the tail
//   tilt   degrees the palm turns to face along the ball: below 0 it cups
//          the tail end, above 0 the nose
//   reach  palm lengths from the wrist to that spot
//   side   palm lengths the spot lies toward the thumb
//   fingers  what the drawn fingers do (players/hands.js): `air` under the
//          palm in cm, `spread` of each finger, `thumb` [out, up, bend, root]
import { add, mul, mad, cross, dot, norm, perp, qv, qa } from "../../vec.js";
import { girthAt } from "./rig.js";

const DEG = Math.PI / 180;
// The ball's frame: nose +Y, laces +X, the throwing palm's side +Z.
const N = [0, 1, 0], LACE = [1, 0, 0], WRAP = cross(N, LACE);
const around = (deg) => add(mul(LACE, Math.cos(deg * DEG)), mul(WRAP, Math.sin(deg * DEG)));

// Builds a grip for hand `i` (0 left, 1 right).
export function grip(i, g) {
  const rad = around(g.round), t = (g.tilt || 0) * DEG, s = g.skew * DEG;
  const out = norm(add(mul(rad, Math.cos(t)), mul(N, Math.sin(t))));
  const wrap = i ? cross(rad, N) : cross(N, rad);
  const along = norm(perp(add(mul(wrap, Math.cos(s)), mul(N, -Math.sin(s))), out));
  const x = cross(along, out); // toward the thumb on the right hand
  return { ...g, i, out, along, rad, girth: girthAt(g.at), x, thumb: i ? 1 : -1 };
}

const set = (o, a) => { o[0] = a[0]; o[1] = a[1]; o[2] = a[2]; return o; };

// Lays grip `g` on hand H of a layout whose ball is turned by `q`
// (frame(nose, lace)). `f` is fitOf(skeleton).
export function take(H, g, q, f, size) {
  H.on = 1; H.fit = 1; H.gap = 0; H.slide = g.at; H.back = g.reach;
  set(H.out, qv(q, g.out)); set(H.along, qv(q, g.along));
  // From the ball's middle to the wrist, in the hand's own axes.
  const p = mad(mul(N, g.at * size), g.rad, g.girth * size);
  const d = (v) => p[0] * v[0] + p[1] * v[1] + p[2] * v[2];
  H.seat[0] = d(g.x) - g.thumb * (g.side || 0) * f.palm;
  H.seat[1] = d(g.along) - g.reach * f.palm;
  H.seat[2] = d(g.out) + 0.25 * f.palm;
  H.fingers = g.fingers || null;
  return H;
}

// Where the laces look when the ball's nose is `nose` and grip `g`'s palm
// lies toward `out`.
export function laceFor(g, nose, out) {
  const n = norm(nose), r = norm(perp(out, n), norm(perp([1, 0, 0], n), [0, 0, 1]));
  return qv(qa(n, -g.round * DEG), r);
}

// A grip taken from how the hand lies on a ball held with `nose` and
// `lace`: `out` toward the palm and `along` the fingers, all in one frame.
// `round` fixes where the palm sits instead, and so where the laces go.
export function gripAs(i, nose, lace, out, along, g) {
  const n = norm(nose), o = norm(out), r = norm(perp(o, n), norm(perp([1, 0, 0], n), [0, 0, 1]));
  const l = norm(perp(lace || [0, 1, 0], n), norm(perp([1, 0, 0], n), [0, 0, 1])), w = cross(n, l);
  const round = g.round ?? Math.atan2(dot(r, w), dot(r, l)) / DEG;
  const t = Math.asin(Math.max(-1, Math.min(1, dot(o, n))));
  const a = norm(perp(along, o)), wrap = i ? cross(r, n) : cross(n, r);
  const skew = Math.atan2(-dot(a, n) / Math.max(0.2, Math.cos(t)), dot(a, wrap)) / DEG;
  return grip(i, { at: 0, reach: 1.5, side: 0, ...g, round, tilt: t / DEG, skew });
}

export const FINGERS = {
  pass: { air: 0.6, spread: [8, 0, -8, -16], thumb: [50, 40, 15, 0.2] },
  light: { air: 0.3, spread: [9, 1, -7, -15], thumb: [30, 40, 15, 0.4] },
  cup: { air: 0.1, spread: [12, 2, -8, -18], thumb: [55, 30, 10, 0] },
  clamp: { air: 0, spread: [5, 0, -5, -10], thumb: [45, 40, 16, 0.3] },
};

export const GRIPS = {
  // The throwing grip. The ball drawn here is smaller than life beside
  // the hand, so the fingers share more of it: forefinger near the tail,
  // middle, ring and little fingers across the laces, thumb opposite.
  pass: grip(1, { at: -0.11, round: 66, skew: 25, tilt: -10, reach: 1.5, side: 0, fingers: FINGERS.pass }),
  // The off hand steadies it lightly from the other side, a little lower
  // and with its fingers short of the laces.
  off: grip(0, { at: 0.1, round: 268, skew: 15, tilt: 8, reach: 1.7, side: 0, fingers: FINGERS.light }),
};
