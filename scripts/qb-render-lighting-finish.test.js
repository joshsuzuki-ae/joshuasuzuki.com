"use strict";

// The late afternoon's finish (qb/gfx/render/lighting-finish.js), the
// grade's `clean` and the restrained replay lens, built without a GPU.

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);

let mods;
async function all() {
  if (mods) return mods;
  const names = {
    shared: "gfx/render/shared.js", lighting: "gfx/render/lighting.js", looks: "gfx/render/looks/index.js", fin: "gfx/render/lighting-finish.js",
    rig: "gfx/render/lighting-rig.js", day: "gfx/render/lighting-day.js", grade: "gfx/render/pipeline-grade.js", lens: "gfx/render/pipeline-lens.js",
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
const themeOf = (m) => m.teams.resolveTheme({ team: "KC", seedKey: "finish-test", kickoff: "dusk", weather: { kind: "clear" } });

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
const ctxOf = (m, look, more = {}) => {
  const l = { ...look, ...more };
  return { look: l, rig: m.rig.resolveRig(l), T: { ...m.day.TUNE, ...l.tune }, sunCol: new m.THREE.Vector3(...l.sunColor).multiplyScalar(l.sun) };
};

test("players take the afternoon's finish after their own light", async () => {
  const m = await all();
  const look = await m.looks.resolveLook("afternoon");
  assert.ok(look.tune.finish > 0);
  const { light, scene } = build(m, look);
  const own = "reflectedLight.directDiffuse *= 0.8; // own";
  const kit = light.std({}, { player: true, tag: "gear-mask", fPars: "varying vec4 vSurf;", light: own });
  const sculpted = light.std({}, { player: true, role: "player", tag: "pl-body", color: "float plCloth = 0.0, plSkin = 0.0;", light: own });
  const skin = light.std({}, { player: true, tag: "skin-pbr" });
  const others = [{ player: true, tag: "xs-people-fade" }, { player: true, tag: "ball" }, { player: true, tag: "pl-visor", fill: 0 }, { tag: "shell" }, { tag: "prop" }].map((o) => [o.tag, light.std({}, o)]);
  light.finish(scene);
  for (const [what, mat, reads] of [["kit", kit, /step\(1\.5, vSurf\.z\)/], ["sculpted", sculpted, /saturate\(plSkin\)/], ["skin", skin, /\(1\.0 - 1\.0\)/]]) {
    const sh = shaderOf(m, mat), f = sh.fragmentShader;
    sound(f, what);
    assert.ok(f.indexOf("fAlb") > f.indexOf(own) && f.includes("fAlb"), what);
    assert.match(f, reads, what);
    for (const u of f.match(/uGxFin\w/g)) assert.ok(sh.uniforms[u] && sh.uniforms[u].value.toArray().every(Number.isFinite), u);
  }
  for (const [tag, mat] of others) {
    const f = shaderOf(m, mat).fragmentShader;
    sound(f, tag);
    assert.doesNotMatch(f, /fAlb/, tag);
  }
  const plain = build(m, { ...look, extend: null }).light.std({}, { player: true, tag: "gear-mask", fPars: "varying vec4 vSurf;", light: own });
  assert.notEqual(kit.customProgramCacheKey(), plain.customProgramCacheKey());
});

test("the turf's ground and blades take the afternoon's finish", async () => {
  const m = await all();
  const theme = themeOf(m), look = await m.looks.resolveLook("afternoon", theme);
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
    assert.equal(count(src, "uniform vec4 uGxFinA"), 1, `${what} declares the uniforms once`);
  }
  for (const src of [ground, blade.vertexShader]) {
    assert.match(src, /gxFinTouch\(op\.x/);
    assert.match(src, /gxFinFront\(V\.xy, L\.xy\)/);
  }
  assert.match(ground, /gxFinShade\(sunL/);
  assert.match(blade.fragmentShader, /gxFinShade\(max\(vSun/);
  assert.ok(blade.uniforms.uGxFinC);
});

test("the finish follows the look and stays out of other light", async () => {
  const m = await all();
  const look = await m.looks.resolveLook("afternoon");
  const ext = (more) => m.fin.finishExt(ctxOf(m, look, more));
  const a = ext(), b = ext({ sun: look.sun * 2, finish: { shade: 0.3 } });
  assert.ok(Math.abs(b.uniforms.uGxFinB.value.w - 2 * a.uniforms.uGxFinB.value.w) < 1e-9);
  assert.equal(b.uniforms.uGxFinC.value.y, 0.3 * look.tune.finish);
  const half = ext({ tune: { ...look.tune, finish: look.tune.finish / 2 } });
  assert.ok(Math.abs(half.uniforms.uGxFinA.value.x - a.uniforms.uGxFinA.value.x / 2) < 1e-9);
  assert.equal(ext({ tune: { ...look.tune, finish: 0 } }), null);
  assert.equal(ext({ rig: { overcast: 1 } }), null);
  // Turf it does not recognize is left alone.
  const mat = {};
  assert.equal(a.shade({ role: "field", tag: "g-flat", fPars: "float x;", body: "vec3 lit;" }, mat).fPars, "float x;");
  const sh = { fragmentShader: "// gx-finish\nvec3 lit;", vertexShader: "" };
  a.edit(sh, "g-flat", mat);
  assert.equal(sh.fragmentShader, "// gx-finish\nvec3 lit;");

  // A windy afternoon carries it. Midday and the relit looks do not.
  assert.ok([].concat((await m.looks.resolveLook("dusk-wind")).extend).includes(m.fin.finishExt));
  for (const name of ["midday", "day-wind", "dusk-rain", "night"]) {
    const other = await m.looks.resolveLook(name);
    assert.equal(m.fin.finishExt(ctxOf(m, other)), null, name);
    assert.ok(!(other.grade && other.grade.clean), name);
  }
  assert.equal(build(m, await m.looks.resolveLook("midday")).light.U.uGxFinA, undefined);
});

test("`clean` in the grade takes the cast out of whites and leaves colors", async () => {
  const m = await all();
  const N = 32, at = (d, r, g, b) => [...d.slice(((b * N + g) * N + r) * 4, ((b * N + g) * N + r) * 4 + 3)];
  const spread = (c) => Math.max(...c) - Math.min(...c), luma = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const G = { ...(await m.looks.resolveLook("afternoon")).grade };
  assert.ok(G.clean > 0);
  const was = m.grade.makeLut(N, { ...G, clean: 0 }).image.data, now = m.grade.makeLut(N, G).image.data;
  for (const c of [[27, 27, 27], [28, 26, 23]]) {
    assert.ok(spread(at(now, ...c)) < spread(at(was, ...c)) * 0.85, `${c}`);
    assert.ok(Math.abs(luma(at(now, ...c)) - luma(at(was, ...c))) < 4, `${c} keeps its brightness`);
  }
  for (const c of [[26, 6, 6], [8, 12, 4], [26, 20, 6], [6, 6, 6]]) assert.deepEqual(at(now, ...c), at(was, ...c), `${c}`);
  for (let i = 1; i < N; i++) assert.ok(at(now, i, i, i)[1] >= at(now, i - 1, i - 1, i - 1)[1]);
  assert.equal(m.grade.GRADE.clean, 0);
});

test("the replay lens is restrained unless asked outright", async () => {
  const m = await all(), { lensFor, LENS_LOOK } = m.lens;
  const c = new m.THREE.PerspectiveCamera(15, 1.6, 0.3, 1200);
  c.up.set(0, 0, 1); c.position.set(10, 50, 3); c.lookAt(27, 50, 1.1); c.updateMatrixWorld(true);
  const f = { replay: true, focus: [27, 50] };
  const on = lensFor(f, c, {});
  assert.ok(on.dof > 0.3 && on.dof < 0.8 && on.dof === LENS_LOOK.dof);
  assert.ok(on.keep >= 4, "players a few yards off the subject stay sharp");
  assert.equal(on.motion, 1);
  assert.ok(Math.abs(lensFor(f, c, { dof: 0.5 }).dof - on.dof / 2) < 1e-9);
  assert.equal(lensFor({ ...f, lens: { dof: 0.8 } }, c, {}).dof, 0.8);
});
