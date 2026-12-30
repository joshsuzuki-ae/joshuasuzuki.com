// Letting go of geometry arrays once the GPU holds them.

const watched = new WeakMap(); // buffer -> { up, open }
const nothing = () => {};

// The buffers behind a geometry: its index and every attribute.
export function buffersOf(g) {
  const out = new Set();
  const add = (a) => { if (a && !a.isGLBufferAttribute) out.add(a.isInterleavedBufferAttribute ? a.data : a); };
  if (g) { add(g.index); for (const k in g.attributes) add(g.attributes[k]); }
  return out;
}

const empty = (b) => { b.array = new b.array.constructor(0); b.onUpload(nothing); };

// Drops `b`'s array once it is on the GPU. With `held`, not before
// open(b) is called, for arrays something still reads while a world is
// built. An empty array of the same kind stays for three.js.
export function freeOnUpload(b, held = false) {
  if (!b || !b.array || !b.array.length || watched.has(b)) return;
  const w = { up: false, open: !held };
  watched.set(b, w);
  b.onUpload(function () {
    w.up = true;
    if (w.open) empty(this);
  });
}

export function open(b) {
  const w = watched.get(b);
  if (!w) return;
  w.open = true;
  if (w.up) empty(b);
}

// Frees every buffer of `g` but those in `keep`. Bounds are taken first,
// since three.js would otherwise look for them in the emptied arrays.
export function freeStatic(g, { held = false, keep = null } = {}) {
  if (!g || !g.isBufferGeometry) return;
  const pos = g.attributes.position;
  if (pos && (pos.array || pos.data.array).length) {
    if (!g.boundingBox) g.computeBoundingBox();
    if (!g.boundingSphere) g.computeBoundingSphere();
  }
  for (const b of buffersOf(g)) if (!keep || !keep.has(b)) freeOnUpload(b, held);
}

// A copy that holds on to no larger buffer.
export const own = (a) => (a && a.byteLength < a.buffer.byteLength ? a.slice() : a);
