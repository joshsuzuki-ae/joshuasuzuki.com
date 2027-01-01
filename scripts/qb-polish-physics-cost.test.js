import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { analyzeSnap, freshSnap } from "../qb/js/sim/oracle.js";
import { step, command, autoThrowType, readSnapshot, routeReady } from "../qb/js/sim/engine.js";
import { markStudied } from "../qb/js/sim/unseen.js";
import { createRng, copyRng, rngStands } from "../qb/js/sim/rng.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { REPLAY, replayed, copySnap, sharedStart, snapPrint, samePrint, scanOnly, BEFORE_SNAP, BEFORE_SNAP_MAN } from "../qb/js/sim/oracle-replay.js";

// The answer key's shortcuts (qb/js/sim/oracle-replay.js) give the same keys
// as playing every snap from the start.

const SIM = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "qb", "js", "sim");
const FP = { protectionCalls: true, scramble: true, fullCall: true, freeScramble: true, screenRules: true, playerEyes: false };
const setup = (concept, formation, coverage, more = {}) => ({ seed: 41, knobs: KNOBS, los: 35, ballX: 26.6, dir: 1, down: 2, togo: 7, formation, concept, kill: concept, coverage, auto: true, motion: null, ...more });
const CASES = [
  setup("smash", "gunDoubles", "cover3"),
  setup("verts", "gunTrips", "cover1Blitz", { seed: 7, ...FP }),
  setup("rpoSlants", "gunTrips", "cover1", { seed: 12 }),
  setup("rbScreen", "gunTrey", "cover4", { seed: 9, ...FP }),
  setup("slantFlat", "gunTrips", "cover2", { seed: 5, auto: false }),
];

function withReplay(on, fn) {
  const was = { ...REPLAY };
  Object.assign(REPLAY, { shared: on, sacks: on, unseen: on, windup: 2 });
  try {
    return fn();
  } finally {
    Object.assign(REPLAY, was);
  }
}

// Plays a snap out, throwing to its first read at `at` (never when null).
function playOut(s, at) {
  const rd = s.reads[0];
  let thrown = false;
  for (let i = 0; i < 1500 && s.phase !== "dead"; i++) {
    if (rd && at !== null && !thrown && s.phase === "live" && s.t >= at) {
      command(s, { type: "throw", id: rd.id, throwType: autoThrowType(s, s.byId[rd.id]) });
      thrown = true;
    }
    step(s);
  }
  return s;
}

const sources = () => fs.readdirSync(SIM).filter((f) => f.endsWith(".js") && f !== "oracle-replay.js").map((f) => [f, fs.readFileSync(path.join(SIM, f), "utf8").replace(/\/\/.*$/gm, "")]);

test("answer keys are identical with and without the shortcuts", () => {
  const before = { ...replayed };
  for (const c of CASES) {
    const fast = withReplay(true, () => analyzeSnap(c, { variants: 3 }));
    const plain = withReplay(false, () => analyzeSnap(c, { variants: 3 }));
    assert.deepStrictEqual(fast, plain, c.concept);
  }
  assert.ok(replayed.copies > before.copies, "throws started from a shared snap");
  assert.ok(replayed.sacks > before.sacks, "a repeated sack run was skipped");
  assert.ok(replayed.windups > before.windups, "throws shared the windup");
});

test("a copied stream of dice goes on as the first does", () => {
  const a = createRng("cost");
  a.next();
  const b = copyRng(a);
  assert.equal(rngStands(a), rngStands(b));
  assert.equal(a.next(), b.next());
  assert.equal(copyRng({ next() {} }), null);
});

test("a copied snap plays out as the snap it was copied from", () => {
  for (const c of CASES) {
    const s = freshSnap(c, { throwSeed: 3 });
    for (let i = 0; i < 40; i++) step(s);
    const d = copySnap(s, s.setup, new Set([KNOBS]));
    assert.ok(d, c.concept);
    assert.equal(d.byId[d.qb.id], d.qb);
    assert.notEqual(d.qb, s.qb);
    assert.ok(samePrint(snapPrint(s), snapPrint(d)));
    const at = Math.max(1, s.beats[0]);
    playOut(s, at);
    playOut(d, at);
    assert.deepStrictEqual(d.result, s.result, c.concept);
    assert.ok(samePrint(snapPrint(s), snapPrint(d)), c.concept);
  }
  const odd = freshSnap(CASES[0]);
  odd.odd = () => 1;
  assert.equal(copySnap(odd), null);
});

test("the shared stretch stops before the throw's dice are read", () => {
  for (const c of [CASES[1], CASES[2]]) {
    const take = sharedStart((throwSeed) => freshSnap(c, { throwSeed }));
    assert.ok(take, c.concept);
    for (const at of [20, 0.4, 1.2]) {
      const acts = (q) => q.t >= at;
      for (const seed of [2, 3]) {
        const [s, i] = take(acts, seed);
        const plain = freshSnap(c, { throwSeed: seed });
        for (let k = 0; k < i; k++) step(plain);
        assert.ok(samePrint(snapPrint(s), snapPrint(plain)), `${c.concept} at ${at}`);
        assert.deepStrictEqual(playOut(s, null).result, playOut(plain, null).result);
      }
    }
  }
});

test("what the time before the snap leaves behind is not read after it", () => {
  for (const c of CASES) {
    for (const at of [null, 1.5]) {
      const s = freshSnap(c, {}, 12, true);
      const read = [];
      const guard = (o, k) => {
        let v = o[k];
        Object.defineProperty(o, k, { enumerable: k in o, configurable: true, get: () => (read.push(k), v), set: (x) => (v = x) });
      };
      for (const k of BEFORE_SNAP) {
        if (k !== "events") guard(s, k);
      }
      s.events = new Proxy(s.events, { get: (a, k) => (k !== "push" && k !== "length" && typeof k === "string" && read.push("events"), a[k]) });
      for (const p of [...s.offense, ...s.defense]) for (const k of BEFORE_SNAP_MAN) guard(p, k);
      guard(s.setup, "playClock");
      playOut(s, at);
      assert.deepStrictEqual([...new Set(read)], [], `${c.concept}: take these out of BEFORE_SNAP in oracle-replay.js`);
    }
  }
});

test("the engine never reads p.kin back, so answer keys may skip it", () => {
  for (const [f, src] of sources()) {
    const read = src.match(/\.kin\??\.\w+\b(?!\s*=[^=])/);
    assert.equal(read, null, `${f} reads p.kin: turn REPLAY.unseen off in oracle-replay.js`);
  }
  for (const c of CASES) {
    const d = freshSnap(c, { throwSeed: 2 });
    const e = freshSnap(c, { throwSeed: 2 });
    for (const p of [...d.offense, ...d.defense]) if (p.kin) p.kin = null;
    const at = Math.max(1, d.beats[0]);
    playOut(d, at);
    playOut(e, at);
    for (const p of [...e.offense, ...e.defense]) if (p.kin) p.kin = null;
    assert.ok(samePrint(snapPrint(d), snapPrint(e)), c.concept);
  }
});

test("a man's trail entries never change, so copies may share them", () => {
  for (const c of CASES) {
    const s = freshSnap(c);
    for (let i = 0; i < 30; i++) step(s);
    for (const p of [...s.offense, ...s.defense]) p.trail.forEach(Object.freeze);
    playOut(s, Math.max(1, s.beats[0]));
  }
});

test("the shared windup stops before the throw's dice are read", () => {
  let shared = 0;
  for (const c of CASES) {
    const take = sharedStart((throwSeed) => freshSnap(c, { throwSeed }));
    assert.ok(take, c.concept);
    const probe = freshSnap(c);
    for (const [n, at] of [probe.beats[0], 0.2, probe.lastBeat + 0.6].entries()) {
      const id = probe.reads[n % probe.reads.length].id;
      const acts = (q) => q.t >= at - 0.3;
      const act = (q) => {
        if (!c.auto && q.t >= at - 0.3 && q.t < at) command(q, { type: "look", id });
        if (q.phase !== "live" || q.t < at) return undefined;
        const kind = autoThrowType(q, q.byId[id]);
        command(q, { type: "throw", id, throwType: kind });
        return kind;
      };
      for (const seed of [2, 3]) {
        if (seed === 3 && n) continue;
        const [s, i, pressed] = take(acts, seed, act);
        const plain = freshSnap(c, { throwSeed: seed });
        let was;
        for (let k = 0; k < i; k++) {
          if (was === undefined) was = act(plain);
          step(plain);
        }
        assert.equal(pressed, was, `${c.concept} at ${at}`);
        assert.ok(samePrint(snapPrint(s), snapPrint(plain)), `${c.concept} at ${at}`);
        if (pressed !== undefined) shared++;
        for (const q of [s, plain]) {
          let done = pressed !== undefined;
          for (let k = i; k < 1500 && q.phase !== "dead"; k++) {
            if (!done) done = act(q) !== undefined;
            step(q);
          }
        }
        assert.deepStrictEqual(s.result, plain.result, `${c.concept} at ${at}`);
      }
    }
  }
  assert.ok(shared > 0, "a shared snap had its throw pressed");
});

test("only the grade reads the picture kept with a throw, so answer keys may skip it", () => {
  for (const [f, src] of sources()) {
    if (f === "grading.js") continue;
    assert.equal(src.match(/\.readSnapshot|\{[^}]*\breadSnapshot\b[^}]*\}\s*=/), null, `${f} reads throwInfo.readSnapshot: keep it in engine.js throwTo`);
  }
  const s = freshSnap(CASES[0], { throwSeed: 2 });
  playOut(s, Math.max(1, s.beats[0]));
  assert.ok(Array.isArray(s.throwInfo.readSnapshot), "a played snap keeps it");
});

test("a studied throw ends as the played one does", () => {
  const run = (c, seed, until) => {
    const s = freshSnap(c, { throwSeed: seed });
    if (until !== null) markStudied(s, until);
    const at = Math.max(1, s.beats[0]);
    let thrown = false;
    let steps = 0;
    let window;
    for (; steps < 1500 && s.phase !== "dead"; steps++) {
      if (!thrown && s.phase === "live" && s.t >= at) {
        const id = s.reads[0].id;
        command(s, { type: "throw", id, throwType: autoThrowType(s, s.byId[id]) });
        thrown = true;
      }
      const inAir = s.phase === "air";
      step(s);
      if (inAir && s.phase !== "air") window = [s.ball.aim, s.catchWindow];
    }
    if (until !== null && s.throwInfo) assert.equal(s.throwInfo.readSnapshot, null);
    return { steps, seen: [s.result, window, s.throwInfo && [s.throwInfo.t, s.throwInfo.type, s.throwInfo.dist]] };
  };
  let settled = null;
  for (const c of CASES) {
    for (const seed of [2, 5, 8]) {
      const fast = run(c, seed, 30);
      const plain = run(c, seed, null);
      assert.deepStrictEqual(fast.seen, plain.seen, `${c.concept} ${seed}`);
      if (fast.steps < plain.steps) settled = settled || { c, seed, plain };
    }
  }
  assert.ok(settled, "a struggle went straight to its end");
  // One that might outlast the study is played in full.
  assert.deepStrictEqual(run(settled.c, settled.seed, 0), settled.plain);
});

test("the scan's leaner picture agrees with the whole one", () => {
  for (const c of CASES) {
    const s = freshSnap(c, {}, 12, true);
    const only = scanOnly(s, routeReady);
    const reads = s.reads.map((rd) => rd.id);
    const pick = (x) => [x.id, x.open, x.depth];
    for (let k = 0; k < 240 && s.phase === "live"; k++) {
      step(s);
      if (k % 12) continue;
      const whole = readSnapshot(s).filter((x) => reads.includes(x.id) && routeReady(s.byId[x.id]));
      assert.deepStrictEqual(readSnapshot(s, only).map(pick), whole.map(pick), c.concept);
    }
    assert.deepStrictEqual(s.reads.map((rd) => rd.id), reads, "reads changed after the snap: see scanOnly in oracle-replay.js");
  }
});
