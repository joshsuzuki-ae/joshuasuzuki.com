import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pack, unpack, shippedFirstSnap, hasShippedDay } from "../qb/js/app/first-snaps.js";
import { SIM_ID } from "../qb/js/app/sim-id.js";
import { createSnapFlow } from "../qb/js/app/snap-flow.js";
import { createGameEvents } from "../qb/js/app/game-events.js";
import { createOracle } from "../qb/js/app/oracle-client.js";
import { PLAYBOOK_ORDER } from "../qb/js/sim/playbooks.js";
import { playSnap } from "./qb-sim/flow-player.mjs";
import { simId, shippedDates, check, sample, drawFirst } from "./qb-sim/build-first-snaps.mjs";
import { dailyRequest } from "../qb/js/app/daily-request.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { createGame, addDailySnap } from "../qb/js/sim/game.js";
import { posts, FIRST_POSTED } from "./qb-sim/worker-scope.mjs";
import "../qb/js/sim/oracle-worker.js";

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "qb", "data", "first-snaps");
const readDay = (d) => JSON.parse(fs.readFileSync(path.join(DIR, `${d}.json`), "utf8"));
// A fetch that serves `files` ({ date: text, or an Error to throw }) by the date in the URL.
const fetchOf = (files) => async (url) => {
  const d = String(url).match(/(\d{4}-\d{2}-\d{2})\.json$/)[1];
  const f = files[d];
  if (f instanceof Error) throw f;
  if (f === undefined) return { ok: false, json: async () => null };
  return { ok: true, json: async () => JSON.parse(f) };
};

test("first snaps: JSON with what it drops kept (non-finite numbers, -0, undefined, Maps, Sets), read back strictly equal", () => {
  const v = { a: Infinity, b: -Infinity, c: NaN, d: -0, e: undefined, f: [1, undefined, { g: null }], m: new Map([["k", { x: NaN }]]), s: new Set([1, "two"]), n: 0.1 + 0.2 };
  const back = unpack(JSON.parse(JSON.stringify(pack(v))));
  assert.deepStrictEqual(back, v);
  assert.ok(Object.is(back.d, -0) && "e" in back);
  assert.throws(() => pack({ $x: 1 }), /starts with "\$"/);
});

test("first snaps: the shipped files are this simulation's, and a spread of them is what drawing their dates gives (the full check is its own CI job)", () => {
  assert.equal(SIM_ID, simId(), "qb/js/app/sim-id.js: run scripts/qb-sim/build-first-snaps.mjs");
  const dates = shippedDates();
  assert.ok(dates.length >= 30, `${dates.length} dates shipped`);
  assert.equal(check(sample(3, dates)), 3);
});

test("first snaps: a file is used only when it is this simulation's and can be read; otherwise nothing", async () => {
  const [d] = shippedDates();
  const text = fs.readFileSync(path.join(DIR, `${d}.json`), "utf8");
  const got = await shippedFirstSnap(d, "reid", fetchOf({ [d]: text }));
  assert.deepStrictEqual(got, unpack(readDay(d).books.reid));
  assert.equal(await hasShippedDay(d, fetchOf({ [d]: text })), true);
  // Another simulation's file, no file, a file that isn't JSON, a fetch that fails: nothing. (Each on a date of its own: a date is fetched once.)
  const other = JSON.stringify({ ...readDay(d), simId: "another" });
  assert.equal(await shippedFirstSnap("2099-01-01", "reid", fetchOf({ "2099-01-01": other })), null);
  assert.equal(await shippedFirstSnap("2099-01-02", "reid", fetchOf({})), null);
  assert.equal(await shippedFirstSnap("2099-01-03", "reid", fetchOf({ "2099-01-03": "{not json" })), null);
  assert.equal(await shippedFirstSnap("2099-01-04", "reid", fetchOf({ "2099-01-04": new Error("offline") })), null);
  assert.equal(await shippedFirstSnap("2099-01-05", "reid", null), null);
  assert.equal(await hasShippedDay("2099-01-06", fetchOf({})), false);
});

const quiet = new Proxy({}, { get: (_, k) => (k === "radio" ? quiet : () => {}) });
function fakeClock() {
  let now = 0;
  let next = 1;
  const timers = new Map();
  return {
    now: () => now,
    later: (fn, ms) => (timers.set(next, { at: now + ms, fn }), next++),
    cancel: (h) => timers.delete(h),
    advance(ms) {
      now += ms;
      for (const [h, tm] of [...timers]) if (tm.at <= now) (timers.delete(h), tm.fn());
    },
  };
}
// A flow whose worker hands its first snap after `workerMs` (never, if null)
// and the whole Daily (`full`) after `fullMs` (never, if null), and whose
// shipped file comes after `fileMs` (never, if null). `keys`: the oracle's
// analyze and replace, if not the real ones.
function flowWith({ dateKey, book, live, shipped, workerMs, fileMs, full = null, fullMs = null, keys = {} }) {
  const app = { paused: true, frames: [], replay: null, eventsSeen: 0, lastPhase: null, lastEntry: null };
  const clock = fakeClock();
  const after = (ms, v) => (ms === null ? new Promise(() => {}) : new Promise((r) => setTimeout(() => r(v), ms)));
  const daily = (knobs, options, { onFirst } = {}) => {
    if (workerMs !== null) after(workerMs, null).then(() => onFirst && onFirst(live));
    return full ? after(fullMs, full) : new Promise(() => {});
  };
  const oracle = { ...createOracle(), ...keys, daily };
  const flow = createSnapFlow({ app, events: createGameEvents(), oracle, prefs: { playbook: book }, savePrefs() {}, tendencies: { observe() {}, finishDaily() {} }, dateKey, ui: quiet, clock, shippedFirst: () => after(fileMs, shipped) });
  return { app, flow, clock };
}

test("first snaps: the game starts on whichever is ready first, the worker's first snap or the file's, and they are the same snap", async () => {
  const [d] = shippedDates();
  const shipped = unpack(readDay(d).books.mcvay);
  const live = structuredClone(shipped);
  for (const [workerMs, fileMs] of [[null, 5], [5, null], [40, 1], [1, 40]]) {
    const h = flowWith({ dateKey: d, book: "mcvay", live, shipped, workerMs, fileMs });
    await h.flow.newGame({ dateKey: d });
    assert.deepStrictEqual(h.app.game.scenarios[0], shipped.scenarios[0], `worker ${workerMs}, file ${fileMs}`);
  }
});

const SNAP_OPTIONS = { protectionCalls: true, scramble: true, fullCall: true, playerEyes: false };
const settle = async (until) => {
  for (let i = 0; i < 400 && !until(); i++) await new Promise((r) => setTimeout(r, 5));
  assert.ok(until(), "settled");
};
// An oracle's analyze and replace that write down what they are asked
// (structured clones: what goes to a worker). The first key asked for has
// no answer, so the snap is replaced; later ones never come.
function askedKeys(replacement) {
  const asked = { analyze: [], replace: [] };
  const keys = {
    analyze: (setup) => (asked.analyze.push(structuredClone(setup)), asked.analyze.length === 1 ? Promise.resolve({ bestId: null }) : new Promise(() => {})),
    replace: (game, index, snapOptions) => {
      const { prebuilt, ...options } = game.options;
      asked.replace.push(structuredClone({ options, scenarios: game.scenarios.map((sc) => ({ ...sc, analysisPromise: null })), weather: game.weather, index, snapOptions }));
      return Promise.resolve(replacement);
    },
  };
  return { asked, keys };
}

test("first snaps: a game keyed under its own options (first person's) starts on the shipped first snap as on the worker's, with QB1's key set aside, and asks the same keys and replacement", async () => {
  const [d] = shippedDates();
  const shipped = unpack(readDay(d).books.reid);
  const live = structuredClone(shipped);
  const replacement = { ...structuredClone(shipped.scenarios[0]), seed: 777, analysis: null };
  const runs = [];
  for (const [name, workerMs, fileMs] of [["the file first", 40, 1], ["the worker first", 1, 40]]) {
    const { asked, keys } = askedKeys(replacement);
    const h = flowWith({ dateKey: d, book: "reid", live, shipped, workerMs, fileMs, full: live, fullMs: 60, keys });
    await h.flow.newGame({ dateKey: d, gameOptions: { snapOptions: SNAP_OPTIONS } });
    // (Before its key comes back: the replacement takes its slot.)
    assert.deepStrictEqual(h.app.game.scenarios[0], { ...shipped.scenarios[0], analysis: null, analysisPromise: null }, `${name}: the Daily's first snap, QB1's key set aside`);
    await settle(() => h.app.game.keyed && h.app.game.keyed[0]);
    assert.equal(asked.replace.length, 1, `${name}: replaced`);
    runs.push(asked);
  }
  assert.deepStrictEqual(runs[0], runs[1], "the same setups to analyze and replace");
});

test("first snaps: the script asks for the Daily as the page does, and the worker hands the page what the script ships", async () => {
  const [d] = shippedDates();
  const book = "shanahan";
  // The page asks with exactly the shared request, and nothing else.
  const asked = [];
  const oracle = { ...createOracle(), daily: (knobs, options) => (asked.push({ knobs, options }), new Promise(() => {})) };
  const app = { paused: true, frames: [], replay: null, eventsSeen: 0, lastPhase: null, lastEntry: null };
  createSnapFlow({ app, events: createGameEvents(), oracle, prefs: { playbook: book }, savePrefs() {}, tendencies: { observe() {}, finishDaily() {} }, dateKey: d, ui: quiet, clock: fakeClock() }).buildDaily(d, book);
  assert.equal(asked.length, 1);
  assert.deepStrictEqual(asked[0], dailyRequest(d, book));
  assert.equal(asked[0].knobs, KNOBS);
  // The worker, sent that request, posts as its first snap what the script draws and ships.
  const { knobs, options } = dailyRequest(d, book);
  posts.length = 0;
  assert.throws(() => self.onmessage({ data: { type: "daily", id: 1, knobs: structuredClone(knobs), options: structuredClone(options) } }), (e) => e === FIRST_POSTED);
  assert.equal(posts.length, 1);
  assert.deepStrictEqual(posts[0].daily, drawFirst(d, book));
  assert.deepStrictEqual(unpack(readDay(d).books[book]), posts[0].daily);
});

test("first snaps: a replaced snap is the same whenever it is drawn: the same date, book and options give the same five snaps pressed at once or once the Daily is built", async () => {
  const [day, book] = ["2026-12-20", "reid"];
  const { knobs, options } = dailyRequest(day, book);
  const g = createGame("daily", knobs, options);
  while (g.scenarios.length < g.total) addDailySnap(g);
  const full = structuredClone({ scenarios: g.scenarios, weather: g.weather });
  const first = { scenarios: full.scenarios.slice(0, 1), weather: full.weather };
  const real = createOracle();
  const fives = [];
  for (const [name, atOnce] of [["pressed at once", true], ["pressed once the Daily is built", false]]) {
    // The first snap has no answer under his options; the replacement is the real one, drawn here.
    let calls = 0;
    const seen = [];
    const keys = {
      analyze: () => (++calls === 1 ? Promise.resolve({ bestId: null }) : new Promise(() => {})),
      replace: (game, index, snapOptions) => (seen.push(game.scenarios.filter(Boolean).length), real.replace(game, index, snapOptions)),
    };
    const h = flowWith({ dateKey: day, book, live: first, shipped: null, workerMs: 1, fileMs: null, full, fullMs: atOnce ? 300 : 0, keys });
    if (!atOnce) await h.flow.buildDaily(day, book);
    await h.flow.newGame({ dateKey: day, gameOptions: { snapOptions: SNAP_OPTIONS } });
    await settle(() => h.app.game.keyed && h.app.game.keyed[0]);
    await h.app.game.options.prebuilt.rest;
    await settle(() => h.app.game.scenarios.filter(Boolean).length === 5);
    assert.deepStrictEqual(seen, [5], `${name}: the replacement drawn against the whole Daily`);
    assert.ok(h.app.game.scenarios[0].replaced, `${name}: the first snap replaced`);
    fives.push(structuredClone(h.app.game.scenarios.map((sc) => ({ ...sc, analysisPromise: null }))));
  }
  assert.deepStrictEqual(fives[0], fives[1]);
});

test("first snaps: a shipped first snap plays through to its card in every book, with the worker never answering", async () => {
  const d = shippedDates()[1];
  for (const book of PLAYBOOK_ORDER) {
    const shipped = unpack(readDay(d).books[book]);
    const h = flowWith({ dateKey: d, book, live: null, shipped, workerMs: null, fileMs: 0 });
    await h.flow.newGame({ dateKey: d });
    const { s } = await playSnap(h, 0, "first");
    assert.ok(s.result && s.result.kind, `${book}: the snap ends`);
    assert.ok(h.app.recorded && h.app.lastEntry && h.app.lastEntry.grade, `${book}: and its card is made`);
  }
});
