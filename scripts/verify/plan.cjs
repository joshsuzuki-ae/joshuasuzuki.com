"use strict";
// How verify.sh spreads its work: which files run in parts, which run with
// room to spare, and which part each test of a split file goes to.

const fs = require("node:fs");
const path = require("node:path");

// Rough seconds a file and a test take on a fast CI runner: read from CI's
// logs on the rebuilt solid bodies engine, each job divided by how slow its
// runner was. Only the balance depends on them.
const TIMES = JSON.parse(fs.readFileSync(path.join(__dirname, "times.json"), "utf8"));

// Long files whose tests stand alone, and how many parts each runs in.
const PARTS = {
  "qb-sim": 16, // four for each of the four QB_SIM_SHARDS
  "qb-fp": 6,
  "qb-snap-flow": 6,
  "qb-players": 4,
  "playbook-ball": 4,
  "playbook-sim": 3,
  "qb-concept-keys": 3,
  "qb-calls": 2,
};

// Seconds already spoken for in a file's parts, four parts to each of
// qb-sim's shards. A long file that runs whole takes one part's place.
const BESIDE = {
  "qb-sim": [
    50, 50, 47, 0, // shard 0: qb-concept-keys
    60, 45, 0, 0, // shard 1: qb-calls and qb-clock-grading
    56, 56, 56, 56, // shard 2: playbook-ball
    180, 0, 0, 0, // shard 3: qb-end-zone-scoring
  ],
};

// Tests that read the same cached Dailies (dailyOf in qb-sim.test.js) stay
// in one part, so each Daily is built about as often as before.
const TOGETHER = {
  "qb-sim": [
    ["one test says whether a release keeps the read's worth", "one test says whether a key has an answer", "a key made at the line with no answer", "on a key with no answer no note asks", "a key made at the line with no reads at all", "a pick the rule turns into a hand on the ball", "where the film room calls the man thrown to open", "the key's answer a hair late and short of the sticks", "two answers on a key made at the line", "a key as the grade reads it", "max protect that keeps the called answer in", "film room: the man thrown to is named"],
    ["the answer box under his calls at the line", "the answer box names each kind of call", "\"on time\" on the card is the book's window", "the step, picked"],
    ["with a key, no note calls a throw right", "with a key in force, a throw to a man it didn't study", "a hot route that leaves no good answer", "after an audible, the man the key under it didn't study"],
  ],
};

// How many of the four places a command takes. "alone": nothing beside it
// (tests held to a tight wall-clock limit). 2: it keeps two cores busy itself.
const ROOM = {
  "fantasy-trade-engine": "alone",
  "qb-render-stadium-sideline": "alone",
  "qb-oracle": 2, // two worker threads
  "game-bundle": 2, // a browser drawing in software
};

// Files that start out on worker threads: how many places each holds until
// it writes the file named in VERIFY_RELEASE. After that it holds one.
const BURST = {
  "qb-comparison": 4, // builds its Dailies on four threads (qb-sim/daily-pool.mjs)
};

const UNKNOWN = 1; // seconds guessed for a file not in times.json
const UNKNOWN_TEST = 0.5; // and for a test

// The part of each test of `file`, asked in the order the file declares
// them. Every part's process asks the same and gets the same answers.
function placer(file, n) {
  const known = (TIMES.tests && TIMES.tests[file]) || {};
  const groups = TOGETHER[file] || [];
  const unitOf = (key) => {
    const g = groups.findIndex((prefixes) => prefixes.some((p) => key.startsWith(p)));
    return g < 0 ? key : `#${g}`;
  };
  const load = Array.from({ length: n }, (_, i) => (BESIDE[file] || [])[i] || 0);
  const lightest = () => load.indexOf(Math.min(...load));
  const weight = new Map();
  for (const [key, s] of Object.entries(known)) weight.set(unitOf(key), (weight.get(unitOf(key)) || 0) + s);
  const at = new Map();
  const put = (unit, s) => {
    const i = lightest();
    load[i] += s;
    at.set(unit, i);
    return i;
  };
  for (const [unit, s] of [...weight].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))) put(unit, s);
  const expected = load.map((s, i) => s - ((BESIDE[file] || [])[i] || 0));
  const place = (name) => {
    const unit = unitOf(String(name));
    return at.has(unit) ? at.get(unit) : put(unit, UNKNOWN_TEST);
  };
  return { place, expected };
}

module.exports = { TIMES, PARTS, ROOM, BURST, UNKNOWN, placer };
