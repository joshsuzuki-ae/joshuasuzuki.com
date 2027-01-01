// How First Person's broadcast replay ends (qb/gfx/camera/fp-after*.js,
// qb/fp/js/camera/replay-after.js).
import test from "node:test";
import assert from "node:assert/strict";
import { DT, PLAYS_OF, SHAPES, WORLD, KEYS, played, handedOff, build, inside, rig } from "./qb-camera-plays.js";
import { PINS, pinned } from "./qb-camera-pins.js";
import { replayAngles } from "../qb/fp/js/camera/replay.js";
import { createAfter, AFTER_REST } from "../qb/fp/js/camera/replay-after.js";
import { createCarryOn } from "../qb/fp/js/camera/carry-on.js";
import { replayJob, readTape, analyze } from "../qb/gfx/camera/replay.js";
import { TAIL, CHEER, brake, tailFor, endBeat, endLean, endClock, endPoints, afterFrame } from "../qb/gfx/camera/fp-after.js";
import { castOf, driftOf, fallOf } from "../qb/gfx/camera/fp-after-drift.js";
import { readFall } from "../qb/gfx/render/fall.js";
import { Pose, B, SIDES } from "../qb/gfx/anim/pairs/rig.js";
import { bodyOf } from "../qb/gfx/anim/pairs/replay.js";
import { readFrame, drawArt } from "../qb/gfx/overlay/plan.js";

const PLAYS = {
  tackle: pinned(PINS.endTackle),
  catch: pinned(PINS.endCatch),
  touchdown: pinned(PINS.endTouchdown),
  interception: pinned(PINS.endPick),
  sack: pinned(PINS.endSack),
  scramble: pinned(PINS.endRun),
  handoff: handedOff(),
  outOfBounds: pinned(PINS.endOut),
};
const AWAY = played(...PLAYS_OF.away);
const cam = (c) => KEYS.map((k) => c[k]);
const moved = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) + 20 * Math.hypot(Math.atan2(Math.sin(a.yaw - b.yaw), Math.cos(a.yaw - b.yaw)), a.pitch - b.pitch) + 0.5 * Math.abs(a.fov - b.fov);
const stateOf = (s) => JSON.stringify([s.result, s.t, s.phase, s.carrier, s.ball, [...s.offense, ...s.defense].map((p) => [p.x, p.y, p.facing, p.vx, p.vy, p.down, p.status])]);

// Steps through the end of the replay and returns the camera's speed on
// each frame, checking that the men it ends on stay in the picture.
function runOut(P, d, sh, what) {
  const { tape, shots } = d.built, shot = shots.at(-1), end = P.play.len + d.tail;
  const D = d.tail > 0 ? driftOf(P.s, P.frames.at(-1)) : null;
  const ids = [shot.subject];
  if (D && D.mate && D.mate !== shot.subject) {
    const a = tape.P(shot.subject, tape.len), b = tape.P(D.mate, tape.len);
    if (Math.hypot(a.x - b.x, a.y - b.y) < 4) ids.push(D.mate);
  }
  const from = Math.max(shot.t0, P.play.len - 1), speeds = [];
  let was = { ...d.at(from, sh, DT, true, {}) };
  for (let i = 1; from + i * DT <= end + 1e-6; i++) {
    const t = from + i * DT, c = { ...d.at(t, sh, DT, false, {}) };
    assert.ok(cam(c).every(Number.isFinite), what);
    assert.ok(!c.cut, `${what}: no cut into the ending`);
    speeds.push(moved(was, c) / DT);
    was = c;
    if (t < P.play.len || i % 6) continue;
    for (const id of ids) {
      const q = tape.P(id, t + DT);
      for (const [x, y, z] of q.pts ? q.pts.slice(0, 2) : [[q.x, q.y, 1]]) assert.ok(inside(c, sh, x, y, z, 0.02), `${what}: ${id} in frame ${(t - P.play.len).toFixed(2)} s on`);
    }
  }
  return speeds;
}
function rests(speeds, what) {
  const peak = Math.max(...speeds), last = speeds.at(-1);
  assert.ok(last <= 0.05 + peak * 0.03, `${what}: at rest on the last frame (${last.toFixed(2)} of ${peak.toFixed(2)})`);
  // Slowing over many frames, with no single stop.
  for (let i = Math.max(1, speeds.length - 20); i < speeds.length; i++) assert.ok(speeds[i - 1] - speeds[i] <= 0.3 + peak * 0.15, `${what}: eases to rest`);
}

test("every ending runs on past the whistle, holds its men and comes to rest", () => {
  // Hit as he catches it: a struggle may follow before the whistle.
  const { s: hit, play: caught } = PLAYS.catch;
  assert.ok((hit.tackle ? hit.tackle.t0 : caught.len) - caught.arrive < 0.05);
  assert.ok(PLAYS.touchdown.s.result.td && PLAYS.outOfBounds.s.result.oob);
  assert.deepEqual(["interception", "sack", "scramble", "handoff"].map((k) => PLAYS[k].s.result.kind), ["int", "sack", "scramble", "run"]);
  for (const [name, P] of Object.entries(PLAYS)) {
    const before = stateOf(P.s), d = build(P);
    assert.equal(d.tail, name === "touchdown" || name === "interception" ? CHEER : TAIL, name);
    rests(runOut(P, d, SHAPES[0], name), name);
    const f = d.after(), g = d.after();
    assert.ok(f.contactReplay && f.replay === false && f.tape === null && f.deadFor === 0);
    assert.notEqual(f.state, P.s);
    assert.notEqual(f.state.result, g.state.result, "each showing starts over");
    assert.deepEqual(f.state.result, P.s.result);
    const stands = ["touchdown", "interception", "outOfBounds"].includes(name);
    assert.equal(f.fallers.size === 0, stands, name);
    assert.equal(stateOf(P.s), before, `${name}: the game state is untouched`);
  }
});

test("portrait, the side panel and reduced motion keep the ending in frame", () => {
  for (const name of ["catch", "touchdown"]) {
    const P = PLAYS[name], d = build(P, SHAPES[2]);
    rests(runOut(P, d, SHAPES[2], `${name} portrait`), name);
    runOut(P, build(P), { ...SHAPES[0], side: 0.3 }, `${name} panel`);
  }
  const sh = { ...SHAPES[0], calm: true }, P = PLAYS.tackle, d = build(P, sh, { calm: true });
  assert.ok(d.tail > 0);
  runOut(P, d, sh, "calm");
  const a = { ...d.at(0, sh, DT, true, {}) }, b = d.at(P.play.len + d.tail, sh, DT, false, {});
  assert.ok(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) < 0.01);
});

test("a moment of the ending is framed the same however it is reached", () => {
  const P = PLAYS.tackle, d = build(P), sh = SHAPES[0], t = P.play.len + 0.5;
  let run;
  for (let i = -30; i <= 30; i++) run = cam(d.at(P.play.len + i * DT, sh, DT, i === -30, {}));
  d.at(1, sh, DT, true, {});
  cam(d.at(t, sh, DT, true, {})).forEach((v, i) => assert.ok(Math.abs(v - run[i]) < 1e-9));
});

test("a tape that already runs on past the whistle only brakes", () => {
  const P = PLAYS.tackle, last = P.frames.at(-1);
  const longer = { ...P, frames: [...P.frames, ...Array.from({ length: 60 }, () => last.slice())] };
  longer.play = { ...P.play, len: P.play.len + 1 };
  for (const Q of [AWAY, longer]) {
    const d = build(Q);
    assert.equal(d.tail, 0);
    assert.equal(d.after(), null);
    rests(runOut(Q, d, SHAPES[0], Q.s.result.kind), Q.s.result.kind);
  }
  const c = brake(3, 0.8);
  assert.equal(c(1), 1);
  assert.ok(Math.abs(c(3) - 2.6) < 1e-9 && c(9) === c(3));
  assert.ok(Math.abs(c.back(c(2.5)) - 2.5) < 1e-3);
  assert.ok((c(2.2 + 1e-4) - c(2.2)) / 1e-4 > 0.999, "no jolt as braking starts");
  assert.equal(brake(0, 1), null);
});

test("any kind of last beat, however short on the tape, can end this way", () => {
  const P = PLAYS.tackle;
  const job = (s, frames, o) => replayJob(s, frames, { ...o, edit: (tape, A, kit) => {
    const cut = A.end - 0.6, frame = kit.one(A.subject, null, 3);
    kit.add({ type: "wide", subject: A.subject, t0: A.start, t1: cut, key: A.keyT, frame: kit.whole, prefer: { broadcast: 1 } });
    kit.add({ type: "finale", subject: A.subject, t0: cut, t1: A.end, key: cut, frame, prefer: { iso: 1, orbit: 1 } });
    o.edit(tape, A, { ...kit, add() {} });
  } });
  // The edit's own beats go nowhere; the hooks still see the last one.
  const d = build(P, SHAPES[0], { job });
  assert.equal(d.tail, TAIL);
  assert.equal(d.built.shots.at(-1).beat, "finale");
  rests(runOut(P, d, SHAPES[0], "finale"), "finale");

  // Hooks given something they cannot use leave it be.
  const tape = readTape(P.s, P.frames), A = analyze(tape, { whistle: true }), tail = tailFor(tape, A, {});
  const odd = { type: "x", subject: "nobody", t0: 0, t1: tape.len, tail: 1 };
  assert.equal(endBeat(odd, tape, A, {}, { tail }).tail, 0);
  const shot = { dur: 2, t0: 0, subject: A.subject, of: odd };
  assert.equal(endLean(shot, odd, tape), 0);
  assert.ok(endClock(shot, { tail: 0, tape, A })(2) < 2);
  const list = [];
  endPoints(list, shot, tape, A, 2, { tail: 0, stopped: true });
  assert.equal(list.length, 2);
  assert.equal(afterFrame(WORLD, P.s, readTape(P.s, P.frames), shot), null);
});

test("a last shot that ends looking through a bystander, or too close, costs more", () => {
  const P = pinned(PINS.endCrowd), d = build(P), { tape, shots } = d.built, beat = shots.at(-1).of;
  const D = driftOf(P.s, P.frames.at(-1)), q = D.at(beat.subject, d.tail);
  const by = D.all(d.tail).filter((o) => !D.fell(o.id)).sort((a, b) => Math.hypot(a.x - q.x, a.y - q.y) - Math.hypot(b.x - q.x, b.y - q.y))[0];
  const from = (x, y, z) => ({ dur: 2, poseAt: (u, e) => Object.assign(e, { x, y, z }) });
  const k = 12 / Math.hypot(by.x - q.x, by.y - q.y);
  const behind = endLean(from(q.x + (by.x - q.x) * k, q.y + (by.y - q.y) * k, 1.5), beat, tape);
  const above = endLean(from(q.x + 2, q.y + 2, 40), beat, tape);
  assert.ok(above > -0.1 && behind < above - 0.5, `${behind} against ${above}`);
  // And so does one he ends up against.
  const close = endLean(from(q.x + 1.5, q.y, 1.5), beat, tape);
  assert.ok(close < above - 4, `${close} against ${above}`);
});

// A stand-in for recorded contact that lays two men 3 yards off the tape.
function recording(P, { long = true } = {}) {
  const { s } = P, { hero, mate } = castOf(s, P.frames.at(-1));
  const calls = [];
  const pose = (id, t, k) => {
    const p = s.byId[id], u = Math.min(1, t / 0.8), Q = new Pose();
    const x = p.x + 3 * u + k * 0.6, y = p.y + 1.5 * u, z = 1 - 0.75 * u;
    Q.p[1] = [x, y, z]; Q.p[B.head] = [x + 0.8 * u, y, z + 0.8 * (1 - u)];
    SIDES.forEach((S, i) => (Q.p[S.foot] = [x - 0.9 * u, y + (i ? 0.15 : -0.15), 0.1]));
    return Q;
  };
  const rec = { scale: 1, deadAt: s.t, end: s.t + (long ? 2.8 : 0.4), at: (t) => new Map([hero, mate].map((id, k) => [id, { kind: "tackle", pose: pose(id, t - s.t, k) }])) };
  const slot = { recording: rec, update(v) { calls.push({ ...v, x: s.byId[hero].x }); if (v.state.phase === "dead") rec.end = s.t + 2.8; return new Map(); } };
  return { hero, mate, rec, calls, pose, core: { contact: slot } };
}

test("the pair is held where recorded contact lays them", () => {
  const P = PLAYS.tackle, R = recording(P);
  const world = { ...WORLD, parts: { theme: { road: false }, players: { core: R.core, frame: { play: P.s, ctx: { replay: true } } } }, fall() { throw new Error("recordedFall would end the recording"); } };
  const d = build(P, SHAPES[0], {}, world);
  assert.equal(R.calls.length, 0, "a whole recording is only read");
  const c = d.at(P.play.len + d.tail, SHAPES[0], DT, true, {});
  for (const [k, id] of [R.hero, R.mate].entries()) {
    const b = bodyOf(R.pose(id, d.tail, k));
    for (const q of [b.head, b.pelvis, ...b.feet]) assert.ok(inside(c, SHAPES[0], ...q, 0.02), id);
  }
  // A stand-in world that answers `fall` is heard too.
  const fall = readFall(R.core, P.s, { play: P.s, ctx: { replay: true } });
  const b = bodyOf(R.pose(R.hero, 1, 0)), r = fall.at(R.hero, 1);
  assert.deepEqual(r.pts, [b.head, b.pelvis, ...b.feet]);
  assert.equal(r.down, b.down);
  assert.ok(driftOf(P.s, P.frames.at(-1), { fall: fallOf({ fall: () => fall }, P.s, P.frames.at(-1)) }).known);
});

test("a short recording is finished only once the replay is showing", () => {
  const P = PLAYS.tackle, R = recording(P, { long: false }), p = P.s.byId[R.hero], x = p.x, before = stateOf(P.s);
  const world = (ctx) => ({ parts: { players: { core: R.core, frame: { play: { ...P.s, phase: "live", t: 1 }, ctx } } } });
  assert.equal(fallOf(world({ replay: false }), P.s, P.frames.at(-1)), null);
  assert.equal(R.calls.length, 0, "live play is left alone");
  p.x = x + 20; // as the tape has him mid-replay
  const fall = fallOf(world({ replay: true, deadFor: 0 }), P.s, P.frames.at(-1));
  assert.equal(p.x, x + 20);
  p.x = x;
  assert.ok(fall && fall.ids.includes(R.hero));
  assert.ok(Math.abs(R.calls[0].x - x) < 1e-3, "finished where the whistle found him");
  assert.equal(R.calls.at(-1).state.t, 1, "playback picks up where it was");
  assert.equal(stateOf(P.s), before);
  R.rec.deadAt = P.s.t + 1;
  assert.equal(readFall(R.core, P.s, { play: P.s, ctx: { replay: true } }), null, "another play's recording");
});

test("stand-in worlds without parts or a fall still get an ending", () => {
  const P = PLAYS.sack, f = P.frames.at(-1), warn = console.warn;
  console.warn = () => {};
  try {
    for (const w of [null, {}, { parts: {} }, { parts: { players: {} } }, { parts: { players: { core: {} } } }, { fall() { throw new Error("no"); } }, { fall: () => ({ ids: [P.s.qb.id] }) }]) {
      const D = driftOf(P.s, f, { fall: fallOf(w, P.s, f) });
      assert.ok(!D.known && D.at(D.hero, 1.2).pts.flat().every(Number.isFinite));
    }
  } finally { console.warn = warn; }
  assert.equal(build(P, SHAPES[0], {}, {}).tail, TAIL);
});

// The host, with a loop that steps as snap-flow's does.
function host(P, d, more) {
  const R = rig(P, { size: { w: 1280, h: 720 }, isNew: true, building: false, world: { world: { fpReplay: () => d } } }, more);
  const lp = R.start(P.play.last - 20), carry = createCarryOn();
  R.cam.update(P.s, DT);
  assert.ok(replayAngles.select("broadcast"));
  R.lp = lp;
  R.now = 1000;
  R.step = (n = 1) => {
    for (let i = 0; i < n; i++) {
      if (!lp.paused) {
        if (lp.hold > 0) { lp.hold -= DT; if (lp.hold <= 0) { lp.hold = 0; lp.i = 0; } }
        else if ((lp.i += lp.speed) >= P.play.last) { lp.i = P.play.last; lp.hold = 0.55; }
      }
      R.app.cut = false;
      R.c = R.tick();
      carry.frame(R.app.state, R.app, false, false);
      R.clock = carry.clock((R.now += 1000 * DT));
    }
    return R.cam.extra;
  };
  R.into = (n = 20) => { lp.i = P.play.last - 5; lp.hold = 0; lp.paused = false; R.step(6 + n); assert.ok(R.cam.extra.contactReplay); return R.cam.extra; };
  return R;
}
const taped = (x) => !x || (x.contactReplay === undefined && x.state === undefined && x.replay === undefined);

test("the host plays the ending through, wraps cleanly and plays it again", () => {
  const P = PLAYS.tackle, d = build(P), R = host(P, d);
  R.step(19);
  assert.ok(taped(R.cam.extra));
  const first = { ...R.step() };
  assert.ok(first.contactReplay && first.deadFor === 0 && !R.app.cut, "no cut at the handover");
  assert.ok(first.bare && first.art === null && first.coach);
  let drawn = 0;
  drawArt(new Proxy({}, { get: (_, k) => (k === "cue" ? undefined : () => drawn++) }), readFrame(first));
  assert.equal(drawn, 0);
  let n = 1;
  while (R.lp.hold > 0 && n < 400) { R.step(); if (R.lp.hold > 0) { assert.ok(Math.abs(R.cam.extra.deadFor - n * DT) < 1e-6); n++; } }
  assert.ok(Math.abs(n * DT - (d.tail + AFTER_REST)) < 0.06);
  assert.ok(taped(R.cam.extra) && R.app.cut && R.lp.i === 0, "wraps with a cut");
  assert.equal(R.clock, R.now);
  assert.notEqual(R.into().state.result, first.state.result);
});

test("pause, half speed, lines and the panel during the ending", () => {
  const P = PLAYS.tackle, d = build(P), R = host(P, d);
  const at = R.into().deadFor, clock = R.clock, c = cam(R.c);
  R.lp.paused = true;
  assert.equal(R.step(30).deadFor, at);
  assert.equal(R.clock, clock);
  assert.deepEqual(cam(R.c), c);
  R.lp.paused = false;
  R.lp.speed = 0.5;
  assert.ok(Math.abs(R.step(30).deadFor - at - 0.25) < 1e-6);
  assert.ok(Math.abs(R.clock - clock - 250) < 1e-3);
  R.cam.lines = true;
  const lined = R.step();
  assert.ok(lined.contactReplay && !lined.bare && lined.lens === false);
  R.cam.lines = false;
  assert.ok(R.step().bare);
  R.room.side = 0.3;
  R.step(40);
  assert.ok(R.cam.extra.contactReplay && !R.app.cut);
  const q = d.built.tape.P(d.built.shots.at(-1).subject, d.built.tape.len + R.cam.extra.deadFor);
  assert.ok(inside(R.c, { ...SHAPES[0], side: 0.3 }, ...q.pts[1], 0.02));
  R.calm = true;
  assert.ok(R.step(5).contactReplay && cam(R.c).every(Number.isFinite));
  let n = 0;
  while (R.lp.hold > 0 && n++ < 400) R.step();
  assert.ok(taped(R.cam.extra));
});

test("scrubbing, another angle and the next snap hand back to the tape", () => {
  const P = PLAYS.tackle, d = build(P), R = host(P, d);
  // Scrubbing away, and scrubbing onto the end.
  R.into();
  Object.assign(R.lp, { i: P.play.last - 10, hold: 0, paused: true });
  assert.ok(taped(R.step()) && R.app.cut);
  R.lp.i = P.play.last;
  assert.ok(taped(R.step(5)));
  R.into();
  Object.assign(R.lp, { i: P.play.last, hold: 0, paused: true });
  assert.ok(taped(R.step(5)));
  // A hold that play did not run into.
  Object.assign(R.lp, { hold: 1, paused: false });
  assert.ok(taped(R.step(5)));
  // Another angle.
  for (const id of ["all22", "helmet"]) {
    R.into();
    replayAngles.select(id);
    assert.ok(taped(R.step()) && R.app.cut && R.lp.hold <= 0.55);
    assert.equal(R.clock, R.now);
    replayAngles.select("broadcast");
    assert.ok(taped(R.step(3)));
  }
  // The next snap.
  R.into();
  const old = R.lp;
  R.app.loopReplay = null;
  R.app.state = { ...P.s, phase: "presnap" };
  R.cam.update(R.app.state, DT);
  assert.ok(taped(R.cam.extra) && old.hold <= 0.55);
  R.app.state = P.s;
  R.start(P.play.last).hold = 1;
  R.cam.update(P.s, DT);
  replayAngles.select("broadcast");
  R.cam.update(P.s, DT);
  assert.ok(taped(R.cam.extra));
});

test("a director that fails to give an ending leaves the tape up", () => {
  const A = createAfter(), app = {}, play = { last: 100 }, lp = { i: 99, hold: 0, speed: 1, paused: false };
  const D = { tail: 1, after() { throw new Error("no"); } }, out = {};
  A.follow(app, D, lp, play, DT, true);
  A.seen(lp, play);
  Object.assign(lp, { i: 100, hold: 0.55 });
  const warn = console.warn;
  console.warn = () => {};
  try { assert.equal(A.follow(app, D, lp, play, DT, true), 0); } finally { console.warn = warn; }
  assert.equal(A.extra(out, false), out);
  assert.equal(lp.hold, 0.55);
});
