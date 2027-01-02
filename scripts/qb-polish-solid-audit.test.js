// Holds after the throw on RPOs and shovels, and the tackle on bubbles (qb/js/sim/line-late.js, line-engine.js).
import test from "node:test";
import assert from "node:assert/strict";
import { createSnap, command, step, autoThrowType } from "../qb/js/sim/engine.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { FIELD_WIDTH } from "../qb/js/sim/field.js";
import { LATE } from "../qb/js/sim/line-late.js";
import { LINE_SOLID } from "../qb/js/sim/line-engine.js";

const snap = (concept, formation, coverage, seed, more = {}) => {
  const s = createSnap({ seed, knobs: KNOBS, los: 35, ballX: FIELD_WIDTH / 2, dir: seed % 2 ? -1 : 1, down: 2, togo: 8, formation, concept, kill: concept, coverage, auto: true, motion: null, ...more });
  command(s, { type: "snap" });
  assert.equal(s.phase, "live");
  return s;
};
function play(s, id, at, until = () => false) {
  let thrown = false;
  for (let k = 0; k < 1500 && s.phase !== "dead" && !until(s); k++) {
    if (!thrown && s.phase === "live" && s.t >= at) thrown = !!command(s, { type: "throw", id, throwType: autoThrowType(s, s.byId[id]) });
    step(s);
  }
  return s;
}
function withSet(o, key, v, fn) {
  const was = o[key];
  o[key] = v;
  try {
    return fn();
  } finally {
    o[key] = was;
  }
}

// Pick-ups after the throw, and how many were of a man the same lineman had held.
function picks() {
  let all = 0, again = 0;
  for (let i = 0; i < 16; i++) {
    const s = snap(["rpoStick", "rpo"][i % 2], ["gunTrips", "gunDoubles", "gunTrey"][i % 3], ["cover3", "cover1", "cover4", "cover2"][i % 4], 300 + i * 13);
    play(s, s.reads[i % s.reads.length].id, s.drop.mesh - 0.15);
    s.blocks.forEach((b, n) => {
      if (b.late !== "pick") return;
      all++;
      if (s.blocks.slice(0, n).some((a) => a.by === b.by && a.on === b.on)) again++;
    });
  }
  return { all, again };
}

test("on an RPO a lineman doesn't take up the man he has just let go", () => {
  const was = withSet(LATE, "once", false, picks);
  assert.ok(was.again > 0, "without the rule some pairs meet again");
  assert.equal(picks().again, 0);
});

// What is left of a hold whose man goes down after the catch.
function downed() {
  for (let i = 0; i < 12; i++) {
    const s = snap("shovel", "gunTrey", "cover3", 410 + i * 7, { runCredibility: 0.9 });
    play(s, s.rpoRun.flip, 0.8, (s) => s.phase === "yac");
    if (s.phase !== "yac" || s.struggle || s.tackle) continue;
    const f = s.rpoRun.front.foes.find((f) => s.byId[f.id].rush.phase === "engaged" && s.byId[f.id].rush.keepTo > s.t);
    if (!f) continue;
    const d = s.byId[f.id];
    d.rush.keepTo = s.t + 2;
    d.down = 1;
    for (let k = 0; k < 6; k++) step(s);
    return { open: s.blocks.filter((b) => b.on === d.id && b.t1 === null).length, phase: d.rush.phase, engaged: !!s.byId[f.by].block.engaged };
  }
  assert.fail("no pair held at the catch");
}

test("a hold ends when its man goes down after the catch", () => {
  assert.ok(withSet(LINE_SOLID, "on", false, downed).open > 0);
  assert.deepEqual(downed(), { open: 0, phase: "free", engaged: false });
});

// Bumps between a lineman and the waiting screen man early on a bubble.
function bumped() {
  let n = 0;
  for (let i = 0; i < 8; i++) {
    const s = snap("bubbleScreen", "gunDoubles", ["cover3", "cover1", "cover4", "cover2"][i % 4], 520 + i * 11);
    const man = s.screen.targetId;
    while (s.phase === "live" && s.t < 1) step(s);
    n += s.bumps.filter((b) => (b.a === man || b.b === man) && s.byId[b.a === man ? b.b : b.a].pos === "OL").length;
  }
  return n;
}

test("on a bubble the tackle steps round the waiting screen man", () => {
  assert.ok(withSet(LINE_SOLID, "round", false, bumped) > 0, "without the rule he runs into him");
  assert.equal(bumped(), 0);
});
