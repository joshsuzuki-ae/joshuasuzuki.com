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
