// The sideline of the new renderer (qb/gfx/sideline/): skinned people,
// shade the chain crew carries with it, and what all of it costs.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const load = (file) => import(pathToFileURL(path.join(root, "qb", file)).href);
const [shared, lighting, teams, side, rig, skin, motion, shade, layout, looks, inputs] = await Promise.all(
  ["gfx/render/shared.js", "gfx/render/lighting.js", "js/render/teams.js", "gfx/sideline/index.js", "gfx/sideline/rig.js", "gfx/sideline/skin.js",
    "gfx/sideline/motion.js", "gfx/sideline/shade.js", "gfx/sideline/layout.js", "gfx/render/looks/index.js", "gfx/weather/inputs.js"].map(load),
);
const { THREE, BAKED_SHADOW } = shared;

// Models come off the disk; pictures are blank.
globalThis.fetch = async (u) => new Response(fs.readFileSync(fileURLToPath(u)));
THREE.TextureLoader.prototype.loadAsync = async () => new THREE.Texture({ width: 64, height: 128 });
globalThis.document = {
  createElement: () => ({ width: 0, height: 0, getContext: () => ({ drawImage() {}, getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }) }) }),
};
const loaded = await side.loadSideline();
const theme = teams.resolveTheme({ team: "KC", opponent: "GB", kickoff: "day", weather: "clear" });
const snap = { los: 40, togo: 10, down: 1, ballX: 26 };

const fakeRenderer = () => ({
  initTexture() {}, setRenderTargetTextures() {}, setRenderTarget() {}, getRenderTarget: () => null, clear() {}, render() {},
  getClearAlpha: () => 1, getClearColor: (c) => c, setClearColor() {}, properties: { get: () => ({}) },
});
async function build(name = "midday", more = null) {
  const renderer = fakeRenderer(), scene = new THREE.Scene();
  let look = await looks.resolveLook(name);
  if (look.setup) look = { ...look, ...(await look.setup({ renderer, scene, settings: {}, theme, options: {} })) };
  const tags = [];
  const hook = look.hook || {};
  look = { ...look, ...more, hook: { ...hook, shade: (o, m) => { tags.push(o); return hook.shade ? hook.shade(o, m) || o : o; } } };
  const light = lighting.createLighting(renderer, scene, { sky: new THREE.Texture() }, look);
  const s = side.createSideline({ light, theme, snap, loaded });
  scene.add(s.group);
  light.finish(scene);
  return { s, light, scene, tags, renderer };
}
function compile(mat, renderer) {
  const lib = mat.isShaderMaterial ? mat : THREE.ShaderLib.standard;
  const sh = { vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader, uniforms: mat.isShaderMaterial ? mat.uniforms : {} };
  mat.onBeforeCompile(sh, renderer);
  return sh;
}
function camera(at, to, fov = 50) {
  const c = new THREE.PerspectiveCamera(fov, 16 / 9, 0.06, 1000);
  c.up.set(0, 0, 1); c.position.set(...at); c.lookAt(...to); c.updateMatrixWorld(true);
  return c;
}
const day = await build();
const people = (s) => s.items.filter((it) => it.f);
const crew = (s) => people(s).filter((it) => it.post !== undefined);
const bones = (w) => compile(w.s.group.getObjectByName("sideline people").material, w.renderer).uniforms.tRig.value.image.data;

test("the sideline keeps what the world calls", () => {
  for (const k of ["setTheme", "hideNearPost", "setSnap", "obstacles", "update", "stats", "dispose", "quality"]) assert.equal(typeof day.s[k], "function", k);
  for (const k of ["group", "chooser", "items", "pinPeople", "pinProps"]) assert.ok(k in day.s, k);
  assert.equal(day.s.ownShade, true);
  const tags = day.tags.map((o) => o.tag);
  for (const t of ["xs-props", "xs-props-fade", "xs-people", "xs-people-fade", "xs-shade"]) assert.ok(tags.includes(t), t);
  const props = day.tags.find((o) => o.tag === "xs-props"), men = day.tags.find((o) => o.tag === "xs-people");
  assert.ok(props.light.includes("sc * vSurf.y * 4.0;") && props.vPars.includes("uniform float uTime;"));
  assert.ok(/float sao\b/.test(props.color) && /float svar\b/.test(props.color) && /float pshade\b/.test(men.color));
  assert.equal(day.tags.find((o) => o.tag === "xs-shade").weather, "own");
});

test("downloads and buffers stay inside their budget", () => {
  const dir = path.join(root, "qb/gfx/sideline/assets");
  const bytes = fs.readdirSync(dir).reduce((n, f) => n + fs.statSync(path.join(dir, f)).size, 0);
  assert.ok(bytes < 1.8e6, `${bytes} bytes to download`);
  const seen = new Set();
  let held = 0;
  day.s.group.traverse((o) => {
    if (!o.geometry) return;
    for (const a of [...Object.values(o.geometry.attributes), o.geometry.index]) {
      if (!a || seen.has(a.array.buffer)) continue;
      seen.add(a.array.buffer); held += a.array.byteLength;
    }
  });
  held += loaded.skins.tex.image.data.byteLength;
  assert.ok(held < 14 * 1048576, `${(held / 1048576).toFixed(1)} MB of buffers`);
  for (const t of [...Object.values(loaded.maps), loaded.skins.tex]) assert.equal(t.userData.freeAfterUpload, true);
});

test("every figure solves to a sound pose", () => {
  const ends = new Float64Array(12), M = new Float32Array(rig.NB * 12);
  for (const f of Object.values(loaded.figs)) {
    if (!f.body) continue;
    rig.solve(f.body, f.pose, ends);
    rig.skinInto(f.body, M);
    assert.ok(M.every(Number.isFinite), f.name);
    for (let s = 0; s < 2; s++) {
      const S = f.body.sides[s], W = rig.solved.W, k = rig.shinOf(s) * 3, h = rig.thighOf(s) * 3;
      assert.ok(Math.abs(Math.hypot(W[k] - W[h], W[k + 1] - W[h + 1], W[k + 2] - W[h + 2]) - S.l1) < 1e-3, `${f.name} thigh`);
      assert.ok(ends[8 + s * 3] > 0, `${f.name} foot under the turf`);
    }
    if (motion.traitsOf(f).stand) assert.ok(ends[7] > ends[10] + 0.1, `${f.name} crosses its legs`);
  }
  // A hand sent to a point arrives there.
  const f = loaded.figs.k_r, P = Float32Array.from(f.pose);
  P[rig.TWIST] = 0.3; P[rig.PITCH] = 0.2;
  rig.handAt(f.body, P, 1, 0.35, -0.25, 1.3);
  rig.solve(f.body, P, ends);
  assert.ok(Math.hypot(ends[3] - 0.35, ends[4] + 0.25, ends[5] - 1.3) < 0.01);
});

test("idle motion is smooth and keeps feet planted", () => {
  const P = rig.newPose(), a = new Float64Array(12), b = new Float64Array(12);
  for (const f of Object.values(loaded.figs)) {
    if (!f.body) continue;
    const it = { f, traits: motion.traitsOf(f), seed: 0.37 };
    for (let i = 0; i <= 600; i++) {
      motion.idle(it, P, i / 30, 0.4, 0);
      rig.solve(f.body, P, b);
      if (i) for (let k = 0; k < 12; k += 3) assert.ok(Math.hypot(a[k] - b[k], a[k + 1] - b[k + 1], a[k + 2] - b[k + 2]) < 0.2, `${f.name} jumps at ${i / 30}s`);
      if (!it.traits.bike) for (let k = 6; k < 12; k++) assert.ok(Math.abs(b[k] - f.ends[k]) < 0.02, `${f.name} slides`);
      a.set(b);
    }
  }
});

test("the chain crew stays out of the bake and carries its shade", () => {
  const { s } = day;
  const props = s.group.getObjectByName("sideline props"), men = s.group.getObjectByName("sideline people");
  assert.ok(props.layers.isEnabled(BAKED_SHADOW));
  assert.ok(!men.layers.isEnabled(BAKED_SHADOW), "skinned people have no positions for the bake");
  const still = s.group.children.find((o) => o.layers.mask === 1 << BAKED_SHADOW);
  assert.ok(still && still.geometry.attributes.position.count > 1000);
  const ortho = new THREE.OrthographicCamera();
  props.onBeforeRender(null, null, ortho);
  const drawn = new Set(props.geometry.index.array.subarray(0, props.geometry.drawRange.count));
  for (const it of s.items) if (it.model && it.post !== undefined) assert.ok(!drawn.has(it.ranges[1][0]), `${it.name} is baked`);

  const cam = camera([48, 56, 4], [56, 60, 0]);
  s.setSnap({ los: 50, togo: 10, down: 2, ballX: 26 });
  s.update(1, cam);
  const spots = layout.crewSpots({ los: 50, togo: 10, down: 2 });
  for (const it of crew(s)) {
    assert.ok(Math.abs(it.caster.y - spots[it.post][1]) < 1);
    assert.ok(it.caster.n >= 10);
    assert.ok(Math.abs(bones(day)[it.bone + rig.B.plant * 12 + 7] - it.y) < 1e-3, "bones follow the crew");
  }
  assert.ok(s.shade.tiles > 0 && s.shade.mesh.visible);
  const P = s.shade.mesh.geometry.attributes.position.array;
  for (let i = 0; i < s.shade.tiles; i++) assert.ok(P[i * 12 + 1] > 40 && P[i * 12 + 1] < 70, "shade left behind");
  s.update(1.1, camera([26, 60, 2], [0, 60, 1]));
  assert.equal(s.shade.mesh.visible, false);
});

test("people in view move, hold still when paused, and fit the budget", () => {
  const { s } = day, D = bones(day);
  const cam = camera([1.5, 44, 1.9], [-5, 48, 1.1]);
  s.update(2, cam);
  const before = D.slice();
  s.update(2, cam);
  assert.deepEqual(D, before);
  for (let i = 1; i <= 30; i++) s.update(2 + i / 30, cam);
  assert.ok(D.some((v, i) => v !== before[i]));
  assert.ok(D.every(Number.isFinite));
  const full = s.stats();
  assert.ok(full.triangles <= 80000 && full.draws <= 4, JSON.stringify(full));
  // Travelling crossfades levels.
  let faded = 0;
  for (let i = 0; i < 60; i++) { s.update(3 + i / 30 + 0.01, camera([1.5 + i * 0.15, 44, 1.9], [-5, 48, 1.1])); faded = Math.max(faded, s.stats().draws); }
  assert.ok(faded > 3, "no crossfade");
  const keys = s.group.children.map((o) => o.material.customProgramCacheKey());
  s.quality(2); s.update(6, cam);
  const low = s.stats();
  assert.ok(low.triangles < full.triangles * 0.65, `${low.triangles} of ${full.triangles}`);
  assert.deepEqual(s.group.children.map((o) => o.material.customProgramCacheKey()), keys);
  s.quality(0);
  s.hideNearPost(true); s.hideNearPost(false);
  s.setTheme(theme);
  assert.ok(s.obstacles().length > 100);
});

test("shade answers night, rain and snow", async () => {
  for (const name of ["night", "day-rain", "night-snow", "day-wind"]) {
    const w = await build(name);
    w.s.group.traverse((o) => {
      if (!o.material || o.material.isMeshBasicMaterial) return;
      const sh = compile(o.material, w.renderer);
      for (const src of [sh.vertexShader, sh.fragmentShader]) {
        assert.doesNotMatch(src, /NaN|undefined|Infinity/, `${name} ${o.name}`);
        assert.equal(src.split("{").length, src.split("}").length, `${name} ${o.name}`);
      }
    });
    w.s.update(1, camera([48, 36, 4], [56, 42, 0]));
    assert.ok(w.s.shade.tiles > 0, name);
    if (name === "night") assert.ok(w.s.shade.lights.length > 1, "floodlights throw more than one shadow");
    w.s.dispose();
  }
  // Lighting's own rig, as the next lighting hands it over.
  const dir = (a) => [Math.cos(a) * 0.7, Math.sin(a) * 0.7, 0.714];
  const lit = { ...day.light, version: 2, rig: { stadiumShadow: false, floodlit: true, shadow: 0.8, banks: [1, 2, 3].map((a) => ({ dir: dir(a) })), floods: { shadows: 1 } } };
  const S = shade.shadeLights(lit);
  assert.ok(S.useRig && S.relit && S.lights.length === 4);
  const wx = inputs.createWeatherInputs({ active: true, relit: true, overcast: 1 });
  assert.ok(shade.shadeLights({ ...day.light, look: { weather: wx } }).lights[0].spread > shade.shadeLights(day.light).lights[0].spread);
});

test("runs of vertex numbers cover a full view", () => {
  const runs = people(day.s).reduce((n, it) => n + it.ranges[1].reduce((k, m) => k + Math.ceil(m.count / skin.RUN), 0), 0);
  assert.ok(runs < skin.RUNS * 0.8, `${runs} runs`);
  day.s.dispose();
  assert.equal(day.s.group.parent, null);
});
