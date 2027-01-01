"use strict";

// Runners carry on through a pressed RPO handoff
// (qb/gfx/anim/locomotion/animator.js, layers/trench.js). The handoff ends
// the play between two frames and the next frame only starts the run's
// film, so the phase changes while the play's clock stands still.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };

// When the handoff is pressed, at true size and enlarged.
const GIVE = { date: "2027-01-02", book: "reid", pick: "give", at: 0.3 };
const GIVE_BIG = { date: "2027-01-02", book: "reid", pick: "give", at: 0.5 };

let M, E, lib, builds, clips, theme;
test.before(async () => {
  const files = { core: "gfx/anim/core.js", cap: "js/gameday/captured.js", gltf: "gfx/anim/gltf.js", themes: "js/render/teams.js", lib: "gfx/anim/locomotion/library.js",
    anim: "gfx/anim/locomotion/animator.js", engine: "js/sim/engine.js", game: "js/sim/game.js", knobs: "js/sim/knobs.js", film: "js/sim/run-film.js" };
  M = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([k, f]) => [k, await load(f)])));
  E = M.engine;
  lib = M.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin"));
  builds = M.core.describeBuilds({ receiver: await M.gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) }, lib);
  theme = M.themes.resolveTheme({ playbook: "reid", seedKey: "give", kickoff: "day", weather: { kind: "clear" } });
  clips = M.cap.parseClips(bytes("js/gameday/assets/mocap.bin"));
});

const far = (a, b, from = 0) => { let e = 0; for (let i = from; i < a.length; i += 3) e = Math.max(e, Math.hypot(a[i] - b[i], a[i + 1] - b[i + 1], a[i + 2] - b[i + 2])); return e; };
// Knees, ankles, toes and hands, in yards on the field.
const BONES = [13, 14, 15, 23, 24, 25, 10, 20];
function limbs(m) {
  const g = m.fk.gp, f = m.frame, c = Math.cos(f.face) * f.k, s = Math.sin(f.face) * f.k, out = new Float32Array(BONES.length * 3);
  BONES.forEach((b, i) => { const x = g[b * 3], y = g[b * 3 + 1], z = g[b * 3 + 2]; out.set([f.x + z * c - x * s, f.y + z * s + x * c, y * f.k], i * 3); });
  return out;
}

function rpo({ date, book }) {
  const day = JSON.parse(fs.readFileSync(path.join(__dirname, `fixtures/first-snaps/${date}.json`), "utf8")), b = day.books[book], sc = b.scenarios[0];
  const game = M.game.createGame("daily", M.knobs.KNOBS, { dateKey: day.date, playbook: book, snapOptions: { protectionCalls: true, scramble: true, fullCall: true, playerEyes: true }, prebuilt: { scenarios: b.scenarios, weather: b.weather } });
  const s = E.createSnap({ ...M.game.snapSetup(game, sc), playClock: 20 });
  s.analysis = sc.analysis;
  E.command(s, { type: "set" });
  assert.ok(s.drop.rpo, "the snap is an RPO");
  return s;
}

// A give pressed early waits for the mesh (s.rpoRun.asked), where the step
// that reaches it hands off. Here that step is drawn first and the handoff
// is made right after it, on the same instant.
function awaitMesh(s, draw) {
  const mesh = s.drop.mesh;
  let d;
  for (let n = 0; n < 600 && s.phase === "live" && !s.qbPulled; n++) {
    if (s.t + E.DT < mesh) { E.step(s, E.DT); d = draw(); continue; }
    s.drop.mesh = s.t + 2 * E.DT;
    E.step(s, E.DT);
    s.drop.mesh = mesh;
    d = draw();
    // (A press is taken up to 0.1 s past the mesh; a late back takes longer.)
    if (s.t >= mesh + 0.1) s.drop.mesh = s.t;
    E.command(s, { type: "give" });
    s.drop.mesh = mesh;
  }
  return d;
}

// Plays up to `at`, presses the handoff and watches the runners after it.
function give(pin, scale = 1) {
  const { at } = pin, s = rpo(pin), core = M.core.createCore({ clips, theme, builds });
  let now = 1, n = 0;
  const draw = (cut = false) => { now += E.DT; return core.update({ state: s, theme, now, lead: 0, cut, scale, ballScale: scale }); };
  draw(true);
  while (s.phase === "presnap" && n < 900) { if (n++ % 27 === 20) E.command(s, { type: "hut" }); E.step(s, E.DT); draw(); }
  let d;
  while (s.phase === "live" && s.t < at - 1e-6) { E.step(s, E.DT); d = draw(); }
  const waits = !!s.rpoRun;
  if (waits) {
    assert.ok(E.command(s, { type: "give" }));
    assert.equal(s.rpoRun.asked, s.t, "the give waits for the mesh");
    d = awaitMesh(s, draw) || d;
  }
  // (By the mesh most runners are out of their start.)
  const runners = d.men.filter((m) => m.anim && (m.anim.state === "start" || (waits && m.anim.state === "run")) && m.wL === 1).map((m) => m.id);
  const was = new Map(d.men.map((m) => [m.id, { J: limbs(m), clip: m.anim && m.anim.clip, switches: m.anim && m.anim.switches }]));

  if (!waits) assert.ok(E.command(s, { type: "give" }));
  s.runAwaitingFilm = false;
  const film = M.film.createRunFilm(s);
  d = draw();
  assert.equal(s.phase, "yac");
  assert.equal(d.dt, 0, "the film starts on the same instant");
  let still = 0, after = 0;
  for (const m of d.men) if (runners.includes(m.id)) {
    assert.equal(m.anim.clip, was.get(m.id).clip, `${m.id} keeps his clip`);
    assert.equal(m.anim.switches, was.get(m.id).switches);
    still = Math.max(still, far(limbs(m), was.get(m.id).J) / scale);
  }
  // A held frame right after it changes nothing.
  const held = d.men.map((m) => Array.from(m.fk.gp));
  assert.deepEqual(draw().men.map((m) => Array.from(m.fk.gp)), held);
  for (let i = 0; i < 6; i++) {
    for (const m of d.men) if (runners.includes(m.id)) was.get(m.id).J = limbs(m);
    film.step(E.DT); d = draw();
    for (const m of d.men) {
      assert.ok(m.fk.gp.every(Number.isFinite), m.id);
      if (runners.includes(m.id)) after = Math.max(after, far(limbs(m), was.get(m.id).J) / scale);
    }
  }
  assert.deepEqual(core.layerErrors, []);
  return { runners, still, after };
}

test("runners keep their stride when an RPO handoff is pressed", () => {
  for (const [pin, scale] of [[GIVE, 1], [GIVE_BIG, 1.75]]) {
    const { at } = pin, r = give(pin, scale);
    assert.ok(r.runners.length >= 2, `${at}: ${r.runners}`);
    assert.ok(r.still < 0.25, `${at} x${scale}: moved ${r.still} on the still frame`);
    assert.ok(r.after < 0.4, `${at} x${scale}: moved ${r.after} in one frame after`);
  }
});

// A runner bursting from a standstill, with an empty step at `stop`.
function burst(fps, stop) {
  const a = M.anim.createAnimator(lib, { seed: 3 }), dt = 1 / fps, out = [], inp = { x: 0, y: 0, vx: 0, vy: 0, face: 0, flags: M.anim.FLAG.STANCE_WR };
  for (let i = 0; i < 10; i++) a.update(inp, dt);
  inp.flags = 0;
  let state = "";
  for (let i = 0; i < Math.round(fps * 0.8); i++) {
    inp.vx = Math.min(8, inp.vx + 10 * dt); inp.x += inp.vx * dt;
    a.update(inp, dt);
    if (i === Math.round(stop * fps)) {
      state = a.state;
      const J = a.joints(new Float32Array(57)), clip = a.clip, surge = a.surge;
      a.update(inp, 0);
      assert.equal(a.clip, clip); assert.equal(a.surge, surge);
      assert.equal(far(a.joints(new Float32Array(57)), J, 3), 0);
    }
    out.push(a.joints(new Float32Array(57)));
  }
  return { state, out };
}

test("an empty step leaves a start exactly as it was, at any frame rate", () => {
  for (const fps of [20, 60, 144]) {
    const plain = burst(fps, -1), held = burst(fps, 0.3);
    assert.equal(held.state, "start", `${fps} fps`);
    held.out.forEach((J, i) => assert.ok(far(J, plain.out[i], 3) < 1e-4, `${fps} fps, frame ${i}`));
  }
});

test("a runner reset or moved far away still starts over on an empty step", () => {
  const a = M.anim.createAnimator(lib, { seed: 3 }), inp = { x: 0, y: 0, vx: 0, vy: 0, face: 0, flags: 0 };
  a.update(inp, 0);
  assert.ok(a.started && a.joints(new Float32Array(57)).every(Number.isFinite));
  a.update({ ...inp, x: 10, face: 1 }, 0);
  assert.equal(a.x, 10); assert.equal(a.heading, 1);
  a.reset();
  a.update({ ...inp, x: 10.5, face: 2 }, 0);
  assert.equal(a.heading, 2);
});
