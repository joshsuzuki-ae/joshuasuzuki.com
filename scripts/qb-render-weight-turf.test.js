"use strict";

// The lighter turf First Person draws under `lean` (qb/gfx/turf/lean.js,
// lean-glsl.js, shelf.js and qb/gfx/weight/turf.js), built without a GPU.

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const load = (file) => import(pathToFileURL(path.join(__dirname, "..", "qb", file)).href);

let mods;
async function all() {
  if (mods) return mods;
  const names = {
    shared: "gfx/render/shared.js", lighting: "gfx/render/lighting.js", looks: "gfx/render/looks/index.js", teams: "js/render/teams.js",
    turf: "gfx/turf/turf.js", lean: "gfx/turf/lean.js", glsl: "gfx/turf/lean-glsl.js", hook: "gfx/weight/turf.js",
    weight: "js/gameday/weight.js", follow: "gfx/render/follow.js", inputs: "gfx/weather/inputs.js", wx: "gfx/weather/turf.js",
  };
  mods = {};
  for (const [k, f] of Object.entries(names)) mods[k] = await load(f);
  return mods;
}

function fakeRenderer() {
  const r = {
    target: null, drawn: [], compiled: [], autoClear: true,
    initTexture() {}, setRenderTargetTextures() {}, clear() {},
    setRenderTarget(t) { r.target = t; }, getRenderTarget: () => r.target,
    render(scene) { r.drawn.push(r.target); }, compile(scene) { r.compiled.push(scene); },
    getClearAlpha: () => 1, getClearColor: (c) => c, setClearColor() {}, properties: { get: () => ({}) },
  };
  return r;
}

const themeOf = (m, name) => {
  const [t, kind = "clear"] = name === "midday" ? ["day"] : name === "afternoon" ? ["dusk"] : name.split("-");
  return m.teams.resolveTheme({ team: "KC", seedKey: "lean", kickoff: t, weather: { kind } });
};

async function build(m, name, maps) {
  const { THREE } = m.shared;
  const renderer = fakeRenderer(), scene = new THREE.Scene(), theme = themeOf(m, name);
  let look = await m.looks.resolveLook(name, theme);
  if (look.setup) look = { ...look, ...(await look.setup({ renderer, scene, settings: {}, theme, options: {} })) };
  const tex = () => new THREE.Texture();
  const assets = { sky: tex(), noise: tex(), concrete: tex(), surfaces: tex() };
  const light = m.lighting.createLighting(renderer, scene, assets, look);
  if (!maps) {
    maps = { ready: Promise.resolve() };
    for (const n of Object.keys(m.turf.MAPS)) maps[n] = tex();
  }
  const turf = m.turf.createTurf({ light, assets, theme, maps, bounds: { w: 84, h: 152 } });
  scene.add(turf.mesh);
  light.finish(scene);
  await turf.ready;
  renderer.drawn.length = 0; renderer.compiled.length = 0;
  return { turf, scene, renderer, light, maps, ground: turf.mesh.material, blades: turf.mesh.children[0] };
}

function compile(m, mat, renderer) {
  const lib = m.shared.THREE.ShaderLib.standard;
  const sh = { vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader, uniforms: {} };
  mat.onBeforeCompile(sh, renderer);
  return sh;
}
function sound(src, what) {
  assert.doesNotMatch(src, /undefined|NaN|\[object/, what);
  const bare = src.replace(/\/\/.*$/gm, "");
  for (const [a, b] of ["{}", "()"]) assert.equal(bare.split(a).length, bare.split(b).length, `${what}: unbalanced ${a}${b}`);
}
function eye(m) {
  const c = new m.shared.THREE.PerspectiveCamera(64, 1.6, 0.06, 800);
  c.up.set(0, 0, 1);
  c.position.set(26, 40, 1.8); c.lookAt(26, 60, 0.4); c.updateMatrixWorld(true);
  return c;
}
const draw = (m, b) => { b.turf.mesh.onBeforeRender({ ...b.renderer, getRenderTarget: () => ({ height: 720 }) }, b.scene, eye(m)); return b.blades.geometry.instanceCount; };

test("every look gets a lighter program beside the full one", async () => {
  const m = await all();
  for (const name of Object.keys(m.looks.LOOKS)) {
    const b = await build(m, name);
    const plain = compile(m, b.ground, b.renderer).fragmentShader, key = b.ground.customProgramCacheKey();
    assert.doesNotMatch(plain, /uLean/, "turf nobody attaches is untouched");
    assert.equal(await b.turf.attach(b.renderer), true, name);
    assert.notEqual(b.ground.customProgramCacheKey(), key);
    assert.equal(b.renderer.compiled.length, 1, "the bake compiles ahead");
    sound(b.renderer.compiled[0].children[0].material.fragmentShader, `${name} bake`);
    const g = compile(m, b.ground, b.renderer), s = compile(m, b.blades.material, b.renderer);
    for (const [what, src] of [["ground", g.fragmentShader], ["ground vertex", g.vertexShader], ["blade", s.fragmentShader], ["blade vertex", s.vertexShader]]) sound(src, `${name} ${what}`);
    const [, lean, full] = /if \(uLean\.x > 0\.5\) \{\n([\s\S]*?)\n\} else \{\n([\s\S]*?)\n\}\nvec3 totalDiffuse/.exec(g.fragmentShader);
    assert.ok(plain.includes(full.replace("vec2 dx = tLeanDx, dy = tLeanDy;", "vec2 dx = dFdx(gp), dy = dFdy(gp);")), `${name}: the full body is kept whole`);
    assert.doesNotMatch(lean, /tFetch\(|dFd[xy]|fwidth/);
    assert.match(lean, /tPaint\(grass, g, pp, tTiersX, tTiersY,/, "paint keeps its full filtering");
    for (const k of ["uLean", "uLeanB", "tLeanA", "tLeanB"]) assert.ok(g.uniforms[k] && g.uniforms[k] === s.uniforms[k], k);
    b.turf.dispose();
  }
});

test("a program it does not recognize is left alone", async () => {
  const m = await all();
  const b = await build(m, "midday");
  const W = m.wx.turfWeather(m.inputs.weatherInputs(b.light), b.light);
  assert.equal(m.glsl.leanGround({ vertexShader: "", fragmentShader: "void main() {}" }, W, m.lean.LEAN), null);
  assert.equal(m.glsl.leanBlades({ vertexShader: "", fragmentShader: "" }, W, m.lean.LEAN), null);
  const before = b.ground.onBeforeCompile, key = b.ground.customProgramCacheKey();
  b.ground.onBeforeCompile = (sh, r) => { before(sh, r); sh.fragmentShader = sh.fragmentShader.replace("Ground g = tFetch(gp, gx, gy);", "Ground g = tFetch(gp, gx, gx);"); };
  assert.equal(await b.turf.attach(b.renderer), false);
  b.turf.lean(true);
  assert.equal(b.turf.lighter.on, false);
  assert.equal(b.ground.customProgramCacheKey(), key);
  b.turf.dispose();
});

test("switching compiles nothing, bakes once per wear and gives the full turf back", async () => {
  const m = await all();
  const b = await build(m, "midday");
  await b.turf.attach(b.renderer);
  const keys = () => [b.ground, b.blades.material].map((x) => `${x.customProgramCacheKey()}#${x.version}`).join();
  const was = keys(), U = b.turf.lighter.uniforms;
  b.turf.quality("high");
  const full = draw(m, b), q = b.turf.uniforms.uQ.value.toArray();
  assert.equal(b.renderer.drawn.length, 0, "nothing is baked until asked for");
  assert.equal(b.turf.lighter.bytes, 0);

  b.turf.lean(true);
  assert.equal(b.renderer.drawn.length, 2);
  assert.equal(b.renderer.target, null);
  assert.equal(b.renderer.autoClear, true);
  assert.ok(b.turf.lighter.bytes > 0 && b.turf.lighter.bytes < 5e6);
  const thin = draw(m, b);
  assert.ok(thin > 0 && thin < full, `${thin} of ${full}`);
  assert.equal(b.turf.uniforms.uSward.value.w, 1);
  assert.deepEqual(b.turf.uniforms.uQ.value.toArray(), q);

  for (const t of ["medium", "low", "high"]) { b.turf.quality(t); b.turf.lean(true); draw(m, b); }
  b.turf.lean(false);
  assert.equal(draw(m, b), full);
  assert.equal(U.uLean.value.x, 0);
  assert.deepEqual(U.uLeanB.value.toArray(), [1, 1, 1, 1]);
  b.turf.lean(true);
  assert.equal(b.renderer.drawn.length, 2);
  b.turf.wear("worn");
  assert.equal(b.renderer.drawn.length, 4);
  assert.equal(keys(), was);
  assert.equal(b.renderer.compiled.length, 1);

  // Footprints are read once there are any.
  assert.equal(U.uLean.value.w, 0);
  const live = b.turf.uniforms.tLive.value;
  live.image.data[100] = 40; live.needsUpdate = true;
  draw(m, b);
  assert.equal(U.uLean.value.w, 1);
  b.turf.clearWear();
  draw(m, b);
  assert.equal(U.uLean.value.w, 0);

  b.turf.quality(0);
  assert.equal(b.blades.visible, false, "no blades while light is captured");
  let freed = 0;
  b.renderer.drawn[0].addEventListener("dispose", () => freed++);
  b.turf.dispose();
  assert.equal(freed, 1);
});

test("only a world with a weight takes part", async () => {
  const m = await all();
  assert.deepEqual(m.hook.hooks({ weight: m.weight.FULL, renderer: fakeRenderer() }), {});
  const b = await build(m, "midday");
  const weight = m.weight.createWeight(true), h = m.hook.hooks({ weight, renderer: b.renderer }), world = { turf: b.turf };
  h.part("turf", world);
  await h.lit(world);
  assert.equal(b.renderer.drawn.length, 2, "baked while the world builds");
  b.turf.quality(0);
  assert.equal(b.turf.lighter.on, false, "light is captured from the full turf");
  b.turf.quality("high"); h.graded(world);
  assert.equal(b.turf.lighter.on, true);
  weight.set(false); b.turf.quality("high"); h.graded(world);
  assert.equal(b.turf.lighter.on, false);
  b.turf.dispose();
});

test("maps no field reads are let go and come back when needed", async (t) => {
  const m = await all();
  const { THREE } = m.shared;
  t.mock.method(THREE.TextureLoader.prototype, "loadAsync", async () => new THREE.Texture());
  const key = (name) => m.follow.buildKey(themeOf(m, name), name);
  const maps = await m.turf.sharedTurfMaps(8, key("day-snow")).ready;
  const tuft = maps.tuft;
  let freed = 0;
  tuft.addEventListener("dispose", () => freed++);
  const snow = await build(m, "day-snow", maps);
  assert.equal(snow.turf.shed().length, 2);
  assert.equal(freed, 1);
  assert.ok(!maps.tuft && !maps.scars && maps.drift && maps.canopy);
  assert.equal(snow.turf.uniforms.tScar.value.image.width, 1);
  snow.turf.dispose();

  assert.equal(await m.turf.sharedTurfMaps(8, key("midday")).ready, maps);
  assert.ok(maps.tuft && maps.scars && maps.tuft !== tuft);
  const day = await build(m, "midday", maps), other = await build(m, "day-snow", maps);
  assert.equal(day.turf.shed().length, 0, "another field still reads the snow map");
  other.turf.dispose();
  assert.equal(day.turf.shed().length, 1);
  assert.ok(!maps.drift);
  day.turf.dispose();
  maps.onWorldGone();
});
