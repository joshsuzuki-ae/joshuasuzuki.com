"use strict";

// Steps of almost no time between frames (qb/gfx/anim/driver.js,
// locomotion/steady.js). A paused game's clock can creep by rounding error.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };

let L, A, S, F, core, plays, lib, clips, builds, theme, day;
test.before(async () => {
  let cap, gltf, themes;
  [L, A, S, F, core, cap, gltf, themes, plays] = await Promise.all([
    ...["library", "animator", "steer", "steady"].map((f) => `gfx/anim/locomotion/${f}.js`),
    "gfx/anim/core.js", "js/gameday/captured.js", "gfx/anim/gltf.js", "js/render/teams.js", "../scripts/gfx-preview/plays.js"].map(load));
  lib = L.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin"));
  clips = cap.parseClips(bytes("js/gameday/assets/mocap.bin"));
  builds = core.describeBuilds({ receiver: await gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) }, lib);
  theme = themes.resolveTheme({ playbook: "reid", seedKey: "hold", kickoff: "day", weather: { kind: "clear" } });
  day = JSON.parse(fs.readFileSync(path.join(__dirname, `fixtures/first-snaps/${plays.PLAYS[0].date}.json`), "utf8"));
});

const far = (a, b, from = 0) => { let e = 0; for (let i = from; i < a.length; i += 3) e = Math.max(e, Math.hypot(a[i] - b[i], a[i + 1] - b[i + 1], a[i + 2] - b[i + 2])); return e; };
const poses = (o) => new Map(o.men.map((m) => [m.id, Float32Array.from(m.fk.gp)]));

// Runs a snap, holds it for a few frames whose clock creeps, and runs on.
function hold(creep, { wall = false } = {}) {
  const c = core.createCore({ clips, theme, builds }), d = plays.createPlay(day, { ...plays.PLAYS[0], pre: 0.05 });
  let now = 100, i = 0;
  const step = (lead = 0) => c.update({ state: d.state, theme, now, lead, cut: i++ === 0 });
  const run = () => { d.tick(); now += 1 / 60; return step(); };
  step();
  while (!d.over && (d.state.phase === "presnap" || d.state.t < 1)) run();
  assert.ok(!d.over, "the play is still on at 1 s");
  now += 1 / 60;
  const before = poses(step()), dts = [];
  let o;
  for (let k = 1; k <= 4; k++) { now += wall ? creep : 1 / 60; o = step(wall ? 0 : k * creep); dts.push(o.dt); }
  const held = poses(o), after = [];
  for (let k = 0; k < 5; k++) after.push(poses(run()));
  assert.deepEqual(c.layerErrors, []);
  return { before, held, after, dts };
}
const apart = (a, b) => { let e = 0; for (const [id, p] of a) if (b.has(id)) e = Math.max(e, far(p, b.get(id))); return e; };

test("rounding in a held clock holds every pose and leaves the legs sound after", () => {
  const still = hold(0);
  for (const opts of [{}, { wall: true }]) {
    const r = hold(1e-12, opts);
    assert.deepEqual(r.dts, [0, 0, 0, 0]);
    assert.equal(apart(r.before, r.held), 0);
    r.after.forEach((a, k) => assert.ok(apart(a, still.after[k]) < 1e-3, `frame ${k}: ${apart(a, still.after[k])}`));
  }
});

test("a stray step far shorter than a frame does not fling the legs", () => {
  const still = hold(0), r = hold(5e-5);
  assert.ok(r.dts[0] > 0);
  r.after.forEach((a, k) => assert.ok(apart(a, still.after[k]) < 0.2, `frame ${k}: ${apart(a, still.after[k])}`));
});

test("the leg follower keeps its speed through a very short step", () => {
  for (const dt of [1e-15, 1e-9, 1e-6, 1e-4, 1e-3]) {
    const f = F.createFollow();
    let x = 0;
    for (let i = 0; i < 10; i++) F.follow(f, (x += 8 / 60), 0, 0, 300, 1 / 60, true, 0, 0, 0);
    x += 8 * dt + 1e-3;
    if (F.follow(f, x, 0, 0, 300, dt, true, 0, 0, 0)) F.settleFollow(f, f.p[0], 0, 2e-3, dt);
    assert.ok(Math.hypot(...f.v) < 12 && Math.hypot(...f.tv) < 12, `${dt}: ${f.v} ${f.tv}`);
    const was = f.p[0];
    F.follow(f, (x += 8 / 60), 0, 0, 300, 1 / 60, true, 0, 0, 0);
    assert.ok(Math.abs(f.p[0] - was - 8 / 60) < 0.05, `${dt}: ${f.p[0] - was}`);
  }
});

test("the leg follower still eases a jump over many very short steps", () => {
  const ease = (n) => {
    const f = F.createFollow(), dt = 1 / 60 / n;
    let x = 0, off = 0, most = 0;
    for (let i = 0; i < 60 * n; i++) {
      x += 5 * dt;
      const to = x + (i >= 10 * n ? 0.2 : 0);
      if (F.follow(f, to, 0, 0, 300, dt, true, 0, 0, 0)) off += dt;
      most = Math.max(most, to - f.p[0]);
    }
    return { off, most, end: x + 0.2 - f.p[0] };
  };
  const plain = ease(8), fine = ease(40);
  assert.ok(plain.off > 0.1 && fine.most > 0.15, JSON.stringify([plain, fine]));
  assert.ok(Math.abs(fine.off - plain.off) < 0.1 && Math.abs(fine.end) < 1e-3, JSON.stringify([plain, fine]));
});

test("a runner stepped in slivers of time runs as one stepped by frames", () => {
  const run = (n, stray) => {
    const a = A.createAnimator(lib, { seed: 3 }), steer = S.createSteerInput(), out = [];
    Object.assign(steer, { on: true, watch: 0, cover: false, effort: 1 });
    const inp = { x: 0, y: 0, vx: 0, vy: 0, face: 0, flags: 0, steer };
    for (let i = 0; i < 120; i++) {
      inp.vx = Math.min(7, 1 + i * 0.15); inp.vy = i > 70 ? 3 : 0; inp.face = steer.watch = Math.atan2(inp.vy, inp.vx);
      for (let k = 0; k < n; k++) { inp.x += inp.vx / 60 / n; inp.y += inp.vy / 60 / n; a.update(inp, 1 / 60 / n); }
      if (stray && i % 7 === 3) { inp.x += 2e-3; a.update(inp, stray); inp.x -= 2e-3; }
      out.push(a.joints(new Float32Array(57)));
    }
    return out;
  };
  const worst = (h) => { let e = 0; for (let i = 5; i < h.length; i++) e = Math.max(e, far(h[i], h[i - 1], 3)); return e; };
  const plain = worst(run(1, 0));
  for (const [n, stray] of [[1, 1e-12], [1, 1e-5], [20, 0]]) {
    const e = worst(run(n, stray));
    assert.ok(e < plain * 1.5 + 0.05, `${n} ${stray}: ${e} against ${plain}`);
  }
});
