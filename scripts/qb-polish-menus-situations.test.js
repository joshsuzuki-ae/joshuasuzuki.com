"use strict";

// First Person's situations picker (qb/fp/js/menus/situations.js): where it
// opens, how it orders the list, what it says is at stake, and the record it reads.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..");
const load = (file) => import(pathToFileURL(path.join(ROOT, "qb", file)).href);
const both = async () => {
  const [S, M] = await Promise.all([load("fp/js/menus/situations.js"), load("fp/js/menus/model.js")]);
  return { S, M, all: M.situationCards() };
};

test("the picker opens on the one asked for, then the one played, the last seen, today's", async () => {
  const { S, all } = await both();
  const [a, b, c, d] = [3, 12, 17, 25].map((i) => all[i].id);
  assert.equal(S.firstPick(all, a, b, c, d).id, a);
  assert.equal(S.firstPick(all, null, b, c, d).id, b);
  assert.equal(S.firstPick(all, null, null, c, d).id, c);
  assert.equal(S.firstPick(all, "no-such-game", null, null, d).id, d);
  assert.equal(S.firstPick(all, null, null, null, null), all[0]);
});

test("today's featured situation stays the same when another is asked for", async () => {
  const { S, all } = await both();
  const { dailyNumber } = await load("js/sim/game.js");
  const dateKey = "2026-12-29";
  const today = all[(dailyNumber(dateKey) * 7) % all.length].id;
  const other = all.find((s) => s.id !== today).id;
  assert.equal(S.featuredId(all, { featured: today, dateKey }), today);
  assert.equal(S.featuredId(all, { featured: null, dateKey }), null);
  assert.equal(S.featuredId(all, { featured: other, at: other, dateKey }), today);
  assert.equal(S.featuredId(all, { featured: other, at: other, known: today }), today);
  assert.equal(S.featuredId(all, { featured: today, at: other }), today);
  assert.equal(S.featuredId(all, { featured: other, at: other }), null);
});

test("sorting by difficulty keeps every situation inside its kind", async () => {
  const { S, all } = await both();
  assert.deepEqual(S.sortSituations(all, "date"), all);
  for (const [how, d] of [["easy", 1], ["hard", -1]]) {
    const out = S.sortSituations(all, how);
    assert.deepEqual(out.map((s) => s.group), all.map((s) => s.group));
    assert.equal(new Set(out).size, all.length);
    for (let i = 1; i < out.length; i++) if (out[i].group === out[i - 1].group) assert.ok((out[i].difficulty - out[i - 1].difficulty) * d >= 0);
  }
});

test("every situation's stakes agree with its score and its goal", async () => {
  const { S, all } = await both();
  const { FG_RANGE_LOS } = await load("js/sim/series.js");
  for (const s of all) {
    const k = S.stakesOf(s);
    const { start, goal, need } = s.sit;
    const m = start.us - start.them;
    assert.equal(k.standing, m < 0 ? `Down ${-m}` : m > 0 ? `Up ${m}` : "Tied", s.id);
    assert.ok(k.to >= k.los && k.to <= 100, s.id);
    assert.ok(!/undefined|NaN|null/.test(Object.values({ ...k, range: 0 }).join(" ")), s.id);
    if (need === "run-out") {
      assert.equal(k.kind, "hold");
      assert.ok(m > 0, s.id);
      assert.equal(k.figure, String(start.oppTimeouts));
      continue;
    }
    const after = m + Number(k.figure);
    if (goal.kind === "score_half") assert.equal(Number(k.figure), goal.targetPoints, s.id);
    else assert.equal(after, goal.kind === "tie_or_win" ? 0 : 1, s.id);
    if (need === "fg") {
      assert.equal(k.range, FG_RANGE_LOS);
      assert.ok(k.goal.startsWith(`${FG_RANGE_LOS - start.los} yards`), k.goal);
    } else assert.ok(k.goal.startsWith(`${s.toGo} yards`), k.goal);
  }
});

test("the shared record is read with care", async () => {
  const { S, all } = await both();
  const ids = all.map((s) => s.id);
  for (const raw of [null, "", "{", "null", "[]", "7", '"x"', "{}", JSON.stringify({ [ids[0]]: 5, [ids[1]]: { tries: "many" }, nobody: { tries: 2, cleared: 1 } })]) assert.equal(S.readCleared(raw, ids).size, 0, String(raw));
  const got = S.readCleared(JSON.stringify({ [ids[0]]: { tries: 3, cleared: 1, best: 78.25, last: "2026-12-29" }, [ids[1]]: { tries: 1, cleared: 0, best: null }, [ids[2]]: { cleared: 2, best: { x: 1 } } }), ids);
  assert.equal(got.size, 3);
  assert.deepEqual(S.recordWords(got.get(ids[0])), { done: true, head: "Cleared", more: `3 tries · Best ${(78.25).toFixed(1)}` });
  assert.deepEqual(S.recordWords(got.get(ids[1])), { done: false, head: "Not cleared yet", more: "1 try" });
  assert.equal(got.get(ids[2]).tries, 2);
  assert.equal(S.recordWords(got.get(ids[3])), null);
  assert.deepEqual(S.recordWords(S.readCleared(JSON.stringify({ [ids[0]]: { tries: "2", cleared: true, best: "64.0" } }), ids).get(ids[0])), { done: true, head: "Cleared", more: "2 tries · Best 64.0" });
  assert.ok(!/setItem/.test(fs.readFileSync(path.join(ROOT, "qb/fp/js/menus/situations.js"), "utf8")), "the picker only reads");
});

test("the picker's styles stay inside its screen", () => {
  const css = fs.readFileSync(path.join(ROOT, "qb/fp/menus-situations.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/@keyframes [\w-]+ \{(?:[^{}]*\{[^{}]*\})*\s*\}/g, "");
  for (const [, sel] of css.matchAll(/([^{}]+)\{[^{}]*\}/g)) assert.match(sel, /\.qm-situations/, sel.trim());
});
