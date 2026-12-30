// First person's whole Dailies, shipped (qb/js/app/shipped-daily.js): for
// every date the first snaps are shipped for and every book, the five snaps,
// each one's key under first person's options, and the replacements of those
// with no answer, in qb/fp/data/dailies/<date>-<book>.json. The plain game's
// keys are left out: first person sets them aside (snap-flow.js ownKeys).
//
// Writing the verdicts (scripts/qb-fp-first-verdicts.mjs) runs this too.
//
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/qb-fp-dailies.mjs
//       writes every file for the shipped dates and removes the others
//   ... qb-fp-dailies.mjs --check            every file drawn again and compared
//   ... qb-fp-dailies.mjs --only 2027-01-05  one date, or one date-book (2027-01-05:reid)
//   ... qb-fp-dailies.mjs --jobs 4           how many at once (default: one a core)
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { createGame, addDailySnap, snapSetup, replaceSnap } from "../qb/js/sim/game.js";
import { analyzeSnap } from "../qb/js/sim/oracle.js";
import { keyHasAnswer } from "../qb/js/sim/key-answer.js";
import { PLAYBOOK_ORDER } from "../qb/js/sim/playbooks.js";
import { dailyRequest } from "../qb/js/app/daily-request.js";
import { pack } from "../qb/js/app/first-snaps.js";
import { checksum, ownGame, among, readShippedDaily } from "../qb/js/app/shipped-daily.js";
import { SNAP_OPTIONS, keyOptions, optionsMark } from "../qb/fp/js/options.js";
import { simId, shippedDates } from "./qb-sim/build-first-snaps.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const DAILIES_DIR = path.join(ROOT, "qb", "fp", "data", "dailies");
const AGAIN = "run node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/qb-fp-dailies.mjs";

export const fileName = (dateKey, book) => `${dateKey}-${book}.json`;
export const allJobs = (dates = shippedDates()) => dates.flatMap((d) => PLAYBOOK_ORDER.map((b) => [d, b]));

// The Daily as the worker draws it (oracle-worker.js "daily").
export function drawDaily(dateKey, book) {
  const { knobs, options } = dailyRequest(dateKey, book);
  const g = createGame("daily", knobs, { ...options, firstOnly: true });
  while (g.scenarios.length < g.total) addDailySnap(g);
  return structuredClone({ scenarios: g.scenarios, weather: g.weather });
}

// A snap's key as the flow asks for it (snap-flow.js keySlot).
export const keyOf = (game, i) => structuredClone(analyzeSnap(structuredClone({ ...snapSetup(game, game.scenarios[i]), playerEyes: false }), { variants: 8 }));

// The replacement as the worker draws it (oracle-worker.js "replace").
export function replacementOf(game, i) {
  const { prebuilt, ...options } = game.options;
  const msg = structuredClone({ knobs: game.knobs, options, scenarios: game.scenarios, weather: game.weather, snapOptions: keyOptions(SNAP_OPTIONS) });
  const g = createGame("daily", msg.knobs, { ...msg.options, prebuilt: { scenarios: msg.scenarios, weather: msg.weather } });
  return structuredClone(replaceSnap(g, i, msg.snapOptions));
}

// Every way a game can reach each slot that needs replacing: played from the
// start, or resumed at a later snap with the ones before it left as drawn
// (qb/fp/js/resume.js). A replaced first snap is always in place, handed to
// the flow (first-key.js firstSnapFor).
export function keyDaily(dateKey, book, day) {
  const daily = { scenarios: day.scenarios.map((sc) => ({ ...sc, analysis: null })), weather: day.weather };
  const options = keyOptions(SNAP_OPTIONS);
  const game = ownGame(dateKey, book, daily, options);
  const keys = daily.scenarios.map((_, i) => keyOf(game, i));
  const replaced = [];
  const seen = new Map();
  for (let start = 0; start < keys.length; start++) {
    const after = [];
    for (let slot = 0; slot < keys.length; slot++) {
      if (keyHasAnswer(keys[slot]) || (slot > 0 && slot < start)) continue;
      const id = `${slot}<${after}`;
      if (!seen.has(id)) {
        seen.set(id, replaced.length);
        replaced.push({ slot, after: after.slice(), snap: replacementOf(ownGame(dateKey, book, among(daily, replaced, after), options), slot) });
      }
      after.push(seen.get(id));
    }
  }
  return { daily, keys, replaced };
}

export function fileText(id, dateKey, book, body) {
  const packed = pack(body);
  return `${JSON.stringify({ simId: id, options: optionsMark(), date: dateKey, book, sum: checksum(JSON.stringify(packed)), body: packed })}\n`;
}

export function fileFor(dateKey, book, id = simId()) {
  const body = keyDaily(dateKey, book, drawDaily(dateKey, book));
  const out = fileText(id, dateKey, book, body);
  assert.ok(readShippedDaily(JSON.parse(out), { dateKey, book, mark: optionsMark(), snapOptions: keyOptions(SNAP_OPTIONS), simId: id }), `${dateKey} ${book}: the page would not take this file`);
  return out;
}

// Draws every job's file on several threads.
function inParallel(jobs, count, onDone) {
  let next = 0;
  let done = 0;
  const id = simId();
  const lane = () =>
    new Promise((resolve, reject) => {
      if (next >= jobs.length) return resolve();
      const w = new Worker(new URL(import.meta.url), { workerData: { dailies: true, id } });
      const feed = () => {
        if (next >= jobs.length) return w.terminate().then(resolve);
        const i = next++;
        w.postMessage({ i, job: jobs[i] });
      };
      w.on("message", ({ i, out }) => {
        onDone(jobs[i], out, ++done);
        feed();
      });
      w.on("error", reject);
      feed();
    });
  return Promise.all(Array.from({ length: Math.max(1, Math.min(count, jobs.length)) }, lane));
}

async function main(args) {
  const opt = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : null);
  const only = opt("--only");
  const count = Number(opt("--jobs")) || os.availableParallelism();
  const check = args.includes("--check");
  const jobs = allJobs().filter(([d, b]) => !only || only === d || only === `${d}:${b}`);
  assert.ok(jobs.length, `no shipped date-book matches ${only}`);
  fs.mkdirSync(DAILIES_DIR, { recursive: true });
  if (!only) {
    const want = new Set(jobs.map(([d, b]) => fileName(d, b)));
    const extra = fs.readdirSync(DAILIES_DIR).filter((f) => !want.has(f));
    if (check) assert.deepEqual(extra, [], `files for dates not shipped: ${AGAIN}`);
    else for (const f of extra) fs.rmSync(path.join(DAILIES_DIR, f));
  }
  const t0 = Date.now();
  const bad = [];
  let bytes = 0;
  await inParallel(jobs, count, ([d, b], out, n) => {
    const file = path.join(DAILIES_DIR, fileName(d, b));
    bytes += out.length;
    if (!check) fs.writeFileSync(file, out);
    else if (!fs.existsSync(file) || fs.readFileSync(file, "utf8") !== out) bad.push(fileName(d, b));
    if (n % 25 === 0) console.log(`  ${n}/${jobs.length} (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
  });
  assert.deepEqual(bad, [], `not what drawing them gives: ${AGAIN}`);
  console.log(`first person's Dailies: ${jobs.length} ${check ? "checked" : "written"}, ${(bytes / 1e6).toFixed(2)} MB (${((Date.now() - t0) / 1000).toFixed(0)} s on ${count} threads)`);
}

if (!isMainThread && workerData && workerData.dailies) {
  parentPort.on("message", ({ i, job }) => parentPort.postMessage({ i, out: fileFor(...job, workerData.id) }));
} else if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main(process.argv.slice(2));
}
