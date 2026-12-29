// A drop-in three.js player driven by the locomotion runtime.
import * as THREE from "../../../js/gameday/vendor/three.module.min.js";
import { readGlb } from "./glb.js";
import { NB, BONES } from "./rig.js";

export { BUILD_SCALE, buildFor } from "./squad.js";
export const loadModel = (name) => readGlb(new URL(`./assets/${name}.glb`, import.meta.url).href);

export const KITS = {
  O: { jersey: "#7d1424", trim: "#e9e6dc", trim2: "#1c1d22", pants: "#d9d5c8", pants_trim: "#7d1424", pants_trim2: "#1c1d22", socks: "#7d1424", socks_low: "#e9e6dc", sleeves: "#e9e6dc", helmet: "#7d1424", helmet_stripe: "#e9e6dc", helmet_stripe2: "#1c1d22", facemask: "#b9bcc2", gloves: "#e9e6dc", cleats: "#23252a" },
  D: { jersey: "#e6e6e2", trim: "#17386b", trim2: "#c99a2e", pants: "#17386b", pants_trim: "#e6e6e2", pants_trim2: "#c99a2e", socks: "#17386b", socks_low: "#e6e6e2", sleeves: "#17386b", helmet: "#17386b", helmet_stripe: "#e6e6e2", helmet_stripe2: "#c99a2e", facemask: "#8c9097", gloves: "#17386b", cleats: "#23252a" },
};

const cache = new WeakMap(), BOUND = new THREE.Sphere(new THREE.Vector3(0, 1, 0), 2.2);
// Merges a model's primitives into one vertex-coloured mesh per finish.
function geometryFor(model, kit, lod) {
  if (!cache.has(model)) cache.set(model, new Map());
  const m = cache.get(model), key = JSON.stringify(kit) + lod;
  if (m.has(key)) return m.get(key);
  const groups = [[], [], []];
  for (const p of model.prims) {
    if (p.material.name === "brows") continue;
    groups[p.material.map ? 2 : /helmet|facemask/.test(p.material.name) ? 1 : 0].push(p);
  }
  const out = [];
  const merge = (parts, map) => {
    if (!parts.length) return;
    let n = 0;
    for (const p of parts) n += p.pos.length / 3;
    const P = new Float32Array(n * 3), N = new Float32Array(n * 3), C = new Float32Array(n * 3), UV = new Float32Array(n * 2), I = new Uint16Array(n * 4), W = new Float32Array(n * 4), idx = [];
    const c = new THREE.Color();
    let o = 0;
    for (const p of parts) {
      const k = p.pos.length / 3, col = kit[p.material.name];
      if (col) c.set(col); else c.setRGB(p.material.color[0], p.material.color[1], p.material.color[2]);
      P.set(p.pos, o * 3); N.set(p.nor, o * 3); I.set(p.joints, o * 4); W.set(p.weights, o * 4);
      if (p.uv) UV.set(p.uv, o * 2);
      for (let i = 0; i < k; i++) c.toArray(C, (o + i) * 3);
      const list = (lod === 2 && p.far) || (lod === 1 && p.mid) || p.index;
      for (const i of list) idx.push(o + i);
      o += k;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(P, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(N, 3));
    g.setAttribute("color", new THREE.BufferAttribute(C, 3));
    g.setAttribute("uv", new THREE.BufferAttribute(UV, 2));
    g.setAttribute("skinIndex", new THREE.BufferAttribute(I, 4));
    g.setAttribute("skinWeight", new THREE.BufferAttribute(W, 4));
    g.setIndex(idx);
    out.push({ g, map, rough: parts === groups[1] ? 0.3 : 0.78 });
  };
  merge(groups[0]); merge(groups[1]);
  for (const p of groups[2]) merge([p], p.material.map);
  m.set(key, out);
  return out;
}

// Builds a skinned body in the z-up world. `material(params)` lets a host
// renderer supply its own lit material, e.g. (p) => light.std(p, { player: true }).
export function createBody(model, { kit = KITS.O, lod = 1, scale = 1, material = (p) => new THREE.MeshStandardMaterial(p), shadowLayer = 0 } = {}) {
  const root = new THREE.Group(), tilt = new THREE.Group();
  tilt.rotation.x = Math.PI / 2;
  root.add(tilt);
  root.scale.setScalar(scale);
  const byName = Object.fromEntries(model.bones.map((b) => [b.name, new THREE.Bone()]));
  const all = model.bones.map((b) => { const o = byName[b.name]; o.name = b.name; o.position.fromArray(b.at); return o; });
  model.bones.forEach((b, i) => (b.parent < 0 ? tilt : all[b.parent]).add(all[i]));
  const bones = BONES.map((n) => byName[n]);
  const sk = new THREE.Skeleton(all, model.bones.map((_, i) => new THREE.Matrix4().fromArray(model.inverse, i * 16)));
  const levels = [];
  let shown = -1;
  // 0 is full detail, 2 the lightest.
  const setLod = (l) => {
    if (l === shown) return;
    if (shown >= 0) for (const m of levels[shown]) m.visible = false;
    if (!levels[l]) levels[l] = geometryFor(model, kit, l).filter(({ g }) => g.index.count).map(({ g, map, rough }) => {
      const mesh = new THREE.SkinnedMesh(g, material(map ? { map, roughness: 0.6 } : { vertexColors: true, roughness: rough }));
      mesh.bind(sk, new THREE.Matrix4());
      mesh.boundingSphere = BOUND;
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.layers.enable(shadowLayer);
      tilt.add(mesh);
      return mesh;
    });
    for (const m of levels[l]) m.visible = true;
    shown = l;
  };
  setLod(lod);
  const body = { root, bones, setLod, apply: (animator) => applyPose(body, animator) };
  return body;
}

// Copies an animator's pose onto any THREE.Bone list in rig.BONES order and
// places `root` on the field.
export function applyPose(body, a) {
  const q = a.pose.q, p = a.pose.p;
  for (let i = 1; i < NB; i++) { const b = body.bones[i].quaternion; b.set(q[i * 4], q[i * 4 + 1], q[i * 4 + 2], q[i * 4 + 3]); }
  body.bones[1].position.set(p[0], p[1], p[2]);
  body.root.position.set(a.x, a.y, 0);
  body.root.rotation.z = a.heading + Math.PI / 2;
  body.root.scale.setScalar(a.scale);
}
