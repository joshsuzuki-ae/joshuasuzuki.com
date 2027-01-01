// A back kept in to block is still blocking on First Person's replays
// before he takes the handoff (qb/js/gameday/tape-blocker.js), so the ball
// eases across to him as it does live.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { loadTree, makeSnap, DT } from "./qb-head-turn-hands.js";
import { PHASES, record } from "./qb-camera-plays.js";
import { createRunFilm } from "../qb/js/sim/run-film.js";
import { blocking } from "../qb/js/gameday/tape-blocker.js";
import { momentOf } from "../qb/js/gameday/motion.js";
import { createDriver } from "../qb/gfx/anim/driver.js";
import { createExchange } from "../qb/gfx/football/exchange.js";

const M = await loadTree();
const { command, step } = M.engine;
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const AFTER = 30; // frames watched past the handoff
const others = (s, keep) => new Set([...s.offense, ...s.defense].map((p) => p.id).filter((id) => !keep.includes(id)));

// The new renderer's bodies and ball, seen from above.
// `reach`: also notes, as the ball changes hands, how far it has to go.
function picture(s, reach = false) {
  const core = M.core.createCore({ clips: M.clips, theme: M.theme, builds: M.builds });
  const ball = M.ball.createBallMotion({ eyesBall: core.eyesBall });
  const hide = others(s, [s.qb.id, s.byRole.rb.id, "o_C"]);
  const half = Math.tan((66 * Math.PI) / 360), at = [s.ballX + 8, s.los - 14, 9], fwd = [-0.5, 0.62, -0.6];
  const view = { at, ...M.handling.viewFrame(fwd), half, perYard: 720 / (2 * half), pxH: 720 };
  let now = 1, held = null;
  return (frame) => {
    now += DT;
    core.look({ x: at[0], y: at[1], z: at[2], fwd, fov: 66, aspect: 16 / 9 });
    const f = { theme: M.theme, now, lead: 0, hide, steadyEye: true, ...frame };
    const d = core.update(f);
    assert.deepEqual(core.layerErrors.map((e) => String(e.err)), []);
    const rb = d.list.find((it) => it.p.id === s.byRole.rb.id);
    const row = { phase: d.play.phase, kind: rb.pose.kind, holder: d.holder.id, at: ball.step(f, d, view).at };
    if (reach && held && held.holder !== row.holder) row.reach = [held.at, M.ball.createBallMotion({ eyesBall: core.eyesBall }).step(f, d, view).at];
    held = row;
    return row;
  };
}

// The poses motion.js gives, which both renderers start from.
function poses(s, keep = [s.qb.id, s.byRole.rb.id]) {
  const driver = createDriver(M.clips, M.theme, false, false), hide = others(s, keep);
  let now = 1;
  return (frame) => {
    now += DT;
    const d = driver.update({ theme: M.theme, now, lead: 0, hide, ...frame });
    return d.list.map((it) => ({ phase: d.play.phase, id: it.p.id, kind: it.pose.kind, face: it.pose.face, pitch: it.pose.pitch, z: it.pose.pelvisZ }));
  };
}

// Plays a snap and tapes it as snap-flow does. `watch` draws it live.
function play(name, { pre = null, act = null, watch = null, until = 300 } = {}) {
  const s = makeSnap(M, name);
  if (pre) assert.ok(command(s, typeof pre === "function" ? pre(s) : pre));
  for (let i = 0; i < 900 && s.phase === "presnap"; i++) {
    command(s, { type: "hut" });
    step(s);
  }
  const draw = watch ? watch(s) : () => null, frames = [], live = [];
  draw({ state: s, cut: true });
  const status = s.byRole.rb.status;
  let done = !act;
  for (let i = 0; i < until && s.phase !== "dead"; i++) {
    if (!done && s.t >= act[0] - 1e-6) done = !!command(s, act[1](s));
    step(s);
    record(s, frames);
    live.push(draw({ state: s }));
  }
  const at = frames.length, film = s.run ? createRunFilm(s) : null;
  for (let i = 0; film && i < AFTER + 5; i++) {
    film.step(DT);
    record(s, frames);
    if (i < AFTER) live.push(draw({ state: s }));
  }
  s.phase = "dead";
  return { s, frames, at, live, status, rb: s.byRole.rb };
}

// The tape a step at a time. `as` is "fp" (First Person's view of it) or
// "qb1" (the finished snap, as QB1 replays it).
function replay({ s, frames }, draw, as = "fp") {
  const all = [...s.offense, ...s.defense], overlay = M.view.createStateOverlay();
  return (i, more = {}) => {
    const f = frames[i];
    all.forEach((p, k) => Object.assign(p, { x: f[k * 7], y: f[k * 7 + 1], facing: f[k * 7 + 2], vx: f[k * 7 + 3], vy: f[k * 7 + 4], down: f[k * 7 + 5] }));
    const tape = { t: (i + 1) * DT, step: i, fraction: 0, phase: PHASES[f.at(-1)], holding: !!more.held, paused: !!more.held, duration: frames.length * DT };
    const state = as === "qb1" ? s : M.view.replayViewState(s, tape, overlay);
    return draw({ state, replay: true, tape, cut: !!more.cut });
  };
}
const watch = (P, make = picture, as = "fp") => {
  const show = replay(P, make(P.s), as);
  return Array.from({ length: Math.min(P.frames.length, P.at + AFTER) }, (_, i) => show(i, { cut: i === 0 }));
};

// The largest one-frame move of the ball from the handoff on.
function most(rows, P) {
  const i = rows.findIndex((r) => r.holder !== P.s.qb.id);
  assert.ok(i > 0, "the ball changed hands");
  let m = 0;
  for (let k = i; k < rows.length; k++) m = Math.max(m, dist(rows[k].at, rows[k - 1].at));
  return m;
}
const blocks = (rows) => rows.filter((r) => r.phase === "live" && r.kind === "block").length;
const back = (rows, P) => rows.map((r) => r.find((q) => q.id === P.rb.id));
const PROTECT = { type: "maxProtect" };

// The plain handoff. Where the measured clock leaves this back further
// off than the ball is eased across (gfx/football/exchange.js), he is
// given it earlier, while still near enough.
function kept() {
  const P = play("gunTrey/rpoStick", { pre: PROTECT, watch: picture });
  if (P.s.physics !== 2) return P;
  const { reach } = watch(P, (s) => picture(s, true)).find((r) => r.reach) || {};
  if (!reach || createExchange().arrival({ last: { at: reach[0] } }, { at: reach[1] }, [0, 0, 0]).entry.place) return P;
  const q = P.s.offense.indexOf(P.s.qb) * 7, b = P.s.offense.indexOf(P.rb) * 7;
  let i = Math.min(P.at - 2, Math.round(0.65 / DT));
  while (i > 24 && Math.hypot(P.frames[i][q] - P.frames[i][b], P.frames[i][q + 1] - P.frames[i][b + 1]) > 2.2) i--;
  return play("gunTrey/rpoStick", { pre: PROTECT, act: [i * DT, () => ({ type: "give" })], watch: picture });
}
const KEPT = kept();

test("a back kept in to block is blocking on the replay before the handoff", () => {
  assert.equal(KEPT.status, "blocking");
  assert.equal(KEPT.rb.status, "run", "the run film overwrote his status");
  const was = blocks(KEPT.live), rows = watch(KEPT);
  assert.ok(was > 20, `blocking live (${was})`);
  assert.ok(Math.abs(blocks(rows) - was) <= 2, `blocking on the replay (${blocks(rows)} of ${was})`);
  assert.ok(most(rows, KEPT) < 1, `the ball eases across (${most(rows, KEPT)})`);
  assert.equal(KEPT.rb.status, "run", "the simulation's state is left alone");
});

test("his pose is the one his live status gives, also after a seek", () => {
  for (const P of [play("gunTrey/rpoStick", { pre: PROTECT }), play("gunDoubles/rpo", { pre: (s) => ({ type: "protect", id: s.byRole.rb.id }) })]) {
    const fixed = watch(P, poses);
    P.rb.status = P.status;
    const truth = watch(P, poses);
    P.rb.status = "run";
    // Up to the handoff: after it, `truth` still has him blocking.
    assert.deepEqual(fixed.slice(0, P.at - 1), truth.slice(0, P.at - 1));
    assert.ok(blocks(back(fixed, P)) > 20);
    assert.notEqual(back(fixed, P)[P.at + 5].kind, "block", "he carries the ball after it");
    const show = replay(P, poses(P.s));
    show(P.at + 10, { cut: true });
    assert.equal(back([show(10, { cut: true })], P)[0].kind, "block");
    assert.equal(back([show(10, { held: true })], P)[0].kind, "block");
  }
});

test("only that back, only before the handoff", () => {
  const show = replay(KEPT, ({ state, tape }) => momentOf(state, tape));
  const before = show(10);
  assert.equal(blocking(KEPT.rb, before), true);
  for (const p of [...KEPT.s.offense, ...KEPT.s.defense]) if (p !== KEPT.rb) assert.equal(blocking(p, before), p.status === "blocking", p.id);
  assert.equal(blocking(KEPT.rb, show(KEPT.at + 5)), false);
  assert.equal(blocking(KEPT.rb, { ...KEPT.s, phase: "live" }), false, "never off a tape");
});

test("replays without a blocking back who takes the handoff are unchanged", () => {
  const pass = [0.3, (s) => ({ type: "throw", id: s.reads[0].id, throwType: "bullet" })];
  const plays = [
    play("gunTrey/rpoStick"),
    play("iPro/rpo"),
    play("gunDoubles/zoneRun"),
    play("gunTrey/rpoStick", { pre: PROTECT, act: pass, until: 120 }),
    play("gunTrey/zoneRead", { pre: PROTECT, act: [0.4, () => ({ type: "keep" })], until: 120 }),
  ];
  assert.ok(plays[0].s.run && plays[1].s.run && plays[2].s.run && plays[3].s.throwInfo && plays[4].s.optionKeep);
  for (const P of plays) {
    const show = replay(P, ({ state, tape }) => momentOf(state, tape));
    for (let i = 0; i < P.frames.length; i += 3) {
      const m = show(i);
      for (const p of [...P.s.offense, ...P.s.defense]) assert.equal(blocking(p, m), p.status === "blocking", `${P.s.concept} ${p.id}`);
    }
  }
});

test("QB1's tapes are unchanged", () => {
  const show = replay(KEPT, ({ state, tape }) => momentOf(state, tape), "qb1");
  assert.equal(blocking(KEPT.rb, show(10)), false);
  assert.equal(blocks(back(watch(KEPT, poses, "qb1"), KEPT)), 0);
  // Only First Person marks its tapes for the fix.
  const src = fs.readFileSync(new URL("../qb/js/main.js", import.meta.url), "utf8");
  assert.doesNotMatch(src, /replayViewState|scrubbable\s*[:=]/);
});
