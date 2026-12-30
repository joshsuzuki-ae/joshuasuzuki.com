"use strict";

// Daylight fitted to each stadium (qb/gfx/render/lighting-venue*.js,
// lighting-stands.js), built without a GPU.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const gfx = path.join(__dirname, "..", "qb", "gfx");
const load = (file) => import(pathToFileURL(path.join(gfx, file)).href);
const D = Math.PI / 180;

let mods;
async function all() {
  if (mods) return mods;
  const [shared, lighting, venue, fit, stands, looks, day] = await Promise.all(
    ["shared", "lighting", "lighting-venue", "lighting-venue-fit", "lighting-stands", "looks/index", "lighting-day"].map((f) => load(`render/${f}.js`))
  );
  return (mods = { ...shared, lighting, venue, fit, stands, looks, day });
}

function fakeRenderer() {
  let target = null;
  return {
    autoClear: true,
    initTexture() {}, setRenderTargetTextures() {}, setRenderTarget(t) { target = t; }, getRenderTarget: () => target, clear() {},
    render() {}, readRenderTargetPixels() {},
    async readRenderTargetPixelsAsync(t, x, y, w, h, out) { out.fill(255); return out; },
    getClearAlpha: () => 1, getClearColor: (c) => c, setClearColor() {}, properties: { get: () => ({}) },
    extensions: { has: () => false }, getContext: () => ({}), info: { render: { calls: 1, triangles: 1 }, reset() {} },
  };
}

function build(m, look) {
  const scene = new m.THREE.Scene(), renderer = fakeRenderer();
  const light = m.lighting.createLighting(renderer, scene, { sky: new m.THREE.Texture() }, look);
  return { scene, renderer, light };
}
function shaderOf(m, mat) {
  const lib = mat.isShaderMaterial ? mat : m.THREE.ShaderLib.standard;
  const sh = { vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader, uniforms: { ...(mat.uniforms || {}) } };
  mat.onBeforeCompile(sh, null);
  return sh;
}
function sound(src, what) {
  assert.doesNotMatch(src, /NaN|undefined|Infinity|\[object/, what);
  assert.equal(src.split("{").length, src.split("}").length, `${what}: braces`);
  assert.equal(src.split("(").length, src.split(")").length, `${what}: parentheses`);
}
const declared = (src, name) => (src.match(new RegExp(`uniform\\s+vec4[^;]*\\b${name}\\b`, "g")) || []).length;

// A wall `tall` yards high, 60 yards west of midfield.
function wall(m, tall) {
  const g = new m.THREE.BoxGeometry(4, 200, tall);
  g.translate(m.CENTER_X - 60, m.MID_Y, tall / 2);
  const o = new m.THREE.Mesh(g);
  o.layers.set(m.BAKED_SHADOW);
  return o;
}
function castOf(m, look, tall) {
  const { scene, light } = build(m, look);
  scene.add(wall(m, tall));
  light.bake();
  const e = light.U.uBakedM.value.elements;
  light.dispose();
  return Math.asin(-e[10] / Math.hypot(e[2], e[6], e[10]));
}

// A stand-in stadium: seats that see `sky` of the sky and a grey shell.
function stadiumOf(m, venue, sky = 0.85, grey = 170) {
  const seats = Array.from({ length: 700 }, (_, i) => ({ x: -20, y: i % 100, z: 10, sky }));
  const g = new m.THREE.BufferGeometry(), n = 3;
  g.setAttribute("position", new m.THREE.BufferAttribute(new Float32Array([-20, 40, 0, -20, 60, 0, -20, 50, 20]), 3));
  g.setAttribute("aNrm", new m.THREE.BufferAttribute(new Int8Array(n * 4).map((_, i) => (i % 4 === 0 ? 127 : 0)), 4, true));
  g.setAttribute("aCol", new m.THREE.BufferAttribute(new Uint8Array(n * 4).fill(grey), 4, true));
  g.setIndex([0, 1, 2]);
  const shell = new m.THREE.Mesh(g); shell.name = "shell";
  const group = new m.THREE.Group(); group.add(shell);
  return { venue, seats, group };
}
async function fitted(m, name, team, st) {
  const theme = { homeKey: team };
  let look = await m.looks.resolveLook(name, theme);
  const b = build(m, look), settings = { exposure: look.exposure };
  const extra = await look.build({ renderer: b.renderer, scene: b.scene, light: b.light, parts: { stadium: st }, theme, settings, options: {} });
  return { ...b, look, settings, extra };
}

const KINDS = { KC: "cauldron", SF: "mast", SEA: "span", LAR: "halo", PIT: "open", DEN: "open", CHI: "heritage", GB: "heritage" };

test("a daylight look carries the venue of its home team", async () => {
  const m = await all();
  for (const team of Object.keys(KINDS)) for (const name of ["afternoon", "midday"]) {
    const look = await m.looks.resolveLook(name, { homeKey: team });
    assert.equal(look.venue.home, team);
    assert.equal(typeof look.build, "function");
  }
  assert.equal((await m.looks.resolveLook("afternoon")).venue, undefined);
  const kit = (primary) => m.fit.venueFor({ home: { abbr: "SEA", primary } }).kit;
  assert.ok(kit("#002244") < kit("#c8102e") && kit("#c8102e") < kit("#d3bc8d"));
  assert.ok(Number.isFinite(kit("navy")));
});

test("relit weather, night and odd themes pass through untouched", async () => {
  const m = await all(), theme = { homeKey: "KC" };
  const night = await m.looks.resolveLook("night", theme);
  assert.equal(night.venue, undefined);
  const plain = { ...(await m.looks.resolveLook("afternoon")) };
  for (const look of [{ ...plain, rig: {} }, { ...plain, stageSun: false }, { ...plain, weather: { relit: true } }, { ...m.lighting.LOOK }]) assert.equal(m.venue.venueLook(look, theme), look);
  for (const t of [null, undefined, {}, "x", { time: "day" }]) assert.equal(m.venue.venueLook(plain, t), plain);
  assert.equal(m.venue.venueExt({}), null);
  assert.equal(m.venue.venueExt(), null);
  const { light } = build(m, { ...plain, venue: { kind: "span" }, rig: { stadiumShadow: true } });
  assert.equal(light.U.uGxVenue, undefined);
});

test("setup and build of the look still run", async () => {
  const m = await all(), calls = [], mine = { hide: [] };
  const base = await m.looks.resolveLook("afternoon");
  const own = m.venue.venueLook({ ...base, build: async () => (calls.push("own"), mine) }, { homeKey: "SEA" });
  let b = build(m, own);
  assert.equal(await own.build({ light: b.light, parts: { stadium: stadiumOf(m, "span") } }), mine);
  assert.ok(b.light.U.uGxVenue.value.w > 0);
  const wrapped = m.venue.venueLook({ ...base, setup: async () => ({ sun: 5, build: async () => (calls.push("later"), mine) }) }, { homeKey: "SEA" });
  const look = { ...wrapped, ...(await wrapped.setup({})) };
  assert.equal(look.sun, 5);
  b = build(m, look);
  assert.equal(await look.build({ light: b.light, parts: { stadium: stadiumOf(m, "span") } }), mine);
  assert.ok(b.light.U.uGxVenue.value.w > 0);
  assert.deepEqual(calls, ["own", "later"]);
  // Parts that are missing or bare do no harm.
  const bare = await m.looks.resolveLook("midday", { homeKey: "KC" });
  b = build(m, bare);
  for (const ctx of [undefined, {}, { light: {}, parts: {} }, { light: b.light, parts: { stadium: {} } }]) assert.equal(await bare.build(ctx), null);
  assert.equal(b.light.U.uGxVenue.value.w, 0);
  await bare.build({ light: b.light, parts: { stadium: { venue: "cauldron" } } });
  assert.ok(b.light.U.uGxVenue.value.toArray().every(Number.isFinite));
});

test("the fit scales the look's own values", async () => {
  const m = await all();
  const base = await m.looks.resolveLook("afternoon");
  const run = async (k) => {
    const look = m.venue.venueLook({ ...base, tune: { ...base.tune, stands: 2 * k }, exposure: 0.7 * k }, { homeKey: "SEA" });
    const { light } = build(m, look), settings = { exposure: look.exposure };
    const ctx = { light, parts: { stadium: stadiumOf(m, "span", 0.6) }, settings };
    await look.build(ctx); await look.build(ctx);
    return [light.U.uGxTune.value.z, settings.exposure];
  };
  const [a, b] = [await run(1), await run(1.5)];
  assert.ok(Math.abs(b[0] / a[0] - 1.5) < 1e-6 && Math.abs(b[1] / a[1] - 1.5) < 1e-6);
  for (const kind of [...new Set(Object.values(KINDS)), "unknown"]) for (const name of ["afternoon", "midday"]) {
    const look = await m.looks.resolveLook(name);
    for (const M of [m.fit.measure(stadiumOf(m, kind, 0.4, 250)), m.fit.measure(stadiumOf(m, kind, 1, 40)), m.fit.measure(null)]) {
      const F = m.fit.fitFor(M, { ...look, venue: { kind, kit: M.cover > 0.5 ? 0 : 0.5 } });
      assert.ok(Math.abs(Math.log2(F.exposure)) < 0.2, `${kind} exposure`);
      for (const [k, s] of Object.entries(F.tune)) assert.ok(k in m.day.TUNE && s > 0.3 && s < 2.5, `${kind} ${k}`);
      assert.ok([...F.venue, ...F.venue2].every((v) => Number.isFinite(v) && v > -0.9 && v < 4), kind);
    }
  }
});

test("cover and paleness are read from what was built", async () => {
  const m = await all();
  const roofed = m.fit.measure(stadiumOf(m, "span", 0.5, 230)), open = m.fit.measure(stadiumOf(m, "span", 0.95, 90));
  assert.ok(roofed.cover > 0.9 && open.cover === 0);
  assert.ok(roofed.pale > 0.9 && open.pale === 0);
  const look = await m.looks.resolveLook("afternoon");
  const r = m.fit.fitFor(roofed, look), o = m.fit.fitFor(open, look);
  assert.ok(r.tune.stands > o.tune.stands && r.tune.crowd > o.tune.crowd);
  assert.ok(r.venue[0] > o.venue[0] && r.venue[2] > o.venue[2], "more lift under cover, more hold on pale stone");
  const worn = (kit) => m.fit.fitFor(open, { ...look, venue: { kit } }).tune.crowd;
  assert.ok(worn(0.01) > worn(0.2), "a crowd in dark shirts takes more");
});

test("the cast follows the height of the stadium", async () => {
  const m = await all();
  const look = { ...(await m.looks.resolveLook("afternoon", { homeKey: "CHI" })), yaw: 180 * D, elev: 40 * D, shadeElev: 52 * D, shadeClear: 0.75 };
  const near = (a, b) => assert.ok(Math.abs(a - b) < 0.3 * D, `${a / D} vs ${b / D}`);
  // A low wall casts from the sun's own height, never lower.
  near(castOf(m, look, 20), 40 * D);
  // Between the two it casts from where the wanted share is in sun.
  const mid = castOf(m, look, 50);
  assert.ok(mid > 41 * D && mid < 51 * D, String(mid / D));
  // A tall wall casts from higher, up to a limit.
  assert.ok(castOf(m, look, 75) > 53 * D);
  near(castOf(m, look, 300), 52 * D + 0.21);
  // Without a venue, or where the look wants the whole field lit, it stays.
  near(castOf(m, { ...look, venue: undefined }, 20), 52 * D);
  near(castOf(m, { ...look, shadeClear: 0.95 }, 20), 52 * D);
  const { scene } = build(m, look), cam = new m.THREE.Camera();
  cam.layers.set(m.BAKED_SHADOW);
  assert.equal(m.venue.castElev(look, scene, cam), look.shadeElev);
});

const SHELL = { tag: "stadium-shell", role: "stands", fPars: "varying vec4 vMat; float stThru = 0.0, stHaze = 0.0; vec3 stEmit = vec3(0.0);", light: "// own light" };

test("every stadium shares the same programs", async () => {
  const m = await all();
  const keys = [];
  for (const [team, kind] of Object.entries(KINDS)) {
    const { light, scene } = await fitted(m, "afternoon", team, stadiumOf(m, kind, team === "SEA" ? 0.5 : 0.9));
    const mats = [SHELL, { tag: "stadium-signs", role: "stands" }, { tag: "stadium-glass", role: "stands" }, { tag: "stadium-shell", role: "stands" }].map((o) => light.std({}, o));
    light.finish(scene);
    keys.push(mats.map((x) => x.customProgramCacheKey()).join());
    for (const x of mats) {
      const sh = shaderOf(m, x);
      sound(sh.fragmentShader, kind);
      assert.equal(sh.uniforms.uGxVenue, light.U.uGxVenue);
      assert.equal(declared(sh.fragmentShader, "uGxVenue"), 1);
    }
    const src = shaderOf(m, mats[0]).fragmentShader;
    assert.ok(src.indexOf("// own light") < src.indexOf("gheld"), "the hold comes after the shell's own light");
    assert.ok(!shaderOf(m, mats[3]).fragmentShader.includes("stThru"));
  }
  assert.equal(new Set(keys).size, 1);
});

const CROWD_VERT = (m, light) => `${light.glsl}\nuniform vec3 uSkyAvg;\n${light.glslMore}
// <gx-crowd-lift>
uniform vec4 uGxTune, uGxForm, uGxForm2, uGxForm3;
vec3 gxCrowdLift(vec3 w, vec3 face, float sky, float vis) { return vec3(0.123); }
// </gx-crowd-lift>
void main(){ vec3 amb = vec3(0.0); amb += gxCrowdLift(position, vec3(1.0), 1.0, 0.0); gl_Position = vec4(amb * uGxTune.w, 1.0); }`;

test("lighting takes over the lift of a crowd lit per vertex", async () => {
  const m = await all();
  const { light, scene } = await fitted(m, "afternoon", "KC", stadiumOf(m, "cauldron"));
  const mats = ["crowd", "crowd-shade"].map((tag) => {
    const mat = new m.THREE.ShaderMaterial({ uniforms: { ...light.U }, vertexShader: CROWD_VERT(m, light), fragmentShader: "void main(){ gl_FragColor = vec4(1.0); }" });
    mat.userData.gxTag = tag;
    scene.add(new m.THREE.Mesh(new m.THREE.BufferGeometry(), mat));
    return mat;
  });
  light.finish(scene);
  for (const mat of mats) {
    const sh = shaderOf(m, mat), v = sh.vertexShader;
    sound(v, "crowd");
    assert.ok(!v.includes("0.123"));
    assert.equal(v.split("vec3 gxCrowdLift(vec3 w, vec3 face, float sky, float vis)").length, 2);
    assert.ok(v.includes("gxStandFill(") && v.includes("gxStandAt("));
    for (const u of ["uGxTune", "uGxForm", "uGxForm2", "uGxForm3", "uGxVenue", "uGxVenue2"]) { assert.equal(declared(v, u), 1, u); assert.equal(sh.uniforms[u], light.U[u]); }
    assert.equal(m.stands.crowdLift(v), v);
    assert.equal(sh.fragmentShader, mat.fragmentShader);
  }
  // Anything else is left alone.
  for (const v of ["void main(){}", "// <gx-crowd-lift>\nvoid main(){}", `uniform vec4 uGxTune;\n${CROWD_VERT(m, light)}`, "// <gx-crowd-lift>\n// </gx-crowd-lift>"]) assert.equal(m.stands.crowdLift(v), v);
});

test("the older crowd, rails and flags take the same lift", async () => {
  const m = await all();
  const { light, scene } = await fitted(m, "midday", "PIT", stadiumOf(m, "open"));
  const end = "gl_FragColor = vec4(gxAir(c, vW), 1.0); }";
  const crowd = `${light.glsl} uniform vec3 uSkyAvg; varying vec4 vP, vF; varying vec3 vL, vW; void main(){ vec3 alb = vec3(1.0); vec3 n = vec3(0.0, 0.0, 1.0); float low = 1.0; float ao = 1.0; vec3 direct = vec3(0.0); vec3 amb = vec3(0.0); vec3 c = alb + vF.x + vP.a; ${end}`;
  const rails = `${light.glsl} uniform vec3 uSkyAvg; varying vec3 vW; varying vec4 vI; varying vec3 vLight; void main(){ vec3 alb = vec3(0.1); vec3 c = alb * vI.w; ${end}`;
  for (const [tag, src] of [["crowd", crowd], ["stadium-rails", rails]]) {
    const out = m.stands.rawStands(tag, src);
    assert.ok(out && out.includes("gxStandFill(uSkyAvg"), tag);
    sound(out, tag);
    assert.equal(m.stands.rawStands(tag, out), null);
  }
  const mat = new m.THREE.ShaderMaterial({ uniforms: { ...light.U }, vertexShader: "void main(){}", fragmentShader: crowd });
  mat.userData.gxTag = "crowd";
  scene.add(new m.THREE.Mesh(new m.THREE.BufferGeometry(), mat));
  const file = path.join(gfx, "stadium", "materials.js");
  let flag = null;
  if (fs.existsSync(file)) {
    const { flagMesh, railMaterial } = await load("stadium/materials.js");
    flag = flagMesh(light, [{ at: [0, 0, 50], color: [1, 0, 0], tall: 2, len: 3 }], { uSt: { value: new m.THREE.Vector4() } });
    scene.add(flag);
    assert.ok(m.stands.rawStands("stadium-rails", railMaterial(light, { U: {} }).fragmentShader));
  }
  light.finish(scene);
  const sh = shaderOf(m, mat);
  assert.equal(sh.vertexShader, "void main(){}");
  assert.equal(sh.uniforms.uGxVenue, light.U.uGxVenue);
  if (flag) {
    const v = shaderOf(m, flag.material).vertexShader;
    sound(v, "flags");
    assert.ok(v.includes("gxStandFill(uSkyAvg"), "flags take the lift");
    assert.equal(m.stands.flagLight(v), v);
  }
});
