// A flag on a screen (sim/screen-rules.js) through the game flow, and the
// screen practice link (fp/js/screen-practice.js).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createGameEvents, EV } from "../qb/js/app/game-events.js";
import { createSnapFlow, scoreGoalLine } from "../qb/js/app/snap-flow.js";
import { createSituationsController, FOUL_WORDS } from "../qb/js/app/situations-flow.js";
import { createTendencies } from "../qb/js/app/tendencies.js";
import { newSeries, applyPlay, applyTry, playDuration, PLAY_CLOCK } from "../qb/js/sim/series.js";
import { SITUATIONS, startSituation, advancePossession } from "../qb/js/sim/situations.js";
import { FOUL, SCREEN_WORDS, enforceScreen, foulYards, screenFeedback } from "../qb/js/sim/screen-rules.js";
import { createGame, recordSnap, snapSetup, startSnap } from "../qb/js/sim/game.js";
import { command, step } from "../qb/js/sim/engine.js";
import { analyzeSnap } from "../qb/js/sim/oracle.js";
import { gradeSnap } from "../qb/js/sim/grading.js";
import { PLAYBOOKS } from "../qb/js/sim/playbooks.js";
import { CONCEPTS } from "../qb/js/sim/offense.js";
import { COVERAGES } from "../qb/js/sim/defense.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { createRng } from "../qb/js/sim/rng.js";
import { observeSnap } from "../qb/js/comparison/observe.js";
import { snapshotDaily, applyDailyResume } from "../qb/fp/js/resume.js";
import { SNAP_OPTIONS } from "../qb/fp/js/options.js";
import { SCREENS, PRACTICE_START, defaultSeed, practiceScenario, screenPackage, screenPractice, practiceGuideParams } from "../qb/fp/js/screen-practice.js";
import { screenSetup, screenSnap, playScreen } from "./qb-sim/screen-snaps.mjs";
import { ALL, byId } from "../qb/fp/js/situation-words.js";

const OPTIONS = { ...SNAP_OPTIONS, playerEyes: true };
const KINDS = Object.keys(SCREENS);
const link = (q) => screenPractice(new URLSearchParams(q));
const spot = (o = {}) => ({ down: 1, togo: 10, los: PRACTICE_START.los, ballX: PRACTICE_START.ballX, quarter: 1, clock: 900, score: 0, ...o });
const simGame = { knobs: { ...KNOBS, crowdNoise: 0 }, options: { terminology: "book", snapOptions: OPTIONS } };
const onTime = (r) => (r.bubble ? 0.8 : r.readyAt + 0.05);
// Seconds past `turnAt` each screen is held to draw a flag, and when the
// quarterback starts backing up to have that time (screen-practice.js).
const LATE = { bubble: { hold: 1, back: null }, rb: { hold: 0.85, back: 0.5 }, te: { hold: 0.8, back: null } };
const foul = (los = 50, was = {}) => {
  const n = foulYards(los);
  return { kind: "penalty", why: FOUL, yards: -n, by: "o_Z", catcher: "o_H", note: SCREEN_WORDS.note(n), penalty: { foul: FOUL, yards: n, by: "o_Z", on: "d_RCB", pass: 4, contact: 4, zone: "clear" }, calledBack: { kind: "complete", catcher: "o_H", yards: 8, ...was }, t: 4 };
};

// ---------------------------------------------------------------- the series

test("an accepted foul takes its yards off the previous spot and replays the down", () => {
  for (let los = 1; los <= 99; los += 3) {
    for (let down = 1; down <= 4; down++) {
      const s = newSeries({ quarter: 1, clock: 600, los, down, togo: Math.min(7, 100 - los) });
      const { togo, ballX } = s;
      const cost = foulYards(los);
      const e = applyPlay(s, foul(los, { yards: 100 - los, td: true }), { playTime: 6, endX: 40 });
      assert.equal(s.los, los - cost);
      assert.equal(s.togo, togo + cost);
      assert.equal(s.down, down);
      assert.equal(s.ballX, ballX);
      assert.equal(s.clock, 594, "the play's time stays used");
      assert.equal(s.over, null);
      assert.equal(s.us, 0);
      assert.ok(e.penalty && !e.td && !e.firstDown && !e.turnover);
      assert.equal(e.gained + cost, 0);
      assert.equal(s.playClock, PLAY_CLOCK.admin);
    }
  }
  const deep = newSeries({ los: 6 });
  applyPlay(deep, { ...foul(50) });
  assert.equal(deep.los, 3, "never more than half the distance");
});

test("the clock after a foul: ready for play, or the snap late in a half", () => {
  const after = (quarter, clock, was) => {
    const s = newSeries({ quarter, clock, los: 40 });
    applyPlay(s, foul(40, was), { playTime: 5 });
    return s;
  };
  for (const [q, c] of [[1, 60], [2, 200], [3, 100], [4, 400]]) {
    const s = after(q, c);
    assert.ok(s.running, `Q${q} ${c}`);
    assert.equal(s.clockStart, "ready");
  }
  for (const [q, c] of [[2, 100], [2, 123], [4, 250], [4, 100]]) {
    const s = after(q, c);
    assert.ok(!s.running, `Q${q} ${c}`);
    assert.equal(s.clockStart, "snap");
  }
  assert.ok(!after(1, 500, { kind: "incomplete", yards: 0 }).running, "a clock that would have stopped stays stopped");
  const rolled = after(1, 3);
  assert.equal(rolled.quarter, 2);
  assert.ok(!rolled.running && !rolled.over);
  for (const q of [2, 4]) {
    const s = after(q, 4, { td: true, yards: 60 });
    assert.equal(s.over.kind, "clock", "an offensive foul doesn't extend the half");
    assert.equal(s.us, 0);
    assert.ok(!s.untimedDown);
  }
});

test("a flagged two-point try fails, and drive records carry the foul", () => {
  const s = newSeries({ quarter: 4, clock: 200, los: 90, us: 14, them: 22, tryChoice: true });
  applyPlay(s, { kind: "run", yards: 10, td: true });
  const res = applyTry(s, "two", null, foul(98, { td: true, yards: 2 }));
  assert.equal(res.good, false);
  assert.equal(s.us, 20);
  assert.match(res.note, /penalty/);

  const g = startSituation(SITUATIONS[0]);
  const from = g.series.los;
  const cost = foulYards(from);
  applyPlay(g.series, foul(from));
  applyPlay(g.series, { kind: "int", yards: 0 });
  advancePossession(g, createRng("drive"));
  assert.equal(g.drives[0].plays, 2);
  assert.equal(g.drives[0].endLos, from - cost);
});

// ---------------------------------------------------------------- the flow

function harness({ daily = null, keys = async () => null } = {}) {
  const app = { game: null, state: null, scenario: null, knobs: null, huddle: false, paused: false, frames: [], replay: null, eventsSeen: 0, lastPhase: null, lastEntry: null, menu: null };
  const log = { barks: [], banners: [], summaries: 0, saves: 0, timers: 0 };
  const events = createGameEvents();
  const prefs = { playbook: "mccarthy", terminology: "book", huddleStyle: "standard" };
  const noop = () => {};
  let ctrl = null;
  const ui = {
    refresh: noop, closeMenu: noop, loading: noop, loaded: noop, gameReady: noop, summary: noop, snapStarting: noop, snapStarted: noop,
    shake: noop, cheer: noop, lowerThird: noop, dots: noop, replayStarted: noop, tape: noop,
    radio: { call: noop, relay: noop, said: noop, cut: noop, hide: noop },
    situationSummary: () => log.summaries++,
    bark: (t) => log.barks.push(t),
    banner: (t, tone) => log.banners.push([t, tone]),
  };
  const flow = createSnapFlow({
    app, events, prefs, ui,
    oracle: { daily: async () => daily, analyze: keys, replace: async () => null },
    sitHooks: { tickPresnap: (dt) => ctrl.tickPresnap(dt), applyCommandCost: (d) => ctrl.applyCommandCost(d), onBeforeSnap: () => ctrl.onBeforeSnap(), onSnapCompleted: (e) => ctrl.onSnapCompleted(e) },
    savePrefs: () => log.saves++,
    tendencies: createTendencies(null),
    dateKey: "2026-12-30",
    clock: { now: () => 0, later: () => ++log.timers, cancel: noop },
  });
  ctrl = createSituationsController({ app, flow, prefs, ui, snapOptions: OPTIONS });
  return { app, flow, ctrl, log, prefs, events };
}

const tick = (h) => h.flow.tick(1 / 60, 0);
function snapIt(h) {
  const s = h.app.state;
  for (let i = 0; i < 600 && s.phase === "presnap"; i++) {
    if (h.app.huddle) h.flow.skipAhead();
    else h.flow.doSnap();
    tick(h);
  }
  assert.equal(s.phase, "live");
  return s;
}
function playOut(h, at) {
  const s = snapIt(h);
  const r = s.screen.rules;
  const when = at ?? onTime(r);
  for (let i = 0; i < 2400 && s.phase !== "dead"; i++) {
    if (s.phase === "live" && s.t >= when && !s.throwQueue) h.flow.throwTo(r.id, "bullet");
    // (The last step is taken by hand so the test can settle the result.)
    step(s, 1 / 60);
  }
  assert.equal(s.phase, "dead");
  return s;
}
// Makes the finished snap an accepted foul, whatever the dice did.
function flagIt(s, was = {}) {
  const R = s.screen.rules;
  const t = s.t;
  s.throwInfo = s.throwInfo || { targetId: R.id, t: R.turnAt + 1, commandT: R.turnAt + 1, pressure: "clean" };
  const call = { safe: false, pass: 4, contact: 4, by: s.screen.stalk[0], on: s.defense[0].id, risk: 1, zone: "clear", caught: true, catcher: R.id, flag: true, outcome: "flag", yards: foulYards(s.los) };
  s.throwInfo.screen = R.call = call;
  R.flag = true;
  s.result = { ...enforceScreen(s, { kind: "complete", catcher: R.id, yards: Math.min(8, 100 - s.los), ...was }), t, timeToThrow: s.throwInfo.t };
  return s;
}
async function settle(h) {
  tick(h);
  await new Promise((r) => setTimeout(r, 0));
  assert.ok(h.app.lastEntry, "the snap was recorded");
  return h.app.lastEntry;
}
const named = (h, name) => h.events.log.filter((e) => e.name === name);

let teKey = null;
const teScenario = () => ({ ...practiceScenario("te", defaultSeed("te"), 0, spot(), simGame.knobs), quarter: "Q1", clock: "15:00" });
const keyOfTe = () => (teKey ||= analyzeSnap({ ...snapSetup(simGame, teScenario()), playerEyes: false }));

test("Daily: a flagged snap is used and graded, with the penalty event and banner", async () => {
  const scenarios = Array.from({ length: 5 }, teScenario);
  const h = harness({ daily: { scenarios, weather: null }, keys: async () => keyOfTe() });
  await h.flow.newGame({ gameOptions: { snapOptions: OPTIONS }, firstSnap: { ...teScenario(), analysis: keyOfTe() } });
  const s = flagIt(playOut(h));
  const timers = h.log.timers;
  const entry = await settle(h);
  assert.equal(h.app.game.index, 1);
  assert.equal(h.app.game.snaps.length, 1);
  assert.equal(h.app.game.stats.att, 0);
  assert.equal(entry.grade.label, "Flag");
  assert.ok(entry.grade.play < 0);
  assert.ok(!h.app.game.scenarios[0].replays);
  assert.ok(h.log.timers - timers <= 1);
  const [pen] = named(h, EV.PENALTY);
  assert.equal(pen.detail.kind, "penalty");
  assert.equal(pen.detail.yards, -10);
  assert.equal(pen.detail.foul, FOUL);
  assert.equal(pen.detail.by, s.result.by);
  assert.equal(named(h, EV.RESULT)[0].detail.kind, "penalty");
  assert.equal(named(h, EV.CATCH).length + named(h, EV.FIRST_DOWN).length, 0);
  assert.deepEqual(h.log.banners, [["Flag: Pass interference", "bad"]]);

  // It counts as a throw, a wrong and risky one.
  assert.equal(entry.tendency.kind, "throw");
  assert.equal(entry.tendency.right, 0);
  assert.equal(entry.tendency.risk, 1);
  const credited = observeSnap({ ...s, analysis: null }, { checks: { decision: "right", timing: "on" } });
  assert.equal(credited.right, 0);

  // And it survives a reload.
  const saved = JSON.parse(JSON.stringify(snapshotDaily(h.app.game, "2026-12-30")));
  const again = createGame("daily", KNOBS, { dateKey: "2026-12-30", playbook: "mccarthy", prebuilt: { scenarios, weather: null } });
  assert.ok(applyDailyResume(again, saved));
  assert.deepEqual(again.snaps[0].result, { kind: "penalty", yards: -10, td: false, why: FOUL, calledBack: { kind: "complete", yards: 8, td: false } });
  assert.equal(again.snaps[0].grade.label, "Flag");
});

test("a called-back catch at the goal line is told as a touchdown", () => {
  const s = { phase: "dead", los: 95, result: foul(95, { yards: 5 }) };
  scoreGoalLine(s);
  assert.equal(s.result.calledBack.td, true);
  assert.ok(!s.result.td);
  assert.equal(s.result.yards, -10);
});

// A real situation's shape with a screen on every snap.
function drill(start = {}, goal = {}) {
  const base = SITUATIONS.find((x) => x.goal.tryChoice);
  return { ...base, start: { ...base.start, quarter: 1, clock: 600, us: 7, them: 7, los: 40, down: 2, togo: 6, timeouts: 3, oppTimeouts: 0, running: false, clockStart: "snap", ...start }, goal: { ...base.goal, ...goal } };
}
function drillGame(start, goal) {
  const h = harness();
  const game = h.ctrl.start(drill(start, goal), { seed: "flow" });
  // The same drill with screens called, minus practice's own rules.
  game.practice = { scenario: (n, sit, knobs) => practiceScenario("te", defaultSeed("te"), n, sit, knobs) };
  game.practiceSnaps = 0;
  h.ctrl.nextSnap();
  return { h, game, series: game.sitGame.series };
}

test("Situations: the foul is enforced and the next snap replays the down", async () => {
  const { h, game, series } = drillGame();
  const s = flagIt(playOut(h));
  const entry = await settle(h);
  assert.equal(series.down, 2);
  assert.equal(series.los, 30);
  assert.equal(series.togo, 16);
  assert.equal(series.clock, 600 - playDuration(s.t, s));
  assert.equal(entry.firstDown, false);
  assert.equal(game.stats.att, 0);
  assert.equal(named(h, EV.PENALTY).length, 1);
  assert.deepEqual(h.log.banners.at(-1), ["Flag: Pass interference", "bad"]);
  const preview = h.ctrl.availableActions().nextRunoff;
  assert.ok(preview.seconds > 0 && preview.seconds < PLAY_CLOCK.admin);
  const before = series.clock;
  h.ctrl.nextSnap();
  assert.equal(before - series.clock, preview.seconds);
  assert.ok(series.playClock > 0);
  assert.equal(h.app.scenario.down, 2);
  assert.equal(h.app.scenario.los, 30);
  assert.equal(h.app.scenario.togo, 16);
});

test("Situations: words for a foul on a two-point try and as time runs out", async () => {
  const a = drillGame({ quarter: 4, clock: 200, los: 90, us: 14, them: 22 }, { tryChoice: true });
  applyPlay(a.series, { kind: "run", yards: 10, td: true });
  a.h.ctrl.chooseTry("two");
  flagIt(playOut(a.h), { yards: 2, td: true });
  const e = await settle(a.h);
  assert.deepEqual(e.twoPt, { good: false, penalty: true });
  assert.equal(e.result.note, FOUL_WORDS.tryNote);
  assert.equal(named(a.h, EV.PENALTY)[0].detail.note, FOUL_WORDS.tryNote);
  assert.deepEqual(a.h.log.banners.at(-1), ["2-Pt Failed", "bad"]);
  assert.equal(e.grade.notes[0], FOUL_WORDS.tryAccepted);
  assert.ok(!e.grade.notes.includes(SCREEN_WORDS.calledBackTd(10)));

  for (const quarter of [2, 4]) {
    const b = drillGame({ quarter, clock: 2, us: 10, them: 14 });
    flagIt(playOut(b.h));
    const x = await settle(b.h);
    assert.equal(b.series.over.kind, "clock");
    assert.equal(x.result.note, FOUL_WORDS.expiredNote(quarter));
    assert.equal(x.grade.notes[0], FOUL_WORDS.expiredAccepted(quarter));
  }
});

test("a flag the engine threw is reworded the same way", () => {
  const { h, game } = drillGame();
  let seen = 0;
  for (let i = 0; i < 40 && seen < 4; i++) {
    const { sc, setup } = screenSetup(i);
    const s = playScreen(screenSnap(setup, { calm: true, extra: { throwSeed: 50 + i } }), (x) => x.screen.rules.turnAt + 0.8);
    if (s.result.kind !== "penalty") continue;
    seen++;
    const two = seen % 2 === 0;
    const series = (game.sitGame.series = newSeries({ quarter: 4, clock: 1, los: s.los, down: 1, togo: Math.min(10, 100 - s.los), us: 14, them: 22, tryChoice: true }));
    if (two) {
      applyPlay(series, { kind: "run", yards: 100 - s.los, td: true }, { playTime: 0 });
      game.pendingTwoPt = true;
    }
    h.app.state = s;
    const entry = recordSnap(game, sc, s);
    entry.snapMeta = { t: s.t };
    const rest = entry.grade.notes.slice(1);
    assert.equal(rest[2], SCREEN_WORDS.rule);
    h.ctrl.onSnapCompleted(entry);
    assert.deepEqual(entry.grade.notes, [two ? FOUL_WORDS.tryAccepted : FOUL_WORDS.expiredAccepted(4), ...rest]);
  }
  assert.equal(seen, 4);
});

test("each foul sentence appears only where it holds, over hundreds of snaps", () => {
  const { h, game } = drillGame();
  const dice = createRng("words");
  const seen = new Set();
  for (let i = 0; i < 300; i++) {
    const quarter = dice.int(1, 4);
    const clock = dice.pick([1, 3, 5, 6, 7, 60, 122, 400]);
    const los = dice.int(2, 95);
    const t = dice.int(2, 8);
    const series = (game.sitGame.series = newSeries({ quarter, clock, los, down: dice.int(1, 3), us: 14, them: 22, tryChoice: true }));
    const two = i % 4 === 0;
    if (two) {
      applyPlay(series, { kind: "run", yards: 100 - los, td: true }, { playTime: 0 });
      game.pendingTwoPt = true;
    }
    const at = two ? 98 : los;
    const cost = foulYards(at);
    const gain = dice.int(0, Math.min(20, 100 - at));
    const td = two || gain === 100 - at;
    const r = foul(at, { yards: gain, td });
    const call = { zone: "clear", outcome: "accepted", caught: true, catcher: "o_H", by: "o_Z", pass: 4, contact: 4, yards: cost };
    h.app.state = { result: r, t, phase: "dead", byId: {}, setup: { scramble: true }, throwInfo: { targetId: "o_H", screen: call } };
    const [said, ...rest] = screenFeedback(h.app.state, call, r);
    const entry = { result: r, snapMeta: { t }, firstDown: false, grade: { label: "Flag", notes: [said, ...rest] } };
    h.ctrl.onSnapCompleted(entry);
    const over = !two && (quarter === 2 || quarter === 4) && clock <= playDuration(t);
    const want = two
      ? [FOUL_WORDS.tryNote, [FOUL_WORDS.tryAccepted, ...rest]]
      : over
        ? [FOUL_WORDS.expiredNote(quarter), [FOUL_WORDS.expiredAccepted(quarter), ...rest]]
        : [SCREEN_WORDS.note(cost), [said, ...rest]];
    assert.equal(r.note, want[0]);
    assert.deepEqual(entry.grade.notes, want[1]);
    seen.add(r.note);
  }
  for (const w of [FOUL_WORDS.tryNote, FOUL_WORDS.expiredNote(2), FOUL_WORDS.expiredNote(4)]) assert.ok(seen.has(w));
});

test("a late-game foul keeps the screen reason and the clock's lower grade", async () => {
  const { h, series } = drillGame({ quarter: 4, clock: 12, us: 10, them: 14, timeouts: 0 });
  const s = flagIt(playOut(h));
  s.analysis = keyOfTe();
  Object.assign(s.throwInfo.screen, { zone: "grey", risk: 0.5 });
  const entry = await settle(h);
  assert.equal(entry.grade.why, SCREEN_WORDS.whyGrey);
  assert.equal(entry.grade.checks.screen.cap, -0.5);
  assert.equal(entry.grade.play, -1, "the clock cost more than the close call");
  assert.ok(!series.running);
  assert.ok(!entry.grade.notes.some((n) => /Tackled in bounds/.test(n)));
});

// ---------------------------------------------------------------- practice

test("the practice link", () => {
  for (const k of KINDS) assert.equal(link(`screen=${k}`).practice.which, k);
  assert.equal(link("screen=1").practice.which, "all");
  assert.equal(link("screen=all").id, link("screen=1").id);
  assert.equal(link("screen=rb").practice.seed, defaultSeed("rb"));
  assert.equal(link("screen=rb&seed=abc").practice.seed, "abc");
  for (const q of ["", "screen=", "screen=0", "screen=toString", "seed=4"]) assert.equal(link(q), null);
  assert.equal(practiceGuideParams(new URLSearchParams("screen=te")).get("guide"), "0");
  assert.equal(practiceGuideParams(new URLSearchParams("screen=te&guide=1")).get("guide"), "1");
  const none = new URLSearchParams("debug");
  assert.equal(practiceGuideParams(none), none);
  const sit = link("screen=bubble");
  assert.equal(byId(sit.id).name, SCREENS.bubble.name);
  assert.ok(!ALL.some((w) => w.id === sit.id));
  const main = fs.readFileSync(new URL("../qb/fp/js/main.js", import.meta.url), "utf8");
  assert.match(main, /screenPractice\(params\)/);
});

function simSnap(sc, an = null) {
  const s = startSnap(simGame, { ...sc, analysis: an });
  command(s, { type: "look", x: s.ballX, y: s.los + 14 });
  command(s, { type: "set" });
  command(s, { type: "hut" });
  command(s, { type: "look", id: s.reads[0].id });
  return s;
}
// `ahead`: eyes straight downfield, as the helmet view starts.
function simThrow(sc, at, { back = null, ahead = false } = {}) {
  const s = simSnap(sc);
  const R = s.screen.rules;
  let threw = false, moved = false;
  for (let i = 0; i < 2400 && s.phase !== "dead"; i++) {
    if (s.phase === "live") {
      if (ahead && !threw) command(s, { type: "look", x: s.qb.x, y: s.qb.y + 16 });
      if (back !== null && !moved && s.t >= back) moved = command(s, { type: "move", x: 0, y: -1, manual: true });
      if (!threw && s.t >= at(R)) threw = command(s, { type: "throw", id: R.id, throwType: "bullet" });
    }
    step(s);
  }
  return s;
}

test("every practice snap is that screen, from a book and formation that carry it", () => {
  for (const k of KINDS) {
    const d = SCREENS[k];
    const pkg = screenPackage(k);
    assert.ok(PLAYBOOKS[d.book].plays.some((p) => p.concept === d.concept && p.formations.includes(d.formation)));
    assert.equal(pkg.book, d.book);
    assert.equal(CONCEPTS[d.concept].family, "screen");
    for (const c of [...d.coverages, ...d.draws.map((x) => x[1])]) assert.ok(COVERAGES[c], c);
    for (const o of [{}, { los: 5, togo: 20 }, { los: 95, togo: 5, down: 3 }, { los: 60, down: 4, togo: 1, situationCall: { mode: "twoMin", urgent: true } }]) {
      const sc = practiceScenario(k, "x", 3, spot(o), simGame.knobs);
      assert.equal(sc.concept, d.concept);
      const s = simSnap(sc);
      assert.ok(s.screen && s.screen.rules, `${k} at ${s.los} has the rule`);
      assert.ok(!s.motionMan);
    }
    const one = practiceScenario(k, "x", 2, spot(), simGame.knobs);
    assert.deepEqual(practiceScenario(k, "x", 2, spot(), simGame.knobs), one);
    assert.notEqual(practiceScenario(k, "y", 2, spot(), simGame.knobs).seed, one.seed);
  }
  const turn = [0, 1, 2, 3, 4, 5].map((n) => practiceScenario("all", defaultSeed("all"), n, spot(), simGame.knobs).concept);
  assert.deepEqual(turn, [...KINDS, ...KINDS].map((k) => SCREENS[k].concept));
});

test("the first snap of the default practice is a bubble that works on time and draws a flag held a second", () => {
  const sc = practiceScenario("all", defaultSeed("all"), 0, spot(), simGame.knobs);
  assert.equal(sc.concept, "bubbleScreen");
  assert.equal(practiceScenario("bubble", defaultSeed("bubble"), 0, spot(), simGame.knobs).seed, sc.seed);
  let good = 0, flags = 0, n = 0;
  for (const ahead of [true, false]) {
    for (const t of [0.5, 0.65, 0.8, 0.95, 1.1]) {
      n++;
      if (simThrow(sc, () => t, { ahead }).result.kind === "complete") good++;
    }
    for (const d of [0.8, 0.9, 1, 1.1, 1.2]) if (simThrow(sc, (r) => r.turnAt + d, { ahead }).result.kind === "penalty") flags++;
  }
  assert.ok(good >= n * 0.8, `${good} of ${n} on time`);
  assert.ok(flags >= n * 0.7, `${flags} of ${n} flagged`);
});

test("on the default seeds the on-time throw usually works and a late one usually draws a flag", () => {
  for (const k of KINDS) {
    let good = 0, flags = 0, n = 0;
    for (let i = 0; i < 8; i++) {
      const sc = practiceScenario(k, defaultSeed(k), i, spot(i % 2 ? { los: 45, down: 3, togo: 6 } : {}), simGame.knobs);
      const ahead = i % 4 < 2;
      n++;
      if (simThrow(sc, onTime, { ahead }).result.kind === "complete") good++;
      if (simThrow(sc, (r) => r.turnAt + LATE[k].hold, { ahead, back: LATE[k].back }).result.kind === "penalty") flags++;
    }
    assert.ok(good >= n * 0.75, `${k}: ${good} of ${n} on time`);
    assert.ok(flags >= n * 0.6, `${k}: ${flags} of ${n} flagged`);
  }
});

test("practice stays in practice across drives and restarts, and saves nothing", async () => {
  const h = harness();
  const before = JSON.stringify(h.prefs);
  const game = h.ctrl.start(link("screen=all"));
  assert.equal(game.mode, "situation");
  assert.equal(h.app.huddle, false);
  assert.equal(game.options.playbook, "mccarthy");
  const first = { ...h.app.scenario };
  assert.equal(first.concept, SCREENS.bubble.concept);
  assert.equal(first.book, SCREENS.bubble.book);
  const acts = h.ctrl.availableActions();
  for (const a of ["timeout", "spike", "kneel", "kneelOffered", "fg", "punt", "canOnside"]) assert.equal(acts[a], false, a);

  flagIt(playOut(h));
  await settle(h);
  h.ctrl.nextSnap();
  assert.equal(h.app.scenario.concept, SCREENS.rb.concept);
  assert.equal(h.app.scenario.los, PRACTICE_START.los - 10);

  const s = playOut(h);
  s.result = { kind: "complete", catcher: s.screen.rules.id, yards: 100 - s.los, td: true, t: s.t };
  await settle(h);
  assert.equal(game.sitGame.series.over.kind, "td");
  assert.equal(h.ctrl.availableActions().canOnside, false);
  assert.equal(h.ctrl.advancePossessionStep().kind, "practice");
  assert.equal(h.app.game, game);
  assert.equal(h.app.state.phase, "presnap");
  assert.equal(h.app.scenario.concept, SCREENS.te.concept);
  assert.equal(h.app.scenario.los, PRACTICE_START.los);
  assert.equal(game.sitGame.series.us, 0);

  applyPlay(game.sitGame.series, { kind: "int", yards: 0 });
  h.ctrl.nextSnap();
  assert.equal(h.app.scenario.concept, SCREENS.bubble.concept);
  assert.equal(game.sitGame.drives.length, 2);

  // The menu restarts with the game's own situation.
  const again = h.ctrl.start(game.situation);
  assert.ok(again.practice);
  assert.equal(h.app.scenario.seed, first.seed);
  assert.equal(h.app.scenario.coverage, first.coverage);

  assert.equal(h.log.summaries, 0);
  assert.equal(h.log.saves, 0);
  assert.equal(JSON.stringify(h.prefs), before);
  assert.equal(snapshotDaily(game, "2026-12-30"), null);
});

test("without the screen rule nothing changes", async () => {
  const h = harness();
  const game = h.ctrl.start(drill(), { seed: "plain", snapOptions: null });
  assert.ok(!("practice" in game));
  const s = snapIt(h);
  assert.ok(!(s.screen && s.screen.rules));
  s.result = { kind: "incomplete", yards: 0, t: 3 };
  s.phase = "dead";
  s.t = 3;
  await settle(h);
  assert.equal(named(h, EV.PENALTY).length, 0);
  assert.equal(game.sitGame.series.down, 3);
  assert.ok(!("penalty" in game.sitGame.series.plays[0]));
  assert.ok(gradeSnap(s));
});
