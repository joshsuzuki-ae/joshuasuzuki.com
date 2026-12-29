import assert from "node:assert/strict";
import test from "node:test";
import { STEP, SOFTEN, angleBetween, arcAt, createAngleTrack, createFollow, createFrameClock, createInterpolator, followTo, spring, createSteadyEye } from "../qb/js/gameday/interpolate.js";
import { easePose } from "../qb/js/gameday/rigs.js";
import { createScaler, createWatch } from "../qb/js/gameday/policy.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { createGame, startSnap, nextScenario } from "../qb/js/sim/game.js";
import { command, step } from "../qb/js/sim/engine.js";

const close = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} is not ${b}`);
// The biggest change in per-frame movement along a path.
const kick = (xs) => Math.max(...xs.slice(2).map((x, i) => Math.abs(x - 2 * xs[i + 1] + xs[i])));

function toy(vy = 6) {
  const p = { id: "a", x: 10, y: 20, vx: 0, vy, facing: 1 };
  const s = { t: 0, phase: "live", offense: [p], defense: [], ball: { state: "held", x: 10, y: 20, z: 1 } };
  const tick = () => {
    s.t += STEP;
    p.x += p.vx * STEP;
    p.y += p.vy * STEP;
    s.ball.y = p.y;
  };
  return { s, p, tick };
}

test("a steadily running player moves evenly at any frame rate, in both modes", () => {
  for (const mode of ["ahead", "between"]) {
    const { s, tick } = toy();
    const it = createInterpolator({ mode });
    let clock = 0;
    let last = null;
    for (let i = 0; i < 200; i++) {
      clock += 1 / 144;
      while (s.t + STEP <= clock) tick();
      const f = it.sample(s, clock - s.t);
      const y = it.get("a").y;
      if (i > 6) {
        close(y - last, 6 / 144);
        close(y, 20 + 6 * f.t);
      }
      last = y;
    }
  }
});

test("sudden stops and hops are absorbed and settle back; teleports cut", () => {
  const { s, p, tick } = toy(8);
  const it = createInterpolator();
  const plain = createInterpolator({ soften: false });
  const a = [];
  const b = [];
  for (let i = 0; i < 90; i++) {
    if (i === 10) p.vy = 0;
    if (i === 40) p.y += 0.5;
    tick();
    a.push(it.sample(s, 0.004).players[0].y);
    b.push(plain.sample(s, 0.004).players[0].y);
    assert.ok(Math.abs(a[i] - b[i]) <= SOFTEN.hop + 0.01);
  }
  assert.ok(kick(a.slice(0, 30)) < kick(b.slice(0, 30)) * 0.6);
  assert.ok(kick(a.slice(30)) < kick(b.slice(30)) * 0.3);
  close(a[89], b[89], 0.01);
  p.x += 10;
  tick();
  close(it.sample(s, 0).players[0].x, 20);
  assert.equal(it.sample(toy().s, 0).cut, true);
});

test("a tape is drawn between its two recorded steps", () => {
  const { s } = toy();
  const frames = [0, 1, 2].map((i) => Float32Array.from([10, 20 + i * 0.1, i ? -3.1 : 3.1, 0, 6, 0, -1, 5, 30 + i, 2, 1, 1]));
  const f = createInterpolator().sampleTape(s, frames, { step: 0, fraction: 0.5 });
  close(f.players[0].y, 20.05, 1e-4);
  assert.ok(Math.abs(Math.abs(f.players[0].facing) - Math.PI) < 1e-3, "facing takes the short way");
  close(f.ball.y, 30.5);
  close(f.t, 1.5 * STEP);
  assert.equal(createInterpolator().sampleTape(s, [new Float32Array(3)], { step: 0, fraction: 0 }), null);
});

test("sampling a real play leaves the simulation alone and follows its ball", () => {
  const run = (watch) => {
    const game = createGame("daily", KNOBS, { dateKey: "2026-12-10", playbook: "mccarthy" });
    const s = startSnap(game, nextScenario(game));
    const a = createInterpolator();
    const b = createInterpolator({ mode: "between" });
    command(s, { type: "set" });
    for (let i = 0; i < 900 && s.phase === "presnap"; i++) {
      command(s, { type: "hut" });
      step(s);
    }
    let flown = 0;
    for (let i = 0; i < 900 && s.phase !== "dead"; i++) {
      if (s.phase === "live" && s.t > 1.6 && !s.throwQueue) command(s, { type: "throw", id: s.reads[0].id });
      step(s);
      if (!watch) continue;
      for (const it of [a, b]) {
        const f = it.sample(s, STEP / 2);
        for (const p of f.players) assert.ok(Math.hypot(p.x - p.player.x, p.y - p.player.y) < 1.5);
      }
      if (s.phase === "air") {
        const at = {};
        assert.ok(arcAt(s.ball, s.t, at));
        close(at.x, s.ball.x);
        close(at.y, s.ball.y);
        flown++;
      }
    }
    return { flown, end: [...s.offense, ...s.defense].map((p) => [p.x, p.y]), result: JSON.stringify(s.result) };
  };
  const x = run(true);
  const y = run(false);
  assert.ok(x.flown > 0);
  assert.deepEqual([x.end, x.result], [y.end, y.result]);
});

test("angles sweep between steps and followers start gently", () => {
  const tr = createAngleTrack();
  const key = {};
  tr.sample(key, 1, 0, 0);
  close(tr.sample(key, 1 + STEP, 0.2, STEP / 2), 0.1);
  close(angleBetween(3, -3), 2 * Math.PI - 6);
  const one = { x: 0, v: 0 };
  const many = { x: 0, v: 0 };
  spring(one, 1, 10, 0.1);
  for (let i = 0; i < 10; i++) spring(many, 1, 10, 0.01);
  close(one.x, many.x);
  const f = createFollow();
  for (let i = 0; i < 60; i++) followTo(f, 100, 20, STEP, 5);
  assert.ok(Math.abs(f.out.v - 5) < 0.25);

  const eye = createSteadyEye();
  eye.place(0, 0, STEP, false);
  const first = eye.place(0.1, 0.1, STEP, true)[1];
  assert.ok(first > 0 && first < 0.02);
  const back = eye.place(0.1, 0.1, STEP, false)[1];
  assert.ok(back > first && back < 0.1);
  for (let i = 0; i < 20; i++) eye.place(0.1, 0.1, STEP, false);
  assert.deepEqual(eye.place(0.1, 0.1, STEP, false), [0.1, 0.1]);

  const cam = { x: 0, y: 0, z: 10, lx: 0, ly: 20, lz: 0, fov: 40 };
  const goal = { ...cam, x: 1, lx: 1 };
  const xs = [0, 0];
  for (let i = 0; i < 90; i++) xs.push(easePose(cam, goal, STEP, false).x);
  assert.ok(kick(xs) < (1 - Math.exp(-3.4 * STEP)) / 5, "the camera gathers speed");
  assert.ok(xs[40] > 0.85);
  cam.y = 50;
  easePose(cam, { ...goal, y: 50 }, STEP, false);
  close(cam.y, 50);
});

test("the frame clock evens out noisy stamps and keeps real time", () => {
  const exact = createFrameClock();
  for (let i = 0; i < 100; i++) assert.equal(exact.next(1000 / 60), 1000 / 60);
  const c = createFrameClock();
  let seed = 7;
  const noise = () => (((seed = (seed * 16807) % 2147483647) / 2147483647) - 0.5) * 3;
  let was = 0;
  let total = 0;
  let out = 0;
  const err = [[], []];
  for (let i = 0; i < 600; i++) {
    const n = noise();
    const gap = 1000 / 60 + n - was;
    was = n;
    const got = c.next(gap);
    total += gap;
    out += got;
    if (i > 60) {
      err[0].push(Math.abs(gap - 1000 / 60));
      err[1].push(Math.abs(got - 1000 / 60));
    }
  }
  const sum = (l) => l.reduce((a, b) => a + b, 0);
  assert.ok(sum(err[1]) < sum(err[0]) / 3);
  close(out, total, 9);
  out += c.next(80);
  close(out, total + 80);
});

test("quality doesn't climb back on the cheap frames between plays", () => {
  const count = (aware) => {
    const sc = createScaler();
    let level = 0;
    let changes = 0;
    for (let t = 0; t < 120000; ) {
      const live = t % 16000 > 10000;
      const dt = live && level < 2 ? 30 : 16.7;
      t += dt;
      const next = sc.push(dt, t, 16.7, aware ? live : null);
      if (next !== level) changes++;
      level = next;
    }
    return changes;
  };
  assert.ok(count(true) < count(false) / 2);

  const sc = createScaler({ start: 1 });
  let t = 0;
  for (; t < 12000; t += 16.7) assert.equal(sc.push(16.7, t, 16.7, true), 1, "no step up in the middle of a play");
  assert.equal(sc.push(16.7, t, 16.7, false), 0);

  const w = createWatch();
  for (t = 0; t < 30000; t += 16) assert.equal(w.push(16, 1, { canRaise: true, live: false }), "hold");
  for (t = 0; t < 10000; t += 16) assert.equal(w.push(16, 1, { canRaise: true, live: true }), "hold");
  assert.equal(w.push(16, 1, { canRaise: true, live: false }), "raise");
});
