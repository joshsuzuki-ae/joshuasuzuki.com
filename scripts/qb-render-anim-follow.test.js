"use strict";

// Turning after a missed pass (qb/gfx/anim/layers/catch/follow.js).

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
const DROP = { date: "2027-01-13", book: "mccarthy", pick: "o_RB", at: 3.8, pre: 0.05 };

const M = {};
let make, day;
test.before(async () => {
  const files = {
    core: "gfx/anim/core.js", cap: "js/gameday/captured.js", gltf: "gfx/anim/gltf.js", themes: "js/render/teams.js",
    lib: "gfx/anim/locomotion/library.js", plays: "../scripts/gfx-preview/plays.js", follow: "gfx/anim/layers/catch/follow.js",
    tail: "fp/js/incompletion-tail.js", view: "fp/js/view.js",
  };
  await Promise.all(Object.entries(files).map(async ([k, f]) => (M[k] = await load(f))));
  const builds = M.core.describeBuilds({ receiver: await M.gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) }, M.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin")));
  M.theme = M.themes.resolveTheme({ playbook: "reid", seedKey: "follow", kickoff: "day", weather: { kind: "clear" } });
  const clips = M.cap.parseClips(bytes("js/gameday/assets/mocap.bin"));
  make = () => M.core.createCore({ clips, theme: M.theme, builds, layers: ["catch"], passer: false });
  day = JSON.parse(fs.readFileSync(path.join(__dirname, `fixtures/first-snaps/${DROP.date}.json`), "utf8"));
});

// The drop as First Person records it, with its tail after the whistle.
function taped(withTail = true) {
  const play = M.plays.createPlay(day, DROP).finish(), s = play.state, miss = play.frames.length / 60;
  assert.equal(s.result.kind, "incomplete");
  const id = s.throwInfo.targetId, t = s.ball.target;
  const hide = new Set([...s.offense, ...s.defense].filter((p) => p.id !== id && Math.hypot(p.x - t.x, p.y - t.y) > 12).map((p) => p.id));
  if (withTail) {
    const film = M.tail.createIncompleteTail(s, { missTapeT: miss }), all = [...s.offense, ...s.defense], o = all.length * 7;
    for (let done = false; !done;) {
      done = film.step();
      const f = new Float32Array(o + 5);
      all.forEach((p, i) => f.set([p.x, p.y, p.facing, p.vx, p.vy, p.down > 0 ? p.down : 0, -1], i * 7));
      f.set([s.ball.x, s.ball.y, s.ball.z, 0, 3], o);
      play.frames.push(f);
    }
  }
  const core = make();
  let now = 1;
  const show = (sec, { held = false, cut = false, dt = DT, scale = 1 } = {}) => {
    const n = play.frames.length, x = Math.max(0, Math.min(n - 1, sec * 60 - 1)), i = Math.floor(x), f = play.frames[i];
    play.show(i);
    const tape = { t: (x + 1) / 60, step: i, fraction: x - i, phase: ["live", "air", "yac", "dead"][f[f.length - 1]] || "live", holding: held, paused: held, duration: n / 60 };
    now += dt;
    const d = core.update({ state: withTail ? M.view.replayViewState(s, tape) : s, theme: M.theme, now, lead: 0, replay: true, tape, hide, cut, scale });
    assert.equal(core.layerErrors.length, 0, core.layerErrors[0] && String(core.layerErrors[0].err.stack));
    const m = core.men.get(id);
    assert.ok(m.fk.gp.every(Number.isFinite) && m.fk.gq.every(Number.isFinite));
    const look = d.info.get(id).look;
    return { m, C: m.catcher, face: m.frame.face, head: Math.atan2(look[1], look[0]) };
  };
  return { show, miss, end: play.frames.length / 60 };
}

// Plays the tape through the miss at `speed`, sampling every tenth of a second of tape.
function replay(speed, scale = 1) {
  const T = taped(), per = Math.round(6 / speed), out = [];
  let turned = 0, most = 0, last = null;
  for (let i = -10 * per; i <= 11 * per; i++) {
    const r = T.show(T.miss + (i / per) * 0.1, { cut: i === -10 * per, scale });
    if (i >= 0) {
      if (last !== null) { turned += wrap(r.face - last); most = Math.max(most, Math.abs(turned)); }
      last = r.face;
      if (i % per === 0) out.push({ t: r.C.t, face: r.face, head: r.head, mode: r.C.mode });
    }
  }
  return { out, most };
}

test("the look after a miss keeps tape time at half speed", () => {
  const full = replay(1), half = replay(0.5);
  assert.equal(full.out[5].mode, "miss");
  let apart = 0;
  for (let i = 1; i < full.out.length; i++) {
    assert.ok(Math.abs(full.out[i].t - half.out[i].t) < 0.04, `clock ${half.out[i].t} at half speed, ${full.out[i].t} at full`);
    assert.ok(Math.abs(wrap(full.out[i].face - half.out[i].face)) < 0.25, `heading apart at ${i / 10} s`);
    apart += Math.abs(wrap(full.out[i].head - half.out[i].head));
  }
  assert.ok(apart / 11 < 0.35, `head ${apart / 11} rad apart on average`);
  assert.ok(full.most < 4.2 && half.most < 4.2, `turned ${full.most} and ${half.most}`);
});

test("held, dragged and cut tapes, and one whose clock stops", () => {
  const T = taped();
  let sec = T.miss - 0.6;
  T.show(sec, { cut: true });
  while (sec < T.miss + 0.4) T.show((sec += DT));
  const a = T.show(sec, { held: true }).C.t;
  for (let i = 0; i < 10; i++) assert.equal(T.show(sec, { held: true }).C.t, a, "a held tape holds the miss");
  for (let i = 0; i < 6; i++) T.show((sec += DT), { held: true });
  assert.ok(Math.abs(T.show(sec, { held: true }).C.t - a - 0.1) < 0.01, "dragging forward moves it on");
  T.show(T.miss - 0.25, { cut: true });
  const back = T.show(T.miss - 0.25 + DT).C;
  assert.equal(back.mode, "go");
  assert.equal(back.follow.missed, false);

  const S = taped(false);
  S.show(S.miss - 1, { cut: true, scale: 1.75 });
  for (sec = S.miss - 1; sec < S.miss + 2.5; sec += 1 / 20) S.show(sec, { dt: 1 / 20, scale: 1.75 });
  const C = S.show(sec, { scale: 1.75 }).C;
  assert.ok(!C.mode || C.mode === "out", `still ${C.mode} after the tape stopped`);
});

test("a long frame after a pause keeps a live miss on the tail's clock", () => {
  const { resetFollow, missDt } = M.follow, C = {};
  resetFollow(C); C.follow.missed = true;
  const F = { tape: null, shift: 0, play: { phase: "dead", incompleteTail: { active: true } }, ctx: { replay: false, playDt: DT } };
  assert.equal(missDt(C, F, 0.1), DT);
  F.ctx.playDt = 0;
  for (let i = 0; i < 6; i++) missDt(C, F, DT);
  assert.equal(missDt(C, F, DT), DT, "a tail left standing does not hold the miss");
  F.play.incompleteTail.active = false;
  assert.equal(missDt(C, F, 0.1), 0.1);
});

test("he comes home the way he turned out", () => {
  const { wayHome } = M.follow;
  assert.ok(Math.abs(wayHome(1, 0.2) + 0.8) < 1e-9);
  // Turned well round one way, with home just past the far side.
  assert.ok(wayHome(2.4, -0.5) < -2.8);
  assert.ok(wayHome(-2.4, 0.5) > 2.8);
  assert.ok(wayHome(2.2, -1.2) < -3);
  // A short way on is still taken.
  assert.ok(Math.abs(wayHome(0.5, 1.5) - 1) < 1e-9);
});
