"use strict";

// How the frame pipeline keeps lighting's GPU memory in budget
// (qb/gfx/render/lighting-memory.js, pipeline.js), without a GPU.

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const dir = path.join(__dirname, "..", "qb", "gfx", "render");
const load = (file) => import(pathToFileURL(path.join(dir, `${file}.js`)).href);
const all = Promise.all(["shared", "lighting-memory", "pipeline", "lighting-warm"].map(load))
  .then(([shared, mem, pipe, warm]) => ({ THREE: shared.THREE, mem, pipe, warm }));

const LEVELS = [
  { level: 0, scale: 1, samples: 4, ao: true, bloom: true },
  { level: 1, scale: 0.85, samples: 4, ao: true, bloom: true },
  { level: 2, scale: 0.7, samples: 4, ao: false, bloom: true },
];

// A renderer whose GPU offers these sample counts.
function fakeRenderer(counts = [8, 4, 2]) {
  let target = null;
  const gl = { RENDERBUFFER: 1, SAMPLES: 2, R11F_G11F_B10F: 3, RGBA16F: 4, DEPTH_COMPONENT24: 5, getInternalformatParameter: () => Int32Array.from(counts) };
  const r = {
    draws: [], autoClear: true,
    setRenderTarget(t) { target = t; }, getRenderTarget: () => target,
    render(s, c) { r.draws.push({ s, c, target, mat: s.children[0] && s.children[0].material }); },
    properties: { get: () => ({}) },
    extensions: { has: (n) => n === "EXT_color_buffer_float" }, getContext: () => gl,
    info: { render: { calls: 1, triangles: 1 }, reset() {} },
  };
  return r;
}
const sized = (pipe, w, h, i) => { const q = LEVELS[i]; pipe.resize(Math.round(w * q.scale), Math.round(h * q.scale), q); return pipe.target.samples; };

test("a large picture draws with two samples and stays within budget", async () => {
  const { mem } = await all;
  assert.equal(mem.sceneSamples(4, 2160, 1350), 2);
  assert.ok(28 + mem.frameMB(2160 * 1350, 4) > 130);
  assert.ok(28 + mem.frameMB(2160 * 1350, 2) < 110);
  assert.equal(mem.sceneSamples(4, 1920, 1080), 4, "a smaller picture keeps four");
  assert.equal(mem.sceneSamples(4, 1920, 1080, { bytes: 8 }), 2, "eight bytes a texel fill the budget sooner");
  for (const n of [0, 2]) assert.equal(mem.sceneSamples(n, 2160, 1350), n);
});

test("a GPU without two samples keeps what was asked", async () => {
  const { mem, pipe } = await all;
  assert.deepEqual(mem.sampleCounts(fakeRenderer([4]), 4), [4]);
  assert.equal(mem.sampleCounts({ getContext: () => ({}) }, 4), null);
  const p = pipe.createPipeline(fakeRenderer([4]));
  assert.equal(sized(p, 2160, 1350, 0), 4);
  p.dispose();
});

test("every quality level of one window keeps one sample count", async () => {
  const { mem, pipe } = await all;
  for (let w = 1700; w < 2300; w += 3) for (const first of [0, 1, 2]) {
    const choose = mem.sampleChooser(), h = Math.round(w / 1.6);
    const at = (i) => choose(4, Math.round(w * LEVELS[i].scale), Math.round(h * LEVELS[i].scale), LEVELS[i].scale);
    const n = at(first);
    for (const i of [2, 0, 1, 2, 1, 0]) assert.equal(at(i), n, `${w}x${h} from level ${first}`);
  }
  const p = pipe.createPipeline(fakeRenderer());
  assert.deepEqual([0, 1, 2, 0].map((i) => sized(p, 2160, 1350, i)), [2, 2, 2, 2]);
  assert.deepEqual([0, 2, 1].map((i) => sized(p, 1280, 800, i)), [4, 4, 4]);
  sized(p, 2160, 1350, 0);
  p.resize(1280, 800);
  assert.equal(p.target.samples, 4, "what was asked outlives a cap");
  p.dispose();
});

test("with two samples the overlay and kit.ahead still get the scene's targets", async () => {
  const { THREE, pipe, warm } = await all;
  const r = fakeRenderer(), p = pipe.createPipeline(r);
  const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(50, 1.6, 0.1, 1000);
  cam.updateMatrixWorld(true);
  const run = () => { r.draws.length = 0; let ctx; p.render(scene, cam, (a, b, c) => (ctx = c)); return { ctx, fin: r.draws[r.draws.length - 1].mat }; };
  sized(p, 1280, 800, 0);
  const four = run(), src = four.fin.fragmentShader, version = four.fin.version;
  assert.equal(four.fin.uniforms.uEdges.value, 0);
  assert.match(src, /uniform float uEdges;/);
  sized(p, 2160, 1350, 0);
  let ahead = null;
  warm.kitFor(r).ahead = (t) => { ahead = t; };
  const two = run();
  assert.equal(two.fin.uniforms.uEdges.value, 1, "the fuller edge smoothing takes over");
  assert.equal(ahead, p.target);
  assert.equal(two.ctx.color, p.target.texture);
  assert.equal(two.ctx.depth, p.target.depthTexture);
  assert.ok(two.ctx.depth && two.ctx.depth.isDepthTexture);
  assert.deepEqual([two.ctx.width, two.ctx.height], [2160, 1350]);
  assert.equal(two.fin, four.fin);
  assert.equal(two.fin.fragmentShader, src);
  assert.equal(two.fin.version, version, "a new sample count compiles nothing");
  sized(p, 1280, 800, 0);
  assert.equal(run().fin.uniforms.uEdges.value, 0);
  p.dispose();
});
