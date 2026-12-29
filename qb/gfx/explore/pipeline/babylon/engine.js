// Engine creation, draw counting, GPU sync and readback.
import { Engine } from "./vendor/babylon.js";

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
  const px = new Uint8Array(4);
  return {
    engine: e, count,
    frame(fn) { e.beginFrame(); try { return fn(); } finally { e.endFrame(); } },
    async sync() {
      if (e.isWebGPU) { e.flushFramebuffer(); await e._device.queue.onSubmittedWorkDone(); }
      else e._gl.readPixels(0, 0, 1, 1, e._gl.RGBA, e._gl.UNSIGNED_BYTE, px);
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
