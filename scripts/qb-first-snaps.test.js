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
// and whose shipped file comes after `fileMs` (never, if null).
function flowWith({ dateKey, book, live, shipped, workerMs, fileMs }) {
  const app = { paused: true, frames: [], replay: null, eventsSeen: 0, lastPhase: null, lastEntry: null };
  const clock = fakeClock();
  const after = (ms, v) => (ms === null ? new Promise(() => {}) : new Promise((r) => setTimeout(() => r(v), ms)));
  const oracle = { ...createOracle(), daily: (knobs, options, { onFirst } = {}) => (workerMs === null ? new Promise(() => {}) : after(workerMs, null).then(() => (onFirst && onFirst(live), new Promise(() => {})))) };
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

test("first snaps: a game keyed under its own options (first person's) never starts from QB1's file, even when the file is first", async () => {
  const [d] = shippedDates();
  const shipped = unpack(readDay(d).books.reid);
  const live = structuredClone(shipped);
  // A decoy in the file, so starting from it would show.
  const decoy = { ...shipped, scenarios: [{ ...shipped.scenarios[0], seed: 12345 }] };
  const h = flowWith({ dateKey: d, book: "reid", live, shipped: decoy, workerMs: 40, fileMs: 1 });
  await h.flow.newGame({ dateKey: d, gameOptions: { snapOptions: { protectionCalls: true, scramble: true, fullCall: true, playerEyes: false } } });
  assert.equal(h.app.game.scenarios[0].seed, live.scenarios[0].seed, "the worker's snap");
  assert.equal(h.app.game.scenarios[0].analysis, null, "with QB1's key set aside, keyed under its own options");
  // QB1 on the same flow takes the file when it's first.
  const q = flowWith({ dateKey: d, book: "reid", live, shipped: decoy, workerMs: 40, fileMs: 1 });
  await q.flow.newGame({ dateKey: d });
  assert.equal(q.app.game.scenarios[0].seed, 12345);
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
