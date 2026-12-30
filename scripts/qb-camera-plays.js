// Plays and rigs shared by the camera tests. The plays are kept in
// scripts/fixtures/first-snaps.
import assert from "node:assert/strict";
import fs from "node:fs";
import { createGame, startSnap, nextScenario } from "../qb/js/sim/game.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { command, createSnap, step } from "../qb/js/sim/engine.js";
import { createRunFilm } from "../qb/js/sim/run-film.js";
import { unpack } from "../qb/js/app/first-snaps.js";
import { SNAP_OPTIONS } from "../qb/fp/js/options.js";
import * as v from "../qb/fp/js/view.js";
import * as T from "../qb/fp/js/camera/replay-tape.js";
import { connectReplay } from "../qb/fp/js/camera/replay.js";
import { createIncompleteTail } from "../qb/fp/js/incompletion-tail.js";
import { createClearance } from "../qb/gfx/camera/clearance.js";
import { createFpReplay } from "../qb/gfx/camera/fp-replay.js";

export const DT = 1 / 60;
export const PHASES = ["live", "air", "yac", "dead"];

// The tape as snap-flow records it.
export function record(s, frames) {
  const all = [...s.offense, ...s.defense];
  const f = new Float32Array(all.length * 7 + 5);
  all.forEach((p, i) => f.set([p.x, p.y, p.facing, p.vx, p.vy, p.down > 0 ? p.down : 0, -1], i * 7));
  f.set([s.ball.x ?? 0, s.ball.y ?? 0, s.ball.z ?? 0, s.ball.state === "air" ? 1 : 0, PHASES.indexOf(s.phase)], all.length * 7);
  frames.push(f);
}

export function played(dateKey, playbook, how) {
  const day = JSON.parse(fs.readFileSync(new URL(`./fixtures/first-snaps/${dateKey}.json`, import.meta.url), "utf8"));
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

export function handedOff() {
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

// Deep, best, best, deep, sack, scramble, throwaway, handoff.
export const plays = () => [played("2026-12-31", "reid", "deep"), played("2026-12-29", "mccarthy", "best"), played("2027-01-03", "mcvay", "best"), played("2027-01-01", "shanahan", "deep"), played("2026-12-30", "shanahan", "hold"), played("2026-12-28", "shanahan", "run"), played("2026-12-28", "mcvay", "away"), handedOff()];
export const PLAYS_OF = { deep: ["2026-12-31", "reid", "deep"], best: ["2026-12-29", "mccarthy", "best"], sack: ["2026-12-30", "shanahan", "hold"], scramble: ["2026-12-28", "shanahan", "run"], away: ["2026-12-28", "mcvay", "away"] };
export const SHAPES = [
  { aspect: 16 / 9, under: 0.22, over: 0.08, side: 0 },
  { aspect: 1366 / 650, under: 0.24, over: 0.09, side: 0 },
  { aspect: 390 / 844, under: 0.2, over: 0.05, side: 0 },
  { aspect: 844 / 390, under: 0.22, over: 0.11, side: 0 },
];
export const WORLD = { staging: { sun: 3.7, clear: createClearance([{ x: -3, y: 40, r: 1, h: 2 }, { x: 56, y: 50, r: 1, h: 2 }]) } };
export const KEYS = ["x", "y", "z", "yaw", "pitch", "roll", "fov"];
export function build(P, shape = SHAPES[0], o = {}, world = WORLD) {
  const d = createFpReplay(world, P.s, P.frames, o);
  for (let i = 0; i < 2000 && !d.ready && !d.failed; i++) d.work(20, shape);
  assert.ok(d.ready);
  return d;
}
export const shotAt = (d, t) => d.built.shots.findLast((s) => t + DT >= s.t0 - 1e-6) || d.built.shots[0];
export function inside(c, shape, x, y, z, slack = 0.01) {
  const a = T.openArea(shape), p = T.project(c, shape.aspect, x, y, z);
  return p.d > 0 && p.u > a.left - slack && p.u < a.right + slack && p.v > a.top - slack && p.v < a.bottom + slack;
}

// ---- The replay host.
export function rig(P, picture = { size: { w: 1280, h: 720 } }, more = {}) {
  const app = { state: P.s, frames: P.frames, loopReplay: null, replay: null, cut: false };
  const view = Object.assign(v.createView(), { mode: "sky", snapped: true });
  const room = { under: 0.22, over: 0.08, side: 0 };
  const R = { app, view, room, picture, active: true, calm: false, changes: 0, refreshes: 0, settled: 0 };
  R.cam = connectReplay({ app, view, active: () => R.active, picture: () => R.picture, calm: () => R.calm, room: (size, fresh, out) => Object.assign(out, room), settle: () => R.settled++, changed: () => R.changes++, refresh: () => R.refreshes++, ...more });
  R.start = (i = 0) => (app.loopReplay = { i, paused: false, speed: 1, hold: 0 });
  R.tick = (dt = DT) => {
    assert.equal(R.cam.update(app.state, dt), true);
    const c = {};
    assert.equal(R.cam.aim(c), true);
    return c;
  };
  return R;
}

// ---- Live cameras. `act(s, i)` in play() acts in place of the throw.
export const DOWNFIELD = Math.PI / 2;

export const reads = new WeakMap();
export function snap(dateKey = "2026-12-29", playbook = "reid") {
  const day = JSON.parse(fs.readFileSync(new URL(`./fixtures/first-snaps/${dateKey}.json`, import.meta.url), "utf8"));
  const prebuilt = unpack(day.books[playbook]);
  const game = createGame("daily", KNOBS, { dateKey, playbook, prebuilt, snapOptions: { ...SNAP_OPTIONS, playerEyes: true } });
  const s = startSnap(game, nextScenario(game));
  reads.set(s, prebuilt.scenarios[0].analysis.reads.filter((r) => /^o_/.test(r.id) && Number.isFinite(r.idealT)));
  command(s, { type: "set" });
  for (let i = 0; i < 900 && s.phase === "presnap"; i++) {
    command(s, { type: "hut" });
    step(s);
  }
  assert.equal(s.phase, "live");
  return s;
}
export const context = (more = {}) => ({ eye: [0, 0, 1.8], qbX: 0, qbY: 0, look: { yaw: 0, pitch: 0 }, mouseLook: true, ball: [0, 0, 0], deadFor: 0, calm: false, glide: true, lead: 0, softLook: false, aspect: 16 / 9, frame: true, polish: true, ...more });
export function see(ctx, s) {
  ctx.eye = [s.qb.x, s.qb.y, 1.8];
  ctx.qbX = s.qb.x;
  ctx.qbY = s.qb.y;
  ctx.ball = [s.ball.x ?? s.qb.x, s.ball.y ?? s.qb.y, s.ball.z ?? 1.5];
  return ctx;
}
export const finite = (c) => ["x", "y", "z", "yaw", "pitch", "roll", "fov"].every((k) => Number.isFinite(c[k]));

// Plays a snap out with one or more cameras watching.
export function play(s, cams, { throwType = "bullet", after = 70, each = () => {}, drift = 0, act = null } = {}) {
  let dead = 0, thrown = false;
  const read = [...reads.get(s)].sort((a, b) => (b.air || 0) - (a.air || 0))[0];
  for (let i = 0; i < 1500 && dead < after; i++) {
    if (act) act(s, i);
    else if (!thrown && s.phase === "live" && s.t >= read.idealT) {
      thrown = true;
      command(s, { type: "throw", id: read.id, throwType });
    }
    if (s.phase === "dead") dead++;
    else step(s);
    for (const c of cams) {
      see(c.ctx, s);
      c.ctx.eye[0] += drift * i;
      c.ctx.deadFor = dead * DT;
      v.updateView(c.view, s, c.ctx, DT);
      v.cameraOf(c.view, i * DT, c.cam, c.ctx.aspect);
      assert.ok(finite(c.cam), `camera is finite in ${s.phase}`);
    }
    each(s, i);
  }
}
export const camera = (mode = "helmet", more = {}) => ({ view: Object.assign(v.createView(), { mode }), ctx: context(more), cam: {} });

// Where a point falls in the picture, -1..1 each way.
export function onScreen(c, aspect, x, y, z) {
  const dx = x - c.x, dy = y - c.y, dz = z - c.z;
  const cy = Math.cos(c.yaw), sy = Math.sin(c.yaw), cp = Math.cos(c.pitch), sp = Math.sin(c.pitch);
  const f = (dx * cy + dy * sy) * cp + dz * sp;
  const r = dx * sy - dy * cy;
  const u = -(dx * cy + dy * sy) * sp + dz * cp;
  const t = Math.tan((c.fov * Math.PI) / 360);
  return { x: r / f / (t * aspect), y: u / f / t, f };
}
