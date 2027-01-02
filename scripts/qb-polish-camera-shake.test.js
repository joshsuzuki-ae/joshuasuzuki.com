// The helmet camera's body motion (qb/fp/js/camera/shake.js).
import test from "node:test";
import assert from "node:assert/strict";
import { command } from "../qb/js/sim/engine.js";
import * as v from "../qb/fp/js/view.js";
import { createShake, stepShake, shakeOn, shakePhase, CHANNELS, SHAKE_LIMITS, SHAKE_LEVELS } from "../qb/fp/js/camera/shake.js";
import { createShakeSetting, SHAKE_ID } from "../qb/fp/js/camera/shake-setting.js";
import { setSetting, settingGroups } from "../qb/fp/js/menus/settings.js";
import { defaultOf } from "../qb/fp/js/menus/options.js";
import { DT, KEYS, snap, play, camera } from "./qb-camera-plays.js";

const run = (s) => { if (s.phase === "live" && s.t > 1.2 && !s.scramble) command(s, { type: "run", decidedAt: s.t }); };
const gap = (a, b) => Math.max(...KEYS.map((k) => Math.abs(a[k] - b[k])));

test("the view is untouched and Off is the camera without it", () => {
  const s = snap("2026-12-28", "shanahan");
  const plain = camera(), off = camera("helmet", { shake: "off" }), full = camera("helmet", { shake: "full" });
  let most = 0;
  play(s, [plain, off, full], { act: run, each: () => {
    assert.deepEqual({ ...full.view }, { ...plain.view });
    assert.deepEqual(off.cam, plain.cam);
    most = Math.max(most, gap(full.cam, plain.cam));
  } });
  assert.ok(most > 0.005, `moved ${most}`);
});

test("the film camera and replays are left alone", () => {
  const s = snap();
  const a = camera("sky"), b = camera("sky", { shake: "full" }), c = camera("helmet", { taped: true }), d = camera("helmet", { taped: true, shake: "full" });
  play(s, [a, b, c, d], { after: 5, each: () => { assert.deepEqual(b.cam, a.cam); assert.deepEqual(d.cam, c.cam); } });
});

test("a held frame holds, and turning it off while held clears it", () => {
  const s = snap("2026-12-28", "shanahan");
  const full = camera("helmet", { shake: "full" }), off = camera("helmet", { shake: "off" });
  let checked = false;
  play(s, [full, off], { act: run, after: 2, each: () => {
    if (checked || s.t < 2.2) return;
    checked = true;
    const was = { ...full.cam };
    for (let k = 0; k < 5; k++) v.updateView(full.view, s, full.ctx, 0);
    assert.ok(gap(v.cameraOf(full.view, 0, {}, full.ctx.aspect), was) < 0.002);
    v.updateView(off.view, s, off.ctx, 0);
    full.ctx.shake = "off";
    v.updateView(full.view, s, full.ctx, 0);
    assert.deepEqual(v.cameraOf(full.view, 0, {}, full.ctx.aspect), v.cameraOf(off.view, 0, {}, off.ctx.aspect));
    full.ctx.shake = "full";
  } });
  assert.ok(checked);
});

const fake = (more = {}) => {
  const qb = { id: "q", x: 20, y: 30, vx: 0, vy: 0 };
  return { phase: "live", t: 2, qb, qbSet: true, ball: { state: "held" }, offense: [qb], defense: [{ id: "d", x: 20, y: 33 }], events: [], pressure: { ttc: 9 }, drop: { setTime: 1 }, ...more };
};
const view = () => ({ mode: "helmet", x: 20, y: 30, z: 1.8, yaw: Math.PI / 2, pitch: 0, roll: 0, fov: 66 });
const wild = (val) => () => ({ reset() {}, step(i, out) { for (const c of CHANNELS) out[c] = val; } });

test("every channel is bounded and bad numbers are dropped", () => {
  const s = fake(), w = view(), ctx = { shake: "full" };
  const h = createShake(wild(50));
  stepShake(h, w, s, ctx, DT, true);
  stepShake(h, w, s, ctx, DT, false);
  for (const c of CHANNELS) assert.ok(Math.abs(h.out[c]) <= SHAKE_LIMITS.aim[c] + 1e-9, c);
  s.qbRunner = true;
  stepShake(h, w, s, ctx, DT, false);
  for (const c of CHANNELS) assert.ok(Math.abs(h.out[c]) <= SHAKE_LIMITS.free[c] + 1e-9, c);
  const n = createShake(wild(NaN));
  stepShake(n, w, s, ctx, DT, true);
  stepShake(n, w, s, ctx, DT, false);
  assert.deepEqual(shakeOn(n, w, { ...w }), w);
});

test("reduced is smaller, slow motion slows it, and switching eases", () => {
  const s = fake(), w = view();
  const at = (ctx) => { const h = createShake(wild(0.01)); stepShake(h, w, s, ctx, DT, true); stepShake(h, w, s, ctx, DT, false); return h.out.pitch; };
  assert.ok(Math.abs(at({ shake: "reduced" }) - 0.01 * SHAKE_LEVELS.reduced) < 1e-9);
  assert.ok(at({ shake: "full", pace: 0.2 }) < 0.008);
  let seen;
  const h = createShake(() => ({ reset() {}, step(i) { seen = { ...i }; } }));
  stepShake(h, w, s, { shake: "full", pace: 0.2 }, DT, true);
  stepShake(h, w, s, { shake: "full", pace: 0.2 }, DT, false);
  assert.ok(Math.abs(seen.dt - DT * 0.2) < 1e-9);
  const e = createShake(wild(0.01)), ctx = { shake: "off" };
  stepShake(e, w, s, ctx, DT, true);
  ctx.shake = "full";
  stepShake(e, w, s, ctx, DT, false);
  stepShake(e, w, s, ctx, DT, false);
  assert.ok(e.out.pitch > 0 && e.out.pitch < 0.005);
  ctx.shake = "off";
  for (let k = 0; k < 30; k++) stepShake(e, w, s, ctx, DT, false);
  assert.equal(e.live, false);
});

test("strength eases back when the live phase ends in slow motion", () => {
  const go = (pace, end) => {
    const s = fake(), w = view(), ctx = { shake: "full", pace }, h = createShake(wild(0.01));
    stepShake(h, w, s, ctx, DT, true);
    stepShake(h, w, s, ctx, DT, false);
    s.phase = end;
    const rows = [];
    for (let k = 0; k < 40; k++) { stepShake(h, w, s, ctx, DT, false); rows.push(h.out.pitch); }
    assert.equal(h.i.scale, 1, "the model's clock runs at full speed at once");
    return { rows, h, s, w, ctx };
  };
  for (const end of ["air", "dead"]) {
    assert.ok(go(1, end).rows.every((p) => p === 0.01), "normal play is untouched");
    const { rows, h, s, w, ctx } = go(0.2, end);
    assert.ok(rows[0] > 0.005 && rows[0] < 0.007, `${rows[0]}`);
    for (let k = 1; k < rows.length; k++) assert.ok(rows[k] >= rows[k - 1]);
    assert.equal(rows.at(-1), 0.01);
    s.phase = "live";
    stepShake(h, w, s, ctx, DT, false);
    s.phase = end;
    stepShake(h, w, s, ctx, DT, true);
    stepShake(h, w, s, ctx, DT, false);
    assert.equal(h.out.pitch, 0.01, "a cut starts afresh");
  }
});

test("speed and acceleration come from how he actually moves", () => {
  const s = fake(), w = view(), ctx = { shake: "full" };
  let seen;
  const h = createShake(() => ({ reset() {}, step(i) { seen = { ...i }; } }));
  stepShake(h, w, s, ctx, DT, true);
  for (let k = 0; k < 30; k++) { s.t += DT; s.qb.vx += 10 * DT; stepShake(h, w, s, ctx, DT, false); }
  assert.equal(seen.phase, "pocket");
  assert.ok(Math.abs(seen.right - 5) < 1e-6 && Math.abs(seen.ahead) < 1e-6);
  assert.ok(seen.pushRight > 8 && seen.pushRight < 11);
  assert.ok(seen.effort > 0.3);
});

test("acceleration is read from the snap on, however long he stood at the line", () => {
  const s = fake({ phase: "presnap", t: 12 }), w = view(), ctx = { shake: "full" };
  let seen;
  const h = createShake(() => ({ reset() {}, step(i) { seen = { ...i }; } }));
  stepShake(h, w, s, ctx, DT, true);
  stepShake(h, w, s, ctx, DT, false);
  Object.assign(s, { phase: "live", t: 0, qbSet: false });
  for (let k = 0; k < 20; k++) { s.t += DT; s.qb.vy -= 10 * DT; stepShake(h, w, s, ctx, DT, false); }
  assert.ok(seen.push < -8 && seen.push > -11, `${seen.push}`);
});

test("phases and events of a scramble", () => {
  // (On the shanahan snap of this day he is met as he crosses the line.)
  const s = snap("2026-12-28", "reid");
  const phases = new Set(), kinds = [];
  const h = createShake(() => ({ reset() {}, step(i) { phases.add(i.phase); kinds.push(...i.events.map((e) => e.kind)); } }));
  const c = camera();
  play(s, [c], { act: run, after: 5, each: () => stepShake(h, c.view, s, { shake: "full" }, DT, false) });
  for (const p of ["drop", "run"]) assert.ok(phases.has(p), p);
  assert.ok(kinds.includes("go") && kinds.includes("cross"), kinds.join());
  assert.equal(shakePhase(fake({ phase: "presnap" })), "line");
});

test("the setting defaults to Off under reduced motion", () => {
  const calm = { matches: true, addEventListener(_, f) { this.f = f; } };
  const set = createShakeSetting({ calm });
  assert.equal(set.level(), "off");
  const def = () => settingGroups().flatMap((g) => g.items).find((d) => d.id === SHAKE_ID);
  assert.equal(defaultOf(def()), "off");
  calm.matches = false; calm.f();
  assert.equal(set.level(), "full");
  assert.equal(createShakeSetting({ calm, asked: "off" }).level(), "off");
  const again = createShakeSetting({ calm, asked: "nonsense" });
  setSetting(SHAKE_ID, "reduced");
  assert.equal(again.level(), "reduced");
  calm.matches = true; calm.f();
  assert.equal(again.level(), "reduced");
});
