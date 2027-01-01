// Finds the Daily snaps some tests are pinned to, and writes them to
// test-pins.json. The Dailies are redrawn whenever the engine moves the
// answer keys, so a pin can stop qualifying; its test then fails at once and
// names this command. The searches run here, not in verify.
//
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/qb-sim/find-test-pins.mjs [name ...] [--jobs N] [--out file]
//
// With no names, every pin is searched again. Searches run side by side on
// `--jobs` threads (default: one a core) and find the same pins on any
// number. Each pin is written as soon as it is found. A pin that can't be
// found keeps its old value, the others are still written, and the exit
// code is 1.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createPool, isPoolWorker, serve } from "./pin-pool.mjs";
import { FIRST_PERSON, LOST_KEY_TASKS, lostKeys } from "./lost-keys.mjs";
import { createGame, snapSetup, replaceSnap } from "../../qb/js/sim/game.js";
import { KNOBS } from "../../qb/js/sim/knobs.js";
import { analyzeSnap } from "../../qb/js/sim/oracle.js";
import { createSnap, command, step, readyToSnap, autoThrowType } from "../../qb/js/sim/engine.js";
import { gradeSnap } from "../../qb/js/sim/grading.js";
import { keyHasAnswer } from "../../qb/js/sim/key-answer.js";

const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), "test-pins.json");
const DECEMBER = Array.from({ length: 31 }, (_, i) => `2026-12-${String(i + 1).padStart(2, "0")}`);
// The days after December, for a search December can't fill.
const LATER = Array.from({ length: 20 }, (_, i) => new Date(Date.UTC(2027, 0, 1 + i)).toISOString().slice(0, 10));
const daily = (book, dateKey) => createGame("daily", KNOBS, { dateKey, playbook: book, terminology: "book" });

// Set in the main thread before the searches start.
let pool = null;
let findLost = null;

// The first non-null result of task `name` over `args`, in their order.
async function firstOf(name, args, lane = name) {
  let got = null;
  await pool.inOrder(name, args, (v) => !!(got = v), { lane });
  return got;
}

// Work done a Daily at a time on the pool's threads.
const TASKS = {
  ...LOST_KEY_TASKS,
  finder: (name) => FINDERS[name](),
  // The kinds of count a McCarthy Daily's keyed snaps have.
  counts(dateKey) {
    const game = daily("mccarthy", dateKey);
    const kinds = [];
    game.scenarios.forEach((sc, i) => {
      if (!(sc.analysis && sc.analysis.bestId)) return;
      game.index = i;
      const s = createSnap(snapSetup(game, sc));
      kinds.push(s.silent ? "silent" : s.snapCount === 2 ? "two" : "one");
    });
    return kinds;
  },
  audible(dateKey) {
    const game = daily("johnson", dateKey);
    for (let i = 0; i < game.scenarios.length; i++) {
      const sc = game.scenarios[i];
      if (!sc.analysis || !sc.analysis.reads.length || sc.concept === "verts") continue;
      const old = sc.analysis.reads[0];
      const su = snapSetup(game, sc);
      const s = createSnap({ ...su, playClock: 20 });
      s.analysis = sc.analysis;
      command(s, { type: "set" });
      command(s, { type: "audible", concept: "verts" });
      const made = s.callsMade.map((c) => ({ ...c }));
      const an = analyzeSnap({ ...su, callsMade: made }, { variants: 8 });
      if (!an || an.reads.some((r) => r.id === old.id)) continue;
      s.calledKey = sc.analysis;
      s.analysis = an;
      s.keyCalls = made;
      s.keyUnderCalls = true;
      while (s.phase === "presnap" && s.playClock > 12) step(s);
      for (let k = 0; k < 600 && s.phase === "presnap" && !readyToSnap(s); k++) step(s);
      for (let h = 0; h < s.snapCount && s.phase === "presnap"; h++) {
        command(s, { type: "hut" });
        for (let k = 0; k < 9 && s.phase === "presnap"; k++) step(s);
      }
      if (s.phase === "presnap") command(s, { type: "snap" });
      let thrown = false;
      for (let k = 0; k < 2400 && s.phase !== "dead"; k++) {
        if (!thrown && s.phase === "live" && s.t >= old.idealT) thrown = command(s, { type: "throw", id: old.id, throwType: autoThrowType(s, s.byId[old.id]) });
        step(s);
      }
      if (!s.throwInfo || s.throwInfo.targetId !== old.id) continue;
      const g = gradeSnap(s);
      if (g.play === 0 && g.why === `The answer key studied no throw to ${s.byId[old.id].label}: the expected play.` && g.play <= g.ceiling) {
        return ["johnson", dateKey, i, "verts"];
      }
    }
    return null;
  },
  // The first snap of a Daily whose key under first person's options has a
  // best read that fails keyHasAnswer and whose replacement passes it.
  fails([book, dateKey]) {
    const d = daily(book, dateKey);
    const game = createGame("daily", KNOBS, { dateKey, playbook: book, terminology: "book", snapOptions: FIRST_PERSON, prebuilt: { scenarios: d.scenarios.map((x) => ({ ...x, analysis: null })), weather: d.weather } });
    for (let i = 0; i < game.scenarios.length; i++) {
      const key = analyzeSnap({ ...snapSetup(game, game.scenarios[i]), playerEyes: false }, { variants: 8 });
      if (keyHasAnswer(key) || !key || !key.bestId) continue;
      const rep = replaceSnap(game, i, FIRST_PERSON);
      if (rep && keyHasAnswer(rep.analysis) && game.scenarios.every((x, k) => k === i || x.concept !== rep.concept)) return [dateKey, book, i];
    }
    return null;
  },
};

// How many entries a pin that is a list needs.
const WANTS = { protectionCalls: 3, firstPersonKeyless: 2, failsUnderOptions: 2 };

// An async finder runs here and hands its work to the pool. A plain one
// runs whole on one of the pool's threads.
const FINDERS = {
  // scripts/qb-sim.test.js "answer keys with protectionCalls: a snap the center's calls can't answer…":
  // three snaps keyed under calls, from any books and any planned Dailies (lost-keys.mjs).
  async protectionCalls() {
    return findLost("protectionCalls", WANTS.protectionCalls);
  },
  // "…the grade and the card carry the key's calls…": a snap keyed under a different
  // Mike (not the center's), with no max protect, that the test's checks hold on.
  async differentMike() {
    return (await findLost("differentMike", 1))[0] || null;
  },
  // "first person's Daily: every snap has a key under its options…": two Dailies, as
  // [book, date], with a snap no call answers under first person's options.
  async firstPersonKeyless() {
    return (await findLost("firstPersonKeyless", WANTS.firstPersonKeyless)).map(([book, dateKey]) => [book, dateKey]);
  },
  // scripts/qb-snap-flow.test.js "parity: …": McCarthy December days that between them have a
  // keyed snap on one, one on two and a silent one.
  async parityDays() {
    const days = [];
    const kinds = new Set();
    await pool.inOrder("counts", DECEMBER, (found, i) => {
      const before = kinds.size;
      for (const k of found) kinds.add(k);
      if (kinds.size > before) days.push(DECEMBER[i]);
      return kinds.size >= 3;
    }, { ahead: Math.min(pool.size, 3) });
    return kinds.size < 3 ? null : days;
  },
  // scripts/qb-sim.test.js "after an audible, the man the key under it didn't study…":
  // a Johnson snap in December (or the 20 days after) whose old answer isn't studied after audibling to Four Verts,
  // and throwing to him at the old answer's moment grades 0 (studied no throw).
  async audibleUnstudied() {
    return firstOf("audible", [...DECEMBER, ...LATER]);
  },
  // scripts/qb-calls.test.js "a game with its own options: a Daily snap whose key under them fails…":
  // two snaps (from different playbooks where available) whose key under first person's options
  // has a best read that fails keyHasAnswer. December first, then the 20 days after it.
  async failsUnderOptions() {
    const books = ["mcvay", "johnson", "shanahan", "reid", "mccarthy"];
    const out = [];
    // The first two books in this order that have one.
    for (let k = 0; k < books.length && out.length < 2; ) {
      const now = books.slice(k, k + 2 - out.length);
      k += now.length;
      const got = await Promise.all(now.map((book) => firstOf("fails", DECEMBER.map((d) => [book, d]), `fails ${book}`)));
      out.push(...got.filter(Boolean));
    }
    if (out.length < 2) {
      const list = LATER.flatMap((d) => books.map((book) => [book, d]));
      await pool.inOrder("fails", list, (v) => {
        if (v) out.push(v);
        return out.length >= 2;
      });
    }
    return out;
  },
};

const isAsync = (f) => f.constructor.name === "AsyncFunction";
const readPins = (file) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {});

function writePins(file, pins) {
  const line = (v) => JSON.stringify(v ?? null).replace(/","/g, '", "');
  const body = Object.entries(pins).map(([k, v]) => `  "${k}": ${Array.isArray(v) && Array.isArray(v[0]) ? `[\n${v.map((x) => `    ${line(x)}`).join(",\n")}\n  ]` : line(v)}`);
  fs.writeFileSync(`${file}.${process.pid}`, `{\n${body.join(",\n")}\n}\n`);
  fs.renameSync(`${file}.${process.pid}`, file);
}

async function main(args) {
  const opt = (k) => {
    const i = args.indexOf(k);
    return i < 0 ? null : args.splice(i, 2)[1];
  };
  const jobs = Math.max(1, Number(opt("--jobs")) || os.availableParallelism());
  const out = path.resolve(opt("--out") || FILE);
  const names = args.length ? args : Object.keys(FINDERS);
  for (const name of names) if (!Object.hasOwn(FINDERS, name)) throw new Error(`no pin called ${name}: ${Object.keys(FINDERS).join(", ")}`);
  if (out !== FILE && !fs.existsSync(out)) writePins(out, readPins(FILE));

  pool = createPool(new URL(import.meta.url), jobs);
  findLost = lostKeys(pool, (m) => console.error(m));
  const t0 = Date.now();
  const missing = [];
  const save = (name, value) => {
    // Read again, in case another run wrote beside this one. New pins go in the finders' order.
    const pins = { ...readPins(out), [name]: value };
    const order = [...new Set([...Object.keys(readPins(FILE)), ...Object.keys(FINDERS), ...Object.keys(pins)])];
    writePins(out, Object.fromEntries(order.filter((k) => k in pins).map((k) => [k, pins[k]])));
  };
  await Promise.all(names.map(async (name) => {
    let found = null;
    try {
      found = await (isAsync(FINDERS[name]) ? FINDERS[name]() : pool.run("finder", name, name));
    } catch (e) {
      console.error(`${name} failed: ${e.message}`);
    }
    const took = `${((Date.now() - t0) / 1000).toFixed(0)} s`;
    const want = WANTS[name] || 0;
    if (found == null || (Array.isArray(found) && !found.length)) {
      missing.push(name);
      const old = readPins(out)[name];
      console.log(`${name}: none found, ${old === undefined ? "left out" : `kept ${JSON.stringify(old)}`} (${took})`);
      return;
    }
    if (want && found.length < want) missing.push(name);
    save(name, found);
    console.log(`${name}: ${JSON.stringify(found)}${want && found.length < want ? ` (only ${found.length} of ${want})` : ""} (${took})`);
  }));
  await pool.close();
  console.log(`wrote ${path.relative(process.cwd(), out)}`);
  if (missing.length) {
    console.error(`not filled: ${names.filter((n) => missing.includes(n)).join(", ")}`);
    process.exitCode = 1;
  }
}

if (isPoolWorker) serve(TASKS);
else await main(process.argv.slice(2));
