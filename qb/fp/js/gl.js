// A small WebGL2 layer: shader programs, a few unit meshes and instanced
// batches. Everything solid in the scene (players, stadium, goalposts, ball)
// is one of four unit meshes drawn many times with a per-instance matrix and
// color, so a frame is a handful of draw calls.

export function createProgram(gl, vsSource, fsSource, attribs) {
  const compile = (type, src) => {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(`Shader: ${gl.getShaderInfoLog(sh)}`);
    return sh;
  };
  const prog = gl.createProgram();
  gl.attachShader(prog, compile(gl.VERTEX_SHADER, vsSource));
  gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fsSource));
  attribs.forEach((name, i) => gl.bindAttribLocation(prog, i, name));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(`Program: ${gl.getProgramInfoLog(prog)}`);
  const locs = new Map();
  const u = (name) => {
    if (!locs.has(name)) locs.set(name, gl.getUniformLocation(prog, name));
    return locs.get(name);
  };
  return { prog, u };
}

// ---------------------------------------------------------------- meshes
// All unit meshes are centered on the origin and span -0.5..0.5 on each axis.

function finish(pos, nrm, idx) {
  const verts = new Float32Array((pos.length / 3) * 6);
  for (let i = 0; i < pos.length / 3; i++) {
    verts.set([pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2], nrm[i * 3], nrm[i * 3 + 1], nrm[i * 3 + 2]], i * 6);
  }
  return { verts, idx: new Uint16Array(idx) };
}

// A box whose bottom face is `taper` times the size of the top one: 1 is a
// plain box; less gives a torso that is wider at the shoulders.
export function boxMesh(taper = 1) {
  const pos = [];
  const nrm = [];
  const idx = [];
  const c = (x, y, z) => {
    const k = z < 0 ? taper : 1;
    return [x * 0.5 * k, y * 0.5 * k, z * 0.5];
  };
  const faces = [
    [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]],
    [[-1, 1, -1], [1, 1, -1], [1, -1, -1], [-1, -1, -1]],
    [[1, -1, -1], [1, 1, -1], [1, 1, 1], [1, -1, 1]],
    [[-1, 1, -1], [-1, -1, -1], [-1, -1, 1], [-1, 1, 1]],
    [[1, 1, -1], [-1, 1, -1], [-1, 1, 1], [1, 1, 1]],
    [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]],
  ];
  for (const f of faces) {
    const p = f.map((v) => c(...v));
    const a = [p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]];
    const b = [p[3][0] - p[0][0], p[3][1] - p[0][1], p[3][2] - p[0][2]];
    const n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const l = Math.hypot(...n) || 1;
    const base = pos.length / 3;
    for (const q of p) {
      pos.push(...q);
      nrm.push(n[0] / l, n[1] / l, n[2] / l);
    }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  return finish(pos, nrm, idx);
}

export function sphereMesh(seg = 12, rings = 8) {
  const pos = [];
  const nrm = [];
  const idx = [];
  for (let j = 0; j <= rings; j++) {
    const v = (j / rings) * Math.PI;
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      const n = [Math.sin(v) * Math.cos(a), Math.sin(v) * Math.sin(a), Math.cos(v)];
      pos.push(n[0] * 0.5, n[1] * 0.5, n[2] * 0.5);
      nrm.push(...n);
    }
  }
  for (let j = 0; j < rings; j++) {
    for (let i = 0; i < seg; i++) {
      const a = j * (seg + 1) + i;
      const b = a + seg + 1;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  return finish(pos, nrm, idx);
}

// A cylinder along z with flat caps.
export function cylinderMesh(seg = 10) {
  const pos = [];
  const nrm = [];
  const idx = [];
  for (let i = 0; i <= seg; i++) {
    const a = (i / seg) * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    pos.push(c * 0.5, s * 0.5, -0.5, c * 0.5, s * 0.5, 0.5);
    nrm.push(c, s, 0, c, s, 0);
  }
  for (let i = 0; i < seg; i++) {
    const a = i * 2;
    idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  for (const z of [-0.5, 0.5]) {
    const base = pos.length / 3;
    pos.push(0, 0, z);
    nrm.push(0, 0, Math.sign(z));
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      pos.push(Math.cos(a) * 0.5, Math.sin(a) * 0.5, z);
      nrm.push(0, 0, Math.sign(z));
    }
    for (let i = 0; i < seg; i++) {
      if (z > 0) idx.push(base, base + 1 + i, base + 2 + i);
      else idx.push(base, base + 2 + i, base + 1 + i);
    }
  }
  return finish(pos, nrm, idx);
}

export function uploadMesh(gl, mesh) {
  const vbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, mesh.verts, gl.STATIC_DRAW);
  const ibo = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.idx, gl.STATIC_DRAW);
  return { vbo, ibo, count: mesh.idx.length, tris: mesh.idx.length / 3 };
}

// ---------------------------------------------------------------- batches

export const INSTANCE_FLOATS = 20; // mat4 + rgb + material

// Instances of one mesh. Attribute slots: 0 position, 1 normal, 2-5 the
// instance matrix columns, 6 color and material.
export function createBatch(gl, mesh, capacity, dynamic) {
  const data = new Float32Array(capacity * INSTANCE_FLOATS);
  const vao = gl.createVertexArray();
  const buf = gl.createBuffer();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, mesh.vbo);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.ibo);
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, dynamic ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW);
  for (let i = 0; i < 5; i++) {
    gl.enableVertexAttribArray(2 + i);
    gl.vertexAttribPointer(2 + i, 4, gl.FLOAT, false, INSTANCE_FLOATS * 4, i * 16);
    gl.vertexAttribDivisor(2 + i, 1);
  }
  gl.bindVertexArray(null);
  const batch = {
    data,
    n: 0,
    capacity,
    tris: mesh.tris,
    reset() {
      batch.n = 0;
    },
    upload() {
      if (!batch.n) return;
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, batch.n * INSTANCE_FLOATS);
    },
    draw() {
      if (!batch.n) return 0;
      gl.bindVertexArray(vao);
      gl.drawElementsInstanced(gl.TRIANGLES, mesh.count, gl.UNSIGNED_SHORT, 0, batch.n);
      return 1;
    },
  };
  return batch;
}

// A plain (non-instanced) mesh with an arbitrary float layout.
export function createGeometry(gl, floats, sizes, usage = gl.STATIC_DRAW) {
  const stride = sizes.reduce((a, b) => a + b, 0);
  const vao = gl.createVertexArray();
  const buf = gl.createBuffer();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, floats, usage);
  let off = 0;
  sizes.forEach((size, i) => {
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, size, gl.FLOAT, false, stride * 4, off * 4);
    off += size;
  });
  gl.bindVertexArray(null);
  let count = floats.length / stride;
  return {
    get tris() {
      return count / 3;
    },
    update(next) {
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, next, usage);
      count = next.length / stride;
    },
    draw(mode = gl.TRIANGLES) {
      gl.bindVertexArray(vao);
      gl.drawArrays(mode, 0, count);
    },
  };
}

// Camera-facing or ground-lying quads: shadows, markers, light glows.
export const SPRITE_FLOATS = 12; // center xyz, half size xy, rgba, shape, param, spin

export function createSprites(gl, capacity) {
  const data = new Float32Array(capacity * SPRITE_FLOATS);
  const vao = gl.createVertexArray();
  const quad = gl.createBuffer();
  const buf = gl.createBuffer();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW);
  const layout = [3, 2, 4, 3];
  let off = 0;
  layout.forEach((size, i) => {
    gl.enableVertexAttribArray(1 + i);
    gl.vertexAttribPointer(1 + i, size, gl.FLOAT, false, SPRITE_FLOATS * 4, off * 4);
    gl.vertexAttribDivisor(1 + i, 1);
    off += size;
  });
  gl.bindVertexArray(null);
  const sprites = {
    n: 0,
    reset() {
      sprites.n = 0;
    },
    add(x, y, z, sx, sy, r, g, b, a, shape = 0, param = 0, spin = 0) {
      if (sprites.n >= capacity) return;
      let o = sprites.n * SPRITE_FLOATS;
      data[o++] = x;
      data[o++] = y;
      data[o++] = z;
      data[o++] = sx;
      data[o++] = sy;
      data[o++] = r;
      data[o++] = g;
      data[o++] = b;
      data[o++] = a;
      data[o++] = shape;
      data[o++] = param;
      data[o] = spin;
      sprites.n += 1;
    },
    upload() {
      if (!sprites.n) return;
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, sprites.n * SPRITE_FLOATS);
    },
    draw() {
      if (!sprites.n) return 0;
      gl.bindVertexArray(vao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, sprites.n);
      return 1;
    },
  };
  return sprites;
}
