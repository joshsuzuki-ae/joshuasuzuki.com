// Engine creation, draw counting, GPU sync and readback.
import { Engine } from "./vendor/babylon.js";

const readable = (rt) => {
  const t = rt.texture;
  return !!t && !rt.isCube && !rt.is2DArray && t.format === 5 && t.type <= 2;
};

export async function createEngine(canvas, { engine = "webgl", preserve = false } = {}) {
  const opts = { antialias: false, preserveDrawingBuffer: preserve, stencil: false, powerPreference: "high-performance", doNotHandleContextLost: true, audioEngine: false };
  let e;
  if (engine === "webgpu") {
    // Split on purpose: WebGL visitors should not download the WebGPU engine.
    const { createWebGPU } = await import("./webgpu.js");
    e = await createWebGPU(canvas, opts);
  } else e = new Engine(canvas, false, opts, false);
  const count = { calls: 0, triangles: 0 };
  const el = e.drawElementsType.bind(e), ar = e.drawArraysType.bind(e);
  e.drawElementsType = (f, s, n, i) => { count.calls++; count.triangles += (n / 3) * (i || 1); el(f, s, n, i); };
  e.drawArraysType = (f, s, n, i) => { count.calls++; count.triangles += (n / 3) * (i || 1); ar(f, s, n, i); };

  // On ANGLE/Metal a canvas readPixels can return before offscreen work has
  // finished, so WebGL sync() also reads from the frame's scene target (or its
  // first offscreen target) and from its last offscreen target.
  let first = null, last = null, fresh = false;
  if (!e.isWebGPU) {
    const bind = e.bindFramebuffer.bind(e);
    e.bindFramebuffer = (rt, face, w, h, full, lod, layer) => {
      if (readable(rt)) { if (fresh) { first = rt; fresh = false; } last = rt; }
      bind(rt, face, w, h, full, lod, layer);
    };
  }
  const px = new Uint8Array(4), pxf = new Float32Array(4);
  const readBack = (rt) => {
    const gl = e._gl, t = rt && rt.texture;
    if (!t || !rt._framebuffer || !(t._hardwareTexture && t._hardwareTexture.underlyingResource)) return;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, rt._framebuffer);
    if (t.type === 0) gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    else gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, pxf);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, e._currentFramebuffer || null);
  };
  return {
    engine: e, count,
    target: null,
    frame(fn) { fresh = true; e.beginFrame(); try { return fn(); } finally { e.endFrame(); } },
    async sync() {
      if (e.isWebGPU) { e.flushFramebuffer(); await e._device.queue.onSubmittedWorkDone(); return; }
      const from = this.target || first;
      readBack(from);
      if (last !== from) readBack(last);
      e._gl.readPixels(0, 0, 1, 1, e._gl.RGBA, e._gl.UNSIGNED_BYTE, px);
    },
    image: (type = "image/png", k = 0.95) => (window.__offscreen && window.offscreenImage ? window.offscreenImage(type, k) : canvas.toDataURL(type, k)),
  };
}

export const tick = () => new Promise((r) => setTimeout(r, 5));

// Waits until `ok()` holds, letting Babylon finish loading and compiling.
export async function until(ok, what, ms = 60000) {
  const t0 = performance.now();
  while (!ok()) {
    if (performance.now() - t0 > ms) throw new Error(`timed out waiting for ${what}`);
    await tick();
  }
}
