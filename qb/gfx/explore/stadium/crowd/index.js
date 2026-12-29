// A stadium crowd of impostor cards baked in Blender from clothed
// MakeHuman people, with matching 3D bodies for the fans nearest the eye.
// Every frame only the fans in view are drawn; what that saves pays for
// the 3D bodies.
import { THREE } from "../../../render/shared.js";
import { loadCrowd } from "./load.js";
import { populate, palette, colorsOf } from "./seating.js";
import { cardShaders, meshShaders } from "./shaders.js";

export { loadCrowd };

export const DEFAULTS = {
  budget: 140000,   // triangles in a view
  maxNear: 90000,   // of which at most this many for 3D fans
  // Pixels per yard (on a 1000 px tall view) above which a fan is drawn at each 3D level.
  near: [110, 30],
  share: 0.45,      // most of maxNear that the finest level may take
  fade: 0,          // width of a dithered crossfade, as a share of that size
  lods: [0, 1],
  mode: "warp",     // how arms move on cards: "warp", "flip" or "still"
  blend: false, soft: 1, cull: true,
  look: [1, 1.2, 0.4, 0], meshAo: 1, project: [1, 0.5],
};

const CELL = 12;
// A fan already in 3D keeps its body a little longer, so nobody flickers on the edge.
const HOLD = 0.05;

export function createCrowd({ light, seats, theme, density = 0.93, loaded, options = {} }) {
  const o = { ...DEFAULTS, ...options };
  const { meta, lods } = loaded;
  const byIdx = populate(seats || [], meta, density ?? 0.93);

  // Ordered by grid cell so culling touches few fans.
  const cellsBy = new Map();
  for (const p of byIdx) {
    if (!p) continue;
    const k = `${Math.floor(p.x / CELL)},${Math.floor(p.y / CELL)},${Math.floor(p.z / 8)}`;
    let l = cellsBy.get(k); if (!l) cellsBy.set(k, (l = [])); l.push(p);
  }
  const people = [], cells = [];
  for (const l of cellsBy.values()) {
    const box = new THREE.Box3();
    for (const p of l) { box.expandByPoint(new THREE.Vector3(p.x, p.y, p.z)); box.expandByPoint(new THREE.Vector3(p.x, p.y, p.z + 2.6)); }
    box.expandByScalar(1);
    cells.push({ box, sph: box.getBoundingSphere(new THREE.Sphere()), a: people.length, b: people.length + l.length });
    people.push(...l);
  }
  const n = people.length;

  const rows = Math.max(1, Math.ceil((n * 6) / 2048));
  const F = new Float32Array(rows * 2048 * 4);
  people.forEach((p, i) => {
    const q = i * 24;
    const thresh = 1.1 - p.zeal * 0.92;
    F.set([p.x, p.y, p.z, p.yaw, p.pose, p.act, p.seed, p.mirror ? -p.scale : p.scale,
      p.sun ?? -1, thresh, p.terrace ? 0 : 0.3, p.seatYaw,
      0, 0, 0, p.crowdF, 0, 0, 0, p.sides,
      ...(p.amb ? [p.amb[0] ?? p.amb.x, p.amb[1] ?? p.amb.y, p.amb[2] ?? p.amb.z, 1] : [p.sky, 0, 0, 0])], q);
  });
  const fanTex = new THREE.DataTexture(F, 2048, rows, THREE.RGBAFormat, THREE.FloatType);
  const setTheme = (t) => {
    const pal = palette(t);
    people.forEach((p, i) => { const [a, b] = colorsOf(p, pal); F.set(a, i * 24 + 12); F.set(b, i * 24 + 16); });
    fanTex.needsUpdate = true;
  };
  setTheme(theme);

  const use = o.lods.filter((l) => lods[l]).slice(0, 2);
  const PT = new Float32Array(2048 * 4);
  meta.poses.forEach((p, i) => {
    PT.set([p.sit, p.act, p.hip, p.pair, ...p.head, 0], i * 32);
    if (p.warp) PT.set(p.warp, i * 32 + 16);
    use.forEach((l, j) => { const L = lods[l], c = L.chars[p.fan]; PT.set([c.at, c.stAt, L.poseAt[i], c.nt], i * 32 + 8 + j * 4); PT[i * 32 + 24 + j] = L.visAt[i] ?? 0; });
  });
  const poseTex = new THREE.DataTexture(PT, 2048, 1, THREE.RGBAFormat, THREE.FloatType);
  poseTex.needsUpdate = true;

  const U = {
    ...light.U,
    tFan: { value: fanTex }, tPose: { value: poseTex }, tRect: { value: loaded.rectTex },
    tColor: { value: loaded.color }, tShade: { value: loaded.shade }, tMask: { value: loaded.mask },
    uAtlas: { value: new THREE.Vector2(meta.W, meta.H) }, uPivot: { value: meta.pivot },
    uTime: { value: 0 }, uCheer: { value: 0.1 }, uViewH: { value: 1000 }, uProj: { value: new THREE.Vector2(...o.project) }, uSoft: { value: o.soft },
    uLook: { value: new THREE.Vector4(...o.look) }, uMeshAo: { value: o.meshAo },
  };

  const group = new THREE.Group();
  group.name = "crowd";
  // The list of fans to draw lives in a texture: three.js uploads textures
  // after onBeforeRender and attributes before it.
  const batch = (geo, shaders, extra, cap, order, opts = {}) => {
    const rows = Math.ceil(Math.max(1, cap) / 2048);
    const attr = { array: new Float32Array(rows * 2048 * 2) };
    const tex = new THREE.DataTexture(attr.array, 2048, rows, THREE.RGFormat, THREE.FloatType);
    tex.needsUpdate = true;
    const mat = new THREE.ShaderMaterial({ ...shaders, glslVersion: THREE.GLSL3, side: THREE.DoubleSide, ...opts, uniforms: { ...U, ...extra, tList: { value: tex } } });
    geo.instanceCount = 0;
    const m = new THREE.Mesh(geo, mat);
    m.frustumCulled = false; m.renderOrder = order;
    group.add(m);
    return { m, geo, attr, tex };
  };
  const fill = (b, count) => { b.geo.instanceCount = count; if (count) b.tex.needsUpdate = true; };

  const ms = meshShaders(meta);
  const nearB = use.map((l, j) => {
    const L = lods[l], g = new THREE.InstancedBufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(L.maxTri * 9), 3));
    return { ...batch(g, ms, { tMesh: { value: L.tex }, uLod: { value: j } }, 512, 3 + j * 0.1), tris: L.maxTri, at: o.near[j] };
  });
  const cg = new THREE.InstancedBufferGeometry();
  cg.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], 3));
  cg.setIndex([0, 1, 2, 0, 2, 3]);
  const cards = batch(cg, cardShaders(meta, o), {}, n, 4, { alphaToCoverage: true });

  const fr = new THREE.Frustum(), M = new THREE.Matrix4(), eye = new THREE.Vector3(), sph = new THREE.Sphere(new THREE.Vector3(), 1.5);
  const stats = { cards: 0, near: [], triangles: 0, calls: 0, ms: 0 };
  const vis = [], cand = [], held = new Uint8Array(n);
  const size = new THREE.Vector4();
  function select(camera) {
    const t0 = performance.now();
    camera.updateMatrixWorld();
    M.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    fr.setFromProjectionMatrix(M);
    eye.setFromMatrixPosition(camera.matrixWorld);
    const zoom = camera.projectionMatrix.elements[5] * 500; // ~pixels per yard at one yard on a 1000 px tall view
    const minPx = nearB.length ? nearB[nearB.length - 1].at : Infinity;
    const reach = zoom / (minPx * (1 - HOLD));
    vis.length = 0; cand.length = 0;
    for (const c of cells) {
      c.d = c.sph.center.distanceTo(eye);
      if (!o.cull || fr.intersectsBox(c.box)) vis.push(c);
    }
    vis.sort((a, b) => a.d - b.d);
    const A = cards.attr.array; let k = 0;
    for (const c of vis) {
      const close = c.d - c.sph.radius < reach;
      for (let i = c.a; i < c.b; i++) {
        if (close) {
          const p = people[i], d = Math.hypot(p.x - eye.x, p.y - eye.y, p.z + 1 - eye.z), px = (zoom / Math.max(d, 0.5)) * (held[i] && !o.fade ? 1 + HOLD : 1);
          held[i] = 0;
          if (px > minPx) { sph.center.set(p.x, p.y, p.z + 1.1); if (fr.intersectsSphere(sph)) cand.push({ i, px }); continue; }
        }
        A[k++] = i; A[k++] = 1;
      }
    }
    const room = Math.max(0, Math.min(o.maxNear, o.budget - k - cand.length * 2));
    cand.sort((a, b) => b.px - a.px);
    // How many fans each level can hold, nearest first.
    const counts = nearB.map(() => 0), FADE = o.fade;
    let left = room, at = 0;
    nearB.forEach((b, j) => {
      const last = j === nearB.length - 1;
      const cap = Math.min(512, Math.floor((last ? left : Math.min(left, room * o.share)) / b.tris));
      if (last) {
        // Fade across the edge of reach, whether set by size or by budget.
        const edge = Math.max(b.at, cap < cand.length - at ? (cand[at + cap]?.px ?? 0) : 0);
        for (let i = 0; i < cap && at < cand.length; i++, at++) {
          const c = cand[at], f = FADE > 0 ? Math.min(1, (c.px - edge) / (edge * FADE)) : 1;
          if (f <= 0.02) { A[k++] = c.i; A[k++] = 1; continue; }
          held[c.i] = 1; b.attr.array[counts[j] * 2] = c.i; b.attr.array[counts[j] * 2 + 1] = f; counts[j]++;
          left -= b.tris;
          if (f < 1) { A[k++] = c.i; A[k++] = 1 - f; }
        }
      } else {
        for (let i = 0; i < cap && at < cand.length && cand[at].px >= nearB[j].at; i++, at++) {
          held[cand[at].i] = 1; b.attr.array[counts[j] * 2] = cand[at].i; b.attr.array[counts[j] * 2 + 1] = 1; counts[j]++;
          left -= b.tris;
        }
      }
    });
    for (; at < cand.length; at++) { A[k++] = cand[at].i; A[k++] = 1; }
    fill(cards, k / 2);
    nearB.forEach((b, j) => fill(b, counts[j]));
    stats.cards = k / 2; stats.near = counts;
    stats.triangles = k + nearB.reduce((s, b, j) => s + counts[j] * b.tris, 0);
    stats.calls = (k ? 1 : 0) + counts.filter(Boolean).length;
    stats.ms = performance.now() - t0;
  }
  // Chosen when drawn, so it is right for every camera, even if update() gets none.
  group.children[0].onBeforeRender = (r, s, camera) => { U.uViewH.value = r.getCurrentViewport(size).w || 1000; select(camera); };

  return {
    mesh: group,
    count: n,
    stats, uniforms: U, options: o,
    update(now, cheer) { U.uTime.value = now || 0; U.uCheer.value = cheer || 0; },
    setTheme,
    dispose() { for (const c of group.children) { c.geometry.dispose(); c.material.dispose(); } fanTex.dispose(); poseTex.dispose(); for (const b of [cards, ...nearB]) b.tex.dispose(); },
  };
}
