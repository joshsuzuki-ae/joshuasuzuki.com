// Bounce sounds under the new renderer land when its ball does.
import test from "node:test";
import assert from "node:assert/strict";
import { TOUCHED, bounces, missBounces, spikeBounces } from "../qb/fp/js/audio/bounces.js";
import { drawnBounces } from "../qb/fp/js/audio/bounces-drawn.js";
import { looseRun } from "../qb/gfx/football/loose.js";
import { seedOf } from "../qb/gfx/football/spiral.js";
import { runPlay, staged } from "./qb-audio/fp/test-kit.mjs";

const G = 10.73;

function miss(why, i) {
  const T = 0.5 + (i % 7) * 0.25;
  const from = { x: 26.5, y: 24 + i * 0.37 };
  const target = { x: 10 + ((i * 7) % 33), y: from.y + 6 + T * 14 };
  const z = 1.1 + (i % 5) * 0.3;
  const vz0 = (z - 2 + 0.5 * G * T * T) / T;
  const releaseT = 1.2 + i * 0.05;
  return { x: target.x, y: target.y, z, T, from, target, vz0, releaseT, missT: releaseT + T, why, duration: 1.15 };
}

// As gfx/anim/ball.js starts the fall.
function drawn(b, size) {
  const seed = seedOf(b.releaseT, b.from.x, b.from.y, b.target.x, b.target.y, b.T) ^ 0x51ed;
  const vel = [(b.target.x - b.from.x) / b.T, (b.target.y - b.from.y) / b.T, b.vz0 - G * b.T];
  return looseRun({ at: [b.x, b.y, b.z], vel, why: b.why, size, seed, g: G, hang: 0.9 });
}
function second(run) {
  let was = 1;
  for (let t = run.lands + 0.05; t < run.end; t += 1 / 120) {
    const v = run.at(t).vel[2];
    if (was < 0 && v >= 0) return t;
    was = v;
  }
  return null;
}

test("a knocked ball is heard landing when the new renderer draws it", () => {
  const late = [];
  for (const why of TOUCHED) {
    for (let i = 0; i < 12; i++) {
      const b = miss(why, i);
      const inside = i % 2 === 0;
      const run = drawn(b, inside ? 0.3875 : 0.31);
      const hits = drawnBounces(b, why, b.missT, inside);
      assert.ok(Math.abs(hits[0].t - run.lands) < 0.03, `${why} ${i}: heard ${hits[0].t}, drawn ${run.lands}`);
      assert.ok(hits.length >= 1 && hits.length <= 3);
      for (const h of hits) assert.ok([h.t, h.x, h.y, h.hard].every(Number.isFinite) && h.hard > 0 && h.hard <= 1);
      const two = second(run);
      if (two !== null && hits[1]) late.push(Math.abs(hits[1].t - two));
    }
  }
  late.sort((a, b) => a - b);
  assert.ok(late.length > 40);
  assert.ok(late[late.length >> 1] < 0.08, `second bounce off by ${late[late.length >> 1]} s`);
});

test("later bounces stop where the picture leaves the ball", () => {
  for (const why of TOUCHED) {
    for (let i = 0; i < 6; i++) {
      const b = miss(why, i);
      const hits = missBounces({}, b, why, b.missT, { next: true });
      assert.ok(hits.length >= 1);
      assert.ok(Math.abs(hits[0].note.falls - hits[0].t) < 0.01);
      assert.ok(hits.slice(1).every((h) => h.t <= b.duration));
    }
  }
});

test("the standard renderer and untouched misses keep their timing", () => {
  const b = miss("dropped", 3);
  assert.deepEqual(missBounces({}, b, "dropped", b.missT), bounces(b, "dropped", b.missT));
  const o = miss("overthrown", 3);
  assert.deepEqual(missBounces({}, o, "overthrown", o.missT, { next: true }), bounces(o, "overthrown", o.missT));
  const bare = { x: 1, y: 2 };
  assert.deepEqual(missBounces({}, bare, "tipped", 1, { next: true }), bounces(bare, "tipped", 1));
  assert.equal(spikeBounces({}).length, 2);
});

test("a drawn spike is heard once, as it is still up when play moves on", () => {
  const run = looseRun({ at: [26, 30, 0.2], vel: [0, 2.2, -9], why: "spike", size: 0.31, seed: 7, g: G });
  const two = second(run);
  assert.ok(two > 0.6);
  const hits = spikeBounces({}, {}, { next: true });
  assert.equal(hits.length, 1);
  assert.ok(!hits[0].minor && hits[0].delay === 0);
});

test("the log says how long a drawn ball fell", async (t) => {
  for (const next of [false, true]) {
    const { sound, app } = await staged(t, new Set(), { more: { nextRenderer: () => next } });
    const frames = runPlay(sound.stage.director, app.state, { kind: "incomplete", why: "contested", yards: 0 });
    for (let i = 0; i < 90; i++) sound.stage.director.tick({ s: app.state, frames, dt: 1 / 60, ready: true });
    const e = sound.log.find((l) => l.cue === "sfx.bounce");
    assert.ok(e);
    assert.equal(Number.isFinite(e.falls), next);
  }
});
