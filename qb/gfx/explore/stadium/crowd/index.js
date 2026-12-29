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
  maxNear: 60000,   // of which at most this many for 3D fans
  // Pixels per yard (on a 1000 px tall view) above which a fan is drawn in 3D.
  near: [90, 45],
  share: 0.5,
  lods: [0, 1],
  blend: 0, soft: 1, cull: true, look: [1, 1.15, 0.35, 0], meshAo: 1,
};

const CELL = 12;

export function createCrowd({ light, seats, theme, density = 0.93, loaded, options = {} }) {
  const o = { ...DEFAULTS, ...options };
  const { meta, lods } = loaded;
  const { people: byIdx } = populate(seats, meta, density);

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
    const thresh = 1.05 - p.zeal * 1.0;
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
    PT.set([p.sit, p.act, p.hip, p.pair, ...p.head, 0], i * 16);
    use.forEach((l, j) => { const L = lods[l], c = L.chars[p.fan]; PT.set([c.at, c.stAt, L.poseAt[i], c.nt], i * 16 + 8 + j * 4); });
  });
  const poseTex = new THREE.DataTexture(PT, 2048, 1, THREE.RGBAFormat, THREE.FloatType);
  poseTex.needsUpdate = true;

  const U = {
    ...light.U,
    tFan: { value: fanTex }, tPose: { value: poseTex }, tRect: { value: loaded.rectTex },
    tColor: { value: loaded.color }, tShade: { value: loaded.shade }, tMask: { value: loaded.mask },
    uAtlas: { value: new THREE.Vector2(meta.W, meta.H) }, uPivot: { value: meta.pivot },
    uTime: { value: 0 }, uCheer: { value: 0.1 }, uBlend: { value: o.blend }, uSoft: { value: o.soft },
    uLook: { value: new THREE.Vector4(...o.look) }, uMeshAo: { value: o.meshAo },
  };

  const group = new THREE.Group();
  group.name = "crowd";
  const batch = (geo, mat, cap, order) => {
    const attr = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, cap) * 2), 2);
    attr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute("iFan", attr);
    geo.instanceCount = 0;
    const m = new THREE.Mesh(geo, mat);
    m.frustumCulled = false; m.renderOrder = order;
    group.add(m);
    return { m, geo, attr };
  };
  const fill = (b, count) => {
    b.geo.instanceCount = count;
    b.attr.clearUpdateRanges(); b.attr.addUpdateRange(0, Math.max(2, count * 2)); b.attr.needsUpdate = true;
  };

  const ms = meshShaders();
  const nearB = use.map((l, j) => {
    const L = lods[l], g = new THREE.InstancedBufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(L.maxTri * 9), 3));
    const mat = new THREE.ShaderMaterial({ ...ms, glslVersion: THREE.GLSL3, side: THREE.DoubleSide, uniforms: { ...U, tMesh: { value: L.tex }, uLod: { value: j } } });
    return { ...batch(g, mat, 512, 3 + j * 0.1), tris: L.maxTri, at: o.near[j] };
  });
  const cg = new THREE.InstancedBufferGeometry();
  cg.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], 3));
  cg.setIndex([0, 1, 2, 0, 2, 3]);
  const cards = batch(cg, new THREE.ShaderMaterial({ ...cardShaders(meta), glslVersion: THREE.GLSL3, side: THREE.DoubleSide, alphaToCoverage: true, uniforms: U }), n, 4);

  const fr = new THREE.Frustum(), M = new THREE.Matrix4(), eye = new THREE.Vector3(), sph = new THREE.Sphere(new THREE.Vector3(), 1.5);
  const stats = { cards: 0, near: [], triangles: 0, calls: 0, ms: 0 };
  const vis = [], cand = [];
  function select(camera) {
    const t0 = performance.now();
    camera.updateMatrixWorld();
    M.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    fr.setFromProjectionMatrix(M);
    eye.setFromMatrixPosition(camera.matrixWorld);
    const zoom = camera.projectionMatrix.elements[5] * 500; // ~pixels per yard at one yard on a 1000 px tall view
    const minPx = nearB.length ? nearB[nearB.length - 1].at : Infinity;
    const reach = zoom / (minPx * 0.85);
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
          const p = people[i], d = Math.hypot(p.x - eye.x, p.y - eye.y, p.z + 1 - eye.z), px = zoom / Math.max(d, 0.5);
          if (px > minPx * 0.85) { sph.center.set(p.x, p.y, p.z + 1.1); if (fr.intersectsSphere(sph)) cand.push({ i, px }); continue; }
        }
        A[k++] = i; A[k++] = 1;
      }
    }
    let left = Math.min(o.maxNear, o.budget - k - cand.length * 2);
    cand.sort((a, b) => b.px - a.px);
    const counts = nearB.map(() => 0);
    for (const c of cand) {
      let placed = false;
      for (let j = 0; j < nearB.length; j++) {
        const b = nearB[j];
        if (c.px < b.at * (j === nearB.length - 1 ? 0.85 : 1) || (left < b.tris) || counts[j] >= 512) continue;
        if (o.share && j < nearB.length - 1 && counts[j] * b.tris >= o.maxNear * o.share) continue;
        const f = j === nearB.length - 1 || left < b.tris * 4 ? Math.min(1, (c.px / b.at - 0.85) / 0.15) : 1;
        if (f <= 0) continue;
        b.attr.array[counts[j] * 2] = c.i; b.attr.array[counts[j] * 2 + 1] = f; counts[j]++;
        left -= b.tris; placed = true;
        if (f < 1) { A[k++] = c.i; A[k++] = 1 - f; }
        break;
      }
      if (!placed) { A[k++] = c.i; A[k++] = 1; }
    }
    fill(cards, k / 2);
    nearB.forEach((b, j) => fill(b, counts[j]));
    stats.cards = k / 2; stats.near = counts;
    stats.triangles = k + nearB.reduce((s, b, j) => s + counts[j] * b.tris, 0);
    stats.calls = (k ? 1 : 0) + counts.filter(Boolean).length;
    stats.ms = performance.now() - t0;
  }
  // Chosen when drawn, so it is right for every camera, even if update() gets none.
  group.children[0].onBeforeRender = (r, s, camera) => select(camera);

  return {
    mesh: group,
    count: n,
    stats, uniforms: U, options: o,
    update(now, cheer) { U.uTime.value = now || 0; U.uCheer.value = cheer || 0; },
    setTheme,
    dispose() { for (const c of group.children) { c.geometry.dispose(); c.material.dispose(); } fanTex.dispose(); poseTex.dispose(); },
  };
}
