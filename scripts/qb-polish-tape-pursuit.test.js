"use strict";

// Breakdown, lean into the hit and missed tackles
// (qb/gfx/anim/layers/pursuit.js), on a staged chase.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };

const M = {};
let make;
test.before(async () => {
  const files = {
    core: "gfx/anim/core.js", cap: "js/gameday/captured.js", gltf: "gfx/anim/gltf.js", themes: "js/render/teams.js",
    lib: "gfx/anim/locomotion/library.js", plays: "../scripts/gfx-preview/plays.js",
    read: "gfx/anim/layers/pursuit/read.js", layer: "gfx/anim/layers/pursuit.js", sim: "js/sim/contact.js", miss: "gfx/anim/layers/pursuit/miss.js",
  };
  await Promise.all(Object.entries(files).map(async ([k, f]) => (M[k] = await load(f))));
  const builds = M.core.describeBuilds({ receiver: await M.gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) }, M.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin")));
  M.theme = M.themes.resolveTheme({ playbook: "reid", seedKey: "pursuit", kickoff: "day", weather: { kind: "clear" } });
  const clips = M.cap.parseClips(bytes("js/gameday/assets/mocap.bin"));
  make = (layers = ["pursuit"]) => M.core.createCore({ clips, theme: M.theme, builds, layers, passer: false });
});

const ease = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
// A path through (x, y) at time `at`, moving at vel(t).
function path2(x, y, at, vel) {
  const h = 1 / 120, pts = [[0, 0]];
  for (let i = 1; i <= 600; i++) { const [vx, vy] = vel(i * h), [px, py] = pts[i - 1]; pts.push([px + vx * h, py + vy * h]); }
  const get = (t) => { const u = Math.max(0, Math.min(599, t / h)), i = Math.floor(u), f = u - i; return [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * f, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * f]; };
  const [ax, ay] = get(at);
  return (t) => { const [px, py] = get(t); return [px - ax + x, py - ay + y]; };
}

// A snap frozen after the start, with one carrier and one defender moved
// by hand and everyone else parked out of the way.
function stage({ car, def, misses = [], moves = [], breakdowns = [], old = false, down = null, layers, fps = 60, extra = {}, qb = null, solid = true }) {
  const P = M.plays.PLAYS.find((p) => p.id === "pass");
  const play = M.plays.createPlay(JSON.parse(fs.readFileSync(path.join(__dirname, `fixtures/first-snaps/${P.date}.json`), "utf8")), { ...P, pre: 0.05 });
  const s = play.state;
  for (let i = 0; i < 600 && (s.phase === "presnap" || s.t < 0.3); i++) play.tick();
  assert.notEqual(s.phase, "presnap");
  const t0 = s.t, ox = 26.6, oy = 40, all = [...s.offense, ...s.defense];
  all.forEach((p, i) => Object.assign(p, { x: 3 + (i % 11) * 1.5, y: 12 - Math.floor(i / 11) * 2, vx: 0, vy: 0, facing: Math.PI / 2, block: null, rush: null, route: null, routeKey: null, status: "idle", down: 0, trail: [], blockedUntil: 0, shedUntil: 0 }));
  const c = qb ? s.qb : s.offense.find((p) => p.pos === "WR"), d = s.defense.find((p) => p.pos === "CB") || s.defense[s.defense.length - 1];
  Object.assign(s, { phase: "yac", carrier: c.id, yacStart: t0, throwInfo: null, catchFrom: null });
  Object.assign(s.ball, { state: "carried", holder: c.id });
  // `qb`: the quarterback runs it himself.
  if (qb) { Object.assign(s, { phase: "live", carrier: null, yacStart: undefined, qbRunner: true, crossedAt: t0, ...qb(t0) }); s.ball.state = "held"; }
  if (old) { s.physics = 1; for (const k of ["moves", "misses", "breakdowns", "blocks", "tackle"]) delete s[k]; for (const p of all) delete p.kin; }
  else Object.assign(s, { physics: 2, moves: [], misses: [], breakdowns: [], blocks: [], tackle: null });
  // Without solid bodies some missed tacklers stay on their feet.
  if (!solid) delete s.solid;
  const shift = (r) => ({ ...r, id: d.id, carrier: c.id, t0: r.t0 + t0, t1: r.t1 + t0 });
  const put = (p, f, t) => {
    const [x, y] = f(t), [x2, y2] = f(t + 0.01);
    Object.assign(p, { x: ox + x, y: oy + y, vx: (x2 - x) * 100, vy: (y2 - y) * 100 });
    if (Math.hypot(p.vx, p.vy) > 1) p.facing = Math.atan2(p.vy, p.vx);
  };
  const core = make(layers), dt = 1 / fps;
  let t = 0, now = 1, cut = true;
  const G = {
    core, s, c, d, t0,
    get t() { return t; },
    get m() { return core.men.get(d.id); },
    place(u) {
      t = u; s.t = t0 + u;
      put(c, car, u); put(d, def, u);
      Object.assign(s.ball, { x: c.x, y: c.y, z: 1.2 });
      const span = down || (misses[0] && [misses[0].t0, misses[0].t1]);
      d.down = span && u >= span[0] && u < span[1] ? span[1] - u : 0;
      if (Math.hypot(d.vx, d.vy) <= 1 && !(d.down > 0)) d.facing = Math.atan2(c.y - d.y, c.x - d.x);
      for (const p of [c, d]) { if (p.trail.length && p.trail[p.trail.length - 1].t >= s.t) p.trail = p.trail.filter((e) => e.t < s.t); p.trail.push({ t: s.t, x: p.x, y: p.y, vx: p.vx, vy: p.vy }); }
      if (!old) { s.moves = moves.filter((r) => r.t0 <= u).map((r) => ({ ...shift(r), id: c.id })); s.misses = misses.filter((r) => r.t0 <= u).map(shift); s.breakdowns = breakdowns.filter((r) => r.t0 <= u).map(shift); }
    },
    frame(h = dt, more = {}) {
      now += h;
      const out = core.update({ state: s, theme: M.theme, now, lead: 0, cut, ...extra, ...more });
      cut = false;
      assert.equal(core.layerErrors.length, 0, core.layerErrors[0] && String(core.layerErrors[0].err.stack));
      const m = G.m;
      if (m) assert.ok(m.fk.gp.every(Number.isFinite) && m.pose.q.every(Number.isFinite), "a sound pose");
      return out;
    },
    until(end, each) { while (t < end - 1e-6) { G.place(t + dt); G.frame(); if (each) each(G.m, t); } return G.m; },
  };
  G.place(0); G.frame(0);
  return G;
}

const mid = (g, a, b, k) => (g[a * 3 + k] + g[b * 3 + k]) / 2;
function lean(m) {
  const g = m.fk.gp, [x, y, z] = [0, 1, 2].map((k) => mid(g, 8, 18, k) - mid(g, 12, 22, k));
  return (Math.atan2(Math.hypot(x, z), y) * 180) / Math.PI;
}
const hip = (m) => m.fk.gp[4] / m.sk.rig.world[4];
const width = (m) => Math.abs(m.fk.gp[42] - m.fk.gp[72]);

const front = () => ({
  car: path2(0, 0, 0, () => [0, 5]),
  def: path2(0.2, 7 + M.read.touchOf(true), 1.4, (t) => [0, -(6 - 3.5 * ease(0.8, 1.1, t))]),
  breakdowns: [{ t0: 0.9, t1: 1.45 }],
});
const downFor = (kind) => M.read.missFor(kind);
const missed = (kind, len = downFor(kind), off = 0.8) => ({
  car: path2(0, 0, 0, (t) => [4.5 * ease(0.7, 0.95, t), 6]),
  def: path2(0.4, 6 + off, 1, (t) => [0.6, -(t < 1 ? 4 : Math.max(0, 4 - 5.7 * (t - 1)))]),
  misses: [{ t0: 1, t1: 1 + len, kind }],
});

test("the approach gathers a third of a second out and leans in at the end", () => {
  // Gaps below are given for a reach of 1.15 yd.
  const more = M.read.touchOf(true) - 1.15;
  const read = (x, y, ...a) => M.read.readApproach(M.read.createRead(), x, y + Math.sign(y) * more, ...a, 10, true);
  const far = read(0, -16, 0, -7, 0, 6);
  assert.ok(far.drive > 0.9 && far.gather === 0 && far.hit === 0);
  // Closing at 8 yd/s: still running 0.6 s out, down by 0.2 s out.
  const out = (sec) => read(0, -(1.15 + 8 * sec), 0, -3, 0, 5);
  assert.ok(out(0.6).gather < 0.1 && out(0.6).drive > 0.25, "he keeps running");
  assert.ok(out(0.4).gather < 0.5);
  const soon = out(0.25);
  assert.ok(soon.gather > 0.6 && soon.hit < 0.6 && soon.wrap < 0.1, "down, with the hands still in");
  const hit = read(0, -1.3, 0, -3, 0, 5);
  assert.ok(hit.hit > 0.9 && hit.wrap > 0.8);
  // At the same closing speed a man waiting sets before one closing fast.
  const waits = read(0, -(1.15 + 8 * 0.4), 0, 0, 0, 8).gather;
  assert.ok(waits > out(0.4).gather + 0.2, `waiting ${waits.toFixed(2)}`);
  // A record begun well out shows no sooner than it should.
  assert.ok(M.read.breakdownDepth(M.read.readApproach(M.read.createRead(), 0, -9, 0, -3, 0, 5, 10, true)) < 0.3);
  const behind = read(0.3, 1.4, 0, 8, 0, 7);
  assert.ok(behind.reach > 0.8 && behind.gather < 0.1 && behind.hit > 0.6);
  assert.ok(read(0, 8, 0, 8.5, 0, 7).urge > read(0, 26, 0, 5, 0, 7).urge + 0.3, "effort varies");
  const L = [{ id: "a", t0: 2, t1: 2.4 }];
  assert.equal(M.read.recordOf(L, "a", 1.9), null, "nothing ahead of its time");
  assert.equal(M.read.recordOf(L, "a", 2.1), L[0]);
  assert.equal(M.read.recordOf(undefined, "a", 2.1), null);
  const T = { by: "a", helpers: [{ id: "b", t: 3 }] };
  assert.ok(M.read.inTackle(T, "a", 2) && !M.read.inTackle(T, "b", 2.9) && M.read.inTackle(T, "b", 3));
});

test("a miss is played to suit its kind and length", () => {
  const { styleOf, timeMiss, spanOf } = M.miss;
  assert.equal(styleOf("juke", 0.5, 7), "lunge");
  assert.equal(styleOf("stiff", 0.9, 7), "shove");
  assert.equal(styleOf("dive", 2, 7), "dive");
  assert.equal(styleOf("juke", 0.9, 7, true), "grab", "out of reach he stays up");
  const seen = new Set();
  for (let i = 0; i < 40; i++) seen.add(styleOf("juke", 0.9, i));
  assert.ok(seen.has("lunge") && seen.size >= 2, "some go down and some stay up");
  for (const style of ["lunge", "sprawl", "trip", "dive"]) {
    const o = { style };
    const len = downFor("juke");
    timeMiss(o, len);
    assert.ok(spanOf(o) >= len && spanOf(o) < len + 0.6, `${style} lasts ${spanOf(o)}`);
    timeMiss(o, 3);
    assert.ok(Math.abs(o.end - 3) < 1e-9);
  }
});

test("head-on he sinks, widens and arrives leaning", () => {
  const G = stage(front()), B = stage({ ...front(), layers: [] });
  let drop = 0, wide = 0, n = 0;
  assert.ok(G.until(0.85).pursuit.gather.x < 0.25, "still running half a second out");
  G.until(1.2); B.until(1.2);
  assert.ok(G.m.pursuit.gather.x > 0.6, "gathered 0.2 s out");
  for (let i = 0; i < 12; i++) {
    const m = G.until(G.t + 1 / 60), b = B.until(B.t + 1 / 60);
    drop += hip(b) - hip(m); wide += width(m) - width(b); n++;
  }
  assert.ok(drop / n > 0.04, `hips drop ${(drop / n).toFixed(3)}`);
  assert.ok(wide / n > 0.05, `feet widen ${(wide / n).toFixed(3)}`);
  const m = G.until(1.4);
  assert.equal(m.layer, "pursuit");
  assert.ok(lean(m) > 36 && lean(m) < 62, `lean ${lean(m).toFixed(1)}`);
  const was = m.fk.gp.slice();
  assert.deepEqual(G.frame(0).men.find((x) => x.id === m.id).fk.gp, was, "a held frame holds");
});

test("a missed tackler goes down and gets back up", () => {
  const G = stage(missed("dive"));
  let low = 9, jump = 0, last = null;
  G.until(1.8 + downFor("dive"), (m) => {
    low = Math.min(low, hip(m));
    const g = m.fk.gp, cur = [g[18] - g[3], g[19], g[20] - g[5]];
    if (last && G.t > 0.5) jump = Math.max(jump, Math.hypot(cur[0] - last[0], cur[1] - last[1], cur[2] - last[2]));
    last = cur;
    if (Math.abs(G.t - 1.4) < 0.008) {
      assert.equal(m.layer, "pursuit");
      const was = g.slice();
      G.frame(0);
      assert.deepEqual(m.fk.gp, was, "a held frame holds");
    }
  });
  assert.ok(low < 0.5, `lowest hips ${low.toFixed(2)}`);
  assert.ok(jump < 0.2, `head jumps ${jump.toFixed(3)}`);
  assert.ok(hip(G.m) > 0.7 && !G.m.pursuit.miss.on, "back on his feet");
});

test("misses hold up enlarged, at other frame rates and after a cut", () => {
  for (const [kind, fps, extra] of [["juke", 20, { scale: 1.75, ballScale: 1.5 }], ["stiff", 144, { scale: 1.14 }], ["dive", 60, {}]]) {
    const G = stage({ ...missed(kind), fps, extra });
    G.until(1.35);
    assert.ok(G.m.pursuit.miss.on, kind);
    const style = G.m.pursuit.miss.style, h = hip(G.m);
    G.place(1.35); G.frame(0, { cut: true });
    assert.equal(G.m.pursuit.miss.style, style);
    assert.ok(Math.abs(hip(G.m) - h) < 0.12, `${kind}: cut lands near the played pose`);
    G.until(1.8 + downFor(kind));
    assert.ok(!G.m.pursuit.miss.on && hip(G.m) > 0.7, kind);
  }
});

test("a miss plays again after going back before the catch", () => {
  const G = stage(missed("juke"));
  G.until(1.8 + downFor("juke"));
  assert.ok(!G.m.pursuit.miss.on);
  // A replay keeps its records while the ball is in the air, and the
  // miss comes on the frame of the catch.
  const kept = G.s.misses;
  G.place(0.8); Object.assign(G.s, { phase: "air", carrier: null, misses: kept });
  G.frame(0, { cut: true });
  Object.assign(G.s, { phase: "yac", carrier: G.c.id });
  for (let i = 0; i <= 18; i++) { G.place(1 + i / 60); G.s.misses = kept; G.frame(); }
  assert.ok(G.m.pursuit.miss.on && G.m.layer === "pursuit");
});

test("without records a defender floored beside the carrier stumbles", () => {
  const G = stage({ ...missed("juke"), misses: [], old: true, down: [1, 1.55] });
  G.until(1.25);
  assert.ok(G.m.pursuit.miss.on && G.m.layer === "pursuit");
  assert.ok(lean(G.m) > 30);
  G.until(2.2);
  assert.ok(!G.m.pursuit.miss.on);
});

test("out of reach he grabs after the carrier and stumbles on", () => {
  const G = stage({ ...missed("juke", downFor("juke"), 2.3), solid: false });
  let low = 9, most = 0;
  G.until(1.3, (m) => { low = Math.min(low, hip(m)); most = Math.max(most, lean(m)); });
  assert.equal(G.m.pursuit.miss.style, "grab");
  assert.ok(low > 0.6 && most > 28, `hips ${low.toFixed(2)}, lean ${most.toFixed(0)}`);
  G.until(1.8 + downFor("juke"));
  assert.ok(!G.m.pursuit.miss.on);
});

test("a miss answers an escape begun well before it", () => {
  const { moveOf, escapeAt, escapeFrom } = M.read;
  const q = { id: "c", kind: "juke", side: 1, t0: 2, t1: 2.6 }, other = { id: "c", kind: "cut", side: -1, t0: 4, t1: 4.5 };
  const r = { id: "d", carrier: "c", kind: "juke", t0: 2.7, t1: 3.8 };
  assert.equal(moveOf([other, q], r, "c"), q);
  assert.equal(moveOf([q], { ...r, t0: 4 }, "c"), null);
  assert.equal(escapeAt([other, q], [r], "c", 1.9), null, "nothing ahead of its time");
  assert.equal(escapeAt([other, q], [r], "c", 2.3), q);
  assert.equal(escapeAt([other, q], [r], "c", 2.8), null, "answered");
  assert.ok(escapeFrom(1.2, 3.5, 0, -4, 0, 6, 1, "juke") < escapeFrom(-1.2, 3.5, 0, -4, 0, 6, 1, "juke"));
  assert.equal(escapeFrom(0, 9, 0, -4, 0, 6, 1, "juke"), Infinity);
});

test("the man an escape is meant for commits before the miss", () => {
  if (!(M.read.ESCAPE > 0)) return;
  const run = (moves) => {
    // The carrier breaks off to the side while still two yards away.
    const G = stage({ car: path2(0, 0, 1, (t) => [5 * ease(0.65, 0.85, t), 4]), def: path2(1.7, 1.0, 1, () => [0, -2]), moves });
    return G.until(0.95).pursuit.hit.x;
  };
  const fooled = run([{ t0: 0.65, t1: 1.2, kind: "juke", side: 1 }]), plain = run([]);
  assert.ok(fooled > 0.6 && fooled > plain + 0.1, `committed ${fooled.toFixed(2)} against ${plain.toFixed(2)}`);
});

test("a stiff arm reels him only when the carrier plays one", () => {
  if (!(M.read.ESCAPE > 0)) return;
  const run = (as) => {
    const G = stage({ ...missed("stiff"), moves: [{ t0: 0.7, t1: 1.3, kind: "stiff", side: -1 }], solid: false });
    G.core.men.get(G.c.id).runner = { run: { pick: { t0: G.t0 + 0.7 }, pickAs: as } };
    return G.until(1.1).pursuit.miss.style;
  };
  assert.equal(run("stiff"), "shove");
  assert.ok(["lunge", "sprawl", "trip"].includes(run("juke")));
  assert.ok(["lunge", "sprawl", "trip"].includes(run("cover")));
});

test("on a settled run a breakdown recorded early still comes late", () => {
  const at = (sec, set) => M.read.breakdownDepth(M.read.readApproach(M.read.createRead(), 0, -(0.8 + 5 * sec), 0, -2, 0, 3, 10, true, set));
  assert.ok(at(0.8, true) < 0.3, "settling only");
  assert.ok(at(0.2, true) > 0.8);
  assert.ok(M.read.settledRun({ runFit: {}, phase: "yac" }) && !M.read.settledRun({ phase: "yac" }));
});

test("on a screen a chaser still gaining runs on, and one losing ground dives", () => {
  const read = (cv) => M.read.readApproach(M.read.createRead(), 0, M.sim.CONTACT.dive || 1.8, 0, 6, 0, cv, 10, true, false, true);
  if (M.sim.CONTACT.dive > 0) {
    assert.ok(read(5).lunge < 0.3 && read(5).hit < 0.3, "gaining, he runs him down");
    assert.ok(read(6.8).lunge > 0.8 && read(6.8).hit > 0.8, "losing ground, he dives");
  }
  const s = { phase: "yac", screen: { kind: "rb", targetId: "c" } };
  assert.ok(M.read.screenRun(s, "c") && !M.read.screenRun(s, "x") && !M.read.screenRun({ phase: "yac", screen: { targetId: "c" } }, "c"));
});

test("a quarterback who kept it is chased from the mesh, live and on a tape", () => {
  const { isRunner, carriedFor } = M.layer, q = { id: "q", side: "O", y: 20 };
  const s = { phase: "live", t: 2, los: 25, qb: q, ball: { state: "held" }, physics: 2, optionKeep: true, rpoRun: {}, scramble: { t0: 1 }, qbRunner: true };
  assert.equal(carriedFor(s, q), 1);
  // The tape knows when he crossed, and may not call him a runner yet.
  const tape = { ...s, tape: true, crossedAt: 2.5, qbRunner: false };
  assert.ok(isRunner(tape) && carriedFor(tape, q) === 1);
  assert.equal(carriedFor({ ...tape, t: 0.5 }, q), -1);
  assert.equal(M.read.qbRun(s), "keep");
  assert.equal(M.read.qbRun({ phase: "live", free: {} }), "free");
  assert.equal(M.read.qbRun({ phase: "live" }), "");
});

test("chasing a quarterback he gathers on the record and plays the recorded miss", () => {
  const qb = (t0) => ({ free: { since: t0, broke: t0 } });
  const read = (sec) => M.read.readApproach(M.read.createRead(), 0, -(M.read.qbTouch("free") + 7 * sec), 0, -2, 0, 5, 10, true, false, false, "free");
  assert.ok(M.read.breakdownDepth(read(0.9)) < 0.3, "a record begun well out waits");
  assert.ok(M.read.breakdownDepth(read(0.3)) > 0.6);
  const G = stage({ ...front(), qb });
  assert.ok(G.until(1.15).pursuit.gather.x > 0.6, "gathered 0.25 s out");
  assert.ok(lean(G.until(1.4)) > 36);
  const X = stage({ ...missed("juke", downFor("juke"), 1.5), qb });
  const miss = X.until(1.2).pursuit.miss;
  assert.ok(miss.on && miss.rec && miss.style !== "grab", `missed with a ${miss.style}`);
  // A keeper's misses go unrecorded.
  const K = stage({ ...missed("juke"), misses: [], down: [1, 1.55], solid: false, qb: (t0) => ({ optionKeep: true, rpoRun: { fam: "option" }, scramble: { t0, dir: 1 } }) });
  assert.equal(K.until(1.2).pursuit.miss.style, "stumble");
});
