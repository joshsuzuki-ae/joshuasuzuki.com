"use strict";

// Reactions after the whistle, the huddle and standing about
// (qb/gfx/anim/layers/react.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };

const mods = {};
let env;
test.before(async () => {
  const files = {
    core: "gfx/anim/core.js", cap: "js/gameday/captured.js", gltf: "gfx/anim/gltf.js", themes: "js/render/teams.js",
    lib: "gfx/anim/locomotion/library.js", plays: "../scripts/gfx-preview/plays.js", motion: "js/gameday/motion.js",
    cast: "gfx/anim/layers/react/cast.js", moves: "gfx/anim/layers/react/moves.js", poser: "gfx/anim/layers/react/poser.js",
    vision: "js/sim/vision.js", knobs: "js/sim/knobs.js",
  };
  await Promise.all(Object.entries(files).map(async ([k, f]) => (mods[k] = await load(f))));
  const builds = mods.core.describeBuilds({ receiver: await mods.gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) }, mods.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin")));
  const theme = mods.themes.resolveTheme({ playbook: "reid", seedKey: "react", kickoff: "day", weather: { kind: "clear" } });
  env = { clips: mods.cap.parseClips(bytes("js/gameday/assets/mocap.bin")), theme, builds };
});

const core = (o = {}) => mods.core.createCore({ ...env, layers: ["react"], ...o });
const play = (P) => mods.plays.createPlay(JSON.parse(fs.readFileSync(path.join(__dirname, `fixtures/first-snaps/${P.date}.json`), "utf8")), { ...P, pre: 0.05 });
const snap = (id) => play(mods.plays.PLAYS.find((p) => p.id === id));
// Plays to use when the shared ones no longer end as these tests need.
const PICKED = { date: "2026-12-27", book: "shanahan", pick: "o_Y", at: 3.2 };
const CARRIED = { date: "2027-01-06", book: "reid", pick: "o_RB", at: 3.2 };
const ending = (id, kind, spare) => (snap(id).finish().state.result.kind === kind ? snap(id) : play(spare));
// A core showing one state, `step(seconds)` moving it on.
function show(c, state, more = {}) {
  let now = 1, cut = true, d = null;
  const v = {
    get d() { return d; },
    frame(dt, extra) { now += dt; d = c.update({ state, theme: env.theme, now, lead: 0, cut, ...more, ...extra }); cut = false; return d; },
    step(sec, dt = 1 / 30, each) { for (let t = 0; t < sec - 1e-9; t += dt) { v.frame(dt); if (each) each(d); } return d; },
  };
  v.frame(0);
  return v;
}
const driven = (d) => d.men.filter((m) => m.layer === "react");
const sane = (c, d) => {
  assert.deepEqual(c.layerErrors.map((e) => String(e.err && e.err.stack)), []);
  for (const m of d.men) assert.ok(m.fk.gp.every(Number.isFinite) && m.pose.q.every(Number.isFinite), `${m.id} has a bad pose`);
};
const hands = (m) => Math.max(m.fk.gp[31], m.fk.gp[61]);

test("each ending reads as its own kind", () => {
  const read = (result, down = 1, togo = 10) => mods.cast.readOutcome({ result, down, togo });
  assert.equal(read(null).kind, "none");
  assert.equal(read({ kind: "complete", yards: 12, td: true }).kind, "score");
  assert.equal(read({ kind: "int", turnover: true }).kind, "takeaway");
  assert.equal(read({ kind: "complete", yards: 11 }).kind, "first");
  assert.equal(read({ kind: "run", yards: 4 }).kind, "gain");
  assert.equal(read({ kind: "run", yards: 2 }, 3, 5).kind, "stop");
  assert.equal(read({ kind: "sack", yards: -6 }).won, "D");
  const miss = read({ kind: "incomplete", why: "dropped" });
  assert.equal(miss.kind, "miss");
  assert.ok(miss.drop);
});

test("every move gives a finite shape, and every repertoire names real moves", () => {
  const S = mods.poser.createShape();
  for (const set of Object.values(mods.cast.SETS)) for (const mv of set) assert.ok(mv);
  for (const mv of Object.values(mods.moves.MOVES)) {
    for (const u of [0.1, 0.5, 0.9]) for (const t of [0, 0.3, 1.1, 4]) {
      mods.poser.resetShape(S);
      mv.fn(S, t, { a: u, b: u, c: u, d: u, ph: 1, girth: 0.05 });
      assert.ok(S.c.every(Number.isFinite) && S.a[0].every(Number.isFinite) && S.a[1].every(Number.isFinite), mv.name);
    }
  }
});

test("a first down is signalled within half a second, with varied and staggered reactions", () => {
  const s = snap("pass").finish().state, c = core(), v = show(c, s);
  const began = new Set();
  const d = v.step(0.6, 1 / 30, (f) => { for (const m of f.men) if (m.react && m.react.on && !m.seen) { m.seen = true; began.add(m.react.wait.toFixed(3)); } });
  sane(c, d);
  const on = driven(d);
  assert.ok(on.length >= 12, `${on.length} players react`);
  assert.ok(new Set(on.map((m) => m.react.move.name)).size >= 6);
  assert.ok(began.size >= 8);
  const signer = on.find((m) => m.react.part.role === "signal");
  assert.ok(signer, "someone signals the first down");
  assert.ok(on.some((m) => m.react.part.mood === "calm"), "some stay subdued");
  for (const id of d.ctx.fallers) assert.ok(!on.some((m) => m.id === id), `${id} is left alone on the turf`);
  // A held frame holds.
  const was = on[0].fk.gp.slice();
  assert.deepEqual(v.frame(0).men.find((m) => m.id === on[0].id).fk.gp, was);
  sane(c, v.step(2.5));
});

test("the defense celebrates an interception and the passer reacts once his throw is done", () => {
  const p = ending("pick", "int", PICKED), s = p.state, c = core();
  while (!p.over && s.phase !== "air") p.tick();
  assert.equal(s.phase, "air", "the ball is thrown");
  const v = show(c, s);
  let early = false, over = false;
  const watch = (d) => {
    const q = d.men.find((m) => m.id === s.qb.id);
    if (q.qb && q.qb.on && q.react && q.react.posed) { over = true; if (q.qb.th && !q.qb.th.done) early = true; }
  };
  while (!p.over) { p.tick(); p.tick(); watch(v.frame(1 / 30)); }
  assert.equal(s.result && s.result.kind, "int", "the ball is intercepted");
  const d = v.step(1.2, 1 / 30, watch);
  sane(c, d);
  const D = driven(d).filter((m) => m.it.p.side === "D");
  assert.ok(D.filter((m) => m.react.part.mood === "joy").length >= 6);
  assert.ok(D.filter((m) => hands(m) > m.fk.gp[19]).length >= 2, "hands go up");
  assert.ok(driven(d).filter((m) => m.it.p.side === "O").every((m) => m.react.part.mood !== "joy"));
  assert.ok(!early, "nothing over the follow-through");
  assert.ok(over || d.men.find((m) => m.id === s.qb.id).layer === "react");
});

test("reactions hold up enlarged, in slow motion, at 20 fps and in first person", () => {
  const s = snap("deep").finish().state;
  for (const [more, dt] of [[{ scale: 1.75, ballScale: 1.5 }, 1 / 20], [{ scale: 1.14 }, 0.004], [{ eyes: s.qb.id }, 1 / 30]]) {
    const c = core(), v = show(c, s, more);
    const d = v.step(dt < 0.01 ? 0.4 : 0.8, dt);
    sane(c, d);
    assert.ok(driven(d).length >= 5);
    assert.ok(!driven(d).some((m) => m.intent.eyes));
  }
});

test("a cut into the aftermath shows reactions at once; tapes are left alone", () => {
  const p = snap("deep").finish(), s = p.state, c = core();
  const v = show(c, s, { contactReplay: true, fallers: mods.motion.whoFalls(s), deadFor: 1.2 });
  sane(c, v.d);
  assert.ok(driven(v.d).length >= 8);
  p.show(60);
  const d = v.frame(1 / 30, { contactReplay: undefined, fallers: undefined, replay: true, cut: true, tape: { t: 1, step: 60, fraction: 0, phase: "live", holding: false, paused: false, duration: p.frames.length / 60 } });
  sane(c, d);
  assert.equal(driven(d).length, 0);
});

test("hidden defenders play no part", () => {
  const s = snap("sack").finish().state, c = core();
  const vis = { ...mods.vision.visionFor(s, mods.knobs.KNOBS), angle: 0.3 }, mem = new Map();
  mods.vision.rememberAll(mem, s, 4.8);
  mods.vision.updateMemory(mem, s, vis, 5);
  const hidden = s.defense.filter((q) => mods.vision.seen(vis, q.x, q.y) < 0.2).map((q) => q.id);
  assert.ok(hidden.length > 0);
  const d = show(c, s, { vision: { v: vis, mem, now: 5 } }).step(0.6);
  sane(c, d);
  const sc = driven(d)[0].react.scene;
  for (const id of hidden) assert.ok(!sc.by.has(id) && sc.hero !== id);
});

// The games' huddle and break (placeHuddle in either main.js).
function huddle(s, fp) {
  const H = Math.PI / 2;
  const spot = (p) => {
    const cx = s.ballX, cy = s.los - (fp ? 8 : 9), line = p.pos === "OL";
    if (p.pos === "QB") return fp ? { x: cx, y: cy - 3.6, f: H } : { x: cx, y: cy + 1.7, f: -H };
    const row = s.offense.filter((q) => (q.pos === "OL") === line && q.pos !== "QB");
    const x = (row.indexOf(p) - (row.length - 1) / 2) * (line ? 1.25 : fp ? 1.1 : 1.05);
    if (fp) return { x: cx + x, y: line ? cy + 0.5 - Math.abs(x) * 0.22 : cy + 1.7 - Math.abs(x) * 0.2, f: -H };
    return { x: cx + x, y: line ? cy - 1.1 - Math.abs(x) * 0.12 : cy + 0.1 - Math.abs(x) * 0.18, f: H };
  };
  const men = s.offense.map((p, i) => ({ p, h: spot(p), x: p.x, y: p.y, f: p.facing, delay: p.pos === "OL" ? 0 : fp && p.pos === "QB" ? 0.28 : 0.08 + (i % 5) * 0.04 }));
  return (k) => {
    for (const m of men) {
      const { p, h } = m, u = Math.max(0, Math.min(1, (k - m.delay) / 0.72)), e = u * u * (3 - 2 * u), dx = m.x - h.x, dy = m.y - h.y, a = Math.atan2(dy, dx);
      const sp = u > 0 && u < 1 ? (Math.hypot(dx, dy) / (1.6 * 0.72)) * 9 * u * (1 - u) : 0;
      Object.assign(p, { x: h.x + dx * e, y: h.y + dy * e, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, facing: sp > 0 ? a : u <= 0 ? h.f : m.f });
    }
  };
}
const off = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

// Waits in the huddle, breaks and settles at the line.
function breakHuddle(s, fp, more, dt, each) {
  const put = huddle(s, fp), c = core();
  s.atLine = false; s.t = 3; put(0);
  const v = show(c, s, { ...more, huddle: true });
  for (let t = 0; t < 0.4; t += dt) { s.t += dt; v.frame(dt); }
  const before = v.d;
  sane(c, before);
  const seen = driven(before).filter((m) => m.it.p.side === "O" && m.it.p !== s.qb).map((m) => ({ move: m.react.move.name, off: off(m.react.face, Math.atan2(s.qb.y - m.frame.y, s.qb.x - m.frame.x)) }));
  const waiting = driven(before).filter((m) => m.it.p.side === "D").length;
  let cuts = 0;
  const watch = (d) => { for (const m of d.men) if (m.cut) cuts++; };
  for (let t = dt; t < 1.6; t += dt) { put(t / 1.6); s.t += dt; const d = v.frame(dt); watch(d); if (each) each(d, t); }
  sane(c, v.d);
  put(1); s.atLine = true; s.t = 0;
  let left = -1;
  for (let t = 0; t < 0.8; t += dt) { s.t += dt; const d = v.frame(dt, { huddle: false }); watch(d); if (left < 0) left = driven(d).length; }
  sane(c, v.d);
  return { seen, waiting, cuts, left, d: v.d };
}

test("the huddle faces the quarterback in varied poses, keeps out of his eye and eases into the stance", () => {
  const s = snap("pass").state;
  // Under center, the back's straight way runs through the quarterback.
  const rb = s.offense.find((p) => p.pos === "RB");
  const put = (p, x, y) => { p.x = s.ballX + x; p.y = s.los + y; p.home = { x: p.x, y: p.y }; };
  put(s.qb, 0, -0.9); put(rb, 0, -7);
  let game = 9, drawn = 9, clap = false;
  const r = breakHuddle(s, true, { eyes: s.qb.id }, 1 / 30, (d) => {
    const m = d.men.find((q) => q.id === rb.id);
    game = Math.min(game, Math.hypot(rb.x - s.qb.x, rb.y - s.qb.y));
    drawn = Math.min(drawn, Math.hypot(m.frame.x - s.qb.x, m.frame.y - s.qb.y));
    if (d.men.some((q) => q.react && q.react.move && q.react.move.name === "breakClap")) clap = true;
    assert.ok(!driven(d).some((q) => q.intent.eyes));
  });
  assert.equal(r.seen.length, 10);
  assert.ok(new Set(r.seen.map((o) => o.move)).size >= 5);
  assert.ok(r.seen.every((o) => o.off < 0.2), "everyone faces the caller");
  assert.ok(r.waiting >= 8, "defenders wait about");
  assert.ok(clap);
  assert.ok(game < 0.8 && drawn > 1.1, `passes ${drawn.toFixed(2)} yd off, was ${game.toFixed(2)}`);
  assert.equal(r.cuts, 0, "nobody is cut on the way or on arriving");
  assert.ok(r.left > 10, "the stance fades in");
  assert.equal(driven(r.d).length, 0);
  assert.ok(r.d.men.every((m) => !m.react || !m.react.mode));
});

test("the huddle seen from outside holds up enlarged, at 20 fps, in slow motion and with defenders hidden", () => {
  const s = snap("tackle").state;
  const r = breakHuddle(s, false, { scale: 1.75 }, 1 / 20);
  assert.equal(r.seen.length, 10);
  assert.ok(r.seen.every((o) => o.off < 0.2));
  assert.equal(r.cuts, 0);
  assert.equal(driven(r.d).length, 0);

  const t = snap("pass").state, put = huddle(t, false), c = core();
  put(0); t.atLine = false;
  const hide = new Set(t.defense.slice(0, 6).map((p) => p.id));
  const v = show(c, t, { huddle: true, hide });
  for (let i = 0; i < 20; i++) { t.t += 0.004; v.frame(0.004); }
  const d = v.d;
  sane(c, d);
  const H = driven(d)[0];
  assert.ok(H);
  const was = H.fk.gp.slice();
  assert.deepEqual(v.frame(0).men.find((m) => m.id === H.id).fk.gp, was);
  assert.ok(!d.men.some((m) => hide.has(m.id)));
  // First seen halfway to the line.
  put(0.5);
  const c2 = core(), w = show(c2, t, { huddle: true });
  for (let k = 0.5; k < 0.9; k += 0.02) { put(k); t.t += 1 / 30; w.frame(1 / 30); }
  assert.ok(driven(w.d).length >= 10);
  sane(c2, w.d);
});

test("men left behind the play watch it, and carry that over the whistle", () => {
  const p = ending("tackle", "complete", CARRIED), s = p.state, c = core();
  while (s.phase !== "yac" && !p.over) p.tick();
  assert.equal(s.phase, "yac");
  const v = show(c, s);
  const seen = new Set(), moves = new Set();
  let last = [];
  while (!p.over && s.phase !== "dead") {
    p.tick(); p.tick();
    if (s.phase === "dead") break;
    const d = v.frame(1 / 30);
    last = driven(d).filter((m) => m.react.free > 0);
    for (const m of last) {
      assert.ok(m.id !== s.carrier && m.it.p !== s.qb && !m.intent.why);
      seen.add(m.id); moves.add(m.react.move.name);
    }
  }
  sane(c, v.d);
  assert.ok(seen.size >= 2, `${seen.size} men idle`);
  assert.ok(moves.size >= 2);
  assert.equal(s.phase, "dead");
  assert.ok(last.length > 0);
  const id = last[0].id, w = last[0].react.w;
  const m = v.frame(1 / 30).men.find((q) => q.id === id);
  assert.equal(m.react.mode, "after");
  assert.ok(m.react.w > w - 0.2, "no snap back at the whistle");
  sane(c, v.step(0.5));
});

test("before the throw, blockers and rushers are left alone", () => {
  const p = snap("deep"), s = p.state, c = core();
  while (!p.over && s.t < 1.1) p.tick();
  const v = show(c, s);
  while (s.phase === "live" || s.phase === "air") {
    p.tick(); p.tick();
    if (s.phase !== "live" && s.phase !== "air") break;
    for (const m of driven(v.frame(1 / 30))) assert.ok(m.it.p.pos !== "OL" && !m.it.p.rush, m.id);
  }
  sane(c, v.d);
});
