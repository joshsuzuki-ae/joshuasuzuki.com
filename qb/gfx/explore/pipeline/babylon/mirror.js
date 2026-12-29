// Keeps a flat set of Babylon meshes in step with the three.js scene graph.
import { Mesh, Geometry, SubMesh, Matrix, Skeleton, Bone, Vector3, PBRMaterial, Buffer as Streams } from "./vendor/babylon.js";
import { THREE, LIVE_SHADOW, BAKED_SHADOW } from "../../../render/shared.js";

export const SEEN = 1, LIVE = 2, BAKED = 4;
const KIND = { skinIndex: "matricesIndices", skinWeight: "matricesWeights", uv: "gxUvIn" };
const NORM = new Map([[Int8Array, 127], [Uint8Array, 255], [Int16Array, 32767], [Uint16Array, 65535]]);
const version = (a) => (a.isInterleavedBufferAttribute ? a.data.version : a.version);

// Attribute data as floats; vertex colors are always four wide.
function floats(a, wide, out) {
  const src = a.array, n = a.count, k = a.itemSize, w = wide || k, inter = a.isInterleavedBufferAttribute;
  if (!inter && src instanceof Float32Array && w === k) return src;
  out ||= new Float32Array(n * w);
  const scale = a.normalized ? 1 / (NORM.get(src.constructor) || 1) : 1;
  const stride = inter ? a.data.stride : k, off = inter ? a.offset : 0;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < k; c++) out[i * w + c] = src[i * stride + off + c] * scale;
    for (let c = k; c < w; c++) out[i * w + c] = 1;
  }
  return out;
}

// WebGPU allows eight vertex buffers; Babylon spends one per attribute unless
// they share an interleaved stream.
function interleave(scene, streams, n, instanced) {
  const stride = streams.reduce((t, s) => t + s.wide, 0), all = new Float32Array(stride * n);
  let off = 0;
  for (const s of streams) {
    s.off = off; off += s.wide;
    for (let i = 0; i < n; i++) for (let c = 0; c < s.wide; c++) all[i * stride + s.off + c] = s.data[i * s.wide + c];
  }
  const buf = new Streams(scene.getEngine(), all, false, stride, false, instanced);
  return streams.map((s) => buf.createVertexBuffer(s.kind, s.off, s.wide, stride, instanced));
}

export function createMirror({ scene, materials, uniformBones = false, onAdd }) {
  const items = new Map(), geos = new Map(), skels = new Map();
  const caster = new PBRMaterial("shadow-only", scene, true);
  caster.unlit = true;
  let stamp = 0, gid = 0;
  const at = new THREE.Vector3(), lo = new Vector3(), hi = new Vector3();

  function put(G, name, a) {
    const kind = KIND[name] || name, wide = kind === "color" ? 4 : a.itemSize;
    const data = floats(a, wide);
    G.geo.setVerticesData(kind, data, G.moving, wide);
    G.attrs.set(name, { a, kind, wide, data, v: version(a), up: G.moving });
  }
  function geometryFor(g, colors, moving, shared) {
    const key = `${colors}|${moving}`;
    let per = geos.get(g);
    if (!per) geos.set(g, (per = {}));
    if (shared && per[key]) return per[key];
    const n = g.attributes.position.count;
    const G = { g, geo: new Geometry(`g${gid++}`, scene), attrs: new Map(), moving, alpha: false, stamp: -1 };
    for (const [name, a] of Object.entries(g.attributes)) {
      if (a.isInstancedBufferAttribute || (name === "color" && !colors)) continue;
      if (name === "color" && a.itemSize === 4) G.alpha = true;
      if (G.moving) { put(G, name, a); continue; }
      const kind = KIND[name] || name, wide = kind === "color" ? 4 : a.itemSize;
      G.attrs.set(name, { a, kind, wide, data: floats(a, wide), v: version(a), up: false });
    }
    if (!G.moving) for (const vb of interleave(scene, [...G.attrs.values()], n, false)) G.geo.setVerticesBuffer(vb, n);
    let idx = g.index ? g.index.array : Uint32Array.from({ length: n }, (_, i) => i);
    if (!(idx instanceof Uint16Array) && !(idx instanceof Uint32Array)) idx = Uint32Array.from(idx);
    G.geo.setIndices(idx, n);
    G.count = idx.length; G.verts = n;
    if (shared) per[key] = G;
    return G;
  }
  function refresh(G) {
    if (G.stamp === stamp) return;
    G.stamp = stamp;
    for (const name in G.g.attributes) {
      const a = G.g.attributes[name], r = G.attrs.get(name);
      if (!r) { if (!a.isInstancedBufferAttribute && name !== "color") put(G, name, a); continue; }
      if (r.a !== a) { G.moving = true; put(G, name, a); }
      else if (r.v !== version(a)) {
        r.v = version(a);
        r.data = floats(a, r.wide, r.data);
        if (r.up) G.geo.updateVerticesDataDirectly(r.kind, r.data, 0);
        else { G.geo.setVerticesData(r.kind, r.data, true, r.wide); r.up = true; G.reset = true; }
      }
    }
  }

  function skeletonFor(o) {
    let S = skels.get(o.skeleton);
    if (!S) {
      const sk = o.skeleton, n = sk.bones.length, B = new Skeleton(`s${skels.size}`, `s${skels.size}`, scene);
      // Babylon writes bone motion vectors only for bones held in uniforms.
      const room = scene.getEngine().getCaps().maxVertexUniformVectors || 4096;
      B.useTextureToStoreBoneMatrices = !(uniformBones && (n + 1) * 8 + 120 <= room);
      for (let i = 0; i < n; i++) new Bone("", B);
      S = { sk, B, stamp: -1 };
      // Bone matrices already map mesh space to world space in attached mode.
      B._computeTransformMatrices = (out) => out.set(sk.boneMatrices.subarray(0, n * 16));
      skels.set(sk, S);
    }
    return S;
  }

  function add(o, moving) {
    const multi = Array.isArray(o.material), m = multi ? o.material[0] : o.material;
    const mask = ((o.layers.mask & 1 ? SEEN : 0) | (o.castShadow && o.layers.mask & (1 | (1 << LIVE_SHADOW)) ? LIVE : 0) | (o.layers.mask & (1 << BAKED_SHADOW) ? BAKED : 0));
    const mesh = new Mesh(o.name || "m", scene);
    mesh.isPickable = false;
    const inst = o.isInstancedMesh ? o.instanceMatrix : null, custom = o.geometry.isInstancedBufferGeometry ? o.geometry : null;
    // Geometry on real bones never changes its vertices.
    const still = !moving || (!!o.isSkinnedMesh && !!o.skeleton.bones[0]);
    const G = geometryFor(o.geometry, !!m.vertexColors, moving && !still, !inst && !custom);
    G.geo.applyToMesh(mesh);
    mesh.hasVertexAlpha = G.alpha;
    mesh.material = mask & SEEN ? materials.get(m, o.name) : caster;
    mesh.receiveShadows = !!o.receiveShadow;
    mesh.layerMask = mask;
    mesh.alwaysSelectAsActiveMesh = !o.frustumCulled;
    const it = { o, m, mesh, G, multi, mask, mat: new Matrix(), was: new Float64Array(16), stamp: 0, range: "", order: o.renderOrder, a2c: !!m.alphaToCoverage, moving };
    mesh.metadata = it;
    if (o.isSkinnedMesh) {
      it.S = skeletonFor(o);
      mesh.skeleton = it.S.B;
      mesh.numBoneInfluencers = 4;
      it.bound = o.frustumCulled ? o.boundingSphere : null;
      mesh.alwaysSelectAsActiveMesh = !it.bound;
    }
    if (custom) {
      const n = custom.instanceCount, I = new Float32Array(n * 16);
      for (let i = 0; i < n; i++) I[i * 16] = I[i * 16 + 5] = I[i * 16 + 10] = I[i * 16 + 15] = 1;
      mesh.thinInstanceSetBuffer("matrix", I, 16, true);
      const per = Object.entries(custom.attributes).filter(([, a]) => a.isInstancedBufferAttribute).map(([kind, a]) => ({ kind, wide: a.itemSize, data: floats(a) }));
      for (const vb of interleave(scene, per, n, true)) mesh.setVerticesBuffer(vb);
    }
    if (inst) {
      it.inst = { v: -1, cv: -1, cap: inst.count };
      mesh.thinInstanceSetBuffer("matrix", inst.array, 16, !moving);
      if (o.instanceColor) { it.inst.col = new Float32Array(inst.count * 4); floats(o.instanceColor, 4, it.inst.col); mesh.thinInstanceSetBuffer("color", it.inst.col, 4, !moving); it.inst.cv = o.instanceColor.version; }
      if (o.frustumCulled && !moving) mesh.thinInstanceRefreshBoundingInfo(false);
      else mesh.alwaysSelectAsActiveMesh = true;
    }
    items.set(o, it);
    if (onAdd) onAdd(it);
    return it;
  }

  function ranges(it) {
    const { o, G, mesh } = it, g = G.g, { start, count } = g.drawRange;
    let key = `${start}:${count}|`;
    if (it.multi) for (const r of g.groups) key += `${r.start}:${r.count},`;
    if (key === it.range) return it.spans;
    const list = it.multi ? g.groups : [{ start: 0, count: G.count }];
    const spans = list.map((r) => { const a = Math.max(r.start, start), b = Math.min(r.start + r.count, start + count, G.count); return [a, Math.max(0, b - a)]; }).filter((r) => r[1] > 0);
    it.spans = spans.length > 0;
    it.range = key;
    mesh.releaseSubMeshes();
    for (const [a, c] of spans) new SubMesh(0, 0, G.verts, a, c, mesh);
    return spans.length > 0;
  }

  function update(it) {
    const { o, mesh } = it, e = o.matrixWorld.elements, w = it.was;
    it.stamp = stamp;
    if (!it.placed || (it.moving && w.some((v, i) => v !== e[i]))) {
      it.placed = true; w.set(e);
      if (it.bound) {
        const c = at.copy(it.bound.center).applyMatrix4(o.matrixWorld), r = it.bound.radius;
        lo.set(c.x - r, c.y - r, c.z - r); hi.set(c.x + r, c.y + r, c.z + r);
        mesh.getBoundingInfo().reConstruct(lo, hi);
      }
      if (!it.S) Matrix.FromArrayToRef(e, 0, it.mat); else Matrix.IdentityToRef(it.mat);
      mesh.freezeWorldMatrix(it.mat);
    }
    refresh(it.G);
    if (it.G.reset) { it.G.reset = false; for (const x of items.values()) if (x.G === it.G) x.range = "-"; }
    if (it.moving || it.range === "" || it.range === "-") it.on = ranges(it);
    let on = it.on;
    if (it.S && it.S.stamp !== stamp) { it.S.stamp = stamp; it.S.sk.update(); it.S.B._markAsDirty(); it.S.B.prepare(true); }
    if (it.inst) {
      const I = it.inst, a = o.instanceMatrix, c = o.instanceColor;
      if (o.count === 0) on = false;
      else {
        if (I.v !== a.version) { if (I.v >= 0) mesh.thinInstancePartialBufferUpdate("matrix", a.array.subarray(0, o.count * 16), 0); I.v = a.version; }
        if (c && !I.col) { I.col = new Float32Array(a.count * 4); I.cv = -1; }
        if (c && I.cv !== c.version) {
          const first = I.cv < 0;
          floats(c, 4, I.col); I.cv = c.version;
          if (first) mesh.thinInstanceSetBuffer("color", I.col, 4, false); else mesh.thinInstancePartialBufferUpdate("color", I.col.subarray(0, o.count * 4), 0);
        }
        if (mesh.thinInstanceCount !== o.count) mesh.thinInstanceCount = o.count;
      }
    }
    const m = it.multi ? o.material[0] : o.material;
    if (m !== it.m && it.mask & SEEN) { it.m = m; mesh.material = materials.get(m, o.name); }
    mesh.isVisible = on;
  }

  function walk(o, moving) {
    if (!o.visible) return;
    if (o.userData.moving) moving = true;
    if (o.isMesh && o.geometry.attributes.position && o.geometry.attributes.position.count) {
      let it = items.get(o);
      if (!it && !(o.isInstancedMesh && o.count === 0)) it = add(o, moving);
      if (it) update(it);
    }
    for (const c of o.children) walk(c, moving);
  }

  return {
    items,
    sync(root) {
      stamp++;
      root.updateMatrixWorld();
      walk(root, false);
      for (const it of items.values()) if (it.stamp !== stamp && it.mesh.isVisible) it.mesh.isVisible = false;
    },
    // Builds meshes for what is hidden now (other LODs, the eye-view body).
    warm(root, moving = false) {
      moving ||= !!root.userData.moving;
      if (root.isMesh && !items.has(root) && root.geometry.attributes.position?.count) { const it = add(root, moving); it.mesh.isVisible = false; }
      for (const c of root.children) this.warm(c, moving);
    },
  };
}
