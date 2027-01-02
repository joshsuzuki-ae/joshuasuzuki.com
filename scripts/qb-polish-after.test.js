// What teammates and far chasers do after a catch, and a throw held through
// an under-center fake (qb/js/sim/after-catch.js).
import test from "node:test";
import assert from "node:assert/strict";
import { createSnap, command, step, autoThrowType, earliestRelease } from "../qb/js/sim/engine.js";
import { freshSnap } from "../qb/js/sim/oracle.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { FIELD_WIDTH } from "../qb/js/sim/field.js";
import { TRAIL, FAKE_HOLD } from "../qb/js/sim/after-catch.js";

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

test("chasers far behind with no chance ease off, the nearest do not", () => {
  const { s, c } = staged();
  Object.assign(c, { x: 26, y: 50, vx: 0, vy: 6 });
  for (const o of s.offense) if (o !== c) Object.assign(o, { x: 2 + s.offense.indexOf(o) * 1.5, y: 5, vx: 0, vy: 0 });
  s.defense.forEach((d, n) => Object.assign(d, n < 4 ? { x: 14 + n * 8, y: 75 } : { x: 8 + n * 4, y: 32 }));
  run(s, 1.8);
  const eased = s.defense.filter((d) => d.chase.eased);
  assert.ok(eased.length >= 4, `${eased.length} eased off`);
  for (const d of s.defense.slice(0, 4)) assert.ok(!d.chase.eased, `${d.id} in front keeps chasing`);
  for (const d of eased) assert.ok(d.chase.jog <= d.attrs.speed * (TRAIL.small + TRAIL.vary) + 1e-9);
  const paces = eased.map(speed).sort((a, b) => a - b);
  assert.ok(paces[paces.length >> 1] < 5.6, `eased chasers at ${paces[paces.length >> 1].toFixed(1)} yd/s`);
});

function fake(extra = {}, idealT = 2.6) {
  const s = createSnap({ seed: 7, knobs: { ...KNOBS, rushTime: 50 }, los: 35, ballX: FIELD_WIDTH / 2, dir: 1, down: 1, togo: 10, formation: "iPro", concept: "paBoot", kill: "paBoot", coverage: "cover3", auto: true, playerEyes: true, ...extra });
  command(s, { type: "snap" });
  s.analysis = { reads: s.reads.map((r) => ({ id: r.id, idealT, value: 1, grade: "C" })), bestId: s.reads[0].id, sackT: null };
  return s;
}
const until = (s, t) => { while (s.phase === "live" && s.t < t - 1e-9) step(s); };
function press(s, t) {
  until(s, t);
  const at = s.t;
  assert.ok(command(s, { type: "throw", id: s.reads[0].id, throwType: "bullet" }));
  const held = !!(s.throwQueue && s.throwQueue.fakeHold);
  while (s.phase === "live" && s.throwQueue && !s.struggle) step(s);
  return { at, held, rel: s.throwInfo && s.throwInfo.t, press: s.throwInfo && s.throwInfo.commandT };
}

test("a throw pressed with his back turned in a fake waits for him to come round", () => {
  const a = press(fake(), 1.2);
  assert.ok(a.held);
  assert.equal(a.press, a.at, "the grade still reads the press");
  assert.ok(a.rel - a.at > 0.3 && a.rel - a.at <= FAKE_HOLD.most, `held ${(a.rel - a.at).toFixed(2)} s`);
  assert.ok(!press(fake({ playerEyes: false }), 1.2).held, "not without the player's own eyes");
  assert.ok(!press(fake({ formation: "gunDoubles" }), 1.0).held, "not from the gun");
  const none = fake();
  none.analysis = null;
  assert.ok(!press(none, 1.2).held, "not without a key");
});

test("the hold never touches an on-time press or outlasts a closing rusher", () => {
  assert.ok(!press(fake({}, 1.5), 1.2).held, "inside the read's lead");
  const b = press(fake({}, 1.7), 1.2);
  assert.ok(b.held && b.rel <= 1.7 + 0.15 + 1e-6);
  const s = fake();
  until(s, 1.2);
  command(s, { type: "throw", id: s.reads[0].id, throwType: "bullet" });
  assert.ok(s.throwQueue.fakeHold);
  for (let i = 0; i < 12; i++) step(s);
  const r = s.rushers[0];
  Object.assign(r, { x: s.qb.x + 1, y: s.qb.y + 0.5 });
  r.rush.phase = "free";
  step(s);
  assert.ok(s.throwInfo, "the ball is out");
});

test("a rusher who reaches him during the hold gets no sack", () => {
  const { room, soon } = FAKE_HOLD;
  const s = fake();
  until(s, 1.2);
  command(s, { type: "throw", id: s.reads[0].id, throwType: "bullet" });
  for (let i = 0; i < 12; i++) step(s);
  assert.ok(s.throwQueue.fakeHold);
  Object.assign(FAKE_HOLD, { room: 0, soon: 0 });
  try {
    const r = s.rushers[0];
    Object.assign(r, { x: s.qb.x + 0.3, y: s.qb.y + 0.3, vx: 0, vy: 0, down: 0 });
    Object.assign(r.rush, { phase: "free", blockerId: null, ridden: 0 });
    step(s);
    assert.ok(s.throwInfo && !s.struggle, "the ball is out");
  } finally {
    Object.assign(FAKE_HOLD, { room, soon });
  }
});
