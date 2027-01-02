"use strict";

// Room for men held in a block or a tackle (qb/gfx/anim/solid-held.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const DT = 1 / 60;
const hyp = Math.hypot;

const M = {};
let make;
test.before(async () => {
  const files = {
    core: "gfx/anim/core.js", drawn: "gfx/anim/solid-drawn.js", held: "gfx/anim/solid-held.js", sk: "gfx/anim/skeleton.js", gltf: "gfx/anim/gltf.js",
    lib: "gfx/anim/locomotion/library.js", cap: "js/gameday/captured.js", teams: "js/render/teams.js",
    engine: "js/sim/engine.js", knobs: "js/sim/knobs.js", field: "js/sim/field.js",
  };
  await Promise.all(Object.entries(files).map(async ([k, f]) => (M[k] = await load(f))));
  const builds = M.core.describeBuilds({ receiver: await M.gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) }, M.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin")));
  const theme = M.teams.resolveTheme({ playbook: "reid", seedKey: "held", kickoff: "day", weather: { kind: "clear" } });
  const clips = M.cap.parseClips(bytes("js/gameday/assets/mocap.bin"));
  make = (o = {}) => M.core.createCore({ clips, theme, builds, ...o });
});

// Two receivers and two corners, posed far from everyone.
function stage(scale = 1) {
  const s = M.engine.createSnap({ seed: 4100, knobs: M.knobs.KNOBS, auto: true, ballX: M.field.CENTER_X, formation: "gunDoubles", dir: 1, concept: "smash", kill: "smash", coverage: "cover3", los: 30, down: 2, togo: 8, motion: null });
  M.engine.command(s, { type: "snap" });
  while (s.t < 1) M.engine.step(s, DT);
  const c = make({ layers: false, contact: false });
  let d;
  for (let i = 0; i < 6; i++) d = c.update({ state: s, now: 1 + i * DT, cut: i === 0, scale });
  const of = (pos) => d.men.filter((m) => m.it.p.pos === pos).slice(0, 2);
  const [o1, o2] = of("WR"), [d1, d2] = of("CB");
  const men = [o1, d1, o2, d2].map((m) => ({
    ...m, frame: { ...m.frame }, pose: { ...m.pose, p: Float64Array.from(m.pose.p) }, fk: { ...m.fk, gp: Float64Array.from(m.fk.gp) },
    it: { ...m.it, p: { ...m.it.p, blockedUntil: 0, screenBlock: null }, pose: { kind: "run" } }, intent: { ...m.intent, vx: 0, vy: 0 },
    took: null, owned: 0, mix: 0, over: false, leaving: 0, layer: "", cut: false,
  }));
  const rest = men.map((m) => [Float64Array.from(m.pose.p), Float64Array.from(m.fk.gp)]);
  const state = { ...s, blocks: [], fights: [], tackle: null, mesh: null, carrier: null };
  const trunks = M.drawn.createTrunks();
  const hip = (m) => M.sk.toWorld(m.frame, M.sk.P(m.fk, M.sk.B.pelvis));
  const off = men.map((m) => { const h = hip(m); return [h[0] - m.frame.x, h[1] - m.frame.y]; });
  const at = men.map((_, i) => [i * 6, 0]);
  return {
    men, state, trunks, at,
    hold(i, j, kind = "block") {
      for (const [a, b] of [[i, j], [j, i]]) Object.assign(men[a], { took: { kind, role: "", partner: men[b].id }, owned: 1, mix: 1 });
      const r = { by: men[i].id, on: men[j].id, t0: 0, t1: null };
      if (kind === "block") state.blocks.push(r);
      return r;
    },
    // One frame with each man's hips at `at[i]`, in yards at scale 1.
    step(dt = DT, cut = false) {
      state.t += dt;
      men.forEach((m, i) => {
        m.pose.p.set(rest[i][0]); m.fk.gp.set(rest[i][1]); m.offX = m.offZ = 0;
        m.frame.x = 20 + at[i][0] * scale - off[i][0]; m.frame.y = 80 + at[i][1] * scale - off[i][1];
      });
      trunks.keep(men, { state, dt, cut, scale, ctx: {} });
      trunks.note();
    },
    gap(i, j) { const a = hip(men[i]), b = hip(men[j]); return hyp(a[0] - b[0], a[1] - b[1]) / men[i].frame.k; },
    // Between the middles of two trunks, however each leans.
    apart(i, j) {
      const mid = (m) => { const a = hip(m), b = M.sk.toWorld(m.frame, M.sk.P(m.fk, M.sk.B.neck_01)); return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; };
      const a = mid(men[i]), b = mid(men[j]);
      return hyp(a[0] - b[0], a[1] - b[1]) / men[i].frame.k;
    },
    moved: (i) => (trunks.held(men[i].id) || [0, 0]).map((v) => v / scale),
  };
}
const size = (v) => hyp(v[0], v[1]);

test("two blocks drawn into each other shift apart whole, at every frame rate and scale", () => {
  for (const [fps, scale] of [[60, 1], [20, 1], [144, 1], [60, 1.75]]) {
    const S = stage(scale), dt = 1 / fps;
    S.hold(0, 1); S.hold(2, 3);
    const lay = (g) => { S.at[0] = [-g / 2, 0]; S.at[1] = [-g / 2, 0.8]; S.at[2] = [g / 2, 0]; S.at[3] = [g / 2, -0.8]; };
    lay(1.4); S.step(dt, true);
    let least = 9, jump = 0, was = 0;
    for (let t = 0; t < 1.2; t += dt) {
      lay(Math.max(0.15, 1.4 - t * 2)); S.step(dt);
      least = Math.min(least, S.gap(0, 2));
      const a = S.moved(0), b = S.moved(1);
      assert.ok(hyp(a[0] - b[0], a[1] - b[1]) <= 2 * M.held.HELD.slack + 1e-6, "the grip holds");
      jump = Math.max(jump, Math.abs(size(a) - was) / dt); was = size(a);
    }
    assert.ok(least > 0.33, `parted at ${fps} fps, scale ${scale} (${least})`);
    assert.ok(jump <= M.held.HELD.rush + 0.5, `eased (${jump})`);
    assert.ok(was > 0.05 && was <= M.held.HELD.trimMost + 0.15, `bounded (${was})`);
    const still = S.gap(0, 2);
    S.step(0);
    assert.ok(Math.abs(S.gap(0, 2) - still) < 1e-9, "a held frame stands still");
    lay(4);
    for (let t = 0; t < 2; t += dt) S.step(dt);
    assert.equal(size(S.moved(0)), 0, "home again");
  }
});

test("the two men of one block keep apart once they let go, in play and after the whistle", () => {
  for (const dead of [false, true]) {
    const S = stage(), r = S.hold(0, 1);
    S.at[0] = [-0.12, 0]; S.at[1] = [0.12, 0];
    S.step(DT, true);
    for (let i = 0; i < 20; i++) S.step();
    assert.equal(size(S.moved(0)) + size(S.moved(1)), 0, "left alone while the block holds");
    const was = S.apart(0, 1);
    if (dead) S.state.phase = "dead"; else r.t1 = S.state.t;
    for (let i = 0; i < 60; i++) S.step();
    const now = S.apart(0, 1);
    assert.ok(now > 0.34 && now > was + 0.06, `parted${dead ? " after the whistle" : ""} (${was} to ${now})`);
  }
});

test("a man running into a block goes round it, and a block gives way to a tackle", () => {
  let S = stage();
  S.hold(0, 1);
  S.at[0] = [0, 0]; S.at[1] = [0, 0.8]; S.at[2] = [-2, -0.1];
  S.step(DT, true);
  let least = 9;
  for (let t = 0; t < 1; t += DT) { S.at[2] = [-2 + t * 4, -0.1]; S.step(); least = Math.min(least, S.gap(0, 2)); }
  assert.ok(least > 0.3, `round the block (${least})`);

  S = stage();
  S.hold(0, 1);
  S.hold(2, 3, "tackle");
  S.state.tackle = { carrier: S.men[2].id, by: S.men[3].id, t0: 0, t1: 9, helpers: [] };
  S.at[0] = [0, 0]; S.at[1] = [0, 0.8]; S.at[3] = [8, 0]; S.at[2] = [-1.2, 0];
  S.step(DT, true);
  for (let t = 0; t < 1; t += DT) { S.at[2] = [Math.min(-0.2, -1.2 + t * 2), 0]; S.step(); }
  assert.ok(S.moved(0)[0] > 0.1, `the block gives way (${S.moved(0)})`);
  assert.equal(size(S.moved(2)), 0, "the tackle stays put");
});

test("a runner heading straight at a block steps across his path", () => {
  const run = (pass, fps) => {
    const was = M.held.HELD.pass, dt = 1 / fps;
    M.held.HELD.pass = pass;
    try {
      const S = stage();
      S.hold(0, 1);
      S.at[0] = [0, 0]; S.at[1] = [0.8, 0.3]; S.at[2] = [-3, -0.05];
      S.step(dt, true);
      let back = 0, across = 0, least = 9;
      for (let t = 0; t < 1; t += dt) {
        S.at[2] = [-3 + t * 5, -0.05]; S.step(dt);
        const a = S.moved(2), b = S.moved(0);
        back = Math.max(back, b[0] - a[0]); across = Math.max(across, Math.abs(b[1] - a[1]));
        least = Math.min(least, S.gap(0, 2));
      }
      return { back, across, least };
    } finally { M.held.HELD.pass = was; }
  };
  const off = run(0, 60);
  for (const fps of [30, 60, 120]) {
    const on = run(M.held.HELD.pass, fps);
    assert.ok(on.across > 0.25 && on.back < on.across / 2, `across his path at ${fps} fps (${on.across}, held back ${on.back})`);
    assert.ok(on.back < off.back, `held back less (${off.back} to ${on.back})`);
    assert.ok(on.least > 0.33, `clear of the block (${on.least})`);
  }
});

test("switched off, or without solid bodies, nobody is moved", () => {
  const close = (S) => {
    S.hold(0, 1); S.hold(2, 3);
    S.at[0] = [0, 0]; S.at[1] = [0, 0.8]; S.at[2] = [0.1, 0]; S.at[3] = [0.1, -0.8];
    S.step(DT, true);
    for (let i = 0; i < 20; i++) S.step();
    return size(S.moved(0));
  };
  assert.ok(close(stage()) > 0.05);
  const S = stage();
  delete S.state.solid;
  assert.equal(close(S), 0);
  M.held.HELD.on = false;
  try { assert.equal(close(stage()), 0); } finally { M.held.HELD.on = true; }
});
