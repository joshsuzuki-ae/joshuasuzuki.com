// Many placed models in one draw call. Their vertices sit in world space;
// the index list is refilled with what is in view, each at its level of
// detail.
import { THREE } from "../../../render/shared.js";

// layout: { name: [ArrayType, size, normalized] } beside position and normal.
// fill(item, src, i, v, out) writes the extra attributes of one vertex.
export function createBatch(items, layout, fill, capacity) {
  let nv = 0, niMid = 0, niAll = 0;
  for (const it of items) {
    it.lods.forEach((s, l) => { if (!l || s !== it.lods[l - 1]) nv += s.count; });
    niMid += it.lods[1].index.length; niAll += it.lods[0].index.length;
  }
  const g = new THREE.BufferGeometry();
  const P = new Float32Array(nv * 3), N = new Int8Array(nv * 4), out = {};
  for (const k in layout) out[k] = new layout[k][0](nv * layout[k][1]);
  out.position = P;
  let v = 0;
  for (const it of items) {
    const c = Math.cos(it.yaw), s = Math.sin(it.yaw), k = it.k || 1, z0 = it.z || 0;
    const done = [];
    it.ranges = it.lods.map((src, l) => {
      if (l && src === it.lods[l - 1]) return (done[l] = done[l - 1]);
      const I = (done[l] = new Uint32Array(src.index.length));
      for (let i = 0; i < I.length; i++) I[i] = v + src.index[i];
      for (let i = 0; i < src.count; i++, v++) {
        const o = i * 3, x = src.pos[o] * k, y = src.pos[o + 1] * k, nx = src.nor[o], ny = src.nor[o + 1], nz = src.nor[o + 2];
        P[v * 3] = it.x + c * x - s * y; P[v * 3 + 1] = it.y + s * x + c * y; P[v * 3 + 2] = z0 + src.pos[o + 2] * k;
        const l = 127 / (Math.hypot(nx, ny, nz) || 1);
        N[v * 4] = Math.round((c * nx - s * ny) * l); N[v * 4 + 1] = Math.round((s * nx + c * ny) * l); N[v * 4 + 2] = Math.round(nz * l);
        fill(it, src, i, v, out);
      }
      return I;
    });
    it.tris = it.ranges.map((r) => r.length / 3);
    it.lods = null;
  }
  g.setAttribute("position", new THREE.BufferAttribute(P, 3));
  g.setAttribute("normal", new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(N, 4), 3, 0, true));
  for (const k in layout) g.setAttribute(k, new THREE.BufferAttribute(out[k], layout[k][1], !!layout[k][2]));
  const cap = Math.max(3, niMid, Math.min(niAll, capacity * 3));
  const index = new THREE.BufferAttribute(new Uint32Array(cap), 1).setUsage(THREE.DynamicDrawUsage);
  g.setIndex(index);
  g.computeBoundingSphere();
  const api = {
    geometry: g, items, vertices: nv, drawn: 0,
    write() {
      let t = 0;
      for (const it of items) {
        if (it.level < 0 || it.level > 2) continue;
        const r = it.ranges[it.level];
        if (t + r.length > cap) continue;
        index.array.set(r, t); t += r.length;
      }
      api.drawn = t / 3;
      g.setDrawRange(0, t);
      index.clearUpdateRanges();
      index.addUpdateRange(0, Math.max(t, 3));
      index.needsUpdate = true;
    },
  };
  return api;
}

// Chooses levels for everything in view inside one shared budget: the
// things largest on screen are refined first.
//   items carry { at: Sphere, tris, near, mid, cut, bias, far }
export function createChooser(items, budget) {
  const frustum = new THREE.Frustum(), M = new THREE.Matrix4(), q = new THREE.Vector3(), seen = [];
  const order = (a, b) => b.px - a.px;
  const api = {
    seen, budget,
    // Returns whether anything changed.
    choose(camera) {
      frustum.setFromProjectionMatrix(M.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      const focal = 360 * camera.projectionMatrix.elements[5];
      let changed = false, used = 0;
      seen.length = 0;
      const set = (it, l) => { if (it.level !== l) { it.level = l; changed = true; } };
      for (const it of items) {
        if (it.off || !frustum.intersectsSphere(it.at)) { set(it, -1); continue; }
        const d = Math.max(0.5, -q.copy(it.at.center).applyMatrix4(camera.matrixWorldInverse).z);
        it.scale = focal / d;
        it.px = it.scale * (it.bias || 1);
        if (it.scale < (it.cut || 0)) { set(it, -1); continue; }
        it.want = it.card && it.card() && it.scale < it.far * (it.level === 3 ? 1.08 : 1) ? 3 : 2;
        if (it.want === 2) used += it.tris[2];
        seen.push(it);
      }
      seen.sort(order);
      const wantNear = (it) => it.px > it.near * (it.level === 0 ? 0.9 : 1);
      const wantMid = (it) => it.px > it.mid * (it.level === 0 || it.level === 1 ? 0.9 : 1);
      // Part of the budget is held for full detail on the closest things;
      // the rest goes to medium detail before it is spent again.
      let held = 0;
      for (const it of seen) {
        if (it.want === 3 || !wantNear(it)) continue;
        const more = it.tris[0] - it.tris[2];
        if (held + more > api.budget * 0.4 || used + more > api.budget) break;
        it.want = 0; held += more; used += more;
      }
      for (const it of seen) {
        const more = it.tris[1] - it.tris[2];
        if (it.want === 2 && wantMid(it) && used + more <= api.budget) { it.want = 1; used += more; }
      }
      for (const it of seen) {
        const more = it.tris[0] - it.tris[1];
        if (it.want === 1 && wantNear(it) && used + more <= api.budget) { it.want = 0; used += more; }
        set(it, it.want);
      }
      return changed;
    },
    all(level) { for (const it of items) it.level = it.off ? -1 : level; },
  };
  return api;
}
