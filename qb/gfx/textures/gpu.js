// Runs the block encoders on the GPU of a WebGL2 context. It works beside
// three.js with its own objects and hands the context back clean after
// every step, so other drawing may go on in between.
import { VERTEX, HALVE, COPY, TABLE_W, encoderFor } from "./glsl.js";

const ACROSS = 512; // blocks across the target
const BATCH = ACROSS * 256; // blocks drawn at once (2 MiB)
const DONE = 0x91b1; // COMPLETION_STATUS_KHR
const READ = 64; // rows of blocks read back at once (512 KiB)

export const levelsOf = (w, h) => {
  const out = [];
  for (;;) {
    out.push({ width: w, height: h, across: Math.ceil(w / 4), down: Math.ceil(h / 4) });
    if (w === 1 && h === 1) return out;
    w = Math.max(1, w >> 1); h = Math.max(1, h >> 1);
  }
};

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

const clearErrors = (gl) => { for (let i = 0; i < 8 && gl.getError() !== gl.NO_ERROR; i++); };

// `around(fn)` runs fn and leaves the context as whoever else draws with
// it expects. `tick()` hears that work goes on.
export function createEncoder(gl, { around = (fn) => fn(), tick = () => {} } = {}) {
  const parallel = gl.getExtension("KHR_parallel_shader_compile");
  const programs = new Map();
  let vao = null, fbo = null, target = null, dead = false;
  const held = new Set(); // buffers of blocks not yet moved on

  // Every stretch of GL work goes through here.
  const use = (fn) => {
    if (dead || gl.isContextLost()) throw new Error("textures: context gone");
    return around(() => {
      try {
        gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.disable(gl.SCISSOR_TEST);
        gl.disable(gl.STENCIL_TEST); gl.disable(gl.RASTERIZER_DISCARD); gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
        gl.colorMask(true, true, true, true);
        gl.bindVertexArray(vao);
        gl.activeTexture(gl.TEXTURE0);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0); gl.pixelStorei(gl.UNPACK_IMAGE_HEIGHT, 0);
        gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0); gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0); gl.pixelStorei(gl.UNPACK_SKIP_IMAGES, 0);
        gl.pixelStorei(gl.PACK_ALIGNMENT, 4);
        gl.pixelStorei(gl.PACK_ROW_LENGTH, 0); gl.pixelStorei(gl.PACK_SKIP_PIXELS, 0); gl.pixelStorei(gl.PACK_SKIP_ROWS, 0);
        return fn();
      } finally {
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
        gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.bindVertexArray(null);
        gl.useProgram(null);
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, null);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, null); gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
      }
    });
  };

  const texture = (filter = gl.NEAREST) => {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  };

  use(() => {
    vao = gl.createVertexArray();
    fbo = gl.createFramebuffer();
    target = texture();
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32UI, ACROSS, BATCH / ACROSS);
  });

  const start = (key, make) => {
    if (!programs.has(key)) {
      const { src, table } = make();
      programs.set(key, use(() => {
        const p = gl.createProgram();
        for (const [type, text] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, src]]) {
          const s = gl.createShader(type);
          gl.shaderSource(s, text); gl.compileShader(s); gl.attachShader(p, s); gl.deleteShader(s);
        }
        gl.linkProgram(p);
        let tab = null;
        if (table) { tab = texture(); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R32UI, TABLE_W, table.height); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, TABLE_W, table.height, gl.RED_INTEGER, gl.UNSIGNED_INT, table.data); }
        return { p, tab, u: null };
      }));
    }
    return programs.get(key);
  };
  const ready = async (P) => {
    if (P.u) return P;
    if (parallel) while (!dead && !gl.isContextLost() && !gl.getProgramParameter(P.p, DONE)) { tick(); await pause(8); }
    if (!P.u) use(() => {
      if (!gl.getProgramParameter(P.p, gl.LINK_STATUS)) {
        const log = (gl.getAttachedShaders(P.p) || []).map((s) => gl.getShaderInfoLog(s)).join(" ") + (gl.getProgramInfoLog(P.p) || "");
        throw new Error(`textures: encoder failed to compile: ${log.slice(0, 400)}`);
      }
      P.u = {};
      for (const n of ["uSrc", "uTab", "uLevel", "uFrom", "uTo", "uLin", "uSize", "uRun", "uAcross", "uW", "uGood"]) P.u[n] = gl.getUniformLocation(P.p, n);
      gl.useProgram(P.p);
      gl.uniform1i(P.u.uSrc, 0); gl.uniform1i(P.u.uTab, 1);
    });
    return P;
  };
  const program = (kind, ch) => start(`${kind}${ch}`, () => encoderFor(kind, ch));

  const bind = (P) => {
    gl.useProgram(P.p);
    if (P.tab) { gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, P.tab); gl.activeTexture(gl.TEXTURE0); }
    return P.u;
  };
  const into = (t, level, w, h) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, level);
    gl.viewport(0, 0, w, h);
  };

  // Puts the texels of `src` on the GPU with every smaller level.
  //   src: { width, height, image | data, channels (of data), offset, flipY }
  function upload(src, levels, srgb, H) {
    const { width: w, height: h } = src;
    const two = src.data && src.channels === 2;
    clearErrors(gl);
    const t = texture(gl.NEAREST_MIPMAP_NEAREST);
    gl.texStorage2D(gl.TEXTURE_2D, levels.length, two ? gl.RG8 : gl.RGBA8, w, h);
    if (src.data) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, two ? gl.RG : gl.RGBA, gl.UNSIGNED_BYTE, src.data, src.offset || 0);
    else {
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, !!src.flipY);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, src.image);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    }
    if (levels.length > 1) {
      const u = bind(H);
      gl.uniform1i(u.uLin, srgb ? 1 : 0);
      for (let i = 1; i < levels.length; i++) {
        const a = levels[i - 1], b = levels[i];
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_BASE_LEVEL, i - 1);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, i - 1);
        into(t, i, b.width, b.height);
        gl.uniform1i(u.uLevel, 0);
        gl.uniform2i(u.uFrom, a.width, a.height); gl.uniform2i(u.uTo, b.width, b.height);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_BASE_LEVEL, 0);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, levels.length - 1);
    }
    if (gl.getError() !== gl.NO_ERROR) { gl.deleteTexture(t); throw new Error("textures: could not upload"); }
    return t;
  }

  async function settle(f) {
    try {
      for (let n = 0; ; n++) {
        await pause(n < 4 ? 0 : 2);
        if (dead || gl.isContextLost()) throw new Error("textures: context gone");
        const s = gl.clientWaitSync(f, 0, 0);
        if (s === gl.WAIT_FAILED) throw new Error("textures: lost the GPU");
        if (s !== gl.TIMEOUT_EXPIRED) return;
        tick();
      }
    } finally { gl.deleteSync(f); }
  }

  // Queues the encoding of one image and waits for it. begin(rows) may
  // give a target of that many rows to draw it all in; take(at, rows)
  // follows each batch drawn.
  async function run(src, { kind, ch, mips = true, srgb = false, weight = [1, 1, 1, 1], good = 48 }, { begin, take }) {
    const P = await ready(program(kind, ch)), H = await ready(start("halve", () => ({ src: HALVE })));
    const levels = mips ? levelsOf(src.width, src.height) : levelsOf(src.width, src.height).slice(0, 1);
    let total = 0;
    const runs = levels.map((l) => { const n = l.across * l.down, r = { ...l, from: total, n }; total += n; return r; });
    const rowsOf = Math.ceil(total / ACROSS);
    // Every batch is queued before any is waited for.
    const fence = use(() => {
      const t = upload(src, levels, srgb, H);
      try {
        const own = begin(rowsOf), batch = own ? total : BATCH;
        const u = bind(P);
        gl.bindTexture(gl.TEXTURE_2D, t);
        into(own || target, 0, ACROSS, own ? rowsOf : BATCH / ACROSS);
        gl.uniform1i(u.uAcross, ACROSS); gl.uniform4fv(u.uW, weight); gl.uniform1f(u.uGood, good);
        for (let at = 0; at < total; at += batch) {
          const count = Math.min(batch, total - at), rows = Math.ceil(count / ACROSS);
          gl.enable(gl.SCISSOR_TEST);
          runs.forEach((r, i) => {
            const a = Math.max(r.from, at) - at, b = Math.min(r.from + r.n, at + count) - at;
            if (b <= a) return;
            const y0 = Math.floor(a / ACROSS), y1 = Math.ceil(b / ACROSS);
            gl.scissor(0, y0, ACROSS, y1 - y0);
            gl.uniform1i(u.uLevel, i); gl.uniform2i(u.uSize, r.width, r.height);
            gl.uniform3i(u.uRun, r.from - at, r.across, r.n);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
          });
          gl.disable(gl.SCISSOR_TEST);
          if (take) take(at, rows);
        }
      } finally { gl.deleteTexture(t); }
      const f = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      return f;
    });
    await settle(fence);
    tick();
    return { runs, rows: rowsOf };
  }

  // Encodes one image and reads it back. Resolves to
  // [{ data, width, height }] per level. Several may be under way at once.
  //   o: { kind, ch, mips, srgb, weight: [r, g, b, a], good }
  // The blocks come back through plain readPixels, a little at a time:
  // Chrome keeps for the life of the context whatever memory it set
  // aside to read a pixel pack buffer.
  async function encode(src, o) {
    let own = null;
    try {
      const { runs, rows } = await run(src, o, {
        begin(n) {
          own = texture();
          gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32UI, ACROSS, n);
          return own;
        },
      });
      const words = new Uint32Array(rows * ACROSS * 4), all = new Uint8Array(words.buffer);
      use(() => {
        into(own, 0, ACROSS, rows);
        for (let y = 0; y < rows; y += READ) gl.readPixels(0, y, ACROSS, Math.min(READ, rows - y), gl.RGBA_INTEGER, gl.UNSIGNED_INT, words, y * ACROSS * 4);
      });
      if (gl.isContextLost()) throw new Error("textures: context gone");
      return runs.map((r) => ({ data: all.subarray(r.from * 16, (r.from + r.n) * 16), width: r.width, height: r.height }));
    } finally { if (own) gl.deleteTexture(own); }
  }

  // Encodes one image and keeps the blocks on the GPU. Resolves to
  // { levels: [{ width, height, bytes }], fill(tex, format, layer), free() }.
  // fill() moves them into `tex`, which has storage for those levels;
  // `layer` names a layer of an array texture.
  async function hold(src, o) {
    const buf = gl.createBuffer();
    const free = () => { if (held.delete(buf)) gl.deleteBuffer(buf); };
    held.add(buf);
    try {
      const { runs } = await run(src, o, {
        begin(n) {
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buf);
          // (Not a READ usage, for which Chrome would set memory aside.)
          gl.bufferData(gl.PIXEL_PACK_BUFFER, n * ACROSS * 16, gl.STATIC_COPY);
          return null;
        },
        take(at, rows) { gl.readPixels(0, 0, ACROSS, rows, gl.RGBA_INTEGER, gl.UNSIGNED_INT, at * 16); },
      });
      return {
        levels: runs.map((r) => ({ width: r.width, height: r.height, bytes: r.n * 16 })),
        fill(tex, format, layer = -1) { use(() => move(buf, runs, tex, format, layer)); },
        free,
      };
    } catch (e) { free(); throw e; }
  }

  function move(buf, runs, tex, format, layer) {
    if (!held.has(buf)) throw new Error("textures: blocks are gone");
    const T = layer < 0 ? gl.TEXTURE_2D : gl.TEXTURE_2D_ARRAY;
    gl.bindTexture(T, tex);
    gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, buf);
    runs.forEach((r, i) => {
      if (layer < 0) gl.compressedTexSubImage2D(T, i, 0, 0, r.width, r.height, format, r.n * 16, r.from * 16);
      else gl.compressedTexSubImage3D(T, i, 0, 0, layer, r.width, r.height, 1, format, r.n * 16, r.from * 16);
    });
  }
  // What the GPU makes of compressed blocks: RGBA bytes of one level.
  async function decode(format, { data, width, height }) {
    const C = await ready(start("copy", () => ({ src: COPY })));
    return use(() => {
      clearErrors(gl);
      const t = texture();
      gl.texStorage2D(gl.TEXTURE_2D, 1, format, width, height);
      gl.compressedTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, format, data);
      return drawn(C, t, 0, width, height);
    });
  }

  // The same for level `i` of blocks held on the GPU, moved as fill() does.
  async function decodeHeld(format, H, i) {
    const C = await ready(start("copy", () => ({ src: COPY })));
    const { width, height } = H.levels[0];
    const t = use(() => {
      clearErrors(gl);
      const x = texture();
      gl.texStorage2D(gl.TEXTURE_2D, H.levels.length, format, width, height);
      return x;
    });
    H.fill(t, format);
    return use(() => drawn(C, t, i, H.levels[i].width, H.levels[i].height));
  }

  function drawn(C, t, i, width, height) {
    const out = texture();
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, width, height);
    gl.bindTexture(gl.TEXTURE_2D, t);
    into(out, 0, width, height);
    gl.uniform1i(bind(C).uLevel, i);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const px = new Uint8Array(width * height * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const bad = gl.getError() !== gl.NO_ERROR;
    gl.deleteTexture(t); gl.deleteTexture(out);
    return bad ? null : px;
  }

  return {
    encode, hold, decode, decodeHeld,
    // Starts compiling ahead of need.
    warm(kind, ch) { program(kind, ch); start("halve", () => ({ src: HALVE })); },
    dispose() {
      if (dead) return;
      dead = true;
      for (const P of programs.values()) { gl.deleteProgram(P.p); if (P.tab) gl.deleteTexture(P.tab); }
      programs.clear();
      for (const b of held) gl.deleteBuffer(b);
      held.clear();
      gl.deleteTexture(target); gl.deleteFramebuffer(fbo); gl.deleteVertexArray(vao);
    },
  };
}
