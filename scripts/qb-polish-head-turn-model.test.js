// The curve the head follows through a play-action fake
// (qb/fp/js/camera/head-turn-model.js).
import test from "node:test";
import assert from "node:assert/strict";
import { command, createSnap, step } from "../qb/js/sim/engine.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { SNAP_OPTIONS } from "../qb/fp/js/options.js";
import * as v from "../qb/fp/js/view.js";
import { createTurn, stepTurn, turnOn, TURN_LIMITS } from "../qb/fp/js/camera/head-turn.js";
import { TURNS, createModel, glide, halfWidth, planOf, wayOf } from "../qb/fp/js/camera/head-turn-model.js";
import { DEG, clamp, smooth, wrap } from "../qb/fp/js/camera/track.js";
import { DT, DOWNFIELD, snap, camera, see, onScreen } from "./qb-camera-plays.js";

const TIMING = { boot: [0.75, 2], deep: [0.75, 2.4], long: [1, 2.4], quick: [0.45, 1.35] };
// Seconds after the fake: earliest credited and earliest recommended throw.
const THROWS = { quick: [0.32, 0.72], boot: [0.67, 1.07], long: [0.82, 1.22], deep: [1.07, 1.47] };
const KINDS = Object.keys(TIMING), STANCES = ["center", "gun"];
const PHONE = 390 / 844;

const made = (stance, kind, more = {}) => ({
  kind, stance, fake: TIMING[kind][0] + (more.longer || 0), setTime: TIMING[kind][1] + (more.longer || 0),
  snap: stance === "center" ? 0.14 : 0.3, side: 1, boot: kind === "boot" ? -1 : 0, read: 0.5, look: 0,
  aspect: 16 / 9, level: "full", gain: 1, trick: false, rb: { x: 0, y: 0 }, s: null, ...more,
});

// Drives a model alone. `off` is what the host would add to the yaw.
function drive(play, { look = () => play.look, byHand = true, dt = DT } = {}) {
  const m = createModel();
  assert.notEqual(m.begin(play), false);
  const rows = [];
  let was = play.look;
  for (let n = 1; n * dt < 4; n++) {
    const t = n * dt, l = look(t);
    const o = { yaw: 0, home: 0, on: 0, look: 1, pitch: 0, roll: 0, fov: 0, done: false };
    m.step({ t, dt, look: l, lookRate: (l - was) / dt, byHand, back: null, s: null }, o);
    was = l;
    if (o.done) return { rows, end: t, m };
    for (const k of ["yaw", "on", "look", "pitch", "roll", "fov"]) assert.ok(Number.isFinite(o[k]), `${k} at ${t}`);
    assert.equal(o.home, 0);
    const off = o.yaw - o.on * (1 - o.look) * l;
    rows.push({ ...o, t, off, head: l + off, dt });
  }
  assert.fail("the turn never ended");
}
const peak = (rows, f = (r) => r.off) => Math.max(...rows.map((r) => Math.abs(f(r))));
const speed = (rows, f = (r) => r.off, from = 0) => { let p = from, most = 0; for (const r of rows) { most = Math.max(most, Math.abs(f(r) - p) / r.dt); p = f(r); } return most; };
const within = (rows, deg) => { let at = 0; for (const r of rows) if (Math.abs(r.off) > deg * DEG) at = r.t + r.dt; return at; };
function oneWay(rows, way, what) {
  let falling = false, was = 0;
  for (const r of rows) {
    const x = r.off * way;
    assert.ok(x >= -1e-9, `${what}: never past home`);
    if (x < was - 1e-9) falling = true;
    else if (falling) assert.ok(x <= was + 1e-9, `${what}: turns back once`);
    was = x;
  }
}

function built(formation, concept, more = {}) {
  const s = createSnap({ seed: 7, knobs: KNOBS, auto: false, ballX: 26.67, dir: 1, formation, concept, coverage: "cover3", los: 40, down: 1, togo: 10, ...SNAP_OPTIONS, playerEyes: true, ...more });
  command(s, { type: "set" });
  for (let i = 0; i < 900 && s.phase === "presnap"; i++) { command(s, { type: "hut" }); step(s); }
  assert.equal(s.phase, "live");
  return s;
}
// Plays a real snap with the host on its own, beside the game's camera.
function played(s, { level = "full", aspect = 16 / 9, secs = 2.6, act = () => {} } = {}) {
  const c = camera("helmet", { aspect }), h = createTurn(), rows = [];
  let play = null;
  for (let i = 0; i * DT < secs && s.phase !== "dead"; i++) {
    act(s, c.ctx);
    step(s);
    see(c.ctx, s);
    v.updateView(c.view, s, c.ctx, DT);
    c.ctx.turn = level;
    stepTurn(h, c.view, s, c.ctx, DT, false);
    c.ctx.turn = undefined;
    play ||= h.play;
    v.cameraOf(c.view, i * DT, c.cam, aspect);
    turnOn(h, c.view, c.cam);
    const seen = s.defense.filter((d) => { const p = onScreen(c.cam, aspect, d.x, d.y, 1.3); return p.f > 0 && Math.abs(p.x) <= 1 && Math.abs(p.y) <= 1; }).length;
    rows.push({ t: s.t, dt: DT, off: h.off, live: h.live, why: h.why, seen });
  }
  assert.ok(!h.broken && play, "a turn was played");
  return { rows, play };
}

test("the move eases from rest to rest without going back", () => {
  let was = 0, fastest = 0;
  for (let n = 0; n <= 1000; n++) {
    const x = glide(n / 1000);
    assert.ok(x >= was - 1e-12 && x <= 1);
    fastest = Math.max(fastest, (x - was) * 1000);
    was = x;
  }
  assert.equal(glide(0), 0); assert.equal(glide(1), 1);
  assert.ok(fastest < 1.7);
  assert.ok(glide(0.02) < 0.002 && 1 - glide(0.98) < 0.002);
});

test("every kind from both stances turns out and back smoothly and in time", () => {
  for (const stance of STANCES) for (const kind of KINDS) for (const longer of [0, 0.25]) for (const side of [1, -1]) {
    assert.ok(TURNS[stance][kind]);
    const p = made(stance, kind, { longer, side, read: side * 0.5, boot: kind === "boot" ? -side : 0 });
    const what = `${stance} ${kind} +${longer}`;
    const { rows, end } = drive(p);
    oneWay(rows, wayOf(p), what);
    assert.ok(peak(rows) > 15 * DEG, what);
    assert.ok(speed(rows) < (kind === "boot" && stance === "center" ? 345 : 290) * DEG, `${what}: ${speed(rows) / DEG} deg/s`);
    assert.ok(within(rows, 30) <= p.fake + THROWS[kind][0] + 0.02, `${what}: field back at ${within(rows, 30)}`);
    assert.ok(end <= p.fake + THROWS[kind][1] - 0.05, `${what}: home at ${end}`);
    assert.ok(Math.abs(rows.at(-1).off) < 0.5 * DEG, `${what}: ends at home`);
    assert.equal(peak(rows, (r) => r.roll), 0);
    assert.equal(peak(rows, (r) => r.fov), 0);
    assert.ok(rows.every((r) => r.pitch <= 0 && r.pitch >= -7 * DEG && r.on >= 0 && r.on <= 1));
    assert.ok(peak(rows, (r) => r.pitch) < TURN_LIMITS.pitch);
  }
});

test("quick and gun fakes are glances, and reduced strength is gentler", () => {
  const far = (st, k, more) => peak(drive(made(st, k, more)).rows);
  for (const k of ["boot", "deep", "long"]) assert.ok(far("center", k) > 100 * DEG);
  assert.ok(far("center", "quick") <= 60 * DEG);
  for (const k of KINDS) assert.ok(far("gun", k) <= 50 * DEG);
  for (const st of STANCES) for (const k of KINDS) {
    const full = drive(made(st, k)).rows, half = drive(made(st, k, { level: "reduced", gain: 0.5 })).rows;
    assert.ok(peak(half) <= peak(full) * 0.55 && peak(half) >= peak(full) * 0.3);
    assert.ok(speed(half) < 130 * DEG);
  }
  assert.equal(createModel().begin(made("center", "boot", { gain: 0 })), false);
  assert.equal(createModel().begin(made("center", "boot", { kind: "other" })), false);
});

test("he opens toward the back, or toward the read on a quick fake", () => {
  assert.equal(wayOf(made("center", "boot", { side: 1, boot: -1 })), 1);
  assert.equal(wayOf(made("center", "deep", { side: -1, read: 0.6 })), -1);
  assert.equal(wayOf(made("gun", "deep", { side: -1, read: 0.6 })), -1);
  assert.equal(wayOf(made("center", "quick", { side: -1, read: 0.6 })), 1);
  assert.equal(wayOf(made("center", "boot", { side: 1, read: -0.6, aspect: PHONE })), -1);
});

test("a look held at the snap is carried on the same way", () => {
  for (const st of STANCES) for (const k of KINDS) for (const deg of [-74, -40, -20, -10, 10, 20, 40, 74]) for (const gain of [1, 0.5]) {
    const look = deg * DEG, p = made(st, k, { look, gain }), way = wayOf(p);
    if (Math.abs(deg) > 15) assert.equal(way, Math.sign(deg));
    const { rows } = drive(p);
    oneWay(rows, way, `${st} ${k} held ${deg}`);
    assert.ok(peak(rows) > 5 * DEG);
    assert.ok(peak(rows, (r) => r.head) <= 140 * DEG);
    assert.ok(speed(rows) < 345 * DEG);
    if (st === "center" && k === "boot" && gain === 1) assert.ok(peak(rows, (r) => r.head) > 1.5);
  }
});

test("the player's own look still moves the head during the turn", () => {
  for (const st of STANCES) for (const k of KINDS) {
    const p = made(st, k), plan = planOf(p), way = plan.way;
    const at = (rows) => rows.find((r) => r.t >= plan.leave - 1e-9).head * way;
    const still = at(drive(p).rows);
    const moved = (deg) => at(drive(p, { look: (t) => way * deg * DEG * smooth((t - 0.05) / 0.2) }).rows) - still;
    assert.ok(Math.abs(moved(-30) + 30 * DEG) < 0.5 * DEG, `${st} ${k}: looks back toward the field`);
    assert.ok(moved(10) > 9 * DEG, `${st} ${k}: looks further round`);
    const { rows } = drive(p, { look: (t) => way * 1.3 * smooth((t - 0.05) / 0.2) });
    assert.ok(peak(rows, (r) => r.head) <= 160.5 * DEG);
    assert.ok(Math.abs(rows.at(-1).off) < 0.5 * DEG);
  }
  // Arrow keys on a wide screen count as the player's own look.
  const p = made("center", "deep"), look = (t) => -0.4 * smooth(t / 0.3);
  assert.deepEqual(drive(p, { look, byHand: false }).rows.map((r) => r.off), drive(p, { look }).rows.map((r) => r.off));
});

test("on an upright phone the game's own turn is folded in", () => {
  for (const a of [PHONE, 0.75, 4 / 3, 16 / 9, 2.2]) {
    const real = Math.atan(Math.tan((v.lensFor(66, a) * DEG) / 2) * a);
    assert.ok(Math.abs(halfWidth(a) - real) < 1e-6);
  }
  for (const st of STANCES) for (const k of KINDS) for (const to of [0.9, 0.4, -0.5]) {
    const p = made(st, k, { aspect: PHONE });
    let y = 0;
    const look = (t) => (t > 0.11 ? (y += clamp((to - y) * (1 - Math.exp(-DT * 7)), -4 * DT, 4 * DT)) : y);
    const { rows } = drive(p, { look, byHand: false });
    assert.ok(speed(rows, (r) => r.head) < 345 * DEG, `${st} ${k} to ${to}: ${speed(rows, (r) => r.head) / DEG}`);
    assert.ok(rows.every((r) => r.off >= -1e-9));
    assert.ok(Math.abs(rows.at(-1).off) < 0.5 * DEG);
    if (st === "center" && k !== "quick") assert.ok(peak(rows, (r) => r.head) > 85 * DEG);
  }
});

test("the curve is the same at any frame rate", () => {
  const p = made("center", "boot");
  const a = drive(p, { dt: 1 / 30 }).rows, b = drive(p, { dt: 1 / 120 }).rows;
  a.forEach((r, n) => assert.ok(Math.abs(r.off - b[n * 4 + 3].off) < 1e-6));
});

test("odd plays and inputs stay finite", () => {
  for (const more of [{ fake: 0.1, setTime: 0.3 }, { fake: 3, setTime: 9 }, { fake: NaN, setTime: undefined }, { aspect: 0 }, { aspect: 5 }, { rb: null, side: 0, boot: 0, read: NaN }, { s: { defense: [{}], qb: {} } }, { gain: 0.75 }]) {
    for (const st of STANCES) for (const k of KINDS) {
      const { rows, end } = drive(made(st, k, more));
      assert.ok(end < 3.1 && peak(rows) < 140 * DEG && speed(rows) < 345 * DEG, JSON.stringify(more));
    }
  }
  const m = createModel();
  for (const why of ["throw", "move", "choose", "down", "off", "other"]) for (const left of [0, 0.01, -1, 2.5]) for (const sp of [-20, -3, 0, 3, 20]) {
    const T = m.hurry(why, left, sp);
    assert.ok(T >= 0.1 && T <= 1);
  }
});

test("on real boots under center the defense leaves the picture", () => {
  for (const s of [snap("2027-01-02", "shanahan"), snap("2027-01-11", "johnson"), built("aceTwins", "paBoot", { coverage: "cover0", dir: -1 })]) {
    const { rows, play } = played(s);
    assert.equal(play.kind, "boot"); assert.equal(play.stance, "center");
    assert.ok(peak(rows) > 1.5);
    assert.ok(rows.some((r) => r.live && r.seen === 0), "no defender in view at the top");
    assert.ok(speed(rows) < 345 * DEG);
    assert.ok(!rows.at(-1).live);
    assert.ok(within(rows, 30) <= play.fake + 0.7);
  }
});

test("real fakes of every kind play through the host", () => {
  const list = [snap("2026-12-30", "shanahan"), snap("2026-12-30", "johnson"), snap("2026-12-28", "shanahan"), snap("2027-02-03", "johnson"),
    ...["paBoot", "paShot", "longDig", "drift"].map((c) => built("gunTrey", c))];
  const kinds = new Set();
  for (const s of list) {
    const { rows, play } = played(s, { secs: 2.5 });
    kinds.add(`${play.stance} ${play.kind}`);
    oneWay(rows, wayOf(play), `${play.stance} ${play.kind}`);
    assert.ok(peak(rows) > 15 * DEG && !rows.at(-1).live);
  }
  assert.equal(kinds.size, 7);
});

test("the game's own camera draws the turn and leaves the view alone", () => {
  const s = snap("2027-01-02", "shanahan");
  const a = camera("helmet", { turn: "full" }), b = camera("helmet", { turn: "off" });
  let most = 0;
  for (let i = 0; i < 130; i++) {
    step(s);
    for (const c of [a, b]) { see(c.ctx, s); v.updateView(c.view, s, c.ctx, DT); v.cameraOf(c.view, i * DT, c.cam, 16 / 9); }
    assert.equal(a.view.yaw, b.view.yaw);
    most = Math.max(most, Math.abs(wrap(a.cam.yaw - b.cam.yaw)));
  }
  assert.ok(most > 1.5);
  assert.equal(a.cam.yaw, b.cam.yaw);
});

test("an early throw or scramble comes home without a whip or overshoot", () => {
  for (const [why, cut] of [["throw", (c) => (c.holding = true)], ["move", (c) => (c.asked = "run")]]) for (const at of [0.3, 0.5, 0.75, 1.1, 1.4]) {
    const { rows } = played(built("iPro", "paBoot"), { secs: at + 1, act: (s, c) => { if (s.t >= at) cut(c); } });
    const n = rows.findIndex((r) => r.why === why);
    assert.ok(n > 0, `${why} at ${at}`);
    const way = Math.sign(rows[n - 1].off), after = rows.slice(n - 1);
    assert.ok(speed(after, (r) => r.off, after[0].off) < 520 * DEG, `${why} at ${at}`);
    assert.ok(after.every((r) => r.off * way > -0.5 * DEG), `${why} at ${at}: no overshoot`);
    assert.ok(!after.find((r) => r.t > at + 0.75).live);
  }
});
