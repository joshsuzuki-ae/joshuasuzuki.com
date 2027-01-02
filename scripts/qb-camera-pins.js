// Snaps the camera tests are pinned to, one a line. When the engine moves
// an outcome, put another snap that passes the same test in its place.
import assert from "node:assert/strict";
import { command, step } from "../qb/js/sim/engine.js";
import * as T from "../qb/fp/js/camera/replay-tape.js";
import { createIncompleteTail } from "../qb/fp/js/incompletion-tail.js";
import { DT, played, record, snap } from "./qb-camera-plays.js";

// [date, book, move, at, type] is played without the answer key: `move` is
// a receiver's id, "run" or "hold", and `at` the seconds past the top of
// the drop it is made. [date, book, how] goes to played().
export const PINS = {
  editDeep: ["2027-02-05", "mccarthy", "o_X", 0.6, "bullet"],
  editShort: ["2027-01-01", "johnson", "o_Z", 0.6, "bullet"],
  editRun: ["2026-12-30", "shanahan", "run", 0.5],
  endTackle: ["2026-12-29", "mccarthy", "best"],
  endCatch: ["2027-01-23", "reid", "o_Z", 1.2, "bullet"],
  endTouchdown: ["2027-01-06", "reid", "o_X", 0, "bullet"],
  endPick: ["2027-01-06", "reid", "o_H", 0.6, "bullet"],
  endRun: ["2026-12-30", "shanahan", "run", 0.5],
  endOut: ["2027-01-03", "mcvay", "o_F", 1.2, "bullet"],
  endSack: ["2026-12-30", "shanahan", "hold"],
  endCrowd: ["2026-12-27", "shanahan", "hold"],
  venueSack: ["2026-12-30", "shanahan", "hold"],
  watchNear: ["2027-02-01", "mccarthy", "o_RB", -0.6, "bullet"],
  watchScore: ["2027-01-06", "reid", "o_X", 0, "bullet"],
  calmTape: ["2026-12-28", "mccarthy", "o_X", 0, "touch"],
  longFilm: ["2026-12-29", "reid", "o_X", 0, "touch"],
  cutback: ["2027-01-12", "reid", "o_H", 0, "touch"],
  holdFall: ["2026-12-29", "mccarthy", "o_X", -0.6, "touch"],
  downedSack: ["2026-12-30", "shanahan", "hold"],
  // [date, book, at, who] for the helmet replay's crossings.
  crossThrown: ["2027-01-07", "mcvay", "o_X", 0.6, "bullet", "d_RDT"],
  crossEscape: ["2026-12-28", "johnson", 1.8, "o_RT"],
  crossStep: ["2026-12-19", "johnson", 1.6, "d_RDT"],
  // [date, book, turn] for the head turn's tags.
  tagsMouse: ["2026-12-27", "shanahan"],
  tagsSmall: ["2026-12-28", "mcvay", 1],
  tagsKept: ["2027-01-10", "mcvay", 1],
  tagsKeptTouch: ["2026-12-28", "shanahan", -1],
};

export const pinnedAt = (s, at) => Math.max(0.5, s.drop.setTime + at);

// The snap of a pin, taped as played() in qb-camera-plays.js tapes one.
export function pinned([date, book, move, at, type = "bullet"]) {
  if (at === undefined) return played(date, book, move);
  const s = snap(date, book), frames = [], when = pinnedAt(s, at);
  let done = move === "hold";
  for (let i = 0; i < 1500 && s.phase !== "dead"; i++) {
    if (!done && s.phase === "live") {
      if (move !== "run") command(s, { type: "look", id: move });
      if (s.t >= when) {
        const ok = command(s, move === "run" ? { type: "run", decidedAt: s.t } : { type: "throw", id: move, throwType: type });
        done = ok !== false || s.t > when + 1;
      }
    }
    step(s);
    record(s, frames);
  }
  assert.equal(s.phase, "dead");
  const tail = createIncompleteTail(s, { missTapeT: frames.length * DT });
  for (let i = 0; i < 600 && tail && !tail.done; i++) {
    tail.step(DT);
    record(s, frames);
  }
  return { s, frames, play: T.readPlay(s, frames) };
}
