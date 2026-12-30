"use strict";

// Night rain and night snow are tuned to each venue through uniforms
// (qb/gfx/weather/venue-uniforms.js), so every venue shares one set of
// programs and a change of stadium compiles none of them anew.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const NAMES = ["uWxAirGlow", "uWxAirFar", "uWxVenue", "uGxRSpill"];
const HOMES = ["KC", "GB", "SF", "LAR", "SEA", "PIT", "DEN"];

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
    teams: "js/render/teams.js", looks: "gfx/render/looks/index.js", shared: "gfx/render/shared.js", lighting: "gfx/render/lighting.js",
    turf: "gfx/turf/turf.js", stadium: "gfx/render/stadium.js", crowd: "gfx/render/crowd.js", board: "gfx/scoreboard/board.js",
    mats: "gfx/sideline/materials.js", shade: "gfx/sideline/shade.js", trail: "gfx/football/look-trail.js",
    wx: "gfx/weather/looks.js", venues: "gfx/weather/venues.js", surfaces: "gfx/weather/surfaces.js", cloth: "gfx/weather/cloth.js",
    share: "gfx/weather/venue-uniforms.js",
  };
  const m = {};
  for (const [k, f] of Object.entries(names)) m[k] = await load(f);
  m.crowdData = { atlas: null, normals: null, cells: null, meta: JSON.parse(fs.readFileSync(path.join(qb, "gfx/render/assets/crowd/atlas.json"), "utf8")) };
  globalThis.Path2D = globalThis.DOMMatrix = function () { return blank(); };
  globalThis.document = { createElement: () => blank(), fonts: blank() };
  return (mods = m);
}

const themeFor = (m, team, kind) => m.teams.resolveTheme({ team, opponent: team === "CHI" ? "GB" : "CHI", seedKey: "venue-shaders", kickoff: "night", weather: { kind } });

// The same stadium and field every time, under the light of `home`.
async function build(m, home, kind) {
  const { THREE } = m.shared;
  const theme = themeFor(m, "KC", kind), at = themeFor(m, home, kind), renderer = fakeRenderer(), scene = new THREE.Scene();
  let look = await m.looks.resolveLook(undefined, at);
  look = { ...look, ...(await look.setup({ renderer, scene, settings: {}, theme: at, options: {} })) };
  const tex = () => new THREE.Texture();
  const assets = { sky: tex(), noise: tex(), concrete: tex(), surfaces: tex() };
  const light = m.lighting.createLighting(renderer, scene, assets, look);
  const turf = m.turf.createTurf({ light, assets, theme, bounds: { w: 80, h: 150 }, maps: { ready: new Promise(() => {}) } });
  const spot = { los: 35, togo: 10, down: 1 };
  const stadium = m.stadium.createStadium({ light, assets, theme, snap: spot });
  const crowd = m.crowd.createCrowd({ light, assets, seats: stadium.seats.slice(0, 50), theme, data: m.crowdData, density: 1 });
  const side = new THREE.Group(), pal = m.mats.createTable(4, 2), rig = m.mats.createTable(4, 7);
  const add = (name, mat) => { const o = new THREE.Mesh(new THREE.BufferGeometry(), mat); o.name = name; side.add(o); };
  add("props", m.mats.propMaterial(light, {}, pal, { value: 0 }));
  add("people", m.mats.peopleMaterial(light, {}, pal, rig));
  add("contact", m.mats.contactMaterial(light, {}));
  side.add(m.shade.createShade(light, 4).mesh);
  add("ball", light.std({}, { player: true, tag: "ball" }));
  add("led", m.board.scoreboardMaterial(light, tex()));
  add("shell", light.std({}, { tag: "shell", surface: "totalEmissiveRadiance += diffuseColor.rgb * vFin.w * 8.0;" }));
  const c = [1, 1, 1];
  side.add(m.trail.createSmear(THREE, light, { name: "smear", key: c, amb: c, body: c, pale: c }).mesh);
  scene.add(turf.mesh || turf.group, stadium.group, crowd.mesh || crowd.group, side);
  const parts = { light, assets, turf, stadium, crowd, sideline: { items: [], group: side } };
  const extra = await look.build({ renderer, scene, light, parts, theme, snap: spot, options: {} });
  scene.add(extra.group);
  light.finish(scene);

  const shaders = new Map(), seen = new Set();
  scene.traverse((o) => {
    const mat = o.material;
    if (!mat || seen.has(mat) || o === light.sky || (o.parent === extra.group && o.name !== "flags")) return;
    seen.add(mat);
    const lib = mat.isShaderMaterial ? mat : THREE.ShaderLib.standard;
    const sh = { vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader, uniforms: mat.isShaderMaterial ? { ...mat.uniforms } : {} };
    mat.onBeforeCompile(sh, renderer);
    shaders.set(`${shaders.size} ${o.name || mat.userData.gxTag || mat.type}`, { key: mat.customProgramCacheKey(), ...sh });
  });
  return { look, light, shaders, L: m.venues.forVenue(m.wx.weatherFor(`night-${kind}`), at) };
}

const near = (a, b, what) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-5, `${what}: ${a} is not ${b}`));

for (const kind of ["rain", "snow"]) {
  test(`night ${kind}: every venue shares its shaders and gets its own values`, async () => {
    const m = await all();
    const first = await build(m, HOMES[0], kind);
    assert.ok(first.shaders.size > 12, `${first.shaders.size} shaders`);
    const tuned = new Set();
    for (const home of HOMES) {
      const b = home === HOMES[0] ? first : await build(m, home, kind), what = `${home} night ${kind}`, { L } = b;
      tuned.add(L.tuned);
      assert.equal(b.look.hook.key, `wx-night-${kind}`, what);
      assert.equal(b.light.glsl, first.light.glsl, what);
      assert.equal(b.light.glslMore, first.light.glslMore, what);
      assert.deepEqual([...b.shaders.keys()], [...first.shaders.keys()], what);

      const U = b.light.U;
      near(U.uWxAirGlow.value.toArray(), L.air.glow, what);
      near(U.uWxAirFar.value.toArray(), L.air.far || [0, 0, 0], what);
      near(U.uWxVenue.value.toArray(), [...L.stands, 1.9 * L.led], what);
      near(U.uGxRSpill.value.toArray(), L.stands.map((v) => (v * L.crowd) / Math.PI), what);
      assert.equal(b.light.more.uGxRSpill, U.uGxRSpill);

      const readers = new Set();
      for (const [name, sh] of b.shaders) {
        const was = first.shaders.get(name), here = `${what}, ${name}`;
        // Cloth may keep a program of its own in each venue.
        if (name.endsWith(" flags") && sh.fragmentShader !== was.fragmentShader) { assert.notEqual(sh.key, was.key, here); continue; }
        if (!name.endsWith(" flags")) assert.equal(sh.key, was.key, here);
        assert.equal(sh.vertexShader, was.vertexShader, here);
        assert.equal(sh.fragmentShader, was.fragmentShader, here);
        for (const src of [sh.vertexShader, sh.fragmentShader]) for (const n of NAMES) {
          const i = src.indexOf(n);
          if (i < 0) continue;
          readers.add(name.split(" ")[1]);
          assert.match(src.slice(src.lastIndexOf("\n", i) + 1), /^uniform /, `${here}: ${n} read before it is declared`);
          assert.equal(sh.uniforms[n], U[n], `${here}: no ${n}`);
        }
      }
      for (const r of ["rails", "contact", "smear", "led", "shell", "ball"]) assert.ok(readers.has(r), `${what}: ${r} reads none of them (${[...readers]})`);
      assert.ok([...readers].some((r) => r.startsWith("crowd")), what);
    }
    assert.equal(tuned.size, HOMES.length);
  });
}

test("the older crowd, rails and stands read the same uniforms", async () => {
  const m = await all();
  const crowd = ["void main(){ float shade = gxBaked(mid + vec3(0.0, 0.0, 0.3), vec3(0.0)); vL = vec3(dot(uSunDir, right) * flip, uSunDir.z, dot(uSunDir, toCam)); }",
    "void main(){ vec3 direct = uSunCol * vF.x; vec3 c = alb * ao * (direct + amb); }"];
  const rails = ["void main(){}", "void main(){ vec3 L = uSunCol * 0.3183 * 0.6 * vI.z; }"];
  const code = (L) => JSON.stringify([
    m.surfaces.rawGlsl("crowd", ...crowd, L), m.surfaces.rawGlsl("rails", ...rails, L),
    ...["shell", "shell-flag"].flatMap((tag) => [true, false].map((r) => m.surfaces.dress({ tag, surface: "totalEmissiveRadiance += diffuseColor.rgb * vFin.w * 8.0;" }, L, r))),
  ]);
  for (const name of ["night-rain", "night-snow"]) {
    const L = m.wx.weatherFor(name), was = code(L);
    assert.match(was, /uWxVenue/);
    for (const homeKey of HOMES) assert.equal(code(m.venues.forVenue(L, { homeKey })), was, `${name} at ${homeKey}`);
  }
});

test("cloth whose code has changed keeps a program per venue", async () => {
  const m = await all();
  const L = m.venues.forVenue(m.wx.weatherFor("night-rain"), { homeKey: "GB" });
  const o = m.share.shareCloth(m.cloth.flagOptions(m.cloth.createCloth().U, L), L);
  assert.ok(/uWxVenue/.test(o.light) || /heritage/.test(o.post));
  assert.match(m.share.shareCloth({ light: "x;" }, L).post, /heritage/);
});

test("other looks keep their constants", async () => {
  const m = await all();
  const look = await m.looks.resolveLook("night");
  const out = await look.setup({ theme: { homeKey: "GB" } });
  for (const n of NAMES) assert.equal(out.hook.uniforms[n], undefined);
  assert.equal(out.rig.floods.sharedSpill, undefined);
});
