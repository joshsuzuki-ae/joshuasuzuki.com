// Scores, turnovers and other moments on the stadium's board.
//
// `show(board, app)` is asked on every frame drawn, with the board the feed
// built (content.js). It returns that board or one of its own, made with
// liveBoard(), whose `live.event` the painter in
// js/gameday/scoreboard-event.js draws. `event.key` must change whenever
// what is drawn does, and the same object should come back while it doesn't.
import { liveBoard } from "../../../js/gameday/scoreboard.js";
import { eventOf, recapEvent } from "./events-model.js";

// The intro: this many steps, each this long, then the board holds still.
export const INTRO_STEPS = 10;
export const STEP_MS = 90;

const wallClock = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

function lessMotion() {
  const q = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
  return () => !!(q && q.matches);
}

// `now` and `still` stand in for the clock and the reduced-motion setting.
export function createEvents({ now = wallClock, still = null } = {}) {
  let calm = still;
  let from = null, of = null, event = null, out = null, step = INTRO_STEPS, began = 0;
  // The moments already played in this drive, so none opens twice.
  let drive = null;
  const played = new Set();

  const frame = (i) => {
    step = i;
    const e = i >= INTRO_STEPS ? event : { ...event, t: (i + 1) / (INTRO_STEPS + 1), key: `${event.key}@${i}` };
    out = liveBoard({ ...from.live, event: e });
    return out;
  };
  const due = () => Math.min(INTRO_STEPS, Math.max(step, Math.floor((now() - began) / STEP_MS)));

  // The step an intro opens on. After a play the cut to the replay can come
  // soon, so the intro is cut short to settle before it.
  const opening = (app) => {
    const pp = app.postPlay;
    if (!pp || !Number.isFinite(pp.replayAt) || !Number.isFinite(pp.elapsed)) return 0;
    const left = pp.blocked && !pp.holdForBanner ? 150 : (pp.replayAt - pp.elapsed) * 1000;
    const steps = Math.floor((left * 0.7) / STEP_MS);
    return steps >= INTRO_STEPS ? 0 : steps < 3 ? INTRO_STEPS : INTRO_STEPS - steps;
  };

  function begin(board, app) {
    const game = app.game, g = game.sitGame, was = event;
    from = board;
    event = board.live.news ? eventOf(game, board.live.teams) : recapEvent(game, app.sideline, board.live.teams);
    if (!event) { out = board; step = INTRO_STEPS; return out; }
    // After the final whistle there is no series: that ends the same drive.
    if (game !== of || (g.series && g.series !== drive)) { of = game; drive = g.series || null; played.clear(); }
    const again = played.has(event.kind);
    played.add(event.kind);
    // The same moment on a rebuilt board carries on where it was.
    if (again && was && was.kind === event.kind && step < INTRO_STEPS) return frame(due());
    if (!calm) calm = lessMotion();
    // A teach tape or a paused picture opens on the settled frame.
    if (again || app.replay || app.paused || calm()) return frame(INTRO_STEPS);
    const i = opening(app);
    if (i >= INTRO_STEPS) return frame(INTRO_STEPS);
    began = now() - i * STEP_MS;
    return frame(i);
  }

  return {
    show(board, app) {
      if (board !== from) {
        const game = app && app.game;
        if (!board || !board.live || !game || !(board.live.news || (game.recap && app.sideline)) || game.mode !== "situation" || !game.sitGame) {
          from = board; event = null; out = board; step = INTRO_STEPS;
          return board;
        }
        return begin(board, app);
      }
      if (step >= INTRO_STEPS) return out;
      const i = due();
      return i > step ? frame(i) : out;
    },
    // The board of a sideline view or a menu preview, as it is made. A
    // sideline view's board is dressed in `show`; a preview's stays plain.
    said: (board, game, sub) => board,
  };
}
