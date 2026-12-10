"use strict";

// The first-person prototype (qb/fp): the camera math, the helmet view, the
// low-poly figures and the quality scaler. The WebGL drawing itself needs a
// browser; everything it is fed is checked here.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..");
const load = (file) => import(pathToFileURL(path.join(ROOT, "qb", file)).href);
const fp = (file) => load(`fp/js/${file}`);
const sim = (file) => load(`js/sim/${file}`);

async function daily() {
  const [{ createGame, startSnap, nextScenario }, { KNOBS }] = await Promise.all([sim("game.js"), sim("knobs.js")]);
  const game = createGame("daily", KNOBS, { dateKey: "2026-12-10", playbook: "mccarthy" });
  return { game, state: startSnap(game, nextScenario(game)) };
}

function batches(sizes) {
  const make = (capacity) => ({ data: new Float32Array(capacity * 20), n: 0, capacity });
  return { box: make(sizes[0]), taper: make(sizes[1]), sphere: make(sizes[2]), cyl: make(sizes[3]) };
}

const finite = (arr, n) => {
  for (let i = 0; i < n; i++) if (!Number.isFinite(arr[i])) return false;
  return true;
};

test("the camera puts what is ahead in the middle and what is right on the right", async () => {
  const m = await fp("mat.js");
  const basis = m.headBasis(m.newBasis(), Math.PI / 2, 0, 0);
  const vp = m.multiply(m.mat4(), m.perspective(m.mat4(), 1.1, 1.6, 0.1, 500), m.viewMatrix(m.mat4(), [20, 10, 1.7], basis));
  const ahead = m.projectPoint(vp, 20, 40, 1.7, 1600, 1000);
  assert.ok(Math.abs(ahead.x - 800) < 0.01 && Math.abs(ahead.y - 500) < 0.01, `straight ahead is the middle of the screen (${ahead.x}, ${ahead.y})`);
  assert.ok(m.projectPoint(vp, 30, 40, 1.7, 1600, 1000).x > 800, "the offense's right is screen right");
  assert.ok(m.projectPoint(vp, 20, 40, 5, 1600, 1000).y < 500, "up is up");
  assert.equal(m.projectPoint(vp, 20, -5, 1.7, 1600, 1000), null, "behind him is not drawn");
  const turned = m.headBasis(m.newBasis(), 1.1, -0.2, 0.3);
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  for (const [a, b] of [[turned.r, turned.u], [turned.r, turned.f], [turned.u, turned.f]]) assert.ok(Math.abs(dot(a, b)) < 1e-9);
  for (const a of [turned.r, turned.u, turned.f]) assert.ok(Math.abs(dot(a, a) - 1) < 1e-9);
});

test("the helmet view stands where the QB stands and looks where his eyes go", async () => {
  const v = await fp("view.js");
  const { command, step } = await sim("engine.js");
  const { state } = await daily();
  const view = v.createView();
  const ctx = { qbX: state.qb.x, qbY: state.qb.y, atLine: 1, look: { yaw: 0.4, pitch: 0 }, mouseLook: false, ball: [0, 0, 0], deadFor: 0, calm: true };
  v.updateView(view, state, ctx, 1 / 60);
  assert.ok(Math.abs(view.x - state.qb.x) < 1e-9 && Math.abs(view.y - state.qb.y) < 1e-9, "a new snap cuts to his spot");
  assert.ok(Math.abs(view.yaw - (Math.PI / 2 + 0.4)) < 1e-9, "before the snap the arrow keys turn his head");
  assert.ok(view.z > 1.5 && view.z < 1.9, "eye height is a standing man's");

  command(state, { type: "set" });
  for (let i = 0; i < 600 && state.phase === "presnap"; i++) {
    command(state, { type: "hut" });
    step(state);
  }
  assert.equal(state.phase, "live");
  // Through the drop, until his eyes have settled on a man.
  for (let i = 0; i < 50 || state.qbEyes.stare < 0.2; i++) {
    assert.ok(i < 400, "his eyes settle");
    step(state);
    ctx.qbX = state.qb.x;
    ctx.qbY = state.qb.y;
    v.updateView(view, state, ctx, 1 / 60);
  }
  const off = Math.abs(Math.atan2(Math.sin(view.yaw - state.qbEyes.angle), Math.cos(view.yaw - state.qbEyes.angle)));
  assert.ok(off < 0.12, `after the snap the view follows the sim's eyes (off by ${off.toFixed(3)})`);
  assert.ok(Math.hypot(view.x - state.qb.x, view.y - state.qb.y) < 0.3, "and drops back with him");

  const first = state.byId[state.reads[0].id];
  const bearing = Math.atan2(first.y - state.qb.y, first.x - state.qb.x);
  assert.equal(v.aimedReceiver(state, bearing, state.qb.x, state.qb.y), first, "mouse look picks the man he's looking at");
  assert.equal(v.aimedReceiver(state, bearing + Math.PI, state.qb.x, state.qb.y), null, "and nobody when he looks away");
  assert.ok(v.huddleSpot(state, state.qb).y < state.los - 8, "the huddle is behind the ball");
});

test("every player is drawn with a fixed number of parts through a whole snap", async () => {
  const f = await fp("figures.js");
  const w = await fp("world.js");
  const { CAPACITY } = await fp("renderer.js");
  const { command, step, autoThrowType } = await sim("engine.js");
  const { resolveTheme } = await load("js/render/teams.js");
  const { state, game } = await daily();
  const theme = resolveTheme({ playbook: "mccarthy", seedKey: game.seedKey });
  const kits = { O: w.kitFor(theme.offense), D: w.kitFor(theme.defense) };
  const players = [...state.offense, ...state.defense];
  assert.equal(players.length, 22);
  const b = batches(CAPACITY.dyn);
  const draw = (deadFor = 0, fallers = null) => {
    for (const k of Object.values(b)) k.n = 0;
    for (const p of players) {
      const top = f.emitFigure(b, p, p.x, p.y, kits[p.side], { state, huddle: false, deadFor, fallers });
      assert.ok(top > 0.2 && top < 2.4, `helmet height ${top}`);
    }
    for (const [name, k] of Object.entries(b)) {
      assert.equal(k.n, 22 * f.PARTS_PER_FIGURE[name], `${name} instances`);
      assert.ok(finite(k.data, k.n * 20), `${name} matrices are finite`);
    }
    w.emitSticks(b, state.los, state.los + state.togo);
    f.emitBall(b.sphere, 10, 10, 2, 1, 2, 0.5);
    for (const [name, k] of Object.entries(b)) assert.ok(k.n <= k.capacity, `${name} fits its buffer`);
  };
  draw();
  command(state, { type: "set" });
  for (let i = 0; i < 600 && state.phase === "presnap"; i++) {
    command(state, { type: "hut" });
    step(state);
  }
  let thrown = false;
  for (let i = 0; i < 900 && state.phase !== "dead"; i++) {
    step(state);
    if (!thrown && state.t > state.beats[0] + 0.2) {
      const r = state.byId[state.reads[0].id];
      thrown = command(state, { type: "throw", id: r.id, throwType: autoThrowType(state, r) });
    }
    if (i % 5 === 0) draw();
  }
  assert.equal(state.phase, "dead");
  draw(0.6, f.whoFalls(state));
});

test("the stadium fits its buffers in every light", async () => {
  const w = await fp("world.js");
  const { CAPACITY } = await fp("renderer.js");
  const { resolveTheme } = await load("js/render/teams.js");
  for (const kickoff of ["day", "dusk", "night"]) {
    for (const kind of ["clear", "wind", "rain", "snow"]) {
      const theme = resolveTheme({ playbook: "reid", seedKey: "t", kickoff, weather: { kind }, road: kind === "rain" });
      const L = w.lightingFor(theme);
      for (const key of ["sun", "sunCol", "skyAmb", "gndAmb", "zenith", "horizon", "fogCol", "ground", "crowd", "shadeEdge"]) assert.ok(L[key].every(Number.isFinite), `${kickoff}/${kind} ${key}`);
      assert.ok(Math.abs(Math.hypot(...L.sun) - 1) < 1e-9);
      const stands = w.buildStands(theme);
      const stride = w.STAND_LAYOUT.reduce((a, c) => a + c, 0);
      assert.equal(stands.length % (stride * 3), 0);
      assert.ok(finite(stands, stands.length));
      const b = batches(CAPACITY.statics);
      w.buildStatics(b, theme);
      for (const [name, k] of Object.entries(b)) {
        assert.ok(k.n > 0 && k.n < k.capacity, `${name}: ${k.n} of ${k.capacity}`);
        assert.ok(finite(k.data, k.n * 20));
      }
      assert.ok(w.crowdMean(theme).every((c) => c >= 0 && c <= 1));
    }
  }
  const helmet = w.buildHelmet([0.1, 0.1, 0.1]);
  assert.equal(helmet.length % 18, 0);
  assert.ok(finite(helmet, helmet.length));
});

test("the quality scaler steps down when frames run long and climbs back when they don't", async () => {
  const { createGovernor, createMeter, SCALES } = await fp("perf.js");
  const g = createGovernor();
  const run = (ms, gap) => {
    let changes = 0;
    for (let t = 0; t < ms; t += gap) if (g.tick(gap)) changes += 1;
    return changes;
  };
  run(3000, 16.7);
  assert.equal(g.level, 0, "a steady 60 stays at full quality");
  assert.equal(g.tick(4000), false, "a tab switch is not a slow frame");
  run(3000, 33.4);
  assert.ok(g.level >= 2, `30 fps steps down (level ${g.level})`);
  const low = g.level;
  run(30000, 16.7);
  assert.ok(g.level < low, "a calm stretch steps back up");
  run(60000, 40);
  assert.equal(g.level, SCALES.length - 1, "and it stops at the last step");
  const fixed = createGovernor({ start: 2, enabled: false });
  for (let i = 0; i < 400; i++) fixed.tick(50);
  assert.equal(fixed.level, 2, "a fixed quality stays put");

  const m = createMeter(100);
  for (let i = 0; i < 99; i++) m.add(16.7, 0.5);
  m.add(50, 2);
  const s = m.summary();
  assert.equal(s.frames, 100);
  assert.equal(s.hitches, 1);
  assert.ok(Math.abs(s.median - 16.7) < 0.01 && Math.abs(s.max - 50) < 0.01);
});

test("the page keeps the site's strict policy and loads nothing from elsewhere", () => {
  const dir = path.join(ROOT, "qb", "fp");
  const html = fs.readFileSync(path.join(dir, "index.html"), "utf8");
  const main = fs.readFileSync(path.join(ROOT, "qb", "index.html"), "utf8");
  const policy = (text) => text.match(/Content-Security-Policy"\s+content="([^"]+)"/)[1];
  assert.equal(policy(html), policy(main), "same policy as the main game");
  assert.ok(html.includes('name="robots" content="noindex"'), "the prototype stays out of search");
  const files = [html, fs.readFileSync(path.join(dir, "fp.css"), "utf8"), ...fs.readdirSync(path.join(dir, "js")).map((f) => fs.readFileSync(path.join(dir, "js", f), "utf8"))];
  for (const text of files) assert.ok(!/https?:\/\//.test(text), "no absolute URLs: everything is served from this site");
  for (const [, src] of html.matchAll(/(?:src|href)="([^"]+)"/g)) assert.ok(src.startsWith("/"), `${src} is a same-site path`);
});

test("every shader is GLSL ES 3.00", async () => {
  const sh = await fp("shaders.js");
  const names = Object.keys(sh);
  assert.ok(names.length >= 12);
  for (const name of names) {
    assert.ok(sh[name].startsWith("#version 300 es\n"), name);
    if (name.endsWith("_FS")) assert.ok(/precision (highp|mediump) float;/.test(sh[name]), `${name} sets a precision`);
  }
});
