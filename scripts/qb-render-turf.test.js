"use strict";

// The playing surface of the new renderer (qb/gfx/turf/ and
// qb/gfx/weather/turf.js), built without a GPU.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL, fileURLToPath } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);

let mods;
async function all() {
  if (mods) return mods;
  const names = {
    shared: "gfx/render/shared.js", lighting: "gfx/render/lighting.js", looks: "gfx/render/looks/index.js", teams: "js/render/teams.js",
    inputs: "gfx/weather/inputs.js", wx: "gfx/weather/turf.js", turf: "gfx/turf/turf.js", sward: "gfx/turf/sward.js",
    glyphs: "gfx/turf/glyphs.js", outlines: "gfx/turf/outlines.js", contact: "gfx/turf/contact.js", marks: "gfx/turf/marks.js",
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

function eye(m, [x, y, z, lx, ly, lz, fov = 64]) {
  const c = new m.shared.THREE.PerspectiveCamera(fov, 16 / 9, 0.06, 800);
  c.up.set(0, 0, 1);
  c.position.set(x, y, z); c.lookAt(lx, ly, lz); c.updateMatrixWorld(true);
  return c;
}

const bladesOf = (turf) => turf.mesh.children.reduce((n, c) => n + (c.visible && c.name === "sward" ? c.geometry.instanceCount : 0), 0);

test("the exports others use are still there", async () => {
  const m = await all();
  for (const k of ["createTurf", "sharedTurfMaps", "loadTurfMaps"]) assert.equal(typeof m.turf[k], "function");
  assert.deepEqual(Object.keys(m.turf.WEAR), ["lush", "light", "worn"]);
  assert.equal(typeof m.marks.FONT, "string");
  assert.ok(Math.abs(m.wx.dirOf({ yaw: 0, elev: Math.PI / 2 })[2] - 1) < 1e-9);
  assert.match(m.wx.poolGlsl({ pool: 0.3 }), /float wxPool\(vec2 p\)/);
  assert.match(m.wx.poolGlsl({}), /float wxPool\(vec2 p\)/);
  const { turf } = await build(m);
  for (const k of ["quality", "contact", "lines", "wear", "ball", "clearWear", "dispose"]) assert.equal(typeof turf[k], "function", k);
});

test("maps stay inside the download and memory budget", async () => {
  const m = await all();
  let bytes = 0, gpu = 0;
  const dir = path.join(qb, "gfx/turf/assets");
  const named = Object.values(m.turf.MAPS).map(([url]) => fileURLToPath(url));
  assert.deepEqual(fs.readdirSync(dir).sort(), named.map((f) => path.basename(f)).sort(), "every shipped map is loaded");
  const credits = fs.readFileSync(path.join(qb, "gfx/turf/CREDITS.md"), "utf8");
  for (const f of named) {
    const b = fs.readFileSync(f);
    bytes += b.length;
    // Width and height from the JPEG frame header.
    let i = 2;
    while (i < b.length && !(b[i] === 0xff && b[i + 1] >= 0xc0 && b[i + 1] <= 0xc2)) i += 2 + b.readUInt16BE(i + 2);
    gpu += b.readUInt16BE(i + 5) * b.readUInt16BE(i + 7) * 4 * (4 / 3);
    assert.ok(credits.includes(path.basename(f)), `${path.basename(f)} has no credit`);
  }
  const { w, h } = m.glyphs.ATLAS;
  gpu += w * h * 4 * (4 / 3);
  assert.ok(bytes < 2e6, `${bytes} bytes to download`);
  assert.ok(gpu < 40e6, `${gpu} bytes on the GPU`);
  for (const f of fs.readdirSync(path.join(qb, "gfx/turf")).filter((f) => f.endsWith(".js"))) {
    assert.doesNotMatch(fs.readFileSync(path.join(qb, "gfx/turf", f), "utf8"), /getImageData|readPixels/, `${f} reads pixels back`);
  }
});

test("every team's name can be painted and fits the end zone", async () => {
  const m = await all();
  for (const t of [...Object.values(m.teams.TEAMS), ...Object.values(m.teams.HISTORICAL_TEAMS)]) {
    const name = m.glyphs.paintedName(t.label);
    assert.ok(name.length > 2, t.label);
    for (const c of name) assert.ok(c === " " || m.outlines.OUTLINES[c], `no outline for "${c}" in ${t.label}`);
    const L = m.glyphs.setLine(t.label);
    assert.ok(L.width <= 40 && L.height > 3 && L.height <= 7, `${t.label} is ${L.width} by ${L.height}`);
  }
});

test("numerals and lettering are drawn the right way up, holes open", async () => {
  const m = await all();
  const { w, text, cell: [cw, ch] } = m.glyphs.ATLAS;
  const g = m.glyphs.paintGlyphs("Kansas City");
  const d = g.texture.image.data;
  const fill = (x, y) => d[(y * w + x) * 4 + 1] > 127;
  const digit = (n, u, v) => fill(n * cw + Math.round(u * cw), text + Math.round(v * ch));
  assert.equal(digit(0, 0.5, 0.5), false, "the 0 has a hole");
  assert.equal(digit(1, 0.5, 0.5), true);
  // The 4's upright stands right of center low down; the 5's stands left up high.
  const span = (n, v) => { let a = 0, b = 0; for (let x = 0; x < cw; x++) if (fill(n * cw + x, text + Math.round(v * ch))) (x < cw / 2 ? a++ : b++); return [a, b]; };
  const [l4, r4] = span(4, 0.2), [l5, r5] = span(5, 0.7);
  assert.ok(r4 > l4, "the 4 is mirrored or upside down");
  assert.ok(l5 > r5, "the 5 is mirrored or upside down");
  let ink = 0;
  for (let y = 0; y < text; y += 4) for (let x = 0; x < w; x += 4) ink += fill(x, y);
  assert.ok(ink > 3000);
  assert.ok(g.half > 10 && g.box[2] > 0);
  assert.equal(m.glyphs.paintGlyphs("").half, 0);
});

for (const kind of Object.keys(WEATHER)) {
  test(`${kind}: ground and blades build their own shaders`, async () => {
    const m = await all();
    const { turf, renderer, asked, maps } = await build(m, kind);
    assert.ok(asked.length >= 2 && asked.every((o) => o.weather === "own"));
    assert.ok(asked.some((o) => o.tag === "g-flat") && asked.some((o) => o.tag === "sward"));
    const ground = compile(m, turf.mesh.material, renderer).fragmentShader;
    const blade = compile(m, turf.mesh.children[0].material, renderer);
    for (const src of [ground, blade.vertexShader, blade.fragmentShader]) {
      assert.doesNotMatch(src, /NaN|undefined|Infinity|\[object/);
      assert.equal(src.split("{").length, src.split("}").length);
      assert.equal(src.split("(").length, src.split(")").length);
    }
    assert.match(ground, /gxAir\(/);
    assert.match(ground, /gxVision\(/);
    assert.match(blade.fragmentShader, /gxVision\(/);
    const snow = kind === "snow";
    assert.equal(ground.includes("gBound(p, ft, ins.x)"), snow);
    assert.equal(blade.vertexShader.includes("gBound(p, ft, ins.x)"), snow);
    assert.equal(turf.uniforms.tTuft.value, snow ? maps.drift : maps.tuft);
    assert.equal(ground.includes("wxReflect(vec3(p, 0.0)") || ground.includes("tRainStreak(bi, p,"), kind.includes("rain"));
    assert.equal(ground.includes("tMore = tFloods("), kind.includes("night"));
    assert.equal(blade.vertexShader.includes("wxGustAt(root)"), kind !== "clear" && !snow);
  });
}

test("lighting's own floodlight rig takes over where there is one", async () => {
  const m = await all();
  const { turf, renderer, asked } = await build(m, "night", { version: 2, rig: { floodlit: true, overcast: 0 } });
  assert.ok(asked.every((o) => o.role === "field" && o.ownFloods));
  const src = compile(m, turf.mesh.material, renderer).fragmentShader;
  assert.match(src, /#ifdef GX_LIGHT\nfloat tPool\(vec2 p\)\{ return gxPool\(p\); \}/);
  assert.match(src, /gxFloods\(/);
});

test("cell sizes hand blades over without a seam", async () => {
  const { sward } = await all();
  for (let x = 1; x < 2; x += 0.01) {
    const sum = sward.shareAt(x) + 0.25 * sward.shareAt(x / 2);
    assert.ok(Math.abs(sum - 1 / (x * x)) < 1e-9, `density off at ${x}`);
  }
  assert.equal(sward.shareAt(0.5), 0);
  assert.ok(sward.shareAt(1.9999) < 1e-3);
});

test("blades cover the ground in view, thin out with quality and leave high cameras", async () => {
  const m = await all();
  const { turf, scene, renderer } = await build(m);
  const show = (c) => { turf.mesh.onBeforeRender(renderer, scene, eye(m, c)); return bladesOf(turf); };
  const at = [26, 30, 1.85, 26, 50, 0];
  const keys = () => [turf.mesh, ...turf.mesh.children].map((o) => `${o.material.customProgramCacheKey()}:${o.material.version}`).join();
  const before = keys();
  turf.quality("high");
  const high = show(at);
  assert.ok(high > 200 && high * m.sward.BATCH < 250000, `${high} batches`);
  // Every patch of ground in the lower half of the picture has a cell over it.
  const cam = eye(m, at), cells = turf.uniforms.tCells.value.image.data;
  for (const sx of [-0.95, -0.5, 0, 0.5, 0.95]) for (const sy of [-0.95, -0.7, -0.5]) {
    const r = new m.shared.THREE.Vector3(sx, sy, 0.5).unproject(cam).sub(cam.position);
    const p = cam.position.clone().addScaledVector(r, -cam.position.z / r.z);
    let hit = false;
    for (let i = 0; i < high && !hit; i++) { const [x, y, S] = cells.subarray(i * 4, i * 4 + 3); hit = p.x >= x && p.x < x + S && p.y >= y && p.y < y + S; }
    assert.ok(hit, `no blades at ${sx}, ${sy}`);
  }
  turf.quality("medium");
  const medium = show(at);
  turf.quality("low");
  const low = show(at);
  assert.ok(low > 0 && low < medium && medium < high, `${high} ${medium} ${low}`);
  assert.equal(keys(), before, "a change of quality recompiles");
  turf.quality(0);
  assert.equal(show(at), 0);
  turf.quality(1);
  assert.equal(show(at), high);
  assert.equal(show([26, 10, 20, 26, 50, 0, 50]), 0);
  assert.ok(show([0, 30, 2.2, 26, 45, 0.6, 22]) > 0, "long lenses get blades too");
});

test("soles, bodies and the ball shade the grass under them", async () => {
  const m = await all();
  const { THREE } = m.shared;
  const c = m.contact.createContact(26.67);
  const at = (x, y, ch) => {
    const { data, width } = c.map.image;
    return data[(Math.floor((y - c.box.y) * c.box.z * width) * width + Math.floor((x - c.box.x) * c.box.z * width)) * 2 + ch];
  };
  const scene = new THREE.Scene();
  const j = (x, y, z) => [x, y, z];
  const J = { k: 1, pelvis: j(26, 40, 1), chest: j(26, 40, 1.4), head: j(26, 40, 1.8), legs: [{ hip: j(25.9, 40, 1), knee: j(25.9, 40, 0.5), ankle: j(25.9, 40, 0.1) }, { hip: j(26.3, 40, 1), knee: j(26.3, 40.2, 0.8), ankle: j(26.3, 40.3, 0.6) }], arms: [] };
  c.set([{ J }], 1);
  c.paint(scene, 26, 40, true);
  assert.ok(at(25.9, 40.1, 1) > 150, "a planted foot");
  assert.ok(at(26.3, 40.4, 1) < 20, "a raised foot");
  assert.ok(at(26, 40, 0) > 100);
  assert.equal(at(30, 40, 0), 0);
  // The rig's own feet win over the simulation's.
  const rig = new THREE.Bone(), foot = new THREE.Bone();
  foot.name = "foot_l"; foot.position.set(25.5, 40.5, 0.1); rig.add(foot); scene.add(rig); scene.updateMatrixWorld(true);
  for (let i = 0; i < 130; i++) { c.set([{ J }], 1); c.paint(scene, 26, 40, true); }
  assert.ok(at(25.5, 40.6, 1) > 150);
  assert.equal(at(25.9, 40.1, 1), 0);
  c.set([], 1); c.paint(scene, 26, 40, true);
  assert.equal(at(26, 40, 0), 0);

  const ball = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
  ball.scale.setScalar(0.31); ball.position.set(20, 30, 0.09);
  const g = new THREE.Group(); g.add(ball); scene.add(g); scene.updateMatrixWorld(true);
  c.ball(ball); c.placeBall(scene);
  assert.equal(c.ballA.w, 1);
  ball.position.z = 3; scene.updateMatrixWorld(true); c.placeBall(scene);
  assert.equal(c.ballA.w, 0);
});

test("dispose lets go of what one field made", async () => {
  const m = await all();
  const { turf, maps } = await build(m);
  const held = [turf.mesh.geometry, turf.mesh.material, turf.mesh.children[0].geometry, turf.mesh.children[0].material, turf.uniforms.tGlyph.value, turf.uniforms.tDyn.value, turf.uniforms.tLive.value, turf.uniforms.tCells.value];
  const gone = new Set();
  for (const x of [...held, maps.canopy]) x.addEventListener("dispose", () => gone.add(x));
  turf.dispose();
  assert.ok(held.every((x) => gone.has(x)));
  assert.ok(!gone.has(maps.canopy), "shared maps stay for the next field");
  assert.equal(turf.mesh.parent, null);
});
