"use strict";

// The quarterback's planned drop and pocket footwork
// (qb/gfx/anim/layers/drop/).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const DT = 1 / 60;
const flat = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

const M = {};
let make;
test.before(async () => {
  const files = {
    E: "js/sim/engine.js", K: "js/sim/knobs.js", O: "fp/js/options.js", V: "fp/js/view.js", cap: "js/gameday/captured.js", teams: "js/render/teams.js",
    core: "gfx/anim/core.js", gltf: "gfx/anim/gltf.js", lib: "gfx/anim/locomotion/library.js", sk: "gfx/anim/skeleton.js",
    read: "gfx/anim/layers/drop/read.js", plan: "gfx/anim/layers/drop/plan.js",
  };
  await Promise.all(Object.entries(files).map(async ([k, f]) => (M[k] = await load(f))));
  const builds = M.core.describeBuilds({ quarterback: await M.gltf.parseGlb(bytes("gfx/anim/assets/quarterback_lod1.glb"), false) }, M.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin")));
  M.theme = M.teams.resolveTheme({ playbook: "reid", seedKey: "drop", kickoff: "day", weather: { kind: "clear" } });
  const clips = M.cap.parseClips(bytes("js/gameday/assets/mocap.bin"));
  make = () => M.core.createCore({ clips, theme: M.theme, builds });
});

// A drop of `D` yards from `t0` to `t1`, sampled at the given times.
function drop({ D, t0, t1, steps, style, kind = "gun", seed = 1, every = 0.1 }) {
  const A = { x: 20, y: kind === "center" ? 39 : 35 }, E = { x: 20, y: A.y - D };
  const at = (t) => { const u = Math.max(0, Math.min(1, (t - t0) / (t1 - t0))); return { t, x: 20, y: A.y - D * u * u * (3 - 2 * u) }; };
  const dropPath = [];
  for (let i = 0; i * every < t1 - 1e-6; i++) dropPath.push(at(i * every));
  dropPath.push(at(t1));
  return {
    physics: 2, setup: { seed, los: 40 }, los: 40, formDef: { qb: kind }, qb: { ...A, attrs: {} }, qbStart: A, dropTarget: E,
    drop: { setDepth: 40 - E.y, setTime: t1 }, dropPath, hitches: [],
    clock: { snap: kind === "center" ? 0 : 0.45, dropStart: t0, dropEnd: t1, kind, style, steps },
  };
}
const GUN3 = { D: 1.6, t0: 0.5, t1: 1.63, steps: 3, style: "shuffle" };
const GUN5 = { D: 3.2, t0: 0.45, t1: 2.13, steps: 5, style: "shuffle" };
const UC5 = { D: 5.8, t0: 0.12, t1: 2.03, steps: 5, style: "crossover", kind: "center" };
const UC7 = { D: 7.3, t0: 0.12, t1: 2.43, steps: 7, style: "crossover", kind: "center" };
const plan = (o) => M.plan.planDrop(M.read.readDrop(drop(o)), 1);

test("a drop takes the steps it is called by, at an even beat", () => {
  for (const o of [GUN3, GUN5, { ...GUN5, style: "crossover" }, UC5, { ...UC5, style: "backpedal" }, UC7]) {
    const G = plan(o), what = `${o.kind || "gun"} ${o.steps} ${o.style}`;
    assert.equal(G.n, o.steps, what);
    assert.equal(G.style, o.style, what);
    assert.ok(1 / G.I > 3.1 && 1 / G.I < 4.6, `${what}: ${1 / G.I} steps a second`);
    assert.equal(G.steps[G.n - 1].f, 1, "the back foot stops him");
    assert.equal(G.steps[G.n - 1].kind, "plant");
    assert.equal(G.crossed > 0, o.style === "crossover", what);
    assert.ok(G.first > o.t0 && G.last < o.t1 + 0.2, `${what}: ${G.first}..${G.last}`);
    G.steps.forEach((st, i) => {
      assert.ok(st.t1 - st.t0 > 0.1, "a step takes time");
      if (i) { assert.notEqual(st.f, G.steps[i - 1].f); assert.ok(st.t1 > G.steps[i - 1].t1); }
      if (i > 1) assert.ok(st.t0 > G.steps[i - 2].t1, "each foot rests between steps");
    });
  }
  const G = plan(GUN3);
  assert.ok(G.steps[1].a < G.steps[0].a + 0.05, "a shuffle gathers without passing");
});

test("steps fit the path, follow the given style and vary a little by snap", () => {
  assert.ok(plan({ ...GUN3, D: 3.4, t1: 2.4 }).n > 3, "more ground and time take more steps");
  for (let seed = 1; seed <= 6; seed++) {
    assert.equal(plan({ ...UC5, style: "backpedal", seed }).style, "backpedal");
    assert.equal(plan({ ...GUN5, style: "crossover", seed }).style, "crossover");
    assert.equal(plan({ ...GUN3, style: undefined, seed }).style, "shuffle", "left to choose, short drops shuffle");
  }
  const a = plan(UC5), b = plan(UC5), c = plan({ ...UC5, seed: 9 });
  assert.deepEqual(a.times, b.times);
  assert.notDeepEqual(a.times, c.times);
});

test("the path is read by each sample's own time", () => {
  const s = drop(UC5), o = {};
  const P = M.read.readDrop(s).path;
  const i = s.dropPath.findIndex((p) => p.t > 1.01), p = s.dropPath[i - 1], q = s.dropPath[i];
  assert.ok(Math.abs(M.read.pathAt(P, (p.t + q.t) / 2, o).y - (p.y + q.y) / 2) < 0.01);
  // Uneven samples of one straight run give the same path.
  const line = (ts) => ({ ...s, dropPath: ts.map((t) => ({ t, x: 20, y: 39 - (5.8 * Math.max(0, Math.min(1, (t - 0.12) / 1.91))) })) });
  const even = M.read.readDrop(line([0, 0.12, 1, 2.03])).path, odd = M.read.readDrop(line([0, 0.12, 0.13, 0.9, 1.7, 1.71, 2.03])).path;
  for (const t of [0.3, 1.2, 1.9, 2.2]) assert.ok(Math.abs(M.read.pathAt(even, t, o).y - M.read.pathAt(odd, t, {}).y) < 1e-6);
});

test("rolls, meshes and broken records are left alone", () => {
  const { readDrop, moveBefore, movedBy } = M.read;
  const s = drop(GUN5);
  assert.equal(readDrop({ ...s, clock: { ...s.clock, style: "roll" } }), null);
  assert.equal(readDrop({ ...s, drop: { ...s.drop, mesh: 1 } }), null);
  assert.equal(readDrop({ ...s, screen: { side: 1 } }), null);
  assert.ok(readDrop({ ...s, screen: { side: 1, option: true } }));
  assert.equal(readDrop({}), null);
  assert.ok(readDrop({ ...s, dropPath: [{ t: 0 }] }).path.guess, "a broken path is guessed from its ends");
  const h = { t0: 2.3, t1: 2.8, dx: 0, dy: 0.4, kind: "hitch" };
  const H = { hitches: [null, { t0: NaN }, h] };
  assert.equal(moveBefore(H, 2.2), null, "nothing ahead of its time");
  assert.equal(moveBefore(H, 2.4), h);
  assert.ok(Math.abs(movedBy(H, 3, {}).y - 0.4) < 1e-9);
});

// ---- On a real snap.
function snap({ formation = "gunTrips", concept = "verts", moves = [], throwAt = 0 } = {}) {
  const { command, step, createSnap, autoThrowType } = M.E;
  const s = createSnap({ seed: 11, knobs: M.K.KNOBS, los: 35, ballX: 160 / 6, dir: 1, down: 1, togo: 10, formation, concept, kill: "drive", coverage: "cover3",
    ...M.O.SNAP_OPTIONS, playerEyes: true });
  command(s, { type: "set" });
  command(s, { type: "snap" });
  const all = [...s.offense, ...s.defense], frames = [];
  let k = -1, n = 0, thrown = !throwAt;
  return {
    s, frames, hide: new Set(all.filter((p) => p !== s.qb).map((p) => p.id)),
    tick() {
      n++;
      if (s.phase === "live") {
        for (const d of s.defense) d.down = 99;
        let i = -1;
        moves.forEach((m, j) => { if (s.t >= m[0] - 1e-6) i = j; });
        if (i >= 0 && (i !== k || n % 10 === 0)) { k = i; command(s, { type: "move", x: moves[i][1], y: moves[i][2], manual: true, pace: 1 }); }
        if (!thrown && s.t >= throwAt) {
          const r = s.receivers.find((x) => x.status !== "blocking");
          thrown = command(s, { type: "throw", id: r.id, throwType: autoThrowType(s, r) });
        }
      }
      step(s, DT);
      frames.push({ ph: s.phase, men: all.map((p) => [p.x, p.y, p.facing, p.vx, p.vy, p.down > 0 ? p.down : 0]), ball: [s.ball.x ?? 0, s.ball.y ?? 0, s.ball.z ?? 0, s.ball.state === "air"] });
    },
    at(t, held = false) {
      const x = Math.max(0, Math.min(frames.length - 1, t * 60 - 1)), i = Math.floor(x), f = frames[i];
      all.forEach((p, j) => ([p.x, p.y, p.facing, p.vx, p.vy, p.down] = f.men[j]));
      [s.ball.x, s.ball.y, s.ball.z, s._replayBallAir] = f.ball;
      return { t: (x + 1) / 60, step: i, fraction: x - i, phase: ["live", "air", "yac", "dead"].includes(f.ph) ? f.ph : "live", holding: held, paused: held, duration: frames.length / 60 };
    },
  };
}

function drawer(P, extra = {}) {
  const core = make();
  let now = 1;
  return (f) => {
    now += DT;
    const d = core.update({ theme: M.theme, lead: 0, scale: 1, ballScale: 1.5, hide: P.hide, now, ...extra, ...f });
    assert.equal(core.layerErrors.length, 0, core.layerErrors[0] && String(core.layerErrors[0].err.stack));
    const m = d.men.find((x) => x.id === P.s.qb.id);
    assert.ok(m.fk.gp.every(Number.isFinite), "finite pose");
    const C = m.qb, D = C.drop || null, at = (b) => M.sk.toWorld(m.frame, M.sk.P(m.fk, b));
    return { t: C.t, C, D, G: D && D.G, on: !!(D && D.on), stage: D ? D.stage : "", move: D && D.move, free: !!C.free, root: [C.X, C.Y], k: C.k,
      up: C.feet.map((ft) => !!ft.sw), feet: C.feet.map((ft) => [ft.x, ft.y]), joints: [at(1), at(14), at(24)], raw: Array.from(m.fk.gp) };
  };
}
function live(P, until, extra) {
  const draw = drawer(P, extra), out = [];
  for (let i = 0; i < 900 && P.s.phase === "live" && P.s.t < until; i++) { P.tick(); out.push(draw({ state: P.s, cut: i === 0 })); }
  return out;
}
function taped(P, from, to, { speed = 1, extra } = {}) {
  const draw = drawer(P, extra), ov = M.V.createStateOverlay(), out = [];
  const show = (t, cut, held = false) => { const tape = P.at(t, held); return draw({ state: M.V.replayViewState(P.s, tape, ov), tape, replay: true, cut, playDt: held ? 0 : DT * speed }); };
  for (let i = 0, t = from; t <= to && i < 2000; t = from + ++i * DT * speed) out.push(show(t, i === 0));
  out.show = show;
  return out;
}
const plants = (F) => { const L = []; for (let i = 1; i < F.length; i++) for (const f of [0, 1]) if (F[i - 1].up[f] && !F[i].up[f]) L.push({ f, t: F[i].t, at: F[i].feet[f] }); return L; };
function pop(F) {
  let worst = 0;
  for (let i = 2; i < F.length; i++) F[i].joints.forEach((c, j) => {
    const a = F[i - 2].joints[j], b = F[i - 1].joints[j];
    worst = Math.max(worst, Math.hypot(c[0] - 2 * b[0] + a[0], c[1] - 2 * b[1] + a[1], c[2] - 2 * b[2] + a[2]) / F[i].k);
  });
  return worst;
}
const near = (F, t) => F.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a));

test("he drops on the planned steps and hitches in the pocket", () => {
  const P = snap({ formation: "ucDoubles" }), s = P.s;
  assert.ok(s.clock, "the snap has a clock");
  const end = s.clock.dropEnd, F = live(P, end + 1.4), G = F.find((f) => f.G).G;
  assert.equal(G.style, s.clock.style);
  const L = plants(F.filter((f) => f.t <= G.done + 0.02));
  assert.deepEqual(L.map((p) => p.f), G.steps.map((st) => st.f));
  L.forEach((p, i) => assert.ok(Math.abs(p.t - G.steps[i].t1) < 0.04));
  assert.ok(pop(F.slice(5)) < 0.2, `pop ${pop(F.slice(5))}`);
  assert.equal(F[F.length - 1].stage, "pocket");
  for (const f of F) assert.ok(flat(f.joints[0], f.root) < 0.45, "hips stay near his spot");
  const h = s.hitches.find((x) => x.t0 > G.last && x.t1 < F[F.length - 1].t);
  if (h) {
    assert.ok(F.some((f) => f.move && f.move.t0 === h.t0), "the hitch is played");
    assert.ok(plants(F.filter((f) => f.t >= h.t0 && f.t <= h.t1 + 0.1)).length >= 1, "on his feet");
  }
});

test("a replay, a scrub, slow motion and a larger figure keep the same drop", () => {
  const P = snap(), s = P.s, end = s.clock.dropEnd, mid = (s.clock.dropStart + end) / 2;
  const F = live(P, end + 0.5);
  for (let i = 0; i < 900 && s.phase !== "dead"; i++) P.tick();
  const R = taped(P, 0.1, end + 0.4), G = F.find((f) => f.G).G;
  assert.deepEqual(R.find((f) => f.G).G.times, G.times);
  const same = (a, b, by, what) => { for (const i of [0, 1]) assert.ok(flat(a.feet[i], b.feet[i]) < by, `${what}: foot ${i} off by ${flat(a.feet[i], b.feet[i])}`); };
  same(near(R, mid), near(F, mid), 0.15, "replay");
  const cut = taped(P, mid, mid + 0.2);
  assert.ok(cut[0].on);
  same(cut[0], near(R, cut[0].t), 0.15, "scrub");
  const held = cut.show(cut[cut.length - 1].t, false, true), again = cut.show(cut[cut.length - 1].t, false, true);
  assert.deepEqual(again.raw, held.raw, "nothing moves while held");
  const slow = taped(P, mid - 0.2, mid + 0.1, { speed: 0.5 });
  same(near(slow, mid), near(R, mid), 0.15, "slow motion");
  const big = taped(P, 0.1, end + 0.3, { extra: { scale: 1.75, ballScale: 2.9 } });
  assert.ok(big[big.length - 1].on && plants(big).length >= 2);
  assert.ok(pop(big.slice(5)) < 0.2, `pop ${pop(big.slice(5))}`);
});

test("steered away he is handed back cleanly, and a throw takes his feet", () => {
  const probe = snap().s.clock, mid = (probe.dropStart + probe.dropEnd) / 2;
  const P = snap({ moves: [[mid, 1, 0], [mid + 1, 0, 0]] }), F = live(P, mid + 1);
  assert.ok(F.some((f) => f.on && f.t < mid));
  const out = F.filter((f) => f.free);
  assert.ok(out.length > 10 && out.every((f) => !f.on), "his own feet once out");
  assert.ok(plants(out).length >= 2, "and striding");
  assert.ok(pop(F.slice(5)) < 0.25, `pop ${pop(F.slice(5))}`);

  const Q = snap({ throwAt: probe.dropEnd + 0.5 }), T = live(Q, probe.dropEnd + 1.5);
  assert.ok(Q.s.throwInfo, "threw");
  assert.ok(T.some((f) => f.on));
  assert.ok(!T[T.length - 1].on, "the throw has his feet");
  assert.ok(pop(T.slice(5)) < 0.25, `pop ${pop(T.slice(5))}`);
});
