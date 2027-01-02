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
    const names = { E: "js/sim/engine.js", K: "js/sim/knobs.js", M: "js/gameday/motion.js", C: "js/gameday/captured.js", Rig: "js/gameday/rig.js", Steps: "js/gameday/player-steps.js", B: "js/gameday/ball.js", Solid: "js/sim/solid.js", three: "js/gameday/vendor/three.module.min.js" };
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
  const frame = (dt = 1 / 60, more = {}, kind) => {
    now += 1 / 60;
    const ctx = { state, snap: first, eyes, playDt: dt, gentleTurns: true, ...more };
    first = false;
    const pose = motion.pose(qb, ctx, now);
    if (kind) pose.kind = kind;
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
  assert.equal(w.B.heldShare(1), 1, "a ball that is not oversized keeps its true size");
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
    assert.ok(mesh.scale.x >= prev - 1e-9 && mesh.scale.x / prev < 1.05, `it grows from ${prev} to ${mesh.scale.x} in a frame`);
    prev = mesh.scale.x;
  }
  assert.ok(Math.abs(prev - 0.31 * scale) < 1e-6, "in flight it is full size");
});

test("on the shortest throw the ball takes longer to grow to full size", async () => {
  const w = await world();
  const state = snapOf(w, { auto: false });
  const ball = w.B.createBall((o) => new w.three.MeshStandardMaterial(o));
  const mesh = ball.group.children[0];
  const cam = new w.three.PerspectiveCamera(40, 1.6, 0.1, 900);
  cam.position.set(26, 15, 14);
  const scale = 1.7 * 1.14;
  const rb = state.offense.find((p) => p.pos === "RB");
  const held = [0, 0, 1.6];
  let prev = null;
  let worst = 0;
  let thrown = false;
  w.E.command(state, { type: "snap" });
  while (state.phase === "live" || state.phase === "air") {
    if (!thrown && state.phase === "live" && Math.abs(rb.y - state.qb.y) < 0.5) thrown = !!w.E.command(state, { type: "throw", id: rb.id, throwType: "bullet" });
    w.E.step(state);
    if (state.phase !== "live" && state.phase !== "air") break;
    [held[0], held[1]] = [state.qb.x + 0.2, state.qb.y + 0.2];
    ball.update(state, [...held], scale, cam, 1.2, 0, 0, state.ball.state === "air" ? [held[0], held[1], 2.1] : null, { qbHeld: true });
    if (state.ball.state === "air") worst = Math.max(worst, mesh.scale.x / prev - 1);
    prev = mesh.scale.x;
  }
  assert.ok(thrown && state.ball.T < 0.3, `a flight of ${state.ball.T} s`);
  assert.ok(worst > 0 && worst < 0.12, `it grows ${(worst * 100).toFixed(1)}% in a frame`);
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
function routed(w, state, { scale = 1.14, eyes, until = 3, each, act, steer, posed } = {}) {
  const R = w.M.createRoundQb();
  if (state.phase === "presnap") w.E.command(state, { type: "snap" });
  while (state.phase !== "dead" && state.t < until) {
    if (act) act(state);
    w.E.step(state);
    if (steer) steer(state);
    const list = state.offense.map((p) => ({ p, x: p.x, y: p.y, ...(posed ? { pose: { kind: "run", face: p.facing } } : {}) }));
    R.update(list, state, { scale, dt: 1 / 60, eyes });
    each(list, R);
  }
  return R;
}

// Where the simulation carries the faking back clear of the quarterback
// itself (a laid-out fake, state.playAction, or a back left in to block in
// a pocket it shapes, state.pocket), he is held on the quarterback's line
// and keeps his way up the field. A back whose route it takes round him
// (route.run in such a pocket) is held 0.3 yards off that line, on the
// side he set off to. `stops`: he runs up that line at 3.5 yd/s
// and pulls up once 1.5 yards past the quarterback.
function throughFake({ stops = false } = {}) {
  let rb = null;
  let y = null;
  let v = 3.5;
  let off = 0;
  return (state) => {
    const F = state.playAction;
    if (!rb) rb = F ? F.rb && state.byId[F.rb] : state.pocket && state.drop.fake && state.byRole.rb && state.byRole.rb.block ? state.byRole.rb : null;
    if (!rb && !stops) {
      rb = state.pocket && !state.drop.fake ? state.offense.find((p) => p.pos === "RB" && p.route && p.route.run && Math.abs(p.x - state.qb.x) < 1.5) : null;
      if (rb) off = 0.3 * (rb.vx < 0 ? -1 : 1);
    }
    if (!rb) return;
    rb.x = state.qb.x + off;
    rb.vx = 0;
    if (!stops) return;
    if (y === null) y = rb.y;
    if (y > state.qb.y + 1.5) v = Math.max(0.3, v - 14 / 60);
    y += v / 60;
    rb.y = y;
    rb.vy = v;
  };
}

// A test of the way round him that is drawn on snaps without solid bodies.
const loose = (name, fn) => test(name, async () => {
  const { SOLID } = (await world()).Solid, was = SOLID.on;
  SOLID.on = false;
  try { await fn(); } finally { SOLID.on = was; }
});

loose("a back coming up the quarterback's line goes round him, starting early, after a play-action fake too", async () => {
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
        steer: throughFake(),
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
            const fast = Math.hypot(off[0] - o[0], off[1] - o[1]) * 60;
            assert.ok(fast <= 4.5 * scale, `${p.id} moved round him at ${fast.toFixed(1)} yd/s`);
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

loose("handoffs, mesh plays and the view from his eyes are left as they are", async () => {
  const w = await world();
  const still = (list) => list.forEach(({ p, x, y }) => assert.ok(x === p.x && y === p.y, `${p.id} was moved`));
  routed(w, snapOf(w, { formation: "iPro", concept: "zoneRun", runType: "insideZone" }), { each: still });
  routed(w, snapOf(w, { formation: "gunDoubles", concept: "rpoStick" }), { each: still });
  const eyes = snapOf(w);
  routed(w, eyes, { each: still, eyes: eyes.qb.id });
});

loose("going round him holds on a held frame and comes out the same when sought on the tape", async () => {
  const w = await world();
  const state = snapOf(w);
  let tape = null;
  routed(w, state, {
    until: 2,
    steer: throughFake(),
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

// How fast a man's offset is changing, frame to frame.
function tracker() {
  const was = new Map();
  return ({ p, x, y }) => {
    const off = [x - p.x, y - p.y];
    const o = was.get(p.id) || [0, 0];
    was.set(p.id, off);
    const [now, then] = [Math.hypot(...off), Math.hypot(...o)];
    return { off: now, v: Math.hypot(off[0] - o[0], off[1] - o[1]) * 60, back: now < then, sp: Math.hypot(p.vx, p.vy) };
  };
}

// A short throw the back catches: the seed, and how far past the
// quarterback he is when it is thrown.
const SHORT_THROW = { seed: 11, past: 0.3 };

loose("a short throw to a back passing the quarterback eases him back through the catch, and the ball meets him there", async () => {
  const w = await world();
  const state = snapOf(w, { auto: false, seed: SHORT_THROW.seed });
  const rb = state.offense.find((p) => p.pos === "RB");
  const ball = w.B.createBall((o) => new w.three.MeshStandardMaterial(o));
  const cam = new w.three.PerspectiveCamera(40, 1.6, 0.1, 900);
  cam.position.set(26, 15, 14);
  const track = tracker();
  let thrown = false;
  let atCatch = 0;
  let end = null;
  let after = null;
  routed(w, state, {
    until: 3,
    steer: throughFake(),
    act: (s) => {
      if (!thrown && s.phase === "live" && rb.y - s.qb.y > SHORT_THROW.past) thrown = !!w.E.command(s, { type: "throw", id: rb.id, throwType: "bullet" });
    },
    each(list) {
      const it = list.find((q) => q.p === rb);
      const { off, v } = track(it);
      const air = state.ball.state === "air";
      const c = state.carrier ? list.find((q) => q.p.id === state.carrier) : null;
      const drawn = ball.update(state, air ? null : c ? [c.x, c.y, 1.3] : [state.qb.x, state.qb.y, 1.6], 1.5, cam, 1.2, 0, 0, air ? [state.qb.x, state.qb.y, 2.1] : null, { qbHeld: !c });
      if (air) {
        atCatch = off;
        const left = state.ball.T - (state.t - state.ball.releaseT);
        if (left < 1 / 60) end = { drawn, want: [state.ball.target.x + it.x - rb.x, state.ball.target.y + it.y - rb.y] };
      }
      if (thrown) assert.ok(v < 4, `he is pulled back at ${v.toFixed(1)} yd/s`);
      if (state.phase === "yac" && state.t - state.yacStart > 0.6) after = off;
    },
  });
  assert.ok(thrown && state.ball.T < 0.3 && state.carrier === rb.id);
  assert.ok(atCatch > 0.2, `at the catch he keeps ${atCatch.toFixed(2)} of his way round`);
  assert.ok(end && Math.hypot(end.drawn.x - end.want[0], end.drawn.y - end.want[1]) < 0.35, "the ball ends where he is drawn");
  assert.equal(after, 0, "and then he is back on his line");
});

loose("on a longer throw the man thrown to is back on his line by the catch", async () => {
  const w = await world();
  const state = snapOf(w, { auto: false });
  const rb = state.offense.find((p) => p.pos === "RB");
  w.E.command(state, { type: "snap" });
  const steer = throughFake();
  for (let i = 0; i < 300 && rb.y < state.qb.y && state.phase === "live"; i++) {
    w.E.step(state);
    steer(state);
  }
  assert.ok(rb.y >= state.qb.y, "the back came up to him");
  // (Beside him no throw is that long: a long flight is laid over the moment.)
  const at = (since) => {
    const long = Object.assign(Object.create(state), { phase: "air", t: state.t + since, carrier: null, throwInfo: { t: state.t, targetId: rb.id }, ball: { state: "air", T: 1 } });
    const list = state.offense.map((p) => ({ p, x: p.x, y: p.y }));
    w.M.createRoundQb().update(list, long, { scale: 1.14, dt: 0, cut: true });
    const it = list.find((q) => q.p === rb);
    return Math.hypot(it.x - rb.x, it.y - rb.y);
  };
  const start = at(0.2);
  assert.ok(start > 0.5, `early in the flight he is ${start.toFixed(2)} off his line`);
  assert.ok(at(0.7) < start && at(0.7) > 0, "he comes back over its end");
  assert.ok(at(0.99) < 0.01, `as the ball arrives he is ${at(0.99).toFixed(2)} off his line`);
});

loose("a back who has slowed past the quarterback eases back onto his line as the drop goes on", async () => {
  const w = await world();
  for (const more of [{ formation: "iPro", concept: "longDig" }, { concept: "longDig" }]) {
    const state = snapOf(w, more);
    const track = tracker();
    let slow = 0;
    let worst = 0;
    routed(w, state, {
      until: 2.6,
      steer: throughFake({ stops: true }),
      each(list) {
        for (const it of list) {
          const { off, v, back, sp } = track(it);
          if (it.y < state.qb.y || sp > 1 || !off) continue;
          slow++;
          if (back) worst = Math.max(worst, v);
        }
      },
    });
    assert.ok(slow > 3, `${state.concept}: no back slowed on his way round`);
    assert.ok(worst < 1.1, `${state.concept}: skated back at ${worst.toFixed(2)} yd/s`);
  }
});

loose("a running back turns into his way round and straightens after", async () => {
  const w = await world();
  const state = snapOf(w);
  let most = 0;
  let was = 0;
  let agreed = 0;
  routed(w, state, {
    until: 2.8,
    posed: true,
    steer: throughFake(),
    each(list) {
      const it = list.find((q) => q.p.pos === "RB");
      const turn = it.bend || 0;
      assert.ok(Math.abs(turn - was) < 0.06 && Math.abs(turn) <= 0.45, `turned ${turn}`);
      if (it.bendV && Math.abs(turn) > 0.1) {
        const left = it.p.vx * it.bendV[1] - it.p.vy * it.bendV[0];
        if (Math.sign(left) === Math.sign(turn)) agreed++;
      }
      most = Math.max(most, Math.abs(turn));
      was = turn;
    },
  });
  assert.ok(most > 0.15 && agreed > 5, `he turns ${most.toFixed(2)}`);
  assert.equal(was, 0);
});

loose("steering the quarterback into the side a back took moves that back gently", async () => {
  const w = await world();
  for (const x of [-1, 1]) {
    const state = snapOf(w, { scramble: true });
    const track = tracker();
    routed(w, state, {
      until: 2.5,
      act: (s) => {
        if (s.t >= 1.1) w.E.command(s, { type: "move", x, y: 0, manual: true });
      },
      each(list) {
        for (const it of list) {
          const { off, v } = track(it);
          if (!state.steered || state.t < state.steered.since + 0.2) continue;
          assert.ok(v < 3.5, `steered ${x}: ${it.p.id} flung at ${v.toFixed(1)} yd/s`);
          if (state.t > state.steered.since + 0.5) assert.ok(off < 1, `${it.p.id} is ${off.toFixed(2)} off his line`);
        }
      },
    });
    assert.ok(state.steered);
  }
});

loose("a man snapped in jet motion goes round from where the snap found him", async () => {
  const w = await world();
  const state = snapOf(w, { motion: { type: "jet" }, snapCount: 1 });
  w.E.command(state, { type: "set" });
  for (let i = 0; i < 500 && state.phase === "presnap"; i++) {
    if (w.E.readyToSnap(state)) w.E.command(state, { type: "snap" });
    if (state.phase === "presnap") w.E.step(state);
  }
  assert.ok(state.snapInMotion);
  const man = state.byId[state.motion.id];
  const track = tracker();
  let near = 99;
  routed(w, state, {
    until: 1.5,
    each(list) {
      const it = list.find((q) => q.p === man);
      const { v, off } = track(it);
      assert.ok(it.y - man.y < 0.85, `shoved ${(it.y - man.y).toFixed(2)} upfield`);
      assert.ok(v < 7.5 && off < 1.1, `moved at ${v.toFixed(1)} yd/s, ${off.toFixed(2)} off`);
      near = Math.min(near, Math.hypot(it.x - state.qb.x, it.y - state.qb.y));
    },
  });
  assert.ok(near > 0.7, `passes ${near.toFixed(2)} from him`);
});

// With solid bodies the simulation takes backs round him itself, and the
// scene adds only a little spacing (gameday/solid-drawn.js).
function spaced(w, state, { scale = 1.14, until = 3, each, act } = {}) {
  const A = w.M.createApart();
  let first = true;
  const space = (list, dt = 1 / 60) => {
    A.frame(state, 0, null);
    A.update(list, scale, dt, first, true, dt);
    first = false;
    return list;
  };
  routed(w, state, {
    scale, until, act,
    each(list) {
      for (const { p, x, y } of list) assert.ok(x === p.x && y === p.y, `${p.id} was drawn going round him`);
      each(space(list), (dt) => space(state.offense.map((p) => ({ p, x: p.x, y: p.y })), dt));
    },
  });
}

test("with solid bodies a back goes round the quarterback where the simulation takes him", async () => {
  const w = await world();
  for (const more of [{}, { formation: "iPro", concept: "yankee" }, { formation: "iPro", concept: "paBoot" }, { formation: "aceTwins", concept: "longDig" }])
    for (const scale of [1.14, 1.75]) {
      const state = snapOf(w, more);
      const track = tracker();
      let sim = 99, drawn = 99, n = 0;
      spaced(w, state, {
        scale,
        each(list, again) {
          const q = list.find((it) => it.p === state.qb);
          for (const it of list) {
            const { p } = it;
            if (p.pos === "OL" || p === state.qb) continue;
            sim = Math.min(sim, Math.hypot(p.x - state.qb.x, p.y - state.qb.y));
            drawn = Math.min(drawn, Math.hypot(it.x - q.x, it.y - q.y));
            const { off, v } = track(it);
            if (state.t > 0.6) {
              assert.ok(v <= 4.5 * scale, `${p.id} moved at ${v.toFixed(1)} yd/s`);
              assert.ok(off < 0.6 * scale, `${p.id} is ${off.toFixed(2)} off his line`);
            }
          }
          if (++n % 15 === 0) again(0).forEach((it, i) => assert.ok(Math.hypot(it.x - list[i].x, it.y - list[i].y) < 1e-9, `${it.p.id} moved on a held frame`));
        },
      });
      assert.equal(state.solid, 1);
      const what = `${state.concept} (${state.drop.name}) at ${scale}x`;
      assert.ok(sim > 0.6, `${what}: the simulation passes ${sim.toFixed(2)} off`);
      assert.ok(drawn > sim - 0.05, `${what}: drawn ${drawn.toFixed(2)} from him`);
    }
});

test("with solid bodies a back thrown to beside the quarterback is drawn where the ball meets him", async () => {
  const w = await world();
  const state = snapOf(w, { auto: false, seed: SHORT_THROW.seed });
  const rb = state.offense.find((p) => p.pos === "RB");
  const ball = w.B.createBall((o) => new w.three.MeshStandardMaterial(o));
  const cam = new w.three.PerspectiveCamera(40, 1.6, 0.1, 900);
  cam.position.set(26, 15, 14);
  let thrown = false, end = null, after = null;
  spaced(w, state, {
    act: (s) => {
      if (!thrown && s.phase === "live" && rb.y - s.qb.y > SHORT_THROW.past) thrown = !!w.E.command(s, { type: "throw", id: rb.id, throwType: "bullet" });
    },
    each(list) {
      const it = list.find((q) => q.p === rb), off = Math.hypot(it.x - rb.x, it.y - rb.y);
      const air = state.ball.state === "air";
      const c = state.carrier ? list.find((q) => q.p.id === state.carrier) : null;
      const drawn = ball.update(state, air ? null : c ? [c.x, c.y, 1.3] : [state.qb.x, state.qb.y, 1.6], 1.5, cam, 1.2, 0, 0, air ? [state.qb.x, state.qb.y, 2.1] : null, { qbHeld: !c });
      if (air && state.ball.T - (state.t - state.ball.releaseT) < 1 / 60) end = { drawn, off, want: [state.ball.target.x + it.x - rb.x, state.ball.target.y + it.y - rb.y] };
      if (state.phase === "yac" && state.t - state.yacStart > 0.6) after = off;
    },
  });
  assert.ok(thrown && state.carrier === rb.id);
  assert.ok(end && end.off < 0.05, "at the catch he is on his line");
  assert.ok(Math.hypot(end.drawn.x - end.want[0], end.drawn.y - end.want[1]) < 0.35, "the ball ends where he is drawn");
  assert.ok(after !== null && after < 0.05, "and he stays on it");
});

test("with solid bodies a man in jet motion turns into his bend behind the quarterback and straightens after", async () => {
  const w = await world();
  const state = snapOf(w, { motion: { type: "jet" }, snapCount: 1 });
  w.E.command(state, { type: "set" });
  for (let i = 0; i < 500 && state.phase === "presnap"; i++) {
    if (w.E.readyToSnap(state)) w.E.command(state, { type: "snap" });
    if (state.phase === "presnap") w.E.step(state);
  }
  assert.ok(state.snapInMotion);
  const man = state.byId[state.motion.id];
  const track = tracker();
  let near = 99, most = 0, turned = 0, last = null;
  spaced(w, state, {
    scale: 1.75,
    until: 1.5,
    each(list) {
      const it = list.find((q) => q.p === man), q = list.find((o) => o.p === state.qb);
      const { v, off } = track(it);
      assert.ok(it.y - man.y <= 0.05, `shoved ${(it.y - man.y).toFixed(2)} upfield`);
      assert.ok(v < 9 && off < 1.4, `moved at ${v.toFixed(1)} yd/s, ${off.toFixed(2)} off`);
      if (it.bendV && Math.hypot(...it.bendV) > 1) turned++;
      near = Math.min(near, Math.hypot(it.x - q.x, it.y - q.y));
      most = Math.max(most, off);
      last = it;
    },
  });
  assert.ok(near > 0.55 * 1.75 && most > 0.2, `passes ${near.toFixed(2)} from him`);
  assert.ok(turned > 5, "he turns into the bend");
  assert.ok(!last.bendV && Math.hypot(last.x - man.x, last.y - man.y) < 0.05, "and straightens after");
});

// A drop on which he has turned to face downfield while still going back.
const LONG_DROP = "dagger";

test("leaving the drop to run on the same gait, his hips ease over", async () => {
  const w = await world();
  const state = snapOf(w, { concept: LONG_DROP });
  const P = passer(w, state, { scale: 1 });
  w.E.command(state, { type: "snap" });
  let f = null;
  // (Until he has turned to face downfield, so that running he goes on
  // stepping back.)
  const back = () => { const v = Math.hypot(P.qb.vx, P.qb.vy) || 1; return -(P.qb.vx * Math.cos(f.pose.face) + P.qb.vy * Math.sin(f.pose.face)) / v; };
  for (let i = 0; i < 50 || (i < 100 && back() < 0.65); i++) {
    w.E.step(state);
    f = P.frame();
  }
  assert.equal(f.made, "held:back");
  const rel = (J) => [J.pelvis[0] - P.qb.x, J.pelvis[1] - P.qb.y, J.pelvis[2]];
  let was = rel(f.J);
  for (let i = 0; i < 20; i++) {
    w.E.step(state);
    f = P.frame(1 / 60, {}, "carry");
    if (!i) assert.equal(f.made, "held:back");
    const now = rel(f.J);
    assert.ok(dist(now, was) < 0.1, `his hips jump ${dist(now, was).toFixed(2)}`);
    was = now;
  }
});

test("at half speed a planted foot of the quarterback's that overreaches is dragged, with no stop and go", async () => {
  const w = await world();
  const counts = () => {
    const st = [];
    let chatter = 0;
    let held = 0;
    let last = null;
    let gone = false;
    // (A low foot that his stride leaves behind while he goes on past it.)
    for (let i = 0; i < 160; i++) {
      const y = i * 0.02;
      const L = (x, up) => ({ hip: [x, y, 0.92], knee: [x, y + 0.15, 0.5], ankle: [x, y + 0.1, up], toe: [x, y + 0.25, 0.05] });
      const J = { k: 1, legs: [L(0.1, 0.08), L(-0.1, 0.2)] };
      w.Steps.plantFeet(J, st, true, 1 / 120, true);
      const at = J.legs[0].ankle[1];
      if (last !== null) {
        if (Math.abs(at - last) > 1e-6) gone = true;
        else if (gone) chatter++;
        else held++;
      }
      last = at;
    }
    return { chatter, held };
  };
  const mine = counts();
  assert.ok(mine.held > 5, "the foot is planted");
  assert.equal(mine.chatter, 0);
});
