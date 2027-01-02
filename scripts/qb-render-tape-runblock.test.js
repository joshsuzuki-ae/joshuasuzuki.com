"use strict";

// Run blocking in the new renderer (qb/gfx/anim/pairs/runblock/,
// qb/gfx/anim/layers/runblock.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const DT = 1 / 60;

let M, E, env, day;
test.before(async () => {
  const files = {
    core: "gfx/anim/core.js", cap: "js/gameday/captured.js", gltf: "gfx/anim/gltf.js", themes: "js/render/teams.js",
    lib: "gfx/anim/locomotion/library.js", engine: "js/sim/engine.js", game: "js/sim/game.js", knobs: "js/sim/knobs.js", film: "js/sim/run-film.js",
    pair: "gfx/anim/pairs/runblock/index.js", find: "gfx/anim/pairs/runblock/find.js", read: "gfx/anim/pairs/runblock/read.js", kinds: "gfx/anim/pairs/runblock/kinds.js",
    contact: "gfx/anim/pairs/index.js", director: "gfx/anim/pairs/director.js", replay: "gfx/anim/pairs/replay.js", rig: "gfx/anim/pairs/rig.js",
    scene: "gfx/anim/layers/runblock/scene.js", shape: "gfx/anim/layers/runblock/shape.js", steps: "gfx/anim/layers/runblock/steps.js",
  };
  M = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([k, f]) => [k, await load(f)])));
  E = M.engine;
  env = {
    clips: M.cap.parseClips(bytes("js/gameday/assets/mocap.bin")),
    theme: M.themes.resolveTheme({ playbook: "reid", seedKey: "runblock", kickoff: "day", weather: { kind: "clear" } }),
    builds: M.core.describeBuilds({ receiver: await M.gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) }, M.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin"))),
  };
  day = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures/first-snaps/2027-01-01.json"), "utf8"));
});

// A made-up run, handed off, with the ball at (25, 40).
function field(more = {}) {
  const man = (id, pos, x, y, o = {}) => ({ id, pos, side: id[0] === "o" ? "O" : "D", x: 25 + x, y: 40 + y, vx: 0, vy: 0, home: { x: 25 + x, y: 40 + y }, block: pos === "OL" ? { rusherId: null } : null, ...o });
  const offense = [man("o_QB", "QB", 0, -6), man("o_RB", "RB", 0, -4), man("o_LG", "OL", -1.3, -0.5), man("o_C", "OL", 0, -0.5), man("o_RG", "OL", 1.3, -0.5), man("o_X", "WR", 14, 3)];
  const defense = [man("d_RDT", "DL", 1.0, 0.4), man("d_MIKE", "LB", -1.5, 4.5), man("d_CB", "CB", 14, 4.1)];
  const s = { phase: "yac", t: 1.5, los: 40, ballX: 25, dir: 1, drop: { run: true, mesh: 1.1 }, setup: { runType: "duo" }, run: { runType: "duo", side: 1 }, handoffT: 1.1, carrier: "o_RB", offense, defense, qb: offense[0], ...more };
  s.byId = Object.fromEntries([...offense, ...defense].map((p) => [p.id, p]));
  return s;
}
const spec = (s, a, b, more = {}) => ({ kind: "block", builds: ["lineman", "lineman"], seed: 3, sim: { state: () => s, a: s.byId[a], b: s.byId[b], scale: 1 }, ...more });
const rec = (by, on, kind, t0 = 1.2, t1 = null) => ({ by, on, kind, t0, t1 });
const pairs = (s, held = []) => M.find.findRunBlocks(s, [], held).map((p) => `${p.a.id}>${p.b.id}`).sort();
function read(s, id, hide = []) {
  const W = M.scene.createScene(), items = [...s.offense, ...s.defense].filter((p) => !hide.includes(p.id)).map((p) => ({ p, x: p.x, y: p.y, pose: { kind: "run" } }));
  if (!M.scene.readScene(W, { play: s, ctx: {}, items })) return null;
  const it = W.byId.get(id);
  if (!M.scene.blocker(W, it.p)) return null;
  return M.scene.readBlocker(W, M.scene.createRead(), it, it.p.vx, it.p.vy, null, "");
}

test("run blocks are claimed from the snap on, pass protection is not", () => {
  const { isRunBlock, techOf } = M.pair;
  const live = field({ phase: "live", run: null, carrier: null, t: 0.5 });
  assert.ok(isRunBlock(spec(live, "o_RG", "d_RDT")));
  assert.ok(M.find.runPlay(live));
  const pass = field({ phase: "live", run: null, carrier: null, drop: {}, setup: {} });
  assert.ok(!isRunBlock(spec(pass, "o_RG", "d_RDT")));
  assert.ok(!M.find.runPlay(pass));
  assert.equal(read(pass, "o_RG"), null);
  assert.ok(!isRunBlock(spec({ ...pass, phase: "presnap" }, "o_RG", "d_RDT")));
  assert.ok(isRunBlock({ run: true }) && !isRunBlock({ run: false }), "without a simulation");
  const tech = (runType) => techOf(spec(field({ setup: { runType } }), "o_RG", "d_RDT"));
  assert.deepEqual(["duo", "insideZone", "wideZone", "power", "draw"].map(tech), ["drive", "zone", "reach", "down", "draw"]);
  assert.equal(techOf(spec(field(), "o_X", "d_CB")), "stalk");
  assert.equal(techOf(spec(field(), "o_LG", "d_MIKE")), "climb");
});

test("every recorded kind of block has its own motion", () => {
  const want = { double: ["double", "double"], pull: ["kick", "pull"], climb: ["climb", "climb"], stalk: ["stalk", "stalk"], screen: ["screen", "convoy"] };
  for (const [kind, [tech, mode]] of Object.entries(want)) {
    const s = field({ blocks: kind === "double" ? [rec("o_C", "d_RDT", kind, 1.1), rec("o_RG", "d_RDT", kind)] : [rec("o_RG", "d_RDT", kind)] });
    assert.equal(M.pair.techOf(spec(s, "o_RG", "d_RDT")), tech, kind);
    const R = read(s, "o_RG");
    assert.equal(R.mode, mode, kind);
    assert.equal(R.foe.p.id, "d_RDT");
  }
  // A pull recorded from far off is run before it is met.
  const far = field({ blocks: [rec("o_LG", "d_MIKE", "pull")] });
  assert.deepEqual(pairs(far), []);
  assert.equal(read(far, "o_LG").mode, "pull");
  // Records ahead of the moment drawn are not known yet.
  const ahead = field({ phase: "live", run: null, carrier: null, drop: {}, setup: {}, blocks: [rec("o_RG", "d_RDT", "climb", 2)] });
  assert.ok(!M.find.runPlay(ahead));
  assert.equal(read(ahead, "o_RG"), null);
});

test("pairs come from records or from where men stand, and never from a tackler", () => {
  assert.deepEqual(pairs(field()), ["o_RG>d_RDT", "o_X>d_CB"], "proximity without records");
  assert.deepEqual(pairs(field({ blocks: [rec("o_C", "d_RDT", "run")] })), ["o_C>d_RDT", "o_X>d_CB"]);
  assert.deepEqual(pairs(field({ blocks: [rec("o_RG", "d_RDT", "run")], breakdowns: [{ id: "d_RDT", t0: 1.4, t1: 2 }] })), ["o_X>d_CB"]);
  const near = field();
  Object.assign(near.byId.o_RB, { x: 26.5, y: 39.5 });
  assert.deepEqual(pairs(near), ["o_X>d_CB"]);
  const apart = field({ blocks: [rec("o_RG", "d_RDT", "run")] });
  apart.byId.d_RDT.x += 4;
  assert.deepEqual(pairs(apart, [{ a: apart.byId.o_RG, b: apart.byId.d_RDT, age: 1 }]), ["o_X>d_CB"], "a record outlasting its block");
});

test("doubles and climbs are read from where men stand, among those in view", () => {
  const s = field({ blocks: [rec("o_RG", "d_RDT", "run")] });
  const R = read(s, "o_C");
  assert.equal(R.mode, "double");
  assert.equal(R.mate.p.id, "o_RG");
  assert.notEqual(read(s, "o_C", ["d_RDT"]).mode, "double");
  s.byId.o_LG.vy = 3;
  const C = read(s, "o_LG");
  assert.equal(C.mode, "climb");
  assert.equal(C.foe.p.id, "d_MIKE");
  assert.notEqual(read(s, "o_LG", ["d_MIKE"]).mode, "climb");
  assert.equal(read(s, "o_X").mode, "stalk");
  assert.equal(read(s, "o_RB"), null);
  assert.equal(read(s, "o_QB"), null);
  assert.equal(read(field({ phase: "live", run: null, carrier: null, setup: { runType: "draw" } }), "o_C"), null, "a draw shows pass first");
});

test("planned blocking is followed by its jobs and records, and falls back without them", () => {
  const plan = (runType, jobs, more = {}) => field({ runFit: { runType, side: 1, t0: 0, jobs: jobs.map(([id, job, on, next = null]) => ({ id, job, on, next })) }, blocks: [], ...more });
  const live = { phase: "live", run: null, carrier: null, t: 0.3 };
  // Only recorded blocks pair up.
  assert.deepEqual(pairs(plan("duo", [["o_RG", "base", "d_RDT"]], { blocks: [rec("o_RG", "d_RDT", "run")] })), ["o_RG>d_RDT"]);
  const want = [["kick", "pull", "kick"], ["wrap", "pull", "climb"], ["climb", "climb", "climb"], ["down", "down", "down"], ["reach", "zone", "zone"], ["base", "fire", "drive"]];
  for (const [job, mode, tech] of want) {
    assert.equal(read(plan("power", [["o_RG", job, "d_RDT"]], live), "o_RG").mode, mode, job);
    assert.equal(M.pair.techOf(spec(plan("power", [["o_RG", job, "d_RDT"]], { blocks: [rec("o_RG", "d_RDT", "run")] }), "o_RG", "d_RDT")), tech, job);
  }
  // A job or a plan not known here is read as before.
  assert.equal(read(plan("duo", [["o_RG", "mystery", "d_RDT"]], live), "o_RG").mode, "fire");
  assert.equal(M.pair.techOf(spec(plan("duo", [["o_RG", "mystery", "d_RDT"]], { blocks: [rec("o_RG", "d_RDT", "run")] }), "o_RG", "d_RDT")), "drive");
  assert.deepEqual(pairs(field({ runFit: { jobs: 3 } })), ["o_RG>d_RDT", "o_X>d_CB"]);

  // The second man of a double, and his climb off it.
  const jobs = [["o_RG", "base", "d_RDT"], ["o_C", "combo", "d_RDT", "d_MIKE"]];
  const s = plan("duo", jobs, { blocks: [rec("o_RG", "d_RDT", "run", 0.5, 0.6), rec("o_RG", "d_RDT", "double", 0.6), rec("o_C", "d_RDT", "double", 0.6)] });
  const R = read(s, "o_C");
  assert.deepEqual([R.mode, R.mate.p.id, R.eye.p.id], ["double", "o_RG", "d_MIKE"]);
  assert.deepEqual(pairs(s), ["o_RG>d_RDT"]);
  const A = { x: 26.3, y: 39.5, vx: 0, vy: 0.5, yaw: 1.57 }, B = { x: 26, y: 40.4, vx: 0, vy: 0.5, yaw: -1.57 };
  const c = M.pair.runBlock(spec(s, "o_RG", "d_RDT", { a: A, b: B }));
  for (let i = 0; i < 40; i++) c.step(A, B, null);
  assert.ok(c.mate(s.byId.o_C) && !c.mate(s.byId.o_LG));
  assert.ok(c.poses[0].p[1][0] - c.poses[1].p[1][0] > 0.15, "the first man takes his own half");
  s.blocks = [rec("o_RG", "d_RDT", "double", 0.6, 1.3), rec("o_C", "d_RDT", "double", 0.6, 1.3), rec("o_RG", "d_RDT", "run", 1.3)];
  const C = read(s, "o_C");
  assert.deepEqual([C.mode, C.foe.p.id], ["climb", "d_MIKE"]);
  c.step(A, B, null);
  assert.ok(!c.mate(s.byId.o_C));
  // When the first man leaves, the second takes over.
  s.blocks[2] = rec("o_C", "d_RDT", "run", 1.3);
  assert.deepEqual(M.find.findRunBlocks(s, [], [], (id) => id === "d_RDT").map((p) => p.a.id), ["o_C"]);
});

test("a helper in pass protection is no run block, before the catch or after it", () => {
  const blocks = [rec("o_RG", "d_RDT", "pass", 0.5), rec("o_C", "d_RDT", "double", 0.8)];
  for (const phase of ["live", "air", "yac", "dead"]) {
    const s = field({ phase, run: null, carrier: phase === "yac" ? "o_X" : null, drop: {}, setup: {}, throwInfo: { t: 1.2 }, blocks });
    assert.ok(!M.find.runPlay(s), phase);
    assert.ok(!M.pair.isRunBlock(spec(s, "o_C", "d_RDT")), phase);
    assert.equal(read(s, "o_C"), null, phase);
    // Nor once such a play has been handed off after all.
    if (phase === "yac") assert.ok(!M.read.runRecord({ ...s, run: { runType: "insideZone" } }, blocks[1]));
  }
  assert.ok(M.read.runRecord(field({ drop: {}, blocks: [rec("o_C", "d_RDT", "double")] }), rec("o_C", "d_RDT", "double")));
});

test("blocks on a called screen turn with their men, and free blockers there are left alone", () => {
  const screen = { kind: "rb", side: 1, targetId: "o_RB", ol: ["o_LG"], stalk: ["o_X"], releaseAt: 1.2, releasedAt: 1.2 };
  const s = field({ phase: "live", t: 1.6, run: null, carrier: null, drop: {}, setup: {}, screen, blocks: [] });
  s.byId.o_LG.screenBlock = { engaged: null, released: true };
  s.byId.o_X.screenBlock = { engaged: null, released: true };
  assert.equal(read(s, "o_LG"), null);
  assert.equal(M.read.carrierOf(s), s.byId.o_RB);
  assert.equal(M.read.screenOf({ ...s, screen: { ...screen, kind: undefined, option: true } }), null, "other screens keep their own rules");
  s.blocks = [rec("o_LG", "d_MIKE", "screen", 1.5), rec("o_X", "d_CB", "stalk", 1.5)];
  assert.equal(M.pair.techOf(spec(s, "o_LG", "d_MIKE")), "screen");
  assert.equal(M.pair.techOf(spec(s, "o_X", "d_CB")), "stalk");
  // The pair swings half round with the ball, and the drawn pair follows.
  const at = (a) => [{ x: 30 - Math.cos(a) * 0.5, y: 42 - Math.sin(a) * 0.5, vx: 0, vy: 0, yaw: a }, { x: 30 + Math.cos(a) * 0.5, y: 42 + Math.sin(a) * 0.5, vx: 0, vy: 0, yaw: a + Math.PI }];
  const [A, B] = at(0), c = M.pair.runBlock(spec(s, "o_LG", "d_MIKE", { a: A, b: B }));
  for (let i = 0; i < 180; i++) { const [a, b] = at(Math.min(2.6, i / 60)); c.step(a, b, null); }
  const [p, q] = c.poses.map((P) => P.p[1]), e = Math.atan2(q[1] - p[1], q[0] - p[0]) - 2.6;
  assert.ok(Math.abs(Math.atan2(Math.sin(e), Math.cos(e))) < 0.9, `drawn ${e} rad off the pair`);
});

test("the second man of a double churns his feet in short planted steps at any frame rate", () => {
  for (const hz of [20, 60, 144]) {
    const S = M.steps.createSteps(), dt = 1 / hz, vy = 1.2;
    M.steps.startSteps(S, [-0.25, 0, 0.1, 0.25, 0.1, 0], Math.PI / 2);
    let steps = 0, far = 0, slide = 0, was = S.feet.map((f) => ({ ...f }));
    for (let i = 1; i <= 2 * hz; i++) {
      const t = i * dt, y = t * vy;
      M.steps.stepSteps(S, 0, y, 0, vy, Math.PI / 2, 1, t * M.kinds.BEAT, dt);
      S.feet.forEach((f, j) => {
        if (f.t >= 1 && was[j].t < 1) steps++;
        if (f.t >= 1 && was[j].t >= 1 && i > hz / 2) slide = Math.max(slide, Math.hypot(f.x - was[j].x, f.y - was[j].y));
        if (i > hz / 2) far = Math.max(far, Math.hypot(f.x, f.y - y));
        was[j] = { ...f };
      });
    }
    assert.ok(steps >= 5, `${hz} Hz: ${steps} steps`);
    assert.ok(far < 0.7 && slide < 0.02, `${hz} Hz: ${far} off, slides ${slide}`);
  }
});

test("an engaged run block keeps its knees open, its feet moving and its bodies apart", () => {
  const sub = (a, b) => a.map((v, i) => v - b[i]), len = (a) => Math.hypot(...a), mid = (a, b) => a.map((v, i) => (v + b[i]) / 2);
  const flex = (P, a, b, c) => { const u = sub(P.p[a], P.p[b]), w = sub(P.p[c], P.p[b]); return 180 - (Math.acos(Math.max(-1, Math.min(1, (u[0] * w[0] + u[1] * w[1] + u[2] * w[2]) / len(u) / len(w)))) * 180) / Math.PI; };
  const lean = (P) => { const v = sub(mid(P.p[8], P.p[18]), mid(P.p[12], P.p[22])); return (Math.atan2(Math.hypot(v[0], v[1]), v[2]) * 180) / Math.PI; };
  const gaps = [];
  for (const [n, tech] of Object.keys(M.kinds.TECH).entries()) {
    const builds = tech === "stalk" ? ["receiver", "receiver"] : ["lineman", "lineman"], vx = tech === "reach" ? 2.5 : 0;
    const A = { x: 20, y: 40, vx, vy: 0.3, yaw: 1.57 }, B = { x: 20.2, y: 41, vx, vy: 0.3, yaw: -1.57 };
    const c = M.pair.runBlock({ kind: "block", builds, seed: n, a: A, b: B, tech, side: 1, exit: "shed" });
    let knee = 0, tilt = 0, gap = 0, k = 0, steps = 0, was = [true, true], h = [], jerk = 0;
    for (let i = 0; i < 130; i++) {
      for (const p of [A, B]) { p.x += p.vx * DT; p.y += p.vy * DT; }
      c.step(A, B, i > 100 ? "release" : null);
      const [P, Q] = c.poses, cur = c.poses.flatMap((Z) => [1, 6, 10, 14, 20, 24].map((j) => Z.p[j].slice()));
      assert.ok(cur.every((p) => p.every(Number.isFinite)), tech);
      h.push(cur); if (h.length > 3) h.shift();
      if (h.length === 3) cur.forEach((p, q) => (jerk = Math.max(jerk, len(p.map((v, z) => v - 2 * h[1][q][z] + h[0][q][z])))));
      if (i < 20 || i > 100) continue;
      for (const f of [0, 1]) { if (P.planted[f] && !was[f]) steps++; was[f] = P.planted[f]; }
      const a = mid(P.p[8], P.p[18]), b = mid(Q.p[8], Q.p[18]);
      knee += (flex(P, 12, 13, 14) + flex(P, 22, 23, 24)) / 2; tilt += lean(P); gap += Math.hypot(a[0] - b[0], a[1] - b[1]); k++;
    }
    assert.ok(knee / k > 35 && knee / k < 72, `${tech} knee ${knee / k}`);
    assert.ok(tilt / k > 18 && tilt / k < 55, `${tech} lean ${tilt / k}`);
    // Pads are held close, so the shoulders of two receivers come nearer than half a yard.
    assert.ok(gap / k > 0.38 && gap / k < 1.2, `${tech} gap ${gap / k}`);
    assert.ok(steps >= 2, `${tech} took ${steps} steps`);
    assert.ok(jerk < 0.13, `${tech} jerks ${jerk}`);
  }
  for (let n = 0; n < 5; n++) {
    const A = { x: 20, y: 40, vx: 0, vy: 0, yaw: 1.57 }, B = { x: 20, y: 41, vx: 0, vy: 0, yaw: -1.57 };
    const c = M.pair.runBlock({ kind: "block", builds: ["lineman", "lineman"], seed: 1, deal: { n, o: 0 }, a: A, b: B, tech: "drive" });
    for (let i = 0; i < 15; i++) c.step(A, B, null);
    gaps.push(len(sub(c.poses[0].p[1], c.poses[1].p[1]).slice(0, 2)));
  }
  assert.ok(Math.max(...gaps) - Math.min(...gaps) > 0.06, `spacing varies ${gaps}`);
});

// A called run, played through the handoff and on.
function called(runType) {
  const b = day.books.shanahan, sc = { ...b.scenarios[0], concept: "zoneRun" };
  delete sc.play;
  const game = M.game.createGame("daily", M.knobs.KNOBS, { dateKey: day.date, playbook: "shanahan", snapOptions: { protectionCalls: true, scramble: true, fullCall: true }, prebuilt: { scenarios: b.scenarios, weather: b.weather } });
  const s = E.createSnap({ ...M.game.snapSetup(game, sc), runType, playClock: 20 });
  s.analysis = sc.analysis;
  E.command(s, { type: "set" });
  for (let n = 0; s.phase === "presnap" && n < 1200; n++) { if (n % 27 === 20) E.command(s, { type: "hut" }); E.step(s, DT); }
  assert.equal(s.phase, "live");
  const all = [...s.offense, ...s.defense], frames = [];
  let film = null;
  return {
    s, frames,
    tick() {
      if (film) film.step(DT);
      else if (s.phase !== "dead") {
        E.step(s, DT);
        if (s.phase === "dead" && s.run) { s.runAwaitingFilm = false; film = M.film.createRunFilm(s); }
      }
      frames.push({ t: s.t, phase: s.phase, at: all.map((p) => [p.x, p.y, p.facing, p.vx, p.vy, p.down > 0 ? p.down : 0]) });
    },
    show(i) { all.forEach((p, j) => ([p.x, p.y, p.facing, p.vx, p.vy, p.down] = frames[i].at[j])); },
  };
}
const core = (layers = ["stance", "loco", "trench", "runblock"]) => M.core.createCore({ ...env, layers, passer: false });
const sane = (c, d) => {
  assert.deepEqual(c.layerErrors.map((e) => String(e.err && e.err.stack)), []);
  for (const m of d.men) assert.ok(m.fk.gp.every(Number.isFinite) && m.pose.q.every(Number.isFinite), `${m.id} has a bad pose`);
};
const pads = (m) => (m.fk.gp[25] + m.fk.gp[55]) / 2;
const mine = (m) => !!m.runblock && m.runblock.on;

test("free blockers on a called run work on their own legs and let go at the whistle", () => {
  const play = called("wideZone"), s = play.s, c = core(), modes = new Set(), last = new Map();
  let now = 1, d, n = 0, worst = 0, turned = 0, k = 0;
  for (let i = 0; i < 400 && s.phase !== "dead"; i++) {
    play.tick(); play.tick();
    d = c.update({ state: s, theme: env.theme, now: (now += 2 * DT), lead: 0, cut: !i });
    for (const m of d.men) {
      if (last.has(m.id) && m.wL === 1) worst = Math.max(worst, Math.abs(pads(m) - last.get(m.id)));
      if (m.wL === 1 && mine(m)) last.set(m.id, pads(m)); else last.delete(m.id);
      if (!mine(m)) continue;
      n++; modes.add(m.runblock.mode);
      assert.ok(m.it.p.side === "O" && m.it.p !== s.qb && m.id !== s.carrier, m.id);
      assert.ok(m.intent.legs && !m.intent.why);
      if (m.runblock.mode === "zone" && s.t > 0.4 && s.t < 1) { turned += (Math.PI / 2 - m.intent.face) * Math.sign(s.dir || 1); k++; }
    }
    if (i % 20 === 0) sane(c, d);
  }
  assert.equal(s.phase, "dead");
  assert.ok(n > 100 && modes.has("zone"), `${n} frames of ${[...modes]}`);
  assert.ok(k > 0 && turned / k > 0.1, `shoulders open ${turned / k} to the play side`);
  assert.ok(worst < 0.2, `pads jump ${worst}`);
  for (let i = 0; i < 30; i++) d = c.update({ state: s, theme: env.theme, now: (now += 2 * DT), lead: 0 });
  sane(c, d);
  assert.ok(d.men.every((m) => !m.runblock || (!m.runblock.on && !(m.runblock.w > 0 && m.wL > 0))));

  // The same play on tape.
  const N = play.frames.length, at = (c, i, now, more = {}) => {
    const j = Math.min(N - 1, Math.floor(i));
    play.show(j);
    const tape = { t: (i + 1) / 60, step: j, fraction: i - j, phase: play.frames[j].phase, holding: !!more.held, paused: !!more.held, duration: N / 60 };
    return c.update({ state: s, theme: env.theme, now, lead: 0, replay: true, cut: !!more.cut, scale: more.scale || 1, tape });
  };
  const mid = Math.floor(N * 0.5), a = core();
  for (let i = mid - 40; i <= mid; i += 2) d = at(a, i, (now += 2 * DT), { cut: i === mid - 40 });
  const run = new Map(d.men.filter(mine).map((m) => [m.id, pads(m)]));
  assert.ok(run.size > 0, "blockers on tape");
  at(a, mid, (now += DT), { held: true });
  const sig = (d) => d.men.map((m) => Array.from(m.fk.gp).join()).join();
  const held = sig(at(a, mid, (now += DT), { held: true }));
  assert.equal(sig(at(a, mid, (now += DT), { held: true })), held);
  const b = core();
  d = at(b, mid, 1, { cut: true });
  sane(b, d);
  let e = 0, q = 0;
  for (const m of d.men) if (run.has(m.id) && mine(m)) { e += Math.abs(pads(m) - run.get(m.id)); q++; }
  assert.ok(q > 0 && e / q < 0.2, `scrub is ${e / q} yd off`);
  const big = core();
  let seen = 0;
  for (let j = 0; j < 30; j++) { d = at(big, mid - 20 + j * 0.4, 1 + j * DT, { cut: !j, scale: 1.75 }); seen += d.men.filter(mine).length; }
  sane(big, d);
  assert.ok(seen > 0);
});

test("a blocker taken over in mid-play leaves from the pose he was in", () => {
  const play = called("draw"), s = play.s, c = core(["runblock"]), from = new Map();
  let now = 1, d, n = 0, worst = 0;
  const last = new Map();
  for (let i = 0; i < 70 && n < 60 && s.phase !== "dead"; i++) {
    play.tick(); play.tick();
    d = c.update({ state: s, theme: env.theme, now: (now += 2 * DT), lead: 0, cut: !i });
    for (const m of d.men) {
      const o = m.runblock;
      if (!mine(m) || !o.late || !(m.legs < 1)) { from.delete(m.id); last.delete(m.id); continue; }
      const q = Array.from(m.src.q), h = Array.from(m.fk.gp.slice(18, 21));
      if (!from.has(m.id)) from.set(m.id, q);
      else { n++; assert.deepEqual(q, from.get(m.id), `${m.id}'s old figure moves under him`); }
      const l = last.get(m.id);
      if (l) worst = Math.max(worst, Math.hypot(h[0] - l[0], h[1] - l[1], h[2] - l[2]));
      last.set(m.id, h);
    }
  }
  sane(c, d);
  assert.ok(n > 10, `${n} frames taken over late`);
  assert.ok(worst < 0.2, `head jumps ${worst}`);
});

test("zone reads, RPOs and shovels are blocked by their records, also under a plan made at the handoff", () => {
  const opt = (fam, more = {}) => ({ fam, side: -1, runType: "insideZone", rb: "o_RB", decided: null, ...more });
  const before = { phase: "live", run: null, carrier: null, t: 0.6, setup: {}, drop: { option: true }, mesh: { kind: "option", t: 1.1, rb: "o_RB" } };
  const zr = (more = {}) => field({ ...before, rpoRun: opt("option"), blocks: [], ...more });
  // Before the exchange only recorded blocks pair up.
  assert.deepEqual(pairs(zr()), []);
  assert.deepEqual(pairs(zr({ blocks: [rec("o_RG", "d_RDT", "run", 0.5)] })), ["o_RG>d_RDT"]);
  assert.equal(M.read.callOf(zr()).side, -1);
  assert.equal(read(zr(), "o_RG").foe.p.id, "d_RDT");
  assert.equal(read(zr(), "o_LG").mode, "climb");
  const spared = read(zr({ conflictId: "d_RDT" }), "o_RG");
  assert.ok(!spared.foe || spared.foe.p.id !== "d_RDT", "the man read is left alone");
  const keep = zr({ t: 1.5, rpoRun: opt("option", { decided: 1.1 }) });
  assert.equal(M.read.carrierOf(keep), keep.qb);
  assert.ok(!M.read.keepsIt(keep, 1), "not known before it is decided");

  // A plan made at the handoff.
  const plan = (jobs) => ({ runType: "insideZone", side: -1, t0: 1.1, jobs: jobs.map(([id, job, on]) => ({ id, job, on, next: null })) });
  const jobs = [["o_RG", "reach", "d_RDT"], ["o_LG", "climb", "d_MIKE"], ["o_X", "stalk", "d_CB"]];
  const given = (t, more = {}) => field({ t, setup: {}, drop: { option: true }, rpoRun: opt("option", { decided: 1.1 }), runFit: plan(jobs), blocks: [rec("o_RG", "d_RDT", "run", 0.5, 1.1), rec("o_RG", "d_RDT", "run", 1.1 + DT)], ...more });
  const gap = given(1.11);
  assert.deepEqual(pairs(gap, [{ a: gap.byId.o_RG, b: gap.byId.d_RDT, age: 0.6 }]), ["o_RG>d_RDT"], "held across the instant between records");
  assert.equal(read(given(1.2), "o_LG").mode, "climb", "no first step again at the handoff");
  const rpo = given(1.2, { drop: {}, rpoRun: opt("rpo"), blocks: [rec("o_RG", "d_RDT", "pass", 0.5, 1.1), rec("o_RG", "d_RDT", "run", 1.1 + DT)] });
  assert.ok(M.find.findRunBlocks(rpo, [], [])[0].turn, "protection turns into a run block");
  assert.ok(!M.find.findRunBlocks(given(1.2), [], [])[0].turn);
  const shovel = given(1.2, { drop: { shovel: true }, rpoRun: opt("shovel") });
  shovel.byId.o_X.routeKey = "shovel";
  assert.equal(read(shovel, "o_X").mode, "stalk");
  const early = field({ ...before, drop: { shovel: true }, rpoRun: opt("shovel"), blocks: [] });
  early.byId.o_X.routeKey = "shovel";
  assert.equal(read(early, "o_X"), null);
});

test("feet step across the handover into and out of a stalk block", () => {
  const A = { x: 20, y: 40, vx: 0, vy: 0, yaw: 1.57 }, B = { x: 20, y: 41, vx: 0, vy: 0, yaw: -1.57 };
  const sp = { kind: "block", builds: ["receiver", "receiver"], seed: 2, a: A, b: B, tech: "stalk" };
  const c = M.pair.runBlock(sp);
  for (let i = 0; i < 40; i++) c.step(A, B, null);
  const P = c.poses[1].clone(), Q = P.clone().shift([0.35, 0.1, 0]), toes = M.rig.SIDES.map((S) => S.ball), floor = Math.min(...toes.map((j) => P.p[j][2]));
  // Yards the toes travel while on the turf, and the worst jerk of a leg.
  const measure = (frames) => {
    let slid = 0, jerk = 0;
    frames.forEach((F, i) => {
      if (i) for (const j of toes) if (F.p[j][2] - floor < 0.025 && frames[i - 1].p[j][2] - floor < 0.025) slid += Math.hypot(F.p[j][0] - frames[i - 1].p[j][0], F.p[j][1] - frames[i - 1].p[j][1]);
      if (i > 1) for (const j of [13, 14, 23, 24]) jerk = Math.max(jerk, Math.hypot(...[0, 1, 2].map((z) => F.p[j][z] - 2 * frames[i - 1].p[j][z] + frames[i - 2].p[j][z])));
    });
    return { slid, jerk };
  };
  const ease = (u) => { u = Math.max(0, Math.min(1, u)); return u * u * u * (u * (u * 6 - 15) + 10); };
  const tape = (steps) => {
    const R = M.replay.createRecording(), meta = { key: "k", kind: "block", role: "rusher", partner: "o_X", clip: null, ...(steps ? { steps } : {}) };
    for (let i = 0; i < 90; i++) { R.tick(i); R.pose(i, "d_CB", meta, P, i < 60 ? 1 : 1 - ease((i - 60) / 30)); }
    R.tick(100);
    return Array.from({ length: 90 }, (_, i) => M.director.replayAt(R, i / 60, () => Q, 0.3).get("d_CB").shown.clone());
  };
  const live = (steps) => {
    const K = M.contact.createContact((x) => Object.assign(M.pair.runBlock(x), { steps }), sp), exit = [], out = [];
    for (let i = 0; i < 40; i++) K.step(A, B);
    exit.push(...K.poses.map((Z) => Z.clone().shift([0.35, 0.1, 0])));
    K.end("release");
    for (let i = 0; i < 120 && !K.done; i++) out.push(K.step(A, B, exit)[1].clone());
    return out;
  };
  for (const [how, run] of [["replay", tape], ["live", live]]) {
    const plain = measure(run(null)), now = measure(run(c.steps));
    assert.ok(now.slid < 0.5 * plain.slid, `${how}: slides ${now.slid} against ${plain.slid}`);
    assert.ok(now.jerk < 0.1, `${how}: jerks ${now.jerk}`);
  }
});

test("a replayed blend takes the short way when the arm under it is unlike the recorded one", () => {
  const A = { x: 20, y: 40, vx: 0, vy: 0, yaw: 1.57 }, B = { x: 20, y: 41, vx: 0, vy: 0, yaw: -1.57 };
  const c = M.pair.runBlock({ kind: "block", builds: ["lineman", "lineman"], seed: 2, a: A, b: B, tech: "drive" });
  for (let i = 0; i < 40; i++) c.step(A, B, null);
  const P = c.poses[1].clone(), arm = M.rig.B.upperarm_l, hand = M.rig.B.hand_l;
  // The same pose with the left arm turned `by` radians about one axis.
  const turned = (by) => {
    const Q = P.clone(), s = Math.sin(by / 2), k = Math.cos(by / 2);
    for (let j = arm; j <= hand + 1; j++) { const [x, y, z, w] = P.q[j]; Q.q[j] = [k * x + s * w, k * y - s * z, k * z + s * y, k * w - s * x]; Q.place(j); }
    return Q;
  };
  const way = M.rig.blendWay(turned(4), turned(1.2)), kept = M.rig.followWay(way);
  let was = null, went = 0;
  for (let i = 0; i <= 30; i++) {
    const u = i / 30, h = M.rig.blendPose(M.rig.blankPose(P.build), P, turned(1.2), u, null, kept).p[hand];
    if (was) went += Math.hypot(h[0] - was[0], h[1] - was[1], h[2] - was[2]);
    was = h.slice();
  }
  assert.ok(went < 1, `the hand went ${went} yd round`);
});
