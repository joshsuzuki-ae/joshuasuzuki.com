import * as THREE from "./vendor/three.module.min.js";

// Fewer uploads a frame from the standard scene (scene.js) to the graphics
// card, with the same picture. An upload costs the driver something
// however small it is, so what changes every frame goes up together and
// what has not changed stays where it is.

const bits = (a) => new Int32Array(a.buffer, a.byteOffset, a.length);

// Whether the first `n` values of `now` differ from `was`, bit for bit. If
// they do, `was` takes them.
export function carry(now, was, n) {
  let i = 0;
  while (i < n && now[i] === was[i]) i++;
  if (i >= n) return false;
  for (; i < n; i++) was[i] = now[i];
  return true;
}

// Asks for the first `n` values, keeping any asked for and not yet sent.
function widen(attr, n) {
  const r = attr.updateRanges[0];
  if (r) r.count = Math.max(r.count, n);
  else attr.addUpdateRange(0, n);
}

// Sends an attribute only when its first `n` values have changed.
export function whenChanged(attr, whole = false) {
  const a = attr.array;
  const now = a.BYTES_PER_ELEMENT === 4 ? bits(a) : a;
  const was = now.slice();
  return (n) => {
    if (!carry(now, was, n)) return false;
    if (!whole) widen(attr, n);
    attr.needsUpdate = true;
    return true;
  };
}

// --- Instances ---------------------------------------------------------

// One run of a shared buffer, read by one mesh. `array` is that run alone,
// so whoever writes the mesh's matrices writes as before.
class Run extends THREE.InterleavedBufferAttribute {
  constructor(data, itemSize, offset, count) {
    super(data, itemSize, offset);
    this.run = data.array.subarray(offset, offset + count * itemSize);
    this.runs = count;
  }
  get array() {
    return this.run;
  }
  get count() {
    return this.runs;
  }
  dispose() {}
}

// The matrices of several instanced meshes in one buffer, sent in one
// upload. Meshes in `twins` hold the same matrices as the first of them.
// Colors go up only when they change.
// Returns send(), to call once a frame's instances are written.
export function shareInstances(meshes, twins = []) {
  let total = 0;
  const at = new Map();
  for (const m of meshes) {
    if (twins.indexOf(m) > 0) continue;
    at.set(m, total);
    total += m.instanceMatrix.count;
  }
  const data = new THREE.InstancedInterleavedBuffer(new Float32Array(total * 16), 16, 1);
  data.setUsage(THREE.DynamicDrawUsage);
  const colors = [];
  for (const m of meshes) {
    const from = at.get(twins.indexOf(m) > 0 ? twins[0] : m) * 16;
    const old = m.instanceMatrix;
    data.array.set(old.array, from);
    m.instanceMatrix = new Run(data, 16, from, old.count);
    if (m.instanceColor) colors.push([m, whenChanged(m.instanceColor)]);
  }
  data.needsUpdate = true;
  return () => {
    for (let i = 0; i < colors.length; i++) {
      const m = colors[i][0];
      if (m.count > 0) colors[i][1](m.count * 3);
    }
  };
}

// --- Bones -------------------------------------------------------------

const CHUNK = "#include <skinning_pars_vertex>";
const CORNER = 3; // [0][3] of a matrix, zero in any affine one

// three.js's skinning, reading from the bone that `bindMatrixInverse`
// names in its spare corner.
export const OFFSET_SKINNING = THREE.ShaderChunk.skinning_pars_vertex
  .replace("mat4 getBoneMatrix", "mat4 qbUnbind() {\n\t\tmat4 m = bindMatrixInverse;\n\t\tm[ 0 ][ 3 ] = 0.0;\n\t\treturn m;\n\t}\n\tmat4 getBoneMatrix")
  .replace("int j = int( i ) * 4;", "int j = ( int( i ) + int( bindMatrixInverse[ 0 ][ 3 ] ) ) * 4;") + "\n#ifdef USE_SKINNING\n\t#define bindMatrixInverse qbUnbind()\n#endif\n";

// Lets a whole body read its bones from the sheet everyone shares. Returns
// null if the material can't take it.
export function shareBones(material, sheet) {
  if (!material || !material.isMeshStandardMaterial) return null;
  const before = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  material.onBeforeCompile = function (shader, renderer) {
    before.call(this, shader, renderer);
    shader.vertexShader = shader.vertexShader.replace(CHUNK, () => OFFSET_SKINNING);
  };
  material.customProgramCacheKey = () => `${key}|qb-bones`;
  material.needsUpdate = true;
  const identity = new THREE.Matrix4();
  const read = (mesh, first) => {
    mesh.firstBone = first;
    mesh.bindMatrixInverse.elements[CORNER] = first;
  };
  return {
    bind(mesh, first) {
      mesh.bind(sheet, identity);
      mesh.updateMatrixWorld = keepFirst;
      read(mesh, first);
    },
    read,
  };
}

// three.js works bindMatrixInverse out again whenever it places a mesh.
function keepFirst(force) {
  THREE.SkinnedMesh.prototype.updateMatrixWorld.call(this, force);
  this.bindMatrixInverse.elements[CORNER] = this.firstBone;
}

// --- Turf art ----------------------------------------------------------

// The three attributes of the turf art in one buffer, and its index sent
// only when it changes. Returns send(vertices, indices).
export function packArt(geo) {
  const { position, color, soft } = geo.attributes;
  const n = position.count;
  const data = new THREE.InterleavedBuffer(new Float32Array(n * 9), 9);
  data.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute("position", new THREE.InterleavedBufferAttribute(data, 3, 0));
  geo.setAttribute("color", new THREE.InterleavedBufferAttribute(data, 4, 3));
  geo.setAttribute("soft", new THREE.InterleavedBufferAttribute(data, 2, 7));
  const out = data.array;
  const p = position.array;
  const c = color.array;
  const s = soft.array;
  const index = whenChanged(geo.index, true);
  return (nv, ni) => {
    for (let v = 0, o = 0; v < nv; v++, o += 9) {
      out[o] = p[v * 3];
      out[o + 1] = p[v * 3 + 1];
      out[o + 2] = p[v * 3 + 2];
      out[o + 3] = c[v * 4];
      out[o + 4] = c[v * 4 + 1];
      out[o + 5] = c[v * 4 + 2];
      out[o + 6] = c[v * 4 + 3];
      out[o + 7] = s[v * 2];
      out[o + 8] = s[v * 2 + 1];
    }
    widen(data, nv * 9);
    data.needsUpdate = true;
    index(ni);
  };
}

// --- Warm-up draws -----------------------------------------------------

// first-draw.js draws what a play may bring in on every frame until it
// does. Ghosts come only with QB1's vision cone, and the game that passes
// a weight has none, so there they would be drawn for nothing for good.
export const warmedUp = (ghosts, ball) => [ball];

export const FEWER = Object.freeze({ instances: shareInstances, bones: shareBones, art: packArt, warmup: warmedUp });
