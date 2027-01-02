// When and where a loose ball meets the turf, as the picture draws it.
import { drawnBounces } from "./bounces-drawn.js";
import { looseTouch, looseBounces } from "../../../js/gameday/solid-loose.js";

const GRAVITY = 10.73;
export const TOUCHED = new Set(["dropped", "broken up", "contested", "tipped", "batted at the line"]);
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

// When and where a missed ball meets the turf (js/gameday/motion.js deadBall).
export function bounces(b, why, t) {
  if (!b.T || !b.from || !b.target) return [{ t: 0.1, x: b.x, y: b.y, hard: 0.6 }];
  const touched = TOUCHED.has(why);
  const keep = touched ? 0.1 : 0.7;
  let vx = ((b.target.x - b.from.x) / b.T) * keep;
  let vy = ((b.target.y - b.from.y) / b.T) * keep;
  let vz = touched ? 0.9 : (b.vz0 || 0) - GRAVITY * Math.min(t - b.releaseT, b.T);
  let h = Math.max(0, (b.z || 0) - 0.12);
  let x = b.x;
  let y = b.y;
  let at = 0;
  const out = [];
  for (let n = 0; n < 3; n++) {
    const fall = (vz + Math.sqrt(vz * vz + 2 * GRAVITY * h)) / GRAVITY;
    x += vx * fall;
    y += vy * fall;
    at += fall;
    h = 0;
    const hit = GRAVITY * fall - vz;
    out.push({ t: at, x, y, hard: clamp(hit / 7, 0.3, 1) });
    vz = hit * 0.36;
    vx *= 0.45;
    vy *= 0.45;
    if (vz < 0.7) break;
  }
  return out;
}

// The bounces of a missed pass in this play, at least one: [{ t, x, y, hard,
// note }], `t` in seconds after the miss and `note` (optional) for the log.
// `next`: the new renderer is drawing. `inside`: heard from the helmet.
// `game`: what main.js lends, or null. `s` is the play's state, to be read only.
export function missBounces(s, b, why, t, { next = false, inside = true, game = null } = {}) {
  const touch = s && b ? looseTouch(s, b) : null;
  if (touch) return looseBounces(s, b, touch);
  const drawn = next ? drawnBounces(b, (b && b.why) || why, t, inside) : null;
  if (!drawn) return bounces(b, why, t);
  drawn[0].note = { falls: Math.round(drawn[0].t * 100) / 100 };
  // The picture leaves the ball, and the replay holds it, where the tail ends.
  return b.duration > 0 ? drawn.filter((h, i) => !i || h.t <= b.duration) : drawn;
}

// The bounces of a ball stripped on a sack, in seconds after the whistle.
export function stripBounces(s, { next = false, inside = true, game = null } = {}) {
  return [
    { t: 0.45, x: s.qb.x + 0.8, y: s.qb.y - 0.5, hard: 1 },
    { t: 0.75, x: s.qb.x + 1.2, y: s.qb.y - 0.8, hard: 0.5 },
  ];
}

// A staged spike's bounces: [{ delay, gain, minor, note }], from when the game
// calls for the bounce. `ss` is app.sitSnap.
export function spikeBounces(ss, { delay = 0, gain = 1 } = {}, { next = false, game = null } = {}) {
  // The new renderer's spike leaps back up and is still in the air when the
  // picture moves on.
  if (next) return [{ delay, gain: gain * 1.3 }];
  return [
    { delay: 0.2, gain: 0.5, minor: true },
    { delay, gain: gain * 1.3 },
  ];
}

// When a cue past the end of the tape sounds in the replay, which holds
// `tail` seconds on its last frame, or null to leave it out.
export function afterTape(c, end, tail, { next = false } = {}) {
  return end + Math.min(tail, (c.t - end) * 0.6);
}
