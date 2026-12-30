"use strict";

// The lighter turf First Person draws under `lean` (qb/gfx/turf/lean.js,
// lean-glsl.js, shelf.js, stamp.js and qb/gfx/weight/turf.js), built
// without a GPU.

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
    contact: "gfx/turf/contact.js", stamp: "gfx/turf/stamp.js", blot: "gfx/turf/blot.js", warm: "gfx/render/lighting-warm.js",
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
    render(scene) { r.drawn.push(r.target); r.last = scene; }, compile(scene) { r.compiled.push(scene); },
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
  const sw = b.turf.uniforms.uSward.value;
  assert.equal(sw.w, 1, "near blades stay as dense");
  assert.equal(U.uLeanB.value.x, 15);
  assert.ok(U.uLean.value.z < sw.y && sw.y < 15);
  assert.deepEqual(b.turf.uniforms.uQ.value.toArray(), q);

  for (const t of ["medium", "low"]) {
    b.turf.quality(t); b.turf.lean(true);
    const n = draw(m, b);
    assert.equal(U.uLeanB.value.x, 0, "lower tiers keep their blades");
    b.turf.lean(false);
    assert.equal(draw(m, b), n);
  }
  b.turf.quality("high"); b.turf.lean(true); draw(m, b);
  b.turf.lean(false);
  assert.equal(draw(m, b), full);
  assert.equal(U.uLean.value.x, 0);
  assert.equal(b.turf.uniforms.uSward.value.y, 15);
  assert.deepEqual(U.uLeanB.value.toArray(), [0, 1, 0, 0]);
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

test("blades end sooner, counted from about the nearest ground in view", async () => {
  const m = await all();
  const S = m.lean.LEAN.tiers[2], k = 2 * Math.tan((32 * Math.PI) / 180);
  const eyes = m.lean.reachOf(S, 15, k, 1.8), raised = m.lean.reachOf(S, 15, k, 4);
  assert.ok(eyes.end > 9 && eyes.end < 12, `${eyes.end}`);
  assert.ok(eyes.from > 5 && eyes.from < eyes.end);
  assert.ok(raised.end > eyes.end && raised.from > eyes.from);
  for (const z of [0.3, 1, 2, 3, 4.5, 5.8]) for (const kk of [0.2, 0.4, 0.8, 1.25, 1.6]) {
    const r = m.lean.reachOf(S, 11, kk, z);
    assert.ok(r.from > 0 && r.from < r.end && r.end <= 11 && r.from <= 6.6 + 1e-9);
  }
  // Tilting the view leaves the reach where it is.
  const b = await build(m, "midday");
  await b.turf.attach(b.renderer);
  b.turf.quality("high"); b.turf.lean(true);
  draw(m, b);
  const end = b.turf.uniforms.uSward.value.y, c = eye(m);
  c.lookAt(26, 50, 0); c.updateMatrixWorld(true);
  b.turf.mesh.onBeforeRender({ ...b.renderer, getRenderTarget: () => ({ height: 720 }) }, b.scene, c);
  assert.equal(b.turf.uniforms.uSward.value.y, end);
  b.turf.dispose();
});

test("only a world with a weight takes part", async () => {
  const m = await all();
  assert.deepEqual(m.hook.hooks({ weight: m.weight.FULL, renderer: fakeRenderer() }), {});
  const b = await build(m, "midday");
  const weight = m.weight.createWeight(true), h = m.hook.hooks({ weight, renderer: b.renderer }), world = { turf: b.turf };
  h.made(world, { kept: new Set() });
  await h.lit(world);
  assert.ok(b.turf.uniforms.tDyn.value.isRenderTargetTexture, "contacts are stamped on the GPU");
  b.renderer.drawn.length = 0;
  b.turf.quality(0);
  assert.equal(b.turf.lighter.on, false, "light is captured from the full turf");
  b.turf.quality("high"); h.graded(world);
  assert.equal(b.turf.lighter.on, true);
  assert.equal(b.renderer.drawn.length, 2, "baked while the world builds");
  weight.set(false); b.turf.quality("high"); h.graded(world);
  assert.equal(b.turf.lighter.on, false);
  assert.ok(b.turf.uniforms.tDyn.value.isRenderTargetTexture, "and stamped under High too");

  b.renderer.drawn.length = 0;
  b.turf.contact([{ x: 26, y: 50 }], 1);
  h.frame(world, { blind: true }, eye(m));
  assert.equal(b.renderer.drawn.length, 0, "nothing for a frame nobody sees");
  h.frame(world, {}, eye(m));
  assert.equal(b.renderer.drawn.length, 1);
  b.turf.dispose();
});

const player = (x, y, z = 1) => ({ J: { k: 1, pelvis: [x, y, z], chest: [x, y + 0.3, z + 0.4], head: [x, y + 0.4, z + 0.8], legs: [{ hip: [x - 0.1, y, z], knee: [x - 0.1, y, 0.3], ankle: [x - 0.1, y, 0.1] }, { hip: [x + 0.2, y, z], knee: [x + 0.2, y + 0.2, 0.6], ankle: [x + 0.2, y + 0.3, 0.3] }], arms: [] } });

test("the GPU stamps the blotches the CPU would paint", async () => {
  const m = await all();
  const { THREE } = m.shared;
  const r = fakeRenderer(), s = m.stamp.createStamp(r), scene = new THREE.Scene();
  const cpu = m.contact.createContact(26.67), gpu = m.contact.createContact(26.67);
  let shown = gpu.map;
  gpu.stampWith(s, (t) => { shown = t; });
  assert.equal(shown, s.texture);
  gpu.paint(scene, 26, 40, true);
  assert.equal(shown, s.texture, "the unseen first frame leaves it alone");

  const list = [player(26, 40), player(27, 41, 0.3), player(45.5, 40)], hdr = new THREE.WebGLRenderTarget(4, 4);
  for (const c of [cpu, gpu]) c.set([player(26, 39)], 1);
  cpu.paint(scene, 26, 40, true); gpu.paint(scene, 26, 40, true, hdr);
  r.drawn.length = 0;
  for (const c of [cpu, gpu]) c.set(list, 1);
  cpu.paint(scene, 26, 40, true);
  gpu.paint(scene, 26, 40, true, hdr);
  assert.equal(r.target, hdr, "the frame's own target is bound again");
  assert.equal(r.autoClear, true);
  assert.deepEqual(r.drawn, [s.target]);
  assert.ok(s.count > 8);
  assert.deepEqual(gpu.box.toArray(), cpu.box.toArray());
  assert.ok(cpu.liveMap.image.data.some((v) => v > 0));
  assert.deepEqual(gpu.liveMap.image.data, cpu.liveMap.image.data, "footprints are the same");
  const geo = r.last.children[0].geometry, mat = r.last.children[0].material;
  assert.equal(geo.instanceCount, s.count);
  assert.equal(mat.blendSrc, THREE.OneFactor); assert.equal(mat.blendDst, THREE.OneMinusSrcColorFactor);
  sound(mat.vertexShader, "stamp vertex"); sound(mat.fragmentShader, "stamp");

  const again = new Uint8Array(512 * 512 * 2), L = s.list;
  for (let i = 0; i < L.length; i += 8) m.blot.blot(again, 512, 512, L[i], L[i + 1], L[i + 2], L[i + 3], L[i + 4], L[i + 5], Math.abs(L[i + 6]), 2, L[i + 6] < 0 ? 1 : 0, L[i + 7]);
  let worst = 0;
  for (let i = 0; i < again.length; i++) worst = Math.max(worst, Math.abs(again[i] - cpu.map.image.data[i]));
  assert.ok(worst <= 2, `off by ${worst}`);

  gpu.set(list, 1); gpu.paint(scene, 26, 40, true, hdr);
  assert.equal(r.drawn.length, 1, "an unchanged map is not drawn again");
  gpu.set([], 1); gpu.paint(scene, 26, 40, true, hdr);
  assert.equal(s.count, 0);
  assert.equal(geo.instanceCount, 0);

  // A frame drawn without the step ahead falls back, and returns.
  gpu.set(list, 1); gpu.paint(scene, 26, 40, true);
  assert.equal(shown, gpu.map);
  assert.deepEqual(gpu.map.image.data, cpu.map.image.data);
  gpu.set(list, 1); gpu.paint(scene, 26, 40, true, hdr);
  assert.equal(shown, s.texture);
  assert.equal(r.drawn.length, 2);
  s.dispose();
});

test("stamping waits its turn behind lighting's own work", async () => {
  const m = await all();
  const r = fakeRenderer(), ran = [];
  m.warm.keepKit(r);
  const kit = m.warm.kitFor(r), s = m.stamp.createStamp(r, 4);
  kit.ahead = (t) => ran.push(["light", t]);
  s.ahead((t) => ran.push(["turf", t]));
  s.ahead((t) => ran.push(["turf", t]));
  assert.equal(ran.length, 0);
  const go = kit.ahead; kit.ahead = null; go("hdr");
  assert.deepEqual(ran, [["light", "hdr"], ["turf", "hdr"]]);

  s.begin();
  s.put(100, 100, 5, 5, 1, 0, 0.001, 0); s.put(-50, 100, 5, 5, 1, 0, 0.5, 0); s.put(NaN, 100, 5, 5, 1, 0, NaN, 0); s.put(100, 100, 0, 5, 1, 0, 0.5, 0);
  assert.equal(s.count, 0);
  for (let i = 0; i < 9; i++) s.put(100 + i, 100, 5, 5, 1, 0, 0.5, 1);
  assert.equal(s.count, 4);
  assert.equal(s.list[6], -0.5);

  const light = () => {};
  kit.ahead = light; s.ahead(() => ran.push("late"));
  s.dispose();
  assert.equal(kit.ahead, light);
  m.warm.releaseKit(r);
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

test("wet grass keeps all its blades", async () => {
  const m = await all();
  const b = await build(m, "day-rain");
  assert.equal(await b.turf.attach(b.renderer), true);
  b.turf.quality("high");
  const full = draw(m, b);
  b.turf.lean(true);
  assert.equal(b.turf.lighter.on, true);
  assert.equal(draw(m, b), full);
  assert.equal(b.turf.lighter.uniforms.uLeanB.value.x, 0);
  b.turf.dispose();
});
