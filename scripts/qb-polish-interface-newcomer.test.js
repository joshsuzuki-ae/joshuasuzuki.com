"use strict";

// What First Person's start menu offers a new player.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const DIR = path.join(__dirname, "..", "qb", "fp", "js", "menus");
const menus = (file) => import(pathToFileURL(path.join(DIR, file)).href);
const read = (file) => fs.readFileSync(path.join(DIR, file), "utf8");

test("the How to play tile promises the controls only", () => {
  const line = /class: "st-sub", text: "(Learn [^"]*)"/.exec(read("home.js"));
  assert.ok(line);
  assert.match(line[1], /throw and move/);
  assert.doesNotMatch(line[1], /\bread/i);
});

test("a new player's featured situation is an easy one and changes daily", async () => {
  const { situationCards, featuredFor, gentle } = await menus("model.js");
  const all = situationCards();
  const easy = all.filter(gentle);
  assert.ok(easy.length > 1);
  const seen = new Set();
  for (let n = 0; n < 120; n++) {
    const c = featuredFor(all, n, true);
    assert.ok(c.difficulty <= 2, `day ${n}: ${c.name} is ${c.level}`);
    assert.notEqual(c.id, featuredFor(all, n + 1, true).id);
    seen.add(c.id);
    assert.equal(featuredFor(all, n, false), all[(n * 7) % all.length], "everyone else keeps the full rotation");
  }
  assert.equal(seen.size, easy.length);
  const hard = all.filter((c) => !gentle(c));
  assert.equal(featuredFor(hard, 3, true), hard[21 % hard.length]);
  assert.match(read("index.js"), /featuredFor\(all, st\.number, !past\.played\)/);
});

test("the warm-up stays easy after the easy ones are cleared", async () => {
  const { warmup } = await menus("home.js");
  const { situationCards, featuredFor, gentle } = await menus("model.js");
  const all = situationCards();
  const cleared = new Set(all.filter(gentle).map((c) => c.id));
  for (let n = 0; n < 30; n++) {
    const c = warmup(all, featuredFor(all, n, true), n, cleared);
    assert.ok(gentle(c), `day ${n}: ${c.name} is ${c.level}`);
  }
});
