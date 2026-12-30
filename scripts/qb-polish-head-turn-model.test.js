// The unwinding head turn on play action (qb/fp/js/camera/head-turn-model.js).
import test from "node:test";
import assert from "node:assert/strict";
import { command, createSnap, step } from "../qb/js/sim/engine.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { SNAP_OPTIONS } from "../qb/fp/js/options.js";
import * as v from "../qb/fp/js/view.js";
import { createTurn, stepTurn, playOf, fakes, TURN_LIMITS } from "../qb/fp/js/camera/head-turn.js";
import { createModel, planTurn, travelAt, TURNS, UNWIND } from "../qb/fp/js/camera/head-turn-model.js";
import { DT, snap, camera, see } from "./qb-camera-plays.js";

const UP = Math.PI / 2;
const DEG = Math.PI / 180;
const PHONE = 390 / 844;
// Seconds after the fake ends: earliest credited and recommended throw.
const DUE = { quick: [0.32, 0.72], boot: [0.67, 1.07], long: [0.82, 1.22], deep: [1.07, 1.47] };

function made(formation, concept, dir = 1) {
  const s = createSnap({ seed: 11, knobs: KNOBS, los: 40, ballX: 160 / 6, dir, down: 1, togo: 10, kill: "smash", coverage: "cover3", auto: true, formation, concept, ...SNAP_OPTIONS, playerEyes: true });
  command(s, { type: "set" });
  for (let i = 0; i < 900 && s.phase === "presnap"; i++) {
    command(s, { type: "hut" });
    step(s);
  }
  assert.equal(s.phase, "live");
  return s;
}

const CENTER = [["2027-01-02", "shanahan"], ["2027-01-11", "johnson"], ["2026-12-30", "shanahan"], ["2026-12-30", "johnson"], ["2026-12-28", "shanahan"], ["2027-02-03", "johnson"]].map((at) => snap(...at));
const GUN = [["gunFlex12", "paBoot"], ["gunTrey", "paShot"], ["gunTrips", "longDig"], ["gunTrey", "drift"]].map(([f, c]) => made(f, c));
const ALL = [...CENTER, ...GUN];
const nameOf = (s) => `${s.concept} from ${s.formation}`;
const viewAt = (s, look = 0) => ({ mode: "helmet", x: s.qb.x, y: s.qb.y, z: 1.8, yaw: UP + look, pitch: 0, roll: 0, fov: 66 });
const planOf = (s, { look = 0, aspect = 16 / 9, level = "full" } = {}) => planTurn(playOf(s, viewAt(s, look), { aspect }, level));

// Runs the turn through the host on a clock of its own. `each(t, w, ctx)`
// may move the look or cut the turn short.
function run(s, { look = 0, aspect = 16 / 9, level = "full", dt = DT, each = null, soft = false } = {}) {
  const t0 = s.t, h = createTurn(), w = viewAt(s, look), ctx = { turn: level, aspect, softLook: soft };
  const rows = [];
  let plan = null, play = null;
  try {
    for (let t = dt; t < 4; t += dt) {
      s.t = t;
      if (each) each(t, w, ctx);
      stepTurn(h, w, s, ctx, dt, false);
      assert.ok(!h.broken);
      if (!plan && h.play) { plan = h.model.plan; play = h.play; }
      rows.push({ t, off: h.off, head: w.yaw - UP + h.off, pitch: h.pitch, roll: h.roll, fov: h.fov, why: h.why, end: h.home ? h.home.to : h.end });
      if (!h.live) break;
    }
  } finally { s.t = t0; }
  assert.ok(plan, `${nameOf(s)} turns`);
  assert.ok(!h.live, `${nameOf(s)} ends`);
  const way = plan.way;
  let peak = 0, at = 0, speed = 0, jolt = 0, past = 0, back = 0, flips = 0, dir = 0, was = 0, v0 = 0;
  rows.forEach((r, k) => {
    const a = r.off * way, vel = (r.off - was) / dt;
    if (a > peak) { peak = a; at = k; }
    past = Math.max(past, -a);
    speed = Math.max(speed, Math.abs(vel));
    jolt = Math.max(jolt, Math.abs(vel - v0) / dt);
    if (Math.abs(vel) > 2 * DEG) { if (dir && Math.sign(vel) !== dir) flips++; dir = Math.sign(vel); }
    if (a > 30 * DEG) back = r.t + dt;
    was = r.off; v0 = vel;
  });
  return { rows, plan, play, way, peak, at, speed, jolt, past, back, flips, end: rows.at(-1).t };
}

test("every kind of fake has a turn from both stances", () => {
  for (const stance of ["center", "gun"]) for (const kind of Object.keys(DUE)) assert.ok(TURNS[stance][kind], `${stance} ${kind}`);
  assert.deepEqual(new Set(CENTER.map((s) => playOf(s, viewAt(s), {}, "full").kind)), new Set(Object.keys(DUE)));
  assert.deepEqual(GUN.map((s) => playOf(s, viewAt(s), {}, "full")).map((p) => `${p.stance} ${p.kind}`), ["gun boot", "gun deep", "gun long", "gun quick"]);
  assert.equal(createModel().begin({ kind: "none", stance: "center", gain: 1 }), false);
});

test("the head goes out and comes home the way it went, without overshoot or wobble", () => {
  for (const s of ALL) {
    const r = run(s);
    assert.equal(r.flips, 1, nameOf(s));
    assert.equal(r.past, 0, nameOf(s));
    assert.ok(r.rows.every((f) => f.end === 0 && f.roll === 0 && f.pitch <= 0 && f.pitch >= -7 * DEG - 1e-9 && f.fov >= 0 && f.fov <= TURN_LIMITS.fov), nameOf(s));
    assert.ok(r.jolt < 4500 * DEG, `${nameOf(s)} jolts ${r.jolt / DEG}`);
    assert.ok(Math.abs(r.rows.at(-2).off) < 0.5 * DEG, nameOf(s));
  }
});

test("under center he turns his back; in the gun he glances", () => {
  for (const s of CENTER) {
    const r = run(s), kind = r.play.kind;
    if (kind === "quick") assert.ok(r.peak > 70 * DEG && r.peak < 110 * DEG, `${nameOf(s)} ${r.peak / DEG}`);
    else assert.ok(r.peak > 130 * DEG && r.peak < 165 * DEG, `${nameOf(s)} ${r.peak / DEG}`);
    assert.ok(r.speed < (kind === "boot" ? 400 : 295) * DEG, `${nameOf(s)} ${r.speed / DEG}`);
  }
  for (const s of GUN) {
    const r = run(s);
    assert.ok(r.peak > 20 * DEG && r.peak <= 45 * DEG + 1e-6, `${nameOf(s)} ${r.peak / DEG}`);
    assert.ok(r.speed < 210 * DEG, `${nameOf(s)} ${r.speed / DEG}`);
    assert.equal(r.way, r.play.side, nameOf(s));
  }
});

test("the field is back by the earliest credited throw and still by the recommended one", () => {
  for (const s of ALL) {
    const r = run(s), [credit, best] = DUE[r.play.kind];
    assert.ok(r.back <= r.play.fake + credit + DT, `${nameOf(s)} back ${r.back - r.play.fake}`);
    assert.ok(r.end <= r.play.fake + best + DT, `${nameOf(s)} ends ${r.end - r.play.fake}`);
  }
});

test("the back is in view through the mesh under center", () => {
  const s = snap("2027-01-02", "shanahan"), c = camera("helmet", { turn: "full" });
  let seen = 0, n = 0;
  while (s.t < 0.95 && s.phase === "live") {
    step(s);
    v.cameraOf(v.updateView(c.view, s, see(c.ctx, s), DT), s.t, c.cam, c.ctx.aspect);
    if (s.t < 0.55) continue;
    n++;
    const rb = s.byRole.rb;
    if (Math.abs(v.angleDiff(c.cam.yaw, Math.atan2(rb.y - c.cam.y, rb.x - c.cam.x))) < v.halfAcross(c.ctx.aspect)) seen++;
  }
  assert.ok(seen > 0.7 * n, `${seen} of ${n}`);
});

// A made-up play with receivers running straight up from `xs` yards left of him.
function playWith(xs, more = {}) {
  const qb = { id: "q", x: 26, y: 39 };
  const rb = { id: "r", pos: "RB", x: 26, y: 33, home: { x: 26, y: 33 }, route: { pts: [] }, block: {} };
  const men = xs.map((x, k) => ({ id: `m${k}`, x: 26 - x, y: 39, attrs: { speed: 9, accel: 9 }, route: { pts: [{ x: 26 - x, y: 70 }], idx: 0 } }));
  const s = { los: 40, qb, qbStart: qb, dropTarget: { x: 26, y: 32 }, reads: men.map((p) => ({ id: p.id })), byId: Object.fromEntries(men.map((p) => [p.id, p])), byRole: { rb, f1: men[1] }, playDef: {} };
  return { kind: "deep", stance: "center", fake: 0.75, setTime: 2.4, snap: 0.14, side: 1, boot: 0, read: 0, look: 0, aspect: 16 / 9, level: "full", gain: 1, trick: false, rb, s, ...more };
}

test("he opens to the side of his first reads and slows on the first of them", () => {
  assert.equal(planTurn(playWith([8, 12, -10], { side: -1 })).way, 1);
  assert.equal(planTurn(playWith([-8, -12, 10], { side: 1 })).way, -1);
  assert.equal(planTurn(playWith([], { side: -1 })).way, -1);
  const held = playWith([8, -8]);
  held.s.playDef.holdEyes = "f1";
  assert.equal(planTurn(held).way, -1);
  assert.equal(planTurn(held).read, "m1");
  const wide = planTurn(playWith([10])), near = planTurn(playWith([1.5]));
  assert.ok(wide.rest > near.rest + 5 * DEG);
  // Slower over the last stretch than through the middle of the way home.
  const pace = (t) => (travelAt(wide, t) - travelAt(wide, t + 0.05)) / 0.05;
  assert.ok(pace(wide.settled) < 0.75 * pace((wide.leave + wide.settled) / 2));
});

test("a boot opens toward its side unless the reads have gone across", () => {
  const boot = { kind: "boot", setTime: 2, boot: 1, side: -1 };
  assert.equal(planTurn(playWith([10, 14, -6], boot)).way, 1);
  assert.equal(planTurn(playWith([2, -3], boot)).way, 1);
  assert.equal(planTurn(playWith([-12, -14, 4], boot)).way, -1);
});

test("reduced is a smaller, slower turn that keeps the field in view", () => {
  for (const s of ALL) {
    const full = run(s), r = run(s, { level: "reduced" });
    assert.equal(r.way, full.way);
    assert.ok(r.peak < 0.45 * full.peak && r.peak < 50 * DEG && r.peak > 5 * DEG, `${nameOf(s)} ${r.peak / DEG}`);
    assert.ok(r.speed < 130 * DEG, `${nameOf(s)} ${r.speed / DEG}`);
    assert.ok(r.rows.every((f) => f.fov === 0));
    assert.equal(r.flips, 1);
  }
});

test("looking aside at the snap, he opens that way and stops short of straight back", () => {
  for (const s of ALL) for (const look of [0.6, -0.6, 1.3, -1.3]) {
    const r = run(s, { look });
    assert.equal(r.way, Math.sign(look), nameOf(s));
    assert.ok(Math.max(...r.rows.map((f) => f.head * r.way)) <= UNWIND.deepest + 1e-6, nameOf(s));
    assert.equal(r.flips, 1);
    assert.equal(r.past, 0);
  }
});

test("the player can still look around mid-turn", () => {
  for (const s of ALL) {
    const base = run(s), P = base.plan;
    const nudge = (by) => run(s, { each: (t, w) => { w.yaw = UP + by * base.way * Math.min(1, t / 0.3); } });
    const k = Math.round(P.peak / DT) - 1;
    for (const by of [0.15, -0.15]) {
      const share = ((nudge(by).rows[k].head - base.rows[k].head) * base.way) / by;
      assert.ok(share > 0.4 && share <= 1, `${nameOf(s)} keeps ${share}`);
    }
    for (const by of [1.3, -1.3]) {
      const r = nudge(by);
      assert.equal(r.past, 0, nameOf(s));
      assert.ok(Math.max(...r.rows.map((f) => f.head * base.way)) < UNWIND.most, nameOf(s));
    }
  }
});

test("on an upright phone the game's own turn moves where the head comes home", () => {
  for (const s of CENTER) {
    const to = v.openingYaw(s, PHONE, 3 + 7 * (s.drop.setTime + 0.3 - 0.11));
    let look = 0;
    const r = run(s, { aspect: PHONE, soft: true, each: (t, w) => {
      if (t > 0.11) look += Math.max(-4 * DT, Math.min(4 * DT, (to - look) * (1 - Math.exp(-DT * 7))));
      w.yaw = UP + look;
    } });
    if (Math.abs(r.plan.aim) >= 20 * DEG && Math.abs(to) > 0.2) assert.equal(r.way, Math.sign(to), nameOf(s));
    let dir = 0, flips = 0, top = 0;
    for (let k = 1; k < r.rows.length; k++) {
      const vel = (r.rows[k].head - r.rows[k - 1].head) / DT;
      top = Math.max(top, Math.abs(vel));
      if (Math.abs(vel) > 8 * DEG) { if (dir && Math.sign(vel) !== dir) flips++; dir = Math.sign(vel); }
    }
    assert.equal(flips, 1, nameOf(s));
    assert.ok(top < 400 * DEG, `${nameOf(s)} ${top / DEG}`);
    assert.ok(Math.max(...r.rows.map((f) => f.head * r.way)) <= UNWIND.across + 1e-6);
    assert.equal(r.past, 0);
  }
  for (const s of GUN) assert.ok(run(s, { aspect: PHONE }).peak < 45 * DEG);
  // A back going by on the far side is looked for further round.
  const far = planTurn(playWith([14, 16], { kind: "boot", boot: 1, side: -1, aspect: PHONE }));
  const near = planTurn(playWith([14, 16], { kind: "boot", boot: 1, side: 1, aspect: PHONE }));
  assert.equal(far.way, 1);
  assert.ok(far.travel > near.travel + 8 * DEG);
});

test("cut short at any moment, the head unwinds home", () => {
  for (const s of CENTER.slice(0, 3)) for (const at of [0.3, 0.5, 0.6, 0.7, 1.0, 1.3]) {
    const r = run(s, { each: (t, w, ctx) => { ctx.holding = t >= at; } });
    assert.ok(r.rows.some((f) => f.why === "throw"));
    assert.ok(r.rows.every((f) => f.end === 0));
    assert.ok(r.past < 1 * DEG);
    assert.ok(r.end < at + 0.6);
  }
  // Even while a flick against the turn hurries it on.
  const s = CENTER[0], way = planOf(s, { look: -0.2, aspect: PHONE }).way;
  for (const at of [0.6, 0.62, 0.64, 0.66]) {
    const r = run(s, { look: -0.2, aspect: PHONE, each: (t, w, ctx) => { w.yaw = UP + Math.max(-1.3, Math.min(1.3, -0.2 - way * Math.max(0, (t - 0.5) * 10))); ctx.holding = t >= at; } });
    assert.ok(r.rows.every((f) => f.end === 0));
  }
});

test("the path is the same at any frame rate and on a reused model", () => {
  const s = CENTER[2], a = planOf(s), m = createModel();
  const play = playOf(s, viewAt(s), {}, "full");
  const trace = () => { m.begin(play); const o = {}; return [0.2, 0.7, 1.2, 1.6].map((t) => { m.step({ t, look: 0, byHand: true }, o); return o.yaw; }); };
  const first = trace();
  m.begin(playOf(GUN[0], viewAt(s, 0.4), {}, "reduced"));
  assert.deepEqual(trace(), first);
  for (const dt of [1 / 30, 1 / 144]) {
    const r = run(s, { dt });
    for (const f of r.rows.slice(0, -1)) assert.ok(Math.abs(f.off - a.way * travelAt(a, f.t)) < 1e-9);
  }
});

test("odd plays still give a sound path", () => {
  const odd = [
    playWith([5], { rb: null }), playWith([5], { s: null, rb: null, read: -0.4 }), playWith([5], { fake: 0.1, setTime: 0.2 }),
    playWith([5], { fake: 3, setTime: 6 }), playWith([5], { gain: 0.1 }), playWith([5], { aspect: 0 }), playWith([5], { look: -0.2, aspect: PHONE }),
    playWith([5], { kind: "quick", fake: 0.7, setTime: 1.6, stance: "gun" }),
  ];
  const pistol = playWith([5], { stance: "gun" });
  pistol.s.formDef = { qb: "pistol" };
  assert.ok(planTurn(pistol).travel > 120 * DEG);
  for (const p of [...odd, pistol]) {
    const P = planTurn(p);
    assert.ok(P.end > P.leave && P.end < 3.3);
    for (let t = 0; t < P.end; t += 0.01) {
      const x = travelAt(P, t);
      assert.ok(Number.isFinite(x) && x >= 0 && x <= P.travel + 1e-9);
    }
  }
  assert.ok(ALL.every(fakes));
});
