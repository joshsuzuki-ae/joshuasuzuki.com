"use strict";

// Pass sets and free rushers (qb/gfx/anim/pairs/fight/set.js, qb/gfx/anim/layers/rush/).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const DT = 1 / 60;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

const M = {};
test.before(async () => {
  const files = {
    set: "gfx/anim/pairs/fight/set.js", rig: "gfx/anim/pairs/rig.js", read: "gfx/anim/layers/rush/read.js",
    carry: "gfx/anim/layers/rush/carry.js", shape: "gfx/anim/layers/trench/shape.js",
  };
  await Promise.all(Object.entries(files).map(async ([k, f]) => (M[k] = await load(f))));
});

const still = { x: 0, y: 0, vx: 0, vy: 0, yaw: 0, foes: [], around: [] };
// Left foot ahead of the right, and how far apart they stand.
function base(P) {
  const [L, R] = M.rig.SIDES.map((S) => P.p[S.ball]), c = Math.cos(P.yaw), s = Math.sin(P.yaw);
  const dx = L[0] - R[0], dy = L[1] - R[1];
  return { ahead: dx * c + dy * s, wide: Math.abs(-dx * s + dy * c) };
}

test("a tackle sets with his outside foot back, a guard squarer and lower", () => {
  const s = { ballX: 26 };
  assert.equal(M.read.setOf({ pos: "OL", label: "LT", x: 23 }, s), "tackle");
  assert.equal(M.read.setOf({ pos: "OL", label: "RG", x: 27 }, s), "guard");
  assert.equal(M.read.setOf({ pos: "RB", label: "RB", x: 26 }, s), "back");
  const stand = (role, out) => {
    const S = M.set.createSet({ seed: 4, deal: { n: 0, o: 0 }, role, out });
    let ahead = 0, hip = 0, n = 0;
    for (let i = 0; i < 150; i++) {
      const P = S.step(still);
      if (i > 60) { ahead += base(P).ahead; hip += P.p[1][2]; n++; }
    }
    return { ahead: ahead / n, hip: hip / n };
  };
  const lt = stand("tackle", M.read.outOf({ label: "LT" }, s)), rt = stand("tackle", M.read.outOf({ label: "RT" }, s)), g = stand("guard", 1);
  assert.ok(rt.ahead > 0.12 && lt.ahead < -0.12, `inside foot leads: ${rt.ahead}, ${lt.ahead}`);
  assert.ok(Math.abs(g.ahead) < Math.abs(lt.ahead) - 0.05, "a guard stands squarer");
  assert.ok(g.hip < lt.hip, "and lower");
});

test("a deep kick slide keeps the feet apart and planted", () => {
  for (const role of ["tackle", "guard"]) {
    const S = M.set.createSet({ seed: 7, role, out: -1 });
    let x = 0, y = 0, slide = 0, n = 0, was = null, narrow = 9;
    for (let i = 0; i < 150; i++) {
      const k = Math.min(1, i / 20, (150 - i) / 30), vx = -3.6 * k, vy = -1.2 * k;
      x += vx * DT; y += vy * DT;
      const P = S.step({ x, y, vx, vy, yaw: 0, around: [], foes: [{ id: "d", x: x + 4, y: y - 0.5, vx, vy, kind: "own", P: null }] });
      const [L, R] = M.rig.SIDES.map((S2) => P.p[S2.ball]);
      narrow = Math.min(narrow, -(L[0] - R[0]) * Math.sin(P.yaw) + (L[1] - R[1]) * Math.cos(P.yaw));
      for (const s of M.rig.SIDES) if (was && P.planted[s.i] && was.on[s.i]) { slide += Math.hypot(P.p[s.ball][0] - was.p[s.i][0], P.p[s.ball][1] - was.p[s.i][1]) / DT; n++; }
      was = { on: P.planted.slice(), p: M.rig.SIDES.map((s) => P.p[s.ball].slice()) };
    }
    assert.ok(narrow > 0.05, `${role}: feet ${narrow} apart`);
    assert.ok(n > 20 && slide / n < 0.15, `${role}: slide ${slide / n}`);
  }
});

test("a beaten blocker turns after the man who beat him", () => {
  const run = (vx) => {
    const S = M.set.createSet({ seed: 2, role: "tackle", out: 1, beaten: "d", ago: 0.2 });
    const foe = { id: "d", x: -1.5, y: 1, vx: -4, vy: 0, kind: "free", P: null, pass: true };
    let x = 0, most = 0, spin = 0, was = null;
    for (let i = 0; i < 90; i++) {
      x += vx * DT; foe.x = vx > 0 ? Math.max(-4, foe.x + foe.vx * DT) : foe.x + foe.vx * DT;
      const P = S.step({ ...still, x, vx, foes: [foe] });
      if (was !== null) spin = Math.max(spin, Math.abs(wrap(P.yaw - was)) / DT);
      was = P.yaw;
      most = Math.max(most, S.chasing);
    }
    return { off: Math.abs(wrap(S.pose.yaw - Math.atan2(foe.y, foe.x - x))), most, spin };
  };
  const chase = run(-3);
  assert.ok(chase.off < 0.5 && chase.most > 0.5, `chases: ${chase.off} off, run ${chase.most}`);
  // Sent back the other way he keeps his chest to him.
  const back = run(3);
  assert.ok(back.off < 0.5 && back.most < 0.3, `going away: ${back.off} off, run ${back.most}`);
  for (const r of [chase, back]) assert.ok(r.spin < 8, `spins at ${r.spin}`);
});

test("wins are read at the moment drawn", () => {
  const d = { id: "d", rush: { phase: "free", blockerId: "a", shedAt: 2, engagedT: 1, winT: 1 } }, a = { id: "a" };
  const s = { phase: "live", t: 3, tape: true, blocks: [{ by: "a", on: "d", t0: 1, t1: 2, kind: "pass" }] };
  assert.equal(M.read.wonAt(s, d, 1.5), -1);
  assert.ok(M.read.heldAt(s, d, 1.5));
  assert.equal(M.read.wonAt(s, d, 2.5), 2);
  assert.equal(M.read.beatenOf(s, d, 2.5), "a");
  assert.equal(M.read.wonAt({ ...s, throwInfo: { t: 1.8 } }, d, 2.5), -1, "let go after the throw");
  assert.ok(M.read.beat({ ...s, tape: false, t: 2.2 }, a, d, null));
  // Older snaps keep no record.
  const old = { phase: "live", t: 2 };
  assert.ok(M.read.beat(old, a, d, null));
  assert.ok(!M.read.beat(old, a, { id: "d", rush: { phase: "free", blockerId: null, engagedT: 0.5, winT: 3 } }, null), "a screen release is no win");
});

// A rusher on his own, carried along a path toward a quarterback at (0, 0).
function rusher(rush, pos = "EDGE") {
  const C = M.carry, p = { id: "d", pos, x: 5, y: 8, rush: { phase: "free", blockerId: null, ...rush } };
  const s = { phase: "live", t: 0, los: 8, ballX: 0, blocks: [] };
  const m = { id: "d", it: { p, pose: {} }, intent: { x: 5, y: 8, vx: 0, vy: 0, speed: 0 }, frame: { k: 1 }, anim: { turnRate: 0 } };
  const W = C.createField(), R = C.createRush(p, s), o = { heavy: 1, j0: 0, j1: 0, j2: 0 };
  let first = true;
  const go = (n, each) => {
    for (let i = 0; i < n; i++) {
      s.t += DT;
      each(m.intent, s.t);
      m.intent.speed = Math.hypot(m.intent.vx, m.intent.vy);
      C.readField(W, s, s.t); C.seeQb(W, 0, 0, 0, 0);
      C.trackRush(R, m, s, W, DT, first, null);
      C.carryRush(R, m, o, W, s, Math.atan2(m.intent.vy, m.intent.vx), m.intent.speed, 1, 1, 0, DT, first);
      first = false;
    }
    return R;
  };
  return { R, s, m, go };
}
const down = (I) => { I.vx = 0; I.vy = -5; I.y += I.vy * DT; };

test("a speed rusher bends toward the quarterback and an inside rusher stays square", () => {
  const edge = rusher({ edge: true, move: "speed" });
  edge.s.t = 0.8; edge.m.intent.y = 7;
  edge.go(40, down);
  // Going down the field with the quarterback on his right.
  assert.ok(edge.R.tilt < -0.1, `tilt ${edge.R.tilt}`);
  assert.ok(edge.R.arm[4] > edge.R.arm[0], "inside arm drops");
  const inside = rusher({ edge: false, move: "power" }, "DL");
  inside.s.t = 0.8; inside.m.intent.y = 7;
  inside.go(40, down);
  assert.ok(Math.abs(inside.R.tilt) < 0.03);
});

test("a rusher rips free, gathers to hit and eases off after the throw", () => {
  const r = rusher({ edge: true, move: "speed" });
  r.s.t = 1.5; r.s.blocks.push({ by: "a", on: "d", t0: 0.5, t1: null, kind: "pass" });
  Object.assign(r.m.intent, { x: 0, y: 9 });
  r.R.bx = 0.8; r.R.by = 0; r.R.bd = 0.8;
  r.go(10, down);
  assert.equal(r.R.won, -1);
  r.s.blocks[0].t1 = r.s.t - 0.01;
  r.go(15, down);
  assert.ok(r.R.won > 0 && r.R.burst.x > 0.5 && r.R.rip.x > 0.5);
  assert.ok(r.R.hug < 0.1);
  for (let i = 0; i < 200 && r.R.qd > 2; i++) r.go(1, down);
  assert.ok(r.R.gather.x > 0.7 && r.R.hug > 0.7, `gather ${r.R.gather.x}, wrap ${r.R.hug}`);
  r.s.phase = "air"; r.s.throwInfo = { t: r.s.t };
  r.go(60, down);
  assert.ok(r.R.hug < 0.1 && r.R.spent.x > 0.8);
});

test("tilt leans him over planted feet", async () => {
  const [core, gltf, lib, sk] = await Promise.all(["gfx/anim/core.js", "gfx/anim/gltf.js", "gfx/anim/locomotion/library.js", "gfx/anim/skeleton.js"].map(load));
  const models = { receiver: await gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) };
  const B = core.describeBuilds(models, lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin"))).receiver.sk;
  const make = (tilt) => {
    const pose = sk.newPose(B);
    pose.p[1] = B.rig.world[4] - 0.08;
    const fk = sk.fkOf(B, pose, sk.makeFK());
    const C = Object.assign(M.shape.createShape(), { w: 1, tilt, sink: 0.05 });
    if (tilt) C.arm.set([1, 0.2, -0.7, 0.25]);
    M.shape.shape(B, pose, fk, C);
    return fk;
  };
  const a = make(0), b = make(0.35);
  assert.ok(M.shape.tiltOf(b, 0) > M.shape.tiltOf(a, 0) + 0.15);
  assert.ok(b.gp[25] < b.gp[55], "left shoulder drops");
  for (const f of [42, 72]) assert.ok(Math.hypot(a.gp[f] - b.gp[f], a.gp[f + 2] - b.gp[f + 2]) < 0.02, "feet stay");
  assert.ok(b.gp.every(Number.isFinite));
});
