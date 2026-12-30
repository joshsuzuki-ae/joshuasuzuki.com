"use strict";

// Leaving a replay sets players down elsewhere on the field. Their knees and
// ankles go with them at once (qb/gfx/anim/locomotion/post.js), and only then.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const DT = 1 / 60, PH = ["live", "air", "yac", "dead"], LEGS = [13, 14, 23, 24];
const UNEVEN = [1 / 144, 1 / 20, 1 / 60, 1 / 240, 1 / 30];

const M = {};
let env, lib;
test.before(async () => {
  const files = {
    core: "gfx/anim/core.js", cap: "js/gameday/captured.js", gltf: "gfx/anim/gltf.js", themes: "js/render/teams.js",
    lib: "gfx/anim/locomotion/library.js", anim: "gfx/anim/locomotion/animator.js", plays: "../scripts/gfx-preview/plays.js",
  };
  await Promise.all(Object.entries(files).map(async ([k, f]) => (M[k] = await load(f))));
  lib = M.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin"));
  const builds = M.core.describeBuilds({ receiver: await M.gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) }, lib);
  const theme = M.themes.resolveTheme({ playbook: "reid", seedKey: "exit", kickoff: "day", weather: { kind: "clear" } });
  env = { clips: M.cap.parseClips(bytes("js/gameday/assets/mocap.bin")), theme, builds, layers: false, passer: false };
});

const followers = (a) => a.body.feet.flatMap((f) => [f.ankle, f.knee]);

// One runner whose root is moved `by` rig units in a single frame.
function runner(scale, clock, { by, back, still = false }) {
  const a = M.anim.createAnimator(lib, { scale, seed: 3 }), inp = { x: 0, y: 0, vx: 0, vy: 3 * scale, face: Math.PI / 2, flags: 0 };
  let i = 0;
  const go = () => { const dt = clock(i++); inp.y += inp.vy * dt; a.update(inp, dt); };
  for (let t = 0; t < 90; t++) go();
  if (back) a.body.back = true;
  inp.x += by * scale;
  if (still) a.update(inp, 0);
  go();
  const fresh = followers(a).every((f) => f.n === 1 && !f.off);
  let worst = 0;
  for (let t = 0; t < 12; t++) {
    for (const f of followers(a)) worst = Math.max(worst, Math.hypot(f.v[0], f.v[1]));
    go();
  }
  return { a, fresh, worst };
}

test("legs start over where a player is set down on leaving a replay, at any rate and scale", () => {
  const clocks = [() => 1 / 20, () => 1 / 60, () => 1 / 144, (i) => UNEVEN[i % UNEVEN.length]];
  for (const scale of [1, 1.3, 1.75]) for (const clock of clocks) {
    const r = runner(scale, clock, { by: 0.8, back: true });
    assert.ok(r.fresh, `fresh at ${scale}x`);
    assert.equal(r.a.body.back, false);
    assert.ok(r.worst < 20, `no fling at ${scale}x: ${r.worst}`);
  }
  assert.ok(runner(1.75, () => DT, { by: 0.8, back: true, still: true }).fresh, "also after a frame in which no time passed");
});

test("the same move in live play, or an exit that moves nobody, keeps the legs' history", () => {
  const live = runner(1, () => DT, { by: 0.8, back: false });
  assert.ok(!live.fresh);
  assert.ok(!runner(1, () => DT, { by: 0.02, back: true }).fresh);
});

// A finished play, drawn live and then from the end of its tape.
function field(scale) {
  const P = M.plays.PLAYS.find((p) => p.id === "sack");
  const play = M.plays.createPlay(JSON.parse(fs.readFileSync(path.join(__dirname, `fixtures/first-snaps/${P.date}.json`), "utf8")), { ...P, pre: 0.05 });
  const s = play.state, core = M.core.createCore(env);
  let now = 1;
  const draw = (f = {}, dt = DT) => { now += dt; return core.update({ state: s, theme: env.theme, now, lead: 0, scale, replay: false, tape: null, ...f }); };
  play.finish();
  const ball = s.ball.state, N = play.frames.length;
  draw({ cut: true });
  for (let i = 0; i < 20; i++) draw();
  const tape = (end = N) => {
    for (let x = end - 30; x < end; x += 0.5) {
      const st = Math.floor(x), fr = st < N - 1 ? x - st : 0;
      play.show(st); s.ball.state = s._replayBallAir ? "air" : "carried";
      draw({ replay: true, cut: x === end - 30, tape: { t: (st + 1 + fr) * DT, step: st, fraction: fr, phase: PH[play.frames[st].at(-1)] || "live", holding: false } });
    }
    play.show(N - 1); s.ball.state = ball;
  };
  return { core, draw, tape, N };
}
const legs = (m) => {
  const g = m.fk.gp, f = m.frame, c = Math.cos(f.face), s = Math.sin(f.face), o = [];
  for (const b of LEGS) { const X = g[b * 3], Y = g[b * 3 + 1], Z = g[b * 3 + 2]; o.push(f.x / f.k + Z * c - X * s, f.y / f.k + Z * s + X * c, Y); }
  return o;
};
const started = (d) => d.men.filter((m) => m.anim && m.anim.started && !m.cut && m.wL > 0);
const freshCount = (d) => started(d).filter((m) => followers(m.anim).every((f) => f.n === 1)).length;

test("leaving the tape through the animation core does not fling the legs", () => {
  for (const [scale, early] of [[1.75, false], [1.3, true]]) {
    const F = field(scale);
    F.tape(early ? Math.floor(F.N * 0.8) : F.N);
    let d = F.draw();
    assert.ok(freshCount(d) > 0, `legs start over at ${scale}x`);
    let prev = new Map(d.men.map((m) => [m.id, { p: legs(m), v: null }])), worst = 0;
    for (let i = 0; i < 15; i++) {
      d = F.draw();
      const cur = new Map();
      for (const m of d.men) {
        const p = legs(m), q = prev.get(m.id);
        if (!q || m.cut) continue;
        const v = p.map((x, j) => x - q.p[j]);
        if (q.v && m.wL > 0.5) for (let j = 0; j < 12; j += 3) worst = Math.max(worst, Math.hypot(v[j] - q.v[j], v[j + 1] - q.v[j + 1], v[j + 2] - q.v[j + 2]) * 91.44);
        cur.set(m.id, { p, v });
      }
      prev = cur;
    }
    assert.ok(worst < 30, `worst leg jolt ${worst.toFixed(1)} cm at ${scale}x`);
  }
});

test("a replay's own aftermath plays on from its tape untouched", () => {
  const F = field(1.75);
  // A frame in which no time passes leaves the exit waiting to be taken.
  const waiting = (d) => started(d).filter((m) => m.anim.body.back).length;
  F.tape();
  const d = F.draw({ contactReplay: true, fallers: new Set(), deadFor: DT }, 0);
  assert.ok(started(d).length > 0);
  assert.equal(waiting(d), 0);
  F.tape();
  assert.ok(waiting(F.draw({}, 0)) > 0);
});
