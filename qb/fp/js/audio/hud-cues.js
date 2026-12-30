// Sounds for what happens on the display over play.
import { turnBook } from "./interface-turns.js";

// A cue asked for with an `fp-audio-cue` event while no menu is open. Return
// the name to play, or null for silence. `ev` is the event; `game` is what
// main.js lends, or null.
export function hudCue(name, ev, game) {
  const tape = game && game.app && game.app.replay;
  // The teach tape's speed switch answers as the replay's does.
  if (name === "adjust" && tape && typeof tape.speed === "number") return tape.speed < 1 ? "toggleOn" : "toggleOff";
  return name;
}

// Of several cues one press asked for, the one that says what happened.
export function oneHudCue(asked) {
  if (asked.length < 2) return asked[0] || null;
  if (asked.includes("error")) return "error";
  if (asked.includes("close")) {
    // One panel giving way to another, or a pick that puts its panel away.
    if (asked.includes("open")) return "open";
    if (asked.includes("select")) return "select";
  }
  return asked[asked.length - 1];
}

// The one cue for a turn's asks over play. `menu` is the snap whose audible
// menu was up.
export function settleHud(asked, menu, app) {
  const name = oneHudCue(asked);
  const s = app && app.state;
  // An audible picked by its number closes the menu as a clicked one does.
  if (name === "close" && menu && s === menu && s.audibled) return "select";
  return name;
}

// inner: the interface's own player (ui.js): play(name, opts), auto(name, rank), recent.
// api: the public fpAudio.
// transition(name, opts): one of the game's own transitions.
// stage(): the recorded stage, or null. log(cue, detail).
// doc: the page, or null in an offline render.
export function createHudCues({ game, inner, api = null, transition, stage = () => null, log = () => {}, doc = null }) {
  const seen = { choice: false, lob: false, replay: false, drawer: false, scrub: null };
  const book = turnBook(inner);
  const was = { s: null, dead: false, held: true, drawer: false, card: 0, cam: null, tape: null, loop: null, stage: 0, game: null, tempo: false, regime: null };
  let card = null;
  let menu = null;
  const noteMenu = () => {
    const { app } = game;
    menu = app.menu && app.state && !app.state.audibled ? app.state : null;
  };
  const watching = !!doc && !!game && !!game.app;
  if (watching) {
    book.hud = (asked) => {
      const name = settleHud(asked, menu, game.app);
      noteMenu();
      return name;
    };
  }

  const covered = () => !!game.app.paused || !!(game.covered && game.covered());

  // What the player did with a key or a button that sent no cue of its own.
  function watch(s, drawer, replaying) {
    const { app, view } = game;
    const held = covered();
    const same = !!s && s === was.s && !held && !was.held;
    const dead = !!s && s.phase === "dead";
    let guess = null;

    // 0 away, 1 up, 2 drawn large.
    let shown = 0;
    if (s && s.phase === "presnap") {
      if (!card || card.isConnected === false) card = doc.querySelector("[data-play]");
      if (card && !card.hidden) shown = card.classList.contains("wide") ? 2 : 1;
      if (same && !drawer && !was.drawer && shown !== was.card) guess = shown > was.card ? "open" : "close";
    }

    // The game moves the camera itself between snaps and in and out of replays.
    const cam = view ? view.mode : null;
    const rp = app.replay || null;
    const lp = app.loopReplay || null;
    const where = (app.postPlay ? 1 : 0) | (app.runFilm ? 2 : 0) | (app.sitSnap ? 4 : 0) | (app.sideline ? 8 : 0);
    if (same && dead === was.dead) {
      // (From no replay at all, the replay's own entrance answers.)
      if (rp && !was.tape) guess = replaying ? "select" : null;
      else if (!rp && was.tape) {
        // A tape that ran out stands past its last frame.
        const n = app.frames ? app.frames.length : 0;
        if (was.tape.i < n && !app.sideline && !app.sitSnap) guess = "close";
      } else if (cam && was.cam && cam !== was.cam && rp === was.tape && lp === was.loop && where === was.stage && !app.sideline) guess = "tab";
    }

    const g = app.game || null;
    const tempo = !!g && !!g.tempo;
    const regime = g ? g.tempoRegime : null;
    if (same && g && g === was.game && g.mode === "situation" && tempo !== was.tempo && regime === was.regime) guess = tempo ? "toggleOn" : "toggleOff";

    was.s = s || null;
    was.dead = dead;
    was.held = held;
    was.drawer = drawer;
    noteMenu();
    was.card = shown;
    was.cam = cam;
    was.tape = rp;
    was.loop = lp;
    was.stage = where;
    was.game = g;
    was.tempo = tempo;
    was.regime = regime;
    return guess;
  }

  return {
    // Each frame, after the game has moved.
    tick(dt) {
      const { app, flow } = game;
      const s = app.state;
      // However long the frame took, a press that spoke for itself is not guessed again.
      const spoke = book.since.some((c) => c !== "notify" && c !== "error");
      book.since.length = 0;
      const guess = (name) => {
        if (!spoke) inner.auto(name, 0);
      };
      const choice = !!s && s.phase === "live" && app.pocket.mode === "choose";
      if (choice && !seen.choice && !app.pocket.slow) inner.play("open");
      seen.choice = choice;
      const lob = !!game.lobArmed();
      if (lob && !seen.lob) inner.play("arm");
      seen.lob = lob;
      const drawer = !!(app.drawer || app.menu);
      if (drawer !== seen.drawer && s && s.phase === "presnap" && !app.paused) guess(drawer ? "open" : "close");
      seen.drawer = drawer;
      const lp = app.loopReplay;
      const tape = lp && flow.loopTape;
      const replay = !!(tape || app.replay);
      if (replay && !seen.replay) transition("replay.in");
      if (watching) {
        const more = watch(s, drawer, seen.replay);
        if (more) guess(more);
      }
      seen.replay = replay;
      if (tape && lp.paused) {
        if (seen.scrub !== null && Math.abs(tape.t - seen.scrub) > 0.01) guess("scrub");
        seen.scrub = tape.t;
      } else seen.scrub = null;
    },
  };
}
