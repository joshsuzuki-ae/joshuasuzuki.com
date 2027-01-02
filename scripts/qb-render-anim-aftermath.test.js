"use strict";

// Sacks and tackles playing out in First Person's All-22 replay
// (qb/fp/js/motion/aftermath.js and qb/gfx/anim/aftermath.js).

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
let env, contact;
test.before(async () => {
  const files = {
    core: "gfx/anim/core.js", cap: "js/gameday/captured.js", gltf: "gfx/anim/gltf.js", themes: "js/render/teams.js",
    lib: "gfx/anim/locomotion/library.js", plays: "../scripts/gfx-preview/plays.js", bundled: "gfx/anim/bundled.js",
    after: "gfx/anim/aftermath.js", page: "fp/js/motion/aftermath.js", view: "fp/js/view.js", fall: "gfx/render/fall.js",
  };
  await Promise.all(Object.entries(files).map(async ([k, f]) => (M[k] = await load(f))));
  const builds = M.core.describeBuilds({ receiver: await M.gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) }, M.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin")));
  const theme = M.themes.resolveTheme({ playbook: "reid", seedKey: "after", kickoff: "day", weather: { kind: "clear" } });
  env = { clips: M.cap.parseClips(bytes("js/gameday/assets/mocap.bin")), theme, builds, layers: false };
  contact = await M.bundled.loadContact();
});

const snap = (id) => {
  const P = M.plays.PLAYS.find((p) => p.id === id);
  return M.plays.createPlay(JSON.parse(fs.readFileSync(path.join(__dirname, `fixtures/first-snaps/${P.date}.json`), "utf8")), { ...P, pre: 0.05 });
};
const pictureOf = (core) => ({ isNew: true, world: { world: { parts: { players: { core } } } } });

// The loop of snap-flow.js around both halves, as main.js drives them.
function rig(id, { core = M.core.createCore({ ...env, contact: contact() }), speed = 1, scale = 1, post = 0, old = false } = {}) {
  const play = snap(id), s = play.state, ov = M.view.createStateOverlay();
  const app = { frames: play.frames, loopReplay: null, replay: null }, view = { mode: "helmet" };
  const R = { core, play, s, app, view, now: 1, cut: true, d: null };
  const page = M.page.createAftermath({ app, view, picture: () => pictureOf(core), carryOn: { holds: () => false }, calm: () => false });
  const last = () => play.frames.length - 1;
  // `old` keeps the simulation's struggle from the picture, so the fall
  // begins at the whistle as before.
  R.draw = (dt) => {
    if (!old) return R.show(dt);
    const T = s.tackle;
    s.tackle = null;
    try { return R.show(dt); } finally { s.tackle = T; }
  };
  R.show = (dt) => {
    R.now += dt;
    const lp = app.loopReplay;
    let tape = null, st = s;
    if (lp) {
      const i = Math.floor(lp.i), f = i < last() ? lp.i - i : 0;
      tape = { t: (i + 1 + f) * DT, step: i, fraction: f, phase: ["live", "air", "yac", "dead"][play.frames[i].at(-1)], holding: lp.paused || lp.hold > 0, paused: lp.paused };
      st = M.view.replayViewState(s, tape, ov);
    }
    page.frame(s, tape, dt);
    const f = { state: st, theme: env.theme, now: R.now, lead: 0, replay: !!lp, tape, cut: R.cut, scale, eyes: view.mode === "helmet" ? s.qb.id : undefined };
    R.cut = false;
    return (R.d = core.update(f));
  };
  R.seek = (i) => { Object.assign(app.loopReplay, { i: Math.max(0, Math.min(last(), i)), hold: 0 }); play.show(Math.floor(app.loopReplay.i)); };
  R.step = (dt = 1 / 30) => {
    const lp = app.loopReplay;
    if (!lp.paused) {
      if (lp.hold > 0) { if ((lp.hold -= dt) <= 0) R.seek(0); }
      else { lp.i += dt * 60 * lp.speed; if (lp.i >= last()) Object.assign(lp, { i: last(), hold: 0.55 }); play.show(Math.floor(lp.i)); }
    }
    return R.draw(dt);
  };
  R.run = (sec, dt = 1 / 30) => { for (let t = 0; t < sec - 1e-9; t += dt) R.step(dt); return R.d; };
  R.toEnd = () => { app.loopReplay.paused = false; R.seek(last() - 6); R.cut = true; R.draw(DT); for (let n = 0; n < 600 && !(app.loopReplay.hold > 0); n++) R.step(); assert.ok(app.loopReplay.hold > 0); };
  R.head = () => R.d.info.get(s.carrier || s.qb.id).head[2] / scale;
  // Only the last half second before the whistle is drawn live.
  const end = snap(id).finish().state.t;
  while (s.phase !== "dead") { if (play.steps > 2400) assert.fail("the play never ended"); play.tick(); if (s.phase !== "dead" && s.t > end - 0.5) R.draw(DT); }
  for (let t = 0; t < post; t += 1 / 30) R.draw(1 / 30);
  view.mode = "sky"; R.cut = true;
  app.loopReplay = { i: 0, speed, paused: false, hold: 0 };
  R.seek(last());
  app.loopReplay.hold = s.result.kind === "sack" ? 1.5 : 1.1;
  R.draw(DT);
  return R;
}

for (const old of [false, true]) test(`a sack never seen live plays out on the opening hold and again off the end of the loop${old ? ", falling from the whistle" : ""}`, () => {
  const R = rig("sack", { old }), lp = R.app.loopReplay, was = JSON.stringify(R.s.result), at = [R.s.qb.x, R.s.qb.y];
  assert.equal(R.s.result.kind, "sack");
  assert.ok(R.d.loose && !R.d.ctx.replay && R.d.ctx.fallers.has(R.s.qb.id));
  assert.equal(lp.hold, 1.5, "the sack's own hold is kept");
  const rec = R.core.contact.recording;
  const early = !old && !!R.core.aftermath.drawnEarly?.(R.s);
  if (early) assert.ok(rec.end >= R.s.t + 1.6, "a struggle drawn before the whistle is known whole");
  else assert.ok(rec.end - R.s.t < 0.5, "the fall is recorded a little at a time");
  R.run(1);
  assert.ok(R.head() < 0.9, `the quarterback is down (${R.head()})`);
  assert.equal(R.core.men.get(R.s.qb.id).took.kind, "sack");
  assert.deepEqual([R.s.qb.x, R.s.qb.y], at);
  assert.equal(JSON.stringify(R.s.result), was);
  R.run(0.6);
  assert.ok(R.d.ctx.replay && lp.i < 10, "the tape takes over again");

  R.toEnd();
  assert.ok(R.d.loose && !R.d.cut, "plays on off the end without a cut");
  // Already down when the tape ends, he is held for less.
  assert.ok(early ? lp.hold > 0.9 && lp.hold <= 1 : lp.hold > 1.2 && lp.hold <= 1.5, `held ${lp.hold}`);
  R.run(0.3);
  lp.paused = true; R.step();
  const t = R.d.ctx.deadFor, head = R.d.info.get(R.s.qb.id).head.slice();
  R.run(0.5);
  assert.equal(R.d.ctx.deadFor, t, "pause holds the clock");
  assert.deepEqual(R.d.info.get(R.s.qb.id).head, head, "pause holds the pose");
  lp.paused = false; R.run(early ? 0.5 : 0.7);
  assert.ok(R.head() < 0.9);
  assert.ok(M.fall.recordedFall(R.core, R.s, 1), "the sack is there for other readers");

  R.toEnd(); R.run(0.2);
  lp.paused = true; R.seek(R.play.frames.length - 1); R.step();
  // Drawn through the struggle, he is already down when the tape ends.
  assert.ok(R.d.ctx.replay && R.d.cut && (early ? R.head() < 0.9 : R.head() > 1.4), "scrubbing onto the end shows the tape");
  R.toEnd(); R.run(0.2);
  R.view.mode = "helmet"; R.cut = true; R.step();
  assert.ok(R.d.ctx.replay && lp.hold <= 0.55, "the helmet view shows the tape and gets its own hold back");
  assert.equal(R.core.contactError, null);
});

test("a tackle seen live plays on at half speed with enlarged figures", () => {
  const R = rig("tackle", { post: 0.4, speed: 0.5, scale: 1.75 });
  assert.ok(R.d.loose);
  R.run(0.6);
  assert.ok(Math.abs(R.d.ctx.deadFor - 0.3) < 0.05, `half speed (${R.d.ctx.deadFor})`);
  R.run(1.2);
  assert.ok(R.head() < 0.9, `the carrier is down (${R.head()})`);
  assert.equal(R.core.contactError, null);
});

test("frames nobody asked about, and frames others own, pass through", () => {
  const A = M.after.createAftermath({ contact: null }), s = snap("sack").finish().state;
  const f = { state: { ...s, result: null }, now: 5, replay: true, tape: { step: 9, holding: true } };
  assert.equal(A.frame(f), f);
  assert.equal(A.tell({ state: { ...s, result: { ...s.result, fumble: true } }, id: 1, dt: 0, last: 9 }), 0);
  assert.equal(A.frame(f), f);
  for (const more of [{ fallers: new Set() }, { contactReplay: true }, { deadFor: 0 }, { eyes: s.qb.id }, { vision: {} }]) {
    assert.ok(A.tell({ state: s, id: 1, dt: DT, last: 9 }) > 0);
    const g = { ...f, ...more };
    assert.equal(A.frame(g), g);
  }
  A.tell({ state: s, id: 2, dt: DT, last: 9 });
  const g = A.frame(f);
  assert.ok(g.contactReplay && !g.replay && !g.tape && g.state.result !== s.result && g.state.result.kind === "sack");
  A.tell(null);
  assert.equal(A.frame(f).cut, true);
  assert.equal(A.frame(f), f);
});

test("a fall already showing live carries on, also when drawn through a copy", () => {
  const s = snap("sack").finish().state;
  for (const shown of [s, { ...s, down: 2, togo: 17, los: s.los - 5 }]) {
    const A = M.after.createAftermath({ contact: null });
    A.tell({ state: s, keep: true });
    A.frame({ state: shown, now: 5 }); A.frame({ state: shown, now: 5.5 });
    assert.ok(Math.abs(A.tell({ state: s, id: 1, dt: DT, last: 9, onward: true }) - (M.after.LENGTH - 0.5)) < 1e-6);
    const los = shown.los, f = { state: shown === s ? { ...s, result: null } : Object.assign(shown, { los: 1, result: null }), now: 5.6, replay: true, tape: { step: 9, holding: true } };
    const g = A.frame(f);
    assert.ok(g.deadFor > 0.5 && !g.contactReplay, "carries on");
    assert.equal(g.state.result, s.result);
    assert.equal(g.state.los, los);
  }
});

test("the page leaves other views alone and survives a broken renderer", () => {
  const s = { phase: "dead", result: { kind: "sack" } };
  const side = { tell: (n) => (n ? 1.4 : 0) };
  const make = (o = {}) => {
    const app = { frames: [0, 1, 2], loopReplay: { i: 2, speed: 1, paused: false, hold: 0.55 }, ...o.app }, view = { mode: o.mode || "sky" };
    const A = M.page.createAftermath({ app, view, picture: () => o.picture || pictureOf({ aftermath: side }), carryOn: { holds: () => !!o.carried }, calm: () => !!o.calm });
    A.frame(o.s || s, { step: 2 }, DT);
    return app.loopReplay.hold;
  };
  assert.equal(make(), 1.4);
  for (const o of [{ mode: "helmet" }, { calm: true }, { carried: true }, { app: { replay: {} } }, { app: { runFilm: {} } }, { app: { sitSnap: {} } }, { app: { sideline: {} } },
    { s: { phase: "dead", result: { kind: "sack", fumble: true } } }, { picture: { isNew: false } }, { picture: { isNew: true, world: {} } }]) assert.equal(make(o), 0.55, JSON.stringify(o));
  try {
    globalThis.fpReplayAngles = { current: "broadcast" };
    assert.equal(make(), 0.55);
    for (const current of ["all22", null]) { globalThis.fpReplayAngles = { current }; assert.equal(make(), 1.4); }
  } finally { delete globalThis.fpReplayAngles; }
  const warn = console.warn; console.warn = () => {};
  try { assert.equal(make({ picture: pictureOf({ aftermath: { tell() { throw new Error("no"); } } }) }), 0.55); } finally { console.warn = warn; }
});
