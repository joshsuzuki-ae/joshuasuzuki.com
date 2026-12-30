"use strict";

// Room in front of the helmet camera on a scramble (qb/gfx/camera/tackle-room.js).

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
test.before(async () => {
  const files = {
    room: "gfx/camera/tackle-room.js", core: "gfx/anim/core.js", guard: "gfx/anim/guard.js", sk: "gfx/anim/skeleton.js", gltf: "gfx/anim/gltf.js",
    lib: "gfx/anim/locomotion/library.js", cap: "js/gameday/captured.js", teams: "js/render/teams.js",
    engine: "js/sim/engine.js", knobs: "js/sim/knobs.js", field: "js/sim/field.js",
  };
  await Promise.all(Object.entries(files).map(async ([k, f]) => (M[k] = await load(f))));
});

const play = (o = {}) => ({ phase: "live", qb: { id: "o_QB" }, offense: [], ball: { state: "held" }, qbRunner: true, result: null, ...o });
const viewOf = (s, frame = {}, o = {}) => ({ live: s, frame: { state: s, eyes: "o_QB", steadyEye: true, ...frame }, dt: DT, scale: 1, tape: null, replay: false, ...o });

// A stand-in body facing the lens, its helmet `y` yards ahead of it.
function body(y, x = 0) {
  const at = (dx, dy, z) => [x + dx, y + dy, z];
  return {
    k: 1, pelvis: at(0, 0.3, 1), chest: at(0, 0.1, 1.45), neck: at(0, 0.05, 1.6), head: at(0, 0, 1.75),
    arms: [-1, 1].map((s) => ({ sh: at(0.25 * s, 0.1, 1.45), elbow: at(0.3 * s, 0, 1.2), hand: at(0.3 * s, -0.2, 1.2) })),
    legs: [-1, 1].map((s) => ({ hip: at(0.12 * s, 0.3, 1), knee: at(0.12 * s, 0.2, 0.55), ankle: at(0.12 * s, 0.3, 0.1), toe: at(0.12 * s, 0.1, 0.03) })),
  };
}
const EYE = [0, 0, 1.8], LENS = { x: 0, y: 0, z: 1.8, fwd: [0, 1, 0] };

// Runs a defender in at `speed` and holds him `stop` yards off.
function charge(view, { speed = 12, stop = 0.3, frames = 60, then = null } = {}) {
  const room = M.room.createTackleRoom(), out = [];
  for (let i = 0; i < 20; i++) room.begin(view, "o_QB", EYE, i === 0);
  for (let i = 0; i < frames; i++) {
    const v = then ? then(i, view) : view, y = Math.max(stop, 3 - speed * DT * i), J = body(y);
    const o = room.begin(v, "o_QB", EYE, false) ? room.push("d_MIKE", J, EYE, v, LENS) : null;
    out.push({ y, o: o || [0, 0], seen: Math.hypot(J.head[0], J.head[1], J.head[2] - EYE[2]) });
  }
  return out;
}

test("only the live helmet view of a running quarterback gets room", () => {
  const { running } = M.room, s = play();
  assert.equal(running(viewOf(s)), true);
  assert.equal(running(viewOf(play({ phase: "dead", ball: { state: "dead" }, result: { kind: "scramble", by: "d_MIKE" } }))), true);
  assert.equal(running(viewOf(play({ qbRunner: false }))), false, "while he can aim");
  assert.equal(running(viewOf(play({ qbRunner: false, tucked: 1.2 }))), false, "tucked behind the line he can still throw");
  assert.equal(running(viewOf(play({ phase: "presnap" }))), false);
  assert.equal(running(viewOf(play({ phase: "dead", result: { kind: "sack" } }))), false);
  for (const frame of [{ replay: true }, { tape: {} }, { contactReplay: true }, { pacedFall: true }, { handover: true }, { coach: true }, { eyes: undefined }, { eyes: "o_X" }, { steadyEye: undefined }]) {
    assert.equal(running(viewOf(s, frame)), false, JSON.stringify(frame));
  }
  assert.equal(running(viewOf(s, {}, { replay: true })), false);
  assert.equal(running(null), false);
});

test("the easing has no kink and never lets a helmet onto the lens", () => {
  const { eased, ROOM } = M.room;
  assert.equal(eased(ROOM.from + 0.5), ROOM.from + 0.5);
  assert.ok(Math.abs(eased(ROOM.from - 0.01) - (ROOM.from - 0.01)) < 0.001);
  let was = eased(0);
  assert.ok(was >= ROOM.least);
  for (let d = 0.01; d < 2; d += 0.01) { const e = eased(d); assert.ok(e >= was && e - was <= 0.0101); was = e; }
});

test("a charging tackler is held off smoothly and let back slowly", () => {
  const { ROOM } = M.room, view = viewOf(play());
  const run = charge(view, { frames: 40 });
  let jump = 0;
  run.forEach((r, i) => { if (i) jump = Math.max(jump, Math.hypot(r.o[0] - run[i - 1].o[0], r.o[1] - run[i - 1].o[1])); });
  const least = Math.min(...run.map((r) => r.seen));
  assert.ok(least > ROOM.least - 0.02, `helmet ${least} yd off`);
  assert.ok(run.every((r) => Math.hypot(...r.o) <= ROOM.most + 1e-9));
  assert.ok(jump < 0.15, `moved ${jump} yd in a frame`);
  assert.ok(run[0].o[0] === 0 && run[0].o[1] === 0, "nobody is moved from afar");

  // He backs off at once: the push drains away over several frames.
  const room = M.room.createTackleRoom();
  room.begin(view, "o_QB", EYE, true);
  const held = room.push("d_MIKE", body(0.3), EYE, view, LENS)[1];
  assert.ok(held > 0.3, "whole on a cut");
  room.begin(view, "o_QB", EYE, false);
  const next = room.push("d_MIKE", body(3), EYE, view, LENS)[1];
  assert.ok(held - next <= ROOM.back * DT + 1e-9);
});

test("taking off with a man already close eases in, and a replay drops it", () => {
  const room = M.room.createTackleRoom(), s = play({ qbRunner: false }), view = viewOf(s);
  assert.equal(room.begin(view, "o_QB", EYE, true), false);
  s.qbRunner = true;
  let was = 0, most = 0;
  for (let i = 0; i < 30; i++) {
    assert.ok(room.begin(view, "o_QB", EYE, false));
    const o = room.push("d_MIKE", body(0.3), EYE, view, LENS), n = o ? Math.hypot(...o) : 0;
    most = Math.max(most, Math.abs(n - was)); was = n;
  }
  assert.ok(was > 0.3 && most < 0.12, `${was}, ${most}`);
  assert.equal(room.begin(viewOf(s, { replay: true }), "o_QB", EYE, false), false);
  assert.equal(room.holds("d_MIKE"), false);
});

test("in the animation core defenders keep their distance and teammates do not move", async () => {
  const builds = M.core.describeBuilds({ receiver: await M.gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) }, M.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin")));
  const theme = M.teams.resolveTheme({ playbook: "reid", seedKey: "room", kickoff: "day", weather: { kind: "clear" } });
  const clips = M.cap.parseClips(bytes("js/gameday/assets/mocap.bin"));
  const c = M.core.createCore({ clips, theme, builds, layers: false, contact: false });
  const s = M.engine.createSnap({ seed: 42, knobs: M.knobs.KNOBS, auto: true, ballX: M.field.CENTER_X, formation: "ucDoubles", dir: 1, concept: "daggerStick", kill: "insideZone", coverage: "cover3", los: 35, down: 1, togo: 10, fullCall: true, protectionCalls: true, scramble: true });
  M.engine.command(s, { type: "set" });
  for (let i = 0; i < 600 && s.phase === "presnap"; i++) { M.engine.command(s, { type: "snap" }); M.engine.step(s, DT); }
  assert.equal(s.phase, "live");
  const d = c.update({ state: s, now: 1, cut: true, eyes: s.qb.id });
  const man = (side) => d.men.find((m) => m.it.p.side === side && m.id !== s.qb.id);
  const head = (m) => M.sk.toWorld(m.frame, M.sk.at(m.fk, 6, m.sk.head.mid));

  // The same posed bodies through the guard, with and without the view.
  const moved = (m, view) => {
    const h = head(m), eye = [h[0], h[1] - 0.5, h[2]], keep = createKeep();
    const saved = { gp: Array.from(m.fk.gp), p: Array.from(m.pose.p) };
    keep([m], s.qb.id, 1, eye, true, view, { fwd: [0, 1, 0] });
    const now = head(m), gap = Math.hypot(now[0] - eye[0], now[1] - eye[1], now[2] - eye[2]);
    m.fk.gp.set ? m.fk.gp.set(saved.gp) : saved.gp.forEach((v, i) => (m.fk.gp[i] = v));
    m.pose.p[0] = saved.p[0]; m.pose.p[2] = saved.p[2]; m.offX = m.offZ = 0;
    return gap;
  };
  const createKeep = () => M.guard.createDrawnGuard();
  const live = viewOf(play({ qb: s.qb }), { eyes: s.qb.id }), aiming = viewOf(play({ qb: s.qb, qbRunner: false }), { eyes: s.qb.id });
  const D = man("D"), O = man("O");
  assert.ok(moved(D, live) > moved(D, null) + 0.15, "a defender is held further off");
  assert.equal(moved(D, aiming), moved(D, null));
  assert.equal(moved(O, live), moved(O, null), "a teammate is left alone");

  // Through the core itself: the lens is put half a yard from a defender.
  const through = (steadyEye) => {
    const core = M.core.createCore({ clips, theme, builds, layers: false, contact: false }), h = head(D);
    s.qb.x = h[0]; s.qb.y = h[1] - 0.5;
    core.look({ x: h[0], y: h[1] - 0.5, z: h[2], fwd: [0, 1, 0], fov: 66, aspect: 1.6 });
    s.qbRunner = true;
    const out = core.update({ state: s, now: 1, cut: true, eyes: s.qb.id, hide: new Set([s.qb.id]), steadyEye });
    s.qbRunner = false;
    const m = out.men.find((q) => q.id === D.id);
    return Math.hypot(m.offX || 0, m.offZ || 0) * m.frame.k;
  };
  const on = through(true), off = through(undefined);
  assert.ok(on > off + 0.15, `the core passes the view on (${on}, ${off})`);
});
