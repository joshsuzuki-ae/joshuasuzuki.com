// How a hand sits on the football, in the ball's own frame: +Y toward the
// nose, +X toward the laces, +Z across both. A grip written here stays put
// on the ball however the ball is turned.
import { add, mul, mad, dot, cross, norm, perp, qi, qm, qv, qa, qs, frame, UP, LEFT, FWD } from "../../vec.js";

export const GIRTH = 0.305; // a football's radius over its length
const DEG = Math.PI / 180;
const FACE = 2.3; // centimeters from the wrist's axis to the palm's skin

// The football's radius `y` ball lengths from its middle.
export const girthAt = (y) => GIRTH * Math.pow(Math.max(0, 1 - Math.pow(Math.min(1, Math.abs(y) * 2), 1.95)), 0.72);

// The ball's frame in view space.
export const ballQ = (nose, lace) => frame(norm(nose), lace);
// A hand's frame: +Y along the fingers, +X out of the palm.
const handFrame = (fwd, palm) => frame(norm(fwd), palm);
// Toward the thumb. `i`: 0 left, 1 right.
export const thumbOf = (i, fwd, palm) => (i ? cross(fwd, palm) : cross(palm, fwd));

// Fingers on the ball, read by players/hands.js. Degrees: `spread` of each
// finger from the forefinger out (toward the thumb), `bend` at knuckle and
// middle joint, `thumb` [swing out, lift, bend]. `air`: centimeters kept
// under the palm. `pull`: how firmly the fingers close on the ball.
export const fingers = ({ spread = [12, 2, -9, -20], bend = [24, 28], thumb = [40, 30, 16], air = 0.3, pull = 1, tie = 1, web = 0.5 } = {}) =>
  Float64Array.from([...spread, ...bend, ...thumb, air, pull, tie, web]);
export const NF = 13;

// One grip. `q` turns the hand in the ball's frame. The wrist lies at
// `on` ball lengths plus `off` centimeters from the ball's middle.
function make(i, fwd, palm, on, off, fit) {
  const q = handFrame(fwd, palm);
  return { i, q, fwd: qv(q, UP), palm: qv(q, LEFT), on, off, fit: fit || fingers() };
}

// A grip described against the ball as it is held in view (`B` its frame):
// the palm on the side `out`, fingers toward `fwd`, over the point `at`
// along the axis.
export function inView(i, B, { out, fwd, at = 0, seat = [0, 10.5], air = 0.3, fit }) {
  const o = norm(out), f = norm(perp(fwd, o), norm(perp(UP, o), FWD)), palm = mul(o, -1);
  const inv = qi(B), th = thumbOf(i, f, palm);
  const on = qv(inv, mad(mul(qv(B, UP), at), o, girthAt(at)));
  const off = qv(inv, add(add(mul(o, FACE + air), mul(f, -seat[1])), mul(th, -seat[0])));
  return make(i, qv(inv, f), qv(inv, palm), on, off, fit);
}

// The ball's frame with its nose along `nose`, rolled so that grip `g`'s
// palm faces as near `palm` as it can.
export function byNose(g, nose, palm) {
  const n = norm(nose), B0 = frame(n, LEFT);
  const now = norm(perp(qv(B0, g.palm), n)), want = norm(perp(palm, n), now);
  return qm(qa(n, Math.atan2(dot(cross(now, want), n), dot(now, want))), B0);
}
export const axes = (B) => ({ nose: qv(B, UP), lace: qv(B, LEFT) });

// A direction round the ball, `deg` degrees from the laces toward the
// side the throwing palm lies on.
export const around = (deg, up = 0) => [Math.cos(deg * DEG), up, -Math.sin(deg * DEG)];

// A grip described on the ball. The palm lies `deg` round from the laces
// over the point `at` along the axis. The fingers run round toward
// smaller angles (`way` -1) or larger (+1), tipped `tip` degrees toward
// the nose. `cup` leans the palm in toward the middle from an end.
// `seat` is the spot in the hand over that point, `air` the room under it.
export function onBall(i, { deg, at = 0, way = -1, tip = 0, cup = 0, seat = [0, 11], air = 0.4, fit }) {
  const r = around(deg), t = mul(around(deg + 90), way);
  const o = norm(mad(r, UP, Math.tan(cup * DEG)));
  const f0 = add(mul(t, Math.cos(tip * DEG)), mul(UP, Math.sin(tip * DEG)));
  const f = norm(perp(f0, o)), palm = mul(o, -1), th = thumbOf(i, f, palm);
  const on = mad(mul(UP, at), r, girthAt(at));
  const off = add(add(mul(o, FACE + air), mul(f, -seat[1])), mul(th, -seat[0]));
  return make(i, f, palm, on, off, fit);
}

// A whole grip between two others.
export function between(a, b, t) {
  const g = mixGrip(newGrip(), a, b, t);
  return { i: a.i, ...g, fwd: qv(g.q, UP), palm: qv(g.q, LEFT) };
}

// ---- Grips carried in a layout.
export const newGrip = () => ({ q: [0, 0, 0, 1], on: [0, 0, 0], off: [0, 0, 0], fit: fingers() });
export function setGrip(o, g) {
  for (let k = 0; k < 4; k++) o.q[k] = g.q[k];
  for (let k = 0; k < 3; k++) { o.on[k] = g.on[k]; o.off[k] = g.off[k]; }
  o.fit.set(g.fit);
  return o;
}
const UNIT = 19.7; // centimeters a ball is long, near enough to mix by
export function mixGrip(o, a, b, t) {
  if (t <= 0) return setGrip(o, a);
  if (t >= 1) return setGrip(o, b);
  const q = qs(a.q, b.q, t);
  // The wrist swings round the axis on the way.
  const A = mad(a.off, a.on, UNIT), C = mad(b.off, b.on, UNIT);
  const ra = Math.hypot(A[0], A[2]), rc = Math.hypot(C[0], C[2]);
  let d = Math.atan2(C[2], C[0]) - Math.atan2(A[2], A[0]);
  d -= 2 * Math.PI * Math.round(d / (2 * Math.PI));
  const ang = Math.atan2(A[2], A[0]) + d * t, r = ra + (rc - ra) * t;
  const W = [r * Math.cos(ang), A[1] + (C[1] - A[1]) * t, r * Math.sin(ang)];
  for (let k = 0; k < 4; k++) o.q[k] = q[k];
  for (let k = 0; k < 3; k++) { o.on[k] = a.on[k] + (b.on[k] - a.on[k]) * t; o.off[k] = W[k] - o.on[k] * UNIT; }
  for (let k = 0; k < NF; k++) o.fit[k] = a.fit[k] + (b.fit[k] - a.fit[k]) * t;
  return o;
}
