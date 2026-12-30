// Fetches and decodes the sideline's models and textures. Everything comes
// back in model space: x forward, y left, z up, in yards.
import { THREE } from "../render/shared.js";
import { packChannels } from "../render/assets.js";
import { readBody, progressed } from "../render/progress.js";
import { parseGlb } from "./glb.js";
import { buildSkins, limbSlots } from "./skin.js";
import { addPoses } from "./poses.js";
import { packable } from "../textures/marks.js";
import { readOnce } from "../textures/once.js";

const url = (name) => new URL(`./assets/${name}`, import.meta.url).href;

async function glb(name) {
  const r = await fetch(url(name));
  if (!r.ok) throw new Error(`could not load ${name}: ${r.status}`);
  // Stored gzipped; a server may already have unpacked it.
  const buf = await readBody(r), g = await unpack(buf);
  g.file = buf;
  return g;
}
const zipped = (buf) => { const head = new Uint8Array(buf, 0, 2); return head[0] === 0x1f && head[1] === 0x8b; };
async function unpack(buf) {
  if (!zipped(buf)) return parseGlb(buf);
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

const read = (name, fn) => readOnce(url(name), fn, () => image(name).then((t) => { t.dispose(); return t.image; }));

// Eight tiling layers, two across. No camera comes close enough to need
// more than 256 texels a tile.
function layers(img) {
  const k = Math.min(1, 512 / img.width), n = (img.width * k) / 2, rows = img.height / (img.width / 2);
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
  const out = { props, palette: g.json.materials[0].extras.palette, blob: g.json.scenes[0].extras.blob };
  // For a world that lets go of the models between builds.
  if (g.file && zipped(g.file)) out.rereadProps = rereader(g.file);
  return out;
}
const rereader = (file) => async () => readProps(await unpack(file)).props;

function plain(n, [u, v]) {
  const a = new Uint16Array(n * 2);
  for (let i = 0; i < n; i++) { a[i * 2] = Math.round(u * 65535); a[i * 2 + 1] = Math.round(v * 65535); }
  return a;
}

// The people's atlas keeps its mix and shade at full size in two channels;
// the faint red of skin and lips rides along in a quarter-size one.
function clothMaps(img) {
  const cv = document.createElement("canvas");
  cv.width = img.width; cv.height = img.height;
  const g = cv.getContext("2d", { willReadFrequently: true });
  g.drawImage(img, 0, 0);
  const cloth = packChannels(cv, [0, 1], false);
  const n = Math.max(1, img.width >> 2), small = document.createElement("canvas");
  small.width = small.height = n;
  const h = small.getContext("2d", { willReadFrequently: true });
  h.imageSmoothingQuality = "high";
  h.drawImage(cv, 0, 0, n, n);
  const tint = packChannels(small, [2], false);
  cloth.anisotropy = 4;
  cv.width = cv.height = small.width = small.height = 0;
  return { cloth, tint };
}

function readPeople(g) {
  const e = g.json.scenes[0].extras, raw = g.read(e.poses).a, made = new Map();
  const part = (m) => {
    if (made.has(m)) return made.get(m);
    const { count, attr, index } = g.prim(m);
    const pos = new Float32Array(count * 3), nor = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      toModel(attr.POSITION.a, pos, i * 4, e.unit, i * 3);
      toModel(attr.NORMAL.a, nor, i * 4, 1 / 127, i * 3);
    }
    const p = { count, pos, nor, uv: attr.TEXCOORD_0 ? attr.TEXCOORD_0.a : plain(count, e.plain), surf: attr._SURF.a, joints: attr.JOINTS_0.a, weights: attr.WEIGHTS_0.a, index };
    made.set(m, p);
    return p;
  };
  const parts = e.parts.map((ms) => ms.map(part));
  // Row-major 3x4 matrices, re-expressed in model space.
  const perm = [2, 0, 1], mats = new Float32Array(raw.length);
  for (let o = 0; o < raw.length; o += 12) for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) mats[o + r * 4 + c] = raw[o + perm[r] * 4 + perm[c]];
    mats[o + r * 4 + 3] = raw[o + perm[r] * 4 + 3];
  }
  const slots = limbSlots(g.json.materials[0].extras.slots);
  // Bodies dressed as players wear a pants stripe.
  const kitParts = new Set(Object.keys(e.rest).map(Number).filter((i) => parts[i][0].surf.some((v, k) => !(k & 3) && v === slots.ptrim)));
  const skins = buildSkins({ parts, figs: e.figs, rest: e.rest, mats, joints: e.joints, kitParts, slots });
  addPoses(skins.figs);
  progressed();
  return { figs: skins.figs, skins, slots };
}

export async function loadSideline() {
  const [props, people, decals, surfaces, shadows, cloth] = await Promise.all([
    glb("props.bin"), glb("people.bin"), image("decals.webp", true), read("surfaces.jpg", layers), read("shadows.png", (img) => Object.assign(packChannels(img, [0], false), { anisotropy: 2 })), read("people.webp", clothMaps),
  ]);
  const maps = { decals, surfaces, shadows, ...cloth };
  for (const t of Object.values(maps)) t.userData.freeAfterUpload = true;
  packable(maps.decals, "decals"); packable(maps.surfaces, "props"); packable(maps.cloth, "cloth");
  return { ...readProps(props), ...readPeople(people), maps };
}
