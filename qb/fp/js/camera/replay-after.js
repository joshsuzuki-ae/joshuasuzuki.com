// The broadcast angle past the end of the tape. When play runs off the end,
// the last shot may carry on for the director's `tail` seconds while the
// hit or the catch plays out, drawn as the director's `after()` says.
import { paceAfter } from "./carry-on.js";

// Seconds the picture stays on the aftermath once the camera has stopped.
export const AFTER_REST = 0.3;
const pace = (lp) => (lp.speed > 0 ? lp.speed : 1);

export function createAfter() {
  let after = null; // { lp, D, t, len, rested, lined, bare }
  let rolling = false; // the tape was playing on the last frame

  function end() {
    if (!after) return;
    const { lp, t: gone, len } = after;
    paceAfter(lp, null);
    after = null;
    // Left early, the end spot is held no longer than it ever was.
    if (lp.hold > 0 && gone < len) lp.hold = Math.min(lp.hold, 0.55);
  }

  return {
    // Once a frame in the broadcast angle. `D` is the director, `lp` the
    // loop, `play` the tape as read, `same` whether this angle was on
    // screen the frame before. Returns seconds past the tape's end.
    follow(app, D, lp, play, dt, same) {
      const rests = !!lp && lp.hold > 0 && lp.i >= play.last;
      if (after && (!rests || after.lp !== lp || after.D !== D)) {
        end();
        app.cut = true;
      } else if (after) {
        if (!lp.paused) {
          if (after.t >= after.len) after.rested += Math.max(0, dt);
          after.t += Math.max(0, dt) * pace(lp);
        }
      } else if (rests && rolling && same && !lp.paused && D.tail > 0 && D.after) {
        // Only when play ran off the end: scrubbing there shows the tape.
        let frame = null;
        try {
          frame = D.after();
        } catch (e) {
          console.warn(e);
        }
        if (frame) {
          after = { lp, D, t: 0, len: D.tail, rested: 0, lined: { ...frame }, bare: { ...frame } };
          paceAfter(lp, after);
        }
      }
      if (!after) return 0;
      // Kept in step, should the speed change on the way.
      if (!lp.paused) lp.hold = Math.max(1e-3, Math.max(0, after.len - after.t) / pace(lp) + AFTER_REST - after.rested);
      return after.t;
    },
    // Once a frame in any other angle.
    drop(app) {
      if (!after) return;
      end();
      app.cut = true;
    },
    // After every frame.
    seen(lp, play) {
      rolling = !!lp && !lp.paused && !(lp.hold > 0) && lp.i < play.last;
    },
    leave() {
      end();
      rolling = false;
    },
    // What to draw with, given what the broadcast angle draws with.
    extra(out, lined) {
      if (!after) return out;
      const f = Object.assign(lined ? after.lined : after.bare, out);
      f.deadFor = after.t;
      return f;
    },
  };
}
