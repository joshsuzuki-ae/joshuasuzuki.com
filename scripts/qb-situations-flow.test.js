import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createGameEvents, EV } from "../qb/js/app/game-events.js";
import { createSnapFlow } from "../qb/js/app/snap-flow.js";
import { callProfile, createSituationsController } from "../qb/js/app/situations-flow.js";
import { situationClockTools, situationScorebug, situationSideCard, situationSummaryModal } from "../qb/js/ui/situations-ui.js";
import { situationList } from "../qb/js/broadcast.js";
import { ALL as SITUATION_ROWS, GROUPS as SITUATION_GROUPS } from "../qb/js/situation-words.js";
import { SITUATIONS, startSituation, resolveOpponentPossession } from "../qb/js/sim/situations.js";
import { applyPlay, playDuration } from "../qb/js/sim/series.js";
import { PLAYBOOKS, PLAYBOOK_ORDER, bookSetup, bookPackages, pickBookPlay, hasShortFirstRead, bookConceptName } from "../qb/js/sim/playbooks.js";
import { FORMATIONS, CONCEPTS, conceptRoutes, fitPlayName, sheetCall } from "../qb/js/sim/offense.js";
import { ROUTES } from "../qb/js/sim/routes.js";
import { callTokens, relayTokens } from "../qb/js/app/call-flow.js";
import { buildScenario, createGame, snapSetup } from "../qb/js/sim/game.js";
import { createSnap, command, step } from "../qb/js/sim/engine.js";
import { gradeSnap } from "../qb/js/sim/grading.js";
import { createRng } from "../qb/js/sim/rng.js";
import { KNOBS, ROAD_CROWD_NOISE } from "../qb/js/sim/knobs.js";
import { resolveTheme, situationNeutralSite, situationRoad, teamByCode } from "../qb/js/render/teams.js";
import { analyzeSnap } from "../qb/js/sim/oracle.js";
import { createTendencies } from "../qb/js/app/tendencies.js";
import { callClipGroups } from "../qb/js/audio/lexicon.js";
import { relayId } from "../qb/js/audio/plan.js";

function makeHarness({ skipAnalyze = false } = {}) {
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
      return Promise.resolve(skipAnalyze ? null : analyzeSnap(setup));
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
  return { app, flow, sitCtrl, log, prefs, events };
}

test("Situations flow runs two-minute drill with live clock, timeout/spike/FG, and final summary", () => {
  const { app, sitCtrl, log } = makeHarness();
  const game = sitCtrl.start("sb36-patriots-no-timeouts-fg", { seed: "test-sb36", asyncAnalyze: false });
  assert.equal(game.mode, "situation");
  assert.equal(game.total, Infinity);
  assert.equal(game.tempo, true, "two-minute starts in hurry-up tempo");
  assert.ok(app.state && app.state.clockCtx, "clockCtx attached to snap state");
  assert.equal(app.state.stopClock, true, "two-minute hurry sets stopClock on snap state");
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
  assert.equal(app.state.stopClock, false, "run-out does not set stopClock");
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
  assert.equal(app.state.stopClock, false, "untimed Try does not set stopClock");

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
      this.scrollTop = 0;
      this.isConnected = true;
      this.classList = {
        add: (...cls) => {
          this.className = [this.className, ...cls].filter(Boolean).join(" ");
        },
      };
    }
    get firstChild() { return this.children[0] || null; }
    setAttribute(k, v) { this.attrs[k] = v; }
    addEventListener(ev, handler) { this[`on${ev}`] = handler; }
    append(...nodes) { this.children.push(...nodes); }
    replaceChildren(...nodes) { this.children = [...nodes]; }
    scrollIntoView() {}
    focus() {}
    closest(sel) {
      const m = sel.match(/^\.tv-row\[data-id="([^"]+)"\]$/);
      if (m && String(this.className || "").includes("tv-row") && this.dataset.id === m[1]) return this;
      return null;
    }
  }
  const prevDoc = globalThis.document;
  const prevNode = globalThis.Node;
  const prevMM = globalThis.matchMedia;
  globalThis.Node = FakeNode;
  globalThis.matchMedia = () => ({ matches: false });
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
    if (prevMM === undefined) delete globalThis.matchMedia;
    else globalThis.matchMedia = prevMM;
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

    // Broadcast Situations scoreboard picker: all 30 situations with scores, clock, need, Back, Play, and arrow keys.
    assert.equal(SITUATION_ROWS.length, SITUATIONS.length);
    assert.equal(SITUATION_GROUPS.length, 3);
    for (const row of SITUATION_ROWS) {
      assert.ok(row.us.code && Number.isFinite(row.us.score), `${row.id} has us team & score`);
      assert.ok(row.them.code && Number.isFinite(row.them.score), `${row.id} has them team & score`);
      assert.ok(row.clock && row.quarter && row.need, `${row.id} has clock, quarter, and need`);
    }
    let pickedSit = null;
    let backed = 0;
    const list = situationList({ play: (s) => (pickedSit = s), back: () => backed++, preview: () => {} });
    list.shown();
    const listText = allText(list.el);
    assert.match(listText, /Back/);
    assert.match(listText, /Two-minute/);
    assert.match(listText, /Hold the lead/);
    assert.match(listText, /Comebacks/);
    assert.match(listText, /Play/);
    // ArrowDown moves to the next row; ArrowRight switches group; go() plays picked situation.
    const noOpEv = { preventDefault() {}, repeat: false, target: { closest: () => null } };
    assert.equal(list.keys(noOpEv, "ArrowDown"), true);
    assert.equal(list.keys(noOpEv, "ArrowRight"), true);
    list.go();
    assert.equal(pickedSit.category, "run-out", "ArrowRight advances from two-minute to run-out group");
    const board = list.el.children[0];
    board.children[0].children[0].onclick();
    assert.equal(backed, 1, "Back button invokes back callback");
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

  // Urgent/static clock gate: <= 45s in twoMin, 0 TOs & <= 130s (running or stopped), or 1 TO & <= 60s.
  assert.equal(callProfile({ quarter: 4, clock: 13, us: 33, them: 36, timeouts: 3, oppTimeouts: 1, running: false }, { kind: "tie_or_win" }).urgent, true);
  assert.equal(callProfile({ quarter: 4, clock: 81, us: 17, them: 17, timeouts: 0, oppTimeouts: 0, running: false }, { kind: "win" }).urgent, true);
  assert.equal(callProfile({ quarter: 4, clock: 81, us: 17, them: 17, timeouts: 0, oppTimeouts: 0, running: true }, { kind: "win" }).urgent, true);
  assert.equal(callProfile({ quarter: 4, clock: 130, us: 17, them: 24, timeouts: 0, oppTimeouts: 1, running: false }, { kind: "tie_or_win" }).urgent, true);
  assert.equal(callProfile({ quarter: 4, clock: 60, us: 17, them: 20, timeouts: 1, oppTimeouts: 1, running: false }, { kind: "tie_or_win" }).urgent, true);
  assert.equal(callProfile({ quarter: 4, clock: 90, us: 17, them: 20, timeouts: 1, oppTimeouts: 1, running: false }, { kind: "tie_or_win" }).urgent, false);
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
        sc.snapCount = (series.los ?? 50) <= 5 ? 1 : profile.mode === "twoMin" ? 1 : profile.mode === "chase" ? (series.clock <= 300 ? 1 : rng.chance(0.8) ? 1 : 2) : (rng.chance(0.6) ? 2 : 1);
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

  // fourMin invariants (excluding los <= 5 backed-up spots from the on-two rate)
  assert.ok(stats.fourMin.uc / stats.fourMin.n >= 0.85, `fourMin >= 85% under center (got ${stats.fourMin.uc}/${stats.fourMin.n})`);
  assert.ok(stats.fourMin.run / stats.fourMin.n >= 0.55, `fourMin >= 55% run (got ${stats.fourMin.run}/${stats.fourMin.n})`);
  assert.ok(stats.fourMin.reidRun / stats.fourMin.reidN >= 0.45, `Reid runs in fourMin (got ${stats.fourMin.reidRun}/${stats.fourMin.reidN})`);
  assert.equal(stats.fourMin.trick, 0, "fourMin: 0% trick plays");
  assert.equal(stats.fourMin.deep, 0, "fourMin: 0% low-percentage deep shots");
  assert.ok(stats.fourMin.onTwo / stats.fourMin.nonSilent >= 0.35, `fourMin uses deliberate on-two cadence (${stats.fourMin.onTwo}/${stats.fourMin.nonSilent})`);

  // chase invariants: 100% shotgun, zero PA / boot / run / trick
  assert.equal(stats.chase.gun, stats.chase.n, `chase: 100% shotgun (got ${stats.chase.gun}/${stats.chase.n})`);
  assert.equal(stats.chase.run, 0, "chase: 0% run");
  assert.equal(stats.chase.trick, 0, "chase: 0% trick");
  assert.equal(stats.chase.boot, 0, "chase: 0% boot");
  assert.equal(stats.chase.killPa, 0, "chase: 0% PA/boot/run kill");
  assert.equal(stats.chase.onTwoInside5, 0, "chase inside 5:00: 0% on-two");
});

test("Every situation x every playbook drawn many times obeys field, clock, kill-to-run, and call-word rules", async () => {
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "qb", "audio", "manifest.json"), "utf8"));
  const has = (id) => id in manifest.clips;
  const relayHas = (id) => has(relayId(id));
  const DEEP_DROPS = new Set(["uc5", "uc7", "gun5", "paShot", "paLong", "paBoot", "paQuick", "screenDrift"]);
  const DEEP_SHOTS = new Set(["verts", "allGoSpecial", "yankee", "burnerPost", "leakShot", "longDig", "overWheel", "paShot", "fleaFlicker"]);

  const violations = [];
  const DRAWS_PER_PAIR = 25;
  let totalDraws = 0;

  // Draw every situation x every playbook many times through the live Situations controller.
  for (const raw of SITUATIONS) {
    for (const book of PLAYBOOK_ORDER) {
      for (let trial = 0; trial < DRAWS_PER_PAIR; trial++) {
        totalDraws++;
        const h = makeHarness({ skipAnalyze: true });
        h.prefs.playbook = book;
        h.sitCtrl.start(raw.id, { seed: `sweep:${raw.id}:${book}:${trial}`, asyncAnalyze: false });
        const sc = h.app.scenario;
        const st = h.app.state;
        const series = h.app.game.sitGame.series;
        const profile = callProfile(series, raw.goal);
        const callStr = st.call.map((t) => t.text).join(" | ");
        const qb = FORMATIONS[sc.formation].qb;
        const p1Drop = CONCEPTS[sc.concept].drop[qb];
        const p2Drop = CONCEPTS[sc.kill].drop[qb];

        // 1. Backed up inside own 5: no screens, no boots/PA, no deep drops, no long count, fourMin under center.
        if (series.los <= 5) {
          if (sc.play?.type === "screen" || CONCEPTS[sc.concept].family === "screen") violations.push(`own5 screen: ${raw.id}/${book} ${callStr}`);
          if (sc.concept === "paBoot" || sc.kill === "paBoot" || sc.play?.type === "pa" || CONCEPTS[sc.concept].family === "playaction" || CONCEPTS[sc.kill].family === "playaction") {
            violations.push(`own5 boot/PA: ${raw.id}/${book} ${callStr}`);
          }
          if (DEEP_DROPS.has(p1Drop) || DEEP_DROPS.has(p2Drop)) violations.push(`own5 deep drop (${p1Drop}/${p2Drop}): ${raw.id}/${book} ${callStr}`);
          if (st.snapCount === 2) violations.push(`own5 long count: ${raw.id}/${book} ${callStr}`);
          if (profile?.mode === "fourMin" && qb !== "center") violations.push(`own5 fourMin gun: ${raw.id}/${book} ${callStr}`);
        }

        // 2. Urgent / 13-second drill: no phantom Shift or Snap-Motion when motion is off; no quick-only concepts when needing chunks.
        if (profile?.urgent) {
          if (st.motionMan !== null) violations.push(`urgent motion present: ${raw.id}/${book} ${callStr}`);
          if (/\bShift\b/i.test(callStr)) violations.push(`urgent phantom Shift: ${raw.id}/${book} ${callStr}`);
          if (/\bSnap-Motion\b/i.test(callStr)) violations.push(`urgent phantom Snap-Motion: ${raw.id}/${book} ${callStr}`);
        }
        if ((profile?.mode === "twoMin" || profile?.mode === "chase") && series.clock <= 25 && series.los > 5 && series.los < (profile.need === "fg" ? 62 : 82)) {
          if (sc.play?.type === "quick" || CONCEPTS[sc.concept].family === "quick" || CONCEPTS[sc.kill].family === "quick" || sc.concept === "mesh" || sc.kill === "mesh" || hasShortFirstRead(sc.concept) || hasShortFirstRead(sc.kill)) {
            violations.push(`<=25s short-first-read play (${sc.concept}/${sc.kill}): ${raw.id}/${book} ${callStr}`);
          }
          const rm = conceptRoutes(sc.concept, sc.formation);
          const firstRole = CONCEPTS[sc.concept].reads.find((r) => rm[r] && !["block", "mesh", "stalk"].includes(rm[r]));
          if (firstRole && ROUTES[rm[firstRole]]?.depth === "short") {
            violations.push(`<=25s actual first read is short (${sc.concept} ${firstRole}:${rm[firstRole]}): ${raw.id}/${book} ${callStr}`);
          }
        }
        if (profile?.mode === "twoMin" && (profile.need === "td" || profile.need === "td+2" || profile.need === "two-scores") && (profile.timeouts ?? 3) === 0 && series.clock <= 75 && series.los > 5 && series.los <= 35) {
          if (sc.play?.type === "quick" || CONCEPTS[sc.concept].family === "quick" || CONCEPTS[sc.kill].family === "quick" || sc.concept === "mesh" || sc.kill === "mesh") {
            violations.push(`deep-TD quick/mesh play (${sc.concept}/${sc.kill}): ${raw.id}/${book} ${callStr}`);
          }
        }
        const MIDDLE_CONCEPTS = new Set(["texas", "mesh", "drive", "dagger", "zIn", "lion", "spacing"]);
        if ((profile?.mode === "twoMin" || profile?.mode === "chase") && (((profile.timeouts ?? 3) === 0 && series.clock <= 130) || ((profile.timeouts ?? 3) === 1 && series.clock <= 60))) {
          if (st.motionMan !== null) violations.push(`clock-static motion: ${raw.id}/${book} ${callStr}`);
          if (st.snapCount === 2) violations.push(`clock-static on-two: ${raw.id}/${book} ${callStr}`);
          if (MIDDLE_CONCEPTS.has(sc.concept) || MIDDLE_CONCEPTS.has(sc.kill)) {
            violations.push(`clock-static middle call/kill (${sc.concept}/${sc.kill}): ${raw.id}/${book} ${callStr}`);
          }
        }

        // 3. Comeback (chase): stays in shotgun, zero under center, zero play-action, zero RPO/bubbleScreen at or under 5:00.
        if (profile?.mode === "chase") {
          if (qb !== "gun") violations.push(`chase under center: ${raw.id}/${book} ${callStr}`);
          if (sc.play?.type === "pa" || CONCEPTS[sc.concept].family === "playaction") violations.push(`chase PA: ${raw.id}/${book} ${callStr}`);
          if (series.clock <= 300 && (sc.play?.type === "rpo" || CONCEPTS[sc.concept].family === "rpo" || sc.concept === "bubbleScreen")) {
            violations.push(`chase <=5:00 RPO/bubble (${sc.concept}): ${raw.id}/${book} ${callStr}`);
          }
        }

        // 4. Red zone (los >= 82): no four-verticals / deep-shot primary or kill.
        if (series.los >= 82) {
          if (DEEP_SHOTS.has(sc.concept) || DEEP_SHOTS.has(sc.kill)) violations.push(`RZ deep shot (${sc.concept}/${sc.kill}): ${raw.id}/${book} ${callStr}`);
        }

        // 5. Call words: Snap-Motion always has jet motion; Shift never appears twice.
        if (/Snap-Motion/i.test(callStr) && (!st.motionMan || st.motionType !== "jet")) {
          violations.push(`Snap-Motion without jet: ${raw.id}/${book} ${callStr}`);
        }
        const shifts = callStr.match(/\bShift\b/gi) || [];
        if (shifts.length > 1) violations.push(`double Shift (${shifts.length}x): ${raw.id}/${book} ${callStr}`);

        // 6. Coach and QB-relay audio coverage for every drawn call.
        const coachMiss = callClipGroups(st.call, has, { down: series.down, togo: series.togo }).missing;
        const relayMiss = callClipGroups(st.call, relayHas).missing;
        if (coachMiss.length) violations.push(`coach audio missing ${coachMiss}: ${raw.id}/${book} ${callStr}`);
        if (relayMiss.length) violations.push(`relay audio missing ${relayMiss}: ${raw.id}/${book} ${callStr}`);
      }
    }
  }

  // Also test synthetic backed-up (los = 3) spots across all three modes and 3rd & 6.
  for (const mode of ["fourMin", "twoMin", "chase"]) {
    for (const book of PLAYBOOK_ORDER) {
      for (let i = 0; i < 15; i++) {
        const rng = createRng(`backed-up:${mode}:${book}:${i}`);
        const sc = buildScenario(rng, {
          down: i % 2 === 0 ? 1 : 3,
          togo: i % 2 === 0 ? 10 : 6,
          los: 3,
          ballX: 26.67,
          quarter: 4,
          clock: mode === "twoMin" ? 70 : 180,
          score: mode === "fourMin" ? 3 : -10,
          passOnly: mode !== "fourMin",
          situationCall: { mode, need: mode === "fourMin" ? "run-out" : "td", timeouts: 1, oppTimeouts: 1, urgent: false },
        }, KNOBS, { book });
        const qb = FORMATIONS[sc.formation].qb;
        const p1Drop = CONCEPTS[sc.concept].drop[qb];
        const p2Drop = CONCEPTS[sc.kill].drop[qb];
        if (sc.play?.type === "screen" || CONCEPTS[sc.concept].family === "screen") violations.push(`syn own3 screen: ${mode}/${book} ${sc.concept}`);
        if (sc.play?.type === "pa" || sc.concept === "paBoot" || sc.kill === "paBoot") violations.push(`syn own3 PA/boot: ${mode}/${book} ${sc.concept}/${sc.kill}`);
        if (DEEP_DROPS.has(p1Drop) || DEEP_DROPS.has(p2Drop)) violations.push(`syn own3 deep drop: ${mode}/${book} ${p1Drop}/${p2Drop}`);
        if (mode === "fourMin" && qb !== "center") violations.push(`syn own3 fourMin gun: ${book} ${sc.formation}`);
      }
    }
  }

  // Also test base PLAYBOOKS directly: McVay Snap-Motion always jets, Johnson never says Shift twice.
  const snapMotionPlay = PLAYBOOKS.mcvay.plays.find((p) => /Snap-Motion/i.test(p.name));
  assert.ok(snapMotionPlay && snapMotionPlay.motion === "jet", "PLAYBOOKS.mcvay Snap-Motion Slant-Flat defines jet motion");
  for (let seed = 1; seed <= 30; seed++) {
    const s = createSnap({ formation: snapMotionPlay.formations[0], concept: snapMotionPlay.concept, kill: "dagger", coverage: "cover3", book: bookSetup("mcvay", snapMotionPlay), knobs: KNOBS, seed });
    if (!s.motionMan || s.motionType !== "jet") violations.push(`base mcvay Snap-Motion seed ${seed}: no jet motion`);
  }
  for (const p of PLAYBOOKS.johnson.plays) {
    for (let seed = 1; seed <= 20; seed++) {
      const s = createSnap({ formation: p.formations[0], concept: p.concept, kill: "slantFlat", coverage: "cover3", book: bookSetup("johnson", p), knobs: KNOBS, seed });
      const txt = s.call.map((t) => t.text).join(" | ");
      const shifts = txt.match(/\bShift\b/gi) || [];
      if (shifts.length > 1) violations.push(`base johnson ${p.name} seed ${seed}: double Shift (${txt})`);
    }
  }

  assert.equal(totalDraws, SITUATIONS.length * PLAYBOOK_ORDER.length * DRAWS_PER_PAIR);
  assert.deepEqual(violations, [], `Found ${violations.length} rule violations:\n${violations.slice(0, 15).join("\n")}`);
});

test("Situations controller forwards snapCount/motion to both live state and oracle, and killing to zoneRun plays and box-grades without calling the pass oracle", async () => {
  // 13 Seconds: urgent twoMin sets snapCount=1 and motion=null on live snap AND oracle setup.
  const h13 = makeHarness();
  h13.sitCtrl.start("2021-div-chiefs-13-seconds-fg", { seed: "sit-13s-lockstep", asyncAnalyze: false });
  assert.equal(FORMATIONS[h13.app.scenario.formation].qb, "gun");
  assert.equal(h13.app.state.snapCount, 1);
  assert.equal(h13.app.state.motionMan, null);
  assert.equal(h13.log.analyzed[0].snapCount, 1);
  assert.equal(h13.log.analyzed[0].motion, null);

  // 4-minute early-down under-center pass killed to zoneRun skips the pass oracle, runs the handoff, and grades on the box (pre-dice).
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
  const analyzedBeforeKill = found.log.analyzed.length;
  // Break the huddle to reach the line before calling the kill.
  found.flow.skipAhead();
  for (let i = 0; i < 6 && found.app.huddle; i++) {
    found.flow.doSnap();
    found.flow.tick(0.5);
  }
  assert.equal(found.app.huddle, false, "offense reached the line");
  assert.equal(found.flow.act({ type: "kill" }), true, "kill to zoneRun succeeds");
  assert.equal(found.app.state.concept, "zoneRun");
  assert.equal(found.app.state.drop.run, true);
  assert.equal(found.log.analyzed.length, analyzedBeforeKill, "killing to a run never sends a run to the pass oracle");
  assert.equal(found.app.state.callsAnalysisPromise, null, "no pending pass-oracle promise after killing to a run");
  for (let i = 0; i < 12 && found.app.state.phase === "presnap"; i++) {
    found.flow.doSnap();
    found.flow.tick(0.5);
  }
  for (let i = 0; i < 40 && found.app.state.phase !== "dead"; i++) found.flow.tick(0.1);
  assert.equal(found.app.state.phase, "dead");
  assert.equal(found.app.state.result.kind, "run");
  found.flow.tick(0.05);
  assert.ok(found.app.lastEntry, "killed-to-run snap recorded");
  const gr = found.app.lastEntry.grade;
  assert.ok(gr.label === "Handoff" || gr.label === "Touchdown");
  assert.equal(gr.best, null, "kill-to-run never produces a 'No good answer after the kill' box");
  assert.equal(gr.everyThrow, null);
  assert.ok(gr.play === 0.5 || gr.play === 0 || gr.play === -0.5, `kill-to-run graded on the box (got ${gr.play})`);
  assert.match(gr.why, /in the box against \d+ blockers/);
  assert.ok(gr.notes.some((n) => /Graded on the box you killed into, not the roll\./.test(n)));

  // Box grading is strictly pre-dice across all three box tiers (light/even -> +0.5, +1 hat -> 0, loaded -> -0.5).
  const baseRun = createSnap({ formation: "iPro", concept: "paBoot", kill: "zoneRun", coverage: "cover2", knobs: KNOBS, seed: 7 });
  command(baseRun, { type: "kill" });
  command(baseRun, { type: "snap" });
  for (let i = 0; i < 600 && baseRun.phase !== "dead"; i++) step(baseRun);
  baseRun.box = { inBox: 6, blockers: 7 };
  baseRun.result = { kind: "run", yards: -3, td: false, t: 1.5, note: "Handed off: -3." };
  assert.equal(gradeSnap(baseRun).play, 0.5, "light box grades +0.5 even on a negative yardage roll");
  baseRun.box = { inBox: 7, blockers: 7 };
  assert.equal(gradeSnap(baseRun).play, 0.5, "even hats (7v7) grades +0.5");
  baseRun.box = { inBox: 8, blockers: 7 };
  assert.equal(gradeSnap(baseRun).play, 0, "one extra hat (8v7) grades 0.0");
  baseRun.box = { inBox: 9, blockers: 7 };
  baseRun.result = { kind: "run", yards: 22, td: false, t: 1.5, note: "Handed off: +22." };
  assert.equal(gradeSnap(baseRun).play, -0.5, "loaded box (9v7) grades -0.5 even on a big yardage roll");
});

test("Situation call rules: 13s no mesh, chase <=5:00 no RPO/bubble, 2012 Ravens no quick/mesh, and 0-TO <=2:10 / 1-TO <=1:00 static + sideline/vertical kills", () => {
  const MIDDLE = new Set(["texas", "mesh", "drive", "dagger", "zIn", "lion", "spacing"]);
  for (const book of PLAYBOOK_ORDER) {
    // 1. 13 Seconds: no mesh or quick primary or kill.
    for (let i = 0; i < 40; i++) {
      const sc = buildScenario(createRng(`rule-13s:${book}:${i}`), {
        down: 1, togo: 10, los: 25, ballX: 26.67, quarter: 4, clock: 13, score: -3, passOnly: true,
        situationCall: { mode: "twoMin", need: "fg", timeouts: 3, oppTimeouts: 1, urgent: true },
      }, KNOBS, { book });
      assert.notEqual(sc.concept, "mesh", `13s ${book} primary mesh`);
      assert.notEqual(sc.kill, "mesh", `13s ${book} kill mesh`);
      assert.notEqual(sc.play?.type, "quick", `13s ${book} primary quick`);
      assert.equal(hasShortFirstRead(sc.concept), false, `13s ${book} primary ${sc.concept} has short first read`);
      assert.equal(hasShortFirstRead(sc.kill), false, `13s ${book} kill ${sc.kill} has short first read`);
      assert.equal(sc.motion, null, `13s ${book} static`);
      assert.equal(sc.snapCount, 1, `13s ${book} on one`);
    }
    // 1b. Chase <= 25s needing yards: same short-first-read rule in all five books.
    for (let i = 0; i < 40; i++) {
      const sc = buildScenario(createRng(`rule-chase25:${book}:${i}`), {
        down: 1, togo: 10, los: 30, ballX: 26.67, quarter: 4, clock: 22, score: -10, passOnly: true,
        situationCall: { mode: "chase", need: "two-scores", timeouts: 1, oppTimeouts: 2, urgent: true },
      }, KNOBS, { book });
      assert.equal(hasShortFirstRead(sc.concept), false, `chase<=25 ${book} primary ${sc.concept} has short first read`);
      assert.equal(hasShortFirstRead(sc.kill), false, `chase<=25 ${book} kill ${sc.kill} has short first read`);
    }
    // 2. Chase <= 5:00: no RPO or bubbleScreen; > 5:00 still allowed for spread books.
    for (let i = 0; i < 50; i++) {
      const sc = buildScenario(createRng(`rule-chase300:${book}:${i}`), {
        down: 1, togo: 10, los: 35, ballX: 26.67, quarter: 4, clock: 294, score: -14, passOnly: true,
        situationCall: { mode: "chase", need: "td", timeouts: 2, oppTimeouts: 3, urgent: false },
      }, KNOBS, { book });
      assert.notEqual(sc.play?.type, "rpo", `chase<=300 ${book} rpo`);
      assert.notEqual(sc.concept, "bubbleScreen", `chase<=300 ${book} bubbleScreen`);
    }
    // 3. 2012 Ravens (twoMin TD, 0 TO, <= 75s, los <= 35): no quick, no mesh, static, sideline/vertical kills.
    for (let i = 0; i < 40; i++) {
      const sc = buildScenario(createRng(`rule-ravens:${book}:${i}`), {
        down: 1, togo: 10, los: 23, ballX: 26.67, quarter: 4, clock: 69, score: -7, passOnly: true,
        situationCall: { mode: "twoMin", need: "td", timeouts: 0, oppTimeouts: 2, urgent: true },
      }, KNOBS, { book });
      assert.notEqual(sc.play?.type, "quick", `ravens ${book} quick`);
      assert.notEqual(sc.concept, "mesh", `ravens ${book} mesh`);
      assert.equal(MIDDLE.has(sc.concept), false, `ravens ${book} middle primary ${sc.concept}`);
      assert.equal(MIDDLE.has(sc.kill), false, `ravens ${book} middle kill ${sc.kill}`);
      assert.equal(sc.motion, null);
      assert.equal(sc.snapCount, 1);
      const st = createSnap(snapSetup({ knobs: KNOBS, options: { terminology: "book" } }, sc));
      assert.equal(st.motionMan, null, `ravens ${book} no motion`);
      assert.equal(st.shifts || 0, 0);
      command(st, { type: "set" });
      for (let t = 0; t < 40; t++) step(st);
      assert.equal(st.shifts || 0, 0, `ravens ${book} no shiftSystem`);
    }
    // 4. 0 TO <= 2:10 (130s) and 1 TO <= 1:00 (60s), including backed up (los=3) and red zone (los=86),
    // even when buildScenario is called directly without setting urgent: true.
    for (const [to, clk, los] of [[0, 130, 25], [0, 81, 17], [0, 95, 3], [0, 70, 86], [1, 60, 30], [1, 45, 86]]) {
      for (let i = 0; i < 25; i++) {
        const sc = buildScenario(createRng(`rule-p52:${book}:${to}:${clk}:${los}:${i}`), {
          down: 1, togo: 10, los, ballX: 26.67, quarter: 4, clock: clk, score: -3, passOnly: true,
          situationCall: { mode: "twoMin", need: "fg", timeouts: to, oppTimeouts: 1, urgent: false },
        }, KNOBS, { book });
        assert.equal(sc.motion, null, `p52 ${book} ${to}TO ${clk}s los=${los} static`);
        assert.equal(sc.snapCount, 1, `p52 ${book} ${to}TO ${clk}s los=${los} on one`);
        assert.equal(MIDDLE.has(sc.concept), false, `p52 ${book} ${to}TO ${clk}s los=${los} primary ${sc.concept}`);
        assert.equal(MIDDLE.has(sc.kill), false, `p52 ${book} ${to}TO ${clk}s los=${los} kill ${sc.kill}`);
        if (los >= 82) {
          assert.notEqual(sc.concept, "verts");
          assert.notEqual(sc.kill, "verts");
          assert.notEqual(sc.concept, "allGoSpecial");
          assert.notEqual(sc.kill, "allGoSpecial");
        }
      }
    }
  }
});

test("Checked calls use the book's own concept name in label, relay, and line replay with full audio coverage", () => {
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "qb", "audio", "manifest.json"), "utf8"));
  const has = (id) => id in manifest.clips;
  const relayHas = (id) => has(relayId(id));

  const cases = [
    ["mccarthy", "slantFlat", "Dragon", null],
    ["mccarthy", "verts", "All-Go", null],
    ["shanahan", "drive", "Shallow", null],
    ["shanahan", "paBoot", "Boot Keeper", null],
    ["shanahan", "zoneRun", "Wide Zone", null],
    ["shanahan", "rbScreen", "RB Screen", "gunTrey"],
    ["mcvay", "leakShot", "Leak Shot", "gunTrips"],
    ["mcvay", "leakShot", "13 Leak Shot", "tight13"],
    ["reid", "mesh", "Mesh", "gunTrips"],
    ["reid", "mesh", "Bunch Mesh", "gunBunch"],
    ["johnson", "paBoot", "Boot Flood", null],
    ["johnson", "zoneRun", "Duo", null],
    ["mcvay", "zoneRun", "Duo", null],
  ];

  for (const [book, concept, expected, formation] of cases) {
    assert.equal(bookConceptName(book, concept, formation ? { formation } : {}), expected);
    const play = PLAYBOOKS[book].plays.find((p) => p.concept !== concept) || PLAYBOOKS[book].plays[0];
    const fk = formation || play.formations[0];
    const s = createSnap({
      formation: fk,
      concept: play.concept,
      kill: concept,
      coverage: "cover3",
      terminology: "book",
      book: bookSetup(book, play, fk),
      knobs: KNOBS,
      seed: 11,
    });
    assert.ok(s.call.some((t) => t.text === `Kill ${expected}`), `${book} (${fk}) pre-kill token names ${expected}: ${s.call.map((t) => t.text).join(" | ")}`);
    command(s, { type: "set" });
    command(s, { type: "kill" });
    assert.ok(s.call.some((t) => t.text === `Kill → ${expected}`), `${book} (${fk}) killed label names ${expected}: ${s.call.map((t) => t.text).join(" | ")}`);
    const killRelay = relayTokens(callTokens(s.call), 1);
    const speakWant = expected.replace(/^13\b/, "one three").replace(/-/g, " ");
    assert.ok(killRelay.some((t) => t.text === `Kill → ${expected}` && t.speak === speakWant), `${book} (${fk}) killed relay uses ${expected}`);
    assert.deepEqual(callClipGroups(s.call, has).missing, [], `${book} (${fk}) killed coach audio`);
    assert.deepEqual(callClipGroups(killRelay.filter((t) => t.kind !== "count" && t.kind !== "break"), relayHas).missing, [], `${book} (${fk}) killed relay audio`);
  }

  // Live flow: McCarthy audibles to slantFlat ("Dragon"), then presses R at the line to replay the checked call.
  const h = makeHarness({ skipAnalyze: true });
  h.prefs.playbook = "mccarthy";
  h.sitCtrl.start("2010-afccg-steelers-256-3to", { seed: "audible-dragon-check", asyncAnalyze: false });
  h.flow.skipAhead();
  for (let i = 0; i < 6 && h.app.huddle; i++) {
    h.flow.doSnap();
    h.flow.tick(0.5);
  }
  assert.equal(h.app.huddle, false);
  assert.equal(h.flow.act({ type: "audible", concept: "slantFlat" }), true);
  assert.ok(h.app.state.call.some((t) => t.text === "Audible → Dragon"), `McCarthy audible label: ${h.app.state.call.map((t) => t.text).join(" | ")}`);
  h.flow.replayTheCall();
  const replayed = h.app.flow.script.lines.map((l) => l.text);
  assert.ok(replayed.includes("Audible → Dragon"), `Line replay reflects checked call: ${replayed.join(" | ")}`);
  const audRelay = relayTokens(h.app.flow.script.lines, 1);
  assert.ok(audRelay.some((t) => t.text === "Audible → Dragon" && t.speak === "Dragon"));
  assert.deepEqual(callClipGroups(h.app.flow.script.lines, has).missing, []);
  assert.deepEqual(callClipGroups(audRelay.filter((t) => t.kind !== "count" && t.kind !== "break"), relayHas).missing, []);

  // No-huddle R replay during coordinator's opening read after an audible OR kill refreshes script to the checked call and keeps clock running (lineReplay).
  for (const checkKind of ["audible", "kill"]) {
    const nh = makeHarness({ skipAnalyze: true });
    nh.prefs.playbook = "mccarthy";
    nh.sitCtrl.start("2021-div-chiefs-13-seconds-fg", { playbook: "mccarthy", seed: `nohuddle-${checkKind}`, asyncAnalyze: false });
    assert.equal(nh.app.huddle, false, "13-second drill starts at the line with no huddle");
    assert.equal(nh.app.flow.stage, "call", "coordinator's opening read is still playing");
    const target = checkKind === "audible" ? "mesh" : nh.app.state.killConcept;
    assert.equal(nh.flow.act(checkKind === "audible" ? { type: "audible", concept: target } : { type: "kill" }), true);
    const want = `${checkKind === "audible" ? "Audible" : "Kill"} → ${bookConceptName("mccarthy", target, { formation: nh.app.state.formation })}`;
    assert.ok(nh.app.state.call.some((t) => t.text === want), `checked call line has ${want}`);
    nh.flow.replayTheCall();
    assert.equal(nh.app.flow.lineReplay, true, `no-huddle replay during opening read (${checkKind}) sets lineReplay`);
    assert.equal(nh.app.flow.replaying, false, `no-huddle replay during opening read (${checkKind}) does not freeze play clock`);
    const nhLines = nh.app.flow.script.lines.map((l) => l.text);
    assert.ok(nhLines.includes(want), `no-huddle replay (${checkKind}) names checked call "${want}": ${nhLines.join(" | ")}`);
  }

  // Unified play-name rule across all 5 books' openings (packages + situations): formation, personnel, and motion words appear only when carried by the call.
  for (const book of PLAYBOOK_ORDER) {
    for (const pkg of bookPackages(book)) {
      const f = FORMATIONS[pkg.formation];
      const sc = {
        down: 1, togo: 10, los: 30, ballX: 26.67, quarter: "Q1", clock: "10:00", score: 0,
        formation: pkg.formation, concept: pkg.p1, kill: pkg.p2, coverage: "cover3", dir: 1,
        book, play: pkg.play, seed: 19,
      };
      const s = createSnap(snapSetup({ knobs: KNOBS, options: { terminology: "book" } }, sc));
      const callStr = s.call.map((t) => t.text).join(" | ");
      if (!/\bbunch\b/i.test(f.name)) assert.doesNotMatch(callStr, /\bBunch Mesh\b/i, `${book}/${pkg.formation}: ${callStr}`);
      if (f.personnel !== "13") assert.doesNotMatch(callStr, /\b13 Leak Shot\b/i, `${book}/${pkg.formation}: ${callStr}`);
      if (!s.motionMan || s.motionType !== "jet") assert.doesNotMatch(callStr, /\b(Jet Sweep|Snap-Motion)\b/i, `${book}/${pkg.formation}: ${callStr}`);
      assert.deepEqual(callClipGroups(s.call, has).missing, [], `${book}/${pkg.formation} opening coach clips`);
      const rel = relayTokens(callTokens(s.call), s.snapCount).filter((t) => t.kind !== "count" && t.kind !== "break");
      assert.deepEqual(callClipGroups(rel, relayHas).missing, [], `${book}/${pkg.formation} opening relay clips`);
    }
  }

  // sheetCall fits Shift only when the call carries a shift (Johnson's static scripts with motion: null drop "Shift").
  const jBook = bookSetup("johnson", null);
  const jStatic = sheetCall({ book: jBook, formation: "gunTrips", dir: -1, motion: null, play: "Shift Slant-Flat", protection: { slide: 1, count: 6 } });
  assert.equal(jStatic.map((t) => t.text).join(", "), "11, Gun Trips Left, 2 Jet, Slant-Flat");
  assert.deepEqual(callClipGroups(jStatic, has).missing, [], "sheetCall static Johnson slant-flat audio");
  const jShift = sheetCall({ book: jBook, formation: "gunTrips", dir: -1, motion: null, shift: true, play: "Shift Slant-Flat", protection: { slide: 1, count: 6 } });
  assert.equal(jShift.map((t) => t.text).join(", "), "11, Gun Trips Left, 2 Jet, Shift Slant-Flat");
  const jYShift = sheetCall({ book: jBook, formation: "gunDoubles", dir: -1, motion: { label: "Y", type: "shift" }, play: "Shift Slant-Flat", protection: { slide: 1, count: 6 } });
  assert.equal(jYShift.map((t) => t.text).join(", "), "11, Gun Doubles Left, Y Shift, 2 Jet, Slant-Flat");
});

test("Situations run film holds scorebug, barks, sounds, and holds until the run ends or is skipped", () => {
  const stepRunToFilm = (h) => {
    const s = h.app.state;
    while (h.app.huddle) {
      h.flow.skipAhead();
      h.flow.tick(0.5);
    }
    h.flow.doSnap();
    for (let k = 0; k < 360 && s.phase === "presnap"; k++) {
      h.flow.tick(0.02);
      if (k % 90 === 89 && s.phase === "presnap") h.flow.doSnap();
    }
    assert.ok(
      s.phase === "live" || h.app.runFilm,
      `run snap left presnap (phase=${s.phase}, huddle=${h.app.huddle}, atLine=${s.atLine}, huts=${s.huts}/${s.snapCount}, queued=${s.queuedHuts}, auto=${JSON.stringify(s.auto)}, motion=${JSON.stringify(s.motion && { done: s.motion.done, idx: s.motion.idx, settle: !!s.motion.settle })}, keying=${!!h.app.keying})`,
    );
    for (let i = 0; i < 300 && !h.app.runFilm; i++) {
      h.flow.tick(0.02);
    }
    assert.ok(h.app.runFilm, "handoff starts run film");
  };

  // Run across multiple four-minute situations & books, testing both full playback and skipFilm(),
  // plus high-stakes edge cases (TD / pendingTry, turnover on downs, two-minute warning, clock zero).
  const runCases = [
    { sitId: "2023-wc-lions-407-1to", book: "shanahan", seed: "proof-run-5", skip: false, mutate: null },
    { sitId: "2023-wc-lions-407-1to", book: "shanahan", seed: "proof-run-5", skip: true, mutate: null },
    { sitId: "2023-wc-lions-407-1to", book: "shanahan", seed: "proof-run-5", skip: false, mutate: (ser) => { ser.los = 96; ser.togo = 4; } }, // TD -> pendingTry hold & TD bark
    { sitId: "2023-wc-lions-407-1to", book: "shanahan", seed: "proof-run-1", skip: false, mutate: (ser) => { ser.down = 4; ser.togo = 9; } }, // Turnover on downs -> over hold
    { sitId: "2023-wc-lions-407-1to", book: "shanahan", seed: "proof-run-5", skip: false, mutate: (ser) => { ser.clock = 122; ser.twoMinute = false; } }, // Two-minute warning bark
    { sitId: "2023-wc-lions-407-1to", book: "shanahan", seed: "proof-run-5", skip: true, mutate: (ser) => { ser.clock = 2; ser.twoMinute = true; } }, // Clock runs out -> over hold
  ];

  withFakeDom(({ allText }) => {
    for (const tc of runCases) {
      const h = makeHarness({ skipAnalyze: true });
      h.prefs.playbook = tc.book;
      const emitted = [];
      for (const evName of [EV.WHISTLE, EV.TOUCHDOWN, EV.RESULT, EV.FIRST_DOWN]) {
        h.events.on(evName, () => emitted.push(evName));
      }
      const game = h.sitCtrl.start(tc.sitId, { playbook: tc.book, seed: tc.seed, asyncAnalyze: false });
      const ser = game.sitGame.series;
      if (tc.mutate) {
        const prevLos = ser.los;
        tc.mutate(ser);
        const dLos = ser.los - prevLos;
        h.app.state.down = ser.down;
        h.app.state.togo = ser.togo;
        h.app.state.los = ser.los;
        h.app.scenario.down = ser.down;
        h.app.scenario.togo = ser.togo;
        h.app.scenario.los = ser.los;
        if (dLos) {
          for (const p of [...h.app.state.offense, ...h.app.state.defense]) {
            p.y += dLos;
            if (p.home) p.home.y += dLos;
            if (p.show) p.show.y += dLos;
            if (p.true) p.true.y += dLos;
          }
          if (h.app.state.ball) h.app.state.ball.y += dLos;
        }
      }
      assert.equal(!!(h.app.state.drop && h.app.state.drop.run), true, `${tc.sitId}/${tc.seed} drew a run call`);

      // Snapshot pre-snap state and scorebug text, plus clone series to compute today's exact expected end state.
      while (h.app.huddle) {
        h.flow.skipAhead();
        h.flow.tick(0.5);
      }
      const preBug = allText(situationScorebug(game));
      const preSnap = {
        down: ser.down,
        togo: ser.togo,
        los: ser.los,
        clock: ser.clock,
        us: ser.us,
        them: ser.them,
        over: ser.over,
        pendingTry: ser.pendingTry,
      };
      const expectedSeries = structuredClone(ser);
      const barksBeforeSnap = h.log.barks.length;

      stepRunToFilm(h);
      const s = h.app.state;
      const preFilmT = s.handoffT ?? s.t;
      const preFilmEndX = s.ball && s.ball.x !== undefined ? s.ball.x : ser.ballX;

      // Step partway through the run film and verify NOTHING of the result has shown, sounded, or held.
      for (let i = 0; i < 15 && h.app.runFilm; i++) h.flow.tick(1 / 60);
      assert.ok(h.app.runFilm, "still inside run film");
      assert.equal(allText(situationScorebug(game)), preBug, `scorebug during run film equals pre-snap (${tc.seed})`);
      assert.deepEqual(
        { down: ser.down, togo: ser.togo, los: ser.los, clock: ser.clock, us: ser.us, them: ser.them, over: ser.over, pendingTry: ser.pendingTry },
        preSnap,
        "series fields unchanged during run film",
      );
      assert.equal(h.app.lastEntry, null, "lastEntry held until film ends");
      assert.equal(game.snaps.length, 0, "snaps list held until film ends");
      assert.equal(emitted.length, 0, `no whistle/result/TD/first-down events during film: ${emitted.join(",")}`);
      assert.equal(h.log.banners.length, 0, "no result banner during film");
      assert.equal(h.log.lowerThirds.length, 0, "no lower third during film");
      assert.equal(h.log.barks.slice(barksBeforeSnap).filter((b) => /touchdown|two-minute|timeout/i.test(b)).length, 0, "no result barks during film");
      const midAvail = h.sitCtrl.availableActions();
      assert.equal(midAvail.pendingTry, false, "pendingTry hold does not trip during film");
      assert.equal(!!(midAvail.series && midAvail.series.over), false, "over hold does not trip during film");

      // Finish or skip the run film.
      if (tc.skip) {
        assert.equal(h.flow.skipFilm(), true);
      } else {
        for (let i = 0; i < 60 * 12 && h.app.runFilm; i++) h.flow.tick(1 / 60);
      }
      assert.equal(h.app.runFilm, null, "run film ended");
      assert.equal(s.phase, "dead", "state is dead after film");
      assert.ok(h.app.lastEntry, "lastEntry populated after film");
      assert.ok(emitted.includes(EV.WHISTLE) && emitted.includes(EV.RESULT), "whistle and result fire after film");

      // Compare final series and scorebug text against applying the play with pre-film snap timing (today's exact end state).
      applyPlay(expectedSeries, { ...s.result, oob: false }, { oob: false, playTime: playDuration(preFilmT), endX: preFilmEndX });
      assert.deepEqual(
        { down: ser.down, togo: ser.togo, los: ser.los, clock: ser.clock, running: ser.running, us: ser.us, them: ser.them, over: ser.over, pendingTry: ser.pendingTry },
        { down: expectedSeries.down, togo: expectedSeries.togo, los: expectedSeries.los, clock: expectedSeries.clock, running: expectedSeries.running, us: expectedSeries.us, them: expectedSeries.them, over: expectedSeries.over, pendingTry: expectedSeries.pendingTry },
        "series end state after run film matches today's exact end state",
      );
      const expectedGame = { ...game, sitGame: { ...game.sitGame, series: expectedSeries } };
      assert.equal(allText(situationScorebug(game)), allText(situationScorebug(expectedGame)), "scorebug text after film matches today's");
    }
  });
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

// A situation with no answer keys, and helpers to stage and end a snap.
function staged(id, { book = "shanahan", seed = "audit", huddleStyle = "standard" } = {}) {
  const h = makeHarness({ skipAnalyze: true });
  h.prefs.huddleStyle = huddleStyle;
  const game = h.sitCtrl.start(id, { seed, playbook: book, asyncAnalyze: false });
  const ser = () => game.sitGame.series;
  const tick = (sec, until = () => false) => {
    for (let i = 0; i < sec * 30 && !until(); i++) h.flow.tick(1 / 30, i * 33);
  };
  // Up to the last frame of the huddle.
  const huddle = () => tick(40, () => h.app.flow.stage === "break" && h.app.flow.breakT > 1.5);
  const stage = (o) => {
    Object.assign(ser(), o);
    if ("running" in o) ser().clockStart = o.running ? "running" : "snap";
    if ("clock" in o) ser().twoMinute = o.clock <= 120;
    game.needRunoff = false;
    h.sitCtrl.nextSnap();
  };
  const end = (result, notes = []) => {
    const s = h.app.state;
    Object.assign(s, { phase: "dead", t: 4, result: { t: 4, ...result } });
    h.app.recorded = true;
    const entry = { result: s.result, grade: { play: 0, notes }, firstDown: false };
    h.sitCtrl.onSnapCompleted(entry);
    return entry;
  };
  return { ...h, game, ser, tick, huddle, stage, end };
}

test("Situations: an interception gives the opponent the ball where the return ended", () => {
  for (const [returnTo, spot] of [[81.4, 19], [30.2, 70], [104, 20]]) {
    const h = staged("2023-mnf-titans-down-14-dolphins");
    const s = h.ser();
    h.end({ kind: "int", yards: 0, turnover: true, returnTo });
    assert.equal(s.over.oppSpot, spot, `return ended at ${returnTo}`);
  }
});

test("Situations: the next snap is spotted from where the carrier went down", () => {
  const h = staged("2022-wk2-dolphins-down-21-ravens");
  h.stage({ down: 1, togo: 10, los: 30 });
  const s = h.app.state;
  const c = s.byId[s.reads[0].id];
  s.ball.x = 32;
  c.x = 20;
  h.end({ kind: "complete", catcher: c.id, yards: 5 });
  assert.equal(h.ser().plays.at(-1).endX, 20);
  assert.ok(h.ser().ballX < 26, `spotted at ${h.ser().ballX}`);
  h.sitCtrl.nextSnap();
  h.app.state.qb.x = 27;
  h.end({ kind: "sack", yards: -5 });
  assert.equal(h.ser().ballX, 27);
});

test("Situations: near the goal defenders line up and cover inside the end line", () => {
  const coverages = ["cover0", "cover1", "cover2", "tampa2", "twoMan", "cover3", "cover4", "cover6", "cover3Match", "palms", "fireZone", "simPressure"];
  coverages.forEach((coverage, i) => {
    const los = [92, 97, 98, 99][i % 4];
    const s = createSnap({ seed: 20 + i, knobs: KNOBS, los, ballX: 26.67, dir: 1, down: 1, togo: 100 - los, formation: "gunDoubles", concept: "smash", kill: "stick", coverage, auto: true });
    for (const d of s.defense) assert.ok(d.y <= 109 && d.truePre.y <= 109, `${coverage} from ${los}: ${d.id} at ${d.y}`);
    command(s, { type: "snap" });
    let deepest = 0;
    for (let k = 0; k < 240 && s.phase === "live"; k++) {
      step(s);
      for (const d of s.defense) deepest = Math.max(deepest, d.y);
    }
    assert.ok(deepest < 110, `${coverage} from ${los}: a defender reached ${deepest}`);
  });
});

test("Situations: the huddle's cost is charged once and the clocks hold through the call, a replay and recall", () => {
  const h = staged("2023-wc-lions-407-1to");
  assert.ok(h.app.huddle);
  const open = h.ser().playClock;
  h.tick(2);
  h.flow.replayTheCall();
  h.huddle();
  assert.equal(h.ser().playClock, open);
  h.tick(1, () => !h.app.huddle);
  assert.equal(h.app.huddle, false);
  h.tick(1);
  assert.ok(h.ser().playClock < open, "the clock runs at the line");
  h.end({ kind: "complete", yards: 4 });
  const before = h.ser().clock;
  assert.equal(h.sitCtrl.availableActions().nextRunoff.seconds, 30);
  h.sitCtrl.nextSnap();
  h.huddle();
  assert.equal(before - h.ser().clock, 30);
  assert.equal(h.ser().playClock, 20);
  assert.equal(h.app.state.playClock, 20);
  // A short play clock doesn't cut the radio off.
  h.stage({ playClock: 12 });
  h.huddle();
  assert.equal(h.app.state.headsetCut, false);
  assert.equal(h.ser().playClock, 12);
  const r = staged("2022-wc-bills-zero-def-to", { huddleStyle: "recall" });
  r.tick(60);
  assert.equal(r.app.flow.stage, "recall");
  assert.equal(r.app.state.phase, "presnap");
});

test("Situations: tempo follows a change of clock regime and keeps the player's choice within one", () => {
  const h = staged("2025-wc-bears-down-11-packers");
  assert.equal(h.game.tempo, false);
  h.stage({ clock: 200, timeouts: 1, los: 40, down: 1, togo: 10, running: false });
  assert.equal(h.game.tempo, true);
  assert.equal(h.app.huddle, false);
  h.sitCtrl.toggleTempo();
  h.end({ kind: "complete", yards: 5 });
  h.sitCtrl.nextSnap();
  assert.equal(h.game.tempo, false, "his choice stands in the same regime");
  h.sitCtrl.toggleTempo();
  h.stage({ us: h.ser().them + 1 });
  assert.equal(h.game.tempo, false, "ahead, back to the huddle");
});

test("Situations: a timeout saves the game from a 10-second runoff that would end it", () => {
  const delay = (o) => {
    const h = staged("sb58-chiefs-regulation-tying-fg");
    h.stage({ clock: 10, timeouts: 3, los: 70, down: 2, togo: 5, running: true, playClock: 2, ...o });
    const s = h.ser();
    h.sitCtrl.tickPresnap(2.5);
    return { s, note: h.game.snaps.at(-1).result.note };
  };
  const saved = delay({});
  assert.ok(!saved.s.over && saved.s.timeouts === 2);
  assert.match(saved.note, /Timeout used to avoid the 10-second runoff \(2 left\)/);
  assert.ok(delay({ timeouts: 0 }).s.over);
  const earlier = delay({ clock: 60 });
  assert.equal(earlier.s.timeouts, 3, "with time to spare the runoff is taken");
});

test("Situations: a gain rounded up to a first down is announced as one", () => {
  const h = staged("2023-wc-lions-407-1to");
  h.stage({ down: 3, togo: 10, los: 40 });
  const e = h.end({ kind: "complete", yards: 9.8 }, ["Gain of 10.", "Short of the sticks on 3rd down. Throw it past the line to gain."]);
  assert.equal(e.firstDown, true);
  assert.deepEqual(e.grade.notes, ["Moves the chains: +10."]);
});

test("Situations: the spike preview promises the two-minute warning only when getting set reaches it", () => {
  const h = staged("2023-wc-lions-407-1to");
  h.stage({ clock: 133, running: true, playClock: 40 });
  h.app.state.phase = "dead";
  assert.equal(h.sitCtrl.availableActions().spikeRunoff.hitsTwoMin, false);
  h.ser().clock = 130;
  assert.equal(h.sitCtrl.availableActions().spikeRunoff.hitsTwoMin, true);
});

test("opponent drive notes: no takeover at the final whistle and plain counts", () => {
  let over = 0;
  for (let i = 0; i < 400; i++) {
    const g = { quarter: 4, clock: [6, 12, 20, 90][i % 4], us: 20, them: [17, 23][i % 2], timeouts: 0, oppTimeouts: 0, twoMinute: true, endQuarter: 4, drives: [] };
    const d = resolveOpponentPossession(g, [30, 60, 80, 97][(i >> 2) % 4], createRng(`n${i}`));
    assert.doesNotMatch(d.note, /\b1 yards|drove 0 yards|went \d+ plays/);
    if (d.endClock <= 0) {
      over++;
      assert.doesNotMatch(d.note, /take over|ball at|punted to|free kick to/);
    }
  }
  assert.ok(over > 50);
});
