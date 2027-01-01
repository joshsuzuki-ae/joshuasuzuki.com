import { WINDUP } from "./play-clock.js";
import { flightTime } from "./ball.js";

// The moments a decision is timed at, on the measured clock (s.physics 2).
// A press comes a windup before the ball leaves, and a tackle's result comes
// up to a second and more after contact. The answer key and the grade both
// read these, and so may anything else that times a decision. On a snap
// still on the earlier model each gives back what was always read.

// Tuning, in seconds unless said.
export const KEY_CLOCK = {
  // The answer key's scan (oracle.js).
  before: 0.2, // how long before the first beat a press is weighed
  horizon: 0.9, // how long past the last beat's release the rush is timed
  sackMargin: 0.25, // room kept between a release and the rush getting home
  hitch: 0.45, // a hitch, on a drop with no beat of its own
  look: 0.45, // how long before a throw the eyes go to the man
  steps: 2400, // most steps one studied throw is played (40 s)
  // How long a caught ball is carried, struggle included, where no study
  // measured it: a short carry (three in four run longer, and it is the
  // median with a defender within 1.5 yd), so an unmeasured play is seldom
  // overstated.
  carry: 1.1,
};

// Seconds from a press to the release, at the least. Throws that skip the
// queue (no setup.auto) leave at once.
export function windupOf(state) {
  return state && state.physics === 2 && state.auto ? WINDUP : 0;
}

// The struggle that ended in this result, or null. (A result put on a snap
// by hand, with another time, has none.)
function struggleOf(state) {
  const T = state.tackle;
  const r = state.result;
  return T && r && Number.isFinite(T.t0) && Math.abs(T.t1 - r.t) < 1e-6 ? T : null;
}

// When the play was decided: contact, where a struggle followed it.
export function downAt(state) {
  const T = struggleOf(state);
  return T ? T.t0 : state.result.t;
}

// The press the rusher beat, { id, t0 }, or null.
export function beatenPress(state) {
  if (state.throwQueue) return state.throwQueue;
  const T = struggleOf(state);
  return (T && T.press) || null;
}

// Yards past the line where contact was made.
export function contactYards(state) {
  const T = struggleOf(state);
  return T && T.at ? T.at.y - state.los : state.result.yards;
}

// The snap as it stood at contact, for helpers that read its clock and the
// quarterback's spot. Read only.
export function atContact(state) {
  const T = struggleOf(state);
  if (!T || !T.at || !state.qb || T.carrier !== state.qb.id) return state;
  const qb = Object.assign(Object.create(state.qb), { x: T.at.x, y: T.at.y });
  return Object.assign(Object.create(state), { t: T.t0, qb });
}

// Seconds from the release to the whistle for a ball caught `dist` yards away.
export function flightAndCarry(type, dist) {
  return flightTime(type, Math.max(0.5, dist)) + KEY_CLOCK.carry;
}

// Seconds from the snap to the whistle for a throw made, judged before the
// dice: its release, its flight and a short carry. Null on the earlier model.
export function thrownWhistle(state) {
  const ti = state.throwInfo;
  if (state.physics !== 2 || !ti || !Number.isFinite(ti.dist)) return null;
  return ti.t + flightAndCarry(ti.type, ti.dist);
}
