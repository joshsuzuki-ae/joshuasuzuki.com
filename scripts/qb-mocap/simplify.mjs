// Mesh simplification for the far copy of the character (pack-model.mjs):
// edges are collapsed one at a time, cheapest first, until the mesh is down
// to the triangle count asked for. The cost of a collapse is how far it
// moves the surface (Garland and Heckbert's quadric error), so flat places
// go first and the outline last.
//
// A collapse moves one end of an edge onto the other and never invents a
// point, so every vertex that is left is one of the original's, with its own
// normal and its own bone weights.

// P: [[x, y, z], ...]; T: [a, b, c, a, b, c, ...] into P; goal: triangles to
// leave. opts.weigh(u, v): a factor on the cost of moving vertex u onto v
// (below 1 where detail matters less, above 1 where it matters more).
// Returns { tris, used }: the triangles left (into P) and the vertices they
// use, in order.
export function simplify(P, T, goal, opts = {}) {
  const n = P.length;
  const weigh = opts.weigh || (() => 1);
  const faces = [];
  const of = Array.from({ length: n }, () => new Set());
  for (let t = 0; t < T.length; t += 3) {
    const [a, b, c] = [T[t], T[t + 1], T[t + 2]];
    if (a === b || b === c || a === c) continue;
    const f = faces.length;
    faces.push([a, b, c]);
    of[a].add(f);
    of[b].add(f);
    of[c].add(f);
  }
  let live = faces.length;

  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  // A face's normal (its length is twice the area) with `u` moved to `at`.
  const normal = (f, u, at) => {
    const [a, b, c] = faces[f].map((v) => (v === u ? at : P[v]));
    return cross(sub(b, a), sub(c, a));
  };

  // Each vertex's quadric: the planes of the faces round it, by area.
  const Q = Array.from({ length: n }, () => new Float64Array(10));
  const plane = (q, nx, ny, nz, d, w) => {
    q[0] += w * nx * nx;
    q[1] += w * nx * ny;
    q[2] += w * nx * nz;
    q[3] += w * nx * d;
    q[4] += w * ny * ny;
    q[5] += w * ny * nz;
    q[6] += w * ny * d;
    q[7] += w * nz * nz;
    q[8] += w * nz * d;
    q[9] += w * d * d;
  };
  const edgeFaces = new Map();
  const ekey = (a, b) => (a < b ? a * n + b : b * n + a);
  faces.forEach((f, i) => {
    const nrm = normal(i, -1, null);
    const area = Math.hypot(...nrm);
    if (area < 1e-14) return;
    const u = nrm.map((v) => v / area);
    const d = -dot(u, P[f[0]]);
    for (const v of f) plane(Q[v], u[0], u[1], u[2], d, area);
    for (let k = 0; k < 3; k++) {
      const key = ekey(f[k], f[(k + 1) % 3]);
      if (!edgeFaces.has(key)) edgeFaces.set(key, []);
      edgeFaces.get(key).push(i);
    }
  });
  // An open edge (a hole's rim) is held by a plane through it, square to its
  // face, so the rim doesn't pull in.
  const rim = new Uint8Array(n);
  for (const [key, list] of edgeFaces) {
    if (list.length !== 1) continue;
    const a = Math.floor(key / n);
    const b = key % n;
    rim[a] = rim[b] = 1;
    const nrm = normal(list[0], -1, null);
    const side = cross(sub(P[b], P[a]), nrm);
    const l = Math.hypot(...side);
    if (l < 1e-14) continue;
    const u = side.map((v) => v / l);
    const d = -dot(u, P[a]);
    const w = Math.hypot(...nrm) * 8;
    plane(Q[a], u[0], u[1], u[2], d, w);
    plane(Q[b], u[0], u[1], u[2], d, w);
  }
  const errorAt = (qa, qb, p) => {
    const q = (i) => qa[i] + qb[i];
    const [x, y, z] = p;
    return q(0) * x * x + 2 * q(1) * x * y + 2 * q(2) * x * z + 2 * q(3) * x + q(4) * y * y + 2 * q(5) * y * z + 2 * q(6) * y + q(7) * z * z + 2 * q(8) * z + q(9);
  };

  const around = (u) => {
    const s = new Set();
    for (const f of of[u]) for (const v of faces[f]) if (v !== u) s.add(v);
    return s;
  };
  // Whether u may be moved onto v: the mesh stays a surface (the two share
  // only the corners across their edge), a rim vertex stays on the rim, and
  // no face round u turns over or closes to nothing.
  function allowed(u, v) {
    let shared = 0;
    for (const f of of[u]) if (faces[f].includes(v)) shared++;
    if (!shared) return false;
    if (rim[u] && (!rim[v] || shared !== 1)) return false;
    const nu = around(u);
    let common = 0;
    for (const w of around(v)) if (nu.has(w)) common++;
    if (common !== shared) return false;
    for (const f of of[u]) {
      if (faces[f].includes(v)) continue;
      const before = normal(f, -1, null);
      const after = normal(f, u, P[v]);
      const la = Math.hypot(...after);
      const lb = Math.hypot(...before);
      if (la < lb * 0.02 || dot(before, after) < 0.3 * la * lb) return false;
    }
    return true;
  }

  // A heap of collapses, cheapest on top. An entry is stale once either end
  // has changed since it went in.
  const stamp = new Uint32Array(n);
  const heap = [];
  const push = (e) => {
    let i = heap.length;
    heap.push(e);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heap[p][0] <= e[0]) break;
      heap[i] = heap[p];
      i = p;
    }
    heap[i] = e;
  };
  const pop = () => {
    const top = heap[0];
    const e = heap.pop();
    if (heap.length) {
      let i = 0;
      for (;;) {
        let c = i * 2 + 1;
        if (c >= heap.length) break;
        if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++;
        if (heap[c][0] >= e[0]) break;
        heap[i] = heap[c];
        i = c;
      }
      heap[i] = e;
    }
    return top;
  };
  const offer = (u, v) => push([Math.max(0, errorAt(Q[u], Q[v], P[v])) * weigh(u, v) + 1e-12 * Math.hypot(...sub(P[u], P[v])), u, v, stamp[u], stamp[v]]);
  for (let u = 0; u < n; u++) for (const v of around(u)) offer(u, v);

  const gone = new Uint8Array(n);
  while (live > goal && heap.length) {
    const [, u, v, su, sv] = pop();
    if (gone[u] || gone[v] || stamp[u] !== su || stamp[v] !== sv) continue;
    if (!allowed(u, v)) continue;
    for (const f of [...of[u]]) {
      const face = faces[f];
      if (face.includes(v)) {
        for (const w of face) of[w].delete(f);
        faces[f] = null;
        live--;
      } else {
        face[face.indexOf(u)] = v;
        of[v].add(f);
      }
    }
    of[u].clear();
    gone[u] = 1;
    for (let i = 0; i < 10; i++) Q[v][i] += Q[u][i];
    const touched = [v, ...around(v)];
    for (const w of touched) stamp[w]++;
    for (const w of touched)
      for (const x of around(w)) {
        offer(w, x);
        offer(x, w);
      }
  }

  const tris = [];
  const used = [];
  const seen = new Int32Array(n).fill(-1);
  for (const f of faces) {
    if (!f) continue;
    for (const v of f) {
      if (seen[v] < 0) {
        seen[v] = used.length;
        used.push(v);
      }
      tris.push(v);
    }
  }
  return { tris, used };
}
