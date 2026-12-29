// A stadium crowd of impostor cards baked in Blender from clothed
// MakeHuman people, with matching 3D bodies for the fans nearest the eye.
// Every frame only the fans in view are drawn; what that saves pays for
// the 3D bodies.
import { THREE } from "../../../render/shared.js";
import { loadCrowd } from "./load.js";
import { populate, palette, colorsOf } from "./seating.js";
import { cardShaders, meshShaders, HIST } from "./shaders.js";

export { loadCrowd };

export const DEFAULTS = {
  budget: 140000,   // triangles in a view
  maxNear: 90000,   // of which at most this many for 3D fans
  // Pixels per yard (on a 1000 px tall view) above which a fan is drawn at each 3D level.
  near: [120, 60],
  share: 0.5,      // most of maxNear that the finest level may take
  fade: 0,          // width of a dithered crossfade, as a share of that size
  lods: [0, 1],
  mode: "warp",     // how arms move on cards: "warp", "flip" or "still"
  blend: 0.16,      // half width of the crossfade between baked views (0 = hard switch)
  rise: 0.7,        // seconds a fan takes to change pose (0 = at once)
  soft: 1, calm: 1, cull: true,
  look: [1, 1.3, 0.4, 0.92], meshAo: 1, swing: 1,
  cardGain: 0.87,   // brings the cards' brightness level with the 3D fans'
  // Baked light per seat: what the brightest seats get, as a share of
  // uSkyAvg, and how much of the difference between seats is kept.
  amb: [1.0, 0.45],
};

const lum = (a) => 0.3 * a[0] + 0.6 * a[1] + 0.1 * a[2];

/** Baked bounce light is dimmer than the light the rest of the scene is
 *  tuned for. Scale it so open seats match that light, and lift the dim
 *  ones so fans in deep shade stay readable. Returns one [r, g, b] per
 *  person, to be multiplied by the brightness of uSkyAvg. */
function ambients(people, [top, keep]) {
  const raw = people.map((p) => (p.amb ? [p.amb[0] ?? p.amb.x, p.amb[1] ?? p.amb.y, p.amb[2] ?? p.amb.z].map((v) => Math.max(0, v || 0)) : null));
  const ls = raw.filter(Boolean).map(lum).sort((a, b) => a - b);
  const ref = Math.max(1e-4, ls[Math.floor(ls.length * 0.92)] || 1);
  return raw.map((a) => {
    if (!a) return null;
    const l = lum(a), r = Math.min(1.25, l / ref);
    const k = top * (1 - keep + keep * r);
    // Keep the hue, softened.
    return a.map((v) => k * (l > 1e-5 ? 1 + (v / l - 1) * 0.7 : 1));
  });
}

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

  const S = 28, amb = ambients(people, o.amb);
  const rows = Math.max(1, Math.ceil((n * 7) / 2048));
  const F = new Float32Array(rows * 2048 * 4);
  people.forEach((p, i) => {
    const q = i * S;
    const thresh = 1.05 - p.zeal * 0.9;
    F.set([p.x, p.y, p.z, p.yaw, p.pose, p.act, p.seed, p.mirror ? -p.scale : p.scale,
      p.sun ?? -1, thresh, p.terrace ? 0 : 0.3, p.seatYaw,
      0, 0, 0, p.crowdF, 0, 0, 0, p.sides,
      ...(amb[i] ? [...amb[i], 1] : [p.sky, 0, 0, 0])], q);
  });
  const fanTex = new THREE.DataTexture(F, 2048, rows, THREE.RGBAFormat, THREE.FloatType);
  const setTheme = (t) => {
    const pal = palette(t);
    people.forEach((p, i) => { const [a, b, c] = colorsOf(p, pal); F.set(a, i * S + 12); F.set(b, i * S + 16); F.set(c, i * S + 24); });
    fanTex.needsUpdate = true;
  };
  setTheme(theme);

  const use = o.lods.filter((l) => lods[l]).slice(0, 2);
  const PT = new Float32Array(2048 * 8);
  meta.poses.forEach((p, i) => {
    PT.set([p.sit, p.act, p.hip, p.pair, ...p.head, 0], i * 48);
    if (p.warp) PT.set(p.warp, i * 48 + 16);
    if (p.arms) for (let k = 0; k < 4; k++) PT.set(p.arms.slice(k * 3, k * 3 + 3), i * 48 + 24 + k * 4);
    use.forEach((l, j) => { const L = lods[l], c = L.chars[p.fan]; PT.set([c.at, c.stAt, L.poseAt[i], c.nt], i * 48 + 8 + j * 4); });
  });
  const poseTex = new THREE.DataTexture(PT, 2048, 2, THREE.RGBAFormat, THREE.FloatType);
  poseTex.needsUpdate = true;

  const U = {
    ...light.U,
    tFan: { value: fanTex }, tPose: { value: poseTex }, tRect: { value: loaded.rectTex },
    tColor: { value: loaded.color }, tShade: { value: loaded.shade }, tMask: { value: loaded.mask },
    uAtlas: { value: new THREE.Vector2(meta.W, meta.H) }, uPivot: { value: meta.pivot },
    uTime: { value: 0 }, uCheer: { value: 0.1 }, uViewH: { value: 1000 }, uSoft: { value: o.soft },
    tBody: { value: loaded.body || null }, tBodyMask: { value: loaded.bodymask || null },
    uHist: { value: new Float32Array(HIST).fill(0.1) }, uTune: { value: new THREE.Vector4(o.cardGain, o.calm, o.blend, o.swing) },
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

  const ms = meshShaders();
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

  // Recent cheering, so each fan eases into its pose however fast `cheer` jumps.
  let past = [];
  function track(now, cheer) {
    const H = U.uHist.value, T = o.rise, last = past[past.length - 1];
    if (!last || !(T > 0) || now < last[0] || now - last[0] > 1) past = [[now, cheer]];
    else if (now > last[0]) past.push([now, cheer]);
    else last[1] = cheer;
    while (past.length > 2 && past[1][0] < now - T) past.shift();
    if (past.length === 1 || !(T > 0)) { H.fill(cheer); return; }
    let j = 0;
    for (let k = 0; k < HIST; k++) {
      const t = now - T * (1 - k / (HIST - 1));
      while (j < past.length - 1 && past[j + 1][0] <= t) j++;
      const a = past[j], b = past[j + 1];
      H[k] = !b || t <= a[0] ? a[1] : a[1] + ((b[1] - a[1]) * (t - a[0])) / (b[0] - a[0]);
    }
  }

  return {
    mesh: group,
    count: n,
    stats, uniforms: U, options: o,
    update(now, cheer) { now = now || 0; cheer = cheer || 0; U.uTime.value = now; U.uCheer.value = cheer; track(now, cheer); },
    // Settles every fan into the pose `cheer` asks for, without easing.
    settle(cheer) { U.uCheer.value = cheer; past = past.length ? [[past[past.length - 1][0], cheer]] : []; U.uHist.value.fill(cheer); },
    setTheme,
    dispose() { for (const c of group.children) { c.geometry.dispose(); c.material.dispose(); } fanTex.dispose(); poseTex.dispose(); for (const b of [cards, ...nearB]) b.tex.dispose(); },
  };
}
