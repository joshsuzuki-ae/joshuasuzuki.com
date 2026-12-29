// Loads the cleaned-up image-to-3D assets in ./assets and places them in the
// gameday world (yards, z up, facing 0 looks along +x). Materials are plain
// three.js PBR. Images are decoded with createImageBitmap, so a page with a
// strict CSP needs no blob: source.
import * as THREE from "../../../js/gameday/vendor/three.module.min.js";

export const ASSETS = {
  player: new URL("./assets/player.glb", import.meta.url).href,
  clips: new URL("./assets/clips.glb", import.meta.url).href,
  helmet: new URL("./assets/helmet.glb", import.meta.url).href,
  cleat: new URL("./assets/cleat.glb", import.meta.url).href,
  coach: new URL("./assets/coach.glb", import.meta.url).href,
};

const TYPES = { 5121: Uint8Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const SIZES = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const ATTRS = { POSITION: "position", NORMAL: "normal", TEXCOORD_0: "uv", JOINTS_0: "skinIndex", WEIGHTS_0: "skinWeight" };

async function read(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  const buf = await res.arrayBuffer(), len = new DataView(buf).getUint32(12, true);
  const j = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, len)));
  const view = (i) => { const v = j.bufferViews[i]; return { at: 28 + len + (v.byteOffset || 0), size: v.byteLength }; };
  const get = (i) => { const a = j.accessors[i]; return new TYPES[a.componentType](buf, view(a.bufferView).at + (a.byteOffset || 0), a.count * SIZES[a.type]); };
  const maps = await Promise.all((j.images || []).map(async (im) => {
    const v = view(im.bufferView);
    const t = new THREE.Texture(await createImageBitmap(new Blob([new Uint8Array(buf, v.at, v.size)], { type: im.mimeType }), { premultiplyAlpha: "none", colorSpaceConversion: "none" }));
    t.flipY = false; t.anisotropy = 4; t.needsUpdate = true;
    return t;
  }));
  const tex = (ref, srgb) => {
    const t = ref ? maps[j.textures[ref.index].source] : null;
    if (t && srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  const mats = (j.materials || []).map((m) => {
    const p = m.pbrMetallicRoughness, c = p.baseColorFactor || [1, 1, 1, 1];
    return {
      name: m.name, recolor: !!m.extras?.recolor, coat: m.extensions?.KHR_materials_clearcoat?.clearcoatFactor || 0,
      color: new THREE.Color(c[0], c[1], c[2]),
      pbr: {
        map: tex(p.baseColorTexture, true), aoMap: tex(m.occlusionTexture), roughnessMap: tex(p.metallicRoughnessTexture),
        metalnessMap: tex(p.metallicRoughnessTexture), normalMap: tex(m.normalTexture),
        roughness: p.roughnessFactor ?? 1, metalness: p.metallicFactor ?? 1,
        normalScale: new THREE.Vector2(1, -1), // glTF's v runs down
      },
    };
  });
  const prim = (p) => {
    const attrs = {};
    for (const [k, i] of Object.entries(p.attributes)) if (ATTRS[k]) attrs[ATTRS[k]] = new THREE.BufferAttribute(get(i), SIZES[j.accessors[i].type]);
    const list = (i) => (i === undefined ? null : i < 0 ? new Uint16Array(0) : get(i));
    const near = get(p.indices);
    return { mat: mats[p.material], attrs, levels: [near, list(p.extras?.midIndices) || near, list(p.extras?.farIndices) || near] };
  };
  return { j, get, prim };
}

// glTF (+y up, +z forward) to the world (+z up, +x forward).
function placed(obj, name) {
  const root = new THREE.Group();
  root.name = name;
  obj.rotation.set(Math.PI / 2, 0, 0);
  const turn = new THREE.Group();
  turn.rotation.z = Math.PI / 2;
  turn.add(obj);
  root.add(turn);
  return root;
}

// A static prop (helmet, cleat, coach) with automatic levels of detail.
// `distances` are camera distances in yards for each level after the first.
export async function loadProp(name, { distances, material = (o) => new THREE.MeshStandardMaterial(o) } = {}) {
  const { j, prim } = await read(ASSETS[name] || name);
  const lod = new THREE.LOD(), meshes = j.nodes.filter((n) => n.mesh !== undefined);
  const geos = meshes.map((n) => {
    const p = prim(j.meshes[n.mesh].primitives[0]), g = new THREE.BufferGeometry();
    for (const k in p.attrs) g.setAttribute(k, p.attrs[k]);
    g.setIndex(new THREE.BufferAttribute(p.levels[0], 1));
    g.computeBoundingSphere();
    return [g, material({ ...p.mat.pbr, name: p.mat.name, color: p.mat.color })];
  });
  const r = geos[0][0].boundingSphere.radius, far = distances || [r * 25, r * 70];
  geos.forEach(([g, m], i) => {
    const mesh = new THREE.Mesh(g, m);
    mesh.castShadow = mesh.receiveShadow = true;
    lod.addLevel(mesh, i ? far[i - 1] : 0, 0.1);
  });
  return placed(lod, name);
}

// Clips for the shared player skeleton, by name.
export async function loadClips(url = ASSETS.clips) {
  const { j, get } = await read(url), out = {};
  for (const a of j.animations) {
    const tracks = a.channels.map((c) => {
      const s = a.samplers[c.sampler], bone = j.nodes[c.target.node].name;
      return c.target.path === "rotation"
        ? new THREE.QuaternionKeyframeTrack(`${bone}.quaternion`, get(s.input), get(s.output))
        : new THREE.VectorKeyframeTrack(`${bone}.position`, get(s.input), get(s.output));
    });
    const clip = (out[a.name] = new THREE.AnimationClip(a.name, a.extras?.duration ?? -1, tracks));
    clip.userData = a.extras || {};
  }
  return out;
}

// Merges slot primitives into one set of attributes with a color per vertex.
function merge(parts, kit) {
  const n = parts.reduce((a, p) => a + p.attrs.position.count, 0), attrs = {}, c = new THREE.Color();
  for (const k of ["position", "normal", "uv", "skinIndex", "skinWeight"]) {
    const s = parts[0].attrs[k];
    attrs[k] = new THREE.BufferAttribute(new (k === "skinIndex" ? Uint16Array : Float32Array)(n * s.itemSize), s.itemSize);
  }
  const coat = kit ? new THREE.BufferAttribute(new Float32Array(n), 1) : null;
  if (kit) attrs.color = new THREE.BufferAttribute(new Float32Array(n * 3), 3);
  if (coat) attrs.aCoat = coat;
  const idx = [0, 1, 2].map((l) => new Uint32Array(parts.reduce((a, p) => a + p.levels[l].length, 0)));
  const at = [0, 0, 0];
  let o = 0;
  for (const p of parts) {
    const cnt = p.attrs.position.count;
    for (const k in p.attrs) attrs[k].array.set(p.attrs[k].array, o * attrs[k].itemSize);
    if (kit) {
      if (p.mat.recolor && kit[p.mat.name]) c.set(kit[p.mat.name]); else c.copy(p.mat.color);
      for (let i = 0; i < cnt; i++) c.toArray(attrs.color.array, (o + i) * 3);
      coat?.array.fill(p.mat.coat, o, o + cnt);
    }
    p.levels.forEach((L, l) => { for (let i = 0; i < L.length; i++) idx[l][at[l] + i] = L[i] + o; at[l] += L.length; });
    o += cnt;
  }
  return idx.map((I) => {
    const g = new THREE.BufferGeometry();
    for (const k in attrs) g.setAttribute(k, attrs[k]);
    g.setIndex(new THREE.BufferAttribute(I, 1));
    return g;
  });
}

// The rigged player. `make(kit)` returns { root, bones, mixer, play, setLevel, triangles }.
// `kit` maps slot names (jersey, pants, helmet, ...) to colors.
export async function loadPlayer(url = ASSETS.player, { material = (o) => new THREE.MeshStandardMaterial(o) } = {}) {
  const { j, get, prim } = await read(url);
  const skin = j.skins[0], parts = j.meshes[0].primitives.map(prim), inv = get(skin.inverseBindMatrices);
  const parent = skin.joints.map((n) => skin.joints.findIndex((q) => j.nodes[q].children?.includes(n)));
  const gear = parts.filter((p) => p.mat.name !== "skin"), body = parts.filter((p) => !gear.includes(p));
  const shared = body.map((p) => [merge([p]), material({ ...p.mat.pbr, name: p.mat.name })]);
  const bound = new THREE.Sphere(new THREE.Vector3(0, 1, 0), 2.2), kits = new Map();

  const dressed = (kit) => {
    const key = JSON.stringify(kit);
    if (!kits.has(key)) {
      const mat = material({ ...gear[0].mat.pbr, name: "gear", vertexColors: true });
      const base = mat.onBeforeCompile.bind(mat);
      mat.onBeforeCompile = (sh, r) => {
        base(sh, r);
        sh.vertexShader = "attribute float aCoat; varying float vCoat;\n" + sh.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\nvCoat = aCoat;");
        sh.fragmentShader = "varying float vCoat;\n" + sh.fragmentShader
          .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.22, vCoat);")
          .replace("#include <lights_fragment_end>", "#include <lights_fragment_end>\nreflectedLight.indirectSpecular *= 1.0 + 1.2 * vCoat;");
      };
      kits.set(key, [merge(gear, kit), mat]);
    }
    return kits.get(key);
  };

  return {
    extras: j.nodes[0].extras,
    make(kit = {}) {
      const model = new THREE.Group();
      const bones = skin.joints.map((n) => { const b = new THREE.Bone(); b.name = j.nodes[n].name; b.position.fromArray(j.nodes[n].translation || [0, 0, 0]); return b; });
      bones.forEach((b, i) => (parent[i] < 0 ? model : bones[parent[i]]).add(b));
      const sk = new THREE.Skeleton(bones, bones.map((_, i) => new THREE.Matrix4().fromArray(inv, i * 16)));
      const sets = [...(gear.length ? [dressed(kit)] : []), ...shared];
      const meshes = sets.map(([g, m]) => {
        const mesh = new THREE.SkinnedMesh(g[0], m);
        mesh.bind(sk, new THREE.Matrix4());
        mesh.boundingSphere = bound;
        mesh.castShadow = mesh.receiveShadow = true;
        model.add(mesh);
        return mesh;
      });
      const mixer = new THREE.AnimationMixer(model);
      let now = null, level = 0;
      return {
        root: placed(model, "player"), model, mixer, meshes,
        bones: Object.fromEntries(bones.map((b) => [b.name, b])),
        play(clip, fade = 0.2) {
          const a = mixer.clipAction(clip);
          if (a === now) return a;
          a.reset();
          if (clip.userData.loop === false) { a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; }
          a.play();
          if (now) { if (fade > 0) now.crossFadeTo(a, fade, false); else now.stop(); }
          return (now = a);
        },
        setLevel(l) { level = l; meshes.forEach((m, i) => (m.geometry = sets[i][0][l])); },
        get triangles() { return sets.reduce((a, [g]) => a + g[level].index.count / 3, 0); },
      };
    },
  };
}
