// The players' pack: every body, head, helmet and piece of gear in one
// vertex buffer and one pair of atlases, with an index range per piece and
// level of detail. Built by scripts/qb-players-pack/.
//
// File: "QBPK", header length, JSON header, then the blobs it lists.
import { THREE } from "../render/shared.js";
import { readBody, progressed } from "../render/progress.js";
import { packable } from "../textures/marks.js";

const TYPES = { "<u2": Uint16Array, "<i2": Int16Array, "<i4": Int32Array, "<f4": Float32Array, "<u4": Uint32Array, u1: Uint8Array, i1: Int8Array, "|u1": Uint8Array, "|i1": Int8Array };
export const MORPH_W = 1024; // texels across the morph table, two per entry

const gunzip = (bytes) => new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();

// Header and arrays alone; needs no browser.
export async function readPack(buf) {
  const dv = new DataView(buf);
  if (dv.getUint32(0, false) !== 0x5142504b) throw new Error("players: not a player pack");
  const n = dv.getUint32(4, true), head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, n)));
  if (head.version !== 1) throw new Error(`players: pack version ${head.version}`);
  const blob = (k) => new Uint8Array(buf, 8 + n + head.blobs[k][0], head.blobs[k][1]);
  const geo = await gunzip(blob("geo")), A = {};
  for (const [k, [at, len, t]] of Object.entries(head.arrays)) A[k] = new TYPES[t](geo, at, len);
  return { head, A, blob };
}

const bitmap = (bytes, type) => createImageBitmap(new Blob([bytes], { type }), { premultiplyAlpha: "none", colorSpaceConversion: "none" });

function pixels(img, w, h) {
  const cv = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(w, h) : Object.assign(document.createElement("canvas"), { width: w, height: h });
  const g = cv.getContext("2d", { willReadFrequently: true });
  g.drawImage(img, 0, 0, w, h);
  return g.getImageData(0, 0, w, h).data;
}

function mipped(t, aniso) {
  t.flipY = false; t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.anisotropy = aniso; t.needsUpdate = true;
  t.userData.freeAfterUpload = true;
  return t;
}

// Geometry attributes shared by every player.
export function attributesOf({ head, A }) {
  const n = head.verts, P = new Float32Array(n * 3), k = [0, 1, 2].map((c) => (head.hi[c] - head.lo[c]) / 65535);
  for (let i = 0; i < n * 3; i++) P[i] = head.lo[i % 3] + A.pos[i] * k[i % 3];
  const at = (a, size, norm = false) => new THREE.BufferAttribute(a, size, norm);
  const out = {
    position: at(P, 3), normal: at(A.nor, 4, true), uv: at(A.uv, 2, true),
    skinIndex: at(A.joints, 4), skinWeight: at(A.weights, 4, true),
    aInfo: at(A.info, 4), aAux: at(A.aux, 4, true), aMorph: at(Float32Array.from(A.morphAt), 1),
  };
  // Further attributes pieces of the packer add: { name: [array, size, normalized] }.
  for (const [k, [arr, size, norm]] of Object.entries(head.attrs || {})) out[k] = at(A[arr], size, !!norm);
  return out;
}

// Morph deltas as half floats: (dP, driver), (dN, 0). From `fingersAt` on,
// (bone, bone, bone, weight) and (weight, weight, 0, 0) of finger bones.
export function morphTable({ head, A }) {
  const M = A.morph, n = M.length / 7, fingers = head.fingersAt ?? n, h = Math.max(1, Math.ceil((n * 2) / MORPH_W)), out = new Uint16Array(MORPH_W * h * 4);
  const half = THREE.DataUtils.toHalfFloat, kp = head.morphScale / 32767, kn = 2 / 32767;
  for (let i = 0; i < n; i++) {
    const s = i * 7, o = i * 8;
    if (i >= fingers) {
      for (let k = 0; k < 6; k++) out[o + k] = half(k < 3 ? M[s + k] : M[s + k] / 255);
      continue;
    }
    out[o] = half(M[s] * kp); out[o + 1] = half(M[s + 1] * kp); out[o + 2] = half(M[s + 2] * kp); out[o + 3] = half(M[s + 3]);
    out[o + 4] = half(M[s + 4] * kn); out[o + 5] = half(M[s + 5] * kn); out[o + 6] = half(M[s + 6] * kn);
  }
  const t = new THREE.DataTexture(out, MORPH_W, h, THREE.RGBAFormat, THREE.HalfFloatType);
  t.needsUpdate = true;
  t.userData.freeAfterUpload = true;
  return t;
}

export async function unpack(buf, { images = true, aniso = 4, step = progressed } = {}) {
  const src = await readPack(buf), { head, A, blob } = src;
  step();
  const maps = { morph: morphTable(src) };
  const D = head.digits;
  maps.digits = new THREE.DataTexture(A.digits.slice(), D.w, D.h, THREE.RedFormat, THREE.UnsignedByteType);
  maps.digits.unpackAlignment = 1;
  mipped(maps.digits, 1);
  if (images) {
    const [a, b, c] = await Promise.all(["a", "b", "c"].map((k) => bitmap(blob(k), head.mime)));
    step();
    maps.a = packable(mipped(new THREE.Texture(a), aniso), "players");
    const [w, h] = head.bsize, px = pixels(b, w, h), al = pixels(c, w, h);
    for (let i = 0; i < px.length; i += 4) px[i + 3] = al[i];
    b.close(); c.close();
    maps.b = packable(mipped(new THREE.DataTexture(new Uint8Array(px.buffer, px.byteOffset, px.length), w, h, THREE.RGBAFormat, THREE.UnsignedByteType), aniso), "playerData");
    step();
  }
  // Further maps pieces of the packer add: { name: { blob, array?, mime?, repeat?, srgb?, aniso? } }.
  for (const [k, X] of Object.entries(head.maps || {})) {
    if (X.array) {
      const [w, h, c] = X.array, fmt = c === 1 ? THREE.RedFormat : c === 2 ? THREE.RGFormat : THREE.RGBAFormat;
      maps[k] = new THREE.DataTexture(A[X.blob].slice(), w, h, fmt, THREE.UnsignedByteType);
      maps[k].unpackAlignment = 1;
    } else if (images) maps[k] = new THREE.Texture(await bitmap(blob(X.blob), X.mime || head.mime));
    else continue;
    mipped(maps[k], X.aniso || 4);
    if (X.repeat) maps[k].wrapS = maps[k].wrapT = THREE.RepeatWrapping;
    if (X.srgb) maps[k].colorSpace = THREE.SRGBColorSpace;
  }
  return { head, maps, attrs: attributesOf(src), index: A.index.slice(), bytes: buf.byteLength };
}

export async function loadPack({ readBody: read = readBody, progressed: step = progressed } = {}) {
  const url = new URL("./assets/players.bin", import.meta.url).href;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return unpack(await read(res), { step });
}
