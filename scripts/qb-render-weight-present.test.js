// While First Person holds a still picture, the buffers and targets only
// drawing needs are let go (qb/js/gameday/weight-rest.js,
// qb/gfx/weight/present.js).

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { REST, canRest, createRest, fenceOf, restScene } from "../qb/js/gameday/weight-rest.js";
import { createWeight, FULL } from "../qb/js/gameday/weight.js";
import { hooks } from "../qb/gfx/weight/present.js";
import { createPipeline } from "../qb/gfx/render/pipeline.js";
import { THREE } from "../qb/gfx/render/shared.js";
import { restPicture, DWELL } from "../qb/fp/js/weight/rest.js";

function page({ context = true } = {}) {
  const kids = [], log = [];
  const doc = {
    createElement() {
      const on = {};
      const el = {
        width: 300, height: 150, style: {}, attrs: {}, ownerDocument: doc, isConnected: false,
        setAttribute(k, v) { el.attrs[k] = v; },
        addEventListener(k, fn) { (on[k] ||= new Set()).add(fn); },
        removeEventListener(k, fn) { on[k]?.delete(fn); },
        fire(k) { for (const fn of [...(on[k] || [])]) fn(); },
        after(o) { kids.splice(kids.indexOf(el) + 1, 0, o); o.isConnected = true; },
        remove() { const i = kids.indexOf(el); if (i >= 0) kids.splice(i, 1); el.isConnected = false; },
        getContext(kind, o) {
          if (kind !== "2d") return gl;
          if (!context) return null;
          el.opts = o;
          return { drawImage(src) { log.push(`copy ${src.width}x${src.height}`); } };
        },
      };
      return el;
    },
  };
  const gl = { lost: false, isContextLost() { return gl.lost; }, flush() {}, getContextAttributes: () => ({ preserveDrawingBuffer: false }) };
  const canvas = doc.createElement("canvas");
  canvas.width = 800; canvas.height = 500; canvas.isConnected = true;
  kids.push(canvas);
  return { canvas, kids, log, gl, still: () => kids.find((k) => "data-still" in k.attrs) || null };
}

function clock() {
  let t = 0, id = 0;
  const due = new Map();
  return {
    now: () => t,
    later: (fn, ms) => (due.set(++id, { fn, at: t + ms }), id),
    cancel: (i) => due.delete(i),
    get pending() { return due.size; },
    pass(ms) {
      const end = t + ms;
      for (;;) {
        const next = [...due].sort((a, b) => a[1].at - b[1].at)[0];
        if (!next || next[1].at > end) break;
        due.delete(next[0]); t = next[1].at; next[1].fn();
      }
      t = end;
    },
  };
}

function rig(o = {}, p = page()) {
  const c = clock(), S = { resting: true };
  const size = () => `${p.canvas.width}x${p.canvas.height}`;
  const rest = createRest({
    canvas: p.canvas, ...c, resting: () => S.resting,
    redraw: () => { p.log.push(`redraw ${size()}`); },
    release: () => p.log.push("release"),
    lost: () => p.gl.lost, ...o,
  });
  const frame = () => { rest.before(); p.log.push(`draw ${size()}`); rest.drew(); };
  return { ...p, c, S, rest, frame, size };
}

test("only a host that says when it rests, on a canvas in a page", () => {
  const { canvas } = page();
  const w = createWeight(true);
  assert.equal(canRest(canvas, FULL), false);
  assert.equal(canRest(canvas, undefined), false);
  assert.equal(canRest(canvas, w), false);
  w.resting = () => true;
  assert.equal(canRest(canvas, w), true);
  assert.equal(canRest({ width: 1, height: 1 }, w), false);
  assert.deepEqual(hooks({ canvas, weight: FULL, pipe: { rest() {} } }), {});
  assert.equal(restScene({}, canvas, FULL), null);
});

test("a held picture moves to a still and the next frame takes it back", () => {
  const r = rig();
  r.frame();
  r.c.pass(REST.after - 10);
  assert.equal(r.still(), null);
  r.c.pass(20);
  assert.ok(r.rest.resting);
  assert.deepEqual(r.log, ["draw 800x500", "redraw 800x500", "copy 800x500", "release"]);
  assert.equal(r.size(), "1x1");
  const s = r.still();
  assert.equal(r.kids[1], s, "right over the canvas");
  assert.deepEqual([s.width, s.height], [800, 500]);
  assert.equal(s.style.pointerEvents, "none");
  assert.equal(s.attrs["aria-hidden"], "true");
  assert.deepEqual(r.canvas.style, {}, "the canvas itself is left unstyled");
  assert.equal(r.c.pending, 0, "no timer while resting");
  r.rest.before();
  assert.equal(r.size(), "800x500");
  assert.equal(r.still(), s, "the still covers the canvas until it is drawn");
  r.rest.drew();
  assert.equal(r.still(), null);
  assert.equal(s.width, 0);
});

test("steady drawing and a host that isn't resting keep everything", () => {
  const r = rig();
  for (let i = 0; i < 300; i++) { r.frame(); r.c.pass(100); }
  assert.equal(r.still(), null);
  assert.equal(r.c.pending, 1);
  r.S.resting = false;
  r.c.pass(REST.most);
  assert.equal(r.still(), null);
  assert.equal(r.size(), "800x500");
  assert.equal(r.c.pending, 0);
});

test("rests cut short lengthen the wait, and steady drawing shortens it", () => {
  const r = rig();
  r.frame();
  for (let i = 0; i < 6; i++) { r.c.pass(r.rest.wait + 1); assert.ok(r.rest.resting); r.frame(); }
  assert.equal(r.rest.wait, REST.most);
  r.c.pass(REST.most + REST.brief + 1);
  r.frame();
  assert.equal(r.rest.wait, REST.after);
  r.c.pass(REST.after + 1); r.frame();
  assert.equal(r.rest.wait, REST.after * 2);
  for (let i = 0; i < REST.run; i++) r.frame();
  assert.equal(r.rest.wait, REST.after);
});

test("leaving a rest for play keeps the wait short", () => {
  const r = rig();
  r.frame();
  for (let i = 0; i < 3; i++) {
    r.S.resting = true;
    r.c.pass(REST.after + 1);
    assert.ok(r.rest.resting);
    r.S.resting = false;
    r.frame();
    assert.equal(r.rest.wait, REST.after);
  }
});

test("the canvas shrinks once the GPU has drawn the copied frame", () => {
  const F = { done: false, live: 0 };
  const r = rig({ fence: () => (F.live++, { done: () => F.done, end: () => F.live-- }) });
  r.frame(); r.c.pass(REST.after + REST.poll * 3);
  assert.ok(r.still());
  assert.equal(r.size(), "800x500");
  assert.ok(!r.log.includes("release"));
  F.done = true;
  r.c.pass(REST.poll);
  assert.equal(r.size(), "1x1");
  assert.equal(r.log.at(-1), "release");
  assert.equal(F.live, 0);

  F.done = false;
  const again = () => { r.frame(); r.c.pass(r.rest.wait + 1); assert.equal(F.live, 1); };
  again(); r.frame();
  assert.deepEqual([F.live, r.still(), r.size()], [0, null, "800x500"]);
  again(); r.rest.ahead();
  assert.deepEqual([F.live, r.log.at(-1)], [0, "copy 800x500"]);
  r.c.pass(REST.ahead + 1);
  assert.equal(r.size(), "1x1");
  again(); r.c.pass(REST.poll * (REST.polls + 1));
  assert.equal(r.size(), "1x1", "a fence that never comes is given up on");
  again(); r.S.resting = false; F.done = true; r.c.pass(REST.poll);
  assert.equal(r.size(), "800x500", "kept for the frame about to come");
  r.S.resting = true;
  again(); r.rest.end();
  assert.deepEqual([F.live, r.c.pending, r.still()], [0, 0, null]);

  assert.equal(fenceOf({}), null);
  const gl = { SYNC_STATUS: 1, SIGNALED: 2, SYNC_GPU_COMMANDS_COMPLETE: 3, at: 0, fenceSync: () => ({}), flush() {}, getSyncParameter: () => gl.at, deleteSync: () => { gl.at = -1; } };
  const f = fenceOf(gl);
  assert.equal(f.done(), false);
  gl.at = 2;
  assert.equal(f.done(), true);
  f.end();
  assert.equal(gl.at, -1);
});

test("a changed scene isn't redrawn, and a resize keeps its own size", () => {
  const r = rig();
  r.frame(); r.rest.stale(); r.c.pass(REST.most);
  assert.equal(r.still(), null);
  r.frame(); r.c.pass(REST.after + 1);
  r.canvas.width = 640; r.canvas.height = 400;
  r.rest.stale();
  assert.equal(r.size(), "640x400");
  assert.ok(r.still(), "the still stays until the next frame");
  r.frame();
  assert.equal(r.still(), null);
});

test("failures leave the canvas as it was", () => {
  const none = rig({}, page({ context: false }));
  none.frame(); none.c.pass(REST.after + 1);
  assert.equal(none.size(), "800x500");
  assert.equal(none.kids.length, 1);

  const cant = rig({ redraw: () => false });
  cant.frame(); cant.c.pass(REST.after + 1);
  assert.equal(cant.size(), "800x500");
  assert.ok(!cant.log.includes("release"));

  const bad = rig({ release: () => { throw new Error("no"); } });
  bad.frame(); bad.c.pass(REST.after + 1);
  assert.equal(bad.size(), "800x500");
  assert.equal(bad.still(), null);
  assert.equal(bad.log.at(-1), "redraw 800x500");
  bad.frame(); bad.c.pass(REST.most);
  assert.equal(bad.still(), null, "not tried again");

  const emptied = rig();
  emptied.frame(); emptied.c.pass(REST.after + 1);
  emptied.still().fire("contextlost");
  assert.equal(emptied.still(), null);
  assert.equal(emptied.log.at(-1), "redraw 800x500");
});

test("a lost context or disposal clears the still", () => {
  for (const end of ["gone", "dispose"]) {
    const r = rig();
    r.frame(); r.c.pass(REST.after + 1);
    r.rest[end]();
    assert.equal(r.still(), null);
    r.frame();
    assert.equal(r.c.pending, 0);
  }
  const r = rig();
  r.frame(); r.gl.lost = true; r.c.pass(REST.after + 1);
  assert.equal(r.still(), null);
});

function fakeRenderer(gl) {
  let target = null;
  const r = {
    draws: [], autoClear: true,
    setRenderTarget(t) { target = t; }, getRenderTarget: () => target,
    render(s, c) { r.draws.push({ s, c, target, mat: s.children[0] && s.children[0].material }); },
    properties: { get: () => ({}) },
    extensions: { has: () => false }, getContext: () => gl,
    info: { render: { calls: 1, triangles: 1 }, reset() {} },
  };
  return r;
}

function world(t) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const p = page(), renderer = fakeRenderer(p.gl), pipe = createPipeline(renderer);
  pipe.resize(800, 500, { level: 0, samples: 4, ao: true, bloom: true });
  const weight = createWeight(true);
  weight.resting = () => true;
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(20, 1.6, 0.06, 1700);
  camera.up.set(0, 0, 1); camera.position.set(0, 0, 10); camera.lookAt(0, 40, 0); camera.updateMatrixWorld(true);
  const b = {};
  const w = { renderer, scene, pipe, canvas: p.canvas, weight, cues: true, overlay: { draw: () => p.log.push("overlay") }, built: b, gone: false };
  const h = hooks(w);
  const draw = (frame) => { h.before(b, frame, camera); pipe.frame(frame, camera); if (!frame.blind) pipe.render(scene, camera, w.overlay.draw); h.after(b, frame, camera); };
  const pass = (ms) => { now += ms; t.mock.timers.tick(ms); };
  const freed = new Set();
  const watch = () => { for (const d of renderer.draws) if (d.target) d.target.addEventListener("dispose", () => freed.add(d.target)); };
  return { ...p, renderer, pipe, w, h, b, camera, draw, pass, freed, watch };
}

test("the new renderer redraws the same moment and frees the frame's targets", (t) => {
  const W = world(t);
  const f = { now: 5, replay: true, focus: [0, 40], lens: { dof: 1, motion: 1 } };
  W.draw({ ...f, cut: true });
  W.camera.position.x += 0.2; W.camera.updateMatrixWorld(true);
  W.draw({ ...f, now: 5.016 });
  W.watch();
  const fin = () => W.renderer.draws.at(-1).mat.uniforms;
  const lens = W.renderer.draws.find((d) => d.mat && d.mat.uniforms && d.mat.uniforms.uShutter && d.target.width > 1);
  assert.ok(lens, "the replay lens is on");
  const was = { more: fin().uMore.value.toArray(), meter: fin().tMeter.value, shutter: lens.mat.uniforms.uShutter.value };
  const meters = new Set(W.renderer.draws.filter((d) => d.target && d.target.width === 1).map((d) => d.target));
  const used = new Set(W.renderer.draws.map((d) => d.target).filter((x) => x && x.width > 1));
  W.renderer.draws.length = 0; W.log.length = 0;
  W.pass(REST.after + 1);
  assert.ok(W.still());
  assert.equal(W.renderer.draws[0].c, W.camera);
  assert.deepEqual(W.log, ["overlay", "copy 800x500"]);
  assert.deepEqual(fin().uMore.value.toArray(), was.more, "grain and lens held");
  assert.equal(lens.mat.uniforms.uShutter.value, was.shutter);
  assert.deepEqual([...W.freed].length, used.size);
  for (const m of meters) assert.ok(!W.freed.has(m), "exposure is kept");
  const target = W.pipe.target;
  assert.equal(target.width, 800);
  W.draw({ ...f, now: 5.033 });
  assert.equal(W.still(), null);
  assert.equal(W.canvas.width, 800);
  assert.equal(W.pipe.target, target);
  W.h.dispose();
});

test("the new renderer waits out builds and changes", (t) => {
  const W = world(t);
  const f = { now: 1 };
  for (const change of [() => W.h.graded(), () => W.h.moved(), () => W.draw({ now: 1, blind: true }), () => { W.camera.position.x += 1; W.camera.updateMatrixWorld(true); }]) {
    W.draw(f); change(); W.pass(REST.most);
    assert.equal(W.still(), null);
  }
  W.draw(f); W.pass(REST.after + 1);
  assert.ok(W.still());
  let alive = true;
  const job = { alive: () => alive };
  W.h.freeing(); W.h.begin(job);
  assert.equal(W.canvas.width, 800, "a build gets the full canvas");
  assert.ok(W.still(), "behind the last picture");
  W.draw(f); W.pass(REST.most);
  assert.equal(W.still(), null);
  alive = false;
  W.draw(f); W.pass(REST.most);
  assert.ok(W.still(), "a cancelled build holds nothing up");
  W.canvas.fire("webglcontextlost");
  assert.equal(W.still(), null);
  W.h.dispose();
  assert.equal(W.w.weight.rest, null);
});

test("the standard renderer's scene rests the same way", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const p = page(), weight = createWeight(false);
  weight.resting = () => true;
  const scene = {
    render() { p.log.push(`draw ${p.canvas.width}`); },
    resize(w, h) { p.canvas.width = w; p.canvas.height = h; },
    setQuality() {},
    dispose() { p.log.push("dispose"); },
  };
  assert.equal(restScene(scene, p.canvas, weight), weight.rest);
  assert.ok(weight.rest);
  const cam = new THREE.PerspectiveCamera();
  cam.updateMatrixWorld(true);
  const pass = () => { now += REST.most; t.mock.timers.tick(REST.most); };
  scene.render(cam); pass();
  assert.deepEqual(p.log, ["draw 800", "draw 800", "copy 800x500"]);
  assert.equal(p.canvas.width, 1);
  scene.render(cam);
  assert.equal(p.log.at(-1), "draw 800");
  pass();
  weight.set(true);
  assert.equal(p.canvas.width, 800, "a change of weight takes the canvas back");
  scene.render(cam); pass();
  scene.setQuality(1); scene.resize(400, 250);
  assert.equal(p.canvas.width, 400);
  scene.dispose();
  assert.equal(p.still(), null);
  assert.equal(p.log.at(-1), "dispose");
});

test("a host about to rest is asked again, a few times", () => {
  const r = rig();
  r.S.resting = "soon";
  r.frame(); r.c.pass(REST.after + 1);
  assert.equal(r.still(), null);
  r.S.resting = true;
  r.c.pass(REST.after);
  assert.ok(r.rest.resting);
  r.frame();
  r.S.resting = "soon";
  r.c.pass(REST.most * 10);
  assert.equal(r.still(), null);
  assert.equal(r.c.pending, 0);
});

test("things come back early behind the still, once in a rest", () => {
  const r = rig();
  r.frame(); r.rest.ahead();
  assert.deepEqual(r.log, ["draw 800x500"]);
  r.c.pass(REST.after + 1);
  const s = r.still();
  r.log.length = 0;
  r.rest.ahead();
  assert.deepEqual(r.log, ["redraw 800x500"]);
  assert.equal(r.still(), s);
  r.c.pass(REST.ahead + 1);
  assert.deepEqual(r.log, ["redraw 800x500", "release"]);
  assert.equal(r.size(), "1x1");
  r.rest.ahead();
  assert.equal(r.size(), "1x1", "not tried twice");
  r.frame();
  r.c.pass(r.rest.wait + 1);
  r.rest.ahead(); r.frame();
  assert.equal(r.still(), null);
  assert.equal(r.log.at(-1), "draw 800x500");
});

test("ending a rest hands the canvas back with its picture", () => {
  const idle = rig();
  idle.frame(); idle.rest.end(); idle.c.pass(REST.most);
  assert.deepEqual(idle.log, ["draw 800x500"]);
  const r = rig();
  r.frame(); r.c.pass(REST.after + 1); r.rest.end();
  assert.equal(r.still(), null);
  assert.equal(r.log.at(-1), "redraw 800x500");
  r.frame();
  assert.equal(r.c.pending, 0);
  const moved = rig();
  moved.frame(); moved.c.pass(REST.after + 1); moved.rest.stale(); moved.rest.end();
  assert.ok(moved.still(), "kept until a frame can replace it");
  moved.frame();
  assert.equal(moved.still(), null);
});

test("First Person tells when its picture rests", () => {
  const src = fs.readFileSync(new URL("../qb/fp/js/main.js", import.meta.url), "utf8");
  assert.match(src, /const endRest = restPicture\(\{ weight, app, clock, pacing, overlay,/);
  assert.match(src, /manual\(\) \{[^}]*endRest\(\);/);
  const weight = createWeight(true), app = { state: null, paused: false }, time = { manual: false };
  const pacing = { mode: "on", still: false }, H = { waiting: false, lost: false };
  const calls = [];
  weight.rest = { resting: true, ahead: () => calls.push("ahead"), end: () => calls.push("end") };
  const c = clock();
  const on = {};
  const overlay = { addEventListener(k, fn) { on[k] = fn; } };
  const end = restPicture({ weight, app, clock: time, pacing, overlay, waiting: () => H.waiting, lost: () => H.lost, win: { setTimeout: c.later, clearTimeout: c.cancel } });
  const ask = (a = {}, h = {}) => { Object.assign(app, { state: null, paused: false, loopReplay: null, replay: null }, a); Object.assign(H, { waiting: false, lost: false }, h); return weight.resting(); };
  assert.equal(ask(), true);
  assert.equal(ask({ state: {} }), false);
  assert.equal(ask({ state: {}, paused: true }), true);
  assert.equal(ask({ state: {}, paused: true }, { waiting: true }), false);
  assert.equal(ask({ state: {}, paused: true }, { lost: true }), false);
  assert.equal(ask({ state: {}, loopReplay: { paused: true } }), "soon");
  assert.equal(ask({ state: {}, loopReplay: { paused: false } }), false);
  pacing.still = true;
  assert.equal(ask({ state: {}, loopReplay: { paused: true } }), true);
  pacing.still = false;
  weight.set(false);
  assert.equal(ask({ state: {}, loopReplay: { paused: true } }), false);
  assert.equal(ask(), true, "the full picture rests too");
  time.manual = true;
  assert.equal(ask(), false);

  const button = { isConnected: true, closest: (q) => (q === "[data-start]" ? button : null) };
  const other = { closest: () => null };
  const move = (target, o = {}) => on.pointermove({ target, pointerType: "mouse", movementX: 3, movementY: 0, ...o });
  move(button, { movementX: 0 }); move(button, { pointerType: "touch" });
  c.pass(DWELL * 2);
  move(button); c.pass(DWELL / 2); move(other); c.pass(DWELL * 2);
  move(button); on.pointerdown(); c.pass(DWELL * 2);
  assert.deepEqual(calls, [], "only a mouse that stays");
  move(other); move(button); move(button); c.pass(DWELL);
  assert.deepEqual(calls, ["ahead"]);
  end();
  assert.deepEqual(calls, ["ahead", "end"]);
});
