// How the hands hold the ball, laid out in the ball's own frame so the
// fingers keep their place on the laces however the ball is turned.
//
// The ball's frame: x out through the laces, y toward the nose, z = x × y.
// An angle `round` the ball runs right-handed about the nose from the laces.
import { add, mul, mad, cross, dot, norm, perp, qv, qa, frame, UP, LEFT, FWD } from "../../vec.js";
import { mark, release, mul as mulB, mad as madB, cross as crossB, norm as normB, perp as perpB, own3 } from "../borrow.js";

const RAD = Math.PI / 180;
export const GIRTH = 0.305;
// The football's radius `x` ball lengths from its middle.
export const girthAt = (x) => GIRTH * Math.pow(Math.max(0, 1 - Math.pow(Math.min(1, Math.abs(x) * 2), 1.95)), 0.72);
const slopeAt = (x) => (girthAt(x + 0.01) - girthAt(x - 0.01)) / 0.02;
// How far the palm's skin lies off the wrist's axis, in knuckle lengths.
const FACE = 0.2;

// The turn from the ball's frame into the space `nose` and `lace` are in.
export const ballFrame = (nose, lace) => frame(norm(nose), lace);
// A direction `deg` degrees round the ball from the laces.
export const round = (deg) => [Math.cos(deg * RAD), 0, -Math.sin(deg * RAD)];
const angleOf = (v) => Math.atan2(-v[2], v[0]);

// One hand on the ball.
//   at     where the palm meets it, in ball lengths from the middle toward the nose
//   round  degrees round from the laces
//   turn   the way the fingers point over the surface: 0 toward the nose,
//          90 the way `round` grows, -90 against it
//   cup    degrees the palm tips over toward the nearer end, beyond the slope there
//   cock   degrees the heel of the hand lifts off the surface
//   roll   degrees the hand rolls about its fingers, right-handed about them
//   reach  how far up the hand that spot lies, in wrist-to-knuckle lengths
//   side   how far toward the thumb it lies, in the same
//   fit    how the fingers close (see poses.js)
export function onBall({ at = 0, round: a = 0, turn = 0, cup = 0, cock = 0, roll = 0, reach = 0.9, side = 0, fit = null }) {
  const r = round(a), T = cross(UP, r);
  const tip = Math.atan(-slopeAt(at)) + cup * RAD * (at < 0 ? -1 : 1);
  const n = add(mul(r, Math.cos(tip)), mul(UP, Math.sin(tip)));
  const fore = norm(perp(UP, n), mul(r, -1));
  const d = add(mul(fore, Math.cos(turn * RAD)), mul(T, Math.sin(turn * RAD)));
  const k = cock * RAD, w = roll * RAD;
  const o = add(mul(n, Math.cos(k)), mul(d, Math.sin(k))), a2 = add(mul(d, Math.cos(k)), mul(n, -Math.sin(k)));
  return {
    slide: at, gap: 0, seat: r, reach, side, fit,
    out: add(mul(o, Math.cos(w)), mul(cross(a2, o), Math.sin(w))), along: a2,
  };
}

// An attitude with its `lace` squared to its `nose`.
export function attitude(nose, lace) {
  const n = norm(nose);
  return { nose: n, lace: norm(perp(lace, n), norm(perp(UP, n), LEFT)) };
}
// The same attitude rolled `deg` degrees about the nose.
export const rolledBy = (att, deg) => ({ nose: att.nose, lace: qv(qa(att.nose, deg * RAD), att.lace) });

// The attitude of a ball whose nose points along `nose`, rolled so that
// direction `v` of its own frame lies as near `toward` as it can.
function rolled(nose, v, toward) {
  const n = norm(nose);
  return { nose: n, lace: norm(qv(qa(n, -angleOf(v)), norm(perp(toward, n)))) };
}
// With hand `g` lying toward `toward`.
export const facing = (nose, g, toward) => rolled(nose, g.seat, toward);

// A hand placed by where it should lie and point in view space on a ball
// of attitude `att`, then kept in the ball's frame.
export function laidOn(att, toward, along, more) {
  const q = ballFrame(att.nose, att.lace), x = qv(q, LEFT), n = qv(q, UP), z = qv(q, FWD);
  const a = Math.atan2(-dot(toward, z), dot(toward, x)) / RAD;
  const r = qv(q, round(a)), turn = Math.atan2(dot(along, cross(n, r)), dot(along, n)) / RAD;
  return onBall({ ...more, round: a, turn });
}

// Wrist and hand axes for such a hand, `i` 0 left or 1 right, with its
// directions already turned into the space of `c` and `nose`.
// `knuckle`: wrist to knuckles. `off`: how far it is held off the ball.
export function placeOn(knuckle, H, i, c, nose, size, off, out) {
  const m = mark(), seat = normB(perpB(H.seat, nose), H.out), o = H.out, d = normB(perpB(H.along, o), nose);
  const thumb = i ? crossB(o, d) : crossB(d, o);
  const at = madB(madB(c, nose, H.slide * size), seat, girthAt(H.slide) * size);
  out.wrist = own3(madB(madB(madB(at, o, FACE * knuckle + off), d, -H.reach * knuckle), thumb, -H.side * knuckle));
  out.fwd = own3(d); out.palm = own3(mulB(o, -1));
  release(m);
  return out;
}
