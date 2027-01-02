import test from "node:test";
import assert from "node:assert/strict";
import { analyzeSnap, freshSnap } from "../qb/js/sim/oracle.js";
import { step, command, autoThrowType, readSnapshot, routeReady } from "../qb/js/sim/engine.js";
import { askAtSnap, markUnwatched } from "../qb/js/sim/unseen.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { leadTrace, traceLead } from "../qb/js/sim/key-lead.js";
import { REPLAY, replayed, studySnap, newKey, sackSnap, sameSack, scanSnap, scanStep, scanDone, scannedSack, scanOnly, snapPrint, samePrint, BEFORE_SNAP, BEFORE_SNAP_MAN } from "../qb/js/sim/oracle-replay.js";

// The answer key's later shortcuts (qb/js/sim/oracle-replay.js): snaps it
// times the rush on are known before their bodies are planned, its scan
// counts as one of them, and studied throws start from moments of the scan.

const FP = { protectionCalls: true, scramble: true, fullCall: true, freeScramble: true, screenRules: true, playerEyes: false };
const setup = (concept, formation, coverage, more = {}) => ({ seed: 41, knobs: KNOBS, los: 35, ballX: 26.6, dir: 1, down: 2, togo: 7, formation, concept, kill: concept, coverage, auto: true, motion: null, ...more });
const CASES = [
  setup("smash", "gunDoubles", "cover3"),
  setup("verts", "gunTrips", "cover1Blitz", { seed: 7, ...FP }),
  setup("yankee", "iPro", "twoMan", { seed: 3 }),
  setup("rbScreen", "gunTrey", "cover4", { seed: 9, ...FP }),
  setup("rpoSlants", "gunTrips", "cover1", { seed: 12 }),
];

function without(fn) {
  const was = { ...REPLAY };
  Object.assign(REPLAY, { early: false, scanned: false, fromScan: false });
  try {
    return fn();
  } finally {
    Object.assign(REPLAY, was);
  }
}

const strip = (s) => {
  markUnwatched(s);
  for (const p of [...s.offense, ...s.defense]) if (p.kin) p.kin = null;
  return s;
};

test("answer keys are identical with and without these shortcuts", () => {
  const before = { ...replayed };
  for (const c of [CASES[0], setup("smash", "gunDoubles", "cover2", { motion: { type: "jet" } })]) {
    const fast = analyzeSnap(c, { variants: 2 });
    assert.deepStrictEqual(fast, without(() => analyzeSnap(c, { variants: 2 })), c.concept);
  }
  assert.ok(replayed.unplanned > before.unplanned, "a repeated snap was left unplanned");
  assert.ok(replayed.fromScan > before.fromScan, "throws started from the scan");
});

test("a snap already timed is not planned again, and the scan counts as timed", () => {
  const c = CASES[0];
  newKey();
  const scan = scanSnap(() => freshSnap(c, {}, 12, true));
  scannedSack(scan, 4, 2.5);
  const again = sackSnap(4, () => freshSnap(c, {}, 12, true));
  assert.equal(again.phase, "live");
  assert.equal(again.box, undefined, "left unplanned");
  assert.equal(sameSack(again, 4, () => assert.fail("played again")), 2.5);
  // Timed to another horizon, it is planned and played.
  const other = sackSnap(3, () => freshSnap(c, {}, 12, true));
  assert.ok(other.box);
  assert.equal(sameSack(other, 3, () => 1.5), 1.5);
  assert.ok(freshSnap(c, {}, 12, true).box, "a snap built outside the key is planned");
  newKey();
});

test("planning a snap's bodies doesn't depend on what the time before the snap leaves behind", () => {
  // (Planning copies the whole state, so the fields are changed rather than watched.)
  const other = (v) => (typeof v === "number" ? v + 3.25 : typeof v === "boolean" ? !v : v === undefined || v === null ? 7 : v);
  for (const c of [...CASES, setup("smash", "gunDoubles", "cover2", { motion: { type: "jet" } })]) {
    const plain = freshSnap(c, {}, null, true);
    let asked = false;
    askAtSnap((s) => {
      asked = true;
      for (const k of BEFORE_SNAP) if (k !== "events") s[k] = other(s[k]);
      s.events = [];
      for (const p of [...s.offense, ...s.defense]) for (const k of BEFORE_SNAP_MAN) p[k] = other(p[k]);
      s.setup.playClock += 3.25;
      return false;
    });
    let s;
    try {
      s = freshSnap(c, {}, null, true);
    } finally {
      askAtSnap(null);
    }
    assert.ok(asked && s.box, c.concept);
    assert.ok(samePrint(snapPrint(s), snapPrint(plain)), `${c.concept}: turn REPLAY.early off in oracle-replay.js or take the field read out of BEFORE_SNAP`);
  }
});

test("throws started from the scan are the snaps played from the start", () => {
  let used = 0;
  for (const c of CASES) {
    newKey();
    const scan = scanSnap(() => freshSnap(c, {}, 12, true), true, c, 12, freshSnap);
    assert.equal("throwSeed" in { ...scan.setup }, false);
    const only = scanOnly(scan, routeReady);
    const trace = leadTrace(scan);
    const end = scan.lastBeat + 0.9;
    for (let k = 0; scan.phase !== "dead" && scan.t < end; k++) {
      scanStep(scan);
      if (scan.phase === "dead" || scan.tackle) break;
      if (trace) traceLead(trace, scan);
      if (k % 6 === 0 && scan.t > 0.8) readSnapshot(scan, only, { glance: true });
    }
    scanDone(scan);
    const before = replayed.fromScan;
    for (const at of [scan.beats[0], 0.5, end + 0.3]) {
      const acts = (q) => q.phase === "live" && q.t >= at;
      const [s, i] = studySnap(c, 5, 12, 4, freshSnap, 1500, acts);
      const plain = strip(freshSnap(c, { throwSeed: 5 }, 12));
      for (let k = 0; k < i; k++) step(plain);
      assert.ok(samePrint(snapPrint(s), snapPrint(plain)), `${c.concept} at ${at}`);
      assert.equal(s.knobs, plain.knobs, "what builds share stays shared");
      if (at !== scan.beats[0]) continue;
      const id = scan.reads[0].id;
      for (const q of [s, plain]) {
        if (q.phase === "live") command(q, { type: "throw", id, throwType: autoThrowType(q, q.byId[id]) });
        for (let k = 0; k < 900 && q.phase !== "dead"; k++) step(q);
      }
      assert.deepStrictEqual(s.result, plain.result, `${c.concept} at ${at}`);
    }
    if (replayed.fromScan > before) used++;
    else assert.ok(c.concept === "rpoSlants", `${c.concept} did not start from its scan`);
  }
  assert.equal(used, CASES.length - 1);
  newKey();
});
