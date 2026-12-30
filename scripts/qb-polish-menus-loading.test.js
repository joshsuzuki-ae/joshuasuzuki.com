"use strict";

// First Person's loading screen (qb/fp/js/menus/loading.js): its tips, what
// it says about the game coming, and that its styles stay on its own screens.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..");
const menus = (file) => import(pathToFileURL(path.join(ROOT, "qb", "fp", "js", "menus", file)).href);

test("tips fit the device and the kind of game", async () => {
  const { tipsFor } = await menus("loading.js");
  const { situationCards } = await menus("model.js");
  const keys = tipsFor({ kind: "daily" });
  const touch = tipsFor({ kind: "daily", touch: true });
  assert.ok(keys.length > 12 && touch.length > 12);
  assert.ok(keys.some((t) => t[2]));
  assert.ok(touch.every((t) => !t[2] && !/click|Shift|\bpress\b/i.test(t[1])), "no keyboard on a touch screen");
  for (const c of situationCards()) {
    for (const t of [false, true]) {
      const list = tipsFor({ touch: t, kind: "situation", situation: c });
      assert.equal(new Set(list.map((x) => x[0])).size, list.length);
      const titles = list.map((x) => x[0]);
      assert.equal(titles.includes("Take a knee"), c.group === "run-out");
      if (!c.ours) assert.ok(!titles.includes("Stop the clock"));
    }
  }
});

test("the wait knows a kickoff from a wait between snaps", async () => {
  const { loadFacts } = await menus("loading.js");
  const { situationCard } = await menus("model.js");
  assert.equal(loadFacts({ text: "Setting the field…" }).mode, "bare");

  const card = situationCard("sb34-titans-one-yard-short");
  const sit = loadFacts({ about: { over: card.event, title: card.name, match: { us: card.us, them: card.them, joiner: "vs" }, kind: "situation", situation: card } });
  assert.equal(sit.mode, "situation");
  assert.deepEqual([sit.board.us, sit.board.them, sit.board.clock, sit.board.need], [16, 23, "1:48", "Touchdown to tie"]);

  const snap = { concept: "Drive", coverage: "Cover 3", result: { kind: "complete", yards: 8, td: false }, grade: { play: 1, ceiling: 1.5, label: "" } };
  const game = (snaps) => ({ mode: "daily", over: false, index: snaps.length, total: 5, snaps, stats: { att: 1, comp: 1, yds: 8, td: 0, ints: 0, sacks: 0 }, options: { dateKey: "2026-12-29", playbook: "mccarthy" } });
  const about = { over: "Daily No. 22", title: "Today's five", match: { us: card.us, them: card.them, joiner: "vs" }, kind: "daily" };
  const info = (g) => ({ app: { state: {} }, game: g, inGame: true, dateKey: "2026-12-29", book: "mccarthy", theme: null });
  const first = loadFacts({ text: "Setting the field…", about, info: info(game([])) });
  assert.equal(first.mode, "daily");
  assert.ok(first.book && first.book.name);
  assert.equal(loadFacts({ text: "Building the next snap…", about, info: info(game([snap])) }).mode, "light");
  assert.equal(loadFacts({ text: "Setting the field…", about, info: info(game([snap])), fromMenu: true }).mode, "daily");
  // A resume says which snap is coming from the first wait on, wherever it was started.
  const resume = { snap: 3, total: 5, marks: ["plus", "even", "next", "open", "open"] };
  const old = { mode: "situation", situation: { id: card.id }, snaps: [snap] };
  const cold = (g) => ({ ...info(g), app: { state: null }, inGame: !!g });
  for (const after of [null, old]) {
    const started = { ...about, start: { after, resume } };
    for (const text of ["Setting the field…", "Building today's five…"]) {
      const f = loadFacts({ text, about: started, info: cold(after) });
      assert.deepEqual([f.mode, f.live.snap, f.live.marks], ["daily", 3, resume.marks]);
    }
    const f = loadFacts({ text: "Reading the defense…", about: started, info: cold(game([snap, snap, snap])) });
    assert.deepEqual([f.mode, f.live.snap], ["daily", 4]);
    assert.equal(loadFacts({ text: "Reading the defense…", about: started, info: info(game([snap, snap, snap])) }).mode, "light");
  }
  const left = game([snap]);
  assert.equal(loadFacts({ text: "Setting the field…", about: { ...about, start: { after: left, resume: null } }, info: cold(left) }).live, null);
  assert.equal(loadFacts({ text: "x", about, info: { ...info(game([])), book: "nope", app: {} } }).book, null);
});

test("the loading styles stay on the loading and slow screens", () => {
  const css = fs.readFileSync(path.join(ROOT, "qb", "fp", "menus-loading.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/@keyframes [\w-]+ \{(?:[^{}]*\{[^{}]*\})*\s*\}/g, "");
  for (const [, sel] of css.matchAll(/([^{}]+)\{[^{}]*\}/g)) {
    for (const one of sel.split(/,(?![^(]*\))/)) assert.match(one, /\.qm\[data-kind="(loading|slow)"\]/, one.trim());
  }
});
