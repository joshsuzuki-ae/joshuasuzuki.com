// Keeps frames that were thinned on purpose from the quality governors.
// A gap between two frames of which only one was drawn says little about
// whether the device holds 60, so the governors hear only full-rate frames.

export const GUARD = Object.freeze({
  enough: 1900, // ms of a play the new renderer's pacer hears before its replay may be thinned
  late: 1.45, // a gap this many times the frame interval is late
  lates: 4, // late drawn frames close together suspend thinning
  rest: 4000, // ms thinning stays off then, doubling each time
  most: 60000,
});

// `governor` is perf.js's or picture-next.js's. `isNew()` says whether the
// new renderer draws. Wraps governor.tick and governor.rest in place.
export function guardGovernor(governor, isNew = () => false) {
  const tick = governor.tick.bind(governor);
  const rest = governor.rest ? governor.rest.bind(governor) : null;
  let quiet = false; // the gap now offered follows a thinned or woken frame
  let heard = 0, open = null;

  const today = () => (governor.today ? governor.today : governor);
  const next = () => (governor.next && isNew() ? governor.next : null);

  governor.tick = (ms, live, snap) => {
    const n = next();
    if (n) {
      if (live && snap !== open) { open = snap; heard = 0; }
      else if (!live && open && !(snap === open && snap.phase === "dead")) { open = null; heard = 0; }
    }
    if (quiet) {
      // The new renderer's pacer only closes a play on a frame outside
      // one, whatever its length.
      if (n) return live ? false : tick(ms, live, snap);
      // Today's governor gathers a little patience from easy frames, as it
      // does between plays, while nothing is wrong.
      const g = today();
      if (live && g.enabled && !g.trying && !(g.slowFor > 0) && g.level > 0 && ms > 0 && ms < 18) return tick(ms, false, snap);
      return false;
    }
    if (n && live) heard += ms;
    return tick(ms, live, snap);
  };
  if (rest) governor.rest = (ms, game) => (quiet ? rest(0, game) : rest(ms, game));

  return {
    // Whether the gap about to be offered is one to keep back.
    hush(on) { quiet = !!on; },
    // Whether the governor needs full-rate frames now. `live`: the frames
    // count as play to it.
    needs(live) {
      if (!governor.enabled) return false;
      const n = next();
      if (n) return !!live && !n.spent && heard < GUARD.enough;
      const g = today();
      return !!g.trying || g.slowFor > 0;
    },
  };
}

// Watches whether thinned drawing keeps time. When drawn frames run late
// even thinned, thinning rests so the governors can judge full-rate frames.
export function createOverrun() {
  let late = 0, off = 0, wait = GUARD.rest, calm = 0;
  return {
    get off() { return off > 0; },
    // `gap` ms since the last frame, `frame` the interval aimed at, `drew`
    // whether that last frame was drawn while thinned.
    see(gap, frame, drew) {
      if (!(gap > 0) || gap > 1000) return;
      if (off > 0) { off -= gap; return; }
      if (!drew) return;
      if (gap > frame * GUARD.late) late += 1;
      else {
        late = Math.max(0, late - 0.25);
        if ((calm += gap) > 30000) { wait = GUARD.rest; calm = 0; }
      }
      if (late >= GUARD.lates) {
        late = 0; calm = 0;
        off = wait;
        wait = Math.min(GUARD.most, wait * 2);
      }
    },
  };
}
