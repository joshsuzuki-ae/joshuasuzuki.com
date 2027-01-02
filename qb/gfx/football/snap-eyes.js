// The under-center snap as the quarterback sees it while his body is
// hidden: back between the center's legs, up into his hands in the lower
// middle of the picture, a beat there as it is taken, then tucked down
// and out under the picture. Pure functions of time.
import { clamp, smooth, dot, length, sub, mix, along, unit, turn, square, swing, carry, angleAbout, pose as poseOf, flipped, spinSign } from "./flight.js";
import { viewFrame } from "./handling.js";
import { LENGTH } from "./stage.js";
import { EYES_BALL, eyesLength, broadcastBall } from "./ball-size.js";
import { between } from "./ball-size-ease.js";

// Seconds until the ball has left the picture, and on a staged snap.
export const HIDDEN_SNAP = 0.38;
export const STAGED_SNAP = 0.16;
// When it reaches the hands, and how long the hands hold it there.
const HIT = 0.2, BEAT = 0.04;
// When it comes out from behind the center's seat.
const CLEAR = 0.3 * HIT;
const REST = -0.14;

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const times = (v, k) => [v[0] * k, v[1] * k, v[2] * k];
// Cubic from a to b, leaving at va and arriving at vb per whole curve.
function curve(a, va, b, vb, u) {
  const u2 = u * u, u3 = u2 * u, A = 2 * u3 - 3 * u2 + 1, B = u3 - 2 * u2 + u, C = 3 * u2 - 2 * u3, D = u3 - u2;
  return [0, 1, 2].map((i) => A * a[i] + B * va[i] + C * b[i] + D * vb[i]);
}

// 0 on a wide screen, 1 on an upright phone, which widens the lens.
const tallOf = (half) => smooth((half - 0.86) / 0.25);

// Where a point sits in the picture: [across, up, deep] in half heights.
export function inView(view, p) {
  const d = sub(p, view.at), z = dot(d, view.f), q = 1 / (Math.max(z, 0.02) * view.half);
  return [dot(d, view.r) * q, dot(d, view.u) * q, z];
}
export const fromView = (F, at, half, x, y, z) => along(along(along(at, F.f, z), F.r, x * half * z), F.u, y * half * z);

// The frame the hidden hands hang in. It goes only part of the way after
// a look aside or down, so the ball still comes from the center.
function handsFrame(view, from) {
  const dx = from[0] - view.at[0], dy = from[1] - view.at[1];
  const line = Math.hypot(dx, dy) > 0.4 ? Math.atan2(dy, dx) : Math.PI / 2;
  const face = line + clamp(wrap(Math.atan2(view.f[1], view.f[0]) - line) * 0.5, -0.6, 0.6);
  const d = Math.asin(clamp(view.f[2], -1, 1)) - REST;
  const tilt = REST + clamp(d * (d < 0 ? 0.8 : 0.7), -0.6, 0.4), cp = Math.cos(tilt);
  return viewFrame([Math.cos(face) * cp, Math.sin(face) * cp, Math.sin(tilt)]);
}

// Lays the snap out for this view. start: { from, pose, size }.
export function layOut(start, view, { staged = false, kneel = false, ballK = 1, scale = 1, eyesBall = EYES_BALL } = {}) {
  const half = view.half, tall = tallOf(half), F = handsFrame(view, start.from), E = view.at, from = start.from;
  const reach = Math.hypot(from[0] - E[0], from[1] - E[1]);
  const D = clamp(reach * 0.45, 0.55, 0.74), narrow = 1 - 0.6 * tall;
  // Its length in the hands: the size they hold it at. An oversized ball
  // is fitted to a share of the picture's height.
  const eased = !broadcastBall(ballK, scale);
  const share = 0.175 * (1 - 0.3 * tall) * clamp((eyesBall / EYES_BALL) * Math.sqrt(ballK), 0.8, 1.3);
  const held = eased ? eyesLength(ballK, eyesBall) : clamp(share * 2 * half * D, (LENGTH * 0.468 * eyesBall) / EYES_BALL, Math.max(start.size, LENGTH * ballK) * 1.05);
  const caught = fromView(F, E, half, 0.04 * narrow, -0.6 + 0.1 * tall, D);
  const flat = unit([from[0] - E[0], from[1] - E[1], 0], [0, 1, 0]);
  const clear = along(from, flat, -Math.min(0.62, reach * 0.38));
  clear[2] = from[2] + 0.57;
  // Out under the bottom edge of the picture itself.
  const De = D * 0.72;
  const end = fromView(view, E, half, 0.22 * narrow, -1.12 - (0.62 * held) / (De * half), De);

  const a = sub(clear, from), b = sub(caught, clear), lb = length(b);
  const push = unit(along(unit(b), F.u, -0.7));
  const vm = times(unit(mix(unit(a), unit(b), 0.6)), (lb / (HIT - CLEAR)) * 1.5);
  const dir = (x, u, f) => unit(along(along(times(F.r, x), F.u, u), F.f, f));
  // Nose up and a little in, the laces to the eye.
  const hold = poseOf(dir(-0.38, 0.55, 0.75), along(along(times(F.f, -1), F.u, 0.7), F.r, 0.15));
  return {
    F, held, eased, caught, clear, end, hold, push, start, pace: !staged ? 1 : (kneel ? HIDDEN_SNAP : HIT + 0.03) / STAGED_SNAP, tuck: dir(-0.6, 0.62, 0.5),
    p0: dot(start.pose.nose, hold.nose) < -0.3 ? flipped(start.pose) : start.pose,
    v0: times([a[0], a[1], a[2] * 0.2], 1.2), v1: times(vm, CLEAR), v2: times(vm, HIT - CLEAR), v3: times(push, lb * 0.8),
  };
}

function pointAt(L, t) {
  if (t < CLEAR) return curve(L.start.from, L.v0, L.clear, L.v1, clamp(t / CLEAR));
  if (t < HIT) return curve(L.clear, L.v2, L.caught, L.v3, (t - CLEAR) / (HIT - CLEAR));
  const s = t - HIT;
  // Driven on toward the chest and checked.
  const give = 0.06 * (1 - Math.exp(-s / 0.018)) * (1 - 0.5 * smooth((s - 0.03) / 0.08));
  const u = clamp((s - BEAT) / (HIDDEN_SNAP - HIT - BEAT));
  return mix(along(L.caught, L.push, give), L.end, u * u * (1.6 - 0.6 * u));
}

// The ball `el` seconds after the snap.
export function snapAt(L, el) {
  // A staged spike runs the same approach faster and ends in the hands,
  // where the spike drives it down from. A kneel runs all of it.
  const pace = L.pace, t = el * pace;
  const at = pointAt(L, t);
  const a = Math.max(0, t - 0.004), b = Math.min(HIDDEN_SNAP, t + 0.004);
  const vel = times(sub(pointAt(L, b), pointAt(L, a)), pace / Math.max(1e-6, b - a));
  const k = clamp(t / HIT), s = Math.max(0, t - HIT), left = 1 - k;
  // Turns into the hold on the way in, the laces rolling round to the eye.
  const w = 0.5 * smooth(k) + 0.5 * (1 - left * left);
  let nose = swing(L.p0.nose, L.hold.nose, w);
  if (s > 0) {
    nose = swing(nose, L.tuck, smooth((s - 0.02) / 0.14));
    nose = unit(along(nose, L.F.f, -0.25 * Math.exp(-s / 0.05) * Math.sin(Math.min(Math.PI, s * 40))));
  }
  const l0 = carry(L.p0.lace, L.p0.nose, nose), l1 = carry(L.hold.lace, L.hold.nose, nose);
  const roll = angleAbout(l0, l1, nose) * w + spinSign() * 1.3 * left * left * smooth(k / 0.35);
  const pose = { nose, lace: square(nose, turn(l0, nose, roll)) };
  const size = L.eased ? between(L.start.size, L.held, 0.5 * k + 0.5 * smooth(k)) : L.start.size + (L.held - L.start.size) * smooth(k / 0.45);
  return { at, vel, pose, size, k };
}
