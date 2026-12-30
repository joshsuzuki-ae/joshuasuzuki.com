// Sizes and formats of what lighting holds on the GPU.
import { THREE } from "./shared.js";

// Texels along each face of the captured light.
export const PROBE_SIZE = 256;

// A shadow map: 16-bit depth read by comparison, and no color. Each step
// is at most a sixteenth of the bias. three.js wants a color texture on
// every target, so its handle is left empty.
export function shadowTarget(renderer, size, tall = size) {
  const depth = new THREE.DepthTexture(size, tall, THREE.UnsignedShortType);
  depth.compareFunction = THREE.LessEqualCompare;
  depth.minFilter = depth.magFilter = THREE.LinearFilter;
  const t = new THREE.WebGLRenderTarget(size, tall, { depthTexture: depth, generateMipmaps: false });
  renderer.initTexture(depth);
  renderer.setRenderTargetTextures(t, null, renderer.properties.get(depth).__webglTexture);
  return t;
}

// Texels for a box of that size: up to 13 to the yard, within 10 MB.
export const BAKED_MOST = 2560 * 2048;
export function bakedSize(box, most = BAKED_MOST) {
  const w = box.right - box.left, h = box.top - box.bottom;
  const k = Math.min(13, Math.sqrt(most / (w * h)), 4096 / Math.max(w, h));
  const r = (x) => Math.max(512, Math.floor((x * k) / 64) * 64);
  return [r(w), r(h)];
}

// The sample counts this GPU really offers for the scene's target, whose
// color takes `bytes` a texel. A count it lacks is rounded up to the next,
// so asking for it saves nothing. Null where that cannot be asked.
export function sampleCounts(renderer, bytes) {
  const gl = renderer.getContext && renderer.getContext();
  if (!gl || typeof gl.getInternalformatParameter !== "function") return null;
  const of = (f) => Array.from(gl.getInternalformatParameter(gl.RENDERBUFFER, f, gl.SAMPLES) || []);
  const depth = of(gl.DEPTH_COMPONENT24);
  return of(bytes === 4 ? gl.R11F_G11F_B10F : gl.RGBA16F).filter((n) => depth.includes(n));
}

// What lighting holds whatever the picture's size (shadow maps, sky,
// probe), in MiB, and what it may hold in all: 130 less the replay lens.
const HELD = 28, ROOM = 124;
// MiB the frame's targets take: the scene's color and depth once for each
// sample and once resolved, and the half-size passes after it.
export const frameMB = (pixels, n, bytes = 4) => (pixels * ((n > 0 ? n + 1 : 1) * (bytes + 4) + 3.4)) / 1048576;

// Samples for a target of w x h when `asked` are wanted: as many, or two
// where that many would take lighting past its budget. `scale` is the
// share of full size this quality level draws at, so that every level of
// one window gets the same count; a new count stalls some GPUs.
export function sceneSamples(asked, w, h, { scale = 1, bytes = 4, counts = null } = {}) {
  if (!(asked > 2)) return asked;
  const k = scale > 0 && scale <= 1 ? scale : 1;
  if (HELD + frameMB((w * h) / (k * k), asked, bytes) <= ROOM) return asked;
  if (counts && !counts.includes(2)) return asked;
  return 2;
}

// sceneSamples() for one pipeline, which holds its answer across a change
// of level even where rounding to whole pixels would tip it.
export function sampleChooser({ bytes = 4, counts = null } = {}) {
  let was = null;
  return (asked, w, h, scale = 1) => {
    const k = scale > 0 && scale <= 1 ? scale : 1, fw = w / k, fh = h / k;
    if (was && was.asked === asked && was.k !== k && Math.abs(was.fw - fw) < 2 && Math.abs(was.fh - fh) < 2) return was.n;
    was = { asked, k, fw, fh, n: sceneSamples(asked, w, h, { scale: k, bytes, counts }) };
    return was.n;
  };
}

// Caps samples for a pipeline whose first picture is drawn under
// `weight.lean`. The choice holds for the pipeline's life, since a new
// count stalls some GPUs. `most` is the cap that picture asks for.
export function sampleCap(counts = null) {
  let cap;
  return (n, most) => {
    if (cap === undefined) cap = most > 0 && (!counts || counts.includes(most)) ? most : 0;
    return cap && n > cap ? cap : n;
  };
}

// Texels of the stadium's shadow map for a build under `weight.lean`.
// Its penumbra is 0.17 yards wide and the field reads a prefiltered copy
// about six texels to the yard, so eight to the yard hold nearly all of it.
export const LEAN_BAKED = { most: 1600 * 1280, per: 8 };
export function leanBakedSize(box, { most, per } = LEAN_BAKED) {
  const w = box.right - box.left, h = box.top - box.bottom;
  const k = Math.min(per, Math.sqrt(most / (w * h)), 4096 / Math.max(w, h));
  const r = (x) => Math.max(512, Math.floor((x * k) / 64) * 64);
  return [r(w), r(h)];
}
