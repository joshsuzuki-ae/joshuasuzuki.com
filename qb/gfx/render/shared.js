// What every part of the prototype renderer shares: three.js, the one seam
// to the current game's modules, a small seeded generator and geometry
// building.
import * as THREE from "../../js/gameday/vendor/three.module.min.js";
import { FIELD_WIDTH, CENTER_X, HASH_LEFT, HASH_RIGHT } from "../../js/sim/field.js";

THREE.Object3D.DEFAULT_UP.set(0, 0, 1);

export { THREE, FIELD_WIDTH, CENTER_X, HASH_LEFT, HASH_RIGHT };
export const MID_Y = 50;

// Layers: 0 is seen, 1 casts into the players' live shadow map (the
// stand-in players' SHADOW_LAYER), 2 casts into the stadium's baked one.
export const LIVE_SHADOW = 1;
export const BAKED_SHADOW = 2;

// Repeatable numbers for set dressing.
export function dice(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const lin = (hex, k = 1) => {
  const c = new THREE.Color(hex);
  return [c.r * k, c.g * k, c.b * k];
};
export const mix3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

// Collects quads into one geometry. Each corner carries a color, an
// occlusion and a finish (roughness, grain, glow).
export function createBuilder() {
  const pos = [];
  const nor = [];
  const col = [];
  const fin = [];
  const idx = [];
  let state = { c: [0.5, 0.5, 0.5], rough: 0.8, grain: 0.5, glow: 0 };
  const corner = (p, n, ao, c, f) => {
    pos.push(p[0], p[1], p[2]);
    nor.push(n[0], n[1], n[2]);
    col.push(c[0], c[1], c[2]);
    fin.push(ao, f.rough, f.grain, f.glow);
  };
  const api = {
    use(c, o = {}) {
      state = { c: typeof c === "string" ? lin(c) : c, rough: o.rough ?? 0.8, grain: o.grain ?? 0.5, glow: o.glow ?? 0 };
      return api;
    },
    // Corners counter-clockwise seen from the front.
    quad(a, b, c, d, ao = [1, 1, 1, 1], f = state) {
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
      const vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz) || 1;
      const n = [nx / l, ny / l, nz / l];
      const i = pos.length / 3;
      const occ = typeof ao === "number" ? [ao, ao, ao, ao] : ao;
      corner(a, n, occ[0], f.c, f);
      corner(b, n, occ[1], f.c, f);
      corner(c, n, occ[2], f.c, f);
      corner(d, n, occ[3], f.c, f);
      idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
    },
    // A box about (x, y) from z0 to z1, `w` along `yaw` and `d` across it.
    box(x, y, z0, z1, w, d, yaw = 0, low = 0.6, f = state) {
      const cx = Math.cos(yaw), cy = Math.sin(yaw);
      const P = (u, v, z) => [x + (cx * u * w - cy * v * d) / 2, y + (cy * u * w + cx * v * d) / 2, z];
      const k = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
      for (let i = 0; i < 4; i++) {
        const [a, b] = [k[i], k[(i + 1) % 4]];
        api.quad(P(a[0], a[1], z0), P(b[0], b[1], z0), P(b[0], b[1], z1), P(a[0], a[1], z1), [low, low, 1, 1], f);
      }
      api.quad(P(-1, -1, z1), P(1, -1, z1), P(1, 1, z1), P(-1, 1, z1), 1, f);
      if (z0 > 0.05) api.quad(P(-1, 1, z0), P(1, 1, z0), P(1, -1, z0), P(-1, -1, z0), low, f);
    },
    // A round bar from a to b.
    bar(a, b, r, sides = 8, r1 = r, f = state) {
      const A = new THREE.Vector3(...a), D = new THREE.Vector3(...b).sub(A);
      const len = D.length();
      if (len < 1e-5) return;
      D.divideScalar(len);
      const U = new THREE.Vector3(Math.abs(D.z) < 0.9 ? 0 : 1, 0, Math.abs(D.z) < 0.9 ? 1 : 0).cross(D).normalize();
      const V = new THREE.Vector3().crossVectors(D, U);
      const i0 = pos.length / 3;
      const N = new THREE.Vector3();
      for (let s = 0; s <= sides; s++) {
        const t = (s / sides) * Math.PI * 2;
        N.copy(U).multiplyScalar(Math.cos(t)).addScaledVector(V, Math.sin(t));
        const n = [N.x, N.y, N.z];
        corner([a[0] + N.x * r, a[1] + N.y * r, a[2] + N.z * r], n, 1, f.c, f);
        corner([b[0] + N.x * r1, b[1] + N.y * r1, b[2] + N.z * r1], n, 1, f.c, f);
        if (s < sides) {
          const i = i0 + s * 2;
          idx.push(i, i + 2, i + 3, i, i + 3, i + 1);
        }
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
  return api;
}
