// A small reader for uncompressed binary glTF 2.0: nodes, the first skin,
// triangle primitives, embedded images and linear animation. Images are
// decoded straight from the file, so the page's CSP needs no blob: source.
import { THREE } from "../render/shared.js";

const TYPES = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const SIZES = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const NORM = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 };

export async function readGlb(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return parseGlb(await res.arrayBuffer());
}

export async function parseGlb(buf, images = true) {
  const dv = new DataView(buf), jl = dv.getUint32(12, true);
  const j = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, jl)));
  const bin = 28 + jl;
  const get = (i) => {
    const a = j.accessors[i], v = j.bufferViews[a.bufferView], T = TYPES[a.componentType], n = SIZES[a.type];
    const at = bin + (v.byteOffset || 0) + (a.byteOffset || 0), stride = (v.byteStride || n * T.BYTES_PER_ELEMENT) / T.BYTES_PER_ELEMENT;
    let src = new T(buf, at, stride * (a.count - 1) + n);
    if (stride !== n) { const o = new T(a.count * n); for (let k = 0; k < o.length; k++) o[k] = src[Math.floor(k / n) * stride + (k % n)]; src = o; }
    if (!a.normalized) return src;
    return Float32Array.from(src, (x) => Math.max(-1, x / NORM[a.componentType]));
  };
  const maps = !images ? [] : await Promise.all((j.images || []).map(async (im) => {
    const v = j.bufferViews[im.bufferView];
    const blob = new Blob([new Uint8Array(buf, bin + (v.byteOffset || 0), v.byteLength)], { type: im.mimeType });
    const t = new THREE.Texture(await createImageBitmap(blob, { premultiplyAlpha: "none", colorSpaceConversion: "none" }));
    t.flipY = false; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; t.needsUpdate = true;
    return t;
  }));
  // Only base color is sRGB; the other maps hold plain numbers.
  const tex = (ref, srgb = false) => {
    const d = ref && j.textures[ref.index], t = d ? maps[d.source ?? ((d.extensions || {}).EXT_texture_webp || {}).source] || null : null;
    if (t && srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  const materials = (j.materials || []).map((m) => {
    const p = m.pbrMetallicRoughness || {}, coat = (m.extensions && m.extensions.KHR_materials_clearcoat) || {}, ex = m.extras || {};
    // A mask's r, g and b channels paint other slots' colors into this one.
    const mask = ex.trims && ex.mask != null && ex.mask !== -1 ? tex(typeof ex.mask === "number" ? { index: ex.mask } : ex.mask) : null;
    return {
      name: String(m.name || "").replace(/\.\d{3}$/, ""), mask, trims: mask ? ex.trims : null, cloth: ex.cloth, skinMean: ex.skinMean, color: p.baseColorFactor || [1, 1, 1, 1], rough: p.roughnessFactor ?? 1, metal: p.metallicFactor ?? 1,
      map: tex(p.baseColorTexture, true), orm: tex(p.metallicRoughnessTexture), ao: tex(m.occlusionTexture), normal: tex(m.normalTexture),
      bump: (m.normalTexture && m.normalTexture.scale) ?? 1, coat: coat.clearcoatFactor || 0, coatRough: coat.clearcoatRoughnessFactor || 0,
      recolor: ex.recolor ?? null, blend: m.alphaMode === "BLEND",
    };
  });
  const parent = [];
  j.nodes.forEach((n, i) => (n.children || []).forEach((c) => (parent[c] = i)));
  const skin = j.skins && j.skins[0];
  // Poses are authored against identity rest rotations. Animation data
  // without meshes may carry anything.
  if (skin && (j.meshes || []).length) for (const n of skin.joints) {
    const R = j.nodes[n].rotation;
    if (R && Math.abs(R[3]) < 0.9999 && parent[n] !== undefined && skin.joints.includes(parent[n])) throw new Error(`gltf: bone ${j.nodes[n].name} has a rest rotation; the rig needs identity rotations`);
  }
  const bones = skin ? skin.joints.map((n) => ({ name: j.nodes[n].name, parent: skin.joints.indexOf(parent[n]), at: j.nodes[n].translation || [0, 0, 0] })) : [];
  // Optional lighter index lists in a primitive's extras (-1: left out).
  const farOf = (p, k) => { const f = p.extras && p.extras[k]; return f === undefined ? null : f < 0 ? new Uint32Array(0) : Uint32Array.from(get(f)); };
  const PLAIN = { name: "", color: [0.6, 0.6, 0.6, 1], rough: 0.8, metal: 0, map: null, orm: null, ao: null, normal: null, bump: 1, coat: 0, recolor: false };
  const prims = (j.meshes || []).flatMap((m) => m.primitives.map((p) => {
    const A = p.attributes;
    const C = A.COLOR_0;
    return { material: materials[p.material] || PLAIN, col: C !== undefined ? get(C) : null, colN: C !== undefined ? SIZES[j.accessors[C].type] : 0, pos: get(A.POSITION), nor: get(A.NORMAL), uv: A.TEXCOORD_0 !== undefined ? get(A.TEXCOORD_0) : null, joints: get(A.JOINTS_0), weights: get(A.WEIGHTS_0), index: p.indices !== undefined ? Uint32Array.from(get(p.indices)) : Uint32Array.from({ length: j.accessors[A.POSITION].count }, (_, i) => i), far: farOf(p, "farIndices"), mid: farOf(p, "midIndices") };
  }));
  const clips = {};
  for (const a of j.animations || []) {
    const c = (clips[a.name] = { name: a.name, ...(a.extras || {}), tracks: [] });
    for (const ch of a.channels) {
      const s = a.samplers[ch.sampler], times = get(s.input);
      c.duration = c.duration || times[times.length - 1];
      c.tracks.push({ bone: j.nodes[ch.target.node].name, path: ch.target.path, times, values: get(s.output), step: s.interpolation === "STEP" });
    }
  }
  const extras = { ...((j.scenes && j.scenes[0] && j.scenes[0].extras) || {}), ...((j.nodes.find((n) => n.extras) || {}).extras || {}) };
  return { extras, bones, inverse: skin ? get(skin.inverseBindMatrices) : null, prims, clips };
}
