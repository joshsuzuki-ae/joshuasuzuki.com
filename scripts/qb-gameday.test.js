"use strict";

// Gameday (the 3D look): the parts that are plain logic and run without a
// browser. When the look is used, how bodies are posed and move, where the
// camera goes, and the light for each kickoff and weather.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const js = (file) => import(pathToFileURL(path.join(__dirname, "..", "qb", "js", file)).href);

async function load() {
  const [policy, rig, motion, rigs, atmosphere, scene, overlay, engine, knobs, camera, teams] = await Promise.all(
    ["gameday/policy.js", "gameday/rig.js", "gameday/motion.js", "gameday/rigs.js", "gameday/atmosphere.js", "gameday/scene.js", "gameday/overlay.js", "sim/engine.js", "sim/knobs.js", "render/camera.js", "render/teams.js"].map(js)
  );
  return { policy, rig, motion, rigs, atmosphere, scene, overlay, engine, knobs, camera, teams };
}

function snapSetup(m, overrides = {}) {
  return { seed: 42, knobs: m.knobs.KNOBS, los: 30, ballX: 160 / 6, dir: 1, down: 1, togo: 10, formation: "gunTrips", concept: "stick", kill: "verts", coverage: "cover3", ...overrides };
}

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

// The simulation's dice move whenever the engine changes, so a test that
// needs a play to end a certain way looks for a seed that ends that way
// instead of naming one. setup: the snap, without its seed. press(state,
// mem): called before every step, to throw (mem is its own scratch object).
// want(state): the finished play is the one wanted.
function seedWhere(m, setup, press, want, last = 120) {
  for (let seed = 1; seed <= last; seed++) {
    const state = m.engine.createSnap(snapSetup(m, { ...setup, seed }));
    m.engine.command(state, { type: "snap" });
    const mem = {};
    for (let i = 0; i < 1500 && state.phase !== "dead"; i++) {
      if (press) press(state, mem);
      m.engine.step(state);
    }
    if (want(state)) return seed;
  }
  return assert.fail(`no seed up to ${last} plays ${setup.concept} from ${setup.formation} so that ${want}`);
}
// One press, once the play has run `at` seconds: to the man running `route`,
// or to the read at index `read`.
const pressOnce = (m, { at, route, read, type }) => (state, mem) => {
  if (mem.done || state.phase !== "live" || state.t < at) return;
  const to = route ? state.offense.find((p) => p.routeKey === route) : state.byId[state.reads[read % state.reads.length].id];
  m.engine.command(state, { type: "throw", id: to.id, throwType: type });
  mem.done = true;
};

test("the look: the setting, the hardware and an earlier fall back decide it", async () => {
  const { chooseLook, RETRY_MS, LOOKS } = (await load()).policy;
  assert.deepEqual(Object.keys(LOOKS), ["auto", "gameday", "classic"]);
  const gpu = { webgl: true, hardware3d: true };
  assert.equal(chooseLook({ setting: "auto", ...gpu }).look, "gameday");
  assert.equal(chooseLook({ setting: "auto", ...gpu }).strict, true);
  assert.equal(chooseLook({ setting: "classic", ...gpu }).look, "classic");
  // No WebGL: 2D whatever the setting.
  assert.equal(chooseLook({ setting: "gameday", webgl: false }).look, "classic");
  assert.equal(chooseLook({ setting: "auto", webgl: false }).look, "classic");
  // Software-only WebGL: Auto stays on 2D; choosing 3D by hand is honored.
  assert.equal(chooseLook({ setting: "auto", webgl: true, hardware3d: false }).look, "classic");
  assert.equal(chooseLook({ setting: "gameday", webgl: true, hardware3d: false }).look, "gameday");
  // Auto remembers a device that couldn't keep up, for a while.
  const now = 1e12;
  assert.equal(chooseLook({ setting: "auto", ...gpu, fellAt: now - 1000, now }).look, "classic");
  assert.equal(chooseLook({ setting: "auto", ...gpu, fellAt: now - RETRY_MS - 1, now }).look, "gameday");
  assert.equal(chooseLook({ setting: "gameday", ...gpu, fellAt: now - 1000, now }).look, "gameday");
});

test("the frame watch: smooth holds, slow steps the quality down, slow at the bottom falls back", async () => {
  const { createWatch, summarize, BOTTOM } = (await load()).policy;
  const run = (w, ms, rung, n) => {
    const seen = new Set();
    for (let i = 0; i < n; i++) seen.add(w.push(ms, rung));
    return seen;
  };
  assert.deepEqual([...run(createWatch(), 16.7, 0, 600)], ["hold"]);
  assert.deepEqual([...run(createWatch(), 16.7, BOTTOM, 600)], ["hold"]);
  // Far off the pace above the bottom rung: lower, never fall. That holds
  // on the last rung with the modeled players too: the players drawn in
  // code are tried before the 2D look is.
  for (const rung of [1, BOTTOM - 1]) {
    const slow = run(createWatch(), 55, rung, 200);
    assert.ok(slow.has("lower"));
    assert.ok(!slow.has("fall"));
  }
  // Still missing at the bottom rung: fall back to 2D.
  assert.ok(run(createWatch(), 33, BOTTOM, 200).has("fall"));
  // A steady 50 fps at the bottom rung is fine.
  assert.ok(!run(createWatch(), 20, BOTTOM, 600).has("fall"));
  // Nowhere near: straight to the lowest quality, then out, within seconds.
  const crawl = createWatch();
  let ms = 0;
  let verdict = "hold";
  while (verdict === "hold" && ms < 20000) verdict = crawl.push(300, 0, (ms += 300));
  assert.equal(verdict, "floor");
  assert.ok(ms <= 2400, `floor after ${ms} ms`);
  verdict = "hold";
  while (verdict === "hold" && ms < 20000) verdict = crawl.push(300, BOTTOM, (ms += 300));
  assert.equal(verdict, "fall");
  assert.ok(ms <= 8000, `fall after ${ms} ms`);
  // A tab coming back from the background is not a slow device.
  assert.deepEqual([...run(createWatch(), 5000, BOTTOM, 300)], ["hold"]);
  // A few long frames among smooth ones (a snap, a shader compile) don't count.
  const w = createWatch();
  const out = new Set();
  for (let i = 0; i < 600; i++) out.add(w.push(i % 20 === 0 ? 60 : 16.7, BOTTOM));
  assert.deepEqual([...out], ["hold"]);

  // A screen that draws 30 frames a second (a phone saving power) is not a
  // slow device: at its own pace it holds, at every rung. Well off even
  // that pace, it steps down and falls back like any other.
  const { screenPace, PACE_60 } = (await load()).policy;
  const half = () => {
    const h = createWatch();
    h.setPace(screenPace(new Array(60).fill(33.3)));
    return h;
  };
  assert.deepEqual([...run(half(), 33.3, 0, 600)], ["hold"]);
  assert.deepEqual([...run(half(), 33.3, BOTTOM, 600)], ["hold"]);
  assert.ok(run(half(), 100, 1, 200).has("lower"));
  assert.ok(run(half(), 70, BOTTOM, 200).has("fall"));
  // A fast screen is held to the 60-a-second limits, not its own.
  const fast = createWatch();
  fast.setPace(1000 / 120);
  assert.deepEqual([...run(fast, 16.7, BOTTOM, 600)], ["hold"]);
  assert.ok(run(fast, 33, BOTTOM, 200).has("fall"));
  // Pace unknown: the 60-a-second limits.
  const unknown = createWatch();
  unknown.setPace(0);
  assert.ok(run(unknown, 33, BOTTOM, 200).has("fall"));
  // The screen's pace is the middle of what was timed on the start screen,
  // whatever stalls there were while the page loaded; too few frames say
  // nothing.
  assert.ok(Math.abs(screenPace([16.6, 16.8, 240, 16.7, 90, ...new Array(30).fill(16.7)]) - PACE_60) < 0.1);
  assert.equal(screenPace(new Array(10).fill(16.7)), 0);
  assert.equal(screenPace([]), 0);

  const { isSoftwareRenderer } = (await load()).policy;
  assert.ok(isSoftwareRenderer("ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)"));
  assert.ok(isSoftwareRenderer("llvmpipe (LLVM 15.0.7, 256 bits)"));
  assert.ok(isSoftwareRenderer("Microsoft Basic Render Driver"));
  assert.ok(!isSoftwareRenderer("ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)"));
  assert.ok(!isSoftwareRenderer("ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0, D3D11)"));
  assert.ok(!isSoftwareRenderer(""));

  const s = summarize([10, 10, 10, 10, 10, 10, 10, 10, 10, 110]);
  assert.equal(Math.round(s.fps), 50);
  assert.equal(s.p50, 10);
  assert.equal(s.p95, 110);
  assert.deepEqual(summarize([]), { fps: 0, p50: 0, p95: 0 });
});

test("the light: every kickoff and weather has its own, and night plays under the banks", async () => {
  const { atmosphereFor } = (await load()).atmosphere;
  const keys = new Set();
  for (const time of ["day", "dusk", "night"])
    for (const weather of ["clear", "wind", "rain", "snow"]) {
      const a = atmosphereFor({ time, weather });
      keys.add(a.key);
      assert.ok(a.sun.intensity > 0 && a.hemi.intensity > 0 && a.fog.far > a.fog.near, a.key);
      assert.equal(a.snow > 0, weather === "snow", a.key);
      assert.equal(a.turfRoughness < 0.9, weather === "rain", a.key);
    }
  assert.equal(keys.size, 12);
  const night = atmosphereFor({ time: "night", weather: "clear" });
  assert.ok(night.second && night.rim && night.pool && night.banks === 1);
  assert.equal(atmosphereFor({ time: "day", weather: "clear" }).second, null);
  // Overcast: the sun gives way to the sky.
  const clear = atmosphereFor({ time: "day", weather: "clear" });
  const rain = atmosphereFor({ time: "day", weather: "rain" });
  assert.ok(rain.sun.intensity < clear.sun.intensity * 0.6 && rain.hemi.intensity > clear.hemi.intensity);
  // Changing the weather must not change the day's own table.
  assert.equal(atmosphereFor({ time: "day", weather: "clear" }).sun.intensity, clear.sun.intensity);
  // An unknown kickoff still lights the game.
  assert.equal(atmosphereFor({ time: "noon" }).time, "dusk");
});

// Plays a snap and poses every player every tick, the way the scene does.
function playAndPose(m, setup, throwAt, visit) {
  const state = m.engine.createSnap(setup);
  const motion = m.motion.createMotion();
  let now = 0;
  const each = (ctx) => {
    for (const p of [...state.offense, ...state.defense]) {
      const pose = motion.pose(p, ctx, now);
      visit(p, pose, state, now);
    }
    now += 1 / 60;
  };
  for (let i = 0; i < 30; i++) each({ state, huddle: i < 10, fallers: null, deadFor: 0, replay: false, snap: i === 10 });
  m.engine.command(state, { type: "snap" });
  let thrown = false;
  for (let i = 0; i < 900 && state.phase !== "dead"; i++) {
    if (!thrown && state.phase === "live" && state.t >= throwAt) {
      m.engine.command(state, { type: "throw", id: state.reads[0].id, throwType: "bullet" });
      thrown = true;
    }
    m.engine.step(state);
    each({ state, huddle: false, fallers: null, deadFor: 0, replay: false, snap: false });
  }
  const carrier = state.carrier ? [state.carrier] : [];
  for (let i = 0; i < 40; i++) each({ state, huddle: false, fallers: new Set(carrier), deadFor: i / 60, replay: false, snap: false });
  return state;
}

test("bodies: through whole plays every limb keeps its length and nobody sinks into the turf", async () => {
  const m = await load();
  const { DIM, solve, buildOf, ballInHands } = m.rig;
  const kinds = new Set();
  let poses = 0;
  const visit = (p, pose) => {
    kinds.add(pose.kind);
    for (const scale of [1, 1.75]) {
      const build = buildOf(p);
      const J = solve(pose, p, build, scale);
      const k = J.k;
      const where = `${p.id} ${pose.kind}`;
      for (const leg of J.legs) {
        assert.ok(Math.abs(dist(leg.hip, leg.knee) - DIM.thigh * k) < 0.012 * k, `thigh ${where}`);
        assert.ok(Math.abs(dist(leg.knee, leg.ankle) - DIM.shin * k) < 0.012 * k, `shin ${where}`);
        assert.ok(leg.ankle[2] > 0 && leg.toe[2] > 0, `foot above the turf ${where}`);
      }
      for (const arm of J.arms) {
        assert.ok(Math.abs(dist(arm.sh, arm.elbow) - DIM.upperArm * k) < 0.012 * k, `upper arm ${where}`);
        assert.ok(Math.abs(dist(arm.elbow, arm.hand) - DIM.foreArm * k) < 0.012 * k, `forearm ${where}`);
      }
      for (const pt of [J.pelvis, J.chest, J.neck, J.head, ...J.arms.map((a) => a.hand), ...J.arms.map((a) => a.elbow), ...J.legs.map((l) => l.knee)]) {
        assert.ok(pt.every(Number.isFinite), `finite ${where}`);
        assert.ok(pt[2] > 0, `above the turf ${where}`);
      }
      // Upright players keep their heads over their hips.
      if (Math.abs(pose.fall) < 0.2) assert.ok(J.head[2] > J.pelvis[2], `head over hips ${where}`);
      assert.ok(ballInHands(J, pose).every(Number.isFinite));
    }
    poses++;
  };
  // The game's own snaps (auto: the quarterback drops and reads on his own)
  // queue a throw until his eyes are on the man; the third is called for
  // during the drop, so he loads and waits.
  const plays = [
    [snapSetup(m), 1.5],
    [snapSetup(m, { seed: 7, formation: "gunDoubles", concept: "texas", coverage: "cover1", auto: true }), 1.5],
    [snapSetup(m, { seed: 11, concept: "verts", coverage: "cover2", los: 62, auto: true }), 0.3],
  ];
  for (const [setup, throwAt] of plays) playAndPose(m, setup, throwAt, visit);
  assert.ok(poses > 22 * 300);
  // The play shows up in the bodies: stances, strides, the throw, the catch,
  // the line, and someone on the ground at the whistle.
  for (const kind of ["huddle", "huddleQb", "three", "qbGun", "wr", "db", "run", "backpedal", "block", "rush", "load", "throw", "catch", "down"]) assert.ok(kinds.has(kind), `no "${kind}" pose in three plays (${[...kinds].join(", ")})`);
});

test("the wind: a flag hangs in still air, stands out downwind when it blows, and waves", async () => {
  const { clothAt } = (await load()).atmosphere;
  const end = (wind, t = 0, phase = 0) => clothAt([0, 0, 0], 1, 4, wind, t, phase);
  // Tied at the pole whatever the wind.
  for (const wind of [null, { x: 0, y: 0 }, { x: -9, y: 3 }]) assert.deepEqual(clothAt([9, 9, 9], 0, 4, wind, 1.3, 2).map((v) => Math.abs(v)), [0, 0, 0]);
  // Still air, and no weather at all: it hangs down beside the pole.
  for (const wind of [null, undefined, { x: 0, y: 0 }, { x: 0.1, y: 0 }]) {
    const e = end(wind, 0.7);
    assert.ok(e[2] < -3 && Math.hypot(e[0], e[1]) < 0.6, `in still air its end is at ${e.map((v) => v.toFixed(2))}`);
  }
  // A breeze lifts it part of the way.
  const breeze = end({ x: 2, y: 0 });
  assert.ok(breeze[0] > 1 && breeze[0] < 3 && breeze[2] < -1 && breeze[2] > -3, `in a breeze: ${breeze.map((v) => v.toFixed(2))}`);
  // From about 8 mph (4 yards a second) it stands straight out, downwind,
  // whichever way that is.
  for (const [wx, wy] of [[-7, 0], [7, 0], [0, 9], [5, -5], [-4, -3]]) {
    const sp = Math.hypot(wx, wy);
    let reach = 0;
    let side = 0;
    for (let k = 0; k < 40; k++) {
      const e = end({ x: wx, y: wy }, k * 0.11, 1);
      assert.ok(Math.abs(e[2]) < 1e-9, "level");
      // How far out along the wind, and how far to the side of it.
      reach += (e[0] * wx + e[1] * wy) / sp / 40;
      side = Math.max(side, Math.abs((e[0] * wy - e[1] * wx) / sp));
    }
    assert.ok(Math.abs(reach - 4) < 0.05, `wind (${wx}, ${wy}): it reaches ${reach.toFixed(2)} of its 4 yards downwind`);
    assert.ok(side > 0.25 && side < 0.8, `and waves ${side.toFixed(2)} yards either side`);
  }
  // Two flags side by side aren't in step.
  assert.ok(Math.abs(end({ x: 6, y: 0 }, 1, 0)[1] - end({ x: 6, y: 0 }, 1, 1.7)[1]) > 0.1);
  // The harder it blows the faster it waves: more turns in the same time.
  const turns = (wind) => {
    let n = 0;
    let was = 0;
    for (let k = 0; k < 600; k++) {
      const v = end(wind, k / 60)[1];
      if (k && Math.sign(v) !== Math.sign(was)) n++;
      was = v;
    }
    return n;
  };
  assert.ok(turns({ x: 11, y: 0 }) > turns({ x: 5, y: 0 }) * 1.4);
});

test("the wedge of his eyes is laid on the turf from every camera but his own helmet", async () => {
  const { eyeWedgeShown } = await js("gameday/scene.js");
  // A quarterback in play with his eyes on a man, as the simulation keeps him.
  const s = { phase: "live", qb: { id: "QB" }, qbEyes: { id: "X", angle: 1.2, stare: 0.4 } };
  // From the broadcast camera, the film camera and the top-down game (no
  // one's helmet), and from another player's helmet, it is there.
  assert.equal(eyeWedgeShown(s), true);
  assert.equal(eyeWedgeShown(s, { eyes: undefined }), true);
  assert.equal(eyeWedgeShown(s, { eyes: "X" }), true);
  // From his own helmet it is not: its point is under the camera there, and
  // each side of it would be a straight edge up the picture.
  assert.equal(eyeWedgeShown(s, { eyes: "QB" }), false);
  // As before from any camera: not in the huddle, not with the fog on, not
  // after the whistle, not while he is blind, and not before he has looked.
  assert.equal(eyeWedgeShown(s, { huddle: true }), false);
  assert.equal(eyeWedgeShown(s, { fog: true }), false);
  assert.equal(eyeWedgeShown({ ...s, phase: "dead" }), false);
  assert.equal(eyeWedgeShown({ ...s, blind: true }), false);
  assert.equal(eyeWedgeShown({ ...s, qbEyes: null }), false);
  for (const phase of ["presnap", "live", "air"]) assert.equal(eyeWedgeShown({ ...s, phase }), true, `during ${phase}`);
});

test("art on the turf faces up: rings, discs, lines and the eye wedge are all drawn from above", async () => {
  const { createTurfArt } = await js("gameday/turf-art.js");
  const art = createTurfArt();
  // Triangles facing up and down in what was just drawn.
  const faces = (draw) => {
    art.begin();
    draw();
    art.end();
    const g = art.mesh.geometry;
    const pos = g.getAttribute("position").array;
    const idx = g.getIndex().array;
    let up = 0;
    let down = 0;
    for (let i = 0; i < g.drawRange.count; i += 3) {
      const [a, b, c] = [idx[i] * 3, idx[i + 1] * 3, idx[i + 2] * 3];
      const cross = (pos[b] - pos[a]) * (pos[c + 1] - pos[a + 1]) - (pos[b + 1] - pos[a + 1]) * (pos[c] - pos[a]);
      if (cross > 1e-9) up++;
      else if (cross < -1e-9) down++;
    }
    return { up, down };
  };
  for (const [name, draw, least] of [
    ["a ring (the key defender, a hovered receiver, where the ball lands, a note on the tape)", () => art.ring(10, 20, 1.4, 0.12, "#ffd600", 0.9), 60],
    ["part of a ring (the pocket clock)", () => art.ring(10, 20, 1.35, 0.17, "#3ddc84", 0.95, 40, 1.35, 0.4), 28],
    ["an oval ring (a zone after the play)", () => art.ring(10, 20, 6, 0.12, "#5aa0ff", 0.75, 40, 4), 70],
    ["a disc", () => art.disc(10, 20, 2, "#ffffff", 1), 20],
    ["a route", () => art.line([{ x: 0, y: 0 }, { x: 3, y: 4 }, { x: -2, y: 8 }], "#ffffff", 0.3, 1, null, 1), 5],
    ["a dashed route running back toward the line", () => art.line([{ x: 0, y: 0 }, { x: -3, y: -4 }], "#ffffff", 0.3, 1, [0.5, 0.5]), 6],
    ["the eye wedge", () => art.wedge(10, 20, 1.2, 0.16, 16, "#ffffff", 0.2), 1],
    ["a field gain band (forward gain)", () => art.rect(0, 25, 53.3, 41, "#58c8ff", 0.11, 0.25), 2],
    ["a field loss band (y0 > y1)", () => art.rect(0, 25, 53.3, 18, "#ff4d4d", 0.11, 0.25), 2],
  ]) {
    const f = faces(draw);
    assert.equal(f.down, 0, `${name}: ${f.down} of its triangles face the turf and would not be drawn`);
    assert.ok(f.up >= least, `${name}: ${f.up} triangles`);
  }
});

test("bodies: drawn between simulation steps, a player is led toward where the next step puts him", async () => {
  const m = await load();
  const { aheadX, aheadY } = m.motion;
  const DT = m.engine.DT;
  const p0 = { x: 10, y: 20, vx: 3, vy: -6 };
  assert.deepEqual([aheadX(p0, 0), aheadY(p0, 0)], [10, 20]);
  assert.deepEqual([aheadX(p0, 0.01), aheadY(p0, 0.01)], [10.03, 19.94]);
  assert.deepEqual([aheadX({ x: 1, y: 2 }, 0.01), aheadY({ x: 1, y: 2 }, 0.01)], [1, 2]);
  // Through whole plays: led a full step on, he is where the next step has
  // him, give or take a finger's width, and closer than if he had been left
  // where he was. (The rare exceptions are the step a rusher runs into his
  // blocker, and the ball carrier at the catch and the tackle.)
  let moving = 0;
  let closer = 0;
  let near = 0;
  let sum = 0;
  for (const setup of [snapSetup(m), snapSetup(m, { seed: 7, formation: "gunDoubles", concept: "texas", coverage: "cover1Dog", auto: true })]) {
    const state = m.engine.createSnap(setup);
    m.engine.command(state, { type: "snap" });
    let thrown = false;
    for (let i = 0; i < 900 && state.phase !== "dead"; i++) {
      if (!thrown && state.phase === "live" && state.t >= 1.5) {
        m.engine.command(state, { type: "throw", id: state.reads[0].id, throwType: "bullet" });
        thrown = true;
      }
      const all = [...state.offense, ...state.defense];
      const before = all.map((p) => [p.x, p.y, aheadX(p, DT), aheadY(p, DT)]);
      m.engine.step(state);
      all.forEach((p, k) => {
        const [x, y, lx, ly] = before[k];
        const stayed = Math.hypot(x - p.x, y - p.y);
        if (stayed < 0.01) return;
        const led = Math.hypot(lx - p.x, ly - p.y);
        moving++;
        sum += led;
        if (led < stayed) closer++;
        if (led < 0.05) near++;
      });
    }
  }
  assert.ok(moving > 3000, "players moved");
  assert.ok(sum / moving < 0.01, `led players were ${(sum / moving).toFixed(4)} yd off on average`);
  assert.ok(closer / moving > 0.97, `leading helped only ${((closer / moving) * 100).toFixed(1)}% of the time`);
  assert.ok(near / moving > 0.99, `only ${((near / moving) * 100).toFixed(1)}% of led players were within 0.05 yd`);
});

test("bodies: on a screen the linemen hold their blocks, let go and run, and block again out in front", async () => {
  const m = await load();
  // A screen that is caught and run a good way behind its blockers: six
  // yards, far enough for them to let go, run and block again. (It asked
  // for eight. Of 120 seeds of this screen two went eight yards, and with
  // the defense's deep men coming up at the sticks none goes past seven
  // and a half: what it found was the one or two luckiest.)
  const setup = { los: 35, formation: "gunTrey", concept: "rbScreen", kill: "stick", coverage: "cover3", auto: true };
  const press = pressOnce(m, { at: 1.4, route: "screen", type: "touch" });
  // (On the measured bodies a lineman's block out in front runs out, and
  // some screens are run with none: one with a block is wanted.)
  const { measuredScreen } = await js("gameday/screen-pace.js");
  const lineBlocks = (st) => (st.blocks || []).filter((b) => b.kind === "screen");
  const heldFor = (st) => lineBlocks(st).reduce((sum, b) => sum + ((b.t1 ?? st.t) - b.t0), 0);
  const seed = seedWhere(m, setup, press, (st) => st.result.kind === "complete" && st.result.yards >= 6 && (!measuredScreen(st) || heldFor(st) >= 0.6));
  const state = m.engine.createSnap(snapSetup(m, { ...setup, seed }));
  const motion = m.motion.createMotion();
  const poses = new Map();
  let now = 0;
  const each = (ctx) => {
    for (const p of [...state.offense, ...state.defense]) poses.set(p.id, motion.pose(p, ctx, now));
    now += 1 / 60;
  };
  const apart = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  for (let i = 0; i < 20; i++) each({ state, huddle: false, fallers: null, deadFor: 0, replay: false, snap: i === 0 });
  m.engine.command(state, { type: "snap" });
  const back = state.offense.find((p) => p.routeKey === "screen");
  assert.ok(back, "someone runs the screen");
  const mem = {};
  const seen = { held: 0, ran: 0, blocked: 0 };
  let turned = 0;
  let astray = 0;
  const measured = measuredScreen(state);
  const beaten = new Set();
  for (let i = 0; i < 1200 && state.phase !== "dead"; i++) {
    press(state, mem);
    m.engine.step(state);
    each({ state, huddle: false, fallers: null, deadFor: 0, replay: false, snap: false });
    for (const p of state.offense) {
      const sb = p.screenBlock;
      if (p.pos !== "OL" || !sb) continue;
      const o = poses.get(p.id);
      const who = `${p.id} at ${state.t.toFixed(2)} s`;
      if (!sb.released) {
        // Selling the pass: set to block like the rest of the line.
        if (state.t > 0.5) {
          assert.equal(o.kind, "block", who);
          seen.held++;
        }
        // (Turned to a rusher who beat him before the line let go.)
        if (measured && apart(o.face, Math.PI / 2) >= 1.75) beaten.add(p.id);
        else beaten.delete(p.id);
        continue;
      }
      const since = state.t - state.screen.releasedAt;
      const man = sb.engaged ? state.byId[sb.engaged] : null;
      const speed = Math.hypot(p.vx, p.vy);
      // As he lets his rusher go he is still drifting back; he doesn't turn
      // his back on the play for it.
      if (since < 0.6 && !beaten.has(p.id)) turned = Math.max(turned, apart(o.face, Math.PI / 2));
      // On his way to the wall he is a runner, facing the way he goes.
      // (Off a block that ran out with the ball gone by, he has a second
      // to come right round at a lineman's rate.)
      const off = measured && lineBlocks(state).some((b) => b.by === p.id && b.t1 !== null && state.t - b.t1 < 1);
      if (!man && !off && speed > 3 && since > 0.8) {
        assert.equal(o.kind, "run", who);
        astray = Math.max(astray, apart(o.face, Math.atan2(p.vy, p.vx)));
        seen.ran++;
      }
      // With a man in front of him he is a blocker again.
      if (man && Math.hypot(man.x - p.x, man.y - p.y) < 1.5 && o.kind === "block") seen.blocked++;
    }
  }
  assert.equal(state.result.kind, "complete");
  assert.ok(seen.held > 60 && seen.ran > 60 && seen.blocked > 20, `seed ${seed}: the line held, ran and blocked (${JSON.stringify(seen)})`);
  // (Sideways along the line, on his way to the wall, is as far as he turns.)
  assert.ok(turned < 1.75, `seed ${seed}: a lineman just let go was drawn turned ${turned.toFixed(2)} rad from downfield`);
  assert.ok(astray < 0.5, `a lineman running to the wall was drawn ${astray.toFixed(2)} rad off the way he ran`);
});

test("bodies: once the ball is out and his rusher has shed him, a lineman stops blocking and jogs after it", async () => {
  const m = await load();
  // A deep ball that is caught: it is in the air long enough for a rusher
  // to shed his man and the line to set off after it.
  const setup = { los: 35, formation: "gunTrips", concept: "verts", kill: "stick", coverage: "cover3", auto: true };
  const press = pressOnce(m, { at: 3.0, read: 0, type: "lob" });
  const seed = seedWhere(m, setup, press, (st) => st.result.kind === "complete" && st.ball.T > 2.3);
  const state = m.engine.createSnap(snapSetup(m, { ...setup, seed }));
  const motion = m.motion.createMotion();
  const poses = new Map();
  let now = 0;
  const each = (ctx) => {
    for (const p of [...state.offense, ...state.defense]) poses.set(p.id, motion.pose(p, ctx, now));
    now += 1 / 60;
  };
  const apart = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  for (let i = 0; i < 20; i++) each({ state, huddle: false, fallers: null, deadFor: 0, replay: false, snap: i === 0 });
  m.engine.command(state, { type: "snap" });
  const mem = {};
  const seen = { locked: 0, jogging: 0 };
  let astray = 0;
  const going = new Map();
  for (let i = 0; i < 1200 && state.phase !== "dead"; i++) {
    press(state, mem);
    m.engine.step(state);
    each({ state, huddle: false, fallers: null, deadFor: 0, replay: false, snap: false });
    if (state.phase !== "air") continue;
    for (const p of state.offense) {
      if (p.pos !== "OL") continue;
      const o = poses.get(p.id);
      const who = `${p.id} at ${state.t.toFixed(2)} s`;
      const man = p.block && p.block.rusherId ? state.byId[p.block.rusherId] : null;
      const locked = !!(man && man.rush && man.rush.phase === "engaged" && man.rush.blockerId === p.id);
      if (locked) {
        // Still locked up after the throw: still a blocker.
        assert.equal(o.kind, "block", who);
        seen.locked++;
        continue;
      }
      // Let go: not set to block any more, and jogging the way he goes.
      assert.notEqual(o.kind, "block", who);
      const speed = Math.hypot(p.vx, p.vy);
      // (He has 0.6 s to come round from when he gets going.)
      if (speed <= 1) going.delete(p.id);
      else if (!going.has(p.id)) going.set(p.id, state.t);
      if (speed > 2 && state.t - state.ball.releaseT > 1.2 && state.t - going.get(p.id) > 0.6) {
        assert.equal(o.kind, "run", who);
        astray = Math.max(astray, apart(o.face, Math.atan2(p.vy, p.vx)));
        seen.jogging++;
      }
    }
  }
  assert.equal(state.result.kind, "complete");
  assert.ok(seen.locked > 50 && seen.jogging > 200, `seed ${seed}: linemen were locked up, then jogged (${JSON.stringify(seen)})`);
  assert.ok(astray < 0.35, `a jogging lineman was drawn ${astray.toFixed(2)} rad off the way he went`);
});

// The calls the catch ease is tried on, [concept, formation, los], and when
// the ball is thrown. (The verticals from near the goal line: a catch in
// the end zone ends the play on the same step.)
const CATCH_CALLS = { at: 2, calls: [["verts", "gunTrips", 92], ["spacing", "gunTrips", 35], ["stick", "gunTrips", 35]] };

test("the catch: the receiver is drawn easing onto the ball instead of jumping to it", async () => {
  const m = await load();
  const { createCatchEase } = m.motion;
  const DT = m.engine.DT;
  let reaches = 0;
  let onTheWhistle = 0;
  for (const [concept, formation, los] of CATCH_CALLS.calls) {
    for (let seed = 1; seed <= 30; seed++) {
      const state = m.engine.createSnap(snapSetup(m, { seed, los, formation, concept, kill: concept === "stick" ? "verts" : "stick", coverage: ["cover3", "cover1", "cover2"][seed % 3], auto: true }));
      m.engine.command(state, { type: "snap" });
      const ease = createCatchEase();
      const drawnAt = new Map();
      let thrown = false;
      let now = 0;
      let deadFor = 0;
      let hop = 0;
      let worst = 0;
      let onTheCatch = 0;
      let caughtAt = -1;
      // The picture's frames: one a step while the play runs, then on for
      // a third of a second after the whistle.
      for (let i = 0; i < 1300; i++) {
        if (state.phase === "dead") {
          deadFor += DT;
          if (deadFor > 0.5) break;
        } else {
          if (!thrown && state.phase === "live" && state.t >= CATCH_CALLS.at && state.reads.length) {
            m.engine.command(state, { type: "throw", id: state.reads[seed % state.reads.length].id, throwType: "bullet" });
            thrown = true;
          }
          m.engine.step(state);
        }
        now += DT;
        const e = ease.update(state, { now, lead: 0, replay: false, deadFor });
        const cf = state.catchFrom;
        const justCaught = cf && caughtAt < 0;
        if (justCaught) {
          caughtAt = now;
          hop = Math.hypot(state.catchPoint.x - cf.x, state.catchPoint.y - cf.y);
          if (state.phase === "dead") onTheWhistle++;
        }
        for (const p of state.offense) {
          const at = [p.x + (e && e.id === p.id ? e.dx : 0), p.y + (e && e.id === p.id ? e.dy : 0)];
          const was = drawnAt.get(p.id);
          if (cf && p.id === cf.id && was) {
            const moved = Math.hypot(at[0] - was[0], at[1] - was[1]);
            worst = Math.max(worst, moved);
            if (justCaught) onTheCatch = moved;
          }
          drawnAt.set(p.id, at);
        }
        // Well after the catch he is drawn where the simulation has him.
        if (caughtAt >= 0 && now - caughtAt > 0.35) assert.equal(e, null, `${concept} seed ${seed}`);
      }
      if (hop < 0.3) continue;
      reaches++;
      // The simulation moved him `hop` in one step. Drawn, the frame of
      // the catch moves him no more than a stride, and no frame after it
      // more than a stride plus an ease of 9 yd/s.
      assert.ok(onTheCatch < 0.2, `${concept} seed ${seed}: a ${hop.toFixed(2)} yd reach was drawn as a ${onTheCatch.toFixed(2)} yd step on the catch`);
      assert.ok(worst < 0.33, `${concept} seed ${seed}: a ${hop.toFixed(2)} yd reach was drawn with a ${worst.toFixed(2)} yd step`);
    }
  }
  assert.ok(reaches >= 8, `only ${reaches} reaches of 0.3 yd or more in ninety snaps`);
  assert.ok(onTheWhistle >= 2, `only ${onTheWhistle} catches ended the play on the same step`);

  // On the teach tape the simulation's clock stands still: the ease runs
  // from the frame the ball is first shown caught, at the tape's half speed.
  const tape = { catchFrom: { id: "o_X", x: 10, y: 40, t: 2 }, catchPoint: { x: 11, y: 40 }, ball: { state: "air" }, t: 9, phase: "dead" };
  const ease = createCatchEase();
  assert.equal(ease.update(tape, { now: 1, replay: true }), null);
  tape.ball.state = "carried";
  const first = ease.update(tape, { now: 1.02, replay: true });
  assert.ok(first && first.id === "o_X" && first.dx < -0.95 && first.dx >= -1, "on the frame of the catch he is still where his body was");
  const mid = ease.update(tape, { now: 1.02 + 1 / 6, replay: true });
  assert.ok(mid && Math.abs(mid.dx + 0.5) < 0.02, "half way through he is half way there");
  assert.equal(ease.update(tape, { now: 1.02 + 1 / 3 + 0.01, replay: true }), null);
});

// A snap of one call, run the way the game runs its own, with every player
// posed each step. `press` is when and to whom the ball is called for.
function playCall(m, setup, press, visit) {
  const state = m.engine.createSnap(snapSetup(m, { los: 35, kill: "stick", coverage: "cover3", auto: true, ...setup }));
  const motion = m.motion.createMotion();
  const poses = new Map();
  let now = 0;
  const each = (ctx) => {
    for (const p of [...state.offense, ...state.defense]) poses.set(p.id, motion.pose(p, ctx, now));
    now += 1 / 60;
  };
  for (let i = 0; i < 20; i++) each({ state, huddle: false, fallers: null, deadFor: 0, replay: false, snap: i === 0 });
  m.engine.command(state, { type: "snap" });
  const to = press ? state.offense.find((p) => p.routeKey === press.route) : null;
  if (press) assert.ok(to, `someone runs the ${press.route}`);
  let pressed = false;
  for (let i = 0; i < 1200 && state.phase !== "dead"; i++) {
    if (press && !pressed && state.phase === "live" && state.t >= press.at) {
      m.engine.command(state, { type: "throw", id: to.id, throwType: press.type });
      pressed = true;
    }
    m.engine.step(state);
    each({ state, huddle: false, fallers: null, deadFor: 0, replay: false, snap: false });
    visit(state, poses, now);
  }
  // One more look at the whistle.
  each({ state, huddle: false, fallers: null, deadFor: 0, replay: false, snap: false });
  visit(state, poses, now);
  return state;
}

test("the shovel option: he rides the mesh, the back steps in to it, and the flip is drawn as a flip", async () => {
  const m = await load();
  const { isFlip, ballHolder, createMeshEase } = m.motion;
  const { plannedMesh } = await js("gameday/option-mesh.js");
  const seen = { ride: 0, mesh: 0, flip: 0, low: 0, reach: 0 };
  let highest = 0;
  let caughtAt = 0;
  let closest = Infinity;
  let stepped = 0;
  const ease = createMeshEase();
  const shovel = { los: 35, kill: "stick", auto: true, formation: "gunTrey", concept: "shovel", coverage: "cover1" };
  const flip = { at: 0.5, route: "shovel", type: "bullet" };
  const caught = seedWhere(m, shovel, pressOnce(m, flip), (st) => st.result.kind === "complete");
  const flipped = playCall(m, { ...shovel, seed: caught }, flip, (state, poses, now) => {
    const qb = poses.get(state.qb.id);
    const back = state.offense.find((p) => p.routeKey === "mesh");
    const te = state.offense.find((p) => p.routeKey === "shovel");
    const e = ease.update(state, now);
    if (state.phase === "live" && state.ball.state === "held" && state.t > 0.2) {
      // Riding, right up to the flip, whenever the flip was called for.
      assert.equal(qb.kind, "ride", `the quarterback at ${state.t.toFixed(2)} s`);
      assert.equal(poses.get(back.id).kind, "mesh", `the back at ${state.t.toFixed(2)} s`);
      seen.ride++;
      seen.mesh++;
      // (On the measured clock he runs through the mesh himself.)
      const own = plannedMesh(state);
      if (own) assert.equal(e, null, "the back is drawn where he runs");
      else assert.ok(e && e.id === back.id, "the back is drawn stepping in");
      const [dx, dy] = own ? [0, 0] : [e.dx, e.dy];
      const gap = Math.hypot(state.qb.x - back.x - dx, state.qb.y - back.y - dy);
      closest = Math.min(closest, gap);
      stepped = Math.max(stepped, Math.hypot(dx, dy));
    }
    if (state.ball.state === "air") {
      assert.ok(isFlip(state));
      // Flipped from the hip: the simulation keeps it low, and it is drawn
      // where the simulation has it.
      assert.ok(state.ball.releaseZ <= 1.05, `released at ${state.ball.releaseZ} yd`);
      highest = Math.max(highest, state.ball.z);
      caughtAt = state.ball.catchZ;
      seen.low++;
      assert.notEqual(qb.kind, "throw");
      assert.notEqual(qb.kind, "load");
      if (state.t - state.throwInfo.t < 0.45) {
        assert.equal(qb.kind, "flip");
        seen.flip++;
      }
      if (poses.get(te.id).kind === "catch") seen.reach++;
    }
  });
  assert.equal(flipped.result.kind, "complete");
  assert.ok(seen.ride > 40 && seen.flip > 10 && seen.low > 10 && seen.reach > 5, JSON.stringify(seen));
  // (It comes up to his chest and no higher.)
  assert.ok(caughtAt <= 1.5 && highest < caughtAt + 0.1, `the flip rose to ${highest.toFixed(2)} yd`);
  if (plannedMesh(flipped)) {
    assert.ok(closest > 0.6 && closest < 1, `the back ran ${closest.toFixed(2)} yd from the quarterback`);
    // A meeting planned wider than an arm's reach still draws him in, by
    // no more than it is too wide.
    const back = flipped.offense.find((p) => p.routeKey === "mesh");
    const wide = Object.assign(Object.create(flipped), { mesh: { ...flipped.mesh, x: flipped.mesh.qx + 1.15, y: flipped.mesh.qy }, phase: "dead", rpoGave: true, carrier: null, result: { kind: "run" } });
    back.x = flipped.qb.x + 1.6;
    back.y = flipped.qb.y;
    const other = createMeshEase();
    let e = null;
    for (let f = 0; f < 60; f++) e = other.update(wide, f / 60);
    assert.ok(e && Math.abs(Math.hypot(e.dx, e.dy) - 0.2) < 0.01, "drawn in by what the plan leaves over");
  } else assert.ok(stepped > 0.3 && closest > 0.9, `the back stepped in ${stepped.toFixed(2)} yd, to ${closest.toFixed(2)} yd from the quarterback`);

  // No press: the ball rides to the back, and at the whistle he has it.
  const given = playCall(m, { ...shovel, seed: seedWhere(m, shovel, null, (st) => st.result.kind === "run") }, null, (state, poses) => {
    if (state.phase !== "dead") return;
    const back = state.offense.find((p) => p.routeKey === "mesh");
    assert.equal(ballHolder(state), back);
    assert.equal(poses.get(back.id).kind, "mesh");
    assert.equal(poses.get(back.id).grip, "both");
  });
  assert.equal(given.result.kind, "run");

  // An ordinary pass is thrown: where the simulation has it.
  const pass = m.engine.createSnap(snapSetup(m, { seed: 11, los: 35, formation: "gunTrips", concept: "verts", kill: "stick", coverage: "cover3", auto: true }));
  m.engine.command(pass, { type: "snap" });
  for (let i = 0; i < 400 && pass.ball.state !== "air"; i++) {
    if (pass.t >= 1.6 && !pass.throwQueue) m.engine.command(pass, { type: "throw", id: pass.reads[0].id, throwType: "bullet" });
    m.engine.step(pass);
  }
  assert.equal(pass.ball.state, "air");
  assert.equal(isFlip(pass), false);
  assert.ok(pass.ball.releaseZ > 2);
});

test("an incompletion: the ball comes down to the turf, bounces and lies still, instead of hanging where it was missed", async (t) => {
  const m = await load();
  // The fall drawn without solid bodies; the next test has the other.
  const { SOLID } = await js("sim/solid.js");
  const solid = SOLID.on;
  SOLID.on = false;
  t.after(() => { SOLID.on = solid; });
  const { deadBall } = m.motion;
  const WHYS = ["off target", "overthrown", "broken up", "dropped"];
  const ended = {};
  let spare = null; // another miss nobody touched
  // Plays a throw until it is caught or missed. `how.at(state)`: when to
  // throw; `how.pick(men)`: to whom; `how.away`: with his eyes on the man
  // farthest across from him; `how.deeper`: yards past him. `other`: one
  // of the later throws, kept only when it flies about as long as the
  // first ones do.
  const end = (setup, { at = () => 1.7, pick = (men) => men[0], type, away = false, deeper = 0 } = {}, other = false) => {
    const state = m.engine.createSnap(snapSetup(m, { los: 35, auto: !away, ...setup }));
    m.engine.command(state, { type: "snap" });
    const men = state.reads.map((r) => state.byId[r.id]);
    const to = pick(men), when = at(state);
    if (away) m.engine.command(state, { type: "look", id: men.reduce((a, b) => (Math.abs(b.x - to.x) > Math.abs(a.x - to.x) ? b : a)).id });
    let thrown = false;
    for (let i = 0; i < 900 && (state.phase === "live" || state.phase === "air"); i++) {
      if (!thrown && state.phase === "live" && state.t >= when) {
        const cmd = { type: "throw", id: to.id, throwType: type || m.engine.autoThrowType(state, to) };
        if (deeper) cmd.offset = { x: 0, y: deeper };
        thrown = m.engine.command(state, cmd);
      }
      m.engine.step(state);
    }
    const why = state.result && state.result.kind === "incomplete" ? state.result.why : "";
    if (other && !(state.ball.T > 0.5 && state.ball.T < 1.5)) return;
    if (WHYS.includes(why) && !ended[why]) ended[why] = state;
    else if (!spare && (why === "off target" || why === "uncatchable")) spare = state;
  };
  const missing = () => WHYS.some((why) => !ended[why]);
  // The first snap that ends each way, across a few calls and seeds.
  const calls = [
    { formation: "gunTrips", concept: "stick", kill: "verts", coverage: "cover3" },
    { formation: "gunDoubles", concept: "smash", kill: "stick", coverage: "cover1" },
    { formation: "gunTrips", concept: "verts", kill: "stick", coverage: "cover3" },
    { formation: "gunTrips", concept: "stick", kill: "verts", coverage: "cover1" },
    { formation: "gunTrips", concept: "verts", kill: "stick", coverage: "cover2" },
  ];
  for (let seed = 1; seed <= 80 && WHYS.some((why) => why !== "overthrown" && !ended[why]); seed++) {
    for (const call of calls) end({ ...call, seed });
  }
  // Still short of one: other moments, off the drop, to the deepest man
  // and others, with his eyes elsewhere, and then aimed past him.
  const top = (s) => (s.clock ? s.clock.dropEnd : 1.5);
  const deepest = (men) => men.reduce((a, b) => (b.y > a.y ? b : a));
  const shots = [
    { formation: "gunTrips", concept: "texas", kill: "stick" },
    { formation: "gunTrips", concept: "verts", kill: "stick" },
    { formation: "gunTrips", concept: "paBoot", kill: "stick" },
    { formation: "gunTrips", concept: "dagger", kill: "stick" },
    { formation: "gunDoubles", concept: "smash", kill: "stick" },
  ];
  const ways = [
    (k) => ({ at: (s) => top(s) * (0.4 + 0.1 * k), pick: deepest, type: "bullet", away: true }),
    (k) => ({ at: (s) => top(s) * (0.5 + 0.1 * k), pick: (men) => men[k % men.length], type: "touch", away: true }),
  ];
  const past = [
    (k) => ({ at: (s) => top(s) * (0.6 + 0.1 * k), pick: deepest, type: "bullet", deeper: 6 }),
    (k) => ({ at: (s) => top(s) * (0.5 + 0.1 * k), pick: (men) => men[k % men.length], type: "bullet", deeper: 9 }),
  ];
  for (const [tries, budget] of [[ways, 40], [past, 40]]) {
    for (let n = 0; n < budget && missing(); n++) {
      const k = Math.floor(n / tries.length) % 4;
      end({ ...shots[n % shots.length], coverage: ["cover1", "cover2", "cover3"][n % 3], seed: 100 + n }, tries[n % tries.length](k), true);
    }
  }
  // With none to be had, another miss nobody touched stands in for it.
  if (!ended.overthrown && spare) {
    spare.result = { ...spare.result, why: "overthrown" };
    ended.overthrown = spare;
  }
  const far = {};
  for (const why of WHYS) {
    const state = ended[why];
    assert.ok(state, `a snap that ends ${why}`);
    assert.equal(state.result.why, why);
    assert.equal(state.ball.state, "dead");
    const b = state.ball;
    assert.ok(b.z > 0.8, "the simulation leaves it up where it was missed");
    // At the whistle it is where the simulation has it.
    const at0 = { ...deadBall(state, 0) };
    assert.deepEqual([at0.x, at0.y, at0.z], [b.x, b.y, b.z]);
    let prev = at0;
    let landed = null;
    let top = at0.z;
    for (let k = 1; k <= 300; k++) {
      const since = k / 60;
      const d = { ...deadBall(state, since) };
      assert.ok(d.z >= 0.12 - 1e-9, "never under the turf");
      // No jump from one picture to the next.
      assert.ok(Math.hypot(d.x - prev.x, d.y - prev.y, d.z - prev.z) < 0.5, `${why}: it moved ${Math.hypot(d.x - prev.x, d.y - prev.y, d.z - prev.z).toFixed(2)} yd in a frame at ${since.toFixed(2)} s`);
      assert.ok(Math.abs(d.tumble - prev.tumble) < 0.4, "nor in how it has turned");
      if (landed === null && d.z <= 0.13) landed = since;
      top = Math.max(top, d.z);
      prev = d;
    }
    assert.ok(landed !== null && landed < 1.2, `${why}: down in ${landed} s`);
    assert.ok(top < b.z + 0.25, "it doesn't climb");
    // Still, and lying flat.
    const rest = { ...deadBall(state, 5) };
    const later = { ...deadBall(state, 9) };
    assert.ok(Math.abs(rest.z - 0.12) < 1e-6);
    assert.ok(Math.hypot(rest.x - later.x, rest.y - later.y) < 1e-3);
    assert.ok(Math.abs(Math.sin(rest.tumble)) < 1e-3, "it settles flat");
    far[why] = Math.hypot(rest.x - b.x, rest.y - b.y);
    assert.ok(far[why] < 12, `${why}: it came to rest ${far[why].toFixed(1)} yd on`);
  }
  // Off a hand it drops near him; one nobody touched keeps going.
  assert.ok(far.dropped < 2.5 && far["broken up"] < 2.5, JSON.stringify(far));
  assert.ok(far["off target"] > far.dropped + 1 && far.overthrown > far.dropped + 1, JSON.stringify(far));
});

test("an incompletion off a touch: the ball leaves the way the touch sent it, bounces and lies still", async () => {
  const m = await load();
  const { deadBall } = m.motion;
  const calls = [
    { formation: "gunTrips", concept: "stick", kill: "verts", coverage: "cover3" },
    { formation: "gunDoubles", concept: "smash", kill: "stick", coverage: "cover1" },
    { formation: "gunTrips", concept: "verts", kill: "stick", coverage: "cover3" },
  ];
  let seen = 0;
  for (let n = 0; n < 120 && seen < 4; n++) {
    const state = m.engine.createSnap(snapSetup(m, { los: 35, auto: true, ...calls[n % 3], seed: 1 + n }));
    m.engine.command(state, { type: "snap" });
    const press = pressOnce(m, { at: 1.7, read: n % 4 });
    const mem = {};
    for (let i = 0; i < 900 && state.phase !== "dead"; i++) { press(state, mem); m.engine.step(state); }
    const k = state.ballTouch;
    if (!state.result || state.result.kind !== "incomplete" || !k || !k.out) continue;
    seen++;
    const b = state.ball, what = `${k.kind} (snap ${n})`;
    const at0 = { ...deadBall(state, 0) };
    assert.ok(at0.loose, `${what}: loose at once`);
    assert.ok(Math.hypot(at0.x - b.x, at0.y - b.y, at0.z - b.z) < 0.25, `${what}: leaves from where it was touched`);
    const on = { ...deadBall(state, 0.1) };
    const pace = Math.hypot(k.out.vx, k.out.vy);
    assert.ok(Math.hypot(on.x - at0.x - k.out.vx * 0.1, on.y - at0.y - k.out.vy * 0.1) < 0.02 + 0.01 * pace, `${what}: goes the way it was sent`);
    let prev = at0, landed = null, hopped = false;
    for (let i = 1; i <= 300; i++) {
      const since = i / 60, d = { ...deadBall(state, since) };
      assert.ok(d.z >= 0.12 - 1e-9, "never under the turf");
      assert.ok(Math.hypot(d.x - prev.x, d.y - prev.y, d.z - prev.z) < 0.5, `${what}: no jump at ${since.toFixed(2)} s`);
      assert.ok(Math.abs(d.tumble - prev.tumble) < 0.4, `${what}: nor in how it has turned`);
      if (landed === null && d.z <= 0.2) landed = since;
      if (landed !== null && d.z > prev.z + 1e-6) hopped = true;
      prev = d;
    }
    assert.ok(landed !== null && landed < 1, `${what}: down in ${landed} s`);
    assert.ok(hopped, `${what}: bounces`);
    const rest = { ...deadBall(state, 1.15) }, later = { ...deadBall(state, 9) };
    assert.ok(Math.abs(rest.z - 0.12) < 1e-6);
    assert.ok(Math.hypot(rest.x - later.x, rest.y - later.y) < 1e-3, `${what}: still by the end of the tail`);
    assert.ok(Math.abs(Math.sin(rest.tumble)) < 1e-3, "it settles flat");
    assert.ok(Math.hypot(rest.x - b.x, rest.y - b.y) < 12, `${what}: comes to rest nearby`);
  }
  assert.ok(seen >= 3, `found ${seen} touches`);
});

// Calls on which men settle before the rush gets home.
const SETTLED_CALLS = [[{ formation: "gunDoubles", concept: "spacing", kill: "stick" }, ["hitch", "snag"]], [{ formation: "gunTrips", concept: "stick", kill: "verts" }, ["stick"]]];

test("the man the ball is thrown to keeps his chest to it while he works to it, and faces the way he runs at a run", async () => {
  const m = await load();
  const apart = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  // Plays a throw and follows the target: how far his drawn chest and the
  // simulation's facing are from the ball over its last 0.3 s, how fast he
  // is going, and how far he is drawn turning at the whistle. `at` null:
  // thrown a moment after he settles. `away`: the picture is shown him
  // with his back to the ball, as the simulation seldom turns him now.
  // `hold`: the rush is kept off the quarterback until he has settled.
  const follow = (setup, at, pick, { away = false, hold = false } = {}) => {
    const state = m.engine.createSnap(snapSetup(m, { los: 35, auto: true, ...setup }));
    const motion = m.motion.createMotion();
    const to = typeof pick === "string" ? state.offense.find((p) => p.routeKey === pick) : state.byId[state.reads[pick].id];
    let now = 0;
    const pose = () => {
      const ctx = { state, huddle: false, fallers: null, deadFor: 0, replay: false, snap: now === 0 };
      let mine = null;
      for (const p of [...state.offense, ...state.defense]) {
        const o = motion.pose(p, ctx, now);
        if (p === to) mine = o;
      }
      now += 1 / 60;
      return mine;
    };
    for (let i = 0; i < 20; i++) pose();
    m.engine.command(state, { type: "snap" });
    const out = { state, to, drawn: 0, sim: 0, speed: 0, kinds: new Set(), frames: 0, statusAtThrow: "", atWhistle: 0 };
    let thrown = false;
    let last = null;
    let satAt = null;
    let shown = to.facing;
    const look = () => {
      const was = to.facing;
      if (away && state.ball.from && (state.phase === "air" || state.phase === "dead")) to.facing = Math.atan2(to.y - state.ball.from.y, to.x - state.ball.from.x) + 0.3;
      shown = to.facing;
      const o = pose();
      to.facing = was;
      return o;
    };
    for (let i = 0; i < 900 && state.phase !== "dead"; i++) {
      if (hold && state.phase === "live") for (const d of state.defense) if (d.rush) d.down = 1;
      if (satAt === null && to.status === "settled") satAt = state.t;
      if (at === null && !thrown && state.t > 6) break;
      if (!thrown && state.phase === "live" && state.t >= (at ?? (satAt === null ? Infinity : satAt + 0.3))) {
        thrown = m.engine.command(state, { type: "throw", id: to.id, throwType: m.engine.autoThrowType(state, to) });
        if (thrown) out.statusAtThrow = to.status;
      }
      m.engine.step(state);
      const o = look();
      const b = state.ball;
      if (state.phase === "air" && b.T - (state.t - b.releaseT) < 0.3) {
        const from = Math.atan2(b.from.y - to.y, b.from.x - to.x);
        out.drawn = Math.max(out.drawn, apart(o.face, from));
        out.sim = Math.max(out.sim, apart(shown, from));
        out.speed = Math.max(out.speed, Math.hypot(to.vx, to.vy));
        out.kinds.add(o.kind);
        out.frames++;
        last = o.face;
      }
    }
    if (state.phase === "dead" && last !== null) for (let k = 0; k < 12; k++) out.atWhistle = Math.max(out.atWhistle, apart(look().face, last));
    return out;
  };

  // Texas against Cover 3: the back sits in the window on his angle route,
  // and the ball is thrown to him there, his back turned to it.
  let sat = null;
  for (let seed = 1; seed <= 40 && !sat; seed++) {
    const f = follow({ seed, formation: "gunTrips", concept: "texas", kill: "stick", coverage: "cover3" }, null, "angle", { away: true, hold: true });
    if (f.statusAtThrow === "settled" && f.frames > 10 && f.speed < 3.5 && f.sim > 2) sat = f;
  }
  assert.ok(sat, "a throw to the back sitting in his window, his back turned away from the ball");
  assert.ok(sat.drawn < 0.5, `he is drawn ${(sat.drawn * 57.3).toFixed(0)} degrees off the ball`);
  assert.ok(sat.kinds.has("catch"));
  if (sat.state.result.kind !== "complete") assert.ok(sat.atWhistle < 0.4, `and turns ${(sat.atWhistle * 57.3).toFixed(0)} degrees at the whistle`);

  // The same for anyone settled when the ball is thrown: never his back to it.
  let settled = 0;
  for (const [setup, picks] of SETTLED_CALLS) {
    for (const coverage of ["cover3", "cover2", "cover4"]) {
      for (let seed = 1; seed <= 3; seed++) {
        for (const pick of picks) {
          const f = follow({ ...setup, seed, coverage }, null, pick);
          if (f.statusAtThrow !== "settled" || !f.frames || f.speed > 3.5) continue;
          settled++;
          assert.ok(f.drawn < 0.9, `${setup.concept} ${coverage} seed ${seed}, ${f.to.id} (${f.to.routeKey}): drawn ${(f.drawn * 57.3).toFixed(0)} degrees off the ball`);
        }
      }
    }
  }
  assert.ok(settled >= 8, `${settled} throws to a settled man`);

  // A man at a run is left as the simulation has him: he runs away from the
  // ball and looks back for it.
  let deep = null;
  for (let seed = 1; seed <= 40 && !deep; seed++) {
    const f = follow({ seed, formation: "gunTrips", concept: "verts", kill: "stick", coverage: "cover3" }, 2.2, "go");
    if (f.frames > 10 && f.speed > 6.2) deep = f;
  }
  assert.ok(deep, "a deep ball to a man at a run");
  assert.ok(deep.drawn > 2 && Math.abs(deep.drawn - deep.sim) < 0.15, `running, his back is to the passer (drawn ${(deep.drawn * 57.3).toFixed(0)}, simulation ${(deep.sim * 57.3).toFixed(0)} degrees off)`);
});

test("the big result lettering sits in the stadium's band, clear of the ball carrier", async () => {
  const { bannerY, BAND } = await js("gameday/banner.js");
  const over = (y, size, k, gap = 0) => y + size / 2 + gap > k.top && y - size / 2 - gap < k.bottom;
  // A laptop: 720 high, the top bar 44 deep, the score strip 96, lettering
  // 108 high. The camera has the ball carrier a little under the middle.
  const desk = { h: 720, top: 44, bottom: 96, size: 108 };
  const carrier = { top: 330, bottom: 470 };
  // Where the game puts it (the middle of the stage) is on him.
  assert.ok(over(desk.h / 2, desk.size, carrier));
  const y = bannerY({ ...desk, keep: [carrier] });
  assert.equal(y, desk.h * BAND);
  assert.ok(!over(y, desk.size, carrier, 14));
  // That band is the top of the picture the broadcast camera keeps the play
  // out of (rigs.js: under 0.3 of the way down, 0.27 on a tall screen).
  assert.ok(y + desk.size / 2 < desk.h * 0.27, `it comes down to ${(y + desk.size / 2).toFixed(0)} of ${desk.h}`);
  assert.ok(y - desk.size / 2 >= desk.top, "it is under the top bar");
  // Nobody to keep off: the same place.
  assert.equal(bannerY({ ...desk }), y);

  // A man up in that band (a deep ball caught far off): it goes under him,
  // with the gap asked for, or over him if there is room there.
  const far = { top: 100, bottom: 190 };
  const under = bannerY({ ...desk, keep: [far] });
  assert.equal(under, 190 + 14 + 54);
  const low = { top: 180, bottom: 300 };
  const high = bannerY({ ...desk, top: 0, keep: [low] });
  assert.equal(high, 180 - 14 - 54);
  // Two of them, one over the other: clear of both.
  const pair = [{ top: 90, bottom: 200 }, { top: 150, bottom: 290 }];
  const two = bannerY({ ...desk, keep: pair });
  for (const k of pair) assert.ok(!over(two, desk.size, k, 14), `at ${two} it is on the man from ${k.top} to ${k.bottom}`);

  // Wherever one man is, on a laptop or a phone held either way, it is off
  // him whenever the stage has room for both, and always inside the stage.
  for (const stage of [desk, { h: 640, top: 40, bottom: 150, size: 52 }, { h: 390, top: 36, bottom: 70, size: 76 }]) {
    const lo = stage.top + 14 + stage.size / 2;
    const hi = stage.h - stage.bottom - 14 - stage.size / 2;
    for (let top = 0; top < stage.h; top += 7) {
      for (const tall of [40, 90, 150]) {
        const k = { top, bottom: top + tall };
        const at = bannerY({ ...stage, keep: [k] });
        assert.ok(at >= lo - 1e-9 && at <= hi + 1e-9, `${at} is outside ${lo} to ${hi}`);
        const room = k.top - 14 - stage.size / 2 >= lo || k.bottom + 14 + stage.size / 2 <= hi;
        if (room) assert.ok(!over(at, stage.size, k, 13.99), `a ${stage.h} stage, a man from ${k.top} to ${k.bottom}: the lettering is at ${at}`);
      }
    }
  }
});

test("run out of bounds: he is drawn going over the sideline, and the man who ran him out stops at it", async () => {
  const m = await load();
  const { shoveEase } = m.motion;
  const W = 160 / 3;
  let state = null;
  for (const coverage of ["cover1", "cover2", "cover3"]) {
    for (let seed = 1; !state && seed <= 60; seed++) {
      const s = m.engine.createSnap(snapSetup(m, { seed, los: 35, formation: "gunTrips", concept: "bubbleScreen", kill: "stick", coverage, auto: true }));
      m.engine.command(s, { type: "snap" });
      let thrown = false;
      for (let i = 0; i < 1200 && s.phase !== "dead"; i++) {
        if (!thrown && s.phase === "live" && s.t >= 0.6) thrown = m.engine.command(s, { type: "throw", id: s.reads[0].id, throwType: "bullet" });
        m.engine.step(s);
      }
      if (s.result.oob) state = s;
    }
  }
  assert.ok(state, "a snap where the ball carrier is run out of bounds");
  const c = state.byId[state.carrier];
  const d = state.byId[state.result.by];
  const edge = c.x < W / 2 ? -1 : 1;
  const line = edge < 0 ? 0 : W;
  assert.ok(Math.abs(c.x - line) < 3.1 && (c.x - line) * edge < 0, "the simulation leaves him just inside the line");
  const at = (who, since) => {
    const e = shoveEase(state, since).find((o) => o.id === who.id);
    return [who.x + e.dx, who.y + e.dy];
  };
  assert.deepEqual(at(c, 0), [c.x, c.y]);
  let prev = at(c, 0);
  for (let k = 1; k <= 60; k++) {
    const now = at(c, k / 60);
    assert.ok(Math.hypot(now[0] - prev[0], now[1] - prev[1]) < 0.25, "he doesn't jump");
    prev = now;
  }
  assert.ok((prev[0] - line) * edge > 0.7, `he ends ${((prev[0] - line) * edge).toFixed(2)} yd over the line`);
  assert.ok(prev[1] >= c.y, "and not behind where he went out");
  const stop = at(d, 1);
  assert.ok((stop[0] - line) * edge < 0, "the defender stays in bounds");
  assert.ok(Math.abs(stop[0] - prev[0]) < 3, "next to him");
  // Neither is slid there. Across the field he goes no faster than a man
  // runs for the sideline, he is never much faster than he was at the
  // whistle, and what shoveEase says his speed is, is the speed he is drawn
  // at.
  for (const who of [c, d]) {
    const had = Math.hypot(who.vx, who.vy);
    let was = at(who, 0);
    let top = 0;
    for (let k = 1; k <= 60; k++) {
      const now = at(who, k / 60);
      const across = Math.abs(now[0] - was[0]) * 60;
      const speed = Math.hypot(now[0] - was[0], now[1] - was[1]) * 60;
      assert.ok(across < 7.6, `${who.id} goes across at ${across.toFixed(1)} yd/s`);
      assert.ok(speed < Math.max(had, 5) + 1.5, `${who.id} is drawn at ${speed.toFixed(1)} yd/s; he had ${had.toFixed(1)}`);
      const e = shoveEase(state, (k - 0.5) / 60).find((o) => o.id === who.id);
      assert.ok(Math.abs(Math.hypot(e.vx, e.vy) - speed) < 0.3, `${who.id}: said ${Math.hypot(e.vx, e.vy).toFixed(2)} yd/s, drawn ${speed.toFixed(2)}`);
      top = Math.max(top, across);
      was = now;
    }
    assert.deepEqual(at(who, 1), at(who, 2), `${who.id} has stopped`);
    if (who === c) assert.ok(top > 3, "he is turned out, not walked out");
  }

  // His legs go on under him and he turns the way he is going; then he
  // stands.
  const motion = m.motion.createMotion();
  const ctx = (deadFor) => ({ state, huddle: false, fallers: null, deadFor, replay: false, snap: false });
  motion.pose(c, { ...ctx(0), snap: true }, 0, shoveEase(state, 0).find((o) => o.id === c.id));
  let turned = 0;
  let stepped = 0;
  let foot = null;
  let pose;
  for (let k = 1; k <= 90; k++) {
    pose = motion.pose(c, ctx(k / 60), k / 60, { ...shoveEase(state, k / 60).find((o) => o.id === c.id) });
    turned = Math.max(turned, Math.abs(Math.atan2(Math.sin(pose.face - c.facing), Math.cos(pose.face - c.facing))));
    if (foot && k < 30) stepped += Math.abs(pose.feet[0][0] - foot);
    foot = pose.feet[0][0];
    if (k < 20) assert.notEqual(pose.kind, "stand", `standing ${k} frames after the whistle`);
  }
  assert.ok(turned > 0.5, `he turns ${(turned * 57.3).toFixed(0)} degrees toward the sideline`);
  assert.ok(Math.cos(pose.face) * edge > 0.3, "and ends turned out of bounds");
  assert.ok(stepped > 0.5, `his foot swings ${stepped.toFixed(2)} yd in the half second after the whistle`);
  assert.equal(pose.kind, "carry");
  // Without it (the eased players before this), he stood where the whistle
  // found him: no stride.
  const plain = m.motion.createMotion();
  plain.pose(c, { ...ctx(0), snap: true }, 0);
  let slid = 0;
  foot = null;
  for (let k = 1; k < 30; k++) {
    const q = plain.pose(c, ctx(k / 60), k / 60);
    if (foot) slid += Math.abs(q.feet[0][0] - foot);
    foot = q.feet[0][0];
  }
  assert.ok(stepped > slid * 2, `${stepped.toFixed(2)} yd of stride running on, ${slid.toFixed(2)} standing`);
  // Nothing of the kind on any other play.
  const other = m.engine.createSnap(snapSetup(m, { seed: 2 }));
  assert.equal(shoveEase(other, 1), null);
});

test("a handoff's run, played out: the back takes it and runs, the line drives its men, and nobody rides a ball that is gone", async () => {
  const m = await load();
  const { createRunFilm } = await js("sim/run-film.js");
  const { ballHolder, createMeshEase, tackleEase } = m.motion;
  const { HANDOFF_LEAD } = await js("gameday/handoff-time.js");
  const apart = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  const seen = { took: 0, carried: 0, drove: 0, fought: 0, ridden: 0, apart: 0, downhill: 0, tackles: 0 };
  let longest = 0;
  // The Daily's handoffs are gives from the gun (an RPO, the shovel option),
  // with the back set beside the quarterback. On a called run from under
  // center he comes downhill for the ball from yards behind him.
  for (const [setup, seeds] of [
    [{ formation: "gunTrey", concept: "rpoStick" }, [1, 2, 3, 6, 8, 10]],
    [{ formation: "gunTrips", concept: "rpoSlants" }, [1, 2, 5]],
    [{ formation: "gunTrey", concept: "shovel", coverage: "cover1" }, [4]],
    [{ formation: "aceTwins", concept: "zoneRun", runType: "insideZone", called: true }, [6, 7]],
    [{ formation: "iPro", concept: "zoneRun", runType: "wideZone", called: true }, [2]],
  ]) {
    for (const seed of seeds) {
      const state = m.engine.createSnap(snapSetup(m, { los: 35, kill: "stick", coverage: "cover3", auto: true, ...setup, seed }));
      const motion = m.motion.createMotion();
      const ease = createMeshEase();
      const poses = new Map();
      let now = 0;
      const each = () => {
        const ctx = { state, huddle: false, fallers: null, deadFor: 0, replay: false, snap: now === 0 };
        for (const p of [...state.offense, ...state.defense]) {
          const o = motion.pose(p, ctx, now);
          // Everyone can be drawn: nothing in a pose is not a number. (On a
          // called run the simulation has no facing for the quarterback.)
          for (const v of [o.face, o.pelvisZ, o.pitch, o.twist, o.roll, ...o.feet.flat(), ...o.hands.flat()]) assert.ok(Number.isFinite(v), `${setup.concept} seed ${seed}: ${p.id} at ${state.t.toFixed(2)} s (${o.kind})`);
          poses.set(p.id, o);
        }
        now += 1 / 60;
        return ease.update(state, now);
      };
      for (let i = 0; i < 20; i++) each();
      m.engine.command(state, { type: "snap" });
      // No press: the ball rides to the back.
      for (let i = 0; i < 600 && state.phase !== "dead"; i++) {
        m.engine.step(state);
        each();
        if (state.phase === "live" && state.t > 0.2) {
          const rb = state.offense.find((p) => p.routeKey === "mesh");
          const gap = Math.hypot(state.qb.x - rb.x, state.qb.y - rb.y);
          if (!setup.called) {
            assert.equal(poses.get(state.qb.id).kind, "ride", `${setup.concept} seed ${seed}: the quarterback at ${state.t.toFixed(2)} s`);
            seen.ridden++;
          } else if (state.mesh && state.t < state.drop.mesh - HANDOFF_LEAD) {
            // (On the measured clock he waits, then builds up to it.)
            assert.notEqual(poses.get(state.qb.id).kind, "ride", "he doesn't reach for a back long before the handoff");
            const going = Math.hypot(rb.vx, rb.vy);
            if (going > 1) assert.equal(poses.get(rb.id).kind, "run");
            else assert.ok(["run", "stand"].includes(poses.get(rb.id).kind), poses.get(rb.id).kind);
            seen.apart++;
          } else if (!state.mesh && gap > 3.3) {
            assert.notEqual(poses.get(state.qb.id).kind, "ride", "he doesn't reach for a back who is still yards away");
            assert.equal(poses.get(rb.id).kind, "run");
            seen.apart++;
          } else if (gap < 3.1) {
            // The back is on him: the ball is out, and the back takes it on
            // the run, arms over it.
            assert.equal(poses.get(state.qb.id).kind, "ride", `the quarterback with the back ${gap.toFixed(1)} yd off`);
            if (gap < 1.6) assert.ok(apart(poses.get(state.qb.id).face, Math.atan2(rb.y - state.qb.y, rb.x - state.qb.x)) < 0.6, "turned to him");
            assert.equal(poses.get(rb.id).kind, "mesh");
            assert.equal(poses.get(rb.id).grip, "both");
            // (On the measured clock, against his mean pace to the exchange.)
            const pace = state.mesh ? Math.hypot(state.mesh.x - rb.home.x, state.mesh.y - rb.home.y) / state.drop.mesh : 0;
            assert.ok(Math.hypot(rb.vx, rb.vy) > (state.mesh ? Math.max(0.5, 0.6 * pace) : 4), "and he is running");
            seen.downhill++;
          }
        }
      }
      assert.equal(state.result.kind, "run", `${setup.concept} seed ${seed}`);
      // The run's film, as snap-flow plays it after the whistle.
      const film = createRunFilm(state);
      const back = state.byId[state.carrier];
      assert.ok(back, "the film gives the back the ball");
      const handedAt = state.t;
      const his = new Map();
      let steps = 0;
      for (; steps < 900; steps++) {
        const done = film.step(1 / 60);
        const meshed = each();
        const qb = poses.get(state.qb.id);
        const b = poses.get(back.id);
        // The ball is his from the first frame, and the quarterback has
        // let go of it.
        assert.equal(ballHolder(state), back);
        assert.notEqual(qb.kind, "ride");
        assert.notEqual(b.kind, "mesh");
        if (done) break;
        assert.equal(b.kind, "carry", `the back ${(state.t - handedAt).toFixed(2)} s after the handoff`);
        if (state.t - handedAt < 0.25) {
          assert.equal(b.grip, "both", "both arms over the ball as he takes it");
          seen.took++;
        } else seen.carried++;
        // He steps back out of the mesh as he goes.
        if (state.t - handedAt > 0.6) assert.equal(meshed, null);
        for (const p of state.offense) {
          if (p === back || p === state.qb || !(p.pos === "OL" || p.pos === "TE" || p.pos === "FB")) continue;
          let man = null;
          let bd = 1.7;
          for (const d of state.defense) {
            // (Not a man on the ground, and not one he has already got
            // past.)
            const dd = d.down > 0 || d.y < p.y - 0.4 ? 9 : Math.hypot(d.x - p.x, d.y - p.y);
            if (dd < bd) {
              bd = dd;
              man = d;
            }
          }
          const o = poses.get(p.id);
          const had = his.get(p.id);
          if (!man || !had || had.id !== man.id) his.set(p.id, man ? { id: man.id, since: state.t } : null);
          if (man && bd > 0.4 && state.t - handedAt > 0.3) {
            // A defender in reach and in front of him: he is driving him,
            // and once he has had him a moment, chest to him.
            assert.equal(o.kind, "block", `${p.id} with ${man.id} ${bd.toFixed(2)} yd off`);
            if (had && had.id === man.id && state.t - had.since > 0.3 && bd > 0.75) assert.ok(apart(o.face, Math.atan2(man.y - p.y, man.x - p.x)) < 1.2, `${setup.concept} seed ${seed} at ${(state.t - handedAt).toFixed(2)} s: ${p.id} drawn facing ${(o.face * 57.3).toFixed(0)}, ${man.id} is ${bd.toFixed(2)} yd off toward ${(Math.atan2(man.y - p.y, man.x - p.x) * 57.3).toFixed(0)}`);
            seen.drove++;
          } else if (!man) assert.notEqual(o.kind, "block", `${p.id} with nobody in reach`);
        }
        for (const d of state.defense) if (poses.get(d.id).kind === "rush") seen.fought++;
      }
      assert.ok(steps < 600, `${setup.concept} seed ${seed}: the film ran ${(steps / 60).toFixed(1)} s`);
      longest = Math.max(longest, steps / 60);
      assert.equal(state.phase, "dead");
      // The film ends in a tackle: a defender is on him at the whistle.
      if (state.result.td) continue;
      let tackler = null;
      let gap = 1.6;
      for (const d of state.defense) {
        const dd = Math.hypot(d.x - back.x, d.y - back.y);
        if (dd < gap) {
          gap = dd;
          tackler = d;
        }
      }
      assert.ok(tackler, `${setup.concept} seed ${seed}: a defender within reach of the back at the whistle`);
      seen.tackles++;
      // A tackle made from a step off (a dive) is drawn closing that step.
      const going = new Set([back.id, tackler.id]);
      const [tx, ty] = [tackler.x, tackler.y];
      tackler.x = back.x + ((tx - back.x) / gap) * 1.5;
      tackler.y = back.y + ((ty - back.y) / gap) * 1.5;
      const start = tackleEase(state, going, 0);
      assert.ok(start && Math.hypot(start.dx, start.dy) < 1e-9, "he starts where the simulation has him");
      const e = tackleEase(state, going, 0.3);
      assert.equal(e.id, tackler.id);
      assert.ok(Math.abs(Math.hypot(back.x - tackler.x - e.dx, back.y - tackler.y - e.dy) - 0.8) < 1e-6, "and ends on the back");
      assert.equal(tackleEase(state, new Set([back.id]), 0.3), null);
      [tackler.x, tackler.y] = [tx, ty];
      if (gap < 0.9) assert.equal(tackleEase(state, going, 0.3), null, "nothing to close when he is already on him");
    }
  }
  assert.ok(seen.ridden > 150 && seen.apart > 30 && seen.downhill > 20 && seen.took > 60 && seen.carried > 300 && seen.drove > 300 && seen.fought > 100 && seen.tackles >= 10, JSON.stringify(seen));
  assert.ok(longest > 2, "a long run was among them");
});

test("the teach tape: posed from what it is showing, the line blocks, he throws, and the ball is caught again", async () => {
  const m = await load();
  const { momentOf, ballHolder, createCatchEase } = m.motion;
  const DT = m.engine.DT;
  // A play, recorded the way snap-flow records it: where everyone was after
  // each step, and the phase.
  // (A catch he had to reach for, so the ease has something to do.)
  const call = { los: 35, formation: "gunTrips", concept: "stick", kill: "verts", coverage: "cover2", auto: true };
  const { CONTACT } = await js("sim/contact.js");
  const press = pressOnce(m, { at: 1.6, read: 2, type: "bullet" });
  const reach = (st) => (st.catchFrom && st.catchPoint ? Math.hypot(st.catchPoint.x - st.catchFrom.x, st.catchPoint.y - st.catchFrom.y) : 0);
  const far = Math.max(0.15, 0.8 * CONTACT.jump);
  const seed = seedWhere(m, call, press, (st) => st.result.kind === "complete" && reach(st) > far && st.t - st.yacStart > 0.3);
  const state = m.engine.createSnap(snapSetup(m, { ...call, seed }));
  m.engine.command(state, { type: "snap" });
  const everyone = [...state.offense, ...state.defense];
  const frames = [];
  const mem = {};
  for (let i = 0; i < 900 && state.phase !== "dead"; i++) {
    press(state, mem);
    m.engine.step(state);
    frames.push({ phase: state.phase, t: state.t, ball: [state.ball.x, state.ball.y, state.ball.z], at: everyone.map((p) => [p.x, p.y, p.facing, p.vx, p.vy]) });
  }
  assert.equal(state.result.kind, "complete");
  const ti = state.throwInfo;
  const cf = state.catchFrom;
  const hop = Math.hypot(state.catchPoint.x - cf.x, state.catchPoint.y - cf.y);
  assert.ok(hop > far, "a reaching catch");
  // The finished play, wound back to one step.
  const show = (i) => {
    const f = frames[i];
    everyone.forEach((p, k) => ([p.x, p.y, p.facing, p.vx, p.vy] = f.at[k]));
    [state.ball.x, state.ball.y, state.ball.z] = f.ball;
    const play = momentOf(state, { phase: f.phase, step: i, fraction: 0, t: (i + 1) * DT });
    assert.ok(Math.abs(play.t - f.t) < 1e-9, "the tape's clock is the simulation's");
    return play;
  };
  const motion = m.motion.createMotion();
  const ease = createCatchEase();
  const seen = { blocks: 0, rushes: 0, load: 0, throw: 0, catch: 0, carry: 0, eased: 0, pocket: 0 };
  let now = 0;
  let worst = 0;
  let drawnAt = null;
  let onTheCatch = null;
  for (let i = 0; i < frames.length; i++) {
    // Half speed: two pictures a step.
    for (let half = 0; half < 2; half++) {
      const play = show(i);
      const lead = half * 0.5 * DT;
      const ctx = { state: play, huddle: false, fallers: null, deadFor: 0, replay: true, snap: i === 0 && half === 0 };
      const poses = new Map();
      for (const p of everyone) poses.set(p.id, motion.pose(p, ctx, now));
      now += 1 / 60;
      const e = ease.update(play, { now, lead, replay: false, deadFor: 0 });
      const phase = frames[i].phase;
      const qb = poses.get(state.qb.id);
      const rcv = poses.get(ti.targetId);
      // The finished play says "dead" and has a ball carrier all along; the
      // moment doesn't.
      assert.equal(play.phase, phase);
      if (phase === "live") {
        assert.equal(ballHolder(play), state.qb);
        for (const p of state.offense) if (p.pos === "OL" && play.t > 0.5) (assert.equal(poses.get(p.id).kind, "block", `${p.id} at ${play.t.toFixed(2)} s`), seen.blocks++);
        for (const d of state.defense) if (d.rush && poses.get(d.id).kind === "rush") seen.rushes++;
        if (play.t >= ti.commandT && play.t < ti.t) (assert.equal(qb.kind, "load"), seen.load++);
        else if (play.t > 1 && play.t < ti.commandT) (assert.equal(qb.kind, "pocket"), seen.pocket++);
      }
      if (phase === "air") {
        if (play.t - ti.t < 0.45) (assert.equal(qb.kind, "throw", `the quarterback ${(play.t - ti.t).toFixed(2)} s after the release`), seen.throw++);
        if (rcv.kind === "catch") seen.catch++;
      }
      if (phase === "yac") {
        assert.equal(ballHolder(play).id, ti.targetId);
        assert.equal(rcv.kind, "carry");
        seen.carry++;
        // The camera goes with him after the catch on the tape too (the
        // game asks only for the pocket or the ball in the air there).
        const asked = { ...state, phase: "live", carrier: null, qbRunner: false };
        const r = state.byId[ti.targetId];
        const shot = { aspect: 16 / 9, huddle: false, replay: true, routes: null, safe: { left: 0.05, right: 0.95, top: 0.12, bottom: 0.86 }, figScale: 1.14 };
        const ahead = (pts) => pts.some(([x, y]) => Math.abs(x - r.x) < 1e-6 && Math.abs(y - (r.y + 5)) < 1e-6);
        assert.ok(ahead(m.rigs.framePoints(play, shot)), "the shot leads the man with the ball");
        assert.ok(!ahead(m.rigs.framePoints(asked, shot)));
        const goal = m.rigs.cameraGoal("broadcast", play, shot);
        assert.ok(Math.abs(goal.lx - r.x) < 9 && goal.ly > r.y - 9 && goal.ly < r.y + 12, `the camera looks at (${goal.lx.toFixed(1)}, ${goal.ly.toFixed(1)}) with him at (${r.x.toFixed(1)}, ${r.y.toFixed(1)})`);
      }
      // The catch is eased on the tape as it is live, and between steps he
      // is led on, so no picture moves him a whole reach.
      const r = state.byId[ti.targetId];
      const at = [r.x + r.vx * lead + (e && e.id === r.id ? e.dx : 0), r.y + r.vy * lead + (e && e.id === r.id ? e.dy : 0)];
      if (e) seen.eased++;
      if (drawnAt && phase === "yac" && onTheCatch === null) onTheCatch = Math.hypot(at[0] - drawnAt[0], at[1] - drawnAt[1]);
      if (drawnAt) worst = Math.max(worst, Math.hypot(at[0] - drawnAt[0], at[1] - drawnAt[1]));
      drawnAt = at;
    }
  }
  assert.ok(seen.blocks > 300 && seen.rushes > 100 && seen.pocket > 20 && seen.load >= 2 && seen.throw > 20 && seen.catch > 10 && seen.carry > 10 && seen.eased > 10, JSON.stringify(seen));
  assert.ok(worst < 0.2, `a ${hop.toFixed(2)} yd reach was drawn on the tape as a ${worst.toFixed(2)} yd step`);
  assert.ok(onTheCatch < Math.max(0.12, 0.5 * hop), `and as a ${onTheCatch.toFixed(2)} yd step on the catch`);

  // A screen on the tape: the line is holding again until the moment it let go.
  const screenCall = { los: 35, formation: "gunTrey", concept: "rbScreen", kill: "stick", coverage: "cover3", auto: true };
  const screenPress = (st) => {
    if (st.phase === "live" && st.t >= 1.4 && !st.throwInfo && !st.throwQueue) m.engine.command(st, { type: "throw", id: st.offense.find((p) => p.routeKey === "screen").id, throwType: "touch" });
  };
  const screenSeed = seedWhere(m, screenCall, screenPress, (st) => st.result.kind === "complete" && st.screen.releasedAt > 0.8);
  const screen = m.engine.createSnap(snapSetup(m, { ...screenCall, seed: screenSeed }));
  m.engine.command(screen, { type: "snap" });
  const early = [];
  for (let i = 0; i < 1200 && screen.phase !== "dead"; i++) {
    screenPress(screen);
    m.engine.step(screen);
    if (Math.abs(screen.t - 0.7) < 1e-6) for (const p of [...screen.offense, ...screen.defense]) early.push([p, p.x, p.y, p.facing, p.vx, p.vy]);
  }
  assert.equal(screen.result.kind, "complete");
  assert.ok(screen.screen.releasedAt > 0.8);
  for (const [p, x, y, facing, vx, vy] of early) Object.assign(p, { x, y, facing, vx, vy });
  const then = momentOf(screen, { phase: "live", step: 41, fraction: 0, t: 0.7 });
  const tapeMotion = m.motion.createMotion();
  let held = 0;
  for (const p of screen.offense) {
    if (p.pos !== "OL" || !p.screenBlock) continue;
    assert.ok(p.screenBlock.released, "by the end of the play he had let go");
    assert.equal(tapeMotion.pose(p, { state: then, huddle: false, fallers: null, deadFor: 0, replay: true, snap: true }, 0).kind, "block", `${p.id} at 0.7 s on the tape`);
    held++;
  }
  assert.ok(held >= 2);
});

test("screens: the man it goes to sells a block first, a back runs to his block, and blockers face their men", async () => {
  const m = await load();
  const apart = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  // The TE screen: set as a blocker while his route holds him, then out.
  // On the measured bodies he slips out at about 3 yd/s and, once out,
  // shows for the ball with his chest to the quarterback; and the back
  // going to his block tops out near 5.
  const { measuredScreen } = await js("gameday/screen-pace.js");
  const call = { seed: 4, formation: "aceTwins", concept: "teScreen" };
  const probe = m.engine.createSnap(snapSetup(m, { los: 35, kill: "stick", coverage: "cover3", auto: true, ...call }));
  m.engine.command(probe, { type: "snap" });
  const measured = measuredScreen(probe);
  const seen = { sold: 0, slipped: 0, ran: 0 };
  let shown = 0;
  let outAt = null;
  playCall(m, call, { at: measured ? 1.8 : 1.5, route: "screen", type: "touch" }, (state, poses) => {
    const te = state.offense.find((p) => p.routeKey === "screen");
    const o = poses.get(te.id);
    const held = state.t < (te.route.delay || 0) + (te.releaseDelay || 0);
    if (state.phase === "live" && held && state.t > 0.15) {
      assert.equal(o.kind, "block", `the tight end at ${state.t.toFixed(2)} s`);
      seen.sold++;
    } else if (measured) {
      if (state.phase === "live" && !held) {
        const first = te.route.pts[0];
        if (outAt === null && (te.route.idx >= 1 || Math.hypot(first.x - te.x, first.y - te.y) < (te.route.outBy || 0))) outAt = state.t;
        if (outAt === null && Math.hypot(te.vx, te.vy) > 1.5) {
          assert.equal(o.kind, "run", `the tight end at ${state.t.toFixed(2)} s`);
          seen.slipped++;
        } else if (outAt !== null && state.t - outAt > 0.3) {
          assert.ok(apart(o.face, Math.atan2(state.qb.y - te.y, state.qb.x - te.x)) < 0.4, `the tight end shows for the ball at ${state.t.toFixed(2)} s`);
          shown++;
        }
      }
    } else if (state.phase === "live" && !held && Math.hypot(te.vx, te.vy) > 3) {
      assert.equal(o.kind, "run", `the tight end at ${state.t.toFixed(2)} s`);
      seen.slipped++;
    }
    // A back sprinting to where he will block is drawn running that way.
    for (const p of state.offense) {
      if (p.pos === "OL" || p.status !== "blocking" || state.phase !== "live") continue;
      const speed = Math.hypot(p.vx, p.vy);
      const man = p.block && p.block.rusherId ? state.byId[p.block.rusherId] : null;
      if (speed > (measured ? 4 : 5.5) && !man && p.vy > 0) {
        const b = poses.get(p.id);
        assert.notEqual(b.kind, "block", `${p.id} at ${state.t.toFixed(2)} s, ${speed.toFixed(1)} yd/s`);
        assert.ok(apart(b.face, Math.atan2(p.vy, p.vx)) < 0.6, `${p.id} runs the way he faces`);
        seen.ran++;
      }
    }
  });
  assert.ok(seen.sold > 20 && seen.slipped > (measured ? 8 : 20) && seen.ran > 10, JSON.stringify(seen));
  if (measured) assert.ok(shown > 10, `the tight end showed for the ball on ${shown} steps`);

  // Out in front of screens: a blocker with his man in reach is not drawn
  // with his back to him.
  let engaged = 0;
  let backTo = 0;
  for (const [setup, press] of [
    [{ formation: "gunTrey", concept: "rbScreen" }, { at: 1.4, route: "screen", type: "touch" }],
    [{ formation: "gunTrips", concept: "bubbleScreen" }, { at: 0.45, route: "bubble", type: "bullet" }],
    [{ formation: "aceTwins", concept: "teScreen" }, { at: 1.5, route: "screen", type: "touch" }],
  ]) {
    for (let seed = 1; seed <= 8; seed++) {
      playCall(m, { ...setup, seed, coverage: ["cover3", "cover1", "cover2"][seed % 3] }, press, (state, poses) => {
        if (state.phase === "dead") return;
        for (const p of state.offense) {
          const sb = p.screenBlock;
          const d = sb && sb.released && sb.engaged ? state.byId[sb.engaged] : null;
          const gap = d ? Math.hypot(d.x - p.x, d.y - p.y) : 9;
          if (gap < 0.5 || gap > 2.2) continue;
          engaged++;
          if (apart(poses.get(p.id).face, Math.atan2(d.y - p.y, d.x - p.x)) > 2) backTo++;
        }
      });
    }
  }
  assert.ok(engaged > 1500, `${engaged} blocker-steps`);
  assert.ok(backTo / engaged < 0.04, `a screen blocker was drawn with his back to his man on ${((backTo / engaged) * 100).toFixed(1)}% of steps`);
});

test("bodies: poses ease from one to the next instead of snapping", async () => {
  const m = await load();
  const last = new Map();
  let worst = 0;
  playAndPose(m, snapSetup(m), 1.5, (p, pose, state, now) => {
    const prev = last.get(p.id);
    // The hips of a player who isn't going down never jump between frames.
    if (prev && Math.abs(pose.fall) < 0.01 && Math.abs(prev.fall) < 0.01 && now - prev.now < 0.02 && !prev.cut) worst = Math.max(worst, Math.abs(pose.pelvisZ - prev.z));
    last.set(p.id, { z: pose.pelvisZ, fall: pose.fall, now, cut: now < 11 / 60 });
  });
  assert.ok(worst < 0.05, `hips moved ${worst.toFixed(3)} yd in one frame`);
});

test("bodies: pass blockers keep their chests to the rush, and nobody stands inside anybody", async () => {
  const m = await load();
  const { separate } = m.motion;
  let sets = 0;
  let worst = 0;
  const phases = new Set();
  const visit = (p, pose, st) => {
    if (p.pos !== "OL" || st.phase === "presnap" || st.t < 0.5) return;
    // The simulation turns a retreating lineman toward the quarterback;
    // drawn, he never shows the rush his back: not while he blocks, not
    // once the ball is caught, and not at the whistle.
    const off = Math.abs(Math.atan2(Math.sin(pose.face - Math.PI / 2), Math.cos(pose.face - Math.PI / 2)));
    worst = Math.max(worst, off);
    phases.add(st.phase);
    sets++;
  };
  const state = playAndPose(m, snapSetup(m, { seed: 6, formation: "gunDoubles", concept: "texas", coverage: "cover1Dog", auto: true }), 1.9, visit);
  playAndPose(m, snapSetup(m), 1.5, visit);
  assert.ok(sets > 200, "linemen were posed during the play");
  for (const phase of ["live", "air", "yac", "dead"]) assert.ok(phases.has(phase), `no lineman was posed in the "${phase}" phase (${[...phases].join(", ")})`);
  assert.ok(worst < 1.75, `a pass blocker was drawn turned ${worst.toFixed(2)} rad from downfield`);

  // Bodies eased apart: after it, no two standing players overlap.
  const list = [...state.offense, ...state.defense].map((p) => ({ p: { ...p, down: 0 }, x: p.x, y: p.y }));
  list[0].x = list[1].x;
  list[0].y = list[1].y;
  const before = list.map((it) => [it.x, it.y]);
  for (let i = 0; i < 8; i++) separate(list, 1);
  let closest = Infinity;
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) closest = Math.min(closest, Math.hypot(list[i].x - list[j].x, list[i].y - list[j].y));
  assert.ok(closest > 0.55, `two bodies ${closest.toFixed(2)} yd apart`);
  // It is a nudge: nobody is drawn far from where the simulation has him.
  const moved = Math.max(...list.map((it, i) => Math.hypot(it.x - before[i][0], it.y - before[i][1])));
  assert.ok(moved < 1.2, `a player was moved ${moved.toFixed(2)} yd`);
});

test("bodies: a stride follows the ground covered, so a frozen replay frame holds still", async () => {
  const m = await load();
  const state = m.engine.createSnap(snapSetup(m));
  m.engine.command(state, { type: "snap" });
  const motion = m.motion.createMotion();
  const ctx = { state, huddle: false, fallers: null, deadFor: 0, replay: false, snap: false };
  const wr = state.receivers[0];
  let now = 0;
  for (let i = 0; i < 40; i++) {
    m.engine.step(state);
    motion.pose(wr, ctx, (now += 1 / 60));
  }
  const settle = () => {
    let pose;
    for (let i = 0; i < 90; i++) pose = motion.pose(wr, ctx, (now += 1 / 60));
    return JSON.stringify([pose.feet, pose.hands], (_, v) => (typeof v === "number" ? Number(v.toFixed(6)) : v));
  };
  // Time passes, the sim doesn't: the legs come to rest in mid-stride.
  const a = settle();
  assert.equal(settle(), a);
});

test("the camera: every player stays inside the clear part of the screen", async () => {
  const m = await load();
  const { cameraGoal, framePoints } = m.rigs;
  const { createCamera, updateBasis, project } = m.camera;
  const shots = [
    { name: "laptop", aspect: 16 / 9, safe: { left: 0.03, right: 0.97, top: 0.1, bottom: 0.8 }, figScale: 1.14 },
    { name: "phone", aspect: 390 / 640, safe: { left: 0.06, right: 0.94, top: 0.1, bottom: 0.86 }, figScale: 1.75 },
    { name: "landscape phone", aspect: 844 / 390, safe: { left: 0.04, right: 0.78, top: 0.14, bottom: 0.8 }, figScale: 1.3 },
  ];
  for (const mode of ["broadcast", "all22"]) {
    for (const shot of shots) {
      const state = m.engine.createSnap(snapSetup(m, { seed: 3, formation: "gunDoubles", concept: "texas", coverage: "cover1" }));
      const check = (label, opts = {}) => {
        const s = { ...shot, huddle: !!opts.huddle, replay: false, routes: null };
        const g = cameraGoal(mode, state, s);
        for (const k of ["x", "y", "z", "lx", "ly", "lz", "fov"]) assert.ok(Number.isFinite(g[k]), `${mode} ${shot.name} ${label}`);
        assert.ok(g.ok, `${mode} ${shot.name} ${label}: no shot fits`);
        assert.ok(g.z > 2, "camera above the turf");
        const cam = Object.assign(createCamera(), g);
        updateBasis(cam, shot.aspect, 1);
        const pts = mode === "all22" ? [...state.offense, ...state.defense].map((p) => [p.x, p.y]) : framePoints(state, { ...s, narrow: shot.aspect < 1 });
        for (const [x, y] of pts) {
          for (const z of [0, 2.2 * shot.figScale]) {
            const q = project(cam, x, y, z);
            assert.ok(q, `${mode} ${shot.name} ${label}: point behind the camera`);
            const e = 0.012;
            assert.ok(q.x >= (shot.safe.left - e) * shot.aspect && q.x <= (shot.safe.right + e) * shot.aspect && q.y >= shot.safe.top - e && q.y <= shot.safe.bottom + e, `${mode} ${shot.name} ${label}: (${x.toFixed(1)}, ${y.toFixed(1)}, ${z.toFixed(1)}) lands at ${(q.x / shot.aspect).toFixed(3)}, ${q.y.toFixed(3)}`);
          }
        }
      };
      check("huddle", { huddle: true });
      check("at the line");
      m.engine.command(state, { type: "snap" });
      for (let i = 0; i < 80; i++) m.engine.step(state);
      check("live");
    }
  }
});

test("the camera: it never ends up inside the stands or outside the stadium", async () => {
  const m = await load();
  const { cameraGoal, inStadium, framePoints } = m.rigs;
  const { createCamera, updateBasis, project } = m.camera;
  // Where it may be: on the field side of the wall behind the end zone, or
  // over the stands with the seats below it; not in them, and not behind
  // the rim.
  assert.ok(inStadium(-20, 6) && inStadium(-30, 9) && inStadium(-60, 40));
  assert.ok(!inStadium(-30, 3) && !inStadium(-60, 25) && !inStadium(-148, 48) && !inStadium(-90, 60));
  // Backed up on the goal line, at midfield and at the far end; on a laptop
  // and on a phone turned sideways with a panel over the right half.
  const screens = [
    { aspect: 16 / 9, safe: { left: 0.03, right: 0.97, top: 0.1, bottom: 0.8 }, figScale: 1.14 },
    { aspect: 844 / 390, safe: { left: 0.04, right: 0.56, top: 0.2, bottom: 0.72 }, figScale: 1.3 },
    { aspect: 390 / 640, safe: { left: 0.06, right: 0.94, top: 0.1, bottom: 0.86 }, figScale: 1.75 },
  ];
  for (const los of [2, 50, 97]) {
    for (const formation of ["gunTrips", "gunEmpty", "iPro"]) {
      const state = m.engine.createSnap(snapSetup(m, { los, formation, concept: "verts" }));
      for (const screen of screens) {
        for (const mode of ["broadcast", "all22"]) {
          for (const huddle of [true, false]) {
            const g = cameraGoal(mode, state, { ...screen, huddle, replay: false, routes: null });
            const where = `${mode} los ${los} ${formation} aspect ${screen.aspect.toFixed(2)}${huddle ? " huddle" : ""}: camera at y ${g.y.toFixed(1)}, z ${g.z.toFixed(1)}`;
            assert.ok(inStadium(g.y, g.z), where);
            assert.ok(g.z > 3 && g.z < 175 && g.y < g.ly, where);
          }
        }
      }
    }
  }

  // A phone on its side, the ball live: the receivers' buttons stand three
  // rows high along the bottom, so the graphics leave a band a quarter of
  // the screen tall. The camera used to answer that from 150 yards behind
  // the stadium. It stays on the field side of the stands, close enough to
  // play from, and every player is still on the screen.
  for (const [los, formation, concept] of [[29, "gunDoubles", "texas"], [45, "gunTrips", "verts"], [8, "gunTrips", "stick"], [80, "gunTrey", "mesh"]]) {
    const state = m.engine.createSnap(snapSetup(m, { los, formation, concept, kill: concept === "stick" ? "verts" : "stick" }));
    m.engine.command(state, { type: "snap" });
    for (let i = 0; i < 90; i++) {
      m.engine.step(state);
      if (i % 30 !== 29) continue;
      const shot = { aspect: 844 / 390, safe: { left: 0.04, right: 0.96, top: 0.22, bottom: 0.55 }, figScale: 1.3, huddle: false, replay: false, routes: null };
      const g = cameraGoal("broadcast", state, shot);
      const where = `los ${los} ${concept} at ${state.t.toFixed(1)} s: camera at y ${g.y.toFixed(1)}, z ${g.z.toFixed(1)}`;
      assert.ok(g.ok, `${where}: no shot`);
      assert.ok(g.y >= -24 && g.z < 30, where);
      assert.ok(Math.hypot(g.ly - g.y, g.z) < 75, `${where}: ${Math.hypot(g.ly - g.y, g.z).toFixed(0)} yards from what it looks at`);
      const cam = Object.assign(createCamera(), g);
      updateBasis(cam, shot.aspect, 1);
      for (const [x, y] of framePoints(state, { ...shot, narrow: false })) {
        for (const z of [0, 2.2 * shot.figScale]) {
          const q = project(cam, x, y, z);
          assert.ok(q && q.x >= 0 && q.x <= shot.aspect && q.y >= 0.1 && q.y <= 0.86, `${where}: (${x.toFixed(1)}, ${y.toFixed(1)}, ${z.toFixed(1)}) is off the picture`);
        }
      }
    }
  }
});

test("the camera: easing reaches the goal and a cut jumps to it", async () => {
  const { easePose } = (await load()).rigs;
  const goal = { x: 26, y: 5, z: 12, lx: 26, ly: 34, lz: 0, fov: 42 };
  const cam = { x: 0, y: 0, z: 30, lx: 0, ly: 0, lz: 0, fov: 30 };
  easePose(cam, goal, 1 / 60, false);
  assert.ok(cam.x > 0 && cam.x < 3, "one frame is a small step");
  for (let i = 0; i < 400; i++) easePose(cam, goal, 1 / 60, false);
  for (const k of Object.keys(goal)) assert.ok(Math.abs(cam[k] - goal[k]) < 0.01, k);
  const cut = easePose({ x: 0, y: 0, z: 30, lx: 0, ly: 0, lz: 0, fov: 30 }, goal, 1 / 60, true);
  assert.deepEqual({ ...cut }, goal);
  // A camera that has never been placed starts at the goal.
  assert.equal(easePose({}, goal, 1 / 60, false).z, 12);
});

test("the sidelines: coaches and players in each team's area, some on the benches, and the chain crew with the sticks and the down marker where the down and distance put them", async () => {
  const m = await load();
  const { sidelinePeople, chainSpots, TEAM_AREA, BENCHES, CHAINS } = await js("gameday/sideline.js");
  const { FIELD_WIDTH } = await js("sim/field.js");
  const theme = m.teams.resolveTheme({ playbook: "mccarthy", seedKey: "sideline", kickoff: "day" });

  // The sticks and the marker: first and ten, the marker and the back stick
  // are at the ball and the front stick ten yards on.
  assert.deepEqual(chainSpots({ los: 35, togo: 10, down: 1 }), { x: FIELD_WIDTH + CHAINS.off, boxX: FIELD_WIDTH + CHAINS.off - CHAINS.nearer, back: 35, front: 45, box: 35, down: 1 });
  // Third and four at the 62: the front stick is at the 66, the back one
  // ten behind it, the marker at the ball showing a 3.
  const third = chainSpots({ los: 62, togo: 4, down: 3 });
  assert.deepEqual([third.back, third.front, third.box, third.down], [56, 66, 62, 3]);
  // Goal to go: the front stick is on the goal line.
  const goal = chainSpots({ los: 96, togo: 4, down: 2 });
  assert.deepEqual([goal.back, goal.front, goal.box], [90, 100, 96]);
  // Backed up: nothing is behind the offense's own goal line.
  assert.ok(chainSpots({ los: 1, togo: 10, down: 1 }).back >= 0);

  for (const snap of [{ los: 35, togo: 10, down: 1 }, { los: 62, togo: 4, down: 3 }, { los: 96, togo: 4, down: 2 }, { los: 8, togo: 10, down: 1 }]) {
    const all = sidelinePeople(theme, snap);
    const what = `${snap.down} and ${snap.togo} at the ${snap.los}`;
    // (The picture has room for sixty.)
    assert.ok(all.length >= 36 && all.length <= 60, `${what}: ${all.length} people`);
    assert.equal(new Set(all.map((it) => it.p.id)).size, all.length);
    // Nobody is on the field, and nobody stands on anybody.
    for (const it of all) assert.ok(it.p.x < -2 || it.p.x > FIELD_WIDTH + 1.5, `${what}: ${it.p.id} is ${it.p.x.toFixed(1)} yd across`);
    for (let i = 0; i < all.length; i++)
      for (let j = i + 1; j < all.length; j++) assert.ok(Math.hypot(all[i].p.x - all[j].p.x, all[i].p.y - all[j].p.y) > 0.6, `${what}: ${all[i].p.id} and ${all[j].p.id} stand on one spot`);

    for (const side of [-1, 1]) {
      const edge = side < 0 ? 0 : FIELD_WIDTH;
      const off = (it) => (it.p.x - edge) * side;
      const team = all.filter((it) => it.role !== "chains" && off(it) > 0);
      const coaches = team.filter((it) => it.role === "coach");
      const players = team.filter((it) => it.role === "player");
      const seated = team.filter((it) => it.role === "seated");
      assert.ok(coaches.length >= 4 && players.length >= 8 && seated.length >= 3, `${what}: ${coaches.length} coaches, ${players.length} players standing and ${seated.length} sitting`);
      // Everyone is in the team area: between the 30s, off the sideline.
      for (const it of team) assert.ok(it.p.y >= TEAM_AREA.from && it.p.y <= TEAM_AREA.to + 2 && off(it) >= TEAM_AREA.front - 1.4 && off(it) <= TEAM_AREA.back, `${what}: ${it.p.id} is at ${off(it).toFixed(1)} yd off the sideline, the ${it.p.y.toFixed(0)}`);
      // Coaches: capped, no helmet, in the team's colors and long
      // trousers, not its uniform. The head coach is level with the ball
      // when the ball is between the 30s.
      const uni = players[0].uni;
      for (const it of coaches) {
        assert.equal(it.head, "cap");
        assert.notEqual(it.uni, uni);
        assert.equal(it.uni.socks, it.uni.pants);
        assert.ok([theme.home, theme.away].some((c) => [c.primary, c.secondary].includes(it.uni.jersey)), `${it.p.id}'s shirt is ${it.uni.jersey}`);
      }
      if (snap.los > 35 && snap.los < 65) assert.ok(Math.abs(coaches[0].p.y - snap.los) < 2.5, `${what}: the head coach is at the ${coaches[0].p.y.toFixed(0)}`);
      // Players: in their team's uniform, some with their helmets off.
      for (const it of [...players, ...seated]) assert.equal(it.uni, side < 0 ? (theme.road ? theme.defense : theme.offense) : theme.road ? theme.offense : theme.defense);
      assert.ok([...players, ...seated].filter((it) => it.head === "bare").length >= 2);
      // The men sitting are on a bench, and sitting.
      for (const it of seated) {
        assert.ok(BENCHES.some((b) => Math.abs(off(it) - b.off) < 0.3 && Math.abs(it.p.y - b.y) < b.long / 2), `${what}: ${it.p.id} sits where there is no bench`);
        assert.ok(it.pose.pelvisZ < 0.62 && it.pose.stance.startsWith("sit"));
      }
      // People, not a wall of copies: at least five ways of standing among
      // them, no one way for more than four in ten, not all one height,
      // and not evenly spaced.
      const standing = [...coaches, ...players];
      const ways = {};
      for (const it of standing) ways[it.pose.stance] = (ways[it.pose.stance] || 0) + 1;
      assert.ok(Object.keys(ways).length >= 5 && Math.max(...Object.values(ways)) <= standing.length * 0.4, `${what}: ${JSON.stringify(ways)}`);
      const tall = standing.map((it) => it.build.h);
      assert.ok(Math.max(...tall) - Math.min(...tall) > 0.04);
      const ys = players.map((it) => it.p.y).sort((a, b) => a - b);
      const gaps = ys.slice(1).map((y, i) => y - ys[i]);
      assert.ok(Math.max(...gaps) > 3 * Math.min(...gaps) + 1, `${what}: the players stand ${gaps.map((g) => g.toFixed(1)).join(", ")} yd apart`);
    }

    // The chain crew: three men in black and white in front of the
    // visitors, each beside what he holds and within reach of it.
    const at = chainSpots(snap);
    const crew = all.filter((it) => it.role === "chains");
    assert.equal(crew.length, 3);
    const holds = [[at.x, at.back], [at.boxX, at.box], [at.x, at.front]];
    crew.forEach((it, i) => {
      const reach = Math.hypot(it.p.x - holds[i][0], it.p.y - holds[i][1]);
      assert.ok(reach > 0.3 && reach < 0.7 && it.p.x > holds[i][0], `${what}: ${it.p.id} is ${reach.toFixed(2)} yd from what he holds`);
      assert.equal(it.head, "cap");
      assert.equal(it.uni.pants, it.uni.cap);
    });
  }

  // The same snap gives the same sidelines; another snap moves the crew
  // and the head coaches and nobody else.
  const a = sidelinePeople(theme, { los: 40, togo: 10, down: 1 });
  const b = sidelinePeople(theme, { los: 40, togo: 10, down: 1 });
  const c = sidelinePeople(theme, { los: 55, togo: 3, down: 2 });
  assert.deepEqual(a.map((it) => [it.p.id, it.p.x, it.p.y]), b.map((it) => [it.p.id, it.p.x, it.p.y]));
  const moved = a.filter((it, i) => it.p.x !== c[i].p.x || it.p.y !== c[i].p.y).map((it) => it.role);
  assert.ok(moved.includes("chains") && moved.includes("coach") && !moved.includes("player") && !moved.includes("seated"), moved.join(", "));
});

test("a sideline is on its feet for its own team's score: arms up along that sideline and nowhere else, nobody moved, nothing jumping", async () => {
  const m = await load();
  const { sidelinePeople, cheering, CHEER } = await js("gameday/sideline.js");
  const theme = m.teams.resolveTheme({ playbook: "mccarthy", seedKey: "sideline", kickoff: "day" });
  const people = sidelinePeople(theme, { los: 70, togo: 10, down: 1 });
  const high = (it) => Math.max(it.pose.hands[0][2], it.pose.hands[1][2]);
  for (const side of [-1, 1]) {
    const mine = (it) => it.p.id.startsWith(`side${side}`) && it.role !== "chains";
    // At the whistle nobody has done anything yet: they are the same people.
    assert.deepEqual(cheering(people, side, 0), people);
    // Two seconds on, everyone along that sideline has a hand over his
    // head, and the men
    // who were bent over or on a knee are standing.
    const up = cheering(people, side, 2);
    assert.equal(up.length, people.length);
    let cheered = 0;
    up.forEach((it, i) => {
      const was = people[i];
      assert.equal(it.p, was.p);
      if (!mine(was)) {
        // The other sideline and the chain crew are as they were.
        assert.equal(it, was);
        return;
      }
      cheered++;
      assert.ok(high(it) > 1.7, `${it.p.id} (${was.pose.stance}) has his hands ${high(it).toFixed(2)} yd up`);
      if (was.role === "seated") assert.equal(it.pose.pelvisZ, was.pose.pelvisZ);
      else assert.ok(it.pose.pelvisZ > 0.95, `${it.p.id} (${was.pose.stance}) has his hips ${it.pose.pelvisZ.toFixed(2)} yd up`);
    });
    assert.ok(cheered >= 15, `${cheered} people on that sideline`);
    // They don't all go up at once: nine tenths of a second on, some are
    // up and some have not started.
    const early = cheering(people, side, 0.9);
    const started = early.filter((it, i) => mine(people[i]) && high(it) > high(people[i]) + 0.3).length;
    assert.ok(started >= 4 && started <= cheered - 4, `${started} of ${cheered} have their arms going up 0.9 s after the whistle`);
    // And nothing jumps: from one frame to the next a hand goes no faster
    // than an arm thrown up does (ten yards a second), all the way through.
    let fastest = 0;
    let prev = people;
    for (let t = 1 / 60; t < 4; t += 1 / 60) {
      const now = cheering(people, side, t);
      now.forEach((it, i) => it.pose.hands.forEach((hnd, j) => (fastest = Math.max(fastest, Math.hypot(hnd[0] - prev[i].pose.hands[j][0], hnd[1] - prev[i].pose.hands[j][1], hnd[2] - prev[i].pose.hands[j][2])))));
      prev = now;
    }
    assert.ok(fastest < 10 / 60, `a hand goes ${(fastest * 60).toFixed(1)} yd/s`);
    assert.ok(CHEER.starts[1] + CHEER.sits + CHEER.rises < 2);
  }
});

test("the snap of the ball: spotted in the huddle, under the center at the line, and flying smoothly into the quarterback's hands on the snap", async () => {
  const m = await load();
  const { SNAP_TIME, snapDuration, centerSpot, snapBall } = await js("gameday/ball.js");

  // Shotgun snap: spotted in huddle, set under center's hands at the line,
  // flies back over the play's own snap time into the QB's hands, then
  // hands off cleanly. (Known before the snap too.)
  const gun = m.engine.createSnap(snapSetup(m, { los: 74, formation: "gunDoubles", concept: "texas" }));
  const flight = snapDuration(gun);
  assert.ok(flight >= SNAP_TIME.gun);
  const cHands = { hands: [[gun.ballX - 0.11, gun.los - 0.05, 0.33], [gun.ballX + 0.11, gun.los - 0.05, 0.33]] };
  const huddleSpot = centerSpot(gun, cHands, true);
  assert.equal(huddleSpot.spotted, true);
  assert.deepEqual([huddleSpot.x, huddleSpot.y], [gun.ballX, gun.los]);
  const setSpot = centerSpot(gun, cHands, false);
  assert.equal(setSpot.spotted, false);
  assert.ok(Math.abs(setSpot.x - gun.ballX) < 0.01 && Math.abs(setSpot.y - (gun.los - 0.05)) < 0.01);
  // While the center is still walking up from the huddle, the ball stays spotted on the grass.
  const farCenter = { hands: [[gun.ballX - 0.11, gun.los - 4, 0.9], [gun.ballX + 0.11, gun.los - 4, 0.9]] };
  assert.equal(centerSpot(gun, farCenter, false).spotted, true);

  const preSet = snapBall(gun, setSpot, [gun.qb.x, gun.qb.y + 0.4, 1.15], 0, { huddle: false });
  assert.equal(preSet.kind, "set");
  assert.equal(preSet.y, setSpot.y);

  // Snap the ball: starts at the center's hands and arcs smoothly back to the QB.
  m.engine.command(gun, { type: "snap" });
  assert.equal(snapDuration(gun), gun.clock ? gun.clock.snap : SNAP_TIME.gun);
  assert.equal(flight, snapDuration(gun));
  const to = [gun.qb.x, gun.qb.y + 0.4, 1.15];
  const s0 = snapBall(gun, setSpot, to, 0);
  assert.equal(s0.kind, "snap");
  assert.equal(s0.under, false);
  assert.ok(Math.hypot(s0.x - setSpot.x, s0.y - setSpot.y, s0.z - setSpot.z) < 0.01);
  const sMid = snapBall(gun, setSpot, to, flight * 0.5);
  assert.equal(sMid.kind, "snap");
  assert.ok(sMid.y < setSpot.y && sMid.y > to[1], `mid-snap y=${sMid.y}`);
  assert.ok(sMid.z > (setSpot.z + to[2]) * 0.5 + 0.18, `mid-snap z=${sMid.z} arcs above chord`);
  assert.ok(sMid.vy < -5, "shotgun snap travels back toward the quarterback");
  const sEnd = snapBall(gun, setSpot, to, flight - 0.001);
  assert.ok(Math.hypot(sEnd.x - to[0], sEnd.y - to[1], sEnd.z - to[2]) < 0.05);
  // Once it arrives in his hands, snapBall yields null so the held ball takes over.
  assert.equal(snapBall(gun, setSpot, to, flight + 0.001), null);
  // If someone else holds the ball (carrier or handoff), snapBall stays out of the way.
  assert.equal(snapBall(gun, setSpot, to, 0.05, { qbHeld: false }), null);

  // Under center: shorter upward exchange.
  const uc = m.engine.createSnap(snapSetup(m, { los: 74, formation: "ucDoubles", concept: "daggerStick" }));
  const swap = snapDuration(uc);
  assert.ok(swap > 0 && swap <= SNAP_TIME.center);
  m.engine.command(uc, { type: "snap" });
  assert.equal(snapDuration(uc), uc.clock ? Math.min(uc.clock.snap, SNAP_TIME.center) : SNAP_TIME.center);
  assert.equal(swap, snapDuration(uc));
  const ucTo = [uc.qb.x, uc.qb.y + 0.3, 1.1];
  const uMid = snapBall(uc, setSpot, ucTo, swap * 0.5);
  assert.equal(uMid.kind, "snap");
  assert.equal(uMid.under, true);
  assert.ok(uMid.vz > 2, "under-center exchange rises into the QB's hands");
  assert.equal(snapBall(uc, setSpot, ucTo, swap + 0.01), null);

  // Synthetic fallback when no formation is named: distance from the line decides.
  assert.equal(snapDuration({ los: 50, qb: { y: 49.1 } }), SNAP_TIME.center);
  assert.equal(snapDuration({ los: 50, qb: { y: 45.0 } }), SNAP_TIME.gun);
});

test("the sideline sticks and down marker clear the sideline players, stand on both sidelines, and stay visible on every quality rung", async () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const { STICKS } = await js("gameday/stadium.js");
  assert.ok(STICKS.pole >= 3, `10-ft pole (${STICKS.pole} yd) clears sideline players`);
  assert.ok(STICKS.target[0] >= 0.7 && STICKS.target[1] >= 0.85, "front line-to-gain target is readable from the pocket");
  assert.ok(STICKS.box[0] >= 0.8 && STICKS.box[1] >= 0.9, "down marker box is readable from the pocket");
  assert.equal(STICKS.alwaysOn, true);
  assert.equal(STICKS.bothSidelines, true);
  const src = fs.readFileSync(path.join(__dirname, "..", "qb", "js", "gameday", "stadium.js"), "utf8");
  assert.match(src, /scene\.add\(chainGroup\)/, "sticks live in chainGroup outside props so setDetail(false) never hides them");
  assert.match(src, /sticks\.nearFront\.position\.set\(-CHAINS\.off, at\.front, 0\)/, "auxiliary line-to-gain stick stands on the home sideline");
  assert.match(src, /sticks\.nearMarker\.position\.set\(-\(CHAINS\.off - CHAINS\.nearer\), at\.box, 0\)/, "auxiliary down marker stands on the home sideline");
});

test("ambient sideline motion: coaches pace smoothly, players shift weight and track the ball, nobody leaves the team area or collides", async () => {
  const m = await load();
  const { sidelinePeople, idle, TEAM_AREA } = await js("gameday/sideline.js");
  const { FIELD_WIDTH } = await js("sim/field.js");
  const theme = m.teams.resolveTheme({ playbook: "mccarthy", seedKey: "sideline-idle", kickoff: "day" });
  const base = sidelinePeople(theme, { los: 42, togo: 10, down: 1 });
  const snapA = idle(base, 0, 42);
  const snapB = idle(base, 3.2, 42);
  const snapBallUp = idle(base, 3.2, 78);

  // Source array is never mutated in place.
  assert.notEqual(snapA, base);
  assert.equal(snapA.length, base.length);

  // At least four coaches pace along the sideline over time, and standing
  // figures shift weight / head look across time and ball movement.
  let movedCoaches = 0;
  let headTracked = 0;
  let shiftedPoses = 0;
  const minY = base.map((it) => it.p.y);
  const maxY = base.map((it) => it.p.y);
  for (let i = 0; i < base.length; i++) {
    const a = snapA[i];
    const b = snapB[i];
    const u = snapBallUp[i];
    if (a.role !== "chains" && Math.abs(u.pose.headYaw - b.pose.headYaw) > 0.08) headTracked++;
    if (Math.abs(b.pose.lean - a.pose.lean) > 0.004 || Math.abs(b.pose.pelvisZ - a.pose.pelvisZ) > 0.002) shiftedPoses++;
  }
  // Every tick stays smooth (no jumps), inside TEAM_AREA, and clear of neighbors.
  let maxStep = 0;
  let prev = snapA;
  for (let t = 1 / 12; t <= 12; t += 1 / 12) {
    const cur = idle(base, t, 42 + Math.sin(t) * 18);
    for (let i = 0; i < cur.length; i++) {
      const it = cur[i];
      if (it.p.y < minY[i]) minY[i] = it.p.y;
      if (it.p.y > maxY[i]) maxY[i] = it.p.y;
      assert.ok(Number.isFinite(it.p.x) && Number.isFinite(it.p.y) && Number.isFinite(it.pose.headYaw));
      const d = Math.hypot(it.p.x - prev[i].p.x, it.p.y - prev[i].p.y);
      if (d > maxStep) maxStep = d;
      if (it.role !== "chains") {
        const side = it.p.x < 0 ? -1 : 1;
        const edge = side < 0 ? 0 : FIELD_WIDTH;
        const off = (it.p.x - edge) * side;
        assert.ok(it.p.y >= TEAM_AREA.from && it.p.y <= TEAM_AREA.to + 2 && off >= TEAM_AREA.front - 1.4 && off <= TEAM_AREA.back, `${it.p.id} stepped out at t=${t.toFixed(2)}`);
      }
      for (let j = i + 1; j < cur.length; j++) {
        assert.ok(Math.hypot(it.p.x - cur[j].p.x, it.p.y - cur[j].p.y) > 0.55, `${it.p.id} collided with ${cur[j].p.id} at t=${t.toFixed(2)}`);
      }
    }
    prev = cur;
  }
  for (let i = 0; i < base.length; i++) {
    if (base[i].role === "coach" && maxY[i] - minY[i] > 0.35) movedCoaches++;
  }
  assert.ok(movedCoaches >= 4, `only ${movedCoaches} coaches paced`);
  assert.ok(headTracked >= 12, `only ${headTracked} figures tracked the ball`);
  assert.ok(shiftedPoses >= 20, `only ${shiftedPoses} figures showed live weight shift`);
  assert.ok(maxStep < 0.25, `max single 1/12s sideline step was ${maxStep.toFixed(3)} yd`);
});

test("shotgun snap stays centered down the hash, pre-snap defenders separate, and dark jerseys keep contrasting number outlines", async () => {
  const m = await load();
  const { centerSpot, snapBall, SNAP_TIME } = await js("gameday/ball.js");
  const { separatePresnapDefense, numberOutlineFor } = await js("gameday/scene.js");
  const { TEAMS, uniform } = await js("render/teams.js");

  // Shotgun snap: even when the center's left hand rests off-center or the
  // QB's dropback pose swings his hands left, mid-flight stays down the middle.
  const gun = m.engine.createSnap(snapSetup(m, { los: 40, formation: "gunDoubles", concept: "texas" }));
  const skewedCenter = { hands: [[gun.ballX - 0.34, gun.los - 0.05, 0.33], [gun.ballX + 0.04, gun.los - 0.05, 0.33]] };
  const spot = centerSpot(gun, skewedCenter, false);
  assert.ok(Math.abs(spot.x - gun.ballX) <= 0.051, `centerSpot drifted to ${spot.x} vs ${gun.ballX}`);
  m.engine.command(gun, { type: "snap" });
  const swungHands = [gun.qb.x - 0.95, gun.qb.y + 0.35, 1.12];
  const mid = snapBall(gun, spot, swungHands, SNAP_TIME.gun * 0.45);
  assert.ok(Math.abs(mid.x - gun.ballX) < 0.08, `mid-snap drifted left to x=${mid.x.toFixed(3)} vs ballX=${gun.ballX.toFixed(3)}`);

  // Pre-snap defender overlap separation pulls truly fused defenders apart
  // (< 0.62 * min(figScale, 1.15)), leaves normal A/B gap spacing untouched
  // even on narrow phones (figScale 1.75), and eases smoothly across pre-snap
  // shifts and the first live snap frame with zero single-frame pop.
  const stacked = [
    { p: { id: "d_1", side: "D" }, x: 26.6, y: 40.5, fixed: false },
    { p: { id: "d_2", side: "D" }, x: 26.65, y: 40.52, fixed: false },
    { p: { id: "o_C", side: "O" }, x: 26.6, y: 39.6, fixed: false },
  ];
  separatePresnapDefense(stacked, 1, 40);
  const sep = Math.hypot(stacked[1].x - stacked[0].x, stacked[1].y - stacked[0].y);
  assert.ok(sep >= 0.60, `fused pre-snap defenders stayed overlapped (${sep.toFixed(3)} yd)`);
  assert.ok(stacked[0].y >= 40.35 && stacked[1].y >= 40.35, "defenders stayed on the defensive side of the line");

  // Narrow phone figScale (1.75) caps separation so a 0.78 yd gap isn't distorted.
  const gapPair = [
    { p: { id: "d_1", side: "D" }, x: 26.0, y: 40.6, fixed: false },
    { p: { id: "d_2", side: "D" }, x: 26.78, y: 40.6, fixed: false },
  ];
  separatePresnapDefense(gapPair, 1.75, 40);
  assert.equal(gapPair[0].x, 26.0, "capped phone scale preserved A/B gap alignment");
  assert.equal(gapPair[1].x, 26.78, "capped phone scale preserved A/B gap alignment");

  // Eased pre-snap shift crossing + transition onto the first live snap frame: no 1-frame pop.
  const offsets = new Map();
  const dt = 1 / 60;
  let prevA = null;
  let prevB = null;
  for (let i = 0; i < 40; i++) {
    const a = { p: { id: "d_1", side: "D" }, x: 26.0 + i * 0.04, y: 41.0, fixed: false };
    const b = { p: { id: "d_2", side: "D" }, x: 26.8, y: 41.0, fixed: false };
    separatePresnapDefense([a, b], 1, 40, { offsets, dt, cut: i === 0, active: true });
    if (prevA) {
      const stepA = Math.hypot(a.x - prevA.x, a.y - prevA.y);
      const stepB = Math.hypot(b.x - prevB.x, b.y - prevB.y);
      assert.ok(stepA < 0.12 && stepB < 0.12, `pre-snap shift popped at step ${i}: dA=${stepA.toFixed(3)}, dB=${stepB.toFixed(3)}`);
    }
    prevA = { x: a.x, y: a.y };
    prevB = { x: b.x, y: b.y };
  }
  // Fused pair settled pre-snap, then snap goes live (active: false): smooth decay, zero pop.
  offsets.clear();
  const preA = { p: { id: "d_1", side: "D" }, x: 26.6, y: 40.5, fixed: false };
  const preB = { p: { id: "d_2", side: "D" }, x: 26.65, y: 40.52, fixed: false };
  separatePresnapDefense([preA, preB], 1, 40, { offsets, dt, cut: true, active: true });
  const liveA = { p: { id: "d_1", side: "D" }, x: 26.6, y: 40.5, fixed: false };
  const liveB = { p: { id: "d_2", side: "D" }, x: 26.65, y: 40.52, fixed: false };
  separatePresnapDefense([liveA, liveB], 1, 40, { offsets, dt, cut: false, active: false });
  assert.ok(Math.hypot(liveA.x - preA.x, liveA.y - preA.y) <= 0.04, "first live snap frame eased cleanly without popping");
  assert.ok(Math.hypot(liveB.x - preB.x, liveB.y - preB.y) <= 0.04, "first live snap frame eased cleanly without popping");

  // Carolina home (black jersey, blue numbers) keeps its white number outline;
  // Pittsburgh home (black jersey, black outline) drops the redundant outline.
  assert.equal(numberOutlineFor(uniform(TEAMS.CAR, true)), "#FFFFFF");
  assert.equal(numberOutlineFor(uniform(TEAMS.PIT, true)), null);
});

test("coach view: off by default for QB1 and first person, hides QB cues when enabled", async () => {
  const m = await load();
  const { eyeWedgeShown, pocketClockShown } = m.scene;
  const { blindfoldShown, pressureVignetteShown, drawOverlay } = m.overlay;
  const state = m.engine.createSnap(snapSetup(m, { seed: 7, formation: "gunTrips", concept: "stick", coverage: "cover3" }));
  m.engine.command(state, { type: "snap" });
  for (let i = 0; i < 15; i++) m.engine.step(state);

  const live = { ...state, phase: "live", blind: false, qbEyes: { angle: Math.PI / 2, stare: 0.4 }, ball: { ...state.ball, state: "held" }, pressure: { level: "hurried", ttc: 0.6, rusherId: state.defense[0].id } };
  const fake = { ...live, blind: true };
  const pre = { ...live, phase: "presnap", pressure: null };

  // Default (coach off / omitted): QB1 broadcast shows every cue, first-person omits the eye wedge.
  assert.equal(eyeWedgeShown(live, { huddle: false, fog: false }), true);
  assert.equal(eyeWedgeShown(live, { huddle: false, fog: false, eyes: state.qb.id }), false);
  assert.equal(eyeWedgeShown(fake, { huddle: false, fog: false }), false);
  assert.equal(pocketClockShown(live, { huddle: false }), true);
  assert.equal(pocketClockShown(pre, { huddle: false }), true);
  assert.equal(pocketClockShown(live, { huddle: true }), false);
  assert.equal(blindfoldShown(fake), true);
  assert.equal(blindfoldShown(live), false);
  assert.equal(pressureVignetteShown(live), true);
  assert.equal(pressureVignetteShown(pre), false);

  // With coach: true, all four QB-only cues are suppressed.
  assert.equal(eyeWedgeShown(live, { huddle: false, fog: false, coach: true }), false);
  assert.equal(pocketClockShown(live, { huddle: false, coach: true }), false);
  assert.equal(pocketClockShown(pre, { huddle: false, coach: true }), false);
  assert.equal(blindfoldShown(fake, { coach: true }), false);
  assert.equal(pressureVignetteShown(live, { coach: true }), false);

  // drawOverlay exercises the actual 2D paint calls for blindfold and pressure vignette.
  const runOverlay = (s, view) => {
    const texts = [];
    let gradients = 0;
    const g = {
      fillStyle: "",
      strokeStyle: "",
      lineWidth: 1,
      globalAlpha: 1,
      font: "",
      textAlign: "",
      textBaseline: "",
      fillRect() {},
      beginPath() {},
      arc() {},
      fill() {},
      moveTo() {},
      lineTo() {},
      stroke() {},
      closePath() {},
      measureText(t) {
        return { width: String(t).length * 7 };
      },
      fillText(t) {
        texts.push(String(t));
      },
      createLinearGradient() {
        gradients += 1;
        return { addColorStop() {} };
      },
    };
    const info = new Map([...s.offense, ...s.defense].map((p) => [p.id, { head: [p.x, p.y, 1.9] }]));
    const project = (x, y) => ({ x: 400 + (x - 26) * 12, y: 300 - (y - 30) * 12 });
    drawOverlay({ g, W: 1280, H: 720, state: s, view, now: 1, project, info, small: false });
    return { texts, gradients };
  };

  const qbFake = runOverlay(fake, { aids: { readNums: false }, defLabels: false, theme: null });
  assert.ok(qbFake.texts.some((t) => t.includes("BACK TO THE DEFENSE")), "QB1 draws play-fake blindfold by default");
  assert.equal(qbFake.gradients, 1, "QB1 draws pressure vignette by default");

  const coachFake = runOverlay(fake, { coach: true, aids: { readNums: false }, defLabels: true, theme: null });
  assert.ok(!coachFake.texts.some((t) => t.includes("BACK TO THE DEFENSE")), "coach view hides play-fake blindfold");
  assert.equal(coachFake.gradients, 0, "coach view hides pressure vignette");
  assert.ok(coachFake.texts.length >= state.defense.filter((d) => d.pos !== "DL" && d.pos !== "EDGE").length, "coach view keeps defender labels");
});

test("the camera: holdBottom option keeps sheet formations above a tall bottom sheet without changing QB1", async () => {
  const m = await load();
  const { cameraGoal, inStadium } = m.rigs;
  const { createCamera, updateBasis, project } = m.camera;

  // QB1 framing is unchanged when holdBottom is absent vs explicitly false.
  const qbState = m.engine.createSnap(snapSetup(m, { seed: 3, los: 8, formation: "gunTrips", concept: "stick", coverage: "cover3" }));
  const qbShot = { aspect: 16 / 9, safe: { left: 0.03, right: 0.97, top: 0.1, bottom: 0.8 }, figScale: 1.14, huddle: false, replay: false, routes: null };
  for (const mode of ["broadcast", "all22"]) {
    assert.deepEqual(cameraGoal(mode, qbState, qbShot), cameraGoal(mode, qbState, { ...qbShot, holdBottom: false }));
  }

  // With holdBottom: true, backed-up and tall-sheet previews stay above safe.bottom and inside the stadium.
  for (const los of [2, 8, 25, 50, 80, 95]) {
    for (const formation of ["iPro", "gunTrips", "gunEmpty"]) {
      const state = m.engine.createSnap(snapSetup(m, { seed: 1, los, formation, concept: "verts", coverage: "cover3" }));
      const preview = { ...state, defense: [], ball: { state: "sheet" } };
      for (const [name, aspect, safe] of [
        ["1440 sheet", 1440 / 900, { left: 0.03, right: 0.78, top: 0.09, bottom: 0.50 }],
        ["1280 sheet", 1280 / 720, { left: 0.03, right: 0.75, top: 0.11, bottom: 0.44 }],
        ["1280 drawup", 1280 / 720, { left: 0.03, right: 0.75, top: 0.11, bottom: 0.36 }],
      ]) {
        for (const mode of ["broadcast", "all22"]) {
          const g = cameraGoal(mode, preview, { aspect, safe, figScale: 1.14, huddle: false, replay: false, routes: null, holdBottom: true });
          const where = `${mode} ${name} los ${los} ${formation}`;
          assert.ok(g.ok, `${where}: no shot fit`);
          assert.ok(inStadium(g.y, g.z), `${where}: camera outside stadium (${g.y.toFixed(1)}, ${g.z.toFixed(1)})`);
          const cam = Object.assign(createCamera(), g);
          updateBasis(cam, aspect, 1);
          for (const p of preview.offense) {
            for (const z of [0, 2.2 * 1.14]) {
              const q = project(cam, p.x, p.y, z);
              assert.ok(q && q.y <= safe.bottom + 0.015, `${where}: ${p.id} landed at y=${q ? q.y.toFixed(3) : "behind"} > ${safe.bottom}`);
            }
          }
        }
      }
    }
  }
});

test("delay of game keeps the ball spotted at the line and run-film / line cuts do not carry stale player positions", async () => {
  const m = await load();
  const { snapBall, centerSpot } = await js("gameday/ball.js");
  const { shouldCarryPresnap } = await js("gameday/scene.js");

  // Delay of game ends the snap at t=0 with ball.state="held" (never snapped):
  // snapBall must keep the ball spotted on the turf at the line rather than
  // returning null and letting the held-ball branch jump it into the QB's hands.
  const gun = m.engine.createSnap(snapSetup(m, { los: 40, formation: "gunDoubles", concept: "texas" }));
  const from = centerSpot(gun, null, false);
  gun.playClock = 0.01;
  for (let i = 0; i < 5 && gun.phase === "presnap"; i++) m.engine.step(gun);
  assert.equal(gun.phase, "dead");
  assert.equal(gun.result.kind, "delay");
  const deadSpotBall = snapBall(gun, from, [gun.qb.x, gun.qb.y, 1.15], 0, { huddle: false });
  assert.ok(deadSpotBall, "delay of game kept snapBall active instead of jumping to QB hands");
  assert.equal(deadSpotBall.kind, "spot");
  assert.ok(Math.abs(deadSpotBall.y - gun.los) < 0.25, `ball stayed on the line (${deadSpotBall.y.toFixed(2)} vs ${gun.los})`);
  assert.ok(deadSpotBall.z < 0.2, `ball rested on the turf (z=${deadSpotBall.z.toFixed(3)})`);

  // A live sack (t > 0) still yields null so the held/dead logic handles it normally.
  const liveSack = { ...gun, t: 2.1, result: { kind: "sack", yards: -7 } };
  assert.equal(snapBall(liveSack, from, [gun.qb.x, gun.qb.y, 1.15], 0, { huddle: false }), null);

  // Carry rules: normal consecutive huddle snap carries; run film, direct-to-line
  // cuts, touchdowns/turnovers, and unrelated yardline jumps snap cleanly.
  const base = { cut: true, wasDead: true, phase: "presnap", replay: false, huddle: true, hasSpots: true, deadKind: "complete", deadTurnoverOrTd: false, deadSpot: 45, los: 45 };
  assert.equal(shouldCarryPresnap(base), true);
  assert.equal(shouldCarryPresnap({ ...base, deadKind: "run" }), false, "run film must not carry stale tackle positions into next snap");
  assert.equal(shouldCarryPresnap({ ...base, huddle: false }), false, "direct-to-line cut must snap players straight into alignment");
  assert.equal(shouldCarryPresnap({ ...base, deadTurnoverOrTd: true }), false, "TD or turnover must not carry players across possessions");
  assert.equal(shouldCarryPresnap({ ...base, deadSpot: 52, los: 59 }), false, "unrelated Daily snap yardline jump must not carry");
  assert.equal(shouldCarryPresnap({ ...base, deadKind: "delay", deadSpot: 40, los: 40 }), true, "delay replay at -5 yd keeps huddle carry");
});

test("reaching dead by a time jump cuts apart and after on skips without disturbing normal whistles, sack carries, or replays", async () => {
  const m = await load();
  const { shouldCutDeadJump } = await js("gameday/scene.js");
  const { createRunFilm } = await js("sim/run-film.js");
  const { createEyeGuard } = await js("gameday/captured.js");
  const { createMotion, createApart, createAfter, createCatchEase, createMeshEase, momentOf, whoFalls, tacklePlan } = m.motion;
  const DT = 1 / 60;

  // Decision table for shouldCutDeadJump:
  const base = { loose: true, wasLoose: false, wasReplay: false, samePlay: true, lastPhase: "yac", lastT: 1.0, t: 2.8, dt: DT, resultKind: "run" };
  assert.equal(shouldCutDeadJump(base), true, "skipFilm jump to dead cuts");
  assert.equal(shouldCutDeadJump({ ...base, lastPhase: "presnap", lastT: 5.5, t: 2.4, resultKind: "sack" }), true, "skip straight from presnap over live to dead cuts");
  assert.equal(shouldCutDeadJump({ ...base, t: 1.0 + DT }), false, "normal 60 Hz whistle does not cut");
  assert.equal(shouldCutDeadJump({ ...base, t: 1.0 + 2 * DT }), false, "normal 2-tick 60 Hz whistle does not cut");
  assert.equal(shouldCutDeadJump({ ...base, dt: 0.1, t: 1.0 + 7 * DT }), false, "0.1 s stalled frame / hidden-tab whistle does not cut");
  assert.equal(shouldCutDeadJump({ ...base, wasLoose: true }), false, "subsequent dead frames do not re-cut");
  assert.equal(shouldCutDeadJump({ ...base, wasReplay: true }), false, "exiting teach tape / replay does not cut");
  assert.equal(shouldCutDeadJump({ ...base, samePlay: false }), false, "fresh play object does not treat old clock as jump");
  assert.equal(shouldCutDeadJump({ ...base, lastPhase: "presnap", lastT: 5.5, t: 5.5 + DT, resultKind: "delay" }), false, "delay of game at line does not cut");

  // 1. Skipping a run film resets apart and meshEase so every player starts
  //    within 0.001 yd (< 0.1 yd) of his simulated spot on frame 0 after skip.
  {
    const s = m.engine.createSnap(snapSetup(m, { seed: 111, los: 35, formation: "iPro", concept: "zoneRun", runType: "wideZone", coverage: "cover3" }));
    const motion = createMotion();
    const apart = createApart();
    const after = createAfter();
    const meshEase = createMeshEase();
    let now = 0;
    let lastT = s.t;
    let lastPhase = s.phase;
    const drawLive = (cut) => {
      const ctx = { state: s, lead: 0, huddle: false, fallers: null, deadFor: 0, replay: false, snap: cut, eyes: s.qb.id };
      meshEase.update(s, now, false);
      const list = [...s.offense, ...s.defense].map((p) => ({ p, pose: motion.pose(p, ctx, now, null), x: p.x, y: p.y, v: null, fixed: p.id === s.qb.id }));
      apart.update(list, 1, cut ? 0 : DT, cut, s.phase !== "presnap");
      lastT = s.t;
      lastPhase = s.phase;
    };
    drawLive(true);
    m.engine.command(s, { type: "snap" });
    for (let i = 0; i < 1500 && s.phase !== "dead"; i++) {
      m.engine.step(s);
      now += DT;
      if (s.phase !== "dead") drawLive(false);
    }
    const film = createRunFilm(s);
    assert.ok(film, "expected run film");
    for (let f = 0; f < 45 && !film.done; f++) {
      film.step(DT);
      now += DT;
      if (!film.done) drawLive(false);
    }
    // Skip the rest of the run film without painting.
    for (let i = 0; i < 3000 && !film.done; i++) film.step(DT);
    assert.ok(film.done, "run film ends");
    now += DT;
    const deadJump = shouldCutDeadJump({ loose: true, wasLoose: false, wasReplay: false, samePlay: true, lastPhase, lastT, t: s.t, dt: DT, resultKind: s.result?.kind });
    assert.equal(deadJump, true, "run-film skip triggers deadJump");
    if (deadJump) apart.reset();
    const meshed = meshEase.update(s, now, deadJump);
    assert.equal(meshed, null, "meshEase resets on deadJump");
    after.update(s, { deadFor: 0, dt: DT, replay: false, fallers: whoFalls(s), down: null, bodies: [], apart, scale: 1, shoved: [], huddle: false, eyes: s.qb.id });
    let maxOff = 0;
    for (const p of [...s.offense, ...s.defense]) {
      const on = after.get(p.id);
      const d = on ? Math.hypot(on.dx, on.dy) : 0;
      if (d > maxOff) maxOff = d;
    }
    assert.ok(maxOff < 0.001, `run-film skip left ${maxOff.toFixed(4)} yd offset on frame 0 (expected < 0.001)`);
  }

  // 2. Skipping during a sack resets stale pre-skip apart on frame 0 while
  //    keeping the sack carry and fall starting cleanly from the sack spot;
  //    a normal (non-skipped) sack keeps its apart handoff intact.
  {
    const sacked = { los: 35, formation: "gunTrips", concept: "stick", coverage: "cover1", auto: true };
    const setup = snapSetup(m, { ...sacked, seed: seedWhere(m, sacked, null, (st) => st.result?.kind === "sack" && !!tacklePlan(st, whoFalls(st))?.back) });
    // Skipped sack
    const s = m.engine.createSnap(setup);
    const motion = createMotion();
    const apart = createApart();
    const after = createAfter();
    let now = 0;
    let lastT = s.t;
    let lastPhase = s.phase;
    const drawLive = (cut) => {
      const ctx = { state: s, lead: 0, huddle: false, fallers: null, deadFor: 0, replay: false, snap: cut };
      const list = [...s.offense, ...s.defense].map((p) => ({ p, pose: motion.pose(p, ctx, now, null), x: p.x, y: p.y, v: null, fixed: false }));
      apart.update(list, 1, cut ? 0 : DT, cut, s.phase !== "presnap");
      lastT = s.t;
      lastPhase = s.phase;
    };
    drawLive(true);
    m.engine.command(s, { type: "snap" });
    for (let f = 0; f < 45 && s.phase !== "dead"; f++) {
      m.engine.step(s);
      now += DT;
      if (s.phase !== "dead") drawLive(false);
    }
    for (let i = 0; i < 1500 && s.phase !== "dead"; i++) m.engine.step(s);
    assert.equal(s.result.kind, "sack", "expected sack scenario");
    now += DT;
    const dj = shouldCutDeadJump({ loose: true, wasLoose: false, wasReplay: false, samePlay: true, lastPhase, lastT, t: s.t, dt: DT, resultKind: s.result.kind });
    assert.equal(dj, true, "mid-play skip to sack triggers deadJump");
    if (dj) apart.reset();
    const fallers = whoFalls(s);
    const plan = tacklePlan(s, fallers);
    assert.ok(plan && plan.carry, "sack has tackle carry plan");
    after.update(s, { deadFor: 0, dt: DT, replay: false, fallers, down: null, bodies: [], apart, scale: 1, shoved: [], huddle: false });
    let maxFrame0 = 0;
    for (const p of [...s.offense, ...s.defense]) {
      const on = after.get(p.id);
      if (on) maxFrame0 = Math.max(maxFrame0, Math.hypot(on.dx, on.dy));
    }
    assert.ok(maxFrame0 < 0.001, `skipped sack left ${maxFrame0.toFixed(4)} yd stale offset on frame 0`);
    for (let k = 1; k <= 20; k++) {
      after.update(s, { deadFor: k * DT, dt: DT, replay: false, fallers, down: null, bodies: [], apart, scale: 1, shoved: [], huddle: false });
    }
    const cCarry = after.get(plan.carrier);
    const tCarry = after.get(plan.tackler);
    assert.ok(Math.hypot(cCarry.dx, cCarry.dy) > 0.3 && Math.hypot(tCarry.dx, tCarry.dy) > 0.3, "skipped sack still carries QB and sacker cleanly after frame 0");

    // Non-skipped sack: must NOT trigger deadJump and preserves apart handoff.
    const s2 = m.engine.createSnap(setup);
    const m2 = createMotion();
    const ap2 = createApart();
    let n2 = 0;
    let lt2 = s2.t;
    let lp2 = s2.phase;
    const draw2 = (cut) => {
      const ctx = { state: s2, lead: 0, huddle: false, fallers: null, deadFor: 0, replay: false, snap: cut };
      const list = [...s2.offense, ...s2.defense].map((p) => ({ p, pose: m2.pose(p, ctx, n2, null), x: p.x, y: p.y, v: null, fixed: false }));
      ap2.update(list, 1, cut ? 0 : DT, cut, s2.phase !== "presnap");
      lt2 = s2.t;
      lp2 = s2.phase;
    };
    draw2(true);
    m.engine.command(s2, { type: "snap" });
    for (let i = 0; i < 1500 && s2.phase !== "dead"; i++) {
      m.engine.step(s2);
      n2 += DT;
      if (s2.phase !== "dead") draw2(false);
    }
    const djNormal = shouldCutDeadJump({ loose: true, wasLoose: false, wasReplay: false, samePlay: true, lastPhase: lp2, lastT: lt2, t: s2.t, dt: DT, resultKind: s2.result.kind });
    assert.equal(djNormal, false, "normal sack must not trigger deadJump");
  }

  // 3. Skipping a play into a catch-and-tackle latches catchEase off across
  //    frames +0..+10 so the receiver lands on his spot on +0 without snapping
  //    backward on +1, keeping his largest step over the first 10 frames <= base's,
  //    while teach tape and the next snap still ease normally.
  {
    const setup = { formation: "gunTrips", concept: "mesh", coverage: "cover2" };
    const press = pressOnce(m, { at: 1.4, read: 0 });
    const seed = seedWhere(m, setup, press, (st) => {
      const cf = st.catchFrom;
      const cp = st.catchPoint;
      if (!cf || !cp || st.result?.kind !== "complete") return false;
      const hop = Math.hypot(cf.x - cp.x, cf.y - cp.y);
      const span = Math.max(0.1, hop / 6);
      return hop >= 0.25 && (st.tackle ? st.tackle.carrier === cf.id : st.t - cf.t < span * 0.6) && whoFalls(st).size >= 2;
    });
    const runSkippedCatch = (withCut) => {
      const s = m.engine.createSnap(snapSetup(m, { ...setup, seed }));
      const motion = createMotion();
      const apart = createApart();
      const after = createAfter();
      const catchEase = createCatchEase();
      let now = 0;
      let lastT = s.t;
      let lastPhase = s.phase;
      const mem = {};
      const drawLive = (cut) => {
        const ctx = { state: s, lead: 0, huddle: false, fallers: null, deadFor: 0, replay: false, snap: cut };
        catchEase.update(s, { now, lead: 0, replay: false, deadFor: 0, cut: false });
        const list = [...s.offense, ...s.defense].map((p) => ({ p, pose: motion.pose(p, ctx, now, null), x: p.x, y: p.y, v: null, fixed: false }));
        apart.update(list, 1, cut ? 0 : DT, cut, s.phase !== "presnap");
        lastT = s.t;
        lastPhase = s.phase;
      };
      drawLive(true);
      m.engine.command(s, { type: "snap" });
      for (let f = 0; f < 45 && s.phase !== "dead"; f++) {
        press(s, mem);
        m.engine.step(s);
        now += DT;
        if (s.phase !== "dead") drawLive(false);
      }
      // Skip straight to the catch-and-tackle whistle without painting.
      for (let i = 0; i < 1500 && s.phase !== "dead"; i++) {
        press(s, mem);
        m.engine.step(s);
      }
      // A tackle now has a struggle of 0.4 s or more before the whistle,
      // longer than this catch ease lasts, so no such play ends while the
      // catch is still easing. The catch is stamped at the whistle so that
      // the latch stays guarded.
      if (s.tackle) s.catchFrom.t = s.t;
      const fallers = whoFalls(s);
      const rec = s.byId[s.catchFrom.id];
      const spots = [];
      let wasLoose = false;
      for (let f = 0; f <= 10; f++) {
        now += DT;
        const dj = withCut && shouldCutDeadJump({ loose: true, wasLoose, wasReplay: false, samePlay: true, lastPhase, lastT, t: s.t, dt: DT, resultKind: s.result.kind });
        if (dj) apart.reset();
        const eased = catchEase.update(s, { now, lead: 0, replay: false, deadFor: f * DT, cut: dj });
        if (withCut) assert.equal(eased, null, `catchEase must stay latched off on frame +${f} after deadJump`);
        after.update(s, { deadFor: f * DT, dt: DT, replay: false, fallers, down: null, bodies: [], apart, scale: 1.14, shoved: [], huddle: false });
        const on = after.get(rec.id);
        const x = rec.x + (on ? on.dx : 0) + (eased && eased.id === rec.id ? eased.dx : 0);
        const y = rec.y + (on ? on.dy : 0) + (eased && eased.id === rec.id ? eased.dy : 0);
        spots.push([x, y]);
        wasLoose = true;
      }
      let maxStep = 0;
      for (let f = 1; f < spots.length; f++) {
        maxStep = Math.max(maxStep, Math.hypot(spots[f][0] - spots[f - 1][0], spots[f][1] - spots[f - 1][1]));
      }
      const frame0Off = Math.hypot(spots[0][0] - rec.x, spots[0][1] - rec.y);
      return { s, catchEase, now, frame0Off, maxStep };
    };

    const baseRun = runSkippedCatch(false);
    assert.ok(baseRun.frame0Off > 0.05, "without the cut the catch is still easing at the whistle");
    const fixedRun = runSkippedCatch(true);
    assert.ok(fixedRun.frame0Off < 0.001, `skipped catch-tackle left ${fixedRun.frame0Off.toFixed(4)} yd offset on frame +0`);
    assert.ok(
      fixedRun.maxStep <= baseRun.maxStep + 1e-6,
      `receiver max step over frames +0..+10 after skip was ${fixedRun.maxStep.toFixed(4)} yd, exceeding base ${baseRun.maxStep.toFixed(4)} yd`
    );

    // Teach tape of that exact skipped play still runs catchEase normally,
    // and returning from teach tape back to the dead play stays latched off.
    const s = fixedRun.s;
    const tapeAtCatch = momentOf(s, { phase: "yac", step: Math.max(0, Math.round(s.catchFrom.t / DT) - 1), fraction: 0.5 });
    const tapeEased = fixedRun.catchEase.update(tapeAtCatch, { now: fixedRun.now + DT, lead: 0.5 * DT, replay: false, deadFor: 0, cut: false });
    assert.ok(tapeEased && tapeEased.id === s.catchFrom.id && Math.hypot(tapeEased.dx, tapeEased.dy) > 0.05, "teach tape of a skipped play still eases the catch");
    const backDead = fixedRun.catchEase.update(s, { now: fixedRun.now + 2 * DT, lead: 0, replay: false, deadFor: 0, cut: false });
    assert.equal(backDead, null, "exiting teach tape back to the skipped dead play keeps catchEase latched off");

    // A fresh snap with a new catchFrom object eases normally again.
    const sNext = { ...s, phase: "yac", t: s.catchFrom.t + 0.01, catchFrom: { ...s.catchFrom } };
    const nextEased = fixedRun.catchEase.update(sNext, { now: fixedRun.now + 3 * DT, lead: 0, replay: false, deadFor: 0, cut: false });
    assert.ok(nextEased && nextEased.id === sNext.catchFrom.id, "next snap clears skipped catch latch");
  }

  // 4. createMeshEase latches off across frames +0..+10 on a skipped dead RPO
  //    give (where gave(state) stays true), while replay still eases normally.
  {
    const s = m.engine.createSnap(snapSetup(m, { seed: 7, los: 35, formation: "gunTrips", concept: "rpoStick", coverage: "cover3" }));
    const meshBack = s.offense.find((p) => p.routeKey === "mesh");
    assert.ok(meshBack, "expected mesh back");
    const meshEase = createMeshEase();
    meshBack.x = s.qb.x + 1.4;
    meshBack.y = s.qb.y;
    s.phase = "dead";
    s.rpoGave = true;
    s.carrier = null;
    s.result = { kind: "run", yards: 4 };
    for (let f = 0; f <= 10; f++) {
      const e = meshEase.update(s, 1 + f * DT, f === 0, false);
      assert.equal(e, null, `meshEase must stay latched off on frame +${f} after skipped RPO give`);
    }
    const tapeGive = momentOf(s, { phase: "dead", step: 60, fraction: 0 });
    let tapePulled = null;
    for (let f = 1; f <= 10; f++) tapePulled = meshEase.update(tapeGive, 2 + f * DT, false, false);
    assert.ok(tapePulled && tapePulled.id === meshBack.id && Math.hypot(tapePulled.dx, tapePulled.dy) > 0.05, "teach tape still runs meshEase");
  }

  // 5. createEyeGuard clears stale lens offsets on a cut so a player who moved
  //    far away during a skip is not dragged off his spot on frames +0..+10.
  {
    const guard = createEyeGuard();
    const mkJ = (x, y) => ({
      k: 1,
      pelvis: [x, y, 0.95],
      chest: [x, y, 1.38],
      neck: [x, y, 1.56],
      head: [x, y, 1.72],
      headFwd: [0, 1, 0],
      headUp: [0, 0, 1],
      arms: [
        { sh: [x - 0.2, y, 1.45], elbow: [x - 0.25, y, 1.15], hand: [x - 0.2, y, 0.9] },
        { sh: [x + 0.2, y, 1.45], elbow: [x + 0.25, y, 1.15], hand: [x + 0.2, y, 0.9] },
      ],
      legs: [
        { hip: [x - 0.1, y, 0.95], knee: [x - 0.1, y, 0.5], ankle: [x - 0.1, y, 0.08], toe: [x - 0.1, y + 0.15, 0.04] },
        { hip: [x + 0.1, y, 0.95], knee: [x + 0.1, y, 0.5], ankle: [x + 0.1, y, 0.08], toe: [x + 0.1, y + 0.15, 0.04] },
      ],
    });
    const qb = { p: { id: "o_QB", pos: "QB" }, x: 26, y: 30, J: mkJ(26, 30) };
    const dlClose = { p: { id: "d_RDT", pos: "DL" }, x: 26, y: 30.1, J: mkJ(26, 30.1) };
    assert.ok(guard.clear([qb, dlClose], "o_QB", 1.0, [26, 30, 1.72], false) > 0, "close defender is pushed off lens");
    const dlFar = { p: { id: "d_RDT", pos: "DL" }, x: 35, y: 40, J: mkJ(35, 40) };
    assert.equal(guard.clear([qb, dlFar], "o_QB", 1.0 + DT, [26, 30, 1.72], true), 0, "cut clears stale eyeGuard offset for distant defender");
    assert.equal(dlFar.x, 35, "distant defender stays on his exact spot after cut");
  }
});

test("the overlay: defensive tags avoid collisions and stay inside the viewport", async () => {
  const m = await load();
  const { placeTagBox, drawOverlay } = m.overlay;
  const overlap = (a, b) => Math.max(0, Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1)) * Math.max(0, Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1));

  // 1. An uncrowded in-bounds tag stays at its exact default spot above the head.
  const free = [];
  const solo = placeTagBox(640, 360, 26, 17, { placed: free, W: 1280, H: 720 });
  assert.equal(solo.cx, 640);
  assert.equal(solo.top, 338);
  assert.equal(solo.moved, false);

  // 2. Stacked defenders (DT/W/M and CB/S) get non-overlapping boxes inside [6..W-6, 6..H-6].
  const placed = [];
  const anchors = [
    [640, 360, 26],
    [644, 362, 22],
    [638, 358, 22],
    [12, 300, 26],
    [1272, 300, 26],
    [640, 10, 26],
    [640, 716, 26],
  ];
  const boxes = anchors.map(([x, y, w]) => placeTagBox(x, y, w, 17, { placed, W: 1280, H: 720 }));
  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i];
    assert.ok(b.x1 >= 5.5 && b.x2 <= 1274.5 && b.y1 >= 5.5 && b.y2 <= 714.5, `box ${i} clipped viewport: ${JSON.stringify(b)}`);
    for (let j = i + 1; j < boxes.length; j++) {
      assert.equal(overlap(b, boxes[j]), 0, `boxes ${i} and ${j} overlapped: ${JSON.stringify(b)} vs ${JSON.stringify(boxes[j])}`);
    }
  }
  assert.equal(boxes[1].moved, true, "colliding tag should report moved=true so a leader stem is drawn");

  // 3. drawOverlay places all 11 dead-play defender tags without overlap or edge clipping.
  const state = m.engine.createSnap(snapSetup(m, { seed: 3, formation: "gunTrips", concept: "stick", coverage: "cover3" }));
  const dead = { ...state, phase: "dead" };
  dead.defense = state.defense.map((d) => ({ ...d }));
  const dt = dead.defense.find((d) => d.role === "LDT");
  const will = dead.defense.find((d) => d.role === "WILL");
  const lcb = dead.defense.find((d) => d.role === "LCB");
  const rcb = dead.defense.find((d) => d.role === "RCB");
  if (dt && will) {
    will.x = dt.x + 0.1;
    will.y = dt.y + 0.05;
  }
  if (lcb) lcb.x = -30;
  if (rcb) rcb.x = 120;

  const rects = [];
  let stems = 0;
  const g = {
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    globalAlpha: 1,
    font: "",
    textAlign: "",
    textBaseline: "",
    fillRect(x, y, w, h) {
      rects.push({ x1: x, y1: y, x2: x + w, y2: y + h });
    },
    beginPath() {},
    arc() {},
    fill() {},
    moveTo() {},
    lineTo() {},
    stroke() {
      stems += 1;
    },
    closePath() {},
    measureText(t) {
      return { width: String(t).length * 7 };
    },
    fillText() {},
    createLinearGradient() {
      return { addColorStop() {} };
    },
  };
  const info = new Map([...dead.offense, ...dead.defense].map((p) => [p.id, { head: [p.x, p.y, 1.9] }]));
  const project = (x, y) => ({ x: 640 + (x - 26.67) * 14, y: 360 - (y - 30) * 14 });
  drawOverlay({ g, W: 1280, H: 720, state: dead, view: { defLabels: true, coach: true, theme: null }, now: 1, project, info, small: false });

  assert.equal(rects.length, dead.defense.length, "all 11 defenders should draw a tag on a dead play");
  assert.ok(stems >= 1, "nudged defensive tags should draw a leader stem to their defender");
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i];
    assert.ok(r.x1 >= 5.5 && r.x2 <= 1274.5 && r.y1 >= 5.5 && r.y2 <= 714.5, `tag ${i} out of bounds: ${JSON.stringify(r)}`);
    for (let j = i + 1; j < rects.length; j++) {
      assert.equal(overlap(r, rects[j]), 0, `tags ${i} and ${j} overlapped`);
    }
  }
});

test("what a play brings in is drawn ahead of it, shrunk to a point, until the play has brought it in", async () => {
  const m = await load();
  const [THREE, { createBodies }, { createFirstDraws }] = await Promise.all(["vendor/three.module.min.js", "bodies.js", "first-draw.js"].map((f) => js(`gameday/${f}`)));
  const mat = () => new THREE.MeshBasicMaterial();
  const ghosts = createBodies({ capacity: 11, ghost: true, materials: { body: mat(), helmet: mat(), skin: mat(), shoe: mat() } });
  // As the ball is: himself in sight, his streak not, and that one placed by
  // its matrix.
  const ball = new THREE.Group();
  const football = new THREE.Mesh(new THREE.SphereGeometry(1, 8, 6), mat());
  football.position.set(20, 30, 1);
  const streak = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat());
  streak.matrixAutoUpdate = false;
  streak.matrix.makeTranslation(5, 6, 7);
  streak.visible = false;
  ball.add(football, streak);
  const scene = new THREE.Scene();
  scene.add(ghosts.group, ball);

  const meshes = [...ghosts.group.children, football, streak];
  const look = () => {
    scene.updateMatrixWorld();
    return meshes.map((o) => [o.parent.visible, o.visible, o.frustumCulled, o.matrixAutoUpdate, o.count, o.renderOrder, o.geometry.drawRange.count, o.boundingSphere, o.geometry.boundingSphere, ...o.matrixWorld.elements]);
  };
  const drawn = (o) => o.parent.visible && o.visible && o.geometry.drawRange.count >= 3 && (!o.isInstancedMesh || o.count >= 1);
  const point = (o) => [0, 1, 2, 4, 5, 6, 8, 9, 10].every((i) => o.matrixWorld.elements[i] === 0);
  // One frame: what is in it, what of that is only a point, and nothing left
  // changed by it.
  const first = createFirstDraws([ghosts.group, ball]);
  let orders = [];
  const frame = () => {
    const was = look();
    first.before();
    orders.push(ghosts.group.children.map((o) => o.renderOrder));
    scene.updateMatrixWorld();
    const out = meshes.map((o) => (!drawn(o) ? "-" : point(o) ? "point" : "seen")).join(" ");
    first.after();
    assert.deepEqual(look(), was, "the frame left something changed");
    return out;
  };
  const men = ghosts.group.children.length;
  const all = (what) => Array(men).fill(what).join(" ");

  ghosts.update([], 1);
  assert.equal(frame(), `${all("-")} seen -`, "nothing is added before anything has been compiled");
  first.again();
  orders = [];
  for (let i = 0; i < 4; i++) assert.equal(frame(), `${all("point")} seen point`);
  // (From the first to the last in one frame, from the last to the first in
  // the next, and never so far apart that something else comes between.)
  const sorted = (list) => list.map((_, i) => i).sort((a, b) => list[a] - list[b]);
  const forth = Array.from({ length: men }, (_, i) => i);
  assert.deepEqual([...new Set(orders.map((o) => sorted(o).join()))].sort(), [forth.join(), [...forth].reverse().join()]);
  assert.deepEqual(orders[0], orders[2]);
  for (const o of orders.flat()) assert.ok(Math.abs(o) < 0.5, `drawn at ${o}`);
  // The ball itself is out of the picture (a runner has it).
  ball.visible = false;
  assert.equal(frame(), `${all("point")} point point`);
  ball.visible = true;

  // The passer loses sight of a man, then sees him again.
  const state = m.engine.createSnap(snapSetup(m));
  const p = state.defense[0];
  const ghost = { p, uni: { jersey: "#888888", pants: "#888888", helmet: "#888888" }, alpha: 0.4, pose: m.motion.createMotion().pose(p, { state, snap: true }, 0) };
  ghosts.update([ghost], 1);
  assert.equal(frame(), `${all("seen")} seen point`);
  ghosts.update([], 1);
  assert.equal(frame(), `${all("-")} seen point`, "he is added again after he has been seen");
  // The throw.
  streak.visible = true;
  assert.equal(frame(), `${all("-")} seen seen`);
  streak.visible = false;
  assert.equal(frame(), `${all("-")} seen -`);
  // New lights: from the start.
  first.again();
  assert.equal(frame(), `${all("point")} seen point`);
});

test("the frame watch: recovers rungs after a transient hitch and locks ceiling so borderline GPUs never flap", async () => {
  const { createWatch, screenPace, BOTTOM } = (await load()).policy;

  // Simulate look.js's exact boost/rung loop for a given per-rung frame time schedule.
  const sim = (watch, msAt, totalMs, { base = 0 } = {}) => {
    let boost = 0;
    let t = 0;
    const events = [];
    while (t < totalMs) {
      const rung = Math.min(BOTTOM, base + boost);
      const dt = msAt(t, rung);
      t += dt;
      const v = watch.push(dt, rung, { canRaise: boost > 0 });
      if (v !== "hold") {
        events.push({ t: Math.round(t), from: rung, v });
        if (v === "lower") boost = Math.min(Math.max(0, BOTTOM - base), boost + 1);
        else if (v === "floor") boost = Math.max(0, BOTTOM - base);
        else if (v === "raise") boost = Math.max(0, boost - 1);
      }
    }
    return { rung: Math.min(BOTTOM, base + boost), boost, events };
  };

  // 1. Real 60 Hz GPU with NO hitch: stays at rung 0 with zero transitions.
  const clean60 = sim(createWatch(), () => 16.7, 30000);
  assert.equal(clean60.rung, 0);
  assert.deepEqual(clean60.events, []);

  // 2. Real 60 Hz GPU with a 2-second transient hitch (55 ms) -> drops to 1, then recovers to 0.
  const hitch60 = sim(createWatch(), (t) => (t < 2000 ? 55 : 16.7), 15000);
  assert.equal(hitch60.rung, 0, `expected recovery to rung 0, events=${JSON.stringify(hitch60.events)}`);
  assert.equal(hitch60.events.filter((e) => e.v === "lower").length, 1);
  assert.equal(hitch60.events.filter((e) => e.v === "raise").length, 1);

  // 3. Real 120 Hz GPU with a brief huge stall ("floor" -> rung 4) -> climbs cleanly 4->3->2->1->0.
  const hitch120 = createWatch();
  hitch120.setPace(1000 / 120);
  const res120 = sim(hitch120, (t) => (t < 2200 ? 200 : 8.33), 35000);
  assert.equal(res120.rung, 0, `120 Hz GPU should climb all the way back to 0, events=${JSON.stringify(res120.events)}`);
  assert.equal(res120.events[0].v, "floor");
  assert.equal(res120.events.filter((e) => e.v === "raise").length, BOTTOM);

  // 4. Low-power 30 Hz screen: transient hitch drops once, steady 33.3 ms climbs back to 0.
  const lowPower = createWatch();
  lowPower.setPace(screenPace(new Array(60).fill(33.3)));
  const res30 = sim(lowPower, (t) => (t < 2500 ? 100 : 33.3), 18000);
  assert.equal(res30.rung, 0, `30 Hz screen should recover to rung 0 at its native pace, events=${JSON.stringify(res30.events)}`);

  // 5. Borderline GPU (rung 0..1 run 48 ms, rung 2 holds 16.7 ms): probes rung 1 ONCE, locks ceiling=2, NEVER flaps over 90s.
  const borderline = sim(createWatch(), (_t, rung) => (rung < 2 ? 48 : 16.7), 90000);
  assert.equal(borderline.rung, 2, `borderline GPU should settle at rung 2, events=${JSON.stringify(borderline.events)}`);
  assert.equal(borderline.events.filter((e) => e.v === "raise").length, 1, "borderline GPU must probe at most once and never flap");

  // 6. Choppy-above-late GPU (rung 2 holds 16.7 ms, rung 1 runs 33 ms — below slow=40 but above late=28!):
  //    probation catches 33 ms > 28 ms, steps back down to 2, locks ceiling=2, zero flapping.
  const choppy = sim(createWatch(), (t, rung) => (t < 4500 && rung < 2 ? 50 : rung < 2 ? 33 : 16.7), 90000);
  assert.equal(choppy.rung, 2, `choppy rung 1 should drop back to rung 2 during probation, events=${JSON.stringify(choppy.events)}`);
  assert.equal(choppy.events.filter((e) => e.v === "raise").length, 1, "choppy GPU must not flap");

  // 7. No-headroom GPU (runs 23 ms at rung 1 after a hitch) does NOT raise while at 23 ms,
  //    but once frames later clear to 16.7 ms, stale misses do not poison recovery.
  const headroom = sim(createWatch(), (t) => (t < 2000 ? 55 : t < 30000 ? 23 : 16.7), 42000);
  assert.equal(headroom.rung, 0, `should recover once frames drop from 23ms to 16.7ms, events=${JSON.stringify(headroom.events)}`);
  const raiseEv = headroom.events.find((e) => e.v === "raise");
  assert.ok(raiseEv && raiseEv.t >= 34000, `must not raise during 23ms phase, raised at ${raiseEv ? raiseEv.t : "never"} ms`);

  // 8. QB1 base > 0 with boost === 0: watch never emits spurious raise when boost is already 0.
  const qbBase = sim(createWatch(), () => 16.7, 20000, { base: 1 });
  assert.equal(qbBase.rung, 1);
  assert.deepEqual(qbBase.events, []);
});

test("QB1's goalposts and aisle handrails: strips a pixel wide or more where antialiasing is off, part of the building where it is on", async () => {
  const [THREE, { createStadium }] = await Promise.all([js("gameday/vendor/three.module.min.js"), js("gameday/stadium.js")]);
  const index = fs.readFileSync(path.join(__dirname, "..", "qb", "js", "gameday", "index.js"), "utf8");
  assert.match(index, /const antialias = \(window\.devicePixelRatio \|\| 1\) < 2;\n\s*const scene = createScene\(\{ canvas, antialias, finePoles: !antialias, small,/);

  const build = (opts) => {
    const was = globalThis.document;
    const ctx = new Proxy(
      { createLinearGradient: () => ({ addColorStop() {} }), createRadialGradient: () => ({ addColorStop() {} }), createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }), measureText: (t) => ({ width: String(t || "").length * 8 }) },
      { get: (o, k) => (k in o ? o[k] : () => {}), set: () => true }
    );
    globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) };
    try {
      const scene = new THREE.Scene();
      const stadium = createStadium({ scene, renderer: { capabilities: { getMaxAnisotropy: () => 4 }, initTexture() {} }, small: true, ...opts });
      const wearing = (name) => scene.children.filter((o) => o.isMesh && o.geometry.attributes[name]);
      return { stadium, meshes: scene.children.length, building: wearing("look")[0], strips: wearing("strip") };
    } finally {
      if (was === undefined) delete globalThis.document;
      else globalThis.document = was;
    }
  };
  const plain = build({});
  const fine = build({ finePoles: true });
  assert.equal(plain.strips.length, 0);
  assert.equal(fine.strips.length, 1, "one more draw call, for all of them");
  assert.equal(fine.meshes, plain.meshes + 1);
  // (Two goalposts of five ten-sided poles, and 32 handrails.)
  assert.equal(plain.building.geometry.index.count - fine.building.geometry.index.count, 2 * 5 * 40 * 3 + 32 * 12 * 3, "none of them is drawn twice");

  // From behind the offense the far goalpost is drawn whole, uprights and
  // crossbar, and the one behind the camera isn't.
  const { geometry } = fine.strips[0];
  const at = geometry.attributes.position;
  fine.stadium.update(-20);
  const poles = new Map();
  for (let i = geometry.drawRange.start; i < geometry.drawRange.start + geometry.drawRange.count; i++) {
    const v = geometry.index.getX(i);
    const pole = Math.floor(v / 14);
    poles.set(pole, [...(poles.get(pole) || []), [at.getX(v) - 80 / 3, at.getY(v), at.getZ(v)]]);
  }
  const spans = [...poles.values()].map((p) => [0, 1, 2].map((k) => [Math.min(...p.map((v) => v[k])), Math.max(...p.map((v) => v[k]))]));
  const onLine = (y) => spans.filter(([x, along]) => Math.abs(along[0] - y) < 1e-3 && Math.abs(along[1] - y) < 1e-3 && Math.max(Math.abs(x[0]), Math.abs(x[1])) < 3.2);
  const uprights = onLine(110).filter(([, , z]) => z[0] < 3.4 && z[1] > 14.9);
  const crossbar = onLine(110).filter(([x]) => x[0] < -3 && x[1] > 3);
  assert.equal(uprights.length, 2);
  assert.equal(crossbar.length, 1);
  assert.equal(onLine(-10).length, 0);
  const stand = spans.find(([, , z]) => z[0] < 0.01);
  const neck = spans.find(([, along, z]) => along[1] - along[0] > 1.6 && z[1] - z[0] < 0.01);
  assert.ok(stand[2][1] > neck[2][0] + 0.03, "the stand reaches past the neck's middle, so no gap shows between their strips");
});

test("stadium videoboard: defaults to down/distance/spot and displays score/status when snap.board is passed", async () => {
  const { boardLines } = await import("../qb/js/gameday/stadium.js");
  assert.deepEqual(boardLines({ down: 2, togo: 11, los: 68 }), {
    top: "STADIUM LIVE · GAME DAY",
    main: "2ND & 11",
    sub: "BALL ON  OPP 32",
  });
  assert.deepEqual(boardLines({ down: 2, togo: 11, los: 68, board: { top: "Q4 · 0:35", main: "20 – 14", sub: "FIELD GOAL GOOD" } }), {
    top: "Q4 · 0:35",
    main: "20 – 14",
    sub: "FIELD GOAL GOOD",
  });
});

test("stadium crowdTone: every crowd sits behind the players; calmCrowd tones and stills the stands further for first person", async () => {
  const { crowdTone } = await js("gameday/stadium.js");
  const { atmosphereFor } = await js("gameday/atmosphere.js");
  for (const time of ["day", "dusk", "night"]) {
    const atm = atmosphereFor({ time, weather: "clear" });
    const base = crowdTone(atm, false);
    const calm = crowdTone(atm, true);
    assert.equal(base.lower, atm.crowd, `${time}: default lower crowd keeps atm.crowd`);
    assert.ok(base.shirtWash >= 0.2 && base.shirtWash <= 0.4, `${time}: default shirts are toned down, not greyed out`);
    assert.ok(base.life > 0, `${time}: the default crowd stirs`);
    assert.ok(calm.lower < base.lower, `${time}: calmCrowd darkens lower stands (${calm.lower} < ${base.lower})`);
    assert.ok(calm.upper < base.upper, `${time}: calmCrowd darkens upper stands (${calm.upper} < ${base.upper})`);
    assert.ok(calm.ribbon < base.ribbon, `${time}: calmCrowd tones down ribbon board`);
    assert.ok(calm.wall < base.wall, `${time}: calmCrowd tones down field wall`);
    assert.ok(calm.shirtWash > base.shirtWash && calm.washAlpha > base.washAlpha, `${time}: calmCrowd desaturates further`);
    assert.ok(calm.blurLower > base.blurLower && calm.blurUpper > base.blurUpper, `${time}: calmCrowd softens further`);
    assert.equal(calm.life, 0, `${time}: calmCrowd holds still`);
    assert.ok(calm.lower >= base.lower * 0.8 && calm.shirtWash < 0.6 && calm.washAlpha < 0.15, `${time}: calm stands are not crushed to grey`);
  }
});

test("one grade for both games: vibrant is still taken and keeps the same light, turf and architecture", async () => {
  const { atmosphereFor } = await js("gameday/atmosphere.js");
  const { PALETTES } = await js("gameday/field-paint.js");
  const { crowdTone, stadiumPalette } = await js("gameday/stadium.js");
  const rgb = (hex) => {
    const n = typeof hex === "number" ? hex : parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };

  assert.equal(atmosphereFor({ time: "day", weather: "clear" }).palette, "day");
  assert.equal(atmosphereFor({ time: "dusk", weather: "clear" }).palette, "day");
  assert.equal(atmosphereFor({ time: "night", weather: "clear" }).palette, "night");
  for (const key of ["day", "night", "fpDay", "fpDusk", "fpNight"]) {
    const p = PALETTES[key];
    assert.ok(p, `${key} turf palette exists`);
    for (const hex of [p.a, p.b]) {
      const [r, g, b] = rgb(hex);
      const sat = (g - Math.min(r, b)) / g;
      assert.ok(g > r * 1.6 && g > b * 1.6, `${key}: ${hex} is grass green`);
      assert.ok(sat > 0.4 && sat < 0.7, `${key}: ${hex} is moderately saturated (${sat.toFixed(2)})`);
    }
    assert.ok(rgb(p.a)[1] - rgb(p.b)[1] >= 10, `${key}: mown stripes show`);
    assert.ok(rgb(p.line).every((v) => v >= 220 && v < 255), `${key}: lines are off-white (${p.line})`);
  }

  for (const time of ["day", "dusk", "night"]) {
    for (const weather of ["clear", "rain", "snow"]) {
      const def = atmosphereFor({ time, weather });
      const vib = atmosphereFor({ time, weather }, { vibrant: true });
      assert.ok(vib.key.endsWith("|v") && !def.key.endsWith("|v"), `${time}/${weather}: distinct cache key`);
      const lift = vib.exposure - def.exposure;
      assert.ok(lift >= 0 && lift < 0.2, `${time}/${weather}: first person stays a touch brighter (${lift.toFixed(2)})`);
      assert.deepEqual({ ...vib, key: def.key, exposure: def.exposure }, def, `${time}/${weather}: the same light otherwise`);
      assert.deepEqual(stadiumPalette(vib, true), stadiumPalette(def, false));
      assert.deepEqual(crowdTone(vib, true, true), crowdTone(def, true, false));
      assert.ok(def.rim, `${time}/${weather}: a fill light`);
      assert.equal(def.rain, weather === "rain" ? 1 : 0);
      if (weather === "rain") assert.ok(def.turfRoughness >= 0.65 && def.turfRoughness < 0.9, "wet turf shines without glaring");
      assert.equal(def.shade > 0, time !== "night" && weather === "clear", `${time}/${weather}: only a clear sun throws the rim's shadow`);
    }
    const sp = stadiumPalette(atmosphereFor({ time, weather: "clear" }));
    assert.ok(sp.canopyEmissive > 0, `${time}: soffits stay neutral steel`);
    if (time !== "night") assert.ok(rgb(sp.concrete)[0] > rgb(sp.concrete)[2], `${time}: sunlit concrete leans warm`);
  }
  const dusk = atmosphereFor({ time: "dusk", weather: "clear" });
  assert.ok(rgb(dusk.sun.color)[0] > rgb(dusk.sun.color)[2], "warm late sun");
  assert.ok(rgb(dusk.hemi.sky)[2] > rgb(dusk.hemi.sky)[0] && rgb(dusk.rim.color)[2] > rgb(dusk.rim.color)[0], "cool sky fill");
  assert.ok(dusk.sky.horizon[0] > dusk.sky.horizon[2], "warm band low in the dusk sky");
  const night = atmosphereFor({ time: "night", weather: "clear" });
  assert.ok(night.banks === 1 && night.pool && night.crowd < dusk.crowd, "night keeps bright field lights with darker bowl");
});

test("end-zone lettering reads on every team's color, and snow lies in drifts", async () => {
  const { endZoneColors, contrast, snowCover, tileNoise } = await js("gameday/field-paint.js");
  const { TEAMS, HISTORICAL_TEAMS } = await js("render/teams.js");
  for (const [code, team] of Object.entries({ ...TEAMS, ...HISTORICAL_TEAMS })) {
    const z = endZoneColors(team);
    assert.ok(contrast(z.fill, z.ground) >= 3.4, `${code}: letters stand off the ground`);
    assert.ok(contrast(z.edge, z.fill) >= 4, `${code}: the edge stands off the letters`);
  }
  assert.ok(contrast(endZoneColors(TEAMS.NO).fill, "#ffffff") > 10, "dark letters on gold");
  assert.equal(endZoneColors(TEAMS.KC, "#123456").fill, "#123456", "a color asked for is kept");

  const S = 64;
  const n = tileNoise(S, 4, 3, 1);
  let seam = 0;
  let inner = 0;
  for (let y = 0; y < S; y++) {
    seam += Math.abs(n[y * S] - n[y * S + S - 1]);
    inner += Math.abs(n[y * S + 20] - n[y * S + 21]);
  }
  assert.ok(seam < inner * 3 + 0.5, "noise tiles without a seam");

  const at = (x, y, d = 0.5) => snowCover(x, y, d, 0.5, 0.6);
  assert.ok(at(45, 42.5, 0.9) > at(45, 42.5, 0.1) + 0.3, "thicker in drifts");
  assert.ok(at(45, 40) < at(45, 42.5), "swept back from a yard line");
  assert.ok(at(-12, 42) > at(45, 42.5), "left lying off the field");
  assert.ok(at(45, 105) < at(45, 42.5), "end zones show through");

  // The lines on snow are a dark neutral, apart from every route's color.
  const { SNOW_LINE } = await js("gameday/field-paint.js");
  const { READ_COLORS } = await js("render/read-colors.js");
  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const line = rgb(SNOW_LINE);
  assert.ok(Math.max(...line) - Math.min(...line) <= 16, "snow lines carry next to no color");
  assert.ok(contrast(SNOW_LINE, "#c8d0c8") >= 7, "and show on snow");
  for (const c of [...READ_COLORS, "#f4f6fa", "#ffd400", "#2d76ee"]) {
    assert.ok(Math.hypot(...rgb(c).map((v, i) => v - line[i])) > 120 && contrast(SNOW_LINE, c) > 3, `clear of ${c}`);
  }
});

test("contact shade reaches away from the sun only without shadow maps; rain and snow fall only when allowed", async () => {
  const { contactShade, createFalling } = await js("gameday/scene.js");
  const { atmosphereFor } = await js("gameday/atmosphere.js");
  const { createTurfArt } = await js("gameday/turf-art.js");
  const dusk = atmosphereFor({ time: "dusk", weather: "clear" });
  const day = atmosphereFor({ time: "day", weather: "clear" });
  const rain = atmosphereFor({ time: "dusk", weather: "rain" });
  const snow = atmosphereFor({ time: "day", weather: "snow" });
  assert.equal(contactShade(dusk, true).reach, 0);
  assert.ok(contactShade(dusk, true).dark > 0);
  const low = contactShade(dusk, false);
  assert.ok(low.dx * dusk.sun.dir[0] + low.dy * dusk.sun.dir[1] < 0, "away from the sun");
  assert.ok(low.reach > contactShade(day, false).reach, "longer under a lower sun");
  assert.ok(contactShade(rain, false).cast < low.cast, "fainter under cloud");

  const art = createTurfArt();
  art.begin();
  art.blob(10, 20, 2, 0.5, 0, 1, 0.5);
  art.end();
  const g = art.mesh.geometry;
  assert.equal(g.drawRange.count, 6, "two triangles");
  const [pos, idx, soft] = [g.attributes.position, g.index, g.attributes.soft];
  for (let i = 0; i < 6; i += 3) {
    const [a, b, c] = [idx.getX(i), idx.getX(i + 1), idx.getX(i + 2)];
    assert.ok((pos.getX(b) - pos.getX(a)) * (pos.getY(c) - pos.getY(a)) - (pos.getY(b) - pos.getY(a)) * (pos.getX(c) - pos.getX(a)) > 0, "faces up");
  }
  assert.equal(Math.abs(pos.getY(0) - 20), 2);
  assert.equal(Math.abs(soft.getX(0)), 1);
  art.begin();
  art.disc(10, 20, 1, "#ffffff", 1);
  art.end();
  assert.equal(soft.getX(0), 0, "other art drawn after it stays flat");

  const fall = createFalling(10);
  for (const [atm, on, seen] of [[dusk, true, false], [rain, true, true], [snow, true, true], [rain, false, false]]) {
    fall.set(atm, on);
    assert.equal(fall.mesh.visible, seen, `${atm.weather}, ${on ? "high" : "low"} rung`);
  }
  const src = (f) => fs.readFileSync(path.join(__dirname, "..", "qb", "js", "gameday", f), "utf8");
  assert.match(src("scene.js"), /precipitation = false/, "QB1's scene draws none: its overlay does");
  assert.doesNotMatch(src("index.js"), /precipitation: true/);
  assert.match(src("world.js"), /precipitation: opts\.precipitation !== false/);
});

test("the bowl carries baked shade and a closed soffit; low rungs keep a cheap sideline; only an allowed cheer stirs the crowd", async () => {
  const THREE = await js("gameday/vendor/three.module.min.js");
  const { createStadium } = await js("gameday/stadium.js");
  const { resolveTheme } = await js("render/teams.js");
  const theme = resolveTheme({ team: "KC", seedKey: "bowl", kickoff: "dusk" });
  const was = globalThis.document;
  const ctx = new Proxy(
    {
      createLinearGradient: () => ({ addColorStop() {} }),
      createRadialGradient: () => ({ addColorStop() {} }),
      createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      measureText: (t) => ({ width: String(t || "").length * 8 }),
    },
    { get: (target, prop) => (prop in target ? target[prop] : () => {}), set: () => true }
  );
  globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) };
  try {
    const build = (opts) => {
      const scene = new THREE.Scene();
      const stadium = createStadium({ scene, renderer: { capabilities: { getMaxAnisotropy: () => 4 }, initTexture() {} }, ...opts });
      stadium.setTheme(theme, { key: "" });
      stadium.setSnap({ los: 40, togo: 10, down: 1 });
      return { stadium, bowl: scene.children.find((o) => o.isMesh && o.geometry.attributes.look), side: scene.children.find((o) => o.isGroup && o.children[0] && o.children[0].renderOrder === -1).children[0] };
    };
    const { stadium, bowl, side } = build({});
    const { position, open } = bowl.geometry.attributes;
    assert.equal(open.count, position.count);
    let dark = 0;
    for (let i = 0; i < open.count; i++) if (open.getX(i) < 0.6) dark++;
    assert.ok(dark > 100, "corners of the bowl are shaded");
    // How much of the straight run behind each sideline one flat surface
    // covers from 26.5 to 27.7 yards back, at the foot of the upper fascia.
    const order = bowl.geometry.index;
    const back = (v, side) => (side > 0 ? position.getX(v) - 160 / 3 : -position.getX(v)) - 12;
    for (const side of [-1, 1]) {
      let area = 0;
      for (let i = 0; i < order.count; i += 3) {
        const t = [order.getX(i), order.getX(i + 1), order.getX(i + 2)];
        if (!t.every((v) => Math.abs(position.getZ(v) - 18.55) < 1e-3 && position.getY(v) > -5.01 && position.getY(v) < 105.01 && back(v, side) > 26.49 && back(v, side) < 27.71)) continue;
        const [a, b, c] = t;
        area += Math.abs((position.getX(b) - position.getX(a)) * (position.getY(c) - position.getY(a)) - (position.getY(b) - position.getY(a)) * (position.getX(c) - position.getX(a))) / 2;
      }
      assert.ok(area > 1.2 * 100, `a soffit closes the gap under the upper deck (${area.toFixed(1)} sq yd)`);
    }
    assert.ok(bowl.geometry.index.count / 3 < 6328 + 3000, "the bowl stays light");

    const all = { intersectsBox: () => true };
    const drawn = () => (side.intersectsFrustum(all), side.geometry.drawRange.count / 3);
    const full = drawn();
    const stir = bowl.material.uniforms.uStir.value;
    stadium.update(30, 0, 5);
    const idle = stir.y;
    stadium.update(30, 1, 5);
    assert.ok(idle > 0 && stir.y > idle * 3, "a cheer lifts the crowd");
    const high = bowl.geometry.drawRange.count;
    const before = Array.from(bowl.geometry.index.array);
    stadium.setDetail(false);
    const sticks = drawn();
    assert.ok(sticks > 0 && sticks < 1500 && sticks < full / 15, `only the sticks are left in their own draw (${sticks} of ${full})`);
    stadium.update(30, 1, 5);
    assert.equal(stir.y, 0, "no stirring on low rungs");
    const { look } = bowl.geometry.attributes;
    const figures = () => {
      const { start, count } = bowl.geometry.drawRange;
      let n = 0;
      for (let i = start; i < start + count; i++) {
        const v = bowl.geometry.index.getX(i);
        if (look.getZ(v) !== 64) continue;
        assert.ok(position.getX(v) < 0 || position.getX(v) > 160 / 3, "stand-ins stand off the field");
        n++;
      }
      return n / 3;
    };
    assert.ok(figures() > 300 && figures() < 800, `stand-ins drawn with the bowl (${figures()})`);
    assert.ok(bowl.geometry.drawRange.count < high, "and the bowl as a whole is lighter");
    stadium.update(-20, 0, 5);
    const end = bowl.geometry.drawRange.start + bowl.geometry.drawRange.count;
    assert.ok(position.getY(bowl.geometry.index.getX(end)) < 0, "the near goalpost still comes last");
    stadium.setDetail(true);
    stadium.update(30, 0, 5);
    assert.deepEqual(Array.from(bowl.geometry.index.array), before, "the full bowl comes back");
    assert.equal(drawn(), full);

    const still = build({ cheerCrowd: false, sidelines: false });
    still.stadium.update(30, 1, 5);
    assert.equal(still.bowl.material.uniforms.uStir.value.y, idle, "cheerCrowd: false ignores a cheer");
    const calm = build({ calmCrowd: true, sidelines: false });
    calm.stadium.update(30, 1, 5);
    assert.equal(calm.bowl.material.uniforms.uStir.value.y, 0, "first person's crowd holds still");
  } finally {
    if (was === undefined) delete globalThis.document;
    else globalThis.document = was;
  }
});

test("stadium cheerCrowd: false skips standing-crowd allocation, painting, and GPU upload on start and team change; default keeps cheering intact", async () => {
  const THREE = await import("../qb/js/gameday/vendor/three.module.min.js");
  const { createStadium } = await import("../qb/js/gameday/stadium.js");

  const makeTheme = (homeKey, awayKey, primary, secondary) => ({
    homeKey,
    awayKey,
    road: false,
    home: { abbr: homeKey, label: homeKey, primary, secondary },
    away: { abbr: awayKey, label: awayKey, primary: "#1d4ed8", secondary: "#93c5fd" },
  });
  const themeA = makeTheme("PHI", "DAL", "#004c54", "#a5acaf");
  const themeB = makeTheme("KC", "BUF", "#e31837", "#ffb81c");

  function runWith(opts) {
    const canvases = [];
    const initTextures = [];
    const origDocument = globalThis.document;
    const makeCtx = () => {
      const grad = { addColorStop() {} };
      const noop = () => {};
      return new Proxy(
        {
          createLinearGradient: () => grad,
          createRadialGradient: () => grad,
          createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
          measureText: (t) => ({ width: String(t || "").length * 8 }),
        },
        {
          get(target, prop) {
            return prop in target ? target[prop] : noop;
          },
          set(target, prop, value) {
            target[prop] = value;
            return true;
          },
        }
      );
    };
    globalThis.document = {
      createElement(tag) {
        assert.equal(tag, "canvas");
        const c = { width: 0, height: 0, _ctx: null, getContext: () => (c._ctx ||= makeCtx()) };
        canvases.push(c);
        return c;
      },
    };
    try {
      const scene = new THREE.Scene();
      const renderer = {
        capabilities: { getMaxAnisotropy: () => 4 },
        initTexture(tex) {
          initTextures.push(tex);
        },
      };
      const stadium = createStadium({ scene, renderer, small: false, ...opts });
      const createdCrowdCanvases = canvases.filter((c) => c.width === 1024 && c.height === 512).length;

      const bowl = scene.children.find((o) => o.material && o.material.isShaderMaterial && o.material.uniforms && o.material.uniforms.u_crowd);
      assert.ok(bowl, "bowl mesh added to scene");
      const { uniforms } = bowl.material;
      assert.ok(uniforms.uCanopyEmissive && bowl.material.vertexShader.includes("uCanopyEmissive"), "canopy glow uniform wired into the building shader");
      const seatedLower = uniforms.u_crowd.value;
      const seatedUpper = uniforms.u_upper.value;

      // Initial theme (just after game starts).
      stadium.setTheme(themeA, { key: "" });
      const afterThemeACanvases = canvases.length;
      for (let i = 0; i < 60; i++) stadium.update(20, 0, i * 0.016);
      const updateCanvasesA = canvases.length - afterThemeACanvases;
      const initAfterA = initTextures.length;
      // Check cheering beat: cheer > 0.25 and Math.floor(now * 7) % 2 === 1.
      stadium.update(20, 1, 1 / 7);
      const lowerOnCheer = uniforms.u_crowd.value;
      const upperOnCheer = uniforms.u_upper.value;
      stadium.update(20, 0, 1 / 7);
      const lowerOffCheer = uniforms.u_crowd.value;
      const upperOffCheer = uniforms.u_upper.value;

      // Team change.
      stadium.setTheme(themeB, { key: "" });
      const afterThemeBCanvases = canvases.length;
      for (let i = 0; i < 60; i++) stadium.update(20, 0, i * 0.016);
      const updateCanvasesB = canvases.length - afterThemeBCanvases;
      const initAfterB = initTextures.length;

      return {
        createdCrowdCanvases,
        updateCanvasesA,
        updateCanvasesB,
        initAfterA,
        initAfterB,
        seatedLower,
        seatedUpper,
        lowerOnCheer,
        upperOnCheer,
        lowerOffCheer,
        upperOffCheer,
      };
    } finally {
      if (origDocument === undefined) delete globalThis.document;
      else globalThis.document = origDocument;
    }
  }

  const off = runWith({ cheerCrowd: false });
  assert.equal(off.createdCrowdCanvases, 2, "cheerCrowd: false only allocates the two seated crowd canvases");
  assert.equal(off.updateCanvasesA, 0, "cheerCrowd: false paints no standing-crowd canvases after game start");
  assert.equal(off.updateCanvasesB, 0, "cheerCrowd: false paints no standing-crowd canvases after team change");
  assert.equal(off.initAfterA, 0, "cheerCrowd: false uploads no standing-crowd textures after game start");
  assert.equal(off.initAfterB, 0, "cheerCrowd: false uploads no standing-crowd textures after team change");
  assert.strictEqual(off.lowerOnCheer, off.seatedLower, "cheerCrowd: false keeps seated lower crowd texture even when cheer > 0.25");
  assert.strictEqual(off.upperOnCheer, off.seatedUpper, "cheerCrowd: false keeps seated upper crowd texture even when cheer > 0.25");

  const on = runWith({});
  assert.equal(on.createdCrowdCanvases, 4, "default cheerCrowd allocates seated and standing canvases for both tiers");
  assert.equal(on.updateCanvasesA, 2, "default cheerCrowd paints both standing-crowd canvases after game start");
  assert.equal(on.updateCanvasesB, 2, "default cheerCrowd repaints both standing-crowd canvases after team change");
  assert.equal(on.initAfterA, 2, "default cheerCrowd uploads both standing-crowd textures after game start");
  assert.equal(on.initAfterB, 4, "default cheerCrowd re-uploads both standing-crowd textures after team change");
  assert.notStrictEqual(on.lowerOnCheer, on.seatedLower, "default cheerCrowd swaps to standing lower crowd texture on cheer beat");
  assert.notStrictEqual(on.upperOnCheer, on.seatedUpper, "default cheerCrowd swaps to standing upper crowd texture on cheer beat");
  assert.strictEqual(on.lowerOffCheer, on.seatedLower, "default cheerCrowd returns to seated lower crowd texture when cheer drops");
  assert.strictEqual(on.upperOffCheer, on.seatedUpper, "default cheerCrowd returns to seated upper crowd texture when cheer drops");
});

test("stadium finePoles: the goalposts and aisle handrails leave the building for one mesh of strips that are never under a pixel wide; without it nothing changes", async () => {
  const THREE = await import("../qb/js/gameday/vendor/three.module.min.js");
  const { createStadium } = await import("../qb/js/gameday/stadium.js");

  function build(opts) {
    const origDocument = globalThis.document;
    const ctx = new Proxy(
      {
        createLinearGradient: () => ({ addColorStop() {} }),
        createRadialGradient: () => ({ addColorStop() {} }),
        createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
        measureText: (t) => ({ width: String(t || "").length * 8 }),
      },
      { get: (target, prop) => (prop in target ? target[prop] : () => {}), set: () => true }
    );
    globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) };
    try {
      const scene = new THREE.Scene();
      const stadium = createStadium({ scene, renderer: { capabilities: { getMaxAnisotropy: () => 4 }, initTexture() {} }, ...opts });
      const wearing = (name) => scene.children.filter((o) => o.isMesh && o.geometry.attributes[name]);
      return { stadium, meshes: scene.children.length, bowl: wearing("look")[0], poles: wearing("strip"), casters: scene.children.find((o) => o.castShadow && o.customDepthMaterial) };
    } finally {
      if (origDocument === undefined) delete globalThis.document;
      else globalThis.document = origDocument;
    }
  }

  const plain = build({});
  const off = build({ finePoles: false });
  const fine = build({ finePoles: true });
  assert.equal(plain.poles.length, 0, "no strips unless a game asks");
  assert.equal(off.meshes, plain.meshes);
  assert.deepEqual(off.bowl.geometry.index.array, plain.bowl.geometry.index.array);

  assert.equal(fine.poles.length, 1, "one more draw call, for all of them");
  assert.equal(fine.meshes, plain.meshes + 1);
  const GOALPOST = 5 * 40 * 3; // Five poles, ten-sided and closed.
  const HANDRAILS = 32 * 12 * 3;
  assert.equal(plain.bowl.geometry.index.count - fine.bowl.geometry.index.count, 2 * GOALPOST + HANDRAILS, "and none of them is drawn twice");
  assert.equal(fine.casters.geometry.index.count, plain.casters.geometry.index.count, "the goalposts still throw their shadows");
  const strip = 6 * 2 * 3;
  const mesh = fine.poles[0];

  // The two ends of each strip are where the pole's ends are.
  const at = mesh.geometry.attributes.position;
  const upright = [];
  for (let i = 0; i < at.count; i += 7) if (Math.abs(at.getY(i) - 110) < 1e-3 && Math.abs(at.getX(i) - (80 / 3 + 3.085)) < 1e-3) upright.push(at.getZ(i));
  assert.ok(Math.min(...upright) < 3.4 && Math.max(...upright) > 14.9, "an upright runs from the crossbar to its top");

  // As with the building, the goalpost behind the camera isn't drawn.
  // The handrails come first: they blend, and stand behind it.
  const drawn = (camY) => {
    fine.stadium.update(camY);
    const { start, count } = mesh.geometry.drawRange;
    const order = [];
    for (let i = start; i < start + count; i += strip) {
      const y = at.getY(mesh.geometry.index.getX(i));
      const x = Math.abs(at.getX(mesh.geometry.index.getX(i)) - 80 / 3);
      order.push(x < 3.2 && y > 109 && y < 114 ? "far" : x < 3.2 && y < -9 && y > -14 ? "near" : "rail");
    }
    return order;
  };
  const rails = Array(32).fill("rail");
  const five = (name) => Array(5).fill(name);
  assert.deepEqual(drawn(50), [...rails, ...five("far"), ...five("near")]);
  assert.deepEqual(drawn(-20), [...rails, ...five("far")]);
  assert.deepEqual(drawn(108), [...rails, ...five("near")]);

  // Its size in pixels follows the picture's.
  mesh.onBeforeRender({ getCurrentViewport: (v) => v.set(0, 0, 640, 360) });
  assert.equal(mesh.material.uniforms.uTall.value, 360);
});

test("stadium sidelines switch: small defaults sidelines off (QB1 phone), small + sidelines: true keeps benches, people, and bench shadows (First Person phone), desktop stays unchanged", async () => {
  const THREE = await import("../qb/js/gameday/vendor/three.module.min.js");
  const { createStadium } = await import("../qb/js/gameday/stadium.js");
  const { rungFor } = await import("../qb/js/gameday/scene.js");
  const { resolveTheme } = await import("../qb/js/render/teams.js");

  const theme = resolveTheme({ playbook: "mccarthy", seedKey: "sidelines-switch", kickoff: "night" });

  function inspect(opts) {
    const origDocument = globalThis.document;
    const makeCtx = () => {
      const grad = { addColorStop() {} };
      const noop = () => {};
      return new Proxy(
        {
          createLinearGradient: () => grad,
          createRadialGradient: () => grad,
          createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
          measureText: (t) => ({ width: String(t || "").length * 8 }),
        },
        {
          get(target, prop) {
            return prop in target ? target[prop] : noop;
          },
          set(target, prop, value) {
            target[prop] = value;
            return true;
          },
        }
      );
    };
    globalThis.document = {
      createElement(tag) {
        assert.equal(tag, "canvas");
        const c = { width: 0, height: 0, _ctx: null, getContext: () => (c._ctx ||= makeCtx()) };
        return c;
      },
    };
    try {
      const scene = new THREE.Scene();
      const renderer = {
        capabilities: { getMaxAnisotropy: () => 4 },
        initTexture() {},
      };
      const stadium = createStadium({ scene, renderer, cheerCrowd: false, ...opts });
      const casters = scene.children.find((o) => o.isMesh && o.castShadow && o.customDepthMaterial);
      const chainGroup = scene.children.find((o) => o.isGroup && o.children.length === 1 && o.children[0].isMesh && o.children[0].renderOrder === -1);
      assert.ok(casters, "shadow caster mesh added to scene");
      assert.ok(chainGroup, "sidelines mesh added to scene");
      const sidelinesMesh = chainGroup.children[0];
      const sticksOnlyIndices = sidelinesMesh.geometry.index.count;

      stadium.setTheme(theme, { key: "" });
      stadium.setSnap({ los: 40, togo: 10, down: 1 });
      const afterSnapIndices = sidelinesMesh.geometry.index.count;
      return {
        casterIndices: casters.geometry.index.count,
        sticksOnlyIndices,
        afterSnapIndices,
      };
    } finally {
      if (origDocument === undefined) delete globalThis.document;
      else globalThis.document = origDocument;
    }
  }

  const desktop = inspect({ small: false });
  const qb1Phone = inspect({ small: true });
  const fpPhone = inspect({ small: true, sidelines: true });
  const noSidelinesDesktop = inspect({ small: false, sidelines: false });

  assert.equal(qb1Phone.afterSnapIndices, qb1Phone.sticksOnlyIndices, "QB1 phone (small: true, default sidelines) skips sideline benches and people");
  assert.ok(qb1Phone.casterIndices < desktop.casterIndices, "QB1 phone skips bench shadow casters");
  assert.equal(fpPhone.afterSnapIndices, desktop.afterSnapIndices, "First Person phone (small: true, sidelines: true) builds full sideline benches and people");
  assert.ok(fpPhone.afterSnapIndices > fpPhone.sticksOnlyIndices, "First Person phone adds sideline benches and people beyond the sticks");
  assert.equal(fpPhone.casterIndices, desktop.casterIndices, "First Person phone keeps bench shadow casters");
  assert.equal(noSidelinesDesktop.afterSnapIndices, noSidelinesDesktop.sticksOnlyIndices, "explicit sidelines: false disables benches and people even when small: false");
  assert.equal(noSidelinesDesktop.casterIndices, qb1Phone.casterIndices, "explicit sidelines: false skips bench shadow casters");

  // Verify rung 0 phone vs desktop savings stay exact.
  const desktopRung = rungFor(0, false);
  const phoneRung = rungFor(0, true);
  assert.equal(desktopRung.shadow, 2048);
  assert.equal(desktopRung.second, true);
  assert.equal(desktopRung.gear, true);
  assert.equal(desktopRung.near, 8);
  assert.equal(phoneRung.shadow, 1024);
  assert.equal(phoneRung.second, false);
  assert.equal(phoneRung.gear, false);
  assert.equal(phoneRung.near, 4);
  assert.equal(phoneRung.sidelines, true);
});

test("scene gainMark overlay is strictly opt-in for First Person and draws upward-facing band, end-spot line and arrow when passed", async () => {
  const root = path.resolve(__dirname, "..");
  const sceneSrc = fs.readFileSync(path.join(root, "qb", "js", "gameday", "scene.js"), "utf8");
  const qbMainSrc = fs.readFileSync(path.join(root, "qb", "js", "main.js"), "utf8");
  const qbHtmlSrc = fs.readFileSync(path.join(root, "qb", "index.html"), "utf8");
  const pbDir = path.join(root, "playbook");

  assert.match(sceneSrc, /if \(view\.gainMark\)/, "scene.js draws the field gain mark only when view.gainMark is passed");
  assert.doesNotMatch(qbMainSrc, /gainMark|fp-yardage/, "QB1 main.js never enables First Person gainMark or yardage HUD");
  assert.doesNotMatch(qbHtmlSrc, /data-yardage|fp-yardage/, "QB1 index.html has no First Person yardage HUD");
  for (const name of fs.readdirSync(pbDir)) {
    const full = path.join(pbDir, name);
    if (fs.statSync(full).isFile() && /\.(html|css|js)$/.test(name)) {
      const txt = fs.readFileSync(full, "utf8");
      assert.doesNotMatch(txt, /gainMark|fp-yardage/, `Playbook ${name} stays untouched`);
    }
  }
});

test("createMotion keeps pre-snap motion man and defender follower facing across the line without twirling", async () => {
  const m = await load();
  const { angleDiff } = await js("sim/geom.js");
  const deg = (r) => (r * 180) / Math.PI;
  const cases = [
    { mt: "shift", formation: "gunDoubles", dir: -1, ballX: 20.0, coverage: "cover1" },
    { mt: "orbit", formation: "gunTrips", dir: 1, ballX: 33.33, coverage: "cover1" },
    { mt: "across", formation: "gunTrips", dir: 1, ballX: 33.33, coverage: "cover1" },
    { mt: "return", formation: "gunEmpty", dir: 1, ballX: 33.33, coverage: "cover1" },
    { mt: "return", formation: "gunSplit21", dir: 1, ballX: 26.67, coverage: "cover0" },
    { mt: "jet", formation: "gunTrips", dir: 1, ballX: 33.33, coverage: "cover3" },
  ];

  for (const c of cases) {
    const s = m.engine.createSnap(snapSetup(m, {
      seed: 42, los: 35, ballX: c.ballX, dir: c.dir, formation: c.formation,
      concept: "smash", kill: "stick", coverage: c.coverage, motion: { type: c.mt },
    }));
    const mm = s.byId[s.motionMan];
    assert.ok(mm, `${c.mt}/${c.formation} has a motion man`);
    const gm = m.motion.createMotion();
    m.engine.command(s, { type: "motion" });
    const f = s.motion.followerId ? s.byId[s.motion.followerId] : null;
    let gPrev = gm.pose(mm, { state: s, snap: true }, 0).face;
    let gNet = 0;
    let gMaxStep = 0;
    let fPrev = f ? gm.pose(f, { state: s, snap: true }, 0).face : 0;
    let fNet = 0;

    for (let t = 0; t < 450; t++) {
      const active = !s.motion.done;
      m.engine.step(s, m.engine.DT);
      const now = (t + 1) * m.engine.DT;
      const gf = gm.pose(mm, { state: s, snap: false }, now).face;
      const gd = angleDiff(gPrev, gf);
      gNet += gd;
      gMaxStep = Math.max(gMaxStep, Math.abs(gd));
      gPrev = gf;
      if (c.mt !== "orbit") {
        assert.ok(
          Math.abs(angleDiff(gf, -Math.PI / 2)) >= 0.35,
          `${c.mt}/${c.formation} gameday pose turned back to line at tick ${t} (face=${deg(gf).toFixed(1)} deg)`
        );
      }
      if (f) {
        const ff = gm.pose(f, { state: s, snap: false }, now).face;
        const fd = angleDiff(fPrev, ff);
        if (active) {
          fNet += fd;
          assert.ok(
            Math.abs(angleDiff(ff, Math.PI / 2)) >= 0.35,
            `${c.mt}/${c.formation} gameday follower ${f.role} turned back to offense at tick ${t} (face=${deg(ff).toFixed(1)} deg)`
          );
        }
        fPrev = ff;
      }
      if (s.motion.done) break;
    }

    assert.ok(s.motion.done, `${c.mt}/${c.formation} completed`);
    assert.ok(Math.abs(deg(gNet)) <= 5, `${c.mt}/${c.formation} gameday net yaw ${deg(gNet).toFixed(1)} deg`);
    assert.ok(deg(gMaxStep) <= 15, `${c.mt}/${c.formation} gameday single-tick jump ${deg(gMaxStep).toFixed(1)} deg`);
    if (f) {
      assert.ok(Math.abs(deg(fNet)) <= 180, `${c.mt}/${c.formation} gameday follower net yaw ${deg(fNet).toFixed(1)} deg`);
    }
  }
});

