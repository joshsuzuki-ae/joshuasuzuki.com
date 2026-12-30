"use strict";

// What lighting leaves out under a rig without stadium shade
// (qb/gfx/render/lighting-night.js, lighting-shadows.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const gfx = path.join(__dirname, "..", "qb", "gfx");
const load = (file) => import(pathToFileURL(path.join(gfx, file)).href);

let mods;
async function all() {
  if (mods) return mods;
  const [shared, lighting, rig, night, shadows, turf] = await Promise.all(
    ["render/shared", "render/lighting", "render/lighting-rig", "render/lighting-night", "render/lighting-shadows", "turf/ground"].map((f) => load(`${f}.js`))
  );
  return (mods = { ...shared, lighting, rig, night, shadows, turf });
}

function fakeRenderer() {
  let target = null;
  return {
    autoClear: true,
    initTexture() {}, setRenderTargetTextures() {}, setRenderTarget(t) { target = t; }, getRenderTarget: () => target, clear() {}, render() {},
    readRenderTargetPixels() {}, async readRenderTargetPixelsAsync(t, x, y, w, h, out) { out.fill(255); return out; },
    getClearAlpha: () => 1, getClearColor: (c) => c, setClearColor() {}, properties: { get: () => ({}) },
    extensions: { has: () => false }, getContext: () => ({}), info: { render: { calls: 1, triangles: 1 }, reset() {} },
  };
}

const NIGHT = {
  stadiumShadow: false, shadow: 0.85, softness: 1.2, pool: 0.4, key: { stands: 0, screen: 0 },
  floods: { banks: [{ yaw: -0.56, elev: 0.77, power: 1.9 }, { yaw: -2.55, elev: 0.8, power: 1.4 }, { yaw: 0.6, elev: 0.8, power: 1.4 }], spill: [1.7, 1.8, 2.1] },
};
const OVERCAST = { stadiumShadow: false, overcast: 1, shadow: 0.5, softness: 3 };

function build(m, look = {}) {
  const scene = new m.THREE.Scene();
  const light = m.lighting.createLighting(fakeRenderer(), scene, { sky: new m.THREE.Texture() }, { ...m.lighting.LOOK, ...look });
  return { scene, light };
}
function shaderOf(m, mat) {
  const lib = m.THREE.ShaderLib.standard;
  const sh = { vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader, uniforms: {} };
  mat.onBeforeCompile(sh, null);
  return sh;
}

// A blade material that adds the ground map to its vertex shader after
// shade(), as turf does.
function blade(m, look) {
  const { scene, light } = build(m, look);
  const mat = light.std({}, { tag: "sward", role: "field", body: "", ownFloods: true });
  const before = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    before.call(mat, sh, r);
    sh.vertexShader = sh.vertexShader.replace("#include <shadowmap_pars_vertex>", () => `#include <shadowmap_pars_vertex>\n${m.turf.SHADE_AT_VERTEX}`);
  };
  light.finish(scene);
  return { light, mat, sh: shaderOf(m, mat) };
}
const readsMap = (src) => /texture\w*\(\s*uGxGround/.test(src);

test("blades skip the ground map where no stadium shade is baked", async () => {
  const m = await all();
  for (const rig of [NIGHT, OVERCAST]) {
    const { sh } = blade(m, { rig, hook: { key: "wx-test", edit() {} } });
    assert.match(sh.vertexShader, /vec3 gxGround\(vec2 p\) \{ return vec3\(1\.0\); \}/);
    assert.ok(!readsMap(sh.vertexShader));
    assert.equal(sh.vertexShader.split("{").length, sh.vertexShader.split("}").length);
  }
  // The cross shadows still reach the fragment stage through that sampler.
  const { light, sh } = blade(m, { rig: NIGHT });
  assert.equal(light.U.uGxGround.value, light.more.uGxRCross.value);
  assert.ok(readsMap(sh.fragmentShader));
});

test("daylight keeps reading the ground map per vertex", async () => {
  const m = await all();
  for (const look of [{}, { rig: { overcast: 0.5 } }]) {
    const { sh } = blade(m, look);
    assert.ok(sh.vertexShader.includes(m.shadows.GROUND_GLSL));
  }
  assert.ok(readsMap(m.shadows.GROUND_GLSL), "GROUND_GLSL itself is unchanged");
  assert.equal(m.night.nightExt({ rig: m.rig.resolveRig({ ...m.lighting.LOOK, rig: { overcast: 0.5 } }) }), null);
});

test("materials made after finish() get the same edit", async () => {
  const m = await all();
  const { scene, light } = build(m, { rig: NIGHT });
  light.finish(scene);
  const sh = shaderOf(m, light.std({}, { tag: "late", vPars: m.shadows.GROUND_GLSL }));
  assert.ok(!readsMap(sh.vertexShader));
});
