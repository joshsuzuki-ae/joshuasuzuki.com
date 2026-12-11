// The Daily's fairness sweep: for every snap of every Daily over a span of
// dates and every playbook, a player who snaps at a given moment and presses
// the answer key's read at its moment. Counts what a player doing the right
// thing should never get: a sack before the throw, the answer turned into a
// handoff, an interception. Losses are completions behind the line (screens).
// Takes minutes; not run by verify (scripts/qb-sim.test.js checks a sample).
//
//   node scripts/qb-sim/fairness-sweep.mjs
//   DAYS=60 MODES=first,16,12,9,7,6,5,4.5 BOOKS=reid VERBOSE=1 node scripts/qb-sim/fairness-sweep.mjs
import { command, step, createSnap, autoThrowType } from "../../qb/js/sim/engine.js";
import { createGame, snapSetup } from "../../qb/js/sim/game.js";
import { KNOBS } from "../../qb/js/sim/knobs.js";
import { PLAYBOOK_ORDER } from "../../qb/js/sim/playbooks.js";

const days = Number(process.env.DAYS || 60);
const modes = (process.env.MODES || "first,16,12,9,7,6,5,4.5").split(",");
const books = process.env.BOOKS ? process.env.BOOKS.split(",") : PLAYBOOK_ORDER;
const dates = Array.from({ length: days }, (_, i) => new Date(Date.UTC(2026, 8, 1) + i * 86400000).toISOString().slice(0, 10));

// Set at the line with 20 on the clock, snap on the count at `snapAt` (first:
// as soon as the call allows), press the answer at its moment.
function playAnswer(game, sc, rd, snapAt) {
  const s = createSnap({ ...snapSetup(game, sc), playClock: 20 });
  s.analysis = sc.analysis;
  command(s, { type: "set" });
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

const total = { snaps: 0, keyed: 0, clear: 0 };
const by = Object.fromEntries(modes.map((m) => [m, { n: 0, complete: 0, sack: 0, handoff: 0, int: 0, loss: 0, bad: [] }]));
for (const book of books) {
  for (const dateKey of dates) {
    const game = createGame("daily", KNOBS, { dateKey, playbook: book });
    game.scenarios.forEach((sc, i) => {
      total.snaps++;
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
console.log(`${total.snaps} snaps, ${total.keyed} keyed, ${total.clear} clear (${days} days, ${books.length} books)`);
for (const m of modes) {
  const o = by[m];
  console.log(`snap at ${m}: ${o.sack} sacked, ${o.handoff} handed off, ${o.int} intercepted, ${o.loss} caught behind the line; ${((100 * o.complete) / o.n).toFixed(1)}% complete`);
  if (process.env.VERBOSE) for (const b of o.bad) console.log(`  ${b}`);
}
const unfair = modes.reduce((n, m) => n + by[m].sack + by[m].handoff + by[m].int, 0) + (total.snaps - total.keyed);
process.exitCode = unfair ? 1 : 0;
