// A still pause in the glide into the replay, and the carrier at rest on
// the end of the yardage mark (qb/fp/js/camera/{glide-in,handover,hold-mark}.js,
// qb/gfx/camera/hold-fall.js).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import * as v from "../qb/fp/js/view.js";
import { createCarryOn, glidesIn, paceAfter } from "../qb/fp/js/camera/carry-on.js";
import { glideIn, glideOn } from "../qb/fp/js/camera/glide-in.js";
import { bakeFilm } from "../qb/fp/js/camera/replay-film.js";
import { HOLD_MARK, restOn, markHold } from "../qb/fp/js/camera/hold-mark.js";
import { yardageState } from "../qb/fp/js/yardage.js";
import { HOLD_FALL, planFall, fallMove, holdFall } from "../qb/gfx/camera/hold-fall.js";
import { createDriver } from "../qb/gfx/anim/driver.js";
import { parseClips } from "../qb/js/gameday/captured.js";
import { resolveTheme } from "../qb/js/render/teams.js";
import { downedWith, whoFalls, tacklePlan, tackleCarry, shoveEase, holdSpot, spotHeld, upTimes } from "../qb/js/gameday/motion.js";
import { DT, KEYS, PLAYS_OF, played, handedOff, rig, snap, play, camera } from "./qb-camera-plays.js";
import { PINS, pinned } from "./qb-camera-pins.js";

const DEEP = pinned(PINS.holdFall);
const BEST = played(...PLAYS_OF.best);
const SACK = played(...PLAYS_OF.sack);
const AWAY = played(...PLAYS_OF.away);
const RUN = handedOff();
const toY = (s) => yardageState(s).mark.toY;
const variant = (s, more) => ({ ...s, result: { ...s.result, ...more } });
const near = (a, b) => KEYS.every((k) => Math.abs(a[k] - b[k]) < 1e-9);

// ---- The glide.

test("paused mid-glide the camera stays put, whatever the framing does", () => {
  const P = BEST, R = rig(P);
  const end = bakeFilm(P.play, { aspect: 16 / 9, ...R.room, calm: false }).at(P.play.len);
  Object.assign(R.view, { ...end, y: end.y - 8, z: end.z + 4, fov: 42, snapped: false });
  R.active = false;
  R.cam.update(P.s, DT);
  R.active = true;
  R.view.snapped = true;
  const lp = Object.assign(R.start(P.play.last), { hold: 1.1 });
  let mid = R.tick();
  for (let i = 0; i < 12; i++) mid = { ...R.tick() };
  assert.ok(R.cam.glides && !near(mid, end));
  lp.paused = true;
  for (let i = 0; i < 90; i++) {
    if (i === 30) R.room.under = 0.3;
    assert.ok(near(R.tick(), mid), `frame ${i} of the pause`);
  }
  lp.hold = 0;
  const landed = R.tick();
  assert.ok(!R.cam.glides && !near(landed, mid), "a scrub ends the glide");
  assert.ok(near(R.tick(), landed));
});

test("a glide paused before it moves, or resized while paused, stays sound", () => {
  const a = { x: 20, y: 10, z: 14, yaw: Math.PI / 2, pitch: -0.5, roll: 0, fov: 40, fx: 20, fy: 30 };
  const b = { ...a, y: 4, z: 16, fx: 22 };
  const g = glideIn(a, b, 20, 30, { shape: { aspect: 1.5 } });
  const lp = { hold: 1.1, paused: false };
  const at = (to = b, aspect = 1.5, fresh = false) => {
    const pose = { ...to };
    assert.ok(glideOn(g, pose, lp, DT, fresh, aspect));
    return pose;
  };
  const first = at(b, 1.5, true);
  lp.paused = true;
  assert.deepEqual(at({ ...b, x: 21 }), first);
  lp.paused = false;
  const mid = at();
  assert.ok(mid.y < first.y);
  lp.paused = true;
  const t = g.t;
  const resized = at({ ...b, x: 21 }, 1.2);
  assert.equal(g.t, t, "resizing moves no time on");
  assert.deepEqual(at({ ...b, x: 25 }, 1.2), resized);
});

test("the fallback handover holds on a pause and ends on a scrub", () => {
  const s = snap("2026-12-31", "reid");
  const cams = [camera("sky"), camera("sky")];
  play(s, cams);
  const pose = (c) => ["x", "y", "z", "pitch", "fov"].map((k) => c[k]);
  const app = { postPlay: { state: s }, loopReplay: null, frames: [0, 1], replay: null };
  const carry = createCarryOn();
  carry.frame(s, app, true, false);
  Object.assign(app, { postPlay: null, loopReplay: { i: 1, hold: 1.1, paused: false } });
  carry.frame(s, app, true, true);
  const step = (c, t = s.t) => v.updateView(c.view, v.replayViewState(s, { t, phase: "dead" }), c.ctx, DT);
  for (const c of cams) {
    Object.assign(c.ctx, { taped: true, under: 0.2, deadFor: 0 });
    c.view.snapped = true;
    for (let i = 0; i < 10; i++) step(c);
    assert.ok(glidesIn(c.view));
  }
  app.loopReplay.paused = true;
  const mid = pose(cams[0].view);
  for (let i = 0; i < 90; i++) step(cams[0]);
  assert.deepEqual(pose(cams[0].view), mid);
  step(cams[1], s.t - 0.1);
  assert.ok(!glidesIn(cams[1].view), "a scrub back ends it");
  app.loopReplay.hold = 0;
  step(cams[0]);
  assert.ok(!glidesIn(cams[0].view), "so does one to the same moment");
  holdSpot(s.result, null);
});

// ---- The mark.

test("a fall is shortened or bent until the body lies across the mark", () => {
  const fall = { x: 25, y: 50.1, toY: 50, way: 1.5, far: 1.4, least: 0.1, most: 1.7, along: 0.73, floor: -0.1 };
  const r = restOn(fall);
  const hip = fall.y + r.far * Math.sin(r.way) + r.push, head = hip + 0.73 * Math.sin(r.way);
  assert.ok(Math.min(hip, head) - 0.1 < 50 && Math.max(hip, head) + 0.1 > 50);
  assert.ok(Math.abs(r.turn) <= HOLD_MARK.bend + 1e-9 && r.far >= 0.1);
  assert.deepEqual(restOn(fall), r, "the same every time");
  const fine = restOn({ ...fall, y: 50, way: 0, far: 1 });
  assert.ok(fine.turn === 0);
  assert.equal(fine.far, 1);
  assert.equal(restOn({ ...fall, may: () => false }).turn, 0);
});

test("only the request changes a fall, and it ends with the aftermath", () => {
  const s = DEEP.s, f = whoFalls(s), plain = tacklePlan(s, f);
  const app = { postPlay: { state: s }, loopReplay: null, gradeWait: null, frames: DEEP.frames, replay: null };
  const helmet = createCarryOn();
  helmet.frame(s, app, false, false);
  helmet.frame(s, app, true, false);
  assert.equal(spotHeld(s.result), null, "a whistle seen from the helmet is left alone");
  assert.equal(tacklePlan(s, f), plain);

  const carry = createCarryOn();
  carry.frame(s, app, true, false);
  const ask = spotHeld(s.result);
  assert.equal(ask.toY, toY(s));
  const held = tacklePlan(s, f);
  assert.notEqual(held, plain);
  assert.equal(held.back, plain.back);
  assert.deepEqual(tackleCarry(held, held.carrier, 0.3), tackleCarry(held, held.tackler, 0.3), "both men go together");
  const c0 = tackleCarry(held, held.carrier, 1e-4);
  assert.ok(Math.hypot(c0.dx, c0.dy) < 0.001, "from where they were");
  assert.deepEqual(tackleCarry(held, held.carrier, 1.5), tackleCarry(held, held.carrier, 9), "and rest there");

  Object.assign(app, { postPlay: null, gradeWait: { state: s } });
  carry.frame(s, app, true, true);
  assert.equal(spotHeld(s.result), ask, "kept through a grade wait");
  const lp = { i: DEEP.frames.length - 1, hold: 1.1, paused: false };
  Object.assign(app, { gradeWait: null, loopReplay: lp });
  carry.frame(s, app, true, true);
  assert.equal(spotHeld(s.result), ask, "and the hold");
  Object.assign(lp, { i: 0, hold: 0 });
  carry.frame(s, app, true, false);
  assert.equal(tacklePlan(s, f), plain, "the tape gets the plain fall");
  assert.ok(Number.isFinite(upTimes({ role: "tackled" }, held.carrier).rise));

  const again = createCarryOn();
  Object.assign(app, { postPlay: { state: s }, loopReplay: null });
  again.frame(s, app, true, false);
  assert.ok(spotHeld(s.result));
  paceAfter(lp, { t: 0 });
  Object.assign(app, { postPlay: null, loopReplay: lp });
  again.frame(s, app, false, false);
  assert.equal(spotHeld(s.result), null, "the broadcast ending is left alone");
  paceAfter(lp, null);
});

test("sacks, incompletions, takeaways and touchdowns are left alone", () => {
  for (const s of [SACK.s, AWAY.s, variant(DEEP.s, { td: true }), variant(DEEP.s, { kind: "int" }), variant(DEEP.s, { turnover: true }), variant(DEEP.s, { penalty: {} })]) assert.equal(markHold(s), null);
  assert.ok(markHold(RUN.s));
});

test("run out of bounds he still crosses the sideline, with less travel downfield", () => {
  const s = variant(DEEP.s, { oob: true });
  // A tackle now leaves him standing still at the whistle; a man run out of
  // bounds is still going.
  if (s.tackle) s.byId = { ...s.byId, [s.carrier]: { ...s.byId[s.carrier], vx: 3, vy: 7 } };
  const plain = { ...shoveEase(s, 2)[0] };
  holdSpot(s.result, markHold(s));
  const held = { ...shoveEase(s, 2)[0] };
  holdSpot(s.result, null);
  assert.equal(held.dx, plain.dx);
  assert.ok(Math.abs(plain.dy) > 1.5 && held.dy > 0 && held.dy <= HOLD_MARK.out + 1e-9);
  assert.deepEqual({ ...shoveEase(s, 2)[0] }, plain);
});

test("the drawn carrier comes to rest on the mark and stays down there", () => {
  const b = fs.readFileSync(new URL("../qb/js/gameday/assets/mocap.bin", import.meta.url));
  const clips = parseClips(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  const theme = resolveTheme({ playbook: "reid", seedKey: "hold", kickoff: "day", weather: { kind: "clear" } });
  const s = DEEP.s, c = downedWith(s), plan = tacklePlan(s, whoFalls(s));
  const run = (ask, secs) => {
    holdSpot(s.result, ask);
    const d = createDriver(clips, theme, false, false);
    let was = null, most = 0, late = 0, out;
    for (let i = 0; i <= secs * 30; i++) {
      const list = d.update({ state: s, now: 1 + i / 30, cut: i === 0, theme }).list;
      const J = list.find((it) => it.p.id === c.id).J, K = list.find((it) => it.p.id === plan.tackler).J;
      assert.ok(Number.isFinite(K.pelvis[0] + K.head[1] + J.head[1]));
      const step = was ? Math.hypot(J.pelvis[0] - was[0], J.pelvis[1] - was[1]) : 0;
      most = Math.max(most, step);
      if (i > 45) late = Math.max(late, step);
      was = [...J.pelvis];
      out = { mid: (J.pelvis[1] + J.head[1]) / 2 - toY(s), z: J.pelvis[2], gap: Math.hypot(J.pelvis[0] - K.pelvis[0], J.pelvis[1] - K.pelvis[1]) };
    }
    holdSpot(s.result, null);
    return { ...out, most, late };
  };
  const plain = run(null, 1.5), held = run(markHold(s), 6);
  assert.ok(Math.abs(plain.mid) > 0.8, `plain ${plain.mid}`);
  assert.ok(Math.abs(held.mid) < 0.4, `held ${held.mid}`);
  assert.ok(held.z < 0.5 && held.gap < 1.2, "still down, with the tackler");
  assert.ok(held.most < 0.2 && held.late < 0.01, `moves ${held.most}, at rest ${held.late}`);
});

test("a recorded fall is moved onto the mark as one piece", () => {
  const s = DEEP.s, ask = markHold(s), y = ask.toY;
  const from = [20, y + 0.1], hip = [20.3, y + 1.4], head = [20.5, y + 2.2];
  const P = planFall(from, hip, head, y, restOn);
  assert.ok(P.share >= HOLD_FALL.least - 1e-9 && Math.abs(P.turn) <= HOLD_FALL.bend + 1e-9);
  const M0 = fallMove(P, from[0], from[1], 0), M = fallMove(P, hip[0], hip[1], 3);
  assert.ok(Math.hypot(M0.at(21, y)[0] - 21, M0.at(21, y)[1] - y) < 1e-9, "no jump as it begins");
  const h = M.at(...hip), e = M.at(...head);
  assert.ok(Math.abs((h[1] + e[1]) / 2 - y) < 0.7);

  const body = (x, yy) => ({ x, y: yy, yaw: 1, head: [x, yy + 0.8, 0.3], pelvis: [x, yy, 0.3], feet: [[x, yy - 1, 0.1]], hands: [[x, yy, 0.1]], chest: [x, yy, 0.3], look: [1, 0, 0], ball: [x, yy, 0.3] });
  const man = (x, yy, partner) => ({ kind: "tackle", partner, local: { x, y: yy, yaw: 1 }, body: body(x, yy) });
  const rest = { p: [null, hip], at: () => head };
  const slot = { pairs: new Map([["k", { kind: "tackle", a: { id: ask.id }, c: { core: { rest: [rest] } } }]]), bodies: new Map() };
  const out = (dx, dy) => new Map([[ask.id, man(from[0] + dx, from[1] + dy, "t")], ["t", man(from[0] + dx + 0.6, from[1] + dy, ask.id)]]);
  const view = (deadFor, more) => ({ state: s, deadFor, scale: 1, ...more });
  const o0 = out(0, 0);
  assert.equal(holdFall(o0, slot, view(0)), o0, "untouched without a request");
  holdSpot(s.result, ask);
  assert.equal(holdFall(o0, slot, view(0, { replay: true })), o0, "and on a replay");
  holdFall(o0, slot, view(0));
  const o1 = out(0.3, 1.3), r = holdFall(o1, slot, view(2));
  holdSpot(s.result, null);
  const A = r.get(ask.id), B = r.get("t");
  assert.ok(A.body.y < y + 1);
  assert.ok(Math.abs(Math.hypot(A.local.x - B.local.x, A.local.y - B.local.y) - 0.6) < 1e-9, "tackler and carrier together");
  assert.equal(r.bodies.get("t"), B.body);
  assert.equal(o1.get(ask.id).local.y, from[1] + 1.3, "the recording is left as it was");
});
