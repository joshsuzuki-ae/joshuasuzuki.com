// A small reader for the glTF binaries shipped here: plain and strided
// accessors, float or quantized (KHR_mesh_quantization).
const TYPES = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const SIZES = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

export function parseGlb(buf) {
  const dv = new DataView(buf);
  if (dv.getUint32(0, true) !== 0x46546c67) throw new Error("not a glb file");
  const len = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, len)));
  const bin = 28 + len;
  // { a, size, stride } in elements; values stay in their stored type.
  const read = (i) => {
    const acc = json.accessors[i], bv = json.bufferViews[acc.bufferView], T = TYPES[acc.componentType], size = SIZES[acc.type];
    const stride = (bv.byteStride || size * T.BYTES_PER_ELEMENT) / T.BYTES_PER_ELEMENT;
    const at = bin + (bv.byteOffset || 0) + (acc.byteOffset || 0);
    return { a: new T(buf, at, (acc.count - 1) * stride + size), size, stride, count: acc.count };
  };
  const prim = (p) => ({ count: json.accessors[p.attributes.POSITION].count, attr: Object.fromEntries(Object.entries(p.attributes).map(([k, i]) => [k, read(i)])), index: read(p.indices).a });
  return { json, read, prim: (m) => prim(json.meshes[m].primitives[0]) };
}
