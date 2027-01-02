"use strict";

// Room between players contesting one pass (qb/gfx/anim/layers/catch/apart.js,
// and apart-solid.js on snaps with solid bodies).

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
  const files = { core: "gfx/anim/core.js", cap: "js/gameday/captured.js", gltf: "gfx/anim/gltf.js", themes: "js/render/teams.js", lib: "gfx/anim/locomotion/library.js", plays: "../scripts/gfx-preview/plays.js", view: "fp/js/view.js", solid: "js/sim/solid.js", trim: "gfx/anim/layers/catch/apart-solid.js" };
  await Promise.all(Object.entries(files).map(async ([k, f]) => (M[k] = await load(f))));
  const builds = M.core.describeBuilds({ receiver: await M.gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) }, M.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin")));
  M.theme = M.themes.resolveTheme({ playbook: "reid", seedKey: "contest", kickoff: "day", weather: { kind: "clear" } });
  const clips = M.cap.parseClips(bytes("js/gameday/assets/mocap.bin"));
  make = () => M.core.createCore({ clips, theme: M.theme, builds, layers: ["catch"], passer: false });
});

const days = {};
function snap(spec) {
  const P = typeof spec === "string" ? M.plays.PLAYS.find((p) => p.id === spec) : spec;
  const day = (days[P.date] ||= JSON.parse(fs.readFileSync(path.join(__dirname, `fixtures/first-snaps/${P.date}.json`), "utf8")));
  return M.plays.createPlay(day, { ...P, pre: 0.05 });
}
const BROKEN = { date: "2027-01-11", book: "johnson", pick: "o_X", at: 2.8 };
const PICKED = { date: "2027-01-06", book: "reid", pick: "o_H", at: 2.2 };
const flat = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

// Runs `fn` on snaps without solid bodies, where the older correction holds.
function unsolid(fn) {
  const was = M.solid.SOLID.on;
  M.solid.SOLID.on = false;
  try { return fn(); } finally { M.solid.SOLID.on = was; }
}

// With solid bodies the simulation keeps players apart and only what
// overlap is left is trimmed. Enlarged figures leave some to trim.
const BIG = { scale: 1.75, ballScale: 1.5 };
const trimMost = (k = 1) => M.trim.TRIM.most * 1.3 * k + 0.05;
const FOUGHT = [
  { date: "2026-12-28", book: "reid", pick: "o_Z", at: 2.4 },
  { date: "2027-01-18", book: "shanahan", pick: "o_X", at: 2.4 },
  { date: "2026-12-30", book: "shanahan", pick: "o_Z", at: 3.2 },
  { date: "2027-01-10", book: "mcvay", pick: "o_Z", at: 3.2 },
  { date: "2027-02-01", book: "mcvay", pick: "o_Z", at: 3.2 },
  { date: "2027-01-14", book: "mccarthy", pick: "o_H", at: 2.4 },
  { date: "2027-01-04", book: "johnson", pick: "o_Y", at: 2.4 },
];
let fought = null;
// The first two of those still broken up with the two bodies together.
function fights() {
  if (fought) return fought;
  fought = [];
  for (const spec of FOUGHT) {
    const play = snap(spec), s = play.state;
    for (let i = 0; i < 1200 && !play.over && s.phase !== "yac"; i++) play.tick();
    const k = s.solid && s.ballTouch;
    if (k && !k.lane && (k.kind === "breakup" || k.kind === "contest") && k.with === spec.pick && k.gap < 0.7) fought.push(spec);
    if (fought.length === 2) break;
  }
  assert.equal(fought.length, 2, "too few contested passes left among the snaps listed");
  return fought;
}

function thrown(spec) {
  const play = snap(spec), s = play.state;
  for (let i = 0; i < 2000 && !s.throwInfo && !play.over; i++) play.tick();
  assert.ok(s.throwInfo, "the ball is thrown");
  while (!play.over && s.ball.releaseT + s.ball.T - s.t > 1.2) play.tick();
  const t = s.ball.target;
  const hide = new Set([...s.offense, ...s.defense].filter((p) => p.id !== s.throwInfo.targetId && Math.hypot(p.x - t.x, p.y - t.y) > 12).map((p) => p.id));
  return { play, s, hide };
}

// Nearest chest of another player going for the ball.
function nearest(d, id) {
  const a = d.info.get(id).chest;
  let best = 9;
  for (const m of d.men) if (m.id !== id && m.catcher && m.catcher.mode) best = Math.min(best, flat(a, d.info.get(m.id).chest));
  return best;
}

function watch(spec, { fps = 60, after = 0.8, extra = {}, alone = false } = {}) {
  const { play, s, hide } = thrown(spec), core = make(), id = s.throwInfo.targetId, dt = 1 / fps;
  if (alone) for (const p of s.defense) hide.add(p.id);
  const out = { core, s, id, near: 9, moved: 0, step: 0, last: null };
  const was = new Map();
  let now = 1, acc = 0, since = -1;
  for (let i = 0; i < 3000 && since < after; i++) {
    now += dt; acc += dt;
    while (acc > DT - 1e-9) { acc -= DT; play.tick(); }
    const frame = { state: s, theme: M.theme, now, lead: Math.max(0, acc), cut: i === 0, hide, ...extra };
    const d = core.update(frame);
    assert.equal(core.layerErrors.length, 0, core.layerErrors[0] && String(core.layerErrors[0].err.stack));
    if (s.ball.state !== "air") since = since < 0 ? 0 : since + dt;
    if (since >= 0 || s.ball.releaseT + s.ball.T - s.t < 0.4) out.near = Math.min(out.near, nearest(d, id));
    for (const m of d.men) {
      const C = m.catcher;
      if (!C || !C.mode) continue;
      assert.ok(m.fk.gp.every(Number.isFinite), `${m.id} pose`);
      const A = C.apart, w = was.get(m.id);
      if (A.id) assert.ok(d.info.has(A.id), "keeps off only a player in view");
      out.moved = Math.max(out.moved, Math.hypot(A.x, A.y));
      if (w) out.step = Math.max(out.step, Math.hypot(A.x - w[0], A.y - w[1]) / dt);
      was.set(m.id, [A.x, A.y]);
    }
    out.last = frame;
  }
  return out;
}

test("players contesting a pass keep out of each other's chests", () => {
  unsolid(() => {
    for (const spec of [BROKEN, PICKED]) {
      const r = watch(spec);
      assert.ok(r.moved > 0.1, `${spec.date}: moved ${r.moved}`);
      assert.ok(r.near > 0.3, `${spec.date}: chests ${r.near} apart`);
      assert.ok(r.step < 5, `${spec.date}: correction moved at ${r.step} yd/s`);
    }
  });
  const [one, two] = fights();
  for (const spec of [one, two]) {
    const r = watch(spec, { after: 0.5 });
    assert.ok(r.near < 1.5, `${spec.date}: nobody contested it`);
    assert.ok(r.near > 0.3, `${spec.date}: chests ${r.near} apart`);
    assert.ok(r.moved < trimMost(), `${spec.date}: trimmed ${r.moved}`);
    assert.ok(r.step < 5, `${spec.date}: correction moved at ${r.step} yd/s`);
  }
  const big = watch(one, { fps: 30, after: 0.3, extra: BIG });
  assert.ok(big.moved > 0.05 && big.moved < trimMost(BIG.scale), `enlarged: trimmed ${big.moved}`);
  assert.ok(big.near > 0.3 * BIG.scale, `enlarged: chests ${big.near} apart`);
  assert.ok(big.step < 9, `enlarged: correction moved at ${big.step} yd/s`);
});

test("a catch with nobody near is left alone", () => {
  assert.equal(watch("pass").moved, 0);
  assert.equal(watch(BROKEN, { fps: 30, alone: true }).moved, 0);
});

test("low frame rates, enlarged figures and a pause", () => {
  const r = watch(PICKED, { fps: 20, after: 0.2, extra: { scale: 1.75, ballScale: 1.5 } });
  assert.ok(r.moved > 0.1 && r.step < 9, `moved ${r.moved} at ${r.step} yd/s`);
  const m = r.core.men.get(r.id), before = Array.from(m.fk.gp);
  r.core.update({ ...r.last, cut: false });
  assert.deepEqual(Array.from(m.fk.gp), before);
});

// A tape of the pass and a way to show any moment of it.
function taped(spec) {
  const { play, s, hide } = thrown(spec), id = s.throwInfo.targetId;
  while (!play.over && s.ball.state === "air") play.tick();
  const end = play.frames.length / 60;
  play.finish();
  const core = make();
  let now = 1;
  const show = (sec, cut, extra = {}) => {
    const n = play.frames.length, x = Math.max(0, Math.min(n - 1, sec * 60 - 1)), i = Math.floor(x), f = play.frames[i];
    play.show(i);
    const tape = { t: (x + 1) / 60, step: i, fraction: x - i, phase: ["live", "air", "yac", "dead"][f[f.length - 1]] || "live", holding: false, paused: false, duration: n / 60 };
    now += DT;
    const d = core.update({ state: M.view.replayViewState(s, tape), theme: M.theme, now, lead: 0, replay: true, tape, hide, cut, ...extra });
    assert.equal(core.layerErrors.length, 0);
    return d;
  };
  return { core, id, end, show };
}

test("cuts, scrubbing and slow motion on a tape", () => {
  unsolid(() => {
    const { core, id, end, show } = taped(PICKED);
    for (const at of [-0.05, -0.6, -0.1]) {
      const d = show(end + at, true), A = core.men.get(id).catcher.apart;
      assert.ok(Math.hypot(A.x, A.y) > 0.05, `cut at ${at}: no correction`);
      assert.ok(nearest(d, id) > 0.45, `cut at ${at}: chests ${nearest(d, id)} apart`);
    }
    // Quarter speed up to the catch.
    show(end - 0.3, true);
    const A = core.men.get(id).catcher.apart;
    let x = A.x, y = A.y, near = 9;
    for (let i = 1; i <= 60; i++) {
      near = Math.min(near, nearest(show(end - 0.3 + (i * DT) / 4, false), id));
      assert.ok(Math.hypot(A.x - x, A.y - y) < 0.03, "slow motion step");
      x = A.x; y = A.y;
    }
    assert.ok(near > 0.4, `slow motion: chests ${near} apart`);
  });

  // With solid bodies either of the two may be the one trimmed.
  const spec = fights()[0];
  const trims = (d) => d.men.filter((m) => m.catcher && m.catcher.mode).map((m) => [m.id, m.catcher.apart]);
  const most = (d) => Math.max(0, ...trims(d).map(([, A]) => Math.hypot(A.x, A.y)));
  const plain = taped(spec);
  for (const at of [-0.1, -0.6, -0.2]) {
    const d = plain.show(plain.end + at, true);
    assert.ok(most(d) < trimMost(), `cut at ${at}: trimmed ${most(d)}`);
    assert.ok(nearest(d, plain.id) > 0.35, `cut at ${at}: chests ${nearest(d, plain.id)} apart`);
  }
  const { id, end, show } = taped(spec), k = BIG.scale;
  const cuts = [-0.1, -0.2, -0.1].map((at) => {
    const d = show(end + at, true, BIG);
    assert.ok(most(d) > 0.03 && most(d) < trimMost(k), `enlarged cut at ${at}: trimmed ${most(d)}`);
    assert.ok(nearest(d, id) > 0.35 * k, `enlarged cut at ${at}: chests ${nearest(d, id)} apart`);
    return most(d);
  });
  assert.ok(Math.abs(cuts[0] - cuts[2]) < 0.02, `cut back to the same moment: ${cuts[0]} then ${cuts[2]}`);
  show(end - 0.3, true, BIG);
  let near = 9, was = new Map();
  for (let i = 1; i <= 60; i++) {
    const d = show(end - 0.3 + (i * DT) / 4, false, BIG);
    near = Math.min(near, nearest(d, id));
    const now = new Map(trims(d).map(([who, A]) => [who, [A.x, A.y]]));
    for (const [who, [x, y]] of now) { const w = was.get(who); if (w) assert.ok(Math.hypot(x - w[0], y - w[1]) < 0.03, "slow motion step"); }
    was = now;
  }
  assert.ok(near > 0.35 * k, `enlarged slow motion: chests ${near} apart`);
});
