"use strict";

// Gameday (the 3D look): the parts that are plain logic and run without a
// browser. When the look is used, how bodies are posed and move, where the
// camera goes, and the light for each kickoff and weather.

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const js = (file) => import(pathToFileURL(path.join(__dirname, "..", "qb", "js", file)).href);

async function load() {
  const [policy, rig, motion, rigs, atmosphere, engine, knobs, camera, teams] = await Promise.all(
    ["gameday/policy.js", "gameday/rig.js", "gameday/motion.js", "gameday/rigs.js", "gameday/atmosphere.js", "sim/engine.js", "sim/knobs.js", "render/camera.js", "render/teams.js"].map(js)
  );
  return { policy, rig, motion, rigs, atmosphere, engine, knobs, camera, teams };
}

function snapSetup(m, overrides = {}) {
  return { seed: 42, knobs: m.knobs.KNOBS, los: 30, ballX: 160 / 6, dir: 1, down: 1, togo: 10, formation: "gunTrips", concept: "stick", kill: "verts", coverage: "cover3", ...overrides };
}

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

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
  const { createWatch, summarize } = (await load()).policy;
  const run = (w, ms, rung, n) => {
    const seen = new Set();
    for (let i = 0; i < n; i++) seen.add(w.push(ms, rung));
    return seen;
  };
  assert.deepEqual([...run(createWatch(), 16.7, 0, 600)], ["hold"]);
  assert.deepEqual([...run(createWatch(), 16.7, 3, 600)], ["hold"]);
  // Far off the pace above the bottom rung: lower, never fall.
  const slow = run(createWatch(), 55, 1, 200);
  assert.ok(slow.has("lower"));
  assert.ok(!slow.has("fall"));
  // Still missing at the bottom rung: fall back to 2D.
  assert.ok(run(createWatch(), 33, 3, 200).has("fall"));
  // A steady 50 fps at the bottom rung is fine.
  assert.ok(!run(createWatch(), 20, 3, 600).has("fall"));
  // Nowhere near: straight to the lowest quality, then out, within seconds.
  const crawl = createWatch();
  let ms = 0;
  let verdict = "hold";
  while (verdict === "hold" && ms < 20000) verdict = crawl.push(300, 0, (ms += 300));
  assert.equal(verdict, "floor");
  assert.ok(ms <= 2400, `floor after ${ms} ms`);
  verdict = "hold";
  while (verdict === "hold" && ms < 20000) verdict = crawl.push(300, 3, (ms += 300));
  assert.equal(verdict, "fall");
  assert.ok(ms <= 8000, `fall after ${ms} ms`);
  // A tab coming back from the background is not a slow device.
  assert.deepEqual([...run(createWatch(), 5000, 3, 300)], ["hold"]);
  // A few long frames among smooth ones (a snap, a shader compile) don't count.
  const w = createWatch();
  const out = new Set();
  for (let i = 0; i < 600; i++) out.add(w.push(i % 20 === 0 ? 60 : 16.7, 3));
  assert.deepEqual([...out], ["hold"]);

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
  const state = m.engine.createSnap(snapSetup(m, { seed: 12, los: 35, formation: "gunTrey", concept: "rbScreen", kill: "stick", coverage: "cover3", auto: true }));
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
  let thrown = false;
  const seen = { held: 0, ran: 0, blocked: 0 };
  let turned = 0;
  let astray = 0;
  for (let i = 0; i < 1200 && state.phase !== "dead"; i++) {
    if (!thrown && state.phase === "live" && state.t >= 1.4) {
      m.engine.command(state, { type: "throw", id: back.id, throwType: "touch" });
      thrown = true;
    }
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
        continue;
      }
      const since = state.t - state.screen.releasedAt;
      const man = sb.engaged ? state.byId[sb.engaged] : null;
      const speed = Math.hypot(p.vx, p.vy);
      // As he lets his rusher go he is still drifting back; he doesn't turn
      // his back on the play for it.
      if (since < 0.6) turned = Math.max(turned, apart(o.face, Math.PI / 2));
      // On his way to the wall he is a runner, facing the way he goes.
      if (!man && speed > 3 && since > 0.8) {
        assert.equal(o.kind, "run", who);
        astray = Math.max(astray, apart(o.face, Math.atan2(p.vy, p.vx)));
        seen.ran++;
      }
      // With a man in front of him he is a blocker again.
      if (man && Math.hypot(man.x - p.x, man.y - p.y) < 1.5 && o.kind === "block") seen.blocked++;
    }
  }
  assert.equal(state.result.kind, "complete");
  assert.ok(seen.held > 60 && seen.ran > 100 && seen.blocked > 20, `the line held, ran and blocked (${JSON.stringify(seen)})`);
  assert.ok(turned < 1.2, `a lineman just let go was drawn turned ${turned.toFixed(2)} rad from downfield`);
  assert.ok(astray < 0.5, `a lineman running to the wall was drawn ${astray.toFixed(2)} rad off the way he ran`);
});

test("bodies: once the ball is out and his rusher has shed him, a lineman stops blocking and jogs after it", async () => {
  const m = await load();
  const state = m.engine.createSnap(snapSetup(m, { seed: 11, los: 35, formation: "gunTrips", concept: "verts", kill: "stick", coverage: "cover3", auto: true }));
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
  let thrown = false;
  const seen = { locked: 0, jogging: 0 };
  let astray = 0;
  for (let i = 0; i < 1200 && state.phase !== "dead"; i++) {
    if (!thrown && state.phase === "live" && state.t >= 2.6) {
      m.engine.command(state, { type: "throw", id: state.reads[0].id, throwType: "bullet" });
      thrown = true;
    }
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
      if (speed > 2 && state.t - state.ball.releaseT > 1.2) {
        assert.equal(o.kind, "run", who);
        astray = Math.max(astray, apart(o.face, Math.atan2(p.vy, p.vx)));
        seen.jogging++;
      }
    }
  }
  assert.equal(state.result.kind, "complete");
  assert.ok(seen.locked > 50 && seen.jogging > 200, `linemen were locked up, then jogged (${JSON.stringify(seen)})`);
  assert.ok(astray < 0.35, `a jogging lineman was drawn ${astray.toFixed(2)} rad off the way he went`);
});

test("the catch: the receiver is drawn easing onto the ball instead of jumping to it", async () => {
  const m = await load();
  const { createCatchEase } = m.motion;
  const DT = m.engine.DT;
  let reaches = 0;
  let onTheWhistle = 0;
  for (const [concept, formation] of [["verts", "gunTrips"], ["stick", "gunTrips"], ["smash", "gunTrips"]]) {
    for (let seed = 1; seed <= 20; seed++) {
      const state = m.engine.createSnap(snapSetup(m, { seed, los: 35, formation, concept, kill: concept === "stick" ? "verts" : "stick", coverage: ["cover3", "cover1", "cover2"][seed % 3], auto: true }));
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
          if (!thrown && state.phase === "live" && state.t >= 1.6 && state.reads.length) {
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
  assert.ok(reaches >= 8, `only ${reaches} reaches of 0.3 yd or more in sixty snaps`);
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
  const { isFlip, flightHeight, ballHolder, createMeshEase } = m.motion;
  const seen = { ride: 0, mesh: 0, flip: 0, low: 0, reach: 0 };
  let highest = 0;
  let closest = Infinity;
  let stepped = 0;
  const ease = createMeshEase();
  const flipped = playCall(m, { seed: 4, formation: "gunTrey", concept: "shovel", coverage: "cover1" }, { at: 0.5, route: "shovel", type: "touch" }, (state, poses, now) => {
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
      assert.ok(e && e.id === back.id, "the back is drawn stepping in");
      const gap = Math.hypot(state.qb.x - back.x - e.dx, state.qb.y - back.y - e.dy);
      closest = Math.min(closest, gap);
      stepped = Math.max(stepped, Math.hypot(e.dx, e.dy));
    }
    if (state.ball.state === "air") {
      assert.ok(isFlip(state));
      // Pushed from the belt, never up at a thrower's release point.
      highest = Math.max(highest, flightHeight(state));
      assert.ok(state.ball.z > 1.6, "the simulation flies it from a thrower's release point");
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
  assert.ok(highest < 1.35, `the flip was drawn ${highest.toFixed(2)} yd up`);
  assert.ok(stepped > 0.3 && closest > 0.9, `the back stepped in ${stepped.toFixed(2)} yd, to ${closest.toFixed(2)} yd from the quarterback`);

  // No press: the ball rides to the back, and at the whistle he has it.
  const given = playCall(m, { seed: 4, formation: "gunTrey", concept: "shovel", coverage: "cover1" }, null, (state, poses) => {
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
  assert.equal(flightHeight(pass), Math.max(0.12, pass.ball.z));
});

test("screens: the man it goes to sells a block first, a back runs to his block, and blockers face their men", async () => {
  const m = await load();
  const apart = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  // The TE screen: set as a blocker while his route holds him, then out.
  const seen = { sold: 0, slipped: 0, ran: 0 };
  playCall(m, { seed: 4, formation: "aceTwins", concept: "teScreen" }, { at: 1.5, route: "screen", type: "touch" }, (state, poses) => {
    const te = state.offense.find((p) => p.routeKey === "screen");
    const o = poses.get(te.id);
    const held = state.t < (te.route.delay || 0) + (te.releaseDelay || 0);
    if (state.phase === "live" && held && state.t > 0.15) {
      assert.equal(o.kind, "block", `the tight end at ${state.t.toFixed(2)} s`);
      seen.sold++;
    } else if (state.phase === "live" && !held && Math.hypot(te.vx, te.vy) > 3) {
      assert.equal(o.kind, "run", `the tight end at ${state.t.toFixed(2)} s`);
      seen.slipped++;
    }
    // A back sprinting to where he will block is drawn running that way.
    for (const p of state.offense) {
      if (p.pos === "OL" || p.status !== "blocking" || state.phase !== "live") continue;
      const speed = Math.hypot(p.vx, p.vy);
      const man = p.block && p.block.rusherId ? state.byId[p.block.rusherId] : null;
      if (speed > 5.5 && !man && p.vy > 0) {
        const b = poses.get(p.id);
        assert.notEqual(b.kind, "block", `${p.id} at ${state.t.toFixed(2)} s, ${speed.toFixed(1)} yd/s`);
        assert.ok(apart(b.face, Math.atan2(p.vy, p.vx)) < 0.6, `${p.id} runs the way he faces`);
        seen.ran++;
      }
    }
  });
  assert.ok(seen.sold > 20 && seen.slipped > 20 && seen.ran > 10, JSON.stringify(seen));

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
  const state = playAndPose(m, snapSetup(m, { seed: 7, formation: "gunDoubles", concept: "texas", coverage: "cover1Dog", auto: true }), 1.9, visit);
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
  const { cameraGoal } = m.rigs;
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
            assert.ok(g.y >= -32.5 || g.z >= 47.5, where);
            assert.ok(g.z > 3 && g.z < 175 && g.y < g.ly, where);
          }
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
