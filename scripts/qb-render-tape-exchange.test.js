"use strict";

// Handoffs, meshes and fakes seen from outside (qb/gfx/anim/layers/handoff.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const DT = 1 / 60;

let M, E, make;
test.before(async () => {
  const files = { core: "gfx/anim/core.js", cap: "js/gameday/captured.js", gltf: "gfx/anim/gltf.js", themes: "js/render/teams.js",
    lib: "gfx/anim/locomotion/library.js", engine: "js/sim/engine.js", knobs: "js/sim/knobs.js", film: "js/sim/run-film.js",
    options: "fp/js/options.js", plan: "gfx/anim/layers/handoff/plan.js", giver: "gfx/anim/layers/handoff/giver.js", avoid: "gfx/anim/avoid.js", sk: "gfx/anim/skeleton.js" };
  M = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([k, f]) => [k, await load(f)])));
  E = M.engine;
  const builds = M.core.describeBuilds({ receiver: await M.gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) }, M.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin")));
  const theme = M.themes.resolveTheme({ playbook: "reid", seedKey: "exchange", kickoff: "day", weather: { kind: "clear" } });
  const clips = M.cap.parseClips(bytes("js/gameday/assets/mocap.bin"));
  make = (more = []) => ({ core: M.core.createCore({ clips, theme, builds, layers: ["stance", "loco", ...more, "carry", "handoff", "drop", "passer"] }), theme });
});

function snap(concept, formation, more = {}) {
  const s = E.createSnap({ seed: 7, knobs: M.knobs.KNOBS, auto: false, ballX: 26.67, dir: 1, formation, concept, kill: "stick", coverage: "cover3", los: 40, down: 1, togo: 10, ...M.options.SNAP_OPTIONS, playerEyes: true, ...more });
  E.command(s, { type: "set" });
  for (let i = 0; i < 900 && s.phase === "presnap"; i++) { E.command(s, { type: "hut" }); E.step(s); }
  assert.equal(s.phase, "live");
  return s;
}
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const frame = (s) => ({ ctx: {}, play: s, tape: null, last: () => null });

// Plays a snap until `past` seconds after its exchange.
function show(s, { fps = 60, scale = 1, past = 0.6, act, each, more } = {}) {
  const { core, theme } = make(more), dt = 1 / fps, X = M.plan.planFor(s, frame(s));
  assert.ok(X, "the snap has an exchange");
  const o = { X, core, s, driven: 0, shared: 0, gap: 0, jump: 0, turn: 0, reach: 0 };
  let now = 1, acc = 0, film = null, last = null, prev = null;
  const draw = (cut = false) => core.update({ state: s, theme, now, lead: 0, cut, scale, ballScale: scale });
  for (let i = 0; i < 2000 && s.t < X.T + past && s.phase !== "dead"; i++) {
    now += dt; acc += dt;
    while (acc > DT - 1e-9) {
      acc -= DT;
      if (act && s.t >= act[0](X)) { assert.ok(E.command(s, act[1](s))); act = null; }
      if (film) film.step(DT); else E.step(s);
      if (!film && s.run) { s.runAwaitingFilm = false; film = M.film.createRunFilm(s); }
    }
    const d = draw(i === 0);
    assert.equal(core.layerErrors.length, 0, core.layerErrors[0] && String(core.layerErrors[0].err.stack));
    const q = core.men.get(X.qb), b = core.men.get(X.id), I = d.info.get(X.qb), J = d.info.get(X.id);
    assert.ok(q.fk.gp.every(Number.isFinite) && b.fk.gp.every(Number.isFinite));
    const mine = q.grip.on > 0, ball = mine ? I.ball : J.ball, k = q.frame.k;
    const hq = Math.min(dist(ball, I.hands[0]), dist(ball, I.hands[1])) / k, hb = Math.min(dist(ball, J.hands[0]), dist(ball, J.hands[1])) / k;
    if (q.layer === "handoff") {
      o.driven += dt;
      if (s.t <= X.T) o.turn = Math.max(o.turn, Math.abs(q.exch.chest));
      if (mine && s.t > X.snap + 0.1) { o.gap = Math.max(o.gap, hq); o.reach = Math.max(o.reach, dist(ball, I.chest) / k); }
    }
    if (hq < 0.3 && hb < 0.3) o.shared += dt;
    if ((mine || b.grip.on > 0) && s.t > X.snap + 0.1) {
      if (last && prev) o.jump = Math.max(o.jump, (Math.hypot(ball[0] - 2 * last[0] + prev[0], ball[1] - 2 * last[1] + prev[1], ball[2] - 2 * last[2] + prev[2]) / k) * (fps / 60));
      prev = last; last = Array.from(ball);
    } else last = prev = null;
    if (each) each({ q, b, d, core, draw, X });
  }
  o.q = core.men.get(X.qb); o.b = core.men.get(X.id);
  return o;
}

test("under center he pivots round and hands off, and the ball never jumps across", () => {
  const s = snap("zoneRun", "iPro", { runType: "insideZone" });
  const o = show(s, { past: 0.8 });
  assert.equal(o.X.style, "open");
  assert.ok(o.driven > 1, `driven ${o.driven}`);
  assert.ok(o.turn > 1.8 && o.turn < 4.2, `turned ${o.turn}`);
  assert.ok(o.shared > 0.05, `shared ${o.shared}`);
  assert.ok(o.gap < 0.2, `palm to ball ${o.gap}`);
  assert.ok(o.jump < 0.2, `ball jumped ${o.jump}`);
  assert.ok(M.plan.givenAt(s) >= 0 && o.b.grip.on > 0, "the back has it");
});

test("an RPO ride shares the ball, and a pull hands him back to the passer", () => {
  const s = snap("rpoStick", "gunTrey");
  const o = show(s, { past: 1.2, act: [(X) => X.T - 0.05, () => ({ type: "pull" })] });
  assert.ok(o.shared > 0.1, `shared ${o.shared}`);
  assert.ok(o.gap < 0.2 && o.jump < 0.2, `gap ${o.gap}, jump ${o.jump}`);
  assert.notEqual(o.q.layer, "handoff");
  assert.ok(!o.q.exch.on && o.q.grip.on > 0);
});

test("a play-action fake reaches out and lets go", () => {
  // Which call brings the back past him moves with the physics.
  let s = null;
  for (const [c, f] of [["burnerPost", "iPro"], ["longDig", "aceTwins"], ["drift", "ucDoubles"], ["yankee", "iPro"]]) {
    s = snap(c, f);
    if (M.avoid.fakePlan(s)) break;
  }
  assert.ok(M.avoid.fakePlan(s), "fakePlan still answers");
  const o = show(s, { past: 1.1 });
  assert.equal(o.X.kind, "fake");
  assert.ok(o.reach > 0.5, `reached ${o.reach}`);
  assert.ok(o.gap < 0.2, `palm to ball ${o.gap}`);
  assert.ok(!o.q.exch.on);
});

test("timing follows s.mesh and falls back to s.drop", () => {
  const s = snap("zoneRun", "gunTrey", { runType: "insideZone" });
  const at = (s.drop.mesh || 1) + 0.2, E0 = s.dropTarget;
  const laid = { ...s, mesh: { kind: "handoff", rb: s.byRole.rb.id, t0: at - 0.12, t: at, t1: at + 0.1, x: E0.x + 0.8, y: E0.y - 0.2, given: null } };
  const X = M.plan.planFor(laid, frame(laid)), K = M.plan.timeIt(X, laid, frame(laid), null, { kept: -1 }, M.plan.createClock());
  assert.equal(X.T, at);
  assert.ok(K.r0 < K.c0 && K.c0 < at && K.e1 === Infinity);
  const bare = { ...s, mesh: undefined, carryOut: undefined, physics: 1 };
  const Y = M.plan.planFor(bare, frame(bare));
  assert.equal(Y.T, s.drop.mesh);
  assert.ok(Number.isFinite(M.giver.shapeOf(Y).at));
  assert.equal(M.plan.hasExchange(snap("stick", "gunTrey")), false);
  // A called run's carry-out is held for as long as it really lasts.
  const out = { ...laid, carryOut: { t0: at, t1: at + 1.6, x: E0.x - 3, y: E0.y - 0.5, peak: 3.5, shape: "gun" } };
  const Z = M.plan.planFor(out, frame(out));
  out.carryOut.t1 = at + 2.3;
  const given = { ...out, t: at + 0.5, run: true, handoffT: at, mesh: { ...laid.mesh, given: true } };
  const L = M.plan.timeIt(Z, given, frame(given), null, { kept: -1 }, M.plan.createClock());
  assert.ok(Math.abs(L.e0 - out.carryOut.t1) < 0.15, `let go at ${L.e0}`);
});

test("it holds at 20 fps on larger figures, stands still when held, and a cut lands in the mesh", () => {
  const s = snap("zoneRun", "gunTrey", { runType: "insideZone" });
  let cut = false;
  const o = show(s, { fps: 20, scale: 1.75, each({ q, draw, X }) {
    if (cut || s.t < X.T - 0.1) return;
    cut = true;
    const was = Array.from(q.fk.gp);
    draw();
    assert.deepEqual(Array.from(q.fk.gp), was);
    draw(true);
    assert.ok(q.exch.on && q.grip.on > 0 && q.fk.gp.every(Number.isFinite));
  } });
  assert.ok(cut && o.gap < 0.25, `palm to ball ${o.gap}`);
});

test("a planned zone read keeps its plan through an early keep, with no carry-out and a blocking back", () => {
  const s = snap("zoneRead", "gunTrey"), E0 = s.dropTarget, at = 1.1, rb = { ...s.byRole.rb, routeKey: "block" };
  const mesh = { kind: "option", rb: rb.id, t0: at - 0.12, t: at, t1: at + 0.14, x: E0.x - 0.6, y: E0.y + 0.56, given: null, side: 1, track: "cross", cross: true,
    pivot: "open", hands: 2, near: -1, head: 0.64, v: 4, qx: E0.x, qy: E0.y, go: 0.3, reach: at - 0.37, at, early: null };
  const open = { ...s, physics: 2, byId: { ...s.byId, [rb.id]: rb }, drop: { ...s.drop, mesh: at, option: true }, mesh, rpoRun: { fam: "option", side: 1, rb: rb.id, decided: null },
    carryOut: { t0: at, t1: at + 1.9, x: E0.x - 4, y: E0.y + 0.8, peak: 4, shape: "gun" } };
  const kept = (t) => ({ ...open, t, carryOut: null, optionKeep: true, rpoRun: { ...open.rpoRun, decided: t }, mesh: { ...mesh, given: false, t, t0: t - 0.18, t1: t + 0.08, early: { x: rb.x, y: rb.y } } });
  const clock = (X, st) => M.plan.timeIt(X, st, frame(st), null, { kept: -1, due: 0 }, M.plan.createClock());
  assert.ok(M.avoid.onPurpose(rb, open), "the back named by s.mesh.rb comes to him on purpose");
  const X = M.plan.planFor(open, frame(open));
  assert.equal(X.kind, "read");
  assert.equal(clock(X, { ...open, t: at + 0.3 }).known, "", "waits while the mesh is open");

  const early = kept(0.5), Y = M.plan.planFor(early, frame(early));
  for (const k of ["T", "side", "style", "mx", "my"]) assert.equal(Y[k], X[k], k);
  for (const k of ["pre", "post", "lead"]) assert.ok(Math.abs(Y[k] - X[k]) < 1e-6, k);
  assert.ok(Number.isFinite(M.giver.shapeOf(Y).at));
  assert.equal(clock(Y, early).D, 0.5);
  assert.ok(M.plan.runsThrough(early) > at, "the back sells the run on");
  const meets = { ...early, byId: { ...early.byId, [rb.id]: { ...rb, block: { rusherId: "d_WILL" } } } };
  assert.ok(M.plan.runsThrough(meets) < at + 0.5, "with a man to block he gets set for him");
  const late = kept(at - 0.1);
  assert.ok(clock(M.plan.planFor(late, frame(late)), late).c1 > at, "a late keep rides the mesh out");

  const none = { ...open, mesh: null, carryOut: null, rpoRun: { ...open.rpoRun, rb: null } };
  assert.equal(M.plan.hasExchange(none), false);
  assert.equal(M.plan.planFor(none, frame(none)), null);
});

test("a throw called for during a laid fake brings the ball straight up, still in hand", () => {
  for (const [c, at] of [["burnerPost", -0.2], ["paBoot", -0.5], ["paBoot", 0.1]]) {
    const s = snap(c, "aceTwins"), what = `${c} ${at}`;
    assert.ok(M.avoid.laidFake(s), `${what}: the fake is laid out`);
    let begun = false;
    const o = show(s, { past: 0.6, act: [(X) => X.T + at, () => { s.auto = true; return { type: "throw", id: s.receivers.find((r) => r.id !== s.playAction.rb).id, throwType: "bullet" }; }], // queued, as in a game
      each({ q }) { if (s.throwQueue && q.exch && q.exch.w < 1) begun = true; } });
    assert.ok(s.throwInfo, `${what}: thrown`);
    assert.ok(begun, `${what}: hands him over before the release`);
    assert.ok(o.gap < 0.25, `${what}: palm to ball ${o.gap}`);
    assert.ok(o.jump < 0.3, `${what}: ball jumped ${o.jump}`);
    assert.ok(!o.q.exch.on);
  }
});

test("a faking back comes out of the fake smoothly, onto his route or into a block", () => {
  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const chest = (b) => { const g = b.fk.gq, x = g[16], y = g[17], z = g[18], w = g[19]; return b.frame.face - Math.atan2(2 * (x * z - w * y), 1 - 2 * (y * y + z * z)); };
  for (const [c, f, next, hit] of [["overWheel", "gunBunch", "route", false], ["paBoot", "gunTrey", "block", false], ["burnerPost", "iPro", "block", true]]) {
    const s = snap(c, f), what = `${c} ${f}`;
    assert.equal(s.playAction.then, next, what);
    let last = null, prev = null, yaw = null, pop = 0, turn = 0, took = false;
    const o = show(s, { past: 1, each({ b, d, core, X }) {
      const id = X.id, from = X.T + 0.1;
      if (hit && !took && s.t >= from - 0.05) {
        took = true;
        // A block owns him at once and shows over a quarter second.
        core.setContact({ update(view) {
          const m = view.get(id);
          if (!m || s.t < from) return null;
          return new Map([[id, { kind: "block", partner: s.defense[0].id, pose: m.base, w: 1, mix: Math.min(1, (s.t - from) / 0.25) }]]);
        } });
      }
      assert.equal(core.contactError, null, what);
      if (s.t < X.T - 0.1) return;
      const now = d.info.get(id).hands.map((h) => [h[0] - b.frame.x, h[1] - b.frame.y, h[2]]), y = chest(b);
      if (prev) for (let i = 0; i < 2; i++) pop = Math.max(pop, Math.hypot(...[0, 1, 2].map((j) => now[i][j] - 2 * last[i][j] + prev[i][j])));
      if (yaw !== null) turn = Math.max(turn, Math.abs(wrap(y - yaw)) / DT);
      prev = last; last = now; yaw = y;
    } });
    assert.equal(o.X.next, next, what);
    if (hit) assert.ok(o.b.owned > 0.9, `${what}: the block has him`);
    assert.ok(pop < 0.2, `${what}: hands jumped ${pop}`);
    assert.ok(turn < 12, `${what}: turned at ${turn} rad/s`);
  }
});

test("out of a drop fake opened to his left, chest and hips come round together", () => {
  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const hips = (q) => { const g = q.fk.gq, x = g[4], y = g[5], z = g[6], w = g[7]; return q.frame.face - Math.atan2(2 * (x * z - w * y), 1 - 2 * (y * y + z * z)); };
  for (const [c, f] of [["longDig", "aceTwins"], ["leakShot", "tight13"]]) {
    for (const fps of [60, 20]) {
      const s = snap(c, f, { dir: -1 }), what = `${c} ${f} at ${fps} fps`;
      let yaw = null, turned = 0, rate = 0, dropped = false;
      const o = show(s, { fps, past: 1, each({ q }) {
        const G = q.exch, K = G && G.clock;
        if (!K || !K.known || s.t < K.c1) return;
        if (G.on && q.qb && q.qb.drop && q.qb.drop.on) dropped = true;
        const y = hips(q);
        if (yaw !== null) { const d = wrap(y - yaw); turned += d; rate = Math.max(rate, Math.abs(d) * fps); }
        yaw = y;
      } });
      assert.ok(o.X.laid && o.X.style === "open" && o.X.way === 1 && !o.X.boot, `${what}: a drop fake opened left`);
      assert.ok(dropped, `${what}: the drop takes over`);
      assert.ok(turned > 0.8 && turned < 3.2, `${what}: spun on through, ${turned} rad`);
      assert.ok(rate < 14, `${what}: hips turned at ${rate} rad/s`);
      assert.ok(!o.q.exch.on);
    }
  }
});

test("after a pull or a keep the back eases out of the mesh into his blocking crouch", () => {
  for (const [c, type] of [["rpoStick", "pull"], ["shovel", "pull"], ["zoneRead", "keep"]]) {
    const s = snap(c, "gunTrey"), head = M.sk.B.head * 3;
    let H = [], pop = 0, first = NaN, sold = false;
    show(s, { past: 1.8, more: ["trench"], act: [(X) => X.T - 0.3, () => ({ type })], each({ b }) {
      assert.equal(b.it.p.routeKey, "mesh", c);
      if (b.layer === "handoff") sold = true;
      const T = b.trench;
      if (T && T.on && !(first >= 0)) first = T.w;
      const g = b.fk.gp, cs = Math.cos(b.frame.face), sn = Math.sin(b.frame.face);
      H.push([g[head + 2] * cs - g[head] * sn, g[head + 2] * sn + g[head] * cs, g[head + 1]]);
      if (H.length > 3) H.shift();
      if (H.length === 3 && sold) pop = Math.max(pop, Math.hypot(...[0, 1, 2].map((j) => H[2][j] - 2 * H[1][j] + H[0][j])));
    } });
    assert.ok(sold, `${c}: he runs through the mesh`);
    assert.ok(first < 0.2, `${c}: the crouch began at ${first}`);
    assert.ok(pop < 0.08, `${c}: head jumped ${pop}`);
  }
});
