"use strict";

// The hands seen from the quarterback's eyes, fitted to the measured
// timing the simulation tells (qb/gfx/anim/layers/eyes/timing.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const DT = 1 / 60, PITCH = -0.07, FOV = 66, HALF = Math.tan((FOV * Math.PI) / 360);
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

let M, builds, clips, theme;
test.before(async () => {
  const files = { core: "gfx/anim/core.js", cap: "js/gameday/captured.js", gltf: "gfx/anim/gltf.js", themes: "js/render/teams.js", lib: "gfx/anim/locomotion/library.js",
    E: "js/sim/engine.js", knobs: "js/sim/knobs.js", ball: "js/gameday/ball.js", film: "js/sim/run-film.js",
    T: "gfx/anim/layers/eyes/timing.js", stroke: "gfx/anim/layers/eyes/stroke.js", under: "gfx/anim/under/hands.js", give: "gfx/anim/layers/eyes/give.js", view: "gfx/anim/layers/eyes/view.js" };
  M = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([k, f]) => [k, await load(f)])));
  builds = M.core.describeBuilds({ receiver: await M.gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) }, M.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin")));
  theme = M.themes.resolveTheme({ playbook: "reid", seedKey: "eyes", kickoff: "day", weather: { kind: "clear" } });
  clips = M.cap.parseClips(bytes("js/gameday/assets/mocap.bin"));
});

// A snap through his eyes. `tell(s)` writes what the renderer is shown,
// only while it draws, so the engine runs on untouched.
function watch({ concept = "curlFlat", formation = "gunDoubles", tell = () => ({}), more = {}, alone = false } = {}) {
  const E = M.E;
  const s = E.createSnap({ knobs: M.knobs.KNOBS, los: 35, ballX: 160 / 6, dir: 1, down: 1, togo: 10, formation, concept, kill: "verts", coverage: "cover3", seed: 3302, auto: true, playClock: 20 });
  E.command(s, { type: "set" });
  for (const d of s.defense) d.down = 99;
  const core = M.core.createCore({ clips, theme, builds, layers: ["eyes"] });
  const rb = s.byRole.rb, hide = new Set([...s.offense, ...s.defense].filter((p) => p !== s.qb && (alone || p !== rb)).map((p) => p.id));
  const c = { s, rb, now: 1, eye: [s.qb.x, s.qb.y, 1.8 * (more.scale || 1)], first: true, n: 0, film: null, most: 0, was: null };
  c.draw = (extra = {}, dt = DT) => {
    c.now += dt;
    core.look({ x: c.eye[0], y: c.eye[1], z: c.eye[2], fwd: [0, Math.cos(PITCH), Math.sin(PITCH)], fov: FOV, aspect: 16 / 9 });
    const told = s.phase === "presnap" ? {} : tell(s, c), kept = {};
    for (const k in told) { kept[k] = s[k]; s[k] = told[k]; }
    let d;
    try { d = core.update({ state: s, theme, now: c.now, cut: c.first, eyes: s.qb.id, eyesUp: 0, hide, ...more, ...extra }); } finally { Object.assign(s, kept); }
    c.first = false;
    assert.deepEqual(core.layerErrors.map((e) => String(e.err && e.err.stack)), []);
    c.info = d.info.get(s.qb.id); c.man = d.men.find((m) => m.id === s.qb.id);
    c.eye = c.info.eye.slice();
    const now = c.info.hands.map((h) => h.map((v, i) => v - c.eye[i]));
    if (c.was && dt > 0 && s.t > 0.1 && s.phase !== "dead") for (let i = 0; i < 2; i++) c.most = Math.max(c.most, dist(now[i], c.was[i]) / (more.scale || 1));
    c.was = now;
    return c;
  };
  c.step = (extra) => {
    if (c.film) { if (c.film.step(E.DT)) c.film = null; }
    else {
      if (s.phase === "presnap" && c.n++ % 27 === 3) E.command(s, { type: "hut" });
      E.step(s, E.DT);
      if (s.phase === "dead" && s.run) { s.runAwaitingFilm = false; c.film = M.film.createRunFilm(s); }
    }
    return c.draw(extra);
  };
  c.run = (until, each = () => {}) => {
    for (let n = 0; n < 900 && !until(s) && s.phase !== "dead"; n++) { c.step(); each(c); }
    assert.ok(until(s), `never got there: ${s.phase} ${s.t}`);
    return c;
  };
  // [across, up] in half picture heights.
  c.see = (v = c.info.ball) => {
    const x = v[0] - c.eye[0], f = v[1] - c.eye[1], z = v[2] - c.eye[2];
    const d = f * Math.cos(PITCH) + z * Math.sin(PITCH), u = -f * Math.sin(PITCH) + z * Math.cos(PITCH);
    return [x / d / HALF, u / d / HALF];
  };
  c.target = () => s.offense.find((p) => p.routeKey && p !== rb && p.routeKey !== "mesh").id;
  return c;
}
const live = (t) => (s) => s.phase === "live" && s.t >= t - 1e-6;
const CLOCK = { snap: 0.45, dropStart: 0.55, dropEnd: 1.5, release: 0.8, kind: "gun", style: "shuffle", steps: 3, shift: 0.6 };

test("a longer snap is waited for and caught in the picture", () => {
  const c = watch({ tell: () => ({ clock: CLOCK }) });
  c.run(live(0.3));
  const waiting = c.see(c.info.hands[1]);
  assert.ok(waiting[1] > -1, `hands up early at ${waiting}`);
  assert.ok(c.man.grip.eyes.on[1] < 0.1, "open while the ball is in the air");
  c.run(live(0.5));
  assert.ok(c.man.grip.eyes.on[1] > 0.9);
  const met = c.see();
  assert.ok(Math.abs(met[0]) < 0.2 && met[1] > -0.95, `met at ${met}`);
  c.run(live(0.95));
  assert.ok(c.see()[0] > met[0] + 0.15, "brought in to the carry");
});

test("a queued throw answers at once and fills the lead it has", () => {
  const T = M.T;
  const run = (lead, fps = 60) => {
    let k = 0, part = null;
    const dt = 1 / fps, span = 0.32;
    for (let t = 0; t < lead - 1e-9; t += dt) {
      k = T.liveCock(k, lead - t, span, 1, dt);
      if (part === null && k > T.PART) part = t + dt;
      if (t === 0) assert.ok(k > 0, "answers on the first frame");
    }
    return { k, part };
  };
  for (const fps of [20, 60, 144]) assert.ok(run(0.15, fps).k > 0.95, `full cock at ${fps} fps`);
  assert.ok(run(0.8).part > 0.5, "called early, it waits loaded");
  assert.equal(T.liveCock(0.4, 0.1, 0.32, 1, 0), 0.4);

  const s = { formation: "gunDoubles", ball: { T: 1 }, clock: CLOCK };
  const ti = { t: 2, commandT: 1.85, windT: 1.85 };
  assert.equal(T.knownCock(s, ti, 1.6, 0.32), 0);
  assert.ok(Math.abs(T.knownCock(s, ti, 2.1 - 0.32, 0.32) - T.PART) < 0.01, "hands part 0.32 s before release");
  assert.equal(T.knownCock(s, ti, 2.01, 0.32), 1);
  for (let t = 1.75; t < 1.99; t += 0.02) assert.ok(T.knownCock(s, ti, t + 0.02, 0.32) - T.knownCock(s, ti, t, 0.32) > 0.05, "the takeback never waits");
  assert.ok(T.knownSpan(s, { t: 2, windT: 1.84 }, 0.32) < T.knownSpan(s, { t: 2, windT: 1.7 }, 0.32));

  let q = null;
  const c = watch({ tell: () => ({ clock: CLOCK, ...(q ? { throwQueue: q } : {}) }) });
  c.run(live(1.8));
  const rest = c.see();
  q = { type: "throw", id: c.target(), throwType: "bullet", t0: c.s.t, releaseT: c.s.t + 0.15 };
  c.run(live(q.t0 + 0.08));
  assert.ok(c.see()[0] > rest[0] + 0.08, "moves at once");
  const pose = Array.from(c.man.fk.gp);
  c.draw({}, 0);
  assert.deepEqual(Array.from(c.man.fk.gp), pose, "still on a held frame");
  c.run(live(q.releaseT));
  assert.ok(c.see()[0] > rest[0] + 0.4 && c.man.grip.eyes.on[0] < 0.1, `cocked at ${c.see()}`);
  assert.ok(c.most < 0.15, `a hand jumped ${c.most}`);
});

test("pocket moves show in the carry only once begun", () => {
  const T = M.T, H = T.createHitch(), L = [{ t0: 1, t1: 1.45, dx: 0, dy: 0.4, kind: "hitch" }, { t0: 2, t1: 2.8, dx: 1.2, dy: 0, kind: "slide" }];
  assert.equal(T.hitchAt(H, L, 0.9, Math.PI / 2).on, 0);
  assert.ok(T.hitchAt(H, L, 1.15, Math.PI / 2).y > 0.02);
  assert.ok(T.hitchAt(H, L, 2.4, Math.PI / 2).x > 0.04, "goes the way he slides");
  assert.ok(T.hitchAt(H, L, 2.4, -Math.PI / 2).x < -0.04);
  assert.equal(T.hitchAt(H, L, 3.5, Math.PI / 2).x, 0);
  assert.ok(T.hitchAt(H, L, 1.2, Math.PI / 2, [0.8, 1.3]).y > T.hitchAt(H, L, 1.2, Math.PI / 2).y, "a hitch leans toward its beat");
  assert.ok(T.beatsAt(T.hitchAt(H, null, 1.15, 0), [0.8, 1.3], 1.15).y > 0.02, "beats alone still show");
  assert.ok(T.hitchAt(H, [{ t0: 1, t1: 1.65, dx: 0, dy: 0.85, kind: "climb" }], 1.3, Math.PI / 2).square > 0.5, "a climb takes several steps");
  const at = (hitches, more) => watch({ tell: () => ({ clock: CLOCK, hitches }), more }).run(live(2.2)).see();
  const slide = [{ t0: 1.8, t1: 2.6, dx: 1.2, dy: 0, kind: "slide" }];
  assert.ok(at(slide)[0] > at([])[0] + 0.04);
  const big = at(slide, { scale: 1.75, ballScale: 1.5 });
  assert.ok(Math.abs(big[0]) < 1.2 && big[1] > -1.25 && big[1] < -0.4, `${big}`);
});

test("throws differ by depth, touch and pace", () => {
  const { strokeOf } = M.stroke, T = M.T;
  assert.ok(T.motionOf(10) < T.motionOf(40) && T.motionOf(20, 1) < T.motionOf(20));
  assert.ok(strokeOf(0, 1).after[2][1][0] < strokeOf(0, 0).after[2][1][0], "a deeper finish crosses further");
  assert.ok(strokeOf(0, 1).off.at[0] < strokeOf(0, 0).off.at[0], "and the off arm goes wider");
  assert.ok(strokeOf(1, 0.25).after[1][1][1] > strokeOf(1, 1).after[1][1][1] + 0.1, "a short lob is held like a touch throw");
  assert.ok(strokeOf(0.5).after[1][1][1] > strokeOf(0).after[1][1][1] + 0.2, "a touch finish is held");
  assert.ok(strokeOf(0, 0.5, 1).let.at[1] < strokeOf(0, 0.5).let.at[1] - 0.1, "lower on the run");
});

test("a planned mesh is reached for, ridden and pulled on its own clock", () => {
  const T = M.T, X = T.createMesh();
  for (const [t0, t1] of [[0.85, 1.1], [1.1, 1.35], [0.6, 1.6], [undefined, undefined]]) {
    T.readMesh(X, { formation: "gunDoubles", clock: CLOCK, mesh: { kind: "rpo", t0, t: 1.1, t1 } });
    assert.ok(X.go >= 0.45 && X.go < X.meet && X.meet < X.out && X.out <= 1.1 + 1e-9, JSON.stringify(X));
    assert.equal(T.meshRide(X, X.go - 0.01), 0);
    assert.equal(T.meshRide(X, X.meet), 1);
    assert.equal(T.meshRide(X, X.home + 0.01), 0);
  }
  T.readMesh(X, { formation: "gunDoubles", clock: CLOCK, mesh: { kind: "handoff", t0: 1, t: 1.13, t1: 1.26, x: 20, y: 30, qx: 20.7, qy: 29.5, reach: 0.7, track: "cross", head: 0.7, hands: 2 } });
  assert.ok(X.planned && X.crosses && !X.one && Math.abs(X.meet - X.go - 0.3) < 1e-6, JSON.stringify(X));
  const told = (kind, side) => (s, c) => {
    c.mesh ||= { kind, rb: c.rb.id, t0: s.drop.mesh - 0.2, t: s.drop.mesh, t1: s.drop.mesh + 0.2, x: s.qb.x + side, y: s.qb.y + 0.3, given: null };
    c.path ||= [{ t: 0, x: s.qb.x, y: s.qb.y }];
    return { mesh: c.mesh, dropPath: c.path, carryOut: { t0: c.mesh.t, t1: c.mesh.t + 1.5, x: 0, y: 0 } };
  };
  // With no back drawn, only the plan says which side it goes to.
  for (const side of [-1.2, 1.2]) {
    const c = watch({ concept: "zoneRun", formation: "gunTrips", tell: told("handoff", side), alone: true });
    c.run(live(0.1));
    let last = null;
    c.run((s) => s.phase !== "live", () => { if (c.s.phase === "live") last = c.see(); });
    assert.ok(last[0] * side > 0.2 && last[1] > -1.1, `given at ${last}`);
    c.run((s) => s.t > s.handoffT + 0.45);
    for (const h of c.info.hands) assert.ok(Math.abs(h[0] - c.eye[0]) < 0.35 && c.see(h)[1] < -1, `empty hands drawn in to the belly: ${c.see(h)}`);
    c.run((s) => s.t > s.handoffT + 1.3 || s.phase === "dead");
    if (c.s.phase !== "dead") for (const h of c.info.hands) assert.ok(c.see(h)[1] < -1, "then drop");
    assert.ok(c.most < 0.15, `a hand jumped ${c.most}`);
  }
  // With the back drawn, it goes out toward wherever he takes it.
  const own = watch({ concept: "zoneRun", formation: "gunTrips", tell: (s, c) => (s.mesh ? {} : told("handoff", 1.2)(s, c)) });
  own.run(live(0.1));
  let given = null, way = 0;
  own.run((s) => s.phase !== "live", () => { if (own.s.phase === "live") { given = own.see(); way = own.rb.x - own.eye[0]; } });
  assert.ok(given[1] > -1.1 && (Math.abs(way) < 0.5 || given[0] * Math.sign(way) > 0), `given at ${given} to a back ${way} across`);
  own.run((s) => s.t > s.handoffT + 0.45);
  assert.ok(own.most < 0.15, `a hand jumped ${own.most}`);
  const uc = watch({ concept: "zoneRun", formation: "ucDoubles", tell: told("handoff", 1), alone: true });
  let on = null;
  uc.run(live(0.2));
  uc.run((s) => s.phase !== "live", () => { if (uc.s.phase === "live") on = [...uc.man.grip.eyes.on]; });
  assert.ok(on[0] < 0.1 && on[1] > 0.9, `one hand under center: ${on}`);
  const s = { formation: "ucDoubles", drop: { fake: 1.2, setTime: 2.4 }, qb: { x: 20, y: 34 }, offense: [], clock: { snap: 0.1, dropStart: 0.25, dropEnd: 2.4, steps: 7 }, mesh: { kind: "fake", t0: 1.1, t: 1.2, t1: 1.3, x: 19, y: 31 } };
  const F = M.under.fakeOf(s);
  assert.ok(Math.abs(F.go + F.reach - 1.12) < 0.01 && Math.abs(F.back - 1.28) < 0.01 && F.side === -1, JSON.stringify(F));
});

test("a handed-off ball goes out toward the back and ends in his hands", () => {
  const { createGive, startGive, stepGive, passBall } = M.give;
  for (const [x, y] of [[0.7, -0.3], [-0.7, -0.3], [0.5, 0.6]]) {
    const V = M.view.createView(), G = createGive(), it = { x, y, v: [0, 4], p: { id: "rb" } }, from = [0.3 * Math.sign(x), 0.55, 1.45];
    V.at = [0, 0, 1.75];
    startGive(G, V, it, null, from, 1);
    assert.ok(G.going);
    const way = [];
    for (let i = 0; i < 30 && G.u < 1; i++) {
      stepGive(G, V, it, null, DT);
      const to = [it.x, it.y + 0.2, 1.1], h = { changed: i === 0, out: { at: to }, hv: [0, 4, 0] }, c = { who: "rb", last: { inEyes: true }, o: {} };
      passBall(G, c, h);
      if (i === 0) assert.ok(dist(h.out.at, from) < 1e-6 && h.entry.place === false);
      way.push(h.out.at);
      it.y += 4 * DT;
    }
    assert.ok(G.u >= 1);
    if (y < 0) assert.ok(way[5][0] * Math.sign(x) > Math.abs(from[0]) + 0.03, "out toward his side");
    for (let i = 2; i < way.length; i++) assert.ok(Math.hypot(...[0, 1, 2].map((k) => way[i][k] - 2 * way[i - 1][k] + way[i - 2][k])) < 0.15, "no jump on the way");
  }
  // Going by faster, he has it sooner.
  const V = M.view.createView(), it = { x: 0.7, y: -0.3, v: [0, 4.5], p: { id: "rb" } }, from = [0.3, 0.55, 1.45];
  V.at = [0, 0, 1.75];
  assert.ok(startGive(createGive(), V, it, null, from, 1, 0, -4.5).over < startGive(createGive(), V, it, null, from, 1).over - 0.05);
});

test("early keeps, laid fakes and a throw out of a one-handed mesh", () => {
  const T = M.T, plan = { kind: "option", t0: 0.98, t: 1.1, t1: 1.24, at: 1.1, reach: 0.73, x: 20.6, y: 30.5, qx: 20, qy: 30, cross: true, head: 2.5, hands: 2, early: null };
  const read = (mesh, more = {}) => T.readMesh(T.createMesh(), { formation: "gunDoubles", clock: CLOCK, mesh, ...more });
  const A = read(plan), K = read({ ...plan, t: 0.8, t0: 0.62, t1: 0.88, given: false, early: { x: 21, y: 30 } });
  assert.ok(Math.abs(A.go - K.go) < 1e-6 && Math.abs(A.meet - K.meet) < 1e-6 && K.cut === 0.8, "an early keep leaves the reach before it as it was");
  const fake = { kind: "fake", t0: 1.18, t: 1.3, t1: 1.42, x: 20, y: 31 }, act = { kind: "boot", side: -1, t: 1.3, cross: false, off: null, qb: { x: 20, y: 32 } };
  const F = read(fake, { playAction: act });
  assert.ok(F.planned && F.way === -1 && F.crosses === false && F.qy === 32);
  assert.equal(T.readDrop(T.createDrop(), { formation: "gunDoubles", clock: CLOCK, playAction: act }).roll, 1, "boots away from the fake");
  const c = watch({ concept: "rpoSlants", formation: "ucDoubles" });
  c.run(live(0.8));
  M.E.command(c.s, { type: "throw", id: c.target(), throwType: "bullet" });
  c.most = 0;
  c.run((s) => !!s.throwInfo);
  assert.ok(c.most < 0.2, `a hand jumped ${c.most}`);
});
