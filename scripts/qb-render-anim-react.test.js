"use strict";

// Reactions after the whistle, the huddle and standing about
// (qb/gfx/anim/layers/react.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };

const mods = {};
let env;
test.before(async () => {
  const files = {
    core: "gfx/anim/core.js", cap: "js/gameday/captured.js", gltf: "gfx/anim/gltf.js", themes: "js/render/teams.js",
    lib: "gfx/anim/locomotion/library.js", plays: "../scripts/gfx-preview/plays.js", motion: "js/gameday/motion.js",
    cast: "gfx/anim/layers/react/cast.js", moves: "gfx/anim/layers/react/moves.js", poser: "gfx/anim/layers/react/poser.js",
    vision: "js/sim/vision.js", knobs: "js/sim/knobs.js",
  };
  await Promise.all(Object.entries(files).map(async ([k, f]) => (mods[k] = await load(f))));
  const builds = mods.core.describeBuilds({ receiver: await mods.gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) }, mods.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin")));
  const theme = mods.themes.resolveTheme({ playbook: "reid", seedKey: "react", kickoff: "day", weather: { kind: "clear" } });
  env = { clips: mods.cap.parseClips(bytes("js/gameday/assets/mocap.bin")), theme, builds };
});

const core = (o = {}) => mods.core.createCore({ ...env, layers: ["react"], ...o });
const snap = (id) => {
  const P = mods.plays.PLAYS.find((p) => p.id === id);
  return mods.plays.createPlay(JSON.parse(fs.readFileSync(path.join(qb, `data/first-snaps/${P.date}.json`), "utf8")), { ...P, pre: 0.05 });
};
// A core showing one state, `step(seconds)` moving it on.
function show(c, state, more = {}) {
  let now = 1, cut = true, d = null;
  const v = {
    get d() { return d; },
    frame(dt, extra) { now += dt; d = c.update({ state, theme: env.theme, now, lead: 0, cut, ...more, ...extra }); cut = false; return d; },
    step(sec, dt = 1 / 30, each) { for (let t = 0; t < sec - 1e-9; t += dt) { v.frame(dt); if (each) each(d); } return d; },
  };
  v.frame(0);
  return v;
}
const driven = (d) => d.men.filter((m) => m.layer === "react");
const sane = (c, d) => {
  assert.deepEqual(c.layerErrors.map((e) => String(e.err && e.err.stack)), []);
  for (const m of d.men) assert.ok(m.fk.gp.every(Number.isFinite) && m.pose.q.every(Number.isFinite), `${m.id} has a bad pose`);
};
const hands = (m) => Math.max(m.fk.gp[31], m.fk.gp[61]);

test("each ending reads as its own kind", () => {
  const read = (result, down = 1, togo = 10) => mods.cast.readOutcome({ result, down, togo });
  assert.equal(read(null).kind, "none");
  assert.equal(read({ kind: "complete", yards: 12, td: true }).kind, "score");
  assert.equal(read({ kind: "int", turnover: true }).kind, "takeaway");
  assert.equal(read({ kind: "complete", yards: 11 }).kind, "first");
  assert.equal(read({ kind: "run", yards: 4 }).kind, "gain");
  assert.equal(read({ kind: "run", yards: 2 }, 3, 5).kind, "stop");
  assert.equal(read({ kind: "sack", yards: -6 }).won, "D");
  const miss = read({ kind: "incomplete", why: "dropped" });
  assert.equal(miss.kind, "miss");
  assert.ok(miss.drop);
});

test("every move gives a finite shape, and every repertoire names real moves", () => {
  const S = mods.poser.createShape();
  for (const set of Object.values(mods.cast.SETS)) for (const mv of set) assert.ok(mv);
  for (const mv of Object.values(mods.moves.MOVES)) {
    for (const u of [0.1, 0.5, 0.9]) for (const t of [0, 0.3, 1.1, 4]) {
      mods.poser.resetShape(S);
      mv.fn(S, t, { a: u, b: u, c: u, d: u, ph: 1, girth: 0.05 });
      assert.ok(S.c.every(Number.isFinite) && S.a[0].every(Number.isFinite) && S.a[1].every(Number.isFinite), mv.name);
    }
  }
});

test("a first down is signalled within half a second, with varied and staggered reactions", () => {
  const s = snap("pass").finish().state, c = core(), v = show(c, s);
  const began = new Set();
  const d = v.step(0.6, 1 / 30, (f) => { for (const m of f.men) if (m.react && m.react.on && !m.seen) { m.seen = true; began.add(m.react.wait.toFixed(3)); } });
  sane(c, d);
  const on = driven(d);
  assert.ok(on.length >= 12, `${on.length} players react`);
  assert.ok(new Set(on.map((m) => m.react.move.name)).size >= 6);
  assert.ok(began.size >= 8);
  const signer = on.find((m) => m.react.part.role === "signal");
  assert.ok(signer, "someone signals the first down");
  assert.ok(on.some((m) => m.react.part.mood === "calm"), "some stay subdued");
  for (const id of d.ctx.fallers) assert.ok(!on.some((m) => m.id === id), `${id} is left alone on the turf`);
  // A held frame holds.
  const was = on[0].fk.gp.slice();
  assert.deepEqual(v.frame(0).men.find((m) => m.id === on[0].id).fk.gp, was);
  sane(c, v.step(2.5));
});

test("the defense celebrates an interception and the passer reacts once his throw is done", () => {
  const p = snap("pick"), s = p.state, c = core();
  while (s.phase !== "air") p.tick();
  const v = show(c, s);
  let early = false, over = false;
  const watch = (d) => {
    const q = d.men.find((m) => m.id === s.qb.id);
    if (q.qb && q.qb.on && q.react && q.react.posed) { over = true; if (q.qb.th && !q.qb.th.done) early = true; }
  };
  while (!p.over) { p.tick(); p.tick(); watch(v.frame(1 / 30)); }
  const d = v.step(1.2, 1 / 30, watch);
  sane(c, d);
  const D = driven(d).filter((m) => m.it.p.side === "D");
  assert.ok(D.filter((m) => m.react.part.mood === "joy").length >= 6);
  assert.ok(D.filter((m) => hands(m) > m.fk.gp[19]).length >= 2, "hands go up");
  assert.ok(driven(d).filter((m) => m.it.p.side === "O").every((m) => m.react.part.mood !== "joy"));
  assert.ok(!early, "nothing over the follow-through");
  assert.ok(over || d.men.find((m) => m.id === s.qb.id).layer === "react");
});

test("reactions hold up enlarged, in slow motion, at 20 fps and in first person", () => {
  const s = snap("deep").finish().state;
  for (const [more, dt] of [[{ scale: 1.75, ballScale: 1.5 }, 1 / 20], [{ scale: 1.14 }, 0.004], [{ eyes: s.qb.id }, 1 / 30]]) {
    const c = core(), v = show(c, s, more);
    const d = v.step(dt < 0.01 ? 0.4 : 0.8, dt);
    sane(c, d);
    assert.ok(driven(d).length >= 5);
    assert.ok(!driven(d).some((m) => m.intent.eyes));
  }
});

test("a cut into the aftermath shows reactions at once; tapes are left alone", () => {
  const p = snap("deep").finish(), s = p.state, c = core();
  const v = show(c, s, { contactReplay: true, fallers: mods.motion.whoFalls(s), deadFor: 1.2 });
  sane(c, v.d);
  assert.ok(driven(v.d).length >= 8);
  p.show(60);
  const d = v.frame(1 / 30, { contactReplay: undefined, fallers: undefined, replay: true, cut: true, tape: { t: 1, step: 60, fraction: 0, phase: "live", holding: false, paused: false, duration: p.frames.length / 60 } });
  sane(c, d);
  assert.equal(driven(d).length, 0);
});

test("hidden defenders play no part", () => {
  const s = snap("sack").finish().state, c = core();
  const vis = { ...mods.vision.visionFor(s, mods.knobs.KNOBS), angle: 0.3 }, mem = new Map();
  mods.vision.rememberAll(mem, s, 4.8);
  mods.vision.updateMemory(mem, s, vis, 5);
  const hidden = s.defense.filter((q) => mods.vision.seen(vis, q.x, q.y) < 0.2).map((q) => q.id);
  assert.ok(hidden.length > 0);
  const d = show(c, s, { vision: { v: vis, mem, now: 5 } }).step(0.6);
  sane(c, d);
  const sc = driven(d)[0].react.scene;
  for (const id of hidden) assert.ok(!sc.by.has(id) && sc.hero !== id);
});
