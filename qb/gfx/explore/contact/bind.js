// Dresses three.js bones with a Pose.
//
// `body` is anything with { root, bones }, such as the renderer's men.
// `root` is a Group in the z-up world holding a child turned +PI/2 about x,
// which holds the bones (the same layout as the render prototype).
import { B, NB, Pose, BUILDS, toLocal, fromLocal } from "./rig.js";

// Merges a parsed model's primitives into a few skinned meshes.
export function createBody(THREE, model, build, { colors = {}, material, shadowLayer = 1 } = {}) {
  const mat = material || ((p) => new THREE.MeshStandardMaterial(p));
  const root = new THREE.Group(), inner = new THREE.Group();
  inner.rotation.x = Math.PI / 2; root.add(inner);
  const bones = model.bones.map((b) => { const o = new THREE.Bone(); o.name = b.name; o.position.fromArray(b.at); return o; });
  model.bones.forEach((b, i) => (b.parent < 0 ? inner : bones[b.parent]).add(bones[i]));
  const skel = new THREE.Skeleton(bones, model.bones.map((_, i) => new THREE.Matrix4().fromArray(model.inverse, i * 16)));
  const dress = (geo, m) => {
    const mesh = new THREE.SkinnedMesh(geo, m);
    mesh.bind(skel, new THREE.Matrix4());
    mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1, 0), 2.6);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.layers.enable(shadowLayer);
    inner.add(mesh);
    return mesh;
  };
  const geo = (parts, extra) => {
    const n = parts.reduce((s, p) => s + p.pos.length / 3, 0);
    const P = new Float32Array(n * 3), N = new Float32Array(n * 3), I = new Uint16Array(n * 4), W = new Float32Array(n * 4), E = new Float32Array(n * extra.size);
    const idx = []; let o = 0;
    for (const p of parts) {
      const c = p.pos.length / 3;
      P.set(p.pos, o * 3); N.set(p.nor, o * 3); I.set(p.joints, o * 4); W.set(p.weights, o * 4);
      extra.fill(p, E, o, c);
      for (const i of p.index) idx.push(i + o);
      o += c;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(P, 3)); g.setAttribute("normal", new THREE.BufferAttribute(N, 3));
    g.setAttribute("skinIndex", new THREE.BufferAttribute(I, 4)); g.setAttribute("skinWeight", new THREE.BufferAttribute(W, 4));
    g.setAttribute(extra.name, new THREE.BufferAttribute(E, extra.size));
    g.setIndex(idx);
    return g;
  };
  // Newer models tint a neutral detail texture; that is drawn here in flat colour.
  const printed = (p) => !!p.material.map && !p.material.recolor;
  const plain = model.prims.filter((p) => !printed(p));
  const make = (list, rough, tag) => {
    if (!list.length) return;
    dress(geo(list, { name: "color", size: 3, fill: (p, E, o, c) => {
      const col = new THREE.Color();
      if (colors[p.material.name]) col.set(colors[p.material.name]); else col.setRGB(p.material.color[0], p.material.color[1], p.material.color[2]);
      for (let i = 0; i < c; i++) col.toArray(E, (o + i) * 3);
    } }), mat({ vertexColors: true, roughness: rough }, tag));
  };
  const shiny = (p) => /helmet|facemask|cleats/.test(p.material.name);
  make(plain.filter((p) => !shiny(p)), 0.78, "cloth");
  make(plain.filter(shiny), 0.3, "shell");
  for (const p of model.prims.filter(printed)) {
    dress(geo([p], { name: "uv", size: 2, fill: (q, E) => E.set(q.uv) }), mat({ map: p.material.map, roughness: p.material.rough, alphaTest: p.material.blend ? 0.4 : 0 }, p.material.name));
  }
  return { root, inner, bones, skel, build, local: undefined };
}

export function apply(body, pose, centre = false) {
  const L = (body.local = toLocal(pose, body.local, centre ? pose.p[1] : pose.root));
  body.root.position.set(L.x, L.y, 0);
  body.root.rotation.set(0, 0, L.yaw + Math.PI / 2);
  body.root.scale.setScalar(pose.k);
  for (let i = 1; i < NB; i++) body.bones[i].quaternion.fromArray(L.rot, i * 4);
  body.bones[1].position.fromArray(L.pelvis);
  body.bones[B.socket_ball].position.fromArray(L.socket);
  body.root.updateMatrixWorld(true);
}

// Reads the pose a body is showing, to blend in from or out to.
export function readPose(body, build = body.build || body.name, out = new Pose(build, body.root.scale.x / BUILDS[build].scale)) {
  const rot = body.bones.map((b) => b.quaternion.toArray());
  return fromLocal(out, { rot, pelvis: body.bones[1].position.toArray(), socket: body.bones[B.socket_ball].position.toArray() }, body.root.position.toArray(), body.root.rotation.z - Math.PI / 2);
}

export const KITS = {
  home: { jersey: "#a3202c", trim: "#e8c872", trim2: "#f1efe8", pants: "#d8c9a0", pants_trim: "#a3202c", pants_trim2: "#f1efe8", belt: "#1b1c20", socks: "#a3202c", socks_low: "#a3202c", sleeves: "#a3202c", gloves: "#e9e7e0", cleats: "#1d1e22", helmet: "#c9a24a", helmet_stripe: "#a3202c", helmet_stripe2: "#f1efe8", facemask: "#c9c9c9" },
  away: { jersey: "#e9eaea", trim: "#173a66", trim2: "#4f86c6", pants: "#173a66", pants_trim: "#e9eaea", pants_trim2: "#4f86c6", belt: "#1b1c20", socks: "#173a66", socks_low: "#e9eaea", sleeves: "#173a66", gloves: "#1f2a3a", cleats: "#1d1e22", helmet: "#173a66", helmet_stripe: "#e9eaea", helmet_stripe2: "#4f86c6", facemask: "#d0d4d8" },
};
