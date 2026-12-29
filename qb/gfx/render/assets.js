// The scanned textures and the sky the prototype loads. Sources and
// licenses are in CREDITS.md.
import { THREE, dice } from "./shared.js";
import { readBody, progressed } from "./progress.js";
import { tileNoise } from "../../js/gameday/field-paint.js";

// What packing measured. Sky: upper half of an equirectangular HDRI, the
// sun cut out, scaled so its light on level ground is 1, stored as
// pow(v / range, 1 / gamma).
export const SKY = { range: 5, gamma: 2.4, sunU: 0.595, sunElev: 47.9, avg: [0.271, 0.317, 0.467] };

// Named one by one. A folder address would copy in every file below it.
const URLS = {
  "sky.jpg": new URL("./assets/sky.jpg", import.meta.url).href,
  "concrete.jpg": new URL("./assets/concrete.jpg", import.meta.url).href,
  "surfaces.jpg": new URL("./assets/surfaces.jpg", import.meta.url).href,
  "stadium-ao.bin": new URL("./assets/stadium-ao.bin", import.meta.url).href,
};
const url = (name) => URLS[name];

function load(name, { srgb = false, aniso = 4 } = {}) {
  return new Promise((resolve, reject) => {
    new THREE.TextureLoader().load(
      /^(https?|file):/.test(name) ? name : url(name),
      (t) => {
        progressed();
        t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        t.anisotropy = aniso;
        resolve(t);
      },
      undefined,
      () => reject(new Error(`could not load ${name}`))
    );
  });
}

// Keeps one or two channels of an opaque image or canvas, in that order,
// as a mipmapped texture. `flip` matches what three.js does for images.
export function packChannels(src, take, flip = true) {
  let cv = src;
  if (!src.getContext) {
    cv = document.createElement("canvas");
    cv.width = src.width; cv.height = src.height;
    cv.getContext("2d", { willReadFrequently: true }).drawImage(src, 0, 0);
  }
  const { width: w, height: h } = cv, n = take.length;
  const px = cv.getContext("2d").getImageData(0, 0, w, h).data, out = new Uint8Array(w * h * n);
  for (let y = 0, o = 0; y < h; y++) {
    const row = (flip ? h - 1 - y : y) * w * 4;
    for (let i = row, end = row + w * 4; i < end; i += 4) for (let k = 0; k < n; k++) out[o++] = px[i + take[k]];
  }
  const t = new THREE.DataTexture(out, w, h, n === 1 ? THREE.RedFormat : THREE.RGFormat, THREE.UnsignedByteType);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

// Three independent tiling noises and one of fine grain.
function noiseTexture() {
  const n = 512;
  const a = tileNoise(n, 4, 6, 3);
  const b = tileNoise(n, 8, 5, 11);
  const c = tileNoise(n, 32, 4, 29);
  const r = dice(5);
  const data = new Uint8Array(n * n * 4);
  for (let i = 0; i < n * n; i++) {
    data[i * 4] = a[i] * 255;
    data[i * 4 + 1] = b[i] * 255;
    data[i * 4 + 2] = c[i] * 255;
    data[i * 4 + 3] = r() * 255;
  }
  const t = new THREE.DataTexture(data, n, n);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

// Stacked square layers of one image, as an array.
function layers(tex) {
  const { image } = tex, n = image.width;
  const cv = document.createElement("canvas");
  cv.width = n; cv.height = image.height;
  const g = cv.getContext("2d", { willReadFrequently: true });
  g.drawImage(image, 0, 0);
  const t = new THREE.DataArrayTexture(new Uint8Array(g.getImageData(0, 0, n, image.height).data.buffer), n, n, image.height / n);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

export async function loadAssets(aniso = 8) {
  const font = typeof FontFace === "function" ? new FontFace("Gfx Field", `url(${new URL("../../fonts/barlow-condensed-latin-800-normal.woff2", import.meta.url).href})`, { weight: "800" }) : null;
  const fontReady = font
    ? font.load().then((f) => document.fonts.add(f), () => null)
    : null;
  const [sky, concrete, surfaces, stadiumAo] = await Promise.all([
    load("sky.jpg"),
    load("concrete.jpg").then(({ image }) => {
      const t = packChannels(image, [0]);
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = 4;
      return t;
    }),
    load("surfaces.jpg").then(layers),
    fetch(url("stadium-ao.bin")).then((r) => (r.ok ? readBody(r) : new ArrayBuffer(0))).then((b) => new Uint8Array(b)),
    fontReady,
  ]);
  wrapped(sky);
  return { sky, concrete, surfaces, stadiumAo, noise: noiseTexture() };
}

function wrapped(sky) {
  sky.wrapS = THREE.RepeatWrapping;
  sky.wrapT = THREE.ClampToEdgeWrapping;
  // (Mip levels would draw a seam where the sky wraps.)
  sky.minFilter = THREE.LinearFilter;
  sky.generateMipmaps = false;
  return sky;
}
// A look's own sky, from a full URL.
export const loadSky = (href) => load(String(href)).then(wrapped);
