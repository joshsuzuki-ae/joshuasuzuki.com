// The ball at a handoff in First Person: a back kept in to block is still
// blocking on the replay before he takes it (qb/js/gameday/tape-blocker.js),
// and a handoff too long for hand to hand is tossed across
// (qb/gfx/football/toss.js).
import test from "node:test";
import assert from "node:assert/strict";
import { loadTree, makeSnap, DT } from "./qb-head-turn-hands.js";
import { PHASES, record } from "./qb-camera-plays.js";
import { createRunFilm } from "../qb/js/sim/run-film.js";
import { blocking } from "../qb/js/gameday/tape-blocker.js";
import { momentOf } from "../qb/js/gameday/motion.js";

const M = await loadTree();
const { command, step } = M.engine;
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const AFTER = 40; // frames watched past the handoff

// One picture of a snap. Two balls follow the same bodies: `fp` as First
// Person draws it and `plain` as any other game does.
function picture(s, { helmet = false, unseen = false } = {}) {
  const core = M.core.createCore({ clips: M.clips, theme: M.theme, builds: M.builds });
  const fp = M.ball.createBallMotion({ eyesBall: core.eyesBall }), plain = M.ball.createBallMotion({ eyesBall: core.eyesBall });
  const keep = new Set([s.qb.id, s.byRole.rb.id, "o_C"]);
  const hide = new Set([...s.offense, ...s.defense].map((p) => p.id).filter((id) => !keep.has(id)));
  const half = Math.tan((66 * Math.PI) / 360);
  let now = 1, eye = [s.qb.x, s.qb.y, 1.8];
  return (frame) => {
    now += DT;
    const at = helmet ? eye : [s.ballX + 8, s.los - 14, 9], fwd = helmet ? [0, 0.997, -0.07] : [-0.5, 0.62, -0.6];
    core.look({ x: at[0], y: at[1], z: at[2], fwd, fov: 66, aspect: 16 / 9 });
    // The helmet replay leaves out the quarterback's body under center.
    const f = { theme: M.theme, now, lead: 0, hide: unseen ? new Set([...hide, s.qb.id]) : hide, steadyEye: true, ...(helmet ? { eyes: s.qb.id, eyesUp: 0 } : null), ...frame };
    const d = core.update(f);
    assert.deepEqual(core.layerErrors.map((e) => String(e.err)), []);
    const view = { at, ...M.handling.viewFrame(fwd), half, perYard: 720 / (2 * half), pxH: 720 };
    const me = d.info.get(s.qb.id), rb = d.list.find((it) => it.p.id === s.byRole.rb.id);
    if (me) eye = me.eye.slice();
    return { t: d.play.t, phase: d.play.phase, kind: rb.pose.kind, holder: d.holder.id, grip: d.info.get(d.holder.id)?.ball.slice(), eye: at, fp: fp.step(f, d, view), plain: plain.step({ ...f, steadyEye: false }, d, view) };
  };
}

// Plays a snap live and tapes it as snap-flow does.
function play(name, { protect = false, give = null, helmet = false } = {}) {
  const s = makeSnap(M, name);
  if (protect) assert.ok(command(s, { type: "maxProtect" }));
  for (let i = 0; i < 900 && s.phase === "presnap"; i++) {
    command(s, { type: "hut" });
    step(s);
  }
  const draw = picture(s, { helmet }), frames = [], live = [];
  live.push(draw({ state: s, cut: true }));
  for (let i = 0; i < 300 && s.phase === "live"; i++) {
    if (give !== null && s.t >= give - 1e-6) assert.ok(command(s, { type: "give" }));
    step(s);
    record(s, frames);
    live.push(draw({ state: s }));
  }
  assert.ok(s.run, `${name} was handed off`);
  const at = frames.length, film = createRunFilm(s);
  for (let i = 0; i < AFTER + 10; i++) {
    film.step(DT);
    record(s, frames);
    if (i < AFTER) live.push(draw({ state: s }));
  }
  s.phase = "dead";
  return { s, frames, at, live };
}

// The tape, drawn a step a frame.
function replay(P, { helmet = false, unseen = false, scrubbable = true } = {}) {
  const { s, frames } = P, draw = picture(s, { helmet, unseen }), all = [...s.offense, ...s.defense], overlay = M.view.createStateOverlay();
  const show = (i, more = {}) => {
    const f = frames[i];
    all.forEach((p, k) => Object.assign(p, { x: f[k * 7], y: f[k * 7 + 1], facing: f[k * 7 + 2], vx: f[k * 7 + 3], vy: f[k * 7 + 4], down: f[k * 7 + 5] }));
    const tape = { t: (i + 1) * DT, step: i, fraction: 0, phase: PHASES[f.at(-1)], holding: !!more.held, paused: !!more.held, duration: frames.length * DT };
    const state = M.view.replayViewState(s, tape, overlay);
    state.scrubbable = scrubbable;
    return { ...draw({ state, replay: true, tape, cut: !!more.cut }), state, tape };
  };
  return show;
}
const watch = (P, o) => { const show = replay(P, o); return Array.from({ length: P.at + AFTER }, (_, i) => show(i, { cut: i === 0 })); };

// The largest one-frame move from just before the handoff on.
function most(rows, P, key = "fp") {
  const i = rows.findIndex((r) => r.holder !== P.s.qb.id);
  assert.ok(i > 0, "the ball changed hands");
  let m = 0;
  for (let k = i; k < rows.length; k++) if (rows[k][key] && rows[k - 1][key]) m = Math.max(m, dist(rows[k][key].at, rows[k - 1][key].at));
  return m;
}
const blocks = (rows) => rows.filter((r) => r.phase === "live" && r.kind === "block").length;

const PROTECT = play("gunTrey/rpoStick", { protect: true });
const LONG = play("iPro/rpo");

test("a back kept in to block is blocking on the replay before the handoff", () => {
  const rb = PROTECT.s.byRole.rb;
  assert.equal(rb.status, "run", "the run film overwrote his status");
  const was = blocks(PROTECT.live);
  assert.ok(was > 20, `blocking live (${was})`);
  const rows = watch(PROTECT);
  assert.ok(Math.abs(blocks(rows) - was) <= 2, `blocking on the replay (${blocks(rows)} of ${was})`);
  assert.equal(blocks(watch(PROTECT, { scrubbable: false })), 0, "other games' tapes are left as they were");
  assert.ok(most(rows, PROTECT, "plain") < 1, `the ordinary ease carries it (${most(rows, PROTECT, "plain")})`);
});

test("only that back, only before the handoff", () => {
  const rb = PROTECT.s.byRole.rb, show = replay(PROTECT);
  const on = (i, p = rb) => { const r = show(i); return blocking(p, momentOf(r.state, r.tape)); };
  assert.equal(on(10), true);
  assert.equal(on(PROTECT.at + 5), false);
  assert.equal(on(10, PROTECT.s.qb), false);
  const r = replay(LONG)(10);
  assert.equal(blocking(LONG.s.byRole.rb, momentOf(r.state, r.tape)), false, "a meshing back is left alone");
});

test("a long handoff is tossed across, live and on the replay", () => {
  for (const rows of [LONG.live, watch(LONG)]) {
    assert.ok(most(rows, LONG, "plain") > 3, `without it the ball jumps (${most(rows, LONG, "plain")})`);
    assert.ok(most(rows, LONG) < 0.5, `tossed (${most(rows, LONG)})`);
    const i = rows.findIndex((r) => r.holder !== LONG.s.qb.id), from = rows[i - 1].fp.at;
    const mid = rows[i + 10];
    assert.ok(mid.fp.at[2] > Math.max(from[2], mid.grip[2]), "it rises on the way");
    assert.equal(mid.fp.grip, 0, "no hand is on it in the air");
    const end = rows.at(-1);
    assert.ok(dist(end.fp.at, end.grip) < 1e-6, "it ends in his grip");
    assert.equal(end.fp.grip, 1);
    for (const r of rows) assert.ok([...r.fp.at, ...r.fp.pose.nose, ...r.fp.pose.lace, r.fp.size].every(Number.isFinite));
  }
});

test("G pressed during the snap is tossed too", () => {
  const P = play("ucDoubles/rpo", { give: 0.05 });
  for (const rows of [P.live, watch(P)]) {
    assert.ok(most(rows, P, "plain") > 3);
    assert.ok(most(rows, P) < 0.5, `tossed (${most(rows, P)})`);
  }
  // In the helmet replay the snap is still on its way at 0.2 s.
  const rows = watch(play("ucDoubles/rpo", { give: 0.2 }), { helmet: true, unseen: true });
  assert.equal(rows[5].fp.stage, "snap");
  assert.ok(most(rows, P) < 0.5, `tossed through the helmet (${most(rows, P)})`);
});

test("through the helmet the toss keeps clear of the eye", () => {
  const P = play("iPro/rpo", { helmet: true });
  for (const rows of [P.live, watch(P, { helmet: true })]) {
    assert.ok(most(rows, P) < 0.6, `tossed (${most(rows, P)})`);
    const i = rows.findIndex((r) => r.holder !== P.s.qb.id), start = dist(rows[i - 1].fp.at, rows[i - 1].eye);
    for (const r of rows.slice(i, i + 25)) assert.ok(dist(r.fp.at, r.eye) > Math.min(0.5, start) - 0.1, `clear at ${r.t}`);
  }
});

test("a paused tape holds the toss and a cut ends it", () => {
  const show = replay(LONG);
  for (let i = 0; i < LONG.at + 8; i++) show(i, { cut: i === 0 });
  const a = show(LONG.at + 8), b = show(LONG.at + 8, { held: true }), c = show(LONG.at + 8, { held: true });
  assert.ok(dist(a.fp.at, a.grip) > 1);
  assert.ok(dist(b.fp.at, c.fp.at) < 1e-6, "held");
  const d = show(LONG.at + 9, { cut: true });
  assert.ok(dist(d.fp.at, d.grip) < 1e-6, "in his grip after a cut");
});

test("an ordinary handoff is drawn as before", () => {
  const P = play("gunTrey/rpoStick");
  for (const rows of [P.live, watch(P)]) for (const r of rows) assert.deepEqual(r.fp, r.plain);
});
