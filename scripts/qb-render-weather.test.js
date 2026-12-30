"use strict";

// The weather looks' inputs for other surfaces, their skies, floodlight
// fixtures, cloth and precipitation (qb/gfx/weather/). Built against a
// stand-in stadium, so these hold whatever the other parts become.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL, fileURLToPath } = require("node:url");

const dir = path.join(__dirname, "..", "qb", "gfx", "weather");
const load = (file) => import(pathToFileURL(path.join(dir, file)).href);

const RELIT = ["night", "night-wind", "night-rain", "night-snow", "day-rain", "day-snow", "dusk-rain", "dusk-snow"];
const ALL = [...RELIT, "day-wind", "dusk-wind"];

let mods;
async function all() {
  if (mods) return mods;
  mods = {};
  for (const f of ["index", "inputs", "looks", "spec", "sky", "lamps", "cloth", "fall", "cross", "air"]) mods[f] = await load(`${f}.js`);
  mods.shared = await load("../render/shared.js");
  mods.lighting = await load("../render/lighting.js");
  return mods;
}

const fakeRenderer = () => ({
  drawn: 0,
  initTexture() {}, setRenderTargetTextures() {}, setRenderTarget() {}, getRenderTarget: () => null, clear() {},
  render(s) { s.traverse((o) => { if (o.geometry) this.drawn = o.geometry.instanceCount; }); },
  getClearAlpha: () => 1, getClearColor: (c) => c, setClearColor() {}, properties: { get: () => ({}) },
});

// As much of render/lighting.js as a weather build touches.
const fakeLight = (THREE, look) => ({
  look, U: {},
  sky: { material: { uniforms: { ...look.hook.uniforms } } },
  sun: { shadow: { intensity: 1 } },
  std: (params, o) => { const mat = new THREE.MeshStandardMaterial(params); look.hook.shade(o, mat); return mat; },
  bake() {}, capture: async () => {},
});

const frame = (now, wind = { x: 6, y: 0 }, more = {}) => ({ state: { weather: { wind } }, now, ...more });

async function build(name, { stadium = {}, base = {}, loaded, options = {} } = {}) {
  const m = await all(), { THREE } = m.shared;
  const renderer = fakeRenderer(), scene = new THREE.Scene();
  let look = m.index.weatherLook(name, base);
  look = { ...look, ...(await look.setup({ renderer, scene, settings: {}, theme: {}, loaded, options })) };
  const assets = { sky: new THREE.Texture(), noise: new THREE.Texture() };
  const light = fakeLight(THREE, look);
  const parts = { light, assets, stadium: { group: new THREE.Group(), ...stadium }, sideline: { items: [] } };
  const extra = await look.build({ renderer, scene, light, parts, theme: {}, loaded, options });
  const camera = new THREE.PerspectiveCamera();
  const step = (f, list = [{ x: 26, y: 40 }]) => { renderer.drawn = 0; extra.update(f, camera, { out: { list } }); return renderer.drawn; };
  return { look, light, extra, step, find: (n) => extra.group.getObjectByName(n) };
}

const balanced = (src) => {
  assert.doesNotMatch(src, /NaN|undefined|Infinity|\[object/);
  assert.equal(src.split("{").length, src.split("}").length);
};

test("every weather look has a sky picture, credited and inside the download budget", async () => {
  const m = await all();
  const credits = fs.readFileSync(path.join(dir, "CREDITS.md"), "utf8");
  let bytes = 0;
  for (const S of Object.values(m.sky.SKIES)) {
    const file = fileURLToPath(S.url);
    bytes += fs.statSync(file).size;
    assert.ok(credits.includes(path.basename(file)), `${path.basename(file)} is not credited`);
  }
  assert.ok(bytes < 1024 * 1024, `skies take ${bytes} bytes`);
  for (const name of ALL) assert.ok(m.sky.SKIES[m.looks.weatherFor(name).skyLook.pic], name);
});

test("relit looks draw their own sky and free it with the build", async () => {
  const m = await all();
  for (const name of RELIT) {
    const look = m.index.weatherLook(name);
    assert.equal(look.skyMap, false);
    assert.notEqual(look.skyCapture, false);
    balanced(look.skyPars + look.skyGlsl);
  }
  const tex = new m.shared.THREE.Texture();
  let freed = false;
  tex.addEventListener("dispose", () => (freed = true));
  const b = await build("day-rain", { loaded: tex });
  assert.equal(b.look.hook.uniforms.tWxSky.value, tex);
  assert.equal(b.look.hook.uniforms.uWxSky.value.w, 1);
  b.extra.dispose();
  assert.ok(freed);
  // Without a picture the sky falls back to noise.
  assert.equal(await m.sky.loadClouds("storm"), null);
  const bare = await build("night");
  assert.equal(bare.look.hook.uniforms.uWxSky.value.w, 0);
});

test("wind-driven cloud lies over the base sky and stays out of the captured light", async () => {
  const b = await build("day-wind");
  // The base look keeps its own sky program and finish.
  assert.equal(b.look.skyGlsl, undefined);
  const clouds = b.find("wind clouds");
  assert.ok(clouds && b.extra.hide.includes(clouds));
  assert.ok(clouds.renderOrder > 100 && !clouds.material.transparent);
  balanced(clouds.material.fragmentShader);
  const dusk = await build("dusk-wind");
  assert.equal(dusk.find("wind clouds").material.fragmentShader, clouds.material.fragmentShader);
  const night = await build("night");
  assert.equal(night.light.sky.material.uniforms.uWxProbe.value, 0);
  assert.equal(night.look.hook.uniforms.uWxProbe.value, 1);
});

test("a windy day composes with the look beneath it", async () => {
  const calls = [];
  const base = {
    yaw: 1, skyPars: "float baseSky;", skyGlsl: "c *= 0.9;",
    load: async () => ({ mine: true }),
    setup: async ({ loaded }) => ({ sun: loaded.mine ? 5 : 0, hook: { key: "b", uniforms: { uBase: { value: 1 } }, glsl: (s) => s + "// base", shade: (o) => ({ ...o, seen: true }), edit: () => calls.push("edit") } }),
    build: () => ({ update: () => calls.push("update"), quality: () => calls.push("quality"), dispose: () => calls.push("dispose") }),
  };
  const m = await all();
  const look = m.index.weatherLook("day-wind", base);
  const loaded = await look.load({});
  assert.deepEqual(loaded, { mine: true });
  const b = await build("day-wind", { base, loaded });
  assert.equal(b.look.sun, 5);
  assert.ok(b.look.hook.uniforms.uBase);
  assert.equal(b.look.skyPars, "float baseSky;");
  assert.equal(b.look.skyGlsl, "c *= 0.9;");
  assert.equal(b.look.hook.shade({ tag: "x" }, {}).seen, true);
  b.look.hook.edit({ vertexShader: "", fragmentShader: "" }, "x", {});
  b.extra.quality(1, {});
  b.step(frame(1));
  b.extra.dispose();
  assert.deepEqual(calls, ["edit", "quality", "update", "dispose"]);
  assert.equal(b.look.weather.relit, false);
  assert.equal(b.look.weather.active, true);
});

test("surfaces read the weather of the look they are built in", async () => {
  const m = await all();
  const calm = m.inputs.weatherInputs({ look: { id: "midday" } });
  assert.equal(calm.wet + calm.snow + calm.night, 0);
  assert.equal(calm.stdLight() + calm.stdSurface(), "");
  for (const name of RELIT) {
    const b = await build(name), W = m.inputs.weatherInputs(b.light);
    assert.equal(W, b.look.weather);
    assert.equal(W.wet, name.includes("rain") ? 1 : 0);
    assert.equal(W.snow, name.includes("snow") ? 1 : 0);
    assert.equal(W.lit, name.startsWith("night"));
    assert.equal(W.banks.length, W.lit ? 4 : 0);
    for (const fn of ["wxGustAt", "wxFly", "wxSnowOn", "wxWetOn", "wxFalloff", "wxVisible", "wxAddVisible", "wxAddLight", "wxStandsAt", "wxStandsOn", "wxAddShade", "wxReflect"]) assert.ok(W.glsl.includes(`${fn}(`), fn);
    balanced(W.glsl + W.stdLight({ player: true }) + W.stdSurface());
    b.step(frame(1)); b.step(frame(1.05));
    assert.equal(W.wind.speed, 6);
    assert.ok(W.uniforms.uWxGust.value.y > 0);
    const rig = m.spec.rigFor(m.looks.weatherFor(name), W);
    assert.equal(rig.stadiumShadow, false);
    assert.equal(!!rig.floods, W.lit);
    assert.ok(!JSON.stringify(rig).includes("null"), name);
  }
  const rigged = m.inputs.createWeatherInputs({ ...m.spec.specFor(m.looks.weatherFor("night"), "night"), rigged: true });
  assert.equal(rigged.stdLight({ player: true }), "");
});

test("owned materials are left alone and get cross shadows when they ask", async () => {
  const b = await build("night"), W = b.look.weather;
  const o = { tag: "mine", weather: "own", fPars: W.glsl, light: "" };
  const out = b.look.hook.shade(o, {});
  assert.equal(out.light, "");
  assert.equal(out.fPars, W.glsl);
  if (W.rigged) assert.equal(b.step(frame(1)), 0);
  b.look.hook.shade({ ...o, light: "float v = wxAddVisible(vGxW.xy);" }, {});
  assert.ok(b.step(frame(1.1)) > 0);
});

test("cross shadows cover every player drawn", async () => {
  const m = await all();
  const dirs = m.looks.BANKS.map((b) => { const [x, y, z] = m.spec.dirOf(b); return { x, y, z }; });
  const c = m.cross.createCrossShadows(fakeRenderer(), dirs, [1, 1, 1, 1]);
  const list = [{ x: 5, y: 10 }, { x: 48, y: 85 }];
  c.draw(list);
  for (const p of list) {
    const u = (p.x - c.box.x) * c.box.z, v = (p.y - c.box.y) * c.box.w;
    assert.ok(u > 0 && u < 1 && v > 0 && v < 1);
  }
});

test("fixtures, banks and cloth a stadium lists are used", async () => {
  const m = await all();
  const B = m.looks.BANKS[1];
  const b = await build("night-rain", {
    stadium: {
      lamps: [{ at: [80, 20, 60], w: 8, h: 3, draw: "fixture" }, { at: [85, 60, 58], power: 0.5 }],
      banks: [{ at: [82, 16, 63], yaw: B.yaw, elev: B.elev }],
      flags: ["flag", "streamer", "banner"].map((kind, i) => ({ at: [i * 10, 160, 50], kind, trim: [1, 1, 1] })),
      bowl: { hw: 40, hl: 75, depth: 65, top: 55 },
    },
  });
  for (const n of ["lamp faces", "lamp glow", "lamp beams", "flags", "precipitation", "splashes", "veils"]) assert.ok(b.find(n), n);
  const W = b.look.weather;
  assert.deepEqual(W.banks[1].at, [82, 16, 63]);
  assert.equal(W.uniforms.uWxBankAt.value[1].z, 63);
  assert.equal(W.uniforms.uWxBowlK.value.y, 55);
  b.extra.group.traverse((o) => {
    if (!o.material || !o.material.isShaderMaterial) return;
    balanced(o.material.vertexShader + o.material.fragmentShader);
    assert.equal(o.geometry.userData.freeAfterUpload, true);
  });
  b.step(frame(1, null, { vision: { v: {} } }));
  assert.equal(b.find("lamp beams").visible, false);
  b.step(frame(1.1));
  assert.equal(b.find("lamp beams").visible, true);
  b.extra.quality(2, {});
  b.step(frame(1.2));
  assert.equal(b.find("lamp beams").visible, false);
  assert.equal(b.find("veils").visible, false);
  const none = await build("night", { stadium: { lamps: [], flags: [] } });
  for (const n of ["lamp faces", "lamp glow", "lamp beams", "flags"]) assert.equal(none.find(n), undefined, n);
});

test("lamp quads are read however their corners are stored", async () => {
  const m = await all(), { THREE } = m.shared;
  const q = [[0, 150, 60], [2, 150, 60], [2, 150, 61], [0, 150, 61]];
  for (const order of [[0, 1, 2, 3], [0, 1, 3, 2], [0, 3, 2, 1]]) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(order.flatMap((i) => q[i]), 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(order.flatMap(() => [0, -1, 0]), 3));
    g.setAttribute("aFin", new THREE.Float32BufferAttribute(order.flatMap(() => [1, 0.5, 0, 2]), 4));
    const [f] = m.lamps.findFixtures(g);
    const [a, b, c, d] = f.quads[0].q.map((p) => new THREE.Vector3(...p));
    assert.ok(Math.abs(a.distanceTo(c) - Math.hypot(2, 1)) < 1e-6);
    assert.ok(b.clone().sub(a).cross(d.clone().sub(a)).y < 0, "faces the wrong way");
  }
});

test("shafts of light keep clear of the main screens", async () => {
  const m = await all(), L = m.looks.weatherFor("night-rain");
  const screens = [{ at: [26.67, 160, 38], w: 40, h: 20 }];
  const over = { at: [26, 163, 58] }, beside = { at: [82, 16, 63] };
  assert.equal(m.lamps.createBeams([over], L, null, screens), null);
  const beams = m.lamps.createBeams([over, beside, { at: [84, 20, 63] }], L, null, screens);
  // The two fixtures side by side throw one shaft.
  assert.equal(beams.geometry.attributes.position.count, 4);
});

test("floodlight shaders are shared between looks", async () => {
  const m = await all();
  const list = [{ at: [80, 20, 60], draw: "face" }];
  const [x, y] = ["night", "dusk-rain"].map((n) => m.looks.weatherFor(n));
  for (const make of [m.lamps.createFaces, m.lamps.createGlow, m.lamps.createBeams]) assert.equal(make(list, x).material.fragmentShader, make(list, y).material.fragmentShader);
});

test("a change of wind moves no drop or cloth at once", async () => {
  const m = await all();
  const f = m.fall.createFall(m.looks.weatherFor("day-snow"));
  assert.equal(f.mesh.getObjectByName("splashes"), undefined);
  f.move(100, { x: 5, y: 0 });
  f.move(100.1, { x: 5, y: 0 });
  const was = f.uniforms.uShift.value.x;
  assert.ok(was > 0);
  f.move(100.1, { x: -5, y: 0 });
  assert.equal(f.uniforms.uShift.value.x, was);
  const c = m.cloth.createCloth();
  c.blow(50, { x: 2, y: 0 }); c.blow(50.05, { x: 2, y: 0 });
  const ph = c.U.uWxWave.value.x;
  c.blow(50.05, { x: 12, y: 0 });
  assert.equal(c.U.uWxWave.value.x, ph);
});

test("the air of each look fits gxAir", async () => {
  const m = await all();
  for (const name of RELIT) {
    const L = m.looks.weatherFor(name);
    const src = m.air.withAir("vec3 gxAir(vec3 col, vec3 w){ return col; }", L);
    assert.ok(src.includes("gxAirWas"));
    balanced(src);
    if (!(m.lighting.LIGHT_VERSION >= 2)) assert.ok(m.air.withAirIf(m.lighting.LIGHT_GLSL, L).includes("gxAirWas"));
    assert.equal(m.air.withAirIf("void main(){}", L), "void main(){}");
  }
});
