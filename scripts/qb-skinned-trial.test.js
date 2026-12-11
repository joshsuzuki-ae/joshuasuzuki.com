"use strict";

// The skinned-player trial (off by default): the packed character and the
// packed motion clips are what the loaders expect, and players moved by the
// recorded motion stay whole through a play.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const root = path.join(__dirname, "..", "qb");
const js = (file) => import(pathToFileURL(path.join(root, "js", file)).href);
const bytes = (file) => {
  const b = fs.readFileSync(path.join(root, "dev", "skinned", file));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
};
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

async function load() {
  const [skinned, captured, rig, motion, engine, knobs, three] = await Promise.all(
    ["gameday/skinned.js", "gameday/captured.js", "gameday/rig.js", "gameday/motion.js", "sim/engine.js", "sim/knobs.js", "gameday/vendor/three.module.min.js"].map(js)
  );
  return { skinned, captured, rig, motion, engine, knobs, three };
}

const snapSetup = (m) => ({ seed: 42, knobs: m.knobs.KNOBS, los: 30, ballX: 160 / 6, dir: 1, down: 1, togo: 10, formation: "gunTrips", concept: "stick", kill: "verts", coverage: "cover3" });

// Plays a snap; every tick, every player's pose and his joints from the
// recorded motion go to `visit`.
function play(m, lib, visit) {
  const state = m.engine.createSnap(snapSetup(m));
  const motion = m.motion.createMotion();
  const captured = m.captured.createCaptured(lib);
  let now = 0;
  const each = (ctx) => {
    for (const p of [...state.offense, ...state.defense]) {
      const pose = motion.pose(p, ctx, now);
      const it = { p, pose, x: p.x, y: p.y };
      visit(p, pose, captured.joints(it, ctx, now, 1), state);
    }
    now += 1 / 60;
  };
  for (let i = 0; i < 20; i++) each({ state, snap: i === 0 });
  m.engine.command(state, { type: "snap" });
  let thrown = false;
  for (let i = 0; i < 900 && state.phase !== "dead"; i++) {
    if (!thrown && state.phase === "live" && state.t >= 1.5) thrown = m.engine.command(state, { type: "throw", id: state.reads[0].id, throwType: "bullet" }) || true;
    m.engine.step(state);
    each({ state, snap: false });
  }
  for (let i = 0; i < 30; i++) each({ state, fallers: new Set(state.carrier ? [state.carrier] : []), deadFor: i / 60, snap: false });
  return state;
}

test("the packed character: counts, weights and corners are sound, and the number plates sit on him", async () => {
  const m = await load();
  const model = m.skinned.parseModel(bytes("player.bin"));
  const H = model.head;
  assert.ok(H.verts > 4000 && H.verts < 65536 && H.tris > 6000);
  assert.equal(model.pos.length, H.verts * 3);
  assert.equal(model.index.length, H.tris * 3);
  for (const name of ["pelvis", "spine_03", "Head", "upperarm_l", "lowerarm_r", "hand_l", "thigh_r", "calf_l", "foot_r", "ball_l", "middle_01_r"]) assert.ok(H.bones.some((b) => b.name === name), `no bone named ${name}`);
  for (let v = 0; v < H.verts; v++) {
    assert.equal(model.sw[v * 4] + model.sw[v * 4 + 1] + model.sw[v * 4 + 2] + model.sw[v * 4 + 3], 255, `weights of vertex ${v}`);
    for (let k = 0; k < 4; k++) assert.ok(model.sj[v * 4 + k] < H.bones.length);
    assert.ok(model.zone[v] < H.zones.length);
  }
  for (const i of model.index) assert.ok(i < H.verts);
  // He stands on the turf, about a player's height, facing +x.
  assert.ok(Math.abs(H.min[2]) < 0.03 && H.max[2] > 1.8 && H.max[2] < 2.1);
  // Every corner of a triangle wears one part of the uniform or its
  // neighbor: a hem is an edge, not a smear across a triangle.
  const zones = new Set();
  for (let t = 0; t < model.index.length; t += 3) zones.add([model.zone[model.index[t]], model.zone[model.index[t + 1]], model.zone[model.index[t + 2]]].sort().join(""));
  const [pants, sock, jersey] = ["pants", "sock", "jersey"].map((z) => H.zones.indexOf(z));
  for (const mixed of [[pants, jersey], [pants, sock]]) for (const key of zones) assert.ok(!(key.includes(String(mixed[0])) && key.includes(String(mixed[1]))), `a triangle spans zones ${key}`);
  // The plates: the chest's is on his front and the back's on his back
  // (a point stored outside the file's box would land on the far side).
  const n = H.plate.u * H.plate.v;
  assert.equal(model.plate.pos.length, n * 2 * 3);
  for (let i = 0; i < n; i++) {
    assert.ok(model.plate.pos[i * 3] > 0.05, `chest plate point ${i} at x ${model.plate.pos[i * 3].toFixed(3)}`);
    assert.ok(model.plate.pos[(n + i) * 3] < -0.03, `back plate point ${i} at x ${model.plate.pos[(n + i) * 3].toFixed(3)}`);
  }
});

test("the packed motion: every clip is there and the strides close into loops", async () => {
  const m = await load();
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  for (const name of ["run", "jog", "back", "side", "sideOther", "idle", "throw", "catch"]) assert.ok(lib.clips[name], `no clip named ${name}`);
  assert.ok(lib.clips.run.speed > lib.clips.jog.speed && lib.clips.jog.speed > lib.clips.back.speed);
  assert.ok(lib.clips.throw.mark > 0 && lib.clips.throw.mark < lib.clips.throw.seconds);
  const a = new Float32Array(66);
  const b = new Float32Array(66);
  const gap = (name, t0, t1) => {
    lib.sample(name, t0, a);
    lib.sample(name, t1, b);
    let worst = 0;
    for (let i = 0; i < 66; i++) worst = Math.max(worst, Math.abs(a[i] - b[i]));
    return worst;
  };
  for (const name of ["run", "jog", "back", "side", "idle"]) {
    const c = lib.clips[name];
    // Across the seam a point moves no more than it does anywhere else.
    let usual = 0;
    for (let f = 0; f < c.frames - 1; f++) usual = Math.max(usual, gap(name, f / 30, (f + 1) / 30));
    assert.ok(gap(name, (c.frames - 1) / 30, c.frames / 30) <= usual * 1.5 + 0.01, `${name} jumps where it repeats`);
  }
});

test("recorded motion: through a whole play every limb keeps its length and nobody sinks into the turf", async () => {
  const m = await load();
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  const { DIM } = m.rig;
  let poses = 0;
  play(m, lib, (p, pose, J) => {
    const k = J.k;
    const where = `${p.id} ${pose.kind}`;
    for (const leg of J.legs) {
      assert.ok(Math.abs(dist(leg.hip, leg.knee) - DIM.thigh * k) < 0.03 * k, `thigh ${where}`);
      assert.ok(Math.abs(dist(leg.knee, leg.ankle) - DIM.shin * k) < 0.03 * k, `shin ${where}`);
      assert.ok(leg.ankle[2] > 0 && leg.toe[2] > 0, `foot above the turf ${where}`);
    }
    for (const arm of J.arms) {
      assert.ok(Math.abs(dist(arm.sh, arm.elbow) - DIM.upperArm * k) < 0.03 * k, `upper arm ${where}`);
      assert.ok(Math.abs(dist(arm.elbow, arm.hand) - DIM.foreArm * k) < 0.03 * k, `forearm ${where}`);
    }
    for (const pt of [J.pelvis, J.chest, J.neck, J.head]) assert.ok(pt.every(Number.isFinite) && pt[2] > 0, `body ${where}`);
    if (Math.abs(pose.fall) < 0.2) assert.ok(J.head[2] > J.pelvis[2], `head over hips ${where}`);
    poses++;
  });
  assert.ok(poses > 22 * 150);
});

test("the skinned player: his bones follow the joints he is given", async () => {
  const m = await load();
  const THREE = m.three;
  const model = m.skinned.parseModel(bytes("player.bin"));
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  const mat = () => new THREE.MeshBasicMaterial();
  const skinned = m.skinned.createSkinned({ model, capacity: 22, shadows: false, materials: { body: mat(), helmet: mat(), stripe: mat(), mask: mat(), number: mat() } });
  const uni = { jersey: "#aa0000", pants: "#ffffff", socks: "#aa0000", helmet: "#aa0000", mask: "#ffffff", stripe: "#ffffff" };
  // The last frame of a play: some standing, some running, one on the ground.
  const last = new Map();
  const state = play(m, lib, (p, pose, J) => last.set(p.id, { p, pose: { ...pose }, J, uni }));
  const list = [...state.offense, ...state.defense].map((p) => last.get(p.id));
  const info = skinned.update(list, 1);
  assert.equal(info.size, 22);
  skinned.group.updateMatrixWorld(true);
  const v = new THREE.Vector3();
  const at = (holder, name) => v.setFromMatrixPosition(holder.getObjectByName(name).matrixWorld).toArray();
  const holders = skinned.group.children.filter((c) => c.getObjectByName && c.getObjectByName("pelvis") && !c.isMesh);
  assert.equal(holders.length, 22);
  list.forEach((it, n) => {
    const J = it.J;
    const who = `${it.p.id} ${it.pose.kind}`;
    const me = info.get(it.p.id);
    for (const pt of [me.head, me.eye, me.chest, me.hands[0], me.hands[1], me.ball]) assert.ok(pt.every(Number.isFinite), `finite ${who}`);
    // Each limb points the way the joints say, and the lower foot is where
    // theirs is.
    for (const [s, side] of [["l", 0], ["r", 1]]) {
      const leg = J.legs[side];
      const want = [leg.knee[0] - leg.hip[0], leg.knee[1] - leg.hip[1], leg.knee[2] - leg.hip[2]];
      const a = at(holders[n], `thigh_${s}`);
      const b = at(holders[n], `calf_${s}`);
      const got = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const cos = (want[0] * got[0] + want[1] * got[1] + want[2] * got[2]) / (Math.hypot(...want) * Math.hypot(...got));
      assert.ok(cos > 0.995, `thigh of ${who} is ${Math.acos(Math.min(1, cos)).toFixed(2)} rad off`);
    }
    const low = Math.min(at(holders[n], "foot_l")[2], at(holders[n], "foot_r")[2]);
    assert.ok(Math.abs(low - Math.min(J.legs[0].ankle[2], J.legs[1].ankle[2])) < 0.02, `feet of ${who}`);
    assert.ok(dist(me.head, J.head) < 0.45 * J.k, `head of ${who}`);
  });
});
