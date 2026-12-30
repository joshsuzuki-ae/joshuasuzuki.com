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
//          palm in cm, `spread` of each finger, `thumb` [out, up, bend,
//          root] and how `firm`ly it keeps to that, and for a light touch
//          the `bend` the fingers prefer and how hard they `pull` in
import { add, mul, mad, cross, norm, perp, qv, qa } from "../../vec.js";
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
  H.on = 1;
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

export const FINGERS = {
  pass: { air: 0.8, spread: [3, -1, -5, -9], thumb: [50, 62, 28, 0.8], firm: 3 },
  light: { air: 0.8, spread: [9, 0, -9, -18], thumb: [70, 42, 32, 0.6], bend: [18, 26], pull: 0.85, firm: 3 },
  cup: { air: 0.3, spread: [10, 1, -8, -16], thumb: [60, 40, 20, 0.5], firm: 3 },
  clamp: { air: 0.2, spread: [6, 0, -6, -12], thumb: [50, 45, 20, 0.5], firm: 3 },
};

export const GRIPS = {
  // The throwing grip. The ball drawn here is smaller than life beside
  // the hand, so the fingers share more of it: forefinger near the tail,
  // ring and little fingers across the laces, thumb opposite.
  pass: grip(1, { at: -0.18, round: 68, skew: 12, tilt: -6, reach: 1.26, side: 0, fingers: FINGERS.pass }),
  // The off hand steadies it lightly from the other side, a little lower
  // and with its fingers short of the laces.
  off: grip(0, { at: 0.15, round: 282, skew: 28, tilt: 10, reach: 1.75, side: 0, fingers: FINGERS.light }),
};
