// The helmet replay camera (qb/fp/js/camera/replay-helmet.js, helmet-sight.js).
import test from "node:test";
import assert from "node:assert/strict";
import * as T from "../qb/fp/js/camera/replay-tape.js";
import { bakeHelmet, restoreShifts, HELMET_CAM } from "../qb/fp/js/camera/replay-helmet.js";
import { SIGHT } from "../qb/fp/js/camera/helmet-sight.js";
import { plays, SHAPES, KEYS, DT, inside } from "./qb-camera-plays.js";

const PLAYS = plays();
const WIDE = SHAPES[0];
const TALL = SHAPES[2];
const PANEL = { ...WIDE, side: 0.31 };
const CALM = { ...WIDE, calm: true };
const goOf = (p) => (p.thrown ? p.release : p.handed ? p.handoff : Infinity);
const watched = PLAYS.filter(({ play }) => goOf(play) < Infinity && !play.away && play.subject !== play.qb);
const thrown = watched.filter(({ play }) => play.thrown && play.flight > 8);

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
    for (let i = Math.ceil((play.release + 0.3) * 60); i <= play.last; i++) {
      const off = shiftsAt(cam, play, i);
      assert.deepEqual(off[play.subject], [0, 0]);
      off.forEach(([x, y], j) => {
        assert.ok(Math.hypot(x, y) <= SIGHT.most + 0.05);
        if (was) assert.ok(Math.hypot(x - was[j][0], y - was[j][1]) / DT < SIGHT.pace * 1.6, `${play.all[j].id} slides`);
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
