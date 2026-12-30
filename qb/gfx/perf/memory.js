// What the world keeps in memory, and what it lets go of.
//
// A texture or geometry marked `userData.freeAfterUpload = true` gives up
// its copy in main memory once the GPU has it. Loaded data may carry
// `onWorldGone()`, called when the last world on the page is disposed.
import { walkData } from "../render/follow.js";
import { THREE } from "../render/shared.js";
import { progressed } from "../render/progress.js";

export const marked = (x) => !!(x && x.userData && x.userData.freeAfterUpload);
const freed = new WeakSet(); // texture sources and buffers already let go

// ---------------------------------------------------------------- textures

const uploadable = (t) => t && t.isTexture && !t.isRenderTargetTexture && !t.isDepthTexture && !t.isFramebufferTexture && !t.isExternalTexture && !t.isVideoTexture && t.version > 0 && !!t.image && t.image.complete !== false;

const sizeOf = (img) => ({ width: img.naturalWidth || img.videoWidth || img.width || 0, height: img.naturalHeight || img.videoHeight || img.height || 0, depth: img.depth || 1 });
function letGo(img) {
  // (A canvas may back another texture; dropping it is left to the collector.)
  if (typeof ImageBitmap === "function" && img instanceof ImageBitmap) img.close();
}
const husk = (img) => {
  const out = sizeOf(img);
  if ("data" in img) out.data = null;
  letGo(img);
  return out;
};

// Drops a texture's pixels. Its image keeps width, height and depth.
export function freeTexture(t) {
  const src = t.source;
  if (!src || freed.has(src) || !src.data) return false;
  freed.add(src);
  src.dataReady = false;
  if (t.isCompressedTexture) {
    t.mipmaps = t.mipmaps.map((m) => ({ ...m, data: null }));
    if (!Array.isArray(src.data)) src.data = { ...src.data, data: null };
    return true;
  }
  if (t.mipmaps && t.mipmaps.length) t.mipmaps = t.mipmaps.map(husk);
  src.data = Array.isArray(src.data) ? src.data.map(husk) : husk(src.data);
  return true;
}
export const isFreed = (t) => !!t && freed.has(t.source);

// Every texture a material draws with.
export function materialTextures(m, renderer, out = new Set()) {
  const add = (v) => {
    if (!v || typeof v !== "object") return;
    if (v.isTexture) out.add(v);
    else if (Array.isArray(v)) for (const x of v) if (x && x.isTexture) out.add(x);
  };
  for (const k in m) add(m[k]);
  const props = renderer && renderer.properties.has(m) ? renderer.properties.get(m) : null;
  uniformTextures(m.uniforms, out);
  if (m.userData) for (const k in m.userData) {
    const v = m.userData[k];
    if (v && typeof v === "object" && !v.isObject3D && !v.isMaterial) {
      if (v.isTexture) { if (marked(v)) out.add(v); } else uniformTextures(v, out, true);
    }
  }
  if (props) uniformTextures(props.uniforms, out, false, true);
  return out;
}
// three.js's own lists of lights and shadows. Looking into them from here
// once makes its matrix arithmetic slower for every frame after.
const BUILT_IN = new Set(Object.values(THREE.UniformsLib).flatMap((g) => Object.keys(g)));

export function uniformTextures(u, out = new Set(), onlyMarked = false, compiled = false) {
  if (!u) return out;
  const add = (t) => { if (t && t.isTexture && (!onlyMarked || marked(t))) out.add(t); };
  for (const k in u) {
    const v = u[k] && u[k].value;
    if (!v || typeof v !== "object") continue;
    if (v.isTexture) add(v);
    else if (Array.isArray(v) && v.length && !(compiled && BUILT_IN.has(k)) && v[0] && v[0].isTexture) for (const x of v) add(x);
  }
  return out;
}

// ---------------------------------------------------------------- geometry

const buffersOf = (g) => {
  const out = new Set();
  const add = (a) => { if (a && !a.isGLBufferAttribute) out.add(a.isInterleavedBufferAttribute ? a.data : a); };
  add(g.index);
  for (const k in g.attributes) add(g.attributes[k]);
  return out;
};

// Arranges for a geometry's arrays to go once each is on the GPU. An
// empty array of the same kind stays, since three.js asks for its type.
export function freeGeometryLater(g, mesh = null) {
  if (!g || !g.isBufferGeometry) return;
  const bufs = [...buffersOf(g)].filter((b) => b.array && !freed.has(b));
  const pos = g.attributes.position;
  if (pos && (pos.array || pos.data.array).length) {
    if (!g.boundingBox) g.computeBoundingBox();
    if (!g.boundingSphere) g.computeBoundingSphere();
    if (mesh && (mesh.isInstancedMesh || mesh.isSkinnedMesh) && !mesh.boundingSphere) mesh.computeBoundingSphere();
  }
  for (const b of bufs) {
    freed.add(b);
    const before = b.onUploadCallback;
    b.onUpload(function () {
      before.call(this);
      this.array = new this.array.constructor(0);
      this.onUpload(before);
    });
  }
}

// ---------------------------------------------------------------- uploads

// Textures sharing pixels, in groups that go up together before those
// pixels go.
function* groups(renderer, textures, others) {
  const want = new Set(textures), shared = new Set();
  for (const t of want) if (marked(t)) shared.add(t.source);
  if (shared.size) for (const t of others) if (t && shared.has(t.source)) want.add(t);
  const list = [...want].filter(uploadable), bySource = new Map();
  for (const t of list) {
    if (!bySource.has(t.source)) bySource.set(t.source, []);
    bySource.get(t.source).push(t);
  }
  let n = 0;
  for (const group of bySource.values()) {
    for (const t of group) renderer.initTexture(t);
    if (group.some(marked) && !renderer.getContext().isContextLost()) freeTexture(group[0]);
    n += group.length;
    yield n / list.length;
  }
  return list.length;
}

// Uploads textures a few at a time and frees the marked ones.
// `rest()` may throw to stop. Of `others`, those that share pixels with a
// marked texture go up too.
export async function uploadAll(renderer, textures, rest, told = () => {}, others = []) {
  const it = groups(renderer, textures, others);
  for (let r = it.next(); ; r = it.next()) {
    if (r.done) return r.value;
    told(r.value);
    progressed();
    await rest();
  }
}

// ---------------------------------------------------------------- shared

// What loaded data holds that outlives one build.
export function sharedIn(...roots) {
  const textures = new Set(), geometry = new Set(), gone = [];
  walkData(roots, (d) => {
    if (d.isTexture) { textures.add(d); return false; }
    if (d.isBufferGeometry) { geometry.add(d); return false; }
    if (d.isBufferAttribute || d.isInterleavedBuffer) return false;
    if (typeof d.onWorldGone === "function" && Object.hasOwn(d, "onWorldGone")) gone.push(d);
  });
  return { textures, geometry, gone };
}

// The parts of what loadPlayers() returns that may hold textures: the
// models and whatever else rides along, without the tables of motion.
const MOTION = new Set(["model", "clips", "anim", "lib", "builds", "opts", "pairs"]);
export function modelsOf(got) {
  if (!got || !got.anim) return got;
  const out = [got.anim.data];
  for (const o of [got, got.anim]) for (const k in o) if (!MOTION.has(k) && o[k] !== got.anim.data) out.push(o[k]);
  return out;
}

// Worlds alive on this page, and what to call once none is.
const worlds = new Set(), owed = new Map(), kept = new Set();
export function enterWorld() {
  const me = {};
  worlds.add(me);
  return {
    // Remembers the onWorldGone() calls inside `data` and the textures
    // in it. Returns what sharedIn() found.
    // `inside` is the part of `data` to search, when not all of it.
    // `passing`: `data` serves one build, which disposes of it itself.
    note(data, inside = data, passing = false) {
      const found = sharedIn(inside);
      if (inside !== data && data && typeof data.onWorldGone === "function") found.gone.push(data);
      for (const d of found.gone) owed.set(d, d.onWorldGone);
      if (!passing) for (const t of found.textures) kept.add(t);
      if (!worlds.size) settle();
      return found;
    },
    leave() {
      if (!worlds.delete(me)) return;
      if (!worlds.size) settle();
    },
  };
}
function settle() {
  // A texture on the GPU holds on to the renderer that put it there.
  for (const t of kept) t.dispose();
  kept.clear();
  const all = [...owed];
  owed.clear();
  for (const [d, fn] of all) {
    try { fn.call(d); } catch (e) { console.warn("[gfx] onWorldGone failed:", e); }
  }
}

// ---------------------------------------------------------------- programs

// Keeps compiled programs alive from one build to the next. three.js
// drops a program with the last material that uses it, so one material
// per program stays behind, emptied of all that tied it to its build.
export function createProgramKeeper(renderer) {
  const props = renderer.properties;
  let held = [];
  const letGo = (list) => { for (const m of list) { delete m.dispose; m.dispose(); } };
  const empty = (m) => {
    const p = props.get(m);
    for (const k of ["uniforms", "uniformsList", "environment", "envMap", "fog", "lightProbeGridArray"]) if (k in p) p[k] = null;
    for (const k of ["onBeforeCompile", "customProgramCacheKey", "onBeforeRender"]) if (Object.hasOwn(m, k)) delete m[k];
    for (const k of Object.keys(m)) if (m[k] && m[k].isTexture) m[k] = null;
    m.userData = {};
    if (m.uniforms) m.uniforms = {};
  };
  return {
    get size() { return held.length; },
    // Call before a build is freed, and call what it returns afterwards.
    // Only programs of materials that the build disposes are kept.
    hold(materials) {
      const before = held, kept = [], seen = new Set(), undo = [];
      held = kept;
      for (const m of new Set(materials)) {
        if (!m || !props.has(m)) continue;
        const programs = props.get(m).programs;
        if (!programs || !programs.size) continue;
        const own = Object.hasOwn(m, "dispose") ? m.dispose : null, free = m.dispose;
        const back = () => { if (own) m.dispose = own; else delete m.dispose; };
        undo.push(back);
        m.dispose = function () {
          back();
          const fresh = [...programs.values()].filter((g) => !seen.has(g));
          const listeners = (m._listeners && m._listeners.dispose) || [];
          // Anyone else listening must hear of it now.
          if (!fresh.length || listeners.length !== 1) return free.call(m);
          for (const g of fresh) seen.add(g);
          kept.push(m);
          m.dispose = () => {};
        };
      }
      return () => {
        for (const back of undo) back();
        for (const m of kept) { m.dispose = () => {}; empty(m); }
        letGo(before);
      };
    },
    clear() { letGo(held); held = []; },
  };
}

// ---------------------------------------------------------------- a build

const materialsOf = (o) => (Array.isArray(o.material) ? o.material : o.material ? [o.material] : []);

// Every material under `root`, with those kept for shadows.
export function materialsIn(root, out = new Set()) {
  root.traverse((o) => {
    for (const m of materialsOf(o)) out.add(m);
    if (o.customDepthMaterial) out.add(o.customDepthMaterial);
    if (o.customDistanceMaterial) out.add(o.customDistanceMaterial);
  });
  return out;
}

// Arranges the release of marked geometry under `root`. Call before any
// of it is drawn.
export function freeMarkedGeometry(root, shared = []) {
  root.traverse((o) => { if (marked(o.geometry)) freeGeometryLater(o.geometry, o); });
  for (const g of shared) if (marked(g)) freeGeometryLater(g);
}

// The textures a build should have on the GPU before its first frame:
// what its materials draw with, and every marked one it may come to use.
//   uniforms   sets of uniforms the parts expose
//   shared     textures in loaded data
//   ahead      more textures that will be wanted shortly
export function texturesFor(renderer, materials, uniforms = [], shared = [], ahead = []) {
  const out = new Set();
  for (const m of materials) materialTextures(m, renderer, out);
  for (const u of uniforms) uniformTextures(u, out);
  for (const t of shared) if (marked(t)) out.add(t);
  for (const t of ahead) out.add(t);
  return out;
}

// Frees, at once, marked textures that went up some other way, as in a frame.
export function freeLate(renderer, materials, others = []) {
  const late = new Set();
  for (const m of materials) for (const t of materialTextures(m, renderer)) if (marked(t) && !isFreed(t)) late.add(t);
  if (!late.size) return 0;
  const it = groups(renderer, late, others);
  for (let r = it.next(); ; r = it.next()) if (r.done) return r.value;
}
