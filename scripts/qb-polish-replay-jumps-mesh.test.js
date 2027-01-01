// The mesh ease on First Person's replays (qb/js/gameday/tape-mesh.js,
// qb/fp/js/motion/tape-recording.js): one moment of a tape draws the back in
// one place, however that moment was reached.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { command, createSnap, step } from "../qb/js/sim/engine.js";
import { createRunFilm } from "../qb/js/sim/run-film.js";
import { createSnapFlow } from "../qb/js/app/snap-flow.js";
import { createGameEvents } from "../qb/js/app/game-events.js";
import { SNAP_OPTIONS } from "../qb/fp/js/options.js";
import { createStateOverlay, replayViewState } from "../qb/fp/js/view.js";
import { withRecording } from "../qb/fp/js/motion/tape-recording.js";
import { createMeshEase, momentOf } from "../qb/js/gameday/motion.js";
import { plannedMesh, meshShort } from "../qb/js/gameday/option-mesh.js";
import { createDriver } from "../qb/gfx/anim/driver.js";
import { parseClips } from "../qb/js/gameday/captured.js";
import { resolveTheme } from "../qb/js/render/teams.js";
import { DT, PHASES, record } from "./qb-camera-plays.js";

const read = (f) => fs.readFileSync(new URL(`../qb/${f}`, import.meta.url), "utf8");
const noop = () => {};
const vec = (e) => (e ? [e.dx, e.dy] : [0, 0]);
const len = (v) => Math.hypot(v[0], v[1]);
const same = (a, b, why) => assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-9, `${why}: ${a} vs ${b}`);

// A play taped as snap-flow tapes it. `act` is [seconds, command].
function taped(concept, act = null, more = {}) {
  const s = createSnap({ seed: 7, knobs: KNOBS, auto: false, ballX: 26.67, dir: 1, formation: "gunTrey", concept, kill: "stick", coverage: "cover3", los: 40, down: 1, togo: 10, ...SNAP_OPTIONS, playerEyes: true, ...more });
  command(s, { type: "set" });
  for (let i = 0; i < 900 && s.phase === "presnap"; i++) {
    command(s, { type: "hut" });
    step(s);
  }
  const frames = [];
  let done = !act;
  for (let i = 0; i < 1500 && s.phase !== "dead"; i++) {
    if (!done && s.t >= act[0] - 1e-6) done = !!command(s, typeof act[1] === "function" ? act[1](s) : act[1]);
    step(s);
    record(s, frames);
  }
  assert.ok(done, `${concept}: the call was taken`);
  assert.equal(s.phase, "dead");
  const film = s.run ? createRunFilm(s) : null;
  for (let i = 0; i < 1500 && film && !film.done; i++) {
    film.step(DT);
    record(s, frames);
  }
  assert.ok(!film || film.done, `${concept}: the film ends`);
  s.phase = "dead";
  return { s, frames, back: s.offense.find((p) => p.routeKey === "mesh") };
}

const pass = (s) => ({ type: "throw", id: s.reads[0].id, throwType: "bullet" });
const GIVE = taped("rpoStick");
const EARLY = taped("rpoStick", [0.3, { type: "give" }]);
const THROW = taped("rpoStick", [0.3, pass]);
const KEEP = taped("zoneRead", [0.4, { type: "keep" }]);
const SHOVEL = taped("shovel");
const RIDES = [GIVE, EARLY, THROW, KEEP, SHOVEL];

// The real flow over a taped play, read as main.js reads it.
function replay(P, { marked = true } = {}) {
  const clock = { t: 1000 };
  const app = { game: {}, scenario: {}, state: P.s, paused: false, frames: P.frames, replay: null, loopReplay: null, eventsSeen: 0, lastPhase: "dead", lastEntry: { grade: { best: null, notes: [] } }, recorded: true };
  const ui = { refresh: noop, closeMenu: noop, loading: noop, loaded: noop, gameReady: noop, summary: noop, snapStarting: noop, snapStarted: noop, bark: noop, banner: noop, shake: noop, cheer: noop, lowerThird: noop, dots: noop, replayStarted: noop, tape: noop, radio: { call: noop, relay: noop, said: noop, cut: noop, hide: noop } };
  const flow = createSnapFlow({ app, events: createGameEvents(), oracle: { analyze: async () => null, daily: async () => null }, prefs: { playbook: "reid" }, savePrefs: noop, tendencies: { observe: noop }, dateKey: "2026-12-31", ui, clock: { now: () => clock.t, later: () => 1, cancel: noop } });
  const overlay = createStateOverlay(), ease = createMeshEase();
  flow.startLoopReplay();
  const R = { app, flow, ease, now: 10 };
  R.frame = (dt = DT) => {
    clock.t += dt * 1000;
    R.now += dt;
    flow.tick(dt, clock.t);
    const tape = app.replay ? flow.tape : flow.loopTape;
    if (marked) withRecording(tape, P.s, app.frames);
    return { tape, state: replayViewState(P.s, tape, overlay) };
  };
  R.draw = (dt = DT, cut = false) => {
    const { tape, state } = R.frame(dt);
    R.tape = tape;
    return vec(ease.update(momentOf(state, tape), R.now, cut, true, tape));
  };
  R.seek = (i) => {
    flow.toggleLoopPause(true);
    flow.setLoopTime(i * DT);
    // Seconds can land a hair under the step asked for.
    if (R.app.loopReplay.i < i) flow.setLoopTime((i + 1e-9) * DT);
  };
  return R;
}

// What a fresh picture draws at step `i`, reached directly.
const direct = (R, i) => {
  R.seek(i);
  const { tape, state } = R.frame();
  return vec(createMeshEase().update(momentOf(state, tape), 0, false, true, tape));
};
const index = (tape) => tape.step + tape.fraction;

// The ease over the start of a tape, checked against live play.
function curve(P, n = 90) {
  const R = replay(P), plain = createMeshEase(), out = [];
  plain.update({ ...P.s, phase: "presnap" }, 0);
  for (let i = 0; i < Math.min(n, P.frames.length); i++) {
    R.seek(i);
    const { tape, state } = R.frame();
    const m = momentOf(state, tape);
    const want = vec(plain.update(m, (i + 1) * DT, false, true));
    const got = vec(R.ease.update(m, 123, false, true, tape));
    same(got, want, `${P.s.concept} step ${i}`);
    out.push(len(got));
  }
  return out;
}

// On a planned mesh (gameday/option-mesh.js) the back runs close by the
// quarterback himself, and the ease closes only what the plan leaves over
// 0.95 yd. The plays are looked at as planned, and given a wider meeting
// so that the other checks still have an ease to follow.
const PLANNED = plannedMesh(GIVE.s);
const slots = (P) => [P.s.offense.indexOf(P.s.qb) * 7, P.s.offense.indexOf(P.back) * 7];
// Plans the meeting `gap` yd apart, on the side it was planned on.
function plan(P, gap) {
  const m = P.s.mesh, d = Math.hypot(m.x - m.qx, m.y - m.qy);
  P.s.mesh = { ...m, x: m.qx + ((m.x - m.qx) / d) * gap, y: m.qy + ((m.y - m.qy) / d) * gap };
}

// Meets 1.5 yd apart, with the back's path drawn in round that spot.
function widened(P) {
  if (!plannedMesh(P.s)) return P;
  plan(P, 1.5);
  const m = P.s.mesh, [q, b] = slots(P), near = (v) => 0.4 * Math.tanh(v / 2);
  P.frames = P.frames.map((f) => {
    const g = f.slice();
    g[b] = f[q] + m.x - m.qx + near(f[b] - f[q]);
    g[b + 1] = f[q + 1] + m.y - m.qy + near(f[b + 1] - f[q + 1]);
    return g;
  });
  return P;
}

// Runs `look` on a widened play with another plan and path.
function meanwhile(P, mesh, frames, look) {
  const was = [P.s.mesh, P.frames];
  [P.s.mesh, P.frames] = [mesh, frames];
  try { return look(); } finally { [P.s.mesh, P.frames] = was; }
}
const asPlanned = PLANNED ? RIDES.map((P) => ({ P, mesh: P.s.mesh, frames: P.frames })) : [];
RIDES.forEach(widened);

test("a planned mesh eases the back in only by what the plan leaves over", { skip: !PLANNED && "no planned mesh" }, () => {
  for (const { P, mesh, frames } of asPlanned) meanwhile(P, mesh, frames, () => {
    const short = meshShort(P.s, 0.95), most = Math.max(...curve(P));
    assert.ok(most <= short + 1e-9, `${P.s.concept} eases ${most} of ${short}`);
  });
  meanwhile(GIVE, GIVE.s.mesh, GIVE.frames, () => {
    plan(GIVE, 1.15);
    const most = Math.max(...curve(GIVE));
    assert.ok(most <= 0.2 + 1e-9 && most > 0.19, `a plan 0.2 yd too wide eases ${most}`);
  });
  // A press that waits for the ride does not end it.
  const held = widened(taped("rpoStick", [0.5, pass], { auto: true })), d = held.s.drop, ti = held.s.throwInfo;
  assert.ok(ti && ti.commandT < d.mesh && ti.t >= d.ride - 0.02, "the press waits for the ride");
  const c = curve(held, Math.round(d.ride * 60) + 30), end = Math.round(d.mesh * 60);
  assert.ok(c[end - 3] > 0.4 && c[end + 18] < 0.1, `rides on to the mesh (${c[end - 3]}, then ${c[end + 18]})`);
});

test("on a tape the ease follows the curve live play draws at full speed", () => {
  for (const P of RIDES) {
    const most = Math.max(...curve(P));
    assert.ok(most > 0.3, `${P.s.concept} steps in (${most})`);
  }
  assert.ok(THROW.s.throwInfo && THROW.s.throwInfo.t < (PLANNED ? THROW.s.drop.mesh : 0.8) && KEEP.s.optionKeep);
  // An option keep ends the ride early, whichever moment is asked for first.
  const at = PLANNED ? Math.round((KEEP.s.mesh.t + 0.3) * 60) : 36;
  const again = () => replay({ ...KEEP, frames: KEEP.frames.slice() });
  const late = direct(again(), at);
  const R = again();
  direct(R, 2);
  same(direct(R, at), late, "option keep");
  assert.ok(len(late) < 0.1 && len(direct(replay(widened(taped("zoneRead"))), at)) > 0.4, "the keep has let go");
});

test("pause, scrubbing, Home and cuts all draw a moment the same", () => {
  const R = replay(GIVE);
  const ref = [0, 5, 12.5, 24, 40, 44.25, 70].map((i) => [i, direct(R, i)]);
  assert.ok(len(ref[3][1]) > 0.4);
  for (const [i, want] of [...ref, ...[...ref].reverse()]) {
    R.seek(i);
    same(R.draw(DT, true), want, `cut to ${i}`);
    for (let n = 0; n < 5; n++) same(R.draw(0.1), want, `paused at ${i}`);
    same(R.draw(DT), want, `still at ${i}`);
  }
  // Home, with and without a cut.
  for (const cut of [false, true]) {
    R.seek(24);
    R.draw();
    R.flow.setLoopTime(0);
    same(R.draw(DT, cut), ref[0][1], "back at the start");
  }
});

test("slow motion and any frame rate draw the same curve", () => {
  const R = replay(GIVE), seen = [];
  for (const [speed, dt] of [[1, DT], [0.5, DT], [0.5, 1 / 144], [1, 1 / 30]]) {
    R.flow.setLoopTime(0);
    R.flow.toggleLoopPause(false);
    R.app.loopReplay.speed = speed;
    for (let n = 0; n < 1000 && R.app.loopReplay.i < 60; n++) {
      const got = R.draw(dt);
      seen.push([index(R.tape), got]);
    }
    assert.ok(R.app.loopReplay.i >= 60, "the tape plays on");
  }
  for (const [i, got] of seen) same(got, direct(R, i), `step ${i}`);
  // Between steps it moves on smoothly.
  let was = direct(R, 0);
  for (let i = 0.25; i < 80; i += 0.25) {
    const v = direct(R, i);
    assert.ok(Math.hypot(v[0] - was[0], v[1] - was[1]) < 0.03, `smooth at ${i}`);
    was = v;
  }
});

test("the teach tape holds still on its captions and goes on from there", () => {
  const R = replay(GIVE), ref = replay(GIVE);
  R.flow.startReplay();
  R.app.replay.i = 0.5;
  let held = 0, was = null, at = -1;
  for (let n = 0; n < 400 && R.app.replay && R.app.replay.i < 60; n++) {
    const got = R.draw();
    const i = index(R.tape);
    if (R.tape.holding) held++;
    if (was) assert.ok(Math.hypot(got[0] - was[0], got[1] - was[1]) < 0.05, `no jump at ${i}`);
    if (i === at) same(got, was, "held");
    else if (n % 10 === 0 || was === null) same(got, direct(ref, i), `teach tape at ${i}`);
    was = got;
    at = i;
  }
  assert.ok(held > 100, "a caption was held");
});

test("the new renderer's players take the ease from the tape", () => {
  const b = fs.readFileSync(new URL("../qb/js/gameday/assets/mocap.bin", import.meta.url));
  const theme = resolveTheme({ playbook: "reid", seedKey: "mesh", kickoff: "day", weather: { kind: "clear" } });
  const driver = createDriver(parseClips(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)), theme, false, false);
  const R = replay(GIVE), id = GIVE.back.id;
  // Alone on the field, only the mesh moves him.
  const hide = new Set([...GIVE.s.offense, ...GIVE.s.defense].map((p) => p.id).filter((x) => x !== id));
  const want = new Map([3, 20, 42].map((i) => [i, direct(R, i)]));
  const drawn = (cut = false) => {
    const { tape, state } = R.frame();
    const it = driver.update({ state, theme, now: R.now, replay: true, tape, cut, hide }).list.find((q) => q.p.id === id);
    return [it.x - it.p.x, it.y - it.p.y];
  };
  for (const i of [20, 42, 3, 20]) {
    R.seek(i);
    same(drawn(), want.get(i), `seek to ${i}`);
    for (let n = 0; n < 10; n++) same(drawn(), want.get(i), `paused at ${i}`);
    same(drawn(true), want.get(i), `cut at ${i}`);
  }
});

test("both renderers and the page are wired to it", () => {
  assert.match(read("js/gameday/scene.js"), /meshEase\.update\(play, now, [^)]*, ctx\.replay, tape\)/);
  assert.match(read("gfx/anim/driver.js"), /meshEase\.update\(play, now, [^)]*, ctx\.replay, tape\)/);
  assert.match(read("fp/js/main.js"), /withRecording\(activeTape, s, app\.frames\)/);
  assert.match(read("fp/js/main.js"), /tape-recording\.js/);
  assert.doesNotMatch(read("js/main.js"), /withRecording|tape-recording/);
});

test("live play and tapes without a recording ease as before", () => {
  const R = replay(GIVE, { marked: false });
  R.seek(20);
  const { tape, state } = R.frame();
  const m = momentOf(state, tape);
  const run = (...more) => {
    const e = createMeshEase(), out = [];
    for (let n = 0; n < 20; n++) out.push(vec(e.update(m, n * DT, n === 12, true, ...more)));
    return out;
  };
  const plain = run();
  assert.deepEqual(run(tape), plain);
  assert.deepEqual(run(null), plain);
  assert.deepEqual(run({ ...tape, recording: { state: GIVE.s, frames: [new Float32Array(3)], view: (s) => s } }), plain, "a recording that doesn't fit");
  assert.deepEqual(run(withRecording({ ...tape }, THROW.s, THROW.frames)), plain, "another play's recording");
  assert.equal(len(plain[0]), 0);
  assert.ok(len(plain[11]) > 0.3);
  assert.equal(len(plain[12]), 0, "a cut still clears it");
  assert.equal(withRecording(null, GIVE.s, GIVE.frames), null);
  assert.equal(withRecording({ step: 0 }, GIVE.s, []).recording, undefined);
});

test("leaving the tape eases on from what it showed", () => {
  const R = replay(GIVE);
  // Just past the handoff.
  R.seek(PLANNED ? Math.round(GIVE.s.drop.mesh * 60) + 3 : 42);
  const was = R.draw();
  const next = vec(R.ease.update({ ...GIVE.s, phase: "dead" }, R.now + DT, false, false, null));
  assert.ok(len(next) > 0 && len(next) < len(was) && len(was) - len(next) < 0.08);
});

test("plays without a mesh ride are left alone", () => {
  const P = taped("zoneRun", null, { runType: "insideZone" });
  const R = replay(P);
  // From early on up to just past the handoff.
  const mesh = Math.round(P.s.drop.mesh * 60);
  for (const i of [5, mesh - 16, mesh + 4]) assert.equal(len(direct(R, i)), 0);
  // A back too far off to ride stays where he is.
  const far = GIVE.frames.map((f) => { const g = f.slice(); g[GIVE.s.offense.indexOf(GIVE.back) * 7 + 1] -= 4; return g; });
  const F = replay({ ...GIVE, frames: far });
  assert.equal(PHASES[far[20].at(-1)], "live");
  assert.equal(len(direct(F, 20)), 0);
});
