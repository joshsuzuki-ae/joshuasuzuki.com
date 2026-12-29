// A small modeling kit for the sideline's props. Everything is built in a
// local frame (x forward, toward the field; y to the left; z up) and comes
// out in the layout createBuilder() uses, so it shares the stadium material.
import { THREE } from "./shared.js";

const TAU = Math.PI * 2;

export function createKit() {
  const pos = [], nor = [], col = [], fin = [], idx = [];
  let f = { c: [0.5, 0.5, 0.5], rough: 0.7, grain: 0, glow: 0, ao: 1 };
  let M = new THREE.Matrix4(), N = new THREE.Matrix3();
  const stack = [];
  const v = new THREE.Vector3(), n = new THREE.Vector3();

  function vert(x, y, z, nx, ny, nz, ao = 1) {
    v.set(x, y, z).applyMatrix4(M);
    n.set(nx, ny, nz).applyMatrix3(N).normalize();
    const g = 0.62 + 0.38 * Math.min(1, Math.max(0, v.z / 0.7));
    pos.push(v.x, v.y, v.z);
    nor.push(n.x, n.y, n.z);
    col.push(f.c[0], f.c[1], f.c[2]);
    fin.push(f.ao * ao * g, f.rough, f.grain, f.glow);
    return pos.length / 3 - 1;
  }

  const K = {
    use(c, rough = 0.6, o = {}) {
      f = { c, rough, grain: o.grain ?? 0, glow: o.glow ?? 0, ao: o.ao ?? 1 };
      return K;
    },
    // Runs fn inside a moved frame.
    at(x, y, z, yaw, fn, pitch = 0, roll = 0) {
      stack.push([M, N]);
      const L = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(roll, pitch, yaw, "ZYX")).setPosition(x, y, z);
      M = M.clone().multiply(L);
      N = new THREE.Matrix3().getNormalMatrix(M);
      fn();
      [M, N] = stack.pop();
    },
    // A grid of points rows[i][j]; normals come from the surface. Faces
    // look along (next column) x (next row).
    grid(rows, { wrap = false, flip = false, ao = () => 1 } = {}) {
      const R = rows.length, C = rows[0].length, base = pos.length / 3;
      const a = new THREE.Vector3(), b = new THREE.Vector3(), t = new THREE.Vector3(), u = new THREE.Vector3();
      for (let i = 0; i < R; i++) for (let j = 0; j < C; j++) {
        const p = rows[i][j];
        const jr = rows[i][j + 1 < C ? j + 1 : wrap ? 1 : j], jl = rows[i][j > 0 ? j - 1 : wrap ? C - 2 : j];
        const iu = rows[Math.min(R - 1, i + 1)][j], id = rows[Math.max(0, i - 1)][j];
        a.fromArray(jr).sub(b.fromArray(jl));
        u.fromArray(iu).sub(b.fromArray(id));
        t.crossVectors(a, u);
        if (t.lengthSq() < 1e-14) {
          const k = i === 0 ? 1 : i - 1, w = rows[k];
          a.fromArray(w[j + 1 < C ? j + 1 : wrap ? 1 : j]).sub(b.fromArray(w[j > 0 ? j - 1 : wrap ? C - 2 : j]));
          t.crossVectors(a, u);
          if (t.lengthSq() < 1e-14) t.set(0, 0, 1);
        }
        t.normalize();
        if (flip) t.negate();
        const s = ao(i, j, p);
        vert(p[0], p[1], p[2], t.x, t.y, t.z, s);
        if (i < R - 1 && j < C - 1) {
          const q = base + i * C + j;
          if (flip) idx.push(q, q + C + 1, q + 1, q, q + C, q + C + 1);
          else idx.push(q, q + 1, q + C + 1, q, q + C + 1, q + C);
        }
      }
    },
    quad(a, b, c, d, ao = 1) {
      const A = new THREE.Vector3(...a), U = new THREE.Vector3(...b).sub(A), W = new THREE.Vector3(...d).sub(A);
      const m = U.cross(W).normalize(), o = typeof ao === "number" ? [ao, ao, ao, ao] : ao;
      const i = vert(...a, m.x, m.y, m.z, o[0]);
      vert(...b, m.x, m.y, m.z, o[1]); vert(...c, m.x, m.y, m.z, o[2]); vert(...d, m.x, m.y, m.z, o[3]);
      idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
    },
    // A box centered on (x, y, z), `sx sy sz` in full size. `r` rounds edges
    // through the normals of one chamfer.
    box(x, y, z, sx, sy, sz, r = 0, { bottom = false, low = 1 } = {}) {
      const h = [sx / 2, sy / 2, sz / 2];
      r = Math.min(r, h[0] * 0.8, h[1] * 0.8, h[2] * 0.8);
      const occ = (zz) => low + (1 - low) * (zz / h[2] * 0.5 + 0.5);
      for (let ax = 0; ax < 3; ax++) for (const s of [1, -1]) {
        if (ax === 2 && s < 0 && !bottom) continue;
        const ua = (ax + 1) % 3, va = (ax + 2) % 3;
        const pt = (cu, cv, inner) => {
          const p = [0, 0, 0], m = [0, 0, 0];
          p[ax] = s * h[ax]; m[ax] = s;
          if (inner) { p[ua] = cu * (h[ua] - r); p[va] = cv * (h[va] - r); }
          else {
            p[ax] = s * (h[ax] - r * 0.4); p[ua] = cu * (h[ua] - r * 0.4); p[va] = cv * (h[va] - r * 0.4);
            m[ua] = cu; m[va] = cv;
          }
          return vert(x + p[0], y + p[1], z + p[2], m[0], m[1], m[2], occ(p[2]));
        };
        const cs = s > 0 ? [[-1, -1], [1, -1], [1, 1], [-1, 1]] : [[-1, -1], [-1, 1], [1, 1], [1, -1]];
        const I = cs.map(([a, b]) => pt(a, b, true));
        idx.push(I[0], I[1], I[2], I[0], I[2], I[3]);
        if (r > 0) {
          const O = cs.map(([a, b]) => pt(a, b, false));
          for (let k = 0; k < 4; k++) { const l = (k + 1) % 4; idx.push(O[k], O[l], I[l], O[k], I[l], I[k]); }
        }
      }
    },
    // A profile [[radius, height], ...] turned about z, bottom to top.
    lathe(prof, seg = 12, { sx = 1, sharp = false } = {}) {
      const ring = ([r, z]) => Array.from({ length: seg + 1 }, (_, j) => { const t = (TAU * j) / seg; return [Math.cos(t) * r * sx, Math.sin(t) * r, z]; });
      const rings = prof.map(ring), wrap = true;
      if (sharp) { for (let i = 0; i + 1 < rings.length; i++) K.grid([rings[i], rings[i + 1]], { wrap }); return; }
      K.grid(rings, { wrap });
    },
    // An upright cylinder from z0 to z1.
    cyl(x, y, z0, z1, r, seg = 12, r1 = r, cap = true) {
      const base = pos.length / 3, sl = (r - r1) / (z1 - z0 || 1);
      for (let j = 0; j <= seg; j++) {
        const t = (TAU * j) / seg, c = Math.cos(t), s = Math.sin(t);
        vert(x + c * r, y + s * r, z0, c, s, sl, 0.9); vert(x + c * r1, y + s * r1, z1, c, s, sl);
        if (j < seg) { const q = base + j * 2; idx.push(q, q + 2, q + 3, q, q + 3, q + 1); }
      }
      if (cap) K.disc(x, y, z1, r1, seg);
    },
    disc(x, y, z, r, seg = 12, down = false) {
      const d = down ? -1 : 1, c = vert(x, y, z, 0, 0, d);
      for (let j = 0; j <= seg; j++) {
        const t = (TAU * j) / seg;
        vert(x + Math.cos(t) * r, y + Math.sin(t) * r, z, 0, 0, d);
        if (j) idx.push(...(down ? [c, c + j + 1, c + j] : [c, c + j, c + j + 1]));
      }
    },
    // A tube through a list of points.
    tube(pts, r, seg = 6, { cap = false, r1 = r } = {}) {
      const P = pts.map((p) => new THREE.Vector3(...p)), base = pos.length / 3;
      const T = new THREE.Vector3(), U = new THREE.Vector3(), W = new THREE.Vector3(), m = new THREE.Vector3();
      T.subVectors(P[1], P[0]).normalize();
      U.set(Math.abs(T.z) < 0.9 ? 0 : 1, 0, Math.abs(T.z) < 0.9 ? 1 : 0).cross(T).normalize();
      P.forEach((p, i) => {
        T.subVectors(P[Math.min(P.length - 1, i + 1)], P[Math.max(0, i - 1)]).normalize();
        U.addScaledVector(T, -U.dot(T)).normalize();
        W.crossVectors(T, U);
        const rr = r + ((r1 - r) * i) / (P.length - 1);
        for (let j = 0; j <= seg; j++) {
          const t = (TAU * j) / seg;
          m.copy(U).multiplyScalar(Math.cos(t)).addScaledVector(W, Math.sin(t));
          vert(p.x + m.x * rr, p.y + m.y * rr, p.z + m.z * rr, m.x, m.y, m.z);
          if (i < P.length - 1 && j < seg) { const q = base + i * (seg + 1) + j; idx.push(q, q + 1, q + seg + 2, q, q + seg + 2, q + seg + 1); }
        }
      });
      if (cap) for (const [i, rr, d] of [[P.length - 1, r1, 1], [0, r, -1]]) {
        T.subVectors(P[d > 0 ? i : 1], P[d > 0 ? i - 1 : 0]).normalize().multiplyScalar(d);
        // Caps reuse the ring already laid so they meet it.
        const c = vert(P[i].x, P[i].y, P[i].z, T.x, T.y, T.z);
        const keep = [M, N]; M = new THREE.Matrix4(); N = new THREE.Matrix3();
        for (let j = 0; j <= seg; j++) {
          const q = (base + i * (seg + 1) + j) * 3;
          vert(pos[q], pos[q + 1], pos[q + 2], nor[c * 3], nor[c * 3 + 1], nor[c * 3 + 2]);
          if (j) idx.push(...(d > 0 ? [c, c + j, c + j + 1] : [c, c + j + 1, c + j]));
        }
        [M, N] = keep;
      }
    },
    bar(a, b, r, seg = 6, r1 = r, cap = false) { K.tube([a, b], r, seg, { r1, cap }); },
    // A ring about z.
    torus(R, r, seg = 16, side = 4) {
      const pts = Array.from({ length: seg + 1 }, (_, j) => { const t = (TAU * j) / seg; return [Math.cos(t) * R, Math.sin(t) * R, 0]; });
      K.tube(pts, r, side);
    },
    // An outline in the (x, z) plane, counter-clockwise seen from -y,
    // pushed out from y0 to y1.
    extrude(pts, y0, y1) {
      const n = pts.length;
      const en = pts.map((p, i) => { const q = pts[(i + 1) % n], dx = q[0] - p[0], dz = q[1] - p[1], l = Math.hypot(dx, dz) || 1; return [dz / l, -dx / l]; });
      for (let i = 0; i < n; i++) {
        const p = pts[i], q = pts[(i + 1) % n], e = en[i], a = en[(i + n - 1) % n], b = en[(i + 1) % n];
        const mix = (o) => (e[0] * o[0] + e[1] * o[1] > 0.7 ? [e[0] + o[0], e[1] + o[1]] : e);
        const m0 = mix(a), m1 = mix(b);
        const i0 = vert(p[0], y1, p[1], m0[0], 0, m0[1]);
        vert(q[0], y1, q[1], m1[0], 0, m1[1]); vert(q[0], y0, q[1], m1[0], 0, m1[1]); vert(p[0], y0, p[1], m0[0], 0, m0[1]);
        idx.push(i0, i0 + 1, i0 + 2, i0, i0 + 2, i0 + 3);
      }
      const tris = THREE.ShapeUtils.triangulateShape(pts.map((p) => new THREE.Vector2(p[0], p[1])), []);
      for (const [y, s] of [[y0, -1], [y1, 1]]) {
        const b = pos.length / 3;
        for (const p of pts) vert(p[0], y, p[1], 0, s, 0);
        for (const [i, j, k] of tris) idx.push(b + i, ...(s < 0 ? [b + j, b + k] : [b + k, b + j]));
      }
    },
    geometry() {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
      g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
      g.setAttribute("aFin", new THREE.Float32BufferAttribute(fin, 4));
      g.setIndex(idx);
      g.computeBoundingSphere();
      return g;
    },
  };
  return K;
}
