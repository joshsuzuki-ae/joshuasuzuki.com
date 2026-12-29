"use strict";

// The 3D football (qb/gfx/football/) and how the Gameday world flies it
// (qb/js/gameday/ball.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const DEG = 180 / Math.PI;
const throws = ["bullet", "touch", "lob"];

async function world() {
  const [f, three, ball, engine, knobs, motion] = await Promise.all(
    ["gfx/football/index.js", "js/gameday/vendor/three.module.min.js", "js/gameday/ball.js", "js/sim/engine.js", "js/sim/knobs.js", "js/gameday/motion.js"].map(load),
  );
  return { f, three, ball, engine, knobs, motion };
}
const arcOf = (f) => f.ballistic({ from: [20, 20, 2], to: [32, 50, 1.4], T: 1.8, vz0: (1.4 - 2) / 1.8 + 0.5 * 10.73 * 1.8 });

test("the football module imports nothing outside its own folder", () => {
  const dir = path.join(qb, "gfx", "football");
  for (const file of fs.readdirSync(dir)) {
    const src = fs.readFileSync(path.join(dir, file), "utf8");
    for (const m of src.matchAll(/from "([^"]+)"/g)) assert.match(m[1], /^\.\/[\w-]+\.js$/, `${file} imports ${m[1]}`);
  }
});

test("the spiral turns about the long axis at a step that reads at 60 and 120 Hz", async () => {
  const f = await load("gfx/football/index.js");
  const vel = [5, 18, 4];
  for (const kind of throws) {
    const style = f.SPIRALS[kind];
    const at = (t) => f.spiralPose(style, vel, t, 1.8, { phase: 0.7 });
    for (const hz of [60, 120]) {
      const a = at(0.8);
      const b = at(0.8 + 1 / hz);
      assert.ok(Math.abs(f.dot(a.nose, a.lace)) < 1e-9, "the laces sit square to the axis");
      const step = -f.angleAbout(f.carry(a.lace, a.nose, b.nose), b.lace, b.nose) * DEG;
      assert.ok(Math.abs(step - (style.spin * 360) / hz) < 0.5, `${kind} turns clockwise from behind: ${step}`);
      // Seams repeat every 90 degrees; under 45 a frame they run forward.
      assert.ok(step < 36, `${kind} steps ${step} degrees at ${hz} Hz`);
    }
    assert.equal(f.spun(style, 0), 0);
    let most = 0;
    for (let t = 0; t <= 1.8; t += 0.01) most = Math.max(most, f.angleBetween(f.unit(vel), at(t).nose) * DEG);
    assert.ok(most > 0.5 && most < 8, `${kind}: the nose drifts ${most} degrees off the path`);
  }
  assert.ok(f.angleBetween(f.spiralNose(f.SPIRALS.bullet, vel, 0, 1.8), f.unit(vel)) < 1e-6);
});

test("the drawn path leaves the hand and rejoins the arc without a kink", async () => {
  const f = await load("gfx/football/index.js");
  const arc = arcOf(f);
  const offset = [0.3, -0.2, 0.3];
  const p = f.drawnPath(arc, { lag: 0.1, offset });
  const gap = (a, b) => f.length(f.sub(a, b));
  assert.ok(gap(p.at(0.1), f.along(arc.at(0), offset, 1)) < 1e-9);
  assert.ok(gap(p.at(arc.T), arc.at(arc.T)) < 1e-9);
  assert.ok(gap(p.at(arc.T - 0.1), arc.at(p.arcTime(arc.T - 0.1))) < 1e-9);
  const e = 1e-4;
  for (let t = 0.12; t < arc.T - 0.02; t += 0.05) {
    const v = f.sub(p.at(t + e), p.at(t - e)).map((x) => x / (2 * e));
    assert.ok(gap(v, p.vel(t)) < 0.01, "its velocity matches its motion");
  }
  const join = 0.1 + p.span * 0.8;
  assert.ok(gap(p.vel(join - e), p.vel(join + e)) < 0.01);
});

test("a handover starts where the ball was and ends where it is going", async () => {
  const f = await load("gfx/football/index.js");
  const from = { at: [0, 0, 1], pose: f.pose([0, 1, -0.3], [1, 0, 0]), size: 0.6 };
  for (const [nose, rate] of [[[0.2, 0.8, 0.6], -30], [[0.2, -0.8, 0.6], -30], [[1, 0.1, 0], 0]]) {
    const to = { at: [0.4, 0.2, 1.2], pose: f.pose(nose, [0, 0.3, 1]), size: 0.43 };
    if (rate) {
      const way = Math.sign(rate) * Math.sign(f.dot(from.pose.nose, to.pose.nose));
      to.pose.lace = f.turn(f.carry(from.pose.lace, f.endToward(from.pose, to.pose.nose).nose, to.pose.nose), to.pose.nose, way * 1.5);
    }
    const h = f.createHandover();
    h.start(5, from, to, { over: 0.2, rate });
    const first = h.apply(5, to);
    assert.ok(f.length(f.sub(first.at, from.at)) < 1e-9 && Math.abs(first.size - from.size) < 1e-9);
    assert.ok(Math.abs(f.dot(first.pose.nose, from.pose.nose)) > 0.9999 && f.dot(first.pose.lace, from.pose.lace) > 0.9999);
    let prev = first;
    for (let i = 1; i <= 25; i++) {
      const now = h.apply(5 + i / 120, to);
      assert.ok(f.angleBetween(prev.pose.nose, now.pose.nose) * DEG < 8);
      assert.ok(Math.abs(f.angleAbout(f.carry(prev.pose.lace, prev.pose.nose, now.pose.nose), now.pose.lace, now.pose.nose)) * DEG < 25);
      if (i === 1 && rate) {
        // It coasts on the way it was turning.
        const moved = f.angleAbout(first.pose.lace, f.carry(now.pose.lace, now.pose.nose, first.pose.nose), first.pose.nose);
        assert.ok(moved * Math.sign(f.dot(first.pose.nose, from.pose.nose)) < -0.15);
      }
      prev = now;
    }
    assert.equal(prev, to);
    assert.equal(h.active, false);
  }
});

test("flipping the model end for end leaves it looking the same", async () => {
  const f = await load("gfx/football/index.js");
  const p = f.pose([0.3, 1, 0.2], [1, 0, 0.5]);
  assert.equal(f.endToward(p, p.nose), p);
  const q = f.endToward(p, [-0.3, -1, 0]);
  assert.ok(f.dot(q.nose, p.nose) < -0.9999 && f.dot(q.lace, p.lace) > 0.9999);
  const { width: W, height: H, color, normal, rough } = f.makeSkin({ width: 256, height: 128, stripes: true });
  assert.equal(normal.length, W * H * 4);
  assert.equal(rough.length, W * H * 4);
  const row = (y) => Math.floor((f.SHELL_V[0] + (y + 0.5) * (f.SHELL_V[1] - f.SHELL_V[0])) * H);
  const mean = (u0, u1, y0, y1) => {
    let s = 0;
    let n = 0;
    for (let j = row(y0); j <= row(y1); j++) for (let i = Math.floor(u0 * W); i < u1 * W; i++, n++) s += color[(j * W + i) * 4 + 2];
    return s / n;
  };
  assert.ok(mean(0.49, 0.51, -0.1, 0.1) > 150, "laces down the middle of the skin");
  assert.ok(mean(0.1, 0.2, -0.1, 0.1) < 80, "leather opposite them");
  assert.ok(Math.abs(mean(0, 1, -0.35, -0.05) - mean(0, 1, 0.05, 0.35)) < 6);
});

test("the model faces the way its pose says and keeps the host's shader patch", async () => {
  const { f, three } = await world();
  let host = 0;
  const ball = f.createFootball(three, {
    material: (o) => Object.assign(new three.MeshStandardMaterial(o), { onBeforeCompile: () => host++ }),
    width: 128,
    height: 64,
  });
  const pose = f.pose([0.5, 0.8, 0.3], [0, 0, 1]);
  ball.show({ at: [1, 2, 3], pose, size: 0.5, smear: 0.2 });
  const dir = (x, y, z) => new three.Vector3(x, y, z).applyQuaternion(ball.mesh.quaternion).toArray();
  assert.ok(f.dot(dir(0, 1, 0), pose.nose) > 0.99999 && f.dot(dir(1, 0, 0), pose.lace) > 0.99999);
  assert.deepEqual(ball.mesh.scale.toArray(), [0.5, 0.5, 0.5]);
  const shader = { uniforms: {}, vertexShader: three.ShaderLib.standard.vertexShader, fragmentShader: three.ShaderLib.standard.fragmentShader };
  ball.mesh.material.onBeforeCompile(shader);
  assert.equal(host, 1);
  for (const s of ["vec4 uSpiral;", "textureGrad( map", "uSpiral.z", "uSpiral.x * 14.0"]) assert.ok(shader.fragmentShader.includes(s), s);
  assert.ok(shader.vertexShader.includes("aFold * uSpiral.y"));
  const cam = new three.PerspectiveCamera(40, 1.6, 0.1, 500);
  cam.position.set(0, 5, 40);
  const line = (k) => [k * 2, 5, 3];
  assert.ok(ball.trail({ at: line, size: 0.5, camera: cam }));
  cam.position.set(-30, 5, 3);
  assert.equal(ball.trail({ at: line, size: 0.5, camera: cam }), false, "no trail seen end on");
  ball.dispose();
});

for (const [type, hz] of [["bullet", 60], ["touch", 120]]) {
  test(`in the game a ${type} leaves the hand and reaches the end of its flight smoothly at ${hz} Hz`, async () => {
    const { f, three, ball: B, engine, knobs, motion } = await world();
    const state = engine.createSnap({ seed: 42, knobs: knobs.KNOBS, los: 30, ballX: 160 / 6, dir: 1, down: 1, togo: 10, formation: "gunTrips", concept: "stick", kill: "verts", coverage: "cover3" });
    const ball = B.createBall((o) => new three.MeshStandardMaterial(o));
    const mesh = ball.group.children[0];
    const cam = new three.PerspectiveCamera(40, 1.6, 0.1, 900);
    cam.position.set(26, 5, 14);
    engine.command(state, { type: "snap" });
    const sub = hz / 60;
    let prev = null;
    let flown = 0;
    let after = 0;
    for (let i = 0; i < 600 && state.phase !== "dead" && after < 0.5; i++) {
      if (state.t >= 1.5 && state.ball.state === "held") engine.command(state, { type: "throw", id: state.reads[0].id, throwType: type });
      engine.step(state);
      for (let k = 0; k < sub; k++) {
        const lead = k / hz;
        const b = state.ball;
        const who = motion.ballHolder(state);
        const hand = b.state === "air" ? [b.from.x + 0.3, b.from.y - 0.25, 2.3] : null;
        const out = ball.update(state, [who.x + 0.3, who.y + 0.25, 1.5], 1.9, cam, 1.2, lead, 0, hand, { qbHeld: who === state.qb });
        const now = { at: [out.x, out.y, out.z], size: mesh.scale.x, nose: new three.Vector3(0, 1, 0).applyQuaternion(mesh.quaternion).toArray(), bs: b.state };
        assert.ok(now.at.every(Number.isFinite) && now.nose.every(Number.isFinite));
        if (prev && state.t > 0.6) {
          const turn = Math.acos(Math.min(1, Math.abs(f.dot(prev.nose, now.nose)))) * DEG * sub;
          assert.ok(turn < 16, `the nose turns ${turn.toFixed(1)} degrees from ${prev.bs} to ${now.bs}`);
          assert.ok(Math.abs(now.size / prev.size - 1) * sub < 0.07, `size steps from ${prev.size} to ${now.size}`);
        }
        if (b.state === "air") {
          // A held frame (pause, a caption on the teach tape) holds still.
          const again = ball.update(state, [who.x + 0.3, who.y + 0.25, 1.5], 1.9, cam, 1.2, lead, 0, hand, { qbHeld: who === state.qb });
          assert.ok(f.length(f.sub(now.at, [again.x, again.y, again.z])) < 1e-9);
          assert.ok(f.dot(now.nose, new three.Vector3(0, 1, 0).applyQuaternion(mesh.quaternion).toArray()) > 0.999999);
          flown++;
          const since = state.t - b.releaseT + lead;
          const lag = motion.releaseLag(b);
          const step = prev && prev.bs === "air" ? f.sub(now.at, prev.at) : [0, 0, 0];
          if (since > lag + 2 / 60 && f.length(step) > 0) assert.ok(f.angleBetween(f.unit(step), now.nose) * DEG < 6, "the nose follows the drawn path");
          if (since > lag + 0.8 * (b.T - lag)) {
            const el = motion.drawnFlight(b, since);
            assert.ok(Math.hypot(out.x - (b.from.x + ((b.target.x - b.from.x) * el) / b.T), out.y - (b.from.y + ((b.target.y - b.from.y) * el) / b.T)) < 1e-6);
          }
        } else if (flown) after += 1 / hz;
        prev = now;
      }
    }
    assert.ok(flown > 10);
  });
}
