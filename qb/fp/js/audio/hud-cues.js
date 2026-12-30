// Sounds for what happens on the display over play.

// A cue asked for with an `fp-audio-cue` event while no menu is open. Return
// the name to play, or null for silence. `ev` is the event; `game` is what
// main.js lends, or null.
export function hudCue(name, ev, game) {
  return name;
}

// inner: the interface's own player (ui.js): play(name, opts), auto(name, rank), recent.
// api: the public fpAudio.
// transition(name, opts): one of the game's own transitions.
// stage(): the recorded stage, or null. log(cue, detail).
// doc: the page, or null in an offline render.
export function createHudCues({ game, inner, api = null, transition, stage = () => null, log = () => {}, doc = null }) {
  const seen = { choice: false, lob: false, replay: false, drawer: false, scrub: null };
  return {
    // Each frame, after the game has moved.
    tick(dt) {
      const { app, flow } = game;
      const s = app.state;
      const choice = !!s && s.phase === "live" && app.pocket.mode === "choose";
      if (choice && !seen.choice && !app.pocket.slow) inner.play("open");
      seen.choice = choice;
      const lob = !!game.lobArmed();
      if (lob && !seen.lob) inner.play("arm");
      seen.lob = lob;
      const drawer = !!(app.drawer || app.menu);
      if (drawer !== seen.drawer && s && s.phase === "presnap" && !app.paused) inner.auto(drawer ? "open" : "close", 0);
      seen.drawer = drawer;
      const lp = app.loopReplay;
      const tape = lp && flow.loopTape;
      const replay = !!(tape || app.replay);
      if (replay && !seen.replay) transition("replay.in");
      seen.replay = replay;
      if (tape && lp.paused) {
        if (seen.scrub !== null && Math.abs(tape.t - seen.scrub) > 0.01) inner.auto("scrub", 0);
        seen.scrub = tape.t;
      } else seen.scrub = null;
    },
  };
}
