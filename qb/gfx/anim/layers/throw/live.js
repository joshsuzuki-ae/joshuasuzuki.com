// The clock of a live throw whose release is known a little ahead. There
// is less time than the full windup takes, so the load is skipped and the
// takeback hurried, while the last stretch into the release keeps its pace.
import { RELEASE, releaseLag } from "../../../../js/gameday/motion.js";
import { clamp, lerp, smooth } from "../../locomotion/math.js";
import { queuedRelease } from "../../sim-read.js";
import { BEGIN, after, before, pace, unpace } from "../passer/stroke.js";

// When a queued live throw is due to leave, or null when nobody says.
export function dueOf(s) {
  if (!s || s.tape) return null;
  const r = queuedRelease(s);
  return r === null ? null : Math.max(r, s.t);
}
// Seconds from the simulation's release to the drawn one.
export const lagOf = (ball) => Math.max(releaseLag(ball), 0.03);
// The same, guessed before the ball is thrown.
export const lagFor = (dist) => clamp(0.25 * (0.25 + dist / 22), 0.03, RELEASE);
// When the motion of a thrown ball began.
export const beganOf = (ti) => (Number.isFinite(ti.windT) ? ti.windT : ti.commandT ?? ti.t);

// How much of the windup's size fits in `W` seconds.
export const ampFor = (W) => lerp(0.55, 1, smooth(0.14, 0.45, W));

// A clock from `u0` at play time `t` to the release at `rel`.
export function liveClock(S, t, rel, lag, u0 = null) {
  const W = Math.max(rel - t, 0.02), full = -unpace(S, BEGIN);
  const K = { S, rel, W, full, lag, u0: BEGIN, joined: u0 !== null };
  if (K.joined) K.u0 = Math.min(u0, -0.01);
  else K.u0 = lerp(-0.26, BEGIN, smooth(0.16, full - 0.04, W));
  return K;
}

export function liveAt(K, t) {
  const r = t - K.rel;
  if (r >= 0) return after(K.S, r);
  if (!K.joined) {
    if (K.W >= K.full) return pace(K.S, r);
    const q = -BEGIN / K.full;
    return before(r * q, K.W * q, K.u0);
  }
  // Joined partway: an even pace that meets the stroke's own at the end.
  const x = clamp(1 + r / K.W, 0, 1), e = clamp(K.W / -K.u0, 0.6, 1.4), a = clamp(2 - e, 0.7, 1.4);
  return K.u0 * (1 - (a * x + (3 - 2 * a - e) * x * x + (a + e - 2) * x * x * x));
}

// Moves the release to `rel` without a jump from `u`, where he is at `t`.
export function retime(K, t, rel, u) {
  if (Math.abs(rel - K.rel) < 0.004 && t < K.rel) return K;
  return liveClock(K.S, t, Math.max(rel, t + 0.02), K.lag, u);
}
