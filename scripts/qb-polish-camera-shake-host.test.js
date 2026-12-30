// How the page carries the helmet camera's body motion: what stays out of
// its decisions, what a faulty model costs, and the setting.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { command, mikeCandidates, step } from "../qb/js/sim/engine.js";
import { THREE, carried } from "../qb/js/gameday/world.js";
import { resolveTheme } from "../qb/js/render/teams.js";
import { createPicture } from "../qb/fp/js/picture.js";
import { nextGate, createNextPicture } from "../qb/fp/js/picture-next.js";
import * as v from "../qb/fp/js/view.js";
import { createShake, stepShake, shakeLeft, CHANNELS } from "../qb/fp/js/camera/shake.js";
import { createStill } from "../qb/fp/js/camera/shake-still.js";
import { createShakeSetting, SHAKE_ID } from "../qb/fp/js/camera/shake-setting.js";
import { setSetting, settingValue, restoreSetting, settingGroups } from "../qb/fp/js/menus/settings.js";
import { defaultOf, knownFor } from "../qb/fp/js/menus/options.js";
import { DT, snap, play, camera, see } from "./qb-camera-plays.js";

const fake = (more = {}) => {
  const qb = { id: "q", x: 20, y: 30, vx: 0, vy: 0 };
  return { phase: "live", t: 2, qb, qbSet: true, ball: { state: "held" }, offense: [qb], defense: [{ id: "d", x: 20, y: 33 }], events: [], pressure: { ttc: 9 }, drop: { setTime: 1 }, ...more };
};
const view = () => ({ mode: "helmet", x: 20, y: 30, z: 1.8, yaw: Math.PI / 2, pitch: 0, roll: 0, fov: 66 });
const model = (step) => () => ({ reset() {}, step });
const push = model((i, out) => { for (const c of CHANNELS) out[c] = 1; });

// A camera whose host runs `make`.
function driven(make, more = {}) {
  const c = camera("helmet", { shake: "full", ...more });
  const set = WeakMap.prototype.set;
  let feel = null;
  WeakMap.prototype.set = function (k, val) { if (k === c.view && val && "body" in val) feel = val; return set.call(this, k, val); };
  c.start = (s) => {
    try { v.updateView(c.view, s, see(c.ctx, s), DT); } finally { WeakMap.prototype.set = set; }
    feel.body = createShake(make);
    stepShake(feel.body, c.view, s, c.ctx, DT, true);
    return feel.body;
  };
  return c;
}
const quiet = (fn) => {
  const error = console.error;
  let n = 0;
  console.error = () => n++;
  try { fn(); } finally { console.error = error; }
  return n;
};

test("decisions read the camera as it is with the shake off", () => {
  const s = snap("2026-12-28", "shanahan");
  const on = driven(push), off = camera("helmet", { shake: "off" });
  on.start(s);
  v.updateView(off.view, s, see(off.ctx, s), DT);
  const still = createStill(), cam = {};
  let held = 0;
  play(s, [on, off], { after: 20, act: () => { if (s.phase === "live" && s.t > 1.2 && !s.scramble) command(s, { type: "run", decidedAt: s.t }); }, each: () => {
    Object.assign(cam, on.cam);
    assert.ok(still.hold(on.view, cam, on.ctx.aspect));
    assert.deepEqual(cam, off.cam);
    still.release();
    assert.deepEqual(cam, on.cam);
    assert.equal(still.hold(off.view, off.cam, off.ctx.aspect), false);
    held++;
  } });
  assert.ok(held > 60);
  v.stopShake(on.view);
  assert.equal(v.shaking(on.view), false);
});

test("the page decides and places the HUD from that camera, and tags from the drawn one", () => {
  const main = fs.readFileSync(new URL("../qb/fp/js/main.js", import.meta.url), "utf8");
  const at = (t) => { const i = main.indexOf(t); assert.ok(i > 0, t); return i; };
  const hold = at("stillCam.hold("), free = at("stillCam.release()");
  assert.ok(main.lastIndexOf("picture.aim(cam);", hold) > at("cameraOf(view, now"));
  assert.ok(hold < at("const hideQb =") && free > at("app.qbHidden = hideQb;") && free < at("placeMarks(labels"));
  assert.match(main, /cameraOf\(view, 0, c, aspect, true\)/);
  assert.match(main, /createShakeSetting\(\{[^}]*changed:/);
});

test("a model that throws is dropped and the older weight returns", () => {
  const s = fake(), w = view(), ctx = { shake: "full" };
  let calls = 0;
  const h = createShake(model((i, out) => { out.pitch = 0.01; if (++calls > 3) throw new Error("no"); }));
  const told = quiet(() => {
    stepShake(h, w, s, ctx, DT, true);
    for (let k = 0; k < 10; k++) stepShake(h, w, s, ctx, DT, false);
    stepShake(h, w, s, ctx, DT, true);
  });
  assert.equal(told, 1);
  assert.equal(calls, 4);
  assert.equal(h.live, false);
  assert.equal(h.i.s, null);
  assert.equal(shakeLeft(h), 1);
  for (const c of CHANNELS) assert.equal(h.out[c], 0);
  quiet(() => {
    const b = createShake(() => ({ reset() { throw new Error("no"); }, step() {} }));
    stepShake(b, w, s, ctx, DT, true);
    stepShake(b, w, s, ctx, DT, false);
    assert.equal(b.live, false);
  });
});

test("the walk up from the huddle reads as a walk", () => {
  const s = fake({ phase: "presnap", t: 1 }), w = view(), ctx = { shake: "full" };
  const h = createShake(push);
  stepShake(h, w, s, ctx, DT, true);
  s.qb.vy = 13;
  for (let k = 0; k < 60; k++) stepShake(h, w, s, ctx, DT, false);
  assert.ok(h.i.speed > 1 && h.i.speed <= 2.5 + 1e-9);
  assert.ok(Math.abs(h.i.ahead - h.i.speed) < 1e-9);
  assert.ok(h.i.effort < 0.35);
  assert.equal(s.qb.vy, 13);
  s.phase = "live";
  s.t = DT;
  stepShake(h, w, s, ctx, DT, false);
  assert.equal(h.i.speed, 13);
});

test("the setting shows what was asked for, and restoring it follows the device again", () => {
  const calm = { matches: false, addEventListener(_, f) { this.f = f; } };
  let heard = 0;
  const set = createShakeSetting({ calm, asked: "off", changed: () => heard++ });
  const def = () => settingGroups().flatMap((g) => g.items).find((d) => d.id === SHAKE_ID);
  const k = knownFor(def());
  for (const o of def().options) assert.ok(k.says[o.value].length < 70, o.value);
  assert.equal(settingValue(SHAKE_ID), "off");
  setSetting(SHAKE_ID, "full");
  assert.equal(set.level(), "full");
  assert.equal(heard, 1);
  setSetting(SHAKE_ID, "reduced");
  restoreSetting(SHAKE_ID, defaultOf(def()));
  assert.equal(set.level(), "full");
  calm.matches = true;
  calm.f();
  assert.equal(set.level(), "off");
  assert.equal(heard, 4);
  // Off keeps the older motion, so neither text calls it the steadiest.
  assert.equal(k.says.off, "Turns this motion off.");
  assert.match(def().about, /Off turns this motion off\.$/);
  assert.doesNotMatch(`${k.says.off} ${def().about}`, /steadi/i);
});

// A world that draws nothing but carries the camera with the eye and
// answers screen() and ground() as both renderers do.
const W = 1280, H = 720;
function lensWorld(far = 1700) {
  const p = new THREE.Vector3();
  let ready = false;
  const w = {
    lens: null,
    get isReady() { return ready; },
    prepare() { ready = true; return Promise.resolve(); },
    camera({ fov, near }) { return new THREE.PerspectiveCamera(fov, 1, near, far); },
    resize() {}, setQuality() {}, onLost() {}, dispose() {}, retryPlayers() {}, gpu: () => "",
    stats: () => ({ players: { ready, error: "" } }),
    draw(f, c) {
      w.lens = c;
      c.aspect = W / H;
      c.updateProjectionMatrix();
      const to = carried([c.position.x, c.position.y], f.eye, [f.eye[0] + 0.05, f.eye[1] + 0.1]);
      if (to) c.position.set(to[0], to[1], c.position.z);
      c.updateMatrixWorld(true);
      return { players: new Map(), ball: null };
    },
    screen(c, x, y, z) {
      p.set(x, y, z).applyMatrix4(c.matrixWorldInverse);
      const depth = -p.z;
      if (depth < c.near) return null;
      p.applyMatrix4(c.projectionMatrix);
      return { x: (p.x * 0.5 + 0.5) * W, y: (0.5 - p.y * 0.5) * H, depth };
    },
    ground(c, sx, sy) {
      p.set((sx / W) * 2 - 1, 1 - (sy / H) * 2, 0.5).unproject(c);
      const dz = p.z - c.position.z;
      if (dz >= -1e-4) return null;
      const t = -c.position.z / dz;
      return { x: c.position.x + (p.x - c.position.x) * t, y: c.position.y + (p.y - c.position.y) * t };
    },
  };
  return w;
}
const theme = resolveTheme({ team: "PIT", opponent: "TEN", kickoff: "dusk", weather: "clear" });
async function mounted(kind) {
  const world = lensWorld(kind === "new" ? 1200 : 1700);
  if (kind === "old") return { world, picture: createPicture({}, { world }) };
  const m = new Map();
  const gate = nextGate("?gfx=new", { device: { side: 900, memory: 8, webgl: true, hardware3d: true, halfFloat: true }, storage: { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }, load: () => ({ createWorld: () => world }) });
  const picture = createNextPicture({}, {}, { gate, mount: () => world, quality: () => "auto", swap: () => ({}), onSwap() {} });
  await picture.prepare(theme);
  assert.ok(picture.isNew);
  return { world, picture };
}

// steerEyesFromSky as the page has it.
const mainSrc = fs.readFileSync(new URL("../qb/fp/js/main.js", import.meta.url), "utf8");
const steerSrc = mainSrc.slice(mainSrc.indexOf("const SKY_AIM_PX"), mainSrc.indexOf("// ---------------------------------------------------------------- at the line"));
function steer(s, { picture, stillCam, players = new Map(), marks = [] }, x, y) {
  const app = { mouse: { nx: (x / W) * 2 - 1, ny: (y / H) * 2 - 1 }, visibleTargets: marks, aimMikeId: null };
  let sent = null;
  const env = { app, picture, stillCam, tagFrame: { players }, stage: { clientWidth: W, clientHeight: H }, mikeCandidates, nearestMark: v.nearestMark, holdThrow: null, input: { choose: (_, o) => o.aimed }, command: (_, c) => (sent = c), clamp: (n, a, b) => Math.min(b, Math.max(a, n)), FIELD_WIDTH: 53.33 };
  new Function(...Object.keys(env), `${steerSrc}\nreturn steerEyesFromSky;`)(...Object.values(env))(s);
  return sent || app.aimMikeId;
}

for (const kind of ["old", "new"]) {
  test(`the frame after leaving the helmet reads the unshaken camera (${kind} renderer)`, async () => {
    const s = snap("2026-12-28", "shanahan");
    const on = driven(push), off = camera("helmet", { shake: "off" });
    on.start(s);
    v.updateView(off.view, s, see(off.ctx, s), DT);
    const A = { ...(await mounted(kind)), stillCam: createStill(), cam: {} };
    const B = { ...(await mounted(kind)), stillCam: createStill(), cam: {} };
    const frame = (R, c) => {
      v.cameraOf(c.view, 0, R.cam, c.ctx.aspect);
      R.stillCam.forget();
      R.picture.aim(R.cam);
      R.stillCam.hold(c.view, R.cam, c.ctx.aspect);
      R.picture.draw({ state: s, theme, eyes: s.qb.id, eye: [off.view.x, off.view.y] });
      R.stillCam.release();
    };
    for (let i = 0; i < 90; i++) {
      if (i === 40) command(s, { type: "run", decidedAt: s.t });
      step(s);
      for (const c of [on, off]) v.updateView(c.view, s, see(c.ctx, s), DT);
      frame(A, on);
      frame(B, off);
    }
    assert.equal(s.phase, "live");
    assert.ok(Math.abs(A.world.lens.position.y - A.cam.y - 0.1) < 1e-9, "carried");
    const before = Array.from(A.world.lens.matrixWorld.elements);

    on.view.mode = off.view.mode = "sky";
    assert.equal(v.shaking(on.view), false);
    assert.equal(B.stillCam.lens(B.picture), B.picture, "with shake off the picture itself answers");
    const lens = A.stillCam.lens(A.picture);
    assert.notEqual(lens, A.picture);
    const near = (a, b) => assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 1e-6, `${a.x},${a.y} vs ${b.x},${b.y}`);
    const ahead = [s.qb.x + 3, s.qb.y + 12, 2];
    near(lens.ground(W / 2, H * 0.6), B.picture.ground(W / 2, H * 0.6));
    near(lens.screen(...ahead), B.picture.screen(...ahead));
    const shaken = A.picture.screen(...ahead), calm = B.picture.screen(...ahead);
    assert.ok(Math.hypot(shaken.x - calm.x, shaken.y - calm.y) > 5);
    assert.deepEqual(Array.from(A.world.lens.matrixWorld.elements), before, "the drawn camera is left alone");

    const live = { ...s, qbRunner: false, throwQueue: null, ball: { state: "held" } };
    let differed = 0;
    for (let k = 0; k < 40; k++) {
      const x = 300 + k * 17, y = H * 0.55 + k * 3;
      const want = steer(live, B, x, y);
      assert.equal(want.type, "look");
      assert.deepEqual(steer(live, A, x, y), want);
      if (JSON.stringify(steer(live, { ...A, stillCam: createStill() }, x, y)) !== JSON.stringify(want)) differed++;
    }
    assert.ok(differed > 0, "the shake alone would have moved the look");

    // A pointer just inside reach of the unshaken tag, on the side away from the shaken one.
    const d = Math.hypot(calm.x - shaken.x, calm.y - shaken.y);
    const px = calm.x + ((calm.x - shaken.x) / d) * 62, py = calm.y + ((calm.y - shaken.y) / d) * 62;
    const players = new Map([["r", { head: ahead }]]);
    const markA = { id: "r", x: shaken.x, y: shaken.y }, markB = { id: "r", x: calm.x, y: calm.y };
    const listB = [markB];
    assert.equal(B.stillCam.marks(listB, B.picture, B.picture, players), listB);
    assert.deepEqual(steer(live, { ...B, players, marks: listB }, px, py), { type: "look", id: "r" });
    assert.deepEqual(steer(live, { ...A, players, marks: [markA] }, px, py), { type: "look", id: "r" });
    assert.deepEqual(markA, { id: "r", x: shaken.x, y: shaken.y }, "the drawn tag stays");

    const pre = { ...s, phase: "presnap", mikeId: null };
    const man = mikeCandidates(pre).find((m) => B.picture.screen(m.x, m.y, 1.1));
    const m0 = B.picture.screen(man.x, man.y, 1.1), m1 = A.picture.screen(man.x, man.y, 1.1);
    const md = Math.hypot(m0.x - m1.x, m0.y - m1.y);
    const mx = m0.x + ((m0.x - m1.x) / md) * 62, my = m0.y + ((m0.y - m1.y) / md) * 62;
    assert.ok(steer(pre, B, mx, my));
    assert.equal(steer(pre, A, mx, my), steer(pre, B, mx, my));

    // Once the film camera is drawn, or any other, the picture answers again.
    frame(A, on);
    assert.equal(A.stillCam.lens(A.picture), A.picture);
    on.view.mode = "helmet";
    frame(A, on);
    assert.notEqual(A.stillCam.lens(A.picture), A.picture);
    A.stillCam.forget();
    assert.equal(A.stillCam.lens(A.picture), A.picture);
    A.picture.dispose();
    B.picture.dispose();
  });
}

test("every frame the page draws forgets the last kept camera", () => {
  const from = mainSrc.indexOf("function draw(s, now");
  const at = mainSrc.indexOf("stillCam.forget();", from);
  assert.ok(from > 0 && at > from && at < mainSrc.indexOf("picture.aim(cam);", from));
});
