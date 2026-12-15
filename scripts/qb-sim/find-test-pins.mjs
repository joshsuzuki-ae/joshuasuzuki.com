// Finds the Daily snaps some tests are pinned to, and writes them to
// test-pins.json. The Dailies are redrawn whenever the engine moves the
// answer keys, so a pin can stop qualifying; its test then fails at once and
// names this command. The searches run here, not in verify.
//
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/qb-sim/find-test-pins.mjs [name ...]
//
// With no names, every pin is searched again.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createGame, snapSetup } from "../../qb/js/sim/game.js";
import { KNOBS } from "../../qb/js/sim/knobs.js";
import { analyzeSnap } from "../../qb/js/sim/oracle.js";
import { createSnap } from "../../qb/js/sim/engine.js";
import { COVERAGES } from "../../qb/js/sim/defense.js";

const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), "test-pins.json");
const pins = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, "utf8")) : {};
const december = (day) => `2026-12-${String(day).padStart(2, "0")}`;
const CALLS = { protectionCalls: true, scramble: true, fullCall: true };
const FIRST_PERSON = { ...CALLS, playerEyes: false };

// A plain key with none under the center's calls, keyed under calls that point a Mike.
function keyedUnderCalls(book, dateKey) {
  const game = createGame("daily", KNOBS, { dateKey, playbook: book, terminology: "book" });
  const fp = { ...game, options: { ...game.options, snapOptions: CALLS } };
  for (const sc of game.scenarios) {
    if (!COVERAGES[sc.coverage].pressure) continue;
    const an = analyzeSnap(snapSetup(fp, sc), { variants: 8 });
    if (an && an.calls && an.calls.mikeId) return { an, sc };
  }
  return null;
}

const FINDERS = {
  // scripts/qb-sim.test.js "answer keys with protectionCalls: a snap the center's calls can't answer…":
  // two McVay December snaps keyed under calls and one from another book (Johnson's first).
  protectionCalls() {
    const out = [];
    const find = (book, want) => {
      for (let day = 1, n = 0; day <= 31 && n < want; day++) {
        const k = keyedUnderCalls(book, december(day));
        if (k) out.push([book, december(day), k.sc.concept]), n++;
      }
    };
    find("mcvay", 2);
    for (const book of ["johnson", "shanahan", "reid", "mccarthy"]) if (out.length < 3) find(book, 1);
    return out;
  },
  // "…the grade and the card carry the key's calls…": a McVay December snap keyed under a different
  // Mike (not the center's), with no max protect.
  differentMike() {
    for (let day = 1; day <= 31; day++) {
      const game = createGame("daily", KNOBS, { dateKey: december(day), playbook: "mcvay", terminology: "book" });
      const fp = { ...game, options: { ...game.options, snapOptions: CALLS } };
      for (const sc of game.scenarios) {
        if (!COVERAGES[sc.coverage].pressure) continue;
        const an = analyzeSnap(snapSetup(fp, sc), { variants: 8 });
        if (an && an.calls && an.calls.mikeId && an.calls.mikeId !== "d_MIKE" && !an.calls.protection) return ["mcvay", december(day), sc.concept];
      }
    }
    return null;
  },
  // "first person's Daily: every snap has a key under its options…": two Johnson Dailies with a
  // snap no call answers under first person's options.
  firstPersonKeyless() {
    const out = [];
    const dates = [
      ...Array.from({ length: 31 }, (_, i) => december(i + 1)),
      ...Array.from({ length: 31 }, (_, i) => `2027-01-${String(i + 1).padStart(2, "0")}`),
    ];
    for (const dateKey of dates) {
      if (out.length >= 2) break;
      const game = createGame("daily", KNOBS, { dateKey, playbook: "johnson", terminology: "book" });
      const fp = { ...game, options: { ...game.options, snapOptions: FIRST_PERSON } };
      if (game.scenarios.some((sc) => { const an = analyzeSnap(snapSetup(fp, sc), { variants: 8 }); return !(an && an.bestId); })) out.push(dateKey);
    }
    return out;
  },
  // scripts/qb-snap-flow.test.js "parity: …": McCarthy December days that between them have a
  // keyed snap on one, one on two and a silent one.
  parityDays() {
    const days = [];
    const kinds = new Set();
    for (let day = 1; day <= 31 && kinds.size < 3; day++) {
      const game = createGame("daily", KNOBS, { dateKey: december(day), playbook: "mccarthy", terminology: "book" });
      let adds = false;
      game.scenarios.forEach((sc, i) => {
        if (!(sc.analysis && sc.analysis.bestId)) return;
        game.index = i;
        const s = createSnap(snapSetup(game, sc));
        const k = s.silent ? "silent" : s.snapCount === 2 ? "two" : "one";
        if (!kinds.has(k)) (kinds.add(k), (adds = true));
      });
      if (adds) days.push(december(day));
    }
    return days;
  },
};

const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(FINDERS);
for (const name of names) {
  if (!FINDERS[name]) throw new Error(`no pin called ${name}: ${Object.keys(FINDERS).join(", ")}`);
  const t0 = Date.now();
  pins[name] = FINDERS[name]();
  console.log(`${name}: ${JSON.stringify(pins[name])} (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
}
const line = (v) => JSON.stringify(v).replace(/","/g, '", "');
const body = Object.entries(pins).map(([k, v]) => `  "${k}": ${Array.isArray(v[0]) ? `[\n${v.map((x) => `    ${line(x)}`).join(",\n")}\n  ]` : line(v)}`);
fs.writeFileSync(FILE, `{\n${body.join(",\n")}\n}\n`);
console.log(`wrote ${path.relative(process.cwd(), FILE)}`);
