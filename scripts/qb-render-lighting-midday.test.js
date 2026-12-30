"use strict";

// The midday look and its own shading (qb/gfx/render/looks/midday.js,
// lighting-midday.js), built without a GPU.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL, fileURLToPath } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);

let mods;
async function all() {
  if (mods) return mods;
  const names = {
    shared: "gfx/render/shared.js", lighting: "gfx/render/lighting.js", looks: "gfx/render/looks/index.js", mid: "gfx/render/lighting-midday.js",
    rig: "gfx/render/lighting-rig.js", day: "gfx/render/lighting-day.js", sky: "gfx/render/lighting-sky.js", grade: "gfx/render/pipeline-grade.js",
    teams: "js/render/teams.js", turf: "gfx/turf/turf.js",
  };
  mods = {};
  for (const [k, f] of Object.entries(names)) mods[k] = await load(f);
  mods.THREE = mods.shared.THREE;
  return mods;
}

const fakeRenderer = () => ({
  initTexture() {}, setRenderTargetTextures() {}, setRenderTarget() {}, getRenderTarget: () => ({ height: 720 }), clear() {}, render() {},
  getClearAlpha: () => 1, getClearColor: (c) => c, setClearColor() {}, properties: { get: () => ({}) },
});
const themeOf = (m) => m.teams.resolveTheme({ team: "KC", seedKey: "midday-test", kickoff: "day", weather: { kind: "clear" } });

function build(m, look) {
  const renderer = fakeRenderer(), scene = new m.THREE.Scene(), tex = () => new m.THREE.Texture();
  const assets = { sky: tex(), noise: tex(), concrete: tex(), surfaces: tex() };
  return { renderer, scene, assets, light: m.lighting.createLighting(renderer, scene, assets, look) };
}
function shaderOf(m, mat, renderer = null) {
  const lib = m.THREE.ShaderLib.standard;
  const sh = { vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader, uniforms: {} };
  mat.onBeforeCompile(sh, renderer);
  return sh;
}
function sound(src, what) {
  assert.doesNotMatch(src, /NaN|undefined|Infinity|\[object/, what);
  assert.equal(src.split("{").length, src.split("}").length, `${what}: braces`);
  assert.equal(src.split("(").length, src.split(")").length, `${what}: parentheses`);
}
const count = (src, s) => src.split(s).length - 1;

test("midday keeps a high side sun and sets only knobs that exist", async () => {
  const m = await all();
  const look = await m.looks.resolveLook("midday"), d = m.lighting.sunDir(look);
  assert.ok(Math.abs(d.x) > Math.abs(d.y) && d.z > 0.5);
  assert.ok(look.shadeElev >= look.elev);
  assert.ok(fs.statSync(fileURLToPath(look.skyMap.url)).size < 400000);
  for (const [k, known] of [["tune", m.day.TUNE], ["skyFinish", m.sky.SKY_LOOK], ["grade", m.grade.GRADE], ["midday", m.mid.MIDDAY]]) {
    for (const [n, v] of Object.entries(look[k] || {})) {
      assert.ok(n in known, `${k}.${n}`);
      assert.ok([].concat(v).every(Number.isFinite), `${k}.${n}`);
    }
  }
});

test("players take the midday shading after their own light", async () => {
  const m = await all();
  const look = await m.looks.resolveLook("midday");
  const { light, scene } = build(m, look);
  const own = "reflectedLight.directDiffuse *= 0.8; // own";
  const kit = light.std({}, { player: true, tag: "gear-mask", light: own });
  const skin = light.std({}, { player: true, tag: "skin-pbr" });
  const others = [{ player: true, tag: "xs-people-fade" }, { player: true, tag: "ball" }, { tag: "shell" }, { tag: "led" }, { tag: "prop" }].map((o) => [o.tag, light.std({}, o)]);
  light.finish(scene);
  const sh = shaderOf(m, kit);
  sound(sh.fragmentShader, "kit");
  assert.ok(sh.fragmentShader.indexOf("mAlb") > sh.fragmentShader.indexOf(own));
  assert.match(shaderOf(m, skin).fragmentShader, /mAlb/);
  for (const [tag, mat] of others) {
    const s = shaderOf(m, mat).fragmentShader;
    sound(s, tag);
    assert.doesNotMatch(s, /mAlb/, tag);
  }
  for (const u of sh.fragmentShader.match(/uGxMid\w/g)) assert.ok(sh.uniforms[u] && sh.uniforms[u].value.toArray().every(Number.isFinite), u);
  // Its programs are its own.
  const plain = build(m, { ...look, extend: null }).light.std({}, { player: true, tag: "gear-mask", light: own });
  assert.notEqual(kit.customProgramCacheKey(), plain.customProgramCacheKey());
});

test("the turf's ground and blades take the midday shading", async () => {
  const m = await all();
  const theme = themeOf(m), look = await m.looks.resolveLook("midday", theme);
  const { renderer, scene, assets, light } = build(m, look);
  const maps = { ready: Promise.resolve() };
  for (const n of Object.keys(m.turf.MAPS)) maps[n] = new m.THREE.Texture();
  const turf = m.turf.createTurf({ light, assets, theme, maps, bounds: { w: 84, h: 152 } });
  scene.add(turf.mesh);
  light.finish(scene);
  await turf.ready;
  const ground = shaderOf(m, turf.mesh.material, renderer).fragmentShader;
  const blade = shaderOf(m, turf.mesh.children[0].material, renderer);
  for (const [what, src] of [["ground", ground], ["blade vertex", blade.vertexShader], ["blade", blade.fragmentShader]]) {
    sound(src, what);
    assert.equal(count(src, "uniform vec4 uGxMidA"), 1, `${what} declares the uniforms once`);
    assert.match(src, /gxMidShade\((sunL|max)|gxMidTouch\(op/, what);
  }
  for (const src of [ground, blade.vertexShader]) {
    assert.match(src, /gxMidTouch\(op\.x/);
    assert.match(src, /alb = gxMidGrass\(alb/);
    assert.match(src, /return uGxMidB\.y \* r/);
  }
  assert.match(ground, /gxMidShade\(sunL/);
  assert.match(blade.fragmentShader, /gxMidShade\(max\(vSun/);
});

test("the shading follows the look, and stays out of other light", async () => {
  const m = await all();
  const look = await m.looks.resolveLook("midday");
  const ctx = (more = {}) => {
    const l = { ...look, ...more };
    return { look: l, rig: m.rig.resolveRig(l), sunCol: new m.THREE.Vector3(...l.sunColor).multiplyScalar(l.sun) };
  };
  const a = m.mid.middayExt(ctx()), b = m.mid.middayExt(ctx({ sun: look.sun * 2, midday: { shade: 0.3 } }));
  assert.ok(Math.abs(b.uniforms.uGxMidC.value.w - 2 * a.uniforms.uGxMidC.value.w) < 1e-9);
  assert.equal(b.uniforms.uGxMidB.value.x, 0.3);
  // Turf it does not recognize is left alone.
  const odd = { role: "field", tag: "g-flat", fPars: "float x;", body: "vec3 lit;" }, mat = {};
  assert.equal(a.shade(odd, mat).fPars, "float x;");
  const sh = { fragmentShader: "vec3 lit;", vertexShader: "" };
  a.edit(sh, "g-flat", mat);
  assert.equal(sh.fragmentShader, "vec3 lit;");
  assert.equal(m.mid.middayExt(ctx({ rig: { overcast: 1 } })), null);
  // A windy day carries it along.
  const wind = await m.looks.resolveLook("day-wind");
  assert.equal(wind.extend, look.extend);
  assert.notEqual((await m.looks.resolveLook("afternoon")).extend, look.extend);
});
