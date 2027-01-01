"use strict";

// Line play in the new renderer: engaged blocks and blockers waiting in
// their set (qb/gfx/anim/pairs/fight/).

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
    fight: "gfx/anim/pairs/fight/index.js", set: "gfx/anim/pairs/fight/set.js", watch: "gfx/anim/pairs/fight/watch.js",
    rig: "gfx/anim/pairs/rig.js", pairs: "gfx/anim/pairs/index.js", plays: "../scripts/gfx-preview/plays.js",
  };
  await Promise.all(Object.entries(files).map(async ([k, f]) => (M[k] = await load(f))));
});

const gap = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], (a[2] || 0) - (b[2] || 0));
const JOINTS = [4, 6, 9, 10, 13, 14, 19, 20, 23, 24];
// Largest change of a joint's step from one frame to the next, in yards.
function jerks() {
  const h = [];
  const j = { worst: 0, add(P) {
    for (const b of JOINTS) assert.ok(P.p[b].every(Number.isFinite), `bone ${b} is finite`);
    h.push(JOINTS.map((b) => P.p[b].slice()));
    if (h.length > 3) h.shift();
    if (h.length === 3) JOINTS.forEach((_, i) => { j.worst = Math.max(j.worst, Math.hypot(...[0, 1, 2].map((c) => h[2][i][c] - 2 * h[1][i][c] + h[0][i][c]))); });
  } };
  return j;
}

const A = { x: 20, y: 40, vx: 0, vy: 0, yaw: Math.PI / 2 }, D = { x: 20, y: 41.1, vx: 0, vy: 0, yaw: -Math.PI / 2 };
const block = (o = {}) => M.fight.fight({ kind: "block", builds: ["lineman", "lineman"], seed: 7, a: A, b: D, ...o });

test("neighbouring blocks draw different styles and the rusher works a move", () => {
  const rush = new Set(), hold = new Set();
  let worked = 0;
  for (let n = 0; n < 4; n++) {
    const c = block({ seed: 11 + n, deal: { n, o: 0 }, odds: () => 0.7 });
    rush.add(c.style.b); hold.add(c.style.a);
    const j = [jerks(), jerks()];
    for (let i = 0; i < 150; i++) { c.step(A, D, null); c.poses.forEach((P, k) => j[k].add(P)); }
    if (c.moves.some((m) => m !== "drive")) worked++;
    assert.ok(gap(c.poses[0].p[1], c.poses[1].p[1]) > 0.5, "the two stay apart");
    for (const q of j) assert.ok(q.worst < 0.25, `jerk ${q.worst}`);
  }
  assert.ok(rush.size >= 3 && hold.size === 4, `${rush.size} rush and ${hold.size} block styles`);
  assert.ok(worked >= 3, `${worked} of 4 blocks worked a move`);
});

test("a block is the same each time it is played and hands both men back", () => {
  const play = () => {
    const enter = [A, D].map((m) => M.set.createSet({ seed: 1 }).step({ ...m, foes: [], around: [] }).clone());
    const c = M.pairs.createContact(M.fight.fight, { kind: "block", builds: ["lineman", "lineman"], seed: 3, a: A, b: D, enter });
    const j = [jerks(), jerks()];
    for (let i = 0; i < 90; i++) c.step(A, D).forEach((P, k) => j[k].add(P));
    const mid = c.poses[1].p[10].slice();
    c.end("release");
    const out = [enter[0].clone().shift([0, -1.5, 0]), enter[1].clone().shift([0, 1.5, 0])];
    for (let i = 0; i < 200 && !c.done; i++) c.step(A, D, out).forEach((P, k) => j[k].add(P));
    assert.ok(c.done);
    c.poses.forEach((P, k) => assert.ok(gap(P.p[4], out[k].p[4]) < 0.01 && gap(P.p[14], out[k].p[14]) < 0.01));
    for (const q of j) assert.ok(q.worst < 0.3, `jerk ${q.worst}`);
    return mid;
  };
  assert.deepEqual(play(), play());
});

const still = { x: 0, y: 0, vx: 0, vy: 0, yaw: 0, foes: [], around: [] };
const settle = (S, I, n = 60) => { for (let i = 0; i < n; i++) S.step(I); return S.pose; };

test("a free blocker sits in his set with his hands up in front of him", () => {
  const styles = new Set();
  for (let n = 0; n < 4; n++) {
    const S = M.set.createSet({ seed: 5, deal: { n, o: 0 } }), P = settle(S, still);
    styles.add(S.style);
    const chest = [0, 1, 2].map((c) => (P.p[8][c] + P.p[18][c]) / 2);
    assert.ok(P.p[1][2] < 1.12, `hips at ${P.p[1][2]}`);
    for (const h of [10, 20]) {
      assert.ok(P.p[h][0] - chest[0] > 0.2, "hands out in front");
      assert.ok(P.p[h][2] > chest[2] - 0.35, "hands up");
    }
  }
  assert.equal(styles.size, 4);
});

test("he turns to a loose rusher, mirrors him and hits one who comes close", () => {
  const S = M.set.createSet({ seed: 5 });
  const foe = { id: "d", x: 3, y: 2, vx: 0, vy: 0, kind: "free", P: null };
  const I = { ...still, foes: [foe] };
  settle(S, I);
  assert.equal(S.foe, "d");
  assert.ok(S.pose.yaw > 0.2 && M.rig.fwdOf(S.pose.q[6])[1] > 0.3, "faces and looks at him");
  assert.equal(S.hitting, null);
  const left = S.pose.p[1][1];
  Object.assign(foe, { y: -2 });
  settle(S, I);
  assert.ok(S.pose.yaw < -0.2 && S.pose.p[1][1] < left - 0.05, "follows him across");
  Object.assign(foe, { x: 1.2, y: 0 });
  settle(S, I, 20);
  assert.equal(S.hitting, "d");
  assert.ok(S.pose.p[10][0] > 0.6 && S.pose.p[20][0] > 0.6, "both hands go into him");
});

test("his feet stay planted while he shuffles and nothing jerks", () => {
  for (const [vx, vy] of [[0, 0], [-2.5, 0], [0, 3]]) {
    const S = M.set.createSet({ seed: 3 }), j = jerks();
    let x = 0, y = 0, slide = 0, n = 0, was = null;
    for (let i = 0; i < 180; i++) {
      x += vx * DT; y += vy * DT;
      const P = S.step({ x, y, vx, vy, yaw: 0, around: [], foes: [{ id: "a", x: x + 5 - i * 0.025, y: y + 0.8, vx: -1.5, vy: 0, kind: "free", P: null }] });
      j.add(P);
      for (const s of M.rig.SIDES) if (was && P.planted[s.i] && was.on[s.i]) { slide += gap(P.p[s.ball], was.p[s.i]) / DT; n++; }
      was = { on: P.planted.slice(), p: M.rig.SIDES.map((s) => P.p[s.ball].slice()) };
    }
    assert.ok(n > 10 && slide / n < 0.1, `slide ${slide / n} at ${vx}, ${vy}`);
    assert.ok(j.worst < 0.12, `jerk ${j.worst} at ${vx}, ${vy}`);
  }
});

// A stand-in for the director, with one blocker and one loose rusher.
function stage(hidden, at, vx = 0) {
  const qb0 = { id: "q", x: 20, y: 34, pos: "QB" }, p = { id: "b", x: 20, y: 40, pos: "OL", block: { engaged: false } };
  const d = { id: "d", x: at[0], y: at[1], pos: "DL", rush: { phase: "free" } };
  const s = { phase: "live", t: 0, qb: qb0, carrier: "q", offense: [qb0, p], defense: [d] };
  const own = M.set.createSet({ seed: 9 }).step({ x: 20, y: 40, vx: 0, vy: 0, yaw: Math.PI / 2, foes: [], around: [] }).clone();
  const shown = new Map(), before = new Map(), log = [];
  const W = M.watch.createWatch({ scale: 1, build: () => "lineman", seed: () => "s", own: (id, o = {}) => (id !== "b" ? null : !vx ? own : o.ago ? null : own.clone().shift([p.x - 20, 0, 0])), busy: () => false, shown, before, edits: new Map(),
    take() {}, let(id) { shown.delete(id); before.delete(id); }, pre() {}, keep(id, P, kept, meta, share) { log.push({ t: s.t, P: P.clone(), share, kind: meta.kind }); } });
  const look = (id) => {
    const m = [qb0, p, d].find((o) => o.id === id);
    return hidden && m === d ? null : { x: m.x, y: m.y, vx: m === p ? vx : 0, vy: 0, yaw: Math.PI / 2 + (hidden ? at[0] - 20 : 0), set: m === p, down: false };
  };
  look.veiled = hidden;
  let tick = 0;
  const go = (n) => { for (let i = 0; i < n; i++) { tick++; p.x += vx * DT; s.t = tick * DT; W.begin(s, look, tick); W.step(); } };
  return { s, W, log, go, own, before, shown };
}

test("blockers are taken into their set after the get-off and eased back out", () => {
  const { s, W, log, go, own } = stage(false, [21, 43]);
  go(40);
  assert.equal(log.length, 0, "the get-off is left alone");
  go(60);
  assert.ok(W.has("b") && log[0].t >= 0.79 && log[0].kind === "set");
  assert.ok(gap(log[0].P.p[10], own.p[10]) < 0.01, "starts from the pose he had");
  s.phase = "air";
  go(60);
  assert.ok(!W.has("b") && log.at(-1).share < 0.05);
  assert.ok(gap(log.at(-1).P.p[10], own.p[10]) < 0.02, "ends on his own pose");
});

test("a moving blocker keeps his speed as he leaves his set", () => {
  const { s, log, go, before, shown } = stage(false, [40, 60], 3);
  go(120);
  assert.ok(Math.abs(shown.get("b").p[1][0] - before.get("b").p[1][0] - 3 * DT) < 0.02, "a block taking him knows his speed");
  s.phase = "air";
  go(10);
  const x = log.slice(-12).map((e) => e.P.p[1][0]);
  for (let i = 2; i < x.length; i++) assert.ok(Math.abs(x[i] - 2 * x[i - 1] + x[i - 2]) < 0.02, `jerk ${x[i] - 2 * x[i - 1] + x[i - 2]}`);
});

test("a hidden defender does not move a blocker in his set", () => {
  const run = (at) => { const g = stage(true, at); g.go(120); return g.log.at(-1).P.p; };
  assert.deepEqual(run([21, 41]), run([19, 42]));
});

test("in a real play contact drives the line and replays it", async () => {
  const [core, cap, gltf, themes, lib, bundled] = await Promise.all(["gfx/anim/core.js", "js/gameday/captured.js", "gfx/anim/gltf.js", "js/render/teams.js", "gfx/anim/locomotion/library.js", "gfx/anim/bundled.js"].map(load));
  const models = {};
  for (const n of ["receiver", "lineman", "quarterback"]) models[n] = await gltf.parseGlb(bytes(`gfx/anim/assets/${n}_lod1.glb`), false);
  const builds = core.describeBuilds(models, lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin")));
  const theme = themes.resolveTheme({ playbook: "reid", seedKey: "line", kickoff: "day", weather: { kind: "clear" } });
  const c = core.createCore({ clips: cap.parseClips(bytes("js/gameday/assets/mocap.bin")), theme, builds, contact: (await bundled.loadContact())() });
  const P = M.plays.PLAYS.find((q) => q.id === "pass");
  const play = M.plays.createPlay(JSON.parse(fs.readFileSync(path.join(__dirname, `fixtures/first-snaps/${P.date}.json`), "utf8")), { ...P, pre: 0.05 });
  const s = play.state;
  let now = 0, kept = null;
  const kinds = new Set();
  const read = (d) => new Map([...d.info].filter(([, i]) => i.contact && i.owned > 0.99).map(([id, i]) => [id, { kind: i.contact.kind, pelvis: i.contact.body.pelvis.slice() }]));
  for (let i = 0; i < 400 && !play.over && s.t < 2.4; i++) {
    play.tick();
    const d = c.update({ state: s, theme, now: (now += DT), lead: 0, cut: !i });
    const r = read(d);
    for (const q of r.values()) kinds.add(q.kind);
    if (!kept && s.t > 1.8) kept = { t: s.t, r };
  }
  assert.ok(!c.contactError, String(c.contactError));
  assert.equal((c.layerErrors || []).length, 0);
  assert.ok(kinds.has("block") && kinds.has("set"), [...kinds].join());
  c.contact.update({ state: s, live: s, dt: 0, scale: 1, cut: true, replay: true, t: kept.t, get: () => null });
  const rec = c.contact.bodies;
  let same = 0;
  for (const [id, q] of kept.r) { const b = rec.get(id); if (b && b.kind === q.kind && gap(b.pelvis, q.pelvis) < 0.01) same++; }
  assert.ok(same >= kept.r.size - 1 && same > 4, `${same} of ${kept.r.size} replayed`);
});

test("a blocker leaving his set beside a sack gives way, live and replayed", async () => {
  const [dir, ways] = await Promise.all(["gfx/anim/pairs/director.js", "gfx/anim/pairs/approaches/index.js"].map(load));
  await ways.init();
  const run = (scale, seen) => {
    const man = (id, side, pos, x, y, o) => ({ id, side, pos, x: x * scale, y: y * scale, vx: 0, vy: 0, facing: side === "O" ? Math.PI / 2 : -Math.PI / 2, ...o });
    const q = man("q", "O", "QB", 26, 34), b = man("b", "O", "OL", 26.8, 33.6, { block: { engaged: false } }), d = man("d", "D", "DL", 26.5, 34.9);
    const s = { phase: "live", t: 0, los: 40 * scale, togo: 10 * scale, qb: q, carrier: "q", ball: { state: "held" }, offense: [q, b], defense: [d], byId: { q, b, d } };
    const own = {};
    for (const p of [q, b, d]) own[p.id] = dir.rescale(M.set.createSet({ seed: 9, build: p === q ? "quarterback" : "lineman" }).step({ x: p.x / scale, y: p.y / scale, vx: 0, vy: 0, yaw: p.facing, foes: [], around: [] }).clone(), scale);
    const poseOf = (id) => (seen || id !== "q" ? own[id] : null);
    const look = (id) => { const p = s.byId[id]; return poseOf(id) && { x: p.x, y: p.y, vx: 0, vy: 0, yaw: p.facing, set: p === b, down: false }; };
    const c = dir.createDirector(ways.APPROACHES.keyed, { scale, clock: true, sets: true, lone: true, between: true });
    const step = (t) => c.update(DT, s, poseOf, { t, look });
    for (let i = 0; i <= 90; i++) { s.t = i * DT; step(s.t); }
    assert.equal(c.slots.get("b").kind, "set");
    Object.assign(s, { phase: "dead", result: { kind: "sack", by: "d", yards: -6 } });
    const rows = [];
    for (let i = 1; i <= 60; i++) {
      const t = s.t + i * DT;
      step(t);
      const x = c.slots.get("b");
      rows.push({ t, kind: x && x.kind, at: (x ? x.shown : own.b).p[1].slice() });
    }
    return { c, rows, own: own.b, poseOf };
  };
  for (const scale of [1, 1.75]) {
    const { c, rows, own, poseOf } = run(scale, true);
    const off = (r) => gap(r.at, own.p[1]) / scale;
    assert.ok(rows.some((r) => r.kind === "set" && off(r) > 0.15), "moves off while leaving his set");
    assert.ok(rows.at(-1).kind === "clear" && off(rows.at(-1)) > 0.2, "and stays off once out of it");
    for (let i = 2; i < rows.length; i++) {
      const [a, b, e] = [rows[i - 2].at, rows[i - 1].at, rows[i].at];
      const j = Math.hypot(e[0] - 2 * b[0] + a[0], e[1] - 2 * b[1] + a[1]) / scale;
      assert.ok(j < 0.04, `jerk ${j} at ${i} (${rows[i - 1].kind} to ${rows[i].kind})`);
    }
    for (const r of rows.slice(32)) assert.ok(gap(c.slotsAt(r.t, poseOf, 0.3).get("b").shown.p[1], r.at) < 0.01 * scale, "replayed");
    const tr = c.recording.tracks.find((x) => x.id === "b" && x.aside), j = tr.n - 1;
    assert.ok(gap(c.slotsAt((tr.from + j) * DT, poseOf).get("b").shown.p[1], rows.find((r) => Math.round(r.t * 60) === tr.from + j).at) < 0.03 * scale, "replayed on the way out");
  }
  // Seen from inside the quarterback, nothing is moved for him.
  assert.ok(!run(1, false).c.recording.tracks.some((x) => x.aside));
});
