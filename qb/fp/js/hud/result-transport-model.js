// The marks and clock of the replay timeline.
import { num, resultOf } from "./result-words.js";
import { isScreenFlag } from "./screen-card-model.js";

// Markers on the replay's timeline: [{ at (0..1), t, label, kind }].
export function timelineMarks(fp, duration, dt, s, entry) {
  if (!fp || !(duration > 0)) return [];
  const r = resultOf(s, entry) || {};
  const out = [];
  const put = (i, label, kind) => {
    if (!num(i)) return;
    const t = Math.min(duration, i * dt);
    out.push({ t, at: t / duration, label, kind });
  };
  put(fp.release, "Throw", "throw");
  if (r.kind === "int") put(fp.arrive, "Pick", "bad");
  else if (isScreenFlag(r) || (r.kind === "complete" && r.declined)) put(fp.arrive, "Flag", "bad");
  else if (fp.caught || r.kind === "complete") put(fp.arrive, "Catch", "good");
  else put(fp.arrive, r.why === "dropped" ? "Drop" : r.why === "broken up" ? "Breakup" : r.why === "tipped" || r.why === "batted at the line" ? "Tip" : r.why === "contested" ? "Breakup" : "Lands", "miss");
  return out;
}

// What the play button offers: "pause" while the tape runs, "play" while it
// stands still, held on the last frame included.
export const transportState = (lt) => (!lt || lt.paused || lt.holding ? "play" : "pause");

export const clockOf = (t, dur) => `${Math.min(dur, Math.max(0, t)).toFixed(1)} / ${dur.toFixed(1)} s`;
