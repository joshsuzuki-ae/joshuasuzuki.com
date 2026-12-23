import test from "node:test";
import assert from "node:assert/strict";
import { createOracle } from "../qb/js/app/oracle-client.js";
import { dailyRequest } from "../qb/js/app/daily-request.js";
import { createGame, addDailySnap, snapSetup } from "../qb/js/sim/game.js";
import { analyzeSnap } from "../qb/js/sim/oracle.js";
import { ThreadWorker, endThreads } from "./qb-sim/thread-worker.mjs";
import { drawFirst } from "./qb-sim/build-first-snaps.mjs";

// A date and book whose Daily takes a few seconds to draw after its first
// snap, and a key under first person's options that takes a fraction of that.
const DAY = "2026-12-20";
const BOOK = "reid";
const SNAP_OPTIONS = { protectionCalls: true, scramble: true, fullCall: true, playerEyes: false };

// What each comes to drawn alone, on this thread.
function alone() {
  const { knobs, options } = dailyRequest(DAY, BOOK);
  const g = createGame("daily", knobs, options);
  while (g.scenarios.length < g.total) addDailySnap(g);
  const daily = structuredClone({ scenarios: g.scenarios, weather: g.weather });
  const sc = { ...daily.scenarios[0], analysis: null };
  const fp = createGame("daily", knobs, { ...options, snapOptions: SNAP_OPTIONS, prebuilt: { scenarios: [sc], weather: daily.weather } });
  const setup = structuredClone({ ...snapSetup(fp, sc), playerEyes: false });
  return { daily, setup, key: structuredClone(analyzeSnap(setup, { variants: 8 })) };
}
const expected = alone();

// Asks for the Daily and, at the same moment, the key; returns both, when each came, and the first snap.
async function together(oracle) {
  const { knobs, options } = dailyRequest(DAY, BOOK);
  const t0 = performance.now();
  let first;
  const at = {};
  const daily = oracle.daily(knobs, options, { onFirst: (d) => (first = d) }).then((d) => ((at.daily = performance.now() - t0), d));
  const key = oracle.analyze(expected.setup).then((a) => ((at.key = performance.now() - t0), a));
  return { daily: await daily, key: await key, first, at };
}

test("oracle: a key asked for while the Daily is being drawn waits behind nothing in the workers, and both come out as drawn alone", async () => {
  const had = globalThis.Worker;
  globalThis.Worker = ThreadWorker;
  let got;
  let threads;
  try {
    got = await together(createOracle());
  } finally {
    globalThis.Worker = had;
    threads = await endThreads();
  }
  assert.equal(threads, 2, "one worker draws, the other keys");
  assert.ok(got.at.key < got.at.daily, `the key came at ${got.at.key.toFixed(0)} ms, the Daily at ${got.at.daily.toFixed(0)} ms`);
  assert.deepStrictEqual(got.key, expected.key);
  assert.deepStrictEqual(got.daily, expected.daily);
  assert.deepStrictEqual(got.first, drawFirst(DAY, BOOK));
});

test("oracle: with no module workers (drawn inline, between paints), the Daily, its first snap and the key are the same", async () => {
  assert.equal(globalThis.Worker, undefined);
  const got = await together(createOracle());
  assert.deepStrictEqual(structuredClone(got.key), expected.key);
  assert.deepStrictEqual(structuredClone(got.daily), expected.daily);
  assert.deepStrictEqual(structuredClone(got.first), drawFirst(DAY, BOOK));
});

// A worker that never answers of its own accord. `made`: every one the oracle started.
function deafWorkers() {
  const made = [];
  return {
    made,
    Worker: class {
      constructor() {
        this.asked = [];
        made.push(this);
      }
      postMessage(msg) {
        this.asked.push(msg);
      }
      terminate() {}
    },
  };
}

test("oracle: what a worker was asked for before it failed is drawn and keyed in the page, the same as in the worker", async () => {
  const { made, Worker } = deafWorkers();
  const had = globalThis.Worker;
  globalThis.Worker = Worker;
  try {
    const got = together(createOracle());
    assert.deepEqual(made.map((w) => w.asked.map((m) => m.type)), [["daily"], ["analyze"]]);
    for (const w of made) w.onerror();
    const { daily, key, first } = await got;
    assert.deepStrictEqual(structuredClone(daily), expected.daily);
    assert.deepStrictEqual(structuredClone(key), expected.key);
    assert.deepStrictEqual(structuredClone(first), drawFirst(DAY, BOOK));
  } finally {
    globalThis.Worker = had;
  }
});

test("oracle: a Daily whose worker never answers is drawn in the page when asked to be (drawHere); one that answers in the meantime is taken", async () => {
  const had = globalThis.Worker;
  const { knobs, options } = dailyRequest(DAY, BOOK);
  try {
    const silent = deafWorkers();
    globalThis.Worker = silent.Worker;
    const oracle = createOracle();
    const daily = oracle.daily(knobs, options);
    oracle.drawHere();
    oracle.drawHere();
    assert.deepStrictEqual(structuredClone(await daily), expected.daily);
    assert.deepStrictEqual(structuredClone(await oracle.daily(knobs, options)), expected.daily, "and so is the next");
    assert.equal(silent.made[0].asked.length, 1, "with nothing more asked of the worker");

    const slow = deafWorkers();
    globalThis.Worker = slow.Worker;
    const late = createOracle();
    const answer = late.daily(knobs, options);
    late.drawHere();
    const theirs = { scenarios: [], weather: null };
    slow.made[0].onmessage({ data: { id: slow.made[0].asked[0].id, daily: theirs } });
    assert.equal(await answer, theirs);
  } finally {
    globalThis.Worker = had;
  }
});

test("oracle: drawHere finishes pending and later keys inline too when the daily, key, and line-key workers never answer", async () => {
  const had = globalThis.Worker;
  const silent = deafWorkers();
  globalThis.Worker = silent.Worker;
  try {
    const oracle = createOracle();
    const got = together(oracle);
    const pendingLine = oracle.analyze(expected.setup, { latestOnly: true });
    assert.deepEqual(silent.made.map((w) => w.asked.map((m) => m.type)), [["daily"], ["analyze"], ["analyze"]]);
    oracle.drawHere();
    const { daily, key, first } = await got;
    assert.deepStrictEqual(structuredClone(daily), expected.daily);
    assert.deepStrictEqual(structuredClone(key), expected.key);
    assert.deepStrictEqual(structuredClone(await pendingLine), expected.key, "pending line key runs inline");
    assert.deepStrictEqual(structuredClone(first), drawFirst(DAY, BOOK));
    const again = await oracle.analyze(expected.setup);
    const line = await oracle.analyze(expected.setup, { latestOnly: true });
    assert.deepStrictEqual(structuredClone(again), expected.key, "later keys run inline");
    assert.deepStrictEqual(structuredClone(line), expected.key, "later line keys run inline too");
    assert.equal(silent.made.length, 3, "no fresh broken worker is spawned after drawHere");
    assert.deepEqual(silent.made.map((w) => w.asked.length), [1, 1, 1], "nothing more is asked of the silent workers");
  } finally {
    globalThis.Worker = had;
  }
});
