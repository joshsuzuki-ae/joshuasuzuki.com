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
    read: "gfx/anim/layers/drop/read.js", plan: "gfx/anim/layers/drop/plan.js", escape: "gfx/anim/layers/drop/escape.js", work: "gfx/anim/layers/drop/work.js", fake: "gfx/anim/layers/drop/fake.js",
  };
  await Promise.all(Object.entries(files).map(async ([k, f]) => (M[k] = await load(f))));
  const builds = M.core.describeBuilds({ quarterback: await M.gltf.parseGlb(bytes("gfx/anim/assets/quarterback_lod1.glb"), false) }, M.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin")));
  M.theme = M.teams.resolveTheme({ playbook: "reid", seedKey: "drop", kickoff: "day", weather: { kind: "clear" } });
  const clips = M.cap.parseClips(bytes("js/gameday/assets/mocap.bin"));
  make = () => M.core.createCore({ clips, theme: M.theme, builds });
});

// A drop of `D` yards from `t0` to `t1`, sampled at the given times.
function drop({ D, t0, t1, steps, style, kind = "gun", seed = 1, every = 0.1, setAt }) {
  const A = { x: 20, y: kind === "center" ? 39 : 35 }, E = { x: 20, y: A.y - D };
  const at = (t) => { const u = Math.max(0, Math.min(1, (t - t0) / (t1 - t0))); return { t, x: 20, y: A.y - D * u * u * (3 - 2 * u) }; };
  const dropPath = [];
  for (let i = 0; i * every < t1 - 1e-6; i++) dropPath.push(at(i * every));
  dropPath.push(at(t1));
  return {
    physics: 2, setup: { seed, los: 40 }, los: 40, formDef: { qb: kind }, qb: { ...A, attrs: {} }, qbStart: A, dropTarget: E,
    drop: { setDepth: 40 - E.y, setTime: t1 }, dropPath, hitches: [],
    clock: { snap: kind === "center" ? 0 : 0.45, dropStart: t0, dropEnd: t1, kind, style, steps, setAt },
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

// Where foot f is at t in a plan: [along, across].
function footAt(G, f, t) {
  let p = G.from[f];
  for (const st of [...G.steps, ...(G.adjust ? [G.adjust] : [])]) {
    if (st.f !== f || st.t0 > t) continue;
    if (t < st.t1) { const o = M.plan.swingAt(st, [p[0], p[1], p[2], 0, 0], st.to[0], st.to[1], (t - st.t0) / (st.t1 - st.t0), {}); p = [o.x, o.y]; break; }
    p = st.to;
  }
  const dx = p[0] - G.P.x0, dy = p[1] - G.P.y0;
  return [(dx * G.P.ux + dy * G.P.uy) / G.u, (dx * G.cx + dy * G.cy) / G.u];
}
const hipsAt = (G, t) => M.read.alongAt(G.P, t) / G.u + M.plan.bodyAt(G, t, {}).back;

test("a shuffle keeps its spread, a gap on the gather and level hips", () => {
  for (const o of [GUN3, GUN5]) for (const seed of [1, 2, 3]) {
    const G = plan({ ...o, seed }), b = {};
    let wide = 0, lo = 9, hi = 0;
    for (let t = G.steps[0].t0; t <= G.times[G.n - 2]; t += DT) {
      wide = Math.max(wide, footAt(G, 1, t)[0] - footAt(G, 0, t)[0]);
      if (t >= G.first) { const h = M.plan.bodyAt(G, t, b).h; lo = Math.min(lo, h); hi = Math.max(hi, h); }
    }
    assert.ok(wide > 0.8 && wide < 1.25, `widest ${wide}`);
    assert.ok(hi - lo < 0.05, `hips bob ${hi - lo}`);
    for (let i = 1; i < G.n; i += 2) assert.ok(G.steps[i - 1].a - G.steps[i].a > 0.1, "a gap is left on the gather");
    const t = G.first, L = footAt(G, 0, t)[0], R = footAt(G, 1, t)[0];
    assert.ok((hipsAt(G, t) - L) / (R - L) < 0.42, "the weight stays over the front leg as the back leg reaches");
  }
});

test("he opens side-on through the drop, stops long on the back leg and settles", () => {
  const deg = (r) => (r * 180) / Math.PI;
  for (const o of [GUN3, GUN5, { ...GUN5, style: "crossover" }, UC5, { ...UC5, style: "backpedal" }, UC7]) {
    const G = plan(o), what = `${o.kind || "gun"} ${o.steps} ${o.style}`;
    const chest = deg(G.chestOpen), hip = deg(G.hipOpen);
    assert.ok(chest > (o.kind ? 70 : 62) && chest < 90, `${what}: chest ${chest}`);
    assert.ok(hip > 75 && (o.style !== "crossover" || hip > 95), `${what}: hips ${hip}`);
    assert.ok(G.chestAt(G.t0 + 0.15) < G.chestOpen * 0.9, "the turn builds");
    const L = footAt(G, 0, G.last)[0], R = footAt(G, 1, G.last)[0];
    assert.ok(R - L > 0.85 && R - L < 1.25, `${what}: stop ${R - L}`);
    assert.ok((hipsAt(G, G.last + 0.22) - L) / (R - L) > 0.58, `${what}: weight on the back leg`);
    assert.ok(G.adjust && G.adjust.f === 0 && G.adjust.t0 > G.last + 0.2, `${what}: settles after a moment`);
    const t = G.adjust.t1 + 0.5, l = footAt(G, 0, t), r = footAt(G, 1, t);
    assert.ok(r[0] - l[0] < R - L - 0.1 && r[0] - l[0] < 0.9, `${what}: settled ${r[0] - l[0]}`);
    assert.ok(r[1] - l[1] > 0.2, `${what}: each foot on its own side`);
    assert.ok(footAt(G, 1, G.last)[1] > footAt(G, 0, G.last)[1], `${what}: not left crossed`);
    assert.ok((hipsAt(G, t) - l[0]) / (r[0] - l[0]) < (hipsAt(G, G.last + 0.22) - L) / (R - L), `${what}: the weight comes off the back leg`);
  }
});

test("the stop lands when the clock says he is set", () => {
  for (const o of [{ ...GUN3, t0: 0.44, t1: 1.8 }, { ...UC5, D: 5.4, t1: 2.08 }, { D: 3, t0: 0.14, t1: 1.52, steps: 3, style: "backpedal", kind: "center" }]) {
    const G = plan({ ...o, setAt: o.t1 - 0.25 });
    assert.equal(G.R.setAt, o.t1 - 0.25);
    assert.equal(G.n, o.steps);
    assert.ok(Math.abs(G.last - G.R.setAt) < 0.2, `${G.last} for ${G.R.setAt}`);
  }
  assert.equal(plan({ ...GUN5, setAt: NaN }).R.setAt, 0);
});

test("taken up in mid stride, either foot may lead in any style", () => {
  for (const style of ["shuffle", "crossover", "backpedal", undefined]) for (const [D, T] of [[0.8, 0.7], [1.3, 0.9], [1.8, 1.2], [2.6, 1.3], [3.6, 1.0], [4.5, 1.5]]) for (const lead of [0, 1]) {
    const s = drop({ D: D + 1, t0: 0.6, t1: 1 + T, style, steps: 5 });
    s.drop.fake = 0.9;
    const R = M.read.readDrop(s, 1), P = R.path, what = `${style} ${D} over ${T}, lead ${lead}`;
    const at = [0, 1].map((f) => [P.x0 + (f ? 0.15 : -0.15), P.y0 + (f === lead ? 0.25 : -0.2)]);
    const G = M.plan.planDrop(R, 1, 1, { lead, at, wait: 0.25, rem: 0 });
    assert.equal(G.steps[0].f, lead, what);
    assert.equal(G.steps[G.n - 1].f, 1, what);
    for (const st of G.steps) assert.ok([...st.to, st.t0, st.t1, st.h].every(Number.isFinite), what);
    if (style === "shuffle" && !lead && G.n > 2 && D / T < 1.6) assert.ok(G.steps[0].a < 0.2, `${what}: gathers short of the back foot`);
    for (let t = 1; t < G.done + 1; t += 0.1) assert.ok(Object.values(M.plan.bodyAt(G, t, {})).every(Number.isFinite), what);
  }
});

test("scrambles are shaped on the newer physics, by the acceleration seen", () => {
  const { softness, readEscape } = M.escape;
  assert.equal(softness({ physics: 1 }), 0);
  assert.equal(softness({}), 0);
  assert.equal(softness({ physics: 2 }), 1);
  const run = (acc, s) => {
    const Z = { vx: 0, vy: 0 }, C = { k: 1, vx: 0, vy: 0, ax: 0, ay: 0 };
    readEscape(Z, C, DT, true, s);
    for (let i = 0; i < 30; i++) { Z.vy += acc * DT; readEscape(Z, C, DT, false, s); }
    return Z;
  };
  const soft = run(9, { physics: 2 }), even = run(1, { physics: 2 });
  assert.ok(soft.drive > 0.3 && even.drive < 0.1 && soft.lead > 4.5);
  assert.equal(run(9, { physics: 1 }).soft, 0);
});

// ---- On a real snap.
function snap({ formation = "gunTrips", concept = "verts", moves = [], throwAt = 0, seed = 11, style, still = false, dir = 1 } = {}) {
  const { command, step, createSnap, autoThrowType } = M.E;
  const s = createSnap({ seed, knobs: M.K.KNOBS, los: 35, ballX: 160 / 6, dir, down: 1, togo: 10, formation, concept, kill: "drive", coverage: "cover3",
    ...M.O.SNAP_OPTIONS, playerEyes: true });
  command(s, { type: "set" });
  command(s, { type: "snap" });
  if (style && s.clock) s.clock = { ...s.clock, style };
  if (still) s.hitchN = 1e9;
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
    return { t: C.t, C, D, hip: C.hipOut - Math.PI / 2, over: !!(m.exch && m.exch.on), G: D && D.G, on: !!(D && D.on), stage: D ? D.stage : "", move: D && D.move, free: !!C.free, root: [C.X, C.Y], k: C.k,
      chest: Math.PI / 2 - C.chestOut, up: C.feet.map((ft) => !!ft.sw), feet: C.feet.map((ft) => [ft.x, ft.y]), joints: [at(1), at(14), at(24)], raw: Array.from(m.fk.gp) };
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

test("left alone after a crossover he settles into a normal base", () => {
  const P = snap({ formation: "ucDoubles", style: "crossover", still: true }), end = P.s.clock.dropEnd;
  const F = live(P, end + 1.3), G = F.find((f) => f.G).G;
  assert.equal(G.style, "crossover");
  assert.ok(Math.max(...F.map((f) => f.chest)) > 1.2, "chest well open");
  assert.ok(G.adjust);
  const stop = near(F, G.last + 0.15), set = near(F, G.adjust.t1 + 0.3);
  assert.ok(flat(...stop.feet) > flat(...set.feet) + 0.1 * G.u, "the long stop shortens");
  assert.ok(set.feet[0][0] < set.feet[1][0] - 0.12 * G.u, "front foot on its own side");
  assert.ok(set.feet[0][1] > set.feet[1][1] + 0.4 * G.u, "and ahead");
  assert.ok(pop(F.slice(5)) < 0.2, `pop ${pop(F.slice(5))}`);
  // Still braking along his path just after the stop, he keeps these feet.
  {
    const Q = snap({ formation: "ucDoubles", style: "crossover", still: true }), draw = drawer(Q);
    let f = null;
    for (let i = 0; i < 900 && Q.s.phase === "live" && !(f && f.stage === "pocket"); i++) { Q.tick(); f = draw({ state: Q.s, cut: i === 0 }); }
    assert.equal(f.stage, "pocket");
    const C = f.C, path = f.G.P, lim = 2.6 * Math.max(1, f.G.u * 0.85), left = Math.max(0, M.read.speedAt(path, C.t - 0.08));
    const ask = (ux, uy, v) => { C.vx = ux * v; C.vy = uy * v; M.work.stepDrop(C, {}, { play: Q.s }, DT, false, C.line.x); };
    ask(path.ux, path.uy, lim + left / 2 - (left > 0.1 ? 0 : 0.2));
    assert.ok(f.D.on, `braking at ${lim + left / 2} keeps his feet`);
    ask(-path.uy, path.ux, lim + 0.5);
    assert.equal(f.D.why, "fast", "carried off sideways he lets go");
  }
  // Cut into the stop, the feet stand as they did.
  for (let i = 0; i < 900 && P.s.phase !== "dead"; i++) P.tick();
  const cut = taped(P, G.last + 0.1, G.adjust.t1 + 0.3);
  for (const i of [0, 1]) {
    assert.ok(flat(cut[0].feet[i], near(F, cut[0].t).feet[i]) < 0.15, "scrub into the stop");
    assert.ok(flat(cut[cut.length - 1].feet[i], set.feet[i]) < 0.15, "and the same settle");
  }
});

test("a climb is taken in quick steps", () => {
  const P = snap({ still: true }), s = P.s, draw = drawer(P), F = [];
  let h = null, x0 = 0, y0 = 0;
  for (let i = 0; i < 900 && s.phase === "live" && s.t < s.clock.dropEnd + 1.4; i++) {
    P.tick();
    if (!h && s.t > s.clock.dropEnd + 0.2) { h = { t0: s.t, t1: s.t + 0.65, dx: 0.2, dy: 0.85, kind: "climb" }; s.hitches.push(h); x0 = s.qb.x; y0 = s.qb.y; }
    if (h) {
      const u = Math.min(1, (s.t - h.t0) / 0.65), e = u * u * (3 - 2 * u), v = (6 * u * (1 - u)) / 0.65;
      Object.assign(s.qb, { x: x0 + h.dx * e, y: y0 + h.dy * e, vx: h.dx * v, vy: h.dy * v });
    }
    F.push(draw({ state: s, cut: i === 0 }));
  }
  const C = F.filter((f) => f.t >= h.t0 - 0.02 && f.t <= h.t1 + 0.2);
  assert.ok(C.some((f) => f.move && f.move.kind === "climb"));
  assert.ok(C.every((f) => f.on), "keeps his pocket feet");
  assert.ok(plants(C).length >= 2, `${plants(C).length} steps`);
  const z = F[F.length - 1];
  assert.ok(z.feet[0][1] > z.root[1] && z.feet[1][1] < z.root[1], "set again at the end of it");
  assert.ok(pop(F.slice(5)) < 0.2, `pop ${pop(F.slice(5))}`);
});

test("a hitch that catches the settling foot in the air carries it clear of the ground", () => {
  const P = snap({ formation: "ucDoubles", style: "crossover", still: true }), s = P.s, draw = drawer(P), F = [];
  let h = null, x0 = 0, y0 = 0, S = null, from = null, high = 0;
  for (let i = 0; i < 900 && s.phase === "live" && s.t < s.clock.dropEnd + 1.4; i++) {
    P.tick();
    const L = F.length && F[F.length - 1].C.feet[0];
    if (!h && L && L.sw && L.sw.drop && L.sw.drop.adjust) {
      h = { t0: s.t, t1: s.t + 0.45, dx: 0, dy: 0.45, kind: "hitch" }; s.hitches.push(h); x0 = s.qb.x; y0 = s.qb.y; from = [L.x, L.y];
    }
    if (h) {
      const u = Math.min(1, (s.t - h.t0) / 0.45), e = u * u * (3 - 2 * u), v = (6 * u * (1 - u)) / 0.45;
      Object.assign(s.qb, { x: x0, y: y0 + h.dy * e, vx: 0, vy: h.dy * v });
    }
    const f = draw({ state: s, cut: i === 0 });
    F.push(f);
    const ft = f.C.feet[0];
    if (h && !S) S = ft.sw;
    if (S && ft.sw === S) high = Math.max(high, ft.lift / f.G.size);
  }
  assert.ok(h && S && S.cv, "the foot goes on in the air");
  assert.ok(flat(from, [S.tx, S.ty]) > 0.2, "to a new mark");
  assert.ok(high > 0.04, `lifted ${high}`);
  assert.ok(pop(F.slice(5)) < 0.2, `pop ${pop(F.slice(5))}`);
});

test("after a fake the drop waits for whoever plays it, then goes on from his feet", () => {
  const P = snap({ formation: "ucDoubles", concept: "paShot" }), s = P.s, draw = drawer(P), F = [];
  assert.ok(s.drop.fake > 0);
  let C = null, pull = 0, left = null;
  for (let i = 0; i < 900 && s.phase === "live" && s.t < s.clock.dropEnd + 0.3; i++) {
    P.tick();
    // As the exchange layer does: hold C.met out to the pull, then say it is done.
    if (C && Number.isFinite(C.met)) {
      if (!pull) pull = Math.min(Math.max(C.met, s.drop.fake) + 0.4, s.clock.dropEnd - 0.8);
      if (s.t > pull) C.fakeDone = true;
      else { C.met = Math.max(C.met, pull); C.fakeDone = false; }
    }
    const before = C && C.feet.map((ft) => [ft.x, ft.y]);
    const f = draw({ state: s, cut: i === 0 });
    C = f.C; F.push(f);
    if (f.on && !left) left = { f, before };
  }
  assert.ok(pull > 0 && left, "the drop takes over");
  assert.ok(left.f.t > pull && left.f.t < pull + 0.06, `joined at ${left.f.t} for a pull at ${pull}`);
  for (const i of [0, 1]) assert.ok(flat(left.f.feet[i], left.before[i]) < 0.3, "from where his feet were");
  const open = Math.PI / 2 - left.f.D.chest;
  assert.ok(open > 0.8 && open < 1.7, `C.drop.chest is a heading: ${open} off downfield`);
  assert.ok(plants(F.filter((f) => f.on)).length >= 2);
  assert.ok(pop(F.slice(5)) < 0.25, `pop ${pop(F.slice(5))}`);
});

test("a called screen on the measured clock takes the steps its quicker drop asks for", () => {
  const screen = (o) => M.plan.planDrop(M.read.readDrop({ ...drop(o), dropKey: "screenDrift", screen: { kind: "rb" } }), 1);
  const quick = screen({ D: 4.5, t0: 0.1, t1: 1.35, steps: 3, style: "backpedal", kind: "center" });
  assert.equal(quick.n, 5, "more ground than three steps cover");
  const deep = screen({ D: 7.6, t0: 0.1, t1: 1.8, steps: 3, style: "backpedal", kind: "center" });
  assert.equal(deep.n, 7);
  for (const G of [quick, deep, screen({ D: 3.5, t0: 0.42, t1: 1.8, steps: 3, style: "shuffle" })]) {
    assert.ok(1 / G.I > 3.1 && 1 / G.I < 4.7, `${1 / G.I} steps a second`);
    assert.ok(Math.abs(G.last - G.R.end) < 0.35, `stops at ${G.last} for ${G.R.end}`);
  }
  assert.equal(screen({ D: 0.9, t0: 0.42, t1: 1.05, steps: 1, style: "shuffle" }).n, 1);
  assert.equal(M.read.readDrop({ ...drop(UC5), physics: 1, screen: { kind: "rb" } }), null);

  for (const [concept, formation] of [["rbScreen", "ucDoubles"], ["bubbleScreen", "gunTrips"]]) {
    const P = snap({ concept, formation }), s = P.s;
    if (!s.screen || !s.screen.kind) continue;
    const F = live(P, s.clock.dropEnd + 0.8), G = F.find((f) => f.G).G;
    assert.deepEqual(plants(F.filter((f) => f.t <= G.done + 0.02)).map((p) => p.f), G.steps.map((st) => st.f), concept);
    assert.equal(F[F.length - 1].stage, "pocket", concept);
    assert.ok(pop(F.slice(5)) < 0.2, `${concept}: pop ${pop(F.slice(5))}`);
  }
});

test("after an RPO pull he steps back into the set in two steps", () => {
  const { pullOf, moveBefore, movedBy } = M.read;
  const rec = { physics: 2, hitches: [], rpoRun: { settle: { t0: 1, t1: 1.6, dy: -0.3, done: false } } };
  assert.equal(moveBefore(rec, 0.9), null, "nothing ahead of its time");
  assert.equal(moveBefore(rec, 1.1).kind, "pull");
  assert.ok(Math.abs(movedBy(rec, 2, {}).y + 0.3) < 1e-9);
  assert.equal(pullOf({ ...rec, physics: 1 }), null);
  assert.equal(pullOf({ ...rec, rpoRun: { settle: { t0: 1, t1: NaN, dy: -0.3 } } }), null);

  const P = snap({ concept: "rpoSlants" }), s = P.s;
  if (!s.rpoRun) return;
  assert.ok(M.E.command(s, { type: "pull" }));
  const all = live(P, s.drop.mesh + 1.5), h = s.rpoRun.settle;
  assert.ok(h, "pulled");
  assert.ok(all.every((f) => f.t >= h.t0 - 1e-6 || !f.on), "left alone until the pull");
  // Whoever plays the mesh over him may keep his feet a moment longer.
  const F = all.slice(Math.max(0, all.findIndex((f) => f.on)));
  assert.ok(F[0].t < h.t1, `taken up at ${F[0].t}`);
  assert.ok(F.every((f) => f.on && f.stage === "pocket"), "the pocket's feet");
  assert.equal(F[1].move.kind, "pull");
  assert.ok(pop(F) < 0.2, `pop ${pop(F)}`);
  const L = plants(F);
  assert.deepEqual(L.map((p) => p.f).sort(), [0, 1], "one step each");
  assert.ok(L[1].t < F[0].t + 0.75, `set at ${L[1].t}`);
  const z = F[F.length - 1];
  assert.ok(z.feet[0][1] > z.feet[1][1] + 0.4 * z.G.u, "front foot ahead");
  for (let i = 0; i < 900 && s.phase !== "dead"; i++) P.tick();
  const R = taped(P, h.t0 - 0.3, h.t1 + 0.6).filter((f) => f.t >= h.t1);
  assert.ok(R.every((f) => f.on), "and on the replay");
  assert.ok(taped(P, h.t1 + 0.4, h.t1 + 0.5)[0].on, "and cut into");
  assert.ok(pop(R.slice(5)) < 0.2, `pop ${pop(R.slice(5))}`);
  assert.ok(flat(...R[R.length - 1].feet) > 0.5 * z.G.u);
});

test("steering out of a hitch hands him over on the breakout", () => {
  // With every defender down a tackle can back into his way and hold his
  // feet, so take the first seed on which he hitches soon after the drop.
  let seed = 11;
  for (const last = seed + 12; seed < last; seed++) {
    const Q = snap({ seed });
    while (Q.s.phase === "live" && Q.s.t < Q.s.clock.dropEnd + 1 && !(Q.s.hitches && Q.s.hitches.length)) Q.tick();
    if (Q.s.hitches && Q.s.hitches.length) break;
  }
  const moves = [], P = snap({ moves, seed }), s = P.s, draw = drawer(P), F = [];
  let h = null, t1 = 0;
  for (let i = 0; i < 900 && s.phase === "live" && s.t < s.clock.dropEnd + 3 && !(h && s.t > h.t0 + 1); i++) {
    if (!h && s.hitches && s.hitches.length) { h = s.hitches[0]; t1 = h.t1; moves.push([h.t0 + 0.12, 1, 0]); }
    P.tick();
    F.push(draw({ state: s, cut: i === 0 }));
  }
  if (!h) return; // no hitch of his own on this snap
  assert.ok(s.free, "steered");
  assert.ok(h.t1 < t1, "the hitch is cut short");
  const out = F.filter((f) => f.free);
  assert.ok(out.length > 20 && out.every((f) => !f.on));
  assert.ok(Math.abs(out[0].t - s.free.broke) < 0.04, `handed over at ${out[0].t} for ${s.free.broke}`);
  assert.equal(out[out.length - 1].C.free.soft, 1);
  assert.ok(pop(F.slice(5)) < 0.25, `pop ${pop(F.slice(5))}`);
});

// ---- Fakes the simulation lays out (s.playAction).
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const turned = (F) => F.reduce((a, f, i) => (i ? a + wrap(f.hip - F[i - 1].hip) : a), 0);

test("a laid fake is read from its record, and a boot sets where its second leg ends", () => {
  const { laidOf, readDrop } = M.read;
  const s = drop({ D: 3, t0: 0.1, t1: 2.6, steps: 7, style: "roll", kind: "center" });
  const rec = (o = {}) => ({ kind: "boot", side: 1, rb: 7, t: 1.2, qb: { x: 20, y: 36 }, at: { x: 21, y: 35.5 }, ...o });
  const legs = [{ t0: 0.1, t1: 1.2 }, { t0: 1.2, t1: 2.6, x1: 18, y1: 33 }];
  const boot = { ...s, drop: { ...s.drop, fake: 1.2, boot: true }, bootSide: -1, dropTarget: { x: 13, y: 33 }, dropPlan: { legs }, playAction: rec() };
  const L = laidOf(boot);
  assert.equal(L.boot, -1);
  assert.equal(L.from, 1);
  assert.deepEqual(L.set, { x: 18, y: 33 });
  assert.equal(L.end, 2.6);
  assert.equal(laidOf(boot), L, "read once");
  assert.equal(readDrop(boot, 1.3), null, "no planned drop on a boot");
  const bare = laidOf({ ...boot, dropPlan: null, dropPath: null, playAction: rec({ rb: null }) });
  assert.equal(bare.id, null, "with no back");
  assert.equal(bare.path.length, 3, "a path from the three spots");
  assert.equal(laidOf({ ...boot, playAction: rec({ cross: true }) }).from, -1);
  assert.equal(laidOf({ ...boot, physics: 1 }), null);
  assert.equal(laidOf({ ...boot, playAction: rec({ t: NaN }) }), null);
  assert.equal(laidOf({ ...boot, playAction: rec({ qb: null }) }), null);
  assert.equal(laidOf({ ...boot, drop: { ...boot.drop, mesh: 1 } }), null);

  // Out of the gun the whole called count follows the fake.
  for (const [D, T] of [[1.3, 1.1], [1.6, 1.25], [1.9, 1.35]]) {
    const g = drop({ D, t0: 1.05, t1: 1.17 + T, steps: 3, style: "shuffle" });
    g.drop.fake = 1.05; g.playAction = rec({ kind: "drop", t: 1.05, qb: { x: 20, y: 35 }, at: { x: 21, y: 35.3 } });
    const R = readDrop(g, 1.17);
    assert.ok(R.laid && R.called === 3);
    const G = M.plan.planDrop(R, 1, 1, { lead: 1, at: [[19.8, 35.1], [20.2, 34.9]], wait: 0.24, rem: 0 });
    assert.equal(G.n, 3, `${D} yd over ${T} s`);
    assert.equal(G.style, "shuffle");
  }
});

test("he opens toward a laid fake and drops out of it", () => {
  for (const [formation, concept, dir] of [["ucDoubles", "paShot", 1], ["ucDoubles", "drift", -1], ["gunDoubles", "overWheel", 1], ["gunTrips", "paShot", -1]]) {
    const P = snap({ formation, concept, dir, still: true }), s = P.s, what = `${concept} ${formation}`;
    const L = M.read.laidOf(s);
    if (!L) continue;
    const F = live(P, L.end + 0.6), at = near(F, L.t), way = -L.from;
    const j = F.findIndex((f) => f.on);
    assert.ok(j > 0 && F[j].t > L.t - 0.3 && F[j].t < L.t + 1, `${what}: joined at ${j > 0 && F[j].t}`);
    assert.equal(F[F.length - 1].stage, "pocket", what);
    if (F.some((f) => f.over)) continue; // whoever plays the fake over him chooses the turn
    assert.ok(wrap(at.hip) * way > (L.under ? 1.7 : 0.2), `${what}: open ${wrap(at.hip) * way}`);
    if (L.under && way > 0) assert.ok(turned(F.slice(j - 1)) > 1.5, `${what}: spins on through, ${turned(F.slice(j - 1))}`);
    if (!L.under) assert.equal(F[j].G.n, s.clock.steps, what);
    assert.ok(pop(F.slice(5)) < 0.2, `${what}: pop ${pop(F.slice(5))}`);
  }
});

test("a bootleg spins through under center, comes round in front from the gun, and replays the same", () => {
  for (const [formation, dir] of [["ucDoubles", 1], ["iPro", -1], ["gunDoubles", 1], ["gunTrips", -1]]) {
    const P = snap({ formation, concept: "paBoot", dir }), s = P.s, what = `${formation} ${dir}`;
    const L = M.read.laidOf(s);
    if (!L) continue;
    assert.ok(L.boot && Math.abs(L.set.x - s.dropPlan.legs[1].x1) < 1e-9);
    const F = live(P, L.end + 0.6), at = near(F, L.t), way = -L.from;
    assert.ok(F.every((f) => !f.on), "no planned drop");
    const out = F.filter((f) => f.t >= L.t && f.t <= L.end);
    const over = F.some((f) => f.over);
    if (!over) {
      assert.ok(wrap(at.hip) * way > (L.under ? 1.8 : 0.2), `${what}: open ${wrap(at.hip) * way}`);
      const a = turned(out) * way;
      if (L.under) assert.ok(a > 1.8, `${what}: spins through, ${a}`);
      else if (!L.cross) assert.ok(a < -1, `${what}: back through the front, ${a}`);
      assert.ok(wrap(out[out.length - 1].hip) * -L.boot > 0.5, `${what}: hips toward the roll`);
      assert.ok(plants(out).length >= 4);
      assert.ok(pop(F.slice(5)) < 0.2, `${what}: pop ${pop(F.slice(5))}`);
    }
    if (dir < 0) continue;
    for (let i = 0; i < 900 && s.phase !== "dead"; i++) P.tick();
    const R = taped(P, 0.1, L.end + 0.3);
    assert.ok(pop(R.slice(5)) < 0.2, `${what}: replay pop ${pop(R.slice(5))}`);
    if (over) continue;
    for (const t of [L.t, L.t + 0.6, L.end]) {
      assert.ok(Math.abs(wrap(near(R, t).hip - near(F, t).hip)) < 0.25, `${what}: replay at ${t}`);
      const cut = taped(P, t, t + 0.4);
      assert.ok(Math.abs(wrap(cut[0].hip - near(R, cut[0].t).hip)) < 0.3, `${what}: scrub to ${t}`);
      assert.ok(pop(cut.slice(5)) < 0.2, `${what}: pop after a scrub ${pop(cut.slice(5))}`);
    }
  }
});

test("a throw straight out of a laid fake, and an assisted run, take him cleanly", () => {
  for (const [formation, concept, dir] of [["ucDoubles", "paBoot", -1], ["ucDoubles", "paShot", -1], ["gunDoubles", "paBoot", 1]]) {
    const t = snap({ formation, concept, dir }).s.drop.fake;
    const P = snap({ formation, concept, dir, throwAt: t + 0.05 }), s = P.s;
    if (!M.read.laidOf(s)) continue;
    const draw = drawer(P), F = [];
    for (let i = 0; i < 900 && s.phase !== "dead" && s.t < t + 1.8; i++) { P.tick(); F.push(draw({ state: s, cut: i === 0 })); }
    assert.ok(s.throwInfo, "threw");
    assert.ok(s.throwInfo.t < t + 0.7);
    assert.ok(F.every((f) => !f.on), `${concept}: no drop before a throw at ${s.throwInfo.t}`);
    if (!F.some((f) => f.over)) assert.ok(pop(F.slice(5)) < 0.25, `${concept}: pop ${pop(F.slice(5))}`);
  }
  // Beneath a throw laid over him, with his back to the field.
  const S = (x) => ({ x, v: 0 }), th = { full: true, eH: 2.6, t: -0.4 };
  const C = { th, t: 1.5, hip: S(4), chest: S(4.2) }, B = { L: { boot: -1 }, w: 1 };
  assert.ok(M.fake.driveFake(B, C, 0, 0, DT));
  assert.ok(th.eH < 0, "round the way a throw turns");
  for (let i = 0; i < 10; i++) M.fake.driveFake(B, C, 0, 0, DT);
  assert.ok(C.hip.x > 4 && Math.abs(C.chest.x - C.hip.x - 0.2) < 1e-9);
  C.th = { full: true, eH: 2.6, t: -0.05 };
  M.fake.driveFake(B, C, 0, 0, DT);
  assert.equal(C.th.eH, 2.6, "too late to change");

  const P = snap({ still: true }), s = P.s, draw = drawer(P), F = [];
  let ran = false;
  for (let i = 0; i < 900 && s.phase === "live" && s.t < s.clock.dropEnd + 1.2; i++) {
    if (!ran && s.t > s.clock.dropEnd + 0.1) ran = M.E.command(s, { type: "run" });
    P.tick(); F.push(draw({ state: s, cut: i === 0 }));
  }
  assert.ok(ran && s.free, "an assisted run");
  const out = F.filter((f) => f.free);
  assert.ok(out.length > 20 && out.every((f) => !f.on));
  assert.ok(pop(F.slice(5)) < 0.25, `pop ${pop(F.slice(5))}`);
});
