// Keeping what is eased over a replay tape true to the moment shown,
// however that moment was reached. Only First Person's tapes ask for it
// (`scrubbable`, set by replayViewState in qb/fp/js/view.js).
import { DT } from "../sim/engine.js";

// Whether `play` (motion.js momentOf) is a moment of such a tape.
export const scrubbable = (play) => !!play && play.tape === true && play.scrubbable === true;

// Seconds of easing for the spacing between players. A tape held on a
// dead frame holds them too, as the new renderer does (gfx/anim/driver.js).
export const spacingDt = (play, playDt) => (play.tapeHeld && play.phase === "dead" && scrubbable(play) ? 0 : playDt);

const MOST = 6; // steps; further from the simulation's moment, the catch was not seen

// When the catch ease starts on a tape: on the first recorded step that
// shows the catch. The tape's clock can run a step ahead of the
// simulation's, and rounding can put it a hair before catchFrom.t, so the
// start is always a whole step of the tape.
export function createCatchClock() {
  let of = null, at = 0, sure = false, air = -1;
  const stepOf = (t) => Math.round(t / DT);
  return {
    // Seconds since the catch was first shown on this tape, or -1 while
    // it has not been.
    since(play, lead = 0) {
      const cf = play.catchFrom;
      if (!cf) return -1;
      const now = stepOf(play.t), guess = stepOf(cf.t);
      if (cf !== of) { of = cf; at = guess; sure = false; air = -1; }
      const told = Number.isInteger(play.catchStep) && play.catchStep >= 0 ? play.catchStep + 1 : -1;
      if (told >= 0 && Math.abs(told - guess) < MOST) { at = told; sure = true; }
      const ph = play.phase;
      if (ph === "air" || ph === "live" || play.ball.state === "air") {
        // A tape that does not say is read as it plays.
        if (!sure && ph === "air") {
          air = now;
          if (now >= at && now + 1 - guess < MOST) at = now + 1;
        }
        return -1;
      }
      if (!sure) {
        if (air === now - 1 && Math.abs(now - guess) < MOST) { at = now; sure = true; }
        else if (now < at && guess - now < MOST) at = now;
      }
      air = -1;
      return (now - at) * DT + Math.max(0, lead);
    },
  };
}
