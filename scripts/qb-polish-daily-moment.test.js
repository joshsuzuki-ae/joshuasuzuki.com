// A Daily snap's moment on screen: the words (qb/js/ui/daily-moment.js), the
// strip under First Person's score bug, the menus, resuming, the voices'
// mood and QB1's huddle sheet.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { FakeEl } from "./qb-scoreboard/dom.mjs";
import { momentWords, momentLabel, keptMoment, momentMood, MOMENT_SEP } from "../qb/js/ui/daily-moment.js";
import { momentSheetTag } from "../qb/js/ui/daily-moment-sheet.js";
import { createMomentStrip, stripWords, stripWatched, crowded } from "../qb/fp/js/daily-moment/strip.js";
import { momentEyebrow, momentLine, momentTag } from "../qb/fp/js/daily-moment/menu.js";
import { createScoreboard } from "../qb/fp/js/scoreboard/index.js";
import { saveDailyResume, savedDailyFor, applyDailyResume, snapshotDaily } from "../qb/fp/js/resume.js";
import { snapCards } from "../qb/fp/js/menus/finals.js";
import { extras, standing } from "../qb/fp/js/menus/pause.js";
import { dailyFinal, gameState } from "../qb/fp/js/menus/model.js";
import { createFpSound } from "../qb/fp/js/audio/index.js";
import { createUiAudio } from "../qb/fp/js/audio/ui.js";
import { nextAhead } from "../qb/fp/js/audio/ahead.js";
import { intensityTier, TIER } from "../qb/js/audio/plan.js";
import { createGameEvents } from "../qb/js/app/game-events.js";
import { buildScenario, createGame } from "../qb/js/sim/game.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { CENTER_X } from "../qb/js/sim/field.js";
import { createRng } from "../qb/js/sim/rng.js";
import { nflScores } from "../qb/js/sim/scores.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

// The draw's planner, where this tree has it.
const PLAN = path.join(ROOT, "qb/js/sim/daily-plan.js");
const planner = fs.existsSync(PLAN) ? await import(pathToFileURL(PLAN).href) : null;

const DAY = "2026-12-29";
const drill = (more = {}) => ({ moment: { id: "twoMinute", label: "Two-minute drill" }, quarter: "Q4", clock: "1:32", us: 20, them: 24, score: -4, ...more });
const snap = (more = {}) => ({ concept: "Drive", coverage: "Cover 3", result: { kind: "complete", yards: 8, td: false }, grade: { play: 0.5, ceiling: 1.5, label: "" }, ...more });
const daily = (snaps = [], more = {}) => ({ mode: "daily", over: false, index: snaps.length, total: 5, snaps, stats: { att: snaps.length, comp: snaps.length, yds: 16, td: 0, ints: 0, sacks: 0 }, options: { dateKey: DAY, playbook: "reid" }, ...more });
const clockOf = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
const secsOf = (c) => { const [m, s] = c.split(":").map(Number); return m * 60 + s; };

// ------------------------------------------------------------ a small screen

const rect = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });
const all = (el) => el.children.flatMap((c) => [c, ...all(c)]);

function screen(w = 1280, h = 720) {
  const stage = new FakeEl("div"), bar = new FakeEl("div"), bug = new FakeEl("div"), right = new FakeEl("div"), card = new FakeEl("div");
  stage.clientWidth = w; stage.clientHeight = h;
  stage.querySelectorAll = (q) => all(stage).filter((e) => q.split(", ").some((one) => e.matches(one)));
  bar.className = "fp-topbar"; bar.clientWidth = w - 48;
  right.className = "fp-top-right";
  Object.assign(right, { offsetLeft: bar.clientWidth - 120, offsetTop: 0, offsetHeight: 44 });
  Object.assign(bug, { offsetTop: 6, offsetHeight: 32 });
  bug.append(new FakeEl("span"));
  card.setAttribute("data-play", ""); card.box = rect(24, h - 220, 280, 200);
  card.getBoundingClientRect = () => card.box;
  bar.append(bug, right);
  stage.append(bar, card);
  return { stage, bar, bug, right, card, strip: () => bar.querySelector(".dm-strip") };
}

// Each letter of the strip takes 9 px, 7 px when tight.
Object.defineProperty(FakeEl.prototype, "offsetWidth", {
  configurable: true,
  get() {
    const fit = this.getAttribute("data-fit");
    return fit === "rows" ? 200 : this.textContent.length * (fit ? 7 : 9);
  },
});
FakeEl.prototype.getBoundingClientRect = function () {
  const top = parseFloat(this.style.getPropertyValue("--dm-top")) || 0;
  return rect(24, 24 + top + 4, this.offsetWidth, 28);
};

// ------------------------------------------------------------ words

test("a moment reads as its name, the standing and the time", () => {
  const w = momentWords(drill());
  assert.equal(w.text, "TWO-MINUTE DRILL · Down 4 · 1:32 Q4");
  assert.deepEqual([w.label, w.title, w.standing, w.clock, w.quarter, w.time], ["Two-minute drill", "TWO-MINUTE DRILL", "Down 4", "1:32", "Q4", "1:32 Q4"]);
  assert.equal(momentWords(drill({ us: 27, them: 20, score: 7 })).standing, "Up 7");
  assert.equal(momentWords(drill({ us: 0, them: 0, score: 0 })).standing, "Tied");
  assert.equal(momentWords(drill({ us: undefined, them: undefined, score: 3 })).standing, "Up 3", "the margin alone will do");
  assert.equal(momentWords(drill({ moment: { id: "twoMinute", label: "Race the clock" } })).title, "RACE THE CLOCK", "the name is the label given");
});

test("a snap without a moment gets nothing", () => {
  const plain = drill({ moment: undefined });
  for (const sc of [null, undefined, {}, plain, drill({ moment: "twoMinute" }), drill({ moment: {} }), drill({ moment: { label: "  " } }), drill({ moment: { label: 7 } })]) {
    assert.equal(momentWords(sc), null);
    assert.equal(momentMood(sc), null);
    assert.equal(momentLabel(sc), "");
    assert.deepEqual(keptMoment({ scenario: sc }), {});
    assert.equal(momentLine(sc), null);
    assert.equal(momentTag(sc), null);
    const brow = new FakeEl("p");
    brow.textContent = "This snap";
    assert.equal(momentEyebrow(brow, sc), brow);
    assert.equal(brow.textContent, "This snap");
  }
  assert.deepEqual(stripWatched({ scenario: plain }), []);
  assert.equal(momentSheetTag({ game: daily(), scenario: plain }), null);
});

test("odd data leaves out what can't be read", () => {
  assert.equal(momentWords({ moment: { label: "Money down" } }).text, "MONEY DOWN");
  const w = momentWords(drill({ us: NaN, them: "x", score: Infinity, quarter: "OT", clock: "soon" }));
  assert.equal(w.text, "TWO-MINUTE DRILL");
  assert.equal(w.hurry, false);
  assert.equal(momentWords(drill({ clock: "1:75" })).text, "TWO-MINUTE DRILL · Down 4 · Q4");
  assert.equal(momentWords(drill({ quarter: 9 })).time, "1:32");
  assert.equal(momentLabel(drill({ moment: { label: "  Short \n field " } })), "Short field");
  const long = momentLabel({ moment: { label: "A very long name for a moment that goes on and on" } });
  assert.ok(long.length <= 32 && long.endsWith("…"), long);
});

// ------------------------------------------------------------ many situations

const WELL_FORMED = /^[^\s·][^·]{0,31} · (Tied|(Up|Down) [1-9]\d?) · (1[0-5]|[0-9]):[0-5]\d Q[1-4]$/;

function wellFormed(sc) {
  const w = momentWords(sc);
  const why = JSON.stringify({ moment: sc.moment, quarter: sc.quarter, clock: sc.clock, us: sc.us, them: sc.them });
  assert.ok(w, why);
  assert.match(w.text, WELL_FORMED, why);
  assert.doesNotMatch(w.text, /undefined|null|NaN/i, why);
  assert.equal(w.label, sc.moment.label, why);
  assert.equal(w.standing, standing(sc.us, sc.them), why);
  assert.equal(w.time, `${sc.clock} ${sc.quarter}`, why);
  assert.equal(w.text, [w.title, w.standing, w.time].join(MOMENT_SEP));
  assert.deepEqual(keptMoment({ scenario: sc }), { moment: { label: w.label } });
  return w;
}

// [label, quarter, earliest and latest seconds left, margins, hurries]
const KINDS = [
  ["Opening drive", "Q1", 870, 660, [0, 0], false],
  ["Scripted shot", "Q1", 780, 420, [-7, 7], false],
  ["Backed up", "Q2", 840, 600, [-7, 7], false],
  ["Short field", "Q3", 660, 120, [-7, 7], false],
  ["Behind the chains", "Q2", 540, 180, [-10, 7], false],
  ["Ahead of the chains", "Q1", 300, 0, [-7, 7], false],
  ["Money down", "Q3", 660, 120, [-7, 7], false],
  ["Third and long", "Q2", 540, 180, [-10, 7], false],
  ["Short yardage", "Q2", 900, 600, [-7, 7], false],
  ["Into field goal range", "Q3", 660, 120, [-7, 7], false],
  ["Into the red zone", "Q1", 780, 420, [-7, 7], false],
  ["Points before the half", "Q2", 110, 50, [-7, 7], true],
  ["Two-minute drill", "Q4", 115, 50, [-7, -1], true],
  ["Seal the win", "Q4", 210, 90, [1, 7], false],
  ["Two-score comeback", "Q4", 720, 360, [-16, -10], false],
  ["Three-score comeback", "Q4", 720, 360, [-17, -17], false],
  ["Go-ahead drive", "Q4", 420, 180, [-6, 0], false],
];

test("every kind of moment reads well over many generated situations", () => {
  const dice = createRng("daily-moment-label");
  const seen = new Set();
  for (const [label, quarter, from, to, marginRange, hurry] of KINDS) {
    for (let i = 0; i < 60; i++) {
      const clock = clockOf(i === 0 ? from : i === 1 ? to : dice.int(to, from));
      const { us, them, margin } = nflScores(dice, { quarter, clock, marginRange });
      const w = wellFormed({ moment: { id: "any", label }, quarter, clock, us, them, score: margin });
      assert.equal(w.hurry, hurry, w.text);
      seen.add(w.standing.split(" ")[0]);
    }
  }
  assert.deepEqual([...seen].sort(), ["Down", "Tied", "Up"]);
});

test("the draw's own plans read well", { skip: !planner && "no planner in this tree" }, () => {
  let n = 0;
  for (let i = 0; i < 180; i++) {
    const day = new Date(Date.UTC(2027, 0, 1 + i)).toISOString().slice(0, 10);
    const plan = planner.dailyPlan(day, "reid");
    if (!plan) continue;
    for (const { moment, situation } of plan.slots) {
      const w = wellFormed({ ...situation, moment });
      if (/^Two-score/.test(w.label)) assert.ok(situation.score >= -16 && situation.score <= -9, w.text);
      if (/^Three-score/.test(w.label)) assert.ok(situation.score < -16, w.text);
      if (situation.stopClock) assert.equal(w.hurry, true, w.text);
      else if (secsOf(situation.clock) > 120) assert.equal(w.hurry, false, w.text);
      n++;
    }
  }
  assert.ok(n >= 500, `${n} situations`);
});

// ------------------------------------------------------------ the strip

test("the strip shows before the snap and goes with it", () => {
  const app = { game: daily(), state: { phase: "presnap" }, huddle: true, scenario: drill() };
  assert.equal(stripWords(app).label, "Two-minute drill");
  assert.ok(stripWords({ ...app, huddle: false }), "it stays at the line on a wide screen");
  for (const [w, h] of [[390, 844], [844, 390]]) {
    assert.ok(stripWords(app, w, h));
    assert.equal(stripWords({ ...app, huddle: false }, w, h), null, "a phone's corner is for the read");
  }
  for (const phase of ["live", "air", "yac", "dead"]) assert.equal(stripWords({ ...app, state: { phase } }), null);
  for (const k of ["replay", "loopReplay", "sideline", "sitSnap"]) assert.equal(stripWords({ ...app, [k]: {} }), null);
  assert.equal(stripWords({ ...app, game: { mode: "situation" } }), null);
  assert.equal(stripWords({ ...app, state: null }), null);
});

test("the strip hangs under the bug, tells the layout and gives way to the card", () => {
  const v = screen();
  const app = { game: daily(), state: { phase: "presnap" }, huddle: true, scenario: drill({ moment: null }) };
  const strip = createMomentStrip({ app, ...v });
  strip.show(); strip.fit();
  assert.equal(v.strip(), null, "nothing is built without a moment");
  assert.equal(v.bar.getAttribute("class"), "fp-topbar");

  app.scenario = drill();
  strip.show();
  const el = v.strip();
  assert.equal(el.hidden, false);
  assert.equal(el.getAttribute("data-hud-extra"), "moment");
  assert.equal(el.textContent, "TWO-MINUTE DRILL · Down 4 · 1:32 Q4");
  assert.ok(el.querySelector(".dm-time").hasAttribute("data-late"));
  assert.equal(el.style.getPropertyValue("--dm-top"), "38px");
  assert.ok(v.bar.classList.contains("dm-moved"), "the layout hears of it");

  const kids = [...el.children];
  strip.show();
  assert.deepEqual(el.children, kids, "a refresh leaves it be");

  v.card.box = rect(24, 80, 280, 200);
  strip.show();
  assert.equal(el.hidden, true);
  v.card.box = rect(24, 500, 280, 200);
  strip.show();
  assert.equal(el.hidden, false);

  app.state.phase = "live";
  strip.show();
  assert.equal(el.hidden, true);

  app.state = { phase: "presnap" };
  app.scenario = drill({ moment: { label: "Money down" }, quarter: "Q3", clock: "8:15" });
  strip.show();
  assert.equal(v.strip(), el);
  assert.equal(el.textContent, "MONEY DOWN · Down 4 · 8:15 Q3");
  assert.ok(!el.querySelector(".dm-time").hasAttribute("data-late"));
  assert.equal(crowded(rect(0, 0, 10, 10), [rect(20, 0, 10, 10)]), false);
});

test("a narrow bar tightens the strip, then stacks it, clear of the menu button", () => {
  const app = { game: daily(), state: { phase: "presnap" }, huddle: true, scenario: drill() };
  const at = (w) => { const v = screen(w, 700); const s = createMomentStrip({ app, ...v }); s.show(); return { v, s, el: v.strip() }; };
  assert.equal(at(500).el.getAttribute("data-fit"), null);
  const tight = at(340).el;
  assert.equal(tight.getAttribute("data-fit"), "tight");
  assert.equal(tight.style.getPropertyValue("--dm-top"), "44px");
  assert.equal(at(280).el.getAttribute("data-fit"), "rows");

  const { v, s, el } = at(390);
  app.huddle = false;
  s.show();
  assert.equal(el.hidden, true);
  v.stage.clientWidth = 1024;
  s.fit();
  assert.equal(el.hidden, false, "a wider window brings it back at the line");
});

test("the scoreboard carries the strip", () => {
  const v = screen();
  const app = { game: daily(), state: { phase: "presnap", t: 0 }, huddle: true, scenario: drill() };
  const sb = createScoreboard({ app, stage: v.stage, bar: v.bar, bug: v.bug, clock: new FakeEl("div") });
  sb.show([new FakeEl("span")]);
  assert.equal(v.strip().hidden, false);
  assert.equal(sb.stale(), false);
  app.huddle = false;
  assert.equal(sb.stale(), true);
  app.state.phase = "live";
  sb.show([new FakeEl("span")]);
  assert.equal(v.strip().hidden, true);
  assert.match(read("qb/fp/index.html"), /\.\/daily-moment\.css/);
});

// ------------------------------------------------------------ menus and resuming

test("the label survives a resume and reaches the menus", () => {
  const g = daily([snap({ scenario: drill() }), snap({ scenario: { down: 1, togo: 10, los: 30 } })]);
  const prefs = {};
  assert.ok(saveDailyResume(prefs, g, DAY));
  const kept = savedDailyFor(JSON.parse(JSON.stringify(prefs)), DAY, "reid");
  const back = daily();
  assert.ok(applyDailyResume(back, kept));
  assert.deepEqual(back.snaps[0].moment, { label: "Two-minute drill" });
  assert.ok(!("moment" in back.snaps[1]), "a plain snap is saved as before");
  assert.deepEqual(snapshotDaily(back, DAY).snaps[0].moment, { label: "Two-minute drill" }, "and through a second save");

  for (const game of [g, back]) {
    const done = { ...game, over: true };
    const [a, b] = snapCards(dailyFinal(done, DAY), done);
    assert.equal(momentTag(a).textContent, "Two-minute drill");
    assert.ok(!("moment" in b));
    assert.equal(momentTag(b), null);

    const x = extras(gameState(game, null, DAY), { game, app: { state: { phase: "presnap" }, scenario: drill() } });
    assert.equal(momentLine(x.raw[0]).textContent, "Two-minute drill");
    assert.equal(momentLine(x.raw[1]), null);
    const brow = new FakeEl("p");
    brow.textContent = "This snap";
    assert.equal(momentEyebrow(brow, x.scenario).textContent, "This snap · Two-minute drill");
  }
  assert.equal(snapCards(dailyFinal({ ...g, over: true }, DAY), null)[0].moment, undefined);
});

test("QB1's sheet names the moment of a Daily snap", () => {
  const tag = momentSheetTag({ game: daily(), scenario: drill() });
  assert.equal(tag.textContent, "Two-minute drill");
  assert.ok(tag.style.color);
  assert.equal(momentSheetTag({ game: { mode: "situation" }, scenario: drill() }), null);
});

// ------------------------------------------------------------ voices

test("the voices hurry in the last two minutes of the half, or of a game not led", () => {
  const hot = { twoMinute: true, hurryUp: true }, calm = { twoMinute: false, hurryUp: false };
  assert.deepEqual(momentMood(drill()), hot);
  assert.deepEqual(momentMood(drill({ us: 20, them: 20, score: 0, clock: "2:00" })), hot);
  assert.deepEqual(momentMood(drill({ quarter: "Q2", us: 27, them: 10, score: 17 })), hot);
  assert.deepEqual(momentMood(drill({ us: 24, them: 20, score: 4 })), calm);
  assert.deepEqual(momentMood(drill({ clock: "2:01" })), calm);
  assert.deepEqual(momentMood(drill({ quarter: "Q3" })), calm);
  assert.equal(intensityTier({ down: 1, ...momentMood(drill()) }), TIER.hot);

  const sound = createFpSound({ ui: createUiAudio({ store: null, target: null }) });
  const app = { game: daily(), state: { phase: "presnap" }, frames: [], scenario: drill() };
  sound.attach({ app, view: {}, flow: {}, events: createGameEvents(), covered: () => false, menuOpen: () => false, loadingScreen: () => false, lobArmed: () => false });
  assert.deepEqual(sound.wiring.getMood(), hot);
  app.scenario = drill({ moment: undefined });
  assert.deepEqual(sound.wiring.getMood(), calm, "a snap without a moment sounds as before");
});

test("the next snap's clips are fetched in the tier they will play in", () => {
  const sit = { down: 1, togo: 10, los: 35, ballX: CENTER_X, quarter: "Q2", clock: "1:20", us: 10, them: 7, score: 3 };
  const sc = buildScenario(createRng(7), sit, KNOBS, { book: "reid" });
  const game = createGame("daily", KNOBS, { dateKey: DAY, playbook: "reid", prebuilt: { scenarios: [sc], weather: null } });
  assert.equal(nextAhead(game, sc).callOpts.tier, TIER.normal);
  assert.equal(nextAhead(game, { ...sc, moment: { id: "beforeHalf", label: "Points before the half" } }).callOpts.tier, TIER.hot);
});
