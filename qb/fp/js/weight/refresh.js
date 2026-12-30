// Learns how often the screen refreshes and how many refreshes each frame
// of the game spans, so that a fast screen shows about 60 evenly spaced
// frames a second. No DOM here.

export const REFRESH = Object.freeze({
  window: 60, // gaps kept
  every: 12, // gaps between estimates
  least: 16, // gaps before the first estimate
  longest: 17.6, // ms: the longest interval a capped frame may span (about 57 fps)
  calm: 37, // ms: the longest interval a calmer moment's frame may span (27 fps)
  slow: 53, // ms: the same where almost nothing moves (19 fps). Under the 60 ms past which animation forgets its easing
  free: 2.5, // ms: gaps shorter than this come from no screen (an uncapped test browser)
  slower: 4, // steady estimates in a row before a slower screen is believed
});

// Refreshes per frame: the most that keep frames at about 60 a second.
// 120 Hz gives 60, 144 Hz 72, 240 Hz 60. Screens under about 114 Hz keep
// every refresh, since halving them would fall well under 60.
export function capDivisor(ms) {
  if (!(ms >= REFRESH.free)) return 1;
  return Math.max(1, Math.floor(REFRESH.longest / ms + 1e-6));
}

// Frames per drawn frame in a calm moment, for frames `ms` apart.
export function calmDivisor(ms) {
  if (!(ms > 0)) return 1;
  return Math.max(1, Math.min(4, Math.floor(REFRESH.calm / ms + 1e-6)));
}

// Frames per drawn frame where almost nothing moves: every third at 60,
// 120 and 240 Hz (20 fps), and at 144 Hz (24 fps).
export function slowDivisor(ms) {
  if (!(ms > 0)) return 1;
  return Math.max(calmDivisor(ms), Math.min(6, Math.floor(REFRESH.slow / ms + 1e-6)));
}

export function createRefresh() {
  const gaps = [];
  let since = 0, slower = 0;
  const r = {
    ms: 0, // the screen's interval, 0 until known
    divisor: 1,
    // The interval between the game's frames.
    get frame() { return r.ms ? r.ms * r.divisor : 1000 / 60; },
    get free() { return r.ms > 0 && r.ms < REFRESH.free; },
    add(gap) {
      if (!(gap > 0) || gap > 100) return;
      gaps.push(gap);
      if (gaps.length > REFRESH.window) gaps.shift();
      if (++since < REFRESH.every || gaps.length < REFRESH.least) return;
      since = 0;
      learn();
    },
    // After a pause in the frames the screen may be another.
    forget() { gaps.length = 0; since = 0; },
  };

  function learn() {
    const sorted = gaps.slice().sort((a, b) => a - b);
    const n = sorted.length;
    // Frames that run long only lengthen gaps, so the short end tells.
    const lo = sorted[Math.floor(n * 0.2)];
    let sum = 0, k = 0;
    for (const g of sorted) if (Math.abs(g - lo) <= Math.max(1.2, lo * 0.2)) { sum += g; k++; }
    if (k < n * 0.3) return;
    const est = sum / k;
    if (r.ms && Math.abs(est - r.ms) <= r.ms * 0.08) {
      slower = 0;
      if (k >= n * 0.6) take(r.ms * 0.7 + est * 0.3);
      return;
    }
    if (!r.ms || est < r.ms) {
      if (k >= n * 0.4 || !r.ms) take(est);
      return;
    }
    // Slower: another screen, or frames that all run long. Either way
    // waiting longer does no harm, but be slow to believe it.
    if (k >= n * 0.9 && n >= REFRESH.window) {
      if (++slower >= REFRESH.slower) take(est);
    } else slower = 0;
  }
  function take(ms) {
    r.ms = ms;
    r.divisor = capDivisor(ms);
    slower = 0;
  }
  return r;
}

// Decides which animation frames run the game.
export function createCap(refresh = createRefresh()) {
  let seen = null, ran = null;
  return {
    refresh,
    // `now`: an animation frame's stamp in ms. True when the game runs on it.
    due(now) {
      if (seen !== null) refresh.add(now - seen);
      seen = now;
      const d = refresh.divisor;
      if (d > 1 && ran !== null && now >= ran && now - ran < (d - 0.5) * refresh.ms) return false;
      ran = now;
      return true;
    },
    // The next frame runs whenever it comes.
    reset() { seen = ran = null; },
  };
}
