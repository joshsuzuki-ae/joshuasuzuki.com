#!/usr/bin/env node
// Nothing outside a game's simulation draws from a snap's dice (`state.rng`).
// The answer key replays the simulation alone, so a draw anywhere else (a
// cadence line, a shuffle, a busted route) leaves the game on different dice
// than the key was checked on. Whatever else needs chance gets its own stream
// (snap-flow.js `flowDice`). Every tracked script outside a `sim/` folder, in
// any game's folder, is checked.
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");

// A `.rng` stream used for anything: a draw, a fork, or handed on. Only the
// rng module's own exports (`m.rng.createRng`) are fine.
const USE = /\.rng\b(?!\s*\.\s*(createRng|hashString)\b)/;
// `const { rng } = state`, or the same in a parameter list.
const DESTRUCTURE = /\{[^{}]*\brng\b[^{}]*\}\s*=\s*(s|st|state|snap|probe)\b/;

function offenders(files, read) {
  const out = [];
  for (const f of files) {
    if (/(^|\/)sim\//.test(f) || /node_modules/.test(f) || f === "scripts/qb-state-dice.test.js") continue;
    read(f).split("\n").forEach((line, i) => {
      if (USE.test(line) || DESTRUCTURE.test(line)) out.push(`${f}:${i + 1}: ${line.trim()}`);
    });
  }
  return out;
}

// The check catches what it is for.
const samples = {
  "qb/js/app/a.js": 'const text = s.rng.pick(["Set, hut!"]);',
  "fp/js/b.js": "const k = state.rng.next();",
  "hc1/c.js": "const { rng } = state;",
  "qb/js/app/d.js": "deal(app.state.rng);",
  "qb/js/sim/e.js": "state.rng.pick(x);",
  "scripts/f.test.js": 'const dice = m.rng.createRng("x");',
};
const caught = offenders(Object.keys(samples), (f) => samples[f]).map((l) => l.split(":")[0]);
const want = ["qb/js/app/a.js", "fp/js/b.js", "hc1/c.js", "qb/js/app/d.js"];
if (caught.join() !== want.join()) {
  console.error(`state-dice check is broken: caught ${caught.join(", ")}, wanted ${want.join(", ")}`);
  process.exit(1);
}

const files = execFileSync("git", ["ls-files", "*.js", "*.mjs", "*.jsx", "*.ts"], { encoding: "utf8" }).trim().split("\n").filter(Boolean);
const bad = offenders(files, (f) => (fs.existsSync(f) ? fs.readFileSync(f, "utf8") : ""));
if (bad.length) {
  console.error("Draws from a snap's dice outside the simulation (use a stream of the flow's own, seeded from the snap's seed):");
  for (const l of bad) console.error("  " + l);
  process.exit(1);
}
console.log(`State dice: ${files.length} scripts checked, none outside a sim/ folder draws from a snap's dice.`);
