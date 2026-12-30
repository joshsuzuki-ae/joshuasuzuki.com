// The best quality level of the new renderer draws a little under full
// size on dense displays (qb/gfx/perf/frame.js).

import test from "node:test";
import assert from "node:assert/strict";
import { DENSE, drawnScale } from "../qb/gfx/perf/frame.js";
import { createWorld, LEVELS } from "../qb/gfx/render/world.js";
import { sampleChooser, sceneSamples } from "../qb/gfx/render/lighting-memory.js";

const [best, ...lower] = LEVELS;
const WINDOWS = [[800, 600], [1280, 720], [1440, 900], [1512, 982], [1728, 1117], [1920, 1080], [2560, 1440], [900, 1400]];
const RATIOS = [0.75, 1, 1.05, 1.1, 1.25, 1.5, 1.75, 2];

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

test("a laptop's dense display draws the best level a little under full size", () => {
  assert.equal(drawnScale(best, 1440, 900, 1.5), DENSE.least);
  assert.ok(DENSE.least >= 0.85 && DENSE.least < 1, "a small trim only");
});

test("ordinary displays, small windows and lower levels keep their size", () => {
  for (const [w, h] of WINDOWS) {
    for (const r of [0.75, 1]) assert.equal(drawnScale(best, w, h, r), best.scale, `${w}x${h} at ${r}`);
    for (const L of lower) for (const r of RATIOS) assert.equal(drawnScale(L, w, h, r), L.scale);
  }
  assert.equal(drawnScale(best, 3840, 2160, 1), 1, "however large");
  assert.equal(drawnScale(best, 800, 600, 1.5), 1);
  assert.equal(drawnScale(best, 1, 1, 2), 1);
  assert.equal(drawnScale(best, 1440, 900, NaN), 1);
});

test("the trim stays between one pixel per CSS pixel and the next level down", () => {
  for (const [w, h] of WINDOWS) for (const r of RATIOS) {
    const k = drawnScale(best, w, h, r);
    assert.ok(k >= DENSE.least && k <= best.scale, `${w}x${h} at ${r}: ${k}`);
    assert.ok(k > lower[0].scale, "the best level draws more than the next");
    if (r > 1) assert.ok(k * r >= 1 - 1e-9, `${w}x${h} at ${r}: ${k}`);
  }
  // Growing a window never shrinks the picture drawn for it.
  let was = 0;
  for (let w = 1000; w <= 2000; w += 10) {
    const h = w / 1.6, px = w * h * (1.5 * drawnScale(best, w, h, 1.5)) ** 2;
    assert.ok(px >= was - 1e-3, `${w}: ${px} after ${was}`);
    was = px;
  }
});

test("the sample count is the full size's and holds across levels", () => {
  for (let w = 1100; w < 1700; w += 3) for (const first of [0, 1, 2]) {
    const h = Math.round(w / 1.6), choose = sampleChooser();
    const at = (i) => { const k = drawnScale(LEVELS[i], w, h, 1.5); return choose(4, Math.round(w * 1.5 * k), Math.round(h * 1.5 * k), k); };
    const n = at(first);
    for (const i of [2, 0, 1, 2, 1, 0]) assert.equal(at(i), n, `${w}x${h} from level ${first}`);
  }
  const k = drawnScale(best, 1440, 900, 1.5);
  assert.equal(sceneSamples(4, Math.round(2160 * k), Math.round(1350 * k), { scale: k }), 2);
});

test("the world draws at that size and reports it", async (t) => {
  t.mock.method(console, "warn", () => {});
  const canvas = stubCanvas(), world = createWorld(canvas);
  const size = () => { const s = world.stats(); return [s.width, s.height, s.scale]; };
  try {
    assert.equal(world.stats().scale, 1);
    world.resize(1440, 900, 1.5);
    const k = DENSE.least;
    assert.deepEqual(size(), [Math.round(2160 * k), Math.round(1350 * k), k]);
    assert.deepEqual([canvas.width, canvas.height], size().slice(0, 2));
    assert.equal(best.scale, 1, "the shared table is left alone");
    world.setQuality(1);
    assert.deepEqual(size(), [Math.round(2160 * 0.85), Math.round(1350 * 0.85), 0.85]);
    world.setQuality(0);
    assert.equal(size()[2], k);
    world.resize(1440, 900, 1);
    assert.deepEqual(size(), [1440, 900, 1]);
  } finally { await world.dispose(); }
});
