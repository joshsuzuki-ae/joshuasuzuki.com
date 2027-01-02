// The teach tape's helmet view keeps its own remembered spacing
// (qb/js/gameday/tape-kept.js). The helmet replay moves men off the lens
// and the teach tape does not, so what one kept is wrong on the other.
import test from "node:test";
import assert from "node:assert/strict";
import { createSnapFlow } from "../qb/js/app/snap-flow.js";
import { createGameEvents } from "../qb/js/app/game-events.js";
import { createTapeControl } from "../qb/fp/js/hud/result-tape.js";
import { createStateOverlay, replayViewState, seriesDeadState } from "../qb/fp/js/view.js";
import { withRecording } from "../qb/fp/js/motion/tape-recording.js";
import { createAftermath } from "../qb/gfx/anim/aftermath.js";
import { momentOf, createApart, createMotion, aheadX, aheadY } from "../qb/js/gameday/motion.js";
import { createTapeMemory, rememberApart } from "../qb/js/gameday/tape-kept.js";
import { SOLID } from "../qb/js/sim/solid.js";
import { DT, PHASES, played } from "./qb-camera-plays.js";

const P = played("2027-02-01", "mccarthy", "best");
const noop = () => {};
const UI = ["refresh", "closeMenu", "loading", "loaded", "gameReady", "summary", "snapStarting", "snapStarted", "bark", "banner", "shake", "cheer", "lowerThird", "dots", "replayStarted"];

// The real flow and teach tape transport, read as main.js reads them.
function page(frames = P.frames, Q = P) {
  const clock = { t: 1000 };
  const app = { game: {}, scenario: {}, state: Q.s, paused: false, frames, replay: null, loopReplay: null, eventsSeen: 0, lastPhase: "dead", lastEntry: { grade: { best: null, notes: [] } }, recorded: true };
  let ctl;
  const ui = { ...Object.fromEntries(UI.map((k) => [k, noop])), tape: (b) => ctl.reached(!!b), radio: { call: noop, relay: noop, said: noop, cut: noop, hide: noop } };
  const flow = createSnapFlow({ app, events: createGameEvents(), oracle: { analyze: async () => null, daily: async () => null }, prefs: { playbook: "mccarthy" }, savePrefs: noop, tendencies: { observe: noop }, dateKey: "2026-12-29", ui, clock: { now: () => clock.t, later: () => 1, cancel: noop } });
  ctl = createTapeControl({ app, flow, now: () => clock.t, dt: DT });
  const overlay = createStateOverlay();
  const R = { app, flow, ctl };
  R.frame = () => {
    const tape = withRecording(app.replay ? flow.tape : flow.loopTape, Q.s, app.frames);
    return { tape, state: replayViewState(Q.s, tape, overlay) };
  };
  R.tick = () => {
    clock.t += DT * 1000;
    if (app.replay && app.replay.holdUntil && app.replay.holdUntil !== Infinity) clock.t = app.replay.holdUntil + 1;
    flow.tick(DT, clock.t);
    return R.frame();
  };
  R.loop = () => { flow.stopReplay(); flow.startLoopReplay(); };
  // Opened from the loop's first step, so the players stand there.
  R.teach = () => { flow.stopReplay(); flow.startLoopReplay(); flow.startReplay(); ctl.attach(); ctl.setSpeed(1); };
  R.seek = (i) => { flow.toggleLoopPause(true); flow.setLoopTime((i + 1e-9) * DT); return R.frame(); };
  R.teachSeek = (i) => { ctl.pause(); ctl.seek((i + 1) * DT); return R.frame(); };
  return R;
}

// An easer that settles toward a different offset on each tape.
function toy() {
  const E = { v: 0 };
  const mem = createTapeMemory({ keep: (s) => (s.v = E.v), recall: (a, b, k) => (E.v = a.v + (b.v - a.v) * k) });
  E.at = ({ tape, state }, { eyes = P.s.qb.id, cut = false } = {}) => {
    const goal = (tape.duration === undefined ? 1 : 0) + tape.step / 1000;
    mem.frame(momentOf(state, tape), tape.fraction * DT, eyes, 1, DT);
    mem.step(cut, (c, still) => { if (!still) E.v = c ? goal : E.v + (goal - E.v) * 0.5; });
    return E.v;
  };
  return E;
}

function watchLoop(R, at, o) {
  R.loop();
  const seen = [at(R.frame(), { ...o, cut: true })];
  for (let i = 0; i < 5000 && !(R.app.loopReplay.hold > 0); i++) { const f = R.tick(); seen[f.tape.step] = at(f, o); }
  assert.ok(R.app.loopReplay.hold > 0, "the loop reaches its end");
  return seen;
}
// Plays the teach tape through. `stops` are the steps captions came up on.
function watchTeach(R, at, o) {
  R.teach();
  const seen = [at(R.frame(), { ...o, cut: true })], stops = [];
  for (let i = 0; i < 5000 && R.app.replay.i < P.frames.length - 3; i++) {
    const f = R.tick();
    seen[f.tape.step] = at(f, o);
    if (f.tape.holding) stops.push(f.tape.step);
  }
  return { seen, stops };
}
const near = (a, b, why) => assert.ok(Math.abs(a - b) < 1e-9, `${why}: ${a} vs ${b}`);

test("the flow says which tape is the teach tape, and the picture is told", () => {
  const R = page(), ov = createStateOverlay();
  R.teach();
  const { tape, state } = R.tick();
  assert.equal(tape.teach, true);
  assert.equal(momentOf(state, tape).teachTape, true);
  assert.equal(replayViewState(P.s, tape).teachTape, true);
  // A Situation's next down is not laid over a replay.
  assert.equal(seriesDeadState(state, { down: 2, togo: 5, los: 50 }, true, createStateOverlay()), state);
  // The aftermath hands on the frame as it is.
  const A = createAftermath({ contact: null });
  A.tell({ state: P.s, id: 1, dt: DT, last: P.frames.length - 1 });
  assert.equal(A.frame({ state, now: 5, replay: true, tape }).state.teachTape, true);
  // One overlay serves both tapes.
  assert.equal(replayViewState(P.s, tape, ov).teachTape, true);
  R.loop();
  const L = R.frame();
  assert.ok(!L.tape.teach);
  assert.equal(L.state.teachTape, false);
  assert.equal(replayViewState(P.s, L.tape, ov).teachTape, false);
});

test("after the helmet replay, the teach tape's helmet view plays onto its captions without a hop", () => {
  const alone = watchTeach(page(), toy().at);
  assert.ok(alone.stops.length >= 3, "the tape stops on captions");
  const R = page(), E = toy();
  const loop = watchLoop(R, E.at);
  const { seen, stops } = watchTeach(R, E.at);
  for (const i of stops) near(seen[i], alone.seen[i], `caption at ${i}`);
  seen.forEach((v, i) => near(v, alone.seen[i], `step ${i}`));
  // Each view still gives back what it kept.
  const x = stops[1] + 5;
  near(E.at(R.teachSeek(x)), seen[x], "sought on the teach tape");
  for (let i = x + 1; i <= x + 4; i++) near(E.at(R.teachSeek(i)), seen[i], `dragged on to ${i}`);
  R.loop();
  near(E.at(R.seek(x), { cut: true }), loop[x], "sought on the helmet replay");
  near(E.at(R.seek(x + 1)), loop[x + 1], "dragged on there");
});

test("after the teach tape's helmet view, the helmet replay settles as it would alone", () => {
  const R = page(), E = toy();
  watchTeach(R, E.at);
  R.loop();
  near(E.at(R.seek(60), { cut: true }), toy().at(R.frame(), { cut: true }), "nothing of the teach tape is put back");
});

test("from outside both tapes share, and every view of a play stays kept", () => {
  const R = page(), E = toy(), out = { eyes: null };
  const loop = watchLoop(R, E.at, out);
  R.teach();
  near(E.at(R.teachSeek(60), { ...out, cut: true }), loop[60], "shared from outside");
  const helmet = watchLoop(R, E.at);
  const { seen } = watchTeach(R, E.at);
  E.at(R.teachSeek(60), { ...out, cut: true });
  near(E.at(R.teachSeek(60), { cut: true }), seen[60], "teach helmet");
  R.loop();
  near(E.at(R.seek(60), { cut: true }), helmet[60], "helmet replay");
  near(E.at(R.seek(60), { ...out, cut: true }), loop[60], "outside");
});

// The standard renderer's spacing, driven as scene.js drives it.
function spacer(Q = P) {
  const apart = rememberApart(createApart()), motion = createMotion();
  let last = null, now = 1;
  return ({ tape, state }, { cut = false } = {}) => {
    const play = momentOf(state, tape), eyes = Q.s.qb.id, x = tape.step;
    cut = cut || last === null || x < last;
    const dt = cut ? 0 : (x - last) * DT;
    last = x; now += DT;
    const ctx = { state: play, lead: 0, huddle: false, fallers: null, deadFor: 0, replay: true, snap: cut, eyes, eyesUp: 0, alone: false, playDt: dt, gentleTurns: true };
    const list = [...Q.s.offense, ...Q.s.defense].map((p) => ({ p, pose: motion.pose(p, ctx, now), x: aheadX(p, 0), y: aheadY(p, 0), fixed: p.id === eyes }));
    apart.frame(play, 0, eyes, 1, DT);
    apart.update(list, 1, DT, cut, true, dt);
    return list.map((it) => [it.x - it.p.x, it.y - it.p.y]);
  };
}
const gap = (a, b) => Math.max(...a.map((v, i) => Math.hypot(v[0] - b[i][0], v[1] - b[i][1])));

// Plays `Q` through on the helmet replay, then seeks on the teach tape.
function soughtApart(Q) {
  const R = page(Q.frames, Q), at = spacer(Q), loop = watchLoop(R, at);
  R.teach();
  // The step at which settling afresh differs most from playing there.
  let x = 100, most = -1, fresh;
  for (let i = 20; i < Q.frames.length - 20; i += 10) {
    const v = spacer(Q)(R.teachSeek(i), { cut: true }), g = gap(v, loop[i]);
    if (g > most) { x = i; most = g; fresh = v; }
  }
  const f = R.teachSeek(x);
  assert.ok(gap(fresh, loop[x]) > 0.1, "settling afresh differs");
  assert.ok(gap(at(f, { cut: true }), fresh) < 1e-6);
  R.loop();
  assert.ok(gap(at(R.seek(x), { cut: true }), loop[x]) < 1e-5, "the helmet replay still has its own");
}

test("real spacing sought on the teach tape is not the helmet replay's", () => {
  // Without solid bodies, where more of the spacing is drawn.
  const was = SOLID.on;
  SOLID.on = false;
  try { soughtApart(played("2027-02-01", "mccarthy", "best")); } finally { SOLID.on = was; }
});

test("with solid bodies real spacing sought on the teach tape is not the helmet replay's", () => {
  // A sack, where solid bodies drawn at life size still need room.
  const sack = played("2027-01-01", "shanahan", "hold");
  assert.equal(sack.s.solid, 1);
  soughtApart(sack);
});

test("the flow tells both tapes the step that first shows the catch", () => {
  const s = P.s, cf = s.catchFrom, c = P.frames.findIndex((f) => PHASES[f.at(-1)] === "yac");
  assert.ok(cf && c > 0);
  // A stand-in film has the flow record the play again.
  const R = page([]);
  let i = 0;
  try {
    s.catchFrom = null;
    R.app.runFilm = { step() { s.phase = PHASES[P.frames[i].at(-1)]; if (i++ === c) s.catchFrom = cf; return i === P.frames.length; } };
    assert.ok(R.flow.skipFilm());
  } finally { s.catchFrom = cf; s.phase = "dead"; }
  R.loop();
  assert.equal(R.frame().tape.catchStep, c);
  assert.equal(R.frame().state.catchStep, c);
  R.teach();
  assert.equal(R.frame().tape.catchStep, c);
});
