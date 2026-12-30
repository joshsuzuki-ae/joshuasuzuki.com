"use strict";

// Rain seen from raised and long-lens cameras (qb/gfx/weather/rain-high-drops.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const dir = path.join(__dirname, "..", "qb", "gfx", "weather");
const load = (file) => import(pathToFileURL(path.join(dir, file)).href);
const LOOKS = ["night-rain", "day-rain", "dusk-rain"];

async function make(name) {
  const [fall, looks] = await Promise.all([load("fall.js"), load("looks.js")]);
  const f = fall.createFall(looks.weatherFor(name));
  return { f, high: f.mesh.getObjectByName("raised rain") };
}

// Evaluates the GLSL gate for a camera `z` yards up with a vertical field
// of view of `fov` degrees.
async function gate() {
  const { RAISED } = await load("rain-high-drops.js");
  const smoothstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const run = new Function("smoothstep", "max", "cameraPosition", "projectionMatrix", `return ${RAISED};`);
  return (z, fov) => run(smoothstep, Math.max, { z }, [[0, 0], [0, 1 / Math.tan((fov * Math.PI) / 360)]]);
}

test("the helmet camera keeps its own rain; raised and long-lens cameras take the other", async () => {
  const at = await gate();
  for (const [z, fov] of [[1.85, 78], [1.85, 52], [3.3, 37], [4.4, 36]]) assert.equal(at(z, fov), 0, `${z} yd, ${fov} deg`);
  for (const [z, fov] of [[21, 50], [10.6, 40], [17, 6], [2.4, 12], [1.6, 18]]) assert.equal(at(z, fov), 1, `${z} yd, ${fov} deg`);
  let was = 0;
  for (let z = 4; z < 9; z += 0.05) { const v = at(z, 50); assert.ok(v >= was && v - was < 0.05); was = v; }
  was = 0;
  for (let fov = 40; fov > 20; fov -= 0.1) { const v = at(2, fov); assert.ok(v >= was && v - was < 0.05); was = v; }
});

test("every rain look draws raised rain with the fall's own clock and wind", async () => {
  const { RAISED } = await load("rain-high-drops.js");
  for (const name of LOOKS) {
    const { f, high } = await make(name);
    assert.ok(high, name);
    for (const k of ["uNow", "uDrift", "uShift", "uTall", "uCol"]) assert.equal(high.material.uniforms[k], f.uniforms[k], k);
    f.uniforms.uTall.value = 1;
    high.onBeforeRender({ getRenderTarget: () => ({ height: 900 }) }, null, null);
    assert.equal(f.uniforms.uTall.value, 900);
    assert.equal(high.geometry.userData.freeAfterUpload, true);
    assert.equal(high.frustumCulled, false);
    const src = high.material.vertexShader + high.material.fragmentShader;
    assert.doesNotMatch(src, /NaN|undefined|Infinity|\[object/);
    assert.equal(src.split("{").length, src.split("}").length);
    assert.ok(f.mesh.material.vertexShader.includes(RAISED) && src.includes(RAISED));
  }
  assert.equal((await make("night-snow")).high, undefined);
});

test("zooming or climbing moves no raised drop through the world", async () => {
  for (const name of LOOKS) {
    const { high } = await make(name);
    const src = high.material.vertexShader.replace(/\/\/[^\n]*/g, "");
    const made = {};
    const keep = (n, e) => { made[n] = `${made[n] || ""} ${e}`; };
    for (const [, list] of src.matchAll(/\b(?:float|vec[234])\s+([^;]+);/g)) {
      for (const [n, e = ""] of list.split(/,(?![^(]*\))/).map((x) => x.split(/=(.*)/s))) keep(n.trim(), e);
    }
    for (const [, n, e] of src.matchAll(/(?:[;{}]\s*)(\w+)(?:\.\w+)?\s*[-+*/]?=([^=;][^;]*);/g)) keep(n, e);
    const roots = (start) => {
      const out = new Set([start]);
      for (const n of out) for (const w of (made[n] || "").match(/(?<![\w.])[A-Za-z_]\w*/g) || []) out.add(w);
      return out;
    };
    const from = roots("p"), box = roots("reach");
    assert.ok(from.has("aSeed") && from.has("uNow") && from.has("reach") && from.has("cameraPosition"), name);
    for (const n of ["projectionMatrix", "uTall", "uHigh", "uPick"]) assert.ok(!from.has(n), `a drop's place follows ${n}`);
    assert.ok(box.has("aSeed"));
    for (const n of ["cameraPosition", "viewMatrix", "projectionMatrix"]) assert.ok(!box.has(n), `the size of a box follows ${n}`);
  }
});

async function cameraAt(at, to, fov) {
  const { THREE } = await load("../render/shared.js");
  const c = new THREE.PerspectiveCamera(fov, 16 / 9, 0.06, 2000);
  c.position.set(...at); c.lookAt(...to); c.updateMatrixWorld();
  return c;
}

test("only the boxes a camera can show are drawn, and none at eye level", async () => {
  const { boxesFor } = await load("rain-high-drops.js");
  const { high } = await make("night-rain");
  const r = { getRenderTarget: () => ({ height: 900 }) };
  high.onBeforeRender(r, null, await cameraAt([27, 40, 1.85], [27, 80, 1], 60));
  assert.equal(high.geometry.instanceCount, 0);
  const wide = boxesFor(await cameraAt([-21, 60, 18], [30, 68, 1], 50)), long = boxesFor(await cameraAt([-21, 60, 18], [30, 68, 1], 6));
  assert.ok(long[1] < wide[1] && long[0] < wide[0]);
  high.onBeforeRender(r, null, await cameraAt([27, 37, 21], [27, 72, 0], 50));
  const n = high.geometry.instanceCount;
  assert.ok(n > 0 && n < high.material.uniforms.tSeed.value.image.data.length / 4);
});

test("lower quality draws fewer drops, and disposing frees them", async () => {
  const { f, high } = await make("day-rain");
  const g = high.geometry, full = g.instanceCount;
  f.quality(2);
  assert.ok(g.instanceCount > 0 && g.instanceCount < full);
  f.quality(0);
  assert.equal(g.instanceCount, full);
  let freed = 0;
  for (const x of [g, high.material, high.material.uniforms.tSeed.value]) x.addEventListener("dispose", () => freed++);
  f.dispose();
  assert.equal(freed, 3);
});
