// Hands the picture the whole recording behind a tape, so that what eases
// a player off his spot can be worked out from the tape's own time
// (qb/js/gameday/replay-jumps-mesh.js). A tape without it eases as before.
import { createStateOverlay, replayViewState } from "../view.js";

const kept = new WeakMap();

// Marks `tape` (flow.tape or flow.loopTape) with the finished play `s` and
// its recorded `frames`. Returns the same tape.
export function withRecording(tape, s, frames) {
  if (!tape || !s || !frames || !frames.length) return tape;
  let rec = kept.get(s);
  if (!rec || rec.frames !== frames) {
    const overlay = createStateOverlay();
    rec = {
      state: s,
      frames,
      // The play as the picture is given it at another moment of the tape.
      // `st` is `s`, or a copy of it with players moved to that moment.
      view: (st, at) => replayViewState(st, at, overlay),
    };
    kept.set(s, rec);
  }
  tape.recording = rec;
  return tape;
}
