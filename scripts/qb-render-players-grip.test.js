"use strict";

// How fingers hold the ball (qb/gfx/players/hands.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
let H, rigs;

test.before(async () => {
  const pack = await load("gfx/players/pack.js");
  H = await load("gfx/players/hands.js");
  const b = fs.readFileSync(path.join(qb, "gfx/players/assets/players.bin"));
  const src = await pack.readPack(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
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
