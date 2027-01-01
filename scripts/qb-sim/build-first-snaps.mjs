// The Daily's first snaps, shipped (qb/js/app/first-snaps.js): every book's
// first snap with its key, for each date in the window, in
// qb/data/first-snaps/<date>.json, and the simulation's mark that wrote them
// (qb/js/app/sim-id.js: a hash of qb/js/sim). Run it wherever the concept
// table and the pins are rebuilt, whenever the simulation changes.
//
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/qb-sim/build-first-snaps.mjs
//       writes the window: from the day before today (UTC) for WINDOW days,
//       and removes files outside it
//   ... build-first-snaps.mjs --check            every file: drawn again and compared
//   ... build-first-snaps.mjs --check --sample 3 a spread of three files (verify.sh)
//   ... build-first-snaps.mjs --check --shard 1/4 every fourth file from the second (k from 0 to n - 1; CI runs 0/8 to 7/8, four in each of two jobs)
//
// The check doesn't depend on the day it runs: it compares the files there
// are with the same dates drawn again. It fails if the mark isn't this
// simulation's, if a file isn't byte for byte what drawing its date gives,
// or if a snap read back from it isn't strictly equal to the one the worker
// hands the page.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createGame } from "../../qb/js/sim/game.js";
import { dailyRequest } from "../../qb/js/app/daily-request.js";
import { PLAYBOOK_ORDER } from "../../qb/js/sim/playbooks.js";
import { pack, unpack } from "../../qb/js/app/first-snaps.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const SIM_DIR = path.join(ROOT, "qb", "js", "sim");
const OUT_DIR = path.join(ROOT, "qb", "data", "first-snaps");
const SIM_ID_FILE = path.join(ROOT, "qb", "js", "app", "sim-id.js");
export const WINDOW = 45;

// The simulation's mark: every file in qb/js/sim, by name and content.
export function simId() {
  const h = createHash("sha256");
  for (const f of fs.readdirSync(SIM_DIR).filter((f) => f.endsWith(".js")).sort()) {
    h.update(f);
    h.update("\0");
    h.update(fs.readFileSync(path.join(SIM_DIR, f)));
    h.update("\0");
  }
  return h.digest("hex").slice(0, 16);
}
const simIdModule = (id) => `// Written by scripts/qb-sim/build-first-snaps.mjs: the mark of the simulation\n// (a hash of qb/js/sim) that drew the shipped first snaps. A file with any\n// other mark is never used.\nexport const SIM_ID = "${id}";\n`;

// What the worker hands the page for a date and book (oracle-worker.js,
// "daily", first), asked for as the page asks (daily-request.js), as the
// page holds it (a structured clone).
export function drawFirst(dateKey, book) {
  const { knobs, options } = dailyRequest(dateKey, book);
  const g = createGame("daily", knobs, { ...options, firstOnly: true });
  return structuredClone({ scenarios: g.scenarios.slice(), weather: g.weather });
}
const fileText = (id, dateKey, books) => `${JSON.stringify({ simId: id, date: dateKey, books })}\n`;
export function fileFor(dateKey, id = simId()) {
  const books = {};
  for (const book of PLAYBOOK_ORDER) books[book] = pack(drawFirst(dateKey, book));
  return fileText(id, dateKey, books);
}

const day = (t) => new Date(t).toISOString().slice(0, 10);
export function windowDates(now = Date.now()) {
  const start = Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), new Date(now).getUTCDate()) - 864e5;
  return Array.from({ length: WINDOW }, (_, i) => day(start + i * 864e5));
}
export function shippedDates() {
  if (!fs.existsSync(OUT_DIR)) return [];
  return fs.readdirSync(OUT_DIR).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).map((f) => f.slice(0, 10)).sort();
}

// Checks `dates` (every shipped date by default): the mark, the bytes, and the read-back.
export function check(dates = shippedDates()) {
  const id = simId();
  const shippedId = fs.existsSync(SIM_ID_FILE) ? fs.readFileSync(SIM_ID_FILE, "utf8") : "";
  assert.equal(shippedId, simIdModule(id), "qb/js/app/sim-id.js isn't this simulation's mark: run scripts/qb-sim/build-first-snaps.mjs");
  for (const dateKey of dates) {
    const text = fs.readFileSync(path.join(OUT_DIR, `${dateKey}.json`), "utf8");
    const file = JSON.parse(text);
    assert.equal(file.simId, id, `${dateKey}: written by another simulation: run scripts/qb-sim/build-first-snaps.mjs`);
    assert.equal(file.date, dateKey);
    assert.deepEqual(Object.keys(file.books), PLAYBOOK_ORDER, `${dateKey}: every book`);
    const books = {};
    for (const book of PLAYBOOK_ORDER) {
      const live = drawFirst(dateKey, book);
      assert.deepStrictEqual(unpack(file.books[book]), live, `${dateKey} ${book}: read back, the snap the worker hands the page`);
      books[book] = pack(live);
    }
    assert.equal(text, fileText(id, dateKey, books), `${dateKey}: not what drawing the date gives: run scripts/qb-sim/build-first-snaps.mjs`);
  }
  return dates.length;
}

// A spread of `n` shipped dates: the first, the last and evenly between.
export function sample(n, dates = shippedDates()) {
  if (dates.length <= n) return dates;
  return Array.from({ length: n }, (_, i) => dates[Math.round((i * (dates.length - 1)) / Math.max(1, n - 1))]);
}

function write() {
  const id = simId();
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const dates = windowDates();
  for (const old of shippedDates()) if (!dates.includes(old)) fs.rmSync(path.join(OUT_DIR, `${old}.json`));
  for (const dateKey of dates) fs.writeFileSync(path.join(OUT_DIR, `${dateKey}.json`), fileFor(dateKey, id));
  fs.writeFileSync(SIM_ID_FILE, simIdModule(id));
  console.log(`wrote ${dates.length} dates (${dates[0]} to ${dates.at(-1)}), simulation ${id}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.includes("--check")) {
    const k = args.indexOf("--sample");
    const sh = args.indexOf("--shard");
    const [part, parts] = sh >= 0 ? args[sh + 1].split("/").map(Number) : [0, 1];
    if (!(Number.isInteger(part) && Number.isInteger(parts) && part >= 0 && part < parts)) throw new Error(`--shard ${args[sh + 1]}: k/n with k from 0 to n - 1`);
    const t0 = Date.now();
    const n = check((k >= 0 ? sample(Number(args[k + 1])) : shippedDates()).filter((_, i) => i % parts === part));
    console.log(`first snaps: ${n} dates checked against the simulation (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
  } else write();
}
