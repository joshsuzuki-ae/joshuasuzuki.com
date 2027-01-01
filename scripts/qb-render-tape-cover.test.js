"use strict";

// Coverage technique and footwork (qb/gfx/anim/layers/cover/).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const DOWN = -Math.PI / 2, UP = Math.PI / 2, DT = 1 / 60;

const M = {};
let builds, theme, clips;
test.before(async () => {
  const files = {
    core: "gfx/anim/core.js", cap: "js/gameday/captured.js", gltf: "gfx/anim/gltf.js", themes: "js/render/teams.js",
    lib: "gfx/anim/locomotion/library.js", anim: "gfx/anim/locomotion/animator.js", steer: "gfx/anim/locomotion/steer.js",
    read: "gfx/anim/layers/cover/read.js", steps: "gfx/anim/layers/cover/steps.js", plays: "../scripts/gfx-preview/plays.js",
  };
  await Promise.all(Object.entries(files).map(async ([k, f]) => (M[k] = await load(f))));
  builds = M.core.describeBuilds({ receiver: await M.gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) }, M.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin")));
  theme = M.themes.resolveTheme({ playbook: "reid", seedKey: "cover", kickoff: "day", weather: { kind: "clear" } });
  clips = M.cap.parseClips(bytes("js/gameday/assets/mocap.bin"));
});

const log = (tech, openT, ...gaits) => ({ tech, openT, gaits: gaits.map(([t, gait]) => ({ t, gait })) });

// One defender on the left, `depth` off the line, going as `go(t)` says,
// with a receiver coming at him when `man` gives that one's speed.
function drill({ cover = null, pos = "CB", depth = 7, go, man = 0, secs = 2.5, fps = 60, scale = 1, from = 0, watch = () => DOWN, body = false }) {
  const b = builds.receiver, a = M.anim.createAnimator(b.lib, { seed: 3, scale }), T = M.steer.createSteerInput();
  Object.assign(T, { on: true, cover: true, watch: DOWN });
  const R = M.read.createRead(), p = { id: "d_LCB", pos, side: "D", cover, truePre: { x: 10, y: 30 + depth } };
  const I = { x: 10, y: 30 + depth, vx: 0, vy: 0, speed: 0 }, m = { intent: I, it: { p }, anim: a };
  const F = { play: { t: 0, los: 30, ballX: 26, phase: "live" }, ctx: {} };
  const r = { x: 10.5, y: 29.5, p: { id: "o_X", vx: 0, vy: 0 } }, q = { x: 26, y: 25, p: { id: "o_QB" } };
  const men = man ? [r] : [], inp = { x: 0, y: 0, vx: 0, vy: 0, face: DOWN, flags: 0, steer: T };
  const G = body ? M.steps.createSteps(b.sk, 5) : null;
  const o = { R, a, G, turned: -1, rows: [], steps: 0, slide: 0, pop: 0 };
  const dt = 1 / fps, was = [null, null];
  let h1 = null, h2 = null;
  for (let i = 0; i * dt < secs; i++) {
    const t = (F.play.t = i * dt), [vx, vy] = go(t);
    Object.assign(I, { vx, vy, speed: Math.hypot(vx, vy), x: I.x + vx * dt, y: I.y + vy * dt });
    r.p.vy = Math.min(man, t * 8); r.y += r.p.vy * dt;
    if (t < from) continue;
    T.watch = watch(t);
    M.read.readCover(R, m, F, T, men, q, dt);
    T.tech = R.K;
    Object.assign(inp, { x: I.x, y: I.y, vx, vy, face: T.watch });
    a.update(inp, dt);
    if (o.turned < 0 && a.steer.opened) o.turned = t;
    o.rows.push({ t, open: a.steer.opened, off: Math.abs(wrap(a.heading - DOWN)), head: a.heading });
    if (!G) continue;
    const f = { x: a.x, y: a.y, face: a.heading, k: a.scale }, S = a.steer;
    if (!G.live) M.steps.seedSteps(G, a, null, f, NaN);
    Object.assign(M.steps.ask, { look: DOWN, chest: 0, kind: 0, press: 0, jam: 0, wait: 0, drive: 0, brake: 0, bail: S.bail, open: S.opened, flip: S.flip, flipT: S.flipT, goal: S.goal, sync: NaN, pull: 0, stag: 1 });
    M.steps.stepSteps(G, a, dt); M.steps.drawSteps(G, f, dt);
    const g = G.fk.gp, c = Math.cos(f.face), s = Math.sin(f.face);
    assert.ok(g.every(Number.isFinite));
    G.feet.forEach((F0, k) => {
      if (was[k] && F0.down && !was[k].down) o.steps++;
      if (was[k] && F0.down && was[k].down) o.slide = Math.max(o.slide, Math.hypot(F0.x - was[k].x, F0.y - was[k].y));
      was[k] = { x: F0.x, y: F0.y, down: F0.down };
    });
    const h = [10, 20, 13, 14, 23, 24].flatMap((j) => { const x = g[j * 3] - g[3], z = g[j * 3 + 2] - g[5]; return [z * c - x * s, g[j * 3 + 1] - g[4], z * s + x * c]; });
    if (h2) for (let j = 0; j < h.length; j += 3) o.pop = Math.max(o.pop, Math.hypot(...[0, 1, 2].map((k) => h[j + k] - 2 * h1[j + k] + h2[j + k])));
    h2 = h1; h1 = h;
  }
  o.at = (t) => o.rows.find((w) => w.t >= t);
  return o;
}
const back = (v) => (t) => [0, Math.min(v, t * 6)];

test("a sound record is followed: he pedals until told to run, and squares up again", () => {
  const cover = log("zone", 1.2, [0.02, "pedal"], [1.2, "run"], [2, "pedal"]);
  for (const [fps, scale] of [[60, 1], [20, 1], [60, 1.75]]) {
    const o = drill({ cover, go: back(3), secs: 3, fps, scale });
    assert.ok(o.at(1.1).off < 0.3 && !o.at(1.1).open);
    assert.ok(o.turned >= 1.2 && o.turned < 1.35, `turned at ${o.turned}`);
    assert.ok(o.at(1.6).off > 2.6, "hips round within 0.4 s");
    assert.ok(!o.at(2.3).open && o.at(2.8).off < 0.4, "square again");
  }
  // Cut into the middle of it.
  assert.ok(drill({ cover, go: back(3), from: 1.6, secs: 1.8 }).rows[0].open);
  assert.ok(!drill({ cover, go: back(3), from: 0.8, secs: 1 }).rows[0].open);
});

test("a doubtful record is judged by his legs", () => {
  // Told to run at the snap, with the log flickering after.
  const cover = log("zone", 0.25, [0.02, "pedal"], [0.25, "run"], [1.3, "pedal"], [1.5, "run"]);
  const o = drill({ cover, go: (t) => [0, t < 1.8 ? Math.min(4, t * 6) : 4 + (t - 1.8) * 5], secs: 2.6, watch: (t) => (t > 0.3 ? UP : DOWN) });
  assert.ok(o.turned > 1.8, `turned at ${o.turned}`);
  // A run logged before any opening is no opening.
  assert.equal(drill({ cover: log("off", null, [0.02, "run"]), go: back(2), secs: 1.5 }).turned, -1);
});

test("techniques: press holds square, bail runs side-on, and both are guessed without a record", () => {
  const { guessTech, techOf, askOf } = M.read;
  assert.equal(guessTech("CB", 1.5), "press"); assert.equal(guessTech("CB", 7), "off"); assert.equal(guessTech("LB", 5), "zone");
  for (const bad of [null, {}, { cover: 3 }, { cover: { tech: "x", gaits: 4 } }]) { assert.equal(techOf(bad), ""); assert.equal(askOf(bad, 1), 0); }
  assert.equal(askOf({ cover: { tech: "off", gaits: [null, { t: 0, gait: "toString" }] } }, 1), 0);
  assert.equal(askOf({ cover: log("off", null, [0, "pedal"], [1, "run"]) }, 0.5), M.steer.ASK.pedal);

  const press = drill({ cover: log("press", 0.9, [0.02, "still"], [0.9, "run"]), depth: 2, man: 7, go: (t) => [0, t < 0.9 ? 0.3 * t : Math.min(7, 0.3 + (t - 0.9) * 8)], secs: 1.8 });
  assert.equal(press.R.tech, "press");
  assert.ok(press.at(0.6).off < 0.4 && press.turned > 0.6 && press.turned < 1.2, `turned at ${press.turned}`);
  assert.equal(drill({ cover: log("catch", null), depth: 1.8, go: back(0), secs: 0.2 }).R.tech, "press");

  for (const cover of [log("bail", null, [0.02, "shuffle"]), log("zone", 0.25, [0.02, "pedal"], [0.25, "run"]), null]) {
    const o = drill({ cover, depth: 1.5, go: (t) => [0, Math.min(6, t * 8)], secs: 1.2 });
    assert.equal(o.R.tech, "bail");
    const w = o.at(1.1);
    // Hips open toward the middle of the field, on +x.
    assert.ok(o.a.steer.bail > 0.9 && Math.cos(w.head) > 0.6, `heading ${w.head}`);
  }

  const old = drill({ go: (t) => [0, Math.min(8, t * 5)], watch: (t) => (t > 1.1 ? UP : DOWN) });
  assert.equal(old.R.tech, "off");
  assert.ok(old.turned > 1.1 && old.turned < 1.4, `turned at ${old.turned}`);
});

test("his feet plant and step at a pedal's cadence, through a turn without a pop", () => {
  const o = drill({ cover: log("zone", null, [0, "pedal"]), go: back(3.2), secs: 3, body: true });
  assert.ok(o.steps / 3 > 3.3 && o.steps / 3 < 5.2, `${o.steps / 3} steps a second`);
  assert.ok(o.slide < 0.01, `slid ${o.slide}`);
  const turn = drill({ cover: log("zone", 1.2, [0, "pedal"], [1.2, "run"]), go: (t) => [0.5, Math.min(5, t * 4)], secs: 2, body: true });
  assert.ok(turn.pop < 0.13, `pop ${turn.pop}`);
  drill({ cover: log("zone", 1.2, [0, "shuffle"], [1.2, "run"]), go: (t) => [Math.min(3, t * 5), 1], secs: 1.8, fps: 20, scale: 1.75, body: true });
});

test("in a live snap defenders take their own feet, with or without a record", () => {
  const P = M.plays.PLAYS.find((p) => p.id === "pass");
  const day = JSON.parse(fs.readFileSync(path.join(__dirname, `fixtures/first-snaps/${P.date}.json`), "utf8"));
  for (const strip of [false, true]) {
    const c = M.core.createCore({ clips, theme, builds, layers: ["loco", "cover"] }), play = M.plays.createPlay(day, { ...P, pre: 0.05 });
    const seen = new Set();
    let d, own = 0;
    for (let i = 0; i < 150; i++) {
      play.tick();
      const kept = play.state.defense.map((p) => p.cover);
      if (strip) for (const p of play.state.defense) p.cover = undefined;
      d = c.update({ state: play.state, theme, now: 1 + i * DT, lead: 0, cut: i === 0 });
      if (strip) play.state.defense.forEach((p, k) => { if (kept[k]) p.cover = kept[k]; });
      for (const m of d.men) if (m.coverage && m.coverage.own > 0.5) { own++; seen.add(m.coverage.gait); assert.ok(M.read.TECHS.includes(m.coverage.tech)); }
    }
    assert.deepEqual(c.layerErrors.map((e) => String(e.err && e.err.stack)), []);
    for (const m of d.men) assert.ok(m.fk.gp.every(Number.isFinite), m.id);
    assert.ok(own > 100 && seen.size > 1, `${own} ${[...seen]}`);
  }
});
