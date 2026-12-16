// In a browser page, for engines-check.mjs (which serves it): draws a
// Daily with the page's own worker (qb/js/sim/oracle-worker.js, started the
// way qb/js/app/oracle-client.js starts it and asked as the page asks,
// daily-request.js), and holds the simulation's math to its pins there.
import { dailyRequest } from "/qb/js/app/daily-request.js";
import { pack } from "/qb/js/app/first-snaps.js";
import * as simMath from "/qb/js/sim/math.js";
import { checkMathPins, FUNCTIONS } from "/scripts/qb-sim/math-pins.mjs";
import { checkSpecialValues } from "/scripts/qb-sim/math-special.mjs";
import { checkHeldSweep } from "/scripts/qb-sim/math-sweep.mjs";

let worker = null;
let nextId = 1;
const waiting = new Map();
function theWorker() {
  if (worker) return worker;
  worker = new Worker(new URL("/qb/js/sim/oracle-worker.js", location.href), { type: "module" });
  worker.onmessage = (e) => {
    const w = waiting.get(e.data.id);
    if (!w) return;
    // The first snap arrives ahead of the five.
    if (e.data.first) {
      w.first = JSON.stringify(pack(e.data.daily));
      return;
    }
    waiting.delete(e.data.id);
    w.resolve({ first: w.first, full: JSON.stringify(pack(e.data.daily)) });
  };
  worker.onerror = (e) => {
    for (const w of waiting.values()) w.reject(new Error(`the worker failed: ${e.message || "no message"}`));
    waiting.clear();
  };
  return worker;
}

window.engines = {
  // A date and book's Daily from the worker: its first snap as posted, and
  // the five, each as the text a shipped file would hold.
  daily(dateKey, book) {
    return new Promise((resolve, reject) => {
      const id = nextId++;
      waiting.set(id, { resolve, reject, first: null });
      theWorker().postMessage({ type: "daily", id, ...dailyRequest(dateKey, book) });
    });
  },
  // The simulation's six in this engine, against the recorded bits (the
  // pins), the special values and the seeded sweep, and how many of the pins
  // the engine's own functions miss (why the simulation has its own).
  async math() {
    const pins = await (await fetch("/scripts/qb-sim/math-pins.json")).json();
    const { checked, wrong } = checkMathPins(pins, simMath);
    const engine = Object.fromEntries(FUNCTIONS.map((n) => [n, checkMathPins(pins, Math, [n]).wrong.length]));
    // Off the pins: the special values, and the seeded sweep's digests.
    const special = checkSpecialValues(simMath);
    const held = checkHeldSweep(simMath);
    return { checked, wrong: [...wrong.slice(0, 5), ...special.wrong.slice(0, 5), ...held.wrong.map((w) => `the seeded sweep: ${w}`)], wrongCount: wrong.length, engine, special: { checked: special.checked, wrong: special.wrong.length }, held: { digests: held.digests, results: held.results, wrong: held.wrong.length }, agent: navigator.userAgent };
  },
};
window.enginesReady = true;
