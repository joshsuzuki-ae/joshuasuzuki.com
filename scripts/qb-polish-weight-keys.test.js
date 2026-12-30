// First person's shipped Dailies (qb/js/app/shipped-daily.js) and the
// oracle that starts workers only when needed (qb/js/app/lean-oracle.js).
// Drawing every Daily again takes minutes (scripts/qb-fp-dailies.mjs
// --check); here every file is read and held to the first snaps and
// verdicts CI checks in full, and part of one is drawn and keyed again.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createGame, addDailySnap, snapSetup } from "../qb/js/sim/game.js";
import { keyHasAnswer } from "../qb/js/sim/key-answer.js";
import { SIM_ID } from "../qb/js/app/sim-id.js";
import { unpack } from "../qb/js/app/first-snaps.js";
import { dailyRequest } from "../qb/js/app/daily-request.js";
import { createOracle } from "../qb/js/app/oracle-client.js";
import { createLeanOracle } from "../qb/js/app/lean-oracle.js";
import { readShippedDaily, ownGame, checksum, among } from "../qb/js/app/shipped-daily.js";
import { keyOptions, optionsMark } from "../qb/fp/js/options.js";
import { shippedDailies, dailyUrl, firstSnapVerdict, firstSnapFor } from "../qb/fp/js/first-key.js";
import { DAILIES_DIR, allJobs, fileName, fileText, keyOf, replacementOf } from "./qb-fp-dailies.mjs";
import { simId, shippedDates } from "./qb-sim/build-first-snaps.mjs";
import { verdicts, diskFetch, bytes, counted, pageFlow, playOut, settled, snapOptions } from "./qb-sim/shipped-flow.mjs";

const AGAIN = "run node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/qb-fp-dailies.mjs";
const jobs = allJobs();
const file = verdicts();
const raw = (d, b) => JSON.parse(fs.readFileSync(dailyUrl(d, b), "utf8"));
const bodyOf = (d, b) => unpack(raw(d, b).body);
const read = (f, d, b) => readShippedDaily(f, { dateKey: d, book: b, mark: optionsMark(), snapOptions: keyOptions() });
const nap = (ms = 0) => new Promise((r) => setTimeout(r, ms));

// One book-date, chosen by the simulation so each engine change samples another.
const pick = parseInt(SIM_ID.slice(0, 8), 16);
const plainJobs = jobs.filter(([d, b]) => !raw(d, b).body.replaced.length);
const [DAY, BOOK] = plainJobs[pick % plainJobs.length];
const swapped = jobs.find(([d, b]) => raw(d, b).body.replaced.some((r) => r.slot > 0));

const shipped = (o = {}) => shippedDailies(Promise.resolve(file), { fetchImpl: diskFetch, waitMs: 20000, ...o });

// Stands in for the live oracle with the answers a file holds.
function canned(d, b) {
  const body = bodyOf(d, b);
  return counted({
    warmKeys() {},
    cancelLine() {},
    drawHere() {},
    daily: async () => structuredClone(body.daily),
    analyze: async (setup, o) => {
      const i = body.daily.scenarios.findIndex((sc) => sc.seed === setup.seed);
      const k = structuredClone(body.keys[i >= 0 ? i : 0]);
      return o && o.latestOnly ? { ...k, line: true } : i >= 0 ? k : { ...k, again: true };
    },
    replace: async (game, i) => structuredClone(body.replaced.find((r) => r.slot === i && r.after.length === game.scenarios.filter((sc) => sc.replaced).length).snap),
    game: ownGame(d, b, body.daily, keyOptions()),
  });
}

test("every shipped date and book has a Daily of this simulation and these options", () => {
  assert.equal(SIM_ID, simId(), AGAIN);
  assert.deepEqual(fs.readdirSync(DAILIES_DIR).sort(), jobs.map(([d, b]) => fileName(d, b)).sort(), AGAIN);
  let size = 0;
  for (const d of shippedDates()) {
    const firsts = JSON.parse(fs.readFileSync(new URL(`../qb/data/first-snaps/${d}.json`, import.meta.url), "utf8")).books;
    for (const [, b] of jobs.filter(([x]) => x === d)) {
      const f = raw(d, b);
      size += fs.statSync(dailyUrl(d, b)).size;
      const entry = read(f, d, b);
      assert.ok(entry, `${d} ${b}: the page can't use it: ${AGAIN}`);
      const body = unpack(f.body);
      const first = unpack(firsts[b]);
      assert.equal(bytes(body.daily.weather), bytes(first.weather), `${d} ${b}`);
      assert.equal(bytes(body.daily.scenarios[0]), bytes({ ...first.scenarios[0], analysis: null }), `${d} ${b}: not the shipped first snap: ${AGAIN}`);
      assert.equal(entry.firstReplaced, firstSnapVerdict(file, d, b) === "replaced", `${d} ${b}: disagrees with the verdicts: ${AGAIN}`);
      if (entry.firstReplaced) assert.equal(bytes({ ...body.replaced.find((r) => r.slot === 0).snap, replaced: true }), bytes(firstSnapFor(file, d, b, snapOptions)));
    }
  }
  assert.ok(size < 8e6, `the shipped Dailies take ${(size / 1e6).toFixed(1)} MB`);
});

test("a sampled Daily's snap and keys are what the engine gives", () => {
  const body = bodyOf(DAY, BOOK);
  assert.equal(fs.readFileSync(dailyUrl(DAY, BOOK), "utf8"), fileText(SIM_ID, DAY, BOOK, body));
  const slot = 1 + (pick % 4);
  const { knobs, options } = dailyRequest(DAY, BOOK);
  if (body.daily.scenarios[slot].moment) {
    // A planned snap is drawn from its own dice after the ones before it.
    const g = createGame("daily", knobs, { ...options, prebuilt: { scenarios: structuredClone(body.daily.scenarios.slice(0, slot)), weather: body.daily.weather } });
    const sc = structuredClone(addDailySnap(g));
    assert.equal(bytes({ ...sc, analysis: null }), bytes(body.daily.scenarios[slot]), `${DAY} ${BOOK} snap ${slot + 1}: ${AGAIN}`);
  }
  // Keyed under another terminology: what the page calls things changes no key.
  const g = ownGame(DAY, BOOK, body.daily, keyOptions());
  g.options.terminology = "coryell";
  assert.equal(bytes(keyOf(g, slot)), bytes(body.keys[slot]), `${DAY} ${BOOK} key ${slot + 1}: ${AGAIN}`);
});

test("a sampled replacement is what the engine draws", () => {
  const withOne = jobs.filter(([d, b]) => raw(d, b).body.replaced.length);
  if (!withOne.length) return;
  const [d, b] = withOne[pick % withOne.length];
  const body = bodyOf(d, b), r = body.replaced[0];
  const g = ownGame(d, b, among(body.daily, body.replaced, r.after), keyOptions());
  assert.equal(bytes(replacementOf(g, r.slot)), bytes(r.snap), `${d} ${b} replacement ${r.slot + 1}: ${AGAIN}`);
});

const restarted = async (h) => (await h.start(), h);

test("a Daily on shipped keys plays as a live one and asks the oracle for nothing", async () => {
  for (const [d, b] of [[DAY, BOOK], swapped].filter(Boolean)) {
    const fetched = [];
    let firsts = 0;
    const o = canned(d, b);
    const h = pageFlow({ dateKey: d, book: b, oracle: o, shippedDaily: shipped({ fetchImpl: (u) => (fetched.push(String(u)), diskFetch(u)) }), shippedFirst: async () => (firsts++, null) });
    h.flow.warmKeys();
    h.flow.buildDaily(d);
    await h.flow.warmBooks(d, async () => (firsts++, true));
    await h.start();
    const got = await playOut(h);
    assert.deepEqual(o.asked, [], `${d} ${b}`);
    assert.deepEqual(fetched, [String(dailyUrl(d, b))], "only the Daily played is fetched");
    assert.equal(firsts, 0);

    const live = canned(d, b);
    const l = pageFlow({ dateKey: d, book: b, oracle: live });
    await l.flow.buildDaily(d);
    await l.start();
    assert.deepStrictEqual(got, await playOut(l));
    assert.ok(live.asked.includes("analyze"));

    // Played again, and resumed.
    const { resume } = await playOut(await restarted(h), { stopAt: 2 });
    await h.start(d, resume);
    assert.equal(h.app.game.index, 2);
    await l.start(d, resume);
    assert.deepStrictEqual(await playOut(h), await playOut(l));
    assert.deepEqual(o.asked, []);
  }
});

test("past midnight the next day's Daily is fetched and the game under way keeps its own", async () => {
  const dates = shippedDates();
  const [a, b] = [dates[0], dates[1]];
  const o = canned(a, BOOK);
  const h = pageFlow({ dateKey: a, book: BOOK, oracle: o, shippedDaily: shipped() });
  await h.start(a);
  await h.flow.buildDaily(b);
  await playOut(h, { stopAt: 2 });
  assert.equal(h.app.game.options.dateKey, a);
  await h.start(b);
  await playOut(h, { stopAt: 2 });
  assert.equal(h.app.game.options.dateKey, b);
  assert.deepEqual(o.asked, []);
});

test("past the last shipped date the Daily is drawn and keyed live, as without the files", async () => {
  const last = shippedDates().at(-1);
  const next = new Date(Date.parse(`${last}T12:00:00Z`) + 864e5).toISOString().slice(0, 10);
  const fetched = [];
  const o = canned(DAY, BOOK);
  const h = pageFlow({ dateKey: last, book: BOOK, oracle: o, shippedDaily: shipped({ fetchImpl: (u) => (fetched.push(String(u)), diskFetch(u)) }) });
  await h.start(last);
  await playOut(h, { stopAt: 1 });
  assert.deepEqual(o.asked, []);
  await h.start(next);
  assert.equal(h.app.game.options.dateKey, next);
  const got = await playOut(h);
  assert.deepEqual(fetched, [String(dailyUrl(last, BOOK))]);
  assert.equal(o.asked[0], "daily");
  assert.equal(o.asked.filter((a) => a === "analyze").length, 5);
  const l = pageFlow({ dateKey: next, book: BOOK, oracle: canned(DAY, BOOK) });
  await l.start();
  const want = await playOut(l);
  const saved = (r) => JSON.parse(r.saved)[next];
  assert.deepStrictEqual({ ...got, saved: saved(got) }, { ...want, saved: saved(want) });
});

test("a replayed down, a call at the line and other options are keyed live", async () => {
  const o = canned(DAY, BOOK);
  const h = pageFlow({ dateKey: DAY, book: BOOK, oracle: o, shippedDaily: shipped() });
  await h.start();
  await settled(h);
  const s = h.app.state;
  for (let i = 0; i < 60 * 120 && h.app.state === s; i++) {
    if (h.app.huddle) h.flow.skipAhead();
    h.clock.advance(1000 / 60);
    h.flow.tick(1 / 60, h.clock.now());
    h.flow.pumpEvents();
  }
  assert.equal(s.result.kind, "delay");
  await settled(h);
  assert.equal(h.app.scenario.replays, 1);
  assert.ok(h.app.scenario.analysis.again);
  assert.deepEqual(o.asked, ["analyze"]);

  const { oracle } = shipped().over(o);
  const { knobs, options } = dailyRequest(DAY, BOOK);
  await oracle.daily(knobs, options);
  const setup = { ...snapSetup(o.game, o.game.scenarios[1]), playerEyes: false };
  o.asked.length = 0;
  const k1 = await oracle.analyze(setup);
  const k2 = await oracle.analyze({ ...setup, terminology: "airRaid" });
  assert.deepStrictEqual(k1, k2);
  assert.notEqual(k1, k2, "each game gets a key of its own");
  assert.deepEqual(o.asked, []);
  await oracle.analyze({ ...setup, callsMade: [{ type: "kill", at: 0 }] }, { latestOnly: true });
  await oracle.analyze({ ...setup, callsMade: [{ type: "kill", at: 0 }] });
  await oracle.analyze({ ...setup, scramble: false });
  await oracle.analyze({ ...setup, togo: setup.togo + 1 });
  await oracle.daily(knobs, { ...options, drawCap: 3 });
  await oracle.daily({ ...knobs, crowdNoise: 0.123 }, options);
  assert.deepEqual(o.asked, ["line", "analyze", "analyze", "analyze", "daily", "daily"]);
});

test("a replacement among other snaps than it was drawn among is drawn live", { skip: !swapped }, async () => {
  const [d, b] = swapped;
  const body = bodyOf(d, b);
  const r = body.replaced.find((x) => x.slot > 0 && x.after.every((k) => body.replaced[k].slot === 0));
  if (!r) return;
  const o = canned(d, b);
  const { oracle } = shipped().over(o);
  const { knobs, options } = dailyRequest(d, b);
  await oracle.daily(knobs, options);
  const g = ownGame(d, b, body.daily, snapOptions);
  for (const k of r.after) g.scenarios[body.replaced[k].slot] = { ...body.replaced[k].snap, replaced: true };
  assert.equal(bytes(await oracle.replace(g, r.slot, keyOptions())), bytes(r.snap));
  assert.deepEqual(o.asked, []);
  const j = r.slot === 4 ? 3 : 4;
  g.scenarios[j] = { ...g.scenarios[j], coverage: "other" };
  o.replace = async () => (o.asked.push("replace"), null);
  await oracle.replace(g, r.slot, keyOptions());
  assert.deepEqual(o.asked, ["replace"]);
});

test("a missing, stale, slow or damaged file leaves the Daily to the live path", async () => {
  const good = raw(DAY, BOOK);
  const resealed = (edit) => {
    const body = structuredClone(good.body);
    edit(body);
    return { ...good, body, sum: checksum(JSON.stringify(body)) };
  };
  const answer = (f) => async () => ({ ok: true, json: async () => f });
  const damaged = structuredClone(good);
  damaged.body.daily.scenarios[2].seed += 1;
  const cases = {
    missing: async () => ({ ok: false }),
    offline: async () => { throw new Error("offline"); },
    garbled: async () => ({ ok: true, json: async () => JSON.parse("{") }),
    slow: () => new Promise((r) => setTimeout(() => r({ ok: true, json: async () => good }), 300)),
    stale: answer({ ...good, simId: "0000" }),
    options: answer({ ...good, options: "other=true" }),
    date: answer({ ...good, date: "2001-01-01" }),
    book: answer({ ...good, book: "nobody" }),
    damaged: answer(damaged),
    empty: answer(null),
    short: answer(resealed((x) => x.daily.scenarios.pop())),
    keyless: answer(resealed((x) => (x.keys[1] = { bestId: "o_X" }))),
    unanswered: answer(resealed((x) => (x.keys[1] = null))),
    weatherless: answer(resealed((x) => (x.daily.weather = null))),
  };
  assert.ok(keyHasAnswer(bodyOf(DAY, BOOK).keys[1]));
  const { knobs, options } = dailyRequest(DAY, BOOK);
  await Promise.all(Object.entries(cases).map(async ([name, fetchImpl]) => {
    const o = canned(DAY, BOOK);
    const front = shipped({ fetchImpl, waitMs: 100 }).over(o, async () => "first");
    const daily = front.oracle.daily(knobs, options);
    assert.equal(await front.shippedFirst(DAY, BOOK), "first", name);
    await daily;
    await nap(name === "slow" ? 350 : 0);
    await front.oracle.analyze({ ...snapSetup(o.game, o.game.scenarios[0]), playerEyes: false });
    assert.deepEqual(o.asked, ["daily", "analyze"], name);
  }));

  // Outside the window, or with no verdicts, nothing is fetched.
  let fetched = 0;
  const fetchImpl = async () => (fetched++, { ok: false });
  const o = canned(DAY, BOOK);
  const out = dailyRequest("2020-01-01", BOOK);
  await shipped({ fetchImpl }).over(o).oracle.daily(out.knobs, out.options);
  await shippedDailies(Promise.resolve(null), { fetchImpl }).over(o).oracle.daily(knobs, options);
  assert.equal(fetched, 0);
  assert.deepEqual(o.asked, ["daily", "daily"]);
});

// Workers that answer when told to.
function fakeWorkers() {
  const made = [];
  class W {
    constructor() { this.asked = []; this.ended = false; made.push(this); }
    postMessage(m) { this.asked.push(m); }
    terminate() { this.ended = true; }
    answer(r) { this.onmessage({ data: { id: this.asked.at(-1).id, ...r } }); }
  }
  return { made, W, alive: () => made.filter((w) => !w.ended).length };
}
async function withWorkers(fn) {
  const f = fakeWorkers();
  globalThis.Worker = f.W;
  try { await fn(f, createOracle({ onDemand: true, idleMs: 20 })); } finally { delete globalThis.Worker; }
}

test("workers start when needed, are shared, and go when idle", () => withWorkers(async ({ made, alive }, o) => {
  o.warmKeys();
  assert.equal(made.length, 0);
  const a = o.analyze({ seed: 1 });
  const same = o.analyze({ seed: 1 });
  const b = o.analyze({ seed: 2 });
  assert.equal(made.length, 1);
  assert.equal(made[0].asked.length, 1, "one key at a time, and the same key once");
  made[0].answer({ analysis: { bestId: "a" } });
  const [x, y] = await Promise.all([a, same]);
  assert.deepEqual(x, y);
  assert.notEqual(x, y);
  made[0].answer({ analysis: { bestId: "b" } });
  await b;
  assert.deepEqual(await o.analyze({ seed: 2 }), { bestId: "b" });
  assert.equal(made[0].asked.length, 2);

  // A key at the line takes the idle worker; a newer one ends it.
  const l1 = o.analyze({ seed: 3, callsMade: [1] }, { latestOnly: true });
  assert.equal(made.length, 1);
  const l2 = o.analyze({ seed: 3, callsMade: [2] }, { latestOnly: true });
  assert.equal(await l1, null);
  assert.ok(made[0].ended);
  // A Daily drawn meanwhile doesn't hold a key up.
  const { knobs, options } = dailyRequest(DAY, BOOK);
  let first = null;
  const d = o.daily(knobs, options, { onFirst: (v) => (first = v) });
  const k = o.analyze({ seed: 4 });
  assert.equal(alive(), 3);
  made[2].answer({ first: true, daily: "one" });
  made[2].answer({ daily: "all" });
  made[3].answer({ analysis: { bestId: "c" } });
  made[1].answer({ analysis: { bestId: "l" } });
  assert.deepEqual([await d, first, await k, await l2], ["all", "one", { bestId: "c" }, { bestId: "l" }]);
  assert.deepEqual(await o.analyze({ seed: 3, callsMade: [2] }, { latestOnly: true }), { bestId: "l" });
  await nap(60);
  assert.equal(alive(), 0, "idle workers are let go");
  o.analyze({ seed: 5 });
  assert.equal(alive(), 1);
}));

test("when a worker fails or is given up on, keys are made in the page", async () => {
  const made = [];
  const spawn = () => {
    const c = { busy: false, job: null, ended: false };
    c.send = (msg, resolve) => ((c.busy = true), (c.job = { msg, resolve }));
    c.cancel = () => (c.ended = true);
    c.giveUp = () => c.busy && ((c.busy = false), c.job.resolve({ analysis: "here" }));
    made.push(c);
    return c;
  };
  const inline = (msg, resolve) => resolve({ analysis: "here" });
  const o = createLeanOracle({ spawn, inline });
  const a = o.analyze({ seed: 1 });
  const queued = o.analyze({ seed: 2 });
  made[0].giveUp();
  assert.deepEqual([await a, await queued, await o.analyze({ seed: 3 }), await o.analyze({ seed: 4 }, { latestOnly: true })], ["here", "here", "here", "here"]);
  assert.equal(made.length, 1);

  const late = createLeanOracle({ spawn, inline });
  const p = late.analyze({ seed: 1 }, { latestOnly: true });
  late.drawHere();
  late.cancelLine();
  assert.equal(await p, "here");
});

test("only First Person uses the shipped Dailies", () => {
  const src = (f) => fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", f), "utf8");
  assert.match(src("qb/fp/js/main.js"), /shippedDaily: shippedDailies\(verdictsRead\.then\(\(\) => verdicts\)\)/);
  assert.ok(!/shippedDaily|onDemand/.test(src("qb/js/main.js")));
});
