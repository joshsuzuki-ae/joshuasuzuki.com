"use strict";

// Wind you can see: driven clouds, gusts over the turf and blown flecks.

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const dir = path.join(__dirname, "..", "qb", "gfx", "weather");
const load = (file) => import(pathToFileURL(path.join(dir, file)).href);

async function ctxFor(name, more = {}) {
  const [looks, spec, inputs, shared] = await Promise.all(["looks.js", "spec.js", "inputs.js", "../render/shared.js"].map(load));
  const { THREE } = shared, L = looks.weatherFor(name), W = inputs.createWeatherInputs(spec.specFor(L, name));
  const noise = new THREE.Texture();
  const uniforms = { ...W.uniforms, tWxN: { value: noise }, tWxSky: { value: new THREE.Texture() }, uWxSky: { value: new THREE.Vector4() } };
  return { L, W, noise, uniforms, parts: {}, precipitation: true, blow: (t, w) => inputs.blowInputs(W, t, w), ...more };
}

test("wet turf keeps the gust code it had", async () => {
  const { gustGlsl } = await load("inputs-wind.js");
  const was = gustGlsl({ kind: "clear" });
  assert.ok(was.includes("t = uWxGust.x * (4.0 + uWxAir.w);"));
  assert.equal(gustGlsl({ kind: "rain", wet: 1 }), was);
  assert.equal(gustGlsl({ kind: "wind", wet: 1 }), was);
  assert.notEqual(gustGlsl({ kind: "wind", wet: 0 }), was);
});

test("gusts run on without jumping when the wind changes", async () => {
  const c = await ctxFor("day-wind"), g = c.W.uniforms.uWxGust.value;
  c.blow(10, { x: 9, y: 0 }); c.blow(10.05, { x: 9, y: 0 });
  const was = g.w;
  c.blow(10.05, { x: 0, y: 12 });
  assert.equal(g.w, was);
  assert.equal(c.W.wind.speed, 12);
  assert.deepEqual(c.W.uniforms.uWxAir.value.toArray().filter((_, i) => i !== 2), [0, 1, 12]);
  c.blow(10.1, { x: 0, y: 12 });
  assert.ok(g.w > was);
});

test("only windy looks draw gusts, and none under the vision cone", async () => {
  const { effect } = await load("wind.js");
  for (const n of ["night", "day-rain", "night-snow"]) assert.equal(effect(await ctxFor(n)), null);
  for (const n of ["day-wind", "dusk-wind", "night-wind"]) {
    const c = await ctxFor(n), e = effect(c);
    const gusts = e.object.getObjectByName("wind gusts"), motes = e.object.getObjectByName("wind motes");
    assert.equal(!!e.object.getObjectByName("wind clouds"), n === "night-wind");
    e.object.traverse((o) => {
      if (!o.material) return;
      assert.doesNotMatch(o.material.vertexShader + o.material.fragmentShader, /NaN|undefined|Infinity/);
      assert.equal(o.geometry.userData.freeAfterUpload, true);
    });
    c.blow(1, { x: 8, y: 0 });
    e.update({});
    assert.ok(gusts.visible && motes.visible);
    e.update({ vision: { v: {} } });
    assert.ok(!gusts.visible && !motes.visible);
    e.quality(2); e.update({});
    assert.ok(gusts.visible && !motes.visible);
  }
  const dry = effect(await ctxFor("day-wind", { precipitation: false }));
  assert.equal(dry.object.getObjectByName("wind motes"), undefined);
});

test("a windy look with wet turf draws no gust fronts", async () => {
  const { effect } = await load("wind.js");
  const c = await ctxFor("day-wind");
  assert.equal(effect({ ...c, W: { ...c.W, wet: 1 } }), null);
});
