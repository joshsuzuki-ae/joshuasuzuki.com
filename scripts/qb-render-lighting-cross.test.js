"use strict";

// Cross shadows under floodlights (qb/gfx/render/lighting-cross*.js),
// built without a GPU.

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const dir = path.join(__dirname, "..", "qb", "gfx", "render");
const load = (file) => import(pathToFileURL(path.join(dir, file)).href);

let mods;
async function all() {
  if (mods) return mods;
  const [shared, lighting, rig, cross] = await Promise.all(["shared", "lighting", "lighting-rig", "lighting-cross"].map((f) => load(`${f}.js`)));
  return (mods = { ...shared, lighting, rig, cross });
}

function fakeRenderer() {
  let target = null;
  const r = {
    draws: [], autoClear: true,
    initTexture() {}, setRenderTargetTextures() {}, setRenderTarget(t) { target = t; }, getRenderTarget: () => target, clear() {},
    render(s) { r.draws.push({ s, target }); },
    readRenderTargetPixels() {}, async readRenderTargetPixelsAsync(t, x, y, w, h, out) { out.fill(255); return out; },
    getClearAlpha: () => 1, getClearColor: (c) => c, setClearColor() {}, properties: { get: () => ({}) },
    extensions: { has: () => false }, getContext: () => ({}), info: { render: { calls: 1, triangles: 1 }, reset() {} },
  };
  return r;
}

const D = Math.PI / 180;
const bank = (yaw, elev, power) => ({ yaw: yaw * D, elev: elev * D, power });
const night = (banks = [bank(-32, 44, 1.95), bank(146, 46, 1.45), bank(34, 46, 1.45)], more = {}) => ({
  yaw: 212 * D, elev: 42 * D, sun: 2.7, sunColor: [0.95, 0.97, 1], env: 1.25,
  rig: { stadiumShadow: false, shadow: 0.85, softness: 1.2, skyAvg: [0.12, 0.135, 0.17], floods: { banks, shadows: 1, ...more } },
});
function build(m, look = night()) {
  const r = fakeRenderer(), scene = new m.THREE.Scene();
  const light = m.lighting.createLighting(r, scene, { sky: new m.THREE.Texture() }, { ...m.lighting.LOOK, ...look });
  return { r, scene, light };
}
// The strokes of the last draw, with their ends back on the ground.
function strokes(r) {
  const g = r.draws[r.draws.length - 1].s.children[0].geometry, at = (n, i) => Array.from(g.attributes[n].array.subarray(i * 4, i * 4 + 4));
  return Array.from({ length: g.instanceCount }, (_, i) => {
    const A = at("aA", i), B = at("aB", i), C = at("aC", i), [hx, hy, s] = at("aD", i);
    const ground = (u, v) => [-hy * u + (hx * v) / s, hx * u + (hy * v) / s];
    return { a: ground(A[0], A[1]), b: ground(A[2], A[3]), r: [B[0], B[1]], pen: [B[2], B[3]], w: [C[0], C[1]], ch: C[2] };
  });
}
const inside = (box, [x, y]) => { const u = (x - box.x) * box.z, v = (y - box.y) * box.w; return u > 0 && u < 1 && v > 0 && v < 1; };

test("each bank's shadow has a channel of its own and a bounded share", async () => {
  const m = await all();
  const { r, light } = build(m);
  light.frame({}, null, { out: { list: [{ x: 26, y: 50 }] } });
  const S = strokes(r);
  assert.deepEqual([...new Set(S.map((s) => s.ch))].sort(), [0, 1, 2]);
  for (const s of S) {
    assert.ok(s.w.every((w) => w > 0.2 && w <= m.cross.CROSS.most + 1e-6), `weight ${s.w}`);
    assert.ok(s.pen.every((p) => p > 0) && s.r.every((v) => v > 0));
    assert.ok([...s.a, ...s.b].every(Number.isFinite));
  }
  const tex = light.more.uGxRCross.value.image;
  assert.ok(tex.width * tex.height * 4 <= 4 * 1024 * 1024, "at most 4 MB");
  assert.match(light.glslMore, /float gxCross\(vec2 p\)/);
  assert.match(light.glslMore, /uGxRCross/);
});

test("shadows fall away from their bank, tight at the feet and softer farther out", async () => {
  const m = await all();
  const { r, light } = build(m, night([bank(0, 45, 2)]));
  light.frame({}, null, { out: { list: [{ x: 26, y: 50 }] } });
  const S = strokes(r);
  const far = S.reduce((a, b) => (b.b[0] < a.b[0] ? b : a)), near = S.reduce((a, b) => (b.pen[0] < a.pen[0] ? b : a));
  assert.ok(far.b[0] < 24.6, "thrown toward -x from a bank at +x");
  assert.ok(Math.abs(near.a[0] - 26) < 0.3, "starts under the feet");
  assert.ok(far.pen[1] > near.pen[0] * 2);
  assert.ok(far.w[1] < near.w[0]);
});

test("strength follows the look's shadow setting and the key light", async () => {
  const m = await all();
  const rig = (k) => m.rig.resolveRig({ ...m.lighting.LOOK, ...night(undefined, { shadows: k }) });
  const key = { dir: m.lighting.sunDir(night()).toArray(), light: 1.8, ambient: 1, shadow: 0.85 };
  const full = m.cross.crossWeights(rig(1), key), half = m.cross.crossWeights(rig(0.5), key);
  full.forEach((w, i) => { assert.ok(w >= m.cross.CROSS.least && w <= m.cross.CROSS.most); assert.ok(Math.abs(half[i] - w / 2) < 1e-9); });
  const faint = m.cross.crossWeights(rig(1), { ...key, shadow: 0.3 });
  assert.ok(faint[1] <= full[1]);
  // A bank beside the key light adds less to the shadow already there.
  const twin = m.cross.crossWeights(m.rig.resolveRig({ ...m.lighting.LOOK, ...night([bank(-32, 44, 1.95), bank(-146, 46, 1.45), bank(34, 46, 1.45)]) }), key);
  assert.ok(twin[1] < twin[2] * 0.8);
  for (const w of m.cross.crossWeights(rig(1))) assert.ok(w > 0 && w <= 1);
});

test("the box holds every shadow, enlarged figures too, and moves in whole texels", async () => {
  const m = await all();
  const { r, light } = build(m);
  const box = light.more.uGxRBox.value;
  for (const scale of [1, 1.3, 1.75]) {
    let was = null, moves = 0;
    for (let i = 0; i < 60; i++) {
      const list = [{ x: 10 - i * 0.1, y: 30 }, { x: 40 + i * 0.1, y: 40 + i * 0.6 }];
      light.frame({ scale, cut: i === 0 }, null, { out: { list }, level: i % 3 });
      for (const s of strokes(r)) assert.ok(inside(box, s.a) && inside(box, s.b));
      const now = box.toArray();
      for (const [o, k] of [[0, 2], [1, 3]]) { const t = now[o] * now[k] * 1024; assert.ok(Math.abs(t - Math.round(t)) < 1e-6); }
      if (was && (was[2] !== now[2] || was[3] !== now[3])) moves++;
      was = now;
    }
    assert.ok(moves <= 6, `${moves} changes of size`);
  }
  const reach = (scale) => { light.frame({ scale, cut: true }, null, { out: { list: [{ x: 26, y: 50 }] } }); return Math.max(...strokes(r).map((s) => Math.hypot(s.b[0] - 26, s.b[1] - 50))); };
  assert.ok(Math.abs(reach(1.75) / reach(1) - 1.75) < 0.05);
});

test("shadows come from the drawn skeletons when there are any", async () => {
  const m = await all(), { THREE } = m;
  const { r, scene, light } = build(m);
  const outer = new THREE.Group(), squad = new THREE.Group(), root = new THREE.Group();
  squad.name = "players"; outer.add(squad); squad.add(root); scene.add(outer);
  const names = { pelvis: [0, 0, 1], spine_03: [0, 0, 1.4], neck_01: [0, 0, 1.6], head: [0, 0, 1.75] };
  for (const [s, g] of [["l", -1], ["r", 1]]) Object.assign(names, {
    [`thigh_${s}`]: [g * 0.1, 0, 0.95], [`calf_${s}`]: [g * 0.1, 0, 0.5], [`foot_${s}`]: [g * 0.1, 0, 0.1], [`ball_${s}`]: [g * 0.1, 0.15, 0.03],
    [`upperarm_${s}`]: [g * 0.2, 0, 1.5], [`lowerarm_${s}`]: [g * 0.25, 0, 1.2], [`hand_${s}`]: [g * 0.28, 0, 0.95],
  });
  for (const [n, p] of Object.entries(names)) { const b = new THREE.Bone(); b.name = n; b.position.set(...p); root.add(b); }
  root.position.set(30, 60, 0); scene.updateMatrixWorld(true);
  const J = { pelvis: [20, 40, 1], chest: [20, 40, 1.5], neck: [20, 40, 1.6], head: [20, 40, 1.8], legs: [], arms: [], k: 1 };
  light.frame({}, null, { out: { list: [{ x: 20, y: 40, J }] } });
  for (const s of strokes(r)) assert.ok(Math.hypot(s.a[0] - 30, s.a[1] - 60) < 3);
  // Without them the simulation's joints stand in, even when incomplete.
  root.visible = false;
  light.frame({}, null, { out: { list: [{ x: 20, y: 40, J }] } });
  for (const s of strokes(r)) assert.ok(Math.hypot(s.a[0] - 20, s.a[1] - 40) < 3);
  const n = r.draws.length;
  light.frame({}, null, { out: { list: [{ x: 20, y: 40, hideBody: true }, { x: NaN, y: 3 }] } });
  assert.equal(r.draws.length, n);
  light.dispose();
});

test("many banks and placed banks stay within one draw", async () => {
  const m = await all();
  const banks = Array.from({ length: 8 }, (_, i) => (i % 2 ? { at: [i * 10 - 10, 120, 50], power: 1, falloff: 0.5 } : bank(i * 45, 50, 1)));
  const { r, light } = build(m, night(banks));
  const n = r.draws.length;
  light.frame({}, null, { out: { list: Array.from({ length: 22 }, (_, i) => ({ x: 10 + i * 1.5, y: 40 + (i % 5) })) } });
  assert.equal(r.draws.length, n + 1);
  for (const s of strokes(r)) assert.ok(s.ch >= 0 && s.ch < 4 && [...s.a, ...s.b, ...s.w].every(Number.isFinite));
});

test("turf that lights itself gets a little more depth over its finished color", async () => {
  const m = await all();
  const frag = (mat) => {
    const lib = m.THREE.ShaderLib.standard, sh = { vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader, uniforms: {} };
    mat.onBeforeCompile(sh, null);
    return sh.fragmentShader;
  };
  const OVER = /outgoingLight \*= 1\.0 - ([\d.]+) \* gxCrossSeen;/;
  const depth = (look) => {
    const { light } = build(m, look);
    const src = frag(light.std({}, { tag: "g-flat", role: "field", ownFloods: true, body: "tMore = tFloods(gp, N);" }));
    // After the chunk turf replaces.
    assert.ok(src.search(OVER) > src.indexOf("vec3 totalDiffuse"));
    assert.doesNotMatch(frag(light.std({}, { tag: "xs-shade", role: "field", ownFloods: true })), OVER);
    assert.doesNotMatch(frag(light.std({}, { tag: "t", role: "prop" })), OVER);
    return +src.match(OVER)[1];
  };
  const dry = depth(night());
  assert.ok(dry > 0.05 && dry < 0.25, `dry ${dry}`);
  assert.ok(depth({ ...night(), weather: { wet: 1 } }) > dry);
  assert.ok(depth({ ...night(), weather: { snow: 1 } }) > dry);
  assert.ok(depth(night(undefined, { shadows: 0.5 })) < dry);
});
