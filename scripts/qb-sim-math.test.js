// The simulation's own math (qb/js/sim/math.js). A JavaScript engine may
// round hypot, atan2, sin, cos, log, exp, powers and the like its own way,
// and a last digit is enough to draw another Daily snap, so nothing that
// works out a Daily, a key or a grade may use the engine's:
//   1. the six functions give recorded bits (scripts/qb-sim/math-pins.json)
//      with the engine's own taken away, so they can't lean on them;
//   2. off the pins, they give the recorded digests of 4.5 million seeded
//      results (scripts/qb-sim/math-sweep.mjs), and every special value the
//      language names;
//   3. a first snap is drawn, keyed, played and graded with them taken away;
//   4. no file in qb/js/sim names anything of Math's but what is exact in
//      every engine, or uses the power operator.
// scripts/qb-sim/engines-check.mjs checks the same in real browsers.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as simMath from "../qb/js/sim/math.js";
import { createGame, snapSetup } from "../qb/js/sim/game.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { gradeSnap } from "../qb/js/sim/grading.js";
import { unpack } from "../qb/js/app/first-snaps.js";
import { drawFirst, shippedDates } from "./qb-sim/build-first-snaps.mjs";
import { simAnswer } from "./qb-sim/flow-player.mjs";
import { checkMathPins, FUNCTIONS } from "./qb-sim/math-pins.mjs";
import { checkSpecialValues } from "./qb-sim/math-special.mjs";
import { checkHeldSweep, sweepDigest, HELD } from "./qb-sim/math-sweep.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const SIM_DIR = path.join(ROOT, "qb", "js", "sim");
const PINS = JSON.parse(fs.readFileSync(path.join(ROOT, "scripts", "qb-sim", "math-pins.json"), "utf8"));

// What the language leaves to the engine ("implementation-approximated"),
// and its dice.
const APPROXIMATED = ["acos", "acosh", "asin", "asinh", "atan", "atanh", "atan2", "cbrt", "cos", "cosh", "exp", "expm1", "hypot", "log", "log1p", "log10", "log2", "pow", "sin", "sinh", "tan", "tanh", "random"];
// Runs `fn` with every one of them throwing.
async function withoutEngineMath(fn) {
  const real = Object.fromEntries(APPROXIMATED.map((n) => [n, Math[n]]));
  for (const n of APPROXIMATED) {
    Math[n] = () => {
      throw new Error(`the engine's Math.${n} was called`);
    };
  }
  try {
    return await fn();
  } finally {
    Object.assign(Math, real);
  }
}

test("the simulation's math: each of the six gives its recorded bits, on the simulation's own arguments and the edge cases, without the engine's", async () => {
  for (const name of FUNCTIONS) {
    assert.ok(PINS[name].sim.length >= 300, `${name}: the simulation's arguments`);
    assert.ok(PINS[name].edge.length >= 30, `${name}: the edge cases`);
  }
  const { checked, wrong } = await withoutEngineMath(() => checkMathPins(PINS, simMath));
  assert.equal(wrong.length, 0, `${wrong.length} of ${checked} are not the recorded bits (a method in qb/js/sim/math.js changed: that redraws the Daily):\n  ${wrong.slice(0, 8).join("\n  ")}`);
  // The check catches what it is for: a correct answer off by the last digit.
  const nearly = { ...simMath, hypot: (x, y) => Math.sqrt(x * x + y * y) };
  assert.ok(checkMathPins(PINS, nearly).wrong.length > 100, "a hypot that is right to the last digit but one is caught");
});

test("the simulation's math: off the pins, 4.5 million seeded results give their recorded digests (every bit of a double at random, each function's working span, the simulation's ranges), without the engine's", async () => {
  const { digests, results, wrong } = await withoutEngineMath(() => checkHeldSweep(simMath));
  assert.equal(digests, 18);
  assert.equal(results, 4500000);
  assert.deepEqual(wrong, [], `not the recorded results (a method in qb/js/sim/math.js changed: that redraws the Daily): ${wrong.join(", ")}`);
  // The digest catches what it is for: one result in 250,000 off by its last digit.
  let calls = 0;
  const once = (x, y) => (++calls === 123457 ? simMath.hypot(x, y) * (1 + Number.EPSILON) : simMath.hypot(x, y));
  assert.notEqual(sweepDigest(once, "hypot", "sim", HELD.seed, HELD.n), HELD.digests.hypot.sim);
});

test("the simulation's math: every special value the language names (NaN, zeros of both signs, infinities, subnormals, huge arguments, atan2's quadrants and axes, hypot at overflow and underflow, exp and log at their limits)", async () => {
  const { checked, wrong } = await withoutEngineMath(() => checkSpecialValues(simMath));
  assert.equal(checked, 128);
  assert.deepEqual(wrong, []);
});

test("the simulation's math: a first snap is drawn, keyed, played and graded with the engine's functions taken away, and is the shipped one", async () => {
  const [dateKey] = shippedDates();
  const book = "reid";
  const file = JSON.parse(fs.readFileSync(path.join(ROOT, "qb", "data", "first-snaps", `${dateKey}.json`), "utf8"));
  await withoutEngineMath(() => {
    const first = drawFirst(dateKey, book);
    assert.deepStrictEqual(first, unpack(file.books[book]), `${dateKey} ${book}: the shipped first snap`);
    const sc = first.scenarios[0];
    const game = createGame("daily", KNOBS, { dateKey, playbook: book, prebuilt: first });
    assert.ok(snapSetup(game, sc).noPickOnRightRead);
    const s = simAnswer(game, sc, sc.analysis.reads[0], 12);
    assert.ok(s.result && s.throwInfo, "the answer got out");
    assert.ok(Number.isFinite(gradeSnap(s).play), "and was graded");
  });
});

// Math's members that every engine computes exactly: whole-number and sign
// operations, the correctly rounded square root, and constants.
const EXACT = ["abs", "ceil", "floor", "round", "trunc", "sign", "max", "min", "sqrt", "imul", "clz32", "fround", "PI", "E", "LN2", "LN10", "LOG2E", "LOG10E", "SQRT2", "SQRT1_2"];
// Math used for anything else: a named member that isn't exact, Math[...],
// or Math itself handed on (`const { sin } = Math`, `const M = Math`).
const ENGINE_MATH = new RegExp(`\\bMath\\b(?!\\.(${EXACT.join("|")})\\b)`);
// The power operator (the language leaves its rounding to the engine too).
const POWER = /\*\*/;
function offenders(files, read) {
  const out = [];
  for (const f of files) {
    read(f).split("\n").forEach((line, i) => {
      if (ENGINE_MATH.test(line) || POWER.test(line)) out.push(`${f}:${i + 1}: ${line.trim()}`);
    });
  }
  return out;
}

test("the simulation's math: nothing in qb/js/sim uses the engine's approximated functions or the power operator", () => {
  // The check catches what it is for, and lets the exact ones by.
  const samples = {
    "a.js": "const d = Math.hypot(dx, dy);",
    "b.js": "const { sin, cos } = Math;",
    "c.js": "const M = Math;",
    "d.js": "const v = Math.pow(x, 0.5);",
    "e.js": 'const e = Math["exp"](x);',
    "f.js": "const r = x ** 0.5;",
    "g.js": "v **= 2;",
    "h.js": "const t = Math.tan(a) + Math.log2(b);",
    "i.js": "// uses Math.atan2 for the angle",
    "ok1.js": "const d = Math.sqrt(dx * dx + dy * dy);",
    "ok2.js": "const m = Math.max(a, Math.PI, Math.abs(b)) * Math.round(c);",
    "ok3.js": "const y = a * b * c; // twice: a * * b",
    "ok4.js": "const h = Math.imul(h ^ k, 16777619) + Math.floor(x) + Math.sign(y);",
  };
  const caught = offenders(Object.keys(samples), (f) => samples[f]).map((l) => l.split(":")[0]);
  assert.deepEqual(caught, ["a.js", "b.js", "c.js", "d.js", "e.js", "f.js", "g.js", "h.js", "i.js"]);

  const files = fs.readdirSync(SIM_DIR).filter((f) => f.endsWith(".js")).sort();
  assert.ok(files.includes("math.js") && files.includes("engine.js") && files.length > 20);
  const bad = offenders(files, (f) => fs.readFileSync(path.join(SIM_DIR, f), "utf8"));
  assert.equal(
    bad.length,
    0,
    `the engine's math in the simulation (use qb/js/sim/math.js's hypot, atan2, sin, cos, log, exp; write a power as a product or a square root; a comment counts, so say it another way):\n  ${bad.join("\n  ")}`
  );
});
