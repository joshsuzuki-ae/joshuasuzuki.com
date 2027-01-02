"use strict";

// How a freely scrambled quarterback and the men around him are drawn
// (qb/js/gameday/free-animation*.js, qb/gfx/anim/free-animation.js,
// qb/gfx/anim/free-clear.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qbDir = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qbDir, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qbDir, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };

const M = {};
let make;
test.before(async () => {
  const files = {
    E: "js/sim/engine.js", K: "js/sim/knobs.js", O: "fp/js/options.js", V: "fp/js/view.js",
    motion: "js/gameday/motion.js", cap: "js/gameday/captured.js", rig: "js/gameday/rig.js", teams: "js/render/teams.js",
    free: "js/gameday/free-animation.js", steps: "js/gameday/free-animation-steps.js",
    core: "gfx/anim/core.js", gltf: "gfx/anim/gltf.js", lib: "gfx/anim/locomotion/library.js", sk: "gfx/anim/skeleton.js", vec: "gfx/anim/vec.js",
    anim: "gfx/anim/free-animation.js", throws: "gfx/anim/qb-throw.js", cover: "gfx/anim/layers/cover.js", layers: "gfx/anim/layers/index.js",
    clear: "gfx/anim/free-clear.js", guard: "gfx/anim/guard.js", bundled: "gfx/anim/bundled.js", tail: "fp/js/incompletion-tail.js", solid: "js/sim/solid.js",
  };
  await Promise.all(Object.entries(files).map(async ([k, f]) => (M[k] = await load(f))));
  const builds = M.core.describeBuilds({ quarterback: await M.gltf.parseGlb(bytes("gfx/anim/assets/quarterback_lod1.glb"), false) }, M.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin")));
  M.theme = M.teams.resolveTheme({ playbook: "reid", seedKey: "free", kickoff: "day", weather: { kind: "clear" } });
  M.clips = M.cap.parseClips(bytes("js/gameday/assets/mocap.bin"));
  make = (o = {}) => M.core.createCore({ clips: M.clips, theme: M.theme, builds, ...o });
});

const DT = 1 / 60, UP = Math.PI / 2;
const PHASES = ["live", "air", "yac", "dead"];
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const off = (a, b) => Math.abs(wrap(a - b));
const flat = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const yawOf = (l, r) => Math.atan2(r[0] - l[0], l[1] - r[1]);

// A snap steered by hand. moves: [[from, x, y], ...]; throwAt and side.
function snap({ moves = [], throwAt = 0, side = 1, free = true, opts, calm = false, call = {} } = {}) {
  const { command, step, createSnap, autoThrowType } = M.E;
  const s = createSnap({ seed: 11, knobs: M.K.KNOBS, los: 35, ballX: 160 / 6, dir: 1, down: 1, togo: 10, formation: "gunTrips", concept: "verts", kill: "drive", coverage: "cover3",
    ...call, ...(opts || { ...M.O.SNAP_OPTIONS, playerEyes: true, freeScramble: free }) });
  command(s, { type: "set" });
  command(s, { type: "snap" });
  const all = [...s.offense, ...s.defense], frames = [];
  let k = -1, n = 0, thrown = !throwAt;
  return {
    s, all, frames,
    tick() {
      n++;
      if (s.phase === "live") {
        if (calm) for (const d of s.defense) d.down = 99;
        let i = -1;
        moves.forEach((m, j) => { if (s.t >= m[0] - 1e-6) i = j; });
        if (i >= 0 && (i !== k || n % 10 === 0)) { k = i; command(s, { type: "move", x: moves[i][1], y: moves[i][2], manual: true, pace: 1 }); }
        if (!thrown && s.t >= throwAt) {
          const rs = s.receivers.filter((r) => r.status !== "blocking").sort((a, b) => (b.x - a.x) * side);
          thrown = command(s, { type: "throw", id: rs[0].id, throwType: autoThrowType(s, rs[0]) });
        }
      }
      step(s, DT);
      frames.push({ ph: s.phase, men: all.map((p) => [p.x, p.y, p.facing, p.vx, p.vy, p.down > 0 ? p.down : 0]), ball: [s.ball.x ?? 0, s.ball.y ?? 0, s.ball.z ?? 0, s.ball.state === "air"] });
    },
    finish() { for (let i = 0; s.phase !== "dead" && i < 1500; i++) this.tick(); return this; },
    at(t, held = false) {
      const x = Math.max(0, Math.min(frames.length - 1, t * 60 - 1)), i = Math.floor(x), f = frames[i];
      all.forEach((p, j) => ([p.x, p.y, p.facing, p.vx, p.vy, p.down] = f.men[j]));
      [s.ball.x, s.ball.y, s.ball.z, s._replayBallAir] = f.ball;
      return { t: (x + 1) / 60, step: i, fraction: x - i, phase: PHASES.includes(f.ph) ? f.ph : "live", holding: held, paused: held, duration: frames.length / 60 };
    },
  };
}

const RIGHT = { moves: [[0.3, 1, 0]], throwAt: 1.8, side: 1 };
const ACROSS = { moves: [[0.3, 1, 0]], throwAt: 1.8, side: -1 };
const CUT = { moves: [[0.4, 1, 0], [1.2, -1, 0.1], [2.0, 0, 0]], throwAt: 2.6, side: -1 };
const CROSS = [[[0.5, 0.7, 0], [1.1, 0.5, 1]], [[0.5, -0.7, 0], [1.1, -0.5, 1]], [[0.6, 1, 0], [1.4, 0.3, 1]], [[0.5, 0, 1]]];
// The first way out that takes him over the line on this simulation,
// untouched for half a second past it.
function crossing() {
  for (const calm of [false, true]) for (const moves of CROSS) {
    const P = snap({ moves, calm }).finish();
    const free = P.s.tackle ? P.s.tackle.t0 : P.frames.length / 60;
    if (Number.isFinite(P.s.crossedAt) && P.s.crossedAt > 1 && free > P.s.crossedAt + 0.5) return P;
  }
  return assert.fail("crossed");
}

// The two renderers behind one face: draw(frame) -> (id) -> body.
function newer(o) {
  const core = make(o);
  return {
    core,
    draw(f) {
      const d = core.update({ theme: M.theme, lead: 0, scale: 1, ballScale: 1.5, ...f });
      return { d, play: d.play, of(id) {
        const m = d.men.find((x) => x.id === id), I = d.info.get(id);
        assert.ok(m.fk.gp.every(Number.isFinite), "finite pose");
        const at = (b) => M.sk.toWorld(m.frame, M.sk.P(m.fk, b));
        const yaw = (b) => { const l = M.vec.qv(M.sk.Q(m.fk, b), [1, 0, 0]); return m.frame.face - Math.atan2(l[2], l[0]); };
        const C = m.qb;
        return { root: [m.frame.x, m.frame.y], hip: at(1), chest: at(4), head: at(6), feet: [at(14), at(24)], toes: [at(15), at(25)], hand: at(20),
          hipYaw: yaw(1), chestYaw: yaw(4), headYaw: yaw(6), ball: I.ball.slice(), held: !!I.ballPose, kind: m.intent.kind,
          free: !!(C && C.free), dropping: !!(C && C.on && C.dropping), raw: Array.from(m.fk.gp) };
      } };
    },
    done() { assert.deepEqual(core.layerErrors, []); },
  };
}
function older() {
  const { motion: Mo, cap, rig } = M;
  const motion = Mo.createMotion(), captured = cap.createCaptured(M.clips), apart = Mo.createApart();
  return {
    draw(f) {
      const s = f.state, play = f.tape ? Mo.momentOf(s, f.tape) : s, lead = f.tape ? f.tape.fraction * DT : 0;
      const ctx = { state: play, lead, huddle: false, fallers: null, deadFor: 0, replay: !!f.replay, snap: !!f.cut, eyes: f.eyes, eyesYaw: f.eyesYaw, eyesUp: 0, alone: false, playDt: f.cut ? 0 : f.playDt ?? DT, gentleTurns: true };
      const list = [];
      for (const [team, uni] of [[s.offense, M.theme.offense], [s.defense, M.theme.defense]]) for (const p of team) {
        if (f.hide && f.hide.has(p.id)) continue;
        list.push({ p, uni, build: rig.buildOf(p, uni), pose: motion.pose(p, ctx, f.now, null, null), x: Mo.aheadX(p, lead), y: Mo.aheadY(p, lead), v: null });
      }
      apart.update(list, 1, DT, !!f.cut, s.phase !== "presnap", ctx.playDt);
      for (const it of list) it.J = captured.joints(it, ctx, f.now, 1);
      return { play, of(id) {
        const it = list.find((x) => x.p.id === id), J = it.J, [L, R] = J.legs, [A, B] = J.arms;
        const raw = [J.pelvis, J.neck, J.head, L.knee, L.ankle, R.knee, R.ankle, A.hand, B.hand, A.elbow, B.elbow].flat();
        assert.ok(raw.every(Number.isFinite), "finite pose");
        return { root: [it.x, it.y], hip: J.pelvis.slice(), chest: A.sh.map((v, i) => (v + B.sh[i]) / 2), head: J.head.slice(), feet: [L.ankle.slice(), R.ankle.slice()], toes: [L.toe.slice(), R.toe.slice()], hand: B.hand.slice(),
          hipYaw: yawOf(L.hip, R.hip), chestYaw: yawOf(A.sh, B.sh), headYaw: Math.atan2(J.headFwd[1], J.headFwd[0]), ball: rig.ballInHands(J, it.pose), held: true, kind: it.pose.kind,
          free: !!it.pose.free, dropping: false, raw, face: it.pose.face, helmet: !!it.pose.helmet };
      } };
    },
    done() {},
  };
}
const RENDERERS = [["new", newer], ["standard", older]];
const only = (P, keep = (p) => p === P.s.qb) => new Set(P.all.filter((p) => !keep(p)).map((p) => p.id));
const frameOf = (P, D) => {
  const q = P.s.qb, lead = D.d ? D.d.ctx.lead || 0 : D.lead || 0;
  return { ...D.of(q.id), t: D.play.t, ph: D.play.phase, at: [q.x + q.vx * lead, q.y + q.vy * lead], v: Math.hypot(q.vx, q.vy), way: Math.atan2(q.vy, q.vx) };
};

function live(R, P, until, { hide = only(P), each } = {}) {
  const out = [];
  for (let i = 0; P.s.phase !== "dead" && P.s.t < until; i++) {
    P.tick();
    if (P.s.phase === "dead") break;
    const D = R.draw({ state: P.s, now: 1 + i * DT, cut: i === 0, hide });
    out.push(frameOf(P, D));
    if (each) each(D, P.s);
  }
  R.done();
  return out;
}
function taped(R, P, from, to, { hide = only(P), speed = 1, each, raw = false } = {}) {
  const out = [], ov = M.V.createStateOverlay();
  for (let i = 0, t = from; t <= to; t = from + ++i * DT * speed) {
    const tape = P.at(t);
    const D = R.draw({ state: raw ? P.s : M.V.replayViewState(P.s, tape, ov), tape, replay: true, now: 50 + i * DT, cut: i === 0, hide, playDt: DT * speed });
    D.lead = tape.fraction * DT;
    out.push(frameOf(P, D));
    if (each) each(D, P.s);
  }
  R.done();
  return out;
}
// The largest one-frame change of a joint's velocity about his root.
function pop(F, joints = (f) => [f.hip, f.head, ...f.feet]) {
  let worst = 0;
  const rel = (f) => joints(f).map((p) => [p[0] - f.root[0], p[1] - f.root[1], p[2]]);
  for (let i = 2; i < F.length; i++) {
    const [a, b, c] = [rel(F[i - 2]), rel(F[i - 1]), rel(F[i])];
    c.forEach((p, j) => (worst = Math.max(worst, Math.hypot(...p.map((v, k) => v - 2 * b[j][k] + a[j][k])))));
  }
  return worst;
}
function slide(F) {
  const low = Math.min(...F.flatMap((f) => f.toes.map((t) => t[2]))), v = [];
  for (let i = 1; i < F.length; i++) {
    const j = F[i].toes[0][2] < F[i].toes[1][2] ? 0 : 1, a = F[i - 1].toes[j], b = F[i].toes[j];
    if (a[2] < low + 0.03 && b[2] < low + 0.03) v.push(flat(a, b) / DT);
  }
  return v.length ? mean(v) : 0;
}
const aimOf = (s) => Math.atan2(s.throwInfo.aim.y - s.throwInfo.qb.y, s.throwInfo.aim.x - s.throwInfo.qb.x);
const nearest = (F, t) => F.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a));

function checkRun(F, what) {
  const fast = F.filter((f) => f.v > 5 && f.ph === "live");
  assert.ok(fast.length > 10, `${what}: he runs`);
  assert.ok(fast.every((f) => f.free && !f.dropping), `${what}: out of his drop`);
  assert.ok(Math.max(...fast.map((f) => flat(f.root, f.at))) < 0.05, `${what}: drawn where he is`);
  assert.ok(Math.max(...fast.map((f) => flat(f.hip, f.at))) < 0.25, `${what}: hips over that spot`);
  const hips = mean(fast.map((f) => off(f.hipYaw, f.way)));
  assert.ok(hips < 1.0, `${what}: hips go with him (${hips})`);
  assert.ok(Math.max(...fast.map((f) => flat(f.feet[0], f.feet[1]))) > 0.8, `${what}: a runner's stride`);
}

test("nothing applies before he is steered or while a step only rides the drop", () => {
  const { scrambling, freeSince, freeThrown, freeNotice, freePasser } = M.free;
  const s = { t: 1, phase: "live", ball: { state: "held" }, qb: { x: 10, y: 0, vx: 7, vy: 0 }, ballX: 0 };
  assert.equal(scrambling(s), false);
  assert.equal(freeNotice(s), 0);
  s.free = { since: 0.5 };
  assert.equal(scrambling(s), true);
  assert.equal(freePasser(s), true);
  assert.ok(freeNotice(s) > 0.5);
  assert.equal(scrambling({ ...s, t: 0.4 }), false, "a tape before he broke out");
  assert.equal(freeSince({ since: 0.5, broke: null }), Infinity);
  assert.equal(scrambling({ ...s, free: { since: 0.5, broke: null } }), false);
  assert.equal(scrambling({ ...s, free: { since: 0.5, broke: 1.2 } }), false);
  const ti = { t: 0.9 };
  assert.equal(freeThrown({ free: { since: 0.5, broke: 0.9 } }, ti), false, "the throw itself ended the ride");
  assert.equal(scrambling({ ...s, free: { since: 0.5, broke: 0.9 }, throwInfo: ti }), false);
  assert.equal(freeThrown({ free: { since: 0.5, broke: 0.6 } }, ti), true);
});

test("on a tape the times say when he became a runner", () => {
  const { freeRunner } = M.free;
  const s = { tape: true, t: 1, los: 35, qb: { x: 0, y: 30 }, qbRunner: true, crossedAt: 2 };
  assert.equal(freeRunner(s), false);
  assert.equal(freeRunner({ ...s, t: 2.1 }), true);
  assert.equal(freeRunner({ ...s, crossedAt: undefined }), false);
  assert.equal(freeRunner({ ...s, crossedAt: undefined, tucked: 0.8 }), true);
  const c = { ...s, phase: "live", free: { since: 0.3 }, scramble: { t0: 0.8 } };
  assert.equal(M.cover.covering(c), true, "coverage holds while he can throw");
  assert.equal(M.cover.covering({ ...c, t: 2.1 }), false);
});

test("hips follow a run and stay nearly square for a step", () => {
  const { freeHips, freeOpen } = M.free;
  assert.ok(Math.abs(freeHips(0, UP, 1.5)[0]) < 0.5);
  assert.ok(freeHips(0, UP, 7.2)[0] < -1.1);
  assert.ok(freeHips(Math.PI, UP, 7.2)[0] > 1.1);
  // Straight back he keeps the side he opened to.
  assert.equal(freeOpen(-UP + 0.1, UP, 1)[1], 1);
  assert.equal(freeOpen(-UP - 0.1, UP, -1)[1], -1);
});

test("a throw is shaped by how it sits against the run", () => {
  const { freeThrowShape } = M.free, { freeStyle } = M.anim;
  const flow = freeThrowShape(7, 0, 1.2), across = freeThrowShape(7, 0, 2.3), back = freeThrowShape(0, -6, UP), set = freeThrowShape(0.5, 0, UP);
  assert.ok(flow.flow > 0.8 && flow.across < 0.1);
  assert.ok(across.across > 0.8 && across.flow < 0.2);
  assert.ok(back.back > 0.8);
  assert.equal(set.k, 0);
  assert.ok(freeThrowShape(0, 0, 2.3, { gait: "run", way: "across", speed: 7, vx: 7, vy: 0 }).across > 0.7, "reads the simulation's account");
  assert.ok(freeThrowShape(7, 0, 1.2, { gait: "run", way: "back", speed: 7, vx: 7, vy: 0 }).back > 0.7);
  // The pace the simulation reports lingers after he has stopped.
  const run = { gait: "run", way: "flow", speed: 6, vx: 6, vy: 0 }, qb = { x: 0, y: 0, vx: 6, vy: 0, attrs: { decel: 13 } };
  const tape = (platform, t) => ({ t, qb, free: { broke: 0.5 }, throwInfo: { t: 2, platform, run, qb: { x: 3, y: 0 } } });
  const still = tape("set", 1.4), braking = tape("resetting", 1.4), going = tape("moving", 1.4);
  assert.ok(M.free.freeSure(going.throwInfo) && !M.free.freeSure(still.throwInfo));
  assert.equal(freeThrowShape(...M.free.freeThrowGuess(still, qb, still.throwInfo.qb), UP, run, false).k, 0, "stopped, he throws set");
  assert.ok(Math.hypot(...M.anim.freePath(still, still.throwInfo, still.throwInfo.qb, null)(2).slice(2)) < 0.01);
  const slowed = M.anim.freePath(braking, braking.throwInfo, braking.throwInfo.qb, null)(2)[2];
  assert.ok(slowed > 1 && slowed < 5.5, `braking into the throw (${slowed})`);
  assert.equal(M.anim.freePath(going, going.throwInfo, going.throwInfo.qb, null)(2)[2], 6);
  const S = M.throws.STYLES.drive;
  assert.equal(freeStyle(S, set), S);
  const a = freeStyle(S, flow), b = freeStyle(S, across), c = freeStyle(S, back);
  assert.ok(a.lean > S.lean && b.lean < S.lean && c.lean < b.lean);
  assert.ok(b.turn < a.turn && c.loft >= S.loft);
});

test("his own men step out of his way and he stays put", () => {
  const room = M.free.createFreeRoom();
  const qb = { p: { id: "q", side: "O", pos: "QB", vx: 7, vy: 0 }, x: 0, y: 0, pose: {} };
  const ol = { p: { id: "l", side: "O", pos: "OL" }, x: 3, y: 0.1, pose: {} };
  let least = 9, last = [3, 0.1];
  for (let i = 0; i < 60; i++) {
    const x = (qb.x = i * 7 * DT);
    ol.x = 3; ol.y = 0.1;
    room.update([qb, ol], qb, 1, DT, i === 0, true);
    assert.equal(qb.x, x);
    least = Math.min(least, Math.hypot(ol.x - qb.x, ol.y - qb.y));
    assert.ok(Math.hypot(ol.x - last[0], ol.y - last[1]) < 0.2, "eases aside");
    last = [ol.x, ol.y];
  }
  assert.ok(least > 0.7, `room ${least}`);
});

test("stepped feet stay planted through starts, cuts and stops", () => {
  const S = M.steps.createFreeSteps(), J = { pelvis: [0, 0, 0.95] };
  let x = 0, y = 0, vx = 0, vy = 0, face = UP;
  M.steps.stepFree(S, J, x, y, vx, vy, face, 1, 0, true);
  for (let i = 0; i < 240; i++) {
    const [wx, wy] = i < 80 ? [7.2, 0] : i < 160 ? [-5, 5] : [0, 0];
    const d = Math.hypot(wx - vx, wy - vy), k = d > 0.3 ? 0.3 / d : 1;
    vx += (wx - vx) * k; vy += (wy - vy) * k; x += vx * DT; y += vy * DT;
    if (Math.hypot(vx, vy) > 1) face += Math.max(-0.15, Math.min(0.15, wrap(Math.atan2(vy, vx) - face)));
    const was = S.feet.map((f) => ({ x: f.x, y: f.y, z: f.z, down: !f.sw }));
    M.steps.stepFree(S, J, x, y, vx, vy, face, 1, DT, false);
    S.feet.forEach((f, j) => {
      if (was[j].down && !f.sw) assert.ok(f.x === was[j].x && f.y === was[j].y, "planted");
      assert.ok(Math.hypot(f.x - was[j].x, f.y - was[j].y, f.z - was[j].z) < 0.45, `foot moves smoothly at ${i}`);
      assert.ok(Math.hypot(f.x - x, f.y - y) < 1.1, `foot in reach at ${i}`);
    });
  }
  assert.ok(S.feet.every((f) => !f.sw && Math.hypot(f.x - x, f.y - y) < 0.4), "settled under him");
});

for (const [name, build] of RENDERERS) {
  test(`${name}: an unsteered snap draws as it did without the option`, () => {
    const run = (free) => live(build(), snap({ throwAt: 1.2, free }), 1.5);
    const a = run(false), b = run(true);
    assert.equal(a.length, b.length);
    a.forEach((f, i) => { assert.equal(b[i].free, false); assert.deepEqual(b[i].raw, f.raw); });
  });

  test(`${name}: he runs out of his drop and throws with the flow`, () => {
    const P = snap(RIGHT), F = live(build(), P, 2.4);
    const ti = P.s.throwInfo;
    assert.ok(ti, "threw");
    checkRun(F.filter((f) => f.t < ti.t - 0.2), "live");
    const run = F.filter((f) => f.t > 0.2 && f.t < ti.t - 0.2);
    assert.ok(slide(run.filter((f) => f.v > 3)) < 1.5, `feet hold (${slide(run)})`);
    assert.ok(pop(run) < 0.25, `no pop breaking out (${pop(run)})`);
    const rel = ti.t + M.motion.releaseLag(P.s.ball), o = nearest(F, rel);
    assert.ok(off(o.chestYaw, aimOf(P.s)) < 0.7, `chest to the target (${off(o.chestYaw, aimOf(P.s))})`);
    assert.ok(o.ball[2] > o.chest[2] + 0.1, "released high");
    assert.ok(Math.hypot(...o.ball.map((v, i) => v - o.hand[i])) < 0.35, "from the hand");
    for (const f of F) if (f.t > ti.t - 0.3 && f.t < rel - 0.02) assert.ok(f.held, "held until the release");
  });

  test(`${name}: cuts and stops without a pop`, () => {
    const F = live(build(), snap(CUT), 2.5).filter((f) => f.t > 0.3);
    assert.ok(pop(F) < 0.25, `pop ${pop(F)}`);
    for (let i = 1; i < F.length; i++) assert.ok(off(F[i].hipYaw, F[i - 1].hipYaw) < 0.3, "hips turn at a body's pace");
    assert.ok(Math.max(...F.map((f) => flat(f.root, f.at))) < 0.05);
  });

  test(`${name}: a brief breakout that takes the drop up again`, () => {
    const spec = { moves: [[0.35, 0.3, 1], [0.55, 0, 0]], throwAt: 2.4, calm: true };
    let first = null, back = null;
    const F = live(build(), snap(spec), 1.9, { each(D, s) {
      if (s.free && first === null && s.free.broke !== null) first = s.free.broke;
      if (first !== null && back === null && s.free.broke === null) back = s.t;
    } });
    assert.ok(first !== null && back !== null, "he broke out and took the drop up again");
    const P = snap(spec).finish();
    assert.ok(P.s.free.broke > back + 0.2, "and left it for good later");
    const check = (G, what) => {
      assert.ok(G.filter((f) => f.t < first - 0.02).every((f) => !f.free), `${what}: in his drop before`);
      const on = G.filter((f) => f.t > first + 0.05);
      assert.ok(on.every((f) => f.free && !f.dropping), `${what}: on his own feet from the first breakout`);
      assert.ok(Math.max(...on.map((f) => flat(f.root, f.at))) < 0.05, `${what}: drawn where he is`);
      assert.ok(Math.max(...on.map((f) => flat(f.hip, f.at))) < 0.25, `${what}: hips over that spot`);
      // Over the ground, since the engine may reverse him in a single tick.
      let worst = 0;
      for (let i = 2; i < on.length; i++) for (const j of [0, 1]) worst = Math.max(worst, Math.hypot(...[0, 1, 2].map((k) => on[i].feet[j][k] - 2 * on[i - 1].feet[j][k] + on[i - 2].feet[j][k])));
      assert.ok(worst < 0.25, `${what}: pop ${worst}`);
    };
    check(F, "live");
    check(taped(build(), P, 0.1, 1.9), "tape");
    assert.ok(taped(build(), P, back + 0.1, back + 0.3).every((f) => f.free), "a tape cut into while he catches up");
  });

  test(`${name}: a throw across the body on a tape nobody watched`, () => {
    const P = snap(ACROSS).finish(), ti = P.s.throwInfo;
    const F = taped(build(), P, 0.1, ti.t + 0.5);
    checkRun(F.filter((f) => f.t < ti.t - 0.6), "tape");
    assert.ok(F.filter((f) => f.t < P.s.free.since - 0.02).every((f) => !f.free), "in his drop before he broke out");
    const o = nearest(F, ti.t + M.motion.releaseLag(P.s.ball));
    assert.ok(off(o.chestYaw, aimOf(P.s)) < 0.8, `chest to the target (${off(o.chestYaw, aimOf(P.s))})`);
    assert.ok(pop(F.filter((f) => f.t > 0.2)) < 0.3, `pop ${pop(F)}`);
  });

  test(`${name}: slowed tape and crossing the line`, () => {
    const P = crossing(), at = P.s.crossedAt;
    const F = taped(build(), P, at - 0.8, at + 0.5, { speed: 0.5, raw: true });
    assert.ok(F.filter((f) => f.t < at - 0.05).every((f) => f.kind !== "carry"), "ball up behind the line");
    assert.ok(pop(F) < 0.15, `pop ${pop(F)}`);
    assert.ok(off(F[F.length - 1].hipYaw, F[F.length - 1].way) < 0.7, "runs as a runner past it");
  });
}

test("the field minds only the breakout he keeps to", () => {
  const { scrambling, freeSince, freeLeft, freeRegains, freeNotice } = M.free;
  const s = { t: 1.2, phase: "live", ball: { state: "held" }, ballX: 20, qb: { x: 20, y: 0, vx: 0, vy: -7 }, free: { since: 0.4, firstBroke: 0.4, broke: null } };
  assert.equal(freeSince(s.free), 0.4);
  assert.equal(freeLeft(s.free), Infinity);
  assert.ok(scrambling(s) && freeRegains(s));
  assert.equal(freeNotice(s), 0);
  s.free.broke = 1.5;
  assert.ok(scrambling(s) && freeRegains(s), "a tape keeps the first breakout");
  assert.equal(freeNotice(s), 0);
  assert.equal(scrambling({ ...s, t: 0.3 }), false);
  assert.ok(!freeRegains({ ...s, t: 2.2 }) && freeNotice({ ...s, t: 2.2 }) > 0.5);
});

test("defenders and receivers watch a scrambling quarterback", () => {
  const { freeWatch, freeNotice } = M.free;
  const s = { t: 2, phase: "live", ball: { state: "held" }, ballX: 20, free: { since: 0.5 }, scramble: { t0: 1 }, qb: { id: "q", side: "O", x: 28, y: 30, vx: 7, vy: 0 } };
  const n = freeNotice(s);
  const lb = { id: "d", side: "D", pos: "LB", x: 24, y: 42, vx: 3, vy: 0 };
  const wr = { id: "w", side: "O", pos: "WR", x: 35, y: 45, vx: 1, vy: 0, route: {} };
  assert.ok(freeWatch(s, lb, UP, n).w > 0.8);
  assert.ok(freeWatch(s, wr, UP, n).w > 0.8);
  assert.equal(freeWatch(s, { ...wr, pos: "OL" }, UP, n), null);
  assert.equal(freeWatch(s, lb, UP, 0), null);
  const mind = M.anim.createFreeMind();
  let turn = 0;
  for (let i = 0; i < 60; i++) { const t = M.anim.freeMind(mind, s, lb, 0, DT, false); assert.ok(Math.abs(t - turn) < 0.13); turn = t; }
  assert.ok(turn < -0.8);
  assert.ok(M.anim.freeChase(s, 6, 5) > 0.8 && M.anim.freeChase(s, 20, 5) === 0);

  // The same snap drawn with and without the notice.
  const look = (R, hideFree) => {
    const P = snap({ moves: [[0.3, 1, 0]] }), errs = [];
    const keep = (p) => p === P.s.qb || p.pos === "LB" || p.pos === "WR" || p.pos === "S";
    const draw = R.draw;
    if (hideFree) R.draw = (f) => { const was = f.state.free; f.state.free = undefined; try { return draw(f); } finally { f.state.free = was; } };
    live(R, P, 2.2, { hide: only(P, keep), each(D, st) {
      if (st.t < 1.5 || Math.round(st.t * 60) % 6) return;
      for (const p of P.all) if (p !== st.qb && keep(p)) errs.push(off(D.of(p.id).headYaw, Math.atan2(st.qb.y - p.y, st.qb.x - p.x)));
    } });
    return mean(errs);
  };
  for (const [name, build] of RENDERERS) {
    const a = look(build(), true), b = look(build(), false);
    assert.ok(b < a - 0.2, `${name}: heads turn to him (${a} -> ${b})`);
  }
});

test("seen from inside his helmet the scramble draws cleanly", () => {
  const core = make(), P = snap(RIGHT), hide = only(P);
  for (let i = 0; P.s.t < 2.2; i++) {
    P.tick();
    const d = core.update({ state: P.s, theme: M.theme, now: 1 + i * DT, cut: i === 0, hide, eyes: P.s.qb.id });
    const m = d.men.find((x) => x.id === P.s.qb.id);
    if (m) assert.ok(m.fk.gp.every(Number.isFinite));
  }
  assert.deepEqual(core.layerErrors, []);
});

test("standard: from inside his helmet the ball stays in front of the view", () => {
  const { freeHelmet } = M.free;
  const s = { t: 1, phase: "live", ball: { state: "held" }, qb: { x: 10, y: 0, vx: 7, vy: 0, facing: UP - 0.9 }, qbEyes: { angle: UP } };
  assert.equal(freeHelmet(s, s.qb, UP), null, "unsteered");
  s.free = { since: 0.5 };
  assert.equal(freeHelmet(s, s.qb, 1.2), 1.2);
  assert.equal(freeHelmet(s, s.qb), UP, "without a camera, where his eyes are");
  assert.equal(freeHelmet({ ...s, throwQueue: { id: "x" }, qbEyes: { angle: 2 } }, s.qb, UP), 2, "a throw turns him with his eyes to his man");
  const H = { t: 1, near: true };
  const gone = { ...s, t: 1.05, phase: "air", ball: { state: "air" }, throwInfo: { t: 1, aim: { x: 10, y: 20 }, qb: { x: 10, y: 0 } } };
  assert.equal(M.free.freeHelmetAfter(gone, s.qb, H), UP, "through the release he keeps turning to the throw");
  assert.equal(M.free.freeHelmetAfter(gone, { ...s.qb, facing: UP }, H), null);
  assert.equal(M.free.freeHelmetAfter(gone, s.qb, null), null);
  assert.ok(M.free.freeHelmetTurn(H, 1, DT, true) < 0.25, "and does not snap there");
  assert.equal(freeHelmet({ ...s, qbRunner: true }, s.qb, UP), null);

  const R = older(), P = snap(RIGHT), hide = only(P), eyes = P.s.qb.id;
  let seen = 0, last = null;
  const check = (o, yaw) => {
    assert.ok(o.helmet);
    assert.ok(off(o.face, yaw) < 0.13, `body with the view (${off(o.face, yaw)})`);
    assert.ok(off(Math.atan2(o.ball[1] - o.head[1], o.ball[0] - o.head[0]), yaw) < 0.3, "ball ahead of the view");
    seen++;
  };
  for (let i = 0; P.s.t < 2.2 && P.s.phase !== "dead"; i++) {
    P.tick();
    const yaw = UP - 0.5 * Math.min(1, Math.max(0, P.s.t - 0.8) * 2);
    const o = R.draw({ state: P.s, now: 1 + i * DT, cut: i === 0, hide, eyes, eyesYaw: yaw }).of(eyes);
    const since = P.s.free ? M.free.freeSince(P.s.free) : Infinity;
    if (P.s.t < since) assert.equal(o.helmet, false);
    else if (P.s.t > since + 0.4 && !P.s.throwQueue && !P.s.throwInfo) check(o, yaw);
    if (last !== null) assert.ok(off(o.face, last) < 0.25, "turns at a body's pace");
    last = o.face;
  }
  assert.ok(seen > 20);
  P.finish();
  const T = older(), ov = M.V.createStateOverlay();
  seen = 0;
  for (let i = 0; i < 40; i++) {
    const tape = P.at(1.0 + i * DT);
    check(T.draw({ state: M.V.replayViewState(P.s, tape, ov), tape, replay: true, now: 50 + i * DT, cut: i === 0, hide, eyes, eyesYaw: UP + 0.3 }).of(eyes), UP + 0.3);
  }
});

// `clear`: yards kept from the camera. `goes`: how far the man he blocks
// moves with him. The guard is tried `near` him and draws him `drawn` off.
async function offLens(P, { clear, goes, near, drawn }) {
  const s = P.s, core = make({ contact: (await M.bundled.loadContact())() });
  let d;
  for (let i = 0; s.t < 1.3; i++) { P.tick(); d = core.update({ state: s, theme: M.theme, now: 1 + i * DT, cut: i === 0 }); }
  assert.ok(M.free.scrambling(s));
  const man = d.men.find((m) => m.it.p.side === "O" && m.owned > 0 && m.took && m.took.kind === "block" && m.took.partner != null);
  assert.ok(man, "a blocker in contact");
  const mate = d.men.find((m) => m.id === man.took.partner);
  const chest = (m) => M.sk.toWorld(m.frame, M.sk.P(m.fk, 4)), C = chest(man);
  // The camera runs straight through his chest.
  const run = (state, { cutAt = -1, endAt = 1e9 } = {}) => {
    const clear = M.clear.createFreeClear(), out = [];
    const st = Object.create(state);
    st.qb = { ...s.qb, vx: 6, vy: 0 };
    for (let i = 0; i < 90; i++) {
      const eye = [C[0] - 4 + i * 0.1, C[1] - 0.05, 1.8];
      if (i === endAt) st.phase = "air";
      const got = clear([man, mate], s.qb.id, eye, i === cutAt, { state: st, frame: {}, dt: DT, scale: 1 });
      const o = (got && got.get(man.id)) || [0, 0], q = (got && got.get(mate.id)) || [0, 0];
      out.push({ o: o.slice(), q: q.slice(), gap: flat([C[0] + o[0], C[1] + o[1]], eye) });
    }
    return out;
  };
  const F = run(s);
  assert.ok(Math.min(...F.map((f) => f.gap)) > clear, `clear of the camera (${Math.min(...F.map((f) => f.gap))})`);
  assert.ok(Math.max(...F.map((f) => Math.hypot(...f.q))) > goes, "the man he blocks goes with him");
  for (const G of [F, run(s, { endAt: 40 })]) for (let i = 2; i < G.length; i++) {
    const jolt = Math.hypot(...[0, 1].map((k) => G[i].o[k] - 2 * G[i - 1].o[k] + G[i - 2].o[k]));
    assert.ok(jolt < 0.03, `no pop (${jolt})`);
  }
  assert.ok(run(s, { cutAt: 40 })[40].gap > clear, "a cut lands clear");
  const still = Object.create(s); still.free = undefined;
  assert.ok(run(still).every((f) => !f.o[0] && !f.o[1]), "unsteered, nobody moves");
  // The guard draws him there.
  const eye = [C[0], C[1] - near, 1.8];
  M.guard.createDrawnGuard()([man, mate], s.qb.id, 0, eye, true, { state: s, frame: {}, dt: DT, scale: 1 });
  assert.ok(flat(chest(man), eye) > drawn, `drawn clear (${flat(chest(man), eye)})`);
  return { F, helmet: flat(M.sk.toWorld(man.frame, M.sk.at(man.fk, 6, man.sk.head.mid)), eye) };
}

test("new: bodies in contact are eased off the helmet camera of a scrambling quarterback", async () => {
  const { SOLID } = M.solid, was = SOLID.on;
  let P;
  SOLID.on = false;
  try { P = snap(RIGHT); } finally { SOLID.on = was; }
  await offLens(P, { clear: 0.7, goes: 0.3, near: 0.5, drawn: 0.8 });
});

test("new: with solid bodies they are eased just far enough off the helmet camera", async () => {
  const P = snap(RIGHT);
  assert.equal(P.s.solid, 1);
  const { F, helmet } = await offLens(P, { clear: 0.25, goes: 0.1, near: 0.2, drawn: 0.28 });
  const most = Math.max(...F.map((f) => Math.hypot(...f.o)));
  assert.ok(most <= 0.36, `no further than the lens needs (${most})`);
  assert.ok(helmet > 0.3, `the camera stays out of his helmet (${helmet})`);
});

test("standard: a pass that dies mid-throw is followed through", () => {
  for (const rolls of [true, false]) {
    const R = older(), P = snap(ACROSS), s = P.s, hide = only(P), F = [];
    let i = 0, film = null;
    const draw = () => F.push(frameOf(P, R.draw({ state: s, now: 1 + i * DT, cut: i++ === 0, hide })));
    while (!(s.phase === "air" && s.t - s.throwInfo.t > 0.15) && s.phase !== "dead") { P.tick(); draw(); }
    assert.equal(s.phase, "air");
    s.phase = "dead"; s.ball.state = "dead"; s.result = { kind: "incomplete", yards: 0, t: s.t };
    if (rolls) film = M.tail.createIncompleteTail(s);
    const at = F.length;
    for (let n = 0; n < 45; n++) { if (film) film.step(); draw(); }
    assert.ok(F[at].free && F[at].kind === "throw", "still in his own throw");
    assert.ok(!F[F.length - 1].free, "and handed back after it");
    for (let n = at; n < F.length; n++) {
      const a = F[n - 1], b = F[n];
      assert.ok(off(a.hipYaw, b.hipYaw) < 0.3, `hips turn smoothly (${off(a.hipYaw, b.hipYaw)})`);
      assert.ok(Math.hypot(...b.hip.map((v, k) => v - a.hip[k] - (k < 2 ? b.root[k] - a.root[k] : 0))) < 0.08, "pelvis stays with him");
    }
  }
});

test("standard: from inside his helmet the ball keeps its height through a breakout", () => {
  const { levelFree } = M.steps, bend = (a, b, m) => [m, b];
  const body = (z) => ({ k: 1, pelvis: [0, 0, z], chest: [0, 0, z + 0.5], neck: [0, 0, z + 0.6], head: [0, 0, z + 0.7], arms: [{ sh: [0, 0, z + 0.5], elbow: [0, 0, z + 0.3], hand: [0, 0, z + 0.5] }], legs: [{ hip: [0, 0, z], knee: [0, 0, 0.5], ankle: [0, 0, 0.1], toe: [0, 0, 0.05] }] });
  let H = null, last = 0.95;
  for (let i = 0; i < 60; i++) {
    const J = body(0.95 + 0.1 * Math.sin(i));
    H = levelFree(H, J, true, 0.97, 0.95, DT, bend);
    assert.ok(Math.abs(J.pelvis[2] - last) < 0.006, "held level");
    assert.ok(Math.abs(J.arms[0].hand[2] - J.pelvis[2] - 0.5) < 1e-9, "hands go with him");
    last = J.pelvis[2];
  }
  for (let i = 0; i < 60; i++) {
    const J = body(0.9);
    H = levelFree(H, J, false, 0.97, null, DT, bend);
    if (i) assert.ok(Math.abs(J.pelvis[2] - last) < 0.02, "let go gently");
    last = J.pelvis[2];
  }
  assert.equal(H, null);
  assert.equal(levelFree(null, body(0.9), false, 0.97, null, DT, bend), null);

  for (const way of [1, -1]) {
    const R = older(), P = snap({ moves: [[0.3, way, 0]], call: { formation: "ucDoubles", concept: "daggerStick", kill: "insideZone" } }), s = P.s, hide = only(P), eyes = s.qb.id;
    const z = [];
    for (let i = 0; s.t < 1.6 && s.phase === "live"; i++) {
      P.tick();
      const o = R.draw({ state: s, now: 1 + i * DT, cut: i === 0, hide, eyes, eyesYaw: UP }).of(eyes);
      if (o.helmet && o.kind === "pocket") z.push(o.hip[2]);
    }
    assert.ok(z.length > 30, `broke out (${z.length})`);
    for (let i = 1; i < z.length; i++) assert.ok(Math.abs(z[i] - z[i - 1]) < 0.008, `steady (${z[i] - z[i - 1]})`);
  }
});
