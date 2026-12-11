// The Daily's fairness sweep: for every snap of every Daily over a span of
// dates and every playbook, a player who snaps at a given moment and presses
// the answer key's read at its moment. Counts what a player doing the right
// thing should never get: a sack before the throw, the answer turned into a
// handoff, an interception. Losses are completions behind the line (screens).
// Also counts Dailies that fail to build, snaps without a key, and the snaps
// that needed a step past the draw cap (game.js `scenario.fallback`).
// Takes a while; not run by verify (scripts/qb-sim.test.js checks a sample).
// Rerun it after any sim change and before any launch.
//
// By default it covers the Dailies people will play: today through the next
// 120 days. WINDOW=regression is the fixed window (1 Sep 2026, 60 days) the
// numbers in the engine notes are measured on. OPTIONS=firstPerson keys every
// snap the way first person does (its options on, a snap with no key under
// them replaced) and makes the key's calls at the line.
//
//   node scripts/qb-sim/fairness-sweep.mjs
//   OPTIONS=firstPerson node scripts/qb-sim/fairness-sweep.mjs
//   WINDOW=regression node scripts/qb-sim/fairness-sweep.mjs
//   FROM=2026-12-11 DAYS=30 MODES=first,16,12,9,7,6,5,4.5 BOOKS=reid VERBOSE=1 node scripts/qb-sim/fairness-sweep.mjs
import { command, step, createSnap, autoThrowType } from "../../qb/js/sim/engine.js";
import { createGame, snapSetup, replaceSnap, todayKey } from "../../qb/js/sim/game.js";
import { analyzeSnap } from "../../qb/js/sim/oracle.js";
import { KNOBS } from "../../qb/js/sim/knobs.js";
import { PLAYBOOK_ORDER } from "../../qb/js/sim/playbooks.js";

const regression = process.env.WINDOW === "regression";
const days = Number(process.env.DAYS || (regression ? 60 : 120));
const from = process.env.FROM || (regression ? "2026-09-01" : todayKey());
const modes = (process.env.MODES || "first,16,12,9,7,6,5,4.5").split(",");
const books = process.env.BOOKS ? process.env.BOOKS.split(",") : PLAYBOOK_ORDER;
const [fy, fm, fd] = from.split("-").map(Number);
const dates = Array.from({ length: days }, (_, i) => new Date(Date.UTC(fy, fm - 1, fd) + i * 86400000).toISOString().slice(0, 10));
// First person's snap options (app/snap-flow.js passes these with playerEyes off for its keys).
const FIRST_PERSON = { protectionCalls: true, scramble: true, fullCall: true, playerEyes: false };
const snapOptions = process.env.OPTIONS === "firstPerson" ? FIRST_PERSON : null;

// Set at the line with 20 on the clock, snap on the count at `snapAt` (first:
// as soon as the call allows), press the answer at its moment.
function playAnswer(game, sc, rd, snapAt) {
  const s = createSnap({ ...snapSetup(game, sc), playClock: 20 });
  s.analysis = sc.analysis;
  command(s, { type: "set" });
  // A key made under protection calls carries them: he makes them at the line.
  const calls = sc.analysis.calls;
  if (calls) {
    if (s.mikeId !== calls.mikeId) command(s, { type: "mike", id: calls.mikeId });
    if (s.slide !== calls.slide) command(s, { type: "slide", value: calls.slide });
    if (calls.protection === "max" && !s.maxProtect) command(s, { type: "maxProtect" });
  }
  if (snapAt !== "first") while (s.phase === "presnap" && s.playClock > Number(snapAt)) step(s);
  for (let h = 0; h < s.snapCount && s.phase === "presnap"; h++) {
    command(s, { type: "hut" });
    for (let i = 0; i < 9; i++) step(s);
  }
  for (let i = 0; i < 900 && s.phase === "presnap"; i++) step(s);
  let thrown = false;
  for (let i = 0; i < 1500 && s.phase !== "dead"; i++) {
    if (!thrown && s.phase === "live" && s.t >= rd.idealT) thrown = command(s, { type: "throw", id: rd.id, throwType: autoThrowType(s, s.byId[rd.id]) });
    step(s);
  }
  return s;
}

const total = { snaps: 0, keyed: 0, clear: 0, failed: 0, replaced: 0 };
const fallbacks = {};
const by = Object.fromEntries(modes.map((m) => [m, { n: 0, complete: 0, sack: 0, handoff: 0, int: 0, loss: 0, bad: [] }]));
for (const book of books) {
  for (const dateKey of dates) {
    let game;
    try {
      game = createGame("daily", KNOBS, { dateKey, playbook: book });
    } catch (e) {
      total.failed++;
      console.log(`failed to build: ${book} ${dateKey}: ${e.message}`);
      continue;
    }
    if (snapOptions) {
      // First person's keys: every snap keyed under its options, replaced if it has none.
      game.options = { ...game.options, snapOptions };
      game.scenarios.forEach((sc, i) => {
        const an = analyzeSnap(snapSetup(game, sc), { variants: 8 });
        if (an && an.bestId) game.scenarios[i] = { ...sc, analysis: an };
        else {
          total.replaced++;
          game.scenarios[i] = replaceSnap(game, i, snapOptions);
        }
      });
    }
    game.scenarios.forEach((sc, i) => {
      total.snaps++;
      if (sc.fallback) fallbacks[sc.fallback] = (fallbacks[sc.fallback] || 0) + 1;
      const an = sc.analysis;
      const rd = an && an.reads[0];
      if (!rd) return;
      total.keyed++;
      if (an.clear) total.clear++;
      game.index = i;
      for (const m of modes) {
        const r = playAnswer(game, sc, rd, m).result || {};
        const o = by[m];
        o.n++;
        if (r.kind === "complete") o.complete++;
        const bad = r.kind === "sack" ? "sack" : r.kind === "run" ? "handoff" : r.kind === "int" ? "int" : r.kind === "complete" && r.yards < 0 ? "loss" : null;
        if (!bad) continue;
        o[bad]++;
        if (bad !== "loss") o.bad.push(`${bad}: ${book} ${dateKey} snap ${i + 1} ${sc.concept}, ${rd.id} at ${rd.idealT.toFixed(2)} s`);
      }
    });
  }
}
console.log(`${dates[0]} to ${dates.at(-1)}${snapOptions ? ", first person's options" : ""}: ${total.failed} Dailies failed to build; ${total.snaps} snaps, ${total.keyed} keyed, ${total.clear} clear${snapOptions ? `, ${total.replaced} replaced` : ""} (${days} days, ${books.length} books)`);
console.log(`past the draw cap: ${Object.keys(fallbacks).length ? Object.entries(fallbacks).map(([k, n]) => `${k} ${n}`).join(", ") : "none"}`);
for (const m of modes) {
  const o = by[m];
  console.log(`snap at ${m}: ${o.sack} sacked, ${o.handoff} handed off, ${o.int} intercepted, ${o.loss} caught behind the line; ${((100 * o.complete) / o.n).toFixed(1)}% complete`);
  if (process.env.VERBOSE) for (const b of o.bad) console.log(`  ${b}`);
}
const unfair = modes.reduce((n, m) => n + by[m].sack + by[m].handoff + by[m].int, 0) + (total.snaps - total.keyed) + total.failed;
process.exitCode = unfair ? 1 : 0;
