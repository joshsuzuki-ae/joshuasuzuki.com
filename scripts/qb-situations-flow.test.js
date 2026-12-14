import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createGameEvents } from "../qb/js/app/game-events.js";
import { createSnapFlow } from "../qb/js/app/snap-flow.js";
import { callProfile, createSituationsController } from "../qb/js/app/situations-flow.js";
import { situationClockTools, situationPickerModal, situationScorebug, situationSideCard, situationSummaryModal } from "../qb/js/ui/situations-ui.js";
import { SITUATIONS, startSituation } from "../qb/js/sim/situations.js";
import { PLAYBOOK_ORDER, pickBookPlay } from "../qb/js/sim/playbooks.js";
import { FORMATIONS, CONCEPTS } from "../qb/js/sim/offense.js";
import { buildScenario, createGame, snapSetup } from "../qb/js/sim/game.js";
import { createSnap } from "../qb/js/sim/engine.js";
import { createRng } from "../qb/js/sim/rng.js";
import { KNOBS, ROAD_CROWD_NOISE } from "../qb/js/sim/knobs.js";
import { resolveTheme, situationNeutralSite, situationRoad, teamByCode } from "../qb/js/render/teams.js";
import { analyzeSnap } from "../qb/js/sim/oracle.js";
import { createTendencies } from "../qb/js/app/tendencies.js";
import { callClipGroups } from "../qb/js/audio/lexicon.js";
import { relayId } from "../qb/js/audio/plan.js";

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
  const log = { barks: [], banners: [], activeBanner: null, summaries: 0, lowerThirds: [], analyzed: [] };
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
    onBeforeSnap: () => sitCtrl && sitCtrl.onBeforeSnap(),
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
    snapStarting: () => (log.activeBanner = null),
    snapStarted: noop,
    bark: (t) => log.barks.push(t),
    banner: (t, tone) => ((log.activeBanner = t), log.banners.push([t, tone])),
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
    assert.match(textOf(fgBtn), /\d+-yd FG \(\d+%\)/, "FG uses concise label without Coach's call prefix");
    assert.doesNotMatch(textOf(fgBtn), /Coach's call/i);
    assert.match(textOf(puntBtn), /^Punt/, "punt uses concise label without Coach's call prefix");
    assert.doesNotMatch(textOf(puntBtn), /Coach's call/i);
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

function withFakeDom(fn) {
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
  const allText = (node) => {
    if (!node) return "";
    if (Array.isArray(node)) return node.map(allText).join(" ");
    if (typeof node === "string") return node;
    const own = node.textContent || "";
    const kids = node.children ? node.children.map(allText).join(" ") : "";
    return [own, kids].filter(Boolean).join(" ");
  };
  try {
    return fn({ allText });
  } finally {
    globalThis.document = prevDoc;
    globalThis.Node = prevNode;
  }
}

test("Situations playtest regressions: live 2-pt snap is snappable, uses goal-line concept, hides clock tools, and excludes NFL QB stats", () => {
  const { app, flow, sitCtrl } = makeHarness();
  const game = sitCtrl.start("2023-mnf-titans-down-14-dolphins", { seed: "test-2pt-fix", asyncAnalyze: false });
  const s = game.sitGame.series;

  // Score a TD to open Try choice.
  app.state.phase = "dead";
  app.state.t = 4;
  app.state.result = { kind: "complete", yards: 75, td: true, t: 4 };
  sitCtrl.onSnapCompleted(null);
  assert.equal(sitCtrl.availableActions().pendingTry, true);

  const statsBefore = { ...game.stats };
  sitCtrl.chooseTry("two");
  assert.equal(game.pendingTwoPt, true);
  assert.equal(sitCtrl.availableActions().pendingTry, false, "live 2-pt snap is not blocked by pendingTry");
  assert.equal(app.scenario.isTwoPt, true);
  assert.notEqual(app.scenario.concept, "fourVerts", "2-pt try picks a short/goal-line concept");

  // Space (flow.doSnap) snaps cleanly into live phase!
  for (let i = 0; i < 4 && app.state.phase === "presnap"; i++) {
    flow.doSnap();
    flow.tick(0.5);
  }
  assert.equal(app.state.phase, "live", "2-pt try snaps into live phase");

  // Scorebug and clock tools on live 2-pt try.
  withFakeDom(({ allText }) => {
    assert.equal(situationClockTools(sitCtrl, { phase: "presnap" }), null, "clock tools hidden during live 2-pt try");
    const bugText = allText(situationScorebug(game));
    assert.match(bugText, /2-Pt Try/);
    assert.match(bugText, /OPP 2/);
    assert.doesNotMatch(bugText, /\bopp 2\b/);
  });

  // Completing the 2-pt try does NOT increment NFL QB passing stats.
  app.state.phase = "dead";
  app.state.result = { kind: "complete", yards: 2, td: true, t: 2.2 };
  sitCtrl.onSnapCompleted({ grade: { play: 1 } });
  assert.deepEqual(game.stats, statsBefore, "2-pt conversion does not count toward NFL QB passing stats");
});

test("Situations playtest regressions: frame-loop delay fires once, clockCtx refreshes live, and spikes handle 2MW & pass attempts", () => {
  const { app, flow, sitCtrl, log } = makeHarness();
  const game = sitCtrl.start("sb36-patriots-no-timeouts-fg", { seed: "test-delay-once", asyncAnalyze: false });
  const s = game.sitGame.series;

  // Live clockCtx sync on tickPresnap and onBeforeSnap (flow.hut).
  s.running = true;
  s.clock = 60;
  s.playClock = 20;
  sitCtrl.tickPresnap(4);
  assert.equal(app.state.clockCtx.series.clock, 56, "clockCtx reflects pre-snap clock burn");

  // Real flow.tick() reaching playClock 0 fires delay exactly ONCE, keeps down & consecutiveDelays intact.
  const downBefore = s.down;
  s.playClock = 0.05;
  flow.tick(0.2);
  flow.tick(0.2);
  assert.equal(s.down, downBefore, "delay of game never advances down");
  assert.equal(s.consecutiveDelays, 1, "consecutiveDelays preserved (not wiped by double apply)");
  assert.equal(game.snaps.length, 1, "exactly one delay snap recorded");

  // Spike right before 2:00 hits 2MW without spiking, preserving down and pass attempts.
  const h2 = makeHarness();
  const g2 = h2.sitCtrl.start("2023-mnf-titans-down-14-dolphins", { seed: "test-spike-2mw", asyncAnalyze: false });
  const s2 = g2.sitGame.series;
  s2.quarter = 4;
  s2.clock = 124;
  s2.twoMinute = false;
  s2.running = true;
  g2.needRunoff = true;
  h2.app.state.phase = "dead";
  const attBefore = g2.stats.att;
  const dBefore = s2.down;
  h2.sitCtrl.doSpike();
  assert.equal(s2.clock, 120);
  assert.equal(s2.twoMinute, true);
  assert.equal(s2.down, dBefore, "2MW stops clock before spike without costing a down");
  assert.equal(g2.stats.att, attBefore, "2MW non-spike does not count as a pass attempt");
  assert.doesNotMatch(h2.log.barks.at(-1) || "", /Spiked it/i);

  // Actual spike on running clock after 2MW increments pass attempts.
  s2.running = true;
  s2.clock = 40;
  h2.sitCtrl.doSpike();
  assert.equal(g2.stats.att, attBefore + 1, "actual spike counts as a pass attempt");
  assert.equal(s2.down, dBefore + 1);
});

test("Situations playtest regressions: neutral-site crowdNoise, quick kneels, FG specialResult, runoff preview, safety recap, and summary badges", () => {
  // Neutral site Super Bowl & home vs road crowdNoise (Broken #10).
  const sb34 = SITUATIONS.find((x) => x.id === "sb34-titans-one-yard-short");
  const chiHome = SITUATIONS.find((x) => x.id === "2025-wc-bears-down-11-packers");
  const balRoad = SITUATIONS.find((x) => x.id === "2012-div-ravens-mile-high-miracle");
  assert.equal(situationNeutralSite(sb34), true);
  assert.equal(situationNeutralSite(chiHome), false);
  const hSb = makeHarness();
  hSb.app.knobs = { crowdNoise: 0.9 }; // stale Daily Five road knob must NOT bleed into Situation
  const gSb = hSb.sitCtrl.start(sb34.id, { seed: "sb34", asyncAnalyze: false });
  assert.equal(gSb.knobs.crowdNoise, 0, "Super Bowl neutral site has no road silent count");
  const gHome = hSb.sitCtrl.start(chiHome.id, { seed: "chi", asyncAnalyze: false });
  assert.equal(gHome.knobs.crowdNoise, 0, "Home Situation has crowdNoise 0 even when Daily knobs had road noise");
  const gRoad = hSb.sitCtrl.start(balRoad.id, { seed: "bal", asyncAnalyze: false });
  assert.ok(gRoad.knobs.crowdNoise > 0, "Road Situation gets road crowdNoise");

  // Consecutive kneels skip huddle (noHuddle: true) (Confusing #1, Slow #3).
  const hKneel = makeHarness();
  const gKneel = hKneel.sitCtrl.start("2003-div-patriots-138-edge", { seed: "kneel-fast", asyncAnalyze: false });
  gKneel.sitGame.series.down = 1;
  gKneel.sitGame.series.clock = 90;
  gKneel.sitGame.series.oppTimeouts = 0;
  hKneel.sitCtrl.doKneel();
  assert.equal(hKneel.app.huddle, false, "kneel skips pass huddle jog");

  // Out-of-range FG refused by shared MAX_FG_DIST = 68; in-range FG sets specialResult and clears lastEntry.
  const hFg = makeHarness();
  const gFg = hFg.sitCtrl.start("sb36-patriots-no-timeouts-fg", { seed: "fg-card", asyncAnalyze: false });
  gFg.sitGame.series.los = 48; // 69-yard attempt -> out of range
  assert.equal(hFg.sitCtrl.doFieldGoal(), false, "69-yd FG refused");
  gFg.sitGame.series.los = 49; // 68-yard attempt -> max allowed
  hFg.app.lastEntry = { fake: true };
  hFg.sitCtrl.doFieldGoal();
  assert.ok(gFg.specialResult && gFg.specialResult.kind === "fg", "specialResult recorded on FG");
  assert.equal(hFg.app.lastEntry, null, "previous pass play cleared on FG");

  // Dead-ball runoff preview promotes Timeout when next snap would expire clock (Confusing #3).
  const hRun = makeHarness();
  const gRun = hRun.sitCtrl.start("2021-div-chiefs-13-seconds-fg", { seed: "runoff-prev", asyncAnalyze: false });
  const sRun = gRun.sitGame.series;
  sRun.running = true;
  sRun.clock = 10;
  sRun.timeouts = 1;
  gRun.needRunoff = true;
  const prev = hRun.sitCtrl.availableActions();
  assert.equal(prev.nextRunoff.expires, true);

  withFakeDom(({ allText }) => {
    const tools = situationClockTools(hRun.sitCtrl, { phase: "dead" });
    const toBtn = tools[0].children.find((b) => allText(b).includes("Timeout"));
    assert.ok(toBtn && (toBtn.className || "").includes("primary"), "Timeout promoted to primary when next snap expires clock");

    // Safety recap card names the safety with positive points to defense (Confusing #4).
    const hSaf = makeHarness();
    const gSaf = hSaf.sitCtrl.start("2003-div-patriots-138-edge", { seed: "saf-recap", asyncAnalyze: false });
    gSaf.recap = {
      kind: "nextPossession",
      prevOver: { kind: "safety", points: -2, note: "Safety." },
      opponentDrive: { note: "Opponent punted." },
    };
    const sideText = allText(situationSideCard(gSaf));
    assert.match(sideText, /Previous possession: Safety\. \(\+2 pts to/);

    // Summary badges for Q2 score_half and win-only tie (Broken #7).
    const hQ2 = makeHarness();
    const gQ2 = hQ2.sitCtrl.start("2016-wc-packers-q2-halftime-td", { seed: "q2-badge", asyncAnalyze: false });
    gQ2.sitGame.over = { status: "tie", achieved: false, us: 10, them: 7, reason: "Put 3 on the board before halftime.", drives: [] };
    assert.match(allText(situationSummaryModal(gQ2, {})), /Short of Target/);
    gQ2.sitGame.over = { status: "loss", achieved: false, us: 7, them: 7, reason: "Came away empty before halftime.", drives: [] };
    assert.match(allText(situationSummaryModal(gQ2, {})), /Empty at Halftime/);

    const hWin = makeHarness();
    const gWin = hWin.sitCtrl.start("sb36-patriots-no-timeouts-fg", { seed: "win-tie", asyncAnalyze: false });
    gWin.sitGame.over = { status: "tie", achieved: false, us: 17, them: 17, reason: "Finished tied 17-17, short of the win.", drives: [] };
    assert.match(allText(situationSummaryModal(gWin, {})), /Tied — Short of Win/);

    // Picker backLabel customization (Confusing #10).
    assert.match(allText(situationPickerModal({ onPick() {}, onBack() {}, backLabel: "Back to game" })), /Back to game/);
  });
});

test("Playtest-2 regressions: FG/punt running-clock runoff, 2MW banner survival, rounded-yard TD stats, 2-pt labels, stopped-clock timeout, kneel gate, scorebug post-TD, and 2nd delay copy", () => {
  // 1. Dead-ball FG & Punt with 0:06 running & 0 TOs cannot bypass runoff (New Broken #1).
  const hFgExp = makeHarness();
  const gFgExp = hFgExp.sitCtrl.start("2021-div-chiefs-13-seconds-fg", { seed: "fg-runoff-exp", asyncAnalyze: false });
  const sFgExp = gFgExp.sitGame.series;
  sFgExp.los = 72; // 45-yd FG
  sFgExp.clock = 6;
  sFgExp.timeouts = 0;
  sFgExp.running = true;
  gFgExp.needRunoff = true;
  hFgExp.app.state.phase = "dead";
  assert.equal(hFgExp.sitCtrl.availableActions().kickRunoff.expires, true);
  hFgExp.sitCtrl.doFieldGoal();
  assert.equal(sFgExp.over.kind, "clock", "running-clock FG with 0:06 left expires before kick");
  assert.equal(gFgExp.specialResult, null, "no FG result created when clock expired before kick");

  // 2. 2MW banner survives launchSnap on spike, nextSnap, kneel, and FG (Carryover Broken #8).
  const h2mw = makeHarness();
  const g2mw = h2mw.sitCtrl.start("2023-mnf-titans-down-14-dolphins", { seed: "banner-2mw", asyncAnalyze: false });
  const s2mw = g2mw.sitGame.series;
  s2mw.quarter = 4;
  s2mw.clock = 124;
  s2mw.twoMinute = false;
  s2mw.running = true;
  g2mw.needRunoff = true;
  h2mw.app.state.phase = "dead";
  h2mw.sitCtrl.doSpike();
  assert.equal(h2mw.log.activeBanner, "2:00 Warning", "2MW banner survives launchSnap after dead-ball spike");

  const h2mwNext = makeHarness();
  const g2mwNext = h2mwNext.sitCtrl.start("2023-mnf-titans-down-14-dolphins", { seed: "banner-2mw-next", asyncAnalyze: false });
  const s2mwNext = g2mwNext.sitGame.series;
  s2mwNext.quarter = 4;
  s2mwNext.clock = 124;
  s2mwNext.twoMinute = false;
  s2mwNext.running = true;
  g2mwNext.needRunoff = true;
  h2mwNext.app.state.phase = "dead";
  h2mwNext.sitCtrl.nextSnap();
  assert.equal(h2mwNext.log.activeBanner, "2:00 Warning", "2MW banner survives launchSnap on nextSnap runoff");

  const h2mwFg = makeHarness();
  const g2mwFg = h2mwFg.sitCtrl.start("2023-mnf-titans-down-14-dolphins", { seed: "banner-2mw-fg", asyncAnalyze: false });
  const s2mwFg = g2mwFg.sitGame.series;
  s2mwFg.quarter = 4;
  s2mwFg.clock = 125;
  s2mwFg.los = 70;
  s2mwFg.twoMinute = false;
  s2mwFg.running = true;
  g2mwFg.needRunoff = true;
  h2mwFg.app.state.phase = "dead";
  h2mwFg.sitCtrl.doFieldGoal();
  assert.equal(s2mwFg.clock, 120);
  assert.equal(s2mwFg.over, null);
  assert.equal(h2mwFg.log.activeBanner, "2:00 Warning", "2MW banner survives launchSnap when FG hits 2MW");

  // 3. Rounded-yard passing TD (los + Math.round(yards) >= 100 while r.td === false) credits stats & rating (New Broken #2).
  const hTd = makeHarness();
  const gTd = hTd.sitCtrl.start("sb34-titans-one-yard-short", { seed: "rounded-td", asyncAnalyze: false });
  const sTd = gTd.sitGame.series;
  sTd.los = 89;
  hTd.app.state.phase = "dead";
  hTd.app.state.t = 3.2;
  hTd.app.state.result = { kind: "complete", yards: 10.6, td: false, t: 3.2 };
  gTd.stats.att = 1;
  gTd.stats.comp = 1;
  gTd.stats.yds = 10.6;
  const entryTd = { result: hTd.app.state.result, grade: { play: 1, notes: ["Gain of 11."] }, firstDown: true };
  hTd.sitCtrl.onSnapCompleted(entryTd);
  assert.ok(sTd.pendingTry, "series awards TD on rounded goal-line crossing");
  assert.equal(hTd.app.state.result.td, true, "result.td synced to true");
  assert.equal(gTd.stats.td, 1, "passing TD stat credited");
  assert.ok(gTd.rating > 118, `passer rating reflects TD (got ${gTd.rating})`);
  assert.equal(entryTd.firstDown, false);
  assert.equal(entryTd.grade.notes[0], "Touchdown!");

  // 4. Scorebug omits bogus OPP 1 after TD Try finishes (Carryover Confusing #8).
  withFakeDom(({ allText }) => {
    hTd.sitCtrl.chooseTry("pat");
    assert.equal(sTd.over.kind, "td");
    const bugText = allText(situationScorebug(gTd));
    assert.match(bugText, /Touchdown/);
    assert.doesNotMatch(bugText, /OPP 1/, "no stale OPP 1 after Touchdown");
  });

  // 5. Live 2-pt try scrubs "Touchdown" from Grade Card notes/label and sets entry.twoPt (New Confusing #1).
  const h2pt = makeHarness();
  const g2pt = h2pt.sitCtrl.start("2023-mnf-titans-down-14-dolphins", { seed: "2pt-copy", asyncAnalyze: false });
  h2pt.app.state.phase = "dead";
  h2pt.app.state.t = 4;
  h2pt.app.state.result = { kind: "complete", yards: 75, td: true, t: 4 };
  h2pt.sitCtrl.onSnapCompleted({ result: h2pt.app.state.result, grade: { play: 1, notes: ["Touchdown!"] } });
  h2pt.sitCtrl.chooseTry("two");
  h2pt.app.state.phase = "dead";
  h2pt.app.state.result = { kind: "complete", yards: 2, td: true, t: 2.1 };
  const twoPtEntry = { result: h2pt.app.state.result, grade: { play: 1, label: "Touchdown", notes: ["Touchdown!", "Gain of 2."] }, firstDown: true };
  h2pt.sitCtrl.onSnapCompleted(twoPtEntry);
  assert.deepEqual(twoPtEntry.twoPt, { good: true });
  assert.equal(twoPtEntry.firstDown, false);
  assert.equal(twoPtEntry.grade.label, "2-Pt Good");
  assert.equal(twoPtEntry.grade.notes[0], "2-Pt conversion good!");

  // 6. Calling timeout on already-stopped clock accurately says clock was already stopped (New Confusing #2).
  const hTo = makeHarness();
  const gTo = hTo.sitCtrl.start("2021-div-chiefs-13-seconds-fg", { seed: "to-stopped", asyncAnalyze: false });
  gTo.sitGame.series.running = false;
  gTo.sitGame.series.clockStart = "snap";
  hTo.sitCtrl.callOffenseTimeout();
  assert.match(hTo.log.barks.at(-1), /already stopped/i);
  assert.match(hTo.log.barks.at(-1), /play clock reset to 25/i);

  // 7. Kneel refused while trailing (matches hidden Kneel button, New Confusing #4).
  const hTrail = makeHarness();
  const gTrail = hTrail.sitCtrl.start("sb34-titans-one-yard-short", { seed: "kneel-trail", asyncAnalyze: false });
  assert.ok(gTrail.sitGame.series.us < gTrail.sitGame.series.them);
  assert.equal(hTrail.sitCtrl.availableActions().kneelOffered, false);
  assert.equal(hTrail.sitCtrl.doKneel(), false, "doKneel refused while trailing");

  // 8. 2nd successive delay-of-game toast & result note name unsportsmanlike conduct & clock-on-snap (New Confusing #5).
  const hDel = makeHarness();
  const gDel = hDel.sitCtrl.start("sb34-titans-one-yard-short", { seed: "del-2nd", asyncAnalyze: false });
  const sDel = gDel.sitGame.series;
  sDel.los = 35;
  sDel.clock = 40;
  sDel.running = true;
  sDel.playClock = 0.05;
  hDel.sitCtrl.tickPresnap(0.2);
  assert.equal(sDel.consecutiveDelays, 1);
  // Start next snap and take a 2nd consecutive delay!
  hDel.sitCtrl.nextSnap();
  sDel.playClock = 0.05;
  hDel.sitCtrl.tickPresnap(0.2);
  assert.equal(sDel.consecutiveDelays, 2);
  assert.match(hDel.log.barks.at(-1), /2nd consecutive delay/i);
  assert.match(hDel.log.barks.at(-1), /unsportsmanlike conduct/i);
  assert.match(hDel.log.barks.at(-1), /-15 yds/i);
  assert.match(hDel.log.barks.at(-1), /clock starts on snap/i);

  // 9. FG bark no longer starts with "Confirmed coach's call —" (New Confusing #3).
  const hBark = makeHarness();
  const gBark = hBark.sitCtrl.start("sb36-patriots-no-timeouts-fg", { seed: "fg-bark", asyncAnalyze: false });
  gBark.sitGame.series.los = 70;
  gBark.sitGame.series.running = false;
  hBark.sitCtrl.doFieldGoal();
  assert.doesNotMatch(hBark.log.barks.at(-1), /Confirmed coach's call/i);
});

test("callProfile classifies all 30 situations into twoMin, fourMin, or chase with urgent motion gate", () => {
  const counts = { twoMin: 0, fourMin: 0, chase: 0, normal: 0 };
  for (const raw of SITUATIONS) {
    const sg = startSituation(raw);
    const p = callProfile(sg.series, sg.situation.goal);
    counts[p ? p.mode : "normal"] += 1;
  }
  assert.equal(counts.twoMin, 11, "10 two-minute drills + Jets 1:55 0 TO");
  assert.equal(counts.fourMin, 10, "all 10 run-out drills");
  assert.equal(counts.chase, 9, "all 9 Q4 multi-score comebacks > 2:00");
  assert.equal(counts.normal, 0);

  // Urgent flag: <= 45s always urgent; 0 TOs & <= 90s urgent only on running clock.
  assert.equal(callProfile({ quarter: 4, clock: 13, us: 33, them: 36, timeouts: 3, oppTimeouts: 1, running: false }, { kind: "tie_or_win" }).urgent, true);
  assert.equal(callProfile({ quarter: 4, clock: 81, us: 17, them: 17, timeouts: 0, oppTimeouts: 0, running: false }, { kind: "win" }).urgent, false);
  assert.equal(callProfile({ quarter: 4, clock: 81, us: 17, them: 17, timeouts: 0, oppTimeouts: 0, running: true }, { kind: "win" }).urgent, true);
  // Q4 trailing by 7 above 5:00 stays normal (not chase).
  assert.equal(callProfile({ quarter: 4, clock: 420, us: 14, them: 21, timeouts: 3, oppTimeouts: 3, running: false }, { kind: "tie_or_win" }), null);
});

test("Situations call, kill, formation, cadence, and voice coverage across all 30 situations x 5 playbooks", () => {
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "qb", "audio", "manifest.json"), "utf8"));
  const has = (id) => id in manifest.clips;
  const relayHas = (id) => has(relayId(id));
  const DEEP_SHOTS = new Set(["verts", "allGoSpecial", "yankee", "burnerPost", "leakShot", "longDig", "overWheel", "paShot", "fleaFlicker"]);

  const stats = {
    twoMin: { n: 0, uc: 0, pa: 0, run: 0, trick: 0, killPa: 0, killRun: 0, onTwo: 0, urgentN: 0, urgentMotion: 0 },
    fourMin: { n: 0, nonSilent: 0, uc: 0, run: 0, reidRun: 0, reidN: 0, trick: 0, deep: 0, onTwo: 0, runKillBoot: 0, runN: 0 },
    chase: { n: 0, gun: 0, run: 0, trick: 0, boot: 0, paLate: 0, lateN: 0, killPa: 0, onTwoInside5: 0, inside5N: 0 },
  };
  const missingAudio = [];

  for (const raw of SITUATIONS) {
    const road = situationRoad(raw);
    const sitKnobs = { ...KNOBS, crowdNoise: road && !situationNeutralSite(raw) ? ROAD_CROWD_NOISE : 0 };
    for (const book of PLAYBOOK_ORDER) {
      for (let d = 0; d < 8; d++) {
        const sg = startSituation(raw);
        const series = sg.series;
        if (d === 6 && raw.category === "run-out") { series.down = 3; series.togo = 6; }
        if (d === 7 && raw.category === "two-minute" && series.timeouts === 0) series.running = true;
        const profile = callProfile(series, sg.situation.goal);
        assert.ok(profile, `${raw.id} gets a profile`);
        const rng = createRng(`sit-audit:${raw.id}:${book}:${d}`);
        const sit = {
          down: series.down, togo: series.togo, los: series.los, ballX: series.ballX,
          quarter: series.quarter, clock: series.clock, score: series.us - series.them,
          passOnly: profile.mode === "twoMin" || profile.mode === "chase",
          situationCall: profile,
        };
        const sc = buildScenario(rng, sit, sitKnobs, { book });
        sc.snapCount = profile.mode === "twoMin" ? 1 : profile.mode === "chase" ? (series.clock <= 300 ? 1 : rng.chance(0.8) ? 1 : 2) : (rng.chance(0.6) ? 2 : 1);
        if (profile.urgent) sc.motion = null;
        const game = createGame("situation", sitKnobs, { playbook: book, terminology: "book", prebuilt: { scenarios: [], weather: null } });
        game.knobs = sitKnobs;
        const snap = createSnap(snapSetup(game, sc));

        for (const [voice, fn] of [["coach", has], ["relay", relayHas]]) {
          const miss = callClipGroups(snap.call, fn, { down: series.down, togo: series.togo }).missing;
          if (miss.length) missingAudio.push(`${voice}:${miss.join(",")} (${book} ${sc.formation} ${sc.play?.name})`);
        }

        const isUc = FORMATIONS[sc.formation].qb === "center";
        const isPa = CONCEPTS[sc.concept].family === "playaction";
        const isRun = CONCEPTS[sc.concept].family === "run";
        const isTrick = !!(sc.play && sc.play.type === "trick");
        const killPa = CONCEPTS[sc.kill].family === "playaction";
        const killRun = CONCEPTS[sc.kill].family === "run";

        if (profile.mode === "twoMin") {
          const st = stats.twoMin;
          st.n++;
          if (isUc) st.uc++;
          if (isPa) st.pa++;
          if (isRun) st.run++;
          if (isTrick) st.trick++;
          if (killPa) st.killPa++;
          if (killRun) st.killRun++;
          if (snap.snapCount === 2) st.onTwo++;
          if (profile.urgent) { st.urgentN++; if (snap.motionMan) st.urgentMotion++; }
        } else if (profile.mode === "fourMin") {
          const st = stats.fourMin;
          st.n++;
          if (!snap.silent) st.nonSilent++;
          if (isUc) st.uc++;
          if (isRun) {
            st.run++;
            st.runN++;
            if (sc.kill === "paBoot") st.runKillBoot++;
          }
          if (book === "reid") { st.reidN++; if (isRun) st.reidRun++; }
          if (isTrick) st.trick++;
          if (DEEP_SHOTS.has(sc.concept)) st.deep++;
          if (snap.snapCount === 2) st.onTwo++;
        } else if (profile.mode === "chase") {
          const st = stats.chase;
          st.n++;
          if (!isUc) st.gun++;
          if (isRun) st.run++;
          if (isTrick) st.trick++;
          if (sc.concept === "paBoot") st.boot++;
          if (series.clock <= 180) { st.lateN++; if (isPa) st.paLate++; }
          if (killPa || killRun) st.killPa++;
          if (series.clock <= 300) { st.inside5N++; if (snap.snapCount === 2) st.onTwoInside5++; }
        }
      }
    }
  }

  assert.deepEqual(missingAudio, [], "every situational call uses words with both coach and relay clips");

  // twoMin hard invariants
  assert.equal(stats.twoMin.uc, 0, "twoMin: 0% under center");
  assert.equal(stats.twoMin.pa, 0, "twoMin: 0% play-action / boot");
  assert.equal(stats.twoMin.run, 0, "twoMin: 0% run");
  assert.equal(stats.twoMin.trick, 0, "twoMin: 0% trick");
  assert.equal(stats.twoMin.killPa, 0, "twoMin: 0% boot/PA kill");
  assert.equal(stats.twoMin.killRun, 0, "twoMin: 0% run kill");
  assert.equal(stats.twoMin.onTwo, 0, "twoMin: 0% on-two cadence");
  assert.ok(stats.twoMin.urgentN > 0 && stats.twoMin.urgentMotion === 0, "twoMin urgent snaps suppress pre-snap motion");

  // fourMin invariants
  assert.ok(stats.fourMin.uc / stats.fourMin.n >= 0.85, `fourMin >= 85% under center (got ${stats.fourMin.uc}/${stats.fourMin.n})`);
  assert.ok(stats.fourMin.run / stats.fourMin.n >= 0.55, `fourMin >= 55% run (got ${stats.fourMin.run}/${stats.fourMin.n})`);
  assert.ok(stats.fourMin.reidRun / stats.fourMin.reidN >= 0.45, `Reid runs in fourMin (got ${stats.fourMin.reidRun}/${stats.fourMin.reidN})`);
  assert.equal(stats.fourMin.trick, 0, "fourMin: 0% trick plays");
  assert.equal(stats.fourMin.deep, 0, "fourMin: 0% low-percentage deep shots");
  assert.ok(stats.fourMin.onTwo / stats.fourMin.nonSilent >= 0.45, `fourMin uses deliberate on-two cadence (${stats.fourMin.onTwo}/${stats.fourMin.nonSilent})`);

  // chase invariants
  assert.ok(stats.chase.gun / stats.chase.n >= 0.9, `chase >= 90% shotgun (got ${stats.chase.gun}/${stats.chase.n})`);
  assert.equal(stats.chase.run, 0, "chase: 0% run");
  assert.equal(stats.chase.trick, 0, "chase: 0% trick");
  assert.equal(stats.chase.boot, 0, "chase: 0% boot");
  assert.equal(stats.chase.killPa, 0, "chase: 0% PA/boot/run kill");
  assert.equal(stats.chase.onTwoInside5, 0, "chase inside 5:00: 0% on-two");
});

test("Situations controller forwards snapCount/motion to both live state and oracle, and supports killing early-down 4-min pass to zoneRun", async () => {
  // 13 Seconds: urgent twoMin sets snapCount=1 and motion=null on live snap AND oracle setup.
  const h13 = makeHarness();
  h13.sitCtrl.start("2021-div-chiefs-13-seconds-fg", { seed: "sit-13s-lockstep", asyncAnalyze: false });
  assert.equal(FORMATIONS[h13.app.scenario.formation].qb, "gun");
  assert.equal(h13.app.state.snapCount, 1);
  assert.equal(h13.app.state.motionMan, null);
  assert.equal(h13.log.analyzed[0].snapCount, 1);
  assert.equal(h13.log.analyzed[0].motion, null);

  // 4-minute early-down under-center pass killed to zoneRun runs handoff and grades cleanly.
  let found = null;
  for (let i = 0; i < 40; i++) {
    const h = makeHarness();
    h.sitCtrl.start("2010-afccg-steelers-256-3to", { seed: `sit-4m-kill-${i}`, asyncAnalyze: false });
    if (h.app.scenario.kill === "zoneRun" && CONCEPTS[h.app.scenario.concept].family !== "run") {
      found = h;
      break;
    }
  }
  assert.ok(found, "found 4-minute early-down pass with zoneRun kill");
  // Break the huddle to reach the line before calling the kill.
  found.flow.skipAhead();
  for (let i = 0; i < 6 && found.app.huddle; i++) {
    found.flow.doSnap();
    found.flow.tick(0.5);
  }
  assert.equal(found.app.huddle, false, "offense reached the line");
  assert.equal(found.flow.act({ type: "kill" }), true, "kill to zoneRun succeeds");
  assert.equal(found.app.state.concept, "zoneRun");
  for (let i = 0; i < 12 && found.app.state.phase === "presnap"; i++) {
    found.flow.doSnap();
    found.flow.tick(0.5);
  }
  for (let i = 0; i < 40 && found.app.state.phase !== "dead"; i++) found.flow.tick(0.1);
  assert.equal(found.app.state.phase, "dead");
  assert.equal(found.app.state.result.kind, "run");
  if (found.app.state.callsAnalysisPromise) await found.app.state.callsAnalysisPromise;
  found.flow.tick(0.05);
  assert.ok(found.app.lastEntry, "killed-to-run snap recorded");
  assert.equal(found.app.lastEntry.grade.label, "Handoff");
});

test("Daily Five play selection and snap count are untouched when situationCall/snapCount are omitted", () => {
  for (const book of PLAYBOOK_ORDER) {
    const a = pickBookPlay(createRng(`daily-inv:${book}`), book, { daily: true, down: 2, togo: 7, los: 40 });
    assert.notEqual(a.play.type, "run");
    const sc = buildScenario(createRng(`daily-sc:${book}`), { daily: true, down: 1, togo: 10, los: 25, ballX: 26.67, quarter: "Q1", clock: "12:00", score: 0 }, KNOBS, { book });
    assert.equal(sc.snapCount, undefined);
    assert.equal(sc.motion, undefined);
    const setup = snapSetup({ knobs: KNOBS, options: { terminology: "book" } }, sc);
    assert.equal("snapCount" in setup, false, "Daily snapSetup omits snapCount");
    assert.equal("motion" in setup, false, "Daily snapSetup omits motion");
  }
});
