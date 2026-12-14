import test from "node:test";
import assert from "node:assert/strict";
import { createGameEvents } from "../qb/js/app/game-events.js";
import { createSnapFlow } from "../qb/js/app/snap-flow.js";
import { createSituationsController } from "../qb/js/app/situations-flow.js";
import { analyzeSnap } from "../qb/js/sim/oracle.js";
import { createTendencies } from "../qb/js/app/tendencies.js";

function makeHarness() {
  const app = {
    game: null,
    state: null,
    scenario: null,
    knobs: null,
    huddle: false,
    paused: false,
    frames: [],
    replay: null,
    eventsSeen: 0,
    lastPhase: null,
    lastEntry: null,
    menu: null,
  };
  const log = { barks: [], banners: [], summaries: 0, lowerThirds: [] };
  const events = createGameEvents();
  const prefs = { playbook: "shanahan", terminology: "book", huddleStyle: "standard" };
  const oracle = {
    daily: () => Promise.resolve({ scenarios: [], weather: null }),
    analyze: (setup) => Promise.resolve(analyzeSnap(setup)),
    replace: () => Promise.resolve(null),
  };
  const noop = () => {};
  const fakeClock = { now: () => 0, later: () => 1, cancel: noop };
  let sitCtrl = null;
  const sitHooks = {
    tickPresnap: (dt) => sitCtrl && sitCtrl.tickPresnap(dt),
    applyCommandCost: (d) => sitCtrl && sitCtrl.applyCommandCost(d),
    onSnapCompleted: (e) => sitCtrl && sitCtrl.onSnapCompleted(e),
  };
  const ui = {
    refresh: noop,
    closeMenu: noop,
    loading: noop,
    loaded: noop,
    gameReady: noop,
    summary: noop,
    situationSummary: () => (log.summaries += 1),
    snapStarting: noop,
    snapStarted: noop,
    bark: (t) => log.barks.push(t),
    banner: (t, tone) => log.banners.push([t, tone]),
    shake: noop,
    cheer: noop,
    lowerThird: (e) => log.lowerThirds.push(e),
    dots: noop,
    replayStarted: noop,
    tape: noop,
    radio: { call: noop, relay: noop, said: noop, cut: noop, hide: noop },
  };
  const flow = createSnapFlow({
    app,
    events,
    oracle,
    sitHooks,
    prefs,
    savePrefs: noop,
    tendencies: createTendencies(),
    dateKey: "2026-04-17",
    ui,
    clock: fakeClock,
  });
  sitCtrl = createSituationsController({ app, flow, prefs, ui });
  return { app, flow, sitCtrl, log };
}

test("Situations flow runs two-minute drill with live clock, timeout/spike/FG, and final summary", () => {
  const { app, sitCtrl, log } = makeHarness();
  const game = sitCtrl.start("sb36-patriots-no-timeouts-fg", { seed: "test-sb36", asyncAnalyze: false });
  assert.equal(game.mode, "situation");
  assert.equal(game.total, Infinity);
  assert.equal(game.tempo, true, "two-minute starts in hurry-up tempo");
  assert.ok(app.state && app.state.clockCtx, "clockCtx attached to snap state");
  assert.equal(app.state.clockCtx.series.clock, 81);
  assert.equal(app.state.clockCtx.series.timeouts, 0);

  // Move ball into FG range and kick walk-off FG with 4 seconds left.
  game.sitGame.series.los = 70;
  game.sitGame.series.clock = 4;
  game.sitGame.series.running = false;
  sitCtrl.doFieldGoal();
  assert.ok(game.sitGame.series.over, "series ended on FG");
  assert.equal(game.sitGame.series.clock, 0, "5-s FG expired 4-s clock");
  const step = sitCtrl.advancePossessionStep({ onside: false });
  assert.equal(step.kind, "final");
  assert.equal(game.over, true);
  assert.equal(log.summaries, 1, "final summary opened");
});

test("Situations flow runs four-minute run-out in huddle tempo with kneels and victory detection", () => {
  const { app, sitCtrl } = makeHarness();
  const game = sitCtrl.start("2003-div-patriots-138-edge", { seed: "test-2003", asyncAnalyze: false });
  assert.equal(game.tempo, false, "run-out starts in normal huddle tempo");
  const s = game.sitGame.series;
  // Set up clean 1st & 10 victory kneel-out spot (1:15, 0 def TOs).
  s.down = 1;
  s.clock = 75;
  s.oppTimeouts = 0;
  s.running = false;
  assert.equal(sitCtrl.availableActions().canKneelOut, true);
  // Three kneels run out the clock to 0:00 and win the game.
  for (let i = 0; i < 4 && !game.over; i++) sitCtrl.doKneel();
  assert.equal(game.over, true);
  assert.equal(game.sitGame.over.achieved, true);
  assert.equal(game.sitGame.over.status, "win");
});

test("Situations flow runs multi-possession comeback with live 2-point snap and between-possessions recap", () => {
  const { app, sitCtrl } = makeHarness();
  const game = sitCtrl.start("2023-mnf-titans-down-14-dolphins", { seed: "test-ten-mia", asyncAnalyze: false });
  const s = game.sitGame.series;

  // Simulate completing a touchdown pass on the current snap.
  app.state.phase = "dead";
  app.state.t = 5;
  app.state.result = { kind: "complete", yards: 75, td: true, t: 5 };
  sitCtrl.onSnapCompleted(null);
  assert.ok(s.pendingTry, "TD opens Try choice");
  assert.equal(s.us, 19);

  // Go for 2 launches a live untimed snap at the opponent 2-yard line.
  sitCtrl.chooseTry("two");
  assert.equal(game.pendingTwoPt, true);
  assert.equal(app.state.los, 98);
  assert.ok(!app.state.clockCtx, "untimed Try has no clockCtx");

  // Complete the 2-point try.
  app.state.phase = "dead";
  app.state.result = { kind: "complete", yards: 2, td: true, t: 2.5 };
  sitCtrl.onSnapCompleted(null);
  assert.equal(game.pendingTwoPt, false);
  assert.equal(s.us, 21);
  assert.equal(s.over.kind, "td");

  // Kickoff + opponent possession yields a between-possessions recap or final.
  const step = sitCtrl.advancePossessionStep({ onside: false });
  assert.ok(step.kind === "nextPossession" || step.kind === "final");
  if (step.kind === "nextPossession") {
    assert.ok(game.recap, "recap card shown before next possession");
    assert.ok(step.opponentDrive, "opponent possession simulated");
    sitCtrl.nextSnap();
    assert.equal(game.recap, null, "Space dismisses recap and launches possession 2");
    assert.equal(game.sitGame.possession, 2);
  }
});

test("Situations flow enforces NFL delay of game with 10-second runoff inside 2MW", () => {
  const { app, sitCtrl } = makeHarness();
  const game = sitCtrl.start("sb36-patriots-no-timeouts-fg", { seed: "test-delay", asyncAnalyze: false });
  const s = game.sitGame.series;
  s.clock = 50;
  s.running = true;
  s.twoMinute = true;
  s.playClock = 2;

  sitCtrl.tickPresnap(3);
  assert.equal(app.state.result.kind, "delay");
  assert.equal(s.clock, 38, "2 s tick + 10 s runoff = 38 s left");
  assert.equal(s.playClock, 30, "Rule 4-6-3(c): 30-second play clock after 10-s runoff");
  assert.equal(game.snaps.length, 1, "delay snap recorded and graded");
  assert.ok(game.snaps[0].grade.play <= -0.5, "delay graded negatively");
});

test("Situations flow stops clock on sideline out-of-bounds completion inside Q4 5:00 window", () => {
  const { app, sitCtrl } = makeHarness();
  const game = sitCtrl.start("sb36-patriots-no-timeouts-fg", { seed: "test-oob", asyncAnalyze: false });
  const s = game.sitGame.series;
  app.state.phase = "dead";
  app.state.t = 4;
  app.state.ball = { x: 0.6, y: s.los + 12 };
  app.state.result = { kind: "complete", yards: 12, td: false, t: 4 };
  sitCtrl.onSnapCompleted(null);
  assert.equal(s.running, false, "sideline catch inside 5:00 stops the clock");
  assert.equal(game.needRunoff, false, "no between-play runoff when clock stopped OOB");
});
