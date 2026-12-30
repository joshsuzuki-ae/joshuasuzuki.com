"use strict";

// The Daily's end screen (qb/fp/js/menus/finals.js): what it works out.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const DIR = path.join(__dirname, "..", "qb", "fp");
const menus = (file) => import(pathToFileURL(path.join(DIR, "js", "menus", file)).href);
const DAY = "2026-12-29";
const snap = (play, ceiling = 1, more = {}) => ({ concept: "Drive", coverage: "Cover 3", result: { kind: "complete", yards: 8, td: false }, grade: { play, ceiling, label: "", ...more } });
const daily = (snaps, more = {}) => ({ mode: "daily", over: true, index: snaps.length, total: 5, snaps, stats: { att: 5, comp: 4, yds: 40, td: 0, ints: 0, sacks: 0 }, options: { dateKey: DAY, playbook: "mccarthy" }, ...more });
const load = async () => ({ ...(await menus("finals.js")), ...(await menus("model.js")) });

test("each kind of day has its own look and says how close it came", async () => {
  const { dailyFinal, dayLook, closeness } = await load();
  const of = (...p) => dailyFinal(daily(p.map((v) => snap(v, 1.5))), DAY);
  assert.equal(dayLook(of(1, 1)), "great");
  assert.equal(dayLook(of(0.5, 0)), "good");
  assert.equal(dayLook(of(0, -0.5, 0)), "even");
  assert.equal(dayLook(of(-1, -1)), "poor");
  assert.equal(dayLook(of(null)), "none");
  assert.equal(closeness(of(null)), null);
  const perfect = dailyFinal(daily([snap(0.5, 0.5), snap(0, 0)]), DAY);
  assert.equal(dayLook(perfect), "perfect");
  assert.equal(closeness(perfect).gap, 0);
  assert.equal(closeness({ grade: 60, best: 79, perfect: false }).big, "19.0");
  assert.equal(closeness({ grade: 76, best: 79, perfect: false }).near, true);
});

test("snaps are read against their own ceiling, with the best and costliest marked", async () => {
  const { dailyFinal, snapCards, gameOf } = await load();
  const g = daily([snap(1, 1), snap(0.5, 2), snap(0, 0), snap(null, null)]);
  const f = dailyFinal(g, DAY);
  assert.equal(gameOf(f, { game: g, dateKey: DAY }), g);
  assert.equal(gameOf(f, { game: daily([snap(0)]), dateKey: DAY }), null);
  assert.equal(gameOf(f, null), null);
  const cards = snapCards(f, g);
  assert.deepEqual(cards.map((c) => c.call), ["best", "costly", "", ""]);
  assert.deepEqual(cards.map((c) => c.left), [0, 1.5, 0, null]);
  assert.deepEqual(cards.map((c) => c.full), [true, false, true, false]);
  const flat = daily([snap(0.5, 0.5), snap(0.5, 0.5)]);
  assert.deepEqual(snapCards(dailyFinal(flat, DAY), flat).map((c) => c.call), ["", ""]);
  assert.equal(snapCards(f, null)[0].ceiling, null);
});

test("a snap's reason comes from the model's row, and detail only where it was kept", async () => {
  const { dailyFinal, snapCards } = await load();
  const live = snap(-0.5, 0.5, { why: "Thrown before he was on time (from 2.61 s).", notes: ["Protection held: 4 rushed and all 4 were blocked."], checks: { decision: "right", timing: "early", verdict: "early" }, best: { id: "o_Y", label: "Y", route: "Dig", t: 2.7, simulated: true }, answerWorth: 0.5, timeToThrow: 1.6 });
  const g = daily([live, snap(0, 0), snap(0, 0.5, { notes: [null, 4], best: 7, film: [null] })]);
  const f = dailyFinal(g, DAY);
  f.snaps[1].why = "Kept across a resume.";
  const [a, b, c] = snapCards(f, g);
  assert.equal(a.why, f.snaps[0].why);
  assert.equal(a.more.answer.who, "Y");
  assert.match(a.why, /too early/i);
  assert.ok(!a.more.tags.some((t) => t.text === "Too early"), "a tag doesn't repeat the row");
  assert.ok(a.more.facts.length > 0);
  assert.equal(b.why, "Kept across a resume.");
  assert.equal(b.more, null);
  assert.equal(c.why, "");
});

test("history shows only when there are earlier days", async () => {
  const { standing } = await load();
  const f = { grade: 80, replay: false };
  assert.equal(standing(f, { daily: { [DAY]: { grade: 80, done: true } } }, DAY), null);
  assert.equal(standing(f, {}, DAY), null);
  const prefs = { daily: { "2026-12-20": { grade: 70, done: true }, "2026-12-28": { grade: 60, done: true }, [DAY]: { grade: 80, done: true } } };
  const s = standing(f, prefs, DAY);
  assert.equal(s.record, true);
  assert.equal(s.streak, 2);
  assert.equal(s.prior, "70.0");
  assert.equal(s.diffText, "+15.0");
  assert.equal(s.days.length, 3);
  const again = standing({ grade: 95, replay: true }, prefs, DAY);
  assert.equal(again.record, false);
  assert.equal(again.best, "80.0");
});

test("the share preview reads the text that is copied", async () => {
  const { shareParts } = await load();
  assert.equal(shareParts("x"), null);
  const p = shareParts("QB1 First Person No. 22\n\u{1F7E2}\u26AA\u{1F534}\nGrade 70.0");
  assert.deepEqual(p.marks, ["dime", "even", "danger"]);
  assert.equal(p.line, "Grade 70.0");
});

test("the styles stay inside the Daily's end screen", () => {
  const css = fs.readFileSync(path.join(DIR, "menus-daily-summary.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/@keyframes [\w-]+ \{(?:[^{}]*\{[^{}]*\})*\s*\}/g, "");
  for (const [, sel] of css.matchAll(/([^{}]+)\{[^{}]*\}/g)) assert.match(sel, /\.qm-final-daily/, sel.trim());
});
