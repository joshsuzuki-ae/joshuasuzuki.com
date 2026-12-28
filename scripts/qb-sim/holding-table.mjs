// The late-throw gate: holding the ball must never beat throwing on time.
// A per-throw table from played snaps. Each cell is a concept against a
// coverage, first and 10 from the own 30. The answer key's read thrown on its
// beat is set against the best read thrown 0.5 s and 1.0 s past the end of
// the answer's window. A throw scores its yards with the run after the catch,
// an incompletion 0, an interception -20 and a sack its yards. Holding may be
// ahead by no more than a tenth of the on-time value in any cell.
//
// The best held read of a snap is chosen on throws of its own and scored on
// fresh ones, so taking the best of several small samples doesn't flatter it.
// The no-pick rule is off: this measures the football.
//
// Rerun it whenever the answer keys move. Not run by verify.
//   node --no-warnings scripts/qb-sim/holding-table.mjs
//   OUT=base.json node scripts/qb-sim/holding-table.mjs
//   BASE=base.json node scripts/qb-sim/holding-table.mjs
// With BASE, a cell the base already fails passes if it is no worse.
// ROOT=<checkout> measures another checkout (one without this script).
// SNAPS (24), THROWS (3), CONCEPTS and COVERAGES (comma lists) size it.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const SELF = fileURLToPath(import.meta.url);
const ROOT = path.resolve(process.env.ROOT || path.join(path.dirname(SELF), "..", ".."));
const load = (f) => import(pathToFileURL(path.join(ROOT, "qb/js/sim", f)).href);
const { command, step, autoThrowType } = await load("engine.js");
const { analyzeSnap, freshSnap } = await load("oracle.js");
const { CONCEPTS, PACKAGES } = await load("offense.js");
const { COVERAGES } = await load("defense.js");
const { PLAYBOOKS, PLAYBOOK_ORDER } = await load("playbooks.js");
const { KNOBS } = await load("knobs.js");

const SNAPS = Number(process.env.SNAPS || 24);
const THROWS = Number(process.env.THROWS || 3);
const HOLDS = [0.5, 1.0];
const MARGIN = 0.1;
const PICK = -20;
const list = (v, d) => (v ? v.split(",") : d);
const concepts = list(process.env.CONCEPTS, ["yankee", "paShot", "burnerPost"]);
const coverages = list(process.env.COVERAGES, ["cover3", "cover1", "cover3Match"]);

function formationOf(concept) {
  for (const id of PLAYBOOK_ORDER) for (const p of PLAYBOOKS[id].plays) if (p.concept === concept) return p.formations[0];
  const pkg = PACKAGES.find((p) => p.p1 === concept);
  return pkg ? pkg.formation : "gunDoubles";
}

function play(setup, id, t, throwSeed) {
  const s = freshSnap(setup, { throwSeed });
  let thrown = false;
  for (let i = 0; i < 2400 && s.phase !== "dead"; i++) {
    if (!thrown && s.phase === "live" && s.t >= t) thrown = command(s, { type: "throw", id, throwType: autoThrowType(s, s.byId[id]) });
    step(s);
  }
  const r = s.result || { kind: "incomplete", yards: 0 };
  const v = r.kind === "int" ? PICK : r.kind === "incomplete" ? 0 : r.yards || 0;
  return { v, kind: r.kind };
}

const throws = (setup, id, t, tag) => Array.from({ length: THROWS }, (_, k) => play(setup, id, t, `hold:${tag}:${k}`));
const mean = (xs) => xs.reduce((a, b) => a + b.v, 0) / xs.length;

function cell(concept, coverage) {
  const formation = formationOf(concept);
  const cols = [0, ...HOLDS].map((hold) => ({ hold, n: 0, sum: 0, complete: 0, int: 0, sack: 0 }));
  const add = (c, xs) => {
    for (const x of xs) {
      c.n++;
      c.sum += x.v;
      if (x.kind in c) c[x.kind]++;
    }
  };
  let snaps = 0;
  for (let k = 0; k < SNAPS; k++) {
    const setup = { seed: 40961 + 7919 * k, knobs: KNOBS, los: 30, ballX: 160 / 6, dir: k % 2 ? -1 : 1, down: 1, togo: 10, formation, concept, kill: concept, coverage, auto: true, motion: null };
    const an = analyzeSnap(setup, { variants: 8 });
    const a = an && an.reads[0];
    if (!a) continue;
    snaps++;
    add(cols[0], throws(setup, a.id, a.idealT, "score"));
    HOLDS.forEach((hold, i) => {
      const t = a.idealT + KNOBS.rhythmWidth + hold;
      let best = a.id;
      let top = -Infinity;
      for (const rd of an.reads) {
        const m = mean(throws(setup, rd.id, t, "choose"));
        if (m > top) [top, best] = [m, rd.id];
      }
      add(cols[i + 1], throws(setup, best, t, "score"));
    });
  }
  for (const c of cols) c.yards = c.n ? Number((c.sum / c.n).toFixed(2)) : 0;
  return { concept, coverage, formation, snaps, cols };
}

const child = (concept, coverage) =>
  new Promise((resolve, reject) => execFile(process.execPath, ["--no-warnings", SELF, "--cell", concept, coverage], { maxBuffer: 1 << 20 }, (err, out) => (err ? reject(err) : resolve(JSON.parse(out)))));

// How far holding is ahead, and whether that is past the margin.
const ahead = (c, i) => c.cols[i].yards - c.cols[0].yards;
const over = (c, i) => ahead(c, i) > MARGIN * Math.max(0, c.cols[0].yards);
const pct = (n, d) => `${d ? Math.round((100 * n) / d) : 0}%`;

async function main() {
  const jobs = concepts.flatMap((c) => coverages.map((v) => [c, v]));
  const cells = new Array(jobs.length);
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const i = next++;
      cells[i] = await child(...jobs[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(jobs.length, os.cpus().length - 1)) }, worker));
  if (process.env.OUT) fs.writeFileSync(process.env.OUT, `${JSON.stringify(cells, null, 1)}\n`);
  const base = process.env.BASE ? JSON.parse(fs.readFileSync(process.env.BASE, "utf8")) : [];
  console.log(`holding table: ${SNAPS} snaps x ${THROWS} throws a cell, yards a throw (complete, picked, sacked)`);
  let failed = 0;
  for (const c of cells) {
    const was = base.find((b) => b.concept === c.concept && b.coverage === c.coverage);
    const verdicts = HOLDS.map((h, j) => {
      const i = j + 1;
      if (!over(c, i)) return `+${h}s ok`;
      if (was && over(was, i) && ahead(c, i) <= ahead(was, i) + 1e-9) return `+${h}s over as on base`;
      failed++;
      return `+${h}s OVER by ${ahead(c, i).toFixed(1)}`;
    });
    const show = c.cols.map((x) => `${x.hold ? `+${x.hold}s` : "beat"} ${x.yards.toFixed(1)} (${pct(x.complete, x.n)}, ${pct(x.int, x.n)}, ${pct(x.sack, x.n)})`).join(" | ");
    console.log(`${CONCEPTS[c.concept].name} vs ${COVERAGES[c.coverage].name}: ${show}  ${verdicts.join(", ")}`);
  }
  console.log(failed ? `${failed} cell(s) failed` : "holding table passed");
  process.exitCode = failed ? 1 : 0;
}

const at = process.argv.indexOf("--cell");
if (at > 0) process.stdout.write(JSON.stringify(cell(process.argv[at + 1], process.argv[at + 2])));
else await main();
