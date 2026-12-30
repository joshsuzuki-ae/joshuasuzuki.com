// The scanned textures and the sky the prototype loads. Sources and
// licenses are in CREDITS.md.
import { THREE, dice } from "./shared.js";
import { readBody, progressed } from "./progress.js";
import { createSlicer } from "../perf/pace.js";
import { packable } from "../textures/marks.js";
import { readOnce } from "../textures/once.js";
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

const read = (name, fn) => readOnce(url(name), fn, () => load(name).then((t) => t.image));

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
  for (let k = 0; k < n; k++) {
    const c = take[k];
    for (let y = 0, o = k; y < h; y++) {
      const row = (flip ? h - 1 - y : y) * w * 4 + c;
      for (let i = row, end = row + w * 4; i < end; i += 4, o += n) out[o] = px[i];
    }
  }
  if (cv !== src) cv.width = cv.height = 0;
  const t = new THREE.DataTexture(out, w, h, n === 1 ? THREE.RedFormat : THREE.RGFormat, THREE.UnsignedByteType);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

// Three independent tiling noises and one of fine grain.
async function noiseTexture() {
  const n = 512, rest = createSlicer(12);
  await rest(true);
  const a = tileNoise(n, 4, 6, 3);
  await rest();
  const b = tileNoise(n, 8, 5, 11);
  await rest();
  const c = tileNoise(n, 32, 4, 29);
  await rest();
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
function layers(image) {
  const n = image.width;
  const cv = document.createElement("canvas");
  cv.width = n; cv.height = image.height;
  const g = cv.getContext("2d", { willReadFrequently: true });
  g.drawImage(image, 0, 0);
  const t = new THREE.DataArrayTexture(new Uint8Array(g.getImageData(0, 0, n, image.height).data.buffer), n, n, image.height / n);
  cv.width = cv.height = 0;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

// Nothing reads these pixels once they are loaded, so they go once the
// GPU has them.
const once = (t) => { t.userData.freeAfterUpload = true; return t; };

// Runs `load`, in which loadAssets() leaves the sky out (`sky` is null)
// for a world that fetches the sky it needs with loadSky() and frees the
// pixels of the rest after upload.
let skyLater = false;
export function withoutSky(load) {
  skyLater = true;
  try { return load(); } finally { skyLater = false; }
}

export async function loadAssets(aniso = 8) {
  const withSky = !skyLater;
  const font = typeof FontFace === "function" ? new FontFace("Gfx Field", `url(${new URL("../../fonts/barlow-condensed-latin-800-normal.woff2", import.meta.url).href})`, { weight: "800" }) : null;
  const fontReady = font
    ? font.load().then((f) => document.fonts.add(f), () => null)
    : null;
  const [sky, concrete, surfaces, stadiumAo, noise] = await Promise.all([
    withSky ? load("sky.jpg").then(wrapped) : null,
    read("concrete.jpg", (image) => {
      const t = packChannels(image, [0]);
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = 4;
      return t;
    }),
    read("surfaces.jpg", layers).then((t) => packable(t, "surfaces")),
    fetch(url("stadium-ao.bin")).then((r) => (r.ok ? readBody(r) : new ArrayBuffer(0))).then((b) => new Uint8Array(b)),
    noiseTexture(),
    fontReady,
  ]);
  if (!withSky) [concrete, surfaces, noise].forEach(once);
  return { sky, concrete, surfaces, stadiumAo, noise };
}

function wrapped(sky) {
  sky.wrapS = THREE.RepeatWrapping;
  sky.wrapT = THREE.ClampToEdgeWrapping;
  // (Mip levels would draw a seam where the sky wraps.)
  sky.minFilter = THREE.LinearFilter;
  sky.generateMipmaps = false;
  return sky;
}
// A look's own sky, from a full URL, or the default sky without one.
export const loadSky = (href = "sky.jpg") => load(String(href)).then((t) => once(wrapped(t)));

// Stands in for the sky of a look that draws its own: one texel of the
// default sky's average.
export function plainSky() {
  const t = new THREE.DataTexture(new Uint8Array([...SKY.avg.map((v) => Math.round(255 * (v / SKY.range) ** (1 / SKY.gamma))), 255]), 1, 1);
  t.needsUpdate = true;
  return wrapped(t);
}
