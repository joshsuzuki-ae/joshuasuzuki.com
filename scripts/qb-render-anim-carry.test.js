"use strict";

// Running with the ball in the new renderer (qb/gfx/anim/layers/carry.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const DT = 1 / 60;

const M = {};
let make;
test.before(async () => {
  const files = {
    core: "gfx/anim/core.js", cap: "js/gameday/captured.js", gltf: "gfx/anim/gltf.js", themes: "js/render/teams.js",
    lib: "gfx/anim/locomotion/library.js", plays: "../scripts/gfx-preview/plays.js", carry: "gfx/anim/layers/carry.js",
    sk: "gfx/anim/skeleton.js", v: "gfx/anim/vec.js",
  };
  await Promise.all(Object.entries(files).map(async ([k, f]) => (M[k] = await load(f))));
  const builds = M.core.describeBuilds({ receiver: await M.gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) }, M.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin")));
  M.theme = M.themes.resolveTheme({ playbook: "reid", seedKey: "carry", kickoff: "day", weather: { kind: "clear" } });
  const clips = M.cap.parseClips(bytes("js/gameday/assets/mocap.bin"));
  make = (layers = ["catch", "carry"]) => M.core.createCore({ clips, theme: M.theme, builds, layers, passer: false });
});

// The "tackle" play, `lead` seconds before the catch.
function snap(lead = 0.8, id = "tackle") {
  const P = M.plays.PLAYS.find((p) => p.id === id);
  const play = M.plays.createPlay(JSON.parse(fs.readFileSync(path.join(__dirname, `fixtures/first-snaps/${P.date}.json`), "utf8")), { ...P, pre: 0.05 });
  const s = play.state;
  for (let i = 0; i < 2000 && !s.throwInfo; i++) play.tick();
  assert.ok(s.throwInfo, "the ball is thrown");
  while (!play.over && s.ball.releaseT + s.ball.T - s.t > lead) play.tick();
  return { play, s, who: s.throwInfo.targetId };
}
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
// A bone in the chest's frame.
const rel = (m, b) => M.v.qv(M.v.qi(M.sk.Q(m.fk, 4)), M.v.sub(M.sk.P(m.fk, b), M.sk.P(m.fk, 4)));

// Plays on through the carry and `post` seconds past the whistle.
function carry({ layers, fps = 60, extra = {}, hide, post = 0.8, each, id } = {}) {
  const { play, s, who } = snap(0.8, id), core = make(layers), dt = 1 / fps;
  const o = { core, s, who, driven: 0, elbow: 0, n: 0, gap: 0, chest: 9, moves: new Set(), jump: 0, caught: false };
  let now = 1, acc = 0, dead = 0, since = 0, last = null;
  for (let i = 0; i < 3000 && dead < post; i++) {
    now += dt; acc += dt;
    while (acc > DT - 1e-9) { acc -= DT; if (s.phase === "dead") dead += DT; else play.tick(); }
    const d = core.update({ state: s, theme: M.theme, now, lead: 0, cut: i === 0, ballScale: 1.5, hide, ...extra });
    assert.equal(core.layerErrors.length, 0, core.layerErrors[0] && String(core.layerErrors[0].err.stack));
    const m = core.men.get(who), info = d.info.get(who);
    assert.ok(m.fk.gp.every(Number.isFinite) && m.pose.q.every(Number.isFinite));
    if (s.ball.state !== "carried") continue;
    since += dt;
    if (m.catcher && m.catcher.mode === "held") { o.caught = true; assert.equal(m.layer, "catch", "the catch keeps the ball"); }
    if (s.phase !== "dead") assert.ok(m.grip.on > 0, "grip held");
    if (m.layer === "carry") o.driven++;
    if (m.runner && m.runner.move) o.moves.add(m.runner.move);
    const hand = rel(m, 20);
    if (last && since > 0.3) o.jump = Math.max(o.jump, (dist(hand, last) * 60) / fps);
    last = hand;
    if (since > 0.8 && s.phase !== "dead") {
      const b = rel(m, 27), C = m.sk.chest, k = m.frame.k;
      o.n++; o.elbow -= rel(m, 19)[0];
      o.gap = Math.max(o.gap, dist(info.hands[1], info.ball) / k);
      o.chest = Math.min(o.chest, Math.hypot(b[0] / C.half, (b[2] - (C.front - C.back) / 2) / ((C.front + C.back) / 2)));
    }
    if (each) each({ m, d, s, core, now });
  }
  o.elbow /= o.n || 1;
  o.m = core.men.get(who);
  return o;
}

test("a tackler presses as he closes, and the free side gets the stiff arm", () => {
  const { pressing, moveFor } = M.carry, c = { x: 0, y: 0, vx: 0, vy: 7 };
  const foe = (y, vy = -4) => ({ x: 0, y, p: { vx: 0, vy } });
  assert.ok(pressing(c, foe(3)) > 0.8);
  assert.equal(pressing(c, foe(9)), 0);
  assert.equal(pressing(c, foe(-3, 0)), 0, "one left behind");
  assert.equal(moveFor(1, 7), "stiff");
  assert.equal(moveFor(-1, 7), "cover");
  assert.equal(moveFor(0, 7), "cover");
});

test("no stiff arm at a blocked tackler, and one answer for a tackler who stays alongside", () => {
  const { createRunner, read } = M.carry;
  const m = { id: "c", frame: { x: 0, y: 0, face: 0, k: 1 }, intent: { vx: 7, vy: 0, speed: 7 }, it: { p: { side: "O" } } };
  const run = (took) => {
    const R = createRunner(), seen = [];
    const it = { x: 0.6, y: 1, pose: { kind: "run" }, p: { id: "d", side: "D", vx: 7, vy: 0 } };
    const F = { scale: 1, items: [it], last: () => ({ owned: took ? 1 : 0, took }) };
    for (let i = 0; i < 180; i++) { read(R, m, F, DT, false); seen.push(R.move); }
    return seen;
  };
  const free = run(null);
  assert.equal(free[60], "stiff", "the arm stays out past 0.8 s");
  assert.equal(free[170], "");
  assert.ok(!free.includes("cover"));
  assert.deepEqual([...new Set(run({ kind: "block", partner: "b" }))], ["cover"]);
});

test("the ball rides tight in the hand, he answers tacklers, and lets go after the whistle", () => {
  const was = carry({ layers: ["catch"], post: 0.1 }), now = carry();
  assert.ok(now.caught && now.driven > 60 && now.n > 40);
  assert.ok(now.elbow < was.elbow - 0.02, `elbow ${now.elbow} against ${was.elbow}`);
  assert.ok(now.gap < 0.15, `palm to ball ${now.gap}`);
  assert.ok(now.chest > 1.2, `ball off the chest ${now.chest}`);
  // Hit on the catch, he has no carry left to answer in: the tackle has him
  // from s.tackle.t0. The answer is then looked for where he runs on.
  const hit = now.s.tackle && now.s.tackle.t0 - now.s.yacStart < 0.6;
  assert.ok((hit ? carry({ id: "pass", fps: 30, post: 0.1 }) : now).moves.size > 0);
  assert.ok(now.jump < 0.08, `hand jumped ${now.jump}`);
  assert.equal(now.m.runner.w, 0);
  assert.notEqual(now.m.layer, "carry");
});

test("hidden tacklers are not answered", () => {
  const { s } = snap(0.8);
  const o = carry({ fps: 30, post: 0.1, hide: new Set(s.defense.map((p) => p.id)) });
  assert.ok(o.driven > 20);
  assert.equal(o.moves.size, 0);
});

test("it holds at 20 fps on larger figures, and a cut lands in the carry", () => {
  let cut = false;
  const o = carry({ fps: 20, post: 0.1, extra: { scale: 1.75 }, each({ m, s, core, now }) {
    if (cut || m.layer !== "carry" || m.runner.w < 1 || (m.catcher && m.catcher.mode)) return;
    cut = true;
    core.update({ state: s, theme: M.theme, now: now + 0.001, lead: 0, cut: true, ballScale: 1.5, scale: 1.75 });
    const again = core.men.get(m.id);
    assert.equal(again.runner.w, 1);
    assert.ok(again.grip.on > 0 && again.fk.gp.every(Number.isFinite));
  } });
  assert.ok(cut && o.gap < 0.15);
});
