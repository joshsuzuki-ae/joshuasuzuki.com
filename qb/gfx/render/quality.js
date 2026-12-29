// Steps quality down between snaps when live play cannot hold 60 fps.
// Feed it raw frame gaps. It never climbs back, so the picture does not
// swing within a visit. Two slow snaps in a row are needed, so one bad
// stretch changes nothing.
export function createStepDown(lowest = 2) {
  let level = 0, n = 0, sum = 0, i = 0, strikes = 0;
  return {
    get level() { return level; },
    frame(ms) {
      // Skip the opening frames and gaps from a hidden tab or a stall.
      if (++i <= 10 || ms > 250) return;
      n++; sum += ms;
    },
    // Call between snaps. True when the level changed.
    settle() {
      const fps = n >= 90 ? (n * 1000) / sum : null;
      n = sum = i = 0;
      if (fps === null || level >= lowest) return false;
      strikes = fps < 56 ? strikes + 1 : 0;
      if (strikes < 2) return false;
      strikes = 0; level++;
      return true;
    },
  };
}
