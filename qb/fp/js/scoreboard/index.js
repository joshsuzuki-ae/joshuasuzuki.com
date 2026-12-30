// First Person's scoreboard: the score bug and play clock at the top, the
// live clock, what the stadium's screens show, and the sideline view's layout.
import { createLiveClock } from "./clock.js";
import { clockCell } from "./clock-cell.js";
import { createBoardFeed, saidBoard } from "./content.js";
import { patch, clockParts, dress, splitClock, createScoreWatch, liftScore, showPlayClock, createWatch, createFitter } from "./hud.js";
import { createSidelinePlacer } from "./sideline.js";
import { cardParts } from "./card.js";
import { createEvents } from "./events.js";
import { stateParts, stateShown, stateTick, stateWatched } from "./states.js";
import { createMomentStrip, stripWatched } from "../daily-moment/strip.js";

export function createScoreboard({ app, stage, bar, bug, clock, banner, card, refit, tick }) {
  const live = createLiveClock(), feed = createBoardFeed(), watch = createWatch((a) => [...stateWatched(a), ...stripWatched(a)]), scored = createScoreWatch(), events = createEvents();
  const fit = createFitter({ bar, bug, clock });
  const strip = createMomentStrip({ app, stage, bar, bug });
  const placer = createSidelinePlacer({ stage, banner, card });
  const sit = () => !!(app.game && app.game.mode === "situation");
  const elapsed = (s = app.state) => (sit() ? live.read(app, s) : null);
  let ticked = null;
  // The HUD's clock turns over in the same frame as the stadium's.
  const sync = (e) => {
    const ser = app.game && app.game.sitGame && app.game.sitGame.series;
    const sec = ser ? Math.ceil((e === null ? ser.clock : Math.max(0, ser.clock - e)) - 1e-9) : null;
    if (sec !== ticked) { ticked = sec; if (tick) { tick(); splitClock(bug.querySelector("[data-sit-clock]")); stateTick(bug, app); } }
  };
  const again = () => { fit(true); strip.fit(); if (refit) refit(); };
  if (typeof window !== "undefined") {
    window.addEventListener("resize", () => requestAnimationFrame(again));
    // The figures' own face, asked for before the first snap needs it.
    if (document.fonts && document.fonts.load) Promise.all([...[700, 800].map((w) => document.fonts.load(`${w} 16px "Scoreboard Figures"`, "0")), document.fonts.load('600 16px "Barlow"')]).then(again, () => {});
  }
  return {
    elapsed,
    // Puts `parts` in the score bug. `settle` brings them up to date first.
    show(parts, settle) {
      parts = stateParts(dress(parts, app.game, app.theme), app);
      if (settle) settle({ querySelector: (q) => parts.find((p) => p.matches(q)) || null });
      splitClock(parts.find((p) => p.hasAttribute("data-sit-clock")));
      patch(bug, parts);
      for (const i of scored(app.game)) liftScore(bug.children[i]);
      stateShown(bug, app);
      watch.seen(app);
      strip.show();
      if (!app.sideline) placer.clear();
      else if (placer.shown) placer.shown(app);
    },
    showClock(parts) {
      parts = clockParts(parts, app);
      for (const p of parts) if (p.hasAttribute("data-playclock")) showPlayClock(p, app.state, sit());
      patch(clock, parts);
      return parts.length;
    },
    clockCell: () => clockCell(bug),
    tickClock() {
      if (sit()) { splitClock(bug.querySelector("[data-sit-clock]")); stateTick(bug, app); }
      const el = clock.querySelector("[data-playclock]");
      if (el && app.state.phase === "presnap") showPlayClock(el, app.state, sit());
    },
    fit,
    stale: () => watch.stale(app),
    board() {
      const e = elapsed();
      sync(e);
      return events.show(feed(app, e), app);
    },
    said: (game, sub) => events.said(saidBoard(game, app.theme, sub), game, sub),
    // The board of the sideline view, or `other` when the view has none.
    sideline: (other) => (app.sideline && app.sideline.board ? events.show(app.sideline.board, app) : other()),
    card: (view) => cardParts(view, app),
    place: (picture, clearOf, z) => placer.place(app.sideline, picture, clearOf, z),
  };
}
