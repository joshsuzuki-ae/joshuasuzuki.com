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
