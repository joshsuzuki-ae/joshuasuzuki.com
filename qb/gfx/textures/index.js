// Holds the large textures of a world block-compressed on the GPU, in a
// quarter of the memory (half for maps of two channels).
//
// The blocks are made here, on the GPU, from the images the world has
// always loaded. Made ahead of time they would be several times the size
// of those images, once for each family of GPUs. Where the GPU offers no
// fitting format, or anything goes wrong, a texture stays as it was.
//
// Unasked, this runs only on Apple GPUs (guard.js). `?textures=off` turns
// it off; `?textures=on`, `=astc` or `=bc7` turns it on in any world and
// on any GPU, the last two trying that family first.
import { THREE } from "../render/shared.js";
import { progressed } from "../render/progress.js";
import { freeTexture, isFreed, marked, materialTextures } from "../perf/memory.js";
import { KINDS, markOf } from "./marks.js";
import { isSoftwareRenderer } from "../../js/gameday/policy.js";
import { createEncoder } from "./gpu.js";
import { trusted, deviceMemory, watchHidden } from "./guard.js";

export const FORMATS = {
  bc7: { ext: "EXT_texture_compression_bptc", three: THREE.RGBA_BPTC_Format, gl: 0x8e8c, ch: [3, 4] },
  astc: { ext: "WEBGL_compressed_texture_astc", three: THREE.RGBA_ASTC_4x4_Format, gl: 0x93b0, ch: [3, 4] },
  bc5: { ext: "EXT_texture_compression_rgtc", three: THREE.RED_GREEN_RGTC2_Format, gl: 0x8dbd, ch: [2] },
  eac: { ext: "WEBGL_compressed_texture_etc", three: THREE.RG11_EAC_Format, gl: 0x9272, ch: [2] },
};

const here = () => (globalThis.location ? globalThis.location.search : "");

// What is asked for: null for nothing, else the family to try first (""
// for whichever suits the GPU).
export function asked(option, search = here()) {
  const q = new URLSearchParams(search || "").get("textures");
  if (q === "off" || q === "0") return null;
  if (q === "astc" || q === "bc7") return q;
  if (q === "on" || q === "1") return "";
  return option ? "" : null;
}

// The options for createPacker() in a world on `gpu`, or null to leave
// its textures alone. What the address forces neither heeds nor adds to
// what the device remembers.
export function setupFor(option, gpu, search = here(), memory = deviceMemory()) {
  const forced = asked(false, search);
  if (forced !== null) return { gpu, first: forced, memory: null };
  if (asked(option, search) === null || !trusted(gpu)) return null;
  return { gpu, first: "", memory };
}

// The formats to try, best first, for each count of channels.
// `has(ext)` says whether the context offers an extension. S3TC alone is
// too coarse for maps of normals and masks. BC5 goes before EAC, which
// costs more to make for much the same result.
export function choose(has, { gpu = "", first = "" } = {}) {
  const order = first === "astc" ? ["astc", "bc7", "eac", "bc5"] : !first && /apple/i.test(gpu) ? ["astc", "bc7", "bc5", "eac"] : ["bc7", "astc", "bc5", "eac"];
  const got = order.filter((k) => has(FORMATS[k].ext));
  const of = (ch) => got.filter((k) => FORMATS[k].ch.includes(ch));
  return { 2: of(2), 3: of(3), 4: of(4) };
}

// ---------------------------------------------------------------- checking

// A small picture with what real maps hold: a flat run, a slope, waves
// and channels that go their own ways.
export function sample(n = 32) {
  const d = new Uint8Array(n * n * 4), h = n / 2;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const q = (x >= h ? 1 : 0) + (y >= h ? 2 : 0), u = (x % h) / h, v = (y % h) / h;
    const c = [
      [90, 140, 200, 60],
      [40 + 180 * u, 60 + 120 * u, 200 - 150 * u, 30 + 200 * u],
      [128 + 60 * Math.sin(u * 6), 128 + 50 * Math.cos(v * 5), 220 - 100 * v, u > 0.5 ? 255 : 50],
      [200 - 120 * v, 30 + 150 * u, u + v > 1 ? 230 : 20, 128 + 80 * Math.sin(v * 7)],
    ][q];
    for (let k = 0; k < 4; k++) d[(y * n + x) * 4 + k] = Math.round(c[k]);
  }
  return d;
}
export function halved(d, n) {
  const m = n >> 1, o = new Uint8Array(m * m * 4);
  for (let y = 0; y < m; y++) for (let x = 0; x < m; x++) for (let k = 0; k < 4; k++) {
    const i = (y * 2 * n + x * 2) * 4 + k;
    o[(y * m + x) * 4 + k] = Math.round((d[i] + d[i + 4] + d[i + n * 4] + d[i + n * 4 + 4]) / 4);
  }
  return o;
}
// Peak signal to noise, in dB, of each of the first `ch` channels.
export function dbOf(a, b, ch) {
  const se = [0, 0, 0, 0];
  for (let i = 0; i < a.length; i++) { const e = a[i] - b[i]; se[i & 3] += e * e; }
  return se.slice(0, ch).map((e) => 10 * Math.log10((65025 * a.length) / 4 / Math.max(e, 1e-3)));
}
const LEAST_DB = 24;

// Whether this GPU reads back what the encoder wrote, at full size and
// in the next level down.
export async function works(enc, kind, ch) {
  const n = 32, d = sample(n);
  const L = await enc.encode({ width: n, height: n, data: d, channels: 4 }, { kind, ch, good: 0 });
  const a = await enc.decode(FORMATS[kind].gl, L[0]), b = await enc.decode(FORMATS[kind].gl, L[1]);
  return !!a && !!b && Math.min(...dbOf(d, a, ch), ...dbOf(halved(d, n), b, ch)) > LEAST_DB;
}

// ---------------------------------------------------------------- converting

// What `t` holds, in the form the encoder takes, or null.
export function sourceOf(t) {
  const img = t.image;
  if (!img || Array.isArray(img) || t.isCompressedTexture || t.type !== THREE.UnsignedByteType || (t.mipmaps && t.mipmaps.length)) return null;
  const width = img.naturalWidth || img.width, height = img.naturalHeight || img.height;
  if (!(width >= 64 && height >= 64) || width % 4 || height % 4) return null;
  if ("data" in img) {
    const channels = t.format === THREE.RGBAFormat ? 4 : t.format === THREE.RGFormat ? 2 : 0;
    const depth = t.isDataArrayTexture ? img.depth : 1;
    if (!channels || t.flipY || !(img.data instanceof Uint8Array) || img.data.length < width * height * depth * channels) return null;
    return { width, height, depth, data: img.data, channels };
  }
  if (t.format !== THREE.RGBAFormat || t.premultiplyAlpha) return null;
  return { width, height, depth: 1, image: img, flipY: !!t.flipY };
}

const CHANGED = ["isDataTexture", "isCompressedTexture", "isCompressedArrayTexture", "format", "mipmaps", "generateMipmaps", "flipY", "unpackAlignment"];

// Turns `t`, in place, into a compressed texture of `levels`. Returns
// what undoes that.
export function adopt(t, kind, levels, { width, height, depth }) {
  const was = t.image, kept = CHANGED.filter((k) => Object.hasOwn(t, k)).map((k) => [k, t[k]]);
  if (t.isDataTexture) t.isDataTexture = false;
  t.isCompressedTexture = true;
  // (isDataArrayTexture stays: the stadium asks for it.)
  if (t.isDataArrayTexture) t.isCompressedArrayTexture = true;
  t.format = FORMATS[kind].three;
  t.mipmaps = levels;
  t.generateMipmaps = false;
  t.flipY = false;
  t.unpackAlignment = 4;
  t.source.data = t.isDataArrayTexture ? { width, height, depth } : { width, height };
  t.needsUpdate = true;
  return () => {
    for (const k of CHANGED) delete t[k];
    for (const [k, v] of kept) t[k] = v;
    t.source.data = was;
    t.needsUpdate = true;
  };
}

export async function encodeAll(enc, src, o) {
  if (src.depth === 1) return enc.encode(src, o);
  const per = src.width * src.height * src.channels;
  const layers = await Promise.all(Array.from({ length: src.depth }, (_, i) => enc.encode({ ...src, data: src.data.subarray(i * per, (i + 1) * per) }, o)));
  return layers[0].map((l, i) => {
    const data = new Uint8Array(l.data.length * src.depth);
    layers.forEach((L, k) => data.set(L[i].data, k * l.data.length));
    return { data, width: l.width, height: l.height };
  });
}

// ---------------------------------------------------------------- a world

const busy = new WeakMap(); // texture -> the conversion under way, whichever world began it
export const MOST_MS = 5000; // of work in all; what is left after that stays as it was
const SOFT_MS = 120000; // the same on software renderers
const HIDDEN = 4; // times as long on a page that was out of sight
const mb = (n) => +(n / 1048576).toFixed(2);

// Keeps three.js's idea of the context right around raw GL work.
function beside(renderer) {
  const color = new THREE.Color();
  return (fn) => {
    const was = renderer.getRenderTarget(), face = renderer.getActiveCubeFace(), mip = renderer.getActiveMipmapLevel();
    renderer.getClearColor(color);
    const alpha = renderer.getClearAlpha();
    renderer.resetState();
    try { return fn(); } finally {
      renderer.resetState();
      renderer.setClearColor(color, alpha);
      if (was) renderer.setRenderTarget(was, face, mip);
    }
  };
}

// `memory` (guard.js) keeps later worlds on this device from trying again
// once the budget ran out or the context was lost under the encoder.
export function createPacker(renderer, { gpu = "", first = "", make = createEncoder, most = isSoftwareRenderer(gpu) ? SOFT_MS : MOST_MS, clock = () => performance.now(), memory = null, away = watchHidden() } = {}) {
  const gl = renderer.getContext();
  const report = { formats: [], packed: [], kept: [], savedMB: 0, ms: 0, error: "" };
  const before = memory ? memory.fell() : "";
  const plan = before ? { 2: [], 3: [], 4: [] } : choose((e) => !!renderer.extensions.get(e), { gpu, first });
  if (before) report.skipped = before;
  const checked = new Map();
  let enc = null, chain = Promise.resolve(), off = !(plan[2].length || plan[3].length), spent = 0, saved = 0, late = 0, giveUp;
  const over = new Promise((r) => (giveUp = r));

  const release = () => { away.stop(); if (enc) { enc.dispose(); enc = null; } };
  const remember = (why) => { if (memory && !off) memory.remember(why); };
  // The encoder lives from the first compile until the work is done.
  const lostUnder = () => { if (enc && gl.isContextLost()) remember("context lost"); };
  const stop = (e) => {
    lostUnder();
    if (!off && e && !gl.isContextLost()) { report.error = String(e.message || e); console.warn("[gfx] textures stay uncompressed:", report.error); }
    off = true;
    clearTimeout(late);
    release();
    giveUp();
  };
  const encoder = () => {
    if (off) throw new Error("textures: stopped");
    if (!enc) { enc = make(gl, { around: beside(renderer), tick: progressed }); away.start(); }
    return enc;
  };
  const tooLong = () => {
    if (gl.isContextLost()) return stop();
    if (!away.hidden()) remember("too slow");
    stop(new Error("textures: took too long"));
  };
  const watch = (t0) => {
    const limit = away.hidden() ? most * HIDDEN : most;
    late = setTimeout(() => {
      if (limit === most && away.hidden()) watch(t0); else tooLong();
    }, Math.max(0, limit - spent - (clock() - t0)));
  };

  const pick = (ch) => {
    if (!checked.has(ch)) checked.set(ch, (async () => {
      for (const kind of plan[ch]) {
        let ok = false;
        try { ok = await works(encoder(), kind, ch); } catch (e) { if (off || gl.isContextLost()) throw e; }
        if (ok) { if (!report.formats.includes(kind)) report.formats.push(kind); return kind; }
        console.warn(`[gfx] ${kind} textures failed their check`);
      }
      return null;
    })());
    return checked.get(ch);
  };

  const onGpu = (t) => renderer.properties.has(t) && !!renderer.properties.get(t).__webglTexture;
  const open = (t) => !!markOf(t) && marked(t) && !isFreed(t) && !t.isCompressedTexture && !onGpu(t);

  // Puts the compressed texture up, or the one it was.
  function upload(t, kind, levels, src) {
    const was = t.image;
    for (let i = 0; i < 8 && gl.getError() !== gl.NO_ERROR; i++);
    const undo = adopt(t, kind, levels, src);
    let bad = true;
    try { renderer.initTexture(t); bad = gl.isContextLost() || gl.getError() !== gl.NO_ERROR; } finally {
      if (bad) { t.dispose(); undo(); }
    }
    if (bad) throw new Error(`textures: ${kind} did not upload`);
    if (typeof ImageBitmap === "function" && was instanceof ImageBitmap) was.close();
    freeTexture(t);
  }

  async function one(t, alive) {
    if (off || !alive() || !open(t)) return;
    const name = markOf(t), K = KINDS[name], src = sourceOf(t);
    if (!src || (src.data && src.channels < K.ch) || Math.max(src.width, src.height) > renderer.capabilities.maxTextureSize) return;
    const t0 = clock();
    away.start();
    watch(t0);
    try {
      const kind = await pick(K.ch);
      if (!kind || (K.kinds && !K.kinds.includes(kind))) { report.kept.push(name); return; }
      const levels = await encodeAll(encoder(), src, { kind, ch: K.ch, mips: t.generateMipmaps, srgb: t.colorSpace === THREE.SRGBColorSpace, weight: K.weight, good: K.good });
      // Something may have drawn with it, or let it go, meanwhile.
      if (gl.isContextLost()) stop();
      if (off || !alive() || !open(t)) return;
      upload(t, kind, levels, src);
      if (!t.name) t.name = name;
      const after = levels.reduce((s, l) => s + l.data.length, 0), before = src.width * src.height * src.depth * (src.channels || 4) * (levels.length > 1 ? 4 / 3 : 1);
      saved += before - after;
      report.packed.push({ name, kind, before: mb(before), after: mb(after), ms: Math.round(clock() - t0) });
      report.savedMB = mb(saved);
    } catch (e) { stop(e); } finally {
      clearTimeout(late);
      spent += clock() - t0;
      report.ms = Math.round(spent);
      // A call that held the page up leaves the timer no chance to fire.
      if (!off && spent > (away.hidden() ? most * HIDDEN : most)) tooLong();
    }
  }

  const size = (t) => (t.image ? (t.image.width || 0) * (t.image.height || 0) * (t.image.depth || 1) : 0);
  return {
    report,
    get on() { return !off; },
    // Starts compiling what will be needed.
    warm() {
      if (off) return;
      try { for (const ch of [3, 4, 2]) if (plan[ch][0]) encoder().warm(plan[ch][0], ch); } catch (e) { stop(e); }
    },
    // Compresses the marked textures among `textures`, largest first.
    // `alive()` turning false leaves the rest alone. Never rejects.
    pack(textures, alive = () => true) {
      const list = [...textures].filter((t) => busy.has(t) || (!off && open(t))).sort((a, b) => size(b) - size(a));
      const all = Promise.all(list.map((t) => {
        if (!busy.has(t)) {
          chain = chain.then(() => one(t, alive)).catch(stop);
          const p = Promise.race([chain, over]).then(() => { busy.delete(t); });
          busy.set(t, p);
        }
        return busy.get(t);
      }));
      return Promise.race([all, over]);
    },
    // Lets go of the encoder until it is next needed.
    rest() { chain = chain.then(release); },
    dispose() { stop(); },
  };
}

// The marked textures drawn with under `root`.
export function markedIn(root) {
  const out = new Set();
  if (root) root.traverse((o) => { for (const m of [].concat(o.material || [])) materialTextures(m, null, out); });
  return [...out].filter(markOf);
}
