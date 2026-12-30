"use strict";

// Falling snow (qb/gfx/weather/fall-snow.js, snowfall-flake.js, snowfall-high.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const dir = path.join(__dirname, "..", "qb", "gfx", "weather");
const load = (file) => import(pathToFileURL(path.join(dir, file)).href);
const LOOKS = ["night-snow", "day-snow", "dusk-snow"];
const KIT = ["uNow", "uDrift", "uShift", "uTall", "uCol"];

async function make(name) {
  const [fall, looks] = await Promise.all([load("fall.js"), load("looks.js")]);
  const L = looks.weatherFor(name), f = fall.createFall(L);
  return { L, f, high: f.mesh.getObjectByName("raised snow") };
}

// What each local of a shader is made from.
function rootsIn(src) {
  src = src.replace(/\/\/[^\n]*/g, "");
  const made = {};
  const keep = (n, e) => { made[n] = `${made[n] || ""} ${e}`; };
  for (const [, list] of src.matchAll(/\b(?:float|vec[234])\s+([^;]+);/g)) {
    for (const [n, e = ""] of list.split(/,(?![^(]*\))/).map((x) => x.split(/=(.*)/s))) keep(n.trim(), e);
  }
  for (const [, n, e] of src.matchAll(/(?:[;{}]\s*)(\w+)(?:\.\w+)?\s*[-+*/]?=([^=;][^;]*);/g)) keep(n, e);
  return (start) => {
    const out = new Set([start]);
    for (const n of out) for (const w of (made[n] || "").match(/(?<![\w.])[A-Za-z_]\w*/g) || []) out.add(w);
    return out;
  };
}

test("every snow look keeps its drops' color and opacity and the shared uniforms", async () => {
  const { lookOf } = await load("snowfall-flake.js");
  for (const name of LOOKS) {
    const { L, f, high } = await make(name);
    assert.deepEqual(Object.keys(f.uniforms).sort(), [...KIT].sort(), name);
    assert.deepEqual(f.uniforms.uCol.value.toArray(), [...L.drops.col, L.drops.alpha], name);
    const K = lookOf(L);
    assert.ok(K.gain >= 0.9 && K.gain <= 1.25 && K.light >= 0.9 && K.light <= 1.3, name);
    assert.ok(high, name);
    for (const m of [f.mesh, high]) {
      for (const k of KIT) assert.equal(m.material.uniforms[k], f.uniforms[k], k);
      assert.equal(m.geometry.userData.freeAfterUpload, true);
      const src = m.material.vertexShader + m.material.fragmentShader;
      assert.doesNotMatch(src, /NaN|undefined|Infinity|\[object/);
      assert.equal(src.split("{").length, src.split("}").length);
    }
    assert.equal(high.material.uniforms.uGust, f.mesh.material.uniforms.uGust);
    f.uniforms.uTall.value = 1;
    high.onBeforeRender({ getRenderTarget: () => ({ height: 900 }) }, null, null);
    assert.equal(f.uniforms.uTall.value, 900);
    f.dispose();
  }
  assert.equal((await make("day-rain")).high, undefined);
});

test("zooming or climbing moves no flake through the world", async () => {
  for (const name of LOOKS) {
    const { f, high } = await make(name);
    for (const m of [f.mesh, high]) {
      const roots = rootsIn(m.material.vertexShader), from = roots("p"), box = roots("reach");
      for (const n of ["aSeed", "uNow", "reach", "uGust"]) assert.ok(from.has(n), `${name} ${n}`);
      for (const n of ["projectionMatrix", "uTall", "uHigh", "uPick"]) assert.ok(!from.has(n), `a flake's place follows ${n}`);
      assert.ok(box.has("aSeed"));
      for (const n of ["cameraPosition", "viewMatrix", "projectionMatrix"]) assert.ok(!box.has(n), `the size of a box follows ${n}`);
    }
  }
});

test("gusts come and go smoothly and a change of wind moves nothing at once", async () => {
  const { gustAt } = await load("snowfall-flake.js");
  let lo = 1, hi = 0, was = gustAt(0);
  for (let t = 0; t < 60; t += 1 / 60) {
    const g = gustAt(t);
    assert.ok(g >= 0 && g <= 1 && Math.abs(g - was) < 0.05);
    lo = Math.min(lo, g); hi = Math.max(hi, g); was = g;
  }
  assert.ok(lo < 0.2 && hi > 0.8);
  const { f } = await make("day-snow"), G = f.mesh.material.uniforms.uGust.value;
  for (let i = 0; i <= 120; i++) f.move(10 + i / 60, { x: 6, y: 2 });
  const held = G.toArray();
  assert.ok(Math.hypot(held[0], held[1]) > 0);
  f.move(12, { x: -8, y: 0 });
  assert.deepEqual(G.toArray(), held);
  f.move(12.1, null);
  assert.ok(G.toArray().every(Number.isFinite));
});

test("only raised and long-lens cameras draw the far flakes", async () => {
  const { THREE } = await load("../render/shared.js");
  const at = (from, to, fov) => { const c = new THREE.PerspectiveCamera(fov, 16 / 9, 0.06, 2000); c.position.set(...from); c.lookAt(...to); c.updateMatrixWorld(); return c; };
  const { f, high } = await make("night-snow"), g = high.geometry, r = { getRenderTarget: () => ({ height: 900 }) };
  const full = g.instanceCount;
  f.quality(2);
  assert.ok(g.instanceCount > 0 && g.instanceCount < full);
  f.quality(0);
  assert.equal(g.instanceCount, full);
  high.onBeforeRender(r, null, at([27, 40, 1.85], [27, 80, 1], 60));
  assert.equal(g.instanceCount, 0);
  high.onBeforeRender(r, null, at([27, 37, 21], [27, 72, 0], 50));
  assert.ok(g.instanceCount > 0 && g.instanceCount < full);
  high.onBeforeRender(r, null, at([-4, 48, 3], [30, 65, 1], 14));
  assert.ok(g.instanceCount > 0);
  let freed = 0;
  for (const x of [g, high.material, high.material.uniforms.tSeed.value, f.mesh.geometry, f.mesh.material]) x.addEventListener("dispose", () => freed++);
  f.dispose();
  assert.equal(freed, 5);
});
