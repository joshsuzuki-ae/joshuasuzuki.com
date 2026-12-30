// First Person's scoreboard: the score bug and play clock at the top, the
// live clock, what the stadium's screens show, and the sideline view's layout.
import { createLiveClock } from "./clock.js";
import { createBoardFeed, saidBoard } from "./content.js";
import { patch, dress, showPlayClock, createWatch, createFitter } from "./hud.js";
import { createSidelinePlacer } from "./sideline.js";

export function createScoreboard({ app, stage, bar, bug, clock, banner, card, refit, tick }) {
  const live = createLiveClock(), feed = createBoardFeed(), watch = createWatch();
  const fit = createFitter({ bar, bug, clock });
  const placer = createSidelinePlacer({ stage, banner, card });
  const sit = () => !!(app.game && app.game.mode === "situation");
  const elapsed = (s = app.state) => (sit() ? live.read(app, s) : null);
  let ticked = null;
  // The HUD's clock turns over in the same frame as the stadium's.
  const sync = (e) => {
    const ser = app.game && app.game.sitGame && app.game.sitGame.series;
    const sec = ser ? Math.ceil((e === null ? ser.clock : Math.max(0, ser.clock - e)) - 1e-9) : null;
    if (sec !== ticked) { ticked = sec; if (tick) tick(); }
  };
  const again = () => { fit(true); if (refit) refit(); };
  if (typeof window !== "undefined") {
    window.addEventListener("resize", () => requestAnimationFrame(again));
    // The figures' own face, asked for before the first snap needs it.
    if (document.fonts && document.fonts.load) Promise.all([700, 800].map((w) => document.fonts.load(`${w} 16px "Scoreboard Figures"`, "0"))).then(again, () => {});
  }
  return {
    elapsed,
    // Puts `parts` in the score bug. `settle` brings them up to date first.
    show(parts, settle) {
      dress(parts, app.game);
      if (settle) settle({ querySelector: (q) => parts.find((p) => p.matches(q)) || null });
      patch(bug, parts);
      watch.seen(app);
      if (!app.sideline) placer.clear();
    },
    showClock(parts) {
      for (const p of parts) if (p.hasAttribute("data-playclock")) showPlayClock(p, app.state, sit());
      patch(clock, parts);
    },
    tickClock() {
      const el = clock.querySelector("[data-playclock]");
      if (el && app.state.phase === "presnap") showPlayClock(el, app.state, sit());
    },
    fit,
    stale: () => watch.stale(app),
    board() {
      const e = elapsed();
      sync(e);
      return feed(app, e);
    },
    said: (game, sub) => saidBoard(game, app.theme, sub),
    place: (picture, clearOf, z) => placer.place(app.sideline, picture, clearOf, z),
  };
}
