"use strict";

// Room between players contesting one pass (qb/gfx/anim/layers/catch/apart.js).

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
  const files = { core: "gfx/anim/core.js", cap: "js/gameday/captured.js", gltf: "gfx/anim/gltf.js", themes: "js/render/teams.js", lib: "gfx/anim/locomotion/library.js", plays: "../scripts/gfx-preview/plays.js", view: "fp/js/view.js" };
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
const BROKEN = { date: "2027-01-11", book: "johnson", pick: "o_Z", at: 3 };
const PICKED = { date: "2027-02-05", book: "mccarthy", pick: "o_Z", at: 2.4 };
const flat = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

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
  for (const spec of [BROKEN, PICKED]) {
    const r = watch(spec);
    assert.ok(r.moved > 0.1, `${spec.date}: moved ${r.moved}`);
    assert.ok(r.near > 0.3, `${spec.date}: chests ${r.near} apart`);
    assert.ok(r.step < 5, `${spec.date}: correction moved at ${r.step} yd/s`);
  }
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

test("cuts, scrubbing and slow motion on a tape", () => {
  const { play, s, hide } = thrown(PICKED), id = s.throwInfo.targetId;
  while (!play.over && s.ball.state === "air") play.tick();
  const end = play.frames.length / 60;
  play.finish();
  const core = make();
  let now = 1;
  const show = (sec, cut) => {
    const n = play.frames.length, x = Math.max(0, Math.min(n - 1, sec * 60 - 1)), i = Math.floor(x), f = play.frames[i];
    play.show(i);
    const tape = { t: (x + 1) / 60, step: i, fraction: x - i, phase: ["live", "air", "yac", "dead"][f[f.length - 1]] || "live", holding: false, paused: false, duration: n / 60 };
    now += DT;
    const d = core.update({ state: M.view.replayViewState(s, tape), theme: M.theme, now, lead: 0, replay: true, tape, hide, cut });
    assert.equal(core.layerErrors.length, 0);
    return d;
  };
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
