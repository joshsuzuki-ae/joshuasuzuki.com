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
  endTackle: ["2026-12-29", "reid", "o_Z", 0.6, "bullet"],
  endCatch: ["2027-01-12", "reid", "o_Y", 1, "bullet"],
  endTouchdown: ["2027-01-06", "reid", "o_X", 1.1, "bullet"],
  endPick: ["2027-01-22", "mccarthy", "o_Z", 1.5, "bullet"],
  endRun: ["2026-12-30", "shanahan", "run", 0.5],
  endOut: ["2027-01-03", "mcvay", "o_F", 1.2, "bullet"],
  endSack: ["2026-12-30", "shanahan", "hold"],
  endCrowd: ["2026-12-27", "shanahan", "hold"],
  venueSack: ["2026-12-30", "shanahan", "hold"],
  watchNear: ["2027-02-01", "mccarthy", "o_RB", -0.6, "bullet"],
  watchScore: ["2027-01-06", "reid", "o_X", 1.1, "bullet"],
  calmTape: ["2026-12-28", "mccarthy", "o_X", 0, "touch"],
  longFilm: ["2026-12-29", "mcvay", "o_Z", 0.6, "touch"],
  cutback: ["2027-01-12", "reid", "o_RB", -0.4, "bullet"],
  holdFall: ["2027-01-10", "mccarthy", "o_H", 0.1, "touch"],
  downedSack: ["2026-12-30", "shanahan", "hold"],
  // [date, book, at, who] for the helmet replay's crossings, played with
  // solid bodies off.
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

// Outcomes that hang on a close call. When the engine moves one, the first
// spare that still ends that way stands in for the pin.
const SCORES = {
  holds: ({ s }) => s.result.kind === "complete" && !!s.result.td,
  spares: [
    ["2027-01-22", "mccarthy", "o_H", 2, "bullet"],
    ["2027-01-12", "reid", "o_X", 1.5, "bullet"],
    ["2027-01-13", "mccarthy", "o_Z", 0.7, "touch"],
    ["2027-01-25", "mcvay", "o_Z", 1.9, "bullet"],
    ["2027-01-24", "mcvay", "o_X", 1.2, "bullet"],
    ["2027-01-22", "shanahan", "o_Z", 1.8, "touch"],
    ["2027-01-01", "shanahan", "o_Z", 1, "bullet"],
    ["2027-01-06", "reid", "o_X", 0.3, "touch"],
  ],
};
export const SPARES = {
  endTouchdown: SCORES,
  watchScore: SCORES,
  endPick: {
    holds: ({ s }) => s.result.kind === "int",
    spares: [
      ["2027-01-06", "reid", "o_H", 0.8, "touch"],
      ["2026-12-28", "mccarthy", "o_H", 1, "touch"],
      ["2027-01-10", "mccarthy", "o_X", -0.2, "bullet"],
      ["2026-12-27", "shanahan", "o_RB", 0.9, "lob"],
      ["2026-12-28", "shanahan", "o_Z", 1, "bullet"],
      ["2027-01-22", "mccarthy", "o_Y", -1, "bullet"],
      ["2027-01-24", "mcvay", "o_RB", 1.9, "bullet"],
    ],
  },
  endCatch: {
    holds: ({ s, play }) => s.result.kind === "complete" && !s.result.td && !!s.tackle && s.tackle.t0 - play.arrive < 0.05,
    spares: [
      ["2027-01-24", "mcvay", "o_RB", 0.4, "bullet"],
      ["2027-01-20", "shanahan", "o_Z", 1.4, "bullet"],
      ["2026-12-30", "shanahan", "o_Z", 0, "bullet"],
      ["2027-02-01", "mcvay", "o_Z", 0.2, "bullet"],
      ["2027-01-23", "reid", "o_Z", 0.6, "touch"],
      ["2027-01-19", "mccarthy", "o_Y", 0.2, "bullet"],
    ],
  },
};

// The first of a pin and its spares that still holds, or the pin itself.
function holding(pin, { holds, spares }) {
  const first = taped(pin);
  if (holds(first)) return { pin, P: first };
  for (const q of spares) {
    const P = taped(q);
    if (holds(P)) return { pin: q, P };
  }
  return { pin, P: first };
}

// watchScore is read as it stands, so it is settled when first read.
{
  const pin = PINS.watchScore;
  let now;
  Object.defineProperty(PINS, "watchScore", { enumerable: true, get: () => (now ||= holding(pin, SPARES.watchScore).pin) });
}

// The snap of a pin, taped as played() in qb-camera-plays.js tapes one.
export function pinned(pin) {
  const name = Object.keys(SPARES).find((k) => k !== "watchScore" && PINS[k] === pin);
  return name ? holding(pin, SPARES[name]).P : taped(pin);
}

function taped([date, book, move, at, type = "bullet"]) {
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
