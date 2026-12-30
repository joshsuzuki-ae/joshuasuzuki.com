"use strict";

// How fingers hold the ball (qb/gfx/players/hands.js and grip.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
let H, rigs, head, G, Sk;

test.before(async () => {
  const pack = await load("gfx/players/pack.js");
  [H, G, Sk] = await Promise.all(["gfx/players/hands.js", "gfx/players/grip.js", "gfx/anim/skeleton.js"].map(load));
  const b = fs.readFileSync(path.join(qb, "gfx/players/assets/players.bin"));
  const src = await pack.readPack(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  head = src.head;
  rigs = Object.entries(src.head.grips || {}).map(([name, G]) => [name, H.handRig(G)]);
  assert.ok(rigs.length);
});

const unit = (v) => { const l = Math.hypot(...v); return v.map((x) => x / l); };
const each = (f) => { for (const [name, rig] of rigs) for (const kind of Object.keys(rig.surf)) f(rig, kind, `${name} ${kind}`); };
// The small ball as the left hand meets it from inside the head.
const small = (rig) => { const k = rig.size; return { c: [-1.5 * k, 9.9 * k, 6.3 * k], n: unit([0.67, 0.74, 0]), L: 16.5 * k, hold: 1 }; };
const full = (rig) => { const k = rig.size; return { c: [0, 9.6 * k, 8 * k], n: unit([0.15, 0.98, 0.12]), L: 30 * k, hold: 1 }; };
const pose = (h) => { H.writeHand(h, new Float32Array(H.FINGER_TEXELS * 4), 0); return h.J; };

test("the thumb opens away from the forefinger on the small ball", () => each((rig, kind, what) => {
  const h = H.createHand(rig, 0, kind), b = small(rig);
  H.stepHand(h, [0.5, 0], b, 1 / 30, true);
  assert.ok(h.on > 0.9, what);
  assert.ok(h.p[0] > 25, `${what}: thumb swung ${h.p[0].toFixed(0)}`);
  const J = pose(h);
  const web = Math.hypot(J[9] - J[21], J[10] - J[22], J[11] - J[23]);
  assert.ok(web > 4 * rig.size, `${what}: ${web.toFixed(1)} cm between thumb and forefinger`);
}));

test("fingers keep their order and spacing and touch the ball", () => each((rig, kind, what) => {
  for (const b of [small(rig), full(rig)]) {
    const h = H.createHand(rig, 1, kind);
    H.stepHand(h, [0, 0], b, 1 / 30, true);
    const J = pose(h);
    H.placeBall(b.c.map((v, i) => v + h.off[i]), b.n, b.L);
    for (let i = 1; i <= 4; i++) {
      const o = 3 + i * 3;
      if (i > 1) assert.ok(h.p[o - 3] - h.p[o] > 4, `${what}: fingers ${i - 1} and ${i} crowd`);
      const j = i * 12 + 6, at = [0, 1, 2].map((c) => J[j + c] + (J[j + 3 + c] - J[j + c]) * 0.6);
      const gap = H.ballGap(...at) - h.S.rad[i * 3 + 2];
      assert.ok(gap > -1 && gap < 1.5, `${what}: finger ${i} is ${gap.toFixed(2)} cm off the ball`);
    }
  }
}));

test("no joint jumps when the ball turns in the hand or leaves it", () => each((rig, kind, what) => {
  const h = H.createHand(rig, 1, kind), b = full(rig);
  H.stepHand(h, [0.3, 0], b, 1 / 30, true);
  let prev = Array.from(h.p);
  for (let f = 0; f < 60; f++) {
    const now = f < 10 ? b : f < 25 ? { ...b, n: unit([-0.6, 0.3, 0.74]) } : null;
    H.stepHand(h, [0.3, 0], now, 1 / 30, false);
    for (let j = 0; j < prev.length; j++) assert.ok(Math.abs(h.p[j] - prev[j]) < 12, `${what}: joint ${j} jumped at frame ${f}`);
    prev = Array.from(h.p);
  }
  assert.equal(h.on, 0);
}));

test("two hands on the small ball both hold it", () => each((rig, kind, what) => {
  // Recorded from the quarterback's own view.
  const at = [[-0.2224, 1.7712, 0.6843], [-0.3923, 1.7496, 0.7137]];
  const turn = [[-0.37, -0.1454, -0.7038, 0.5887], [-0.695, 0.3355, 0.3108, 0.5547]];
  const pair = H.createPair(rig, [kind, kind]), out = new Float32Array(H.FINGER_TEXELS * 4);
  const b = { c: [-0.3041, 1.8428, 0.7553], n: [0.331, 0.6446, 0.6891], L: 0.18, hold: [1, 1] };
  for (let f = 0; f < 5; f++) H.stepPair(pair, at, turn, [[0.5, 0], [0.5, 0]], b, 1 / 30, f === 0, out, 0);
  assert.ok(out.every(Number.isFinite));
  for (const h of pair.hands) {
    assert.ok(h.on > 0.5 && h.both > 0.5, what);
    assert.ok(Math.hypot(...h.off) < 6 * rig.size, `${what}: hand moved ${Math.hypot(...h.off).toFixed(1)} cm`);
  }
}));

// How deep the deepest finger joint of a posed hand lies in the ball.
function sunk(h, b) {
  const J = pose(h);
  H.placeBall(b.c.map((v, i) => v + h.off[i]), b.n, b.L);
  let deep = 0;
  for (let i = 1; i <= 4; i++) for (let k = 1; k <= 3; k++) {
    const j = i * 12 + k * 3;
    deep = Math.max(deep, h.S.rad[i * 3 + k - 1] - H.ballGap(J[j], J[j + 1], J[j + 2]));
  }
  return deep;
}

test("a grip taken while the ball settles ends up as good as a fresh one", () => each((rig, kind, what) => {
  const k = rig.size, mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  // A shotgun snap arriving from beyond the fingertips, turning and shrinking.
  for (const [x, frames] of [[-6, 12], [0, 12], [-3, 16]]) {
    const at = (f) => {
      const e = 1 - (1 - Math.min(1, f / frames)) ** 3;
      return { c: mix([x, 23, 5.5], [-0.4, 10.4, 6.7], e).map((v) => v * k), n: unit(mix([-0.55, 0.81, -0.2], [-0.3, 0.95, 0.13], e)), L: (17.9 - 1.5 * e) * k, hold: 1, eyes: true };
    };
    const h = H.createHand(rig, 1, kind), fresh = H.createHand(rig, 1, kind);
    let prev = Array.from(h.p);
    for (let f = 0; f <= 42; f++) {
      H.stepHand(h, [0.5, 0], at(f), 1 / 60, false);
      for (let j = 0; j < prev.length; j++) assert.ok(Math.abs(h.p[j] - prev[j]) < 6, `${what}: joint ${j} jumped at frame ${f}`);
      prev = Array.from(h.p);
    }
    H.stepHand(fresh, [0.5, 0], at(42), 1 / 60, true);
    assert.ok(h.on > 0.99, what);
    const was = sunk(fresh, at(42)), now = sunk(h, at(42));
    assert.ok(now < was + 0.5 * k, `${what}: a finger lies ${now.toFixed(1)} cm in the ball, ${was.toFixed(1)} cm when fitted afresh`);
    for (let j = 0; j < prev.length; j++) assert.ok(Math.abs(h.p[j] - fresh.p[j]) < 15, `${what}: joint ${j} is ${h.p[j].toFixed(0)}, ${fresh.p[j].toFixed(0)} when fitted afresh`);
  }
}));

test("a finger trapped in the ball is freed, seen from outside too", () => each((rig, kind, what) => {
  const h = H.createHand(rig, 1, kind), b = { ...full(rig), eyes: false };
  H.stepHand(h, [0, 0], b, 1 / 60, true);
  const was = sunk(h, b);
  // Curl the middle finger right through the ball.
  h.want[10] = 75; h.want[11] = 75; h.stale = true;
  for (let f = 0; f < 30; f++) H.stepHand(h, [0, 0], b, 1 / 60, false);
  const now = sunk(h, b);
  assert.ok(now < was + rig.size, `${what}: a finger lies ${now.toFixed(1)} cm in the ball`);
}));

test("the center holds the ball before the snap and lets go when it leaves", () => {
  const sk = Sk.createSkeleton(Sk.restFrom(head.bones)), pose = Sk.newPose(sk), frame = { x: 0, y: 0, face: 0, k: 1 };
  const wrist = Sk.P(Sk.fkOf(sk, pose, Sk.makeFK()), sk.sides[1].hand);
  const name = Object.keys(head.grips)[0], vec = (v) => ({ toArray: () => v, y: v[1] });
  const make = (id) => {
    const g = G.gripsOf(head, [`${name}/hand_l`, `${name}/hand_r`]), k = g.pair.rig.size;
    const c = Sk.toWorld(frame, H.fromHand(g.pair.rig, 1, [0, 10 * k, 8 * k]).map((v, i) => v + wrist[i]));
    const mesh = { visible: true, parent: { visible: true, userData: { stage: "set" } }, position: vec(c), quaternion: vec([0, 0, 0, 1]), scale: { y: 0.3 * k } };
    const man = { id, sk, pose, frame, grip: { on: 0 }, intent: { hands: {}, stance: "three", kind: "three" } };
    const step = () => { G.noteGrip(g, man, 1 / 60, false, true); G.stepGrip(g, mesh, new Float32Array(H.FINGER_TEXELS * 4), 0, new Float32Array(6)); return g.pair.hands[1].on; };
    return { g, man, mesh, step };
  };
  const C = make("o_C");
  assert.ok(C.step() > 0.9, "the center's hand closes on the set ball");
  assert.ok(G.holds(C.g));
  C.mesh.parent.userData.stage = "snap"; C.man.intent = { hands: {}, stance: "", kind: "block" };
  C.step();
  assert.ok(C.step() < 0.5, "and opens as the snap leaves");
  for (let f = 0; f < 20; f++) C.step();
  assert.equal(C.step(), 0);
  assert.ok(!G.holds(C.g), "the ball no longer matters to him");
  assert.equal(make("o_LG").step(), 0, "nobody else takes the set ball");
});
