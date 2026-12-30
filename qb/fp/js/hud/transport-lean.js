// How often a running replay's timeline is brought up to date under the
// lighter weight. Every change to it costs the browser a share of a frame,
// so the bar moves in steps, the clock counts in coarser ones and the
// unseen range input waits until someone reaches for it. Paused, dragged
// or scrubbed, all three are exact.

export const LEAN = Object.freeze({
  bar: 10, // moves of the bar in a second of real time
  clock: 0.5, // s of real time between readings of the clock
  range: 1000, // ms between updates of the unseen range input
});

// `host.weight` is the shared switch; without one nothing is thinned.
export const thins = (host) => () => !!(host.weight && host.weight.lean);

// The tenth of a second the clock shows at `t` while running at `rate`.
export function leanTenth(t, dur, rate) {
  const want = LEAN.clock * rate * 10;
  const step = want >= 8 ? 10 : want >= 4 ? 5 : want >= 1.5 ? 2 : 1;
  const n = Math.round(Math.min(dur, Math.max(0, t)) * 10);
  return n - (n % step);
}

// Which step of the bar `t` falls in.
export const leanStep = (t, rate) => Math.floor((t / rate) * LEAN.bar);
