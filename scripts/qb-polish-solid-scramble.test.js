// A quarterback on the move among solid bodies (qb/js/sim/solid-scramble.js).
import test from "node:test";
import assert from "node:assert/strict";
import { createSnap, command, step, DT } from "../qb/js/sim/engine.js";
import { FREE, freeReady } from "../qb/js/sim/free-scramble.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { FIELD_WIDTH } from "../qb/js/sim/field.js";
import { copySnap } from "../qb/js/sim/oracle-replay.js";
import { SCRAMBLE_RULES, openLane } from "../qb/js/sim/solid-scramble.js";

const FP = { protectionCalls: true, scramble: true, fullCall: true, freeScramble: true, screenRules: true, playerEyes: false };
const PLAYS = [["gunDoubles", "dagger"], ["gunTrips", "verts"], ["ucDoubles", "drive"], ["gunDoubles", "smash"]];
const COVERS = ["cover3", "cover1", "cover2", "cover4"];
const apart = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const speed = (p) => Math.hypot(p.vx, p.vy);
const live = (s) => s.phase === "live" && !s.tackle;

function snap(i, extra = {}, wait = 0.2) {
  const [formation, concept] = PLAYS[i % PLAYS.length];
  const s = createSnap({ seed: 5200 + i * 53, knobs: KNOBS, los: 30, ballX: FIELD_WIDTH / 2, dir: i % 2 ? -1 : 1, down: 1, togo: 10, formation, concept, kill: concept, coverage: COVERS[i % COVERS.length], auto: true, motion: null, ...FP, ...extra });
  command(s, { type: "snap" });
  assert.equal(s.phase, "live");
  while (live(s) && s.t < (wait === null ? 0.6 : s.drop.setTime + wait)) step(s);
  return s;
}
const move = (s, x, y) => command(s, { type: "move", x, y, manual: true });

// Plays it out, noting the nearest he came to a teammate and how long he
// stood still while steered.
function playOut(s, each = () => {}, most = 600) {
  const o = { near: 9, still: 0, hit: null };
  let still = 0;
  const from = s.t;
  for (let i = 0; i < most && s.phase !== "dead"; i++) {
    if (live(s)) each(s);
    step(s);
    if (!live(s)) {
      if (s.tackle && o.hit === null) o.hit = apart(s.qb, s.byId[s.tackle.by]);
      continue;
    }
    for (const p of s.offense) if (p !== s.qb && !(s.mesh && p.id === s.mesh.rb)) o.near = Math.min(o.near, apart(p, s.qb));
    still = s.t - from > 0.6 && speed(s.qb) < 1 ? still + 1 / 60 : 0;
    o.still = Math.max(o.still, still);
  }
  return o;
}

test("steered into his own center he meets a body and slides off it", () => {
  let bumps = 0;
  for (let i = 0; i < 4; i++) {
    const s = snap(i);
    const c = s.byId.o_C;
    for (const d of s.defense) if (!d.rush) d.down = 99;
    let past = false;
    const o = playOut(s, () => {
      past ||= c.y < s.qb.y + 0.2;
      if (past) move(s, 0, 1);
      else move(s, c.x - s.qb.x, c.y - s.qb.y);
    }, 240);
    assert.ok(o.near > 0.5, `came within ${o.near}`);
    assert.ok(o.still < 0.5, `stood still ${o.still} s`);
    bumps += s.bumps.filter((b) => b.a === s.qb.id).length;
  }
  assert.ok(bumps > 0);
});

test("an assisted run picks its lane between the bodies and is tackled in reach", () => {
  let tackles = 0;
  for (let i = 0; i < 6; i++) {
    const s = snap(i);
    assert.ok(command(s, { type: "run" }));
    const o = playOut(s);
    assert.ok(s.qbBody && s.qbBody.since > 0);
    assert.ok(s.carryLanes.some((l) => l.id === s.qb.id));
    assert.ok(o.near > 0.5, `came within ${o.near}`);
    if (o.hit !== null) {
      tackles++;
      assert.ok(o.hit < 2, `tackled from ${o.hit}`);
    }
  }
  assert.ok(tackles >= 4);
});

test("a defender who misses him goes by and costs him speed", () => {
  const s = snap(0);
  for (const d of s.defense) d.down = 99;
  move(s, 1, 0.6);
  for (let i = 0; i < 150 && s.qb.y < s.los + 3; i++) step(s);
  move(s, 0, 1);
  for (let i = 0; i < 40; i++) step(s);
  const d = s.defense.find((p) => p.pos === "LB");
  Object.assign(d, { x: s.qb.x + 0.1, y: s.qb.y + 1.1, vx: 0, vy: -3, down: 0.8 });
  s.misses.push({ id: d.id, carrier: s.qb.id, t0: s.t, t1: s.t + 0.8, kind: "juke" });
  const was = speed(s.qb);
  let near = 9;
  let slow = was;
  for (let i = 0; i < 30; i++) {
    step(s);
    near = Math.min(near, apart(d, s.qb));
    slow = Math.min(slow, speed(s.qb));
  }
  assert.ok(near > 0.5, `came within ${near}`);
  assert.ok(d.y < s.qb.y, "went by him");
  assert.ok(slow < was * 0.95, `${was} to ${slow}`);
});

test("two pursuers trailing him make room for each other", () => {
  const s = snap(1);
  for (const d of s.defense) d.down = 99;
  move(s, 1, 0.6);
  for (let i = 0; i < 150 && s.qb.y < s.los + 12; i++) step(s);
  move(s, 0, 1);
  const [a, b] = s.defense.filter((p) => p.pos === "LB");
  for (const [k, d] of [a, b].entries()) Object.assign(d, { x: s.qb.x + k * 0.8, y: s.qb.y - 7, vx: 0, vy: 7, down: 0 });
  for (let i = 0; i < 30; i++) step(s);
  assert.ok(apart(a, b) > 1.05, `${apart(a, b)} apart`);
});

test("a keep and a run copied midway play out the same", () => {
  const k = snap(0, { formation: "gunDoubles", concept: "zoneRead", kill: "zoneRead" }, null);
  assert.ok(command(k, { type: "keep" }));
  for (let i = 0; i < 50 && live(k); i++) step(k);
  const r = snap(2);
  command(r, { type: "run" });
  for (let i = 0; i < 40 && live(r); i++) step(r);
  for (const s of [k, r]) {
    const c = copySnap(s, s.setup);
    playOut(s);
    playOut(c);
    assert.deepEqual([c.result.kind, c.result.yards], [s.result.kind, s.result.yards]);
  }
});

test("switched off, it leaves the snap alone", () => {
  SCRAMBLE_RULES.on = false;
  try {
    const s = snap(0);
    command(s, { type: "run" });
    playOut(s);
    assert.equal(s.qbBody, undefined);
  } finally {
    SCRAMBLE_RULES.on = true;
  }
});

test("taking the drop up again past a teammate, he turns back smoothly", () => {
  let n = 0;
  for (const [formation, concept, x, y] of [["gunDoubles", "stick", 1, 0], ["gunDoubles", "slantFlat", 1, 0], ["ucDoubles", "stick", 1, 0], ["ucDoubles", "smash", 1, 0], ["ucDoubles", "verts", 1, 0]]) {
    const s = createSnap({ seed: 42, knobs: KNOBS, los: 50, ballX: FIELD_WIDTH / 2, dir: 1, down: 1, togo: 10, formation, concept, kill: "smash", coverage: "cover3", auto: true, scramble: true, freeScramble: true });
    command(s, { type: "snap" });
    for (const d of s.defense) d.down = 99;
    s.rushers = [];
    s.hitchN = 1e9;
    while (live(s) && !freeReady(s)) step(s);
    command(s, { type: "move", x, y, manual: true, pace: 1 });
    for (let i = 0; i < 15; i++) step(s);
    move(s, 0, 0);
    let most = 0;
    for (let i = 0; i < 150 && live(s); i++) {
      const { vx, vy } = s.qb;
      step(s);
      if (i === 0 && !s.free.ride) break;
      most = Math.max(most, Math.hypot(s.qb.vx - vx, s.qb.vy - vy));
      for (const p of s.offense) if (p !== s.qb) assert.ok(apart(p, s.qb) > 0.5, `${concept} came within ${apart(p, s.qb)} of ${p.id}`);
      if (!s.free.ride || !s.free.ride.lag) break;
    }
    if (s.free.firstBroke === undefined) continue;
    n++;
    assert.ok(most <= FREE.regainPlant * DT + 1e-6, `${concept} changed ${most} yd/s in a tick`);
    for (let i = 0; i < 180 && s.free.ride; i++) step(s);
    step(s);
    assert.ok(!s.qb.solid.fixed, "the solver has him again");
  }
  assert.ok(n >= 3, `${n} drops resumed`);
});

test("a defender long down beside his way is no missed tackle", () => {
  const s = snap(0);
  for (const d of s.defense) d.down = 99;
  move(s, 1, 0.6);
  for (let i = 0; i < 150 && s.qb.y < s.los + 3; i++) step(s);
  move(s, 0, 1);
  for (let i = 0; i < 40; i++) step(s);
  const d = s.defense.find((p) => p.pos === "LB");
  Object.assign(d, { x: s.qb.x + 1.6, y: s.qb.y + 3, vx: 0, vy: 0 });
  for (let i = 0; i < 40; i++) {
    step(s);
    assert.equal(s.qbBody.beat.length, 0);
    assert.equal(s.qbBody.feel, null);
  }
  assert.ok(d.y < s.qb.y);
});

// Runs him at the nearest blocker holding a rusher. When that block was
// due to come loose and when the rusher came off it.
function intoBlock(i, id, pressed = false) {
  const s = snap(i);
  const r = id ? s.byId[id] : s.rushers.filter((d) => d.rush.phase === "engaged" && d.rush.blockerId).sort((a, b) => apart(a, s.qb) - apart(b, s.qb))[0];
  if (!r) return null;
  const b = s.byId[r.rush.blockerId];
  let due = null;
  for (let n = 0; n < 150 && live(s); n++) {
    move(s, b.x - s.qb.x, Math.max(0.5, b.y - s.qb.y));
    if (pressed) for (const go of [s.free?.go, s.free?.left]) if (go) go.ttc = 0.5;
    step(s);
    if (due === null && s.qbBody?.jar?.[r.id] !== undefined) due = s.qbBody.jar[r.id];
    if (r.rush.phase !== "engaged") return { id: r.id, due, off: s.t };
  }
  return { id: r.id, due, off: Infinity };
}

test("running up into one of his own blocks knocks the rusher loose", () => {
  let n = 0;
  let sooner = 0;
  for (let i = 0; i < 16 && n < 4; i++) {
    const hit = intoBlock(i);
    if (!hit || hit.due === null) continue;
    n++;
    assert.ok(hit.off <= hit.due + 0.1, `due ${hit.due}, off ${hit.off}`);
    assert.equal(intoBlock(i, hit.id, true).due, null, "escaping pressure leaves the block alone");
    SCRAMBLE_RULES.jar = false;
    try {
      const was = intoBlock(i, hit.id);
      assert.equal(was.due, null);
      if (was.off > hit.off + 0.05) sooner++;
    } finally {
      SCRAMBLE_RULES.jar = true;
    }
  }
  assert.ok(n >= 3, `${n} blocks knocked loose`);
  assert.ok(sooner >= n / 2, `${sooner} of ${n} sooner`);
});

test("having taken a lane to one side, he doesn't cross back for little", () => {
  // How far toward the other side his next pick goes, having gone `side`.
  const pick = (s, side, cost) => {
    const c = copySnap(s, s.setup);
    Object.assign(c.qbBody.lane, { side, sideAt: c.t, look: -9 });
    const was = SCRAMBLE_RULES.laneBack;
    SCRAMBLE_RULES.laneBack = cost;
    try {
      openLane(c);
    } finally {
      SCRAMBLE_RULES.laneBack = was;
    }
    return c.runLaneDx;
  };
  let held = 0;
  for (let i = 0; i < 16 && held < 4; i++) {
    const s = snap(i);
    assert.ok(command(s, { type: "run" }));
    for (let n = 0; n < 60 && live(s) && s.qb.y < s.los - 2; n++) {
      step(s);
      if (n % 15 !== 5 || s.qbBody?.lane?.kind !== "up") continue;
      const free = pick(s, 1, 0);
      if (Math.abs(free) < 1) continue;
      const side = free > 0 ? -1 : 1;
      const kept = pick(s, side, SCRAMBLE_RULES.laneBack);
      assert.ok((kept - free) * side >= 0, `${free} to ${kept}`);
      if (kept !== free) held++;
    }
  }
  assert.ok(held >= 2, `${held} picks held`);
});
