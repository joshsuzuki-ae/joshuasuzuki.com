// The host of the head turn on play action (qb/fp/js/camera/head-turn.js).
import test from "node:test";
import assert from "node:assert/strict";
import { command, step } from "../qb/js/sim/engine.js";
import * as v from "../qb/fp/js/view.js";
import { sideFor } from "../qb/gfx/anim/lanes.js";
import { createTurn, stepTurn, turnOn, turnTold, turning, dropTurn, fakes, passSide, playOf, HURRY, TURN_LIMITS } from "../qb/fp/js/camera/head-turn.js";
import { createTurnSetting, turnAsked, TURN_ID } from "../qb/fp/js/camera/head-turn-setting.js";
import { createShake, stepShake } from "../qb/fp/js/camera/shake.js";
import { createStill } from "../qb/fp/js/camera/shake-still.js";
import { setSetting } from "../qb/fp/js/menus/settings.js";
import { DT, snap, play, camera, see } from "./qb-camera-plays.js";

const UP = Math.PI / 2;
const TAU = Math.PI * 2;
const BOOT = ["2027-01-02", "shanahan"];

function fake(more = {}) {
  const qb = { id: "q", x: 20, y: 39, vx: 0, vy: -3 };
  const rb = { id: "r", pos: "RB", x: 20, y: 33, home: { x: 20, y: 33 }, route: { pts: [{ x: 23, y: 45 }] } };
  return { phase: "live", t: 0, los: 40, dir: 1, qb, qbStart: { x: 20, y: 39 }, dropTarget: { x: 20, y: 32 }, formDef: { qb: "center" }, dropKey: "paShot", drop: { fake: 0.75, setTime: 2.4 }, ball: { state: "held" }, offense: [qb, rb], defense: [], byRole: { rb }, byId: { q: qb, r: rb }, reads: [], events: [], pressure: { ttc: 9 }, ...more };
}
const view = () => ({ mode: "helmet", x: 20, y: 38, z: 1.8, yaw: UP, pitch: 0, roll: 0, fov: 66 });
// Out to `far` in half a second and held there.
const out = (far = 2.5, more = {}) => () => ({ begin: () => true, step(i, o) { o.yaw = far * Math.min(1, i.t / 0.5); o.on = 1; Object.assign(o, more); } });
function rig(make = out(), more = {}, ctx = { turn: "full" }) {
  const r = { h: createTurn(make), s: fake(more), w: view(), ctx };
  r.go = (secs, dt = DT) => { for (let k = 0; k < Math.round(secs / dt); k++) { r.s.t += dt; stepTurn(r.h, r.w, r.s, r.ctx, dt, false); } return r; };
  return r;
}

test("only play-action fakes turn the head", () => {
  assert.ok(fakes(fake()));
  for (const drop of [{ setTime: 1 }, { fake: 0.5, rpo: true, mesh: 0.6 }, { fake: 0.5, option: true }, { fake: 0.5, run: true }, null]) assert.ok(!fakes(fake({ drop })));
  assert.ok(!fakes(fake({ noPass: true })));
});

test("the model is told the play, with left positive", () => {
  const p = playOf(fake(), view(), { aspect: 0.5 }, "reduced");
  assert.deepEqual([p.kind, p.stance, p.side, p.boot, p.gain, p.aspect], ["deep", "center", -1, 0, 0.5, 0.5]);
  const b = playOf(fake({ dropKey: "paBoot", drop: { fake: 0.75, setTime: 2, boot: true }, bootSide: 1, formDef: { qb: "gun" } }), view(), {}, "full");
  assert.deepEqual([b.kind, b.stance, b.boot], ["boot", "gun", -1]);
});

test("the back's side is the one the renderer draws him on", () => {
  for (const at of [BOOT, ["2027-01-11", "johnson"], ["2026-12-30", "shanahan"], ["2026-12-30", "johnson"]]) {
    const s = snap(...at);
    assert.ok(fakes(s));
    assert.equal(passSide(s, s.byRole.rb), sideFor(s, s.byRole.rb, s.defense.map((p) => ({ p }))), at.join(" "));
  }
});

test("the turn is added to the drawn camera and the player's look still moves it", () => {
  const r = rig(out(2, { look: 0.5 })).go(0.6);
  r.w.yaw = UP + 0.4;
  r.go(DT);
  const c = turnOn(r.h, r.w, { ...r.w });
  assert.ok(Math.abs(c.yaw - (UP + 2.2)) < 1e-9);
  assert.equal(r.w.yaw, UP + 0.4);
  const told = turnTold(r.h);
  assert.deepEqual([told.way, told.side, told.kind, told.cut], [1, -1, "deep", ""]);
});

test("every channel is bounded and bad numbers are dropped", () => {
  const r = rig(out(NaN, { pitch: 9, roll: -9, fov: 9, on: 7, look: NaN })).go(0.2);
  assert.deepEqual([r.h.off, r.h.on, r.h.pitch, r.h.roll, r.h.fov], [0, 1, TURN_LIMITS.pitch, -TURN_LIMITS.roll, TURN_LIMITS.fov]);
});

const cuts = {
  throw: [(r) => (r.s.throwQueue = { id: "r" }), (r) => (r.ctx.holding = true), (r) => (r.ctx.asked = "away"), (r) => { r.s.phase = "air"; r.s.ball.state = "air"; }],
  move: [(r) => (r.s.moveInput = { x: 1, y: 0, manual: true }), (r) => (r.s.free = { broke: 0.8 }), (r) => (r.s.scramble = {}), (r) => (r.ctx.asked = "run"), (r) => (r.s.climbs = 1), (r) => (r.s.bootPlanted = true)],
  choose: [(r) => (r.ctx.pace = 0.3), (r) => (r.ctx.asked = "choose")],
  down: [(r) => (r.s.phase = "dead")],
  off: [(r) => (r.ctx.turn = "off")],
};
for (const [why, list] of Object.entries(cuts)) {
  test(`cut short by ${why}, the head comes smoothly home`, () => {
    for (const cut of list) {
      const r = rig().go(0.8);
      cut(r);
      r.go(DT);
      assert.equal(r.h.why, why);
      let was = r.h.off;
      for (let k = 0; k <= HURRY[why].most / DT; k++) {
        r.go(DT);
        assert.ok(r.h.off <= was + 1e-9 && was - r.h.off < 0.3);
        was = r.h.off;
      }
      assert.ok(!turning(r.h));
      assert.equal(turnTold(r.h), undefined);
    }
  });
}

test("steering waits for the fake, and going with a boot's roll keeps the turn", () => {
  const r = rig(out(), { moveInput: { x: 1, y: 0, manual: true } }).go(0.6);
  assert.equal(r.h.why, "");
  r.go(0.2);
  assert.equal(r.h.why, "move");
  const boot = { drop: { fake: 0.75, setTime: 2, boot: true }, bootSide: 1 };
  assert.equal(rig(out(), { ...boot, moveInput: { x: 1, y: 0.3, manual: true }, free: { broke: 0.9 }, bootPlanted: true }).go(1).h.why, "");
  assert.equal(rig(out(), { ...boot, moveInput: { x: -1, y: 0, manual: true } }).go(1).h.why, "move");
  assert.equal(rig(out(), { ...boot, moveInput: { x: 1, y: 0, manual: true } }, { turn: "full", asked: "steer" }).go(1).h.why, "move");
});

test("a full turn round cut short goes on round when that is nearer", () => {
  const r = rig(out(3.6, { home: TAU })).go(0.6);
  r.ctx.holding = true;
  r.go(0.1);
  assert.ok(r.h.off > 3.6);
});

test("a turn that unwinds, cut short, goes back the way it came", () => {
  const r = rig(out(3.3)).go(0.6);
  r.ctx.holding = true;
  r.go(0.1);
  assert.ok(r.h.off < 3.3);
});

test("no turn begins late, in film cam, on tape or when off", () => {
  assert.ok(!rig(out(), { t: 0.5 }).go(0.3).h.live);
  for (const ctx of [{ turn: "off" }, { turn: "full", taped: true }, { turn: "full", film: {} }, { turn: "full", under: 0.2 }]) assert.ok(!rig(out(), {}, ctx).go(0.3).h.live);
  const r = rig().go(0.4);
  r.w.mode = "sky";
  r.go(DT);
  r.w.mode = "helmet";
  assert.ok(!r.go(0.1).h.live);
  const d = rig().go(0.4);
  dropTurn(d.h);
  assert.ok(!d.go(0.1).h.live);
  assert.ok(!rig(() => ({ begin: () => false, step() {} })).go(0.3).h.live);
});

test("a held frame holds", () => {
  const r = rig().go(0.3);
  const was = r.h.off;
  stepTurn(r.h, r.w, r.s, r.ctx, 0, false);
  assert.equal(r.h.off, was);
});

test("a model that throws is dropped", () => {
  const error = console.error;
  let n = 0;
  console.error = () => n++;
  try {
    const r = rig(() => ({ begin() {}, step(i, o) { o.yaw = 1; if (i.t > 0.2) throw new Error("no"); } })).go(0.4);
    assert.ok(r.h.broken && !turning(r.h) && r.h.i.s === null);
  } finally { console.error = error; }
  assert.equal(n, 1);
});

test("the shake feels his motion the way the head is drawn", () => {
  const s = fake({ t: 1 }), w = view(), ctx = { shake: "full" };
  let seen = null;
  const h = createShake(() => ({ reset() {}, step(i) { seen = { ahead: i.ahead, right: i.right }; } }));
  stepShake(h, w, s, ctx, DT, true);
  stepShake(h, w, s, ctx, DT, false, Math.PI);
  assert.ok(Math.abs(seen.ahead - 3) < 1e-9);
  stepShake(h, w, s, ctx, DT, false, UP);
  assert.ok(Math.abs(seen.right + 3) < 1e-9);
});

test("in play the view is untouched and decisions read the unturned camera", () => {
  const s = snap(...BOOT);
  const plain = camera(), off = camera("helmet", { turn: "off" }), on = camera("helmet", { turn: "full" });
  const still = createStill();
  let most = 0;
  for (let i = 0; i < 200; i++) {
    step(s);
    for (const c of [plain, off, on]) v.cameraOf(v.updateView(c.view, s, see(c.ctx, s), DT), 0, c.cam, c.ctx.aspect);
    assert.deepEqual({ ...on.view }, { ...plain.view });
    assert.deepEqual(off.cam, plain.cam);
    assert.deepEqual(v.cameraOf(on.view, 0, {}, on.ctx.aspect, true), plain.cam);
    const cam = { ...on.cam };
    if (still.hold(on.view, cam, on.ctx.aspect)) assert.deepEqual(cam, plain.cam);
    most = Math.max(most, Math.abs(v.angleDiff(plain.cam.yaw, on.cam.yaw)));
  }
  assert.ok(most > 1.5, `turned ${most}`);
  assert.deepEqual(on.cam, plain.cam);
  assert.equal(v.headTurn(on.view), undefined);
});

test("an early throw and a scramble in play bring the head home", () => {
  for (const act of [(s) => command(s, { type: "throw", id: s.reads[0].id, throwType: "bullet" }), (s) => command(s, { type: "move", x: -s.bootSide, y: 0, manual: true })]) {
    const s = snap(...BOOT);
    const c = camera("helmet", { turn: "full" });
    let at = null, cut = "";
    for (let i = 0; i < 150 && s.phase !== "dead"; i++) {
      if (at === null && s.t > 0.5) { act(s); at = s.t; }
      step(s);
      v.updateView(c.view, s, see(c.ctx, s), DT);
      const t = v.headTurn(c.view);
      if (t && t.cut) cut = t.cut;
      if (s.t > 1.8) assert.equal(t, undefined);
    }
    assert.ok(cut === "throw" || cut === "move", cut);
  }
});

test("running with the boot in play keeps the turn", () => {
  const s = snap(...BOOT);
  const h = createTurn(out());
  const c = camera("helmet", { turn: "full" });
  for (let i = 0; i < 90; i++) {
    if (s.t > 0.4) command(s, { type: "move", x: s.bootSide, y: 0, manual: true });
    step(s);
    v.updateView(c.view, s, see(c.ctx, s), DT);
    stepTurn(h, c.view, s, c.ctx, DT, false);
  }
  assert.ok(s.free && s.free.broke != null);
  assert.equal(h.why, "");
});

test("film cam and plays without a fake are left alone", () => {
  const s = snap(...BOOT);
  const a = camera("sky"), b = camera("sky", { turn: "full" });
  play(s, [a, b], { after: 2, each: () => assert.deepEqual(b.cam, a.cam) });
  const p = snap("2026-12-29", "johnson");
  assert.ok(!fakes(p));
  const c = camera(), d = camera("helmet", { turn: "full" });
  play(p, [c, d], { after: 2, each: () => assert.deepEqual(d.cam, c.cam) });
});

test("the setting follows reduced motion and the address", () => {
  const calm = { matches: false, addEventListener(_, f) { this.f = f; } };
  const set = createTurnSetting({ calm });
  assert.equal(set.level(), "full");
  calm.matches = true;
  calm.f();
  assert.equal(set.level(), "off");
  const asked = createTurnSetting({ calm, asked: "reduced" });
  assert.equal(asked.level(), "reduced");
  setSetting(TURN_ID, "full");
  assert.equal(asked.level(), "full");
  const s = {};
  assert.equal(turnAsked({ early: { of: s, kind: "away" } }, {}, s), "away");
  assert.equal(turnAsked({ early: null }, { moveRelative: "view" }, s), "steer");
  assert.equal(turnAsked({ early: null }, { moveRelative: "field" }, s), "");
  assert.equal(turnAsked({ early: null }, {}, s, true), "choose");
});
