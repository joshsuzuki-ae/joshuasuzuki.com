// Test aid for browsers whose WebGPU device works but cannot present to a
// canvas (headless Chrome with software WebGPU). With `?offscreen` in the
// URL the canvas context hands out an ordinary texture instead, read back
// with window.offscreenImage().
const P = globalThis.GPUCanvasContext && GPUCanvasContext.prototype;
if (P && new URLSearchParams(location.search).has("offscreen")) {
  const held = new WeakMap();
  P.configure = function (cfg) {
    const rec = { cfg, tex: null, canvas: this.canvas };
    held.set(this, rec);
    window.__offscreen = rec;
  };
  P.unconfigure = function () { held.delete(this); };
  P.getConfiguration = function () { return held.get(this)?.cfg || null; };
  P.getCurrentTexture = function () {
    const r = held.get(this), w = this.canvas.width, h = this.canvas.height;
    if (!r.tex || r.tex.width !== w || r.tex.height !== h) {
      if (r.tex) r.tex.destroy();
      r.tex = r.cfg.device.createTexture({ size: [w, h], format: r.cfg.format, usage: (r.cfg.usage || 16) | GPUTextureUsage.COPY_SRC | GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING, viewFormats: r.cfg.viewFormats || [] });
    }
    return r.tex;
  };
  window.offscreenImage = async (type = "image/png", k = 0.95) => {
    const { cfg, tex } = window.__offscreen, d = cfg.device, w = tex.width, h = tex.height;
    const row = Math.ceil((w * 4) / 256) * 256;
    const buf = d.createBuffer({ size: row * h, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const e = d.createCommandEncoder();
    e.copyTextureToBuffer({ texture: tex }, { buffer: buf, bytesPerRow: row }, [w, h]);
    d.queue.submit([e.finish()]);
    await buf.mapAsync(GPUMapMode.READ);
    const src = new Uint8Array(buf.getMappedRange()), img = new ImageData(w, h), sw = cfg.format.startsWith("bgra");
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * row + x * 4, o = (y * w + x) * 4;
      img.data[o] = src[i + (sw ? 2 : 0)]; img.data[o + 1] = src[i + 1]; img.data[o + 2] = src[i + (sw ? 0 : 2)]; img.data[o + 3] = 255;
    }
    buf.destroy();
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    c.getContext("2d").putImageData(img, 0, 0);
    return c.toDataURL(type, k);
  };
}
