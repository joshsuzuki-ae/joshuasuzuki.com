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
    watch: "gfx/anim/pairs/fight/watch.js", recover: "gfx/anim/layers/rush/recover.js", trench: "gfx/anim/layers/trench.js",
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
  assert.equal(M.read.wonAt({ ...s, tackle: { t0: 2, by: "d" } }, d, 2.5), -1, "let go to make the tackle");
  assert.equal(M.read.wonAt({ ...s, tackle: { t0: 2.4, by: "d" } }, d, 2.5), 2);
  const dbl = { by: "c", on: "d", t0: 1.2, t1: 2, kind: "double" };
  assert.equal(M.read.wonAt({ ...s, blocks: [...s.blocks, dbl] }, d, 2.5), 2, "through a double team");
  assert.equal(M.read.wonAt({ ...s, blocks: [{ ...s.blocks[0], kind: "double" }, dbl] }, d, 2.5), -1, "a run block's double is no win");
  assert.ok(M.read.beat({ ...s, tape: false, t: 2.2 }, a, d, null));
  // Older snaps keep no record.
  const old = { phase: "live", t: 2 };
  assert.ok(M.read.beat(old, a, d, null));
  assert.ok(!M.read.beat(old, a, { id: "d", rush: { phase: "free", blockerId: null, engagedT: 0.5, winT: 3 } }, null), "a screen release is no win");
});

// A blocker handed out of a lost block, moving at `vy` after a rusher who
// runs down the field. `records` keeps the snap's list of blocks.
function lostBlock(vy, { records = true, pair = true } = {}) {
  const qb0 = { id: "q", x: 20, y: 20, pos: "QB" }, p = { id: "b", x: 20, y: 40, pos: "OL", label: "RG", block: { engaged: false, rusherId: "d" } };
  const d = { id: "d", x: 21, y: 39.5, pos: "DL", rush: { phase: "free", blockerId: "b", shedAt: 2, engagedT: 1, winT: 1 } };
  const s = { phase: "live", t: 2, los: 41, ballX: 20, qb: qb0, carrier: "q", offense: [qb0, p], defense: [d], byId: { q: qb0, b: p, d } };
  if (records) s.blocks = [{ by: "b", on: "d", t0: 1, t1: 2, kind: "pass" }];
  const own = M.set.createSet({ seed: 9 }).step({ x: 20, y: 40, vx: 0, vy: 0, yaw: Math.PI / 2, foes: [], around: [] }).clone();
  const shown = new Map(), before = new Map();
  const W = M.watch.createWatch({ scale: 1, build: () => "lineman", seed: () => "s", own: (id, o = {}) => (id !== "b" || o.ago ? null : own.clone().shift([0, p.y - 40, 0])), busy: () => false, shown, before, edits: new Map(),
    take() {}, let(id) { shown.delete(id); before.delete(id); }, pre() {}, keep() {} });
  const dv = Math.max(3, -vy);
  let v = 0, tick = 120, reach = 0, run = 0, hit = false, off = 9, jerk = 0, trail = [];
  const look = (id) => {
    const m = s.byId[id];
    return { x: m.x, y: m.y, vx: 0, vy: m === p ? v : m === d ? -dv : 0, yaw: Math.PI / 2, set: m === p, down: false };
  };
  const o = { a: p, b: d, c: { outcome: "shed", poses: [own.clone()], share: 1, leaving: true } };
  for (let i = 0; i < 150; i++) {
    const since = i * DT;
    v = since < 1.8 ? vy * Math.min(1, since / 0.4) : v * 0.95;
    tick++; s.t = tick * DT; p.y += v * DT; d.y -= dv * DT;
    W.begin(s, look, tick);
    if (pair && i < 30) { o.c.share = 1 - i / 30; const P = W.exitFor(o); o.P = P && P.clone(); }
    else if (pair && i === 30) W.after(o, o.P || own, true, true);
    W.step();
    const S = W.sets.get("b");
    if (!S || S.out) continue;
    reach = Math.max(reach, S.c.reaching); run = Math.max(run, S.c.chasing); hit ||= !!S.c.hitting;
    if (i === 80) off = Math.abs(wrap(S.c.pose.yaw - Math.atan2(d.y - p.y, d.x - p.x)));
    trail.push(S.P.p[1].slice());
    if (trail.length > 2) { const [a, b, c] = trail.slice(-3); jerk = Math.max(jerk, Math.hypot(c[0] - 2 * b[0] + a[0], c[1] - 2 * b[1] + a[1])); }
  }
  return { reach, run, hit, off, jerk, kept: W.has("b") };
}

test("a beaten blocker recovers whether he chases or is sent back", () => {
  for (const how of [{}, { records: false }, { pair: false }, { records: false, pair: false }]) {
    const chase = lostBlock(-6, how), back = lostBlock(1.5, how);
    for (const r of [chase, back]) {
      const say = JSON.stringify({ how, r });
      assert.ok(r.kept && !r.hit && r.reach > 0.6 && r.off < 0.6 && r.jerk < 0.05, say);
    }
    assert.ok(chase.run > 0.8 && back.run < 0.3, JSON.stringify({ how, chase, back }));
  }
});

test("a back chasing outside his set runs after the man he can see", () => {
  const d = { id: "d", rush: { phase: "free", blockerId: "b", shedAt: 2 } }, p = { id: "b", pos: "RB", block: { rusherId: "d" } };
  const s = { phase: "live", t: 2.4, byId: { b: p, d }, blocks: [{ by: "b", on: "d", t0: 1, t1: 2, kind: "pass" }] };
  const m = { it: { p }, frame: { k: 1 }, intent: { x: 0, y: 0, vx: 0, vy: -6, speed: 6 } };
  const V = M.recover.createRecover();
  M.recover.trackRecover(V, m, s, [{ p: d, x: 0.5, y: -3 }], s.t, true);
  assert.ok(M.recover.chaseOf(V, m, s.t, DT, true) > 0.9);
  assert.ok(Math.abs(M.recover.steerRecover(V, m, -1, DT, true, 1)) > 0.4, "hips along his way");
  M.recover.trackRecover(V, m, s, [], s.t, true);
  assert.equal(M.recover.chaseOf(V, m, s.t, DT, true), 0, "a hidden rusher is not chased");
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

test("a rusher with a blocker still to meet does not gather", () => {
  const r = rusher({ phase: "approach", blockerId: "a", edge: false, move: "power" }, "DL");
  Object.assign(r.m.intent, { x: 0, y: 4 });
  r.go(20, down);
  assert.ok(r.R.qd < 3 && r.R.gather.x < 0.05 && r.R.hug < 0.05, `gather ${r.R.gather.x}, wrap ${r.R.hug}`);
  r.m.it.p.rush.phase = "free";
  r.go(15, (I) => { I.vy = -2; I.y += I.vy * DT; });
  assert.ok(r.R.gather.x > 0.7, `gather ${r.R.gather.x}`);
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

test("the shaped pocket's contact, hip and double teams are read at the moment drawn", () => {
  const d = { id: "d", rush: { phase: "engaged", blockerId: "a", shedAt: 2, onT: 1, hip: 0.4 } }, c = { id: "c" };
  const s = { phase: "live", t: 1.7, pocket: {}, blocks: [{ by: "a", on: "d", t0: 1, t1: 2, kind: "pass" }, { by: "c", on: "d", t0: 1.2, t1: 2, kind: "double" }] };
  assert.equal(M.read.metAt(s, d, 0.9), -1);
  assert.equal(M.read.metAt(s, d, 1.5), 1);
  assert.equal(M.read.hipAt(s, d, 1.7), 0.4);
  // A replay holds the finished value and works it out from the win.
  const tape = { ...s, tape: true }, done = { id: "d", rush: { phase: "free", shedAt: 2, onT: 1, hip: 1 } };
  assert.equal(M.read.hipAt(tape, done, 1.2), 0);
  const half = M.read.hipAt(tape, done, 1.7);
  assert.ok(half > 0.3 && half < 0.7, `hip ${half}`);
  assert.equal(M.read.hipAt(tape, done, 2.5), 0);
  assert.equal(M.read.doublesAt(s, c, 1.1), null);
  assert.equal(M.read.doublesAt(s, c, 1.5), "d");
  assert.equal(M.read.doublesAt(s, c, 2.5), null);
  const open = { ...s, blocks: s.blocks.map((b) => ({ ...b, t1: null })) };
  assert.equal(M.read.doublesAt(open, c, 1.5), "d", "blocks still under way have no end");
  assert.equal(M.read.wonAt(tape, done, 2.5), 2);
  assert.equal(M.read.wonAt(tape, { id: "d", rush: { phase: "free", shedAt: null, onT: 1 } }, 2.5), -1, "a block let go unstamped is no win");
  // Rounding the hip he is already driving, and an edge rusher nobody
  // met bends whatever his move.
  const r = rusher({ edge: true, move: "speed", phase: "engaged", blockerId: "a", onT: 0.5, hip: 0.9 });
  r.s.pocket = {}; r.s.t = 1.5; r.s.blocks.push({ by: "a", on: "d", t0: 0.5, t1: null, kind: "pass" });
  r.go(20, down);
  assert.ok(r.R.won < 0 && r.R.burst.x > 0.5, `burst ${r.R.burst.x}`);
  const free = rusher({ edge: true, move: "power", onT: null });
  free.s.pocket = {}; free.s.t = 0.8; free.m.intent.y = 7;
  free.go(40, down);
  assert.ok(free.R.tilt < -0.1, `tilt ${free.R.tilt}`);
});

test("the second man of a double team stays on his man", () => {
  const S = M.set.createSet({ seed: 5, role: "guard", out: 0 });
  const foes = [{ id: "d", x: 1.1, y: 0.8, vx: 0, vy: 0, kind: "held", P: null, two: true, hip: 0 }, { id: "e", x: -1.2, y: 1, vx: 0, vy: 0, kind: "held", P: null }];
  let on = 0;
  for (let i = 0; i < 240; i++) {
    S.step({ ...still, yaw: Math.PI / 2, foes });
    if (i > 60 && S.hitting === "d") on++;
  }
  assert.ok(on > 170, `on him ${on} of 179`);
  assert.ok(Math.abs(wrap(S.pose.yaw - Math.atan2(0.8, 1.1))) < 0.5);
});

test("a blocker steps out of his set when the ball is thrown", () => {
  const qb0 = { id: "q", x: 20, y: 34, pos: "QB" }, p = { id: "b", x: 20, y: 40, pos: "OL", label: "C", block: { engaged: false } };
  const s = { phase: "live", t: 0, los: 41, ballX: 20, qb: qb0, carrier: "q", offense: [qb0, p], defense: [], byId: { q: qb0, b: p } };
  // His own pose stands a step off to the side.
  const own = M.set.createSet({ seed: 9 }).step({ x: 20.35, y: 40, vx: 0, vy: 0, yaw: Math.PI / 2, foes: [], around: [] }).clone();
  const shown = new Map(), before = new Map(), rows = [];
  const W = M.watch.createWatch({ scale: 1, build: () => "lineman", seed: () => "s", own: (id, o = {}) => (id !== "b" || o.ago ? null : own), busy: () => false, shown, before, edits: new Map(),
    take() {}, let(id) { shown.delete(id); before.delete(id); }, pre() {}, keep(id, P, kept, meta, share) { rows.push({ P: P.clone(), kept: kept.clone(), share }); } });
  const look = (id) => ({ x: s.byId[id].x, y: s.byId[id].y, vx: 0, vy: 0, yaw: Math.PI / 2, set: id === "b", down: false });
  let tick = 0;
  const step = () => { tick++; s.t = tick * DT; W.begin(s, look, tick); W.step(); };
  for (let i = 0; i < 120; i++) step();
  assert.ok(W.has("b"));
  const from = rows.at(-1).P;
  rows.length = 0; s.phase = "air";
  for (let i = 0; i < 60 && W.has("b"); i++) step();
  assert.ok(!W.has("b") && rows.length > 20);
  let dragged = 0, lifted = 0;
  for (const S of M.rig.SIDES) {
    const z0 = Math.max(from.p[S.ball][2], own.p[S.ball][2]);
    let was = from.p[S.ball];
    for (const { P } of rows) {
      const b = P.p[S.ball];
      if (b[2] < z0 + 0.02 && was[2] < z0 + 0.02) dragged += Math.hypot(b[0] - was[0], b[1] - was[1]);
      lifted = Math.max(lifted, b[2] - z0);
      was = b;
    }
    assert.ok(Math.hypot(was[0] - own.p[S.ball][0], was[1] - own.p[S.ball][1]) < 0.02, "lands where his own pose has it");
  }
  assert.ok(lifted > 0.05 && dragged < 0.15, `lifted ${lifted}, dragged ${dragged}`);
  // Replays show the same steps and let go by the end.
  assert.ok(rows[10].share === 1 && rows.at(-1).share < 0.05);
  assert.deepEqual(rows[10].kept.p[14], rows[10].P.p[14]);
});

test("a back kept in to block runs through an option's mesh before he sets", () => {
  const qb0 = { id: "q", x: 20, y: 36, pos: "QB", side: "O" }, p = { id: "b", x: 21, y: 36.5, pos: "RB", side: "O", routeKey: "block", status: "blocking", block: { engaged: false, rusherId: null } };
  const s = { phase: "live", t: 0, los: 41, ballX: 20, qb: qb0, carrier: null, offense: [qb0, p], defense: [], byId: { q: qb0, b: p },
    drop: { rpo: true, mesh: 0.95 }, mesh: { kind: "rpo", rb: "b", t: 0.95, at: 0.95, given: null }, rpoRun: { fam: "rpo", rb: "b", decided: null } };
  const role = () => M.trench.roleOf({ anim: {}, it: { p }, intent: { eyes: false } }, s);
  const own = M.set.createSet({ seed: 9 }).step({ x: 21, y: 36.5, vx: 0, vy: 0, yaw: Math.PI / 2, foes: [], around: [] }).clone();
  const shown = new Map(), before = new Map();
  const W = M.watch.createWatch({ scale: 1, build: () => "lineman", seed: () => "s", own: (id, o = {}) => (id !== "b" || o.ago ? null : own), busy: () => false, shown, before, edits: new Map(),
    take() {}, let(id) { shown.delete(id); before.delete(id); }, pre() {}, keep() {} });
  const look = (id) => ({ x: s.byId[id].x, y: s.byId[id].y, vx: 0, vy: 0, yaw: Math.PI / 2, set: id === "b", down: false });
  let tick = 0;
  const until = (t) => { while (s.t < t) { tick++; s.t = tick * DT; W.begin(s, look, tick); W.step(); } };
  until(0.95);
  s.mesh.given = false; s.rpoRun.decided = 0.95;
  until(1.5);
  assert.ok(!W.has("b") && !role(), "he sells the run on");
  until(2.2);
  assert.ok(W.has("b") && role(), "then he protects");
  // With a man to pick up he goes back sooner; a replay reads the same.
  const busy = { ...p, block: { rusherId: "d" } };
  assert.ok(M.read.throughMesh(s, busy, 1.05) && !M.read.throughMesh(s, busy, 1.3));
  assert.ok(M.read.throughMesh({ ...s, tape: true }, p, 0.5));
  assert.ok(!M.read.throughMesh({ ...s, mesh: { ...s.mesh, kind: "fake" } }, p, 0.5), "play-action fakes are read from s.playAction");
  assert.ok(!M.read.throughMesh({ ...s, mesh: null }, p, 0.5));
});

test("a spare blocker turns to a held rusher about to win", () => {
  const d = { id: "d", rush: { phase: "engaged", blockerId: "a", shedAt: 3, onT: 1, hip: 0, threat: 0.5 } };
  const s = { phase: "live", t: 2.35, pocket: {}, blocks: [{ by: "a", on: "d", t0: 1, t1: 3, kind: "pass" }] };
  assert.equal(M.read.threatAt(s, d), 0.5);
  const tape = { ...s, tape: true }, done = { id: "d", rush: { phase: "free", shedAt: 3, onT: 1, hip: 1, threat: 1 } };
  assert.equal(M.read.threatAt(tape, done, 1.5), 0);
  const half = M.read.threatAt(tape, done, 2.35);
  assert.ok(half > 0.4 && half < 0.6, `threat ${half}`);
  assert.equal(M.read.threatAt(tape, done, 3.2), 0);
  assert.equal(M.read.threatAt({ ...s, pocket: null }, d), 0);

  const S = M.set.createSet({ seed: 5, role: "guard", out: 0 });
  const foes = [{ id: "d", x: 1.6, y: 2, vx: 0, vy: 0, kind: "held", P: null }, { id: "e", x: -1.6, y: 2, vx: 0, vy: 0, kind: "held", P: null }];
  const I = { ...still, yaw: Math.PI / 2, foes };
  for (let i = 0; i < 60; i++) S.step(I);
  const other = foes.find((f) => f.id !== S.foe);
  other.threat = 0.8;
  let on = 0;
  for (let i = 0; i < 150; i++) { S.step(I); if (i > 30 && S.foe === other.id) on++; }
  assert.ok(on > 110, `watched him ${on} of 119`);
});

test("a back who blocks after a play-action fake sells the fake before he sets", () => {
  const qb0 = { id: "q", x: 20, y: 36, pos: "QB", side: "O" }, p = { id: "b", x: 21, y: 36.5, pos: "RB", side: "O", routeKey: "block", status: "blocking", block: { engaged: false, rusherId: null } };
  const fake = { kind: "drop", side: 1, rb: "b", t: 1.2, go: 0.1, out: 1.9, then: "block", off: null };
  const s = { phase: "live", t: 0, los: 41, ballX: 20, qb: qb0, carrier: null, offense: [qb0, p], defense: [], byId: { q: qb0, b: p },
    drop: { fake: 1.2 }, mesh: { kind: "fake", rb: "b", t: 1.2, given: false }, playAction: fake };
  const own = M.set.createSet({ seed: 9 }).step({ x: 21, y: 36.5, vx: 0, vy: 0, yaw: Math.PI / 2, foes: [], around: [] }).clone();
  const shown = new Map(), before = new Map();
  const W = M.watch.createWatch({ scale: 1, build: () => "lineman", seed: () => "s", own: (id, o = {}) => (id !== "b" || o.ago ? null : own), busy: () => false, shown, before, edits: new Map(),
    take() {}, let(id) { shown.delete(id); before.delete(id); }, pre() {}, keep() {} });
  const look = (id) => ({ x: s.byId[id].x, y: s.byId[id].y, vx: 0, vy: 0, yaw: Math.PI / 2, set: id === "b", down: false });
  let tick = 0;
  const until = (t) => { while (s.t < t) { tick++; s.t = tick * DT; W.begin(s, look, tick); W.step(); } };
  until(1.85);
  const m = { anim: {}, it: { p, pose: {} }, intent: { kind: "block", why: "block", legs: false, speed: 3.5, hands: { pin: 1 } } };
  assert.ok(!W.has("b") && !M.trench.roleOf(m, s), "he sells the fake");
  const L = M.trench.default(), F = { play: s, ctx: {}, items: [] };
  L.frame(F, DT, false); L.intent(m, F, DT, false);
  assert.ok(m.intent.legs && m.intent.kind === "run" && !m.intent.hands.pin, "on his running legs");
  until(2.4);
  assert.ok(W.has("b") && M.trench.roleOf(m, s), "then he protects");
  const early = { ...s, tape: true, playAction: { ...fake, off: 1.4 } };
  assert.ok(M.read.throughFake(early, p, 1.3) && !M.read.throughFake(early, p, 1.5), "sooner when he leaves it early");
  assert.ok(!M.read.throughFake({ ...s, playAction: { ...fake, rb: null, out: null } }, p, 1));
});

test("a boot's contain end waits under control and comes at his time", () => {
  const boot = { kind: "boot", side: -1, rb: "b", t: 1.2, out: 2, off: null, come: 2.2 };
  const end = (how) => { const r = rusher({ edge: true, move: "speed", onT: null, [how]: true }); r.s.pocket = {}; r.s.playAction = boot; r.s.t = 1; r.m.intent.y = 10; return r; };
  const creep = (I) => { I.vx = 0; I.vy = -3; I.y += I.vy * DT; };
  const c = end("contain");
  c.go(60, creep);
  assert.ok(c.R.bend.x < 0.05 && c.R.burst.x < 0.05 && c.R.guard > 0.5, `waits: bend ${c.R.bend.x}, guard ${c.R.guard}`);
  c.go(30, creep);
  assert.ok(c.R.burst.x > 0.7 && c.R.guard < 0.3, `comes: burst ${c.R.burst.x}, guard ${c.R.guard}`);
  // He comes sooner when the quarterback leaves the roll.
  const d = c.m.it.p, tape = { ...c.s, tape: true, t: 1 };
  assert.equal(M.read.comesAt({ ...tape, bootPlanted: true }, d), 2.2);
  assert.equal(M.read.comesAt({ ...tape, t: 1.6, scramble: { t0: 1.6 } }, d), 1.6);
  assert.equal(M.read.comesAt({ ...tape, free: { broke: 1.7 }, steered: { since: 1.5 } }, d), 1.7);
  assert.equal(M.read.comesAt({ ...c.s, t: 1.8, bootPlanted: true }, d), 1.8);
  // One who bites on the fake pays the quarterback no mind at first.
  const b = end("chaseFake");
  b.go(20, creep);
  assert.ok(!b.R.on && b.R.bend.x < 0.05 && b.R.aim === 0);
  b.go(30, creep);
  assert.ok(b.R.on && b.R.burst.x > 0.4, `burst ${b.R.burst.x}`);
  assert.equal(M.read.bootEndOf({ playAction: null }, d), "");
});
