// The spectral body motion model (qb/fp/js/camera/shake-model.js).
import test from "node:test";
import assert from "node:assert/strict";
import { command } from "../qb/js/sim/engine.js";
import { createShake, stepShake, SHAKE_LIMITS } from "../qb/fp/js/camera/shake.js";
import { createModel, ROOM } from "../qb/fp/js/camera/shake-model.js";
import { AXES, BANDS, CADENCE, createDice, createNoise, noiseReset, noiseStep, TICK } from "../qb/fp/js/camera/shake-model-spectrum.js";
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

// Share of a signal's energy between two frequencies.
function energy(x, lo, hi, fs = 60) {
  let e = 0;
  for (let f = lo; f < hi; f += fs / x.length) {
    let re = 0, im = 0;
    const w = (2 * Math.PI * f) / fs;
    for (let k = 0; k < x.length; k++) { re += x[k] * Math.cos(w * k); im += x[k] * Math.sin(w * k); }
    e += re * re + im * im;
  }
  return e;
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
  for (let b = 1; b < BANDS.length; b++) {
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
  assert.ok(energy(p, 10, 14) < 0.02 * all);
  assert.ok(energy(r, f / 2 - 0.5, f / 2 + 0.5) > 0.5 * energy(r, 0.5, 14));
  assert.ok(rms(rows, "pitch") > 0.008 && rms(rows, "pitch") < 0.02);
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
  assert.ok(Math.abs(fast - run) < 0.1 * run);
});

test("the pocket is calm, calmer while holding, and near still after the throw", () => {
  const px = 360 / Math.tan((33 * Math.PI) / 180);
  const set = drive(still(), 10).slice(60);
  assert.ok(rms(set, "pitch") * px > 0.3 && peak(set, "pitch") * px < 4);
  assert.ok(peak(set, "yaw") * px < 4);
  const held = drive(still({ holding: true }), 10).slice(60);
  assert.ok(rms(held, "pitch") < 0.6 * rms(set, "pitch"));
  const after = drive(input({ phase: "scramble", canThrow: true }), 3, { each: (i, k) => {
    if (k === 60) { Object.assign(i, { phase: "watch", canThrow: false, speed: 0, ahead: 0 }); i.events = [{ kind: "throw", strength: 1, from: 0 }]; }
  } });
  assert.ok(peak(after.slice(60, 90), "pitch") > 0.006);
  assert.ok(peak(after.slice(120), "pitch") * px < 1.5);
});

test("he leans into a cut and dips as he sets off", () => {
  const mean = (rows, c) => rows.reduce((a, r) => a + r[c], 0) / rows.length;
  const right = drive(input({ pushRight: 10 }), 3).slice(60), left = drive(input({ pushRight: -10 }), 3).slice(60);
  assert.ok(mean(right, "roll") < -0.01 && mean(left, "roll") > 0.01);
  const go = drive(input({ push: 10 }), 3).slice(60), even = drive(input(), 3).slice(60);
  assert.ok(mean(go, "up") < mean(even, "up") - 0.005);
  assert.ok(mean(go, "pitch") < mean(even, "pitch") - 0.003);
});

test("envelopes start and end at rest and knocks push away from the hit", () => {
  for (const [name, e] of Object.entries(ENVELOPES)) {
    assert.equal(envelopeAt(e, 0), 0, name);
    assert.equal(envelopeAt(e, envelopeEnd(e)), 0, name);
    assert.equal(e[e.length - 1][1], 0, name);
  }
  assert.ok(envelopeEnd(ENVELOPES[IMPACTS.tackle.env]) < 0.45);
  for (const kind of ["break", "hit", "tackle", "evade"]) {
    const from = (a) => drive(still({ phase: "down", canThrow: false }), 0.5, { each: (i, k) => { if (k === 1) i.events = [{ kind, strength: 1, from: a }]; } });
    const L = from(1.2), R = from(-1.2);
    const top = (rows) => rows.findIndex((r) => Math.abs(r.roll) === peak(rows, "roll"));
    const k = top(L);
    assert.ok(L[k].roll < -0.01 && R[top(R)].roll > 0.01, kind);
    assert.ok(L[k].right > 0, kind);
  }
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
