// Handing the ball off and shovelling it on. `c` is described in stage.js.
import { clamp } from "./flight.js";
import { gapOf } from "./stage.js";
import { broadcastBall } from "./ball-size.js";
import { passOver } from "./ball-size-ease.js";

export function createExchange() {
  return {
    reset() {},

    // The first frame in other hands, when the ball came neither from a
    // throw nor from the snap. Returns { take, entry } as hands.js describes.
    arrival(c, out, hv) {
      const g = gapOf(c.last.at, out.at);
      return { take: null, entry: { over: clamp(0.14 + g / 6, 0.16, 0.3), place: g < 3, hv } };
    },

    // Every held frame, before it is settled.
    // h: { stage, out, entry, taking, hv, changed }. May adjust them or c.o.
    held(c, h) {
      if (c.seenGrip && c.seenGrip.pass) c.seenGrip.pass(c, h);
      // Out of his own hands into another's, any change of size is spread out.
      if (h.changed && h.entry && c.last && c.last.inEyes !== c.inEyes && c.last.stage.startsWith("hold") && !broadcastBall(c.ballK, c.scale)) h.entry = { ...h.entry, sizeOver: passOver(c.last.size, h.out.size, h.entry.over) };
    },

    // A shovel pass (isFlip). Same calls as hands.js. begin() returns true
    // when it has done hands.begin()'s work; release() returns undefined
    // to leave that call to hands.js.
    begin() {},
    release() {},

    // Every frame a shovel is in the air. F as in catch.js; `out` is the
    // drawn ball. Returns `out` or a replacement.
    fly(c, shot, F, out) { return out; },
  };
}
