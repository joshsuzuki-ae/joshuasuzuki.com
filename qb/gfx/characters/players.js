// Loads the rigged players and their shared clip library, dresses them in a
// team's colours and places them in the gameday world (yards, z up).
import * as THREE from "../../js/gameday/vendor/three.module.min.js";
import { GLTFLoader, cloneSkinned, mergeGeometries } from "./vendor/three-addons.min.js";

const { clamp } = THREE.MathUtils;

export const BUILDS = ["quarterback", "receiver", "lineman"];

// Material slot -> field of uniform() in js/render/teams.js.
export const SLOTS = {
  jersey: "jersey", trim: "number", trim2: "outline", pants: "pants", pants_trim: "socks", belt: "helmet",
  socks: "socks", socks_low: "socks", sleeves: "sleeve", helmet: "helmet", helmet_stripe: "stripe",
  helmet_stripe2: "trim", facemask: "mask",
};

// Decodes embedded images without blob: URLs, so a strict CSP is enough.
const bitmaps = (parser) => ({
  name: "embedded-images",
  async loadTexture(index) {
    const def = parser.json.textures[index];
    const img = parser.json.images[def.source];
    const buf = await parser.getDependency("bufferView", img.bufferView);
    const bmp = await createImageBitmap(new Blob([buf], { type: img.mimeType }), { premultiplyAlpha: "none", colorSpaceConversion: "none" });
    const t = new THREE.Texture(bmp);
    t.flipY = false;
    t.generateMipmaps = true;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.anisotropy = 4;
    t.name = img.name;
    t.needsUpdate = true;
    return t;
  },
});

// `clips` adds or replaces clips from other glb URLs made for this skeleton;
// `models` maps a build name to another model's glb URL.
export async function loadPlayers({ far = false, clips: more = [], models: swap = {} } = {}) {
  const loader = new GLTFLoader().register(bitmaps);
  const get = (n) => loader.loadAsync(swap[n] || new URL(`./assets/${n}.glb`, import.meta.url).href);
  const names = far ? [...BUILDS, ...BUILDS.map((b) => `${b}_lod1`)] : BUILDS;
  const [lib, ...models] = await Promise.all([get("animations"), ...names.map(get)]);
  const extra = await Promise.all(more.map((url) => loader.loadAsync(url)));
  const clips = {};
  for (const g of [lib, ...extra]) for (const a of g.animations) clips[a.name] = a;
  const out = {};
  names.forEach((n, i) => {
    let skeleton = null;
    models[i].scene.traverse((o) => {
      if (!o.isSkinnedMesh) return;
      skeleton ??= o.skeleton;
      o.bind(skeleton, o.bindMatrix);
      o.castShadow = o.material.name !== "brows";
      o.receiveShadow = true;
      o.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1, 0), 2.2);
    });
    out[n] = models[i].scene;
  });
  return { models: out, clips, rig: describe(lib.scene, clips) };
}

function describe(scene, clips) {
  const bones = [];
  scene.traverse((o) => o !== scene && bones.push(o.name));
  const index = Object.fromEntries(bones.map((b, i) => [b, i]));
  const rest = [...scene.getObjectByName("pelvis").position.toArray(), ...scene.getObjectByName("socket_ball").position.toArray()];
  const packed = {};
  for (const [name, a] of Object.entries(clips)) {
    // every clip is sampled onto one even grid
    const n = Math.max(2, Math.min(Math.round(a.duration * 60), Math.max(...a.tracks.map((t) => t.times.length - 1))) + 1);
    const fps = (n - 1) / a.duration;
    const rot = new Float32Array(n * bones.length * 4);
    for (let i = 3; i < rot.length; i += 4) rot[i] = 1;
    const pos = new Float32Array(n * 6);
    for (let f = 0; f < n; f++) pos.set(rest, f * 6);
    for (const t of a.tracks) {
      const [bone, what] = t.name.split(".");
      if (index[bone] === undefined || (what !== "quaternion" && (what !== "position" || (bone !== "pelvis" && bone !== "socket_ball")))) continue;
      const size = what === "quaternion" ? 4 : 3;
      const stride = size === 4 ? bones.length * 4 : 6;
      const off = size === 4 ? index[bone] * 4 : bone === "pelvis" ? 0 : 3;
      const dst = size === 4 ? rot : pos;
      const even = t.times.length === n && t.times.every((s, f) => Math.abs(s * fps - f) < 0.01);
      const at = even ? null : t.createInterpolant();
      for (let f = 0; f < n; f++) {
        const v = even ? t.values.subarray(f * size, f * size + size) : at.evaluate(f / fps);
        dst.set(v, f * stride + off);
      }
    }
    const c = (packed[name] = { speed: 0, loop: false, ...a.userData, name, n, fps, duration: a.duration, rot, pos });
    if (c.root_motion) c.travel = extractTravel(c);
  }
  return { bones, index, clips: packed };
}

// Takes the net travel out of the pelvis track so the game can move the
// player by it. Short clips keep their weight shift and ease it out.
function extractTravel({ n, pos }) {
  const travel = new Float32Array(n * 2);
  const end = (n - 1) * 6;
  const dx = pos[end] - pos[0];
  const dz = pos[end + 2] - pos[2];
  const far = Math.hypot(dx, dz) > 1;
  const R = 6;
  const at = (f, c) => pos[clamp(f, 0, n - 1) * 6 + c];
  for (let f = 0; f < n; f++) {
    if (far && f > 0 && f < n - 1) {
      const r = Math.min(R, f, n - 1 - f);
      for (let k = -r; k <= r; k++) {
        travel[f * 2] += (at(f + k, 0) - pos[0]) / (2 * r + 1);
        travel[f * 2 + 1] += (at(f + k, 2) - pos[2]) / (2 * r + 1);
      }
    } else {
      const u = f / (n - 1);
      const e = u * u * (3 - 2 * u);
      travel[f * 2] = dx * e;
      travel[f * 2 + 1] = dz * e;
    }
  }
  for (let f = 0; f < n; f++) {
    pos[f * 6] -= travel[f * 2];
    pos[f * 6 + 2] -= travel[f * 2 + 1];
  }
  return travel;
}

// Parts that share textures and finish are drawn as one mesh; each slot's
// colour goes into vertex colours. Geometry is shared per build and kit.
const dressed = new Map();

const finish = (m) => (["skin", "eyes", "brows"].includes(m.name) && m.map ? m.name : m.clearcoat ? "shell" : "cloth");

function slotColor(m, kit) {
  if (!kit || !m.userData.recolor || !SLOTS[m.name]) return m.color;
  return new THREE.Color(kit[SLOTS[m.name]]);
}

function merged(meshes, kit) {
  const parts = meshes.map((o) => {
    const g = new THREE.BufferGeometry();
    for (const [k, a] of Object.entries(o.geometry.attributes)) if (k !== "color") g.setAttribute(k, a);
    g.setIndex(o.geometry.index);
    const c = slotColor(o.material, kit);
    const ao = o.geometry.attributes.color;
    const n = g.attributes.position.count;
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const s = ao ? ao.getX(i) : 1;
      col[i * 3] = c.r * s;
      col[i * 3 + 1] = c.g * s;
      col[i * 3 + 2] = c.b * s;
    }
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    return g;
  });
  const material = meshes[0].material.clone();
  material.color.set(0xffffff);
  material.vertexColors = true;
  if (material.metalnessMap) material.metalness = 1;
  else if (material.metalness > 0) material.metalness = 0;
  return { geometry: mergeGeometries(parts), material };
}

// A player standing in the gameday world. `root` takes field x, y and
// rotation.z in radians (0 faces +x, PI/2 faces downfield +y).
// `build` is one of BUILDS, or that name with "_lod1" if loaded with `far`.
export function createPlayer(lib, build, kit) {
  const model = cloneSkinned(lib.models[build]);
  const root = new THREE.Group();
  const tilt = new THREE.Group();
  // glTF +Y up and +Z forward become world +Z up and +X forward
  tilt.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(1, 0, 0)));
  const { scale = 1, splay = 0 } = model.children[0].userData;
  tilt.scale.setScalar(scale);
  tilt.add(model);
  root.add(tilt);
  const groups = {};
  model.traverse((o) => o.isSkinnedMesh && (groups[finish(o.material)] ??= []).push(o));
  const worn = [];
  for (const kind of ["cloth", "shell"]) {
    if (!groups[kind]) continue;
    const source = groups[kind].map(({ geometry, material }) => ({ geometry, material }));
    const [mesh, ...rest] = groups[kind];
    for (const o of rest) o.removeFromParent();
    mesh.name = kind;
    worn.push({ kind, mesh, source });
  }
  const dress = (u) => {
    for (const { kind, mesh, source } of worn) {
      const key = `${build}|${kind}|${JSON.stringify(u || {})}`;
      if (!dressed.has(key)) dressed.set(key, merged(source, u));
      Object.assign(mesh, dressed.get(key));
    }
  };
  dress(kit);
  const bones = lib.rig.bones.map((b) => model.getObjectByName(b));
  return { root, model, bones, scale, splay, dress, socket: bones[lib.rig.index.socket_ball] };
}
