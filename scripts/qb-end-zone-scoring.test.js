import test from "node:test";
import assert from "node:assert/strict";
import { createSnapFlow, scoreGoalLine } from "../qb/js/app/snap-flow.js";
import { createSituationsController } from "../qb/js/app/situations-flow.js";
import { createGameEvents, EV } from "../qb/js/app/game-events.js";
import { wireSound } from "../qb/js/app/sound-wiring.js";
import { dailyRequest } from "../qb/js/app/daily-request.js";
import { createGame, buildScenario, snapSetup } from "../qb/js/sim/game.js";
import { createRng } from "../qb/js/sim/rng.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { DT, createSnap, command, step, autoThrowType } from "../qb/js/sim/engine.js";
import { GOAL_OPP, CENTER_X, HASH_LEFT, HASH_RIGHT } from "../qb/js/sim/field.js";
import { gradeSnap, passerRating } from "../qb/js/sim/grading.js";
import { SNAP_OPTIONS } from "../qb/fp/js/options.js";
import { yardageState } from "../qb/fp/js/yardage.js";

const noop = () => {};

function makeFlowEnv({ playbook = "mccarthy", dateKey = "2026-12-23", snapOptions = null, sitHooks = null } = {}) {
  const seen = {
    banners: [],
    cheers: [],
    lowerThirds: [],
    audioReacts: [],
    barks: [],
  };
  const app = {
    knobs: { ...KNOBS },
    game: null,
    scenario: null,
    state: null,
    flow: null,
    plan: null,
    huddle: false,
    paused: false,
    lastEntry: null,
    recorded: false,
    frames: [],
    replay: null,
    loopReplay: null,
    runFilm: null,
    afterFilm: null,
    eventsSeen: 0,
    lastPhase: null,
  };
  const events = createGameEvents();
  const audio = {
    calling: false,
    setSituation: noop,
    playCall: () => ({ duration: 0 }),
    cutRadio: noop,
    qb: {
      bark: noop,
      quiet: noop,
      breakHuddle: noop,
      mike: () => 0,
      slide: noop,
      hut: noop,
      killWord: noop,
      code: noop,
      hardCount: noop,
      maxProtect: noop,
    },
    sfx: noop,
    react: (kind, opts) => seen.audioReacts.push({ kind, ...opts }),
  };
  wireSound(events, audio);
  const ui = {
    refresh: noop,
    closeMenu: noop,
    loading: noop,
    loaded: noop,
    gameReady: noop,
    summary: noop,
    shareText: (g) => `rating ${passerRating(g.stats).toFixed(1)}`,
    snapStarting: noop,
    snapStarted: noop,
    bark: (text) => seen.barks.push(text),
    banner: (text, tone) => seen.banners.push({ text, tone }),
    shake: noop,
    cheer: (level) => seen.cheers.push(level),
    lowerThird: (entry) => seen.lowerThirds.push(entry),
    hideLowerThird: noop,
    dots: noop,
    replayStarted: noop,
    tape: noop,
    situationSummary: noop,
    radio: { call: noop, relay: noop, said: noop, cut: noop, hide: noop },
  };
  const prefs = { playbook, huddle: false, daily: {} };
  const flow = createSnapFlow({
    app,
    events,
    oracle: { analyze: async () => null, daily: async () => null },
    prefs,
    savePrefs: noop,
    tendencies: { observe: noop, finishDaily: noop },
    dateKey,
    clock: { now: () => 0, later: () => 0, cancel: noop },
    ui,
    sitHooks,
  });
  return { app, events, flow, ui, prefs, seen, snapOptions };
}

function makeFreshGame(knobs, options, scenarios = []) {
  return {
    mode: "daily",
    knobs,
    road: false,
    seedKey: options.dateKey || "2026-12-23",
    snaps: [],
    stats: { att: 0, comp: 0, yds: 0, td: 0, ints: 0, sacks: 0 },
    index: 0,
    over: false,
    options: { ...options, analyze: true },
    total: 5,
    scenarios,
    rating: 0,
  };
}

function runRawSnap(game, sc, { hutTicks, throwTick, targetId, throwType, lookOnLive }) {
  const s = createSnap(snapSetup(game, sc));
  s.analysis = sc.analysis || null;
  command(s, { type: "look", x: s.ballX, y: s.los + 14 });
  command(s, { type: "set" });
  const hutSet = new Set(hutTicks);
  for (let tick = 0; tick < 1000 && s.phase !== "dead"; tick++) {
    if (hutSet.has(tick)) {
      command(s, { type: "hut" });
      if (lookOnLive && s.phase === "live" && (!s.qbEyes || !s.qbEyes.id)) {
        command(s, { type: "look", id: s.reads[0] && s.reads[0].id });
      }
    }
    if (tick === throwTick && s.phase === "live") {
      const p = s.byId[targetId];
      if (p) command(s, { type: "throw", id: targetId, throwType: throwType || autoThrowType(s, p) });
    }
    step(s, DT);
  }
  return s;
}

function runFlowSnap(env, game, sc, { targetId, throwType, tThrow, atTick = null }) {
  const { app, flow } = env;
  app.game = game;
  flow.startPreparedSnap(game, sc, { huddle: false });
  let clockMs = 0;
  let tick = 0;
  const hutTicks = [];
  let throwTick = -1;
  let threw = false;
  for (let i = 0; i < 1000 && !app.recorded; i++) {
    const s = app.state;
    if (s.phase === "presnap") {
      const hutsBefore = s.huts;
      const queuedBefore = s.queuedHuts || 0;
      flow.doSnap();
      if (s.huts !== hutsBefore || (s.queuedHuts || 0) !== queuedBefore || s.phase === "live") hutTicks.push(tick);
    } else if (!threw && s.phase === "live" && (atTick === null ? s.t >= tThrow : tick === atTick)) {
      const p = s.byId[targetId];
      if (p) flow.throwTo(targetId, throwType || autoThrowType(s, p));
      throwTick = tick;
      threw = true;
    }
    clockMs += 1000 * DT;
    flow.tick(DT, clockMs);
    flow.pumpEvents();
    tick++;
  }
  // Finish any run film synchronously so settle runs
  if (app.runFilm) flow.skipFilm();
  return { state: app.state, entry: app.lastEntry, trace: { hutTicks, throwTick, targetId, throwType, lookOnLive: true } };
}

// The engine now scores nearly every touchdown itself, so a scored completion
// can be handed to snap-flow the way a miss used to arrive: no touchdown, and
// yards counted on past the goal line.
function miss(r, over) {
  if (!r || r.kind !== "complete" || !r.td) return r;
  const { td, ...rest } = r;
  return { ...rest, yards: Math.round((r.yards + over) * 10) / 10 };
}

function missOn(flow, app, over) {
  const tick = flow.tick;
  let armed = null;
  flow.tick = (...args) => {
    const st = app.state;
    if (st && st !== armed && !st.result) {
      armed = st;
      let result = st.result;
      Object.defineProperty(st, "result", {
        configurable: true,
        enumerable: true,
        get: () => result,
        set: (r) => {
          result = miss(r, over);
          if (r) Object.defineProperty(st, "result", { configurable: true, enumerable: true, writable: true, value: result });
        },
      });
    }
    return tick(...args);
  };
}

// The first throw on this snap that is caught for a touchdown, found on the
// raw engine. `hutTicks` are the ticks the flow snaps on.
function findTouchdownThrow(game, sc, hutTicks, { throwType = null, targets = ["o_Z", "o_X", "o_Y", "o_H", "o_RB"], times = [2.0, 2.6, 1.6, 3.0, 1.2] } = {}) {
  const liveTick = hutTicks.at(-1) + 1;
  for (const tThrow of times) {
    for (const targetId of targets) {
      const throwTick = liveTick + Math.ceil(tThrow / DT);
      const raw = runRawSnap(game, sc, { hutTicks, throwTick, targetId, throwType, lookOnLive: true });
      const r = raw.result;
      if (r && r.kind === "complete" && r.catcher === targetId && !r.turnover && !r.fumble && raw.los + r.yards >= GOAL_OPP) return { targetId, throwTick };
    }
  }
  return null;
}

// Build Dec 23 McCarthy Daily once for the suite
const DEC23_REQ = dailyRequest("2026-12-23", "mccarthy");
const DEC23_DAILY = createGame("daily", DEC23_REQ.knobs, { ...DEC23_REQ.options, asyncAnalyze: true });

test("scoreGoalLine: handles completions, toe-taps, scrambles, runs, and leaves short plays and turnovers alone", () => {
  const make = (los, result, extra = {}) => ({ phase: "dead", los, result: { ...result }, ...extra });

  // Complete past goal line
  const cPast = make(64, { kind: "complete", catcher: "o_Z", yards: 45.2, by: "d_RCB" });
  scoreGoalLine(cPast);
  assert.equal(cPast.result.td, true);
  assert.equal(cPast.result.yards, 36);

  // Complete at exact goal line
  const cExact = make(64, { kind: "complete", catcher: "o_Z", yards: 36 });
  scoreGoalLine(cExact);
  assert.equal(cExact.result.td, true);
  assert.equal(cExact.result.yards, 36);

  // Toe-tap in the end zone
  const toeTap = make(85, { kind: "complete", catcher: "o_X", yards: 18.4, oob: true, note: "Toe-tap on the sideline." });
  scoreGoalLine(toeTap);
  assert.equal(toeTap.result.td, true);
  assert.equal(toeTap.result.yards, 15);

  // Short of goal line stays untouched
  const cShort = make(64, { kind: "complete", catcher: "o_Z", yards: 35.9 });
  scoreGoalLine(cShort);
  assert.equal(cShort.result.td, undefined);
  assert.equal(cShort.result.yards, 35.9);

  // Scramble past goal line vs short
  const scrPast = make(91, { kind: "scramble", yards: 11.3, note: "Slid to give himself up." });
  scoreGoalLine(scrPast);
  assert.equal(scrPast.result.td, true);
  assert.equal(scrPast.result.yards, 9);

  const scrShort = make(91, { kind: "scramble", yards: 8.9 });
  scoreGoalLine(scrShort);
  assert.equal(scrShort.result.td, undefined);
  assert.equal(scrShort.result.yards, 8.9);

  // Run past goal line syncs result, s.run.yards, and note
  const runPast = make(92, { kind: "run", yards: 11, td: false, note: "Handed off: +11." }, { run: { yards: 11 } });
  scoreGoalLine(runPast);
  assert.equal(runPast.result.td, true);
  assert.equal(runPast.result.yards, 8);
  assert.equal(runPast.run.yards, 8);
  assert.equal(runPast.result.note, "Handed off: +8.");

  // Interceptions, fumbles, turnovers, sacks, incompletions never become touchdowns
  for (const bad of [
    { kind: "int", yards: 120, turnover: true },
    { kind: "complete", yards: 40, fumble: true },
    { kind: "complete", yards: 40, turnover: true },
    { kind: "scramble", yards: 20, fumble: true, turnover: true },
    { kind: "run", yards: 20, fumble: true },
    { kind: "sack", yards: 20, fumble: true },
    { kind: "incomplete", yards: 0 },
  ]) {
    const st = make(85, bad);
    scoreGoalLine(st);
    assert.equal(st.result.td, undefined, `must not award TD for ${JSON.stringify(bad)}`);
    assert.equal(st.result.yards, bad.yards);
  }
});

test("an end-zone catch from OPP 36 scores a touchdown in QB1 and First Person with every reader in agreement", () => {
  const cases = [
    { label: "QB1", snapOptions: null, throwType: null },
    { label: "First Person", snapOptions: { ...SNAP_OPTIONS, playerEyes: true }, throwType: "lob" },
  ];
  const gameFor = (tc, sc) => makeFreshGame(DEC23_DAILY.knobs, { ...DEC23_REQ.options, ...(tc.snapOptions ? { snapOptions: tc.snapOptions } : null) }, [sc]);
  const envFor = (tc) => makeFlowEnv({ playbook: "mccarthy", dateKey: "2026-12-23", snapOptions: tc.snapOptions });

  // A McCarthy snap from OPP 36 on which both games have a touchdown throw.
  const sit = { daily: true, weather: { kind: "clear", mph: 3, wind: { x: 0, y: 0 } }, down: 1, togo: 10, los: 64, ballX: CENTER_X, quarter: "Q4", clock: "4:12", score: -3, us: 20, them: 23, runCredibility: 0.6 };
  const rng = createRng("end-zone-scoring-opp-36");
  let sc4 = null;
  let throws = null;
  for (let i = 0; i < 40 && !throws; i++) {
    sc4 = buildScenario(rng, sit, DEC23_DAILY.knobs, { book: "mccarthy" });
    const found = [];
    for (const tc of cases) {
      const game = gameFor(tc, sc4);
      const { trace } = runFlowSnap(envFor(tc), game, sc4, { targetId: "o_Z", throwType: tc.throwType, tThrow: Infinity });
      const pick = trace.hutTicks.length ? findTouchdownThrow(game, sc4, trace.hutTicks, { throwType: tc.throwType, times: [2.6, 2.2, 3.0, 1.85] }) : null;
      if (!pick) break;
      found.push(pick);
    }
    if (found.length === cases.length) throws = found;
  }
  assert.ok(throws, "a snap from OPP 36 has a touchdown throw in both games");
  const toGoal = GOAL_OPP - sc4.los;
  assert.equal(toGoal, 36);

  for (const [i, tc] of cases.entries()) {
    const game = gameFor(tc, sc4);
    const env = envFor(tc);
    const over = 9.2;
    missOn(env.flow, env.app, over);
    const { state, entry, trace } = runFlowSnap(env, game, sc4, { targetId: throws[i].targetId, throwType: tc.throwType, atTick: throws[i].throwTick });
    const raw = runRawSnap(game, sc4, trace);
    raw.result = miss(raw.result, over);
    assert.equal(raw.result.kind, "complete", `${tc.label}: ${throws[i].targetId} completes the catch`);
    assert.ok(!raw.result.td, `${tc.label}: raw result missed the touchdown`);
    assert.ok(raw.los + raw.result.yards > GOAL_OPP, `${tc.label}: raw result counted yards past the goal line (${raw.result.yards})`);
    const rawGrade = gradeSnap(raw);

    // Result, yards, touchdown count, passer rating, shared text
    assert.equal(state.result.td, true, `${tc.label}: result marked td`);
    assert.equal(state.result.yards, toGoal, `${tc.label}: yards capped to goal line (${toGoal})`);
    assert.equal(entry.firstDown, false, `${tc.label}: touchdown is not flagged firstDown`);
    assert.equal(entry.grade.play, rawGrade.play, `${tc.label}: play grade unchanged`);
    assert.equal(entry.grade.notes[0], "Touchdown!", `${tc.label}: result card leads with Touchdown!`);
    assert.ok(!entry.grade.notes.some((n) => /Moves the chains/.test(n)), `${tc.label}: no Moves the chains note`);
    assert.equal(game.stats.td, 1, `${tc.label}: touchdown count incremented`);
    assert.equal(game.stats.yds, toGoal, `${tc.label}: game yards equals yards to goal line`);
    assert.equal(game.rating, passerRating(game.stats), `${tc.label}: game rating matches passerRating`);
    assert.ok(game.rating > passerRating({ ...game.stats, td: 0, yds: raw.result.yards }), `${tc.label}: TD raises passer rating`);
    assert.equal(env.ui.shareText(game), `rating ${game.rating.toFixed(1)}`, `${tc.label}: shared text reflects updated rating`);

    // Banner, events, crowd
    assert.ok(env.seen.banners.some((b) => b.text === "Touchdown"), `${tc.label}: Touchdown banner shown`);
    assert.ok(env.events.log.some((e) => e.name === EV.TOUCHDOWN), `${tc.label}: EV.TOUCHDOWN emitted`);
    assert.ok(!env.events.log.some((e) => e.name === EV.FIRST_DOWN), `${tc.label}: EV.FIRST_DOWN not emitted`);
    const resEv = env.events.log.find((e) => e.name === EV.RESULT);
    assert.equal(resEv.detail.td, true);
    assert.equal(resEv.detail.yards, toGoal);
    assert.equal(env.seen.cheers.at(-1), 1, `${tc.label}: full touchdown cheer`);
    assert.equal(env.seen.audioReacts.at(-1)?.kind, "td", `${tc.label}: crowd audio reacts to touchdown`);

    // First Person yardage HUD
    const yd = yardageState(state, { entry });
    assert.equal(yd.yards, toGoal, `${tc.label}: yardage HUD number matches yards to goal line`);
    assert.equal(yd.text, `+${toGoal}`, `${tc.label}: yardage HUD text`);
    assert.equal(yd.tag, "TOUCHDOWN", `${tc.label}: yardage HUD tag`);
    assert.equal(yd.tone, "td", `${tc.label}: yardage HUD tone`);
  }
});

test("multi-snap sweep: every ended play through snap-flow satisfies the goal-line rule with unchanged play grades", () => {
  const books = ["mccarthy", "mcvay", "shanahan", "reid", "johnson"];
  const targets = ["o_X", "o_Z", "o_Y", "o_H", "o_RB"];
  const timings = [1.2, 1.85, 2.4];
  const hashes = [HASH_LEFT, CENTER_X, HASH_RIGHT];
  const rng = createRng("end-zone-scoring-sweep-v1");

  // Build 50 diverse snaps across all 5 playbooks spanning red zone, high red
  // zone, and deep-shot yard lines, plus the Dec 23 McCarthy Daily's 5 snaps.
  const snaps = DEC23_DAILY.scenarios.map((sc) => ({ book: "mccarthy", sc }));
  for (let i = 0; i < 50; i++) {
    const book = books[i % books.length];
    const los = [62, 68, 74, 80, 85, 88, 91, 94, 96, 98][i % 10];
    const down = (i % 3) + 1;
    const togo = Math.min(GOAL_OPP - los, down === 1 ? 10 : [4, 7, 10][i % 3]);
    const sit = {
      daily: true,
      weather: { kind: "clear", mph: 3, wind: { x: 0, y: 0 } },
      down,
      togo,
      los,
      ballX: hashes[i % hashes.length],
      quarter: "Q4",
      clock: "4:12",
      score: -3,
      us: 20,
      them: 23,
      runCredibility: 0.6,
    };
    snaps.push({ book, sc: buildScenario(rng, sit, KNOBS, { book }) });
  }

  let totalPlays = 0;
  let endZoneFixed = 0;
  let endZoneAlreadyTd = 0;
  let shortCompletions = 0;
  let nonGainPlays = 0;
  let toeTapsInEndZone = 0;
  let played = 0;

  for (const { book, sc } of snaps) {
    const baseOptions = { dateKey: "2026-12-23", playbook: book, terminology: "book", asyncAnalyze: true };
    for (const mode of [
      { snapOptions: null, throwType: null },
      { snapOptions: { ...SNAP_OPTIONS, playerEyes: true }, throwType: "lob" },
    ]) {
      for (const targetId of targets) {
        for (const tThrow of timings) {
          const opts = { ...baseOptions, ...(mode.snapOptions ? { snapOptions: mode.snapOptions } : null) };
          const game = makeFreshGame(KNOBS, opts, [sc]);
          const env = makeFlowEnv({ playbook: book, dateKey: "2026-12-23", snapOptions: mode.snapOptions });
          const staged = played++ % 2 === 1;
          const over = [0, 0.4, 3.5, 8][(played >> 1) % 4];
          if (staged) missOn(env.flow, env.app, over);
          const { state, entry, trace } = runFlowSnap(env, game, sc, { targetId, throwType: mode.throwType, tThrow });
          if (state.phase !== "dead" || !state.result) continue;
          const raw = runRawSnap(game, sc, trace);
          assert.equal(raw.phase, "dead");
          if (staged) raw.result = miss(raw.result, over);
          const rawRes = { ...raw.result };
          const rawGrade = gradeSnap(raw);
          assert.ok(entry, "every ended snap is recorded");
          totalPlays++;

          const r = state.result;
          const gainKind = rawRes.kind === "complete" || rawRes.kind === "scramble" || rawRes.kind === "run";
          const toGoal = Math.round((GOAL_OPP - state.los) * 10) / 10;

          if (gainKind && !rawRes.turnover && !rawRes.fumble) {
            if (state.los + rawRes.yards >= GOAL_OPP - 1e-9) {
              assert.equal(r.td, true, `${book} los=${state.los} ${targetId} t=${tThrow}: must be TD`);
              assert.equal(r.yards, toGoal, `${book} los=${state.los} ${targetId} t=${tThrow}: yards must equal toGoal`);
              assert.equal(entry.firstDown, false);
              assert.ok(!entry.grade.notes.some((n) => /Moves the chains/.test(n)));
              if (rawRes.kind === "complete") {
                assert.equal(entry.grade.notes[0], "Touchdown!");
                assert.equal(entry.grade.play, rawGrade.play, "play grade must be unchanged");
                assert.equal(game.stats.td, 1);
                assert.equal(game.stats.yds, toGoal);
              } else if (rawRes.kind === "run") {
                assert.equal(entry.grade.label, "Touchdown");
                assert.equal(entry.grade.play, rawGrade.play, "play grade must be unchanged");
              } else if (rawRes.kind === "scramble") {
                assert.match(entry.grade.notes[0], /touchdown/i);
              }
              const yd = yardageState(state, { entry });
              assert.equal(yd.td, true);
              assert.equal(yd.tag, "TOUCHDOWN");
              assert.equal(yd.yards, Math.round(toGoal));
              assert.equal(env.seen.cheers.at(-1), 1);
              assert.equal(env.seen.audioReacts.at(-1)?.kind, "td");
              if (!rawRes.td) endZoneFixed++;
              else endZoneAlreadyTd++;
              if (rawRes.oob) toeTapsInEndZone++;
            } else {
              assert.ok(!r.td, `${book} los=${state.los} ${targetId} t=${tThrow}: short of goal line must not be TD`);
              assert.equal(r.yards, rawRes.yards, "short of goal line must keep exact yards");
              assert.equal(entry.grade.play, rawGrade.play, "play grade must be unchanged");
              if (rawRes.kind === "complete") shortCompletions++;
            }
          } else {
            assert.ok(!r.td, "turnovers, sacks, and incompletions must never be TD");
            assert.equal(r.yards, rawRes.yards);
            assert.equal(entry.grade.play, rawGrade.play);
            nonGainPlays++;
          }
        }
      }
    }
  }

  assert.ok(totalPlays >= 500, `expected broad multi-snap sweep (ran ${totalPlays} plays)`);
  assert.ok(endZoneFixed >= 25, `expected many engine misses, real or staged, to be fixed (fixed ${endZoneFixed})`);
  assert.ok(shortCompletions >= 100, `expected many short-of-line completions checked (checked ${shortCompletions})`);
  assert.ok(nonGainPlays >= 100, `expected many interceptions/incompletions/sacks checked (checked ${nonGainPlays})`);
  assert.ok(endZoneAlreadyTd + endZoneFixed >= 40, `expected end-zone TDs checked (total=${endZoneAlreadyTd + endZoneFixed}, toeTaps=${toeTapsInEndZone})`);
});

test("QB scramble slide at or past the goal line scores a touchdown via flow.act({ type: 'slide' })", () => {
  const sc = { ...DEC23_DAILY.scenarios[3], los: 92, togo: 8 };

  // Slide past the goal line -> TD, yards capped at 8
  {
    const env = makeFlowEnv({ playbook: "mccarthy", dateKey: "2026-12-23" });
    const game = makeFreshGame(DEC23_DAILY.knobs, DEC23_REQ.options, [sc]);
    env.app.game = game;
    env.flow.startPreparedSnap(game, sc, { huddle: false });
    let clockMs = 0;
    for (let i = 0; i < 300 && env.app.state.phase === "presnap"; i++) {
      env.flow.doSnap();
      clockMs += 1000 * DT;
      env.flow.tick(DT, clockMs);
    }
    const s = env.app.state;
    s.scramble = true;
    s.qbRunner = true;
    s.qb.y = 101.4;
    const ok = env.flow.act({ type: "slide" });
    assert.equal(ok, true);
    assert.equal(s.phase, "dead");
    assert.equal(s.result.td, true);
    assert.equal(s.result.yards, 8);
    clockMs += 1000 * DT;
    env.flow.tick(DT, clockMs);
    assert.equal(env.app.lastEntry.firstDown, false);
    assert.equal(env.seen.audioReacts.at(-1)?.kind, "td");
    const yd = yardageState(s, { entry: env.app.lastEntry });
    assert.equal(yd.yards, 8);
    assert.equal(yd.tag, "TOUCHDOWN");
  }

  // Slide short of the goal line -> not a TD, yards unchanged
  {
    const env = makeFlowEnv({ playbook: "mccarthy", dateKey: "2026-12-23" });
    const game = makeFreshGame(DEC23_DAILY.knobs, DEC23_REQ.options, [sc]);
    env.app.game = game;
    env.flow.startPreparedSnap(game, sc, { huddle: false });
    let clockMs = 0;
    for (let i = 0; i < 300 && env.app.state.phase === "presnap"; i++) {
      env.flow.doSnap();
      clockMs += 1000 * DT;
      env.flow.tick(DT, clockMs);
    }
    const s = env.app.state;
    s.scramble = true;
    s.qbRunner = true;
    s.qb.y = 99.4;
    const ok = env.flow.act({ type: "slide" });
    assert.equal(ok, true);
    assert.equal(s.phase, "dead");
    assert.ok(!s.result.td);
    assert.equal(s.result.yards, 7.4);
  }
});

test("Situations: end-zone catch credits only yards to goal line and never shows Moves the chains beside Touchdown!", async () => {
  const open = (seed, asyncAnalyze = false) => {
    const sitHooks = {};
    const env = makeFlowEnv({ playbook: "shanahan", dateKey: "2026-12-23", sitHooks });
    const sitCtrl = createSituationsController({ app: env.app, flow: env.flow, prefs: env.prefs, ui: env.ui });
    Object.assign(sitHooks, {
      tickPresnap: sitCtrl.tickPresnap,
      applyCommandCost: sitCtrl.applyCommandCost,
      onBeforeSnap: sitCtrl.onBeforeSnap,
      onSnapCompleted: sitCtrl.onSnapCompleted,
    });
    const game = sitCtrl.start("2003-mnf-colts-down-21-bucs", { seed, asyncAnalyze });
    return { env, game, sc: env.app.scenario };
  };

  // Play the snap live through Situations + snap-flow and record the exact tick trace
  const play = (env, pick) => {
    let clockMs = 0;
    let tick = 0;
    const hutTicks = [];
    let throwTick = -1;
    for (let i = 0; i < 1000 && !env.app.recorded; i++) {
      const s = env.app.state;
      if (s.phase === "presnap") {
        const hutsBefore = s.huts;
        env.flow.doSnap();
        if (s.huts !== hutsBefore || s.phase === "live") hutTicks.push(tick);
      } else if (!pick) {
        break;
      } else if (tick === pick.throwTick && s.phase === "live") {
        env.flow.throwTo(pick.targetId, "lob");
        throwTick = tick;
      }
      clockMs += 1000 * DT;
      env.flow.tick(DT, clockMs);
      env.flow.pumpEvents();
      tick++;
    }
    return { hutTicks, throwTick };
  };

  // The first deal of this situation with a touchdown lob on its opening snap.
  let seed = null;
  let pick = null;
  for (let i = 0; i < 20 && !pick; i++) {
    seed = i ? `2003-mnf-colts-down-21-bucs:${i}` : "2003-mnf-colts-down-21-bucs:2026-12-23";
    const probe = open(seed, true);
    const { hutTicks } = play(probe.env, null);
    if (hutTicks.length) pick = findTouchdownThrow(probe.game, probe.sc, hutTicks, { throwType: "lob" });
  }
  assert.ok(pick, "an opening snap of 2003 Colts-Bucs has a touchdown lob");

  const { env, game, sc } = open(seed);
  assert.equal(sc.los, 88, "2003 Colts-Bucs starts at OPP 12 (los = 88)");
  const toGoal = GOAL_OPP - sc.los;
  const over = 7;
  missOn(env.flow, env.app, over);
  const { hutTicks, throwTick } = play(env, pick);
  if (sc.analysisPromise) await sc.analysisPromise;
  await Promise.resolve();

  // Confirm the raw result on the exact same ticks has yards well past the goal line without td
  const raw = runRawSnap(game, sc, { hutTicks, throwTick, targetId: pick.targetId, throwType: "lob", lookOnLive: true });
  raw.result = miss(raw.result, over);
  assert.equal(raw.result.kind, "complete");
  assert.ok(!raw.result.td, "raw result missed the TD on this Situations snap");
  assert.ok(raw.result.yards > toGoal + 5, `raw result over-counted yards (${raw.result.yards} vs ${toGoal})`);
  const rawGrade = gradeSnap(raw);

  const s = env.app.state;
  const entry = env.app.lastEntry;
  const series = game.sitGame.series;
  assert.equal(s.result.td, true);
  assert.equal(s.result.yards, toGoal, "result yards capped at distance to goal line");
  assert.equal(series.plays.at(-1).gained, toGoal, "series play log credits only yards to goal line");
  assert.equal(game.stats.yds, toGoal, "game stats yards equals yards to goal line");
  assert.equal(game.stats.td, 1, "touchdown counted once (not doubled)");
  assert.equal(game.rating, passerRating(game.stats));
  assert.equal(entry.firstDown, false);
  assert.equal(entry.grade.play, rawGrade.play, "play grade unchanged");
  assert.equal(entry.grade.notes[0], "Touchdown!");
  assert.ok(!entry.grade.notes.some((n) => /Moves the chains/.test(n)), `no Moves the chains note beside Touchdown! (got ${JSON.stringify(entry.grade.notes)})`);
  assert.ok(series.pendingTry || (series.over && series.over.kind === "td"), "Situations awarded the touchdown");

  // Rounded-yard TD in Situations also strips "Moves the chains" beside "Touchdown!"
  const sitHooks2 = {};
  const env2 = makeFlowEnv({ playbook: "mccarthy", dateKey: "2026-12-23", sitHooks: sitHooks2 });
  const sitCtrl2 = createSituationsController({ app: env2.app, flow: env2.flow, prefs: env2.prefs, ui: env2.ui });
  const g2 = sitCtrl2.start("sb34-titans-one-yard-short", { seed: "rounded-td-chains", asyncAnalyze: true });
  g2.sitGame.series.los = 89;
  g2.sitGame.series.togo = 10;
  env2.app.state.phase = "dead";
  env2.app.state.t = 3.0;
  env2.app.state.result = { kind: "complete", yards: 10.6, td: false, t: 3.0 };
  g2.stats.att = 1;
  g2.stats.comp = 1;
  g2.stats.yds = 10.6;
  const roundedEntry = {
    result: env2.app.state.result,
    grade: { play: 1, notes: ["Moves the chains: +11.", "Good timing."] },
    firstDown: true,
  };
  sitCtrl2.onSnapCompleted(roundedEntry);
  assert.equal(env2.app.state.result.td, true);
  assert.equal(roundedEntry.firstDown, false);
  assert.equal(roundedEntry.grade.notes[0], "Touchdown!");
  assert.ok(!roundedEntry.grade.notes.some((n) => /Moves the chains/.test(n)), `rounded TD scrubbed Moves the chains (got ${JSON.stringify(roundedEntry.grade.notes)})`);
  assert.ok(roundedEntry.grade.notes.includes("Good timing."), "other notes preserved");

  // 2-point conversion end-zone catch credits only 2 yards and converts to "2-Pt conversion good!"
  const sitHooks3 = {};
  const env3 = makeFlowEnv({ playbook: "mccarthy", dateKey: "2026-12-23", sitHooks: sitHooks3 });
  const sitCtrl3 = createSituationsController({ app: env3.app, flow: env3.flow, prefs: env3.prefs, ui: env3.ui });
  const g3 = sitCtrl3.start("2023-mnf-titans-down-14-dolphins", { seed: "two-pt-ez", asyncAnalyze: false });
  env3.app.state.phase = "dead";
  env3.app.state.t = 3.0;
  env3.app.state.result = { kind: "complete", yards: 75, td: true, t: 3.0 };
  sitCtrl3.onSnapCompleted({ result: env3.app.state.result, grade: { play: 1, notes: ["Touchdown!"] } });
  sitCtrl3.chooseTry("two");
  assert.equal(env3.app.scenario.isTwoPt, true);
  assert.equal(env3.app.state.los, 98);
  env3.app.state.phase = "dead";
  env3.app.state.result = { kind: "complete", catcher: "o_Z", yards: 6.4, by: "d_RCB", t: 2.1 };
  scoreGoalLine(env3.app.state);
  assert.equal(env3.app.state.result.td, true);
  assert.equal(env3.app.state.result.yards, 2);
  const twoPtEntry = {
    result: env3.app.state.result,
    grade: { play: 0.5, label: "Touchdown", notes: ["Touchdown!"] },
    firstDown: false,
  };
  sitCtrl3.onSnapCompleted(twoPtEntry);
  assert.deepEqual(twoPtEntry.twoPt, { good: true });
  assert.equal(twoPtEntry.grade.label, "2-Pt Good");
  assert.equal(twoPtEntry.grade.notes[0], "2-Pt conversion good!");
  assert.ok(!twoPtEntry.grade.notes.some((n) => /Moves the chains/.test(n)));
});
