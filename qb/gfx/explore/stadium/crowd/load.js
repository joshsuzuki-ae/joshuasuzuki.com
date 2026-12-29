// Fetches and decodes the baked crowd: three atlas images and one gzipped
// block of view rectangles and low-poly meshes.
import { THREE } from "../../../render/shared.js";

// (Listed literally so a bundler can find them.)
export const FILES = {
  meta: new URL("./assets/crowd.json", import.meta.url),
  bin: new URL("./assets/crowd.bin", import.meta.url),
  color: new URL("./assets/color.webp", import.meta.url),
  shade: new URL("./assets/shade.webp", import.meta.url),
  mask: new URL("./assets/mask.webp", import.meta.url),
};

async function bytes(u) {
  const r = await fetch(u);
  if (!r.ok) throw new Error(`could not load ${u.pathname || u}`);
  return r;
}

export async function gunzip(buf) {
  const b = new Uint8Array(buf);
  if (b[0] !== 0x1f || b[1] !== 0x8b) return buf; // already inflated by the server
  const s = new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(s).arrayBuffer();
}

export async function image(u) {
  const blob = await (await bytes(u)).blob();
  const bmp = await createImageBitmap(blob, { colorSpaceConversion: "none", premultiplyAlpha: "none" });
  const t = new THREE.Texture(bmp);
  t.flipY = false;
  t.colorSpace = THREE.NoColorSpace;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

export const TEXW = 2048;
export function floatTex(arr) {
  const rows = Math.max(1, Math.ceil(arr.length / 4 / TEXW));
  const a = new Float32Array(rows * TEXW * 4);
  a.set(arr);
  const t = new THREE.DataTexture(a, TEXW, rows, THREE.RGBAFormat, THREE.FloatType);
  t.needsUpdate = true;
  return t;
}

export async function loadFrom(files) {
  const [meta, bin, color, shade, mask] = await Promise.all([
    bytes(files.meta).then((r) => r.json()),
    bytes(files.bin).then((r) => r.arrayBuffer()).then(gunzip),
    image(files.color), image(files.shade), image(files.mask),
  ]);
  const nv = meta.az.length * meta.el.length;
  const rects = new Float32Array(bin, meta.rects, meta.poses.length * nv * 8);
  const lods = meta.lods.map((L) => unpack(bin, meta, L));
  return { meta, rects, rectTex: floatTex(rects), lods, color, shade, mask };
}

// Everything a crowd mesh needs goes into one float texture, read by
// vertex index. Layout: per character its indices (3 a texel) and vertex
// colours (2 a vertex), then per pose one texel a vertex and one of which
// baked views see that vertex.
function unpack(bin, meta, L) {
  const dv = new DataView(bin), u8 = new Uint8Array(bin);
  let n = 0;
  for (const c of L.chars) { c.at = n; n += c.nt; c.stAt = n; n += c.nv * 2; }
  const visAt = [];
  const poseAt = L.poses.map((_, i) => { const nv = L.chars[meta.poses[i].fan].nv, o = n; n += nv; if (L.seen[i] !== null) { visAt[i] = n; n += Math.ceil(nv / 4); } return o; });
  const rows = Math.ceil(n / TEXW), f = new Float32Array(rows * TEXW * 4);
  const q = 1 / meta.quant;
  for (const c of L.chars) {
    let run = 0;
    for (let i = 0; i < c.nt * 3; i++) f[(c.at + ((i / 3) | 0)) * 4 + (i % 3)] = run += dv.getInt16(c.idx + i * 2, true);
    for (let v = 0; v < c.nv; v++) {
      for (let k = 0; k < 4; k++) f[(c.stAt + v * 2) * 4 + k] = u8[c.st + v * 6 + k] / 255;
      for (let k = 0; k < 2; k++) f[(c.stAt + v * 2 + 1) * 4 + k] = u8[c.st + v * 6 + 4 + k] / 255;
    }
  }
  // Each pose: positions as differences along the vertex order, split into
  // high and low byte columns, then normal x, normal y and occlusion.
  L.poses.forEach((off, i) => {
    const nv = L.chars[meta.poses[i].fan].nv, d0 = poseAt[i] * 4;
    for (let k = 0; k < 3; k++) {
      let run = 0;
      for (let v = 0; v < nv; v++) {
        const j = off + k * nv + v;
        run += ((u8[j] << 24) >> 16) | u8[j + 3 * nv];
        f[d0 + v * 4 + k] = run * q;
      }
    }
    const o = off + 6 * nv;
    for (let v = 0; v < nv; v++) f[d0 + v * 4 + 3] = u8[o + v] * 65536 + u8[o + nv + v] * 256 + u8[o + 2 * nv + v];
    const s = L.seen[i];
    if (s !== null) for (let v = 0; v < nv; v++) f[visAt[i] * 4 + v] = u8[s + v] + u8[s + nv + v] * 256 + u8[s + 2 * nv + v] * 65536;
  });
  const tex = new THREE.DataTexture(f, TEXW, rows, THREE.RGBAFormat, THREE.FloatType);
  tex.needsUpdate = true;
  return { chars: L.chars, poseAt, visAt, maxTri: L.maxTri, tex };
}

let once = null;
export function loadCrowd() {
  return (once ||= loadFrom(FILES).catch((e) => { once = null; throw e; }));
}
