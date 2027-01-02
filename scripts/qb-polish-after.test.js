// What teammates do after a catch (qb/js/sim/after-catch.js).
import test from "node:test";
import assert from "node:assert/strict";
import { command, step, autoThrowType, earliestRelease } from "../qb/js/sim/engine.js";
import { freshSnap } from "../qb/js/sim/oracle.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { FIELD_WIDTH } from "../qb/js/sim/field.js";

const CONCEPTS = ["verts", "dagger", "stick", "mesh", "slantFlat", "bubbleScreen"];
const COVERS = ["cover3", "cover1", "cover2", "cover4"];
const setup = (i) => {
  const concept = CONCEPTS[i % CONCEPTS.length];
  return { seed: 700 + i * 17, knobs: KNOBS, los: 30, ballX: FIELD_WIDTH / 2, dir: i % 2 ? -1 : 1, down: 1, togo: 10, formation: "gunDoubles", concept, kill: concept, coverage: COVERS[i % COVERS.length], auto: true, motion: null };
};
const speed = (p) => Math.hypot(p.vx, p.vy);
const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function toCatch(i, pick = (s) => s.byId[s.reads[i % Math.min(3, s.reads.length)].id]) {
  const s = freshSnap(setup(i));
  const r = pick(s);
  if (!r) return null;
  let thrown = false;
  for (let n = 0; n < 900 && s.phase !== "dead" && s.phase !== "yac"; n++) {
    if (!thrown && s.phase === "live" && s.t >= Math.max(earliestRelease(s), s.drop.setTime)) thrown = command(s, { type: "throw", id: r.id, throwType: autoThrowType(s, r) });
    step(s);
  }
  return s.phase === "yac" && s.catchKind === "complete" && !s.struggle ? s : null;
}

// A caught checkdown under four verticals, with the defense sent far away
// so the carry lasts.
function staged(i = 0) {
  for (let j = i; j < i + 120; j += CONCEPTS.length) {
    const s = toCatch(j, (q) => q.byRole.rb);
    if (!s) continue;
    const c = s.byId[s.carrier];
    s.defense.forEach((d, n) => Object.assign(d, { x: 3 + n * 4.5, y: c.y - 28, vx: 0, vy: 0, blockedUntil: 0, down: 0 }));
    return { s, c };
  }
  throw new Error("no catch");
}
const run = (s, secs) => {
  const end = s.t + secs;
  while (s.t < end - 1e-6 && s.phase === "yac" && !s.struggle) step(s);
};
const facing = (p, c) => (Math.cos(p.facing) * (c.x - p.x) + Math.sin(p.facing) * (c.y - p.y)) / gap(p, c);

test("nobody coasts at one speed after the catch", () => {
  let seen = 0;
  for (let i = 0; i < 24; i++) {
    const s = toCatch(i);
    if (!s) continue;
    seen++;
    const was = new Map();
    for (let n = 0; n < 900 && s.phase === "yac" && !s.struggle; n++) {
      step(s);
      if (s.struggle || s.phase !== "yac") break;
      for (const p of s.offense) {
        if (p.id === s.carrier || p.screenBlock) continue;
        const w = was.get(p) || { vx: NaN, vy: NaN, n: 0 };
        w.n = speed(p) > 0.5 && p.vx === w.vx && p.vy === w.vy && p.escortT !== s.t ? w.n + 1 : 0;
        assert.ok(w.n < 30, `${s.concept}: ${p.id} coasts at ${speed(p).toFixed(1)} yd/s`);
        was.set(p, { vx: p.vx, vy: p.vy, n: w.n });
      }
    }
  }
  assert.ok(seen > 8, `${seen} catches`);
});

test("the quarterback and idle linemen pull up and face the play", () => {
  const { s, c } = staged();
  const idle = s.offense.filter((p) => p === s.qb || p.pos === "OL");
  for (const p of idle) Object.assign(p, { vx: 0, vy: -2.5 });
  const y0 = idle.map((p) => p.y);
  run(s, 1.5);
  idle.forEach((p, k) => {
    assert.ok(speed(p) < 0.3, `${p.id} still moves at ${speed(p).toFixed(2)}`);
    assert.ok(y0[k] - p.y < 1.5, `${p.id} drifted ${(y0[k] - p.y).toFixed(1)} yd`);
    assert.ok(facing(p, c) > 0.9, `${p.id} faces the play`);
  });
});

test("a deep receiver pulls up soon after the catch and turns to the play", () => {
  const { s, c } = staged();
  const r = s.receivers.find((p) => p !== c && p.route.run);
  for (const o of s.receivers) if (o !== c && o !== r) Object.assign(o, { x: 50, y: c.y - 20 + s.receivers.indexOf(o) * 2, vx: 0, vy: 0 });
  Object.assign(c, { x: 14, vx: 0, vy: 4 });
  Object.assign(r, { x: 40, y: c.y + 8, vx: 0, vy: 7.5, facing: Math.PI / 2 });
  const y0 = r.y;
  run(s, 1.5);
  assert.ok(speed(r) < 4, `eased to ${speed(r).toFixed(1)} yd/s`);
  run(s, 1);
  assert.ok(r.y - y0 < 10, `ran on ${(r.y - y0).toFixed(1)} yd`);
  assert.ok(r.vx < -1, "heads toward the play");
  assert.ok(facing(r, c) > 0.5, "faces the play");
});

test("a receiver standing near the carrier goes to work", () => {
  const { s, c } = staged();
  const r = s.receivers.find((p) => p !== c && p.route.run);
  Object.assign(c, { x: 20, vx: 0, vy: 4 });
  Object.assign(r, { x: 28, y: c.y + 1, vx: 0, vy: 0 });
  run(s, 1.2);
  assert.ok(speed(r) > 3, `moving at ${speed(r).toFixed(1)} yd/s`);
  assert.ok(r.vy > 1, "upfield with him");
});
