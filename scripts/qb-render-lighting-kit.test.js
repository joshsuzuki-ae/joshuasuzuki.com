"use strict";

// Folds in cloth and the share of sun for skin under the midday shading
// (qb/gfx/render/lighting-kit.js, lighting-midday.js), on the real body.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);

const M = {};
let pack;
test.before(async () => {
  const files = {
    shared: "gfx/render/shared.js", lighting: "gfx/render/lighting.js", looks: "gfx/render/looks/index.js", mid: "gfx/render/lighting-midday.js",
    kit: "gfx/render/lighting-kit.js", rig: "gfx/render/lighting-rig.js", pack: "gfx/players/pack.js", mat: "gfx/players/material.js", teams: "js/render/teams.js",
  };
  await Promise.all(Object.entries(files).map(async ([k, f]) => (M[k] = await load(f))));
  M.THREE = M.shared.THREE;
  const b = fs.readFileSync(path.join(qb, "gfx/players/assets/players.bin"));
  pack = await M.pack.unpack(b.buffer.slice(b.byteOffset, b.byteOffset + b.length), { images: false });
});

const fakeRenderer = () => ({
  initTexture() {}, setRenderTargetTextures() {}, setRenderTarget() {}, getRenderTarget: () => ({ height: 720 }), clear() {}, render() {},
  getClearAlpha: () => 1, getClearColor: (c) => c, setClearColor() {}, properties: { get: () => ({}) },
});
function build(look) {
  const { THREE } = M, scene = new THREE.Scene(), tex = () => new THREE.Texture();
  return { scene, light: M.lighting.createLighting(fakeRenderer(), scene, { sky: tex(), noise: tex(), concrete: tex(), surfaces: tex() }, look) };
}
function shaderOf(mat) {
  const lib = M.THREE.ShaderLib.standard, sh = { vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader, uniforms: {} };
  mat.onBeforeCompile(sh, fakeRenderer());
  return sh;
}
const materials = (light) => M.mat.createMaterials(light, pack, new M.THREE.DataTexture(new Float32Array(4), 1, 1));
const block = (src) => src.slice(src.indexOf("{ vec3 mAlb"));
function sound(src, what) {
  assert.doesNotMatch(src, /NaN|undefined|Infinity|\[object/, what);
  assert.equal(src.split("{").length, src.split("}").length, `${what}: braces`);
  assert.equal(src.split("(").length, src.split(")").length, `${what}: parentheses`);
}
async function ext(more = {}) {
  const look = { ...(await M.looks.resolveLook("midday")), ...more };
  return M.mid.middayExt({ look, rig: M.rig.resolveRig(look), sunCol: new M.THREE.Vector3(...look.sunColor).multiplyScalar(look.sun) });
}

test("the packed body gives skin the smaller share of sun and keeps its folds", async () => {
  for (const [name, kind] of [["midday", "clear"], ["day-wind", "wind"]]) {
    const theme = M.teams.resolveTheme({ team: "DEN", seedKey: "kit-test", kickoff: "day", weather: { kind } });
    let look = await M.looks.resolveLook(name, theme);
    if (look.setup) look = { ...look, ...(await look.setup({ look, theme, options: {} })) };
    const { light, scene } = build(look), mats = materials(light);
    const body = mats.body(mats.uniforms()), visor = mats.visor();
    light.finish(scene);
    const sh = shaderOf(body), src = sh.fragmentShader, mine = block(src);
    sound(src, name);
    assert.ok(src.indexOf("vec3 mAlb") > src.indexOf("plSkin = 1.0"), name);
    assert.match(mine, /mix\(1\.0, 0\.3, saturate\(plSkin\)\)/, name);
    assert.match(mine, /kCloth = saturate\(plCloth\)/, name);
    assert.match(mine, /pA\.b \* pA\.b/, `${name} reads the shade baked into the jersey`);
    assert.match(mine, /gwn0/, name);
    assert.ok(src.indexOf("vec3 gwn0") < src.indexOf("vec3 mAlb"));
    assert.equal(src.split("uniform vec4 uGxKit").length, 2);
    for (const u of src.match(/uGx(Mid|Kit)\w*/g)) assert.ok(sh.uniforms[u] && sh.uniforms[u].value.toArray().every(Number.isFinite), u);
    const v = shaderOf(visor).fragmentShader;
    sound(v, "visor");
    assert.doesNotMatch(v, /plSkin|kFold/);
  }
});

test("a body without those inputs falls back to the plain shading", async () => {
  const e = await ext(), of = (o) => block(e.shade({ role: "player", tag: "pl-body", light: "", ...o }, {}).light);
  const plain = of({});
  sound(plain, "plain");
  assert.doesNotMatch(plain, /plSkin|plCloth|kFold|uGxKit/);
  assert.match(plain, /mNl\) \* 1\.0/);
  assert.match(of({ tag: "skin-pbr" }), /mNl\) \* 0\.3/);
  // Named only in a comment, inside a block, or under a longer name.
  for (const color of ["// float plSkin = 0.0;", "{ float plSkin = 0.0; }", "float plSkinny = 0.0;", "plSkin = 1.0;"]) assert.equal(of({ color }), plain, color);
  const skin = of({ color: "float a = 0.0, plSkin = 0.0;" });
  assert.match(skin, /saturate\(plSkin\)/);
  assert.doesNotMatch(skin, /kFold/);
  assert.equal(of({ cloth: "0.35" }), plain);
  const cloth = of({ color: "float plCloth = 1.0;", cloth: "plCloth" });
  sound(cloth, "cloth");
  assert.match(cloth, /kFold/);
  assert.doesNotMatch(cloth, /plSkin|pA|plK|plInk/);
});

test("the strengths follow look.midday and stay finite", async () => {
  for (const k of Object.keys(M.kit.KIT_LOOK)) assert.equal(M.mid.MIDDAY[k], M.kit.KIT_LOOK[k], k);
  const { keep, deep, paleDeep, grip } = M.kit.KIT_LOOK;
  assert.deepEqual((await ext()).uniforms.uGxKit.value.toArray(), [keep, deep, paleDeep, grip]);
  const b = (await ext({ midday: { keep: 0.5, deep: NaN, paleDeep: "x", grip: -1 } })).uniforms.uGxKit.value;
  assert.deepEqual(b.toArray(), [0.5, deep, paleDeep, 0]);
  assert.equal((await ext({ midday: { keep: 3 } })).uniforms.uGxKit.value.x, 1);
});
