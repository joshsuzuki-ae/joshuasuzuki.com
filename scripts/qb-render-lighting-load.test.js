"use strict";

// The stadium's shade waits for its programs, and the hooks other
// lighting pieces build on (qb/gfx/render/lighting.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const dir = path.join(__dirname, "..", "qb", "gfx", "render");
const load = (file) => import(pathToFileURL(path.join(dir, file)).href);
const mods = Promise.all(["shared", "lighting", "lighting-warm", "lighting-load"].map((f) => load(`${f}.js`))).then(([shared, lighting, warm, loading]) => ({ ...shared, lighting, warm, loading }));

function fakeRenderer(more = {}) {
  let target = null;
  const r = {
    draws: [], autoClear: true,
    initTexture() {}, setRenderTargetTextures() {}, setRenderTarget(t) { target = t; }, getRenderTarget: () => target, clear() {},
    render(s) { r.draws.push({ s, over: s.overrideMaterial }); },
    readRenderTargetPixels() {},
    async readRenderTargetPixelsAsync(t, x, y, w, h, out) { out.fill(255); return out; },
    getClearAlpha: () => 1, getClearColor: (c) => c, setClearColor() {}, properties: { get: () => ({}) },
    extensions: { has: () => false }, getContext: () => ({}), info: { render: { calls: 1, triangles: 1 }, reset() {} },
    ...more,
  };
  return r;
}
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

test("a deferred bake waits for its programs even when warm() takes the same jobs", async () => {
  const m = await mods, { THREE, warm } = m;
  let ready = false, open;
  const gate = new Promise((r) => (open = r));
  const props = new Map(), compiled = [], asked = [];
  const r = fakeRenderer({
    isWebGLRenderer: true, extensions: { has: () => true },
    properties: { get: (k) => props.get(k) || {} },
    compileAsync(what) {
      what.traverse((o) => {
        if (!o.isMesh) return;
        compiled.push({ o, mat: o.material });
        const mat = o.material;
        props.set(mat, { currentProgram: { program: {}, isReady: () => ready, getUniforms: () => asked.push([mat, drawn()]) } });
      });
      return gate;
    },
  });
  warm.keepKit(r);
  warm.kitFor(r).pmrem = { fromScene: () => new THREE.WebGLRenderTarget(1, 1), dispose() {} };
  const { scene, light } = build(m, {}, r);
  const caster = warm.shared(r, "caster", () => null);
  const probe = compiled.find((c) => c.mat === caster);
  assert.ok(probe && probe.o.geometry.attributes.position, "the stand-in has a caster's attributes");

  const own = new THREE.MeshBasicMaterial();
  const shell = new THREE.InstancedMesh(new THREE.BoxGeometry(200, 260, 60), own, 1);
  shell.layers.enable(m.BAKED_SHADOW);
  scene.add(shell);
  light.bake();
  assert.ok(compiled.some((c) => c.o === shell && c.mat === caster), "the real casters' variants compile ahead");
  assert.equal(shell.material, own);

  const drawn = () => r.draws.some((d) => d.s === scene && d.over === caster);
  const done = light.capture([], [m.CENTER_X, m.MID_Y], () => warm.warmed(r)).catch(() => {});
  await new Promise((res) => setTimeout(res, 20));
  assert.equal(drawn(), false, "nothing is baked while its programs compile");
  ready = true; open();
  await new Promise((res) => setTimeout(res, 20));
  assert.equal(drawn(), true);
  assert.deepEqual(asked.find(([mat]) => mat === caster), [caster, false], "programs are asked after before the bake draws");
  light.dispose();
  await done;
  warm.releaseKit(r);
});

test("hooks share one set of uniforms, keep their object and may retune", async () => {
  const m = await mods;
  const u = { value: 1 };
  const a = () => ({ uniforms: { uA: u }, pars: "uniform float uA;" });
  const b = ({ T, U }) => {
    T.rim = 3; U.uGxForm.value.x = 2;
    return { tag: "seen", edit(sh) { sh.seen = this.tag; } };
  };
  const { light, scene } = build(m, { extend: [a, b] });
  assert.equal(light.U.uGxTune.value.y, 3);
  assert.equal(light.U.uGxForm.value.x, 2);
  const raw = new m.THREE.ShaderMaterial();
  raw.userData.gxTag = "raw";
  scene.add(new m.THREE.Mesh(new m.THREE.BufferGeometry(), raw));
  light.finish(scene);
  const sh = shaderOf(m, raw);
  assert.equal(sh.seen, "seen");
  assert.equal(sh.uniforms.uA, u);
  assert.match(shaderOf(m, light.std({}, { tag: "a" })).fragmentShader, /uniform float uA;/);
});

test("looks under one hook key share programs only with the same GLSL", async () => {
  const m = await mods;
  const key = (softness) => build(m, { hook: { key: "k" }, rig: { stadiumShadow: false, softness } }).light.std({}, { tag: "a" }).customProgramCacheKey();
  assert.equal(key(2), key(2));
  assert.notEqual(key(2), key(3));
});

test("every variant of a material is waited for, and only compiled programs are asked after", async () => {
  const { loading } = await mods;
  const asked = [], prog = (n, ok) => ({ program: {}, ok, isReady() { return this.ok; }, getUniforms: () => asked.push(n) });
  const slow = prog("slow", false), fast = prog("fast", true), mat = {};
  const r = fakeRenderer({
    isWebGLRenderer: true, compileAsync() {}, extensions: { has: () => true },
    properties: { get: () => ({ currentProgram: fast, programs: new Map([[1, slow], [2, fast]]) }) },
    info: { programs: [slow, fast] },
  });
  assert.equal(loading.stillCompiling(r, [mat]), true);
  await loading.askReady(r, null, () => true);
  assert.deepEqual(asked, ["fast"]);
  setTimeout(() => (slow.ok = true), 15);
  await loading.compiled(r, [mat], () => true);
  assert.equal(slow.ok, true);
  await loading.askReady(fakeRenderer({ info: { programs: [fast] } }), null, () => true);
  assert.deepEqual(asked, ["fast"]);
});

test("waiting for the GPU leaves the page free and gives up in time", async () => {
  const { loading } = await mods;
  let done = false, freed = 0;
  const gl = { SYNC_GPU_COMMANDS_COMPLETE: 1, SYNC_STATUS: 2, UNSIGNALED: 3, fenceSync: () => ({}), flush() {}, getSyncParameter: () => (done ? 4 : 3), deleteSync: () => freed++ };
  const r = fakeRenderer({ isWebGLRenderer: true, compileAsync() {}, extensions: { has: () => true }, getContext: () => gl });
  setTimeout(() => (done = true), 15);
  await loading.drained(r, () => true);
  assert.equal(done, true);
  done = false;
  await loading.drained(r, () => true, 20);
  await loading.drained(r, () => false);
  assert.equal(freed, 3);
});
