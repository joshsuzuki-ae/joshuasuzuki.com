"use strict";

// Drawn bodies on snaps with solid bodies (qb/gfx/anim/solid-drawn.js,
// qb/js/gameday/solid-drawn.js, solid-steady.js, solid-jet.js, tail-bodies.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const DT = 1 / 60;
const hyp = Math.hypot;

const M = {};
let make;
test.before(async () => {
  const files = {
    core: "gfx/anim/core.js", drawn: "gfx/anim/solid-drawn.js", room: "gfx/anim/solid-room.js", sk: "gfx/anim/skeleton.js", gltf: "gfx/anim/gltf.js",
    lib: "gfx/anim/locomotion/library.js", cap: "js/gameday/captured.js", teams: "js/render/teams.js",
    guard: "js/gameday/solid-drawn.js", steady: "js/gameday/solid-steady.js", jet: "js/gameday/solid-jet.js", tail: "fp/js/incompletion-tail.js",
    solid: "js/sim/solid-read.js", engine: "js/sim/engine.js", knobs: "js/sim/knobs.js", field: "js/sim/field.js",
  };
  await Promise.all(Object.entries(files).map(async ([k, f]) => (M[k] = await load(f))));
  const builds = M.core.describeBuilds({ receiver: await M.gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) }, M.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin")));
  const theme = M.teams.resolveTheme({ playbook: "reid", seedKey: "drawn", kickoff: "day", weather: { kind: "clear" } });
  const clips = M.cap.parseClips(bytes("js/gameday/assets/mocap.bin"));
  make = (o = {}) => M.core.createCore({ clips, theme, builds, ...o });
});

function snap(o = {}) {
  const s = M.engine.createSnap({ seed: 4100, knobs: M.knobs.KNOBS, auto: true, ballX: M.field.CENTER_X, formation: "gunDoubles", dir: 1, concept: "smash", kill: "smash", coverage: "cover3", los: 30, down: 2, togo: 8, motion: null, ...o });
  M.engine.command(s, { type: "snap" });
  assert.equal(s.phase, "live");
  return s;
}
const run = (s, t) => { while (s.phase === "live" && s.t < t) M.engine.step(s, DT); return s; };

// Two posed men, far from everyone, to be walked through each other.
function pair(scale = 1) {
  const s = run(snap(), 1);
  const c = make({ layers: false, contact: false });
  let d;
  for (let i = 0; i < 6; i++) d = c.update({ state: s, now: 1 + i * DT, cut: i === 0, scale });
  const [A, B] = d.men.filter((m) => m.it.p.pos === "WR");
  const men = [A, B].map((m) => ({ ...m, frame: { ...m.frame }, pose: { ...m.pose, p: Float64Array.from(m.pose.p) }, fk: { ...m.fk, gp: Float64Array.from(m.fk.gp) }, it: { ...m.it, pose: { kind: "run" } }, took: null, layer: "", cut: false }));
  const rest = men.map((m) => [Float64Array.from(m.pose.p), Float64Array.from(m.fk.gp)]);
  const state = { ...s, blocks: [], fights: [], tackle: null, mesh: null, carrier: null };
  const trunks = M.drawn.createTrunks();
  const hip = (m) => M.sk.toWorld(m.frame, M.sk.P(m.fk, M.sk.B.pelvis));
  // Where each man's hips sit off his root.
  const off = men.map((m) => { const h = hip(m); return [h[0] - m.frame.x, h[1] - m.frame.y]; });
  return {
    men, state, trunks,
    // One frame with the two hips `gap` apart.
    step(gap, dt = DT, cut = false) {
      men.forEach((m, i) => {
        m.pose.p.set(rest[i][0]); m.fk.gp.set(rest[i][1]); m.offX = m.offZ = 0;
        m.frame.x = 20 + (i ? gap / 2 : -gap / 2) - off[i][0]; m.frame.y = 80 - off[i][1];
      });
      trunks.keep(men, { state, dt, cut, scale, ctx: {} });
      trunks.note();
      const a = hip(men[0]), b = hip(men[1]);
      return hyp(a[0] - b[0], a[1] - b[1]) / men[0].frame.k;
    },
    moved: (i) => hyp(...(trunks.of(men[i].id) || [0, 0])),
  };
}

test("free men drawn into each other are parted smoothly at every frame rate and scale", () => {
  for (const [fps, scale] of [[60, 1], [20, 1], [144, 1], [60, 1.75]]) {
    const P = pair(scale), dt = 1 / fps;
    let least = 9, jump = 0, was = 0;
    P.step(1.5 * scale, dt, true);
    for (let t = 0; t < 1.2; t += dt) {
      const gap = P.step(Math.max(0.1, 1.5 - t * 2) * scale, dt);
      least = Math.min(least, gap);
      const now = P.moved(0);
      jump = Math.max(jump, (Math.abs(now - was) / dt) / scale);
      was = now;
    }
    assert.ok(least > 0.3, `parted at ${fps} fps, scale ${scale} (${least})`);
    assert.ok(jump <= M.drawn.DRAWN.rush + 1e-6, `eased (${jump})`);
    assert.ok(was <= M.drawn.DRAWN.most * scale + 0.05, `bounded (${was})`);
    // A held frame stands still.
    const held = P.step(0.1 * scale, 0);
    assert.equal(P.step(0.1 * scale, 0), held);
    // Apart again, they come home.
    for (let t = 0; t < 2; t += dt) P.step(3 * scale, dt);
    assert.equal(P.moved(0), 0);
  }
});

test("a block, a tackle and snaps without solid bodies are left alone", () => {
  const close = (P) => { P.step(1.2, DT, true); for (let i = 0; i < 60; i++) P.step(Math.max(0.1, 1.2 - i * 0.05)); return P.moved(0) + P.moved(1); };
  let P = pair();
  P.state.blocks = [{ by: P.men[0].id, on: P.men[1].id, t0: 0, t1: null }];
  assert.equal(close(P), 0, "block");
  P = pair();
  P.state.tackle = { carrier: P.men[0].id, by: P.men[1].id, t0: 0, t1: 5, helpers: [] };
  assert.equal(close(P), 0, "tackle");
  P = pair();
  delete P.state.solid;
  assert.equal(close(P), 0, "no solid bodies");
  P = pair();
  assert.ok(close(P) > 0.1);
  P.step(3, DT, true);
  assert.equal(P.moved(0), 0, "a cut starts over");
});

test("hands reaching for a man who has just left the picture are passed over", () => {
  const P = pair(), [A, B] = P.men, q = P.state.qb;
  P.step(1.2, DT, true);
  P.step(1.2);
  // Drawn a frame ago, hidden now, as under QB1 vision.
  A.it.pose.handTarget = { id: B.id, role: "block" };
  const alone = (dt) => P.trunks.keep([A], { state: P.state, dt, cut: false, scale: 1, ctx: {} });
  assert.doesNotThrow(() => { alone(DT); alone(0); alone(DT); });
  // Seen from inside the quarterback, whose body is not drawn.
  A.it.pose.handTarget = { id: q.id, role: "block" };
  P.trunks.seen(q.id, [q.x, q.y, 1.8]);
  assert.doesNotThrow(() => { alone(DT); alone(DT); });
  P.trunks.seen(null, null);
  A.it.pose.handTarget = null;
  let gap = 0;
  for (let i = 0; i < 40; i++) gap = P.step(0.1);
  assert.ok(gap > 0.3, `back in the picture, the two are parted (${gap})`);
});

test("a sudden stop is eased over a few frames and ordinary running is not", () => {
  for (const fps of [30, 60, 144]) {
    const S = M.steady.createSteady(), dt = 1 / fps, p = { id: "a", vx: 0, vy: 0 };
    let y = 0, most = 0, last = 0, v = 0, worst = 0;
    const frame = (cut = false) => {
      const it = { p, x: 0, y, ox: 0, oy: y };
      S.update([it], 1, dt, cut, () => true);
      const u = (it.y - last) / dt;
      if (!cut) worst = Math.max(worst, Math.abs(u - v) / Math.max(dt, DT));
      v = u; last = it.y; most = Math.max(most, Math.abs(it.y - y));
      return it;
    };
    frame(true);
    for (let t = 0; t < 1.5; t += dt) { p.vy = Math.min(8, p.vy + 10 * dt); y += p.vy * dt; frame(); }
    assert.equal(most, 0, "running untouched");
    worst = 0;
    p.vy = 0;
    for (let t = 0; t < 1.5; t += dt) frame();
    assert.ok(most > 0.03 && most < 0.3, `carried a little past (${most})`);
    assert.ok(worst < 300, `eased at ${fps} fps (${worst})`);
    assert.equal(frame().y, y, "settled");
  }
});

test("the sway of a fight passes through untouched and is added once", () => {
  for (const fps of [60, 144]) {
    const S = M.steady.createSteady(), dt = 1 / fps, p = { id: "a", vx: 0, vy: 0 };
    for (let t = 0; t < 1; t += dt) {
      const y = 0.2 * Math.sin(t * 6), it = { p, x: 0, y, ox: 0, oy: y, swayV: [0, 1.2 * Math.cos(t * 6)] };
      S.update([it], 1, dt, t === 0, () => true);
      assert.equal(it.y, y);
    }
    // Easing a stop leaves the sway's pace to whoever adds it.
    const it = { p, x: 0, y: 0.3, ox: 0, oy: 0.3, swayV: [0, 1] };
    S.update([it], 1, dt, false, () => true);
    const next = { p, x: 0, y: 0.3, ox: 0, oy: 0.3, swayV: [0, 1] };
    S.update([next], 1, dt, false, () => true);
    assert.ok(next.joltV && Math.abs(next.joltV[1] - (next.y - it.y) / dt) < 1e-6);
  }
});

test("a step aside stops short of a neighbour", () => {
  const [dx, dy] = M.room.shortOf(0, 0, 0.5, 0, [0.8, 0], 0.55);
  assert.ok(Math.abs(dx - 0.25) < 1e-6 && dy === 0, `${dx}`);
  assert.deepEqual(M.room.shortOf(0, 0, -0.3, 0, [0.8, 0], 0.55), [-0.3, 0]);
});

test("after an incompletion two men closing on one spot stay apart", () => {
  const s = run(snap(), 1.5);
  M.engine.command(s, { type: "throwAway" });
  for (let i = 0; i < 600 && s.phase !== "dead"; i++) M.engine.step(s, DT);
  assert.equal(s.result.kind, "incomplete");
  const r = s.offense.find((p) => p.pos === "WR"), d = s.defense.find((p) => p.pos === "CB");
  Object.assign(r, { x: 20, y: 90, vx: 6, vy: 3, down: 0 });
  Object.assign(d, { x: 22, y: 90.1, vx: -6, vy: 3, down: 0 });
  const film = M.tail.createIncompleteTail(s);
  let least = 9;
  while (!film.step(DT)) least = Math.min(least, hyp(r.x - d.x, r.y - d.y));
  assert.ok(least > 0.5, `apart (${least})`);
});

function jetSnap(formation, concept, seed = 11) {
  const s = M.engine.createSnap({ seed, knobs: M.knobs.KNOBS, auto: true, ballX: M.field.CENTER_X, formation, dir: 1, concept, kill: "verts", coverage: "cover3", los: 35, down: 1, togo: 10, motion: { type: "jet" }, snapCount: 1 });
  M.engine.command(s, { type: "set" });
  for (let i = 0; i < 500 && !M.engine.readyToSnap(s); i++) M.engine.step(s, DT);
  M.engine.command(s, { type: "snap" });
  return s;
}

// How near the jet man's hips come to the quarterback's as he crosses.
function jetPass(seed, seek) {
  const s = jetSnap("ucDoubles", "verts", seed);
  const id = M.jet.jetMan(s), scale = 1.75, c = make();
  assert.ok(id);
  const hips = (d, who) => { const m = d.men.find((o) => o.id === who); return M.sk.toWorld(m.frame, M.sk.P(m.fk, M.sk.B.pelvis)); };
  let least = 9, most = 0, now = 1, sought = !seek;
  for (let i = 0; s.t < 1.2 && s.phase === "live"; i++) {
    M.engine.step(s, DT); now += DT;
    const o = M.jet.jetBend(s, s.byId[id], s.t, 0, scale), bend = o ? [o.dx, o.dy] : [0, 0];
    most = Math.max(most, hyp(...bend));
    const d = c.update({ state: s, now, cut: i === 0, scale });
    const a = hips(d, id), q = hips(d, s.qb.id);
    least = Math.min(least, hyp(a[0] - q[0], a[1] - q[1]));
    if (!sought && s.t > 0.33) {
      sought = true;
      const b = hips(make().update({ state: s, now, cut: true, scale }), id), p = s.byId[id];
      assert.ok(bend[1] < -0.2 && b[1] - p.y < bend[1] / 2, `sought, he is behind his spot too (${b[1] - p.y})`);
    }
  }
  assert.ok(most > 0.3, `bends ${most}`);
  assert.equal(M.jet.jetBend(s, s.byId[id], s.t, 0, scale), null, "and is back on his line");
  assert.deepEqual(c.layerErrors, []);
  return least;
}

test("a man snapped in jet motion under center bends behind the quarterback, however the moment is reached", () => {
  const room = 0.5 * 1.75;
  let sum = jetPass(11, true), n = 1;
  // Now and then one snap passes a hair inside that: then the mean
  // with a few more has to clear it.
  while (sum / n <= room && n < 6) sum += jetPass(11 + n++, false);
  assert.ok(sum / n > room, `passes ${sum / n} from him`);
  for (const concept of ["rpo", "zoneRead"]) {
    const r = jetSnap("iPro", concept);
    assert.ok(r.mesh && M.jet.jetMan(r) === r.motion.id, `and bends on ${concept} out of the I`);
  }
});

test("a whole snap draws without errors and leaves the simulation alone", () => {
  const s = snap(), twin = snap(), c = make();
  assert.ok(M.drawn.solidDrawn(s) && M.guard.solidDrawn(s));
  let now = 1, swayed = 0;
  for (let i = 0; i < 150 && s.phase !== "dead"; i++) {
    M.engine.step(s, DT); M.engine.step(twin, DT); now += DT;
    const d = c.update({ state: s, now, cut: i === 0, scale: 1.14 });
    for (const m of d.men) {
      assert.ok(Number.isFinite(m.fk.gp[3] + m.fk.gp[5]));
      const o = M.solid.fightSway(s, m.id);
      if (hyp(o.x, o.y) < 0.05) continue;
      swayed++;
      assert.ok(hyp(m.it.ox - m.it.p.x - o.x, m.it.oy - m.it.p.y - o.y) < 1e-6, "sway added once");
    }
  }
  assert.ok(swayed > 0);
  assert.deepEqual(c.layerErrors, []);
  assert.deepEqual(s.defense.map((p) => [p.x, p.y]), twin.defense.map((p) => [p.x, p.y]));
});
