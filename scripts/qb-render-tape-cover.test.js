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
    vision: "js/sim/vision.js", knobs: "js/sim/knobs.js",
  };
  await Promise.all(Object.entries(files).map(async ([k, f]) => (M[k] = await load(f))));
  builds = M.core.describeBuilds({ receiver: await M.gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) }, M.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin")));
  theme = M.themes.resolveTheme({ playbook: "reid", seedKey: "cover", kickoff: "day", weather: { kind: "clear" } });
  clips = M.cap.parseClips(bytes("js/gameday/assets/mocap.bin"));
});

const log = (tech, openT, ...gaits) => ({ tech, openT, gaits: gaits.map(([t, gait]) => ({ t, gait })) });

// One defender on the left, `depth` off the line, going as `go(t)` says,
// with a receiver coming at him when `man` gives that one's speed.
function drill({ cover = null, pos = "CB", depth = 7, go, man = 0, secs = 2.5, fps = 60, scale = 1, from = 0, watch = () => DOWN, body = false, led = false, breaks, play = null, eyes = null, ai = null }) {
  const b = builds.receiver, a = M.anim.createAnimator(b.lib, { seed: 3, scale }), T = M.steer.createSteerInput();
  Object.assign(T, { on: true, cover: true, watch: DOWN });
  const R = M.read.createRead(), p = { id: "d_LCB", pos, side: "D", cover, ai, truePre: { x: 10, y: 30 + depth } };
  const I = { x: 10, y: 30 + depth, vx: 0, vy: 0, speed: 0 }, m = { intent: I, it: { p }, anim: a };
  const F = { play: { t: 0, los: 30, ballX: 26, phase: "live", ...play }, ctx: {} };
  const r = { x: 10.5, y: 29.5, p: { id: "o_X", vx: 0, vy: 0, breaks } }, q = { x: 26, y: 25, p: { id: "o_QB" } };
  const men = man ? [r] : [], inp = { x: 0, y: 0, vx: 0, vy: 0, face: DOWN, flags: 0, steer: T };
  const G = body ? M.steps.createSteps(b.sk, 5) : null;
  const o = { R, a, G, turned: -1, broke: -1, rows: [], steps: 0, slide: 0, pop: 0, roles: new Set() };
  const dt = 1 / fps, was = [null, null];
  let h1 = null, h2 = null;
  for (let i = 0; i * dt < secs; i++) {
    const t = (F.play.t = i * dt), [vx, vy] = go(t);
    Object.assign(I, { vx, vy, speed: Math.hypot(vx, vy), x: I.x + vx * dt, y: I.y + vy * dt });
    r.p.vy = Math.min(man, t * 8); r.y += r.p.vy * dt;
    if (t < from) continue;
    T.watch = watch(t);
    if (led) p.facing = T.watch;
    if (eyes) T.watch = eyes(t);
    M.read.readCover(R, m, F, T, men, q, dt);
    T.tech = R.K;
    Object.assign(inp, { x: I.x, y: I.y, vx, vy, face: T.watch });
    a.update(inp, dt);
    if (o.turned < 0 && a.steer.opened) o.turned = t;
    if (o.broke < 0 && R.brkT === 0) o.broke = t;
    const row = { t, open: a.steer.opened, off: Math.abs(wrap(a.heading - DOWN)), head: a.heading, gather: R.gather, seen: R.seen, round: R.round, bite: R.bite, fit: R.fit, drive: R.drive };
    o.rows.push(row);
    if (!G) continue;
    const f = { x: a.x, y: a.y, face: a.heading, k: a.scale }, S = a.steer;
    if (!G.live) M.steps.seedSteps(G, a, null, f, NaN);
    Object.assign(M.steps.ask, { look: DOWN, chest: 0, kind: 0, press: 0, jam: 0, wait: 0, drive: 0, brake: 0, bail: S.bail, open: S.opened, flip: S.flip, flipT: S.flipT, goal: S.goal, sync: NaN, pull: 0, stag: 1, bailT: R.K.bail > 0 ? (R.K.since < 9 ? R.K.since : S.openT) : 9, brkT: R.brkT, brkWay: R.brkWay, gather: R.gather, round: R.round, fit: R.fit });
    M.steps.stepSteps(G, a, dt); M.steps.drawSteps(G, f, dt);
    const g = G.fk.gp, c = Math.cos(f.face), s = Math.sin(f.face);
    assert.ok(g.every(Number.isFinite));
    Object.assign(row, { lean: G.lean.x, swing: Math.abs(G.swing), split: Math.abs(g[14 * 3 + 2] - g[24 * 3 + 2]), base: g[14 * 3] - g[24 * 3] });
    G.feet.forEach((F0, k) => {
      if (F0.role) o.roles.add(F0.role);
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

test("the record is followed: he pedals until it opens his hips, and squares up again", () => {
  // The log notes the run a moment after openT.
  const cover = log("zone", 1.2, [0.4, "pedal"], [1.4, "run"], [2, "pedal"]);
  for (const [fps, scale] of [[60, 1], [20, 1], [60, 1.75]]) {
    const o = drill({ cover, go: back(3), secs: 3, fps, scale });
    assert.ok(o.at(1.15).off < 0.3 && !o.at(1.15).open);
    assert.ok(o.turned >= 1.2 && o.turned < 1.35, `turned at ${o.turned}`);
    assert.ok(o.at(1.6).off > 2.6, "hips round within 0.4 s");
    assert.ok(!o.at(2.3).open && o.at(2.8).off < 0.4, "square again");
  }
  // Cut into the middle of it.
  assert.ok(drill({ cover, go: back(3), from: 1.6, secs: 1.8 }).rows[0].open);
  assert.ok(!drill({ cover, go: back(3), from: 0.8, secs: 1 }).rows[0].open);
  // Early or late, the turn is where the record puts it.
  for (const at of [0.6, 2]) {
    const o = drill({ cover: log("off", at, [0.3, "pedal"], [at + 0.13, "run"]), man: 6, depth: 9, go: back(2.5), secs: at + 0.5 });
    assert.ok(o.turned >= at && o.turned < at + 0.15, `turned at ${o.turned} for ${at}`);
  }
});

test("led by the simulation's facing, he turns its way at any frame rate and after a cut", () => {
  const cover = log("zone", 1, [0.3, "pedal"], [1.13, "run"]);
  for (const side of [1, -1]) {
    const watch = (t) => wrap(DOWN + side * Math.min(Math.PI - 0.05, Math.max(0, t - 1) * 7.5));
    const run = (o) => drill({ cover, go: back(3.5), watch, led: true, secs: 1.8, ...o });
    const o = run({});
    assert.ok(wrap(o.at(1.2).head - DOWN) * side > 0.3, `turned to ${o.at(1.2).head}`);
    for (const other of [run({ fps: 20 }), run({ fps: 120 }), run({ from: 1.2 })]) {
      const d = Math.abs(wrap(other.at(1.25).head - o.at(1.25).head));
      assert.ok(d < 0.7, `${d} apart`);
    }
    assert.ok(o.at(1.7).off > 2.6);
  }
  const bail = log("bail", 0.02, [0.15, "shuffle"], [1.6, "run"]), go = back(5.8);
  const o = drill({ cover: bail, depth: 1.5, go, led: true, secs: 2.2 });
  for (const from of [0.05, 0.2, 1.7]) {
    const cut = drill({ cover: bail, depth: 1.5, go, led: true, secs: from + 0.3, from });
    assert.ok(Math.abs(wrap(cut.rows[0].head - o.at(cut.rows[0].t).head)) < 0.6, `cut at ${from}`);
  }
});

test("a run logged without an opening comes forward and never flips his hips", () => {
  assert.equal(drill({ cover: log("zone", null, [0.3, "run"]), go: back(2), secs: 1.5 }).turned, -1);
  const o = drill({ cover: log("zone", null, [0.3, "run"]), go: (t) => [0, -Math.min(5, t * 6)], secs: 1.5 });
  assert.ok(o.at(1.4).open && o.rows.every((w) => w.off < 0.4));
  // Following motion across the field through the snap, he runs on.
  for (const led of [true, false]) {
    const c = drill({ cover: log("off", null, [0.15, "run"]), pos: "S", go: () => [7, -0.5], watch: (t) => -Math.min(1.5, t * 7.5), led, secs: 0.8 });
    assert.ok(c.rows.every((w) => w.open) && Math.abs(wrap(c.at(0.5).head)) < 0.6, `heading ${c.at(0.5).head}`);
  }
});

test("he follows the turns the record leaves out, and the record through scrambles and RPOs", () => {
  const across = (v) => (t) => [Math.min(v, t * 8), 0.5];
  const into = (from, most = 1.2) => (t) => DOWN + Math.min(most, Math.max(0, t - from) * 7.5);
  // Turned into a fast sideways run while the log still says shuffle.
  const side = log("off", null, [0.2, "shuffle"]);
  assert.equal(drill({ cover: side, go: across(5.5), led: true, secs: 1.6 }).turned, -1);
  for (const o of [{}, { fps: 20 }, { from: 1.3 }]) {
    const d = drill({ cover: side, go: across(5.5), watch: into(0.8), led: true, secs: 1.6, ...o });
    assert.ok(d.at(1.5).open && Math.abs(wrap(d.at(1.5).head)) < 0.6, `heading ${d.at(1.5).head}`);
  }
  // A run the simulation turns him into without marking an opening.
  const rpo = { rpoRun: { fam: "rpo" } };
  assert.equal(drill({ cover: log("zone", null, [0.3, "run"]), go: back(3.5), led: true, play: rpo, secs: 1.5 }).turned, -1);
  const out = drill({ cover: log("zone", null, [0.3, "run"]), go: back(3.5), watch: into(0.6, 3), led: true, play: rpo, secs: 1.6 });
  assert.ok(out.turned > 0.6 && out.turned < 1.1 && out.at(1.5).off > 2.4, `turned at ${out.turned}`);
  // Through a scramble his hips keep to the record though his eyes go to the quarterback.
  const play = { free: { since: 0.5 }, scramble: { t0: 0.8 } };
  const run = log("zone", 0.4, [0.5, "run"], [2, "pedal"]);
  const go = (t) => [0, t < 1.8 ? Math.min(4, t * 6) : Math.max(2, 4 - (t - 1.8) * 8)];
  const watch = (t) => wrap(t < 1.8 ? into(0.4, 3.1)(t) : DOWN + Math.max(0, 3.1 - (t - 1.8) * 7.5));
  for (const o of [{}, { fps: 20 }, { from: 1.4 }]) {
    const d = drill({ cover: run, go, watch, eyes: () => DOWN, led: true, play, secs: 3, ...o });
    assert.ok(d.at(1.6).open && d.at(1.6).off > 2.5, `heading ${d.at(1.6).head}`);
    assert.ok(!d.at(2.9).open && d.at(2.9).off < 1.2, `heading ${d.at(2.9).head}`);
  }
  // Too fast for the shuffle it logs, he runs.
  assert.ok(drill({ cover: log("zone", null, [0.2, "shuffle"]), go: across(6.5), led: true, play, secs: 1.8 }).at(1.7).open);
  // With no log to follow he is read from how he moves.
  assert.equal(drill({ cover: { tech: "zone", openT: null }, go: back(3), led: true, play, secs: 1.2 }).R.K.ask, M.steer.ASK.none);
});

test("a linebacker who bites on a fake drives in, settles low in his fit and backs out", () => {
  const play = { playAction: { kind: "drop", side: 1, t: 1.2, at: { x: 14, y: 26 } } };
  const ai = { bite: { on: true, t0: 0.3, peak: 1.8, t1: 1.9 } };
  const cover = log("zone", null, [0.45, "run"], [1.7, "still"], [2.1, "pedal"]);
  const go = (t) => [0, t < 0.3 ? 0 : t < 1.8 ? -3.6 * Math.sin(Math.PI * (t - 0.3) / 1.5) : t < 1.9 ? 0 : Math.min(2.5, (t - 1.9) * 6)];
  const o = { cover, pos: "LB", depth: 5, go, led: true, play, ai, secs: 2.8 };
  const plain = drill({ ...o, ai: { bite: { ...ai.bite, on: false } }, body: true });
  assert.ok(plain.rows.every((w) => w.bite === 0 && w.fit === 0));
  const d = drill({ ...o, body: true });
  assert.equal(d.at(0.2).bite, 0);
  assert.ok(d.at(0.8).open && d.at(0.8).bite > 0.9 && d.at(0.8).drive > 0.7 && d.at(0.8).fit === 0);
  assert.ok(d.at(1.85).fit > 0.8 && !d.at(2.6).open && d.at(2.6).fit < 0.1 && d.at(2.6).bite < 0.1);
  assert.ok(d.at(1.85).lean > plain.at(1.85).lean + 0.05, `lean ${d.at(1.85).lean}`);
  assert.ok(d.pop < 0.13, `pop ${d.pop}`);
  for (const v of [{ fps: 20 }, { from: 1.7 }]) assert.ok(Math.abs(drill({ ...o, ...v }).at(1.9).fit - d.at(1.9).fit) < 0.2);
  // A throw ends it, and without a record or a fake there is no bite.
  assert.equal(drill({ ...o, play: { ...play, phase: "air" }, secs: 1 }).R.bite, 0);
  assert.equal(drill({ ...o, cover: null, secs: 1 }).R.bite, 0);
  assert.equal(M.read.biteOf({ ai }, {}), null);
});

test("techniques: press holds square, bail runs side-on, and both are guessed without a record", () => {
  const { guessTech, techOf, askOf } = M.read;
  assert.equal(guessTech("CB", 1.5), "press"); assert.equal(guessTech("CB", 7), "off"); assert.equal(guessTech("LB", 5), "zone");
  for (const bad of [null, {}, { cover: 3 }, { cover: { tech: "x", gaits: 4 } }]) { assert.equal(techOf(bad), ""); assert.equal(askOf(bad, 1), 0); }
  assert.equal(askOf({ cover: { tech: "off", gaits: [null, { t: 0, gait: "toString" }] } }, 1), 0);
  assert.equal(askOf({ cover: log("off", null, [0, "pedal"], [1, "run"]) }, 0.5), M.steer.ASK.pedal);

  const press = drill({ cover: log("press", 1, [0.5, "pedal"], [1.13, "run"]), depth: 1.5, man: 7, go: (t) => [0, t < 0.4 ? 0 : t < 1 ? 1.5 : Math.min(7, 1.5 + (t - 1) * 8)], secs: 1.8 });
  assert.equal(press.R.tech, "press");
  assert.ok(press.at(0.95).off < 0.4 && press.turned >= 1 && press.turned < 1.15, `turned at ${press.turned}`);
  for (const tech of M.read.TECHS) assert.equal(drill({ cover: log(tech, null), depth: 1.8, go: back(0), secs: 0.2 }).R.tech, tech);

  // Hips open toward the middle of the field, on +x, until the log has him run.
  const bail = drill({ cover: log("bail", 0.02, [0.15, "shuffle"], [1.6, "run"]), depth: 1.5, go: back(5.8), secs: 2.4 });
  assert.ok(bail.at(1.2).open && Math.cos(bail.at(1.2).head) > 0.6, `heading ${bail.at(1.2).head}`);
  assert.ok(bail.a.steer.bail === 0 && bail.a.steer.opened && bail.at(2.3).off > 2.6);
  const late = drill({ cover: log("bail", 0.6, [0.25, "pedal"], [0.73, "shuffle"]), depth: 7, go: back(4.5), secs: 1.3 });
  assert.ok(!late.at(0.55).open && late.a.steer.bail > 0.9);

  const guessed = drill({ depth: 1.5, go: (t) => [0, Math.min(6, t * 8)], secs: 1.2 });
  assert.equal(guessed.R.tech, "bail");
  assert.ok(guessed.a.steer.bail > 0.9 && Math.cos(guessed.at(1.1).head) > 0.6);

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

test("out of a pedal he plants and drives forward; a bail opens on a wide first push", () => {
  // Back at 3 yd/s until 1.2 s, stopped by 1.7 s, then forward.
  const go = (t) => [0, t < 1.2 ? Math.min(3, t * 6) : Math.max(-5, 3 - (t - 1.2) * 6)];
  for (const cover of [log("off", null, [0, "pedal"], [1.7, "run"]), null]) {
    const o = drill({ cover, go, secs: 2.5, body: true });
    assert.ok(o.broke > 1.5 && o.broke < 1.95, `broke at ${o.broke}`);
    assert.ok(o.at(o.broke - 0.02).gather > 0.5, "gathers before he breaks");
    assert.ok(o.roles.has(5), "a driven first stride");
    const out = o.rows.filter((w) => w.t > o.broke && w.t < o.broke + 0.45);
    assert.ok(Math.max(...out.map((w) => w.lean)) > o.at(1.1).lean + 0.15, "leans into the drive");
    assert.ok(Math.max(...out.map((w) => w.split)) > 0.7 && Math.max(...out.map((w) => w.swing)) > 0.7, "a long stride and driving arms");
    assert.ok(o.pop < 0.13, `pop ${o.pop}`);
  }
  // Merely stopping is no break.
  assert.equal(drill({ cover: log("off", null, [0, "pedal"]), go: (t) => [0, Math.max(0, go(t)[1])], secs: 2.5 }).broke, -1);
  const bail = drill({ cover: log("bail", 0.02, [0.15, "shuffle"]), depth: 1.5, go: back(5.8), led: true, secs: 1, body: true });
  assert.ok(bail.roles.has(6) && Math.max(...bail.rows.filter((w) => w.t < 0.5).map((w) => w.base)) > 0.5);
  assert.ok(bail.at(0.1).lean > bail.at(0.9).lean + 0.1, "rises out of the crouch");
  assert.ok(bail.pop < 0.13, `pop ${bail.pop}`);
});

test("out of a run he comes round the way the simulation turns; a covert break waits until it is made", () => {
  // Up the field at 5 yd/s until 1.6 s, stopped by 2.3 s, then back.
  const go = (t) => [0, t < 1.6 ? Math.min(5, t * 8) : Math.max(-5, 5 - (t - 1.6) * 7)];
  const cover = log("off", 0.3, [0.43, "run"]);
  const stop = (covert) => [{ kind: "stop", t: 2.2, brakeT: 1.6, doneT: 2.5, covert, off: null }];
  for (const side of [1, -1]) {
    const watch = (t) => wrap(t < 1 ? DOWN + Math.min(Math.PI, Math.max(0, t - 0.3) * 7.5) : UP + side * Math.min(Math.PI - 0.05, Math.max(0, t - 2) * 7.5));
    const o = drill({ cover, go, watch, led: true, man: 6, depth: 4, breaks: stop(false), secs: 3, body: true });
    assert.ok(o.broke > 2 && o.broke < 2.5, `broke at ${o.broke}`);
    assert.equal(o.at(o.broke).round, side);
    assert.ok(wrap(o.at(o.broke + 0.15).head - UP) * side > 0.5 && o.at(2.9).off < 0.4, `heading ${o.at(2.9).head}`);
    assert.ok(o.roles.has(5) && o.pop < 0.15, `pop ${o.pop}`);
    assert.equal(o.at(1.9).seen, 1);
    const hid = drill({ cover, go, watch, led: true, man: 6, depth: 4, breaks: stop(true), secs: 2.4 });
    assert.ok(hid.at(1.9).seen < 1 && hid.at(2.3).seen === 1);
    if (side > 0) assert.ok(drill({ cover, go, watch, led: true, man: 6, depth: 4, breaks: [{ ...stop(true)[0], made: false }], secs: 2.4 }).at(2.3).seen < 1, "planned time passed, break not made");
  }
  // Pedaling on a slant, his hips keep the path behind him.
  const slant = drill({ cover: log("zone", null, [0, "pedal"]), go: (t) => [1.8, 2.4].map((v) => v * Math.min(1, t * 2)), led: true, secs: 1.5 });
  assert.ok(Math.abs(wrap(slant.at(1.4).head - Math.atan2(2.4, 1.8))) > 2.6);
});

test("in press one hand goes to the receiver's chest once he is in reach, and stays through the open", () => {
  const P = M.plays.PLAYS.find((p) => p.id === "pass");
  const day = JSON.parse(fs.readFileSync(path.join(__dirname, `fixtures/first-snaps/${P.date}.json`), "utf8"));
  const c = M.core.createCore({ clips, theme, builds, layers: ["loco", "cover"] }), play = M.plays.createPlay(day, { ...P, pre: 0.05 }), S = play.state;
  for (let i = 0; i < 300 && (S.phase === "presnap" || S.t < 0.5); i++) play.tick();
  const cb = S.byId.d_LCB, wr = S.offense.find((q) => q.pos === "WR"), x = cb.x, t0 = S.t, open = t0 + 0.6;
  const cover = log("press", open, [0.2, "pedal"], [open + 0.13, "run"]);
  let y = S.los + 3, gap = 3, on = -1, held = 0, d;
  for (let i = 0; i < 80; i++) {
    S.t += DT;
    // He eases out of his closing pace, as a body does.
    const since = S.t - open, v = since < 0 ? 1 : Math.min(5, 1 + since * 8), close = Math.min(3.5, (gap - 1.3) * 8);
    y += v * DT; gap = Math.max(1.3, gap - close * DT);
    const side = Math.min(1, Math.max(0, since / 0.3));
    Object.assign(cb, { x, y, vx: 0, vy: v, facing: wrap(DOWN - Math.min(3, Math.max(0, since) * 10)), cover });
    Object.assign(wr, { x: x - 0.4 - 0.8 * side, y: y - gap * (1 - 0.6 * side), vx: 0, vy: v + close, facing: UP });
    d = c.update({ state: S, theme, now: 1 + i * DT, lead: 0, cut: i === 0 });
    const m = d.men.find((q) => q.id === "d_LCB"), C = m.coverage;
    assert.ok(m.fk.gp.every(Number.isFinite));
    if (C && C.jam.live) {
      if (on < 0) on = gap;
      assert.equal(C.jam.arm, 0, "the arm that can stay on as he opens right");
      if (since > 0.3 && C.hand > 0.8) held++;
    }
  }
  assert.deepEqual(c.layerErrors.map((e) => String(e.err && e.err.stack)), []);
  assert.ok(on > 0 && on < 2, `jam began ${on} yd off`);
  assert.ok(held > 3, `held ${held} frames after the open`);
});

test("in a live snap defenders take their own feet, with or without a record", () => {
  const P = M.plays.PLAYS.find((p) => p.id === "pass");
  const day = JSON.parse(fs.readFileSync(path.join(__dirname, `fixtures/first-snaps/${P.date}.json`), "utf8"));
  const before = [];
  let k0 = 0;
  for (const strip of [false, true]) {
    const c = M.core.createCore({ clips, theme, builds, layers: ["loco", "cover"] }), play = M.plays.createPlay(day, { ...P, pre: 0.2 });
    const seen = new Set();
    let d, own = 0;
    for (let i = 0; i < 150; i++) {
      play.tick();
      const kept = play.state.defense.map((p) => p.cover);
      const pre = play.state.phase === "presnap";
      if (strip) for (const p of play.state.defense) p.cover = pre ? log("bail", 0, [0, "shuffle"]) : undefined;
      d = c.update({ state: play.state, theme, now: 1 + i * DT, lead: 0, cut: i === 0 });
      if (strip) play.state.defense.forEach((p, k) => { p.cover = kept[k]; });
      // Before the snap no record changes a pose.
      if (pre) d.men.forEach((m) => {
        if (m.it.p.side !== "D") return;
        assert.ok(!m.coverage || !m.coverage.tech);
        if (!strip) before.push(Array.from(m.fk.gp)); else assert.deepEqual(Array.from(m.fk.gp), before[k0++], m.id);
      });
      for (const m of d.men) if (m.coverage && m.coverage.own > 0.5) { own++; seen.add(m.coverage.gait); assert.ok(M.read.TECHS.includes(m.coverage.tech)); }
    }
    assert.deepEqual(c.layerErrors.map((e) => String(e.err && e.err.stack)), []);
    for (const m of d.men) assert.ok(m.fk.gp.every(Number.isFinite), m.id);
    assert.ok(own > 100 && seen.size > 1, `${own} ${[...seen]}`);
  }
  assert.ok(before.length > 0 && k0 === before.length);
});

test("under QB1 vision hidden defenders stay hidden and the rest keep their feet", () => {
  const P = M.plays.PLAYS.find((p) => p.id === "pass");
  const day = JSON.parse(fs.readFileSync(path.join(__dirname, `fixtures/first-snaps/${P.date}.json`), "utf8"));
  const c = M.core.createCore({ clips, theme, builds, layers: ["loco", "cover"] }), play = M.plays.createPlay(day, { ...P, pre: 0.1 }), s = play.state;
  const mem = new Map();
  let hidden = 0, own = 0;
  for (let i = 0; i < 120; i++) {
    play.tick();
    const now = 1 + i * DT, v = { ...M.vision.visionFor(s, M.knobs.KNOBS), angle: i < 70 ? 0.2 : 2.4 };
    M.vision.updateMemory(mem, s, v, now);
    const d = c.update({ state: s, theme, now, lead: 0, cut: i === 0, scale: 1.75, vision: { v, mem, now } });
    const seen = new Set(d.men.map((m) => m.id));
    hidden += s.defense.filter((p) => !seen.has(p.id)).length;
    for (const m of d.men) {
      assert.ok(m.fk.gp.every(Number.isFinite), m.id);
      if (m.coverage && m.coverage.own > 0.5) own++;
      if (m.coverage && m.coverage.read.has) assert.ok(seen.has(m.coverage.read.man));
    }
  }
  assert.deepEqual(c.layerErrors.map((e) => String(e.err && e.err.stack)), []);
  assert.ok(hidden > 0 && own > 20, `${hidden} ${own}`);
});
