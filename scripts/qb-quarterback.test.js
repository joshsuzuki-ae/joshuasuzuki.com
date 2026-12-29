"use strict";

// How the quarterback is drawn from outside: his drop, the ball in his
// hands, what lies under him and teammates going round him.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qbDir = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qbDir, file)).href);

let loaded = null;
function world() {
  loaded ||= (async () => {
    const names = { E: "js/sim/engine.js", K: "js/sim/knobs.js", M: "js/gameday/motion.js", C: "js/gameday/captured.js", Rig: "js/gameday/rig.js", Steps: "js/gameday/player-steps.js", B: "js/gameday/ball.js", three: "js/gameday/vendor/three.module.min.js" };
    const w = Object.fromEntries(await Promise.all(Object.entries(names).map(async ([k, f]) => [k, await load(f)])));
    const b = fs.readFileSync(path.join(qbDir, "js/gameday/assets/mocap.bin"));
    w.lib = w.C.parseClips(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
    return w;
  })();
  return loaded;
}
const snapOf = (w, more = {}) => w.E.createSnap({ seed: 11, knobs: w.K.KNOBS, los: 35, ballX: 160 / 6, dir: 1, down: 1, togo: 10, formation: "ucDoubles", concept: "drive", kill: "verts", coverage: "cover3", auto: true, ...more });
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

// The quarterback alone through a snap, on the play's clock as the scene
// draws him.
function passer(w, state, { scale = 1.14, eyes } = {}) {
  const motion = w.M.createMotion();
  const cap = w.C.createCaptured(w.lib);
  const qb = state.qb;
  let now = 1;
  let first = true;
  const frame = (dt = 1 / 60, more = {}) => {
    now += 1 / 60;
    const ctx = { state, snap: first, eyes, playDt: dt, gentleTurns: true, ...more };
    first = false;
    const pose = motion.pose(qb, ctx, now);
    const J = cap.joints({ p: qb, pose, x: qb.x, y: qb.y }, ctx, now, scale);
    return { pose, J, made: cap.made(qb.id), ball: w.Rig.ballInHands(J, pose) };
  };
  for (let i = 0; i < 10; i++) frame();
  return { frame, qb };
}

const DROPS = [{}, { concept: "dagger", dir: -1 }, { formation: "aceTwins", concept: "teScreen" }, { formation: "iPro", concept: "yankee" }, { formation: "gunTrips", concept: "verts" }];

test("the drop's steps stay under level hips in every direction and at every pace", async () => {
  const { Steps, Rig } = await world();
  for (const sp of [1, 2.5, 4, 5.5, 8])
    for (let i = 0; i < 16; i++) {
      const way = (i / 16) * Math.PI * 2;
      const open = Steps.dropOpen(way);
      let air = 0;
      for (let n = 0; n < 40; n++) {
        const P = Steps.stepLegs(new Float32Array(66), "drop", n / 40, sp, way, { w: 1, h: 1 }, open);
        const at = `${sp} yd/s toward ${way.toFixed(2)}`;
        assert.ok(P[2] > 0.92 && P[2] < 0.97, `${at}: hips at ${P[2].toFixed(3)}`);
        const [a, b] = [8 * 3, 12 * 3];
        const split = Math.hypot(P[a] - P[b], P[a + 1] - P[b + 1]);
        assert.ok(split < 0.85, `${at}: feet ${split.toFixed(2)} apart`);
        if (Math.min(P[a + 2], P[b + 2]) > Rig.DIM.ankleZ + 0.02) air++;
      }
      assert.ok(air <= 6, `${air} of 40 moments with both feet up`);
    }
});

for (const scale of [1.14, 1.75]) {
  test(`at ${scale}x the quarterback drops with his feet under him and his hips level, on one gait`, async () => {
    const w = await world();
    for (const more of DROPS) {
      const state = snapOf(w, more);
      const P = passer(w, state, { scale });
      w.E.command(state, { type: "snap" });
      const gaits = new Set();
      let frames = 0;
      let air = 0;
      let lo = 9;
      let hi = 0;
      while (state.phase === "live" && state.t < state.drop.setTime + 0.3) {
        w.E.step(state);
        const { pose, J, made } = P.frame();
        if (pose.kind !== "pocket" || state.t < 0.4) continue;
        assert.ok(Math.hypot(J.pelvis[0] - P.qb.x, J.pelvis[1] - P.qb.y) / J.k < 0.1, "his hips wander off his spot");
        if (!made.startsWith("held:") || made === "held:fwd") continue;
        gaits.add(made);
        frames++;
        const z = J.pelvis[2] / J.k;
        [lo, hi] = [Math.min(lo, z), Math.max(hi, z)];
        const [a, b] = J.legs.map((L) => L.ankle);
        const what = `${state.drop.name} at ${state.t.toFixed(2)} s`;
        assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) / J.k < 1, `${what}: his feet split`);
        if (Math.min(a[2], b[2]) / J.k > 0.105) air++;
      }
      assert.ok(frames > 10, `${state.drop.name}: ${frames} frames dropping`);
      assert.equal(gaits.size, 1, `${state.drop.name}: ${[...gaits]}`);
      assert.ok(lo > 0.9 && hi - lo < 0.05, `${state.drop.name}: hips from ${lo.toFixed(2)} to ${hi.toFixed(2)}`);
      assert.ok(air <= frames * 0.12, `${state.drop.name}: both feet up on ${air} of ${frames} frames`);
    }
  });
}

test("a held frame holds the drop, and a replay sought into it finds him on his feet", async () => {
  const w = await world();
  const state = snapOf(w);
  const P = passer(w, state);
  w.E.command(state, { type: "snap" });
  for (let i = 0; i < 50; i++) {
    w.E.step(state);
    P.frame();
  }
  const held = P.frame(0);
  const keep = [held.J.pelvis, held.J.legs[0].ankle, held.J.arms[1].hand].map((v) => [...v]);
  for (let i = 0; i < 20; i++) {
    const { J } = P.frame(0);
    [J.pelvis, J.legs[0].ankle, J.arms[1].hand].forEach((v, n) => assert.ok(dist(v, keep[n]) < 1e-4, `joint ${n} drifts in a hold`));
  }
  for (let i = 0; i < 20; i++) w.E.step(state);
  const { J, pose } = P.frame(1 / 60, { snap: true, replay: true });
  assert.equal(pose.kind, "pocket");
  assert.ok(J.pelvis[2] / J.k > 0.9 && dist(J.legs[0].ankle, J.legs[1].ankle) / J.k < 1);
});

test("from outside the ball is held at his chest between his hands, and leaves his hand on the throw", async () => {
  const w = await world();
  for (const auto of [false, true]) {
    const state = snapOf(w, { auto, formation: "gunTrips", concept: "stick" });
    const P = passer(w, state, { scale: 1 });
    w.E.command(state, { type: "snap" });
    let last = null;
    let thrown = false;
    let seen = 0;
    let left = false;
    for (let i = 0; i < 200 && state.phase !== "dead"; i++) {
      if (!thrown && state.t >= 1.5) thrown = !!w.E.command(state, { type: "throw", id: state.reads[0].id, throwType: "bullet" });
      w.E.step(state);
      const f = P.frame();
      const { J, pose, ball } = f;
      const k = J.k;
      const hand = J.arms[1].hand.map((v, n) => v - J.pelvis[n]);
      if (pose.kind === "pocket" && state.t > 0.6) {
        seen++;
        const sh = (J.arms[0].sh[2] + J.arms[1].sh[2]) / 2;
        assert.ok((sh - ball[2]) / k > 0.02 && (sh - ball[2]) / k < 0.25, `the ball is ${((sh - ball[2]) / k).toFixed(2)} under his shoulders`);
        for (const A of J.arms) assert.ok(dist(A.hand, ball) / k < 0.14, "a hand is off the ball");
        assert.ok((J.arms[1].sh[2] - J.arms[1].elbow[2]) / k > 0.12, "his elbow sticks out");
      }
      if (last && (pose.kind === "throw" || pose.kind === "load")) assert.ok(dist(hand, last) / k < 0.6, "his hand jumps into the throw");
      if (pose.kind === "throw" && state.t - state.throwInfo.t > w.M.releaseLag(state.ball) + 0.01 && !left) {
        left = true;
        assert.ok(dist(ball, J.arms[1].hand) < 0.05 && J.arms[1].hand[2] > J.head[2] - 0.02, "the ball leaves from his raised hand");
      }
      last = hand;
    }
    assert.ok(seen > 30 && left, "he held it and threw it");
  }
});

test("from his own eyes the quarterback keeps his own carry", async () => {
  const w = await world();
  const state = snapOf(w);
  const P = passer(w, state, { scale: 1, eyes: state.qb.id });
  w.E.command(state, { type: "snap" });
  for (let i = 0; i < 60; i++) {
    w.E.step(state);
    assert.equal(P.frame().pose.carries, undefined);
  }
});

test("an oversized ball is drawn a little smaller in the quarterback's hands and grows once thrown", async () => {
  const w = await world();
  assert.ok(w.B.heldShare(1.7 * 1.14) < 0.72 && w.B.heldShare(1.7 * 1.14) * 1.7 > 1);
  assert.equal(w.B.heldShare(1), 0.72, "a ball that is not oversized keeps its size");
  assert.equal(w.B.heldShare(1.9, true), 0.72, "a runner's ball keeps its size");
  const state = snapOf(w, { auto: false });
  const ball = w.B.createBall((o) => new w.three.MeshStandardMaterial(o));
  const mesh = ball.group.children[0];
  const cam = new w.three.PerspectiveCamera(40, 1.6, 0.1, 900);
  cam.position.set(26, 15, 14);
  const scale = 1.7 * 1.14;
  const held = () => [state.qb.x + 0.2, state.qb.y + 0.2, 1.6];
  const draw = () => ball.update(state, held(), scale, cam, 1.2, 0, 0, state.ball.state === "air" ? [held()[0], held()[1], 2.1] : null, { qbHeld: true });
  w.E.command(state, { type: "snap" });
  for (let i = 0; i < 90; i++) {
    w.E.step(state);
    draw();
  }
  const small = mesh.scale.x;
  assert.ok(Math.abs(small - 0.31 * scale * w.B.heldShare(scale)) < 1e-6, `held at ${small}`);
  assert.ok(w.E.command(state, { type: "throw", id: state.reads[0].id, throwType: "lob" }));
  let prev = small;
  while (state.ball.state !== "carried" && state.phase !== "dead") {
    w.E.step(state);
    if (state.ball.state !== "air" && state.ball.state !== "held") break;
    draw();
    assert.ok(mesh.scale.x >= prev - 1e-9 && mesh.scale.x / prev < 1.07, `it grows from ${prev} to ${mesh.scale.x} in a frame`);
    prev = mesh.scale.x;
  }
  assert.ok(Math.abs(prev - 0.31 * scale) < 1e-6, "in flight it is full size");
});

test("the ring and shadow lie under the drawn body", async () => {
  const w = await world();
  assert.deepEqual(w.Rig.underBody({ pelvis: [3, 4, 1] }, 2, 2), [3, 4]);
  assert.deepEqual(w.Rig.underBody(null, 2, 5), [2, 5]);
  // The scene puts both there for the quarterback seen from outside.
  const src = fs.readFileSync(path.join(qbDir, "js/gameday/scene.js"), "utf8");
  assert.match(src, /const qbBody = frame\.eyes === undefined/);
  assert.match(src, /const x = it === qbBody \? under\[0\] : it\.x;/);
  assert.match(src, /art\.ring\(rx, ry, 1\.35/);
  assert.match(src, /roundQb\.update\(list, play/);
});

// Runs a play with every man on offense through the routing, and tells
// `each` about every frame.
function routed(w, state, { scale = 1.14, eyes, until = 3, each, act } = {}) {
  const R = w.M.createRoundQb();
  w.E.command(state, { type: "snap" });
  while (state.phase !== "dead" && state.t < until) {
    if (act) act(state);
    w.E.step(state);
    const list = state.offense.map((p) => ({ p, x: p.x, y: p.y }));
    R.update(list, state, { scale, dt: 1 / 60, eyes });
    each(list, R);
  }
  return R;
}

test("a back coming up the quarterback's line goes round him, starting early, after a play-action fake too", async () => {
  const w = await world();
  for (const more of [{}, { formation: "iPro", concept: "yankee" }, { formation: "iPro", concept: "paBoot" }, { formation: "aceTwins", concept: "longDig" }])
    for (const scale of [1.14, 1.75]) {
      const state = snapOf(w, more);
      let sim = 99;
      let drawn = 99;
      let early = false;
      const was = new Map();
      routed(w, state, {
        scale,
        each(list) {
          for (const { p, x, y } of list) {
            const off = [x - p.x, y - p.y];
            if (p.pos === "OL" || p === state.qb) {
              assert.deepEqual(off, [0, 0], `${p.id} was moved`);
              continue;
            }
            const d = Math.hypot(p.x - state.qb.x, p.y - state.qb.y);
            sim = Math.min(sim, d);
            drawn = Math.min(drawn, Math.hypot(x - state.qb.x, y - state.qb.y));
            if (d > 2 && Math.hypot(...off) > 0.2) early = true;
            const o = was.get(p.id) || [0, 0];
            assert.ok(Math.hypot(off[0] - o[0], off[1] - o[1]) <= (w.M.ROUND_QB.rate * scale) / 60 + 1e-9);
            was.set(p.id, off);
          }
        },
      });
      const what = `${state.concept} (${state.drop.name}) at ${scale}x`;
      assert.ok(sim < 0.6, `${what}: the simulation passes ${sim.toFixed(2)} off`);
      assert.ok(early, `${what}: nobody set off round him early`);
      assert.ok(drawn > 0.55 * scale && drawn > sim, `${what}: drawn ${drawn.toFixed(2)} from him`);
    }
});

test("handoffs, mesh plays and the view from his eyes are left as they are", async () => {
  const w = await world();
  const still = (list) => list.forEach(({ p, x, y }) => assert.ok(x === p.x && y === p.y, `${p.id} was moved`));
  routed(w, snapOf(w, { formation: "iPro", concept: "zoneRun", runType: "insideZone" }), { each: still });
  routed(w, snapOf(w, { formation: "gunDoubles", concept: "rpoStick" }), { each: still });
  const eyes = snapOf(w);
  routed(w, eyes, { each: still, eyes: eyes.qb.id });
});

test("going round him holds on a held frame and comes out the same when sought on the tape", async () => {
  const w = await world();
  const state = snapOf(w);
  let tape = null;
  routed(w, state, {
    until: 2,
    each(list, R) {
      const rb = list.find((it) => it.p.pos === "RB");
      if (tape || Math.abs(rb.p.y - state.qb.y) > 0.3) return;
      const again = state.offense.map((p) => ({ p, x: p.x, y: p.y }));
      R.update(again, state, { scale: 1.14, dt: 0 });
      list.forEach((it, i) => assert.deepEqual([again[i].x, again[i].y], [it.x, it.y]));
      tape = w.M.momentOf(state, { step: Math.round(state.t * 60) - 1, fraction: 0, phase: "live" });
      const sought = state.offense.map((p) => ({ p, x: p.x, y: p.y }));
      w.M.createRoundQb().update(sought, tape, { scale: 1.14, dt: 0, cut: true });
      list.forEach((it, i) => assert.ok(Math.hypot(sought[i].x - it.x, sought[i].y - it.y) < 0.05, `${it.p.id} differs when sought`));
    },
  });
  assert.ok(tape, "the back came by him");
});

test("the man thrown to is coming back onto his line by the catch", async () => {
  const w = await world();
  const state = snapOf(w, { auto: false });
  const rb = state.offense.find((p) => p.pos === "RB");
  let thrown = false;
  let moved = 0;
  let end = null;
  routed(w, state, {
    until: 4,
    act: (s) => {
      if (!thrown && s.phase === "live" && Math.abs(rb.y - s.qb.y) < 0.5) thrown = !!w.E.command(s, { type: "throw", id: rb.id, throwType: "lob" });
    },
    each(list) {
      const it = list.find((q) => q.p === rb);
      const off = Math.hypot(it.x - rb.x, it.y - rb.y);
      moved = Math.max(moved, off);
      if (state.ball.state === "air") end = off;
    },
  });
  assert.ok(thrown && moved > 0.3);
  assert.ok(end !== null && end < moved / 2, `as the ball arrives he is ${end} off his line, from ${moved.toFixed(2)}`);
});
