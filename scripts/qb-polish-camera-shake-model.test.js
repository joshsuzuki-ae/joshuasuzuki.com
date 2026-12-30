// The spring body model behind the helmet camera (qb/fp/js/camera/shake-model.js).
import test from "node:test";
import assert from "node:assert/strict";
import { command } from "../qb/js/sim/engine.js";
import { createShake, stepShake, CHANNELS, SHAKE_LIMITS } from "../qb/fp/js/camera/shake.js";
import { createModel } from "../qb/fp/js/camera/shake-model.js";
import { DT, snap, play, camera } from "./qb-camera-plays.js";

const input = (more = {}) => {
  const i = { dt: DT, real: DT, scale: 1, t: 1, phase: "pocket", since: 1, canThrow: true, speed: 0, ahead: 0, right: 0, push: 0, pushRight: 0, effort: 0, turn: 0, tip: 0, byHand: true, pressure: 0, pressureFrom: 0, near: 99, nearFrom: 0, drop: 1, eye: 1.8, fov: 66, aspect: 16 / 9, holding: false, events: [], s: null, ...more };
  i.speed = Math.hypot(i.ahead, i.right);
  i.effort = Math.min(1.25, i.speed / 8);
  return i;
};
const RUN = { phase: "run", canThrow: false, ahead: 8 };

// Runs a model for `secs` and returns every frame's offsets.
function drive(m, i, secs, rate = () => DT) {
  const out = {}, rows = [];
  for (let t = 0; t < secs - 1e-9;) {
    i.dt = i.real = rate();
    m.step(i, out);
    i.events = [];
    rows.push({ ...out, dt: i.dt });
    t += i.dt;
  }
  return rows;
}
const model = (seed = 7) => { const m = createModel(); m.reset(seed); return m; };
const rms = (rows, c) => Math.sqrt(rows.reduce((a, r) => a + r[c] ** 2 * r.dt, 0) / rows.reduce((a, r) => a + r.dt, 0));
const peak = (rows, c) => rows.reduce((a, r) => (Math.abs(r[c]) > Math.abs(a) ? r[c] : a), 0);
const steady = (more) => drive(model(), input(more), 5).slice(120);
const after = (more, e, secs = 0.6) => {
  const m = model(), i = input(more);
  drive(m, i, 1.5);
  i.events = [{ strength: 1, from: 0, ...e }];
  return drive(m, i, secs);
};

test("the same seed gives the same motion, another seed another", () => {
  const a = drive(model(3), input(RUN), 2);
  assert.deepEqual(drive(model(3), input(RUN), 2), a);
  assert.notDeepEqual(drive(model(4), input(RUN), 2), a);
  const m = model(3);
  drive(m, input(RUN), 1);
  m.reset(3);
  assert.deepEqual(drive(m, input(RUN), 2), a);
  assert.ok(a.every((r) => r.fov === 0));
});

test("weight and cadence grow with speed, whatever the phase is called", () => {
  const still = rms(steady({}), "pitch");
  const drop = rms(steady({ phase: "drop", ahead: -3 }), "pitch");
  const walk = rms(steady({ ahead: 3 }), "pitch");
  const fast = rms(steady({ phase: "scramble", ahead: 7 }), "pitch");
  const run = steady(RUN);
  assert.ok(still > 0 && still < 0.0015, `still ${still}`);
  assert.ok(walk > still && drop > walk && fast > drop && rms(run, "pitch") > fast, [still, walk, drop, fast].join());
  assert.ok(Math.abs(rms(steady({ ahead: 7 }), "pitch") - fast) < 0.2 * fast);
  const steps = (rows) => rows.filter((r, k) => k && rows[k - 1].pitch < 0 && r.pitch >= 0).length / 3;
  assert.ok(steps(run) > 3.8 && steps(run) < 5, `cadence ${steps(run)}`);
  assert.ok(steps(steady({ phase: "run", canThrow: false, ahead: 4 })) < steps(run));
});

test("steps differ a little from one another", () => {
  const rows = steady(RUN), tops = [];
  for (let k = 1; k < rows.length - 1; k++) if (rows[k].pitch > 0 && rows[k].pitch > rows[k - 1].pitch && rows[k].pitch >= rows[k + 1].pitch) tops.push(rows[k].pitch);
  const spread = Math.max(...tops) / Math.min(...tops);
  assert.ok(spread > 1.05 && spread < 1.8, `spread ${spread}`);
});

test("the eyes steady the view more while he reads and winds up", () => {
  const go = { phase: "scramble", ahead: 6 };
  assert.ok(rms(steady({ ...go, holding: true }), "pitch") < 0.6 * rms(steady(go), "pitch"));
  assert.ok(rms(steady({ ahead: 3 }), "pitch") < rms(steady({ phase: "scramble", ahead: 3 }), "pitch"));
  assert.equal(peak(steady({ phase: "line", canThrow: false }), "pitch"), 0);
});

test("he leans into a cut and dips as he starts", () => {
  const mean = (rows) => rows.reduce((a, r) => a + r.roll, 0) / rows.length;
  const cut = (pushRight) => {
    const m = model(), i = input(RUN);
    drive(m, i, 2);
    i.pushRight = pushRight;
    return mean(drive(m, i, 0.45));
  };
  assert.ok(cut(12) < -0.005 && cut(-12) > 0.005);
  const m = model(), i = input({ phase: "run", canThrow: false });
  drive(m, i, 1);
  i.push = 10; i.ahead = i.speed = 0.5;
  assert.ok(peak(drive(m, i, 0.3), "pitch") < -0.001);
});

test("contact throws the head away from the blow and dies out", () => {
  const down = { phase: "down", canThrow: false };
  const left = after(down, { kind: "tackle", from: 1.4 }), right = after(down, { kind: "tackle", from: -1.4 });
  assert.ok(peak(left, "roll") < -0.02 && peak(left, "yaw") < 0 && peak(left, "right") > 0);
  assert.ok(peak(right, "roll") > 0.02 && peak(right, "yaw") > 0);
  assert.ok(Math.abs(peak(left.slice(24), "roll")) < 0.1 * Math.abs(peak(left, "roll")));
  assert.ok(Math.max(...left.map((r) => r.roll)) < 0.15 * Math.abs(peak(left, "roll")), "little rebound");
  // The same wherever in the stride it lands.
  const hits = [0, 5, 10].map((k) => {
    const m = model(), i = input(RUN);
    drive(m, i, 2 + k * DT);
    Object.assign(i, down, { events: [{ kind: "tackle", strength: 1, from: 1.4 }] });
    return peak(drive(m, i, 0.3), "roll");
  });
  assert.ok(Math.max(...hits) - Math.min(...hits) < 0.25 * Math.abs(hits[0]), hits.join());
  for (const kind of ["evade", "break", "hit"]) assert.ok(peak(after(RUN, { kind, strength: 0.8, from: 1.4 }), "roll") < -0.015, kind);
});

test("a throw follows through and then holds still", () => {
  const rows = after({ phase: "watch", canThrow: false }, { kind: "throw" }, 1.5);
  assert.ok(peak(rows, "pitch") < -0.008);
  for (const c of CHANNELS) assert.ok(Math.abs(peak(rows.slice(50), c)) < 0.0005, c);
  for (const kind of ["snap", "plant", "hitch", "climb", "go", "cross", "slide", "score", "out"]) {
    const free = ["slide", "score", "out", "cross"].includes(kind);
    assert.ok(Math.abs(peak(after(free ? { phase: "over", canThrow: false } : {}, { kind }), "pitch")) > 0.003, kind);
  }
});

test("frame rate does not change it", () => {
  let h = 1;
  const uneven = () => { h = (h * 16807) % 2147483647; return (0.5 + h / 2147483647) / 60; };
  const at = (rate) => drive(model(), input(RUN), 6, rate);
  const base = at(() => DT);
  for (const rate of [() => 1 / 30, () => 1 / 144, uneven]) {
    const rows = at(rate);
    for (const c of ["pitch", "roll", "up"]) assert.ok(Math.abs(rms(rows, c) / rms(base, c) - 1) < 0.08, c);
  }
});

test("bad or missing inputs do no harm", () => {
  const rows = drive(model(), { dt: DT, phase: "nonsense", speed: NaN, events: [{ kind: "tackle" }, { kind: "unknown" }] }, 0.5);
  for (const r of rows) for (const c of CHANNELS) assert.ok(Number.isFinite(r[c]), c);
});

test("on real snaps it stays inside the limits and never jumps", () => {
  const run = (s) => { if (s.phase === "live" && s.t > 1.2 && !s.scramble) command(s, { type: "run", decidedAt: s.t }); };
  for (const [date, book, act] of [["2026-12-28", "shanahan", run], ["2026-12-31", "reid", null]]) {
    const s = snap(date, book), c = camera(), h = createShake();
    let last = null, most = 0;
    play(s, [c], { act, after: 30, each: () => {
      stepShake(h, c.view, s, { shake: "full" }, DT, false);
      for (const k of CHANNELS) {
        const lim = SHAKE_LIMITS.aim[k] + (SHAKE_LIMITS.free[k] - SHAKE_LIMITS.aim[k]) * h.room;
        assert.ok(Math.abs(h.raw[k]) <= lim, `${k} ${h.raw[k]} in ${h.i.phase}`);
        if (last && h.i.phase !== "down") assert.ok(Math.abs(h.raw[k] - last[k]) < 0.6 * (SHAKE_LIMITS.aim[k] || 1), `${k} jumped in ${h.i.phase}`);
      }
      most = Math.max(most, Math.abs(h.raw.pitch));
      last = { ...h.raw };
    } });
    assert.ok(most > 0.004, `moved ${most}`);
  }
});
