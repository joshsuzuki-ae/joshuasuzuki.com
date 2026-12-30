"use strict";

// First Person's pause menu (qb/fp/js/menus/pause.js): the facts it adds to
// the summary of the game under it.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..");
const menus = (file) => import(pathToFileURL(path.join(ROOT, "qb", "fp", "js", "menus", file)).href);

const DAY = "2026-12-29";
const snap = (play) => ({ concept: "Drive", coverage: "Cover 3", result: { kind: "complete", yards: 8, td: false }, grade: { play, ceiling: 1.5, label: "" } });
const daily = (snaps = [], more = {}) => ({ mode: "daily", over: false, index: snaps.length, total: 5, snaps, stats: { att: snaps.length, comp: snaps.length, yds: 16, td: 0, ints: 0, sacks: 0 }, options: { dateKey: DAY, playbook: "mccarthy" }, ...more });

test("the grade so far stands against the best those snaps allowed", async () => {
  const { ceilingOf } = await menus("pause.js");
  assert.equal(ceilingOf(daily()), null);
  assert.equal(ceilingOf(daily([{}])), null);
  const c = ceilingOf(daily([snap(0.2), snap(-0.5)]));
  assert.ok(c.best > c.got);
  assert.equal(c.perfect, false);
  assert.equal(c.gap, (c.best - c.got).toFixed(1));
  assert.equal(ceilingOf(daily([snap(1.5)])).perfect, true);
});

test("a replayed day says the kept result stands", async () => {
  const { extras } = await menus("pause.js");
  const { gameState } = await menus("model.js");
  const g = daily([snap(0.2)]);
  const gs = gameState(g, null, DAY);
  assert.equal(extras(gs, { game: g, prefs: { daily: {} }, dateKey: DAY }).kept, undefined);
  assert.match(extras(gs, { game: g, prefs: { daily: { [DAY]: { done: true, grade: 71.25 } } }, dateKey: DAY }).kept, /71\./);
});

test("the menu knows where the game stands, and waits for a snap to count", async () => {
  const { momentOf, backWords, extras } = await menus("pause.js");
  const { gameState } = await menus("model.js");
  const at = (phase, more = {}) => ({ state: { phase }, ...more });
  assert.equal(momentOf(null), "");
  assert.equal(momentOf(at("presnap")), "presnap");
  assert.equal(momentOf(at("live")), "live");
  assert.equal(momentOf(at("dead", { runFilm: {} })), "live");
  assert.equal(momentOf(at("dead", { postPlay: { settled: false } })), "live");
  assert.equal(momentOf(at("dead", { lastEntry: {} })), "dead");
  assert.equal(momentOf(at("dead", { lastEntry: {}, loopReplay: {} })), "replay");
  const waiting = at("dead");
  waiting.gradeWait = { state: waiting.state };
  assert.equal(momentOf(waiting), "grading");
  assert.equal(momentOf(at("dead", { sideline: {} })), "between");

  const g = daily([snap(0.2)]);
  const gs = gameState(g, null, DAY);
  assert.equal(backWords(at("presnap"), gs), "Back to snap 2");
  assert.equal(backWords(at("presnap", { huddle: true }), gs), "Back to the huddle");
  assert.equal(backWords(null, gs), "Back to the game");
  assert.equal(extras(gs, { game: g, app: at("dead") }).counted, false);
  assert.equal(extras(gs, { game: g, app: at("dead", { lastEntry: {} }) }).counted, true);
});

test("the play call stays hidden while the huddle tests recall", async () => {
  const { callOf, callMen } = await menus("pause.js");
  const { DIAGRAM } = await menus("model.js");
  const state = { phase: "presnap", concept: "mesh", formation: "gunDoubles", dir: 1 };
  assert.equal(callOf({ state, huddle: true, recall: {} }), null);
  assert.equal(callOf({ state, huddle: true, wristband: {} }), null);
  assert.equal(callOf({ state: { ...state, phase: "dead" } }), null);
  const men = callMen({ los: 40, ballX: 26, linemen: [{ x: 26, y: 39 }], qb: { x: 26, y: 35 }, skills: [{ x: 50, y: 39, kind: "route", readNum: 1, route: [{ x: 50, y: 39 }, { x: 56, y: 80 }] }] });
  const skill = men.find((m) => m.role === "skill");
  assert.equal(skill.lead, true);
  for (const p of skill.route) assert.ok(Math.abs(p.x) <= DIAGRAM.half + 1e-9 && p.y <= DIAGRAM.ahead);
});

test("drives so far end with the one under way", async () => {
  const { drivesOf, standing } = await menus("pause.js");
  assert.deepEqual(drivesOf(null), []);
  assert.deepEqual(drivesOf({ drives: [], series: { plays: [], los: 25, startLos: 25 } }), []);
  const d = drivesOf({
    drives: [{ side: "us", plays: 6, startLos: 25, endLos: 100, points: 7, over: { kind: "td" } }, { side: "them", plays: 4, yards: 60, points: 3, outcome: "fg" }],
    series: { plays: [{}, {}], startLos: 25, los: 40 },
  });
  assert.deepEqual(d.map((x) => [x.text, x.tone, x.points]), [["Touchdown", "good", "+7"], ["Field goal", "bad", "+3"], ["This drive", "", ""]]);
  assert.match(d[2].extra, /2 plays/);
  assert.equal(drivesOf({ drives: [], series: { plays: [{}], pendingTry: {}, points: 6 } })[0].text, "Touchdown");
  assert.deepEqual([standing(7, 3), standing(3, 7), standing(3, 3)], ["Up 4", "Down 4", "Tied"]);
});

test("a situation's spot comes from the summary as given", async () => {
  const { extras } = await menus("pause.js");
  const { gameState, situationCard } = await menus("model.js");
  const sit = situationCard("2003-mnf-colts-down-21-bucs").sit;
  const g = daily([], { mode: "situation", situation: sit, sitGame: { drives: [], series: { ...sit.start, plays: [] } } });
  const gs = gameState(g, null, DAY);
  const x = extras({ ...gs, need: "", down: "3rd & 4", ball: "Their 40", los: 60 }, { game: g });
  assert.equal(x.spot.down, "3rd & 4");
  assert.equal(x.spot.los, 60);
  assert.match(x.spot.ball, /^Their 40/);
  g.sitGame.series.pendingTry = {};
  const t = extras({ ...gs, need: "Two scores after the try", down: "Touchdown, try next", ball: "Their 2", los: 98 }, { game: g });
  assert.deepEqual([t.spot.down, t.spot.ball, t.spot.los, t.spot.togo], ["Touchdown, try next", "Their 2", 98, null]);
  const done = extras({ ...gs, done: true }, { game: { ...g, sitGame: { drives: [], series: null, over: { status: "win", achieved: true, reason: "Won it." } } } });
  assert.equal(done.verdict.tone, "good");
});

test("the pause styles stay inside the pause screen", () => {
  const css = fs.readFileSync(path.join(ROOT, "qb", "fp", "menus-pause.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  for (const [, sel] of css.matchAll(/([^{}]+)\{/g)) {
    const s = sel.trim();
    if (s.startsWith("@") || s === "from" || s === "to") continue;
    assert.match(s, /^\.qm(\[[^\]]*\])? \.qm-pause/, s);
  }
});
