import * as THREE from "./vendor/three.module.min.js";

// Geometry that lives on the graphics card alone. Each attribute is a
// buffer of our own; whoever fills it writes one player's run of corners
// into a scratch array shared by every buffer of that kind, and send()
// hands the run over. Nothing of it is kept on the page afterwards. (If the
// browser takes the graphics away the whole scene is made again.)

const GL = { FLOAT: 5126, BYTE: 5120, UNSIGNED_BYTE: 5121, SHORT: 5122, UNSIGNED_SHORT: 5123, COPY_WRITE_BUFFER: 36662, STATIC_DRAW: 35044, DYNAMIC_DRAW: 35048 };
const typeOf = (a) => (a instanceof Float32Array ? GL.FLOAT : a instanceof Int8Array ? GL.BYTE : a instanceof Uint8Array ? GL.UNSIGNED_BYTE : a instanceof Int16Array ? GL.SHORT : a instanceof Uint16Array ? GL.UNSIGNED_SHORT : 0);

// Colors between 0 and 1 in sixteen bits a channel.
export function pack16(src, out = new Uint16Array(src.length)) {
  for (let i = 0; i < src.length; i++) {
    const v = src[i];
    out[i] = v <= 0 ? 0 : v >= 1 ? 65535 : (v * 65535 + 0.5) | 0;
  }
  return out;
}

class Held extends THREE.GLBufferAttribute {
  constructor(buffer, Type, itemSize, count, normalized, array, packed) {
    super(buffer, typeOf(new Type(0)), itemSize, Type.BYTES_PER_ELEMENT, count, normalized);
    this.array = array;
    this.packed = packed;
  }
}

export function createHeld(gl) {
  const scratch = new Map();
  const live = new Set();
  let bytes = 0;
  const make = (data) => {
    const b = gl.createBuffer();
    // (A binding of its own, so three.js finds its bindings as it left them.)
    gl.bindBuffer(GL.COPY_WRITE_BUFFER, b);
    gl.bufferData(GL.COPY_WRITE_BUFFER, data, typeof data === "number" ? GL.DYNAMIC_DRAW : GL.STATIC_DRAW);
    gl.bindBuffer(GL.COPY_WRITE_BUFFER, null);
    const n = typeof data === "number" ? data : data.byteLength;
    bytes += n;
    live.add(b);
    return b;
  };
  const shared = (key, Type, n) => {
    const k = `${key}:${Type.name}:${n}`;
    let a = scratch.get(k);
    if (!a) scratch.set(k, (a = new Type(n)));
    return a;
  };
  return {
    // An attribute written once, from a BufferAttribute.
    fixed(attr) {
      const a = attr.array;
      const h = new Held(make(a), a.constructor, attr.itemSize, attr.count, attr.normalized, null, null);
      h.bytes = a.byteLength;
      return h;
    },
    // `runs` runs of `verts` corners, each written whole at the start of
    // `.array` and then sent. `name` tells apart the scratch arrays in use
    // at one time. pack: colors kept in sixteen bits.
    runs(name, Type, itemSize, verts, runs, { normalized = false, pack = false } = {}) {
      const n = verts * itemSize;
      const Store = pack ? Uint16Array : Type;
      const size = n * runs * Store.BYTES_PER_ELEMENT;
      const h = new Held(make(size), Store, itemSize, verts * runs, pack || normalized, shared(name, Type, n), pack ? shared("packed", Uint16Array, n) : null);
      h.bytes = size;
      return h;
    },
    send(h, run = 0) {
      const data = h.packed ? pack16(h.array, h.packed) : h.array;
      gl.bindBuffer(GL.COPY_WRITE_BUFFER, h.buffer);
      gl.bufferSubData(GL.COPY_WRITE_BUFFER, run * data.byteLength, data);
      gl.bindBuffer(GL.COPY_WRITE_BUFFER, null);
    },
    drop(h) {
      if (!h || !live.delete(h.buffer)) return;
      gl.deleteBuffer(h.buffer);
      bytes -= h.bytes;
    },
    get bytes() {
      return bytes;
    },
    dispose() {
      for (const b of live) gl.deleteBuffer(b);
      live.clear();
      scratch.clear();
      bytes = 0;
    },
  };
}

// Lets go of an attribute's array once three.js has uploaded it.
function letGo() {
  this.array = new this.array.constructor(0);
}
export function freeOnUpload(a) {
  if (a && a.isBufferAttribute && a.array && a.array.length) a.onUpload(letGo);
  return a;
}

// The same for all of a geometry that never changes. Its bounds are
// measured first, while there is something to measure.
export function freeGeometry(g) {
  if (!g || !g.attributes.position || !g.attributes.position.array.length) return g;
  if (!g.boundingSphere) g.computeBoundingSphere();
  if (!g.boundingBox) g.computeBoundingBox();
  for (const k in g.attributes) freeOnUpload(g.attributes[k]);
  freeOnUpload(g.index);
  return g;
}

// Gives back the geometry under `group`, which is never drawn again. Its
// materials may be shared and are left alone.
export function dropGeometry(group) {
  group.traverse((o) => {
    if (!o.geometry) return;
    const g = o.geometry;
    g.dispose();
    for (const k in g.attributes) g.deleteAttribute(k);
    g.setIndex(null);
    if (o.isInstancedMesh) {
      o.dispose();
      o.instanceMatrix.array = new Float32Array(0);
      if (o.instanceColor) o.instanceColor.array = new Float32Array(0);
    }
  });
  group.clear();
}
