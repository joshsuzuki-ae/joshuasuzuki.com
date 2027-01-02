// The All-22 replay plays on past a run out of bounds or a touchdown on
// snaps with solid bodies (qb/gfx/anim/aftermath-run.js).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DT, PHASES, record } from "./qb-camera-plays.js";
import { createSnap, command, step } from "../qb/js/sim/engine.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { FIELD_WIDTH, GOAL_OPP } from "../qb/js/sim/field.js";
import { SNAP_OPTIONS } from "../qb/fp/js/options.js";
import { createAftermath as createPage } from "../qb/fp/js/motion/aftermath.js";
import { createStateOverlay, replayViewState } from "../qb/fp/js/view.js";
import { parseClips } from "../qb/js/gameday/captured.js";
import { shoveEase } from "../qb/js/gameday/motion.js";
import { resolveTheme } from "../qb/js/render/teams.js";
import { createAftermath } from "../qb/gfx/anim/aftermath.js";
import { RUN_ON, runsOn, setRunOn } from "../qb/gfx/anim/aftermath-run.js";
import { createCore, describeBuilds } from "../qb/gfx/anim/core.js";
import { parseGlb } from "../qb/gfx/anim/gltf.js";
import { parseLibrary } from "../qb/gfx/anim/locomotion/library.js";

const bytes = (f) => { const b = fs.readFileSync(new URL(`../qb/${f}`, import.meta.url)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const theme = resolveTheme({ playbook: "reid", seedKey: "run-on", kickoff: "day", weather: { kind: "clear" } });
const env = {
  clips: parseClips(bytes("js/gameday/assets/mocap.bin")), theme, layers: false,
  builds: describeBuilds({ receiver: await parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) }, parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin"))),
};
const far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

// A catch just made, found afresh so that retuning does not strand it.
function caught() {
  for (let i = 0; i < 20; i++) {
    const concept = i % 2 ? "stick" : "slantFlat";
    const s = createSnap({ seed: 100 + i, knobs: KNOBS, los: 30, ballX: FIELD_WIDTH / 2, dir: 1, down: 1, togo: 10, formation: "gunTrips", concept, kill: concept, coverage: "cover3", auto: true, motion: null, ...SNAP_OPTIONS });
    command(s, { type: "snap" });
    let thrown = false;
    while (s.phase !== "dead" && s.phase !== "yac" && s.t < 6) {
      if (!thrown && s.t > s.drop.setTime + 0.2) { thrown = true; command(s, { type: "throw", id: s.reads[i % s.reads.length].id, throwType: "bullet" }); }
      step(s);
    }
    if (s.phase === "yac" && s.carrier) return s;
  }
  assert.fail("no catch found");
}

// That catch carried to an ending: the whole field is moved so that the
// carrier ends at (x, y) after half a second's run, with a chaser beside
// him, and the whistle is blown there.
function ending(how) {
  const s = caught(), all = [...s.offense, ...s.defense], c = s.byId[s.carrier], frames = [];
  for (let i = 0; i < 20 && s.phase === "yac" && !s.tackle; i++) step(s);
  const out = how === "oob", [x, y, vx, vy] = out ? [FIELD_WIDTH - 2.2, c.y, 1, 6] : [c.x, GOAL_OPP + 0.05, 0, 7];
  const dx = x - c.x, dy = y - c.y;
  for (const p of all) { p.x += dx; p.y += dy; p.down = 0; }
  const d = s.defense.find((q) => q.pos === "CB");
  for (const p of all) if (p !== c && Math.hypot(p.x - x, p.y - y) < 4) p.x -= 5;
  Object.assign(c, { vx, vy, facing: Math.atan2(vy, vx) });
  Object.assign(d, { x: x - 1.6, y: y - 0.6, vx: 4, vy, facing: Math.atan2(vy, 4) });
  const n = 30, t0 = s.t;
  for (const p of all) { p.x -= (p.vx || 0) * n * DT; p.y -= (p.vy || 0) * n * DT; }
  for (let i = 0; i <= n; i++) {
    s.t = t0 + i * DT;
    Object.assign(s.ball, { x: c.x, y: c.y });
    if (i === n) {
      s.phase = "dead";
      s.result = out ? { kind: "complete", catcher: c.id, yards: c.y - s.los, oob: true, by: d.id, t: s.t } : { kind: "complete", catcher: c.id, yards: GOAL_OPP - s.los, td: true, t: s.t };
    }
    record(s, frames);
    if (i < n) for (const p of all) { p.x += (p.vx || 0) * DT; p.y += (p.vy || 0) * DT; }
  }
  return { s, all, c, d, frames, last: frames.length - 1 };
}
const OUT = ending("oob"), SCORE = ending("td"), KEPT = ending("oob");

function rig(G, { dt = DT, speed = 1, scale = 1 } = {}) {
  const { s, frames, all, last } = G, core = createCore(env), ov = createStateOverlay();
  const app = { frames, loopReplay: null, replay: null };
  const page = createPage({ app, view: { mode: "sky" }, picture: () => ({ isNew: true, world: { world: { parts: { players: { core } } } } }), carryOn: { holds: () => false }, calm: () => false });
  const R = { core, app, page, now: 1, cut: true, d: null };
  const put = (i) => all.forEach((p, k) => ([p.x, p.y, p.facing, p.vx, p.vy, p.down] = frames[i].subarray(k * 7, k * 7 + 6)));
  R.draw = () => {
    const lp = app.loopReplay;
    let tape = null, st = s;
    if (lp) {
      const i = Math.floor(lp.i), f = i < last ? lp.i - i : 0;
      put(i);
      tape = { t: (i + 1 + f) * DT, step: i, fraction: f, phase: PHASES[frames[i].at(-1)], holding: lp.paused || lp.hold > 0, paused: lp.paused };
      st = replayViewState(s, tape, ov);
    }
    R.now += dt;
    page.frame(s, tape, dt);
    R.d = core.update({ state: st, theme, now: R.now, lead: 0, replay: !!lp, tape, cut: R.cut, steadyEye: true, scale });
    R.cut = false;
    return R.d;
  };
  R.step = () => {
    const lp = app.loopReplay;
    if (!lp.paused) {
      if (lp.hold > 0) lp.hold -= dt;
      else if ((lp.i += dt * 60 * lp.speed) >= last) Object.assign(lp, { i: last, hold: 0.55 });
    }
    return R.draw();
  };
  R.draw(); // the whistle, seen live
  app.loopReplay = { i: last, speed, paused: false, hold: 1.1 };
  R.cut = true;
  R.draw();
  R.toEnd = () => {
    Object.assign(app.loopReplay, { i: Math.max(0, last - 24), hold: 0, paused: false });
    R.cut = true; R.draw();
    for (let n = 0; n < 400 && !(app.loopReplay.hold > 0); n++) R.step();
    assert.ok(app.loopReplay.hold > 0);
  };
  R.at = (id = G.c.id) => R.d.info.get(id).root.slice(0, 2);
  R.run = (sec, each) => { for (let t = 0; t < sec - 1e-9; t += dt) { R.step(); if (each) each(); } };
  return R;
}

test("off the end of the loop everyone pulls up, and the carrier stops just out of bounds by the mark", () => {
  const R = rig(OUT), lp = R.app.loopReplay, was = JSON.stringify(OUT.s.result);
  assert.ok(!R.d.loose, "the opening hold shows the tape");
  assert.equal(lp.hold, 1.1);
  const end = [OUT.c.x, OUT.c.y];
  for (const loop of [1, 2]) {
    R.toEnd();
    assert.ok(R.d.loose && !R.d.cut && R.page.on, `loop ${loop}: runs on without a cut`);
    assert.ok(lp.hold > 1, "the end is held for it");
    const from = new Map(OUT.all.map((p) => [p.id, R.at(p.id)]));
    let prev = R.at(), worst = 0;
    R.run(1.2, () => { worst = Math.max(worst, far(prev, R.at())); prev = R.at(); });
    assert.ok(worst < 0.2, `moves ${worst} yd in a frame`);
    const moved = OUT.all.filter((p) => Math.hypot(p.vx, p.vy) > 4 && far(from.get(p.id), R.at(p.id)) > 0.5).length;
    assert.ok(moved > 3, `${moved} runners carried on`);
    const [x, y] = R.at();
    assert.ok(x > FIELD_WIDTH && x < FIELD_WIDTH + RUN_ON.furthest + 0.3, `carrier stops at x ${x}`);
    assert.ok(Math.abs(y - end[1]) < RUN_ON.along + 0.4, `carrier stops ${y - end[1]} yd past the mark`);
  }
  assert.equal(JSON.stringify(OUT.s.result), was);
  assert.equal(R.core.layerErrors.length, 0);
});

test("a touchdown plays on into the end zone, at any pace and size", () => {
  for (const o of [{ dt: 1 / 20, scale: 1.14 }, { dt: 1 / 60, speed: 0.5, scale: 1.75 }, { dt: 1 / 144 }]) {
    const R = rig(SCORE, o), y0 = SCORE.c.y;
    R.toEnd();
    assert.ok(R.d.loose && !R.d.cut, JSON.stringify(o));
    R.run(0.6);
    assert.ok(R.at()[1] > y0 + 0.5, `${JSON.stringify(o)}: carried on ${R.at()[1] - y0} yd`);
    R.app.loopReplay.paused = true;
    R.step();
    const held = R.at();
    R.run(0.2);
    assert.equal(far(held, R.at()), 0, "still while paused");
    Object.assign(R.app.loopReplay, { i: 5, hold: 0 });
    R.draw();
    assert.ok(R.d.cut && !R.d.loose, "a scrub goes back to the tape");
    // The next showing starts from the whistle again.
    Object.assign(R.app.loopReplay, { i: SCORE.last, hold: 1 });
    R.draw();
  }
});

test("the way out starts at the pace each man had and keeps the chaser inside", () => {
  const man = (id, side, x, y, vx, vy) => ({ id, side, pos: "WR", x, y, vx, vy, down: 0 });
  const staged = (c, d, more = []) => {
    const all = [c, d, ...more], s = { phase: "dead", solid: 1, carrier: c.id, qb: c, offense: all.filter((p) => p.side === "O"), defense: all.filter((p) => p.side === "D"), byId: Object.fromEntries(all.map((p) => [p.id, p])), result: { kind: "complete", oob: true, by: d.id } };
    setRunOn(s);
    return s;
  };
  for (const [vx, vy] of [[0, 9], [6, 3], [9, 0], [-2, 5], [0, 0]]) {
    const c = man("o_X", "O", 2.5, 50, -vx, vy), d = man("d_CB", "D", 3.8, 49.5, -5, 4), s = staged(c, d);
    const [a, b] = shoveEase(s, 0);
    assert.ok(Math.hypot(a.vx - c.vx, a.vy - c.vy) < 1e-6 && Math.hypot(b.vx - d.vx, b.vy - d.vy) < 1e-6);
    let least = 9;
    for (let t = 0; t <= RUN_ON.out; t += 0.02) {
      const [p, q] = shoveEase(s, t);
      least = Math.min(least, Math.hypot(c.x + p.dx - d.x - q.dx, c.y + p.dy - d.y - q.dy));
    }
    const [p, q] = shoveEase(s, RUN_ON.out);
    assert.ok(least > 0.6, `${vx},${vy}: ${least} yd apart`);
    assert.ok(c.x + p.dx < 0 && d.x + q.dx > c.x + p.dx, `${vx},${vy}: out, chaser inside`);
    assert.ok(Math.hypot(p.vx, p.vy, q.vx, q.vy) === 0, "both at rest");
  }
  // A man standing between him and the sideline is passed by.
  const c = man("o_X", "O", 2, 50, 0, 4), d = man("d_CB", "D", 8, 44, 0, 4), o = man("d_S", "D", 0.8, 50.8, 0, 0);
  const s = staged(c, d, [o]);
  let least = 9;
  for (let t = 0; t <= 1.2; t += 0.02) { const [p] = shoveEase(s, t); least = Math.min(least, Math.hypot(c.x + p.dx - o.x, c.y + p.dy - o.y)); }
  assert.ok(least > 0.8, `passes ${least} yd from him`);
});

test("other endings and snaps without solid bodies are left alone", () => {
  const s = KEPT.s, as = (more, r = {}) => ({ ...s, ...more, result: { ...s.result, ...r } });
  assert.equal(runsOn(s), RUN_ON.out);
  assert.equal(runsOn(SCORE.s), RUN_ON.score);
  for (const q of [as({ solid: 0 }), as({}, { fumble: true }), as({ tackle: null }, { kind: "int" }), as({}, { oob: false }), as({ phase: "yac" })]) assert.equal(runsOn(q), 0);
  const A = createAftermath({ contact: null }), f = { state: s, now: 1, replay: true, tape: { step: 9, holding: true } };
  assert.equal(A.tell({ state: as({ solid: 0 }), id: 1, dt: DT, last: 9, rolled: true }), 0);
  assert.equal(A.frame(f), f);
  assert.equal(A.tell({ state: s, id: 2, dt: DT, last: 9 }), 0, "only off the end of the tape");
  assert.equal(A.tell({ state: s, id: 3, dt: DT, last: 9, rolled: true }), RUN_ON.out);
  const g = A.frame(f);
  assert.notEqual(g.state.result, s.result);
  assert.equal(shoveEase(s, 0)[0].vx, 0, "live play keeps its own way out");
});

test("a catch made on the sideline, which names no carrier, plays on with the ball in his hands", () => {
  const G = ending("oob"), { s, c } = G;
  Object.assign(s, { carrier: null, catchPoint: null, catchFrom: { id: c.id, x: c.x, y: c.y, t: s.t }, catchInfo: { kind: "complete", toeTap: true } });
  s.result = { kind: "complete", catcher: c.id, yards: c.y - s.los, oob: true, t: s.t };
  s.ball.state = "dead";
  const R = rig(G);
  R.toEnd();
  assert.ok(R.d.loose && !R.d.cut);
  R.run(1.2);
  assert.equal(R.d.play.carrier, c.id);
  assert.ok(R.at()[0] > FIELD_WIDTH);
  assert.equal(s.carrier, null);
});
