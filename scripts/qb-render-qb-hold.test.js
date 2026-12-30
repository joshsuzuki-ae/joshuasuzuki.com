"use strict";

// The quarterback's hold on the ball seen from his own eyes
// (qb/gfx/anim/layers/eyes/hold.js, poses.js, motion.js, gait.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };

const DT = 1 / 60, DEG = 180 / Math.PI, E = "gfx/anim/layers/eyes/";
let M, v, sk, fit, size, rigs, builds, clips, theme, day;

test.before(async () => {
  const files = { hold: E + "hold.js", poses: E + "poses.js", mo: E + "motion.js", rig: E + "rig.js", view: E + "view.js", gait: E + "gait.js",
    v: "gfx/anim/vec.js", sk: "gfx/anim/skeleton.js", gltf: "gfx/anim/gltf.js", H: "gfx/players/hands.js", pack: "gfx/players/pack.js",
    shake: "fp/js/camera/shake-model.js", core: "gfx/anim/core.js", cap: "js/gameday/captured.js", themes: "js/render/teams.js", lib: "gfx/anim/locomotion/library.js",
    motion: "js/gameday/motion.js", engine: "js/sim/engine.js", plays: "../scripts/gfx-preview/plays.js", ball: "gfx/anim/ball.js", handling: "gfx/football/handling.js" };
  M = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([k, f]) => [k, await load(f)])));
  v = M.v;
  const model = await M.gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false);
  sk = M.sk.createSkeleton(M.sk.restFrom(model.bones), M.sk.measure(model));
  fit = M.rig.fitOf(sk);
  size = 0.18 * M.poses.BIGGER;
  rigs = Object.entries((await M.pack.readPack(bytes("gfx/players/assets/players.bin"))).head.grips).map(([n, G]) => [n, M.H.handRig(G)]);
  builds = M.core.describeBuilds({ receiver: model }, M.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin")));
  theme = M.themes.resolveTheme({ playbook: "reid", seedKey: "eyes", kickoff: "day", weather: { kind: "clear" } });
  clips = M.cap.parseClips(bytes("js/gameday/assets/mocap.bin"));
  day = JSON.parse(fs.readFileSync(path.join(__dirname, `fixtures/first-snaps/${M.plays.PLAYS[0].date}.json`), "utf8"));
});

const SET = { t: 2.5, snap: 0.3, under: false, set: 1.3, seed: 0, stride: 0, gait: 0, sway: [0, 0, 0], tuck: 0, guard: 0, cock: 0, lob: 0, rise: 1, ride: 0, side: 1, lean: 0, feed: 0, gather: 0, push: 0, aim: 0, broke: -1, go: [0, 0], fake: 0 };
function frame(aspect = 16 / 9, firm = 0) {
  const V = Object.assign(M.view.createView(), { aspect, seen: true });
  M.view.followView(V, 0, true, firm);
  return M.mo.frameFor(M.mo.createFrame(), V, fit, size);
}
const carry = (K, more = {}) => M.mo.carry(K, { ...SET, ...more }, M.rig.newLayout());
const turn = (a, b) => 2 * Math.acos(Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]))) * DEG;
const offUpright = (n) => Math.acos(Math.min(1, Math.abs(n[1]))) * DEG;
// A view-space point in the picture, -1..1 each way.
function see(K, p, aspect = 16 / 9) {
  const c = Math.cos(M.view.REST_PITCH), s = Math.sin(M.view.REST_PITCH);
  const z = p[2] * c + p[1] * s, u = p[1] * c - p[2] * s;
  return [-p[0] / z / K.tv / aspect, u / z / K.tv];
}
// Rough share of the ball's height inside the picture, a little under
// what the game's own camera shows.
function shown(K, lay) {
  const e = M.rig.extent(lay.nose, K.up, K.size);
  const top = see(K, v.mad(lay.c, K.up, e))[1], low = see(K, v.mad(lay.c, K.up, -e))[1];
  return Math.max(0, Math.min(1, (top + 1) / (top - low)));
}
const hand = (K, lay, i) => M.rig.handOf(fit, lay, i, K.size, {});
const palmOf = (K, lay, i) => { const h = hand(K, lay, i); return v.mad(h.wrist, h.fwd, fit.palm); };

// Where each fingertip of a grip lies on the ball: along it in ball
// lengths and degrees round from the laces.
function tips(g, rig, kind = "hand") {
  const L = size * 91.44, th = M.hold.thumbOf(g.i, g.fwd, g.palm), ax = [th, g.fwd, g.palm];
  const toH = (p) => ax.map((a) => v.dot(p, a));
  const c = toH(v.mul(v.mad(g.off, g.on, L), -1)), n = toH([0, 1, 0]);
  const h = M.H.createHand(rig, g.i, kind);
  M.H.stepHand(h, [0.3, 0], { c, n, L, hold: 1, eyes: true, fit: g.fit }, 1 / 30, true);
  M.H.writeHand(h, new Float32Array(M.H.FINGER_TEXELS * 4), 0);
  const cc = v.add(c, h.off);
  M.H.placeBall(cc, n, L);
  const J = (f, k) => [h.J[f * 12 + k * 3], h.J[f * 12 + k * 3 + 1], h.J[f * 12 + k * 3 + 2]];
  return [0, 1, 2, 3, 4].map((f) => {
    const d = v.sub(J(f, 3), cc), q = v.add(v.add(v.mul(th, d[0]), v.mul(g.fwd, d[1])), v.mul(g.palm, d[2]));
    return { along: q[1] / L, round: Math.atan2(-q[2], q[0]) * DEG, gap: M.H.ballGap(...v.mix(J(f, 2), J(f, 3), 0.6)) - h.S.rad[f * 3 + 2], on: h.on };
  });
}

test("carried upright with the tail on top and the laces turned away", () => {
  const K = frame(), lay = carry(K);
  assert.ok(lay.nose[1] < 0, "the nose points down");
  assert.ok(offUpright(lay.nose) < 30, `${offUpright(lay.nose)} off upright`);
  assert.ok(v.dot(lay.lace, v.norm(v.mul(lay.c, -1))) < -0.3, "laces face away from the eyes");
  assert.ok(see(K, lay.c)[0] > 0.1, "right of the middle");
  // Both thumbs lie on the side toward the body.
  for (const i of [0, 1]) {
    const h = hand(K, lay, i), th = M.hold.thumbOf(i, h.fwd, h.palm);
    assert.ok(th[2] < -0.2, `thumb ${i} toward ${th}`);
  }
  assert.ok(palmOf(K, lay, 1)[1] > palmOf(K, lay, 0)[1] + 0.1 * size, "the throwing hand is the higher");
});

test("the throwing fingers wrap across the ball onto the laces", () => {
  const [, rig] = rigs[0];
  for (const kind of Object.keys(rig.surf)) {
    const [t, i, m, r, p] = tips(M.poses.GRIP, rig, kind);
    assert.ok(i.along < m.along && m.along < r.along && r.along < p.along, "forefinger nearest the tail");
    assert.ok(i.along < -0.3 && p.along < 0.1, "on the back half");
    assert.ok(Math.abs(r.round) < 15 && Math.abs(m.round) < 30 && Math.abs(p.round) < 30, `tips at ${[m, r, p].map((x) => x.round.toFixed(0))}`);
    assert.ok(Math.abs(t.round) > 150, "thumb opposite the laces");
    const left = tips(M.poses.CARRY.l, rig, kind);
    assert.ok(left[2].along > m.along + 0.03 && M.poses.CARRY.l.on[1] > M.poses.GRIP.on[1] + 0.12, "the other hand is lower");
    for (const x of left.slice(1)) assert.ok(x.round < -15, "and short of the laces");
  }
  // The fingers run across the ball, not along it.
  assert.ok(Math.abs(M.poses.GRIP.fwd[1]) < 0.45);
});

test("fingers lie on the ball without sinking in", () => {
  const P = M.poses;
  for (const [name, rig] of rigs) for (const kind of Object.keys(rig.surf)) for (const g of [P.GRIP, P.CARRY.l, P.LET_GO, P.LET_HIGH, P.TUCK.r, P.CATCH.r, P.CATCH.l]) {
    for (const x of tips(g, rig, kind)) {
      assert.ok(x.on > 0.9, `${name} ${kind} holds`);
      assert.ok(x.gap > -0.8 && x.gap < 1.5, `${name} ${kind}: ${x.gap}`);
    }
  }
});

test("one grip from the carry through the windup to the release", () => {
  const K = frame(16 / 9, 1), P = M.poses;
  for (const lob of [0, 0.5, 1]) {
    for (let c = 0; c <= 1; c += 0.1) assert.ok(turn(carry(K, { cock: c, lob }).hands[1].g.q, P.GRIP.q) < 0.1);
    assert.equal(carry(K, { cock: 0.45, lob }).hands[0].on, 1, "both hands load");
    const from = carry(K, { cock: 1, lob }), T = M.mo.throwOf(lob), lay = M.rig.newLayout();
    let was = null;
    for (let s = 0; s < 0.1; s += 0.005) {
      M.mo.throwing(K, T, from, 1, s, 0.1, null, lay);
      const q = M.hold.ballQ(lay.nose, lay.lace);
      if (was) assert.ok(turn(q, was) < 15, "the ball turns evenly");
      was = q;
      const slip = turn(lay.hands[1].g.q, P.GRIP.q);
      assert.ok(slip < (s < 0.035 ? 0.1 : 35), `${slip} degrees at ${s}`);
    }
    const h = hand(K, lay, 1);
    assert.ok(v.dot(lay.nose, v.norm(T.let.nose)) > 0.8, "the nose leads");
    assert.ok(h.palm[0] > 0.8 && h.palm[1] > 0, "hand outside and under");
    M.mo.throwing(K, T, from, 1, 0.1 + T.after[1][0], 0.1, null, lay);
    const a = lay.hands[1], th = v.norm(M.hold.thumbOf(1, v.norm(a.fwd), v.norm(v.perp(a.palm, v.norm(a.fwd)))));
    assert.ok(a.fwd[1] < -0.2 && th[1] < -0.25, `after, the thumb turns down: ${th}`);
  }
});

test("the ball stays in view set, dropping, scrambling and tucked", () => {
  const K = frame();
  const set = shown(K, carry(K));
  assert.ok(set > 0.55 && set < 0.85, `set ${set}`);
  for (let t = 0.8; t < 1.6; t += 0.02) { const d = shown(K, carry(K, { t, gait: 0.8, stride: t * 11 })); assert.ok(d > 0.48, `drop at ${t}: ${d}`); }
  for (let k = 0; k < 6.3; k += 0.3) {
    assert.ok(shown(K, carry(K, { tuck: 1, gait: 1.3, stride: k })) > 0.5, "tucked");
    assert.ok(shown(K, carry(K, { guard: 1, gait: 1.3, stride: k, go: [1, 0] })) > 0.6, "scrambling");
  }
  for (const aspect of [1.6, 4 / 3, 0.46]) {
    const A = frame(aspect), p = see(A, carry(A).c, aspect);
    assert.ok(Math.abs(p[0]) < 0.6 && p[1] > -1.05, `${aspect}: ${p}`);
  }
});

test("scrambling carries the ball upright toward the run", () => {
  const K = frame(), at = (go) => carry(K, { guard: 0.7, go });
  const mid = see(K, at([0, 1]).c)[0], right = at([1, 0]), left = at([-1, 0]);
  assert.ok(see(K, right.c)[0] > mid + 0.06);
  assert.ok(see(K, left.c)[0] < mid - 0.06 && see(K, left.c)[0] > 0);
  for (const lay of [right, left, at([0, 1]), at([0, -1])]) {
    assert.ok(offUpright(lay.nose) < 30 && lay.nose[1] < 0);
    assert.ok(lay.hands[0].on === 1 && turn(lay.hands[1].g.q, M.poses.GRIP.q) < 0.1);
  }
});

test("hands and ball move as one with the steps", () => {
  const K = frame(), apart = (lay) => v.dist(hand(K, lay, 0).wrist, hand(K, lay, 1).wrist);
  const still = apart(carry(K));
  for (let k = 0; k < 6.3; k += 0.4) assert.ok(Math.abs(apart(carry(K, { gait: 1, stride: k, sway: [0.05, -0.02, 0.03] })) - still) < 1e-6);
});

test("the shotgun catch shows fingers up and thumbs together; under center it comes up held", () => {
  const K = frame(16 / 9, 1), wait = carry(K, { t: 0.2 });
  const [l, r] = [0, 1].map((i) => hand(K, wait, i));
  assert.ok(l.fwd[1] > 0.6 && r.fwd[1] > 0.6);
  assert.ok(M.hold.thumbOf(1, r.fwd, r.palm)[0] > 0.5 && M.hold.thumbOf(0, l.fwd, l.palm)[0] < -0.5, "thumbs inward");
  assert.ok(turn(carry(K, { t: 0.3 + 0.46 }).hands[1].g.q, M.poses.GRIP.q) < 0.1, "gathered");
  const under = (t, fake = 0) => carry(K, { t, snap: 0.14, under: true, set: 2, fake });
  for (const t of [0.2, 0.6, 0.9]) {
    const lay = under(t);
    assert.ok(turn(lay.hands[1].g.q, M.poses.GRIP.q) < 0.1 && lay.nose[1] < -0.6);
  }
  assert.ok(under(0.4).c[1] < under(1.3).c[1] - 0.02 && under(0.6).c[0] > under(1.3).c[0] + 0.05, "up from low and nearer the middle");
  assert.ok(turn(M.hold.ballQ(under(1.0, 1).nose, under(1.0, 1).lace), M.poses.UNDER.B) < 0.1, "after a fake");
});

test("blends into the mesh, the shovel and the tuck turn the ball evenly", () => {
  const K = frame();
  const sweeps = [(u) => ({ ride: u, side: 1 }), (u) => ({ ride: u, side: -1 }), (u) => ({ ride: 1, side: 1 - 2 * u }), (u) => ({ gather: u }), (u) => ({ tuck: u }), (u) => ({ t: 0.3 + 0.6 * u })];
  for (const f of sweeps) {
    let was = null;
    for (let u = 0; u <= 1; u += 0.02) {
      const lay = carry(K, f(u)), q = M.hold.ballQ(lay.nose, lay.lace);
      if (was) assert.ok(turn(q, was) < 8);
      was = q;
    }
  }
  const tucked = tips(M.poses.TUCK.r, rigs[0][1]);
  assert.ok(tucked[2].along < -0.4, "fingers over the top tip");
});

test("the stride keeps step with the camera's", () => {
  const s = { formation: "gunDoubles", concept: "drive", los: 30, ballX: 26, down: 1, togo: 10, phase: "live", t: 0, qb: { vx: 0, vy: 0 }, ball: { state: "held" } };
  const g = M.gait.createGait(), m = M.shake.createModel(), out = {};
  m.reset(M.gait.seedOf(s));
  M.gait.stepGait(g, s, Math.PI / 2, 0, true);
  const i = { dt: DT, real: DT, scale: 1, t: 0, phase: "run", since: 1, canThrow: false, speed: 0, ahead: 0, right: 0, push: 0, pushRight: 0, effort: 0, turn: 0, tip: 0, byHand: true, pressure: 0, pressureFrom: 0, near: 99, nearFrom: 0, drop: 1, eye: 1.8, fov: 66, aspect: 16 / 9, holding: false, events: [], s: null };
  const a = [], b = [];
  for (let n = 0; n < 300; n++) {
    const sp = Math.min(8, n * 0.2);
    s.qb.vy = sp; s.t += DT; i.t = s.t; i.speed = i.ahead = sp; i.effort = sp / 8;
    m.step(i, out); M.gait.stepGait(g, s, Math.PI / 2, DT, false);
    if (n > 90) { a.push(Math.sin(2 * g.stride)); b.push(out.up); }
  }
  assert.ok(Math.abs(g.rate - (2.5 + 0.24 * 8)) < 0.01);
  const mean = b.reduce((x, y) => x + y, 0) / b.length, c = b.map((y) => y - mean);
  const corr = a.reduce((x, y, k) => x + y * c[k], 0) / Math.sqrt(a.reduce((x, y) => x + y * y, 0) * c.reduce((x, y) => x + y * y, 0));
  // The ball rises as the head dips, riding with the world.
  assert.ok(corr < -0.7, `correlation ${corr}`);
  s.qb.vy = 0;
  for (let n = 0; n < 90; n++) M.gait.stepGait(g, s, Math.PI / 2, DT, false);
  assert.ok(g.load < 0.01, "still when set");
});

test("in play the drawn ball keeps to the grip through the swing", () => {
  const play = M.plays.createPlay(day, { ...M.plays.PLAYS[0], pre: 0.05 }), s = play.state;
  const core = M.core.createCore({ clips, theme, builds, layers: ["eyes"] }), motion = M.ball.createBallMotion({ eyesBall: core.eyesBall });
  const hide = new Set([...s.offense, ...s.defense].filter((p) => p !== s.qb).map((p) => p.id));
  let eye = [s.qb.x, s.qb.y, 1.8], now = 1, first = true;
  const fwd = [0, Math.cos(-0.07), Math.sin(-0.07)], half = Math.tan(33 / DEG);
  const draw = (extra = {}) => {
    if (!extra.still) { play.tick(); now += DT; }
    core.look({ x: eye[0], y: eye[1], z: eye[2], fwd, fov: 66, aspect: 16 / 9 });
    const f = { state: s, theme, now, lead: 0, cut: first, eyes: s.qb.id, hide, ...extra };
    first = false;
    const d = core.update(f), info = d.info.get(s.qb.id);
    eye = info.eye.slice();
    return { info, man: d.men.find((m) => m.id === s.qb.id), ball: motion.step(f, d, { at: eye, ...M.handling.viewFrame(fwd), half, perYard: 720 / (2 * half), pxH: 720 }) };
  };
  let r;
  for (let n = 0; n < 600 && (s.phase === "presnap" || s.t < 1.8); n++) r = draw();
  const plain = 0.31 * 0.6 * core.eyesBall;
  assert.ok(Math.abs(r.info.ballSize / plain - M.poses.BIGGER) < 0.02, `${r.info.ballSize} against ${plain}`);
  assert.ok(r.man.hold.w === 1 && r.info.ballPose.nose[2] < -0.8);
  const held = r.info.ballSize;
  r = draw({ still: true }); assert.equal(r.info.ballSize, held, "a held frame keeps its size");
  const axis = (a, b) => Math.abs(v.dot(v.norm(a), v.norm(b)));
  assert.ok(axis(r.ball.pose.nose, r.info.ballPose.nose) > 0.99);
  for (let k = 0; k < 10; k++) r = draw({ windup: { id: play.plan.id, lob: false } });
  assert.ok(M.engine.command(s, { type: "throw", id: play.plan.id, throwType: "touch" }));
  let wound = 0, was = r.ball.pose.nose;
  for (let n = 0; n < 200 && (s.phase === "live" || (s.phase === "air" && s.t < s.ball.releaseT + 0.3)); n++) {
    r = draw();
    assert.ok(axis(was, r.ball.pose.nose) > Math.cos(50 / DEG), "no jump in the drawn ball");
    was = r.ball.pose.nose;
    if (s.phase === "air" && s.t - s.ball.releaseT < M.motion.releaseLag(s.ball) - 1e-6) {
      wound++;
      assert.ok(axis(r.ball.pose.nose, r.info.ballPose.nose) > 0.99, "follows the hand");
      assert.ok(axis(r.ball.pose.lace, r.info.ballPose.lace) > 0.99);
    }
  }
  assert.ok(wound > 2);
  assert.deepEqual(core.layerErrors.map((e) => String(e.err && e.err.stack)), []);
  // Seen from outside, nothing is laid out or enlarged.
  const other = M.core.createCore({ clips, theme, builds, layers: ["eyes"] }), p2 = M.plays.createPlay(day, { ...M.plays.PLAYS[0], pre: 0.05 });
  for (let n = 0; n < 600 && (p2.state.phase === "presnap" || p2.state.t < 1); n++) p2.tick();
  const d = other.update({ state: p2.state, theme, now: 1, cut: true, hide });
  assert.ok(!d.men.find((m) => m.id === p2.state.qb.id).hold);
  assert.ok(Math.abs(d.info.get(p2.state.qb.id).ballSize - 0.31 * 0.72) < 0.005);
});
