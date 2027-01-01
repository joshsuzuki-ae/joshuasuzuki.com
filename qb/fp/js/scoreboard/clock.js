// The game clock as it is shown while a play runs. The series takes a
// play's whole time off at once, after the whistle, and that time is two
// seconds more than the play was seen for. Here the shown clock takes
// those two seconds in early on and then runs at the play's own pace, so
// it arrives where the series will put it. (A play on the measured clock
// has less added, and the shown clock leads it by that much less.)
import { playDuration, playPad, runoff, spike, kneel, SPIKE_SET_TIME } from "../../../js/sim/series.js";

// The series rounds to the nearest second, so staying half a second short
// of what it adds keeps the shown clock from ever running past the real one.
const RAMP = 1.5; // seconds of play over which the lead is taken in

const clamp01 = (v) => Math.max(0, Math.min(1, v));

// Seconds shown off the clock `t` seconds into a play.
export function liveCost(t, snap = null) {
  const at = Math.max(0, t || 0);
  return at + (playPad(snap) - 0.5) * clamp01(at / RAMP);
}

// What the series will take off for a play that ended at `t`.
export const finalCost = (t, snap = null) => playDuration(t ?? 5, snap);

// Seconds a spike or a kneel will take off the clock, worked out on a copy
// of the series the way situations-flow.js does it.
export function sitSnapCost(kind, series, atLine) {
  if (!series || series.untimedDown) return 0;
  const c = { ...series, plays: [], deadBallTimeout: { ...series.deadBallTimeout } };
  if (kind === "spike") spike(c, { getSet: atLine ? 0 : SPIKE_SET_TIME });
  else {
    if (c.running && c.playClock > 2) {
      const pre = runoff(c, Math.max(0, c.playClock - 2));
      if (pre === "twoMinute" || c.over) return c.quarter === series.quarter ? series.clock - c.clock : series.clock;
    }
    kneel(c);
  }
  return c.quarter === series.quarter ? Math.max(0, series.clock - c.clock) : series.clock;
}

// One play's clock. `read(app, s)` gives the seconds to show off the
// series' clock, or null when the series' own clock is right.
export function createLiveClock() {
  let play = null, shown = 0, endT = null, from = 0, ss = null, ssCost = 0;

  function read(app, s) {
    const game = app.game;
    if (app.sitSnap) {
      if (ss !== app.sitSnap) {
        ss = app.sitSnap;
        ssCost = sitSnapCost(ss.kind, game && game.sitGame && game.sitGame.series, !!s && s.phase === "presnap");
      }
      if (!(ssCost > 0)) return null;
      // Long runoffs start at once; the last second comes off by the whistle.
      const start = ssCost > 4 ? 0 : 0.18;
      return ssCost * clamp01((ss.t - start) / (0.74 - start));
    }
    if (!s || s.phase === "presnap" || app.appliedFor === s || app.lastEntry || app.replay || app.loopReplay || app.sideline) return null;
    if (app.scenario && app.scenario.isTwoPt) return null;
    if (s.phase === "dead" && !s.incompleteTail && (!s.result || s.result.kind === "delay")) return null;
    if (play !== s) { play = s; shown = 0; endT = null; from = 0; }

    const tail = s.incompleteTail && Number.isFinite(s.incompleteTail.missT) ? s.incompleteTail : null;
    // A handoff's result is in before its run is played out.
    const run = !tail && !!s.run && !!s.result && s.result.kind === "run";
    const t = Math.max(0, s.t || 0);
    let now;
    if (!tail && !run && s.phase !== "dead") now = liveCost(t, s);
    else {
      if (endT === null) {
        endT = tail ? tail.missT : run && app.runFilm ? s.yacStart : t;
        from = Math.max(shown, liveCost(endT, s));
      }
      const to = Math.max(from, finalCost(endT, s));
      const pp = app.postPlay && app.postPlay.state === s ? app.postPlay : null;
      const gw = app.gradeWait && app.gradeWait.state === s ? app.gradeWait : null;
      let k;
      if (tail) k = clamp01((t - endT) / Math.max(0.2, Math.min(0.8, tail.duration || 0.5)));
      else if (run) {
        const yards = Math.abs(s.run.yards ?? s.result.yards ?? 0);
        k = app.runFilm ? clamp01((t - endT) / Math.max(0.8, Math.min(5, 0.6 + yards / 6))) : 1;
      } else if (pp) k = clamp01(pp.elapsed / Math.max(0.15, pp.whistleAt || 0.3));
      else if (gw) k = clamp01(gw.waited / 0.5);
      else k = 0;
      now = from + (to - from) * k;
    }
    shown = Math.max(shown, now);
    return shown;
  }
  return { read };
}
