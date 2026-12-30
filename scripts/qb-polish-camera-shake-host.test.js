// How the page carries the helmet camera's body motion: what stays out of
// its decisions, what a faulty model costs, and the setting.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { command } from "../qb/js/sim/engine.js";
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
  const warn = console.warn;
  let n = 0;
  console.warn = () => n++;
  try { fn(); } finally { console.warn = warn; }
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
  const warned = quiet(() => {
    stepShake(h, w, s, ctx, DT, true);
    for (let k = 0; k < 10; k++) stepShake(h, w, s, ctx, DT, false);
    stepShake(h, w, s, ctx, DT, true);
  });
  assert.equal(warned, 1);
  assert.equal(calls, 4);
  assert.equal(h.live, false);
  assert.equal(h.i.s, null);
  assert.equal(shakeLeft(h), 1);
  for (const c of CHANNELS) assert.equal(h.out[c], 0);
  quiet(() => {
    for (const make of [() => { throw new Error("no"); }, () => ({ reset() { throw new Error("no"); }, step() {} })]) {
      const b = createShake(make);
      stepShake(b, w, s, ctx, DT, true);
      stepShake(b, w, s, ctx, DT, false);
      assert.equal(b.live, false);
    }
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
});
