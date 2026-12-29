// Fetches and decodes the baked crowd: atlas images, the 3D fans' textures
// and one gzipped block of view rectangles and low-poly meshes.
import { THREE } from "../../../render/shared.js";

// (Listed literally so a bundler can find them.)
export const FILES = {
  meta: new URL("./assets/crowd.json", import.meta.url),
  bin: new URL("./assets/crowd.bin", import.meta.url),
  color: new URL("./assets/color.webp", import.meta.url),
  shade: new URL("./assets/shade.webp", import.meta.url),
  mask: new URL("./assets/mask.webp", import.meta.url),
  body: new URL("./assets/body.webp", import.meta.url),
  bodymask: new URL("./assets/bodymask.webp", import.meta.url),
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
  const metaP = bytes(files.meta).then((r) => r.json());
  const extra = (u) => metaP.then((m) => (m.lods.length ? image(u) : null));
  const [meta, bin, color, shade, mask, body, bodymask] = await Promise.all([
    metaP,
    bytes(files.bin).then((r) => r.arrayBuffer()).then(gunzip),
    image(files.color), image(files.shade), image(files.mask), extra(files.body), extra(files.bodymask),
  ]);
  const nv = meta.az.length * meta.el.length;
  const rects = new Float32Array(bin, meta.rects, meta.poses.length * nv * 8);
  const lods = meta.lods.map((L) => unpack(bin, meta, L));
  return { meta, rects, rectTex: floatTex(rects), lods, color, shade, mask, body, bodymask };
}

// Everything a crowd mesh needs goes into one float texture, read by
// vertex index. Layout: per character its indices (3 a texel) and one
// texel per corner vertex (source vertex, uv, head weight > 0, or arm weight - 2), then per pose
// one texel a source vertex.
function unpack(bin, meta, L) {
  const dv = new DataView(bin), u8 = new Uint8Array(bin);
  let n = 0;
  const slot = L.chars.map((c) => { const at = n; n += c.nt; const stAt = n; n += c.ns; return { at, stAt, nt: c.nt }; });
  const poseAt = L.poses.map((_, i) => { const o = n; n += L.chars[meta.poses[i].fan].nv; return o; });
  const rows = Math.ceil(n / TEXW), f = new Float32Array(rows * TEXW * 4);
  const q = 1 / meta.quant, uq = 1 / meta.body[2];
  L.chars.forEach((c, ci) => {
    const { at, stAt } = slot[ci];
    const scan = (off, len, put) => { let run = 0; for (let i = 0; i < len; i++) put(i, (run += dv.getInt16(off + i * 2, true))); };
    scan(c.idx, c.nt * 3, (i, v) => { f[(at + ((i / 3) | 0)) * 4 + (i % 3)] = v; });
    scan(c.src, c.ns, (i, v) => { f[(stAt + i) * 4] = v; const h = u8[c.hd + i]; f[(stAt + i) * 4 + 3] = h < 16 ? h / 15 : -2 + (h < 31 ? -(h - 15) : h - 30) / 15; });
    scan(c.uv, c.ns, (i, v) => { f[(stAt + i) * 4 + 1] = c.at[0] + v * uq * c.at[2]; });
    scan(c.uv + c.ns * 2, c.ns, (i, v) => { f[(stAt + i) * 4 + 2] = c.at[1] + (1 - v * uq) * c.at[3]; });
  });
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
  });
  const tex = new THREE.DataTexture(f, TEXW, rows, THREE.RGBAFormat, THREE.FloatType);
  tex.needsUpdate = true;
  return { chars: slot, poseAt, maxTri: L.maxTri, tex };
}

let once = null;
export function loadCrowd() {
  return (once ||= loadFrom(FILES).catch((e) => { once = null; throw e; }));
}
