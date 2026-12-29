// Reader for the stadium's binary glTF (+Y up, KHR_mesh_quantization).
// Returns geometry in world axes (z up) with node transforms applied.
import { THREE } from "../../render/shared.js";

const TYPES = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const SIZES = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const NAMES = { POSITION: "position", NORMAL: "normal", TEXCOORD_0: "aUv", _SURF: "aSurf", _LIGHT: "aLight", _EX: "aEx" };

export async function readStadiumGlb(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  let buf = await res.arrayBuffer();
  const head = new Uint8Array(buf, 0, 2);
  // Stored gzipped; some servers inflate it on the way.
  if (head[0] === 0x1f && head[1] === 0x8b) buf = await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
  return parseStadiumGlb(buf);
}

export function parseStadiumGlb(buf) {
  const dv = new DataView(buf), jl = dv.getUint32(12, true);
  const j = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, jl)));
  const base = 28 + jl;
  const get = (i) => {
    const a = j.accessors[i], v = j.bufferViews[a.bufferView], T = TYPES[a.componentType], n = SIZES[a.type];
    const stride = v.byteStride ? v.byteStride / T.BYTES_PER_ELEMENT : n;
    let data = new T(buf, base + (v.byteOffset || 0) + (a.byteOffset || 0), stride * (a.count - 1) + n);
    if (stride !== n) { const o = new T(a.count * n); for (let k = 0; k < a.count; k++) for (let c = 0; c < n; c++) o[k * n + c] = data[k * stride + c]; data = o; }
    return { data, n, norm: !!a.normalized };
  };
  const meshes = [];
  for (const node of j.nodes) {
    if (node.mesh === undefined) continue;
    const t = node.translation || [0, 0, 0], s = (node.scale || [1])[0];
    for (const p of j.meshes[node.mesh].primitives) {
      const g = new THREE.BufferGeometry();
      for (const key in p.attributes) {
        const name = key === "TEXCOORD_0" && p.attributes._SURF !== undefined ? "aLm" : NAMES[key];
        if (!name) continue;
        let { data, n, norm } = get(p.attributes[key]);
        if (key === "POSITION" || key === "NORMAL") {
          const o = new Float32Array(data.length), pos = key === "POSITION", k = (pos ? s : 1) * (norm ? (data instanceof Int8Array ? 1 / 127 : 1 / 32767) : 1);
          for (let i = 0; i < data.length; i += 3) {
            o[i] = data[i] * k + (pos ? t[0] : 0);
            o[i + 1] = -(data[i + 2] * k + (pos ? t[2] : 0));
            o[i + 2] = data[i + 1] * k + (pos ? t[1] : 0);
          }
          data = o; norm = false;
        }
        g.setAttribute(name, new THREE.BufferAttribute(data, n, norm));
      }
      g.setIndex(new THREE.BufferAttribute(get(p.indices).data, 1));
      g.computeBoundingSphere();
      meshes.push({ name: node.name, material: j.materials[p.material].name, geometry: g, extras: node.extras || {} });
    }
  }
  return { meshes, meta: j.scenes[0].extras, images: (j.images || []).map((i) => i.uri), get: (i) => get(i).data };
}
