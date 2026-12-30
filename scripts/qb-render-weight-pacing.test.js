import test from "node:test";
import assert from "node:assert/strict";
import { capDivisor, calmDivisor, slowDivisor, createCap, createRefresh } from "../qb/fp/js/weight/refresh.js";
import { CALM, createCalm } from "../qb/fp/js/weight/calm.js";
import { LINGER } from "../qb/fp/js/weight/linger.js";
import { guardGovernor, createOverrun, GUARD } from "../qb/fp/js/weight/guard.js";
import { createPacing, pacingMode, IDLE } from "../qb/fp/js/weight/pacing.js";
import { createGovernor, createMeter } from "../qb/fp/js/perf.js";
import { createSplitGovernor, createNextPacer } from "../qb/fp/js/picture-next.js";
import { createFrameClock } from "../qb/js/gameday/interpolate.js";
import { createWeight } from "../qb/js/gameday/weight.js";
import { createCarryOn, paceAfter } from "../qb/fp/js/camera/carry-on.js";

const DT = 1 / 60;
const eased = (rate) => (rate === "slow" ? "calm" : rate); // either calmer rate
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} is not near ${b}`);

// Runs `seconds` of a screen at `hz` through a cap. Returns the stamps run on.
function screen(hz, seconds, { cap = createCap(), from = 1000, wobble = 0 } = {}) {
  const ran = [], ms = 1000 / hz;
  for (let i = 0; i < hz * seconds; i++) {
    const t = from + i * ms + (wobble ? (((i * 7919) % 13) / 6 - 1) * wobble : 0);
    if (cap.due(t)) ran.push(t);
  }
  return { ran, cap };
}
const gapsOf = (list) => list.slice(1).map((t, i) => t - list[i]);

test("fast screens are capped near 60 frames a second, evenly", () => {
  for (const [hz, want] of [[60, 60], [75, 75], [90, 90], [100, 100], [120, 60], [144, 72], [240, 60], [360, 60]]) {
    const { ran } = screen(hz, 4, { wobble: 0.3 });
    const tail = ran.filter((t) => t > 3000);
    near(tail.length / 2, want, 1.5, `${hz} Hz`);
    for (const g of gapsOf(tail)) near(g, 1000 / want, 1, `${hz} Hz gap`);
  }
  assert.equal(capDivisor(1000 / 119.88), 2);
  assert.equal(capDivisor(0.5), 1, "an uncapped test browser is left alone");
});

test("calm moments draw near 30, and never well under it", () => {
  assert.equal(calmDivisor(1000 / 60), 2);
  assert.equal(calmDivisor(1000 / 72), 2);
  assert.equal(calmDivisor(1000 / 50), 1);
  assert.equal(calmDivisor(1000 / 30), 1);
});

test("the stillest moments draw near 20, a whole number of frames apart", () => {
  for (const [hz, want] of [[60, 20], [120, 20], [144, 24], [165, 20.6], [240, 20], [360, 20], [59.94, 20]]) {
    const frame = (1000 / hz) * capDivisor(1000 / hz);
    near(1000 / (frame * slowDivisor(frame)), want, 0.1, `${hz} Hz`);
    assert.ok(frame * slowDivisor(frame) < 55);
  }
  for (const fps of [30, 50, 60, 72, 75, 90, 100, 110]) assert.ok(slowDivisor(1000 / fps) >= calmDivisor(1000 / fps));
  assert.equal(slowDivisor(1000 / 30), 1);
});

test("a frame that runs long on a fast screen is followed at once", () => {
  const { cap, ran } = screen(120, 2);
  const t = ran[ran.length - 1] + 25;
  assert.equal(cap.due(t), true);
  assert.equal(cap.due(t + 1000 / 120), false);
  assert.equal(cap.due(t + 2000 / 120), true);
});

test("the screen's rate survives long frames and follows a move to another screen", () => {
  const r = createRefresh();
  for (let i = 0; i < 120; i++) r.add(i % 2 ? 1000 / 60 : 1000 / 120);
  assert.equal(r.divisor, 2);
  for (let i = 0; i < 60; i++) r.add(1000 / 60);
  assert.equal(r.divisor, 2, "a second of long frames changes nothing");
  for (let i = 0; i < 200; i++) r.add(1000 / 60);
  assert.equal(r.divisor, 1);
  for (let i = 0; i < 120; i++) r.add(1000 / 120);
  assert.equal(r.divisor, 2);
});

// ---- moments
function game() {
  const s = { phase: "presnap", events: [], callsMade: [], offense: [{ x: 0, y: 4, vx: 0, vy: 0 }], defense: [{ x: 0, y: 8, vx: 0, vy: 0 }] };
  const app = { state: s, look: { yaw: 0, pitch: 0 }, held: {}, wasd: {}, frames: new Array(300), loopReplay: null, cut: false, paused: false, preview: null, game: {} };
  const view = { x: 0, y: 0, z: 1.8, yaw: 1.5, pitch: 0, fov: 70, mode: "helmet", snapped: false };
  const o = { s, app, view, busy: false, glide: false, kick: null, drive: false, onward: false };
  o.flow = { toggleLoopPause(v) {
    const lp = app.loopReplay;
    lp.paused = v;
    if (!v && lp.i >= app.frames.length - 1) { lp.i = 0; lp.hold = 0; }
    return v;
  } };
  o.host = { app, view, flow: o.flow, busy: () => o.busy, gliding: () => o.glide, kick: () => o.kick, driving: () => o.drive, onward: () => o.onward };
  o.calm = createCalm(o.host);
  o.run = (sec, k = 1, each = null) => {
    let out;
    for (let i = 0; i < Math.round(sec * 60); i++) { if (each) each(); out = o.calm.judge(app.state, k, DT); }
    return { ...out };
  };
  o.replay = () => { s.phase = "dead"; view.mode = "sky"; view.z = 30; app.loopReplay = { i: 0, speed: 1, paused: false, hold: 0 }; return app.loopReplay; };
  // As snap-flow.js steps it.
  o.roll = () => {
    const lp = app.loopReplay;
    if (lp.paused) return;
    if (lp.hold > 0) { if ((lp.hold -= DT) <= 0) { lp.hold = 0; lp.i = 0; } return; }
    const end = app.frames.length - 1;
    if ((lp.i += lp.speed) >= end) { lp.i = end; lp.hold = 0.55; }
  };
  return o;
}

test("live play and the aftermath keep full rate", () => {
  const g = game();
  assert.equal(g.run(2, 0).rate, "slow");
  for (const phase of ["live", "air", "yac", "dead"]) {
    g.s.phase = phase;
    assert.equal(g.run(2).rate, "full", phase);
  }
  g.replay();
  g.app.postPlay = {};
  assert.equal(g.run(2).rate, "full");
  g.app.postPlay = null;
  g.app.replay = {};
  assert.equal(g.run(2).rate, "full", "teach tape");
  g.app.replay = null;
  g.app.sitSnap = {};
  assert.equal(g.run(2).rate, "full");
});

test("huddle, walk out, settled line and replay sit at the calm rate nearly throughout", () => {
  const g = game();
  const share = (sec, k, each) => {
    let calm = 0;
    const n = Math.round(sec * 60);
    for (let i = 0; i < n; i++) if (eased(g.run(DT, typeof k === "function" ? k(i / n) : k, each).rate) === "calm") calm++;
    return calm / n;
  };
  let i = 0;
  const sway = () => { i++; g.view.yaw = 1.5 + 0.03 * Math.sin(i / 20); g.view.z = 1.8 + 0.05 * Math.sin(i / 15); };
  g.calm.press();
  assert.ok(share(5, 0, sway) > 0.95, "huddle");
  g.calm.press();
  assert.equal(share(1.5, (f) => 0.01 + f * 0.98, () => (g.view.y += 5 / 60)), 1, "walk out");
  assert.equal(share(5, 1, sway), 1, "settled line");
  g.s.phase = "live";
  g.run(1);
  g.replay();
  assert.ok(share(6, 1, () => { g.roll(); g.view.y += 20 / 60; }) > 0.95, "replay, fast pans included");
});

test("the line wakes at once for anything that moves, and settles again", () => {
  const g = game();
  const { s, app, view } = g;
  assert.equal(g.run(0.05).rate, "full");
  assert.equal(g.run(0.2).rate, "calm");
  const stirs = {
    look: [() => (app.look.yaw += 0.02), () => {}],
    keys: [() => (app.held.left = true), () => (app.held.left = false)],
    camera: [() => (view.yaw += 0.03), () => {}],
    press: [() => g.calm.press(), () => {}],
    wasd: [() => (app.wasd.up = true), () => (app.wasd.up = false)],
    drive: [() => (g.drive = true), () => (g.drive = false)],
    held: [() => (g.busy = true), () => (g.busy = false)],
    motion: [() => { s.motion = { done: false }; s.offense[0].vx = 8; }, () => { s.motion.done = true; s.offense[0].vx = 0; }],
    realign: [() => { s.realign = { active: true }; s.defense[0].vx = 8; }, () => { s.realign.active = false; s.defense[0].vx = 0; }],
    hut: [() => (s.queuedHuts = 1), () => (s.queuedHuts = 0)],
    call: [() => s.callsMade.push({}), () => {}],
    players: [() => (s.defense[0].vx = 6), () => (s.defense[0].vx = 0)],
    cut: [() => (view.snapped = true), () => (view.snapped = false)],
  };
  for (const [name, [on, off]] of Object.entries(stirs)) {
    on();
    assert.equal(g.calm.judge(s, 1, DT).rate, "full", name);
    off();
    assert.equal(g.run(0.05).rate, "full", `${name} lingers`);
    assert.equal(g.run(0.5).rate, "calm", `${name} settles`);
  }
  assert.equal(g.run(1, 1, () => (app.look.yaw += 0.002)).rate, "full", "a slow, steady look");
  g.run(1);
  g.calm.press();
  assert.equal(g.run(0.2).rate, "calm", "an incidental press is brief");
  const asked = g.calm.judge(s, 1, DT, true);
  assert.deepEqual([asked.rate, asked.now], ["calm", true], "a redraw asked for shows at once");
  app.cut = true;
  assert.equal(g.calm.judge(s, 1, DT).now, true);
  app.cut = false;
  s.phase = "live";
  assert.equal(g.calm.judge(s, 1, DT).rate, "full", "the snap's first frame");
});

test("only pre-snap movement that crosses the picture quickly is drawn in full", () => {
  const g = game();
  const { s, view } = g;
  view.yaw = Math.PI / 2; view.fov = 64;
  g.run(1);
  s.motion = { done: false };
  s.realign = { active: true };
  const man = (o) => { Object.assign(s.defense[0], { x: 0, y: 10, vx: 0, vy: 0 }, o); return g.run(0.5).rate; };
  assert.equal(man({ vx: 3 }), "calm", "a jog ten yards off");
  assert.equal(man({ y: 20, vx: 8 }), "calm", "a sprint far off");
  assert.equal(man({ vy: -6 }), "calm", "running straight at him");
  assert.equal(eased(man({ x: 4, y: -3, vx: 9 })), "calm", "behind him");
  assert.equal(man({ y: 4, vx: 9 }), "full", "jet motion across his face");
  assert.equal(man({ y: 10, vx: 4 }), "full", "held on a little slower");
  assert.equal(man({ y: 10, vx: 2 }), "calm");
  assert.equal(man({ y: 10, vx: 4 }), "calm", "not begun again for that");
  assert.equal(eased(man({ x: 6, y: 0, vy: 9 })), "calm", "beside him");
  view.yaw = 0;
  assert.equal(g.run(DT).rate, "full", "until he looks that way");
  view.yaw = Math.PI / 2;
  man({});
  s.motion.done = true;
  s.events.push({ kind: "motion" });
  assert.equal(g.run(DT).rate, "calm", "the note that motion ended");
  s.queuedHuts = 1;
  assert.equal(g.run(DT).rate, "full");
  assert.equal(g.run(0.5).rate, "calm", "a hut waiting on motion");
  s.phase = "live";
  assert.equal(g.calm.judge(s, 1, DT).rate, "full");

  // From the film camera, high over the field.
  const f = game();
  Object.assign(f.view, { mode: "sky", y: -27, z: 21, fov: 50 });
  f.run(1);
  Object.assign(f.s.offense[0], { x: 0, y: 3, vx: 9 });
  assert.equal(f.run(0.5).rate, "calm");
});

test("settling at the line after the walk out stays calm", () => {
  const g = game();
  g.run(1, 0.5, () => (g.view.y += 5 / 60));
  assert.equal(g.calm.judge(g.s, 1, DT, false, 0).rate, "calm", "between drawn frames");
  g.view.y += 1;
  assert.equal(g.run(0.5, 1, () => (g.view.fov += 0.3)).rate, "calm");
  g.run(0.5);
  assert.equal(g.run(0.1, 1, () => (g.view.y += 0.1)).rate, "full", "later travel counts");
});

test("a replay runs calm and answers scrubbing", () => {
  const g = game();
  const lp = g.replay();
  g.glide = true;
  assert.equal(g.run(2).rate, "full");
  g.glide = false;
  assert.equal(g.run(0.5, 1, g.roll).rate, "calm");
  lp.paused = true;
  assert.equal(g.run(DT).rate, "full");
  assert.equal(g.run(6).rate, "calm", "a paused replay the player studies goes on drawing");
  lp.i += 10;
  assert.equal(g.run(DT).rate, "full");
  assert.equal(g.run(LINGER.alone + 1).rate, "still");
  g.calm.press();
  lp.speed = 0.5;
  assert.equal(g.run(DT).rate, "full");
  assert.equal(lp.paused, true, "a pause the player made stays");
});

// Plays a replay until it rests. Returns the seconds that took.
function linger(g, most = 120) {
  for (let i = 1; i <= most * 60; i++) {
    g.run(DT, 1, g.roll);
    if (g.app.loopReplay.paused) return i / 60;
  }
  return Infinity;
}

test("a replay left alone finishes its loop and rests on the last frame", () => {
  const g = game();
  const lp = g.replay();
  lp.i = 299; lp.hold = 1.1; // as many replays open
  g.run(12, 1, g.roll);
  assert.equal(lp.paused, false);
  g.calm.press();
  const took = linger(g);
  assert.ok(took >= LINGER.alone && took < LINGER.alone + 6, `rested after ${took}`);
  assert.equal(lp.i, 299);
  assert.equal(g.run(CALM.still + 0.1).rate, "still");
  assert.equal(g.calm.holds(), true);
  g.calm.press();
  assert.equal(g.calm.holds(), false);
  g.run(DT);
  assert.equal(lp.paused, true, "a press elsewhere leaves it held");
  assert.equal(g.run(CALM.still + 0.5).rate, "still");

  // Two whole loops at least, however long they are.
  const long = game();
  long.app.frames = new Array(20 * 60);
  const l2 = long.replay();
  l2.i = 20 * 60 - 1; l2.hold = 1.1;
  near(linger(long), 1.1 + 2 * 20.55, 0.3, "the end of the second loop");
});

test("the replay's controls play a rested replay again", () => {
  const g = game();
  const lp = g.replay();
  const rest = () => { assert.ok(linger(g) < 60); g.run(2); assert.equal(g.calm.rested, true); };
  const plays = (what) => { assert.equal(lp.paused, false, what); assert.equal(g.calm.rested, false, what); };
  rest();
  g.flow.toggleLoopPause(false);
  assert.equal(g.run(DT).rate, "full");
  plays("play");
  rest();
  lp.speed = 0.5;
  g.run(DT);
  plays("speed");
  assert.equal(lp.i, 0);
  lp.speed = 1;
  rest();
  g.view.mode = "helmet";
  g.run(DT);
  plays("camera");
  rest();
  g.busy = true; lp.i = 100; lp.hold = 0;
  g.run(2);
  assert.equal(lp.paused, true, "held while dragged");
  g.busy = false;
  g.run(DT);
  plays("timeline");
  assert.equal(lp.i, 100);
  rest();
  g.calm.grab(); lp.i = 50; lp.hold = 0;
  assert.equal(g.calm.holds(), false);
  g.run(DT);
  plays("a click on the timeline between two frames");
  assert.equal(lp.i, 50);
  rest();
  g.calm.jog();
  g.run(0.5);
  assert.equal(lp.paused, true);
  g.run(LINGER.step);
  plays("a step past the end");
  rest();
  lp.i = 280; lp.hold = 0;
  g.run(0.5);
  lp.i = 260;
  g.run(0.5);
  assert.equal(lp.paused, true, "steps by key may follow one another");
  g.run(LINGER.step);
  plays("steps");
  rest();
  g.calm.release();
  plays("full weight");
});

test("a kick on the sideline is drawn in full", () => {
  const g = game();
  g.s.phase = "dead";
  g.app.sideline = {};
  g.view.snapped = true; // as the game leaves it there
  assert.equal(g.run(0.8).rate, "calm");
  assert.equal(g.run(1).rate, "slow");
  g.app.sideline = {};
  assert.equal(g.run(DT).rate, "calm", "the next card");
  g.kick = { react: 2000 };
  assert.equal(g.run(4).rate, "full");
  assert.equal(g.run(5).rate, "slow");
});

test("the standing huddle slows after a moment and is back before it breaks", () => {
  const g = game();
  g.app.flow = { stage: "call", broke: false };
  assert.equal(g.run(0.4, 0).rate, "calm");
  assert.equal(g.run(0.4, 0).rate, "slow");
  g.app.look.yaw += 0.02;
  assert.equal(g.run(DT, 0).rate, "full");
  assert.equal(g.run(0.6, 0).rate, "calm");
  assert.equal(g.run(0.5, 0).rate, "slow");
  g.calm.press();
  const out = g.run(DT, 0);
  assert.deepEqual([out.rate, out.now], ["calm", true]);
  assert.equal(g.run(1, 0).rate, "slow");
  Object.assign(g.app.flow, { stage: "relay", relayT: 0, relay: { tailAt: 2 } });
  assert.equal(g.run(1.5, 0, () => (g.app.flow.relayT += DT)).rate, "slow");
  assert.equal(g.run(0.3, 0, () => (g.app.flow.relayT += DT)).rate, "calm", "ahead of the break");
  g.app.flow.stage = "break";
  assert.equal(g.run(1.5, 0.5).rate, "calm", "the walk out");
});

test("falling snow keeps calm moments at the usual calm rate", () => {
  const g = game();
  g.app.theme = { weather: "snow" };
  assert.equal(g.run(2, 0).rate, "calm");
  assert.equal(g.run(2).rate, "calm");
  g.app.theme = { weather: "rain" };
  assert.equal(g.run(1).rate, "slow");
  g.app.theme = null;
  g.app.game = { weather: { kind: "snow" } };
  assert.equal(g.run(1).rate, "calm");
  const lp = g.replay();
  lp.i = 299; lp.hold = 1.5;
  assert.equal(g.run(0.6, 1, g.roll).rate, "calm");
  g.app.game.weather.kind = "clear";
  assert.equal(g.run(0.3, 1, g.roll).rate, "slow");
});

test("the line slows only while nobody in view moves", () => {
  const g = game();
  const { s, view } = g;
  view.yaw = Math.PI / 2;
  g.run(1, 0.5);
  assert.equal(g.run(0.6).rate, "calm", "settling on arrival");
  assert.equal(g.run(0.4).rate, "slow");
  s.motion = { done: false };
  s.offense[0].vx = 2;
  assert.equal(g.run(DT).rate, "calm", "slow motion in view");
  assert.equal(g.run(2).rate, "calm");
  s.offense[0].vx = 0; s.motion.done = true;
  assert.equal(g.run(1).rate, "slow");
  s.realign = { active: true };
  Object.assign(s.defense[0], { x: 0, y: 25, vx: 1 });
  assert.equal(g.run(DT).rate, "calm", "a defender realigning far off");
  Object.assign(s.defense[0], { x: 5, y: -5, vx: 3 });
  assert.equal(g.run(1).rate, "slow", "out of view");
  Object.assign(s.defense[0], { x: 0, y: 8, vx: 0 });
  assert.equal(g.run(1).rate, "slow");
  s.defense[0].x += 0.1;
  assert.equal(g.run(0.2).rate, "slow", "a shuffle");
  s.defense[0].x += 0.6;
  assert.equal(g.run(DT).rate, "calm", "a real step");
  assert.equal(g.run(1).rate, "slow");
  assert.equal(g.run(1, 1, () => (view.yaw += 0.005)).rate, "calm", "the camera drifting");
  assert.equal(g.run(1).rate, "slow");
  g.calm.press();
  assert.equal(g.run(DT).rate, "full");
  assert.equal(g.run(1).rate, "slow");
  s.phase = "live";
  assert.equal(g.run(DT).rate, "full");
});

test("only the hold at a replay's end slows, and not while a fall plays out", () => {
  const g = game();
  const lp = g.replay();
  assert.equal(g.run(4.9, 1, g.roll).rate, "calm");
  assert.equal(g.run(0.2, 1, g.roll).rate, "calm");
  assert.ok(lp.hold > 0);
  assert.equal(g.run(0.2, 1, g.roll).rate, "slow");
  g.onward = true;
  assert.equal(g.run(DT, 1, g.roll).rate, "calm");
  g.onward = false;
  assert.equal(g.run(0.2, 1, g.roll).rate, "slow");
  const out = g.run(0.1, 1, g.roll);
  assert.equal(out.rate, "calm", "the next loop");
  lp.i = 299; lp.hold = 1.5;
  assert.equal(g.run(1, 1, () => { g.roll(); g.view.y += 0.1; }).rate, "calm", "the camera moving");
  g.s.result = { fumble: true };
  lp.hold = 2;
  assert.equal(g.run(1, 1, g.roll).rate, "calm", "a loose ball");
});

test("the broadcast angle's aftermath counts as moving for as long as it shows", () => {
  const on = createCarryOn();
  const s = { phase: "dead", offense: [], defense: [] };
  const lp = { i: 9, hold: 1, paused: false };
  const app = { state: s, loopReplay: lp, frames: new Array(10) };
  on.frame(s, app, false, false);
  assert.equal(on.onward(s), false);
  paceAfter(lp, { t: 2.1, len: 2 });
  on.frame(s, app, false, false);
  assert.equal(on.onward(s), true);
  paceAfter(lp, null);
  on.frame(s, app, false, false);
  assert.equal(on.onward(s), false);
});

// ---- the loop
function page({ mode = "on", lean = true, hz = 60, governor = createGovernor(), isNew = false } = {}) {
  const g = game();
  const heard = {};
  const listen = (e, f) => (heard[e] ||= []).push(f);
  let t = 1000, n = 0, rafs = new Map();
  const timers = new Map();
  const doc = { hidden: false, addEventListener: listen };
  const win = {
    document: doc, navigator: { getGamepads: () => o.pads },
    performance: { now: () => t },
    requestAnimationFrame: (f) => (rafs.set(++n, f), n),
    cancelAnimationFrame: (i) => rafs.delete(i),
    setTimeout: (f, ms) => (timers.set(++n, { f, at: t + ms }), n),
    clearTimeout: (i) => timers.delete(i),
    addEventListener: listen,
  };
  const o = { ...g, win, doc, pads: [], dirty: false, waiting: false, ticks: 0, drawn: 0, time: 0, dts: [], gaps: [], governor, meter: createMeter(), weight: createWeight(lean), clock: { manual: false }, ui: { dirty: false } };
  const pic = { isNew, building: false, stats: () => ({ players: { ready: true } }) };
  o.pic = pic;
  let last = t;
  const frame = (now) => {
    if (!pacing.next(now)) return;
    const raw = Math.max(0, now - last);
    last += raw;
    const gap = pacing.gap(raw);
    const dt = Math.min(0.1, gap / 1000);
    o.ticks++;
    o.gaps.push(gap);
    const s = g.app.state;
    const live = !!s && (s.phase === "live" || !!g.app.loopReplay);
    if (!g.app.paused) governor.tick(gap, live, s);
    else if (governor.rest) governor.rest(gap, g.app.game);
    if (!s) { if (g.app.preview && o.dirty) { o.dirty = false; o.drawn++; } }
    else if (g.app.paused) { if (o.dirty) { o.dirty = false; o.drawn++; } }
    else {
      o.time += dt;
      if (o.each) o.each();
      if (pacing.draws(s, 1, dt, o.dirty)) { o.dirty = false; o.drawn++; o.dts.push(pacing.dt); }
    }
    o.meter.add(gap, 1);
    o.ui.dirty = false;
    pacing.done();
  };
  const pacing = (o.pacing = createPacing({ ...g.host, mode, clock: o.clock, ui: o.ui, weight: o.weight, governor, meter: o.meter, frame, picture: () => pic, dirty: () => o.dirty, waiting: () => o.waiting, lost: () => false, win }));
  win.requestAnimationFrame(frame);
  o.pending = () => rafs.size;
  o.fire = (e, ev = {}) => (heard[e] || []).forEach((f) => f(ev));
  o.go = (sec, ms = 1000 / hz) => {
    const end = t + sec * 1000 - 1e-6;
    while (t < end) {
      t += ms;
      for (const [i, x] of [...timers]) if (x.at <= t) { timers.delete(i); x.f(); }
      const due = [...rafs.values()];
      rafs = new Map();
      if (!doc.hidden) due.forEach((f) => f(t));
      else due.forEach((f) => rafs.set(++n, f));
    }
  };
  o.count = (sec) => { const a = o.ticks, b = o.drawn; o.go(sec); return { ticks: o.ticks - a, drawn: o.drawn - b }; };
  return o;
}

test("?fps picks the mode, and ?bench runs unpaced", () => {
  assert.equal(pacingMode(null), "on");
  assert.equal(pacingMode("off"), "off");
  assert.equal(pacingMode("cap"), "cap");
  assert.equal(pacingMode(null, true), "off");
  assert.equal(pacingMode("on", true), "on");
  const p = page({ mode: "off", hz: 120 });
  assert.deepEqual(p.count(1), { ticks: 120, drawn: 120 });
  p.app.paused = true;
  p.go(2);
  assert.equal(p.pending(), 1);
});

test("a still screen stops the loop and whatever needs a frame starts it", async () => {
  const p = page();
  p.app.state = null; p.app.paused = true; p.app.preview = {}; p.dirty = true;
  p.go(2);
  assert.equal(p.drawn, 1);
  assert.equal(p.pacing.asleep, true);
  assert.equal(p.pending(), 0);
  const c = p.count(2);
  near(c.ticks, 2000 / IDLE.beat, 1, "heartbeats");
  assert.equal(c.drawn, 0);

  const wakes = {
    key: () => p.fire("keydown"),
    click: () => p.fire("pointerdown"),
    resize: () => p.fire("resize"),
    ui: () => (p.ui.dirty = true),
    preview: () => (p.app.preview = {}),
    paused: () => (p.app.paused = true),
    weight: () => p.weight.set(!p.weight.lean),
    asked: () => { p.dirty = true; p.pacing.wake(); },
  };
  for (const [name, f] of Object.entries(wakes)) {
    f();
    assert.equal(p.pacing.asleep, false, name);
    assert.equal(p.pending(), 1, name);
    p.go(1.5);
    assert.equal(p.pacing.asleep, true, `${name} settles`);
  }
  assert.equal(p.drawn, 2);
  assert.ok(p.meter.summary().max < 20, "the meter hears no gap from sleep");

  p.pacing.check();
  await null; await null;
  assert.equal(p.pacing.asleep, true, "a timer that left nothing to do");
  p.dirty = true;
  p.pacing.check();
  await null; await null;
  assert.equal(p.pacing.asleep, false);
  p.go(1.5);
  p.dirty = true;
  p.go(0.3);
  assert.equal(p.drawn, 4, "the heartbeat finds a redraw nobody announced");

  p.waiting = true; p.pacing.wake(); p.go(2);
  assert.equal(p.pacing.asleep, false, "a game about to show");
  p.waiting = false; p.pic.building = true; p.go(2);
  assert.equal(p.pacing.asleep, false, "a world being built");
  p.pic.building = false; p.go(1.5);
  assert.equal(p.pacing.asleep, true);

  p.doc.hidden = true; p.fire("visibilitychange");
  assert.equal(p.count(2).ticks, 0, "nothing while hidden");
  p.doc.hidden = false; p.fire("visibilitychange");
  assert.equal(p.pacing.asleep, false);
  p.go(1.5);

  p.pads = [{ connected: true, mapping: "standard" }];
  p.fire("gamepadconnected");
  p.go(2);
  assert.equal(p.pacing.asleep, false, "a gamepad is polled");
  p.pads = []; p.fire("gamepaddisconnected"); p.go(1.5);
  assert.equal(p.pacing.asleep, true);

  p.app.state = p.s; p.app.paused = false;
  p.gaps.length = 0;
  assert.equal(p.count(1).ticks, 60);
  near(p.gaps[0], 1000 / 60, 0.5, "the first gap after sleep");
  p.pacing.stop();
  assert.equal(p.pending(), 0);
});

test("calm moments skip showing only, and hand the time on", () => {
  const p = page();
  p.s.offense[0].vx = 1; // someone in view moves
  p.go(1.5);
  p.dts.length = 0;
  const was = p.time;
  assert.deepEqual(p.count(2), { ticks: 120, drawn: 60 });
  near(p.time - was, 2, 0.001, "game time");
  for (const d of p.dts) near(d, 2 * DT, 1e-6, "drawn dt");
  near(p.dts.reduce((a, b) => a + b, 0), 2, 0.001, "drawn time");
  // A redraw asked for between drawn frames comes at once.
  p.dirty = true;
  assert.equal(p.count(DT).drawn, 1);
  p.dirty = true;
  assert.equal(p.count(DT).drawn, 1);
  assert.equal(p.count(1).drawn, 30);
  // Whichever half of the beat it falls on, the snap is drawn at once.
  for (const extra of [0, 1]) {
    p.s.phase = "presnap";
    p.go(1.5 + extra * DT);
    p.s.phase = "live";
    assert.deepEqual(p.count(DT), { ticks: 1, drawn: 1 });
    assert.deepEqual(p.count(1), { ticks: 60, drawn: 60 });
  }
});

test("the slowest rate draws every third frame and gives way at once", () => {
  for (const hz of [60, 120, 240]) {
    const p = page({ hz });
    p.go(2);
    p.dts.length = 0;
    assert.deepEqual(p.count(2), { ticks: 120, drawn: 40 }, `${hz} Hz`);
    for (const d of p.dts) near(d, 3 * DT, 1e-6, "drawn dt");
    for (const extra of [0, 1, 2]) {
      p.s.phase = "presnap";
      p.go(1.5 + extra * DT);
      assert.equal(p.pacing.state().every, 3);
      p.s.phase = "live";
      assert.deepEqual(p.count(DT), { ticks: 1, drawn: 1 });
      assert.deepEqual(p.count(0.5), { ticks: 30, drawn: 30 });
    }
  }
  const p = page({ hz: 144 });
  p.go(2);
  assert.deepEqual(p.count(1), { ticks: 72, drawn: 24 });
  const q = page();
  q.go(2);
  q.dts.length = 0;
  for (let i = 0; i < 40; i++) q.go(DT, i % 5 ? 1000 / 60 : 24);
  for (const d of q.dts) assert.ok(d < 0.06, `a late frame hands on ${d}`);
  q.go(1);
  q.s.offense[0].vx = 1;
  assert.equal(q.count(DT).drawn, 1, "back to 30 at once");
  assert.equal(q.count(1).drawn, 30);
});

test("the loop sleeps with a rested replay and wakes to any press", () => {
  const p = page();
  const lp = p.replay();
  p.each = p.roll;
  p.go(40);
  assert.equal(lp.paused, true);
  assert.equal(p.pacing.asleep, true);
  assert.equal(p.count(2).drawn, 0);
  p.fire("keydown");
  assert.equal(p.pacing.asleep, false);
  assert.ok(p.count(0.5).drawn > 0);
  p.go(3);
  assert.equal(p.pacing.asleep, true);
  assert.equal(lp.paused, true);
  p.dirty = true;
  p.go(0.3);
  assert.equal(p.dirty, false, "a redraw nobody announced");
  p.go(3);
  assert.equal(p.pacing.asleep, true);
  p.fire("pointerdown");
  p.flow.toggleLoopPause(false);
  p.go(1);
  assert.deepEqual(p.count(1), { ticks: 60, drawn: 30 });
  p.go(40);
  assert.equal(p.pacing.asleep, true);
  p.weight.set(false);
  assert.equal(lp.paused, false);
  assert.equal(p.pacing.asleep, false);

  const q = page({ lean: false });
  const lq = q.replay();
  q.each = q.roll;
  q.go(45);
  assert.equal(lq.paused, false, "never under full weight");
});

test("on a 120 Hz screen play runs at 60 and calm moments draw 30", () => {
  const p = page({ hz: 120 });
  p.s.offense[0].vx = 1;
  p.go(2);
  assert.deepEqual(p.count(2), { ticks: 120, drawn: 60 });
  p.s.phase = "live";
  assert.deepEqual(p.count(2), { ticks: 120, drawn: 120 });
  for (const o of [{ lean: false }, { mode: "cap" }]) {
    const q = page({ hz: 120, ...o });
    q.go(2);
    assert.deepEqual(q.count(2), { ticks: 120, drawn: 120 }, JSON.stringify(o));
  }
});

test("frames that already run slow are not thinned", () => {
  const p = page();
  p.go(1.5);
  p.go(1, 1000 / 40);
  const a = p.ticks, b = p.drawn;
  p.go(1, 1000 / 40);
  assert.equal(p.drawn - b, p.ticks - a);
  const over = createOverrun();
  for (let i = 0; i < GUARD.lates; i++) over.see(40, 16.7, true);
  assert.equal(over.off, true);
  for (let i = 0; i < 300; i++) over.see(16.7, 16.7, false);
  assert.equal(over.off, false);
});

// ---- governors
test("governors keep their level on a capped 120 Hz screen", () => {
  for (const isNew of [false, true]) {
    const governor = createSplitGovernor(createGovernor(), createNextPacer(), () => isNew);
    const p = page({ hz: 120, governor, isNew });
    p.app.state = null; p.app.paused = true;
    p.go(3);
    for (let i = 0; i < 4; i++) {
      const s = { ...p.s, phase: "presnap" };
      p.app.loopReplay = null; p.app.state = s; p.app.paused = false;
      p.go(2);
      s.phase = "live"; p.go(3);
      s.phase = "dead"; p.app.loopReplay = { i: 0, speed: 1, paused: false, hold: 0 };
      p.go(4);
      p.app.paused = true; p.go(2);
    }
    p.app.loopReplay = null; p.app.state = { ...p.s }; p.app.paused = false;
    p.go(1);
    assert.equal(governor.level, 0);
    assert.equal(governor.cap, 0);
    if (isNew) near(governor.next.mean, 1000 / 60, 0.5, "mean heard");
  }
});

test("the new renderer's pacer hears full-rate frames only, and enough of them", () => {
  const heard = [];
  const next = createNextPacer();
  const tick = next.tick;
  next.tick = (ms, live) => (heard.push([ms, live]), tick(ms, live));
  const governor = createSplitGovernor(createGovernor(), next, () => true);
  const guard = guardGovernor(governor, () => true);
  const s = { phase: "live" };
  for (let i = 0; i < 30; i++) governor.tick(16.7, true, s);
  s.phase = "dead";
  governor.tick(16.7, false, s);
  assert.equal(guard.needs(true), true, "a short play's replay is measured");
  assert.equal(guard.needs(false), false);
  for (let i = 0; i < 100; i++) governor.tick(16.7, true, s);
  assert.equal(guard.needs(true), false);
  heard.length = 0;
  guard.hush(true);
  governor.tick(33, true, s);
  assert.equal(heard.length, 0);
  governor.tick(16.7, false, { phase: "presnap" });
  assert.deepEqual(heard, [[16.7, false]], "the next snap still closes the play");
  guard.hush(false);
  governor.tick(16.7, true, { phase: "live" });
  assert.equal(guard.needs(true), true);
});

test("a slow device still steps down with pacing on", () => {
  for (const isNew of [false, true]) {
    const governor = createSplitGovernor(createGovernor(), createNextPacer(), () => isNew);
    const p = page({ governor, isNew });
    p.go(2);
    for (let i = 0; i < 3; i++) {
      const s = { ...p.s, phase: "live" };
      p.app.loopReplay = null; p.app.state = s;
      p.go(3, 45);
      s.phase = "dead"; p.app.loopReplay = { i: 0, speed: 1, paused: false, hold: 0 };
      p.go(3, 45);
    }
    p.app.loopReplay = null; p.app.state = { ...p.s };
    p.go(0.5);
    assert.ok(governor.level > 0, isNew ? "new" : "old");
  }
});

test("today's governor judges no thinned frame and still gathers patience", () => {
  const g = createGovernor({ start: 2 });
  const guard = guardGovernor(g);
  for (let i = 0; i < 100; i++) g.tick(16.7, true);
  const calm = g.calmFor;
  guard.hush(true);
  for (let i = 0; i < 100; i++) g.tick(30, true);
  assert.equal(g.slowFor, 0);
  assert.equal(g.level, 2);
  for (let i = 0; i < 60; i++) g.tick(16.7, true);
  assert.ok(g.calmFor > calm && g.calmFor < calm + 300);
  guard.hush(false);
  for (let i = 0; i < 20; i++) g.tick(28, true);
  assert.equal(guard.needs(false), true, "trouble is judged at full rate");
  for (let i = 0; i < 40 && !g.trying; i++) g.tick(28, true);
  assert.equal(g.trying, true);
  assert.equal(guard.needs(true), true);
});

test("the frame clock hands on all the time of a capped screen", () => {
  const p = page({ hz: 120 });
  const clock = createFrameClock();
  p.go(1);
  p.gaps.length = 0;
  p.go(3);
  const out = p.gaps.map((g) => clock.next(g));
  near(out.reduce((a, b) => a + b, 0), 3000, 20, "time");
  near(out[out.length - 1], 1000 / 60, 0.2, "step");
});
