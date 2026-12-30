// First person's broadcast replay angle (qb/gfx/camera/fp-*.js).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createGame, startSnap, nextScenario } from "../qb/js/sim/game.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { command, createSnap, step } from "../qb/js/sim/engine.js";
import { createRunFilm } from "../qb/js/sim/run-film.js";
import { unpack } from "../qb/js/app/first-snaps.js";
import { SNAP_OPTIONS } from "../qb/fp/js/options.js";
import { createView } from "../qb/fp/js/view.js";
import * as T from "../qb/fp/js/camera/replay-tape.js";
import { replayAngles, connectReplay } from "../qb/fp/js/camera/replay.js";
import { createIncompleteTail } from "../qb/fp/js/incompletion-tail.js";
import { createReplay, readTape, analyze } from "../qb/gfx/camera/replay.js";
import { createClearance } from "../qb/gfx/camera/clearance.js";
import { outsideWall } from "../qb/gfx/camera/geom.js";
import { createFpReplay, openArea, SHORTEST } from "../qb/gfx/camera/fp-replay.js";
import { readFrame, drawArt } from "../qb/gfx/overlay/plan.js";
import { SHORTEST_SHOT } from "../qb/gfx/camera/fp-edit.js";

const DT = 1 / 60;
const PHASES = ["live", "air", "yac", "dead"];

// The tape as snap-flow records it.
function record(s, frames) {
  const all = [...s.offense, ...s.defense];
  const f = new Float32Array(all.length * 7 + 5);
  all.forEach((p, i) => f.set([p.x, p.y, p.facing, p.vx, p.vy, p.down > 0 ? p.down : 0, -1], i * 7));
  f.set([s.ball.x ?? 0, s.ball.y ?? 0, s.ball.z ?? 0, s.ball.state === "air" ? 1 : 0, PHASES.indexOf(s.phase)], all.length * 7);
  frames.push(f);
}

function played(dateKey, playbook, how) {
  const day = JSON.parse(fs.readFileSync(new URL(`../qb/data/first-snaps/${dateKey}.json`, import.meta.url), "utf8"));
  const prebuilt = unpack(day.books[playbook]);
  const game = createGame("daily", KNOBS, { dateKey, playbook, prebuilt, snapOptions: { ...SNAP_OPTIONS, playerEyes: true } });
  const s = startSnap(game, nextScenario(game));
  const an = prebuilt.scenarios[0].analysis;
  const reads = an.reads.filter((r) => /^o_/.test(r.id) && Number.isFinite(r.idealT));
  const read = how === "deep" ? [...reads].sort((a, b) => (b.air || 0) - (a.air || 0))[0] : reads.find((r) => r.id === an.bestId) || reads[0];
  command(s, { type: "set" });
  for (let i = 0; i < 900 && s.phase === "presnap"; i++) {
    command(s, { type: "hut" });
    step(s);
  }
  const frames = [];
  let done = how === "hold";
  for (let i = 0; i < 1500 && s.phase !== "dead"; i++) {
    if (!done && s.phase === "live") {
      if (how === "run") {
        if (s.t > 1.2) {
          done = true;
          command(s, { type: "run", decidedAt: s.t });
        }
      } else {
        command(s, { type: "look", id: read.id });
        if (s.t >= read.idealT) {
          done = true;
          command(s, how === "away" ? { type: "throwAway" } : { type: "throw", id: read.id, throwType: how === "deep" ? "touch" : "bullet" });
        }
      }
    }
    step(s);
    record(s, frames);
  }
  assert.equal(s.phase, "dead");
  const tail = createIncompleteTail(s, { missTapeT: frames.length * DT });
  while (tail && !tail.done) {
    tail.step(DT);
    record(s, frames);
  }
  return { s, frames, play: T.readPlay(s, frames) };
}

function handedOff() {
  const s = createSnap({ seed: 7, knobs: KNOBS, auto: false, ballX: 26.67, dir: 1, formation: "iPro", concept: "zoneRun", runType: "wideZone", kill: "stick", coverage: "cover3", los: 40, down: 1, togo: 10, ...SNAP_OPTIONS, playerEyes: true });
  command(s, { type: "set" });
  const frames = [];
  let film = null;
  for (let i = 0; i < 900 && !(film && film.done); i++) {
    if (i === 10) command(s, { type: "snap" });
    if (film) film.step(DT);
    else step(s, DT);
    if (s.phase !== "presnap") record(s, frames);
    if (!film && s.phase === "dead") film = createRunFilm(s);
  }
  s.phase = "dead";
  return { s, frames, play: T.readPlay(s, frames) };
}

const PLAYS = [played("2026-12-31", "reid", "deep"), played("2026-12-29", "mccarthy", "best"), played("2027-01-03", "mcvay", "best"), played("2027-01-01", "shanahan", "deep"), played("2026-12-30", "shanahan", "hold"), played("2026-12-28", "shanahan", "run"), played("2026-12-28", "mcvay", "away"), handedOff()];
const SHAPES = [
  { aspect: 16 / 9, under: 0.22, over: 0.08, side: 0 },
  { aspect: 1366 / 650, under: 0.24, over: 0.09, side: 0 },
  { aspect: 390 / 844, under: 0.2, over: 0.05, side: 0 },
  { aspect: 844 / 390, under: 0.22, over: 0.11, side: 0 },
];
const WORLD = { staging: { sun: 3.7, clear: createClearance([{ x: -3, y: 40, r: 1, h: 2 }, { x: 56, y: 50, r: 1, h: 2 }]) } };
const KEYS = ["x", "y", "z", "yaw", "pitch", "roll", "fov"];
const cam = (c) => KEYS.map((k) => c[k]);
function build(P, shape = SHAPES[0], o = {}) {
  const d = createFpReplay(WORLD, P.s, P.frames, o);
  for (let i = 0; i < 2000 && !d.ready && !d.failed; i++) d.work(20, shape);
  assert.ok(d.ready);
  return d;
}
const shotAt = (d, t) => d.built.shots.findLast((s) => t + DT >= s.t0 - 1e-6) || d.built.shots[0];
function inside(c, shape, x, y, z, slack = 0.01) {
  const a = openArea(shape), p = T.project(c, shape.aspect, x, y, z);
  return p.d > 0 && p.u > a.left - slack && p.u < a.right + slack && p.v > a.top - slack && p.v < a.bottom + slack;
}

test("the whistle option reads an incompletion where the ball came down", () => {
  const P = PLAYS[6];
  assert.ok(P.play.len - P.play.end > 1);
  const s = { ...P.s, throwInfo: { ...P.s.throwInfo, throwaway: false, targetId: P.s.reads[0].id } };
  const tape = readTape(s, P.frames);
  const plain = analyze(tape), fixed = analyze(tape, { whistle: true });
  assert.equal(plain.keyT, tape.len, "without the option nothing changes");
  assert.equal(plain.whistle, undefined);
  assert.ok(Math.abs(fixed.keyT - (P.play.arrive + DT)) < 1e-6);
  assert.ok(Math.abs(fixed.whistle - (P.play.end + DT)) < 1e-6);
  assert.equal(fixed.end, tape.len);
  assert.ok(fixed.T < plain.T - 1);
  // The director's own edit takes the option too.
  assert.ok(createReplay(s, P.frames, { whistle: true, aftermath: false }).shots.length);
  const run = analyze(readTape(PLAYS[5].s, PLAYS[5].frames), { whistle: true });
  if (PLAYS[5].s.result.kind === "scramble") assert.ok(run.runT !== null && run.subject === PLAYS[5].s.qb.id);
});

test("the edit runs forward through the whole tape and keeps its subject in the open", () => {
  for (const shape of SHAPES) assert.deepEqual(openArea(shape), T.openArea(shape));
  for (const P of PLAYS) {
    for (const shape of P === PLAYS[0] || P === PLAYS[4] ? SHAPES : SHAPES.slice(0, 1)) {
      const d = build(P, shape), { shots } = d.built, { play } = P;
      assert.ok(Math.abs(shots[0].t0 - DT) < 1e-6);
      assert.ok(Math.abs(shots.at(-1).t1 - P.frames.length * DT) < 1e-6);
      shots.forEach((s, i) => {
        if (i) assert.ok(Math.abs(s.t0 - shots[i - 1].t1) < 1e-6, "no gap and no repeat");
        if (shots.length > 1) assert.ok(s.dur >= SHORTEST_SHOT - 1e-3);
        assert.ok(Math.abs(s.dur - (s.t1 - s.t0) - (i === shots.length - 1 ? d.tail : 0)) < 0.02, "at the tape's own speed");
      });
      for (const sh of [shape, { ...shape, side: 0.3 }]) {
        let cuts = 0;
        for (let i = 0; i <= play.last; i++) {
          const c = d.at(i * DT, sh, DT, i === 0, {});
          if (c.cut && i) cuts++;
          assert.ok(cam(c).every(Number.isFinite) && Number.isFinite(c.fx + c.fy));
          const out = outsideWall(c.x, c.y);
          assert.ok(c.z > 0.3 && (out < 0 || c.z > 5 + 0.55 * out), "clear of the stands");
          if (i % 4) continue;
          const s = shotAt(d, i * DT);
          assert.equal(c.shot, s.label);
          const j = s.beat === "wide" && play.thrown && !play.away && i * DT < play.release ? play.qb : play.of(s.subject);
          const tag = `${play.kind} ${s.beat}/${s.kind} ${sh.aspect} side ${sh.side}`;
          // A shot that carries the ball in may wait to take the man in
          // until both fit, but holds the ball meanwhile.
          const early = s.own && i * DT >= play.release && i * DT + DT < s.of.seenFrom - 0.05;
          if (early) {
            const b = play.ball(i * DT);
            assert.ok(inside(c, sh, b.x, b.y, b.z), `${tag}: ball at ${i}`);
          } else for (const z of [0.15, 1.9]) assert.ok(inside(c, sh, play.px(j, i), play.py(j, i), z), `${tag}: subject at ${i}`);
          if (s.beat === "wide") assert.equal(c.lens, false);
          else assert.ok(c.lens.dof > 0 && c.lens.focus.length === 3);
        }
        assert.equal(cuts, shots.length - 1);
      }
    }
  }
});

test("a moment is framed the same however it is reached", () => {
  const P = PLAYS[0], d = build(P), sh = SHAPES[0];
  const at = (i, cut = false) => cam(d.at(i * DT, sh, DT, cut, {}));
  let run;
  for (let i = 0; i <= 150; i++) run = at(i, i === 0);
  for (let i = 0; i < 10; i++) assert.deepEqual(at(150), run);
  assert.ok(!d.at(150 * DT, sh, DT, false, {}).lens.motion, "no motion blur on a still");
  at(P.play.last);
  assert.deepEqual(at(150), run);
  at(0);
  assert.deepEqual(at(150, true), run);
  assert.equal(d.shotAt(150 * DT), shotAt(d, 150 * DT).label);
});

test("the side panel eases the same shot over", () => {
  const d = build(PLAYS[0]), sh = SHAPES[0], open = { ...sh, side: 0.3 };
  const a = { ...d.at(1, sh, DT, true, {}) };
  const first = { ...d.at(1, open, DT, false, {}) };
  let b;
  for (let i = 0; i < 50; i++) b = { ...d.at(1, open, DT, false, {}) };
  const far = Math.abs(b.yaw - a.yaw);
  assert.ok(far > 0.005 && Math.abs(first.yaw - a.yaw) < far * 0.1);
  assert.equal(b.shot, a.shot);
  assert.equal(b.x, a.x);
  for (let i = 0; i < 50; i++) b = d.at(1, sh, DT, false, {});
  assert.deepEqual(cam(b), cam(a));
});

test("reduced motion takes one steady shot", () => {
  const sh = { ...SHAPES[0], calm: true }, d = build(PLAYS[0], sh, { calm: true });
  assert.equal(d.built.shots.length, 1);
  const a = { ...d.at(0, sh, DT, true, {}) }, b = { ...d.at(PLAYS[0].play.len, sh, DT, false, {}) };
  assert.ok(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) < 0.01);
  const c = cam(d.at(1, { ...sh, side: 0.3 }, DT, false, {}));
  assert.deepEqual(cam(d.at(1, { ...sh, side: 0.3 }, DT, false, {})), c);
});

test("building is spread over frames and failure is reported", () => {
  const P = PLAYS[0];
  assert.equal(createFpReplay(WORLD, P.s, P.frames.slice(0, SHORTEST - 1)), null);
  assert.equal(createFpReplay(WORLD, P.s, P.frames.map(() => new Float32Array(4))), null);
  // Even with a clock that stands still.
  const d = createFpReplay(WORLD, P.s, P.frames, { clock: () => 0 });
  let n = 0;
  while (!d.ready && n < 1000) { d.work(2, SHAPES[0]); n++; }
  assert.ok(d.ready && n > 3);
  const warn = console.warn;
  console.warn = () => {};
  try {
    const bad = createFpReplay(WORLD, P.s, P.frames, { job: () => { throw new Error("no"); } });
    bad.work(2, SHAPES[0]); bad.work(2, SHAPES[0]);
    assert.ok(bad.failed && !bad.ready);
    assert.equal(bad.shotAt(1), "");
    const none = createFpReplay(WORLD, P.s, P.frames, { job: function* () { return null; } });
    none.work(2, SHAPES[0]); none.work(2, SHAPES[0]);
    assert.ok(none.failed);
  } finally { console.warn = warn; }
});

test("the game reaches the director through the world", () => {
  const src = fs.readFileSync(new URL("../qb/gfx/render/world.js", import.meta.url), "utf8");
  assert.match(src, /fpReplay\(state, frames, o\) \{ return createFpReplay\(this, state, frames, o\); \}/);
  const P = PLAYS[0];
  const world = { ...WORLD, fpReplay(s, f, o) { return createFpReplay(this, s, f, o); } };
  const app = { state: P.s, frames: P.frames, loopReplay: { i: 100, paused: true, speed: 1, hold: 0 }, replay: null, cut: false };
  const view = Object.assign(createView(), { mode: "sky", snapped: true });
  const picture = { size: { w: 1280, h: 720 }, isNew: true, building: false, world: { world } };
  const rc = connectReplay({ app, view, active: () => true, picture: () => picture, calm: () => false, room: (z, f, out) => Object.assign(out, { under: 0.22, over: 0.08, side: 0 }), settle() {}, changed() {}, refresh() {} });
  rc.update(P.s, DT);
  assert.equal(replayAngles.select("broadcast"), true);
  for (let i = 0; i < 500 && !replayAngles.shot; i++) rc.update(P.s, DT);
  assert.ok(replayAngles.shot);
  assert.equal(view.mode, "sky");
  assert.equal(app.loopReplay.i, 100);
  assert.ok(rc.extra.focus.every(Number.isFinite) && rc.extra.lens !== undefined);
});

test("a bare broadcast frame leaves the landing ring off the turf", () => {
  const P = PLAYS[0];
  const state = { ...P.s, phase: "air", ball: { ...P.s.ball, state: "air", throwaway: false, target: { x: 20, y: 60 } } };
  const rings = (frame) => {
    let n = 0;
    const art = new Proxy({}, { get: (_, k) => (k === "cue" ? undefined : () => { n++; }) });
    drawArt(art, readFrame({ state, replay: true, coach: true, lines: false, ...frame }));
    return n;
  };
  assert.ok(rings({}) > 0);
  assert.equal(rings({ bare: true }), 0);
});
