// First person's verdicts on the Daily's shipped first snaps
// (qb/fp/js/first-key.js): for every date the first snaps are shipped for
// (qb/data/first-snaps), the date-books whose first snap has no answer under
// first person's options and so is replaced. Written to
// qb/fp/data/first-snap-verdicts.json with the simulation's mark and the
// options' mark. Run it whenever the first snaps are rebuilt
// (scripts/qb-sim/build-first-snaps.mjs), which is whenever the simulation
// changes, and whenever first person's options change.
//
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/qb-fp-first-verdicts.mjs
//       writes the file for the shipped dates
//   ... qb-fp-first-verdicts.mjs --check             every date keyed again and compared (CI)
//   ... qb-fp-first-verdicts.mjs --check --sample 3  a spread of three dates (verify.sh)
//   ... qb-fp-first-verdicts.mjs --check --shard 1/4 every fourth date from the second
//
// The check fails if the file isn't this simulation's or these options', if
// its dates aren't the shipped ones, or if a date's verdicts aren't what
// keying its first snaps gives.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createGame, snapSetup } from "../qb/js/sim/game.js";
import { analyzeSnap } from "../qb/js/sim/oracle.js";
import { keyHasAnswer } from "../qb/js/sim/key-answer.js";
import { PLAYBOOK_ORDER } from "../qb/js/sim/playbooks.js";
import { dailyRequest } from "../qb/js/app/daily-request.js";
import { unpack } from "../qb/js/app/first-snaps.js";
import { SNAP_OPTIONS, optionsMark } from "../qb/fp/js/options.js";
import { simId, shippedDates, sample } from "./qb-sim/build-first-snaps.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SNAPS_DIR = path.join(ROOT, "qb", "data", "first-snaps");
export const VERDICTS_FILE = path.join(ROOT, "qb", "fp", "data", "first-snap-verdicts.json");

// A book's first snap for a date as shipped (what the worker hands the page;
// the first snaps' own check holds the file to the engine's draw).
function shippedFirst(dateKey, book) {
  const file = JSON.parse(fs.readFileSync(path.join(SNAPS_DIR, `${dateKey}.json`), "utf8"));
  return unpack(file.books[book]);
}

// Whether the first snap keeps its place under first person's options: keyed
// the way the flow keys it (snap-flow.js newGame, ownKeys and keySlot; the
// oracle's worker asks for eight throws a read), its key has an answer by the
// Daily's own tests (key-answer.js keyHasAnswer: worth enough, caught enough,
// no read beating its first). That is the flow's test for replacing a snap.
export function keeps(dateKey, book) {
  const first = shippedFirst(dateKey, book);
  const prebuilt = { weather: first.weather, scenarios: first.scenarios.map((sc) => ({ ...sc, analysis: null, analysisPromise: null })) };
  const { knobs, options } = dailyRequest(dateKey, book);
  const game = createGame("daily", knobs, { ...options, asyncAnalyze: true, terminology: "book", snapOptions: { ...SNAP_OPTIONS, playerEyes: false }, prebuilt });
  const a = analyzeSnap({ ...snapSetup(game, game.scenarios[0]), playerEyes: false }, { variants: 8 });
  return keyHasAnswer(a);
}

export const replacedOn = (dateKey) => PLAYBOOK_ORDER.filter((book) => !keeps(dateKey, book)).map((book) => `${dateKey}:${book}`);
const fileText = (id, dates, replaced) => `${JSON.stringify({ simId: id, options: optionsMark(), dates, replaced })}\n`;

// Checks `dates` (every shipped date by default).
export function check(dates = shippedDates()) {
  assert.ok(fs.existsSync(VERDICTS_FILE), "qb/fp/data/first-snap-verdicts.json is missing: run scripts/qb-fp-first-verdicts.mjs");
  const file = JSON.parse(fs.readFileSync(VERDICTS_FILE, "utf8"));
  assert.equal(file.simId, simId(), "the verdicts were written by another simulation: run scripts/qb-fp-first-verdicts.mjs");
  assert.equal(file.options, optionsMark(), "the verdicts were written for other options: run scripts/qb-fp-first-verdicts.mjs");
  assert.deepEqual(file.dates, shippedDates(), "the verdicts' dates aren't the shipped first snaps': run scripts/qb-fp-first-verdicts.mjs");
  for (const dateKey of dates) {
    const listed = file.replaced.filter((x) => x.startsWith(`${dateKey}:`));
    assert.deepEqual(listed, replacedOn(dateKey), `${dateKey}: not what keying its first snaps gives: run scripts/qb-fp-first-verdicts.mjs`);
  }
  return dates.length;
}

function write() {
  const dates = shippedDates();
  const replaced = dates.flatMap(replacedOn);
  fs.mkdirSync(path.dirname(VERDICTS_FILE), { recursive: true });
  fs.writeFileSync(VERDICTS_FILE, fileText(simId(), dates, replaced));
  console.log(`first person's verdicts: ${dates.length} dates (${dates[0]} to ${dates.at(-1)}), ${replaced.length} first snaps replaced${replaced.length ? `: ${replaced.join(", ")}` : ""}`);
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
    console.log(`first person's verdicts: ${n} dates checked against the simulation (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
  } else write();
}
