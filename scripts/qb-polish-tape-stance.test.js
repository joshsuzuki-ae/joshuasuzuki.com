"use strict";

// Stances measured off tape, starts timed from p.startAt, and the hands
// in a contested release (qb/gfx/anim/layers/stance.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const DT = 1 / 60, DEG = 180 / Math.PI;

const M = {};
let env, live;
test.before(async () => {
  const files = {
    core: "gfx/anim/core.js", cap: "js/gameday/captured.js", gltf: "gfx/anim/gltf.js", themes: "js/render/teams.js",
    lib: "gfx/anim/locomotion/library.js", engine: "js/sim/engine.js", knobs: "js/sim/knobs.js",
    body: "gfx/anim/layers/stance/body.js", roles: "gfx/anim/layers/stance/roles.js", getoff: "gfx/anim/layers/stance/getoff.js",
    read: "gfx/anim/layers/stance/read.js", release: "gfx/anim/layers/stance/release.js",
  };
  await Promise.all(Object.entries(files).map(async ([k, f]) => (M[k] = await load(f))));
  const models = { receiver: await M.gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) };
  env = {
    clips: M.cap.parseClips(bytes("js/gameday/assets/mocap.bin")),
    theme: M.themes.resolveTheme({ playbook: "reid", seedKey: "stance", kickoff: "day", weather: { kind: "clear" } }),
    builds: M.core.describeBuilds(models, M.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin"))),
  };
});

const core = () => M.core.createCore({ ...env, layers: ["stance"], contact: false });
const mid = (g, a, b, c) => (g[a * 3 + c] + g[b * 3 + c]) / 2;
const leanOf = (g) => Math.atan2(Math.hypot(mid(g, 8, 18, 0) - mid(g, 12, 22, 0), mid(g, 8, 18, 2) - mid(g, 12, 22, 2)), mid(g, 8, 18, 1) - mid(g, 12, 22, 1)) * DEG;
const staggerOf = (g) => {
  const yaw = -Math.atan2(g[26] - g[56], g[24] - g[54]);
  return Math.abs((g[42] - g[72]) * Math.sin(yaw) + (g[44] - g[74]) * Math.cos(yaw));
};
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;

function posed(role, kind, seed) {
  const G = M.getoff.createBody(M.body.bodyOf(env.builds.receiver.sk), 1);
  M.getoff.settle(G, M.roles.build(G.B, { role, kind, inside: 1, offense: kind === "wr" }, seed, { far: 8 }), 0, 0, 0);
  M.getoff.wait(G, 0, 0, 0, 0, 0);
  M.getoff.draw(G, { x: 0, y: 0, face: 0, k: 1 }, 0, true);
  return G;
}
const sample = (role, kind, f) => [3, 17, 101, 256, 999, 4242, 77, 1234].map((seed) => f(posed(role, kind, seed).fk.gp));

test("stances take the stagger and lean measured on tape, and vary", () => {
  const stagger = mean(sample("wide", "wr", staggerOf));
  assert.ok(stagger > 0.78 && stagger < 1.05, `receiver stagger ${stagger}`);
  for (const [role, lo, hi] of [["press", 44, 60], ["off", 26, 38], ["deep", 25, 36]]) {
    const L = sample(role, "db", leanOf), m = mean(L);
    assert.ok(m > lo && m < hi, `${role} leans ${m}`);
    assert.ok(Math.max(...L) - Math.min(...L) > 4, `${role} varies`);
  }
  assert.ok(mean(sample("press", "db", staggerOf)) < 0.25, "press feet near square");
  assert.ok(mean(sample("press", "db", (g) => mid(g, 10, 20, 1))) < mean(sample("off", "db", (g) => mid(g, 10, 20, 1))), "press hands lower");
});

test("a defender's stance follows his alignment alone", () => {
  const s = { ballX: 26, los: 40 }, at = { qbUnder: false, teL: false, teR: false };
  const d = { side: "D", pos: "CB", role: "LCB" };
  for (const y of [41.5, 47]) {
    const plain = M.roles.classify(d, s, 10, y, at);
    for (const tech of ["press", "off", "bail", "zone"]) assert.deepEqual(M.roles.classify({ ...d, cover: { tech } }, s, 10, y, at), plain);
  }
  assert.equal(M.roles.classify(d, s, 10, 41.5, at).role, "press");
  assert.equal(M.roles.classify(d, s, 10, 47, at).role, "off");
});

test("a timed start holds the stance, then drives out in short steps", () => {
  const G = posed("wide", "wr", 3), go = 0.35, hip = G.fk.gp[5];
  M.getoff.launch(G, "burst", go, 0, false);
  M.getoff.plan(G, true, go + 0.3, true, 7, false);
  let x = 0, v = 0, deep = 0, jolt = 0;
  const lands = [], knees = [];
  for (let i = 1; i <= 90; i++) {
    const t = i * DT;
    if (t > go) { v += 7 * (1 - v / 10) * DT; x += v * DT; }
    const was = G.feet.map((f) => f.on);
    M.getoff.drive(G, x, 0, v, 0, 0, t, DT);
    M.getoff.draw(G, { x, y: 0, face: 0, k: 1 }, DT, i === 1);
    if (t < go) { assert.equal(G.steps, 0); assert.ok(Math.abs(G.fk.gp[5] - hip) < 0.02); }
    G.feet.forEach((f, k) => { if (was[k] && !f.on) lands.push(t - go); });
    if (t > go + 0.2) deep = Math.max(deep, leanOf(G.fk.gp));
    const g = G.fk.gp;
    knees.push([39, 40, 41, 69, 70, 71].map((j, n) => g[j] - g[3 + (n % 3)]));
    if (i > 2) for (const o of [0, 3]) jolt = Math.max(jolt, Math.hypot(...[0, 1, 2].map((n) => knees[i - 1][o + n] - 2 * knees[i - 2][o + n] + knees[i - 3][o + n])));
  }
  assert.ok(lands.length >= 3 && lands[0] < 0.55, `lands at ${lands}`);
  const cadence = (lands.length - 1) / (lands[lands.length - 1] - lands[0]);
  assert.ok(cadence > 3.2 && cadence < 4.8, `cadence ${cadence}`);
  assert.ok(deep > 36 && deep < 55, `lean ${deep}`);
  assert.ok(jolt < 0.13, `knee jolts ${jolt}`);
  assert.ok(M.getoff.phaseOf(G) >= 0);
});

test("hands come up against a corner who contests the release and stay down for one who bails", () => {
  const R = M.release;
  const run = (gives, log) => {
    const E = R.createRelease();
    R.beginRelease(E, "d", 0.3, 1, 5, 0.5);
    let most = 0, y = 0, v = 0, o = 2.6, ov = 0;
    for (let i = 1; i <= 200; i++) {
      const t = i * DT;
      if (t > 0.3) { v += 7 * (1 - v / 10) * DT; y += v * DT; }
      if (t > 0.3 + gives) { ov += 7 * (1 - ov / 10) * DT; o += ov * DT; }
      if (log) R.logRelease(log, t, 0.8, o - y, 0, v, 0, ov);
      R.stepRelease(E, 0.8, o - y, 0, v, 0, ov, t, DT);
      most = Math.max(most, E.near);
    }
    return { E, most };
  };
  const log = R.createLog(), met = run(0.8, log), free = run(-0.3);
  assert.ok(met.most > 0.9 && met.E.at > 0.3 && met.E.done, `move at ${met.E.at}`);
  assert.equal(met.E.side, -1, "the arm nearer the corner");
  assert.equal(free.most, 0);
  const again = R.createRelease();
  R.beginRelease(again, "d", 0.3, 1, 5, 0.5);
  assert.ok(R.relive(again, log, met.E.at + 0.2));
  assert.ok(Math.abs(again.at - met.E.at) < 0.05);
});

test("what a snap does not say falls back plainly", () => {
  const R = M.read;
  assert.equal(R.timed({}), false);
  assert.equal(R.startOf({}), -1);
  assert.equal(R.runsOff({}), null);
  assert.equal(R.blockKind({}, "a", 0), "");
  assert.equal(R.releaseOf({ route: {} }), 0);
  assert.equal(R.brakeAt({}, 0), -1);
  assert.equal(R.brakeAt({ breaks: [{ t: 1, kind: "square", covert: true }] }, 0), -1);
  assert.equal(R.bails({ cover: { tech: "bail" } }, 0), false);
  assert.equal(R.slotIn({}, {}, "a"), -1);
});

test("run blockers step the way the plan sends them", () => {
  const R = M.read;
  const s = { runFit: { runType: "power", side: 1, t0: 0, jobs: [{ id: "a", job: "kick", on: "d" }, { id: "b", job: "down" }, { id: "c", job: "combo" }] } };
  assert.equal(R.stepOf(s, "a", false), "pull");
  assert.equal(R.stepOf(s, "a", true), "lead");
  assert.equal(R.stepOf(s, "b", false), "down");
  assert.equal(R.stepOf(s, "c", false), "drive");
  assert.equal(R.stepOf({ runFit: { ...s.runFit, runType: "insideZone" } }, "c", false), "zone");
  assert.equal(R.stepOf({}, "a", false), "");
  assert.equal(R.markOf(s, "a"), "d");
  assert.equal(R.showsPass({ runFit: { ...s.runFit, runType: "draw" } }), true);
  for (const flow of [1, -1]) {
    const G = M.getoff.createBody(M.body.bodyOf(env.builds.receiver.sk), 1);
    M.getoff.settle(G, M.roles.build(G.B, { role: "guard", kind: "three", inside: 1, offense: true }, 3, { far: 8 }), 0, 0, 0);
    M.getoff.launch(G, "fire", 0.02, 0, false);
    M.getoff.plan(G, true, 0.35, false, 7, false);
    G.kind = G.job = G.way = "pull"; G.play = G.flow = flow;
    let y = 0, v = 0;
    for (let i = 1; i <= 36; i++) {
      if (i > 8) { v += 7 * DT; y += flow * v * DT; }
      M.getoff.drive(G, 0, y, 0, flow * v, 0, i * DT, DT);
      M.getoff.draw(G, { x: 0, y, face: 0, k: 1 }, DT, i === 1);
    }
    assert.equal(G.first, flow > 0 ? 0 : 1, "the play-side foot first");
    assert.ok((G.h - G.h0) * flow > 0.8, `hips open ${G.h - G.h0}`);
  }
});

// One snap against press, played live and kept for the replay.
function played() {
  if (live) return live;
  const s = M.engine.createSnap({ knobs: M.knobs.KNOBS, los: 35, ballX: 160 / 6, dir: 1, down: 1, togo: 10, formation: "gunDoubles", concept: "verts", kill: "smash", coverage: "twoMan", seed: 1, playClock: 20 });
  M.engine.command(s, { type: "set" });
  const c = core(), all = [...s.offense, ...s.defense], o = all.length * 7, frames = [], seen = {};
  let now = 0, until = 3;
  for (let i = 0; i < 400 && (s.phase === "presnap" || (s.phase === "live" && s.t < until)); i++) {
    if (i > 30 && s.phase === "presnap") M.engine.command(s, { type: "snap" });
    M.engine.step(s, DT); now += DT;
    const d = c.update({ state: s, theme: env.theme, now, lead: 0, cut: i === 0 });
    if (s.phase === "presnap") continue;
    const f = new Float32Array(o + 5);
    all.forEach((p, j) => f.set([p.x, p.y, p.facing, p.vx, p.vy, 0, -1], j * 7));
    frames.push(f);
    let late = 0;
    for (const m of d.men) {
      const p = m.it.p;
      if (p.pos !== "WR" || !(p.startAt > 0)) continue;
      late = Math.max(late, p.startAt);
      const S = (seen[p.id] ||= { go: p.startAt, held: -1, w: 0, at: -1, peak: 0, jump: 0, last: null, end: 0 });
      if (m.layer === "stance") S.held = s.t;
      const E = m.release, g = m.fk.gp, h = [g[30], g[31], g[32], g[60], g[61], g[62]];
      S.end = E ? E.w : 0;
      if (E && E.w > S.w) { S.w = E.w; S.peak = frames.length; }
      if (E && E.at >= 0) S.at = E.at;
      if (E && E.w > 0 && S.last) S.jump = Math.max(S.jump, Math.hypot(h[0] - S.last[0], h[1] - S.last[1], h[2] - S.last[2]), Math.hypot(h[3] - S.last[3], h[4] - S.last[4], h[5] - S.last[5]));
      S.last = h;
    }
    if (late > 0) until = Math.min(4, late + M.release.WITHIN + 0.9);
  }
  return (live = { s, c, all, frames, seen, now });
}

test("receivers keep their stance until they go and use their hands against press", () => {
  const L = played(), all = Object.values(L.seen);
  assert.deepEqual(L.c.layerErrors, []);
  assert.ok(all.length >= 2);
  for (const S of all) {
    assert.ok(S.held > S.go + 0.1 && S.held < S.go + 1.3, `held to ${S.held} from ${S.go}`);
    assert.ok(S.jump < 0.25, `hand jumps ${S.jump}`);
    assert.equal(S.end, 0);
  }
  assert.ok(all.some((S) => S.w > 0.8 && S.at > S.go), "a contested release");
});

test("a replay cut into the release shows the same hands and holds still", () => {
  const L = played(), [id, S] = Object.entries(L.seen).find(([, q]) => q.at >= 0);
  const k0 = Math.round((S.at + 0.15) * 60);
  let now = L.now + 10;
  for (const c of [L.c, core()]) {
    const show = (k, cut, held) => {
      const f = L.frames[k - 1];
      L.all.forEach((p, j) => { const q = j * 7; p.x = f[q]; p.y = f[q + 1]; p.facing = f[q + 2]; p.vx = f[q + 3]; p.vy = f[q + 4]; });
      now += DT;
      return c.update({ state: L.s, theme: env.theme, now, lead: 0, replay: true, cut, tape: { t: k / 60, step: k - 1, fraction: 0, phase: "live", holding: held, paused: held, duration: L.frames.length / 60, recording: { state: L.s, frames: L.frames } } }).men.find((m) => m.id === id);
    };
    const m = show(k0, true, true);
    assert.ok(m.release && m.release.w > 0.5 && Math.abs(m.release.at - S.at) < 0.1, JSON.stringify(m.release));
    const a = Array.from(m.fk.gp);
    assert.deepEqual(Array.from(show(k0, false, true).fk.gp), a);
    for (let k = k0 + 1; k < k0 + 10; k++) assert.ok(show(k, false, false).fk.gp.every(Number.isFinite));
    assert.deepEqual(c.layerErrors, []);
  }
});

test("a helper in pass protection sets like the blocker he helps", () => {
  const R = M.read, help = { by: "b", on: "d", kind: "double", t0: 0.6 };
  assert.equal(R.blockKind({ pocket: {}, blocks: [help] }, "b", 0, 2), "pass");
  assert.equal(R.blockKind({ blocks: [{ by: "a", on: "d", kind: "pass", t0: 0.4 }, help] }, "b", 0, 2), "pass");
  assert.equal(R.blockKind({ blocks: [{ by: "a", on: "d", kind: "run", t0: 0.4 }, help] }, "b", 0, 2), "double");
});

test("screens without p.startAt are timed from the screen's own start", () => {
  const R = M.read;
  const s = M.engine.createSnap({ knobs: M.knobs.KNOBS, los: 35, ballX: 160 / 6, dir: 1, down: 1, togo: 10, formation: "gunDoubles", concept: "rbScreen", kill: "smash", coverage: "cover3", seed: 1, playClock: 20 });
  M.engine.command(s, { type: "set" });
  const c = core(), held = {};
  for (let i = 0; i < 200 && (s.phase === "presnap" || s.t < 1.8); i++) {
    if (i > 30 && s.phase === "presnap") M.engine.command(s, { type: "snap" });
    M.engine.step(s, DT);
    const d = c.update({ state: s, theme: env.theme, now: i * DT, lead: 0, cut: i === 0 });
    if (s.phase === "presnap") continue;
    for (const m of d.men) if (m.layer === "stance") held[m.id] = s.t;
  }
  assert.deepEqual(c.layerErrors, []);
  const man = s.offense.find((p) => R.screenPart(s, p) === "screen"), stalk = s.offense.filter((p) => R.screenPart(s, p) === "stalk");
  assert.ok(man && stalk.length >= 2);
  const go = R.startOf(man, s);
  assert.ok(go > 0.3 && held[man.id] > go && held[man.id] < go + 0.5, `sells the block to ${held[man.id]} from ${go}`);
  for (const p of stalk) assert.ok(held[p.id] > R.startOf(p, s) + 0.1 && held[p.id] < R.startOf(p, s) + 1, `${p.id} held to ${held[p.id]}`);
  assert.ok(R.screenLetGo(s) > 0);
  assert.equal(R.startOf(man, { ...s, physics: 1 }), -1);
  // Out sideways, the near foot goes first and the hips open that way.
  for (const flow of [1, -1]) {
    const G = posed("flanker", "wr", 3);
    M.getoff.launch(G, "burst", 0.15, 0, false);
    M.getoff.plan(G, true, 0.45, false, 7, false);
    G.slips = true;
    let y = 0, v = 0;
    for (let i = 1; i <= 30; i++) {
      if (i > 9) { v += 8 * DT; y += flow * v * DT; }
      M.getoff.drive(G, 0, y, 0, flow * v, 0, i * DT, DT);
      M.getoff.draw(G, { x: 0, y, face: 0, k: 1 }, DT, i === 1);
    }
    assert.equal(G.first, flow > 0 ? 0 : 1);
    assert.ok((G.h - G.h0) * flow > 0.4, `hips open ${G.h - G.h0}`);
  }
});

// The first 1.3 s of a snap and one cold look back at its back.
function started(concept, formation = "gunDoubles", k = 18) {
  const s = M.engine.createSnap({ knobs: M.knobs.KNOBS, los: 35, ballX: 160 / 6, dir: 1, down: 1, togo: 10, formation, concept, kill: "smash", coverage: "cover3", seed: 1, playClock: 20 });
  M.engine.command(s, { type: "set" });
  const c = core(), held = {}, all = [...s.offense, ...s.defense], o = all.length * 7, frames = [];
  for (let i = 0; i < 200 && (s.phase === "presnap" || s.t < 1.3); i++) {
    if (i > 30 && s.phase === "presnap") M.engine.command(s, { type: "snap" });
    M.engine.step(s, DT);
    const d = c.update({ state: s, theme: env.theme, now: i * DT, lead: 0, cut: i === 0 });
    if (s.phase === "presnap") continue;
    const f = new Float32Array(o + 5);
    all.forEach((p, j) => f.set([p.x, p.y, p.facing, p.vx, p.vy, 0, -1], j * 7));
    frames.push(f);
    for (const m of d.men) if (m.layer === "stance") held[m.id] = s.t;
  }
  assert.deepEqual(c.layerErrors, []);
  const f = frames[k - 1], cold = core();
  all.forEach((p, j) => { const q = j * 7; p.x = f[q]; p.y = f[q + 1]; p.facing = f[q + 2]; p.vx = f[q + 3]; p.vy = f[q + 4]; });
  const d = cold.update({ state: s, theme: env.theme, now: 20, lead: 0, replay: true, cut: true, tape: { t: k / 60, step: k - 1, fraction: 0, phase: "live", holding: true, paused: true, duration: frames.length / 60, recording: { state: s, frames } } });
  assert.deepEqual(cold.layerErrors, []);
  return { s, held, again: d.men.find((m) => m.id === (s.playAction || s.mesh).rb) };
}

test("RPOs, zone reads and shovels start from what the snap settles", () => {
  const R = M.read;
  for (const [concept, fam, runs] of [["rpo", "rpo", false], ["zoneRead", "option", true], ["shovel", "shovel", false]]) {
    const { s, held, again } = started(concept), X = s.mesh, back = s.byId[X.rb];
    assert.equal(R.optionOf(s), fam);
    assert.equal(R.runsOff(s), runs);
    assert.equal(R.runsOff({ ...s, mesh: null }), runs);
    // The back keeps his own steps toward the mesh, in a cold replay too.
    assert.ok(held[back.id] > X.go + 0.15 && held[back.id] < X.reach, `${fam}: back held to ${held[back.id]}`);
    assert.equal(again.layer, "stance");
    assert.equal(R.downhillAt({ ...s, mesh: { ...X, t: 0.2 } }, back, 0, 0), X.at, "an early read leaves the plan");
    assert.equal(R.stepOf(s, s.offense.find((p) => p.pos === "OL").id, false), runs ? "zone" : "");
    if (runs) assert.equal(R.runSide(s), Math.sign(s.rpoRun.side));
    const own = s.offense.filter((p) => R.optionPart(s, p));
    assert.ok(own.length > 0, fam);
    for (const p of own) {
      const go = R.startOf(p, s);
      assert.ok(go >= 0 && held[p.id] > go + 0.1, `${fam} ${p.route.key}: held to ${held[p.id]} from ${go}`);
      assert.equal(R.routes(s, p), false);
    }
    assert.equal(R.optionOf({ ...s, physics: 1 }), "");
  }
});

test("a back selling a fake starts as for a handoff, whether he blocks or runs on", () => {
  const R = M.read;
  for (const [concept, formation, then] of [["yankee", "iPro", "block"], ["paBoot", "gunDoubles", "block"], ["overWheel", "aceTwins", "route"]]) {
    const { s, held, again } = started(concept, formation, 27), F = s.playAction, back = s.byId[F.rb];
    assert.equal(F.then, then);
    assert.ok(R.fakes(s, back) && !R.fakes(s, s.qb));
    assert.equal(R.meshGo(s), F.go);
    assert.equal(R.downhillAt(s, back, 0, 0), F.t);
    if (then === "route") assert.equal(R.startOf(back, s), F.go);
    // He waits for `go` and is free before the mesh.
    assert.ok(held[back.id] > F.go && held[back.id] < F.t - 0.2, `${concept}: back held to ${held[back.id]}`);
    assert.equal(again.layer, "stance");
    const early = { ...s, playAction: { ...F, off: 0.4 } };
    assert.equal(R.leftFake(early, 0.3), -1);
    assert.equal(R.leftFake(early, 0.5), 0.4);
    assert.equal(R.fakes({ ...s, playAction: { ...F, go: null } }, back), false);
  }
});
