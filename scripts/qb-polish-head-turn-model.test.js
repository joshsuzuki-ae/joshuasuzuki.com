// The head's path through a play-action fake (qb/fp/js/camera/head-turn-model.js).
import test from "node:test";
import assert from "node:assert/strict";
import { command, createSnap, step } from "../qb/js/sim/engine.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { SNAP_OPTIONS } from "../qb/fp/js/options.js";
import * as v from "../qb/fp/js/view.js";
import { createTurn, stepTurn, playOf, TURN_LIMITS } from "../qb/fp/js/camera/head-turn.js";
import { createModel, planTurn, styleFor } from "../qb/fp/js/camera/head-turn-model.js";
import { DT, snap, camera, see } from "./qb-camera-plays.js";

const D = Math.PI / 180, UP = Math.PI / 2;
// drop, fake, set, and seconds after the fake to the first credited and
// the first recommended throw.
const KINDS = { boot: ["paBoot", 0.75, 2, 0.67, 1.07], deep: ["paShot", 0.75, 2.4, 1.07, 1.47], long: ["paLong", 1, 2.4, 0.82, 1.22], quick: ["paQuick", 0.45, 1.35, 0.32, 0.72] };
const ALL = ["center", "gun"].flatMap((stance) => Object.keys(KINDS).map((kind) => [stance, kind]));
const off = (a) => Math.abs(((((a % 360) + 540) % 360)) - 180);

function fake(stance, kind, { extra = 0, boot = 1, read = -10 } = {}) {
  const [key, f, set] = KINDS[kind];
  const qb = { id: "q", x: 20, y: stance === "center" ? 39 : 35, vx: 0, vy: 0 };
  const rb = { id: "r", pos: "RB", x: stance === "center" ? 20 : 18.6, y: stance === "center" ? 33 : 35 };
  rb.home = { x: rb.x, y: rb.y };
  rb.route = { pts: [{ x: rb.x - 3, y: 45 }] };
  const wr = { id: "w", x: 20 + read, y: 40, route: { pts: [{ x: 20 + read, y: 60 }] } };
  return { phase: "live", t: 0, los: 40, dir: 1, qb, qbStart: { ...qb }, dropTarget: { x: 20, y: 32 }, formDef: { qb: stance }, dropKey: key, drop: { fake: f + extra, setTime: set + extra, boot: kind === "boot" }, bootSide: kind === "boot" ? boot : 0, ball: { state: "held" }, offense: [qb, rb, wr], defense: [], byRole: { rb }, byId: { q: qb, r: rb, w: wr }, reads: [{ id: "w" }], events: [] };
}

// Runs one turn through the host. Angles in degrees.
function run(stance, kind, { look = () => 0, level = "full", aspect = 16 / 9, soft = false, eased, cut = 0, dt = DT, ...more } = {}) {
  const s = fake(stance, kind, more), h = createTurn();
  const view = { mode: "helmet", x: 20, y: 38, z: 1.8, yaw: UP, pitch: 0, roll: 0, fov: 66 };
  const ctx = { turn: level, aspect, softLook: soft };
  if (eased !== undefined) ctx.eased = eased;
  const r = { s, frames: [], way: 0, far: 0, travel: 0, top: 0, back: 0, settled: 0, end: 0, pitch: 0, roll: 0, fov: 0, turns: 0 };
  let was = look(0), dir = 0;
  for (let k = 1; k * dt < 5; k++) {
    s.t = k * dt;
    const l = look(s.t);
    view.yaw = UP + l * D;
    if (cut && s.t >= cut) ctx.holding = true;
    stepTurn(h, view, s, ctx, dt, false);
    assert.ok(!h.broken);
    let y = l + h.off / D;
    y += 360 * Math.round((was - y) / 360);
    const sp = (y - was) / dt, o = h.off / D;
    r.travel += Math.abs(y - was);
    r.top = Math.max(r.top, Math.abs(sp));
    if (Math.abs(sp) > 20) { if (dir && Math.sign(sp) !== dir) r.turns++; dir = Math.sign(sp); }
    if (!r.way && Math.abs(o) > 3) r.way = Math.sign(o);
    r.far = Math.max(r.far, off(o));
    if (off(o) > 30) r.back = s.t;
    if (off(o) > 2) r.settled = s.t;
    r.pitch = Math.min(r.pitch, h.pitch / D);
    r.roll = Math.max(r.roll, Math.abs(h.roll) / D);
    r.fov = Math.max(r.fov, h.fov);
    r.frames.push({ t: s.t, y, o, l });
    was = y;
    if (!h.live) { r.end = s.t; break; }
  }
  assert.ok(r.end > 0, "the turn ends");
  return r;
}
const at = (r, t) => r.frames[Math.min(r.frames.length - 1, Math.round(t / DT) - 1)];
const ramp = (a, b, t) => { const u = Math.min(1, Math.max(0, (t - a) / (b - a))); return u * u * (3 - 2 * u); };

test("a boot under center opens toward the fake and spins all the way round", () => {
  for (const boot of [1, -1]) {
    const r = run("center", "boot", { boot });
    // bootSide +1 is to the right, so the fake is to the left.
    assert.equal(r.way, boot);
    assert.ok(Math.abs(r.travel - 360) < 1, `travelled ${r.travel}`);
    assert.equal(r.turns, 0);
    assert.ok(Math.abs(at(r, 0.7).y) > 150);
  }
});

test("every other fake turns partway and unwinds", () => {
  for (const [stance, kind] of ALL) {
    if (stance === "center" && kind === "boot") continue;
    const r = run(stance, kind);
    assert.equal(r.turns, 1, `${stance} ${kind}`);
    assert.ok(r.far > 10 && r.far <= (stance === "gun" ? 45 : 150), `${stance} ${kind} ${r.far}`);
  }
});

test("quick fakes open toward the first read, others toward the back", () => {
  assert.equal(run("center", "quick", { read: -10 }).way, 1);
  assert.equal(run("center", "quick", { read: 10 }).way, -1);
  assert.equal(run("center", "deep", { read: 10 }).way, 1);
  assert.equal(run("gun", "deep").way, 1);
});

test("speeds, pitch and roll stay comfortable and the field is back in time", () => {
  for (const [stance, kind] of ALL) for (const extra of [0, 0.25]) {
    const r = run(stance, kind, { extra }), f = r.s.drop.fake, [, , , credit, answer] = KINDS[kind];
    const name = `${stance} ${kind} +${extra}`;
    assert.ok(r.top <= (stance === "center" && kind === "boot" ? 400 : 280), `${name} ${r.top}`);
    assert.ok(r.back - f <= credit, `${name} back ${r.back - f}`);
    assert.ok(r.settled - f <= answer, `${name} settled ${r.settled - f}`);
    assert.ok(r.pitch >= -7 && r.roll <= 1.5 && r.fov <= TURN_LIMITS.fov, name);
  }
  const a = run("center", "deep"), b = run("center", "deep", { extra: 0.25 });
  assert.ok(b.back - a.back > 0.2 && b.back - a.back < 0.35);
});

test("reduced glances and never halves a spin", () => {
  for (const [stance, kind] of ALL) {
    const full = run(stance, kind), r = run(stance, kind, { level: "reduced" });
    assert.ok(r.far <= 46 && r.far < 0.8 * full.far && r.top <= 130, `${stance} ${kind} ${r.far} ${r.top}`);
    assert.equal(r.turns, 1);
    assert.equal(r.roll, 0);
    assert.equal(r.fov, 0);
  }
});

test("looking off to one side at the snap reshapes the path", () => {
  for (const l of [-70, -45, 45, 70]) {
    const look = () => l;
    const b = run("center", "boot", { look });
    assert.ok(Math.abs(b.travel - 360) < 1 && b.turns === 0 && b.top < 420, `boot ${l} ${b.top}`);
    assert.ok(b.frames.some((f) => off(f.y) > 160), "his back still faces the defense");
    const d = run("center", "deep", { look });
    assert.equal(d.way, Math.sign(l));
    assert.ok(d.far > 60 && d.top < 280 && d.frames.every((f) => Math.abs(f.y) < 175));
    const g = run("gun", "deep", { look });
    assert.ok(Math.abs(g.far - run("gun", "deep").far) < 1);
  }
});

test("the player can look around during the turn; the game's own swing is held back", () => {
  const moved = (by) => (t) => by * ramp(0.3, 0.6, t);
  const still = run("center", "deep");
  const hand = at(run("center", "deep", { look: moved(-20) }), 0.8).y - at(still, 0.8).y;
  assert.ok(hand < -8 && hand > -14, `hand ${hand}`);
  const keys = at(run("center", "deep", { look: moved(-20), soft: true, eased: false }), 0.8).y - at(still, 0.8).y;
  assert.ok(Math.abs(keys - hand) < 0.01);
  const b0 = at(run("center", "boot"), 0.5).y;
  const mine = at(run("center", "boot", { look: moved(-20) }), 0.5).y - b0;
  const game = at(run("center", "boot", { look: moved(-20), soft: true, eased: true }), 0.5).y - b0;
  assert.ok(Math.abs(game) < Math.abs(mine), `${game} ${mine}`);
  for (const [stance, kind] of ALL) for (const by of [-40, 40]) for (const soft of [false, true]) {
    const r = run(stance, kind, { look: moved(by), soft });
    assert.ok(r.top < (stance === "center" && kind === "boot" ? 460 : 380), `${stance} ${kind} ${by} ${soft} ${r.top}`);
    assert.ok(r.turns <= (stance === "center" && kind === "boot" ? 0 : 1), `${stance} ${kind} ${by} ${soft} turns ${r.turns}`);
    assert.ok(off(r.frames.at(-2).o) < 3);
  }
});

test("an upright phone turns less far, and the spin takes longer", () => {
  const aspect = 390 / 844;
  const wide = run("center", "deep"), tall = run("center", "deep", { aspect });
  assert.ok(tall.far < 0.8 * wide.far && tall.top < 0.85 * wide.top);
  const b = run("center", "boot"), c = run("center", "boot", { aspect });
  assert.ok(Math.abs(c.travel - 360) < 1 && c.end > b.end && c.roll === 0 && c.fov === 0);
  const swung = run("center", "boot", { aspect, soft: true, look: (t) => -50 * ramp(0.1, 0.5, t) });
  assert.ok(Math.abs(swung.travel - 310) < 2 && swung.top <= b.top + 5 && swung.turns === 0);
});

test("cut short, the head comes home briskly and the nearer way", () => {
  for (const cut of [0.25, 0.4, 0.6, 0.8, 1.1, 1.5]) {
    const r = run("center", "boot", { cut });
    assert.ok(r.end - cut <= 0.62, `${cut}: ${r.end - cut}`);
    assert.ok(r.top < 680, `${cut}: ${r.top}`);
    assert.ok(r.travel < 365);
    if (cut === 0.25) assert.ok(r.travel < 150);
    if (cut === 0.8) assert.equal(r.turns, 0);
  }
  const m = createModel();
  m.begin(playOf(fake("center", "boot"), { yaw: UP }, {}, "full"));
  for (const why of ["throw", "move", "choose", "down", "off", "other"]) {
    const T = m.hurry(why, 2.5, 0);
    assert.ok(T > 0.2 && T < 0.8);
    assert.ok(m.hurry(why, 0.2, 0) < T);
  }
  assert.ok(m.hurry("throw", 2.5, 0) < m.hurry("move", 2.5, 0));
});

test("frame rate makes no difference", () => {
  const a = run("center", "boot"), b = run("center", "boot", { dt: 1 / 30 });
  assert.ok(Math.abs(a.frames[35].y - b.frames[17].y) < 0.5);
  assert.ok(Math.abs(a.end - b.end) < 0.05);
});

test("the other styles and odd plays", () => {
  const p = playOf(fake("center", "boot"), { yaw: UP }, {}, "full");
  assert.equal(styleFor(p), "realistic");
  assert.equal(styleFor({ ...p, kind: "deep" }), "partial");
  assert.equal(styleFor({ ...p, level: "reduced", gain: 0.5 }, "realistic"), "gentle");
  assert.ok(!planTurn(p, "partial").spin);
  assert.ok(planTurn({ ...p, stance: "gun", s: { formDef: { qb: "pistol" } } }).spin);
  for (const fakeFor of [0.2, 0.5, 1.5, 3]) for (const kind of Object.keys(KINDS)) {
    const P = planTurn({ ...p, kind, fake: fakeFor, setTime: fakeFor + 0.8, side: 0, boot: 0, read: NaN, look: NaN });
    assert.ok(P.end > P.leave && Number.isFinite(P.top) && P.top < 600, `${kind} ${fakeFor} ${P.top}`);
  }
  assert.equal(createModel().begin({ ...p, kind: "none" }), false);
});

test("in play, under center and in the gun", () => {
  const gun = createSnap({ seed: 7, knobs: KNOBS, auto: false, ballX: 26.67, dir: 1, formation: "gunTrey", concept: "paShot", kill: "stick", coverage: "cover3", los: 40, down: 1, togo: 10, ...SNAP_OPTIONS, playerEyes: true });
  command(gun, { type: "set" });
  for (let i = 0; i < 900 && gun.phase === "presnap"; i++) { command(gun, { type: "hut" }); step(gun); }
  for (const [s, lo, hi] of [[snap("2027-01-02", "shanahan"), 170, 181], [snap("2026-12-30", "shanahan"), 90, 150], [gun, 20, 45]]) {
    const c = camera("helmet", { turn: "full" });
    let most = 0;
    for (let i = 0; i < 180; i++) {
      step(s);
      v.updateView(c.view, s, see(c.ctx, s), DT);
      const t = v.headTurn(c.view);
      if (t) most = Math.max(most, Math.abs(t.yaw) / D);
    }
    assert.ok(most >= lo && most <= hi, `${s.dropKey} ${most}`);
    assert.equal(v.headTurn(c.view), undefined);
  }
});
