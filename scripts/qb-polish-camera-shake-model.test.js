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

// Changes his velocity over `secs`, with the push the host would report.
function ramp(m, i, ahead, right, secs, hold = 0.5) {
  const a0 = i.ahead, r0 = i.right, n = Math.round(secs / DT), rows = [];
  for (let k = 1; k <= n + Math.round(hold / DT); k++) {
    const f = Math.min(1, k / n), a = a0 + (ahead - a0) * f, r = r0 + (right - r0) * f, e = 1 - Math.exp(-12 * DT);
    i.push += ((a - i.ahead) / DT - i.push) * e;
    i.pushRight += ((r - i.right) / DT - i.pushRight) * e;
    i.ahead = a; i.right = r; i.speed = Math.hypot(a, r); i.effort = Math.min(1.25, i.speed / 8);
    rows.push(...drive(m, i, DT));
  }
  return rows;
}
const mean = (rows, c) => rows.reduce((a, r) => a + r[c], 0) / rows.length;
const when = (rows, c) => rows.findIndex((r) => r[c] === peak(rows, c)) * DT;
// What a move adds, apart from the stride underneath.
function added(more, act) {
  const [m, n, i, j] = [model(), model(), input(more), input(more)];
  drive(m, i, 2); drive(n, j, 2);
  const rows = act(m, i), base = drive(n, j, rows.length * DT);
  return rows.map((r, k) => Object.fromEntries(CHANNELS.map((c) => [c, r[c] - base[k][c]])));
}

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
  assert.ok(still < 0.001, `still ${still}`);
  assert.ok(walk > still && drop > still && fast > drop && rms(run, "pitch") > fast, [still, walk, drop, fast].join());
  assert.ok(rms(steady({ phase: "drop", ahead: -5.5 }), "pitch") > 1.15 * rms(steady({ phase: "drop", ahead: -2.5 }), "pitch"));
  assert.ok(Math.abs(rms(steady({ ahead: 7 }), "pitch") - fast) < 0.1 * fast);
  assert.ok(Math.abs(rms(steady({ phase: "drop", ahead: 3 }), "pitch") - walk) < 0.25 * walk);
  const steps = (rows) => rows.filter((r, k) => k && rows[k - 1].pitch < 0 && r.pitch >= 0).length / 3;
  assert.ok(steps(run) > 3.8 && steps(run) < 5, `cadence ${steps(run)}`);
  assert.ok(steps(steady({ phase: "run", canThrow: false, ahead: 4 })) < steps(run));
});

test("steps differ a little from one another", () => {
  const rows = steady(RUN), tops = [];
  for (let k = 1; k < rows.length - 1; k++) if (rows[k].pitch > 0 && rows[k].pitch > rows[k - 1].pitch && rows[k].pitch >= rows[k + 1].pitch) tops.push(rows[k].pitch);
  const spread = Math.max(...tops) / Math.min(...tops);
  assert.ok(spread > 1.05 && spread < 2, `spread ${spread}`);
});

test("the head is highest as it rolls furthest", () => {
  for (const ahead of [6, 8]) {
    const rows = steady({ ...RUN, ahead }), mid = rms(rows, "roll") ** 2;
    const off = rows.map((r) => r.roll ** 2 - mid);
    const match = rows.reduce((a, r, k) => a + r.pitch * off[k], 0) / Math.sqrt(off.reduce((a, o) => a + o * o, 0) * rows.length) / rms(rows, "pitch");
    assert.ok(match > 0.75, `match ${match} at ${ahead}`);
  }
});

test("the eyes steady the view more while he reads and winds up", () => {
  const go = { phase: "scramble", ahead: 6 };
  assert.ok(rms(steady({ ...go, holding: true }), "pitch") < 0.6 * rms(steady(go), "pitch"));
  assert.ok(rms(steady({ ...go, s: { throwQueue: {} } }), "pitch") < 0.6 * rms(steady(go), "pitch"));
  assert.ok(rms(steady(go), "pitch") < rms(steady({ ...go, phase: "run", canThrow: false }), "pitch"));
  assert.equal(peak(steady({ phase: "line", canThrow: false }), "pitch"), 0);
});

test("he leans into a cut at once and lets go", () => {
  const cut = (pushRight, more = RUN, secs = 0.8) => added(more, (m, i) => {
    i.pushRight = pushRight;
    const rows = drive(m, i, secs);
    i.pushRight = 0;
    return rows.concat(drive(m, i, 1 - secs));
  });
  const right = cut(12), left = cut(-12);
  assert.ok(peak(right, "roll") < -0.02 && peak(left, "roll") > 0.02);
  assert.ok(when(right, "roll") < 0.3, `peak at ${when(right, "roll")}`);
  assert.ok(Math.abs(mean(right.slice(36, 48), "roll")) < 0.008, "lets go while the push lasts");
  assert.ok(Math.abs(peak(cut(3), "roll")) < 0.002, "gentle curves stay level");
  assert.ok(peak(cut(20, RUN, 0.15), "roll") < 0.85 * peak(right, "roll"), "short cuts lean fully");
  // The same way whichever way he runs, and less while he can throw.
  assert.ok(peak(cut(12, { ...RUN, ahead: -6 }), "roll") < -0.015);
  const aim = peak(cut(12, { phase: "scramble", ahead: 7 }), "roll");
  assert.ok(aim < -0.01 && aim > -0.022, `aim ${aim}`);
  assert.ok(Math.abs(peak(cut(12, { phase: "scramble", ahead: 7, holding: true }), "roll")) < 0.5 * Math.abs(aim));
});

test("he dips as he starts and stops, with or without an event", () => {
  for (const more of [{ phase: "run", canThrow: false }, { phase: "scramble" }, {}]) {
    const m = model(), i = input(more);
    drive(m, i, 1);
    const start = ramp(m, i, 7, 0, 0.4, 1);
    assert.ok(mean(start.slice(12, 30), "pitch") < -0.005, `start ${mean(start.slice(12, 30), "pitch")}`);
    const stop = ramp(m, i, 0, 0, 0.4);
    assert.ok(mean(stop.slice(6, 24), "pitch") < -0.005, `stop ${mean(stop.slice(6, 24), "pitch")}`);
  }
  const m = model(), i = input();
  drive(m, i, 1);
  const light = ramp(m, i, 3.3, 0, 0.25).concat(ramp(m, i, 0, 0, 0.25));
  assert.ok(Math.abs(peak(light, "pitch")) < 0.007, `a step in the pocket ${peak(light, "pitch")}`);
});

test("he settles as he plants and leans into a slide in the pocket", () => {
  for (const k of [0, 4, 8, 12]) {
    const m = model(), i = input({ phase: "drop", ahead: -3 });
    drive(m, i, 1 + k * DT);
    Object.assign(i, { phase: "pocket", ahead: 0, speed: 0, events: [{ kind: "plant", strength: 1, from: 0 }] });
    const rows = drive(m, i, 0.6);
    assert.ok(peak(rows, "pitch") < -0.007 && when(rows, "pitch") < 0.2);
    assert.ok(Math.abs(peak(rows.slice(21), "pitch")) < 0.0015);
  }
  assert.ok(mean(drive(model(), input({ right: 2.5 }), 0.6), "roll") < -0.002);
  assert.ok(mean(drive(model(), input({ right: -2.5 }), 0.6), "roll") > 0.002);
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
  const knock = (kind, strength) => after({ phase: "over", canThrow: false }, { kind, strength, from: 1.4 });
  const [tackle, broke, hit, evade] = [["tackle", 1], ["break", 0.8], ["hit", 0.9], ["evade", 0.6]].map(([k, s]) => knock(k, s));
  const size = (rows) => Math.abs(peak(rows, "roll"));
  assert.ok(size(tackle) > size(broke) && size(broke) > size(hit) && size(hit) > size(evade), [tackle, broke, hit, evade].map(size).join());
  assert.ok(Math.abs(peak(tackle, "yaw")) < 0.025);
  // An evade is a softer sway with next to no yaw.
  assert.ok(Math.abs(peak(evade, "yaw")) < 0.0035 && size(evade) > 0.015);
  assert.ok(when(evade, "roll") > 0.1 && when(evade, "pitch") > when(evade, "roll") + 0.05);
});

test("a throw follows through and then holds still", () => {
  const rows = after({ phase: "watch", canThrow: false }, { kind: "throw" }, 1.5);
  assert.ok(peak(rows, "pitch") < -0.008);
  for (const c of CHANNELS) assert.ok(Math.abs(peak(rows.slice(50), c)) < 0.0005, c);
  for (const kind of ["snap", "plant", "hitch", "climb", "go", "slide", "score", "out"]) {
    const free = ["slide", "score", "out"].includes(kind);
    assert.ok(Math.abs(peak(after(free ? { phase: "over", canThrow: false } : {}, { kind }), "pitch")) > 0.003, kind);
  }
  assert.equal(peak(after({ phase: "run", canThrow: false }, { kind: "cross" }), "pitch"), 0, "nothing happens at the line itself");
});

test("an upright phone gets part of what its wider lens takes", () => {
  const wide = rms(steady(RUN), "pitch"), tall = rms(steady({ ...RUN, aspect: 0.46 }), "pitch");
  assert.ok(tall > 1.1 * wide && tall < 1.5 * wide, `${tall / wide}`);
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
  const rows = drive(model(), { dt: DT, phase: "nonsense", speed: NaN, events: [{ kind: "tackle" }, { kind: "unknown" }, { kind: "constructor" }] }, 0.5);
  for (const r of rows) for (const c of CHANNELS) assert.ok(Number.isFinite(r[c]), c);
});

// Plays a real snap and checks every frame for size and jumps.
function watch(s, act, each) {
  const c = camera(), h = createShake();
  let last = null;
  play(s, [c], { act, after: 30, each: () => {
    stepShake(h, c.view, s, { shake: "full" }, DT, false);
    for (const k of CHANNELS) {
      const lim = SHAKE_LIMITS.aim[k] + (SHAKE_LIMITS.free[k] - SHAKE_LIMITS.aim[k]) * h.room;
      assert.ok(Math.abs(h.raw[k]) <= lim, `${k} ${h.raw[k]} in ${h.i.phase}`);
      if (last && h.i.phase !== "down") assert.ok(Math.abs(h.raw[k] - last[k]) < 0.6 * (SHAKE_LIMITS.aim[k] || 1), `${k} jumped in ${h.i.phase}`);
    }
    each(h);
    last = { ...h.raw };
  } });
}

test("on real snaps it stays inside the limits and never jumps", () => {
  const run = (s) => { if (s.phase === "live" && s.t > 1.2 && !s.scramble) command(s, { type: "run", decidedAt: s.t }); };
  for (const [date, book, act] of [["2026-12-28", "shanahan", run], ["2026-12-31", "reid", null]]) {
    let most = 0;
    watch(snap(date, book), act, (h) => { most = Math.max(most, Math.abs(h.raw.pitch)); });
    assert.ok(most > 0.004, `moved ${most}`);
  }
});

test("steering by hand leans the way he goes and stays inside the limits", () => {
  // Out one way, back the other, then let go. How fast he goes depends on
  // the engine, so this asks only what a walk and a run share.
  const steered = (way) => {
    const s = snap("2026-12-31", "reid");
    const steer = (s) => {
      if (s.phase !== "live" || s.t < 1.5) return;
      const t = s.t - 1.5;
      command(s, { type: "move", x: t < 0.6 ? way : t < 1.2 ? -way : 0, y: t < 1.2 ? 0.2 : 0, manual: true });
    };
    let top = 0, lean = 0, bob = 0;
    watch(s, steer, (h) => {
      if (s.phase !== "live" || s.t < 1.5) return;
      if (s.t < 2.1) lean -= Math.sign(h.i.right) * h.raw.roll;
      top = Math.max(top, h.i.speed);
      bob = Math.max(bob, Math.abs(h.raw.pitch));
    });
    assert.ok(top > 2, `steered at ${top}`);
    assert.ok(bob > 0.002, `moved ${bob}`);
    return lean;
  };
  const lean = steered(1) + steered(-1);
  assert.ok(lean > 0.05, `leans into the move: ${lean}`);
});
