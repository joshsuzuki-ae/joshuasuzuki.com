// Fetches and decodes the sideline's models and textures. Everything comes
// back in model space: x forward, y left, z up, in yards.
import { THREE } from "../render/shared.js";
import { packChannels } from "../render/assets.js";
import { readBody, progressed } from "../render/progress.js";
import { parseGlb } from "./glb.js";

const url = (name) => new URL(`./assets/${name}`, import.meta.url).href;

async function glb(name) {
  const r = await fetch(url(name));
  if (!r.ok) throw new Error(`could not load ${name}: ${r.status}`);
  // Stored gzipped; a server may already have unpacked it.
  const buf = await readBody(r), head = new Uint8Array(buf, 0, 2);
  if (head[0] !== 0x1f || head[1] !== 0x8b) return parseGlb(buf);
  return parseGlb(await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
}

async function image(name, srgb = false, aniso = 4) {
  const t = await new THREE.TextureLoader().loadAsync(url(name)).catch(() => {
    throw new Error(`could not load ${name}`);
  });
  progressed();
  t.flipY = false;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = aniso;
  return t;
}

// Eight tiling layers, two across. No camera comes close enough to need
// more than 256 texels a tile.
function layers(t) {
  const img = t.image, k = Math.min(1, 512 / img.width), n = (img.width * k) / 2, rows = img.height / (img.width / 2);
  const cv = document.createElement("canvas");
  cv.width = img.width * k; cv.height = img.height * k;
  const g = cv.getContext("2d", { willReadFrequently: true });
  g.imageSmoothingQuality = "high";
  g.drawImage(img, 0, 0, cv.width, cv.height);
  const out = new Uint8Array(n * n * 4 * rows * 2);
  for (let i = 0; i < rows * 2; i++) out.set(g.getImageData((i % 2) * n, (i >> 1) * n, n, n).data, i * n * n * 4);
  const a = new THREE.DataArrayTexture(out, n, n, rows * 2);
  a.wrapS = a.wrapT = THREE.RepeatWrapping;
  a.magFilter = THREE.LinearFilter;
  a.minFilter = THREE.LinearMipmapLinearFilter;
  a.generateMipmaps = true;
  a.anisotropy = 4;
  a.needsUpdate = true;
  t.dispose();
  return a;
}

// glTF (x left, y up, z forward) into model space.
function toModel(src, dst, i, s, o, t = [0, 0, 0]) {
  dst[o] = src[i + 2] * s + t[2];
  dst[o + 1] = src[i] * s + t[0];
  dst[o + 2] = src[i + 1] * s + t[1];
}

function readProps(g) {
  const props = {};
  for (const node of g.json.nodes) {
    const e = node.extras, { count, attr, index } = g.prim(node.mesh);
    const pos = new Float32Array(count * 3), nor = new Float32Array(count * 3), uv = new Uint16Array(count * 2), anim = new Uint8Array(count);
    const s = node.scale[0];
    for (let i = 0; i < count; i++) {
      toModel(attr.POSITION.a, pos, i * 4, s, i * 3, node.translation);
      toModel(attr.NORMAL.a, nor, i * 4, 1 / 127, i * 3);
      uv[i * 2] = attr._UV.a[i * 2]; // -16..16, unpacked in materials.js
      uv[i * 2 + 1] = attr._UV.a[i * 2 + 1];
      if (attr._ANIM) anim[i] = attr._ANIM.a[i * 4];
    }
    const p = (props[e.prop] ||= { lods: [] });
    p.lods[e.lod] = { count, pos, nor, uv, surf: attr._SURF.a, anim, index };
    if (e.box) { p.box = e.box; p.shadow = e.shadow || null; }
  }
  for (const p of Object.values(props)) while (p.lods.length < 3) p.lods.push(p.lods[p.lods.length - 1]);
  return { props, palette: g.json.materials[0].extras.palette, blob: g.json.scenes[0].extras.blob };
}

function plain(n, [u, v]) {
  const a = new Uint16Array(n * 2);
  for (let i = 0; i < n; i++) { a[i * 2] = Math.round(u * 65535); a[i * 2 + 1] = Math.round(v * 65535); }
  return a;
}

function readPeople(g) {
  const e = g.json.scenes[0].extras, raw = g.read(e.poses).a;
  const parts = e.parts.map((ms) => ms.map((m) => {
    const { count, attr, index } = g.prim(m);
    const pos = new Float32Array(count * 3), nor = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      toModel(attr.POSITION.a, pos, i * 4, e.unit, i * 3);
      toModel(attr.NORMAL.a, nor, i * 4, 1 / 127, i * 3);
    }
    return { count, pos, nor, uv: attr.TEXCOORD_0 ? attr.TEXCOORD_0.a : plain(count, e.plain), surf: attr._SURF.a, joints: attr.JOINTS_0.a, weights: attr.WEIGHTS_0.a, index };
  }));
  // Row-major 3x4 matrices, re-expressed in model space.
  const perm = [2, 0, 1], mats = new Float32Array(raw.length);
  for (let o = 0; o < raw.length; o += 12) for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) mats[o + r * 4 + c] = raw[o + perm[r] * 4 + perm[c]];
    mats[o + r * 4 + 3] = raw[o + perm[r] * 4 + 3];
  }
  const joints = [...e.joints, "held"].map(reach);
  const byName = {}, cache = new Map();
  for (const [name, f] of Object.entries(e.figs)) {
    byName[name] = { ...f, name, lod: (l) => cache.get(name + l) || cache.set(name + l, skin(parts, mats, joints, f, l)).get(name + l), tris: [0, 1, 2].map((l) => f.m.reduce((s, m) => s + parts[m][l].index.length / 3, 0)) };
  }
  return { figs: byName, slots: g.json.materials[0].extras.slots };
}

// How much of each idle movement a joint takes part in: the upper body,
// the head, the right forearm, the left forearm, the whole right arm.
function reach(n) {
  const arm = /arm_[rl]|hand|fingers/.test(n), fore = /lowerarm|hand|fingers/.test(n);
  const body = n === "spine_01" ? 0.4 : n === "spine_02" ? 0.75 : /root|pelvis|thigh|calf|foot/.test(n) ? 0 : 1;
  return [body, n === "head" ? 1 : n === "neck_01" ? 0.35 : 0, fore && n.endsWith("_r") ? 1 : 0, fore && n.endsWith("_l") ? 1 : 0, arm && n.endsWith("_r") ? 1 : n === "pad_r" ? 0.5 : 0, n === "held" ? 1 : 0];
}

const SHOULDER = 4; // the pointing style swings the whole arm

function skin(parts, m, joints, f, l) {
  const list = f.m.map((i) => parts[i][l]);
  const count = list.reduce((s, p) => s + p.count, 0), ni = list.reduce((s, p) => s + p.index.length, 0);
  const out = { count, pos: new Float32Array(count * 3), nor: new Float32Array(count * 3), uv: new Uint16Array(count * 2), surf: new Uint8Array(count * 4), rig: new Uint8Array(count * 4), index: new Uint32Array(ni) };
  let v = 0, t = 0;
  for (const p of list) {
    for (let i = 0; i < p.count; i++) {
      const x = p.pos[i * 3], y = p.pos[i * 3 + 1], z = p.pos[i * 3 + 2], a = p.nor[i * 3], b = p.nor[i * 3 + 1], c = p.nor[i * 3 + 2], d = (v + i) * 3;
      const g = i * 4 + (v * 4), shoulder = f.move[3] === SHOULDER;
      let body = 0, head = 0, right = 0, left = 0, held = 0;
      for (let j = i * 4; j < i * 4 + 4; j++) {
        const w = p.weights[j] / 255;
        if (!w) continue;
        const R = joints[p.joints[j]];
        body += w * R[0]; head += w * R[1]; right += w * (shoulder ? R[4] : R[2]); left += w * R[3]; held += w * R[5];
        for (let r = 0; r < 3; r++) {
          const o = (f.b + p.joints[j]) * 12 + r * 4;
          out.pos[d + r] += w * (m[o] * x + m[o + 1] * y + m[o + 2] * z + m[o + 3]);
          out.nor[d + r] += w * (m[o] * a + m[o + 1] * b + m[o + 2] * c);
        }
      }
      // A monopod's foot stays near where it was planted.
      if (held) body = Math.min(1, Math.max(0, (out.pos[d + 2] / ((f.hip[2] || 1) * 0.9))));
      out.rig[g] = Math.round(body * 255); out.rig[g + 1] = Math.round(head * 255); out.rig[g + 2] = Math.round(right * 255); out.rig[g + 3] = Math.round(left * 255);
    }
    out.uv.set(p.uv.subarray(0, p.count * 2), v * 2);
    out.surf.set(p.surf.subarray(0, p.count * 4), v * 4);
    for (let i = 0; i < p.index.length; i++) out.index[t++] = p.index[i] + v;
    v += p.count;
  }
  return out;
}

export async function loadSideline() {
  const [props, people, decals, surfaces, shadows, cloth] = await Promise.all([
    glb("props.bin"), glb("people.bin"), image("decals.webp", true), image("surfaces.jpg"), image("shadows.png").then(({ image }) => Object.assign(packChannels(image, [0], false), { anisotropy: 2 })), image("people.webp"),
  ]);
  return { ...readProps(props), ...readPeople(people), maps: { decals, surfaces: layers(surfaces), shadows, cloth } };
}
