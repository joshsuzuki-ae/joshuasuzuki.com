"use strict";

// Lighter animation (qb/gfx/weight/anim.js, qb/gfx/anim/pace.js,
// qb/gfx/anim/idle.js, qb/gfx/weight/anim-bones.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };

const M = {};
let env, data, day, P;
test.before(async () => {
  const files = {
    core: "gfx/anim/core.js", cap: "js/gameday/captured.js", themes: "js/render/teams.js", lib: "gfx/anim/locomotion/library.js",
    plays: "../scripts/gfx-preview/plays.js", skel: "gfx/anim/skeleton.js", pack: "gfx/players/pack.js", squad: "gfx/players/squad.js",
    shared: "gfx/render/shared.js", weight: "js/gameday/weight.js", anim: "gfx/weight/anim.js", idle: "gfx/anim/idle.js",
    tape: "gfx/anim/pairs/tape.js", hypot: "js/gameday/hypot.js", view: "fp/js/view.js",
  };
  await Promise.all(Object.entries(files).map(async ([k, f]) => (M[k] = await load(f))));
  data = M.squad.modelsOf(await M.pack.unpack(bytes("gfx/players/assets/players.bin"), { images: false }));
  const builds = M.core.describeBuilds(data.models, M.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin")));
  const theme = M.themes.resolveTheme({ playbook: "reid", seedKey: "weight", kickoff: "day", weather: { kind: "clear" } });
  env = { clips: M.cap.parseClips(bytes("js/gameday/assets/mocap.bin")), theme, builds };
  P = M.plays.PLAYS.find((p) => p.id === "pass");
  day = JSON.parse(fs.readFileSync(path.join(__dirname, `fixtures/first-snaps/${P.date}.json`), "utf8"));
});

// One play seen from the quarterback's eyes. `lean` null leaves the core
// as QB1 has it.
function show(lean, pre = 1.6) {
  const core = M.core.createCore(env), play = M.plays.createPlay(day, { ...P, pre }), s = play.state;
  const weight = M.weight.createWeight(!!lean);
  const stop = lean === null ? () => {} : M.anim.attach({ core }, weight);
  let now = 1, cut = true;
  const v = {
    core, play, s, weight, stop, d: null,
    frame(dt, more) {
      now += dt;
      core.look({ x: s.qb.x, y: s.qb.y, z: 1.9, fwd: [0, 1, 0], fov: 70, aspect: 1.6 });
      v.d = core.update({ state: s, theme: env.theme, now, lead: 0, scale: 1, cut, eyes: s.qb.id, ...more });
      cut = false;
      return v.d;
    },
    run(sec, fps = 60, each) {
      const k = Math.round(60 / fps);
      for (let i = 0; i < Math.round(sec * fps); i++) {
        for (let j = 0; j < k; j++) play.tick();
        v.frame(k / 60);
        if (each) each(v.d, i);
      }
      return v.d;
    },
    count: (k) => core.pace.counts[k],
  };
  return v;
}
const sane = (v) => {
  assert.deepEqual(v.core.layerErrors.map((e) => String(e.err && e.err.stack)), []);
  for (const m of v.d.men) assert.ok(m.fk.gp.every(Number.isFinite), `${m.id} has a bad pose`);
};
const JOINTS = [1, 6, 10, 14, 20, 24];
const joints = (m) => JOINTS.map((b) => M.skel.toWorld(m.frame, M.skel.P(m.fk, b)));
const apart = (a, b) => Math.max(...a.map((p, i) => Math.hypot(p[0] - b[i][0], p[1] - b[i][1], p[2] - b[i][2])));
const idling = (m) => !!(m.pace && M.idle.idling(m.pace.idle));

test("QB1 gets no pace and taking it away leaves the core as it was", () => {
  const core = M.core.createCore(env);
  M.anim.attach({ core }, M.weight.FULL)();
  assert.equal(core.pace, null);
  assert.deepEqual(M.anim.hooks({ weight: M.weight.FULL }), {});
  const w = M.weight.createWeight(true), h = M.anim.hooks({ weight: w }), b = { players: { core } };
  h.part("players", b);
  assert.equal(core.pace.lean, true);
  w.set(false);
  assert.equal(core.pace.lean, false);
  h.freeing(b);
  assert.equal(core.pace, null);
});

test("with the full picture every pose is the same as without a pace", () => {
  const a = show(null, 0.8), b = show(false, 0.8);
  a.frame(0); b.frame(0);
  for (let i = 0; i < 150; i++) {
    const x = a.run(1 / 60), y = b.run(1 / 60);
    if (i % 5) continue;
    for (let j = 0; j < x.men.length; j++) {
      assert.deepEqual(Array.from(y.men[j].fk.gp), Array.from(x.men[j].fk.gp), `${x.men[j].id} at frame ${i}`);
      assert.deepEqual(y.info.get(y.men[j].id).hands, x.info.get(x.men[j].id).hands);
    }
  }
  assert.ok(b.count("veil") > 0);
  assert.equal(b.count("rest") + b.count("idle") + b.count("kept"), 0);
  sane(b);
});

for (const fps of [60, 30, 20]) {
  test(`players set at the line are posed less often and hand back at the snap, ${fps} fps`, () => {
    const a = show(null), b = show(true);
    a.frame(0); b.frame(0);
    let worst = 0, most = 0, moved = 0;
    const last = new Map();
    for (let i = 0; i < 1.4 * fps; i++) {
      const x = a.run(1 / fps, fps), y = b.run(1 / fps, fps);
      for (let j = 0; j < y.men.length; j++) {
        const m = y.men[j];
        if (m.it.p === b.s.qb) assert.ok(!idling(m), "the quarterback keeps every frame");
        if (!idling(m)) continue;
        const J = joints(m), was = last.get(m.id);
        worst = Math.max(worst, apart(J, joints(x.men[j])));
        if (was) { const d = apart(J, was); most = Math.max(most, d); if (d > 0 && m.pace.mode) moved++; }
        last.set(m.id, J);
        assert.ok(Math.abs(m.dt - 1 / fps) < 1e-6);
      }
    }
    assert.ok(b.count("idle") > (fps < 30 ? 0.15 : 0.3) * 22 * 1.4 * fps, `${b.count("idle")} poses spared`);
    assert.ok(moved > 0, "drawn gliding between poses");
    assert.ok(worst < 0.03, `off by ${worst}`);
    assert.ok(most < 0.01, `stepped ${most}`);
    while (b.s.phase === "presnap") b.run(1 / fps, fps);
    assert.ok(!b.d.men.some(idling), "nobody idles after the snap");
    b.run(0.3, fps);
    assert.ok(!b.d.men.some((m) => M.idle.easing(m.pace.idle)));
    sane(b);
  });
}

test("the huddle idles through a change of frame rate and lets go when it breaks", () => {
  const b = show(true), s = b.s;
  const home = s.offense.map((p) => ({ p, h: M.view.huddleSpot(s, p), x: p.x, y: p.y, f: p.facing }));
  const put = (k) => {
    for (const { p, h, x, y, f } of home) {
      const u = Math.min(1, k / 0.72), e = u * u * (3 - 2 * u), a = Math.atan2(y - h.y, x - h.x);
      const sp = u > 0 && u < 1 ? (Math.hypot(x - h.x, y - h.y) / 1.15) * 9 * u * (1 - u) : 0;
      Object.assign(p, { x: h.x + (x - h.x) * e, y: h.y + (y - h.y) * e, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, facing: sp > 0 ? a : u <= 0 ? h.facing : f });
    }
  };
  s.atLine = false; put(0);
  const step = (dt) => b.frame(dt, { huddle: true });
  step(0);
  const last = new Map();
  let most = 0;
  let slow = 0;
  for (let i = 0; i < 140; i++) {
    if (i === 100) slow = b.count("idle");
    const d = step(i < 50 ? 1 / 60 : i < 100 ? 1 / 30 : i % 3 ? 0.05 : 0.062);
    for (const m of d.men) {
      const J = joints(m), was = last.get(m.id);
      if (was && was.on && idling(m)) most = Math.max(most, apart(J, was.J));
      last.set(m.id, { J, on: idling(m) });
    }
  }
  assert.ok(slow > 400, `${slow} poses spared`);
  assert.ok(b.count("idle") - slow > 100, `${b.count("idle") - slow} poses spared at 20 fps`);
  assert.ok(most < 0.06, `stepped ${most}`);
  sane(b);
  // A held frame keeps what is drawn.
  const m = b.d.men.find(idling), held = Array.from(m.fk.gp);
  step(0);
  assert.deepEqual(Array.from(m.fk.gp), held);
  put(1 / 48);
  step(1 / 30);
  assert.ok(!b.d.men.some(idling));
  for (let i = 2; i < 20; i++) { put(i / 48); step(1 / 30); }
  sane(b);
});

test("frames of 50 to 70 ms before the snap keep idling and keep soften's memory", () => {
  const b = show(true, 6);
  b.frame(0);
  b.run(1, 30);
  const lens = [0.05, 0.067, 0.05, 0.058, 0.07, 0.05, 0.045, 0.066];
  let n = 0, spared = 0;
  for (let i = 0; i < 60; i++) {
    const was = b.count("idle"), veiled = b.count("veil");
    for (let j = 0; j < 3; j++) b.play.tick();
    b.frame(lens[i % lens.length]);
    if (i < 10) continue;
    n += b.d.men.length; spared += b.count("idle") - was;
    assert.ok(b.count("veil") > veiled, "the bridge under a stance is still left out");
    for (const m of b.d.men) if (m.pace.veiled) assert.ok(m.soft.seen >= 2 || m.pace.nKept >= 2, `${m.id} forgot`);
  }
  assert.ok(spared > 0.2 * n, `${spared} of ${n} poses spared`);
  for (const m of b.d.men) if (!m.intent.eyes && !m.pace.veiled) assert.ok(m.soft.seen >= 2, `${m.id} forgot`);
  while (b.s.phase === "presnap") { for (let j = 0; j < 4; j++) b.play.tick(); b.frame(4 / 60); }
  assert.ok(!b.d.men.some(idling));
  for (const m of b.d.men) if (!m.intent.eyes) assert.ok(m.soft.seen >= 2, `${m.id} forgot at the snap`);
  b.run(0.3);
  sane(b);
});

test("switching to the full picture hands idle players back", () => {
  const b = show(true, 3);
  b.frame(0);
  b.run(1.2);
  const m = b.d.men.find(idling);
  assert.ok(m);
  b.weight.set(false);
  b.run(0.3);
  assert.ok(!b.d.men.some((o) => M.idle.easing(o.pace.idle)));
  const n = b.count("idle");
  b.run(0.2);
  assert.equal(b.count("idle"), n);
  b.weight.set(true);
  b.run(0.8);
  assert.ok(idling(m));
  const own = Array.from(m.pace.idle.own.q);
  b.stop();
  assert.deepEqual(Array.from(m.pose.q), own);
  assert.equal(m.pace, null);
});

test("distant runners are thinned in live play and near ones are not", () => {
  const b = show(true, 0.1);
  b.frame(0);
  while (b.s.phase === "presnap") b.run(1 / 60);
  let between = 0;
  b.run(1.5, 60, (d) => {
    for (const m of d.men) {
      if (m.pace.idle && m.pace.idle.shown && !M.idle.easing(m.pace.idle)) between++;
      if (m.pace.mode !== 1) continue;
      assert.ok(Math.hypot(m.frame.x - b.s.qb.x, m.frame.y - b.s.qb.y) > 5, `${m.id} thinned close by`);
      assert.notEqual(m.it.p, b.s.qb);
    }
  });
  assert.ok(b.count("rest") > 0);
  assert.ok(between > b.count("rest") / 2, "limbs are drawn part way between poses");
  const n = b.count("rest");
  b.run(0.5, 30);
  assert.equal(b.count("rest"), n, "30 fps poses everyone in live play");
  sane(b);
});

test("on a 90 Hz screen a thinned runner skips one frame at most", () => {
  const b = show(true, 0.1);
  b.frame(0);
  while (b.s.phase === "presnap") b.run(1 / 60);
  let was = new Set();
  for (let i = 0; i < 135; i++) {
    b.play.tick();
    const men = b.frame(1 / 90).men, tick = Math.max(...men.map((m) => m.tick));
    const now = new Set(men.filter((m) => m.tick === tick && m.pace.mode === 1));
    for (const m of now) assert.ok(!was.has(m), `${m.id} skipped two frames`);
    was = now;
  }
  assert.ok(b.count("rest") > 0);
  sane(b);
});

test("kept bones match what three.js works out", () => {
  const { THREE } = M.shared;
  const squad = M.squad.createPackedSquad({ light: { look: {}, U: {}, shade: (m) => m, std: (p) => new THREE.MeshStandardMaterial(p) }, theme: env.theme, data });
  const scene = new THREE.Group();
  scene.add(squad.group);
  const b = show(null, 0.1);
  b.frame(0);
  const d = b.run(0.5);
  for (const it of d.list) it.tall = 400;
  squad.update(d.men);
  scene.updateMatrixWorld();
  const me = [...squad.men.values()].find((o) => o.root.visible);
  assert.ok(me.kept);
  const check = () => {
    const kept = me.bones.map((o) => o.matrixWorld.elements.slice());
    THREE.Object3D.prototype.updateMatrixWorld.call(me.root, true);
    me.bones.forEach((o, i) => assert.deepEqual(kept[i], o.matrixWorld.elements));
  };
  check();
  scene.position.set(3, 1, 0);
  scene.updateMatrixWorld();
  check();
  const bone = me.bones[5];
  bone.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.4);
  assert.ok(Math.abs(bone.rotation.y - 0.4) < 1e-9);
  scene.updateMatrixWorld();
  check();
  me.skeleton.update();
  const skin = Array.from(me.skeleton.boneMatrices);
  THREE.Skeleton.prototype.update.call(me.skeleton);
  assert.deepEqual(Array.from(me.skeleton.boneMatrices), skin);
});

test("recorded contact poses come back as they went in", () => {
  const T = M.tape.createTape(), rot = new Float32Array(112);
  for (let i = 0; i < 28; i++) {
    const a = i ? i * 0.1 : 0, l = Math.hypot(1, 2, 3);
    rot.set([(Math.sin(a) * 1) / l, (Math.sin(a) * 2) / l, (Math.sin(a) * 3) / l, Math.cos(a)], i * 4);
  }
  const L = { rot, pelvis: [0.1, 1, 0.2], socket: [0, 0.1, 0.05], x: 20.5, y: 60.25, yaw: 1.25 };
  const id = T.put(L, 0.75);
  assert.equal(T.put(L, 0.75, id), id);
  const D = { rot: new Float32Array(112), pelvis: [0, 0, 0], socket: [0, 0, 0] }, at = [0, 0, 0];
  assert.equal(T.get(id, D, at), 1.25);
  assert.deepEqual(at, [20.5, 60.25, 0]);
  assert.equal(T.weight(id), 0.75);
  for (let i = 0; i < 112; i++) assert.ok(Math.abs(D.rot[i] - rot[i]) < 5e-5);
  assert.ok(Math.abs(D.pelvis[0] - 0.1) < 1e-6);
  T.clear();
  assert.equal(T.bytes, 0);
});

test("the quick hypot agrees with Math.hypot", () => {
  const { hypot2, hypot3, hypot4 } = M.hypot;
  for (const [a, b, c, d] of [[3, 4, 12, 1], [-0.3, 1e-7, 2.5, -8], [0, 0, 0, 0], [1e200, 3e200, 1, 2]]) {
    assert.equal(hypot2(a, b), Math.hypot(a, b));
    assert.equal(hypot3(a, b, c), Math.hypot(a, b, c));
    assert.equal(hypot4(a, b, c, d), Math.hypot(a, b, c, d));
  }
});
