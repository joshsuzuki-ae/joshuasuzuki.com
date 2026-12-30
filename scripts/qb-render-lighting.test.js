"use strict";

// Lighting, shadows and the frame pipeline of the new renderer
// (qb/gfx/render/lighting*.js, pipeline*.js, looks/), built without a GPU.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL, fileURLToPath } = require("node:url");

const dir = path.join(__dirname, "..", "qb", "gfx", "render");
const load = (file) => import(pathToFileURL(path.join(dir, file)).href);

let mods;
async function all() {
  if (mods) return mods;
  const [shared, lighting, rig, shade, shadows, warm, sky, pipe, grade, lens, passes, looks] = await Promise.all(
    ["shared", "lighting", "lighting-rig", "lighting-shade", "lighting-shadows", "lighting-warm", "lighting-sky", "pipeline", "pipeline-grade", "pipeline-lens", "pipeline-passes", "looks/index"].map((f) => load(`${f}.js`))
  );
  return (mods = { ...shared, lighting, rig, shade, shadows, warm, sky, pipe, grade, lens, passes, looks });
}

function fakeRenderer(more = {}) {
  let target = null;
  const r = {
    draws: [], reads: 0, sync: 0, autoClear: true,
    initTexture() {}, setRenderTargetTextures() {}, setRenderTarget(t) { target = t; }, getRenderTarget: () => target, clear() {},
    render(s, c) { r.draws.push({ s, c, target, over: s.overrideMaterial, mat: s.children[0] && s.children[0].material }); },
    readRenderTargetPixels() { r.sync++; },
    async readRenderTargetPixelsAsync(t, x, y, w, h, out) { r.reads++; out.fill(255); return out; },
    getClearAlpha: () => 1, getClearColor: (c) => c, setClearColor() {}, properties: { get: () => ({}) },
    extensions: { has: () => false }, getContext: () => ({}), info: { render: { calls: 1, triangles: 1 }, reset() {} },
    ...more,
  };
  return r;
}

const NIGHT = {
  stadiumShadow: false, shadow: 0.85, pool: 0.3, skyAvg: [0.13, 0.14, 0.17], probe: [0.16, 0.17, 0.2], lift: 0.05,
  key: { player: 0.7, stands: 0 }, air: { color: [0.02, 0.02, 0.03], scatter: 0, rise: 0.24 },
  floods: { banks: [{ yaw: -0.56, elev: 0.77, power: 1.7 }, { at: [-30, 90, 60], power: 1.2, falloff: 0.5 }], spill: [1.9, 2, 2.1] },
};
const OVERCAST = { stadiumShadow: false, overcast: 1, shadow: 0.5, softness: 3, skyAvg: [0.46, 0.5, 0.56], air: { start: 16, scatter: 0, height: 60 } };

function build(m, look = {}, r = fakeRenderer()) {
  const scene = new m.THREE.Scene();
  const light = m.lighting.createLighting(r, scene, { sky: new m.THREE.Texture() }, { ...m.lighting.LOOK, ...look });
  return { r, scene, light };
}
function shaderOf(m, mat) {
  const lib = m.THREE.ShaderLib.standard;
  const sh = { vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader, uniforms: {} };
  mat.onBeforeCompile(sh, null);
  return sh;
}
function sound(src, what) {
  assert.doesNotMatch(src, /NaN|undefined|Infinity|\[object/, what);
  assert.equal(src.split("{").length, src.split("}").length, `${what}: braces`);
  assert.equal(src.split("(").length, src.split(")").length, `${what}: parentheses`);
}

test("the names other parts use are still exported", async () => {
  const m = await all();
  const want = {
    lighting: "LOOK sunDir LIGHT_GLSL editLast createLighting", shadows: "LIVE_HALF LIVE_RANGE shadowTarget LIVE_NEAR_GLSL LIVE_SOFT_GLSL GROUND_GLSL createGroundMap",
    pipe: "createPipeline makeLut", grade: "GRADE makeLut", passes: "VERT AO BLUR DOWN UP FINAL", looks: "LOOKS DEFAULT_LOOK resolveLook lookName",
  };
  for (const [mod, names] of Object.entries(want)) for (const n of names.split(" ")) assert.ok(m[mod][n] !== undefined, `${mod}.${n}`);
  const { light } = build(m);
  for (const n of "U sun sky look glsl shade std finish bake capture follow vision quality dispose".split(" ")) assert.ok(light[n], n);
  for (const n of "uBaked uBakedM uSunDir uSunCol uHazeCol uHaze uVis uVisCone uFill uSkyAvg uSky uSkyK uSkyTint uGxGround uGxLiveK uGxBounce uGxAmb".split(" ")) assert.ok(light.U[n], n);
  assert.equal(light.version, m.lighting.LIGHT_VERSION);
});

test("daylight rakes across the field, so shadows fall in view", async () => {
  const m = await all();
  for (const name of ["midday", "afternoon"]) {
    const look = await m.looks.resolveLook(name), d = m.lighting.sunDir(look);
    assert.ok(Math.abs(d.x) > Math.abs(d.y) && d.z > 0.5, name);
    assert.ok(look.shadeElev >= look.elev, `${name}: the stadium casts from no lower than the sun`);
    const file = fileURLToPath(look.skyMap.url);
    assert.ok(fs.statSync(file).size < 400000, name);
    assert.ok(fs.readFileSync(path.join(dir, "CREDITS.md"), "utf8").includes(path.basename(file)), `${name}: sky is credited`);
  }
  // A look with light of its own takes none of the afternoon's finish.
  const own = await m.looks.resolveLook({ setup() {}, stageSun: false });
  assert.equal(own.skyMap, undefined); assert.equal(own.skyFinish, undefined);
  assert.ok((await m.looks.resolveLook({ exposure: 1 })).skyMap);
});

test("cloud laid over a daylight sky takes that sky's finish", async () => {
  const m = await all(), cloud = "c *= 0.9; // cloud";
  const sky = (look) => build(m, look).light.sky.material.fragmentShader;
  const over = sky({ ...(await m.looks.resolveLook("afternoon")), skyGlsl: cloud });
  assert.ok(over.indexOf(cloud) > 0 && over.indexOf(cloud) < over.indexOf(m.sky.SKY_LOOK_GLSL));
  for (const look of [{ skyGlsl: cloud }, await m.looks.resolveLook({ skyGlsl: cloud }), { skyGlsl: cloud, skyFinish: false }]) {
    assert.ok(sky(look).includes(cloud) && !sky(look).includes(m.sky.SKY_LOOK_GLSL));
  }
});

test("the shared GLSL keeps its signatures and declares only its own uniforms", async () => {
  const m = await all();
  const names = (g) => [...g.matchAll(/uniform\s+(?:highp\s+)?\w+\s+(\w+)/g)].map((x) => x[1]).sort();
  for (const rig of [undefined, NIGHT, OVERCAST]) {
    const { light } = build(m, { rig });
    for (const f of ["float gxBaked(vec3 w, vec3 n)", "vec3 gxAir(vec3 col, vec3 w)", "vec3 gxVision(vec3 col, vec3 w)"]) assert.ok(light.glsl.includes(f), f);
    assert.deepEqual(names(light.glsl), names(m.lighting.LIGHT_GLSL));
    sound(light.glsl, "glsl"); sound(light.glslMore, "glslMore");
    for (const f of ["gxAmbient", "gxBounce", "gxKey", "gxPool", "gxBankDir", "gxBankCol", "gxFloods", "gxCross", "gxSpill", "gxLit"]) assert.match(light.glslMore, new RegExp(`\\w+ ${f}\\(`));
    for (const [, list] of light.glslMore.matchAll(/uniform\s+\w+\s+([\w, ]+);/g)) for (const u of list.split(",").map((s) => s.trim())) assert.ok(light.more[u] && light.U[u], u);
    assert.doesNotMatch(light.glslMore, /uGxGround|uSkyAvg|uGxAmb/);
  }
});

test("roles follow tags unless one is asked for", async () => {
  const { rig } = await all();
  assert.equal(rig.roleOf({ tag: "ball", player: true }), "ball");
  assert.equal(rig.roleOf({ tag: "xs-people-fade", player: true }), "player");
  assert.equal(rig.roleOf({ tag: "shell-flag" }), "stands");
  assert.equal(rig.roleOf({ tag: "led" }), "screen");
  assert.equal(rig.roleOf({ tag: "g-flat" }), "field");
  assert.equal(rig.roleOf({ tag: "whatever" }), "prop");
  assert.equal(rig.roleOf({ tag: "shell", role: "prop" }), "prop");
});

test("every role shades soundly in every kind of light", async () => {
  const m = await all();
  const hand = { hook: { uniforms: { uGxAmb: { value: new m.THREE.Vector2(1, 0) } } } };
  for (const look of [{}, { rig: NIGHT }, { rig: OVERCAST }, hand]) {
    const { light } = build(m, look);
    const keys = new Set();
    for (const role of m.rig.ROLES) {
      const mat = light.std({}, { tag: "t", role, vertexLight: true, occ: "0.8", cloth: "0.5", post: "outgoingLight *= 1.0;", rim: 0.5 });
      const sh = shaderOf(m, mat);
      sound(sh.fragmentShader, role); sound(sh.vertexShader, role);
      assert.match(sh.fragmentShader, /gxSun = gxFieldSun\([^\n]*\);/);
      assert.ok(sh.fragmentShader.includes("vec3 geometryPosition = - vViewPosition;") && sh.fragmentShader.includes("vec3 totalDiffuse"));
      assert.ok(sh.vertexShader.includes("#define GX_LIGHT 2"));
      assert.ok(mat.customProgramCacheKey().includes("|gx-t"));
      keys.add(mat.customProgramCacheKey());
    }
    if (light.rig.apply) assert.ok(keys.size > 2, "roles that shade differently get programs of their own");
    else assert.ok(shaderOf(m, light.std({}, { player: true })).fragmentShader.includes(m.shade.PLAYER_WAS));
  }
});

test("a hook sees unknown options and the material", async () => {
  const m = await all();
  let seen, edited;
  const { light, scene } = build(m, { weather: { id: "x" }, hook: { shade(o) { seen = o; return o; }, edit(sh, tag, mat) { edited = [tag, mat]; } } });
  const mat = light.std({}, { tag: "a", weather: "own" });
  light.finish(scene);
  shaderOf(m, mat);
  assert.equal(seen.weather, "own"); assert.equal(seen.role, "prop");
  assert.deepEqual(edited, ["a", mat]);
  assert.equal(light.look.weather.id, "x");
});

test("a rig fills in defaults and drops what cannot be", async () => {
  const { rig, lighting } = await all();
  const day = rig.resolveRig(lighting.LOOK);
  assert.ok(day.apply && day.stadiumShadow && !day.floodlit);
  const r = rig.resolveRig({ ...lighting.LOOK, rig: { ...NIGHT, softness: 99, key: 0.5, floods: { banks: Array(12).fill({ yaw: 1, elev: 1 }) } } });
  assert.equal(r.softness, 4); assert.equal(r.key.stands, 0.5); assert.equal(r.banks.length, rig.MAX_BANKS);
  assert.equal(rig.resolveRig({ ...lighting.LOOK, rig: { floods: NIGHT.floods } }).floods.shadows, 0);
  assert.ok(rig.groundShare(rig.resolveRig({ ...lighting.LOOK, rig: NIGHT }), [5, 5, 5], [0, 0.6, 0.8]) > 0);
});

test("an unadapted field takes the banks' light through the key light", async () => {
  const m = await all();
  const a = build(m, { rig: NIGHT }).light, b = build(m, { rig: NIGHT }).light;
  a.std({}, { tag: "g-flat", body: "" });
  b.std({}, { tag: "g-flat", body: "", ownFloods: true });
  assert.ok(a.sun.intensity > b.sun.intensity);
  assert.equal(b.sun.intensity, m.lighting.LOOK.sun);
});

test("cross shadows follow the players drawn", async () => {
  const m = await all();
  const { light, r } = build(m, { rig: NIGHT });
  assert.equal(light.U.uGxGround.value, light.more.uGxRCross.value);
  const n = r.draws.length;
  light.frame({}, null, { out: { list: [{ x: 20, y: 40 }, { x: 30, y: 45 }] } });
  assert.equal(r.draws.length, n + 1);
  const box = light.more.uGxRBox.value, u = (25 - box.x) * box.z;
  assert.ok(u > 0.3 && u < 0.7);
  light.frame({ blind: true }, null, { out: { list: [{ x: 20, y: 40 }] } });
  light.frame({}, null, { out: { list: [] } });
  assert.equal(r.draws.length, n + 1);
  light.bake();
  assert.equal(r.draws.length, n + 1, "no stadium shade to bake");
  light.dispose();
});

test("the stadium's shadow map fits its casters within budget", async () => {
  const m = await all(), { THREE } = m;
  const { light, scene, r } = build(m);
  const shell = new THREE.Mesh(new THREE.BoxGeometry(200, 260, 60), new THREE.MeshBasicMaterial());
  shell.position.set(m.CENTER_X, m.MID_Y, 30); shell.layers.enable(m.BAKED_SHADOW);
  scene.add(shell);
  light.bake();
  const first = r.draws.find((d) => d.s === scene);
  const t = first.target;
  assert.ok(t.width * t.height <= m.shadows.BAKED_MOST);
  assert.equal(light.U.uBaked.value, t.depthTexture);
  for (const p of [[0, 0, 0], [53, 100, 0], [-70, -75, 55]]) {
    const c = new THREE.Vector3(...p).applyMatrix4(light.U.uBakedM.value);
    assert.ok([c.x, c.y, c.z].every((v) => v > 0 && v < 1), `inside: ${p}`);
  }
  const before = r.draws.map((d) => [d.target, d.over || d.mat]);
  r.draws.length = 0;
  light.bake();
  assert.deepEqual(r.draws.map((d) => [d.target, d.over || d.mat]), before, "a rebake makes nothing new");
  assert.equal(r.sync, 0); assert.equal(r.reads, 1);
  assert.equal(scene.overrideMaterial, null);
  light.dispose();
  // A readback that never arrives holds nothing up.
  const stuck = fakeRenderer({ readRenderTargetPixelsAsync: () => new Promise(() => {}) });
  const map = m.shadows.createGroundMap(stuck);
  map.bake(scene, first.c, new THREE.Matrix4(), null, 0.02, t.depthTexture);
  assert.equal(await map.measure(5), false);
  assert.equal(map.around(m.CENTER_X, m.MID_Y), 1);
  map.dispose();
});

test("programs outlive a build only where a pipeline keeps them", async () => {
  const { warm, THREE } = await all();
  const r = fakeRenderer(), make = () => new THREE.MeshBasicMaterial();
  const freed = (mat) => { const o = { n: 0 }; mat.addEventListener("dispose", () => o.n++); return o; };
  const a = warm.shared(r, "k", make), fa = freed(a);
  warm.unshare(r, "k", a);
  assert.equal(fa.n, 1);
  warm.keepKit(r);
  const b = warm.shared(r, "k", make), fb = freed(b);
  warm.unshare(r, "k", b);
  assert.equal(warm.shared(r, "k", make), b); assert.equal(fb.n, 0);
  warm.releaseKit(r);
  assert.equal(fb.n, 1);
  assert.equal(warm.warmUp(r, new THREE.Scene()), null);
});

function eye(m, from, to, fov) {
  const c = new m.THREE.PerspectiveCamera(fov, 1.6, 0.3, 1200);
  c.position.set(...from); c.lookAt(...to); c.updateMatrixWorld(true);
  return c;
}

test("only long-lens replays get shallow focus", async () => {
  const m = await all(), { lensFor } = m.lens;
  const long = eye(m, [-20, 40, 14], [26, 50, 1], 14), wide = eye(m, [26, 5, 21], [26, 60, 0], 50), steep = eye(m, [26, 45, 60], [26, 50, 0], 14);
  const f = { replay: true, focus: [26, 50] };
  const on = lensFor(f, long, {});
  assert.ok(on.dof > 0.9 && Math.abs(on.focus - 48.8) < 1);
  for (const [fr, c] of [[{ ...f, replay: false }, long], [{ ...f, eyes: 3 }, long], [{ ...f, vision: { v: {} } }, long], [{ ...f, lens: false }, long], [f, wide], [f, steep], [{ ...f, art: { tele: {} } }, long], [{ ...f, art: { aids: true, coach: false }, lines: true }, long]]) assert.equal(lensFor(fr, c, {}).dof, 0);
  assert.equal(lensFor(f, long, { dof: 0 }).dof, 0);
  assert.ok(lensFor({ ...f, coach: true, lines: false, art: null }, long, {}).dof > 0.9, "QB1's directed replay");
  const asked = lensFor({ ...f, lens: { focus: 30, dof: 0.5 } }, wide, {});
  assert.equal(asked.focus, 30); assert.equal(asked.dof, 0.5);
});

test("the grade keeps black and white in order and calms strong reds", async () => {
  const { grade } = await all();
  const N = 16, at = (d, r, g, b) => [...d.slice(((b * N + g) * N + r) * 4, ((b * N + g) * N + r) * 4 + 3)];
  const plain = grade.makeLut(N).image.data, calm = grade.makeLut(N, { red: 1, toe: 0.5, balance: [1, 1, 0.98] }).image.data;
  for (const d of [plain, calm]) for (let i = 1; i < N; i++) assert.ok(at(d, i, i, i)[1] >= at(d, i - 1, i - 1, i - 1)[1]);
  const spread = (c) => Math.max(...c) - Math.min(...c);
  assert.ok(spread(at(calm, 14, 2, 2)) < spread(at(plain, 14, 2, 2)));
});

test("the pipeline runs its passes and hands the overlay the scene's light", async () => {
  const m = await all();
  const r = fakeRenderer(), pipe = m.pipe.createPipeline(r);
  pipe.resize(640, 400, { samples: 4, ao: true, bloom: true, level: 0 });
  pipe.restyle({ exposure: 0.7 }, { red: 0.5 });
  const { scene } = build(m, {}, r);
  const cam = eye(m, [-20, 40, 14], [26, 50, 1], 14);
  const run = (fr) => { r.draws.length = 0; let ctx; if (fr) pipe.frame(fr, cam); pipe.render(scene, cam, (a, b, c) => (ctx = c)); return { ctx, fin: r.draws[r.draws.length - 1].mat.uniforms, ease: (r.draws.find((d) => d.mat && d.mat.uniforms && d.mat.uniforms.uMeter) || { mat: { uniforms: { uMeter: { value: {} } } } }).mat.uniforms.uMeter.value.z, lens: r.draws.some((d) => d.mat && d.mat.uniforms && d.mat.uniforms.uLens && d.target.width > 1) }; };
  assert.equal(run(null).ease, 1);
  let o = run({ now: 1, cut: true });
  assert.equal(o.ease, 1, "the first frame shown ignores the warm-up frame's exposure");
  assert.equal(o.ctx.color, pipe.target.texture); assert.ok(Math.abs(o.ctx.exposure - 1.12) < 1e-9);
  assert.equal(o.fin.uFilm.value.x, 1); assert.equal(o.fin.uMore.value.x, 1); assert.ok(!o.lens);
  o = run({ now: 1.016, replay: true, focus: [26, 50] });
  assert.ok(o.lens); assert.equal(o.fin.uMore.value.y, 1);
  assert.ok(o.ease > 0 && o.ease < 0.1);
  o = run(null);
  assert.ok(!o.lens, "a frame nobody described stays sharp");
  pipe.resize(448, 280, { samples: 2, ao: false, bloom: true, level: 2 });
  o = run({ now: 1.03, replay: true, focus: [26, 50] });
  assert.ok(!o.lens); assert.equal(o.fin.uFilm.value.w, 0);
  scene.userData.gxLight = { hand: true };
  o = run({ now: 1.05 });
  assert.equal(o.fin.uFilm.value.x, 0); assert.equal(o.fin.uMore.value.x, 0);
  for (const [k, src] of Object.entries(m.passes)) sound(src, k);
  pipe.dispose();
});
