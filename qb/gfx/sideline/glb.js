// A small reader for the glTF binaries shipped here: plain and strided
// accessors, float or quantized (KHR_mesh_quantization).
const TYPES = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const SIZES = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

// A buffer view may be stored filtered so that gzip packs it tighter:
// `extras.filter` = [bytes per value, values per element, mode]. Each byte
// of each component lies in a plane of its own. Mode 1 stores differences
// from the element before, mode 2 the same folded around zero.
function unfilter(buf, at, len, [B, n, mode]) {
  const src = new Uint8Array(buf, at, len), count = Math.floor(len / (B * n));
  const out = B === 1 ? new Uint8Array(count * n) : new Uint16Array(count * n);
  const mask = B === 1 ? 0xff : 0xffff;
  for (let c = 0; c < n; c++) {
    const lo = c * B * count, hi = lo + count;
    let v = 0;
    for (let i = 0, o = c; i < count; i++, o += n) {
      let d = B === 1 ? src[lo + i] : src[lo + i] | (src[hi + i] << 8);
      if (mode === 0) v = d;
      else {
        if (mode === 2) d = (d >>> 1) ^ -(d & 1);
        v = (v + d) & mask;
      }
      out[o] = v;
    }
  }
  new Uint8Array(buf, at, out.byteLength).set(new Uint8Array(out.buffer));
}

export function parseGlb(buf) {
  const dv = new DataView(buf);
  if (dv.getUint32(0, true) !== 0x46546c67) throw new Error("not a glb file");
  const len = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, len)));
  const bin = 28 + len;
  for (const bv of json.bufferViews || []) if (bv.extras && bv.extras.filter) unfilter(buf, bin + (bv.byteOffset || 0), bv.byteLength, bv.extras.filter);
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
