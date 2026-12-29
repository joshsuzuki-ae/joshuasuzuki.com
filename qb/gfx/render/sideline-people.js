// The people along the sideline. assets/sideline/people.bin holds a set
// of bodies at three levels of detail and the bone transforms of each
// frozen pose; people.webp holds their shading and masks for hair, brows
// and stripes. All of them are drawn in one call: before each frame the
// index list is refilled with whoever is in view, each at the level of
// detail its size on screen calls for, inside a triangle budget.
import { THREE } from "./shared.js";

// Slots, in the order the bake wrote them.
const SLOT = { skin: 0, top: 1, pants: 2, hair: 3, shoes: 4, hat: 5, white: 6, dark: 7, top2: 8, top3: 9, trim: 10, ptrim: 11, socks: 12, helmet: 13, stripe: 14, mask: 15, sleeve: 16, glove: 17, helmet2: 18 };
const ROUGH = [0.55, 0.82, 0.7, 0.75, 0.5, 0.8, 0.45, 0.45, 0.85, 0.8, 0.8, 0.65, 0.9, 0.3, 0.3, 0.4, 0.75, 0.6, 0.3];
const FIXED = { 6: [0.62, 0.62, 0.6], 7: [0.022, 0.022, 0.026] };

const url = (name) => new URL(`./assets/sideline/${name}`, import.meta.url).href;

export async function loadSidelineAssets() {
  const [buf, map] = await Promise.all([
    fetch(url("people.bin")).then((r) => {
      if (!r.ok) throw new Error(`could not load sideline people: ${r.status}`);
      return r.arrayBuffer();
    }),
    new THREE.TextureLoader().loadAsync(url("people.webp")),
  ]);
  map.flipY = false;
  map.colorSpace = THREE.NoColorSpace;
  map.anisotropy = 4;
  const n = new DataView(buf).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n)));
  const V = head.nv;
  let at = 4 + n;
  const take = (T, count) => {
    const a = new T(buf, at, count);
    at += count * T.BYTES_PER_ELEMENT;
    return a;
  };
  const mats = take(Float32Array, head.nm), pos = take(Int16Array, V * 3), uv = take(Uint16Array, V * 2), idx = take(Uint16Array, head.ni);
  const nor = take(Int8Array, V * 3), cl = take(Uint8Array, V * 3), J = take(Uint8Array, V * 3), W = take(Uint8Array, V * 3);
  return { figs: head.figs, meshes: head.meshes, map, mats, pos, uv, idx, nor, cl, J, W };
}

// Lines on a 720-line picture, per yard, above which a level is used.
const NEAR = 90, MID = 28;

const enc = (c) => Math.min(255, Math.round(Math.sqrt(Math.max(0, c)) * 255));

// One mesh for a list of [{ fig, x, y, z, yaw, k, colors }]. At most
// about `budget` triangles are drawn at once.
export function createPeople(d, list, light, budget = 70000) {
  const ranges = (p, l) => d.figs[p.fig].m.map((m) => d.meshes[m][l]);
  let nv = 0, ni0 = 0, ni1 = 0;
  for (const p of list) for (let l = 0; l < 3; l++) for (const r of ranges(p, l)) {
    nv += r[1];
    if (l === 0) ni0 += r[3];
    if (l === 1) ni1 += r[3];
  }
  const ni = Math.max(3, ni1, Math.min(ni0, budget * 3));
  const P = new Float32Array(nv * 3), N = new Int8Array(nv * 4), UV = new Uint16Array(nv * 2), C = new Uint8Array(nv * 4), A = new Uint8Array(nv * 4);
  const m = d.mats;
  let v = 0;
  const figs = list.map((p) => {
    const f = d.figs[p.fig], c = Math.cos(p.yaw), s = Math.sin(p.yaw), k = (p.k || 1) * f.k, z0 = p.z || 0;
    const named = [];
    for (const key in p.colors) named[SLOT[key]] = p.colors[key];
    const pal = ROUGH.map((_, i) => (named[i] || FIXED[i] || named[1]).map(enc));
    const levels = [0, 1, 2].map((l) => {
      const rs = ranges(p, l), I = new Uint32Array(rs.reduce((a, r) => a + r[3], 0));
      let t = 0;
      for (const [v0, vc, i0, ic] of rs) {
        for (let i = 0; i < ic; i++) I[t++] = v + d.idx[i0 + i];
        for (let i = v0; i < v0 + vc; i++, v++) {
          const a = i * 3, x = d.pos[a] / 8000, y = d.pos[a + 1] / 8000, z = d.pos[a + 2] / 8000, nx = d.nor[a], ny = d.nor[a + 1], nz = d.nor[a + 2];
          let X = 0, Y = 0, Z = 0, NX = 0, NY = 0, NZ = 0;
          for (let j = a; j < a + 3; j++) {
            const w = d.W[j] / 255;
            if (!w) continue;
            const o = (f.b + d.J[j]) * 12;
            X += w * (m[o] * x + m[o + 1] * y + m[o + 2] * z + m[o + 3]);
            Y += w * (m[o + 4] * x + m[o + 5] * y + m[o + 6] * z + m[o + 7]);
            Z += w * (m[o + 8] * x + m[o + 9] * y + m[o + 10] * z + m[o + 11]);
            NX += w * (m[o] * nx + m[o + 1] * ny + m[o + 2] * nz);
            NY += w * (m[o + 4] * nx + m[o + 5] * ny + m[o + 6] * nz);
            NZ += w * (m[o + 8] * nx + m[o + 9] * ny + m[o + 10] * nz);
          }
          X *= k; Y *= k; Z *= k;
          const b = v * 3, e = v * 4;
          P[b] = p.x + c * X - s * Y; P[b + 1] = p.y + s * X + c * Y; P[b + 2] = Z + z0;
          const len = 127 / (Math.hypot(NX, NY, NZ) || 1);
          N[e] = Math.round((c * NX - s * NY) * len); N[e + 1] = Math.round((s * NX + c * NY) * len); N[e + 2] = Math.round(NZ * len);
          UV[v * 2] = d.uv[i * 2]; UV[v * 2 + 1] = d.uv[i * 2 + 1];
          const s0 = d.cl[a], c0 = pal[s0], c1 = pal[d.cl[a + 1]];
          const ground = z0 ? 1 : 0.75 + 0.25 * Math.min(1, Math.max(0, Z / 0.8));
          C[e] = c0[0]; C[e + 1] = c0[1]; C[e + 2] = c0[2]; C[e + 3] = Math.min(255, Math.round(d.cl[a + 2] * ground));
          A[e] = c1[0]; A[e + 1] = c1[1]; A[e + 2] = c1[2]; A[e + 3] = Math.round(ROUGH[s0] * 255);
        }
      }
      return I;
    });
    const at = new THREE.Sphere(new THREE.Vector3(p.x, p.y, z0 + (z0 ? 0.15 : 1)), z0 ? 0.4 : 1.6);
    return { at, levels, level: 1, px: 0, seen: true };
  });

  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(P, 3));
  g.setAttribute("normal", new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(N, 4), 3, 0, true));
  g.setAttribute("aUv", new THREE.BufferAttribute(UV, 2, true));
  g.setAttribute("aCol", new THREE.BufferAttribute(C, 4, true));
  g.setAttribute("aAlt", new THREE.BufferAttribute(A, 4, true));
  const index = new THREE.BufferAttribute(new Uint32Array(ni), 1).setUsage(THREE.DynamicDrawUsage);
  g.setIndex(index);
  g.computeBoundingSphere();

  const material = light.std({ roughness: 0.8, side: THREE.DoubleSide }, {
    tag: "sideline-people",
    uniforms: { tPeople: { value: d.map } },
    vPars: "attribute vec2 aUv; attribute vec4 aCol, aAlt; varying vec2 vPUv; varying vec4 vPCol, vPAlt;",
    vMain: "vPUv = aUv; vPCol = vec4(aCol.rgb * aCol.rgb, aCol.a * 1.4167); vPAlt = vec4(aAlt.rgb * aAlt.rgb, aAlt.a);",
    fPars: "uniform sampler2D tPeople; varying vec2 vPUv; varying vec4 vPCol, vPAlt;",
    // Part of the baked shading darkens the albedo so it holds in the sun.
    color: `vec2 pd = texture2D(tPeople, vPUv).rg;
      float pshade = vPCol.a * pd.g * 1.25;
      diffuseColor.rgb = mix(vPCol.rgb, vPAlt.rgb, pd.r) * (0.4 + 0.6 * pshade);`,
    surface: "gxAo = clamp(pshade, 0.0, 1.0); roughnessFactor = vPAlt.a;",
  });

  const mesh = new THREE.Mesh(g, material);
  mesh.frustumCulled = false;
  const fill = () => {
    let t = 0;
    for (const f of figs) if (f.seen) {
      index.array.set(f.levels[f.level], t);
      t += f.levels[f.level].length;
    }
    g.setDrawRange(0, t);
    index.clearUpdateRanges();
    index.addUpdateRange(0, Math.max(t, 1));
    index.needsUpdate = true;
  };
  // The shadow bake, through an orthographic camera, sees everyone.
  const everyone = () => {
    for (const f of figs) { f.seen = true; f.level = 1; }
    fill();
  };
  everyone();

  const frustum = new THREE.Frustum(), M = new THREE.Matrix4(), q = new THREE.Vector3(), seen = [];
  const largest = (a, b) => b.px - a.px;
  mesh.onBeforeRender = (renderer, scene, camera) => {
    if (!camera.isPerspectiveCamera) return everyone();
    frustum.setFromProjectionMatrix(M.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const focal = 360 * camera.projectionMatrix.elements[5];
    let dirty = false, used = 0;
    seen.length = 0;
    for (const f of figs) {
      const vis = frustum.intersectsSphere(f.at);
      if (vis !== f.seen) { f.seen = vis; dirty = true; }
      if (!vis) continue;
      f.px = focal / Math.max(0.5, -q.copy(f.at.center).applyMatrix4(camera.matrixWorldInverse).z);
      used += f.levels[2].length / 3;
      seen.push(f);
    }
    // The largest on screen get the detail first.
    seen.sort(largest);
    for (const f of seen) {
      const c0 = f.levels[0].length / 3, c1 = f.levels[1].length / 3, c2 = f.levels[2].length / 3;
      let l = 2;
      if (f.px > NEAR * (f.level === 0 ? 0.9 : 1) && used + c0 - c2 <= budget) l = 0;
      else if (f.px > MID * (f.level < 2 ? 0.9 : 1) && used + c1 - c2 <= budget) l = 1;
      used += (l === 0 ? c0 : l === 1 ? c1 : c2) - c2;
      if (l !== f.level) { f.level = l; dirty = true; }
    }
    if (dirty) fill();
  };
  return mesh;
}
