// The lighter picture's resolution, post passes, shadows and ladder
// (qb/gfx/weight/pipeline.js, perf/frame.js, render/pipeline-lean*.js),
// built without a GPU.

import test from "node:test";
import assert from "node:assert/strict";
import { LEAN, drawnScale, keptShare } from "../qb/gfx/perf/frame.js";
import { createWorld, LEVELS } from "../qb/gfx/render/world.js";
import { LADDER, BUILT, LEAN_ANISO, levelFor, hooks } from "../qb/gfx/weight/pipeline.js";
import { THREE, CENTER_X, MID_Y, BAKED_SHADOW } from "../qb/gfx/render/shared.js";
import { bakedSize, leanBakedSize, LEAN_BAKED, sampleCap } from "../qb/gfx/render/lighting-memory.js";
import { createPipeline } from "../qb/gfx/render/pipeline.js";
import { leanChain, leanSharp, aoShare, LENS_REST } from "../qb/gfx/render/pipeline-lean.js";
import * as passes from "../qb/gfx/render/pipeline-passes.js";
import * as lean from "../qb/gfx/render/pipeline-lean-passes.js";
import { createLighting, LOOK } from "../qb/gfx/render/lighting.js";
import { kitFor } from "../qb/gfx/render/lighting-warm.js";
import { createWeight, FULL } from "../qb/js/gameday/weight.js";

const WINDOWS = [[800, 600], [1280, 720], [1440, 900], [1512, 982], [1728, 1117], [1920, 1080], [2560, 1440], [900, 1400]];
const RATIOS = [0.75, 1, 1.1, 1.25, 1.5, 2];
const ratioFor = (w, h, dpr) => Math.min(dpr, Math.max(1, Math.sqrt(4.2e6 / (w * h))));
const scaleOf = (i, w, h, r) => drawnScale(levelFor(LEVELS[i], true), w, h, r);

function fakeRenderer(counts = [8, 4, 2]) {
  let target = null;
  const gl = { RENDERBUFFER: 1, SAMPLES: 2, R11F_G11F_B10F: 3, RGBA16F: 4, DEPTH_COMPONENT24: 5, getInternalformatParameter: () => Int32Array.from(counts), flush() { r.flushed++; } };
  const r = {
    draws: [], flushed: 0, autoClear: true,
    initTexture() {}, setRenderTargetTextures() {}, setRenderTarget(t) { target = t; }, getRenderTarget: () => target, clear() {},
    render(s, c) { r.draws.push({ s, c, target, mat: s.children[0] && s.children[0].material }); },
    async readRenderTargetPixelsAsync(t, x, y, w, h, out) { out.fill(255); return out; },
    getClearAlpha: () => 1, getClearColor: (c) => c, setClearColor() {}, properties: { get: () => ({}) },
    extensions: { has: (n) => n === "EXT_color_buffer_float" }, getContext: () => gl,
    info: { render: { calls: 1, triangles: 1 }, reset() {} },
  };
  return r;
}

function stubCanvas() {
  const canvas = { width: 64, height: 64, style: {}, addEventListener() {}, removeEventListener() {}, getContext: () => context };
  const params = { VERSION: "WebGL 2.0", SHADING_LANGUAGE_VERSION: "WebGL GLSL ES 3.00", SCISSOR_BOX: [0, 0, 64, 64], VIEWPORT: [0, 0, 64, 64] };
  const context = new Proxy({
    canvas,
    getParameter: (p) => params[p] ?? 4096,
    getExtension: () => null,
    getSupportedExtensions: () => [],
    getContextAttributes: () => ({ alpha: false }),
    getShaderPrecisionFormat: () => ({ precision: 23 }),
    getProgramParameter: () => 0,
    getProgramInfoLog: () => "",
    getShaderInfoLog: () => "",
    getError: () => 0,
    isContextLost: () => false,
  }, { get: (o, k) => (k in o ? o[k] : /^[A-Z_0-9]+$/.test(k) ? k : () => ({})) });
  return canvas;
}

function stage(r = fakeRenderer()) {
  const pipe = createPipeline(r), scene = new THREE.Scene();
  const cam = new THREE.PerspectiveCamera(14, 1.6, 0.3, 1200);
  cam.position.set(-20, 40, 14); cam.lookAt(26, 50, 1); cam.updateMatrixWorld(true);
  let now = 1;
  const run = (fr = {}) => {
    r.draws.length = 0; now += 1 / 60;
    let ctx;
    pipe.frame({ now, ...fr }, cam);
    pipe.render(scene, cam, (a, b, c) => (ctx = c));
    const draws = r.draws.slice(), find = (u) => draws.filter((d) => d.mat && d.mat.uniforms && d.mat.uniforms[u]);
    return { ctx, fin: r.draws[r.draws.length - 1].mat, find, post: r.draws.slice(1).map((d) => d.target).filter(Boolean) };
  };
  const size = (w, h, i, on, kept = 1) => { const L = levelFor(LEVELS[i], on); if (L.lean) L.lean.kept = kept; pipe.resize(w, h, L); return pipe.target; };
  return { r, pipe, scene, cam, run, size };
}
const REPLAY = { replay: true, focus: [26, 50] };
const freed = (o) => { const n = { n: 0 }; o.addEventListener("dispose", () => n.n++); return n; };

test("the full picture keeps its own levels", () => {
  for (const L of LEVELS) assert.equal(levelFor(L, false), L);
  for (const L of LEVELS) {
    const Q = levelFor(L, true);
    assert.equal(Q.near, L.near); assert.equal(Q.turf, L.turf); assert.equal(Q.level, L.level);
    assert.ok(Q.shadow <= L.shadow && Q.shadow >= 768, "players keep their shadows");
    assert.equal(Q.ao, L.ao);
  }
  assert.equal(LADDER.length, LEVELS.length);
  assert.equal(LEVELS[0].lean, undefined);
});

test("dense displays draw fewer pixels and 1x displays keep theirs", () => {
  const r = ratioFor(1440, 900, 2), full = drawnScale(LEVELS[0], 1440, 900, r);
  assert.ok(Math.abs(scaleOf(0, 1440, 900, r) / full - LEAN.keep) < 1e-9);
  for (const [w, h] of WINDOWS) {
    for (const i of [0, 1, 2]) assert.equal(scaleOf(i, w, h, 1), LEVELS[i].scale, `${w}x${h} at 1x, level ${i}`);
    for (const dpr of RATIOS) {
      const q = ratioFor(w, h, dpr), k = [0, 1, 2].map((i) => scaleOf(i, w, h, q));
      k.forEach((v, i) => assert.ok(v <= drawnScale(LEVELS[i], w, h, q) + 1e-12, `${w}x${h}@${q} level ${i}`));
      assert.ok(k[0] > k[1] && k[1] > k[2], `${w}x${h}@${q}: each level draws less`);
      if (q > 1) {
        assert.ok(k[0] * q >= 1 - 1e-9, "never under one pixel per CSS pixel");
        assert.ok(k[0] * q >= Math.min(LEAN.floor, drawnScale(LEVELS[0], w, h, q) * q) - 1e-9 || w * h > 2e6);
      }
    }
  }
  assert.ok(Number.isFinite(scaleOf(0, 1440, 900, NaN)));
  assert.ok(Math.abs(keptShare(levelFor(LEVELS[0], true), scaleOf(0, 1440, 900, r), 1440, 900, r) - LEAN.keep) < 1e-9);
});

test("a world that starts lighter holds two samples across every switch", () => {
  const cap = sampleCap([8, 4, 2]);
  assert.deepEqual([cap(4, 2), cap(4, undefined), cap(0, 2)], [2, 2, 0]);
  const none = sampleCap([8, 4, 2]);
  assert.deepEqual([none(4, undefined), none(4, 2)], [4, 4]);
  assert.equal(sampleCap([4])(4, 2), 4, "a GPU without two samples keeps four");
  const s = stage();
  assert.equal(s.size(1280, 800, 0, true).samples, 2);
  assert.equal(s.size(1280, 800, 0, false).samples, 2);
  assert.equal(s.size(1000, 600, 2, true).samples, 2);
  s.pipe.dispose();
});

test("the lighter passes are sound and compile once for every level", () => {
  const srcs = [lean.leanAo(passes.AO), lean.LEAN_BLUR, lean.LEAN_FIRST, lean.LEAN_DOWN, lean.LEAN_UP, lean.leanLens(passes.LENS), lean.leanFinal(passes.FINAL)];
  for (const src of srcs) {
    assert.doesNotMatch(src, /NaN|undefined|Infinity/);
    assert.equal(src.split("{").length, src.split("}").length);
    assert.equal(src.split("(").length, src.split(")").length);
  }
  assert.throws(() => lean.swap("abc", "x", "y"));
  const s = stage();
  s.size(1200, 750, 0, true);
  const a = s.run();
  s.size(1080, 675, 1, true);
  const b = s.run();
  s.size(960, 600, 2, true);
  const c = s.run(REPLAY);
  assert.equal(a.fin, b.fin); assert.equal(a.fin, c.fin);
  assert.equal(a.find("uGrid")[0].mat, b.find("uGrid")[0].mat);
  assert.equal(c.find("uUp").length, 0);
  assert.equal(c.find("uLens").length, 0);
  assert.equal(c.fin.uniforms.uAo.value, 0);
  assert.equal(c.fin.uniforms.tAo.value, s.pipe.target.texture);
  s.pipe.dispose();
});

test("the lighter passes take less memory and hand the overlay the scene", () => {
  const area = (o) => [...new Set(o.post)].reduce((n, t) => n + t.width * t.height, 0);
  const s = stage();
  s.size(1600, 1000, 0, false);
  const full = s.run(REPLAY), fullMat = full.fin;
  const gone = [...new Set(full.post)].filter((t) => t.width > 1).map(freed);
  s.size(1600, 1000, 0, true, 0.8);
  assert.ok(gone.every((g) => g.n === 1), "the full targets are freed");
  const o = s.run(REPLAY);
  assert.ok(area(o) < area(full) * 0.5);
  assert.notEqual(o.fin, fullMat);
  assert.equal(full.post.length, 17);
  assert.equal(o.post.length, 8, "fewer passes");
  const mix = o.find("uMix");
  assert.equal(mix.length, 1);
  assert.equal(mix[0].target.width, 400);
  assert.equal(o.fin.uniforms.tBloom.value, mix[0].target.texture);
  assert.equal(o.fin.uniforms.tAo.value, o.post[1].texture);
  const local = o.post.find((t) => t.texture === o.fin.uniforms.tLocal.value);
  assert.equal(local.width, full.find("uGain")[0].target.width, "local contrast reads the same scale as before");
  assert.equal(o.post.filter((t) => t === local).length, 1, "and nothing is added onto it");
  assert.equal(o.find("uMeter")[0].mat.uniforms.tSrc.value.image.width, 25);
  assert.equal(o.ctx.color, s.pipe.target.texture); assert.equal(o.ctx.depth, s.pipe.target.depthTexture);
  assert.ok(o.fin.uniforms.uSharp.value > 0.5);
  const mine = [...new Set(o.post)].filter((t) => t.width > 1).map(freed);
  s.size(1600, 1000, 0, false);
  assert.ok(mine.every((g) => g.n >= 1));
  const back = s.run(REPLAY);
  assert.equal(back.fin, fullMat);
  assert.equal(back.fin.uniforms.uSharp.value, 0.5);
  assert.equal(back.find("uGain").at(-1).mat.uniforms.uGain.value, 0.8);
  // Tiny windows still draw.
  s.size(12, 12, 0, true);
  assert.equal(s.run().fin.uniforms.uBloom.value, 0);
  s.pipe.dispose();
});

test("each lighter frame is handed to the GPU as it is done", () => {
  const s = stage();
  s.size(800, 500, 0, false); s.run();
  assert.equal(s.r.flushed, 0, "the full picture is left alone");
  for (const i of [0, 1, 2]) { s.size(800, 500, i, true); s.run(); }
  assert.equal(s.r.flushed, 3);
  s.size(800, 500, 0, false); s.run();
  assert.equal(s.r.flushed, 3);
  s.pipe.dispose();
});

test("the shorter bloom chain keeps the full chain's weight", () => {
  const c = leanChain(1600, 1000);
  assert.deepEqual(c.steps.map((t) => t.w), [400, 100, 25]);
  for (const [w, h] of [[1600, 1000], [400, 300], [200, 150], [100, 70], [50, 30]]) {
    const k = leanChain(w, h);
    let n = 0, whole = 0;
    for (let x = w >> 1, y = h >> 1; n < 6 && x > 4 && y > 4; n++, x >>= 1, y >>= 1) whole += 0.8 ** n;
    assert.ok(k.steps.length >= 1 && k.steps.length <= 3);
    assert.equal(k.steps.at(-1).at, n - 1, "exposure meters the same scale");
    assert.ok(Math.abs((1 + k.gain[0] + k.gain[1]) / k.sum - whole / 3.7) < 1e-9, `${w}x${h}`);
  }
  assert.equal(leanSharp(0.5, 1), 0.5);
  assert.ok(Math.abs(leanSharp(0.5, 0.8) - 0.9) < 1e-9);
  assert.ok(leanSharp(0.8, 0.5) <= 1.05);
  assert.equal(leanSharp(1.2, 0.8), 1.2);
});

test("occlusion rests under a high, wide camera only", () => {
  const s = stage();
  s.size(800, 500, 0, true);
  assert.equal(aoShare(s.cam), 1, "a long lens keeps it");
  const look = (z, fov, pitch) => {
    s.cam.fov = fov; s.cam.updateProjectionMatrix();
    s.cam.up.set(0, 0, 1); s.cam.position.set(26, 10, z); s.cam.lookAt(26, 10 + Math.cos(pitch), z - Math.sin(pitch)); s.cam.updateMatrixWorld(true);
  };
  look(2, 64, 0.1);
  assert.equal(s.run().find("uGrid").length, 1);
  look(11, 40, 0.56);
  const mid = aoShare(s.cam);
  assert.ok(mid > 0 && mid < 1, "it fades");
  look(18, 40, 0.56);
  const o = s.run(REPLAY);
  assert.equal(o.find("uGrid").length, 0);
  assert.equal(o.fin.uniforms.uAo.value, 0);
  look(2, 64, 0.1);
  assert.ok(s.run().fin.uniforms.uAo.value > 0);
  s.size(800, 500, 0, false); look(18, 40, 0.56);
  assert.equal(s.run().find("uUp").length, 1, "the full picture keeps it");
  s.pipe.dispose();
});

test("anisotropic filtering is held to eight taps while lighter", () => {
  const ANISO = 0x84fe, T2 = 0x0de1, got = new Map(), dead = new Set();
  let bound = null;
  const proto = { texParameterf(t, n, v) { got.set(bound, [n, v]); }, getParameter: () => bound, isContextLost: () => false, isTexture: (t) => !dead.has(t) };
  const gl = Object.create(proto);
  const renderer = { getContext: () => gl, state: { bindTexture(t, x) { bound = x; }, unbindTexture() { bound = null; } } };
  const put = (t, v) => { bound = t; gl.texParameterf(T2, ANISO, v); bound = null; };
  const weight = createWeight(true), H = hooks({ renderer, weight, aniso: 16 });
  const a = {}, b = {}, c = {};
  put(a, 16); put(b, 4); put(c, 16);
  assert.equal(got.get(a)[1], LEAN_ANISO); assert.equal(got.get(b)[1], 4);
  dead.add(c); got.delete(c);
  weight.set(false);
  assert.equal(got.get(a)[1], 16); assert.equal(got.has(c), false);
  weight.set(true);
  assert.equal(got.get(a)[1], LEAN_ANISO);
  put(a, 16);
  assert.equal(got.get(a)[1], LEAN_ANISO, "a redrawn texture stays held");
  H.dispose();
  assert.equal(gl.texParameterf, proto.texParameterf);
  hooks({ renderer, weight: FULL, aniso: 16 }).dispose();
  assert.equal(Object.hasOwn(gl, "texParameterf"), false);
});

test("the lens target is let go some seconds after a replay", () => {
  for (const on of [false, true]) {
    const s = stage();
    s.size(800, 500, 0, on);
    s.run();
    const t = s.run(REPLAY).find("uLens")[0].target, g = freed(t);
    for (let i = 0; i < 60; i++) s.run();
    assert.equal(g.n, 0, "kept across a cut");
    assert.equal(s.run(REPLAY).find("uLens")[0].target, t);
    for (let i = 0; i < LENS_REST * 60 + 5; i++) s.run();
    assert.equal(g.n, 1);
    assert.notEqual(s.run(REPLAY).find("uLens")[0].target, t);
    s.pipe.dispose();
  }
});

test("a stadium built lighter bakes smaller shadow maps", () => {
  const box = { left: -110, right: 110, bottom: -90, top: 90 };
  const [w, h] = leanBakedSize(box), [fw, fh] = bakedSize(box);
  assert.ok(w * h <= LEAN_BAKED.most && w * h < (fw * fh) / 2);
  const bake = (on, look = {}) => {
    const r = fakeRenderer(), scene = new THREE.Scene(), weight = createWeight(on);
    const H = hooks({ renderer: r, weight, levels: LEVELS, level: 0 });
    H.loaded();
    const light = createLighting(r, scene, { sky: new THREE.Texture() }, { ...LOOK, ...look });
    H.part("light", { light });
    const shell = new THREE.Mesh(new THREE.BoxGeometry(200, 260, 60), new THREE.MeshBasicMaterial());
    shell.position.set(CENTER_X, MID_Y, 30); shell.layers.enable(BAKED_SHADOW);
    scene.add(shell);
    light.bake();
    const out = { baked: light.U.uBaked.value.image.width, ground: light.U.uGxGround.value.image.width, live: light.sun.shadow.mapSize.x };
    light.dispose();
    return out;
  };
  const full = bake(false), lite = bake(true);
  assert.ok(lite.baked < full.baked);
  assert.equal(full.live, 2048); assert.equal(lite.live, LADDER[0].shadow);
  const night = { rig: { stadiumShadow: false, shadow: 0.85, softness: 1.2, skyAvg: [0.12, 0.135, 0.17], floods: { banks: [{ yaw: -0.5, elev: 0.77, power: 1.9 }, { yaw: 2.5, elev: 0.8, power: 1.4 }], shadows: 1 } } };
  assert.equal(bake(false, night).ground, 1024);
  assert.equal(bake(true, night).ground, BUILT.cross);
  const r = fakeRenderer();
  hooks({ renderer: r, weight: FULL }).loaded();
  assert.equal(kitFor(r).lean, null);
});

test("the world follows the switch at once", async (t) => {
  t.mock.method(console, "warn", () => {});
  const weight = createWeight(true), world = createWorld(stubCanvas(), { weight });
  try {
    world.resize(1440, 900, 1.5);
    assert.equal(world.stats().scale, scaleOf(0, 1440, 900, 1.5));
    assert.equal(world.stats().shadow, LADDER[0].shadow);
    weight.set(false);
    assert.equal(world.stats().scale, drawnScale(LEVELS[0], 1440, 900, 1.5));
    assert.equal(world.stats().shadow, 2048);
    weight.set(true);
    world.setQuality(2);
    assert.equal(world.stats().scale, scaleOf(2, 1440, 900, 1.5));
    assert.equal(world.stats().shadow, LADDER[2].shadow);
  } finally { await world.dispose(); }
});
