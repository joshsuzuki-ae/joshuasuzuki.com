// Many placed models in one draw call. Their vertices sit in world space;
// the index list is refilled with what is in view, each at its level of
// detail.
import { THREE } from "../render/shared.js";

const FADE_TIME = 0.35, FADE_ROOM = 24000; // seconds; triangles during fades

// layout: { name: [ArrayType, size, normalized] } beside position and normal.
// fill(item, src, i, v, out, level) writes the extra attributes of a vertex.
export function createBatch(items, layout, fill, capacity) {
  let nv = 0, niMid = 0, niAll = 0;
  for (const it of items) {
    it.lods.forEach((s, l) => { if (!l || s !== it.lods[l - 1]) nv += s.count; });
    niMid += it.lods[1].index.length; niAll += it.lods[0].index.length;
  }
  const g = new THREE.BufferGeometry();
  const P = new Float32Array(nv * 3);
  let N = new Int8Array(nv * 4), out = {};
  for (const k in layout) out[k] = new layout[k][0](nv * layout[k][1]);
  out.position = P;
  let v = 0;
  for (const it of items) {
    const c = Math.cos(it.yaw), s = Math.sin(it.yaw), k = it.k || 1, z0 = it.z || 0;
    const done = [];
    it.ranges = it.lods.map((src, l) => {
      if (l && src === it.lods[l - 1]) return (done[l] = done[l - 1]);
      if (!l) it.first = v;
      it.last = v + src.count;
      const I = (done[l] = new Uint32Array(src.index.length));
      for (let i = 0; i < I.length; i++) I[i] = v + src.index[i];
      for (let i = 0; i < src.count; i++, v++) {
        const o = i * 3, x = src.pos[o] * k, y = src.pos[o + 1] * k, nx = src.nor[o], ny = src.nor[o + 1], nz = src.nor[o + 2];
        P[v * 3] = it.x + c * x - s * y; P[v * 3 + 1] = it.y + s * x + c * y; P[v * 3 + 2] = z0 + src.pos[o + 2] * k;
        const n = 127 / (Math.hypot(nx, ny, nz) || 1);
        N[v * 4] = Math.round((c * nx - s * ny) * n); N[v * 4 + 1] = Math.round((s * nx + c * ny) * n); N[v * 4 + 2] = Math.round(nz * n);
        fill(it, src, i, v, out, l);
      }
      return I;
    });
    it.tris = it.ranges.map((r) => r.length / 3);
    it.lods = null;
  }
  g.setAttribute("position", new THREE.BufferAttribute(P, 3));
  g.setAttribute("normal", new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(N, 4), 3, 0, true));
  for (const k in layout) g.setAttribute(k, new THREE.BufferAttribute(out[k], layout[k][1], !!layout[k][2]));
  N = out = null; // only the geometry holds on to them from here
  const cap = Math.max(niMid, Math.min(niAll, capacity * 3));
  g.computeBoundingSphere();
  // Things caught between two levels draw both in a pass of their own, so
  // the main pass never has to discard pixels.
  const fg = new THREE.BufferGeometry();
  for (const k in g.attributes) fg.setAttribute(k, g.attributes[k]);
  fg.boundingSphere = g.boundingSphere;
  const list = (geo, cap) => {
    const index = new THREE.BufferAttribute(new Uint32Array(Math.max(3, cap)), 1).setUsage(THREE.DynamicDrawUsage);
    geo.setIndex(index);
    geo.setDrawRange(0, 0);
    const L = {
      t: 0,
      fits: (n) => L.t + n <= cap,
      put(r) {
        // { src, at }: a model's own indices, moved to where it stands.
        if (r.src) { const I = index.array, S = r.src, o = r.at; for (let i = 0, t = L.t; i < S.length; i++) I[t + i] = o + S[i]; }
        else index.array.set(r, L.t);
        L.t += r.length;
      },
      done() {
        geo.setDrawRange(0, L.t);
        index.clearUpdateRanges();
        index.addUpdateRange(0, Math.max(L.t, 3));
        index.needsUpdate = true;
        return L.t / 3;
      },
    };
    return L;
  };
  const main = list(g, cap), both = list(fg, FADE_ROOM * 3);
  const api = {
    geometry: g, fading: fg, items, vertices: nv, drawn: 0, faded: 0,
    // Slides one placed thing along the field.
    slide(it, dy) {
      for (let i = it.first; i < it.last; i++) P[i * 3 + 1] += dy;
      const a = g.attributes.position;
      a.addUpdateRange(it.first * 3, (it.last - it.first) * 3);
      a.needsUpdate = true;
    },
    // `bake` leaves out what shades itself.
    write(bake = false) {
      main.t = both.t = 0;
      for (const it of items) {
        if (it.level < 0 || (bake && it.ownShade)) continue;
        const r = it.ranges[it.level];
        if (it.from >= 0) {
          const o = it.ranges[it.from];
          if (both.fits(r.length + o.length)) { both.put(r); both.put(o); continue; }
          it.from = -1;
        }
        if (main.fits(r.length)) main.put(r);
      }
      api.faded = both.done();
      api.drawn = main.done() + api.faded;
    },
  };
  return api;
}

// Moves an item toward the level the chooser settled on, by a short
// crossfade when `smooth`. Returns whether its drawn ranges changed.
export function settle(it, dt, smooth) {
  if (it.from >= 0) {
    it.fade += dt / FADE_TIME;
    if (smooth && it.fade < 1 && it.want >= 0) return false;
    it.level = it.to; it.from = -1;
    if (it.want === it.level) return true;
  }
  if (it.want === it.level) return false;
  const a = it.level, b = it.want;
  it.from = -1;
  if (smooth && a >= 0 && b >= 0 && it.ranges[a] !== it.ranges[b]) {
    it.from = a; it.to = b; it.fade = 0;
  }
  it.level = b;
  return true;
}

// Chooses levels for everything in view inside one shared budget: the
// things largest on screen are refined first. The answer lands in `want`.
//   items carry { at: Sphere, tris, near, mid, cut, bias }
export function createChooser(items, budget) {
  const frustum = new THREE.Frustum(), M = new THREE.Matrix4(), q = new THREE.Vector3(), seen = [];
  const order = (a, b) => b.rank - a.rank;
  const api = {
    seen, budget, reach: 1, // above 1, detail is kept for nearer things
    choose(camera) {
      frustum.setFromProjectionMatrix(M.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      const focal = 360 * camera.projectionMatrix.elements[5];
      let used = 0;
      seen.length = 0;
      for (const it of items) {
        const was = it.level;
        // `away` keeps a thing out of view only; the shade bake still has it.
        if (it.off || it.away || !frustum.intersectsSphere(it.at)) { it.want = -1; continue; }
        const d = Math.max(0.5, -q.copy(it.at.center).applyMatrix4(camera.matrixWorldInverse).z);
        it.scale = focal / d;
        it.px = (it.scale * (it.bias || 1)) / api.reach;
        if (it.scale < (it.cut || 0) * api.reach * (was === -1 ? 1.1 : 0.8)) { it.want = -1; continue; }
        // What already holds detail keeps its place in line a little longer.
        it.rank = it.px * (was === 0 ? 1.5 : was === 1 ? 1.3 : 1);
        it.want = 2;
        used += it.tris[2];
        seen.push(it);
      }
      seen.sort(order);
      const wantNear = (it) => it.px > it.near * (it.level === 0 ? 0.85 : 1);
      const wantMid = (it) => it.px > it.mid * (it.level === 0 || it.level === 1 ? 0.85 : 1);
      // Part of the budget is held for full detail on the closest things;
      // the rest goes to medium detail before it is spent again.
      let held = 0;
      for (const it of seen) {
        if (!wantNear(it)) continue;
        const more = it.tris[0] - it.tris[2];
        if (held + more > api.budget * 0.35 || used + more > api.budget) break;
        it.want = 0; held += more; used += more;
      }
      for (const it of seen) {
        const more = it.tris[1] - it.tris[2];
        if (it.want === 2 && wantMid(it) && used + more <= api.budget) { it.want = 1; used += more; }
      }
      for (const it of seen) {
        const more = it.tris[0] - it.tris[1];
        if (it.want === 1 && wantNear(it) && used + more <= api.budget) { it.want = 0; used += more; }
      }
    },
    all(level) { for (const it of items) { it.level = it.want = it.off ? -1 : level; it.from = -1; } },
  };
  return api;
}
