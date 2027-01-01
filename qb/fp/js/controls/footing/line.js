// The line of scrimmage for a quarterback who steers himself
// (setup.freeScramble): a throw being charged goes before he crosses, a
// throw pressed just after doesn't slide him, and a quiet cue says the line
// is near. No DOM.
import { freeOn } from "../../../../js/sim/free-scramble.js";

export const LINE = Object.freeze({
  cross: 0.3, // yards past the line at which the engine makes him a runner
  lead: 0.05, // seconds before crossing that a charging throw is let go
  tick: 1 / 60, // one step of the engine, kept in hand on a slow frame
  shallow: 0.5, // input with less downfield share than this stays behind the line
  light: 0.25, // and so does a stick push this light
  guard: 0.4, // seconds after crossing in which a throw input doesn't slide
  near: 4, // yards from the line at which the cue begins
  full: 1, // and at which it is at full strength
  closing: 2, // yd/s toward the line above which it shows
  easing: 1.5, // and under which it goes again
  fade: 0.1, // seconds it takes to come and go
});

export const PAST_LINE = "Past the line";
export const LINE_AHEAD = "Line ahead";

// A snap he has steered himself, with the ball in hand.
const steered = (s) => freeOn(s) && !!s.free && s.phase === "live" && !!s.ball && s.ball.state === "held" && !!s.qb && !s.optionKeep && !s.tucked && !s.noPass && !s.tackle;

// Whether the steering held now would carry him over the line. Letting go,
// a shallow angle and a light push all keep him behind it.
export function willCross(mv) {
  if (!mv) return false;
  const l = Math.hypot(mv.x || 0, mv.y || 0);
  if (!(l > 0)) return false;
  if (!mv.manual) return mv.y > 0;
  return mv.y / l >= LINE.shallow - 1e-6 && !(Number.isFinite(mv.pace) && mv.pace <= LINE.light);
}

// Whether a throw being charged must go now, as a bullet, before he
// crosses. `dt` is the seconds of play the coming frame covers.
export function throwBeforeLine(s, dt = 0) {
  if (!steered(s) || s.qbRunner || s.throwQueue) return false;
  const qb = s.qb;
  if (!(qb.vy > 0) || !willCross(s.moveInput)) return false;
  const ahead = Math.max(LINE.lead, (dt > 0 ? dt : 0) + LINE.tick);
  return s.los + LINE.cross - qb.y <= qb.vy * ahead;
}

// Whether he has only just crossed, so that a throw input was meant as a throw.
export function justCrossed(s) {
  if (!steered(s) || !s.qbRunner || !Number.isFinite(s.crossedAt)) return false;
  const since = s.t - s.crossedAt;
  return since >= 0 && since < LINE.guard;
}

// How strongly the cue shows, 0 to 1. `was` is whether it showed before.
export function lineAhead(s, was = false) {
  if (!steered(s) || s.qbRunner || s.throwQueue) return 0;
  const far = s.los - s.qb.y;
  if (!(far <= LINE.near) || !(s.qb.vy > (was ? LINE.easing : LINE.closing))) return 0;
  return Math.max(0.15, Math.min(1, (LINE.near - far) / (LINE.near - LINE.full)));
}

// The cue's strength from frame to frame, eased.
export function createCue() {
  let on = false;
  let shown = 0;
  return {
    step(s, dt) {
      const want = lineAhead(s, on);
      on = want > 0;
      const by = Math.max(0, dt || 0) / LINE.fade;
      shown = want > shown ? Math.min(want, shown + by) : Math.max(want, shown - by);
      return shown;
    },
    clear() {
      on = false;
      shown = 0;
    },
  };
}
