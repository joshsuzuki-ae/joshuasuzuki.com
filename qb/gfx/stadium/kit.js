// Geometry for the stadium, with no drawing in it. Every surface is built
// once: a sign, a pane or a lamp is the face of the thing that carries it,
// and nothing is drawn close behind it.
import { at, normalAt, samples } from "./bowl.js";

export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const norm = (a) => { const l = Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const dist = (a, b) => { const x = a[0] - b[0], y = a[1] - b[1], z = a[2] - b[2]; return Math.sqrt(x * x + y * y + z * z); };
export const mix = (a, b, t) => a + (b - a) * t;
export const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
export const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
export const UP = [0, 0, 1], DOWN = [0, 0, -1];

// Finishes. 0..7 are the scanned layers of ../render/assets/surfaces.jpg.
export const K = {
  concrete: 0, floor: 1, metal: 2, brick: 3, wood: 4, stone: 5, ribbed: 6, worn: 7,
  paint: 8, panel: 9, cloth: 10, slat: 11, lamp: 12, seat: 13, cushion: 14, grille: 15,
  tower: 16, leaf: 17, glow: 18, aisle: 19, soffit: 20, steel: 21, stripe: 22, hill: 23, fins: 24, arch: 25, water: 26, diagrid: 27, hedge: 28, decking: 29, lattice: 30,
};
const ROUGH = { 0: 0.88, 1: 0.9, 2: 0.5, 3: 0.9, 4: 0.7, 5: 0.85, 6: 0.9, 7: 0.85, 8: 0.55, 9: 0.42, 10: 0.75, 11: 0.6, 12: 0.3, 13: 0.5, 14: 0.35, 15: 0.7, 16: 0.5, 17: 0.9, 18: 0.5, 19: 0.85, 20: 0.8, 21: 0.4, 22: 0.45, 23: 0.95, 24: 0.45, 25: 0.85, 26: 0.15, 27: 0.4, 28: 0.9, 29: 0.6, 30: 0.5 };

class Grow {
  constructor(T, n = 4096) { this.T = T; this.a = new T(n); this.n = 0; }
  room(k) { if (this.n + k > this.a.length) { const b = new this.T(Math.max(this.a.length * 2, this.n + k)); b.set(this.a); this.a = b; } return this.a; }
  out() { return this.a.slice(0, this.n); }
}
const byte = (v) => (v <= 0 ? 0 : v >= 1 ? 255 : (v * 255 + 0.5) | 0);
const sbyte = (v) => Math.round(v * 127);

// Opaque built surfaces.
//   pos f32x3, nrm i8x4 (w: team dye, 0 none), col u8x4 (sqrt rgb, local
//   occlusion), mat u8x4 (finish, roughness, glow / 4, extra), uv f32x2 in yards.
// Surfaces built with `cast: false` throw no shadow.
export function shell() {
  const pos = new Grow(Float32Array, 1 << 18), nrm = new Grow(Int8Array, 1 << 18), col = new Grow(Uint8Array, 1 << 18), mat = new Grow(Uint8Array, 1 << 18), uv = new Grow(Float32Array, 1 << 17), idx = new Grow(Uint32Array, 1 << 18);
  const M = { c: [128, 128, 128], k: 0, r: 200, g: 0, e: 0, ao: 1, dye: 0, cast: true };
  const soft = new Grow(Uint32Array, 1024);
  let count = 0;
  const vert = (p, n, u, v, ao) => {
    let a = pos.room(3), i = pos.n; a[i] = p[0]; a[i + 1] = p[1]; a[i + 2] = p[2]; pos.n += 3;
    a = nrm.room(4); i = nrm.n; a[i] = sbyte(n[0]); a[i + 1] = sbyte(n[1]); a[i + 2] = sbyte(n[2]); a[i + 3] = M.dye; nrm.n += 4;
    a = col.room(4); i = col.n; a[i] = M.c[0]; a[i + 1] = M.c[1]; a[i + 2] = M.c[2]; a[i + 3] = byte(ao * M.ao); col.n += 4;
    a = mat.room(4); i = mat.n; a[i] = M.k; a[i + 1] = M.r; a[i + 2] = M.g; a[i + 3] = M.e; mat.n += 4;
    a = uv.room(2); i = uv.n; a[i] = u; a[i + 1] = v; uv.n += 2;
    return count++;
  };
  const tri = (a, b, c) => { const L = M.cast ? idx : soft, x = L.room(3), i = L.n; x[i] = a; x[i + 1] = b; x[i + 2] = c; L.n += 3; };
  const quadI = (a, b, c, d) => { const L = M.cast ? idx : soft, x = L.room(6), i = L.n; x[i] = a; x[i + 1] = b; x[i + 2] = c; x[i + 3] = a; x[i + 4] = c; x[i + 5] = d; L.n += 6; };
  const api = {
    get count() { return count; },
    // use(color, finish, { rough, glow, extra, ao, cast })
    use(c, k = K.concrete, o) {
      M.dye = c.dye || 0; M.cast = !(o && o.cast === false);
      M.c = M.dye ? [255, 255, 255] : [byte(Math.sqrt(c[0])), byte(Math.sqrt(c[1])), byte(Math.sqrt(c[2]))];
      M.k = k; M.r = byte(o && o.rough !== undefined ? o.rough : ROUGH[k] ?? 0.8);
      M.g = byte(o && o.glow ? o.glow / 4 : 0); M.e = byte(o && o.extra ? o.extra : 0);
      M.ao = o && o.ao !== undefined ? o.ao : 1;
      return api;
    },
    vert, tri, quadI,
    // A four-cornered face looking along `hint`. `o`: number (cell size) or
    // { cell, ao: [a,b,c,d] | n, uv: [u0, v0, u1, v1] }. Without uv the face
    // takes coordinates from where it stands, so neighbours line up.
    face(a, b, c, d, hint, o) {
      let n = cross(sub(c, a), sub(d, b));
      const l = Math.hypot(n[0], n[1], n[2]);
      if (l < 1e-7) return;
      n = [n[0] / l, n[1] / l, n[2] / l];
      const cell = typeof o === "number" ? o : (o && o.cell) || 0;
      let ao = o && o.ao !== undefined ? o.ao : 1;
      if (typeof ao === "number") ao = [ao, ao, ao, ao];
      let T;
      if (o && o.uv) { const [u0, v0, u1, v1] = o.uv; T = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]]; }
      else {
        let t, s;
        if (Math.abs(n[2]) > 0.8) { t = [1, 0, 0]; s = [0, 1, 0]; }
        else { t = norm([-n[1], n[0], 0]); s = cross(n, t); if (s[2] < 0) s = [-s[0], -s[1], -s[2]]; }
        T = [a, b, c, d].map((p) => [dot(p, t), dot(p, s)]);
      }
      if (dot(n, hint) < 0) { [b, d] = [d, b]; n = [-n[0], -n[1], -n[2]]; ao = [ao[0], ao[3], ao[2], ao[1]]; T = [T[0], T[3], T[2], T[1]]; }
      if (!cell) {
        const i = vert(a, n, T[0][0], T[0][1], ao[0]);
        vert(b, n, T[1][0], T[1][1], ao[1]); vert(c, n, T[2][0], T[2][1], ao[2]); vert(d, n, T[3][0], T[3][1], ao[3]);
        quadI(i, i + 1, i + 2, i + 3);
        return;
      }
      const nu = Math.max(1, Math.round(Math.max(dist(a, b), dist(d, c)) / cell)), nv = Math.max(1, Math.round(Math.max(dist(a, d), dist(b, c)) / cell));
      const i0 = count;
      for (let j = 0; j <= nv; j++) {
        const v = j / nv, L = lerp(a, d, v), R = lerp(b, c, v);
        const lu = mix(T[0][0], T[3][0], v), lv = mix(T[0][1], T[3][1], v), ru = mix(T[1][0], T[2][0], v), rv = mix(T[1][1], T[2][1], v);
        const la = mix(ao[0], ao[3], v), ra = mix(ao[1], ao[2], v);
        for (let i = 0; i <= nu; i++) { const u = i / nu; vert(lerp(L, R, u), n, mix(lu, ru, u), mix(lv, rv, u), mix(la, ra, u)); }
      }
      for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const k = i0 + j * (nu + 1) + i; quadI(k, k + 1, k + nu + 2, k + nu + 1); }
    },
    // A flat convex polygon.
    poly(pts, hint, ao = 1) {
      let n = [0, 0, 0];
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i], q = pts[(i + 1) % pts.length];
        n[0] += (p[1] - q[1]) * (p[2] + q[2]); n[1] += (p[2] - q[2]) * (p[0] + q[0]); n[2] += (p[0] - q[0]) * (p[1] + q[1]);
      }
      if (Math.hypot(...n) < 1e-7) return;
      n = norm(n);
      if (dot(n, hint) < 0) { pts = [...pts].reverse(); n = [-n[0], -n[1], -n[2]]; }
      const t = Math.abs(n[2]) > 0.8 ? [1, 0, 0] : norm([-n[1], n[0], 0]), s = cross(n, t);
      const i0 = count;
      for (const p of pts) vert(p, n, dot(p, t), dot(p, s), ao);
      for (let i = 1; i + 1 < pts.length; i++) tri(i0, i0 + i, i0 + i + 1);
    },
    // A smooth sheet through a grid of points G[j][i]. `hint` picks the side.
    // uv(j, i) gives coordinates; by default yards along the grid.
    sheet(G, hint, { uv: tex, ao, flat = false } = {}) {
      const nj = G.length, ni = G[0].length;
      const U = [0], V = [0];
      for (let i = 1; i < ni; i++) U.push(U[i - 1] + dist(G[0][i], G[0][i - 1]));
      for (let j = 1; j < nj; j++) V.push(V[j - 1] + dist(G[j][0], G[j - 1][0]));
      const T = tex || ((j, i) => [U[i], V[j]]);
      const A = (j, i) => (typeof ao === "function" ? ao(j, i) : ao ?? 1);
      const H = (j, i) => (typeof hint === "function" ? hint(j, i, G[j][i]) : hint);
      if (flat) {
        for (let j = 0; j + 1 < nj; j++) for (let i = 0; i + 1 < ni; i++) {
          const t0 = T(j, i), t1 = T(j + 1, i + 1);
          api.face(G[j][i], G[j][i + 1], G[j + 1][i + 1], G[j + 1][i], H(j, i), { uv: [t0[0], t0[1], t1[0], t1[1]], ao: [A(j, i), A(j, i + 1), A(j + 1, i + 1), A(j + 1, i)] });
        }
        return;
      }
      const i0 = count;
      let flip = null;
      for (let j = 0; j < nj; j++) for (let i = 0; i < ni; i++) {
        const du = sub(G[j][Math.min(ni - 1, i + 1)], G[j][Math.max(0, i - 1)]), dv = sub(G[Math.min(nj - 1, j + 1)][i], G[Math.max(0, j - 1)][i]);
        let n = norm(cross(du, dv));
        if (flip === null && Math.hypot(...cross(du, dv)) > 1e-6) flip = dot(n, H(j, i)) < 0;
        if (flip) n = [-n[0], -n[1], -n[2]];
        const t = T(j, i);
        vert(G[j][i], n, t[0], t[1], A(j, i));
      }
      for (let j = 0; j + 1 < nj; j++) for (let i = 0; i + 1 < ni; i++) {
        const k = i0 + j * ni + i;
        if (flip) quadI(k, k + ni, k + ni + 1, k + 1); else quadI(k, k + 1, k + ni + 1, k + ni);
      }
    },
    // A round bar from a to b.
    bar(a, b, r, sides = 6, r1 = r) {
      const D0 = sub(b, a), len = Math.hypot(...D0);
      if (len < 1e-4) return;
      const D = [D0[0] / len, D0[1] / len, D0[2] / len];
      const U = norm(cross(Math.abs(D[2]) < 0.9 ? UP : [1, 0, 0], D)), V = cross(D, U);
      const i0 = count;
      for (let s = 0; s <= sides; s++) {
        const t = (s / sides) * Math.PI * 2, cs = Math.cos(t), sn = Math.sin(t);
        const n = [U[0] * cs + V[0] * sn, U[1] * cs + V[1] * sn, U[2] * cs + V[2] * sn];
        vert(add(a, n, r), n, s * r, 0, 1); vert(add(b, n, r1), n, s * r, len, 1);
        const i = i0 + s * 2;
        if (s < sides) quadI(i, i + 2, i + 3, i + 1);
      }
    },
    // A tube along a path of points; r may be a function of 0..1.
    tube(path, r, sides = 8, { sx = 1, sy = 1, side } = {}) {
      const i0 = count, n = path.length;
      let run = 0;
      for (let k = 0; k < n; k++) {
        const D = norm(sub(path[Math.min(n - 1, k + 1)], path[Math.max(0, k - 1)]));
        const U = norm(cross(side || (Math.abs(D[2]) < 0.95 ? UP : [1, 0, 0]), D)), V = cross(D, U);
        const rr = typeof r === "function" ? r(k / (n - 1)) : r;
        if (k) run += dist(path[k], path[k - 1]);
        for (let s = 0; s <= sides; s++) {
          const t = (s / sides) * Math.PI * 2, cs = Math.cos(t), sn = Math.sin(t);
          const nn = [U[0] * cs + V[0] * sn, U[1] * cs + V[1] * sn, U[2] * cs + V[2] * sn];
          vert(add(add(path[k], U, cs * rr * sx), V, sn * rr * sy), nn, (s / sides) * 6.28 * rr, run, 1);
        }
        if (k) for (let s = 0; s < sides; s++) { const i = i0 + (k - 1) * (sides + 1) + s; quadI(i, i + 1, i + sides + 2, i + sides + 1); }
      }
    },
    // A square beam from a to b, `w` across and `h` deep.
    beam(a, b, w, h = w, { caps = false, up = UP } = {}) {
      const D = norm(sub(b, a));
      const ref = Math.abs(dot(D, up)) > 0.95 ? [1, 0, 0] : up;
      const U = norm(cross(D, ref)), V = cross(U, D);
      const c = (p, i, j) => add(add(p, U, (i * w) / 2), V, (j * h) / 2);
      const q = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
      const len = dist(a, b);
      for (let i = 0; i < 4; i++) {
        const [p, r] = [q[i], q[(i + 1) % 4]];
        const hint = add(add([0, 0, 0], U, p[0] + r[0]), V, p[1] + r[1]);
        api.face(c(a, ...p), c(b, ...p), c(b, ...r), c(a, ...r), hint, { uv: [0, 0, len, i % 2 ? h : w] });
      }
      if (caps) { api.face(...q.map((p) => c(a, ...p)), D.map((v) => -v)); api.face(...q.map((p) => c(b, ...p)), D); }
    },
    // A lattice girder between two chords.
    truss(top, bot, r = 0.3, web = r * 0.5, sides = 5, posts = false) {
      for (let i = 0; i + 1 < top.length; i++) {
        api.bar(top[i], top[i + 1], r, sides); api.bar(bot[i], bot[i + 1], r, sides);
        api.bar(i % 2 ? bot[i] : top[i], i % 2 ? top[i + 1] : bot[i + 1], web, 4);
        if (posts) api.bar(top[i], bot[i], web, 4);
      }
    },
    done() {
      const all = new Uint32Array(idx.n + soft.n);
      all.set(idx.a.subarray(0, idx.n)); all.set(soft.a.subarray(0, soft.n), idx.n);
      return { pos: pos.out(), nrm: nrm.out(), col: col.out(), mat: mat.out(), uv: uv.out(), idx: all, cast: idx.n, count };
    },
  };
  return api;
}

// Flat cards with their own coordinates: signs, glass, railings.
export function cards() {
  const pos = [], uv = [], ex = [], loc = [], idx = [];
  return {
    pos, uv, ex, loc, idx,
    // a, b bottom left and right as seen; c, d top right and left.
    // `l` is a second set of coordinates in yards across the card.
    quad(a, b, c, d, [u0, v0, u1, v1], e = [0, 0, 0, 0], l) {
      const i = pos.length / 3;
      pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], d[0], d[1], d[2]);
      uv.push(u0, v0, u1, v0, u1, v1, u0, v1);
      const [l0, m0, l1, m1] = l || [0, 0, dist(a, b), dist(a, d)];
      loc.push(l0, m0, l1, m0, l1, m1, l0, m1);
      for (let k = 0; k < 4; k++) ex.push(e[0], e[1], e[2], e[3]);
      idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
    },
  };
}

export const inward = (t) => { const a = normalAt(t); return [-Math.cos(a), -Math.sin(a), 0]; };
export const outward = (t) => { const a = normalAt(t); return [Math.cos(a), Math.sin(a), 0]; };
export const along = (t) => { const a = normalAt(t) + Math.PI / 2; return [Math.cos(a), Math.sin(a), 0]; };
export const back = (t) => along(t).map((v) => -v);

// Building in bowl coordinates and in rigid frames.
export function tools(B) {
  // A surface swept along the bowl. hint: function of t, or a vector.
  // Coordinates run along the bowl in yards at that depth.
  const sweep = (t0, t1, d0, z0, d1, z1, hint, o = {}) => {
    if (typeof o === "number") o = { cell: o };
    const ts = samples(t0, t1, Math.max(d0, d1), o.step || o.cell || 10);
    const h = dist([d0, z0, 0], [d1, z1, 0]);
    const v0 = o.v0 ?? (Math.abs(z1 - z0) > Math.abs(d1 - d0) ? z0 : d0), v1 = o.v1 ?? v0 + h;
    const ao = o.ao === undefined ? [1, 1] : typeof o.ao === "number" ? [o.ao, o.ao] : o.ao;
    const nv = o.cell ? Math.max(1, Math.round(h / o.cell)) : 1;
    let u = o.u0 ?? t0;
    let p0 = at(ts[0], d0, z0), p1 = at(ts[0], d1, z1);
    for (let i = 0; i + 1 < ts.length; i++) {
      const q0 = at(ts[i + 1], d0, z0), q1 = at(ts[i + 1], d1, z1);
      const w = (dist(p0, q0) + dist(p1, q1)) / 2;
      const H = typeof hint === "function" ? hint((ts[i] + ts[i + 1]) / 2) : hint;
      for (let j = 0; j < nv; j++) {
        const f0 = j / nv, f1 = (j + 1) / nv, a0 = mix(ao[0], ao[1], f0), a1 = mix(ao[0], ao[1], f1);
        B.face(lerp(p0, p1, f0), lerp(q0, q1, f0), lerp(q0, q1, f1), lerp(p0, p1, f1), H, { uv: [u, mix(v0, v1, f0), u + w, mix(v0, v1, f1)], ao: [a0, a0, a1, a1] });
      }
      u += w; p0 = q0; p1 = q1;
    }
  };
  // The same with shared corners and smooth normals, for the many rows.
  const strip = (t0, t1, d0, z0, d1, z1, o = {}) => {
    const ts = samples(t0, t1, Math.max(d0, d1), o.step || 14, 3.2);
    const dd = d1 - d0, dz = z1 - z0, l = Math.hypot(dd, dz) || 1;
    // Outside on the left going up the front and out over the top.
    const nd = -dz / l, nz = dd / l;
    const v0 = o.v0 ?? 0, v1 = o.v1 ?? l, a0 = o.ao ? o.ao[0] : 1, a1 = o.ao ? o.ao[1] : 1;
    const i0 = B.count;
    let u = o.u0 ?? t0, prev = null;
    for (let i = 0; i < ts.length; i++) {
      const a = normalAt(ts[i]), c = Math.cos(a), s = Math.sin(a), n = [c * nd, s * nd, nz];
      const p = at(ts[i], d0, z0), q = at(ts[i], d1, z1);
      if (prev) u += Math.hypot(p[0] - prev[0], p[1] - prev[1]);
      prev = p;
      B.vert(p, n, u, v0, a0); B.vert(q, n, u, v1, a1);
      // Going along +t and up the front, (p, q, q', p') faces inward.
      if (i) { const k = i0 + (i - 1) * 2; B.quadI(k, k + 1, k + 3, k + 2); }
    }
  };
  const wall = (t0, t1, d, z0, z1, o) => sweep(t0, t1, d, z0, d, z1, inward, o);
  const rear = (t0, t1, d, z0, z1, o) => sweep(t0, t1, d, z0, d, z1, outward, o);
  const deck = (t0, t1, d0, d1, z, o) => sweep(t0, t1, d0, z, d1, z, UP, o);
  const under = (t0, t1, d0, d1, z, o) => sweep(t0, t1, d0, z, d1, z, DOWN, o);
  // A face across the stands at t; `dir` +1 looks toward larger t.
  const side = (t, dir, pts, o) => {
    const P = pts.map(([d, z]) => at(t, d, z)), H = dir > 0 ? along(t) : back(t);
    if (P.length === 4) B.face(...P, H, o); else B.poly(P, H);
  };
  const sideBox = (t, dir, d0, d1, z0, z1, o) => side(t, dir, [[d0, z0], [d1, z0], [d1, z1], [d0, z1]], o);
  const block = (t0, t1, d0, d1, z0, z1, { bot = false, top = true, back: bk = false, front = true, cell = 0, ao } = {}) => {
    if (front) wall(t0, t1, d0, z0, z1, { cell, ao });
    sideBox(t0, -1, d0, d1, z0, z1, cell); sideBox(t1, 1, d0, d1, z0, z1, cell);
    if (top) deck(t0, t1, d0, d1, z1, cell);
    if (bot) under(t0, t1, d0, d1, z0, cell);
    if (bk) rear(t0, t1, d1, z0, z1, cell);
  };
  // A profile [[d, z], ...] swept along the bowl, each edge its own face.
  // The profile runs so that the outside is on its left going up the front.
  const profile = (t0, t1, pts, o = {}) => {
    for (let i = 0; i + 1 < pts.length; i++) {
      const [d0, z0, m] = pts[i], [d1, z1] = pts[i + 1];
      if (m) B.use(...m);
      const nd = -(z1 - z0), nz = d1 - d0;
      sweep(t0, t1, d0, z0, d1, z1, (t) => { const a = normalAt(t); return [Math.cos(a) * nd, Math.sin(a) * nd, nz]; }, o);
    }
  };

  // A rigid frame at an origin: x to the viewer's right when looking out
  // from the field, y outward, z up.
  const frame = (o, yaw) => {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const P = (x, y, z) => [o[0] + s * x + c * y, o[1] - c * x + s * y, z];
    const H = (x, y, z = 0) => [s * x + c * y, -c * x + s * y, z];
    const F = { P, H, yaw, o };
    F.front = (x0, x1, y, z0, z1, opt) => { if (x1 - x0 > 1e-4 && z1 - z0 > 1e-4) B.face(P(x0, y, z0), P(x1, y, z0), P(x1, y, z1), P(x0, y, z1), H(0, -1), { uv: [x0, z0, x1, z1], ...(typeof opt === "number" ? { cell: opt } : opt) }); };
    F.rear = (x0, x1, y, z0, z1, opt) => B.face(P(x1, y, z0), P(x0, y, z0), P(x0, y, z1), P(x1, y, z1), H(0, 1), opt);
    F.flank = (x, dir, y0, y1, z0, z1, opt) => B.face(P(x, y0, z0), P(x, y1, z0), P(x, y1, z1), P(x, y0, z1), H(dir, 0), opt);
    F.top = (x0, x1, y0, y1, z, opt) => B.face(P(x0, y0, z), P(x1, y0, z), P(x1, y1, z), P(x0, y1, z), UP, opt);
    F.bot = (x0, x1, y0, y1, z, opt) => B.face(P(x0, y0, z), P(x1, y0, z), P(x1, y1, z), P(x0, y1, z), DOWN, opt);
    F.quad = (a, b, cc, d, hint, opt) => B.face(P(...a), P(...b), P(...cc), P(...d), H(...hint), opt);
    F.box = (x0, x1, y0, y1, z0, z1, { cell = 0, bot = true, rear: bk = false, top = true, front = true, sides = true, ao, bevel = 0 } = {}) => {
      if (x0 > x1) [x0, x1] = [x1, x0];
      const A = ao === undefined ? undefined : typeof ao === "number" ? ao : [ao[0], ao[0], ao[1], ao[1]];
      const opt = { cell, ao: A };
      if (bevel > 0) {
        // Chamfered upright edges and top front edge.
        const e = Math.min(bevel, (x1 - x0) / 3, (y1 - y0) / 3, (z1 - z0) / 3);
        if (front) F.front(x0 + e, x1 - e, y0, z0, z1 - e, opt);
        F.quad([x0, y0 + e, z0], [x0 + e, y0, z0], [x0 + e, y0, z1 - e], [x0, y0 + e, z1 - e], [-1, -1]);
        F.quad([x1 - e, y0, z0], [x1, y0 + e, z0], [x1, y0 + e, z1 - e], [x1 - e, y0, z1 - e], [1, -1]);
        F.quad([x0 + e, y0, z1 - e], [x1 - e, y0, z1 - e], [x1 - e, y0 + e, z1], [x0 + e, y0 + e, z1], [0, -1, 1]);
        F.quad([x0, y0 + e, z1 - e], [x0 + e, y0, z1 - e], [x0 + e, y0 + e, z1], [x0 + e, y0 + e, z1], [-1, -1, 1]);
        F.quad([x1 - e, y0, z1 - e], [x1, y0 + e, z1 - e], [x1 - e, y0 + e, z1], [x1 - e, y0 + e, z1], [1, -1, 1]);
        F.flank(x0, -1, y0 + e, y1, z0, z1 - e, opt); F.flank(x1, 1, y0 + e, y1, z0, z1 - e, opt);
        F.quad([x0, y0 + e, z1 - e], [x0, y1, z1 - e], [x0 + e, y1, z1], [x0 + e, y0 + e, z1], [-1, 0, 1]);
        F.quad([x1, y0 + e, z1 - e], [x1, y1, z1 - e], [x1 - e, y1, z1], [x1 - e, y0 + e, z1], [1, 0, 1]);
        if (top) F.top(x0 + e, x1 - e, y0 + e, y1, z1, cell);
        if (bot) F.bot(x0, x1, y0, y1, z0, cell);
        if (bk) F.rear(x0, x1, y1, z0, z1, cell);
        return;
      }
      if (front) F.front(x0, x1, y0, z0, z1, opt);
      if (sides) { F.flank(x0, -1, y0, y1, z0, z1, opt); F.flank(x1, 1, y0, y1, z0, z1, opt); }
      if (top) F.top(x0, x1, y0, y1, z1, cell);
      if (bot) F.bot(x0, x1, y0, y1, z0, cell);
      if (bk) F.rear(x0, x1, y1, z0, z1, cell);
    };
    // An opening in a front at y: the wall around [ix0, ix1] x [iz0, iz1],
    // reveals `deep` back, and whatever `fill` draws at the back of it.
    F.opening = (x0, x1, z0, z1, ix0, ix1, iz0, iz1, y, deep, fill, { reveal, cell = 0 } = {}) => {
      F.front(x0, x1, y, z0, iz0, cell); F.front(x0, x1, y, iz1, z1, cell);
      F.front(x0, ix0, y, iz0, iz1, cell); F.front(ix1, x1, y, iz0, iz1, cell);
      if (deep > 0) {
        if (reveal) reveal();
        const sh = { ao: [1, 0.6, 0.6, 1] };
        F.flank(ix0, 1, y, y + deep, iz0, iz1, sh); F.flank(ix1, -1, y, y + deep, iz0, iz1, sh);
        F.top(ix0, ix1, y, y + deep, iz0, { ao: [1, 1, 0.6, 0.6] }); F.bot(ix0, ix1, y, y + deep, iz1, { ao: [1, 1, 0.6, 0.6] });
      }
      fill(ix0, ix1, y + deep, iz0, iz1);
    };
    // A housing whose front holds one inset face.
    F.housing = (x0, x1, y0, y1, z0, z1, lip, deep, fill, opt = {}) => {
      F.box(x0, x1, y0, y1, z0, z1, { ...opt, front: false });
      const [l, r, b, t] = Array.isArray(lip) ? lip : [lip, lip, lip, lip];
      F.opening(x0, x1, z0, z1, x0 + l, x1 - r, z0 + b, z1 - t, y0, deep, fill, opt);
    };
    // An upright prism from an outline in plan [[x, y], ...].
    F.prism = (pts, z0, z1, { top = true, bot = false, skip = -1 } = {}) => {
      const cx = pts.reduce((s2, p) => s2 + p[0], 0) / pts.length, cy = pts.reduce((s2, p) => s2 + p[1], 0) / pts.length;
      let u = 0;
      pts.forEach((p, i) => {
        const q = pts[(i + 1) % pts.length], w = Math.hypot(q[0] - p[0], q[1] - p[1]);
        if (i !== skip) B.face(P(p[0], p[1], z0), P(q[0], q[1], z0), P(q[0], q[1], z1), P(p[0], p[1], z1), H((p[0] + q[0]) / 2 - cx, (p[1] + q[1]) / 2 - cy), { uv: [u, z0, u + w, z1] });
        u += w;
      });
      if (top) B.poly(pts.map((p) => P(p[0], p[1], z1)), UP);
      if (bot) B.poly(pts.map((p) => P(p[0], p[1], z0)), DOWN);
    };
    // A convex outline in elevation [[x, z], ...] pushed back from y0 to y1.
    F.slab = (pts, y0, y1, { rear: bk = false, front = true } = {}) => {
      const cx = pts.reduce((s2, p) => s2 + p[0], 0) / pts.length, cz = pts.reduce((s2, p) => s2 + p[1], 0) / pts.length;
      if (front) B.poly(pts.map((p) => P(p[0], y0, p[1])), H(0, -1));
      if (bk) B.poly(pts.map((p) => P(p[0], y1, p[1])), H(0, 1));
      pts.forEach((p, i) => {
        const q = pts[(i + 1) % pts.length];
        B.face(P(p[0], y0, p[1]), P(q[0], y0, q[1]), P(q[0], y1, q[1]), P(p[0], y1, p[1]), H((p[0] + q[0]) / 2 - cx, 0, (p[1] + q[1]) / 2 - cz));
      });
    };
    F.card = (C, x0, x1, y, z0, z1, uv, e) => C.quad(P(x0, y, z0), P(x1, y, z0), P(x1, y, z1), P(x0, y, z1), uv, e);
    F.bar = (a, b, r, sides, r1) => B.bar(P(...a), P(...b), r, sides, r1);
    F.beam = (a, b, w, h, opt) => B.beam(P(...a), P(...b), w, h, opt);
    // Another frame turned about a point of this one.
    F.turn = (x, y, dyaw) => frame(P(x, y, 0), yaw + dyaw);
    return F;
  };
  const frameAt = (t, d, turn = 0) => frame(at(t, d), normalAt(t) + turn);
  return { sweep, strip, wall, rear, deck, under, side, sideBox, block, profile, frame, frameAt };
}
