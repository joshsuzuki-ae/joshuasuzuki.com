"use strict";

// Ball carriers in the motion redesign: upright in the open, and the moves
// read from s.moves or from the path (qb/gfx/anim/layers/carry/).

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
let make;
test.before(async () => {
  const files = {
    core: "gfx/anim/core.js", cap: "js/gameday/captured.js", gltf: "gfx/anim/gltf.js", themes: "js/render/teams.js",
    lib: "gfx/anim/locomotion/library.js", plays: "../scripts/gfx-preview/plays.js", carry: "gfx/anim/layers/carry.js",
    path: "gfx/anim/layers/carry/path.js", moves: "gfx/anim/layers/carry/moves.js",
  };
  await Promise.all(Object.entries(files).map(async ([k, f]) => (M[k] = await load(f))));
  const builds = M.core.describeBuilds({ receiver: await M.gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) }, M.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin")));
  M.theme = M.themes.resolveTheme({ playbook: "reid", seedKey: "carry", kickoff: "day", weather: { kind: "clear" } });
  const clips = M.cap.parseClips(bytes("js/gameday/assets/mocap.bin"));
  make = (layers = ["catch", "carry"]) => M.core.createCore({ clips, theme: M.theme, builds, layers, passer: false });
});

// The first completion found among the preview plays on which staged moves
// play out undisturbed, so the test holds as the simulation is retuned.
let found = null;
const day = (P) => JSON.parse(fs.readFileSync(path.join(__dirname, `fixtures/first-snaps/${P.date}.json`), "utf8"));
function find() {
  let first = null;
  for (const pick of [null, "best", "short"]) for (const P of M.plays.PLAYS) {
    const spec = { ...P, pick: pick || P.pick, pre: 0.05 };
    if (spec.pick === "hold") continue;
    const play = M.plays.createPlay(day(P), spec), s = play.state;
    for (let i = 0; i < 2000 && s.phase !== "yac" && s.phase !== "dead"; i++) play.tick();
    if (s.phase === "yac" && s.carrier && s.carrier[0] === "o" && s.byId[s.carrier].y < 80) {
      first ||= spec;
      found = spec;
      if (undisturbed()) return spec;
    }
  }
  if (first) return first;
  throw new Error("no completion found");
}
// Whether the simulation leaves the staged moves alone on `found`, alone
// and with a man held near as the tests below hold him. A cut it records
// of its own would take over from them.
function undisturbed() {
  return [[1.1, 0.8], [-0.6, 0.4], [2.25, 0.4], [0, 0]].every(([near, stay]) => {
    let own = false, ran = false;
    carry({ stage: move("stiff", -1), near, stay, fps: 30, post: 0.01, until: 0.9, each({ s, t }) {
      if (s.moves.length > 1) own = true;
      if (t > 0.8) ran = s.phase === "yac" && !s.tackle;
    } });
    return ran && !own;
  });
}
// That play, `lead` seconds before the catch.
function snap(lead = 0.8) {
  found ||= find();
  const play = M.plays.createPlay(day(found), found), s = play.state;
  for (let i = 0; i < 2000 && !s.throwInfo; i++) play.tick();
  while (s.phase === "air" && s.ball.releaseT + s.ball.T - s.t > lead) play.tick();
  return { play, s, who: s.throwInfo.targetId };
}
// Keeps the defense off him for a while, then lets one man in.
const OPEN_FOR = 2.6;
// `near` holds the first defender at that angle off his heading until `until`.
function clear(s, who, near, until) {
  if (s.phase !== "yac" || s.tackle) return;
  const c = s.byId[who], since = s.t - s.yacStart;
  if (since < OPEN_FOR) s.defense.forEach((d, i) => { d.x = c.x + (i % 5) - 2; d.y = c.y - 9 - i * 0.3; d.vx = d.vy = 0; d.tackleCd = s.t + 0.1; });
  else if (since < OPEN_FOR + 0.05) { const d = s.defense[0]; d.x = c.x; d.y = c.y + 1.2; }
  if (near && s.t < until) {
    const d = s.defense[0], h = Math.atan2(c.vy, c.vx) + near;
    d.x = c.x + 1.15 * Math.cos(h); d.y = c.y + 1.15 * Math.sin(h); d.vx = c.vx; d.vy = c.vy;
    d.blockedUntil = s.t + 0.1; // so that he makes no tackle
  }
}

const D = 180 / Math.PI, wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const lean = (m) => { const g = m.fk.gp; return Math.atan2(Math.hypot(g[15] - g[3], g[17] - g[5]), g[16] - g[4]) * D; };
const hip = (m) => m.fk.gp[4] / m.sk.rig.world[4];
const facing = (m) => { const g = m.fk.gp; return m.frame.face - Math.atan2(g[38] - g[68], g[36] - g[66]); };

// Plays the carry. `stage(s, who, t0)` may add records once he is running.
// `until` stops it that long after `t0`, for looking a play over.
function carry({ stage, near = 0, stay = 0.8, fps = 60, extra = {}, hide, each, post = 0.5, caught = false, until = Infinity } = {}) {
  const { play, s, who } = snap(0.3), core = make(), dt = 1 / fps;
  let now = 1, acc = 0, dead = 0, t0 = null;
  const frame = (cut = false) => core.update({ state: s, theme: M.theme, now, lead: 0, cut, ballScale: 1.5, hide, ...extra });
  for (let i = 0; i < 2000 && dead < post; i++) {
    if (t0 !== null && s.t - t0 > until) break;
    now += dt; acc += dt;
    while (acc > DT - 1e-9) {
      acc -= DT;
      if (s.phase === "dead") dead += DT;
      else { play.tick(); clear(s, who, near, t0 === null ? 0 : t0 + stay); }
    }
    frame(i === 0);
    assert.equal(core.layerErrors.length, 0, core.layerErrors[0] && String(core.layerErrors[0].err.stack));
    const m = core.men.get(who);
    assert.ok(m.fk.gp.every(Number.isFinite));
    if (t0 === null && (caught ? s.phase === "yac" : m.runner && m.runner.run.w >= 1)) { t0 = caught ? s.yacStart : s.t + 0.05; if (stage) stage(s, who, t0); }
    if (t0 !== null && each) each({ m, s, who, t: s.t - t0, cut: () => { now += 0.001; frame(true); return core.men.get(who); } });
  }
  if (until === Infinity) assert.ok(t0 !== null, "he runs with the ball");
  return core.men.get(who);
}
const move = (kind, side = 1, len = 0.64) => (s, id, t0) => { s.moves = [{ id, kind, side, t0, t1: t0 + len }]; };
// The same, made for a tackle the first defender missed.
const beaten = (kind, side = 1) => (s, id, t0) => { move(kind, side)(s, id, t0); s.misses = [{ id: s.defense[0].id, carrier: id, t0: t0 + 0.15, t1: t0 + 1, kind }]; };

test("a sharp bend in a path is a cut and a straight line is not", () => {
  const n = 180, v = new Float32Array(n).fill(7), h = new Float32Array(n);
  assert.equal(M.path.findCuts(h, v, n, DT, 0).length, 0);
  for (let i = 0; i < n; i++) h[i] = 0.8 * Math.min(1, Math.max(0, (i - 60) / 24));
  const [c, ...rest] = M.path.findCuts(h, v, n, DT, 0);
  assert.ok(c && !rest.length && Math.abs(c.t - 1) < 0.15 && Math.abs(c.turn - 0.8) < 0.1);
  const W = M.path.createWatch();
  let seen = 0;
  for (let i = 0; i < n; i++) seen = seen || M.path.watchPath(W, 7 * Math.cos(h[i]), 7 * Math.sin(h[i]), DT);
  assert.ok(seen > 0, "live play sees the same cut");
});

test("the phase tables follow the tape", () => {
  const k = M.moves.createKey(), at = (kind, t) => ({ ...M.moves.keyAt(k, kind, t) });
  assert.ok(Math.abs(at("cut", 0.1).hip - 0.8) < 0.03);
  assert.ok(Math.abs(at("cut", 0.32).side * D - 20) < 3);
  assert.ok(at("juke", -0.05).hip < 0.76 && at("juke", -0.05).fwd * D > 30);
  assert.ok(Math.abs(at("spin", 0.6).spin - 2 * Math.PI) < 1e-6);
  // The turn fills its 0.6 s, and a juke is back up in stride by 0.45 s.
  assert.ok(Math.abs(at("spin", 0.3).spin - Math.PI) < 0.3 && at("spin", 0.1).spin > 0.6);
  assert.ok(at("juke", 0.45).hip > 0.87 && at("juke", 0.14).twist * D > 20);
  for (const kind of Object.keys(M.moves.TABLES)) assert.equal(at(kind, M.moves.endOf(kind)).w, 0);
});

test("in the open he runs upright with one arm on the ball", () => {
  const { s } = snap(0.3), leans = [];
  const end = carry({ hide: new Set(s.defense.map((p) => p.id)), each({ m, s, t }) {
    if (t > 0.2 && s.phase === "yac" && !m.runner.act && m.intent.speed > 4) { leans.push(lean(m)); assert.equal(m.runner.cover, 0); }
  } });
  const mean = leans.reduce((a, b) => a + b, 0) / leans.length;
  assert.ok(leans.length > 10 && mean > 12 && mean < 26, `lean ${mean}`);
  assert.equal(end.runner.run.w, 0);
});

test("recorded moves play out: juke, spin and stiff arm", () => {
  let low = 1, act = "";
  carry({ stage: move("juke"), post: 0.1, each({ m, t }) { if (m.runner.act) { act = m.runner.act; if (t < 0.4) low = Math.min(low, hip(m)); } } });
  assert.equal(act, "juke");
  assert.ok(low < 0.8, `hips ${low}`);
  let turned = 0, last = null, apart = 0;
  carry({ stage: move("spin", -1, 0.6), fps: 30, extra: { scale: 1.75 }, post: 0.1, each({ m }) {
    if (m.runner.act !== "spin") return;
    const g = m.fk.gp, u = m.runner.run.u;
    if (u > 0.1 && u < 0.5) apart = Math.max(apart, Math.hypot(g[30] - g[81], g[31] - g[82], g[32] - g[83]));
    const f = facing(m);
    if (last !== null) turned += wrap(f - last);
    last = f;
  } });
  assert.ok(turned < -5, `turned ${turned}`);
  assert.ok(apart > 0 && apart < 0.35, `free hand ${apart} off the ball`);
  let stiff = 0, back = 1;
  carry({ stage: beaten("stiff", -1), near: 1.1, fps: 30, post: 0.1, each({ m, t }) {
    if (t > 0.6 && t < 0.8) stiff = Math.max(stiff, m.runner.stiff);
    if (t > 1.15) back = Math.min(back, m.runner.stiff);
  } });
  assert.ok(stiff > 0.9, "the hand stays on a man alongside");
  assert.equal(back, 0, "and comes back once he is gone");
});

test("a stiff arm at a man passing behind the hip is one short shove", () => {
  if (snap(0.3).s.physics !== 2) return;
  let stiff = 0, back = 1, as = "";
  carry({ stage: beaten("stiff", -1), near: 2.25, stay: 0.4, fps: 30, post: 0.05, each({ m, s, t }) {
    if (m.runner.run.pick === s.moves[0]) as ||= m.runner.run.pickAs;
    if (t < 0.5) stiff = Math.max(stiff, m.runner.stiff);
    if (t > 1) back = Math.min(back, m.runner.stiff);
  } });
  assert.equal(as, "stiff");
  assert.ok(stiff > 0.9, `stiff ${stiff}`);
  assert.equal(back, 0);
});

test("an escape recorded on the catch is played out of it", () => {
  if (snap(0.3).s.physics !== 2) return;
  for (const kind of ["juke", "spin"]) {
    let at = null, act = "", turned = 0, last = null;
    const stage = (s, id, t0) => { move(kind, 1, 0.6)(s, id, t0); s.misses = [{ id: s.defense[0].id, carrier: id, t0, t1: t0 + 1, kind }]; };
    carry({ stage, caught: true, fps: 30, post: 0.05, each({ m, s, t }) {
      const G = m.runner && m.runner.run;
      if (!G || G.src !== s.moves[0] || t > 1.5) return;
      if (at === null) { at = G.t0 - s.yacStart; act = G.act; }
      const f = facing(m);
      if (last !== null) turned += wrap(f - last);
      last = f;
    } });
    assert.equal(act, kind);
    assert.ok(at > 0.15 && at < 0.65, `${kind} planted ${at} s after the catch`);
    if (kind === "spin") assert.ok(Math.abs(turned) > 3, `turned ${turned}`);
  }
  assert.ok(Math.abs(M.moves.spinBy(0.6, 4.5, -0.1) - 2 * Math.PI) < 1e-6);
});

test("a stiff arm at a man out of the hand's reach is played as another move", () => {
  let answered = "";
  carry({ stage: beaten("stiff", 1), near: -0.6, stay: 0.4, fps: 30, post: 0.1, each({ m, t }) {
    if (t > 0.6) return;
    assert.equal(m.runner.stiff, 0);
    answered ||= m.runner.act || (m.runner.told ? m.runner.move : "");
  } });
  assert.ok(answered === "juke" || answered === "cover", answered);
});

test("no move answers a defender out of view", () => {
  const hide = new Set([snap(0.3).s.defense[0].id]);
  for (const kind of ["juke", "stiff"]) carry({ stage: beaten(kind, -1), near: 1.1, hide, fps: 20, post: 0.05, each({ m, s, t }) {
    if (t > 0.9) return;
    assert.notEqual(m.runner.run.foe, s.defense[0].id);
    assert.ok(!m.runner.told && m.runner.stiff === 0);
    assert.ok(!(m.runner.act && m.runner.run.src === s.moves[0]), kind);
  } });
});

test("a cut lands inside a move, and a tackle ends it", () => {
  let done = false, after = 0;
  carry({ stage: move("cut"), post: 0.1, each({ m, s, who, t, cut }) {
    if (!done && t > 0.15) {
      done = true;
      const again = cut();
      assert.equal(again.runner.act, "cut");
      assert.ok(again.fk.gp.every(Number.isFinite));
      s.tackle = { t0: s.t, t1: s.t + 1, fallT: s.t + 0.6, carrier: who, by: s.defense[0].id, helpers: [] };
    } else if (done && t > 0.6 && s.phase === "yac") { after++; assert.equal(m.runner.act, ""); assert.equal(m.runner.run.w, 0); }
  } });
  assert.ok(done && after > 0);
});

test("an escape plants as its path turns, well before the tackler misses", () => {
  if (snap(0.3).s.physics !== 2) return;
  let late = null, foe = null;
  const stage = (s, id, t0) => { move("juke", 1, 0.65)(s, id, t0); s.misses = [{ id: s.defense[0].id, carrier: id, t0: t0 + 0.55, t1: t0 + 1.6, kind: "juke" }]; };
  carry({ stage, fps: 30, post: 0.05, each({ m, s, t }) {
    const G = m.runner.run;
    if (late === null && t < 0.5 && G.src === s.moves[0]) { late = G.t0 - s.moves[0].t0; foe = G.foe === s.defense[0].id; }
  } });
  assert.ok(late !== null && late < 0.2, `planted ${late} s in`);
  assert.ok(foe, "against the man who misses");
});

test("a screen carry is known by its own mark or by the called screen", () => {
  const s = { physics: 2, screen: { kind: "rb", targetId: "o_RB" } };
  assert.ok(M.path.onScreen(s, { id: "o_RB", carry: { screen: true } }));
  assert.ok(M.path.onScreen(s, { id: "o_RB" }));
  assert.ok(!M.path.onScreen(s, { id: "o_X" }) && !M.path.onScreen({ ...s, physics: 1 }, { id: "o_RB" }));
});

test("a steered quarterback's own cuts are told from the moves for his misses", () => {
  const P = M.path, mv = (kind, t0) => ({ id: "o_QB", kind, side: 1, t0, t1: t0 + 0.5 }), miss = (kind, t0) => ({ id: "d_X", carrier: "o_QB", t0, t1: t0 + 1, kind });
  const s = { physics: 2, free: {}, qb: { id: "o_QB" }, moves: [mv("cut", 2), mv("juke", 2.3), mv("juke", 3), mv("juke", 3.6)], misses: [miss("juke", 2.3), miss("juke", 3.6)] };
  assert.ok(P.steered(s, "o_QB") && !P.steered(s, "o_RB") && !P.steered({ ...s, free: null }, "o_QB"));
  assert.deepEqual(s.moves.map((r) => P.turnsBack(s, r)), [false, false, true, false]);
  assert.equal(P.nextBack(s, "o_QB", 2), 3);
  assert.equal(P.lastBack(s, "o_QB", 3.6), 3);
  assert.equal(P.cutInto(s, s.moves[0]), s.misses[0]);
  assert.ok(P.answered(s, s.moves[1]) && !P.answered(s, s.moves[3]));
  const v = Float32Array.from({ length: 300 }, (_, i) => Math.max(0.6, Math.abs(i / 60 - 3.35) * 18));
  assert.ok(Math.abs(P.backPlant({ v, n: 300 }, 3) - 3.35) < 0.05);
});
