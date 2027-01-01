import { DT, command, step, autoThrowType, keyAtSnap, callsFor } from "../sim/engine.js";
import { GOAL_OPP } from "../sim/field.js";
import { callsChangePlay } from "../sim/oracle.js";
import { keyHasAnswer } from "../sim/key-answer.js";
import { createGame, nextScenario, replayScenario, startSnap, snapSetup, recordSnap, lateClose, gameGrade } from "../sim/game.js";
import { CONCEPTS, PACKAGES, fitPlayName } from "../sim/offense.js";
import { COVERAGES, FAMILY_NAMES, shellLabel } from "../sim/defense.js";
import { passerRating, tierOf } from "../sim/grading.js";
import { KNOBS } from "../sim/knobs.js";
import { rememberAll } from "../sim/vision.js";
import { createRunFilm } from "../sim/run-film.js";
import { PLAYBOOKS, DEFAULT_PLAYBOOK } from "../sim/playbooks.js";
import { killWord } from "../sim/audible-codes.js";
import { dailyPlays } from "../sim/daily-plays.js";
import { createRng } from "../sim/rng.js";
import { EV } from "./game-events.js";
import { dailyRequest } from "./daily-request.js";
import { keyLine, watchKeyDefender } from "./key-line.js";
import { clockPlanFor, callTokens, callScript, scaleScript, scaleRelay, createFlow, advanceFlow, skipCall, finishRecall, replayCall, wordsSaid, relaySaid } from "./call-flow.js";
import { hypot } from "../sim/math.js";
import { tackleOutcome, tackleForce, sackShake } from "./play-moment.js";

// A game's flow from one snap to the next, with no DOM: the Daily's
// lifecycle, the call and relay before the snap, the snap and throw presses,
// the engine's play log as game events, and the frames the teach tape
// replays. Flow state lives on the shared `app` object (state, scenario,
// flow, huddle, frames, replay, lastEntry, ...). Everything on screen goes
// through `ui`:
//
//   refresh()            panels need rebuilding
//   closeMenu()          a long-press or route menu is open
//   loading(text)        the Daily is still being built
//   loaded()             it's built: take the loading screen down
//   gameReady(game)      a game was created, before its first snap
//   summary()            the game is over
//   shareText(game)      a finished Daily's text to share, kept with the day's result
//   snapStarting()       a new down: clear the banner, tape and lower third
//   snapStarted()        the down is set up (camera, panels)
//   bark(text)           a short line on the field
//   banner(text, tone)   the big word after a play
//   shake(amount)        a camera jolt
//   cheer(level)         the crowd
//   lowerThird(entry)    the result strip
//   deferSettle(s, fn)   optional: return true to hold settle() through live tackle/OOB/TD follow-through
//   dots()               the Daily's progress dots and rating
//   replayStarted()      the teach tape is starting
//   tape(beat)           the tape's caption ({ title, text }), or null to hide it
//   radio.call(flow)     show the coordinator's call (flow.script.lines)
//   radio.relay(flow)    show the QB's relay (flow.relay.lines)
//   radio.said(n)        the first n words have been said
//   radio.cut()          the headset went quiet at 15
//   radio.hide()
//
// A game with its own player options passes them to newGame as
// gameOptions: { snapOptions }. Every snap is then keyed under them (the
// Daily's prebuilt keys are the plain game's). It may also pass `firstSnap`:
// the Daily's first snap already keyed under them, exactly as keySlot would
// leave it (a replacement is game.js replaceSnap's, keyed with playerEyes
// off, and marked `replaced`), drawn ahead of time. `clock` replaces the real
// clock and timers for a game that steps frames itself.

// A tape frame per player: x, y, facing, vx, vy, how long he's still on the
// ground (p.down), and the man a screen blocker is on (an index, or -1).
const FRAME_SLOTS = 7;

// The phases a recorded step can be in (the tape starts at the snap).
const TAPE_PHASES = ["live", "air", "yac", "dead"];

// Play-log kinds shown as a bark.
const SHOWN = new Set(["bark", "shift", "kill", "audible", "dummy", "hardCount", "mike", "slide", "reveal", "motion", "scramble", "tuck", "escape", "miss"]);
// The engine's play log, as game events ("hut" is emitted by the snap control).
const ENGINE_EVENTS = { kill: EV.KILL, audible: EV.AUDIBLE, dummy: EV.DUMMY, hardCount: EV.HARD_COUNT, mike: EV.MIKE, reveal: EV.REVEAL, motion: EV.MOTION, shift: EV.SHIFT, snap: EV.SNAP, throw: EV.THROW, hitch: EV.HITCH, scramble: EV.SCRAMBLE, miss: EV.TACKLE_MISS, escape: EV.TACKLE_MISS };

// A play that ends at or past the goal line on a tackle, sideline shove,
// toe-tap, or slide still scores a touchdown and counts yards to the line
// only, leaving the simulation and its answer keys untouched.
export function scoreGoalLine(s) {
  if (!s || s.phase !== "dead" || !s.result) return;
  const r = s.result;
  // The catch a flag took back is told as it would have counted.
  if (r.kind === "penalty" && r.calledBack && !r.calledBack.td && s.los + r.calledBack.yards >= GOAL_OPP - 1e-9) {
    Object.assign(r.calledBack, { td: true, yards: Math.round((GOAL_OPP - s.los) * 10) / 10 });
  }
  if (r.turnover || r.fumble) return;
  if (r.kind !== "complete" && r.kind !== "scramble" && r.kind !== "run") return;
  if (!Number.isFinite(r.yards) || s.los + r.yards < GOAL_OPP - 1e-9) return;
  const toGoal = Math.round((GOAL_OPP - s.los) * 10) / 10;
  r.td = true;
  r.yards = toGoal;
  if (r.kind === "run") {
    if (s.run) s.run.yards = toGoal;
    if (typeof r.note === "string" && r.note.startsWith("Handed off:")) {
      r.note = `Handed off: ${toGoal >= 0 ? `+${toGoal}` : toGoal}.`;
    }
  }
}

// Across the field, where the ball carrier ended a completion, a scramble or
// a sack. Undefined for any other result.
export function carrierX(s) {
  const r = s && s.result;
  if (!r || !s.byId) return undefined;
  const c = r.kind === "complete" ? s.byId[r.catcher] : r.kind === "scramble" || r.kind === "sack" ? s.qb : null;
  return c && Number.isFinite(c.x) ? c.x : undefined;
}

// A snap's play grade as a mark: the dots, the share text, the lower third.
export function mark(play) {
  return tierOf(play);
}

// Huts pressed while a called shift or motion runs wait for it (engine.js
// "hut"): armed once they're enough to snap the ball on the count.
export function snapArmed(s) {
  return !!s.queuedHuts && s.queuedHuts >= s.snapCount - s.huts;
}

// The checkdown is the back, whether or not he's a numbered read.
export function checkdownBack(s) {
  return s.offense.find((p) => (p.pos === "RB" || p.pos === "FB") && p.route && !p.route.block && p.status !== "blocking") || null;
}

// The real clock and timers. A game that steps frames itself (a capture)
// passes its own: { now() in ms, later(fn, ms) -> handle, cancel(handle) }.
const REAL_CLOCK = { now: () => performance.now(), later: (fn, ms) => setTimeout(fn, ms), cancel: (handle) => clearTimeout(handle) };

// The flow's own dice (a cadence line, a recall shuffle, wristband numbers,
// a busted route), one stream a snap seeded from the snap's seed: the same
// for everyone on a Daily, and never the state's dice, which belong to the
// simulation the answer key replays.
const flowStreams = new WeakMap();
export function flowDice(s) {
  if (!flowStreams.has(s)) flowStreams.set(s, createRng(`flow:${s.setup.seed}`));
  return flowStreams.get(s);
}

const conceptLabel = (state, key) => fitPlayName((state && state.book && state.book.conceptNames && state.book.conceptNames[key]) || CONCEPTS[key].name, { formation: state && state.formation });

// Fit the snap's play name to what actually runs on the field. Playbook
// builders may strip a conditional prefix (like "Shift " on gunTrips) before
// createSnap rolls motion, so recover the book's full name when the base name
// matches and let fitPlayName decide from the live snap's formation and motion.
export function snapPlayName(state, scenario) {
  if (!state || !state.concept) return "";
  if (state.killed || state.audibled) return conceptLabel(state, state.concept);
  const motion = state.motionMan ? state.motionType : null;
  const ctx = { formation: state.formation, motion, shift: motion === "shift" };
  if (scenario && scenario.play) {
    const bookId = (state.book && state.book.id) || scenario.book;
    const book = bookId && PLAYBOOKS[bookId];
    const bookPlay = book && book.plays.find((p) => p.concept === state.concept);
    const raw = bookPlay && fitPlayName(bookPlay.name, {}) === fitPlayName(scenario.play.name, {})
      ? bookPlay.name
      : scenario.play.name;
    return fitPlayName(raw, ctx);
  }
  const raw = (state.book && state.book.conceptNames && state.book.conceptNames[state.concept]) || CONCEPTS[state.concept].name;
  return fitPlayName(raw, ctx);
}

// Build the six wristband tiles: the live call named identically to the
// situation card, plus five distinct decoys in the same book's vocabulary
// fitted only to the on-field formation (no uncalled motion or shift words).
// A planned Daily snap takes its decoys from the plays that Daily calls.
export function wristbandRows(s, scenario, dice = flowDice(s)) {
  const realName = snapPlayName(s, scenario);
  const bookId = (s.book && s.book.id) || (scenario && scenario.book);
  const book = bookId && PLAYBOOKS[bookId];
  const plays = book && ((scenario && scenario.moment && dailyPlays(bookId)) || book.plays);
  const rawPool = book
    ? plays.filter((p) => p.concept !== s.concept).map((p) => fitPlayName(p.name, { formation: s.formation }))
    : PACKAGES.filter((p) => p.p1 !== s.concept).map((p) => fitPlayName(CONCEPTS[p.p1].name, { formation: s.formation }));
  const others = [...new Set(rawPool)].filter((name) => name && name !== realName);
  const usedNums = new Set();
  const nextNum = () => {
    let n = dice.int(11, 89);
    while (usedNums.has(n)) n = 11 + ((n - 11 + 1) % 79);
    usedNums.add(n);
    return n;
  };
  const num = nextNum();
  const rows = [{ num, name: realName, real: true }];
  const pool = others.slice();
  while (rows.length < 6 && (pool.length || others.length)) {
    const src = pool.length ? pool : others;
    const idx = dice.int(0, src.length - 1);
    const name = src === pool ? pool.splice(idx, 1)[0] : src[idx];
    rows.push({ num: nextNum(), name });
  }
  rows.sort((a, b) => a.num - b.num);
  return { num, rows, found: false };
}

export function createSnapFlow({ app, events, oracle, prefs, savePrefs, tendencies, dateKey, ui, clock = REAL_CLOCK, shippedFirst = null, sitHooks = null, syncPrefs = null, shippedDaily = null }) {
  // Whole Dailies and their keys drawn ahead of time answer before the oracle does (shipped-daily.js).
  if (shippedDaily) ({ oracle, shippedFirst } = shippedDaily.over(oracle, shippedFirst));
  const dailyCache = new Map();
  // Dailies still being built: their first snap, and the whole five.
  const building = new Map();
  // The wait the loading sheet is up for. Once he has left it, what it was for doesn't start when it lands.
  let waiting = null;
  let acc = 0;

  // Nothing starts under an open sheet: what comes up by itself waits for it to close.
  function whenClear(fn) {
    if (app.paused) clock.later(() => whenClear(fn), 100);
    else fn();
  }

  // ------------------------------------------------------------ the Daily

  function currentBook() {
    return PLAYBOOKS[prefs.playbook] ? prefs.playbook : DEFAULT_PLAYBOOK;
  }

  // Each playbook has its own daily (same five situations for everyone who
  // picked that book today), built off the main thread and cached. Its
  // first snap may also have been shipped for the date (first-snaps.js,
  // `shippedFirst`): the game starts on whichever is ready first, the
  // worker's or the file's; the page never waits on the file. They are the
  // same snap, byte for byte, in every browser, because the simulation does
  // its own math (sim/math.js): on an engine's own hypot, sin and the rest a
  // browser drew a Daily that wasn't Node's. scripts/qb-sim/engines-check.mjs
  // draws both in Chromium, WebKit and Firefox and compares.
  function buildDaily(day, book = currentBook()) {
    const key = `${day}:${book}`;
    if (!building.has(key)) {
      let onFirst;
      const first = new Promise((resolve) => (onFirst = resolve));
      const { knobs, options } = dailyRequest(day, book);
      const full = oracle.daily(knobs, options, { onFirst }).then((d) => {
        dailyCache.set(key, d);
        onFirst(d);
        return d;
      });
      if (shippedFirst) Promise.resolve(shippedFirst(day, book)).then((d) => d && onFirst(d), () => null);
      building.set(key, { first, full });
    }
    return building.get(key).full;
  }

  // On a date with no shipped first snaps, the other books' Dailies are
  // built in turn after his own, while he isn't playing, so picking another
  // book seldom waits. Once a game starts the warm-up stops, so his own
  // book's snaps come first.
  async function warmBooks(day, hasShipped) {
    if (shippedDaily && (await oracle.shippedOn(day))) return;
    if (hasShipped && (await hasShipped(day))) return;
    await buildDaily(day, currentBook());
    for (const book of Object.keys(PLAYBOOKS)) {
      if ((app.game && !app.game.over) || app.sitPickerOpen) return;
      await buildDaily(day, book);
    }
  }

  // A game playing with its own options (gameOptions.snapOptions) keys each
  // snap under them: the Daily's prebuilt keys are the plain game's, so they
  // are set aside (on copies; the cache keeps them).
  function ownKeys(d) {
    return { ...d, scenarios: d.scenarios.map((sc) => ({ ...sc, analysis: null, analysisPromise: null })) };
  }

  // What a game can start on: the whole Daily if it's built, else its first
  // snap, with the rest to come.
  async function startable(day, book) {
    buildDaily(day, book);
    const { first, full } = building.get(`${day}:${book}`);
    const d = await first;
    return dailyCache.get(`${day}:${book}`) || { weather: d.weather, scenarios: d.scenarios.slice(), rest: full };
  }

  // The Daily Five: the same five situations, physics and defenses for
  // everyone who picked the same playbook today. `gameOptions` adds to the
  // game's options (a game's snapOptions, for one).
  async function newGame(opts = {}) {
    app.knobs = KNOBS;
    app.aids = KNOBS.readAids;
    ui.closeMenu();
    const options = { dateKey: opts.dateKey || dateKey, asyncAnalyze: true, terminology: prefs.terminology || "book", playbook: currentBook(), ...(opts.gameOptions || null) };
    app.lastEntry = null;
    let prebuilt = dailyCache.get(`${options.dateKey}:${options.playbook}`);
    if (!prebuilt) {
      ui.loading("Building today's five…");
      const mine = (waiting = {});
      prebuilt = await startable(options.dateKey, options.playbook);
      if (waiting !== mine) return;
    }
    // The game plays on its own list of the Daily's snaps: a down replayed
    // after a delay of game takes its slot there, never in the cached Daily
    // the next game of the day starts from.
    prebuilt = options.snapOptions ? ownKeys(prebuilt) : { ...prebuilt, scenarios: prebuilt.scenarios.slice() };
    // A first snap handed in keyed takes slot 0 and is neither keyed nor
    // replaced again; the rest of the Daily fills in around it (wholeDaily),
    // and a later snap's replacement is drawn against it as against the one
    // keySlot would have put there.
    const handed = options.snapOptions && opts.firstSnap ? { ...opts.firstSnap } : null;
    if (handed) prebuilt.scenarios[0] = handed;
    options.prebuilt = prebuilt;
    app.game = createGame("daily", app.knobs, options);
    if (handed) app.game.keyed = [true];
    ui.gameReady(app.game);
    nextSnap();
  }

  function snapAfter(ready, text) {
    const game = app.game;
    ui.loading(text);
    const mine = (waiting = {});
    ready.then(() => {
      if (waiting !== mine) return;
      ui.loaded();
      if (app.game === game) nextSnap();
    });
  }

  function nextSnap() {
    const game = app.game;
    if (game.over) return ui.summary();
    const rest = game.options.prebuilt && game.options.prebuilt.rest;
    if (!game.scenarios[game.index] && rest) {
      // He got here before the rest of the Daily was built.
      return snapAfter(wholeDaily(game), "Building the next snap…");
    }
    if (game.options.snapOptions && !(game.keyed && game.keyed[game.index])) {
      // Keyed under his options before it's played (and replaced if there's no answer under them).
      return snapAfter(keySlot(game, game.index), "Reading the defense…");
    }
    ui.closeMenu();
    app.scenario = nextScenario(game);
    app.state = startSnap(game, app.scenario);
    if (game.options.snapOptions && game.scenarios[game.index + 1]) keySlot(game, game.index + 1);
    app.plan = clockPlanFor();
    app.state.playClock = app.plan.start;
    app.state.huddleFrozen = false;
    app.keying = null;
    if (!app.scenario.analysis && !game.options.analyze && !game.options.snapOptions) {
      // A down replayed after a delay of game has no key yet: it is made at
      // the line like a key under his calls, and the ball waits for it.
      keyUnderCalls();
    } else if (!app.scenario.analysis) {
      // Off-thread: the answer key is ready long before the play is over.
      // The oracle works the eyes itself (the key is the engine's read).
      // (A call he has made at the line before it lands is keyed with it:
      // keyUnderCalls waits for this key and takes it as the snap's own. The
      // test below is on `callsMade`, so it relies on every call of his
      // reaching keyUnderCalls, which it does through `act`: a call made
      // around the flow would leave the snap with no key in force.)
      const sc = app.scenario;
      const s = app.state;
      sc.analysisPromise = oracle.analyze({ ...snapSetup(game, sc), playerEyes: false }).then((a) => {
        sc.analysis = a;
        if (app.scenario === sc && app.state === s && !app.keying && !s.callsMade.length) s.analysis = keyAtSnap(s, a);
        return a;
      });
    }
    app.huddle = app.plan.huddle;
    app.callTyped = false;
    app.frames = [];
    app.replay = null;
    app.loopReplay = null;
    app.runFilm = null;
    app.afterFilm = null;
    app.eventsSeen = 0;
    app.paused = false;
    app.lastEntry = null;
    app.recorded = false;
    app.routeCache = null;
    setupHuddle(app.plan.huddle);
    ui.snapStarting();
    app.beatIdx = 0;
    app.preStage = null;
    app.mem = new Map();
    // Home or road comes with the day's Daily (see createGame).
    const noise = game.knobs.crowdNoise ?? 0;
    events.emit(EV.DOWN_START, { down: app.scenario.down, togo: app.scenario.togo, los: app.scenario.los, lateClose: lateClose(app.scenario), offenseHome: !game.road, noise, phase: "presnap" });
    startCall(false);
    ui.snapStarted();
    ui.refresh();
  }

  // Start a prepared non-Daily snap (used by Situations mode so every snap
  // shares the exact engine, call radio, teach tape, and oracle worker while
  // keeping Daily Five completely untouched).
  function startPreparedSnap(game, sc, opts = {}) {
    ui.closeMenu();
    app.scenario = sc;
    app.state = startSnap(game, sc);
    if (opts.clockCtx) app.state.clockCtx = opts.clockCtx;
    const huddle = opts.huddle !== undefined ? !!opts.huddle : true;
    const startClock = opts.playClock ?? clockPlanFor().start;
    // The controller charges the huddle's cost up front (situations-flow.js),
    // so the clock holds through the call, relay and recall and the radio
    // is never cut off.
    app.plan = huddle
      ? { ...clockPlanFor(), start: startClock, holdAt: null, lineAt: null, noCut: true }
      : { kind: "hurry", start: startClock, huddle: false, holdAt: 0, lineAt: startClock, jog: 0 };
    app.state.playClock = startClock;
    app.state.huddleFrozen = !!opts.freezeEngineClock;
    app.keying = null;
    if (!sc.analysis && !game.options.analyze && !(app.state.drop && app.state.drop.run)) {
      const s = app.state;
      sc.analysisPromise = oracle.analyze({ ...snapSetup(game, sc), playerEyes: false }).then((a) => {
        sc.analysis = a;
        if (app.scenario === sc && app.state === s && !app.keying && !s.callsMade.length) s.analysis = keyAtSnap(s, a);
        return a;
      });
    }
    app.huddle = huddle;
    app.callTyped = false;
    app.frames = [];
    app.replay = null;
    app.loopReplay = null;
    app.runFilm = null;
    app.afterFilm = null;
    app.eventsSeen = 0;
    app.paused = false;
    app.lastEntry = null;
    app.recorded = false;
    app.routeCache = null;
    setupHuddle(huddle);
    ui.snapStarting();
    app.beatIdx = 0;
    app.preStage = null;
    app.mem = new Map();
    const noise = game.knobs.crowdNoise ?? 0;
    events.emit(EV.DOWN_START, { down: sc.down, togo: sc.togo, los: sc.los, lateClose: lateClose(sc), offenseHome: !game.road, noise, phase: "presnap" });
    startCall(false);
    if (!huddle) onFlow(["atLine"]);
    ui.snapStarted();
    ui.refresh();
  }

  // The game's Daily with its rest filled in, once that's built (a game
  // started on its first snap alone).
  function wholeDaily(game) {
    const rest = game.options.prebuilt && game.options.prebuilt.rest;
    if (!rest) return Promise.resolve();
    return rest.then((d) => {
      if (game.options.snapOptions) d = ownKeys(d);
      for (let i = 0; i < d.scenarios.length; i++) game.scenarios[i] = game.scenarios[i] || d.scenarios[i];
    });
  }

  // A game with its own options keys each snap under them, with the engine
  // working the eyes, and replaces one whose key under them has no answer by
  // the Daily's own tests (key-answer.js keyHasAnswer: worth enough, caught
  // enough, no read beating its first) with the same replacement every such
  // player gets (game.js replaceSnap, which draws until its key passes them).
  // So every key in force passes the one test, as in the main game. A
  // replacement avoids the concepts of the Daily's other snaps, so it waits
  // for all of them: pressed at once or once the Daily is built, it is the
  // same snap.
  function keySlot(game, i) {
    game.keying = game.keying || [];
    if (!game.keying[i]) {
      const options = { ...game.options.snapOptions, playerEyes: false };
      const sc = game.scenarios[i];
      game.keying[i] = oracle
        .analyze({ ...snapSetup(game, sc), playerEyes: false })
        .then((a) => {
          if (keyHasAnswer(a)) sc.analysis = a;
          else return wholeDaily(game).then(() => oracle.replace(game, i, options)).then((rep) => (game.scenarios[i] = { ...rep, replaced: true }));
        })
        .then(() => {
          game.keyed = game.keyed || [];
          game.keyed[i] = true;
        });
    }
    return game.keying[i];
  }

  function finishSnap() {
    app.recorded = true;
    const sc = app.scenario;
    const st = app.state;
    const isRun = !!(st && st.drop && st.drop.run);
    const pending = isRun ? null : st && st.callsAnalysisPromise ? st.callsAnalysisPromise : sc.analysisPromise && !sc.analysis ? sc.analysisPromise : null;
    if (pending) {
      if (ui.playRunBeforeGrade && st && st.result && st.result.kind === "run" && st.run) {
        completeSnap(pending);
        return;
      }
      if (ui.playPostFilmBeforeGrade && ui.createPostFilm) {
        const postFilm = ui.createPostFilm(st, { missTapeT: app.frames.length * DT });
        if (postFilm) {
          completeSnap(pending, postFilm);
          return;
        }
      }
      if (st && st.result && st.result.kind === "run" && st.run) st.runAwaitingFilm = true;
      pending.then(() => app.state === st && completeSnap());
      return;
    }
    completeSnap();
  }

  function completeSnap(pendingAnalysis = null, prebuiltPostFilm = null) {
    // A delay of game in Daily replays the down five yards back instead of
    // using up one of the five snaps (Situations enforces NFL delay rules via
    // situations-flow.js).
    if (app.state.result.kind === "delay" && app.game.mode !== "situation") return replayDown();
    const s = app.state;
    let pendingDone = !pendingAnalysis;
    if (pendingAnalysis) pendingAnalysis.then(() => { pendingDone = true; });
    const snapMeta = {
      t: s.t,
      endX: s.ball && s.ball.x !== undefined ? s.ball.x : s.carrier ? s.carrier.x : undefined,
      // Where the man with the ball was at the whistle (s.ball stays at the catch point).
      carrierX: carrierX(s),
    };
    const keyText = keyLine(s);
    let postFilm = prebuiltPostFilm;
    const settle = () => {
      const record = () => {
        const entry = recordSnap(app.game, app.scenario, s);
        entry.keyLine = keyText;
        // The day's summary names the play as the huddle did.
        entry.concept = snapPlayName(s, app.scenario) || entry.concept;
        entry.snapMeta = snapMeta;
        tendencies.observe(entry, app.state);
        return entry;
      };
      const entry = postFilm && postFilm.withOrigin ? postFilm.withOrigin(record) : record();
      if (app.game.over && app.game.mode === "daily") tendencies.finishDaily(app.game);
      app.lastEntry = entry;
      if (app.game.mode === "situation" && sitHooks && sitHooks.onSnapCompleted) {
        sitHooks.onSnapCompleted(entry);
      }
      const g = entry.grade;
      const res = s.result;
      const rk = res.kind;
      const detail = { kind: rk, yards: entry.result.yards, note: res.note, grade: g.play, label: g.label, td: !!res.td, firstDown: !!entry.firstDown, turnover: !!res.turnover, phase: "dead" };
      events.emit(EV.WHISTLE, { phase: "dead" });
      // An accepted foul (screen-rules.js): the snap is used and graded.
      const flagged = rk === "penalty";
      if (flagged) events.emit(EV.PENALTY, { ...detail, foul: res.why || "", by: res.by || null });
      const specific = res.td ? EV.TOUCHDOWN : { complete: EV.CATCH, int: EV.INTERCEPTION, sack: EV.SACK, incomplete: EV.INCOMPLETE }[rk];
      if (specific) events.emit(specific, detail);
      events.emit(EV.RESULT, detail);
      if (entry.firstDown) events.emit(EV.FIRST_DOWN, { los: app.scenario.los, phase: "dead" });
      ui.cheer(res.td ? 1 : entry.result.kind === "complete" && entry.result.yards > 15 ? 0.6 : 0.1);
      // The big word is what happened on the field. A dime that wasn't caught keeps its grade on the lower third and the
      // card, and gets no banner, like any other incompletion.
      const big = flagged ? "Flag: Pass interference" : res.td ? "Touchdown" : g.label === "Dime" && rk === "complete" ? "Dime" : g.label === "Pick" ? "Picked" : g.label === "Sack" || g.label === "Strip sack" ? g.label : entry.firstDown ? "First down" : null;
      if (!app.scenario.isTwoPt && big) ui.banner(big, flagged || rk === "int" || rk === "sack" || g.label === "Pick" || /sack/i.test(g.label) ? "bad" : "good");
      if ((rk === "sack" && !(s.tackle && hitOn === s.tackle)) || rk === "int") ui.shake(rk === "sack" ? 1 : 0.6);
      ui.lowerThird(entry);
      ui.dots();
      if (app.game.mode === "daily") saveDaily();
    };
    const runSettle = (skipped = false) => {
      if (!pendingDone && pendingAnalysis) {
        pendingAnalysis.then(() => {
          if (app.state !== s) return;
          if (!skipped && ui.deferSettle && ui.deferSettle(s, settle)) return;
          settle();
          ui.refresh();
        });
        return;
      }
      if (!skipped && ui.deferSettle && ui.deferSettle(s, settle)) return;
      settle();
    };
    // A handoff's run is played out from its settled result (run-film.js),
    // for the picture and the tape; it changes nothing that was recorded.
    // Nothing of the play's result shows or sounds until the run ends or is skipped.
    if (s.result.kind === "run" && s.run) {
      s.runAwaitingFilm = false;
      app.runFilm = createRunFilm(s);
      app.afterFilm = runSettle;
    } else if (postFilm || ui.createPostFilm) {
      postFilm = postFilm || ui.createPostFilm(s, { missTapeT: app.frames.length * DT });
      if (postFilm) {
        app.runFilm = postFilm;
        app.afterFilm = runSettle;
      } else runSettle();
    } else runSettle();
    ui.refresh();
  }

  function replayDown() {
    const r = app.state.result;
    app.game.scenarios[app.game.index] = replayScenario(app.scenario);
    events.emit(EV.WHISTLE, { phase: "dead" });
    events.emit(EV.PENALTY, { kind: r.kind, yards: r.yards, note: r.note, phase: "dead" });
    ui.banner("Delay of game", "bad");
    ui.bark(`${r.note} Replay the down.`);
    // The replay comes up by itself, unless he has moved on first (the next
    // snap, a new game): then what he started stays his.
    const s = app.state;
    clock.later(() => whenClear(() => app.state === s && !app.replay && nextSnap()), 1200);
  }

  // The first five he finishes on a day are the day's result: a replay leaves it alone, and has it to hand (game.kept).
  function saveDaily() {
    const g = app.game;
    const day = g.options.dateKey || dateKey;
    // (Another tab may have finished this day meanwhile.)
    if (syncPrefs) syncPrefs();
    prefs.daily = prefs.daily || {};
    if (prefs.daily[day] && prefs.daily[day].done) {
      g.kept = prefs.daily[day];
      return;
    }
    prefs.daily[day] = { grade: gameGrade(g), rating: passerRating(g.stats), marks: g.snaps.map((s) => mark(s.grade.play)), done: g.over };
    if (g.over && ui.shareText) prefs.daily[day].share = ui.shareText(g);
    savePrefs();
  }

  // ------------------------------------------------------------ the call

  // Huddle styles: the standard radio call, a recall challenge (relay the
  // call word by word once the radio goes quiet), or a wristband number.
  function setupHuddle(huddle) {
    const s = app.state;
    const style = prefs.huddleStyle || "standard";
    s.headsetCut = false;
    app.recall = null;
    app.wristband = null;
    if (!huddle) return;
    if (style === "recall") {
      const words = s.call.filter((t) => !(s.headsetCut && ["protection", "kill", "count", "tag"].includes(t.kind))).map((t) => t.text);
      const shuffled = words.map((w, i) => ({ w, i, k: flowDice(s).next() })).sort((a, b) => a.k - b.k);
      app.recall = { words, shuffled, picked: 0, strikes: 0, hidden: false };
    } else if (style === "wristband") {
      app.wristband = wristbandRows(s, app.scenario, flowDice(s));
    }
  }

  // The coordinator's call over the radio. Its length (the voice track's, or
  // an estimate from the words) paces the call phase.
  function startCall(replay) {
    const s = app.state;
    stopVoice();
    if (!replay) {
      const tokens = callTokens(s.call, { headsetCut: s.headsetCut, wristband: app.wristband && app.wristband.num });
      const count = s.silent ? "silent" : s.snapCount;
      app.flow = createFlow(app.plan, callScript(tokens), { recall: !!(app.recall || app.wristband), count, relayCall: app.wristband ? callTokens(s.call) : null });
    } else {
      if (app.flow && (app.flow.stage === "line" || app.flow.lineReplay || !app.huddle) && (!app.flow.cut || s.killed || s.audibled) && s.call && s.call.length) {
        app.flow.script = callScript(callTokens(s.call, { headsetCut: s.headsetCut }));
      }
      if (!replayCall(app.flow)) return;
    }
    const flow = app.flow;
    if (flow.stage !== "call") {
      if (flow.stage === "line") onFlow(["atLine"]);
      return;
    }
    const v = events.callVoice;
    const handle = v ? v.speakCall({ tokens: flow.script.lines, speech: flow.script.speech, down: s.down, togo: s.togo, goal: s.los + s.togo >= 100 }) : null;
    app.voice = handle;
    if (handle && handle.duration) {
      Promise.resolve(handle.duration).then((sec) => {
        if (app.flow === flow && app.voice === handle && sec > 0) flow.script = scaleScript(flow.script, sec);
      });
    }
    events.emit(EV.CALL_START, { tokens: flow.script.lines, speech: flow.script.speech, seconds: flow.script.seconds, replay: !!replay, atLine: !!flow.lineReplay || !app.plan.huddle, plan: app.plan.kind, playClock: s.playClock, phase: "presnap" });
    showRadio("call");
    notePreStage();
    ui.refresh();
  }

  function stopVoice(opts) {
    if (app.voice && app.voice.stop) app.voice.stop(opts);
    app.voice = null;
  }

  function interruptCall() {
    const f = app.flow;
    if (f && (f.stage === "call" || f.stage === "relay")) {
      stopVoice({ cut: false });
      f.stage = "line";
      f.lineReplay = false;
      f.replaying = false;
      f.afterReplay = null;
      clock.cancel(app.radioTimer);
      hideRadio();
      notePreStage();
    } else if (app.voice) {
      stopVoice({ cut: false });
    }
  }

  // The QB relays the call to the huddle in his own voice. The relay voice's
  // length for the call words paces it; without one it's caption-only.
  function startRelay() {
    const s = app.state;
    const flow = app.flow;
    stopVoice({ cut: false });
    const v = events.relayVoice;
    const handle = v && flow.relay.words ? v.speakRelay({ tokens: flow.relay.lines.slice(0, flow.relay.words), speech: flow.relay.speech, count: flow.count, down: s.down, togo: s.togo }) : null;
    app.voice = handle;
    if (handle && handle.duration) {
      Promise.resolve(handle.duration).then((sec) => {
        if (app.flow === flow && app.voice === handle && flow.stage === "relay" && sec > 0) flow.relay = scaleRelay(flow.relay, sec);
      });
    }
    events.emit(EV.RELAY_START, { tokens: flow.relay.lines, speech: flow.relay.speech, seconds: flow.relay.seconds, count: flow.count, voiced: !!(handle && handle.duration), phase: "presnap" });
    showRadio("relay");
  }

  // Reacts to what the pre-snap flow reports.
  function onFlow(outs) {
    const s = app.state;
    const flow = app.flow;
    for (const o of outs) {
      if (o === "radioCut") {
        stopVoice({ cut: true });
        s.headsetCut = true;
        ui.bark("Radio's off at 15.");
        events.emit(EV.RADIO_CUT, { playClock: s.playClock, phase: "presnap" });
      } else if (o === "callSkip") {
        stopVoice({ cut: false });
        events.emit(EV.CALL_SKIP, { phase: "presnap" });
      } else if (o === "callEnd") {
        app.voice = null;
        if (flow.stage === "recall" && app.recall) app.recall.hidden = true;
        events.emit(EV.CALL_END, { cut: flow.cut, phase: "presnap" });
        hideCaptionSoon(flow);
      } else if (o === "relayStart") {
        startRelay();
      } else if (o === "relayEnd" || o === "relaySkip") {
        if (o === "relaySkip") stopVoice({ cut: false });
        else app.voice = null;
        events.emit(EV.RELAY_END, { skipped: o === "relaySkip", phase: "presnap" });
        hideCaptionSoon(flow);
      } else if (o === "huddleBreak") {
        const text = s.silent ? "Silent count. Ready, break!" : s.snapCount === 2 ? "On two, on two. Ready, break!" : "On one. Ready, break!";
        // The relay caption already shows it, unless the relay was skipped.
        if (flow.stage !== "relay") ui.bark(text);
        events.emit(EV.HUDDLE_BREAK, { count: s.silent ? "silent" : s.snapCount, text, phase: "presnap" });
      } else if (o === "atLine") {
        app.huddle = false;
        // Walking up, he saw everyone; his eyes start downfield.
        rememberAll(app.mem, s, clock.now() / 1000);
        if (!s.qbEyes) command(s, { type: "look", x: s.ballX, y: s.los + 14 });
        // Called shifts and motions run from here.
        command(s, { type: "set" });
        const mike = s.defense.find((d) => d.role === "MIKE");
        events.emit(EV.AT_LINE, { playClock: s.playClock, mikeNum: mike ? mike.num : null, slide: s.slide, phase: "presnap" });
      }
    }
    if (outs.length) {
      notePreStage();
      ui.refresh();
    }
  }

  function notePreStage() {
    const to = app.flow ? app.flow.stage : null;
    if (to === app.preStage) return;
    events.emit(EV.PHASE, { from: app.preStage, to, phase: "presnap" });
    app.preStage = to;
  }

  // The caption: the coordinator's call on the radio, then the QB's relay in
  // the huddle, word by word as it's spoken.
  function showRadio(kind) {
    clock.cancel(app.radioTimer);
    app.radioShown = kind;
    app.radioCut = false;
    app.radioSaid = -1;
    if (kind === "relay") ui.radio.relay(app.flow);
    else ui.radio.call(app.flow);
  }

  function hideRadio() {
    app.radioShown = null;
    ui.radio.hide();
  }

  function hideCaptionSoon(flow) {
    clock.cancel(app.radioTimer);
    const live = () => flow.stage === "call" || flow.stage === "relay";
    app.radioTimer = clock.later(() => app.flow === flow && !live() && hideRadio(), flow.stage === "line" || flow.stage === "break" ? 900 : 0);
  }

  function tickRadio() {
    const flow = app.flow;
    if (!flow || !app.radioShown) return;
    const said = app.radioShown === "relay" ? relaySaid(flow) : wordsSaid(flow);
    if (said === app.radioSaid) return;
    app.radioSaid = said;
    ui.radio.said(said);
    if (flow.cut && !app.radioCut && app.radioShown === "call") {
      app.radioCut = true;
      ui.radio.cut();
    }
  }

  function recallPick(entry) {
    const rc = app.recall;
    if (!rc || rc.done) return;
    if (rc.words[rc.picked] === entry.w) {
      rc.picked += 1;
      entry.used = true;
      if (rc.picked >= rc.words.length) {
        rc.done = true;
        app.state.recallClean = rc.strikes === 0;
        onFlow(finishRecall(app.flow));
        return;
      }
    } else {
      rc.strikes += 1;
      ui.bark("Wrong word: the huddle heard it wrong.");
      if (rc.strikes >= 2) {
        bustAssignment();
        rc.done = true;
        onFlow(finishRecall(app.flow));
        return;
      }
    }
    ui.refresh();
  }

  function bustAssignment() {
    const s = app.state;
    const victims = s.offense.filter((p) => p.readNum && p.pos !== "RB");
    const v = flowDice(s).pick(victims);
    if (!v) return;
    const wrong = ["go", "hitch", "slant", "out"].filter((k) => k !== v.routeKey);
    // Recorded as a call, so the snap is graded by a key for the play as run.
    command(s, { type: "bust", id: v.id, route: flowDice(s).pick(wrong) });
    app.routeCache = null;
    ui.bark(`Busted call: ${v.label} didn't get it.`);
    keyUnderCalls();
  }

  function wristPick(row) {
    const wb = app.wristband;
    if (!wb || wb.found) return;
    if (row.real) {
      wb.found = true;
      onFlow(finishRecall(app.flow));
      return;
    }
    ui.bark(`That's ${row.num}. You need ${wb.num}.`);
    ui.refresh();
  }

  // Space in the huddle skips the rest of the call.
  function skipAhead() {
    const f = app.flow;
    if (f && (f.stage === "call" || f.stage === "relay")) onFlow(skipCall(f, app.state));
  }

  function replayTheCall() {
    const s = app.state;
    if (!s || s.phase !== "presnap" || !app.flow) return;
    startCall(true);
  }

  // ------------------------------------------------------------ presses

  const SUPERSEDE_CALL_CMDS = new Set(["audible", "kill", "dummy", "hardCount"]);

  // A command from the player. In the huddle only his eyes move.
  function act(cmd) {
    const s = app.state;
    if (!s || app.paused) return;
    if (s.phase === "presnap" && app.huddle && cmd.type !== "look") return;
    const prevPhase = s.phase;
    const pcBefore = s.playClock;
    const ok = command(s, cmd);
    if (ok && prevPhase !== "dead" && s.phase === "dead") scoreGoalLine(s);
    if (ok && s.phase === "presnap") {
      const supersedes = SUPERSEDE_CALL_CMDS.has(cmd.type);
      if (supersedes) interruptCall();
      if (app.game && app.game.mode === "situation" && sitHooks && sitHooks.applyCommandCost) {
        const delta = Math.max(0, pcBefore - s.playClock);
        if (delta > 0) sitHooks.applyCommandCost(delta);
      }
      app.routeCache = null;
      keyUnderCalls();
      if (supersedes) pumpEvents();
      ui.refresh();
    }
    if (ok && cmd.type === "throwAway") ui.refresh();
    // A give asked for early waits for the mesh, and settles the choice now.
    else if (ok && cmd.type === "give" && s.rpoRun && s.rpoRun.asked != null) ui.refresh();
    return ok;
  }

  // QB1 grades every snap by an answer key for the play as he ran it. A call
  // at the line that changes the play or the protection (engine.js
  // PLAY_CALLS: a kill, an audible, a hot route, a man kept in, max protect,
  // and a route a man busted on) gets a key made under his calls, on the keys
  // worker; calls that change nothing keep the snap's own key. Only his last
  // calls count, and the ball isn't snapped until their key is in: his huts
  // wait (`app.keying.huts`, `keyPending`). The snap's own key stays as
  // `calledKey`, for the day's best possible. A game with its own options
  // (first person) is keyed under them, as its snaps are (keySlot): there
  // his Mike and slide are not play calls (engine.js isPlayCall), so they ask
  // for no key and are judged against the key's own. His max protect is.
  function keyUnderCalls() {
    const s = app.state;
    const game = app.game;
    if (!s || s.phase !== "presnap" || !game || game.options.analyze) return;
    const calls = s.callsMade.map((c) => ({ ...c }));
    const want = JSON.stringify(calls);
    if (app.keying ? app.keying.want === want : s.analysis && JSON.stringify(s.keyCalls) === want) return;
    const sc = app.scenario;
    const own = sc.analysis || null;
    // A kill or audible into a pure called run has no throws to key: cancel any
    // pending pass key and let it play as a run graded on the box he killed into.
    if (s.drop && s.drop.run) {
      oracle.cancelLine?.();
      s._sitCallWant = want;
      s._sitCallSeq = (s._sitCallSeq || 0) + 1;
      s.callsAnalysisPromise = null;
      const huts = app.keying ? app.keying.huts : 0;
      app.keying = null;
      s.calledKey = own;
      s.analysis = null;
      s.keyCalls = calls;
      s.keyUnderCalls = false;
      for (let i = 0; i < huts && s.phase === "presnap"; i++) hut(s);
      ui.refresh();
      return;
    }
    const setup = game.options.snapOptions ? { ...snapSetup(game, sc), playerEyes: false } : snapSetup(game, sc);
    // In Situations mode the game clock is live: key line calls off-thread
    // without freezing the field or stalling Space, and await in finishSnap()
    // only if the snap somehow finishes before the worker replies.
    if (game.mode === "situation") {
      if (s._sitCallWant === want) return;
      s._sitCallWant = want;
      if (!callsChangePlay(own && own.calls ? { ...setup, lineCalls: own.calls } : setup, own ? callsFor(own, calls) : calls)) {
        s._sitCallSeq = (s._sitCallSeq || 0) + 1;
        s.callsAnalysisPromise = null;
        s.calledKey = own;
        s.analysis = own ? keyAtSnap(s, own) : null;
        s.keyCalls = calls;
        s.keyUnderCalls = false;
        return;
      }
      const seq = (s._sitCallSeq = (s._sitCallSeq || 0) + 1);
      const p = oracle.analyze({ ...setup, callsMade: calls }).then((a) => {
        if (app.state === s && s._sitCallSeq === seq) {
          s.calledKey = sc.analysis || null;
          s.analysis = s.phase === "presnap" ? a : keyAtSnap(s, a);
          s.keyCalls = calls;
          s.keyUnderCalls = true;
          s.callsAnalysisPromise = null;
        }
        return a;
      });
      s.callsAnalysisPromise = p;
      return;
    }
    if (!own && sc.analysisPromise) {
      // The snap's own key is still being made (a game that starts a snap
      // before its key is in): the football holds for it, and his calls are
      // keyed once it is here.
      const wait = { want, huts: (app.keying ? app.keying.huts : 0) + (s.queuedHuts || 0) };
      s.queuedHuts = 0;
      app.keying = wait;
      sc.analysisPromise.then(() =>
        whenClear(() => {
          if (app.keying !== wait || app.state !== s) return;
          app.keying = { want: null, huts: wait.huts };
          keyUnderCalls();
        })
      );
      return;
    }
    const put = (key) => {
      const huts = app.keying ? app.keying.huts : 0;
      app.keying = null;
      s.calledKey = own;
      s.analysis = key;
      s.keyCalls = calls;
      s.keyUnderCalls = key !== own;
      for (let i = 0; i < huts && s.phase === "presnap"; i++) hut(s);
      ui.refresh();
    };
    // (With the snap's own key's protection calls made first. Over a key that
    // asked for max protect his own presses of it change nothing: engine.js
    // callsFor, as keyFits has it.)
    if (own && !callsChangePlay(own.calls ? { ...setup, lineCalls: own.calls } : setup, callsFor(own, calls))) {
      oracle.cancelLine?.();
      return put(own);
    }
    const ask = { want, huts: (app.keying ? app.keying.huts : 0) + (s.queuedHuts || 0) };
    // (Huts already waiting on a motion wait on the key as well.)
    s.queuedHuts = 0;
    app.keying = ask;
    // (With his huts in, the key snaps the ball.)
    ask.ready = oracle.analyze({ ...setup, callsMade: calls }, { latestOnly: true });
    ask.ready.then((a) => whenClear(() => a && app.keying === ask && app.state === s && put(a)));
  }

  // Space is a "hut". The ball comes on the count from the huddle.
  function doSnap() {
    const s = app.state;
    if (s.phase !== "presnap" || snapArmed(s)) return;
    if (app.huddle) return skipAhead();
    interruptCall();
    // Waiting on the key under his calls: the press is kept for it.
    if (app.keying) {
      if (app.keying.huts < s.snapCount - s.huts) app.keying.huts += 1;
      ui.refresh();
      return;
    }
    hut(s);
  }

  // A hut, said and taken (the ball comes on the count).
  function hut(s) {
    if (!s.silent) {
      const text = s.huts === 0 && s.snapCount === 1 ? flowDice(s).pick(["Set, hut!", "Green nineteen, set hut!", "Blue eighty, hut!"]) : "Hut!";
      events.emit(EV.HUT, { text, n: s.huts + 1, playClock: s.playClock, phase: "presnap" });
    }
    const prevPhase = s.phase;
    command(s, { type: "hut" });
    if (prevPhase === "presnap" && s.phase === "live" && sitHooks && sitHooks.onBeforeSnap) sitHooks.onBeforeSnap();
    if (s.phase === "live" && (!s.qbEyes || !s.qbEyes.id)) command(s, { type: "look", id: s.reads[0] && s.reads[0].id });
    ui.refresh();
  }

  // One press per throw. The QB turns his head to the man and lets it go
  // once his eyes get there; the ball type comes from the route unless the
  // caller specifies "bullet" or "lob".
  function throwTo(id, throwType = null) {
    const s = app.state;
    if (!s || s.phase !== "live" || s.ball.state !== "held" || s.noPass) return;
    const r = s.byId[id];
    if (r && command(s, { type: "throw", id, throwType: throwType || autoThrowType(s, r) })) ui.refresh();
  }

  // ------------------------------------------------------------ the play log

  // Beats of the drop, and the engine's play log as game events and barks.
  function pumpEvents() {
    const s = app.state;
    if (!s) return;
    if (s.phase === "live" && !s.tackle && app.beatIdx < s.beats.length && s.t >= s.beats[app.beatIdx]) {
      events.emit(EV.BEAT, { index: app.beatIdx, phase: "live" });
      app.beatIdx++;
    }
    while (app.eventsSeen < s.events.length) {
      const ev = s.events[app.eventsSeen++];
      if (SHOWN.has(ev.kind)) ui.bark(ev.text);
      const name = ev.kind === "throw" && /away/.test(ev.text) ? EV.THROWAWAY : ENGINE_EVENTS[ev.kind];
      // What he says at the line is a code: the kill word, a check code, or a dead one.
      const code = ev.kind === "kill" ? killWord(s.book && s.book.id) : ev.kind === "audible" ? s.audibleCode : ev.kind === "dummy" ? ev.text.split("!")[0] : undefined;
      const conceptName = fitPlayName((s.book && s.book.conceptNames && s.book.conceptNames[s.concept]) || CONCEPTS[s.concept].name, { formation: s.formation });
      if (name) events.emit(name, { text: ev.text, code, phase: ev.phase, concept: conceptName, throwType: ev.kind === "throw" && s.throwInfo ? s.throwInfo.type : undefined });
    }
    tickRadio();
  }

  // ------------------------------------------------------------ the clock

  // One display frame of the live snap: the teach tape, or the pre-snap flow
  // and fixed 60 Hz sim steps, recording each step after the snap. Returns
  // the time since the last sim step (seconds, under DT), for a picture that
  // draws between steps.
  function tick(dtReal, now) {
    const s = app.state;
    if (app.runFilm && !app.replay) {
      // Stepped like the sim, at DT on the same accumulator, so the tape
      // records the same frames whatever the display's frame rate.
      acc += dtReal;
      while (app.runFilm && acc >= DT) {
        acc -= DT;
        filmStep();
      }
      return acc;
    }
    if (app.replay) {
      replayStep(dtReal);
    } else if (s.phase === "dead" && !app.recorded) {
      finishSnap();
    } else if (s.phase === "dead" && app.loopReplay) {
      loopStep(dtReal);
    } else if (s.phase !== "dead") {
      if (s.phase === "presnap" && app.flow) onFlow(advanceFlow(app.flow, s, dtReal));
      if (s.phase === "presnap" && app.game && app.game.mode === "situation") {
        // series.js is the single source of truth for game clock and play clock.
        s.huddleFrozen = true;
        if (!app.keying && !app.huddle && sitHooks && sitHooks.tickPresnap) sitHooks.tickPresnap(dtReal);
      }
      if (s.phase === "dead") {
        acc = 0;
      } else {
        // While the key under his calls at the line is made the football holds:
        // no steps, so the play clock, the defense and any motion stand where
        // they are, and the snap he gets is the one the key studies. (The wait
        // is real time, not time he had: none of it is banked.)
        if (s.phase === "presnap" && app.keying) acc = 0;
        else acc += dtReal;
        while (acc >= DT) {
          const prevPhase = s.phase;
          step(s, DT);
          if (prevPhase !== "dead" && s.phase === "dead") scoreGoalLine(s);
          if (prevPhase === "presnap" && s.phase === "live" && sitHooks && sitHooks.onBeforeSnap) sitHooks.onBeforeSnap();
          // The play's key defender and his moves, kept for the card (it
          // only reads the snap: concept-keys.js).
          watchKeyDefender(s);
          acc -= DT;
          if (s.phase !== "presnap") recordFrame();
          if (s.phase === "dead") break;
          if (s.tackle && hitOn !== s.tackle) madeContact(s);
        }
        if (s.phase === "dead" && !app.recorded) {
          acc = 0;
          finishSnap();
        }
      }
    }
    if (s.phase !== app.lastPhase) {
      if (s.phase === "live" && app.mem) rememberAll(app.mem, s, now / 1000);
      if (s === app.state && app.lastPhase && s.phase !== "presnap") events.emit(EV.PHASE, { from: app.lastPhase, to: s.phase, phase: s.phase });
      app.lastPhase = s.phase;
      if (s.phase !== "dead") ui.refresh();
    }
    return acc;
  }

  // Contact is made (sim/contact.js): the hit is felt now, and the controls
  // for the play go away. The result waits for the whistle.
  let hitOn = null;
  function madeContact(s) {
    const T = (hitOn = s.tackle);
    const kind = tackleOutcome(s);
    events.emit(EV.CONTACT, { kind, tackle: T.kind, force: tackleForce(T), phase: s.phase });
    if (kind === "sack") ui.shake(sackShake(T));
    if (s.phase === "live") ui.refresh();
  }

  // ------------------------------------------------------------ the tape

  function filmStep() {
    const done = app.runFilm.step(DT);
    recordFrame();
    app.lastPhase = app.state.phase;
    if (done) endFilm();
    else if (app.state.tackle && hitOn !== app.state.tackle) madeContact(app.state);
  }
  function endFilm(skipped = false) {
    const film = app.runFilm;
    app.runFilm = null;
    acc = 0;
    if (film && film.finish) film.finish();
    if (app.state) app.state.phase = "dead";
    const show = app.afterFilm;
    app.afterFilm = null;
    if (show) show(skipped);
    if (ui.onFilmEnd) ui.onFilmEnd(app.state, skipped, film);
    ui.refresh();
  }
  // The player skipped the run: it's played to its end at once (and taped).
  function skipFilm() {
    if (!app.runFilm || app.replay) return false;
    for (let i = 0; i < 60 * 15 && app.runFilm; i++) {
      const done = app.runFilm.step(DT);
      recordFrame();
      app.lastPhase = app.state.phase;
      if (done) {
        endFilm(true);
        return true;
      }
    }
    if (app.runFilm) endFilm(true);
    return true;
  }
  function recordFrame() {
    const s = app.state;
    const players = [...s.offense, ...s.defense];
    const f = new Float32Array(players.length * FRAME_SLOTS + 5);
    const index = new Map(players.map((p, i) => [p.id, i]));
    players.forEach((p, i) => {
      const k = i * FRAME_SLOTS;
      f[k] = p.x;
      f[k + 1] = p.y;
      f[k + 2] = p.facing;
      f[k + 3] = p.vx;
      f[k + 4] = p.vy;
      f[k + 5] = p.down > 0 ? p.down : 0;
      // A screen blocker's man at this step (-1: none).
      const sb = p.screenBlock;
      const on = sb && sb.engaged && s.byId[sb.engaged] && s.byId[sb.engaged].blockedUntil > s.t ? index.get(sb.engaged) : -1;
      f[k + 6] = on ?? -1;
    });
    const b = s.ball;
    const o = players.length * FRAME_SLOTS;
    f[o] = b.x ?? 0;
    f[o + 1] = b.y ?? 0;
    f[o + 2] = b.z ?? 0;
    f[o + 3] = b.state === "air" ? 1 : 0;
    f[o + 4] = TAPE_PHASES.indexOf(s.phase);
    app.frames.push(f);
    if (s.catchFrom && caught.of !== s.catchFrom) { caught.of = s.catchFrom; caught.step = app.frames.length - 1; }
  }

  // The recorded step that first shows the catch, for timing its ease.
  const caught = { of: null, step: -1 };
  function withCatch(tape) {
    if (caught.of && app.state && caught.of === app.state.catchFrom) tape.catchStep = caught.step;
    return tape;
  }

  function applyFrame(f) {
    const s = app.state;
    const players = [...s.offense, ...s.defense];
    showJoined(s, f);
    players.forEach((p, i) => {
      const k = i * FRAME_SLOTS;
      p.x = f[k];
      p.y = f[k + 1];
      p.facing = f[k + 2];
      p.vx = f[k + 3];
      p.vy = f[k + 4];
      p.down = f[k + 5];
      if (p.screenBlock) p.screenBlock.engaged = f[k + 6] >= 0 ? players[f[k + 6]].id : null;
    });
    const o = players.length * FRAME_SLOTS;
    s.ball.x = f[o];
    s.ball.y = f[o + 1];
    s.ball.z = f[o + 2];
    s._replayBallAir = f[o + 3] === 1;
  }

  // Receivers who turned to block for a screen once it was thrown
  // (screenBlock.from) run their routes on the tape until then, and those
  // who waited for the catch (screenBlock.after) until that.
  const joined = new WeakMap();
  function showJoined(s, f) {
    if (!s.screen || !s.screen.joins) return;
    const phase = TAPE_PHASES[f[f.length - 1]];
    for (const id of s.screen.stalk) {
      const p = s.byId[id];
      if (!joined.has(p)) joined.set(p, p.screenBlock);
      const sb = joined.get(p);
      p.screenBlock = phase === "live" || (phase === "air" && sb && sb.after) ? undefined : sb;
    }
  }

  // Teach tape: replay at half speed and stop on the moments that decided
  // the play, with telestration on the field.
  function startReplay() {
    if (!app.frames.length || app.state.phase !== "dead") return;
    app.loopReplay = null;
    ui.replayStarted();
    app.replay = { i: 0, speed: 0.5, final: app.frames[app.frames.length - 1], ballState: app.state.ball.state, beats: tapeBeats(), holdUntil: 0, tele: null };
    ui.bark("Teach tape: half speed");
    ui.refresh();
  }

  function stopReplay() {
    if (!app.replay) return false;
    applyFrame(app.replay.final);
    app.replay = null;
    ui.tape(null);
    ui.refresh();
    return true;
  }

  // Looping, scrubbable post-whistle replay (used by first person's instant
  // All-22 replay). Keeps Teach Tape (app.replay) untouched.
  function startLoopReplay({ speed = 1 } = {}) {
    if (!app.frames.length || !app.state || app.state.phase !== "dead") return false;
    app.replay = null;
    ui.tape(null);
    const final = app.frames[app.frames.length - 1];
    app.loopReplay = { i: 0, speed, paused: false, hold: 0, final, duration: app.frames.length * DT };
    applyFrame(app.frames[0]);
    return true;
  }

  function stopLoopReplay() {
    if (!app.loopReplay) return false;
    applyFrame(app.loopReplay.final);
    app.loopReplay = null;
    return true;
  }

  function setLoopTime(sec) {
    const lp = app.loopReplay;
    if (!lp || !app.frames.length) return false;
    const maxI = Math.max(0, app.frames.length - 1);
    const clamped = Math.max(0, Math.min(maxI, Number(sec) / DT));
    lp.i = clamped;
    lp.hold = 0;
    applyFrame(app.frames[Math.min(maxI, Math.floor(clamped))]);
    return true;
  }

  function toggleLoopPause(force = null) {
    const lp = app.loopReplay;
    if (!lp || !app.frames.length) return false;
    lp.paused = force === null ? !lp.paused : !!force;
    if (!lp.paused && lp.i >= app.frames.length - 1) {
      lp.i = 0;
      lp.hold = 0;
      applyFrame(app.frames[0]);
    }
    return lp.paused;
  }

  function loopStep(dtReal) {
    const lp = app.loopReplay;
    if (!lp || !app.frames.length || lp.paused) return;
    if (lp.hold > 0) {
      lp.hold -= dtReal;
      if (lp.hold <= 0) {
        lp.hold = 0;
        lp.i = 0;
        applyFrame(app.frames[0]);
      }
      return;
    }
    const maxI = app.frames.length - 1;
    lp.i += dtReal * 60 * lp.speed;
    if (lp.i >= maxI) {
      lp.i = maxI;
      lp.hold = 0.55;
      applyFrame(lp.final);
      return;
    }
    applyFrame(app.frames[Math.floor(lp.i)]);
  }

  function tapeBeats() {
    const s = app.state;
    const g = app.lastEntry ? app.lastEntry.grade : null;
    const beats = [];
    const deep = s.defense.filter((d) => d.ai.assign.t === "zone" && s.zones[d.ai.assign.zone] && s.zones[d.ai.assign.zone].kind === "deep");
    // Before the snap the marks are the safeties the look showed; who really
    // plays deep waits for the Confirm beat.
    const shown = s.shownShell === "2" ? ["FS", "SS"] : s.shownShell === "1" ? ["FS"] : [];
    const safeties = s.defense.filter((d) => shown.includes(d.role));
    beats.push({
      t: 0.02,
      title: "Pre-snap",
      text: `They showed ${shellLabel(s.shownShell).toLowerCase()}${s.disguised ? ", but it was a disguise" : ""}. ${s.protection && s.protection.free.length ? "Your protection left a rusher free: the hot throw was there." : "Count the safeties first."}`,
      tele: () => [...safeties.map((d) => ({ x: d.x, y: d.y, color: "#4f9bff", label: "safety" })), ...(s.protection ? s.protection.free.map((id) => ({ x: s.byId[id].x, y: s.byId[id].y, color: "#ff5a4f", label: "free" })) : [])],
    });
    const firstSentence = COVERAGES[s.coverageKey].blurb.split(". ")[0].replace(/\.+$/, "");
    beats.push({
      t: Math.max(0.3, s.confirmT || 0.4),
      title: "Confirm",
      text: `${s.coverageName}${s.disguised ? " after the rotation" : ""}. ${FAMILY_NAMES[COVERAGES[s.coverageKey].family]} rules: ${firstSentence}.`,
      tele: () => deep.map((d) => ({ x: d.x, y: d.y, color: "#4f9bff", label: s.zones[d.ai.assign.zone] ? "deep" : "" })),
    });
    if (s.throwInfo) {
      const ti = s.throwInfo;
      const best = g && g.best ? s.byId[g.best.second && g.best.second.id === ti.targetId ? ti.targetId : g.best.id] : null;
      const tgt = ti.targetId ? s.byId[ti.targetId] : null;
      beats.push({
        t: ti.t,
        title: "Release",
        // The verdict is the card's own (grading.js releaseVerdict).
        text: `Ball out at ${ti.t.toFixed(2)} s${tgt ? ` to ${tgt.label}` : ""}.${g && g.release ? ` ${g.release}` : ""}`,
        tele: () => {
          const out = [];
          if (tgt) {
            out.push({ x: tgt.x, y: tgt.y, color: "#ffffff", label: "your throw" });
            let near = null;
            let nd = 99;
            for (const d of s.defense) {
              const dd = hypot(d.x - tgt.x, d.y - tgt.y);
              if (!d.rush && dd < nd) {
                nd = dd;
                near = d;
              }
            }
            if (near) out.push({ x: near.x, y: near.y, color: "#ff5a4f", label: `${nd.toFixed(1)} yd` });
          }
          if (best && (!tgt || best.id !== tgt.id)) out.push({ x: best.x, y: best.y, color: "#3ddc84", label: "the read" });
          return out;
        },
      });
      if (s.ball.T) beats.push({ t: ti.t + s.ball.T, title: "Catch point", text: (g && g.notes[0]) || "", tele: () => [{ x: s.ball.target.x, y: s.ball.target.y, color: "#ffd23f", label: "ball" }] });
    }
    return beats;
  }

  function replayStep(dtReal) {
    const rp = app.replay;
    const now = clock.now();
    if (now < rp.holdUntil) return;
    if (rp.holdUntil) {
      rp.holdUntil = 0;
      ui.tape(null);
      rp.tele = null;
    }
    rp.i += dtReal * 60 * rp.speed;
    const i = Math.floor(rp.i);
    const t = (i + 1) * DT;
    const next = rp.beats[0];
    if (next && t >= next.t) {
      rp.beats.shift();
      applyFrame(app.frames[Math.min(i, app.frames.length - 1)]);
      rp.tele = next.tele();
      ui.tape({ title: next.title, text: next.text });
      rp.holdUntil = now + 2600;
      return;
    }
    if (i >= app.frames.length) {
      applyFrame(rp.final);
      app.replay = null;
      ui.tape(null);
      return;
    }
    applyFrame(app.frames[i]);
  }

  return {
    currentBook,
    buildDaily,
    drawHere: () => oracle && oracle.drawHere && oracle.drawHere(),
    stopWaiting: () => (waiting = null),
    warmBooks,
    // Whether the key under his calls at the line is still being made (the snap waits for it).
    keyPending: () => !!app.keying,
    newGame,
    nextSnap,
    startPreparedSnap,
    warmKeys: () => oracle && oracle.warmKeys && oracle.warmKeys(),
    act,
    startCall,
    replayTheCall,
    skipAhead,
    skipFilm,
    recallPick,
    wristPick,
    doSnap,
    throwTo,
    pumpEvents,
    tick,
    startReplay,
    stopReplay,
    startLoopReplay,
    stopLoopReplay,
    setLoopTime,
    toggleLoopPause,
    // Time since the last sim step, as tick returned it.
    get lead() {
      return acc;
    },
    // What the teach tape is showing, or null when it isn't running: the
    // replayed moment's sim time after the snap (t), the recorded step and how
    // far toward the next one (step, fraction, for drawing between steps at
    // half speed), its phase ("live", "air" for the ball in the air, "yac"
    // after the catch, "dead"), and whether it's holding on a caption.
    get tape() {
      const rp = app.replay;
      if (!rp || !app.frames.length) return null;
      const step = Math.min(Math.floor(rp.i), app.frames.length - 1);
      const fraction = step < app.frames.length - 1 ? rp.i - Math.floor(rp.i) : 0;
      const f = app.frames[step];
      return withCatch({ t: (step + 1 + fraction) * DT, step, fraction, phase: TAPE_PHASES[f[f.length - 1]] ?? "live", holding: !!rp.holdUntil, teach: true });
    },
    get loopTape() {
      const lp = app.loopReplay;
      if (!lp || !app.frames.length) return null;
      const step = Math.min(Math.floor(lp.i), app.frames.length - 1);
      const fraction = step < app.frames.length - 1 ? lp.i - Math.floor(lp.i) : 0;
      const f = app.frames[step];
      return withCatch({ t: (step + 1 + fraction) * DT, step, fraction, phase: TAPE_PHASES[f[f.length - 1]] ?? "live", holding: lp.paused || lp.hold > 0, paused: lp.paused, duration: lp.duration });
    },
  };
}
