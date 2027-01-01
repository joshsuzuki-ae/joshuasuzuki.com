// The head's path through a play-action fake (qb/fp/js/camera/head-turn-model.js).
import test from "node:test";
import assert from "node:assert/strict";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { DROPS } from "../qb/js/sim/offense.js";
import { command, createSnap, step } from "../qb/js/sim/engine.js";
import { SNAP_OPTIONS } from "../qb/fp/js/options.js";
import * as v from "../qb/fp/js/view.js";
import { createTurn, stepTurn, playOf, TURN_LIMITS } from "../qb/fp/js/camera/head-turn.js";
import { createModel, planTurn, FEEL } from "../qb/fp/js/camera/head-turn-model.js";
import { DOWNFIELD, DEG, wrap } from "../qb/fp/js/camera/track.js";
import { DT, snap, reads, camera, see } from "./qb-camera-plays.js";

const KEYS = { boot: "paBoot", deep: "paShot", long: "paLong", quick: "paQuick" };
const KINDS = Object.keys(KEYS);
const STANCES = ["center", "gun"];
const PHONE = 390 / 844;
const TAU = Math.PI * 2;

// A stand-in snap. `side` is +1 when the back is on his left, `boot` +1
// when he boots left.
function fake(kind, stance, { side = 1, boot = 1, extra = 0, back = true } = {}) {
  const d = DROPS[KEYS[kind]], under = stance === "center";
  const qb = { id: "q", x: 26, y: under ? 39 : 35 };
  const rb = { id: "r", pos: "RB", x: 26 - side * 1.2, y: under ? 33 : 35 };
  rb.home = { x: rb.x, y: rb.y };
  return {
    phase: "live", t: 0, los: 40, dir: 1, qb, qbStart: { x: qb.x, y: qb.y }, dropTarget: { x: 26, y: 32 },
    offense: back ? [qb, rb] : [qb], defense: [], byRole: back ? { rb } : {}, reads: [], ball: { state: "held" },
    dropKey: KEYS[kind], drop: { ...d, fake: d.fake + extra, setTime: d.setTime + extra },
    formDef: { qb: stance }, bootSide: d.boot ? -boot : 0,
  };
}

// Runs the host over a stand-in. Rows hold the drawn yaw, unwrapped.
function run(kind, stance, o = {}) {
  const s = fake(kind, stance, o), h = createTurn(), dt = 1 / (o.hz || 120);
  const look = typeof o.look === "function" ? o.look : () => o.look || 0;
  const view = { mode: "helmet", x: s.qb.x, y: s.qb.y, yaw: DOWNFIELD + look(0) };
  const ctx = { turn: o.level || "full", aspect: o.aspect || 16 / 9, softLook: !!o.soft };
  const rows = [];
  let yaw = look(0), raw = yaw, way = 0, home = 0;
  for (let k = 1; k * dt < 4; k++) {
    s.t = k * dt;
    view.yaw = DOWNFIELD + look(s.t);
    if (o.cut && s.t >= o.cut) { if (o.why === "move") s.qbRunner = true; else s.throwQueue = {}; }
    stepTurn(h, view, s, ctx, dt, false);
    assert.ok(!h.broken);
    const now = look(s.t) + h.off, d = wrap(now - raw);
    raw = now; yaw += d;
    way ||= h.way;
    home ||= h.end;
    rows.push({ t: s.t, yaw, v: d / dt, off: h.off, on: h.on, pitch: h.pitch, roll: h.roll, fov: h.fov });
    if (!h.live) break;
  }
  let top = 0, peak = 0, back = 0, turns = 0, dir = 0;
  for (const r of rows) {
    top = Math.max(top, Math.abs(r.v));
    peak = Math.max(peak, Math.abs(wrap(r.off)));
    if (Math.abs(wrap(r.off)) > 30 * DEG) back = r.t;
    if (Math.abs(r.v) > 5 * DEG) { if (dir && Math.sign(r.v) !== dir) turns++; dir = Math.sign(r.v); }
  }
  return { rows, top, peak, back, turns, way, home, end: s.t, travel: yaw - look(s.t), s, at: (t) => rows[Math.min(rows.length - 1, Math.round(t / dt) - 1)] };
}

test("an under-center boot pivots all the way round", () => {
  for (const boot of [1, -1]) for (const side of [1, -1]) {
    const r = run("boot", "center", { boot, side });
    assert.equal(r.way, -boot, "opens away from the boot side");
    assert.equal(r.home, -boot * TAU);
    assert.ok(Math.abs(r.travel + boot * TAU) < 1e-6, "comes out a full turn round");
    assert.equal(r.turns, 0, "never turns back");
    const away = r.rows.filter((x) => Math.abs(wrap(x.yaw)) > 120 * DEG).length / 120;
    assert.ok(away > 0.3, `back to the defense for ${away} s`);
  }
});

test("every other fake opens toward the back and unwinds", () => {
  for (const stance of STANCES) for (const kind of KINDS) {
    if (stance === "center" && kind === "boot") continue;
    for (const side of [1, -1]) {
      const r = run(kind, stance, { side });
      assert.equal(r.way, side, `${stance} ${kind}`);
      assert.equal(r.home, 0);
      assert.equal(r.turns, 1);
      assert.ok(Math.abs(r.travel) < 1e-6);
      assert.ok(r.rows.every((x) => x.yaw * side > -1e-9), "no overshoot");
    }
  }
  assert.ok(run("deep", "center").peak > 120 * DEG);
  assert.ok(run("long", "center").peak > run("deep", "center").peak);
  assert.ok(run("quick", "center").peak < run("deep", "center").peak);
  assert.ok(run("deep", "gun").peak < run("deep", "center").peak);
  assert.ok(run("deep", "gun", { back: false }).peak < run("deep", "gun").peak);
});

test("turns are smooth, level and back before the first sound throw", () => {
  for (const stance of STANCES) for (const kind of KINDS) for (const extra of [0, 0.25]) for (const level of ["full", "reduced"]) for (const aspect of [16 / 9, PHONE]) {
    const r = run(kind, stance, { extra, level, aspect }), name = `${stance} ${kind} +${extra} ${level} ${aspect.toFixed(2)}`;
    assert.ok(r.peak > 10 * DEG, name);
    assert.ok(r.top < (kind === "boot" ? 400 : 310) * DEG, `${name}: ${(r.top / DEG).toFixed(0)} deg/s`);
    // The earliest sound throw is 0.18 s before setTime and earns credit
    // from 0.4 s before that.
    const first = r.s.drop.setTime - 0.18;
    assert.ok(r.back <= first - 0.38, `${name}: back at ${r.back}`);
    assert.ok(r.end <= first, `${name}: settled at ${r.end}`);
    for (let k = 1; k < r.rows.length; k++) {
      const a = r.rows[k - 1], b = r.rows[k];
      assert.equal(b.roll, 0);
      assert.ok(b.pitch <= 0 && b.pitch > -8 * DEG && b.fov >= 0 && b.fov <= TURN_LIMITS.fov, name);
      assert.ok(Math.abs(b.v - a.v) * 120 < 60, `${name}: jolt at ${b.t}`);
    }
    const last = r.rows[r.rows.length - 2];
    assert.ok(Math.abs(wrap(last.off)) < 0.5 * DEG && Math.abs(last.pitch) < 0.1 * DEG && last.fov < 0.005, `${name} settles`);
  }
});

test("reduced is a gentle turn out and back", () => {
  for (const stance of STANCES) for (const kind of KINDS) {
    const full = run(kind, stance), half = run(kind, stance, { level: "reduced" }), name = `${stance} ${kind}`;
    assert.equal(half.home, 0, name);
    assert.equal(half.turns, 1, name);
    assert.ok(half.peak < 0.6 * full.peak && half.peak < 49 * DEG, name);
    assert.ok(half.top < full.top && half.top < 135 * DEG, name);
    assert.ok(half.rows.every((x) => x.fov === 0), name);
  }
  assert.equal(run("boot", "center", { level: "reduced", boot: 1 }).way, -1);
});

test("an upright phone gets smaller turns out and back", () => {
  for (const kind of ["deep", "long", "quick"]) {
    const wide = run(kind, "center"), tall = run(kind, "center", { aspect: PHONE });
    assert.ok(tall.peak < wide.peak * 0.85 && tall.top < wide.top, kind);
  }
});

test("the game's own turn on a phone is folded into the pivot", () => {
  // The pivot opens left; the game eases the look either way.
  for (const deg of [-50, 50]) {
    const look = (t) => (t < 0.11 ? 0 : deg * DEG * (1 - Math.exp(-7 * (t - 0.11))));
    const r = run("boot", "center", { aspect: PHONE, look, soft: true, boot: -1 });
    assert.equal(r.turns, 0, `${deg}: never turns back`);
    assert.ok(r.top < 370 * DEG, `${deg}: ${(r.top / DEG).toFixed(0)} deg/s`);
    assert.ok(Math.abs(r.travel - TAU) < 1e-6);
  }
});

test("a look held at the snap is taken up and given back", () => {
  for (const stance of STANCES) for (const kind of KINDS) for (const deg of [-74, -40, 40, 74]) {
    const look = deg * DEG, r = run(kind, stance, { look }), name = `${stance} ${kind} ${deg}`;
    assert.ok(Math.abs(r.rows[0].off) < 0.1 * DEG, name);
    assert.ok(Math.abs(wrap(r.travel)) < 1e-6, name);
    assert.ok(r.top < 420 * DEG, `${name}: ${(r.top / DEG).toFixed(0)} deg/s`);
    assert.ok(r.turns <= (r.home ? 0 : 1), name);
    assert.ok(r.back <= r.s.drop.setTime - 0.18 - 0.25, `${name}: back at ${r.back}`);
  }
  // The mesh is still behind him.
  const r = run("deep", "center", { look: -30 * DEG });
  assert.ok(Math.max(...r.rows.map((x) => x.yaw)) > 100 * DEG);
});

test("the player can look around mid-turn", () => {
  for (const kind of ["boot", "deep"]) {
    const still = run(kind, "center");
    const moved = run(kind, "center", { look: (t) => 20 * DEG * Math.min(1, Math.max(0, (t - 0.4) / 0.3)) });
    const mid = still.rows.reduce((a, b) => (b.on > a.on ? b : a)).t;
    const share = (moved.at(mid).yaw - still.at(mid).yaw) / (20 * DEG * Math.min(1, (mid - 0.4) / 0.3));
    assert.ok(Math.abs(share - FEEL.look) < 0.05, `${kind}: ${share}`);
    assert.ok(Math.abs(wrap(moved.travel)) < 1e-6);
  }
  // The game's own turn on a phone is taken up along the way, with no
  // second swing.
  for (const deg of [-40, 40]) {
    const look = (t) => (t < 0.11 ? 0 : deg * DEG * (1 - Math.exp(-7 * (t - 0.11))));
    const b = run("deep", "center", { aspect: PHONE, look, soft: true });
    assert.equal(b.turns, 1, `${deg}`);
    assert.ok(b.top < 260 * DEG, `${deg}: ${(b.top / DEG).toFixed(0)} deg/s`);
    assert.ok(Math.abs(wrap(b.travel)) < 1e-6);
  }
});

test("an early throw or scramble comes home promptly without overshoot", () => {
  for (const kind of KINDS) for (const why of ["throw", "move"]) for (let cut = 0.15; cut < 1.7; cut += 0.1) {
    const r = run(kind, "center", { cut, why }), name = `${kind} ${why} at ${cut.toFixed(2)}`;
    const after = r.rows.filter((x) => x.t >= cut);
    if (!after.length) continue;
    const end = after[after.length - 1].yaw, left = end - after[0].yaw;
    assert.ok(r.end - cut < 0.8, name);
    assert.ok(Math.abs(left) < 205 * DEG, `${name}: ${(left / DEG).toFixed(0)} to go`);
    for (const x of after) {
      assert.ok(Math.abs(x.v) < 620 * DEG, `${name}: ${(x.v / DEG).toFixed(0)} deg/s`);
      if (Math.abs(left) > DEG) assert.ok((x.yaw - end) * Math.sign(left) < 0.5 * DEG, `${name} overshoots`);
    }
  }
});

test("an early throw after looking aside at the snap takes the nearer way home", () => {
  for (const deg of [-74, -30, 30, 74]) for (let cut = 0.3; cut < 1.3; cut += 0.05) {
    const r = run("boot", "center", { look: deg * DEG, cut });
    const after = r.rows.filter((x) => x.t >= cut);
    assert.ok(after.every((x) => Math.abs(x.v) < 620 * DEG), `${deg} at ${cut.toFixed(2)}: ${(r.top / DEG).toFixed(0)} deg/s`);
  }
});

test("the path does not depend on the frame rate", () => {
  for (const kind of ["boot", "deep"]) {
    const a = run(kind, "center", { hz: 30 }), b = run(kind, "center", { hz: 120 });
    for (const t of [0.3, 0.7, 1.1]) assert.ok(Math.abs(a.at(t).yaw - b.at(t).yaw) < 1e-6);
  }
  assert.equal(createModel().begin({ stance: "center", kind: "none", gain: 1 }), false);
  assert.equal(planTurn({ stance: "center", kind: "boot", gain: 0 }), null);
  const s = fake("deep", "gun");
  s.formDef.qb = "pistol";
  assert.ok(planTurn(playOf(s, { yaw: DOWNFIELD }, {}, "full")).A.far > 100 * DEG, "the pistol turns as under center");
});

// Through the game's own camera on real snaps.
function watch(s, until) {
  const on = camera("helmet", { turn: "full" }), off = camera("helmet", { turn: "off" });
  const play = playOf(s, on.view, on.ctx, "full");
  const frames = [];
  for (let i = 0; s.t < until && s.phase === "live"; i++) {
    step(s);
    for (const c of [on, off]) { v.updateView(c.view, s, see(c.ctx, s), DT); v.cameraOf(c.view, i * DT, c.cam, c.ctx.aspect); }
    assert.equal(on.view.yaw, off.view.yaw);
    const told = v.headTurn(on.view);
    frames.push({ t: s.t, off: Math.abs(v.angleDiff(off.cam.yaw, on.cam.yaw)), way: told ? told.way : 0 });
  }
  return { play, frames, peak: Math.max(...frames.map((f) => f.off)), way: frames.find((f) => f.way)?.way };
}

test("real snaps: receivers are in view before their moment", () => {
  for (const [date, book, kind] of [["2027-01-02", "shanahan", "boot"], ["2027-01-11", "johnson", "boot"], ["2026-12-30", "shanahan", "deep"], ["2026-12-30", "johnson", "long"], ["2027-02-06", "shanahan", "quick"]]) {
    const s = snap(date, book);
    // An answer key drawn on an earlier clock may come before the first
    // moment this drop's own key can name.
    const first = Math.max(Math.min(...reads.get(s).map((r) => r.idealT)), s.physics === 2 ? s.beats[0] - 0.2 : 0);
    const w = watch(s, first);
    assert.equal(w.play.kind, kind);
    assert.equal(w.way, kind === "boot" ? -w.play.boot : w.play.side);
    assert.ok(w.peak > (kind === "quick" ? 40 : 120) * DEG);
    assert.ok(w.frames.filter((f) => f.t > first - 0.3).every((f) => f.off < 30 * DEG), `${date} ${book}`);
  }
});

test("real snaps from the gun", () => {
  for (const [concept, kind] of [["paBoot", "boot"], ["paShot", "deep"], ["longDig", "long"], ["drift", "quick"]]) {
    const s = createSnap({ seed: 7, knobs: KNOBS, auto: false, ballX: 26.67, dir: 1, formation: "gunTrips", concept, coverage: "cover3", los: 40, down: 1, togo: 10, ...SNAP_OPTIONS, playerEyes: true });
    command(s, { type: "set" });
    for (let i = 0; i < 900 && s.phase === "presnap"; i++) { command(s, { type: "hut" }); step(s); }
    const w = watch(s, 1.8);
    assert.equal(w.play.kind, kind);
    assert.equal(w.play.stance, "gun");
    assert.equal(w.way, w.play.side);
    assert.ok(w.peak > 25 * DEG && w.peak < 46 * DEG);
    assert.ok(w.frames[w.frames.length - 1].off < 1e-6);
  }
});
