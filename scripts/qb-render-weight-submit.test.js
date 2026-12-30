import test from "node:test";
import assert from "node:assert/strict";
import { THREE } from "../qb/gfx/render/shared.js";
import { createWeight, FULL } from "../qb/js/gameday/weight.js";
import { NB } from "../qb/gfx/anim/skeleton.js";
import { differs, createUploads } from "../qb/gfx/weight/submit-upload.js";
import { createSharedBones, sharedSkinning, carry, TAG } from "../qb/gfx/weight/submit-bones.js";
import { hooks } from "../qb/gfx/weight/submit.js";

// A WebGL context and three.js state that remember what each texture holds.
function fakeGl() {
  const gl = { TEXTURE_2D: 1, RGBA: 2, FLOAT: 3, TEXTURE0: 100, UNPACK_FLIP_Y_WEBGL: 10, UNPACK_PREMULTIPLY_ALPHA_WEBGL: 11, UNPACK_ROW_LENGTH: 12, UNPACK_SKIP_PIXELS: 13, UNPACK_SKIP_ROWS: 14, isContextLost: () => false };
  let at = null;
  const calls = [];
  const state = {
    bindTexture(t, tex) { at = tex; }, activeTexture() {}, unbindTexture() { at = null; }, reset() { at = null; }, pixelStorei() {},
    texStorage2D(t, l, f, w, h) { at.w = w; at.data = new Float32Array(w * h * 4); },
    texSubImage2D(t, l, x, y, w, h, f, ty, data) { calls.push([y, h]); at.data.set(data.subarray(0, w * h * 4), y * at.w * 4); },
  };
  const renderer = { state, getContext: () => gl };
  const make = (w, h) => { const tex = { w, h, src: new Float32Array(w * h * 4) }; state.bindTexture(1, tex, 100); state.texStorage2D(1, 1, 0, w, h); return tex; };
  const up = (tex) => { state.bindTexture(1, tex, 100); state.activeTexture(100); state.pixelStorei(10, false); state.texSubImage2D(1, 0, 0, 0, tex.w, tex.h, 2, 3, tex.src); };
  return { gl, state, renderer, calls, make, up };
}

test("tables are compared value by value", () => {
  const a = new Int32Array(64), b = a.slice();
  assert.equal(differs(a, b), -1);
  a[20] = 1; a[40] = 1;
  assert.equal(differs(a, b), 20);
  assert.equal(differs(a, b, 40), 40);
  assert.equal(carry(a, b, 0, 16), false);
  assert.equal(carry(a, b, 16, 32), true);
  assert.deepEqual(a, b);
});

test("unchanged tables stay and changed ones go up whole", () => {
  const F = fakeGl(), U = createUploads(F.renderer), T = F.make(64, 40);
  F.up(T); F.up(T);
  F.calls.length = 0;
  F.up(T);
  assert.equal(F.calls.length, 0);
  assert.equal(U.stats.skipped, 1);
  T.src[10 * 256 + 7] = 3; T.src[11 * 256] = NaN;
  F.up(T);
  assert.deepEqual(F.calls, [[0, 40]]);
  assert.deepEqual(T.data, T.src);
  F.up(T);
  assert.equal(F.calls.length, 1);
  // A table that keeps changing is left uncompared for a while, and is
  // still right afterwards.
  for (let i = 0; i < 200; i++) { T.src[i] = i + 100; F.up(T); assert.equal(T.data[i], T.src[i]); }
  for (let i = 0; i < 80; i++) F.up(T);
  const n = F.calls.length;
  F.up(T);
  assert.equal(F.calls.length, n);
  // A partial write by someone else, and storage made anew.
  F.state.texSubImage2D(1, 0, 0, 0, 64, 1, 2, 3, new Float32Array(256).fill(9));
  F.up(T);
  assert.deepEqual(T.data, T.src);
  F.state.texStorage2D(1, 1, 0, 64, 40);
  F.up(T);
  assert.deepEqual(T.data, T.src);
  U.on = false; T.src[300] = 77; F.up(T); U.on = true;
  for (let i = 0; i < 3; i++) F.up(T);
  assert.deepEqual(T.data, T.src);
  const sub = F.state.texSubImage2D;
  U.dispose();
  assert.notEqual(F.state.texSubImage2D, sub);
});

test("spared and small tables always go up", () => {
  const F = fakeGl(), U = createUploads(F.renderer), T = F.make(64, 40), S = F.make(8, 8);
  U.spare(T.src.buffer);
  for (let i = 0; i < 4; i++) { F.up(T); F.up(S); }
  assert.equal(F.calls.length, 8);
  assert.equal(U.bytes, 0);
});

// A renderer that notes what each draw would read, as three.js does.
function fakeWorld(n = 3) {
  const props = new Map(), draws = [], versions = new Map(), scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  const depth = new THREE.MeshDepthMaterial();
  depth.side = THREE.BackSide;
  const W = { draws, uploads: 0, scene, camera, depth, shaders: [] };
  const renderer = (W.renderer = {
    info: { render: { frame: 0 }, programs: [] },
    properties: { has: (m) => props.has(m), get: (m) => { if (!props.has(m)) props.set(m, {}); return props.get(m); } },
    renderBufferDirect(cam, within, g, material, object) {
      const P = renderer.properties.get(material), key = "k," + material.customProgramCacheKey();
      if (!P.currentProgram || P.currentProgram.cacheKey !== key) {
        const sh = { vertexShader: THREE.ShaderLib[material.isMeshDepthMaterial ? "depth" : "physical"].vertexShader, uniforms: {} };
        material.onBeforeCompile(sh, renderer);
        W.shaders.push(sh.vertexShader);
        P.currentProgram = { cacheKey: key, getUniforms() { if (W.bad && key.includes(TAG)) W.bad(); } };
      }
      P.currentProgram.getUniforms();
      const sk = object.skeleton;
      if (sk.boneTexture === null) sk.computeBoneTexture();
      const t = sk.boneTexture, { width, height, data } = t.image;
      if (versions.get(t) !== t.version) { versions.set(t, t.version); W.uploads++; }
      const shared = width !== height, at = shared ? object.bindMatrixInverse.elements[3] * width * 4 : 0;
      draws.push({ object, material, shared, side: material.side, bones: Array.from(data.subarray(at, at + NB * 16)) });
    },
  });
  const group = new THREE.Group(), men = new Map(), shadow = new THREE.MeshBasicMaterial(), visor = new THREE.MeshStandardMaterial();
  scene.add(group);
  W.squad = { group, men };
  W.add = (id) => {
    const root = new THREE.Group(), bones = Array.from({ length: NB }, () => new THREE.Bone());
    root.add(...bones); group.add(root);
    root.position.x = id + 1; root.updateMatrixWorld(true);
    const skeleton = new THREE.Skeleton(bones, bones.map(() => new THREE.Matrix4()));
    // Geometry whose arrays left main memory after upload.
    const g = new THREE.BufferGeometry();
    g.setIndex(new THREE.BufferAttribute(new Uint32Array(3), 1)); g.index.array = new Uint32Array(0);
    const mesh = (m) => { const o = new THREE.SkinnedMesh(g, m); o.bind(skeleton, new THREE.Matrix4()); root.add(o); return o; };
    const body = new THREE.MeshStandardMaterial();
    body.customProgramCacheKey = () => "body";
    const me = { id, root, skeleton, main: mesh(body), cast: mesh(shadow), visor: mesh(visor) };
    me.cast.layers.set(1);
    men.set(id, me);
    return me;
  };
  W.frame = (override = null) => {
    draws.length = 0; W.uploads = 0;
    renderer.info.render.frame++;
    for (const me of men.values()) if (me.root.visible) { me.skeleton.update(); renderer.renderBufferDirect(camera, null, me.cast.geometry, depth, me.cast, null); }
    for (const me of men.values()) if (me.root.visible) for (const o of [me.main, me.visor]) renderer.renderBufferDirect(camera, scene, o.geometry, override || o.material, o, null);
    return draws;
  };
  W.move = () => { for (const me of men.values()) { me.root.position.y += 1; me.root.updateMatrixWorld(true); } };
  for (let i = 0; i < n; i++) W.add(i);
  return W;
}
const read = (draws) => draws.map((d) => d.bones);

test("the skinning chunk is replaced", () => {
  for (const k of ["physical", "depth", "basic"]) {
    const src = sharedSkinning(THREE.ShaderLib[k].vertexShader);
    assert.ok(src.includes("mat4 getBoneMatrix") && !src.includes("<skinning_pars_vertex>"));
  }
  assert.equal(sharedSkinning("void main() {}"), null);
});

test("every player's bones go up in one upload and read the same", () => {
  const W = fakeWorld(), direct = W.renderer.renderBufferDirect;
  const before = read(W.frame());
  assert.equal(W.uploads, 3);
  const B = createSharedBones({ renderer: W.renderer, squad: W.squad, bones: NB });
  const after = W.frame();
  assert.equal(W.uploads, 1);
  assert.deepEqual(read(after), before);
  assert.ok(after.every((d) => d.shared));
  assert.equal(after[0].side, THREE.BackSide);
  assert.notEqual(after[0].material, W.depth);
  const me = W.squad.men.get(1);
  assert.equal(me.main.bindMatrixInverse.elements[3], 0);
  assert.equal(me.skeleton.boneTexture, null);
  W.frame();
  assert.equal(W.uploads, 0);
  W.move(); W.frame();
  assert.equal(W.uploads, 1);
  assert.equal(W.draws[1].bones[13], 1);
  // Off, three.js draws as it did.
  B.on = false;
  const off = read(W.frame());
  assert.ok(W.draws.every((d) => !d.shared));
  B.on = true;
  assert.deepEqual(read(W.frame()), off);
  assert.ok(B.bytes < 512 * 1024);
  B.dispose();
  assert.equal(W.renderer.renderBufferDirect, direct);
  assert.deepEqual(read(W.frame()), off);
});

test("players come and go, and the table grows", () => {
  const W = fakeWorld(2), B = createSharedBones({ renderer: W.renderer, squad: W.squad, bones: NB });
  W.frame();
  const gone = W.squad.men.get(0);
  gone.skeleton.dispose(); W.squad.men.delete(0);
  for (let i = 2; i < 30; i++) W.add(i);
  const on = W.frame();
  assert.equal(W.uploads, 1);
  assert.equal(B.players, 29);
  assert.ok(on.every((d) => d.shared && d.bones[12] === d.object.parent.position.x));
  B.dispose();
});

test("a draw with another material reads the player's own bones", () => {
  const W = fakeWorld(2), B = createSharedBones({ renderer: W.renderer, squad: W.squad, bones: NB });
  const other = new THREE.MeshBasicMaterial();
  W.move();
  const d = W.frame(other);
  assert.ok(d[0].shared && !d[2].shared);
  assert.deepEqual(d[2].bones, d[0].bones);
  assert.ok(!other.customProgramCacheKey().includes(TAG));
  assert.equal(B.stats.alone, 4);
  B.dispose();
});

test("players get their own bones back when sharing fails", (t) => {
  t.mock.method(console, "warn", () => {});
  const W = fakeWorld(2), me = W.squad.men.get(0), key = me.main.material.customProgramCacheKey;
  const B = createSharedBones({ renderer: W.renderer, squad: W.squad, bones: NB });
  W.bad = () => B.fail(new Error("link"));
  const d = W.frame();
  assert.equal(B.on, false);
  assert.ok(d.slice(1).every((x) => !x.shared));
  assert.equal(d[1].material, W.depth);
  assert.equal(me.main.material.customProgramCacheKey, key);
  assert.ok(!Object.hasOwn(me.main.material, "onBeforeCompile"));
  assert.equal(W.frame().length, 6);
});

test("only First Person takes part, and a failed program is not fatal", (t) => {
  t.mock.method(console, "warn", () => {});
  const W = fakeWorld(1);
  Object.assign(W.renderer, { isWebGLRenderer: true, debug: { onShaderError: () => { throw new Error("fatal"); } } });
  assert.deepEqual(hooks({ renderer: W.renderer, weight: FULL }), {});
  const told = W.renderer.debug.onShaderError, H = hooks({ renderer: W.renderer, weight: createWeight(false), scene: W.scene });
  const b = { players: { squad: W.squad } }, job = { data: { players: { anim: { data: { pack: {} } } } }, owned: new Set() };
  H.dressed(b, { data: {} });
  assert.equal(H.bones, null);
  H.dressed(b, job);
  assert.ok(H.bones.on);
  assert.equal(job.owned.size, 1);
  const program = {}, gl = { getShaderInfoLog: () => "", getProgramInfoLog: () => "", isContextLost: () => false };
  W.renderer.info.programs.push({ program, cacheKey: "k" + TAG });
  W.bad = () => W.renderer.debug.onShaderError(gl, program);
  W.frame();
  assert.equal(H.bones.on, false);
  assert.throws(() => W.renderer.debug.onShaderError(gl, {}));
  H.freeing(b);
  assert.equal(H.bones, null);
  H.dispose();
  assert.equal(W.renderer.debug.onShaderError, told);
});
