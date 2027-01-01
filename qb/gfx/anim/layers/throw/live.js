// The clock of a live throw whose release is known a little ahead. There
// is less time than the full windup takes, so the load is skipped and the
// takeback hurried, while the last stretch into the release keeps its pace.
import { RELEASE, releaseLag } from "../../../../js/gameday/motion.js";
import { clamp, lerp, smooth } from "../../locomotion/math.js";
import { queuedRelease, clockOf } from "../../sim-read.js";
import { BEGIN, after, before, pace, unpace } from "../passer/stroke.js";

// When a queued live throw is due to leave, or null when nobody says.
export function dueOf(s) {
  if (!s || s.tape) return null;
  const r = queuedRelease(s);
  // The simulation lets go on the first step at or after it.
  return r === null ? null : Math.max(Math.ceil(r * 60 - 1e-4) / 60, s.t);
}
// Seconds from the simulation's release to the drawn one.
export const lagOf = (ball) => Math.max(releaseLag(ball), 0.03);
// The same, guessed before the ball is thrown.
export const lagFor = (dist) => clamp(0.25 * (0.25 + dist / 22), 0.03, RELEASE);
// When the motion of a thrown ball began.
export const beganOf = (ti) => (Number.isFinite(ti.windT) ? ti.windT : ti.commandT ?? ti.t);

// Whether a throw called for at `t0` in an RPO waits for the ride at the
// mesh to end (`s.drop.ride`). `t` is when that is asked.
export function ridesOut(s, t0, t = s.t) {
  const d = s.drop;
  if (!d || !d.ride || !(t0 < d.mesh)) return false;
  return !(s.scramble && s.scramble.t0 <= t + 1e-6);
}

// How much of the windup's size fits in `W` seconds.
export const ampFor = (W) => lerp(0.55, 1, smooth(0.14, 0.45, W));

// A clock from `u0` at play time `t` to the release at `rel`.
export function liveClock(S, t, rel, lag, u0 = null) {
  const W = Math.max(rel - t, 0.02), full = -unpace(S, BEGIN);
  const K = { S, rel, W, full, lag, u0: BEGIN, joined: u0 !== null };
  if (K.joined) K.u0 = Math.min(u0, -0.01);
  else K.u0 = lerp(-0.24, BEGIN, smooth(0.16, full - 0.04, W));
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
  const x = clamp(1 + r / K.W, 0, 1), e = clamp(K.W / -K.u0, 0.6, 1.4), a = K.a ?? clamp(2 - e, 0.7, 1.4);
  return K.u0 * (1 - (a * x + (3 - 2 * a - e) * x * x + (a + e - 2) * x * x * x));
}

// Moves the release to `rel` without a jump from `u`, where he is at `t`,
// keeping the pace he had.
export function retime(K, t, rel, u) {
  if (Math.abs(rel - K.rel) < 0.004 && t < K.rel) return K;
  const N = liveClock(K.S, t, Math.max(rel, t + 0.02), K.lag, u);
  const rate = (liveAt(K, t + 0.005) - liveAt(K, t - 0.005)) / 0.01;
  if (rate > 0.1) N.a = clamp((rate * N.W) / -N.u0, 0.5, 1.8);
  return N;
}

// His velocity when a queued throw will leave, from the planned drop, or
// null when there is none to go by.
export function velAt(s, due) {
  const L = s.dropPath;
  if (s.qbSet || s.free || !Array.isArray(L) || L.length < 2) return null;
  const on = (t) => {
    let i = 0;
    while (i < L.length - 2 && L[i + 1].t < t) i++;
    const a = L[i], b = L[i + 1], h = Math.max(b.t - a.t, 1e-3);
    return t >= b.t ? [0, 0] : [(b.x - a.x) / h, (b.y - a.y) / h];
  };
  const v = on(due - 0.02);
  return Number.isFinite(v[0] + v[1]) ? v : null;
}

// How far the planned drop carries him from `t` to `due`.
export function goBy(s, t, due) {
  const L = s.dropPath, at = (x) => {
    let i = 0;
    while (i < L.length - 2 && L[i + 1].t < x) i++;
    const a = L[i], b = L[i + 1], q = clamp((x - a.t) / Math.max(b.t - a.t, 1e-3), 0, 1);
    return [lerp(a.x, b.x, q), lerp(a.y, b.y, q)];
  };
  const a = at(t), b = at(due);
  return [b[0] - a[0], b[1] - a[1]];
}

// The platform a queued throw will have when it leaves. His feet count as
// set a little before he settles at the top of the drop.
export function platformAt(s, due) {
  const c = clockOf(s);
  return s.platform === "dropping" && !s.free && c && Number.isFinite(c.setAt) && due >= c.setAt - 1e-6 ? "set" : s.platform;
}

// How far a step under way in the pocket carries him from `t` until he
// has stopped after letting go at `due`, or null when there is none.
// `before` is the part of it covered by `due`.
export function hitchBy(s, t, due, brake) {
  const h = s.hitch;
  if (!h || s.free || !(h.t1 > h.t0) || !Number.isFinite(h.dx + h.dy)) return null;
  const T = h.t1 - h.t0, at = (x) => clamp((x - h.t0) / T, 0, 1), gone = (u) => u * u * (3 - 2 * u);
  const u = at(due), v = (6 * u * (1 - u)) / T, n = Math.hypot(h.dx, h.dy) * v;
  const b = gone(u) - gone(at(t)), q = b + (v * n) / (2 * brake);
  return { go: [h.dx * q, h.dy * q], before: [h.dx * b, h.dy * b] };
}
