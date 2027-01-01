import { rhythmTime } from "../app/play-moment.js";
import { heldForRide } from "../sim/read-ladder.js";

// The rhythm bar's geometry, in shares of the bar (0 to 1): each beat's band
// from the snap's own rhythm window (state.knobs: the book's, 0.15 s either
// side in McCarthy's), the window the card and the no-pick rule read, and
// where "late" starts. The bar spans the drop to 1.3 s past its last beat.
export function rhythmBar(s) {
  const span = s.lastBeat + 1.3;
  const w = s.knobs.rhythmWidth;
  return {
    span,
    bands: s.beats.map((b, i) => ({ left: (b - w) / span, width: (2 * w) / span, at: b / span, label: i === 0 ? "plant" : String(i) })),
    late: (s.lastBeat + w + 0.35) / span,
  };
}

// Where the marker stands: at the press (play-moment.js rhythmTime). A press
// held for the ride on an RPO or a shovel leaves as the on-beat throw does
// and is graded so, and stands on the beat.
export function rhythmMark(s) {
  const t = rhythmTime(s);
  const ti = s.throwInfo;
  const aimed = ti ? !ti.throwaway : !!s.throwQueue || !!(s.tackle && s.tackle.press);
  return aimed && s.beats && heldForRide(s, { idealT: s.beats[0] }, t) ? s.beats[0] : t;
}

// Whether the throw was on a beat.
export function rhythmOnBeat(s) {
  const ti = s.throwInfo;
  if (!ti) return false;
  const t = rhythmMark(s);
  return s.beats.some((b) => Math.abs((s.clock ? t : ti.commandT ?? t) - b) <= s.knobs.rhythmWidth);
}
