"use strict";

// First Person's start menu: the facts it draws and the hooks it keeps.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const DIR = path.join(__dirname, "..", "qb", "fp");
const menus = (file) => import(pathToFileURL(path.join(DIR, "js", "menus", file)).href);
const read = (file) => fs.readFileSync(path.join(DIR, file), "utf8");

const DAY = "2026-12-29";
const snap = (play, kind = "complete", yards = 8, td = false) => ({ concept: "Drive", coverage: "Cover 3", result: { kind, yards, td }, grade: { play, ceiling: 1.5, label: "" } });
const days = (list) => ({ daily: Object.fromEntries(list.map(([d, grade]) => [`2026-12-${d}`, { grade, done: true, marks: [] }])) });
const freeze = (o) => {
  if (o && typeof o === "object") Object.values(o).forEach(freeze);
  return Object.freeze(o);
};

test("a saved Daily shows its running grade, line and snaps", async () => {
  const { runFacts } = await menus("home.js");
  const { DAILY_DRAW } = await import(pathToFileURL(path.join(DIR, "..", "js", "sim", "game.js")).href);
  const run = { dateKey: DAY, draw: DAILY_DRAW, playbook: "mccarthy", total: 5, index: 2, stats: { att: 2, comp: 2, yds: 31, td: 1, ints: 0 }, snaps: [snap(1.2, "complete", 22, true), snap(0.6, "complete", 9)] };
  const prefs = freeze({ dailyResume: { [DAY]: run } });
  const f = runFacts(prefs, DAY, "mccarthy");
  assert.ok(f.grade > 70);
  assert.equal(f.text, f.grade.toFixed(1));
  assert.equal(f.tone, "good");
  assert.deepEqual(f.stats.slice(0, 3).map((s) => s.value), ["2/2", "31", "1"]);
  assert.equal(f.snaps[0].outcome, "Touchdown +22");
  assert.equal(runFacts(prefs, DAY, "reid"), null);
  assert.equal(runFacts(undefined, DAY, "reid"), null);
  const odd = runFacts({ dailyResume: { [DAY]: { ...run, stats: null, snaps: [null, { result: { kind: 4 } }] } } }, DAY, "mccarthy");
  assert.equal(odd.grade, null);
  assert.equal(odd.band, "Not graded");
});

test("the kept result gives up its ceiling and playbook", async () => {
  const { keptFacts } = await menus("home.js");
  assert.deepEqual(keptFacts("QB1 First Person No. 22 · Reid-style\nx\nGrade 84.2 of 92.5 possible · 118.4 rating"), { best: 92.5, perfect: false, book: "Reid-style" });
  assert.deepEqual(keptFacts("QB1 First Person No. 22 · Reid-style\nx\nGrade 95.0, the best possible · 118.4 rating"), { best: null, perfect: true, book: "Reid-style" });
  assert.deepEqual(keptFacts(undefined), { best: null, perfect: false, book: "" });
});

test("the next Daily counts down to local midnight", async () => {
  const { untilNext } = await menus("home.js");
  assert.equal(untilNext(DAY, new Date(2026, 11, 29, 16, 55)), "7h 05m");
  assert.equal(untilNext(DAY, new Date(2026, 11, 29, 23, 48)), "12m");
  assert.equal(untilNext(DAY, new Date(2026, 11, 29, 23, 59, 50)), "1m");
  assert.equal(untilNext(DAY, new Date(2026, 11, 30, 9)), null);
});

test("the record counts streak, average and form", async () => {
  const { recordFacts, standing } = await menus("home.js");
  assert.deepEqual(recordFacts(undefined, DAY), { played: 0, best: null, streak: 0, average: null, trend: null, days: [] });
  const rec = recordFacts(freeze(days([[24, 60], [27, 70], [28, 70], [29, 90]])), DAY);
  assert.equal(rec.streak, 3);
  assert.equal(rec.average, 72.5);
  assert.ok(Math.abs(rec.trend - (90 - 200 / 3)) < 1e-9);
  assert.equal(standing(rec, DAY, 90), "Your best yet");
  assert.equal(standing(rec, DAY, 60), "6.7 below your average");
  assert.equal(recordFacts(days([[27, 70], [28, 70]]), DAY).streak, 2, "yesterday's streak is still alive");
  assert.equal(recordFacts(days([[26, 70], [27, 70]]), DAY).streak, 0);
  const one = recordFacts(days([[29, 80]]), DAY);
  assert.equal(one.trend, null);
  assert.equal(standing(one, DAY, 80), "");
});

test("the warm-up is short, easy and not yet cleared", async () => {
  const { warmup, clearedSet } = await menus("home.js");
  const { situations } = await menus("parts.js");
  const all = situations();
  for (const f of all) {
    const c = warmup(all, f, 22);
    assert.notEqual(c.id, f.id);
    assert.notEqual(c.group, f.group);
    assert.ok(c.difficulty <= 2);
    assert.ok(parseInt(c.clock, 10) < 3);
  }
  const c = warmup(all, all[0], 5);
  const cleared = clearedSet(all, JSON.stringify({ [c.id]: { tries: 2, cleared: 1, best: 80, last: DAY }, [all[1].id]: { tries: 3, cleared: 0 }, nope: { cleared: 1 } }));
  assert.deepEqual([...cleared], [c.id]);
  assert.notEqual(warmup(all, all[0], 5, cleared).id, c.id);
  for (const raw of [null, "", "{", "[]", "7", JSON.stringify({ [c.id]: "yes" })]) assert.equal(clearedSet(all, raw).size, 0);
  assert.equal(warmup([all[0]], all[0]), null);
});

test("the opening line names the matchup", async () => {
  const { kickoffLine } = await menus("home.js");
  const m = { us: { city: "Pittsburgh" }, them: { city: "Tennessee" }, road: false, time: "night", weather: "clear" };
  assert.match(kickoffLine(m), /^Lead Pittsburgh at home against Tennessee under the lights\./);
  assert.match(kickoffLine({ ...m, road: true, weather: "snow" }), /^Take Pittsburgh on the road to Tennessee in the snow\./);
  assert.match(kickoffLine(null), /^Five snaps/);
});

test("the start menu keeps its hooks and its styles to itself", () => {
  const src = read("js/menus/home.js");
  for (const hook of ["backdropWindow(ctx.book)", "between: [top, copy]", '"data-start"', "tv-lead", "qm-hero-score", 'nav: "restart"', '"situations"', '"playbook"', '"guide"']) assert.ok(src.includes(hook), hook);
  const css = read("menus-start.css").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.ok(!/infinite|qm-window|qm-standin|qm-corners/.test(css));
  for (const [, name] of css.matchAll(/@keyframes ([\w-]+)/g)) assert.ok(name.startsWith("st-"), name);
  const rules = css.replace(/@keyframes [\w-]+ \{(?:[^{}]*\{[^{}]*\})*\s*\}/g, "");
  for (const [, sel] of rules.matchAll(/([^{}]+)\{/g)) {
    if (sel.trim().startsWith("@media")) continue;
    for (const one of sel.replace(/\([^)]*\)/g, "()").split(",")) assert.match(one, /\.qm-home\b/, one);
  }
});
