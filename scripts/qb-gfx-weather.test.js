"use strict";

// Night, rain, snow and wind looks of the new renderer (qb/gfx/weather/).
// They edit shader source other modules write, so this builds those
// modules without a GPU and checks that every edit still finds its place
// and that each name its code uses is declared there.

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

// Reading GLSL without a GPU, loosely: enough to tell whether a name the
// looks use is declared where they use it.

const words = (s) => new Set(s.trim().split(/\s+/));
const TYPES = words(`void float int uint bool vec2 vec3 vec4 ivec2 ivec3 ivec4 uvec2 uvec3 uvec4 bvec2 bvec3 bvec4
  mat2 mat3 mat4 mat2x2 mat2x3 mat2x4 mat3x2 mat3x3 mat3x4 mat4x2 mat4x3 mat4x4
  sampler2D sampler3D samplerCube sampler2DArray sampler2DShadow samplerCubeShadow sampler2DArrayShadow samplerCubeArray isampler2D usampler2D`);
// What GLSL and three supply, as far as these looks use it.
const GIVEN = words(`if else for while do return break continue discard true false const uniform varying attribute in out inout flat
  precision highp mediump lowp struct layout invariant centroid
  abs sign floor ceil fract round trunc mod min max clamp mix step smoothstep pow exp log exp2 log2 sqrt inversesqrt
  sin cos tan asin acos atan radians degrees length distance dot cross normalize reflect refract faceforward transpose
  dFdx dFdy fwidth texture texture2D textureCube textureLod textureGrad texelFetch textureSize lessThan greaterThan any all not
  cameraPosition viewMatrix modelMatrix modelViewMatrix projectionMatrix normalMatrix position normal uv uv1 color isOrthographic instanceMatrix`);
const isName = (t) => t !== undefined && /^[A-Za-z_]/.test(t);
const statements = (s) => (s || "").replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, "").split(/(?<=[;{}\n])/).map((t) => t.trim()).filter(Boolean);

// Notes in `into` the statements of `now` that `was` did not have.
function note(into, was, now) {
  if (!now || was === now) return;
  const old = new Set(statements(was));
  for (const s of statements(now)) if (!old.has(s)) into.add(s);
}

// What three declares of its own that these looks use, by stage.
const THREE_NAMES = {
  vertexShader: ["transformed", "objectNormal", "mvPosition", "saturate"],
  fragmentShader: ["saturate", "inverseTransformDirection", "diffuseColor", "roughnessFactor", "metalnessFactor", "totalEmissiveRadiance", "nonPerturbedNormal", "material", "reflectedLight"],
};
const checked = new WeakSet();
function checkThree(THREE) {
  if (checked.has(THREE)) return;
  checked.add(THREE);
  const expand = (s) => s.replace(/^[ \t]*#include +<([\w\d./]+)>/gm, (_, k) => expand(THREE.ShaderChunk[k] || ""));
  for (const [stage, names] of Object.entries(THREE_NAMES)) {
    const src = expand(THREE.ShaderLib.standard[stage]);
    for (const n of names) assert.match(src, new RegExp(`\\b(\\w+|#define)\\s+${n}\\b`), `three no longer declares ${n}`);
  }
}

function undeclared(src, fresh, known = []) {
  const top = new Set(known), structs = new Set(), missing = new Set();
  const text = statements(src).map((s) => (fresh.has(s) ? `\u0001${s}\u0002` : s)).join("\n")
    .replace(/^[ \t\u0001]*#[^\n]*(?:\\\n[^\n]*)*/gm, (d) => {
      const m = /#\s*define\s+(\w+)/.exec(d);
      if (m) top.add(m[1]);
      return "";
    });
  const T = text.match(/(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?\w*|[A-Za-z_]\w*|[^\t\n ]/g) || [];
  const isType = (t) => TYPES.has(t) || structs.has(t);
  const stack = [top];
  const list = []; // bracket depth of each running `float a = 1.0, b;`
  let on = false, depth = 0, head = false, prev = "";
  const declare = (n) => stack[stack.length - 1].add(n);
  for (let i = 0; i < T.length; i++) {
    const t = T[i];
    if (t === "\u0001" || t === "\u0002") { on = t === "\u0001"; continue; }
    const next = T[i + 1];
    if (t === "(" || t === "[") depth++;
    else if (t === ")" || t === "]") {
      if (list[list.length - 1] === depth) list.pop();
      depth--;
    } else if (t === "{") {
      if (!head) stack.push(new Set());
      head = false; list.push(-1);
    } else if (t === "}") {
      if (stack.length > 1) stack.pop();
      while (list.length && list.pop() !== -1);
    } else if (t === ";") {
      if (list[list.length - 1] === depth) list.pop();
      if (head) { stack.pop(); head = false; }
    } else if (t === "," && isName(next) && !isType(next) && list[list.length - 1] === depth) declare(T[++i]);
    else if (isName(t) && prev !== ".") {
      if (t === "struct" && isName(next)) { structs.add(next); declare(T[++i]); }
      else if (isType(t) && isName(next)) {
        declare(next);
        if (T[i + 2] === "(" && stack.length === 1) { stack.push(new Set()); head = true; }
        else list.push(depth);
        i++;
      } else if (on && !isType(t) && !GIVEN.has(t) && !t.startsWith("gl_") && !stack.some((s) => s.has(t))) missing.add(t);
    }
    prev = T[i];
  }
  return [...missing];
}

// The first `fPars` string after `tag` in anim/body.js, whose real
// materials need a loaded model.
function declared(tag) {
  const body = source("gfx/anim/body.js"), at = body.indexOf(`"${tag}"`);
  assert.ok(at >= 0, `anim/body.js has no "${tag}"`);
  const m = /fPars:\s*(["`])((?:(?!\$\{)[\s\S])*?)\1/.exec(body.slice(at));
  assert.ok(m, `no plain fPars after "${tag}" in anim/body.js`);
  return m[2];
}
// Whether any source under these paths reads the weather inputs.
function reads(where) {
  const at = path.join(qb, where);
  if (!fs.existsSync(at)) return false;
  const files = fs.statSync(at).isDirectory() ? fs.readdirSync(at, { recursive: true }).map((f) => `${where}/${f}`) : [where];
  return files.some((f) => f.endsWith(".js") && /weather\/inputs\.js|weather:\s*["']own["']/.test(source(f)));
}
const playersOwn = () => reads("gfx/anim/body.js") || reads("gfx/players");
const PLAYERS = ["gear-mask", "gear-pbr", "gear-low", "skin-pbr"];
const PARTS = ["vPars", "vMain", "fPars", "color", "surface", "normal", "light", "body"];
const post = () => ({ x: 10, y: 20, yaw: 0, model: { lods: [{ count: 3, pos: new Float32Array([3, 0, 10, 3.5, 0, 10, 4, 0, 10]), anim: new Uint8Array([0, 128, 255]) }] } });
function joints() {
  const at = (x, z) => [26 + x, 38, z];
  return {
    k: 1, pelvis: at(0, 1), chest: at(0, 1.4), neck: at(0, 1.6), head: at(0, 1.8),
    legs: [-0.1, 0.1].map((x) => ({ hip: at(x, 1), knee: at(x, 0.5), ankle: at(x, 0.1) })),
    arms: [-0.25, 0.25].map((x) => ({ sh: at(x, 1.5), hand: at(x, 1) })),
  };
}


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
  const meta = "gfx/render/assets/crowd/atlas.json";
  const atlas = fs.existsSync(path.join(qb, meta)) ? JSON.parse(source(meta)) : {};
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
  checkThree(THREE);
  // Watch what the look adds to each material.
  const hook = look.hook, shared = new Set(), fresh = new Map(), tags = new Set();
  let shell = {}, stage = "turf";
  // Parts that answer the weather themselves (weather/inputs.js) skip the
  // checks on the older adapters.
  const owns = (o, mat) => (o && o.weather === "own") || !!(mat && mat.userData && mat.userData.weather === "own");
  const sideOwn = reads("gfx/sideline");
  const owned = { turf: reads("gfx/turf") || reads("gfx/weather/turf.js"), stadium: [...fs.readdirSync(path.join(qb, "gfx/render")).filter((f) => f.startsWith("stadium")).map((f) => `gfx/render/${f}`), "gfx/stadium", "gfx/render/crowd.js"].some(reads), cloth: sideOwn, people: sideOwn, players: playersOwn() };
  const freshOf = (mat) => fresh.get(mat) || fresh.set(mat, new Set(shared)).get(mat);
  look.hook = {
    ...hook,
    glsl(src) { const g = hook.glsl(src); note(shared, src, g); return g; },
    shade(o, mat) {
      const n = hook.shade(o, mat) || o;
      tags.add(o.tag);
      if (owns(o, mat) && o.tag !== "ball") owned[stage] = true;
      if (o.tag === "shell") shell = o;
      // The flags' own code comes in already added to the shell's.
      for (const k of PARTS) note(freshOf(mat), o.tag === "shell-flag" ? shell[k] : o[k], n[k]);
      return n;
    },
    edit(sh, tag, mat) {
      const { vertexShader: v, fragmentShader: f } = sh;
      hook.edit(sh, tag, mat);
      tags.add(tag);
      if (owns(null, mat)) owned[ownerOf.get(mat) || "stadium"] = true;
      note(freshOf(mat), v, sh.vertexShader); note(freshOf(mat), f, sh.fragmentShader);
    },
  };
  let strokes = 0;
  renderer.render = (s) => s.traverse((o) => { strokes = (o.geometry && o.geometry.instanceCount) || strokes; });
  const tex = () => new THREE.Texture();
  const assets = { sky: tex(), noise: tex(), concrete: tex(), surfaces: tex() };
  const light = m.lighting.createLighting(renderer, scene, assets, look);
  const ownerOf = new Map();
  const turf = m.turf.createTurf({ light, assets, theme, bounds: { w: 80, h: 150 }, maps: { ready: new Promise(() => {}) } });
  const spot = { los: 35, togo: 10, down: 1 };
  const mark = (root, who) => root && root.traverse && root.traverse((o) => o.material && ownerOf.set(o.material, who));
  mark(turf.mesh || turf.group, "turf");
  stage = "stadium";
  const stadium = m.stadium.createStadium({ light, assets, theme, snap: spot });
  const crowd = m.crowd.createCrowd({ light, assets, seats: (stadium.seats || []).slice(0, 50), theme, data: m.crowdData, density: 1 });
  mark(stadium.group, "stadium"); mark(crowd.mesh || crowd.group, "stadium");
  stage = "cloth";
  const maps = {}, pal = m.mats.createTable(4, 2), rig = m.mats.createTable(4, 7);
  const fade = m.mats.createTable(4, 2);
  // A sideline that answers the weather itself may build its materials another way.
  const sideMat = (make) => { if (!sideOwn) return [make()]; try { const x = make(); return x && x.isMaterial ? [x] : []; } catch { return []; } };
  const extraMats = [...sideMat(() => m.mats.propMaterial(light, maps, pal, { value: 0 })), ...sideMat(() => m.mats.propMaterial(light, maps, pal, { value: 0 }, fade))];
  stage = "people";
  extraMats.push(...sideMat(() => m.mats.peopleMaterial(light, maps, pal, rig)), ...sideMat(() => m.mats.peopleMaterial(light, maps, pal, rig, true)), ...sideMat(() => m.mats.contactMaterial(light, maps)));
  stage = "players";
  if (!owned.players) for (const tag of PLAYERS) extraMats.push(light.std({}, { player: true, tag, fPars: declared(tag) }));
  extraMats.push(light.std({}, { player: true, tag: "ball" }));
  const side = new THREE.Group();
  for (const mat of extraMats) side.add(new THREE.Mesh(new THREE.BufferGeometry(), mat));
  stage = "weather";
  scene.add(...[turf.mesh || turf.group, stadium.group, crowd.mesh || crowd.group, side].filter(Boolean));
  const parts = { light, assets, turf, stadium, crowd, sideline: { items: [post()], group: side } };
  if (stadium.lamps || stadium.flags) owned.stadium = true;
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
    sh.missing = ["vertexShader", "fragmentShader"].flatMap((k) => undeclared(sh[k], freshOf(mat), mat.isShaderMaterial ? [] : THREE_NAMES[k]));
    shaders.push(sh);
  });
  extra.quality(2, {});
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(26, 20, 8); camera.lookAt(26, 40, 0); camera.updateMatrixWorld(true);
  const update = (it) => { strokes = 0; extra.update({ state: { weather: { wind: { x: 6, y: 0 } } }, now: 1 }, camera, { out: { list: [it] } }); return strokes; };
  const plain = update({ x: 26, y: 38 }), posed = update({ x: 26, y: 38, J: joints() });
  const sky = new Set();
  note(sky, "", look.skyPars); note(sky, "", look.skyGlsl);
  const skyMissing = look.skyGlsl ? undeclared(light.sky.material.fragmentShader, sky) : [];
  return { owned, look, light, extra, shaders, tags, strokes: { plain, posed }, skyMissing, L: m.wx.weatherFor(m.policy.gfxLook(theme)) };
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
    assert.equal(m.policy.chooseRenderer({ theme }).renderer, m.policy.GFX_DEFAULT ? "new" : "current");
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

// night/wind is the same program as night/clear.
const BUILT = [["night", "clear"], ["night", "rain"], ["night", "snow"], ["day", "rain"], ["day", "snow"], ["day", "wind"], ["dusk", "rain"], ["dusk", "snow"], ["dusk", "wind"]];
for (const [time, kind] of BUILT) {
  test(`${time}/${kind} finds its places in every shader`, async () => {
    const m = await all();
    const b = await build(m, time, kind);
    const anyOwn = Object.values(b.owned).some(Boolean);
    assert.ok(b.shaders.length > 10);
    for (const s of b.shaders) for (const src of [s.vertexShader, s.fragmentShader]) {
      assert.doesNotMatch(src, /NaN|undefined|Infinity/);
      assert.equal(src.split("{").length, src.split("}").length);
    }
    for (const s of b.shaders) assert.deepEqual(s.missing, [], "weather code uses names its shader does not declare there");
    assert.deepEqual(b.skyMissing, []);
    assert.equal(b.look.hook.uniforms.uWxRun.value[0].w, 1, "no streamer was tied");
    if (!b.owned.cloth) assert.equal(b.shaders.filter((s) => s.vertexShader.includes("uniform vec4 uWxRoot")).length, 2, "streamers ignore the wind");
    if (!b.owned.stadium) assert.ok(b.extra.group.getObjectByName("flags"), "no flags were found in the stadium");
    const falls = !!b.extra.group.getObjectByName("precipitation");
    assert.equal(falls, kind === "rain" || kind === "snow");
    if (kind !== "wind") {
      const want = [...(b.owned.stadium ? [] : ["crowd", "rails", "shell", "shell-flag", "led", "glass"]), ...(b.owned.turf ? [] : ["sward"]), ...(b.owned.cloth ? [] : ["xs-props-fade"]), ...(b.owned.people ? [] : ["xs-people-fade"])];
      for (const t of want) assert.ok(b.tags.has(t), `no material tagged "${t}"`);
      const rigged = b.look.weather.rigged;
      if (!rigged) for (const s of b.shaders) if (/\bgxGround\s*\(/.test(s.fragmentShader) || (!anyOwn && s.fragmentShader.includes("vGxW"))) assert.ok(s.fragmentShader.includes("gxGroundWas("));
      if (rigged && b.L.cross) assert.ok(b.look.rig.floods.shadows > 0);
      else assert.equal(!!b.L.cross, b.strokes.plain > 0);
      if (b.L.cross && !rigged) assert.ok(b.strokes.posed > b.strokes.plain);
      if (!b.owned.turf) {
        assert.ok(b.shaders.some((s) => /vec3 lit = wxLight\(/.test(s.fragmentShader)));
        assert.ok(b.shaders.some((s) => /vec3 sun = wxBlade\(/.test(s.vertexShader)));
      }
    }
    if (kind === "snow" && !b.owned.turf) {
      // Ground and blades both draw the field's boundary.
      assert.ok(b.shaders.some((s) => s.fragmentShader.includes("wxBound(p, ft, ins.x)")));
      assert.ok(b.shaders.some((s) => s.vertexShader.includes("wxBound(p, ft, ins.x)")));
      // Edges of the lines of play show only while the turf draws those lines.
      const edges = b.shaders.flatMap((s) => s.fragmentShader.split("\n").filter((l) => /gBand\([^)]*uLines\.x, (ew|0\.23)/.test(l)).map((l) => [s.fragmentShader, l]));
      assert.ok(edges.some(([, l]) => l.includes("ew")) && edges.some(([, l]) => l.includes("back.y")));
      for (const [src, l] of edges) assert.match(src.slice(src.indexOf(l) - 240, src.indexOf(l) + l.indexOf('gBand')), /if \(uLines\.z > 0\.5\) \{[^}]*$/);
    }
    if (!b.owned.stadium) assert.equal(!!b.extra.group.getObjectByName("lamp glow"), time === "night");
    const held = [];
    b.extra.group.traverse((o) => { if (o.geometry) for (const x of [o.geometry, o.material]) { held.push(false); const i = held.length - 1; x.addEventListener("dispose", () => { held[i] = true; }); } });
    b.extra.dispose();
    assert.ok((held.length || b.owned.stadium) && held.every(Boolean), "dispose left something held");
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
  const [s] = m.cloth.streamers([post()]);
  assert.ok(Math.abs(s.root[0] - 13) < 0.01 && Math.abs(s.run[0] - 1) < 0.01);
});

test("zooming or climbing moves no drop through the world", async () => {
  const m = await all();
  for (const name of ["night-rain", "day-snow"]) {
    const src = m.fall.createFall(m.wx.weatherFor(name)).mesh.material.vertexShader.replace(/\/\/[^\n]*/g, "");
    // What each local is made from.
    const made = {};
    const keep = (n, e) => { made[n] = `${made[n] || ""} ${e}`; };
    for (const [, list] of src.matchAll(/\b(?:float|vec[234])\s+([^;]+);/g)) {
      for (const [n, e = ""] of list.split(/,(?![^(]*\))/).map((x) => x.split(/=(.*)/s))) keep(n.trim(), e);
    }
    for (const [, n, e] of src.matchAll(/(?:[;{}]\s*)(\w+)(?:\.\w+)?\s*[-+*/]?=([^=;][^;]*);/g)) keep(n, e);
    const roots = (start) => {
      const out = new Set([start]);
      for (const n of out) for (const w of (made[n] || "").match(/(?<![\w.])[A-Za-z_]\w*/g) || []) out.add(w);
      return out;
    };
    const from = roots("p"), box = roots("reach");
    assert.ok(from.has("aSeed") && from.has("uNow") && from.has("reach"), name);
    // The camera only shifts the window drops wrap in.
    for (const n of ["projectionMatrix", "uTall"]) assert.ok(!from.has(n), `a drop's place follows ${n}`);
    assert.ok(box.has("aSeed"));
    for (const n of ["cameraPosition", "viewMatrix"]) assert.ok(!box.has(n), `the size of a box follows ${n}`);
  }
});

test("the surfaces these looks read are still there", () => {
  if (!playersOwn()) for (const tag of ["gear-mask", "gear-pbr", "gear-low"]) assert.match(declared(tag), /varying\s+vec4\s+vSurf\b/);
  // The ball's material, wherever it is made.
  const ball = ["gfx/anim/players.js", "gfx/anim/ball.js", ...(fs.existsSync(path.join(qb, "gfx/football")) ? fs.readdirSync(path.join(qb, "gfx/football"), { recursive: true }).map((f) => `gfx/football/${f}`) : [])];
  assert.ok(ball.some((f) => f.endsWith(".js") && fs.existsSync(path.join(qb, f)) && source(f).includes('tag: "ball"')), 'no ball material tagged "ball"');
  // The joints cross shadows are drawn from.
  const caught = source("js/gameday/captured.js");
  const has = (head, names) => {
    const at = caught.indexOf(head);
    assert.ok(at >= 0, head);
    const list = caught.slice(at + head.length, caught.indexOf("}", at)).split(",").map((k) => k.split(":")[0].trim());
    for (const n of names) assert.ok(list.includes(n), `joints have no ${n}`);
  };
  has("const J = {", Object.keys(joints()));
  has("J.legs.push({", ["hip", "knee", "ankle"]);
  has("J.arms.push({", ["sh", "hand"]);
});

test("a missing anchor is an error", async () => {
  const m = await all();
  assert.equal(m.glsl.num(2), "2.0");
  assert.equal(m.glsl.num(1.000001), "1.0");
  assert.throws(() => m.glsl.swap("a", "b", "c"));
  const { rawGlsl } = await load("gfx/weather/surfaces.js");
  const L = m.wx.weatherFor("night");
  for (const tag of ["crowd", "rails", "other"]) assert.throws(() => rawGlsl(tag, "void main(){", "void main(){", L));
});

test("an undeclared name is found", () => {
  const fresh = new Set(["a = b + c + d;"]), src = "float f(float c, float e){ return c; }\nvoid main(){ float a = 1.0, b; { float d; } a = b + c + d; }";
  assert.deepEqual(undeclared(src, fresh), ["c", "d"]);
});

test("game code does not import the weather looks", () => {
  for (const dir of ["js", "fp/js"]) {
    const files = fs.readdirSync(path.join(qb, dir), { recursive: true }).filter((f) => f.endsWith(".js"));
    assert.ok(files.length);
    if (dir === "js") assert.ok(files.some((f) => f.startsWith(`app${path.sep}`)));
    for (const f of files) assert.ok(!source(`${dir}/${f}`).includes("gfx/weather"), f);
  }
});
