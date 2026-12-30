// The catch ease on a tape. A tape's clock can run a step ahead of the
// simulation's, and frames fall between steps, so the plain ease could
// start while the tape still shows the ball in the air. Here it waits for
// the first taped step that shows the catch, and keeps that timing in the
// aftermath played on past the end of the tape.
import { DT } from "../../js/sim/engine.js";
import { scrubbable } from "../../js/gameday/tape-scrub.js";

const MOST = 0.1; // seconds; seen later than this, the catch was skipped

export function tapeEase(ease) {
  let next = null, of = null, timed = null;
  const show = (s, o, c) => ease.update(Object.assign(Object.create(s), { catchFrom: c }), o);
  return {
    // `cut`: this frame does not follow on from the last.
    update(s, o, cut) {
      const cf = s.catchFrom, tape = !!s.tape;
      // A scrubbable tape times the ease itself, from its first step that
      // shows the catch. The aftermath after it runs on the simulation's
      // clock, where that same moment is cf.t.
      if (scrubbable(s)) { next = timed = null; of = cf; return ease.update(s, o); }
      if (cut || !cf || cf !== of) timed = null;
      of = cf;
      if (cf && tape && s.ball.state === "air") {
        timed = null; next = { cf, t: s.t + DT };
        return show(s, o, null);
      }
      if (!cut && next && next.cf === cf) {
        const shown = tape ? Math.min(next.t, s.t) : s.phase === "dead" ? Math.max(s.t, Math.min(next.t, s.t + o.deadFor)) : s.t;
        if (shown - cf.t > 1e-6 && shown - cf.t < MOST) timed = { ...cf, t: shown };
      }
      next = null;
      return timed ? show(s, o, timed) : ease.update(s, o);
    },
  };
}
