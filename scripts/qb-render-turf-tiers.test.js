"use strict";

// What the lower quality tiers of the turf leave out (qb/gfx/turf/tiers.js).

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
    shared: "gfx/render/shared.js", lighting: "gfx/render/lighting.js", looks: "gfx/render/looks/index.js", teams: "js/render/teams.js",
    inputs: "gfx/weather/inputs.js", wx: "gfx/weather/turf.js", turf: "gfx/turf/turf.js",
    tiers: "gfx/turf/tiers.js",
  };
  mods = {};
  for (const [k, f] of Object.entries(names)) mods[k] = await load(f);
  return mods;
}

const fakeRenderer = () => ({
  initTexture() {}, setRenderTargetTextures() {}, setRenderTarget() {}, getRenderTarget: () => ({ height: 720 }), clear() {}, render() {},
  getClearAlpha: () => 1, getClearColor: (c) => c, setClearColor() {}, properties: { get: () => ({}) },
});

const BANKS = [0, 1, 2, 3].map((i) => ({ dir: [Math.cos(i * 1.57) * 0.6, Math.sin(i * 1.57) * 0.6, 0.8], at: [26 + Math.cos(i * 1.57) * 50, 50 + Math.sin(i * 1.57) * 70, 60], color: [1, 1, 1], key: i === 0, glint: 0.9 }));
const WEATHER = {
  clear: null,
  wind: { id: "day-wind", kind: "wind", active: true },
  night: { id: "night", kind: "clear", time: "night", active: true, relit: true, night: 1, flood: 1, pool: 0.3, banks: BANKS },
  rain: { id: "day-rain", kind: "rain", active: true, relit: true, wet: 1, overcast: 1 },
  "night-rain": { id: "night-rain", kind: "rain", time: "night", active: true, relit: true, wet: 1, overcast: 1, night: 1, flood: 1, banks: BANKS },
  snow: { id: "day-snow", kind: "snow", active: true, relit: true, snow: 1, overcast: 1 },
};

async function build(m, kind = "clear", extra = {}, label = "KC") {
  const { THREE } = m.shared;
  const renderer = fakeRenderer(), scene = new THREE.Scene();
  const theme = m.teams.resolveTheme({ team: label, seedKey: "turf-test", kickoff: "day", weather: { kind: "clear" } });
  const look = await m.looks.resolveLook("midday", theme);
  if (WEATHER[kind]) look.weather = m.inputs.createWeatherInputs(WEATHER[kind]);
  const tex = () => new THREE.Texture();
  const assets = { sky: tex(), noise: tex(), concrete: tex(), surfaces: tex() };
  const light = m.lighting.createLighting(renderer, scene, assets, look);
  const asked = [];
  const std = (p, o) => { asked.push(o); return light.std(p, o); };
  const maps = { ready: Promise.resolve() };
  for (const n of Object.keys(m.turf.MAPS)) maps[n] = tex();
  const turf = m.turf.createTurf({ light: { ...light, std, ...extra }, assets, theme, maps, bounds: { w: 84, h: 152 } });
  scene.add(turf.mesh);
  light.finish(scene);
  await turf.ready;
  return { turf, scene, renderer, asked, maps };
}

function compile(m, mat, renderer) {
  const lib = m.shared.THREE.ShaderLib.standard;
  const sh = { vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader, uniforms: {} };
  mat.onBeforeCompile(sh, renderer);
  return sh;
}

for (const kind of Object.keys(WEATHER)) {
  test(`${kind}: the ground caps its filtering`, async () => {
    const m = await all();
    const { turf, renderer } = await build(m, kind);
    const src = compile(m, turf.mesh.material, renderer).fragmentShader;
    assert.match(src, /void tTiersCap\(/);
    assert.match(src, /if \(uQ\.w > 0\.5\) tTiersCap\(gx, gy\);/);
  });
}

test("the high tier and the capture of light take the full path", async () => {
  const m = await all();
  const { turf } = await build(m);
  const w = () => turf.uniforms.uQ.value.w;
  turf.quality("high"); assert.equal(w(), 0);
  turf.quality("medium"); assert.equal(w(), 1);
  turf.quality("low"); assert.equal(w(), 2);
  turf.quality(0); assert.equal(w(), 0);
  const { high, medium, low } = m.tiers.TIERS;
  assert.deepEqual([high.detail, high.grad, high.near, high.reach], [2, 1, 1, 1]);
  assert.ok(low.aniso <= medium.aniso && medium.aniso < high.aniso);
  assert.ok(low.reach <= medium.reach && medium.reach < high.reach);
  assert.ok(low.near < medium.near && medium.near < high.near);
});

test("snow keeps the side view of the canopy on the medium tier", async () => {
  const m = await all();
  const { turf } = await build(m, "snow");
  turf.quality("medium");
  const w = turf.uniforms.uQ.value.w;
  assert.ok(w > 0.5 && w < 0.9);
  assert.match(m.tiers.GATE.side, /uQ\.w < 0\.9/);
});

test("paint keeps its full filtering", async () => {
  const m = await all();
  const out = m.tiers.tierGround("vec2 gx = dx * gw, gy = dy * gw;\nvec3 alb = tPaint(grass, g, pp, gx, gy, max(ft, vec2(0.006)), cov, pshade, painted);", {});
  assert.match(out, /tPaint\(grass, g, pp, [^,]*tTiersX[^,]*, [^,]*tTiersY[^,]*, max\(ft, vec2\(0\.006\)\), cov, pshade, painted\);/);
});

test("a ground body that is not recognized is left alone", async () => {
  const m = await all();
  assert.equal(m.tiers.tierGround("vec3 c = vec3(1.0);", {}), "vec3 c = vec3(1.0);");
  const odd = m.tiers.tierGround("vec2 gx = dx, gy = dy;\nvec3 alb = tPaint(a, b);", {});
  assert.match(odd, /tTiersCap\(gx, gy\)/);
  assert.match(odd, /vec3 alb = tPaint\(a, b\);/);
});
