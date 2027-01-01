"use strict";

// Running shaped by how hard a player drives (qb/gfx/anim/locomotion/gait-drive.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const TOP = 10, A0 = 8.9, DEG = 180 / Math.PI;

let A, D, lib;
test.before(async () => {
  const L = await load("gfx/anim/locomotion/library.js");
  [A, D] = await Promise.all(["animator", "gait-drive"].map((f) => load(`gfx/anim/locomotion/${f}.js`)));
  lib = L.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin"));
});

const leanOf = (g) => Math.atan2((g[26] + g[56] - g[38] - g[68]) / 2, (g[25] + g[55] - g[37] - g[67]) / 2) * DEG;
const input = (o = {}) => Object.assign(D.createGaitInput(), { w: 1, top: TOP, accel: A0, measured: true }, o);

// Drives off from `v0` under a = A0 (1 - v / S) and samples every frame.
function run({ fps = 60, scale = 1, effort = 1, cap = 99, v0 = 0, secs = 4, gait = input(), stance = 0, wait = 0, each } = {}) {
  const a = A.createAnimator(lib, { seed: 3, scale }), dt = 1 / fps, out = [];
  const inp = { x: 0, y: 0, vx: v0, vy: 0, face: 0, flags: stance, gait };
  if (!v0) for (let i = 0; i < 10; i++) a.update(inp, dt);
  inp.flags = 0;
  for (let i = 0; i < wait * fps; i++) a.update(inp, dt);
  for (let i = 1; i <= secs * fps; i++) {
    const v = inp.vx, acc = effort * A0 * Math.max(0, 1 - v / (TOP * 1.026));
    inp.vx = Math.min(cap, v + acc * dt); inp.x += inp.vx * dt;
    a.update(inp, dt);
    if (each) each(a, inp, i / fps);
    const g = a.body.fk.gp;
    out.push({ t: i / fps, v: inp.vx, lean: leanOf(g), hand: g[32] - g[26], high: Math.max(g[31] + g[34], g[61] + g[64]) / 2 - g[19], cad: a.sel.st.freq * 2, state: a.state, drive: a.gait.drive });
  }
  return out;
}
const span = (o, f) => o.filter(f);
const mean = (o, k) => o.reduce((s, r) => s + r[k], 0) / o.length;
const swing = (o) => Math.max(...o.map((r) => r.hand)) - Math.min(...o.map((r) => r.hand));

test("a drive through 6 yd/s leans, steps quicker and swings further than a cruise there", () => {
  const drive = span(run({ v0: 3 }), (r) => r.v > 5.3 && r.v < 7);
  const cruise = span(run({ v0: 6, cap: 6, secs: 2 }), (r) => r.t > 1);
  assert.ok(mean(drive, "lean") > mean(cruise, "lean") + 15, `${mean(drive, "lean")} ${mean(cruise, "lean")}`);
  assert.ok(mean(drive, "cad") > mean(cruise, "cad") + 0.3, `${mean(drive, "cad")} ${mean(cruise, "cad")}`);
  assert.ok(swing(drive) > swing(cruise) + 0.15, `${swing(drive)} ${swing(cruise)}`);
  const half = span(run({ v0: 3, effort: 0.45, secs: 5 }), (r) => r.v > 5.3 && r.v < 7);
  assert.ok(mean(half, "lean") < mean(drive, "lean") - 5 && mean(half, "lean") > mean(cruise, "lean") + 2, `${mean(half, "lean")}`);
});

test("the lean of a start lasts past a second and is gone at a sprint", () => {
  const o = run({ stance: A.FLAG.STANCE_WR, wait: 0.3, gait: input({ hold: 0.3 }) });
  const at = (t) => mean(span(o, (r) => Math.abs(r.t - t) < 0.15), "lean");
  assert.equal(o[20].state, "start");
  assert.ok(at(0.5) > 34 && at(0.5) < 55, `${at(0.5)}`);
  assert.ok(at(1.4) > 24, `${at(1.4)}`);
  assert.ok(at(3.5) < 18, `${at(3.5)}`);
  const cad = mean(span(o, (r) => r.state === "run" && r.t < 1.8), "cad");
  assert.ok(cad > 3.7 && cad < 4.4, `${cad}`);
  const high = Math.max(...span(o, (r) => r.t > 0.3 && r.t < 1.5).map((r) => r.high));
  assert.ok(high < -0.1, `hand ${high} against the head`);
});

test("braking sits the hips down and tips the chest back", () => {
  const stop = (gait) => {
    const a = A.createAnimator(lib, { seed: 3 }), inp = { x: 0, y: 0, vx: 7, vy: 0, face: 0, flags: 0, gait }, o = [];
    for (let i = 0; i < 150; i++) {
      if (i > 60) inp.vx = Math.max(0, inp.vx - 5 / 60);
      inp.x += inp.vx / 60; a.update(inp, 1 / 60);
      const g = a.body.fk.gp;
      o.push({ v: inp.vx, lean: leanOf(g), hip: g[4] });
    }
    return span(o, (r) => r.v > 1 && r.v < 3.5);
  };
  const on = stop(input()), off = stop(input({ measured: false }));
  assert.ok(mean(on, "lean") < 2 && mean(on, "lean") < mean(off, "lean") - 5, `${mean(on, "lean")} ${mean(off, "lean")}`);
  assert.ok(mean(on, "hip") < mean(off, "hip") - 0.04, `${mean(on, "hip")} ${mean(off, "hip")}`);
});

test("turning the gait off in the middle of a stop eases the posture away", () => {
  const a = A.createAnimator(lib, { seed: 3 }), inp = { x: 0, y: 0, vx: 7, vy: 0, face: 0, flags: 0, gait: input() };
  let was = 0, most = 0, jump = 0;
  for (let i = 0; i < 200; i++) {
    if (i > 60) inp.vx = Math.max(0, inp.vx - 5 / 60);
    if (i === 110) inp.gait.w = 0;
    inp.x += inp.vx / 60; a.update(inp, 1 / 60);
    most = Math.max(most, a.gait.sit); jump = Math.max(jump, Math.abs(a.gait.sit - was)); was = a.gait.sit;
  }
  assert.ok(most > 0.5 && jump < 0.12, `${most} ${jump}`);
  assert.equal(a.gait.on, false);
});

test("inp.gait.cadence scales the steps, with the drive on or off", () => {
  const cad = (o) => mean(span(run({ v0: 5, cap: 5, secs: 1, gait: input(o) }), (r) => r.t > 0.5), "cad");
  for (const w of [1, 0]) {
    const k = cad({ w, cadence: 1.3 }) / cad({ w });
    assert.ok(Math.abs(k - 1.3) < 0.02, `${k}`);
  }
});

test("a sprint runs as it did without the gait input", () => {
  const tail = (o) => span(o, (r) => r.t > 1);
  const on = tail(run({ v0: 9.5, cap: 9.5, secs: 2 })), off = tail(run({ v0: 9.5, cap: 9.5, secs: 2, gait: null }));
  assert.ok(Math.abs(mean(on, "cad") - mean(off, "cad")) < 0.02);
  assert.ok(Math.abs(mean(on, "lean") - mean(off, "lean")) < 0.5);
});

test("the drive reads the same at any frame rate and scale, and holds on an empty step", () => {
  const ref = mean(span(run({ v0: 3, secs: 1.5 }), (r) => r.t > 0.8), "drive");
  for (const [fps, scale] of [[20, 1], [144, 1], [240, 1], [60, 1.14], [60, 1.75]]) {
    const o = run({ v0: 3, secs: 1.5, fps, scale, each: (a, inp, t) => {
      assert.ok(a.body.fk.gp.every(Number.isFinite));
      if (Math.abs(t - 1) < 0.5 / fps) {
        const J = a.joints(new Float32Array(57)), d = a.gait.drive;
        a.update(inp, 0);
        assert.equal(a.gait.drive, d);
        assert.deepEqual(a.joints(new Float32Array(57)), J);
      }
    } });
    const d = mean(span(o, (r) => r.t > 0.8), "drive");
    assert.ok(Math.abs(d - ref) < 0.08, `${fps} fps x${scale}: ${d} against ${ref}`);
  }
});

test("a cut into a known drive lands in it, and braking lets go", () => {
  const a = A.createAnimator(lib, { seed: 3 }), inp = { x: 0, y: 0, vx: 5, vy: 0, face: 0, flags: 0, gait: input({ known: 4.5 }) };
  a.update(inp, 1 / 60);
  assert.ok(a.gait.drive > 0.6 && leanOf(a.body.fk.gp) > 28, `${a.gait.drive} ${leanOf(a.body.fk.gp)}`);
  for (let i = 0; i < 24; i++) { inp.vx -= 5 / 60; inp.x += inp.vx / 60; a.update(inp, 1 / 60); }
  assert.ok(a.gait.drive < 0.1, `${a.gait.drive}`);
  a.reset(); inp.gait.known = NaN; inp.vx = 9; a.update(inp, 1 / 60);
  assert.equal(a.gait.drive, 0);
});

test("the core gives the gait to runners and leaves linemen and the quarterback alone", async () => {
  const [core, cap, gltf, themes, plays] = await Promise.all(["gfx/anim/core.js", "js/gameday/captured.js", "gfx/anim/gltf.js", "js/render/teams.js", "../scripts/gfx-preview/plays.js"].map(load));
  const builds = core.describeBuilds({ receiver: await gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) }, lib);
  const theme = themes.resolveTheme({ playbook: "reid", seedKey: "gait", kickoff: "day", weather: { kind: "clear" } });
  const c = core.createCore({ clips: cap.parseClips(bytes("js/gameday/assets/mocap.bin")), theme, builds, layers: ["loco"] });
  const P = plays.PLAYS[0], d = plays.createPlay(JSON.parse(fs.readFileSync(path.join(__dirname, `fixtures/first-snaps/${P.date}.json`), "utf8")), { ...P, pre: 0.05 });
  let most = 0;
  for (let i = 0; i < 90; i++) {
    d.tick();
    const o = c.update({ state: d.state, theme, now: 1 + i / 60, cut: i === 0 });
    for (const m of o.men) {
      if (!m.anim) continue;
      const p = m.it.p;
      if (p === d.state.qb || p.pos === "OL" || p.pos === "DL") assert.equal(m.anim.gait.on, false, p.id);
      else most = Math.max(most, m.anim.gait.drive);
    }
  }
  assert.deepEqual(c.layerErrors, []);
  assert.ok(most > 0.5, `${most}`);
});

test("a sliver of time after a frame does not end a start early", () => {
  let starts = 0;
  for (const [stance, effort] of [[A.FLAG.STANCE_WR, 1], [A.FLAG.STANCE_WR, 0.85], [A.FLAG.STANCE_LOW, 1], [A.FLAG.STANCE_LOW, 0.85]]) {
    run({ stance, effort, secs: 1.5, wait: 0.3, gait: input({ hold: 0.3 }), each: (a, inp, t) => {
      if (a.state !== "start") return;
      starts++;
      a.update(inp, 5e-5);
      assert.equal(a.state, "start", `${stance} ${effort} at ${t}`);
    } });
  }
  assert.ok(starts > 60, `${starts}`);
});
