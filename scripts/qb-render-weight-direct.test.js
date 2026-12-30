import test from "node:test";
import assert from "node:assert/strict";
import { THREE } from "../qb/gfx/render/shared.js";
import { createWeight, FULL } from "../qb/js/gameday/weight.js";
import { NB } from "../qb/gfx/anim/skeleton.js";
import { createSharedBones } from "../qb/gfx/weight/submit-bones.js";
import { createDirectPlayers, alike, sortUniforms } from "../qb/gfx/weight/direct-players.js";
import { hooks } from "../qb/gfx/weight/reuse.js";

const MAT4 = 35676, VEC4 = 35666, FLOAT = 5126, SAMPLER = 35678;

// A renderer that keeps what three.js keeps: a cache for each uniform, a
// vertex array for each geometry, material and program, and the one it
// believes is bound. Each draw notes what the GPU would read.
function fakeWorld(n = 4) {
  const props = new Map(), vaos = new Map(), made = new Map(), scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  const eye = new THREE.OrthographicCamera(), depth = new THREE.MeshDepthMaterial(), shadowTarget = {}, mainTarget = {};
  depth.side = THREE.BackSide;
  camera.position.set(0, -10, 2); camera.updateMatrixWorld(true); eye.position.set(5, 5, 20); eye.updateMatrixWorld(true);
  const W = { draws: [], through: 0, scene, camera, eye, shared: { value: new THREE.DataTexture(new Float32Array(4), 1, 1) }, uploads: 0 };
  W.shared.value.needsUpdate = true;
  const G = { bound: null, program: null };
  const gl = {
    TRIANGLES: 4, UNSIGNED_INT: 5125, UNSIGNED_SHORT: 5123, UNSIGNED_BYTE: 5121, VERTEX_ARRAY_BINDING: 1, CURRENT_PROGRAM: 2,
    getParameter: (k) => (k === 1 ? G.bound : G.program.program),
  };
  const proto = {
    bindVertexArray(v) { assert.ok(!v || !v.gone, "vertex array in use was freed"); G.bound = v; },
    drawElements(mode, count, type, off) {
      const U = G.program.u;
      W.draws.push({ shape: G.bound.shape, program: G.program.cacheKey, count, off, row: U.bindMatrixInverse.value[3], view: U.modelViewMatrix.value.slice(), face: U.uFace ? U.uFace.value.slice() : null });
    },
  };
  Object.setPrototypeOf(gl, proto);
  const uniform = (id, type) => ({ id, type, cache: [], value: [], setValue(c, v) {
    const a = v.elements || v.toArray();
    if (a.length === this.cache.length && a.every((x, i) => x === this.cache[i])) return;
    this.cache = a.slice(); this.value = a.slice();
  } });
  const program = (material) => {
    const key = "k," + material.customProgramCacheKey();
    if (!made.has(key)) {
      const seq = [uniform("bindMatrixInverse", MAT4), uniform("modelViewMatrix", MAT4)];
      if (!material.isMeshDepthMaterial) seq.push(uniform("uFace", VEC4), uniform("roughness", FLOAT), { id: "tPal", type: SAMPLER, cache: [], setValue() {} });
      const U = { seq, map: Object.fromEntries(seq.map((u) => [u.id, u])) };
      const p = { cacheKey: key, name: material.name, program: {}, u: U.map, getUniforms: () => U };
      made.set(key, p); renderer.info.programs.push(p);
    }
    return made.get(key);
  };
  let believed = null;
  const renderer = (W.renderer = {
    isWebGLRenderer: true, clippingPlanes: [], localClippingEnabled: false, shadowMap: { type: THREE.PCFShadowMap },
    getContext: () => gl,
    info: { render: { frame: 0, calls: 0 }, programs: [], update() { this.render.calls++; } },
    properties: { has: (m) => props.has(m), get: (m) => { if (!props.has(m)) props.set(m, {}); return props.get(m); } },
    setRenderTarget() {},
    render(s, c) {
      renderer.info.render.frame++;
      renderer.setRenderTarget(shadowTarget);
      for (const me of men.values()) if (me.root.visible) one(eye, null, me.cast, depth);
      renderer.setRenderTarget(mainTarget);
      for (const me of men.values()) if (me.root.visible) { me.main.onBeforeRender(); one(c, s, me.main, s.overrideMaterial || me.main.material); }
      if (W.other) one(c, s, W.other, W.other.material);
    },
    renderBufferDirect(cam, within, g, material, o) {
      W.through++;
      const P = renderer.properties.get(material);
      if (P.__version !== material.version) {
        P.__version = material.version; P.currentProgram = program(material);
        const sh = { vertexShader: THREE.ShaderLib.physical.vertexShader, uniforms: { roughness: { value: 0.5 } } };
        material.onBeforeCompile(sh, renderer);
        P.uniforms = sh.uniforms;
      }
      const p = (G.program = P.currentProgram);
      if (o.isSkinnedMesh) {
        p.u.bindMatrixInverse.setValue(gl, o.bindMatrixInverse);
        p.u.modelViewMatrix.setValue(gl, o.modelViewMatrix);
        if (p.u.uFace && P.uniforms.uFace) {
          p.u.uFace.setValue(gl, P.uniforms.uFace.value);
          const t = P.uniforms.tPal.value, q = renderer.properties.get(t);
          if (q.__version !== t.version) { q.__version = t.version; W.uploads++; }
        }
      }
      const k = `${g.id}|${p.cacheKey}`;
      if (!vaos.has(k)) { const v = { shape: g.id, gone: false }; vaos.set(k, v); g.addEventListener("dispose", () => { v.gone = true; vaos.delete(k); }); }
      const v = vaos.get(k);
      if (believed !== v) { believed = v; gl.bindVertexArray(v); }
      if (o.isSkinnedMesh) gl.drawElements(4, Math.min(g.drawRange.count, g.index.count - g.drawRange.start), 5125, g.drawRange.start * 4);
      else W.draws.push({ other: G.bound.shape });
    },
  });
  const one = (c, s, o, m) => { o.modelViewMatrix.multiplyMatrices(c.matrixWorldInverse, o.matrixWorld); renderer.renderBufferDirect(c, s, o.geometry, m, o, null); };
  const group = new THREE.Group(), men = new Map(), cast = new THREE.MeshBasicMaterial();
  scene.add(group);
  W.squad = { group, men };
  W.shape = () => {
    // Geometry whose arrays left main memory after upload.
    const g = new THREE.BufferGeometry();
    g.setIndex(new THREE.BufferAttribute(new Uint32Array(12), 1)); g.index.array = new Uint32Array(0);
    g.setDrawRange(3, 6);
    return g;
  };
  W.add = (id) => {
    const root = new THREE.Group(), bones = Array.from({ length: NB }, () => new THREE.Bone());
    root.add(...bones); group.add(root);
    root.position.set(id + 1, 3, 0); root.updateMatrixWorld(true);
    const skeleton = new THREE.Skeleton(bones, bones.map(() => new THREE.Matrix4()));
    const mesh = (m) => { const o = new THREE.SkinnedMesh(W.shape(), m); o.bind(skeleton, new THREE.Matrix4()); root.add(o); o.updateMatrixWorld(true); return o; };
    const u = { uFace: { value: new THREE.Vector4(id, 1, 2, 3) } }, body = new THREE.MeshStandardMaterial({ roughness: 0.6 });
    body.customProgramCacheKey = () => "body";
    body.onBeforeCompile = (sh) => Object.assign(sh.uniforms, u, { tPal: W.shared });
    const me = { id, root, skeleton, u, main: mesh(body), cast: mesh(cast) };
    men.set(id, me);
    return me;
  };
  W.frame = () => { W.draws.length = 0; W.through = 0; renderer.info.render.calls = 0; renderer.render(scene, camera); return W.draws.slice(); };
  for (let i = 0; i < n; i++) W.add(i);
  return W;
}
function served(n) {
  const W = fakeWorld(n);
  W.bones = createSharedBones({ renderer: W.renderer, squad: W.squad, bones: NB });
  W.frame();
  W.plain = W.frame();
  W.D = createDirectPlayers({ renderer: W.renderer, scene: W.scene, squad: W.squad });
  return W;
}

test("only what differs between players is set for each", () => {
  const a = new THREE.MeshStandardMaterial(), b = new THREE.MeshStandardMaterial();
  assert.ok(alike(a, b));
  b.roughness = 0.2; assert.ok(!alike(a, b));
  b.roughness = a.roughness; b.side = THREE.DoubleSide; assert.ok(!alike(a, b));
  const shared = { value: 1 }, map = { value: {} };
  const seq = [{ id: "uFace", type: VEC4 }, { id: "uSun", type: FLOAT }, { id: "roughness", type: FLOAT }, { id: "tPal", type: SAMPLER }, { id: "modelMatrix", type: MAT4 }];
  const A = { uFace: { value: 1 }, uSun: shared, roughness: { value: 1 }, tPal: map }, B = { uFace: { value: 2 }, uSun: shared, roughness: { value: 1 }, tPal: map };
  const s = sortUniforms(seq, A, B, { uFace: B.uFace });
  assert.deepEqual(s.own.map((u) => u.id), ["uFace"]);
  assert.deepEqual(s.maps, [map]);
  assert.equal(sortUniforms(seq, A, { ...B, tPal: { value: {} } }, {}), null);
});

test("players after the first are drawn directly and read the same", () => {
  const W = served(4);
  assert.deepEqual(W.frame(), W.plain); // learns
  assert.deepEqual(W.frame(), W.plain);
  assert.equal(W.through, 2);
  assert.equal(W.renderer.info.render.calls, 6);
  for (const me of W.squad.men.values()) assert.equal(me.main.bindMatrixInverse.elements[3], 0);
  // What moved is sent.
  const me = W.squad.men.get(2);
  me.u.uFace.value.x = 9; me.root.position.x = 7; me.root.updateMatrixWorld(true); me.main.geometry.setDrawRange(0, 12);
  const on = W.frame();
  W.D.on = false;
  assert.deepEqual(W.frame(), on);
  assert.equal(W.through, 8);
});

test("three.js finds its own vertex array bound afterwards", () => {
  const W = served(3);
  W.other = new THREE.Mesh(W.shape(), new THREE.MeshStandardMaterial());
  const want = W.frame();
  assert.deepEqual(W.frame(), want);
  assert.deepEqual(want.at(-1), { other: W.other.geometry.id });
});

test("changes go through three.js", () => {
  const W = served(4), [a, b, c] = [...W.squad.men.values()];
  W.frame(); W.frame();
  // A table written as a player is drawn goes up before he is.
  const up = W.uploads;
  b.main.onBeforeRender = () => { W.shared.value.needsUpdate = true; b.main.onBeforeRender = () => {}; };
  W.frame();
  assert.equal(W.uploads, up + 1);
  assert.equal(W.through, 3);
  // New indices in the same list, and another geometry.
  c.main.geometry.index.needsUpdate = true;
  W.frame(); assert.equal(W.through, 3);
  W.frame(); assert.equal(W.through, 2);
  const old = c.main.geometry;
  c.main.geometry = W.shape(); old.dispose();
  W.frame(); assert.equal(W.through, 3);
  W.frame(); assert.equal(W.through, 2);
  // A material that differs, or was changed.
  b.main.material.roughness = 0.1; b.main.material.needsUpdate = true;
  W.frame(); W.frame();
  assert.ok(W.through >= 4);
  b.main.material.roughness = a.main.material.roughness; b.main.material.needsUpdate = true;
  W.frame(); W.frame();
  assert.equal(W.through, 2);
  // Another material over the whole scene is left alone.
  W.scene.overrideMaterial = new THREE.MeshBasicMaterial();
  W.frame(); assert.equal(W.through, 8);
  W.scene.overrideMaterial = null;
});

test("players come and go", () => {
  const W = served(3);
  W.frame(); W.frame();
  W.squad.men.delete(1); W.add(7); W.add(8);
  W.frame();
  const on = W.frame();
  assert.equal(W.through, 2);
  W.D.on = false;
  assert.deepEqual(W.frame(), on);
});

test("without shared bones, or after a failure, three.js draws all", () => {
  const W = served(3);
  W.frame(); W.frame();
  W.bones.on = false;
  W.frame(); assert.equal(W.through, 6);
  W.bones.on = true;
  W.frame();
  assert.deepEqual(W.frame(), W.plain);
  assert.equal(W.through, 2);
  const warn = console.warn; console.warn = () => {};
  const me = W.squad.men.get(1), was = me.main.matrixWorld.determinantAffine;
  me.main.matrixWorld.determinantAffine = () => { throw new Error("forced"); };
  const d = W.frame();
  console.warn = warn; me.main.matrixWorld.determinantAffine = was;
  assert.ok(W.D.broken && !W.D.on);
  assert.deepEqual(d, W.plain);
  W.frame(); assert.equal(W.through, 6);
});

test("the hook serves First Person only and lets go", () => {
  const W = fakeWorld(2), render = W.renderer.render;
  assert.deepEqual(hooks({ weight: FULL, renderer: W.renderer, scene: W.scene }), {});
  const H = hooks({ weight: createWeight(), renderer: W.renderer, scene: W.scene });
  const b = { players: { squad: W.squad } };
  H.ready(b, { data: { players: { anim: { data: {} } } } });
  assert.equal(H.players, null);
  const direct = W.renderer.renderBufferDirect;
  H.ready(b, { data: { players: { anim: { data: { pack: {} } } } } });
  assert.ok(H.players);
  W.frame();
  assert.equal(W.renderer.renderBufferDirect, direct);
  H.graded(b);
  H.freeing(b);
  assert.equal(H.players, null);
  assert.equal(W.renderer.render, render);
});
