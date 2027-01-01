"use strict";

// The first-person game (qb/fp): what is first person's own. The camera, the
// inputs at the line and in the pocket, the slow-motion choice, the quality
// scaler and the page. The football it plays is the shared engine's, tested
// in qb-sim.test.js; the picture is the shared Gameday world's.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..");
const load = (file) => import(pathToFileURL(path.join(ROOT, "qb", file)).href);
const fp = (file) => load(`fp/js/${file}`);
// The result HUD is spread over several files; read together, in this order.
const RESULT_FILES = { "result.js": ["result.js", "result-transport.js", "result-tape-view.js"], "result-model.js": ["result-words.js", "result-model.js", "result-breakdown-model.js"] };
const resultSrc = (file) => (RESULT_FILES[file] || [file]).map((f) => fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "hud", f), "utf8")).join("\n");
const sim = (file) => load(`js/sim/${file}`);

const OPTIONS = { protectionCalls: true, scramble: true, fullCall: true, freeScramble: true, screenRules: true };

async function daily(snapOptions = OPTIONS) {
  const [{ createGame, startSnap, nextScenario }, { KNOBS }] = await Promise.all([sim("game.js"), sim("knobs.js")]);
  const game = createGame("daily", KNOBS, { dateKey: "2026-12-10", playbook: "mccarthy", snapOptions });
  return { game, state: startSnap(game, nextScenario(game)) };
}

async function snapIt(state) {
  const { command, step } = await sim("engine.js");
  command(state, { type: "set" });
  for (let i = 0; i < 900 && state.phase === "presnap"; i++) {
    command(state, { type: "hut" });
    step(state);
  }
  assert.equal(state.phase, "live");
  return { command, step };
}

test("the camera sits at his eyes and looks where the engine's eyes go", async () => {
  const v = await fp("view.js");
  const { state } = await daily();
  const view = v.createView();
  const ctx = { eye: [state.qb.x, state.qb.y, 1.71], qbX: 0, qbY: 0, look: { yaw: 0.4, pitch: 0 }, mouseLook: false, ball: [0, 0, 0], deadFor: 0, calm: true };
  v.updateView(view, state, ctx, 1 / 60);
  assert.deepEqual([view.x, view.y, view.z], [state.qb.x, state.qb.y, 1.71], "a new snap cuts to the eye point the world gave");
  assert.ok(Math.abs(view.yaw - (Math.PI / 2 + 0.4)) < 1e-9, "before the snap the player turns his head");
  ctx.eye = null;
  ctx.qbX = 20;
  ctx.qbY = 30;
  view.snapped = true;
  v.updateView(view, state, ctx, 1 / 60);
  assert.ok(view.x === 20 && view.y === 30 && view.z > 1.6, "before the world has drawn him, a standing man's eye height");

  const { step } = await snapIt(state);
  for (let i = 0; i < 50 || state.qbEyes.stare < 0.2; i++) {
    assert.ok(i < 400, "his eyes settle");
    step(state);
    ctx.eye = [state.qb.x, state.qb.y, 1.8];
    v.updateView(view, state, ctx, 1 / 60);
  }
  assert.ok(Math.abs(v.angleDiff(view.yaw, state.qbEyes.angle)) < 0.12, "after the snap the view follows the engine's eyes");
  assert.ok(Math.hypot(view.x - state.qb.x, view.y - state.qb.y) < 1e-9, "and drops back with him");
  const out = v.cameraOf(view, 3, {});
  assert.ok(Math.abs(out.z - view.z) < 1e-9 && out.fov === view.fov, "no bob or shake when motion is reduced");

  const first = state.byId[state.reads[0].id];
  const bearing = Math.atan2(first.y - state.qb.y, first.x - state.qb.x);
  assert.equal(v.aimedReceiver(state, bearing, state.qb.x, state.qb.y), first, "mouse look picks the man he's looking at");
  assert.equal(v.aimedReceiver(state, bearing + Math.PI, state.qb.x, state.qb.y), null);
  assert.ok(v.huddleSpot(state, state.qb).y < state.los - 8, "the huddle is behind the ball");
});

test("on the snap: keyboard eyes stay on the ball until it arrives, under center rises with his eyes, pocket pitch stays off his hands, and pre-snap barks clear", async () => {
  const v = await fp("view.js");
  const { step } = await sim("engine.js");
  const DOWNFIELD = Math.PI / 2;

  // Shotgun: while the snap is in flight his eyes stay on the center/ball
  // even when the first read is wide; once it arrives they turn to the read.
  const { state: gun } = await called("gunDoubles", "texas");
  const gView = v.createView();
  const gCtx = { eye: [gun.qb.x, gun.qb.y, 1.72], qbX: gun.qb.x, qbY: gun.qb.y, look: { yaw: 0, pitch: 0 }, mouseLook: false, ball: [0, 0, 0], deadFor: 0, calm: true };
  v.updateView(gView, gun, gCtx, 1 / 60);
  // Step halfway through the shotgun snap, as long as the engine flies it, and force qbEyes wide right.
  const flight = gun.clock.snap;
  assert.ok(flight > 0.2, `the shotgun snap is in the air for a while (${flight} s)`);
  while (gun.t < flight * 0.5) step(gun);
  assert.equal(v.watchingSnap(gun), true);
  gun.qbEyes = { x: gun.qb.x + 8, y: gun.qb.y + 3, angle: Math.atan2(3, 8), id: gun.reads[0].id };
  for (let i = 0; i < 6; i++) v.updateView(gView, gun, gCtx, 1 / 60);
  assert.ok(Math.abs(v.angleDiff(gView.yaw, DOWNFIELD)) < 0.08, `during shotgun snap eyes stay on the ball, not read 1 (yaw off=${v.angleDiff(gView.yaw, DOWNFIELD).toFixed(3)})`);

  // Once the snap reaches his hands, eyes turn onto the read and pocket pitch
  // stays high enough not to pull his forearms and ball into center frame.
  while (gun.t < flight + 0.05) step(gun);
  assert.equal(v.watchingSnap(gun), false);
  const near = { x: gun.qb.x + 3, y: gun.qb.y + 1, angle: Math.atan2(1, 3), id: gun.reads[0].id };
  gun.qbEyes = near;
  for (let i = 0; i < 20; i++) v.updateView(gView, gun, gCtx, 1 / 60);
  assert.ok(Math.abs(v.angleDiff(gView.yaw, near.angle)) < 0.05, "after the snap arrives his eyes go to the first read");
  assert.ok(gView.pitch >= -0.125, `pocket pitch stays off his hands (${gView.pitch.toFixed(3)})`);

  // Mouse look stays under the player's own steer during the snap.
  const mView = v.createView();
  const mCtx = { ...gCtx, mouseLook: true, look: { yaw: 0.45, pitch: 0.02 } };
  const { state: gun2 } = await called("gunDoubles", "texas");
  step(gun2);
  v.updateView(mView, gun2, mCtx, 1 / 60);
  assert.ok(Math.abs(v.angleDiff(mView.yaw, DOWNFIELD + 0.45)) < 1e-6);

  // Under center: rising out of his stance on the snap tracks immediately
  // without lagging below his eyes; pitch eases smoothly out of UC_PITCH
  // instead of jerking upward against the linemen's rise, then holds level.
  const { state: uc } = await called("ucDoubles", "drive");
  const uView = v.createView();
  const uCtx = { eye: [uc.qb.x, uc.qb.y, 1.59], qbX: uc.qb.x, qbY: uc.qb.y, look: { yaw: 0, pitch: 0 }, mouseLook: false, ball: [0, 0, 0], deadFor: 0, calm: true };
  v.updateView(uView, { ...uc, phase: "presnap" }, uCtx, 1 / 60);
  assert.equal(uView.z, 1.59);
  const prePitch = uView.pitch;
  step(uc);
  assert.equal(v.watchingSnap(uc), true);
  uCtx.eye = [uc.qb.x, uc.qb.y, 1.77];
  v.updateView(uView, uc, uCtx, 1 / 60);
  assert.equal(uView.z, 1.77, "camera height rises immediately with his eyes out of under center");
  assert.ok(Math.abs(uView.pitch - prePitch) < 0.01, `under-center snap onset does not jerk pitch upward (${uView.pitch.toFixed(3)} vs ${prePitch.toFixed(3)})`);
  for (let i = 0; i < 36; i++) {
    step(uc);
    uCtx.eye = [uc.qb.x, uc.qb.y, 1.77];
    v.updateView(uView, uc, uCtx, 1 / 60);
  }
  assert.ok(uView.pitch > -0.06, `under-center snap eases smoothly to level over the center (${uView.pitch.toFixed(3)})`);

  // Pre-snap barks clear on the snap, and noisy bottom HUD pills/bars stay off the center snap corridor.
  const mainSrc = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "main.js"), "utf8");
  const html = fs.readFileSync(path.join(ROOT, "qb", "fp", "index.html"), "utf8");
  assert.match(mainSrc, /was === "presnap" && s\.phase === "live"[\s\S]*clearBark\(\)/);
  assert.doesNotMatch(html, /data-focus|data-rhythm|data-line|data-keyline|data-strip/, "noisy focus, rhythm, line-chip, hint, and keyline chrome are removed");
});

test("down after the whistle the view tips with his head, however he went down", async () => {
  const v = await fp("view.js");
  const close = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg}: ${a} against ${b}`);
  const DOWNFIELD = Math.PI / 2;
  const dir = (yaw, pitch) => [Math.cos(yaw) * Math.cos(pitch), Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch)];

  // The two angles that look along his head, with the yaw kept near the one he had.
  let a = v.headAim(dir(DOWNFIELD - 0.3, 0.2), DOWNFIELD);
  close(a.yaw, DOWNFIELD - 0.3, "a head short of straight up: its own yaw");
  close(a.pitch, 0.2, "and its own pitch");
  a = v.headAim(dir(DOWNFIELD + Math.PI, 1.3), DOWNFIELD);
  close(a.yaw, DOWNFIELD, "a head gone past straight up keeps the yaw he fell along");
  close(a.pitch, Math.PI - 1.3, "and the pitch passes a quarter turn");
  a = v.headAim([0.01, 0.02, 1], 0.7);
  close(a.yaw, 0.7, "straight up has no yaw of its own");
  for (const [yaw, pitch] of [[1, 0.4], [2.8, 1.3], [-2, -1.2], [4, 1.1]]) {
    const h = dir(yaw, pitch);
    const got = v.headAim(h, DOWNFIELD);
    const back = dir(got.yaw, got.pitch);
    assert.ok(Math.hypot(back[0] - h[0], back[1] - h[1], back[2] - h[2]) < 1e-9, "the angles look along his head");
    assert.ok(Math.abs(v.angleDiff(DOWNFIELD, got.yaw)) <= Math.PI / 2 + 1e-9, "by the nearer of the two yaws");
  }

  assert.equal(v.downAmount(1.77), 0, "standing");
  assert.equal(v.downAmount(1.53), 0, "a thrower's follow-through is not down");
  assert.equal(v.downAmount(0.4), 1, "on the ground");

  const { state } = await daily();
  const { step } = await snapIt(state);
  for (let i = 0; i < 30; i++) step(state);
  const settle = (result, eyeZ, head) => {
    const view = v.createView();
    const s = { ...state, phase: "dead", result, qbRunner: result.kind !== "sack" };
    const ctx = { eye: [state.qb.x, state.qb.y, eyeZ], head, qbX: 0, qbY: 0, look: { yaw: 0, pitch: 0 }, mouseLook: false, ball: [0, 0, 0], deadFor: 2, calm: true };
    view.yaw = DOWNFIELD;
    for (let i = 0; i < 240; i++) v.updateView(view, s, ctx, 1 / 60);
    return view;
  };
  // On his back, his head past straight up: a scramble keeps DOWN.most; a sack
  // settles low and near level on the turf (SACK.most / SACK.lean).
  const back = dir(DOWNFIELD + Math.PI - 0.9, 1.34);
  let view = settle({ kind: "scramble" }, 0.39, back);
  assert.ok(Math.abs(view.pitch - v.DOWN.most) < 1e-3, "scramble: on his back the view tips up, and no further than the most");
  assert.ok(Math.abs(view.roll - v.DOWN.lean) < 1e-3, "scramble: and leans");
  assert.ok(Math.abs(v.angleDiff(DOWNFIELD, view.yaw)) < 1e-3, "scramble: a head past the most doesn't turn the view");
  view = settle({ kind: "sack" }, 0.39, back);
  assert.ok(Math.abs(view.pitch - v.SACK.most) < 1e-3, "sack: on his back the view stays low and near level");
  assert.ok(Math.abs(view.roll - v.SACK.lean) < 1e-3, "sack: with a subtle shoulder lean");
  assert.ok(Math.abs(v.angleDiff(DOWNFIELD, view.yaw)) < 1e-3, "sack: a head past the most doesn't turn the view");
  // Sliding feet first: sat back, his head a little up and turned.
  view = settle({ kind: "scramble" }, 0.8, dir(DOWNFIELD + 0.25, 0.2));
  assert.ok(Math.abs(view.pitch - 0.2) < 1e-3 && Math.abs(v.angleDiff(DOWNFIELD + 0.25, view.yaw)) < 1e-3, "short of the most the view is his head's, turn and all");
  assert.ok(view.roll > 0 && view.roll < v.DOWN.lean, "leaning by how far it tips");
  // On his front, his head into the turf.
  view = settle({ kind: "scramble" }, 0.3, dir(DOWNFIELD, -1.3));
  assert.ok(Math.abs(view.pitch + v.DOWN.most) < 1e-3 && view.roll === 0, "on his front it tips down, no further than the most, and doesn't lean");
  // On his feet the head's angle is not the view's.
  view = settle({ kind: "scramble" }, 1.77, dir(DOWNFIELD + 1, -0.6));
  assert.ok(Math.abs(v.angleDiff(DOWNFIELD, view.yaw)) < 1e-9 && view.roll === 0, "standing after the whistle, the view is not taken from his head");
  // Before the world has said where his head is, nothing tips.
  view = settle({ kind: "sack" }, 0.39, null);
  assert.equal(view.roll, 0);
});

test("on a sack the view drops with his head, stops dead-ball stride bob, tracks the sacker, ends near level, and leaves non-sacks untouched", async () => {
  const v = await fp("view.js");
  const DOWNFIELD = Math.PI / 2;
  const dir = (yaw, pitch) => [Math.cos(yaw) * Math.cos(pitch), Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch)];
  const { state } = await daily();
  const { step } = await snapIt(state);
  for (let i = 0; i < 20; i++) step(state);

  // Live movement keeps stride bob/roll active.
  const view = v.createView();
  const baseCtx = { eye: [state.qb.x, state.qb.y, 1.76], head: dir(DOWNFIELD, 0), sacker: null, qbX: state.qb.x, qbY: state.qb.y, look: { yaw: 0, pitch: 0 }, mouseLook: false, ball: [0, 0, 0], deadFor: 0, calm: false };
  v.updateView(view, state, baseCtx, 1 / 60);
  baseCtx.eye = [state.qb.x, state.qb.y - 0.08, 1.76];
  v.updateView(view, state, baseCtx, 1 / 60);
  assert.ok(view.stride > 0.5, `live dropback keeps stride bob (${view.stride.toFixed(3)})`);
  const liveBob = view.bob;

  // Whistle on a sack: sits directly on the world's guarded eye (no step hold,
  // no ease lag, no vertical Z-shake, no dead-ball stride bob).
  assert.equal(v.SACK.step, undefined, "SACK.step hold is withdrawn so the camera never floats above the guarded eye");
  const sackState = { ...state, phase: "dead", result: { kind: "sack", by: "d_RDT" } };
  const dropView = v.createView();
  v.updateView(dropView, state, baseCtx, 1 / 60);
  for (let i = 1; i <= 10; i++) {
    const eyeZ = 1.76 - i * 0.058;
    const eyeY = state.qb.y - i * 0.045;
    v.updateView(dropView, sackState, { ...baseCtx, eye: [state.qb.x, eyeY, eyeZ], deadFor: i / 60 }, 1 / 60);
    assert.ok(Math.abs(dropView.z - eyeZ) < 1e-9, `sack drops directly with his head on frame ${i} (${dropView.z} vs ${eyeZ})`);
  }

  view.shake = 1;
  let maxZLag = 0;
  let maxCamZDiff = 0;
  let maxStride = 0;
  for (let i = 1; i <= 24; i++) {
    const t = i / 60;
    const eyeY = state.qb.y - 0.08 - i * 0.085 * Math.exp(-t * 2.2);
    const eyeZ = Math.max(0.4, 1.76 - i * 0.058);
    const sacker = { head: [state.qb.x, eyeY + 0.48, Math.max(0.48, 1.76 - i * 0.068)], chest: [state.qb.x, eyeY + 0.48, Math.max(0.2, 1.5 - i * 0.068)] };
    const ctx = { ...baseCtx, eye: [state.qb.x, eyeY, eyeZ], head: dir(DOWNFIELD, Math.min(1.4, i * 0.06)), sacker, deadFor: t };
    v.updateView(view, sackState, ctx, 1 / 60);
    const cam = v.cameraOf(view, 1 + t, {});
    maxZLag = Math.max(maxZLag, Math.abs(view.z - eyeZ));
    maxCamZDiff = Math.max(maxCamZDiff, Math.abs(cam.z - eyeZ));
    maxStride = Math.max(maxStride, view.stride);
    if (i === 12) {
      assert.ok(view.pitch < -0.15, `mid-fall pitches down toward diving sacker (${view.pitch.toFixed(3)} rad)`);
    }
  }
  assert.equal(maxStride, 0, "no stride bob or roll while driven back and falling on a sack");
  assert.equal(view.bob, liveBob, "bob phase freezes once the sack carry begins");
  assert.ok(maxZLag < 1e-9, `sack camera sits directly on guarded eye height (${maxZLag.toFixed(6)})`);
  assert.ok(maxCamZDiff < 1e-9, `sack camera has zero vertical Z-shake or bob (${maxCamZDiff.toFixed(6)})`);

  // Settle on the turf with the sacker lying in front: ends low and near level.
  for (let i = 0; i < 60; i++) {
    const eyeY = state.qb.y - 2.12;
    const sacker = { head: [state.qb.x, eyeY + 0.85, 0.48], chest: [state.qb.x, eyeY + 0.85, 0.18] };
    v.updateView(view, sackState, { ...baseCtx, eye: [state.qb.x, eyeY, 0.4], head: dir(DOWNFIELD + Math.PI, 1.34), sacker, deadFor: 0.4 + i / 60 }, 1 / 60);
  }
  assert.ok(view.pitch >= -0.04 && view.pitch <= v.SACK.most + 1e-3, `ends near level on the turf (${view.pitch.toFixed(3)} rad)`);
  assert.ok(view.roll > 0.1 && view.roll <= v.SACK.lean + 1e-3, `keeps subtle shoulder roll on his back (${view.roll.toFixed(3)} rad)`);

  // Blindside rear sack: never whips backward to look behind him, ends low and near level.
  const rear = v.createView();
  rear.yaw = DOWNFIELD;
  rear.snapped = false;
  for (let i = 0; i < 90; i++) {
    const sacker = { head: [state.qb.x, state.qb.y - 0.8, 0.5], chest: [state.qb.x, state.qb.y - 0.8, 0.2] };
    v.updateView(rear, sackState, { ...baseCtx, eye: [state.qb.x, state.qb.y, 0.32], head: dir(DOWNFIELD, -1.3), sacker, deadFor: i / 60 }, 1 / 60);
  }
  assert.ok(Math.abs(v.angleDiff(DOWNFIELD, rear.yaw)) < 0.05, `blindside sack does not whip yaw backward (${v.angleDiff(DOWNFIELD, rear.yaw).toFixed(3)})`);
  assert.ok(rear.pitch >= -v.SACK.most - 1e-3 && rear.pitch <= 0.02, `front-fall sack ends low and near level (${rear.pitch.toFixed(3)})`);

  // Hit-from-behind forward fall with severe sideways head twist: caps total
  // yaw excursion under 45 deg and per-frame turn rate inside 4..6 deg/frame at 60 Hz.
  const twist = v.createView();
  twist.yaw = DOWNFIELD;
  twist.snapped = false;
  let maxYawOff = 0;
  let maxYawStep = 0;
  let prevYaw = twist.yaw;
  for (let i = 1; i <= 90; i++) {
    const t = i / 60;
    const eyeZ = Math.max(0.32, 1.75 - i * 0.05);
    const headYaw = DOWNFIELD + Math.min(2.1, i * 0.09); // twists ~120 deg sideways
    const sacker = { head: [state.qb.x, state.qb.y - 0.85, Math.max(0.45, 1.6 - i * 0.04)], chest: [state.qb.x, state.qb.y - 0.85, 0.3] };
    v.updateView(twist, sackState, { ...baseCtx, eye: [state.qb.x, state.qb.y + i * 0.02, eyeZ], head: dir(headYaw, -0.25), sacker, deadFor: t }, 1 / 60);
    maxYawOff = Math.max(maxYawOff, Math.abs(v.angleDiff(DOWNFIELD, twist.yaw)));
    maxYawStep = Math.max(maxYawStep, Math.abs(v.angleDiff(prevYaw, twist.yaw)));
    prevYaw = twist.yaw;
  }
  assert.ok(maxYawOff <= Math.PI / 4, `hit-from-behind forward fall caps yaw excursion <= 45 deg (${(maxYawOff * 180 / Math.PI).toFixed(1)} deg)`);
  assert.ok(maxYawStep <= (6 * Math.PI) / 180 + 1e-6, `sack yaw step stays <= 6 deg/frame at 60 Hz (${(maxYawStep * 180 / Math.PI).toFixed(2)} deg/f)`);

  // Non-sack snaps are bit-for-bit unaffected (live, air, non-sack dead ball).
  const nonSacks = [
    { ...state, phase: "presnap", result: null },
    state,
    { ...state, phase: "live", qbRunner: true },
    { ...state, phase: "dead", result: { kind: "complete" }, qbRunner: false },
    { ...state, phase: "dead", result: { kind: "scramble" }, qbRunner: true },
  ];
  for (const ns of nonSacks) {
    const a = v.createView();
    const b = v.createView();
    a.shake = b.shake = 0.6;
    const fakeSacker = { head: [state.qb.x + 0.5, state.qb.y + 0.5, 1.1], chest: [state.qb.x + 0.5, state.qb.y + 0.5, 0.8] };
    for (let i = 0; i < 20; i++) {
      const eye = [state.qb.x, state.qb.y - i * 0.05, Math.max(0.4, 1.75 - i * 0.06)];
      const hd = dir(DOWNFIELD + 0.2, 0.9);
      v.updateView(a, ns, { ...baseCtx, eye, head: hd, sacker: null, deadFor: i / 60 }, 1 / 60);
      v.updateView(b, ns, { ...baseCtx, eye, head: hd, sacker: fakeSacker, deadFor: i / 60 }, 1 / 60);
      assert.deepEqual(v.cameraOf(a, 1 + i / 60, {}), v.cameraOf(b, 1 + i / 60, {}), `non-sack ${ns.phase}/${ns.result?.kind} unchanged`);
    }
  }
});

test("on a deeper throw the view rises to see the catch over the line, and comes back down", async () => {
  const v = await fp("view.js");
  const { RISE, deepBallRise } = v;
  const thrown = (yards, extra = {}) => ({ phase: "air", t: 2 + RISE.up, throwInfo: { t: 2, aim: { x: 20, y: 30 + yards }, qb: { x: 20, y: 30 } }, ...extra });
  assert.equal(RISE.on, true, "on unless someone turns it off");
  assert.equal(deepBallRise(thrown(45)), RISE.height, "a deep ball: all the way up once it has been in the air a moment");
  assert.equal(deepBallRise(thrown(RISE.full)), RISE.height);
  assert.equal(deepBallRise(thrown(12)), 0, "not for a slant");
  assert.equal(deepBallRise(thrown(-2)), 0, "not for a screen");
  const mid = deepBallRise(thrown((RISE.from + RISE.full) / 2));
  assert.ok(mid > 0.2 * RISE.height && mid < 0.8 * RISE.height, "in between, part of the way");
  assert.equal(deepBallRise(thrown(45, { t: 2 })), 0, "it starts from his own eye height at the release");
  const half = deepBallRise(thrown(45, { t: 2 + RISE.up / 2 }));
  assert.ok(half > 0 && half < RISE.height, "and eases up");
  assert.equal(deepBallRise(thrown(45, { phase: "live" })), 0, "never in the pocket or on a scramble");
  assert.equal(deepBallRise({ ...thrown(45), throwInfo: { t: 2, throwaway: true, aim: { x: 20, y: 75 }, qb: { x: 20, y: 30 } } }), 0, "not for a throwaway");
  assert.equal(deepBallRise({ phase: "dead", t: 3, throwInfo: null }), 0, "not for a sack or a run");
  assert.equal(deepBallRise(thrown(45, { phase: "yac", t: 4 })), RISE.height, "it holds through the catch");
  assert.equal(deepBallRise(thrown(45, { phase: "dead", t: 5 }), RISE.hold), RISE.height, "and the result");
  assert.equal(deepBallRise(thrown(45, { phase: "dead", t: 5 }), RISE.hold + RISE.down), 0, "then comes back down before the next snap");

  // The camera itself: up in the helmet, untouched from the film camera, and off with the switch.
  const state = { ...thrown(45), qb: { x: 20, y: 30, vx: 0, vy: 0, facing: Math.PI / 2 }, ball: { target: { x: 20, y: 75 } }, byId: {}, los: 36, ballX: 20 };
  const ctx = { eye: [20, 30, 1.8], qbX: 20, qbY: 30, look: { yaw: 0, pitch: 0 }, mouseLook: false, ball: [20, 50, 4], deadFor: 0, calm: true };
  const view = v.createView();
  for (let i = 0; i < 60; i++) v.updateView(view, state, ctx, 1 / 60);
  assert.ok(Math.abs(view.z - (1.8 + RISE.height)) < 0.01, `the helmet view is up: ${view.z}`);
  assert.ok(Math.abs(v.angleDiff(view.yaw, Math.PI / 2)) < 0.01 && view.pitch < 0, "still looking at the catch");
  const film = v.createView();
  film.mode = "sky";
  for (let i = 0; i < 240; i++) v.updateView(film, state, ctx, 1 / 60);
  assert.ok(Math.abs(film.z - 21) < 0.05, "the film camera stays where it is");
  RISE.on = false;
  try {
    assert.equal(deepBallRise(thrown(45)), 0, "the strict view: one switch");
    for (let i = 0; i < 60; i++) v.updateView(view, state, ctx, 1 / 60);
    assert.ok(Math.abs(view.z - 1.8) < 0.01);
  } finally {
    RISE.on = true;
  }
});

// A snap of a named play, taken, for the tall view's tests. Its automatic
// quarterback never throws by himself, so a play nobody ends is a sack.
async function called(formation, concept, coverage = "cover3", seed = 2) {
  const { createSnap, command, step, readyToSnap, autoThrowType } = await sim("engine.js");
  const { KNOBS } = await sim("knobs.js");
  const state = createSnap({ seed, knobs: KNOBS, los: 30, ballX: 160 / 6, dir: 1, down: 1, togo: 10, formation, concept, kill: "smash", coverage, auto: true, protectionCalls: true, scramble: true });
  command(state, { type: "set" });
  for (let i = 0; i < 900 && state.phase === "presnap"; i++) {
    if (readyToSnap(state)) command(state, { type: "hut" });
    step(state);
  }
  assert.equal(state.phase, "live");
  return { state, command, step, autoThrowType };
}

// The play run a tick at a time with the camera on it, his eyes a steady
// 1.77 yd up. `each` is called after every tick; `press(state, i)` may give
// a command. Returns what the camera did.
async function filmed(play, { press = null, after = 0 } = {}) {
  const v = await fp("view.js");
  const { state, command, step } = play;
  const view = v.createView();
  const ctx = { eye: [state.qb.x, state.qb.y, 1.77], qbX: 0, qbY: 0, look: { yaw: 0, pitch: 0 }, mouseLook: false, ball: [0, 0, 0], deadFor: 0, calm: true };
  const cam = {};
  const ticks = [];
  let dead = 0;
  for (let i = 0; i < 1200 && dead <= after; i++) {
    if (press) press(state, command, i);
    if (state.phase !== "dead") step(state);
    else dead++;
    ctx.eye = [state.qb.x, state.qb.y, 1.77];
    ctx.deadFor = dead / 60;
    v.updateView(view, state, ctx, 1 / 60);
    v.cameraOf(view, i / 60, cam);
    let nearest = Infinity;
    for (const d of state.defense) nearest = Math.min(nearest, Math.hypot(d.x - state.qb.x, d.y - state.qb.y));
    ticks.push({ t: state.t, phase: state.phase, cam: { ...cam }, view: { ...view }, up: cam.z - view.z, nearest, pocket: v.inThePocket(state), stand: v.standingTall(state), rise: v.deepBallRise(state, ctx.deadFor) });
  }
  return { ticks, state };
}

test("the tall view is off unless the page is asked for it, and off is the view as it was", async () => {
  const v = await fp("view.js");
  const { TALL } = v;
  assert.equal(TALL.on, false, "off by default");
  const main = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "main.js"), "utf8");
  assert.deepEqual(main.match(/TALL\.on\s*=[^;\n]*/g), ['TALL.on = params.get("eyes") === "tall"'], "the page turns it on in one place, for ?eyes=tall and nothing else");
  assert.equal((main.match(/\bTALL\b/g) || []).length, 3, "and does nothing else with it");
  // The world is told how far over his eyes the camera is carried, so the
  // ball he holds comes up with it: what the view carries it, and nothing else.
  const drawn = main.match(/picture\.draw\(\{[^\n]*\}\)/g);
  assert.equal(drawn.length, 1, "the page draws in one place");
  assert.match(drawn[0], /[{,] eyesUp: view\.over[,}]/, "and passes the world the height the view is carried");
  const fpSource = fs.readdirSync(path.join(ROOT, "qb", "fp", "js"), { recursive: true }).filter((f) => fs.statSync(path.join(ROOT, "qb", "fp", "js", f)).isFile()).map((f) => fs.readFileSync(path.join(ROOT, "qb", "fp", "js", f), "utf8")).join("\n");
  assert.equal((fpSource.match(/eyesUp/g) || []).length, 1, "from nowhere else in first person");
  const most = Number(/const HELMET = \{[^}]*\bup: ([\d.]+)/.exec(fs.readFileSync(path.join(ROOT, "qb", "js", "gameday", "motion.js"), "utf8"))[1]);
  assert.ok(most > 0 && TALL.height <= most, `the world carries the ball up to ${most} yd: the view's ${TALL.height} is within it`);

  // A drop held to a sack, a throw, and leaving the pocket: with the switch
  // off the camera's height is the view's own, which is his eyes and the
  // deep ball's rise eased as they were before.
  // Each command comes once he has been set at the top of his drop long enough for the view to be all the way up.
  const onceSet = (make) => {
    let done = false;
    return (state, command) => {
      if (done || state.t < state.drop.setTime + 0.35) return;
      done = true;
      command(state, make(state));
    };
  };
  const throwIt = (id) => () => ({ press: onceSet((state) => ({ type: "throw", id: id(state) })) });
  const deepest = (state) => state.reads.map((r) => state.byId[r.id]).sort((a, b) => b.y - a.y)[0].id;
  const plays = [
    ["a sack from under center", () => called("ucDoubles", "drive"), () => ({})],
    ["a blitz that gets home", () => called("gunDoubles", "curlFlat", "fireZone"), () => ({})],
    ["a deep ball", () => called("gunDoubles", "verts"), throwIt(deepest)],
    ["out of the pocket", () => called("gunDoubles", "curlFlat"), () => ({ press: onceSet(() => ({ type: "escape", dir: -1 })) })],
  ];
  const ease = 1 - Math.exp(-14 / 60);
  for (const [name, play, how] of plays) {
    const off = await filmed(await play(), { ...how(), after: 240 });
    let was = null;
    for (const k of off.ticks) {
      assert.ok(k.view.over === 0 && k.view.tall === 0 && k.up === 0, `${name}: off, the camera is the view's own height, and the world is passed nothing, at ${k.t.toFixed(2)} s`);
      const goal = 1.77 + (k.phase === "presnap" ? 0 : k.rise);
      was = was === null ? goal : was + (goal - was) * ease;
      assert.ok(Math.abs(k.view.z - was) < 1e-9, `${name}: and that is his eyes and the deep ball's rise, eased as before (${k.view.z} against ${was} at ${k.t.toFixed(2)} s)`);
    }
    // On, nothing moves but the height.
    TALL.on = true;
    try {
      const on = await filmed(await play(), { ...how(), after: 240 });
      assert.equal(on.ticks.length, off.ticks.length, `${name}: the same play`);
      let most = 0;
      on.ticks.forEach((k, i) => {
        const o = off.ticks[i];
        for (const f of ["x", "y", "z", "yaw", "pitch", "roll", "fov"]) assert.equal(k.view[f], o.view[f], `${name}: on, the view's ${f} is as it was at ${k.t.toFixed(2)} s`);
        for (const f of ["x", "y", "yaw", "pitch", "roll", "fov"]) assert.equal(k.cam[f], o.cam[f], `${name}: and the camera's ${f}`);
        assert.ok(k.up >= 0 && k.up <= TALL.height + 1e-9, `${name}: the camera is over the view by nothing to the height: ${k.up}`);
        assert.ok(Math.abs(k.view.over - k.up) < 1e-12, `${name}: and what the world is passed is how far the camera is carried (${k.view.over} against ${k.up})`);
        most = Math.max(most, k.up);
      });
      assert.ok(most > TALL.height - 1e-3, `${name}: and gets all of it: ${most}`);
    } finally {
      TALL.on = false;
    }
  }
});

test("the tall view comes up with his drop, and only while he holds the ball in the pocket to throw", async () => {
  const v = await fp("view.js");
  const { TALL } = v;
  assert.ok(TALL.height > 0.15 && TALL.height < 0.25, "about 0.2 yd: where the middle of the field opens, and short of looking down on his line");
  TALL.on = true;
  try {
    for (const [name, formation, concept] of [["under center", "ucDoubles", "drive"], ["from the gun", "gunDoubles", "curlFlat"]]) {
      const play = await called(formation, concept);
      const set = play.state.drop.setTime;
      const { ticks } = await filmed(play);
      const drop = ticks.filter((k) => k.t <= set);
      assert.ok(drop.length > 30 && drop[0].up < 0.01, `${name}: nothing at the snap (${drop[0].up})`);
      for (let i = 1; i < drop.length; i++) assert.ok(drop[i].up >= drop[i - 1].up - 1e-9, `${name}: it only comes up through the drop`);
      const steps = drop.slice(1).map((k, i) => k.up - drop[i].up);
      assert.ok(Math.max(...steps) < (TALL.height / (set * 60)) * 2, `${name}: spread over the drop, no lift at the snap (the most in a tick ${Math.max(...steps)})`);
      const half = drop.find((k) => k.t >= set / 2).up;
      assert.ok(half > 0.3 * TALL.height && half < 0.6 * TALL.height, `${name}: half way up half way through (${half})`);
      const top = ticks.find((k) => k.t >= set + 0.25);
      assert.ok(Math.abs(top.up - TALL.height) < 2e-3, `${name}: all of it at the top of the drop (${top.up})`);
    }
    // Not for a give, a keep or a bootleg; and on a run-pass option not before the mesh.
    for (const [name, formation, concept] of [["a zone read", "gunDoubles", "zoneRead"], ["a bootleg", "ucDoubles", "paBoot"]]) {
      const { ticks } = await filmed(await called(formation, concept), { after: 30 });
      assert.ok(ticks.length > 30 && ticks.every((k) => k.up === 0), `${name}: his own eyes throughout`);
    }
    const rpo = await called("gunDoubles", "rpoSlants");
    assert.ok(rpo.state.drop.rpo && rpo.state.drop.mesh > 0.3);
    assert.equal(v.standingTall({ ...rpo.state, t: rpo.state.drop.mesh }), 0, "a run-pass option: nothing while the ball is in the back's belly");
    assert.equal(v.standingTall({ ...rpo.state, t: rpo.state.drop.mesh + TALL.least }), 1, "and up once he has pulled it to throw");
    // What the pocket is.
    const s = (await called("gunDoubles", "curlFlat")).state;
    assert.equal(v.inThePocket(s), true);
    for (const [name, change] of [["running", { qbRunner: true }], ["escaping to a side", { escapeDir: 1 }], ["out past his tackles", { outsidePocket: true }], ["a called run", { noPass: true }], ["the ball gone", { ball: { state: "air" } }], ["before the snap", { phase: "presnap" }], ["after the whistle", { phase: "dead" }]]) {
      assert.equal(v.inThePocket({ ...s, ...change }), false, name);
      assert.equal(v.standingTall({ ...s, t: 3, ...change }), 0, `${name}: no height`);
    }
    // Never from the film camera.
    const film = v.createView();
    film.mode = "sky";
    const ctx = { eye: [s.qb.x, s.qb.y, 1.77], qbX: 0, qbY: 0, look: { yaw: 0, pitch: 0 }, mouseLook: false, ball: [0, 0, 0], deadFor: 0, calm: true };
    for (let i = 0; i < 60; i++) v.updateView(film, { ...s, t: 3 }, ctx, 1 / 60);
    assert.equal(film.over, 0, "the film camera is not his eyes");
  } finally {
    TALL.on = false;
  }
});

test("the tall view comes down to his own eyes as a rusher closes, out of the pocket and at the whistle", async () => {
  const v = await fp("view.js");
  const { TALL } = v;
  // What the nearest defender leaves him.
  const room = (yards) => v.roomToStand({ qb: { x: 0, y: 0 }, defense: [{ x: yards, y: 0 }, { x: 0, y: 9 }] });
  assert.equal(room(TALL.near), 1, "all of it with nobody nearer than that");
  assert.equal(room(4), 1);
  assert.equal(room(TALL.hit), 0, "none with a man that near");
  assert.equal(room(0.5), 0);
  assert.ok(Math.abs(room((TALL.near + TALL.hit) / 2) - 0.5) < 1e-9, "half of it half way in");
  assert.ok(room(1.6) < room(2) && room(2) < room(2.3), "less the nearer he is");
  assert.ok(TALL.hit > 1.1, "a man is that near before he hits him: a sack is made inside a yard");

  TALL.on = true;
  try {
    // Held to the sack: a four-man rush that takes its time, and two that come free.
    for (const [name, formation, concept, coverage] of [["a four-man rush", "ucDoubles", "drive", "cover3"], ["a fire zone", "gunDoubles", "curlFlat", "fireZone"], ["an all-out blitz", "ucDoubles", "drive", "cover0"]]) {
      const { ticks, state } = await filmed(await called(formation, concept, coverage), { after: 60 });
      assert.equal(state.result.kind, "sack", name);
      const live = ticks.filter((k) => k.phase === "live");
      assert.ok(Math.max(...live.map((k) => k.up)) > TALL.height - 1e-3, `${name}: he had it`);
      // From the top of his drop, the first man inside `near` starts him down.
      const from = live.findIndex((k) => k.t > state.drop.setTime && k.nearest < TALL.near);
      assert.ok(from > 0, `${name}: a man comes inside ${TALL.near} yd`);
      assert.ok(live.slice(0, from).filter((k) => k.t > state.drop.setTime + 0.25).every((k) => k.up > TALL.height - 2e-3), `${name}: all of it until then`);
      const inch = 1 / 36;
      assert.ok(live[live.length - 1].up < inch, `${name}: the hit is in his face, within an inch of his own eyes (${live[live.length - 1].up})`);
      assert.ok(live[live.length - 4].up < 2.5 * inch, `${name}: and nearly there three ticks before it (${live[live.length - 4].up})`);
      // Eased like a head: he comes down over several ticks, never in one.
      const most = TALL.height * (1 - Math.exp(-TALL.down / 60));
      for (let i = from; i < live.length; i++) assert.ok(live[i - 1].up - live[i].up <= most + 1e-9, `${name}: no more than a head's ease in a tick (${live[i - 1].up - live[i].up} at ${live[i].t.toFixed(2)} s)`);
      assert.ok(live[from].up > 0.9 * TALL.height, `${name}: the tick a man comes inside, he has barely started down (${live[from].up})`);
      // He ducks once: no higher on any tick, unless the rush has been clear long enough.
      let clear = 0;
      for (let i = from + 1; i < live.length; i++) {
        clear = live[i].nearest >= TALL.near ? clear + 1 / 60 : 0;
        if (clear < TALL.clear) assert.ok(live[i].up <= live[i - 1].up + 1e-12, `${name}: he does not come back up with a man ${live[i].nearest.toFixed(2)} yd off (${live[i - 1].up} to ${live[i].up} at ${live[i].t.toFixed(2)} s)`);
      }
      assert.ok(ticks.filter((k) => k.phase === "dead").every((k) => k.up < inch), `${name}: and he goes down from his own eyes`);
    }
    // On a live four-man rush the man nearest him goes away and comes again. A rusher who wins now
    // comes straight on, so the test walks him back out by hand, short of `near`, and lets him go.
    const rush = await called("ucDoubles", "drive");
    const off = (state, d) => Math.hypot(d.x - state.qb.x, d.y - state.qb.y);
    let back = null;
    const shed = await filmed({
      ...rush,
      step: (state) => {
        rush.step(state);
        if (state.phase !== "live" || state.t <= state.drop.setTime + 0.3) return;
        const nearest = Math.min(...state.defense.map((d) => off(state, d)));
        if (!back && nearest < 1.8) back = { from: state.t, at: nearest };
        if (!back || state.t > back.from + 0.2) return;
        back.at = Math.min(TALL.near - 0.1, back.at + 0.08);
        for (const d of state.defense) {
          const k = back.at / off(state, d);
          if (k > 1) Object.assign(d, { x: state.qb.x + (d.x - state.qb.x) * k, y: state.qb.y + (d.y - state.qb.y) * k });
        }
      },
    });
    const held = shed.ticks.filter((k) => k.phase === "live" && k.t > shed.state.drop.setTime + 0.3);
    const inside = held.findIndex((k) => k.nearest < TALL.near);
    assert.ok(held.slice(inside + 1).some((k, i) => k.nearest > held[inside + i].nearest + 0.05), "the nearest man is further off on some tick than the tick before");
    assert.ok(back, "a man came within 1.8 yd of him");
    const away = held.filter((k) => k.t >= back.from && k.t <= back.from + 0.2);
    const low = away[0].view.duck;
    assert.ok(low < 0.6 && room(away[away.length - 1].nearest) > low + 0.3, `he had ducked, and has more room now (${low} to ${room(away[away.length - 1].nearest)})`);
    for (let i = inside + 1; i < held.length; i++) assert.ok(held[i].up <= held[i - 1].up + 1e-12, `he stays down while the man goes away and comes again (${held[i - 1].up} to ${held[i].up} at ${held[i].t.toFixed(2)} s)`);

    // The same by hand: one man walked in, shed, out for less than the moment, in again, and gone.
    const set = (await called("gunDoubles", "curlFlat")).state;
    const s = { ...set, t: set.drop.setTime + 1, defense: [{ x: set.qb.x + 3, y: set.qb.y }, { x: set.qb.x, y: set.qb.y + 12 }] };
    assert.equal(v.inThePocket(s), true);
    const view = v.createView();
    const ctx = { eye: [s.qb.x, s.qb.y, 1.77], qbX: 0, qbY: 0, look: { yaw: 0, pitch: 0 }, mouseLook: false, ball: [0, 0, 0], deadFor: 0, calm: true };
    const run = (yards, seconds) => {
      const ups = [];
      s.defense[0].x = s.qb.x + yards;
      for (let i = 0; i < Math.round(seconds * 60); i++) {
        s.t += 1 / 60;
        v.updateView(view, s, ctx, 1 / 60);
        ups.push(view.over);
      }
      return ups;
    };
    const flat = (ups, to, msg) => assert.ok(ups.every((u) => Math.abs(u - to) < 2e-3), `${msg}: ${ups[0]} to ${ups[ups.length - 1]}`);
    const falling = (ups, before, msg) => ups.forEach((u, i) => assert.ok(u <= (i ? ups[i - 1] : before) + 1e-12, `${msg}: ${i ? ups[i - 1] : before} to ${u}`));
    run(3, 0.2);
    flat(run(3, 0.5), TALL.height, "nobody near: all of it");
    const part = TALL.height * room(1.6);
    let ups = run(1.6, 0.5);
    assert.ok(ups[0] > part + 0.5 * (TALL.height - part) && ups[0] < TALL.height, `a man 1.6 yd off: he starts down, eased (${ups[0]})`);
    falling(ups, TALL.height, "and only down");
    assert.ok(Math.abs(ups[ups.length - 1] - part) < 2e-3, `to what that man leaves him (${ups[ups.length - 1]} against ${part})`);
    flat(run(2.2, 0.5), part, "the man shed to 2.2 yd, still inside: no higher");
    flat(run(3, TALL.clear - 0.1), part, "outside for less than the moment: no higher");
    flat(run(2.3, 0.1), part, "in again: the moment starts over");
    flat(run(3, TALL.clear - 0.1), part, "outside again, not yet long enough");
    ups = run(3, 2);
    assert.ok(ups[5] < part + 2e-3 && ups[8] > part, `clear for ${TALL.clear} s of the play: he starts back up (${ups[5]}, ${ups[8]})`);
    const slow = TALL.height * (1 - Math.exp(-TALL.up / 60));
    ups.forEach((u, i) => i && assert.ok(u >= ups[i - 1] - 1e-12 && u - ups[i - 1] <= slow + 1e-9, `standing back up is slower than ducking (${u - ups[i - 1]} in a tick)`));
    assert.ok(TALL.up < TALL.down && Math.abs(ups[ups.length - 1] - TALL.height) < 2e-3, "and he is all the way up again");
    ups = run(1, 0.5);
    assert.ok(ups[ups.length - 1] < 1e-3, "a man a yard off: his own eyes");
    flat(run(3, TALL.clear - 0.1), 0, "and he stays down while the moment runs");
    // A long play fake with a defender beside him for a second. That is not a
    // duck: the hold begins at the top of his drop, so once he is clear of
    // that man he is as high as his drop has brought him. The fake is taken
    // deeper than the line comes, so the test keeps one tackle 2 yd off him
    // until just past the fake and leaves him there.
    const flicker = await called("ucDoubles", "fleaFlicker");
    const tackle = flicker.state.defense.find((d) => d.rush && !d.rush.edge);
    assert.ok(tackle, "an inside rusher to keep beside him");
    const fake = await filmed({
      ...flicker,
      step: (state) => {
        flicker.step(state);
        if (state.t <= state.drop.fake + 0.15) Object.assign(tackle, { x: state.qb.x + 1.2, y: state.qb.y + 1.6 });
      },
    });
    const drop = fake.ticks.filter((k) => k.phase === "live" && k.t < fake.state.drop.setTime);
    const beside = drop.filter((k) => k.nearest < TALL.near);
    assert.ok(fake.state.drop.fake >= 1 && beside.some((k) => k.t > 1.2), "through the fake a defender is inside 2.4 yd of him");
    assert.ok(beside.some((k) => k.view.duck < 0.9), "near enough to bring him down");
    const after = drop.filter((k) => k.t > beside[beside.length - 1].t + 0.35);
    assert.ok(after.length > 10, "and then he drops clear of them");
    for (const k of after) assert.ok(k.up > 0.88 * TALL.height * k.stand, `the fake does not hold him down: ${k.up} of the ${TALL.height * k.stand} his drop has brought him at ${k.t.toFixed(2)} s`);
    // The tape gone back to its start, or a new snap: he has not ducked yet.
    s.t = set.drop.setTime + 1;
    v.updateView(view, s, ctx, 1 / 60);
    assert.ok(view.duck === 1 && view.room === 1, "the play's time gone back: standing again");
    // Out of the pocket, once he has been set at the top of his drop.
    let at = -1;
    const onceSet = (make) => {
      at = -1;
      return (state, command, i) => {
        if (at >= 0 || state.t < state.drop.setTime + 0.35) return;
        at = i;
        command(state, make(state));
      };
    };
    const left = await filmed(await called("gunDoubles", "curlFlat"), { press: onceSet(() => ({ type: "escape", dir: -1 })), after: 30 });
    assert.ok(at > 0, "he was set before he left");
    assert.ok(left.ticks[at - 1].up > TALL.height - 2e-3 && left.ticks[at - 1].pocket, "set in the pocket he has it");
    assert.ok(!left.ticks[at + 1].pocket, "he leaves");
    assert.ok(left.ticks[at + 3].up < left.ticks[at].up && left.ticks[at + 3].up > 0, "it eases down, no jolt");
    assert.ok(left.ticks.slice(at + 25).every((k) => k.up < 2e-3), "and he is at his own eyes within half a second, and stays there");
    // The whistle after a throw.
    const short = (state) => state.reads.map((r) => state.byId[r.id]).sort((a, b) => a.y - b.y)[0].id;
    const thrown = await filmed(await called("gunDoubles", "curlFlat"), { press: onceSet((state) => ({ type: "throw", id: short(state) })), after: 60 });
    const dead = thrown.ticks.filter((k) => k.phase === "dead");
    assert.ok(dead.length > 30 && dead[30].up < 2e-3 && dead[2].up > 0, "after the whistle it eases down to his own eyes");
  } finally {
    TALL.on = false;
  }
});

test("the tall view holds through his throw, and the view takes the larger of it and the deep ball's rise", async () => {
  const v = await fp("view.js");
  const { TALL, RISE } = v;
  TALL.on = true;
  try {
    // Each ball is thrown once he has been set at the top of his drop.
    const throwTo = (order) => {
      let done = false;
      return (state, command) => {
        if (done || state.t < state.drop.setTime + 0.35) return;
        done = true;
        command(state, { type: "throw", id: state.reads.map((r) => state.byId[r.id]).sort(order)[0].id });
      };
    };
    // A short one: his height at the release is his height until the whistle.
    const short = await filmed(await called("gunDoubles", "curlFlat"), { press: throwTo((a, b) => a.y - b.y), after: 5 });
    const air = short.ticks.filter((k) => k.phase === "air" || k.phase === "yac");
    assert.ok(air.length > 10 && air.every((k) => k.rise === 0), "no rise for a short ball");
    assert.ok(air.every((k) => Math.abs(k.up - TALL.height) < 2e-3), "the ball in the air, he is where he was: no dip at the release");
    // A deep one: up to the rise, never the two added, never under what he had.
    const deep = await filmed(await called("gunDoubles", "verts"), { press: throwTo((a, b) => b.y - a.y), after: 5 });
    const flight = deep.ticks.filter((k) => k.phase === "air" || k.phase === "yac");
    assert.ok(Math.max(...flight.map((k) => k.rise)) > 0.5 * RISE.height, "a deep ball: the rise comes");
    const overEyes = (k) => k.cam.z - 1.77;
    for (const k of flight) {
      assert.ok(overEyes(k) > TALL.height - 2e-3, `never under the pocket's height while the ball is in the air (${overEyes(k)} at ${k.t.toFixed(2)} s)`);
      assert.ok(overEyes(k) < Math.max(TALL.height, k.rise) + 2e-3, `and never the two added (${overEyes(k)} with a rise of ${k.rise})`);
    }
    for (let i = 1; i < flight.length; i++) assert.ok(overEyes(flight[i]) >= overEyes(flight[i - 1]) - 1e-9, "it only goes up from the release");
    const high = flight.filter((k) => k.rise > TALL.height + 0.1);
    assert.ok(high.length > 5 && high.slice(-1)[0].up === 0, "once the rise is the larger, the camera is the view's own height");
  } finally {
    TALL.on = false;
  }
});

test("the pressure cue knows which side of his view the rush is on", async () => {
  const { sideOf } = await fp("view.js");
  const view = { yaw: Math.PI / 2 };
  assert.equal(sideOf(view, Math.PI / 2 + 0.6), -1, "a rusher to the left of where he's looking");
  assert.equal(sideOf(view, Math.PI / 2 - 0.6), 1, "to the right");
  assert.equal(sideOf(view, -Math.PI / 2), 0, "behind him");
  view.yaw = Math.PI;
  assert.equal(sideOf(view, Math.PI / 2), 1, "it follows his head: looking left, a man downfield is on his right");
});

test("at the line: the key walks the Mike along the candidates, and the calls read back", async () => {
  const line = await fp("line.js");
  const { command, mikeCandidates } = await sim("engine.js");
  const { state } = await daily();
  const who = mikeCandidates(state);
  assert.ok(who.length >= 2);
  const calls = line.protectionCalls(state);
  assert.equal(calls.by, "center");
  assert.equal(calls.mike, String(state.byId[state.mikeId].num));
  assert.equal(calls.word, state.slide < 0 ? "Lion" : "Ram");
  // Every candidate comes up once before the first comes round again.
  const seen = [];
  for (let i = 0; i < who.length; i++) {
    const d = line.nextMike(state);
    assert.ok(command(state, { type: "mike", id: d.id }));
    seen.push(d.id);
  }
  assert.equal(new Set(seen).size, who.length);
  assert.equal(seen[seen.length - 1], "d_MIKE", "all the way round is back to the center's man");
  command(state, { type: "slide", value: -state.centerCalls.slide });
  assert.equal(line.protectionCalls(state).by, "you");
  // With the mouse: the candidate he's looking at, and nobody when he looks at the sky.
  const d = who[0];
  const bearing = Math.atan2(d.y - state.qb.y, d.x - state.qb.x);
  assert.equal(line.aimedMike(state, bearing, state.qb.x, state.qb.y), d);
  assert.equal(line.aimedMike(state, bearing + 1.5, state.qb.x, state.qb.y), null);
});

test("the scramble choice: slow motion the first time, and it closes by itself", async () => {
  const p = await fp("pocket.js");
  const pocket = p.createPocket();
  assert.equal(pocket.scale, 1);
  assert.equal(p.decidedAt(pocket), undefined, "a move made straight away has no earlier decision");
  assert.ok(p.openChoice(pocket, 2.4));
  assert.equal(p.openChoice(pocket, 2.6), false, "already open");
  assert.equal(p.decidedAt(pocket), 2.4, "his decision to leave is the press that opened the choice");
  for (let i = 0; i < 30; i++) p.tickPocket(pocket, 1 / 60);
  assert.equal(pocket.scale, p.SLOW, "the game slows down while he picks");
  p.closeChoice(pocket);
  assert.equal(p.decidedAt(pocket), undefined, "a closed choice decides nothing");
  for (let i = 0; i < 30; i++) p.tickPocket(pocket, 1 / 60);
  assert.equal(pocket.scale, 1, "and comes back to speed");
  assert.ok(p.openChoice(pocket));
  for (let i = 0; i < 30; i++) p.tickPocket(pocket, 1 / 60);
  assert.equal(pocket.scale, 1, "the second choice of a snap is at full speed");
  let closed = false;
  for (let i = 0; i < 60 * 4 && !closed; i++) closed = p.tickPocket(pocket, 1 / 60);
  assert.ok(closed && pocket.mode === "play", "a choice nobody makes closes");
});

test("what his feet can do follows the play: pocket, out of it, running", async () => {
  const { pocketMoves } = await fp("pocket.js");
  const { state } = await daily();
  assert.deepEqual(Object.values(pocketMoves(state)), [false, false, false, false, false], "nothing before the snap");
  const { command, step } = await snapIt(state);
  assert.equal(pocketMoves(state).escape, false, "not while he's catching the snap");
  while (!state.qbSet) step(state);
  let can = pocketMoves(state);
  assert.ok(can.climb && can.escape && can.run && !can.plant && !can.slide);
  assert.ok(command(state, { type: "escape", dir: -1 }));
  for (let i = 0; i < 30; i++) step(state);
  can = pocketMoves(state);
  assert.ok(!can.climb && !can.escape && can.run && can.plant, "outside: run or set his feet");
  assert.ok(command(state, { type: "run" }));
  for (let i = 0; i < 600 && state.phase === "live" && !(state.qbRunner && state.qb.y > state.los); i++) step(state);
  if (state.phase === "live") assert.deepEqual(pocketMoves(state), { climb: false, escape: false, run: false, plant: false, slide: true }, "past the line: slide");
  // A game that hasn't turned the scramble on offers none of it.
  const plain = (await daily({})).state;
  const e = await snapIt(plain);
  while (!plain.qbSet) e.step(plain);
  assert.deepEqual(Object.values(pocketMoves(plain)), [false, false, false, false, false]);
});

test("first person WASD: vector normalization, dropback/mesh gating, and live-only keybindings", async () => {
  const { canManualMove, wasdVector } = await fp("pocket.js");
  // 8-way vector math + opposite cancellation.
  assert.deepEqual(wasdVector(null), { x: 0, y: 0 });
  assert.deepEqual(wasdVector({ up: true, down: false, left: false, right: false }), { x: 0, y: 1 });
  assert.deepEqual(wasdVector({ up: true, down: true, left: false, right: false }), { x: 0, y: 0 });
  assert.deepEqual(wasdVector({ up: false, down: false, left: true, right: true }), { x: 0, y: 0 });
  const diag = wasdVector({ up: true, down: false, left: false, right: true });
  assert.ok(Math.abs(Math.hypot(diag.x, diag.y) - 1) < 1e-9 && diag.x > 0 && diag.y > 0, "diagonals are unit length");

  // Dropback, mesh, and QB1 (scramble: false) gating.
  const base = { phase: "live", ball: { state: "held" }, setup: { scramble: true }, qbRunner: false, blind: false, qbPulled: false, optionKeep: false, t: 1.0, drop: { setTime: 1.0, mesh: 0.6, run: false, option: false, rpo: false } };
  assert.equal(canManualMove({ ...base, phase: "presnap" }), false, "never pre-snap");
  assert.equal(canManualMove({ ...base, setup: { scramble: false } }), false, "never when scramble is off (QB1)");
  assert.equal(canManualMove({ ...base, t: 0.4 }), false, "blocked during early dropback (< 0.6 * setTime)");
  assert.equal(canManualMove({ ...base, blind: true }), false, "blocked while blind on play fake");
  assert.equal(canManualMove(base), true, "allowed once past early dropback");
  assert.equal(canManualMove({ ...base, drop: { ...base.drop, run: true } }), false, "blocked on called runs");
  assert.equal(canManualMove({ ...base, drop: { ...base.drop, option: true } }), false, "blocked pre-keep on zone read");
  assert.equal(canManualMove({ ...base, optionKeep: true, drop: { ...base.drop, option: true } }), true, "allowed after zone-read keep");
  assert.equal(canManualMove({ ...base, t: 0.5, drop: { ...base.drop, rpo: true, mesh: 0.6 } }), false, "blocked pre-mesh on RPO");
  assert.equal(canManualMove({ ...base, t: 0.7, drop: { ...base.drop, rpo: true, mesh: 0.6 } }), true, "allowed post-mesh on RPO");
  assert.equal(canManualMove({ ...base, qbRunner: true, t: 0.1 }), true, "always allowed when qbRunner in open field");

  // Keybindings in qb/fp/js/main.js: live-only WASD, pre-snap W/A/D kept, slow-mo scramble moved to E, W dropped from label throw, Space slides past LOS, Shift lob preserved.
  const mainSrc = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "main.js"), "utf8");
  assert.match(mainSrc, /const WASD = \{ KeyW: "up", KeyS: "down", KeyA: "left", KeyD: "right" \};/);
  assert.match(mainSrc, /if \(WASD\[code\] && s\.phase === "live"/, "WASD movement only captures live snaps");
  assert.match(mainSrc, /code === "KeyW".*togglePlayCard\(\)/, "pre-snap W still toggles Play card");
  assert.match(mainSrc, /code === "KeyA".*openAudibles\(\)/, "pre-snap A still opens Audibles");
  assert.match(mainSrc, /code === "KeyD".*type: "dummy"/, "pre-snap D still fires Dummy call");
  assert.match(mainSrc, /\/\^Key\(\[XZYHF\]\)\$\//, "W removed from live label-throw regex while X/Z/Y/H/F remain");
  assert.match(mainSrc, /else if \(code === "KeyE"\) scramble\(\);/, "live slow-mo scramble opener moved from S to E");
  assert.doesNotMatch(mainSrc, /else if \(code === "KeyS"\) scramble\(\);/, "S no longer opens slow-mo scramble");
  assert.match(mainSrc, /const throwType = ev\.shiftKey \? "lob" : "bullet";/, "Shift stays lob throw");
  assert.match(mainSrc, /if \(pocketMoves\(s\)\.slide\) return pocketMove\("slide"\);/, "Space slides past the LOS");
  assert.match(mainSrc, /\["W", "A", "S", "D"\], "Tap to step, hold to scramble"/, "controls help documents WASD");
  assert.match(mainSrc, /\["E"\], "Assisted scramble \/ Tuck once out \/ Slide"/, "controls help documents E");
});

test("first person WASD: a steered runner keeps the view downfield, stays a runner on tape, and only fresh presses move him", async () => {
  const { pocketMoves, pressWasd } = await fp("pocket.js");
  const v = await fp("view.js");
  const held = { up: false, down: false, left: false, right: false };
  pressWasd(held, "up", true);
  assert.equal(held.up, false, "a key repeat doesn't start a move");
  pressWasd(held, "up", false);
  assert.equal(held.up, true);

  const { state } = await daily();
  const { command, step } = await snapIt(state);
  for (const d of state.defense) d.down = 99;
  while (!state.qbSet) step(state);
  const ctx = { eye: null, qbX: 20, qbY: 30, look: { yaw: 0.5, pitch: 0 }, mouseLook: true, ball: [0, 0, 0], deadFor: 0, calm: true };
  const view = v.createView();
  const run = (x, y, n, until = () => false) => {
    command(state, { type: "move", x, y, manual: true });
    for (let i = 0; i < n && !until(); i++) step(state);
    for (let i = 0; i < 120; i++) v.updateView(view, state, ctx, 1 / 60);
  };
  run(0, 1, 400, () => state.qb.y > state.los + 2);
  assert.ok(state.qbRunner);
  for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    run(x, y, 30);
    assert.ok(Math.abs(v.angleDiff(view.yaw, Math.PI / 2)) < 0.01, `view holds downfield steering ${x},${y}`);
  }
  run(0, -1, 400, () => state.qb.y < state.los - 3);
  assert.ok(state.qb.y < state.los && state.phase === "live");
  assert.equal(pocketMoves(state).slide, true, "slide behind the line after crossing");
  const tape = { phase: "live", t: state.t };
  const shown = v.replayViewState(state, tape);
  assert.equal(shown.qbRunner, true, "the tape keeps him a runner behind the line");
  assert.equal(v.replayViewState(state, { phase: "live", t: state.crossedAt - 0.1 }).qbRunner, false);
  const again = v.createView();
  v.updateView(again, shown, ctx, 1 / 60);
  assert.ok(Math.abs(v.angleDiff(again.yaw, Math.PI / 2)) < 0.01, "and the tape's view matches");

  // Never steered, the view still follows the run.
  const free = v.createView();
  v.updateView(free, { ...state, steered: undefined, qb: { ...state.qb, vx: 6, vy: 2 } }, ctx, 1 / 60);
  assert.ok(Math.abs(free.yaw - Math.atan2(2, 6)) < 0.01);

  const mainSrc = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "main.js"), "utf8");
  assert.match(mainSrc, /pressWasd\(app\.wasd, WASD\[code\], ev\.repeat\);/);
  assert.match(mainSrc, /if \(openChoice\(app\.pocket, s\.t\)\) \{[^}]*clearWasd\(true\);/, "opening the choice stops the keys");
  assert.match(mainSrc, /if \(r && canPass\(s\)\) throwTo\(r\.id, throwType\);/);
  assert.equal((mainSrc.match(/throwAwaySoon\(\)/g) || []).length, 6, "every way to throw away goes through one function");
  assert.match(mainSrc, /if \(canPass\(s\)\) throwAwaySoon\(\);/);
  assert.match(mainSrc, /else if \(canPass\(s\)\) \{\n\s+throwAwaySoon\(\);/);
});

test("after the play, the protection line says what the calls did", async () => {
  const line = await fp("line.js");
  const { createSnap, command, step, readyToSnap } = await sim("engine.js");
  const { KNOBS } = await sim("knobs.js");
  const s = createSnap({ seed: 2, knobs: KNOBS, los: 30, ballX: 160 / 6, dir: 1, down: 1, togo: 10, formation: "gunDoubles", concept: "curlFlat", kill: "smash", coverage: "fireZone", auto: true, protectionCalls: true });
  assert.equal(line.protectionLine(s), "", "nothing to say before the snap");
  command(s, { type: "set" });
  for (let i = 0; i < 900 && s.phase === "presnap"; i++) {
    if (readyToSnap(s)) command(s, { type: "hut" });
    step(s);
  }
  const text = line.protectionLine(s);
  assert.match(text, /^Mike No\. 54, slide (Lion|Ram) \(the center's\): /);
  assert.equal(/came free/.test(text), s.protectionReview.free.length > 0);
});

test("after the play, the eyes line says what his eyes did to the middle safety", async () => {
  const eyes = await fp("eyes.js");
  const { createSnap, command, step, readyToSnap } = await sim("engine.js");
  const { KNOBS } = await sim("knobs.js");
  const { watchKeyDefender, keyCommit, keyLine } = await load("js/app/key-line.js");
  // (The card's record of the key defender is kept each tick, as the shared flow keeps it.)
  // Burner Post against Cover 3 on a seed where the middle safety plays the eyes; the post thrown on the last beat.
  // look: who the player's eyes are on (with the mouse), or null for the keyboard, where the engine works them.
  // max: he calls max protect at the line, which keeps the tight end on the dig in to block.
  function play(look, { target = "f1", coverage = "cover3", answer = null, max = false } = {}) {
    const s = createSnap({ seed: 1, knobs: KNOBS, los: 30, ballX: 160 / 6, dir: 1, down: 1, togo: 10, formation: "aceTwins", concept: "burnerPost", kill: "smash", coverage, auto: true, playerEyes: !!look, ...(max ? { protectionCalls: true } : {}) });
    const w = eyes.createEyesWatch();
    command(s, { type: "set" });
    if (max) assert.ok(command(s, { type: "maxProtect" }), "max protect is called");
    for (let i = 0; i < 900 && s.phase === "presnap"; i++) {
      if (readyToSnap(s)) command(s, { type: "hut" });
      step(s);
    }
    let thrown = false;
    for (let i = 0; i < 1200 && s.phase !== "dead"; i++) {
      if (look && s.phase === "live" && s.ball.state === "held" && !s.throwQueue) {
        const role = look(s.t, s);
        command(s, role ? { type: "look", id: s.byRole[role].id } : { type: "look", x: s.qb.x, y: s.qb.y + 16 });
      }
      if (!thrown && s.phase === "live" && s.t >= s.lastBeat) thrown = command(s, { type: "throw", id: s.byRole[target].id }) || true;
      step(s);
      watchKeyDefender(s);
      eyes.watchEyes(w, s);
    }
    // (answer: the role the key names as the answer, for the praise.)
    if (answer) s.analysis = { bestId: s.byRole[answer].id, reads: [{ id: s.byRole[answer].id, value: 1.2, comp: 0.75, air: 30, idealT: 1 }] };
    return { s, w, line: eyes.eyesLine(w, s, !!look) };
  }
  // He jumps as soon as he may, at the end of the fake, and the card gives that time.
  const commitAt = ({ s, w }) => {
    const first = Math.max(eyes.EYES.commit, s.drop.fake);
    assert.ok(w.jumped && w.jumped.t >= first && w.jumped.t < first + 0.05, `he jumps the dig at the end of the fake, ${first.toFixed(2)} s (${w.jumped && w.jumped.t.toFixed(2)} s)`);
    return w.jumped.t.toFixed(2).replace(".", "\\.");
  };
  // The mouse holds the dig through the fake and a moment past it, then comes back to the post.
  const lookOff = (t, s) => (t < s.drop.fake + 0.2 ? "f2" : "f1");
  const keyboard = play(null);
  assert.ok(keyboard.w.plays, "the middle safety plays the eyes on this seed");
  assert.equal(keyboard.w.jumped.id, keyboard.s.byRole.f2.id, "the engine's eyes hold the dig through the fake, and he jumps it");
  assert.match(keyboard.line.card, new RegExp(`^Your eyes took the safety off the post: they had been on the dig a beat at ${commitAt(keyboard)} s, and he was \\d+ yards from the post when the ball got there\\.$`));
  assert.equal(keyboard.line.tape, "Your eyes had taken the safety off the post.");

  const off = play(lookOff);
  assert.equal(off.line.kind, "off");
  assert.match(off.line.card, new RegExp(`^You looked the safety off the post: your eyes had been on the dig a beat at ${commitAt(off)} s, and he was \\d+ yards from the post when the ball got there\\.`));
  assert.ok(!/That is the way to throw it/.test(off.line.card), "no praise for a throw that isn't the key's answer");
  const answered = play(lookOff, { answer: "f1" });
  assert.equal(/That is the way to throw it\.$/.test(answered.line.card), answered.s.result.kind === "complete", "the praise is for the key's answer, caught");
  assert.ok(!/That is the way/.test(play(lookOff, { answer: "f2" }).line.card), "and not when the answer was another man");
  // (Nor when the card marks the answer down: thrown late and gone, or with a late note beside its worth.)
  const onBeat = { play: 1.5, checks: { timing: "on" } };
  const praised = eyes.eyesLine(answered.w, answered.s, true, onBeat);
  assert.equal(/That is the way to throw it\.$/.test(praised.card), answered.s.result.kind === "complete");
  assert.equal(praised.good, true, "on-beat positive look-off gets the green callout tint");
  for (const g of [
    { play: -1, checks: { timing: "on" } },
    { play: -0.5, checks: { timing: "late" } },
    { play: 1.5, checks: { timing: "late" } },
    { play: 0, checks: { timing: "on" } },
  ]) {
    const markedLine = eyes.eyesLine(answered.w, answered.s, true, g);
    assert.ok(!/That is the way/.test(markedLine.card), "no praise beside a throw the card marks down or calls late");
    assert.equal(markedLine.good, false, `callout drops green tint whenever the grade marks the play down (play=${g.play}, timing=${g.checks.timing})`);
  }
  // His own max protect keeps the man on the dig in to block. The line never sends his eyes to a blocker: it says his call
  // took the dig away, in the card's words for a man max protect kept in.
  const kept = play(() => "f1", { max: true });
  assert.ok(kept.s.maxProtect && kept.s.byRole.f2.route.block && !kept.s.reads.some((r) => r.id === kept.s.byRole.f2.id), "the dig's man is kept in");
  assert.equal(kept.line.kind, "over");
  assert.match(kept.line.card, /^You stared the post down, so the safety never left it: he was \d+ yards? from it when the ball got there\. Your max protect kept Y in to block, so the dig was not there to hold him with: throw away from him\.$/);
  assert.ok(!/pass pro|Put your eyes on/i.test(kept.line.card), "no eyes sent to a man who is blocking");
  assert.match(play(() => "f1").line.card, /Put your eyes on the dig right after the fake, for a beat, then come back to the post\.$/, "without the call, the dig is where his eyes go first");
  // (In the page his max protect is a play call, so the snap is graded by a key made under it: the line reads that key, says the same where it has an answer, and nothing where it has none.)
  assert.deepEqual(kept.s.callsMade.map(({ type, on }) => [type, on]), [["maxProtect", true]]);
  const underMax = (analysis) => eyes.eyesLine(kept.w, { ...kept.s, keyUnderCalls: true, keyCalls: kept.s.callsMade, analysis }, true);
  assert.equal(underMax({ bestId: kept.s.byRole.f1.id, reads: [{ id: kept.s.byRole.f1.id, value: 1.2, comp: 0.75, air: 30, idealT: 1 }] }).card, kept.line.card);
  assert.equal(underMax({ bestId: null, reads: [] }), null);
  // After a call of his at the line: a key made under it is read like any other, and where that key has no answer (the card's "no good answer after the call") the line says nothing.
  assert.ok(eyes.eyesLine(answered.w, { ...answered.s, keyUnderCalls: true }, true, onBeat), "a key under his calls with an answer");
  assert.equal(eyes.eyesLine(answered.w, { ...answered.s, keyUnderCalls: true, analysis: { reads: [], bestId: null } }, true, onBeat), null, "a key under his calls with none: silent");
  assert.equal(eyes.eyesLine(answered.w, { ...answered.s, keyUnderCalls: true, analysis: { ...answered.s.analysis, reads: answered.s.analysis.reads.map((r) => ({ ...r, value: 0.1 })) } }, true, onBeat), null, "nor where its first read fails the answer's tests");
  assert.equal(off.line.tape, "You had looked the safety off the post.");
  assert.ok(off.w.sep >= eyes.EYES.behind);

  const stare = play(() => "f1");
  assert.equal(stare.w.jumped, null, "eyes on the post from the snap: he never commits");
  assert.ok(stare.w.sep <= eyes.EYES.over, `and he is over it when the ball gets there (${stare.w.sep.toFixed(1)} yd)`);
  assert.equal(stare.line.kind, "over");
  assert.match(stare.line.card, /^You stared the post down, so the safety never left it: he was \d+ yards? from it when the ball got there\. Put your eyes on the dig right after the fake, for a beat, then come back to the post\.$/);
  assert.equal(stare.line.tape, "You had stared it down: the safety was still over the post.");

  // Eyes on nobody (the mouse left alone, a spot straight downfield): he holds the middle, and the line says his eyes gave him nothing.
  const nobody = play(() => null);
  assert.equal(nobody.w.jumped, null, "eyes down the middle hold him");
  if (nobody.line) assert.match(nobody.line.card, /^Your eyes gave the safety nothing to jump, so he never left the post: /);

  // Where the card's key is the post safety, the commit is the card's own record of it, and the two lines say the same thing.
  assert.equal(keyCommit(off.s).toId, off.s.byRole.f2.id);
  assert.equal(keyCommit(off.s).at, off.w.jumped.t, "the card's commit is the one this watch saw");
  assert.match(keyLine(off.s), /^The key was the post safety \(No\. \d+\)\. He came down on the dig\.$/);
  assert.equal(keyCommit(stare.s), null);
  assert.match(keyLine(stare.s), /^The key was the post safety \(No\. \d+\)\. He (stayed on the post\.|was on the post when the ball got there\.)$/);
  // (Take the card's commit away and the look-off is not claimed, whatever this watch saw.)
  const uncommitted = { ...off.s, keySeen: { ...off.s.keySeen, commit: null } };
  assert.equal(keyCommit(uncommitted), null);
  assert.notEqual((eyes.eyesLine(off.w, uncommitted, true) || {}).kind, "off");
  // (On a call whose key isn't this safety, the watch's own commit is used.)
  assert.equal(eyes.eyesLine(off.w, { ...off.s, keyMoves: null, keySeen: null }, true).kind, "off");

  // Silent when the throw isn't a deep route, and when the safety isn't playing the eyes.
  assert.equal(play(null, { target: "f2" }).line, null, "the dig thrown: nothing to say");
  const quarters = play(() => "f1", { coverage: "cover4" });
  assert.equal(quarters.w.plays, false);
  assert.equal(quarters.line, null, "no single middle safety, no line");
  assert.equal(eyes.eyesLine(eyes.createEyesWatch(), keyboard.s, true), null);

  // The rule is the engine's: these are copies, and this fails when the engine's change.
  const cov = fs.readFileSync(path.join(ROOT, "qb", "js", "sim", "coverage.js"), "utf8");
  assert.match(cov, /const MOF_EYES_SHARE = 1 \/ 3;/);
  assert.equal(Number(/const MOF_COMMIT = ([\d.]+);/.exec(cov)[1]), eyes.EYES.commit);
  assert.equal(Number(/const MOF_BEAT = ([\d.]+);/.exec(cov)[1]), eyes.EYES.beat);
  assert.deepEqual(JSON.parse(/const JUMPS = new Set\((\[[^\]]+\])\)/.exec(cov)[1]).sort(), [...eyes.JUMPS].sort());
  assert.deepEqual(JSON.parse(/const DEEP_ROUTES = new Set\((\[[^\]]+\])\)/.exec(cov)[1]).sort(), [...eyes.DEEP_ROUTES].sort());
  assert.match(cov, /d\.ai\.expand < MOF_EYES_SHARE/);
  assert.match(cov, /d\.ai\.jumped = state\.byId\[state\.qbEyes\.id\];/);

  // The card shows it under the grade, the tape at the release, and the watch never runs on the tape's replay.
  const main = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "main.js"), "utf8");
  assert.match(main, /if \(!app\.replay\) watchEyes\(app\.eyesWatch, app\.state, dt\);/);
  assert.match(main, /eyes: \(s\) => eyesOf\(s\)/);
  assert.match(resultSrc("result-breakdown.js"), /h\("strong", \{ text: "Eyes" \}\), " ", e\.text/);
  assert.match(resultSrc("result-model.js"), /eyes: eyes && eyes\.card \?[^\n]*\n[\s\S]*order\.push\(reads, defense\)/, "above the coverage in the breakdown");
  assert.match(resultSrc("result.js"), /b\.title === "Release" \? host\.eyes\(s\) : null/);
  assert.match(main, /app\.eyesWatch = createEyesWatch\(\);/, "a new watch each snap");
});

// The Daily's shipped first snaps for a date (qb/data/first-snaps), falling back
// to drawing the date directly if it has rolled out of the shipped window.
async function shippedFirstOf(dateKey, book) {
  const file = path.join(ROOT, "qb", "data", "first-snaps", `${dateKey}.json`);
  if (fs.existsSync(file)) {
    const { unpack } = await load("js/app/first-snaps.js");
    return unpack(JSON.parse(fs.readFileSync(file, "utf8")).books[book]);
  }
  const { drawFirst } = await import(pathToFileURL(path.join(ROOT, "scripts", "qb-sim", "build-first-snaps.mjs")).href);
  return drawFirst(dateKey, book);
}

// A first snap kept as it was drawn (scripts/fixtures/first-snaps), for tests
// that replay one named play.
async function fixtureFirstOf(dateKey, book) {
  const { unpack } = await load("js/app/first-snaps.js");
  return unpack(JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "first-snaps", `${dateKey}.json`), "utf8")).books[book]);
}

test("the first snap's verdict is the engine's for this simulation and these options, and nothing else is trusted", async () => {
  const [fk, opt, { SIM_ID }, verdicts, { pack }] = await Promise.all([fp("first-key.js"), fp("options.js"), load("js/app/sim-id.js"), import(pathToFileURL(path.join(ROOT, "scripts", "qb-fp-first-verdicts.mjs")).href), load("js/app/first-snaps.js")]);
  assert.deepEqual({ ...opt.SNAP_OPTIONS }, OPTIONS, "the options first person plays under");
  assert.equal(opt.optionsMark(), "freeScramble=true,fullCall=true,playerEyes=false,protectionCalls=true,scramble=true,screenRules=true");
  assert.equal(opt.optionsMark({ ...OPTIONS, playerEyes: true }), opt.optionsMark(), "the key is the engine's read whoever works the eyes: one set of verdicts");
  assert.notEqual(opt.optionsMark({ ...OPTIONS, scramble: false }), opt.optionsMark());

  // The file as shipped: this simulation's, these options', the shipped first snaps' dates.
  const file = JSON.parse(fs.readFileSync(verdicts.VERDICTS_FILE, "utf8"));
  const dates = fs.readdirSync(path.join(ROOT, "qb", "data", "first-snaps")).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).map((f) => f.slice(0, 10)).sort();
  assert.equal(file.simId, SIM_ID);
  assert.equal(file.options, opt.optionsMark());
  assert.deepEqual(file.dates, dates);
  for (const x of file.replaced) assert.match(x, /^\d{4}-\d{2}-\d{2}:[a-z]+$/);
  assert.deepEqual(Object.keys(file.replacements), file.replaced, "each first snap replaced ships its replacement");
  const good = fk.readVerdicts(file);
  assert.ok(good, "the shipped file is used");
  // A spread of its dates keyed again here, and their replacements drawn again; CI does every date (qb-fp-first-verdicts.mjs --check).
  const repDate0 = file.replaced[0]?.split(":")[0];
  const spread = [...new Set([dates[0], ...(repDate0 ? [repDate0] : []), dates[dates.length - 1]])];
  assert.ok(spread.some((d) => file.replaced.some((x) => x.startsWith(`${d}:`))), "a replacement among them");
  assert.equal(verdicts.check(spread), spread.length);

  // Anything else is no verdict: he waits for the key as he always has.
  assert.equal(fk.readVerdicts({ ...file, simId: "another" }), null, "another simulation's");
  assert.equal(fk.readVerdicts({ ...file, options: opt.optionsMark({ ...OPTIONS, extra: true }) }), null, "other options'");
  assert.equal(fk.readVerdicts({ ...file, dates: "2026-12-13" }), null);
  assert.equal(fk.readVerdicts({ ...file, replaced: undefined }), null);
  assert.equal(fk.readVerdicts({ ...file, replacements: undefined }), null, "a file from before the replacements were shipped");
  assert.equal(fk.readVerdicts(null), null);
  assert.equal(await fk.loadVerdicts(async () => ({ ok: false })), null, "no file");
  assert.equal(await fk.loadVerdicts(async () => { throw new Error("offline"); }), null, "unreachable");
  assert.equal(await fk.loadVerdicts(async () => ({ ok: true, json: async () => { throw new SyntaxError("not JSON"); } })), null, "unreadable");
  assert.equal(await fk.loadVerdicts(null), null);
  const loaded = await fk.loadVerdicts(async (url, init) => (assert.match(String(url), /\/qb\/fp\/data\/first-snap-verdicts\.json$/), assert.equal(init.cache, "no-cache"), { ok: true, json: async () => file }));
  assert.deepEqual([...loaded.dates], dates);

  const v = { dates: new Set(["2026-12-13", "2026-12-14"]), replaced: new Set(["2026-12-14:reid"]) };
  assert.equal(fk.firstSnapVerdict(v, "2026-12-13", "reid"), "keeps");
  assert.equal(fk.firstSnapVerdict(v, "2026-12-14", "reid"), "replaced");
  assert.equal(fk.firstSnapVerdict(v, "2026-12-14", "mcvay"), "keeps");
  assert.equal(fk.firstSnapVerdict(v, "2026-12-15", "reid"), null, "a date the file doesn't cover");
  assert.equal(fk.firstSnapVerdict(null, "2026-12-13", "reid"), null);

  // Only a first snap known to keep its place starts at once; the flow waits for every other (snap-flow.js nextSnap).
  const game = (dateKey, playbook, snapOptions = OPTIONS) => ({ options: { dateKey, playbook, snapOptions } });
  const kept = game("2026-12-13", "reid");
  assert.equal(fk.startAtOnce(kept, v), true);
  assert.deepEqual(kept.keyed, [true]);
  for (const g of [game("2026-12-14", "reid"), game("2026-12-15", "reid"), game("2026-12-13", "reid", null)]) {
    assert.equal(fk.startAtOnce(g, v), false);
    assert.equal(g.keyed, undefined);
  }
  assert.equal(fk.startAtOnce(game("2026-12-13", "reid"), null), false, "no file: he waits");

  // A first snap on the list is handed to the flow as its replacement, keyed (newGame's firstSnap); anything else isn't.
  const [rep] = file.replaced;
  const [repDate, repBook] = rep.split(":");
  assert.deepEqual(Object.keys(file.replacements[rep]).sort(), ["book", "date", "options", "simId", "snap"]);
  assert.deepEqual([file.replacements[rep].simId, file.replacements[rep].date, file.replacements[rep].book, file.replacements[rep].options], [SIM_ID, repDate, repBook, opt.optionsMark()], "each replacement says what it was drawn for");
  const keyboard = { ...OPTIONS, playerEyes: false };
  const handed = fk.firstSnapFor(good, repDate, repBook, keyboard);
  assert.ok(handed && handed.replaced && handed.analysis.bestId, `${rep}: its replacement, keyed`);
  assert.deepStrictEqual(fk.firstSnapFor(good, repDate, repBook, { ...OPTIONS, playerEyes: true }), handed, "the same for the mouse: the key is the engine's read");
  const { PLAYBOOK_ORDER } = await sim("playbooks.js");
  const stays = PLAYBOOK_ORDER.find((book) => !file.replaced.includes(`${repDate}:${book}`));
  assert.equal(fk.firstSnapFor(good, repDate, stays, keyboard), null, "not for a first snap that keeps its place");
  assert.equal(fk.firstSnapFor(null, repDate, repBook, keyboard), null, "nor with no file");
  assert.equal(fk.firstSnapFor({ ...good, replacements: {} }, repDate, repBook, keyboard), null, "nor with no replacement for it: the flow draws it");
  assert.equal(fk.firstSnapFor({ ...good, replacements: { [rep]: { ...file.replacements[rep], snap: pack({ replaced: true, analysis: null }) } } }, repDate, repBook, keyboard), null, "nor with one that has no key");

  // The ball isn't snapped before the key is there: the press and the bench's own snap both ask.
  assert.equal(fk.keyIsHere({ scenario: { analysis: null } }), false);
  assert.equal(fk.keyIsHere({ scenario: null }), false);
  assert.equal(fk.keyIsHere({ scenario: { analysis: { bestId: "o_X" } } }), true);
  // Nor before the key under a call of his at the line is there (the flow's keyPending, while which the football holds): then the press is kept by the flow and fired when the key lands.
  const keying = { keyPending: () => true };
  const idle = { keyPending: () => false };
  assert.equal(fk.keyIsHere({ scenario: { analysis: { bestId: "o_X" } } }, keying), false);
  assert.equal(fk.keyIsHere({ scenario: { analysis: { bestId: "o_X" } } }, idle), true);
  assert.equal(fk.keyIsHere({ scenario: { analysis: null } }, idle), false);
  assert.deepEqual([fk.snapIsKept(keying), fk.snapIsKept(idle), fk.snapIsKept(null)], [true, false, false]);
  const main = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "main.js"), "utf8");
  assert.equal((main.match(/flow\.doSnap\(\)/g) || []).length, 2, "two places snap the ball");
  assert.match(main, /if \(s\.phase === "presnap"\) return keyIsHere\(app, flow\) \|\| snapIsKept\(flow\) \? flow\.doSnap\(\) : undefined;/);
  assert.match(main, /bench\.wait <= 0 && keyIsHere\(app, flow\)\) \{\s*flow\.doSnap\(\);/);
  assert.ok(!/keyIsHere\(app\)/.test(main), "every question about the key asks the flow too");
  assert.match(main, /if \(!verdictsIn\) \{\s*showLoading\("Building today's five…"\);\s*await Promise\.race\(\[verdictsRead, new Promise\(\(r\) => setTimeout\(r, VERDICTS_WAIT_MS\)\)\]\);\s*\}\s*return flow\.newGame\(\{ dateKey: day, gameOptions: \{ snapOptions \}, firstSnap: firstSnapFor\(verdicts, day, flow\.currentBook\(\), snapOptions\) \}\)/, "the page reads the verdicts before it starts a game (behind the loading box, with a cap), and hands a replacement drawn under the game's own options to the flow");
  // Every call at the line goes through the flow, which keys it: first person makes no key of its own.
  assert.ok(!/\bcommand\(s, \{ type: "(kill|audible|maxProtect|hardCount|dummy)"/.test(main), "no call at the line made past the flow");
  assert.ok(!/oracle\.analyze\(/.test(main), "and no key asked for here");
});

test("started at once or after its key, the first snap is the same game", async () => {
  const [{ createSnapFlow }, { createGameEvents }, { createOracle }, { playSnap }, fk] = await Promise.all([load("js/app/snap-flow.js"), load("js/app/game-events.js"), load("js/app/oracle-client.js"), import(pathToFileURL(path.join(ROOT, "scripts", "qb-sim", "flow-player.mjs")).href), fp("first-key.js")]);
  const dates = fs.readdirSync(path.join(ROOT, "qb", "data", "first-snaps")).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).map((f) => f.slice(0, 10)).sort();
  const spread = [dates[1], dates[Math.floor(dates.length / 2)], dates[dates.length - 2]];
  const file = fk.readVerdicts(JSON.parse(fs.readFileSync(path.join(ROOT, "qb", "fp", "data", "first-snap-verdicts.json"), "utf8")));
  // A flow as the page builds it (the page's oracle client, inline here), on the date's shipped first snap; `atOnce` is first person's gameReady.
  async function start(dateKey, book, atOnce) {
    const first = await shippedFirstOf(dateKey, book);
    const app = { paused: true, frames: [], replay: null, eventsSeen: 0, lastPhase: null, lastEntry: null };
    let now = 0;
    const timers = new Map();
    let next = 1;
    const clock = { now: () => now, later: (fn, ms) => (timers.set(next, { at: now + ms, fn }), next++), cancel: (h) => timers.delete(h), advance(ms) { now += ms; for (const [h, tm] of [...timers]) if (tm.at <= now) (timers.delete(h), tm.fn()); } };
    const seen = { loading: [], startedAtOnce: false };
    const ui = new Proxy({}, { get: (_, k) => (k === "radio" ? ui : k === "loading" ? (text) => seen.loading.push(text) : k === "gameReady" ? (game) => (seen.startedAtOnce = atOnce ? fk.startAtOnce(game, file) : false) : () => {}) });
    const flow = createSnapFlow({ app, events: createGameEvents(), oracle: { ...createOracle(), daily: async () => first }, prefs: { playbook: book }, savePrefs() {}, tendencies: { observe() {}, finishDaily() {} }, dateKey, ui, clock });
    await flow.newGame({ dateKey, gameOptions: { snapOptions: { ...OPTIONS, playerEyes: false } } });
    return { app, flow, clock, seen };
  }
  const { PLAYBOOK_ORDER } = await sim("playbooks.js");
  let atOnce = 0;
  for (const dateKey of spread) {
    for (const book of PLAYBOOK_ORDER) {
      const where = `${book} ${dateKey}`;
      const waits = await start(dateKey, book, false);
      assert.deepEqual(waits.seen.loading.filter((t) => /^Reading/.test(t)), ["Reading the defense…"], `${where}: without the verdict he waits for the key`);
      const quick = await start(dateKey, book, true);
      const verdict = fk.firstSnapVerdict(file, dateKey, book);
      assert.equal(quick.seen.startedAtOnce, verdict === "keeps", where);
      if (verdict === "keeps") {
        atOnce++;
        assert.deepEqual(quick.seen.loading.filter((t) => /^Reading/.test(t)), [], `${where}: no wait before the huddle`);
        assert.ok(quick.app.state && quick.app.state.phase === "presnap", `${where}: in the huddle at once`);
        assert.equal(fk.keyIsHere(quick.app), false, `${where}: and the key still to come, so the ball can't be snapped yet`);
      }
      // The same throw either way: the key's read at its moment.
      const a = await playSnap(waits, 0, 18);
      const b = await playSnap(quick, 0, 18);
      assert.ok(fk.keyIsHere(quick.app), `${where}: the key is there by the snap`);
      assert.deepStrictEqual(b.an, a.an, `${where}: the same key`);
      assert.deepEqual(b.s.result, a.s.result, `${where}: the same play`);
      assert.deepEqual(quick.app.lastEntry.grade, waits.app.lastEntry.grade, `${where}: the same card`);
      assert.equal(!!quick.app.scenario.replaced, !!waits.app.scenario.replaced, where);
      assert.equal(quick.app.scenario.concept, waits.app.scenario.concept, where);
    }
  }
  assert.ok(atOnce >= 12, `most first snaps start at once (${atOnce} of 15)`);
});

test("a first snap on the list starts at once on its shipped replacement, the same game as the replacement drawn in the page: the same snap, key, result and card, with the keyboard and the mouse", async () => {
  const [{ flowFor, playSnap }, fk, { createGame }, { dailyRequest }] = await Promise.all([import(pathToFileURL(path.join(ROOT, "scripts", "qb-sim", "flow-player.mjs")).href), fp("first-key.js"), sim("game.js"), load("js/app/daily-request.js")]);
  const file = fk.readVerdicts(JSON.parse(fs.readFileSync(path.join(ROOT, "qb", "fp", "data", "first-snap-verdicts.json"), "utf8")));
  const [rep] = file.replaced;
  const [dateKey, book] = rep.split(":");
  // The whole Daily, as the worker draws it: the replacement drawn in the page avoids the concepts of the other four.
  const { knobs, options } = dailyRequest(dateKey, book);
  const whole = createGame("daily", knobs, options);
  const daily = { scenarios: whole.scenarios, weather: whole.weather };
  const recorder = (loading) => new Proxy({}, { get: (_, k) => (k === "radio" ? recorder(loading) : k === "loading" ? (t) => loading.push(t) : () => {}) });
  for (const playerEyes of [false, true]) {
    const where = `${rep} ${playerEyes ? "mouse" : "keyboard"}`;
    const snapOptions = { ...OPTIONS, playerEyes };
    const waits = { loading: [] };
    waits.h = await flowFor({ daily, dateKey, book, gameOptions: { snapOptions }, ui: recorder(waits.loading) });
    for (let i = 0; i < 20000 && !waits.h.app.state; i++) await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(waits.loading.filter((t) => /^Reading/.test(t)), ["Reading the defense…"], `${where}: drawn in the page, he waits for it`);
    const quick = { loading: [] };
    quick.h = await flowFor({ daily, dateKey, book, gameOptions: { snapOptions }, ui: recorder(quick.loading), firstSnap: fk.firstSnapFor(file, dateKey, book, snapOptions) });
    assert.ok(quick.h.app.state && quick.h.app.state.phase === "presnap", `${where}: shipped, in the huddle at once`);
    assert.deepEqual(quick.loading.filter((t) => /^Reading/.test(t)), [], `${where}: with no wait`);
    assert.ok(waits.h.app.scenario.replaced && quick.h.app.scenario.replaced, where);
    assert.deepStrictEqual(quick.h.app.scenario, waits.h.app.scenario, `${where}: the same snap, its key included`);
    const a = await playSnap(waits.h, 0, 12);
    const b = await playSnap(quick.h, 0, 12);
    assert.ok(a.rd, `${where}: the key's answer thrown`);
    assert.deepStrictEqual(b.an, a.an, `${where}: the same key`);
    assert.deepStrictEqual(b.s.result, a.s.result, `${where}: the same play`);
    assert.deepStrictEqual(structuredClone(quick.h.app.lastEntry), structuredClone(waits.h.app.lastEntry), `${where}: the same card`);
  }
});

test("a replacement is handed only when it was drawn by this simulation, for this date and book, under the game's own options: anything else hands nothing, and the flow draws the snap in the page as it does today", async () => {
  const [{ flowFor }, fk, opt, { createGame }, { dailyRequest }, { createOracle }, { unpack }, { PLAYBOOK_ORDER }] = await Promise.all([import(pathToFileURL(path.join(ROOT, "scripts", "qb-sim", "flow-player.mjs")).href), fp("first-key.js"), fp("options.js"), sim("game.js"), load("js/app/daily-request.js"), load("js/app/oracle-client.js"), load("js/app/first-snaps.js"), sim("playbooks.js")]);
  const raw = JSON.parse(fs.readFileSync(path.join(ROOT, "qb", "fp", "data", "first-snap-verdicts.json"), "utf8"));
  const file = fk.readVerdicts(raw);
  const [rep] = file.replaced;
  const [dateKey, book] = rep.split(":");
  const entry = file.replacements[rep];
  const shipped = unpack(entry.snap);
  const snapOptions = { ...OPTIONS, playerEyes: false };
  const misfiled = (change) => ({ ...file, replacements: { ...file.replacements, [rep]: { ...entry, ...change } } });
  const stays = PLAYBOOK_ORDER.find((b) => !file.replaced.has(`${dateKey}:${b}`));
  const uncovered = "2020-01-01";
  assert.ok(!file.dates.has(uncovered));
  assert.deepStrictEqual(fk.firstSnapFor(file, dateKey, book, snapOptions), shipped, "the shipped one is handed");

  // Off his date-book, or under other options, nothing is handed.
  assert.equal(fk.firstSnapFor(file, dateKey, book, { ...OPTIONS, scramble: false }), null, "a game under other options");
  assert.equal(fk.firstSnapFor(file, dateKey, book, null), null, "a game with no options of its own (QB1's)");
  assert.equal(fk.firstSnapFor(file, dateKey, book), null, "a call that doesn't say the game's options");
  assert.equal(fk.firstSnapFor(file, uncovered, book, snapOptions), null, "another date, one the file doesn't cover");
  assert.equal(fk.firstSnapFor(file, dateKey, stays, snapOptions), null, "another book, one whose first snap keeps its place");

  // On his date-book, anything but this simulation's replacement for it under these options hands nothing, and the flow draws it in the page.
  const { knobs, options } = dailyRequest(dateKey, book);
  const whole = createGame("daily", knobs, options);
  const daily = { scenarios: whole.scenarios, weather: whole.weather };
  const recorder = (loading) => new Proxy({}, { get: (_, k) => (k === "radio" ? recorder(loading) : k === "loading" ? (t) => loading.push(t) : () => {}) });
  const stale = {
    "a file under a stale mark": fk.readVerdicts({ ...raw, simId: "0000000000000000" }),
    "a replacement under a stale mark": misfiled({ simId: "0000000000000000" }),
    "a replacement drawn under other options": misfiled({ options: opt.optionsMark({ ...OPTIONS, scramble: false }) }),
    "a replacement filed for another date": misfiled({ date: uncovered }),
    "a replacement filed for another book": misfiled({ book: stays }),
  };
  for (const [why, verdicts] of Object.entries(stale)) {
    const handed = fk.firstSnapFor(verdicts, dateKey, book, snapOptions);
    assert.equal(handed, null, `${why}: nothing handed`);
    const oracle = createOracle();
    const asked = [];
    const loading = [];
    const h = await flowFor({ daily, dateKey, book, gameOptions: { snapOptions }, ui: recorder(loading), keys: { replace: (g, i, o) => (asked.push(i), oracle.replace(g, i, o)) }, firstSnap: handed });
    for (let i = 0; i < 20000 && !h.app.state; i++) await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(loading.filter((t) => /^Reading/.test(t)), ["Reading the defense…"], `${why}: he waits while it is drawn, as today`);
    assert.equal(asked[0], 0, `${why}: the first snap's replacement drawn in the page`);
    assert.deepStrictEqual(h.app.scenario, shipped, `${why}: the same snap as the one shipped`);
  }

  // Unpacked afresh for each game: the flow copies the handed snap shallowly, so its key is that game's alone.
  const one = await flowFor({ daily, dateKey, book, gameOptions: { snapOptions }, firstSnap: fk.firstSnapFor(file, dateKey, book, snapOptions) });
  const its = one.app.game.scenarios[0].analysis;
  its.bestId = "o_nobody";
  its.reads.length = 0;
  const next = fk.firstSnapFor(file, dateKey, book, snapOptions);
  assert.notEqual(next.analysis, its);
  assert.deepStrictEqual(next, shipped, "the next game's is as shipped");
});

test("his max protect is a play call: over a key that didn't ask for it the snap is held for the key under it, and what reads the key at the line reads that one", async () => {
  const [{ flowFor }, fk, { answerReads, keyFits }] = await Promise.all([import(pathToFileURL(path.join(ROOT, "scripts", "qb-sim", "flow-player.mjs")).href), fp("first-key.js"), sim("engine.js")]);
  const frame = (h) => (h.clock.advance(1000 / 60), h.flow.tick(1 / 60, h.clock.now()), h.flow.pumpEvents());
  const idle = () => new Promise((r) => setTimeout(r, 0));
  // Johnson, Jan 28, first snap, at the line with its own key in: a call whose answer is the tight end, and whose key doesn't ask for max protect.
  async function atTheLine() {
    const h = await flowFor({ daily: await fixtureFirstOf("2027-01-28", "johnson"), dateKey: "2027-01-28", book: "johnson", gameOptions: { snapOptions: { ...OPTIONS, playerEyes: false } } });
    for (let i = 0; i < 5000 && !(h.app.state && h.app.scenario.analysis); i++) await idle();
    for (let i = 0; i < 2400 && !(h.app.flow && h.app.flow.stage === "line"); i++) {
      if (h.app.huddle) h.flow.skipAhead();
      frame(h);
    }
    assert.equal(h.app.flow.stage, "line");
    return h;
  }
  const h = await atTheLine();
  const { app, flow } = h;
  const s = app.state;
  const own = s.analysis;
  const answer = s.byId[own.bestId];
  assert.ok(!(own.calls && own.calls.protection === "max") && answer.pos === "TE" && answer.routeKey !== "block", "the key's answer is the tight end, out in his route");
  assert.ok(fk.keyIsHere(app, flow) && !fk.snapIsKept(flow));

  assert.ok(flow.act({ type: "maxProtect" }) && s.maxProtect);
  assert.deepEqual(s.callsMade.map(({ type, on }) => [type, on]), [["maxProtect", true]], "recorded as a play call");
  assert.equal(answer.routeKey, "block", "his call keeps the answer in to block");
  // The page's gate: no key to snap on yet, and the press is kept by the flow (the button's "Reading the defense… snap held").
  assert.ok(!fk.keyIsHere(app, flow) && fk.snapIsKept(flow) && !keyFits(s));
  const clock = s.playClock;
  for (let i = 0; i < s.snapCount; i++) flow.doSnap();
  for (let i = 0; i < 30; i++) frame(h);
  assert.ok(s.phase === "presnap" && s.playClock === clock && app.keying.huts === s.snapCount, "the football and the play clock hold, and his count is kept");
  for (let i = 0; i < 20000 && flow.keyPending(); i++) await idle();
  // The key in force is the one made under his call. Its answers are men out in routes, never the man he kept in.
  assert.ok(fk.keyIsHere(app, flow) && !fk.snapIsKept(flow));
  assert.ok(keyFits(s) && s.keyUnderCalls && s.calledKey === own && s.analysis !== own);
  assert.ok(!s.analysis.reads.some((r) => r.id === answer.id), "the man kept in is no read of it");
  for (const r of answerReads(s)) assert.notEqual(s.byId[r.id].routeKey, "block", `${r.id} is out in a route`);
  for (let i = 0; i < 600 && s.phase === "presnap"; i++) frame(h);
  assert.equal(s.phase, "live", "and the kept count snaps the ball");

  // Made and taken back: the snap's own key is in force again, and nothing holds.
  const back = await atTheLine();
  const key = back.app.state.analysis;
  assert.ok(back.flow.act({ type: "maxProtect" }) && back.flow.act({ type: "maxProtect" }) && !back.app.state.maxProtect);
  assert.ok(fk.keyIsHere(back.app, back.flow) && !fk.snapIsKept(back.flow) && back.app.state.analysis === key && !back.app.state.keyUnderCalls);
});

test("the quality scaler steps down when frames run long and climbs back when they don't", async () => {
  const { createGovernor, createMeter } = await fp("perf.js");
  const g = createGovernor({ levels: 7 });
  const run = (ms, gap) => {
    for (let t = 0; t < ms; t += gap) g.tick(gap);
  };
  run(3000, 16.7);
  assert.equal(g.level, 0, "a steady 60 stays at full quality");
  assert.equal(g.tick(4000), false, "a tab switch is not a slow frame");
  for (let t = 0; t < 3000; t += 33.4) g.tick(33.4 - 4 * g.level);
  assert.ok(g.level >= 2, `30 fps steps down when that shortens frames (level ${g.level})`);
  const low = g.level;
  run(30000, 16.7);
  assert.ok(g.level < low, "a calm stretch steps back up");
  run(60000, 40);
  assert.equal(g.level, 6, "and it stops at the last level");
  const fixed = createGovernor({ start: 2, enabled: false, levels: 7 });
  for (let i = 0; i < 400; i++) fixed.tick(50);
  assert.equal(fixed.level, 2, "a fixed quality stays put");
  const m = createMeter(100);
  for (let i = 0; i < 99; i++) m.add(16.7, 0.5);
  m.add(50, 2);
  assert.equal(m.summary().hitches, 1);
});

test("first person draws with the shared world and keeps no football of its own", () => {
  const dir = path.join(ROOT, "qb", "fp", "js");
  const files = fs.readdirSync(dir, { withFileTypes: true }).filter((f) => f.isFile()).map((f) => f.name);
  assert.deepEqual(files.sort(), ["broadcast.js", "eyes.js", "first-key.js", "incompletion-tail.js", "line.js", "main.js", "options.js", "perf.js", "picture-next.js", "picture.js", "play-card.js", "pocket.js", "resume.js", "screen-practice.js", "situation-words.js", "view.js", "yardage.js"], "no renderer, game flow or cards of its own");
  // Folders hold the modules of each part of the interface; the same rules hold there.
  const src = Object.fromEntries(fs.readdirSync(dir, { recursive: true }).filter((f) => fs.statSync(path.join(dir, f)).isFile()).map((f) => [f, fs.readFileSync(path.join(dir, f), "utf8")]));
  assert.match(src["picture.js"], /from "\.\.\/\.\.\/js\/gameday\/world\.js"/, "the picture is the Gameday world");
  for (const [name, text] of Object.entries(src)) {
    // The engine's state is read, never written: the football changes only through command().
    assert.ok(!/\b(s|state)\.(auto|slide|mikeId|moveInput|escapeDir|tucked|scramble|qbEyes|throwQueue|counted)\s*=[^=]/.test(text), `${name} writes engine state`);
    // The one exception is the helmet frame's own 2D canvas, painted once.
    const own = name === path.join("hud", "frame-bitmap.js") ? text.replace('el.getContext("2d")', "") : text;
    assert.ok(!/getContext\(/.test(own), `${name}: the world owns the canvas`);
  }
  // The voices, the call language and the code words are the shared ones.
  assert.match(src["main.js"], /from "\.\.\/\.\.\/js\/sim\/audible-codes\.js"/);
  assert.match(src["main.js"], /from "\.\.\/\.\.\/js\/app\/sound-wiring\.js"/);
  assert.match(src["main.js"], /snapOptions = \{ \.\.\.SNAP_OPTIONS, playerEyes: true \}/);
  assert.ok(!/KNOBS\.rhythmWidth/.test(src["main.js"]), "no base rhythm-bar override");
  // Where the mouse sends his eyes with nobody under it is worked with the simulation's own cos and sin, so the
  // same look is the same command on every engine.
  assert.match(src["main.js"], /import \{ cos, sin \} from "\.\.\/\.\.\/js\/sim\/math\.js";/);
  assert.ok(!/type: "look"[^\n]*Math\./.test(src["main.js"]), "no look command from the engine's own math");
  assert.match(src["options.js"], /SNAP_OPTIONS = Object\.freeze\(\{ protectionCalls: true, scramble: true, fullCall: true, freeScramble: true, screenRules: true \}\)/);
  // The game flow and the cards are the main game's.
  assert.match(src["main.js"], /createSnapFlow\(/);
  assert.match(src["main.js"], /from "\.\.\/\.\.\/js\/ui\/panels\.js"/);
  for (const own of ["recordSnap", "advanceFlow", "createFlow", "gradeSnap", "step("]) assert.ok(!src["main.js"].includes(own), `main.js runs its own ${own}`);
  // The flow keys the snaps under first person's options, on the clock it is given, and says how far past the last step the picture is.
  assert.match(src["main.js"], /oracle: createOracle\(\{ onDemand: true \}\),/, "the oracle goes to the flow as it is");
  assert.match(src["main.js"], /gameOptions: \{ snapOptions \}/);
  assert.match(src["main.js"], /\n  clock,\n/, "the flow runs on first person's clock");
  assert.match(src["main.js"], /flow\.lead/);
  for (const own of [".analyze(", "analysis: null", "Lion! Lion!"]) assert.ok(!src["main.js"].includes(own), `main.js keeps its own ${own}`);
  // The teach tape and looping All-22 replay are drawn from what the flow says they are showing, and a give's result waits for the run the flow plays.
  assert.match(src["main.js"], /app\.replay \? flow\.tape : flow\.loopTape/, "the world poses the tape from flow.tape / flow.loopTape");
  assert.ok(!src["main.js"].includes("_replayBallAir"), "the tape's phase comes from the flow");
  assert.match(src["main.js"], /if \(app\.runFilm\) return flow\.skipFilm\(\);/, "while a give's run plays, the main press skips it");
  assert.match(src["main.js"], /"Skip the run"/);
  // The grade is the engine's: the play grade on the dots and the lower third, the day grade and its ceiling on the end screen, and no score of first person's own.
  assert.match(src["main.js"], /mark\(x\.grade\.play\)/);
  assert.match(resultSrc("result-model.js"), /playText\(num\(play\) \? play : null\)/);
  assert.match(src["main.js"], /gameGrade\(g\)/);
  assert.match(src["main.js"], /dayCeiling\(/);
  assert.ok(!/grade\.total|\.score\b|grade\.parts/.test(src["main.js"]), "nothing left of the 200-point score");
  // A snap pressed during a called motion is armed, as in the main game.
  assert.match(src["main.js"], /snapArmed\(s\)/);
  assert.match(src["main.js"], /"Snap armed"/);
  // Leaving the pocket is timed at the press that opened the choice: the engine's decidedAt on escape and run.
  assert.match(src["main.js"], /openChoice\(app\.pocket, s\.t\)/);
  assert.match(src["main.js"], /type: "escape", dir: -1, decidedAt: at \}.*type: "run", decidedAt: at \}/);
  // The players are the world's (the modeled character, with the ones drawn in code as its last rung), and its credit lines show on the menu.
  assert.match(src["picture.js"], /createWorld\(canvas, \{ antialias, small, sidelines, players, motion, calmCrowd, vibrant, cheerCrowd, finePoles: !antialias, \.\.\.\(weight \? \{ weight \} : \{\}\) \}\)/);
  assert.match(src["main.js"], /const small = Math\.min\(window\.innerWidth, window\.innerHeight\) < 600;/, "phone-size check matches QB1 (short side under 600)");
  assert.match(src["main.js"], /antialias: aaParam !== null \? aaParam !== "0" : \(window\.devicePixelRatio \|\| 1\) < 2,/, "antialiasing turns off on dense screens (dpr >= 2) unless ?aa is set");
  assert.match(src["main.js"], /small,\n\s*sidelines: true,/, "first person takes phone small savings while keeping sideline benches and people");
  assert.match(src["picture.js"], /\{ rung: 3, ratio: 1 \},\n  \{ rung: BOTTOM, ratio: 1 \},/, "below the far copies comes the rung with the players drawn in code, then fewer pixels");
  assert.match(src["picture.js"], /export \{ CREDITS \}/);
  // The world keeps other men's bodies this far from the eyes of the player the camera is in; a lens that starts further out than that would cut into them.
  const room = Number(/const LENS = \{ room: ([\d.]+)/.exec(fs.readFileSync(path.join(ROOT, "qb", "js", "gameday", "captured.js"), "utf8"))[1]);
  const near = Number(/world\.camera\(\{[^}]*near: ([\d.]+)/.exec(src["picture.js"])[1]);
  // The result banner is centred in the field the card leaves open, not under the card.
  const css = fs.readFileSync(path.join(ROOT, "qb", "fp", "fp.css"), "utf8");
  const side = /\.fp-side \{[^}]*width: ([^;]+);/.exec(css)[1];
  assert.ok(css.includes(`.fp-stage:has(.fp-side:not([hidden])) .banner {\n  right: calc(${side} + var(--s4));`), "the banner stops where the card starts");
  // The result banner stays in the stands above the horizon, and the pre-snap
  // bark toast clears the far end-zone videoboard (bottom <= 24.2vh) at every height.
  const banner = /\.fp \.banner \{([^}]*)\}/.exec(css)[1];
  const top = Number(/padding-top: (\d+)px/.exec(banner)[1]);
  const barkMatch = /\.fp \.toast \{\s*top: max\((\d+)px,\s*([\d.]+)vh\)/.exec(css);
  assert.ok(barkMatch, "the bark toast uses a responsive max(px, vh) top offset below the videoboard");
  const barkMinPx = Number(barkMatch[1]);
  const barkVh = Number(barkMatch[2]);
  assert.ok(/place-items: start center/.test(banner) && top + 44 < 0.42 * 600, `the banner starts at ${top}px and stays high over the horizon of a window 600px high`);
  assert.ok(barkMinPx >= 130 && barkVh >= 25 && barkVh <= 30, `the bark toast sits at max(${barkMinPx}px, ${barkVh}vh): below the videoboard and above the horizon`);
  assert.ok(near > 0 && near < room, `the camera's near distance (${near} yd) stays under the room the world keeps round his eyes (${room} yd)`);
  assert.match(src["main.js"], /CREDITS\.map\(/, "the menu shows the credits the model and the motion ask for");
  // The facemask is an SVG, which has no `hidden` property: it goes by class.
  assert.ok(!/helmetEl\.hidden/.test(src["main.js"]) && /\.fp-helmet\.off/.test(fs.readFileSync(path.join(ROOT, "qb", "fp", "fp.css"), "utf8")), "the film camera drops the facemask");
  // The play card shows the offense's routes, letters, and read order (never defense, coverage, blitz, or tips).
  const playCode = src["play-card.js"].replace(/\/\/.*$/gm, "");
  assert.ok(
    !/\b(defense|coverage|shell|blitz|mikeId|keyNote|gloss|hot)\b/.test(playCode),
    "play-card.js stays strictly offense-only with no defense or coverage info"
  );
  assert.match(src["main.js"], /code === "Tab" && s\.phase === "presnap"/, "Tab holds the wristband open before the snap");
  assert.match(src["main.js"], /code === "KeyW".*togglePlayCard\(\)/, "W toggles the wristband before the snap");
  assert.match(src["main.js"], /btn\("Play", null, \(\) => togglePlayCard\(\)/, "mouse users have a Play button in the huddle and at the line");
  // Broadcast lines stay off on the grass by default in helmet view, with a switch to bring them back and down & distance kept in the HUD.
  assert.match(src["main.js"], /lines: showLines\(\)/, "world draw receives the broadcast lines switch");
  assert.match(src["main.js"], /if \(code === "KeyL"\) return toggleLines\(\);/, "L key toggles broadcast lines");
  assert.match(src["main.js"], /label: "Broadcast lines"/, "the settings include the broadcast lines switch");
  assert.match(src["main.js"], /h\("span", \{ class: "dd", text: sit\.dd \}\), h\("span", \{ text: sit\.spot \}\)/, "down and distance stay in the HUD scorebug");
});

test("the wristband opens only before the snap, clips routes cleanly, and shows only the offense's play", async () => {
  const { createPlayCard, playDiagram, clipRoute } = await fp("play-card.js");
  const { command } = await sim("engine.js");
  const { createGame, startSnap, nextScenario } = await sim("game.js");
  const { KNOBS } = await sim("knobs.js");
  const { SNAP_OPTIONS } = await fp("options.js");

  const snapFor = (playbook, dateKey = "2026-12-13") => {
    const game = createGame("daily", KNOBS, { dateKey, playbook, snapOptions: SNAP_OPTIONS });
    const scenario = nextScenario(game);
    return { scenario, state: startSnap(game, scenario) };
  };

  // Hold / toggle / close state machine (defaults open before the snap).
  const card = createPlayCard();
  const pre = { phase: "presnap" };
  const live = { phase: "live" };
  assert.equal(card.isOpen(pre), true, "open by default before the snap");
  assert.equal(card.isOpen(live), false, "never open once the ball is snapped");
  card.close();
  assert.equal(card.isOpen(pre), false, "Esc or close hides it");
  card.hold(true);
  assert.equal(card.isOpen(pre), true, "Tab hold opens it presnap");
  assert.equal(card.isOpen(live), false, "never open once the ball is snapped");
  card.hold(false);
  assert.equal(card.isOpen(pre), false, "releasing Tab closes an unpinned card");
  card.toggle();
  assert.equal(card.isOpen(pre), true, "W or Play pins it open");
  card.hold(true);
  card.hold(false);
  assert.equal(card.isOpen(pre), true, "releasing Tab keeps a pinned card open");
  card.close();
  assert.equal(card.isOpen(pre), false, "Esc or snap closes it");
  card.open();
  assert.equal(card.isOpen(pre), true, "open() restores pinned open state for new snaps");

  // Clipping deep routes keeps the true stem direction inside the card window.
  const clipped = clipRoute(
    [
      { x: 10, y: 25 },
      { x: 10, y: 35 },
      { x: 18, y: 55 },
    ],
    45
  );
  assert.equal(clipped.length, 3);
  assert.equal(clipped[2].y, 45);
  assert.equal(clipped[2].x, 14, "linear interpolation along the stem at maxY");

  // Full pass play, motion, kill, audible, max protect, and headset cut.
  const { state: s, scenario } = snapFor("mccarthy");
  const base = playDiagram(s, scenario);
  assert.equal(base.linemen.length, 5, "all five offensive linemen are drawn");
  assert.equal(base.linemen.filter((o) => o.center).length, 1, "the center is marked");
  assert.equal(base.skills.length, 5, "all five skill players have assignments");
  assert.deepEqual(
    base.words.map((w) => w.text),
    s.call.filter((tk) => !(tk.kind === "tag" && /^Hot\s/.test(tk.text))).map((tk) => tk.text),
    "the playcall appears in the coordinator's own words without hot-route alerts"
  );
  assert.ok(!base.words.some((w) => /^Hot\s/.test(w.text)), "wristband strips Hot alert tags");
  for (const sk of base.skills) {
    assert.ok(sk.route.length >= 2, `${sk.label} has a drawn route or block`);
    for (const pt of sk.route) assert.ok(pt.y <= base.maxY + 1e-6, `${sk.label} stays inside the card`);
    assert.ok(!("hot" in sk), "no hot-alert leak on any skill entry");
  }
  assert.ok(base.skills.some((sk) => sk.readNum === 1), "play card exposes read order for the offense's progression");
  const blob = JSON.stringify(base);
  assert.ok(!blob.includes(s.coverage), "diagram never leaks the coverage name");
  if (s.motionMan) assert.ok(base.skills.some((sk) => sk.motion.length >= 2), "called motion is shown on the diagram");

  // Max protect updates tags and assignments cleanly.
  command(s, { type: "set" });
  assert.equal(command(s, { type: "maxProtect" }), true);
  const mp = playDiagram(s, scenario);
  assert.ok(mp.tags.includes("Max protect"), "Max protect tag appears on the card");
  assert.ok(mp.skills.some((sk) => sk.kind === "block"), "protection shows blocking assignments");

  // Headset cut truncates the call words to what got through before 15 seconds.
  const cut = playDiagram({ ...s, headsetCut: true }, scenario);
  assert.ok(cut.words.some((w) => w.kind === "cut"), "headset cut is reflected on the call strip");

  // Kill updates the diagram to the second play.
  const { state: s2, scenario: sc2 } = snapFor("shanahan");
  command(s2, { type: "set" });
  const beforeTitle = playDiagram(s2, sc2).title;
  if (!s2.headsetCut && command(s2, { type: "kill" })) {
    const killed = playDiagram(s2, sc2);
    assert.ok(killed.tags.includes("Kill"), "Kill tag shows after killing the play");
    assert.ok(killed.title !== beforeTitle || killed.skills.length === 5, "diagram rebuilds for the killed play");
  }

  // Audible updates the diagram to the audibled concept.
  const { state: s3, scenario: sc3 } = snapFor("mccarthy");
  command(s3, { type: "set" });
  const aud = s3.audibles && s3.audibles[0];
  assert.ok(aud, "snap has an audible to test");
  assert.equal(command(s3, { type: "audible", concept: aud }), true);
  const afterAud = playDiagram(s3, sc3);
  assert.ok(afterAud.tags.includes("Audible"), "Audible tag shows after audibling");
  assert.ok(afterAud.skills.every((sk) => sk.route.length >= 2), "audibled play draws every skill assignment");
});

test("broadcast lines default off in helmet view, on in film view, and switch back on cleanly", async () => {
  const { linesShown } = await fp("options.js");
  assert.equal(linesShown("helmet", undefined, null), false, "off by default in the helmet view");
  assert.equal(linesShown("helmet", false, null), false, "stays off when preference is false");
  assert.equal(linesShown("helmet", true, null), true, "switch brings the lines back in the helmet view");
  assert.equal(linesShown("sky", undefined, null), true, "film camera keeps broadcast lines on by default");
  assert.equal(linesShown("helmet", false, "1"), true, "URL ?lines=1 overrides off");
  assert.equal(linesShown("helmet", false, "on"), true, "URL ?lines=on overrides off");
  assert.equal(linesShown("sky", true, "0"), false, "URL ?lines=0 turns lines off");
  assert.equal(linesShown("sky", true, "off"), false, "URL ?lines=off turns lines off");
});

test("playtest broken fixes: under-center framing, bootleg pocketMoves, jet wristband route, protectionLine on sack, HUD & Teach Tape", async () => {
  const [v, { pocketMoves }, { playDiagram }, line] = await Promise.all([fp("view.js"), fp("pocket.js"), fp("play-card.js"), fp("line.js")]);
  const { createSnap, command, step, readyToSnap } = await sim("engine.js");
  const { KNOBS } = await sim("knobs.js");

  // Broken #1 & NEW-2: under-center pre-snap camera sits strictly in front of motion/shift lanes (-2.15/-2.20)
  // and backfield teammates while keeping interior OL + ball framed, and glides monotonically backward on the snap.
  const uc = (await called("ucDoubles", "drive")).state;
  const uView = v.createView();
  const uCtx = { eye: [uc.qb.x, uc.los - 0.68, 1.59], qbX: uc.qb.x, qbY: uc.los - 0.9, look: { yaw: 0, pitch: 0 }, mouseLook: false, ball: [0, 0, 0], deadFor: 0, calm: true };
  v.updateView(uView, { ...uc, phase: "presnap" }, uCtx, 1 / 60);
  assert.ok(uView.y <= uc.los - 1.75 && uView.y >= uc.los - 2.05, `under-center pre-snap sits cleanly ahead of motion/shift lanes (${uView.y} vs LOS ${uc.los})`);
  assert.ok(uView.fov >= 74, `wider pre-snap FOV under center (${uView.fov})`);
  assert.equal(uView.z, 1.59, "eye height preserved");

  // Broken #3: bootleg offers Set your feet + Run instead of dead Climb / Escape buttons.
  const boot = await called("ucDoubles", "paBoot");
  while (boot.state.t < boot.state.drop.setTime && boot.state.phase === "live") boot.step(boot.state);
  const bCan = pocketMoves(boot.state);
  assert.equal(bCan.climb, false, "bootleg does not offer Step up");
  assert.equal(bCan.escape, false, "bootleg does not offer Roll left/right");
  assert.equal(bCan.plant, true, "bootleg offers Set your feet");
  assert.equal(bCan.run, true, "bootleg offers Run");

  // Broken #4: jet-motion receiver on wristband keeps his actual set route instead of overwriting with flat.
  const jet = createSnap({ seed: 3, knobs: KNOBS, los: 30, ballX: 160 / 6, dir: 1, down: 1, togo: 10, formation: "gunDoubles", concept: "curlFlat", kill: "smash", coverage: "cover3", auto: true });
  jet.motionMan = "o_Z";
  jet.motionType = "jet";
  const diag = playDiagram(jet, null);
  const zEntry = diag.skills.find((sk) => sk.id === "o_Z");
  assert.ok(zEntry && zEntry.motion.length >= 2, "jet motion drawn");
  assert.ok(!/^Motion · Flat$/.test(zEntry.name), `jet receiver keeps set route (${zEntry.name})`);

  // Broken #6: protectionLine on a four-man rush sack never claims "a four-man rush, blocked".
  const sack = await called("ucDoubles", "drive", "cover3", 2);
  for (let i = 0; i < 600 && sack.state.phase !== "dead"; i++) sack.step(sack.state);
  assert.equal(sack.state.result.kind, "sack");
  const pl = line.protectionLine(sack.state);
  assert.ok(!/a four-man rush, blocked/.test(pl), `sack protection line should not claim blocked (${pl})`);

  // Broken #5, #8, #11, #12, #13: main.js wiring checks.
  const mainSrc = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "main.js"), "utf8");
  assert.match(mainSrc, /if \(s\.phase === "presnap" && app\.huddle\) return flow\.skipAhead\(\);/, "Space in huddle skips straight to the line");
  assert.match(mainSrc, /if \(app\.replay\) return stopTeachTape\(\);/, "Space exits Teach Tape");
  assert.match(mainSrc, /btn\("Stop tape", null, \(\) => stopTeachTape\(\), "primary"\)/, "Stop tape button shown during Teach Tape");
  assert.match(mainSrc, /replay && app\.replay && app\.replay\.tele/, "Teach Tape passes telestration markers to picture.draw");
  assert.ok(!/if \(view\.mode === "helmet"\) linesOverride = params\.get\("lines"\);/.test(mainSrc), "toggling Film cam does not clobber Lines toggle");
  assert.match(mainSrc, /today && !today\.done/, "menu distinguishes in-progress vs completed Daily");
});

test("playtest confusing fixes: pitch-aware aiming, wristband hot-tag filter, mouse labels, RPO ring, help modal, scroll cue, and occlusion badges", async () => {
  const [v, line, { playDiagram }] = await Promise.all([fp("view.js"), fp("line.js"), fp("play-card.js")]);
  const { createSnap } = await sim("engine.js");
  const { KNOBS } = await sim("knobs.js");

  // Confusing #5: pitch-aware aiming ignores receivers when looking straight up at the sky or straight down.
  const s = (await daily()).state;
  const first = s.byId[s.reads[0].id];
  const bearing = Math.atan2(first.y - s.qb.y, first.x - s.qb.x);
  assert.equal(v.aimedReceiver(s, bearing, s.qb.x, s.qb.y, 0.16, -0.02, 1.8), first, "level gaze locks onto the receiver");
  assert.equal(v.aimedReceiver(s, bearing, s.qb.x, s.qb.y, 0.16, 0.35, 1.8), null, "looking high into the sky does not lock on");
  const lb = line.nextMike(s);
  const lbBearing = Math.atan2(lb.y - s.qb.y, lb.x - s.qb.x);
  assert.equal(line.aimedMike(s, lbBearing, s.qb.x, s.qb.y, 0.35, 1.8), null, "looking into the sky does not lock onto a linebacker");

  // Confusing #6: wristband strips Hot alert tags even when present in state.call.
  const hotSnap = createSnap({ seed: 2, knobs: KNOBS, los: 30, ballX: 160 / 6, dir: 1, down: 1, togo: 10, formation: "gunDoubles", concept: "curlFlat", kill: "smash", coverage: "cover3", auto: true });
  hotSnap.call = [...(hotSnap.call || []), { kind: "tag", text: "Hot X" }];
  const diag = playDiagram(hotSnap, null);
  assert.ok(!diag.words.some((w) => /^Hot\s/.test(w.text)), "Hot X token filtered out of wristband words");

  // Confusing #1, #2, #3, #4, #5, #7, #8: main.js, index.html, and fp.css wiring checks.
  const mainSrc = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "main.js"), "utf8");
  assert.match(mainSrc, /keyDefender: s\.conflictId/, "RPO/option draws gold ground ring on conflict defender");
  const menuSrc = (f) => fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "menus", f), "utf8");
  assert.match(menuSrc("model.js"), /name: b\.displayName/, "Menu names the playbook by its displayName");
  assert.match(mainSrc, /say: "New playbook: this starts a new five\.", act: "Start"/, "Menu primary CTA updates when playbook changes mid-game");
  assert.match(mainSrc, /if \(!can\.climb && !can\.escape\) return can\.run \? pocketMove\("run"\) : undefined;/, "S while escaping skips disabled choice overlay");
  assert.match(mainSrc, /Slide Ram ▶/, "Adjust drawer exposes named Slide Ram action");
  assert.match(mainSrc, /Slide Lion ◀/, "Adjust drawer exposes named Slide Lion action");
  assert.match(mainSrc, /if \(code === "Space"\) return primary\(ev\.shiftKey \? "lob" : "bullet"\);/, "Unified controls bind Space as the keyboard primary action");
  assert.match(mainSrc, /if \(app\.aimMikeId\) pointMike\(app\.aimMikeId\);/, "Right-click on empty grass does not cycle Mike");
  assert.match(mainSrc, /function showHelp\(\)/, "Controls reference modal exists");
  assert.match(mainSrc, /Scroll for more ↓/, "Side panel scroll cue exists");
  assert.match(mainSrc, /occluded\(pt\)/, "Read badges check nearer-player occlusion");
  assert.match(menuSrc("home.js"), /"controls",[^)]*"Controls"/, "Menu exposes Controls (? hotkey)");
  assert.match(menuSrc("pause.js"), /"controls",[^)]*"Controls"/, "and so does the pause menu");
});

test("playtest ugly & slow fixes: dynamic bottom clearance, Q/Bunch play-card separation, crisp software floor, static preview idle, and badge clamping", async () => {
  const [{ LEVELS }, { playDiagram, layoutCardMarkers }] = await Promise.all([fp("picture.js"), fp("play-card.js")]);

  // Ugly #8: software-WebGL lowest quality rung keeps readable resolution floor.
  assert.ok(LEVELS[LEVELS.length - 1].ratio >= 0.55, `lowest picture ratio stays crisp (${LEVELS[LEVELS.length - 1].ratio})`);

  // Ugly #10: under-center Q marker sits clearly below the Center square, and Bunch badges do not stack on top of each other.
  const uc = (await called("ucDoubles", "drive", "cover3", 2)).state;
  const ucLayout = layoutCardMarkers(playDiagram(uc, null));
  assert.ok(ucLayout.qb.y - ucLayout.centerY >= 12, `under-center Q badge clears C square (${(ucLayout.qb.y - ucLayout.centerY).toFixed(1)}px)`);

  const bunch = (await called("gunBunch", "flood", "cover3", 4)).state;
  const bunchLayout = layoutCardMarkers(playDiagram(bunch, null));
  for (let i = 0; i < bunchLayout.nodes.length; i++) {
    for (let j = i + 1; j < bunchLayout.nodes.length; j++) {
      const a = bunchLayout.nodes[i];
      const b = bunchLayout.nodes[j];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      assert.ok(d >= 16, `Bunch skill badges ${a.sk.label}/${b.sk.label} separated (${d.toFixed(1)}px)`);
    }
  }

  // Ugly #1, #5, #6, #7, #9, #10 & Slow #1: HTML, CSS, and main.js wiring checks.
  const html = fs.readFileSync(path.join(ROOT, "qb", "fp", "index.html"), "utf8");
  assert.match(html, /class="scorebug" data-hud-tl hidden/, "scorebug starts hidden behind menu");
  assert.match(html, /class="clockbug" data-hud-tr hidden/, "clockbug starts hidden behind menu");
  const css = fs.readFileSync(path.join(ROOT, "qb", "fp", "fp.css"), "utf8");
  assert.match(css, /\.fp \.tape-caption \{\s*bottom: calc\(var\(--fp-bot/, "tape caption tracks dynamic bottom clearance");
  assert.match(css, /\.fp-choice button kbd \{/, "scramble choice keys have high-contrast kbd styling");
  const mainSrc = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "main.js"), "utf8");
  assert.match(mainSrc, /stage\.style\.setProperty\("--fp-bot"/, "ResizeObserver updates --fp-bot clearance");
  assert.match(mainSrc, /hudTl\.hidden = !hudTl\.firstChild;/, "scorebug unhides once snap HUD renders");
  assert.match(mainSrc, /clear: clearOf/, "overhead badges clamp cleanly below the compact top strip");
  assert.match(fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "hud", "tags.js"), "utf8"), /layout\.measure\(\)/, "and keep clear of the HUD's pieces");
  assert.match(mainSrc, /if \(!s && app\.preview && picture && paint && previewDirty && \(clock\.manual \|\| playersReady\(\)\)\)/, "static menu preview paints once instead of spinning WebGL");
});

test("playtest replay-2 fixes: monotonic under-center snap, bootleg plant, Esc cancel, B8/C3/B11, HUD polish, and Daily resume", async () => {
  const [v, { pocketMoves }, resume, { PLAYBOOKS, PLAYBOOK_ORDER }, { createGame, startSnap, nextScenario, recordSnap }, { KNOBS }] = await Promise.all([
    fp("view.js"),
    fp("pocket.js"),
    fp("resume.js"),
    sim("playbooks.js"),
    sim("game.js"),
    sim("knobs.js"),
  ]);
  const { command, step } = await sim("engine.js");

  // Order 1 (B1, NEW-2): under-center pre-snap camera sits strictly ahead of motion (-2.15) & shift (-2.20) lanes,
  // and never lunges forward at the snap across regular drops and play-action fakes.
  assert.ok(v.UC_FRAMING.back < 2.1, `UC_BACK (${v.UC_FRAMING.back}) stays ahead of motion/shift lanes (-2.15/-2.20)`);
  for (const [form, concept] of [["ucDoubles", "drive"], ["iPro", "paBoot"], ["aceTwins", "yankee"], ["tight13", "drive"]]) {
    const snap = await called(form, concept);
    const s = snap.state;
    const view = v.createView();
    const ctx = { eye: [s.qb.x, s.qb.y, 1.59], qbX: s.qb.x, qbY: s.qb.y, look: { yaw: 0, pitch: 0 }, mouseLook: false, ball: [0, 0, 0], deadFor: 0, calm: true };
    v.updateView(view, { ...s, phase: "presnap" }, ctx, 1 / 60);
    let prevY = view.y;
    let maxFwd = 0;
    for (let i = 0; i < 65 && s.phase === "live"; i++) {
      step(s);
      ctx.eye = [s.qb.x, s.qb.y, 1.72];
      v.updateView(view, s, ctx, 1 / 60);
      maxFwd = Math.max(maxFwd, view.y - prevY);
      prevY = view.y;
    }
    assert.ok(maxFwd <= 1e-4, `${form}/${concept}: under-center snap never lunges forward (maxFwd=${maxFwd.toFixed(4)} yd)`);
  }

  // Order 2 (NEW-1): every playbook has a non-empty displayName.
  for (const id of PLAYBOOK_ORDER) assert.ok(PLAYBOOKS[id] && PLAYBOOKS[id].displayName, `playbook ${id} exposes displayName`);

  // Order 2 (NEW-3): bootleg plant command succeeds, sets bootPlanted, and clears can.plant.
  const boot = await called("ucDoubles", "paBoot");
  while (boot.state.t < boot.state.drop.setTime && boot.state.phase === "live") step(boot.state);
  assert.equal(pocketMoves(boot.state).plant, true, "bootleg offers Set your feet before planting");
  assert.equal(command(boot.state, { type: "plant" }), true, "plant command accepted on bootleg");
  assert.equal(boot.state.bootPlanted, true, "bootPlanted recorded on state");
  assert.equal(pocketMoves(boot.state).plant, false, "Set your feet clears once planted");

  // Order 2 (C3): escaping and pressing plant clears escapeDir immediately.
  const esc = await called("gunDoubles", "curlFlat");
  while (esc.state.t < esc.state.drop.setTime + 0.1 && esc.state.phase === "live") step(esc.state);
  assert.equal(command(esc.state, { type: "escape", dir: 1 }), true, "escape right accepted");
  assert.equal(esc.state.escapeDir, 1);
  assert.equal(pocketMoves(esc.state).plant, true, "plant available while escaping");
  assert.equal(command(esc.state, { type: "plant" }), true, "plant while escaping accepted");
  assert.equal(esc.state.escapeDir, 0, "escapeDir cleared on plant");

  // Order 2 (B11): replayViewState restores qbRunner per frame instead of freezing at end-of-play true.
  const scrBase = { los: 30, qb: { y: 24 }, qbRunner: true, tucked: 1.8, scramble: { t0: 1.4 }, optionKeep: false, carrier: "o_QB", ball: { state: "carried" } };
  const earlyTape = v.replayViewState(scrBase, { phase: "live", t: 0.4 });
  assert.equal(earlyTape.qbRunner, false, "scramble tape stays in pocket pose before crossing LOS");
  assert.equal(earlyTape.tucked, 0, "early tape frame is not tucked yet");
  const crossingTape = v.replayViewState({ ...scrBase, qb: { y: 31.2 } }, { phase: "live", t: 2.3 });
  assert.equal(crossingTape.qbRunner, true, "scramble tape switches to qbRunner once past LOS");
  const optBase = { ...scrBase, optionKeep: true, scramble: { t0: 0.65 }, qb: { y: 26 } };
  assert.equal(v.replayViewState(optBase, { phase: "live", t: 0.3 }).qbRunner, false, "option keep waits for pull");
  assert.equal(v.replayViewState(optBase, { phase: "live", t: 0.7 }).qbRunner, true, "option keep flips to runner at pull");

  // Order 3 (NEW-10): separateMarks separates stacked edge read badges while keeping distinct badges untouched.
  const badges = [
    { id: "a", x: 1252, y: 310 },
    { id: "b", x: 1252, y: 312 },
    { id: "c", x: 1252, y: 315 },
    { id: "mid", x: 640, y: 310 },
  ];
  v.separateMarks(badges, { minY: 106, maxY: 600, gapX: 28, gapY: 28 });
  assert.equal(badges[3].y, 310, "non-overlapping middle badge stays put");
  assert.ok(badges[1].y - badges[0].y >= 28, `edge badges 1 & 2 separated (${badges[0].y} vs ${badges[1].y})`);
  assert.ok(badges[2].y - badges[1].y >= 28, `edge badges 2 & 3 separated (${badges[1].y} vs ${badges[2].y})`);
  for (const b of badges) assert.ok(b.y >= 106 && b.y <= 600, "all separated badges stay inside viewport bounds");

  // Order 4 (B13): Daily mid-game progress persists and resumes cleanly on the snap the player was on.
  const prefs = {};
  const g1 = createGame("daily", KNOBS, { dateKey: "2026-12-14", playbook: "shanahan", snapOptions: OPTIONS });
  const sc0 = nextScenario(g1);
  const st0 = startSnap(g1, sc0);
  await snapIt(st0);
  for (let i = 0; i < 600 && st0.phase !== "dead"; i++) step(st0);
  recordSnap(g1, sc0, st0);
  assert.equal(resume.saveDailyResume(prefs, g1, "2026-12-14"), true);
  const saved = resume.savedDailyFor(prefs, "2026-12-14", "shanahan");
  assert.ok(saved && saved.index === 1 && saved.snaps.length === 1, "saved at snap 1 of 5");
  assert.equal(resume.savedDailyFor(prefs, "2026-12-14", "reid"), null, "other playbook does not match");
  const g2 = createGame("daily", KNOBS, { dateKey: "2026-12-14", playbook: "shanahan", snapOptions: OPTIONS });
  assert.equal(resume.applyDailyResume(g2, saved), true);
  assert.equal(g2.index, 1, "resumed game picks up at Snap 2 (index 1)");
  assert.equal(g2.snaps.length, 1, "prior snap preserved");
  assert.deepEqual(g2.stats, g1.stats, "stats preserved across reload");
  g2.over = true;
  resume.saveDailyResume(prefs, g2, "2026-12-14");
  assert.equal(resume.savedDailyFor(prefs, "2026-12-14", "shanahan"), null, "completed Daily clears resume slot");

  // Source wiring checks for NEW-5, NEW-6, NEW-7, NEW-8, NEW-9, NEW-10, B8, C3, B11, U5.
  const mainSrc = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "main.js"), "utf8");
  const css = fs.readFileSync(path.join(ROOT, "qb", "fp", "fp.css"), "utf8");
  assert.match(mainSrc, /if \(app\.pocket\.mode === "choose"\)/, "NEW-5: Esc cancels scramble choice before pause menu");
  assert.match(mainSrc, /"fp-mark tele"/, "B11: Teach Tape projects telestration text labels");
  assert.match(mainSrc, /const panelScroll = h\("div", \{ class: "fp-side-scroll" \}\);/, "NEW-8: side panel scrolls above dedicated footer cue");
  assert.match(mainSrc, /if \(saved\) return \{ \.\.\.five, say: `You're on snap \$\{saved\.index \+ 1\} of \$\{saved\.total\}`, act: "Resume" \};/, "B13: menu offers Resume CTA");
  assert.match(css, /\.fp-side-scroll \{/, "NEW-8: non-overlapping side panel scroll container");
  assert.match(css, /\.fp-side \.every th,/, "NEW-9: compact Every throw table cells inside side panel");
  assert.match(css, /\.fp \.banner \.big \{[^}]*background:/, "NEW-10: backed pill on result banners");
  assert.ok(!/@media \(max-width: 760px\) \{\s*\.fp-play \{[^}]*bottom: 112px;/.test(css), "U5: narrow .fp-play no longer hardcodes bottom: 112px");
});

test("the page keeps the site's strict policy and loads nothing from elsewhere", () => {
  const dir = path.join(ROOT, "qb", "fp");
  const html = fs.readFileSync(path.join(dir, "index.html"), "utf8");
  const main = fs.readFileSync(path.join(ROOT, "qb", "index.html"), "utf8");
  const policy = (text) => text.match(/Content-Security-Policy"\s+content="([^"]+)"/)[1];
  assert.equal(policy(html), policy(main), "same policy as the main game");
  assert.ok(html.includes('name="robots" content="noindex"'), "first person stays out of search");
  const files = [html, ...["fp.css", "broadcast.css"].map((f) => fs.readFileSync(path.join(dir, f), "utf8")), ...fs.readdirSync(path.join(dir, "js"), { recursive: true }).filter((f) => fs.statSync(path.join(dir, "js", f)).isFile()).map((f) => fs.readFileSync(path.join(dir, "js", f), "utf8"))];
  for (const text of files) assert.ok(!/https?:\/\//.test(text), "no absolute URLs: everything is served from this site");

  const headMatch = html.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i);
  assert.ok(headMatch, "qb/fp/index.html has a <head>");
  const bootTag = headMatch[1].match(/<script\b[^>]*\bsrc="\/dir-boot\.js(?:\?[^"]*)?"[^>]*>/i);
  assert.ok(bootTag, "qb/fp/index.html loads /dir-boot.js inside <head>");
  assert.ok(!/\b(?:async|defer)\b/i.test(bootTag[0]), "/dir-boot.js is synchronous so written stylesheets block rendering");
  assert.ok(!/\btype="module"/i.test(bootTag[0]), "/dir-boot.js is a classic script so document.write works");

  const bootList = (name) => {
    const m = bootTag[0].match(new RegExp(`\\b${name}="([^"]+)"`, "i"));
    return m ? m[1].trim().split(/\s+/).filter(Boolean) : [];
  };
  const css = bootList("data-css");
  const preload = bootList("data-preload");
  const entry = bootList("data-main");
  assert.ok(css.length > 0, "data-css lists stylesheets");
  assert.ok(preload.length > 0, "data-preload lists preloaded modules");
  assert.equal(entry.length, 1, "data-main names one entry module");
  for (const rel of [...css, ...preload, ...entry]) {
    assert.ok(rel.startsWith("./") || rel.startsWith("../"), `${rel} is a relative path`);
    const resolved = path.resolve(dir, rel.split(/[?#]/)[0]);
    assert.ok(resolved.startsWith(path.join(ROOT, "qb") + path.sep), `${rel} stays inside qb/`);
    assert.ok(fs.existsSync(resolved), `${rel} exists`);
  }

  assert.ok(!/<link\b[^>]*\brel="(?:stylesheet|modulepreload)"/i.test(html), "no static stylesheet or modulepreload tags outside /dir-boot.js");
  assert.ok(!/<script\b[^>]*\btype="module"/i.test(html), "no static module script outside /dir-boot.js");
  for (const [, src] of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
    assert.ok(src.startsWith("/") || src.startsWith("#") || src.startsWith("./") || src.startsWith("../"), `${src} is a same-site path`);
    assert.ok(!/^\/qb(?:\/|$|\?|#)/i.test(src), `${src} does not hardcode /qb/`);
  }
});

test("first-person Situations forwards SNAP_OPTIONS, keeps clock grading on read/decision, and plays two-minute, run-out, and comeback (2-pt try + onside kick) to the final whistle", async () => {
  const { SNAP_OPTIONS } = await fp("options.js");
  const { createGameEvents } = await import("../qb/js/app/game-events.js");
  const { createSnapFlow } = await import("../qb/js/app/snap-flow.js");
  const { createSituationsController } = await import("../qb/js/app/situations-flow.js");
  const { createTendencies } = await import("../qb/js/app/tendencies.js");
  const { analyzeSnap } = await import("../qb/js/sim/oracle.js");
  const { gradeSnap } = await import("../qb/js/sim/grading.js");
  const { FIELD_WIDTH } = await import("../qb/js/sim/field.js");
  const { KNOBS } = await import("../qb/js/sim/knobs.js");
  const S = await import("../qb/js/sim/series.js");

  function makeFpSitHarness() {
    const app = { game: null, state: null, scenario: null, knobs: null, huddle: false, paused: false, frames: [], replay: null, eventsSeen: 0, lastPhase: null, lastEntry: null, menu: null };
    const log = { summaries: 0, barks: [], banners: [] };
    const prefs = { playbook: "shanahan", terminology: "book", huddleStyle: "standard" };
    const oracle = { daily: () => Promise.resolve({ scenarios: [], weather: null }), analyze: (setup) => Promise.resolve(analyzeSnap(setup)), replace: () => Promise.resolve(null), warmKeys: () => {} };
    const noop = () => {};
    let sitCtrl = null;
    const sitHooks = {
      onBeforeSnap: () => sitCtrl && sitCtrl.onBeforeSnap(),
      tickPresnap: (dt) => sitCtrl && sitCtrl.tickPresnap(dt),
      applyCommandCost: (d) => sitCtrl && sitCtrl.applyCommandCost(d),
      onSnapCompleted: (e) => sitCtrl && sitCtrl.onSnapCompleted(e),
    };
    const ui = {
      refresh: noop, closeMenu: noop, loading: noop, loaded: noop, gameReady: noop, summary: noop,
      situationSummary: () => (log.summaries += 1),
      snapStarting: noop, snapStarted: noop, bark: (t) => log.barks.push(t), banner: (t, tone) => log.banners.push([t, tone]),
      shake: noop, cheer: noop, lowerThird: noop, hideLowerThird: noop, dots: noop, replayStarted: noop, tape: noop,
      radio: { call: noop, relay: noop, said: noop, cut: noop, hide: noop },
    };
    const flow = createSnapFlow({ app, events: createGameEvents(), oracle, sitHooks, prefs, savePrefs: noop, tendencies: createTendencies(null), dateKey: "2026-12-13", ui, clock: { now: () => 0, later: () => 1, cancel: noop } });
    sitCtrl = createSituationsController({ app, flow, prefs, ui });
    return { app, flow, sitCtrl, log };
  }

  // 1. Two-minute drill under SNAP_OPTIONS
  {
    const { app, sitCtrl, log } = makeFpSitHarness();
    const game = sitCtrl.start("sb36-patriots-no-timeouts-fg", { seed: "fp-2m", asyncAnalyze: false, snapOptions: { ...SNAP_OPTIONS } });
    assert.equal(game.mode, "situation");
    assert.equal(game.total, Infinity);
    assert.equal(game.options.snapOptions.protectionCalls, true, "protectionCalls forwarded");
    assert.equal(game.options.snapOptions.scramble, true, "scramble forwarded");
    assert.equal(game.options.snapOptions.fullCall, true, "fullCall forwarded");
    assert.equal(app.state.setup.protectionCalls, true, "active snap has protectionCalls");
    assert.equal(app.state.setup.scramble, true, "active snap has scramble");
    assert.equal(app.state.setup.fullCall, true, "active snap has fullCall");
    assert.ok(app.state.clockCtx, "clock context attached");
    game.sitGame.series.los = 70;
    game.sitGame.series.clock = 4;
    game.sitGame.series.running = false;
    sitCtrl.doFieldGoal();
    assert.equal(sitCtrl.advancePossessionStep({ onside: false }).kind, "final");
    assert.equal(game.over, true);
    assert.equal(log.summaries, 1);
  }

  // 2. Four-minute run-out under SNAP_OPTIONS (no-huddle consecutive kneels to final whistle)
  {
    const { app, sitCtrl, log } = makeFpSitHarness();
    const game = sitCtrl.start("2003-div-patriots-138-edge", { seed: "fp-runout", asyncAnalyze: false, snapOptions: { ...SNAP_OPTIONS } });
    assert.equal(app.state.setup.protectionCalls, true);
    assert.equal(game.tempo, false, "run-out starts in huddle tempo");
    const s = game.sitGame.series;
    s.down = 1;
    s.clock = 75;
    s.oppTimeouts = 0;
    s.running = false;
    sitCtrl.doKneel();
    assert.equal(app.huddle, false, "victory kneel stays at line with no huddle");
    for (let i = 0; i < 4 && !game.over; i++) sitCtrl.doKneel();
    assert.equal(game.over, true);
    assert.equal(game.sitGame.over.achieved, true);
    assert.equal(log.summaries, 1);
  }

  // 3. Multi-possession comeback reaching live 2-point try AND onside kick under SNAP_OPTIONS
  {
    const { app, sitCtrl, log } = makeFpSitHarness();
    const game = sitCtrl.start("2014-nfccg-seahawks-down-12-packers", { seed: "fp-comeback", asyncAnalyze: false, snapOptions: { ...SNAP_OPTIONS } });
    assert.equal(app.state.setup.fullCall, true);
    assert.equal(sitCtrl.doKneel(), false, "kneel blocked while trailing (7-19)");
    assert.equal(sitCtrl.availableActions().kneelOffered, false, "Kneel button hidden while trailing");
    const s = game.sitGame.series;
    s.los = 96;
    app.state.result = { kind: "complete", yards: 4, td: true, t: 2.1, oob: false };
    sitCtrl.onSnapCompleted(null);
    assert.ok(s.pendingTry, "TD triggers Try decision");
    assert.equal(sitCtrl.availableActions().pendingTry, true);
    sitCtrl.chooseTry("two");
    assert.equal(game.pendingTwoPt, true, "live 2-pt snap armed");
    assert.equal(sitCtrl.availableActions().pendingTry, false, "Try buttons cleared while live 2-pt snap is active");
    assert.equal(app.state.los, 98, "live 2-pt snap spots ball at OPP 2");
    assert.equal(app.state.setup.protectionCalls, true, "2-pt snap keeps SNAP_OPTIONS");
    app.state.result = { kind: "complete", yards: 2, td: true, t: 1.8, oob: false };
    sitCtrl.onSnapCompleted(null);
    assert.equal(game.pendingTwoPt, false, "2-pt try resolved");
    assert.ok(s.over && s.over.kind === "td");
    assert.equal(sitCtrl.availableActions().canOnside, true, "onside kick offered while trailing after score");
    const step = sitCtrl.advancePossessionStep({ onside: true });
    assert.ok(step.kind === "onsideRecovered" || step.kind === "nextPossession" || step.kind === "final");
    if (step.kind !== "final") {
      assert.ok(game.recap, "recap shown before next possession");
      sitCtrl.nextSnap();
      assert.equal(game.recap, null);
      assert.equal(app.state.setup.protectionCalls, true, "subsequent possession snaps keep SNAP_OPTIONS");
    }
    if (!game.over && game.sitGame.series) {
      game.sitGame.series.clock = 3;
      game.sitGame.series.los = 70;
      game.sitGame.series.running = false;
      sitCtrl.doFieldGoal();
      sitCtrl.advancePossessionStep({ onside: false });
    }
    assert.equal(game.over, true);
    assert.equal(log.summaries, 1);
  }

  // 4. Clock grading under SNAP_OPTIONS grades ONLY read/decision, never caught vs dropped
  {
    const series = S.newSeries({ down: 1, togo: 10, los: 40, quarter: 4, clock: 32, us: 17, them: 20, timeouts: 0, oppTimeouts: 2, running: true });
    const clockCtx = { series, goal: { kind: "score", margin: 3 } };
    const reads = [
      { id: "o_x", label: "X", x: 3.5, y: 40, routeKey: "out", route: { key: "out", name: "Out", pts: [{ x: 3.5, y: 46 }, { x: 3.5, y: 50 }] } },
      { id: "o_y", label: "Y", x: FIELD_WIDTH / 2, y: 40, routeKey: "dig", route: { key: "dig", name: "Dig", pts: [{ x: FIELD_WIDTH / 2, y: 46 }, { x: FIELD_WIDTH / 2, y: 50 }] } },
    ];
    const analysis = {
      bestId: "o_x",
      reads: [
        { id: "o_x", route: "out", idealT: 1.8, value: 0.72, comp: 0.74, succ: 0.68, conv: 0.74, int: 0.02, ypa: 7.4, air: 10, window: 1.1, depth: 10, oob: true },
        { id: "o_y", route: "dig", idealT: 1.8, value: 0.75, comp: 0.76, succ: 0.70, conv: 0.76, int: 0.02, ypa: 7.6, air: 10, window: 1.1, depth: 10, oob: false },
      ],
      calls: null,
    };
    const makeState = (targetId, result) => ({
      los: 40, down: 1, togo: 10, dir: 1, knobs: { ...KNOBS },
      setup: { ...SNAP_OPTIONS },
      drop: { rpo: false, run: false, option: false, boot: false, shovel: false },
      coverageKey: "cover3", concept: "slantFlat", conceptKey: "slantFlat", formationKey: "gunTrips",
      beats: [1.4, 1.8, 2.3], lastBeat: 2.3,
      byId: { o_x: reads[0], o_y: reads[1] }, offense: reads,
      analysis, clockCtx, result,
      throwInfo: { targetId, t: 1.8, commandT: 1.8, pressure: "clean", hit: false, throwaway: false, beatDelta: 0, readSnapshot: [{ id: "o_x", open: 0.74, t: 1.8 }, { id: "o_y", open: 0.76, t: 1.8 }] },
    });
    for (const targetId of ["o_x", "o_y"]) {
      const gCatch = gradeSnap(makeState(targetId, { kind: "complete", yards: 10, td: false, t: 2.1, oob: targetId === "o_x" }));
      const gDrop = gradeSnap(makeState(targetId, { kind: "drop", yards: 0, td: false, t: 2.1, oob: targetId === "o_x" }));
      assert.equal(gCatch.play, gDrop.play, `${targetId}: play grade ignores caught vs dropped result`);
      assert.equal(gCatch.decision, gDrop.decision, `${targetId}: decision grade ignores caught vs dropped result`);
      assert.equal(gCatch.clockNote, gDrop.clockNote, `${targetId}: clock note ignores caught vs dropped result`);
    }
  }
});

test("first-person Situations clock tools, HUD wiring, and QB1 pass 1–3 safeguards", async () => {
  const { situationClockTools } = await import("../qb/js/ui/situations-ui.js");
  const prevDoc = globalThis.document;
  const prevNode = globalThis.Node;
  class MockNode {}
  class MockEl extends MockNode {
    constructor(tag) {
      super();
      this.tagName = tag.toUpperCase();
      this.attrs = {};
      this.children = [];
      this.className = "";
      this.textContent = "";
    }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    append(...nodes) { this.children.push(...nodes); }
    addEventListener() {}
    get allText() {
      return this.textContent + this.children.map((c) => (typeof c === "string" ? c : c.allText)).join("");
    }
  }
  globalThis.Node = MockNode;
  globalThis.document = {
    createElement: (tag) => new MockEl(tag),
    createTextNode: (t) => String(t),
  };
  try {
    const fakeCtrl = {
      availableActions: () => ({
        series: { down: 4, togo: 8, los: 72, clock: 18, timeouts: 1, us: 17, them: 20, running: true, over: null },
        recap: null,
        pendingTry: false,
        pendingTwoPt: false,
        timeout: true,
        spike: true,
        kneel: true,
        kneelOffered: false,
        canKneelOut: false,
        tempo: true,
        fg: true,
        fgInfo: { dist: 45, p: 0.78 },
        punt: true,
        canOnside: false,
        spikeRunoff: { seconds: 2, hitsTwoMin: false, expires: false },
        kickRunoff: { seconds: 13, hitsTwoMin: false, expires: false },
        nextRunoff: { seconds: 18, hitsTwoMin: false, expires: true },
      }),
      callOffenseTimeout() {}, doSpike() {}, doKneel() {}, toggleTempo() {}, doFieldGoal() {}, doPunt() {},
    };
    const nodes = situationClockTools(fakeCtrl, { phase: "dead", tempoKey: "T" });
    assert.ok(Array.isArray(nodes) && nodes.length === 1, "clock tools renders a tool-row wrapper");
    const buttons = nodes[0].children;
    const texts = buttons.map((b) => b.allText);
    const tempoBtn = buttons.find((b) => b.allText.includes("Tempo:"));
    assert.ok(tempoBtn && tempoBtn.allText.includes("T") && !tempoBtn.allText.includes("M"), `tempo uses T and leaves M free for Mike: ${tempoBtn && tempoBtn.allText}`);
    const toBtn = buttons.find((b) => b.allText.includes("Timeout"));
    assert.ok(toBtn && toBtn.className.includes("primary"), "Timeout promotes to primary when next snap expires clock");
    assert.ok(!texts.some((t) => t.includes("Kneel")), "Kneel hidden when trailing");
    const fgBtn = buttons.find((b) => b.allText.includes("FG"));
    assert.ok(fgBtn && fgBtn.allText.includes("45-yd FG") && fgBtn.allText.includes("G") && !fgBtn.allText.includes("Coach's call:"), `concise FG button with key G: ${fgBtn && fgBtn.allText}`);
    const puntBtn = buttons.find((b) => b.allText.includes("Punt"));
    assert.ok(puntBtn && puntBtn.allText.includes("U") && !puntBtn.allText.includes("Coach's call:"), `concise Punt button with key U: ${puntBtn && puntBtn.allText}`);
  } finally {
    globalThis.document = prevDoc;
    globalThis.Node = prevNode;
  }

  const mainSrc = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "main.js"), "utf8");
  const html = fs.readFileSync(path.join(ROOT, "qb", "fp", "index.html"), "utf8");
  const css = fs.readFileSync(path.join(ROOT, "qb", "fp", "fp.css"), "utf8");
  assert.ok(mainSrc.includes('tempoKey: "T"'), "main.js configures tempoKey T so M stays free for Mike");
  const { keyIsHere } = await fp("first-key.js");
  assert.equal(keyIsHere({ game: { mode: "situation" }, scenario: { analysis: null } }, { keyPending: () => false }), true, "Situations snapping stays non-blocking while Daily keeps first-key guard");
  assert.equal(keyIsHere({ game: { mode: "daily" }, scenario: { analysis: null } }, { keyPending: () => false }), false, "Daily still waits for first-snap key");
  assert.match(mainSrc, /onBeforeSnap: \(\) => sitCtrl && sitCtrl\.onBeforeSnap\(\)/, "onBeforeSnap refreshes clockCtx before snap");
  assert.match(mainSrc, /updateSituationClockHud\(scoreboard\.clockCell\(\), app\.game, panel, liveElapsed\)/, "tickHud syncs both scorebug and side-card clock");
  assert.match(mainSrc, /scoreboard\.show\(parts, sitMode && \(\(bug\) => updateSituationClockHud\(bug, app\.game, panel, sitLiveElapsed\(s\)\)\)\);/, "a refreshed scorebug keeps the live clock");
  assert.match(mainSrc, /situationSideCard\(app\.game, \{ compact: showGrade \}\)/, "dead-ball grade view uses compact Situation header");
  assert.match(mainSrc, /text: "2-Pt"/, "live 2-pt presnap shows compact 2-Pt indicator");
  assert.match(resultSrc("result-model.js"), /two\.good \? "2-Pt Good" : "2-Pt No Good"/, "lower-third labels 2-pt conversions as 2-Pt Good / No Good");
  assert.match(mainSrc, /if \(g && isSituation\(\)\) \{[\s\S]*?\n  \}\n[\s\S]*passerRating\(g\.stats\)/, "Daily progress and passer rating stay tucked inside Menu and hidden in Situations");
  assert.match(mainSrc, /if \(code === "KeyN"\) \{\s*if \(info\.kneelOffered\)/, "KeyN enforces kneelOffered and barks when trailing");
  assert.match(mainSrc, /MAX_FG_DIST/, "KeyG enforces shared 68-yd MAX_FG_DIST");
  assert.match(mainSrc, /picker: \(\) => showSituationPicker\(\)/, "Menu includes Situations picker trigger");
  assert.match(fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "menus", "home.js"), "utf8"), /ctx\.open\("situations"\)/, "on the start menu");
});

test("first-person Situations playtest fixes: helmet spike/kneel camera, own-sideline kick camera, clean audio, 720p summary & panel layout, and Menu displayName", async () => {
  const { sidelineCamera, sitSnapCamera } = await fp("view.js");
  const { FIELD_WIDTH, CENTER_X } = await import("../qb/js/sim/field.js");

  // Decision 1: real helmet spike glances sharply down; real helmet kneel sinks view smoothly onto a knee.
  const spStart = sitSnapCamera("spike", 0.05, 50, CENTER_X);
  const spMid = sitSnapCamera("spike", 0.48, 50, CENTER_X);
  assert.ok(spMid.pitch < spStart.pitch - 0.2, `spike glances sharply down (${spStart.pitch.toFixed(2)} -> ${spMid.pitch.toFixed(2)})`);
  const knStart = sitSnapCamera("kneel", 0.05, 50, CENTER_X);
  const knDown = sitSnapCamera("kneel", 0.85, 50, CENTER_X);
  assert.ok(knDown.z < knStart.z - 0.65, `kneel sinks camera onto a knee (${knStart.z.toFixed(2)} -> ${knDown.z.toFixed(2)})`);
  assert.ok(knDown.y < knStart.y - 0.8, `kneel steps back ~1 yd (${knStart.y.toFixed(2)} -> ${knDown.y.toFixed(2)})`);

  // Decision 2: own-sideline camera places home QB on x < 0 and road QB on x > FIELD_WIDTH looking toward the field & videoboard.
  const homeSl = sidelineCamera(false, 65);
  const roadSl = sidelineCamera(true, 65);
  assert.ok(homeSl.x < 0 && roadSl.x > FIELD_WIDTH, `home (${homeSl.x}) and road (${roadSl.x}) stand on their own sidelines`);
  assert.ok(homeSl.pitch > 0.08 && roadSl.pitch > 0.08, "sideline view pitches upward to frame both field and videoboard");
  assert.ok(Math.cos(homeSl.yaw) > 0 && Math.cos(roadSl.yaw) < 0, "both sidelines look inward across the turf");

  // Decisions 1–4 & all 12 playtest items wiring checks.
  const mainSrc = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "main.js"), "utf8");
  const html = fs.readFileSync(path.join(ROOT, "qb", "fp", "index.html"), "utf8");
  const css = fs.readFileSync(path.join(ROOT, "qb", "fp", "fp.css"), "utf8");
  assert.match(html, /data-sit-board/, "Sideline result card exists in HTML");
  assert.match(mainSrc, /function startSitSnap\(kind\)/, "Real helmet spike & kneel snap animation exists");
  assert.match(mainSrc, /function enterSideline\(/, "Own-sideline view for kicks & opponent possessions exists");
  assert.match(mainSrc, /function sitWhistle\(/, "Deduplicated single-whistle helper exists");
  assert.ok(!/PLAYBOOKS\[flow\.currentBook\(\)\]\.name\b/.test(mainSrc), "Menu CTA never uses undefined .name on PLAYBOOKS");
  assert.match(mainSrc, /if \(bookChanged\) return \{ over, title: name, say: "New playbook: this starts it again\.", act: "Restart", go: \(\) => startSituationGame\(g\.situation\) \};/, "Mid-Situation Playbook switch updates Menu CTA cleanly");
  assert.match(mainSrc, /clock\.now\(\) - deadPhaseAt < 400/, "400ms dead-ball grace window guards cross-phase G/T keys");
  assert.match(resultSrc("result-model.js"), /delay: "Delay of game"/, "Lower-third capitalizes Delay penalty");
  assert.match(mainSrc, /if \(s\.phase === "dead" \|\| app\.sideline \|\| app\.sitSnap\) radio\.hidden = true;/, "Radio hides immediately on dead ball / delay / sideline");
  assert.match(mainSrc, /showLoading\("Setting the field…"\)/, "Cold ?situation= deep link shows immediate loading spinner");
  assert.match(fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "menus", "parts.js"), "utf8"), /scroller\("qm-final-scroll", body\)[\s\S]*h\("footer", \{ class: "qm-final-foot" \}/, "Summary modal wraps scrollable body so CTA buttons stay pinned at 720p");
  assert.match(css, /\.fp \.modal\.sit-summary \{\s*display: flex;[\s\S]*overflow: hidden;/, "Summary modal uses flex column layout");
  assert.match(css, /\.fp-stage:has\(\.fp-side:not\(\[hidden\]\)\) \.toast \{/, "Long bark toasts stay clear left of .fp-side");
  assert.match(css, /\.fp-side\.has-more \{/, "Scroll-for-more cue sits outside .fp-side without covering text");
  assert.match(mainSrc, /function sitVideoboard\(game, sub\)/, "Sideline view passes live score/status to stadium videoboard");
  assert.match(mainSrc, /if \(app\.sitSnap \|\| app\.sideline\) \{[\s\S]*panel\.hidden = true;/, "Sideline view hides side panel so result lives in one home (banner + sideline card)");
  assert.match(css, /\.fp-stage\.sideline \.banner \{/, "Sideline banner and card sit stacked cleanly below the 3D videoboard");
  assert.match(mainSrc, /audio\.whistle = \(\) => audio\.sfx\("whistle"\);/, "Every whistle path routes through the single audio.sfx gate");
  assert.match(mainSrc, /belowBoard: text === "Delay of game"/, "Delay of game banner clears the stadium videoboard");
  assert.match(mainSrc, /replay: true,\s*coach: true,/, "Helmet spike & kneel suppress QB pocket-clock ring and post-play defender carryover poses");
});

test("third-pass polish: mouse button labels, videoboard toast clearance, narrow top bar, and first-frame loading", async () => {
  const mainSrc = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "main.js"), "utf8");
  const html = fs.readFileSync(path.join(ROOT, "qb", "fp", "index.html"), "utf8");
  const css = fs.readFileSync(path.join(ROOT, "qb", "fp", "fp.css"), "utf8");

  // 1. Unified controls retire the split keys/mouse scheme while keeping clean modal keyboard badges & click/hold throwing.
  assert.doesNotMatch(mainSrc, /function mouseScheme|const mouseScheme|const scheme =/, "Split keys/mouse scheme is retired");
  assert.match(mainSrc, /"Menu", kbd\("Space"\)/, "Daily summary's leading button shows Space");
  assert.match(mainSrc, /btn\("Stop tape", null, \(\) => stopTeachTape\(\), "primary"\)/, "Teach Tape Stop tape button exists");
  assert.match(mainSrc, /btn\("Scramble", null, \(\) => scramble\(\)\)/, "Live Scramble micro-button exists");
  assert.match(mainSrc, /btn\("Throw away", null, \(\) => throwAwaySoon\(\)\)/, "Live Throw away micro-button exists");
  assert.match(mainSrc, /Skip huddle \/ Hut \/ Snap/, "Help modal documents Skip huddle / Hut / Snap");

  // 2. Pre-snap bark toast sits below the far end-zone videoboard at 1440x900 and other heights.
  assert.match(css, /\.fp \.toast \{\s*top: max\(134px, 26vh\);/, "Pre-snap bark toast clears the far end-zone videoboard");

  // 3. Minimal single-row top strip keeps scorebug and Menu compact at desktop and narrow viewports.
  assert.match(css, /\.fp-menu-btn \{[\s\S]*white-space: nowrap;[\s\S]*flex-shrink: 0;/, "Top-right Menu button stays single-line");
  assert.match(css, /@media \(max-width: 760px\) \{[\s\S]*\.fp-menu-btn \{[\s\S]*height: 26px;/, "Compact 760px top strip keeps scorebug and Menu on one row");

  // 4. S1: visible loading indicator from frame 0, workers warmed on landing, no blank flash between stages, no 404 on unshipped dates.
  assert.match(html, /<div class="overlay" data-overlay>\s*<div class="tv">\s*<div class="tv-third tv-loading" role="status">[\s\S]*?<p class="tv-wait">Setting the field…<\/p>/, "Static HTML shows Setting the field from frame 0");
  assert.match(mainSrc, /flow\.warmKeys\(\);\s*flow\.buildDaily\(dateKey\);/, "warmDaily warms both the keys and daily workers");
  assert.match(mainSrc, /const weather = rollWeather\(createRng\(`daily:\$\{day\}`\)\);/, "Preview uses today's dateKey and weather so Play does not repaint the field");
  assert.match(mainSrc, /if \(!game\.options\.snapOptions \|\| \(game\.keyed && game\.keyed\[game\.index\]\)\) closeOverlay\(\);/, "Unshipped date keeps loading overlay up until keySlot finishes");
  assert.match(mainSrc, /if \(verdicts && !verdicts\.dates\.has\(day\)\) return null;/, "Unshipped date skips 404 fetch for missing first-snaps file");
  assert.match(mainSrc, /if \(picture && !clock\.manual && !stageReady\(\)\) \{[\s\S]*pendingCloseOverlay = true;/, "Shipped and unshipped dates keep the loading overlay up until the first full frame with players ready is drawn");
  assert.match(mainSrc, /function stageReady\(\) \{\s*return !!app\.state && firstFrameState === app\.state && hudState === app\.state && playersReady\(\);\s*\}/, "NEW-P5-1: overlay holds until the launched snap itself has painted both its first 3D frame and its HUD");
  assert.match(mainSrc, /draw\(app\.preview, now, \{ labels: false, dt: 0, preview: true \}\);/, "NEW-P5-1: menu preview frame never marks an active snap ready");
  assert.match(mainSrc, /if \(s && !app\.paused && !pendingCloseOverlay\)/, "NEW-P5-1: simulation clock stays frozen while the loading overlay holds");
  assert.match(css, /\.fp-stage:has\(\.fp-play:not\(\[hidden\]\)\) \.radio \{\s*top: max\(134px, 26vh\);\s*bottom: auto;/, "NEW-P5-3: radio bar clears the end-zone videoboard when wristband is open on narrow viewports");
  assert.match(css, /\.fp \.radio \{[\s\S]*background: rgba\(11, 13, 17, 0\.92\);[\s\S]*animation: none;/, "NEW-P5-3: radio bar uses high-contrast glass with no semi-transparent fade-in");
  assert.match(css, /\.fp \.radio \.rw \{\s*color: #a9b0bb;\s*\}/, "NEW-P5-3: upcoming radio call words exceed 4.5:1 contrast over any background");
  assert.match(css, /\.fp-side \.card \{[\s\S]*background: rgba\(11, 13, 17, 0\.96\);/, "NEW-P5-3: dead-ball grade card stays opaque and readable over bright stands and helmets");
  assert.doesNotMatch(css, /@keyframes fp-side-in \{[^}]*opacity:\s*0/, "NEW-P5-3: side panel slides in at full opacity so cards never bleed through on arrival");
  assert.match(mainSrc, /if \(k === 1 && prevLineK < 0\.95\) \{\s*view\.snapped = true;/, "Skipping from huddle to line snaps under-center framing immediately without FOV bounce");
  assert.match(mainSrc, /app\.eyeOff = \[cam\.x - me\.eye\[0\], cam\.y - me\.eye\[1\], cam\.z - me\.eye\[2\]\];/, "Un-hiding QB after under-center pull-back bridges eye offset smoothly");

  // 5. Under-center snap pitch & FOV ease cleanly in both mouse and keyboard look without fighting #162's staggered rise.
  const v = await fp("view.js");
  const { step } = await sim("engine.js");
  for (const mouseLook of [false, true]) {
    const { state: s } = await called("ucDoubles", "drive");
    const vw = v.createView();
    const c = { eye: [s.qb.x, s.qb.y, 1.59], qbX: s.qb.x, qbY: s.qb.y, look: { yaw: 0, pitch: 0 }, mouseLook, ball: [0, 0, 0], deadFor: 0, calm: true };
    v.updateView(vw, { ...s, phase: "presnap" }, c, 1 / 60);
    let prevFov = vw.fov;
    let prevPitch = vw.pitch;
    let maxStepPitch = 0;
    let fovOut = 0;
    let pitchAt100ms = null;
    for (let i = 1; i <= 36; i++) {
      step(s);
      c.eye = [s.qb.x, s.qb.y, 1.72];
      v.updateView(vw, s, c, 1 / 60);
      maxStepPitch = Math.max(maxStepPitch, Math.abs(vw.pitch - prevPitch));
      fovOut = Math.max(fovOut, vw.fov - prevFov);
      if (i === 6) pitchAt100ms = vw.pitch;
      prevPitch = vw.pitch;
      prevFov = vw.fov;
    }
    assert.ok(maxStepPitch < 0.015, `mouseLook=${mouseLook}: under-center pitch eases smoothly per frame (maxStep=${maxStepPitch.toFixed(4)} rad)`);
    assert.ok(Math.abs(pitchAt100ms - v.UC_FRAMING.pitch) < 0.025, `mouseLook=${mouseLook}: horizon stays steady through the first 100ms of linemen rise (pitch@100ms=${pitchAt100ms.toFixed(3)})`);
    assert.ok(fovOut <= 1e-6, `mouseLook=${mouseLook}: under-center FOV never zooms out after snap (fovOut=${fovOut.toFixed(6)})`);
  }
});

test("instant post-whistle All-22 cut (no sack turf hold) and extra point tryGood result wiring", async () => {
  const mainSrc = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "main.js"), "utf8");
  const { newSeries, applyTry } = await sim("series.js");
  const { createRng } = await sim("rng.js");

  // 1. Sacks cut immediately to high All-22 replay without isSackHold turf-staring lock (and zero dead sack-hold refs remain).
  assert.doesNotMatch(mainSrc, /\bisSackHold\b|\bdeferSackHud\b|\breleaseSackHud\b|\bpendingSackHud\b|\bshownSackHold\b/, "isSackHold turf-staring lock and all dead references are removed from first person");
  assert.match(mainSrc, /function enterPostPlayAll22\(/, "enterPostPlayAll22 switches cleanly to All-22");
  assert.match(mainSrc, /if \(s\.phase === "dead"\) \{[\s\S]*app\.deadAt = now;[\s\S]*deadPhaseAt = now;[\s\S]*enterPostPlayAll22\(s\);/, "dead phase sets deadAt and hands off to enterPostPlayAll22 when no post-play follow-through is needed");
  assert.match(mainSrc, /if \(wasCut \|\| !helmet \|\| isSack\(s\)\) \{\s*app\.eyeOff = null;/, "Sack clears any lingering eyeOff offset");
  assert.match(mainSrc, /else if \(\+\+skipped > 2\) app\.eye = app\.head = app\.sacker = viewCtx\.eye = viewCtx\.head = viewCtx\.sacker = null;/, "Skipped paint frames clear stale app.eye so helmet never teleports on next draw");

  // 2. PAT result reads series.over.tryGood rather than regex-matching "good" in "no good".
  assert.doesNotMatch(mainSrc, /const patGood = \/good\/i\.test\(note\)/, "PAT good/miss check must never regex-match note text");
  assert.match(mainSrc, /const over = app\.game\.sitGame\.series\.over;[\s\S]*const patGood = !!\(over && over\.tryGood\);/, "PAT banner reads series.over.tryGood");

  let sawGood = false;
  let sawMiss = false;
  for (let i = 0; i < 200 && (!sawGood || !sawMiss); i++) {
    const ser = newSeries({ los: 88, togo: 10, down: 1, quarter: 4, clock: 120, us: 14, them: 21, timeouts: 3, oppTimeouts: 3 });
    ser.pendingTry = true;
    ser.points = 6;
    applyTry(ser, "pat", createRng(`pat-unit-${i}`));
    assert.equal(typeof ser.over.tryGood, "boolean", "applyTry sets boolean over.tryGood");
    if (ser.over.tryGood) {
      sawGood = true;
      assert.match(ser.over.note, /extra point is good/i);
    } else {
      sawMiss = true;
      assert.match(ser.over.note, /no good/i);
    }
  }
  assert.ok(sawGood && sawMiss, "PAT simulation covers both made and missed extra points");
});

test("situation dead-ball, sideline, and teach-tape state overlays reuse one object per snap so dead-ball motion advances", async () => {
  const v = await fp("view.js");
  const mainSrc = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "main.js"), "utf8");

  // 1. Situations dead-ball overlay returns one stable state identity across frames
  //    so scene.js WeakMap(falls) / deadFor advances smoothly instead of resetting to 0.
  const deadOverlay = v.createStateOverlay();
  const snap1 = { phase: "dead", down: 1, togo: 10, los: 25, t: 2.8, qb: { id: "o_QB", y: 18 }, ball: { state: "held", x: 26, y: 18, z: 1.1 }, result: { kind: "sack", by: "d_RDT", yards: -7 } };
  const ser1 = { down: 2, togo: 17, los: 18 };
  const falls = new WeakMap();
  let firstOut = null;
  let lastDeadFor = 0;
  for (let i = 0; i <= 60; i++) {
    const now = 10 + i / 60;
    const ds = v.seriesDeadState(snap1, ser1, false, deadOverlay);
    if (i === 0) firstOut = ds;
    assert.strictEqual(ds, firstOut, `dead-ball frame ${i} reuses the exact same state reference`);
    assert.equal(ds.down, 2, "overlay carries series down");
    assert.equal(ds.togo, 17, "overlay carries series distance");
    assert.equal(ds.los, 18, "overlay carries series spot");
    assert.equal(snap1.los, 25, "underlying snap state is not mutated");
    let fl = falls.get(ds);
    if (!fl) {
      fl = { deadAt: now };
      falls.set(ds, fl);
    }
    lastDeadFor = now - fl.deadAt;
  }
  assert.ok(Math.abs(lastDeadFor - 1.0) < 1e-6, `dead-ball clock advances across 60 frames (got ${lastDeadFor})`);

  // Clamps out-of-range series los to [1, 99], updates in place without breaking identity.
  const updated = v.seriesDeadState(snap1, { down: 1, togo: 10, los: 102 }, false, deadOverlay);
  assert.strictEqual(updated, firstOut, "updating series values preserves object identity for the same dead ball");
  assert.equal(updated.los, 99, "series los clamps to 99");

  // Non-dead, non-series, or replay frames pass the source state straight through.
  assert.strictEqual(v.seriesDeadState({ ...snap1, phase: "live" }, ser1, false, deadOverlay).phase, "live");
  assert.strictEqual(v.seriesDeadState(snap1, null, false, deadOverlay), snap1);
  assert.strictEqual(v.seriesDeadState(snap1, ser1, true, deadOverlay), snap1);

  // A new snap gets a distinct overlay object so the 3D world starts its new dead-ball clock.
  const snap2 = { ...snap1, los: 18, result: { kind: "complete", yards: 12 } };
  const secondOut = v.seriesDeadState(snap2, { down: 1, togo: 10, los: 30 }, false, deadOverlay);
  assert.notStrictEqual(secondOut, firstOut, "next snap allocates a new overlay identity");
  assert.strictEqual(v.seriesDeadState(snap2, { down: 1, togo: 10, los: 30 }, false, deadOverlay), secondOut, "next snap reuses its own overlay across frames");

  // 2. Teach-tape overlay reuses one state and ball reference across replay timestamps.
  const replayOverlay = v.createStateOverlay();
  const tapeSnap = { ...snap1, qbRunner: true, carrier: "o_WR1", tucked: 1.5, scramble: { t0: 1.2 } };
  const r0 = v.replayViewState(tapeSnap, { phase: "live", t: 0.4 }, replayOverlay);
  const r1 = v.replayViewState(tapeSnap, { phase: "air", t: 1.6 }, replayOverlay);
  const r2 = v.replayViewState(tapeSnap, { phase: "yac", t: 2.1 }, replayOverlay);
  assert.strictEqual(r1, r0, "teach tape reuses state identity from live to air");
  assert.strictEqual(r2, r0, "teach tape reuses state identity from air to yac");
  assert.strictEqual(r2.ball, r0.ball, "teach tape reuses ball overlay identity");
  assert.equal(r2.phase, "yac", "teach tape updates phase in place");
  assert.equal(r2.carrier, "o_WR1", "teach tape updates carrier in place");
  assert.equal(r2.ball.state, "carried", "teach tape updates ball state in place");
  assert.notStrictEqual(v.replayViewState(snap2, { phase: "live", t: 0.2 }, replayOverlay), r0, "new snap allocates a fresh teach-tape overlay");

  // 3. Sideline overlay reuses one state and ball reference across frames.
  const sideOverlay = v.createStateOverlay();
  const b0 = sideOverlay(snap1, { phase: "dead", down: 2, togo: 17, los: 18, board: { main: "2ND & 17" } }, { state: "dead", x: -999, y: -999, z: -10 });
  const b1 = sideOverlay(snap1, { phase: "dead", down: 2, togo: 17, los: 18, board: { main: "KICKOFF" } }, { state: "dead", x: -999, y: -999, z: -10 });
  assert.strictEqual(b1, b0, "sideline overlay reuses state reference across paints");
  assert.strictEqual(b1.ball, b0.ball, "sideline overlay reuses ball reference across paints");
  assert.equal(b1.board.main, "KICKOFF", "sideline board updates in place");

  // 4. main.js draw() / replayState() wire all three overlays and never spread `{ ...s` per frame.
  assert.match(mainSrc, /const drawState = seriesDeadState\(s, ser, replay, deadOverlay\);/, "main.js uses cached seriesDeadState for dead-ball draws");
  assert.match(mainSrc, /const boardState = sidelineOverlay\(s, boardPatch,/, "main.js uses cached sidelineOverlay for sideline draws");
  assert.match(mainSrc, /return replayViewState\(s, flow\.tape, replayOverlay\);/, "main.js uses cached replayOverlay for teach tape");
  assert.doesNotMatch(mainSrc, /const drawState = ser && s\.phase === "dead" && !replay \? \{ \.\.\.s/, "main.js no longer allocates a fresh drawState object every dead-ball paint");
  assert.doesNotMatch(mainSrc, /const boardState = ser\s*\?\s*\{ \.\.\.s/, "main.js no longer allocates a fresh boardState object every sideline paint");
});

test("#179 call rules in first person: checked calls speak code word only and show book names, motion stays set, situations follow clock rules", async () => {
  const { createGame, startSnap, buildScenario } = await sim("game.js");
  const { step, command } = await sim("engine.js");
  const { createRng } = await sim("rng.js");
  const { KNOBS } = await sim("knobs.js");
  const { CENTER_X } = await sim("field.js");
  const { CONCEPTS } = await sim("offense.js");
  const { hasShortFirstRead } = await sim("playbooks.js");
  const { callProfile } = await load("js/app/situations-flow.js");
  const { createGameEvents, EV } = await load("js/app/game-events.js");
  const { wireSound } = await load("js/app/sound-wiring.js");
  const { SNAP_OPTIONS } = await fp("options.js");
  const { playDiagram } = await fp("play-card.js");

  // 1. Checked call shows playbook concept name on the Play Card and speaks only the code word at the line.
  const g = createGame("daily", KNOBS, { playbook: "shanahan", dateKey: "2026-12-14" });
  const sc = buildScenario(createRng(77), { down: 1, togo: 10, los: 35, ballX: CENTER_X }, KNOBS, { book: "shanahan" });
  const st = startSnap(g, sc, SNAP_OPTIONS);
  st.atLine = true;
  const aud = st.audibles.find((k) => st.book.conceptNames[k] && st.book.conceptNames[k] !== CONCEPTS[k].name) || st.audibles[0];
  command(st, { type: "audible", concept: aud });
  const { fitPlayName } = await sim("offense.js");
  const expectedBookName = fitPlayName(st.book.conceptNames[aud] || CONCEPTS[aud].name, { formation: st.formation });
  assert.equal(playDiagram(st, sc).title, expectedBookName, "Play Card title shows fitted playbook concept name after audible");

  const spoken = [];
  const events = createGameEvents();
  const fakeAudio = {
    calling: false,
    setSituation() {},
    playCall() { return { duration: 1 }; },
    cutRadio() {},
    react() {},
    qb: {
      breakHuddle() {},
      mike() { return 0; },
      slide() {},
      hut() {},
      killWord(w) { spoken.push(["kill", w]); },
      code(w) { spoken.push(["code", w]); },
      hardCount() {},
      maxProtect() {},
      bark() {},
    },
  };
  wireSound(events, fakeAudio);
  events.emit(EV.KILL, { code: "Kill", concept: expectedBookName, text: `Kill! ${expectedBookName}` });
  events.emit(EV.AUDIBLE, { code: st.audibleCode, concept: expectedBookName, text: `${st.audibleCode}! ${expectedBookName}` });
  assert.deepEqual(spoken, [["kill", "Kill"], ["code", st.audibleCode]], "checks at the line speak only the code word");

  // 2. Motion man stays completely set after motion finishes in first person.
  let motionState = null;
  for (let seed = 1; seed <= 80 && !motionState; seed++) {
    const scM = buildScenario(createRng(seed), { down: 1, togo: 10, los: 35, ballX: CENTER_X }, KNOBS, { book: "shanahan" });
    const sM = startSnap(g, scM, SNAP_OPTIONS);
    if (sM.motionMan && sM.motionType !== "jet") {
      sM.atLine = true;
      sM.atLineT = 0;
      for (let i = 0; i < 400 && !(sM.motion && sM.motion.done); i++) step(sM);
      if (sM.motion && sM.motion.done) motionState = sM;
    }
  }
  assert.ok(motionState, "found a first-person snap with set motion");
  const mm = motionState.byId[motionState.motion.id];
  const setX = mm.x;
  const setY = mm.y;
  for (let i = 0; i < 60; i++) step(motionState);
  assert.equal(mm.vx, 0, "motion man vx stays 0 after setting");
  assert.equal(mm.vy, 0, "motion man vy stays 0 after setting");
  assert.equal(mm.x, setX, "motion man x stays fixed after setting");
  assert.equal(mm.y, setY, "motion man y stays fixed after setting");

  // 3. First-person situations calls follow the clock rules (0 TO two-minute = no motion/shift/on-two; <=25s = no short first read).
  const twoMinNoTo = { down: 1, togo: 10, los: 25, ballX: CENTER_X, quarter: 4, clock: 81, us: 17, them: 17, timeouts: 0, oppTimeouts: 0, running: true };
  const prof = callProfile(twoMinNoTo, { kind: "score_fg" });
  const twoMin20s = { ...twoMinNoTo, clock: 20 };
  const prof20 = callProfile(twoMin20s, { kind: "score_fg" });
  for (let i = 0; i < 40; i++) {
    const s81 = startSnap(g, buildScenario(createRng(`fp-2m-${i}`), { ...twoMinNoTo, clock: "1:21", situationCall: prof }, KNOBS, { book: "shanahan" }), SNAP_OPTIONS);
    assert.equal(s81.motionMan, null, `two-minute 0-TO snap ${i} has no motion`);
    assert.ok(!s81.shifts, `two-minute 0-TO snap ${i} has no shift`);
    assert.equal(s81.snapCount, 1, `two-minute 0-TO snap ${i} is never on two`);
    if (i < 5) {
      s81.atLine = true;
      s81.atLineT = 0;
      for (let k = 0; k < 150; k++) step(s81);
      assert.ok(!s81.shifts && !s81.motion, `two-minute 0-TO snap ${i} never triggers auto shift or motion at the line`);
    }

    const sc20 = buildScenario(createRng(`fp-25s-${i}`), { ...twoMin20s, clock: "0:20", situationCall: prof20 }, KNOBS, { book: "shanahan" });
    assert.equal(hasShortFirstRead(sc20.concept), false, `<=25s snap ${i} (${sc20.concept}) has no short first read`);
  }
});

test("spike, kneel, and new snap clear any previous play's bark and stop pumping stale events during sitSnap", () => {
  const mainSrc = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "main.js"), "utf8");
  const startSitSnapMatch = mainSrc.match(/function startSitSnap\(kind\)\s*\{[\s\S]*?\n\}/);
  assert.ok(startSitSnapMatch, "startSitSnap exists in qb/fp/js/main.js");
  assert.match(startSitSnapMatch[0], /flow\.pumpEvents\(\);\s*clearBark\(\);/, "startSitSnap drains pending events and clears previous play's bark");

  const snapStartingMatch = mainSrc.match(/snapStarting\(\)\s*\{[\s\S]*?\n    \},/);
  assert.ok(snapStartingMatch, "snapStarting exists in qb/fp/js/main.js");
  assert.match(snapStartingMatch[0], /clearBark\(\);/, "snapStarting clears previous play's bark on a new snap");

  const clearBarkMatch = mainSrc.match(/function clearBark\(\)\s*\{[\s\S]*?\n\}/);
  assert.ok(clearBarkMatch, "clearBark exists in qb/fp/js/main.js");
  assert.match(clearBarkMatch[0], /bark\.textContent = "";[\s\S]*bark\.hidden = true;/, "clearBark clears bark text and hides the element");

  assert.match(mainSrc, /if \(!app\.sitSnap && !app\.sideline\) flow\.pumpEvents\(\);/, "tickHud does not pump stale play events during spike/kneel or sideline");
});

test("fitPlayName strips Bunch from Reid's mesh checked to from Gun Trips Left on the Play Card and conceptLabel", async () => {
  const [{ createGame, startSnap }, { KNOBS }, { command }, { CENTER_X }, { playDiagram }] = await Promise.all([
    sim("game.js"), sim("knobs.js"), sim("engine.js"), sim("field.js"), fp("play-card.js"),
  ]);
  const g = createGame("daily", KNOBS, { dateKey: "2026-12-10", playbook: "reid", snapOptions: OPTIONS });
  const sc = { down: 1, togo: 10, los: 35, ballX: CENTER_X, formation: "gunTrips", concept: "flood", kill: "insideZone", coverage: "cover3", dir: 1, book: "reid", snapCount: 1, seed: 42 };
  const st = startSnap(g, sc);
  command(st, { type: "audible", concept: "mesh" });
  const diag = playDiagram(st, sc);
  assert.equal(diag.title, "Mesh", "Reid's mesh checked to from gunTrips reads Mesh without Bunch");
  assert.ok(!/\bbunch\b/i.test(diag.title), "Play Card title drops Bunch outside gunBunch");

  const mainSrc = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "main.js"), "utf8");
  assert.match(mainSrc, /const conceptLabel = \(s, k\) => fitPlayName\(/, "conceptLabel passes names through fitPlayName");
});

test("motion.settle clears the Play Card motion arrow and armed snaps still fire cleanly across across/return vs cover0", async () => {
  const [{ createGame, startSnap }, { KNOBS }, { command, step }, { CENTER_X }, { playDiagram }] = await Promise.all([
    sim("game.js"), sim("knobs.js"), sim("engine.js"), sim("field.js"), fp("play-card.js"),
  ]);
  const g = createGame("daily", KNOBS, { dateKey: "2026-12-10", playbook: "shanahan", snapOptions: OPTIONS });
  const combos = [
    ["gunDoubles", "across"],
    ["gunDoubles", "return"],
    ["gunSpread10", "across"],
    ["gunSpread10", "return"],
    ["gunBunch", "across"],
    ["gunBunch", "return"],
  ];
  for (const [formation, motion] of combos) {
    const sc = { down: 1, togo: 10, los: 35, ballX: CENTER_X, formation, concept: "mesh", kill: "insideZone", coverage: "cover0", dir: 1, book: "shanahan", snapCount: 1, motion: { type: motion }, seed: 7 };
    const st = startSnap(g, sc);
    st.atLine = true;
    st.atLineT = 0;
    let checkedSettle = false;
    let armedSnap = false;
    for (let i = 0; i < 400 && st.phase === "presnap"; i++) {
      step(st);
      if (st.motion && st.motion.settle && !st.motion.done) {
        checkedSettle = true;
        const sk = playDiagram(st, sc).skills.find((k) => k.id === st.motion.id);
        assert.deepEqual(sk.motion, [], `${formation}/${motion} vs cover0 hides stale motion lead arrow during m.settle`);
        if (!armedSnap) {
          command(st, { type: "hut" });
          armedSnap = true;
        }
      }
      if (st.motion && st.motion.done && !armedSnap) {
        command(st, { type: "hut" });
        armedSnap = true;
      }
    }
    if (!armedSnap) {
      command(st, { type: "hut" });
      for (let i = 0; i < 120 && st.phase === "presnap"; i++) step(st);
    }
    assert.equal(st.phase, "live", `${formation}/${motion} vs cover0 snaps cleanly into live play${checkedSettle ? " after arming during settle" : ""}`);
  }

  // Directly exercise playDiagram's m.settle guard (planFollowerLane avoids most live settle windows)
  const scSettle = { down: 1, togo: 10, los: 35, ballX: CENTER_X, formation: "gunDoubles", concept: "mesh", kill: "insideZone", coverage: "cover0", dir: 1, book: "shanahan", snapCount: 1, motion: { type: "across" }, seed: 7 };
  const stSettle = startSnap(g, scSettle);
  stSettle.atLine = true;
  stSettle.atLineT = 0;
  for (let i = 0; i < 120 && !stSettle.motion; i++) step(stSettle);
  assert.ok(stSettle.motion && !stSettle.motion.done, "motion starts before settle guard check");
  const activeArrow = playDiagram(stSettle, scSettle).skills.find((k) => k.id === stSettle.motion.id).motion;
  assert.ok(activeArrow.length >= 2, "active motion shows lead arrow on Play Card");
  stSettle.motion.settle = stSettle.defense.map((d) => ({ x: d.x, y: d.y }));
  const settleArrow = playDiagram(stSettle, scSettle).skills.find((k) => k.id === stSettle.motion.id).motion;
  assert.deepEqual(settleArrow, [], "motion.settle clears the Play Card motion arrow");

  // Also verify shift + realign arms and snaps cleanly once SHIFT_SET_TIME and realign complete
  const scShift = { down: 1, togo: 10, los: 35, ballX: CENTER_X, formation: "ucDoubles", concept: "mesh", kill: "insideZone", coverage: "cover0", dir: 1, book: "johnson", snapCount: 1, motion: { type: "shift" }, seed: 7 };
  const stShift = startSnap(g, scShift);
  stShift.atLine = true;
  stShift.atLineT = 0;
  let sawRealign = false;
  let shiftArmed = false;
  for (let i = 0; i < 500 && stShift.phase === "presnap"; i++) {
    step(stShift);
    if (stShift.realign && stShift.realign.active) {
      sawRealign = true;
      if (!shiftArmed) {
        command(stShift, { type: "hut" });
        shiftArmed = true;
      }
    }
  }
  assert.ok(sawRealign, "shift vs cover0 entered defensive realignment");
  assert.equal(stShift.phase, "live", "armed snap during shift realignment fires cleanly into live play");

  const mainSrc = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "main.js"), "utf8");
  assert.match(mainSrc, /s\.motion\.settle\s*\?\s*"s"/, "playCardKey distinguishes motion.settle from active motion and done");
});

test("under-center PA boot keeps helmet eyes forward during fake and clearNearLens routes backs around the hip cleanly", async () => {
  const [{ createGame, startSnap }, { KNOBS }, { command, step }, { CENTER_X }, v] = await Promise.all([
    sim("game.js"), sim("knobs.js"), sim("engine.js"), sim("field.js"), fp("view.js"),
  ]);
  const g = createGame("daily", KNOBS, { dateKey: "2026-12-10", playbook: "reid", snapOptions: OPTIONS });
  const sc = { down: 1, togo: 10, los: 35, ballX: CENTER_X, formation: "iPro", concept: "paBoot", kill: "insideZone", coverage: "cover3", dir: 1, book: "reid", snapCount: 1, motion: null, seed: 42 };
  const st = startSnap(g, sc);
  command(st, { type: "hut" });
  const view = v.createView();
  const mem = new Map();
  const ctx = { eye: null, qbX: st.qb.x, qbY: st.qb.y, look: { yaw: 0, pitch: 0 }, mouseLook: false, ball: [st.ball.x, st.ball.y, 1], deadFor: 0, calm: true };
  let minD = Infinity;
  let maxYawOff = 0;
  let maxShift = 0;
  let maxShiftJump = 0;
  let prevShift = 0;
  let shiftedCount = 0;
  let prevSide = null;
  for (let f = 0; f < 105; f++) {
    step(st);
    ctx.eye = [st.qb.x, st.qb.y, 1.78];
    ctx.qbX = st.qb.x;
    ctx.qbY = st.qb.y;
    v.updateView(view, st, ctx, 1 / 60);
    if (st.drop && st.drop.fake) {
      maxYawOff = Math.max(maxYawOff, Math.abs(v.angleDiff(view.yaw, Math.PI / 2)));
    }
    const origX = new Map(st.offense.map((p) => [p.id, p.x]));
    const rest = v.clearNearLens(st, view, mem, 0, 1 / 60);
    if (rest && rest.length) shiftedCount++;
    const fb = st.byId.o_F;
    const shift = fb.x - origX.get("o_F");
    maxShift = Math.max(maxShift, Math.abs(shift));
    maxShiftJump = Math.max(maxShiftJump, Math.abs(shift - prevShift));
    prevShift = shift;
    const d = Math.hypot(fb.x - view.x, fb.y - view.y);
    if (d < minD) minD = d;
    if (mem.has("o_F")) {
      const side = mem.get("o_F").side;
      if (prevSide !== null) assert.equal(side, prevSide, "passing side stays latched without flipping mid-pass");
      prevSide = side;
    }
    v.restoreNearLens(rest);
    for (const p of st.offense) {
      assert.equal(p.x, origX.get(p.id), `restoreNearLens restores exact sim x for ${p.id}`);
    }
  }
  assert.ok(maxYawOff < 0.75, `PA boot fake keeps helmet facing downfield (max yaw off downfield: ${maxYawOff.toFixed(2)} rad)`);
  assert.ok(shiftedCount > 0, "clearNearLens actively routes the passing back around the hip");
  assert.ok(minD >= 1.25, `fullback stays clear of the helmet lens while passing (min dist: ${minD.toFixed(2)} yd)`);
  assert.ok(maxShift <= 0.855, `near-lens bubble stays bounded (got ${maxShift.toFixed(3)} yd)`);
  assert.ok(maxShiftJump < 0.18, `clearNearLens fades smoothly with no jump at the fade boundary (max step: ${maxShiftJump.toFixed(3)} yd)`);
});

test("clearNearLens leaves all under-center handoffs unshifted with zero carrier-frame pop", async () => {
  const [{ PLAYBOOK_ORDER, RUN_PACKAGES }, { FORMATIONS }, { KNOBS }, { createSnap, step, command, DT }, { createRunFilm }, { CENTER_X }, v] = await Promise.all([
    sim("playbooks.js"), sim("offense.js"), sim("knobs.js"), sim("engine.js"), sim("run-film.js"), sim("field.js"), fp("view.js"),
  ]);
  const ucFormations = Object.keys(FORMATIONS).filter((k) => FORMATIONS[k].qb === "center");
  let checked = 0;
  for (const b of PLAYBOOK_ORDER) {
    for (const fm of ucFormations) {
      for (const [runType] of RUN_PACKAGES[b]) {
        for (const dir of [1, -1]) {
          checked++;
          const st = createSnap({ seed: 7000 + checked, knobs: KNOBS, auto: true, ballX: CENTER_X, formation: fm, dir, concept: "zoneRun", runType, kill: "stick", coverage: "cover3", los: 40, down: 1, togo: 10, fullCall: true, protectionCalls: true, scramble: true });
          const view = v.createView();
          const cam = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 66 };
          const mem = new Map();
          command(st, { type: "set" });
          let prevDrawnX = null;
          let prevRawX = null;
          let film = null;
          for (let f = 0; f < 95; f++) {
            if (f === 10) command(st, { type: "snap" });
            if (film) film.step(DT);
            else step(st, DT);
            if (st.phase === "dead" && st.rpoGave && !film) film = createRunFilm(st);
            v.updateView(view, st, { eye: [st.qb.x, st.qb.y, 1.72], head: null, sacker: null, qbX: st.qb.x, qbY: st.qb.y, look: { yaw: 0, pitch: 0 }, mouseLook: false, ball: [0, 0, 0], deadFor: 0, calm: true }, DT);
            v.cameraOf(view, f * DT, cam);
            const sh = st.phase === "live" ? v.clearNearLens(st, cam, mem, 0, DT) : null;
            assert.equal(sh, null, `${b}/${fm}/${runType} dir=${dir} t=${st.t.toFixed(2)}: run handoff must not shift the mesh back`);
            const rb = st.byRole.rb;
            if (rb) {
              if (prevDrawnX !== null) {
                assert.ok(Math.abs((rb.x - prevDrawnX) - (rb.x - prevRawX)) < 1e-6, `${b}/${fm}/${runType}: zero carrier-frame pop`);
              }
              prevDrawnX = rb.x;
              prevRawX = rb.x;
            }
            v.restoreNearLens(sh);
            if (st.phase === "dead" && !film) break;
          }
        }
      }
    }
  }
  assert.ok(checked >= 200, `checked all under-center run packages (${checked} snaps)`);
});

test("clearNearLens preserves blitz pickups, non-PA blockers, and route/checkdown backs across all under-center snaps", async () => {
  const [{ PLAYBOOKS, PLAYBOOK_ORDER, bookSetup }, { FORMATIONS }, { KNOBS }, { createSnap, step, command, DT }, { CENTER_X }, v] = await Promise.all([
    sim("playbooks.js"), sim("offense.js"), sim("knobs.js"), sim("engine.js"), sim("field.js"), fp("view.js"),
  ]);
  let snaps = 0;
  let maxBlockerShift = 0;
  let maxFreeShift = 0;
  let blitzWidened = 0;
  let nonBootRouteMoved = 0;
  let meshNear = Infinity;
  let nonPaMoved = 0;
  for (const b of PLAYBOOK_ORDER) {
    for (const play of PLAYBOOKS[b].plays) {
      const fms = (play.formations || []).filter((fm) => FORMATIONS[fm]?.qb === "center");
      for (const fm of fms) {
        for (const dir of [1, -1]) {
          for (const cov of ["cover3", "cover0", "cover1Blitz"]) {
            snaps++;
            const st = createSnap({ seed: 2000 + snaps, knobs: KNOBS, auto: true, ballX: CENTER_X, formation: fm, dir, concept: play.concept, runType: play.runType, kill: "stick", coverage: cov, los: 40, down: 1, togo: 10, book: bookSetup(b, play, fm), fullCall: true, protectionCalls: true, scramble: true });
            const view = v.createView();
            const cam = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 66 };
            const mem = new Map();
            command(st, { type: "set" });
            for (let f = 0; f < 220; f++) {
              if (f === 10) command(st, { type: "snap" });
              step(st, DT);
              v.updateView(view, st, { eye: [st.qb.x, st.qb.y, 1.72], head: null, sacker: null, qbX: st.qb.x, qbY: st.qb.y, look: { yaw: 0, pitch: 0 }, mouseLook: false, ball: [0, 0, 0], deadFor: 0, calm: true }, DT);
              v.cameraOf(view, f * DT, cam);
              const sh = st.phase === "live" ? v.clearNearLens(st, cam, mem, 0, DT) : null;
              if (sh) {
                if (!(st.drop && st.drop.fake > 0)) nonPaMoved++;
                for (const [p, rawX] of sh) {
                  const shift = Math.abs(p.x - rawX);
                  assert.ok(p.pos === "RB" || p.pos === "FB", `only RB/FB may shift, got ${p.id} (${p.pos})`);
                  if (p.block) {
                    if (shift > maxBlockerShift) maxBlockerShift = shift;
                  } else if (shift > maxFreeShift) {
                    maxFreeShift = shift;
                  }
                  // A route back who sells the fake comes through the mesh at his hip. He may be drawn
                  // around it while he passes, and is back on his own path once he is clear.
                  const mesh = st.mesh && st.mesh.kind === "fake" && st.mesh.rb === p.id && st.playAction && st.playAction.then === "route" ? st.mesh : null;
                  const passing = !!mesh && st.t >= mesh.t0 - 0.4 && st.t <= mesh.t1 + 0.4;
                  if (passing) meshNear = Math.min(meshNear, Math.hypot(p.x - cam.x, p.y - cam.y));
                  if (p.status === "route" && p.routeKey !== "stalk" && shift > 0.05 && !passing && !(st.bootSide && p.pos === "FB")) nonBootRouteMoved++;
                  const r = p.block && p.block.rusherId && st.byId[p.block.rusherId];
                  if (r) {
                    const delta = Math.hypot(p.x - r.x, p.y - r.y) - Math.hypot(rawX - r.x, p.y - r.y);
                    if (delta > 0.35) blitzWidened++;
                  }
                  if (p.status === "blocking" || p.block) {
                    let nearR = null;
                    let nearRaw = Infinity;
                    for (const d of st.rushers || []) {
                      const rd = Math.hypot(rawX - d.x, p.y - d.y);
                      if (rd < nearRaw) { nearRaw = rd; nearR = d; }
                    }
                    if (nearR && nearRaw < 1.8 && Math.hypot(p.x - nearR.x, p.y - nearR.y) - nearRaw > 0.35) blitzWidened++;
                  }
                }
              }
              v.restoreNearLens(sh);
              if (st.phase === "dead") break;
            }
          }
        }
      }
    }
  }
  assert.ok(snaps >= 120, `audited all under-center book snaps (${snaps})`);
  assert.equal(nonPaMoved, 0, "non-PA plays (TE Screen, Dagger-Stick, Shallow, runs) are never shifted");
  assert.equal(nonBootRouteMoved, 0, "non-boot route and checkdown backs are never displaced outside their pass through the mesh");
  assert.ok(meshNear >= 1.25, `a route back passing through the mesh is drawn clear of the lens (min dist: ${meshNear.toFixed(2)} yd)`);
  assert.equal(blitzWidened, 0, "no blitz-pickup or pass-pro blocker gap widens past 0.35 yd");
  assert.ok(maxBlockerShift <= 0.785, `blocker near-lens shift stays capped at 0.78 yd (got ${maxBlockerShift.toFixed(3)} yd)`);
  assert.ok(maxFreeShift <= 0.855, `free PA fullback visor clearance stays capped at 0.85 yd (got ${maxFreeShift.toFixed(3)} yd)`);
});

test("0 helmet lens breaches across all under-center PA and run configs (default and ?fake=turn)", async () => {
  const [{ PLAYBOOKS, PLAYBOOK_ORDER, bookSetup }, { FORMATIONS }, { KNOBS }, { createSnap, step, command, DT }, { CENTER_X }, { createMotion, createMeshEase, createApart }, { parseClips, createCaptured, createEyeGuard }, { buildOf }, v] = await Promise.all([
    sim("playbooks.js"), sim("offense.js"), sim("knobs.js"), sim("engine.js"), sim("field.js"),
    import(pathToFileURL(path.join(ROOT, "qb", "js", "gameday", "motion.js")).href),
    import(pathToFileURL(path.join(ROOT, "qb", "js", "gameday", "captured.js")).href),
    import(pathToFileURL(path.join(ROOT, "qb", "js", "gameday", "rig.js")).href),
    fp("view.js"),
  ]);
  const mocap = parseClips(fs.readFileSync(path.join(ROOT, "qb", "js", "gameday", "assets", "mocap.bin")).buffer);
  const ucPlays = [];
  for (const b of PLAYBOOK_ORDER) {
    for (const play of PLAYBOOKS[b].plays) {
      for (const fm of (play.formations || []).filter((f) => FORMATIONS[f]?.qb === "center")) ucPlays.push([b, play, fm]);
    }
  }
  const origTurn = v.FAKE_TURN.on;
  const origTall = v.TALL.on;
  try {
    for (const fakeTurn of [false, true]) {
      v.FAKE_TURN.on = fakeTurn;
      v.TALL.on = false;
      let checked = 0;
      for (const [b, play, fm] of ucPlays) {
        for (const dir of [1, -1]) {
          checked++;
          const st = createSnap({ seed: 4000 + checked, knobs: KNOBS, auto: true, ballX: CENTER_X, formation: fm, dir, concept: play.concept, runType: play.runType, kill: "stick", coverage: "cover3", los: 40, down: 1, togo: 10, book: bookSetup(b, play, fm), fullCall: true, protectionCalls: true, scramble: true });
          const view = v.createView();
          const cam = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 66 };
          const mem = new Map();
          const motion = createMotion();
          const captured = createCaptured(mocap);
          const meshEase = createMeshEase();
          const apart = createApart();
          const eyeGuard = createEyeGuard();
          command(st, { type: "set" });
          let appEye = null;
          let appHead = null;
          let appEyeOff = null;
          let qbHidden = false;
          for (let f = 0; f < 120; f++) {
            if (f === 10) command(st, { type: "snap" });
            step(st, DT);
            const now = f * DT;
            v.updateView(view, st, { eye: appEye, head: appHead, sacker: null, qbX: st.qb.x, qbY: st.qb.y, look: { yaw: 0, pitch: 0 }, mouseLook: false, ball: [0, 0, 0], deadFor: 0, calm: true }, DT);
            v.cameraOf(view, now, cam);
            const hideQb = st.phase === "presnap"
              ? cam.y < st.qb.y - 0.15
              : st.phase === "live" && !st.qbRunner && !st.scramble && !st.qbSet && cam.y < st.qb.y - (qbHidden ? 0.05 : 0.25) && (qbHidden || st.t < 0.1);
            const sh = st.phase === "live" ? v.clearNearLens(st, cam, mem, 0, DT) : null;
            const meshed = meshEase.update(st, now, false, false);
            const ctx = { state: st, lead: 0, huddle: false, fallers: null, deadFor: 0, replay: false, snap: f === 0, eyes: st.qb.id, eyesUp: view.over, alone: eyeGuard.alone() };
            const list = [];
            for (const p of [...st.offense, ...st.defense]) {
              if (hideQb && p === st.qb) continue;
              const pose = motion.pose(p, ctx, now, null, false);
              let x = p.x;
              let y = p.y;
              const mo = meshed && meshed.get(p.id);
              if (mo) { x += mo[0]; y += mo[1]; }
              list.push({ p, x, y, pose, build: buildOf(p), uni: {} });
            }
            apart.update(list, 1, DT, f === 0, st.phase !== "presnap");
            for (const it of list) it.J = captured.joints(it, ctx, now, 1);
            const qbIt = list.find((it) => it.p === st.qb);
            let meEye = null;
            let meLook = null;
            if (qbIt) {
              const Jq = qbIt.J;
              const hr = 0.15 * Jq.k;
              meEye = [Jq.head[0] + Jq.headFwd[0] * hr * 0.55, Jq.head[1] + Jq.headFwd[1] * hr * 0.55, Jq.head[2] + Jq.headFwd[2] * hr * 0.55 + hr * 0.1];
              meLook = Jq.headFwd;
              eyeGuard.clear(list, st.qb.id, now, meEye, f === 0);
            } else {
              eyeGuard.clear(list, undefined, now, null, f === 0);
            }
            if (!hideQb && meEye) {
              if (qbHidden) appEyeOff = [cam.x - meEye[0], cam.y - meEye[1], cam.z - meEye[2]];
              else if (appEyeOff) {
                const dec = Math.exp(-DT * 10);
                appEyeOff[0] *= dec; appEyeOff[1] *= dec; appEyeOff[2] *= dec;
                if (Math.hypot(...appEyeOff) < 1e-3) appEyeOff = null;
              }
              appEye = appEyeOff ? [meEye[0] + appEyeOff[0], meEye[1] + appEyeOff[1], meEye[2] + appEyeOff[2]] : meEye;
              appHead = meLook;
            } else {
              appEye = [st.qb.x, st.qb.y, appEye ? appEye[2] : 1.72];
              appHead = null;
              appEyeOff = null;
            }
            qbHidden = hideQb;
            if (st.phase === "live") {
              for (const it of list) {
                if (it.p === st.qb) continue;
                const dHead = Math.hypot(it.J.head[0] - cam.x, it.J.head[1] - cam.y, it.J.head[2] - cam.z);
                const dChest = Math.hypot(it.J.chest[0] - cam.x, it.J.chest[1] - cam.y, it.J.chest[2] - cam.z);
                assert.ok(dHead >= 0.205, `fakeTurn=${fakeTurn} ${b}/${play.name}/${fm} dir=${dir} ${it.p.id} t=${st.t.toFixed(2)}: head breach ${dHead.toFixed(3)}`);
                assert.ok(dChest >= 0.32, `fakeTurn=${fakeTurn} ${b}/${play.name}/${fm} dir=${dir} ${it.p.id} t=${st.t.toFixed(2)}: chest breach ${dChest.toFixed(3)}`);
              }
            }
            v.restoreNearLens(sh);
            if (st.phase === "dead") break;
          }
        }
      }
      assert.ok(checked >= 36, `checked ${checked} under-center snaps with fakeTurn=${fakeTurn}`);
    }
  } finally {
    v.FAKE_TURN.on = origTurn;
    v.TALL.on = origTall;
  }
});

test("?fake=turn switch turns the helmet to the back through the mesh on under-center boots and returns downfield", async () => {
  const [{ PLAYBOOKS, bookSetup }, { KNOBS }, { createSnap, step, command, DT }, { CENTER_X }, v] = await Promise.all([
    sim("playbooks.js"), sim("knobs.js"), sim("engine.js"), sim("field.js"), fp("view.js"),
  ]);
  const mainSrc = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "main.js"), "utf8");
  assert.match(mainSrc, /FAKE_TURN\.on\s*=\s*params\.get\("fake"\)\s*===\s*"turn"/, "main.js gates FAKE_TURN behind ?fake=turn");
  assert.equal(v.FAKE_TURN.on, false, "FAKE_TURN defaults to false so default keeps eyes downfield");

  const cases = [
    ["shanahan", "Boot Keeper", "iPro"],
    ["johnson", "Boot Flood", "aceTwins"],
  ];
  const origTurn = v.FAKE_TURN.on;
  const origTall = v.TALL.on;
  try {
    for (const [b, name, fm] of cases) {
      const play = PLAYBOOKS[b].plays.find((p) => p.name === name);
      for (const dir of [1, -1]) {
        for (const tall of [false, true]) {
          v.FAKE_TURN.on = true;
          v.TALL.on = tall;
          const st = createSnap({ seed: 42, knobs: KNOBS, auto: false, ballX: CENTER_X, formation: fm, dir, concept: play.concept, kill: "stick", coverage: "cover3", los: 35, down: 1, togo: 10, book: bookSetup(b, play, fm), fullCall: true });
          const view = v.createView();
          const cam = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 66 };
          command(st, { type: "set" });
          let maxOffDown = 0;
          let rbSeenAtMesh = 0;
          let returned = false;
          for (let f = 0; f < 110; f++) {
            if (f === 10) command(st, { type: "snap" });
            step(st, DT);
            v.updateView(view, st, { eye: [st.qb.x, st.qb.y, tall ? 1.88 : 1.72], head: null, sacker: null, qbX: st.qb.x, qbY: st.qb.y, look: { yaw: 0, pitch: 0 }, mouseLook: false, ball: [0, 0, 0], deadFor: 0, calm: true }, DT);
            v.cameraOf(view, f * DT, cam);
            if (st.phase === "live") {
              const offDown = Math.abs(v.angleDiff(cam.yaw, Math.PI / 2));
              if (offDown > maxOffDown) maxOffDown = offDown;
              if (maxOffDown > 2.2 && st.t > 1.25 && offDown < 1.3) returned = true;
              const rb = st.byRole.rb;
              if (rb && st.t >= 0.4 && rb.y <= cam.y - 0.85) {
                const offRb = Math.abs(v.angleDiff(cam.yaw, Math.atan2(rb.y - cam.y, rb.x - cam.x)));
                if (offRb < 0.55) rbSeenAtMesh++;
              }
            }
          }
          assert.ok(maxOffDown > 2.2, `${b}/${name}/${fm} dir=${dir} tall=${tall}: turns back toward mesh (${maxOffDown.toFixed(2)} rad)`);
          assert.ok(rbSeenAtMesh >= 20, `${b}/${name}/${fm} dir=${dir} tall=${tall}: keeps RB in view up to mesh (${rbSeenAtMesh} frames)`);
          assert.ok(returned, `${b}/${name}/${fm} dir=${dir} tall=${tall}: swings cleanly back downfield after fake`);
        }
      }
    }
  } finally {
    v.FAKE_TURN.on = origTurn;
    v.TALL.on = origTall;
  }
});

test("playDiagram title, snapPlayName, wristbandRows, and SHIFT! barks agree across all playbooks, motions, checks, and Johnson's Daily snaps", async () => {
  const [{ PLAYBOOKS, PLAYBOOK_ORDER, bookSetup }, { KNOBS }, { createSnap, command, step }, { CENTER_X }, { createGame, snapSetup }, { unpack }, { dailyRequest }, { snapPlayName, wristbandRows }, { snapPlayName: panelSnapPlayName }, { playDiagram }] = await Promise.all([
    sim("playbooks.js"), sim("knobs.js"), sim("engine.js"), sim("field.js"), sim("game.js"), load("js/app/first-snaps.js"), load("js/app/daily-request.js"), load("js/app/snap-flow.js"), load("js/ui/panels.js"), fp("play-card.js"),
  ]);
  assert.equal(panelSnapPlayName, snapPlayName, "panels.js re-exports snap-flow.js snapPlayName");
  const motions = [undefined, null, { type: "shift" }, { type: "across" }, { type: "return" }, { type: "jet" }];
  let checked = 0;
  for (const b of PLAYBOOK_ORDER) {
    for (const play of PLAYBOOKS[b].plays) {
      const fms = [...new Set([...(play.formations || []), ...(play.gunFormations || [])])];
      for (const fm of fms) {
        for (const motion of motions) {
          checked++;
          const st = createSnap({ seed: 42, knobs: KNOBS, auto: true, ballX: CENTER_X, formation: fm, dir: 1, concept: play.concept, runType: play.runType, kill: "stick", coverage: "cover3", los: 40, down: 1, togo: 10, book: bookSetup(b, play, fm), ...(motion !== undefined ? { motion } : {}), fullCall: true });
          const sc = { play, book: b };
          const diag = playDiagram(st, sc);
          const actualShift = !!(st.motionMan && st.motionType === "shift");
          const expectedTitle = snapPlayName(st, sc);
          const realTile = wristbandRows(st, sc).rows.find((r) => r.real);
          const callConcept = st.call.find((t) => t.kind === "concept")?.text;
          assert.equal(diag.title, expectedTitle, `${b}/${play.name}/${fm} motion=${motion ? motion.type : String(motion)}: card title "${diag.title}" matches snapPlayName "${expectedTitle}"`);
          assert.equal(realTile && realTile.name, expectedTitle, `${b}/${play.name}/${fm}: wristband real tile agrees with snapPlayName`);
          if (!actualShift) {
            assert.equal(diag.title, callConcept, `${b}/${play.name}/${fm} non-shift: card title "${diag.title}" matches s.call "${callConcept}"`);
            assert.ok(!/\bshift\b/i.test(diag.title), `${b}/${play.name}/${fm} non-shift: no Shift leak in card title`);
          }
          if (fm !== "gunBunch") assert.ok(!/\bbunch\b/i.test(diag.title), `${b}/${play.name}/${fm}: no Bunch leak`);
          if (fm !== "tight13") assert.ok(!/\b13\b/.test(diag.title), `${b}/${play.name}/${fm}: no 13 leak`);
        }
      }
    }
  }
  assert.ok(checked >= 288, `checked all opening call combinations (${checked})`);

  // Explicitly verify Johnson Shift Slant-Flat across non-shifting gunTrips and shifting ucDoubles + checks
  const slantFlat = PLAYBOOKS.johnson.plays.find((p) => p.concept === "slantFlat");
  for (const mType of [undefined, null, "across", "return", "jet", "shift"]) {
    const st = createSnap({ seed: 42, knobs: KNOBS, auto: true, ballX: CENTER_X, formation: "gunTrips", dir: 1, concept: slantFlat.concept, kill: "stick", coverage: "cover3", los: 40, down: 1, togo: 10, book: bookSetup("johnson", slantFlat, "gunTrips"), ...(mType !== undefined ? { motion: mType ? { type: mType } : null } : {}), fullCall: true });
    assert.equal(playDiagram(st, { play: slantFlat, book: "johnson" }).title, "Slant-Flat", `Johnson gunTrips ${String(mType)} reads Slant-Flat without Shift`);
  }
  const stUcShift = createSnap({ seed: 42, knobs: KNOBS, auto: true, ballX: CENTER_X, formation: "ucDoubles", dir: 1, concept: slantFlat.concept, kill: "stick", coverage: "cover3", los: 40, down: 1, togo: 10, book: bookSetup("johnson", slantFlat, "ucDoubles"), motion: { type: "shift" }, fullCall: true });
  assert.equal(stUcShift.motionType, "shift", "ucDoubles shift assigns a shifting man");
  assert.equal(playDiagram(stUcShift, { play: slantFlat, book: "johnson" }).title, "Shift Slant-Flat", "Johnson ucDoubles actual shift keeps Shift Slant-Flat");
  command(stUcShift, { type: "audible", concept: "mesh" });
  assert.equal(playDiagram(stUcShift, { play: slantFlat, book: "johnson" }).title, "Mesh", "checking to Mesh reads Mesh without Bunch or Shift");

  // Sweep all 45 shipped Daily first snaps for Johnson: card title, snapPlayName, wristband real tile, s.call, and SHIFT! bark must all agree
  const snapsDir = path.join(ROOT, "qb", "data", "first-snaps");
  const dates = fs.readdirSync(snapsDir).filter((f) => f.endsWith(".json")).map((f) => f.replace(".json", "")).sort();
  // Jan 3's snap without a shift and Dec 19's with its Y-Shift are checked as they were first drawn, beside the sweep.
  const jan3 = await fixtureFirstOf("2027-01-03", "johnson");
  const dec19Weather = { kind: "clear", mph: 4, wind: { x: -1.8892058271788579, y: -0.16559645115088212 } };
  const dec19 = {
    weather: dec19Weather,
    scenarios: [{
      daily: true, weather: dec19Weather, down: 1, togo: 10, los: 45, ballX: 23.583, quarter: "Q2", clock: "9:03", score: -10, us: 3, them: 13,
      runCredibility: 0.6950659482041374, formation: "gunTrips", concept: "slantFlat", kill: "longDig", coverage: "cover2", dir: -1, book: "johnson",
      play: { name: "Slant-Flat", type: "quick", condensed: false, motion: null, runType: null }, seed: 1065861643, formationRepeat: false, fallback: null,
    }],
  };
  let jan3Checked = false;
  let dec19Checked = false;
  for (const [date, kept] of [...dates.map((d) => [d, null]), ["2027-01-03", jan3], ["2026-12-19", dec19]]) {
    const { knobs, options } = dailyRequest(date, "johnson");
    const snapPath = path.join(snapsDir, `${date}.json`);
    const day = kept || (fs.existsSync(snapPath) ? unpack(JSON.parse(fs.readFileSync(snapPath, "utf8")).books.johnson) : null);
    const g = createGame("daily", knobs, { ...options, asyncAnalyze: true, terminology: "book", snapOptions: OPTIONS, ...(day ? { prebuilt: day } : {}) });
    const sc = g.scenarios[0];
    const st = createSnap(snapSetup(g, sc));
    const actualShift = !!(st.motionMan && st.motionType === "shift");
    const diag = playDiagram(st, sc);
    const liveName = snapPlayName(st, sc);
    const realTile = wristbandRows(st, sc).rows.find((r) => r.real);
    const callText = st.call.map((t) => t.text).join(" · ");
    const callConcept = st.call.find((t) => t.kind === "concept")?.text;
    assert.equal(diag.title, liveName, `Johnson ${date}: card title "${diag.title}" agrees with snapPlayName "${liveName}"`);
    assert.equal(realTile && realTile.name, liveName, `Johnson ${date}: wristband real tile agrees with snapPlayName "${liveName}"`);
    if (!actualShift) assert.equal(diag.title, callConcept, `Johnson ${date}: non-shift card title "${diag.title}" matches s.call concept "${callConcept}"`);
    assert.equal(/\bshift\b/i.test(callText), actualShift, `Johnson ${date}: s.call Shift word matches actual shift (${actualShift})`);
    command(st, { type: "set" });
    let sawShiftBark = false;
    for (let i = 0; i < 240; i++) {
      step(st, 1 / 60);
      while (st.events.length) {
        const ev = st.events.shift();
        if (ev.kind === "shift" || /\bshift\b/i.test(ev.text || "")) sawShiftBark = true;
      }
    }
    assert.equal(sawShiftBark, actualShift, `Johnson ${date}: SHIFT! bark fires iff a man actually shifts (${actualShift})`);
    if (kept === jan3) {
      jan3Checked = true;
      assert.equal(actualShift, false, "Johnson Jan 3 has no shift");
      assert.equal(st.motionMan, null, "Johnson Jan 3 has no motion");
      assert.equal(sawShiftBark, false, "Johnson Jan 3 fires no SHIFT! bark");
      assert.equal(diag.title, "Slant-Flat", "Johnson Jan 3 card reads Slant-Flat");
    }
    if (kept === dec19) {
      dec19Checked = true;
      assert.equal(actualShift, true, "Johnson Dec 19 has Y-Shift");
      assert.equal(sawShiftBark, true, "Johnson Dec 19 fires SHIFT! bark");
      assert.equal(diag.title, "Shift Slant-Flat", "Johnson Dec 19 card title recovers Shift Slant-Flat via snapPlayName");
    }
  }
  assert.ok(jan3Checked && dec19Checked, "checked both Johnson Jan 3 (non-shift) and Dec 19 (Y-Shift)");
});

test("first-person Situations propagate stopClock through situations-flow and surface #184 danger-play clock wording", async () => {
  const mainSrc = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "main.js"), "utf8");
  const startSnapCalls = mainSrc.match(/\bstartSnap\s*\(/g) || [];
  assert.equal(startSnapCalls.length, 1, "first person only calls startSnap for the static menu preview; all live snaps go through snap-flow / situations-flow");
  assert.match(mainSrc, /app\.preview\s*=\s*startSnap\(/, "the lone startSnap call in main.js is the menu preview");

  const [
    { SNAP_OPTIONS },
    { createGameEvents },
    { createSnapFlow },
    { createSituationsController },
    { createTendencies },
    { analyzeSnap },
    { gradeSnap },
    { createSnap, command, step },
    { KNOBS },
    { HASH_RIGHT, FIELD_WIDTH },
    { needsClockStop },
    { eyesLine },
  ] = await Promise.all([
    fp("options.js"),
    load("js/app/game-events.js"),
    load("js/app/snap-flow.js"),
    load("js/app/situations-flow.js"),
    load("js/app/tendencies.js"),
    sim("oracle.js"),
    sim("grading.js"),
    sim("engine.js"),
    sim("knobs.js"),
    sim("field.js"),
    sim("series.js"),
    fp("eyes.js"),
  ]);

  function makeHarness() {
    const app = { game: null, state: null, scenario: null, knobs: null, huddle: false, paused: false, frames: [], replay: null, eventsSeen: 0, lastPhase: null, lastEntry: null, menu: null };
    const prefs = { playbook: "shanahan", terminology: "book", huddleStyle: "standard" };
    const oracle = { daily: () => Promise.resolve({ scenarios: [], weather: null }), analyze: (setup) => Promise.resolve(analyzeSnap(setup)), replace: () => Promise.resolve(null), warmKeys: () => {} };
    const noop = () => {};
    let sitCtrl = null;
    const sitHooks = {
      onBeforeSnap: () => sitCtrl && sitCtrl.onBeforeSnap(),
      tickPresnap: (dt) => sitCtrl && sitCtrl.tickPresnap(dt),
      applyCommandCost: (d) => sitCtrl && sitCtrl.applyCommandCost(d),
      onSnapCompleted: (e) => sitCtrl && sitCtrl.onSnapCompleted(e),
    };
    const ui = {
      refresh: noop, closeMenu: noop, loading: noop, loaded: noop, gameReady: noop, summary: noop, situationSummary: noop,
      snapStarting: noop, snapStarted: noop, bark: noop, banner: noop, shake: noop, cheer: noop, lowerThird: noop, hideLowerThird: noop, dots: noop, replayStarted: noop, tape: noop,
      radio: { call: noop, relay: noop, said: noop, cut: noop, hide: noop },
    };
    const flow = createSnapFlow({ app, events: createGameEvents(), oracle, sitHooks, prefs, savePrefs: noop, tendencies: createTendencies(null), dateKey: "2026-12-13", ui, clock: { now: () => 0, later: () => 1, cancel: noop } });
    sitCtrl = createSituationsController({ app, flow, prefs, ui });
    return { app, sitCtrl };
  }

  // Two-minute hurry sets stopClock = needsClockStop(series, goal) = true
  const hurry = makeHarness();
  const hGame = hurry.sitCtrl.start("sb36-patriots-no-timeouts-fg", { seed: "fp-stop-1", asyncAnalyze: false, snapOptions: { ...SNAP_OPTIONS } });
  assert.equal(needsClockStop(hGame.sitGame.series, hGame.situation.goal), true);
  assert.equal(hurry.app.state.stopClock, true, "first-person two-minute hurry sets stopClock=true");

  // Four-minute run-out keeps stopClock = false
  const runOut = makeHarness();
  const rGame = runOut.sitCtrl.start("2003-div-patriots-138-edge", { seed: "fp-stop-2", asyncAnalyze: false, snapOptions: { ...SNAP_OPTIONS } });
  assert.equal(needsClockStop(rGame.sitGame.series, rGame.situation.goal), false);
  assert.equal(runOut.app.state.stopClock, false, "first-person run-out sets stopClock=false");

  // Under SNAP_OPTIONS, stopClock=false slows and works back inside SIDELINE_OUTLET while stopClock=true holds SIDELINE_PAINT and steps out
  const baseSetup = { ...SNAP_OPTIONS, seed: 7, knobs: KNOBS, auto: true, ballX: HASH_RIGHT, formation: "gunTrips", dir: 1, concept: "slantFlat", kill: "stick", coverage: "cover3", los: 65, down: 1, togo: 10 };
  // Each ball goes a moment after he has turned back inside (normal) or settled on the paint (stopClock).
  const lateFlat = (seed, stopClock) => {
    const s = createSnap({ ...baseSetup, seed, stopClock });
    command(s, { type: "snap" });
    // No rush, so the ball can be held this long.
    s.rushers = [];
    const flat = s.receivers.find((r) => r.routeKey === "flat");
    let since = null;
    let threw = false;
    for (let i = 0; i < 900 && s.phase !== "dead"; i++) {
      step(s, 1 / 60);
      const there = stopClock ? flat.status === "settled" : !!flat.route.sideline && flat.route.sideline.phase === "back";
      if (since === null && !stopClock) assert.notEqual(flat.status, "settled", `normal flat settled at the sideline without working back (seed ${seed})`);
      if (since === null && there) since = s.t;
      if (!threw && since !== null && s.phase === "live" && s.t >= since + 0.1) {
        // An open flat: the coverage is sent deep on the far side.
        const away = flat.x < FIELD_WIDTH / 2 ? 1 : -1;
        s.defense.filter((d) => !d.rush).forEach((d, k) => {
          d.x = FIELD_WIDTH / 2 + away * (8 + k * 2);
          d.y = s.los + 30;
          d.vx = d.vy = 0;
        });
        command(s, { type: "look", id: flat.id });
        command(s, { type: "throw", id: flat.id, throwType: "bullet" });
        threw = true;
      }
    }
    return s;
  };
  let bothCaught = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const sNormal = lateFlat(seed, false);
    const sStop = lateFlat(seed, true);
    assert.ok(sNormal.throwInfo && sStop.throwInfo, `both late flats are thrown (seed ${seed})`);
    assert.equal(sNormal.throwInfo.targetClock.workingBack, true, `normal flat works back inside SIDELINE_OUTLET under SNAP_OPTIONS (seed ${seed})`);
    assert.ok(sNormal.throwInfo.targetClock.edge >= 2.5, `normal flat stays inside SIDELINE_OUTLET (edge=${sNormal.throwInfo.targetClock.edge.toFixed(2)} yd)`);
    assert.equal(sStop.throwInfo.targetClock.workingBack, false, `stopClock flat does not work back inside (seed ${seed})`);
    assert.ok(sStop.throwInfo.targetClock.edge <= 1.8, `stopClock flat holds the sideline paint (edge=${sStop.throwInfo.targetClock.edge.toFixed(2)} yd)`);
    if (sStop.result.kind === "complete") assert.equal(sStop.result.oob, true, `stopClock flat steps out of bounds under SNAP_OPTIONS (seed ${seed})`);
    if (sNormal.result.kind === "complete" && sStop.result.kind === "complete") bothCaught++;
  }
  assert.ok(bothCaught >= 4, `both late flats are caught on at least 4 of 12 seeds (${bothCaught})`);

  // Verify the 0:12 no-timeout in-bounds tackle grades as a Danger play and eyesLine does not praise it
  const sDanger = createSnap({ ...baseSetup, stopClock: true });
  sDanger.analysis = analyzeSnap(sDanger.setup);
  const rdIn = sDanger.analysis.reads.find((r) => r.route === "slant") || sDanger.analysis.reads[0];
  sDanger.phase = "dead";
  sDanger.t = 1.6;
  sDanger.throwInfo = { t: 1.4, targetId: rdIn.id, type: "bullet", pressure: "clean", hit: false, late: 0, readSnapshot: [] };
  sDanger.result = { kind: "complete", catcher: rdIn.id, yards: 6, td: false, oob: false, t: 2.0 };
  sDanger.clockCtx = {
    series: { quarter: 4, clock: 12, running: false, timeouts: 0, oppTimeouts: 1, us: 17, them: 20, down: 1, togo: 10, los: 65, playClock: 40 },
    goal: "fg",
  };
  const gDanger = gradeSnap(sDanger);
  assert.ok(gDanger.play <= -1, `0:12 no-TO tackle in bounds grades as Danger play (got ${gDanger.play})`);
  assert.equal(gDanger.label, "Danger play", "danger-play label matches resultCard tag");
  assert.match(gDanger.why, /^Tackled in bounds short of the goal with no timeouts and 0:12 left: no time for another snap\./, `danger-play why uses #184 wording (got: ${gDanger.why})`);
  const fakeWatch = { plays: true, target: rdIn.id, sep: 8, mid: { id: "d_FS" }, jumped: { id: "o_H", t: 1.0 }, onIt: {}, open: 0.6 };
  const eye = eyesLine(fakeWatch, sDanger, true, gDanger);
  assert.ok(!eye || !/That is the way to throw it\./.test(eye.card), "eyesLine never praises a clock-danger play");
});

test("handoff run film holds off recording the snap in Daily until endFilm without stale length-1 workarounds", () => {
  const mainSrc = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "main.js"), "utf8");
  assert.doesNotMatch(mainSrc, /app\.runFilm\s*\?\s*g\.snaps\.length\s*-\s*1/, "buildDots no longer subtracts 1 during runFilm");
  assert.doesNotMatch(mainSrc, /app\.runFilm\s*\?\s*app\.game\.index\s*:\s*app\.game\.index\s*\+\s*1/, "refreshHud no longer shifts snapNum during runFilm");
});

test("#186 shot-play deep cross carry/cap, 13 Leak Shot reads, and grade-linked Eyes callout tint", async () => {
  const [
    { CONCEPTS },
    { createSnap, command, step, readyToSnap },
    { KNOBS },
    { analyzeSnap },
    { gradeSnap },
    { watchKeyDefender },
    { playDiagram },
    { SNAP_OPTIONS },
    { createEyesWatch, watchEyes, eyesLine },
  ] = await Promise.all([
    sim("offense.js"),
    sim("engine.js"),
    sim("knobs.js"),
    sim("oracle.js"),
    sim("grading.js"),
    load("js/app/key-line.js"),
    fp("play-card.js"),
    fp("options.js"),
    fp("eyes.js"),
  ]);

  // 1. main.js uses eyes.good for the green callout class, not eyes.kind === "off"
  const mainSrc = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "main.js"), "utf8");
  assert.match(resultSrc("result-model.js"), /good: !!eyes\.good/);
  assert.match(resultSrc("result-breakdown.js"), /class:\s*`rs-eyes\$\{e\.good \? " good" : ""\}`/, "Eyes callout tint is gated on eyes.good");
  assert.doesNotMatch(mainSrc, /class:\s*`callout\$\{eyes\.kind === "off" \? " good" : ""\}`/, "Eyes callout no longer tints green solely from eyes.kind");

  // 2. 13 Leak Shot keyNote, progression reads, play card, and Cover 3 underneath carry + over-the-top safety
  assert.match(CONCEPTS.leakShot.keyNote, /seam.*deep cross.*leak/i, "13 Leak Shot keyNote names all three reads");
  const sLeak = createSnap({ seed: 7, knobs: KNOBS, los: 30, ballX: 160 / 6, dir: 1, down: 1, togo: 10, formation: "tight13", concept: "leakShot", coverage: "cover3", auto: true, ...SNAP_OPTIONS });
  const diag = playDiagram(sLeak, null);
  assert.equal(diag.title, "13 Leak Shot");
  assert.deepEqual(
    sLeak.reads.map((r) => `${sLeak.byId[r.id].label}:${sLeak.byId[r.id].routeKey}`),
    ["Y:seam", "Z:deepCross", "F:flat"],
    "13 Leak Shot progression matches the three reads in keyNote"
  );
  command(sLeak, { type: "set" });
  for (let i = 0; i < 600 && sLeak.phase === "presnap"; i++) {
    if (readyToSnap(sLeak)) command(sLeak, { type: "hut" });
    step(sLeak);
  }
  let carrier = null;
  let deepCapDist = Infinity;
  const z = sLeak.byRole.f1;
  for (let i = 0; i < 240 && sLeak.phase === "live"; i++) {
    step(sLeak);
    if (sLeak.t >= 1.5 && sLeak.t <= 3.2) {
      if (z.carriedBy) carrier = z.carriedBy;
      for (const d of sLeak.defense) {
        if (d.rush && d.rush.phase !== "dropped") continue;
        const zn = d.ai?.assign?.t === "zone" && sLeak.zones[d.ai.assign.zone];
        if (zn && zn.kind === "deep" && d.y >= z.y - 1) {
          deepCapDist = Math.min(deepCapDist, Math.hypot(d.x - z.x, d.y - z.y));
        }
      }
    }
  }
  assert.ok(carrier, "underneath defender carries Z deep cross on 13 Leak Shot vs Cover 3");
  assert.ok(deepCapDist < 4, `deep safety stays over the top of the deep cross (min dist=${deepCapDist.toFixed(2)} yd)`);

  // 3. Look-off + clock-danger play: eyesLine still records kind="off" but drops praise and sets good=false
  const sC3 = createSnap({ seed: 2, knobs: KNOBS, los: 30, ballX: 160 / 6, dir: 1, down: 1, togo: 10, formation: "tight13", concept: "leakShot", coverage: "cover3", auto: true, ...SNAP_OPTIONS, playerEyes: true });
  sC3.analysis = analyzeSnap(sC3.setup);
  const w = createEyesWatch();
  command(sC3, { type: "set" });
  for (let i = 0; i < 600 && sC3.phase === "presnap"; i++) {
    if (readyToSnap(sC3)) command(sC3, { type: "hut" });
    step(sC3);
  }
  let threw = false;
  for (let i = 0; i < 900 && sC3.phase !== "dead"; i++) {
    if (sC3.phase === "live" && sC3.ball.state === "held" && !sC3.throwQueue) {
      command(sC3, { type: "look", id: sC3.t < 1.3 ? sC3.byRole.f1.id : sC3.byRole.f2.id });
    }
    if (!threw && sC3.phase === "live" && sC3.t >= 2.6) {
      threw = command(sC3, { type: "throw", id: sC3.byRole.f2.id }) || true;
    }
    step(sC3);
    watchKeyDefender(sC3);
    watchEyes(w, sC3);
  }
  assert.ok(w.plays && w.jumped && w.jumped.id === sC3.byRole.f1.id, "single-high safety jumps Z deep cross when held with eyes on 13 Leak Shot");
  sC3.result = { kind: "complete", catcher: sC3.byRole.f2.id, yards: 18, td: false, oob: false, t: 3.1 };
  sC3.clockCtx = {
    series: { quarter: 4, clock: 12, running: false, timeouts: 0, oppTimeouts: 1, us: 17, them: 21, down: 1, togo: 10, los: 30, playClock: 40 },
    goal: "td",
  };
  const dangerGrade = gradeSnap(sC3);
  assert.ok(dangerGrade.play <= -1, `0:12 no-TO look-off tackled in bounds grades as Danger play (got ${dangerGrade.play})`);
  assert.equal(dangerGrade.label, "Danger play");
  const dangerEyes = eyesLine(w, sC3, true, dangerGrade);
  assert.ok(dangerEyes && dangerEyes.kind === "off", `look-off still reports kind=off (sep=${w.sep?.toFixed(2)})`);
  assert.equal(dangerEyes.good, false, "look-off ending in a danger-graded play has good=false (no green tint)");
  assert.ok(!/That is the way to throw it/.test(dangerEyes.card), "praise omitted on danger-graded look-off");
  const plusEyes = eyesLine(w, sC3, true, { play: 1.5, label: "Dime", checks: { timing: "on" } });
  assert.equal(plusEyes.good, true, "look-off ending in an on-time positive play keeps good=true");

  // 4. Cover 0 safeties playing the block never trigger middle-safety eyesLine
  const sC0 = createSnap({ seed: 7, knobs: KNOBS, los: 30, ballX: 160 / 6, dir: 1, down: 1, togo: 10, formation: "tight13", concept: "leakShot", coverage: "cover0", auto: true, ...SNAP_OPTIONS, playerEyes: true });
  const w0 = createEyesWatch();
  command(sC0, { type: "set" });
  for (let i = 0; i < 600 && sC0.phase === "presnap"; i++) {
    if (readyToSnap(sC0)) command(sC0, { type: "hut" });
    step(sC0);
  }
  for (let i = 0; i < 180 && sC0.phase === "live"; i++) {
    step(sC0);
    watchEyes(w0, sC0);
  }
  assert.equal(w0.plays, false, "Cover 0 safeties playing the block do not trigger single-high middle-safety watch");
});

test("#191 first-person pre-snap checks: tells, set beats, verdicts, and defense reads during continuous realignment", async () => {
  const [{ snapSetup }, { createSnap, command, step, DT }, { KNOBS }, { CENTER_X }, { createBefore }, { snapArmed }, { unpack }, { SIM_ID }, { nextMike, aimedMike, protectionCalls }, { playDiagram }, { SNAP_OPTIONS }] = await Promise.all([
    sim("game.js"),
    sim("engine.js"),
    sim("knobs.js"),
    sim("field.js"),
    load("js/gameday/motion.js"),
    load("js/app/snap-flow.js"),
    load("js/app/first-snaps.js"),
    load("js/app/sim-id.js"),
    fp("line.js"),
    fp("play-card.js"),
    fp("options.js"),
  ]);
  const fpGame = { knobs: KNOBS, options: { snapOptions: SNAP_OPTIONS } };

  // 1. Tells + hard count / dummy call: steps <= 1.20 yd, >= 0.50 s apart, first step one tick after call, no app.cut in main.js
  const mainSrc = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "main.js"), "utf8");
  assert.doesNotMatch(mainSrc, /hardCount[\s\S]{0,80}app\.cut\s*=\s*true|dummy[\s\S]{0,80}app\.cut\s*=\s*true/, "hardCount/dummy do not set app.cut in first person");
  let maxTellStep = 0;
  let minTellGap = Infinity;
  let hcNextTickMoves = 0;
  let dummyNextTickMoves = 0;
  let disguisedSeen = 0;
  for (let seed = 1; seed <= 40 && !(disguisedSeen >= 8 && hcNextTickMoves > 0 && dummyNextTickMoves > 0); seed++) {
    const s = createSnap(snapSetup(fpGame, { seed, down: 1, togo: 10, los: 35, ballX: CENTER_X, formation: "gunTrips", concept: "slantFlat", kill: "insideZone", coverage: seed % 2 ? "cover1" : "cover3", dir: 1, book: "mccarthy", snapCount: 1, motion: null }));
    if (!s.disguised) continue;
    disguisedSeen++;
    command(s, { type: "set" });
    const before = createBefore();
    const prev = new Map(s.defense.map((d) => [d.id, { x: d.x, y: d.y }]));
    let lastMoveT = null;
    for (let i = 0; i < 600 && s.phase === "presnap"; i++) {
      if (i === 40) {
        const type = seed % 2 ? "hardCount" : "dummy";
        const p0 = s.defense.map((d) => [d.x, d.y]);
        command(s, { type });
        const p1 = s.defense.map((d) => [d.x, d.y]);
        const syncMove = Math.max(...p0.map((p, k) => Math.hypot(p1[k][0] - p[0], p1[k][1] - p[1])));
        assert.equal(syncMove, 0, `${type} does not move defenders synchronously inside command()`);
        step(s);
        const p2 = s.defense.map((d) => [d.x, d.y]);
        const nextMove = Math.max(...p1.map((p, k) => Math.hypot(p2[k][0] - p[0], p2[k][1] - p[1])));
        if (nextMove > 0.02) {
          if (type === "hardCount") hcNextTickMoves++;
          else dummyNextTickMoves++;
        }
      } else {
        step(s);
      }
      let stepMax = 0;
      for (const d of s.defense) {
        const p = prev.get(d.id);
        const dist = Math.hypot(d.x - p.x, d.y - p.y);
        if (dist > stepMax) stepMax = dist;
        p.x = d.x;
        p.y = d.y;
      }
      if (stepMax > 0.02) {
        maxTellStep = Math.max(maxTellStep, stepMax);
        if (lastMoveT !== null) minTellGap = Math.min(minTellGap, s.t - lastMoveT);
        lastMoveT = s.t;
      }
      before.update(s, { now: s.t, cut: false, scale: 1, defense: "BAL" });
    }
  }
  assert.ok(hcNextTickMoves > 0 && dummyNextTickMoves > 0, `hardCount (${hcNextTickMoves}) and dummy (${dummyNextTickMoves}) trigger tell step on the next tick`);
  assert.ok(maxTellStep <= 1.2 + 1e-4, `tell steps capped at 1.20 yd (got ${maxTellStep.toFixed(4)})`);
  assert.ok(minTellGap >= 0.5 - 1e-3, `tell steps at least 0.50 s apart (got ${minTellGap.toFixed(4)})`);

  // 2. Set beats: 0.6 s after across/orbit/return, 1.0 s after shift; snap pressed during beat arms and fires at beat end
  for (const [fm, type, book, expectedBeat] of [
    ["gunTrips", "across", "mccarthy", 0.6],
    ["gunDoubles", "orbit", "shanahan", 0.6],
    ["gunDoubles", "return", "shanahan", 0.6],
    ["ucDoubles", "shift", "johnson", 1.0],
  ]) {
    const s = createSnap(snapSetup(fpGame, { seed: 7, down: 1, togo: 10, los: 35, ballX: CENTER_X, formation: fm, concept: "slantFlat", kill: "insideZone", coverage: "cover1", dir: 1, book, snapCount: 1, motion: { type } }));
    command(s, { type: "set" });
    let doneAt = null;
    let armed = false;
    let beatWait = null;
    for (let i = 0; i < 600 && s.phase === "presnap"; i++) {
      step(s);
      if (s.motion && s.motion.done && doneAt === null) doneAt = s.t;
      if (doneAt !== null && !armed && s.t - doneAt >= 0.1) {
        command(s, { type: "hut" });
        armed = snapArmed(s);
      }
      if (s.phase === "live") beatWait = (i + 1) * DT - doneAt;
    }
    assert.equal(armed, true, `${type}: pressing snap during set beat arms snapArmed(s)`);
    assert.equal(s.phase, "live", `${type}: armed snap fires once set beat ends`);
    assert.ok(beatWait >= expectedBeat - 1e-3 && beatWait <= expectedBeat + 0.05, `${type}: armed snap fires right at ${expectedBeat}s beat (got ${beatWait?.toFixed(3)}s)`);
  }

  // 3. First-snap verdicts match SIM_ID and shipped window
  const verdicts = JSON.parse(fs.readFileSync(path.join(ROOT, "qb", "fp", "data", "first-snap-verdicts.json"), "utf8"));
  const shipped = fs.readdirSync(path.join(ROOT, "qb", "data", "first-snaps")).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)).sort();
  assert.equal(verdicts.simId, SIM_ID, "first-snap verdicts match current SIM_ID");
  assert.deepEqual(verdicts.dates, shipped, "first-snap verdicts cover the shipped first-snaps window");
  assert.equal(verdicts.dates.length, 45);
  assert.deepEqual(Object.keys(verdicts.replacements || {}), verdicts.replaced, "each replaced first snap has a packed replacement");

  // 4. Pre-snap defense reads during continuous realignment on Jan 20 McCarthy Dragon (Gun Trips vs Cover 1, across motion)
  const sc20 = (await fixtureFirstOf("2027-01-20", "mccarthy")).scenarios[0];
  const s20 = createSnap(snapSetup(fpGame, sc20));
  command(s20, { type: "set" });
  const before20 = createBefore();
  const prev20 = new Map(s20.defense.map((d) => [d.id, { x: d.x, y: d.y }]));
  let maxRealignStep = 0;
  let pointed = null;
  let aimedDuringMotion = false;
  let realignEventsBefore = 0;
  for (let i = 0; i < 420 && s20.phase === "presnap"; i++) {
    step(s20);
    before20.update(s20, { now: s20.t, cut: false, scale: 1, defense: "BAL" });
    for (const d of s20.defense) {
      const p = prev20.get(d.id);
      const dist = Math.hypot(d.x - p.x, d.y - p.y);
      if (s20.motion) maxRealignStep = Math.max(maxRealignStep, dist);
      p.x = d.x;
      p.y = d.y;
    }
    if (s20.realign && s20.realign.active && !pointed) {
      realignEventsBefore = s20.events.length;
      const cand = nextMike(s20);
      assert.ok(cand, "nextMike finds a live candidate during realignment");
      const yawToCand = Math.atan2(cand.y - s20.qb.y, cand.x - s20.qb.x);
      const aimed = aimedMike(s20, yawToCand, s20.qb.x, s20.qb.y);
      aimedDuringMotion = !!aimed;
      assert.ok(command(s20, { type: "mike", id: cand.id }));
      assert.ok(command(s20, { type: "slide", value: -s20.slide }));
      pointed = { mikeId: s20.mikeId, slide: s20.slide, num: String(cand.num) };
      const calls = protectionCalls(s20);
      assert.equal(calls.mike, pointed.num);
      assert.equal(calls.slide, pointed.slide);
      assert.equal(calls.by, "you");
    }
    if (s20.motion && s20.motion.done) {
      const diag = playDiagram(s20, sc20);
      assert.ok(diag.skills.every((sk) => sk.motion.length === 0), "play card clears motion arrow once set beat begins");
    }
  }
  assert.ok(pointed && aimedDuringMotion, "Mike pointing and mouse aiming both work while defenders run to new spots");
  assert.equal(s20.mikeId, pointed.mikeId, "pointed Mike persists across continuous realignment");
  assert.equal(s20.slide, pointed.slide, "flipped slide persists across continuous realignment");
  assert.ok(maxRealignStep < 0.2, `no defender jumps during Dragon across motion (max step ${maxRealignStep.toFixed(4)} yd)`);
  const postEvents = s20.events.slice(realignEventsBefore).map((e) => e.kind);
  assert.deepEqual(postEvents, ["mike", "slide", "motion"], "continuous realignment adds no spurious pre-snap barks");
});

test("Option C surgical polish: instant All-22 loop replay, unified vision-cone bullet/lob throwing, always-open play card with read order, and trimmed pre-snap dock", async () => {
  const [v, { createPlayCard, playDiagram }, { createSnapFlow }, { createGameEvents }] = await Promise.all([
    fp("view.js"),
    fp("play-card.js"),
    load("js/app/snap-flow.js"),
    load("js/app/game-events.js"),
  ]);
  const { KNOBS } = await sim("knobs.js");
  const { createGame, startSnap, nextScenario } = await sim("game.js");
  const { SNAP_OPTIONS } = await fp("options.js");

  // 1. Vision cone gates live floating receiver chips to receivers inside the clear forward gaze band.
  assert.equal(v.inVisionCone(Math.PI / 2, 26, 20, 26, 35, { x: 640, y: 320 }, 1280, 720), true, "straight downfield receiver is inside vision cone");
  assert.equal(v.inVisionCone(Math.PI / 2, 26, 20, 50, 21, { x: 1100, y: 340 }, 1280, 720), false, "wide lateral receiver outside cone requires turning head");
  assert.equal(v.inVisionCone(Math.PI / 2 - 1.2, 26, 20, 50, 21, { x: 760, y: 340 }, 1280, 720), true, "turning head right brings that receiver into vision cone");
  assert.equal(v.inVisionCone(Math.PI / 2, 26, 20, 26, 35, { x: 12, y: 320 }, 1280, 720), false, "receiver clipped near left edge is outside clear band");

  // 2. Always-open play card includes read order & colors while hiding defense/coverage.
  const card = createPlayCard();
  assert.equal(card.isOpen({ phase: "presnap" }), true);
  assert.equal(card.isOpen({ phase: "live" }), false);
  const g0 = createGame("daily", KNOBS, { dateKey: "2026-12-16", playbook: "mccarthy", snapOptions: { ...SNAP_OPTIONS, playerEyes: true } });
  const sc0 = nextScenario(g0);
  const st0 = startSnap(g0, sc0);
  const diag = playDiagram(st0, sc0);
  assert.ok(diag.skills.some((sk) => sk.readNum === 1 && /^#/.test(sk.color)), "read 1 carries read number and tint color");
  assert.ok(!JSON.stringify(diag).includes(st0.coverage), "play card never exposes defensive coverage");

  // 3. snap-flow supports explicit bullet/lob throwType and scrubbable looping All-22 replay.
  const runThrow = (throwType) => {
    const app = { paused: false, frames: [], replay: null, loopReplay: null, eventsSeen: 0, lastPhase: null, lastEntry: null };
    const noop = () => {};
    const flow = createSnapFlow({
      app,
      events: createGameEvents(),
      oracle: { analyze: async () => null, daily: async () => null },
      prefs: { playbook: "mccarthy" },
      savePrefs: noop,
      tendencies: { observe: noop },
      dateKey: "2026-12-16",
      ui: { refresh: noop, closeMenu: noop, loading: noop, loaded: noop, gameReady: noop, summary: noop, snapStarting: noop, snapStarted: noop, bark: noop, banner: noop, shake: noop, cheer: noop, lowerThird: noop, dots: noop, replayStarted: noop, tape: noop, radio: { call: noop, relay: noop, said: noop, cut: noop, hide: noop } },
    });
    const g = createGame("daily", KNOBS, { dateKey: "2026-12-16", playbook: "mccarthy", analyze: true, snapOptions: { ...SNAP_OPTIONS, playerEyes: true } });
    const sc = nextScenario(g);
    app.game = g;
    flow.startPreparedSnap(g, sc, { huddle: false });
    for (let i = 0; i < 60 && app.state.phase === "presnap"; i++) {
      flow.doSnap();
      flow.tick(1 / 60, i * 16.7);
    }
    assert.equal(app.state.phase, "live");
    let sent = false;
    for (let i = 0; i < 900 && app.state.phase !== "dead"; i++) {
      if (!sent && app.state.phase === "live" && app.state.t >= 0.8 && app.state.reads[0]) {
        flow.throwTo(app.state.reads[0].id, throwType);
        sent = true;
      }
      flow.tick(1 / 60, (60 + i) * 16.7);
    }
    assert.equal(app.state.phase, "dead");
    assert.equal(app.state.throwInfo.type, throwType, `explicit ${throwType} throwType reaches simulation`);
    return { app, flow };
  };
  runThrow("bullet");
  const lobRun = runThrow("lob");
  assert.ok(lobRun.app.frames.length > 10, "live play records replay frames");
  assert.equal(lobRun.flow.startLoopReplay({ speed: 1 }), true, "looping All-22 replay starts on dead snap");
  assert.ok(lobRun.flow.loopTape && lobRun.flow.loopTape.step === 0, "starts cleanly at frame 0");
  lobRun.flow.setLoopTime(0.5);
  assert.ok(Math.abs(lobRun.flow.loopTape.t - 0.5) < 0.05, "scrubbing timeline seeks accurately");
  assert.equal(lobRun.flow.toggleLoopPause(true), true, "pause toggle holds playback");
  const pausedT = lobRun.flow.loopTape.t;
  lobRun.flow.tick(0.5, 99999);
  assert.equal(lobRun.flow.loopTape.t, pausedT, "paused replay holds exact scrubbed time");
  assert.equal(lobRun.flow.toggleLoopPause(false), false, "unpausing resumes playback");
  lobRun.flow.tick(0.3, 100500);
  assert.ok(lobRun.flow.loopTape.t > pausedT, "resumed replay advances forward");

  // 4. First-person wiring checks: single compact Adjust toggle, 190ms hold-lob, floating target buttons, All-22 bar, calmCrowd.
  const mainSrc = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "main.js"), "utf8");
  const html = fs.readFileSync(path.join(ROOT, "qb", "fp", "index.html"), "utf8");
  const picSrc = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "picture.js"), "utf8");
  assert.match(mainSrc, /const LOB_HOLD_MS = 260;/, "hold-for-lob threshold is ~260ms, so an unhurried click stays a bullet");
  assert.match(mainSrc, /toggleDrawer\("adjust"\)/, "pre-snap secondary adjustments tuck behind one compact Adjust toggle");
  assert.match(mainSrc, /presnapHud\.drawer\(s, \{[\s\S]*mike: then\(pointMike\)[\s\S]*slide: then\(setSlide\)[\s\S]*type: "maxProtect"[\s\S]*audible: \(\) => openAudibles\(\)[\s\S]*type: "kill"[\s\S]*type: "hardCount"[\s\S]*type: "dummy"/, "Adjust popover exposes full protection and line-call controls");
  assert.match(fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "hud", "tags-model.js"), "utf8"), /fp-mark fp-target/, "live play renders clickable floating receiver target chips");
  assert.match(html, /data-all22/, "HTML mounts dedicated post-play All-22 replay bar");
  assert.match(picSrc, /calmCrowd = true/, "first person enables calmer stadium crowd contrast by default");
});

test("P25-1 drag-off cancel on floating receiver chip aborts bullet and lob while keeping stationary click/hold throwing", async () => {
  const { shouldCancelHoldThrow, HOLD_DRAG_PX, HOLD_CHIP_PAD } = await fp("view.js");
  const chip = { left: 500, right: 538, top: 240, bottom: 278, width: 38, height: 38 };

  // 1. Stationary pointer (or small jitter <= HOLD_DRAG_PX) never false-cancels,
  //    even when a fast receiver's chip sprints 120 px across the screen.
  const movedChip = { left: 640, right: 678, top: 230, bottom: 268, width: 38, height: 38 };
  assert.equal(shouldCancelHoldThrow({ downX: 519, downY: 259, x: 519, y: 259, rect: chip }), false, "stationary press on chip stays armed");
  assert.equal(shouldCancelHoldThrow({ downX: 519, downY: 259, x: 528, y: 265, rect: movedChip }), false, "small jitter stays armed even if fast receiver moves chip far away");
  assert.equal(shouldCancelHoldThrow({ downX: 519, downY: 259, x: 519, y: 259, rect: null }), false, "stationary press does not cancel if chip momentarily hides");

  // 2. Moving inside the chip + forgiveness pad stays armed.
  assert.equal(shouldCancelHoldThrow({ downX: 519, downY: 259, x: chip.right + HOLD_CHIP_PAD - 2, y: 259, rect: chip }), false, "pointer still within padded chip stays armed");

  // 3. Dragging past HOLD_DRAG_PX and outside the padded chip cancels immediately.
  assert.equal(shouldCancelHoldThrow({ downX: 519, downY: 259, x: chip.right + HOLD_CHIP_PAD + 5, y: 259, rect: chip }), true, "dragging just outside padded chip cancels");
  assert.equal(shouldCancelHoldThrow({ downX: 519, downY: 259, x: 120, y: 200, rect: chip }), true, "300+ px drag-off onto canvas cancels");
  assert.equal(shouldCancelHoldThrow({ downX: 519, downY: 259, x: 519 + HOLD_DRAG_PX + 4, y: 259, rect: null }), true, "dragging past threshold with no chip rect cancels");

  // 4. Wiring checks in main.js: pointerId + downX/downY tracked, capture-phase pointermove cancels timer & restores look, pointerup guards quick drag-off.
  const mainSrc = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "main.js"), "utf8");
  assert.match(mainSrc, /pointerId: ev && ev\.pointerId != null \? ev\.pointerId : null,[\s\S]*downX: ev && Number\.isFinite\(ev\.clientX\) \? ev\.clientX : null,[\s\S]*downY: ev && Number\.isFinite\(ev\.clientY\) \? ev\.clientY : null,/, "beginHoldThrow tracks pointerId and press coordinates");
  assert.match(mainSrc, /window\.addEventListener\("pointermove", checkHoldDrag, \{ capture: true \}\);/, "capture-phase pointermove checks drag-off before stage free-look handler");
  assert.match(mainSrc, /function finishHoldThrow\(ev = null\) \{[\s\S]*if \(checkHoldDrag\(ev\)\) return false;[\s\S]*throwTo\(rec\.id, "bullet"\);/, "pointerup checks drag-off before firing bullet throw");
  assert.match(mainSrc, /beginHoldThrow\(chip\.dataset\.targetId, chip, ev\);/, "chip pointerdown forwards event to beginHoldThrow");
  assert.match(mainSrc, /if \(pick\) return beginHoldThrow\(pick\.id, pick\.el, ev\);/, "near-chip canvas pointerdown forwards event to beginHoldThrow");
});

test("a finger presses the button it came down on, wherever the thumb layout or a change of play has put it by the time it lifts", async () => {
  const { pressedButton, thumbDown } = await fp("view.js");
  const make = (name, x) => ({ textContent: name, isConnected: true, x, y: 750, getBoundingClientRect: () => ({ left: x - 30, top: 735, width: 60, height: 30 }) });
  // The bar at 1280 wide: in the middle for a mouse, along the right for a thumb.
  const bar = (shift = 0) => ["Snap", "Adjust", "Play"].map((name, i) => make(name, 560 + i * 80 + shift));
  const showing = (buttons, cover = null) => (x, y) =>
    cover || buttons.find((b) => { const r = b.getBoundingClientRect(); return x >= r.left && x <= r.left + r.width && y >= r.top && y <= r.top + r.height; }) || null;
  const press = (button) => ({ ...thumbDown(button.x, button.y), button });

  let buttons = bar();
  for (const b of buttons) assert.equal(pressedButton(press(b), showing(buttons), buttons), b, `${b.textContent}: nothing moved`);

  // The first touch after a mouse moves the bar before the finger lifts.
  for (const shift of [500, 80, -80]) {
    for (const was of bar()) {
      const t = press(was);
      const moved = bar(shift).map((b) => (b.textContent === was.textContent ? Object.assign(was, { getBoundingClientRect: b.getBoundingClientRect }) : b));
      assert.equal(pressedButton(t, showing(moved), moved), was, `${was.textContent} ${shift} px away, never the one that took its place`);
    }
  }

  // Drawn again as well as moved: the one of the same name.
  const old = bar();
  for (const b of old) b.isConnected = false;
  buttons = bar(500);
  old.forEach((b, i) => assert.equal(pressedButton(press(b), showing(buttons), buttons), buttons[i], `${b.textContent} drawn again`));
  const live = ["Scramble", "Throw away"].map((name, i) => make(name, 560 + i * 80));
  assert.equal(pressedButton(press(old[0]), showing(live), live), null, "Snap is gone once the ball is, and what took its place isn't pressed");
  buttons = bar();
  assert.equal(pressedButton(press(buttons[0]), showing(buttons, make("Got it", 560)), buttons), null, "nor is a button with a window over it by then");

  // The page: one press for each touch, and never the browser's own click as well.
  const mainSrc = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "main.js"), "utf8");
  const body = mainSrc.slice(mainSrc.indexOf("function pressButton("), mainSrc.indexOf("function setTouch("));
  assert.match(body, /^function pressButton\(t, ev\) \{\s*pressed = [^\n]*\n\s*const b = pressedButton\(t, /, "the click that follows is dropped whether or not the button is still there");
  assert.equal(body.match(/b\.click\(\)/g).length, 1);
  assert.match(mainSrc, /const first = !app\.touch;\s*setTouch\(true\);[\s\S]*?const button = over && \(first \|\| stage\.contains\(over\)\) \? over : null;/, "the touch that brings in the layout presses its button in the windows over the game too");
});

test("first-person vibrant realistic color scheme: opt-in vibrant world flag, cohesive broadcast HUD, and QB1 default isolation", () => {
  const picSrc = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "picture.js"), "utf8");
  const gamedayIndexSrc = fs.readFileSync(path.join(ROOT, "qb", "js", "gameday", "index.js"), "utf8");
  const css = fs.readFileSync(path.join(ROOT, "qb", "fp", "fp.css"), "utf8");
  const playCardSrc = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "play-card.js"), "utf8");

  assert.match(picSrc, /small = false, sidelines = true, players, motion, calmCrowd = true, vibrant = true, cheerCrowd = false/, "first person opts into calmCrowd/vibrant, keeps sidelines on by default, and skips standing-crowd textures it never shows");
  assert.match(picSrc, /createWorld\(canvas, \{ antialias, small, sidelines, players, motion, calmCrowd, vibrant, cheerCrowd, finePoles: !antialias, \.\.\.\(weight \? \{ weight \} : \{\}\) \}\)/, "picture forwards small, sidelines, calmCrowd, vibrant, and cheerCrowd to shared world, and asks for whole goalposts where antialiasing is off");
  assert.doesNotMatch(gamedayIndexSrc, /\bvibrant\b|\bcalmCrowd\b|\bcheerCrowd\b|\bsidelines\b/, "QB1 default broadcast world does not opt into first-person vibrant/calmCrowd/cheerCrowd/sidelines overrides");
  assert.match(css, /\.fp \.overlay \{[\s\S]*top: 0;[\s\S]*place-items: center;/, "first person keeps modal overlays full-screen on phones despite QB1's topbar offset");
  assert.match(css, /\.fp \.scorebug,\s*\.fp \.clockbug \{[\s\S]*border-radius: 2px;/, "first person applies squared broadcast scorebug/clockbug styling");
  assert.match(css, /\.fp-all22-cov \{[\s\S]*color: var\(--muted\);/, "All-22 coverage sits quietly on the secondary line");
  assert.match(playCardSrc, /class: "pc-field"/, "play card draws its own field surface");
  const presnapCss = ["hud-presnap.css", "hud-presnap-card.css"].map((f) => fs.readFileSync(path.join(ROOT, "qb", "fp", f), "utf8")).join("\n");
  assert.match(presnapCss, /--ps-field: var\(--hud-surface-2\)/, "play card uses the HUD's dark surface");
  assert.match(presnapCss, /\.pc-field \{ fill: var\(--ps-field\); \}/, "play card field takes that surface");
});

test("aggressively decluttered HUD: minimal top strip, compact pre-snap & play diagram, near-zero live pocket HUD, and minimal post-play replay bar", () => {
  const html = fs.readFileSync(path.join(ROOT, "qb", "fp", "index.html"), "utf8");
  const css = fs.readFileSync(path.join(ROOT, "qb", "fp", "fp.css"), "utf8");
  const mainSrc = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "main.js"), "utf8");
  const playCardSrc = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "play-card.js"), "utf8");

  // 1. Minimal top strip: only scorebug, presnap play clock, and compact Menu button (no title/subtitle/pills/toggles bar).
  assert.match(html, /class="fp-topbar"/, "single compact floating top strip");
  assert.doesNotMatch(html, /class="fp-top"|fp-tag|data-brand-|data-sound|data-lines|data-cam|data-situations|data-help|data-dots|data-rating/, "sprawling top header bar and pills removed from viewport");
  assert.match(mainSrc, /label: "Sound"[\s\S]*label: "Camera"[\s\S]*label: "Broadcast lines"[\s\S]*label: "Helmet"[\s\S]*label: "Quality"/, "audio, camera, lines, helmet, and quality tucked cleanly inside Settings");

  // 2. Pre-snap: no hint strip, keybind legend, line chip, or 3-card huddle side panel; compact SVG-only play diagram and single Adjust toggle.
  assert.doesNotMatch(html, /data-strip|data-keyline|data-line|data-focus|data-rhythm|data-reticle/, "helper banners, keybind legends, focus chip, line chip, and rhythm bar removed");
  assert.doesNotMatch(playCardSrc, /fp-play-assigns|fp-play-words/, "play diagram strips redundant assignment pills and playcall word chips");
  assert.doesNotMatch(mainSrc, /callCard\(app\)|progressionCard\(app\)|situationCard\(app\)/, "3-card huddle side panel removed so the 3D field stays wide open");
  assert.match(mainSrc, /toggleDrawer\("adjust"\)/, "secondary pre-snap adjustments tucked behind one Adjust toggle");

  // 3. Live pocket: near-zero HUD with subtle corner controls, no stopwatch, and minimal floating target markers.
  assert.match(mainSrc, /stage\.classList\.toggle\("live-hud"/, "live pocket softens top corner chrome");
  assert.match(mainSrc, /bottomEl\.classList\.toggle\("fp-live", liveDock\)/, "live pocket moves minimal action chips to unobtrusive bottom-right corner");
  assert.doesNotMatch(mainSrc, /data-stopwatch/, "live pocket omits stopwatch pill in top right");
  assert.doesNotMatch(mainSrc, /isSackHold|pendingSackHud|deferSackHud/, "no dangling sack-hold references remain in Situations callbacks");

  // 4. Post-play All-22 replay: minimal floating console with collapsed Breakdown button and Teach tape inside Breakdown.
  assert.match(css, /\.fp-all22 \{[\s\S]*width: min\(880px, calc\(100vw - 24px\)\);/, "All-22 replay uses a compact centered floating bar instead of a full-width slab");
  assert.match(resultSrc("result.js"), /dataset: \{ breakdownBtn: "" \}/, "Breakdown / Film Room stats stay collapsed behind a single button");
  assert.match(mainSrc, /"fp-side-actions"[\s\S]*"Teach tape"/, "Teach tape sits cleanly inside expanded Breakdown (plus R hotkey)");
  assert.match(mainSrc, /"Next Snap"/, "minimal post-play bar labels primary CTA Next Snap");
});

test("first-person post-catch YAC and tackle/OOB/TD follow-through holds live view until the play genuinely finishes before All-22 replay", async () => {
  const [{ postPlayTiming, POST_PLAY_TIMING }, { createSnapFlow }, { createGameEvents, EV }, { createGame, snapSetup }, { analyzeSnap }, { KNOBS }, { SNAP_OPTIONS }] = await Promise.all([
    fp("view.js"),
    load("js/app/snap-flow.js"),
    load("js/app/game-events.js"),
    sim("game.js"),
    sim("oracle.js"),
    sim("knobs.js"),
    fp("options.js"),
  ]);

  // 1. Pure postPlayTiming covers every outcome: live follow-through for catches,
  //    INTs, runs, scrambles, and incompletions; instant cut (no turf lock) for sacks/delays.
  assert.deepEqual(postPlayTiming({ phase: "dead", result: { kind: "sack" } }), POST_PLAY_TIMING.instant);
  assert.deepEqual(postPlayTiming({ phase: "dead", result: { kind: "delay" } }), POST_PLAY_TIMING.instant);
  assert.deepEqual(postPlayTiming({ phase: "dead", result: null }), POST_PLAY_TIMING.instant);

  for (const [label, st, minWhistle, minReplay] of [
    ["complete tackle", { phase: "dead", result: { kind: "complete", yards: 12, by: "d_FS" } }, 0.65, 1.05],
    ["complete OOB", { phase: "dead", result: { kind: "complete", yards: 9, oob: true, by: "d_LCB" } }, 0.55, 1.05],
    ["complete TD", { phase: "dead", result: { kind: "complete", yards: 28, td: true } }, 0.25, 1.2],
    ["int tackle", { phase: "dead", result: { kind: "int", by: "d_MIKE" } }, 0.65, 1.0],
    ["int OOB", { phase: "dead", result: { kind: "int", by: "d_LCB", oob: true } }, 0.55, 1.0],
    ["int pick-6", { phase: "dead", result: { kind: "int", by: "d_LCB", pick6: true } }, 0.25, 1.1],
    ["run tackle", { phase: "dead", result: { kind: "run", yards: 5 } }, 0.65, 1.0],
    ["run TD", { phase: "dead", result: { kind: "run", yards: 12, td: true } }, 0.25, 1.1],
    ["scramble tackle", { phase: "dead", result: { kind: "scramble", yards: 4, by: "d_MIKE" } }, 0.2, 0.4],
    ["scramble slide", { phase: "dead", result: { kind: "scramble", yards: 7 } }, 0.45, 0.8],
    ["scramble OOB", { phase: "dead", result: { kind: "scramble", yards: 6, oob: true } }, 0.5, 0.85],
    ["scramble TD", { phase: "dead", result: { kind: "scramble", yards: 10, td: true } }, 0.25, 1.0],
    ["incomplete", { phase: "dead", result: { kind: "incomplete", why: "broken up" } }, 0.45, 0.75],
    ["throwaway", { phase: "dead", result: { kind: "incomplete", why: "thrown away" }, throwInfo: { throwaway: true } }, 0.25, 0.55],
  ]) {
    const t = postPlayTiming(st);
    assert.ok(t.whistle >= minWhistle, `${label}: whistle delay ${t.whistle}s >= ${minWhistle}s`);
    assert.ok(t.replay >= minReplay, `${label}: replay delay ${t.replay}s >= ${minReplay}s`);
    assert.ok(t.replay > t.whistle, `${label}: replay hands off after whistle (${t.replay}s > ${t.whistle}s)`);
  }

  // 2. Live snap-flow integration across real snaps: YAC plays through naturally,
  //    deferSettle holds whistle/result on catches until tackle/OOB/TD finishes,
  //    and sacks settle immediately without deferring.
  const dateKey = "2026-12-17";
  const book = "shanahan";
  const gameFor = (sc) => createGame("daily", KNOBS, { dateKey, playbook: book, prebuilt: { scenarios: [sc], weather: sc.weather }, snapOptions: { ...SNAP_OPTIONS, playerEyes: true } });
  const runLive = (sc, { readIdx = 0, throwType = "bullet", holdForSack = false } = {}) => {
    const g = gameFor(sc);
    // The search runs without an answer key; nothing waits for one.
    if (!sc.analysis) g.options.analyze = true;
    const app = { paused: false, frames: [], replay: null, loopReplay: null, eventsSeen: 0, lastPhase: null, lastEntry: null, game: g };
    const events = createGameEvents();
    const noop = () => {};
    let deferred = null;
    const flow = createSnapFlow({
      app,
      events,
      oracle: { analyze: async () => sc.analysis, daily: async () => ({ scenarios: [sc], weather: sc.weather }) },
      prefs: { playbook: book },
      savePrefs: noop,
      tendencies: { observe: noop, finishDaily: noop },
      dateKey,
      clock: { now: () => 0, later: () => 0, cancel: noop },
      ui: {
        refresh: noop, closeMenu: noop, loading: noop, loaded: noop, gameReady: noop, summary: noop,
        snapStarting: noop, snapStarted: noop, bark: noop, banner: noop, shake: noop, cheer: noop,
        lowerThird: noop, dots: noop, replayStarted: noop, tape: noop,
        deferSettle(s, settle) {
          if (!(postPlayTiming(s).replay > 0)) return false;
          deferred = settle;
          return true;
        },
        radio: { call: noop, relay: noop, said: noop, cut: noop, hide: noop },
      },
    });
    flow.startPreparedSnap(g, sc, { huddle: false });
    for (let i = 0; i < 300 && app.state.phase === "presnap"; i++) {
      flow.doSnap();
      flow.tick(1 / 60, i * 16.7);
    }
    let threw = holdForSack;
    let yacSteps = 0;
    const throwAt = (app.state.beats && app.state.beats[0]) || 0.9;
    for (let i = 0; i < 600 && app.state.phase !== "dead"; i++) {
      if (!threw && app.state.phase === "live" && app.state.t >= throwAt) {
        const rd = app.state.reads[readIdx];
        if (rd) {
          flow.act({ type: "look", id: rd.id });
          flow.throwTo(rd.id, throwType);
          threw = true;
        }
      }
      flow.tick(1 / 60, (300 + i) * 16.7);
      if (app.state.phase === "yac") yacSteps++;
    }
    const whistleBeforeRelease = events.log.some((e) => e.name === EV.WHISTLE);
    const entryBeforeRelease = app.lastEntry;
    if (deferred) deferred();
    const whistleAfterRelease = events.log.some((e) => e.name === EV.WHISTLE);
    return { s: app.state, app, flow, yacSteps, deferred: !!deferred, whistleBeforeRelease, entryBeforeRelease, whistleAfterRelease };
  };

  // Each outcome is the first that turns up over a few plays likely to give it, on a run of seeds.
  // The snap found is then played again with its answer key in, as a Daily snap is.
  const findRun = (plays, fits, opts = {}) => {
    for (let seed = 1; seed <= 16; seed++) {
      for (const [formation, concept, coverage, los, ...reads] of plays) {
        for (const readIdx of reads.length ? reads : [0]) {
          const weather = { kind: "clear", mph: 3, wind: { x: 0, y: 0 } };
          const sc = { daily: true, weather, down: 1, togo: 10, los, ballX: 160 / 6, quarter: "Q2", clock: "8:00", score: 0, us: 7, them: 7, runCredibility: 0.5, formation, concept, kill: "stick", coverage, dir: 1, motion: null, seed };
          const how = { ...opts, readIdx };
          const found = runLive(sc, how);
          if (!found.s.result || !fits(found.s.result, found)) continue;
          sc.analysis = analyzeSnap({ ...snapSetup(gameFor(sc), sc), playerEyes: false });
          const keyed = runLive(sc, how);
          if (keyed.s.result && fits(keyed.s.result, keyed)) return keyed;
        }
      }
    }
    return null;
  };
  const caught = (r) => r.kind === "complete" && !r.turnover && !r.fumble;
  const tackled = (r) => caught(r) && !r.td && !r.oob && !!r.by;

  const tackleRun = findRun([["gunDoubles", "drive", "cover3", 59, 0, 1], ["gunTrips", "stick", "cover3", 50, 0, 1]], (r, run) => tackled(r) && run.yacSteps > 30);
  assert.ok(tackleRun, "found an open catch run on before the tackle");
  assert.equal(tackleRun.s.result.kind, "complete");
  assert.ok(tackleRun.yacSteps > 30, `open catch continues through YAC before tackle (${tackleRun.yacSteps} steps)`);
  assert.equal(tackleRun.deferred, true, "tackle completion defers whistle & All-22 through the tackle fall");
  assert.equal(tackleRun.whistleBeforeRelease, false, "whistle does not fire before tackle finishes");
  assert.equal(tackleRun.entryBeforeRelease, null, "result does not settle before tackle finishes");
  assert.equal(tackleRun.whistleAfterRelease, true, "whistle fires once follow-through settles");
  assert.ok(tackleRun.app.frames.length > tackleRun.yacSteps, "All-22 replay captures full live + air + YAC frames");

  const oobRun = findRun([["gunTrips", "slantFlat", "cover2", 78, 1], ["gunTrips", "overWheel", "cover2", 70, 2], ["gunTrips", "longDig", "cover4", 70, 2], ["gunTrips", "flood", "cover2", 70, 2]], (r, run) => caught(r) && r.oob === true && run.yacSteps > 40);
  assert.ok(oobRun, "found a sideline catch run on before going out");
  assert.equal(oobRun.s.result.kind, "complete");
  assert.equal(oobRun.s.result.oob, true);
  assert.ok(oobRun.yacSteps > 40, `sideline catch runs YAC before going OOB (${oobRun.yacSteps} steps)`);
  assert.equal(oobRun.deferred, true, "sideline OOB defers whistle & All-22 through sideline step");
  assert.equal(oobRun.whistleBeforeRelease, false);
  assert.equal(oobRun.whistleAfterRelease, true);

  const tdRun = findRun([["gunDoubles", "verts", "cover2", 60, 2], ["gunDoubles", "flood", "cover2", 60, 0], ["gunDoubles", "drift", "cover2", 68, 1], ["gunDoubles", "verts", "cover2", 68, 2]], (r, run) => caught(r) && r.td === true && run.yacSteps > 80);
  assert.ok(tdRun, "found a catch run into the end zone");
  assert.equal(tdRun.s.result.kind, "complete");
  assert.equal(tdRun.s.result.td, true);
  assert.ok(tdRun.yacSteps > 80, `TD catch continues through YAC into end zone (${tdRun.yacSteps} steps)`);
  assert.equal(tdRun.deferred, true, "TD defers whistle & All-22 through end-zone entry");
  assert.equal(tdRun.whistleBeforeRelease, false);
  assert.equal(tdRun.whistleAfterRelease, true);

  // A defender within 1.3 yd of the ball as it is caught.
  const contestedRun = findRun([["gunDoubles", "zIn", "cover3", 59, 0, 1, 2], ["gunDoubles", "drive", "cover1", 59, 0, 1, 2], ["gunTrips", "mesh", "cover2", 59, 0, 1, 2]], (r, run) => tackled(r) && run.s.catchInfo && run.s.catchInfo.dd < 1.3);
  assert.ok(contestedRun, "found a contested catch");
  assert.equal(contestedRun.s.result.kind, "complete");
  assert.equal(contestedRun.deferred, true, "contested catch at contact still holds live helmet view through catch & tackle fall");
  assert.equal(contestedRun.whistleBeforeRelease, false);
  assert.equal(contestedRun.whistleAfterRelease, true);

  const sackRun = findRun([["gunDoubles", "drive", "cover3", 73]], (r) => r.kind === "sack" && !r.fumble, { holdForSack: true });
  assert.ok(sackRun, "found a sack");
  assert.equal(sackRun.s.result.kind, "sack");
  assert.equal(sackRun.deferred, false, "sack settles immediately with zero turf-staring hold");
  assert.equal(sackRun.whistleBeforeRelease, true, "sack whistle fires immediately");
  assert.ok(sackRun.entryBeforeRelease, "sack records immediately");

  // 3. First-person main.js wiring checks: catch SFX on catch (deduped on dead),
  //    postPlay gates All-22 bar & Space advances postPlay to All-22 without skipping snap,
  //    and painted down/distance lines stay steady during the tackle.
  const mainSrc = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "main.js"), "utf8");
  assert.match(mainSrc, /if \(was === "air" && \(s\.phase === "yac" \|\| \(s\.phase === "dead" && s\.result && \(s\.result\.kind === "complete" \|\| s\.result\.kind === "int"\)\)\)\) \{\s*if \(audio\.enabled\) audio\.sfx\("catch"\);/, "catch SFX fires at the catch instead of waiting for the whistle");
  assert.match(mainSrc, /function postPlayAll22Active\(s = app\.state\) \{\s*if \(!s \|\| s\.phase !== "dead" \|\| app\.postPlay/, "All-22 bar stays hidden while live post-play follow-through is running");
  assert.match(mainSrc, /if \(app\.postPlay\) return finishPostPlay\(\);/, "Space during post-play finishes into All-22 instead of skipping to the next snap");
  assert.match(mainSrc, /const ser = !app\.postPlay && !incompletionTailActive\(s\) && isSituation\(\)/, "Situation LOS and first-down lines stay steady until post-play follow-through completes");
  assert.match(mainSrc, /function tickPostPlay\(s, dtReal, now\)/, "frame loop advances post-play follow-through timer cleanly");
  assert.match(mainSrc, /function settlePostPlay\(pp\) \{[\s\S]*clearBark\(\);/, "settling post-play clears any lingering live bark before showing the result banner");
});

test("first-person dock, buttons, and sheets stay isolated from shared styles.css across all phone and laptop viewports, and first-touch menu controls do not shift", () => {
  const stylesCss = fs.readFileSync(path.join(ROOT, "qb", "styles.css"), "utf8");
  const fpCss = fs.readFileSync(path.join(ROOT, "qb", "fp", "fp.css"), "utf8");
  const mainSrc = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "main.js"), "utf8");
  const html = fs.readFileSync(path.join(ROOT, "qb", "fp", "index.html"), "utf8");

  // Lightweight CSS cascade evaluator for styles.css + fp.css: parses rules,
  // evaluates @media queries, matches selectors (including :not/:has/:is and
  // descendant/child combinators), and resolves specificity + source order.
  const splitTop = (str, sep) => {
    const out = [];
    let cur = "", depth = 0, sq = 0, quote = "";
    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      if (quote) { cur += ch; if (ch === quote && str[i - 1] !== "\\") quote = ""; continue; }
      if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
      if (ch === "(") depth++;
      else if (ch === ")") depth--;
      else if (ch === "[") sq++;
      else if (ch === "]") sq--;
      if (ch === sep && depth === 0 && sq === 0) { out.push(cur.trim()); cur = ""; }
      else cur += ch;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  };

  const expandDecl = (prop, val) => {
    const p = prop.toLowerCase().trim();
    const v = val.trim();
    const four = (s) => {
      const parts = [];
      let cur = "", d = 0;
      for (const ch of s) {
        if (ch === "(") d++;
        else if (ch === ")") d--;
        if (/\s/.test(ch) && d === 0) { if (cur) { parts.push(cur); cur = ""; } }
        else cur += ch;
      }
      if (cur) parts.push(cur);
      if (parts.length === 1) return [parts[0], parts[0], parts[0], parts[0]];
      if (parts.length === 2) return [parts[0], parts[1], parts[0], parts[1]];
      if (parts.length === 3) return [parts[0], parts[1], parts[2], parts[1]];
      return parts.slice(0, 4);
    };
    if (p === "padding" || p === "margin") {
      const [t, r, b, l] = four(v);
      return [[`${p}-top`, t], [`${p}-right`, r], [`${p}-bottom`, b], [`${p}-left`, l]];
    }
    if (p === "flex") {
      if (v === "none") return [["flex-grow", "0"], ["flex-shrink", "0"], ["flex-basis", "auto"]];
      const parts = v.split(/\s+/);
      if (parts.length === 3) return [["flex-grow", parts[0]], ["flex-shrink", parts[1]], ["flex-basis", parts[2]]];
      if (parts.length === 1 && /^\d+(\.\d+)?$/.test(parts[0])) return [["flex-grow", parts[0]], ["flex-shrink", "1"], ["flex-basis", "0%"]];
      return [[p, v]];
    }
    if (p === "overflow") {
      const parts = v.split(/\s+/);
      return [["overflow-x", parts[0]], ["overflow-y", parts[1] || parts[0]]];
    }
    if (p === "background") return [["background", v], ["background-color", v]];
    return [[p, v]];
  };

  const parseCss = (text, sourceIndex) => {
    const clean = text.replace(/\/\*[\s\S]*?\*\//g, "");
    const rules = [];
    let order = 0;
    const walk = (src, mediaStack) => {
      let i = 0;
      while (i < src.length) {
        while (i < src.length && /\s/.test(src[i])) i++;
        if (i >= src.length) break;
        const brace = src.indexOf("{", i);
        const semi = src.indexOf(";", i);
        if (brace === -1) break;
        if (semi !== -1 && semi < brace) { i = semi + 1; continue; }
        const header = src.slice(i, brace).trim();
        let depth = 1, j = brace + 1;
        while (j < src.length && depth > 0) {
          if (src[j] === "{") depth++;
          else if (src[j] === "}") depth--;
          j++;
        }
        const body = src.slice(brace + 1, j - 1);
        if (header.startsWith("@media")) {
          walk(body, [...mediaStack, header.slice(6).trim()]);
        } else if (header.startsWith("@")) {
          // Skip @keyframes, @font-face, @supports, etc.
        } else {
          const decls = [];
          for (const item of splitTop(body, ";")) {
            const col = item.indexOf(":");
            if (col === -1) continue;
            for (const pair of expandDecl(item.slice(0, col), item.slice(col + 1))) decls.push(pair);
          }
          for (const sel of splitTop(header, ",")) {
            rules.push({ sel, media: mediaStack, decls, sourceIndex, order: ++order });
          }
        }
        i = j;
      }
    };
    walk(clean, []);
    return rules;
  };

  const matchMediaList = (mediaQuery, env) => {
    return splitTop(mediaQuery, ",").some((branch) => {
      const conds = [...branch.matchAll(/\(\s*([a-z-]+)\s*:\s*([^)]+)\)/gi)];
      if (!conds.length) return true;
      return conds.every(([, feat, rawVal]) => {
        const f = feat.toLowerCase(), v = rawVal.trim().toLowerCase();
        const px = Number.parseFloat(v);
        if (f === "max-width") return env.w <= px;
        if (f === "min-width") return env.w >= px;
        if (f === "max-height") return env.h <= px;
        if (f === "min-height") return env.h >= px;
        if (f === "hover") return v === (env.touch ? "none" : "hover");
        if (f === "pointer") return v === (env.touch ? "coarse" : "fine");
        if (f === "prefers-reduced-motion") return false;
        return false;
      });
    });
  };

  const parseCompound = (raw) => {
    const out = { tag: null, classes: [], attrs: [], pseudos: [] };
    let i = 0;
    while (i < raw.length) {
      const ch = raw[i];
      if (ch === ".") {
        const m = /^\.([a-zA-Z0-9_-]+)/.exec(raw.slice(i));
        if (!m) return null;
        out.classes.push(m[1]);
        i += m[0].length;
      } else if (ch === "[") {
        const end = raw.indexOf("]", i);
        if (end === -1) return null;
        const inner = raw.slice(i + 1, end).trim();
        const eq = inner.indexOf("=");
        if (eq === -1) out.attrs.push({ name: inner, val: null });
        else out.attrs.push({ name: inner.slice(0, eq).trim(), val: inner.slice(eq + 1).trim().replace(/^["']|["']$/g, "") });
        i = end + 1;
      } else if (ch === ":") {
        if (raw[i + 1] === ":") return null; // pseudo-element
        const m = /^:([a-zA-Z0-9_-]+)/.exec(raw.slice(i));
        if (!m) return null;
        i += m[0].length;
        let arg = null;
        if (raw[i] === "(") {
          let d = 1, j = i + 1;
          while (j < raw.length && d > 0) { if (raw[j] === "(") d++; else if (raw[j] === ")") d--; j++; }
          arg = raw.slice(i + 1, j - 1).trim();
          i = j;
        }
        out.pseudos.push({ name: m[1].toLowerCase(), arg });
      } else if (ch === "*") {
        i++;
      } else if (ch === "#") {
        return null;
      } else {
        const m = /^[a-zA-Z][a-zA-Z0-9_-]*/.exec(raw.slice(i));
        if (!m) return null;
        out.tag = m[0].toLowerCase();
        i += m[0].length;
      }
    }
    return out;
  };

  const splitSelectorParts = (sel) => {
    const tokens = [];
    let cur = "", d = 0, sq = 0;
    const flush = () => { if (cur.trim()) { tokens.push({ type: "compound", text: cur.trim() }); cur = ""; } };
    for (let i = 0; i < sel.length; i++) {
      const ch = sel[i];
      if (ch === "(") d++;
      else if (ch === ")") d--;
      else if (ch === "[") sq++;
      else if (ch === "]") sq--;
      if (d === 0 && sq === 0 && (ch === ">" || ch === "+" || ch === "~")) {
        flush();
        tokens.push({ type: "comb", text: ch });
      } else if (d === 0 && sq === 0 && /\s/.test(ch)) {
        flush();
        if (tokens.length && tokens[tokens.length - 1].type === "compound") tokens.push({ type: "comb", text: " " });
      } else {
        cur += ch;
      }
    }
    flush();
    while (tokens.length && tokens[tokens.length - 1].type === "comb") tokens.pop();
    // Collapse redundant spaces around explicit combinators.
    const clean = [];
    for (const t of tokens) {
      if (t.type === "comb" && t.text === " " && clean.length && clean[clean.length - 1].type === "comb") continue;
      if (t.type === "comb" && t.text !== " " && clean.length && clean[clean.length - 1].type === "comb" && clean[clean.length - 1].text === " ") clean.pop();
      clean.push(t);
    }
    return clean;
  };

  const specificity = (sel) => {
    let a = 0, b = 0, c = 0;
    const parts = splitSelectorParts(sel);
    for (const p of parts) {
      if (p.type !== "compound") continue;
      const cmp = parseCompound(p.text);
      if (!cmp) return [0, 0, 0];
      if (cmp.tag) c++;
      b += cmp.classes.length + cmp.attrs.length;
      for (const ps of cmp.pseudos) {
        if (ps.name === "where") continue;
        if ((ps.name === "not" || ps.name === "is" || ps.name === "has") && ps.arg) {
          let best = [0, 0, 0];
          for (const sub of splitTop(ps.arg, ",")) {
            const sp = specificity(sub);
            if (sp[0] > best[0] || (sp[0] === best[0] && (sp[1] > best[1] || (sp[1] === best[1] && sp[2] > best[2])))) best = sp;
          }
          a += best[0]; b += best[1]; c += best[2];
        } else {
          b++;
        }
      }
    }
    return [a, b, c];
  };

  const cmpSpec = (x, y) => (x[0] - y[0]) || (x[1] - y[1]) || (x[2] - y[2]);

  const matchCompound = (cmp, node) => {
    if (!cmp) return false;
    if (cmp.tag && cmp.tag !== node.tag) return false;
    for (const cl of cmp.classes) if (!node.classes.includes(cl)) return false;
    for (const at of cmp.attrs) {
      if (!(at.name in node.attrs)) return false;
      if (at.val !== null && node.attrs[at.name] !== at.val) return false;
    }
    for (const ps of cmp.pseudos) {
      if (ps.name === "not" && ps.arg) {
        if (splitTop(ps.arg, ",").some((sub) => matchSelector(sub, node))) return false;
      } else if (ps.name === "is" || ps.name === "where") {
        if (!splitTop(ps.arg || "", ",").some((sub) => matchSelector(sub, node))) return false;
      } else if (ps.name === "has" && ps.arg) {
        const descendants = [];
        const collect = (n) => { for (const ch of n.children || []) { descendants.push(ch); collect(ch); } };
        collect(node);
        if (!splitTop(ps.arg, ",").some((sub) => descendants.some((d) => matchSelector(sub, d)))) return false;
      } else {
        // State pseudo-classes (:hover, :active, :focus, :empty, etc.) do not apply at rest.
        return false;
      }
    }
    return true;
  };

  const matchSelector = (sel, targetNode) => {
    const tokens = splitSelectorParts(sel);
    if (!tokens.length) return false;
    const matchAt = (ti, node) => {
      const tok = tokens[ti];
      if (!node || !tok || tok.type !== "compound") return false;
      if (!matchCompound(parseCompound(tok.text), node)) return false;
      if (ti === 0) return true;
      const comb = tokens[ti - 1].text;
      if (comb === ">") return matchAt(ti - 2, node.parent);
      if (comb === " ") {
        let p = node.parent;
        while (p) { if (matchAt(ti - 2, p)) return true; p = p.parent; }
        return false;
      }
      return false;
    };
    return matchAt(tokens.length - 1, targetNode);
  };

  const allRules = [...parseCss(stylesCss, 0), ...parseCss(fpCss, 1)];
  const computeStyle = (node, env) => {
    const best = new Map();
    for (const r of allRules) {
      if (!r.media.every((m) => matchMediaList(m, env))) continue;
      if (!matchSelector(r.sel, node)) continue;
      const sp = specificity(r.sel);
      for (const [prop, val] of r.decls) {
        const prev = best.get(prop);
        const cmp = prev ? cmpSpec(sp, prev.sp) : 1;
        if (!prev || cmp > 0 || (cmp === 0 && (r.sourceIndex > prev.sourceIndex || (r.sourceIndex === prev.sourceIndex && r.order >= prev.order)))) {
          best.set(prop, { val, sp, sourceIndex: r.sourceIndex, order: r.order, sel: r.sel });
        }
      }
    }
    const out = {};
    for (const [k, v] of best) out[k] = v.val;
    return out;
  };

  const mk = (tag, classes = [], attrs = {}, children = []) => {
    const node = { tag, classes, attrs, children, parent: null };
    for (const ch of children) ch.parent = node;
    return node;
  };

  const buildTree = ({ touch, withSitTools = false }) => {
    const camBtn = mk("button", ["btn", "fp-cam"]);
    const snapBtn = mk("button", ["btn", "primary"]);
    const adjBtn = mk("button", ["btn"]);
    const sitTools = mk("div", ["tools", "sit-tools"], {}, [mk("button", ["btn"])]);
    const dock = mk("div", ["dock"], {}, withSitTools ? [camBtn, snapBtn, adjBtn, sitTools] : [camBtn, snapBtn, adjBtn]);
    const bottom = mk("div", ["fp-bottom"], {}, [dock]);
    const toast = mk("div", ["toast"]);
    const stage = mk("div", ["fp-stage"], {}, [bottom, toast]);

    const h1 = mk("h1");
    const h2 = mk("h2");
    const lede = mk("p", ["lede"]);
    const modal = mk("div", ["modal"], {}, [h1, h2, lede]);

    const sumBtn = mk("button", ["btn"]);
    const sumPri = mk("button", ["btn", "primary"]);
    const sumCta = mk("div", ["cta"], {}, [sumPri, sumBtn]);
    const sumModal = mk("div", ["modal", "summary", "sit-summary"], {}, [mk("h1"), sumCta]);

    const overlay = mk("div", ["overlay"], {}, [modal, sumModal]);
    const body = mk("body", touch ? ["fp", "touch"] : ["fp"], {}, [stage, overlay]);
    mk("html", [], {}, [body]);
    return { dock, camBtn, snapBtn, adjBtn, sitTools, toast, overlay, modal, h1, h2, lede, sumModal, sumCta, sumBtn, sumPri };
  };

  // Every size from the playtest matrix: portrait phones, sideways phones, full & short laptops.
  const viewports = [
    { w: 390, h: 844, touch: true },
    { w: 360, h: 640, touch: true },
    { w: 430, h: 932, touch: true },
    { w: 844, h: 390, touch: true },
    { w: 932, h: 430, touch: true },
    { w: 740, h: 360, touch: true },
    { w: 844, h: 390, touch: false },
    { w: 740, h: 360, touch: false },
    { w: 1280, h: 800, touch: false },
    { w: 1280, h: 500, touch: false },
  ];

  for (const vp of viewports) {
    const tag = `${vp.w}x${vp.h} (${vp.touch ? "touch" : "mouse"})`;
    for (const withSitTools of [false, true]) {
      const t = buildTree({ touch: vp.touch, withSitTools });
      const dock = computeStyle(t.dock, vp);
      assert.equal(dock.position, "static", `${tag}: dock must stay static (never sticky slab)`);
      assert.equal(dock["flex-wrap"], "wrap", `${tag}: dock must wrap so Situation tools never push Snap off-screen`);
      assert.equal(dock.background, "none", `${tag}: dock must have no solid background strip`);
      assert.equal(dock["padding-bottom"], "0", `${tag}: dock must have zero bottom padding`);

      const btn = computeStyle(t.adjBtn, vp);
      assert.equal(btn["white-space"], "normal", `${tag}: dock buttons undo QB1's nowrap leak`);
      assert.equal(btn["flex-grow"], "0", `${tag}: dock buttons stay pill-sized`);
      const expectedPad = vp.touch ? "14px" : withSitTools ? "10px" : "13px";
      assert.equal(btn["padding-left"], expectedPad, `${tag} (sit=${withSitTools}): dock button padding stays intact`);

      const pri = computeStyle(t.snapBtn, vp);
      assert.equal(pri["flex-grow"], "0", `${tag}: primary dock button stays pill-sized`);
      assert.equal(pri["flex-basis"], "auto", `${tag}: primary dock button never expands to full row`);

      if (withSitTools) {
        const tools = computeStyle(t.sitTools, vp);
        assert.equal(tools["flex-wrap"], "wrap", `${tag}: sit-tools wraps onto its own row`);
        assert.equal(tools["flex-basis"], "100%", `${tag}: sit-tools occupies full row below Snap/Adjust/Play`);
        assert.equal(tools.width, "100%", `${tag}: sit-tools width stays 100% (beats styles.css width: auto)`);
      }

      if (vp.touch) {
        const cam = computeStyle(t.camBtn, vp);
        assert.equal(cam.width, "54px", `${tag}: touch Film cam button keeps 54px tile width`);
        assert.equal(cam["margin-right"], "auto", `${tag}: touch Film cam stays pinned to the left edge`);
      }
    }

    const t = buildTree({ touch: vp.touch });
    const ov = computeStyle(t.overlay, vp);
    assert.equal(ov.top, "0", `${tag}: overlay stays full-screen (never offset by QB1 topbar)`);
    assert.equal(ov["place-items"], "center", `${tag}: overlay centers sheets`);
    assert.equal(ov["padding-top"], vp.touch ? "max(14px, env(safe-area-inset-top))" : vp.w <= 680 ? "var(--s2)" : "var(--s4)", `${tag}: overlay padding isolated from QB1 --top`);

    const mod = computeStyle(t.modal, vp);
    assert.equal(mod["padding-top"], "20px", `${tag}: modal padding-top never shrinks to QB1's 14px leak`);
    assert.equal(computeStyle(t.h1, vp)["font-size"], vp.w <= 680 ? "32px" : "var(--t-2xl)", `${tag}: modal h1 keeps 41daa115 size`);
    assert.equal(computeStyle(t.h2, vp)["margin-top"], "var(--s5)", `${tag}: modal h2 keeps var(--s5) margin`);
    assert.equal(computeStyle(t.lede, vp)["font-size"], "var(--t-lg)", `${tag}: modal lede keeps var(--t-lg) size`);

    const sumCta = computeStyle(t.sumCta, vp);
    assert.equal(sumCta.position, "static", `${tag}: Situation Summary footer stays pinned by flex layout, not sticky`);
    assert.equal(sumCta.background, "transparent", `${tag}: Situation Summary footer keeps transparent background`);
    const sumBtn = computeStyle(t.sumBtn, vp);
    assert.equal(sumBtn["padding-left"], "var(--s4)", `${tag}: Situation Summary buttons keep var(--s4) padding`);
    assert.equal(sumBtn["flex-grow"], vp.w <= 680 ? "1" : "0", `${tag}: Situation Summary button flex matches 41daa115`);
    const sumPri = computeStyle(t.sumPri, vp);
    assert.equal(sumPri["font-size"], "var(--t-lg)", `${tag}: Situation Summary primary CTA keeps var(--t-lg)`);

    const toast = computeStyle(t.toast, vp);
    assert.equal(toast.top, vp.h <= 520 ? "calc(46px + clamp(20px, 7vh, 32px) + 12px)" : "max(134px, 26vh)", `${tag}: bark toast keeps First Person clearance (not QB1's 88px)`);
    assert.equal(toast.width, vp.touch ? "max-content" : "auto", `${tag}: bark toast width matches 41daa115`);
  }

  assert.match(mainSrc, /if \(!app\.touch && !over && ev\.target && ev\.target\.closest && ev\.target\.closest\("select, label, a, summary"\)\) \{\s*pressed = null;\s*app\.lookSource = "touch";\s*deferTouch\(ev\.target\);\s*return;\s*\}/, "first touch after mouse on native menu controls defers body.touch so selects and links do not jump before the tap lands");
  assert.match(html, /data-css="\.\.\/styles\.css\?v=4 \.\/fp\.css\?v=13 \.\/broadcast\.css\?v=2(?: \.\/[a-z-]+\.css\?v=\d+)*"/, "CSS cache-bust query strings bumped once for this PR");
  assert.match(html, /data-main="\.\/js\/main\.js\?v=11"/, "main.js cache-bust query string bumped once for this PR");
});

test("the menu's words about a situation: a short name for each, what he needs, and how the score stands", async () => {
  const { ALL, GROUPS, SHORT_NAMES, byId } = await fp("situation-words.js");
  const { SITUATIONS } = await sim("situations.js");
  assert.deepEqual(ALL.map((s) => s.id), SITUATIONS.map((s) => s.id));
  assert.deepEqual(Object.keys(SHORT_NAMES).sort(), SITUATIONS.map((s) => s.id).sort(), "a short name for every one, and none for one that is gone");
  assert.equal(new Set(Object.values(SHORT_NAMES)).size, ALL.length, "no two share a name");
  for (const s of ALL) {
    assert.ok(s.name.length <= 30, `${s.name} fits its line`);
    assert.ok(GROUPS.some((g) => g.id === s.group), `${s.id} is under one of the three kinds`);
    assert.deepEqual([s.us.score, s.them.score], [s.sit.start.us, s.sit.start.them]);
    const behind = s.them.score - s.us.score;
    if (s.need === "Three scores") assert.ok(behind > 16, `${s.id}: down ${behind}`);
    if (s.need === "Two scores") assert.ok(behind > 8 && behind <= 16, `${s.id}: down ${behind}`);
    if (/to tie$/.test(s.need)) assert.equal(behind, { F: 3, T: /two/.test(s.need) ? 8 : 7 }[s.need[0]], `${s.id}: ${s.need}`);
    if (/to win$/.test(s.need)) assert.ok(behind >= 0 && behind < (s.need[0] === "F" ? 3 : 7), `${s.id}: ${s.need}`);
  }
  assert.equal(byId("sb51-patriots-down-19-falcons").need, "Three scores", "19 down is three scores");
  assert.equal(byId("2003-mnf-colts-down-21-bucs").need, "Three scores", "and so is 21");
});

test("the words on a team's color are white or dark, whichever reads better on it", async () => {
  const { teamLook } = await fp("situation-words.js");
  const { TEAMS, HISTORICAL_TEAMS } = await import(pathToFileURL(path.join(ROOT, "qb", "js", "render", "teams.js")).href);
  const light = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05;
  };
  const inks = ["#ffffff", "#0c1016"];
  for (const [code, team] of Object.entries({ ...TEAMS, ...HISTORICAL_TEAMS })) {
    const look = teamLook(team);
    for (const [on, ink] of [[look.color, look.ink], [look.trim, look.trimInk]]) {
      const [picked, other] = [ink, inks.find((i) => i !== ink)].map((i) => Math.max(light(i) / light(on), light(on) / light(i)));
      assert.ok(inks.includes(ink) && picked >= other && picked > 4.4, `${code}: ${ink} on ${on} is ${picked.toFixed(2)}, the other ${other.toFixed(2)}`);
    }
  }
});

test("Enter and Space on one of an overlay's own buttons press that button, never the main one", () => {
  const src = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "main.js"), "utf8");
  const at = src.indexOf('(code === "Space" || code === "Enter") && overlayGo && !ev.repeat');
  const branch = src.slice(at, src.indexOf("overlayGo();", at));
  assert.match(branch, /if \(overlay\.contains\(ev\.target\) && ev\.target\.closest\("button, a, summary"\)\) return;\s*ev\.preventDefault\(\);/);
});

test("the view the game starts from is drawn once behind the menu, before the menu's own turned one", () => {
  const src = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "main.js"), "utf8");
  const drawn = "draw\\(app\\.preview, now, \\{ labels: false, dt: 0, preview: true \\}\\);";
  assert.match(src, new RegExp(`if \\(!gameViewDrawn\\) \\{\\s*gameViewDrawn = true;[^}]*\\} = previewAim;\\s*previewAim\\.x = previewAim\\.y = 0;\\s*${drawn}\\s*Object\\.assign\\(previewAim, \\{ x, y \\}\\);\\s*app\\.cut = true;\\s*\\}\\s*${drawn}`));
});

test("Situations opened during a game goes back to the game, and otherwise to the menu", () => {
  const src = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "main.js"), "utf8");
  const picker = src.slice(src.indexOf("function showSituationPicker()"), src.indexOf("function showSituationSummary()"));
  assert.match(picker, /const back = \(\) => \(app\.game && !app\.game\.over \? closeOverlay\(\) : showMenu\(\)\);/);
  assert.match(picker, /menus\.situations\(back\);/, "Escape does what Back does");
});

test("the broadcast graphics stand on their own: every class drawn has its rules, the fonts are there, and QB1 can use both files as they are", async () => {
  const dir = path.join(ROOT, "qb", "fp");
  const css = fs.readFileSync(path.join(dir, "broadcast.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const js = fs.readFileSync(path.join(dir, "js", "broadcast.js"), "utf8");
  const page = fs.readFileSync(path.join(dir, "js", "main.js"), "utf8") + fs.readFileSync(path.join(dir, "index.html"), "utf8");
  const drawn = new Set((js + page).match(/\btv-[a-z-]+[a-z]\b/g));
  const styled = new Set([...css.matchAll(/\.(tv-[a-z-]+)/g)].map((m) => m[1]));
  drawn.delete("tv-loading"); // (Only a mark, for main.js to know it by.)
  // (Only QB1's menu draws these now.)
  drawn.add("tv-credits");
  drawn.add("tv-extra");
  assert.deepEqual([...drawn].filter((c) => !styled.has(c)), []);
  assert.deepEqual([...styled].filter((c) => !drawn.has(c)), []);
  const fonts = [...css.matchAll(/url\("([^"]+)"\)/g)].map((m) => path.resolve(dir, m[1]));
  assert.equal(fonts.length, 3);
  for (const f of fonts) assert.ok(fs.existsSync(f), `${path.relative(ROOT, f)} exists`);
  // They are cut to the characters in unicode-range, so what the graphics say has to stay inside it.
  const ranges = [...css.matchAll(/unicode-range: ([^;]+);/g)].map((m) => m[1]);
  assert.equal(ranges.length, 3);
  assert.equal(new Set(ranges).size, 1);
  const has = (ch) => ranges[0].split(", ").some((r) => {
    const [from, to = from] = r.slice(2).split("-").map((x) => parseInt(x, 16));
    return ch.codePointAt(0) >= from && ch.codePointAt(0) <= to;
  });
  const { ALL, GROUPS } = await fp("situation-words.js");
  const { PLAYBOOKS } = await sim("playbooks.js");
  const said = JSON.stringify([ALL, GROUPS, Object.values(PLAYBOOKS).map((b) => b.displayName)]);
  assert.deepEqual([...new Set(said)].filter((ch) => !has(ch)), []);
  assert.doesNotMatch(css, /(^|[\s,(])\.(?!tv\b|long\b|more\b)[a-z]/m, "no rule needs a class of fp.css");
  assert.deepEqual([...js.matchAll(/from "([^"]+)"/g)].map((m) => m[1]), ["../../js/ui/dom.js", "./situation-words.js"]);
});

test("Taking a while sheet: shared with QB1 via Broadcast tv.sheet and wired to slow builds, post-play grading waits, and pre-snap key waits", async () => {
  const { SLOW_BUILD_MS, slowBuildSheet } = await import(pathToFileURL(path.join(ROOT, "qb", "js", "ui", "slow-build.js")).href);
  const tv = await fp("broadcast.js");
  assert.equal(SLOW_BUILD_MS, 10000);

  const hadDoc = globalThis.document;
  const hadNode = globalThis.Node;
  class MockNode {}
  class MockEl extends MockNode {
    constructor(tag) {
      super();
      this.tag = tag;
      this.className = "";
      this.textContent = "";
      this.children = [];
      this.attrs = {};
      this.listeners = {};
      this.style = { setProperty() {} };
      this.dataset = {};
    }
    append(...kids) { this.children.push(...kids); }
    setAttribute(k, v) { this.attrs[k] = v; }
    addEventListener(e, fn) { (this.listeners[e] ||= []).push(fn); }
  }
  globalThis.Node = MockNode;
  globalThis.document = {
    createElement: (tag) => new MockEl(tag),
    createTextNode: (t) => ({ tag: "#text", textContent: String(t), children: [] }),
  };
  try {
    let retries = 0;
    let menus = 0;
    let closes = 0;
    const { sheet, again } = slowBuildSheet({
      tv,
      text: "Building today's five…",
      onTryAgain: () => retries++,
      onMenu: () => menus++,
      onClose: () => closes++,
    });
    const all = (n) => (n && n.children ? [n, ...n.children.flatMap(all)] : [n]);
    const nodes = all(sheet);
    assert.equal(sheet.className, "tv-sheet");
    assert.equal(nodes.find((n) => n.tag === "h2").textContent, "Taking a while");
    assert.ok(nodes.some((n) => n.className === "tv-slow-copy" && n.textContent.startsWith("Building today's five…")));
    const textOf = (n) => (n.textContent || "") + (n.children || []).map(textOf).join("");
    const buttons = nodes.filter((n) => n.tag === "button");
    assert.deepEqual(buttons.map(textOf), ["Done", "Try again", "Menu"]);
    assert.equal(again, buttons[1]);
    for (const fn of buttons[0].listeners.click || []) fn();
    for (const fn of buttons[1].listeners.click || []) fn();
    for (const fn of buttons[2].listeners.click || []) fn();
    assert.deepEqual([closes, retries, menus], [1, 1, 1]);
  } finally {
    globalThis.document = hadDoc;
    globalThis.Node = hadNode;
  }

  const mainSrc = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "main.js"), "utf8");
  assert.match(mainSrc, /import \{ SLOW_BUILD_MS, slowBuildSheet \} from "\.\.\/\.\.\/js\/ui\/slow-build\.js";/);
  assert.match(mainSrc, /loading:\s*\(text\)\s*=>\s*showLoading\(text,\s*true\)/);
  assert.match(mainSrc, /if \(build\) slowTimer = setTimeout\(\(\) => overlayName === "loading" && showSlowBuild\(text\), SLOW_BUILD_MS\);/);
  assert.match(mainSrc, /flow\.drawHere\(\);/);
  assert.match(mainSrc, /onLeave = \(\) => flow\.stopWaiting\(\)/);
  assert.match(mainSrc, /if \(name !== "loading"\) leaveSlowBuild\(\);/);
  assert.match(mainSrc, /showSlowBuild\("Still grading…"/);
  assert.match(mainSrc, /showSlowBuild\("Reading the defense…"/);
  assert.match(mainSrc, /if \(overlayName === "slow" && gradePending\(app\.state\)\) closeOverlay\(\);/);
  assert.match(mainSrc, /else if \(app\.game && overlayName !== "loading"\) closeOverlay\(\);/);
});

test("Daily summary: first finish shows the grade alone, and a replay says the day's first grade was kept", async () => {
  const { gameGrade } = await sim("game.js");
  const { passerRating, bandOf, playText, dayCeiling } = await sim("grading.js");
  const { mark } = await import(pathToFileURL(path.join(ROOT, "qb", "js", "app", "snap-flow.js")).href);
  const main = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "main.js"), "utf8");
  const lift = (re) => (main.match(re) || assert.fail(`qb/fp/js/main.js has no ${re}`))[0];
  const code = `${lift(/const SHARE_MARKS = .*;/)}\n${lift(/function showSummary\(\) \{[\s\S]*?\n\}\n/)}\nshowSummary();`;

  const runSummary = (kept) => {
    let sheet = null;
    const snap = {
      grade: { play: 0, label: "Throwaway", bestValue: 0.9 },
      result: { kind: "incomplete" },
      concept: "Stick",
      coverage: "Cover 1",
    };
    const g = {
      stats: { comp: 0, att: 5, yds: 0, td: 0, ints: 0 },
      snaps: [snap, snap, snap, snap, snap],
      kept,
    };
    const page = {
      app: { game: g },
      prefs: {},
      dateKey: "2026-12-26",
      clearDailyResume() {},
      savePrefs() {},
      newGame() {},
      showMenu() {},
      openOverlay: (node) => (sheet = node),
      h: (tag, props, ...kids) => ({ tag, ...props, kids: kids.flat().filter(Boolean) }),
      kbd: (t) => ({ tag: "kbd", text: t, kids: [] }),
      mark,
      gameGrade,
      passerRating,
      bandOf,
      playText,
      dayCeiling,
    };
    new Function(...Object.keys(page), code)(...Object.values(page));
    const all = (n) => (n && n.kids ? [n, ...n.kids.flatMap(all)] : [n]);
    const nodes = all(sheet);
    return {
      h1: nodes.find((n) => n.tag === "h1").text,
      ps: nodes.filter((n) => n.tag === "p").map((n) => n.text),
    };
  };

  const first = runSummary(undefined);
  assert.doesNotMatch(first.h1, /^Replay:/, "first finish has no Replay prefix");
  assert.ok(!first.ps.some((t) => /The day's result is still/.test(t)), "first finish has no kept-result line");

  const replayed = runSummary({ grade: 55.0, rating: 62.5, marks: ["even", "even", "even", "even", "even"], done: true });
  assert.match(replayed.h1, /^Replay: \d+\.\d · /, "replay headline starts with Replay: and shows the replay grade");
  assert.equal(replayed.ps[0], "The day's result is still 55.0 · Below average.", "replay says the day's first grade was kept");
  assert.ok(!replayed.ps.some((t) => /Copy result/.test(t)), "does not mention Copy result since First Person has no Copy result button");

  const oldKept = runSummary({ rating: 79.2, marks: ["ok", "meh", "ok", "bad", "dime"], done: true });
  assert.match(oldKept.h1, /^Replay: \d+\.\d · /);
  assert.equal(oldKept.ps[0], "The day's result is still Not graded.", "an older kept day without a numeric grade still renders cleanly");
});

test("First Person asset slow-load and fallback: hangs show Taking a while with Try again, outright failures start with simpler players, and Menu while hanging never draws early", async () => {
  const main = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "main.js"), "utf8");
  const lift = (re) => (main.match(re) || assert.fail(`qb/fp/js/main.js has no ${re}`))[0];
  const paintGate = lift(/else if \(paint && [^\n]+\)/);
  const code = [
    lift(/let slowTimer = null;[\s\S]*?function showAssetSlowBuild\(text\) \{[\s\S]*?\n\}\n/),
    lift(/let firstFrameState = null;[\s\S]*?function closeOverlay\(\) \{[\s\S]*?\n\}\n/),
    lift(/function openOverlay\([\s\S]*?\n\}\n/),
    `let drawCalls = 0;
    return {
      showLoading,
      closeOverlay,
      openOverlay,
      playersReady,
      stageReady,
      showAssetSlowBuild,
      getState: () => ({
        overlayName,
        pendingCloseOverlay,
        pendingAssetText,
        firstFrameState,
        hudState,
        paused: app.paused,
        overlayHidden: overlay.hidden,
        overlayNode: overlay.node,
        overlayGo,
        overlayEsc,
        drawCalls,
      }),
      tickFrame(paint = true) {
        if (pendingCloseOverlay && revealWait > 0) {
          revealWait--;
        } ${paintGate} {
          previewDirty = false;
          drawCalls++;
          if (app.state && playersReady()) firstFrameState = app.state;
          hudState = app.state;
          if (pendingCloseOverlay && stageReady()) closeOverlay();
        }
      },
    };`,
  ].join("\n");

  const makeHarness = () => {
    let now = 0;
    let nextTimerId = 1;
    const timers = new Map();
    const setTimeoutMock = (fn, ms) => {
      const id = nextTimerId++;
      timers.set(id, { at: now + ms, fn });
      return id;
    };
    const clearTimeoutMock = (id) => timers.delete(id);
    const advance = (ms) => {
      now += ms;
      for (const [id, t] of [...timers.entries()]) {
        if (t.at <= now) {
          timers.delete(id);
          t.fn();
        }
      }
    };

    const playerStats = { ready: false, error: "" };
    let retryPlayersCalls = 0;
    let drawHereCalls = 0;
    let stopWaitingCalls = 0;
    let menuCalls = 0;
    let lastSheet = null;
    const overlay = {
      hidden: true,
      node: null,
      querySelector(sel) {
        if (sel === ".tv-loading" && this.node && this.node.kind === "loading") return this.node;
        return null;
      },
    };
    const app = {
      game: { mode: "daily", index: 2, total: 5, snaps: [{ grade: { play: 88 } }, { grade: { play: 76 } }] },
      state: { snapId: "snap-3" },
      theme: null,
      paused: true,
    };
    let overlayName = null;
    let onLeaveSlow = null;
    let overlayGo = null;
    let overlayEsc = null;
    let overlayKeys = null;
    let closeSheet = null;
    let previewDirty = false;

    const env = {
      SLOW_BUILD_MS: 10000,
      setTimeout: setTimeoutMock,
      clearTimeout: clearTimeoutMock,
      requestAnimationFrame: () => {},
      clock: { manual: false, now: () => now },
      app,
      ui: { dirty: false },
      flushUI() {},
      flow: {
        drawHere: () => drawHereCalls++,
        stopWaiting: () => stopWaitingCalls++,
      },
      picture: {
        stats: () => ({ players: { ...playerStats } }),
        retryPlayers: () => {
          retryPlayersCalls++;
          playerStats.ready = false;
          playerStats.error = "";
        },
      },
      tv: {
        loading: ({ text }) => ({ kind: "loading", text }),
        page: (node) => node,
        wear: (node) => node,
      },
      showTag: () => "QB1 First Person",
      ourLook: () => ({}),
      slowBuildSheet: ({ text, onTryAgain, onMenu, onClose }) => {
        lastSheet = { kind: "slow", text, onTryAgain, onMenu, onClose };
        return { sheet: lastSheet, again: { focus() {} } };
      },
      showMenu: () => {
        menuCalls++;
        h.openOverlay({ kind: "menu" }, null, null, null, null);
      },
      overlay,
      clear: (el) => ({ append: (node) => (el.node = node) }),
      aimPreview() {
        previewDirty = true;
      },
      syncMore() {},
      clearWasd() {},
      get overlayName() { return overlayName; },
      set overlayName(v) { overlayName = v; },
      get onLeaveSlow() { return onLeaveSlow; },
      set onLeaveSlow(v) { onLeaveSlow = v; },
      get overlayGo() { return overlayGo; },
      set overlayGo(v) { overlayGo = v; },
      get overlayEsc() { return overlayEsc; },
      set overlayEsc(v) { overlayEsc = v; },
      get overlayKeys() { return overlayKeys; },
      set overlayKeys(v) { overlayKeys = v; },
      get closeSheet() { return closeSheet; },
      set closeSheet(v) { closeSheet = v; },
      get previewDirty() { return previewDirty; },
      set previewDirty(v) { previewDirty = v; },
    };
    const h = new Function(...Object.keys(env), code)(...Object.values(env));
    return {
      h,
      app,
      playerStats,
      advance,
      getLastSheet: () => lastSheet,
      counts: () => ({ retryPlayersCalls, drawHereCalls, stopWaitingCalls, menuCalls, activeTimers: timers.size }),
    };
  };

  // 1. Daily hang: "Building today's five…" -> Taking a while at 10s -> Try again retries player assets (not flow.drawHere) -> starts with Daily and prior grades intact.
  {
    const t = makeHarness();
    t.h.showLoading("Building today's five…", true);
    t.advance(1500);
    t.h.closeOverlay();
    t.h.closeOverlay(); // snap-flow calls gameReady then loaded
    assert.equal(t.h.getState().overlayName, "loading");
    assert.equal(t.h.getState().overlayNode.text, "Building today's five…");
    assert.equal(t.h.getState().pendingCloseOverlay, true);

    t.advance(8499);
    assert.equal(t.h.getState().overlayName, "loading", "does not fire before SLOW_BUILD_MS");
    t.advance(1);
    assert.equal(t.h.getState().overlayName, "slow", "Taking a while replaces Building today's five… at SLOW_BUILD_MS");
    assert.equal(t.getLastSheet().text, "Building today's five…");
    assert.equal(t.counts().retryPlayersCalls, 0, "no automatic retry before Try again");

    t.getLastSheet().onTryAgain();
    assert.equal(t.counts().retryPlayersCalls, 1, "Try again requests missing asset once");
    assert.equal(t.counts().drawHereCalls, 0, "asset retry does not trigger oracle drawHere");
    assert.equal(t.counts().stopWaitingCalls, 0, "asset retry does not drop the Daily flow");
    assert.equal(t.h.getState().overlayName, "loading");

    t.playerStats.ready = true;
    t.h.tickFrame(); // revealWait 1 -> 0
    t.h.tickFrame();
    assert.equal(t.h.getState().overlayHidden, true, "overlay closes once asset arrives and first frame draws");
    assert.equal(t.h.getState().paused, false, "play unpauses");
    assert.equal(t.app.game.index, 2, "Daily snap index preserved");
    assert.equal(t.app.game.snaps.length, 2, "Daily grades so far preserved");
  }

  // 2. Situation hang: shows "Setting the field…" -> Taking a while -> slow file arrives while box is up -> auto-clears box and starts play without pressing Try again.
  {
    const t = makeHarness();
    t.app.game = { mode: "situation", situation: { id: "sb43" } };
    t.h.closeOverlay();
    assert.equal(t.h.getState().overlayName, "loading");
    assert.equal(t.h.getState().overlayNode.text, "Setting the field…");

    t.advance(10000);
    assert.equal(t.h.getState().overlayName, "slow");
    assert.equal(t.getLastSheet().text, "Setting the field…");

    t.playerStats.ready = true;
    t.h.tickFrame(); // revealWait 1 -> 0
    t.h.tickFrame();
    assert.equal(t.counts().retryPlayersCalls, 0, "slow arrival clears box without extra fetch");
    assert.equal(t.h.getState().overlayHidden, true, "box clears automatically when slow file arrives");
    assert.equal(t.h.getState().paused, false);
  }

  // 3. Outright failures (403, 500, dropped connection): start straight away with simpler players (no box, no auto-retry) in Daily, Situations, second play, and second mode.
  for (const error of ["player model: 403", "player model: 500", "Failed to fetch"]) {
    const t = makeHarness();
    t.playerStats.ready = true;
    t.playerStats.error = error;

    // Daily snap 1
    t.h.showLoading("Building today's five…", true);
    t.h.closeOverlay();
    assert.equal(t.h.getState().overlayName, "loading", `no Taking a while box on ${error}`);
    t.h.tickFrame();
    assert.equal(t.h.getState().overlayHidden, true, `Daily starts immediately with simpler players on ${error}`);
    assert.equal(t.h.getState().paused, false);
    assert.equal(t.counts().retryPlayersCalls, 0, `zero automatic retry on ${error}`);

    // Second play in Daily
    t.app.state = { snapId: "snap-4" };
    t.h.closeOverlay();
    t.h.tickFrame();
    t.h.tickFrame();
    assert.equal(t.h.getState().overlayHidden, true, `second Daily snap starts without box on ${error}`);
    assert.equal(t.h.getState().paused, false);

    // Switch mode to Situations
    t.app.game = { mode: "situation", situation: { id: "sb43" } };
    t.app.state = { snapId: "sit-1" };
    t.h.closeOverlay();
    t.h.tickFrame();
    t.h.tickFrame();
    assert.equal(t.h.getState().overlayHidden, true, `Situation starts immediately with simpler players on ${error}`);
    assert.equal(t.h.getState().paused, false);
    assert.equal(t.counts().retryPlayersCalls, 0, `still zero automatic retries across modes on ${error}`);
    t.advance(15000);
    assert.equal(t.h.getState().overlayHidden, true, `no delayed Taking a while box after ${error}`);
  }

  // 4. Hang -> Taking a while -> Try again -> outright failure (403, 500, dropped connection): starts immediately with simpler players and no box.
  for (const error of ["player model: 403", "motion clips: 500", "Failed to fetch"]) {
    const t = makeHarness();
    t.h.showLoading("Building today's five…", true);
    t.h.closeOverlay();
    t.advance(10000);
    assert.equal(t.h.getState().overlayName, "slow");

    t.getLastSheet().onTryAgain();
    assert.equal(t.counts().retryPlayersCalls, 1);
    t.playerStats.ready = true;
    t.playerStats.error = error;
    t.h.tickFrame(); // revealWait 1 -> 0
    t.h.tickFrame();
    assert.equal(t.h.getState().overlayHidden, true, `Try again failure (${error}) starts play with simpler players`);
    assert.equal(t.h.getState().paused, false);
    assert.equal(t.counts().retryPlayersCalls, 1, `no automatic retry after Try again failure (${error})`);
    t.advance(15000);
    assert.equal(t.h.getState().overlayHidden, true, `no delayed box after Try again failure (${error})`);
  }

  // 5. Box -> Menu -> other mode -> Try again: never draws behind Menu while hanging, so the first draw happens only once assets arrive (preventing a mid-play drawn->skinned swap).
  {
    const t = makeHarness();
    t.h.showLoading("Building today's five…", true);
    t.h.closeOverlay();
    t.advance(10000);
    assert.equal(t.h.getState().overlayName, "slow");
    assert.equal(t.h.getState().drawCalls, 0);

    // Back to Menu while still hanging: aimPreview sets previewDirty, but frame() must not draw while !playersReady().
    t.getLastSheet().onClose();
    assert.equal(t.counts().menuCalls, 1);
    assert.equal(t.h.getState().pendingCloseOverlay, false);
    t.h.tickFrame();
    t.h.tickFrame();
    assert.equal(t.h.getState().drawCalls, 0, "Menu while hanging never draws code-drawn players early");

    // Switch to Situation -> Taking a while -> Try again -> file arrives -> very first draw occurs now.
    t.app.game = { mode: "situation", situation: { id: "sb43" } };
    t.app.state = { snapId: "sit-1" };
    t.h.closeOverlay();
    t.advance(10000);
    assert.equal(t.h.getState().overlayName, "slow");
    t.getLastSheet().onTryAgain();
    assert.equal(t.h.getState().drawCalls, 0, "still zero draws before retried asset arrives");
    t.playerStats.ready = true;
    t.h.tickFrame(); // revealWait 1 -> 0
    t.h.tickFrame();
    assert.equal(t.h.getState().drawCalls, 1, "first draw happens only once modeled players are ready");
    assert.equal(t.h.getState().overlayHidden, true);
    assert.equal(t.h.getState().paused, false);
  }

  // 6. Menu during hang: if file arrives while user stays on Menu, Menu stays open (does not start behind Menu).
  {
    const t = makeHarness();
    t.h.showLoading("Building today's five…", true);
    t.h.closeOverlay();
    t.advance(10000);
    t.getLastSheet().onClose();
    assert.equal(t.h.getState().pendingCloseOverlay, false);
    t.playerStats.ready = true;
    t.h.tickFrame();
    assert.equal(t.h.getState().overlayHidden, false, "Menu stays open when file arrives while on Menu");
    assert.equal(t.app.game.snaps.length, 2, "grades preserved on Menu");
  }

  // Wiring check across scene -> world -> picture -> main.
  const worldSrc = fs.readFileSync(path.join(ROOT, "qb", "js", "gameday", "world.js"), "utf8");
  const picSrc = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "picture.js"), "utf8");
  assert.match(worldSrc, /retryPlayers:\s*\(\)\s*=>\s*scene\.retryPlayers\(\)/);
  assert.match(picSrc, /retryPlayers:\s*\(\)\s*=>\s*world\.retryPlayers\(\)/);
  assert.match(main, /picture\.retryPlayers\(\)/);
  assert.doesNotMatch(main, /\bplayersFailed\b/, "outright failures no longer route to Taking a while");
});

test("First Person yardage counter: appears at catch or QB takeoff, climbs smoothly without jumps, handles losses/TD/1st/2-pt, hides on no-yardage plays, and tracks replay scrubbing", async () => {
  const { yardageState, quantizeYards, roundResultYards, formatYards, yardsUnit, qbTookOff, NO_YARDAGE_KINDS } = await fp("yardage.js");

  // Formatting stays ASCII (+/-) for Barlow Condensed broadcast font subset and normalizes -0.
  assert.equal(formatYards(0), "0");
  assert.equal(formatYards(-0), "0");
  assert.equal(formatYards(12), "+12");
  assert.equal(formatYards(-7), "-7");
  assert.equal(yardsUnit(1), "YD");
  assert.equal(yardsUnit(-1), "YD");
  assert.equal(yardsUnit(0), "YDS");
  assert.equal(yardsUnit(14), "YDS");
  assert.equal(quantizeYards(4.46), Math.round(Math.round(4.46 * 10) / 10));
  assert.equal(quantizeYards(-0.04), 0);
  assert.equal(roundResultYards(-0.2), 0);

  const mkState = (over = {}) => {
    const qb = { id: "o_QB", side: "O", x: 26.65, y: 20, vx: 0, vy: 0, ...(over.qb || {}) };
    const wr = { id: "o_X", side: "O", x: 38, y: 31, vx: 0, vy: 0, ...(over.wr || {}) };
    const rb = { id: "o_RB", side: "O", x: 26.65, y: 21, vx: 0, vy: 0, ...(over.rb || {}) };
    const cb = { id: "d_CB1", side: "D", x: 38, y: 35, vx: 0, vy: 0, ...(over.cb || {}) };
    const byId = { [qb.id]: qb, [wr.id]: wr, [rb.id]: rb, [cb.id]: cb };
    return {
      phase: "live",
      t: 1.5,
      los: 25,
      togo: 10,
      ballX: 26.65,
      qb,
      ball: { state: "held", x: qb.x, y: qb.y, z: 1.5 },
      carrier: null,
      qbRunner: false,
      tucked: 0,
      scramble: null,
      optionKeep: false,
      catchKind: null,
      result: null,
      byId,
      byRole: { rb },
      ...over,
    };
  };

  // Hidden pre-snap, during plain dropback, while ball is in the air, during INT return, and on sitSnap / sideline.
  assert.equal(yardageState(mkState({ phase: "presnap" })), null, "hidden pre-snap");
  assert.equal(yardageState(mkState({ phase: "live" })), null, "hidden during pocket dropback");
  assert.equal(yardageState(mkState({ phase: "live", scramble: { t0: 1.1 }, qb: { y: 23 } })), null, "hidden when rolling behind LOS without tucking");
  assert.equal(yardageState(mkState({ phase: "air", ball: { state: "air", x: 35, y: 33, z: 2 } })), null, "hidden while pass is in flight");
  assert.equal(yardageState(mkState({ phase: "yac", catchKind: "int", carrier: "d_CB1" })), null, "hidden during interception return");
  assert.equal(yardageState(mkState({ phase: "yac", carrier: "o_X" }), { sitSnap: { kind: "spike" } }), null, "hidden during spike/kneel snap");
  assert.equal(yardageState(mkState({ phase: "dead", result: { kind: "complete", yards: 8 } }), { sideline: { kind: "opp" } }), null, "hidden on sideline view");

  // Every no-yardage outcome suppresses both the big number and the field mark.
  for (const kind of NO_YARDAGE_KINDS) {
    assert.equal(yardageState(mkState({ phase: "dead", result: { kind, yards: kind === "delay" ? -5 : 0 } })), null, `no yardage on ${kind}`);
  }
  assert.equal(yardageState(mkState({ phase: "dead", result: { kind: "complete", yards: 6, penalty: true } })), null, "no yardage on penalty flag");
  assert.equal(yardageState(mkState({ phase: "dead", result: { kind: "incomplete", yards: 0, spike: true } })), null, "no yardage on spike flag");

  // Live catch + YAC climbs with carrier spot, flips to 1ST DOWN crossing the sticks, and holds at end with field mark.
  const yac1 = yardageState(mkState({ phase: "yac", carrier: "o_X", wr: { x: 38, y: 31.2 } }));
  assert.equal(yac1.text, "+6");
  assert.equal(yac1.unit, "YDS");
  assert.equal(yac1.tag, "GAIN");
  assert.equal(yac1.tone, "gain");
  assert.equal(yac1.final, false);
  assert.equal(yac1.mark, null, "no turf gain mark clutter during live play");

  const yacFirst = yardageState(mkState({ phase: "yac", carrier: "o_X", wr: { x: 38, y: 36.4 } }));
  assert.equal(yacFirst.text, "+11");
  assert.equal(yacFirst.tag, "1ST DOWN");
  assert.equal(yacFirst.tone, "first");
  assert.equal(yacFirst.firstDown, true);

  const yacBack = yardageState(mkState({ phase: "yac", carrier: "o_X", wr: { x: 38, y: 23.0 } }));
  assert.equal(yacBack.text, "-2");
  assert.equal(yacBack.tag, "");
  assert.equal(yacBack.tone, "neutral");

  const yacLossFinal = yardageState(mkState({ phase: "dead", carrier: "o_X", wr: { x: 38, y: 23.0 }, result: { kind: "complete", catcher: "o_X", yards: -2 } }));
  assert.equal(yacLossFinal.text, "-2");
  assert.equal(yacLossFinal.tag, "LOSS");
  assert.equal(yacLossFinal.tone, "loss");

  const yacDead = yardageState(mkState({ phase: "dead", carrier: "o_X", wr: { x: 38, y: 36.4 }, result: { kind: "complete", catcher: "o_X", yards: 11.4 } }));
  assert.equal(yacDead.text, "+11");
  assert.equal(yacDead.tag, "1ST DOWN");
  assert.equal(yacDead.tone, "first");
  assert.equal(yacDead.final, true);
  assert.ok(yacDead.mark, "post-play dead ball draws the field gain mark");
  assert.equal(yacDead.mark.fromY, 25);
  assert.equal(yacDead.mark.toY, 36.4);

  // Touchdown & goal-to-go rules: goal-to-go short of goal line never says 1ST DOWN; crossing goal line says TOUCHDOWN.
  const goalShort = yardageState(mkState({ los: 94, togo: 6, phase: "dead", carrier: "o_X", wr: { y: 99 }, result: { kind: "complete", yards: 5 } }));
  assert.equal(goalShort.text, "+5");
  assert.equal(goalShort.tag, "GAIN", "goal-to-go does not falsely say 1ST DOWN");
  assert.equal(goalShort.firstDown, false);

  const tdPlay = yardageState(mkState({ los: 82, togo: 10, phase: "dead", carrier: "o_X", wr: { y: 100 }, result: { kind: "complete", yards: 18, td: true } }));
  assert.equal(tdPlay.text, "+18");
  assert.equal(tdPlay.tag, "TOUCHDOWN");
  assert.equal(tdPlay.tone, "td");
  assert.equal(tdPlay.td, true);
  assert.equal(tdPlay.mark.fromY, 82);
  assert.equal(tdPlay.mark.toY, 100);

  // 2-point tries say 2-PT GOOD / 2-PT NO GOOD (never TOUCHDOWN or 1ST DOWN).
  const twoGood = yardageState(mkState({ los: 98, togo: 2, phase: "dead", result: { kind: "complete", yards: 2, td: true } }), { isTwoPt: true, isSituation: true });
  assert.equal(twoGood.tag, "2-PT GOOD");
  assert.equal(twoGood.tone, "td");
  assert.equal(twoGood.td, false);
  const twoFail = yardageState(mkState({ los: 98, togo: 2, phase: "dead", result: { kind: "complete", yards: 1 } }), { isTwoPt: true, isSituation: true });
  assert.equal(twoFail.tag, "2-PT NO GOOD");
  assert.equal(twoFail.tone, "loss");

  // Sack shows minus yards + SACK and crimson turf mark from LOS back to sack spot.
  const sackDead = yardageState(mkState({ los: 35, phase: "dead", qb: { x: 25, y: 28 }, result: { kind: "sack", yards: -7.2 } }));
  assert.equal(sackDead.text, "-7");
  assert.equal(sackDead.unit, "YDS");
  assert.equal(sackDead.tag, "SACK");
  assert.equal(sackDead.tone, "loss");
  assert.equal(sackDead.mark.fromY, 35);
  assert.equal(sackDead.mark.toY, 27.8);

  // QB takeoff: triggers on tuck, qbRunner, or crossing LOS while scrambling.
  assert.equal(qbTookOff(mkState({ phase: "live", tucked: 1.3 })), true);
  assert.equal(qbTookOff(mkState({ phase: "live", qbRunner: true })), true);
  assert.equal(qbTookOff(mkState({ phase: "live", scramble: { t0: 1.0 }, qb: { y: 25.5 } })), true);
  const scramLive = yardageState(mkState({ phase: "live", tucked: 1.2, qb: { x: 30, y: 29.2 } }));
  assert.equal(scramLive.text, "+4");
  assert.equal(scramLive.final, false);

  // Live called run (runFilm): clamps overshoot and reaches 0 cleanly on a 0-yard run (run-film stops at los - 0.5).
  const runBack = yardageState(mkState({ los: 30, phase: "yac", carrier: "o_RB", qb: { y: 26 }, rb: { y: 25.0 }, result: { kind: "run", yards: 6 } }), { runFilm: {} });
  assert.equal(runBack.text, "-5");
  assert.equal(runBack.tag, "", "no GAIN or LOSS word while live runner is still behind LOS");
  assert.equal(runBack.tone, "neutral", "plain color while live runner is still behind LOS");

  const runCross = yardageState(mkState({ los: 30, phase: "yac", carrier: "o_RB", qb: { y: 26 }, rb: { y: 31.2 }, result: { kind: "run", yards: 6 } }), { runFilm: {} });
  assert.equal(runCross.text, "+1");
  assert.equal(runCross.tag, "GAIN", "GAIN tag appears once runner crosses LOS");
  assert.equal(runCross.tone, "gain");

  const runZero = yardageState(mkState({ los: 30, phase: "yac", carrier: "o_RB", qb: { y: 26 }, rb: { y: 29.5 }, result: { kind: "run", yards: 0 } }), { runFilm: {} });
  assert.equal(runZero.text, "0");
  assert.equal(runZero.tag, "");
  assert.equal(runZero.tone, "neutral");

  const runZeroFinal = yardageState(mkState({ los: 30, phase: "dead", carrier: "o_RB", qb: { y: 26 }, rb: { y: 30 }, result: { kind: "run", yards: 0 } }));
  assert.equal(runZeroFinal.text, "0");
  assert.equal(runZeroFinal.tag, "NO GAIN");
  assert.equal(runZeroFinal.tone, "neutral");

  const runLossFinal = yardageState(mkState({ los: 30, phase: "dead", carrier: "o_RB", qb: { y: 26 }, rb: { y: 27 }, result: { kind: "run", yards: -3 } }));
  assert.equal(runLossFinal.text, "-3");
  assert.equal(runLossFinal.tag, "LOSS");
  assert.equal(runLossFinal.tone, "loss");

  const runOvershoot = yardageState(mkState({ los: 30, phase: "yac", carrier: "o_RB", qb: { y: 26 }, rb: { y: 36.8 }, result: { kind: "run", yards: 6 } }), { runFilm: {} });
  assert.equal(runOvershoot.text, "+6", "clamps RB braking overshoot to exact run result");

  // Replay slider scrubbing: moves BOTH number and turf mark with tape.step, and ignores intermediate handoff dead frame.
  const catchReplayBase = mkState({ los: 25, togo: 10, phase: "dead", carrier: "o_X", wr: { x: 36, y: 29 }, result: { kind: "complete", catcher: "o_X", yards: 12.2 } });
  assert.equal(yardageState(catchReplayBase, { view: { ...catchReplayBase, phase: "live" }, replay: true, tape: { step: 5, t: 0.4, phase: "live" }, frameCount: 60 }), null, "replay hidden before catch");
  assert.equal(yardageState(catchReplayBase, { view: { ...catchReplayBase, phase: "air" }, replay: true, tape: { step: 20, t: 1.2, phase: "air" }, frameCount: 60 }), null, "replay hidden in air");
  const rMid1 = yardageState(catchReplayBase, { view: { ...catchReplayBase, phase: "yac" }, replay: true, tape: { step: 35, t: 2.0, phase: "yac" }, frameCount: 60 });
  assert.equal(rMid1.text, "+4");
  assert.equal(rMid1.mark.fromY, 25);
  assert.equal(rMid1.mark.toY, 29);
  catchReplayBase.byId.o_X.y = 35.2;
  const rMid2 = yardageState(catchReplayBase, { view: { ...catchReplayBase, phase: "yac" }, replay: true, tape: { step: 48, t: 2.6, phase: "yac" }, frameCount: 60 });
  assert.equal(rMid2.text, "+10");
  assert.equal(rMid2.tag, "1ST DOWN");
  assert.equal(rMid2.mark.toY, 35.2);
  const rEnd = yardageState(catchReplayBase, { view: { ...catchReplayBase, phase: "dead" }, replay: true, tape: { step: 59, t: 3.1, phase: "dead" }, frameCount: 60 });
  assert.equal(rEnd.text, "+12");
  assert.equal(rEnd.final, true);
  assert.equal(rEnd.mark.toY, 37.2);

  // Intermediate handoff dead frame in called-run replay must NOT prematurely jump to final yards.
  const runReplayBase = mkState({ los: 25, togo: 10, phase: "dead", carrier: "o_RB", handoffT: 0.45, qb: { y: 21 }, rb: { y: 23 }, result: { kind: "run", yards: 9 } });
  const rHandoff = yardageState(runReplayBase, { view: { ...runReplayBase, phase: "dead" }, replay: true, tape: { step: 27, t: 0.45, phase: "dead" }, frameCount: 120 });
  assert.equal(rHandoff.final, false, "intermediate handoff frame stays live");
  assert.equal(rHandoff.text, "-2", "shows RB real spot at handoff instead of jumping to +9");

  // Situations first-down parity with series.js Math.round(r.yards) >= togo.
  const sitFirst = yardageState(mkState({ los: 40, togo: 10, phase: "dead", result: { kind: "complete", yards: 9.6 } }), { isSituation: true });
  assert.equal(sitFirst.text, "+10");
  assert.equal(sitFirst.firstDown, true, "Situations counts Math.round(9.6) === 10 as 1st down");
  const dailyNotFirst = yardageState(mkState({ los: 40, togo: 10, phase: "dead", result: { kind: "complete", yards: 9.6 } }), { isSituation: false });
  assert.equal(dailyNotFirst.firstDown, false, "Daily matches engine r.yards >= togo");
});

test("First Person yardage end-to-end against real engine snaps: zero jump into dead ball, exact bar parity, skyGoal tracks carrier, and HTML/CSS/reduced-motion wired", async () => {
  const [{ KNOBS }, { createSnap, step, command, DT }, { createRunFilm }, { yardageState }, viewMod] = await Promise.all([
    sim("knobs.js"),
    sim("engine.js"),
    sim("run-film.js"),
    fp("yardage.js"),
    fp("view.js"),
  ]);

  let sawCatchYac = false;
  let sawSack = false;
  let sawIncomplete = false;
  let sawScramble = false;
  let sawRun = false;

  const mkSnap = (seed, over = {}) =>
    createSnap({
      seed,
      knobs: KNOBS,
      los: 25,
      ballX: 26.65,
      dir: 1,
      down: 1,
      togo: 10,
      formation: "gunDoubles",
      concept: "curlFlat",
      kill: "smash",
      coverage: "cover3",
      auto: true,
      protectionCalls: true,
      scramble: true,
      ...over,
    });

  for (let seed = 1; seed <= 40 && !(sawCatchYac && sawSack && sawIncomplete && sawScramble && sawRun); seed++) {
    // 1. Throw to read 1 on passing plays to exercise catches + YAC and incompletions.
    if (!sawCatchYac || !sawIncomplete) {
      const s = mkSnap(seed, { concept: seed % 2 ? "curlFlat" : "mesh", coverage: seed % 3 ? "cover3" : "cover2" });
      command(s, { type: "snap" });
      let threw = false;
      let lastLiveYards = null;
      let yacSteps = 0;
      for (let i = 0; i < 60 * 14 && s.phase !== "dead"; i++) {
        step(s, DT);
        if (!threw && s.phase === "live" && s.t >= (s.drop.setTime || 0.9) + 0.35 && s.reads && s.reads[0]) {
          command(s, { type: "throw", id: s.reads[0].id, lob: false });
          threw = true;
        }
        const yd = yardageState(s);
        if (s.phase === "yac" && s.catchKind !== "int") {
          assert.ok(yd, "yardage appears immediately during YAC");
          if (lastLiveYards !== null) assert.ok(Math.abs(yd.yards - lastLiveYards) <= 1, `live YAC step never jumps (${lastLiveYards} -> ${yd.yards})`);
          lastLiveYards = yd.yards;
          yacSteps++;
        }
      }
      if (s.result && s.result.kind === "complete") {
        const finalYd = yardageState(s);
        assert.ok(finalYd && finalYd.final, "final yardage holds when complete play ends");
        assert.equal(finalYd.yards, Math.round(s.result.yards), "final yardage equals post-play bar Math.round(r.yards)");
        if (yacSteps >= 10 && lastLiveYards !== null) {
          assert.ok(Math.abs(finalYd.yards - lastLiveYards) <= 1, `final yardage does not jump from last live YAC tick (${lastLiveYards} -> ${finalYd.yards})`);
          sawCatchYac = true;
        }
      } else if (s.result && (s.result.kind === "incomplete" || s.result.kind === "int")) {
        assert.equal(yardageState(s), null, "incomplete/INT shows no yardage");
        sawIncomplete = true;
      }
    }

    // 2. Hold the ball in pocket to exercise sack loss.
    if (!sawSack) {
      const s = mkSnap(seed + 100);
      command(s, { type: "snap" });
      for (let i = 0; i < 60 * 11 && s.phase !== "dead"; i++) {
        step(s, DT);
        if (s.phase !== "dead") assert.equal(yardageState(s), null, "no yardage shown while simply holding ball in pocket");
      }
      if (s.result && s.result.kind === "sack") {
        const finalYd = yardageState(s);
        assert.ok(finalYd && finalYd.final && finalYd.tag === "SACK" && finalYd.tone === "loss", "sack shows loss + SACK");
        assert.equal(finalYd.yards, Math.round(s.result.yards), "sack yardage equals post-play bar");
        assert.ok(finalYd.yards <= 0, "sack yardage is non-positive");
        sawSack = true;
      }
    }

    // 3. Tuck and scramble downfield to exercise QB takeoff.
    if (!sawScramble) {
      const s = mkSnap(seed + 200);
      command(s, { type: "snap" });
      let tucked = false;
      let sawLiveScramble = false;
      let lastLive = null;
      for (let i = 0; i < 60 * 12 && s.phase !== "dead"; i++) {
        step(s, DT);
        if (!tucked && s.phase === "live" && s.t >= (s.drop.setTime || 0.8) + 0.15) {
          command(s, { type: "run" });
          command(s, { type: "move", x: 0.35, y: 1 });
          tucked = true;
        }
        const yd = yardageState(s);
        if (s.phase === "live" && s.tucked) {
          assert.ok(yd, "yardage appears as soon as QB tucks to run");
          sawLiveScramble = true;
          lastLive = yd.yards;
        }
      }
      if (sawLiveScramble && s.result && s.result.kind === "scramble") {
        const finalYd = yardageState(s);
        assert.ok(finalYd && finalYd.final, "scramble holds final gain when play ends");
        assert.equal(finalYd.yards, Math.round(s.result.yards), "scramble final yardage equals bar");
        assert.ok(Math.abs(finalYd.yards - lastLive) <= 1, "scramble does not jump at whistle");
        sawScramble = true;
      }
    }

    // 4. Called run through createRunFilm: climbs smoothly to final run result with zero jump.
    if (!sawRun) {
      const s = mkSnap(seed + 300, { formation: "iPro", concept: "zoneRun", runType: "insideZone" });
      command(s, { type: "snap" });
      for (let i = 0; i < 60 * 4 && s.phase !== "dead"; i++) step(s, DT);
      if (s.result && s.result.kind === "run" && s.run) {
        const film = createRunFilm(s);
        let lastLive = null;
        for (let i = 0; i < 60 * 10 && !film.done; i++) {
          film.step(DT);
          const yd = yardageState(s, { runFilm: film });
          assert.ok(yd, "yardage visible during runFilm");
          if (yd.yards <= 0) {
            assert.equal(yd.tone, "neutral", "live runner behind/at LOS uses plain neutral color");
            assert.equal(yd.tag, "", "live runner behind/at LOS shows no GAIN or LOSS word");
          }
          if (lastLive !== null) assert.ok(Math.abs(yd.yards - lastLive) <= 1, `runFilm yardage climbs without jumps (${lastLive} -> ${yd.yards})`);
          lastLive = yd.yards;
        }
        s.phase = "dead";
        const finalYd = yardageState(s);
        assert.ok(finalYd && finalYd.final, "run holds final gain at whistle");
        assert.equal(finalYd.yards, Math.round(s.result.yards), "run final yardage equals post-play bar");
        if (lastLive !== null) assert.ok(Math.abs(finalYd.yards - lastLive) <= 1, `run end does not jump (${lastLive} -> ${finalYd.yards})`);
        sawRun = true;
      }
    }
  }
  assert.ok(sawCatchYac, "exercised real catch + YAC snap");
  assert.ok(sawSack, "exercised real sack snap");
  assert.ok(sawIncomplete, "exercised real incomplete/INT snap");
  assert.ok(sawScramble, "exercised real QB scramble snap");
  assert.ok(sawRun, "exercised real called run snap through runFilm");

  // Sky camera tracks carrier past los + 30 on big gains (never stalls at frozen ball.y).
  const v = viewMod.createView();
  v.mode = "sky";
  v.snapped = true;
  const bigPlay = {
    phase: "yac",
    los: 25,
    ballX: 26.65,
    carrier: "o_X",
    qb: { id: "o_QB", x: 26.65, y: 20 },
    ball: { x: 26.65, y: 26, z: 1.5, state: "carried" },
    byId: { o_X: { id: "o_X", x: 30, y: 78 } },
    result: null,
  };
  viewMod.updateView(v, bigPlay, { aspect: 16 / 10, deadFor: 0, calm: false }, 0);
  const farCamY = v.y;
  bigPlay.byId.o_X.y = 35;
  v.snapped = true;
  viewMod.updateView(v, bigPlay, { aspect: 16 / 10, deadFor: 0, calm: false }, 0);
  assert.ok(farCamY > v.y + 10, `skyGoal advances with deep carrier (${farCamY.toFixed(1)} > ${v.y.toFixed(1)} + 10)`);

  // Verify HTML, CSS (including reduced-motion & all viewport breakpoints) and main.js wiring.
  const html = fs.readFileSync(path.join(ROOT, "qb", "fp", "index.html"), "utf8");
  const fpCss = fs.readFileSync(path.join(ROOT, "qb", "fp", "fp.css"), "utf8");
  const mainSrc = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "main.js"), "utf8");
  assert.match(html, /class="fp-yardage"[^>]*data-yardage/, "index.html renders the First Person yardage element");
  assert.match(html, /\.\/js\/yardage\.js/, "index.html preloads yardage.js");
  assert.match(fpCss, /\.fp-yardage\s*\{[\s\S]*Barlow Condensed/, "yardage HUD uses Broadcast Barlow Condensed typography");
  assert.match(fpCss, /\.fp-yardage\[data-tone="gain"\]\s+\.fp-yd-tag\s*\{\s*background:\s*#146394;\s*color:\s*#ffffff;\s*\}/, "GAIN tag uses dedicated non-red broadcast blue across all teams including KC");
  assert.match(fpCss, /@media \(max-height: 520px\)[\s\S]*\.fp-yardage\s*\{[\s\S]*flex-direction:\s*row/, "landscape phone collapses yardage to a single low row");
  assert.match(fpCss, /@media \(prefers-reduced-motion: reduce\)[\s\S]*\.fp-yardage[\s\S]*animation:\s*none/, "reduced motion disables yardage animations");
  assert.match(mainSrc, /import \{ yardageState \} from "\.\/yardage\.js";/, "main.js imports yardageState");
  assert.match(mainSrc, /function holdReplayEnd\(/, "main.js holds All-22 replay on final spot for yardage-bearing plays");
  assert.match(mainSrc, /gainMark:\s*yd\s*\?\s*yd\.mark\s*:\s*null/, "main.js passes field gainMark to draw()");
  assert.match(resultSrc("result.js"), /addEventListener\("input", \(ev\) => onSeek\([\s\S]*onSeek: \(t\) => \{[^}]*host\.scrubbed\(\);/);
  assert.match(mainSrc, /scrubbed: \(\) => \{[^}]*syncYardage\(/, "replay slider moves yardage synchronously on input");
});

test("first-person incompletion tail runs live and replay for ~1s across every incompletion kind without jumps, turf clipping, or result/QB1 changes", async () => {
  const [
    tailMod,
    viewMod,
    { DT, command },
    { createGame, buildScenario, startSnap },
    { CENTER_X },
    { createRng },
    { KNOBS },
    { createSnapFlow },
    { createGameEvents, EV },
    { createTendencies },
  ] = await Promise.all([
    fp("incompletion-tail.js"),
    fp("view.js"),
    sim("engine.js"),
    sim("game.js"),
    sim("field.js"),
    sim("rng.js"),
    sim("knobs.js"),
    load("js/app/snap-flow.js"),
    load("js/app/game-events.js"),
    load("js/app/tendencies.js"),
  ]);

  const { INCOMPLETION_TAIL_SEC, BALL_TURF_Z, createIncompleteTail, sampleTailBall } = tailMod;
  assert.ok(INCOMPLETION_TAIL_SEC >= 0.8 && INCOMPLETION_TAIL_SEC <= 1.5, `single tail constant is about a second (${INCOMPLETION_TAIL_SEC}s)`);
  const expectedSteps = Math.round(INCOMPLETION_TAIL_SEC / DT);
  const expectedDur = expectedSteps * DT;

  // Non-incompletion results return null and never attach incompleteTail.
  for (const kind of ["complete", "int", "sack", "scramble", "run", "delay"]) {
    const dummy = { result: { kind }, offense: [], defense: [], ball: { x: 26, y: 30, z: 1.5, state: "dead" }, t: 2 };
    assert.equal(createIncompleteTail(dummy), null, `${kind} gets no incompletion tail`);
    assert.equal(dummy.incompleteTail, undefined, `${kind} has no incompleteTail metadata`);
  }

  // Run one deterministic snap through createSnapFlow with or without createPostFilm.
  function runThroughFlow(seed, { withTail, action, throwAfter = 1.0, skipMidTail = false }) {
    const game = createGame("daily", KNOBS, { dateKey: "2026-12-10", playbook: "reid", asyncAnalyze: true, prebuilt: { scenarios: [], weather: null }, snapOptions: OPTIONS });
    const scenario = buildScenario(createRng(seed), { down: 1, togo: 10, los: 30, ballX: CENTER_X }, KNOBS, { book: "reid" });
    const app = {
      game,
      scenario,
      state: startSnap(game, scenario),
      frames: [],
      recorded: false,
      lastPhase: "presnap",
      runFilm: null,
      afterFilm: null,
      replay: null,
      loopReplay: null,
      lastEntry: null,
      huddle: false,
      flow: null,
      keying: false,
      mem: null,
    };
    let clockMs = 0;
    const clock = { now: () => clockMs, later: () => 0, cancel: () => {} };
    const events = createGameEvents();
    let whistleAtFrame = null;
    let resultAtFrame = null;
    events.on(EV.WHISTLE, () => { whistleAtFrame = app.frames.length; });
    events.on(EV.RESULT, () => { resultAtFrame = app.frames.length; });

    let filmEndedCount = 0;
    let deferCalledAfterTail = false;
    const flow = createSnapFlow({
      app,
      events,
      oracle: null,
      prefs: {},
      savePrefs: () => {},
      tendencies: createTendencies(null),
      dateKey: "2026-12-23",
      clock,
      ui: {
        refresh: () => {},
        closeMenu: () => {},
        loading: () => {},
        loaded: () => {},
        gameReady: () => {},
        summary: () => {},
        snapStarting: () => {},
        snapStarted: () => {},
        bark: () => {},
        banner: () => {},
        shake: () => {},
        cheer: () => {},
        lowerThird: () => {},
        dots: () => {},
        replayStarted: () => {},
        tape: () => {},
        createPostFilm: withTail ? (s, meta) => createIncompleteTail(s, meta) : undefined,
        onFilmEnd: withTail ? (s) => { if (s && s.incompleteTail) filmEndedCount += 1; } : undefined,
        deferSettle: (s) => {
          if (s && s.incompleteTail) {
            deferCalledAfterTail = true;
            return false;
          }
          return false;
        },
        radio: { call: () => {}, relay: () => {}, said: () => {}, cut: () => {}, hide: () => {} },
      },
    });

    const s = app.state;
    command(s, { type: "set" });
    for (let i = 0; i < 60 && s.phase === "presnap"; i++) {
      command(s, { type: "hut" });
      clockMs += DT * 1000;
      flow.tick(DT, clockMs);
    }

    let acted = false;
    let missFrameCount = null;
    let sawLiveTail = false;
    let entryDuringTail = null;
    let tailTicks = 0;
    const when = typeof throwAfter === "function" ? throwAfter(s) : throwAfter;
    for (let i = 0; i < 60 * 14; i++) {
      if (!acted && s.phase === "live" && s.t >= when) {
        acted = true;
        if (action.type === "throwAway") {
          command(s, { type: "throwAway" });
        } else {
          const rec = s.receivers.find((p) => p.readNum === action.readNum) || s.receivers[action.recIdx % s.receivers.length];
          if (rec) {
            command(s, { type: "look", x: rec.x, y: rec.y });
            command(s, { type: "throw", id: rec.id, throwType: action.throwType || "bullet" });
          }
        }
      }
      clockMs += DT * 1000;
      flow.tick(DT, clockMs);
      if (s.phase === "dead" && missFrameCount === null) {
        missFrameCount = app.frames.length;
      }
      if (app.runFilm && s.incompleteTail && s.incompleteTail.active) {
        sawLiveTail = true;
        tailTicks += 1;
        if (app.lastEntry) entryDuringTail = app.lastEntry;
        if (skipMidTail && tailTicks === 20) {
          assert.equal(flow.skipFilm(), true, "skipFilm skips active incompletion tail");
          break;
        }
      }
      if (app.lastEntry && !app.runFilm) break;
    }
    return { app, flow, s, game, missFrameCount, sawLiveTail, entryDuringTail, whistleAtFrame, resultAtFrame, filmEndedCount, deferCalledAfterTail };
  }

  // Gather real incompletions spanning every kind (drop, PBU/contested, overthrow/off-target/OOB/uncatchable, throwaway, batted/tipped).
  const cases = [];
  const counts = { dropped: 0, pbu: 0, overthrow: 0, throwaway: 0, batted: 0 };
  const bucketOf = (why) => {
    if (why === "dropped") return "dropped";
    if (why === "broken up" || why === "contested") return "pbu";
    if (why === "thrown away") return "throwaway";
    if (why === "batted at the line" || why === "tipped") return "batted";
    if (why === "overthrown" || why === "off target" || why === "uncatchable" || why === "out of bounds") return "overthrow";
    return null;
  };

  // Probe throwaways first (skipping called run plays).
  for (let k = 0; k < 20 && counts.throwaway < 6; k++) {
    const cfg = { action: { type: "throwAway" }, throwAfter: 0.9 + (k % 3) * 0.35 };
    const r = runThroughFlow(9100 + k, { withTail: true, ...cfg });
    if (r.s.result && r.s.result.kind === "incomplete" && r.s.result.why === "thrown away") {
      counts.throwaway += 1;
      cases.push({ seed: 9100 + k, cfg, r, bucket: "throwaway" });
    }
  }

  // Probe throws across many seeds, timings, and throw types to collect plenty of each kind.
  const throwTypes = ["bullet", "touch", "lob"];
  for (let seed = 2000; seed < 2450; seed++) {
    const done = counts.dropped >= 4 && counts.pbu >= 6 && counts.overthrow >= 6 && counts.batted >= 3;
    if (done) break;
    const cfg = {
      action: { type: "throw", readNum: (seed % 3) + 1, recIdx: seed % 5, throwType: throwTypes[seed % 3] },
      throwAfter: (st) => (seed % 5 === 0 ? 0.55 : (st.drop.setTime || 0.9) + (seed % 3) * 0.25),
    };
    const r = runThroughFlow(seed, { withTail: true, ...cfg });
    if (!r.s.result || r.s.result.kind !== "incomplete") continue;
    const b = bucketOf(r.s.result.why);
    if (!b || counts[b] >= 8) continue;
    counts[b] += 1;
    cases.push({ seed, cfg, r, bucket: b });
  }

  assert.ok(counts.dropped >= 3, `covered multiple drops (got ${counts.dropped})`);
  assert.ok(counts.pbu >= 5, `covered multiple broken up / contested passes (got ${counts.pbu})`);
  assert.ok(counts.overthrow >= 5, `covered multiple overthrows / off-target / OOB passes (got ${counts.overthrow})`);
  assert.ok(counts.throwaway >= 5, `covered multiple throwaways (got ${counts.throwaway})`);
  assert.ok(counts.batted >= 2, `covered batted / tipped passes (got ${counts.batted})`);

  const FRAME_SLOTS = 7;
  let checkedSkip = 0;

  for (const { seed, cfg, r, bucket } of cases) {
    const { app, flow, s } = r;
    const tail = s.incompleteTail;
    assert.ok(tail, `seed ${seed} (${bucket}): incompleteTail metadata present`);
    assert.equal(tail.active, false, `seed ${seed}: tail ended cleanly`);
    assert.ok(Math.abs(tail.duration - expectedDur) < 1e-9, `seed ${seed}: tail duration matches INCOMPLETION_TAIL_SEC`);
    assert.equal(r.sawLiveTail, true, `seed ${seed}: live tail ran before settling`);
    assert.equal(r.entryDuringTail, null, `seed ${seed}: result card did not settle during live tail`);
    assert.equal(r.filmEndedCount, 1, `seed ${seed}: onFilmEnd fired once`);
    assert.equal(r.deferCalledAfterTail, true, `seed ${seed}: deferSettle did not double-wait after tail`);

    const missIdx = r.missFrameCount - 1;
    const tailFrames = app.frames.length - r.missFrameCount;
    assert.equal(tailFrames, expectedSteps, `seed ${seed} (${bucket}): recorded exact ${expectedSteps} tail frames`);
    assert.equal(r.whistleAtFrame, app.frames.length, `seed ${seed}: whistle fired at end of tail`);
    assert.equal(r.resultAtFrame, app.frames.length, `seed ${seed}: result fired at end of tail`);

    // 1. Ball carries on, lands/bounces, and NEVER goes through the turf (at 60 Hz frames AND 240 Hz sub-steps).
    const players = [...s.offense, ...s.defense];
    const ballOff = players.length * FRAME_SLOTS;
    const missBallX = app.frames[missIdx][ballOff];
    const missBallY = app.frames[missIdx][ballOff + 1];
    const missBallZ = app.frames[missIdx][ballOff + 2];
    let minBallZ = Infinity;
    let maxBallMove = 0;
    let hitTurf = false;
    for (let k = missIdx; k < app.frames.length; k++) {
      const f = app.frames[k];
      const bx = f[ballOff];
      const by = f[ballOff + 1];
      const bz = f[ballOff + 2];
      assert.ok(Number.isFinite(bx) && Number.isFinite(by) && Number.isFinite(bz), `seed ${seed}: finite ball coords`);
      assert.ok(bz >= Math.fround(BALL_TURF_Z) - 1e-7, `seed ${seed} (${bucket}): ball z=${bz} never goes through turf`);
      if (bz < minBallZ) minBallZ = bz;
      if (bz <= BALL_TURF_Z + 0.03) hitTurf = true;
      const move = Math.hypot(bx - missBallX, by - missBallY);
      if (move > maxBallMove) maxBallMove = move;
    }
    for (let sub = 0; sub <= expectedSteps * 4; sub++) {
      const t = (sub / 4) * DT;
      const sb = sampleTailBall(tail, t);
      assert.ok(sb.z >= BALL_TURF_Z - 1e-9, `seed ${seed}: sub-step z=${sb.z} >= ${BALL_TURF_Z}`);
      // A hard bounce can touch down between two 60 Hz frames.
      if (sb.z <= BALL_TURF_Z + 0.03) hitTurf = true;
    }
    if (missBallZ < 3.5) {
      assert.equal(hitTurf, true, `seed ${seed} (${bucket}): ball reached turf during tail (minZ=${minBallZ.toFixed(3)})`);
    }
    assert.ok(maxBallMove > 0.05 || missBallZ - minBallZ > 0.3, `seed ${seed} (${bucket}): ball kept moving during tail`);

    // 2. Players keep moving and decelerate smoothly, with ZERO position jumps across any frame.
    let movers = 0;
    let decelerators = 0;
    const startFrame = app.frames[missIdx];
    const endFrame = app.frames[app.frames.length - 1];
    for (let pi = 0; pi < players.length; pi++) {
      const off = pi * FRAME_SLOTS;
      const sx = startFrame[off];
      const sy = startFrame[off + 1];
      const svx = startFrame[off + 3];
      const svy = startFrame[off + 4];
      const startSp = Math.hypot(svx, svy);
      const ex = endFrame[off];
      const ey = endFrame[off + 1];
      const endSp = Math.hypot(endFrame[off + 3], endFrame[off + 4]);
      const disp = Math.hypot(ex - sx, ey - sy);
      if (startSp > 2.0 && startFrame[off + 5] === 0) {
        if (disp > 0.25) movers += 1;
        if (endSp < startSp * 0.75) decelerators += 1;
      }
      // Check step-to-step continuity from the frame BEFORE miss through the very last tail frame.
      const firstCheck = Math.max(1, missIdx);
      for (let k = firstCheck; k < app.frames.length; k++) {
        const prev = app.frames[k - 1];
        const cur = app.frames[k];
        const stepDist = Math.hypot(cur[off] - prev[off], cur[off + 1] - prev[off + 1]);
        assert.ok(stepDist <= 0.26, `seed ${seed} (${bucket}) player ${pi} frame ${k}: smooth motion without jump (step=${stepDist.toFixed(3)} yd)`);
      }
    }
    assert.ok(movers >= 3, `seed ${seed} (${bucket}): players kept moving after incompletion (${movers} movers)`);
    assert.ok(decelerators >= 3, `seed ${seed} (${bucket}): moving players eased up (${decelerators} decelerators)`);

    // 3. Replay scrubber covers the extra second and scrubbing back/forth reproduces identical motion.
    assert.equal(flow.startLoopReplay({ speed: 1 }), true, `seed ${seed}: All-22 loop replay starts`);
    const lp = app.loopReplay;
    const expectedTotalDur = app.frames.length * DT;
    assert.ok(Math.abs(lp.duration - expectedTotalDur) < 1e-9, `seed ${seed}: replay duration includes extra tail`);
    assert.ok(lp.duration >= r.missFrameCount * DT + expectedDur - 1e-6, `seed ${seed}: scrubber covers extra second`);

    const probeTimes = [
      (missIdx + 1) * DT,
      (missIdx + 20) * DT,
      (missIdx + expectedSteps - 1) * DT,
    ];
    const snapAt = (sec) => {
      flow.setLoopTime(sec);
      const tape = flow.loopTape;
      const ds = viewMod.replayViewState(s, tape);
      const frameSince = Math.max(0, (tape.step + 1) * DT - tail.missTapeT);
      const sb = sampleTailBall(tail, frameSince);
      const interp = sampleTailBall(tail, Math.max(0, ds.t - tail.missTapeT));
      return {
        bx: s.ball.x,
        by: s.ball.y,
        bz: s.ball.z,
        sbx: sb.x,
        sby: sb.y,
        sbz: sb.z,
        iz: interp.z,
        px: players.map((p) => p.x),
        py: players.map((p) => p.y),
      };
    };
    const pass1 = probeTimes.map(snapAt);
    flow.setLoopTime(0);
    const pass2 = [...probeTimes].reverse().map(snapAt).reverse();
    for (let pi = 0; pi < probeTimes.length; pi++) {
      assert.deepEqual(pass2[pi], pass1[pi], `seed ${seed}: scrubbing backward & forward reproduces exact motion at t=${probeTimes[pi].toFixed(3)}`);
      assert.ok(Math.abs(pass1[pi].bx - pass1[pi].sbx) < 1e-4 && Math.abs(pass1[pi].by - pass1[pi].sby) < 1e-4 && Math.abs(pass1[pi].bz - pass1[pi].sbz) < 1e-4, `seed ${seed}: replay ball matches sampleTailBall`);
      assert.ok(pass1[pi].iz >= BALL_TURF_Z - 1e-9, `seed ${seed}: sub-frame interpolated replay ball stays on/above turf`);
    }

    // 4. Parity against baseline (281995a2 / QB1 without createPostFilm): identical result, grade, stats, and snapMeta!
    const base = runThroughFlow(seed, { withTail: false, ...cfg });
    assert.deepEqual(app.lastEntry.result, base.app.lastEntry.result, `seed ${seed} (${bucket}): result identical to baseline`);
    assert.deepEqual(app.lastEntry.grade, base.app.lastEntry.grade, `seed ${seed} (${bucket}): grade identical to baseline`);
    assert.deepEqual(app.lastEntry.snapMeta, base.app.lastEntry.snapMeta, `seed ${seed} (${bucket}): snapMeta/clock time identical to baseline`);
    assert.equal(app.lastEntry.firstDown, base.app.lastEntry.firstDown, `seed ${seed} (${bucket}): firstDown identical to baseline`);
    assert.deepEqual(r.game.stats, base.game.stats, `seed ${seed} (${bucket}): stats identical to baseline`);

    // 5. Skip-ahead mid-tail settles immediately and still records the exact same full tail for replay.
    if (checkedSkip < 5) {
      checkedSkip += 1;
      const skipped = runThroughFlow(seed, { withTail: true, ...cfg, skipMidTail: true });
      assert.equal(skipped.app.runFilm, null, `seed ${seed}: skipFilm clears runFilm`);
      assert.equal(skipped.s.incompleteTail.active, false, `seed ${seed}: skipFilm marks tail inactive`);
      assert.ok(skipped.app.lastEntry, `seed ${seed}: skipFilm settles result immediately`);
      assert.equal(skipped.filmEndedCount, 1, `seed ${seed}: skipFilm calls onFilmEnd once`);
      assert.equal(skipped.app.frames.length, app.frames.length, `seed ${seed}: skipFilm preserves full tail frames for replay`);
      assert.deepEqual(Array.from(skipped.app.frames[skipped.app.frames.length - 1]), Array.from(app.frames[app.frames.length - 1]), `seed ${seed}: skipped final frame matches full tail`);
      assert.deepEqual(skipped.app.lastEntry.grade, base.app.lastEntry.grade, `seed ${seed}: skipped grade identical to baseline`);
    }
  }

  // 6. QB1 isolation & First Person wiring checks.
  const qb1Main = fs.readFileSync(path.join(ROOT, "qb", "js", "main.js"), "utf8");
  const fpMain = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "main.js"), "utf8");
  const fpHtml = fs.readFileSync(path.join(ROOT, "qb", "fp", "index.html"), "utf8");
  assert.ok(!qb1Main.includes("createPostFilm") && !qb1Main.includes("incompleteTail") && !qb1Main.includes("incompletion-tail"), "QB1 does not wire the First Person incompletion tail");
  assert.match(fpMain, /createPostFilm\(s, meta\)/, "First Person wires createPostFilm");
  assert.match(fpMain, /onFilmEnd\(s\)/, "First Person transitions to All-22 when incompletion tail ends");
  assert.match(fpHtml, /\.\/js\/incompletion-tail\.js/, "First Person preloads incompletion-tail.js");
});

test("Situations quick RPO handoff plays run-film immediately even while grade analysis is pending, never spoiling final gain before the run", async () => {
  const [
    { yardageState },
    { DT, command },
    { createGame, buildScenario, startSnap },
    { CENTER_X },
    { createRng },
    { KNOBS },
    { createSnapFlow },
    { createGameEvents },
    { createTendencies },
  ] = await Promise.all([
    fp("yardage.js"),
    sim("engine.js"),
    sim("game.js"),
    sim("field.js"),
    sim("rng.js"),
    sim("knobs.js"),
    load("js/app/snap-flow.js"),
    load("js/app/game-events.js"),
    load("js/app/tendencies.js"),
  ]);

  // Build a real RPO scenario that gains positive yards on a quick give.
  const game = createGame("daily", KNOBS, { dateKey: "2026-12-10", playbook: "reid", asyncAnalyze: true, prebuilt: { scenarios: [], weather: null }, snapOptions: OPTIONS });
  game.mode = "situation";
  let chosen = null;
  for (let seed = 3000; seed < 3120; seed++) {
    const sc = buildScenario(createRng(seed), { down: 1, togo: 10, los: 35, ballX: CENTER_X }, KNOBS, { book: "reid", concept: "rpoSlant" });
    const probe = startSnap(game, sc);
    if (!probe.drop || !probe.drop.rpo) continue;
    chosen = { seed, sc };
    break;
  }
  assert.ok(chosen, "found an RPO scenario");

  // Hold analysisPromise back (simulating a quick snap/handoff before grade analysis finishes).
  let resolveAnalysis;
  chosen.sc.analysis = null;
  chosen.sc.analysisPromise = new Promise((resolve) => { resolveAnalysis = resolve; });

  const s = startSnap(game, chosen.sc);
  const app = {
    game,
    scenario: chosen.sc,
    state: s,
    frames: [],
    recorded: false,
    lastPhase: "presnap",
    runFilm: null,
    afterFilm: null,
    replay: null,
    loopReplay: null,
    lastEntry: null,
    huddle: false,
    flow: null,
    keying: false,
    mem: null,
  };
  let ms = 0;
  const noop = () => {};
  const flow = createSnapFlow({
    app,
    events: createGameEvents(),
    oracle: null,
    prefs: {},
    savePrefs: noop,
    tendencies: createTendencies(null),
    dateKey: "2026-12-23",
    clock: { now: () => ms, later: () => 0, cancel: noop },
    ui: {
      refresh: noop, closeMenu: noop, loading: noop, loaded: noop, gameReady: noop, summary: noop,
      snapStarting: noop, snapStarted: noop, bark: noop, banner: noop, shake: noop, cheer: noop,
      lowerThird: noop, dots: noop, replayStarted: noop, tape: noop,
      playRunBeforeGrade: true,
      deferSettle: () => false,
      radio: { call: noop, relay: noop, said: noop, cut: noop, hide: noop },
    },
  });

  command(s, { type: "set" });
  for (let i = 0; i < 60 && s.phase === "presnap"; i++) {
    command(s, { type: "hut" });
    ms += DT * 1000;
    flow.tick(DT, ms);
  }
  assert.equal(s.phase, "live", "RPO snap goes live");

  // Immediately hand off while sc.analysisPromise is still unresolved.
  let gave = false;
  let sawRunFilm = false;
  let firstYd = null;
  for (let i = 0; i < 60 * 6; i++) {
    if (!gave && s.phase === "live" && s.t >= 0.15) {
      gave = command(s, { type: "give" });
    }
    ms += DT * 1000;
    flow.tick(DT, ms);
    const yd = yardageState(s, { entry: app.lastEntry, runFilm: app.runFilm, isSituation: true });
    if (s.result && s.result.kind === "run") {
      if (!sawRunFilm) {
        // Must enter runFilm immediately (phase="yac"), NEVER dead with final gain before the run plays.
        assert.ok(app.runFilm, "runFilm starts immediately on RPO give even while grade analysis is pending");
        assert.equal(s.phase, "yac", "phase stays yac while run plays out");
        assert.ok(yd && !yd.final, "yardage does not jump to final gain before run plays");
        if (yd.yards <= 0) {
          assert.equal(yd.tone, "neutral", "opening behind-LOS yardage is plain neutral");
          assert.equal(yd.tag, "", "opening behind-LOS yardage has no LOSS word");
        }
        firstYd = yd;
        sawRunFilm = true;
      }
      if (app.runFilm) {
        assert.equal(app.lastEntry, null, "result does not settle while runFilm is still playing");
      }
    }
    if (sawRunFilm && !app.runFilm) break;
  }
  assert.equal(gave, true, "executed RPO handoff");
  assert.equal(sawRunFilm, true, "runFilm played immediately while analysis was held back");
  assert.ok(firstYd && firstYd.yards < Math.round(s.result.yards), `first live yardage (${firstYd.yards}) opens behind final result (${Math.round(s.result.yards)})`);
  assert.equal(app.lastEntry, null, "still awaits pending analysis after runFilm ends");

  // Resolve delayed analysis and verify snap settles cleanly.
  resolveAnalysis(null);
  await new Promise((r) => setTimeout(r, 0));
  assert.ok(app.lastEntry, "snap settles once pending analysis resolves");
  assert.equal(app.lastEntry.result.kind, "run");

  // Defense-in-depth: an unplayed run marked runAwaitingFilm hides yardage and bar yards.
  const unplayedRun = {
    phase: "dead",
    los: 35,
    togo: 10,
    ballX: CENTER_X,
    run: { yards: 6 },
    runAwaitingFilm: true,
    result: { kind: "run", yards: 6 },
    byId: {},
  };
  assert.equal(yardageState(unplayedRun, { isSituation: true }), null, "yardageState stays hidden when runAwaitingFilm is true");

  const qb1Main = fs.readFileSync(path.join(ROOT, "qb", "js", "main.js"), "utf8");
  const fpMain = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "main.js"), "utf8");
  assert.ok(!qb1Main.includes("playRunBeforeGrade"), "QB1 does not opt into playRunBeforeGrade");
  assert.match(fpMain, /playRunBeforeGrade:\s*true/, "First Person opts into playRunBeforeGrade");
  assert.match(resultSrc("result-model.js"), /r\.kind === "run" && s && s\.run && s\.runAwaitingFilm && !entry/, "All-22 bar suppresses unplayed run yards");
});

test("drawn ball in First Person incompletion replay stays with the pass and ends on the turf across loops, scrubbing, and teach tape", async () => {
  const [
    { createGame, startSnap, buildScenario },
    { KNOBS },
    { CENTER_X },
    { createRng },
    { DT, command },
    { createGameEvents },
    { createTendencies },
    { createSnapFlow },
    { INCOMPLETION_TAIL_SEC, createIncompleteTail, sampleTailBall },
    { replayViewState },
    { momentOf, ballHolder },
    { createBall },
    THREE,
  ] = await Promise.all([
    sim("game.js"),
    sim("knobs.js"),
    sim("field.js"),
    sim("rng.js"),
    sim("engine.js"),
    load("js/app/game-events.js"),
    load("js/app/tendencies.js"),
    load("js/app/snap-flow.js"),
    fp("incompletion-tail.js"),
    fp("view.js"),
    load("js/gameday/motion.js"),
    load("js/gameday/ball.js"),
    load("js/gameday/vendor/three.module.min.js"),
  ]);

  // Minimal canvas stub so the real Three.js createBall() drawer runs headless.
  const prevDoc = globalThis.document;
  globalThis.document = {
    createElement() {
      return {
        width: 0,
        height: 0,
        getContext() {
          return {
            fillStyle: "",
            fillRect() {},
            createRadialGradient() {
              return { addColorStop() {} };
            },
          };
        },
      };
    },
  };

  try {
    const ball = createBall((opts) => new THREE.MeshStandardMaterial(opts));
    const cam = new THREE.PerspectiveCamera(45, 1.6, 0.1, 200);
    cam.position.set(26.6, 20, 18);
    cam.lookAt(26.6, 40, 0);

    // Find downfield incompletions where the miss lands well away from the QB's hand.
    const checked = [];
    const throwTypes = ["bullet", "touch", "lob"];
    for (let seed = 2000; seed < 2150 && checked.length < 3; seed++) {
      const game = createGame("daily", KNOBS, {
        dateKey: "2026-12-23",
        playbook: "reid",
        asyncAnalyze: true,
        prebuilt: { scenarios: [], weather: null },
        snapOptions: OPTIONS,
      });
      const sc = buildScenario(createRng(seed), { down: 1, togo: 10, los: 30, ballX: CENTER_X }, KNOBS, { book: "reid" });
      const s = startSnap(game, sc);
      const app = {
        game,
        scenario: sc,
        state: s,
        recorded: false,
        frames: [],
        lastPhase: "presnap",
        runFilm: null,
        afterFilm: null,
        replay: null,
        loopReplay: null,
        lastEntry: null,
        huddle: false,
        flow: null,
        keying: false,
        mem: null,
      };
      let clockMs = 0;
      const clock = { now: () => clockMs, later: () => 0, cancel: () => {} };
      const flow = createSnapFlow({
        app,
        events: createGameEvents(),
        oracle: null,
        prefs: {},
        savePrefs: () => {},
        tendencies: createTendencies(null),
        dateKey: "2026-12-23",
        clock,
        ui: {
          refresh: () => {},
          closeMenu: () => {},
          loading: () => {},
          loaded: () => {},
          gameReady: () => {},
          summary: () => {},
          snapStarting: () => {},
          snapStarted: () => {},
          bark: () => {},
          banner: () => {},
          shake: () => {},
          cheer: () => {},
          lowerThird: () => {},
          dots: () => {},
          replayStarted: () => {},
          tape: () => {},
          createPostFilm: (st, meta) => createIncompleteTail(st, meta),
          onFilmEnd: () => {},
          deferSettle: () => false,
          radio: { call: () => {}, relay: () => {}, said: () => {}, cut: () => {}, hide: () => {} },
        },
      });

      command(s, { type: "set" });
      for (let i = 0; i < 60 && s.phase === "presnap"; i++) {
        command(s, { type: "hut" });
        clockMs += DT * 1000;
        flow.tick(DT, clockMs);
      }
      if (s.phase !== "live") continue;

      const rec = s.receivers.find((p) => p.readNum === (seed % 3) + 1) || s.receivers[seed % s.receivers.length];
      if (!rec) continue;
      const when = (s.drop.setTime || 0.9) + (seed % 3) * 0.25;
      let acted = false;
      const liveDeadDrawn = [];
      let missPoint = null;
      for (let i = 0; i < 60 * 12; i++) {
        if (!acted && s.phase === "live" && s.t >= when) {
          acted = true;
          command(s, { type: "look", x: rec.x, y: rec.y });
          command(s, { type: "throw", id: rec.id, throwType: throwTypes[seed % 3] });
        }
        clockMs += DT * 1000;
        flow.tick(DT, clockMs);
        if (s.phase === "dead" && s.result && s.result.kind === "incomplete" && s.incompleteTail) {
          if (!missPoint) missPoint = { x: s.incompleteTail.x, y: s.incompleteTail.y, z: s.incompleteTail.z };
          const holder = ballHolder(s);
          const held = [holder.x, holder.y, 1.45];
          const drawn = ball.update(s, held, 1, cam, 0, 0, 0, null, {
            from: { x: s.ballX, y: s.los - 0.055, z: 0.15, spotted: false },
            huddle: false,
            qbHeld: holder === s.qb,
            inEyes: false,
            replay: false,
          });
          liveDeadDrawn.push({ t: s.incompleteTail.elapsed, drawn });
        }
        if (app.lastEntry && !app.runFilm) break;
      }

      if (
        !s.result ||
        s.result.kind !== "incomplete" ||
        !s.incompleteTail ||
        !missPoint ||
        Math.hypot(missPoint.x - s.qb.x, missPoint.y - s.qb.y) <= 8 ||
        liveDeadDrawn.length < Math.floor(INCOMPLETION_TAIL_SEC / DT) - 5
      ) {
        continue;
      }

      const finished = app.state;
      const tail = finished.incompleteTail;
      assert.equal(tail.active, false, `seed ${seed}: tail settled once snap completed`);

      const drawReplayFrame = (replayMeta) => {
        const ds = replayViewState(finished, replayMeta);
        const play = momentOf(ds, replayMeta);
        const lead = Math.min(Math.max(replayMeta.fraction * DT, 0), 0.05);
        const holder = ballHolder(play);
        // Mirror scene.js: ballHolder(play) returns QB when carrier is null, giving held = QB hand.
        const qbHand = [ds.qb.x, ds.qb.y, 1.45];
        const held = holder ? [holder.x, holder.y, 1.45] : null;
        const passerHand = play.ball.state === "air" && play.throwInfo ? qbHand : null;
        const drawn = ball.update(play, held, 1, cam, 0, lead, 0, passerHand, {
          from: { x: play.ballX, y: play.los - 0.055, z: 0.15, spotted: false },
          huddle: false,
          qbHeld: holder === play.qb,
          inEyes: false,
          replay: true,
        });
        return { ds, play, drawn, lead };
      };

      const assertDeadStaysWithPass = (label, ds, play, drawn, lead = 0) => {
        assert.equal(play.ball.state, "dead", `${label}: momentOf keeps ball.state === "dead" when replayViewState clears result`);
        assert.ok(drawn, `${label}: ball.update draws the ball on dead tail frames`);
        const expected = sampleTailBall(tail, Math.max(0, play.t + lead - tail.missTapeT));
        assert.ok(
          Math.hypot(drawn.x - expected.x, drawn.y - expected.y, drawn.z - expected.z) < 1e-5,
          `${label}: drawn ball matches deterministic tail trajectory (${drawn.x.toFixed(2)},${drawn.y.toFixed(2)},${drawn.z.toFixed(2)} vs ${expected.x.toFixed(2)},${expected.y.toFixed(2)},${expected.z.toFixed(2)})`
        );
        assert.ok(
          Math.hypot(drawn.x - ds.qb.x, drawn.y - ds.qb.y) > 4,
          `${label}: drawn ball (${drawn.x.toFixed(2)}, ${drawn.y.toFixed(2)}) never jumps back to QB hand (${ds.qb.x.toFixed(2)}, ${ds.qb.y.toFixed(2)})`
        );
      };

      const expectedEnd = sampleTailBall(tail, tail.duration);
      assert.ok(expectedEnd.z <= 0.25, `seed ${seed}: live tail ends down on the turf (z=${expectedEnd.z.toFixed(3)})`);

      // 1) First loop, second loop, and third loop of instant All-22 loopReplay.
      assert.equal(flow.startLoopReplay({ speed: 1 }), true, `seed ${seed}: instant All-22 loopReplay starts`);
      const loopEndPositions = [];
      let loopsCompleted = 0;
      let prevStep = -1;
      let prevPhase = null;
      let sawFirstDeadThisLoop = false;
      let deadCountThisLoop = 0;
      let minDeadZThisLoop = Infinity;
      let lastDeadDrawnThisLoop = null;

      for (let tick = 0; tick < 2000 && loopsCompleted < 3; tick++) {
        const meta = flow.loopTape;
        assert.ok(meta, `seed ${seed}: loopTape present during loopReplay`);
        const step = meta.step;
        if (prevStep > 10 && step < prevStep) {
          assert.ok(deadCountThisLoop >= 60, `seed ${seed} loop ${loopsCompleted + 1}: replayed full dead tail (${deadCountThisLoop} frames)`);
          assert.ok(minDeadZThisLoop <= 0.13, `seed ${seed} loop ${loopsCompleted + 1}: ball hits the turf (minZ=${minDeadZThisLoop.toFixed(3)})`);
          assert.ok(lastDeadDrawnThisLoop, `seed ${seed} loop ${loopsCompleted + 1}: recorded final turf ball`);
          assert.ok(lastDeadDrawnThisLoop.z <= 0.25, `seed ${seed} loop ${loopsCompleted + 1}: ends down on turf (z=${lastDeadDrawnThisLoop.z.toFixed(3)})`);
          assert.ok(
            Math.hypot(
              lastDeadDrawnThisLoop.x - expectedEnd.x,
              lastDeadDrawnThisLoop.y - expectedEnd.y,
              lastDeadDrawnThisLoop.z - expectedEnd.z
            ) < 1e-4,
            `seed ${seed} loop ${loopsCompleted + 1}: final drawn ball matches live turf resting spot`
          );
          loopEndPositions.push(lastDeadDrawnThisLoop);
          loopsCompleted++;
          sawFirstDeadThisLoop = false;
          deadCountThisLoop = 0;
          minDeadZThisLoop = Infinity;
          lastDeadDrawnThisLoop = null;
          prevPhase = null;
          if (loopsCompleted >= 3) break;
        }
        const { ds, play, drawn, lead } = drawReplayFrame(meta);
        if (meta.phase === "dead") {
          assertDeadStaysWithPass(`seed ${seed} loop ${loopsCompleted + 1} step ${step}`, ds, play, drawn, lead);
          if (!sawFirstDeadThisLoop) {
            sawFirstDeadThisLoop = true;
            assert.equal(prevPhase, "air", `seed ${seed} loop ${loopsCompleted + 1}: enters dead directly from air`);
            const jump = Math.hypot(drawn.x - missPoint.x, drawn.y - missPoint.y);
            assert.ok(jump < 1.2, `seed ${seed} loop ${loopsCompleted + 1}: first dead frame stays with pass at miss point (dist=${jump.toFixed(2)})`);
          }
          const since = Math.max(0, ds.t - tail.missTapeT);
          const liveIdx = Math.min(liveDeadDrawn.length - 1, Math.max(0, Math.round(since / DT) - 1));
          const liveRef = liveDeadDrawn[liveIdx]?.drawn;
          if (liveRef && liveIdx < liveDeadDrawn.length - 1) {
            const drift = Math.hypot(drawn.x - liveRef.x, drawn.y - liveRef.y, drawn.z - liveRef.z);
            assert.ok(drift < 0.6, `seed ${seed} loop ${loopsCompleted + 1} step ${step}: matches live tail ball (drift=${drift.toFixed(2)})`);
          }
          deadCountThisLoop++;
          if (drawn.z < minDeadZThisLoop) minDeadZThisLoop = drawn.z;
          lastDeadDrawnThisLoop = drawn;
        }
        prevPhase = meta.phase;
        prevStep = step;
        clockMs += DT * 1000;
        flow.tick(DT, clockMs);
      }

      assert.equal(loopsCompleted, 3, `seed ${seed}: verified drawn ball through first loop and two subsequent loops`);
      for (let k = 1; k < loopEndPositions.length; k++) {
        assert.ok(
          Math.hypot(
            loopEndPositions[k].x - loopEndPositions[0].x,
            loopEndPositions[k].y - loopEndPositions[0].y,
            loopEndPositions[k].z - loopEndPositions[0].z
          ) < 1e-6,
          `seed ${seed} loop ${k + 1}: resting turf position matches loop 1 exactly`
        );
      }

      // 2) Scrubbing back and forth across dead tail, air, live, and back into dead tail.
      const dur = app.loopReplay.duration;
      const missSec = tail.missTapeT;
      const scrubTimes = [dur, missSec + 0.6, missSec + 0.1, Math.max(0, missSec - 0.35), 0.25, missSec + 0.05, missSec + 0.85, dur];
      let scrubEnd = null;
      for (const sec of scrubTimes) {
        flow.setLoopTime(sec);
        const meta = flow.loopTape;
        const { ds, play, drawn, lead } = drawReplayFrame(meta);
        if (meta.phase === "dead") {
          assertDeadStaysWithPass(`seed ${seed} scrub t=${sec.toFixed(2)}`, ds, play, drawn, lead);
          if (sec === dur) scrubEnd = drawn;
        } else if (meta.phase === "air") {
          assert.equal(play.ball.state, "air", `seed ${seed} scrub t=${sec.toFixed(2)}: draws air phase`);
          assert.ok(drawn, `seed ${seed} scrub t=${sec.toFixed(2)}: draws ball in flight`);
        } else {
          assert.equal(play.ball.state, "held", `seed ${seed} scrub t=${sec.toFixed(2)}: draws held live phase`);
          assert.ok(drawn, `seed ${seed} scrub t=${sec.toFixed(2)}: draws ball in live phase`);
        }
      }
      assert.ok(scrubEnd && scrubEnd.z <= 0.25, `seed ${seed}: scrubbing back to end lands ball on turf`);
      assert.ok(
        Math.hypot(scrubEnd.x - loopEndPositions[0].x, scrubEnd.y - loopEndPositions[0].y, scrubEnd.z - loopEndPositions[0].z) < 1e-6,
        `seed ${seed}: scrubbed end matches loop resting spot on turf`
      );

      // 3) Half-speed Teach Tape (startReplay) with fractional sub-frame lead.
      flow.stopLoopReplay();
      flow.startReplay();
      let teachDeadFrames = 0;
      let sawFractionalDead = false;
      let teachMinDeadZ = Infinity;
      let teachLastDead = null;
      for (let tick = 0; tick < 2500 && app.replay; tick++) {
        const meta = flow.tape;
        if (meta && meta.phase === "dead") {
          if (meta.fraction > 0.05 && meta.fraction < 0.95) sawFractionalDead = true;
          const { ds, play, drawn, lead } = drawReplayFrame(meta);
          assertDeadStaysWithPass(`seed ${seed} teach tape step ${meta.step}+${meta.fraction.toFixed(2)}`, ds, play, drawn, lead);
          teachDeadFrames++;
          if (drawn.z < teachMinDeadZ) teachMinDeadZ = drawn.z;
          teachLastDead = drawn;
        }
        clockMs += app.replay.holdUntil ? 2700 : DT * 1000;
        flow.tick(DT, clockMs);
      }
      assert.ok(teachDeadFrames >= 120, `seed ${seed}: teach tape stepped through full dead tail at half speed (${teachDeadFrames} frames)`);
      assert.equal(sawFractionalDead, true, `seed ${seed}: teach tape exercised fractional sub-frame lead during dead tail`);
      assert.ok(teachMinDeadZ <= 0.13, `seed ${seed}: teach tape ball hits the turf (minZ=${teachMinDeadZ.toFixed(3)})`);
      assert.ok(teachLastDead && teachLastDead.z <= 0.25, `seed ${seed}: teach tape ends with ball on turf`);
      assert.ok(
        Math.hypot(teachLastDead.x - expectedEnd.x, teachLastDead.y - expectedEnd.y, teachLastDead.z - expectedEnd.z) < 0.05,
        `seed ${seed}: teach tape ends at live turf resting spot`
      );

      // 4) QB1 isolation: without incompleteTail, momentOf preserves legacy "carried" fallback when result is null.
      const qb1Like = { ...finished, incompleteTail: null, result: null };
      const qb1Play = momentOf(qb1Like, { step: app.frames.length - 1, fraction: 0, phase: "dead" });
      assert.equal(qb1Play.ball.state, "carried", `seed ${seed}: QB1 replay without incompleteTail keeps existing ball.state behavior`);

      checked.push({ seed, why: s.result.why });
    }

    assert.equal(checked.length, 3, `verified drawn ball across 3 distinct downfield incompletions (got ${checked.length})`);
  } finally {
    globalThis.document = prevDoc;
  }
});

test("First Person incompletion tail starts at the miss when the grade arrives before, during, or after the extra time", async () => {
  const [
    { createGame, startSnap, buildScenario, snapSetup },
    { KNOBS },
    { CENTER_X },
    { createRng },
    { DT, command, step, keyAtSnap },
    { analyzeSnap },
    { createGameEvents },
    { createTendencies },
    { createSnapFlow },
    { INCOMPLETION_TAIL_SEC, createIncompleteTail },
  ] = await Promise.all([
    sim("game.js"),
    sim("knobs.js"),
    sim("field.js"),
    sim("rng.js"),
    sim("engine.js"),
    sim("oracle.js"),
    load("js/app/game-events.js"),
    load("js/app/tendencies.js"),
    load("js/app/snap-flow.js"),
    fp("incompletion-tail.js"),
  ]);

  const flushMicrotasks = async () => {
    for (let i = 0; i < 6; i++) await Promise.resolve();
  };

  // Pick a deterministic seed that produces a clean downfield incompletion.
  let chosen = null;
  const throwTypes = ["bullet", "touch", "lob"];
  for (let seed = 2000; seed < 2150 && !chosen; seed++) {
    const g = createGame("daily", KNOBS, {
      dateKey: "2026-12-23",
      playbook: "reid",
      asyncAnalyze: true,
      prebuilt: { scenarios: [], weather: null },
      snapOptions: OPTIONS,
    });
    const sc = buildScenario(createRng(seed), { down: 1, togo: 10, los: 30, ballX: CENTER_X }, KNOBS, { book: "reid" });
    const s = startSnap(g, sc);
    command(s, { type: "set" });
    for (let i = 0; i < 60 && s.phase === "presnap"; i++) {
      command(s, { type: "hut" });
      step(s, DT);
    }
    if (s.phase !== "live") continue;
    const rec = s.receivers.find((p) => p.readNum === (seed % 3) + 1) || s.receivers[seed % s.receivers.length];
    if (!rec) continue;
    const when = (s.drop.setTime || 0.9) + (seed % 3) * 0.25;
    const throwType = throwTypes[seed % 3];
    let acted = false;
    for (let i = 0; i < 60 * 10 && s.phase !== "dead"; i++) {
      if (!acted && s.phase === "live" && s.t >= when) {
        acted = true;
        command(s, { type: "look", x: rec.x, y: rec.y });
        command(s, { type: "throw", id: rec.id, throwType });
      }
      step(s, DT);
    }
    if (s.phase === "dead" && s.result && s.result.kind === "incomplete" && s.ball && Math.hypot(s.ball.x - s.qb.x, s.ball.y - s.qb.y) > 6) {
      const realAnalysis = analyzeSnap({ ...snapSetup(g, sc), playerEyes: false });
      chosen = { seed, recId: rec.id, when, throwType, realAnalysis };
    }
  }
  assert.ok(chosen, "found deterministic downfield incompletion seed");

  async function runScenario(timing, { useCallsPromise = false, playPostFilmBeforeGrade = true } = {}) {
    const game = createGame("daily", KNOBS, {
      dateKey: "2026-12-23",
      playbook: "reid",
      asyncAnalyze: true,
      prebuilt: { scenarios: [], weather: null },
      snapOptions: OPTIONS,
    });
    const sc = buildScenario(createRng(chosen.seed), { down: 1, togo: 10, los: 30, ballX: CENTER_X }, KNOBS, { book: "reid" });
    let resolveGrade = null;
    if (timing === "before") {
      sc.analysis = chosen.realAnalysis;
      sc.analysisPromise = null;
    } else if (!useCallsPromise) {
      sc.analysis = null;
      sc.analysisPromise = new Promise((r) => {
        resolveGrade = r;
      });
    } else {
      sc.analysis = chosen.realAnalysis;
      sc.analysisPromise = null;
    }

    const s = startSnap(game, sc);
    if (useCallsPromise) {
      s.callsAnalysisPromise = new Promise((r) => {
        resolveGrade = r;
      });
    }

    const app = {
      game,
      scenario: sc,
      state: s,
      recorded: false,
      frames: [],
      lastPhase: "presnap",
      runFilm: null,
      afterFilm: null,
      replay: null,
      loopReplay: null,
      lastEntry: null,
      huddle: false,
      flow: null,
      keying: false,
      mem: null,
    };

    let createPostFilmCount = 0;
    let onFilmEndCount = 0;
    let onFilmEndEntry = undefined;
    let onFilmEndSkipped = undefined;
    let lowerThirdCount = 0;
    let refreshAfterSettle = 0;
    let settledSeen = false;
    let clockMs = 0;
    const clock = { now: () => clockMs, later: () => 0, cancel: () => {} };

    const flow = createSnapFlow({
      app,
      events: createGameEvents(),
      oracle: null,
      prefs: {},
      savePrefs: () => {},
      tendencies: createTendencies(null),
      dateKey: "2026-12-23",
      clock,
      ui: {
        refresh: () => {
          if (settledSeen) refreshAfterSettle++;
        },
        closeMenu: () => {},
        loading: () => {},
        loaded: () => {},
        gameReady: () => {},
        summary: () => {},
        snapStarting: () => {},
        snapStarted: () => {},
        bark: () => {},
        banner: () => {},
        shake: () => {},
        cheer: () => {},
        lowerThird: () => {
          lowerThirdCount++;
          settledSeen = true;
        },
        dots: () => {},
        playRunBeforeGrade: true,
        playPostFilmBeforeGrade,
        createPostFilm: (st, meta) => {
          createPostFilmCount++;
          return createIncompleteTail(st, meta);
        },
        onFilmEnd: (_st, skipped) => {
          onFilmEndCount++;
          onFilmEndEntry = app.lastEntry;
          onFilmEndSkipped = skipped;
        },
      },
    });

    const deliverGrade = async () => {
      if (!resolveGrade) return;
      const done = resolveGrade;
      resolveGrade = null;
      if (useCallsPromise) {
        s.calledKey = sc.analysis;
        s.analysis = keyAtSnap(s, chosen.realAnalysis);
        s.callsAnalysisPromise = null;
      } else {
        sc.analysis = chosen.realAnalysis;
        s.analysis = keyAtSnap(s, chosen.realAnalysis);
      }
      done(chosen.realAnalysis);
      await flushMicrotasks();
    };

    const tickOne = () => {
      clockMs += DT * 1000;
      flow.tick(DT, clockMs);
    };

    command(s, { type: "set" });
    for (let i = 0; i < 60 && s.phase === "presnap"; i++) {
      command(s, { type: "hut" });
      tickOne();
    }
    assert.equal(s.phase, "live", `${timing}: snap started`);
    const rec = s.byId[chosen.recId];
    assert.ok(rec, `${timing}: receiver exists`);
    let thrown = false;
    for (let i = 0; i < 60 * 10 && s.phase !== "dead"; i++) {
      if (!thrown && s.phase === "live" && s.t >= chosen.when) {
        thrown = true;
        command(s, { type: "look", x: rec.x, y: rec.y });
        command(s, { type: "throw", id: rec.id, throwType: chosen.throwType });
      }
      tickOne();
    }

    assert.equal(s.phase, "dead", `${timing}: snap reached miss`);
    assert.equal(s.result.kind, "incomplete", `${timing}: snap is an incompletion`);
    const missFrames = app.frames.length;
    const missBall = { x: s.ball.x, y: s.ball.y, z: s.ball.z };
    const snapPos = (list) => list.map((p) => ({ id: p.id, x: p.x, y: p.y }));
    const atMiss = {
      runFilmActive: !!app.runFilm,
      tailActive: !!(s.incompleteTail && s.incompleteTail.active),
      createPostFilmCount,
      onFilmEndCount,
      hasEntry: !!app.lastEntry,
    };

    if (!playPostFilmBeforeGrade) {
      return { atMiss, deliverGrade, tickOne, app, s, getCounts: () => ({ createPostFilmCount, onFilmEndCount, lowerThirdCount }) };
    }

    // Tail must start immediately at the miss for all 3 grade arrival timings.
    assert.equal(atMiss.runFilmActive, true, `${timing}: tail film starts immediately at the miss`);
    assert.equal(atMiss.tailActive, true, `${timing}: incompleteTail is active at the miss`);
    assert.equal(atMiss.createPostFilmCount, 1, `${timing}: post-film created once at the miss`);
    assert.equal(atMiss.onFilmEndCount, 0, `${timing}: does not cut to All-22 before the tail plays`);
    assert.equal(atMiss.hasEntry, false, `${timing}: does not settle before the tail finishes`);

    const tailStepsExpected = Math.round(INCOMPLETION_TAIL_SEC / DT);
    let tailTicks = 0;
    let prevBall = { ...missBall };
    let maxStepJump = 0;
    let gradeDeliveredDuring = false;

    while (app.runFilm && tailTicks < 200) {
      if (timing === "during" && tailTicks === 30) {
        await deliverGrade();
        gradeDeliveredDuring = true;
        // Delivering the grade mid-tail must NOT restart the tail, cut early, or jump the ball back.
        assert.equal(createPostFilmCount, 1, "during: grade arrival mid-tail does not recreate tail");
        assert.equal(onFilmEndCount, 0, "during: grade arrival mid-tail does not cut to All-22 early");
        assert.equal(!!app.runFilm, true, "during: tail keeps playing after mid-tail grade arrival");
        assert.equal(app.lastEntry, null, "during: result waits for the tail to finish");
      }
      if (timing === "skip-after" && tailTicks === 20) {
        assert.equal(flow.skipFilm(), true, "skip-after: skipFilm completes pending tail");
        break;
      }
      tickOne();
      tailTicks++;
      const stepDist = Math.hypot(s.ball.x - prevBall.x, s.ball.y - prevBall.y, s.ball.z - prevBall.z);
      if (stepDist > maxStepJump) maxStepJump = stepDist;
      prevBall = { x: s.ball.x, y: s.ball.y, z: s.ball.z };
    }

    assert.equal(app.runFilm, null, `${timing}: tail finished`);
    assert.equal(s.incompleteTail.active, false, `${timing}: incompleteTail marked inactive after finish`);
    assert.equal(createPostFilmCount, 1, `${timing}: post-film still created only once`);
    assert.equal(onFilmEndCount, 1, `${timing}: onFilmEnd fires exactly once after tail`);
    assert.equal(app.frames.length - missFrames, tailStepsExpected, `${timing}: recorded all ${tailStepsExpected} tail frames exactly once`);
    if (timing === "during") assert.equal(gradeDeliveredDuring, true, "during: delivered grade mid-tail");
    if (timing !== "skip-after") {
      assert.equal(tailTicks, tailStepsExpected, `${timing}: tail ran full ${tailStepsExpected} ticks`);
      assert.ok(maxStepJump < 1.2, `${timing}: ball carried on smoothly without jumping back (max step=${maxStepJump.toFixed(3)})`);
    }

    const endBall = { x: s.ball.x, y: s.ball.y, z: s.ball.z };
    const endOff = snapPos(s.offense);
    const endDef = snapPos(s.defense);
    const endFrames = app.frames.length;

    if (timing === "before" || timing === "during") {
      assert.ok(onFilmEndEntry, `${timing}: grade was already settled when All-22 opened`);
      assert.ok(app.lastEntry, `${timing}: lastEntry populated immediately at tail end`);
      assert.equal(lowerThirdCount, 1, `${timing}: lowerThird called once`);
    } else {
      assert.equal(onFilmEndEntry, null, `${timing}: waits for late grade after tail ends`);
      assert.equal(app.lastEntry, null, `${timing}: lastEntry still null while awaiting late grade`);
      assert.equal(onFilmEndSkipped, timing === "skip-after", `${timing}: onFilmEnd reports skipped flag accurately`);

      // Wait ~0.33s while grade is still pending: ball & players stay put, no tail restart.
      for (let i = 0; i < 20; i++) tickOne();
      assert.equal(app.runFilm, null, `${timing}: no tail restart while awaiting grade`);
      assert.equal(app.lastEntry, null, `${timing}: still awaiting late grade`);

      // Now the late grade arrives after the tail has already ended.
      await deliverGrade();
      assert.ok(app.lastEntry, `${timing}: settles immediately when late grade resolves`);
      assert.equal(app.runFilm, null, `${timing}: late grade arrival does NOT replay tail`);
      assert.equal(createPostFilmCount, 1, `${timing}: late grade arrival does NOT recreate post-film`);
      assert.equal(onFilmEndCount, 1, `${timing}: onFilmEnd does NOT fire a second time`);
      assert.equal(lowerThirdCount, 1, `${timing}: lowerThird fires once`);
      assert.ok(refreshAfterSettle >= 1, `${timing}: ui.refresh fires when late grade settles`);
      assert.equal(app.frames.length, endFrames, `${timing}: no duplicate frames appended after late grade`);

      // Ball and every player remain at their end-of-tail resting positions (no jump back to miss).
      assert.ok(
        Math.hypot(s.ball.x - endBall.x, s.ball.y - endBall.y, s.ball.z - endBall.z) < 1e-6,
        `${timing}: ball stays on turf after late grade (no jump back to miss)`
      );
      for (let i = 0; i < endOff.length; i++) {
        assert.ok(
          Math.hypot(s.offense[i].x - endOff[i].x, s.offense[i].y - endOff[i].y) < 1e-6,
          `${timing}: offense ${endOff[i].id} stays at end-of-tail spot`
        );
      }
      for (let i = 0; i < endDef.length; i++) {
        assert.ok(
          Math.hypot(s.defense[i].x - endDef[i].x, s.defense[i].y - endDef[i].y) < 1e-6,
          `${timing}: defense ${endDef[i].id} stays at end-of-tail spot`
        );
      }
    }

    return { entry: app.lastEntry, endBall, endOff, endDef, endFrames };
  }

  const resBefore = await runScenario("before");
  const resDuring = await runScenario("during");
  const resAfter = await runScenario("after");
  const resSkipAfter = await runScenario("skip-after");
  const resCallsAfter = await runScenario("after", { useCallsPromise: true });

  // Every arrival timing must record the exact same grade, tape length, and resting ball/player state.
  for (const [label, res] of [
    ["during", resDuring],
    ["after", resAfter],
    ["skip-after", resSkipAfter],
    ["calls-after", resCallsAfter],
  ]) {
    assert.equal(res.entry.grade.play, resBefore.entry.grade.play, `${label}: play grade matches pre-graded snap`);
    assert.equal(res.entry.grade.label, resBefore.entry.grade.label, `${label}: grade label matches pre-graded snap`);
    assert.equal(res.entry.result.kind, resBefore.entry.result.kind, `${label}: result kind matches`);
    assert.equal(res.entry.result.why, resBefore.entry.result.why, `${label}: result why matches`);
    assert.equal(res.entry.keyLine, resBefore.entry.keyLine, `${label}: keyLine matches`);
    assert.equal(res.endFrames, resBefore.endFrames, `${label}: total taped frames match`);
    assert.ok(
      Math.hypot(res.endBall.x - resBefore.endBall.x, res.endBall.y - resBefore.endBall.y, res.endBall.z - resBefore.endBall.z) < 1e-6,
      `${label}: resting turf ball position matches`
    );
  }

  // Opt-in isolation: without playPostFilmBeforeGrade (QB1), pending analysis still waits before completeSnap.
  const legacy = await runScenario("after", { playPostFilmBeforeGrade: false });
  assert.equal(legacy.atMiss.runFilmActive, false, "without playPostFilmBeforeGrade, tail waits for pending analysis");
  assert.equal(legacy.atMiss.createPostFilmCount, 0, "without playPostFilmBeforeGrade, post-film is not created early");
  await legacy.deliverGrade();
  assert.equal(legacy.getCounts().createPostFilmCount, 1, "legacy path creates post-film only after pending resolves");

  const qb1Main = fs.readFileSync(path.join(ROOT, "qb", "js", "main.js"), "utf8");
  const fpMain = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "main.js"), "utf8");
  assert.ok(fpMain.includes("playPostFilmBeforeGrade: true"), "First Person opts into playPostFilmBeforeGrade");
  assert.ok(!qb1Main.includes("playPostFilmBeforeGrade"), "QB1 does not opt into playPostFilmBeforeGrade");
  assert.ok(!qb1Main.includes("createPostFilm"), "QB1 does not attach createPostFilm");
});

test("outside receivers stay eligible, visible inside wide-FOV cone, clear of HUD, and clickable across wide splits and viewports", async () => {
  const [v, { KNOBS }, { createGame, startSnap, buildScenario }, { createRng }, { step, command, DT }, { PLAYBOOKS }, { SNAP_OPTIONS }, { createSnapFlow }, { createGameEvents }] =
    await Promise.all([
      fp("view.js"),
      sim("knobs.js"),
      sim("game.js"),
      sim("rng.js"),
      sim("engine.js"),
      sim("playbooks.js"),
      fp("options.js"),
      load("js/app/snap-flow.js"),
      load("js/app/game-events.js"),
    ]);

  // 1. Non-read route-running outside receivers are eligible, aimable, and throwable (bullet & lob),
  //    while pass/screen/stalk/mesh blockers stay ineligible.
  const outsideNonReadCases = [
    ["mccarthy", "smash", "gunDoubles", "b1"],
    ["mccarthy", "drive", "gunDoubles", "f1"],
    ["mccarthy", "verts", "gunDoubles", "b1"],
    ["reid", "allGoSpecial", "gunTrips", "b1"],
    ["reid", "allGoSpecial", "gunTrips", "f1"],
    ["shanahan", "daggerStick", "ucDoubles", "f1"],
    ["shanahan", "burnerPost", "iPro", "b1"],
    ["mcvay", "mesh", "gunDoubles", "b1"],
    ["mcvay", "drift", "aceTwins", "b1"],
    ["johnson", "stick", "gunDoubles", "f1"],
    ["johnson", "paCrossers", "iPro", "f1"],
  ];
  for (const [bookId, conceptKey, formation, role] of outsideNonReadCases) {
    for (const throwType of ["bullet", "lob"]) {
      const app = { paused: false, frames: [], replay: null, loopReplay: null, eventsSeen: 0, lastPhase: null, lastEntry: null };
      const noop = () => {};
      const flow = createSnapFlow({
        app,
        events: createGameEvents(),
        oracle: { analyze: async () => null, daily: async () => null },
        prefs: { playbook: bookId },
        savePrefs: noop,
        tendencies: { observe: noop },
        dateKey: "2026-12-23",
        ui: { refresh: noop, closeMenu: noop, loading: noop, loaded: noop, gameReady: noop, summary: noop, snapStarting: noop, snapStarted: noop, bark: noop, banner: noop, shake: noop, cheer: noop, lowerThird: noop, dots: noop, replayStarted: noop, tape: noop, radio: { call: noop, relay: noop, said: noop, cut: noop, hide: noop } },
      });
      const sc = buildScenario(createRng(`outside:${bookId}:${conceptKey}:${role}:${throwType}`), { down: 1, togo: 10, los: 35, ballX: 26.67 }, KNOBS, {
        book: PLAYBOOKS[bookId],
        package: { formation, p1: conceptKey, p2: conceptKey },
      });
      const g = createGame("practice", KNOBS, {
        playbook: bookId,
        analyze: false,
        prebuilt: { scenarios: [sc], weather: { wind: 0, windDir: 0, rain: 0, snow: 0, label: "Clear" } },
        snapOptions: { ...SNAP_OPTIONS, playerEyes: true },
      });
      app.game = g;
      flow.startPreparedSnap(g, sc, { huddle: false });
      for (let i = 0; i < 600 && app.state.phase === "presnap"; i++) {
        flow.doSnap();
        flow.tick(DT, i * 16.7);
      }
      assert.equal(app.state.phase, "live", `${bookId} ${conceptKey}: snap is live`);
      for (let i = 0; i < 45 && app.state.phase === "live"; i++) flow.tick(DT, (600 + i) * 16.7);
      const s = app.state;
      const rec = s.byRole[role];
      assert.ok(rec, `${bookId} ${conceptKey} ${role}: receiver exists`);
      assert.equal(rec.readNum, null, `${bookId} ${conceptKey} ${rec.label}: confirms non-read outside route runner`);
      assert.equal(v.eligible(s, rec), true, `${bookId} ${conceptKey} ${rec.label}: non-read outside route runner is eligible`);
      const bearing = Math.atan2(rec.y - s.qb.y, rec.x - s.qb.x);
      assert.equal(v.aimedReceiver(s, bearing, s.qb.x, s.qb.y, 0.16), rec, `${bookId} ${conceptKey} ${rec.label}: aimedReceiver locks onto non-read outside receiver`);
      flow.throwTo(rec.id, throwType);
      for (let i = 0; i < 600 && app.state.phase !== "dead"; i++) flow.tick(DT, (660 + i) * 16.7);
      assert.equal(app.state.phase, "dead", `${bookId} ${conceptKey} ${rec.label} (${throwType}): snap completes`);
      assert.ok(app.state.throwInfo, `${bookId} ${conceptKey} ${rec.label} (${throwType}): throw released`);
      assert.equal(app.state.throwInfo.targetId, rec.id, `${bookId} ${conceptKey} ${rec.label} (${throwType}): ball targets outside receiver`);
      assert.equal(app.state.throwInfo.type, throwType, `${bookId} ${conceptKey} ${rec.label} (${throwType}): throw type preserved`);
      await Promise.resolve();
    }
  }

  for (const [ck, formation] of [
    ["bubbleScreen", "gunDoubles"],
    ["teScreen", "gunDoubles"],
    ["rbScreen", "gunDoubles"],
    ["rpoSlants", "gunDoubles"],
    ["paBoot", "iPro"],
  ]) {
    const g = { mode: "practice", knobs: KNOBS, options: { snapOptions: { ...SNAP_OPTIONS, playerEyes: true } }, snaps: [] };
    const sc = buildScenario(createRng(`blk:${ck}`), { down: 1, togo: 10, los: 35, ballX: 26.67 }, KNOBS, { package: { formation, p1: ck, p2: ck } });
    const s = startSnap(g, sc);
    for (let i = 0; i < 60 && s.phase === "presnap"; i++) {
      command(s, { type: "hut" });
      step(s, DT);
    }
    for (let i = 0; i < 30 && s.phase === "live"; i++) step(s, DT);
    for (const p of s.offense) {
      const isBlocker =
        p.pos === "OL" ||
        p.pos === "QB" ||
        p.status === "blocking" ||
        !!p.screenBlock ||
        p.routeKey === "block" ||
        p.routeKey === "stalk" ||
        p.routeKey === "mesh" ||
        !!(p.route && (p.route.block || p.route.stalk || p.route.mesh));
      assert.equal(v.eligible(s, p), !isBlocker, `${ck} ${p.label} (${p.routeKey}): eligibility matches route vs blocker`);
    }
  }

  // 2. Wide splits across desktop, ultrawide, narrow desktop, and phone viewports stay inside
  //    inVisionCone and directly reachable with mouse look (no chasing dead zone).
  const project = (cam, W, H, x, y, z) => {
    const dx = x - cam.x;
    const dy = y - cam.y;
    const dz = z - cam.z;
    const cp = Math.cos(cam.pitch);
    const sp = Math.sin(cam.pitch);
    const cy = Math.cos(cam.yaw);
    const sy = Math.sin(cam.yaw);
    const depth = dx * cy * cp + dy * sy * cp + dz * sp;
    if (depth < 0.06) return null;
    const rx = dx * sy - dy * cy;
    const ry = -dx * cy * sp - dy * sy * sp + dz * cp;
    const tHalf = Math.tan((cam.fov * Math.PI) / 360);
    const aspect = W / H;
    return { x: ((rx / (depth * tHalf * aspect)) * 0.5 + 0.5) * W, y: (0.5 - (ry / (depth * tHalf)) * 0.5) * H, depth };
  };
  const viewports = [
    { name: "390x844", w: 390, h: 844 },
    { name: "640x800", w: 640, h: 800 },
    { name: "1280x720", w: 1280, h: 720 },
    { name: "1920x1080", w: 1920, h: 1080 },
    { name: "2560x1080", w: 2560, h: 1080 },
  ];
  for (const [form, ck] of [
    ["gunDoubles", "smash"],
    ["gunTrips", "allGoSpecial"],
    ["ucDoubles", "daggerStick"],
    ["aceTwins", "paBoot"],
    ["wing12", "curlFlat"],
  ]) {
    for (const ballX of [23.58, 29.75]) {
      const g = { mode: "practice", knobs: KNOBS, options: { snapOptions: { ...SNAP_OPTIONS, playerEyes: true } }, snaps: [] };
      const sc = buildScenario(createRng(`vp:${form}:${ck}:${ballX}`), { down: 1, togo: 10, los: 35, ballX }, KNOBS, { package: { formation: form, p1: ck, p2: ck } });
      const s = startSnap(g, sc);
      for (let i = 0; i < 60 && s.phase === "presnap"; i++) {
        command(s, { type: "hut" });
        step(s, DT);
      }
      const under = v.snapDuration(s) <= v.SNAP_TIME.center;
      for (let k = 1; k <= 75 && s.phase === "live"; k++) {
        step(s, DT);
        if (k !== 24 && k !== 60) continue;
        let camY = s.qb.y;
        if (under && !s.qbSet) {
          const dropSoFar = Math.max(0, s.los - 0.9 - Math.min(camY, s.qb.y));
          camY = Math.min(camY, s.los - v.UC_FRAMING.back - dropSoFar * 0.12);
        }
        for (const role of ["b1", "f1"]) {
          const p = s.byRole[role];
          if (!p || !v.eligible(s, p)) continue;
          for (const vp of viewports) {
            const fov = v.lensFor(66, vp.w / vp.h);
            let reachable = false;
            for (let i = -80; i <= 80; i++) {
              const nx = i / 80;
              const yaw = Math.PI / 2 - nx * v.LOOK_LIMIT;
              const pt = project({ x: s.qb.x, y: camY, z: 1.85, yaw, pitch: -0.07, fov }, vp.w, vp.h, p.x, p.y, 2.35);
              if (pt && v.inVisionCone(yaw, s.qb.x, camY, p.x, p.y, pt, vp.w, vp.h)) {
                const cursorX = ((nx + 1) / 2) * vp.w;
                if (Math.abs(cursorX - pt.x) <= 68) {
                  reachable = true;
                  break;
                }
              }
            }
            assert.equal(reachable, true, `${vp.name} ${form} ${ck} ballX=${ballX} t=${s.t.toFixed(2)} ${p.label}: outside receiver reachable by mouse look`);
          }
        }
      }
    }
  }

  // 3. Visible edge receivers on 16:9 / 21:9 & vertical glances stay inVisionCone, single-target clamping clears HUD,
  //    and pickVisibleTarget falls back cleanly to a receiver's 3D body box.
  assert.equal(v.inVisionCone(Math.PI / 2, 26, 20, 44, 34, { x: 1120, y: 320 }, 1280, 720), true, "visible right-sideline receiver inside 16:9 FOV gets a chip");
  assert.equal(v.inVisionCone(Math.PI / 2, 26, 20, 26, 35, { x: 640, y: 24 }, 1280, 720), true, "glancing down does not drop visible receiver chip");
  assert.equal(v.inVisionCone(Math.PI / 2, 26, 20, 26, 35, { x: 640, y: 696 }, 1280, 720), true, "glancing up does not drop visible receiver chip");

  const loneTop = [{ x: 100, y: 24 }];
  v.separateMarks(loneTop, { minY: 94, maxY: 640, gapX: 42, gapY: 40 });
  assert.equal(loneTop[0].y, 94, "single visible target still clamps below topbar");
  const loneBot = [{ x: 1180, y: 700 }];
  v.separateMarks(loneBot, { minY: 94, maxY: 640, gapX: 42, gapY: 40 });
  assert.equal(loneBot[0].y, 640, "single visible target still clamps above live dock");

  const vis = [
    { id: "o_X", x: 240, y: 360, body: { x: 240, top: 410, bottom: 540, halfW: 36 } },
    { id: "o_Z", x: 1620, y: 380, body: { x: 1620, top: 430, bottom: 560, halfW: 36 } },
  ];
  assert.equal(v.pickVisibleTarget(vis, 250, 370, 68).id, "o_X", "prefers floating chip within reach");
  assert.equal(v.pickVisibleTarget(vis, 1628, 510, 68).id, "o_Z", "clicking 3D jersey/body >68px below chip picks that outside receiver");
  assert.equal(v.pickVisibleTarget(vis, 960, 500, 68), null, "clicking open turf returns null");

  // 4. Touch edge-chip layout handles all 5 eligible route runners (including non-read X and Z) cleanly on portrait & landscape phones.
  for (const box of [
    { left: 44, right: 346, top: 100, bottom: 740 },
    { left: 44, right: 800, top: 94, bottom: 310 },
  ]) {
    const places = new Map();
    const marks = [
      { id: "o_H", side: 0, rx: 190, ry: 220, x: 190, y: 220 },
      { id: "o_Y", side: 0, rx: 220, ry: 220, x: 220, y: 220 },
      { id: "o_RB", side: -1, rx: 0, ry: 0, x: 0, y: 0 },
      { id: "o_X", side: -1, rx: 0, ry: 0, x: 0, y: 0 },
      { id: "o_Z", side: 1, rx: 0, ry: 0, x: 0, y: 0 },
    ];
    v.placeChips(places, marks, box, 48, 190, 0.016);
    for (const m of marks) {
      assert.ok(m.x >= box.left - 0.5 && m.x <= box.right + 0.5, `${m.id} chip stays inside horizontal safe box`);
      assert.ok(m.y >= box.top - 0.5 && m.y <= box.bottom + 0.5, `${m.id} chip stays inside vertical safe box`);
    }
    const leftEdge = marks.filter((m) => m.side === -1);
    assert.ok(Math.abs(leftEdge[0].y - leftEdge[1].y) >= 47, "left edge chips do not overlap");
  }

  // 5. Wiring checks: ID-keyed target elements, rendered camera cone args, HUD clearance, and zero transform-lag CSS.
  const fpMain = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "main.js"), "utf8");
  const fpCss = fs.readFileSync(path.join(ROOT, "qb", "fp", "fp.css"), "utf8");
  assert.match(fpMain, /const targetEls = new Map\(\);/, "target chips are keyed by receiver ID so lob holds never shift across pool slots");
  assert.match(fpMain, /inVisionCone\(cam\.yaw, cam\.x, cam\.y, at\.head\[0\], at\.head\[1\], pt, w, hStage\)/, "vision cone uses rendered camera pose");
  assert.match(fpMain, /input\.under\(cx, cy\)/, "canvas click uses chip + 3D body picking");
  assert.match(fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "hud", "tags.js"), "utf8"), /numEl\.hidden = !it\.readTag;/, "non-read route runners hide empty read-number badge");
  assert.match(fpCss, /\.fp-marks\s*\{[^}]*z-index:\s*5;/, "floating marks layer sits above helmet shading and below menus/topbars");
  assert.doesNotMatch(fpCss, /\.fp-mark\.fp-target\s*\{[^}]*transition:[^;]*transform/, "desktop receiver chips move immediately with the 3D picture without transform lag");
  assert.match(fpCss, /\.fp-tgt-num\[hidden\],\s*\.fp-tgt-num:empty\s*\{\s*display:\s*none;\s*\}/, "empty target read badge stays hidden");
});

test("First Person scramble choice and every HUD overlay layer strictly above .fp-marks", () => {
  const fpCss = fs.readFileSync(path.join(ROOT, "qb", "fp", "fp.css"), "utf8");
  const zOf = (selector) => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const m = fpCss.match(new RegExp(`(?:^|\\n)${escaped}\\s*\\{[^}]*z-index:\\s*(\\d+);`));
    assert.ok(m, `${selector} declares an explicit numeric z-index in qb/fp/fp.css`);
    return Number(m[1]);
  };
  const marksZ = zOf(".fp-marks");
  assert.ok(marksZ > 0, ".fp-marks sits above unlayered canvas/helmet elements");

  // Interactive scramble choice (.fp-choice) and every HUD/overlay control that can
  // appear while receiver chips are live must layer strictly above .fp-marks so
  // taps on buttons like "Step up" never fall through to receiver chips underneath.
  const choiceZ = zOf(".fp-choice");
  assert.ok(choiceZ > marksZ, `.fp-choice (z-index ${choiceZ}) layers strictly above .fp-marks (${marksZ})`);

  for (const selector of [
    ".fp-topbar",
    ".fp-yardage",
    ".fp .banner",
    ".fp .toast",
    ".fp-sideline-card",
    ".fp-play",
    ".fp-choice",
    ".fp .radio",
    ".fp .tape-caption",
    ".fp .lower-third",
    ".fp-side",
    ".fp-all22",
    ".fp-bottom",
    ".fp-perf",
    ".fp-drawer",
    ".fp-menu",
  ]) {
    const z = zOf(selector);
    assert.ok(z > marksZ, `${selector} (z-index ${z}) layers strictly above .fp-marks (${marksZ})`);
  }
});

test("First Person and QB1 audible/kill calls immediately supersede active and queued playcall audio", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const [{ createSnapFlow }, { createGameEvents, EV }, { wireSound }, { buildScenario }, { KNOBS }, { createRng }, { CENTER_X }] = await Promise.all([
    load("js/app/snap-flow.js"),
    load("js/app/game-events.js"),
    load("js/app/sound-wiring.js"),
    sim("game.js"),
    sim("knobs.js"),
    sim("rng.js"),
    sim("field.js"),
  ]);

  const log = [];
  const audio = {
    calling: false,
    relaying: false,
    setSituation() {},
    playCall() {
      this.calling = true;
      log.push("playCall");
      return {
        duration: 5.5,
        stop: () => {
          this.calling = false;
          log.push("stopCall");
        },
      };
    },
    stopCall() {
      if (this.calling) {
        this.calling = false;
        log.push("stopCall");
      }
    },
    cutRadio() {
      this.calling = false;
      log.push("cutRadio");
    },
    stopRelay() {
      this.relaying = false;
    },
    stopVoice() {
      log.push("stopVoice");
    },
    stopPlayCall() {
      this.stopCall();
      this.stopRelay();
      this.stopVoice();
    },
    react() {},
    sfx(name) { log.push(`sfx:${name}`); },
    qb: {
      breakHuddle() { log.push("breakHuddle"); return 2.2; },
      mike(n) { log.push(`mike:${n}`); return 1.4; },
      slide(d) { log.push(`slide:${d}`); return 1.1; },
      hut() { log.push("hut"); },
      killWord(w) { log.push(`kill:${w}`); },
      code(w) { log.push(`code:${w}`); },
      hardCount() { log.push("hardCount"); },
      maxProtect() { log.push("maxProtect"); },
      bark() {},
    },
  };

  const events = createGameEvents();
  wireSound(events, audio);
  const radioHidden = [];
  const app = { paused: false, frames: [], replay: null, eventsSeen: 0 };
  const clock = { t: 0, now() { return this.t; }, later: () => 1, cancel() {} };
  const ui = {
    refresh() {}, closeMenu() {}, loading() {}, loaded() {}, gameReady() {}, summary() {},
    snapStarting() {}, snapStarted() {}, bark() {}, banner() {}, shake() {}, cheer() {},
    lowerThird() {}, dots() {}, replayStarted() {}, tape() {},
    radio: { call() {}, relay() {}, said() {}, cut() {}, hide: () => radioHidden.push(true) },
  };
  const flow = createSnapFlow({
    app,
    events,
    oracle: { analyze: async () => null, daily: async () => null },
    prefs: { playbook: "shanahan", terminology: "book", huddleStyle: "standard", fullCall: true, showCall: true },
    savePrefs() {},
    tendencies: { observe() {}, finishDaily() {} },
    dateKey: "2026-12-19",
    ui,
    clock,
  });

  const game = {
    mode: "situation",
    knobs: KNOBS,
    options: { playbook: "shanahan", terminology: "book", analyze: true, snapOptions: OPTIONS },
    stats: { att: 0, comp: 0, yds: 0, td: 0, ints: 0, sacks: 0 },
    snaps: [], index: 0, total: Infinity, runCred: 0.5, formationsUsed: {}, used: {},
  };
  app.game = game;
  const sc = buildScenario(createRng("fp-audible-supersedes"), { down: 2, togo: 8, los: 40, ballX: CENTER_X, quarter: "Q4", clock: "1:10", score: -3 }, KNOBS, { book: "shanahan" });

  // First Person no-huddle snap: coach radio is playing and AT_LINE queued Mike -> Slide.
  flow.startPreparedSnap(game, sc, { huddle: false, playClock: 30 });
  assert.equal(audio.calling, true);
  assert.equal(app.flow.stage, "call");
  assert.equal(flow.act({ type: "audible", concept: app.state.audibles[0] }), true);
  assert.equal(audio.calling, false, "First Person audible stops coach radio immediately");
  assert.equal(app.flow.stage, "line", "First Person flow moves to line immediately");
  assert.equal(radioHidden.length, 1, "radio caption hidden immediately");
  assert.ok(log.includes("stopCall"), "stopped cleanly via stopCall");
  assert.equal(log.includes("cutRadio"), false, "no cutRadio squelch on audible");
  assert.equal(log.at(-1), `code:${app.state.audibleCode}`, "audible code plays immediately after stopping playcall");

  // Pending Mike/Slide timers from AT_LINE must never fire afterwards.
  t.mock.timers.tick(5000);
  assert.equal(log.some((x) => x.startsWith("mike:") || x.startsWith("slide:")), false, "queued Mike/Slide cancelled");

  // Line replay (R) in First Person interrupted by Kill (K / drawer button).
  flow.replayTheCall();
  assert.equal(audio.calling, true);
  assert.equal(flow.act({ type: "kill" }), true);
  assert.equal(audio.calling, false, "kill stops line replay immediately");
  assert.equal(app.flow.lineReplay, false);
  assert.equal(log.includes("cutRadio"), false, "no cutRadio squelch on kill");
  assert.match(log.at(-1), /^kill:/, "kill word plays immediately");

  // Every audible/kill UI and keyboard entry point in both First Person and QB1 routes through flow.act().
  const fpMain = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "main.js"), "utf8");
  const qb1Main = fs.readFileSync(path.join(ROOT, "qb", "js", "main.js"), "utf8");
  assert.match(fpMain, /function act\(cmd\)\s*\{\s*return !!flow\.act\(cmd\);\s*\}/, "FP act forwards to flow.act");
  assert.match(fpMain, /function pickAudible[\s\S]*?act\(\{ type: "audible", concept: k \}\)/, "FP audible menu routes through act");
  assert.match(fpMain, /code === "KeyK"[\s\S]*?act\(\{ type: "kill" \}\)/, "FP KeyK routes through act");
  assert.match(qb1Main, /function pickAudible[\s\S]*?act\(\{ type: "audible", concept: k \}\)/, "QB1 audible menu routes through act");
  assert.match(qb1Main, /code === "KeyK"[\s\S]*?act\(\{ type: "kill" \}\)/, "QB1 KeyK routes through act");
});




test("mouse look holds on the way to the buttons and picks the head up where it was", async () => {
  const v = await fp("view.js");
  const m = v.createMouseLook();
  const look = { yaw: 0, pitch: 0 };
  assert.equal(v.moveMouseLook(m, look, -0.4, 0.1, -20, 2), true);
  assert.ok(Math.abs(look.yaw - 0.4 * v.LOOK_LIMIT) < 1e-9, "the plain mapping steers");
  assert.equal(look.pitch, 0, "no nod through the middle of the picture");
  assert.ok(Math.abs(v.mousePitch(1)) <= v.MOUSE_LOOK.nod);
  const kept = look.yaw;
  for (let i = 1; i <= 12; i++) v.moveMouseLook(m, look, -0.4 + (0.4 * i) / 12, 0.3 + (0.65 * i) / 12, 20, 20);
  assert.ok(Math.abs(look.yaw - kept) < 0.06, `heading for Snap keeps the yaw (${kept} -> ${look.yaw})`);
  const held = look.yaw;
  assert.equal(v.moveMouseLook(m, look, 0.9, 0.9, 40, 0), false, "the dock band holds");
  assert.equal(v.moveMouseLook(m, look, 0.9, 0.6, 0, -30), true);
  assert.equal(look.yaw, held, "coming back up does not jump");
  v.moveMouseLook(m, look, -1, 0, -50, 0);
  assert.ok(Math.abs(look.yaw - v.LOOK_LIMIT) < 1e-9, "the far edge still reaches the limit");
  assert.equal(m.ax, 0, "and restores the plain mapping");
  assert.equal(v.moveMouseLook(m, look, 0.2, 0.8, 5, 5, { nearTarget: true }), true, "a receiver low in the picture can still be followed");
});

test("opening looks and edge cues read only the offense's own progression", async () => {
  const v = await fp("view.js");
  const src = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "view.js"), "utf8");
  const body = src.slice(src.indexOf("export function openingYaw"), src.indexOf("// Getting out of the pocket"));
  assert.doesNotMatch(body, /analysis|bestId|defense|coverage/);
  const main = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "main.js"), "utf8");
  const marks = main.slice(main.indexOf("function placeMarks"), main.indexOf("// The sound follows the game"));
  assert.match(marks, /tags\.chip\(/);
  assert.doesNotMatch(marks, /analysis|bestId/);
  const model = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "hud", "tags-model.js"), "utf8");
  assert.match(model, /m\.cue = !!side/);
  assert.doesNotMatch(model, /analysis|bestId|defense|coverage/);

  const a = (await called("gunTrips", "flood", "cover3")).state;
  const b = (await called("gunTrips", "flood", "cover1")).state;
  const ya = v.openingYaw(a, 390 / 844);
  assert.ok(Math.abs(ya) > 0.1 && Math.abs(ya) <= 1.1, `an upright screen opens toward the first reads (${ya})`);
  assert.ok(Math.abs(ya - v.openingYaw(b, 390 / 844)) < 0.15, "whatever the defense");
  assert.equal(v.openingYaw(a, 16 / 9), 0, "a wide screen keeps an ordinary drop straight");
  const rpo = (await called("gunDoubles", "rpoSlants")).state;
  const yr = v.openingYaw(rpo, 16 / 9);
  assert.ok(Math.abs(yr) > 0.1 && Math.abs(yr) <= 0.45, `an RPO opens partway to its side (${yr})`);
  assert.ok(v.escapeYaw(1) < 0 && v.escapeYaw(-1) > 0, "escaping right turns right");
  assert.equal(v.frontalRush({ yaw: Math.PI / 2 }, Math.PI / 2 + 0.1), true);
  assert.equal(v.frontalRush({ yaw: Math.PI / 2 }, 0), false);
});

test("the upright replay frames the play's footprint; the pre-snap film cam keeps the full width", async () => {
  const v = await fp("view.js");
  const frame = (x, y, phase) => Float32Array.from([0, 0, 0, 0, 0, 0, -1, x, y, 1, phase === 1 ? 1 : 0, phase]);
  const frames = [frame(26, 25, 0), frame(26, 24, 0), frame(22, 30, 1), frame(16, 40, 1), frame(15, 42, 2), frame(14, 46, 3)];
  const film = v.playFootprint(frames, 30, 26);
  assert.equal(film.release, 2);
  assert.equal(film.arrive, 4);
  assert.equal(film.caught, true);
  assert.equal(v.playFootprint([], 30, 26), null);
  const s = { los: 30, ballX: 26, phase: "live", ball: { x: 20, y: 34 }, byId: {} };
  const at = (ctx) => {
    const view = v.createView();
    view.mode = "sky";
    return v.updateView(view, s, ctx, 0);
  };
  const aspect = 390 / 844;
  const wide = at({ aspect });
  const tight = at({ aspect, film });
  assert.equal(wide.z, v.skyFrame(aspect).height);
  assert.ok(tight.z < wide.z * 0.75 && tight.x < 26.67, "closer in, over the side the play went");
  assert.equal(at({ aspect: 16 / 9, film }).z, at({ aspect: 16 / 9 }).z, "wide screens are unchanged");
  assert.ok(at({ aspect: 16 / 9, under: 0.22 }).pitch < at({ aspect: 16 / 9 }).pitch, "room is left for the slab");
});

test("a thrown ball grows into its flight size and is true size again on arrival", async () => {
  const { flightScale } = await fp("view.js");
  const s = (t) => ({ t, ball: { state: "air", T: 1.2, releaseT: 2 } });
  assert.equal(flightScale(s(2)), 1);
  assert.equal(flightScale(s(2.6)), 1.5);
  assert.ok(Math.abs(flightScale(s(3.2)) - 1) < 1e-9);
  let prev = 1;
  for (let i = 0; i <= 72; i++) {
    const k = flightScale(s(2 + i / 60));
    assert.ok(Math.abs(k - prev) < 0.06);
    prev = k;
  }
  assert.equal(flightScale({ t: 1, ball: { state: "held" } }), 1);
});

test("the expanded play card adds drop, protection and count, never the kill", async () => {
  const { createPlayCard, playDiagram, layoutCardMarkers } = await fp("play-card.js");
  const card = createPlayCard();
  assert.equal(card.expanded, false);
  card.hold(true);
  assert.equal(card.expanded, true);
  card.hold(false);
  card.expand();
  assert.equal(card.expanded, true);
  card.open();
  assert.equal(card.expanded, false, "each snap starts compact");
  const { state } = await daily();
  const d = playDiagram(state, null);
  assert.ok(d.facts.some(([k]) => k === "Drop"));
  const kill = d.words.find((w) => w.kind === "kill");
  if (kill) assert.ok(!d.facts.some(([, val]) => val === kill.text));
  const cut = playDiagram({ ...state, headsetCut: true }, null);
  assert.deepEqual(cut.facts.map(([k]) => k), ["Drop"], "what the radio cut stays cut");
  for (const [f, c] of [["gunBunch", "flood"], ["iPro", "paBoot"], ["ucDoubles", "drive"]]) {
    const { nodes } = layoutCardMarkers(playDiagram((await called(f, c)).state, null), 1.35);
    for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) assert.ok(Math.hypot(nodes[i].x - nodes[j].x, nodes[i].y - nodes[j].y) > 22, `${f}: compact markers stay apart`);
  }
});

test("keyboard, sound and menu wiring of the broadcast pass", async () => {
  const main = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "main.js"), "utf8");
  assert.match(main, /addEventListener\("keydown", \(ev\) => \{\s*\/\/[^\n]*\n\s*if \(ev\.ctrlKey \|\| ev\.metaKey \|\| ev\.altKey\) return;/, "browser shortcuts never reach the game");
  assert.match(main, /audio\.setPaused\?\.\(paused\)/);
  assert.match(main, /audio\.setFocus\?\.\(focus\)/);
  assert.match(main, /audio\.qb\.hut\(\{ first: false \}\)/);
  assert.match(resultSrc("result-model.js"), /explain\(g\.why /, "the slab reuses the grade's own reason");
  assert.match(main, /Scramble: "E"/, "the Scramble button shows the key that opens it");
  assert.match(main, /Slide: "Space"/, "and Slide shows Space");
  assert.match(main, /function pictureLost\(\) \{[^}]*clearWasd\(true\);/, "a lost context lets go of the movement keys");
  const { snapshotDaily } = await fp("resume.js");
  const snap = { concept: "Slant-Flat", called: "Dragon", result: { kind: "complete", yards: 5 }, grade: { play: 0 } };
  const saved = snapshotDaily({ mode: "daily", index: 1, total: 5, snaps: [snap], options: { playbook: "mccarthy" } }, "2026-12-28");
  assert.equal(saved.snaps[0].called, "Dragon");
});

test("the quality scaler keeps a sharp picture on a capped frame rate and still steps down when that helps", async () => {
  const { createGovernor } = await fp("perf.js");
  const feed = (g, ms, gap) => {
    for (let t = 0; t < ms; ) {
      const d = typeof gap === "function" ? gap(g.level) : gap;
      g.tick(d);
      t += d;
    }
  };
  for (const cap of [22.2, 33.3]) {
    const g = createGovernor({ levels: 8 });
    feed(g, 20000, cap);
    assert.equal(g.level, 0, `frames held at ${cap} ms keep full quality`);
    feed(g, 3000, 16.7);
    feed(g, 4000, (l) => Math.max(16.7, 32 - 8 * l));
    assert.equal(g.level, 2, "once the cap lifts, a costly picture is lowered again");
  }
  const vsync = createGovernor({ levels: 8 });
  feed(vsync, 6000, (l) => (l < 2 ? 33.3 : 16.7));
  assert.equal(vsync.level, 2, "a drop that pays off on its second step is kept");
  const back = createGovernor({ levels: 8 });
  feed(back, 2000, 16.7);
  feed(back, 8000, 45);
  assert.equal(back.level, 7);
  feed(back, 20000, 16.7);
  assert.equal(back.level, 0, "every level comes back within 20 s");
  const crawl = createGovernor({ levels: 8 });
  feed(crawl, 6000, 333);
  assert.equal(crawl.level, 7, "a steady 3 fps is not mistaken for tab switches");
  const main = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "main.js"), "utf8");
  assert.match(main, /picture\.onLost\(pictureLost\)/, "a lost context is not reported as a missing WebGL");
  assert.doesNotMatch(main, /canvas\.addEventListener\("/, "canvas listeners follow the rebuilt canvas");
});

test("every live-dock button keeps a readable label on desktop and touch", () => {
  const css = fs.readFileSync(path.join(ROOT, "qb", "fp", "fp.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const main = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "main.js"), "utf8");
  const live = main.slice(main.indexOf('} else if (s.phase === "live") {\n    const can = pocketMoves(s);'), main.indexOf('bottomEl.classList.toggle("has-primary", hasPrimary)'));
  const buttons = [...live.matchAll(/btn\("([^"]+)", null, \(\) => .*?(?:, "(\w+)")?\)\);/g)].map((m) => [m[1], m[2] || ""]);
  assert.deepEqual(buttons.map((b) => b[0]).sort(), ["Give", "Keep", "Run", "Scramble", "Set feet", "Slide", "Throw away"]);
  buttons.push(["Film", "fp-cam"]);

  const tokens = Object.fromEntries([...css.slice(css.indexOf("body.fp {"), css.indexOf("}", css.indexOf("body.fp {"))).matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2]]));
  const rgba = (v) => {
    const t = v.replace(/var\((--[\w-]+)\)/, (_, k) => tokens[k]);
    if (t[0] === "#") return [1, 3, 5].map((i) => parseInt(t.slice(i, i + 2), 16)).concat(1);
    const n = t.match(/[\d.]+/g).map(Number);
    return [n[0], n[1], n[2], n[3] ?? 1];
  };
  const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3]));
  const lum = (c) => c.slice(0, 3).map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
  const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);

  // The dock's button rules, cascaded by specificity and then order.
  const rules = [];
  for (const [, sels, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const decl = Object.fromEntries([...body.matchAll(/(?:^|;)\s*(color|background):\s*([^;]+)/g)].map((m) => [m[1], m[2].trim()]));
    if (!decl.color && !decl.background) continue;
    for (const sel of sels.split(/,(?![^(]*\))/).map((x) => x.trim())) {
      if (!/^\.fp(\.touch)? ((\.fp-stage )?\.fp-bottom(\.fp-live)? \.dock )?\.btn[\w.:(), -]*$/.test(sel)) continue;
      const last = sel.slice(sel.lastIndexOf(".btn"));
      const weight = (sel.replace(/:not\([^)]*\)/, ".x").match(/[.:][\w-]+/g) || []).length;
      rules.push({ sel, last, weight, decl });
    }
  }
  const paint = (cls, touch, hover) => {
    const out = {};
    const hits = rules.filter(({ sel, last }) => {
      if (!touch && sel.includes(".touch")) return false;
      if (!hover && last.includes(":hover")) return false;
      const not = (last.match(/:not\(([^)]*)\)/) || [, ""])[1].split(",").map((x) => x.trim().slice(1)).filter(Boolean);
      const need = last.replace(/:not\([^)]*\)|:hover/g, "").split(".").slice(2);
      return need.every((c) => c === cls) && !not.includes(cls);
    });
    for (const r of hits.sort((a, b) => a.weight - b.weight)) Object.assign(out, r.decl);
    return out;
  };
  for (const [label, cls] of buttons) {
    for (const touch of [false, true]) {
      for (const hover of [false, true]) {
        const { color, background } = paint(cls, touch, hover);
        assert.ok(color && background, `${label} has its own colors`);
        for (const field of [[0, 0, 0], [255, 255, 255]]) {
          const c = ratio(rgba(color), over(rgba(background), field));
          assert.ok(c >= 4.5, `${label} (${touch ? "touch" : "desktop"}${hover ? ", hover" : ""}) contrast ${c.toFixed(1)}`);
        }
      }
    }
  }
});

test("the sideline camera keeps clear of the chains and the down marker across the whole field", async () => {
  const { sidelineCamera, angleDiff } = await fp("view.js");
  const { chainSpots, CHAINS } = await import("../qb/js/gameday/sideline.js");
  // Half the width of the picture on a 21:9 screen.
  const reach = Math.atan(Math.tan((33 * Math.PI) / 180) * (21 / 9));
  for (let los = 1; los <= 99; los++) {
    for (const togo of [1, 5, 10, 15, 25]) {
      const at = chainSpots({ los, togo, down: 1 });
      const home = [[-CHAINS.off, at.front], [-(CHAINS.off - CHAINS.nearer), at.box]];
      const road = [[at.x, at.back], [at.x, at.front], [at.boxX, at.box]];
      road.push([at.x + CHAINS.behind, at.back - CHAINS.beside], [at.boxX + CHAINS.behind, at.box + CHAINS.beside], [at.x + CHAINS.behind, at.front + CHAINS.beside]);
      for (const [away, spots] of [[false, home], [true, road]]) {
        const c = sidelineCamera(away, los, {}, togo);
        assert.ok(c.y <= 62, "near enough the middle to see the board");
        for (const [x, y] of spots) {
          const d = Math.hypot(x - c.x, y - c.y);
          const seen = Math.abs(angleDiff(c.yaw, Math.atan2(y - c.y, x - c.x))) < reach;
          assert.ok(d > 3 && !(seen && d < 11), `los ${los}, ${togo} to go, ${away ? "road" : "home"}: a marker ${d.toFixed(1)} yd from the camera`);
        }
      }
    }
  }
  assert.deepEqual(sidelineCamera(false, 56), sidelineCamera(false, 56, {}, 10));
  const main = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "main.js"), "utf8");
  assert.match(main, /sidelineCamera\([^;]*cam, ser \? ser\.togo : s\.togo\)/, "the camera knows where the sticks are");
});

test("the gliding view leaves his aim alone and turns gently after the throw", async () => {
  const v = await fp("view.js");
  const { state, command, step } = await called("gunDoubles", "texas");
  const look = { yaw: 0, pitch: 0 };
  const base = () => ({ eye: [state.qb.x, state.qb.y, 1.8], qbX: 0, qbY: 0, look, mouseLook: true, ball: [0, 0, 0], deadFor: 0, calm: true });
  const [a, b, ca, cb] = [v.createView(), v.createView(), base(), { ...base(), glide: true, lead: 0, softLook: true }];
  // The ball goes to the read furthest from where he is looking, so the view has a turn to make.
  const offLook = (rd) => {
    const p = state.byId[rd.id];
    return Math.abs(v.angleDiff(Math.PI / 2 + 0.7, Math.atan2(p.y - state.qb.y, p.x - state.qb.x)));
  };
  for (let i = 0; i < 400 && state.phase === "live"; i++) {
    if (i === 90) command(state, { type: "throw", id: state.reads.reduce((far, rd) => (offLook(rd) > offLook(far) ? rd : far)).id });
    step(state);
    look.yaw = Math.min(0.7, i * 0.03);
    look.pitch = -0.1;
    for (const c of [ca, cb]) {
      c.eye = [state.qb.x, state.qb.y, 1.8 + (i > 30 ? 0.1 : 0)];
      c.ball = [state.ball.x || 0, state.ball.y || 0, state.ball.z || 0];
    }
    if (state.phase !== "live") break;
    v.updateView(a, state, ca, 1 / 60);
    v.updateView(b, state, cb, 1 / 60);
    assert.deepEqual([b.yaw, b.pitch, b.z], [a.yaw, a.pitch, a.z], "the aim reads the same view");
  }
  assert.equal(state.phase, "air");
  const start = v.cameraOf(b, 0, {}).yaw;
  const firstA = (v.updateView(a, state, ca, 1 / 60), Math.abs(a.yawRate));
  const camB = v.cameraOf(v.updateView(b, state, cb, 1 / 60), 0, {});
  assert.ok(firstA > 0.5);
  assert.ok(Math.abs(camB.yaw - start) * 60 < firstA / 2, "the turn gathers speed");
  for (let i = 0; i < 60; i++) {
    v.updateView(a, state, ca, 1 / 60);
    v.updateView(b, state, cb, 1 / 60);
  }
  assert.ok(Math.abs(v.angleDiff(a.yaw, b.yaw)) < 0.02, "and arrives");
});

test("the quality scaler earns its way back up in play", async () => {
  const { createGovernor } = await fp("perf.js");
  const g = createGovernor({ levels: 7 });
  const feed = (ms, live, gap) => {
    for (let t = 0; t < ms; t += 16.7) g.tick(typeof gap === "function" ? gap(g.level) : gap, live);
  };
  feed(3000, false, 16.7);
  feed(5000, true, (l) => (l < 1 ? 28 : 16.7));
  assert.equal(g.level, 1);
  feed(15000, false, 16.7);
  assert.equal(g.level, 1, "quiet frames between plays don't bring it back");
  feed(12000, true, 16.7);
  assert.equal(g.level, 1, "it waits for the whistle");
  g.tick(16.7, false);
  assert.equal(g.level, 0);
});

test("the mouse taking over a softened look drops the softening", async () => {
  const v = await fp("view.js");
  const { state } = await daily();
  const { step } = await snapIt(state);
  for (let i = 0; i < 60; i++) step(state);
  const run = (takeover, keep = false) => {
    const look = { yaw: 0, pitch: 0 };
    const view = v.createView();
    const ctx = { eye: [state.qb.x, state.qb.y, 1.8], qbX: 0, qbY: 0, look, mouseLook: true, ball: [0, 0, 0], deadFor: 0, calm: true, glide: true, lead: 0, softLook: true };
    const off = [];
    for (let i = 0; i < 60; i++) {
      if (i) look.yaw = i < 20 || (takeover && i > 20) ? i * 0.03 : 19 * 0.03 + 0.003;
      ctx.softLook = i < 20 || keep;
      off.push(Math.abs(v.cameraOf(v.updateView(view, state, ctx, 1 / 60), 0, {}).yaw - view.yaw));
    }
    return off;
  };
  const taken = run(true);
  const left = run(false);
  assert.ok(taken[19] > 0.02, "softened before");
  assert.ok(taken[35] < 0.001 && taken[59] < 0.001, "direct within a quarter second");
  assert.deepEqual(left.slice(0, 24), run(false, true).slice(0, 24), "left alone, the turn finishes softly");
  const main = fs.readFileSync(path.join(ROOT, "qb", "fp", "js", "main.js"), "utf8");
  assert.match(main, /viewCtx\.softLook = [^;]*"touch"\);/);
});

test("a short throw well outside the picture comes into view soon and without a kick", async () => {
  const v = await fp("view.js");
  const { state } = await daily();
  const { command, step } = await snapIt(state);
  for (let i = 0; i < 400 && state.phase === "live"; i++) {
    if (i === 90) command(state, { type: "throw", id: state.reads[state.reads.length - 1].id });
    step(state);
  }
  assert.equal(state.phase, "air");
  const eye = [state.qb.x, state.qb.y, 1.8];
  const to = Math.atan2(state.ball.target.y - eye[1], state.ball.target.x - eye[0]);
  const aspect = 390 / 844;
  const half = Math.atan(Math.tan((v.lensFor(66, aspect) * Math.PI) / 360) * aspect);
  const thrown = { ...state, ball: { ...state.ball, T: 0.5 } };
  const swing = (glide) => {
    const view = v.createView();
    const ctx = { eye, qbX: 0, qbY: 0, look: { yaw: to - 1.1 - Math.PI / 2, pitch: 0 }, mouseLook: true, ball: [state.ball.x, state.ball.y, state.ball.z], deadFor: 0, calm: true, aspect, glide, lead: 0, softLook: false };
    v.updateView(view, { ...state, phase: "live" }, ctx, 1 / 60);
    let seen = Infinity;
    let kick = 0;
    let was = 0;
    for (let i = 1; i <= 60; i++) {
      v.updateView(view, thrown, ctx, 1 / 60);
      kick = Math.max(kick, Math.abs(view.yawRate - was));
      was = view.yawRate;
      if (seen === Infinity && Math.abs(v.angleDiff(view.yaw, to)) < half) seen = i / 60;
    }
    return { seen, kick };
  };
  const [plain, glide] = [swing(false), swing(true)];
  assert.ok(glide.seen <= 0.16, `in view after ${glide.seen} s`);
  assert.ok(glide.kick < plain.kick / 2, `kick ${glide.kick} against ${plain.kick}`);
});

test("on a 120 Hz screen the quality scaler keeps the top level while 60 fps holds", async () => {
  const { createGovernor } = await fp("perf.js");
  const run = (cost) => {
    const g = createGovernor({ levels: 8 });
    for (let i = 0; i < 240; i++) g.tick(8.33, false);
    let owed = 0;
    for (let t = 0; t < 30000; ) {
      owed += Math.max(8.33, cost * (1 - 0.2 * g.level));
      const n = Math.floor(owed / 8.33 + 1e-9);
      owed -= n * 8.33;
      t += n * 8.33;
      g.tick(n * 8.33, t % 10000 < 6000);
    }
    return g.level;
  };
  assert.equal(run(13), 0);
  assert.equal(run(16), 0);
  assert.equal(run(24), 1, "below 50 fps it still steps down");
});
