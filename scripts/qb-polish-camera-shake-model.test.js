// The spectral body motion model (qb/fp/js/camera/shake-model.js).
import test from "node:test";
import assert from "node:assert/strict";
import { command } from "../qb/js/sim/engine.js";
import { createShake, stepShake, SHAKE_LIMITS } from "../qb/fp/js/camera/shake.js";
import { createModel, ROOM, TUNE } from "../qb/fp/js/camera/shake-model.js";
import { AXES, BANDS, CADENCE, TARGET, createDice, createNoise, noiseReset, noiseStep, TICK } from "../qb/fp/js/camera/shake-model-spectrum.js";
import { ENVELOPES, IMPACTS, envelopeAt, envelopeEnd } from "../qb/fp/js/camera/shake-model-impacts.js";
import { DT, snap, play, camera } from "./qb-camera-plays.js";

const input = (more = {}) => ({ dt: DT, real: DT, scale: 1, t: 1, phase: "run", since: 1, canThrow: false, speed: 8, ahead: 8, right: 0, push: 0, pushRight: 0, effort: 1, turn: 0, tip: 0, byHand: false, pressure: 0, pressureFrom: 0, near: 99, nearFrom: 0, drop: 1, eye: 1.8, fov: 66, aspect: 16 / 9, holding: false, events: [], s: null, ...more });
const still = (more = {}) => input({ phase: "pocket", canThrow: true, speed: 0, ahead: 0, effort: 0, ...more });

function drive(i, seconds, { seed = 11, each = null, m = createModel() } = {}) {
  m.reset(seed);
  const rows = [], out = {};
  const n = Math.round(seconds / i.dt);
  for (let k = 0; k < n; k++) {
    i.events = [];
    if (each) each(i, k);
    m.step(i, out);
    rows.push({ ...out });
  }
  return rows;
}
const rms = (rows, c) => Math.sqrt(rows.reduce((a, r) => a + r[c] ** 2, 0) / rows.length);
const peak = (rows, c) => rows.reduce((a, r) => Math.max(a, Math.abs(r[c])), 0);

// Energy of a signal between two frequencies, as mean square.
function energy(x, lo, hi, fs = 60) {
  let e = 0;
  const df = fs / x.length;
  for (let f = Math.ceil(lo / df - 1e-9) * df; f < hi - 1e-9; f += df) {
    let re = 0, im = 0;
    const w = (2 * Math.PI * f) / fs;
    for (let k = 0; k < x.length; k++) { re += x[k] * Math.cos(w * k); im += x[k] * Math.sin(w * k); }
    e += re * re + im * im;
  }
  return (2 * e) / x.length ** 2;
}

test("the limits it keeps to are the host's", () => {
  AXES.forEach((c, k) => {
    assert.equal(ROOM.aim[k], SHAKE_LIMITS.aim[c]);
    assert.equal(ROOM.free[k], SHAKE_LIMITS.free[c]);
  });
});

test("the same seed gives the same motion and another seed another", () => {
  const a = drive(input(), 1), b = drive(input(), 1), c = drive(input(), 1, { seed: 12 });
  assert.deepEqual(a, b);
  assert.notDeepEqual(a[30], c[30]);
  assert.equal(a[30].fov, 0);
});

test("each band of noise has unit RMS and stays in its band", () => {
  const dice = createDice(5);
  for (let b = 0; b < BANDS.length; b++) {
    const f = createNoise(b);
    noiseReset(f, dice);
    const x = [];
    for (let k = 0; k < 20 / TICK; k++) { const v = noiseStep(f, dice); if (k % 4 === 0) x.push(v); }
    const r = Math.sqrt(x.reduce((a, v) => a + v * v, 0) / x.length);
    assert.ok(r > 0.75 && r < 1.3, `band ${b} rms ${r}`);
    const [lo, hi] = BANDS[b], part = x.slice(0, 600);
    assert.ok(energy(part, hi * 2, hi * 3) < 0.05 * energy(part, lo, hi), `band ${b} leaks`);
  }
});

test("a sprint nods once a step and rolls once a stride, with little above", () => {
  const rows = drive(input(), 12).slice(120);
  const p = rows.map((r) => r.pitch), r = rows.map((r) => r.roll), f = CADENCE.sprint;
  const all = energy(p, 0.5, 14);
  assert.ok(energy(p, f - 0.6, f + 0.6) > 0.5 * all);
  assert.ok(energy(p, 8, 14) < 0.02 * all);
  assert.ok(energy(r, f / 2 - 0.5, f / 2 + 0.5) > 0.5 * energy(r, 0.5, 14));
  assert.ok(rms(rows, "pitch") > 0.006 && rms(rows, "pitch") < 0.015);
});

test("a sprint fills each band as measured", () => {
  const runs = [3, 4, 5].map((seed) => drive(input(), 12, { seed }).slice(120));
  for (const c of ["yaw", "pitch", "roll"]) {
    BANDS.forEach(([lo, hi], b) => {
      const got = Math.sqrt(runs.reduce((a, rows) => a + energy(rows.map((r) => r[c]), lo, hi), 0) / runs.length);
      const want = TARGET[c][b] * TUNE.share;
      // The faintest bands take in some spill from their neighbours.
      const slack = want < 0.001 ? 2.5 : 1.4;
      assert.ok(got < want * slack && got > want / slack, `${c} ${lo}-${hi} Hz: ${got} for ${want}`);
    });
  }
});

test("strides do not repeat exactly", () => {
  const rows = drive(input(), 10).slice(60);
  const tops = [];
  for (let k = 1; k < rows.length - 1; k++) if (rows[k].pitch > rows[k - 1].pitch && rows[k].pitch >= rows[k + 1].pitch && rows[k].pitch > 0) tops.push(rows[k].pitch);
  assert.ok(Math.max(...tops) > 1.15 * Math.min(...tops));
});

test("weight follows speed whatever the phase is called", () => {
  const at = (phase, speed) => rms(drive(input({ phase, canThrow: phase !== "run", speed, ahead: speed, effort: speed / 8 }), 6).slice(60), "pitch");
  const set = rms(drive(still(), 6).slice(60), "pitch");
  const jog = at("pocket", 3), fast = at("pocket", 8), run = at("run", 8);
  assert.ok(set < jog && jog < fast, `${set} ${jog} ${fast}`);
  assert.ok(Math.abs(fast - at("scramble", 8)) < 0.05 * fast);
  // Only gently steadier while he can still throw.
  assert.ok(fast > 0.7 * run && fast <= run);
});

test("the pocket is calm, calmer while holding, and near still after the throw", () => {
  const px = 360 / Math.tan((33 * Math.PI) / 180);
  const set = drive(still(), 10).slice(60);
  assert.ok(rms(set, "pitch") * px > 0.1 && rms(set, "pitch") * px < 0.8 && peak(set, "pitch") * px < 2);
  assert.ok(peak(set, "yaw") * px < 0.5);
  const held = drive(still({ holding: true }), 10).slice(60);
  assert.ok(rms(held, "pitch") < 0.65 * rms(set, "pitch"));
  const after = drive(input({ phase: "scramble", canThrow: true }), 3, { each: (i, k) => {
    if (k === 60) { Object.assign(i, { phase: "watch", canThrow: false, speed: 0, ahead: 0 }); i.events = [{ kind: "throw", strength: 1, from: 0 }]; }
  } });
  assert.ok(peak(after.slice(60, 90), "pitch") > 0.006);
  assert.ok(peak(after.slice(120), "pitch") * px < 0.5);
});

test("he leans into a cut and dips as he sets off", () => {
  const mean = (rows, c) => rows.reduce((a, r) => a + r[c], 0) / rows.length;
  // The same stride with and without the push, so only the push differs.
  const even = drive(input(), 2);
  const more = (o, c) => mean(drive(input(), 2, { each: (i, k) => { if (k === 60) Object.assign(i, o); } }).map((r, k) => ({ [c]: r[c] - even[k][c] })).slice(66, 90), c);
  assert.ok(more({ pushRight: 10 }, "roll") < -0.012 && more({ pushRight: -10 }, "roll") > 0.012);
  assert.ok(Math.abs(more({ pushRight: 2 }, "roll")) < 1e-6, "a gentle curve stays level");
  assert.ok(more({ push: 10 }, "pitch") < -0.003 && more({ push: -10 }, "pitch") < -0.003);
});

test("envelopes start and end at rest and knocks push away from the hit", () => {
  for (const [name, e] of Object.entries(ENVELOPES)) {
    assert.equal(envelopeAt(e, 0), 0, name);
    assert.equal(envelopeAt(e, envelopeEnd(e)), 0, name);
    assert.ok(Math.abs(Math.max(...e) - 1) < 1e-6, name);
    assert.ok(Math.min(...e) > -0.2, `${name} rings`);
  }
  for (const kind of ["hit", "tackle", "break"]) {
    const e = ENVELOPES[IMPACTS[kind].env];
    assert.ok(e.indexOf(Math.max(...e)) * TICK < 0.1, `${kind} is quick`);
    assert.ok(Math.min(...e) > -0.12, `${kind} goes one way`);
  }
  assert.ok(envelopeEnd(ENVELOPES[IMPACTS.tackle.env]) < 0.45);
  for (const kind of ["break", "hit", "tackle", "evade"]) {
    const from = (a) => drive(still({ phase: "down", canThrow: false }), 0.5, { each: (i, k) => { if (k === 1) i.events = [{ kind, strength: 1, from: a }]; } });
    const L = from(1.2), R = from(-1.2);
    const top = (rows) => rows.findIndex((r) => Math.abs(r.roll) === peak(rows, "roll"));
    const k = top(L);
    assert.ok(L[k].roll < -0.01 && R[top(R)].roll > 0.01, kind);
  }
  const hit = (from) => drive(still({ phase: "watch", canThrow: false }), 0.3, { each: (i, k) => { if (k === 1) i.events = [{ kind: "hit", strength: 0.9, from }]; } });
  assert.ok(Math.max(...hit(0.3).map((r) => r.pitch)) > 0.02, "up when struck from in front");
  assert.ok(Math.min(...hit(2.8).map((r) => r.pitch)) < -0.02, "down from behind");
  const dodge = drive(still(), 0.7, { each: (i, k) => { if (k === 1) i.events = [{ kind: "evade", strength: 0.6, from: 1.5 }]; } });
  assert.ok(peak(dodge, "roll") < 0.7 * ROOM.aim[5], "an evade from a standstill fits the aim limits");
});

test("frame rate does not change the motion", () => {
  const at = (fps) => drive(input({ dt: 1 / fps, real: 1 / fps, pushRight: 5 }), 4).filter((_, k) => (k + 1) % (fps / 12) === 0);
  const a = at(24), b = at(60), c = at(144);
  for (let k = 0; k < a.length; k++) for (const ch of ["pitch", "roll", "yaw"]) {
    assert.ok(Math.abs(a[k][ch] - b[k][ch]) < 1e-6 && Math.abs(b[k][ch] - c[k][ch]) < 1e-6, ch);
  }
});

test("changing phase never jumps", () => {
  const order = ["line", "drop", "pocket", "scramble", "run", "watch", "over"];
  const rows = drive(still({ phase: "line", canThrow: false }), 3.5, { each: (i, k) => {
    const p = order[Math.floor(k / 30)], live = k >= 30 && k < 150;
    Object.assign(i, { phase: p, canThrow: live && p !== "run", speed: live ? 8 : 0, ahead: live ? 8 : 0, effort: live ? 1 : 0 });
  } });
  for (let k = 1; k < rows.length; k++) for (const c of ["yaw", "pitch", "roll"]) assert.ok(Math.abs(rows[k][c] - rows[k - 1][c]) < 0.012, `${c} at ${k}`);
});

test("on real snaps nothing reaches the host's limits", () => {
  for (const [date, book, how] of [["2026-12-28", "shanahan", "run"], ["2026-12-29", "reid", null]]) {
    const s = snap(date, book), c = camera(), h = createShake();
    let most = 0;
    const act = how ? () => { if (s.phase === "live" && s.t > 1.2 && !s.scramble) command(s, { type: "run", decidedAt: s.t }); } : null;
    play(s, [c], { act, after: 30, each: () => {
      stepShake(h, c.view, s, { shake: "full" }, DT, false);
      for (const ch of AXES) {
        const lim = SHAKE_LIMITS.aim[ch] + (SHAKE_LIMITS.free[ch] - SHAKE_LIMITS.aim[ch]) * h.room;
        assert.ok(Number.isFinite(h.raw[ch]) && Math.abs(h.raw[ch]) < lim, ch);
        most = Math.max(most, Math.abs(h.raw[ch]));
      }
    } });
    assert.ok(most > 0.004);
  }
});
