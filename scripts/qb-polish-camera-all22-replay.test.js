// The All-22 replay camera's steady line and its stop (qb/fp/js/camera/replay-film.js, film-settle.js).
import test from "node:test";
import assert from "node:assert/strict";
import * as T from "../qb/fp/js/camera/replay-tape.js";
import { bakeFilm, FILM_CAM } from "../qb/fp/js/camera/replay-film.js";
import { steady, settle, sampleTo } from "../qb/fp/js/camera/film-settle.js";
import { plays, SHAPES, KEYS, DT, inside } from "./qb-camera-plays.js";

const PLAYS = plays();
const WIDE = SHAPES[0];
const ALL = [...SHAPES, { ...WIDE, side: 0.31 }];
const speed = (cam, t) => {
  const a = cam.at(t - DT);
  const b = cam.at(t);
  return Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) / DT;
};

// Yards travelled back against the main way across.
function backtrack(xs) {
  let l = 0;
  let r = 0;
  for (let i = 1; i < xs.length; i++) {
    const d = xs[i] - xs[i - 1];
    if (d > 0) r += d;
    else l -= d;
  }
  return Math.min(l, r);
}

// The same play with the carrier cutting `cut` yards one way after the
// catch and coming back `on` yards past where he caught it.
function cutback({ s, frames, play }, cut, on) {
  const i0 = Math.round(play.arrive / DT);
  const x0 = play.px(play.subject, i0);
  const at = (i) => {
    const u = T.clamp((i - i0) / (play.last - i0), 0, 1);
    return x0 - cut * Math.sin(Math.PI * Math.min(1, u / 0.6)) + on * T.smooth(u);
  };
  const bent = frames.map((f, i) => {
    const g = Float32Array.from(f);
    if (i < i0) return g;
    for (const j of new Set([play.subject, play.other, play.tackler])) {
      if (j < 0) continue;
      g[j * 7] += at(i) - f[play.subject * 7];
      g[j * 7 + 3] = (at(i + 1) - at(i - 1)) / (2 * DT);
    }
    return g;
  });
  return T.readPlay(s, bent);
}

test("the camera comes to rest as the tape ends", () => {
  for (const { play } of PLAYS) {
    for (const shape of ALL) {
      const cam = bakeFilm(play, shape);
      let top = 0;
      for (let t = DT; t <= play.len; t += 3 * DT) top = Math.max(top, speed(cam, t));
      const end = speed(cam, play.len);
      assert.ok(end < 0.4 && end <= top * 0.05 + 0.05, `${play.kind} ${shape.aspect}: ${end} yd/s at the end, ${top} at most`);
      assert.ok(Math.abs(cam.at(play.len).fov - cam.at(play.len - DT).fov) < 0.01);
      // It slows into the stop.
      assert.ok(end <= speed(cam, play.len - 0.5) + 0.05);
    }
  }
});

test("settling a path keeps its end and leaves its start alone", () => {
  const a = Float64Array.from({ length: 120 }, (_, i) => i * 0.3);
  const [b] = settle([a], 15, 4, 10);
  assert.equal(b[119], a[119]);
  assert.equal(b[50], a[50]);
  assert.ok(Math.abs(sampleTo(b, 119) - sampleTo(b, 118.75)) < 0.01);
  for (let i = 1; i < 120; i++) assert.ok(b[i] >= a[i] - 1e-9 && b[i] >= b[i - 1] - 1e-9 && b[i] <= a[119] + 1e-9);
  // A fast finish gains no more than allowed.
  const [c] = settle([a], 15, 4, 1);
  for (let i = 0; i < 120; i++) assert.ok(c[i] - a[i] < 1.3);
  assert.ok(c[119] < a[119] && a[119] - c[119] < 4.5);
  const still = new Float64Array(60).fill(3);
  assert.deepEqual(settle([still], 15)[0], still);
  assert.equal(settle([Float64Array.of(0, 1, 2)], 15)[0][2], 2);
});

test("a cutback after the catch leaves the camera on one line", () => {
  const P = PLAYS.find(({ play }) => play.caught && play.len - play.arrive > 2);
  assert.ok(P, "a play with a run after the catch");
  const play = cutback(P, 3.5, 6);
  const i0 = Math.round(play.arrive / DT);
  const run = [];
  for (let i = i0; i <= play.last; i += 3) run.push(i);
  assert.ok(backtrack(run.map((i) => play.px(play.subject, i))) > 2);
  for (const shape of [WIDE, SHAPES[1], SHAPES[3]]) {
    const cam = bakeFilm(play, shape);
    const back = backtrack(run.map((i) => cam.at(i * DT).x));
    assert.ok(back < 0.4, `${shape.aspect}: doubles back ${back} yd`);
    for (const i of run) assert.ok(inside(cam.at(i * DT), shape, play.px(play.subject, i), play.py(play.subject, i), 1));
  }
  // An upright screen still holds him.
  const cam = bakeFilm(play, SHAPES[2]);
  for (const i of run) assert.ok(inside(cam.at(i * DT), SHAPES[2], play.px(play.subject, i), play.py(play.subject, i), 1));
});

test("steadying removes a small reversal, follows a wide one part way and keeps the end", () => {
  const path = (amp) => Float64Array.from({ length: 90 }, (_, i) => i * 0.1 - amp * Math.sin((2 * Math.PI * i) / 89));
  const slack = new Float64Array(90).fill(5);
  const small = path(3);
  const a = steady(small, 0, slack);
  assert.ok(backtrack(small) > 0.8 && backtrack(a) < 0.3);
  assert.equal(a[89], small[89]);
  const wide = path(14);
  const b = steady(wide, 0, slack);
  assert.ok(backtrack(b) > 1 && backtrack(b) < backtrack(wide));
  for (let i = 0; i < 90; i++) assert.ok(Math.abs(b[i] - wide[i]) <= 5 + 1e-9);
  const straight = path(0);
  assert.equal(steady(straight, 0, slack), straight);
});

test("the end pose stays one the live film camera can glide into", () => {
  for (const { play } of PLAYS) {
    const c = bakeFilm(play, WIDE).at(play.len);
    assert.equal(c.yaw, T.DOWNFIELD);
    assert.ok(Math.abs(c.pitch + 0.56) < 0.05);
    assert.ok(c.z > 10 && c.z <= FILM_CAM.top + 0.5 && c.y >= FILM_CAM.back - 0.5);
  }
});

test("the path is the same however it is reached, with or without a venue", () => {
  const { play } = PLAYS[0];
  const a = bakeFilm(play, WIDE);
  const b = bakeFilm(play, { ...WIDE, venue: { kind: "cauldron", bowl: { hw: 39.67, hl: 74, depth: 66, top: 55 }, home: "", banks: null } });
  const t = play.len - 0.02;
  const first = a.at(t);
  a.at(0);
  a.at(play.len);
  for (const k of KEYS) {
    assert.equal(a.at(t)[k], first[k]);
    assert.ok(Number.isFinite(b.at(t)[k]));
  }
  const calm = bakeFilm(play, { ...WIDE, calm: true });
  assert.ok(KEYS.every((k) => Number.isFinite(calm.at(play.len)[k])));
});
