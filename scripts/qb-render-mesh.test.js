"use strict";

// Room between the helmet camera and the running back through a shotgun
// exchange and on a running back screen (qb/gfx/anim/mesh/).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const DT = 1 / 60;
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

let M, E, make;
test.before(async () => {
  const files = { core: "gfx/anim/core.js", cap: "js/gameday/captured.js", gltf: "gfx/anim/gltf.js", themes: "js/render/teams.js",
    lib: "gfx/anim/locomotion/library.js", engine: "js/sim/engine.js", knobs: "js/sim/knobs.js", film: "js/sim/run-film.js",
    options: "fp/js/options.js", room: "gfx/anim/mesh/room.js", by: "gfx/anim/mesh/bystanders.js", keep: "fp/js/camera/mesh-keep.js", sk: "gfx/anim/skeleton.js", home: "gfx/anim/mesh/home.js", mate: "gfx/anim/pairs/fight/rep/mate.js" };
  M = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([k, f]) => [k, await load(f)])));
  E = M.engine;
  const builds = M.core.describeBuilds({ receiver: await M.gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) }, M.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin")));
  const theme = M.themes.resolveTheme({ playbook: "reid", seedKey: "mesh", kickoff: "day", weather: { kind: "clear" } });
  const clips = M.cap.parseClips(bytes("js/gameday/assets/mocap.bin"));
  make = () => ({ core: M.core.createCore({ clips, theme, builds, layers: ["loco", "carry", "handoff", "meshBack", "eyes"] }), theme });
});

function snap(concept, formation, more = {}) {
  const s = E.createSnap({ seed: 7, knobs: M.knobs.KNOBS, auto: false, ballX: 26.67, dir: 1, formation, concept, kill: "stick", coverage: "cover3", los: 40, down: 1, togo: 10, ...M.options.SNAP_OPTIONS, playerEyes: true, ...more });
  E.command(s, { type: "set" });
  for (let i = 0; i < 900 && s.phase === "presnap"; i++) { E.command(s, { type: "hut" }); E.step(s); }
  assert.equal(s.phase, "live");
  return s;
}

// Watches the back from the quarterback's eyes until `until`.
function watch(s, until, { fps = 60, act = null, each = null, mates = false } = {}) {
  const { core, theme } = make(), dt = 1 / fps, rb = s.byRole.rb;
  const hide = new Set([...s.offense, ...s.defense].filter((p) => p !== s.qb && p !== rb && !(mates && p.side === rb.side)).map((p) => p.id));
  const o = { near: 9, sim: 9, step: 0, held: 0, posed: false };
  let now = 1, acc = 0, film = null, last = null, given = -1;
  const draw = (cut = false) => {
    core.look({ x: s.qb.x, y: s.qb.y + 0.15, z: 1.76, fwd: [0, 1, -0.07], fov: 66, aspect: 16 / 9 });
    return core.update({ state: s, theme, now, lead: 0, cut, hide, eyes: s.qb.id, eyesUp: 0, steadyEye: true });
  };
  for (let i = 0; i < 1000 && s.t < until && s.phase !== "dead"; i++) {
    now += dt; acc += dt;
    while (acc > DT - 1e-9) {
      acc -= DT;
      if (act && s.t >= 0.1) { assert.ok(E.command(s, { type: act })); act = null; }
      if (film) film.step(DT); else E.step(s);
      if (!film && s.run) { s.runAwaitingFilm = false; film = M.film.createRunFilm(s); }
    }
    const d = draw(i === 0);
    assert.equal(core.layerErrors.length, 0, core.layerErrors[0] && String(core.layerErrors[0].err.stack));
    const b = d.men.find((m) => m.id === rb.id), I = d.info.get(rb.id);
    const off = [b.it.x - rb.x, b.it.y - rb.y];
    o.sim = Math.min(o.sim, Math.hypot(rb.x - s.qb.x, rb.y - s.qb.y - 0.15));
    o.near = Math.min(o.near, Math.hypot(b.it.x - s.qb.x, b.it.y - s.qb.y - 0.15));
    if (last) o.step = Math.max(o.step, Math.hypot(off[0] - last[0], off[1] - last[1]) / dt);
    last = off;
    if (b.layer === "handoff") o.posed = true;
    if (s.carrier === rb.id && given < 0) given = s.t;
    if (given >= 0 && s.t > given + 0.15 && I.ballPose) o.held = Math.max(o.held, Math.min(dist(I.ball, I.hands[0]), dist(I.ball, I.hands[1])));
    if (each) each({ b, d, draw });
  }
  o.given = given;
  return o;
}

test("a back is moved only as far as clears the camera", () => {
  const { clearBy, layRoom, MESH_ROOM } = M.room;
  assert.equal(clearBy(0, 2, 0, 1, 1.3), 0);
  assert.ok(Math.abs(clearBy(0, 0.6, 0, 1, 1.3) - 0.7) < 1e-9);
  const L = layRoom({ style: "cross", dx: 0.9, dy: 0.44, mx: 0.25, my: 0.8, v: 4, from: -1 });
  assert.ok(L.ny > 0.8 && L.far > 0.3 && L.far <= MESH_ROOM.most);
  assert.equal(layRoom({ style: "cross", dx: 1, dy: 0, mx: 0, my: 2.5, v: 4, from: -1 }).far, 0);
});

test("through a shotgun handoff the back keeps his room, runs on smoothly and holds the ball", () => {
  for (const [concept, act, fps] of [["rpoStick", "give", 60], ["zoneRun", null, 30]]) {
    const s = snap(concept, "gunTrips", act ? {} : { runType: "insideZone" });
    assert.ok(M.room.gunExchange(s));
    const o = watch(s, s.drop.mesh + 0.8, { act, fps });
    assert.ok(o.given > 0, `${concept}: handed off`);
    assert.ok(o.near > Math.min(1.1, o.sim + 0.3), `${concept}: ${o.sim} -> ${o.near}`);
    assert.ok(o.step < 5, `${concept}: moved off at ${o.step} yd/s`);
    assert.ok(o.posed, `${concept}: makes a pocket`);
    assert.ok(o.held > 0 && o.held < 0.25, `${concept}: ball ${o.held} from his hand`);
  }
});

test("the back takes the ball out of the quarterback's hands with his hips along his path", () => {
  const s = snap("rpoStick", "gunTrips");
  let was = null, gap = null, off = null, step = 0, prev = null;
  watch(s, s.drop.mesh + 0.3, { act: "give", each({ b, d }) {
    const I = d.info.get(b.id);
    if (s.carrier !== b.id) { was = d.info.get(s.qb.id).ball.slice(); return; }
    if (gap === null) {
      gap = dist(was, I.ball);
      assert.ok(b.meet && b.meet.held, "taken hand to hand");
      const at = (n) => M.sk.toWorld(b.frame, M.sk.P(b.fk, M.sk.B[n])), l = at("thigh_l"), r = at("thigh_r");
      const turn = Math.atan2(r[0] - l[0], l[1] - r[1]) - Math.atan2(b.intent.vy, b.intent.vx);
      off = Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn)));
    }
    if (prev) step = Math.max(step, dist(prev, I.ball));
    prev = I.ball.slice();
  } });
  assert.ok(gap < 0.15, `ball jumps ${gap}`);
  assert.ok(off < 0.6, `hips ${off} off his path`);
  assert.ok(step < 0.25, `ball moves ${step} in a frame`);
});

test("after an RPO exchange the back is home before he reaches his linemen", () => {
  const { timeToBody, shareClear } = M.home;
  const qb = { id: "q" }, it = { p: { id: "b", vx: 0, vy: 5 }, x: 0, y: 0 }, mate = { p: { id: "g", vx: 0, vy: 0 }, x: 0, y: 3 };
  assert.ok(Math.abs(timeToBody([it, mate], it, qb, 0, 0.5, 1, 1.2) - 0.3) < 1e-9);
  assert.equal(timeToBody([it, { ...mate, x: 4 }], it, qb, 0, 0.5, 1, 1.2), 1.2);
  assert.ok(Math.abs(shareClear(0, 0.6, 0, 1, 1.2) - 0.6) < 1e-9);
  for (const act of ["give", "pull"]) {
    const s = snap("rpoSlants", "gunTrips"), rb = s.byRole.rb;
    let most = 0, late = 9;
    const o = watch(s, s.drop.mesh + 0.8, { act, mates: true, each({ b }) {
      const off = Math.hypot(b.it.x - rb.x, b.it.y - rb.y);
      most = Math.max(most, off);
      // Later the usual spacing between bodies may nudge him again.
      if (s.t > s.drop.mesh + 0.3) late = Math.min(late, off);
    } });
    assert.ok(most > 0.2, `${act}: moved ${most}`);
    assert.ok(late < 0.1, `${act}: still ${late} off his path`);
    assert.ok(o.step < 5, `${act}: moved at ${o.step} yd/s`);
  }
});

test("a held frame stays still", () => {
  const s = snap("rpoStick", "gunTrips");
  let checked = false;
  watch(s, s.drop.mesh, { act: "give", each({ b, draw }) {
    if (checked || s.t < s.drop.mesh - 0.1) return;
    checked = true;
    const was = Array.from(b.fk.gp), x = b.frame.x;
    const again = draw().men.find((m) => m.id === b.id);
    assert.deepEqual(Array.from(again.fk.gp), was);
    assert.equal(again.frame.x, x);
  } });
  assert.ok(checked);
});

test("outside views, replays and under-center handoffs are left alone", () => {
  const s = snap("rpoStick", "gunTrips"), f = { eyes: s.qb.id, steadyEye: true };
  assert.ok(M.room.liveEyes(f, s));
  assert.ok(!M.room.liveEyes({ steadyEye: true }, s));
  assert.ok(!M.room.liveEyes({ ...f, replay: true }, s));
  assert.ok(!M.room.liveEyes({ ...f, tape: {} }, s));
  assert.ok(!M.room.gunExchange(snap("zoneRun", "iPro", { runType: "insideZone" })));
});

test("on a screen from under center the back goes round the camera", () => {
  const s = snap("rbScreen", "ucDoubles");
  assert.equal(M.room.screenBack(s), s.byRole.rb);
  const o = watch(s, 1.6);
  assert.ok(o.near > Math.min(1.05, o.sim + 0.4), `${o.sim} -> ${o.near}`);
  assert.ok(o.step < 5.5, `moved off at ${o.step} yd/s`);
});

test("nobody is hidden in one frame in live play on the default renderer", () => {
  const { hidesNearLens } = M.keep;
  assert.equal(hidesNearLens({ isNew: true }, false, false), false);
  assert.equal(hidesNearLens({ isNew: false }, false, false), true);
  assert.equal(hidesNearLens({ isNew: true }, true, false), true);
  // A lineman half a yard off the camera once the ball is thrown is eased aside.
  const qb = { id: "q" }, s = { qb, offense: [qb], phase: "air", carrier: null, throwInfo: { targetId: "x" } };
  const gp = new Float32Array(84); gp[13] = 1.3; gp[19] = 1.7;
  const man = { id: "c", frame: { x: 0.3, y: 0.4, face: 0, k: 1 }, fk: { gp }, intent: { vx: 0, vy: 0, down: false } };
  const view = { state: s, frame: { eyes: "q", steadyEye: true }, dt: DT, scale: 1 }, clear = M.by.createBystanders();
  let was = 0;
  for (let i = 0; i < 60; i++) {
    const got = clear([man], "q", [0, 0, 1.75], false, view, null), now = got ? Math.hypot(...got.get("c")) : 0;
    assert.ok(now - was <= M.by.BYSTANDER.out * DT + 1e-6);
    was = now;
  }
  assert.ok(was > 0.4, `eased ${was}`);
});

test("a close man in the line of sight steps to one side with his partner and keeps that side", () => {
  const qb = { id: "q" }, T = { id: "x", x: 0, y: 10, vx: 0, vy: 0 };
  const s = { qb, offense: [qb], byId: { x: T }, phase: "air", carrier: null, throwInfo: { targetId: "x" }, ball: { target: { x: 0, y: 10 } } };
  const man = (id, x, y, partner = null) => {
    const gp = new Float32Array(84); gp[13] = 1.3; gp[19] = 1.7;
    return { id, frame: { x, y, face: 0, k: 1 }, fk: { gp }, intent: { vx: 0, vy: 0, down: false }, owned: partner ? 1 : 0, mix: 1, took: partner ? { partner } : null };
  };
  const view = { state: s, frame: { eyes: "q", steadyEye: true }, dt: DT, scale: 1 }, clear = M.by.createBystanders();
  const a = man("a", 0.1, 0.9, "b"), b = man("b", 0.2, 1.5, "a"), c = man("c", 0.3, 1.9), far = man("f", 0, 4), men = [a, b, c, far];
  s.byId.b = { id: "b" };
  Object.assign(M.mate.mateOf(s.byId.b), { id: "c", P: {}, w: 1 });
  let was = [0, 0], got;
  for (let i = 0; i < 60; i++) {
    got = clear(men, "q", [0, 0, 1.75], false, view, null);
    const now = got.get("a");
    assert.ok(Math.hypot(now[0] - was[0], now[1] - was[1]) <= M.by.ASIDE.out * DT * 1.1);
    was = now.slice();
  }
  const side = Math.sign(a.frame.x + was[0]);
  assert.ok((a.frame.x + was[0]) * side > 0.6, `aside ${was}`);
  assert.ok(Math.hypot(...was) <= M.by.ASIDE.total + 0.05);
  assert.ok(Math.hypot(got.get("b")[0] - was[0], got.get("b")[1] - was[1]) < 0.05, "partner goes along");
  assert.ok(Math.hypot(got.get("c")[0] - was[0], got.get("c")[1] - was[1]) < 0.05, "second blocker goes along");
  assert.ok(!got.has("f"), "a man further off stays");
  // Drifted across the line, he still goes the same way.
  a.frame.x = b.frame.x = c.frame.x = -0.2 * side;
  for (let i = 0; i < 40; i++) got = clear(men, "q", [0, 0, 1.75], false, view, null);
  assert.ok(got.get("a")[0] * side > 0.5, `kept side ${got.get("a")}`);
});
