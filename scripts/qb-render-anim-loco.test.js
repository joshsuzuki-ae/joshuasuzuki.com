"use strict";

// Locomotion in the new renderer (qb/gfx/anim/locomotion/, layers/loco.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

let L, A, S, lib, file;
test.before(async () => {
  [L, A, S] = await Promise.all(["library", "animator", "steer"].map((f) => load(`gfx/anim/locomotion/${f}.js`)));
  file = bytes("gfx/anim/locomotion/assets/locomotion.bin");
  lib = L.parseLibrary(file);
});

test("the library is compact and still reads the plain layout", () => {
  assert.ok(file.byteLength < 1.2e6, `${file.byteLength} bytes`);
  for (const k of ["Q", "X", "clips", "byName", "sets"]) assert.ok(lib[k], k);
  for (const n of ["ready", "run", "sprint", "backpedal", "shuffle_l", "cut90", "cut90~", "run_carry"]) assert.ok(lib.byName[n], n);

  // The same motion written plainly.
  const hl = new DataView(file).getUint32(4, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(file, 8, hl)));
  delete head.pack;
  const json = new TextEncoder().encode(JSON.stringify(head)), at = 8 + json.length + ((4 - (json.length % 4)) % 4);
  const N = head.frames, K = 104, plain = new ArrayBuffer(at + N * 40 + N * K * 2), dv = new DataView(plain);
  dv.setUint32(0, 0x4c4f434f); dv.setUint32(4, json.length, true);
  new Uint8Array(plain, 8, json.length).set(json);
  new Float32Array(plain, at, N * 10).set(lib.X);
  const Qs = new Int16Array(plain, at + N * 40, N * K);
  for (let f = 0; f < N; f++) for (let k = 0; k < K; k++) Qs[f * K + k] = Math.round(lib.Q[f * 112 + 4 + k] * 32767);
  const a = L.parseLibrary(plain), b = L.parseLibrary(L.compactLibrary(plain));
  assert.deepEqual(Object.keys(a), Object.keys(b));
  assert.deepEqual(a.clips.map((c) => c.name), lib.clips.map((c) => c.name));
  assert.equal(L.describeSets(a), L.describeSets(b));
  let qe = 0, xe = 0;
  for (let i = 0; i < a.Q.length; i++) qe = Math.max(qe, Math.abs(a.Q[i] - b.Q[i]));
  for (let i = 0; i < a.X.length; i++) xe = Math.max(xe, Math.abs(a.X[i] - b.X[i]));
  assert.ok(qe < 1e-4 && xe < 1e-3, `${qe} ${xe}`);
});

// A defender watching -x who backs away along +x, faster and faster.
function bail(fps, scale = 1) {
  const a = A.createAnimator(lib, { seed: 3, scale }), steer = S.createSteerInput();
  Object.assign(steer, { on: true, watch: Math.PI, cover: true });
  const dt = 1 / fps, seen = new Set(), J = new Float32Array(57), hist = [];
  let x = 0, v = 0, fastest = 0, pop = 0;
  for (let i = 0; i < 3 * fps; i++) {
    const t = i * dt;
    v = t < 1 ? Math.min(2.5, t * 5) : Math.min(8, v + 8 * dt);
    x += v * dt;
    const was = a.heading;
    a.update({ x: x * scale, y: 0, vx: v * scale, vy: 0, face: Math.PI, flags: 0, steer }, dt);
    seen.add(a.state);
    if (i) fastest = Math.max(fastest, Math.abs(wrap(a.heading - was)) / dt);
    a.joints(J); hist.push(Float32Array.from(J));
    if (i > 3) for (let k = 3; k < 57; k += 3) {
      const [p, q, r] = hist.slice(-3);
      pop = Math.max(pop, Math.hypot(r[k] - 2 * q[k] + p[k], r[k + 1] - 2 * q[k + 1] + p[k + 1], r[k + 2] - 2 * q[k + 2] + p[k + 2]) / scale);
    }
  }
  assert.ok(J.every(Number.isFinite));
  return { a, seen, fastest, pop };
}

test("a defender backpedals, then flips his hips and runs", () => {
  for (const [fps, scale] of [[60, 1], [20, 1], [144, 1], [60, 1.75]]) {
    const { a, seen, fastest, pop } = bail(fps, scale);
    assert.ok(seen.has("backpedal") && seen.has("turn") && seen.has("run"), [...seen].join());
    assert.ok(Math.abs(wrap(a.heading)) < 0.4, `heading ${a.heading}`);
    assert.ok(fastest < 12, `turned at ${fastest}`);
    if (fps === 60) assert.ok(pop * 91.44 < 20, `pop ${pop * 91.44} cm`);
  }
});

test("a cut into a sprint starts facing the way he runs", () => {
  const a = A.createAnimator(lib), steer = S.createSteerInput();
  Object.assign(steer, { on: true, watch: -Math.PI / 2, cover: true });
  a.update({ x: 0, y: 0, vx: 0, vy: 8, face: -Math.PI / 2, flags: 0, steer }, 0);
  assert.ok(Math.abs(wrap(a.heading - Math.PI / 2)) < 0.4);
  assert.equal(a.state, "run");
});

test("a step of no time in mid-stride leaves the legs sound", () => {
  const a = A.createAnimator(lib, { seed: 3 }), steer = S.createSteerInput(), J = new Float32Array(57);
  Object.assign(steer, { on: true, watch: Math.PI, cover: true });
  const inp = { x: 0, y: 0, vx: 0, vy: 0, face: Math.PI, flags: 0, steer };
  for (let i = 0; i < 120; i++) {
    inp.vx = 2 + i * 0.05; inp.vy = 1.5; inp.x += inp.vx / 60; inp.y += inp.vy / 60;
    a.update(inp, 1 / 60);
    a.update(inp, 0);
    a.joints(J);
    assert.ok(J.every(Number.isFinite), `step ${i}`);
  }
});

test("the loco layer drives a live snap without errors", async () => {
  const [core, cap, gltf, themes, plays] = await Promise.all(["gfx/anim/core.js", "js/gameday/captured.js", "gfx/anim/gltf.js", "js/render/teams.js", "../scripts/gfx-preview/plays.js"].map(load));
  const builds = core.describeBuilds({ receiver: await gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) }, lib);
  const theme = themes.resolveTheme({ playbook: "reid", seedKey: "loco", kickoff: "day", weather: { kind: "clear" } });
  const c = core.createCore({ clips: cap.parseClips(bytes("js/gameday/assets/mocap.bin")), theme, builds, layers: ["loco"] });
  const P = plays.PLAYS[0], d = plays.createPlay(JSON.parse(fs.readFileSync(path.join(__dirname, `fixtures/first-snaps/${P.date}.json`), "utf8")), { ...P, pre: 0.05 });
  let mine = 0, o;
  for (let i = 0; i < 100; i++) {
    d.tick();
    o = c.update({ state: d.state, theme, now: 1 + i / 60, cut: i === 0 });
    mine += o.men.filter((m) => m.layer === "loco").length;
  }
  assert.deepEqual(c.layerErrors, []);
  assert.ok(mine > 100, `${mine}`);
  assert.ok(o.men.every((m) => m.fk.gp.every(Number.isFinite)));
  assert.ok(!o.men.some((m) => m.it.p === d.state.qb && m.layer === "loco"));
});

// Runs along +x at `v`, bending left at `rate` rad/s between 1 and 1.6 s.
function stride({ effort = 1, carry = false, style = 5, slot = -1, rate = 0, fps = 60, scale = 1, v = 7 } = {}) {
  const a = A.createAnimator(lib, { seed: 3, scale, shots: false }), steer = S.createSteerInput();
  Object.assign(steer, { on: true, cover: false, effort, carry, style, slot });
  const dt = 1 / fps, out = { low: 9, bank: 0, lean: 0, swing: 0, n: 0, hist: [], pop: 0 };
  let x = 0, y = 0, h = 0, lo = 9, hi = -9;
  for (let i = 0; i < 2 * fps; i++) {
    const t = i * dt;
    if (t > 1 && t < 1.6) h += rate * dt;
    const vx = Math.cos(h) * v, vy = Math.sin(h) * v;
    x += vx * dt; y += vy * dt; steer.watch = h;
    a.update({ x: x * scale, y: y * scale, vx: vx * scale, vy: vy * scale, face: h, flags: carry ? A.FLAG.BALL : 0, steer }, dt);
    const g = a.body.fk.gp, cx = (g[24] + g[54]) / 2 - g[3], cy = (g[25] + g[55]) / 2 - g[4], cz = (g[26] + g[56]) / 2 - g[5];
    assert.ok(g.every(Number.isFinite));
    if (t > 1) { out.low = Math.min(out.low, g[4]); out.bank = Math.max(out.bank, Math.atan2(cx, cy)); }
    if (t > 0.8) { out.lean += Math.atan2(cz, cy); out.n++; lo = Math.min(lo, g[32] - g[26]); hi = Math.max(hi, g[32] - g[26]); }
    out.hist.push(a.joints(new Float32Array(57)));
    if (i > 3) {
      const [p, q, r] = out.hist.slice(-3);
      for (let k = 3; k < 57; k += 3) out.pop = Math.max(out.pop, Math.hypot(r[k] - 2 * q[k] + p[k], r[k + 1] - 2 * q[k + 1] + p[k + 1], r[k + 2] - 2 * q[k + 2] + p[k + 2]) / scale);
    }
  }
  out.lean /= out.n; out.swing = hi - lo;
  return out;
}

test("a hard bend drops the hips and banks the body into it", () => {
  const plain = stride({ effort: 0, rate: 1.8 }), hard = stride({ rate: 1.8 });
  assert.ok(hard.low < plain.low - 0.03, `${hard.low} ${plain.low}`);
  assert.ok(hard.bank > plain.bank + 0.05, `${hard.bank} ${plain.bank}`);
  assert.ok(hard.pop * 91.44 < 20, `pop ${hard.pop * 91.44} cm`);
  for (const [fps, scale] of [[20, 1], [144, 1.75]]) {
    const o = stride({ rate: 1.8, fps, scale });
    assert.ok(Math.abs(o.low - hard.low) < 0.06 && Math.abs(o.bank - hard.bank) < 0.12, `${fps} fps: ${o.low} ${o.bank}`);
  }
});

test("players run in their own way and carriers run harder", () => {
  const runs = [0, 1, 2, 3, 4].map((slot) => stride({ slot }));
  const spread = (k) => Math.max(...runs.map((r) => r[k])) - Math.min(...runs.map((r) => r[k]));
  assert.ok(spread("lean") > 0.03 && spread("swing") > 0.04, `${spread("lean")} ${spread("swing")}`);
  assert.equal(stride({ slot: 1 }).lean, runs[1].lean);
  const free = runs[1], ball = stride({ slot: 1, carry: true });
  assert.ok(ball.lean > free.lean + 0.05 && ball.low < free.low, `${ball.lean} ${free.lean}`);
  assert.ok(ball.swing > free.swing, `${ball.swing} ${free.swing}`);
});

test("a break on a route the coverage decides is not told early", async () => {
  const { createBreakHint, routeBreak } = await load("gfx/anim/route.js");
  const p = { side: "O", pos: "WR", status: "route", x: 0, y: 4, vx: 0, vy: 9, home: { x: 0, y: 0 }, routeKey: "dig",
    route: { key: "dig", idx: 0, pts: [{ x: 0, y: 12 }, { x: -20, y: 12 }] } };
  const s = { phase: "live", t: 1 };
  const h = routeBreak(createBreakHint(), p, s, false, 10);
  assert.ok(h && h.sure && h.plain && h.ahead === 8 && h.turn > 1.5 && h.stem === 12);
  assert.equal(routeBreak(createBreakHint(), p, s), null);
  p.route.pts[0].settleVsZone = true;
  const sits = routeBreak(createBreakHint(), p, s, false, 10);
  assert.ok(!sits.sure && !sits.plain);
  p.route.pts[0].settleVsZone = false;
  p.route.vsMan = "out";
  assert.equal(routeBreak(createBreakHint(), p, s, false, 10), null);
  assert.equal(routeBreak(createBreakHint(), p, s, true, 10), null);
});

test("feet whose history is dropped take up a reset stride at once", () => {
  const go = (steady) => {
    const a = A.createAnimator(lib, { seed: 3, shots: false, steady }), dt = 1 / 60;
    let x = 0;
    const step = () => { x += 6 * dt; a.update({ x, y: 0, vx: 6, vy: 0, face: 0, flags: 0 }, dt); };
    for (let i = 0; i < 60; i++) step();
    a.sel.st.phase = (a.sel.st.phase + 0.5) % 1;
    a.inertia.fresh = true; a.inertia.live = 0;
    for (const F of a.body.feet) { F.seen = false; F.on = false; F.grip = false; F.step = -1; F.lift = 0; F.o.fill(0); F.ov.fill(0); F.vx = F.vz = 0; }
    step();
    return a.joints(new Float32Array(57));
  };
  const p = go(true), q = go(false);
  for (let k = 3; k < 57; k++) assert.ok(Math.abs(p[k] - q[k]) < 0.03, `${k}: ${p[k]} ${q[k]}`);
});
