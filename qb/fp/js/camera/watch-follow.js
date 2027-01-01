// How the helmet camera turns with a thrown ball's receiver and comes to
// rest after the whistle (see watch.js). Angles across the picture are
// shares of its half width, `room`.
import { struggleOf } from "./measured.js";
import { clamp, lerp, smooth, ease, wrap, trackPlan, trackStop } from "./track.js";

// A quick throw is left a little off the middle, on the side it was thrown
// to: `slack` of the way at most, for throws in the air under `quick`
// seconds. After the catch the head takes up the runner's pace over `take`
// seconds, starting at `first` of it, and lets him drift `drift` off the
// middle before it pulls back in earnest.
export const FOLLOW = Object.freeze({ slack: 0.12, share: 0.5, quick: 0.6, slow: 1.4, take: 0.8, first: 0.3, drift: 0.22, pull: 1.0, hard: 1.4, weight: 5.5 });

// The rest after the whistle. `keep` is how far off the middle a man may
// stay, `past` how far a quick turn may carry on beyond him before it pulls
// up harder (in no less than `hard` seconds), and `most` the furthest off
// he is left. Under a banner (a touchdown, an interception) the page holds
// the view for `td` or `int` seconds; the head settles on him and the lens
// eases in by `push` over that time. `under` is where the banner ends, as a
// share of the half height over the middle, and `seat` where his chest goes.
export const HOLD = Object.freeze({ keep: 0.1, brake: 0.8, past: 0.12, hard: 0.35, most: 0.25, td: 1.6, int: 1.25, push: 0.1, pushInt: 0.06, under: 0.2, seat: 0.16, floor: 0.5, tight: 33 });

export function createFollow() {
  return { slack: 0, aim: 0, rate: 0, since: 0, tip: null, over: 0 };
}

// How far off the catch point to aim a throw `off` radians from where the
// head points (positive when the head is left of it).
export function slackFor(off, flight, room, calm = false) {
  const most = FOLLOW.slack * room * (1 - smooth((flight - FOLLOW.quick) / (FOLLOW.slow - FOLLOW.quick))) * (calm ? 1.3 : 1);
  return clamp(off * FOLLOW.share, -most, most);
}

// Carry the aim on one frame after the catch. `yaw` is where he is and
// `rate` how fast that turns.
export function followOn(o, yaw, rate, room, dt, calm = false) {
  if (!(dt > 0)) return o.aim;
  o.since += dt;
  const take = smooth(o.since / (calm ? FOLLOW.take * 1.3 : FOLLOW.take));
  const e = wrap(yaw - o.aim);
  const out = Math.min(2.5, Math.abs(e) / (FOLLOW.drift * room));
  const pull = FOLLOW.pull * 0.6 * take + FOLLOW.hard * out * out;
  const want = clamp(rate * lerp(FOLLOW.first, 1, take) + pull * e, -3, 3);
  o.rate += (want - o.rate) * ease(dt, FOLLOW.weight + 4 * smooth(out - 1));
  o.aim += o.rate * dt;
  return o.aim;
}

// The banner a finished play is held under, or null.
export function holdOf(s) {
  const r = s && s.result;
  if (!r) {
    // A defender brought down with the ball: the banner is coming.
    const hit = struggleOf(s);
    const c = hit && s.byId ? s.byId[hit.carrier] : null;
    return c && c.side === "D" ? { kind: "int", time: HOLD.int, push: HOLD.pushInt } : null;
  }
  if (r.kind === "int") return { kind: "int", time: HOLD.int, push: HOLD.pushInt };
  if (r.td && r.kind === "complete") return { kind: "td", time: HOLD.td, push: HOLD.push };
  return null;
}

// Bring the yaw to rest with the man at `to`. Returns where it stops.
export function restYaw(k, to, room, hold) {
  const at = k.x + wrap(to - k.x);
  const off = at - k.x;
  const keep = hold ? 0 : HOLD.keep * room;
  // Only what lies outside the kept room is taken up.
  const goal = at - clamp(off, -keep, keep);
  const far = Math.abs(goal - k.x);
  const T = Math.max(HOLD.brake, Math.min(hold ? hold.time * 0.8 : 1.1, 0.6 + 1.2 * Math.sqrt(far)));
  // A turn still under way onto a far-off man carries on to him.
  if (far > 0.3 * room && (Math.abs(k.v) < 0.05 || (goal - k.x) * k.v < 0)) {
    trackPlan(k, goal, 0, T, 6);
    return goal;
  }
  // (Pulling up takes about 0.45 of the speed times the time.)
  const fit = ((k.v < 0 ? -off : off) + HOLD.past * room) / (0.45 * Math.max(1e-3, Math.abs(k.v)));
  const stop = trackStop(k, goal, clamp(fit, HOLD.hard, T), 0.02 * room);
  // Never come to rest with him far off the middle.
  const lim = HOLD.most * room;
  if (Math.abs(stop - at) > lim) {
    const g = at + clamp(stop - at, -lim, lim);
    trackPlan(k, g, 0, T, 6);
    return g;
  }
  return stop;
}

// Bring the pitch or the lens to rest near `goal` over T seconds. Caught
// moving the other way, it pulls up where that takes it, unless `goal` lies
// further off than `most`.
export function restOn(k, goal, T, still, most = Infinity) {
  const off = goal - k.x;
  if (off * k.v >= 0 || Math.abs(k.v) * T < still || Math.abs(off) > most) {
    trackPlan(k, goal, 0, T, 3);
    return goal;
  }
  return trackStop(k, goal, Math.min(T, 0.7), still);
}

// The lens to end a held view on, from the one it had.
export function holdLens(hold, fov, near, calm) {
  if (!hold || calm) return fov;
  // (A man close by is big enough already.)
  const k = hold.push * smooth((near - 8) / 14);
  return Math.max(Math.min(fov, HOLD.tight), fov * (1 - k));
}

// The pitch that seats a man `far` off under the banner: his helmet below
// its lower edge and his feet above the facemask's bar. `t` is the tangent
// of the half height.
export function holdPitch(rest, ez, far, t, chest, calm = false) {
  const d = Math.max(2.5, far);
  const seat = calm ? rest : Math.atan2(chest - ez, d) + Math.atan(HOLD.seat * t);
  const head = Math.atan2(2.3 - ez, d) - Math.atan(HOLD.under * t);
  const feet = Math.atan2(0.1 - ez, d) + Math.atan(HOLD.floor * t);
  // Headroom first; the feet give way only for a man right beside him.
  return clamp(Math.max(Math.min(Math.max(rest, seat), Math.max(rest, feet)), head), -0.4, 0.3);
}
