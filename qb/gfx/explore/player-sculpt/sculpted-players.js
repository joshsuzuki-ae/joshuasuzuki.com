// Runtime for the sculpted football player. A whole player is one skinned
// draw call: every glTF primitive is merged into one geometry, and a slot
// id on each vertex picks its team color, trims and finish in the shader.
//
// The final asset is one GLB with one atlas shared by every primitive
// (one base, one normal, one ORM and one mask image). As a convenience for
// reviewing work in progress, several part files can be layered onto one
// player; their separate textures are then packed into one atlas here.
//
// Model space is glTF's: yards, +Y up, the player faces +Z.
// Images are decoded straight from the file, so no blob: URL is needed.
import * as THREE from "../../../js/gameday/vendor/three.module.min.js";

export const RECOLOR = ["jersey", "trim", "trim2", "pants", "pants_trim", "pants_trim2", "belt", "socks", "socks_low", "sleeves", "gloves", "cleats", "helmet", "helmet_stripe", "helmet_stripe2", "facemask"];
export const FIXED = ["skin", "eyes", "hardware", "sole", "tape", "padding", "visor"];
export const BUILD_SCALE = { receiver: 0.984, quarterback: 1.014, lineman: 1.045 };

export const KITS = {
  home: { jersey: "#9e1b2c", trim: "#ecebe6", trim2: "#1d2633", pants: "#dcdad3", pants_trim: "#9e1b2c", pants_trim2: "#1d2633", belt: "#1b1c20", socks: "#9e1b2c", socks_low: "#9e1b2c", sleeves: "#9e1b2c", gloves: "#1b1c20", cleats: "#202226", helmet: "#9e1b2c", helmet_stripe: "#ecebe6", helmet_stripe2: "#1d2633", facemask: "#c9cacc" },
  away: { jersey: "#e6e5e0", trim: "#1f4a34", trim2: "#c9a23a", pants: "#c2a45a", pants_trim: "#1f4a34", pants_trim2: "#e6e5e0", belt: "#1b1c20", socks: "#1f4a34", socks_low: "#1f4a34", sleeves: "#e6e5e0", gloves: "#e6e5e0", cleats: "#202226", helmet: "#1f4a34", helmet_stripe: "#c9a23a", helmet_stripe2: "#e6e5e0", facemask: "#c9a23a" },
};

// Trim targets with no material of their own in the file.
const FIXED_DEFAULT = { hardware: "#1e1f22", padding: "#3b3d42", sole: "#26272a", tape: "#e8e6df", visor: "#1c2026", eyes: "#b8b2aa", skin: "#c98f6e", metal: "#8d9096" };
const RECOLOR_SET = new Set(RECOLOR);
const CHANNELS = ["base", "normal", "orm", "mask"];
// Where the number goes in the rest pose: center heights on chest and back, and the tile's size.
export const NUMBER_BOX = { front: 1.47, back: 1.5, size: 0.3, cut: 0.3 };

// ---------------------------------------------------------------- glTF

const TYPES = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const SIZES = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const NORM = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 };

async function bytesOf(src) {
  if (src instanceof ArrayBuffer) return new Uint8Array(src);
  if (ArrayBuffer.isView(src)) return new Uint8Array(src.buffer, src.byteOffset, src.byteLength);
  const res = await fetch(src);
  if (!res.ok) throw new Error(`${src}: ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

function openGlb(u8) {
  // Own, aligned copy so typed views work on any input.
  if (u8.byteOffset % 4) u8 = u8.slice();
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  if (u8.byteLength < 20 || dv.getUint32(0, true) !== 0x46546c67) throw new Error("not a GLB file");
  let j = null, bin = new Uint8Array(0);
  for (let at = 12; at + 8 <= u8.byteLength; ) {
    const len = dv.getUint32(at, true), kind = dv.getUint32(at + 4, true);
    const body = u8.subarray(at + 8, at + 8 + len);
    if (kind === 0x4e4f534a) j = JSON.parse(new TextDecoder().decode(body));
    else if (kind === 0x004e4942) bin = body;
    at += 8 + len;
  }
  if (!j) throw new Error("GLB has no JSON chunk");
  const need = (j.extensionsRequired || []).filter((e) => /draco|meshopt|basisu/.test(e));
  if (need.length) throw new Error(`compressed glTF is not supported (${need.join(", ")})`);
  const view = (i) => { const v = j.bufferViews[i], o = v.byteOffset || 0; return bin.subarray(o, o + v.byteLength); };
  const read = (viewIndex, offset, count, n, ct) => {
    const v = j.bufferViews[viewIndex], T = TYPES[ct], size = T.BYTES_PER_ELEMENT;
    const at = bin.byteOffset + (v.byteOffset || 0) + (offset || 0), stride = v.byteStride || n * size;
    if (!count) return new T(0);
    if (stride === n * size && at % size === 0) return new T(bin.buffer, at, count * n);
    const out = new T(count * n), raw = new Uint8Array(out.buffer), all = new Uint8Array(bin.buffer);
    for (let k = 0; k < count; k++) raw.set(all.subarray(at + k * stride, at + k * stride + n * size), k * n * size);
    return out;
  };
  const get = (i) => {
    const a = j.accessors[i], n = SIZES[a.type], T = TYPES[a.componentType];
    let src = a.bufferView === undefined ? new T(a.count * n) : read(a.bufferView, a.byteOffset, a.count, n, a.componentType);
    if (a.sparse) {
      src = T.from(src);
      const s = a.sparse, idx = read(s.indices.bufferView, s.indices.byteOffset, s.count, 1, s.indices.componentType), val = read(s.values.bufferView, s.values.byteOffset, s.count, n, a.componentType);
      for (let k = 0; k < s.count; k++) src.set(val.subarray(k * n, k * n + n), idx[k] * n);
    }
    return a.normalized ? Float32Array.from(src, (x) => Math.max(-1, x / NORM[a.componentType])) : src;
  };
  return { j, get, view };
}

function readClips({ j, get }) {
  const clips = {};
  (j.animations || []).forEach((a, ai) => {
    const name = a.name || `clip${ai}`;
    const c = (clips[name] = { name, ...(a.extras || {}), tracks: [] });
    let end = 0;
    for (const ch of a.channels) {
      const node = j.nodes[ch.target.node], path = ch.target.path;
      if (!node || !["rotation", "translation", "scale"].includes(path)) continue;
      const s = a.samplers[ch.sampler], times = Float32Array.from(get(s.input));
      let values = Float32Array.from(get(s.output));
      if (s.interpolation === "CUBICSPLINE") {
        const n = SIZES[j.accessors[s.output].type], v = new Float32Array(times.length * n);
        for (let k = 0; k < times.length; k++) v.set(values.subarray((k * 3 + 1) * n, (k * 3 + 2) * n), k * n);
        values = v;
      }
      end = Math.max(end, times[times.length - 1] || 0);
      c.tracks.push({ bone: node.name, path, times, values, step: s.interpolation === "STEP" });
    }
    c.duration = c.duration || end;
  });
  return clips;
}

// The clips of animations.glb, as { name: { name, duration, loop, speed, ..., tracks } }.
export async function loadClips(...sources) {
  const all = await Promise.all(sources.flat().map(async (s) => readClips(openGlb(await bytesOf(s)))));
  return Object.assign({}, ...all);
}

function readModel(bytes) {
  const g = openGlb(bytes), { j, get, view } = g;
  const nodes = j.nodes || [], parent = [];
  nodes.forEach((n, i) => (n.children || []).forEach((c) => (parent[c] = i)));
  const local = (n) => n.matrix ? new THREE.Matrix4().fromArray(n.matrix) : new THREE.Matrix4().compose(new THREE.Vector3(...(n.translation || [0, 0, 0])), new THREE.Quaternion(...(n.rotation || [0, 0, 0, 1])), new THREE.Vector3(...(n.scale || [1, 1, 1])));
  const worldOf = (i) => { const m = local(nodes[i]); for (let p = parent[i]; p !== undefined; p = parent[p]) m.premultiply(local(nodes[p])); return m; };
  const scene = (j.scenes || [])[j.scene || 0] || {};
  const top = nodes[(scene.nodes || [0])[0]] || {};
  const extras = { ...((j.meshes && j.meshes[0] && j.meshes[0].extras) || {}), ...((j.asset && j.asset.extras) || {}), ...(scene.extras || {}), ...(top.extras || {}) };

  const images = (j.images || []).map((im) => {
    if (im.bufferView !== undefined) return { bytes: view(im.bufferView), mime: im.mimeType || "image/png", name: im.name || "" };
    const m = /^data:([^;,]+);base64,(.*)$/.exec(im.uri || "");
    if (!m) throw new Error("external glTF images are not supported");
    return { bytes: Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0)), mime: m[1], name: im.name || "" };
  });
  const tex = (t) => {
    if (t === undefined || t === null || t < 0) return null;
    const d = j.textures[typeof t === "number" ? t : t.index];
    const src = d.source ?? ((d.extensions || {}).EXT_texture_webp || {}).source;
    return src === undefined ? null : src;
  };
  const sampler = (t) => (t === undefined || t === null ? {} : (j.samplers || [])[j.textures[typeof t === "number" ? t : t.index].sampler] || {});

  const materials = (j.materials || []).map((m, i) => {
    const p = m.pbrMetallicRoughness || {}, ex = m.extras || {};
    const cc = (m.extensions || {}).KHR_materials_clearcoat || {};
    const name = (m.name || `material${i}`).replace(/\.\d{3}$/, "");
    const orm = tex(p.metallicRoughnessTexture), occ = tex(m.occlusionTexture);
    const mask = tex(ex.mask);
    const any = p.baseColorTexture || m.normalTexture || p.metallicRoughnessTexture || ex.mask;
    return {
      name, recolor: ex.recolor ?? RECOLOR_SET.has(name), color: (p.baseColorFactor || [1, 1, 1, 1]).slice(0, 3), opacity: (p.baseColorFactor || [1, 1, 1, 1])[3] ?? 1,
      rough: p.roughnessFactor ?? 1, metal: p.metallicFactor ?? 1, cloth: Number(ex.cloth) || 0,
      coat: cc.clearcoatFactor || 0, coatRough: cc.clearcoatRoughnessFactor ?? 0.1,
      normalScale: m.normalTexture ? m.normalTexture.scale ?? 1 : 0, ao: occ === null ? 0 : m.occlusionTexture.strength ?? 1,
      hasOrm: orm !== null, maps: { base: tex(p.baseColorTexture), normal: tex(m.normalTexture), orm: orm ?? occ, mask: mask !== null && ex.trims ? mask : null },
      trims: mask !== null ? ex.trims || {} : {}, wrap: (sampler(any).wrapS ?? 33071) === 10497,
      cut: m.alphaMode === "MASK" ? m.alphaCutoff ?? 0.5 : m.alphaMode === "BLEND" ? 0.4 : 0, double: !!m.doubleSided,
      skinMean: Array.isArray(ex.skinMean) ? ex.skinMean.slice(0, 3) : typeof ex.skinMean === "number" ? [ex.skinMean, ex.skinMean, ex.skinMean] : null,
    };
  });
  const plain = { name: "_default", recolor: false, color: [0.6, 0.6, 0.6], opacity: 1, rough: 0.7, metal: 0, cloth: 0, coat: 0, coatRough: 0.1, normalScale: 0, ao: 0, hasOrm: false, maps: { base: null, normal: null, orm: null, mask: null }, trims: {}, skinMean: null };

  const skin = j.skins && j.skins[0];
  let bones, inverse;
  if (skin) {
    const inv = skin.inverseBindMatrices !== undefined ? get(skin.inverseBindMatrices) : null;
    bones = skin.joints.map((n, i) => {
      const t = new THREE.Vector3(), r = new THREE.Quaternion(), s = new THREE.Vector3();
      local(nodes[n]).decompose(t, r, s);
      return { name: nodes[n].name || `bone${i}`, parent: skin.joints.indexOf(parent[n]), at: t.toArray(), rot: r.toArray(), scale: s.toArray() };
    });
    inverse = bones.map((_, i) => (inv ? new THREE.Matrix4().fromArray(inv, i * 16) : new THREE.Matrix4()));
  } else {
    bones = [{ name: "root", parent: -1, at: [0, 0, 0], rot: [0, 0, 0, 1], scale: [1, 1, 1] }];
    inverse = [new THREE.Matrix4()];
  }

  const prims = [];
  const lodOf = (p, k) => { const f = p.extras && p.extras[k]; return f === undefined || f === null ? null : f < 0 ? new Uint32Array(0) : Uint32Array.from(get(f)); };
  nodes.forEach((n, ni) => {
    if (n.mesh === undefined) return;
    const skinned = !!skin && n.skin !== undefined;
    // A rigid node under a joint rides that joint.
    let ride = 0;
    for (let p = parent[ni]; skin && p !== undefined; p = parent[p]) if (skin.joints.includes(p)) { ride = skin.joints.indexOf(p); break; }
    for (const p of j.meshes[n.mesh].primitives) {
      if ((p.mode ?? 4) !== 4 || p.attributes.POSITION === undefined) continue;
      const A = p.attributes, f = (k) => (A[k] === undefined ? null : Float32Array.from(get(A[k])));
      const pos = f("POSITION"), count = pos.length / 3;
      let nor = f("NORMAL"), tan = f("TANGENT"), col = f("COLOR_0"), joints, weights;
      if (col && SIZES[j.accessors[A.COLOR_0].type] === 4) { const c3 = new Float32Array(count * 3); for (let k = 0; k < count; k++) c3.set(col.subarray(k * 4, k * 4 + 3), k * 3); col = c3; }
      const index = p.indices === undefined ? Uint32Array.from({ length: count }, (_, k) => k) : Uint32Array.from(get(p.indices));
      const mid = lodOf(p, "midIndices"), far = lodOf(p, "farIndices");
      if (skinned && A.JOINTS_0 !== undefined) { joints = get(A.JOINTS_0); weights = f("WEIGHTS_0"); }
      else {
        joints = new Uint16Array(count * 4).fill(ride); weights = new Float32Array(count * 4);
        for (let k = 0; k < count; k++) weights[k * 4] = 1;
        const M = worldOf(ni), NM = new THREE.Matrix3().getNormalMatrix(M), v = new THREE.Vector3();
        for (let k = 0; k < count; k++) {
          v.fromArray(pos, k * 3).applyMatrix4(M).toArray(pos, k * 3);
          if (nor) v.fromArray(nor, k * 3).applyMatrix3(NM).normalize().toArray(nor, k * 3);
          if (tan) v.fromArray(tan, k * 4).transformDirection(M).toArray(tan, k * 4);
        }
      }
      if (!nor) nor = smoothNormals(pos, [index, mid, far]);
      prims.push({ material: materials[p.material] || plain, pos, nor, uv: f("TEXCOORD_0"), tan, col, joints, weights, index, mid, far });
    }
  });
  return { name: top.name || "", extras, images, materials, bones, inverse, prims, rigged: !!skin, clips: readClips(g) };
}

function smoothNormals(P, lists) {
  const N = new Float32Array(P.length);
  for (const I of lists) if (I) for (let t = 0; t < I.length; t += 3) {
    const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const o of [a, b, c]) { N[o] += nx; N[o + 1] += ny; N[o + 2] += nz; }
  }
  for (let o = 0; o < N.length; o += 3) { const l = Math.hypot(N[o], N[o + 1], N[o + 2]); if (l > 0) { N[o] /= l; N[o + 1] /= l; N[o + 2] /= l; } else N[o + 1] = 1; }
  return N;
}

// Per-vertex tangents in glTF's convention: +T along +u, and the bitangent
// cross(N, T) * w points up the image (-v), so OpenGL normal maps apply as is.
export function computeTangents(P, N, UV, lists) {
  const n = P.length / 3, T = new Float64Array(n * 3), B = new Float64Array(n * 3), out = new Float32Array(n * 4);
  for (const I of lists) if (I && UV) for (let t = 0; t + 2 < I.length; t += 3) {
    const i0 = I[t], i1 = I[t + 1], i2 = I[t + 2];
    const x1 = P[i1 * 3] - P[i0 * 3], y1 = P[i1 * 3 + 1] - P[i0 * 3 + 1], z1 = P[i1 * 3 + 2] - P[i0 * 3 + 2];
    const x2 = P[i2 * 3] - P[i0 * 3], y2 = P[i2 * 3 + 1] - P[i0 * 3 + 1], z2 = P[i2 * 3 + 2] - P[i0 * 3 + 2];
    const s1 = UV[i1 * 2] - UV[i0 * 2], t1 = UV[i1 * 2 + 1] - UV[i0 * 2 + 1], s2 = UV[i2 * 2] - UV[i0 * 2], t2 = UV[i2 * 2 + 1] - UV[i0 * 2 + 1];
    const det = s1 * t2 - s2 * t1;
    if (Math.abs(det) < 1e-14) continue;
    const r = 1 / det;
    // Weighted by triangle area.
    const area = Math.sqrt(Math.hypot(y1 * z2 - z1 * y2, z1 * x2 - x1 * z2, x1 * y2 - y1 * x2));
    const tx = (x1 * t2 - x2 * t1) * r, ty = (y1 * t2 - y2 * t1) * r, tz = (z1 * t2 - z2 * t1) * r;
    const bx = (x2 * s1 - x1 * s2) * -r, by = (y2 * s1 - y1 * s2) * -r, bz = (z2 * s1 - z1 * s2) * -r;
    const kt = area / (Math.hypot(tx, ty, tz) || 1), kb = area / (Math.hypot(bx, by, bz) || 1);
    for (const i of [i0, i1, i2]) { T[i * 3] += tx * kt; T[i * 3 + 1] += ty * kt; T[i * 3 + 2] += tz * kt; B[i * 3] += bx * kb; B[i * 3 + 1] += by * kb; B[i * 3 + 2] += bz * kb; }
  }
  for (let i = 0; i < n; i++) {
    const o = i * 3, nx = N[o], ny = N[o + 1], nz = N[o + 2];
    let x = T[o], y = T[o + 1], z = T[o + 2], d = nx * x + ny * y + nz * z;
    x -= nx * d; y -= ny * d; z -= nz * d;
    let l = Math.hypot(x, y, z);
    if (!(l > 1e-9)) {
      if (Math.abs(ny) < 0.9) { x = -nz; y = 0; z = nx; } else { x = 0; y = nz; z = -ny; }
      l = Math.hypot(x, y, z) || 1;
    }
    x /= l; y /= l; z /= l;
    const s = (ny * z - nz * y) * B[o] + (nz * x - nx * z) * B[o + 1] + (nx * y - ny * x) * B[o + 2];
    out.set([x, y, z, s < 0 ? -1 : 1], i * 4);
  }
  return out;
}
// A tangent that is unusable falls back to a computed one.
function fixTangents(p, lists) {
  let calc = null;
  const T = p.tan;
  for (let i = 0; i < T.length; i += 4) {
    const l = Math.hypot(T[i], T[i + 1], T[i + 2]);
    if (l > 0.5 && l < 1.5 && T[i + 3] !== 0 && Number.isFinite(T[i + 3])) { T[i] /= l; T[i + 1] /= l; T[i + 2] /= l; T[i + 3] = Math.sign(T[i + 3]); continue; }
    calc = calc || computeTangents(p.pos, p.nor, p.uv, lists);
    T.set(calc.subarray(i, i + 4), i);
  }
  return T;
}

// ---------------------------------------------------------------- textures

const FILL = { base: [255, 255, 255, 255], normal: [128, 128, 255, 255], orm: [255, 255, 255, 255], mask: [0, 0, 0, 255] };

function hashBytes(b) {
  let h = 0x811c9dc5 ^ b.length;
  const step = Math.max(1, Math.floor(b.length / 8192));
  for (let i = 0; i < b.length; i += step) h = Math.imul(h ^ b[i], 0x01000193);
  return `${b.length}:${h >>> 0}`;
}
const decode = (im) => createImageBitmap(new Blob([im.bytes], { type: im.mime }), { premultiplyAlpha: "none", colorSpaceConversion: "none" });

function solid(rgba) {
  const t = new THREE.DataTexture(new Uint8Array(rgba), 1, 1);
  t.needsUpdate = true;
  return t;
}
function finishTexture(t, ch, aniso, repeat) {
  t.flipY = false;
  t.colorSpace = ch === "base" ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true; t.anisotropy = aniso; t.needsUpdate = true;
  return t;
}
function canvas2d(w, h) {
  const c = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(w, h) : Object.assign(document.createElement("canvas"), { width: w, height: h });
  return [c, c.getContext("2d", { willReadFrequently: true })];
}

// The fast path is the final format: at most one image per channel.
// Otherwise each distinct set of images gets a tile of a packed atlas.
async function buildAtlas(slots, { anisotropy, maxAtlas }) {
  const sets = [];
  for (const s of slots) {
    const m = s.tex;
    if (!CHANNELS.some((c) => m[c])) continue;
    let set = sets.find((x) => CHANNELS.some((c) => m[c] && x[c] === m[c]) && CHANNELS.every((c) => !m[c] || !x[c] || x[c] === m[c]));
    if (!set) sets.push((set = { base: null, normal: null, orm: null, mask: null, rect: [0, 0, 1, 1] }));
    for (const c of CHANNELS) if (m[c]) set[c] = m[c];
    s.set = set;
  }
  // Materials that use disjoint channels of one shared atlas belong together.
  const direct = CHANNELS.every((c) => new Set(sets.map((x) => x[c]).filter(Boolean)).size <= 1);
  const used = [...new Set(sets.flatMap((x) => CHANNELS.map((c) => x[c]).filter(Boolean)))];
  const bmp = new Map(await Promise.all(used.map(async (im) => [im, await decode(im)])));
  const maps = {};
  if (direct) {
    const repeat = slots.some((s) => s.outside && s.wrap);
    for (const c of CHANNELS) {
      const im = (sets.find((x) => x[c]) || {})[c];
      maps[c] = im ? finishTexture(new THREE.Texture(bmp.get(im)), c, anisotropy, repeat) : solid(FILL[c]);
    }
    const first = used[0] && bmp.get(used[0]);
    return { maps, bmp, tiles: sets.length ? 1 : 0, size: first ? [first.width, first.height] : [0, 0] };
  }
  for (const x of sets) { x.w = Math.max(...CHANNELS.map((c) => (x[c] ? bmp.get(x[c]).width : 0))); x.h = Math.max(...CHANNELS.map((c) => (x[c] ? bmp.get(x[c]).height : 0))); }
  sets.sort((a, b) => b.h - a.h || b.w - a.w);
  const area = sets.reduce((a, x) => a + x.w * x.h, 0), pad = 8;
  let k = Math.min(1, Math.sqrt((maxAtlas * maxAtlas) / area)), W = 0, H = 0;
  const place = (width) => {
    let x = 0, y = 0, row = 0, right = 0;
    for (const s of sets) {
      s.tw = Math.max(16, Math.round(s.w * k)); s.th = Math.max(16, Math.round(s.h * k));
      if (x > 0 && x + s.tw + pad * 2 > width) { x = 0; y += row; row = 0; }
      s.x = x + pad; s.y = y + pad; x += s.tw + pad * 2; row = Math.max(row, s.th + pad * 2); right = Math.max(right, x);
    }
    W = right; H = y + row;
  };
  for (;;) {
    let best = null;
    const widest = Math.max(16, Math.round(Math.max(...sets.map((s) => s.w)) * k)) + pad * 2;
    for (let w = Math.min(widest, maxAtlas); w <= maxAtlas; w += 64) { place(w); if (H <= maxAtlas && (!best || W * H < best.a)) best = { w, a: W * H }; }
    if (best) { place(best.w); break; }
    k *= 0.9;
  }
  for (const s of sets) s.rect = [s.x / W, s.y / H, s.tw / W, s.th / H];
  for (const c of CHANNELS) {
    const mine = sets.filter((s) => s[c]);
    if (!mine.length) { maps[c] = solid(FILL[c]); continue; }
    // Keep each channel near its own resolution.
    const q = Math.min(1, Math.max(...mine.map((s) => bmp.get(s[c]).width / s.tw), 0.25));
    const cw = Math.ceil(W * q), ch = Math.ceil(H * q), [cv, g] = canvas2d(cw, ch);
    g.fillStyle = `rgb(${FILL[c].slice(0, 3)})`; g.fillRect(0, 0, cw, ch);
    g.imageSmoothingQuality = "high";
    for (const s of mine) {
      const im = bmp.get(s[c]), e = pad / 2;
      if (c === "base") g.clearRect((s.x - e) * q, (s.y - e) * q, (s.tw + 2 * e) * q, (s.th + 2 * e) * q);
      g.drawImage(im, (s.x - e) * q, (s.y - e) * q, (s.tw + 2 * e) * q, (s.th + 2 * e) * q); // stretched underlay as bleed
      if (c === "base") g.clearRect(s.x * q, s.y * q, s.tw * q, s.th * q);
      g.drawImage(im, s.x * q, s.y * q, s.tw * q, s.th * q);
    }
    const data = new Uint8Array(g.getImageData(0, 0, cw, ch).data.buffer);
    maps[c] = finishTexture(new THREE.DataTexture(data, cw, ch), c, anisotropy, false);
    cv.width = cv.height = 1;
  }
  return { maps, bmp, tiles: sets.length, size: [W, H] };
}

const toLin = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
// Mean linear color under the given triangles, for files without skinMean.
function meanUnder(img, prims) {
  const S = Math.min(128, Math.max(img.width, 1)), [, g] = canvas2d(S, S);
  g.drawImage(img, 0, 0, S, S);
  const d = g.getImageData(0, 0, S, S).data, sum = [0, 0, 0];
  let n = 0;
  for (const p of prims) {
    if (!p.uv) continue;
    const I = p.index, step = Math.max(1, Math.floor(I.length / 3 / 2000)) * 3;
    for (let t = 0; t < I.length; t += step) {
      let u = 0, v = 0;
      for (let k = 0; k < 3; k++) { u += p.uv[I[t + k] * 2] / 3; v += p.uv[I[t + k] * 2 + 1] / 3; }
      const o = (Math.min(S - 1, Math.max(0, Math.floor(v * S))) * S + Math.min(S - 1, Math.max(0, Math.floor(u * S)))) * 4;
      for (let c = 0; c < 3; c++) sum[c] += toLin(d[o + c]);
      n++;
    }
  }
  return n ? sum.map((x) => x / n) : [1, 1, 1];
}

// ---------------------------------------------------------------- asset

const linear = (c, out = new THREE.Color()) => {
  if (Array.isArray(c)) return out.setRGB(c[0], c[1], c[2], THREE.LinearSRGBColorSpace);
  if (c && c.isColor) return out.copy(c);
  if (c && c.isVector3) return out.setRGB(c.x, c.y, c.z);
  return out.set(c);
};

// Loads one player. `src` is a URL or bytes, an array of parts layered on
// one skeleton, or { lods: [lod0, lod1, lod2] } where each level is a file
// or an array of files.
export async function loadSculpted(src, { anisotropy = 8, maxAtlas = 4096, scale, build, splay, numberBox = {} } = {}) {
  const levels = src && src.lods ? src.lods.map((l) => [].concat(l)) : [[].concat(src)];
  const files = await Promise.all(levels.map((l) => Promise.all(l.map(async (s) => readModel(await bytesOf(s))))));
  const separate = !!src.lods;
  const all = files.flat();
  if (!all.length) throw new Error("no model given");
  const model = all.find((f) => f.rigged) || all[0];
  const find = (k) => { for (const f of all) if (f.extras[k] !== undefined) return f.extras[k]; };
  const extras = Object.assign({}, ...all.map((f) => f.extras).reverse());
  // Layered parts take splay from whichever part carries one.
  const open = Number(splay ?? (all.map((f) => Number(f.extras.splay) || 0).find((v) => v !== 0) ?? 0)) || 0;
  if (splay !== undefined || find("splay") !== undefined) extras.splay = open;

  // Slots: one per distinct material. LOD files of a part share theirs.
  const byKey = new Map(), imgs = new Map(), slots = [];
  const parts = [];
  let warnings = 0;
  files.forEach((level, li) => level.forEach((f) => {
    const map = f.bones.map((b) => { const i = model.bones.findIndex((o) => o.name === b.name); if (i < 0) warnings++; return Math.max(0, i); });
    const img = (i) => { if (i === null) return null; const im = f.images[i], h = hashBytes(im.bytes); if (!imgs.has(h)) imgs.set(h, im); return imgs.get(h); };
    const ids = new Map();
    for (const p of f.prims) {
      if (!p.index.length && !(p.mid && p.mid.length) && !(p.far && p.far.length)) continue;
      const m = p.material;
      let s = ids.get(m);
      if (!s) {
        const tex = Object.fromEntries(CHANNELS.map((c) => [c, p.uv ? img(m.maps[c]) : null]));
        const key = JSON.stringify([m.name, m.color, m.rough, m.metal, m.cloth, m.coat, m.coatRough, m.cut, m.trims, CHANNELS.map((c) => tex[c] && hashBytes(tex[c].bytes))]);
        s = byKey.get(key);
        if (!s) { s = { ...m, id: slots.length, tex, prims: [], outside: false }; slots.push(s); byKey.set(key, s); }
        ids.set(m, s);
      }
      if (p.uv && !s.outside) s.outside = p.uv.some((v) => v < -0.01 || v > 1.01);
      let lods;
      if (separate) lods = [0, 1, 2].map((l) => (Math.min(l, files.length - 1) === li ? p.index : null));
      else lods = [p.index, p.mid || p.index, p.far || p.mid || p.index];
      const q = { ...p, slot: s, map, lods };
      s.prims.push(q); parts.push(q);
    }
  }));
  if (warnings) console.warn(`sculpted-players: ${warnings} bones of a layered part are missing from the first skeleton`);

  // Palette: slot colors, then the colors of trim targets.
  const fileMat = new Map();
  for (const f of all) for (const m of f.materials) if (!fileMat.has(m.name)) fileMat.set(m.name, m);
  const palette = slots.map((s) => ({ name: s.name, recolor: s.recolor, color: s.color }));
  const targets = new Map();
  const target = (name) => {
    if (targets.has(name)) return targets.get(name);
    const own = slots.find((s) => s.name === name);
    let i;
    if (own) i = own.id;
    else {
      const m = fileMat.get(name);
      i = palette.push({ name, recolor: m ? m.recolor : RECOLOR_SET.has(name), color: m ? m.color : linear(KITS.home[name] || FIXED_DEFAULT[name] || "#808080").toArray() }) - 1;
    }
    targets.set(name, i);
    return i;
  };
  for (const s of slots) s.trimIds = ["r", "g", "b"].map((c) => (s.tex.mask && s.trims[c] ? target(s.trims[c]) : -1));

  const atlas = await buildAtlas(slots, { anisotropy, maxAtlas });
  for (const s of slots) {
    if (s.name !== "skin") continue;
    if (!s.skinMean) s.skinMean = s.tex.base ? meanUnder(atlas.bmp.get(s.tex.base), s.prims.filter((p) => p.lods[0]).length ? s.prims.filter((p) => p.lods[0]) : s.prims) : [1, 1, 1];
    s.mean = s.skinMean.map((v, i) => Math.max(0.004, v * s.color[i]));
  }
  if (atlas.tiles > 1) for (const b of atlas.bmp.values()) b.close();

  // One geometry; the levels differ only in their indices.
  const n = parts.reduce((a, p) => a + p.pos.length / 3, 0);
  const hasNormal = slots.some((s) => s.tex.normal), hasColor = parts.some((p) => p.col);
  const P = new Float32Array(n * 3), N = new Float32Array(n * 3), UV = new Float32Array(n * 2), J = new Uint16Array(n * 4), W = new Float32Array(n * 4), S = new Float32Array(n);
  const T = hasNormal ? new Float32Array(n * 4) : null, C = hasColor ? new Float32Array(n * 3).fill(1) : null;
  const lists = [0, 1, 2].map((l) => new (n > 65535 ? Uint32Array : Uint16Array)(parts.reduce((a, p) => a + (p.lods[l] ? p.lods[l].length : 0), 0)));
  const fill = [0, 0, 0], box = new THREE.Box3(), v = new THREE.Vector3();
  let o = 0, computed = 0;
  for (const p of parts) {
    const c = p.pos.length / 3, every = [...new Set(p.lods.filter(Boolean))];
    P.set(p.pos, o * 3); N.set(p.nor, o * 3); W.set(p.weights, o * 4); S.fill(p.slot.id, o, o + c);
    for (let k = 0; k < c * 4; k++) J[o * 4 + k] = p.map[p.joints[k]] || 0;
    if (C && p.col) C.set(p.col, o * 3);
    if (p.uv) {
      const r = p.slot.set && atlas.tiles > 1 ? p.slot.set.rect : null;
      if (r) for (let k = 0; k < c; k++) { UV[(o + k) * 2] = r[0] + Math.min(1, Math.max(0, p.uv[k * 2])) * r[2]; UV[(o + k) * 2 + 1] = r[1] + Math.min(1, Math.max(0, p.uv[k * 2 + 1])) * r[3]; }
      else UV.set(p.uv, o * 2);
    }
    if (T) {
      if (!p.tan && p.slot.tex.normal) computed++;
      T.set(p.tan ? fixTangents(p, every) : computeTangents(p.pos, p.nor, p.slot.tex.normal ? p.uv : null, every), o * 4);
    }
    p.lods.forEach((I, l) => { if (I) { for (const i of I) lists[l][fill[l]++] = o + i; if (l === 0) for (const i of I) box.expandByPoint(v.fromArray(p.pos, i * 3)); } });
    o += c;
  }
  const attrs = { position: new THREE.BufferAttribute(P, 3), normal: new THREE.BufferAttribute(N, 3), uv: new THREE.BufferAttribute(UV, 2), skinIndex: new THREE.BufferAttribute(J, 4), skinWeight: new THREE.BufferAttribute(W, 4), aSlot: new THREE.BufferAttribute(S, 1) };
  if (T) attrs.aTan = new THREE.BufferAttribute(T, 4);
  if (C) attrs.aCol = new THREE.BufferAttribute(C, 3);
  // Generous, because clips carry limbs and falls well outside the rest pose.
  const bound = new THREE.Sphere(new THREE.Vector3(0, 1, 0), 2.2);
  if (!model.rigged) box.getBoundingSphere(bound);
  const geometries = lists.map((I) => {
    const g = new THREE.BufferGeometry();
    for (const k in attrs) g.setAttribute(k, attrs[k]);
    g.setIndex(new THREE.BufferAttribute(I, 1));
    g.boundingSphere = bound.clone(); g.boundingBox = box.clone();
    return g;
  });

  const slotTable = sharedUniforms(slots, palette.length, atlas.maps, { ...NUMBER_BOX, ...(extras.numberBox || {}), ...numberBox });
  return {
    name: model.name, extras, build: build || find("build") || model.name, scale: scale ?? (Number(find("scale")) || 1), hasScale: scale !== undefined || Number(find("scale")) > 0, splay: open,
    bones: model.bones, inverse: model.inverse, rigged: model.rigged, clips: model.clips,
    slots: slots.map(({ prims, tex, set, ...s }) => ({ ...s, mapped: CHANNELS.filter((c) => tex[c]) })), palette, maps: atlas.maps, geometries, bound, box,
    triangles: lists.map((I) => I.length / 3), vertices: n, atlas: { tiles: atlas.tiles, size: atlas.size }, computedTangents: computed,
    skinMean: (slots.find((s) => s.name === "skin") || {}).mean || null,
    shader: { uniforms: slotTable, size: Math.max(1, palette.length), normal: hasNormal, color: hasColor, mask: slots.some((s) => s.tex.mask), cloth: slots.some((s) => s.cloth > 0), coat: slots.some((s) => s.coat > 0), cut: slots.some((s) => s.cut > 0 && s.tex.base), double: slots.some((s) => s.double) },
    dispose() { for (const g of geometries) g.dispose(); for (const c of CHANNELS) atlas.maps[c].dispose(); },
  };
}

// ---------------------------------------------------------------- material

// Sizes are rounded up so that players of different builds share a program.
const bucket = (n) => (n <= 32 ? 32 : n <= 48 ? 48 : Math.ceil(n / 16) * 16);

function sharedUniforms(slots, size, maps, nb) {
  const cap = bucket(size);
  const trim = new Float32Array(cap * 4).fill(-1), fin = new Float32Array(cap * 4), aux = new Float32Array(cap * 4);
  for (const s of slots) {
    trim.set([...s.trimIds, s.name === "jersey" || s.name === "trim" || s.name === "trim2" ? 1 : 0], s.id * 4);
    // A material without an ORM map uses its factors alone.
    fin.set([s.rough, s.metal, s.cloth, s.coat], s.id * 4);
    aux.set([s.coatRough, s.tex.orm ? s.ao : 0, s.tex.normal ? s.normalScale : 0, (s.tex.base ? 1 : 0) + (s.tex.orm && s.hasOrm ? 2 : 0) + (s.cut > 0 && s.tex.base ? 4 : 0)], s.id * 4);
  }
  return {
    tSpBase: { value: maps.base }, tSpNormal: { value: maps.normal }, tSpOrm: { value: maps.orm }, tSpMask: { value: maps.mask },
    uSpTrim: { value: trim }, uSpFin: { value: fin }, uSpAux: { value: aux }, uSpBox: { value: new THREE.Vector4(nb.front, nb.back, nb.size, nb.cut) },
  };
}

const DEBUG = { none: 0, albedo: 1, normal: 2, ao: 3, rough: 4, metal: 5, clay: 6, mask: 7, uv: 8 };

function snippet(sh) {
  const cap = sh.cap;
  const defs = `#define SP_CAP ${cap}\n${sh.normal ? "#define SP_NORMAL\n" : ""}${sh.mask ? "#define SP_MASK\n" : ""}${sh.color ? "#define SP_VCOL\n" : ""}`;
  const vary = `varying vec2 vSpUv; varying vec3 vSpCol; varying vec4 vSpFin; varying vec4 vSpAux; varying vec4 vSpRest;
#ifdef SP_MASK
varying vec3 vSpT0; varying vec3 vSpT1; varying vec3 vSpT2; varying vec3 vSpOn;
#endif
#ifdef SP_NORMAL
varying vec4 vSpTan;
#endif
`;
  return {
    vPars: `${defs}${vary}attribute float aSlot;
uniform vec4 uSpPal[SP_CAP]; uniform vec4 uSpTrim[SP_CAP]; uniform vec4 uSpFin[SP_CAP]; uniform vec4 uSpAux[SP_CAP];
#ifdef SP_NORMAL
attribute vec4 aTan;
#endif
#ifdef SP_VCOL
attribute vec3 aCol; varying vec3 vSpVc;
#endif`,
    vMain: `{
  int si = int(aSlot + 0.5);
  vec4 tr = uSpTrim[si];
  vSpUv = uv; vSpCol = uSpPal[si].rgb; vSpFin = uSpFin[si]; vSpAux = uSpAux[si];
  vSpRest = vec4(position.xy, tr.w > 0.5 ? normal.z : 0.0, position.z);
#ifdef SP_MASK
  vSpOn = step(-0.5, tr.xyz);
  vSpT0 = uSpPal[int(max(tr.x, 0.0) + 0.5)].rgb; vSpT1 = uSpPal[int(max(tr.y, 0.0) + 0.5)].rgb; vSpT2 = uSpPal[int(max(tr.z, 0.0) + 0.5)].rgb;
#endif
#ifdef SP_NORMAL
  vec3 st = aTan.xyz;
  #ifdef USE_SKINNING
    st = (skinMatrix * vec4(st, 0.0)).xyz;
  #endif
  vSpTan = vec4(normalMatrix * st, aTan.w);
#endif
#ifdef SP_VCOL
  vSpVc = aCol;
#endif
}`,
    fPars: `${defs}${vary}uniform sampler2D tSpBase; uniform sampler2D tSpNormal; uniform sampler2D tSpOrm; uniform sampler2D tSpMask; uniform sampler2D tSpNum;
uniform vec4 uSpBox; uniform vec4 uSpCell; uniform vec4 uSpLook; uniform vec4 uSpGain; uniform vec4 uSpLayer; uniform float uSpDebug;
#ifdef SP_VCOL
varying vec3 vSpVc;
#endif
vec3 spOrm = vec3(1.0); vec3 spMask = vec3(0.0);`,
    color: `{
  float fl = floor(vSpAux.w + 0.5);
  vec3 c = vSpCol;
#ifdef SP_MASK
  spMask = texture2D(tSpMask, vSpUv).rgb * step(0.5, vSpOn) * uSpGain.y;
  c = mix(c, vSpT0, spMask.r); c = mix(c, vSpT1, spMask.g); c = mix(c, vSpT2, spMask.b);
#endif
  if (uSpCell.z > 0.0) {
    float back = step(vSpRest.z, 0.0);
    vec2 q = vec2(mix(vSpRest.x, -vSpRest.x, back), vSpRest.y - mix(uSpBox.x, uSpBox.y, back)) / uSpBox.z + 0.5;
    vec2 nuv = uSpCell.xy + clamp(q, 0.004, 0.996) * uSpCell.zw;
    vec2 raw = uSpCell.xy + q * uSpCell.zw;
    vec4 num = textureGrad(tSpNum, nuv, dFdx(raw), dFdy(raw));
    float on = step(uSpBox.w, abs(vSpRest.z)) * step(0.0, min(q.x, q.y)) * step(max(q.x, q.y), 1.0);
    c = mix(c, num.rgb, num.a * on);
  }
  vec4 b = texture2D(tSpBase, vSpUv);
  if (mod(fl, 2.0) > 0.5) c *= b.rgb;
  ${sh.cut ? "diffuseColor.a = fl > 3.5 ? b.a : 1.0;" : ""}
#ifdef SP_VCOL
  c *= vSpVc;
#endif
  spOrm = texture2D(tSpOrm, vSpUv).rgb;
  if (mod(floor(fl / 2.0), 2.0) < 0.5) spOrm.gb = vec2(1.0);
  spOrm.r = mix(1.0, spOrm.r, clamp(vSpAux.y * uSpGain.z, 0.0, 1.0));
  diffuseColor.rgb *= c * uSpLook.w;
  if (uSpDebug == 6.0) { diffuseColor.rgb = vec3(0.4); spOrm = vec3(spOrm.r, 0.6, 0.0); }
}`,
    surface: "roughnessFactor = uSpDebug == 6.0 ? 0.6 : spOrm.g * vSpFin.x;",
    normal: `#ifdef SP_NORMAL
{
  vec3 mn = texture2D(tSpNormal, vSpUv).xyz * 2.0 - 1.0;
  float k = vSpAux.z * uSpGain.x;
  vec3 tt = vSpTan.xyz - normal * dot(normal, vSpTan.xyz);
  float tl = dot(tt, tt);
  if (k != 0.0 && tl > 1e-6) {
    tt *= inversesqrt(tl);
    vec3 bt = cross(normal, tt) * (vSpTan.w < 0.0 ? -1.0 : 1.0);
    normal = normalize(tt * mn.x * k + bt * mn.y * k + normal * max(mn.z, 0.05));
  }
}
#endif`,
    light: `{
  float ao = spOrm.r;
  float nv = saturate(dot(geometryNormal, geometryViewDir));
  reflectedLight.indirectDiffuse *= ao;
  reflectedLight.indirectSpecular *= computeSpecularOcclusion(nv, ao, material.roughness);
  reflectedLight.directDiffuse *= mix(1.0, ao, uSpGain.w);
  reflectedLight.directSpecular *= mix(1.0, ao, uSpGain.w);
  ${sh.sheen ? "sheenSpecularIndirect *= ao; sheenSpecularDirect *= mix(1.0, ao, uSpGain.w);" : ""}
  ${sh.coat ? "clearcoatSpecularIndirect *= computeSpecularOcclusion(saturate(dot(geometryClearcoatNormal, geometryViewDir)), ao, material.clearcoatRoughness) * uSpLayer.w; clearcoatSpecularDirect *= mix(1.0, ao, uSpGain.w);" : ""}
}`,
  };
}

// three's sheen and clearcoat, switched on per slot and skipped where a
// slot has none.
const when = (test) => (_, open, body, close) => `${open}if (${test}) {\n${body}}\n${close}`;
const LAYERED = "float spCloth = 0.0;\n" + THREE.ShaderChunk.lights_physical_pars_fragment
  .replace(/(#ifdef USE_SHEEN\s*\n)(\s*(?:float |sheenSpecular)[^#]*?)(#endif)/g, when("spCloth > 0.0"))
  .replace(/(#ifdef USE_CLEARCOAT\s*\n)(\s*(?:float dotNLcc|clearcoatSpecularIndirect)[\s\S]*?)(#endif)/g, when("material.clearcoat > 0.0"));
const LAYERED_MAPS = THREE.ShaderChunk.lights_fragment_maps.replace("clearcoatRadiance +=", "if (material.clearcoat > 0.0) clearcoatRadiance +=");

function finishShader(f) {
  return f
    .replace("#define STANDARD", "#define STANDARD\n#ifdef SP_SHEEN\n#define USE_SHEEN\n#endif\n#ifdef SP_COAT\n#define USE_CLEARCOAT\n#endif")
    .replace("#include <lights_physical_pars_fragment>", LAYERED)
    .replace("#include <lights_fragment_maps>", LAYERED_MAPS)
    .replace("#include <metalnessmap_fragment>", "#include <metalnessmap_fragment>\nmetalnessFactor = uSpDebug == 6.0 ? 0.0 : spOrm.b * vSpFin.y;\n#ifdef USE_SHEEN\nspCloth = uSpDebug == 6.0 ? 0.0 : vSpFin.z * uSpLook.x;\n#endif")
    // Creases, seams and vents live in the normal map, so the coat follows it.
    .replace("#include <clearcoat_normal_fragment_begin>", "#include <clearcoat_normal_fragment_begin>\n#ifdef USE_CLEARCOAT\nclearcoatNormal = normalize(mix(nonPerturbedNormal, normal, uSpLayer.y));\n#endif")
    .replace("#include <lights_physical_fragment>", `#include <lights_physical_fragment>
float spSpec = 1.0;
#ifdef USE_SHEEN
  // Fibers scatter their own hue, lifted for dark cloth, with very little
  // white. Part of the broad specular moves into that sheen, so red stays red.
  vec3 spHue = diffuseColor.rgb / max(max3(diffuseColor.rgb), 0.25);
  material.sheenColor = min(vec3(1.0), (diffuseColor.rgb * 1.2 + spHue * 0.2 + 0.025) * spCloth);
  material.sheenRoughness = uSpLook.y;
  spSpec *= mix(1.0, uSpLayer.x, saturate(vSpFin.z));
#endif
#ifdef USE_CLEARCOAT
  // The coat carries the gloss: the paint beneath reflects less, and the
  // coat thins out deep inside vents and under clips.
  material.clearcoat = uSpDebug == 6.0 ? 0.0 : saturate(vSpFin.w * uSpLook.z) * mix(0.5, 1.0, smoothstep(0.1, 0.5, spOrm.r));
  material.clearcoatRoughness = min(max(vSpAux.x, 0.045) + geometryRoughness, 1.0);
  spSpec *= mix(1.0, uSpLayer.z, material.clearcoat);
#endif
if (uSpDebug != 6.0) {
  material.specularColor *= spSpec;
  material.specularColorBlended = mix(material.specularColor, diffuseColor.rgb, metalnessFactor);
  material.specularF90 = mix(spSpec, 1.0, metalnessFactor);
}`)
    // Debug views go in ahead of the prototype's haze and vision.
    .replace(/(vec3 outgoingLight = [^;]*;[\s\S]*?)(#include <opaque_fragment>)/, (_, a, b) => {
      const dbg = `if (uSpDebug > 0.5 && uSpDebug != 6.0) outgoingLight = uSpDebug == 1.0 ? diffuseColor.rgb : uSpDebug == 2.0 ? inverseTransformDirection(normal, viewMatrix) * 0.5 + 0.5 : uSpDebug == 3.0 ? vec3(spOrm.r) : uSpDebug == 4.0 ? vec3(roughnessFactor) : uSpDebug == 5.0 ? vec3(metalnessFactor) : uSpDebug == 7.0 ? spMask + 0.02 : vec3(fract(vSpUv), 0.0);`;
      const at = a.search(/outgoingLight = gx/);
      return at < 0 ? `${a}${dbg}\n${b}` : `${a.slice(0, at)}${dbg}\n${a.slice(at)}${b}`;
    });
}

// The same hook light.shade() offers, without the prototype's world light.
export function plainShade(material, o = {}) {
  const before = material.onBeforeCompile;
  material.onBeforeCompile = (sh, r) => {
    before.call(material, sh, r);
    Object.assign(sh.uniforms, o.uniforms || {});
    sh.vertexShader = sh.vertexShader.replace("#include <common>", `#include <common>\n${o.vPars || ""}`).replace("#include <project_vertex>", `#include <project_vertex>\n${o.vMain || ""}`);
    const after = (f, k, code) => (code ? f.replace(`#include <${k}>`, `#include <${k}>\n${code}`) : f);
    let f = after(sh.fragmentShader, "common", o.fPars);
    f = after(f, "color_fragment", o.color); f = after(f, "roughnessmap_fragment", o.surface); f = after(f, "normal_fragment_maps", o.normal);
    sh.fragmentShader = after(f, "aomap_fragment", o.light);
  };
  material.customProgramCacheKey = () => `sp-plain-${o.tag || ""}`;
  material.needsUpdate = true;
  return material;
}
export const plainStd = (params, o) => plainShade(new THREE.MeshStandardMaterial(params), o);

// ---- Numbers
function paintDigits(text, fill, outline) {
  const [cv, g] = canvas2d(256, 256);
  g.font = `900 ${String(text).length > 1 ? 190 : 200}px "Arial Narrow", Impact, "DejaVu Sans Condensed", sans-serif`;
  g.textAlign = "center"; g.textBaseline = "middle";
  const w = g.measureText(text).width, k = Math.min(1, 220 / Math.max(1, w));
  g.translate(128, 134); g.scale(k, 1);
  if (outline) { g.lineJoin = "round"; g.lineWidth = 16; g.strokeStyle = outline; g.strokeText(text, 0, 0); }
  g.fillStyle = fill; g.fillText(text, 0, 0);
  const t = new THREE.CanvasTexture(cv);
  t.flipY = true; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
const HEX = (c) => `#${linear(c).getHexString()}`;
let blank = null;

// Look controls shared as defaults. `gain` scales albedo; `occlusion` is how
// much of the baked AO also reaches direct light. `clothSpec` and `baseSpec`
// scale the plain specular under sheen and under clearcoat, `coatRelief` is
// how fully the coat follows the normal map, `coatReflect` its reflections.
export const LOOK = { sheen: 0.7, sheenRough: 0.45, coat: 1, gain: 1, normal: 1, mask: 1, ao: 1, occlusion: 0.4, clothSpec: 0.6, coatRelief: 1, baseSpec: 0.6, coatReflect: 1 };
// The same in the renderer prototype's light, matched to the gear it draws
// itself: slightly lower albedo and stronger reflections on gloss.
export const WORLD_LOOK = { gain: 0.92, coatReflect: 1.6 };
export const WORLD_SKIN_GAIN = 1.5;

// Fills one player's palette. `skin` is the tone wanted; `skinTint` multiplies directly.
function paletteFor(asset, { kit = KITS.home, colors = null, skin = null, skinTint = null, skinGain = 1 } = {}, out) {
  const k = typeof kit === "string" ? KITS[kit] : kit, c = new THREE.Color();
  asset.palette.forEach((e, i) => {
    const pick = (colors && colors[e.name]) || (e.recolor && k && k[e.name]);
    linear(pick || e.color, c);
    const s = asset.slots[i];
    if (e.name === "skin" && s && s.mean) {
      if (skinTint) c.multiply(linear(skinTint));
      else if (skin) {
        const t = linear(skin).toArray().map((v, ch) => v * skinGain);
        // One shared limit keeps the hue when the tone is brighter than albedo can be.
        const over = Math.max(1, Math.max(...t) / 0.85), r = t.map((v, ch) => Math.min(4, v / over / s.mean[ch]));
        c.r *= r[0]; c.g *= r[1]; c.b *= r[2];
      }
    }
    out[i * 4] = c.r; out[i * 4 + 1] = c.g; out[i * 4 + 2] = c.b; out[i * 4 + 3] = 1;
  });
  return out;
}

// The material alone, for hosts that build their own meshes.
// o: { std | shade | light, kit, colors, skin, skinTint, skinGain, number, look, debug, layers }
export function createSculptedMaterial(asset, o = {}) {
  const host = o.light || {};
  const shade = o.shade || host.shade, std = o.std || host.std;
  const layers = o.layers !== false;
  const sh = { ...asset.shader, cap: bucket(asset.shader.size), sheen: layers && asset.shader.cloth, coat: layers && asset.shader.coat };
  const L = { ...LOOK, ...(o.look || {}) };
  blank = blank || solid([0, 0, 0, 0]);
  const U = {
    ...asset.shader.uniforms,
    uSpPal: { value: paletteFor(asset, o, new Float32Array(sh.cap * 4)) },
    tSpNum: { value: blank }, uSpCell: { value: new THREE.Vector4(0, 0, 0, 0) },
    uSpLook: { value: new THREE.Vector4(L.sheen, L.sheenRough, L.coat, L.gain) },
    uSpGain: { value: new THREE.Vector4(L.normal, L.mask, L.ao, L.occlusion) },
    uSpLayer: { value: new THREE.Vector4(L.clothSpec, L.coatRelief, L.baseSpec, L.coatReflect) },
    uSpDebug: { value: DEBUG[o.debug] || 0 },
  };
  const tag = `sculpted-${sh.cap}-${[sh.normal, sh.mask, sh.color, sh.sheen, sh.coat, sh.cut].map(Number).join("")}`;
  const opts = { player: true, tag, uniforms: U, ...snippet(sh) };
  const params = { roughness: 1, metalness: 0, side: sh.double ? THREE.DoubleSide : THREE.FrontSide };
  if (sh.cut) params.alphaTest = (asset.slots.find((s) => s.cut > 0) || {}).cut || 0.5;
  const mat = shade && !(o.std && !o.shade) ? shade(new THREE.MeshStandardMaterial(params), opts) : (std || plainStd)(params, opts);
  const before = mat.onBeforeCompile, key = mat.customProgramCacheKey();
  mat.onBeforeCompile = (s, r) => {
    before.call(mat, s, r);
    s.fragmentShader = `${sh.sheen ? "#define SP_SHEEN\n" : ""}${sh.coat ? "#define SP_COAT\n" : ""}${finishShader(s.fragmentShader)}`;
  };
  mat.customProgramCacheKey = () => `${key}|${tag}`;
  mat.needsUpdate = true;

  let own = null, dress = { ...o };
  const api = {
    material: mat, uniforms: U,
    setColors(next) { dress = { ...dress, ...next }; paletteFor(asset, dress, U.uSpPal.value); },
    setLook(next) {
      Object.assign(L, next);
      U.uSpLook.value.set(L.sheen, L.sheenRough, L.coat, L.gain); U.uSpGain.value.set(L.normal, L.mask, L.ao, L.occlusion);
      U.uSpLayer.value.set(L.clothSpec, L.coatRelief, L.baseSpec, L.coatReflect);
    },
    setDebug(mode) { U.uSpDebug.value = DEBUG[mode] || 0; },
    // n: a number or string to paint, { map, cell: [u, v, w, h], fill, outline, value }, or null.
    setNumber(n) {
      if (own) { own.dispose(); own = null; }
      U.uSpCell.value.set(0, 0, 0, 0); U.tSpNum.value = blank;
      if (n === null || n === undefined || n === "") return;
      if (n.map) { U.tSpNum.value = n.map; U.uSpCell.value.set(...(n.cell || [0, 0, 1, 1])); return; }
      const d = typeof n === "object" ? n : { value: n }, k = (typeof dress.kit === "string" ? KITS[dress.kit] : dress.kit) || KITS.home;
      own = paintDigits(String(d.value), d.fill || HEX(k.trim || "#ffffff"), d.outline === undefined ? HEX(k.trim2 || "#000000") : d.outline);
      U.tSpNum.value = own; U.uSpCell.value.set(0, 0, 1, 1);
    },
    dispose() { if (own) own.dispose(); mat.dispose(); },
  };
  api.setNumber(o.number);
  return api;
}

// ---------------------------------------------------------------- clips

const qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), va = new THREE.Vector3(), vb = new THREE.Vector3();
function seek(T, t) { let lo = 0, hi = T.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (T[m] <= t) lo = m; else hi = m; } return lo; }
const bound = new WeakMap();
function bindClip(asset, clip) {
  let per = bound.get(asset);
  if (!per) bound.set(asset, (per = new WeakMap()));
  let b = per.get(clip);
  if (!b) {
    const id = new Map(asset.bones.map((x, i) => [x.name, i]));
    b = clip.tracks.filter((t) => id.has(t.bone) && t.times.length).map((t) => ({ ...t, i: id.get(t.bone) }));
    // Broad builds carry their limbs wider, except where hands are planted or meet another player.
    b.open = new Map();
    if (!clip.pair && !clip.fitted) for (const [n, k] of SPLAY) {
      const i = id.get(n);
      if (i === undefined) continue;
      b.open.set(i, k);
      if (!b.some((t) => t.i === i && t.path === "rotation")) b.push({ i, bone: n, path: "rotation", times: [0], values: asset.bones[i].rot });
    }
    per.set(clip, b);
  }
  return b;
}
// Shares of `extras.splay` (radians), turned about +Z in each bone's parent space.
const SPLAY = [["upperarm_l", 1], ["upperarm_r", -1], ["thigh_l", 0.45], ["foot_l", -0.45], ["thigh_r", -0.45], ["foot_r", 0.45]];
const FORWARD = new THREE.Vector3(0, 0, 1), qs = new THREE.Quaternion();
// Sets bones (in the asset's order) to `time` seconds of a clip, by bone
// name, with the model's splay. A weight below 1 blends over the current pose.
export function samplePose(asset, bones, clip, time, { weight = 1, loop = clip && clip.loop, splay = asset.splay || 0 } = {}) {
  if (weight >= 1) bones.forEach((b, i) => { const r = asset.bones[i]; b.position.fromArray(r.at); b.quaternion.fromArray(r.rot); b.scale.fromArray(r.scale); });
  if (!clip) return;
  const D = clip.duration || 0;
  time = D <= 0 ? 0 : loop ? ((time % D) + D) % D : Math.min(D, Math.max(0, time));
  const tracks = bindClip(asset, clip);
  for (const t of tracks) {
    const k = seek(t.times, time), k1 = Math.min(k + 1, t.times.length - 1);
    const f = k1 > k && !t.step ? Math.min(1, Math.max(0, (time - t.times[k]) / (t.times[k1] - t.times[k]))) : 0;
    const b = bones[t.i];
    if (t.path === "rotation") {
      qa.fromArray(t.values, k * 4).slerp(qb.fromArray(t.values, k1 * 4), f);
      if (splay && tracks.open.has(t.i)) qa.premultiply(qs.setFromAxisAngle(FORWARD, splay * tracks.open.get(t.i)));
      b.quaternion.slerp(qa, weight);
    }
    else { va.fromArray(t.values, k * 3).lerp(vb.fromArray(t.values, k1 * 3), f); (t.path === "scale" ? b.scale : b.position).lerp(va, weight); }
  }
}

// ---------------------------------------------------------------- player

// Level of detail for a player `px` pixels tall.
export function pickLod(px, [near, far] = [300, 140], was = -1) {
  const h = (l, at) => px > at * (was >= 0 && was <= l ? 0.9 : 1);
  return h(0, near) ? 0 : h(1, far) ? 1 : 2;
}
const at = new THREE.Vector3();
let casterMat = null;

// One player. `object` stands in model space (+Y up) at the asset's scale.
// o: everything createSculptedMaterial takes, plus { clips, lod, scale, splay, shadows, shadowLayer }.
export function createSculptedPlayer(asset, o = {}) {
  const object = new THREE.Group();
  object.name = asset.name;
  object.scale.setScalar(o.scale ?? asset.scale);
  const bones = asset.bones.map((b) => { const x = new THREE.Bone(); x.name = b.name; return x; });
  asset.bones.forEach((b, i) => (b.parent < 0 ? object : bones[b.parent]).add(bones[i]));
  samplePose(asset, bones, null);
  const skeleton = new THREE.Skeleton(bones, asset.inverse);
  const skinFor = (g, m) => { const s = new THREE.SkinnedMesh(g, m); s.bind(skeleton, new THREE.Matrix4()); s.boundingSphere = asset.bound.clone(); object.add(s); return s; };
  const look = createSculptedMaterial(asset, o);
  const mesh = skinFor(asset.geometries[o.lod || 0], look.material);
  mesh.receiveShadow = true;
  let caster = null;
  if (o.shadowLayer !== undefined) { caster = skinFor(asset.geometries[2], (casterMat = casterMat || new THREE.MeshBasicMaterial())); caster.layers.set(o.shadowLayer); caster.castShadow = true; }
  else mesh.castShadow = o.shadows !== false;
  const clips = { ...asset.clips, ...(o.clips || {}) };
  let lod = o.lod || 0, now = null, prev = null, fade = 1, span = 0.2;
  const splay = o.splay ?? asset.splay;
  const find = (c) => (typeof c === "string" ? clips[c] || null : c || null);
  const player = {
    asset, object, mesh, caster, bones, skeleton, clips, material: look.material, uniforms: look.uniforms,
    get lod() { return lod; },
    get triangles() { return asset.triangles[lod]; },
    bone: (name) => bones.find((b) => b.name === name),
    setLod(l) { lod = Math.max(0, Math.min(2, l | 0)); mesh.geometry = asset.geometries[lod]; return lod; },
    // Picks the level from the player's height on a screen `height` pixels tall.
    updateLod(camera, height, thresholds) {
      object.getWorldPosition(at);
      const px = camera.isOrthographicCamera ? (2 * height * camera.zoom) / (camera.top - camera.bottom) : (2 * height) / (2 * Math.tan((camera.fov * Math.PI) / 360) * Math.max(0.1, at.distanceTo(camera.position)));
      return player.setLod(pickLod(px * object.scale.y, thresholds, lod));
    },
    setKit: (kit) => look.setColors({ kit }),
    setSkin: (skin, more = {}) => look.setColors({ skin, ...more }),
    setColors: look.setColors, setLook: look.setLook, setDebug: look.setDebug, setNumber: look.setNumber,
    // Holds one moment of a clip; null returns to the rest pose.
    pose(clip, time = 0, opts) { now = prev = null; samplePose(asset, bones, find(clip), time, { splay, ...opts }); },
    play(clip, { fade: f = 0.2, time = 0, rate = 1 } = {}) {
      const c = find(clip);
      if (!c || (now && now.c === c)) return !!c;
      prev = f > 0 ? now : null; fade = prev ? 0 : 1; span = f; now = { c, t: time, rate };
      return true;
    },
    update(dt) {
      if (!now) return;
      now.t += dt * now.rate;
      if (prev && fade < 1) { prev.t += dt * prev.rate; fade = Math.min(1, fade + dt / span); samplePose(asset, bones, prev.c, prev.t, { splay }); samplePose(asset, bones, now.c, now.t, { splay, weight: fade * fade * (3 - 2 * fade) }); }
      else { prev = null; samplePose(asset, bones, now.c, now.t, { splay }); }
    },
    dispose() { object.removeFromParent(); look.dispose(); skeleton.dispose(); },
  };
  return player;
}

// ---------------------------------------------------------------- standalone light

// A plain outdoor rig for pages without the prototype's world: one warm
// sun with shadows and a sky-over-turf environment. `up` is "y" or "z".
export function createStudio(renderer, scene, { up = "y", reach = 4, ground = true } = {}) {
  const g = new THREE.Group();
  if (up === "z") g.rotation.x = Math.PI / 2;
  const W = 128, H = 64, px = new Float32Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const e = (y + 0.5) / H * 2 - 1; // -1 down .. 1 up
    const a = ((x + 0.5) / W) * Math.PI * 2;
    const c = e < 0 ? [0.1, 0.13, 0.06] : [0.95, 0.95, 0.95].map((v, i) => v + ([0.32, 0.5, 0.9][i] - v) * Math.sqrt(e));
    const band = e > 0 && e < 0.22 ? 0.55 + 0.25 * Math.sin(a * 9) * Math.sin(a * 23 + e * 40) : 1; // stands, so gloss has something to mirror
    px.set([c[0] * band, c[1] * band, c[2] * band, 1], (y * W + x) * 4);
  }
  const eq = new THREE.DataTexture(px, W, H, THREE.RGBAFormat, THREE.FloatType);
  eq.mapping = THREE.EquirectangularReflectionMapping; eq.magFilter = eq.minFilter = THREE.LinearFilter; eq.needsUpdate = true;
  const pm = new THREE.PMREMGenerator(renderer), env = pm.fromEquirectangular(eq);
  pm.dispose(); eq.dispose();
  scene.environment = env.texture; scene.environmentIntensity = 1.1;
  if (up === "z") scene.environmentRotation.x = Math.PI / 2;
  if (!scene.background) scene.background = new THREE.Color().setRGB(0.36, 0.42, 0.5);
  const sun = new THREE.DirectionalLight(new THREE.Color().setRGB(1, 0.86, 0.7), 3.4);
  sun.position.set(-3, 6, 5); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 0.5, far: 30 });
  sun.shadow.bias = -0.0003; sun.shadow.normalBias = 0.012; sun.shadow.radius = 3;
  g.add(sun, sun.target);
  if (ground) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.MeshStandardMaterial({ color: "#3b5a2c", roughness: 1 }));
    m.rotation.x = -Math.PI / 2; m.receiveShadow = true; g.add(m);
  }
  scene.add(g);
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
  return { group: g, sun, env: env.texture, dispose() { g.removeFromParent(); env.dispose(); sun.dispose(); } };
}
