// The helmet replay camera (qb/fp/js/camera/replay-helmet.js, helmet-sight.js, helmet-berth.js).
import test from "node:test";
import assert from "node:assert/strict";
import { command, step } from "../qb/js/sim/engine.js";
import { SOLID } from "../qb/js/sim/solid.js";
import * as T from "../qb/fp/js/camera/replay-tape.js";
import { bakeHelmet, restoreShifts, HELMET_CAM } from "../qb/fp/js/camera/replay-helmet.js";
import { SIGHT } from "../qb/fp/js/camera/helmet-sight.js";
import { BERTH } from "../qb/fp/js/camera/helmet-berth.js";
import { plays, snap, record, SHAPES, KEYS, DT, inside } from "./qb-camera-plays.js";
import { PINS, pinned } from "./qb-camera-pins.js";

const PLAYS = plays();
const WIDE = SHAPES[0];
const TALL = SHAPES[2];
const PANEL = { ...WIDE, side: 0.31 };
const CALM = { ...WIDE, calm: true };
const goOf = (p) => (p.thrown ? p.release : p.handed ? p.handoff : Infinity);
const watched = PLAYS.filter(({ play }) => goOf(play) < Infinity && !play.away && play.subject !== play.qb);
const thrown = watched.filter(({ play }) => play.thrown && play.flight > 8);

// A play kept in his hands, with one move made at `at` seconds. It is
// played with the pocket movement these crossings were found under, so
// tuning the free scramble doesn't move them.
function kept(date, book, at, move) {
  const s = snap(date, book);
  s.setup = { ...s.setup, freeScramble: false };
  command(s, { type: "set" });
  for (let i = 0; i < 900 && s.phase === "presnap"; i++) {
    command(s, { type: "hut" });
    step(s);
  }
  const frames = [];
  let done = false;
  for (let i = 0; i < 1500 && s.phase !== "dead"; i++) {
    if (!done && s.phase === "live" && s.t > at) {
      done = true;
      command(s, { ...move, decidedAt: s.t });
    }
    step(s);
    record(s, frames);
  }
  assert.equal(s.phase, "dead");
  return { s, frames, play: T.readPlay(s, frames) };
}

// Runs `fn` on snaps without solid bodies, where a man can still run
// through the quarterback.
function unsolid(fn) {
  const was = SOLID.on;
  SOLID.on = false;
  try { return fn(); } finally { SOLID.on = was; }
}

// Plays on which a man runs straight through the lens.
const crossing = ([date, book, at, who], move) => ({ ...kept(date, book, at, move), who });
const CROSSING = unsolid(() => [
  { ...pinned(PINS.crossThrown.slice(0, -1)), who: PINS.crossThrown.at(-1) },
  crossing(PINS.crossEscape, { type: "escape", dir: 1 }),
  crossing(PINS.crossStep, { type: "move", x: 0.3, y: 1, manual: true }),
]);

// How far each man is drawn off his true place at frame i.
function shiftsAt(cam, play, i) {
  const byId = {};
  play.all.forEach((p, j) => (byId[p.id] = { x: play.px(j, i), y: play.py(j, i) }));
  const moved = cam.shift(i * DT, { byId });
  const out = play.all.map((p, j) => [byId[p.id].x - play.px(j, i), byId[p.id].y - play.py(j, i)]);
  restoreShifts(moved);
  return out;
}

// Whether a man stands between the camera and the subject's chest.
function blocked(play, c, i, off) {
  const dx = play.px(play.subject, i) - c.x;
  const dy = play.py(play.subject, i) - c.y;
  const d = Math.hypot(dx, dy);
  for (let j = 0; j < play.n; j++) {
    if (j === play.qb || j === play.subject) continue;
    const ox = play.px(j, i) + (off ? off[j][0] : 0) - c.x;
    const oy = play.py(j, i) + (off ? off[j][1] : 0) - c.y;
    const along = (ox * dx + oy * dy) / d;
    if (along < 0.3 || along > d - 1.5) continue;
    if (Math.abs(ox * dy - oy * dx) / d < 0.45 && c.z + ((1.4 - c.z) * along) / d < 2.15) return true;
  }
  return false;
}

test("after the throw the helmet stays near his eyes with an eye-like lens", () => {
  for (const { play } of watched) {
    for (const shape of [WIDE, CALM]) {
      const cam = bakeHelmet(play, shape);
      let was = null;
      for (let i = Math.ceil(goOf(play) * 60); i <= play.last; i++) {
        const c = cam.at(i * DT);
        assert.ok(c.z - HELMET_CAM.eye <= (shape.calm ? 0.61 : 1.01), `${play.kind}: rises ${c.z - HELMET_CAM.eye}`);
        if (i * DT < play.len - HELMET_CAM.settle) assert.ok(Math.hypot(c.x - play.px(play.qb, i), c.y - play.py(play.qb, i)) <= 1.25, `${play.kind}: stays where he stood`);
        assert.ok(c.fov >= (shape.calm ? 53.9 : 45.9), `${play.kind}: lens ${c.fov}`);
        if (was) assert.ok(Math.abs(c.z - was.z) / DT < 2.5, `${play.kind}: rises unhurried`);
        was = c;
      }
    }
  }
});

test("around the throw he takes one settled look toward where he throws", () => {
  assert.ok(thrown.length >= 3);
  for (const { play } of thrown) {
    for (const [shape, most] of [[WIDE, 3], [TALL, 9]]) {
      const cam = bakeHelmet(play, shape);
      const from = Math.max(0, play.release - 0.8);
      let left = 0;
      let right = 0;
      let was = cam.at(from).yaw;
      for (let t = from; t <= play.arrive; t += 1 / 30) {
        const yaw = cam.at(t).yaw;
        const d = T.wrap(yaw - was);
        if (d > 0) left += d;
        else right -= d;
        was = yaw;
      }
      assert.ok(Math.min(left, right) / T.DEG < most, `${play.kind}: swings back ${Math.min(left, right) / T.DEG}°`);
      const c = cam.at(play.release);
      const man = play.at(play.target >= 0 ? play.target : play.subject, play.release);
      assert.ok(inside(c, shape, man.x, man.y, 1) && inside(c, shape, play.land.x, play.land.y, 1), "receiver and landing in view at the release");
    }
  }
});

test("every move comes to rest as the tape ends", () => {
  for (const { play } of PLAYS) {
    for (const shape of [WIDE, TALL, PANEL, CALM]) {
      const cam = bakeHelmet(play, shape);
      const a = cam.at(play.len - DT);
      const b = cam.at(play.len);
      for (const k of KEYS) assert.ok(Math.abs(b[k] - a[k]) < (k === "fov" ? 0.01 : 0.001), `${play.kind}: ${k} still moves ${b[k] - a[k]}`);
    }
  }
});

test("men in the line of sight are eased aside slowly and the carrier is left alone", () => {
  let raw = 0;
  let seen = 0;
  for (const { play } of thrown) {
    const cam = bakeHelmet(play, WIDE);
    const panel = bakeHelmet(play, PANEL);
    let was = null;
    for (let i = 0; i <= play.last; i++) {
      const off = shiftsAt(cam, play, i);
      const after = i >= Math.ceil((play.release + 0.3) * 60);
      if (after) assert.deepEqual(off[play.subject], [0, 0]);
      const pace = after ? SIGHT.pace * 1.6 : BERTH.pace * 1.2;
      off.forEach(([x, y], j) => {
        assert.ok(Math.hypot(x, y) <= SIGHT.most + 0.05);
        if (was) assert.ok(Math.hypot(x - was[j][0], y - was[j][1]) / DT < pace, `${play.all[j].id} slides at ${(i * DT).toFixed(2)} s`);
      });
      was = off;
      if (i % 10 === 0) assert.deepEqual(shiftsAt(panel, play, i), off, "opening a panel moves no one");
      if (i * DT >= play.arrive) {
        const c = cam.at(i * DT);
        if (blocked(play, c, i, null)) raw++;
        if (blocked(play, c, i, off)) seen++;
      }
    }
  }
  assert.ok(raw > 0 && seen < raw * 0.7, `blocked ${seen} of ${raw}`);
});

test("no man eased off the lens jumps anywhere on the tape, hidden or shown", () => {
  let edges = 0;
  for (const { play } of [...PLAYS, ...CROSSING]) {
    const cam = bakeHelmet(play, WIDE);
    let was = shiftsAt(cam, play, 0);
    let hid = cam.hide(0, new Set());
    for (let i = 1; i <= play.last; i++) {
      const off = shiftsAt(cam, play, i);
      const now = cam.hide(i * DT, new Set());
      off.forEach(([x, y], j) => {
        const id = play.all[j].id;
        const v = Math.hypot(x - was[j][0], y - was[j][1]) / DT;
        assert.ok(v < BERTH.pace * 1.2, `${play.kind}: ${id}'s shift changes at ${v.toFixed(1)} yd/s`);
        if (now.has(id) !== hid.has(id) && Math.hypot(x, y) > 0.1) edges++;
      });
      was = off;
      hid = now;
    }
  }
  assert.ok(edges > 0, "some man is hidden or shown while eased aside");
});

test("a man running through the lens curves around one side of it", () => {
  for (const { play, who } of CROSSING) {
    const cam = bakeHelmet(play, WIDE);
    const j = play.of(who);
    const rel = (i) => {
      const c = cam.at(i * DT);
      return [play.px(j, i) - c.x, play.py(j, i) - c.y];
    };
    let k = 0;
    for (let i = 1; i <= play.last; i++) if (Math.hypot(...rel(i)) < Math.hypot(...rel(k))) k = i;
    assert.ok(Math.hypot(...rel(k)) < 0.4, `${who} runs through the lens`);
    const [x0, y0] = rel(k - 12);
    const [x1, y1] = rel(k + 12);
    const way = Math.hypot(x1 - x0, y1 - y0);
    const wx = (x1 - x0) / way;
    const wy = (y1 - y0) / way;
    const [px, py] = shiftsAt(cam, play, k)[j];
    const push = Math.hypot(px, py);
    assert.ok(push > 0.5 && push < 1.4, `${who} is eased ${push.toFixed(2)} yd`);
    for (let i = k - 24; i <= k + 24; i++) {
      const [x, y] = shiftsAt(cam, play, i)[j];
      const [ox, oy] = rel(i);
      assert.ok(Math.hypot(ox + x, oy + y) > HELMET_CAM.berth * 0.95, `${who} stays off the lens`);
      assert.ok(Math.abs(x * wx + y * wy) < 0.3, `${who} is neither held back nor hurried`);
      assert.ok((x * px + y * py) / push > -0.01, `${who} keeps to one side`);
    }
  }
});

test("the same moment gives the same picture however it is reached", () => {
  const { play } = thrown[0];
  const a = bakeHelmet(play, WIDE);
  const b = bakeHelmet(play, WIDE);
  const i = Math.min(play.last, Math.round((play.arrive + 0.5) * 60));
  const first = shiftsAt(a, play, i);
  for (let k = 0; k < i; k += 7) b.at(k * DT);
  assert.deepEqual(shiftsAt(b, play, i), first);
  assert.deepEqual(b.at(i * DT), a.at(i * DT));
});
