// Waits for queued WebGL work for timing. Reading the canvas alone can
// return before offscreen drawing finishes on some drivers, so one pixel of
// an offscreen target is read first, in the format that target supports.
export function createGLSync(gl, bind = (fb) => gl.bindFramebuffer(gl.FRAMEBUFFER, fb)) {
  const px = new Uint8Array(4);
  let known = null, fmt = 0, type = 0, buf = null;
  return (fb) => {
    if (fb && gl.isFramebuffer(fb)) {
      bind(fb);
      if (fb !== known) {
        known = fb;
        fmt = gl.getParameter(gl.IMPLEMENTATION_COLOR_READ_FORMAT);
        type = gl.getParameter(gl.IMPLEMENTATION_COLOR_READ_TYPE);
        buf = type === gl.FLOAT ? new Float32Array(4) : type === gl.HALF_FLOAT ? new Uint16Array(4) : new Uint8Array(4);
      }
      gl.readPixels(0, 0, 1, 1, fmt, type, buf);
      bind(null);
    }
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  };
}
