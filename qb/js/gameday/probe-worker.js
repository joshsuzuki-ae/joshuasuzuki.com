// Asks the GPU what probeDevice() in gfx-gate.js asks it, off the main
// thread. The first WebGL context of a page can take hundreds of ms.
self.onmessage = () => {
  let out = null;
  try {
    const open = (o) => new OffscreenCanvas(1, 1).getContext("webgl2", { powerPreference: "high-performance", ...o });
    let gl = open({ failIfMajorPerformanceCaveat: true });
    const fast = !!gl;
    gl ||= open({});
    if (gl) {
      const ext = gl.getExtension("WEBGL_debug_renderer_info");
      const gpu = String((ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) || "");
      const halfFloat = !!(gl.getExtension("EXT_color_buffer_float") || gl.getExtension("EXT_color_buffer_half_float"));
      if (!gl.isContextLost()) out = { fast, gpu, halfFloat };
      const lose = gl.getExtension("WEBGL_lose_context");
      if (lose) lose.loseContext();
    }
  } catch { out = null; }
  self.postMessage(out);
};
