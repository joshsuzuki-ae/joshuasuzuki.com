// The keyed footwork model for the helmet camera (qb/fp/js/camera/shake-model.js).
import test from "node:test";
import assert from "node:assert/strict";
import { command } from "../qb/js/sim/engine.js";
import { createShake, stepShake, CHANNELS, SHAKE_LIMITS } from "../qb/fp/js/camera/shake.js";
import { createModel } from "../qb/fp/js/camera/shake-model.js";
import { STRIDES, CLIPS, LOOP, addClip } from "../qb/fp/js/camera/shake-model-curves.js";
import { DT, PLAYS_OF, snap, play, camera } from "./qb-camera-plays.js";

const blank = () => ({ right: 0, ahead: 0, up: 0, yaw: 0, pitch: 0, roll: 0, fov: 0 });
const input = (more = {}) => ({ dt: DT, real: DT, scale: 1, t: 2, phase: "pocket", since: 1, canThrow: true, speed: 0, ahead: 0, right: 0, push: 0, pushRight: 0, effort: 0, turn: 0, tip: 0, byHand: true, pressure: 0, pressureFrom: 0, near: 99, nearFrom: 0, drop: 1, eye: 1.8, fov: 66, aspect: 16 / 9, holding: false, events: [], s: null, ...more });

// Runs the model for `secs` with inputs from `at(t)`; returns the frames.
function drive(at, secs, { fps = 60, seed = 7, events = {} } = {}) {
  const m = createModel();
  m.reset(seed);
  const frames = [], dt = 1 / fps, due = Object.entries(events).map(([t, e]) => [+t, e]);
  for (let k = 0; k < Math.round(secs * fps); k++) {
    const t = k * dt, i = input({ dt, real: dt, t, ...at(t) });
    i.speed = Math.hypot(i.ahead, i.right);
    i.effort = Math.min(1.25, i.speed / 8);
    i.canThrow = ["drop", "pocket", "scramble"].includes(i.phase);
    while (due.length && due[0][0] <= t + 1e-9) i.events.push({ strength: 1, from: 0, ...due.shift()[1] });
    const out = blank();
    m.step(i, out);
    frames.push(out);
  }
  return frames;
}
const rms = (f, c) => Math.sqrt(f.reduce((a, o) => a + o[c] ** 2, 0) / f.length);
const peak = (f, c) => f.reduce((a, o) => (Math.abs(o[c]) > Math.abs(a) ? o[c] : a), 0);
const steady = (phase, ahead, right = 0, more = {}) => () => ({ phase, ahead, right, ...more });

test("strides loop cleanly and moves start and end at rest", () => {
  for (const [name, S] of Object.entries(STRIDES)) {
    let most = 0, seam = 0;
    for (let k = 0; k < LOOP; k++) for (let c = 0; c < 6; c++) {
      const d = Math.abs(S.tab[((k + 1) % LOOP) * 6 + c] - S.tab[k * 6 + c]);
      if (k === LOOP - 1) seam = Math.max(seam, d); else most = Math.max(most, d);
    }
    assert.ok(most > 0 && seam <= most * 1.2, name);
  }
  const one = [1, 1, 1, 1, 1, 1];
  for (const [name, C] of Object.entries(CLIPS)) {
    for (const t of [0, C.len - 1e-6]) {
      const acc = new Float64Array(6);
      addClip(acc, C, t, one);
      assert.ok(acc.every((v) => Math.abs(v) < 1e-4), `${name} at ${t}`);
    }
  }
});

test("the same seed gives the same motion", () => {
  const at = (t) => (t < 1 ? { phase: "drop", ahead: -4 } : t < 3 ? { phase: "pocket" } : { phase: "run", ahead: 8 });
  const ev = { 1: { kind: "plant" } };
  assert.deepEqual(drive(at, 4, { events: ev }), drive(at, 4, { events: ev }));
  assert.notDeepEqual(drive(at, 4, { events: ev }), drive(at, 4, { events: ev, seed: 99 }));
});

test("weight follows speed, whatever the phase is called", () => {
  const tail = (f) => f.slice(60);
  const still = tail(drive(steady("pocket", 0), 5));
  const drop = tail(drive(steady("drop", -2.6), 3));
  const shuffle = tail(drive(steady("pocket", 0, 2.6), 3));
  const fast = tail(drive(steady("pocket", 7.5), 3));
  const run = tail(drive(steady("run", 8), 3));
  assert.ok(rms(still, "roll") > 0.0001, "a set quarterback is alive");
  for (const c of ["yaw", "pitch", "roll"]) assert.ok(Math.abs(peak(still, c)) < 0.003, c);
  assert.ok(rms(drop, "pitch") > 2 * rms(still, "pitch"));
  assert.ok(rms(drop, "pitch") > rms(shuffle, "pitch"));
  assert.ok(rms(run, "pitch") > 1.8 * rms(drop, "pitch"));
  assert.ok(rms(fast, "yaw") < 0.002, "little yaw while he can throw");
  assert.ok(rms(fast, "pitch") > 0.6 * rms(run, "pitch"));
  for (const c of CHANNELS) assert.ok(Math.abs(peak(fast, c)) <= SHAKE_LIMITS.aim[c] + 0.5 * (SHAKE_LIMITS.free[c] - SHAKE_LIMITS.aim[c]), c);
  assert.equal(peak(run, "fov"), 0);
});

test("winding up a throw calms it, and the line and the watch are still", () => {
  const free = drive(steady("scramble", 6), 3).slice(60), held = drive(steady("scramble", 6, 0, { holding: true }), 3).slice(60);
  assert.ok(rms(held, "pitch") < 0.6 * rms(free, "pitch"));
  assert.equal(peak(drive(steady("line", 0), 2), "pitch"), 0);
  const thrown = drive((t) => (t < 1 ? { phase: "scramble", ahead: 6 } : { phase: "watch", ahead: Math.max(0, 6 - (t - 1) * 12) }), 2.5, { events: { 1: { kind: "throw" } } });
  assert.ok(peak(thrown.slice(60, 90), "pitch") < -0.008, "follow-through");
  for (const c of CHANNELS) assert.ok(Math.abs(peak(thrown.slice(110), c)) < 0.0005, c);
});

test("he leans into a cut and away from a hit", () => {
  const cut = (side) => drive((t) => {
    const a = side * Math.min(1, Math.max(0, (t - 1.5) / 0.5)), w = t > 1.5 && t < 2 ? side * 16 : 0;
    return { phase: "run", ahead: 8 * Math.cos(a), right: 8 * Math.sin(a), push: -w * Math.sin(a), pushRight: w * Math.cos(a) };
  }, 2.5).slice(90);
  const mean = (f) => f.reduce((a, o) => a + o.roll, 0) / f.length;
  assert.ok(mean(cut(1)) < -0.004 && mean(cut(-1)) > 0.004);
  for (const kind of ["break", "evade", "hit", "tackle"]) {
    const hit = (from) => drive(steady("down", 0), 0.5, { events: { 0.1: { kind, from } } });
    assert.ok(peak(hit(1.4), "roll") < -0.01, kind);
    assert.ok(peak(hit(-1.4), "roll") > 0.01, kind);
    // One knock: what swings back past level is small.
    const f = hit(1.4);
    assert.ok(Math.max(...f.map((o) => o.roll)) < -0.25 * peak(f, "roll"), `${kind} rings`);
  }
});

test("he dips as he takes off and as he pulls up", () => {
  const at = (t) => {
    const v = Math.min(8, Math.max(0, t < 2 ? (t - 0.5) * 10 : 8 - (t - 2) * 16));
    return { phase: "run", ahead: v, push: t > 0.5 && t < 1.3 ? 10 : t > 2 && t < 2.5 ? -16 : 0 };
  };
  const f = drive(at, 3.5);
  assert.ok(peak(f.slice(30, 80), "pitch") < -0.014, "start");
  assert.ok(peak(f.slice(130, 160), "pitch") < -0.01, "stop");
  assert.ok(Math.abs(peak(f.slice(200), "pitch")) < 0.001, "still after");
});

test("a quick pocket step stays light and a takeoff out of it does not", () => {
  // A first step that jumps to 3.5 yards a second, with the host's
  // acceleration trailing it.
  const step = (then) => (t) => {
    const u = t - 0.5;
    if (u < 0) return { phase: "pocket" };
    const v = 3.5 + (u > 0.2 ? Math.min(then, (u - 0.2) * 12) : 0);
    return { phase: "pocket", right: v, pushRight: u > 0.2 && then ? 10 : 10 * Math.exp(-u * 12) };
  };
  const light = drive(step(0), 1.5), hard = drive(step(4), 1.5);
  assert.ok(Math.abs(peak(light, "roll")) < 0.01, "light");
  assert.ok(peak(hard.slice(40, 80), "roll") < -0.01, "takeoff");
});

test("only a stop is a plant", () => {
  const ev = { 1: { kind: "plant" } };
  const roll = (t) => ({ phase: t < 1 ? "drop" : "scramble", ahead: -2, right: t < 1 ? 5 : Math.max(2.6, 5 - (t - 1) * 9), pushRight: t > 1 && t < 1.27 ? -9 : 0 });
  const a = drive(roll, 2, { events: ev }), b = drive(roll, 2);
  assert.deepEqual(a, b, "a rollout carries on");
  const drop = (t) => ({ phase: t < 1 ? "drop" : "pocket", ahead: t < 0.8 ? -5 : -Math.max(0, 5 - (t - 0.8) * 12), push: t > 0.8 && t < 1.2 ? 12 : 0 });
  const c = drive(drop, 2, { events: ev }), d = drive(drop, 2);
  assert.ok(c.some((o, k) => Math.abs(o.pitch - d[k].pitch) > 0.002), "a drop plants");
});

test("frame rate does not change it", () => {
  const at = (t) => (t < 1.2 ? { phase: "drop", ahead: -3 * Math.min(1, t * 3), push: t < 0.33 ? -9 : 0 } : { phase: "run", ahead: 8 });
  const ev = { 0: { kind: "snap" }, 2: { kind: "break", from: 1 } };
  const base = drive(at, 3, { events: ev });
  for (const fps of [30, 144]) {
    const f = drive(at, 3, { fps, events: ev });
    for (const c of ["pitch", "roll", "up"]) assert.ok(Math.abs(rms(f, c) / rms(base, c) - 1) < 0.1, `${c} at ${fps}`);
  }
});

test("on real snaps it stays inside the limits and never jumps", () => {
  let most = 0;
  for (const [[date, book], runs] of [[PLAYS_OF.best, false], [PLAYS_OF.scramble, true]]) {
    const s = snap(date, book), c = camera();
    const h = createShake();
    let was = blank();
    const act = runs ? (q) => { if (q.phase === "live" && q.t > 1.2 && !q.scramble) command(q, { type: "run", decidedAt: q.t }); } : null;
    play(s, [c], { act, after: 30, each: () => {
      stepShake(h, c.view, s, { shake: "full" }, DT, false);
      for (const k of CHANNELS) {
        assert.ok(Number.isFinite(h.raw[k]));
        assert.ok(Math.abs(h.raw[k] - h.out[k]) < 1e-9, `${k} clipped in ${h.i.phase}`);
        if (h.i.canThrow) assert.ok(Math.abs(h.out[k] - was[k]) < 0.02, `${k} jumped in ${h.i.phase}`);
      }
      most = Math.max(most, Math.abs(h.out.pitch));
      was = { ...h.out };
    } });
  }
  assert.ok(most > 0.004);
});
