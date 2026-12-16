// Does every browser engine draw Node's Daily? The simulation has its own
// math (qb/js/sim/math.js) so that it does; this draws to prove it. For
// every shipped date and book, the page's own worker in Chromium, WebKit and
// Firefox draws the Daily, and it must be byte for byte Node's, with its
// first snap byte for byte the shipped file's. Each engine also holds the
// simulation's six functions to their pins (math-pins.json), their special
// values (math-special.mjs) and the seeded sweep (math-sweep.mjs).
//
// Not in verify or CI: it needs Playwright and its three browsers, which the
// repo doesn't carry. Install them anywhere and say where:
//
//   mkdir -p /tmp/pw && cd /tmp/pw && npm init -y && npm i playwright
//   npx playwright install --with-deps chromium webkit firefox
//   cd <the repo>
//   PLAYWRIGHT=/tmp/pw/node_modules/playwright/index.mjs \
//     node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/qb-sim/engines-check.mjs
//
//   --dates 5              a spread of five shipped dates (default: every one)
//   --books reid,mcvay     (default: every book)
//   --engines webkit       (default: chromium,webkit,firefox)
//   --threads 6            Node's draws at once (default: the cores less one)
//
// Every date and book takes about 11 minutes on eight idle cores (Node
// about two and a half, each engine about three). Run it after a change to
// qb/js/sim/math.js or to how the simulation uses numbers (a new sort, a
// number turned into text that feeds dice), and before a launch. It exits 1
// if anything differs. Playwright's WebKit is Safari's engine built for the
// machine it runs on; a Mac or a phone is still worth a look by hand.
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { dailyRequest } from "../../qb/js/app/daily-request.js";
import { pack } from "../../qb/js/app/first-snaps.js";
import { SIM_ID } from "../../qb/js/app/sim-id.js";
import { PLAYBOOK_ORDER } from "../../qb/js/sim/playbooks.js";
import * as simMath from "../../qb/js/sim/math.js";
import { shippedDates, sample, simId } from "./build-first-snaps.mjs";
import { checkMathPins } from "./math-pins.mjs";
import { checkSpecialValues } from "./math-special.mjs";
import { checkHeldSweep } from "./math-sweep.mjs";
import { ThreadWorker, endThreads } from "./thread-worker.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const args = process.argv.slice(2);
const opt = (k, d) => (args.includes(`--${k}`) ? args[args.indexOf(`--${k}`) + 1] : d);
const engines = opt("engines", "chromium,webkit,firefox").split(",");
const books = opt("books", PLAYBOOK_ORDER.join(",")).split(",");
const dates = args.includes("--dates") ? sample(Number(opt("dates"))) : shippedDates();
const threads = Number(opt("threads", Math.max(1, os.cpus().length - 1)));
const jobs = books.flatMap((book) => dates.map((dateKey) => ({ dateKey, book, key: `${dateKey} ${book}` })));

async function playwright() {
  const where = process.env.PLAYWRIGHT;
  try {
    return await import(where ? (where.endsWith(".mjs") ? where : path.join(where, "index.mjs")) : "playwright");
  } catch (e) {
    console.error(`Playwright isn't here (${e.code || e.message}). Install it anywhere and set PLAYWRIGHT to its index.mjs: see the top of scripts/qb-sim/engines-check.mjs.`);
    process.exit(2);
  }
}

// The repo, served to the pages, and the page itself at /engines-page (it
// is only this harness's, so it isn't a file among the site's pages).
const PAGE = '<!doctype html><meta charset="utf-8" /><title>QB1: the Daily in this engine</title><script type="module" src="/scripts/qb-sim/engines-page.mjs"></script>';
const TYPES = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json" };
function serve() {
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (pathname === "/engines-page") {
      res.writeHead(200, { "content-type": "text/html", "cache-control": "no-store" });
      return res.end(PAGE);
    }
    const file = path.resolve(ROOT, `.${pathname}`);
    if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      res.writeHead(404);
      return res.end("not found");
    }
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream", "cache-control": "no-store" });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

// Node's Daily for every job, from the worker module itself on Node threads
// (thread-worker.mjs), `threads` at once: { first, full } as file text.
async function nodeDailies() {
  const out = new Map();
  const queue = jobs.slice();
  await Promise.all(
    Array.from({ length: Math.min(threads, queue.length) }, async () => {
      const worker = new ThreadWorker(new URL("../../qb/js/sim/oracle-worker.js", import.meta.url));
      let job;
      while ((job = queue.shift())) {
        out.set(
          job.key,
          await new Promise((resolve, reject) => {
            let first = null;
            worker.onerror = reject;
            worker.onmessage = ({ data }) => {
              if (data.first) first = JSON.stringify(pack(data.daily));
              else resolve({ first, full: JSON.stringify(pack(data.daily)) });
            };
            worker.postMessage({ type: "daily", id: 1, ...dailyRequest(job.dateKey, job.book) });
          })
        );
      }
    })
  );
  await endThreads();
  return out;
}

const shipped = (dateKey, book) => JSON.stringify(JSON.parse(fs.readFileSync(path.join(ROOT, "qb", "data", "first-snaps", `${dateKey}.json`), "utf8")).books[book]);

if (!dates.length) throw new Error("no shipped first snaps to compare with (qb/data/first-snaps)");
if (SIM_ID !== simId()) console.error("NOTE: qb/js/app/sim-id.js isn't this simulation's mark: the shipped files are stale (run scripts/qb-sim/build-first-snaps.mjs).");
const pins = JSON.parse(fs.readFileSync(path.join(ROOT, "scripts", "qb-sim", "math-pins.json"), "utf8"));
const pw = await playwright();
const rows = [];
let failed = false;

let t0 = Date.now();
const node = await nodeDailies();
{
  const firsts = jobs.filter((j) => node.get(j.key).first === shipped(j.dateKey, j.book)).length;
  const m = checkMathPins(pins, simMath);
  const engine = checkMathPins(pins, Math).wrong.length;
  const special = checkSpecialValues(simMath);
  const held = checkHeldSweep(simMath);
  rows.push({ engine: `Node ${process.version}`, dailies: "(the reference)", firsts: `${firsts} of ${jobs.length}`, pins: `${m.checked - m.wrong.length} of ${m.checked}`, special: `${special.checked - special.wrong.length} of ${special.checked}`, held: `${held.digests - held.wrong.length} of ${held.digests}`, own: `${engine} of ${m.checked}` });
  if (firsts !== jobs.length || m.wrong.length || special.wrong.length || held.wrong.length) failed = true;
  console.error(`Node: ${jobs.length} date-books drawn (${dates.length} dates, ${books.length} books) in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}

const server = await serve();
const url = `http://127.0.0.1:${server.address().port}/engines-page`;
for (const name of engines) {
  t0 = Date.now();
  const browser = await pw[name].launch();
  const open = async () => {
    const page = await browser.newPage();
    page.on("pageerror", (e) => console.error(`${name}: ${e.message}`));
    await page.goto(url);
    await page.waitForFunction(() => window.enginesReady === true, null, { timeout: 60000 });
    return page;
  };
  const mathPage = await open();
  const m = await mathPage.evaluate(() => window.engines.math());
  await mathPage.close();
  let dailies = 0;
  let firsts = 0;
  const differ = [];
  // A page (and so a worker) a book, all at once.
  await Promise.all(
    books.map(async (book) => {
      const page = await open();
      for (const job of jobs.filter((j) => j.book === book)) {
        const got = await page.evaluate(([d, b]) => window.engines.daily(d, b), [job.dateKey, job.book]);
        const same = got.full === node.get(job.key).full;
        const sameFirst = got.first === shipped(job.dateKey, job.book);
        if (same) dailies++;
        if (sameFirst) firsts++;
        if (!same || !sameFirst) differ.push(`${job.key}${same ? "" : " (the Daily)"}${sameFirst ? "" : " (the first snap against its file)"}`);
      }
      await page.close();
    })
  );
  const ownDiffers = Object.values(m.engine).reduce((a, b) => a + b, 0);
  rows.push({ engine: `${name} ${browser.version()}`, dailies: `${dailies} of ${jobs.length}`, firsts: `${firsts} of ${jobs.length}`, pins: `${m.checked - m.wrongCount} of ${m.checked}`, special: `${m.special.checked - m.special.wrong} of ${m.special.checked}`, held: `${m.held.digests - m.held.wrong} of ${m.held.digests}`, own: `${ownDiffers} of ${m.checked}` });
  if (dailies !== jobs.length || firsts !== jobs.length || m.wrongCount || m.special.wrong || m.held.wrong) failed = true;
  for (const d of differ.slice(0, 10)) console.error(`${name}: differs: ${d}`);
  for (const w of m.wrong) console.error(`${name}: ${w}`);
  console.error(`${name}: done in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  await browser.close();
}
server.close();

const head = { engine: "Engine", dailies: "Dailies byte for byte Node's", firsts: "First snaps byte for byte the shipped file", pins: "The simulation's math on its pins", special: "On the special values", held: "On the seeded sweep's digests (4.5 million results)", own: "The engine's own Math off the pins" };
console.log(`\n${dates.length} dates (${dates[0]} to ${dates.at(-1)}), ${books.length} books: ${jobs.length} date-books, simulation ${simId()}\n`);
console.log(`| ${Object.values(head).join(" | ")} |`);
console.log(`| ${Object.values(head).map(() => "---").join(" | ")} |`);
for (const r of rows) console.log(`| ${Object.keys(head).map((k) => r[k]).join(" | ")} |`);
console.log(failed ? "\nFAILED: something above is not Node's." : "\nEvery engine draws Node's Daily.");
process.exit(failed ? 1 : 0);
