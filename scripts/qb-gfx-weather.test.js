"use strict";

// Night, rain, snow and wind looks of the new renderer (qb/gfx/weather/).
// They edit shader source other modules write, so this builds those
// modules without a GPU and checks that every edit still finds its place.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const source = (file) => fs.readFileSync(path.join(qb, file), "utf8");

// A canvas that takes every call and draws nothing.
let pixels = null;
function blank() {
  const fn = function () { return any; };
  const kept = new Map();
  const any = new Proxy(fn, {
    get: (_, k) => (kept.has(k) ? kept.get(k) : k === Symbol.toPrimitive ? () => 0 : k === "then" ? undefined : k === Symbol.iterator ? [][Symbol.iterator] : k === "data" ? (pixels ||= new Uint8ClampedArray(4096 * 4096 * 4)) : k === "length" ? 0 : any),
    set: (_, k, v) => (kept.set(k, v), true),
    apply: () => any,
  });
  return any;
}

const fakeRenderer = () => ({
  initTexture() {}, setRenderTargetTextures() {}, setRenderTarget() {}, getRenderTarget: () => null, clear() {}, render() {},
  getClearAlpha: () => 1, getClearColor: (c) => c, setClearColor() {}, properties: { get: () => ({}) },
});

let mods;
async function all() {
  if (mods) return mods;
  const names = {
    policy: "js/gameday/policy.js", teams: "js/render/teams.js", looks: "gfx/render/looks/index.js", wx: "gfx/weather/looks.js",
    shared: "gfx/render/shared.js", lighting: "gfx/render/lighting.js", turf: "gfx/turf/turf.js", stadium: "gfx/render/stadium.js",
    crowd: "gfx/render/crowd.js", mats: "gfx/sideline/materials.js", cloth: "gfx/weather/cloth.js", fall: "gfx/weather/fall.js", glsl: "gfx/weather/glsl.js",
  };
  mods = {};
  for (const [k, f] of Object.entries(names)) mods[k] = await load(f);
  const atlas = JSON.parse(source("gfx/render/assets/crowd/atlas.json"));
  mods.crowdData = { atlas: null, normals: null, cells: null, meta: atlas };
  globalThis.Path2D = globalThis.DOMMatrix = function () { return blank(); };
  globalThis.document = { createElement: () => blank(), fonts: blank() };
  return mods;
}
const themeFor = (m, kickoff, kind) => m.teams.resolveTheme({ seedKey: "weather-test", kickoff, weather: { kind } });

// One world built as render/world.js builds it, as far as materials go.
async function build(m, kickoff, kind, options = { precipitation: true }) {
  const { THREE } = m.shared;
  const theme = themeFor(m, kickoff, kind), renderer = fakeRenderer(), scene = new THREE.Scene();
  let look = await m.looks.resolveLook(undefined, theme);
  look = { ...look, ...(await look.setup({ renderer, scene, settings: {}, theme, options })) };
  const tex = () => new THREE.Texture();
  const assets = { sky: tex(), noise: tex(), concrete: tex(), surfaces: tex() };
  const light = m.lighting.createLighting(renderer, scene, assets, look);
  const turf = m.turf.createTurf({ light, assets, theme, bounds: { w: 80, h: 150 }, maps: { ready: new Promise(() => {}) } });
  const spot = { los: 35, togo: 10, down: 1 };
  const stadium = m.stadium.createStadium({ light, assets, theme, snap: spot });
  const crowd = m.crowd.createCrowd({ light, assets, seats: stadium.seats.slice(0, 50), theme, data: m.crowdData, density: 1 });
  const maps = {}, pal = m.mats.createTable(4, 2), rig = m.mats.createTable(4, 7);
  const extraMats = [m.mats.propMaterial(light, maps, pal, { value: 0 }), m.mats.peopleMaterial(light, maps, pal, rig), m.mats.contactMaterial(light, maps)];
  for (const tag of ["gear-mask", "gear-low", "skin-pbr", "ball"]) extraMats.push(light.std({}, { player: true, tag, fPars: "varying float vIn;" }));
  const side = new THREE.Group();
  for (const mat of extraMats) side.add(new THREE.Mesh(new THREE.BufferGeometry(), mat));
  scene.add(turf.mesh, stadium.group, crowd.mesh, side);
  const parts = { light, assets, turf, stadium, crowd, sideline: { items: [], group: side } };
  const extra = await look.build({ renderer, scene, light, parts, theme, snap: spot, options });
  scene.add(extra.group);
  light.finish(scene);
  const shaders = [];
  scene.traverse((o) => {
    const mat = o.material;
    if (!mat || !mat.userData.gxHooked || mat.seenOnce) return;
    mat.seenOnce = true;
    const lib = mat.isShaderMaterial ? mat : THREE.ShaderLib.standard;
    const sh = { vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader, uniforms: mat.isShaderMaterial ? mat.uniforms : {} };
    mat.onBeforeCompile(sh, renderer);
    shaders.push(sh);
  });
  extra.quality(2, {});
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(26, 20, 8); camera.lookAt(26, 40, 0); camera.updateMatrixWorld(true);
  extra.update({ state: { weather: { wind: { x: 6, y: 0 } } }, now: 1 }, camera, { out: { list: [{ x: 26, y: 38 }] } });
  return { look, light, extra, shaders };
}

test("every kickoff and weather the game draws has a look", async () => {
  const m = await all();
  assert.deepEqual(Object.keys(m.teams.KICKOFFS).sort(), [...m.wx.TIMES].sort());
  for (const time of m.wx.TIMES) for (const kind of m.wx.KINDS) {
    const theme = themeFor(m, time, kind);
    assert.equal(theme.time, time);
    assert.equal(theme.weather, kind);
    const name = m.policy.gfxLook(theme);
    assert.ok(name && m.looks.LOOKS[name], `${time}/${kind} has no look`);
    assert.equal(m.policy.chooseRenderer({ theme }).renderer, "current");
    const L = m.wx.weatherFor(name);
    if (time !== "night" && kind === "clear") { assert.equal(L, null); continue; }
    assert.ok(L, name);
    assert.equal(L.time, time); assert.equal(L.kind, kind);
    const look = await m.looks.resolveLook(undefined, theme);
    assert.equal(!!(look.overlay && look.overlay.snow), kind === "snow");
    if (L.relit) assert.equal(look.stageSun, false);
    else {
      const dry = await m.looks.resolveLook(undefined, themeFor(m, time, "clear"));
      for (const k of ["yaw", "elev", "sun", "exposure"]) assert.equal(look[k], dry[k]);
    }
  }
});

test("clear daylight resolves to the renderer's own looks", async () => {
  const m = await all();
  assert.equal(m.policy.gfxLook({ time: "day", weather: "clear" }), "midday");
  assert.equal(m.policy.gfxLook({ time: "dusk", weather: "clear" }), "afternoon");
});

for (const [time, kind] of [["night", "clear"], ["night", "rain"], ["night", "snow"], ["day", "rain"], ["day", "snow"], ["dusk", "snow"], ["dusk", "wind"]]) {
  test(`${time}/${kind} finds its places in every shader`, async () => {
    const m = await all();
    const b = await build(m, time, kind);
    assert.ok(b.shaders.length > 10);
    for (const s of b.shaders) for (const src of [s.vertexShader, s.fragmentShader]) {
      assert.doesNotMatch(src, /NaN|undefined|Infinity/);
      assert.equal(src.split("{").length, src.split("}").length);
    }
    assert.ok(b.shaders.some((s) => s.vertexShader.includes("wxCloth(")), "streamers ignore the wind");
    assert.ok(b.extra.group.getObjectByName("flags"), "no flags were found in the stadium");
    const falls = !!b.extra.group.getObjectByName("precipitation");
    assert.equal(falls, kind === "rain" || kind === "snow");
    if (kind !== "wind") {
      assert.ok(b.shaders.some((s) => /vec3 lit = wxLight\(/.test(s.fragmentShader)));
      assert.ok(b.shaders.some((s) => /vec3 sun = wxBlade\(/.test(s.vertexShader)));
    }
    if (kind === "snow") {
      // Edges of the lines of play show only while the turf draws those lines.
      const edges = b.shaders.flatMap((s) => s.fragmentShader.split("\n").filter((l) => /gBand\([^)]*uLines\.x, (ew|0\.23)/.test(l)).map((l) => [s.fragmentShader, l]));
      assert.ok(edges.some(([, l]) => l.includes("ew")) && edges.some(([, l]) => l.includes("back.y")));
      for (const [src, l] of edges) assert.match(src.slice(src.indexOf(l) - 240, src.indexOf(l) + l.indexOf('gBand')), /if \(uLines\.z > 0\.5\) \{[^}]*$/);
    }
    assert.equal(!!b.extra.group.getObjectByName("lamp glow"), time === "night");
    b.extra.dispose();
  });
}

test("precipitation can be turned off", async () => {
  const m = await all();
  const b = await build(m, "night", "snow", { precipitation: false });
  assert.equal(b.extra.group.getObjectByName("precipitation"), undefined);
});

test("less falls at lower quality", async () => {
  const m = await all();
  const f = m.fall.createFall(m.wx.weatherFor("day-rain"));
  f.quality(0); const full = f.mesh.geometry.drawRange.count;
  f.quality(2);
  assert.ok(f.mesh.geometry.drawRange.count < full && f.mesh.geometry.drawRange.count > 0);
  f.move(3, { x: 5, y: -5 });
  assert.ok(f.uniforms.uDrift.value.x > 0 && f.uniforms.uDrift.value.y < 0);
});

test("cloth lifts downwind as in today's renderer", async () => {
  const m = await all();
  const c = m.cloth.createCloth(), w = c.U.uWxWind.value;
  c.blow(1, { x: 0, y: 2 });
  assert.deepEqual(w.toArray(), [0, 1, 0.5, 2]);
  c.blow(1, { x: -10, y: 0 });
  assert.deepEqual(w.toArray(), [-1, 0, 1, 10]);
  c.blow(1, null);
  assert.deepEqual(w.toArray(), [-1, 0, 0, 0]);
  const pos = new Float32Array([3, 0, 10, 3.5, 0, 10, 4, 0, 10]), anim = new Uint8Array([0, 128, 255]);
  const [s] = m.cloth.streamers([{ x: 10, y: 20, yaw: 0, model: { lods: [{ count: 3, pos, anim }] } }]);
  assert.ok(Math.abs(s.root[0] - 13) < 0.01 && Math.abs(s.run[0] - 1) < 0.01);
});

test("the surfaces these looks read are still there", () => {
  const body = source("gfx/anim/body.js");
  for (const k of ["varying vec4 vSurf", "varying vec3 vRest", '"gear-mask"', '"gear-pbr"', '"gear-low"', '"skin-pbr"']) assert.ok(body.includes(k), k);
  assert.ok(source("gfx/anim/players.js").includes('tag: "ball"'));
});

test("a missing anchor is an error", async () => {
  const m = await all();
  assert.equal(m.glsl.num(2), "2.0");
  assert.equal(m.glsl.num(1.000001), "1.0");
  assert.throws(() => m.glsl.swap("a", "b", "c"));
});

test("game code does not import the weather looks", () => {
  for (const dir of ["js", "js/gameday"]) for (const f of fs.readdirSync(path.join(qb, dir))) {
    if (f.endsWith(".js")) assert.ok(!source(`${dir}/${f}`).includes("gfx/weather"), f);
  }
});
