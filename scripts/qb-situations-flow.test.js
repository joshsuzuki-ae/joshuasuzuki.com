import test from "node:test";
import assert from "node:assert/strict";
import { createGameEvents } from "../qb/js/app/game-events.js";
import { createSnapFlow } from "../qb/js/app/snap-flow.js";
import { createSituationsController } from "../qb/js/app/situations-flow.js";
import { situationClockTools } from "../qb/js/ui/situations-ui.js";
import { SITUATIONS } from "../qb/js/sim/situations.js";
import { resolveTheme, situationRoad, teamByCode } from "../qb/js/render/teams.js";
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
  const log = { barks: [], banners: [], summaries: 0, lowerThirds: [], analyzed: [] };
  const events = createGameEvents();
  const prefs = { playbook: "shanahan", terminology: "book", huddleStyle: "standard" };
  const oracle = {
    daily: () => Promise.resolve({ scenarios: [], weather: null }),
    analyze: (setup) => {
      log.analyzed.push(setup);
      return Promise.resolve(analyzeSnap(setup));
    },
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

test("Situations flow forwards opts.snapOptions into createGame, snap setup, and oracle keying", () => {
  const { app, sitCtrl, log } = makeHarness();
  const snapOptions = { protectionCalls: true, scramble: true, fullCall: true, playerEyes: true };
  const game = sitCtrl.start("sb36-patriots-no-timeouts-fg", { seed: "test-fp-opts", asyncAnalyze: false, snapOptions });
  assert.deepEqual(game.options.snapOptions, snapOptions, "opts.snapOptions stored on game.options");
  assert.equal(app.state.setup.protectionCalls, true, "live snap gets protectionCalls");
  assert.equal(app.state.setup.scramble, true, "live snap gets scramble");
  assert.equal(app.state.setup.fullCall, true, "live snap gets fullCall");
  assert.equal(app.state.setup.playerEyes, true, "live snap gets playerEyes");
  assert.equal(log.analyzed.length, 1, "oracle analyzed prepared snap");
  assert.equal(log.analyzed[0].protectionCalls, true, "oracle keys under protectionCalls");
  assert.equal(log.analyzed[0].scramble, true, "oracle keys under scramble");
  assert.equal(log.analyzed[0].fullCall, true, "oracle keys under fullCall");
  assert.equal(log.analyzed[0].playerEyes, false, "oracle keys with engine working eyes");

  const plain = makeHarness();
  const baseGame = plain.sitCtrl.start("sb36-patriots-no-timeouts-fg", { seed: "test-plain", asyncAnalyze: false });
  assert.equal(baseGame.options.snapOptions, undefined, "QB1 default leaves snapOptions unset");
});

test("situationClockTools defaults tempo shortcut to M and honours custom tempoKey (e.g. T for first person)", () => {
  class FakeNode {
    constructor(tag, text = "") {
      this.tag = tag;
      this.textContent = text;
      this.children = [];
      this.attrs = {};
      this.style = { setProperty() {} };
      this.dataset = {};
    }
    setAttribute(k, v) { this.attrs[k] = v; }
    addEventListener() {}
    append(...nodes) { this.children.push(...nodes); }
  }
  const prevDoc = globalThis.document;
  const prevNode = globalThis.Node;
  globalThis.Node = FakeNode;
  globalThis.document = {
    createElement: (tag) => new FakeNode(tag),
    createTextNode: (t) => new FakeNode("#text", t),
  };
  try {
    const { sitCtrl } = makeHarness();
    sitCtrl.start("sb36-patriots-no-timeouts-fg", { seed: "test-tempo-key", asyncAnalyze: false });
    const tempoKeyOf = (tools) => {
      const buttons = tools[0].children;
      const tempoBtn = buttons.find((b) => b.children.some((c) => c.tag === "#text" && /^Tempo:/.test(c.textContent)));
      assert.ok(tempoBtn, "tempo button rendered");
      const k = tempoBtn.children.find((c) => c.tag === "kbd");
      return k ? k.textContent : null;
    };
    assert.equal(tempoKeyOf(situationClockTools(sitCtrl, { phase: "presnap" })), "M", "defaults to M");
    assert.equal(tempoKeyOf(situationClockTools(sitCtrl, { phase: "presnap", tempoKey: "T" })), "T", "honours custom tempoKey");

    // Coach's call wording for FG (G) and punt (U).
    const s = sitCtrl.availableActions().series;
    s.down = 4;
    s.los = 65;
    const fourthTools = situationClockTools(sitCtrl, { phase: "presnap" });
    const btns = fourthTools[0].children;
    const fgBtn = btns.find((b) => b.children.some((c) => c.tag === "kbd" && c.textContent === "G"));
    const puntBtn = btns.find((b) => b.children.some((c) => c.tag === "kbd" && c.textContent === "U"));
    assert.ok(fgBtn, "FG button keeps key G");
    assert.ok(puntBtn, "Punt button keeps key U");
    const textOf = (b) => b.children.filter((c) => c.tag === "#text").map((c) => c.textContent).join("");
    assert.match(textOf(fgBtn), /Coach's call:.*FG/, "FG worded as coach's call");
    assert.match(textOf(puntBtn), /Coach's call: punt/, "punt worded as coach's call");
  } finally {
    globalThis.document = prevDoc;
    globalThis.Node = prevNode;
  }
});

test("Every Situation resolves both teams in their own colors, including historical franchises (STL, LA)", () => {
  for (const sit of SITUATIONS) {
    const off = teamByCode(sit.offense);
    const def = teamByCode(sit.defense);
    assert.ok(off, `${sit.id}: offense ${sit.offense} resolves`);
    assert.ok(def, `${sit.id}: defense ${sit.defense} resolves`);
    const road = situationRoad(sit);
    const th = resolveTheme({ team: sit.offense, opponent: sit.defense, seedKey: sit.id, road });
    assert.equal(th.offense.team, off.abbr, `${sit.id}: offense uniform matches ${off.abbr}`);
    assert.equal(th.defense.team, def.abbr, `${sit.id}: defense uniform matches ${def.abbr}`);
    assert.notEqual(th.offense.jersey, th.defense.jersey, `${sit.id}: contrasting home/away jerseys`);
  }
  const kcBuf = SITUATIONS.find((s) => s.id === "2021-div-chiefs-13-seconds-fg");
  const kcTheme = resolveTheme({ team: kcBuf.offense, opponent: kcBuf.defense, seedKey: kcBuf.id, road: situationRoad(kcBuf) });
  assert.equal(kcTheme.home.abbr, "KC");
  assert.equal(kcTheme.away.abbr, "BUF");
  assert.equal(kcTheme.offense.jersey, "#E31837", "KC wears red at home");
  assert.equal(kcTheme.defense.jersey, "#F3F2EE", "BUF wears white away");

  const tenStl = SITUATIONS.find((s) => s.id === "sb34-titans-one-yard-short");
  const stlTheme = resolveTheme({ team: tenStl.offense, opponent: tenStl.defense, seedKey: tenStl.id, road: situationRoad(tenStl) });
  assert.equal(stlTheme.home.abbr, "STL");
  assert.equal(stlTheme.home.label, "St. Louis");
  assert.equal(stlTheme.away.abbr, "TEN");
  assert.equal(stlTheme.defense.jersey, "#003594", "STL wears royal blue at home");
  assert.equal(stlTheme.offense.jersey, "#F3F2EE", "TEN wears white away");
});
